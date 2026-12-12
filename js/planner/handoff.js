/* ==========================================================================
   學習計畫 → 單字卡／智慧複習：開始任務時帶入的學習範圍(Phase 6)
   - 存在 sessionStorage(只限同一個分頁、60 秒內有效、讀取一次就刪除)，不會留下任何學習紀錄。
   - 自我測驗沿用 Phase 5 既有的交接方式(views/quiz.js 的 queueQuiz)。
   ========================================================================== */
import { ENTRY_RE, SENSE_RE, TARGET_RE, isEntryId, isSenseId } from '../ids.js';
const KEY = 'vocab6000Lab.planner.handoff.v1';
const TTL = 60000;
const SID_RE = SENSE_RE;

export function put(target, payload) {
  const ids = (payload.ids || []).filter(x => typeof x === 'string' && SID_RE.test(x)).slice(0, 500);
  try { sessionStorage.setItem(KEY, JSON.stringify({ ...payload, ids, target, at: Date.now() })); return true; } catch (e) { return false; }
}
export function take(target) {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v || v.target !== target) return null;
    sessionStorage.removeItem(KEY);
    if (Date.now() - (v.at || 0) > TTL || !Array.isArray(v.ids) || !v.ids.length) return null;
    v.ids = v.ids.filter(x => typeof x === 'string' && SID_RE.test(x));
    return v.ids.length ? v : null;
  } catch (e) { return null; }
}
