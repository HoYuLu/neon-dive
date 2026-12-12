/**
 * 程序化音频引擎（Web Audio）
 * —— 默认全部合成，零外部资源；
 * —— 解包得到的 .ogg/.wav 通过 setSample() 注入后，同名音效自动接管。
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.samples = new Map();
    this.enabled = true;
    this._loops = {};
    this._noise = null;
    this.listenerX = 0;
    this.ambientVolume = 1;
  }

  init() {
    if (this.ready) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.85;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 22;
    this.comp.ratio.value = 5;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.22;
    this.master.connect(this.comp).connect(ctx.destination);

    this.dry = ctx.createGain();
    this.dry.gain.value = 1;
    this.dry.connect(this.master);

    // 环境音/雨声单独走一条总线，设置里可独立调节
    this.ambientGain = ctx.createGain();
    this.ambientGain.gain.value = Math.max(0, Math.min(1, this.ambientVolume ?? 1));
    this.ambientGain.connect(this.master);

    // 程序化混响（金属雨夜长廊感）
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.42;
    const conv = ctx.createConvolver();
    conv.buffer = this._impulse(1.9, 2.6);
    this.wet.connect(conv).connect(this.master);
    this.conv = conv;

    this._noise = this._noiseBuffer(2.0);
    this.ready = true;
    this.sfxMap = this.sfxMap || new Map();
    this.loadSfx();
    this.loadFeedbackSfx();
    this.loadWeaponSfx();
    this._startAmbient();
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  async unlockAndLoad(manifest) {
    this.init();
    if (!this.ctx) return;
    this.resume();
    if (manifest && manifest.audio) {
      for (const [name, url] of Object.entries(manifest.audio)) {
        try {
          const res = await fetch(url);
          const buf = await res.arrayBuffer();
          const decoded = await this.ctx.decodeAudioData(buf);
          this.samples.set(name, decoded);
        } catch (e) {
          console.warn('[audio] sample load failed', name, url, e);
        }
      }
    }
  }

  setSample(name, buffer) {
    this.samples.set(name, buffer);
  }

  _noiseBuffer(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = last * 0.82 + w * 0.18;      // 轻微粉噪化，听感不刺
      d[i] = last * 2.4;
    }
    return buf;
  }

  _impulse(seconds, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (ch ? 0.92 : 1);
      }
    }
    return buf;
  }

  _shaper(amount = 3) {
    const ws = this.ctx.createWaveShaper();
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.tanh(x * amount);
    }
    ws.curve = curve;
    ws.oversample = '2x';
    return ws;
  }

  /** 给音源挂 onended，自动断开所有下游节点，避免音频图无限增长 */
  _autoDispose(src, nodes) {
    src.onended = () => {
      try { src.disconnect(); } catch (e) { /* noop */ }
      for (const n of nodes) { try { n.disconnect(); } catch (e) { /* noop */ } }
    };
    return src;
  }

  _src(name) {
    const buf = this.samples.get(name);
    if (!buf) return null;
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.onended = () => { try { s.disconnect(); } catch (e) { /* noop */ } };
    return s;
  }

  _noiseSrc() {
    const s = this.ctx.createBufferSource();
    s.buffer = this._noise;
    s.loop = true;
    s.loopStart = Math.random() * 1.2;
    s.onended = () => { try { s.disconnect(); } catch (e) { /* noop */ } };
    return s;
  }

  /** 暂停时挂起整个音频上下文（0 CPU、0 声音） */
  suspend() {
    this.setSpinup(0);
    try { this.ctx && this.ctx.state === 'running' && this.ctx.suspend(); } catch (e) { /* noop */ }
  }

  /** 哈沃克蓄力预热能量涡轮音（优先使用 Apex 实录 spinup_havoc.ogg，缺失时回退合成器） */
  setSpinup(frac) {
    const f = Math.max(0, Math.min(1, Number(frac) || 0));
    const stopAll = () => {
      if (this._spinSrc) {
        try { this._spinSrc.stop(); this._spinSrc.disconnect(); } catch (e) { /* noop */ }
        this._spinSrc = null;
      }
      if (this._spinOsc) {
        try { this._spinOsc.stop(); this._spinOsc.disconnect(); } catch (e) { /* noop */ }
        this._spinOsc = null;
      }
      if (this._spinBp) {
        try { this._spinBp.disconnect(); } catch (e) { /* noop */ }
        this._spinBp = null;
      }
      if (this._spinGain) {
        try { this._spinGain.disconnect(); } catch (e) { /* noop */ }
        this._spinGain = null;
      }
    };
    if (f <= 0.01 || f >= 0.995 || !this.ready || !this.enabled || !this.ctx || this.ctx.state !== 'running') {
      stopAll();
      return;
    }
    const t = this.ctx.currentTime;
    const buf = this.samples.get('spinup_havoc');
    if (buf) {
      if (this._spinOsc) stopAll();
      if (!this._spinSrc) {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.85, t);
        src.connect(gain).connect(this.dry);
        const offset = Math.min(buf.duration * 0.88, f * buf.duration);
        src.onended = () => {
          if (this._spinSrc === src) {
            this._spinSrc = null;
            try { gain.disconnect(); } catch (e) { /* noop */ }
            if (this._spinGain === gain) this._spinGain = null;
          }
        };
        src.start(t, offset);
        this._spinSrc = src;
        this._spinGain = gain;
      }
      return;
    }
    if (!this._spinOsc) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(160, t);
      gain.gain.setValueAtTime(0.001, t);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(700, t);
      bp.Q.value = 3.2;
      osc.connect(bp).connect(gain).connect(this.dry);
      osc.start(t);
      this._spinOsc = osc;
      this._spinBp = bp;
      this._spinGain = gain;
    }
    this._spinOsc.frequency.setTargetAtTime(160 + f * 620, t, 0.025);
    this._spinBp?.frequency.setTargetAtTime(650 + f * 1700, t, 0.025);
    this._spinGain.gain.setTargetAtTime(0.04 + f * 0.11, t, 0.02);
  }

  resume() {
    try { this.ctx && this.ctx.state === 'suspended' && this.ctx.resume(); } catch (e) { /* noop */ }
  }

  /** 主音量 0..1 */
  setVolume(v) {
    if (this.master) this.master.gain.value = Math.max(0, Math.min(1, v)) * 0.85;
  }

  /** 环境音（都市嗡鸣 + 雨声）0..1 */
  setAmbientVolume(v) {
    this.ambientVolume = Math.max(0, Math.min(1, Number(v)));
    if (this.ambientGain) this.ambientGain.gain.value = this.ambientVolume;
  }

  /** 加载 CC0 金属/机械采样（mixkit 免费音效） */
  async loadSfx() {
    const IDS = [1265, 1306, 1534, 200, 201, 2124, 2160, 2177, 2183, 2345, 2544, 2609];
    await Promise.all(IDS.map(async (id) => {
      try {
        const res = await fetch(`./assets/sfx/m${id}.mp3`);
        if (!res.ok) return;
        const buf = await this.ctx.decodeAudioData(await res.arrayBuffer());
        this.sfxMap.set(id, buf);
      } catch (e) { /* 单条失败不影响其他 */ }
    }));
  }

  /**
   * 碎甲 / 击杀专属采样：
   * - shieldbreak_df.ogg：三角洲行动 碎甲（护甲破裂）音效
   * - kill_bf.ogg：战地 1 击杀确认音效
   * 文件不存在时保持程序化合成，不影响启动。
   */
  async loadFeedbackSfx() {
    if (!this.ctx || this._feedbackLoading) return;
    this._feedbackLoading = true;
    const files = {
      shieldbreak: './assets/sfx/shieldbreak_df.ogg',
      kill: './assets/sfx/kill_bf.ogg',
    };
    for (const [name, url] of Object.entries(files)) {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) continue;
        const buf = await this.ctx.decodeAudioData(await res.arrayBuffer());
        this.samples.set(name, buf);
      } catch (e) { /* 回退到程序化音效 */ }
    }
    this._feedbackLoading = false;
  }

  /** Apex 实录武器音效：三把枪的枪声/换弹 + 近战攻击 */
  async loadWeaponSfx() {
    if (!this.ctx || this._weaponSfxLoading) return;
    this._weaponSfxLoading = true;
    const files = {
      shot_ar: './assets/sfx/apex/shot_ar.ogg',
      shot_smg: './assets/sfx/apex/shot_smg.ogg',
      shot_shotgun: './assets/sfx/apex/shot_shotgun.ogg',
      shot_sniper: './assets/sfx/apex/shot_sniper.ogg',
      shot_prowler: './assets/sfx/apex/shot_prowler.ogg',
      shot_havoc: './assets/sfx/apex/shot_havoc.ogg',
      spinup_havoc: './assets/sfx/apex/spinup_havoc.ogg',
      reload_ar: './assets/sfx/apex/reload_ar.ogg',
      reload_smg: './assets/sfx/apex/reload_smg.ogg',
      reload_shotgun: './assets/sfx/apex/reload_shotgun.ogg',
      reload_sniper: './assets/sfx/apex/reload_sniper.ogg',
      reload_prowler: './assets/sfx/apex/reload_prowler.ogg',
      reload_havoc: './assets/sfx/apex/reload_havoc.ogg',
      melee_attack: './assets/sfx/apex/melee_attack.ogg',
      melee_bat: './assets/sfx/melee_bat.ogg',
    };
    for (const [name, url] of Object.entries(files)) {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) continue;
        const buf = await this.ctx.decodeAudioData(await res.arrayBuffer());
        this.samples.set(name, buf);
      } catch (e) { /* 单条失败不影响其他 */ }
    }
    this._weaponSfxLoading = false;
  }

  /** 换弹采样；target 为本次换弹实际时长，按采样长度自动对齐（保护音高） */
  playReload(weaponId, { fast = false, insertOnly = false, target = 0, empty = false } = {}) {
    if (!this.ready || !this.enabled || !this.ctx) return false;
    // 激光枪：用视频里截的换弹采样（空仓换弹是另一段）
    if (weaponId === 'laser') {
      const l = this.samples.get(empty ? 'laser_reload_empty' : 'laser_reload')
        || this.samples.get('laser_reload');
      if (l) {
        const s = this.ctx.createBufferSource();
        s.buffer = l;
        s.playbackRate.value = insertOnly ? 1.5 : (target > 0 ? Math.max(0.8, Math.min(2.2, l.duration / target)) : (fast ? 1.6 : 1));
        const g = this.ctx.createGain();
        g.gain.value = 0.85;
        s.connect(g).connect(this.dry);
        s.onended = () => { try { s.disconnect(); g.disconnect(); } catch (e) { /* noop */ } };
        s.start();
        return true;
      }
    }
    const fallbackId = weaponId === 'prowler' ? 'smg' : (weaponId === 'havoc' ? 'ar' : weaponId);
    const buf = this.samples.get('reload_' + weaponId) || this.samples.get('reload_' + fallbackId);
    if (!buf) return false;
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    let rate;
    if (insertOnly) rate = 1.6;
    else if (target > 0) rate = Math.max(0.75, Math.min(3.2, buf.duration / target));
    else rate = fast ? 2 : 1;
    s.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = 0.9;
    s.connect(g).connect(this.dry);
    s.onended = () => { try { s.disconnect(); g.disconnect(); } catch (e) { /* noop */ } };
    s.start();
    return true;
  }

  /** 近战挥击采样：kind = 'knife' | 'bat' */
  playMelee(kind = 'knife') {
    if (!this.ready || !this.enabled || !this.ctx) return false;
    const name = kind === 'bat' ? 'melee_bat' : 'melee_attack';
    const buf = this.samples.get(name) || this.samples.get('melee_attack');
    if (!buf) return false;
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = 0.9;
    s.connect(g).connect(this.dry);
    s.onended = () => { try { s.disconnect(); g.disconnect(); } catch (e) { /* noop */ } };
    s.start();
    return true;
  }

  /**
   * 快速近战采样（棍子打头）：assets/audio/melee_stick.mp3。
   * 每次都做一点随机音高，连按不会「哒哒哒」一模一样。
   */
  playQuickMelee(vol = 0.95) {
    return this._playMeleeSample('quick_melee', vol);
  }

  /** 球棒命中采样（肘击/闷响）：assets/audio/melee_elbow.mp3 */
  playMeleeElbow(vol = 0.95) {
    return this._playMeleeSample('bat_melee', vol);
  }

  // ---- 激光枪（CHARGERIFLE）：持续嗡鸣 + 蓄力上滑 + 爆发 ----

  /** 按下左键就开始播整段开火声（1.54s），松手停，按住就放完 */
  playLaserCharge() {
    if (!this.ready || !this.enabled || !this.ctx) return;
    const buf = this.samples.get('laser_shot') || this.samples.get('laser_charge');
    if (!buf) return;
    this.stopLaser();
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = 0.9;
    s.connect(g).connect(this.dry);
    s.onended = () => {
      try { s.disconnect(); g.disconnect(); } catch (e) { /* noop */ }
      if (this._laserVoice && this._laserVoice.o === s) this._laserVoice = null;
    };
    s.start();
    this._laserVoice = { o: s, g };
  }

  /** 采样长度固定，不需要实时改音高 */
  setLaserCharge() { /* no-op：全部用视频采样 */ }

  stopLaser() {
    const v = this._laserVoice;
    if (!v) return;
    this._laserVoice = null;
    try { v.o.stop(); } catch (e) { /* noop */ }
    try { v.g.disconnect(); } catch (e) { /* noop */ }
  }

  /** 蓄力满的爆发：优先用参考视频里截的枪声采样，缺样本时回退程序化 */
  playLaserBlast() {
    if (!this.ready || !this.enabled || !this.ctx) return;
    const buf = this.samples.get('laser_shot');
    if (buf) {
      const s = this.ctx.createBufferSource();
      s.buffer = buf;
      s.playbackRate.value = 0.96 + Math.random() * 0.08;
      const g = this.ctx.createGain();
      g.gain.value = 0.95;
      s.connect(g).connect(this.dry);
      s.onended = () => { try { s.disconnect(); g.disconnect(); } catch (e) { /* noop */ } };
      s.start();
      return;
    }
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.30);
    o.connect(g).connect(this.dry);
    o.start(t);
    o.stop(t + 0.32);

    const n = this._noiseSrc();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2600, t);
    bp.frequency.exponentialRampToValueAtTime(600, t + 0.18);
    bp.Q.value = 1.2;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.34, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.20);
    n.connect(bp).connect(ng).connect(this.dry);
    n.start(t);
    n.stop(t + 0.22);
  }

  _playMeleeSample(name, vol) {
    if (!this.ready || !this.enabled || !this.ctx) return false;
    const buf = this.samples.get(name);
    if (!buf) return false;
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = 0.94 + Math.random() * 0.12;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    s.connect(g).connect(this.dry);
    s.onended = () => { try { s.disconnect(); g.disconnect(); } catch (e) { /* noop */ } };
    s.start();
    return true;
  }

  /** 播放命名采样；返回 false 表示没加载，调用方走程序化回退 */
  _playNamed(name, vol = 1, wet = 0.25) {
    if (!this.ready || !this.enabled || !this.ctx || this.ctx.state !== 'running') return false;
    const buf = this.samples.get(name);
    if (!buf) return false;
    const t = this.ctx.currentTime;
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    s.connect(g);
    g.connect(this.dry);
    if (wet > 0) {
      const wg = this.ctx.createGain();
      wg.gain.value = wet;
      g.connect(wg).connect(this.wet);
    }
    s.onended = () => {
      try { s.disconnect(); } catch (e) { /* noop */ }
      try { g.disconnect(); } catch (e) { /* noop */ }
    };
    s.start(t);
    return true;
  }

  /** 播放采样：rate 变调、dur 截断时长、delay 延迟 */
  playSfx(id, { rate = 1, vol = 1, dur = 0.4, delay = 0 } = {}) {
    if (!this.ctx || this.ctx.state !== 'running') return false;
    const buf = this.sfxMap && this.sfxMap.get(id);
    if (!buf) return false;
    const t = this.ctx.currentTime + delay;
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    s.onended = () => { try { s.disconnect(); } catch (e) {} };
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.setValueAtTime(vol, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(g);
    g.connect(this.dry);
    g.connect(this.wet);
    s.start(t, 0, dur);
    s.stop(t + dur + 0.02);
    return true;
  }

  // ---------------- 枪械 ----------------
  /**
   * 实弹枪声：四层叠加
   *   1 瞬态（宽带爆音，2ms 起振 / 35ms 衰）—— 决定"脆"
   *   2 低频轰击（正弦 2×f → 0.55×f 下滑，220ms）—— 决定"沉/有肉"
   *   3 膛压中频（带通 250-500Hz，110ms）—— 决定"实心"
   *   4 机件（4.5kHz 短噪声，延迟 45ms）+ 房间尾音
   * 刻意去掉原来的高频扫频层，那是"科技枪"塑料感的来源。
   */
  playGun(id, cfg, { ads = false, dist = 0 } = {}) {
    if (!this.ready || !this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - (this._lastGun || 0) < 0.035) return;   // 限流：最多 ~28 发/秒发声
    this._lastGun = now;
    // 并发声部上限：同时活跃的枪声层数超过 10 就不再叠加（防音频图膨胀 → 卡顿）
    this._voices = this._voices || 0;
    if (this._voices >= 10) return;
    this._voices++;
    setTimeout(() => { this._voices = Math.max(0, this._voices - 1); }, 420);
    const t = this.ctx.currentTime;
    const vol = (ads ? 0.88 : 1.0) * (dist > 0 ? 0.5 : 1);
    const A = cfg.audio || {};

    const samp = this._src('shot_' + id);
    if (samp) {
      const g = this.ctx.createGain();
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = ads ? 4200 : 12000;
      g.gain.value = vol;
      samp.connect(lp).connect(g).connect(this.dry);
      samp.start(t);
      return;
    }

    const bodyHz = (A.punch || 190) * 0.55;
    const crackHz = A.crack || 2600;

    // 1) 瞬态爆音
    const n0 = this._noiseSrc();
    const hp0 = this.ctx.createBiquadFilter();
    hp0.type = 'highpass';
    hp0.frequency.value = Math.min(1200, crackHz * 0.3);
    const lp0 = this.ctx.createBiquadFilter();
    lp0.type = 'lowpass';
    lp0.frequency.value = ads ? 5200 : 11000;
    const g0 = this.ctx.createGain();
    g0.gain.setValueAtTime(0.0001, t);
    g0.gain.linearRampToValueAtTime(0.95 * vol, t + 0.002);
    g0.gain.exponentialRampToValueAtTime(0.0008, t + 0.04);
    n0.connect(hp0).connect(lp0).connect(g0);
    g0.connect(this.dry);
    g0.connect(this.wet);
    n0.start(t);
    n0.stop(t + 0.055);

    // 2) 低频轰击（胸腔感）
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(bodyHz * 2.0, t);
    o.frequency.exponentialRampToValueAtTime(bodyHz * 0.55, t + 0.085);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(1.0 * vol, t + 0.004);
    og.gain.exponentialRampToValueAtTime(0.0008, t + 0.23);
    o.connect(this._shaper(1.7)).connect(og);
    og.connect(this.dry);
    og.connect(this.wet);
    o.start(t);
    o.stop(t + 0.25);

    // 3) 膛压中频
    const n1 = this._noiseSrc();
    const bp1 = this.ctx.createBiquadFilter();
    bp1.type = 'bandpass';
    bp1.frequency.value = 300 + Math.random() * 140;
    bp1.Q.value = 0.65;
    const g1 = this.ctx.createGain();
    g1.gain.setValueAtTime(0.0001, t);
    g1.gain.linearRampToValueAtTime(0.6 * vol, t + 0.005);
    g1.gain.exponentialRampToValueAtTime(0.0008, t + 0.12);
    n1.connect(bp1).connect(g1);
    g1.connect(this.dry);
    g1.connect(this.wet);
    n1.start(t);
    n1.stop(t + 0.14);

    // 4) 机件回弹（延迟一点点，制造"金属余韵"）
    const t2 = t + 0.045;
    const n2 = this._noiseSrc();
    const hp2 = this.ctx.createBiquadFilter();
    hp2.type = 'highpass';
    hp2.frequency.value = 4200;
    const bp2 = this.ctx.createBiquadFilter();
    bp2.type = 'bandpass';
    bp2.frequency.value = 5600;
    bp2.Q.value = 2.2;
    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(0.0001, t2);
    g2.gain.linearRampToValueAtTime((A.body || 0.35) * 0.34 * vol, t2 + 0.002);
    g2.gain.exponentialRampToValueAtTime(0.0008, t2 + 0.05);
    n2.connect(hp2).connect(bp2).connect(g2).connect(this.dry);
    n2.start(t2);
    n2.stop(t2 + 0.06);

    // 5) 房间尾音（湿声为主）
    const n3 = this._noiseSrc();
    const lp3 = this.ctx.createBiquadFilter();
    lp3.type = 'lowpass';
    lp3.frequency.value = 900;
    const g3 = this.ctx.createGain();
    g3.gain.setValueAtTime(0.0001, t);
    g3.gain.linearRampToValueAtTime(0.26 * (A.tail || 0.3) * vol, t + 0.02);
    g3.gain.exponentialRampToValueAtTime(0.0008, t + 0.42);
    n3.connect(lp3).connect(g3).connect(this.wet);
    n3.start(t);
    n3.stop(t + 0.45);
  }

  /**
   * 命中反馈：护甲=清脆金属、生命=闷响、碎甲=爆裂、爆头=更亮
   * kind: 'shield' | 'health' | 'break' | 'head'
   */
  playHit(kind = 'health') {
    if (!this.ready || !this.enabled) return;
    // 碎甲：三角洲行动护甲破裂采样；未加载时用下面的程序化玻璃碎裂
    if (kind === 'break' && this._playNamed('shieldbreak', 0.9, 0.2)) return;
    const t = this.ctx.currentTime;
    const isHead = kind === 'head';
    const isShield = kind === 'shield' || isHead;
    const isBreak = kind === 'break';

    if (isShield) {
      // 金属脆响
      const o = this.ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(isHead ? 2700 : 1900, t);
      o.frequency.exponentialRampToValueAtTime(isHead ? 3300 : 1450, t + 0.05);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(isHead ? 0.2 : 0.15, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + (isHead ? 0.12 : 0.09));
      o.connect(g).connect(this.dry);
      o.start(t);
      o.stop(t + 0.14);

      // 金属泛音
      const n = this._noiseSrc();
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 4200;
      bp.Q.value = 6;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.1, t);
      ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.07);
      n.connect(bp).connect(ng).connect(this.dry);
      n.start(t);
      n.stop(t + 0.08);
    }

    if (!isShield || isHead) {
      // 命中生命：闷而有肉
      const o2 = this.ctx.createOscillator();
      o2.type = 'sine';
      o2.frequency.setValueAtTime(220, t);
      o2.frequency.exponentialRampToValueAtTime(110, t + 0.09);
      const g2 = this.ctx.createGain();
      g2.gain.setValueAtTime(0.16, t);
      g2.gain.exponentialRampToValueAtTime(0.0008, t + 0.13);
      o2.connect(g2).connect(this.dry);
      o2.start(t);
      o2.stop(t + 0.15);

      const n2 = this._noiseSrc();
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 700;
      const ng2 = this.ctx.createGain();
      ng2.gain.setValueAtTime(0.12, t);
      ng2.gain.exponentialRampToValueAtTime(0.0008, t + 0.09);
      n2.connect(lp).connect(ng2).connect(this.dry);
      n2.start(t);
      n2.stop(t + 0.1);
    }

    if (kind === 'kill') {
      // 击杀：低频重击 + 金属碎裂尾音
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(180, t);
      o.frequency.exponentialRampToValueAtTime(55, t + 0.3);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.3, t);
      og.gain.exponentialRampToValueAtTime(0.0008, t + 0.42);
      o.connect(this._shaper(2.6)).connect(og);
      og.connect(this.dry);
      og.connect(this.wet);
      o.start(t);
      o.stop(t + 0.45);

      const n = this._noiseSrc();
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2200;
      bp.Q.value = 1.4;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.22, t);
      ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.26);
      n.connect(bp).connect(ng);
      ng.connect(this.dry);
      ng.connect(this.wet);
      n.start(t);
      n.stop(t + 0.28);
      return;
    }

    if (isBreak) {
      // ===== 碎甲 = 砸碎玻璃 =====

      // 1) 玻璃碎片：14 个高频短脉冲，3~9kHz 随机散开
      for (let i = 0; i < 14; i++) {
        const dt2 = t + Math.random() * 0.16;
        const n = this._noiseSrc();
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 3000 + Math.random() * 6000;
        bp.Q.value = 8 + Math.random() * 10;        // Q 高 = 「叮」的玻璃感
        const g = this.ctx.createGain();
        const peak = 0.5 + Math.random() * 0.45;
        g.gain.setValueAtTime(0.0001, dt2);
        g.gain.exponentialRampToValueAtTime(peak, dt2 + 0.003);   // 3ms 起手 = 极脆
        g.gain.exponentialRampToValueAtTime(0.0005, dt2 + 0.04 + Math.random() * 0.1);
        n.connect(bp).connect(g);
        g.connect(this.dry);
        g.connect(this.wet);
        n.start(dt2);
        n.stop(dt2 + 0.16);
      }

      // 2) 玻璃整体崩裂：宽带噪声 + 快速衰减
      const n = this._noiseSrc();
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1800;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(1.45, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.26);
      n.connect(hp).connect(g);
      g.connect(this.dry);
      g.connect(this.wet);
      n.start(t);
      n.stop(t + 0.3);

      // 3) 「砸」的低频冲击：90 → 38Hz，给重量
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(95, t);
      o.frequency.exponentialRampToValueAtTime(36, t + 0.2);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.95, t);
      og.gain.exponentialRampToValueAtTime(0.0008, t + 0.24);
      o.connect(og).connect(this.dry);
      o.start(t);
      o.stop(t + 0.26);

      // 4) 金属片崩飞的「铛」：带失真的方波
      const o2 = this.ctx.createOscillator();
      o2.type = 'square';
      o2.frequency.setValueAtTime(760, t);
      o2.frequency.exponentialRampToValueAtTime(210, t + 0.13);
      const og2 = this.ctx.createGain();
      og2.gain.setValueAtTime(0.28, t);
      og2.gain.exponentialRampToValueAtTime(0.0006, t + 0.16);
      o2.connect(this._shaper(3.0)).connect(og2).connect(this.dry);
      o2.start(t);
      o2.stop(t + 0.18);
    }
  }

  /** FM 合成金属碰撞：载波 + 不谐和调制 → 真实的「叮/哐」 */
  _metal(t, freq, vol, dur, ratio = 1.41, index = 620) {
    const mod = this.ctx.createOscillator();
    const car = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();
    mod.type = 'sine';
    mod.frequency.value = freq * ratio;
    car.type = 'sine';
    car.frequency.value = freq;
    modGain.gain.value = freq * (index / 1000);
    mod.connect(modGain).connect(car.frequency);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.002);      // 2ms 起手 = 金属
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    car.connect(g);
    g.connect(this.dry);
    g.connect(this.wet);
    mod.start(t); car.start(t);
    mod.stop(t + dur + 0.02); car.stop(t + dur + 0.02);
  }

  /** 咔叽：极短的高通脉冲串（卡扣/棘轮） */
  _ratchet(t, base, count, vol) {
    for (let i = 0; i < count; i++) {
      const tt = t + i * 0.014;
      const n = this._noiseSrc();
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = base + i * 260;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol, tt);
      g.gain.exponentialRampToValueAtTime(0.0006, tt + 0.012);
      n.connect(hp).connect(g).connect(this.dry);
      n.start(tt);
      n.stop(tt + 0.02);
    }
  }

  /**
   * 换弹 / 切枪机械声
   * fast = true 时整体加速（间隔 ÷2.8）并把金属声升高音（×1.55）
   */
  playMechanical(kind = 'reload', { fast = false } = {}) {
    if (!this.ready || !this.enabled) return;
    if (!this._mechLog || performance.now() - this._mechLog > 1500) {
      this._mechLog = performance.now();
      console.log('[mech]', kind, 'fast', fast, 'ctx', this.ctx && this.ctx.state,
        'sfx', this.sfxMap ? this.sfxMap.size : 0);
    }

    // 有 CC0 采样就优先用采样（更真实的金属/机械声）
    if (this.sfxMap && this.sfxMap.get(2183) && this.sfxMap.get(201) && this.sfxMap.get(2544)) {
      const rate = fast ? 1.35 : 1;
      if (kind === 'reload') {
        // ① 弹匣脱扣：咔叽（m2544）
        this.playSfx(2544, { rate: fast ? 1.7 : 1.52, vol: 0.82, dur: fast ? 0.12 : 0.22 });
        // ② 新弹匣推入：金属碰撞（m201）
        this.playSfx(201, { rate: fast ? 1.7 : 1.46, vol: 1.0,
          dur: fast ? 0.2 : 0.4, delay: fast ? 0.12 : 0.4 });
        // ③ 枪机复位：碰撞 + 降调，压得更重
        this.playSfx(201, { rate: fast ? 1.45 : 1.26, vol: 0.95,
          dur: fast ? 0.18 : 0.34, delay: fast ? 0.32 : 1.0 });
        return;
      }
      if (kind === 'empty') {
        const r = fast ? 1.7 : 1.45;
        this.playSfx(2544, { rate: 1.6, vol: 0.75, dur: 0.12 });                                  // 空仓
        this.playSfx(2544, { rate: r,   vol: 0.85, dur: fast ? 0.12 : 0.2, delay: fast ? 0.1 : 0.16 });  // 脱扣
        this.playSfx(201,  { rate: fast ? 1.7 : 1.46, vol: 1.0,
          dur: fast ? 0.2 : 0.4, delay: fast ? 0.3 : 0.55 });                                      // 推入
        this.playSfx(201,  { rate: fast ? 1.45 : 1.26, vol: 0.95,
          dur: fast ? 0.18 : 0.34, delay: fast ? 0.55 : 1.15 });                                   // 复位
        return;
      }
      this.playSfx(2544, { rate: 1.42, vol: 0.62, dur: 0.18 });   // 切枪
      return;
    }
    const t0 = this.ctx.currentTime;
    const rate = fast ? 2.4 : 1;
    const pitch = fast ? 1.35 : 1;
    const T = (o) => t0 + o / rate;

    if (kind === 'reload') {
      // ① 拔出：低频摩擦 + 两声金属咔叽
      this._ratchet(T(0.02), 1400, 3, 0.30);
      this._metal(T(0.06), 1750 * pitch, 0.42, 0.10, 1.38, 700);

      // ② 弹匣脱扣：清脆金属叮 + 咔叽
      this._metal(T(0.15), 3050 * pitch, 0.55, 0.16, 1.62, 520);
      this._metal(T(0.155), 4650 * pitch, 0.32, 0.12, 1.27, 380);
      this._ratchet(T(0.13), 2600, 2, 0.26);

      // ③ 新弹匣推入：厚重金属哐 + 低频
      this._metal(T(0.44), 1250 * pitch, 0.62, 0.20, 1.18, 900);
      this._metal(T(0.45), 2180 * pitch, 0.40, 0.14, 1.44, 600);
      const th = this.ctx.createOscillator();
      th.type = 'sine';
      th.frequency.setValueAtTime(190 * pitch, T(0.44));
      th.frequency.exponentialRampToValueAtTime(70, T(0.52));
      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(0.55, T(0.44));
      tg.gain.exponentialRampToValueAtTime(0.0008, T(0.56));
      th.connect(tg).connect(this.dry);
      th.start(T(0.44));
      th.stop(T(0.58));

      // ④ 枪机复位：最重的一记 + 三声咔叽收尾
      this._metal(T(1.24), 880 * pitch, 0.68, 0.24, 1.11, 1100);
      this._metal(T(1.25), 3400 * pitch, 0.38, 0.13, 1.53, 500);
      this._ratchet(T(1.23), 1800, 4, 0.34);
    } else if (kind === 'empty') {
      this._metal(T(0.00), 3400 * pitch, 0.5, 0.07, 1.7, 420);
      this._ratchet(T(0.00), 3000, 2, 0.34);
      // 后续完整换弹（空仓也会自动上弹）
      this._ratchet(T(0.16), 1400, 3, 0.30);
      this._metal(T(0.22), 1750 * pitch, 0.42, 0.10, 1.38, 700);
      this._metal(T(0.55), 1250 * pitch, 0.62, 0.20, 1.18, 900);
      this._metal(T(0.56), 2180 * pitch, 0.40, 0.14, 1.44, 600);
      this._metal(T(1.15), 880 * pitch, 0.68, 0.24, 1.11, 1100);
      this._ratchet(T(1.14), 1800, 4, 0.34);
    } else {
      this._metal(T(0.00), 2600 * pitch, 0.36, 0.09, 1.5, 480);
      this._metal(T(0.07), 3900 * pitch, 0.28, 0.07, 1.32, 420);
      this._ratchet(T(0.02), 2200, 2, 0.22);
    }
  }

  // ---------------- 移动 ----------------
  footstep(run = true) {
    if (!this.ready || !this.enabled) return;
    const t = this.ctx.currentTime;
    const n = this._noiseSrc();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420 + Math.random() * 240;
    const g = this.ctx.createGain();
    const v = run ? 0.22 : 0.12;
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.11);
    n.connect(lp).connect(g);
    g.connect(this.dry);
    g.connect(this.wet);
    n.start(t);
    n.stop(t + 0.12);
  }

  jump() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const n = this._noiseSrc();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(900, t);
    bp.frequency.exponentialRampToValueAtTime(2400, t + 0.14);
    bp.Q.value = 1.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.18);
    n.connect(bp).connect(g).connect(this.dry);
    n.start(t);
    n.stop(t + 0.2);
  }

  /** 滑铲/跑墙的循环摩擦声，按速度调增益与滤波 */
  updateMotion({ speed = 0, sliding = false, wallrunning = false }) {
    if (!this.ready || !this.enabled) return;
    const t = this.ctx.currentTime;
    const set = (node, target, tc = 0.08) => node.gain.setTargetAtTime(target, t, tc);
    if (!this._loops.slide) {
      const s = this._noiseSrc();
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1300;
      bp.Q.value = 0.7;
      const g = this.ctx.createGain();
      g.gain.value = 0;
      s.connect(bp).connect(g).connect(this.dry);
      s.start();
      this._loops.slide = { g, bp };
    }
    if (!this._loops.wall) {
      const s = this._noiseSrc();
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2400;
      bp.Q.value = 1.5;
      const g = this.ctx.createGain();
      g.gain.value = 0;
      s.connect(bp).connect(g).connect(this.dry);
      s.start();
      this._loops.wall = { g, bp };
    }
    const sp = Math.min(1, speed / 10);
    set(this._loops.slide.g, sliding ? 0.10 + sp * 0.22 : 0, 0.06);
    this._loops.slide.bp.frequency.setTargetAtTime(700 + speed * 130, t, 0.1);
    set(this._loops.wall.g, wallrunning ? 0.09 + sp * 0.16 : 0, 0.06);
    this._loops.wall.bp.frequency.setTargetAtTime(1500 + speed * 220, t, 0.1);
  }

  enemyShot(dist = 10) {
    if (!this.ready || !this.enabled) return;
    const t = this.ctx.currentTime;
    const vol = Math.max(0.05, 0.5 / (1 + dist * 0.12));
    const n = this._noiseSrc();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.max(600, 5000 - dist * 90);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.22);
    n.connect(lp).connect(g);
    g.connect(this.dry);
    g.connect(this.wet);
    n.start(t);
    n.stop(t + 0.24);
  }

  /** 击杀专属提示音（击杀提示 + 加分时用） */
  /** 击杀 = 一声「嘶啦」撕开（噪声带通从 8k 扫到 400Hz + 低频 body） */
  playKill() {
    if (!this.ready || !this.enabled) return;
    // 击杀：战地 1 击杀确认采样；未加载时用下面的程序化撕裂音
    if (this._playNamed('kill', 1.0, 0.18)) return;
    const t = this.ctx.currentTime;

    // 1) 主「嘶啦」：白噪声 + 带通扫频
    const n = this._noiseSrc();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(8200, t);
    bp.frequency.exponentialRampToValueAtTime(380, t + 0.26);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1.35, t + 0.018);      // 起手极快 = 「嘶」
    g.gain.exponentialRampToValueAtTime(0.28, t + 0.11);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.32);     // 尾巴「啦」
    n.connect(bp).connect(g);
    g.connect(this.dry);
    g.connect(this.wet);
    n.start(t);
    n.stop(t + 0.36);

    // 2) 撕裂的纤维质感：第二层噪声，带通更高、衰减更快
    const n2 = this._noiseSrc();
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(4200, t);
    hp.frequency.exponentialRampToValueAtTime(1200, t + 0.18);
    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(0.75, t);
    g2.gain.exponentialRampToValueAtTime(0.0006, t + 0.2);
    n2.connect(hp).connect(g2);
    g2.connect(this.dry);
    n2.start(t);
    n2.stop(t + 0.24);

    // 3) 低频 body：让「啦」有重量
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.3);
    const g3 = this.ctx.createGain();
    g3.gain.setValueAtTime(0.32, t);
    g3.gain.exponentialRampToValueAtTime(0.0006, t + 0.34);
    o.connect(g3).connect(this.dry);
    o.start(t);
    o.stop(t + 0.36);
  }

  hurt() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.18);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.26);
    o.connect(this._shaper(2)).connect(g).connect(this.dry);
    o.start(t);
    o.stop(t + 0.28);
  }

  // ---- 探路者钩锁 5 段机械音效链 ----

  /** 1) 发射：气动发射「噗嗤」+ 金属弹簧弹出 + 放线高频嗖声 */
  playGrappleFire() {
    if (!this.ready || !this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    // 气动脉冲噪声
    const n = this._noiseSrc();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2400, t);
    bp.frequency.exponentialRampToValueAtTime(950, t + 0.14);
    bp.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    n.connect(bp).connect(g).connect(this.dry);
    n.start(t);
    n.stop(t + 0.18);
    // 金属弹射瞬态
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(720, t);
    o.frequency.exponentialRampToValueAtTime(1950, t + 0.045);
    o.frequency.exponentialRampToValueAtTime(340, t + 0.14);
    const go = this.ctx.createGain();
    go.gain.setValueAtTime(0.22, t);
    go.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(go).connect(this.dry);
    o.start(t);
    o.stop(t + 0.16);
  }

  /** 2) 命中咬合：探路者标志性清脆金属「咔嚓 CLANK」（撑杆跳听声起跳基准） */
  playGrappleLatch(isEnemy = false) {
    if (!this.ready || !this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    // 双谐波金属咬合清脆响
    const freqs = isEnemy ? [1420, 2380] : [1880, 3160];
    freqs.forEach((f, idx) => {
      const o = this.ctx.createOscillator();
      o.type = idx === 0 ? 'square' : 'triangle';
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.72, t + 0.09);
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = f;
      hp.Q.value = 3.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(idx === 0 ? 0.24 : 0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      o.connect(hp).connect(g).connect(this.dry);
      o.start(t);
      o.stop(t + 0.12);
    });
    // 实体撞击低频顿挫
    const thud = this.ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(210, t);
    thud.frequency.exponentialRampToValueAtTime(68, t + 0.085);
    const gt = this.ctx.createGain();
    gt.gain.setValueAtTime(0.32, t);
    gt.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
    thud.connect(gt).connect(this.dry);
    thud.start(t);
    thud.stop(t + 0.1);
  }

  /** 3) 持续绞盘收绳嗡鸣：随牵引速度实时升调与增强 */
  updateGrappleWinch(active, speed = 0) {
    if (!this.ready || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (!this._winch) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 180;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 680;
      bp.Q.value = 2.4;
      const g = this.ctx.createGain();
      g.gain.value = 0.0001;
      osc.connect(bp).connect(g).connect(this.dry);
      osc.start(t);
      this._winch = { osc, bp, g };
    }
    const w = this._winch;
    if (!active || !this.enabled) {
      w.g.gain.setTargetAtTime(0.0001, t, 0.04);
      return;
    }
    const k = Math.max(0, Math.min(1, speed / 26));
    w.osc.frequency.setTargetAtTime(165 + k * 240, t, 0.05);
    w.bp.frequency.setTargetAtTime(620 + k * 1500, t, 0.05);
    w.g.gain.setTargetAtTime(0.045 + k * 0.075, t, 0.04);
  }

  /** 4) 脱钩 / 弹射：钢索崩脱与快速回收音 */
  playGrappleDetach(boosted = false) {
    if (!this.ready || !this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(boosted ? 1650 : 1100, t);
    o.frequency.exponentialRampToValueAtTime(320, t + 0.13);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(boosted ? 0.18 : 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    o.connect(g).connect(this.dry);
    o.start(t);
    o.stop(t + 0.15);
  }

  /** 5) 落空收回：轻脆短促空回音 */
  playGrappleMiss() {
    if (!this.ready || !this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(520, t);
    o.frequency.exponentialRampToValueAtTime(240, t + 0.11);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(g).connect(this.dry);
    o.start(t);
    o.stop(t + 0.13);
  }

  _startAmbient() {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // 低频都市嗡鸣
    const bus = ctx.createGain();
    bus.gain.value = 0.10;
    bus.connect(this.ambientGain || this.master);
    [41.2, 55, 82.4].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = i === 2 ? 'triangle' : 'sine';
      o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.004);
      const g = ctx.createGain();
      g.gain.value = 0.32 / (i + 1);
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.05 + i * 0.031;
      const lg = ctx.createGain();
      lg.gain.value = 0.14 / (i + 1);
      lfo.connect(lg).connect(g.gain);
      lfo.start(t);
      o.connect(g).connect(bus);
      o.start(t);
    });
    // 雨声
    const rain = this._noiseSrc();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1600;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 7000;
    const rg = ctx.createGain();
    rg.gain.value = 0.055;
    rain.connect(hp).connect(lp).connect(rg).connect(this.ambientGain || this.master);
    rain.start(t);
  }
}
