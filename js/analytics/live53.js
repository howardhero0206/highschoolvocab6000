/* ==========================================================================
   Phase 5.3A 即時接線 (只讀)：從網站目前的權威紀錄取得 adapter 輸入，計算統計並與既有分析對帳
   - 只呼叫讀取函式：qstore.allResults／allAttempts／getNotes、store.getSenseLevel、srs.getState、
     analytics engine 的 facts／getDims／scope／getData／getVersion (tests/unit/analytics53-*.test.mjs 以靜態檢查鎖定)。
   - 不寫入 IndexedDB、localStorage、Cache Storage；不觸發快照、排程或任何學習紀錄。
   - 快取只在記憶體：鍵含資料版本號 (任何紀錄變更、匯入、刪除、其他分頁更新都會遞增)、asOf、範圍、來源及演算法版本；
     重新整理或關閉頁面即消失，不跨學生或裝置沿用。
   - Phase 5.3A 尚未接到任何畫面 (介面整合在 Phase 5.3C)；目前供對帳、E2E 及開發者驗證使用。
   ========================================================================== */
import * as E from './engine.js';
import * as qstore from '../quiz/qstore.js';
import * as store from '../store.js';
import * as srs from '../srs/engine.js';
import { retrievability } from '../srs/fsrs.js';
import { isAvailable } from '../srs/model.js';
import { quizAnalysis } from './metrics.js';
import { bySense, dailyStats } from '../quiz/notebook.js';
import { resolveRange } from './range.js';
import { dayIndex } from '../srs/time.js';
import { buildCatalog, adapt, ADAPTER_VERSION } from './adapter53.js';
import { aggregate, attemptScores, STATS_VERSION } from './stats53.js';
import { reconcile, RECONCILE_VERSION } from './reconcile53.js';

export const ALGORITHM_VERSION = `${ADAPTER_VERSION}|${STATS_VERSION}|${RECONCILE_VERSION}`;
const memo = new Map();
const MEMO_MAX = 40;

function inputsFor(asOf, options) {
  const key = `in|${E.getVersion()}|${asOf}|${ALGORITHM_VERSION}|${options.listeningDiagnostic === true}`;
  if (memo.has(key)) return memo.get(key);
  const catalog = buildCatalog(E.getData(), { level: sid => store.getSenseLevel(sid), state: sid => srs.getState(sid), retrievability, isAvailable, now: asOf });
  const attempts = qstore.allAttempts();
  const adapted = adapt({ results: qstore.allResults(), attempts, catalog, asOf, options });
  const v = { catalog, attempts, adapted };
  if (memo.size > MEMO_MAX) memo.clear();
  memo.set(key, v);
  return v;
}

/* 一次分析 (凍結 asOf)。days：7｜30｜90｜'all'；level：1～6｜'all'；source：'all'｜'authored'｜'derived'｜'other' */
export function analyze({ asOf = Date.now(), days = 30, level = 'all', source = 'all', options = {} } = {}) {
  if (!E.isReady() || !qstore.isReady()) return null;
  const key = `agg|${E.getVersion()}|${asOf}|${days}|${level}|${source}|${ALGORITHM_VERSION}|${options.listeningDiagnostic === true}`;
  if (memo.has(key)) return memo.get(key);
  const { catalog, attempts, adapted } = inputsFor(asOf, options);
  const agg = aggregate({ catalog, rows: adapted.rows, asOf, days, level, source });
  const res = { algorithmVersion: ALGORITHM_VERSION, quality: adapted.quality, attempts: adapted.attempts, stats: agg, scores: attemptScores(attempts, agg.window) };
  memo.set(key, res);
  return res;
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
export function clearMemo() { memo.clear(); }
