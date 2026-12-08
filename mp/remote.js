// 远程玩家：渲染代理 + 快照插值 + 鸭子类型敌人接口
//
// 关键点：weapons.js 里是 `for (const e of this.enemies) { e.rayHit(...); e.takeDamage(...) }`，
// 所以只要本类实现了 alive / rayHit / takeDamage，就能被现有武器系统直接命中（含爆头），
// 不需要改动任何射击代码。
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { C2S, INTERP_DELAY_MS } from '../net/protocol.mjs';

// 与 enemies.js 保持一致的命中分段高度
const HIT_HEAD_Y = 1.30;
const HIT_LEG_Y = 0.60;

const AVATAR = {
  legW: 0.18, legH: 0.48, legD: 0.20,
  torsoW: 0.54, torsoH: 0.64, torsoD: 0.32,
  headW: 0.28, headH: 0.30, headD: 0.28,
  armW: 0.14, armH: 0.52, armD: 0.16,
};

function hueColor(id, s, l) {
  const h = ((id * 137.508) % 360) / 360;
  return new THREE.Color().setHSL(h, s, l);
}

/** 头顶名牌 */
function makeNameTag(text, color) {
  const pad = 12;
  const fs = 44;
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');
  ctx.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  cv.width = w;
  cv.height = fs + pad * 2;
  const c2 = cv.getContext('2d');
  c2.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`;
  c2.textAlign = 'center';
  c2.textBaseline = 'middle';
  c2.fillStyle = 'rgba(4,8,16,0.55)';
  c2.fillRect(0, 0, cv.width, cv.height);
  c2.fillStyle = color;
  c2.fillText(text, cv.width / 2, cv.height / 2);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
  const sp = new THREE.Sprite(mat);
  const h = 0.18;
  sp.scale.set(h * (cv.width / cv.height), h, 1);
  sp.center.set(0.5, 0);
  sp.raycast = () => {};          // 名牌不参与命中检测
  sp.renderOrder = 12;
  return sp;
}

export class RemotePlayer {
  constructor(scene, id, name, net) {
    this.id = id;
    /** 供 tactical 识别这是网络玩家（抓取要走协议，不能本地改位置） */
    this.isRemote = true;
    /** 网络层 id，抓取协议里用它作为目标 */
    this.netId = id;
    this.name = name || `玩家${id}`;
    this.net = net;

    this.alive = true;
    /** 被队友/敌人抓取时冻结：暂停快照插值，位置交给抓取方逐帧写入 */
    this.frozen = false;
    this.hp = 100;
    this.shield = 100;
    this.kills = 0;
    this.deaths = 0;
    this.wpn = 'ar';
    this.pos = new THREE.Vector3(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0;
    this.vy = 0;
    this.hitFlash = 0;
    this._buf = [];                // {at, p:[x,y,z], yaw}
    this._ray = new THREE.Raycaster();
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._lastYaw = null;

    // ---- 模型 ----
    const base = hueColor(id, 0.62, 0.52);
    const edge = hueColor(id, 0.9, 0.66);
    const dark = new THREE.Color(0x0b1220);
    const matSuit = new THREE.MeshStandardMaterial({ color: base, roughness: 0.55, metalness: 0.35 });
    const matPlate = new THREE.MeshStandardMaterial({ color: dark, roughness: 0.4, metalness: 0.7 });
    const matGlow = new THREE.MeshBasicMaterial({ color: edge });
    const matVisor = new THREE.MeshBasicMaterial({ color: 0xdffbff });

    const root = new THREE.Group();
    root.matrixAutoUpdate = true;
    const mesh = new THREE.Group();
    root.add(mesh);

    const box = (geo, mat, x, y, z, parent) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      (parent || mesh).add(m);
      return m;
    };

    const A = AVATAR;
    // 腿
    box(new THREE.BoxGeometry(A.legW, A.legH, A.legD), matSuit, -0.13, A.legH / 2, 0);
    box(new THREE.BoxGeometry(A.legW, A.legH, A.legD), matSuit, 0.13, A.legH / 2, 0);
    // 躯干
    box(new THREE.BoxGeometry(A.torsoW, A.torsoH, A.torsoD), matSuit, 0, A.legH + A.torsoH / 2, 0);
    box(new THREE.BoxGeometry(A.torsoW * 0.92, 0.16, A.torsoD * 1.04), matPlate, 0, A.legH + A.torsoH - 0.1, 0);
    box(new THREE.BoxGeometry(A.torsoW * 0.5, 0.05, A.torsoD * 1.06), matGlow, 0, A.legH + 0.28, 0);
    // 手臂
    box(new THREE.BoxGeometry(A.armW, A.armH, A.armD), matSuit, -(A.torsoW / 2 + A.armW / 2), A.legH + A.torsoH - A.armH / 2 - 0.04, 0);
    box(new THREE.BoxGeometry(A.armW, A.armH, A.armD), matSuit, (A.torsoW / 2 + A.armW / 2), A.legH + A.torsoH - A.armH / 2 - 0.04, 0);
    // 头
    const headY = HIT_HEAD_Y + 0.02;
    box(new THREE.BoxGeometry(A.headW, A.headH, A.headD), matPlate, 0, headY + A.headH / 2, 0);
    box(new THREE.BoxGeometry(A.headW * 0.78, 0.07, 0.02), matVisor, 0, headY + A.headH * 0.62, A.headD / 2 + 0.005);
    // 肩灯
    box(new THREE.BoxGeometry(0.05, 0.05, 0.05), matGlow, -(A.torsoW / 2 + 0.02), A.legH + A.torsoH - 0.08, 0);
    box(new THREE.BoxGeometry(0.05, 0.05, 0.05), matGlow, (A.torsoW / 2 + 0.02), A.legH + A.torsoH - 0.08, 0);

    // 名牌 + 血条
    this.tag = makeNameTag(this.name, `hsl(${(((id * 137.508) % 360) | 0)} 90% 72%)`);
    this.tag.position.set(0, headY + A.headH + 0.22, 0);
    root.add(this.tag);

    this._hpBg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x111820, transparent: true, opacity: 0.75, depthWrite: false, depthTest: false }));
    this._hpBg.position.set(0, headY + A.headH + 0.08, 0);
    this._hpBg.scale.set(0.78, 0.062, 1);
    this._hpBg.raycast = () => {};
    this._hpBg.renderOrder = 11;
    root.add(this._hpBg);

    this._hpFill = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x35f0a0, transparent: true, depthWrite: false, depthTest: false }));
    this._hpFill.position.set(0, headY + A.headH + 0.08, 0);
    this._hpFill.scale.set(0.78, 0.046, 1);
    this._hpFill.raycast = () => {};
    this._hpFill.renderOrder = 12;
    root.add(this._hpFill);

    // 护甲条：叠在生命条上方（离线 HUD 是上下两条）
    this._shBg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x0d1a24, transparent: true, opacity: 0.75, depthWrite: false, depthTest: false }));
    this._shBg.position.set(0, headY + A.headH + 0.165, 0);
    this._shBg.scale.set(0.78, 0.048, 1);
    this._shBg.raycast = () => {};
    this._shBg.renderOrder = 11;
    root.add(this._shBg);

    this._shFill = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x5cc8ff, transparent: true, depthWrite: false, depthTest: false }));
    this._shFill.position.set(0, headY + A.headH + 0.165, 0);
    this._shFill.scale.set(0.78, 0.034, 1);
    this._shFill.raycast = () => {};
    this._shFill.renderOrder = 12;
    root.add(this._shFill);

    this.root = root;
    this.mesh = mesh;
    this.procedural = mesh;      // 程序化方块人（GLB 到位后隐藏，留作兜底）
    this.kitApplied = false;
    this.mixer = null;
    this.actions = null;
    this.animState = null;
    this.speed = 0;
    this.onStep = null;        // (kind:'step'|'slide') => void，由 boot-mp 注入播放
    this.mpState = 'ground';   // 服务端快照里的 st
    this._camDist = 999;
    this._lastStepX = 0;
    this._lastStepZ = 0;
    this._slideTimer = 0;
    this._stepAcc = 0;
    this._stepCd = 0;       // 两次脚步的最小间隔，防止瞬移刷成一串      // 按速度积分走过的距离，比位置差更稳
    this.dbg = { updates: 0, steps: 0, maxSpeed: 0, lastSpeed: 0 };
    // 'local' = 枪械（服务端完整弹丸结算，本地只做表现）
    // 'report' = 近战/激光（瞬时命中，仍由本地上报）
    this.hitMode = 'local';
    this.hpShowUntil = 0;        // 命中后 2.6s 内才显示血条
    this.onBreak = null;         // 碎甲回调（由 boot-mp 注入 UI/音效/快速换弹）
    this._hpW = 0.72;
    scene.add(root);

    this.setAlive(true);
  }

  // ------------------------------------------------------------ 敌人接口
  /** weapons.js 调用：射线命中判定 */
  rayHit(origin, dir, maxT = Infinity) {
    if (!this.alive) return null;
    this._ray.set(origin, dir);
    this._ray.near = 0;
    this._ray.far = maxT;
    const hits = this._ray.intersectObject(this.mesh, true);
    if (!hits.length) return null;
    const h = hits[0];
    if (h.distance > maxT) return null;
    const localY = h.point.y - this.pos.y;
    const part = localY > HIT_HEAD_Y ? 'head' : localY < HIT_LEG_Y ? 'legs' : 'body';
    return { t: h.distance, part };
  }

  /** weapons.js 调用：上报命中。枪械走服务端完整弹丸，这里只做本地即时表现 */
  takeDamage(dmg, head, point) {
    if (!this.alive) return null;
    const applied = Math.max(1, Math.round(dmg));
    if (this.hitMode === 'report') {
      // 近战 / 激光：瞬时命中，仍由客户端上报（服务端校验距离与频率）
      this.net.send({ t: C2S.HIT, target: this.id, dmg: applied, head: !!head });
    }
    this.hitFlash = 0.12;
    this.hpShowUntil = performance.now() + 2600;   // 命中后才显示血条
    if (this._hpBg) this._hpBg.visible = true;     // 立刻显示，不等下一帧
    if (this._hpFill) this._hpFill.visible = true;

    // 本地预测：让碎甲反馈/伤害数字立刻出现，真实血量等 DAMAGED 回包覆盖
    const shBefore = Math.max(0, this.shield || 0);
    let type = 'health';
    let left = applied;
    if (shBefore > 0) {
      const absorbed = Math.min(shBefore, left);
      this.shield = shBefore - absorbed;
      left -= absorbed;
      type = this.shield <= 0 ? 'break' : 'shield';
    }
    if (left > 0) this.hp = Math.max(0, (this.hp || 0) - left);
    if (type === 'break' && this.onBreak) {
      try { this.onBreak(); } catch { /* 表现失败不影响命中 */ }
    }
    return { type, dmg: applied, total: applied };
  }

  // ------------------------------------------------------------ 状态
  setAlive(v) {
    this.alive = !!v;
    this.root.visible = this.alive;
    if (!this.alive) this._buf.length = 0;
  }

  setHealth(hp, shield) {
    this.hp = hp;
    this.shield = shield;
    // 上下两条：护甲在上（青），生命在下（绿/黄/红），与离线 HUD 一致
    const shF = Math.max(0, Math.min(1, (shield || 0) / 100));
    const hpF = Math.max(0, Math.min(1, (hp || 0) / 100));
    if (this._shFill) {
      this._shFill.scale.x = this._hpW * shF;
      this._shFill.position.x = -(this._hpW * (1 - shF)) / 2;
      this._shFill.visible = shF > 0;
    }
    this._hpFill.scale.x = this._hpW * hpF;
    this._hpFill.position.x = -(this._hpW * (1 - hpF)) / 2;
    this._hpFill.material.color.setHex(hpF > 0.4 ? 0x35f0a0 : hpF > 0.18 ? 0xffc23d : 0xff4d5e);
  }

  // ------------------------------------------------------------ 角色模型
  /**
   * 复用离线版敌人的 Soldier.glb（Kenney/CC0，带 idle/walk/run），
   * 把程序化方块人换掉。需要在加载完成后调用一次。
   */
  applyKitModel(gltf) {
    if (this.kitApplied || !gltf || !gltf.scene) return false;
    let model;
    try {
      model = SkeletonUtils.clone(gltf.scene);
    } catch {
      return false;
    }
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    let sizeY = box.getSize(new THREE.Vector3()).y;
    if (!Number.isFinite(sizeY) || sizeY < 0.05) sizeY = 2.0;
    const sc = 1.80 / sizeY;                 // 站高约 1.8m，和命中分段一致
    model.scale.setScalar(sc);
    model.position.set(0, 0, 0);             // 脚底在 y=0
    model.rotation.y = Math.PI;              // Soldier 默认面向 +Z，转到 -Z

    // 每个远程玩家独立材质：受击闪白不会串色
    const tint = hueColor(this.id, 0.5, 0.62);
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;               // 骨骼动画包围盒不刷新，避免被剔除
      if (o.material) {
        o.material = o.material.clone();
        o.material.envMapIntensity = 0.5;
        if (o.material.color) o.material.color.lerp(tint, 0.25);
        o.userData.baseMat = o.material;
      }
    });

    const holder = new THREE.Group();
    holder.add(model);
    this.root.add(holder);

    // 藏掉程序化方块人（保留 root 上的名牌/血条）
    if (this.procedural) this.procedural.visible = false;
    this.mesh = holder;                      // rayHit 改打真实模型
    this.kitApplied = true;

    if (gltf.animations && gltf.animations.length) {
      this.mixer = new THREE.AnimationMixer(model);
      this.actions = {};
      for (const clip of gltf.animations) {
        this.actions[String(clip.name).toLowerCase()] = this.mixer.clipAction(clip);
      }
      this.actions.walk = this.actions.walk || this.actions.run || this.actions.idle;
      this.animState = null;
      this._setAnim('idle');
    }
    return true;
  }

  /** 按移动速度切换 idle/walk，缺哪个就退回到有的那个 */
  _setAnim(name) {
    if (!this.actions) return;
    const next = this.actions[name] || this.actions.idle || this.actions.walk;
    if (!next || this.animState === name) return;
    const prev = this.animState ? this.actions[this.animState] : null;
    next.reset().setEffectiveWeight(1).play();
    if (prev && prev !== next) prev.crossFadeTo(next, 0.18, false);
    this.animState = name;
  }

  /** 收到快照：入缓冲 */
  pushSnapshot(p, yaw, at) {
    this._buf.push({ at, p: [p[0], p[1], p[2]], yaw });
    if (this._buf.length > 12) this._buf.shift();
  }

  /** 插值到 pos/yaw */
  update(now, dt) {
    // 被抓取中：位置由抓取方（tactical 的 pullEnemy）逐帧写入，
    // 这里必须跳过插值，否则服务端快照会把目标立刻拉回原位，看起来像"抓不动"。
    // 注意：联机抓取**不走这条路**（由被抓方自己移动上报），frozen 只用于本机 AI；
    // 这里加超时自愈，防止任何路径漏了解冻导致目标永久卡住。
    if (this.frozen) {
      if (!this._frozenAt) this._frozenAt = now;
      if (now - this._frozenAt > 3000) {
        this.frozen = false;
        this._frozenAt = 0;
      } else {
        if (this.mixer) this.mixer.update(dt);
        return;
      }
    } else {
      this._frozenAt = 0;
    }
    const buf = this._buf;
    if (!buf.length) return;

    const target = now - INTERP_DELAY_MS;
    let a = null;
    let b = null;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i].at <= target) { a = buf[i]; }
      else { b = buf[i]; break; }
    }
    if (!a) { a = buf[0]; b = buf.length > 1 ? buf[1] : null; }
    if (!b) b = a;

    let x, y, z, yaw;
    if (a === b || b.at <= a.at) {
      x = a.p[0]; y = a.p[1]; z = a.p[2]; yaw = a.yaw;
    } else {
      const k = Math.max(0, Math.min(1, (target - a.at) / (b.at - a.at)));
      x = a.p[0] + (b.p[0] - a.p[0]) * k;
      y = a.p[1] + (b.p[1] - a.p[1]) * k;
      z = a.p[2] + (b.p[2] - a.p[2]) * k;
      // 最短角插值
      let d = b.yaw - a.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      yaw = a.yaw + d * k;
    }

    this.pos.set(x, y, z);
    this.yaw = yaw;
    this.root.position.copy(this.pos);
    this.root.rotation.y = yaw + Math.PI;   // 模型正面朝 -z

    // 动画：按插值出来的位移估速度，切 idle / walk
    if (dt > 1e-4) {
      const dx = x - (this._lastX ?? x);
      const dz = z - (this._lastZ ?? z);
      const inst = Math.hypot(dx, dz) / dt;
      this.speed += (inst - this.speed) * Math.min(1, dt * 8);
      this._lastX = x;
      this._lastZ = z;
    }
    if (this.mixer) {
      this.mixer.update(dt);
      this._setAnim(this.speed > 0.6 ? 'walk' : 'idle');
    }

    // 血条：只有命中过他之后才显示（Apex 行为），2.6s 后自动隐藏
    const showHp = this.alive && now < this.hpShowUntil;
    if (this._hpBg) this._hpBg.visible = showHp;
    if (this._hpFill) this._hpFill.visible = showHp;
    if (this._shBg) this._shBg.visible = showHp;
    if (this._shFill) this._shFill.visible = showHp && (this.shield || 0) > 0;

    // 脚步 / 滑铲：靠移动距离与状态触发，让附近的人听得见
    const near = (this._camDist ?? 999) < 30;
    if (this.alive) {   // 不再要求 _camDist < 30（该值未更新，导致整块永不执行）
      const d = Math.hypot(this.pos.x - this._lastStepX, this.pos.z - this._lastStepZ);
      this.dbg.updates++; this.dbg.lastSpeed = +this.speed.toFixed(2); if (this.speed > this.dbg.maxSpeed) this.dbg.maxSpeed = +this.speed.toFixed(2);
      if (this.mpState === 'slide') {
        this._slideTimer += dt;
        if (this._slideTimer > 0.34) { this._slideTimer = 0; this.onStep?.('slide'); }
        this._lastStepX = this.pos.x; this._lastStepZ = this.pos.z;
      } else {            // 不再要求 speed > 3.2（快照里没有 speed，恒为 0）
        // 速度积分：走动时每累计 2.1m 一步，与帧率、插值延迟无关
        const sp = Math.min(this.speed, 12);                 // 瞬移/急停不会一次灌满
        this._stepCd = Math.max(0, this._stepCd - dt);
        if (sp > 1.2) this._stepAcc += sp * dt;
        if (this._stepAcc > 2.1 && this._stepCd <= 0) {
          this._stepAcc = 0; this._stepCd = 0.22;
          this.dbg.steps++; this.onStep?.('step');
        }
        if (d > 2.1 && d < 12) { this._lastStepX = this.pos.x; this._lastStepZ = this.pos.z; }
      }
    }

    // 命中闪白
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt);
      const on = this.hitFlash > 0;
      if (this._flashOn !== on) {
        this._flashOn = on;
        this.mesh.traverse((o) => {
          if (!o.isMesh) return;
          if (!o.userData.baseMat) o.userData.baseMat = o.material;
          o.material = on
            ? new THREE.MeshBasicMaterial({ color: 0xffffff })
            : o.userData.baseMat;
        });
      }
    }
  }

  dispose(scene) {
    scene.remove(this.root);
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
  }
}
