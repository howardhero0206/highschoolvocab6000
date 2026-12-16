/* ==========================================================================
   Phase 5.1a：撤銷授權的 Derived 題目 —— 保留歷史紀錄，但不能重新作答
   - 適用「依已授權規則組題」的 Derived 題目 (有 ruleId，或來源為程式組題)。
     授權撤銷 (或內容改變使逐題授權雜湊不符) 後，建置工具不再輸出這題，題庫索引也不再列出。
   - 測驗紀錄、作答結果、試卷檢視、錯題本、學習分析照常顯示題目快照 (不刪除、不改寫紀錄)。
   - 「重做同份測驗」「錯題重測 (單次測驗)」只用目前仍可出題的題目；全部停止使用時不開始測驗。
   - Authored 題目維持原本行為 (歷史快照不核對；Phase 5.4A D54-5 維持此契約，不擴大歷史快照失效條件)。

   補修 2 (G0-R03／G0-R04)：以「核准內容指紋」判斷 (js/quiz/fingerprint.js)
   - 核心離線索引 data/quiz/index.json 的 fingerprints 列出目前已授權、會輸出的每一題 Derived 題目的指紋；
     新測驗快照另記錄 fp。重做／錯題重測前以「快照內容重新計算的指紋」比對索引：
       索引沒有這題 (撤銷授權、退回、暫不出題) 或本機審查決定為不通過 → revoked；
       指紋不同 (正解、可接受答案、拼法變體、拼字提示、語音、配對英文／中文內容等任何影響題意或評分的欄位改變) → changed；
       無法計算也沒有記錄指紋 (無 Web Crypto 的舊瀏覽器) → unverified。三者都保留紀錄但不能重新作答。
   - 指紋表在核心離線快取中，離線也能判斷，不需下載題庫檔案；舊紀錄 (沒有 fp) 以快照內容計算，向下相容。
   - 題庫索引沒有指紋表 (舊格式) 時沿用索引＋題庫檔案內容比對 (contentKey)。
   ========================================================================== */
import * as bank from './bank.js';
import { levelOf } from '../ids.js';
import { fingerprint } from './fingerprint.js';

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

const isDynamicMatching = q => String(q.questionId || '').startsWith('matching:');

/* G0-R03／R04：以指紋判斷 (需先 loadBase，且索引有指紋表)。fp＝快照內容計算的指紋 (或快照記錄的 fp) */
export function fpReason(q, fp, recorded = q.fp) {
  const cur = bank.fingerprintOf(q.questionId);
  if (!cur) return 'revoked';
  if (bank.reviewOf({ questionId: q.questionId, reviewStatus: 'approved' }).status === 'rejected') return 'revoked';
  if (recorded && recorded !== cur) return 'changed';
  if (!fp) return recorded ? null : 'unverified';
  return fp === cur ? null : 'changed';
}

/* 單題 (需先 loadBase；索引沒有指紋表時，有載入題庫檔案才另核對內容)：回傳 null＝可重新作答，否則為停止使用的原因 */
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
    // Phase 5.4A：同字義可有多個候選，以題號反查是否仍在題庫 (以前比對首題，非首候選的快照會被誤判為撤銷)
    const cur = bank.questionById(q.questionId);
    if (!cur || cur.senseId !== q.senseId || (cur.questionType && cur.questionType !== t) || !bank.usable(cur)) return 'revoked';
    if (contentKey({ ...cur, type: t }) !== contentKey(q)) return 'changed';
  }
  return null;
}

/* 一組題目快照的可重新作答狀態：{ ok: [布林…], blocked: 停止使用題數 } */
export async function availabilityOf(questions) {
  const qs = questions || [];
  const ok = qs.map(() => true);
  const reasons = qs.map(() => null);
  const derived = qs.map((q, i) => [q, i]).filter(([q]) => isDerivedSnapshot(q));
  if (!derived.length) return { ok, blocked: 0, reasons };
  await bank.loadBase();
  if (bank.hasFingerprints()) {
    let blocked = 0;
    for (const [q, i] of derived) {
      const r = isDynamicMatching(q) ? blockReason(q) : fpReason(q, await fingerprint(q));
      if (r) { ok[i] = false; reasons[i] = r; blocked++; }
    }
    return { ok, blocked, reasons };
  }
  const types = [...new Set(derived.map(([q]) => q.type || q.questionType))];
  const levels = [...new Set(derived.flatMap(([q]) => sensesOf(q).map(levelOf)).filter(Boolean))];
  try { await bank.loadTypes(types, levels); } catch (e) { /* 離線且未下載：只用題庫索引判斷 */ }
  let blocked = 0;
  derived.forEach(([q, i]) => { const r = blockReason(q); if (r) { ok[i] = false; reasons[i] = r; blocked++; } });
  return { ok, blocked, reasons };
}

export const BLOCKED_NOTE = '已停止使用 (撤銷授權或題目內容已更新)：紀錄保留，但不能重新作答';
