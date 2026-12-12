import {
  ADS_MODES, BALLISTICS_MODES, CROUCH_MODES, TACTICALS, BIND_DEFS, DISPLAY_MODES, FIREARMS, HEIRLOOMS, BAT_COLORS, PROWLER_SKINS, R99_SKINS, PEACEKEEPER_SKINS, RESOLUTIONS,
  INPUT_DEVICES, PAD_CURVES, PAD_BIND_DEFS, PAD_AIM_ASSIST, padButtonLabel,
  WEAPON_OPTICS, DEFAULT_WEAPON_OPTIC, OPTIC_SPECS, CURSE_MAG_DELTA, cursedAttachmentsFor, defaultWeaponMods,
  OPTIC_RETICLE_KEYS, OPTIC_RETICLE_LABELS, OPTIC_RETICLE_STYLES, DEFAULT_OPTIC_RETICLES, normalizeOpticReticles, renderOpticReticleSvg,
  codeLabel, parseResolution, resetSettings, saveSettings,
} from './settings.js';
import { firstGamepadId, GamepadInput } from './gamepad.js';

// ---------------------------------------------------------------- 联机配枪锁
// 联机版的规则：活着的时候不能换配枪和战术技能，只有死亡后才能改。
// 联机层通过 window.__setLoadoutLocked 切换，单机模式下永远是 false（不锁）。
let loadoutLocked = false;
let __lockObserver = null;
let __applyingLock = false;

/** 把锁定状态套到当前 DOM 上。面板是懒渲染的，每次 render 覆盖 innerHTML 后都要重放 */
function __applyLockToDom() {
  if (__applyingLock) return;
  __applyingLock = true;
  try {
    for (const id of ['sLoad1', 'sLoad2']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.disabled = loadoutLocked;
      el.style.opacity = loadoutLocked ? '0.45' : '';
      el.title = loadoutLocked ? '存活中锁定 · 死亡后可换' : '';
    }
    for (const btn of document.querySelectorAll('[data-tactical], [data-mod-optic], [data-mod-curse]')) {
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
if (typeof window !== 'undefined') window.__setLoadoutLocked = setLoadoutLocked;

/** 设置 6 分页：游戏性 / 军械库 / 准心 / 画面与音频 / 键鼠 / 手柄 */
const TABS = [
  { id: 'game', label: '游戏性' },
  { id: 'loadout', label: '军械库' },
  { id: 'crosshair', label: '准心' },
  { id: 'video', label: '画面与音频' },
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

/** 实时准心 SVG 预览（与 HUD 准心参数一致） */
function renderCrosshairSvg(c) {
  const col = c.color || '#31ff9a';
  const alpha = Math.max(0.1, Math.min(1, (c.alpha ?? 100) / 100));
  const len = c.len ?? 10;
  const thick = c.thick ?? 2;
  const gap = c.gap ?? 8;
  const outline = !!c.outline;
  const type = c.type || 'cross';
  const cx = 70, cy = 70;

  const drawLayer = (strokeCol, extraW) => {
    const w = thick + extraW;
    const parts = [];
    if (type === 'cross' && len > 0) {
      parts.push(
        `<line x1="${cx - gap - len}" y1="${cy}" x2="${cx - gap}" y2="${cy}" stroke="${strokeCol}" stroke-width="${w}" stroke-linecap="butt"/>`,
        `<line x1="${cx + gap}" y1="${cy}" x2="${cx + gap + len}" y2="${cy}" stroke="${strokeCol}" stroke-width="${w}" stroke-linecap="butt"/>`,
        `<line x1="${cx}" y1="${cy - gap - len}" x2="${cx}" y2="${cy - gap}" stroke="${strokeCol}" stroke-width="${w}" stroke-linecap="butt"/>`,
        `<line x1="${cx}" y1="${cy + gap}" x2="${cx}" y2="${cy + gap + len}" stroke="${strokeCol}" stroke-width="${w}" stroke-linecap="butt"/>`
      );
    } else if (type === 'circle') {
      const r = Math.max(5, gap + len * 0.5);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${strokeCol}" stroke-width="${w}"/>`);
    } else if (type === 'dot') {
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${Math.max(2, thick) + extraW * 0.5}" fill="${strokeCol}"/>`);
    }
    if (c.centerDot && type !== 'dot') {
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${Math.max(1.5, thick * 0.65) + extraW * 0.5}" fill="${strokeCol}"/>`);
    }
    return parts.join('');
  };

  return `<svg viewBox="0 0 140 140" width="140" height="140" style="opacity:${alpha}">
    ${outline ? drawLayer('rgba(0,0,0,0.88)', 2.4) : ''}
    ${drawLayer(col, 0)}
  </svg>`;
}

/**
 * 设置面板：6 分页独立滚动 + 固定顶栏/底栏 + 准心实时预览 + 键鼠/手柄双套捕获（保留联机配枪锁与回主页）。
 */
export function createSettingsUI({ settings, onChange, onClose }) {
  const root = document.getElementById('settingsPanel');
  const screen = document.getElementById('settingsScreen');
  if (!root || !screen) return { open() {}, close() {}, isOpen: () => false };

  let listening = null;
  let editWeapon = 'ar';
  let editOpticRet = '1x';
  let editModWeapon = (settings.loadout && settings.loadout[0]) || 'ar';
  let activeTab = 'game';
  let chLightBg = false;
  let padListening = null;
  const padCapture = new GamepadInput({
    onButton: (index, down) => {
      if (!padListening || !down) return;
      const action = padListening.action;
      const binds = settings.padBinds || {};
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
  const optRetEditFor = () => {
    if (!settings.opticReticles || typeof settings.opticReticles !== 'object') {
      settings.opticReticles = normalizeOpticReticles(null);
    }
    if (!settings.opticReticles[editOpticRet]) {
      settings.opticReticles[editOpticRet] = { ...(DEFAULT_OPTIC_RETICLES[editOpticRet] || DEFAULT_OPTIC_RETICLES['1x']) };
    }
    return settings.opticReticles[editOpticRet];
  };
  const modEditFor = () => {
    if (!settings.weaponMods || typeof settings.weaponMods !== 'object') settings.weaponMods = defaultWeaponMods();
    if (!settings.weaponMods[editModWeapon]) {
      settings.weaponMods[editModWeapon] = { optic: DEFAULT_WEAPON_OPTIC[editModWeapon] || null, curse: 'none' };
    }
    return settings.weaponMods[editModWeapon];
  };

  function render() {
    const prevBodyScroll = root.querySelector('.sbody')?.scrollTop || 0;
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

    const modCur = modEditFor();
    const modOpticIds = WEAPON_OPTICS[editModWeapon] || null;
    const modOpticBtns = modOpticIds ? modOpticIds.map((oid) => {
      const sp = OPTIC_SPECS[oid];
      return `<button class="modebtn${modCur.optic === oid ? ' on' : ''}" data-mod-optic="${oid}">
        <b>${sp.label}</b><span>${sp.desc}</span>
      </button>`;
    }).join('') : '';
    const modDelta = CURSE_MAG_DELTA[editModWeapon] || 0;
    const modCurseBtns = cursedAttachmentsFor(editModWeapon).map((a) => {
      let buff = a.buff;
      let curse = a.curse;
      if (a.id === 'mag') buff = `弹匣容量 +${modDelta}`;
      else if (a.id === 'stock') {
        buff = (editModWeapon === 'sniper' || editModWeapon === 'laser')
          ? '持枪不减速 · 开镜=原持枪移速 · 射速/换弹 ×1.3'
          : '持枪不减速 · 开镜=原持枪移速';
        curse = `弹匣容量 -${modDelta}`;
      }
      const isNone = a.id === 'none';
      return `<button class="modebtn${modCur.curse === a.id ? ' on' : ''}" data-mod-curse="${a.id}">
        <b>${a.label}</b>
        <span class="${isNone ? '' : 'modbuff'}">${isNone ? buff : `＋ ${buff}`}</span>
        <span class="${isNone ? '' : 'modcurse'}">${isNone ? curse : `－ ${curse}`}</span>
      </button>`;
    }).join('');
    const modInLoadout = (settings.loadout || []).includes(editModWeapon);

    const heirloomModes = HEIRLOOMS.map((m) => `
      <button class="modebtn${settings.heirloom === m.id ? ' on' : ''}" data-heirloom="${m.id}">
        <b>${m.label}</b>${m.desc ? `<span>${m.desc}</span>` : ''}
      </button>`).join('');

    const batColorModes = BAT_COLORS.map((m) => `
      <button class="modebtn${settings.batColor === m.id ? ' on' : ''}" data-batcolor="${m.id}">
        <b><i class="batsw" style="background:${m.hex}"></i>${m.label}</b><span>${m.desc}</span>
      </button>`).join('');

    const prowlerSkinModes = PROWLER_SKINS.map((m) => `
      <button class="modebtn${(settings.prowlerSkin || 'original') === m.id ? ' on' : ''}" data-prowlerskin="${m.id}">
        <b><i class="batsw" style="background:${m.hex}"></i>${m.label}</b><span>${m.desc}</span>
      </button>`).join('');

    const r99SkinModes = R99_SKINS.map((m) => `
      <button class="modebtn${(settings.r99Skin || 'original') === m.id ? ' on' : ''}" data-r99skin="${m.id}">
        <b><i class="batsw" style="background:${m.hex}"></i>${m.label}</b><span>${m.desc}</span>
      </button>`).join('');

    const pkSkinModes = PEACEKEEPER_SKINS.map((m) => `
      <button class="modebtn${(settings.peacekeeperSkin || 'original') === m.id ? ' on' : ''}" data-pkskin="${m.id}">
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

    const showBatColor = settings.heirloom === 'rivnation';
    const dpiNow = settings.dpi || 1600;
    const SENS_BASE = 0.0022;
    const sensFrom180 = settings.sens180 > 0 ? Math.PI / (settings.sens180 * SENS_BASE) : settings.sensitivity;
    const sensSlider = Math.max(0.005, Math.min(2.5, sensFrom180));
    const sensCm = settings.sens180 > 0
      ? (settings.sens180 / dpiNow) * 2.54
      : (Math.PI / (Math.max(0.005, settings.sensitivity) * SENS_BASE)) * 2.54 / dpiNow;
    const sensLabel = (v) => (v >= 0.1 ? v.toFixed(2) : v.toFixed(3));

    const curRes = parseResolution(settings.resolution) || parseResolution('1600x900');
    const resolutions = RESOLUTIONS.map((r) => `
      <option value="${r.id}" ${settings.resolution === r.id ? 'selected' : ''}>${r.label}</option>`).join('');
    const customSelected = !RESOLUTIONS.some((r) => r.id === curRes.id);

    const chEdit = chEditFor();
    const deviceLabel = settings.inputDevice === 'pad' ? '手柄模式' : '键鼠模式';

    root.innerHTML = `
      <div class="shead">
        <div class="stopbar">
          <div class="stitle">设置 <em>SETTINGS</em></div>
          <div class="sbadge">当前输入：<b>${deviceLabel}</b></div>
        </div>
        <div class="stabs" role="tablist">
          ${TABS.map((t) => `<button class="stab${activeTab === t.id ? ' on' : ''}" data-tab="${t.id}" role="tab">${t.label}</button>`).join('')}
        </div>
      </div>

      <div class="sbody">
        <!-- ==================== 1. 游戏性 ==================== -->
        <div class="stabpage" data-page="game">
          <div class="sgroup">
            <div class="sgroupname">移动与操作 <small>自动冲刺 · 滑铲 · 输入设备</small></div>
            <label class="stogglerow">
              <div class="stoggleinfo">
                <b>始终奔跑（Always Sprint）</b>
                <span>向前移动（W / 左摇杆前推）时自动保持冲刺，无需按住 Shift / L3；开镜或按蹲时自动暂停。</span>
              </div>
              <input type="checkbox" class="stoggle" id="sAlwaysSprint" ${settings.alwaysSprint ? 'checked' : ''}>
            </label>
            <div class="ssection">下蹲 / 滑铲方式</div>
            <div class="moderow">${crouchModes}</div>
            <div class="ssection">输入方式</div>
            <div class="moderow">${inputDeviceModes}</div>
          </div>

          <div class="sgroup">
            <div class="sgroupname">战斗与换弹</div>
            <div class="sline">
              <span class="slabel">弹道模式</span>
              <select id="sBallistics">
                ${BALLISTICS_MODES.map((m) => `<option value="${m.id}" ${settings.ballistics === m.id ? 'selected' : ''}>${m.label} · ${m.desc}</option>`).join('')}
              </select>
              <span class="sval"></span>
            </div>
            <label class="stogglerow" style="margin-top:10px">
              <div class="stoggleinfo">
                <b>分段式换弹</b>
                <span>拔出弹匣时清零当前弹药；若此时切枪打断，下次换弹只需插回新弹匣，耗时更短。</span>
              </div>
              <input type="checkbox" class="stoggle" id="sSegReload" ${settings.segmentedReload ? 'checked' : ''}>
            </label>
          </div>

          <div class="sgroup">
            <div class="sgroupname">单机靶场 · AI 敌人参数 <small>仅单人练习生效（数量重进生效）</small></div>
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
              <span class="slabel">敌人数量</span>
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
          </div>
        </div>

        <!-- ==================== 2. 军械库 ==================== -->
        <div class="stabpage" data-page="loadout">
          <div class="sgroup">
            <div class="sgroupname">战术技能 · T <small id="sLoadHint">${loadoutLocked ? '存活中锁定 · 死亡后可换' : ''}</small></div>
            <div class="moderow">${tacticalModes}</div>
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
            <div class="sgroupname">定制武器 · 瞄具与诅咒配件 <small>每把武器独立保存，可不选诅咒配件</small></div>
            <div class="sline">
              <span class="slabel">定制目标枪械</span>
              <select id="sModWeapon">
                ${FIREARMS.map((f) => `<option value="${f.id}" ${editModWeapon === f.id ? 'selected' : ''}>${f.label} · ${f.desc}</option>`).join('')}
              </select>
              <span class="sval">${modInLoadout ? '已携带' : '备选'}</span>
            </div>
            <div class="ssection">瞄具倍率</div>
            ${modOpticIds
              ? `<div class="moderow wrap">${modOpticBtns}</div>`
              : `<div class="shint" style="margin-top:0">该武器使用固定原厂瞄具（仅 R-99 / PROWLER / NEMESIS / HAVOC 支持换镜）。</div>`}
            <div class="ssection">诅咒配件（单选 · 允许无配件）</div>
            <div class="moderow wrap">${modCurseBtns}</div>
            ${editModWeapon === 'prowler' ? `
            <div class="ssection">猎兽换色皮肤</div>
            <div class="moderow wrap">${prowlerSkinModes}</div>
            <div class="shint">切换后立即生效，下一局保留。</div>` : ''}
            ${editModWeapon === 'ar' ? `
            <div class="ssection">R-99 换色皮肤</div>
            <div class="moderow wrap">${r99SkinModes}</div>
            <div class="shint">切换后立即改变枪身贴图与击杀进化流光/流雾颜色，下一局保留。</div>` : ''}
            ${editModWeapon === 'shotgun' ? `
            <div class="ssection">和平捍卫者换色皮肤</div>
            <div class="moderow wrap">${pkSkinModes}</div>
            <div class="shint">切换后立即生效，下一局保留。</div>` : ''}
          </div>

          <div class="sgroup">
            <div class="sgroupname">近战 · 传家宝</div>
            <div class="moderow">${heirloomModes}</div>
            ${showBatColor ? `
            <div class="ssection">RIVNATION 球棒涂装</div>
            <div class="moderow wrap">${batColorModes}</div>
            <div class="shint">仅对 RIVNATION 球棒生效；切换后立即改色，下一局保留。</div>` : ''}
          </div>
        </div>

        <!-- ==================== 3. 准心 ==================== -->
        <div class="stabpage" data-page="crosshair">
          <div class="chgrid">
            <div class="chprevcard">
              <div class="sgroupname" style="margin-bottom:4px">实时预览</div>
              <div class="chprevbox${chLightBg ? ' light' : ''}" id="sChPrevBox">
                <div id="sChPreviewSvg">${renderCrosshairSvg(chEdit)}</div>
              </div>
              <button class="chbgbtn" id="sChBgToggle" type="button">
                切换预览背景：${chLightBg ? '明亮晴空' : '深色暗场'}
              </button>
              <div class="shint" style="margin-top:0">按枪械独立保存，修改立即同步到实战 HUD。</div>
            </div>

            <div class="sgroup" style="margin-bottom:0">
              <div class="sgroupname">准心参数</div>
              <div class="sline">
                <span class="slabel">所属枪械</span>
                <select id="sChWeapon">
                  ${FIREARMS.map((f) => `<option value="${f.id}" ${editWeapon === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
                </select>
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
              <div class="sline">
                <span class="slabel">准心样式</span>
                <select id="sChStyle">
                  <option value="static" ${chEdit.style !== 'dynamic' ? 'selected' : ''}>静态（不扩散）</option>
                  <option value="dynamic" ${chEdit.style === 'dynamic' ? 'selected' : ''}>动态（随移动扩散）</option>
                </select>
                <span class="sval"></span>
              </div>
              <div class="sline">
                <span class="slabel">准心颜色</span>
                <input type="color" id="sChColor" value="${chEdit.color || '#31ff9a'}">
                <span class="sval" id="sChColorVal">${(chEdit.color || '#31ff9a').toUpperCase()}</span>
              </div>
              <div class="sline">
                <span class="slabel">外线长度</span>
                <input type="range" id="sChLen" min="0" max="24" step="1" value="${chEdit.len ?? 10}">
                <span class="sval" id="sChLenV">${chEdit.len ?? 10}</span>
              </div>
              <div class="sline">
                <span class="slabel">外线厚度</span>
                <input type="range" id="sChThick" min="1" max="8" step="1" value="${chEdit.thick ?? 2}">
                <span class="sval" id="sChThickV">${chEdit.thick ?? 2}</span>
              </div>
              <div class="sline">
                <span class="slabel">外线间距</span>
                <input type="range" id="sChGap" min="0" max="24" step="1" value="${chEdit.gap ?? 8}">
                <span class="sval" id="sChGapV">${chEdit.gap ?? 8}</span>
              </div>
              <div class="sline">
                <span class="slabel">不透明度</span>
                <input type="range" id="sChAlpha" min="10" max="100" step="5" value="${chEdit.alpha ?? 100}">
                <span class="sval" id="sChAlphaV">${chEdit.alpha ?? 100}%</span>
              </div>
              <div class="chchecks">
                <label class="chcheckpill"><span>准心轮廓</span><input type="checkbox" class="stoggle" id="sChOutline" ${chEdit.outline ? 'checked' : ''}></label>
                <label class="chcheckpill"><span>中心点</span><input type="checkbox" class="stoggle" id="sChDot" ${chEdit.centerDot ? 'checked' : ''}></label>
                <label class="chcheckpill"><span>奔跑隐藏</span><input type="checkbox" class="stoggle" id="sChHideSprint" ${chEdit.hideSprint ? 'checked' : ''}></label>
              </div>
            </div>
          </div>

          <div class="chgrid" style="margin-top:14px">
            <div class="chprevcard">
              <div class="sgroupname" style="margin-bottom:4px">开镜准心预览</div>
              <div class="chprevbox${chLightBg ? ' light' : ''}" id="sOptRetPrevBox">
                <div id="sOptRetPreviewSvg">${(optRetEditFor().style === 'none' && !optRetEditFor().showScale) ? '<span style="color:rgba(255,255,255,.45);font-size:12px">已隐藏</span>' : renderOpticReticleSvg(optRetEditFor(), 88)}</div>
              </div>
              <div class="shint" style="margin-top:0">按瞄具类型（机瞄 / 1× / 2× / 3×）独立保存颜色与样式。</div>
            </div>

            <div class="sgroup" style="margin-bottom:0">
              <div class="sgroupname">瞄具开镜准心定制</div>
              <div class="sline">
                <span class="slabel">目标瞄具</span>
                <select id="sOptRetKey">
                  ${OPTIC_RETICLE_KEYS.map((k) => `<option value="${k}" ${editOpticRet === k ? 'selected' : ''}>${OPTIC_RETICLE_LABELS[k]}</option>`).join('')}
                </select>
                <span class="sval"></span>
              </div>
              <div class="sline">
                <span class="slabel">准心样式</span>
                <select id="sOptRetStyle">
                  ${OPTIC_RETICLE_STYLES.map((s) => `<option value="${s.id}" ${optRetEditFor().style === s.id ? 'selected' : ''}>${s.label}</option>`).join('')}
                </select>
                <span class="sval"></span>
              </div>
              <div class="sline">
                <span class="slabel">准心颜色</span>
                <input type="color" id="sOptRetColor" value="${optRetEditFor().color || '#ff3b52'}">
                <span class="sval" id="sOptRetColorVal">${(optRetEditFor().color || '#ff3b52').toUpperCase()}</span>
              </div>
              <div class="sline">
                <span class="slabel">准心大小</span>
                <input type="range" id="sOptRetSize" min="0.5" max="2.0" step="0.05" value="${optRetEditFor().size ?? 1.0}">
                <span class="sval" id="sOptRetSizeV">${Number(optRetEditFor().size ?? 1.0).toFixed(2)}×</span>
              </div>
              <div class="sline">
                <span class="slabel">准心粗细</span>
                <input type="range" id="sOptRetThick" min="0.5" max="2.5" step="0.1" value="${optRetEditFor().thick ?? 1.0}">
                <span class="sval" id="sOptRetThickV">${Number(optRetEditFor().thick ?? 1.0).toFixed(1)}×</span>
              </div>
              <div id="sOptRetScaleGroup" style="${editOpticRet === '3x' ? '' : 'display:none'}">
                <div class="sline">
                  <span class="slabel">3× 测距刻度</span>
                  <input type="checkbox" class="stoggle" id="sOptRetScale" ${optRetEditFor().showScale ? 'checked' : ''}>
                  <span class="sval" id="sOptRetScaleVal">${optRetEditFor().showScale ? '开启' : '关闭'}</span>
                </div>
                <div class="sline">
                  <span class="slabel">刻度颜色</span>
                  <input type="color" id="sOptRetScaleColor" value="${optRetEditFor().scaleColor || '#4fe3ff'}">
                  <span class="sval" id="sOptRetScaleColorVal">${(optRetEditFor().scaleColor || '#4fe3ff').toUpperCase()}</span>
                </div>
                <div class="sline">
                  <span class="slabel">刻度大小</span>
                  <input type="range" id="sOptRetScaleSize" min="0.5" max="2.0" step="0.05" value="${optRetEditFor().scaleSize ?? 1.0}">
                  <span class="sval" id="sOptRetScaleSizeV">${Number(optRetEditFor().scaleSize ?? 1.0).toFixed(2)}×</span>
                </div>
                <div class="sline">
                  <span class="slabel">刻度粗细</span>
                  <input type="range" id="sOptRetScaleThick" min="0.5" max="2.5" step="0.1" value="${optRetEditFor().scaleThick ?? 1.0}">
                  <span class="sval" id="sOptRetScaleThickV">${Number(optRetEditFor().scaleThick ?? 1.0).toFixed(1)}×</span>
                </div>
              </div>
              <div class="sline">
                <span class="slabel">重置该瞄具</span>
                <button class="sbtn ghost" id="sOptRetReset" type="button" style="padding:5px 12px;font-size:12px">恢复默认</button>
                <span class="sval"></span>
              </div>
            </div>
          </div>
        </div>

        <!-- ==================== 4. 画面与音频 ==================== -->
        <div class="stabpage" data-page="video">
          <div class="sgroup">
            <div class="sgroupname">画面 · 分辨率与窗口</div>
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
            <div class="ssection">窗口模式</div>
            <div class="moderow">${displayModes}</div>
          </div>

          <div class="sgroup">
            <div class="sgroupname">视角视野</div>
            <div class="sline">
              <span class="slabel">视野 FOV</span>
              <input type="range" id="sFov" min="70" max="115" step="1" value="${settings.fov}">
              <span class="sval" id="sFovVal">${settings.fov}°</span>
            </div>
            <div class="shint">FOV 严格固定为该设定值，不随移动速度、滑铲、跑墙或钩锁变化（仅开镜时缩放）。</div>
          </div>

          <div class="sgroup">
            <div class="sgroupname">音频</div>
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
        </div>

        <!-- ==================== 5. 键鼠 ==================== -->
        <div class="stabpage" data-page="kbm">
          <div class="sgroup">
            <div class="sgroupname">鼠标灵敏度与开镜</div>
            <div class="sline">
              <span class="slabel">鼠标灵敏度</span>
              <input type="range" id="sSens" min="0.005" max="2.5" step="0.001" value="${sensSlider}">
              <span class="sval" id="sSensVal">${sensLabel(sensSlider)}×</span>
            </div>
            <div class="sline">
              <span class="slabel">转 180° 需要</span>
              <input type="number" id="sSens180" min="0" max="300" step="0.5" value="${sensCm > 0 ? sensCm.toFixed(1) : 0}" style="width:96px">
              <span class="sval">cm</span>
            </div>
            <div class="sline">
              <span class="slabel">鼠标 DPI</span>
              <input type="number" id="sDpi" min="100" max="32000" step="100" value="${dpiNow}" style="width:96px">
              <span class="sval">cm 换算用</span>
            </div>
            <div class="sline">
              <span class="slabel">机瞄灵敏度</span>
              <input type="range" id="sAds" min="0.2" max="1.0" step="0.02" value="${settings.adsSensScale}">
              <span class="sval" id="sAdsVal">${settings.adsSensScale.toFixed(2)}×</span>
            </div>
            <label class="stogglerow" style="margin-top:8px">
              <div class="stoggleinfo">
                <b>垂直反转（Y 轴）</b>
                <span>向上推鼠标向下看、向下拉鼠标向上看。</span>
              </div>
              <input type="checkbox" class="stoggle" id="sInvert" ${settings.invertY ? 'checked' : ''}>
            </label>
            <div class="ssection">开镜方式</div>
            <div class="moderow">${adsModes}</div>
          </div>

          <div class="sgroup">
            <div class="sgroupname">键位绑定 <small>左：主键　右：副键（支持滚轮 TS）</small></div>
            <div class="bindgrid">${bindRows}</div>
            <div class="bindhint">点击槽位后按键盘 / 鼠标左中右键 / 滚动滚轮；ESC 取消。</div>
          </div>
        </div>

        <!-- ==================== 6. 手柄 ==================== -->
        <div class="stabpage" data-page="pad">
          <div class="sgroup">
            <div class="sgroupname">输入方式与连接状态</div>
            <div class="moderow">${inputDeviceModes}</div>
            <div class="shint" id="sPadStatus">${padStatus}</div>
          </div>

          <div class="sgroup">
            <div class="sgroupname">手柄灵敏度与响应曲线</div>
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
            <div class="ssection">响应曲线</div>
            <div class="moderow">${padCurveModes}</div>
            <div class="shint">3.0 ≈ 推满右摇杆每秒转 360°；开镜时自动切换到开镜灵敏度。</div>
          </div>

          <div class="sgroup">
            <div class="sgroupname">辅助瞄准与摇杆死区</div>
            <div class="sline">
              <span class="slabel">辅助瞄准系数</span>
              <span style="grid-column: span 2; font-size:12px; color:rgba(150,215,255,.78)">
                ${PAD_AIM_ASSIST.toFixed(2)} · Apex PC 固定标准（不可调整）
              </span>
            </div>
            <div class="sline">
              <span class="slabel">右摇杆死区</span>
              <input type="range" id="sPadDz" min="0" max="0.5" step="0.01" value="${settings.padDeadzone}">
              <span class="sval" id="sPadDzVal">${Number(settings.padDeadzone).toFixed(2)}</span>
            </div>
            <div class="shint">对齐 Apex PC 0.30 辅助瞄准：推动摇杆时启用 0.30 旋转跟枪 + 38% 气泡减速（高倍狙击镜与墙体后关闭）。</div>
          </div>

          <div class="sgroup">
            <div class="sgroupname">手柄键位绑定</div>
            <div class="bindgrid">${padBindRows}</div>
            <div class="bindhint">点槽位后按手柄上要绑定的键；ESC 取消。一颗键只能绑一个动作，冲突会自动解绑对方。</div>
          </div>
        </div>
      </div>

      <div class="sactions">
        <button class="sbtn ghost" id="sHome" style="margin-right:auto">回到主页面</button>
        <button class="sbtn ghost" id="sReset">恢复默认</button>
        <button class="sbtn" id="sClose">保存并关闭</button>
      </div>
    `;

    root.dataset.tab = activeTab;
    __applyLockToDom();
    const sbodyAfter = root.querySelector('.sbody');
    if (sbodyAfter && prevBodyScroll > 0) sbodyAfter.scrollTop = prevBodyScroll;

    const on = (id, ev, fn) => {
      const el = root.querySelector(id);
      if (el) el.addEventListener(ev, fn);
    };

    const updateChPreview = () => {
      const box = root.querySelector('#sChPreviewSvg');
      if (box) box.innerHTML = renderCrosshairSvg(chEditFor());
    };
    const updateOptRetPreview = () => {
      const cur = optRetEditFor();
      const box = root.querySelector('#sOptRetPreviewSvg');
      if (box) {
        box.innerHTML = (cur.style === 'none' && !cur.showScale)
          ? '<span style="color:rgba(255,255,255,.45);font-size:12px">已隐藏</span>'
          : renderOpticReticleSvg(cur, 88);
      }
      const sty = root.querySelector('#sOptRetStyle');
      if (sty) sty.value = cur.style;
      const col = root.querySelector('#sOptRetColor');
      if (col) col.value = cur.color;
      const cv = root.querySelector('#sOptRetColorVal');
      if (cv) cv.textContent = (cur.color || '#ff3b52').toUpperCase();
      const rsz = root.querySelector('#sOptRetSize');
      if (rsz) rsz.value = String(cur.size ?? 1.0);
      const rszv = root.querySelector('#sOptRetSizeV');
      if (rszv) rszv.textContent = `${Number(cur.size ?? 1.0).toFixed(2)}×`;
      const rth = root.querySelector('#sOptRetThick');
      if (rth) rth.value = String(cur.thick ?? 1.0);
      const rthv = root.querySelector('#sOptRetThickV');
      if (rthv) rthv.textContent = `${Number(cur.thick ?? 1.0).toFixed(1)}×`;
      const scGrp = root.querySelector('#sOptRetScaleGroup');
      if (scGrp) scGrp.style.display = editOpticRet === '3x' ? '' : 'none';
      const sc = root.querySelector('#sOptRetScale');
      if (sc) sc.checked = !!cur.showScale;
      const scv = root.querySelector('#sOptRetScaleVal');
      if (scv) scv.textContent = cur.showScale ? '开启' : '关闭';
      const scol = root.querySelector('#sOptRetScaleColor');
      if (scol) scol.value = cur.scaleColor || '#4fe3ff';
      const scolv = root.querySelector('#sOptRetScaleColorVal');
      if (scolv) scolv.textContent = (cur.scaleColor || '#4fe3ff').toUpperCase();
      const ssz = root.querySelector('#sOptRetScaleSize');
      if (ssz) ssz.value = String(cur.scaleSize ?? 1.0);
      const sszv = root.querySelector('#sOptRetScaleSizeV');
      if (sszv) sszv.textContent = `${Number(cur.scaleSize ?? 1.0).toFixed(2)}×`;
      const sth = root.querySelector('#sOptRetScaleThick');
      if (sth) sth.value = String(cur.scaleThick ?? 1.0);
      const sthv = root.querySelector('#sOptRetScaleThickV');
      if (sthv) sthv.textContent = `${Number(cur.scaleThick ?? 1.0).toFixed(1)}×`;
    };

    const setSensLabel = (v) => {
      const el = root.querySelector('#sSensVal');
      if (el) el.textContent = `${sensLabel(v)}×`;
    };
    const setCmInput = (px) => {
      const el = root.querySelector('#sSens180');
      if (el) el.value = px > 0 ? ((px / (settings.dpi || 1600)) * 2.54).toFixed(1) : '0';
    };
    const applySens180Input = (e) => {
      const cm = Math.max(0, parseFloat(e.target.value) || 0);
      const dpi = settings.dpi || 1600;
      settings.sens180 = cm > 0 ? (cm / 2.54) * dpi : 0;
      if (settings.sens180 > 0) {
        settings.sensitivity = Math.PI / (settings.sens180 * SENS_BASE);
        const slider = root.querySelector('#sSens');
        if (slider) slider.value = String(Math.max(0.005, Math.min(2.5, settings.sensitivity)));
        setSensLabel(settings.sensitivity);
      }
      onChange(settings);
    };
    on('#sSens180', 'input', applySens180Input);
    on('#sSens180', 'change', applySens180Input);
    const applyDpiInput = (e) => {
      const parsed = parseFloat(e.target.value);
      if (!Number.isFinite(parsed) || parsed < 100) return;
      settings.dpi = Math.max(100, Math.min(32000, Math.round(parsed)));
      const cm = Math.max(0, parseFloat(root.querySelector('#sSens180')?.value) || 0);
      if (cm > 0) {
        settings.sens180 = (cm / 2.54) * settings.dpi;
        settings.sensitivity = Math.PI / (settings.sens180 * SENS_BASE);
        const slider = root.querySelector('#sSens');
        if (slider) slider.value = String(Math.max(0.005, Math.min(2.5, settings.sensitivity)));
        setSensLabel(settings.sensitivity);
      }
      onChange(settings);
    };
    on('#sDpi', 'input', applyDpiInput);
    on('#sDpi', 'change', (e) => { applyDpiInput(e); e.target.value = settings.dpi; });
    on('#sSens', 'input', (e) => {
      settings.sensitivity = parseFloat(e.target.value);
      settings.sens180 = Math.PI / (settings.sensitivity * SENS_BASE);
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
      const cv = root.querySelector('#sChColorVal'); if (cv) cv.textContent = (c.color || '#31ff9a').toUpperCase();
      const vals = { sChLenV: c.len ?? 10, sChThickV: c.thick ?? 2, sChGapV: c.gap ?? 8, sChAlphaV: `${c.alpha ?? 100}%` };
      for (const [id, v] of Object.entries(vals)) { const el = root.querySelector('#' + id); if (el) el.textContent = v; }
      updateChPreview();
    };
    on('#sChBgToggle', 'click', () => {
      chLightBg = !chLightBg;
      const pb = root.querySelector('#sChPrevBox');
      if (pb) pb.classList.toggle('light', chLightBg);
      const opb = root.querySelector('#sOptRetPrevBox');
      if (opb) opb.classList.toggle('light', chLightBg);
      const btn = root.querySelector('#sChBgToggle');
      if (btn) btn.textContent = `切换预览背景：${chLightBg ? '明亮晴空' : '深色暗场'}`;
    });
    on('#sOptRetKey', 'change', (e) => {
      editOpticRet = OPTIC_RETICLE_KEYS.includes(e.target.value) ? e.target.value : '1x';
      updateOptRetPreview();
    });
    on('#sOptRetStyle', 'change', (e) => {
      optRetEditFor().style = e.target.value;
      updateOptRetPreview();
      onChange(settings);
      saveSettings(settings);
    });
    on('#sOptRetColor', 'input', (e) => {
      optRetEditFor().color = e.target.value;
      updateOptRetPreview();
      onChange(settings);
    });
    on('#sOptRetColor', 'change', () => { saveSettings(settings); });
    on('#sOptRetSize', 'input', (e) => { optRetEditFor().size = parseFloat(e.target.value); updateOptRetPreview(); onChange(settings); });
    on('#sOptRetSize', 'change', () => { saveSettings(settings); });
    on('#sOptRetThick', 'input', (e) => { optRetEditFor().thick = parseFloat(e.target.value); updateOptRetPreview(); onChange(settings); });
    on('#sOptRetThick', 'change', () => { saveSettings(settings); });
    on('#sOptRetScale', 'change', (e) => {
      optRetEditFor().showScale = !!e.target.checked;
      updateOptRetPreview();
      onChange(settings);
      saveSettings(settings);
    });
    on('#sOptRetScaleColor', 'input', (e) => { optRetEditFor().scaleColor = e.target.value; updateOptRetPreview(); onChange(settings); });
    on('#sOptRetScaleColor', 'change', () => { saveSettings(settings); });
    on('#sOptRetScaleSize', 'input', (e) => { optRetEditFor().scaleSize = parseFloat(e.target.value); updateOptRetPreview(); onChange(settings); });
    on('#sOptRetScaleSize', 'change', () => { saveSettings(settings); });
    on('#sOptRetScaleThick', 'input', (e) => { optRetEditFor().scaleThick = parseFloat(e.target.value); updateOptRetPreview(); onChange(settings); });
    on('#sOptRetScaleThick', 'change', () => { saveSettings(settings); });
    on('#sOptRetReset', 'click', () => {
      const def = DEFAULT_OPTIC_RETICLES[editOpticRet] || DEFAULT_OPTIC_RETICLES['1x'];
      settings.opticReticles[editOpticRet] = { ...def };
      updateOptRetPreview();
      onChange(settings);
      saveSettings(settings);
    });
    on('#sChWeapon', 'change', (e) => {
      editWeapon = FIREARMS.some((f) => f.id === e.target.value) ? e.target.value : 'ar';
      syncCrosshairInputs();
    });
    on('#sChColor', 'input', (e) => {
      ch().color = e.target.value;
      const cv = root.querySelector('#sChColorVal');
      if (cv) cv.textContent = e.target.value.toUpperCase();
      updateChPreview();
      onChange(settings);
    });
    on('#sChType', 'change', (e) => { ch().type = e.target.value; updateChPreview(); onChange(settings); });
    on('#sChLen', 'input', (e) => { ch().len = +e.target.value; root.querySelector('#sChLenV').textContent = e.target.value; updateChPreview(); onChange(settings); });
    on('#sChThick', 'input', (e) => { ch().thick = +e.target.value; root.querySelector('#sChThickV').textContent = e.target.value; updateChPreview(); onChange(settings); });
    on('#sChGap', 'input', (e) => { ch().gap = +e.target.value; root.querySelector('#sChGapV').textContent = e.target.value; updateChPreview(); onChange(settings); });
    on('#sChAlpha', 'input', (e) => { ch().alpha = +e.target.value; root.querySelector('#sChAlphaV').textContent = `${e.target.value}%`; updateChPreview(); onChange(settings); });
    on('#sChStyle', 'change', (e) => { ch().style = e.target.value; onChange(settings); });
    on('#sChOutline', 'change', (e) => { ch().outline = e.target.checked; updateChPreview(); onChange(settings); });
    on('#sChDot', 'change', (e) => { ch().centerDot = e.target.checked; updateChPreview(); onChange(settings); });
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
    on('#sAlwaysSprint', 'change', (e) => {
      settings.alwaysSprint = e.target.checked;
      onChange(settings);
      saveSettings(settings);
    });
    on('#sSegReload', 'change', (e) => {
      settings.segmentedReload = e.target.checked;
      onChange(settings);
      saveSettings(settings);
    });

    // 回到主页面 = 回到「单人 / 联机」选择。设置已实时写入 localStorage，只清模式记忆。
    on('#sHome', 'click', () => {
      listening = null;
      padListening = null;
      if (padRaf) { cancelAnimationFrame(padRaf); padRaf = 0; }
      try { onChange(settings); } catch { /* ignore */ }
      for (const k of ['mp.mode', 'mp.map', 'mp.pending']) {
        try { localStorage.removeItem(k); } catch { /* ignore */ }
        try { sessionStorage.removeItem(k); } catch { /* ignore */ }
      }
      try {
        const u = new URL(location.href);
        for (const p of ['mp', 'solo', 'map', 'reset']) u.searchParams.delete(p);
        location.href = u.pathname + (u.search || '');
        return;
      } catch { /* fallback */ }
      location.reload();
    });

    on('#sReset', 'click', () => {
      listening = null;
      padListening = null;
      if (padRaf) { cancelAnimationFrame(padRaf); padRaf = 0; }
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
        if (loadoutLocked) return;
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

    root.querySelectorAll('[data-prowlerskin]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.prowlerSkin = btn.dataset.prowlerskin;
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    root.querySelectorAll('[data-r99skin]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.r99Skin = btn.dataset.r99skin;
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    root.querySelectorAll('[data-pkskin]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.peacekeeperSkin = btn.dataset.pkskin;
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    const commitLoadout = (slot, value) => {
      if (loadoutLocked) return;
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

    const rerenderKeepScroll = () => {
      const body = root.querySelector('.sbody');
      const top = body ? body.scrollTop : 0;
      render();
      const body2 = root.querySelector('.sbody');
      if (body2) body2.scrollTop = top;
    };
    on('#sModWeapon', 'change', (e) => {
      editModWeapon = FIREARMS.some((f) => f.id === e.target.value) ? e.target.value : 'ar';
      rerenderKeepScroll();
    });
    root.querySelectorAll('[data-mod-optic]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (loadoutLocked) return;
        modEditFor().optic = btn.dataset.modOptic;
        onChange(settings);
        saveSettings(settings);
        rerenderKeepScroll();
      });
    });
    root.querySelectorAll('[data-mod-curse]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (loadoutLocked) return;
        modEditFor().curse = btn.dataset.modCurse;
        onChange(settings);
        saveSettings(settings);
        rerenderKeepScroll();
      });
    });

    root.querySelectorAll('[data-bind]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        padListening = null;
        if (padRaf) { cancelAnimationFrame(padRaf); padRaf = 0; }
        listening = { action: btn.dataset.bind, slot: Number(btn.dataset.slot) };
        render();
      });
    });

    // ---- 分页切换：只切 CSS 显示 + 重置滚动顶，不重建 DOM ----
    root.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (padListening) {
          padListening = null;
          if (padRaf) { cancelAnimationFrame(padRaf); padRaf = 0; }
        }
        listening = null;
        activeTab = btn.dataset.tab;
        root.dataset.tab = activeTab;
        root.querySelectorAll('[data-tab]').forEach((b) => {
          b.classList.toggle('on', b.dataset.tab === activeTab);
        });
        const body = root.querySelector('.sbody');
        if (body) body.scrollTop = 0;
        if (activeTab === 'pad') {
          const st = root.querySelector('#sPadStatus');
          if (st) st.innerHTML = padStatusHtml();
        }
      });
    });

    root.querySelectorAll('[data-inputdevice]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.inputDevice = btn.dataset.inputdevice === 'pad' ? 'pad' : 'kbm';
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

    root.querySelectorAll('[data-padcurve]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        settings.padCurve = btn.dataset.padcurve === 'linear' ? 'linear' : 'classic';
        onChange(settings);
        saveSettings(settings);
        render();
      });
    });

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

    root.querySelectorAll('[data-padbind]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        listening = null;
        padCapture.syncPrev();
        padListening = { action: btn.dataset.padbind };
        render();
      });
    });

    if (padListening && !padRaf) {
      const tick = () => {
        if (!padListening) { padRaf = 0; return; }
        padCapture.poll(settings, { emitActions: false });
        padRaf = requestAnimationFrame(tick);
      };
      padRaf = requestAnimationFrame(tick);
    }
  }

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
    if (ev.button === 1) return;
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
