import * as THREE from 'three';
import { STATE } from './player.js';
import { MOVE } from './config.js';

const DEG = Math.PI / 180;

const GRAPPLE_RANGE = 850 * 0.0254 * 1.4233;   // 原版 grapple_maxLength=850u → 30.7m
const GRAPPLE_CD = 15;                         // 2 格充能 × 固定 15s 冷却
// S3 钩索参数：Apex 原始值(inch) × 0.0254 → 米，再 × K 等比换算到我们的移动速度
// K = 我们冲刺 9.4 / Apex 260 u/s(6.604 m/s) ≈ 1.4233
const GRAPPLE_K = 1.4233;
const GU = 0.0254 * GRAPPLE_K;
const G_RAMP_MIN = 80 * GU;          // 2.89 m/s（起手拉扯更干脆）
const G_RAMP_MAX = 820 * GU;         // 29.6 m/s（高速甩钩上限）
const G_RAMP_TIME = 1.35;
const G_ACCEL = 1650 * GU;           // 59.6 m/s²
const G_DECEL = 360 * GU;            // 13.0 m/s²
const G_AIR_ACCEL = 740 * GU;        // 26.7 m/s²（切向摆荡推力，无需已有横速即可甩出弧线）
const G_AIR_SPEED_MAX = 660 * GU;    // 23.8 m/s（钟摆切向速度上限，还原探路者 90° 大弧甩钩）
const G_GRAV_MIN = 0.24;
const G_GRAV_MAX = 0.72;
const G_GRAV_SPEED_REF = 100 * GU;   // 3.6 m/s
const G_DETACH_BOOST = 6.8;          // 脱钩过檐垂直小跳（轻松翻上楼顶/龙门吊/磁悬浮）
const G_DETACH_VERT_MAX = 9.4;
const G_DETACH_DIST = 1.55;          // 平飞/已过檐时的贴近脱钩距离
const G_CLIMB_DETACH_DIST = 0.85;    // 上楼钩脚底未过檐前的紧贴距离（防止在屋檐下 1.5m 提前断钩）
const G_LOW_SPEED = 230 * GU;        // 8.3 m/s
const G_LOW_SPEED_TIME = 1.4;
const G_DETACH_ANGLE = 105 * DEG;    // 宽松摆荡断绳角（允许外荡上楼钩侧转 90°~100° 而不瞬断）
const G_CLIMB_DETACH_ANGLE = 122 * DEG; // 贴近上方屋檐爬升时的宽容视角角
const G_AWAY_TIME = 0.11;            // 视角偏离防抖缓冲（避免翻檐瞬间 1 帧掠过即断钩）
const G_BLOCKED_TIME = 0.72;         // 仅真正被厚墙持续阻挡才断钩，允许绳索绕过屋檐/栏杆
const G_MAX_ATTACHED = 4.2;

// ---- 摆荡强化（动态收短绳长约束 + 低切向阻尼 + 撑杆跳窗口）----
const G_ROPE_SLACK = 1.03;           // 绳长微余量，避免贴脸抖动
const G_SWING_DECEL = 1.35;          // 摆荡时的低切向阻尼，保持钟摆越荡越快
const G_SWING_TAUT = 0.80;           // dist/ropeLen 超过它即进入钟摆低阻尼段
const G_SUPER_JUMP_WINDOW = 0.24;    // 命中「咔嚓」后 0.24s 撑杆跳窗口
const G_PRE_JUMP_BUFFER = 0.14;      // 命中前 0.14s 提前按空格也算进撑杆跳窗口
// 抓敌人：命中后把对方拉到面前，速度与自身钩锁位移同量级
const G_ENEMY_PULL_SPEED = 15.0;      // m/s（原 30，减半）
const G_ENEMY_STOP_DIST = 1.0;        // 目标距离
// 远程玩家的断绳判定：被抓方停在 GRAB_STOP_DIST(1.3m)，这里必须比它宽，
// 否则两边差几厘米就永远等不到，只能靠 2s 超时断绳。
const G_ENEMY_REMOTE_ARRIVE = 1.9;
/**
 * 到位判定容差。step = min(d - STOP, v*dt) 在 d 逼近 STOP 时步长趋近 0，
 * 敌人永远差几厘米到不了 —— 于是 `d <= STOP` 永不成立，钩子一直挂着，
 * 玩家横移时敌人就绕着转圈。判定必须留容差，外加一个强制超时兜底。
 */
const G_ENEMY_ARRIVE_EPS = 0.45;
/** 命中后的僵直时长：这期间敌人定在原地不动，之后才开始拉近 */
const G_ENEMY_STUN = 0.5;
const G_ENEMY_PULL_MAX = 2.0;         // 秒，含僵直；超时无论如何断开
/** 传送门信标弹速度：比步枪慢，飞行过程能看清；仍然无下坠 */
const PORTAL_PROBE_SPEED = 120;
/** 命中后门体展开时长 */
const PORTAL_PROBE_GROW = 0.28;
/** 抓取判定的宽松半径：精确命中体太小，准心稍微偏一点就会退化成抓墙 */
const G_ENEMY_GRAB_RADIUS = 1.5;


const PORTAL_CD = 15;
const TACTICAL_CHARGES = 2;
const HOOK_SPEED = 118;
/**
 * 射线探测距离。传送门能否成立只看两件事：中间墙体厚度、出口落点是否合法，
 * 与入口离玩家多远无关，所以这里放到几乎不构成限制。
 */
const PORTAL_RANGE = 300;
const PORTAL_MAX_DEPTH = 20.0;
const PORTAL_SYNTH_THICK = 0.35;
const PORTAL_LIFE = 30;
const PORTAL_PAIRS = 6;
const TRANSIT_SPEED = 20;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** 点到线段的最短距离 */
function distPointSegment(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  const t = len2 > 1e-6 ? clamp((apx * abx + apy * aby + apz * abz) / len2, 0, 1) : 0;
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  return Math.hypot(dx, dy, dz);
}

/** 射线从 AABB 内部穿出时的远端 t 与外法线 */
function boxExitT(origin, dir, min, max) {
  const o = Array.isArray(origin) ? origin : [origin.x, origin.y, origin.z];
  const d = Array.isArray(dir) ? dir : [dir.x, dir.y, dir.z];
  let tmin = 0, tmax = Infinity, axis = -1, sign = 0;
  for (let i = 0; i < 3; i++) {
    const di = d[i], oi = o[i];
    if (Math.abs(di) < 1e-9) {
      if (oi < min[i] || oi > max[i]) return null;
      continue;
    }
    let t1 = (min[i] - oi) / di;
    let t2 = (max[i] - oi) / di;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) { tmax = t2; axis = i; sign = di > 0 ? 1 : -1; }
    if (tmin > tmax) return null;
  }
  if (axis < 0) return null;
  const normal = [0, 0, 0];
  normal[axis] = sign;
  return { t: tmax, normal };
}

/**
 * 战术技能：Pathfinder 钩锁 / Alter 穿越门。
 * 长按 T 预览落点，松手释放。
 * 钩锁：钩爪飞行 → 牵引 → 松手保留动量；牵引中跳跃给撑杆跳/超级钩加速。
 * 穿越门：同一堵墙/屋角两侧成对，斜向也能放；多对共存；30s；穿墙可见；传送有 0.18s 快速穿梭过渡。
 */
export class TacticalSystem {
  constructor(scene, camera, player, physics, hud, audio) {
    this.scene = scene;
    this.camera = camera;
    this.player = player;
    this.physics = physics;
    this.hud = hud;
    this.audio = audio;

    this.mode = null;
    this.cooldown = 0;
    this.cooldownMax = GRAPPLE_CD;
    this.maxCharges = TACTICAL_CHARGES;
    this.charges = TACTICAL_CHARGES;
    this.grapple = {
      active: false,
      phase: 'none',
      anchor: new THREE.Vector3(),
      start: new THREE.Vector3(),
      hookPos: new THREE.Vector3(),
      travel: 0,
      travelTime: 0.2,
      time: 0,
      hold: 0,
      slow: 0,
      blocked: 0,
      awayTime: 0,
      ropeLen: 0,          // 挂钩时锁定的绳长（并随拉近动态收短），摆荡约束用
      enemy: null,         // 抓到敌人时指向它
      willHit: true,       // 出钩时是否预计命中（没命中就飞完自毁）
      grabSent: false,     // 抓远程玩家时只发一次 GRAB 请求
      superJumpWindow: 0,  // 命中「咔嚓」后的撑杆跳窗口倒计时
      preJumpTimer: 0,     // 飞行末段提前按空格的预输入缓冲
      superJumped: false,  // 本次钩锁是否已触发撑杆跳
      wasGroundedAtLatch: false,
      whip: 0,             // 绳索甩动振幅（发射/刚命中时有弹性抖动，随后绷直）
    };
    this.sparks = [];
    this.portalPairs = [];
    this.transit = null;
    this.preview = null;
    /** 敌人列表（main.js 注入），钩锁优先抓敌人 */
    this.enemies = [];
    this._ignoreTRelease = false;
    this.msg = '';
    this.msgTimer = 0;

    this.rope = null;
    this.hook = null;
    this.previewA = null;
    this.previewB = null;
    this.portalPool = [];
    this._initMeshes();
  }

  _initMeshes() {
    // 1) 金属钢索主体（高张力银青编织索）
    const ropeMat = new THREE.MeshBasicMaterial({
      color: 0x8beaff, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.rope = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 1, 6, 1, true), ropeMat);
    this.rope.frustumCulled = false;
    this.rope.visible = false;
    this.scene.add(this.rope);

    // 2) 14 段动态甩动钢索线（飞行/刚咬合时呈现真实甩绳弹性波纹）
    const curvePts = new Float32Array(14 * 3);
    const curveGeo = new THREE.BufferGeometry();
    curveGeo.setAttribute('position', new THREE.BufferAttribute(curvePts, 3));
    const curveMat = new THREE.LineBasicMaterial({
      color: 0xe6fbff, transparent: true, opacity: 0.95,
    });
    this.ropeLine = new THREE.Line(curveGeo, curveMat);
    this.ropeLine.frustumCulled = false;
    this.ropeLine.visible = false;
    this.scene.add(this.ropeLine);

    // 3) 探路者三爪机械钩头
    const hookGroup = new THREE.Group();
    const clawMetal = new THREE.MeshStandardMaterial({
      color: 0xd8e6f2, roughness: 0.3, metalness: 0.85,
    });
    const clawGlow = new THREE.MeshBasicMaterial({ color: 0x56f0ff });
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 0.18, 8), clawMetal);
    hub.rotation.x = Math.PI / 2;
    hookGroup.add(hub);
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), clawGlow);
    hookGroup.add(core);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const prong = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.025, 0.2), clawMetal);
      prong.position.set(Math.cos(a) * 0.075, Math.sin(a) * 0.075, -0.06);
      prong.rotation.set(Math.sin(a) * 0.45, -Math.cos(a) * 0.45, a);
      hookGroup.add(prong);
    }
    hookGroup.visible = false;
    this.hook = hookGroup;
    this.scene.add(this.hook);

    // 4) 命中锚点金属火花池（12 颗复用，零 GC）
    const sparkGeo = new THREE.BoxGeometry(0.045, 0.045, 0.14);
    for (let i = 0; i < 12; i++) {
      const sm = new THREE.Mesh(
        sparkGeo,
        new THREE.MeshBasicMaterial({
          color: i % 2 ? 0xffe29a : 0x78f4ff,
          transparent: true, opacity: 0.95,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }),
      );
      sm.visible = false;
      this.scene.add(sm);
      this.sparks.push({ mesh: sm, vel: new THREE.Vector3(), life: 0, maxLife: 0.32 });
    }

    // 传送门信标弹：命中后才长出门，飞行途中是这颗发光弹
    const probeMat = new THREE.MeshBasicMaterial({
      color: 0xc08bff, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.probeMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), probeMat);
    this.probeMesh.visible = false;
    this.scene.add(this.probeMesh);
    this.probe = {
      active: false,
      start: new THREE.Vector3(),
      pos: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      dist: 0,
      travel: 0,
      pv: null,
    };

    this.previewA = this._makePortal(0x45dfff);
    this.previewB = this._makePortal(0xff55d8);
    // 高处门的升降连线（共享材质，统一呼吸）
    this._lineMat = new THREE.MeshBasicMaterial({
      color: 0x45dfff, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this._linePhase = 0;
    const makeLine = () => {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 1, 6, 1, true),
        this._lineMat,
      );
      m.visible = false;
      m.frustumCulled = false;
      this.scene.add(m);
      return m;
    };
    this.previewLine = makeLine();
    this.previewLine2 = makeLine();
    for (let i = 0; i < PORTAL_PAIRS; i++) {
      this.portalPool.push({
        a: this._makePortal(0x45dfff),
        b: this._makePortal(0xff55d8),
        line: makeLine(),
        line2: makeLine(),
        inUse: false,
      });
    }
  }

  _makePortal(color) {
    const group = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.85, 0.065, 8, 36),
      new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.95,
        blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
      }),
    );
    ring.renderOrder = 900;
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(0.8, 36),
      new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.22,
        blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
      }),
    );
    disc.renderOrder = 901;
    group.add(ring, disc);
    group.visible = false;
    this.scene.add(group);
    return { group, ring, disc, color };
  }

  setMode(mode) {
    const m = mode === 'portal' ? 'portal' : 'grapple';
    if (this.mode === m) return;
    this.mode = m;
    this.cooldownMax = m === 'portal' ? PORTAL_CD : GRAPPLE_CD;
    this.reset();
    this._updateHud();
  }

  reset() {
    this.grapple.active = false;
    this.grapple.phase = 'none';
    this.player.noAirControl = false;
    this.player.grappleRoll = 0;
    this.audio?.updateGrappleWinch?.(false, 0);
    this.rope.visible = false;
    if (this.ropeLine) this.ropeLine.visible = false;
    this.hook.visible = false;
    for (const sp of this.sparks) { sp.life = 0; sp.mesh.visible = false; }
    this.hud?.setGrappleReticle?.('off', 0);
    this.transit = null;
    this._clearPortals();
    this._clearPreview();
    this.cooldown = 0;
    this.cooldownMax = this.mode === 'portal' ? PORTAL_CD : GRAPPLE_CD;
    this.charges = this.maxCharges;
    this.msg = '';
    this.msgTimer = 0;
    this._ignoreTRelease = false;
    this._updateHud();
  }

  _clearPortals() {
    for (const pair of this.portalPairs) this._hidePair(pair);
    this.portalPairs.length = 0;
  }

  _hidePair(pair) {
    pair.a.group.visible = false;
    pair.b.group.visible = false;
    // 复用时必须把展开缩放清掉，否则下一扇门会带着上一扇的残留大小出现
    pair.a.group.scale.setScalar(1);
    pair.b.group.scale.setScalar(1);
    if (pair.line) pair.line.visible = false;
    if (pair.line2) pair.line2.visible = false;
    pair.slot.inUse = false;
  }

  _setPortal(obj, center, normal, preview = false) {
    obj.group.position.copy(center);
    obj.group.lookAt(center.clone().add(normal));
    obj.group.visible = true;
    obj.ring.material.opacity = preview ? 0.38 : 0.95;
    obj.disc.material.opacity = preview ? 0.07 : 0.22;
  }

  update(dt, input) {
    // 穿梭过渡期间冻结战术输入，只推进位移/相机
    if (this.transit) {
      this._updateTransit(dt);
      this._updateHud();
      return;
    }

    // 充能：每 15s 回一格，最多 2 格
    if (this.charges < this.maxCharges) {
      this.cooldown = Math.max(0, this.cooldown - dt);
      if (this.cooldown <= 0) {
        this.charges = Math.min(this.maxCharges, this.charges + 1);
        if (this.charges < this.maxCharges) this.cooldown = this.cooldownMax;
      }
    } else {
      this.cooldown = 0;
    }
    this.msgTimer = Math.max(0, this.msgTimer - dt);

    // 钩锁模式：按下 T 立即发射（0 延迟），再按 T 主动脱钩；
    // 穿越门模式：保持按住预览、松手释放。
    if (this.mode === 'grapple') {
      if (input.tacticalPressed) {
        if (this.grapple.active) {
          this._detachGrapple(true);
        } else if (this.charges > 0) {
          const g = this._computeGrapple();
          this.charges -= 1;
          if (this.cooldown <= 0) this.cooldown = this.cooldownMax;
          this._startGrapple(g.anchor, g.dist, g.enemy || null, !!g.valid);
        } else {
          this._flash(`冷却 ${this.cooldown.toFixed(1)}s`);
        }
      }
      // 常驻预览与探路者中央准心环：无需按住 T，瞄准即反馈是否在 30.7m 射程内
      const grappReady = !this.grapple.active && this.charges > 0 && !this.transit;
      if (grappReady) {
        this._updatePreview();
      } else {
        this.preview = null;
        this.hud?.setGrappleReticle?.('off', 0);
      }
    } else {
      this.hud?.setGrappleReticle?.('off', 0);
      if (input.tacticalPressed) {
        this._ignoreTRelease = false;
        this._updatePreview();
      }
      if (input.tacticalHeld && !this._ignoreTRelease) {
        this._updatePreview();
      }
      if (input.crouchPressed && this.preview) {
        this._clearPreview();
        this._ignoreTRelease = true;
      }
      if (input.tacticalReleased) {
        if (!this._ignoreTRelease) this._commitPreview();
        this._clearPreview();
        this._ignoreTRelease = false;
      }
    }

    if (this.grapple.active) this._updateGrapple(dt, input);
    else this.audio?.updateGrappleWinch?.(false, 0);
    if (this.sparks.length) this._updateSparks(dt);
    if (this.portalPairs.length) this._updatePortals(dt);
    this._updatePortalProbe(dt);
    this._updateHud();
  }

  _flash(text) {
    this.msg = text;
    this.msgTimer = 1.1;
  }

  /** main.js 注入敌人列表，钩锁命中判定要用 */
  setEnemies(list) {
    this.enemies = list || [];
  }

  /** main.js 注入武器系统：信标弹要从枪口出膛 */
  setWeapons(sys) {
    this.weapons = sys;
  }

  /** 把准心锁在目标身上（抓起敌人时持续跟踪） */
  _lockAimOn(e) {
    const p = this.player;
    const eye = p.eyePosition;
    const dx = e.pos.x - eye.x;
    const dy = (e.pos.y + 1.0) - eye.y;
    const dz = e.pos.z - eye.z;
    const flat = Math.hypot(dx, dz);
    if (flat < 0.01) return;
    p.yaw = Math.atan2(-dx, -dz);
    // clamp 到 ±85°：不夹住的话目标贴脸时会算到 ±90° 附近，
    // 相机俯仰一旦越界，枪模投影会整片歪掉（就是那种「开镜视角错乱」）。
    const lim = 85 * Math.PI / 180;
    p.pitch = Math.max(-lim, Math.min(lim, Math.atan2(dy, flat)));
  }

  // ---------------- 预览 ----------------
  _updatePreview() {
    if (this.grapple.active) return;
    if (this.mode === 'portal') {
      const c = this._computePortal();
      if (c.valid) {
        this._setPortal(this.previewA, c.nearCenter, c.nearNormal, true);
        this._setPortal(this.previewB, c.farCenter, c.farNormal, true);
        // 高处门各挂一条预览连线（顶部平面不挂）
        if (c.nearLift) this._setLiftLine(this.previewLine, c.nearCenter, c.nearLift);
        else this.previewLine.visible = false;
        if (c.farLift) this._setLiftLine(this.previewLine2, c.farCenter, c.farLift);
        else this.previewLine2.visible = false;
        this.preview = { mode: 'portal', valid: true, ...c };
        const tips = [];
        if (c.nearLift) tips.push('入口连线');
        if (c.farLift) tips.push('出口连线');
        const tail = tips.length ? ` · ${tips.join('/')}` : '';
        this.hud?.setTacticalHint?.('穿越门', `可打穿 · 距离 ${c.dist.toFixed(1)}m${tail}`, 'ok');
      } else {
        this.previewLine.visible = false;
        this.previewLine2.visible = false;
        this.previewA.group.visible = false;
        this.previewB.group.visible = false;
        this.preview = { mode: 'portal', valid: false, reason: c.reason };
        this.hud?.setTacticalHint?.('穿越门', c.reason, 'bad');
      }
      return;
    }

    const g = this._computeGrapple();
    this.preview = {
      mode: 'grapple',
      valid: g.valid,
      anchor: g.anchor,
      dist: g.dist,
      reason: g.reason,
      enemy: g.enemy || null,
    };
    // 探路者中央准心环（亮青蓝=可勾，琥珀=锁定敌人，暗灰=超程）
    const reticleMode = g.enemy ? 'enemy' : (g.valid ? 'ready' : 'far');
    this.hud?.setGrappleReticle?.(reticleMode, g.dist);
    this.hud?.setTacticalHint?.(null);
    this.previewA.group.visible = false;
    this.previewB.group.visible = false;
    this.previewLine.visible = false;
  }

  _clearPreview() {
    this.preview = null;
    this.previewA.group.visible = false;
    this.previewB.group.visible = false;
    this.previewLine.visible = false;
    this.previewLine2.visible = false;
    this.hud?.setTacticalHint?.(null);
  }

  _commitPreview() {
    const pv = this.preview;
    if (!pv) return;
    if (this.charges <= 0) {
      this._flash(`冷却 ${this.cooldown.toFixed(1)}s`);
      return;
    }
    // 穿越门仍然需要合法目标
    if (pv.mode === 'portal' && !pv.valid) {
      this._flash(pv.reason || '不可用');
      return;
    }
    this.charges -= 1;
    if (this.cooldown <= 0) this.cooldown = this.cooldownMax;
    if (pv.mode === 'portal') this._firePortalProbe(pv);
    // 钩锁：不管预览能不能勾都打出去；没命中就在飞完时自毁并退还充能
    else this._startGrapple(pv.anchor, pv.dist, pv.enemy || null, !!pv.valid);
  }

  // ---------------- 钩锁 ----------------
  _computeGrapple() {
    const origin = this.player.eyePosition;
    const dir = this.player.forwardVector(new THREE.Vector3());

    // 先看射线有没有穿过敌人：钩锁优先抓人。
    // 精确命中体（AABB）很窄，准心稍微偏一点就抓不到、退化成抓墙把自己拉过去，
    // 所以命中体没中时再用「射线到躯干中点的最近距离」兜一层宽松判定。
    let bestEnemy = null;
    for (const e of this.enemies) {
      if (!e || !e.alive) continue;
      let t = null;
      const hit = e.rayHit(origin, dir.toArray(), GRAPPLE_RANGE);
      if (hit) {
        t = hit.t;
      } else {
        const c = e.pos.clone();
        c.y += 1.0;
        const rel = c.clone().sub(origin);
        const proj = rel.dot(dir);
        if (proj > 0.5 && proj < GRAPPLE_RANGE) {
          const closest = origin.clone().addScaledVector(dir, proj);
          if (closest.distanceTo(c) < G_ENEMY_GRAB_RADIUS) t = proj;
        }
      }
      if (t !== null && (!bestEnemy || t < bestEnemy.t)) bestEnemy = { t, enemy: e };
    }
    if (bestEnemy) {
      return {
        valid: true,
        enemy: bestEnemy.enemy,
        anchor: origin.clone().addScaledVector(dir, bestEnemy.t),
        dist: bestEnemy.t,
      };
    }

    const hit = this.physics.raycast(origin, dir.toArray(), GRAPPLE_RANGE);
    if (!hit) {
      // 没命中：预览点落在最大射程处，让玩家看得见「钩到这就到头了」
      return {
        valid: false,
        reason: `超出 ${GRAPPLE_RANGE.toFixed(1)}m`,
        anchor: origin.clone().addScaledVector(dir, GRAPPLE_RANGE),
        dist: GRAPPLE_RANGE,
      };
    }
    const anchor = origin.clone().addScaledVector(dir, hit.t);
    if (hit.normal) {
      anchor.x += hit.normal[0] * 0.02;
      anchor.y += hit.normal[1] * 0.02;
      anchor.z += hit.normal[2] * 0.02;
    }
    return { valid: true, anchor, dist: hit.t };
  }

  _startGrapple(anchor, dist, enemy = null, willHit = true) {
    const g = this.grapple;
    g.active = true;
    g.phase = 'travel';
    g.enemy = enemy || null;
    g.willHit = !!willHit;
    g.grabSent = false;
    g.anchor.copy(anchor);
    g.start.copy(this._handPos());
    g.hookPos.copy(g.start);
    g.travel = 0;
    g.travelTime = clamp(dist / HOOK_SPEED, 0.025, 0.36);
    g.time = 0;
    g.hold = 0;
    g.slow = 0;
    g.blocked = 0;
    g.superJumpWindow = 0;
    g.preJumpTimer = 0;
    g.superJumped = false;
    g.wasGroundedAtLatch = false;
    g.whip = 1.0;
    g.ropeLen = Math.max(2.0, dist) * G_ROPE_SLACK;
    this.player.noAirControl = false;
    this.player.grappleRoll = 0;
    this.rope.visible = true;
    if (this.ropeLine) this.ropeLine.visible = true;
    this.hook.visible = true;
    this.hook.position.copy(g.hookPos);
    this.cooldownMax = GRAPPLE_CD;
    this.audio?.playGrappleFire?.();
    this._updateRope();
    this._flash('钩锁发射');
  }

  _spawnSparks(pos) {
    for (let i = 0; i < this.sparks.length; i++) {
      const sp = this.sparks[i];
      sp.mesh.position.copy(pos);
      sp.mesh.visible = true;
      const a = (i / this.sparks.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const speed = 3.2 + Math.random() * 5.8;
      sp.vel.set(Math.cos(a) * speed, 1.5 + Math.random() * 4.2, Math.sin(a) * speed);
      sp.maxLife = 0.22 + Math.random() * 0.16;
      sp.life = sp.maxLife;
      sp.mesh.material.opacity = 1;
    }
  }

  _updateSparks(dt) {
    for (const sp of this.sparks) {
      if (sp.life <= 0) continue;
      sp.life -= dt;
      if (sp.life <= 0) {
        sp.life = 0;
        sp.mesh.visible = false;
        continue;
      }
      sp.vel.y -= 18 * dt;
      sp.mesh.position.addScaledVector(sp.vel, dt);
      sp.mesh.lookAt(sp.mesh.position.clone().add(sp.vel));
      sp.mesh.material.opacity = sp.life / sp.maxLife;
    }
  }

  /** 探路者招牌「听声咔嚓按空格」撑杆跳（Slingshot Super-Jump） */
  _triggerSuperJump(dir) {
    const g = this.grapple;
    if (g.superJumped) return;
    g.superJumped = true;
    g.superJumpWindow = 0;
    g.preJumpTimer = 0;
    const p = this.player;
    const v = p.vel;
    // 强力垂直抛射 + 轻微朝前切向助推，拉出标志性高弧线甩钩轨迹
    v.y = Math.max(v.y + MOVE.jumpVel * 0.9, MOVE.jumpVel * 1.36);
    const fwd = p.forwardVector(new THREE.Vector3());
    fwd.y = 0;
    if (fwd.lengthSq() > 1e-4) {
      fwd.normalize();
      v.x += fwd.x * 3.4;
      v.z += fwd.z * 3.4;
    }
    p.onGround = false;
    p.state = STATE.AIR;
    p.jumpCount = Math.max(p.jumpCount, 1);
    p.camKickX = (p.camKickX || 0) + 0.022;
    this.audio?.jump?.();
    this._flash('超级撑杆跳');
    // 略微收紧初始绳长上限，防止起跳后瞬间松弛
    if (dir) g.ropeLen = Math.max(2.0, g.ropeLen * 0.96);
  }

  _releaseGrapple() {
    this.grapple.active = false;
    this.grapple.phase = 'none';
    // 抓到敌人时松手，把对方从冻结里放出来
    if (this.grapple.enemy) {
      // 网络玩家：通知对方解除被抓状态（本地不写它的位置）
      if (this.grapple.enemy.isRemote && this.onGrab) {
        try { this.onGrab(this.grapple.enemy, 'end'); } catch { /* 网络层异常不影响脱钩 */ }
      }
      this.grapple.enemy.frozen = false;
      this.grapple.enemy = null;
    }
    this.grapple.willHit = true;
    this.grapple.grabSent = false;
    this.grapple.time = 0;
    this.grapple.hold = 0;
    this.grapple.slow = 0;
    this.grapple.blocked = 0;
    this.grapple.awayTime = 0;
    this.grapple.superJumpWindow = 0;
    this.grapple.preJumpTimer = 0;
    this.grapple.superJumped = false;
    this.player.noAirControl = false;
    this.player.gravityScale = 1;
    this.player.grappleRoll = 0;
    this.audio?.updateGrappleWinch?.(false, 0);
    this.rope.visible = false;
    if (this.ropeLine) this.ropeLine.visible = false;
    this.hook.visible = false;
  }

  /**
   * 脱钩：保留完整高速水平动量（衔接落地滑铲），并给过檐垂直小跳助推。
   */
  _detachGrapple(withBoost) {
    const v = this.player.vel;
    const horiz = Math.hypot(v.x, v.z);
    if (withBoost) {
      if (v.y < G_DETACH_VERT_MAX) {
        v.y = Math.min(G_DETACH_VERT_MAX, v.y + G_DETACH_BOOST);
      }
      // 上楼钩贴墙到达屋檐时，水平速度常被墙面清零；补一脚朝向屋檐内侧的跨檐推力，稳稳落上楼顶
      const a = this.grapple.anchor;
      const hx = a.x - this.player.pos.x;
      const hz = a.z - this.player.pos.z;
      const hd = Math.hypot(hx, hz);
      if (a.y > this.player.pos.y - 0.6 && hd > 0.05 && hd < 2.6) {
        const nx = hx / hd, nz = hz / hd;
        const into = v.x * nx + v.z * nz;
        if (into < 3.4) {
          v.x += nx * (3.4 - into);
          v.z += nz * (3.4 - into);
        }
      }
    }
    // 把摆荡高速写入空中保速下限，落地接 C 滑铲即可丝滑延续高速
    if (horiz > MOVE.sprintSpeed) {
      this.player.airSpeedFloor = Math.max(this.player.airSpeedFloor || 0, Math.min(27, horiz));
    }
    this.audio?.playGrappleDetach?.(!!withBoost && horiz > 12);
    this._releaseGrapple();
  }

  _updateGrapple(dt, input) {
    const g = this.grapple;

    // ---- 抓到敌人：把对方拉到面前，途中冻结它的 AI，准心锁在它身上 ----
    if (g.phase === 'pullEnemy' && g.enemy) {
      const e = g.enemy;
      if (!e.alive) { this._releaseGrapple(); return; }

      // 网络玩家：位置权威在他自己手里。这里只发「抓取中」请求，
      // 由对方朝我移动并照常上报，本地绝不改它的坐标 ——
      // 否则服务端快照会在松手后把它拉回原地。
      if (e.isRemote) {
        // 只发一次 start，否则每秒 30 次请求
        if (this.onGrab && !g.grabSent) {
          g.grabSent = true;
          try { this.onGrab(e, 'start'); } catch { /* 忽略 */ }
        }
        this._lockAimOn(e);
        g.anchor.copy(e.pos);
        g.anchor.y += 1.0;
        this._updateRope();
        // 远程分支原来直接 return：既不判到位，也不累加 g.time，
        // 结果绳子一直挂着（超时也永不触发）。这里补上两者。
        g.time += dt;
        const dNow = this.player.eyePosition.distanceTo(e.pos);
        if (dNow <= G_ENEMY_REMOTE_ARRIVE || g.time > G_ENEMY_PULL_MAX) {
          this._releaseGrapple();
        }
        return;
      }

      const target = this.player.eyePosition.clone();
      target.y -= 0.9;                       // 拉到胸口高度，不是眼睛
      // 注意：不能写 target.sub(e.pos)，Vector3.sub 会原地改写 target，
      // 下面 e.pos.copy(target) 就会把方向向量当成玩家位置拷进去。
      const to = new THREE.Vector3().subVectors(target, e.pos);
      const d = to.length();
      e.frozen = true;

      g.time += dt;

      // 僵直阶段：命中后先定住，位置不动，只冻结 AI、锁准心、让绳子挂在原地
      if (g.time < G_ENEMY_STUN) {
        if (e.root) e.root.position.copy(e.pos);
        this._lockAimOn(e);
        g.anchor.copy(e.pos);
        g.anchor.y += 1.0;
        this._updateRope();
        return;
      }

      // 到位（带容差）或超时 → 就地取消钩子。容差是必须的：
      // 步长按 d-STOP 收敛，逼近时会无限趋近而永不命中，钩子就会一直挂着。
      if (d <= G_ENEMY_STOP_DIST + G_ENEMY_ARRIVE_EPS || g.time > G_ENEMY_PULL_MAX) {
        this._releaseGrapple();
        return;
      }
      const step = Math.min(d - G_ENEMY_STOP_DIST, G_ENEMY_PULL_SPEED * dt);
      e.pos.addScaledVector(to.normalize(), step);
      if (e.root) e.root.position.copy(e.pos);
      this._lockAimOn(e);
      // 钩子跟着敌人走
      g.anchor.copy(e.pos);
      g.anchor.y += 1.0;
      this._updateRope();
      return;
    }

    // 脱钩途径（不含空格）：蹲下（crouch）、视线转离、被挡、低速超时、最长 4s、
    // 贴到钩点、按 T 主动取消。空格只起跳、不断钩 —— 见下面 pull 分支的说明。
    if (input.crouchPressed) {
      this._detachGrapple(true);
      return;
    }

    if (g.phase === 'travel') {
      // 飞行末段若玩家提前按了空格，记入 0.14s 预输入缓冲，命中瞬间立刻接出撑杆跳
      if (input.jumpPressed && (this.player.onGround || this.player.coyote > 0)) {
        g.preJumpTimer = G_PRE_JUMP_BUFFER;
      } else if (g.preJumpTimer > 0) {
        g.preJumpTimer = Math.max(0, g.preJumpTimer - dt);
      }
      g.travel += dt;
      g.whip = Math.max(0.25, 1 - g.travel / Math.max(0.01, g.travelTime) * 0.7);
      const t = Math.min(1, g.travel / Math.max(0.01, g.travelTime));
      g.hookPos.lerpVectors(g.start, g.anchor, t);
      this._updateRope();
      if (t >= 1) {
        // 飞完还没勾到东西：自毁并播放空回音，退还这次充能
        if (!g.willHit) {
          this.audio?.playGrappleMiss?.();
          this._releaseGrapple();
          this.charges = Math.min(this.maxCharges, this.charges + 1);
          this._flash('钩锁落空');
          return;
        }
        // 命中敌人：播放咬合音与火花，进入拉敌人分支
        if (g.enemy && g.enemy.alive) {
          g.phase = 'pullEnemy';
          g.time = 0;
          g.whip = 0.2;
          this.audio?.playGrappleLatch?.(true);
          this._spawnSparks(g.anchor);
          if (!g.enemy.isRemote) g.enemy.frozen = true;
          this.player.noAirControl = false;
          this.player.gravityScale = 1;
          this._flash('抓到敌人');
          return;
        }
        // 命中实体墙面/地面：播放标志性清脆「咔嚓 CLANK」+ 锚点火花 + 相机微振 + 开启撑杆跳窗口
        g.phase = 'pull';
        g.time = 0;
        g.slow = 0;
        g.blocked = 0;
        g.awayTime = 0;
        g.whip = 0.55;
        g.wasGroundedAtLatch = this.player.onGround || this.player.coyote > 0;
        g.superJumpWindow = g.wasGroundedAtLatch ? G_SUPER_JUMP_WINDOW : 0;
        const body0 = this.player.pos.clone();
        body0.y += 1.0;
        g.ropeLen = Math.max(2.0, g.anchor.distanceTo(body0) * G_ROPE_SLACK);
        this.audio?.playGrappleLatch?.(false);
        this._spawnSparks(g.anchor);
        this.player.camKickX = (this.player.camKickX || 0) + 0.012;
        this.player.shake = Math.min(1, (this.player.shake || 0) + 0.12);
        this.player.gravityScale = G_GRAV_MAX;
        this.player.noAirControl = true;
        if (g.preJumpTimer > 0 && g.wasGroundedAtLatch) {
          const d0 = g.anchor.clone().sub(body0).normalize();
          this._triggerSuperJump(d0);
        }
      } else {
        // 飞行阶段玩家仍有完整控制权（可以正常走位/准备起跳）
        this.player.noAirControl = false;
      }
      return;
    }

    this.player.noAirControl = true;

    g.time += dt;
    g.whip = Math.max(0, g.whip - dt * 4.5);

    const body = this.player.pos.clone();
    body.y += 1.0;
    const to = g.anchor.clone().sub(body);
    const dist = Math.max(0.0001, to.length());
    const dir = to.multiplyScalar(1 / dist);      // 指向钩点

    // 撑杆跳窗口判定：在「咔嚓」命中后的 0.24s 内按空格即触发超级抛射
    if (g.superJumpWindow > 0 && !g.superJumped) {
      g.superJumpWindow = Math.max(0, g.superJumpWindow - dt);
      if (input.jumpPressed) {
        this._triggerSuperJump(dir);
      }
    }

    // 脱钩条件（针对 Apex 上楼钩/绕檐钩防提前断钩）：
    //   1) 视线偏离：普通 105°，脚底还在锚点下方爬檐且近距时放宽到 122°，并加 0.11s 防抖缓冲；
    //   2) 遮挡断绳：忽略距锚点 <1.8m 的屋檐/护栏边缘擦碰，且上升中不累计遮挡，避免绕檐必断；
    //   3) 贴近脱钩：脚底还在屋檐下方时收紧到 0.85m（不在屋檐下 1.55m 提前松手摔下去），
    //      脚底接近/越过屋檐高度后恢复 1.55m 顺滑脱钩上楼。
    const eye = this.player.eyePosition;
    const fwdView = this.player.forwardVector(new THREE.Vector3());
    const toHook = g.anchor.clone().sub(eye);
    const dEye = toHook.length();
    const horizDist = Math.hypot(g.anchor.x - this.player.pos.x, g.anchor.z - this.player.pos.z);
    // 脚底未越过锚点高度（留 +0.08m 过檐余量）前都视为仍在爬檐，避免差 10~20cm 提前断钩撞墙面
    const climbingUp = g.anchor.y > this.player.pos.y - 0.08;
    let awayNow = false;
    let blocked = 0;
    if (dEye > 0.5) {
      const n = toHook.clone().multiplyScalar(1 / dEye);
      const maxAng = (climbingUp && dEye < 5.5) ? G_CLIMB_DETACH_ANGLE : G_DETACH_ANGLE;
      awayNow = fwdView.dot(n) < Math.cos(maxAng);
      // 屋檐/墙角在锚点附近 1.8m 内的遮挡属于正常绕檐拉升，不判定为被堵死
      const checkDist = dEye - 1.8;
      if (checkDist > 0.4 && this.player.vel.y <= 2.0) {
        const cut = this.physics.raycast(eye, n.toArray(), checkDist);
        blocked = cut ? g.blocked + dt : Math.max(0, g.blocked - dt * 2);
      } else {
        blocked = Math.max(0, g.blocked - dt * 2);
      }
    }
    g.awayTime = awayNow ? g.awayTime + dt : 0;
    g.blocked = blocked;
    g.slow = (this.player.vel.length() < G_LOW_SPEED && !climbingUp) ? g.slow + dt : 0;

    const detachDist = climbingUp ? G_CLIMB_DETACH_DIST : G_DETACH_DIST;
    const clearedLedge = !climbingUp && (this.player.pos.y >= g.anchor.y + 0.08) && dist < G_DETACH_DIST;
    if (dist < detachDist || clearedLedge || g.awayTime >= G_AWAY_TIME || blocked > G_BLOCKED_TIME
      || g.slow > G_LOW_SPEED_TIME || g.time > G_MAX_ATTACHED) {
      this._detachGrapple(true);
      return;
    }

    // ---- 探路者核心摆荡与甩钩物理（r5apex 牵引 + 无死锁切向钟摆加速） ----
    const vel = this.player.vel;
    const ramp = G_RAMP_MIN + (G_RAMP_MAX - G_RAMP_MIN) * Math.min(1, g.time / G_RAMP_TIME);
    let along = vel.dot(dir);
    const across = vel.clone().addScaledVector(dir, -along);
    if (along < ramp) along = Math.min(ramp, along + G_ACCEL * dt);

    // 下落分量原样保留：横绳减速不跟重力抢
    const kept = new THREE.Vector3();
    if (across.y < 0) {
      kept.y = across.y;
      across.y = 0;
    }

    // WASD + 视角侧转：投影到垂直绳子的切平面，解除原先 tangential0 > 2.0 的死锁！
    // 只要你按 A/D 或侧转视角同时按 W，即使起手横速为 0 也能立刻甩出强劲的钟摆弧线。
    const fwdIn = input.fwd || 0;
    const sideIn = input.side || 0;
    let steeringSide = false;
    if (fwdIn || sideIn) {
      const wish = new THREE.Vector3(
        -Math.sin(this.player.yaw) * fwdIn + Math.cos(this.player.yaw) * sideIn,
        0,
        -Math.cos(this.player.yaw) * fwdIn - Math.sin(this.player.yaw) * sideIn,
      );
      const wishLen = Math.min(1, wish.length());
      const radialWish = wish.dot(dir);
      if (radialWish > 0.05) {
        along += G_AIR_ACCEL * 0.75 * dt * Math.min(1, radialWish) * wishLen;
      }
      const w = wish.clone().addScaledVector(dir, -radialWish);
      const wLen = w.length();
      // 只有当输入在垂直绳子方向有明显分量（按 A/D 或视角已偏离钩点 >15° 时按 W）才施加切向甩钩推力；
      // 正对钩点纯按 W 依然是干脆的直线拉近。
      if (wLen > 0.24 && wishLen > 1e-3) {
        steeringSide = true;
        w.multiplyScalar(1 / wLen);
        const d = across.dot(w);
        if (d > 0) {
          kept.addScaledVector(w, d);
          across.addScaledVector(w, -d);
        }
        const room = G_AIR_SPEED_MAX * wishLen - across.dot(w) - kept.dot(w);
        if (room > 0) kept.addScaledVector(w, Math.min(G_AIR_ACCEL * dt * Math.min(1, wLen * 1.25), room));
      }
    }

    // 动态收短绳长（拉近时不松弛，向外甩时绳子绷紧转化为高切向弧速）
    if (dist < g.ropeLen) {
      g.ropeLen = Math.max(2.0, Math.min(g.ropeLen, dist + 0.14));
    }
    const ropeLen = g.ropeLen || (dist * G_ROPE_SLACK);
    const swinging = steeringSide || dist > ropeLen * G_SWING_TAUT || across.length() > 3.0;
    const left = across.length();
    if (left > 1e-4) {
      const decel = swinging ? G_SWING_DECEL : G_DECEL;
      across.multiplyScalar(Math.max(0, left - decel * dt) / left);
    }

    const nv = dir.clone().multiplyScalar(along).add(across).add(kept);

    // 上楼钩贴墙提拉：当锚点仍在脚底上方且玩家已贴近墙面（horizDist < 2.8m），
    // 把撞墙受阻的拉力转化为稳定向上提拉，顺滑直冲过屋檐而非贴在墙面卡停。
    if (climbingUp && horizDist < 2.8) {
      nv.y = Math.max(nv.y, 10.5);
    }

    // 绳长约束：绷直后禁止继续远离锚点，径向远离分量直接转成球面切向速度
    if (dist > ropeLen) {
      const radial = nv.dot(dir);
      if (radial < 0) nv.addScaledVector(dir, -radial);
    }

    // 重力缩放：钩点陡在下方时全重力，否则 0.24~0.72
    let grav = 1;
    if (dir.y >= -0.5) {
      const flat = new THREE.Vector3(dir.x, 0, dir.z);
      if (flat.lengthSq() > 1e-6) flat.normalize();
      const awayV = clamp(-nv.dot(flat) / G_GRAV_SPEED_REF, 0, 1);
      const fallV = nv.y < 0 ? clamp(-nv.y / G_GRAV_SPEED_REF, 0, 1) : 0;
      grav = G_GRAV_MIN + (G_GRAV_MAX - G_GRAV_MIN) * Math.max(awayV, fallV);
    }
    this.player.gravityScale = grav;

    nv.y -= MOVE.gravity * grav * dt;
    nv.y = Math.max(nv.y, -60);
    vel.copy(nv);

    // 钟摆相机侧倾（随横向摆荡速度平滑倾斜 ±6.5°）+ 绞盘实时声效
    const rightVec = new THREE.Vector3(Math.cos(this.player.yaw), 0, -Math.sin(this.player.yaw));
    const latSpeed = vel.dot(rightVec);
    this.player.grappleRoll = clamp(-latSpeed * 0.0055, -0.115, 0.115);
    this.audio?.updateGrappleWinch?.(true, vel.length());

    this._updateRope();
  }

  _handPos() {
    const start = this.player.eyePosition;
    const dir = this.player.forwardVector(new THREE.Vector3());
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    // 探路者左手腕部钩爪发射器出绳
    start.addScaledVector(right, -0.26).addScaledVector(dir, 0.26);
    start.y -= 0.16;
    return start;
  }

  _updateRope() {
    const g = this.grapple;
    if (!g.active) return;
    const start = this._handPos();
    const end = g.phase === 'travel' ? g.hookPos : g.anchor;
    const v = end.clone().sub(start);
    const len = v.length();
    if (len < 0.05) return;
    const dirN = v.clone().multiplyScalar(1 / len);
    this.rope.position.copy(start).add(end).multiplyScalar(0.5);
    this.rope.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirN);
    this.rope.scale.set(1, len, 1);
    this.hook.position.copy(end);
    this.hook.lookAt(start);

    // 更新 14 段动态甩绳波纹线（发射与刚咬合瞬间有明显弹性弧波，拉直后与钢索合一）
    if (this.ropeLine) {
      const arr = this.ropeLine.geometry.attributes.position.array;
      const side = new THREE.Vector3().crossVectors(dirN, new THREE.Vector3(0, 1, 0));
      if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
      else side.normalize();
      const up = new THREE.Vector3().crossVectors(side, dirN).normalize();
      const amp = g.whip * Math.min(0.45, len * 0.035);
      const phase = (g.time + g.travel) * 26;
      const N = 14;
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1);
        const env = Math.sin(u * Math.PI);
        const wave = Math.sin(u * Math.PI * 3 - phase) * amp * env;
        const sag = -amp * 0.35 * env;
        const px = start.x + v.x * u + side.x * wave + up.x * sag;
        const py = start.y + v.y * u + side.y * wave + up.y * sag;
        const pz = start.z + v.z * u + side.z * wave + up.z * sag;
        arr[i * 3 + 0] = px;
        arr[i * 3 + 1] = py;
        arr[i * 3 + 2] = pz;
      }
      this.ropeLine.geometry.attributes.position.needsUpdate = true;
    }
  }

  /**
   * 沿视线找紧贴入口的下一面：墙面、朝上/朝下的平台面都算
   * （平台厚度要能打穿，所以底面不能被当成“天花板”跳过）。
   */
  _nextPortalSurface(origin, dir, maxDist) {
    const start = origin.clone();
    let travelled = 0;
    for (let i = 0; i < 8; i++) {
      const left = maxDist - travelled;
      if (left <= 0.05) return null;
      const hit = this.physics.raycast(start, dir.toArray(), left);
      if (!hit) return null;
      const n = hit.normal
        ? new THREE.Vector3(hit.normal[0], hit.normal[1], hit.normal[2]).normalize()
        : new THREE.Vector3(0, 1, 0);
      if (hit.t > 0.02) {
        return {
          pt: start.clone().addScaledVector(dir, hit.t),
          normal: n,
          dist: travelled + hit.t,
        };
      }
      start.addScaledVector(dir, hit.t + 0.05);
      travelled += hit.t + 0.05;
    }
    return null;
  }

  // ---------------- 穿越门（墙体两侧 / 屋角斜向，多对） ----------------
  _computePortal() {
    const origin = this.player.eyePosition;
    const dir = this.player.forwardVector(new THREE.Vector3());
    const hit = this.physics.raycast(origin, dir.toArray(), PORTAL_RANGE);
    if (!hit) return { valid: false, reason: '不可打穿 · 未命中' };
    const n = hit.normal
      ? new THREE.Vector3(hit.normal[0], hit.normal[1], hit.normal[2]).normalize()
      : new THREE.Vector3(0, 1, 0);
    // 墙面 / 朝上的地面与屋顶 / 朝下的平台底面都可开
    // （从下往上打平台底面要能打穿，所以不再拒绝朝下的面）
    // 注：朝上的水平面允许开门 —— 站在平台上往下打是合法用法，
    // 真正要拦的是「落点落进实体内部（地底）」，那由下面的 embedded() 判定。

    const nearPoint = origin.clone().addScaledVector(dir, hit.t);
    let far = null;

    // 命中面若是实心盒（或紧贴盒面），直接用盒子背面：入口→出口之间全是墙体
    let entryBox = hit.box;
    if (!entryBox) {
      const q = nearPoint.clone().addScaledVector(dir, 0.06);
      const found = this.physics.query(
        [q.x - 0.02, q.y - 0.02, q.z - 0.02],
        [q.x + 0.02, q.y + 0.02, q.z + 0.02],
      );
      entryBox = found.find((b) => b.tag !== 'floor') || null;
    }
    if (entryBox && entryBox.min && entryBox.max) {
      const ex = boxExitT(origin, dir, entryBox.min, entryBox.max);
      if (ex && ex.t > hit.t + 0.03) {
        const dd = ex.t - hit.t;
        if (dd <= PORTAL_MAX_DEPTH) {
          const pt = origin.clone().addScaledVector(dir, ex.t);
          const fn = new THREE.Vector3(ex.normal[0], ex.normal[1], ex.normal[2]).normalize();
          if (pt.clone().sub(nearPoint).dot(n) < -0.01) {
            far = { pt, fn, dist: dd };
          }
        }
      }
    }

    // 网格/地图：只接受紧贴入口的下一面（墙体背面/屋顶）；隔着空气的远处墙不算
    if (!far) {
      const fwdOrigin = nearPoint.clone().addScaledVector(dir, 0.03);
      const fw = this._nextPortalSurface(fwdOrigin, dir, 2.0);
      if (fw) {
        far = { pt: fw.pt, fn: fw.normal.clone(), dist: fw.dist };
      }
    }
    // 零厚度网格墙没有背面：按墙厚在入口正后方合成出口，保证两点之间是墙体
    if (!far) {
      far = {
        pt: nearPoint.clone().addScaledVector(dir, PORTAL_SYNTH_THICK),
        fn: n.clone().negate(),
        dist: PORTAL_SYNTH_THICK,
        synthetic: true,
      };
    }
    if (!far) return { valid: false, reason: '不可打穿 · 未找到墙体另一面/墙体太厚' };

    const nearNormal = n.clone();
    const farNormal = far.fn.clone();
    const nearCenter = nearPoint.clone().addScaledVector(nearNormal, 0.04);
    const farCenter = far.pt.clone().addScaledVector(farNormal, 0.04);

    // 高处门挂连线：入口、出口各自判断；朝上的屋顶/地面（建筑顶部平面）不挂
    const nearLift = this._liftFor(nearCenter, nearNormal);
    const farLift = this._liftFor(farCenter, farNormal);

    // 落点合法性：不能落在建筑底部/墙里，必须有站立空间
    const nearPos = this._landingAt(nearCenter, nearNormal);
    const farPos = this._landingAt(farCenter, farNormal);
    if (!farPos || !nearPos) {
      return { valid: false, reason: '落点不合法 · 建筑底部/无立足点' };
    }
    // 兜底：只把「落点落在实体里（地底）」判为不合法。
    // 站在平台上朝下打是合法玩法（出口落在平台下方的地面），所以不限制入口朝向。
    const inSolid = (p) => {
      // (a) 落点严格位于某个碰撞盒内部 —— 最典型的就是地面砖里面
      if (this.physics.query) {
        const e = 0.02;
        const found = this.physics.query(
          [p.x - e, p.y - e, p.z - e],
          [p.x + e, p.y + e, p.z + e],
        ) || [];
        for (const b of found) {
          if (!b.min || !b.max) continue;
          if (p.x > b.min[0] + 0.03 && p.x < b.max[0] - 0.03
            && p.y > b.min[1] + 0.03 && p.y < b.max[1] - 0.03
            && p.z > b.min[2] + 0.03 && p.z < b.max[2] - 0.03) return true;
        }
      }
      // (b) 头顶被朝下的实体面压住 —— 落在地面/楼板下方的夹层里，站不起来
      const h = (this.player.height || 1.8) + 0.15;
      const up = this.physics.raycast([p.x, p.y, p.z], [0, 1, 0], h);
      if (up && up.normal && up.normal[1] < -0.3) return true;
      return false;
    };
    if (inSolid(nearPos) || inSolid(farPos)) {
      return { valid: false, reason: '落点不合法 · 落在地面以下' };
    }

    // 无限城是 400m 周期 wrap：不要生成跨越 ±200 边界的门，否则目标坐标会被绕到几百米外
    const wrap = this.physics.wrap;
    if (wrap) {
      const inside = (p) => p.x >= wrap.minX && p.x <= wrap.maxX && p.z >= wrap.minZ && p.z <= wrap.maxZ;
      if (!inside(nearPoint) || !inside(far.pt) || (nearPos && !inside(nearPos)) || !inside(farPos)) {
        return { valid: false, reason: '不可打穿 · 跨越无限城边界' };
      }
    }

    return {
      valid: true,
      nearLift,
      farLift,
      nearCenter,
      farCenter,
      nearNormal,
      farNormal,
      nearPos,
      farPos,
      dist: far.dist,
    };
  }

  /**
   * 出口落脚点：门开在地面/屋顶上就直接站在该表面；开在墙面上就在门前找地面，
   * 地面离门太远（高处墙面）时按门的高度出现，避免被强行拉到地面。
   */
  /**
   * 在某点下方找可站立的地面高度。
   * 优先用高度场（无限城那类地形），没有高度场就向下打射线找盒子顶面。
   * 返回 null 表示下方是空的（打不到地面）。
   */
  _groundBelow(x, z, fromY, maxDrop = 30) {
    if (this.physics.groundHeightAt) {
      const g = this.physics.groundHeightAt(x, z, fromY);
      if (g != null) return g;
    }
    const hit = this.physics.raycast([x, fromY, z], [0, -1, 0], maxDrop);
    // 只认朝上的顶面：从实体内部往下打会命中底面（法线朝下），那不是地面
    if (hit && hit.normal && hit.normal[1] > 0.3) return fromY - hit.t;
    return null;
  }

  _landingAt(center, normal) {
    const height = this.player.height || 1.8;
    const radius = 0.36;
    const hasRoom = (q) => (this.physics.hasHeadroom ? this.physics.hasHeadroom(q, height, radius) : true);

    // 朝上的地面 / 屋顶 / 楼板：站在门所在表面，不要拉回地面
    if (normal.y > 0.5) {
      const onTop = center.clone().addScaledVector(normal, 0.12);
      return hasRoom(onTop) ? onTop : null;
    }

    // 朝下的天花板 / 平台底面：从门下方出现，优先落到下方地面
    if (normal.y < -0.5) {
      const p = center.clone();
      // 从门底面本身往下找（中心点可能已经在实心里，所以不能用 p.y 当起点）
      const ground = this._groundBelow(center.x, center.z, center.y - 0.05, 40);
      if (ground != null) {
        p.y = ground + 0.05;
        if (hasRoom(p)) return p;
      }
      // 下方没有地面：按门下方 1.9m 直接站人；站不住就判定无立足点
      p.y = center.y - 1.9;
      return hasRoom(p) ? p : null;
    }

    // 墙面：在门前 1.1m 找脚下地面（地面必须在门下方）
    const p = center.clone().addScaledVector(normal, 1.1);
    const ground = this._groundBelow(p.x, p.z, center.y + 2.5, 6);
    if (ground != null && ground < center.y - 0.1 && center.y - ground <= 2.5) {
      p.y = ground + 0.05;
      if (hasRoom(p)) return p;
    }
    p.y = center.y;
    if (hasRoom(p)) return p;
    if (ground != null) {
      p.y = ground + 0.05;
      if (hasRoom(p)) return p;
    }
    return null;
  }

  /**
   * 发射传送门信标弹：不直接开门，先打出一颗和步枪同速、无下坠的弹，
   * 命中落点后才在原地展开传送门。
   */
  _firePortalProbe(pv) {
    // 从枪口出膛，而不是从手部；拿不到枪口时退回手部位置
    const from = (this.weapons && this.weapons._muzzleWorld)
      ? this.weapons._muzzleWorld().clone()
      : this._handPos();
    const to = pv.nearCenter;
    const dir = to.clone().sub(from);
    const dist = dir.length();
    if (dist < 0.05) {
      this._commitPortal(pv);
      return;
    }
    dir.normalize();
    const p = this.probe;
    p.active = true;
    p.start.copy(from);
    p.pos.copy(from);
    p.dir.copy(dir);
    p.dist = dist;
    p.travel = 0;
    p.pv = pv;
    this.probeMesh.position.copy(from);
    this.probeMesh.visible = true;
    this.cooldownMax = PORTAL_CD;
    this._flash('信标已发射');
  }

  _updatePortalProbe(dt) {
    const p = this.probe;
    if (!p.active) return;
    p.travel += PORTAL_PROBE_SPEED * dt;
    if (p.travel >= p.dist) {
      // 命中：熄灭信标，在原地展开门
      p.active = false;
      p.pos.copy(p.start).addScaledVector(p.dir, p.dist);
      this.probeMesh.position.copy(p.pos);
      this.probeMesh.visible = false;
      const pv = p.pv;
      p.pv = null;
      if (pv) this._commitPortal(pv);
      return;
    }
    p.pos.copy(p.start).addScaledVector(p.dir, p.travel);
    this.probeMesh.position.copy(p.pos);
    // 轻微脉动，让弹体在远处也看得见
    const k = 1 + 0.25 * Math.sin(p.travel * 6);
    this.probeMesh.scale.setScalar(k);
  }

  _commitPortal(pv) {
    const slot = this.portalPool.find((p) => !p.inUse);
    if (!slot) {
      this._flash('传送门数量已达上限');
      return;
    }
    slot.inUse = true;
    this._setPortal(slot.a, pv.nearCenter, pv.nearNormal, false);
    this._setPortal(slot.b, pv.farCenter, pv.farNormal, false);
    // 命中瞬间门体从 0 展开，避免凭空跳出一整扇门
    slot.a.group.scale.setScalar(0.001);
    slot.b.group.scale.setScalar(0.001);
    const near = {
      group: slot.a.group, disc: slot.a.disc, line: slot.line,
      center: pv.nearCenter, normal: pv.nearNormal, pos: pv.nearPos,
      liftBottom: pv.nearLift, armed: false, wasInside: false,
    };
    const far = {
      group: slot.b.group, disc: slot.b.disc, line: slot.line2,
      center: pv.farCenter, normal: pv.farNormal, pos: pv.farPos,
      liftBottom: pv.farLift, armed: false, wasInside: false,
    };
    if (near.liftBottom) this._setLiftLine(near.line, near.center, near.liftBottom);
    else near.line.visible = false;
    if (far.liftBottom) this._setLiftLine(far.line, far.center, far.liftBottom);
    else far.line.visible = false;
    this.portalPairs.push({
      a: slot.a, b: slot.b, slot,
      line: slot.line, line2: slot.line2,
      near, far,
      life: PORTAL_LIFE,
      cd: 0.6,
      grow: 0,
    });
    this.cooldownMax = PORTAL_CD;
    this._flash('已部署');
  }

  /**
   * 高处门的地面接线点：沿门法线的水平方向斜向外，逐段试探直到找到
   * 有站立空间的地面；顶部平面（朝上的屋顶/地面）不挂线。
   */
  _liftFor(center, normal) {
    if (normal.y > 0.5) return null;
    let hx = normal.x, hz = normal.z;
    const hl = Math.hypot(hx, hz);
    if (hl < 0.2) {
      const px = this.player.pos.x - center.x;
      const pz = this.player.pos.z - center.z;
      const pl = Math.hypot(px, pz) || 1;
      hx = px / pl;
      hz = pz / pl;
    } else {
      hx /= hl;
      hz /= hl;
    }
    const height = this.player.height || 1.8;
    const hasRoom = (q) => (this.physics.hasHeadroom ? this.physics.hasHeadroom(q, height, 0.36) : true);
    for (const k of [1.0, 1.6, 2.4, 3.4, 4.6, 6.0, 7.5]) {
      const x = center.x + hx * k;
      const z = center.z + hz * k;
      // 朝下的门从板下方起算，避免射线起点落在板体内部
      const startY = normal.y < -0.5 ? center.y - 0.5 : center.y + 0.3;
      const from = new THREE.Vector3(x, startY, z);
      const hit = this.physics.raycast(from, [0, -1, 0], 200);
      let gy = hit && hit.t > 0.05 ? from.y - hit.t : null;
      if (gy == null && this.physics.groundHeightAt) {
        gy = this.physics.groundHeightAt(x, z, center.y - 0.2);
      }
      if (gy == null) continue;
      if (center.y - gy < 3.0) continue;
      const bottom = new THREE.Vector3(x, gy + 0.03, z);
      if (!hasRoom(bottom)) continue;
      return bottom;
    }
    return null;
  }

  _setLiftLine(line, top, bottom) {
    const v = top.clone().sub(bottom);
    const len = v.length();
    line.position.copy(bottom).addScaledVector(v, 0.5);
    line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize());
    line.scale.set(1, len, 1);
    line.visible = len > 0.3;
  }

  _updatePortals(dt) {
    this._linePhase += dt * 4;
    if (this._lineMat) this._lineMat.opacity = 0.55 + 0.22 * Math.sin(this._linePhase);
    for (let i = this.portalPairs.length - 1; i >= 0; i--) {
      const p = this.portalPairs[i];
      p.life -= dt;
      p.cd = Math.max(0, p.cd - dt);
      if (p.life <= 0) {
        this._hidePair(p);
        this.portalPairs.splice(i, 1);
        continue;
      }
      p.near.disc.rotation.z += dt * 1.6;
      p.far.disc.rotation.z -= dt * 1.8;
      // 命中后的展开动画：从 0 长到 1，带一点回弹感
      if (p.grow < 1) {
        p.grow = Math.min(1, p.grow + dt / PORTAL_PROBE_GROW);
        const t = p.grow;
        const e = 1 - Math.pow(1 - t, 3);
        const s = 0.001 + e * 1.12 - (t >= 1 ? 0.12 : 0);
        p.a.group.scale.setScalar(s);
        p.b.group.scale.setScalar(s);
      }
      // 两条高处连线（入口/出口各一条）碰一下就传送到该门再穿到另一门
      if (p.near.liftBottom) this._updateLine(p, p.near, p.far);
      if (p.far.liftBottom) this._updateLine(p, p.far, p.near);
      const over = (end) => {
        if (!end || end.normal.y <= 0.5) return false;
        const dx = this.player.pos.x - end.center.x;
        const dz = this.player.pos.z - end.center.z;
        const dy = this.player.pos.y - end.center.y;
        return Math.hypot(dx, dz) < 1.05 && dy > -0.6 && dy < 1.0;
      };
      const oNear = over(p.near);
      const oFar = over(p.far);
      const fireNear = oNear && !p.near.wasInside;
      const fireFar = oFar && !p.far.wasInside;
      p.near.wasInside = oNear;
      p.far.wasInside = oFar;
      if (p.cd > 0) continue;
      const body = this.player.pos.clone();
      body.y += 0.9;
      const v = this.player.vel;
      // 地面/屋顶门：走过就穿（从外侧踏入才触发）
      if (fireNear) {
        this._teleportThrough(p, p.far);
        return;
      }
      if (fireFar) {
        this._teleportThrough(p, p.near);
        return;
      }
      if (body.distanceTo(p.near.center) < 1.05 && v.dot(p.near.normal) < -0.2) {
        this._teleportThrough(p, p.far);
        return;
      }
      if (body.distanceTo(p.far.center) < 1.05 && v.dot(p.far.normal) < -0.2) {
        this._teleportThrough(p, p.near);
        return;
      }
    }
  }

  /**
   * 高处连线：碰到线 → 先传到该门的落点，再穿到另一扇门。
   * 边沿触发（armed），离开连线才重新武装，避免落点/门附近反复触发。
   */
  _updateLine(pair, end, other) {
    if (!end.line || !end.line.visible) return;
    const feet = this.player.pos;
    const body = feet.clone();
    body.y += 0.9;
    const topY = Math.max(end.center.y, end.liftBottom.y + 0.4);
    const lineD = distPointSegment(body, end.center, end.liftBottom);
    const onLine = lineD < 1.0 && feet.y > end.liftBottom.y - 1.0 && feet.y < topY - 0.15;
    if (!end.armed) {
      if (!onLine) end.armed = true;
      return;
    }
    if (pair.cd > 0 || !onLine) return;
    this._rideLine(pair, end, other);
  }

  _rideLine(pair, end, other) {
    const from = this.player.pos.clone();
    const via = end.pos.clone();
    const to = other.pos.clone();
    const dA = from.distanceTo(via);
    const dB = via.distanceTo(to);
    pair.cd = 1.2;
    pair.near.armed = false;
    pair.far.armed = false;
    this.player.vel.set(0, 0, 0);
    this.player.onGround = false;
    this.player.state = STATE.AIR;
    // 一条完整路径（地面 → 门 → 另一扇门），中途不停顿
    this.transit = {
      t: 0,
      dur: clamp((dA + dB) / TRANSIT_SPEED, 0.05, 2.2),
      from,
      via,
      to,
      dA,
      dB,
      out: other.normal.clone(),
    };
    this.hud?.portalFlash?.();
    this._flash('连线传送');
  }

  _teleportThrough(pair, dest) {
    const to = dest.pos.clone();
    const from = this.player.pos.clone();
    const path = from.distanceTo(to);
    pair.cd = 1.2;
    // 落地后两条连线都先 disarm，避免落点就在线顶被立刻拉回去
    if (pair.near) pair.near.armed = false;
    if (pair.far) pair.far.armed = false;
    this.player.vel.set(0, 0, 0);
    this.player.onGround = false;
    this.player.state = STATE.AIR;
    this.transit = {
      t: 0,
      dur: clamp(path / TRANSIT_SPEED, 0.03, 2.0),
      from,
      to,
      out: dest.normal.clone(),
    };
    this.hud?.portalFlash?.();
    this._flash('穿梭中');
  }

  _updateTransit(dt) {
    const tr = this.transit;
    if (!tr) return;
    tr.t += dt;
    const k = clamp(tr.t / tr.dur, 0, 1);
    const e = k * k * (3 - 2 * k);
    if (tr.via) {
      // 地面 → 门 → 另一扇门：按总路程推进，中途没有停顿
      const total = tr.dA + tr.dB;
      const d = e * total;
      if (d <= tr.dA || tr.dB < 1e-4) {
        const u = tr.dA > 1e-4 ? Math.min(1, d / tr.dA) : 1;
        this.player.pos.lerpVectors(tr.from, tr.via, u);
      } else {
        const u = Math.min(1, (d - tr.dA) / tr.dB);
        this.player.pos.lerpVectors(tr.via, tr.to, u);
      }
    } else {
      this.player.pos.lerpVectors(tr.from, tr.to, e);
    }
    this.player.vel.set(0, 0, 0);
    this.player.onGround = false;
    this.player.state = STATE.AIR;
    this.player._applyCamera?.(dt, {});
    if (k >= 1) {
      this.player.pos.copy(tr.to);
      const out = tr.out;
      this.player.vel.set(out.x * 6.0, Math.max(1.2, this.player.vel.y), out.z * 6.0);
      this.player.jumpCount = 0;
      this.transit = null;
      this._flash('已穿越');
    }
  }

  _updateHud() {
    if (!this.hud?.setAbility) return;
    let state;
    if (this.msgTimer > 0) state = this.msg;
    else if (this.transit) state = '穿梭中';
    else if (this.preview) state = '预览';
    else if (this.mode === 'grapple' && this.grapple.active) {
      state = this.grapple.phase === 'travel' ? '钩锁飞行' : '牵引中';
    } else if (this.charges <= 0) {
      state = `冷却 ${this.cooldown.toFixed(1)}s`;
    } else if (this.charges < this.maxCharges) {
      state = `${this.charges}/${this.maxCharges} · ${this.cooldown.toFixed(1)}s`;
    } else state = `${this.charges}/${this.maxCharges} · READY`;
    const ratio = this.charges >= this.maxCharges || this.cooldownMax <= 0
      ? 1
      : clamp(1 - this.cooldown / this.cooldownMax, 0, 1);
    this.hud.setAbility(this.mode === 'portal' ? '穿越门' : '钩锁', state, ratio);
  }
}
