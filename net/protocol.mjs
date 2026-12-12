// 服务端与客户端共享的协议常量（纯常量，无 Node API，浏览器可直接 import）
export const PROTOCOL_VERSION = 1;

export const TICK_HZ = 30;                 // 服务端快照频率
export const TICK_MS = 1000 / TICK_HZ;
export const CLIENT_STATE_HZ = 30;         // 客户端上报频率
export const SNAPSHOT_BUFFER = 3;          // 远程玩家插值保留的快照数
export const INTERP_DELAY_MS = 80;        // 渲染延迟（抗抖动）
export const RESPAWN_MS = 3000;
// 脱战回血：停火 5s 后每秒回 25 护甲 / 12 生命（Apex 手感）
export const REGEN_DELAY_MS = 5000;
export const REGEN_SHIELD_PER_SEC = 25;
export const REGEN_HP_PER_SEC = 12;

export const MAX_PLAYERS = 12;
export const MAX_HP = 100;
export const MAX_SHIELD = 100;

// 反作弊/防手滑的粗校验（局域网内以稳为主，不做严格预测）
export const MAX_HIT_RANGE = 320;
export const MAX_HITS_PER_SEC = 40;
export const MAX_DAMAGE_PER_HIT = 200;
export const MAX_SPEED_SANITY = 120;       // m/s，超过这个的位移直接夹住

// 完整弹丸：客户端只报「从哪、朝哪开了一发」，落点与伤害由服务端模拟
export const MAX_SHOTS_PER_SEC = 90;       // 霰弹枪一次 9 颗，留余量
export const MAX_DMG_PER_SEC = 700;        // 单人对单体每秒伤害上限
export const BALLISTIC_STEP = 1 / 240;     // 弹丸积分步长（秒）

// 武器弹道参数（与 src/config.js 的 WEAPONS 保持一致）
export const BALLISTICS = {
  ar: { speed: 400, gravity: 7.0, body: 13, head: 16, leg: 11, range: 220 },
  smg: { speed: 600, gravity: 4.0, body: 18, head: 22, leg: 15, range: 220 },
  shotgun: { speed: 350, gravity: 9.0, body: 12, head: 15, leg: 10, range: 120 },
  sniper: { speed: 500, gravity: 5.0, body: 150, head: 200, leg: 110, range: 320 },
  prowler: { speed: 420, gravity: 7.0, body: 18, head: 22, leg: 15, range: 180 },
  havoc: { speed: 650, gravity: 3.5, body: 20, head: 26, leg: 16, range: 240 },
  // 近战/激光：瞬时命中，服务端只做距离与预算校验（不参与弹道积分）
  knife: { speed: Infinity, gravity: 0, body: 50, head: 50, leg: 50, range: 3.2, melee: true },
  laser: { speed: Infinity, gravity: 0, body: 22, head: 30, leg: 18, range: 160, melee: true },
};

/** 客户端 → 服务端 */
export const C2S = {
  JOIN: 'join',
  // ---- 房间（统一入口：进联机先拿列表，再创建或加入） ----
  LIST_ROOMS: 'listRooms',
  CREATE_ROOM: 'createRoom',
  JOIN_ROOM: 'joinRoom',
  STATE: 'state',
  HIT: 'hit',            // 近战/激光（瞬时命中，本地判定 + 服务端校验）
  FIRE: 'fire',          // 枪械：只报出膛，落点由服务端完整弹丸模拟
  WORLD: 'world',        // 首次进入上报地图碰撞盒，供服务端做弹道与射线
  SUICIDE: 'suicide',
  RESPAWN_REQ: 'respawn',   // 玩家在死亡界面点「恢复」后主动请求复活
  PING: 'ping',
  CHAT: 'chat',
  READY: 'ready',
  // 抓人钩：只发「开始抓 / 松手」，被抓住的一方自己移动并照常上报位置，
  // 这样服务端不需要模拟别人的位移，位置权威仍然在本人手里。
  GRAB: 'grab',
};

/** 服务端 → 客户端 */
export const S2C = {
  WELCOME: 'welcome',
  ROOM_LIST: 'roomList',
  PEER_JOIN: 'peerJoin',
  PEER_LEAVE: 'peerLeave',
  SNAPSHOT: 'snap',
  DAMAGED: 'damaged',
  KILL: 'kill',
  SHOT: 'shot',          // 别人的开火（画曳光 + 听声辩位）
  HEAL: 'heal',          // 脱战回血（服务端权威）
  RESPAWN: 'respawn',
  DEAD: 'dead',
  RECAP: 'recap',
  PONG: 'pong',
  CHAT: 'chat',
  ERROR: 'error',
  GRABBED: 'grabbed',    // { by, phase:'start'|'end' }
  GRAB_MOVE: 'grabMove', // { from, to, dist } 抓取方每帧广播目标位置
};

export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** 校验并收敛一个位置向量；非法返回 null */
export function sanitizePos(p) {
  if (!Array.isArray(p) || p.length !== 3) return null;
  for (const v of p) if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return [clamp(p[0], -2000, 2000), clamp(p[1], -200, 500), clamp(p[2], -2000, 2000)];
}

/** 名字清洗：去控制字符，限长 */
export function sanitizeName(n) {
  const s = String(n ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16);
  return s || '玩家';
}
