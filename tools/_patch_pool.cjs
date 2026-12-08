// 一次性补丁：把每步 new Audio() 换成常驻元素池（未引用的媒体元素会被 GC，play() resolve 了也会瞬间静音）
const fs = require('fs');
const p = 'mp/boot-mp.js';
let t = fs.readFileSync(p, 'utf8');

const pool = [
  '  // 常驻媒体元素池：未被引用的 Audio 元素会被 GC，play() 已 resolve 也会立刻静音',
  '  const stepPool = [];',
  '  let stepPoolIdx = 0;',
  '  function stepEl() {',
  '    if (!stepPool.length) {',
  "      for (let i = 0; i < 8; i++) { const el = new Audio('./assets/audio/melee_stick.mp3'); el.preload = 'auto'; stepPool.push(el); }",
  '    }',
  '    stepPoolIdx = (stepPoolIdx + 1) % stepPool.length;',
  '    return stepPool[stepPoolIdx];',
  '  }',
  '',
].join('\n');

if (!/function stepEl/.test(t)) {
  t = t.replace('  function stepSound(kind, pos) {', pool + '  function stepSound(kind, pos) {');
}
t = t.split("const a = new Audio('./assets/audio/melee_stick.mp3');").join('const a = stepEl();');
t = t.split("a.playbackRate = kind === 'slide' ? 0.8 : 1.25;").join("try { a.currentTime = 0; } catch (e) {}\n      a.playbackRate = kind === 'slide' ? 0.8 : 1.25;");

fs.writeFileSync(p, t, 'utf8');
console.log('stepEl defined:', /function stepEl/.test(t));
console.log('uses stepEl:', /const a = stepEl\(\);/.test(t));
console.log('pool size line:', /for \(let i = 0; i < 8/.test(t));
