// 联机验收（全量）：血条/碎甲/服务端弹丸/复活距离/配枪锁/死亡模型刷新
(() => {
  const d = window.__demo;
  const p = d.player;
  const mp = window.__mp;
  const acc = {};
  window.__acc = acc;

  const now = () => performance.now();
  const rs = () => [...mp.remotes.values()];

  // ---------- 1. 血条 / 设置项 ----------
  const shEl = document.getElementById('shieldfill');
  acc.hud = {
    shieldBar: !!shEl,
    shieldWidth: shEl ? shEl.style.width : null,
    hp: Math.round(p.hp),
    shield: Math.round(p.shield),
  };
  acc.settings = { ballisticsSelectRemoved: !document.getElementById('sBallistics') };

  // ---------- 2. 血条只在命中后显示 ----------
  const r0 = rs()[0];
  acc.hpBar = { beforeHit: r0 ? !!(r0._hpFill && r0._hpFill.visible) : null };
  if (r0) {
    r0.shield = 120;            // 给足护甲，先打不破
    r0.hp = 100;
    r0.hpShowUntil = 0;
    if (r0._hpFill) r0._hpFill.visible = false;
    const res = r0.takeDamage(20, false, null);
    acc.hpBar.afterHit = !!(r0._hpFill && r0._hpFill.visible);
    acc.hpBar.type = res && res.type;
    acc.hpBar.shieldLeft = Math.round(r0.shield);
  }

  // ---------- 3. 碎甲：onBreak（音效 + 4s 快速换弹） ----------
  if (r0) {
    r0.shield = 4;
    const fb = d.weapons.fastReloadUntil || 0;
    const res = r0.takeDamage(30, false, null);
    acc.break = {
      type: res && res.type,
      fastReloadArmed: (d.weapons.fastReloadUntil || 0) > now(),
      changed: (d.weapons.fastReloadUntil || 0) !== fb,
      shieldAfter: Math.round(r0.shield),
    };
  }

  // ---------- 4. 配枪锁定（存活时） ----------
  const l1 = document.getElementById('sLoad1');
  acc.loadoutAlive = { disabled: l1 ? l1.disabled : null };

  // ---------- 5. 复活点 ≤50m ----------
  if (mp.pickSpawnPoint && r0) {
    const ds = [];
    for (let i = 0; i < 40; i++) {
      const s = mp.pickSpawnPoint();
      ds.push(Math.round(Math.min(...rs().filter((r) => r.alive)
        .map((r) => Math.hypot(s.x - r.pos.x, s.z - r.pos.z)))));
    }
    acc.spawn = { over50: ds.filter((v) => v > 50).length, min: Math.min(...ds), max: Math.max(...ds) };
  }

  // ---------- 6. 服务端完整弹丸：直接发 fire，看对方护甲 ----------
  if (r0 && mp.net && mp.net.connected) {
    r0.shield = 100; r0.hp = 100;
    p.pos.set(r0.pos.x, r0.pos.y, r0.pos.z + 6);
    const o = [p.pos.x, p.pos.y + 1.5, p.pos.z];
    acc.fire = { before: Math.round(r0.shield) };
    for (let i = 0; i < 4; i++) mp.net.send({ t: 'fire', o, d: [0, 0, -1], wpn: 'ar' });
    setTimeout(() => {
      acc.fire.after = Math.round(r0.shield);
      acc.fire.damaged = acc.fire.before - acc.fire.after > 0;
      window.__acc = acc;
    }, 450);
  }

  // ---------- 7. 死亡 → 立即收模型 + 解锁配枪；复活 → 套用配枪 ----------
  acc.deathFlow = {};
  setTimeout(() => {
    mp.net.send({ t: 'suicide' });
    setTimeout(() => {
      acc.deathFlow.dead = !!p.dead;
      acc.deathFlow.viewModelHidden = !d.weapons.viewModelRoot.visible;
      acc.deathFlow.loadoutUnlocked = l1 ? !l1.disabled : null;
      window.__acc = acc;
      setTimeout(() => {
        acc.deathFlow.revived = !p.dead;
        acc.deathFlow.viewModelVisible = d.weapons.viewModelRoot.visible;
        acc.deathFlow.loadoutRelocked = l1 ? l1.disabled : null;
        window.__acc = acc;
      }, 3600);
    }, 250);
  }, 900);

  return JSON.stringify({ staged: true, remotes: rs().length, id: mp.id });
})()
