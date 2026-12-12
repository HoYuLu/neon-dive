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

  // Apex 原版滑铲速度曲线（er-apex-move / r5apex 换算 ×0.0254×1.4233）：
  // 起滑瞬间爆发（冲刺 9.4 → ~14.2 m/s，不削减钩锁等更高初速），随后立即进入
  // 线性减速 + 指数衰减（约 0.95s 降至冲刺速、~2.0s 自然滑停），松蹲/后拉立刻急刹，
  // 0.2~0.5s 内按空格可无缝衔接满速 Apex Slide-Jump。
  slideHoldSpeed: 14.2,      // 兼容参考显示：满冲刺起滑峰值速度
  slideBoostAdd: 4.8,        // 起滑瞬时爆发增量（≈133 u/s）
  slideBoostCap: 14.4,       // 平地冲刺起滑的爆发上限（若入滑初速更高如钩锁落地则完整保留）
  slideBoostCooldown: 1.5,   // Apex 滑铲爆发冷却（秒）：1.5s 内连续蹲不重复给爆发加速
  slideMinSpeedRatio: 0.75,  // 起滑门槛：速度必须 > sprintSpeed × 0.75（7.05 m/s ≈ 195 u/s）
  slideDecel: 3.55,          // 正常按住蹲滑行线性减速度（平地 ~1.1s 降至冲刺速，~2.3s 自然滑停）
  slideStopDecel: 11.57,     // 松蹲或按 S 后拉时的快速刹停减速度（320 u/s²）
  slideDecay: 0.88,          // Apex 指数衰减基底 slide_velocity_decay^((1 - 0.75*boost)*dt)
  slideSteer: 3.62,          // 滑铲横向微调加速度（100 u/s²）
  slideStopSpeed: 4.8,       // 低于此速度自然退出滑铲（≈133 u/s，贴近蹲走速）
  slideDuration: 4.0,        // 长坡/极端情况下的安全上限（平地约 2.0s 自然降到 stopSpeed 退出）
  slideCooldown: 0.25,       // 重入滑铲的极短间隔（爆发受 slideBoostCooldown 1.5s 约束）
  slideExitSpeed: 0.96,      // 自然起身保留动量
  slideJumpGrace: 0.14,      // 松蹲后 0.14s 内按跳无缝保留滑铲速度（防早松蹲掉速）
  crouchSpeedScale: 0.8,     // 下蹲移速 = 正常行走的 80%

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
  // Apex 原版 TS（Tap-Strafe / Lurch）：跳后 0.5s 窗口内滚轮 W / 点按方向 / 甩视角严格不掉速转向
  lurchWindow: 0.50,         // Apex 跳后 Lurch 生效窗口（秒）
  lurchMaxTurnPerTick: 0.44, // 单格滚轮 / 单次点按最大偏转（≈25°）
  lurchTickStrength: 0.68,   // 单格滚轮转向权重（连滚 6~12 格平滑完成 90°~180° 转向不掉速）
  tsAirSweepFollow: 0.92,    // Lurch 窗口内按 A/D/W 甩视角同步跟转比例（不掉速）
  tsAirStrafeFollow: 0.52,   // 窗口外空中旋转跳跟转比例（不掉速）
  tsMaxTurn: 1.45,
  tsStrength: 0.85,
  tsCooldown: 0.13,
  tsMinSpeed: 3.5,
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
    kind: 'smg',
    category: 'SMG',
    rpm: 1080,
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
    bulletSpeed: 533,        // Apex R-99: 21,000 HU/s (×0.0254)
    bulletGravity: 19.05,    // Apex g0=750 HU/s² (scale 1.0)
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
    category: 'AR',
    rpm: 1080,               // Apex 复仇女神官方组内射速 1080 RPM（18 发/秒，每发 0.0556s）
    burst: 4,
    burstDelay: 1 / 18,      // 官方恒定组内间隔 ~0.0556s（1080 RPM）
    burstDelayMax: 1 / 18,   // 官方只缩减组间停顿，组内射速恒定 1080 RPM
    burstCooldown: 0.21,     // 官方 0 能量组间延迟 0.21s（综合 ~637 RPM）
    burstCooldownMin: 0.18,  // 官方满能量组间延迟 0.18s（综合 ~692 RPM）
    chargePerBurst: 1 / 6,   // 每次开火增长 1/6（6 轮拉满）
    upgradedChargePerBurst: 0.5, // 累计 600 伤害后每次开火增长 1/2
    chargeHoldTime: 5.0,     // 官方停火保持 5s 后开始衰退
    chargeDecayTime: 6.67,   // 官方 15%/s 平滑衰退归零（~6.67s）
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
    bulletSpeed: 787,        // Apex Nemesis: 31,000 HU/s (×0.0254)
    bulletGravity: 13.3,     // Apex 能量弹低重力 (scale 0.70)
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
    chokeHoldTime: 1.0,      // 松开开镜后保持收束 1.0s（短时间可接续蓄力或快速腰射）
    chokeDecayTime: 0.45,    // 保持期结束后 0.45s 平滑散开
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
    bulletSpeed: 406,        // Apex Peacekeeper: 16,000 HU/s (×0.0254)
    bulletGravity: 19.05,    // Apex g0=750 HU/s² (scale 1.0)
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
    bulletSpeed: 749,        // Apex Kraber: 29,500 HU/s (×0.0254)
    bulletGravity: 26.67,    // Apex Kraber gravity_scale 1.4 (750×1.4×0.0254)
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
    mag: 8,
    reserve: 40,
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
  prowler: {
    id: 'prowler',
    recoilPattern: 'prowler',
    name: 'PROWLER // SCAVENGER',
    kind: 'burst',
    category: 'SMG',
    rpm: 1260,
    autoRpm: 800,            // 600 伤害解锁全自动模式射速（Apex Selectfire 原生 ~800 RPM）
    burst: 5,                // 猎兽五连发冲锋枪（组内 ~1260 RPM）
    burstDelay: 0.048,
    burstCooldown: 0.24,     // 组间间隔
    mag: 35,
    reserve: 245,
    damage: 18,
    damageHead: 22,
    damageBody: 18,
    damageLeg: 15,
    headBodyRange: 30,
    falloffStart: 22,
    falloffEnd: 55,
    falloffMin: 0.62,
    headMul: 1.5,
    hipSpread: 1.6,          // 猎兽标志性紧致腰射
    adsSpread: 0,
    moveSpreadAdd: 2.1,
    airSpreadAdd: 3.6,
    spreadPerShot: 0.26,
    spreadMax: 5.8,
    spreadRecover: 8.5,
    recoilVert: 0.9,
    recoilHoriz: 0.55,
    recoilKick: 1.15,
    recoilRecover: 13.0,
    adsRecoilScale: 0.48,
    adsFov: 78,              // 与 R-99 同款 1x HCOG 红点
    adsMove: 0.9,
    bulletSpeed: 457,        // Apex Prowler: 18,000 HU/s (×0.0254)
    bulletGravity: 19.05,    // Apex g0=750 HU/s² (scale 1.0)
    reloadTime: 2.0,
    reloadEmptyTime: 2.6,
    adsTime: 0.115,
    muzzleFlash: 0xffcc66,
    tracerColor: 0xffd978,
    audio: { punch: 235, crack: 2200, body: 0.48, tail: 0.30 },
  },
  havoc: {
    id: 'havoc',
    recoilPattern: 'havoc',
    name: 'HAVOC // RA GOLD',
    kind: 'rifle',
    category: 'AR',
    rpm: 672,                // Apex 哈沃克原生 672 RPM
    spinupTime: 0.42,        // 蓄力预热 0.42s 后全自动倾泻
    spinupHold: 0.35,        // 松开扳机保持当前蓄力 0.35s（短时间可无缝接上蓄力）
    spinupDecay: 0.65,       // 保持期结束后 0.65s 平滑退回
    mag: 32,
    reserve: 256,
    damage: 20,
    damageHead: 26,
    damageBody: 20,
    damageLeg: 16,
    headBodyRange: 50,
    falloffStart: 35,
    falloffEnd: 80,
    falloffMin: 0.68,
    headMul: 1.3,
    hipSpread: 3.2,
    adsSpread: 0,
    moveSpreadAdd: 2.8,
    airSpreadAdd: 4.4,
    spreadPerShot: 0.30,
    spreadMax: 6.8,
    spreadRecover: 8.0,
    recoilVert: 1.25,
    recoilHoriz: 0.95,
    recoilKick: 1.4,
    recoilRecover: 10.5,
    adsRecoilScale: 0.45,
    adsFov: 44,              // 与 Nemesis 同款 2x HCOG Bruiser 二倍镜
    adsMove: 0.7,
    bulletSpeed: 775,        // Apex HAVOC: 30,500 HU/s (×0.0254)
    bulletGravity: 12.4,     // Apex 能量弹低重力 (scale 0.65)
    reloadTime: 2.1,
    reloadEmptyTime: 2.4,
    adsTime: 0.14,
    muzzleFlash: 0x66e8ff,
    tracerColor: 0x7ef0ff,
    audio: { punch: 215, crack: 3100, body: 0.36, tail: 0.28 },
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
