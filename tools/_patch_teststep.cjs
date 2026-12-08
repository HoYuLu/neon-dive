// 加 __mp.testStep()：从控制台直接触发真实 stepSound（含全部探针），不依赖第二名玩家
const fs = require('fs');
const p = 'mp/boot-mp.js';
let t = fs.readFileSync(p, 'utf8');
if (!/testStep:/.test(t)) {
  const anchor = '    requestRespawn,';
  const add = [
    '    requestRespawn,',
    '    /** 诊断：在相机右前方 1m 触发一次真实脚步（走 stepSound 全链路） */',
    '    testStep: () => {',
    '      const c = camera.position;',
    '      stepSound(\'step\', [c.x + 1, c.y - 1, c.z]);',
    '      return { calls: dbg.calls, pathA: dbg.pathA, pathBuf: dbg.pathBuf, obj: dbg.audioObj, state: dbg.ctxState, master: dbg.masterGain };',
    '    },',
  ].join('\n');
  t = t.replace(anchor, add);
  fs.writeFileSync(p, t, 'utf8');
  console.log('testStep added:', /testStep:/.test(t));
} else {
  console.log('already has testStep');
}
