import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { buildWorld } from './world.js';
import { PhysicsWorld } from './physics.js';
import { Player } from './player.js';
import { WeaponSystem } from './weapons.js';
import { TacticalSystem } from './tactical.js';
import { EnemyManager } from './enemies.js';
import { AudioEngine } from './audio.js';
import { HUD } from './hud.js';
import { GLTFLoader as GLTFLoaderCtor } from 'three/addons/loaders/GLTFLoader.js';
window.__GLTFLoader = GLTFLoaderCtor;
import { loadAssetManifest, applyUnpackedAssets, createWeaponAssetManager } from './assets.js';
import { installInputGuards } from './inputguard.js';
import { loadSettings, saveSettings, bindHas, actionsForCode, codeLabel, PAD_AIM_ASSIST, MAPS } from './settings.js';
import { createSettingsUI } from './settingsui.js';
import { GamepadInput } from './gamepad.js';
import { RENDER, WEAPONS } from './config.js';
// ---- 联机（?mp）----
// 只在 URL 带 ?mp 时生效；不带参数时 installMP 返回 null，单机逻辑完全不受影响。
import { installMP } from '../mp/boot-mp.js';

// ---- 静态资源版本穿透 ----
// 服务器返回 index.html 时会注入 window.__ASSET_VER = BUILD。
// 这里把它拼到所有 assets/ 资源的 URL 上，让「换版本 = 换 URL」：
//   assets/models/weapon_r99.glb  →  assets/models/weapon_r99.glb?v=2026-12-12T08%3A46...
// 这样浏览器不会拿旧缓存去对新 JS —— 之前 R-99 鳃片、哈沃克枪管、
// 和平神话部件「丢失或错位」全部是「新 JS + 旧 GLB」导致的。
//
// 必须放在任何 loader 创建之前：DefaultLoadingManager 是全局单例，
// GLTFLoader / TextureLoader 在没显式传 manager 时都会走它。
(function installAssetVersioning() {
  const ver = (typeof window !== 'undefined' && window.__ASSET_VER) || '';
  if (!ver) return;                     // 本地直接开文件、或服务端未注入 → 不加参数
  const suffix = `v=${encodeURIComponent(ver)}`;

  THREE.DefaultLoadingManager.setURLModifier((url) => {
    if (!url || typeof url !== 'string') return url;
    if (url.startsWith('blob:') || url.startsWith('data:')) return url;  // 内联资源别碰
    if (url.indexOf('assets/') < 0) return url;                          // 只处理游戏资源
    if (/([?&])v=/.test(url)) return url;                                // 已带版本号，别重复
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + suffix;
  });
})();

// ---- 设置（localStorage 持久化）----
const settings = loadSettings();
let mouseSensMul = settings.sensitivity;
let adsToggle = false;
let crouchToggle = false;

window.addEventListener('error', (e) => console.error('[boot] error', e.message, e.filename, e.lineno));
const canvas = document.getElementById('gl');
const params = new URLSearchParams(location.search);
const AUTOSHOT = params.has('shot');
// 与统一入口（index.html / world.js / boot-mp.js）严格对齐：URL ?mp 或双存储 mp.mode==='mp' 均视为联机模式
const MP_MODE = params.has('mp') || (() => {
  try { const v = localStorage.getItem('mp.mode'); if (v != null) return v === 'mp'; } catch { /* ignore */ }
  try { return sessionStorage.getItem('mp.mode') === 'mp'; } catch { /* ignore */ }
  return false;
})();

// ---------------- 渲染器 ----------------
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.62;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(88, window.innerWidth / window.innerHeight, 0.05, 520);
camera.rotation.order = 'YXZ';
scene.add(camera);

if (location.search.includes('probe')) {
  const p = new THREE.Mesh(
    new THREE.BoxGeometry(0.25, 0.25, 0.25),
    new THREE.MeshBasicMaterial({ color: 0xff0044 })
  );
  p.position.set(0, 0.35, -0.6);
  camera.add(p);
  setTimeout(() => {
    const w = window.__demo && window.__demo.weapons;
    if (!w) return;
    console.warn('[probe] vm world', w.viewModelRoot.getWorldPosition(new THREE.Vector3()).toArray(),
      'scale', w.viewModelRoot.scale.toArray(), 'rot', w.viewModelRoot.rotation.toArray(),
      'ar visible', w.models.ar.visible, 'ar children', w.models.ar.children.length,
      'vm parent isCamera', w.viewModelRoot.parent === camera);
    const m = w.models.ar;
    m.position.set(0, 0, -0.6);
    m.traverse((o) => { if (o.isMesh) o.material = new THREE.MeshBasicMaterial({ color: 0x00ff88 }); });
  }, 800);
}

// ---------------- 世界 ----------------
// 支持无限城 2.0（city）/ 晴空八人竞技场（arena）/ 雨夜港湾（harbor）三张地图切换
const physics = new PhysicsWorld();
const world = buildWorld(scene, physics, renderer, settings.map);

// ---------------- 开始界面地图选择器（仅离线单机模式显示；联机模式严格由大厅房间决定，防止刷错图或暂停误点断连） ----------------
const mapSelectorEl = document.getElementById('mapSelector');
if (mapSelectorEl && MP_MODE) {
  mapSelectorEl.style.display = 'none';
} else if (mapSelectorEl) {
  const activeMap = world.name || 'city';
  mapSelectorEl.innerHTML = MAPS.map((m) => `
    <button class="mapcard${m.id === activeMap ? ' on' : ''}" data-map="${m.id}" type="button">
      <div class="mtag"><em>${m.tag}</em>${m.isNew ? '<i class="mnew">NEW</i>' : ''}</div>
      <b>${m.label}</b>
      <span>${m.desc}</span>
    </button>`).join('');
  mapSelectorEl.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-map]');
    if (!btn) return;
    const nextMap = btn.dataset.map;
    if (!nextMap || nextMap === activeMap) return;
    settings.map = nextMap;
    saveSettings(settings);
    // 单人切图走 settings.map + 干净 URL，不给地址栏残留 ?map=（否则后续切联机时会压过房间地图）
    const url = new URL(location.href);
    url.searchParams.delete('mp');
    url.searchParams.delete('map');
    location.href = url.pathname + (url.search || '');
  });
}

// ---------------- 系统 ----------------
const audio = new AudioEngine();
const hud = new HUD();

/**
 * 右下角「T 钩锁」那个键帽是写死在 HTML 里的，改键后不会自己变。
 * 这里按当前 binds.tactical 的主键刷新，启动和每次设置变更都要调一次。
 */
function refreshTacticalKeyLabel() {
  const arr = settings.binds && settings.binds.tactical;
  const code = Array.isArray(arr) ? arr[0] : arr;
  hud.setTacticalKey(codeLabel(code));
  const fmArr = settings.binds && settings.binds.fireMode;
  const fmCode = Array.isArray(fmArr) ? (fmArr[0] || fmArr[1]) : fmArr;
  hud.setFireModeKey?.(codeLabel(fmCode || 'KeyB'));
}
refreshTacticalKeyLabel();
window.__hud = hud;
const player = new Player(camera, physics, audio);
player.respawn(world.playerSpawn, world.playerSpawnYaw);

observerStats();
function observerStats() {
  window.__demoStats = { kills: 0, hitsTaken: 0, shots: 0, frames: 0, started: false };
}

const weapons = new WeaponSystem(camera, scene, physics, player, audio, hud);
const tactical = new TacticalSystem(scene, camera, player, physics, hud, audio);
window.__tactical = tactical;

let pauseRenderDirty = true;

/** 按需懒加载武器模型管理器（启动载入 manifest 后初始化，切配枪/传家宝时按需加载并释放旧枪） */
let weaponAssetMgr = null;
const desiredWeaponIds = () => {
  const base = [
    ...(Array.isArray(settings.loadout) && settings.loadout.length ? settings.loadout : ['ar', 'smg']),
    settings.heirloom === 'rivnation' ? 'knife2' : 'knife',
  ];
  const wParam = AUTOSHOT ? params.get('w') : null;
  if (wParam && WEAPONS[wParam] && !base.includes(wParam)) base.push(wParam);
  return base;
};
function initWeaponAssetManager(manifest) {
  if (!manifest || weaponAssetMgr) return;
  weaponAssetMgr = createWeaponAssetManager({
    manifest,
    weapons,
    onStatus: (t) => hud.setLoadNote(t),
    onModelReady: () => {
      try { renderer.compile(weapons.vmScene, weapons.vmCamera); } catch { /* ignore */ }
      pauseRenderDirty = true;
    },
  });
  window.__ensureWeaponLoaded = (id) => weaponAssetMgr?.ensureLoaded(id);
}

function applySettings() {
  player.fovBase = settings.fov;
  player.adsSens = settings.adsSensScale;
  mouseSensMul = (settings.sens180 > 0)
    ? (Math.PI / (settings.sens180 * 0.0022))
    : settings.sensitivity;
  player.sensScale = 1;
  if (audio.master) audio.master.gain.value = 0.95 * settings.volume;
  audio.setAmbientVolume?.(settings.ambientVolume ?? 1);
  weapons.setBallisticsMode?.(settings.ballistics || 'visual');
  tactical.setMode?.(settings.tactical === 'portal' ? 'portal' : 'grapple');
  window.__enemyRate = settings.enemyFireRate ?? 1;
  window.__enemySpeed = settings.enemySpeed ?? 1;
  window.__enemyHp = Number.isFinite(Number(settings.enemyHp)) ? Number(settings.enemyHp) : 100;
  window.__enemyShield = Number.isFinite(Number(settings.enemyShield)) ? Number(settings.enemyShield) : 100;
  window.__applyEnemySettings?.();
  hud.setCrosshairConfigs?.(settings.crosshairs, settings.crosshair);
  hud.setOpticReticles?.(settings.opticReticles);
  weapons.setSegmentedReload?.(!!settings.segmentedReload);
  weapons.setMeleeChoice?.(settings.heirloom === 'rivnation' ? 'knife2' : 'knife');
  weapons.setBatColor?.(settings.batColor || 'original');
  weapons.setProwlerSkin?.(settings.prowlerSkin || 'original');
  weapons.setR99Skin?.(settings.r99Skin || 'original');
  weapons.setPeacekeeperSkin?.(settings.peacekeeperSkin || 'original');
  weapons.setLoadout?.(settings.loadout);
  weapons.setWeaponMods?.(settings.weaponMods);
  weaponAssetMgr?.sync(desiredWeaponIds());
  pauseRenderDirty = true;
}
applySettings();
saveSettings(settings);
const enemies = new EnemyManager(scene, physics, player, audio, world.spawnPoints, world.spawnPoints.map((p) => p.clone()));
// 联机模式下没有本地 AI 敌人，对手由服务端广播过来
const initialEnemyCount = MP_MODE ? 0
  : (AUTOSHOT ? 8 : Math.max(1, Math.min(16, Math.round(Number(settings.enemyCount) || 7))));
const enemyList = enemies.spawnInitial(initialEnemyCount);
weapons.setEnemies(enemyList);
tactical.setEnemies(enemyList);
tactical.setWeapons(weapons);
window.__applyEnemySettings = () => {
  const hp = Math.max(10, Math.min(1000, Number(window.__enemyHp) || 100));
  const sh = Math.max(0, Math.min(1000, Number.isFinite(Number(window.__enemyShield)) ? Number(window.__enemyShield) : 100));
  for (const e of enemyList) {
    if (!e) continue;
    e.maxHp = hp;
    e.maxShield = sh;
    if (e.alive) {
      e.hp = hp;
      e.shield = sh;
    }
  }
};
window.__applyEnemySettings();

for (const e of enemyList) {
  e.onDeath = (en, head) => {
    hud.onKill(head);
    window.__demoStats.kills = hud.kills;
    if (hud.kills === 1 || hud.kills % 5 === 0) {
      hud.killfeed(`◈ 累计击杀 ${hud.kills} // STREAK`, false);
    }
  };
}

// ---------------- 联机（只在 ?mp 下激活） ----------------
// 包一层 try/catch：联机初始化失败时不能让整个 main.js 中断，
// 否则连单机菜单都跑不起来（页面只剩静态 HTML，POS 一直是 0,0,0）。
let mp = null;
try {
  mp = installMP({
    THREE, scene, camera, renderer, player, weapons, tactical, enemies, hud, audio, world,
    physics, enemyList,
  });
} catch (e) {
  console.error('[mp] installMP 失败：', e);
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:99999;max-width:70vw;'
    + 'font:12px/1.5 ui-monospace,monospace;color:#ffb3be;background:rgba(20,0,8,.9);'
    + 'padding:8px 12px;border:1px solid rgba(255,90,114,.5);border-radius:6px;white-space:pre-wrap';
  box.textContent = '联机初始化失败：' + (e && e.message ? e.message : String(e));
  document.body.appendChild(box);
}
window.__mp = mp;

// ---------------- 后处理 ----------------
const composer = new EffectComposer(renderer);
composer.setPixelRatio(1);
composer.setSize(window.innerWidth, window.innerHeight);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(
  new THREE.Vector2(Math.max(1, Math.floor(window.innerWidth / 2)), Math.max(1, Math.floor(window.innerHeight / 2))),
  RENDER.bloomStrength,
  RENDER.bloomRadius,
  RENDER.bloomThreshold
);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------------- 分辨率 / 窗口模式 ----------------
// 分辨率严格按设置里的宽×高物理像素渲染（pixelRatio=1，避免高 DPI 笔记本隐式超采）；
// Bloom 泛光金字塔走半分辨率（主画面保持 100% 锐利，节省约 75% 后处理带宽）。
function applyRenderResolution() {
  const [tw, th] = String(settings.resolution || '1600x900').split('x').map(Number);
  const targetW = Math.max(320, Math.min(7680, Number.isFinite(tw) ? tw : 1600));
  const targetH = Math.max(240, Math.min(4320, Number.isFinite(th) ? th : 900));
  camera.aspect = targetW / targetH;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(1);
  renderer.setSize(targetW, targetH, false);   // false：保留 canvas 的 100% CSS 尺寸
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  composer.setPixelRatio(1);
  composer.setSize(targetW, targetH);
  bloom.setSize(Math.max(1, Math.floor(targetW / 2)), Math.max(1, Math.floor(targetH / 2)));
  pauseRenderDirty = true;
}

let appliedDisplayKey = '';
function applyDisplaySettings(force = false) {
  const key = `${settings.displayMode || 'windowed'}|${settings.resolution || '1600x900'}`;
  if (force || key !== appliedDisplayKey) {
    appliedDisplayKey = key;
    const [w, h] = String(settings.resolution || '1600x900').split('x').map(Number);
    if (window.neonDesktop && window.neonDesktop.setDisplay) {
      // Electron 壳：窗口大小 / 无边框全屏交给主进程
      const p = window.neonDesktop.setDisplay({
        mode: settings.displayMode || 'windowed',
        width: w || 1600,
        height: h || 900,
      });
      if (p && p.catch) p.catch(() => {});
    } else if (settings.displayMode === 'borderless') {
      // 浏览器兜底：用 Fullscreen API，失败也不影响游戏
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch?.(() => {});
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.().catch?.(() => {});
    }
    applyRenderResolution();
  }
}

window.addEventListener('resize', () => {
  applyRenderResolution();
});

applyDisplaySettings(true);

// ---------------- 输入 ----------------
// 注意：不要在模块级缓存 settings.binds —— 设置面板“恢复默认”会整体替换这个对象；
// 所有输入路径都直接读 settings.binds，改键/重置后立即生效。
const input = {
  fwd: 0, side: 0,
  jumpPressed: false, jumpHeld: false,
  crouchPressed: false, crouchHeld: false,
  sprintHeld: false, adsHeld: false,
  firePressed: false, fireHeld: false,
  reloadPressed: false, switchPressed: false,
  zoomPressed: false, tacticalPressed: false,
  tacticalHeld: false, tacticalReleased: false,
  mouseDX: 0, mouseDY: 0,
  // Apex Lurch / TS：本帧滚轮 W 或空中方向点按脉冲计数与方向（每帧末清空）
  lurchTicks: 0, lurchFwd: 0, lurchSide: 0,
  // 手柄：视角增量（弧度/帧，已含灵敏度与曲线）
  padLookX: 0, padLookY: 0,
};

// ---- 手柄 ----
// 每 1.0 手柄灵敏度 → 满摇杆每秒转过 120°（灵敏度 3.0 约 360°/s）
const PAD_DEG_PER_SEC = 120;
const DEG2RAD = Math.PI / 180;
/** 辅助瞄准判定的锥角：准心距目标在此角度内才生效 */
const AIM_ASSIST_CONE = 6 * Math.PI / 180;
/** 手柄 L3 切换式冲刺状态：点击开启，左摇杆停止前推时自动关闭 */
let padSprintToggle = false;
/** 「始终奔跑」自动激活标记：仅由始终奔跑拉起时在松键/关闭后复位，避免覆盖自检或手动 Shift */
let autoSprintActive = false;

const gamepad = new GamepadInput({ onAction: onPadAction });
window.__gamepad = gamepad;

let started = false;
let paused = false;
let locked = false;

const keys = new Set();

// ---- 开镜模式（按住 / 切换）----
function setAdsPressed(down) {
  if (settings.adsMode === 'toggle') {
    if (down) adsToggle = !adsToggle;
    input.adsHeld = adsToggle;
  } else {
    input.adsHeld = down;
  }
}
function resetAds() {
  // 改键/恢复默认后强制清空开镜状态；按住模式下也必须清，否则会卡在开镜。
  adsToggle = false;
  input.adsHeld = false;
}

// 下蹲 / 滑铲：按住 or 切换
function setCrouchPressed() {
  if (settings.crouchMode === 'toggle') {
    crouchToggle = !crouchToggle;
    input.crouchHeld = crouchToggle;
    input.crouchPressed = crouchToggle;   // 只有"进入蹲伏"那一下触发滑铲
  } else {
    input.crouchPressed = true;
    input.crouchHeld = true;
  }
}
function releaseCrouch() {
  if (settings.crouchMode === 'hold') input.crouchHeld = false;
}
function resetCrouch() {
  crouchToggle = false;
  input.crouchHeld = false;
}
window.__setAdsMode = (mode) => {
  settings.adsMode = mode === 'toggle' ? 'toggle' : 'hold';
  resetAds();
};

/** 一个动作被按下（可能由键盘键 / 鼠标键 / 滚轮触发） */
function pressAction(action) {
  switch (action) {
    case 'jump': input.jumpPressed = true; input.jumpHeld = true; break;
    case 'crouch': setCrouchPressed(); break;
    case 'sprint':
      // 狙击枪开镜时 Shift 用于倍率切换，不触发冲刺
      if (weapons && weapons.def && weapons.def.adsFov2 != null && weapons.adsT > 0.5) break;
      input.sprintHeld = true; break;
    case 'scopeZoom':
      // 用 adsFov2 判断而不是写死武器 id：Kraber(sniper) 和 Charge Rifle(laser)
      // 共用两档镜，之前只放行 sniper，laser 按 LShift 完全没反应。
      if (weapons && weapons.def && weapons.def.adsFov2 != null && weapons.adsT > 0.5) {
        input.zoomPressed = true;
      }
      break;
    case 'reload':
      if (weapons && weapons.def && weapons.def.kind === 'melee') weapons.twirl();
      else input.reloadPressed = true;
      break;
    case 'swap': input.switchPressed = true; break;
    case 'slot1': input.slotRequest = settings.loadout[0] || null; break;
    case 'slot2': input.slotRequest = settings.loadout[1] || null; break;
    case 'slot3': {
      const meleeId = settings.heirloom === 'rivnation' ? 'knife2' : 'knife';
      // 已经手持传家宝时再按 3 不重复切同一把，改为触发一次检视动作
      if (weapons && weapons.current === meleeId) weapons.inspectMelee?.();
      else input.slotRequest = meleeId;
      break;
    }
    case 'quickMelee':
      // 快速近战：持枪时捅一下，持近战等同普通攻击
      weapons?.quickMelee();
      break;
    case 'inspect':
      // 检视只对近战（传家宝）生效。持枪时按 V 什么都不该发生 ——
      // 之前这里 else 分支设了 input.inspectPressed，weapons.js 又会无条件
      // 调 inspectWeapon()，于是拿着 R-99 也能触发检视，动作被打断后
      // viewModelRoot 就停在一个歪角上（开镜时表现为枪歪、占屏变大）。
      if (weapons && weapons.def && weapons.def.kind === 'melee') weapons.inspectMelee();
      break;
    case 'ads': setAdsPressed(true); break;
    case 'tactical': input.tacticalPressed = true; input.tacticalHeld = true; break;
    case 'fireMode':
      if (started && !paused && !player.dead) weapons?.toggleFireMode?.();
      break;
    default: break;   // forward/back/left/right 走 keys 集合
  }
}
function releaseAction(action) {
  switch (action) {
    case 'jump': input.jumpHeld = false; break;
    case 'crouch': releaseCrouch(); break;
    case 'sprint': input.sprintHeld = false; break;
    case 'ads': setAdsPressed(false); break;
    case 'tactical': input.tacticalHeld = false; input.tacticalReleased = true; break;
    default: break;
  }
}

/**
 * 手柄动作分发：直接复用键鼠的 pressAction / releaseAction，
 * 保证开镜模式、下蹲模式、分段换弹等逻辑只有一份实现。
 * RT（fire）不在 BIND_DEFS 里，单独映射到射击状态位。
 */
function onPadAction(action, down) {
  if (action === 'fire') {
    input.fireHeld = down;
    if (down) input.firePressed = true;
    return;
  }
  // 手柄 L3 冲刺走切换式（FPS 通用手感，无需一边推摇杆一边死按 L3）
  if (action === 'sprint') {
    if (down) {
      if (weapons && weapons.def && weapons.def.adsFov2 != null && weapons.adsT > 0.5) return;
      padSprintToggle = !padSprintToggle;
      input.sprintHeld = padSprintToggle;
    }
    return;
  }
  if (down) pressAction(action);
  else releaseAction(action);
}

// Ctrl 蹲伏默认关闭：Ctrl+W / Ctrl+T 是浏览器保留快捷键，网页拦不住，
// 玩家一旦"按着蹲往前跑"就会把标签页关掉。需要时改成 true。
const CTRL_CROUCH = false;

// ---- 浏览器快捷手势防护（右键菜单/滚动/后退/缩放/拖拽/选中）----
let wheelAt = 0;
const wheelTimers = new Map();
function recordLurchPulse(acts) {
  let hit = false;
  for (const a of acts) {
    if (a === 'forward') { input.lurchFwd += 1; hit = true; }
    else if (a === 'back') { input.lurchFwd -= 1; hit = true; }
    else if (a === 'right') { input.lurchSide += 1; hit = true; }
    else if (a === 'left') { input.lurchSide -= 1; hit = true; }
  }
  if (hit) input.lurchTicks++;
}
installInputGuards({
  isActive: () => started && !paused,
  onWheel: (ev) => {
    const now = performance.now();
    const code = ev && ev.deltaY > 0 ? 'WheelDown' : 'WheelUp';
    const acts = actionsForCode(settings.binds, code);
    if (!acts.length) return;
    // 方向类动作（forward/back/left/right）走无节流快速通道：每格滚轮产生 1 次 Apex Lurch 脉冲
    const isMove = acts.some((a) => a === 'forward' || a === 'back' || a === 'left' || a === 'right');
    if (!isMove) {
      if (now - wheelAt < 160) return;
      wheelAt = now;
    } else {
      recordLurchPulse(acts);
    }
    keys.add(code);
    for (const a of acts) pressAction(a);
    // 同键位防旧定时器误删新脉冲：刷新该 code 的释放计时器
    const prevTimer = wheelTimers.get(code);
    if (prevTimer) clearTimeout(prevTimer);
    wheelTimers.set(code, setTimeout(() => {
      wheelTimers.delete(code);
      keys.delete(code);
      for (const a of acts) releaseAction(a);
    }, isMove ? 45 : 90));
  },
});

const KEYMAP = {
  KeyW: 'fwd+', KeyS: 'fwd-', KeyA: 'side-', KeyD: 'side+',
  ArrowUp: 'fwd+', ArrowDown: 'fwd-', ArrowLeft: 'side-', ArrowRight: 'side+',
};

window.addEventListener('keydown', (ev) => {
  if (ev.repeat) {
    if (ev.code === 'Space') ev.preventDefault();
    return;
  }
  keys.add(ev.code);
  const acts = actionsForCode(settings.binds, ev.code);
  recordLurchPulse(acts);
  for (const a of acts) pressAction(a);
  if (ev.code === 'Space' || ev.code === 'Tab') ev.preventDefault();
  if (ev.code === 'ControlLeft' || ev.code === 'ControlRight') {
    ev.preventDefault();
    if (CTRL_CROUCH) setCrouchPressed();
  }
});

window.addEventListener('keyup', (ev) => {
  keys.delete(ev.code);
  const acts = actionsForCode(settings.binds, ev.code);
  for (const a of acts) releaseAction(a);
  if (ev.code === 'ControlLeft' || ev.code === 'ControlRight') {
    if (CTRL_CROUCH) releaseCrouch();
  }
});

window.addEventListener('blur', () => {
  keys.clear();
  input.fwd = 0; input.side = 0;
  input.jumpHeld = false; input.crouchHeld = false; input.sprintHeld = false;
  padSprintToggle = false;
  autoSprintActive = false;
  input.fireHeld = false; input.adsHeld = false;
  input.tacticalHeld = false; input.tacticalPressed = false; input.tacticalReleased = false;
  input.lurchTicks = 0; input.lurchFwd = 0; input.lurchSide = 0;
});

canvas.addEventListener('mousedown', (ev) => {
  if (!started) return;
  // 右键按下瞬间就锁指针：锁定后光标不再移动，
  // 浏览器/扩展的"右键拖拽手势"（后退、关闭标签、鼠标手势）全部失效
  if (!locked && !paused && !AUTOSHOT) requestLock();
  const code = `Mouse${ev.button}`;
  if (ev.button === 0) { input.firePressed = true; input.fireHeld = true; }
  keys.add(code);
  for (const a of actionsForCode(settings.binds, code)) pressAction(a);
});
window.addEventListener('mouseup', (ev) => {
  const code = `Mouse${ev.button}`;
  keys.delete(code);
  if (ev.button === 0) input.fireHeld = false;
  for (const a of actionsForCode(settings.binds, code)) releaseAction(a);
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('mousemove', (ev) => {
  if (!started) return;
  if (!locked && !AUTOSHOT) return;
  // 手柄模式下鼠标不接管视角：否则鼠标一碰就和右摇杆互相拉扯
  if (settings.inputDevice === 'pad') return;
  input.mouseDX += (ev.movementX || 0) * mouseSensMul;
  input.mouseDY += (ev.movementY || 0) * mouseSensMul * (settings.invertY ? -1 : 1);
});

// ---------------- Pointer Lock ----------------
const startBtn = document.getElementById('startBtn');

function requestLock() {
  if (!canvas.requestPointerLock) return;
  try {
    const p = canvas.requestPointerLock({ unadjustedMovement: true });
    if (p && p.catch) p.catch(() => { try { canvas.requestPointerLock(); } catch { /* ignore */ } });
  } catch {
    try { canvas.requestPointerLock(); } catch { /* ignore */ }
  }
}

async function startGame() {
  startBtn.blur();   // 焦点留在按钮上会让 Space/Enter 反复触发它
  if (started) {
    paused = false;
    hud.showStart(false);
    if (!AUTOSHOT) requestLock();
    audio.resume();
    // 死亡时「恢复」= 向服务端请求复活；活着时只是取消暂停
    if (window.__mp?.requestRespawn && player.dead) {
      window.__mp.requestRespawn();
    }
    window.__mp?.applyLoadout?.();
    return;
  }
  started = true;
  window.__demoStats.started = true;
  hud.showStart(false);
  hud.setLoadNote('');
  audio.init();
  audio.resume();
  // 解包模型还没就位时先藏起 viewmodel，避免露出程序化「方块枪」
  const curModel = weapons.models && weapons.models[weapons.current];
  weapons.viewModelRoot.visible = !!(curModel && curModel.userData && curModel.userData.isUnpacked);
  if (!AUTOSHOT) requestLock();
  // 解包资产（按当前携带的 2 主枪 + 1 近战按需加载）
  const manifest = await loadAssetManifest();
  if (manifest) {
    initWeaponAssetManager(manifest);
    const activeIds = desiredWeaponIds();
    await applyUnpackedAssets({
      manifest, world, weapons, audio,
      activeWeaponIds: activeIds,
      onStatus: (t) => hud.setLoadNote(t),
    });
    // 启动期间若玩家切过配枪，补齐同步并释放多余旧枪
    await weaponAssetMgr?.sync(desiredWeaponIds());
    if (manifest.audio) await audio.unlockAndLoad({ audio: manifest.audio });
    setTimeout(() => hud.setLoadNote(''), 2600);
  } else {
    hud.setLoadNote('');
  }
}

startBtn.addEventListener('click', startGame);

// ?shot 模式（tune.html 的调参 iframe）：自动进入，否则外部读不到 __demo.POSE
if (AUTOSHOT) {
  setTimeout(() => {
    try { if (!started) startGame(); } catch (e) { console.warn('[tune] 自动开始失败', e); }
  }, 120);
}

// 切屏 / 最小化：挂起音频并重置帧计时，避免回来后 dt 巨大导致物理爆炸卡死
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    audio.suspend?.();
  } else {
    audio.resume?.();
    last = performance.now() / 1000;   // 关键：丢掉后台期间累积的时间
    pauseRenderDirty = true;
  }
});
window.addEventListener('blur', () => { audio.suspend?.(); });
window.addEventListener('focus', () => { audio.resume?.(); last = performance.now() / 1000; });

document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (!started) return;
  if (!locked && !AUTOSHOT) {
    paused = true;
    pauseRenderDirty = true;
    startBtn.textContent = '继续 · 点击恢复';
    hud.showStart(true);
    audio.suspend?.();            // ← 暂停时静音（背景音/滑铲/跑墙一起停）
  } else {
    paused = false;
    audio.resume?.();             // ← 恢复
  }
});

canvas.addEventListener('click', () => {
  if (started && !locked && !AUTOSHOT) startGame();
});

// ---------------- 死亡 / 重生 ----------------
let respawnTimer = 0;
let respawnDeadline = 0;   // 绝对时间戳：切屏/暂停都不会让倒计时停住
player.events.onDeath = () => {
  hud.showDeath(true);
  respawnTimer = 2.6;
  respawnDeadline = performance.now() + 2600;
  hud.setRespawnNote('3 秒后重新投放');
};
player.events.onJump = () => weapons.autoInspectFromMove?.();
player.events.onSlideJump = () => { if (settings.crouchMode === 'toggle') resetCrouch(); };
player.events.onWallJump = () => weapons.autoInspectFromMove?.();

function doRespawn() {
  const sp = world.playerSpawn.clone();
  sp.y += 0.12;
  player.respawn(sp, world.playerSpawnYaw);
  hud.showDeath(false);
  tactical.reset();
  weapons.resetReloadState?.();
  weapons.mag = weapons.def.mag;
  weapons.reserve = weapons.def.reserve;
  hud.setAmmo(weapons.mag, weapons.reserve);
}

// ---------------- 主循环 ----------------
const _aaFwd = new THREE.Vector3();
const _aaDir = new THREE.Vector3();
// Apex PC 0.3 辅助瞄准追踪态：记录上一帧锁定目标的相对球面角，计算 0ms 旋转跟枪增量
let _aaTarget = null;
let _aaPrevYaw = 0;
let _aaPrevPitch = 0;

/**
 * Apex Legends PC 0.3 对齐版手柄辅助瞄准（固定 PAD_AIM_ASSIST = 0.3，不开放调高）：
 *   1) 高倍狙击镜（scope: true，如 Kraber / Charge Rifle）按 Apex 规则关闭辅助瞄准；
 *   2) 以敌人世界尺寸气泡（而非固定 6° 锥角）计算触发范围，远距离不再提前发黏；
 *   3) 双层叠加：瞄准减速（Slowdown，峰值 38%）+ 旋转自瞄（Rotational AA，0.3 倍相对角位移跟枪，
 *      仅在左摇杆移动或右摇杆推杆时激活，放置手柄不动时不自动锁人），并做墙体 LOS 遮挡校验。
 */
function computePadAimAssist(adsNow, engaged) {
  const zero = { slow: 0, rotYaw: 0, rotPitch: 0 };
  if (adsNow && weapons && weapons.def && weapons.def.scope) {
    _aaTarget = null;
    return zero;
  }
  // 兼容单机 AI 与联机远程玩家（联机模式下目标挂在 weapons.enemies 上）
  const targets = (weapons && Array.isArray(weapons.enemies) && weapons.enemies.length)
    ? weapons.enemies
    : (enemies && Array.isArray(enemies.enemies) ? enemies.enemies : null);
  if (!targets || !camera) {
    _aaTarget = null;
    return zero;
  }
  _aaFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const maxRange = adsNow ? 68 : 52;
  const rotMaxRange = adsNow ? 56 : 44;

  let pick = null;
  let pickAngle = Infinity;
  let pickDist = 0;
  let pickSlowCone = 0;
  let pickRotCone = 0;
  let pickYaw = 0;
  let pickPitch = 0;

  for (const e of targets) {
    if (!e || !e.alive || !e.pos) continue;
    const rx = e.pos.x - camera.position.x;
    const ry = (e.pos.y + 1.05) - camera.position.y;
    const rz = e.pos.z - camera.position.z;
    const dist = Math.hypot(rx, ry, rz);
    if (dist < 1.2 || dist > maxRange) continue;
    _aaDir.set(rx / dist, ry / dist, rz / dist);
    const cosA = _aaFwd.dot(_aaDir);
    if (cosA <= 0) continue;
    const angle = Math.acos(Math.min(1, cosA));
    const slowCone = Math.max(0.022, Math.min(0.165, Math.atan2(1.05, dist)));
    if (angle > slowCone || angle >= pickAngle) continue;
    if (physics && physics.raycast) {
      const blocked = physics.raycast(
        [camera.position.x, camera.position.y, camera.position.z],
        [_aaDir.x, _aaDir.y, _aaDir.z],
        Math.max(0.1, dist - 0.5),
      );
      if (blocked) continue;
    }
    const flat = Math.hypot(rx, rz);
    pick = e;
    pickAngle = angle;
    pickDist = dist;
    pickSlowCone = slowCone;
    pickRotCone = Math.max(0.016, Math.min(0.13, Math.atan2(0.80, dist)));
    pickYaw = Math.atan2(-rx, -rz);
    pickPitch = Math.atan2(ry, Math.max(0.01, flat));
  }

  if (!pick) {
    _aaTarget = null;
    return zero;
  }

  const slowW = Math.max(0, 1 - pickAngle / pickSlowCone);
  const slow = 0.38 * slowW;

  let rotYaw = 0;
  let rotPitch = 0;
  if (_aaTarget === pick && engaged && pickAngle <= pickRotCone && pickDist <= rotMaxRange) {
    let dYaw = pickYaw - _aaPrevYaw;
    if (dYaw > Math.PI) dYaw -= Math.PI * 2;
    else if (dYaw < -Math.PI) dYaw += Math.PI * 2;
    const dPitch = pickPitch - _aaPrevPitch;
    if (Math.abs(dYaw) < 0.35 && Math.abs(dPitch) < 0.25) {
      const nearFade = Math.min(1, Math.max(0, (pickDist - 1.2) / 1.8));
      const farFade = pickDist > rotMaxRange * 0.78
        ? Math.max(0, 1 - (pickDist - rotMaxRange * 0.78) / (rotMaxRange * 0.22))
        : 1;
      const edgeFade = Math.min(1, (1 - pickAngle / pickRotCone) * 2.2);
      const strength = PAD_AIM_ASSIST * nearFade * farFade * edgeFade;
      rotYaw = dYaw * strength;
      rotPitch = dPitch * strength * 0.75;
    }
  }
  _aaTarget = pick;
  _aaPrevYaw = pickYaw;
  _aaPrevPitch = pickPitch;
  return { slow, rotYaw, rotPitch };
}

let last = performance.now() / 1000;
let elapsed = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const t = now / 1000;
  let dt = t - last;
  last = t;
  if (dt > 0.05) dt = 0.05;   // 后台节流回来时避免一帧跑几秒
  if (dt <= 0) dt = 0.0001;
  window.__demoStats.frames++;
  // 失焦/暂停：切到后台停渲省电（联机仍保活 mp.update）；单机暂停仅补渲 1 帧，联机暂停保持软暂停实况画面
  if (paused || document.hidden) {
    // 死亡倒计时必须继续（否则切屏后卡在「义体重连」界面回不来）
    if (respawnDeadline > 0 || (mp && mp.handlesRespawn && player.dead)) {
      const mpMs = (mp && mp.handlesRespawn) ? mp.respawnRemainingMs() : -1;
      respawnTimer = mpMs >= 0
        ? mpMs / 1000
        : Math.max(0, (respawnDeadline - performance.now()) / 1000);
      hud.setRespawnNote(`${respawnTimer.toFixed(1)} 秒后重新投放`);
      // 联机模式复活由服务端 RESPAWN 决定，本地绝不能自己重生
      if (respawnTimer <= 0 && !(mp && mp.handlesRespawn)) { respawnDeadline = 0; doRespawn(); pauseRenderDirty = true; }
    }

    // 联机软暂停：ESC 会把世界整个冻住，人物就僵在原地像个靶子。
    // 联机下改成「世界继续跑、只有本地输入被清空」—— 角色保持 idle，
    // 钩锁/弹道/远程玩家继续演进，心跳也不会因为暂停而停掉。
    if (mp && started && !player.dead) {
      const zero = {
        ...input,
        fwd: 0, side: 0,
        jumpPressed: false, jumpHeld: false,
        crouchPressed: false, crouchHeld: false,
        sprintHeld: false, adsHeld: false,
        firePressed: false, fireHeld: false,
        reloadPressed: false, switchPressed: false,
        zoomPressed: false, tacticalPressed: false,
        tacticalHeld: false, tacticalReleased: false,
        mouseDX: 0, mouseDY: 0,
        padLookX: 0, padLookY: 0,
      };
      elapsed += dt;
      player.update(dt, zero);
      if (!player.dead) tactical.update(dt, zero);
      weapons.update(dt, zero);
      enemies.update(dt, elapsed);
      world.update(dt, camera.position);
      hud.update(player, dt, enemies.alive);
      mp.update(dt);
    } else if (mp) {
      mp.update(dt);
    }

    if (document.hidden) return;
    if ((mp && started) || pauseRenderDirty) {
      pauseRenderDirty = false;
      composer.render();
      const pa = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clearDepth();
      if (weapons.viewModelRoot.visible) renderer.render(weapons.vmScene, weapons.vmCamera);
      renderer.autoClear = pa;
    }
    return;
  }
  pauseRenderDirty = true;
  elapsed += dt;

  // ---- 手柄：仅在「手柄模式 + 游戏进行中 + 未开设置面板」时派发按键动作 ----
  const canPadAct = started && !paused && settings.inputDevice === 'pad'
    && !(window.__settingsUI && window.__settingsUI.isOpen());
  gamepad.poll(settings, { emitActions: canPadAct });
  // 输入方式选「手柄」且真的插了手柄才接管；没插手柄时回落键鼠，避免直接没法玩
  const padOn = canPadAct && gamepad.connected;
  if (!padOn && padSprintToggle) {
    padSprintToggle = false;
    input.sprintHeld = false;
  }

  // 键盘 → 轴输入
  const held = (action) => (settings.binds[action] || []).some((c) => c && keys.has(c));
  input.fwd = (held('forward') || keys.has('ArrowUp') ? 1 : 0)
    - (held('back') || keys.has('ArrowDown') ? 1 : 0);
  input.side = (held('right') || keys.has('ArrowRight') ? 1 : 0)
    - (held('left') || keys.has('ArrowLeft') ? 1 : 0);

  // 手柄左摇杆：屏幕坐标 → 游戏轴（摇杆上推 = 前进，右推 = 右移）
  if (padOn) {
    input.fwd = Math.max(-1, Math.min(1, input.fwd - gamepad.ly));
    input.side = Math.max(-1, Math.min(1, input.side + gamepad.lx));
    // L3 切换式冲刺：左摇杆停止前推（回中或后拉）时自动关闭冲刺
    if (padSprintToggle) {
      if (-gamepad.ly <= 0.35) {
        padSprintToggle = false;
        input.sprintHeld = false;
      } else {
        input.sprintHeld = true;
      }
    }
  }

  // 始终奔跑（Always Sprint）：前进且非开镜/非按蹲时自动保持冲刺（键鼠 W 与手柄左摇杆通用）
  if (settings.alwaysSprint) {
    const sniperAds = !!(weapons && weapons.def && weapons.def.adsFov2 != null && weapons.adsT > 0.5);
    const wantAuto = input.fwd > 0.35 && !input.adsHeld && !input.crouchHeld && !sniperAds;
    if (wantAuto) {
      input.sprintHeld = true;
      autoSprintActive = true;
    } else if (autoSprintActive) {
      autoSprintActive = false;
      input.sprintHeld = held('sprint') || padSprintToggle;
    }
  } else if (autoSprintActive) {
    autoSprintActive = false;
    input.sprintHeld = held('sprint') || padSprintToggle;
  }

  // 手柄右摇杆 → 视角增量（弧度/帧）。开镜取 padAdsSens，二段高倍狙击镜额外 ×0.45 控稳。
  if (padOn) {
    const adsNow = !!(weapons && weapons.adsT > 0.5);
    let unit = adsNow ? settings.padAdsSens : settings.padSens;
    if (adsNow && weapons && weapons.def && weapons.def.adsFov2 != null && weapons.scopeZoom === 2) {
      unit *= 0.45;
    }
    const rate = unit * PAD_DEG_PER_SEC * DEG2RAD * dt;
    let lookX = gamepad.rx * rate;
    let lookY = gamepad.ry * rate;
    if (settings.invertY) lookY = -lookY;
    // Apex PC 0.3 辅助瞄准：瞄准减速 + 0.3 旋转跟枪（player.yaw -= padLookX，故减 rotYaw/rotPitch）
    const stickEngaged = Math.hypot(gamepad.lx, gamepad.ly) > 0.08
      || Math.hypot(gamepad.rx, gamepad.ry) > 0.05;
    const aa = computePadAimAssist(adsNow, stickEngaged);
    if (aa.slow > 0) {
      const k = 1 - aa.slow;
      lookX *= k;
      lookY *= k;
    }
    lookX -= aa.rotYaw;
    lookY -= aa.rotPitch;
    input.padLookX = lookX;
    input.padLookY = lookY;
  } else {
    _aaTarget = null;
    input.padLookX = 0;
    input.padLookY = 0;
  }

  const active = started && !paused;

  // 联机每帧都要跑：即使暂停/未开始也要保活并插值远程玩家，
  // 否则站在开始界面超过心跳阈值会被服务端当掉线踢掉。
  if (mp) mp.update(dt);

  if (active) {
    if (player.dead) {
      // 用绝对时间算剩余，避免暂停时倒计时冻结
      const mpMs = (mp && mp.handlesRespawn) ? mp.respawnRemainingMs() : -1;
      respawnTimer = mpMs >= 0
        ? mpMs / 1000
        : Math.max(0, (respawnDeadline - performance.now()) / 1000);
      hud.setRespawnNote(`${respawnTimer.toFixed(1)} 秒后重新投放`);
      // 联机模式：复活由服务端下发 RESPAWN 决定，本地不自动重生
      if (respawnTimer <= 0 && !(mp && mp.handlesRespawn)) doRespawn();
    }
    player.update(dt, input);
    if (!player.dead) tactical.update(dt, input);
    if (!player.dead && player.pos.y < (world.killY ?? -30)) {
      if (mp && mp.handlesRespawn && mp.onFellOutOfWorld) mp.onFellOutOfWorld();
      else doRespawn();
    }
    weapons.update(dt, input);
    enemies.update(dt, elapsed);
    world.update(dt, camera.position);
    updateAudioMotion();
    hud.update(player, dt, enemies.alive);
    window.__demoStats.hp = player.hp;
    window.__demoStats.speed = player.horizontalSpeed;
    window.__demoStats.state = player.state;
  } else {
    // 待机时缓慢环视，让开始界面背后是活的
    if (!started) {
      if (!window.__menuInit) {
        window.__menuInit = true;
        const menuSpawn = world.playerSpawn.clone();
        const menuYaw = world.playerSpawnYaw;
        window.__menuYaw = menuYaw;
        player.respawn(menuSpawn, menuYaw);
        window.__menuT = 0;
      }
      window.__menuT = (window.__menuT || 0) + dt;
      player.yaw = (window.__menuYaw ?? Math.PI) + Math.sin(window.__menuT * 0.16) * 0.38;
      player.pitch = -0.02;
      player._applyCamera(dt);
      world.update(dt, camera.position);
    }
  }

  // 帧末清空一次性输入
  input.mouseDX = 0;
  input.mouseDY = 0;
  input.padLookX = 0;
  input.padLookY = 0;
  input.jumpPressed = false;
  input.crouchPressed = false;
  input.firePressed = false;
  input.reloadPressed = false;
  input.switchPressed = false;
  input.zoomPressed = false;
  input.tacticalPressed = false;
  input.tacticalReleased = false;
  input.lurchTicks = 0;
  input.lurchFwd = 0;
  input.lurchSide = 0;

  composer.render();
  if (window.__demoStats.frames % 30 === 0) hud.setNodeStats?.(renderer.info);

  // 枪模第二遍渲染：独立场景 + 独立光照，只清深度不清颜色
  const prevAutoClear = renderer.autoClear;
  renderer.autoClear = false;
  renderer.clearDepth();
  renderer.render(weapons.vmScene, weapons.vmCamera);
  renderer.autoClear = prevAutoClear;

  if (AUTOSHOT && window.__demoStats.frames % 60 === 0) {
    const f = (v) => v.toArray().map((n) => n.toFixed(2)).join(',');
    if (window.__DEMO_VERBOSE) {
      console.log('[dbg]', 'pos', f(player.pos), 'cam', f(camera.position), 'state', player.state,
        'ground', player.onGround, 'yaw', player.yaw.toFixed(2), 'pitch', player.pitch.toFixed(2),
        'vm', f(weapons.viewModelRoot.position), 'children', camera.children.length);
    }
  }
}

let audioMotionT = 0;
function updateAudioMotion() {
  audioMotionT += 1;
  audio.updateMotion({
    speed: player.horizontalSpeed,
    sliding: player.state === 'slide',
    wallrunning: player.state === 'wallrun',
  });
}

// 自动截图模式：直接开打并摆好机位
if (AUTOSHOT) {
  started = true;
  window.__demoStats.started = true;
  hud.showStart(false);
  audio.init();
  audio.enabled = false;
  // 截图/验收模式：玩家无敌，后台 AI 继续跑
  player.applyDamage = () => {};
  hud.showDeath = () => {};
  if (params.has('ads')) input.adsHeld = true;
  if (params.has('fire')) input.fireHeld = true;   // 持续开火，用于截曳光
  if (params.has('norecoil')) window.__norecoil = true;
  const wParam = params.get('w');
  if (wParam) {
    // 等该武器的解包模型真正就位再切（模型是异步加载的，固定延迟不可靠）
    let tries = 0;
    const tryEquip = () => {
      const m = weapons.models && weapons.models[wParam];
      if (m && m.userData.isUnpacked) { weapons.equip(wParam); return; }
      if (++tries < 80) setTimeout(tryEquip, 300);
      else console.warn('[w] 超时，未能切到', wParam);
    };
    setTimeout(tryEquip, 500);
  }
  if (params.has('reloadtest')) {
    setTimeout(() => { weapons.mag = 2; weapons.reload(); }, 900);
  }
  const tierParam = parseInt(params.get('tier') || '', 10);
  if (Number.isFinite(tierParam)) setTimeout(() => weapons._applyReactive(tierParam), 800);
  // 机位：旧地图用固定构图；竞技场/雨夜港湾用各自出生点，避免卡进几何里
  const customMap = params.has('map') || world.name === 'arena' || world.name === 'harbor';
  const shotSpawn = customMap
    ? world.playerSpawn.clone().add(new THREE.Vector3(0, 0.2, 0))
    : new THREE.Vector3(0, 2.7, 6.5);
  player.respawn(shotSpawn, customMap ? world.playerSpawnYaw : Math.PI);
  player.yaw = customMap ? world.playerSpawnYaw : 0;
  player.pitch = -0.02;
  hud.setLoadNote('');
  // 摆几个敌人在机位前方，便于看战斗与角色建模
  const fwd = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3(fwd.z, 0, -fwd.x);
  const base = player.pos.clone();
  const at = (f, r, y) => base.clone()
    .addScaledVector(fwd, f).addScaledVector(right, r).setY(y);
  const stage = customMap
    ? [at(4, -5.5, 2.7), at(7, 4.5, 2.7), at(16, 0, 0.15)]
    : [[-5.5, 2.7, -2], [4.5, 2.7, -4.5], [0, 0.15, -13]];
  enemies.enemies.forEach((e, i) => {
    const s = stage[i];
    if (!s) return;
    if (customMap) e.pos.copy(s);
    else e.pos.set(s[0], s[1], s[2]);
    e.root.position.copy(e.pos);
    e.alerted = true;
    e.frozen = true;
    e.yaw = Math.PI;
  });
  for (let i = 0; i < 40; i++) enemies.update(1 / 30, i / 30);
  // 截图模式同样走解包资产管线，便于验收
  // 截图模式：周期性开火，便于检查枪火/曳光
  let autoShots = params.has('noauto') ? 99 : 0;
  const autoFire = setInterval(() => {
    if (!started || autoShots++ > 8) { clearInterval(autoFire); return; }
    input.fireHeld = true;
    setTimeout(() => { input.fireHeld = false; }, 200);
  }, 340);
  loadAssetManifest().then(async (manifest) => {
    if (!manifest) {
      console.log('[assets] 程序化资产模式（未找到 assets/manifest.json）');
      return;
    }
    initWeaponAssetManager(manifest);
    const applied = await applyUnpackedAssets({
      manifest, world, weapons, audio,
      activeWeaponIds: desiredWeaponIds(),
      onStatus: (t) => hud.setLoadNote(t),
    });
    await weaponAssetMgr?.sync(desiredWeaponIds());
    console.log('[assets] 解包资产已接管', JSON.stringify(applied));
    window.__appliedAssets = applied;
  });
} else {
  hud.showStart(true);
}

requestAnimationFrame(frame);

// 调试接口（供自动化验收使用）
window.__demo = {
  POSE: weapons.constructor.POSE,
  WEAPONS,
  player, weapons, enemies, world, camera, scene, renderer, composer, physics, input, keys, hud, audio,
  start: startGame,
  setYaw: (y) => { player.yaw = y; },
  setAds: (on) => { input.adsHeld = !!on; },
  setFire: (on) => { input.fireHeld = !!on; },
  selectWeapon: async (id) => {
    if (!WEAPONS[id]) return weapons.current;
    if (window.__ensureWeaponLoaded) await window.__ensureWeaponLoaded(id);
    weapons.equip(id);
    return weapons.current;
  },
  fireOnce: () => {
    weapons.fireTimer = 0;
    weapons._fire();
  },
};

// ---------------- 运行时自检（?selftest） ----------------
if (location.search.includes('selftest')) {
  if (!started) {
    started = true;
    window.__demoStats.started = true;
    hud.showStart(false);
    audio.init();
    audio.enabled = false;
    // 自检期间：受伤但不致死，避免测试被 AI 打断
    player.applyDamage = (d) => {
      player.hp = Math.max(1, player.hp - d);
      player.damageFlash = 1;
    };
    hud.showDeath = () => {};
    player.respawn(world.playerSpawn, world.playerSpawnYaw);
  }
  setTimeout(() => {
    import('./selftest.js')
      .then(({ runSelfTest }) => runSelfTest({ player, weapons, enemies, physics, input, keys, audio, hud, world, camera, binds: settings.binds, settings }))
      .then((res) => {
        window.__selftest = res;
        console.log('[selftest]', JSON.stringify(res));
      })
      .catch((e) => console.error('[selftest] failed', e));
  }, 700);
}


// ---------------- 设置面板 ----------------
const settingsUI = createSettingsUI({
  settings,
  onChange: (st) => {
    applySettings();
    applyDisplaySettings();
    resetAds();
    resetCrouch();
    saveSettings(st);
    refreshTacticalKeyLabel();
  },
  onClose: () => {
    applySettings();
    applyDisplaySettings();
    // 关面板时也要清开镜状态：onChange 里有，onClose 漏了。
    // 否则切换模式下 adsToggle 会残留，关掉面板后枪一直停在开镜构图。
    resetAds();
    saveSettings(settings);
    refreshTacticalKeyLabel();
  },
});
const settingsBtn = document.getElementById('settingsBtn');
if (settingsBtn) {
  settingsBtn.addEventListener('click', (ev) => {
    ev.preventDefault();
    if (document.pointerLockElement) document.exitPointerLock();
    // 打开面板前先清开镜状态：切换模式下 adsToggle 可能因为丢失指针而残留，
    // 带着它进面板再出来，枪会停在开镜构图（缩放 1.45、位置贴脸）看起来像镜头错乱。
    resetAds();
    settingsUI.open();
  });
}
window.__settings = settings;
window.__settingsUI = settingsUI;
// 模块完整执行完才置位；index.html 有一个 3s 超时检测靠它区分
// 「模块没加载」和「加载了但中途抛错」。
window.__bootOk = true;
