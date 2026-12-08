// 1) 修复「恢复」按钮：boot-mp 从未给 ui.onRespawn 赋值
// 2) 脚步加第三条路径：直接用已解码的 samples 缓冲（和开枪同源数据）
const fs = require('fs');
const p = 'mp/boot-mp.js';
let t = fs.readFileSync(p, 'utf8');
let changed = [];

// ---- 1) 恢复按钮 ----
if (!/ui\.onRespawn\s*=/.test(t)) {
  const anchor = '  // 连接按钮：拿昵称 → 连 WS → 开始上报世界';
  const wire = [
    '  // 死亡界面「恢复」：点一下即用这个手势恢复游戏（关开始界面/重新锁指针），再请求复活',
    '  ui.onRespawn = () => {',
    '    try { window.__demo && window.__demo.start && window.__demo.start(); } catch (e) { /* ignore */ }',
    '    requestRespawn();',
    '  };',
    '',
  ].join('\n');
  if (t.includes(anchor)) {
    t = t.replace(anchor, wire + anchor);
    changed.push('onRespawn');
  }
}

// ---- 2) 第三条路径：samples 缓冲 ----
const probe = '    dbg.played++;';
if (!/dbg\.pathBuf/.test(t)) {
  const extra = [
    probe,
    '    // 路径 C：直接用已解码的 samples 缓冲（与开枪同源），绕开 footstep 内部逻辑',
    "    try {",
    "      const acx = audio && audio.ctx;",
    "      const buf = audio && audio.samples && (audio.samples.get(kind === 'slide' ? 'shot_smg' : 'shot_ar'));",
    '      if (acx && buf) {',
    '        const src = acx.createBufferSource(); src.buffer = buf; src.playbackRate.value = kind === \'slide\' ? 1.6 : 2.4;',
    '        const g = acx.createGain(); g.gain.value = Math.max(0.05, Math.min(0.8, 12 / Math.max(2, dist)));',
    '        src.connect(g); if (audio.dry) g.connect(audio.dry); g.connect(acx.destination);',
    '        src.start(0); src.stop(0.18); dbg.pathBuf = true;',
    '      } else { dbg.pathBufErr = buf ? "noctx" : "nosample"; }',
    '    } catch (e) { dbg.pathBufErr = String(e); }',
  ].join('\n');
  t = t.replace(probe, extra);
  changed.push('pathBuf');
}

fs.writeFileSync(p, t, 'utf8');
console.log('patched:', changed.join(', ') || 'none');
