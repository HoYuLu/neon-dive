(async () => {
  const mp = window.__mp;
  if (!mp) return JSON.stringify({ mp: null });
  const ids = [...mp.remotes.keys()];
  if (!ids.length) return JSON.stringify({ err: 'no remote', myId: mp.id });
  // 一次性打满：6 发 × 40 = 240 > 100 护甲 + 100 血
  for (const id of ids) {
    for (let i = 0; i < 6; i++) mp.net.send({ t: 'hit', target: id, dmg: 40, head: false });
  }
  await new Promise((r) => setTimeout(r, 250));
  const r = [...mp.remotes.values()].map((x) => ({ id: x.id, hp: x.hp, alive: x.alive }));
  return JSON.stringify({ myId: mp.id, target: ids, now: r }, null, 2);
})()
