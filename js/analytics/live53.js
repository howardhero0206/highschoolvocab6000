/* ==========================================================================
   Phase 5.3A 即時接線 (只讀)：從網站目前的權威紀錄取得 adapter 輸入，計算統計並與既有分析對帳
   - 只呼叫讀取函式：qstore.allResults／allAttempts／getNotes、store.getSenseLevel、srs.getState、
     analytics engine 的 facts／getDims／scope／getData／getVersion (tests/unit/analytics53-*.test.mjs 以靜態檢查鎖定)。
   - 不寫入 IndexedDB、localStorage、Cache Storage；不觸發快照、排程或任何學習紀錄。
   - 快取只在記憶體：鍵含資料版本號 (任何紀錄變更、匯入、刪除、其他分頁更新都會遞增)、asOf、範圍、來源及演算法版本；
     重新整理或關閉頁面即消失，不跨學生或裝置沿用。
   - Phase 5.3C (C-08)：快取改為 LRU (上限 MEMO_MAX)，資料版本改變時整批清除舊版本項目 (不累積過期結果)；
     與級別／來源無關的錯題本狀態、作答情境統計只依資料版本 (＋asOf) 計算一次；診斷及統計改用依級別／來源建立的
     列索引 (只是先分組，不截斷資料、不改判定規則；結果與未分組完全相同，tests/unit/analytics53-cache.test.mjs 鎖定)。
     交卷、匯入、改善標記、隱藏狀態、刪除及其他分頁更新都會遞增 E.getVersion()，快取隨之失效。
   ========================================================================== */
import * as E from './engine.js';
import * as qstore from '../quiz/qstore.js';
import * as store from '../store.js';
import * as srs from '../srs/engine.js';
import { retrievability } from '../srs/fsrs.js';
import { isAvailable, isLeech } from '../srs/model.js';
import { quizAnalysis } from './metrics.js';
import { bySense, dailyStats, notebookItems, weakLists, WEAK_LISTS } from '../quiz/notebook.js';
import { resolveRange } from './range.js';
import { dayIndex } from '../srs/time.js';
import { buildCatalog, adapt, ADAPTER_VERSION } from './adapter53.js';
import { aggregate, attemptScores, STATS_VERSION } from './stats53.js';
import { reconcile, RECONCILE_VERSION } from './reconcile53.js';
import { diagnose, actionGroups, notebookStatus, intentBreakdown, DIAG_VERSION } from './diagnose53.js';

export const ALGORITHM_VERSION = `${ADAPTER_VERSION}|${STATS_VERSION}|${RECONCILE_VERSION}|${DIAG_VERSION}`;
export const MEMO_MAX = 24;
const memo = new Map();       // LRU：讀取時移到最後；超過上限刪最舊
let memoVersion = null;
function fresh() {
  const v = E.getVersion();
  if (memoVersion !== v) { memo.clear(); memoVersion = v; }      // 資料版本改變：舊版本結果全部丟棄
  return v;
}
function memoGet(key) {
  if (!memo.has(key)) return undefined;
  const v = memo.get(key);
  memo.delete(key); memo.set(key, v);
  return v;
}
function memoSet(key, v) {
  memo.set(key, v);
  while (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value);
  return v;
}
export function memoInfo() { return { size: memo.size, max: MEMO_MAX, version: memoVersion }; }

function inputsFor(asOf, options) {
  const key = `in|${fresh()}|${asOf}|${ALGORITHM_VERSION}|${options.listeningDiagnostic === true}`;
  const hit = memoGet(key);
  if (hit) return hit;
  const catalog = buildCatalog(E.getData(), { level: sid => store.getSenseLevel(sid), state: sid => srs.getState(sid), retrievability, isAvailable, now: asOf });
  const attempts = qstore.allAttempts();
  const adapted = adapt({ results: qstore.allResults(), attempts, catalog, entries: E.getData().entries.map(e => e.entryId), asOf, options });
  return memoSet(key, { catalog, attempts, adapted, index: rowIndex(catalog, adapted.rows), intents: null });
}

/* C-08 列索引：依「診斷」與「統計」各自的歸級規則 (兩者對不在字庫列的處理不同) 先分組；
   全部級別＋全部來源直接用原陣列。只決定交給純函式的列，純函式內仍做完整篩選，結果不變。 */
export function rowIndex(catalog, rows) {
  const cat = new Map();
  for (const s of catalog) { if (s && s.senseId && !cat.has(s.senseId)) cat.set(s.senseId, s); }
  const diagLv = new Array(rows.length), aggLv = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const s = cat.get(r.senseId);
    diagLv[i] = s ? s.ceecLevel : r.level;                                    // diagnose53：cat.get(senseId)
    aggLv[i] = r.officialMapping === false ? r.level : (s ? s.ceecLevel : r.level); // stats53：officialMapping＝false 視為不在字庫
  }
  const cache = new Map();
  return function rowsFor(kind, level, source) {
    if (level === 'all' && source === 'all') return rows;
    const k = `${kind}|${level}|${source}`;
    let out = cache.get(k);
    if (out) return out;
    const lv = kind === 'diag' ? diagLv : aggLv;
    out = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if ((source === 'all' || r.source === source) && (level === 'all' || lv[i] === level)) out.push(r);
    }
    cache.set(k, out);
    return out;
  };
}
/* 與級別／來源無關：錯題本狀態只依資料版本；作答情境依 adapter 列 (同一資料版本＋asOf) */
function notebookNow() {
  const key = `nb|${fresh()}`;
  const hit = memoGet(key);
  if (hit) return hit;
  return memoSet(key, notebookStatus(notebookItems(bySense(qstore.allResults()), qstore.getNotes())));
}
function intentsOf(inp) {
  if (!inp.intents) inp.intents = intentBreakdown(inp.adapted.rows, inp.attempts);
  return inp.intents;
}

/* 一次分析 (凍結 asOf)。days：7｜30｜90｜'all'；level：1～6｜'all'；source：'all'｜'authored'｜'derived'｜'other' */
export function analyze({ asOf = Date.now(), days = 30, level = 'all', source = 'all', options = {} } = {}) {
  if (!E.isReady() || !qstore.isReady()) return null;
  const key = `agg|${fresh()}|${asOf}|${days}|${level}|${source}|${ALGORITHM_VERSION}|${options.listeningDiagnostic === true}`;
  const hit = memoGet(key);
  if (hit) return hit;
  const { catalog, attempts, adapted, index } = inputsFor(asOf, options);
  const agg = aggregate({ catalog, rows: index('agg', level, source), asOf, days, level, source });
  return memoSet(key, { algorithmVersion: ALGORITHM_VERSION, quality: adapted.quality, attempts: adapted.attempts, stats: agg, scores: attemptScores(attempts, agg.window) });
}

/* 與既有學習分析、錯題本、每日統計及正式成績對帳 (全部紀錄、全部範圍) */
export function reconcileNow(asOf = Date.now()) {
  if (!E.isReady() || !qstore.isReady()) return null;
  const { catalog, attempts, adapted } = inputsFor(asOf, {});
  const agg = aggregate({ catalog, rows: adapted.rows, asOf, days: 'all', level: 'all', source: 'all' });
  const f = E.facts();
  const dims = E.getDims();
  const scope = E.scope({});
  const results = qstore.allResults();
  const quizAll = quizAnalysis(f, dims, resolveRange({ key: 'all' }, asOf, f.firstDay), scope, { notes: qstore.getNotes(), attempts });
  const ids = new Set(catalog.map(x => x.senseId));
  const r = reconcile({ adapted, agg, attempts, inCatalog: sid => ids.has(sid), today: dayIndex(asOf),
    existing: { quizAll, nbStats: bySense(results), daily: dailyStats(results, attempts) } });
  return { algorithmVersion: ALGORITHM_VERSION, asOf, quality: adapted.quality, attempts: adapted.attempts, summary: { history: agg.history, current: agg.current, notInCatalog: agg.notInCatalog, coverage: agg.coverage, bySource: agg.bySource }, ...r };
}
/* 目前字庫的唯讀摘要 (熟悉度、FSRS 狀態只讀取)：字義數、已評熟悉度、已進入排程、有預估記憶保持率、目前可複習 */
export function catalogInfo(asOf = Date.now()) {
  if (!E.isReady() || !qstore.isReady()) return null;
  const { catalog } = inputsFor(asOf, {});
  let level = 0, reviewed = 0, recall = 0, due = 0;
  for (const x of catalog) { if (x.level) level++; if (x.reviewed) reviewed++; if (x.recall != null) recall++; if (x.due) due++; }
  return { total: catalog.length, level, reviewed, recall, due };
}
/* Phase 5.3B：30 天字義診斷、題型能力、Level／多義字、下一步行動排序 (只讀；錯題本狀態只附註) */
export function diagnoseNow({ asOf = Date.now(), level = 'all', source = 'all', options = {} } = {}) {
  if (!E.isReady() || !qstore.isReady()) return null;
  const key = `diag|${fresh()}|${asOf}|${level}|${source}|${ALGORITHM_VERSION}|${options.listeningDiagnostic === true}`;
  const hit = memoGet(key);
  if (hit) return hit;
  const inp = inputsFor(asOf, options);
  const diag = diagnose({ catalog: inp.catalog, rows: inp.index('diag', level, source), asOf, level, source });
  return memoSet(key, { algorithmVersion: ALGORITHM_VERSION, quality: inp.adapted.quality, diag, actions: actionGroups(diag.senses), notebook: notebookNow(), intents: intentsOf(inp) });
}
/* Phase 5.4B：智慧選題 adapter 的唯讀輸入 (與 diagnoseNow 同一份記憶體快取：同一資料版本、同一 asOf 不重算；不改任何判定)。
   catalog／rows／diag 是快取共用的物件，呼叫端只能讀取 */
export function evidenceNow({ asOf = Date.now(), options = {} } = {}) {
  if (!E.isReady() || !qstore.isReady()) return null;
  const d = diagnoseNow({ asOf, level: 'all', source: 'all', options });
  const inp = inputsFor(asOf, options);
  return { algorithmVersion: ALGORITHM_VERSION, asOf, catalog: inp.catalog, rows: inp.adapted.rows, quality: inp.adapted.quality, diag: d.diag };
}
/* 既有 8 類弱點 (錯題本規則原樣計算，與測驗頁「弱點分析」相同的輸入)；highfreq 沒有歷屆對照資料時標示不可用 */
export function legacyWeakness(asOf = Date.now()) {
  if (!E.isReady() || !qstore.isReady()) return null;
  const key = `weak|${fresh()}|${asOf}`;
  const hit = memoGet(key);
  if (hit) return hit;
  const data = E.getData();
  const allSenses = [];
  data.entries.forEach(e => (e.senses || []).forEach(s => allSenses.push({ s, e })));
  const leech = new Set();
  try {
    if (srs.isReady()) { const c = srs.ctx(asOf, () => true); allSenses.forEach(({ s }) => { if (isLeech(c.forget(s.senseId))) leech.add(s.senseId); }); }
  } catch (e) { /* 排程尚未就緒：反覆遺忘清單為空 (與測驗頁相同) */ }
  const stats = bySense(qstore.allResults());
  const notes = qstore.getNotes();
  const lists = weakLists(stats, notes, { now: asOf, level: sid => store.getSenseLevel(sid), leech: sid => leech.has(sid), allSenses });
  const highfreqAvailable = data.entries.some(e => e._ && Array.isArray(e._.years) && e._.years.length >= 2);
  const items = notebookItems(stats, notes);
  const res = {
    lists: lists.map(l => ({ key: l.key, title: l.title, count: l.senseIds.length, senseIds: l.senseIds, available: l.key !== 'highfreq' || highfreqAvailable })),
    keys: WEAK_LISTS.map(l => l.key),
    notebook: { items: items.length, active: items.filter(x => x.status === 'active').length, retested: items.filter(x => x.status === 'retested').length, improved: items.filter(x => x.status === 'improved').length, hidden: items.filter(x => x.hidden).length },
  };
  return memoSet(key, res);
}
export function clearMemo() { memo.clear(); memoVersion = null; }
