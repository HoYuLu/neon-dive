// stepSound：帧内播放 + 延迟到帧后再播一次（两条都记探针），并加 dist 守卫
const fs = require('fs');
const p = 'mp/boot-mp.js';
let t = fs.readFileSync(p, 'utf8');
const marks = [];

// 1) dist 守卫（NaN 会让 volume 静默失效）
if (!/dbg\.distBad/.test(t)) {
  t = t.replace(
    '    dbg.lastDist = +dist.toFixed(1);',
    [
      '    dbg.lastDist = +dist.toFixed(1);',
      '    if (!Number.isFinite(dist)) { dbg.distBad = (dbg.distBad || 0) + 1; return; }',
    ].join('\n')
  );
  marks.push('distGuard');
}

// 2) 帧外重播（上一版延迟测试时还没修 GC，这版池子已常驻，值得重试）
if (!/dbg\.deferredOK/.test(t)) {
  const anchor = '    // 主路径：HTMLAudioElement（媒体管线，和 WebAudio 图完全独立）';
  const blk = [
    anchor,
    '    // 帧外重播：rAF 帧内启动的播放在某些环境会被吞，排到帧后再播一次',
    '    setTimeout(() => {',
    '      try {',
    '        const a2 = stepEl();',
    '        a2.volume = Math.min(1, 0.9 * near);',
    '        a2.playbackRate = kind === \'slide\' ? 0.8 : 1.25;',
    '        try { a2.currentTime = 0; } catch (e) {}',
    '        a2.play().then(() => { dbg.deferredOK = (dbg.deferredOK || 0) + 1; })',
    '          .catch((e) => { dbg.deferredErr = String((e && e.name) || e); });',
    '      } catch (e) { dbg.deferredErr = String(e); }',
    '    }, 0);',
  ].join('\n');
  t = t.replace(anchor, blk);
  marks.push('deferredReplay');
}

fs.writeFileSync(p, t, 'utf8');
console.log('patched:', marks.join(', ') || 'none');
