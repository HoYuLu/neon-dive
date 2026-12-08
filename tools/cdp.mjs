#!/usr/bin/env node
// 极简 CDP 驱动器：连到现有 headless Chrome，在页面里执行 JS 并取回结果。
// 用法:
//   node tools/cdp.mjs "<javascript 表达式>"
//   node tools/cdp.mjs --file probe.js     从文件读取表达式
//
// 环境变量:
//   CDP_PORT   调试端口，默认自动探测
//   CDP_URL    页面 URL 匹配子串，默认 127.0.0.1:5173

import { readFileSync } from 'node:fs';

const PORT = process.env.CDP_PORT || '49926';
const MATCH = process.env.CDP_URL || '127.0.0.1:5173';

async function listTargets() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return r.json();
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = (e) => reject(new Error('ws error: ' + e.message));
  });
}

let nextId = 1;
function call(ws, method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const onMsg = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id !== id) return;
      ws.removeEventListener('message', onMsg);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => reject(new Error(`timeout: ${method}`)), 60000);
  });
}

async function main() {
  const args = process.argv.slice(2);
  let expr;
  if (args[0] === '--file') {
    expr = readFileSync(args[1], 'utf8');
  } else {
    expr = args.join(' ');
  }
  if (!expr) {
    console.error('用法: node tools/cdp.mjs "<js 表达式>"');
    process.exit(2);
  }

  const targets = await listTargets();
  const page = targets.find((t) => t.type === 'page' && t.url.includes(MATCH));
  if (!page) {
    console.error('没找到匹配页面。现有 target:');
    for (const t of targets) console.error(`  [${t.type}] ${t.url}`);
    process.exit(1);
  }

  const ws = await connect(page.webSocketDebuggerUrl);
  await call(ws, 'Runtime.enable');

  const res = await call(ws, 'Runtime.evaluate', {
    expression: expr,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });

  if (res.exceptionDetails) {
    console.error('页面异常:');
    console.error(JSON.stringify(res.exceptionDetails, null, 2));
    ws.close();
    process.exit(1);
  }

  const v = res.result.value;
  if (typeof v === 'string') console.log(v);
  else console.log(JSON.stringify(v, null, 2));
  ws.close();
}

main().catch((e) => { console.error('失败:', e.message); process.exit(1); });
