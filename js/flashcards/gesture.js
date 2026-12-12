/* ==========================================================================
   單字卡滑動手勢（Phase 3）：Pointer Events，滑鼠、觸控、觸控筆共用
   - 向右＝會、向左＝不會、向上＝不確定；向下不做任何事。
   - 只在卡片上作用：卡片設定 touch-action:none，所以從卡片開始的拖曳不會捲動頁面，
     從卡片以外的地方開始則照常捲動，兩者互不衝突。
   - 卡片背面內容過長時改為 touch-action:pan-y：上下拖曳用來捲動內容，左右滑動仍可評價。
   - 拖曳超過 8px 才視為手勢，並會攔截隨後的 click，避免手勢與點擊（翻面）重複觸發。
   ========================================================================== */

export function attachSwipe(el, handlers) {
  const H = handlers;
  let st = null;
  let suppressClick = false;

  function reset() {
    if (st && st.id != null) { try { el.releasePointerCapture(st.id); } catch (e) { /* noop */ } }
    st = null;
  }

  function down(e) {
    if (st || !e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button, a, input, select, textarea, label, [data-no-swipe]')) return;
    if (H.canStart && !H.canStart(e)) return;
    const r = el.getBoundingClientRect();
    st = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), w: r.width, h: r.height, axis: null, dx: 0, dy: 0, scrollEl: e.target.closest('[data-scroll]') };
  }
  function move(e) {
    if (!st || e.pointerId !== st.id) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    if (!st.axis) {
      if (Math.hypot(dx, dy) < 8) return;
      st.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : dy < 0 ? 'y' : 'down';
      // 在可捲動的背面內容上做垂直拖曳：交給瀏覽器捲動
      if (st.axis !== 'x' && st.scrollEl && st.scrollEl.scrollHeight > st.scrollEl.clientHeight + 2) { st = null; return; }
      try { el.setPointerCapture(st.id); } catch (err) { /* noop */ }
      if (H.onStart) H.onStart(st.axis);
    }
    if (st.axis === 'down') { st.dx = 0; st.dy = Math.min(dy, 40) * 0.3; }
    else if (st.axis === 'x') { st.dx = dx; st.dy = dy * 0.15; }
    else { st.dx = dx * 0.15; st.dy = Math.min(dy, 0); }
    if (H.onMove) H.onMove(st.dx, st.dy, st.axis, progress());
    if (e.cancelable) e.preventDefault();
  }
  function progress() {
    if (!st) return 0;
    if (st.axis === 'x') return Math.min(1, Math.abs(st.dx) / (st.w * 0.28));
    if (st.axis === 'y') return Math.min(1, Math.abs(st.dy) / (st.h * 0.22));
    return 0;
  }
  function up(e) {
    if (!st || e.pointerId !== st.id) return;
    const s = st;
    reset();
    if (!s.axis) return; // 沒有移動：交給 click（翻面）
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 350);
    const dt = Math.max(1, performance.now() - s.t);
    const vx = Math.abs(s.dx) / dt, vy = Math.abs(s.dy) / dt;
    let dir = null;
    if (s.axis === 'x' && (Math.abs(s.dx) > s.w * 0.28 || (Math.abs(s.dx) > 50 && vx > 0.45))) dir = s.dx > 0 ? 'right' : 'left';
    if (s.axis === 'y' && (-s.dy > s.h * 0.22 || (-s.dy > 50 && vy > 0.45))) dir = 'up';
    if (dir && H.onSwipe) H.onSwipe(dir);
    else if (H.onCancel) H.onCancel();
  }
  function cancel(e) {
    if (!st || e.pointerId !== st.id) return;
    const had = !!st.axis;
    reset();
    if (had && H.onCancel) H.onCancel();
  }
  /* 觸控時瀏覽器會先把指標隱式綁在按下的子元素上；改由卡片接手時，子元素的 lostpointercapture 會冒泡上來，不能當成取消 */
  function lost(e) {
    if (e.target !== el || !st || e.pointerId !== st.id) return;
    const had = !!st.axis;
    st = null;
    if (had && H.onCancel) H.onCancel();
  }
  function click(e) {
    if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; }
  }

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', cancel);
  el.addEventListener('lostpointercapture', lost);
  el.addEventListener('click', click, true);
  return {
    isDragging: () => !!(st && st.axis),
    destroy() {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      el.removeEventListener('lostpointercapture', lost);
      el.removeEventListener('click', click, true);
    },
  };
}
