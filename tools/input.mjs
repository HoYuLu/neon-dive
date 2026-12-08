// 真·输入驱动：通过 CDP Input.dispatchKeyEvent / dispatchMouseEvent 发送「受信任」事件，
// 这跟合成 KeyboardEvent 不同 —— 游戏里的 keydown 监听会正常收到。
//
// 用法:
//   node tools/input.mjs key Digit3           按下并松开一个键
//   node tools/input.mjs key KeyV hold 300    按住 300ms
//   node tools/input.mjs click 640 400 left   在页面坐标点击（会先移动再按）
//   node tools/input.mjs mousedown 640 400
//   node tools/input.mjs eval "expr"
//   node tools/input.mjs console             打印已收集的控制台（含报错）
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = process.env.CDP_PORT || '49926';
const MATCH = process.env.CDP_URL || '127.0.0.1:5180';

const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
const page = list.find((t) => t.type === 'page' && t.url.includes(MATCH));
if (!page) { console.error('没找到匹配页面'); process.exit(1); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const waiting = new Map();
const logs = [];

ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled') {
    logs.push(`[${m.params.type}] ${(m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')}`);
  }
  if (m.method === 'Runtime.exceptionThrown') {
    const e = m.params.exceptionDetails;
    logs.push(`[EXCEPTION] ${e.text} ${e.exception?.description || ''}`);
  }
});

const send = (method, params = {}) => new Promise((res) => {
  const i = ++id;
  waiting.set(i, res);
  ws.send(JSON.stringify({ id: i, method, params }));
});

await new Promise((r) => ws.addEventListener('open', r, { once: true }));
await send('Runtime.enable');

const KEYMAP = {
  Digit1: { key: '1', code: 'Digit1', vk: 49 }, Digit2: { key: '2', code: 'Digit2', vk: 50 },
  Digit3: { key: '3', code: 'Digit3', vk: 51 }, KeyQ: { key: 'q', code: 'KeyQ', vk: 81 },
  KeyV: { key: 'v', code: 'KeyV', vk: 86 }, KeyR: { key: 'r', code: 'KeyR', vk: 82 },
  KeyF: { key: 'f', code: 'KeyF', vk: 70 }, KeyW: { key: 'w', code: 'KeyW', vk: 87 },
  ShiftLeft: { key: 'Shift', code: 'ShiftLeft', vk: 16 }, Space: { key: ' ', code: 'Space', vk: 32 },
};

async function keyDown(name) {
  const k = KEYMAP[name] || { key: name, code: name, vk: 0 };
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: k.vk, code: k.code, key: k.key });
}
async function keyUp(name) {
  const k = KEYMAP[name] || { key: name, code: name, vk: 0 };
  await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: k.vk, code: k.code, key: k.key });
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'key') {
  const [name, mode, ms] = rest;
  await keyDown(name);
  if (mode === 'hold') await sleep(Number(ms) || 200);
  await keyUp(name);
  console.log(`key ${name} ${mode || 'tap'}`);
} else if (cmd === 'click' || cmd === 'mousedown') {
  const [x, y, button = 'left'] = rest;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: +x, y: +y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: +x, y: +y, button, clickCount: 1 });
  if (cmd === 'click') await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: +x, y: +y, button, clickCount: 1 });
  console.log(`${cmd} ${x},${y} ${button}`);
} else if (cmd === 'eval') {
  const r = await send('Runtime.evaluate', { expression: rest.join(' '), returnByValue: true, awaitPromise: true });
  console.log(typeof r.result?.result?.value === 'string' ? r.result.result.value
    : JSON.stringify(r.result?.result?.value ?? r.result, null, 1));
} else if (cmd === 'console') {
  await sleep(150);
  console.log(logs.slice(-40).join('\n') || '(空)');
}
ws.close();
