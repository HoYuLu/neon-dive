(async () => {
  const mp = window.__mp;
  const d = window.__demo;
  const p = d?.player;
  const deathEl = document.getElementById('death') || document.getElementById('deathScreen');
  const rows = [];
  const t0 = performance.now();

  for (let i = 0; i < 70; i++) {
    rows.push({
      at: Math.round(performance.now() - t0),
      hp: p ? Math.round(p.hp) : null,
      shield: p ? Math.round(p.shield) : null,
      dead: p ? p.dead : null,
      pos: p ? [+p.pos.x.toFixed(1), +p.pos.y.toFixed(1), +p.pos.z.toFixed(1)] : null,
      deathVisible: deathEl ? !deathEl.classList.contains('hidden') : null,
    });
    await new Promise((r) => setTimeout(r, 100));
  }

  // 只保留状态发生变化的采样点
  const changed = [];
  let prev = null;
  for (const r of rows) {
    const key = `${r.hp}|${r.shield}|${r.dead}|${r.deathVisible}|${r.pos.join(',')}`;
    if (key !== prev) { changed.push(r); prev = key; }
  }
  return JSON.stringify({ total: rows.length, changed }, null, 2);
})()
