/* ==========================================================================
   Phase 5.5：學習計畫「錯題優先」的診斷輸入 (只讀；純函式，可在 Node 測試)
   - 判定規則不變：與 Phase 5.3B 全站診斷 (live53.diagnoseNow) 同一套 adapter53.adapt＋diagnose53.diagnose、同一個 asOf。
   - 只診斷計畫內待重測的錯題字義，並只交給 adapt 會影響這些字義結果列的紀錄：
       1. 目標字義的結果列；
       2. 與 1. 在同一份測驗、同一題目位置的結果列 (adapt 以「同一測驗＋位置」判定位置衝突)；
       3. 與 1.、2. 同一個 resultId 的所有結果列 (adapt 以 resultId 去重、判定內容衝突；保留原本順序)。
     其餘紀錄不會改變目標字義的結果列，所以每個目標字義的診斷與全站診斷逐欄相同
     (tests/unit/planner55-priority.test.mjs 以邊界案例比對；E2E 以 10 萬筆合成紀錄比對)。
   - 不寫入任何紀錄、不改 FSRS 排程、不使用 live53 的記憶體快取。
   ========================================================================== */
import { adapt, buildCatalog } from '../analytics/adapter53.js';
import { diagnose } from '../analytics/diagnose53.js';

const slotted = r => Number.isInteger(r.qIndex) && r.qIndex >= 0;

/* 會影響目標字義結果列的紀錄 (保留原本順序；可能多含無關紀錄，不會少)。
   題目位置以「測驗 ID 字串 → 位置集合」比對，不必為 10 萬筆紀錄逐筆組合字串鍵 (結果與「測驗＋位置」字串鍵相同)。 */
export function relevantResults(results, targets) {
  const ids = new Set(), slots = new Map();
  for (const r of results) {
    if (!r || !targets.has(r.senseId)) continue;
    ids.add(r.resultId);
    if (slotted(r)) {
      const a = String(r.attemptId);
      let s = slots.get(a);
      if (!s) slots.set(a, s = new Set());
      s.add(r.qIndex);
    }
  }
  if (slots.size) {
    for (const r of results) {
      if (!r || !slotted(r)) continue;
      const s = slots.get(String(r.attemptId));
      if (s && s.has(r.qIndex)) ids.add(r.resultId);
    }
  }
  return results.filter(r => r && ids.has(r.resultId));
}

/* 目前字庫的全部字義 ID 與詞條 ID (與 live53 傳給 adapt 的字庫相同；依資料物件快取) */
const catalogIds = new WeakMap();
function idsOf(data) {
  let x = catalogIds.get(data);
  if (!x) {
    const senses = new Set();
    data.entries.forEach(e => (e.senses || []).forEach(s => senses.add(s.senseId)));
    x = { senses, entries: data.entries.map(e => e.entryId) };
    catalogIds.set(data, x);
  }
  return x;
}

/*
  目標字義的 30 天診斷 (diagnose53 的 senses 項目，依字庫順序)。
  acc：與 live53 相同的讀取函式 { level(sid), state(sid), retrievability(mem, at), isAvailable(state, at) }
*/
export function diagnoseTargets({ data, results, attempts, ids, asOf, acc }) {
  const want = new Set(ids);
  if (!want.size) return [];
  const entries = [];
  data.entries.forEach(e => {
    const senses = (e.senses || []).filter(s => want.has(s.senseId));
    if (senses.length) entries.push({ ...e, senses });
  });
  const all = idsOf(data);
  const catalog = buildCatalog({ entries }, { ...acc, now: asOf });
  const { rows } = adapt({ results: relevantResults(results, want), attempts, catalog: all.senses, entries: all.entries, asOf, options: {} });
  return diagnose({ catalog, rows: rows.filter(r => want.has(r.senseId)), asOf }).senses;
}
