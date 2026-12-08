(async () => {
  const mp = window.__mp;
  if (!mp) return JSON.stringify({ mp: null });
  const R = {};

  // 统计 1 秒内 net.send 的调用
  const net = mp.net;
  const orig = net.send.bind(net);
  let sends = 0;
  const kinds = {};
  net.send = (o) => {
    sends++;
    kinds[o.t] = (kinds[o.t] || 0) + 1;
    return orig(o);
  };

  const f0 = window.__demoStats.frames;
  const tick0 = window.__mpTicks || 0;
  await new Promise((r) => setTimeout(r, 1000));
  const f1 = window.__demoStats.frames;

  net.send = orig;

  const p = window.__demo?.player;
  R.id = mp.id;
  R.connected = net.connected;
  R.handlesRespawn = mp.handlesRespawn;
  R.framesPerSec = f1 - f0;
  R.sendsPerSec = sends;
  R.sendKinds = kinds;
  R.playerState = p ? p.state : null;
  R.playerDead = p ? p.dead : null;
  R.remotes = mp.remotes.size;
  R.started = window.__demoStats.started;

  // 手动调一次 update 看是否报错
  try {
    mp.update(1 / 60);
    R.manualUpdate = 'ok';
  } catch (e) {
    R.manualUpdate = String(e);
  }

  return JSON.stringify(R, null, 2);
})()
