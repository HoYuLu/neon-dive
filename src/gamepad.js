/**
 * 手柄输入：标准 Gamepad 映射（Xbox / DualSense / 通用手柄）。
 *
 * 职责边界：
 *   - 只负责「读摇杆 + 做死区与响应曲线 + 检测按键边沿」，产出归一化向量和动作事件；
 *   - 转向角速度、灵敏度倍率、辅助瞄准由调用方（main.js）结合设置与场景计算，
 *     这样鼠标和手柄共用同一套视角管线，不会出现两套手感打架。
 *
 * 摇杆约定：右摇杆看视角（axes[2]/[3]），左摇杆移动（axes[0]/[1]）。
 */

/** 未在设置里配置死区时的兜底值 */
const DEADZONE_FALLBACK = 0.15;

/** 扳机按下的判定阈值（模拟量） */
const TRIGGER_THRESHOLD = 0.5;

/**
 * 默认键位兜底：设置里没有 padBinds 时使用（正常情况下由 settings.js 提供）。
 * 与 PAD_BIND_DEFS 的默认值保持一致。
 */
const FALLBACK_BINDS = {
  fire: 7, ads: 6, jump: 0, crouch: 1, reload: 2, swap: 3,
  tactical: 4, quickMelee: 5, sprint: 10, inspect: 11,
  slot1: 12, slot2: 15, slot3: 13, scopeZoom: 14,
};

/**
 * 摇杆整形：死区重映射 + 响应曲线。
 * @param {number} v  原始轴值 [-1, 1]
 * @param {number} dz 死区
 * @param {'classic'|'linear'} curve
 * @returns {number} 整形后的 [-1, 1]
 */
export function shapeAxis(v, dz, curve = 'classic') {
  const raw = Number(v) || 0;
  const a = Math.abs(raw);
  const d = Math.max(0, Math.min(0.5, Number(dz) || 0));
  if (a <= d) return 0;
  // 死区外重新归一化到 0..1，避免死区吃掉行程导致推满也到不了 1
  const t = Math.min(1, (a - d) / Math.max(1e-6, 1 - d));
  // classic：Apex 传统曲线，行程平方 → 小幅精细、大幅激进
  const shaped = curve === 'linear' ? t : t * t;
  return raw < 0 ? -shaped : shaped;
}

/**
 * 圆形径向死区 + 径向响应曲线（避免轴向死区造成的十字磁吸与对角线角度畸变）。
 * @param {number} x
 * @param {number} y
 * @param {number} dz 径向死区 [0, 0.5]
 * @param {'classic'|'linear'} curve
 * @returns {[number, number]}
 */
export function shapeStick(x, y, dz, curve = 'classic') {
  const rx = Number(x) || 0;
  const ry = Number(y) || 0;
  const mag = Math.hypot(rx, ry);
  const d = Math.max(0, Math.min(0.5, Number(dz) || 0));
  if (mag <= d) return [0, 0];
  const t = Math.min(1, (mag - d) / Math.max(1e-6, 1 - d));
  const shaped = curve === 'linear' ? t : t * t;
  const scale = shaped / mag;
  return [rx * scale, ry * scale];
}

/** 该按钮当前是否按下（兼容模拟扳机） */
function buttonDown(btn) {
  if (!btn) return false;
  return !!(btn.pressed || btn.value > TRIGGER_THRESHOLD);
}

export class GamepadInput {
  /**
   * @param {{ onAction?: (action: string, down: boolean) => void,
   *           onButton?: (index: number, down: boolean) => void }} opts
   *   onAction 收到映射后的游戏动作；onButton 收到原始按钮索引（设置界面捕获用）
   */
  constructor({ onAction, onButton } = {}) {
    this.onAction = typeof onAction === 'function' ? onAction : () => {};
    this.onButton = typeof onButton === 'function' ? onButton : () => {};
    this.connected = false;
    this.id = '';
    this.index = -1;
    /** 整形后的右摇杆（视角） */
    this.rx = 0;
    this.ry = 0;
    /** 整形后的左摇杆（移动） */
    this.lx = 0;
    this.ly = 0;
    /** 上一帧按钮状态，用于边沿检测 */
    this.prev = [];
    this._wasConnected = false;
    /** 当前真正处于按下状态的动作，断连或失活时只释放它们（避免未按过的动作误发 release） */
    this._pressedActions = new Set();
  }

  /** 快照当前已按下的物理键但不触发回调（供改键捕获首帧防误触） */
  syncPrev() {
    const pad = this._pick();
    this.prev = [];
    if (!pad) return;
    this._wasConnected = true;
    this.connected = true;
    this.index = pad.index;
    this.id = pad.id || '';
    if (!pad.buttons) return;
    for (let i = 0; i < pad.buttons.length; i++) {
      this.prev[i] = buttonDown(pad.buttons[i]);
    }
  }

  /** 释放当前所有按住的手柄动作（断连 / 切回键鼠 / 打开菜单时调用） */
  releaseAll() {
    if (!this._pressedActions.size) return;
    for (const action of this._pressedActions) this.onAction(action, false);
    this._pressedActions.clear();
  }

  /** 取第一个「非标准映射以外」的已连接手柄 */
  _pick() {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads
      ? navigator.getGamepads()
      : [];
    for (const p of pads) {
      if (p && p.connected) return p;
    }
    return null;
  }

  /**
   * 每帧调用一次。读取摇杆与按键，返回自身便于链式使用。
   * @param {object} settings 设置对象（读 padDeadzone / padCurve）
   * @param {{ emitActions?: boolean }} [opts] emitActions=false 时只更新连接/摇杆状态并释放已按动作
   */
  poll(settings, { emitActions = true } = {}) {
    const pad = this._pick();

    if (!pad) {
      if (this._wasConnected) {
        this._wasConnected = false;
        this.connected = false;
        this.id = '';
        this.index = -1;
        this.prev = [];
        this.releaseAll();
      }
      this.rx = this.ry = this.lx = this.ly = 0;
      return this;
    }

    this._wasConnected = true;
    if (!this.connected || this.index !== pad.index) {
      this.connected = true;
      this.index = pad.index;
      this.id = pad.id || '';
      this.prev = [];
    }

    const dz = Number.isFinite(Number(settings?.padDeadzone))
      ? Number(settings.padDeadzone)
      : DEADZONE_FALLBACK;
    const curve = settings?.padCurve === 'linear' ? 'linear' : 'classic';

    const axes = pad.axes || [];
    // 圆形径向死区 + 径向曲线：360° 转向平滑无十字磁吸，对角线不超速
    [this.rx, this.ry] = shapeStick(axes[2], axes[3], dz, curve);
    // 左摇杆移动用径向线性曲线，保留完整 360° 走位精度
    [this.lx, this.ly] = shapeStick(axes[0], axes[1], dz, 'linear');

    // 失活态（键鼠模式 / 未开始 / 设置面板中）：不触发游戏动作，仅释放先前残留按下状态
    if (!emitActions) {
      this.releaseAll();
      const btns = pad.buttons || [];
      const count = Math.max(btns.length, this.prev.length);
      for (let i = 0; i < count; i++) {
        const down = buttonDown(btns[i]);
        if (down === !!this.prev[i]) continue;
        this.prev[i] = down;
        this.onButton(i, down);
      }
      return this;
    }

    // 动作映射每帧从设置构建（14 项，成本可忽略，且天然跟随改键生效）
    const binds = (settings && typeof settings.padBinds === 'object' && settings.padBinds) || FALLBACK_BINDS;
    const byIndex = new Map();
    for (const [action, raw] of Object.entries(binds)) {
      const n = Number(raw);
      if (Number.isInteger(n) && n >= 0) byIndex.set(n, action);
    }

    const btns = pad.buttons || [];
    const count = Math.max(btns.length, this.prev.length);
    for (let i = 0; i < count; i++) {
      const down = buttonDown(btns[i]);
      if (down === !!this.prev[i]) continue;
      this.prev[i] = down;
      this.onButton(i, down);
      const action = byIndex.get(i);
      if (action) {
        if (down) {
          this._pressedActions.add(action);
          this.onAction(action, true);
        } else if (this._pressedActions.delete(action)) {
          // 只对真正触发过 down 的动作发 release，防止菜单态按下→回局内松手产生幽灵释放
          this.onAction(action, false);
        }
      }
    }

    return this;
  }
}

/** 当前是否有手柄；供设置界面显示连接状态 */
export function firstGamepadId() {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return '';
  for (const p of navigator.getGamepads()) {
    if (p && p.connected) return p.id || '手柄';
  }
  return '';
}

/** 监听手柄插拔，返回取消函数 */
export function watchGamepads(onChange) {
  const fire = () => onChange?.(firstGamepadId());
  window.addEventListener('gamepadconnected', fire);
  window.addEventListener('gamepaddisconnected', fire);
  return () => {
    window.removeEventListener('gamepadconnected', fire);
    window.removeEventListener('gamepaddisconnected', fire);
  };
}
