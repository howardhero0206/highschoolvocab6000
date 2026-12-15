/* ==========================================================================
   Phase 5.1b：英中配對作答 (純計算，runner.js 與單元測試共用)
   - 作答值 value[i]＝第 i 組英文 (pairs 的 canonical 順序) 選到的中文組索引 (pairs 的索引)；
     計分只看 value[i] === i (scoring.js)，與畫面上的排列位置無關。
   - 左欄 (英文) 顯示順序 leftOrder、右欄 (中文) 顯示順序 meaningOrder 各自獨立重排；
     舊作答紀錄沒有 leftOrder 時依 canonical 順序顯示 (計分不變)。
   - 同一個中文只能屬於一組：選到已被其他組使用的中文時，原本那組清空 (後選的取代先選的)。
   ========================================================================== */
export function leftOrderOf(q) {
  const n = (q && q.pairs ? q.pairs.length : 4);
  const lo = q && Array.isArray(q.leftOrder) ? q.leftOrder : null;
  if (lo && lo.length === n && [...lo].sort((a, b) => a - b).every((v, i) => v === i)) return lo;
  return Array.from({ length: n }, (_, i) => i);
}

/* 點選左欄第 pi 組 (canonical 索引)：再點一次取消選取 */
export function selectWord(st, pi) {
  return { value: st.value.slice(), sel: st.sel === pi ? null : pi };
}

/* 點選右欄某個中文 (pairs 索引 mi)。leftOrder：左欄顯示順序 (決定「下一個待配」的位置)。
   回傳新的 { value, sel }。 */
export function assignMatch(st, mi, leftOrder) {
  const value = st.value.slice();
  const order = leftOrder || value.map((_, i) => i);
  const firstEmpty = () => { const k = order.find(i => value[i] === null || value[i] === undefined); return k === undefined ? -1 : k; };
  let w = st.sel;
  if (w === null || w === undefined) w = firstEmpty();
  if (w < 0) {
    // 全部配完時再點一個已配對的中文：取消那一組並選取它，方便重配
    const cur = value.findIndex(v => v === mi);
    if (cur >= 0) { value[cur] = null; return { value, sel: cur }; }
    return { value, sel: null };
  }
  for (let i = 0; i < value.length; i++) if (value[i] === mi) value[i] = null;
  value[w] = mi;
  const next = firstEmpty();
  return { value, sel: next >= 0 ? next : null };
}
