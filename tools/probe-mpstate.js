(() => {
  const mp = window.__mp;
  if (!mp) return JSON.stringify({ mp: null });
  const d = window.__demo;
  const p = d?.player;
  const remotes = [...mp.remotes.values()].map((r) => ({
    id: r.id,
    name: r.name,
    alive: r.alive,
    visible: r.root.visible,
    inScene: !!r.root.parent,
    pos: [+r.pos.x.toFixed(1), +r.pos.y.toFixed(1), +r.pos.z.toFixed(1)],
    hp: r.hp,
    shield: r.shield,
    buf: r._buf.length,
    rootPos: [+r.root.position.x.toFixed(1), +r.root.position.y.toFixed(1), +r.root.position.z.toFixed(1)],
  }));
  return JSON.stringify({
    myId: mp.id,
    connected: mp.net.connected,
    rtt: mp.net.rtt,
    myPos: p ? [+p.pos.x.toFixed(1), +p.pos.y.toFixed(1), +p.pos.z.toFixed(1)] : null,
    myHp: p ? Math.round(p.hp) : null,
    myShield: p ? Math.round(p.shield) : null,
    weaponsTargets: d?.weapons?.enemies?.length ?? null,
    remotes,
  }, null, 2);
})()
