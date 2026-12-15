/* ==========================================================================
   Phase 5.1a：撤銷授權的 Derived 題目 —— 保留歷史紀錄，但不能重新作答
   - 適用「依已授權規則組題」的 Derived 題目 (有 ruleId，或來源為程式組題)。
     授權撤銷 (或內容改變使逐題授權雜湊不符) 後，建置工具不再輸出這題，題庫索引也不再列出。
   - 測驗紀錄、作答結果、試卷檢視、錯題本、學習分析照常顯示題目快照 (不刪除、不改寫紀錄)。
   - 「重做同份測驗」「錯題重測 (單次測驗)」只用目前仍可出題的題目；全部停止使用時不開始測驗。
   - Authored 題目維持原本行為 (題庫每個字義只取一題，不能用「目前抽得到」判斷是否仍核准；A-04 留待 5.4)。
   - 離線時以核心快取中的題庫索引判斷 (撤銷授權後索引就不再列出這題)；題庫檔案可載入時再核對題目內容。
   ========================================================================== */
import * as bank from './bank.js';
import { levelOf } from '../ids.js';

export function isDerivedSnapshot(q) {
  return !!(q && (q.ruleId || q.source === 'lexicon-auto' || q.source === 'example-auto'));
}
function sensesOf(q) { return q.type === 'matching' && Array.isArray(q.pairs) ? q.pairs.map(p => p.senseId) : [q.senseId]; }
const optText = o => (typeof o === 'string' ? o : (o && o.text) || '');
/* 內容指紋：選項順序在出題時會重排，所以比對排序後的選項文字 */
export function contentKey(q) {
  if (q.type === 'matching' || q.questionType === 'matching') return JSON.stringify((q.pairs || []).map(p => p.senseId).sort());
  return JSON.stringify([q.questionText || '', q.correctAnswer || '', (q.options || []).map(optText).sort()]);
}

/* 單題 (需先 loadBase；有載入題庫檔案時另核對內容)：回傳 null＝可重新作答，否則為停止使用的原因 */
export function blockReason(q) {
  if (!isDerivedSnapshot(q)) return null;
  const t = q.type || q.questionType;
  if (t === 'matching') {
    if (String(q.questionId || '').startsWith('matching:')) return sensesOf(q).every(s => bank.hasAuto(s, 'matching')) ? null : 'revoked';
    if (!bank.matchingIndex().includes(q.questionId)) return 'revoked';
    if (bank.typeLoaded('matching')) {
      const cur = bank.matchingSets().find(x => x.questionId === q.questionId);
      if (!cur) return 'revoked';
      if (contentKey({ ...cur, type: 'matching' }) !== contentKey(q)) return 'changed';
    }
    return null;
  }
  if (!bank.hasAuto(q.senseId, t)) return 'revoked';
  const lv = levelOf(q.senseId);
  if (bank.typeLoaded(t, lv)) {
    const cur = bank.autoQuestion(t, q.senseId);
    if (!cur || cur.questionId !== q.questionId || !bank.usable(cur)) return 'revoked';
    if (contentKey({ ...cur, type: t }) !== contentKey(q)) return 'changed';
  }
  return null;
}

/* 一組題目快照的可重新作答狀態：{ ok: [布林…], blocked: 停止使用題數 } */
export async function availabilityOf(questions) {
  const qs = questions || [];
  const ok = qs.map(() => true);
  const derived = qs.map((q, i) => [q, i]).filter(([q]) => isDerivedSnapshot(q));
  if (!derived.length) return { ok, blocked: 0 };
  await bank.loadBase();
  const types = [...new Set(derived.map(([q]) => q.type || q.questionType))];
  const levels = [...new Set(derived.flatMap(([q]) => sensesOf(q).map(levelOf)).filter(Boolean))];
  try { await bank.loadTypes(types, levels); } catch (e) { /* 離線且未下載：只用題庫索引判斷 */ }
  let blocked = 0;
  derived.forEach(([q, i]) => { if (blockReason(q)) { ok[i] = false; blocked++; } });
  return { ok, blocked };
}

export const BLOCKED_NOTE = '已停止使用 (撤銷授權)：紀錄保留，但不能重新作答';
