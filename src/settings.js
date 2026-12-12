/**
 * 设置：灵敏度 / ADS 倍率 / FOV / 音量 / 垂直反转 / 开镜模式 / 键位绑定
 *
 * 键位是「一个动作 × 两个槽位」：
 *   binds.jump = ['Space', 'Mouse1']   // 主键 + 副键，任一命中即触发
 * 槽位可以是键盘按键、鼠标键（Mouse0/1/2）或滚轮（WheelUp / WheelDown）。
 * 持久化在 localStorage，旧版本的字符串格式会自动迁移成数组。
 */
const KEY = 'neon.dive.settings.v4';

export const CROUCH_MODES = [
  { id: 'hold', label: '按住', desc: '按住蹲下/滑铲，松开站起（默认）' },
  { id: 'toggle', label: '切换', desc: '按一下蹲下/滑铲，再按一下站起' },
];

/** 可选地图列表（开始界面地图卡片与 URL 参数共用） */
export const MAPS = [
  { id: 'city', label: '无限城', tag: 'CITY', desc: '400m 环绕现代都市 · 空中连廊与双层磁悬浮' },
  { id: 'arena', label: '晴空竞技场', tag: 'SOLARIS · 8P', desc: '120m 明亮八人联机图 · 四色分区与立体环廊' },
  { id: 'harbor', label: '黄昏港湾', tag: 'PIER-09', desc: '180m 海岸黄昏码头 · 龙门吊狙击与集装箱迷宫', isNew: true },
];

/** 战术技能：钩锁 / 穿越门（默认 T） */
export const TACTICALS = [
  { id: 'grapple', label: '钩锁', desc: 'Pathfinder 钩锁：命中后拉向目标点' },
  { id: 'portal', label: '穿越门', desc: 'Alter 穿越门：放一对可穿越的传送门' },
];

export const BIND_DEFS = [
  { id: 'forward', label: '前进', def: 'KeyW', alt: 'WheelUp' },
  { id: 'back', label: '后退', def: 'KeyS' },
  { id: 'left', label: '左移', def: 'KeyA' },
  { id: 'right', label: '右移', def: 'KeyD' },
  { id: 'jump', label: '跳跃 / 二段跳', def: 'Space', alt: 'WheelDown' },
  { id: 'crouch', label: '滑铲 / 下蹲', def: 'KeyC' },
  { id: 'sprint', label: '冲刺', def: 'ShiftLeft' },
  { id: 'scopeZoom', label: '狙击镜倍率', def: 'ShiftLeft' },
  { id: 'reload', label: '换弹', def: 'KeyR' },
  { id: 'swap', label: '切换武器', def: 'KeyT' },
  { id: 'slot1', label: '主武器 1', def: 'Digit1' },
  { id: 'slot2', label: '主武器 2', def: 'Digit2' },
  { id: 'slot3', label: '近战武器', def: 'Digit3' },
  { id: 'quickMelee', label: '快速近战', def: 'KeyV' },
  { id: 'ads', label: '开镜', def: 'Mouse2' },
  { id: 'tactical', label: '战术技能', def: 'KeyQ' },
  { id: 'fireMode', label: '切换开火模式', def: 'KeyB' },
  { id: 'inspect', label: '检视武器', def: 'KeyF' },
];

export const ADS_MODES = [
  { id: 'toggle', label: '切换', desc: '按一下开镜，再按一下退出（默认，最稳）' },
  { id: 'hold', label: '按住', desc: '按住开镜，松开退出；长按+移动可能被浏览器手势插件拦截' },
];

/** 输入方式：键鼠 / 手柄（可随时切换，两套设置各自独立） */
export const INPUT_DEVICES = [
  { id: 'kbm', label: '键鼠', desc: '键盘 + 鼠标，使用鼠标灵敏度与键位绑定' },
  { id: 'pad', label: '手柄', desc: 'Xbox / DualSense 等标准手柄，使用手柄灵敏度与辅助瞄准' },
];

/**
 * 手柄响应曲线。
 * classic：Apex 传统曲线——摇杆行程做平方映射，小幅推杆更精细、推满才快转。
 * linear：线性——摇杆位移与转向角速度成正比，手感统一但小幅度更飘。
 */
export const PAD_CURVES = [
  { id: 'classic', label: '传统', desc: 'Apex 经典曲线：小幅推杆精细微调，推满才全速转向' },
  { id: 'linear', label: '线性', desc: '摇杆位移与转向速度成正比，一致但缺少微调余量' },
];

/**
 * 辅助瞄准系数：**固定值，不开放给玩家**。
 * 允许自定义会让手柄玩家靠调高系数获得不对称优势，破坏公平性。
 */
export const PAD_AIM_ASSIST = 0.3;

/** 手柄可绑定的动作 + 默认按钮索引（Gamepad API 标准映射） */
export const PAD_BIND_DEFS = [
  { id: 'fire', label: '射击', def: 7 },          // RT
  { id: 'ads', label: '开镜', def: 6 },           // LT
  { id: 'jump', label: '跳跃 / 二段跳', def: 0 }, // A
  { id: 'crouch', label: '滑铲 / 下蹲', def: 1 }, // B
  { id: 'reload', label: '换弹', def: 2 },        // X
  { id: 'swap', label: '切换武器', def: 3 },      // Y
  { id: 'tactical', label: '战术技能', def: 4 },  // LB
  { id: 'quickMelee', label: '快速近战', def: 5 },// RB
  { id: 'sprint', label: '冲刺', def: 10 },       // L3
  { id: 'inspect', label: '检视武器', def: 11 },  // R3
  { id: 'slot1', label: '主武器 1', def: 12 },    // 十字↑
  { id: 'slot2', label: '主武器 2', def: 15 },    // 十字→
  { id: 'slot3', label: '近战武器', def: 13 },    // 十字↓
  { id: 'scopeZoom', label: '狙击镜倍率', def: 14 }, // 十字←
];

/** Gamepad buttons 索引 → 显示名 */
const PAD_BTN_LABEL = {
  0: 'A', 1: 'B', 2: 'X', 3: 'Y',
  4: 'LB', 5: 'RB', 6: 'LT', 7: 'RT',
  8: 'BACK', 9: 'START', 10: 'L3', 11: 'R3',
  12: '十字↑', 13: '十字↓', 14: '十字←', 15: '十字→', 16: 'GUIDE',
};

export function padButtonLabel(idx) {
  const n = Number(idx);
  if (!Number.isInteger(n) || n < 0) return '＋';
  return PAD_BTN_LABEL[n] || `B${n}`;
}

/** 可携带的枪械（设置里最多选两把） */
export const FIREARMS = [
  { id: 'ar', label: 'R-99', desc: '全自动冲锋枪 · 30 发 · SMG' },
  { id: 'smg', label: 'NEMESIS', desc: '四连发能量步枪 · 32 发 · AR' },
  { id: 'shotgun', label: 'PEACEKEEPER', desc: '10 弹丸霰弹枪' },
  { id: 'sniper', label: 'KRABER', desc: '栓动狙击枪 · 4 发弹匣' },
  { id: 'laser', label: 'CHARGERIFLE', desc: '蓄力激光枪 · 8 发 · Sniper Ammo' },
  { id: 'prowler', label: 'PROWLER', desc: '五连发冲锋枪 · 35 发 · SMG' },
  { id: 'havoc', label: 'HAVOC', desc: '蓄力全自动步枪 · 32 发 · AR' },
];

/** 定制武器：可选瞄具（SMG：R-99/猎兽 支持机瞄/1×/2×；AR：复仇女神/哈沃克 支持 1×/2×/3×） */
export const WEAPON_OPTICS = {
  ar: ['iron', '1x', '2x'],
  prowler: ['iron', '1x', '2x'],
  smg: ['1x', '2x', '3x'],
  havoc: ['1x', '2x', '3x'],
};

export const DEFAULT_WEAPON_OPTIC = {
  ar: '1x',
  prowler: '1x',
  smg: '3x',
  havoc: '2x',
};

export const DEFAULT_WEAPON_CURSE = {
  ar: 'stock',
  smg: 'barrel',
  shotgun: 'none',
  sniper: 'stock',
  laser: 'stock',
  prowler: 'stock',
  havoc: 'barrel',
};

export const OPTIC_SPECS = {
  iron: { id: 'iron', label: '机瞄', desc: '原生机瞄导轨 · 1.12× 视野', adsFov: 78, adsZoom: 1.12, adsSensScale: 1.0 },
  '1x': { id: '1x', label: '1× 镜', desc: '单倍红点瞄具 · 1.25× 视野', adsFov: 70, adsZoom: 1.25, adsSensScale: 1.0 },
  '2x': { id: '2x', label: '2× 镜', desc: '二倍全息蓝 V · 2.0× 视野', adsFov: 44, adsZoom: 2.0, adsSensScale: 0.85 },
  '3x': { id: '3x', label: '3× 镜', desc: '三倍游侠瞄具 · 3.0× 视野', adsFov: 29, adsZoom: 3.0, adsSensScale: 0.68 },
};

/** 弹匣 / 枪托 的单枪弹容量增减幅度 */
export const CURSE_MAG_DELTA = {
  shotgun: 1,
  sniper: 1,
  laser: 2,
  smg: 4,
  ar: 5,
  prowler: 5,
  havoc: 5,
};

/** 诅咒配件（每把武器最多选 1 个，也支持不选 none） */
export const CURSED_ATTACHMENTS = [
  { id: 'none', label: '无配件', weapons: null, buff: '保持原厂属性', curse: '无负面效果' },
  { id: 'laser', label: '激光', weapons: ['ar', 'prowler'], buff: '换弹时间 ×0.7', curse: '开镜后座 ×1.5 · 增加开镜抖动' },
  { id: 'barrel', label: '枪管', weapons: ['smg', 'havoc'], buff: '爆头伤害 +2', curse: '腰射散布 ×1.3' },
  { id: 'mag', label: '弹匣', weapons: null, buff: '弹容量提升', curse: '换弹时间 ×1.2' },
  { id: 'stock', label: '枪托', weapons: null, buff: '持枪不减移速 · 开镜=原持枪移速', curse: '弹容量减少' },
];

export function cursedAttachmentsFor(weaponId) {
  return CURSED_ATTACHMENTS.filter((a) => !a.weapons || a.weapons.includes(weaponId));
}

export function defaultWeaponMods() {
  const out = {};
  for (const f of FIREARMS) {
    out[f.id] = {
      optic: DEFAULT_WEAPON_OPTIC[f.id] || null,
      curse: DEFAULT_WEAPON_CURSE[f.id] || 'none',
    };
  }
  return out;
}

export function normalizeWeaponMods(raw) {
  const out = defaultWeaponMods();
  if (!raw || typeof raw !== 'object') return out;
  for (const f of FIREARMS) {
    const entry = raw[f.id];
    if (!entry || typeof entry !== 'object') continue;
    const allowedOptics = WEAPON_OPTICS[f.id];
    if (allowedOptics) {
      out[f.id].optic = allowedOptics.includes(entry.optic) ? entry.optic : DEFAULT_WEAPON_OPTIC[f.id];
    } else {
      out[f.id].optic = null;
    }
    const allowedCurses = cursedAttachmentsFor(f.id).map((a) => a.id);
    out[f.id].curse = allowedCurses.includes(entry.curse) ? entry.curse : 'none';
  }
  return out;
}

/** 弹道模式：即时命中 / 视觉弹丸 / 完整弹丸 */
export const BALLISTICS_MODES = [
  { id: 'hitscan', label: '即时命中', desc: '原版 hitscan，零延迟' },
  { id: 'visual', label: '视觉弹丸', desc: '伤害即时，曳光以弹丸飞行' },
  { id: 'full', label: '完整弹丸', desc: '飞行/下坠后结算伤害' },
];

/** 窗口模式：普通窗口 / 无边框全屏 */
export const DISPLAY_MODES = [
  { id: 'windowed', label: '窗口', desc: '带标题栏的普通窗口，按下方分辨率调整大小' },
  { id: 'borderless', label: '无边框全屏', desc: '铺满当前显示器，无标题栏/边框' },
];

/** 可选分辨率预设（含常见 4:3 / 16:10 / 21:9；也可在设置里输入自定义宽高） */
export const RESOLUTIONS = [
  { id: '1280x720', w: 1280, h: 720, label: '1280 × 720 · 16:9' },
  { id: '1600x900', w: 1600, h: 900, label: '1600 × 900 · 16:9' },
  { id: '1920x1080', w: 1920, h: 1080, label: '1920 × 1080 · 16:9' },
  { id: '2560x1440', w: 2560, h: 1440, label: '2560 × 1440 · 16:9' },
  { id: '3840x2160', w: 3840, h: 2160, label: '3840 × 2160 · 16:9' },
  { id: '1680x1050', w: 1680, h: 1050, label: '1680 × 1050 · 16:10' },
  { id: '1920x1200', w: 1920, h: 1200, label: '1920 × 1200 · 16:10' },
  { id: '1024x768', w: 1024, h: 768, label: '1024 × 768 · 4:3' },
  { id: '1280x960', w: 1280, h: 960, label: '1280 × 960 · 4:3' },
  { id: '1440x1080', w: 1440, h: 1080, label: '1440 × 1080 · 4:3' },
  { id: '1600x1200', w: 1600, h: 1200, label: '1600 × 1200 · 4:3' },
  { id: '2560x1080', w: 2560, h: 1080, label: '2560 × 1080 · 21:9' },
  { id: '3440x1440', w: 3440, h: 1440, label: '3440 × 1440 · 21:9' },
];

/** 可选的近战传家宝：id 与 WeaponSystem 的模型 id 对应 */
export const HEIRLOOMS = [
  { id: 'hopscotch', weapon: 'knife', label: 'HOPSCOTCH', desc: '' },
  { id: 'rivnation', weapon: 'knife2', label: 'RIVNATION', desc: '' },
];

/** Rivnation 球棒涂装：用材质颜色乘算贴图，白色区域被染色，黑色底保持不变 */
export const BAT_COLORS = [
  { id: 'original', label: '原色', desc: '白黑原皮', hex: '#ffffff' },
  { id: 'crimson', label: '猩红', desc: '红黑涂装', hex: '#ff5a68' },
  { id: 'azure', label: '冰蓝', desc: '蓝黑涂装', hex: '#4fb6ff' },
  { id: 'toxic', label: '酸绿', desc: '绿黑涂装', hex: '#79ff8f' },
  { id: 'amber', label: '琥珀', desc: '金黑涂装', hex: '#ffc247' },
  { id: 'violet', label: '紫罗兰', desc: '紫黑涂装', hex: '#b879ff' },
];

/** Prowler 猎兽换色皮肤：原版 + 解包自带 rt01 / rt02 两套换色贴图 */
export const PROWLER_SKINS = [
  { id: 'original', label: '白日做梦', desc: '原版', hex: '#8b6647' },
  { id: 'rt01', label: '致命分神', desc: '换色 1', hex: '#8c8976' },
  { id: 'rt02', label: '液冷式', desc: '换色 2', hex: '#6d4c96' },
];

/** R-99 换色皮肤：刀刃(冰蓝光) / 革命者(淡黄光) / 神秘线圈(七彩随机流光) */
export const R99_SKINS = [
  { id: 'original', label: '刀刃', desc: '冰蓝流光', hex: '#58a8ff' },
  { id: 'rt01', label: '革命者', desc: '淡黄流光', hex: '#ffe67a' },
  { id: 'rt02', label: '神秘线圈', desc: '七彩流光', hex: 'linear-gradient(135deg,#ff4d6d,#ffd166,#06d6a0,#4cc9f0,#b5179e)' },
];

/** 和平捍卫者神话换色皮肤：原版 + rt01/rt02/rt03 */
export const PEACEKEEPER_SKINS = [
  { id: 'original', label: '原版', desc: '铁灰暗金', hex: '#6c6656' },
  { id: 'rt01', label: '换色 1', desc: '冷灰银白', hex: '#8b9099' },
  { id: 'rt02', label: '换色 2', desc: '暗紫金属', hex: '#6c5a8a' },
  { id: 'rt03', label: '换色 3', desc: '暗红青铜', hex: '#8a4c3e' },
];

export function parseResolution(value) {
  const m = /^(\d{3,4})x(\d{3,4})$/i.exec(String(value || '').trim());
  if (!m) return null;
  const w = Math.max(320, Math.min(7680, parseInt(m[1], 10) || 1600));
  const h = Math.max(240, Math.min(4320, parseInt(m[2], 10) || 900));
  return { id: `${w}x${h}`, w, h };
}

export function normalizeResolution(value) {
  const r = parseResolution(value);
  return r ? r.id : '1600x900';
}

function defaultBinds() {
  const b = {};
  for (const d of BIND_DEFS) b[d.id] = [d.def, d.alt ?? null];
  return b;
}

/** 手柄默认键位：动作 → buttons 索引 */
export function defaultPadBinds() {
  const o = {};
  for (const d of PAD_BIND_DEFS) o[d.id] = d.def;
  return o;
}

/**
 * 手柄键位归一化：非法索引回落默认，重复占用则解绑（-1）。
 * 按 PAD_BIND_DEFS 顺序处理，先出现的动作用默认值胜出，避免出现两个动作抢同一个键。
 */
export function normalizePadBinds(raw) {
  const out = {};
  const used = new Set();
  for (const d of PAD_BIND_DEFS) {
    let idx = raw && raw[d.id] !== undefined ? Math.round(Number(raw[d.id])) : d.def;
    if (!Number.isInteger(idx) || idx < 0 || idx > 20) idx = d.def;
    if (used.has(idx)) idx = -1;   // 冲突：解绑，玩家自己重新分配
    if (idx >= 0) used.add(idx);
    out[d.id] = idx;
  }
  return out;
}

const BASE_CROSSHAIR = {
  color: '#31ff9a',
  type: 'cross',
  len: 10, thick: 2, gap: 8, alpha: 100,
  outline: false, centerDot: false, hideSprint: false, style: 'static',
};

const CLAMP_NUM = (v, a, b, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : d;
};

function normalizeCrosshair(value, fallback = BASE_CROSSHAIR) {
  const out = { ...fallback };
  if (!value || typeof value !== 'object') return out;
  for (const k of ['color', 'type', 'style']) {
    if (typeof value[k] === 'string') out[k] = value[k];
  }
  out.len = CLAMP_NUM(value.len, 0, 24, out.len ?? 10);
  out.thick = CLAMP_NUM(value.thick, 1, 8, out.thick ?? 2);
  out.gap = CLAMP_NUM(value.gap, 0, 24, out.gap ?? 8);
  out.alpha = CLAMP_NUM(value.alpha, 10, 100, out.alpha ?? 100);
  for (const k of ['outline', 'centerDot', 'hideSprint']) {
    if (typeof value[k] === 'boolean') out[k] = value[k];
  }
  if (!['cross', 'dot', 'circle'].includes(out.type)) out.type = 'cross';
  if (out.style !== 'dynamic') out.style = 'static';
  if (!/^#[0-9a-f]{6}$/i.test(out.color || '')) out.color = '#31ff9a';
  return out;
}

export function normalizeCrosshairs(value, fallback) {
  const out = {};
  for (const f of FIREARMS) out[f.id] = normalizeCrosshair(value && value[f.id], fallback);
  return out;
}

/** 瞄具开镜准心：支持 机瞄 / 1× / 2× / 3× 各自独立定制样式与颜色 */
export const OPTIC_RETICLE_KEYS = ['iron', '1x', '2x', '3x'];
export const OPTIC_RETICLE_LABELS = { iron: '机瞄', '1x': '1× 镜', '2x': '2× 镜', '3x': '3× 镜' };
export const OPTIC_RETICLE_STYLES = [
  { id: 'dot', label: '圆点' },
  { id: 'chevron', label: '倒 V' },
  { id: 'cross', label: '精致十字' },
  { id: 'ring', label: '圆环点' },
  { id: 'none', label: '无准心' },
];
export const DEFAULT_OPTIC_RETICLES = {
  iron: { style: 'dot', color: '#8ff8ff', size: 1.0, thick: 1.0, showScale: false, scaleColor: '#4fe3ff', scaleSize: 1.0, scaleThick: 1.0 },
  '1x': { style: 'dot', color: '#ff3b52', size: 1.0, thick: 1.0, showScale: false, scaleColor: '#4fe3ff', scaleSize: 1.0, scaleThick: 1.0 },
  '2x': { style: 'chevron', color: '#4fd8ff', size: 1.0, thick: 1.0, showScale: false, scaleColor: '#4fe3ff', scaleSize: 1.0, scaleThick: 1.0 },
  '3x': { style: 'dot', color: '#ff4b66', size: 1.0, thick: 1.0, showScale: true, scaleColor: '#ff4d4d', scaleSize: 2.0, scaleThick: 1.5 },
};

const clampNum = (v, lo, hi, fb) => {
  if (v === null || v === undefined || v === '') return fb;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb;
};

export function normalizeOpticReticles(raw) {
  const out = {};
  for (const k of OPTIC_RETICLE_KEYS) {
    const def = DEFAULT_OPTIC_RETICLES[k];
    const src = raw && typeof raw === 'object' ? raw[k] : null;
    const rawStyle = src && src.style === 'ranger' ? 'chevron' : (src && src.style);
    const style = OPTIC_RETICLE_STYLES.some((s) => s.id === rawStyle) ? rawStyle : def.style;
    const color = src && /^#[0-9a-f]{6}$/i.test(src.color || '') ? src.color : def.color;
    const size = clampNum(src && src.size, 0.5, 2.0, def.size);
    const thick = clampNum(src && src.thick, 0.5, 2.5, def.thick);
    const showScale = k === '3x'
      ? (src && typeof src.showScale === 'boolean' ? src.showScale : def.showScale)
      : false;
    const scaleColor = src && /^#[0-9a-f]{6}$/i.test(src.scaleColor || '') ? src.scaleColor : def.scaleColor;
    const scaleSize = clampNum(src && src.scaleSize, 0.5, 2.0, def.scaleSize);
    const scaleThick = clampNum(src && src.scaleThick, 0.5, 2.5, def.scaleThick);
    out[k] = { style, color, size, thick, showScale, scaleColor, scaleSize, scaleThick };
  }
  return out;
}

/** 统一渲染瞄具开镜准心 SVG（中心准心样式/大小/粗细/颜色 与 3× 游侠刻度开关/大小/粗细/颜色 完全独立） */
export function renderOpticReticleSvg(cfg, size = 44) {
  const style = (cfg && cfg.style === 'ranger') ? 'chevron' : ((cfg && cfg.style) || 'dot');
  const c = (cfg && /^#[0-9a-f]{6}$/i.test(cfg.color || '')) ? cfg.color : '#ff3b52';
  const rSz = clampNum(cfg && cfg.size, 0.5, 2.0, 1.0);
  const rTh = clampNum(cfg && cfg.thick, 0.5, 2.5, 1.0);
  const showScale = !!(cfg && (cfg.showScale || cfg.style === 'ranger'));
  const scCol = (cfg && /^#[0-9a-f]{6}$/i.test(cfg.scaleColor || '')) ? cfg.scaleColor : '#4fe3ff';
  const scSz = clampNum(cfg && cfg.scaleSize, 0.5, 2.0, 1.0);
  const scTh = clampNum(cfg && cfg.scaleThick, 0.5, 2.5, 1.0);
  const glowC = `filter:drop-shadow(0 0 4px ${c})`;
  const glowS = `filter:drop-shadow(0 0 4px ${scCol})`;
  let body = '';
  if (showScale) {
    // 3× 游侠独立刻度（水平细风偏线 + 中点短刻度 + 下方细竖线及三道渐短 BDC 测距刻度）
    const sw = (1.2 * scTh).toFixed(2);
    body += `<g transform="translate(22 22) scale(${scSz}) translate(-22 -22)">`
      + `<path d="M6.5 22 H14.5 M29.5 22 H37.5 M10.5 21 V23 M33.5 21 V23 M22 28 V41 M19.2 31.5 H24.8 M20 36 H24 M20.7 40 H23.3" fill="none" stroke="${scCol}" stroke-width="${sw}" vector-effect="non-scaling-stroke" stroke-linecap="round" opacity="0.88" style="${glowS}"/>`
      + `</g>`;
  }
  if (style !== 'none') {
    let ret = '';
    if (style === 'dot') {
      const r = (2.4 * rSz * (0.65 + 0.35 * rTh)).toFixed(2);
      ret = `<circle cx="22" cy="22" r="${r}" fill="${c}" style="${glowC}"/>`;
    } else if (style === 'chevron') {
      const sw = (2.0 * rTh).toFixed(2);
      ret = `<g transform="translate(22 22) scale(${rSz}) translate(-22 -22)">`
        + `<path d="M16.5 27.5 L22 22 L27.5 27.5" fill="none" stroke="${c}" stroke-width="${sw}" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round" style="${glowC}"/>`
        + `</g>`;
    } else if (style === 'cross') {
      const sw = (1.8 * rTh).toFixed(2);
      const dr = (1.5 * Math.sqrt(rTh)).toFixed(2);
      ret = `<g transform="translate(22 22) scale(${rSz}) translate(-22 -22)">`
        + `<path d="M22 10 V17 M22 27 V34 M10 22 H17 M27 22 H34" fill="none" stroke="${c}" stroke-width="${sw}" vector-effect="non-scaling-stroke" stroke-linecap="round" style="${glowC}"/>`
        + `</g><circle cx="22" cy="22" r="${dr}" fill="${c}" style="${glowC}"/>`;
    } else if (style === 'ring') {
      const sw = (1.7 * rTh).toFixed(2);
      const dr = (1.8 * Math.sqrt(rTh)).toFixed(2);
      ret = `<g transform="translate(22 22) scale(${rSz}) translate(-22 -22)">`
        + `<circle cx="22" cy="22" r="8" fill="none" stroke="${c}" stroke-width="${sw}" vector-effect="non-scaling-stroke" style="${glowC}"/>`
        + `</g><circle cx="22" cy="22" r="${dr}" fill="${c}" style="${glowC}"/>`;
    }
    body += ret;
  }
  return `<svg viewBox="0 0 44 44" width="${size}" height="${size}" style="display:block;overflow:visible" aria-hidden="true">${body}</svg>`;
}

export const DEFAULT_SETTINGS = {
  map: 'arena',        // 'city' | 'arena' | 'harbor'
  inputDevice: 'kbm',  // 'kbm' | 'pad'
  sensitivity: 0.492,
  sens180: 2902,       // 转 180° 所需鼠标像素；>0 时优先于 sensitivity
  dpi: 1600,           // 鼠标 DPI（设置里用 cm 显示 180° 距离）
  adsSensScale: 0.62,
  // ---- 手柄 ----
  padSens: 3.0,        // 基础灵敏度（满摇杆时每秒转过 120×该值 度）
  padAdsSens: 2.0,     // 开镜灵敏度（同上，通常低于基础值）
  padCurve: 'classic', // 'classic' | 'linear'
  padDeadzone: 0.15,   // 右摇杆死区
  padBinds: defaultPadBinds(),  // 手柄键位：动作 → buttons 索引
  fov: 115,
  volume: 0.85,
  ambientVolume: 1,
  ballistics: 'full',
  tactical: 'grapple',
  enemyFireRate: 1.0,
  enemySpeed: 1.0,
  enemyCount: 7,
  enemyHp: 100,
  enemyShield: 100,
  crosshair: { ...BASE_CROSSHAIR },
  crosshairs: Object.fromEntries(FIREARMS.map((f) => [f.id, { ...BASE_CROSSHAIR }])),
  opticReticles: normalizeOpticReticles(null),
  invertY: false,
  adsMode: 'hold',
  crouchMode: 'hold',
  alwaysSprint: true,
  displayMode: 'borderless',
  resolution: '1600x900',
  heirloom: 'hopscotch',
  batColor: 'original',
  prowlerSkin: 'original',
  r99Skin: 'original',
  peacekeeperSkin: 'original',
  segmentedReload: true,
  // 默认配枪：R-99（id 'ar'）+ 复仇女神（id 'smg'）
  // 注意 id 和显示名不是一回事：'ar' 的名字是 "R-99 // CUTTING EDGE"，
  // 'smg' 的名字才是 NEMESIS。历史上按初版武器表定的 id，别被字面误导。
  loadout: ['ar', 'smg'],
  /** 存档迁移版本：改动默认值时 +1，低于它的老存档会被升级一次（见 loadSettings） */
  settingsRev: 2,
  weaponMods: defaultWeaponMods(),
  binds: defaultBinds(),
};

function clone(o) {
  return JSON.parse(JSON.stringify(o));
}

/** 把一个动作的绑定规整成长度 2 的字符串数组（空槽为 null） */
function normalizeSlots(value, def) {
  let arr;
  if (Array.isArray(value)) arr = value.slice(0, 2);
  else if (typeof value === 'string' && value) arr = [value, null];
  else arr = [def || null, null];
  const out = arr.map((v) => (typeof v === 'string' && v ? v : null));
  while (out.length < 2) out.push(null);
  return out;
}

/** 携带枪械：去重、只保留合法枪械、最多两把；空则回落到默认两把 */
export function normalizeLoadout(value) {
  const ids = Array.isArray(value) ? value : [];
  const out = [];
  for (const id of ids) {
    if (FIREARMS.some((f) => f.id === id) && !out.includes(id)) out.push(id);
    if (out.length >= 2) break;
  }
  return out.length ? out : ['ar', 'smg'];
}

export function normalizeBinds(raw) {
  const out = {};
  for (const d of BIND_DEFS) out[d.id] = normalizeSlots(raw ? raw[d.id] : null, d.def);
  return out;
}

function merge(base, patch) {
  const out = clone(base);
  if (!patch || typeof patch !== 'object') return out;
  for (const k of Object.keys(base)) {
    if (k === 'binds') {
      out.binds = normalizeBinds(patch.binds);
    } else if (typeof patch[k] === typeof base[k]) {
      out[k] = patch[k];
    }
  }
  if (!MAPS.some((m) => m.id === out.map)) out.map = 'city';
  if (!ADS_MODES.some((m) => m.id === out.adsMode)) out.adsMode = 'toggle';
  if (!INPUT_DEVICES.some((m) => m.id === out.inputDevice)) out.inputDevice = 'kbm';
  if (!PAD_CURVES.some((m) => m.id === out.padCurve)) out.padCurve = 'classic';
  out.padSens = CLAMP_NUM(out.padSens, 0.5, 10, 3);
  out.padAdsSens = CLAMP_NUM(out.padAdsSens, 0.2, 10, 2);
  out.padDeadzone = CLAMP_NUM(out.padDeadzone, 0, 0.5, 0.15);
  out.padBinds = normalizePadBinds(out.padBinds);
  if (!BALLISTICS_MODES.some((m) => m.id === out.ballistics)) out.ballistics = 'visual';
  if (!TACTICALS.some((m) => m.id === out.tactical)) out.tactical = 'grapple';
  if (!CROUCH_MODES.some((m) => m.id === out.crouchMode)) out.crouchMode = 'hold';
  if (!DISPLAY_MODES.some((m) => m.id === out.displayMode)) out.displayMode = 'windowed';
  out.resolution = normalizeResolution(out.resolution);
  if (!HEIRLOOMS.some((m) => m.id === out.heirloom)) out.heirloom = 'hopscotch';
  if (!BAT_COLORS.some((m) => m.id === out.batColor)) out.batColor = 'original';
  if (!PROWLER_SKINS.some((m) => m.id === out.prowlerSkin)) out.prowlerSkin = 'original';
  if (!R99_SKINS.some((m) => m.id === out.r99Skin)) out.r99Skin = 'original';
  if (!PEACEKEEPER_SKINS.some((m) => m.id === out.peacekeeperSkin)) out.peacekeeperSkin = 'original';
  out.loadout = normalizeLoadout(out.loadout);
  out.weaponMods = normalizeWeaponMods(out.weaponMods);
  out.crosshair = normalizeCrosshair(out.crosshair, BASE_CROSSHAIR);
  out.crosshairs = normalizeCrosshairs(out.crosshairs, out.crosshair);
  out.opticReticles = normalizeOpticReticles(out.opticReticles);
  out.alwaysSprint = !!out.alwaysSprint;
  out.segmentedReload = !!out.segmentedReload;
  out.enemyCount = Math.max(1, Math.min(16, Math.round(Number(out.enemyCount) || 7)));
  out.enemyHp = Math.max(10, Math.min(1000, Math.round(Number(out.enemyHp) || 100)));
  out.enemyShield = Math.max(0, Math.min(1000, Math.round(Number.isFinite(Number(out.enemyShield)) ? Number(out.enemyShield) : 100)));
  out.dpi = Math.max(100, Math.min(32000, Math.round(Number(out.dpi) || 1600)));
  return out;
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      // 迁移旧版本（v2 字符串键位 / v3 单槽数组），并统一把开镜默认改成"切换"
      for (const oldKey of ['neon.dive.settings.v3', 'neon.dive.settings.v2']) {
        const legacy = localStorage.getItem(oldKey);
        if (!legacy) continue;
        const old = JSON.parse(legacy);
        const merged = merge(DEFAULT_SETTINGS, { ...old, binds: old.binds });
        if (old.adsMode !== 'toggle') merged.adsMode = 'toggle';
        saveSettings(merged);
        return merged;
      }
      return clone(DEFAULT_SETTINGS);
    }
    const saved = JSON.parse(raw);
    const loaded = merge(DEFAULT_SETTINGS, saved);
    // 补齐新增的绑定（旧存档里没有 slot1/2/3、inspect 时回落到默认）
    for (const a of BIND_DEFS) {
      const cur = loaded.binds[a.id];
      if (!Array.isArray(cur) || !cur.length || !cur[0]) {
        loaded.binds[a.id] = [a.def, cur && cur[1] ? cur[1] : null];
      }
    }
    // ---- 存档迁移 ----
    // rev 2：默认配枪从「R-99 + 哈沃克」改为「R-99 + 复仇女神」。
    // 只在老存档仍是旧默认值时升级，玩家自己改过的配置不动。
    // 判定依据是值本身，不是时间——所以「主动选了 ar+havoc」的玩家也会被换成新默认，
    // 这是刻意的：默认值变了就该以新默认为准，玩家想要哈沃克在设置里再选一次即可。
    // 判断依据必须是**原始存档**的 settingsRev，不能用 loaded。
    // DEFAULT_SETTINGS 里已经有 settingsRev: 2，merge 会把它填进去，
    // 于是 loaded.settingsRev 恒 >= 2，迁移永远不触发（踩着这个坑了）。
    if (!(Number(saved.settingsRev) >= 2)) {
      const cur = Array.isArray(loaded.loadout) ? loaded.loadout.join(',') : '';
      if (cur === 'ar,havoc' || !cur) loaded.loadout = ['ar', 'smg'];
      loaded.settingsRev = 2;
    }
    return loaded;
  } catch {
    return clone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 隐私模式下静默失败 */
  }
}

export function resetSettings() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  return clone(DEFAULT_SETTINGS);
}

/** 该动作是否绑定了这个 code */
export function bindHas(binds, action, code) {
  const arr = binds && binds[action];
  return Array.isArray(arr) ? arr.includes(code) : false;
}

/** 找出这个 code 绑定的所有动作 */
export function actionsForCode(binds, code) {
  const out = [];
  for (const id of Object.keys(binds || {})) {
    if (Array.isArray(binds[id]) && binds[id].includes(code)) out.push(id);
  }
  return out;
}

const CODE_LABEL = {
  Space: 'SPACE', ShiftLeft: 'L-SHIFT', ShiftRight: 'R-SHIFT',
  ControlLeft: 'L-CTRL', ControlRight: 'R-CTRL', AltLeft: 'L-ALT', AltRight: 'R-ALT',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Escape: 'ESC', Tab: 'TAB', CapsLock: 'CAPS', Backquote: '`',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
  Mouse0: '鼠标左键', Mouse1: '鼠标中键', Mouse2: '鼠标右键',
  WheelUp: '滚轮 ↑', WheelDown: '滚轮 ↓',
};

export function codeLabel(code) {
  if (!code) return '＋';
  if (CODE_LABEL[code]) return CODE_LABEL[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad/.test(code)) return 'NUM ' + code.slice(6);
  if (/^F\d{1,2}$/.test(code)) return code;
  return code;
}
