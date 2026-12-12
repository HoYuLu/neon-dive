// 浏览器端 WebSocket 客户端：自动重连 + 心跳测延迟
import { C2S, S2C } from '../net/protocol.mjs';

export class NetClient {
  constructor(opts = {}) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.url = opts.url || `${proto}//${location.host}/ws`;
    this.ws = null;
    this.id = 0;
    this.name = '';
    this.rtt = 0;
    this.connected = false;
    this.ver = 0;
    this._handlers = new Map();
    this._queue = [];
    this._retry = 400;
    this._retryTimer = 0;
    this._pingTimer = 0;
    this._manualClose = false;
    this._lastPingSent = 0;
    /** 房间偏好：重连时原样重发，掉线回来还能回到同一间房 */
    this.roomOpts = null;
    // 服务端设了 MP_PASSWORD 时，口令会随首帧一起发送（与入口层双写对齐）。
    let savedKey = '';
    try { savedKey = localStorage.getItem('mp.key') || ''; } catch { /* ignore */ }
    if (!savedKey) { try { savedKey = sessionStorage.getItem('mp.key') || ''; } catch { /* ignore */ } }
    this.key = opts.key != null
      ? opts.key
      : (new URLSearchParams(location.search).get('k') || savedKey);
  }

  on(type, fn) {
    let set = this._handlers.get(type);
    if (!set) { set = new Set(); this._handlers.set(type, set); }
    set.add(fn);
    return () => set.delete(fn);
  }

  /** 首帧：按房间偏好决定是建房、进指定房，还是走旧的自动加入 */
  _joinMessage() {
    const base = { name: this.name, ver: 1, key: this.key };
    const r = this.roomOpts;
    if (!r) return { t: C2S.JOIN, ...base };
    if (r.mode === 'create') {
      return {
        t: C2S.CREATE_ROOM, ...base,
        roomName: r.roomName || '',
        mapId: r.mapId || 'city',
        roomKey: r.roomKey || '',
      };
    }
    return { t: C2S.JOIN_ROOM, ...base, roomId: r.roomId || '', roomKey: r.roomKey || '' };
  }

  _emit(type, data) {
    const set = this._handlers.get(type);
    if (set) for (const fn of set) { try { fn(data); } catch (e) { console.error('[mp] handler', type, e); } }
    const any = this._handlers.get('*');
    if (any) for (const fn of any) { try { fn({ t: type, data }); } catch { /* ignore */ } }
  }

  connect(name, roomOpts) {
    this.name = name || this.name || '玩家';
    if (roomOpts !== undefined) this.roomOpts = roomOpts;
    this._manualClose = false;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;

    let ws;
    try { ws = new WebSocket(this.url); } catch (e) {
      console.warn('[mp] WebSocket 创建失败', e);
      this._scheduleRetry();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.connected = true;
      ws.send(JSON.stringify(this._joinMessage()));
      for (const m of this._queue) ws.send(m);
      this._queue.length = 0;
      this._startPing();
      this._emit('open');
    };

    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (!m || typeof m.t !== 'string') return;
      if (m.t === S2C.WELCOME) {
        // 只有真正进房成功才清零退避；被拒绝（口令/满员）时保持退避，
        // 否则会以 400ms 的频率无限重连刷爆服务端。
        this._retry = 400;
        this.id = m.id;
        this.ver = m.ver || 0;
        this.spawnIdx = m.spawnIdx || 0;
        this.tickMs = m.tickMs || 50;
        this.spawnCount = m.spawnCount || 0;
      } else if (m.t === S2C.PONG) {
        const rtt = Math.max(1, Math.round(performance.now() - (this._lastPingSent || performance.now())));
        this.rtt = this.rtt ? Math.round(this.rtt * 0.7 + rtt * 0.3) : rtt;
        this._emit('pong', this.rtt);
        return;
      }
      this._emit(m.t, m);
    };

    ws.onclose = () => {
      this.connected = false;
      this._stopPing();
      this._emit('close');
      if (!this._manualClose) this._scheduleRetry();
    };

    ws.onerror = () => { /* onclose 会跟着触发 */ };
  }

  _scheduleRetry() {
    clearTimeout(this._retryTimer);
    this._retry = Math.min(Math.round(this._retry * 1.7), 5000);
    this._retryTimer = setTimeout(() => this.connect(this.name), this._retry);
    this._emit('retry', this._retry);
  }

  _startPing() {
    this._stopPing();
    this._pingTimer = setInterval(() => {
      this._lastPingSent = performance.now();
      this.send({ t: C2S.PING, ts: Date.now() });
    }, 1000);
  }

  _stopPing() {
    if (this._pingTimer) { clearInterval(this._pingTimer); this._pingTimer = 0; }
  }

  send(obj) {
    const data = JSON.stringify(obj);
    if (this.ws && this.ws.readyState === 1) this.ws.send(data);
    else if (this._queue.length < 64) this._queue.push(data);
  }

  close() {
    this._manualClose = true;
    this._stopPing();
    clearTimeout(this._retryTimer);
    if (this.ws) { try { this.ws.close(); } catch { /* ignore */ } }
  }
}
