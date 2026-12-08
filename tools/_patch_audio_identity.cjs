// 关键怀疑：boot-mp 里的 `audio` 可能是旧引用（模块被重复加载/上下文被重建），
// 用它建节点不报错但不是正在发声的那个对象。改成每次实时从 window.__demo 取。
const fs = require('fs');
const p = 'mp/boot-mp.js';
let t = fs.readFileSync(p, 'utf8');
if (!/dbg\.audioSame/.test(t)) {
  const probe = '    dbg.audioReady = !!(audio && audio.ready);';
  const add = [
    '    {',
    '      const live = (window.__demo && window.__demo.audio) || null;',
    '      dbg.audioSame = !!live && live === audio;',
    '      dbg.ctxSame = !!live && !!audio && live.ctx === audio.ctx;',
    '      dbg.ctxState = audio && audio.ctx ? audio.ctx.state : null;',
    '      dbg.ctxTime = audio && audio.ctx ? +audio.ctx.currentTime.toFixed(2) : null;',
    '      dbg.masterGain = (live && live.master) ? +live.master.gain.value.toFixed(2) : null;',
    '      if (live && live !== audio) { audio = live; dbg.audioSwapped = true; }',
    '    }',
  ].join('\n');
  t = t.replace(probe, probe + '\n' + add);
  fs.writeFileSync(p, t, 'utf8');
  console.log('probe inserted:', /dbg\.audioSame/.test(t));
} else {
  console.log('already patched');
}
