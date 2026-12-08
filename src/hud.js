// HUD 控制器：只做 DOM 状态同步，不参与游戏逻辑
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
  }

  setWeapon(def, mag, reserve) {
    this._def = def;
    this.el.weaponName.textContent = def.name;
    this.el.firemode.textContent = def.kind === 'melee'
      ? (def.id === 'knife2' ? 'MELEE · RIVNATION' : 'MELEE · HOPSCOTCH')
      : (def.id === 'smg' ? 'AUTO · Energy Rounds'
        : def.id === 'shotgun' ? 'PUMP · Shotgun Shells'
        : def.id === 'sniper' ? 'BOLT · Sniper Ammo'
        : def.id === 'laser' ? 'CHARGE · Sniper Ammo'
        : 'AUTO · Light Rounds');
    if (this.el.reserve) this.el.reserve.dataset.size = String(def.mag || 30);
    this.setAmmo(mag, reserve);
  }

  setAbility(name, state, ratio = 1) {
    if (!this.el.ability) return;
    if (this.el.abilityName && this.el.abilityName.textContent !== name) this.el.abilityName.textContent = name;
    if (this.el.abilityState && this.el.abilityState.textContent !== state) this.el.abilityState.textContent = state;
    if (this.el.abilityFill) this.el.abilityFill.style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
    this.el.ability.classList.toggle('ready', ratio >= 0.999 && state === 'READY');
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

  /** 调试：把 viewmodel 的运行时状态显示在遥测面板上（截图就能看到） */
  setVmDebug(text) {
    // index.html 里并没有 tVm 节点，原来这里一直是空操作（诊断从没显示出来过）。
    // 首次调用时自建一个悬浮条，保证这段数据一定能截到。
    if (!this.el.tVm) {
      const d = document.createElement('div');
      d.id = 'tVm';
      d.style.cssText = 'position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:9999;'
        + 'font:11px/1.5 ui-monospace,Menlo,monospace;color:#5ff;background:rgba(0,0,0,.62);'
        + 'padding:3px 10px;border-radius:5px;pointer-events:none;white-space:nowrap;'
        + 'letter-spacing:.02em';
      document.body.appendChild(d);
      this.el.tVm = d;
    }
    this.el.tVm.textContent = text;
  }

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

  /** 准心：按武器换样式，开镜时隐藏 */
  setCrosshair(weapon, ads) {
    const el = document.getElementById('crosshair');
    if (!el) return;
    if (weapon !== this._lastWeapon) {
      this._lastWeapon = weapon;
      this.applyCrosshair((this._chMap && this._chMap[weapon]) || this._chFallback || this._chBase);
    }
    el.classList.toggle('ads-ar', !!ads && weapon === 'ar');
    el.classList.toggle('ads-smg', !!ads && weapon === 'smg');
    el.classList.toggle('ads-shotgun', !!ads && weapon === 'shotgun');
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

    // 生命
    const hpFrac = Math.max(0, Math.min(1, player.hp / 100));
    this.el.hp.textContent = Math.round(player.hp);
    this.el.hpfill.style.width = `${(hpFrac * 100).toFixed(1)}%`;
    const shFrac = Math.max(0, Math.min(1, (player.shield || 0) / (player.maxShield || 100)));
    if (this.el.shieldfill) this.el.shieldfill.style.width = `${(shFrac * 100).toFixed(1)}%`;
    this.el.hpfill.classList.toggle('low', hpFrac < 0.34);
    this.el.damage.style.opacity = (player.damageFlash * 0.9).toFixed(2);

    // 左上角遥测：只保留速度
    const sp = player.horizontalSpeed;
    this.el.tSpeed.textContent = sp.toFixed(1);
    this.el.tSpeedBar.style.width = `${Math.min(100, (sp / 13) * 100).toFixed(1)}%`;
    this.el.tSpeed.className = `tbig${player.state === 'wallrun' ? ' wall' : player.state === 'slide' ? ' slide' : ''}`;
    if (this.el.tPos && player.pos) {
      this.el.tPos.textContent = `${player.pos.x.toFixed(1)}, ${player.pos.y.toFixed(1)}, ${player.pos.z.toFixed(1)}`;
    }

    if (aliveCount !== undefined && this.el.alivecount) this.el.alivecount.textContent = aliveCount;

    // 顶部数据条
    if (player.stats) {
      const st = player.stats;
      if (this.el.stShots) this.el.stShots.textContent = st.shots;
      if (this.el.stDamage) this.el.stDamage.textContent = Math.round(this.damageDealt);
      if (this.el.stHeads) this.el.stHeads.textContent = st.heads;
      if (this.el.stKills) this.el.stKills.textContent = this.kills;
      if (this.el.stAcc) this.el.stAcc.textContent = st.shots > 0 ? `${Math.round((st.hits / st.shots) * 100)}%` : '0%';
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
