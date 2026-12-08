// 只保留 audio.footstep()（游戏原声脚步），删掉合成/媒体/缓冲三条路径
const fs = require('fs');
const p = 'mp/boot-mp.js';
let t = fs.readFileSync(p, 'utf8');

const start = t.indexOf('function stepSound(kind, pos) {');
if (start < 0) { console.log('未找到 stepSound'); process.exit(1); }

// 花括号配对找函数结束
let i = t.indexOf('{', start), depth = 0, end = -1;
for (; i < t.length; i++) {
  if (t[i] === '{') depth++;
  else if (t[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
}
if (end < 0) { console.log('花括号未闭合'); process.exit(1); }

const body = [
  'function stepSound(kind, pos) {',
  '    const ac = audio && audio.ctx;',
  '    if (!ac) return;',
  '    const cam = camera.position;',
  '    const dist = Math.hypot(pos[0] - cam.x, pos[1] - cam.y, pos[2] - cam.z);',
  '    dbg.lastDist = +dist.toFixed(1);',
  '    if (!Number.isFinite(dist)) { dbg.distBad = (dbg.distBad || 0) + 1; return; }',
  '    dbg.calls++;',
  '    if (dist > 120) { dbg.gated++; return; }',
  '    dbg.played++;',
  '    // 只用游戏自己的脚步声（与离线版一致）：不叠任何合成音 / 采样 / 媒体元素',
  '    try {',
  "      if (kind === 'slide') (audio.slide || audio.footstep)?.call(audio, true);",
  '      else audio.footstep?.(true);',
  '      dbg.pathA = true;',
  '    } catch (e) { dbg.lastErr = String(e); }',
  '  }',
].join('\n');

t = t.slice(0, start) + body + t.slice(end);
fs.writeFileSync(p, t, 'utf8');
console.log('stepSound 已精简为单一音源');
