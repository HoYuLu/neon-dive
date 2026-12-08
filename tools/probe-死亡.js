(async () => {
  const mp = window.__mp;
  const d = window.__demo;
  const p = d?.player;
  const snap = (tag) => ({
    tag,
    myId: mp?.id,
    hp: p ? Math.round(p.hp) : null,
    shield: p ? Math.round(p.shield) : null,
    dead: p ? p.dead : null,
    pos: p ? [+p.pos.x.toFixed(1), +p.pos.y.toFixed(1), +p.pos.z.toFixed(1)] : null,
    deathShown: document.body.classList.contains('dead') || !document.getElementById('death')?.classList.contains('hidden'),
    remaining: mp?.kills !== undefined ? undefined : undefined,
  });

  const out = [snap('now')];
  await new Promise((r) => setTimeout(r, 1800));
  out.push(snap('t+1.8s'));
  await new Promise((r) => setTimeout(r, 2200));
  out.push(snap('t+4.0s'));
  await new Promise((r) => setTimeout(r, 1200));
  out.push(snap('t+5.2s'));
  return JSON.stringify(out, null, 2);
})()
