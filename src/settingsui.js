import {
  ADS_MODES, BALLISTICS_MODES, CROUCH_MODES, TACTICALS, BIND_DEFS, DISPLAY_MODES, FIREARMS, HEIRLOOMS, BAT_COLORS, RESOLUTIONS,
  INPUT_DEVICES, PAD_CURVES, PAD_BIND_DEFS, PAD_AIM_ASSIST, padButtonLabel,
  codeLabel, parseResolution, resetSettings, saveSettings,
} from './settings.js';
import { firstGamepadId, watchGamepads, GamepadInput } from './gamepad.js';

// ---------------------------------------------------------------- 联机配枪锁
// 联机版的规则：活着的时候不能换配枪和战术技能，只有死亡后才能改。
// 联机层通过 window.__setLoadoutLocked 切换，单机模式下永远是 false（不锁）。
let loadoutLocked = false;
let __lockObserver = null;
let __applyingLock = false;

/** 把锁定状态套到当前 DOM 上。面板是懒渲染的，每次 render 覆盖 innerHTML 后都要重放 */
function __applyLockToDom() {
  if (__applyingLock) return;      // 防重入：写 textContent 会再次触发 observer
  __applyingLock = true;
  try {
    for (const id of ['sLoad1', 'sLoad2']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.disabled = loadoutLocked;
      el.style.opacity = loadoutLocked ? '0.45' : '';
      el.title = loadoutLocked ? '存活中锁定 · 死亡后可换' : '';
    }
    // 战术技能与配枪同一规则
    for (const btn of document.querySelectorAll('[data-tactical]')) {
      btn.disabled = loadoutLocked;
      btn.style.opacity = loadoutLocked ? '0.45' : '';
      btn.title = loadoutLocked ? '存活中锁定 · 死亡后可换' : '';
    }
    const hint = document.getElementById('sLoadHint');
    if (hint) {
      const want = loadoutLocked ? '存活中锁定 · 死亡后可换' : '死亡后可更换';
      if (hint.textContent !== want) hint.textContent = want;
    }
  } finally { __applyingLock = false; }
}

export function setLoadoutLocked(v) {
  loadoutLocked = !!v;
  __applyLockToDom();
  if (!__lockObserver) {
    const panel = document.getElementById('settingsPanel');
    if (panel && typeof MutationObserver !== 'undefined') {
      __lockObserver = new MutationObserver(() => __applyLockToDom());
      __lockObserver.observe(panel, { childList: true, subtree: true });
    }
  }
  return loadoutLocked;
}

export function isLoadoutLocked() { return loadoutLocked; }
// 联机层从 window 取，避免循环依赖
window.__setLoadoutLocked = setLoadoutLocked;

/** 设置分页：游戏性 / 键鼠 / 手柄 */
const TABS = [
  { id: 'game', label: '游戏性' },
  { id: 'kbm', label: '键鼠' },
  { id: 'pad', label: '手柄' },
];

/** 手柄连接状态的一行提示（设置页与切页刷新共用） */
function padStatusHtml() {
  const id = firstGamepadId();
  if (!id) {
    return '<span style="color:#ff8ecb">○ 未检测到手柄</span> · 插上手柄后按任意键唤醒（浏览器需一次按键才会暴露手柄）';
  }
  const name = id.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return `<span style="color:#31ff9a">● 已连接</span> · ${name}`;
}

/**
 * 设置面板：滑块 + 开镜模式 + 双槽键位捕获（支持键盘 / 鼠标键 / 滚轮）。
 * 由 main.js 传入 settings 对象与 onChange 回调，面板直接改这个对象。
 */
export function createSettingsUI({ settings, onChange, onClose }) {
  const root = document.getElementById('settingsPanel');
  const screen = document.getElementById('settingsScreen');
  if (!root || !screen) return { open() {}, close() {}, isOpen: () => false };

  /** 正在等待输入的槽位：{ action, slot } */
  let listening = null;
  /** 当前正在编辑的枪械准心 */
  let editWeapon = 'ar';
  /** 当前设置分页：game / kbm / pad */
  let activeTab = 'game';
  /** 正在等待手柄按键的动作：{ action } */
  let padListening = null;
  /** 捕获手柄按键用的轻量实例（只在监听时轮询） */
  const padCapture = new GamepadInput({
    onButton: (index, down) => {
      if (!padListening || !down) return;
      const action = padListening.action;
      const binds = settings.padBinds || {};
      // 同一颗键不能同时绑两个动作：先清掉别人对它的占用
      for (const d of PAD_BIND_DEFS) {
        if (d.id !== action && binds[d.id] === index) binds[d.id] = -1;
      }
      binds[action] = index;
      settings.padBinds = binds;
      padListening = null;
      onChange(settings);
      saveSettings(settings);
      render();
    },
  });
  let padRaf = 0;
  const chEditFor = () => (settings.crosshairs && settings.crosshairs[editWeapon]) || settings.crosshair || {};

  function render() {
    const bindRows = BIND_DEFS.map((d) => {
      const slots = settings.binds[d.id] || [null, null];
      const btn = (slot) => {
        const active = listening && listening.action === d.id && listening.slot === slot;
        return `<button class="bindbtn${active ? ' listening' : ''}${slots[slot] ? '' : ' empty'}"
          data-bind="${d.id}" data-slot="${slot}">
          ${active ? '按下新键…' : codeLabel(slots[slot])}
        </button>`;
      };
      return `<div class="bindrow">
        <span class="bindlabel">${d.label}</span>
        ${btn(0)}${btn(1)}
      </div>`;
    }).join('');

    const crouchModes = CROUCH_MODES.map((m) => `
      <button class="modebtn${settings.crouchMode === m.id ? ' on' : ''}" data-crouchmode="${m.id}">
        <b>${m.label}</b><span>${m.desc}</span>
      </button>`).join('');

    const adsModes = ADS_MODES.map((m) => `
      <button class="modebtn${settings.adsMode === m.id ? ' on' : ''}" data-adsmode="${m.id}">
        <b>${m.label}</b><span>${m.desc}</span>
      </button>`).join('');

    const tacticalModes = TACTICALS.map((m) => `
      <button class="modebtn${settings.tactical === m.id ? ' on' : ''}" data-tactical="${m.id}">
        <b>${m.label}</b><span>${m.desc}</span>
      </button>`).join('');

    const displayModes = DISPLAY_MODES.map((m) => `
      <button class="modebtn${settings.displayMode === m.id ? ' on' : ''}" data-displaymode="${m.id}">
        <b>${m.label}</b><span>${m.desc}</span>
      </button>`).join('');

    const heirloomModes = HEIRLOOMS.map((m) => `
      <button class="modebtn${settings.heirloom === m.id ? ' on' : ''}" data-heirloom="${m.id}">
        <b>${m.label}</b>${m.desc ? `<span>${m.desc}</span>` : ''}
      </button>`).join('');

    const batColorModes = BAT_COLORS.map((m) => `
      <button class="modebtn${settings.batColor === m.id ? ' on' : ''}" data-batcolor="${m.id}">
        <b><i class="batsw" style="background:${m.hex}"></i>${m.label}</b><span>${m.desc}</span>
      </button>`).join('');

    const inputDeviceModes = INPUT_DEVICES.map((m) => `
      <button class="modebtn${settings.inputDevice === m.id ? ' on' : ''}" data-inputdevice="${m.id}">
        <b>${m.label}</b><span>${m.desc}</span>
      </button>`).join('');

    const padCurveModes = PAD_CURVES.map((m) => `
      <button class="modebtn${settings.padCurve === m.id ? ' on' : ''}" data-padcurve="${m.id}">
        <b>${m.label}</b><span>${m.desc}</span>
      </button>`).join('');

    const padStatus = padStatusHtml();

    const padBindRows = PAD_BIND_DEFS.map((d) => {
      const raw = settings.padBinds ? settings.padBinds[d.id] : d.def;
      const idx = Number.isInteger(Number(raw)) ? Number(raw) : d.def;
      const active = padListening && padListening.action === d.id;
      return `<div class="bindrow">
        <span class="bindlabel">${d.label}</span>
        <button class="bindbtn${active ? ' listening' : ''}${idx >= 0 ? '' : ' empty'}"
          data-padbind="${d.id}" style="grid-column: span 2">
          ${active ? '按手柄按键…' : padButtonLabel(idx)}
        </button>
      </div>`;
    }).join('');
    // 只有选中 Rivnation 球棒时才显示涂装；选匕首时整块隐藏
    const showBatColor = settings.heirloom === 'rivnation';
    const dpiNow = settings.dpi || 1600;
    const SENS_BASE = 0.0022;
    // 180° 距离(px) 与灵敏度倍率互为反推；两个输入框任一改动都同步另一个
    const sensFrom180 = settings.sens180 > 0 ? Math.PI / (settings.sens180 * SENS_BASE) : settings.sensitivity;
    const sensSlider = Math.max(0.01, Math.min(2.5, sensFrom180));
    const sensCm = settings.sens180 > 0
      ? (settings.sens180 / dpiNow) * 2.54
      : (Math.PI / (Math.max(0.01, settings.sensitivity) * SENS_BASE)) * 2.54 / dpiNow;
    const sensLabel = (v) => (v >= 0.1 ? v.toFixed(2) : v.toFixed(3));

    const curRes = parseResolution(settings.resolution) || parseResolution('1600x900');
    const resolutions = RESOLUTIONS.map((r) => `
      <option value="${r.id}" ${settings.resolution === r.id ? 'selected' : ''}>${r.label}</option>`).join('');
    const customSelected = !RESOLUTIONS.some((r) => r.id === curRes.id);

    const chEdit = chEditFor();
    root.innerHTML = `
      <div class="stitle">设置 <em>SETTINGS</em></div>
      <div class="stabs">
        ${TABS.map((t) => `<button class="stab${activeTab === t.id ? ' on' : ''}" data-tab="${t.id}">${t.label}</button>`).join('')}
      </div>

      <div class="stabpage" data-page="game">
        <div class="sgroup">
          <div class="sgroupname">输入方式</div>
          <div class="moderow">${inputDeviceModes}</div>
          <div class="shint">选「手柄」后鼠标不再接管视角，改用右摇杆；键鼠与手柄的灵敏度是两套独立参数。</div>
        </div>
      </div>

      <div class="stabpage" data-page="kbm">
      <div class="sgroup">
        <div class="sgroupname">输入方式</div>
        <div class="moderow">${inputDeviceModes}</div>
      </div>

      <div class="sgroup">
        <div class="sgroupname">输入 · 灵敏度</div>
        <div class="sline">
          <span class="slabel">鼠标灵敏度</span>
          <input type="range" id="sSens" min="0.01" max="2.5" step="0.001" value="${sensSlider}">
          <span class="sval" id="sSensVal">${sensLabel(sensSlider)}×</span>
        </div>
        <div class="sline">
          <span class="slabel">转 180° 需要</span>
          <input type="number" id="sSens180" min="0" max="300" step="0.5" value="${sensCm > 0 ? sensCm.toFixed(1) : 0}" style="width:96px">
          <span class="sval">cm（鼠标垫距离；0=用左侧灵敏度）</span>
        </div>
        <div class="sline">
          <span class="slabel">鼠标 DPI</span>
          <input type="number" id="sDpi" min="100" max="32000" step="100" value="${dpiNow}" style="width:96px">
          <span class="sval">用于 cm 换算（默认 1600）</span>
        </div>
        <div class="sline">
          <span class="slabel">机瞄灵敏度</span>
          <input type="range" id="sAds" min="0.2" max="1.0" step="0.02" value="${settings.adsSensScale}">
          <span class="sval" id="sAdsVal">${settings.adsSensScale.toFixed(2)}×</span>
        </div>
        <label class="scheck">
          <input type="checkbox" id="sInvert" ${settings.invertY ? 'checked' : ''}>
          <span>垂直反转（Y 轴）</span>
        </label>
      </div>

      <div class="sgroup">
        <div class="sgroupname">开镜方式</div>
        <div class="moderow">${adsModes}</div>
      </div>
      </div><!-- /kbm -->

      <div class="stabpage" data-page="game">
      <div class="sgroup">
        <div class="sgroupname">战术技能 · T</div>
        <div class="moderow">${tacticalModes}</div>
      </div>

      <div class="sgroup">
        <div class="sgroupname">下蹲 / 滑铲方式</div>
        <div class="moderow">${crouchModes}</div>
      </div>

      <div class="sgroup">
        <div class="sgroupname">近战 · 传家宝</div>
        <div class="moderow">${heirloomModes}</div>
        ${showBatColor ? `
        <div class="ssection">RIVNATION 球棒涂装</div>
        <div class="moderow wrap">${batColorModes}</div>
        <div class="shint">仅对 RIVNATION 球棒生效；切换后立即改色，下一局保留。</div>` : ''}
      </div>

      <div class="sgroup">
        <div class="sgroupname">携带枪械 · 最多两把</div>
        <div class="sline">
          <span class="slabel">主武器 1</span>
          <select id="sLoad1">
            ${FIREARMS.map((f) => `<option value="${f.id}" ${settings.loadout[0] === f.id ? 'selected' : ''}>${f.label} · ${f.desc}</option>`).join('')}
          </select>
          <span class="sval">Q 循环</span>
        </div>
        <div class="sline">
          <span class="slabel">主武器 2</span>
          <select id="sLoad2">
            <option value="" ${!settings.loadout[1] ? 'selected' : ''}>不带</option>
            ${FIREARMS.map((f) => `<option value="${f.id}" ${settings.loadout[1] === f.id ? 'selected' : ''}>${f.label} · ${f.desc}</option>`).join('')}
          </select>
          <span class="sval">1 / 2 直选</span>
        </div>
        <div class="shint">Q 在两把已选枪之间切换；1 / 2 对应两个槽位，3 近战；未选的枪不会带进游戏。</div>
      </div>

      <div class="sgroup">
        <div class="sgroupname">武器 · 换弹</div>
        <label class="scheck">
          <input type="checkbox" id="sSegReload" ${settings.segmentedReload ? 'checked' : ''}>
          <span>分段式换弹（拔匣后打断，下次只插回弹匣）</span>
        </label>
        <div class="shint">开启后：弹匣拔出时当前弹药清零；此时切枪/打断，下次换弹只播放插匣段，换弹时间更短。</div>
      </div>

      <div class="sgroup">
        <div class="sgroupname">画面 · 分辨率 / 窗口</div>
        <div class="sline">
          <span class="slabel">分辨率预设</span>
          <select id="sRes">${resolutions}<option value="custom" ${customSelected ? 'selected' : ''}>自定义…</option></select>
          <span class="sval" id="sResAspect">${curRes.w}×${curRes.h}</span>
        </div>
        <div class="sline">
          <span class="slabel">自定义宽 × 高</span>
          <div class="resinputs">
            <input type="number" id="sResW" min="320" max="7680" step="1" value="${curRes.w}">
            <span>×</span>
            <input type="number" id="sResH" min="240" max="4320" step="1" value="${curRes.h}">
          </div>
          <span class="sval">拉伸铺满</span>
        </div>
        <div class="moderow">${displayModes}</div>
      </div>

      <div class="sgroup">
        <div class="sgroupname">显示 · 音频</div>
        <div class="sline">
          <span class="slabel">弹道模式</span>
          <select id="sBallistics">
            ${BALLISTICS_MODES.map((m) => `<option value="${m.id}" ${settings.ballistics === m.id ? 'selected' : ''}>${m.label} · ${m.desc}</option>`).join('')}
          </select>
          <span class="sval"></span>
        </div>
        <div class="sline">
          <span class="slabel">视野 FOV</span>
          <input type="range" id="sFov" min="70" max="115" step="1" value="${settings.fov}">
          <span class="sval" id="sFovVal">${settings.fov}°</span>
        </div>
        <div class="ssection">准星自定义</div>
        <div class="sline">
          <span class="slabel">准心所属枪械</span>
          <select id="sChWeapon">
            ${FIREARMS.map((f) => `<option value="${f.id}" ${editWeapon === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
          </select>
          <span class="sval"></span>
        </div>
        <div class="sline">
          <span class="slabel">准心颜色</span>
          <input type="color" id="sChColor" value="${chEdit.color || '#31ff9a'}">
          <span class="sval"></span>
        </div>
        <div class="sline">
          <span class="slabel">准心类型</span>
          <select id="sChType">
            <option value="cross" ${chEdit.type === 'cross' ? 'selected' : ''}>十字形</option>
            <option value="dot" ${chEdit.type === 'dot' ? 'selected' : ''}>圆点</option>
            <option value="circle" ${chEdit.type === 'circle' ? 'selected' : ''}>圆环</option>
          </select>
          <span class="sval"></span>
        </div>
        <div class="sline"><span class="slabel">外线长度</span>
          <input type="range" id="sChLen" min="0" max="24" step="1" value="${chEdit.len ?? 10}"><span class="sval" id="sChLenV">${chEdit.len ?? 10}</span></div>
        <div class="sline"><span class="slabel">外线厚度</span>
          <input type="range" id="sChThick" min="1" max="8" step="1" value="${chEdit.thick ?? 2}"><span class="sval" id="sChThickV">${chEdit.thick ?? 2}</span></div>
        <div class="sline"><span class="slabel">外线间距</span>
          <input type="range" id="sChGap" min="0" max="24" step="1" value="${chEdit.gap ?? 8}"><span class="sval" id="sChGapV">${chEdit.gap ?? 8}</span></div>
        <div class="sline"><span class="slabel">非透明度</span>
          <input type="range" id="sChAlpha" min="10" max="100" step="5" value="${chEdit.alpha ?? 100}"><span class="sval" id="sChAlphaV">${chEdit.alpha ?? 100}</span></div>
        <div class="sline">
          <span class="slabel">启用准心轮廓</span>
          <input type="checkbox" id="sChOutline" ${chEdit.outline ? 'checked' : ''}>
          <span class="sval"></span>
        </div>
        <div class="sline">
          <span class="slabel">启用中心点</span>
          <input type="checkbox" id="sChDot" ${chEdit.centerDot ? 'checked' : ''}>
          <span class="sval"></span>
        </div>
        <div class="sline">
          <span class="slabel">准心样式</span>
          <select id="sChStyle">
            <option value="static" ${chEdit.style !== 'dynamic' ? 'selected' : ''}>静态（不扩散）</option>
            <option value="dynamic" ${chEdit.style === 'dynamic' ? 'selected' : ''}>动态（随移动扩散）</option>
          </select>
          <span class="sval"></span>
        </div>
        <div class="sline">
          <span class="slabel">奔跑时隐藏准心</span>
          <input type="checkbox" id="sChHideSprint" ${chEdit.hideSprint ? 'checked' : ''}>
          <span class="sval"></span>
        </div>
        <div class="sline">
          <span class="slabel">敌人移动速度</span>
          <input type="range" id="sEnemySpeed" min="0.3" max="2.5" step="0.05" value="${settings.enemySpeed ?? 1}">
          <span class="sval" id="sEnemySpeedVal">${(settings.enemySpeed ?? 1).toFixed(2)}×</span>
        </div>
        <div class="sline">
          <span class="slabel">敌人攻击频率</span>
          <input type="range" id="sEnemyRate" min="0.3" max="2.5" step="0.05" value="${settings.enemyFireRate ?? 1}">
          <span class="sval" id="sEnemyRateVal">${(settings.enemyFireRate ?? 1).toFixed(2)}×</span>
        </div>
        <div class="sline">
          <span class="slabel">敌人数量（重新进入生效）</span>
          <input type="range" id="sEnemyCount" min="1" max="16" step="1" value="${settings.enemyCount ?? 7}">
          <span class="sval" id="sEnemyCountVal">${settings.enemyCount ?? 7} 个</span>
        </div>
        <div class="sline">
          <span class="slabel">敌人生命值</span>
          <input type="range" id="sEnemyHp" min="10" max="500" step="10" value="${settings.enemyHp ?? 100}">
          <span class="sval" id="sEnemyHpVal">${settings.enemyHp ?? 100}</span>
        </div>
        <div class="sline">
          <span class="slabel">敌人护盾值</span>
          <input type="range" id="sEnemyShield" min="0" max="500" step="10" value="${settings.enemyShield ?? 100}">
          <span class="sval" id="sEnemyShieldVal">${settings.enemyShield ?? 100}</span>
        </div>
        <div class="sline">
          <span class="slabel">主音量</span>
          <input type="range" id="sVol" min="0" max="1" step="0.02" value="${settings.volume}">
          <span class="sval" id="sVolVal">${Math.round(settings.volume * 100)}%</span>
        </div>
        <div class="sline">
          <span class="slabel">环境音 / 背景音</span>
          <input type="range" id="sAmbient" min="0" max="1" step="0.02" value="${settings.ambientVolume ?? 1}">
          <span class="sval" id="sAmbientVal">${Math.round((settings.ambientVolume ?? 1) * 100)}%</span>
        </div>
      </div>
      </div><!-- /game -->

      <div class="stabpage" data-page="kbm">
      <div class="sgroup">
        <div class="sgroupname">键位绑定 · 每个动作两个槽（左：主键　右：副键）</div>
        <div class="bindgrid">${bindRows}</div>
        <div class="bindhint">点击槽位后按键盘 / 鼠标左中右键 / 滚动滚轮；ESC 取消</div>
      </div>
      </div><!-- /kbm -->

      <div class="stabpage" data-page="pad">
        <div class="sgroup">
          <div class="sgroupname">输入方式</div>
          <div class="moderow">${inputDeviceModes}</div>
          <div class="shint" id="sPadStatus">${padStatus}</div>
        </div>

        <div class="sgroup">
          <div class="sgroupname">手柄 · 灵敏度</div>
          <div class="sline">
            <span class="slabel">基础灵敏度</span>
            <input type="range" id="sPadSens" min="0.5" max="10" step="0.1" value="${settings.padSens}">
            <span class="sval" id="sPadSensVal">${Number(settings.padSens).toFixed(1)}×</span>
          </div>
          <div class="sline">
            <span class="slabel">开镜灵敏度</span>
            <input type="range" id="sPadAds" min="0.2" max="10" step="0.1" value="${settings.padAdsSens}">
            <span class="sval" id="sPadAdsVal">${Number(settings.padAdsSens).toFixed(1)}×</span>
          </div>
          <div class="shint">3.0 ≈ 推满右摇杆每秒转 360°；开镜时自动切换到开镜灵敏度（通常设为基础值的一半左右）。</div>
        </div>

        <div class="sgroup">
          <div class="sgroupname">手柄 · 响应曲线</div>
          <div class="moderow">${padCurveModes}</div>
        </div>

        <div class="sgroup">
          <div class="sgroupname">手柄 · 辅助瞄准 / 死区</div>
          <div class="sline">
            <span class="slabel">辅助瞄准系数</span>
            <span style="grid-column: span 2; font-size:12px; color:rgba(150,215,255,.72)">
              ${PAD_AIM_ASSIST.toFixed(2)} · 固定值（不可调整）
            </span>
          </div>
          <div class="sline">
            <span class="slabel">右摇杆死区</span>
            <input type="range" id="sPadDz" min="0" max="0.5" step="0.01" value="${settings.padDeadzone}">
            <span class="sval" id="sPadDzVal">${Number(settings.padDeadzone).toFixed(2)}</span>
          </div>
          <div class="shint">辅助瞄准固定 0.30：准心贴住目标时转向速度最多降到 70%。不开放调整，避免手柄玩家靠调高系数取得不对称优势。死区用于过滤摇杆漂移。</div>
        </div>

        <div class="sgroup">
          <div class="sgroupname">手柄 · 键位绑定</div>
          <div class="bindgrid">${padBindRows}</div>
          <div class="bindhint">点槽位后按手柄上要绑定的键；ESC 取消。一颗键只能绑一个动作，冲突会自动解绑对方。左摇杆移动、右摇杆视角固定不可改。</div>
        </div>
      </div>

      <div class="sactions">
        <button class="sbtn ghost" id="sReset">恢复默认</button>
        <button class="sbtn" id="sClose">保存并关闭</button>
      </div>
    `;

    // CSS 按 data-tab 决定显示哪一页；不重渲染即可切页，保住输入焦点与滚动位置
    root.dataset.tab = activeTab;

    const on = (id, ev, fn) => {
      const el = root.querySelector(id);
      if (el) el.addEventListener(ev, fn);
    };

    const setSensLabel = (v) => {
      const el = root.querySelector('#sSensVal');
      if (el) el.textContent = `${sensLabel(v)}×`;
    };
    const setCmInput = (px) => {
      const el = root.querySelector('#sSens180');
      if (el) el.value = px > 0 ? ((px / (settings.dpi || 1600)) * 2.54).toFixed(1) : '0';
    };
    on('#sSens180', 'change', (e) => {
      const cm = Math.max(0, parseFloat(e.target.value) || 0);
      const dpi = settings.dpi || 1600;
      settings.sens180 = cm > 0 ? Math.round((cm / 2.54) * dpi) : 0;
      if (settings.sens180 > 0) {
        settings.sensitivity = Math.PI / (settings.sens180 * SENS_BASE);
        const slider = root.querySelector('#sSens');
        if (slider) slider.value = String(settings.sensitivity);
        setSensLabel(settings.sensitivity);
      }
      onChange(settings);
    });
    on('#sDpi', 'change', (e) => {
      settings.dpi = Math.max(100, Math.min(32000, Math.round(parseFloat(e.target.value) || 1600)));
      e.target.value = settings.dpi;
      const cm = Math.max(0, parseFloat(root.querySelector('#sSens180')?.value) || 0);
      if (cm > 0) {
        settings.sens180 = Math.round((cm / 2.54) * settings.dpi);
        settings.sensitivity = Math.PI / (settings.sens180 * SENS_BASE);
        const slider = root.querySelector('#sSens');
        if (slider) slider.value = String(settings.sensitivity);
        setSensLabel(settings.sensitivity);
      }
      onChange(settings);
    });
    on('#sSens', 'input', (e) => {
      settings.sensitivity = parseFloat(e.target.value);
      settings.sens180 = Math.max(0, Math.round(Math.PI / (settings.sensitivity * SENS_BASE)));
      setSensLabel(settings.sensitivity);
      setCmInput(settings.sens180);
      onChange(settings);
    });
    on('#sAds', 'input', (e) => {
      settings.adsSensScale = parseFloat(e.target.value);
      root.querySelector('#sAdsVal').textContent = `${settings.adsSensScale.toFixed(2)}×`;
      onChange(settings);
    });
    on('#sFov', 'input', (e) => {
      settings.fov = parseInt(e.target.value, 10);
      root.querySelector('#sFovVal').textContent = `${settings.fov}°`;
      onChange(settings);
    });
    on('#sRes', 'change', (e) => {
      const v = e.target.value;
      if (v === 'custom') {
        const w = root.querySelector('#sResW');
        if (w) { w.focus(); w.select?.(); }
        return;
      }
      const preset = RESOLUTIONS.find((r) => r.id === v);
      if (!preset) return;
      settings.resolution = preset.id;
      const rw = root.querySelector('#sResW');
      const rh = root.querySelector('#sResH');
      if (rw) rw.value = preset.w;
      if (rh) rh.value = preset.h;
      const asp = root.querySelector('#sResAspect');
      if (asp) asp.textContent = `${preset.w}×${preset.h}`;
      onChange(settings);
      saveSettings(settings);
    });

    const applyCustomResolution = () => {
      const rw = root.querySelector('#sResW');
      const rh = root.querySelector('#sResH');
      if (!rw || !rh) return;
      const parsed = parseResolution(`${parseInt(rw.value, 10) || 1600}x${parseInt(rh.value, 10) || 900}`)
        || parseResolution('1600x900');
      rw.value = parsed.w;
      rh.value = parsed.h;
      settings.resolution = parsed.id;
      const sel = root.querySelector('#sRes');
      if (sel) {
        const preset = RESOLUTIONS.some((r) => r.id === parsed.id);
        sel.value = preset ? parsed.id : 'custom';
      }
      const asp = root.querySelector('#sResAspect');
      if (asp) asp.textContent = `${parsed.w}×${parsed.h}`;
      onChange(settings);
      saveSettings(settings);
    };
    on('#sResW', 'change', applyCustomResolution);
    on('#sResH', 'change', applyCustomResolution);
    on('#sBallistics', 'change', (e) => {
      settings.ballistics = BALLISTICS_MODES.some((m) => m.id === e.target.value) ? e.target.value : 'visual';
      onChange(settings);
    });
    const ch = () => chEditFor();
    const syncCrosshairInputs = () => {
      const c = ch();
      const set = (sel, v) => { const el = root.querySelector(sel); if (el) el.value = v; };
      set('#sChColor', c.color || '#31ff9a');
      set('#sChType', c.type || 'cross');
      set('#sChLen', c.len ?? 10);
      set('#sChThick', c.thick ?? 2);
      set('#sChGap', c.gap ?? 8);
      set('#sChAlpha', c.alpha ?? 100);
      set('#sChStyle', c.style === 'dynamic' ? 'dynamic' : 'static');
      const ol = root.querySelector('#sChOutline'); if (ol) ol.checked = !!c.outline;
      const dot = root.querySelector('#sChDot'); if (dot) dot.checked = !!c.centerDot;
      const hs = root.querySelector('#sChHideSprint'); if (hs) hs.checked = !!c.hideSprint;
      const vals = { sChLenV: c.len ?? 10, sChThickV: c.thick ?? 2, sChGapV: c.gap ?? 8, sChAlphaV: c.alpha ?? 100 };
      for (const [id, v] of Object.entries(vals)) { const el = root.querySelector('#' + id); if (el) el.textContent = v; }
    };
    on('#sChWeapon', 'change', (e) => {
      editWeapon = FIREARMS.some((f) => f.id === e.target.value) ? e.target.value : 'ar';
      syncCrosshairInputs();
    });
    on('#sChColor', 'input', (e) => { ch().color = e.target.value; onChange(settings); });
    on('#sChType', 'change', (e) => { ch().type = e.target.value; onChange(settings); });
    on('#sChLen', 'input', (e) => { ch().len = +e.target.value; root.querySelector('#sChLenV').textContent = e.target.value; onChange(settings); });
    on('#sChThick', 'input', (e) => { ch().thick = +e.target.value; root.querySelector('#sChThickV').textContent = e.target.value; onChange(settings); });
    on('#sChGap', 'input', (e) => { ch().gap = +e.target.value; root.querySelector('#sChGapV').textContent = e.target.value; onChange(settings); });
    on('#sChAlpha', 'input', (e) => { ch().alpha = +e.target.value; root.querySelector('#sChAlphaV').textContent = e.target.value; onChange(settings); });
    on('#sChStyle', 'change', (e) => { ch().style = e.target.value; onChange(settings); });
    on('#sChOutline', 'change', (e) => { ch().outline = e.target.checked; onChange(settings); });
    on('#sChDot', 'change', (e) => { ch().centerDot = e.target.checked; onChange(settings); });
    on('#sChHideSprint', 'change', (e) => { ch().hideSprint = e.target.checked; onChange(settings); });
    on('#sEnemySpeed', 'input', (e) => {
      settings.enemySpeed = parseFloat(e.target.value);
      root.querySelector('#sEnemySpeedVal').textContent = `${settings.enemySpeed.toFixed(2)}×`;
      onChange(settings);
    });
    on('#sEnemyRate', 'input', (e) => {
      settings.enemyFireRate = parseFloat(e.target.value);
      root.querySelector('#sEnemyRateVal').textContent = `${settings.enemyFireRate.toFixed(2)}×`;
      onChange(settings);
    });
    on('#sEnemyCount', 'input', (e) => {
      settings.enemyCount = Math.max(1, Math.min(16, Math.round(Number(e.target.value) || 7)));
      root.querySelector('#sEnemyCountVal').textContent = `${settings.enemyCount} 个`;
      onChange(settings);
    });
    on('#sEnemyHp', 'input', (e) => {
      settings.enemyHp = Math.max(10, Math.min(1000, Math.round(Number(e.target.value) || 100)));
      root.querySelector('#sEnemyHpVal').textContent = settings.enemyHp;
      onChange(settings);
    });
    on('#sEnemyShield', 'input', (e) => {
      settings.enemyShield = Math.max(0, Math.min(1000, Math.round(Number(e.target.value) || 0)));
      root.querySelector('#sEnemyShieldVal').textContent = settings.enemyShield;
      onChange(settings);
    });
    on('#sVol', 'input', (e) => {
      settings.volume = parseFloat(e.target.value);
      root.querySelector('#sVolVal').textContent = `${Math.round(settings.volume * 100)}%`;
      onChange(settings);
    });
    on('#sAmbient', 'input', (e) => {
      settings.ambientVolume = parseFloat(e.target.value);
      root.querySelector('#sAmbientVal').textContent = `${Math.round(settings.ambientVolume * 100)}%`;
      onChange(settings);
    });
    on('#sInvert', 'change', (e) => {
      settings.invertY = e.target.checked;
      onChange(settings);
    });
    on('#sSegReload', 'change', (e) => {
      settings.segmentedReload = e.target.checked;
      onChange(settings);
      saveSettings(settings);
    });
    on('#sReset', 'click', () => {
      const def = resetSettings();
      Object.assign(settings, def);
      onChange(settings);
      render();
    });
    on('#sClose', 'click', () => {
      saveSettings(settings);
      close();
    });

    root.querySelectorAll('[data-adsmode]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.adsMode = btn.dataset.adsmode;
        onChange(settings);
        render();
      });
    });

    root.querySelectorAll('[data-tactical]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.tactical = btn.dataset.tactical;
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    root.querySelectorAll('[data-crouchmode]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.crouchMode = btn.dataset.crouchmode;
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    root.querySelectorAll('[data-displaymode]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.displayMode = btn.dataset.displaymode;
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    root.querySelectorAll('[data-heirloom]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.heirloom = btn.dataset.heirloom;
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    root.querySelectorAll('[data-batcolor]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.batColor = btn.dataset.batcolor;
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    const commitLoadout = (slot, value) => {
      const cur = [settings.loadout[0] || 'ar', settings.loadout[1] || ''];
      if (slot === 0) {
        if (!value) return;
        if (cur[1] === value) cur[1] = cur[0];
        cur[0] = value;
      } else if (!value) {
        cur[1] = '';
      } else if (cur[0] === value) {
        if (!cur[1]) return;
        cur[0] = cur[1];
        cur[1] = value;
      } else {
        cur[1] = value;
      }
      settings.loadout = cur.filter(Boolean).slice(0, 2);
      if (!settings.loadout.length) settings.loadout = ['ar'];
      onChange(settings);
      saveSettings(settings);
      render();
    };
    on('#sLoad1', 'change', (e) => commitLoadout(0, e.target.value));
    on('#sLoad2', 'change', (e) => commitLoadout(1, e.target.value));

    root.querySelectorAll('[data-bind]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        listening = { action: btn.dataset.bind, slot: Number(btn.dataset.slot) };
        render();
      });
    });

    // ---- 分页切换：只切 CSS 显示，不重建 DOM ----
    root.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        activeTab = btn.dataset.tab;
        root.dataset.tab = activeTab;
        root.querySelectorAll('[data-tab]').forEach((b) => {
          b.classList.toggle('on', b.dataset.tab === activeTab);
        });
        // 切到手柄页时刷新一次插拔状态
        if (activeTab === 'pad') {
          const st = root.querySelector('#sPadStatus');
          if (st) st.innerHTML = padStatusHtml();
        }
      });
    });

    // ---- 输入方式（键鼠 / 手柄）----
    root.querySelectorAll('[data-inputdevice]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.inputDevice = btn.dataset.inputdevice === 'pad' ? 'pad' : 'kbm';
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    // ---- 手柄响应曲线 ----
    root.querySelectorAll('[data-padcurve]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.padCurve = btn.dataset.padcurve === 'linear' ? 'linear' : 'classic';
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    // ---- 手柄滑块 ----
    on('#sPadSens', 'input', (e) => {
      settings.padSens = parseFloat(e.target.value);
      const el = root.querySelector('#sPadSensVal');
      if (el) el.textContent = `${settings.padSens.toFixed(1)}×`;
      onChange(settings);
    });
    on('#sPadAds', 'input', (e) => {
      settings.padAdsSens = parseFloat(e.target.value);
      const el = root.querySelector('#sPadAdsVal');
      if (el) el.textContent = `${settings.padAdsSens.toFixed(1)}×`;
      onChange(settings);
    });
    on('#sPadDz', 'input', (e) => {
      settings.padDeadzone = parseFloat(e.target.value);
      const el = root.querySelector('#sPadDzVal');
      if (el) el.textContent = settings.padDeadzone.toFixed(2);
      onChange(settings);
    });

    // ---- 手柄键位：点槽位进入捕获，等待手柄按键 ----
    root.querySelectorAll('[data-padbind]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        padListening = { action: btn.dataset.padbind };
        render();
      });
    });

    // 进入捕获态时开始逐帧读手柄，捕获到就停
    if (padListening && !padRaf) {
      const tick = () => {
        if (!padListening) { padRaf = 0; return; }
        padCapture.poll(settings);
        padRaf = requestAnimationFrame(tick);
      };
      padRaf = requestAnimationFrame(tick);
    }
  }

  /** 写入绑定：清掉同槽位的旧值；同一 code 若占了另一个槽则不重复 */
  function commitBind(code) {
    if (!listening) return;
    const { action, slot } = listening;
    const arr = settings.binds[action] || [null, null];
    while (arr.length < 2) arr.push(null);
    const other = slot === 0 ? 1 : 0;
    if (arr[other] === code) arr[other] = null;
    arr[slot] = code;
    settings.binds[action] = arr;
    listening = null;
    onChange(settings);
    saveSettings(settings);
    render();
  }

  function onKeyDown(ev) {
    // 手柄捕获态：ESC 取消
    if (padListening && ev.code === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      padListening = null;
      render();
      return;
    }
    if (!listening) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.code === 'Escape') {
      listening = null;
      render();
      return;
    }
    commitBind(ev.code);
  }

  function onWheel(ev) {
    if (!listening) return;
    ev.preventDefault();
    ev.stopPropagation();
    commitBind(ev.deltaY > 0 ? 'WheelDown' : 'WheelUp');
  }

  function onMouseDown(ev) {
    if (!listening) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.button === 1) return;       // 中键留给系统滚动检测
    commitBind(`Mouse${ev.button}`);
  }

  function open() {
    screen.classList.remove('hidden');
    render();
    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('wheel', onWheel, { passive: false, capture: true });
    window.addEventListener('mousedown', onMouseDown, { capture: true });
  }

  function close() {
    listening = null;
    padListening = null;
    if (padRaf) { cancelAnimationFrame(padRaf); padRaf = 0; }
    screen.classList.add('hidden');
    window.removeEventListener('keydown', onKeyDown, { capture: true });
    window.removeEventListener('wheel', onWheel, { capture: true });
    window.removeEventListener('mousedown', onMouseDown, { capture: true });
    saveSettings(settings);
    onClose?.();
  }

  screen.addEventListener('mousedown', (e) => {
    if (e.target === screen) close();
  });

  return { open, close, isOpen: () => !screen.classList.contains('hidden') };
}
