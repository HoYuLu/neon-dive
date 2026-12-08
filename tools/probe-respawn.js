// 验收：死亡不自动复活 → 配枪解锁 → 点恢复才复活
(() => {
  const d = window.__demo, mp = window.__mp;
  const acc = window.__acc = { t0: Date.now() };
  mp.net.send({ t: 'suicide' });

  setTimeout(() => {
    acc.dead250ms = { dead: !!d.player.dead, viewModelHidden: !d.weapons.viewModelRoot.visible };
    const l1 = document.getElementById('sLoad1');
    acc.loadout = { disabled: l1 ? l1.disabled : 'no-el' };
    window.__acc = acc;
  }, 250);

  setTimeout(() => {
    acc.stillDeadAt2s = !!d.player.dead;
    acc.revivedAt3s = !d.player.dead;
    window.__acc = acc;
  }, 2200);

  setTimeout(() => {
    acc.stillDeadAt5s = !!d.player.dead;   // 若为 true，说明没自动复活
    window.__acc = acc;
  }, 5000);

  setTimeout(() => {
    const before = !!d.player.dead;
    mp.requestRespawn();
    setTimeout(() => {
      acc.manualRespawn = {
        wasDead: before,
        nowAlive: !d.player.dead,
        viewModelVisible: d.weapons.viewModelRoot.visible,
        loadoutRelocked: (document.getElementById('sLoad1') || {}).disabled,
      };
      window.__acc = acc;
    }, 700);
  }, 5600);

  return JSON.stringify({ started: true });
})()
