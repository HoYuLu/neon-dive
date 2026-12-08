import * as THREE from 'three';
import { MOVE, COMBAT } from './config.js';
import { PhysicsWorld } from './physics.js';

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
    this.slideSpeed = 0;          // 本次滑铲的锁定速度（起滑时算出）
    this.airSpeedFloor = 0;
    this.tsCooldown = 0;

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
    this.slideSpeed = 0;
    this.airSpeedFloor = 0;
    this.wallTimer = 0;
    this.wallClimbTimer = 0;
    this.wallNormal.set(0, 0, 0);
    this._wallMesh = false;
    this._lastSpawn.copy(spawn);
    this._lastYaw = yaw;
    this.noAirControl = false;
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
   * 台阶辅助：引擎的水平碰撞是硬阻挡，没有抬脚，0.5m 楼梯也会把人挡在外面。
   * 移动前沿速度方向探一步；若前方地面只高出 stepUp 以内，就先把脚抬上去。
   */
  _stepAssist(grounded) {
    if (!grounded) return;
    const sp = Math.hypot(this.vel.x, this.vel.z);
    if (sp < 1.2) return;
    const stepUp = this.physics.stepUp ?? 0.42;
    const nx = this.vel.x / sp;
    const nz = this.vel.z / sp;
    const reach = MOVE.radius + 0.12;
    const px = this.pos.x + nx * reach;
    const pz = this.pos.z + nz * reach;
    const fromY = this.pos.y + stepUp + 0.06;
    const hit = this.physics.raycast([px, fromY, pz], [0, -1, 0], stepUp + 0.16, 'map');
    if (!hit) return;
    const top = fromY - hit.t;
    if (top <= this.pos.y + 0.02 || top > this.pos.y + stepUp) return;
    if (!this.physics.hasHeadroom({ x: this.pos.x, y: top + 0.002, z: this.pos.z },
      this.height, MOVE.radius)) return;
    this.pos.y = top + 0.002;
    if (this.vel.y < 0) this.vel.y = 0;
  }

  _moveAxis(axis, delta, ignoreMap = false) {
    if (Math.abs(delta) < 1e-7) return;
    const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    this.pos[axis] += delta;
    let [min, max] = this._aabb();
    for (const b of this.physics.boxes) {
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
    const sens = MOVE.viewSens * this.sensScale;
    this.yaw -= input.mouseDX * sens;
    this.pitch -= input.mouseDY * sens;
    // 手柄右摇杆：main.js 已换算成「弧度/帧」（含手柄灵敏度、响应曲线与辅助瞄准），
    // 这里直接叠加，不再乘鼠标灵敏度，否则两套倍率会相乘。
    if (input.padLookX) this.yaw -= input.padLookX;
    if (input.padLookY) this.pitch -= input.padLookY;
    this.pitch = clamp(this.pitch, -1.48, 1.48);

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
    this.tsCooldown = Math.max(0, this.tsCooldown - dt);
    if (input.jumpPressed) this.jumpBuffer = MOVE.jumpBuffer;
    if (this.onGround) this.coyote = MOVE.coyoteTime;
    else this.coyote = Math.max(0, this.coyote - dt);

    this.horizontalSpeed = Math.hypot(this.vel.x, this.vel.z);

    // ---- 滑铲触发 ----
    // 门槛：水平速度必须超过 sprintSpeed × 0.75（9.4 × 0.75 = 7.05）。
    // 没到这个速度只走普通下蹲，不会起滑。
    const slideThreshold = MOVE.sprintSpeed * (MOVE.slideMinSpeedRatio ?? 0.75);
    if (input.crouchPressed && this.onGround && this.state !== STATE.SLIDE
        && this.slideCooldown <= 0 && this.horizontalSpeed > slideThreshold) {
      this.state = STATE.SLIDE;
      this.slideTimer = 0;
      const startSp = this.horizontalSpeed;
      const dir = startSp > 0.4
        ? new THREE.Vector3(this.vel.x, 0, this.vel.z).normalize()
        : wishDir.clone();
      // 滑铲速度 = 起滑瞬间速度 × 1.5，记录下来给锁定段逐帧拉回用
      this.slideSpeed = startSp * (MOVE.slideSpeedMul ?? 1.5);
      this.vel.x = dir.x * this.slideSpeed;
      this.vel.z = dir.z * this.slideSpeed;
      this.slideDir.copy(dir);
      this.events.onSlideStart?.(startSp);
    }

    // ---- 着地/离地状态 ----
    if (this.state === STATE.SLIDE) {
      this.slideTimer += dt;
      // 进入滑铲后的前 1s：松不松蹲键都不结束，保证 14m/s 的完整停留段
      const canRelease = this.slideTimer >= (MOVE.slideReleaseLock ?? 1.0);
      if (this.slideTimer > MOVE.slideDuration || (canRelease && !input.crouchHeld) || this.horizontalSpeed < 2.2) {
        if (this.physics.hasHeadroom(this.pos, MOVE.heightStand, MOVE.radius)) {
          // 起身后保留大部分动量，而不是被地面摩擦瞬间吃掉
          const keep = MOVE.slideExitSpeed;
          this.vel.x *= keep;
          this.vel.z *= keep;
          this.slideCooldown = MOVE.slideCooldown ?? 0.5;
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

    // ---- Apex 式 tap-strafe：空中把速度方向折向输入，保留速度大小 ----
    if (!this.onGround && this.state === STATE.AIR && this.tsCooldown <= 0 && wishLen > 0.55) {
      const sp = Math.hypot(this.vel.x, this.vel.z);
      if (sp > MOVE.tsMinSpeed) {
        const cur = Math.atan2(this.vel.x, this.vel.z);
        const want = Math.atan2(wishDir.x, wishDir.z);
        let diff = ((want - cur + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        if (Math.abs(diff) > 0.45) {
          const turn = clamp(diff, -MOVE.tsMaxTurn, MOVE.tsMaxTurn) * MOVE.tsStrength;
          const na = cur + turn;
          // 旋转跳加速：转向的同时给速度增益，转角越大收益越高。
          // 0.13s 冷却下连续甩视角可累积，上限 tsMaxSpeed。
          const gain = MOVE.tsSpeedGain ?? 1;
          const strength = Math.min(1, Math.abs(turn) / MOVE.tsMaxTurn);
          let nsp = sp * (1 + (gain - 1) * strength);
          if (MOVE.tsMaxSpeed > 0) nsp = Math.min(nsp, MOVE.tsMaxSpeed);
          this.vel.x = Math.sin(na) * nsp;
          this.vel.z = Math.cos(na) * nsp;
          this.tsCooldown = MOVE.tsCooldown;
          this.events.onTapStrafe?.(diff);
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
        const crouchMove = input.crouchHeld || this.crouching;
        const adsMove = this.adsMoveScale ?? 1;
        const targetSpeed = (crouchMove
          ? MOVE.runSpeed * MOVE.crouchSpeedScale
          : (input.sprintHeld ? MOVE.sprintSpeed : MOVE.runSpeed)) * (this.speedScale || 1) * adsMove;
        // 松手不再额外保留“滑行惯性”，统一用完整地面摩擦；
        // 空中的 tap-strafe / 旋转跳加速仍走 AIR 分支，不受这里影响。
        this._friction(MOVE.groundFriction, dt);
        if (!this.noAirControl && wishLen > 0.01) {
          // 加速度由「目标速度 / 期望加速时间」反算：
          // 走 6.2 → 12.4 m/s²，跑 9.4 → 18.8 m/s²，两者都是 0.5 秒达到满速。
          const accel = MOVE.accelTime > 0
            ? targetSpeed / MOVE.accelTime
            : MOVE.groundAccel;
          this._accelerate(wishDir, targetSpeed, accel, dt);
        }
        break;
      }
      case STATE.SLIDE: {
        const st = this.slideTimer;
        if (st < MOVE.slideHoldTime) {
          // 前 1s 锁定 14m/s：可转向，但不掉速
          if (!this.noAirControl && wishLen > 0.01) {
            this.vel.x += wishDir.x * MOVE.slideSteer * dt;
            this.vel.z += wishDir.z * MOVE.slideSteer * dt;
          }
          const sp = Math.hypot(this.vel.x, this.vel.z);
          if (sp > 1e-4) {
            // 开镜时滑铲速度也吃 ADS 移速倍率。基准用起滑时算出的 this.slideSpeed
            // （= 起滑瞬间速度 × 1.5），而不是固定值。
            const holdSp = (this.slideSpeed ?? MOVE.slideHoldSpeed) * (this.adsMoveScale ?? 1);
            const k = holdSp / sp;
            this.vel.x *= k;
            this.vel.z *= k;
          }
        } else {
          // 1s 后缓慢降速：0.45 起，随滑行时间小幅增加
          let decay = MOVE.slideFriction + (st - MOVE.slideHoldTime) * 0.35;
          if (wishLen < 0.01) decay *= 0.7;
          this._friction(decay, dt);
          if (!this.noAirControl && wishLen > 0.01) {
            this.vel.x += wishDir.x * MOVE.slideSteer * dt;
            this.vel.z += wishDir.z * MOVE.slideSteer * dt;
            const sp = Math.hypot(this.vel.x, this.vel.z);
            const cap = MOVE.sprintSpeed * 1.62;
            if (sp > cap) {
              this.vel.x *= cap / sp;
              this.vel.z *= cap / sp;
            }
          }
        }
        if (!this.onGround) {
          this.slideCooldown = MOVE.slideCooldown ?? 0.5;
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
          if (ct.lengthSq() > 1e-4) ct.normalize(); else ct.set(-n.z, 0, n.x);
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
        if (this.state === STATE.SLIDE) this.slideCooldown = MOVE.slideCooldown ?? 0.5;
        this.airSpeedFloor = Math.max(this.airSpeedFloor, Math.hypot(this.vel.x, this.vel.z));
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
        this.events.onJump?.(1);
      } else if (this.jumpCount < 2) {
        this.jumpBuffer = 0;
        this.jumpCooldown = MOVE.jumpCooldown;
        this.vel.y = MOVE.doubleJumpVel;
        this.airSpeedFloor = Math.max(this.airSpeedFloor, Math.hypot(this.vel.x, this.vel.z));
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
    const wasGrounded = this.onGround || this.state === STATE.GROUND;
    this.onGround = false;
    // 普通状态：若已经被挤进建筑填充盒，先水平推出，避免下面 y 轴瞬移到楼顶
    if (!this.physics.legacy && this.state !== STATE.WALL) this._fixEmbedded();
    this._stepAssist(wasGrounded);   // 台阶抬脚
    // 只有贴可见网格墙时才忽略体素盒；栏杆/矮墙仍走普通 AABB 阻挡
    const ignoreMap = !this.physics.legacy && this.state === STATE.WALL && this._wallMesh;
    const maxDisp = Math.max(Math.abs(this.vel.x), Math.abs(this.vel.y), Math.abs(this.vel.z)) * dt;
    const steps = clamp(Math.ceil(maxDisp / 0.16), 1, 8);
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) {
      this._moveAxis('y', this.vel.y * sdt, ignoreMap);
      this._moveAxis('x', this.vel.x * sdt, ignoreMap);
      this._moveAxis('z', this.vel.z * sdt, ignoreMap);
    }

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
    // FOV：基础 + 速度；钩索牵引期间不做速度 FOV（视角不畸变）
    const grappling = !!this.noAirControl;
    const speedBonus = grappling
      ? 0
      : Math.max(0, this.horizontalSpeed - MOVE.runSpeed) * MOVE.fovSpeedGain * 1.6;
    let target = this.fovBase + speedBonus;
    if (this.state === STATE.SLIDE) target = Math.max(target, MOVE.fovSlide);
    if (this.state === STATE.WALL) target = Math.max(target, MOVE.fovSprint + 4);
    this.fovTarget = target;
    this.fov = damp(this.fov, this.fovTarget, 7, dt);

    // 相机 roll（牵引期间也不跟随 A/D 侧倾）
    let targetRoll = 0;
    const DEG = Math.PI / 180;
    if (this.state === STATE.WALL) targetRoll = -this.wallSide * MOVE.camRollWall * DEG;
    if (this.state === STATE.SLIDE) targetRoll = (input.side || 0) * -MOVE.camRollSlide * DEG * 0.6;
    if (!grappling) targetRoll += (input.side || 0) * -MOVE.camRollStrafe * DEG;
    this.roll = damp(this.roll, targetRoll, 8, dt);

    // 头部 bob
    const sp = this.horizontalSpeed;
    if (this.onGround && sp > 0.5) this.bobPhase += dt * (5.4 + sp * 0.9);
    const bobTarget = this.onGround && sp > 0.5 ? Math.min(1, sp / MOVE.sprintSpeed) : 0;
    this.bobAmount = damp(this.bobAmount, bobTarget, 8, dt);
    const bobY = Math.sin(this.bobPhase * 2) * 0.026 * this.bobAmount;
    const bobX = Math.cos(this.bobPhase) * 0.022 * this.bobAmount;

    // 视高平滑
    const targetEye = this.state === STATE.SLIDE || this.crouching ? MOVE.eyeCrouch : MOVE.eyeStand;
    this.viewHeight = damp(this.viewHeight, targetEye, 12, dt);
    this.landKick = damp(this.landKick, 0, 9, dt);

    const shakeAmt = this.shake * 0.035;
    const sx = (Math.random() - 0.5) * shakeAmt;
    const sy = (Math.random() - 0.5) * shakeAmt;

    this.camera.position.set(
      this.pos.x + bobX + sx,
      this.pos.y + this.viewHeight + bobY - this.landKick * 0.22 + sy,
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
