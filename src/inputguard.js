/**
 * 浏览器快捷手势防护
 *
 * 游戏内把「会触发浏览器默认行为」的输入全部吃掉：
 *   - 右键菜单 / 中键自动滚动 / 鼠标侧键前进后退
 *   - 空格与方向键滚动页面、Backspace 后退、Tab 切焦点、F1/F3/F5/F7
 *   - Ctrl + 滚轮页面缩放、触控板双指横扫触发历史导航
 *   - Alt 单键聚焦浏览器菜单、Ctrl 组合键（可拦截的那些）
 *   - 拖拽 / 选中 / 双击选中 / Safari 捏合手势 / 移动端下拉刷新
 *
 * 硬性边界：Ctrl+W、Ctrl+T、Ctrl+N、Ctrl+Shift+T 属于浏览器**保留**快捷键，
 * 网页无法拦截。所以蹲伏键默认只保留 C，Ctrl 需要显式开启（见 main.js 的 CTRL_CROUCH）。
 */

const BLOCK_KEYS = new Set([
  'Space', 'Tab', 'Enter', 'NumpadEnter', 'Backspace',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete', 'ContextMenu',
  'F1', 'F3', 'F5', 'F7',
]);

export function installInputGuards({ isActive = () => false, onWheel = null } = {}) {
  const active = () => {
    try {
      return !!isActive();
    } catch {
      return false;
    }
  };

  const stop = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  // ---- 键鼠 ----
  const onKeyDown = (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const running = active();

    // Ctrl 组合：能拦的全拦（保留快捷键浏览器会无视 preventDefault）
    if ((running || e.ctrlKey) && e.ctrlKey) { e.preventDefault(); }
    // Alt 单键会抢焦点到浏览器菜单
    if (e.altKey) { e.preventDefault(); }
    // Meta（Win/Cmd）组合一律不拦，避免吃掉系统级操作
    if (e.metaKey) return;

    if (!running) return;
    if (BLOCK_KEYS.has(e.code)) { e.preventDefault(); }
  };

  const onKeyUp = (e) => {
    if (active() && (e.ctrlKey || e.altKey)) e.preventDefault();
  };

  const onMouseDown = (e) => {
    // 1 = 中键自动滚动，3/4 = 侧键前进后退
    if (e.button === 1 || e.button === 3 || e.button === 4) e.preventDefault();
  };
  const onMouseUp = (e) => {
    if (e.button === 3 || e.button === 4) e.preventDefault();
  };

  // 指针事件：按住右键拖动时，浏览器手势插件最爱在这里接管
  const onPointerDown = (e) => {
    if (!active()) return;
    if (e.button === 1 || e.button === 2 || e.button === 3 || e.button === 4) e.preventDefault();
    // 把指针捕获到画布，扩展层拿不到后续 move 的默认行为
    try {
      const c = document.getElementById('gl');
      if (c && c.setPointerCapture && e.pointerId !== undefined) c.setPointerCapture(e.pointerId);
    } catch {
      /* 某些指针类型不支持捕获 */
    }
  };
  const onPointerUp = (e) => {
    if (!active()) return;
    if (e.button === 1 || e.button === 2) e.preventDefault();
    try {
      const c = document.getElementById('gl');
      if (c && c.releasePointerCapture && e.pointerId !== undefined) c.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const onAuxClick = (e) => {
    if (active()) e.preventDefault();
  };

  const handleWheel = (e) => {
    const running = active();
    // Ctrl+滚轮缩放 / 触控板横扫历史导航 / 游戏内滚动
    if (e.ctrlKey || running) e.preventDefault();
    if (running && onWheel) onWheel(e);
  };

  // ---- 取消菜单 / 拖拽 / 选中 ----
  const onContextMenu = (e) => e.preventDefault();
  const onDragStart = (e) => e.preventDefault();
  const onSelectStart = (e) => {
    if (active()) e.preventDefault();
  };
  const onDblClick = (e) => {
    if (active()) e.preventDefault();
  };

  // ---- Safari 捏合手势 ----
  const onGesture = (e) => e.preventDefault();

  // ---- 移动端 ----
  const onTouchMove = (e) => {
    if (active()) e.preventDefault();
  };

  window.addEventListener('keydown', onKeyDown, { capture: true });
  window.addEventListener('keyup', onKeyUp, { capture: true });
  window.addEventListener('mousedown', onMouseDown, { capture: true });
  window.addEventListener('mouseup', onMouseUp, { capture: true });
  window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: false });
  window.addEventListener('pointerup', onPointerUp, { capture: true, passive: false });
  window.addEventListener('auxclick', onAuxClick, { capture: true });
  window.addEventListener('wheel', handleWheel, { passive: false, capture: true });
  document.addEventListener('contextmenu', onContextMenu, { capture: true });
  document.addEventListener('dragstart', onDragStart, { capture: true });
  document.addEventListener('selectstart', onSelectStart, { capture: true });
  document.addEventListener('dblclick', onDblClick, { capture: true });
  window.addEventListener('gesturestart', onGesture, { passive: false });
  window.addEventListener('gesturechange', onGesture, { passive: false });
  window.addEventListener('gestureend', onGesture, { passive: false });
  document.addEventListener('touchmove', onTouchMove, { passive: false });

  // 兜底：CSS 层也压掉滚动链与触控手势
  document.documentElement.style.overscrollBehavior = 'none';
  document.body.style.overscrollBehavior = 'none';
  document.body.style.touchAction = 'none';

  return function uninstall() {
    window.removeEventListener('keydown', onKeyDown, { capture: true });
    window.removeEventListener('keyup', onKeyUp, { capture: true });
    window.removeEventListener('mousedown', onMouseDown, { capture: true });
    window.removeEventListener('mouseup', onMouseUp, { capture: true });
    window.removeEventListener('pointerdown', onPointerDown, { capture: true });
    window.removeEventListener('pointerup', onPointerUp, { capture: true });
    window.removeEventListener('auxclick', onAuxClick, { capture: true });
    window.removeEventListener('wheel', handleWheel, { capture: true });
    document.removeEventListener('contextmenu', onContextMenu, { capture: true });
    document.removeEventListener('dragstart', onDragStart, { capture: true });
    document.removeEventListener('selectstart', onSelectStart, { capture: true });
    document.removeEventListener('dblclick', onDblClick, { capture: true });
    window.removeEventListener('gesturestart', onGesture);
    window.removeEventListener('gesturechange', onGesture);
    window.removeEventListener('gestureend', onGesture);
    document.removeEventListener('touchmove', onTouchMove);
  };
}
