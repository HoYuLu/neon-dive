import * as THREE from 'three';
import { WEAPONS, MOVE } from './config.js';

const waitTime = (ms) => new Promise((res) => setTimeout(res, ms));

/** 模拟一次鼠标键按下/松开，走真实的绑定分发 */
const setAdsSim = (down) => {
  const code = 'Mouse2';
  const canvas = document.getElementById('gl');
  if (down) {
    canvas.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true }));
  } else {
    window.dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true }));
  }
  return code;
};

const clearInput = (input, keys) => {
  for (const k in input) if (typeof input[k] === 'boolean') input[k] = false;
  input.mouseDX = 0;
  input.mouseDY = 0;
  if (keys) keys.clear();
};

const poll = async (fn, timeout = 4000, step = 50) => {
  const t0 = performance.now();
  while (performance.now() - t0 < timeout) {
    if (fn()) return true;
    await waitTime(step);
  }
  return false;
};

/**
 * 运行时自检：走真实输入通道（keys + input 位），验证移动/跑墙/滑铲/射击链路。
 * 结果写入 window.__selftest 并打印 console。
 */
export async function runSelfTest({ player, weapons, enemies, physics, input, keys, audio, hud, binds, settings }) {
  const R = [];
  const add = (name, ok, detail) => {
    R.push({ name, ok: !!ok, detail });
    return ok;
  };

  // ---------- 1. 地面冲刺 ----------
  clearInput(input, keys);
  player.respawn(new THREE.Vector3(0, 0.2, 30), 0);
  await waitTime(200);
  keys.add((binds.forward || [])[0] || 'KeyW');
  input.sprintHeld = true;
  await waitTime(900);
  const sprintSp = player.horizontalSpeed;
  add('sprint-speed', sprintSp > 8.0, `${sprintSp.toFixed(2)} m/s (sprint target ${MOVE.sprintSpeed})`);
  clearInput(input, keys);
  await waitTime(300);

  // ---------- 2. 跳跃高度 ----------
  clearInput(input, keys);
  player.respawn(new THREE.Vector3(0, 0.2, 20), 0);
  await waitTime(250);
  const groundY = player.pos.y;
  input.jumpPressed = true;
  await waitTime(180);
  const leftGround = !player.onGround;
  let peak = player.pos.y;
  for (let i = 0; i < 22; i++) {
    await waitTime(40);
    peak = Math.max(peak, player.pos.y);
  }
  add('jump', leftGround && peak - groundY > 1.0, `rise ${(peak - groundY).toFixed(2)} m (apex ~1.41)`);

  // ---------- 3. 二段跳 ----------
  clearInput(input, keys);
  player.respawn(new THREE.Vector3(0, 0.2, 20), 0);
  await waitTime(250);
  const g2 = player.pos.y;
  input.jumpPressed = true;
  await waitTime(280);
  input.jumpPressed = true;
  await waitTime(120);
  let peak2 = player.pos.y;
  for (let i = 0; i < 24; i++) {
    await waitTime(40);
    peak2 = Math.max(peak2, player.pos.y);
  }
  add('double-jump', peak2 - g2 > 1.85, `rise ${(peak2 - g2).toFixed(2)} m (> 1.41 single jump)`);

  // ---------- 4. 滑铲 ----------
  clearInput(input, keys);
  player.respawn(new THREE.Vector3(0, 0.2, 30), 0);
  await waitTime(200);
  keys.add((binds.forward || [])[0] || 'KeyW');
  input.sprintHeld = true;
  await waitTime(850);
  const preSlide = player.horizontalSpeed;
  input.crouchPressed = true;
  input.crouchHeld = true;
  await waitTime(45);
  const slideState = player.state;
  const slideSp = player.horizontalSpeed;
  add('slide', slideState === 'slide' && slideSp > preSlide,
    `state=${slideState} ${preSlide.toFixed(2)}→${slideSp.toFixed(2)} m/s (hold ${MOVE.slideHoldSpeed})`);
  add('slide-fov', Math.abs(player.fov - player.fovBase) < 0.01, `fov ${player.fov.toFixed(1)} (fixed ${player.fovBase})`);
  add('slide-pose', player.height < MOVE.heightStand - 0.2, `height ${player.height.toFixed(2)}`);
  clearInput(input, keys);
  await waitTime(400);

  // ---------- 5. 跑墙 ----------
  clearInput(input, keys);
  input.fwd = 1;
  input.sprintHeld = true;   // 新机制：W + Shift 贴墙跑，Space 只负责蹬墙跳
  // 当前地图玻璃走廊东墙（x=6.2，z 4..34）固定测试点
  player.respawn(new THREE.Vector3(5.7, 6, 10), -Math.PI / 2);
  player.state = 'air';
  player.onGround = false;
  player.vel.set(0, 0, 6.2);
  player.yaw = -Math.PI / 2;
  const attached = await poll(() => player.state === 'wallrun', 900, 16);
  await waitTime(160);
  add('wallrun', attached, `state=${player.state} speed=${player.horizontalSpeed.toFixed(2)}`);
  const roll = player.camera.rotation.z;
  add('wallrun-camroll', Math.abs(roll) > 0.02, `roll ${(roll * 57.3).toFixed(2)}°`);
  const wallTime = player.wallTimer;

  // ---------- 6. 蹬墙跳 ----------
  const beforeJump = player.horizontalSpeed;
  input.jumpPressed = true;
  await waitTime(180);
  add('wall-jump',
    player.state !== 'wallrun' && player.vel.y > 1 && player.horizontalSpeed > beforeJump * 0.8,
    `state=${player.state} vy=${player.vel.y.toFixed(2)} hs=${beforeJump.toFixed(2)}→${player.horizontalSpeed.toFixed(2)}`);

  // ---------- 7. 射击命中 ----------
  clearInput(input, keys);
  const target = enemies.enemies.find((e) => e.alive) || enemies.enemies[0];
  player.respawn(new THREE.Vector3(0, 2.75, 6), 0);
  await waitTime(160);
  player.yaw = 0;
  player.pitch = -0.12;   // 略微下压，保证打在中部而不是头顶边缘
  target.alive = true;
  target.frozen = true;
  target.respawnTimer = 999;      // 别让死亡重生逻辑把位置顶掉
  target.hp = 50;          // 低血量：5 发内必死，便于验证击杀反馈
  target.shield = 20;
  target.pos.set(0, 2.55, 2);
  target.root.position.copy(target.pos);
  await waitTime(200);
  target.pos.set(0, 2.55, 2);     // 再钉一次，防止 AI 帧覆盖
  target.root.position.copy(target.pos);
  await waitTime(80);
  const hp0 = target.hp;
  const shield0 = target.shield;
  const mag0 = weapons.mag;
  const shots0 = weapons.shots;
  const hits0 = weapons.hits;
  input.fireHeld = true;
  await waitTime(420);
  input.fireHeld = false;
  const dmg = hp0 - target.hp;
  add('shoot-fire', weapons.mag < mag0 && weapons.shots > shots0,
    `mag ${mag0}→${weapons.mag}, shots +${weapons.shots - shots0}`);
  const shieldDrop = shield0 - target.shield;
  const hitDelta = weapons.hits - hits0;
  add('shoot-hit', hitDelta > 0 && (dmg > 0 || shieldDrop > 0),
    `hits +${hitDelta} / shield ${shield0}→${target.shield.toFixed(0)} hp ${hp0}→${target.hp.toFixed(0)}`);
  // 单发精确验证"护甲优先"：30 点伤害全部由护甲吸收，生命不变
  const probe = enemies.enemies.find((e) => e.alive) || target;
  probe.alive = true;
  probe.hp = probe.maxHp;
  probe.shield = probe.maxShield;
  const s0 = probe.shield;
  const h0 = probe.hp;
  probe.takeDamage(30, false, new THREE.Vector3(probe.pos.x, probe.pos.y + 1.2, probe.pos.z));
  add('shield-first', probe.shield === s0 - 30 && probe.hp === h0,
    `单发 30：护甲 ${s0}→${probe.shield}，生命 ${h0}→${probe.hp}`);
  const dmgNodes = document.querySelectorAll('#dmgLayer .dmg').length;
  add('damage-number', dmgNodes > 0, `${dmgNodes} 个跳字元素`);
  const skullNodes = document.querySelectorAll('#killSkulls span').length;
  add('score-kill-feedback', hud.score > 0 && skullNodes > 0,
    `score=${hud.score} skulls=${skullNodes}`);

  // ---------- 8. 后坐力 ----------
  add('recoil', Math.abs(weapons.recoilPitch) + Math.abs(weapons.kick) > 0.0005,
    `pitch ${(weapons.recoilPitch * 57.3).toFixed(2)}° kick ${weapons.kick.toFixed(3)}`);

  // ---------- 9. 扩散 ----------
  add('spread-bloom', weapons.spread > weapons.def.adsSpread,
    `spread ${weapons.spread.toFixed(2)}° (ads base ${weapons.def.adsSpread})`);

  // ---------- 10. ADS ----------
  input.adsHeld = true;
  await waitTime(320);
  add('ads', weapons.adsT > 0.9 && Math.abs(player.camera.fov - weapons.def.adsFov) < 3,
    `adsT=${weapons.adsT.toFixed(2)} fov=${player.camera.fov.toFixed(1)}`);
  input.adsHeld = false;

  // ---------- 11. 换弹 ----------
  weapons.mag = 3;
  weapons.reload();
  const reloaded = await poll(() => weapons.mag === weapons.def.mag, 4200, 100);
  add('reload', reloaded, `mag=${weapons.mag}/${weapons.def.mag}`);

  // ---------- 12. 换枪 ----------
  weapons.equip('smg');
  await waitTime(120);
  add('weapon-switch', weapons.current === 'smg' && weapons.mag === WEAPONS.smg.mag,
    `current=${weapons.current} mag=${weapons.mag}`);
  weapons.equip('ar');

  // ---------- 13. 物理射线 ----------
  const hit = physics.raycast([0, 1.5, 20], [0, 0, -1], 60);
  add('physics-raycast', !!hit && hit.t > 0.5, hit ? `t=${hit.t.toFixed(2)} tag=${hit.box.tag}` : 'no hit');

  // ---------- 14. 音频合成链 ----------
  add('audio-context', !!audio.ctx, audio.ctx ? `state=${audio.ctx.state}` : 'no ctx');
  let audioThrew = false;
  try {
    audio.playGun('ar', WEAPONS.ar, { ads: false });
    audio.playHit(true);
    audio.playMechanical('reload');
    audio.footstep(true);
    audio.enemyShot(12);
    audio.updateMotion({ speed: 8, sliding: true, wallrunning: false });
  } catch (e) {
    audioThrew = true;
  }
  add('audio-synth', !audioThrew, 'procedural synthesis chain OK');

  // ---------- 15. 敌人 AI ----------
  const aliveBefore = enemies.alive;
  await waitTime(600);
  add('enemy-ai-tick', enemies.alive === aliveBefore, `${enemies.alive} alive, no crash`);

  // ---------- 16. 玩家受伤 ----------
  player.hp = 100;
  player.applyDamage(30);
  await waitTime(120);
  add('player-damage', player.hp < 100, `hp=${player.hp.toFixed(0)}`);
  player.hp = 100;

  // ---------- 16.5 副键位 + 开镜切换 ----------
  const jumpArr = binds.jump || ['Space', null];
  jumpArr[1] = 'KeyV';
  player.respawn(new THREE.Vector3(0, 0.2, 20), 0);
  clearInput(input, keys);
  await waitTime(220);
  const yBefore = player.pos.y;
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyV', key: 'v', bubbles: true }));
  await waitTime(160);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyV', key: 'v', bubbles: true }));
  add('bind-secondary', player.pos.y > yBefore + 0.15 || !player.onGround,
    `副键 V 触发跳跃 vy=${player.vel.y.toFixed(2)}`);
  jumpArr[1] = null;

  if (settings && window.__setAdsMode) {
    clearInput(input, keys);
    window.__setAdsMode('toggle');
    setAdsSim(true);
    await waitTime(60);
    const on1 = input.adsHeld === true;
    setAdsSim(false);
    await waitTime(220);
    const stillOn = input.adsHeld === true && weapons.adsT > 0.2;
    setAdsSim(true);
    await waitTime(60);
    const off = input.adsHeld === false;
    window.__setAdsMode('hold');
    add('ads-toggle', on1 && stillOn && off, `按下=${on1} 松开保持=${stillOn} 再按关闭=${off}`);
  } else {
    add('ads-toggle', false, '缺少 settings / __setAdsMode');
  }

  // ---------- 16.4 滑铲速度曲线 + 蹲伏切换 ----------
  const crouchKey = (binds.crouch || ['KeyC'])[0] || 'KeyC';
  clearInput(input, keys);
  player.respawn(new THREE.Vector3(0, 0.2, 30), 0);
  await waitTime(220);
  keys.add((binds.forward || ['KeyW'])[0]);
  input.sprintHeld = true;
  await waitTime(820);
  const preSpeed = player.horizontalSpeed;
  window.dispatchEvent(new KeyboardEvent('keydown', { code: crouchKey, key: 'c', bubbles: true }));
  await waitTime(70);
  const slidePeak = player.horizontalSpeed;
  await waitTime(1450);
  const slideLate = player.horizontalSpeed;
  add('slide-curve', slidePeak > preSpeed * 1.15 && slidePeak > slideLate * 1.2,
    `${preSpeed.toFixed(1)} → 峰值 ${slidePeak.toFixed(1)} → 1.5s 后 ${slideLate.toFixed(1)} m/s`);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: crouchKey, key: 'c', bubbles: true }));
  clearInput(input, keys);
  await waitTime(250);

  // 松手后的急停（惯性滑行已移除，统一用完整地面摩擦）
  clearInput(input, keys);
  player.respawn(new THREE.Vector3(0, 0.2, 30), 0);
  await waitTime(220);
  keys.add((binds.forward || ['KeyW'])[0]);
  input.sprintHeld = true;
  await waitTime(820);
  const coastFrom = player.horizontalSpeed;
  keys.delete((binds.forward || ['KeyW'])[0]);
  input.sprintHeld = false;
  await waitTime(520);
  const coastTo = player.horizontalSpeed;
  add('stop-friction', coastTo < coastFrom * 0.6 && coastTo < 3.0,
    `松手 0.52s：${coastFrom.toFixed(1)} → ${coastTo.toFixed(1)} m/s`);
  clearInput(input, keys);
  await waitTime(200);

  if (settings) {
    settings.crouchMode = 'toggle';
    await waitTime(40);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: crouchKey, bubbles: true }));
    await waitTime(90);
    const latched = input.crouchHeld === true;
    window.dispatchEvent(new KeyboardEvent('keyup', { code: crouchKey, bubbles: true }));
    await waitTime(80);
    const stayedDown = input.crouchHeld === true;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: crouchKey, bubbles: true }));
    await waitTime(90);
    const stoodUp = input.crouchHeld === false;
    window.dispatchEvent(new KeyboardEvent('keyup', { code: crouchKey, bubbles: true }));
    settings.crouchMode = 'hold';
    add('crouch-toggle', latched && stayedDown && stoodUp,
      `按下=${latched} 松开仍蹲=${stayedDown} 再按站起=${stoodUp}`);
  } else {
    add('crouch-toggle', false, '缺少 settings');
  }
  clearInput(input, keys);

  // ---------- 16.6 碎甲 / tap-strafe ----------
  target.alive = true;
  target.hp = target.maxHp;
  target.shield = 20;
  target.shield = 20;
  const beforeHp = target.hp;
  target.takeDamage(60, false, new THREE.Vector3(target.pos.x, target.pos.y + 1.2, target.pos.z));
  add('armor-break', target.shield === 0 && target.hp < beforeHp,
    `碎甲后 shield=${target.shield} hp=${target.hp.toFixed(0)}`);
  target.hp = target.maxHp;
  target.shield = target.maxShield;

  clearInput(input, keys);
  player.respawn(new THREE.Vector3(0, 6, 20), 0);
  player.state = 'air';
  player.onGround = false;
  player.vel.set(0, 0, -6.5);
  const dirBefore = Math.atan2(player.vel.x, player.vel.z);
  const spBefore = Math.hypot(player.vel.x, player.vel.z);
  keys.add(binds.right ? binds.right[0] : 'KeyD');
  await waitTime(180);
  const dirAfter = Math.atan2(player.vel.x, player.vel.z);
  const spAfter = Math.hypot(player.vel.x, player.vel.z);
  const turned = Math.abs(((dirAfter - dirBefore + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  add('tap-strafe', turned > 0.25 && spAfter > spBefore * 0.85,
    `转向 ${(turned * 57.3).toFixed(0)}°，速度 ${spBefore.toFixed(1)}→${spAfter.toFixed(1)}`);
  clearInput(input, keys);

  // ---------- 17. 浏览器手势防护 ----------
  const fireEvt = (target, type, opts = {}) => {
    const { Ctor = Event, ...init } = opts;
    const ev = new Ctor(type, { ...init, bubbles: true, cancelable: true });
    target.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  const guard = {
    space: fireEvt(window, 'keydown', { Ctor: KeyboardEvent, code: 'Space', key: ' ' }),
    tab: fireEvt(window, 'keydown', { Ctor: KeyboardEvent, code: 'Tab', key: 'Tab' }),
    ctrlS: fireEvt(window, 'keydown', { Ctor: KeyboardEvent, code: 'KeyS', key: 's', ctrlKey: true }),
    alt: fireEvt(window, 'keydown', { Ctor: KeyboardEvent, code: 'AltLeft', key: 'Alt', altKey: true }),
    ctxmenu: fireEvt(document, 'contextmenu', { Ctor: MouseEvent }),
    wheelZoom: fireEvt(window, 'wheel', { Ctor: WheelEvent, deltaY: 120, ctrlKey: true }),
    wheelScroll: fireEvt(window, 'wheel', { Ctor: WheelEvent, deltaY: 120 }),
    drag: fireEvt(document, 'dragstart', { Ctor: MouseEvent }),
  };
  add('input-guards', Object.values(guard).every(Boolean), JSON.stringify(guard));

  const passed = R.filter((r) => r.ok).length;
  const summary = { passed, total: R.length, ok: passed === R.length, results: R };
  if (hud) {
    const fails = R.filter((r) => !r.ok).map((r) => r.name);
    hud.setLoadNote(`SELFTEST ${passed}/${R.length}${fails.length ? '  FAIL: ' + fails.join(',') : '  ALL PASS'}`);
  }
  return summary;
}
