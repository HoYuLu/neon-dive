(async () => {
  const mp = window.__mp;
  if (!mp) return JSON.stringify({ mp: null });
  const ids = [...mp.remotes.keys()];
  if (!ids.length) return JSON.stringify({ err: 'no remote' });

  for (let i = 0; i < 12; i++) {
    for (const id of ids) mp.net.send({ t: 'hit', target: id, dmg: 25, head: false });
    await new Promise((r) => setTimeout(r, 60));
  }
  await new Promise((r) => setTimeout(r, 400));

  const r0 = [...mp.remotes.values()].map((r) => ({ id: r.id, hp: r.hp, shield: r.shield, alive: r.alive, visible: r.root.visible }));
  return JSON.stringify({ phase: 'afterKill', myId: mp.id, remotes: r0 }, null, 2);
})()
