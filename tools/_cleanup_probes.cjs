// 收尾清理：去掉 dbg 探针、testStep/testOsc、调试日志，只留干净的 stepSound
const fs = require('fs');
const p = 'mp/boot-mp.js';
let t = fs.readFileSync(p, 'utf8');
const done = [];

// 1) stepSound 精简版（无探针）
const start = t.indexOf('function stepSound(kind, pos) {');
if (start >= 0) {
  let i = t.indexOf('{', start), depth = 0, end = -1;
  for (; i < t.length; i++) {
    if (t[i] === '{') depth++;
    else if (t[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  const clean = [
    'function stepSound(kind, pos) {',
    '    const ac = audio && audio.ctx;',
    '    if (!ac) return;',
    '    const cam = camera.position;',
    '    const dist = Math.hypot(pos[0] - cam.x, pos[1] - cam.y, pos[2] - cam.z);',
    '    if (!Number.isFinite(dist) || dist > 120) return;',
    '    // 只用游戏自己的脚步声（与离线版一致），不叠任何合成音/采样/媒体元素',
    "    if (kind === 'slide') (audio.slide || audio.footstep)?.call(audio, true);",
    '    else audio.footstep?.(true);',
    '  }',
  ].join('\n');
  t = t.slice(0, start) + clean + t.slice(end);
  done.push('stepSound cleaned');
}

// 2) 移除 testStep / testOsc / audioDbg 导出项
t = t.replace(/\n\s*\/\*\*[^*]*\*\/\n\s*testStep:[\s\S]*?\n\s*\},\n/, '\n');
t = t.replace(/\n\s*testStep:[\s\S]*?\n\s*\},\n/, '\n');
t = t.replace(/\n\s*testOsc:[\s\S]*?\n\s*\},\n/, '\n');
t = t.replace(/\n\s*audioDbg:[\s\S]*?\n\s*\},\n/, '\n');

// 3) 删掉残留的 dbg 声明
t = t.replace(/\n\s*const dbg = \{[^}]*\};/, '');

fs.writeFileSync(p, t, 'utf8');
console.log('done:', done.join(' | '));
console.log('残留 testStep/testOsc/audioDbg/dbg:', /testStep|testOsc|audioDbg|const dbg/.test(t));
console.log('残留 stepEl 使用:', (t.match(/stepEl\(\)/g) || []).length);
