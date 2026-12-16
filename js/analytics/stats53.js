/* ==========================================================================
   Phase 5.3A 可追溯統計層 (純計算，不讀寫儲存空間，可在 Node 中測試)
   輸入：adapter53.adapt() 的 rows 及 buildCatalog() 的字庫；輸出各層級的 c／w／u／n。
   定義 (Design v2.0 §4，5.3.0 收件報告 §5)：
     - 統計單位 n＝答對 c＋答錯 w＋未答 u；配對題每組一個單位 (與既有測驗分析相同)。
     - 單位正確率＝c÷n；實際作答正確率＝c÷(c＋w)；分母為 0 時為 null (畫面顯示「—」，不顯示 0%)。
     - 詞條、級別、題型一律以 c／w／u／n 加總後再計算，不平均百分比。
     - 期間：days＝7／30／90 為「分析時間往前 days×24 小時」(下界包含)；'all'＝全部；
       calendar＝{ startTs, endTs } 為既有曆日範圍 (js/analytics/range.js，只用於與既有報表對帳)。
     - 「全部有效歷史」(history) 含不在目前字庫的字義；「目前有效教材」(current) 只含目前字庫中選定範圍的字義。
     - 級別：目前字庫的字義用官方級別 ceecLevel；不在字庫的字義用穩定 ID 解析的級別。
     - 來源：authored／derived／other (adapter 依題目快照、題目 ID、結果來源判斷)。
     - 每日：臺灣日期；只列有作答的日子，不補 0。
     - 正式試卷成績只讀 attempt.score (配對每組 0.25)，不重算。
   本層不做弱點診斷、掌握度或推薦 (Phase 5.3B)，也不寫入任何資料。
   ========================================================================== */
import { DAY, dayIndex, dayKeyOfIndex } from '../srs/time.js';
import { TYPES, SOURCE_KEYS } from './adapter53.js';

export const STATS_VERSION = '5.3A-2';
export const DAYS_OPTIONS = Object.freeze([7, 30, 90, 'all']);
export const LEVEL_OPTIONS = Object.freeze([1, 2, 3, 4, 5, 6, 'all']);

export function emptyCount() { return { c: 0, w: 0, u: 0, n: 0, accuracy: null, answeredAccuracy: null }; }
export function addCount(x, outcome) {
  if (outcome === 'correct') x.c++; else if (outcome === 'wrong') x.w++; else if (outcome === 'unanswered') x.u++; else return x;
  x.n++;
  return x;
}
export function finishCount(x) {
  x.n = x.c + x.w + x.u;
  x.accuracy = x.n ? x.c / x.n : null;
  x.answeredAccuracy = x.c + x.w ? x.c / (x.c + x.w) : null;
  return x;
}
export function count(rows) { const x = emptyCount(); for (const r of rows) addCount(x, r.outcome); return finishCount(x); }

/* 期間界線：{ kind, from (含)，to (含) }；from 為 null 表示沒有下界 */
export function windowOf(asOf, days, calendar = null) {
  if (calendar && Number.isFinite(calendar.startTs) && Number.isFinite(calendar.endTs)) return { kind: 'calendar', from: calendar.startTs, to: Math.min(calendar.endTs, asOf) };
  if (days === 'all') return { kind: 'all', from: null, to: asOf };
  if (![7, 30, 90].includes(days)) throw new Error('stats53: days must be 7, 30, 90 or all');
  return { kind: 'rolling', from: asOf - days * DAY, to: asOf };
}
export const inWin = (w, t) => t <= w.to && (w.from == null || t >= w.from);

function tally() { return { ...emptyCount(), q: new Set(), a: new Set(), s: new Set() }; }
function put(x, r) { addCount(x, r.outcome); x.q.add(r.attemptId + '#' + (r.qIndex == null ? r.resultId : r.qIndex)); x.a.add(r.attemptId); x.s.add(r.senseId); }
function out(x) { const { q, a, s, ...c } = x; return { ...finishCount(c), questions: q.size, attempts: a.size, senses: s.size }; }

/*
  catalog：buildCatalog() 結果；rows：adapt().rows
  回傳 { version, asOf, days, level, source, window, history, current, notInCatalog, coverage, bySource, byType, byLevel, byEntry, bySense, byDay, historyByDay, pointsFromRows }
*/
export function aggregate({ catalog = [], rows = [], asOf, days = 30, level = 'all', source = 'all', calendar = null } = {}) {
  if (!Number.isFinite(asOf)) throw new Error('stats53: asOf is required');
  if (!LEVEL_OPTIONS.includes(level)) throw new Error('stats53: invalid level');
  if (source !== 'all' && !SOURCE_KEYS.includes(source)) throw new Error('stats53: invalid source');
  const w = windowOf(asOf, days, calendar);
  const cat = new Map();
  catalog.forEach(s => { if (s && s.senseId && !cat.has(s.senseId)) cat.set(s.senseId, s); });
  const scope = new Map();
  cat.forEach((s, sid) => { if (s.active === true && (level === 'all' || s.ceecLevel === level)) scope.set(sid, s); });

  const history = tally(), current = tally(), notIn = tally();
  const notInBy = { retired: tally(), unknown: tally() };       // D-6：介面合併為「不在目前字庫」，計數保留兩種原因
  const bySource = Object.fromEntries(SOURCE_KEYS.map(k => [k, tally()]));
  const byType = new Map([...TYPES, 'unknown'].map(t => [t, tally()]));
  const byLevel = new Map([1, 2, 3, 4, 5, 6].map(l => [l, tally()]));
  const bySense = new Map(), byEntry = new Map(), byDay = new Map(), histDay = new Map();
  let points = 0;

  for (const r of rows) {
    if (!inWin(w, r.at)) continue;
    if (source !== 'all' && r.source !== source) continue;
    /* 契約：officialMapping＝false 的列 (adapter 只在不在目前字庫時給 false) 一律視為不在目前字庫，以歷史級別歸級 */
    const s = r.officialMapping === false ? null : cat.get(r.senseId);
    const lv = s ? s.ceecLevel : r.level;
    if (level !== 'all' && lv !== level) continue;
    put(history, r);
    if (bySource[r.source]) put(bySource[r.source], r);
    const d = dayIndex(r.at);
    let hd = histDay.get(d); if (!hd) { hd = tally(); histDay.set(d, hd); } put(hd, r);
    if (!s || !scope.has(r.senseId)) { put(notIn, r); put(notInBy[r.mappingStatus === 'retired' ? 'retired' : 'unknown'], r); continue; }
    put(current, r);
    points += r.points || 0;
    put(byType.get(byType.has(r.type) ? r.type : 'unknown'), r);
    if (byLevel.has(s.ceecLevel)) put(byLevel.get(s.ceecLevel), r);
    let ss = bySense.get(r.senseId);
    if (!ss) { ss = { x: tally(), lastAt: -Infinity, lastOutcome: null, lastId: '' }; bySense.set(r.senseId, ss); }
    put(ss.x, r);
    if (r.at > ss.lastAt || (r.at === ss.lastAt && r.resultId > ss.lastId)) { ss.lastAt = r.at; ss.lastOutcome = r.outcome; ss.lastId = r.resultId; }
    let ee = byEntry.get(s.entryId); if (!ee) { ee = tally(); byEntry.set(s.entryId, ee); } put(ee, r);
    let dd = byDay.get(d); if (!dd) { dd = tally(); byDay.set(d, dd); } put(dd, r);
  }

  /* 覆蓋：有有效紀錄的不同字義 ÷ 範圍內目前有效字義 (一次走訪，避免詞條×字義的雙重迴圈) */
  const levelTotals = new Map([1, 2, 3, 4, 5, 6].map(l => [l, 0]));
  const levelCovered = new Map([1, 2, 3, 4, 5, 6].map(l => [l, 0]));
  const entryTotals = new Map(), entryCovered = new Map(), entryFirst = new Map();
  scope.forEach(s => {
    levelTotals.set(s.ceecLevel, (levelTotals.get(s.ceecLevel) || 0) + 1);
    entryTotals.set(s.entryId, (entryTotals.get(s.entryId) || 0) + 1);
    if (!entryFirst.has(s.entryId)) entryFirst.set(s.entryId, s);
  });
  bySense.forEach((v, sid) => {
    const s = scope.get(sid);
    levelCovered.set(s.ceecLevel, (levelCovered.get(s.ceecLevel) || 0) + 1);
    entryCovered.set(s.entryId, (entryCovered.get(s.entryId) || 0) + 1);
  });
  const covered = bySense.size;

  return {
    version: STATS_VERSION, asOf, days, level, source, window: w,
    history: out(history),
    current: out(current),
    notInCatalog: out(notIn),
    notInCatalogBy: { retired: out(notInBy.retired), unknown: out(notInBy.unknown) },
    coverage: { covered, total: scope.size, rate: scope.size ? covered / scope.size : null },
    bySource: Object.fromEntries(SOURCE_KEYS.map(k => [k, out(bySource[k])])),
    byType: [...byType.entries()].map(([type, x]) => ({ type, ...out(x) })),
    byLevel: [...byLevel.entries()].map(([lv, x]) => ({ level: lv, total: levelTotals.get(lv) || 0, covered: levelCovered.get(lv) || 0, ...out(x) })).filter(x => level === 'all' || x.level === level),
    byEntry: [...byEntry.entries()].map(([eid, x]) => { const s = entryFirst.get(eid); return { entryId: eid, word: s ? s.word : null, ceecLevel: s ? s.ceecLevel : null, total: entryTotals.get(eid) || 0, covered: entryCovered.get(eid) || 0, ...out(x) }; })
      .sort((a, b) => (a.entryId < b.entryId ? -1 : 1)),
    bySense: [...bySense.entries()].map(([sid, v]) => { const s = scope.get(sid); return { senseId: sid, entryId: s.entryId, ceecLevel: s.ceecLevel, ...out(v.x), lastAt: v.lastAt, lastOutcome: v.lastOutcome }; })
      .sort((a, b) => (a.senseId < b.senseId ? -1 : 1)),
    byDay: [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([d, x]) => ({ day: dayKeyOfIndex(d), dayIndex: d, ...out(x) })),
    historyByDay: [...histDay.entries()].sort((a, b) => a[0] - b[0]).map(([d, x]) => ({ day: dayKeyOfIndex(d), dayIndex: d, ...out(x) })),
    pointsFromRows: Math.round(points * 100) / 100,
  };
}

/* 正式試卷成績 (只讀 attempt.score；期間以交卷時間判斷) */
export function attemptScores(attempts, w) {
  let n = 0, points = 0, total = 0;
  const list = [];
  (attempts || []).forEach(a => {
    if (!a || a.status !== 'submitted' || !Number.isFinite(a.submittedAt) || !a.score) return;
    if (w && !inWin(w, a.submittedAt)) return;
    n++; points += Number(a.score.points) || 0; total += Number(a.score.total) || 0;
    list.push({ attemptId: a.attemptId, submittedAt: a.submittedAt, points: a.score.points, total: a.score.total, pct: a.score.pct });
  });
  return { attempts: n, points: Math.round(points * 100) / 100, total, pct: total ? Math.round((points / total) * 1000) / 10 : null, list };
}
