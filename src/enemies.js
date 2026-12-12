import * as THREE from 'three';
import { COMBAT } from './config.js';
import { PhysicsWorld, rayBox, rayCylinderY } from './physics.js';
import { loadKit } from './kit.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';

const _WHITE = new THREE.Color(0xffffff);
const _eMoveDir = new THREE.Vector3();
const _eSide = new THREE.Vector3();
const _eFwd = new THREE.Vector3();
const _eTan = new THREE.Vector3();

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, l, dt) => lerp(a, b, 1 - Math.exp(-l * dt));

const ENEMY_TYPES = {
  grunt: {
    shield: 100, hp: 100, speed: 3.6, fireRate: 0.5, burst: 3, accuracy: 0.62,
    color: 0xff2a9d, armor: 0x1b1224, scale: 1.0, slideChance: 0.25, wallChance: 0.35,
  },
  runner: {
    shield: 100, hp: 100, speed: 5.1, fireRate: 0.62, burst: 2, accuracy: 0.52,
    color: 0xffae2b, armor: 0x241a10, scale: 0.94, slideChance: 0.65, wallChance: 0.8,
  },
  heavy: {
    shield: 100, hp: 100, speed: 2.9, fireRate: 0.72, burst: 5, accuracy: 0.66,
    color: 0x8a5cff, armor: 0x171226, scale: 1.14, slideChance: 0.1, wallChance: 0.15,
  },
};

// 命中体积：躯干/腿沿用略窄于旧 AABB 的盒（覆盖手臂），头部改成细圆柱，
// 避免打头部旁边的空气也算爆头；半径带一点余量，但不超出模型太多。
const HIT_HEAD_Y = 1.30;
const HIT_LEG_Y = 0.60;
const HIT_BODY_HALF = 0.42;
const HIT_HEAD_RADIUS = 0.17;

const EDGE_CACHE = new Map();

function buildEnemyMesh(type) {
  const T = ENEMY_TYPES[type];
  const root = new THREE.Group();
  const armor = new THREE.MeshStandardMaterial({
    color: 0x2a2036, roughness: 0.5, metalness: 0.78,
    emissive: new THREE.Color(T.color), emissiveIntensity: 0.1,
  });
  const plate = new THREE.MeshStandardMaterial({
    color: 0x3a4256, roughness: 0.3, metalness: 0.94,
    emissive: new THREE.Color(0x213048), emissiveIntensity: 0.35,
  });
  const glow = new THREE.MeshStandardMaterial({
    color: 0x120008, emissive: new THREE.Color(T.color), emissiveIntensity: 3.6, roughness: 0.3,
  });
  const visor = new THREE.MeshStandardMaterial({
    color: 0x000000, emissive: new THREE.Color(0xff3344), emissiveIntensity: 4.2, roughness: 0.2,
  });

  const mk = (geo, mat, pos, parent = root, outline = false) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    if (outline) {
      let eg = EDGE_CACHE.get(geo);
      if (!eg) { eg = new THREE.EdgesGeometry(geo, 42); EDGE_CACHE.set(geo, eg); }
      const line = new THREE.LineSegments(eg, outlineMat);
      line.position.copy(m.position);
      line.rotation.copy(m.rotation);
      parent.add(line);
    }
    return m;
  };
  const outlineMat = new THREE.LineBasicMaterial({
    color: T.color, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending,
  });

  // 躯干
  const torso = new THREE.Group();
  torso.position.y = 1.02;
  root.add(torso);
  mk(new THREE.BoxGeometry(0.52, 0.6, 0.3), armor, [0, 0, 0], torso, true);
  mk(new THREE.BoxGeometry(0.4, 0.2, 0.32), plate, [0, 0.16, 0.02], torso);
  mk(new THREE.BoxGeometry(0.5, 0.05, 0.31), glow, [0, -0.1, 0], torso);
  mk(new THREE.BoxGeometry(0.06, 0.5, 0.05), glow, [0.27, 0, 0], torso);
  mk(new THREE.BoxGeometry(0.06, 0.5, 0.05), glow, [-0.27, 0, 0], torso);
  // 背包
  mk(new THREE.BoxGeometry(0.34, 0.36, 0.16), plate, [0, 0.04, -0.22], torso, true);
  mk(new THREE.BoxGeometry(0.1, 0.1, 0.04), glow, [0, 0.04, -0.31], torso);

  // 头
  const head = new THREE.Group();
  head.position.y = 1.44;
  root.add(head);
  mk(new THREE.BoxGeometry(0.26, 0.28, 0.27), armor, [0, 0.08, 0], head, true);
  mk(new THREE.BoxGeometry(0.22, 0.06, 0.03), visor, [0, 0.09, 0.145], head);
  mk(new THREE.BoxGeometry(0.2, 0.03, 0.26), plate, [0, 0.23, 0], head);
  mk(new THREE.BoxGeometry(0.03, 0.12, 0.03), glow, [0.13, 0.2, 0.05], head);

  // 四肢
  const mkLimb = (x, y, len, w) => {
    const g = new THREE.Group();
    g.position.set(x, y, 0);
    root.add(g);
    mk(new THREE.BoxGeometry(w, len, w), armor, [0, -len / 2, 0], g);
    mk(new THREE.BoxGeometry(w * 1.05, 0.05, w * 1.05), glow, [0, -len + 0.03, 0], g);
    return g;
  };
  const legL = mkLimb(0.15, 0.72, 0.72, 0.17);
  const legR = mkLimb(-0.15, 0.72, 0.72, 0.17);
  const armL = mkLimb(0.34, 1.24, 0.52, 0.13);
  const armR = mkLimb(-0.34, 1.24, 0.52, 0.13);
  // 枪
  const gun = new THREE.Group();
  gun.position.set(-0.34, 1.02, 0.28);
  root.add(gun);
  mk(new THREE.BoxGeometry(0.06, 0.08, 0.46), plate, [-0.1, 0, 0.16], gun);
  mk(new THREE.BoxGeometry(0.03, 0.03, 0.2), glow, [-0.1, 0.06, 0.18], gun);

  root.scale.setScalar(T.scale);

  // 血条
  const hpBarBg = new THREE.Mesh(
    new THREE.PlaneGeometry(0.92, 0.14),
    new THREE.MeshBasicMaterial({ color: 0x0d1620, transparent: true, opacity: 0.62, depthWrite: false })
  );
  hpBarBg.position.y = 1.88;
  // 上：护甲（青白）  下：生命（橙红）
  const shieldBar = new THREE.Mesh(
    new THREE.PlaneGeometry(0.86, 0.045),
    new THREE.MeshBasicMaterial({ color: 0xbfe9ff, transparent: true, opacity: 0.98, depthWrite: false })
  );
  shieldBar.position.set(0, 1.905, 0.002);
  const hpBar = new THREE.Mesh(
    new THREE.PlaneGeometry(0.86, 0.045),
    new THREE.MeshBasicMaterial({ color: 0xff7a4a, transparent: true, opacity: 0.98, depthWrite: false })
  );
  hpBar.position.set(0, 1.855, 0.002);
  const barGroup = new THREE.Group();
  barGroup.position.y = 0.1;
  barGroup.add(hpBarBg, shieldBar, hpBar);
  root.add(barGroup);

  return { root, torso, head, legL, legR, armL, armR, gun, hpBar, shieldBar, hpBarBg, barGroup, glow, visor, type: T };
}

/**
 * 敌方弹丸池：敌人用真实飞行子弹而不是即时命中，
 * 玩家能看到弹道并靠滑铲/跑墙/位移躲开（Apex 的读弹感）。
 */
export class ProjectilePool {
  constructor(scene, physics, player, audio) {
    this.scene = scene;
    this.physics = physics;
    this.player = player;
    this.audio = audio;
    this.items = [];
    this.max = 40;
    this.geo = new THREE.SphereGeometry(0.11, 8, 6);
    this.trailGeo = new THREE.CylinderGeometry(0.016, 0.055, 1, 6, 1, true);
    this.baseMat = new THREE.MeshBasicMaterial({
      color: 0xffb347, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.tmp = new THREE.Vector3();
    this.tmp2 = new THREE.Vector3();
  }

  fire(from, target, speed = 62, dmg = 9, color = 0xffb347) {
    if (this.items.length >= this.max) return;
    const dir = new THREE.Vector3().subVectors(target, from);
    if (dir.lengthSq() < 0.01) return;
    dir.normalize();

    const mesh = new THREE.Mesh(this.geo, this.baseMat.clone());
    mesh.material.color.setHex(color);
    mesh.position.copy(from);
    this.scene.add(mesh);

    const trail = new THREE.Mesh(this.trailGeo, mesh.material.clone());
    trail.material.opacity = 0.6;
    trail.position.copy(from);
    trail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    trail.scale.set(1, 1.4, 1);
    this.scene.add(trail);

    this.items.push({
      mesh, trail, dir, speed, dmg,
      life: 2.6,
      prev: from.clone(),
    });
  }

  _kill(i, spark = false) {
    const it = this.items[i];
    this.scene.remove(it.mesh);
    this.scene.remove(it.trail);
    it.mesh.material.dispose();
    it.trail.material.dispose();
    if (spark && this.onSpark) this.onSpark(it.mesh.position.clone());
    this.items.splice(i, 1);
  }

  update(dt) {
    const p = this.player;
    const center = this.tmp2;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.life -= dt;
      if (it.life <= 0) { this._kill(i); continue; }

      it.prev.copy(it.mesh.position);
      it.mesh.position.addScaledVector(it.dir, it.speed * dt);

      // 拖尾跟随
      it.trail.position.copy(it.mesh.position).addScaledVector(it.dir, -0.45);
      it.trail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), it.dir);

      // 命中玩家（胶囊近似成胸口中球）
      if (!p.dead) {
        center.set(p.pos.x, p.pos.y + (p.crouching ? 0.6 : 0.95), p.pos.z);
        if (it.mesh.position.distanceTo(center) < 0.66) {
          p.applyDamage(it.dmg);
          if (window.__demoStats) window.__demoStats.hitsTaken += 1;
          this._kill(i);
          continue;
        }
      }

      // 撞墙
      const seg = this.tmp.copy(it.mesh.position).sub(it.prev);
      const len = seg.length();
      if (len > 0.0001) {
        seg.divideScalar(len);
        const hit = this.physics.raycast(it.prev.toArray(), seg.toArray(), len);
        if (hit) {
          it.mesh.position.copy(it.prev).addScaledVector(seg, Math.max(0, hit.t));
          this._kill(i, true);
          continue;
        }
      }

      if (it.mesh.position.y < -2) this._kill(i);
    }
  }

  clear() {
    for (let i = this.items.length - 1; i >= 0; i--) this._kill(i);
  }
}

export class Enemy {
  constructor(scene, physics, player, audio, type, spawn, waypoints) {
    this.scene = scene;
    this.physics = physics;
    this.player = player;
    this.audio = audio;
    this.type = type;
    this.T = ENEMY_TYPES[type];

    this.pos = spawn.clone();
    this.vel = new THREE.Vector3();
    this.yaw = Math.random() * Math.PI * 2;
    const cfgHp = Number(window.__enemyHp);
    const cfgShield = Number(window.__enemyShield);
    const maxHp = Number.isFinite(cfgHp) && cfgHp > 0 ? cfgHp : this.T.hp;
    const maxShield = Number.isFinite(cfgShield) && cfgShield >= 0 ? cfgShield : this.T.shield;
    this.hp = maxHp;
    this.maxHp = maxHp;
    this.shield = maxShield;
    this.maxShield = maxShield;
    this.alive = true;
    this.height = 1.7;
    this.radius = 0.4;
    this.onGround = false;

    this.state = 'patrol';
    this.fireTimer = 1 + Math.random() * 2;
    this.stateTimer = 0;
    this.strafeDir = Math.random() > 0.5 ? 1 : -1;
    this.waypoints = waypoints;
    this.wpIndex = Math.floor(Math.random() * waypoints.length);
    this.stuckTimer = 0;
    this.lastPos = this.pos.clone();
    this.frozen = false;

    this.graceTimer = 2.6 + Math.random() * 1.4;
    this.sliding = 0;
    this.wallrunning = 0;
    this.wallNormal = new THREE.Vector3();
    this.hitFlash = 0;
    this.deathTimer = 0;
    this.animT = Math.random() * 10;
    this.respawnTimer = 0;
    this.muzzleCooldown = 0;
    this.flash = 0;
    this.alerted = false;
    this.kitVisual = null;
    this.mixer = null;
    this.animState = 'idle';
    this.parts = buildEnemyMesh(type);
    this.root = this.parts.root;
    this.root.position.copy(this.pos);
    scene.add(this.root);
    this._aabb = { min: new THREE.Vector3(), max: new THREE.Vector3() };
    this._qBuf = [];
    this._flashMeshes = [];
    this._wasFlashing = false;
    this._losCached = false;
    this._losTimer = Math.random() * 0.12;
    this._collectFlashMeshes(this.root);
  }

  _collectFlashMeshes(target) {
    this._flashMeshes.length = 0;
    const P = this.parts;
    target.traverse((o) => {
      if (o.isMesh && o.material && o.material.emissive && o !== P.hpBar && o !== P.hpBarBg && o !== P.shieldBar) {
        if (!o.userData._base) o.userData._base = o.material.emissive.clone();
        this._flashMeshes.push(o);
      }
    });
  }

  /** 用公开仓库的角色模型（Kenney CC0，带 idle/walk/jump）替换程序化人形 */
  applyKitVisual(kit) {
    // 优先写实人形（Soldier.glb，真人比例 + idle/walk/run），回落到 Kenney 角色
    const soldier = kit && kit.Soldier;
    if (soldier) { kit = Object.assign({}, kit, { character: soldier }); }
    const src = kit && kit['character'];
    if (!src || !src.scene || this.kitVisual) return;
    const model = skeletonClone(src.scene);
    const disposedMats = new Set();
    for (const key of ['torso', 'head', 'legL', 'legR', 'armL', 'armR', 'gun']) {
      const part = this.parts[key];
      if (!part) continue;
      if (part.parent) part.parent.remove(part);
      part.traverse((o) => {
        if (o.isMesh) {
          o.geometry?.dispose?.();
          if (o.material && !disposedMats.has(o.material)) {
            disposedMats.add(o.material);
            o.material.dispose?.();
          }
        }
      });
    }
    this.parts.root.add(model);
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    let sizeY = box.getSize(new THREE.Vector3()).y;
    if (!Number.isFinite(sizeY) || sizeY < 0.05) sizeY = 2.0;   // 骨骼模型首帧可能是空包围盒
    const targetH = this.height * this.T.scale;
    const sc = targetH / sizeY;
    model.scale.setScalar(sc);
    model.position.set(0, 0, 0);                                 // 脚底在 y=0
    model.rotation.y = Math.PI;                                  // Soldier 默认面向 +Z，转到 -Z
    model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;                                 // 骨骼动画包围盒不刷新，别被剔除
        if (o.material) {
          o.material = o.material.clone();      // 每个敌人独立材质，闪白不会串到别人身上
          o.material.envMapIntensity = 0.5;
          o.material.side = THREE.FrontSide;
        }
      }
    });
    console.log('[kit] enemy visual ->', src.animations.map((a) => a.name).join('/'), 'scale', sc.toFixed(2));
    this.kitVisual = model;
    this._collectFlashMeshes(model);
    if (src.animations && src.animations.length) {
      this.mixer = new THREE.AnimationMixer(model);
      this.actions = {};
      for (const clip of src.animations) {
        this.actions[String(clip.name).toLowerCase()] = this.mixer.clipAction(clip);
      }
      this.actions.jump = this.actions.jump || this.actions.run || this.actions.walk || this.actions.idle;
      if (this.actions.idle) this.actions.idle.reset().play();
      else if (this.actions.walk) this.actions.walk.reset().play();
      this.animState = 'idle';
    }
  }

  _setAnim(name) {
    if (!this.actions || !this.actions[name] || this.animState === name) return;
    const prev = this.actions[this.animState];
    const next = this.actions[name];
    next.reset().setEffectiveWeight(1).play();
    if (prev) prev.crossFadeTo(next, 0.18, false);
    this.animState = name;
  }

  getAABB() {
    const s = this.T.scale;
    const h = this.sliding > 0 ? 1.0 : this.height * s;
    this._aabb.min.set(this.pos.x - 0.42 * s, this.pos.y, this.pos.z - 0.42 * s);
    this._aabb.max.set(this.pos.x + 0.42 * s, this.pos.y + h, this.pos.z + 0.42 * s);
    return this._aabb;
  }

  /**
   * 射击命中体积：躯干+手臂/腿 = 盒，头 = 细圆柱。
   * 头部不再使用整个 0.84m 宽的 AABB，避免打头旁边的空气也算爆头。
   * @returns {{t:number, part:'head'|'body'|'legs'}|null}
   */
  rayHit(origin, dir, maxT = Infinity) {
    if (!this.alive) return null;
    const s = this.T.scale;
    const px = this.pos.x, py = this.pos.y, pz = this.pos.z;
    const half = HIT_BODY_HALF * s;
    const top = this.sliding > 0 ? 1.0 : this.height * s;
    const bodyTop = Math.min(HIT_HEAD_Y, top);
    let best = null;
    const body = rayBox(
      origin, dir,
      [px - half, py, pz - half],
      [px + half, py + bodyTop, pz + half],
      maxT,
    );
    if (body) {
      const oy = Array.isArray(origin) ? origin[1] : origin.y;
      const dy = Array.isArray(dir) ? dir[1] : dir.y;
      const hy = oy + dy * body.t - py;
      best = { t: body.t, part: hy < HIT_LEG_Y ? 'legs' : 'body' };
    }
    if (top > HIT_HEAD_Y) {
      const head = rayCylinderY(
        origin, dir, px, pz, HIT_HEAD_RADIUS * s,
        py + HIT_HEAD_Y, py + top,
        best ? best.t : maxT,
      );
      if (head && (!best || head.t < best.t)) best = { t: head.t, part: 'head' };
    }
    return best;
  }

  /** 点是否在命中体积内（贴脸出弹用），返回部位或 null */
  partAtPoint(point) {
    if (!this.alive) return null;
    const s = this.T.scale;
    const top = this.sliding > 0 ? 1.0 : this.height * s;
    const relY = point.y - this.pos.y;
    if (relY < 0 || relY > top) return null;
    const dx = point.x - this.pos.x;
    const dz = point.z - this.pos.z;
    if (relY > HIT_HEAD_Y) {
      const r = HIT_HEAD_RADIUS * s;
      return dx * dx + dz * dz <= r * r ? 'head' : null;
    }
    const half = HIT_BODY_HALF * s;
    if (Math.abs(dx) > half || Math.abs(dz) > half) return null;
    return relY < HIT_LEG_Y ? 'legs' : 'body';
  }

  /**
   * Apex 式双层血量：先扣护甲，破甲后才吃生命。
   * @returns {{type:'shield'|'health'|'break'|'kill', dmg:number, head:boolean}}
   */
  takeDamage(dmg, head, point) {
    if (!this.alive) return null;
    this.alerted = true;
    this.lastDamageDir = point ? point.clone().sub(this.pos) : null;
    this.hitFlash = 0.14;

    let type = 'health';
    const total = dmg;
    let applied = 0;

    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, dmg);
      this.shield -= absorbed;
      dmg -= absorbed;
      applied += absorbed;
      type = 'shield';
      if (this.shield <= 0) {
        this.shield = 0;
        type = 'break';           // 碎甲：护甲打空的那一下
      }
    }
    if (dmg > 0) {
      this.hp -= dmg;
      applied += dmg;
      if (type !== 'break') type = 'health';
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.die(head);
      type = 'kill';
    }
    return { type, dmg: applied, total, head };
  }

  die(headshot) {
    this.alive = false;
    this.deathTimer = 0;
    this.respawnTimer = 4.5 + Math.random() * 2;
    this.state = 'dead';
    this.vel.set(0, 0, 0);
    this.parts.barGroup.visible = false;
    if (headshot) {
      this.parts.head.rotation.z = 0.9;
    }
    window.__demoStats && (window.__demoStats.kills += 1);
  }

  respawn(spawn) {
    this.alive = true;
    this.hp = this.maxHp;
    this.shield = this.maxShield;
    this.pos.copy(spawn);
    this.vel.set(0, 0, 0);
    this.state = 'patrol';
    this.deathTimer = 0;
    this.graceTimer = 1.4;
    this.alerted = false;
    this.parts.barGroup.visible = true;
    this.parts.head.rotation.z = 0;
    this.root.rotation.set(0, 0, 0);
    this.root.position.copy(this.pos);
    this.stuckTimer = 0;
    this.fireTimer = 1.5;
  }

  _moveAxis(axis, delta) {
    if (Math.abs(delta) < 1e-7) return;
    const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    this.pos[axis] += delta;
    const box = this.getAABB();
    const min = [box.min.x, box.min.y, box.min.z];
    const max = [box.max.x, box.max.y, box.max.z];
    const pad = Math.abs(delta) + 0.25;
    const nearby = this.physics.queryXZ
      ? this.physics.queryXZ(min[0] - pad, min[2] - pad, max[0] + pad, max[2] + pad, this._qBuf)
      : this.physics.boxes;
    for (let i = 0; i < nearby.length; i++) {
      const b = nearby[i];
      // 建筑外墙薄高体素条交给可见墙的平整碰撞，避免 AI 被体素台阶挡在墙外
      if (axis !== 'y' && b.tag === 'map' && b.max[1] - b.min[1] > 8 &&
          Math.min(b.max[0] - b.min[0], b.max[2] - b.min[2]) <= 1.6) continue;
      if (!PhysicsWorld.overlaps(min, max, b)) continue;
      if (delta > 0) this.pos[axis] -= max[idx] - b.min[idx] + 1e-3;
      else this.pos[axis] += b.max[idx] - min[idx] + 1e-3;
      if (axis === 'y') {
        if (delta < 0) this.onGround = true;
      }
      this.vel[axis] = 0;
      const nb = this.getAABB();
      min[0] = nb.min.x; min[1] = nb.min.y; min[2] = nb.min.z;
      max[0] = nb.max.x; max[1] = nb.max.y; max[2] = nb.max.z;
    }
  }

  _groundCheck() {
    const gy = this.physics.groundHeightAt?.(this.pos.x, this.pos.z, this.pos.y);
    if (gy != null) return Math.abs(this.pos.y - gy) < 0.35;
    const origin = [this.pos.x, this.pos.y + 0.12, this.pos.z];
    const hit = this.physics.raycast(origin, [0, -1, 0], 0.35, null);
    return hit && hit.t < 0.3;
  }

  _hasLOS() {
    const from = [this.pos.x, this.pos.y + 1.25, this.pos.z];
    const to = this.player.eyePosition;
    const dir = [to.x - from[0], to.y - from[1], to.z - from[2]];
    const dist = Math.hypot(...dir);
    if (dist < 0.5) return true;
    dir[0] /= dist; dir[1] /= dist; dir[2] /= dist;
    const hit = this.physics.raycast(from, dir, dist - 0.4);
    return !hit;
  }

  _shoot(dist) {
    const p = this.player;
    if (p.dead || !this.manager || !this.manager.pool) return;

    const from = new THREE.Vector3(this.pos.x, this.pos.y + 1.28, this.pos.z);
    const muzzleOff = this.T.scale * 0.35;
    from.x += Math.sin(this.yaw) * muzzleOff;
    from.z += Math.cos(this.yaw) * muzzleOff;

    // 预判玩家位移（越近越准）
    const travel = dist / 62;
    const aim = p.eyePosition.clone().addScaledVector(p.vel, travel * 0.5);
    const missChance = clamp(1.05 - this.T.accuracy, 0.08, 0.55);
    const spray = missChance * 0.16 * dist + 0.15;
    aim.x += (Math.random() - 0.5) * spray;
    aim.y += (Math.random() - 0.5) * spray * 0.6;
    aim.z += (Math.random() - 0.5) * spray;

    this.manager.pool.fire(from, aim, 48, COMBAT.enemyDamage * (0.85 + Math.random() * 0.3), 0xffb347);
    this.audio.enemyShot(dist);
    this.flash = 0.05;
    this.parts.visor.emissiveIntensity = 8;
  }

  update(dt, elapsed) {
    if (!this.alive) {
      this.respawnTimer -= dt;
      this.parts.root.rotation.x = damp(this.parts.root.rotation.x, -1.45, 4, dt);
      this.parts.root.position.y = this.pos.y;
      if (this.respawnTimer <= 0 && this.waypoints.length) {
        // 复活点避开玩家和还活着的同伴，避免一波全挤在同一侧
        const alive = (this.manager?.enemies || [])
          .filter((e) => e !== this && e.alive)
          .map((e) => e.pos);
        const wp = this.manager?.pickSpawn?.(alive, 18, 18)
          || this.waypoints[Math.floor(Math.random() * this.waypoints.length)];
        this.respawn(wp.clone());
      }
      return;
    }

    const p = this.player;
    if (this.frozen) {
      this._animate(dt, elapsed, 0, new THREE.Vector3(), true);
      return;
    }
    // 无限城 wrap：追玩家时用周期最短方向，跨边界也能继续追
    let dx = p.pos.x - this.pos.x;
    let dz = p.pos.z - this.pos.z;
    const wrap = this.physics.wrap;
    if (wrap) {
      if (dx > wrap.sizeX / 2) dx -= wrap.sizeX;
      else if (dx < -wrap.sizeX / 2) dx += wrap.sizeX;
      if (dz > wrap.sizeZ / 2) dz -= wrap.sizeZ;
      else if (dz < -wrap.sizeZ / 2) dz += wrap.sizeZ;
    }
    const dist = Math.hypot(dx, dz);
    const dy = p.pos.y - this.pos.y;
    // 视线射线按 ~8Hz 错峰刷新（受击或近身立即重查），AI 反应一致但射线开销降 85%
    this._losTimer -= dt;
    if (dist >= 60) {
      this._losCached = false;
    } else if (this._losTimer <= 0 || this.hitFlash > 0) {
      this._losCached = this._hasLOS();
      this._losTimer = 0.12;
    }
    const los = this._losCached;
    // 跨边界时直线 LOS 打不到，近距离直接进入警觉
    if ((los && dist < 34) || dist < 10) this.alerted = true;
    // 开局宽限：给玩家几秒观察与走位
    this.graceTimer = Math.max(0, this.graceTimer - dt);
    if (this.graceTimer > 0) this.alerted = false;

    this.stateTimer += dt;
    this.hitFlash = Math.max(0, this.hitFlash - dt);
    this.muzzleCooldown = Math.max(0, this.muzzleCooldown - dt);
    this.parts.visor.emissiveIntensity = damp(this.parts.visor.emissiveIntensity, this.alerted ? 4.6 : 1.6, 8, dt);
    this.sliding = Math.max(0, this.sliding - dt);
    this.wallrunning = Math.max(0, this.wallrunning - dt);

    // ---- 目标方向（复用临时向量，避免每帧 GC） ----
    const moveDir = _eMoveDir.set(0, 0, 0);
    let wantSpeed = this.T.speed * (window.__enemySpeed || 1);

    if (this.alerted && !p.dead) {
      if (dist > 11 || !los) {
        this.state = 'chase';
        moveDir.set(dx, 0, dz).normalize();
        wantSpeed = this.T.speed * (window.__enemySpeed || 1) * (dist > 20 ? 1.25 : 1.05);
        // 追击时随机滑铲
        if (this.sliding <= 0 && this.onGround && dist > 8 && Math.random() < this.T.slideChance * dt * 2.2) {
          this.sliding = 0.62;
          this.vel.x += moveDir.x * 5.5;
          this.vel.z += moveDir.z * 5.5;
        }
      } else {
        this.state = 'attack';
        // 侧向移动保持距离
        _eSide.set(-dz, 0, dx).normalize().multiplyScalar(this.strafeDir);
        const push = dist < 6 ? -1 : dist > 13 ? 1 : 0;
        moveDir.copy(_eSide).addScaledVector(_eFwd.set(dx, 0, dz).normalize(), push * 0.9);
        if (moveDir.lengthSq() > 1e-4) moveDir.normalize();
        wantSpeed = this.T.speed * (window.__enemySpeed || 1) * 0.8;
        if (Math.random() < dt * 0.35) this.strafeDir *= -1;
        // 攻击时也会滑铲突进/后撤
        if (this.sliding <= 0 && this.onGround && Math.random() < this.T.slideChance * dt * 1.4) {
          this.sliding = 0.5;
          const d = dist > 9 ? 1 : -1;
          this.vel.x += moveDir.x * 6 * d;
          this.vel.z += moveDir.z * 6 * d;
        }
      }
    } else {
      // 巡逻
      this.state = 'patrol';
      if (!this.waypoints.length) {
        moveDir.set(0, 0, 0);
      } else {
        const wp = this.waypoints[this.wpIndex];
        let wx = wp.x - this.pos.x;
        let wz = wp.z - this.pos.z;
        if (wrap) {
          if (wx > wrap.sizeX / 2) wx -= wrap.sizeX;
          else if (wx < -wrap.sizeX / 2) wx += wrap.sizeX;
          if (wz > wrap.sizeZ / 2) wz -= wrap.sizeZ;
          else if (wz < -wrap.sizeZ / 2) wz += wrap.sizeZ;
        }
        const wd = Math.hypot(wx, wz);
        if (wd < 1.6) {
          this.wpIndex = (this.wpIndex + 1 + Math.floor(Math.random() * 3)) % this.waypoints.length;
        } else {
          moveDir.set(wx / wd, 0, wz / wd);
          wantSpeed = this.T.speed * (window.__enemySpeed || 1) * 0.62;
        }
      }
    }

    // ---- 跑墙行为（展示 parkour 能力） ----
    const canWall = this.onGround === false && this.wallrunning <= 0 && Math.random() < this.T.wallChance * dt * 1.2;
    if (canWall) {
      const probe = this.physics.wallProbe(this.pos, this.height, this.radius + 0.15, 0.85);
      if (probe) {
        this.wallrunning = 0.9;
        this.wallNormal.set(...probe.normal);
        const tangent = _eTan.set(-probe.normal[2], 0, probe.normal[0]).normalize();
        this.vel.x = tangent.x * Math.max(4.2, Math.hypot(this.vel.x, this.vel.z));
        this.vel.z = tangent.z * Math.max(4.2, Math.hypot(this.vel.x, this.vel.z));
        this.vel.y = Math.max(this.vel.y, 1.2);
      }
    }
    if (this.wallrunning > 0) {
      this.vel.y = Math.max(this.vel.y, -1.0);
      this.vel.y += 9 * dt;
    }

    // ---- 水平加速 ----
    const accel = this.onGround ? 26 : 8;
    if (moveDir.lengthSq() > 0.01 && this.sliding <= 0) {
      const targetX = moveDir.x * wantSpeed;
      const targetZ = moveDir.z * wantSpeed;
      this.vel.x = damp(this.vel.x, targetX, accel / Math.max(1, wantSpeed), dt);
      this.vel.z = damp(this.vel.z, targetZ, accel / Math.max(1, wantSpeed), dt);
    } else if (this.sliding > 0) {
      const f = Math.exp(-2.2 * dt);
      this.vel.x *= f;
      this.vel.z *= f;
    } else if (this.onGround) {
      const f = Math.exp(-9 * dt);
      this.vel.x *= f;
      this.vel.z *= f;
    }

    // 朝向
    if (this.alerted && !p.dead) {
      const wanted = Math.atan2(dx, dz);
      this.yaw = damp(this.yaw, wanted, 7, dt);
    } else if (moveDir.lengthSq() > 0.01) {
      this.yaw = damp(this.yaw, Math.atan2(moveDir.x, moveDir.z), 5, dt);
    }

    // ---- 重力与位移 ----
    this.vel.y -= 22 * dt;
    this.vel.y = Math.max(this.vel.y, -40);
    this.onGround = false;
    const steps = 3;
    for (let i = 0; i < steps; i++) {
      const sdt = dt / steps;
      this._moveAxis('y', this.vel.y * sdt);
      this._moveAxis('x', this.vel.x * sdt);
      this._moveAxis('z', this.vel.z * sdt);
    }

    // ---- 环形地图：敌人也折回另一侧 ----
    this.physics.wrapPosition?.(this.pos);

    // 建筑外墙按平整墙面处理，避免 AI 卡进体素台阶/贴到墙外（仅地图一）
    if (!this.physics.legacy) this.physics.meshWallPush?.(this.pos, this.radius, this.height);

    // ---- 高度场贴地，避免敌人悬浮 / 踩空 ----
    const groundY = this.physics.groundHeightAt?.(this.pos.x, this.pos.z, this.pos.y);
    if (groundY != null && this.vel.y <= 0.6) {
      const stepUp = this.physics.stepUp ?? 0.42;
      const dy = groundY - this.pos.y;
      if (dy <= stepUp && (this.pos.y <= groundY + 0.06 || dy > 0)) {
        this.pos.y = groundY;
        if (this.vel.y < 0) this.vel.y = 0;
        this.onGround = true;
      }
    }

    if (this.pos.y < -20) {
      this.respawn(this.waypoints[0] ? this.waypoints[0].clone() : new THREE.Vector3(0, 1, 0));
    }

    // 卡住检测
    if (this.pos.distanceToSquared(this.lastPos) < 0.0004) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 2.4) {
        this.stuckTimer = 0;
        if (this.waypoints.length) {
          this.wpIndex = (this.wpIndex + 1) % this.waypoints.length;
        }
        this.vel.y = 7;
      }
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt * 0.5);
    }
    this.lastPos.copy(this.pos);

    // ---- 开火 ----
    if (this.alerted && los && dist < COMBAT.enemyRange && !p.dead) {
      this.fireTimer -= dt;
      if (this.fireTimer <= 0) {
        this.fireTimer = (this.T.fireRate / Math.max(0.1, window.__enemyRate || 1)) * (0.85 + Math.random() * 0.4);
        this._shoot(dist);
      }
    }

    // ---- 视觉同步 ----
    this._animate(dt, elapsed, dist, moveDir, los);
  }

  _animate(dt, elapsed, dist, moveDir, los) {
    const P = this.parts;
    P.root.position.copy(this.pos);
    P.root.rotation.y = this.yaw;

    if (this.kitVisual) {
      if (this.mixer) this.mixer.update(dt);
      const spd = Math.hypot(this.vel.x, this.vel.z);
      const want = this.sliding > 0 || this.wallrunning > 0 ? 'jump' : spd > 0.7 ? 'walk' : 'idle';
      this._setAnim(want);
      const flash = this.hitFlash > 0 ? this.hitFlash / 0.14 : 0;
      if (flash > 0 || this._wasFlashing) {
        this._wasFlashing = flash > 0;
        for (let i = 0; i < this._flashMeshes.length; i++) {
          const o = this._flashMeshes[i];
          o.material.emissive.copy(o.userData._base);
          if (flash > 0) o.material.emissive.lerp(_WHITE, flash * 0.8);
        }
      }
      const hpFracK = clamp(this.hp / this.maxHp, 0, 1);
      const shFracK = this.maxShield > 0 ? clamp(this.shield / this.maxShield, 0, 1) : 0;
      P.hpBar.scale.x = Math.max(0.001, hpFracK);
      P.hpBar.position.x = -(1 - hpFracK) * 0.43;
      P.shieldBar.scale.x = Math.max(0.001, shFracK);
      P.shieldBar.position.x = -(1 - shFracK) * 0.43;
      P.shieldBar.visible = this.maxShield > 0;
      P.barGroup.lookAt(this.player.camera.position);
      P.barGroup.rotation.z = 0;
      return;
    }

    const speed = Math.hypot(this.vel.x, this.vel.z);
    this.animT += dt * (2 + speed * 1.6);

    const runAmp = clamp(speed / 5, 0, 1);
    const swing = Math.sin(this.animT * 2.2);
    const swing2 = Math.sin(this.animT * 2.2 + Math.PI);

    if (this.sliding > 0) {
      P.root.position.y = this.pos.y;
      P.root.rotation.x = damp(P.root.rotation.x, -0.95, 12, dt);
      P.torso.position.y = damp(P.torso.position.y, 0.55, 12, dt);
      P.head.position.y = damp(P.head.position.y, 1.0, 12, dt);
      P.legL.rotation.x = damp(P.legL.rotation.x, 1.5, 14, dt);
      P.legR.rotation.x = damp(P.legR.rotation.x, 1.1, 14, dt);
      P.armL.rotation.x = damp(P.armL.rotation.x, 0.9, 12, dt);
      P.gun.position.y = damp(P.gun.position.y, 0.62, 12, dt);
    } else if (this.wallrunning > 0) {
      P.root.rotation.x = damp(P.root.rotation.x, 0, 10, dt);
      P.root.rotation.z = damp(P.root.rotation.z, -0.55 * (this.wallNormal.x > 0 ? 1 : -1), 10, dt);
      P.torso.position.y = damp(P.torso.position.y, 1.02, 10, dt);
      P.head.position.y = damp(P.head.position.y, 1.44, 10, dt);
      P.legL.rotation.x = Math.sin(this.animT * 3) * 0.9;
      P.legR.rotation.x = -Math.sin(this.animT * 3) * 0.9;
      P.gun.position.y = damp(P.gun.position.y, 1.02, 10, dt);
    } else {
      P.root.rotation.x = damp(P.root.rotation.x, 0, 10, dt);
      P.root.rotation.z = damp(P.root.rotation.z, 0, 10, dt);
      P.torso.position.y = damp(P.torso.position.y, 1.02 + Math.abs(Math.sin(this.animT * 2.2)) * 0.03 * runAmp, 12, dt);
      P.head.position.y = damp(P.head.position.y, 1.44 + Math.abs(Math.sin(this.animT * 2.2)) * 0.03 * runAmp, 12, dt);
      P.legL.rotation.x = swing * 0.85 * runAmp;
      P.legR.rotation.x = swing2 * 0.85 * runAmp;
      P.armL.rotation.x = -swing * 0.5 * runAmp;
      P.gun.position.y = damp(P.gun.position.y, 1.02, 10, dt);
      P.gun.rotation.x = damp(P.gun.rotation.x, this.alerted ? -0.06 : 0, 6, dt);
    }

    // 中弹闪白（仅受击/回退帧更新缓存列表，避免每帧全树 traverse + Color 分配）
    const flash = this.hitFlash > 0 ? this.hitFlash / 0.14 : 0;
    if (flash > 0 || this._wasFlashing) {
      this._wasFlashing = flash > 0;
      for (let i = 0; i < this._flashMeshes.length; i++) {
        const o = this._flashMeshes[i];
        o.material.emissive.copy(o.userData._base);
        if (flash > 0) o.material.emissive.lerp(_WHITE, flash * 0.9);
      }
    }

    // 血条
    const hpFrac = clamp(this.hp / this.maxHp, 0, 1);
    const shFrac = this.maxShield > 0 ? clamp(this.shield / this.maxShield, 0, 1) : 0;
    P.hpBar.scale.x = Math.max(0.001, hpFrac);
    P.hpBar.position.x = -(1 - hpFrac) * 0.43;
    P.shieldBar.scale.x = Math.max(0.001, shFrac);
    P.shieldBar.position.x = -(1 - shFrac) * 0.43;
    P.shieldBar.visible = this.maxShield > 0;
    P.hpBarBg.material.opacity = 0.5;
    P.hpBar.material.color.setHex(hpFrac > 0.45 ? 0xff9a5a : 0xff3a3a);
    P.shieldBar.material.color.setHex(shFrac > 0.3 ? 0xbfe9ff : 0x7fb6d8);
    P.barGroup.lookAt(this.player.camera.position);
    P.barGroup.rotation.z = 0;
  }

  dispose() {
    this.scene.remove(this.root);
    this.root.traverse((o) => {
      if (o.isMesh) {
        o.geometry?.dispose?.();
      }
    });
  }
}

export class EnemyManager {
  constructor(scene, physics, player, audio, spawnPoints, waypoints) {
    this.scene = scene;
    this.physics = physics;
    this.player = player;
    this.audio = audio;
    this.spawnPoints = spawnPoints;
    this.waypoints = waypoints;
    this.enemies = [];
    this.spawnTimer = 0;
    this.pool = new ProjectilePool(scene, physics, player, audio);
    this.kit = null;
    loadKit().then((kit) => {
      if (!kit) return;
      this.kit = kit;
      this.upgradeVisuals(kit);
    });
  }

  upgradeVisuals(kit) {
    for (const e of this.enemies) e.applyKitVisual(kit);
  }

  /** 刷新点距离：无限城 wrap 后用周期最短距离，避免跨边界误判 */
  _spawnDist(ax, az, bx, bz) {
    return this.physics.periodicDistance
      ? this.physics.periodicDistance(ax, az, bx, bz)
      : Math.hypot(ax - bx, az - bz);
  }

  /** 选一个离玩家/同伴不太近、又不太远的刷新点 */
  pickSpawn(avoid = [], minDist = 18, minPlayerDist = 16, maxPlayerDist = 120) {
    const p = this.player;
    const okAvoid = (s) => !avoid.some((a) => a && this._spawnDist(s.x, s.z, a.x, a.z) < minDist);
    const pd = (s) => (p && !p.dead ? this._spawnDist(s.x, s.z, p.pos.x, p.pos.z) : 999);
    let candidates = this.spawnPoints.filter((s) => {
      const d = pd(s);
      return d >= minPlayerDist && d <= maxPlayerDist && okAvoid(s);
    });
    // 附近没有合适点时放宽最远距离，但不放弃“别贴脸/别和同伴重叠”
    if (!candidates.length) {
      candidates = this.spawnPoints.filter((s) => pd(s) >= minPlayerDist && okAvoid(s));
    }
    if (!candidates.length) candidates = this.spawnPoints.filter(okAvoid);
    const pool = candidates.length ? candidates : this.spawnPoints;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  spawnInitial(count = 7) {
    const types = ['grunt', 'grunt', 'runner', 'grunt', 'heavy', 'runner', 'grunt', 'runner'];
    const order = [...this.spawnPoints].sort(() => Math.random() - 0.5);
    const chosen = [];
    const p = this.player;

    // 第一轮：优先 24m 间距 + 离玩家 16~110m（张开但不至于全在雾里）
    for (const s of order) {
      if (chosen.length >= count) break;
      const d = p && !p.dead ? this._spawnDist(s.x, s.z, p.pos.x, p.pos.z) : 999;
      if (d < 16 || d > 110) continue;
      if (chosen.some((c) => this._spawnDist(s.x, s.z, c.x, c.z) < 24)) continue;
      chosen.push(s);
    }
    // 第二轮：放宽到 12m 间距 / 140m 距离
    for (const s of order) {
      if (chosen.length >= count) break;
      if (chosen.includes(s)) continue;
      const d = p && !p.dead ? this._spawnDist(s.x, s.z, p.pos.x, p.pos.z) : 999;
      if (d < 12 || d > 140) continue;
      if (chosen.some((c) => this._spawnDist(s.x, s.z, c.x, c.z) < 12)) continue;
      chosen.push(s);
    }
    // 最后兜底：不重复用点，并保持离玩家 8m 以上
    for (const s of order) {
      if (chosen.length >= count) break;
      if (chosen.includes(s)) continue;
      const d = p && !p.dead ? this._spawnDist(s.x, s.z, p.pos.x, p.pos.z) : 999;
      if (d < 8) continue;
      chosen.push(s);
    }
    while (chosen.length < count) chosen.push(order[chosen.length % order.length]);

    for (let i = 0; i < count; i++) {
      const sp = (chosen[i] || this.spawnPoints[0]).clone();
      sp.y += 0.15;
      const e = new Enemy(this.scene, this.physics, this.player, this.audio, types[i % types.length], sp, this.waypoints);
      e.manager = this;
      this.enemies.push(e);
      if (this.kit) e.applyKitVisual(this.kit);
    }
    return this.enemies;
  }

  update(dt, elapsed) {
    // 小地图不再按距离冻结 AI：所有敌人始终保留寻路/追击/开火，
    // 避免远处敌人被“暂停”后永远堵在原地。
    for (const e of this.enemies) e.update(dt, elapsed);
    this.pool.update(dt);
  }

  get alive() {
    return this.enemies.filter((e) => e.alive).length;
  }
}
