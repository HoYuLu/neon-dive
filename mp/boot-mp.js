// 联机主逻辑：把 NetClient / RemotePlayer / MPUI 接到现有单机系统上。
// 由 src/main.js 在启动时调用；只有 URL 带 ?mp 才激活，否则返回 null。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { NetClient } from './netclient.js';
import { RemotePlayer } from './remote.js';
import { MPUI, weaponLabel, probeWeaponIcons } from './ui-mp.js';
import { setShotHook } from '../src/weapons.js';
import {
  C2S, S2C, CLIENT_STATE_HZ, MAX_HP, MAX_SHIELD, RESPAWN_MS,
} from '../net/protocol.mjs';

// 注：原先这个 export 夹在两条 import 之间。规范允许，但会导致部分浏览器
// 在解析模块依赖图时整条链报 "Failed to fetch dynamically imported module"。
export const MP_BUILD = '2026-12-12T11:10+08 fix-projectile-iterator-v80';

function readStore(k) {
  try { const v = localStorage.getItem(k); if (v != null) return v; } catch { /* ignore */ }
  try { return sessionStorage.getItem(k); } catch { /* ignore */ }
  return null;
}
function writeStore(k, v) {
  try { localStorage.setItem(k, v); } catch { /* ignore */ }
  try { sessionStorage.setItem(k, v); } catch { /* ignore */ }
}
function delStore(k) {
  try { localStorage.removeItem(k); } catch { /* ignore */ }
  try { sessionStorage.removeItem(k); } catch { /* ignore */ }
}

const STATE_INTERVAL = 1000 / CLIENT_STATE_HZ;

export function installMP(ctx) {
  const params = new URLSearchParams(location.search);
  // 模式由 sessionStorage 决定（URL 保持干净），?mp 保留为显式入口
  let mode = null;
  try { mode = localStorage.getItem('mp.mode'); } catch { /* ignore */ }
  if (mode == null) { try { mode = sessionStorage.getItem('mp.mode'); } catch { /* ignore */ } }
  if (!params.has('mp') && mode !== 'mp') return null;

  const { scene, player, weapons, hud, world, enemyList, audio, camera, tactical } = ctx;

  const ui = new MPUI();
  probeWeaponIcons();      // assets/icons/*.png 有就替代内置 SVG 剪影
  const net = new NetClient();

  /** @type {Map<number, RemotePlayer>} */
  const remotes = new Map();
  const allTargets = () => [...(enemyList || []), ...remotes.values()];

  let myId = 0;
  let joined = false;
  let lastBoardRows = [];
  let deadAt = 0;
  let lastDamageAt = 0;
  let fellReported = false;
  /** 当前配枪锁状态（只在变化时写 DOM） */
  let loadoutLockState = false;

  // 诊断用事件日志：事后可读，不受截图时机影响
  const evlog = [];
  function ev(kind, data) {
    evlog.push({ at: Math.round(performance.now()), kind, ...data });
    if (evlog.length > 200) evlog.shift();
  }

  // ---- 联机下关掉本地回血：血量以服务端为准 ----
  // player.update 里有一段内联回血（lastDamage 超过阈值就缓慢回血），
  // 每帧把它压回 0 就等于禁用回血，避免与权威血量打架。
  /** 正在抓我的玩家 id（0 = 没被抓） */
  let grabbedBy = 0;
  const GRAB_PULL_SPEED = 16;   // m/s，接近钩锁拉人速度
  const GRAB_STOP_DIST = 1.3;   // 贴身一点；抓取方的断绳判定要比它宽，否则永远等不到

  const origUpdate = player.update.bind(player);
  player.update = (dt, input) => {
    origUpdate(dt, input);
    player.lastDamage = 0;

    // 被抓中：主动朝抓取方移动。位置仍由本人上报，所以服务端与他人看到的
    // 就是你被拖过去后的真实位置 —— 松手后不会弹回原点。
    if (grabbedBy) {
      const by = remotes.get(grabbedBy);
      if (!by || !by.alive || player.dead) {
        grabbedBy = 0;
      } else {
        const to = by.pos.clone().sub(player.pos);
        const d = to.length();
        if (d > GRAB_STOP_DIST) {
          const step = Math.min(d - GRAB_STOP_DIST, GRAB_PULL_SPEED * dt);
          player.pos.addScaledVector(to.normalize(), step);
          player.vel.set(0, 0, 0);   // 被抓期间不做惯性滑行
          player._applyCamera?.(dt);
        }
      }
    }
  };

  // 抓取协议：本地命中网络玩家 → 告诉服务端；被抓住 → 记录抓取方
  if (tactical) {
    tactical.onGrab = (target, phase) => {
      if (!joined || !net.connected || !target || !target.netId) return;
      net.send({ t: C2S.GRAB, target: target.netId, phase });
    };
  }
  net.on(S2C.GRABBED, (m) => {
    if (!m || m.target !== myId) return;
    if (m.phase === 'start') {
      grabbedBy = m.by;
      player.vel.set(0, 0, 0);
      ev('grab-start', { by: m.by, byName: m.byName });
      ui.feed?.(m.byName || '对手', '抓住你', 'grapple');
    } else {
      grabbedBy = 0;
      ev('grab-end', { by: m.by });
    }
  });

  function refreshWeapons() {
    weapons.setEnemies(allTargets());
    // 钩锁/抓人钩也要能选中远程玩家，否则 tactical.enemies 只有空的本机 AI 列表，
    // 抓人钩在联机里永远抓不到任何人。
    if (tactical && tactical.setEnemies) tactical.setEnemies(allTargets());
  }

  // ---------------------------------------------------------------- 完整弹丸
  // 枪械不再上报「我打中了谁」，只上报出膛点与方向；落点/伤害由服务端模拟。
  setShotHook((o, d, wpn, curse) => {
    if (!joined || !net.connected || player.dead) return;
    net.send({ t: C2S.FIRE, o, d, wpn, curse: curse || 'none' });
  });

  // 地图碰撞盒：服务端靠它做弹道求交（首个客户端上传即可，同图一致）
  let worldSent = false;
  function uploadWorld() {
    const ph = ctx.physics || player.physics;
    if (worldSent || !ph) return;
    const boxes = [];
    for (const b of ph.boxes) {
      boxes.push([
        round2(b.min[0]), round2(b.min[1]), round2(b.min[2]),
        round2(b.max[0]), round2(b.max[1]), round2(b.max[2]),
      ]);
    }
    if (!boxes.length) return;
    worldSent = true;
    // 直接以 world.name 为准（与 URL ?mp=1|2|3 唯一绑定），确保上报给服务端的 mapId 与碰撞盒 100% 一致
    const mapId = (world && world.name) || 'city';
    net.send({ t: C2S.WORLD, map: mapId, boxes });
  }

  // ---------------------------------------------------------------- 复活点
  // 规则：优先落在「离最近的活人 10~50m」的点上，绝不超过 50m，
  // 避免复活到空地或直接贴脸。没有活人时随机。
  function pickSpawnPoint() {
    const pts = world.spawnPoints || [];
    if (!pts.length) return new THREE.Vector3(0, 3, 0);
    const others = [...remotes.values()].filter((r) => r.alive);
    if (!others.length) return pts[Math.floor(Math.random() * pts.length)].clone();

    let best = null;
    let bestScore = -Infinity;
    for (const p of pts) {
      let minD = Infinity;
      for (const o of others) {
        const d = Math.hypot(p.x - o.pos.x, p.z - o.pos.z);
        if (d < minD) minD = d;
      }
      let score;
      if (minD > 50) score = -1000 - minD;            // 超过 50m 直接判劣
      else if (minD < 10) score = -200 + minD;         // 贴脸扣分
      else score = 100 - Math.abs(minD - 26);          // 10~50m 内越接近 26m 越好
      if (score > bestScore) { bestScore = score; best = p; }
    }
    return (best || pts[0]).clone();
  }

  function spawnLocal() {
    const p = pickSpawnPoint();
    // 朝向最近的其他玩家，避免复活就背对枪口
    let yaw = Math.random() * Math.PI * 2;
    const others = [...remotes.values()].filter((r) => r.alive);
    if (others.length) {
      let near = others[0];
      let nd = Infinity;
      for (const o of others) {
        const d = Math.hypot(p.x - o.pos.x, p.z - o.pos.z);
        if (d < nd) { nd = d; near = o; }
      }
      yaw = Math.atan2(-(near.pos.x - p.x), -(near.pos.z - p.z));
    }
    player.respawn(p, yaw);
    player.hp = MAX_HP;
    player.shield = MAX_SHIELD;
    player.dead = false;
    fellReported = false;
    hud?.showDeath?.(false);
  }

  function round2(v) { return Math.round(v * 100) / 100; }
  function round3(v) { return Math.round(v * 1000) / 1000; }

  // ---------------------------------------------------------------- 上报心跳
  // 用独立定时器而不是渲染帧：浏览器会把后台标签页的 rAF 挂起（实测 framesPerSec 直接归 0），
  // 挂在渲染帧上的话，玩家一切到别的窗口就会被服务端判成掉线踢出。
  let uploadTimer = 0;
  function startUpload() {
    stopUpload();
    uploadTimer = setInterval(() => {
      if (!joined || !net.connected || player.dead) return;
      net.send({
        t: C2S.STATE,
        p: [round2(player.pos.x), round2(player.pos.y), round2(player.pos.z)],
        yaw: round3(player.yaw),
        pitch: round3(player.pitch),
        st: player.state || 'ground',
        wpn: weapons.current || 'ar',
      });
    }, STATE_INTERVAL);
  }
  function stopUpload() {
    if (uploadTimer) { clearInterval(uploadTimer); uploadTimer = 0; }
  }

  // ---------------------------------------------------------------- 网络事件
  net.on('open', () => {
    ui.setConnected(true);
    ui.setMsg('握手完成，等待房间分配…', true);
  });

  net.on(S2C.WELCOME, (m) => {
    // 房间决定地图：地形是页面加载时一次构建好的，热切换代价太大，
    // 所以地图不一致时直接带参数重载，并把「要进哪间房」记在 sessionStorage。
    const wantMap = m.room && m.room.mapId;
    const curMap = (world && world.name) || 'city';
    if (wantMap && wantMap !== curMap) {
      // 双写 mp.map / mp.pending，与入口层 & world.js 双读保持严格一致
      writeStore('mp.map', wantMap);
      writeStore('mp.pending', JSON.stringify({
        mode: 'join', roomId: m.room.id, roomKey: (net.roomOpts && net.roomOpts.roomKey) || '',
      }));
      ui.setMsg('正在切换到「' + (m.room.mapLabel || wantMap) + '」…', true);
      location.reload();
      return;
    }
    myId = m.id;
    joined = true;
    ui.hideConnect();
    ui.setConnected(true);
    ui.setMsg('', true);

    for (const p of m.players || []) {
      if (p.id === myId) continue;
      addRemote(p);
    }
    refreshWeapons();
    spawnLocal();
    uploadWorld();
    // 按存活状态初始化；之后由 update() 每帧纠偏
    loadoutLockState = !player.dead;
    setLoadoutLocked(loadoutLockState);
    delStore('mp.pending');
    if (hud?.killfeed && m.room) hud.killfeed(`◈ ${m.room.name} · ${m.room.mapLabel}`, false);
    console.log('[mp] 已加入', myId, '延迟基准', net.rtt, '构建', MP_BUILD);
  });

  net.on(S2C.PEER_JOIN, (m) => {
    if (!m.player || m.player.id === myId) return;
    addRemote(m.player);
    refreshWeapons();
    if (hud?.killfeed) hud.killfeed(`◈ ${m.player.name} 加入`, false);
  });

  net.on(S2C.PEER_LEAVE, (m) => {
    const r = remotes.get(m.id);
    if (r) {
      r.dispose(scene);
      remotes.delete(m.id);
      refreshWeapons();
    }
    if (hud?.killfeed) hud.killfeed(`◈ ${m.name || '一名玩家'} 离开`, false);
  });

  net.on(S2C.SNAPSHOT, (m) => {
    const at = performance.now();
    let me = null;
    for (const p of m.players || []) {
      if (p.id === myId) { me = p; continue; }
      let r = remotes.get(p.id);
      if (!r) { addRemote(p); refreshWeapons(); r = remotes.get(p.id); }
      if (!r) continue;
      r.alive = p.alive;
      r.root.visible = p.alive;
      r.kills = p.kills;
      r.deaths = p.deaths;
      r.wpn = p.wpn;
      r.setHealth(p.hp, p.shield);
      if (p.alive) r.pushSnapshot(p.p, p.yaw, at);
    }
    if (me) {
      ui.setScore(me.kills, me.deaths);
      ui.setPing(net.rtt);
    }
    ui.setCount((m.players || []).length);
    lastBoardRows = m.players || [];
  });

  net.on(S2C.DAMAGED, (m) => {
    if (m.ack) {
      // 服务端结算回执：命中跳字 + 碎甲反馈都在这里补
      const r = remotes.get(m.target);
      if (r) {
        const before = (r.hp || 0) + (r.shield || 0);
        const after = (m.hp || 0) + (m.shield || 0);
        const dmg = Math.round(before - after);
        if (dmg > 0) {
          hud?.addDamage?.(dmg);          // 十字准心跳字
          weapons?.addWeaponDamage?.(m.weapon || weapons.current, dmg); // 累计 600 伤害武器升级
        }
        if (m.type === 'break') {
          hud?.shieldBreak?.();
          audio?.playHit?.('break');
        }
      }
      return;
    }
    const beforeHp = player.hp;
    const beforeSh = player.shield;
    const dHp = Math.max(0, beforeHp - m.hp);
    const dSh = Math.max(0, beforeSh - m.shield);
    if (dHp + dSh > 0) player.applyDamage(dHp + dSh);
    player.hp = m.hp;
    player.shield = m.shield;
    if (m.hp <= 0 && !player.dead) {
      player.dead = true;
      deadAt = performance.now();
      hud?.showDeath?.(true);
      if (weapons.viewModelRoot) weapons.viewModelRoot.visible = false;
      setLoadoutLocked(false);          // 死亡 → 可以打开设置换枪
      ui.setWaitingRespawn(false, 0);   // 不自动复活：等玩家点「恢复」
    }
    ev('damaged', { from: m.fromName, hp: m.hp, shield: m.shield, type: m.type });
  });

  // ---- 配枪：只在首次进入与死亡后可改 ----
  function setLoadoutLocked(v) {
    try { (window.__setLoadoutLocked || window.__settingsUI?.setLoadoutLocked)?.(v); } catch { /* 面板未就绪 */ }
  }

  /** 玩家在死亡界面点「恢复」→ 请求复活（服务端不再自动复活） */
  function requestRespawn() {
    if (!player.dead) return false;
    net.send({ t: C2S.RESPAWN_REQ });
    return true;
  }

  /** 复活/入场时把当前配枪与视图模型强制刷新一遍（避免模型停在旧枪） */
  function applyLoadoutNow() {
    const st = window.__settings || {};
    const lo = st.loadout && st.loadout.length ? st.loadout : ['ar'];
    try {
      weapons?.setLoadout?.(lo);
      // 手里是近战（传家宝）就保持近战，否则回到主武器第一把
      const target = weapons.current === 'knife' ? 'knife' : (lo[0] || 'ar');
      weapons?.equip?.(target);
      // 只显示当前武器，避免 setLoadout 后出现两把枪重叠
      if (weapons.models) {
        for (const k in weapons.models) {
          const m = weapons.models[k];
          if (m) m.visible = (k === weapons.current);
        }
      }
      weapons.switchT = 0;
      if (weapons.viewModelRoot) {
        // 复活/恢复后一定要看得见枪：GLB 已就位就直接显示
        weapons.viewModelRoot.visible = !!(weapons.currentModel) || !!weapons.viewModelRoot.children.length;
      }
      weapons.update?.(0.016, { fireHeld: false, firePressed: false, adsHeld: false });
      // 战术技能也在死亡面板里切换，复活/套用配枪时一并生效
      if (tactical && tactical.setMode) {
        tactical.setMode(st.tactical === 'portal' ? 'portal' : 'grapple');
      }
    } catch { /* 忽略：单机逻辑缺失时不影响联机 */ }
  }

  net.on(S2C.KILL, (m) => {
    ui.feed(m.killerName, m.victimName, weaponLabel(m.weapon));
    if (m.victim === myId) {
      player.dead = true;
      deadAt = performance.now();
      hud?.showDeath?.(true);
      ui.setWaitingRespawn(false, 0);       // 不自动复活：等玩家点「恢复」
      setLoadoutLocked(false);              // 死亡 → 可以换枪
      weapons?.resetReactive?.();           // 死亡重置 R-99 击杀进化档位
      if (weapons.viewModelRoot) weapons.viewModelRoot.visible = false;   // 模型立刻收起，不等复活
    }
    if (m.killer === myId) {
      hud?.addSkull?.();                 // 击杀骷髅头（与离线一致，最多叠 6 个）
      hud?.onKill?.(!!m.head);
      audio?.playKill?.();
      weapons?.onKillReactive?.(m.weapon); // 按击杀所用武器独立升级（R-99 鳃片蓝光 / Prowler 液冷管自转）
      weapons?._grantFastReload?.(4000);  // 换弹圆圈 UI 由 _grantFastReload 内部驱动
    }
  });

  // 脱战回血：服务端权威下发，本地只覆盖数值 + 给个轻提示
  net.on(S2C.HEAL, (m) => {
    if (!player || player.dead) return;
    player.hp = m.hp;
    player.shield = m.shield;
    lastDamageAt = 0;
  });

  net.on(S2C.DEAD, (m) => {
    player.dead = true;
    deadAt = performance.now();
    hud?.showDeath?.(true);
    if (weapons.viewModelRoot) weapons.viewModelRoot.visible = false;
    setLoadoutLocked(false);          // 死亡 → 打开设置换枪
    ui.setWaitingRespawn(false, 0);   // 手动复活
    ev('dead', { manual: true });
  });

  net.on(S2C.RESPAWN, (m) => {
    hud?.showDeath?.(false);   // 复活立刻收起死亡面板
    spawnLocal();
    applyLoadoutNow();          // 复活立刻套用当前配枪，不用等玩家手动点一下才刷新
    setLoadoutLocked(true);     // 活着 → 锁定配枪
    ui.setWaitingRespawn(false, 0);
    ui.hideRecap();
    ev('respawn', { hp: Math.round(player.hp) });
  });

  // 别人的脚步 / 滑铲：附近才播（没有独立采样，复用本机的脚步合成音）
  function playPositional(kind, o) {
    const ac = audio && audio.ctx;
    if (!ac) return;
    if (ac.state === 'suspended') audio.resume?.();
    const d = Math.hypot(o[0] - camera.position.x, o[2] - camera.position.z);
    if (d > 28) return;
    if (kind === 'slide') audio?.slide?.();
    else audio?.footstep?.(true);
  }

  // 听声辩位：按枪声相对相机的位置做左右声像 + 距离衰减
  function playPositionalShot(fromId, o, wpn) {
    const ac = audio && audio.ctx;
    const samples = audio && audio.samples;
    if (!ac || !samples) return;
    if (ac.state === 'suspended') audio.resume?.();   // 被浏览器挂起时先拉起来
    const buf = samples.get(`shot_${wpn}`) || samples.get('shot_ar');
    if (!buf) return;

    const cam = camera.position;
    const dx = o[0] - cam.x;
    const dz = o[2] - cam.z;
    const dist = Math.max(0.5, Math.hypot(dx, dz));

    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();
    const pan = Math.max(-1, Math.min(1, (dx * right.x + dz * right.z) / dist));
    const gain = Math.max(0.015, Math.min(1, 26 / Math.max(4, dist)) ** 1.2);

    try {
      const src = ac.createBufferSource();
      src.buffer = buf;
      const g = ac.createGain();
      g.gain.value = gain * 0.75;
      const panner = typeof ac.createStereoPanner === 'function' ? ac.createStereoPanner() : null;
      if (panner) {
        panner.pan.value = pan * 0.92;
        src.connect(g).connect(panner).connect(ac.destination);
      } else {
        src.connect(g).connect(ac.destination);
      }
      src.start();
    } catch { /* 音效失败不影响逻辑 */ }
  }

  // 别人的开火：画一条曳光（端点由服务端弹道算出来）
  const shotGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(), new THREE.Vector3(),
  ]);
  const shotMat = new THREE.LineBasicMaterial({
    color: 0x9ff0ff, transparent: true, opacity: 0.55, depthWrite: false,
  });
  const tracers = [];
  net.on(S2C.SHOT, (m) => {
    if (!m || !m.o || !m.e) return;
    const r = remotes.get(m.from);
    // 自己没打到人的那发也画一下，方便对着弹道修正
    const line = new THREE.Line(shotGeo.clone(), shotMat.clone());
    line.geometry.setFromPoints([
      new THREE.Vector3(m.o[0], m.o[1], m.o[2]),
      new THREE.Vector3(m.e[0], m.e[1], m.e[2]),
    ]);
    line.frustumCulled = false;
    scene.add(line);
    tracers.push({ line, life: 0.09, max: 0.09, from: m.from, near: !!r });
    playPositionalShot(m.from, m.o, m.w);
  });

  // 死亡回顾（伤害明细）：服务端在击杀瞬间下发
  net.on(S2C.RECAP, (m) => {
    ui.showRecap(m);
    ev('recap', { killer: m.killer, totalDmg: m.totalDmg, totalHits: m.totalHits, n: m.entries?.length });
  });

  net.on('close', () => {
    ui.setConnected(false);
    if (joined) ui.setMsg('与服务器断开，正在重连…');
  });

  // 服务端拒绝（口令错误 / 房间满）：停掉重连，把原因显示在连接面板上
  net.on(S2C.ERROR, (m) => {
    const msg = m && m.msg ? m.msg : '被服务器拒绝';
    net.close();
    joined = false;
    delStore('mp.pending');
    ui._connecting = false;
    if (ui.createBtn) ui.createBtn.disabled = false;
    if (ui.goBtn) { ui.goBtn.disabled = false; ui.goBtn.textContent = '连 接'; }
    ui.setMsg(msg);
    ui.setConnected(false);
    ui.showConnect();
  });

  net.on('retry', () => ui.setConnected(false));

  // ---- 音频解锁：浏览器的 autoplay 策略会让「非手势触发」的声音全部静音 ----
  let unlocked = false;
  function unlockAudio(reason) {
    if (unlocked) return;
    unlocked = true;
    try {
      const ac = audio && audio.ctx;
      if (ac) {
        if (ac.state === 'suspended') ac.resume();
        const b = ac.createBuffer(1, 1, ac.sampleRate);
        const s = ac.createBufferSource();
        s.buffer = b; s.connect(ac.destination); s.start(0);
      }
      const a = stepEl();
      a.volume = 0.001;
      a.play().then(() => console.log('[mp] 音频已解锁', reason)).catch((e) => console.warn('[mp] 音频解锁失败', reason, e && e.name));
    } catch (e) { console.warn('[mp] 解锁异常', e); }
  }
  document.addEventListener('pointerdown', () => unlockAudio('pointerdown'), { once: true });
  document.addEventListener('keydown', () => unlockAudio('keydown'), { once: true });
  // 死亡界面「恢复」：点一下即用这个手势恢复游戏（关开始界面/重新锁指针），再请求复活
  ui.onRespawn = () => {
    try { window.__demo && window.__demo.start && window.__demo.start(); } catch (e) { /* ignore */ }
    requestRespawn();
  };
  // 连接按钮：拿昵称 → 连 WS → 开始上报世界
  ui.onConnect((name, roomOpts) => {
    unlockAudio('connect');
    try {
      net.name = name;
      net.connect(name, roomOpts);
      startUpload();
    } catch (e) {
      console.error('[mp] 连接失败', e);
      ui._connecting = false;
      ui.setMsg('连接失败：' + ((e && e.message) || e));
    }
  });
  ui.showConnect();

  // 因为切地图而重载回来的：自动回到刚才那间房，不用再点一次（双读双清）
  try {
    const pending = readStore('mp.pending');
    if (pending) {
      const opts = JSON.parse(pending);
      const nm = localStorage.getItem('mp.name') || '玩家';
      if (ui.nameInput) ui.nameInput.value = nm;
      ui.setMsg('正在回到房间…', true);
      net.name = nm;
      net.connect(nm, opts);
      startUpload();
    }
  } catch { delStore('mp.pending'); }

  // ---------------------------------------------------------------- 工具
  function addRemote(p) {
    let r = remotes.get(p.id);
    if (r) return r;
    r = new RemotePlayer(scene, p.id, p.name, net);
    // 碎甲三件套：大字提示 + 专属音效 + 4 秒快速换弹（与离线一致）
    r.onBreak = () => {
      hud?.shieldBreak?.();
      audio?.playHit?.('break');
      weapons?._grantFastReload?.(4000);
    };
    // 脚步声 / 滑铲声：附近才播，按枪声同样的左右声像与距离衰减
    r.onStep = (kind) => {
      const p = r.root.position;
      stepSound(kind, [p.x, p.y, p.z]);
    };
    r.alive = p.alive !== false;
    r.root.visible = r.alive;
    r.pos.set(p.p[0], p.p[1], p.p[2]);
    r.root.position.copy(r.pos);
    r.yaw = p.yaw || 0;
    r.setHealth(p.hp ?? MAX_HP, p.shield ?? MAX_SHIELD);
    r.pushSnapshot(p.p, p.yaw || 0, performance.now());
    remotes.set(p.id, r);
    return r;
  }

  // 远程脚步/滑铲。playPositional 是枪声专用（samples.get('shot_' + wpn)），
  // 传 'step'/'slide' 永远取不到音源直接 return，所以之前完全听不到脚步。
  // 自给自足的一脚：短噪声 + 低通 + 距离衰减，只依赖 AudioContext，
  // 不经过 audio.ready / audio.enabled / 采样表，所以远端脚步一定有声音。
  function playStepNoise(kind, dist) {
    const ac = audio && audio.ctx;
    if (!ac) return;
    const t0 = ac.currentTime;
    const dur = kind === 'slide' ? 0.34 : 0.13;
    const len = Math.max(1, Math.floor(ac.sampleRate * dur));
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = last * 0.7 + w * 0.3;          // 轻微粉噪，听感不刺
      d[i] = last * (1 - i / len);          // 自带衰减包络
    }
    const src = ac.createBufferSource();
    src.buffer = buf;
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = kind === 'slide' ? 1100 : 520 + Math.random() * 220;
    const g = ac.createGain();
    const near = Math.max(0.12, Math.min(1, 18 / Math.max(2, dist)));   // 近处最响
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(1.1 * near, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    const panner = typeof ac.createStereoPanner === 'function' ? ac.createStereoPanner() : null;
    if (panner) {
      const cam = camera.position;
      const fwd = new THREE.Vector3();
      camera.getWorldDirection(fwd);
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();
      panner.pan.value = Math.max(-1, Math.min(1, (dist * (right.x + right.z)) / 20));
      const bus = (audio && audio.dry) || ac.destination;   // 与枪声同一条总线，共享 master + 压缩器
      src.connect(lp).connect(g).connect(panner).connect(bus);
    } else {
      src.connect(lp).connect(g).connect((audio && audio.dry) || ac.destination);
    }
    // 低频厚度：纯噪声在低频环境里容易被埋掉，补一层 80Hz 短正弦
    const osc = ac.createOscillator();                     // __stepThump
    const og = ac.createGain();
    osc.frequency.setValueAtTime(kind === 'slide' ? 70 : 85, t0);
    osc.frequency.exponentialRampToValueAtTime(48, t0 + 0.09);
    og.gain.setValueAtTime(0, t0);
    og.gain.linearRampToValueAtTime(0.5 * near, t0 + 0.006);
    og.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.1);
    osc.connect(og).connect((audio && audio.dry) || ac.destination);
    osc.start(t0); osc.stop(t0 + 0.12);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }
  let kitGltf = null;
  /** 载入离线版共用的 Soldier.glb，把远程玩家的方块人换成真模型 */
  function loadKitModel() {
    import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) => {
      new GLTFLoader().load('./assets/kit/Soldier.glb', (g) => {
        kitGltf = g;
        let n = 0;
        for (const r of remotes.values()) { try { r.applyKitModel(g); n++; } catch { /* 单个失败不影响其他 */ } }
        console.log('[mp] 角色模型已接入 Soldier.glb，替换', n, '/', remotes.size);
      }, undefined, (e) => console.warn('[mp] 角色模型加载失败', e));
    }).catch((e) => console.warn('[mp] GLTFLoader 加载失败', e));
  }
  loadKitModel();
  // 常驻媒体元素池：未被引用的 Audio 元素会被 GC，play() 已 resolve 也会立刻静音
  const stepPool = [];
  let stepPoolIdx = 0;
  function stepEl() {
    if (!stepPool.length) {
      for (let i = 0; i < 8; i++) { const el = new Audio('./assets/audio/melee_stick.mp3'); el.preload = 'auto'; stepPool.push(el); }
    }
    stepPoolIdx = (stepPoolIdx + 1) % stepPool.length;
    return stepPool[stepPoolIdx];
  }
  function stepSound(kind, pos) {
    const ac = audio && audio.ctx;
    if (!ac) return;
    const cam = camera.position;
    const dist = Math.hypot(pos[0] - cam.x, pos[1] - cam.y, pos[2] - cam.z);
    if (!Number.isFinite(dist) || dist > 120) return;
    // 只用游戏自己的脚步声（与离线版一致），不叠任何合成音/采样/媒体元素
    if (kind === 'slide') (audio.slide || audio.footstep)?.call(audio, true);
    else audio.footstep?.(true);
  }
  // ---------------------------------------------------------------- 每帧
  function update(dt) {
    const now = performance.now();
    for (const r of remotes.values()) {
      if (kitGltf && !r.kitApplied) r.applyKitModel(kitGltf);
      r.update(now, dt);
    }
    // 曳光淡出
    for (let i = tracers.length - 1; i >= 0; i--) {
      const t = tracers[i];
      t.life -= dt;
      if (t.life <= 0) {
        scene.remove(t.line);
        t.line.geometry.dispose();
        t.line.material.dispose();
        tracers.splice(i, 1);
        continue;
      }
      t.line.material.opacity = 0.55 * (t.life / t.max);
    }
    // 近战/激光仍走本地上报，枪械走服务端弹丸
    const kind = weapons.def && weapons.def.kind;
    const report = kind === 'melee' || kind === 'laser';
    for (const r of remotes.values()) r.hitMode = report ? 'report' : 'local';

    // 远程玩家的脚步/滑铲音：只有附近才播
    for (const r of remotes.values()) {
      r._camDist = camera.position.distanceTo(r.root.position);
      r.mpState = r.mpState || 'ground';
    }

    if (player.dead) {
      ui.setWaitingRespawn(false, 0);   // 手动复活，不显示倒计时
    }
    ui.setPing(net.rtt);

    // 配枪锁跟存活状态强制对齐：活着锁、死了放开。
    // 之前只在「复活事件」里设 true，玩家一直不死就永远停在加入房间时的 false。
    const wantLock = joined && !player.dead;
    if (wantLock !== loadoutLockState) {
      loadoutLockState = wantLock;
      setLoadoutLocked(wantLock);
    }

    // 抓取诊断：抓人端把目标的状态直接画在顶部那行（覆盖 weapons 的 vmDebug）
    const ge = tactical && tactical.grapple && tactical.grapple.enemy;
    if (ge && ge.isRemote && hud && hud.setVmDebug) {
      const r = remotes.get(ge.netId);
      if (r) {
        hud.setVmDebug(
          `GRAB id=${ge.netId} frozen=${r.frozen} `
          + `pos=${r.pos.x.toFixed(1)},${r.pos.y.toFixed(1)},${r.pos.z.toFixed(1)} `
          + `snap=${r._buf ? r._buf.length : '-'} vis=${r.root.visible}`,
        );
      }
    }
  }

  return {
    handlesRespawn: true,
    update,
    ui,
    net,
    remotes,    get id() { return myId; },
    /** 距服务端下发复活还有多少毫秒；未死亡返回 0 */
    respawnRemainingMs() {
      if (!player.dead) return 0;
      return Math.max(0, RESPAWN_MS - (performance.now() - deadAt));
    },
    /** 诊断事件日志（联机状态变化记录） */
    events: () => evlog.slice(),
    clearEvents() { evlog.length = 0; },
    /** 诊断：当前规则下会选到的出生点（用于验证 ≤50m 约束） */
    pickSpawnPoint,
    /** 强制刷新配枪与视图模型（复活 / 点「继续」恢复时调用） */
    applyLoadout: applyLoadoutNow,
    build: MP_BUILD,
  };
}
