// HUD 控制器：只做 DOM 状态同步，不参与游戏逻辑
import { DEFAULT_OPTIC_RETICLES, normalizeOpticReticles, renderOpticReticleSvg } from './settings.js';

export class HUD {
  constructor() {
    this.el = {
      crosshair: document.getElementById('crosshair'),
      scopeOverlay: document.getElementById('scopeOverlay'),
      hitmarker: document.getElementById('hitmarker'),
      mag: document.getElementById('mag'),
      reserve: document.getElementById('reserve'),
      weaponName: document.getElementById('weaponName'),
      firemode: document.getElementById('firemode'),
      nemesisBar: document.getElementById('nemesisBar'),
      nemesisFill: document.getElementById('nemesisFill'),
      nemesisPct: document.getElementById('nemesisPct'),
      weaponUpgrade: document.getElementById('weaponUpgrade'),
      upgradeTxt: document.getElementById('upgradeTxt'),
      upgradeFill: document.getElementById('upgradeFill'),
      hp: document.getElementById('hp'),
      hpfill: document.getElementById('hpfill'),
      shieldfill: document.getElementById('shieldfill'),
      buffTip: document.getElementById('buffTip'),
      frRing: document.getElementById('frRing'),
      frFg: document.querySelector('#frRing .fg'),
      frText: document.getElementById('frText'),
      healGhost: document.getElementById('healGhost'),
      breakFx: document.getElementById('breakFx'),
      breakText: document.getElementById('breakText'),
      autoReloadTip: document.getElementById('autoReloadTip'),
      shieldGhost: document.getElementById('shieldGhost'),
      hpGhost: document.getElementById('hpGhost'),
      tSpeed: document.getElementById('tSpeed'),
      tSpeedBar: document.getElementById('tSpeedBar'),
      tState: document.getElementById('tState'),
      tVert: document.getElementById('tVert'),
      tFov: document.getElementById('tFov'),
      tFrame: document.getElementById('tFrame'),
      tPos: document.getElementById('tPos'),
      fps: document.getElementById('fps'),
      killcount: document.getElementById('killcount'),
      alivecount: document.getElementById('alivecount'),
      killfeed: document.getElementById('killfeed'),
      combo: document.getElementById('combo'),
      damage: document.getElementById('damage'),
      help: document.getElementById('help'),
      start: document.getElementById('startScreen'),
      death: document.getElementById('deathScreen'),
      respawnNote: document.getElementById('respawnNote'),
      loadNote: document.getElementById('loadNote'),
      stShots: document.getElementById('stShots'),
      stDamage: document.getElementById('stDamage'),
      stHeads: document.getElementById('stHeads'),
      stKills: document.getElementById('stKills'),
      stAcc: document.getElementById('stAcc'),
      stScore: document.getElementById('stScore'),
      tVm: document.getElementById('tVm'),
      tNodes: document.getElementById('tNodes'),
      killSkulls: document.getElementById('killSkulls'),
      scoreFloat: document.getElementById('scoreFloat'),
      dmgLayer: document.getElementById('dmgLayer'),
      ability: document.getElementById('ability'),
      abilityName: document.getElementById('abilityName'),
      abilityState: document.getElementById('abilityState'),
      abilityFill: document.getElementById('abilityFill'),
      tacticalHint: document.getElementById('tacticalHint'),
      tacticalHintTitle: document.getElementById('tacticalHintTitle'),
      tacticalHintText: document.getElementById('tacticalHintText'),
      grappleReticle: document.getElementById('grappleReticle'),
      grappleDist: document.getElementById('grappleDist'),
      portalFlash: document.getElementById('portalFlash'),
      tacticalKey: document.getElementById('tacticalKey'),
      tacticalKeyHelp: document.getElementById('tacticalKeyHelp'),
    };
    this.fpsAcc = 0;
    this.fpsFrames = 0;
    this.kills = 0;
    this.damageDealt = 0;
    this.score = 0;
    this.skulls = 0;
    this._skullTimer = 0;
    this.lastKill = -10;
    this.comboTimer = 0;
    this._hmTimer = 0;
    this.helpTimer = 12;
    this._c = Object.create(null);
  }

  _setText(key, el, val) {
    if (!el) return;
    const s = String(val);
    if (this._c[key] !== s) { this._c[key] = s; el.textContent = s; }
  }

  _setStyle(key, el, prop, val) {
    if (!el) return;
    if (this._c[key] !== val) { this._c[key] = val; el.style[prop] = val; }
  }

  setWeapon(def, mag, reserve) {
    this._def = def;
    this.el.weaponName.textContent = def.name;
    this.el.firemode.textContent = def.kind === 'melee'
      ? (def.id === 'knife2' ? 'MELEE · RIVNATION' : 'MELEE · HOPSCOTCH')
      : (def.id === 'smg' ? 'BURST · Energy Rounds'
        : def.id === 'shotgun' ? 'PUMP · Shotgun Shells'
        : def.id === 'sniper' ? 'BOLT · Sniper Ammo'
        : def.id === 'laser' ? 'CHARGE · Sniper Ammo'
        : def.id === 'prowler' ? 'BURST · Heavy Rounds'
        : def.id === 'havoc' ? 'CHARGE AUTO · Energy Ammo'
        : 'AUTO · Light Rounds');
    if (this.el.reserve) this.el.reserve.dataset.size = String(def.mag || 30);
    delete this._c.fm;
    this.setAmmo(mag, reserve);
  }

  setAbility(name, state, ratio = 1) {
    if (!this.el.ability) return;
    this._setText('abN', this.el.abilityName, name);
    this._setText('abS', this.el.abilityState, state);
    const pct = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
    this._setStyle('abW', this.el.abilityFill, 'width', pct);
    const rdy = ratio >= 0.999 && state === 'READY';
    if (this._c.abR !== rdy) { this._c.abR = rdy; this.el.ability.classList.toggle('ready', rdy); }
  }

  /** 传送门穿梭时的全屏过渡闪光 */
  portalFlash() {
    const el = this.el.portalFlash;
    if (!el) return;
    el.classList.add('on');
    clearTimeout(this._portalFlashTimer);
    this._portalFlashTimer = setTimeout(() => el.classList.remove('on'), 170);
  }

  /** 长按 T 预览时的小字：title 为 null 时隐藏 */
  /** 右下角技能键提示：改键后要跟着变，不能一直写死 T */
  setTacticalKey(label) {
    if (this.el.tacticalKey) this.el.tacticalKey.textContent = label;
    if (this.el.tacticalKeyHelp) this.el.tacticalKeyHelp.textContent = label;
  }

  setFireModeKey(label) {
    this._fireModeKey = label || 'B';
    delete this._c.upgTxt;
  }

  /** 探路者钩锁中央状态环：mode = 'off' | 'far' | 'ready' | 'enemy' */
  setGrappleReticle(mode = 'off', dist = 0) {
    const el = this.el.grappleReticle;
    if (!el) return;
    const on = mode !== 'off';
    if (this._c.grMode !== mode) {
      this._c.grMode = mode;
      el.classList.toggle('on', on);
      el.classList.toggle('ready', mode === 'ready');
      el.classList.toggle('enemy', mode === 'enemy');
    }
    const label = (!on || mode === 'far') ? '' : (mode === 'enemy' ? `GRAB ${dist.toFixed(0)}m` : `${dist.toFixed(0)}m`);
    this._setText('grD', this.el.grappleDist, label);
  }

  setTacticalHint(title, text, tone = '') {
    const el = this.el.tacticalHint;
    if (!el) return;
    if (!title || !text) {
      el.classList.remove('on');
      return;
    }
    el.classList.add('on');
    el.classList.toggle('bad', tone === 'bad');
    if (this.el.tacticalHintTitle) this.el.tacticalHintTitle.textContent = title;
    if (this.el.tacticalHintText) this.el.tacticalHintText.textContent = text;
  }

  setAmmo(mag, reserve) {
    // 近战不显示弹药（优先用 setWeapon 记下的 def，避免 __demo 尚未初始化时误判）
    const w = window.__demo && window.__demo.weapons;
    const def = this._def || (w && w.def);
    const isMelee = !!(def && def.kind === 'melee');
    if (isMelee) {
      if (this.el.mag) this.el.mag.textContent = '';
      if (this.el.reserve) this.el.reserve.textContent = '';
      if (this.el.ammoWrap) this.el.ammoWrap.style.opacity = '0';
      return;
    }
    if (this.el.ammoWrap) this.el.ammoWrap.style.opacity = '1';
    this.el.mag.textContent = mag;
    this.el.reserve.textContent = (reserve === Infinity || reserve === undefined) ? '∞' : reserve;
    this.el.mag.classList.toggle('low', mag > 0 && mag <= Math.ceil(this._magSize() * 0.3));
    this.el.mag.classList.toggle('empty', mag === 0);
  }

  _magSize() {
    return parseInt(this.el.reserve.dataset.size || '30', 10) || 30;
  }

  setSpread(deg, adsT, weapon, converge = 0, fovDeg = 100) {
    const el = this.el.crosshair;
    if (!el) return;
    const cfg = this._chBase || {};
    // PEACEKEEPER：腰射和开镜都用圆圈，半径直接等于当前散布在屏幕上的投影。
    // 腰射→开镜只改「半径」和「是否显示中心点」，圈本身不换形状，所以不会突变。
    if (weapon === 'shotgun') {
      el.dataset.type = 'circle';
      el.classList.toggle('ads-shotgun', adsT > 0.5);
      const h = window.innerHeight || 900;
      const fovRad = Math.max(8, fovDeg) * Math.PI / 180;
      // 角半径 → 屏幕像素：tan(θ)·(h/2)/tan(fov/2)
      const rPx = Math.tan(deg * Math.PI / 180) * (h / 2) / Math.tan(fovRad / 2);
      // CSS 里圆半径 = --gap + 1px，所以减掉 1
      const gap = Math.max(4, Math.min(h * 0.48, rPx - 1));
      el.style.setProperty('--gap', `${gap.toFixed(1)}px`);
      return;
    }
    // 其它枪把残留的开镜霰弹枪状态清掉
    el.classList.remove('ads-shotgun');
    if (el.dataset.type === 'circle' && (cfg.type || 'cross') !== 'circle') {
      el.dataset.type = cfg.type || 'cross';
    }
    if ((cfg.style || 'static') === 'static') {
      // 静态：永远保持配置的最小间距，移动/跳跃/射击都不扩散
      el.style.setProperty('--gap', `${cfg.gap ?? 8}px`);
    } else {
      // 动态：随扩散量张开（上限 2.35 倍）
      const gap = (cfg.gap ?? 8) + deg * 2.35 * (1 - adsT * 0.55);
      el.style.setProperty('--gap', `${gap.toFixed(1)}px`);
    }
    // 不在这里改 opacity：开镜显隐交给 .ads-ar/.ads-smg/.ads-shotgun 类，否则红点会被压成透明
  }

  setCrosshairVisible(v) {
    this.el.crosshair.style.display = v ? 'block' : 'none';
  }

  /** CS 式狙击镜：黑边圆形镜片 + 独立准星，同时隐藏普通准心 */
  setScope(on) {
    const want = !!on;
    if (this._scopeOn === want) return;
    this._scopeOn = want;
    this.el.scopeOverlay?.classList.toggle('on', want);
    this.el.crosshair?.classList.toggle('ads-sniper', want);
  }

  hitmarker(head = false) {
    const el = this.el.hitmarker;
    el.classList.toggle('head', head);
    el.classList.add('on');
    clearTimeout(this._hmTimer);
    this._hmTimer = setTimeout(() => el.classList.remove('on'), head ? 190 : 130);
  }

  killfeed(text, kill = true) {
    const d = document.createElement('div');
    d.textContent = text;
    this.el.killfeed.appendChild(d);
    if (kill) this.kills++;
    if (this.el.killcount) this.el.killcount.textContent = this.kills;
    setTimeout(() => d.remove(), 3200);
    while (this.el.killfeed.children.length > 5) this.el.killfeed.firstChild.remove();
  }

  addDamage(amount) {
    this.damageDealt += amount;
  }

  /** 加分：命中按伤害 1:1，击杀 +100 */
  addScore(points, label) {
    if (!points) return;
    this.score += points;
    if (this.el.stScore) this.el.stScore.textContent = this.score.toLocaleString('en-US');
    if (label) this._flashScore(label);
    else if (points >= 100) this._flashScore(`ENEMY KILLED +${points}`);
  }

  _flashScore(text) {
    const el = this.el.scoreFloat;
    if (!el) return;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;          // 重启动画
    el.classList.add('show');
  }

  /** 击杀骷髅：一排最多 6 个，3.5s 无击杀清空 */
  /** 复仇女神能量条（0..1；传入 <0 隐藏） */
  setNemesisCharge(charge, upgraded = false) {
    const bar = this.el.nemesisBar;
    if (!bar) return;
    const on = charge >= 0;
    bar.classList.toggle('on', on);
    if (!on) return;
    const c = Math.max(0, Math.min(1, charge || 0));
    const pct = Math.round(c * 100);
    bar.classList.toggle('max', pct >= 99);
    this._setStyle('nemW', this.el.nemesisFill, 'width', `${pct}%`);
    const label = pct >= 99 ? (upgraded ? 'MAX · 2×' : 'MAX') : `${pct}%`;
    this._setText('nemTxt', this.el.nemesisPct, label);
  }

  /** 哈沃克/复仇女神/猎兽 600 伤害升级进度与 B 键开火模式提示 */
  setWeaponUpgrade(info) {
    const row = this.el.weaponUpgrade;
    if (!row) return;
    if (!info) {
      row.classList.remove('on', 'done');
      return;
    }
    row.classList.add('on');
    row.classList.toggle('done', !!info.upgraded);
    if (info.upgraded) {
      let txt = 'UPGRADED';
      const fmKey = this._fireModeKey || 'B';
      if (info.id === 'havoc') {
        txt = info.altActive ? `[${fmKey}] 涡轮增压：启用` : `[${fmKey}] 涡轮增压：禁用`;
        this._setText('fm', this.el.firemode, info.altActive ? 'TURBO AUTO · Energy Ammo' : 'CHARGE AUTO · Energy Ammo');
      } else if (info.id === 'prowler') {
        txt = info.altActive ? `[${fmKey}] 全自动模式` : `[${fmKey}] 五连发模式`;
        this._setText('fm', this.el.firemode, info.altActive ? 'AUTO · Heavy Rounds' : 'BURST · Heavy Rounds');
      } else if (info.id === 'smg') {
        txt = '涡轮增压';
      }
      this._setText('upgTxt', this.el.upgradeTxt, txt);
    } else {
      const pct = Math.round((Math.min(info.threshold, info.damage) / Math.max(1, info.threshold)) * 100);
      this._setText('upgTxt', this.el.upgradeTxt, `升级 ${info.damage}/${info.threshold}`);
      this._setStyle('upgW', this.el.upgradeFill, 'width', `${pct}%`);
    }
  }

  /** 屏幕中央武器升级/切模式提示（复用 #autoReloadTip） */
  weaponNotice(title, sub = '') {
    const el = this.el.autoReloadTip;
    if (!el) return;
    el.textContent = '';
    const b = document.createElement('b');
    b.textContent = String(title || '');
    el.appendChild(b);
    if (sub) el.appendChild(document.createTextNode(` · ${sub}`));
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
    clearTimeout(this._autoReloadT);
    this._autoReloadT = setTimeout(() => el.classList.remove('on'), 2000);
  }

  /** 收起武器自动装填：屏幕中央提示（位置接近碎甲大字） */
  autoReloadNotice(weaponId) {
    const el = this.el.autoReloadTip;
    if (!el) return;
    const label = weaponId === 'smg' ? 'NEMESIS'
      : weaponId === 'ar' ? 'R-99'
      : weaponId === 'shotgun' ? 'PEACEKEEPER'
      : weaponId === 'sniper' ? 'KRABER'
      : String(weaponId || 'WEAPON').toUpperCase();
    el.textContent = '';
    const b = document.createElement('b');
    b.textContent = label;
    el.appendChild(b);
    el.appendChild(document.createTextNode(' Auto Reloaded'));
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
    clearTimeout(this._autoReloadTimer);
    this._autoReloadTimer = setTimeout(() => el.classList.remove('on'), 1600);
  }

  /** 碎甲提示：Apex 风格的「护甲破碎」大字 + 全屏蓝色冲击 */
  shieldBreak() {
    const fx = this.el.breakFx;
    const tx = this.el.breakText;
    if (fx) { fx.classList.add('on'); }
    if (tx) { tx.classList.add('on'); }
    clearTimeout(this._brkTimer);
    this._brkTimer = setTimeout(() => {
      fx && fx.classList.remove('on');
      tx && tx.classList.remove('on');
    }, 620);
  }

  /** 碎甲后快速换弹：右下角倒计时圆环（自己用 rAF 驱动，与主循环解耦） */
  startFastReloadRing(ms = 4000) {
    if (!this.el.frRing) return;
    this._frStart = performance.now();
    this._frDur = ms;
    this.el.frRing.classList.add('on');
    this.el.frText.classList.add('on');
    if (this._frRaf) cancelAnimationFrame(this._frRaf);
    const tick = () => {
      const t = Math.min(1, (performance.now() - this._frStart) / this._frDur);
      if (this.el.frFg) this.el.frFg.style.strokeDashoffset = String(264 * t);   // 0→264：圆环逐渐消失
      if (t < 1) {
        this._frRaf = requestAnimationFrame(tick);
      } else {
        this._frRaf = 0;
        this._frStart = 0;
        this.el.frRing.classList.remove('on');
        this.el.frText.classList.remove('on');
      }
    };
    tick();
  }

  /**
   * 击杀回血预览：灰段从「当前值」延伸到「当前 + 剩余待回量」
   * 用 rAF 持续刷新 —— 中途被打掉血/甲，灰段会跟着往下缩
   */
  showHealPreview() {
    if (!this.el.shieldGhost || !this.el.hpGhost) return;
    if (this._healRaf) cancelAnimationFrame(this._healRaf);
    const tick = () => {
      const p = this.player;
      if (!p) { this._healRaf = 0; return; }
      // 队列里还剩多少没回
      const remain = (p.healQueue || []).reduce((a, q) => a + Math.max(0, q.left), 0);
      const maxSh = p.maxShield || 100;
      const maxHp = 100;
      if (remain <= 0.05) {
        this.el.shieldGhost.style.opacity = '0';
        this.el.hpGhost.style.opacity = '0';
        this._healRaf = 0;
        return;
      }
      // 先补血，溢出补甲（与 player._tickHeal 一致）
      const toHp = Math.min(remain, maxHp - p.hp);
      const toSh = Math.min(remain - toHp, maxSh - p.shield);
      const sh = this.el.shieldGhost;
      const hp = this.el.hpGhost;
      sh.style.left = `${(p.shield / maxSh) * 100}%`;
      sh.style.width = `${(toSh / maxSh) * 100}%`;
      sh.style.opacity = toSh > 0.5 ? '1' : '0';
      hp.style.left = `${(p.hp / maxHp) * 100}%`;
      hp.style.width = `${(toHp / maxHp) * 100}%`;
      hp.style.opacity = toHp > 0.5 ? '1' : '0';
      this._healRaf = requestAnimationFrame(tick);
    };
    tick();
  }

  flashBuff(text) {
    const el = this.el.buffTip;
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this._buffTimer);
    this._buffTimer = setTimeout(() => el.classList.remove('show'), 1600);
  }

  /** 保留接口兼容调用方，不再在游戏画面顶部渲染调试参数条 */
  setVmDebug() {}

  addSkull() {
    this.skulls = Math.min(6, this.skulls + 1);
    this._renderSkulls();
    clearTimeout(this._skullTimer);
    this._skullTimer = setTimeout(() => {
      this.skulls = 0;
      this._renderSkulls();
    }, 3500);
  }

  _renderSkulls() {
    const box = this.el.killSkulls;
    if (!box) return;
    box.innerHTML = '';
    for (let i = 0; i < this.skulls; i++) {
      const sp = document.createElement('span');
      sp.textContent = '💀';
      sp.style.animationDelay = `${i * 0.04}s`;
      box.appendChild(sp);
    }
  }

  onKill(headshot) {
    const now = performance.now() / 1000;
    const fast = now - this.lastKill < 2.6;
    this.lastKill = now;
    this.killfeed(headshot ? '◈ 爆头击杀 // HEADSHOT' : '◈ 击杀 // TARGET DOWN');
    if (fast) {
      this.comboTimer = 1.6;
      if (this.el.combo) this.el.combo.textContent = '';
      this.el.combo.style.opacity = '1';
    }
  }

  /** 遥测：draw call / geometry / texture 计数（查泄漏用） */
  setNodeStats(info) {
    if (!this.el.tNodes || !info) return;
    const m = info.memory || {};
    this.el.tNodes.textContent = `c${info.render.calls} g${m.geometries} t${m.textures}`;
  }

  /** 每把枪独立的准心配置；切换武器时自动套用 */
  setCrosshairConfigs(map, fallback) {
    this._chMap = map || {};
    this._chFallback = fallback || this._chBase;
    this._lastWeapon = null;
    const w = window.__demo && window.__demo.weapons;
    if (w && w.current) this.applyCrosshair(this._chMap[w.current] || this._chFallback);
  }

  /** 应用准星自定义（颜色/长度/厚度/间距/透明度/类型/轮廓/中心点） */
  applyCrosshair(cfg) {
    const el = document.getElementById('crosshair');
    if (!el || !cfg) return;
    el.style.setProperty('--c', cfg.color || '#31ff9a');
    el.style.setProperty('--len', `${cfg.len ?? 10}px`);
    el.style.setProperty('--thick', `${cfg.thick ?? 2}px`);
    el.style.setProperty('--gap', `${cfg.gap ?? 8}px`);
    el.style.setProperty('--a', String(Math.max(0.05, (cfg.alpha ?? 100) / 100)));
    el.dataset.type = cfg.type || 'cross';
    el.classList.toggle('no-dot', !cfg.centerDot);
    el.classList.toggle('outline', !!cfg.outline);
    this._chBase = cfg;
  }

  /** 每枚瞄具独立的开镜准心配置（样式 + 颜色） */
  setOpticReticles(map) {
    this._opticReticles = normalizeOpticReticles(map);
    this._lastOptRetKey = '';
  }

  /** 准心：按武器与定制瞄具换样式，开镜时切换对应镜面准心 */
  setCrosshair(weapon, ads, optic = null) {
    const el = document.getElementById('crosshair');
    if (!el) return;
    if (weapon !== this._lastWeapon) {
      this._lastWeapon = weapon;
      this.applyCrosshair((this._chMap && this._chMap[weapon]) || this._chFallback || this._chBase);
    }
    const on = !!ads;
    const opt = optic || ((weapon === 'ar' || weapon === 'prowler') ? '1x' : (weapon === 'smg' || weapon === 'havoc') ? '2x' : null);
    const hasCustom = weapon === 'ar' || weapon === 'prowler' || weapon === 'smg' || weapon === 'havoc';
    const useOptRet = on && hasCustom && !!opt;
    el.classList.toggle('ads-optic', useOptRet);
    el.classList.remove('ads-iron', 'ads-ar', 'ads-smg', 'ads-3x');
    el.classList.toggle('ads-shotgun', on && weapon === 'shotgun');
    if (useOptRet) {
      let box = el.querySelector('.opt-ret');
      if (!box) {
        box = document.createElement('div');
        box.className = 'opt-ret';
        box.style.cssText = 'position:absolute;left:-22px;top:-22px;width:44px;height:44px;pointer-events:none;';
        el.appendChild(box);
      }
      const cfg = (this._opticReticles && this._opticReticles[opt]) || DEFAULT_OPTIC_RETICLES[opt] || DEFAULT_OPTIC_RETICLES['1x'];
      const key = `${cfg.style}|${cfg.color}|${cfg.size}|${cfg.thick}|${cfg.showScale ? 1 : 0}|${cfg.scaleColor}|${cfg.scaleSize}|${cfg.scaleThick}`;
      if (key !== this._lastOptRetKey) {
        this._lastOptRetKey = key;
        box.innerHTML = renderOpticReticleSvg(cfg, 44);
      }
    }
  }

  update(player, dt, aliveCount) {
    this.player = player;
    // FPS
    this.fpsAcc += dt;
    this.fpsFrames++;
    if (this.fpsAcc > 0.45) {
      this.el.fps.textContent = `${Math.round(this.fpsFrames / this.fpsAcc)} FPS`;
      this.fpsAcc = 0;
      this.fpsFrames = 0;
    }

    // 生命（脏检查跳过未变化 DOM 写入，降低 Chromium 样式/重排开销）
    const hpFrac = Math.max(0, Math.min(1, player.hp / 100));
    this._setText('hp', this.el.hp, Math.round(player.hp));
    this._setStyle('hpW', this.el.hpfill, 'width', `${(hpFrac * 100).toFixed(1)}%`);
    const shFrac = Math.max(0, Math.min(1, (player.shield || 0) / (player.maxShield || 100)));
    this._setStyle('shW', this.el.shieldfill, 'width', `${(shFrac * 100).toFixed(1)}%`);
    const lowHp = hpFrac < 0.34;
    if (this._c.hpLow !== lowHp) { this._c.hpLow = lowHp; this.el.hpfill.classList.toggle('low', lowHp); }
    this._setStyle('dmgOp', this.el.damage, 'opacity', (player.damageFlash * 0.9).toFixed(2));

    // 左上角遥测：只保留速度
    const sp = player.horizontalSpeed;
    this._setText('tSp', this.el.tSpeed, sp.toFixed(1));
    this._setStyle('tSpW', this.el.tSpeedBar, 'width', `${Math.min(100, (sp / 13) * 100).toFixed(1)}%`);
    const spCls = `tbig${player.state === 'wallrun' ? ' wall' : player.state === 'slide' ? ' slide' : ''}`;
    if (this._c.tSpC !== spCls) { this._c.tSpC = spCls; this.el.tSpeed.className = spCls; }
    if (this.el.tPos && player.pos) {
      this._setText('tPos', this.el.tPos, `${player.pos.x.toFixed(1)}, ${player.pos.y.toFixed(1)}, ${player.pos.z.toFixed(1)}`);
    }

    if (aliveCount !== undefined) this._setText('alive', this.el.alivecount, aliveCount);

    // 顶部数据条
    if (player.stats) {
      const st = player.stats;
      this._setText('stS', this.el.stShots, st.shots);
      this._setText('stD', this.el.stDamage, Math.round(this.damageDealt));
      this._setText('stH', this.el.stHeads, st.heads);
      this._setText('stK', this.el.stKills, this.kills);
      this._setText('stA', this.el.stAcc, st.shots > 0 ? `${Math.round((st.hits / st.shots) * 100)}%` : '0%');
    }

    // combo 淡出
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.el.combo.style.opacity = '0';
    }

    // 帮助淡出
    if (this.helpTimer > 0) {
      this.helpTimer -= dt;
      if (this.helpTimer <= 0) this.el.help.style.opacity = '0';
    }
  }

  /**
   * 伤害跳字：屏幕坐标 + 数值 + 类型
   * kind: 'shield' | 'health' | 'break'
   */
  damageNumber(sx, sy, amount, kind = 'health', head = false) {
    if (!this.el.dmgLayer) return;
    if (this.el.dmgLayer.childElementCount > 24) {           // 上限，防 DOM 无限增长
      while (this.el.dmgLayer.firstChild) this.el.dmgLayer.removeChild(this.el.dmgLayer.firstChild);
    }
    const layer = this.el.dmgLayer;
    if (!layer) return;
    if (layer.childElementCount > 26) layer.firstElementChild?.remove();
    const d = document.createElement('div');
    d.className = `dmg ${kind}${head ? ' head' : ''}`;
    d.textContent = head ? `${Math.round(amount)}!` : `${Math.round(amount)}`;
    d.style.left = `${sx.toFixed(1)}px`;
    d.style.top = `${sy.toFixed(1)}px`;
    layer.appendChild(d);
    setTimeout(() => d.remove(), 760);
  }

  /** 停火后的总伤害：复用伤害跳字层，停留 1 秒 */
  damageTotal(sx, sy, amount) {
    const layer = this.el.dmgLayer;
    if (!layer) return;
    const d = document.createElement('div');
    d.className = 'dmg total';
    d.textContent = String(Math.round(amount));
    d.style.left = `${sx.toFixed(1)}px`;
    d.style.top = `${sy.toFixed(1)}px`;
    layer.appendChild(d);
    setTimeout(() => d.remove(), 1000);
  }

  /** 兼容接口：开火时的准心脉冲（当前由扩散动画表达） */
  recoilPulse() {}

  showStart(v) { this.el.start.classList.toggle('hidden', !v); }
  showDeath(v) { this.el.death.classList.toggle('hidden', !v); }
  setLoadNote(t) { this.el.loadNote.textContent = t || ''; }
  setRespawnNote(t) { this.el.respawnNote.textContent = t; }
}
