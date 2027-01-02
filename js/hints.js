/* ==========================================================================
   查字時的衍生字提示：輸入本站沒有收錄的字 (evolutionary) 時，找出同一詞族的收錄字 (evolution)
   - 只查 data/hints.json (tools/word_hints.py 產生：已核准教材的衍生字＋核對過的補充清單)，不在這裡拆字或比對拼字相似度，
     因此 evolutionary 不會提示只差一個字母的 revolutionary。
   - 只提供提示，不改變搜尋結果、排序與計數；學生點了才改查那個字 (js/views/library.js)。
   - 檔案屬於離線核心；第一次進入分級字庫才讀取，讀不到時只是沒有提示。
   ========================================================================== */
import { fetchDataJSON, STALL_MS } from './datafetch.js';
import { getData } from './data.js';
import { lemmaHits } from './lemma.js';

export const HINTS_FORMAT = 'vocab6000-lab/word-hints';
let table = null, loading = null;

export function hintsReady() { return !!table; }
/* 回傳是否可用；失敗時不快取，下次進入字庫再試 */
export function loadHints() {
  if (table) return Promise.resolve(true);
  const info = ((getData() || {}).manifest || {}).hints;
  if (!info || !info.path) return Promise.resolve(false);
  if (!loading) loading = fetchDataJSON('data/' + info.path, undefined, { stallMs: STALL_MS }).then(j => { table = tableOf(j); return !!table; }).catch(() => false).finally(() => { loading = null; });
  return loading;
}
/* 核對時刪除的字 (none) 存成空陣列，才不會經由下面的規則變化又出現提示 (checkers 不提示 check) */
export function tableOf(j) {
  return j && j.format === HINTS_FORMAT && j.formatVersion === 1 && j.words
    ? new Map([...(j.none || []).map(w => [w, []]), ...Object.entries(j.words).map(([w, t]) => [w, t.split('/')])]) : null;
}

const formsCache = new WeakMap();
function officialForms(data) {
  let s = formsCache.get(data);
  if (!s) { s = new Set((data.allEntries || data.entries).flatMap(e => [e.headword, ...(e.variants || [])].map(x => x.toLowerCase()))); formsCache.set(data, s); }
  return s;
}
/* 衍生字的規則變化 (investors、colours、visualised)：還原後必須剛好是對照表裡的字才算 */
function bases(w) {
  const out = [], cut = (suf, add = '') => { if (w.endsWith(suf) && w.length - suf.length >= 3) out.push(w.slice(0, -suf.length) + add); };
  cut('ies', 'y'); cut('s'); cut('es'); cut('ied', 'y'); cut('d'); cut('ed'); cut('ing'); cut('ing', 'e');
  return out;
}
/* nq＝已正規化 (小寫) 的查詢字串。本身是收錄的字，或已由變化形找到原形時，不需要提示。回傳收錄字的陣列 (最多 2 個)，沒有時為空陣列 */
export function hintsFor(data, nq, tbl = table) {
  if (!tbl || !/^[a-z]+(-[a-z]+)*$/.test(nq) || officialForms(data).has(nq) || lemmaHits(data, nq).size) return [];
  if (tbl.has(nq)) return tbl.get(nq);
  const b = bases(nq).find(x => tbl.has(x));
  return b ? tbl.get(b) : [];
}
