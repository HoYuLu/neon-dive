// 无依赖 WebSocket 服务端（RFC 6455 子集）
// 只实现游戏需要的部分：文本帧、分片、ping/pong、close。
// 刻意不引第三方包，和项目「零依赖静态服务器」的风格保持一致。
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 1 << 20;          // 单帧上限 1MB，防滥用

const OP = {
  CONT: 0x0,
  TEXT: 0x1,
  BIN: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
};

/** 服务端 → 客户端的帧（不加掩码） */
function encodeFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x80 | opcode;    // FIN + opcode
  return Buffer.concat([header, payload]);
}

export class WsConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.alive = true;
    this.closed = false;
    this._buf = Buffer.alloc(0);
    this._fragOp = 0;
    this._fragParts = [];
    this._fragLen = 0;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('error', () => this._teardown());
    socket.on('close', () => this._teardown());
    // 心跳：服务端定时发 ping，靠协议层 pong 判活（浏览器网络栈自动回，不受页面节流影响）
    this._pong = true;
    this.lastPongAt = Date.now();
  }

  send(obj) {
    if (this.closed) return;
    const data = typeof obj === 'string' ? obj : JSON.stringify(obj);
    try {
      this.socket.write(encodeFrame(OP.TEXT, Buffer.from(data, 'utf8')));
    } catch {
      this._teardown();
    }
  }

  ping() {
    if (this.closed) return;
    try { this.socket.write(encodeFrame(OP.PING, Buffer.alloc(0))); } catch { this._teardown(); }
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    this.closeCode = code;
    this.closeReason = reason;
    const buf = Buffer.alloc(2 + Buffer.byteLength(reason));
    buf.writeUInt16BE(code, 0);
    buf.write(reason, 2, 'utf8');
    try { this.socket.write(encodeFrame(OP.CLOSE, buf)); } catch { /* ignore */ }
    this._teardown();
  }

  _teardown() {
    if (this.closed) return;
    this.closed = true;
    this.alive = false;
    try { this.socket.destroy(); } catch { /* ignore */ }
    this.emit('close');
  }

  _onData(chunk) {
    if (this.closed) return;
    this._buf = this._buf.length ? Buffer.concat([this._buf, chunk]) : chunk;

    // 一个 TCP 包里可能有多帧，循环直到不够一整帧
    for (;;) {
      const buf = this._buf;
      if (buf.length < 2) return;

      const fin = (buf[0] & 0x80) !== 0;
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        const big = buf.readBigUInt64BE(2);
        if (big > BigInt(MAX_PAYLOAD)) { this.close(1009, 'too big'); return; }
        len = Number(big);
        offset = 10;
      }
      if (len > MAX_PAYLOAD) { this.close(1009, 'too big'); return; }

      let mask = null;
      if (masked) {
        if (buf.length < offset + 4) return;
        mask = buf.subarray(offset, offset + 4);
        offset += 4;
      }
      if (buf.length < offset + len) return;

      let payload = buf.subarray(offset, offset + len);
      this._buf = buf.subarray(offset + len);
      if (masked) {
        const out = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
        payload = out;
      }

      // ---- 控制帧（不能分片，长度 <=125）----
      if (opcode === OP.CLOSE) { this.close(1000, ''); return; }
      if (opcode === OP.PING) {
        try { this.socket.write(encodeFrame(OP.PONG, payload)); } catch { this._teardown(); }
        continue;
      }
      if (opcode === OP.PONG) { this._pong = true; this.lastPongAt = Date.now(); continue; }

      // ---- 数据帧（可能分片）----
      if (opcode === OP.TEXT || opcode === OP.BIN) {
        if (this._fragParts.length) { this.close(1002, 'frag overlap'); return; }
        if (fin) {
          this._emitText(payload);
        } else {
          this._fragOp = opcode;
          this._fragParts = [payload];
          this._fragLen = payload.length;
        }
        continue;
      }
      if (opcode === OP.CONT) {
        if (!this._fragParts.length) { this.close(1002, 'stray cont'); return; }
        this._fragLen += payload.length;
        if (this._fragLen > MAX_PAYLOAD) { this.close(1009, 'too big'); return; }
        this._fragParts.push(payload);
        if (fin) {
          const whole = Buffer.concat(this._fragParts);
          this._fragParts = [];
          this._fragLen = 0;
          this._emitText(whole);
        }
        continue;
      }
      // 未知 opcode：忽略
    }
  }

  _emitText(payload) {
    let text;
    try { text = payload.toString('utf8'); } catch { return; }
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    this.emit('message', msg);
  }
}

/**
 * 把 upgrade 请求升级成 WebSocket。
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:net').Socket} socket
 * @returns {WsConnection|null}
 */
export function acceptUpgrade(req, socket) {
  const key = req.headers['sec-websocket-key'];
  const upgrade = (req.headers['upgrade'] || '').toLowerCase();
  if (!key || upgrade !== 'websocket') {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return null;
  }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n'
    + 'Upgrade: websocket\r\n'
    + 'Connection: Upgrade\r\n'
    + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  socket.setNoDelay(true);
  return new WsConnection(socket);
}
