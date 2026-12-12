import * as THREE from 'three';
import { MOVE, COMBAT } from './config.js';
import { PhysicsWorld } from './physics.js';
import { slideMove } from './move-apex.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));

export const STATE = {
  GROUND: 'ground',
  AIR: 'air',
  SLIDE: 'slide',
  WALL: 'wallrun',
};

export class Player {
  constructor(camera, physics, audio) {
    this.camera = camera;
    this.physics = physics;
    this.audio = audio;

    this.pos = new THREE.Vector3(0, 0.2, 12);
    this.vel = new THREE.Vector3();
    this.yaw = Math.PI;
    this.pitch = 0;
    this.roll = 0;

    // 钩索牵引期间禁用 WASD 主动加速（只保留重力/跳跃/钩索牵引）
    this.noAirControl = false;
    // 钩锁钟摆侧倾（弧度，由 TacticalSystem 按切向摆荡速度更新）
    this.grappleRoll = 0;

    this.state = STATE.AIR;
    this.onGround = false;
    this.height = MOVE.heightStand;
    this.viewHeight = MOVE.eyeStand;

    this.jumpBuffer = 0;
    this.jumpCount = 0;
    this.coyote = 0;
    this.jumpCooldown = 0;

    this.slideTimer = 0;
    this.slideDir = new THREE.Vector3();
    this.slideCooldown = 0;
    this.slideBoostCooldown = 0;  // Apex 1.5s 滑铲爆发冷却（防原地连蹲刷速）
    this.slideBoostFrac = 0;      // 本次滑铲是否吃满爆发（传给 Apex 指数衰减公式）
    this.slideSpeed = 0;          // 起滑瞬间峰值速度记录
    this.slideGraceTimer = 0;     // 滑铲松蹲宽限期：防松蹲比按跳早几帧就被地面摩擦刹死
    this.slideGraceSpeed = 0;
    this.airSpeedFloor = 0;
    this.tsCooldown = 0;
    this.lurchTimer = 0;          // Apex 跳后 0.5s Lurch/TS 窗口
    this._justLanded = false;     // 空中落地首帧标记：支持按住蹲落地无缝续滑铲
    this._wasNoAirControl = false;

    this.wallTimer = 0;
    this.wallClimbTimer = 0;
    this.wallNormal = new THREE.Vector3();
    this.wallSide = 0;
    this.wallCooldown = 0;
    this._wallMesh = false;   // 当前跑墙是可见网格墙（true）还是低矮栏杆 AABB（false）

    this.hp = COMBAT.playerMaxHp;
    this.lastDamage = 999;
    this.dead = false;
    this.damageFlash = 0;

    this.fovBase = MOVE.fovBase;
    this.adsSens = MOVE.adsSensScale;
    this.fov = this.fovBase;
    this.fovTarget = this.fovBase;
    this.sensScale = 1;
    /** 重力倍率：钩索牵引期间由 TacticalSystem 设成 0.25~0.7，其余时间 1 */
    this.gravityScale = 1;

    this.bobPhase = 0;
    this.bobAmount = 0;
    this.landKick = 0;
    this.stepSmoothY = 0;
    this.shake = 0;
    /** 近战/命中带来的短促镜头冲击（弧度），独立于 shake 的平移抖动 */
    this.camKickX = 0;
    this.camKickZ = 0;
    this.speed = 0;
    this.horizontalSpeed = 0;

    this.stepTimer = 0;
    this.wasGround = false;
    this.events = {};

    this.aabbMin = [0, 0, 0];
    this.aabbMax = [0, 0, 0];
    this._qMove = [];
    this._qStand = [];
    this._qDown = [];
    this._lastSpawn = this.pos.clone();
    this._lastYaw = this.yaw;
  }

  respawn(spawn, yaw) {
    this.pos.copy(spawn);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = 0;
    this.roll = 0;
    this.hp = COMBAT.playerMaxHp;
    this.shield = COMBAT.playerMaxShield || 100;
    this.maxShield = COMBAT.playerMaxShield || 100;
    this.healQueue = [];
    this.dead = false;
    this.state = STATE.AIR;
    this.onGround = false;
    this.jumpCount = 0;
    this.height = MOVE.heightStand;
    this.viewHeight = MOVE.eyeStand;
    this.slideTimer = 0;
    this.slideCooldown = 0;
    this.slideBoostCooldown = 0;
    this.slideBoostFrac = 0;
    this.slideSpeed = 0;
    this.slideGraceTimer = 0;
    this.slideGraceSpeed = 0;
    this.airSpeedFloor = 0;
    this.lurchTimer = 0;
    this._justLanded = false;
    this._wasNoAirControl = false;
    this.wallTimer = 0;
    this.wallClimbTimer = 0;
    this.wallNormal.set(0, 0, 0);
    this._wallMesh = false;
    this._lastSpawn.copy(spawn);
    this._lastYaw = yaw;
    this.noAirControl = false;
    this.grappleRoll = 0;
    this.stepSmoothY = 0;
  }

  get crouching() {
    return this.height < MOVE.heightStand - 0.02;
  }

  get speedRatio() {
    return clamp(this.horizontalSpeed / MOVE.sprintSpeed, 0, 1.6);
  }

  applyDamage(amount) {
    if (this.dead) return;
    let dmg = amount;
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, dmg);
      this.shield -= absorbed;
      dmg -= absorbed;
    }
    if (dmg > 0) this.hp = Math.max(0, this.hp - dmg);
    this.lastDamage = 0;
    this.damageFlash = Math.min(1, this.damageFlash + 0.55);
    this.shake = Math.min(1, this.shake + 0.35);
    this.audio.hurt();
    if (this.hp <= 0) {
      this.dead = true;
      this.events.onDeath?.();
    }
  }

  _aabb() {
    const r = MOVE.radius;
    this.aabbMin[0] = this.pos.x - r;
    this.aabbMin[1] = this.pos.y;
    this.aabbMin[2] = this.pos.z - r;
    this.aabbMax[0] = this.pos.x + r;
    this.aabbMax[1] = this.pos.y + this.height;
    this.aabbMax[2] = this.pos.z + r;
    return [this.aabbMin, this.aabbMax];
  }

  /**
   * 检查给定脚底高度 testY 在当前水平位置 (x, z) 是否完全不与任何实体碰撞盒重叠。
   * 供水平轴内联抬脚使用：同时保证头顶净空与侧墙不穿模。
   */
  _canStandAtY(testY, ignoreMap = false) {
    const r = MOVE.radius;
    const min = [this.pos.x - r, testY, this.pos.z - r];
    const max = [this.pos.x + r, testY + this.height, this.pos.z + r];
    const nearby = this.physics.queryXZ(min[0], min[2], max[0], max[2], this._qStand);
    for (let i = 0; i < nearby.length; i++) {
      const b = nearby[i];
      if (ignoreMap && (b.tag === 'map' || b.tag === 'solid')) continue;
      if (PhysicsWorld.overlaps(min, max, b)) return false;
    }
    return true;
  }

  /**
   * 下台阶顺滑贴地：从地面走/跑/滑铲跨下 ≤ stepUp 的台阶时直接贴合下一级，
   * 避免每下一级都短暂离地→失速→重落顿挫。
   */
  _stepDown(wasGrounded, ignoreMap = false) {
    if (!wasGrounded || this.onGround || this.vel.y > 0.1 || this.state === STATE.WALL || this.noAirControl) return;
    const stepDown = Math.max(this.physics.stepUp ?? 0.55, 0.58) + 0.08;
    const r = MOVE.radius;
    const pMinX = this.pos.x - r;
    const pMaxX = this.pos.x + r;
    const pMinZ = this.pos.z - r;
    const pMaxZ = this.pos.z + r;
    let bestTop = -Infinity;
    const nearby = this.physics.queryXZ(pMinX, pMinZ, pMaxX, pMaxZ, this._qDown);
    for (let i = 0; i < nearby.length; i++) {
      const b = nearby[i];
      if (ignoreMap && (b.tag === 'map' || b.tag === 'solid')) continue;
      if (pMaxX <= b.min[0] || pMinX >= b.max[0] || pMaxZ <= b.min[2] || pMinZ >= b.max[2]) continue;
      const top = b.max[1];
      if (top <= this.pos.y + 0.02 && top >= this.pos.y - stepDown && top > bestTop) {
        bestTop = top;
      }
    }
    if (bestTop > -Infinity && this._canStandAtY(bestTop + 0.001, ignoreMap)) {
      const drop = this.pos.y - (bestTop + 0.001);
      this.pos.y = bestTop + 0.001;
      this.onGround = true;
      if (this.vel.y < 0) this.vel.y = 0;
      if (drop > 0.02) this.stepSmoothY = clamp(this.stepSmoothY + drop, -0.65, 0.65);
    }
  }

  _moveAxis(axis, delta, ignoreMap = false, allowStep = false) {
    if (Math.abs(delta) < 1e-7) return;
    const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    const stepUp = Math.max(this.physics.stepUp ?? 0.55, 0.58);
    this.pos[axis] += delta;
    let [min, max] = this._aabb();
    const pad = Math.abs(delta) + 0.25;
    const nearby = this.physics.queryXZ(min[0] - pad, min[2] - pad, max[0] + pad, max[2] + pad, this._qMove);
    for (let i = 0; i < nearby.length; i++) {
      const b = nearby[i];
      // 跑墙时只由可见网格约束；体素盒比墙面凸出 0.5~1.5m，继续挡人
      // 会把玩家挡在墙外、吸进墙里，或在垂直上墙时把玩家从盒顶压下去。
      if (ignoreMap && (b.tag === 'map' || b.tag === 'solid')) continue;
      // 建筑外墙的薄高体素条不再挡水平移动：统一交给可见墙的平整墙面推挤。
      // 大型实心填充盒、楼板、栏杆仍保留，底部穿行通道不会被封。
      if (axis !== 'y' && b.tag === 'map' && b.max[1] - b.min[1] > 8 &&
          Math.min(b.max[0] - b.min[0], b.max[2] - b.min[2]) <= 1.6) continue;
      if (!PhysicsWorld.overlaps(min, max, b)) continue;
      if (axis === 'y' && delta < 0 && b.max[1] - this.pos.y > this.height + 0.1) {
        // 已经嵌进高盒（建筑填充盒）：不要瞬移到盒顶，交给 pushOutOfBoxes
        continue;
      }
      // 水平轴内联自动抬脚（Source Engine StepMove）：
      // 遇到 ≤ stepUp 的台阶且抬脚后上方净空，直接丝滑抬升 pos.y 而不清零水平速度，
      // 彻底消除上楼梯/矮坎时「一卡一卡」与掉速（斜走、横移、14m/s 滑铲均生效）；
      // 空中跳上楼梯时脚尖蹭到 stair 台阶沿也平滑越过并保留起跳弧线。
      const canAirStairClear = b.tag === 'stair' && this.state !== STATE.WALL && !this.noAirControl;
      if (axis !== 'y' && (allowStep || canAirStairClear)) {
        const stepH = b.max[1] - this.pos.y;
        if (stepH > 0.001 && stepH <= stepUp) {
          const targetY = b.max[1] + 0.002;
          if (this._canStandAtY(targetY, ignoreMap)) {
            const lift = targetY - this.pos.y;
            this.pos.y = targetY;
            if (allowStep || this.vel.y <= 0.5) {
              this.onGround = true;
              if (this.vel.y < 0) this.vel.y = 0;
            }
            this.stepSmoothY = clamp(this.stepSmoothY - lift, -0.65, 0.65);
            [min, max] = this._aabb();
            continue;
          }
        }
      }
      if (delta > 0) {
        this.pos[axis] -= max[idx] - b.min[idx] + 1e-4;
      } else {
        this.pos[axis] += b.max[idx] - min[idx] + 1e-4;
      }
      if (axis === 'y') {
        if (delta < 0) {
          this.onGround = true;
          if (this.vel.y < -8) {
            this.landKick = Math.min(1, -this.vel.y / 22);
            this.audio.footstep(true);
            this.shake = Math.min(1, this.shake + this.landKick * 0.35);
          }
        }
      }
      this.vel[axis] = 0;
      // 水平碰撞清零某轴速度后同步收窄 airSpeedFloor：
      // 否则下一帧会把极小残余侧向速度（如 0.05 m/s）按原起跳速放大成 9.4~14 m/s 横向弹飞！
      if (axis !== 'y' && this.airSpeedFloor > 0) {
        this.airSpeedFloor = Math.min(this.airSpeedFloor, Math.hypot(this.vel.x, this.vel.z));
      }
      [min, max] = this._aabb();
    }
  }

  /** 把卡进建筑填充盒的身体水平推出来，避免 y 轴把玩家瞬移到楼顶 */
  _fixEmbedded() {
    if (this.physics.legacy || !this.physics.pushOutOfBoxes) return;
    const n = this.wallNormal;
    const prefer = Math.abs(n.x) + Math.abs(n.z) > 0.1 ? [n.x, 0, n.z] : null;
    this.physics.pushOutOfBoxes(this.pos, MOVE.radius, this.height, MOVE.heightStand, 2, prefer);
  }

  /** 离开跑墙状态：沿墙面外法线退出体素凸出盒，再恢复普通物理 */
  _exitWall() {
    if (!this.physics.legacy && this.physics.pushOutOfBoxes) {
      const n = this.wallNormal;
      const prefer = Math.abs(n.x) + Math.abs(n.z) > 0.1 ? [n.x, 0, n.z] : null;
      this.physics.pushOutOfBoxes(this.pos, MOVE.radius, this.height, MOVE.heightStand, 3, prefer);
    }
    this.wallNormal.set(0, 0, 0);
    this._wallMesh = false;
    this.wallTimer = 0;
    this.wallClimbTimer = 0;
  }

  _accelerate(wishDir, wishSpeed, accel, dt) {
    const current = this.vel.x * wishDir.x + this.vel.z * wishDir.z;
    const add = wishSpeed - current;
    if (add <= 0) return;
    let accelSpeed = accel * wishSpeed * dt;
    if (accelSpeed > add) accelSpeed = add;
    this.vel.x += wishDir.x * accelSpeed;
    this.vel.z += wishDir.z * accelSpeed;
  }

  /**
   * Apex 原版空中加速（er-apex-move controller.rs:1378-1391 + accelerate() 1692-1702）。
   *
   * 与地面 _accelerate 的关键区别：沿 wish 的分量已经到顶时**不是 return**，而是走
   * else 分支加一个极小的 extraAirAcceleration，然后用
   *   cap2 = max(当前速度², wishSpeed²)
   * 做平方长度钳制 —— 也就是「不让你超过自己已有的速度，但允许你在不掉速的前提下转向」。
   * 这正是 Apex 空中 strafe 能保住/转出速度、而普通 FPS 一转向就掉速的原因。
   */
  _airAccelerate(wishDir, wishSpeed, dt) {
    const hs = Math.hypot(this.vel.x, this.vel.z);
    // air_friction / air_drag 原版默认都是 0，这里不加阻力
    const current = this.vel.x * wishDir.x + this.vel.z * wishDir.z;
    const add = wishSpeed - current;
    if (add > 0) {
      const step = Math.min(add, MOVE.airAcceleration * dt);
      this.vel.x += wishDir.x * step;
      this.vel.z += wishDir.z * step;
      // 加速后仍不能超过 max(旧速度, wishSpeed)，避免空中凭空提速
      const cap2 = Math.max(hs * hs, wishSpeed * wishSpeed);
      const n2 = this.vel.x * this.vel.x + this.vel.z * this.vel.z;
      if (n2 > cap2) {
        const k = Math.sqrt(cap2 / n2);
        this.vel.x *= k;
        this.vel.z *= k;
      }
    } else if (hs > 1e-4) {
      // 已达上限：只给极小推力，让方向能转，速度长度被 clamp 回原值
      const cap2 = Math.max(hs * hs, wishSpeed * wishSpeed);
      this.vel.x += wishDir.x * MOVE.extraAirAcceleration * dt;
      this.vel.z += wishDir.z * MOVE.extraAirAcceleration * dt;
      const n2 = this.vel.x * this.vel.x + this.vel.z * this.vel.z;
      if (n2 > cap2) {
        const k = Math.sqrt(cap2 / n2);
        this.vel.x *= k;
        this.vel.z *= k;
      }
    }
  }

  _friction(amount, dt) {
    const sp = Math.hypot(this.vel.x, this.vel.z);
    if (sp < 0.02) {
      this.vel.x = 0;
      this.vel.z = 0;
      return;
    }
    const control = Math.max(sp, MOVE.stopSpeed);
    const drop = control * amount * dt;
    const newSp = Math.max(0, sp - drop) / sp;
    this.vel.x *= newSp;
    this.vel.z *= newSp;
  }

  /** 击杀奖励：总回复 total 点，优先补护甲，duration 秒内平滑恢复 */
  healOnKill(total = 50, duration = 3.5) {
    if (this.dead) return;
    if (!this.healQueue) this.healQueue = [];
    this.healQueue.push({ left: total, rate: total / Math.max(0.2, duration) });
  }

  _tickHeal(dt) {
    if (!this.healQueue || !this.healQueue.length) return;
    for (let i = this.healQueue.length - 1; i >= 0; i--) {
      const q = this.healQueue[i];
      const add = Math.min(q.left, q.rate * dt);
      q.left -= add;
      // 优先补血，血满了再补甲
      const toHp = Math.min(COMBAT.playerMaxHp - this.hp, add);
      this.hp += toHp;
      if (add - toHp > 0) this.shield = Math.min(this.maxShield || 100, this.shield + (add - toHp));
      if (q.left <= 0.001) this.healQueue.splice(i, 1);
    }
  }

  /**
   * 跑墙贴墙约束：按可见网格的墙面法线，把身体保持在 radius+0.03 的距离。
   * 普通 AABB 会把玩家挡在凸出的体素盒外（离墙 0.5~1.5m），
   * 或者盒面在墙内侧时让镜头卡进建筑；这里统一以可见墙为准。
   */
  _stickToWall(probe) {
    if (!probe || !probe.mesh) return;   // 栏杆 AABB 由普通碰撞负责
    const desired = MOVE.radius + 0.03;
    const err = probe.dist - desired;
    if (Math.abs(err) < 0.001) return;
    const corr = clamp(err, -0.3, 0.3);
    this.pos.x -= probe.normal[0] * corr;
    this.pos.z -= probe.normal[2] * corr;
  }

  /**
   * 垂直跑墙时翻越墙顶/向外凸起的坎。
   * 在墙前方几个采样点向下打射线，找到脚底上方 0.35~1.9m 的台面，
   * 头顶空间足够就站上去。找不到返回 false，继续向上爬。
   */
  _tryMantle(n) {
    const fx = -n.x;
    const fz = -n.z;
    const maxRise = MOVE.wallMantleHeight;
    const fromY = this.pos.y + maxRise;
    for (const reach of [0.18, 0.32, 0.48, 0.65, 0.85]) {
      const px = this.pos.x + fx * reach;
      const pz = this.pos.z + fz * reach;
      // 网格墙和地图二的老 AABB 墙都要能翻越：hit.mesh 只用于区分来源
      const hit = this.physics.raycast([px, fromY, pz], [0, -1, 0], maxRise + 0.6, 'map');
      if (!hit || !hit.normal || hit.normal[1] < 0.5) continue;
      const ledgeY = fromY - hit.t;
      const rise = ledgeY - this.pos.y;
      if (rise < 0.35 || rise > maxRise) continue;
      const at = { x: px, y: ledgeY + 0.02, z: pz };
      if (!this.physics.hasHeadroom(at, MOVE.heightStand, MOVE.radius)) continue;
      this.pos.set(px, ledgeY + 0.02, pz);
      this.vel.set(0, 0, 0);
      this.state = STATE.GROUND;
      this.onGround = true;
      this.jumpCount = 0;
      this._exitWall();
      return true;
    }
    return false;
  }

  /** 蹬墙跳 */
  _wallJump() {
    const n = this.wallNormal;
    const tangent = new THREE.Vector3(this.vel.x, 0, this.vel.z);
    const along = tangent.dot(n);
    tangent.addScaledVector(n, -along);           // 去掉法线分量
    const speed = Math.max(MOVE.wallMinSpeed * 1.15, Math.hypot(this.vel.x, this.vel.z));
    if (tangent.lengthSq() > 1e-4) tangent.normalize(); else tangent.set(0, 0, 0);
    this.vel.x = tangent.x * speed + n.x * MOVE.wallJumpOut;
    this.vel.z = tangent.z * speed + n.z * MOVE.wallJumpOut;
    this.vel.y = MOVE.wallJumpUp;
    this.airSpeedFloor = Math.max(this.airSpeedFloor, Math.hypot(this.vel.x, this.vel.z));
    this.lurchTimer = MOVE.lurchWindow ?? 0.50;
    this.state = STATE.AIR;
    this.wallCooldown = MOVE.wallReattachDelay;
    this._exitWall();
    this.jumpCount = 0;
    this.audio.jump();
    this.events.onWallJump?.();
  }

  update(dt, input) {
    if (this.dead) {
      this.vel.y -= MOVE.gravity * dt;
      this._moveAxis('y', this.vel.y * dt);
      this._applyCamera(dt);
      return;
    }

    this.lastDamage += dt;
    this._tickHeal(dt);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.6);
    this.shake = Math.max(0, this.shake - dt * 2.6);
    this.camKickX = damp(this.camKickX, 0, 16, dt);
    this.camKickZ = damp(this.camKickZ, 0, 16, dt);

    // ---- 视角 ----
    const prevYaw = this.yaw;
    const sens = MOVE.viewSens * this.sensScale;
    this.yaw -= input.mouseDX * sens;
    this.pitch -= input.mouseDY * sens;
    // 手柄右摇杆：main.js 已换算成「弧度/帧」（含手柄灵敏度、响应曲线与辅助瞄准），
    // 这里直接叠加，不再乘鼠标灵敏度，否则两套倍率会相乘。
    if (input.padLookX) this.yaw -= input.padLookX;
    if (input.padLookY) this.pitch -= input.padLookY;
    this.pitch = clamp(this.pitch, -1.48, 1.48);
    const dYaw = this.yaw - prevYaw;

    // ---- 期望方向 ----
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const wish = new THREE.Vector3(
      -sin * input.fwd + cos * input.side,
      0,
      -cos * input.fwd - sin * input.side
    );
    if (wish.lengthSq() > 1) wish.normalize();
    const wishLen = wish.length();
    const wishDir = wish.clone().normalize();

    // ---- 计时器 ----
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    this.wallCooldown = Math.max(0, this.wallCooldown - dt);
    this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    this.slideBoostCooldown = Math.max(0, this.slideBoostCooldown - dt);
    this.slideGraceTimer = Math.max(0, this.slideGraceTimer - dt);
    this.tsCooldown = Math.max(0, this.tsCooldown - dt);
    this.lurchTimer = Math.max(0, this.lurchTimer - dt);
    // 钩锁脱钩进入自由飞行瞬间：开放 Lurch/TS 窗口并锁定当前高速下限
    if (this._wasNoAirControl && !this.noAirControl && !this.onGround) {
      this.lurchTimer = Math.max(this.lurchTimer, MOVE.lurchWindow ?? 0.50);
      this.airSpeedFloor = Math.max(this.airSpeedFloor, Math.hypot(this.vel.x, this.vel.z));
    }
    this._wasNoAirControl = !!this.noAirControl;
    if (input.jumpPressed) this.jumpBuffer = MOVE.jumpBuffer;
    if (this.onGround) this.coyote = MOVE.coyoteTime;
    else this.coyote = Math.max(0, this.coyote - dt);

    this.horizontalSpeed = Math.hypot(this.vel.x, this.vel.z);

    // ---- Apex 滑铲触发（起滑瞬间爆发加速 + 1.5s 爆发冷却；保留钩锁等更高初速；支持空中按蹲落地无缝续滑） ----
    const slideThreshold = MOVE.sprintSpeed * (MOVE.slideMinSpeedRatio ?? 0.75);
    const wantLandSlide = this._justLanded && !!input.crouchHeld;
    this._justLanded = false;
    if ((input.crouchPressed || wantLandSlide) && this.onGround && this.state !== STATE.SLIDE
        && this.slideCooldown <= 0 && this.horizontalSpeed > slideThreshold) {
      this.state = STATE.SLIDE;
      this.slideTimer = 0;
      this.slideGraceTimer = 0;
      this.slideGraceSpeed = 0;
      const startSp = this.horizontalSpeed;
      const dir = startSp > 0.4
        ? new THREE.Vector3(this.vel.x, 0, this.vel.z).normalize()
        : wishDir.clone();
      const canBoost = this.slideBoostCooldown <= 0;
      const adsMul = this.adsMoveScale ?? 1;
      const boostCap = (MOVE.slideBoostCap ?? 14.4) * adsMul;
      const boostAdd = (MOVE.slideBoostAdd ?? 4.8) * adsMul;
      // Apex 规则：正常冲刺起滑叠加爆发直达峰值；若初速已高于爆发上限（如钩锁落地 20m/s），原样保留不削速
      let targetSp = startSp;
      if (canBoost) {
        targetSp = startSp >= boostCap ? startSp : Math.min(boostCap, startSp + boostAdd);
        this.slideBoostCooldown = MOVE.slideBoostCooldown ?? 1.5;
        this.slideBoostFrac = 1;
      } else {
        this.slideBoostFrac = 0;
      }
      this.slideSpeed = targetSp;
      this.vel.x = dir.x * targetSp;
      this.vel.z = dir.z * targetSp;
      this.slideDir.copy(dir);
      this.events.onSlideStart?.(startSp);
    }

    // ---- 着地/离地状态（Apex 滑铲随时可松蹲取消，并给滑铲跳保留 0.14s 动量宽限） ----
    if (this.state === STATE.SLIDE) {
      this.slideTimer += dt;
      const stopSp = MOVE.slideStopSpeed ?? 4.8;
      // 本帧已按下跳跃（jumpBuffer > 0）时别先退回 GROUND 吃地面摩擦，留给下方滑铲跳以 100% 满速腾空
      if (this.jumpBuffer <= 0 && (this.slideTimer > MOVE.slideDuration || !input.crouchHeld || this.horizontalSpeed < stopSp)) {
        if (this.physics.hasHeadroom(this.pos, MOVE.heightStand, MOVE.radius)) {
          const earlyRelease = !input.crouchHeld && this.horizontalSpeed >= stopSp && this.slideTimer <= MOVE.slideDuration;
          if (earlyRelease) {
            // 玩家主动松蹲准备起跳：不扣 0.96，开 0.14s 滑铲跳宽限期避免被地面摩擦瞬间刹死
            this.slideGraceTimer = MOVE.slideJumpGrace ?? 0.14;
            this.slideGraceSpeed = this.horizontalSpeed;
          } else {
            const keep = MOVE.slideExitSpeed ?? 0.96;
            this.vel.x *= keep;
            this.vel.z *= keep;
          }
          this.slideCooldown = MOVE.slideCooldown ?? 0.25;
          this.state = this.onGround ? STATE.GROUND : STATE.AIR;
          this.events.onSlideEnd?.();
        }
      }
    }

    // ---- 跑墙检测 ----
    // 触发条件：按住 W + Shift 即可贴墙跑；Space 只负责起跳/蹬墙跳
    const pressingWall = wishLen > 0.1 && !!input.sprintHeld;
    if (this.wallCooldown <= 0 && !this.onGround && this.state !== STATE.WALL && pressingWall) {
      // meshExtra：体素盒比可见墙凸出时，仍能从盒外吸附到真正的墙面
      const probe = this.physics.wallProbe(this.pos, this.height, MOVE.radius, MOVE.wallMaxDist, 0.55);
      if (probe && (probe.mesh || this.physics.legacy) && this.horizontalSpeed > MOVE.wallMinSpeed) {
        const n = new THREE.Vector3(...probe.normal);
        const vn = new THREE.Vector3(this.vel.x, 0, this.vel.z);
        if (vn.lengthSq() > 0.01) {
          vn.normalize();
          const dot = vn.dot(n);
          // 速度不能是"撞墙"方向太久；平行或略朝向墙面都可吸附
          if (dot > MOVE.wallMinDot && Math.abs(dot) < MOVE.wallParallelTolerance) {
            this.state = STATE.WALL;
            this.wallTimer = 0;
            this.wallClimbTimer = 0;
            this.wallNormal.copy(n);
            this.wallSide = probe.side;
            this._wallMesh = !!probe.mesh;
            this.jumpCount = 0;
            this.events.onWallStart?.(n, probe.side);
          }
        }
      }
    }

    // ---- Apex 原版 TS（Tap-Strafe / Lurch）：跳后 0.5s 内滚轮 W / 点按方向 / 甩视角严格不掉速转向 ----
    if (!this.onGround && this.state === STATE.AIR && !this.noAirControl) {
      const sp = Math.hypot(this.vel.x, this.vel.z);
      if (sp > (MOVE.tsMinSpeed ?? 3.5)) {
        let turnedTotal = 0;
        const lurchTicks = input.lurchTicks || 0;
        // 1) 真实 Apex Lurch：滚轮 W（WheelUp）或空中点按方向键，在 0.5s 窗口内把速度折向脉冲自身方向（如纯前向），模长严格不变
        if (lurchTicks > 0 && this.lurchTimer > 0) {
          const lf = input.lurchFwd || 0;
          const ls = input.lurchSide || 0;
          let lx = -sin * lf + cos * ls;
          let lz = -cos * lf - sin * ls;
          const lm = Math.hypot(lx, lz);
          if (lm > 1e-4) { lx /= lm; lz /= lm; }
          else { lx = -sin; lz = -cos; }
          const win = Math.max(0.05, MOVE.lurchWindow ?? 0.50);
          const winFrac = clamp(this.lurchTimer / win, 0, 1);
          const lurchScale = 0.45 + 0.55 * Math.sqrt(winFrac);
          const maxTick = MOVE.lurchMaxTurnPerTick ?? 0.44;
          const tickStr = MOVE.lurchTickStrength ?? 0.68;
          const ticks = Math.min(lurchTicks, 6);
          const want = Math.atan2(lx, lz);
          let cur = Math.atan2(this.vel.x, this.vel.z);
          for (let i = 0; i < ticks; i++) {
            const diff = ((want - cur + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
            if (Math.abs(diff) < 1e-4) break;
            const step = clamp(diff, -maxTick, maxTick) * tickStr * lurchScale;
            cur += step;
            turnedTotal += step;
          }
          if (Math.abs(turnedTotal) > 1e-4) {
            this.vel.x = Math.sin(cur) * sp;
            this.vel.z = Math.cos(cur) * sp;
            this.airSpeedFloor = Math.max(this.airSpeedFloor, sp);
            this.events.onTapStrafe?.(turnedTotal);
          }
        }
        // 2) 空中甩视角跟转（未触发 Lurch 脉冲的帧：按 A/D/W 顺着鼠标/手柄转向扫动）：窗口内高跟手 TS，窗口外丝滑旋转跳，严格不掉速
        if (!turnedTotal && wishLen > 0.1 && Math.abs(dYaw) > 1e-4) {
          const cur = Math.atan2(this.vel.x, this.vel.z);
          const want = Math.atan2(wishDir.x, wishDir.z);
          const diff = ((want - cur + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
          if (dYaw * diff > 0) {
            const follow = this.lurchTimer > 0
              ? (MOVE.tsAirSweepFollow ?? 0.92)
              : (MOVE.tsAirStrafeFollow ?? 0.52);
            const step = Math.min(Math.abs(diff), Math.abs(dYaw) * follow) * Math.sign(diff);
            const na = cur + step;
            this.vel.x = Math.sin(na) * sp;
            this.vel.z = Math.cos(na) * sp;
            this.airSpeedFloor = Math.max(this.airSpeedFloor, sp);
            this.events.onTapStrafe?.(step);
          }
        }
      }
    }

    // 蹬墙跳优先于本帧的跑墙退出/超时：松开 W/Shift 的同一帧按 Space
    // 也能正常蹬墙，而不是被当成二段跳。
    if (this.state === STATE.WALL && this.jumpBuffer > 0 && this.jumpCooldown <= 0) {
      this.jumpBuffer = 0;
      this.jumpCooldown = MOVE.jumpCooldown;
      this._wallJump();
    }

    // ---- 状态机：水平加速 ----
    switch (this.state) {
      case STATE.GROUND: {
        if (!this.onGround) { this.state = STATE.AIR; break; }
        // 缓冲连跳（B-Hop）或即将起跳帧跳过地面摩擦，避免落地一跳就被 groundFriction 削掉 1~2 m/s
        const willJumpNow = this.jumpBuffer > 0 && this.jumpCooldown <= 0;
        // 滑铲刚松蹲的 0.14s 宽限期内且未反向急刹：沿用轻滑铲减速而非高地面摩擦，保证松蹲→起跳不失速
        const inSlideGrace = this.slideGraceTimer > 0
          && (wishLen < 0.01 || (this.vel.x * wishDir.x + this.vel.z * wishDir.z) >= -0.1);
        // 只有真的按住蹲或被低矮天花板卡头才按蹲走限速；不再因 height 站起阻尼误降为 4.96 m/s
        const crouchMove = !!input.crouchHeld || !this.physics.hasHeadroom(this.pos, MOVE.heightStand, MOVE.radius);
        const adsMove = this.adsMoveScale ?? 1;
        const targetSpeed = (crouchMove
          ? MOVE.runSpeed * MOVE.crouchSpeedScale
          : (input.sprintHeld ? MOVE.sprintSpeed : MOVE.runSpeed)) * (this.speedScale || 1) * adsMove;
        if (willJumpNow) {
          // 留给下方跳跃以 100% 满速离地
        } else if (inSlideGrace) {
          const sp = Math.hypot(this.vel.x, this.vel.z);
          if (sp > 1e-4) {
            const dec = (MOVE.slideDecel ?? 3.55) * dt;
            const nsp = Math.max(0, sp - dec) / sp;
            this.vel.x *= nsp;
            this.vel.z *= nsp;
          }
        } else {
          this._friction(MOVE.groundFriction, dt);
          if (!this.noAirControl && wishLen > 0.01) {
            // 加速度由「目标速度 / 期望加速时间」反算：
            // 走 6.2 → 12.4 m/s²，跑 9.4 → 18.8 m/s²，两者都是 0.5 秒达到满速。
            const accel = MOVE.accelTime > 0
              ? targetSpeed / MOVE.accelTime
              : MOVE.groundAccel;
            this._accelerate(wishDir, targetSpeed, accel, dt);
          }
        }
        break;
      }
      case STATE.SLIDE: {
        // Apex 原版滑铲速度曲线（move-apex.js slideMove：线性减速 + 指数衰减 + 横向微调）
        const adsDrag = this.adsMoveScale != null && this.adsMoveScale < 0.99
          ? (1 + (1 - this.adsMoveScale) * 1.2)
          : 1;
        const slideCfg = {
          decel: (MOVE.slideDecel ?? 3.07) * adsDrag,
          stopDecel: MOVE.slideStopDecel ?? 11.57,
          accel: MOVE.slideSteer ?? 3.62,
          stopSpeed: MOVE.slideStopSpeed ?? 4.8,
          decay: MOVE.slideDecay ?? 0.88,
          boost: this.slideBoostFrac || 0,
        };
        // 起跳缓冲帧不因同帧松蹲或提前转视角准备 TS 而触发 stopDecel 急刹
        const jumpPending = this.jumpBuffer > 0 && this.jumpCooldown <= 0;
        const wish2 = (!this.noAirControl && !jumpPending && wishLen > 0.01) ? { x: wishDir.x, z: wishDir.z } : null;
        const res = slideMove({ x: this.vel.x, z: this.vel.z }, wish2, slideCfg, dt, !!input.crouchHeld || jumpPending);
        this.vel.x = res.x;
        this.vel.z = res.z;
        if (res.ended && this.physics.hasHeadroom(this.pos, MOVE.heightStand, MOVE.radius)) {
          this.slideCooldown = MOVE.slideCooldown ?? 0.25;
          this.state = this.onGround ? STATE.GROUND : STATE.AIR;
          this.events.onSlideEnd?.();
        }
        if (!this.onGround) {
          this.slideCooldown = MOVE.slideCooldown ?? 0.25;
          this.state = STATE.AIR;
        }
        break;
      }
      case STATE.WALL: {
        // 松开 W 或 Shift 就主动脱离墙面；Space 仍然只用来蹬墙跳
        if (wishLen < 0.1 || !input.sprintHeld) {
          this.state = STATE.AIR;
          this.wallCooldown = MOVE.wallReattachDelay;
          this._exitWall();
          break;
        }
        const probe = this.physics.wallProbe(this.pos, this.height, MOVE.radius, MOVE.wallMaxDist + 0.35, 1.0);
        this.wallTimer += dt;
        if (!probe || (!probe.mesh && !this.physics.legacy)) {
          this.state = STATE.AIR;
          this.wallCooldown = MOVE.wallReattachDelay;
          this._exitWall();
          break;
        }
        // 锁定当前这面墙：走廊里对面墙更近时，不要突然切到对面把玩家往左拽。
        // 只允许同一面墙的连续法线（点积 >= 0.35）；转角/换墙先脱离再重新吸附。
        if (this.wallNormal.lengthSq() > 0.25) {
          const align = probe.normal[0] * this.wallNormal.x + probe.normal[2] * this.wallNormal.z;
          if (align < 0.35) {
            this.state = STATE.AIR;
            this.wallCooldown = MOVE.wallReattachDelay;
            this._exitWall();
            break;
          }
        }
        this._wallMesh = !!probe.mesh;
        this._stickToWall(probe);
        const n = new THREE.Vector3(...probe.normal);
        this.wallNormal.copy(n);

        // 朝墙推 W（wishDir 明显指进墙）时垂直向上跑；水平跑仍走切向逻辑。
        const intoWall = -(wishDir.x * n.x + wishDir.z * n.z);
        // 主动往外推 W/方向键：允许脱离墙面，避免被“吸死”在墙上
        if (intoWall < -0.55) {
          this.state = STATE.AIR;
          this.wallCooldown = MOVE.wallReattachDelay;
          this._exitWall();
          break;
        }
        if (wishLen > 0.1 && intoWall > 0.55 && this.wallClimbTimer < MOVE.wallClimbTime) {
          this.wallClimbTimer += dt;
          this.vel.y = Math.max(this.vel.y, MOVE.wallClimbSpeed);
          // 保留一部分切向速度并允许左右修正，否则会像被墙吸住一样只往一侧拽
          const ct = new THREE.Vector3(this.vel.x, 0, this.vel.z);
          const calong = ct.dot(n);
          ct.addScaledVector(n, -calong);
          if (ct.lengthSq() > 1e-4) ct.normalize(); else ct.set(0, 0, 0);
          const ts = Math.min(Math.hypot(this.vel.x, this.vel.z), MOVE.sprintSpeed) * 0.55;
          this.vel.x = ct.x * ts - n.x * 0.6;
          this.vel.z = ct.z * ts - n.z * 0.6;
          if (wishLen > 0.01) {
            const wt = wishDir.clone().addScaledVector(n, -wishDir.dot(n));
            if (wt.lengthSq() > 1e-4) {
              wt.normalize();
              this.vel.x += wt.x * 6.0 * dt;
              this.vel.z += wt.z * 6.0 * dt;
            }
          }
          if (this._tryMantle(n)) break;
          break;
        }

        // 切向速度保持 + 沿墙加速
        const tangent = new THREE.Vector3(this.vel.x, 0, this.vel.z);
        const along = tangent.dot(n);
        tangent.addScaledVector(n, -along);
        const speed = Math.max(Math.hypot(this.vel.x, this.vel.z), MOVE.wallMinSpeed * 1.1);
        if (tangent.lengthSq() < 1e-4) {
          // 贴墙但水平速度为 0：给一个默认切向
          tangent.set(-n.z, 0, n.x);
        }
        tangent.normalize();
        const accelSpeed = MOVE.wallAccel * dt;
        const newSpeed = Math.min(speed + accelSpeed, MOVE.sprintSpeed * 1.35);
        this.vel.x = tangent.x * newSpeed - n.x * 0.15;   // 轻微贴墙；主要靠 _stickToWall 保持距离
        this.vel.z = tangent.z * newSpeed - n.z * 0.15;
        if (wishLen > 0.01) {
          // 沿墙小幅修正方向
          const wishTangent = wishDir.clone().addScaledVector(n, -wishDir.dot(n));
          if (wishTangent.lengthSq() > 1e-4) {
            wishTangent.normalize();
            this.vel.x += wishTangent.x * 5.5 * dt;
            this.vel.z += wishTangent.z * 5.5 * dt;
          }
        }
        break;
      }
      case STATE.AIR: {
        if (this.onGround) {
          this.state = STATE.GROUND;
          this.jumpCount = 0;
          break;
        }
        if (!this.noAirControl && wishLen > 0.01) {
          // Apex 原版空中加速：wishSpeed = airSpeed × |wish|，且自带
          // cap2 = max(当前速度², wishSpeed²) 钳制 —— 不凭空提速，但允许不掉速转向。
          this._airAccelerate(wishDir, MOVE.airSpeed * wishLen, dt);
        }
        break;
      }
    }

    // ---- 跳跃 / 蹬墙 ----
    if (this.jumpBuffer > 0 && this.jumpCooldown <= 0) {
      if (this.state === STATE.WALL) {
        this.jumpBuffer = 0;
        this.jumpCooldown = MOVE.jumpCooldown;
        this._wallJump();
      } else if (this.onGround || this.coyote > 0) {
        this.jumpBuffer = 0;
        this.jumpCooldown = MOVE.jumpCooldown;
        this.coyote = 0;
        const fromSlide = this.state === STATE.SLIDE || this.slideGraceTimer > 0;
        if (this.state === STATE.SLIDE) this.slideCooldown = MOVE.slideCooldown ?? 0.25;
        // 滑铲松蹲宽限期内起跳：补回松蹲间隙损失的微末速度，确保滑铲跳满速腾空
        if (this.slideGraceTimer > 0 && this.slideGraceSpeed > 0) {
          const curSp = Math.hypot(this.vel.x, this.vel.z);
          const wantSp = this.slideGraceSpeed * 0.98;
          if (curSp > 0.1 && curSp < wantSp) {
            const k = wantSp / curSp;
            this.vel.x *= k;
            this.vel.z *= k;
          }
        }
        this.slideGraceTimer = 0;
        this.slideGraceSpeed = 0;
        this.airSpeedFloor = Math.max(this.airSpeedFloor, Math.hypot(this.vel.x, this.vel.z));
        this.lurchTimer = MOVE.lurchWindow ?? 0.50;
        // 钩索牵引中（noAirControl）按跳 = **撑杆跳**：在挂钩弹射的基础上再叠加起跳速度，
        // 8 秒教学 BV1rTXoBbEU7 的「听到咔嚓一声就按空格」说的就是这个。
        // 叠加而不是取 max，撑杆跳才有爆发力；按慢了人已经离地，走下面的二段跳分支，
        // 只会得到 doubleJumpVel，也就是教学里说的「唐勾」。
        // 不在牵引中时行为不变（取 max，避免普通起跳被残余速度改写）。
        this.vel.y = this.noAirControl
          ? this.vel.y + MOVE.jumpVel
          : Math.max(MOVE.jumpVel, this.vel.y);
        this.onGround = false;
        this.state = STATE.AIR;
        this.jumpCount = 1;
        this.audio.jump();
        if (fromSlide) this.events.onSlideJump?.();
        this.events.onJump?.(1);
      } else if (this.jumpCount < 2) {
        this.jumpBuffer = 0;
        this.jumpCooldown = MOVE.jumpCooldown;
        this.vel.y = MOVE.doubleJumpVel;
        this.airSpeedFloor = Math.max(this.airSpeedFloor, Math.hypot(this.vel.x, this.vel.z));
        this.lurchTimer = MOVE.lurchWindow ?? 0.50;
        this.jumpCount = 2;
        this.audio.jump();
        this.events.onJump?.(2);
      }
    }

    // ---- 起跳后水平速度下限：不低于起跳速度，直到落地 ----
    // 钩索牵引期间必须跳过：牵引期速度由 tactical 每帧整体接管，
    // 这里再按 airSpeedFloor 缩放等于把绳上速度抹平，
    // 实测 floor=20 时会把 7.07 m/s 直接抬到 20 —— 爬坡被顶掉，原版 28.9 的手感出不来。
    if (this.state === STATE.AIR && this.airSpeedFloor > 0.01 && !this.noAirControl) {
      const hs = Math.hypot(this.vel.x, this.vel.z);
      if (hs < this.airSpeedFloor) {
        if (hs > 0.01) {
          const scale = this.airSpeedFloor / hs;
          this.vel.x *= scale;
          this.vel.z *= scale;
        } else if (wishLen > 0.01) {
          this.vel.x = wishDir.x * this.airSpeedFloor;
          this.vel.z = wishDir.z * this.airSpeedFloor;
        }
      }
    }

    // ---- 重力 ----
    // 钩索牵引期间跳过：原版是把速度交给 kcc::pull(v, gravityFrac)，由 KCC 内部施加
    // 缩放后的重力；我们这边 tactical 已经按原版算好了重力倍率并写了 player.gravityScale，
    // 但这里再减一次会把「沿绳速度」每帧削掉一截，ramp 永远爬不到 28.9（实测只到 15.8）。
    // 牵引期的重力由 tactical 的 _updateGrapple 负责（它用 gravityScale 语义自己算）。
    if (this.noAirControl) {
      // 重力交给 tactical
    } else if (this.state === STATE.WALL) {
      this.vel.y -= MOVE.gravity * MOVE.wallGravityScale * dt;
      this.vel.y = Math.max(this.vel.y, -3.2);
    } else {
      this.vel.y -= MOVE.gravity * this.gravityScale * dt;
      this.vel.y = Math.max(this.vel.y, -60);
    }

    // ---- 高度（蹲/滑铲） ----
    const wantCrouch = this.state === STATE.SLIDE || (input.crouchHeld && this.onGround);
    const targetH = wantCrouch ? MOVE.heightCrouch : MOVE.heightStand;
    if (targetH < this.height) this.height = targetH;
    else if (this.physics.hasHeadroom(this.pos, targetH, MOVE.radius)) this.height = damp(this.height, targetH, 14, dt);

    // ---- 位移积分 ----
    const wasGrounded = this.onGround || this.state === STATE.GROUND || this.state === STATE.SLIDE;
    const allowStep = (wasGrounded || this.coyote > 0) && this.state !== STATE.WALL && !this.noAirControl;
    this.onGround = false;
    // 普通状态：若已经被挤进建筑填充盒，先水平推出，避免下面 y 轴瞬移到楼顶
    if (!this.physics.legacy && this.state !== STATE.WALL) this._fixEmbedded();
    // 只有贴可见网格墙时才忽略体素盒；栏杆/矮墙仍走普通 AABB 阻挡
    const ignoreMap = !this.physics.legacy && this.state === STATE.WALL && this._wallMesh;
    const maxDisp = Math.max(Math.abs(this.vel.x), Math.abs(this.vel.y), Math.abs(this.vel.z)) * dt;
    const steps = clamp(Math.ceil(maxDisp / 0.16), 1, 8);
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) {
      this._moveAxis('y', this.vel.y * sdt, ignoreMap, false);
      const stepNow = allowStep || this.onGround;
      this._moveAxis('x', this.vel.x * sdt, ignoreMap, stepNow);
      this._moveAxis('z', this.vel.z * sdt, ignoreMap, stepNow);
    }
    this._stepDown(wasGrounded, ignoreMap);

    // ---- 环形地图：位置折回另一侧，相机/视口不重置 ----
    this.physics.wrapPosition?.(this.pos);

    // 普通状态：可见网格墙兜底。体素盒在桥边/建筑墙缺口处没有碰撞时，
    // 靠这一层把身体挡在可见墙外，避免走进墙里掉到建筑内部。
    if (!this.physics.legacy && this.state !== STATE.WALL) {
      this.physics.meshWallPush?.(this.pos, MOVE.radius, this.height);
    }

    // 跑墙：移动后再贴一次可见墙，防止高速/斜墙在这一帧穿进墙里
    if (this.state === STATE.WALL) {
      const p2 = this.physics.wallProbe(this.pos, this.height, MOVE.radius, MOVE.wallMaxDist + 0.35, 1.0);
      this._stickToWall(p2);
    }

    // ---- 贴合地面高度场：脚底始终落在可见路面上 ----
    const groundY = this.physics.groundHeightAt?.(this.pos.x, this.pos.z, this.pos.y);
    if (groundY != null) {
      const stepUp = this.physics.stepUp ?? 0.42;
      const wasGrounded = this.state === STATE.GROUND || this.state === STATE.SLIDE;
      const dy = groundY - this.pos.y;
      if (this.pos.y <= groundY + 0.04 && this.vel.y <= 0.6 && dy <= stepUp) {
        this.pos.y = groundY;
        if (this.vel.y < 0) this.vel.y = 0;
        this.onGround = true;
      } else if (wasGrounded && this.vel.y <= 0.05 && dy > 0 && dy <= stepUp) {
        // 上坡 / 路缘：按地图允许的台阶高度抬上去
        this.pos.y = groundY;
        this.vel.y = 0;
        this.onGround = true;
      } else if (wasGrounded && this.vel.y <= 0.05 && dy < 0 && dy > -0.8) {
        // 小下坡：贴地，不进入短暂浮空
        this.pos.y = groundY;
        this.vel.y = 0;
        this.onGround = true;
      }
    }

    if (this.pos.y < -20) {
      this.respawn(this._lastSpawn, this._lastYaw);
    }

    // ---- 落地状态 ----
    if (this.onGround) {
      this.jumpCount = 0;
      this.airSpeedFloor = 0;
      if (this.state === STATE.AIR) {
        this.state = STATE.GROUND;
        this._justLanded = true;
        this.events.onLand?.(this.horizontalSpeed);
      }
      if (this.state === STATE.WALL) {
        this.state = STATE.GROUND;
        this._exitWall();
      }
    } else if (this.state === STATE.GROUND) {
      this.state = STATE.AIR;
    }

    this.horizontalSpeed = Math.hypot(this.vel.x, this.vel.z);

    // ---- 脚步 ----
    if (this.onGround && this.horizontalSpeed > 0.6 && this.state !== STATE.SLIDE) {
      this.stepTimer -= dt * (0.7 + this.horizontalSpeed * 0.16);
      if (this.stepTimer <= 0) {
        this.stepTimer = 0.42;
        this.audio.footstep(true);
      }
    } else if (this.state === STATE.SLIDE) {
      this.stepTimer = 0.2;
    }

    // ---- 回血 ----
    if (this.lastDamage > COMBAT.playerRegenDelay && this.hp < COMBAT.playerMaxHp && !this.dead) {
      this.hp = Math.min(COMBAT.playerMaxHp, this.hp + COMBAT.playerRegenRate * dt);
    }

    this._applyCamera(dt, input);
  }

  _applyCamera(dt, input = {}) {
    // FOV 固定为用户设定的 fovBase，不随速度/冲刺/滑铲/跑墙/钩锁动态变化（仅开镜由 weapons.js 缩放）
    const grappling = !!this.noAirControl;
    this.fovTarget = this.fovBase;
    this.fov = this.fovBase;

    // 相机 roll（牵引期间随钟摆切向速度自然倾斜 ±6.5°）
    let targetRoll = 0;
    const DEG = Math.PI / 180;
    if (this.state === STATE.WALL) targetRoll = -this.wallSide * MOVE.camRollWall * DEG;
    if (this.state === STATE.SLIDE) targetRoll = (input.side || 0) * -MOVE.camRollSlide * DEG * 0.6;
    if (grappling) targetRoll += this.grappleRoll || 0;
    else targetRoll += (input.side || 0) * -MOVE.camRollStrafe * DEG;
    this.roll = damp(this.roll, targetRoll, 8, dt);

    // 头部 bob
    const sp = this.horizontalSpeed;
    if (this.onGround && sp > 0.5) this.bobPhase += dt * (5.4 + sp * 0.9);
    const bobTarget = this.onGround && sp > 0.5 ? Math.min(1, sp / MOVE.sprintSpeed) : 0;
    this.bobAmount = damp(this.bobAmount, bobTarget, 8, dt);
    const bobY = Math.sin(this.bobPhase * 2) * 0.026 * this.bobAmount;
    const bobX = Math.cos(this.bobPhase) * 0.022 * this.bobAmount;

    // 视高平滑（含上下台阶平滑补偿，彻底消除楼梯逐级跳变感）
    const targetEye = this.state === STATE.SLIDE || this.crouching ? MOVE.eyeCrouch : MOVE.eyeStand;
    this.viewHeight = damp(this.viewHeight, targetEye, 12, dt);
    this.landKick = damp(this.landKick, 0, 9, dt);
    this.stepSmoothY = damp(this.stepSmoothY, 0, 22, dt);

    const shakeAmt = this.shake * 0.035;
    const sx = (Math.random() - 0.5) * shakeAmt;
    const sy = (Math.random() - 0.5) * shakeAmt;

    this.camera.position.set(
      this.pos.x + bobX + sx,
      this.pos.y + this.viewHeight + this.stepSmoothY + bobY - this.landKick * 0.22 + sy,
      this.pos.z
    );
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch + this.camKickX;
    this.camera.rotation.z = this.roll + this.camKickZ;
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
  }

  get eyePosition() {
    return new THREE.Vector3(this.pos.x, this.pos.y + this.viewHeight, this.pos.z);
  }

  forwardVector(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch)).normalize();
  }
}
