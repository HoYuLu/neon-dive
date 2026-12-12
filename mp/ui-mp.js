// 联机 UI：连接面板、状态条、记分板、击杀提示、准心命中提示
// 全部用独立 DOM，不碰原 HUD 的节点。
import { MAX_HP, MAX_SHIELD } from '../net/protocol.mjs';

/**
 * 真图标覆盖表：把 Apex 官方武器图标按下面文件名放进 assets/icons/ 即自动生效
 * （ar.png / smg.png / shotgun.png / sniper.png / laser.png / knife.png / fall.png）
 * 没放的文件自动退回内置 SVG 剪影，不会出现破图。
 */
const ICON_IDS = ['ar', 'smg', 'shotgun', 'sniper', 'laser', 'prowler', 'havoc', 'knife', 'fall'];
/** 探测 assets/icons/*.png 是否存在；存在的会在死亡回放里替代内置 SVG */
export function probeWeaponIcons() {
  const ok = {};
  window.__iconOk = ok;
  for (const id of ICON_IDS) {
    const img = new Image();
    img.onload = () => { ok[id] = true; window.__iconOk = { ...ok }; };
    img.src = `assets/icons/${id}.png`;
  }
}

const CSS = `
/* z-index 必须高于 index.html 里 .screen 的 60：大厅要盖住启动界面，
   否则 ?mp 打开时看到的是单人模式的「进入 · 点击开始」。 */
#mp-wrap { position:fixed; inset:0; pointer-events:none; z-index:120;
  font-family:"Segoe UI",system-ui,"PingFang SC","Microsoft YaHei",sans-serif; }
#mp-wrap * { box-sizing:border-box; }

/* 连接面板 */
#mp-connect { position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
  background:radial-gradient(circle at 50% 40%, rgba(6,12,24,.82), rgba(2,4,10,.96));
  pointer-events:auto; backdrop-filter:blur(6px); }
#mp-connect.hidden { display:none; }
#mp-card { width:min(420px,90vw); padding:26px 26px 22px; border:1px solid #1d3b55;
  background:linear-gradient(180deg,rgba(10,18,30,.96),rgba(6,10,18,.98));
  box-shadow:0 24px 80px rgba(0,0,0,.7), 0 0 0 1px rgba(60,220,255,.06) inset; }
#mp-card h1 { margin:0 0 4px; font-size:22px; letter-spacing:.14em; color:#cfefff; font-weight:600; }
#mp-card h1 em { color:#21e6ff; font-style:normal; }
#mp-card .sub { margin:0 0 18px; font-size:12px; letter-spacing:.12em; color:#5d7b93; }
#mp-card label { display:block; font-size:11px; letter-spacing:.16em; color:#557392; margin:0 0 6px; }
#mp-name { width:100%; padding:11px 12px; font-size:15px; color:#eaf6ff;
  background:#060c14; border:1px solid #1d3b55; outline:none; letter-spacing:.06em; }
#mp-name:focus { border-color:#21e6ff; box-shadow:0 0 0 3px rgba(33,230,255,.10); }
#mp-go { width:100%; margin-top:14px; padding:12px; font-size:14px; letter-spacing:.2em;
  color:#03121a; background:linear-gradient(180deg,#5ef0ff,#21c8e6); border:0; cursor:pointer; font-weight:700; }
#mp-go:hover { filter:brightness(1.08); }
#mp-go:disabled { filter:grayscale(.7) brightness(.7); cursor:default; }
#mp-msg { margin-top:12px; min-height:16px; font-size:12px; color:#ff8fa8; letter-spacing:.06em; }
#mp-addr { margin-top:14px; font-size:11px; color:#42607a; letter-spacing:.04em; word-break:break-all; }

/* ---- 房间大厅 ---- */
#mp-card { width:min(560px,94vw); }
#mp-tabs { display:flex; gap:8px; margin:16px 0 12px; }
#mp-tabs button { flex:1; padding:9px 0; font-size:12px; letter-spacing:.16em; cursor:pointer;
  color:#6d8fac; background:transparent; border:1px solid #1d3b55; font-weight:600; }
#mp-tabs button.on { color:#03121a; background:linear-gradient(180deg,#5ef0ff,#21c8e6); border-color:#21c8e6; }
#mp-pane-join.hidden, #mp-pane-create.hidden { display:none; }

#mp-rooms { max-height:38vh; overflow-y:auto; border:1px solid #16283a; background:#04080f; }
#mp-rooms::-webkit-scrollbar { width:6px; }
#mp-rooms::-webkit-scrollbar-thumb { background:#1d3b55; }
.mp-room { display:grid; grid-template-columns:1fr auto auto; gap:10px; align-items:center;
  padding:10px 12px; border-bottom:1px solid #0e1c2b; cursor:pointer; transition:background .12s; }
.mp-room:last-child { border-bottom:0; }
.mp-room:hover { background:rgba(33,230,255,.07); }
.mp-room.full { opacity:.45; cursor:not-allowed; }
.mp-room .rn { font-size:13px; color:#d6eeff; letter-spacing:.04em;
  white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.mp-room .rn small { display:block; font-size:10px; color:#4e6d87; letter-spacing:.1em; margin-top:2px; }
.mp-room .rmap { font-size:11px; color:#21e6ff; letter-spacing:.1em; white-space:nowrap; }
.mp-room .rcnt { font-size:12px; color:#8fb8cf; font-variant-numeric:tabular-nums; white-space:nowrap; }
.mp-room .rcnt b { color:#eaf6ff; }
.mp-room .lock { color:#ffc23d; font-size:11px; }
#mp-empty { padding:22px 12px; text-align:center; font-size:12px; color:#42607a; letter-spacing:.1em; }
#mp-key-prompt { margin-top:10px; padding:10px 12px; border:1px solid #2b4a63; background:#060d18; }
#mp-key-prompt.hidden { display:none; }
#mp-key-prompt .kp-title { font-size:11px; color:#ffc23d; letter-spacing:.08em; margin-bottom:6px; }
#mp-key-prompt .kp-row { display:flex; gap:6px; }
#mp-join-key { flex:1; padding:8px 10px; font-size:13px; color:#eaf6ff;
  background:#04080f; border:1px solid #1d3b55; outline:none; }
#mp-join-key:focus { border-color:#21e6ff; }
#mp-join-key-go, #mp-join-key-cancel { padding:8px 14px; font-size:12px; letter-spacing:.12em; cursor:pointer; }
#mp-join-key-go { color:#03121a; background:linear-gradient(180deg,#5ef0ff,#21c8e6); border:0; font-weight:700; }
#mp-join-key-cancel { color:#8fb8cf; background:transparent; border:1px solid #1d3b55; }

#mp-create-form label { margin-top:10px; }
#mp-room-name, #mp-room-map, #mp-room-key {
  width:100%; padding:10px 12px; font-size:14px; color:#eaf6ff;
  background:#060c14; border:1px solid #1d3b55; outline:none; letter-spacing:.04em; }
#mp-room-name:focus, #mp-room-map:focus, #mp-room-key:focus {
  border-color:#21e6ff; box-shadow:0 0 0 3px rgba(33,230,255,.10); }
#mp-room-map { appearance:none; cursor:pointer; }
#mp-create-go { width:100%; margin-top:16px; padding:12px; font-size:14px; letter-spacing:.2em;
  color:#03121a; background:linear-gradient(180deg,#5ef0ff,#21c8e6); border:0; cursor:pointer; font-weight:700; }
#mp-create-go:hover { filter:brightness(1.08); }
#mp-create-go:disabled { filter:grayscale(.7) brightness(.7); cursor:default; }
#mp-refresh { margin-top:10px; width:100%; padding:8px; font-size:11px; letter-spacing:.16em;
  color:#6d8fac; background:transparent; border:1px solid #1d3b55; cursor:pointer; }
#mp-refresh:hover { color:#21e6ff; border-color:#21e6ff; }
#mp-back { margin-top:12px; width:100%; padding:8px; font-size:11px; letter-spacing:.12em;
  color:#5c7b95; background:transparent; border:1px solid transparent; cursor:pointer; }
#mp-back:hover { color:#21e6ff; border-color:rgba(33,230,255,.3); }

/* 状态条 */
#mp-hud { position:absolute; top:64px; right:26px; display:flex; gap:14px; align-items:center;
  font-size:11px; letter-spacing:.14em; color:#7fb6cc; text-shadow:0 1px 3px #000; }
#mp-hud b { color:#eaf6ff; font-weight:600; }
#mp-ping.warn { color:#ffc23d; }
#mp-ping.bad { color:#ff5a72; }
#mp-hud .dot { width:7px; height:7px; border-radius:50%; background:#35f0a0; box-shadow:0 0 8px #35f0a0; }
#mp-hud .dot.off { background:#ff5a72; box-shadow:0 0 8px #ff5a72; }

/* 记分板 */
#mp-board { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%);
  width:min(680px,92vw); border:1px solid #1d3b55; background:rgba(5,9,16,.94);
  box-shadow:0 24px 80px rgba(0,0,0,.75); display:none; }
#mp-board.on { display:block; }
#mp-board .hd { padding:14px 18px; border-bottom:1px solid #12293c; font-size:12px;
  letter-spacing:.22em; color:#21e6ff; display:flex; justify-content:space-between; }
#mp-board table { width:100%; border-collapse:collapse; font-size:13px; }
#mp-board th { text-align:left; padding:8px 18px; font-size:10px; letter-spacing:.18em;
  color:#4d6a83; font-weight:500; border-bottom:1px solid #0e2233; }
#mp-board td { padding:9px 18px; color:#c6dcea; border-bottom:1px solid rgba(18,41,60,.5); }
#mp-board tr.me td { color:#21e6ff; background:rgba(33,230,255,.05); }
#mp-board tr.dead td { color:#5b7488; }
#mp-board .num { text-align:right; font-variant-numeric:tabular-nums; }

/* 击杀提示 */
#mp-feed { position:absolute; right:26px; top:96px; display:flex; flex-direction:column;
  gap:6px; align-items:flex-end; }
#mp-feed .row { font-size:12px; letter-spacing:.06em; color:#c6dcea;
  background:rgba(6,12,20,.72); border-right:2px solid #21e6ff; padding:5px 10px;
  animation:mpfeed .18s ease-out; }
#mp-feed .row .k { color:#ffd166; }
#mp-feed .row .v { color:#ff6b8a; }
@keyframes mpfeed { from { opacity:0; transform:translateX(12px); } to { opacity:1; transform:none; } }

/* 受伤方向提示 */
#mp-dmgdir { position:absolute; inset:0; pointer-events:none; }

/* 死亡遮罩里的复活倒计时由原 HUD 提供，这里只补一句联机提示 */
#mp-respawn { position:absolute; left:50%; bottom:22%; transform:translateX(-50%);
  font-size:12px; letter-spacing:.18em; color:#8fb4c8; display:none; }
/* 死亡回顾（伤害明细） */
#mp-recap { position:absolute; inset:0; display:none; align-items:center; justify-content:center;
  background:radial-gradient(circle at 50% 45%, rgba(4,8,14,.55), rgba(2,4,9,.80)); }
#mp-recap.on { display:flex; }
#mp-recap.on .card { pointer-events:auto; }
#mp-recap .card { width:min(560px,92vw); }

#mp-recap .hd { display:flex; align-items:center; gap:10px; margin-bottom:10px;
  font-size:11px; letter-spacing:.2em; color:#9fb6c6; }
#mp-recap .acts { display:flex; align-items:center; gap:10px; margin-top:12px; }
#mp-recap .acts .sp { flex:1; }
#mp-recap .acts button { min-width:104px; padding:9px 18px; font-size:12px; letter-spacing:.22em;
  background:rgba(20,34,48,.92); color:#9fd8f0; border:1px solid #2b4a63; border-radius:3px;
  cursor:pointer; font-family:inherit; }
#mp-recap .acts button:hover { background:rgba(32,54,74,.98); color:#d8f4ff; border-color:#4a7d9e; }
#mp-recap .acts button.primary { background:linear-gradient(180deg,#ff375f,#c31743); color:#fff;
  border-color:#ff5a78; text-shadow:0 0 12px rgba(255,80,120,.8); }
#mp-recap .acts button.primary:hover { background:linear-gradient(180deg,#ff4a70,#d81b4d); }
#mp-recap .hd .bar { flex:1; height:1px; background:linear-gradient(90deg,transparent,#2a4a63,transparent); }
#mp-recap .hd .key { color:#ff8fa8; }

#mp-recap .hero { padding:10px 18px 10px; border:1px solid #ff3b5c;
  background:linear-gradient(180deg, rgba(58,8,18,.94), rgba(24,4,9,.94));
  box-shadow:0 0 0 1px rgba(255,59,92,.16) inset, 0 18px 50px rgba(0,0,0,.65); }
#mp-recap .hero .row1 { display:flex; align-items:flex-start; }
#mp-recap .hero .lbl { font-size:10px; letter-spacing:.26em; color:#ff8fa8; margin-bottom:2px; }
#mp-recap .hero .big { font-size:50px; line-height:1; font-weight:800; color:#ff2d4e;
  font-variant-numeric:tabular-nums; text-shadow:0 0 26px rgba(255,45,78,.5); }
#mp-recap .hero .wep { margin-left:auto; text-align:right; padding-top:2px; }
#mp-recap .hero .wep .wname { display:block; margin-top:3px; font-size:11px;
  letter-spacing:.16em; color:#ffb3c2; }
#mp-recap .hero .wep .glyph { width:74px; height:26px; color:#ff5a72; }
#mp-recap .hero .wep img.glyph { filter: brightness(0) invert(1) drop-shadow(0 0 8px rgba(255,90,114,.5)); }
#mp-recap .hero .sub { margin-top:8px; padding-top:7px; font-size:12px; letter-spacing:.04em;
  color:#ffb3c2; border-top:1px solid rgba(255,90,120,.28); }
#mp-recap .hero .sub b { color:#fff; font-weight:600; }

#mp-recap .rows { margin-top:8px; display:flex; flex-direction:column; gap:3px;
  max-height:46vh; overflow:hidden; }
#mp-recap .row { display:flex; align-items:center; gap:12px; padding:6px 12px;
  background:linear-gradient(90deg, rgba(12,20,30,.94), rgba(8,13,20,.88));
  border:1px solid #16293a; border-left:3px solid #2a4a63;
  font-size:13px; color:#b9d2e2; }
#mp-recap .row.in { border-left-color:#ff5a72; }
#mp-recap .row.out { border-left-color:#21e6ff; }
#mp-recap .row.sel { border-color:#ff3b5c;
  background:linear-gradient(90deg, rgba(62,10,20,.96), rgba(28,6,12,.92)); color:#ffd7de; }
#mp-recap .row .n { min-width:54px; text-align:right; font-size:17px; font-weight:700;
  color:#ff5a72; font-variant-numeric:tabular-nums; }
#mp-recap .row.out .n { color:#5ef0ff; }
#mp-recap .row .tag { font-size:10px; letter-spacing:.14em; color:#6b8ea6; }
#mp-recap .row .who { margin-left:auto; color:#9dbcce; font-size:12px; }
#mp-recap .row .hs { font-size:10px; color:#ffd166; letter-spacing:.1em; }
#mp-recap .glyph { width:54px; height:20px; flex:0 0 auto; opacity:.92; }
  /* 官方图标是深灰剪影 PNG：翻成纯白再叠色，暗底上才看得清 */
  #mp-recap img.glyph { filter: brightness(0) invert(1) drop-shadow(0 0 6px rgba(120,220,255,.35)); opacity:.95; }

#mp-recap .foot { margin-top:10px; text-align:center; font-size:11px;
  letter-spacing:.16em; color:#5d7b93; }
#mp-recap .foot .k { color:#8fb4c8; }
`;

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

/** 房名/昵称是玩家输入，插进 innerHTML 前必须转义 */
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

export class MPUI {
  constructor() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    const wrap = el('div');
    wrap.id = 'mp-wrap';

    // 状态条
    const hud = el('div');
    hud.id = 'mp-hud';
    hud.innerHTML = `
      <span><span class="dot off" id="mp-dot"></span></span>
      <span>延迟 <b id="mp-ping">--</b> ms</span>
      <span>在线 <b id="mp-count">0</b></span>
      <span>击杀 <b id="mp-kills">0</b></span>
      <span>死亡 <b id="mp-deaths">0</b></span>
      <span style="color:#456278">TAB 记分板</span>
    `;

    // 击杀提示
    const feed = el('div');
    feed.id = 'mp-feed';

    // 复活提示
    const respawn = el('div');
    respawn.id = 'mp-respawn';
    respawn.textContent = '等待重新投放…';

    // 记分板
    const board = el('div');
    board.id = 'mp-board';
    board.innerHTML = `
      <div class="hd"><span>NEON//DIVE — 局域网</span><span id="mp-board-info"></span></div>
      <table>
        <thead><tr>
          <th>玩家</th><th class="num">击杀</th><th class="num">死亡</th>
          <th class="num">延迟</th><th>状态</th>
        </tr></thead>
        <tbody id="mp-board-body"></tbody>
      </table>
    `;

    // 死亡回顾
    const recap = el('div');
    recap.id = 'mp-recap';
    recap.innerHTML = `
      <div class="card">
        <div class="hd">
          <span>❯</span><span class="key">← →</span><span>上一个 / 下一个 伤害记录</span>
          <span class="bar"></span><span id="mp-recap-count"></span>
        </div>
        <div class="hero">
          <div class="row1">
            <div>
              <div class="lbl">击杀者</div>
              <div class="big" id="mp-recap-total">0</div>
            </div>
            <div class="wep">
              <span id="mp-recap-glyph"></span>
              <span class="wname" id="mp-recap-wname"></span>
            </div>
          </div>
          <div class="sub" id="mp-recap-sub"></div>
        </div>
        <div class="rows" id="mp-recap-rows"></div>
        <div class="foot" id="mp-recap-foot"></div>
        <div class="acts">
          <button id="mp-recap-respawn" class="primary">恢 复</button>
          <span class="sp"></span>
          <button id="mp-recap-settings">设 置</button>
        </div>
      </div>
    `;

    // 连接面板
    const connect = el('div');
    connect.id = 'mp-connect';
    connect.innerHTML = `
      <div id="mp-card">
        <h1>NEON<em>//</em>DIVE <span style="font-size:12px;letter-spacing:.2em;color:#456278">LAN</span></h1>
        <p class="sub">联机大厅 · 创建或加入一个房间</p>
        <label for="mp-name">昵称</label>
        <input id="mp-name" maxlength="16" autocomplete="off" spellcheck="false" />

        <div id="mp-tabs">
          <button type="button" data-tab="join" class="on">加入房间</button>
          <button type="button" data-tab="create">创建房间</button>
        </div>

        <div id="mp-pane-join">
          <div id="mp-rooms"><div id="mp-empty">正在读取房间列表…</div></div>
          <div id="mp-key-prompt" class="hidden">
            <div class="kp-title" id="mp-key-title">输入房间口令</div>
            <div class="kp-row">
              <input id="mp-join-key" maxlength="32" autocomplete="off" spellcheck="false" placeholder="请输入该房间口令" />
              <button type="button" id="mp-join-key-go">进 入</button>
              <button type="button" id="mp-join-key-cancel">取 消</button>
            </div>
          </div>
          <button type="button" id="mp-refresh">刷 新</button>
        </div>

        <div id="mp-pane-create" class="hidden">
          <div id="mp-create-form">
            <label for="mp-room-name">房间名</label>
            <input id="mp-room-name" maxlength="24" autocomplete="off" spellcheck="false" placeholder="留空则自动命名" />
            <label for="mp-room-map">地图</label>
            <select id="mp-room-map">
              <option value="city">无限城</option>
              <option value="arena">竞技场</option>
              <option value="harbor">黄昏港湾</option>
            </select>
            <label for="mp-room-key">房间口令（可选，留空则公开）</label>
            <input id="mp-room-key" maxlength="32" autocomplete="off" spellcheck="false" />
          </div>
          <button type="button" id="mp-create-go">创建并进入</button>
        </div>

        <div id="mp-msg"></div>
        <div id="mp-addr"></div>
        <button type="button" id="mp-back">← 返回模式选择 <span style="opacity:.55">ESC</span></button>
      </div>
    `;

    wrap.append(hud, feed, respawn, board, recap, connect);
    document.body.appendChild(wrap);

    this.wrap = wrap;
    this.connectPanel = connect;
    this.nameInput = connect.querySelector('#mp-name');
    this.roomsEl = connect.querySelector('#mp-rooms');
    this.keyPromptEl = connect.querySelector('#mp-key-prompt');
    this.keyTitleEl = connect.querySelector('#mp-key-title');
    this.joinKeyInput = connect.querySelector('#mp-join-key');
    this.joinKeyGoBtn = connect.querySelector('#mp-join-key-go');
    this.joinKeyCancelBtn = connect.querySelector('#mp-join-key-cancel');
    this._pendingLockedRoom = null;
    this.refreshBtn = connect.querySelector('#mp-refresh');
    this.createBtn = connect.querySelector('#mp-create-go');
    this.roomNameInput = connect.querySelector('#mp-room-name');
    this.mapSelect = connect.querySelector('#mp-room-map');
    this.roomKeyInput = connect.querySelector('#mp-room-key');
    this.tabBtns = [...connect.querySelectorAll('#mp-tabs button')];
    this.paneJoin = connect.querySelector('#mp-pane-join');
    this.paneCreate = connect.querySelector('#mp-pane-create');
    this.msgEl = connect.querySelector('#mp-msg');
    this.addrEl = connect.querySelector('#mp-addr');
    this.backBtn = connect.querySelector('#mp-back');

    this.pingEl = hud.querySelector('#mp-ping');
    this.countEl = hud.querySelector('#mp-count');
    this.killsEl = hud.querySelector('#mp-kills');
    this.deathsEl = hud.querySelector('#mp-deaths');
    this.dotEl = hud.querySelector('#mp-dot');
    this.feedEl = feed;
    this.boardEl = board;
    this.boardBody = board.querySelector('#mp-board-body');
    this.boardInfo = board.querySelector('#mp-board-info');
    this.respawnEl = respawn;
    this.recapEl = recap;
    this.recapTotal = recap.querySelector('#mp-recap-total');
    this.recapGlyph = recap.querySelector('#mp-recap-glyph');
    this.recapWName = recap.querySelector('#mp-recap-wname');
    this.recapSub = recap.querySelector('#mp-recap-sub');
    this.recapRows = recap.querySelector('#mp-recap-rows');
    this.recapFoot = recap.querySelector('#mp-recap-foot');
    this.recapCount = recap.querySelector('#mp-recap-count');
    // 回放面板必须自己接住鼠标：否则点击穿透到 canvas，触发 pointer-lock 把浏览器卡死
    recap.style.pointerEvents = 'none';
    const cardEl = recap.querySelector('.card');
    if (cardEl) { cardEl.style.pointerEvents = 'auto'; }   // __recapClickable
    this.btnRespawn = recap.querySelector('#mp-recap-respawn');
    this.btnSettings = recap.querySelector('#mp-recap-settings');
    this.onRespawn = null;          // 由 boot-mp 注入：发 C2S.RESPAWN_REQ
    this.btnRespawn?.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      this.btnRespawn.blur();
      try { this.onRespawn?.(); } catch { /* 忽略 */ }
    });
    this.btnSettings?.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      this.btnSettings.blur();
      try {
        window.__settingsUI?.open?.();
        document.getElementById('settingsScreen')?.classList.remove('hidden');
      } catch { /* 面板未就绪 */ }
    });    this._recap = null;
    this._recapSel = 0;

    // 死亡回顾期间劫持方向键（捕获阶段，避免被游戏移动逻辑吃掉）
    window.addEventListener('keydown', (e) => {
      if (!this.recapEl.classList.contains('on')) return;
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault(); e.stopPropagation();
        this.recapStep(-1);
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault(); e.stopPropagation();
        this.recapStep(1);
      }
    }, true);

    const saved = localStorage.getItem('mp.name') || '';
    this.nameInput.value = saved;

    this.addrEl.textContent = location.host;
    this._feedRows = [];
    this._boardOn = false;
  }

  onConnect(fn) {
    this._connectFn = fn;

    // ---- 标签页切换：加入 / 创建 ----
    const setTab = (name) => {
      for (const b of this.tabBtns) b.classList.toggle('on', b.dataset.tab === name);
      this.paneJoin.classList.toggle('hidden', name !== 'join');
      this.paneCreate.classList.toggle('hidden', name !== 'create');
      if (name === 'join') refreshRooms();
    };
    for (const b of this.tabBtns) {
      b.addEventListener('click', (e) => { e.preventDefault(); setTab(b.dataset.tab); });
    }

    // ---- 房间列表 ----
    // 走 HTTP 而不是 WebSocket：还没进房间时不该先占一条 WS 连接。
    const renderRooms = (data) => {
      const list = (data && data.rooms) || [];
      // 轮询每 3 秒来一次，内容没变就别重建 DOM ——
      // 否则正在点的那一行会在按下和抬起之间被换掉。
      const sig = JSON.stringify(list);
      if (sig === this._roomsSig) return;
      this._roomsSig = sig;
      if (!list.length) {
        this.roomsEl.innerHTML = '<div id="mp-empty">还没有房间，去「创建房间」开一间</div>';
        return;
      }
      this.roomsEl.innerHTML = list.map((r) => {
        const full = r.players >= r.max;
        const cls = 'mp-room' + (full ? ' full' : '');
        const sub = r.locked ? '需要口令' : '公开房间';
        return '<div class="' + cls + '" data-rid="' + esc(r.id) + '" data-locked="' + (r.locked ? '1' : '0') + '" data-rname="' + esc(r.name) + '">'
          + '<div class="rn">' + esc(r.name) + '<small>' + sub + '</small></div>'
          + '<div class="rmap">' + esc(r.mapLabel || r.mapId) + '</div>'
          + '<div class="rcnt"><b>' + r.players + '</b>/' + r.max + '</div>'
          + '</div>';
      }).join('');
    };

    const refreshRooms = async () => {
      try {
        const res = await fetch('rooms', { cache: 'no-store' });
        if (res.ok) renderRooms(await res.json());
      } catch { /* 服务端没起也不该把整个界面拖垮 */ }
    };
    this._refreshRooms = refreshRooms;

    // 3 秒轮询，只在面板可见时拉
    const poll = () => {
      if (!this.connectPanel.classList.contains('hidden')) refreshRooms();
      this._pollTimer = setTimeout(poll, 3000);
    };
    setTimeout(() => { refreshRooms(); poll(); }, 60);

    if (this.refreshBtn) {
      this.refreshBtn.addEventListener('click', (e) => { e.preventDefault(); refreshRooms(); });
    }

    if (this.backBtn) {
      this.backBtn.addEventListener('click', (e) => { e.preventDefault(); this.backToMode(); });
    }

    // ---- 进入（创建 / 加入共用） ----
    const enter = (opts, label) => {
      if (this._connecting) return;
      const name = (this.nameInput && this.nameInput.value.trim()) || '玩家';
      try { localStorage.setItem('mp.name', name); } catch { /* 隐私模式 */ }
      this._connecting = true;
      if (this.createBtn) this.createBtn.disabled = true;
      this.setMsg(label || '正在进入…');
      try {
        this._connectFn(name, opts);
      } catch (e) {
        this._connecting = false;
        if (this.createBtn) this.createBtn.disabled = false;
        this.setMsg('进入失败：' + ((e && e.message) || e));
        console.error('[mp] 进入异常', e);
      }
    };
    this._enter = enter;

    const hideKeyPrompt = () => {
      this._pendingLockedRoom = null;
      if (this.keyPromptEl) this.keyPromptEl.classList.add('hidden');
      if (this.joinKeyInput) this.joinKeyInput.value = '';
    };
    const submitLockedRoom = () => {
      if (!this._pendingLockedRoom) return;
      const roomId = this._pendingLockedRoom.id;
      const roomKey = (this.joinKeyInput && this.joinKeyInput.value || '').trim();
      if (!roomKey) {
        this.setMsg('请输入房间口令');
        this.joinKeyInput?.focus();
        return;
      }
      hideKeyPrompt();
      enter({ mode: 'join', roomId, roomKey }, '正在验证房间口令…');
    };
    if (this.joinKeyGoBtn) this.joinKeyGoBtn.addEventListener('click', (e) => { e.preventDefault(); submitLockedRoom(); });
    if (this.joinKeyCancelBtn) this.joinKeyCancelBtn.addEventListener('click', (e) => { e.preventDefault(); hideKeyPrompt(); });

    // 点房间行就加入（带口令的房间先展开内联口令输入框，避免口令为空被拒）
    this.roomsEl.addEventListener('click', (e) => {
      const el = e.target && e.target.closest ? e.target.closest('.mp-room') : null;
      if (!el || el.classList.contains('full')) return;
      if (el.dataset.locked === '1') {
        this._pendingLockedRoom = { id: el.dataset.rid, name: el.dataset.rname || el.dataset.rid };
        if (this.keyTitleEl) this.keyTitleEl.textContent = `输入「${this._pendingLockedRoom.name}」的房间口令`;
        if (this.keyPromptEl) this.keyPromptEl.classList.remove('hidden');
        if (this.joinKeyInput) { this.joinKeyInput.value = ''; this.joinKeyInput.focus(); }
        this.setMsg('');
        return;
      }
      hideKeyPrompt();
      enter({ mode: 'join', roomId: el.dataset.rid }, '正在加入房间…');
    });

    // 创建并进入
    if (this.createBtn) {
      this.createBtn.addEventListener('click', (e) => {
        e.preventDefault();
        enter({
          mode: 'create',
          roomName: (this.roomNameInput && this.roomNameInput.value || '').trim(),
          mapId: (this.mapSelect && this.mapSelect.value) || 'city',
          roomKey: (this.roomKeyInput && this.roomKeyInput.value || '').trim(),
        }, '正在创建房间…');
      });
    }

    // 昵称回车 = 加入第一间可进的房（跟老流程手感一致）
    if (!this._delegated) {
      this._delegated = true;
      document.addEventListener('keydown', (e) => {
        // 大厅里按 ESC 回模式选择。正在输入时只退焦，避免手滑丢掉已填内容。
        if (e.key === 'Escape') {
          if (this.connectPanel.classList.contains('hidden')) return;
          const ae = document.activeElement;
          if (ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) {
            e.preventDefault();
            ae.blur();
            return;
          }
          e.preventDefault();
          this.backToMode();
          return;
        }
        if (e.key === 'Enter' && e.target && e.target.id === 'mp-join-key') {
          e.preventDefault();
          submitLockedRoom();
          return;
        }
        if (e.key === 'Enter' && e.target && (e.target.id === 'mp-name' || e.target.id === 'mp-room-name' || e.target.id === 'mp-room-key')) {
          e.preventDefault();
          const first = this.roomsEl && this.roomsEl.querySelector('.mp-room:not(.full)[data-locked="0"]');
          if (e.target.id === 'mp-name' && first) this._enter({ mode: 'join', roomId: first.dataset.rid }, '正在加入房间…');
          else if (this.createBtn) this.createBtn.click();
        }
      }, true);
    }
  }

  setMsg(t, ok = false) {
    this.msgEl.textContent = t || '';
    this.msgEl.style.color = ok ? '#35f0a0' : '#ff8fa8';
  }

  hideConnect() {
    this.connectPanel.classList.add('hidden');
  }

  /** 回到「单人 / 联机」选择界面。只清模式记忆，口令保留（不必重输）。 */
  backToMode() {
    // 入口层是 localStorage + sessionStorage 双写，这里也要双清，
    // 并同步清理地址栏残留的 ?map / ?mp / ?solo / ?reset（保留访问口令 ?k=）。
    for (const k of ['mp.mode', 'mp.map', 'mp.pending']) {
      try { localStorage.removeItem(k); } catch { /* ignore */ }
      try { sessionStorage.removeItem(k); } catch { /* ignore */ }
    }
    try {
      const u = new URL(location.href);
      for (const p of ['mp', 'solo', 'map', 'reset']) u.searchParams.delete(p);
      location.href = u.pathname + (u.search || '');
      return;
    } catch { /* fallback */ }
    location.reload();
  }

  showConnect() {
    this.connectPanel.classList.remove('hidden');
    this._connecting = false;
    if (this.createBtn) this.createBtn.disabled = false;
    if (this._refreshRooms) this._refreshRooms();
  }

  setConnected(v) {
    this.dotEl.classList.toggle('off', !v);
  }

  setPing(ms) {
    this.pingEl.textContent = ms > 0 ? ms : '--';
    this.pingEl.classList.toggle('warn', ms >= 80 && ms < 150);
    this.pingEl.classList.toggle('bad', ms >= 150);
  }

  setCount(n) { this.countEl.textContent = n; }
  setScore(kills, deaths) { this.killsEl.textContent = kills; this.deathsEl.textContent = deaths; }

  feed(killer, victim, weapon) {
    const row = el('div', 'row');
    row.innerHTML = `<span class="k">${escapeHtml(killer)}</span>`
      + (weapon ? `<span style="color:#6b8ea6"> · ${escapeHtml(weapon)}</span>` : '')
      + ` <span style="color:#456278">▸</span> <span class="v">${escapeHtml(victim)}</span>`;
    this.feedEl.appendChild(row);
    this._feedRows.push(row);
    while (this._feedRows.length > 5) {
      const r = this._feedRows.shift();
      if (r && r.parentNode) r.parentNode.removeChild(r);
    }
    setTimeout(() => {
      if (row.parentNode) row.parentNode.removeChild(row);
      const i = this._feedRows.indexOf(row);
      if (i >= 0) this._feedRows.splice(i, 1);
    }, 6000);
  }

  toggleBoard(v) {
    this._boardOn = v == null ? !this._boardOn : !!v;
    this.boardEl.classList.toggle('on', this._boardOn);
    return this._boardOn;
  }

  renderBoard(rows, myId) {
    const sorted = [...rows].sort((a, b) => (b.kills - a.kills) || (a.deaths - b.deaths));
    this.boardBody.innerHTML = sorted.map((r) => {
      const me = r.id === myId;
      const dead = !r.alive;
      const status = dead ? '<span style="color:#ff6b8a">阵亡</span>'
        : r.ping > 150 ? '<span style="color:#ff6b8a">卡顿</span>'
          : '<span style="color:#35f0a0">在线</span>';
      return `<tr class="${me ? 'me' : ''} ${dead ? 'dead' : ''}">`
        + `<td>${escapeHtml(r.name)}${me ? ' <span style="color:#21e6ff">（你）</span>' : ''}</td>`
        + `<td class="num">${r.kills}</td>`
        + `<td class="num">${r.deaths}</td>`
        + `<td class="num">${r.ping || '--'}</td>`
        + `<td>${status}</td></tr>`;
    }).join('');
    this.boardInfo.textContent = `${rows.length} 人在线`;
  }

  setWaitingRespawn(v, secs) {
    this.respawnEl.classList.toggle('on', !!v);
    if (v) this.respawnEl.textContent = secs > 0 ? `等待重新投放… ${secs.toFixed(1)}s` : '等待重新投放…';
  }

  // ------------------------------------------------------------ 死亡回顾
  showRecap(data) {
    if (!data || !Array.isArray(data.entries) || !data.entries.length) {
      this.hideRecap();
      return;
    }
    this._recap = data;
    this._lastRecap = data;
    this._recapSel = data.entries.length - 1;   // 默认选中最后一发（致命一击）
    this._renderRecap();
    this.recapEl.classList.add('on');
  }

  hideRecap() {
    this.recapEl.classList.remove('on');
    this._recap = null;
  }

  /** 重新展示上一份回顾（调试/回放用） */
  replayLastRecap() {
    if (this._lastRecap) this.showRecap(this._lastRecap);
  }

  recapStep(d) {
    const n = (this._recap && this._recap.entries) ? this._recap.entries.length : 0;
    if (!n) return;
    this._recapSel = Math.max(0, Math.min(n - 1, this._recapSel + d));
    this._renderRecap();
  }

  _renderRecap() {
    const d = this._recap;
    if (!d) return;
    this.recapTotal.textContent = d.totalDmg;
    this.recapGlyph.innerHTML = weaponGlyph(d.weapon || '');
    this.recapWName.textContent = weaponLabel(d.weapon || '');
    this.recapSub.innerHTML = `受到 <b>${escapeHtml(d.killer)}</b> 的 <b>${d.totalHits}</b> 次攻击`;
    this.recapCount.textContent = `${this._recapSel + 1} / ${d.entries.length}`;

    // 只渲染窗口内的行，保证选中项始终可见且不出现被裁的半行
    const MAXR = 8;
    const n = d.entries.length;
    const start = Math.max(0, Math.min(Math.max(0, n - MAXR), this._recapSel - Math.floor(MAXR / 2)));

    this.recapRows.innerHTML = d.entries.slice(start, start + MAXR).map((e, i) => {
      const idx = start + i;
      const sel = idx === this._recapSel ? ' sel' : '';
      const out = e.dir === 'out';
      const dir = out ? 'out' : 'in';
      const tag = out ? '命中' : '受到';
      const who = out ? `目标 ${escapeHtml(e.name)}` : `来自 ${escapeHtml(e.name)}`;
      const hs = e.head ? '<span class="hs">爆头</span>' : '';
      return `<div class="row ${dir}${sel}">${weaponGlyph(e.wpn)}`
        + `<span class="n">${e.dmg}</span>`
        + `<span class="tag">${tag}</span>${hs}`
        + `<span class="who">${who}</span></div>`;
    }).join('');

    const hidden = n - Math.min(n, MAXR);
    this.recapFoot.innerHTML = '<span class="k">← →</span> 切换 · 重新投放后自动关闭'
      + (hidden > 0 ? ` · 仅显示最近 ${MAXR} 发（共 ${n}）` : '');
  }
}

/** 武器显示名 */
export function weaponLabel(id) {
  switch (id) {
    case 'ar': return 'R-99';
    case 'smg': return 'NEMESIS';
    case 'shotgun': return 'PEACEKEEPER';
    case 'sniper': return 'KRABER';
    case 'laser': return 'CHARGERIFLE';
    case 'prowler': return 'PROWLER';
    case 'havoc': return 'HAVOC';
    case 'knife': return '传家宝';
    case 'fall': return '坠落';
    default: return '未知武器';
  }
}

/** 武器剪影：优先用 assets/icons/<id>.png（真图标），没有就退回内置 SVG */
export function weaponGlyph(wpn) {
  const id = String(wpn || 'ar').toLowerCase();
  const ok = (typeof window !== 'undefined' && window.__iconOk) || {};
  const png = ok[id] ? `assets/icons/${id}.png` : null;
  if (png) {
    return `<img class="glyph" src="${png}" alt="" draggable="false" `
      + 'style="object-fit:contain;filter:drop-shadow(0 0 6px rgba(255,90,114,.45))">';
  }
  const open = '<svg class="glyph" viewBox="0 0 54 20" fill="currentColor" aria-hidden="true">';
  const close = '</svg>';
  switch (wpn) {
    case 'smg':
      return open + '<rect x="8" y="7" width="24" height="5" rx="1"/>'
        + '<rect x="32" y="8" width="12" height="3"/>'
        + '<rect x="4" y="8" width="5" height="4"/>'
        + '<rect x="15" y="12" width="5" height="7"/>' + close;
    case 'shotgun':
      return open + '<rect x="4" y="8" width="22" height="4" rx="1"/>'
        + '<rect x="26" y="6" width="22" height="3"/>'
        + '<rect x="26" y="11" width="18" height="2" opacity=".7"/>'
        + '<rect x="8" y="12" width="6" height="4"/>' + close;
    case 'sniper':
      return open + '<rect x="6" y="9" width="18" height="4" rx="1"/>'
        + '<rect x="24" y="9" width="26" height="2.4"/>'
        + '<rect x="16" y="4" width="14" height="3" rx="1"/>'
        + '<rect x="22" y="4" width="2" height="5"/>'
        + '<rect x="10" y="13" width="5" height="4"/>' + close;
    case 'laser':
      return open + '<rect x="8" y="6" width="26" height="7" rx="2"/>'
        + '<rect x="34" y="8" width="14" height="3" rx="1"/>'
        + '<rect x="12" y="8" width="16" height="1.6" opacity=".55"/>'
        + '<rect x="14" y="13" width="5" height="4"/>' + close;
    case 'prowler':
      return open + '<rect x="10" y="6" width="26" height="6" rx="1.5"/>'
        + '<rect x="36" y="7.5" width="9" height="3"/>'
        + '<rect x="18" y="12" width="6" height="6" rx="1"/>'
        + '<rect x="18" y="4" width="6" height="2" opacity=".75"/>' + close;
    case 'havoc':
      return open + '<rect x="6" y="7" width="28" height="5.5" rx="1"/>'
        + '<rect x="34" y="7.8" width="15" height="3.2"/>'
        + '<rect x="15" y="4" width="10" height="2.6" rx="1"/>'
        + '<rect x="19" y="12.5" width="5" height="5.5"/>' + close;
    case 'knife':
      return open + '<path d="M8 13 L30 5 L46 5 L30 12 Z"/>'
        + '<rect x="4" y="12" width="9" height="3" rx="1"/>' + close;
    case 'fall':
      return open + '<path d="M27 3 L36 12 L30 12 L30 17 L24 17 L24 12 L18 12 Z"/>' + close;
    default: // ar / rifle
      return open + '<rect x="6" y="7" width="28" height="5" rx="1"/>'
        + '<rect x="34" y="8" width="14" height="3"/>'
        + '<rect x="2" y="8" width="5" height="4"/>'
        + '<rect x="17" y="12" width="5" height="6"/>'
        + '<rect x="25" y="12" width="4" height="4" opacity=".8"/>' + close;
  }
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
