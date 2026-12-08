// NEON//DIVE — 局域网联机服务端
// 静态站点 + WebSocket 房间。零第三方依赖。
//
// 权威模型（局域网取向，稳字优先）：
//   * 移动：客户端权威。各客户端用原有 player.js 物理自己跑，20Hz 上报位置，服务端只转发。
//   * 血量/击倒/记分：服务端权威。客户端上报命中，服务端做范围/频率校验后结算。
//   * 出生点：服务端分配，只下发索引，客户端用自己的 world.spawnPoints[index]。
import http from 'node:http';
import os from 'node:os';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptUpgrade } from './net/ws-server.mjs';
import {
  C2S, S2C, PROTOCOL_VERSION, TICK_MS, RESPAWN_MS, MAX_PLAYERS,
  MAX_HP, MAX_SHIELD, MAX_HIT_RANGE, MAX_HITS_PER_SEC, MAX_DAMAGE_PER_HIT,
  BALLISTICS, BALLISTIC_STEP, MAX_SHOTS_PER_SEC, MAX_DMG_PER_SEC,
  REGEN_DELAY_MS, REGEN_SHIELD_PER_SEC, REGEN_HP_PER_SEC,
  clamp, sanitizePos, sanitizeName,
} from './net/protocol.mjs';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
// 构建指纹：改代码就改这里，线上 /version 能直接看出是不是最新包
const BUILD = '2026-11-29T17:05+08 tick30';
const argvPort = (() => {
  const i = process.argv.indexOf('--port');
  if (i >= 0 && process.argv[i + 1]) return Number(process.argv[i + 1]);
  return NaN;
})();
const PORT = Number(process.env.PORT || argvPort || 5180);
const HOST = process.env.HOST || '0.0.0.0';
const SPAWN_COUNT = 40;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ---------------------------------------------------------------- HTTP
// 访问口令：设置 MP_PASSWORD 后，页面与 WS 都必须带同一个 key。
// 公网部署强烈建议设置，否则任何扫到端口的人都能进来。
const PASS = String(process.env.MP_PASSWORD || '');

// 文本类资源用 gzip 传输（three.module.js 1.3MB → ~300KB），按 路径+mtime 缓存压缩结果
const COMPRESSIBLE = /^(text\/|application\/(json|javascript)|image\/svg)/;
const gzCache = new Map();
const GZ_MAX_BYTES = 4 * 1024 * 1024;

function gzFor(filePath, st, type) {
  if (!COMPRESSIBLE.test(type) || st.size > GZ_MAX_BYTES) return null;
  // 实测：部分 Chromium 内核对本服务的 gzip 响应会判定 script 加载失败
  // （控制台是「资源加载失败」，但 curl 拉下来的字节完全正确）。
  // JS 不压缩换取「一定加载成功」，three.module.js 由下面的 br/gzip 之外的方式处理。
  if (/\.(js|mjs)$/i.test(filePath)) return null;
  const key = `${filePath}:${st.mtimeMs}`;
  const hit = gzCache.get(key);
  if (hit) return hit;
  let buf;
  try { buf = gzipSync(readFileSync(filePath), { level: 6 }); } catch { return null; }
  if (gzCache.size > 512) gzCache.clear();     // 简单封顶，避免无限增长
  gzCache.set(key, buf);
  return buf;
}

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const query = new URLSearchParams((req.url || '').split('?')[1] || '');

  if (urlPath === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, players: players.size, uptime: Math.round(process.uptime()) }));
    return;
  }

  // 构建指纹：一眼确认线上跑的是哪一版（旧包没有这个路由，访问会是 404）
  if (urlPath === '/version') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({
      build: BUILD,
      features: [
        'server-ballistics', 'kill-feedback', 'shield-break', 'fast-reload-ring',
        'damage-numbers', 'kill-skulls', 'positional-audio', 'hpbar-on-hit',
        'loadout-lock', 'no-ballistics-option', 'arena-map', 'regen', 'respawn-50m', 'weapon-icons',
      ],
      node: process.version,
      uptime: Math.round(process.uptime()),
      players: players.size,
    }, null, 2));
    return;
  }

  // 口令校验：地址带 ?k= 通过后写 Cookie，页面内的静态资源（vendor/ assets/）随后靠 Cookie 放行
  if (PASS) {
    const cookieOk = /(?:^|;\s*)mpk=([^;]+)/.exec(String(req.headers.cookie || ''));
    const hasKey = query.get('k') === PASS;
    const cookieValid = !!(cookieOk && decodeURIComponent(cookieOk[1]) === PASS);
    // 只拦入口页。静态资源（src/ mp/ net/ vendor/ assets/）一律放行：
    //   1) 它们不含任何秘密，真正的门是 WebSocket 首帧的 key 校验；
    //   2) 靠 Cookie 放行在部分浏览器/无痕模式下存在竞态（Set-Cookie 还没落地，
    //      ES module 的 import 已经发出去了），会让整个游戏因为一个 403 而启动失败。
    const isEntry = (urlPath === '/' || urlPath === '/index.html');
    // 只有「联机入口」（带 ?mp）才要口令；不带 ?mp 的是离线单机版，公开即可。
    const wantsMp = query.has('mp');
    if (isEntry && wantsMp && !hasKey && !cookieValid) {
      res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<meta charset="utf-8"><body style="background:#070c14;color:#cfe8f6;font:14px/1.7 system-ui;padding:60px 40px">'
        + '<h2 style="color:#ff5a72">需要访问口令</h2>'
        + '<p>请在地址后面加上 <code style="color:#21e6ff">?mp&amp;k=口令</code> 再打开。</p></body>');
      return;
    }
    if (hasKey) {
      res.setHeader('set-cookie', `mpk=${encodeURIComponent(PASS)}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax`);
    }
  }

  if (urlPath === '/') urlPath = '/index.html';
  const filePath = join(ROOT, normalize(urlPath).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(ROOT)) { res.writeHead(403).end('forbidden'); return; }

  let st;
  try { st = statSync(filePath); } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found: ' + urlPath);
    return;
  }
  if (st.isDirectory()) {
    res.writeHead(302, { location: urlPath.replace(/\/?$/, '/') + 'index.html' }).end();
    return;
  }

  const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
  // 素材和依赖包内容固定 → 长缓存；HTML 与入口脚本不缓存，保证改动能立刻生效
  const immutable = /^\/(assets|vendor)\//.test(urlPath);
  const headers = {
    'content-type': type,
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-store, must-revalidate',
    'x-content-type-options': 'nosniff',
  };

  const acceptGz = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  const gz = acceptGz ? gzFor(filePath, st, type) : null;
  if (gz) {
    headers['content-encoding'] = 'gzip';
    headers['vary'] = 'accept-encoding';
    headers['content-length'] = gz.length;
    res.writeHead(200, headers);
    res.end(gz);
    return;
  }

  headers['content-length'] = st.size;
  res.writeHead(200, headers);
  createReadStream(filePath).pipe(res);
});

// ---------------------------------------------------------------- 房间状态
let nextId = 1;
/** @type {Map<number, any>} */
const players = new Map();

const now = () => Date.now();

function makePlayer(conn, name) {
  const id = nextId++;
  const p = {
    id,
    name: sanitizeName(name),
    conn,
    p: [0, 3, 0],
    prevP: [0, 3, 0],
    yaw: 0,
    /** 正在抓我的玩家 id（0 = 没被任何人抓） */
    grabbedBy: 0,
    pitch: 0,
    st: 'ground',      // ground/air/slide/wall
    wpn: 'ar',
    hp: MAX_HP,
    shield: MAX_SHIELD,
    alive: true,
    kills: 0,
    deaths: 0,
    ping: 0,
    spawnIdx: 0,
    respawnAt: 0,
    hitBudget: MAX_HITS_PER_SEC,
    hitBudgetAt: now(),
    dmgLog: [],                  // 交战记录：进出伤害都记，用于死亡回顾面板
    lastStateAt: now(),          // 必须初始化：否则 t - 0 立刻超过阈值，刚连上就被踢
    joinedAt: now(),
  };
  players.set(id, p);
  return p;
}

/** 对外精简视图（不含 conn） */
function publicView(p) {
  return {
    id: p.id, name: p.name, p: p.p, yaw: p.yaw, pitch: p.pitch,
    st: p.st, wpn: p.wpn, hp: p.hp, shield: p.shield,
    alive: p.alive, kills: p.kills, deaths: p.deaths, ping: p.ping,
  };
}

function broadcast(obj, exceptId = 0) {
  // 序列化和组帧各做一次，所有连接写同一个 Buffer
  const frame = encodeText(JSON.stringify(obj));
  for (const p of players.values()) {
    if (p.id === exceptId) continue;
    if (p.conn.closed) continue;
    try { p.conn.socket.write(frame); } catch { p.conn.close(); }
  }
}

/** 选一个离所有人最远的出生点 */
function pickSpawn() {
  const pts = [];
  for (let i = 0; i < SPAWN_COUNT; i++) pts.push(i);
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < SPAWN_COUNT; i++) {
    // 用一个虚拟坐标估算：索引映射到圆周，粗略分散即可（真正的坐标在客户端）
    let score = Infinity;
    for (const p of players.values()) {
      if (!p.alive) continue;
      const d = Math.abs(p.spawnIdx - i);
      if (d < score) score = d;
    }
    if (score === Infinity) score = Math.random() * 10;
    if (score > bestScore) { bestScore = score; best = i; }
  }
  return best;
}

function respawnPlayer(p, announce = true) {
  p.hp = MAX_HP;
  p.shield = MAX_SHIELD;
  p.alive = true;
  p.respawnAt = 0;
  p.awaitingRespawn = false;
  p.deadSince = 0;
  p.dmgLog.length = 0;          // 交火记录按每条命清空
  p.spawnIdx = pickSpawn();
  // 出生位置由客户端按索引决定；服务端先给个占位，客户端会立刻上报真实位置
  p.p = [0, 3, 0];
  p.prevP = [0, 3, 0];
  if (announce) {
    p.conn.send({ t: S2C.RESPAWN, spawnIdx: p.spawnIdx, hp: p.hp, shield: p.shield });
  }
}

/**
 * 死亡回顾（伤害明细）：按时间顺序列出本回合的出入伤害，
 * 大字给「被击杀者打掉的总伤害 / 命中次数」，与 Apex 的死亡记录一致。
 */
function buildRecap(victim, killer, weapon) {
  const killerName = killer ? killer.name : '环境';

  let totalDmg = 0;
  let totalHits = 0;
  for (const e of victim.dmgLog) {
    if (e.dir !== 'in') continue;
    if (killer && e.fromId !== killer.id) continue;
    totalDmg += e.dmg;
    totalHits++;
  }

  const agg = new Map();
  for (const e of victim.dmgLog) {
    if (e.dir !== 'in') continue;
    const cur = agg.get(e.name) || { name: e.name, dmg: 0, hits: 0, wpn: e.wpn };
    cur.dmg += e.dmg;
    cur.hits += 1;
    cur.wpn = e.wpn;
    agg.set(e.name, cur);
  }

  return {
    t: S2C.RECAP,
    victimName: victim.name,
    killer: killerName,
    weapon: weapon || '',
    totalDmg,
    totalHits,
    entries: victim.dmgLog.slice(-24).map((e) => ({
      dir: e.dir, name: e.name, wpn: e.wpn, dmg: e.dmg, head: !!e.head,
    })),
    byAttacker: [...agg.values()].sort((a, b) => b.dmg - a.dmg),
  };
}

function killPlayer(victim, killerId, weapon) {
  victim.alive = false;
  victim.hp = 0;
  victim.deaths++;
  // 不自动复活：等玩家在死亡界面点「恢复」发来 C2S.RESPAWN_REQ
  victim.respawnAt = 0;
  victim.awaitingRespawn = true;
  victim.deadSince = now();
  const killer = killerId ? players.get(killerId) : null;
  if (killer && killer.id !== victim.id) killer.kills++;

  broadcast({
    t: S2C.KILL,
    killer: killer ? killer.id : 0,
    killerName: killer ? killer.name : '环境',
    victim: victim.id,
    victimName: victim.name,
    weapon: weapon || '',
    head: !!victim.lastHitHead,     // 击杀反馈用：爆头击杀要单独提示
  });
  victim.conn.send({ t: S2C.DEAD, respawnInMs: RESPAWN_MS });
  victim.conn.send(buildRecap(victim, killer, weapon));
}

// ---------------------------------------------------------------- 弹道（服务端权威）
// 客户端只上报「从哪、朝哪开了一发」，这里用与客户端一致的弹速/重力积分出落点，
// 再判定命中谁、打中哪个部位。客户端本地的命中表现只用于即时反馈。
const worlds = new Map();      // mapId -> Float32Array 盒表
let activeWorld = null;        // 房间当前使用的地图碰撞（首个上传者定义）

function ingestWorld(mapId, list) {
  if (!Array.isArray(list) || !list.length) return false;
  const arr = new Float32Array(list.length * 6);
  let n = 0;
  for (const b of list) {
    if (!Array.isArray(b) || b.length !== 6) continue;
    for (let i = 0; i < 6; i++) arr[n * 6 + i] = b[i];
    n++;
  }
  if (!n) return false;
  const boxes = arr.subarray(0, n * 6);
  worlds.set(String(mapId || 'default'), boxes);
  if (!activeWorld) activeWorld = boxes;
  return true;
}

/** 射线 vs AABB 集合，返回 {t, i} 最近命中 */
function rayBoxes(boxes, ox, oy, oz, dx, dy, dz, maxT) {
  let best = maxT;
  let hitI = -1;
  for (let i = 0; i < boxes.length; i += 6) {
    const minx = boxes[i], miny = boxes[i + 1], minz = boxes[i + 2];
    const maxx = boxes[i + 3], maxy = boxes[i + 4], maxz = boxes[i + 5];
    let t0 = 0;
    let t1 = best;
    let ok = true;

    if (Math.abs(dx) < 1e-9) { if (ox < minx || ox > maxx) ok = false; }
    else {
      const inv = 1 / dx;
      let a = (minx - ox) * inv;
      let b = (maxx - ox) * inv;
      if (a > b) { const tmp = a; a = b; b = tmp; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) ok = false;
    }
    if (ok) {
      if (Math.abs(dy) < 1e-9) { if (oy < miny || oy > maxy) ok = false; }
      else {
        const inv = 1 / dy;
        let a = (miny - oy) * inv;
        let b = (maxy - oy) * inv;
        if (a > b) { const tmp = a; a = b; b = tmp; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
        if (t0 > t1) ok = false;
      }
    }
    if (ok) {
      if (Math.abs(dz) < 1e-9) { if (oz < minz || oz > maxz) ok = false; }
      else {
        const inv = 1 / dz;
        let a = (minz - oz) * inv;
        let b = (maxz - oz) * inv;
        if (a > b) { const tmp = a; a = b; b = tmp; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
        if (t0 > t1) ok = false;
      }
    }
    if (ok && t0 >= 0 && t0 < best) { best = t0; hitI = i; }
  }
  return hitI < 0 ? null : { t: best, i: hitI };
}

/** 弹丸命中某个玩家的判定（躯干/腿 盒，头 细圆柱的近似盒） */
const P_RADIUS = 0.42;
const P_HEIGHT = 1.80;
const HEAD_Y = 1.30;
const LEG_Y = 0.60;

function rayPlayer(p, ox, oy, oz, dx, dy, dz, maxT) {
  // 玩家 AABB
  const minx = p.p[0] - P_RADIUS, maxx = p.p[0] + P_RADIUS;
  const miny = p.p[1], maxy = p.p[1] + P_HEIGHT;
  const minz = p.p[2] - P_RADIUS, maxz = p.p[2] + P_RADIUS;
  let t0 = 0;
  let t1 = maxT;
  for (const [o, d, mn, mx] of [
    [ox, dx, minx, maxx], [oy, dy, miny, maxy], [oz, dz, minz, maxz],
  ]) {
    if (Math.abs(d) < 1e-9) { if (o < mn || o > mx) return null; continue; }
    const inv = 1 / d;
    let a = (mn - o) * inv;
    let b = (mx - o) * inv;
    if (a > b) { const tmp = a; a = b; b = tmp; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return null;
  }
  if (t0 < 0 || t0 > maxT) return null;
  const hy = oy + dy * t0 - p.p[1];
  return { t: t0, part: hy > HEAD_Y ? 'head' : hy < LEG_Y ? 'legs' : 'body' };
}

/**
 * 完整弹丸积分：重力下坠 + 分段推进，逐段对地图盒与玩家做线段相交。
 * 返回 { kind:'player', target, part, t } | { kind:'world', t } | { kind:'none', t }
 */
function simulateProjectile(shooter, ox, oy, oz, dx, dy, dz, def) {
  const speed = def.speed || 400;
  const grav = def.gravity || 0;
  const maxT = def.range || 220;
  // 时间上限：按直线距离估，再留 1.6 倍余量
  const maxTime = (maxT / speed) * 1.6;

  let x = ox, y = oy, z = oz;
  let vx = dx * speed, vy = dy * speed, vz = dz * speed;
  let travelled = 0;
  let tAll = 0;

  while (tAll < maxTime && travelled < maxT) {
    const dt = BALLISTIC_STEP;
    const px = x, py = y, pz = z;
    vy -= grav * dt;
    x += vx * dt; y += vy * dt; z += vz * dt;
    const sx = x - px, sy = y - py, sz = z - pz;
    const seg = Math.hypot(sx, sy, sz);
    if (seg < 1e-6) continue;
    const ux = sx / seg, uy = sy / seg, uz = sz / seg;

    // 地图
    const wall = activeWorld ? rayBoxes(activeWorld, px, py, pz, ux, uy, uz, seg) : null;
    let bestT = wall ? wall.t : Infinity;

    // 玩家（排除自己）
    let hitPlayer = null;
    let hitPart = null;
    for (const p of players.values()) {
      if (p.id === shooter.id || !p.alive) continue;
      const hp = rayPlayer(p, px, py, pz, ux, uy, uz, Math.min(bestT, seg));
      if (hp && hp.t < bestT) { bestT = hp.t; hitPlayer = p; hitPart = hp.part; }
    }

    if (bestT <= seg) {
      const t = travelled + bestT;
      if (hitPlayer) return { kind: 'player', target: hitPlayer, part: hitPart, t };
      return { kind: 'world', t };
    }
    travelled += seg;
    tAll += dt;
  }
  return { kind: 'none', t: travelled };
}

/** 结算一次命中（伤害/碎甲/击杀/记录），HIT 与 FIRE 共用 */
function resolveHit(me, target, dmg, head, part) {
  const t = now();
  let left = dmg;
  let type = 'health';
  if (target.shield > 0) {
    const ab = Math.min(target.shield, left);
    target.shield -= ab;
    left -= ab;
    type = target.shield <= 0 ? 'break' : 'shield';
    if (target.shield <= 0) target.shield = 0;
  }
  if (left > 0) {
    target.hp -= left;
    if (type !== 'break') type = 'health';
  }
  if (target.hp < 0) target.hp = 0;

  target.dmgLog.push({
    dir: 'in', fromId: me.id, name: me.name, wpn: me.wpn,
    dmg: Math.round(dmg), head, part,
  });
  me.dmgLog.push({
    dir: 'out', toId: target.id, name: target.name, wpn: me.wpn,
    dmg: Math.round(dmg), head, part,
  });
  if (target.dmgLog.length > 60) target.dmgLog.shift();
  if (me.dmgLog.length > 60) me.dmgLog.shift();

  target.lastHitAt = t;
  target.lastHitHead = head;
  me.lastHitAt = t;

  target.conn.send({
    t: S2C.DAMAGED,
    from: me.id, fromName: me.name,
    hp: target.hp, shield: target.shield, type, head,
  });
  me.conn.send({
    t: S2C.DAMAGED, ack: true, target: target.id,
    type, hp: target.hp, shield: target.shield,
  });

  if (target.hp <= 0) killPlayer(target, me.id, me.wpn);
  return { type, hp: target.hp, shield: target.shield };
}

// ---------------------------------------------------------------- WS 接入
server.on('upgrade', (req, socket) => {
  const url = (req.url || '').split('?')[0];
  if (url !== '/ws') { socket.write('HTTP/1.1 404 Not Found\r\n\r\n'); socket.destroy(); return; }

  const peer = `${socket.remoteAddress}:${socket.remotePort}`;
  socket.on('close', (hadError) => log(`  socket close ${peer} hadError=${hadError}`));
  socket.on('error', (e) => log(`  socket error ${peer} ${e.code || e.message}`));

  const conn = acceptUpgrade(req, socket);
  if (!conn) return;

  let me = null;

  conn.on('message', (m) => {
    if (!m || typeof m.t !== 'string') return;

    switch (m.t) {
      case C2S.JOIN: {
        if (me) return;
        if (PASS && String(m.key || '') !== PASS) {
          conn.send({ t: S2C.ERROR, msg: '口令错误' });
          conn.close(1008, 'bad key');
          return;
        }
        if (players.size >= MAX_PLAYERS) { conn.send({ t: S2C.ERROR, msg: '房间已满' }); conn.close(1013, 'full'); return; }
        me = makePlayer(conn, m.name);
        me.ver = Number(m.ver) || 0;
        respawnPlayer(me, false);

        conn.send({
          t: S2C.WELCOME,
          ver: PROTOCOL_VERSION,
          id: me.id,
          spawnIdx: me.spawnIdx,
          hp: me.hp,
          shield: me.shield,
          tickMs: TICK_MS,
          spawnCount: SPAWN_COUNT,
          players: [...players.values()].map(publicView),
        });
        broadcast({ t: S2C.PEER_JOIN, player: publicView(me) }, me.id);
        log(`+ ${me.name} (#${me.id})  ${players.size} 人在线`);
        return;
      }

      case C2S.STATE: {
        if (!me || !me.alive) return;
        const p = sanitizePos(m.p);
        if (!p) return;
        me.prevP = me.p;
        me.p = p;
        if (typeof m.yaw === 'number' && Number.isFinite(m.yaw)) me.yaw = m.yaw;
        if (typeof m.pitch === 'number' && Number.isFinite(m.pitch)) me.pitch = clamp(m.pitch, -2, 2);
        if (typeof m.st === 'string') me.st = m.st.slice(0, 8);
        if (typeof m.wpn === 'string') me.wpn = m.wpn.slice(0, 12);
        me.lastStateAt = now();
        return;
      }

      case C2S.HIT: {
        if (!me || !me.alive) return;
        const target = players.get(Number(m.target));
        if (!target || target.id === me.id || !target.alive) return;

        // 频率预算：每秒最多 MAX_HITS_PER_SEC 次结算
        const t = now();
        if (t - me.hitBudgetAt >= 1000) {
          me.hitBudgetAt = t;
          me.hitBudget = MAX_HITS_PER_SEC;
        }
        if (me.hitBudget <= 0) return;
        me.hitBudget--;

        const dmg = clamp(Number(m.dmg) || 0, 0, MAX_DAMAGE_PER_HIT);
        if (dmg <= 0) return;

        // 距离校验：用双方上报位置
        const dx = me.p[0] - target.p[0];
        const dy = me.p[1] - target.p[1];
        const dz = me.p[2] - target.p[2];
        if (Math.sqrt(dx * dx + dy * dy + dz * dz) > MAX_HIT_RANGE) return;

        const head = !!m.head;
        // 近战按武器够到距离卡（knife 3.2m + 余量），枪械用全局上限
        const wpn2 = String(m.wpn || me.wpn || '').slice(0, 12);
        const wdef2 = BALLISTICS[wpn2];
        if (wdef2 && wdef2.melee) {
          const dd = Math.hypot(me.p[0] - target.p[0], me.p[1] - target.p[1], me.p[2] - target.p[2]);
          if (dd > wdef2.range + 1.5) return;
        }
        resolveHit(me, target, dmg, head, head ? 'head' : 'body');
        return;
      }

      case C2S.WORLD: {
        if (!me) return;
        const ok = ingestWorld(m.map || 'default', m.boxes);
        me.worldSent = ok;
        log(`  world ${ok ? 'ok' : 'skip'} map=${m.map || '?'} boxes=${(m.boxes || []).length} active=${activeWorld ? activeWorld.length / 6 : 0}`);
        return;
      }

      case C2S.FIRE: {
        // 完整弹丸：只收出膛信息，落点与伤害由服务端模拟
        if (!me || !me.alive) return;
        const o = sanitizePos(m.o);
        if (!o) return;
        const d = m.d;
        if (!Array.isArray(d) || d.length !== 3) return;
        let dx = Number(d[0]);
        let dy = Number(d[1]);
        let dz = Number(d[2]);
        const len = Math.hypot(dx, dy, dz);
        if (!(len > 0.01)) return;
        dx /= len; dy /= len; dz /= len;

        const wpn = String(m.wpn || me.wpn || 'ar').slice(0, 12);
        const def = BALLISTICS[wpn];
        if (!def) return;
        // 近战/激光走 C2S.HIT（瞬时命中），不进弹道积分
        if (def.melee) return;

        // 频率预算：枪械每秒最多 MAX_SHOTS_PER_SEC 发（霰弹一次多颗）
        const t = now();
        if (t - me.fireBudgetAt >= 1000) {
          me.fireBudgetAt = t;
          me.fireBudget = MAX_SHOTS_PER_SEC;
          me.dmgBudget = MAX_DMG_PER_SEC;
        }
        if (me.fireBudget <= 0) return;
        me.fireBudget--;

        // 出膛点必须在自己附近（防瞬移射击）
        const ox = me.p[0], oy = me.p[1] + 1.5, oz = me.p[2];
        if (Math.hypot(o[0] - ox, o[1] - oy, o[2] - oz) > 4) return;

        const shot = simulateProjectile(me, o[0], o[1], o[2], dx, dy, dz, def);

        // 给其他人广播曳光（只发端点，不泄露命中者）
        const endT = shot.t;
        broadcast({
          t: S2C.SHOT,
          from: me.id,
          o: [Math.round(o[0] * 100) / 100, Math.round(o[1] * 100) / 100, Math.round(o[2] * 100) / 100],
          e: [
            Math.round((o[0] + dx * endT) * 100) / 100,
            Math.round((o[1] + dy * endT) * 100) / 100,
            Math.round((o[2] + dz * endT) * 100) / 100,
          ],
          w: wpn,
        }, me.id);

        if (shot.kind !== 'player' || !shot.target) return;

        let dmg = def.body;
        if (shot.part === 'head') dmg = def.head;
        else if (shot.part === 'legs') dmg = def.leg;
        if (me.dmgBudget <= 0) return;
        me.dmgBudget -= dmg;
        me.wpn = wpn;
        resolveHit(me, shot.target, dmg, shot.part === 'head', shot.part);
        return;
      }

      case C2S.RESPAWN_REQ: {
        if (!me) return;
        if (me.alive || !me.awaitingRespawn) return;
        respawnPlayer(me, true);
        return;
      }

      case C2S.SUICIDE: {
        if (!me || !me.alive) return;
        killPlayer(me, 0, 'fall');
        return;
      }

      case C2S.PING: {
        conn.send({ t: S2C.PONG, ts: m.ts, now: now() });
        return;
      }

      case C2S.CHAT: {
        if (!me) return;
        const text = String(m.text ?? '').slice(0, 120).replace(/[\u0000-\u001f]/g, '');
        if (!text) return;
        broadcast({ t: S2C.CHAT, from: me.id, name: me.name, text });
        return;
      }

      // 抓人钩：服务端只做中转，不模拟位移。
      // 被抓住的一方自己朝抓取方移动并照常上报位置 —— 位置权威始终在本人手里，
      // 松手后不会因为服务端快照而与原地坐标打架。
      case C2S.GRAB: {
        if (!me) return;
        const target = players.get(Number(m.target) || 0);
        if (!target || target.id === me.id) return;
        const phase = m.phase === 'end' ? 'end' : 'start';
        // 简单防抢：同一时刻只允许一个人抓同一个目标
        if (phase === 'start') {
          if (target.grabbedBy && target.grabbedBy !== me.id) return;
          target.grabbedBy = me.id;
        } else if (target.grabbedBy === me.id) {
          target.grabbedBy = 0;
        }
        broadcast({
          t: S2C.GRABBED,
          by: me.id,
          byName: me.name,
          target: target.id,
          phase,
        });
        return;
      }

      default:
        return;
    }
  });

  conn.on('close', () => {
    if (!me) return;
    // 抓着我的人离场 → 解绑，否则这个目标会被永久判定为「已被抓」
    for (const p of players.values()) {
      if (p.grabbedBy === me.id) p.grabbedBy = 0;
    }
    players.delete(me.id);
    broadcast({ t: S2C.PEER_LEAVE, id: me.id, name: me.name });
    log(`- ${me.name} (#${me.id})  剩余 ${players.size} 人  [close ${conn.closeCode || '?'} ${conn.closeReason || ''}]`);
    me = null;
  });
});

// ---------------------------------------------------------------- 主循环
setInterval(() => {
  const t = now();

  // 处理复活
  for (const p of players.values()) {
  // 复活由玩家决定（C2S.RESPAWN_REQ）；这里只做 120s 挂机兜底，防止永久躺尸
  for (const p of players.values()) {
    if (!p.alive && p.awaitingRespawn && p.deadSince && t - p.deadSince > 120000) respawnPlayer(p, true);
  }
  }

  // 脱战回血：停火 REGEN_DELAY_MS 之后持续回复，先护甲后生命
  for (const p of players.values()) {
    if (!p.alive) continue;
    if (t - (p.lastHitAt || 0) < REGEN_DELAY_MS) continue;
    const dtSec = TICK_MS / 1000;
    let changed = false;
    if (p.shield < MAX_SHIELD) {
      p.shield = Math.min(MAX_SHIELD, p.shield + REGEN_SHIELD_PER_SEC * dtSec);
      changed = true;
    } else if (p.hp < MAX_HP) {
      p.hp = Math.min(MAX_HP, p.hp + REGEN_HP_PER_SEC * dtSec);
      changed = true;
    }
    if (changed) {
      p.conn.send({
        t: S2C.HEAL,
        hp: Math.round(p.hp * 10) / 10,
        shield: Math.round(p.shield * 10) / 10,
      });
    }
  }

  // 房间空了就把地图锁释放：下一批进来的人重新决定用哪张图。
  // 否则第一个用城市连过之后，后续选竞技场也没用（activeWorld 永不被替换）。
  if (players.size === 0) {
    if (activeWorld) {
      activeWorld = null;
      worlds.clear();
      log('  room empty → world reset');
    }
    return;
  }

  const list = [];
  for (const p of players.values()) {
    list.push({
      id: p.id, p: p.p, yaw: p.yaw, pitch: p.pitch, st: p.st, wpn: p.wpn,
      hp: p.hp, shield: p.shield, alive: p.alive,
      kills: p.kills, deaths: p.deaths, ping: p.ping,
    });
  }
  broadcast({ t: S2C.SNAPSHOT, ts: t, players: list });
}, TICK_MS);

// 心跳 + 清理超时连接
setInterval(() => {
  const t = now();
  for (const [id, p] of players) {
    if (p.conn.closed) { players.delete(id); broadcast({ t: S2C.PEER_LEAVE, id, name: p.name }); continue; }
    if (t - p.conn.lastPongAt > 60000) {
      // 只看协议层 pong：浏览器的网络栈即使页面被后台节流也会自动回 pong，
      // 所以这判的是「连接真的死了」，不是「页面暂时不画了」。
      p.conn.close(1001, 'timeout');
      players.delete(id);
      broadcast({ t: S2C.PEER_LEAVE, id, name: p.name });
      log(`! ${p.name} (#${id}) 超时断开`);
      continue;
    }
    p.conn.ping();
  }
}, 5000);

// ---------------------------------------------------------------- 启动
function encodeText(data) {
  // 和 ws-server 里的 encodeFrame 等价，但走本地缓存避免重复分配
  const payload = Buffer.from(data, 'utf8');
  const len = payload.length;
  let head;
  if (len < 126) {
    head = Buffer.allocUnsafe(2);
    head[1] = len;
  } else if (len < 65536) {
    head = Buffer.allocUnsafe(4);
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.allocUnsafe(10);
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  head[0] = 0x81;
  return Buffer.concat([head, payload]);
}

function log(msg) {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  console.log(`[${hh}:${mm}:${ss}] ${msg}`);
}

function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const ni of ifaces[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push({ name, address: ni.address });
    }
  }
  return out;
}

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  NEON//DIVE  局域网联机服务端');
  console.log('  ────────────────────────────────────────');
  console.log(`  本机:     http://127.0.0.1:${PORT}/?mp`);
  for (const a of lanAddresses()) {
    console.log(`  局域网:   http://${a.address}:${PORT}/?mp   (${a.name})`);
  }
  console.log('  ────────────────────────────────────────');
  console.log(`  监听 ${HOST}:${PORT}   快照 20Hz   房间上限 ${MAX_PLAYERS} 人`);
  console.log('');
  console.log('  把上排「局域网」地址发给同一网段的朋友，用浏览器打开即可。');
  console.log('  Windows 首次运行可能弹防火墙提示，选「允许访问」。');
  console.log('');
});
