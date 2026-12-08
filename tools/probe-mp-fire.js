// 服务端完整弹丸 + 血条即时显示 复测
(() => {
  const d = window.__demo;
  const p = d.player;
  const mp = window.__mp;
  const acc = window.__acc = {};
  const r0 = [...mp.remotes.values()][0];
  if (!r0) return JSON.stringify({ err: 'no remote' });

  r0.shield = 100; r0.hp = 100;
  r0.hpShowUntil = 0;
  if (r0._hpFill) r0._hpFill.visible = false;
  acc.barBefore = !!(r0._hpFill && r0._hpFill.visible);

  p.pos.set(r0.pos.x, r0.pos.y, r0.pos.z + 6);
  p.vel.set(0, 0, 0);

  // 等 250ms 让 20Hz 状态上报把新位置同步到服务端，再开火
  setTimeout(() => {
    const o = [p.pos.x, p.pos.y + 1.5, p.pos.z];
    acc.before = { shield: Math.round(r0.shield), hp: Math.round(r0.hp), serverSeesPos: null };
    for (let i = 0; i < 4; i++) mp.net.send({ t: 'fire', o, d: [0, 0, -1], wpn: 'ar' });
    setTimeout(() => {
      acc.after = { shield: Math.round(r0.shield), hp: Math.round(r0.hp) };
      acc.damaged = acc.before.shield - acc.after.shield > 0;
      window.__acc = acc;
    }, 500);
  }, 260);

  return JSON.stringify({ staged: true, myPos: [p.pos.x, p.pos.y, p.pos.z], targetPos: [r0.pos.x, r0.pos.y, r0.pos.z] });
})()
