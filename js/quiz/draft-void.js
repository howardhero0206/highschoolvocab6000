/* ==========================================================================
   Phase 5.1a 補修 2 (G0-R06)：作答中的測驗遇到撤銷授權 (或題目內容更新) 的正式處理
   - 已完成的測驗與歷史成績完整保留 (本檔只處理未交卷的草稿)。
   - 未完成測驗中「已作答」的題目 (含已檢查、逾時) 照常保留並計分。
   - 網站取得最新題庫索引後 (重新開啟或繼續作答時檢查)，「未作答」且已停止使用的 Derived 題目從草稿移除、不能再作答，
     記錄在 draft.voided (交卷後寫入 attempt.voided)，不列入計分分母；畫面說明原因。
   - 剩餘題目全部停止使用時：有已作答題目 → 正常交卷結束；完全沒有作答 → 結束這份草稿 (沒有成績可保留)。
   - FSRS、錯題本、學習統計及字義熟悉度紀錄一律不刪除 (作廢的題目尚未作答，本來就沒有作答結果)。
   - 限制：離線且尚未取得更新的裝置無法立即得知撤銷，仍可作答；取得更新後下次繼續作答時才套用 (已交卷的成績不追溯修改)。
   ========================================================================== */
import { isAnswered } from './scoring.js';
import { availabilityOf } from './availability.js';

/* 這一題在草稿中已有作答紀錄 (作答、已檢查或逾時) → 保留 */
export function hasRecord(q, a) {
  return !!a && (isAnswered(q, a) || !!a.checked || !!a.timedOut);
}

/* 就地修改草稿；回傳 { changed, voided: 本次作廢題數, remaining, unansweredLeft, answered } */
export async function voidRevokedUnanswered(d, now = Date.now()) {
  const none = { changed: false, voided: 0, remaining: d.questions.length };
  const idx = d.questions.map((_, i) => i).filter(i => !hasRecord(d.questions[i], d.answers[i]));
  if (!idx.length) return none;
  const r = await availabilityOf(idx.map(i => d.questions[i]));
  if (!r.blocked) return none;
  const drop = new Map();
  idx.forEach((i, k) => { if (!r.ok[k]) drop.set(i, (r.reasons && r.reasons[k]) || 'revoked'); });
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
  return { changed: true, voided: voided.length, remaining: d.questions.length, unansweredLeft: d.questions.length - answered, answered };
}

export const VOID_REASON_ZH = '撤銷授權或題目內容已更新';
