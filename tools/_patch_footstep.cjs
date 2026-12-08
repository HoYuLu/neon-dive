// 补丁：stepSound 先走 audio.footstep()（你本机验证过能出声的路径），再叠媒体元素池
const fs = require('fs');
const p = 'mp/boot-mp.js';
let t = fs.readFileSync(p, 'utf8');

if (!/audio\.footstep\?\.\(kind === 'slide'/.test(t)) {
  const anchor = '    const near = Math.max(0.18, Math.min(1, 16 / Math.max(2, dist)));';
  const add = [
    anchor,
    '    // 路径 A：走游戏自己的脚步声（离线版同款，你已确认本机能出声）',
    "    try { if (kind === 'slide') (audio.slide || audio.footstep)?.call(audio, true); else audio.footstep?.(true); dbg.pathA = true; } catch (e) { dbg.lastErr = 'footstep:' + e; }",
  ].join('\n');
  t = t.replace(anchor, add);
}

fs.writeFileSync(p, t, 'utf8');
console.log('pathA inserted:', /dbg\.pathA/.test(t));
