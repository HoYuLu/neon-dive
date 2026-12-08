// 修复：上一次 pwsh 里 `$1` 被展开成空串，把 `function stepSound(kind, pos) {` 头部吃掉了
const fs = require('fs');
const p = 'mp/boot-mp.js';
let t = fs.readFileSync(p, 'utf8');

const probe = '    dbg.audioReady = !!(audio && audio.ready);';
const idx = t.indexOf(probe);
if (idx < 0) {
  console.log('未找到探针，无法定位');
} else {
  const before = t.slice(Math.max(0, idx - 200), idx);
  console.log('--- 前文 ---');
  console.log(before);
  // 若探针前没有函数头，补回来
  const head = '  function stepSound(kind, pos) {';
  if (!/function stepSound\(kind, pos\) \{/.test(before)) {
    const startOfProbe = t.lastIndexOf('\n', idx - 1) + 1;
    t = t.slice(0, startOfProbe) + head + '\n' + t.slice(startOfProbe);
    fs.writeFileSync(p, t, 'utf8');
    console.log('已补回函数头');
  } else {
    console.log('函数头存在，无需修');
  }
}
