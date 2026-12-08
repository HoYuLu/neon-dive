/**
 * NEON//DIVE — 手感参数表
 * 移动：Titanfall 2 / Apex 的动量模型（地面加速+摩擦、空中控制、滑铲、跑墙）
 * 射击：三角洲行动式的"重枪感"——首发准、连发强上跳、ADS 稳定、明显回正
 * 所有数值单位：米 / 秒 / 度
 */

export const MOVE = {
  radius: 0.42,
  heightStand: 1.80,
  heightCrouch: 1.10,
  eyeStand: 1.62,
  eyeCrouch: 0.94,

  runSpeed: 6.2,          // 基础走速
  sprintSpeed: 9.4,       // Shift 冲刺
  // 从静止到满速的时间（走、跑共用）。accel 由 targetSpeed / accelTime 反算，
  // 所以走 6.2 需要 12.4 m/s²，跑 9.4 需要 18.8 m/s²，两者都在 0.5s 到达满速。
  accelTime: 0.5,
  sprintAccel: 1.35,
  groundAccel: 78,        // 地面加速度（Source 血统，数值高=跟手）
  groundFriction: 4.6,    // 松键刹车
  stopSpeed: 0.55,

  airAccel: 16,           // 空中调节（可 air-strafe，但保留惯性）
  airMaxWishSpeed: 2.2,   // 空中"加速上限增量"，避免空中无限变向
  // Apex 原版空中加速（er-apex-move params.rs: air_speed 60 / air_acceleration 500 /
  // air_friction 0 / air_drag 0 / extra_air_acceleration 2.0，均为 Apex 单位）。
  // 换算：60u 与 500u 走 ×0.0254×1.4233；extra_air_acceleration 是纯加速度项，不换算。
  airSpeed: 2.17,         // 60u → 2.17 m/s，wish 方向的"目标速度"
  airAcceleration: 18.08, // 500u → 18.08 m/s²，空中真正的手感来源
  extraAirAcceleration: 2.0, // 已到顶时允许转向的微小推力（原版 2.0）
  gravity: 21.5,
  jumpVel: 7.8,           // 跳高约 1.41m
  doubleJumpVel: 6.9,     // 二段跳（Titanfall 的喷气背包感）
  coyoteTime: 0.11,
  jumpBuffer: 0.13,
  jumpCooldown: 0.16,

  slideHoldSpeed: 14,    // 备用：未配置 slideSpeedMul 时的兜底锁定速度
  slideSpeedMul: 1.5,    // 滑铲速度 = 起滑瞬间速度 × 1.5
  slideMinSpeedRatio: 0.75, // 起滑门槛：速度必须 > sprintSpeed × 0.75（9.4×0.75 = 7.05）
  slideFriction: 0.45,   // 1s 后缓慢降速
  slideSteer: 3.2,
  slideMinSpeed: 4.4,
  slideDuration: 4.0,
  slideCooldown: 0.5,    // 滑铲结束后 0.5s 内不能再滑
  slideHoldTime: 2.0,    // 前 2s 锁定速度
  slideReleaseLock: 2.0, // 锁定段 2s 内松键不取消（与 slideHoldTime 对齐）
  slideExitSpeed: 0.94,
  crouchSpeedScale: 0.8, // 下蹲移速 = 正常行走的 80%

  wallMaxDist: 0.62,
  wallMinSpeed: 3.0,
  wallMinDot: -0.85,      // 速度朝向墙面分量的判定（放宽后可直接扑墙起跑）
  wallParallelTolerance: 0.90,
  wallGravityScale: 0.14,
  wallAccel: 7.5,
  wallMaxTime: Infinity,   // 跑墙无时间上限；只由松键/离墙/落地结束
  wallClimbSpeed: 3.4,     // 朝墙推 W 时的垂直上墙速度
  wallClimbTime: 1.25,     // 每次跑墙最多垂直上升的时间
  wallMantleHeight: 1.9,   // 能翻越的坎/凸起高度（脚底到台面）
  wallJumpOut: 7.6,
  wallJumpUp: 5.4,
  wallJumpCooldown: 0.22,
  wallReattachDelay: 0.28,

  fovBase: 88,
  fovSprint: 96,
  fovSlide: 100,
  fovSpeedGain: 0.55,     // 速度对 FOV 的额外贡献
  camRollWall: 5.5,       // 斜墙跑墙镜头 roll 降低，避免像被往一侧拽
  camRollSlide: 4.0,
  camRollStrafe: 1.6,
  // Apex 式 tap-strafe：空中把速度方向折向输入，保留速度大小
  tsMaxTurn: 1.45,
  tsStrength: 0.85,
  tsCooldown: 0.13,
  tsMinSpeed: 4.0,
  // 旋转跳加速：每次转向同时乘一点速度，配合冷却可累积，封顶 tsMaxSpeed。
  tsSpeedGain: 1.03,     // 每次生效 +3%（0.13s 一次 ≈ 每秒 7.7 次 ≈ ×1.25/s）
  tsMaxSpeed: 16.0,      // 旋转跳能达到的速度上限
  viewSens: 0.0022,
  adsSensScale: 0.62,
};

export const WEAPONS = {
  ar: {
    id: 'ar',
    recoilPattern: 'r99',
    name: 'R-99 // CUTTING EDGE',
    kind: 'rifle',
    rpm: 900,
    mag: 30,
    reserve: 240,
    damage: 13,
    damageHead: 16,
    damageBody: 13,
    damageLeg: 11,
    headBodyRange: 30,       // 30m 外爆头伤害降为躯干伤害
    falloffStart: 26,
    falloffEnd: 62,
    falloffMin: 0.62,
    headMul: 2.4,
    hipSpread: 2.4,         // 腰射扩散加大（原来 1.05 几乎打准心）
    adsSpread: 0,           // 开镜零散布（与联机版对齐；配合 weapons.js 的绝对归零补丁）
    moveSpreadAdd: 2.4,
    airSpreadAdd: 4.0,
    spreadPerShot: 0.34,
    spreadMax: 6.2,
    spreadRecover: 7.5,     // 度/秒
    recoilVert: 1.1,
    recoilHoriz: 1.0,
    recoilKick: 1.72,
    recoilRecover: 11.0,
    adsRecoilScale: 0.42,
    adsFov: 78,   // 1x HCOG：几乎不放大
    adsMove: 0.9, // 开镜移速 = 腰射的 0.9 倍
    bulletSpeed: 400,
    bulletGravity: 7.0,
    reloadTime: 2.1,
    reloadEmptyTime: 2.4,
    adsTime: 0.115,          // 开镜再快一档
    muzzleFlash: 0x9be8ff,
    tracerColor: 0x8ff0ff,
    audio: { punch: 190, crack: 2600, body: 0.42, tail: 0.30 },
  },
  smg: {
    id: 'smg',
    recoilPattern: 'nemesis',
    name: 'NEMESIS // MEGAFLAIR',
    kind: 'burst',
    rpm: 720,
    burst: 4,
    burstDelay: 0.075,
    mag: 32,
    reserve: 224,
    damage: 18,
    damageHead: 22,
    damageBody: 18,
    damageLeg: 15,
    falloffStart: 14,
    falloffEnd: 40,
    falloffMin: 0.55,
    headMul: 1.9,
    hipSpread: 4.4,
    adsSpread: 0,           // 开镜零散布（与联机版对齐）
    moveSpreadAdd: 3.2,
    airSpreadAdd: 4.6,
    spreadPerShot: 0.26,
    spreadMax: 7.4,
    spreadRecover: 9.5,
    recoilVert: 0.62,
    recoilHoriz: 0.55,
    recoilKick: 0.55,
    recoilRecover: 13.5,
    adsRecoilScale: 0.5,
    adsFov: 44,   // 2x HCOG Bruiser：88→44，实打实两倍
    adsMove: 0.7,
    bulletSpeed: 600,
    bulletGravity: 4.0,
    reloadTime: 2.1,
    reloadEmptyTime: 2.4,
    adsTime: 0.14,
    muzzleFlash: 0xffc2f0,
    tracerColor: 0xffb8f2,
    audio: { punch: 240, crack: 3400, body: 0.30, tail: 0.22 },
  },
  shotgun: {
    id: 'shotgun',
    name: 'PEACEKEEPER // BREACHSWAT',
    kind: 'shotgun',
    semi: true,              // 单发：每次点击打一发 10 弹丸
    rpm: 75,
    mag: 6,
    reserve: 36,
    pellets: 10,
    damage: 12,
    damageHead: 15,
    damageBody: 12,
    damageLeg: 12,
    headBodyRange: 15,       // 15m 外爆头伤害降为躯干伤害
    uniformDamage: false,    // 爆头 15，身体/腿 12
    headMul: 1,
    falloffStart: Infinity,  // 无距离衰减
    falloffEnd: Infinity,
    falloffMin: 1,
    // 腰射散布略微下调（原 6.25）；开镜从「腰射散布」开始收束，
    // 所以 adsSpread 必须等于 hipSpread，否则开镜瞬间会突然比腰射更准。
    hipSpread: 3.7333,       // 原 5.6 的 2/3
    adsSpread: 3.7333,       // 开镜起手 = 腰射散布（收束的最大范围）
    adsMinSpread: 1.05,      // 收束完成后的最小扩散（直径翻倍）
    adsConvergeTime: 1.1,    // 开镜后 1.1s 收束到最小
    moveSpreadAdd: 0,        // 移动不再扩大腰射散布
    slideSpreadAdd: 0,       // 滑铲同样不扩大
    airSpreadAdd: 0,         // 跳跃/空中也不扩大
    spreadPerShot: 1.0,
    spreadMax: 9.0,
    spreadRecover: 4.0,
    recoilVert: 1.55,
    recoilHoriz: 0.75,
    recoilKick: 1.2,
    recoilRecover: 7.5,
    adsRecoilScale: 0.72,
    adsFov: 78,              // R99 同款 HCOG 1x
    adsMove: 0.8,
    bulletSpeed: 350,
    bulletGravity: 9.0,
    reloadTime: 2.16,
    reloadEmptyTime: 2.34,
    adsTime: 0.18,
    muzzleFlash: 0xffc46b,
    tracerColor: 0xffd27a,
    audio: { punch: 120, crack: 1800, body: 0.62, tail: 0.42 },
  },
  sniper: {
    id: 'sniper',
    name: 'KRABER // CLOCKWILD',
    kind: 'sniper',
    semi: true,              // 栓动：每次点击一发
    rpm: 42,                 // 约 1.43s 拉栓
    mag: 4,
    reserve: 24,
    damage: 150,
    damageHead: 210,
    damageBody: 150,
    damageLeg: 120,
    headMul: 2,
    falloffStart: Infinity,
    falloffEnd: Infinity,
    falloffMin: 1,
    hipSpread: 9.0,
    adsSpread: 0,            // 开镜零散布（原 0.02，与联机版对齐）
    adsMinSpread: 0.0,
    moveSpreadAdd: 7.0,
    airSpreadAdd: 14.0,
    spreadPerShot: 0,
    spreadMax: 10.0,
    spreadRecover: 6.0,
    recoilVert: 1.8,
    recoilHoriz: 0.8,
    recoilKick: 1.3,
    recoilRecover: 8.0,
    adsRecoilScale: 0.85,
    adsFov: 24,              // 约 3.7× 纵向放大，接近 CS 的第一段镜
    adsMove: 0.6,
    bulletSpeed: 500,
    bulletGravity: 5.0,
    adsFov2: 10,             // LShift 切第二段镜
    adsTime: 0.18,
    adsSensScale: 0.5,       // 开镜后灵敏度减半
    adsSensScale2: 0.28,     // 第二段镜再慢一点
    scope: true,
    reloadTime: 2.0,
    reloadEmptyTime: 2.1,
    muzzleFlash: 0xffd27a,
    tracerColor: 0xffe0a8,
    audio: { punch: 110, crack: 2200, body: 0.8, tail: 0.55 },
  },
  laser: {
    id: 'laser',
    name: 'CHARGERIFLE // MAGIC GOTH',
    kind: 'laser',
    mag: 6,
    reserve: 30,
    ammoType: 'Sniper Ammo',
    // 持续照射：蓄力 1.5s 内打满 10 跳（0.15s 一跳）
    hitInterval: 0.09,
    hitDamage: 3,
    // 蓄力 1.5s 后自动来一发 65
    chargeTime: 0.9,
    chargeDamage: 65,
    // 伤害倍率 / 距离增幅
    headMul: 1.4,
    legMul: 0.8,
    rangeTiers: [
      { max: 50, mul: 1 },
      { max: 100, mul: 1.3 },
      { max: Infinity, mul: 1.5 },
    ],
    hipSpread: 0,            // 腰射也是绝对精准
    adsSpread: 0,
    adsMinSpread: 0,
    moveSpreadAdd: 1.6,
    airSpreadAdd: 3.0,
    spreadPerShot: 0,
    spreadMax: 4.0,
    spreadRecover: 6.0,
    recoilVert: 0.12,
    recoilHoriz: 0.06,
    recoilKick: 0.18,
    recoilRecover: 12.0,
    adsRecoilScale: 1.0,
    adsFov: 24,              // 第一段：和 Kraber 同一档
    adsMove: 0.6,
    adsTime: 0.20,
    adsSensScale: 0.5,
    adsFov2: 10,             // 第二段（LShift 切换）：同 Kraber 的 adsFov2
    adsSensScale2: 0.28,     // 第二段镜再慢一点
    scope: true,             // 用 Kraber 那款镜
    bulletSpeed: Infinity,
    bulletGravity: 0,
    reloadTime: 2.4,
    reloadEmptyTime: 2.6,
    muzzleFlash: 0x9be8ff,
    tracerColor: 0x66e6ff,
    audio: { punch: 220, crack: 3200, body: 0.22, tail: 0.18 },
  },
};

export const MELEE = {
  knife: {
    ...WEAPONS.ar,            // 继承全部必需字段（mag/adsFov/hipSpread/音频…），避免 undefined → NaN
    id: 'knife',
    name: 'HEIRLOOM // HOPSCOTCH',
    kind: 'melee',
    damage: 50,
    damageHead: 50,
    damageBody: 50,
    damageLeg: 50,
    range: 2.6,
    rpm: 120,
    mag: 1,
    reserve: 0,
    adsFov: 90,
    adsTime: 0.1,
    recoilVert: 0,
    recoilKick: 0,
    tracerColor: 0x9be8ff,
    muzzleFlash: 0x9be8ff,
  },
  knife2: {
    ...WEAPONS.ar,
    id: 'knife2',
    name: 'HEIRLOOM // RIVNATION',
    kind: 'melee',
    damage: 50,
    damageHead: 50,
    damageBody: 50,
    damageLeg: 50,
    range: 2.6,
    rpm: 120,
    mag: 1,
    reserve: 0,
    adsFov: 90,
    adsTime: 0.1,
    recoilVert: 0,
    recoilKick: 0,
    tracerColor: 0x9be8ff,
    muzzleFlash: 0x9be8ff,
  },
};

export const COMBAT = {
  enemyHp: 100,
  enemyDamage: 8.5,
  enemyFireRate: 0.42,        // 每发间隔
  enemySpread: 3.4,
  enemyRange: 46,
  playerMaxHp: 100,
  playerMaxShield: 100,
  playerRegenDelay: 4.5,
  playerRegenRate: 14,
};

export const RENDER = {
  fogColor: 0xd9e9f6,
  fogDensity: 0.0085,
  bloomStrength: 0.32,
  bloomRadius: 0.62,
  bloomThreshold: 0.92,
  pixelRatioCap: 1.75,
  rainCount: 0,
};
