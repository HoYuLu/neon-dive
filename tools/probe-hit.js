(async () => {
  const mp = window.__mp;
  if (!mp) return JSON.stringify({ mp: null });
  const ids = [...mp.remotes.keys()];
  if (!ids.length) return JSON.stringify({ err: 'no remote', myId: mp.id });

  const before = [...mp.remotes.values()].map((r) => ({ id: r.id, hp: r.hp, shield: r.shield }));

  // 每 120ms 打一发，共 6 发，模拟连射
  for (let i = 0; i < 6; i++) {
    for (const id of ids) mp.net.send({ t: 'hit', target: id, dmg: 22, head: false });
    await new Promise((r) => setTimeout(r, 120));
  }
  await new Promise((r) => setTimeout(r, 300));

  const after = [...mp.remotes.values()].map((r) => ({ id: r.id, hp: r.hp, shield: r.shield, alive: r.alive }));
  return JSON.stringify({ myId: mp.id, ids, before, after }, null, 2);
})()
