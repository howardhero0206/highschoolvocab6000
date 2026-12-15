/* ==========================================================================
   Phase 5.1a 補修 2 (G0-R06)：作答中的測驗遇到撤銷授權 (或題目內容更新) 的正式處理
   - 已完成的測驗與歷史成績完整保留 (本檔只處理未交卷的草稿)。
   - 未完成測驗中「已作答」的題目 (含已檢查、逾時) 照常保留並計分。
   - 網站取得最新題庫索引後 (重新開啟或繼續作答時檢查)，「未作答」且已停止使用的 Derived 題目從草稿移除、不能再作答，
     記錄在 draft.voided (交卷後寫入 attempt.voided)，不列入計分分母；畫面說明原因。
   - 剩餘題目全部停止使用時：有已作答題目 → 正常交卷結束；完全沒有作答 → 結束這份草稿 (沒有成績可保留)。
   - FSRS、錯題本、學習統計及字義熟悉度紀錄一律不刪除 (作廢的題目尚未作答，本來就沒有作答結果)。
   - 限制：離線且尚未取得更新的裝置無法立即得知撤銷，仍可作答；取得更新後下次繼續作答時才套用 (已交卷的成績不追溯修改)。

   Phase 5.1b：無法取得授權檢查結果時的安全處理 (Howard 2026-12-15 要求)
   - checkDraft()：檢查失敗 (離線且沒有題庫索引快取、索引讀取失敗) 時不靜默繼續；若草稿中有「未作答」的 Derived 題目，
     回傳 checked=false 及待確認題數，由畫面提示學生二選一：「稍後再繼續」(草稿原樣保留，連線後再檢查，建議) 或
     「移除這些題目並繼續」(以 unverifiable 原因作廢、不計分；已作答題目照常保留)。草稿中沒有未作答 Derived 題目時照常繼續。
   - 作廢原因分開記錄並分開說明：revoked (撤銷授權)、changed (題目內容已更新)、unverified (這台裝置無法驗證題目內容)、
     unverifiable (無法確認開放狀態，學生選擇移除)。
   ========================================================================== */
import { isAnswered } from './scoring.js';
import { availabilityOf, isDerivedSnapshot } from './availability.js';

/* 這一題在草稿中已有作答紀錄 (作答、已檢查或逾時) → 保留 */
export function hasRecord(q, a) {
  return !!a && (isAnswered(q, a) || !!a.checked || !!a.timedOut);
}

/* 就地修改草稿；回傳 { changed, voided: 本次作廢題數, remaining, unansweredLeft, answered, byReason } */
export async function voidRevokedUnanswered(d, now = Date.now()) {
  const none = { changed: false, voided: 0, remaining: d.questions.length };
  const idx = d.questions.map((_, i) => i).filter(i => !hasRecord(d.questions[i], d.answers[i]));
  if (!idx.length) return none;
  const r = await availabilityOf(idx.map(i => d.questions[i]));
  if (!r.blocked) return none;
  const drop = new Map();
  idx.forEach((i, k) => { if (!r.ok[k]) drop.set(i, (r.reasons && r.reasons[k]) || 'revoked'); });
  return removeFromDraft(d, drop, now);
}

/* 5.1b：草稿中尚未作答的 Derived 題目 (需要授權檢查的題目) 位置 */
export function unansweredDerived(d) {
  return d.questions.map((_, i) => i).filter(i => isDerivedSnapshot(d.questions[i]) && !hasRecord(d.questions[i], d.answers[i]));
}

/* 5.1b：繼續作答前的授權檢查。檢查完成 → { checked: true, ...voidRevokedUnanswered 結果 }；
   無法取得檢查結果 → { checked: false, changed: false, pending: 待確認的未作答 Derived 題數 } (草稿不修改) */
export async function checkDraft(d, now = Date.now()) {
  try {
    return { checked: true, ...(await voidRevokedUnanswered(d, now)) };
  } catch (e) {
    return { checked: false, changed: false, voided: 0, remaining: d.questions.length, pending: unansweredDerived(d).length, error: String((e && e.message) || e) };
  }
}

/* 5.1b：學生選擇「移除這些題目並繼續」：未作答的 Derived 題目以 unverifiable 作廢 (不計分) */
export function voidUnverifiable(d, now = Date.now()) {
  const idx = unansweredDerived(d);
  if (!idx.length) return { changed: false, voided: 0, remaining: d.questions.length };
  return removeFromDraft(d, new Map(idx.map(i => [i, 'unverifiable'])), now);
}

function removeFromDraft(d, drop, now) {
  const keep = d.questions.map((_, i) => i).filter(i => !drop.has(i));
  const voided = [...drop.entries()].map(([i, reason]) => {
    const q = d.questions[i];
    const t = q.type || q.questionType;
    return { questionId: q.questionId, type: t, senseId: q.senseId || null, ...(t === 'matching' && Array.isArray(q.pairs) ? { senseIds: q.pairs.map(p => p.senseId) } : {}),
      position: i, reason, voidedAt: now };
  });
  const at = keep.findIndex(i => i >= (d.cur || 0));
  d.questions = keep.map(i => d.questions[i]);
  d.answers = keep.map(i => d.answers[i]);
  d.cur = at >= 0 ? at : Math.max(0, keep.length - 1);
  d.voided = (Array.isArray(d.voided) ? d.voided : []).concat(voided);
  d.updatedAt = now;
  const answered = d.questions.filter((q, i) => hasRecord(q, d.answers[i])).length;
  const byReason = {};
  voided.forEach(v => { byReason[v.reason] = (byReason[v.reason] || 0) + 1; });
  return { changed: true, voided: voided.length, remaining: d.questions.length, unansweredLeft: d.questions.length - answered, answered, byReason };
}

export const VOID_REASON_ZH = '撤銷授權或題目內容已更新';
export const REASON_ZH = { revoked: '撤銷授權', changed: '題目內容已更新', unverified: '這台裝置無法驗證題目內容', unverifiable: '無法確認開放狀態' };
/* 作廢原因說明：依實際原因組合 (例：「撤銷授權 2 題、題目內容已更新 1 題」)；沒有分類時沿用通用說明 */
export function reasonText(byReason) {
  const parts = Object.entries(byReason || {}).filter(([, n]) => n > 0).map(([k, n]) => `${REASON_ZH[k] || k} ${n} 題`);
  return parts.length ? parts.join('、') : VOID_REASON_ZH;
}
