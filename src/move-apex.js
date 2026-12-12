/**
 * Apex 移动模型 —— 逐行移植自 er-apex-move（umiiii/er-apex）的 controller.rs
 * 以及 MegaWeed/er-apex 的 KCC 参数。
 *
 * 与 Source/Quake 模型的核心差别（这正是手感来源）：
 *
 *  1. Accelerate(§9)：不按 wishSpeed 截断当前速度，而是
 *     cap2 = max(|v|², wishSpeed²) —— 高速时仍能转向，且不掉速。
 *  2. Decelerate(§8)：把速度拆成「玩家正推动的分量 keep」+「其余 rest」，
 *     只对 rest 施加 decel。所以想往哪走就往哪走，不会被摩擦拖住。
 *  3. 加速档位：低速用 low_acceleration(2500u)，超过 low_speed 用
 *     acceleration(450u)，冲刺中用 sprint_acceleration(100u) 并乘 1.25。
 *  4. 滑铲：独立的 decel / 指数衰减 / 方向锁定，不是摩擦模型。
 *
 * 所有输入输出都是米、米/秒。单位换算见 config.js 的 APEX 块。
 * 本模块是纯函数：不碰 THREE、不碰物理、不碰 DOM，方便单测与对比。
 */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** 二维向量小工具（只用 x/z，避免依赖 THREE） */
export const V2 = {
  len: (x, z) => Math.hypot(x, z),
  dot: (ax, az, bx, bz) => ax * bx + az * bz,
};

/**
 * Apex Accelerate（§9）
 *
 * 原文：
 *   let cap2 = v.norm_squared().max(wish_speed * wish_speed);
 *   let add = wish_speed - v.dot(&wish);
 *   if add > 0 { v += wish * add.min(acceleration * dt); }
 *   let n2 = v.norm_squared();
 *   if n2 > cap2 { v *= (cap2 / n2).sqrt(); }
 *
 * @param {{x:number,z:number}} v      当前水平速度（原地修改）
 * @param {{x:number,z:number}} wish   单位化的期望方向
 * @param {number} wishSpeed           期望速度上限（米/秒）
 * @param {number} accel               加速度（米/秒²）
 * @param {number} dt
 */
export function accelerate(v, wish, wishSpeed, accel, dt) {
  const cap2 = Math.max(v.x * v.x + v.z * v.z, wishSpeed * wishSpeed);
  const along = v.x * wish.x + v.z * wish.z;
  const add = wishSpeed - along;
  if (add > 0) {
    const step = Math.min(add, accel * dt);
    v.x += wish.x * step;
    v.z += wish.z * step;
  }
  const n2 = v.x * v.x + v.z * v.z;
  if (n2 > cap2 && n2 > 1e-12) {
    const k = Math.sqrt(cap2 / n2);
    v.x *= k;
    v.z *= k;
  }
}

/**
 * Apex Decelerate（§8）
 *
 * 原文关键：先把「玩家正在推动的那部分速度」摘出来不刹车，
 *           只对剩余部分按 decel 削减，最后再拼回去。
 *
 *   let along = dir.dot(&rest);
 *   if along > 0 {
 *     let frac = (along * wish_speed / rest.norm_squared()).min(1.0);
 *     keep = dir * (frac * along);
 *     rest -= keep;
 *   }
 *   speed = rest.norm();
 *   reduced = (speed - decel * dt).max(0.0);
 *   if reduced < speed { keep + rest * (reduced / speed) } else { h }
 *
 * @param {{x:number,z:number}} h       当前水平速度（返回新对象，不修改入参）
 * @param {{x:number,z:number}|null} wish 单位化的期望方向，无输入时传 null
 * @param {number} wishSpeed
 * @param {number} decel               减速度（米/秒²）
 * @param {number} dt
 * @returns {{x:number,z:number}}
 */
export function decelerate(h, wish, wishSpeed, decel, dt) {
  let rx = h.x;
  let rz = h.z;

  let keepX = 0;
  let keepZ = 0;
  if (wish) {
    const along = rx * wish.x + rz * wish.z;
    if (along > 0) {
      const rest2 = rx * rx + rz * rz;
      const frac = rest2 > 1e-12 ? Math.min(1, (along * wishSpeed) / rest2) : 1;
      keepX = wish.x * (frac * along);
      keepZ = wish.z * (frac * along);
      rx -= keepX;
      rz -= keepZ;
    }
  }

  const speed = Math.hypot(rx, rz);
  const reduced = Math.max(0, speed - decel * dt);
  if (reduced < speed && speed > 1e-12) {
    const k = reduced / speed;
    return { x: keepX + rx * k, z: keepZ + rz * k };
  }
  return { x: h.x, z: h.z };
}

/**
 * Apex WalkMove（§10）
 *
 *   h = horizontal(velocity)
 *   w = wish * (sprinting ? 1.25 : 1.0)   // 冲刺时方向输入放大
 *   m = |w|; if m > 1 { w /= m }
 *   h = decelerate(h, dir, wishSpeed, wish, pose)
 *   accelerate(&mut h, dir, wishSpeed, accel, dt)
 *
 * @param {{x:number,z:number}} h
 * @param {{x:number,z:number}} wish
 * @param {object} pose   {speed, lowSpeed, lowAccel, accel, decel, sprintAccel, sprintDecel}
 * @param {number} maxSpeed  本帧允许的最大速度（蹲下等会压低）
 * @param {number} dt
 * @param {boolean} sprinting
 * @returns {{x:number,z:number}}
 */
export function walkMove(h, wish, pose, maxSpeed, dt, sprinting = false) {
  // 冲刺时方向输入放大 1.25 倍（原版 walk_move 里的 w *= 1.25）
  let wx = wish ? wish.x * (sprinting ? 1.25 : 1.0) : 0;
  let wz = wish ? wish.z * (sprinting ? 1.25 : 1.0) : 0;
  const m = Math.hypot(wx, wz);
  if (m > 1) {
    wx /= m;
    wz /= m;
  } else if (m > 0) {
    // 原版保留亚单位长度，不做归一化
  }
  const w = m > 0 ? { x: wx, z: wz } : null;

  const accel = chooseAccel(h, pose, sprinting);
  const decel = chooseDecel(h, pose, sprinting);
  const wishSpeed = Math.min(maxSpeed, pose.speed * (sprinting ? (pose.sprintSpeed / pose.speed) : 1));

  let out = decelerate(h, w, wishSpeed, decel, dt);
  if (w) accelerate(out, w, wishSpeed, accel, dt);
  return out;
}

/**
 * 加速档位选择（Acceleration fn）
 * 低速 → low_acceleration（起步快）
 * 超过 low_speed → acceleration
 * 冲刺中且配了 sprint_acceleration → 用它（起步慢、巡航稳）
 */
export function chooseAccel(h, pose, sprinting = false) {
  const h2 = h.x * h.x + h.z * h.z;
  // ⚠️ 参考实现写的是 `pose.speed - 1.0`，那个 1.0 的单位是 **1 hammer unit**，
  // 不是 1 米。我们这里 pose.speed 已经是米，所以必须减 1 hu（≈0.0254 m）。
  // 原来误减 1 米，导致冲刺慢加速度的切换点从 4.383 m/s 提前到 3.409 m/s，
  // 中间 ~1 m/s 的加速段本该用 accel(11.43) 却用了 sprintAccel(2.54)，慢 4.5 倍 ——
  // 这就是「起步比 Apex 慢」的主因之一。
  const walk = pose.speed - (pose.hu ?? 0.02541037759821111);
  let a = pose.sprintAccel;
  if (a < 0 || h2 <= walk * walk) {
    const low = pose.lowSpeed;
    a = (low * low <= h2 || pose.lowAccel < 0) ? pose.accel : pose.lowAccel;
  }
  void sprinting;
  return a;
}

/** 减速档位选择（Decelerate fn） */
export function chooseDecel(h, pose, sprinting = false) {
  let decel = -1;
  if (Math.hypot(h.x, h.z) > pose.speed) {
    decel = pose.sprintDecel >= 0 ? pose.sprintDecel
      : (pose.sprintAccel >= 0 ? pose.sprintAccel : -1);
  }
  if (decel < 0) decel = pose.decel >= 0 ? pose.decel : pose.accel * 0.6;
  void sprinting;
  return decel;
}

/**
 * Apex AirMove（空中控制）
 *
 *   // 空中摩擦
 *   friction = air_friction + air_drag * speed
 *   h *= (speed - friction * speed * dt) / speed
 *
 *   // 沿 wish 加速
 *   add = wish_speed - dir.dot(h)
 *   if add > 0 { h += dir * min(add, air_acceleration * dt) }
 *   else if m > 0 {
 *     cap2 = max(|h|², wish_speed²)
 *     h += dir * (dt * extra_air_acceleration)
 *     if |h|² > cap2 { h *= sqrt(cap2 / |h|²) }
 *   }
 *
 * `else` 分支是 Apex 空中身法的本体：沿 wish 已到上限时不加速，
 * 但仍允许用极小加速度改变方向，总长度锁死 → 「不掉速转向」。
 *
 * @param {{x:number,z:number}} h
 * @param {{x:number,z:number}|null} wish
 * @param {object} air {speed, accel, friction, drag, extra}
 * @param {number} dt
 * @returns {{x:number,z:number}}
 */
export function airMove(h, wish, air, dt, turnState = null) {
  let { x, z } = h;

  // ---- TS lurch：速度矢量跟随视角旋转（转弯不掉速的核心）----
  // 真实 Apex 的 TS 不是「往 wish 方向加一点推力」——那样 10 m/s 时每帧只转 0.19°，
  // 转 90° 要 8 秒，玩家感觉方向根本没变。TS 的手感是：
  //   滑铲跳起 → 保持高速 → 甩视角 → 速度矢量跟着视角转过去，且模长不变。
  // 所以这里按「视角这一帧转了多少」把速度矢量同比旋转，再受 turnRateDeg 限速防瞬移。
  if (turnState && air.turnRateDeg > 0) {
    const sp0 = Math.hypot(x, z);
    const dYaw = turnState.dYaw || 0;           // 本帧视角转角（度，正=左转）
    if (sp0 > 0.35 && Math.abs(dYaw) > 1e-4) {
      // 每帧最大转角（度）；视角转得比上限快时按上限削
      const maxDeg = air.turnRateDeg * dt;
      const turnDeg = Math.max(-maxDeg, Math.min(maxDeg, dYaw));
      const turnRad = turnDeg * Math.PI / 180;
      // 速度朝向用与 yaw 相同的语义：前方向 = (-sin φ, -cos φ)
      const phi = Math.atan2(-x, -z);
      const np = phi + turnRad;
      // 只改方向不改模长 → 严格不掉速
      x = -Math.sin(np) * sp0;
      z = -Math.cos(np) * sp0;
    }
  }
  // ---- 转向不掉速 ----
  // 原 12/1 版本这里有「每转 turnFreeDeg 未输入就掉速」的惩罚逻辑，
  // 会让 TS 反复转向时速度被阶梯式削掉。已回退：转向只改方向，不扣速度。
  // 空中摩擦（原版默认 0，保留以备后调）
  const frictionCoef = (air.friction || 0) + (air.drag || 0) * Math.hypot(x, z);
  if (frictionCoef > 0) {
    const sp = Math.hypot(x, z);
    if (sp > 1e-9) {
      const k = Math.max(0, sp - frictionCoef * sp * dt) / sp;
      x *= k; z *= k;
    }
  }

  if (!wish) return { x, z };

  const m = Math.hypot(wish.x, wish.z);
  if (m < 1e-6) return { x, z };
  const dir = { x: wish.x / m, z: wish.z / m };

  const wishSpeed = air.speed;
  const add = wishSpeed - (x * dir.x + z * dir.z);
  if (add > 0) {
    const step = Math.min(add, air.accel * dt);
    x += dir.x * step;
    z += dir.z * step;
  } else {
    const cap2 = Math.max(x * x + z * z, wishSpeed * wishSpeed);
    x += dir.x * (dt * air.extra);
    z += dir.z * (dt * air.extra);
    const n2 = x * x + z * z;
    if (n2 > cap2 && n2 > 1e-12) {
      const k = Math.sqrt(cap2 / n2);
      x *= k; z *= k;
    }
  }
  return { x, z };
}

/**
 * 滑铲速度更新（§11 / §12）
 *
 * 与走路不同：滑铲不加速、只减速，并且方向由尾迹锁定，
 * 只允许横向小幅修正（slide_accel）。
 *
 * @param {{x:number,z:number}} h
 * @param {{x:number,z:number}|null} wish
 * @param {object} slide  {decel, stopDecel, accel, stopSpeed, maxStopSpeed, decay, boost}
 * @param {number} dt
 * @param {boolean} holdingCrouch 是否仍按住蹲（松开会用 stopDecel 快速停下）
 * @returns {{x:number,z:number,ended:boolean}}
 */
export function slideMove(h, wish, slide, dt, holdingCrouch) {
  const speed = Math.hypot(h.x, h.z);
  const decel = (holdingCrouch && (!wish || h.x * wish.x + h.z * wish.z >= 0))
    ? slide.decel
    : slide.stopDecel;

  // 指数衰减：速度加成越高衰减越慢（原版 slide_velocity_decay^((1-0.75*boost)*dt)）
  const decay = Math.pow(slide.decay, (1 - 0.75 * (slide.boost || 0)) * dt);
  let reduced = Math.max(0, speed - decel * dt) * decay;

  let x = h.x;
  let z = h.z;
  if (reduced < speed && speed > 1e-9) {
    const k = reduced / speed;
    x *= k; z *= k;
  }

  // 横向修正：只允许沿 slide_accel 小幅转向，绝不把衰减后的速度重新顶上去
  if (wish) {
    const steered = { x, z };
    accelerate(steered, wish, reduced, slide.accel, dt);
    x = steered.x;
    z = steered.z;
    const sp = Math.hypot(x, z);
    if (sp > reduced && reduced > 1e-9) {
      const k = reduced / sp;
      x *= k; z *= k;
    }
  }

  const ended = Math.hypot(x, z) < slide.stopSpeed;
  return { x, z, ended };
}

/**
 * 落地速度惩罚（§16 SetGroundEntity）
 * 从高处落下会按落差削减水平速度，落差越大削得越多。
 *
 * @param {{x:number,z:number}} h
 * @param {number} fallSpeed  落地瞬间 -vel.y（米/秒）
 * @param {object} land {minSpeed, maxSpeed, slowdownFrac, slowdownTime, slowdownPower}
 * @returns {{x:number,z:number,frac:number}}
 */
export function landingPenalty(h, fallSpeed, land) {
  if (fallSpeed < land.minSpeed) return { x: h.x, z: h.z, frac: 1 };
  const span = Math.max(1e-6, land.maxSpeed - land.minSpeed);
  const t = clamp((fallSpeed - land.minSpeed) / span, 0, 1);
  const slowdown = (1 - Math.pow(1 - t, land.slowdownPower)) * land.slowdownFrac;
  const frac = clamp(1 - slowdown, 0, 1);
  return { x: h.x * frac, z: h.z * frac, frac };
}

/**
 * 跳跃初速：由跳跃高度反推（v = sqrt(2 g h)）
 * 原版 jump_height 是「脚底抬起高度」，不是位移，这里保持一致。
 */
export function jumpVelocity(height, gravity) {
  return Math.sqrt(2 * gravity * height);
}
