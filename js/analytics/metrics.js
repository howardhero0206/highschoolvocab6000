/* ==========================================================================
   學習分析：統計指標（Phase 7）— 純計算，不讀寫儲存空間、不操作畫面，可在 Node 中測試
   全部公式與分母見 docs/ANALYTICS-METRICS.md。原則：
   - 「目前狀態」（熟悉度分布、掌握率、排程）不受時間範圍影響；「期間活動」（時間、事件、測驗）只計算所選範圍。
   - 唯一詞條數、個別字義數、學習事件數、累計複習次數分開計算與標示。
   - 熟悉度只來自學生自評（senseStates.level）；測驗正確率、單字卡自評回想、FSRS 預測保持率三者分開呈現。
   - 單純瀏覽不會產生紀錄，因此不會被算成已學習或已掌握。
   ========================================================================== */
import { dayIndex, DAY } from '../srs/time.js';
import * as F from '../srs/fsrs.js';
import * as M from '../srs/model.js';
import { bySense, notebookItems } from '../quiz/notebook.js';
import { unionByDay, HIGH_FREQ_YEARS } from './facts.js';
import { buckets as rangeBuckets } from './range.js';

export const MIN_SAMPLE = 10;      // 正確率／成功率：樣本少於 10 筆時標示「樣本不足，僅供參考」
export const TREND_MIN = 5;        // 趨勢圖：單一時段少於 5 筆作答時不畫正確率
export const LEVEL_KEYS = [0, 1, 2, 3, 4];
export const pct = (n, d) => (d > 0 ? n / d : null);
const zero5 = () => [0, 0, 0, 0, 0];

/* ------------------------------ 目前狀態：熟悉度 ------------------------------ */
/*
  level(sid)：目前熟悉度（0～4）。scope：facts.scopeOf() 結果。
  詞條在篩選後只看「符合條件的字義」：已學習詞條＝至少一個字義 ≥ 不熟悉；已熟練詞條＝全部字義為已熟練（與總覽相同規則）。
*/
export function stateSummary(dims, level, scope) {
  const dist = zero5();
  const kind = { original: { n: 0, learned: 0, mastered: 0, dist: zero5() }, extended: { n: 0, learned: 0, mastered: 0, dist: zero5() } };
  const ent = new Map();
  let senses = 0;
  dims.list.forEach(d => {
    if (!scope.mask[d.i]) return;
    const lv = level(d.sid) || 0;
    senses++; dist[lv]++;
    const k = kind[d.kind]; k.n++; k.dist[lv]++; if (lv > 0) k.learned++; if (lv === 4) k.mastered++;
    const x = ent.get(d.eid);
    if (!x) ent.set(d.eid, { min: lv, any: lv > 0 });
    else { if (lv < x.min) x.min = lv; if (lv > 0) x.any = true; }
  });
  const entryDist = zero5();
  let learnedEntries = 0, masteredEntries = 0;
  ent.forEach(x => { entryDist[x.min]++; if (x.any) learnedEntries++; if (x.min === 4) masteredEntries++; });
  const learned = senses - dist[0], mastered = dist[4];
  return {
    senses, entries: ent.size, dist, entryDist,
    learnedSenses: learned, masteredSenses: mastered, unlearnedSenses: dist[0],
    learnedEntries, masteredEntries, unlearnedEntries: ent.size - learnedEntries,
    notYet: dist[0] + dist[1] + dist[2],
    masteryRate: pct(mastered, senses),
    originalRate: pct(kind.original.mastered, kind.original.n), extendedRate: pct(kind.extended.mastered, kind.extended.n),
    kind,
  };
}

/* 依分類分組的狀態（年度、大題、詞性、字義類型）。同一詞條可出現在多個年度／大題，各組各算一次；全站唯一詞條數只算一次。 */
export function groupState(dims, level, scope, keyOf, keys) {
  const rows = new Map(keys.map(k => [k, { key: k, eids: new Set(), senses: 0, learned: 0, mastered: 0, notYet: 0, dist: zero5(),
    original: { n: 0, mastered: 0, learned: 0 }, extended: { n: 0, mastered: 0, learned: 0 } }]));
  dims.list.forEach(d => {
    if (!scope.mask[d.i]) return;
    const r = rows.get(keyOf(d));
    if (!r) return;
    const lv = level(d.sid) || 0;
    r.eids.add(d.eid); r.senses++; r.dist[lv]++;
    if (lv > 0) r.learned++;
    if (lv === 4) r.mastered++;
    if (lv <= 2) r.notYet++;
    const k = r[d.kind]; k.n++; if (lv === 4) k.mastered++; if (lv > 0) k.learned++;
  });
  return [...rows.values()].map(r => ({ ...r, entries: r.eids.size, eids: undefined,
    masteryRate: pct(r.mastered, r.senses), originalRate: pct(r.original.mastered, r.original.n), extendedRate: pct(r.extended.mastered, r.extended.n) }));
}

/* 某個分類＋熟悉度的字義（圖表點選後使用） */
export function sensesWhere(dims, level, scope, test) {
  const out = [];
  dims.list.forEach(d => { if (scope.mask[d.i] && test(d, level(d.sid) || 0)) out.push(d.sid); });
  return out;
}

/* ------------------------------ 期間活動 ------------------------------ */
const inR = (r, day) => day >= r.from && day <= r.to;
function quizKeep(scope, types) { const T = types && types.length ? new Set(types) : null; return ev => scope.has(ev.sid) && (!T || T.has(ev.type)); }

/*
  所選範圍內的學習活動（只計算範圍內字義）：
  timeMs：有效學習時間（區段聯集，見 facts.unionByDay）；studyDays：有任何學習或測驗紀錄、或標記熟悉度的日子數
  fc.events：單字卡評價次數（學習事件）、fc.senses：評價過的不同字義數
  srs.events：智慧複習正式評價次數（累計複習次數）、srs.practice：考前加練次數（不改排程）、srs.senses：不同字義數
  quiz.questions：作答的題數（同一題配對的四組算一題）、quiz.results：作答結果筆數（每個受測字義一筆）
  newSenses：第一次學習發生在範圍內的字義數
*/
export function activitySummary(facts, r, scope, { types = [] } = {}) {
  const qk = quizKeep(scope, types);
  const days = new Set();
  const fcS = new Set(), srsS = new Set(), qS = new Set(), qQ = new Set();
  let fcN = 0, srsN = 0, prN = 0, qN = 0, qC = 0, qU = 0, qMs = 0;
  const fcR = { again: 0, hard: 0, good: 0, mastered: 0 };
  facts.fc.forEach(ev => { if (!inR(r, ev.day) || !scope.has(ev.sid)) return; fcN++; fcS.add(ev.sid); days.add(ev.day); if (fcR[ev.rating] !== undefined) fcR[ev.rating]++; });
  facts.srs.forEach(ev => { if (!inR(r, ev.day) || !scope.has(ev.sid)) return; days.add(ev.day); if (ev.practice) prN++; else { srsN++; srsS.add(ev.sid); } });
  const qms = new Map();
  facts.quiz.forEach(ev => {
    if (!inR(r, ev.day) || !qk(ev)) return;
    days.add(ev.day); qN++; qS.add(ev.sid);
    const qid = ev.attemptId + '#' + ev.q; qQ.add(qid);
    if (ev.correct) qC++; else if (ev.outcome === 'unanswered') qU++;
    if (ev.ms) qms.set(qid, (qms.get(qid) || 0) + ev.ms);
  });
  qms.forEach(v => { qMs += v; });
  let marks = 0;
  facts.marks.forEach((set, d) => { if (!inR(r, d)) return; let any = false; set.forEach(sid => { if (scope.has(sid)) { any = true; marks++; } }); if (any) days.add(d); });
  let newSenses = 0;
  facts.first.forEach((v, sid) => { if (v.at != null && scope.has(sid) && inR(r, dayIndex(v.at))) newSenses++; });
  const t = unionByDay(facts.intervals, { keep: iv => scope.has(iv.sid), from: r.startTs, to: r.endTs + 1 });
  return {
    timeMs: t.total, timeBySrc: t.bySrc, timeByDay: t.byDay, studyDays: days.size, activeDays: days,
    fc: { events: fcN, senses: fcS.size, ratings: fcR, recall: pct(fcR.good + fcR.mastered, fcN) },
    srs: { events: srsN, practice: prN, senses: srsS.size },
    quiz: { results: qN, questions: qQ.size, correct: qC, unanswered: qU, wrong: qN - qC - qU, accuracy: pct(qC, qN), senses: qS.size, avgMs: qQ.size ? qMs / qQ.size : null },
    events: fcN + srsN + prN + qN, marks, newSenses,
  };
}

/* 錯題改善率（目前狀態）：曾在測驗答錯（含未作答）的字義中，最近一次重測已答對或已在錯題本標記改善的比例 */
export function errorImprovement(facts, scope, notes, { types = [] } = {}) {
  const qk = quizKeep(scope, types);
  const rs = facts.quiz.filter(qk).map(ev => ({ senseId: ev.sid, entryId: null, outcome: ev.outcome, at: ev.at, type: ev.type, autoReason: ev.autoReason, quizMode: ev.quizMode }));
  const items = notebookItems(bySense(rs), notes || {});
  const c = { total: items.length, active: 0, retested: 0, improved: 0 };
  items.forEach(x => { c[x.status]++; });
  c.rate = pct(c.retested + c.improved, c.total);
  c.items = items;
  return c;
}

/* ------------------------------ 熟悉度快照 ------------------------------ */
/* 快照的熟悉度字串（依 order 排列）→ 篩選範圍內的分布；order 與目前字庫不同的字義略過 */
export function snapshotDist(snap, dims, scope, mapCache) {
  if (!snap || typeof snap.levels !== 'string') return null;
  let map = mapCache && mapCache.get(snap.order);
  if (!map) {
    if (!Array.isArray(snap.ids)) return null;
    map = snap.ids.map(sid => { const d = dims.byId.get(sid); return d ? d.i : -1; });
    if (mapCache) mapCache.set(snap.order, map);
  }
  const dist = zero5();
  const L = snap.levels;
  for (let k = 0; k < map.length && k < L.length; k++) {
    const di = map[k];
    if (di < 0 || !scope.mask[di]) continue;
    const lv = L.charCodeAt(k) - 48;
    if (lv >= 0 && lv <= 4) dist[lv]++;
  }
  return dist;
}

/* ------------------------------ 趨勢 ------------------------------ */
/*
  gran：'day'｜'week'｜'month'。snapAt(day)：回傳當天（或之前最近一天）的快照分布；沒有可靠資料時回傳 null。
  每個時段：newSenses、fc、srs、practice、quizQ、quizN、quizC、accuracy（作答少於 TREND_MIN 筆時為 null）、timeMs、
           up／down（單字卡與智慧複習評價造成的熟悉度升降，來自作答紀錄）、wrongNew（第一次答錯的字義）、improved（答錯後重測答對的字義）、levels（時段最後一天的熟悉度分布）
*/
export function trend(facts, r, gran, scope, { types = [], snapAt = null } = {}) {
  const bs = rangeBuckets(r, gran);
  const idx = new Map();
  const rows = bs.map((b, k) => { for (let d = b.from; d <= b.to; d++) idx.set(d, k); return { ...b, newSenses: 0, fc: 0, srs: 0, practice: 0, quizQ: 0, quizN: 0, quizC: 0, accuracy: null, timeMs: 0, up: 0, down: 0, wrongNew: 0, improved: 0, levels: null, _q: new Set(), _w: new Set(), _i: new Set() }; });
  const at = day => { const k = idx.get(day); return k == null ? null : rows[k]; };
  const lvMove = (x, ev) => { if (Number.isInteger(ev.lb) && Number.isInteger(ev.la)) { if (ev.la > ev.lb) x.up++; else if (ev.la < ev.lb) x.down++; } };
  facts.fc.forEach(ev => { const x = at(ev.day); if (x && scope.has(ev.sid)) { x.fc++; lvMove(x, ev); } });
  facts.srs.forEach(ev => { const x = at(ev.day); if (x && scope.has(ev.sid)) { if (ev.practice) x.practice++; else x.srs++; lvMove(x, ev); } });
  const qk = quizKeep(scope, types);
  /* 錯題：每個字義第一次答錯的時間；答錯後再次答對（重測改善）的時間 */
  const wrongSeen = new Set();
  const pendingWrong = new Set();
  facts.quiz.forEach(ev => {
    if (!qk(ev)) return;
    const x = at(ev.day);
    if (!ev.correct) {
      if (!wrongSeen.has(ev.sid)) { wrongSeen.add(ev.sid); if (x) x._w.add(ev.sid); }
      pendingWrong.add(ev.sid);
    } else if (pendingWrong.has(ev.sid)) { pendingWrong.delete(ev.sid); if (x) x._i.add(ev.sid); }
    if (!x) return;
    x.quizN++; if (ev.correct) x.quizC++; x._q.add(ev.attemptId + '#' + ev.q);
  });
  facts.first.forEach((v, sid) => { if (v.at == null || !scope.has(sid)) return; const x = at(dayIndex(v.at)); if (x) x.newSenses++; });
  const t = unionByDay(facts.intervals, { keep: iv => scope.has(iv.sid), from: r.startTs, to: r.endTs + 1 });
  t.byDay.forEach((ms, d) => { const x = at(d); if (x) x.timeMs += ms; });
  rows.forEach(x => {
    x.quizQ = x._q.size; x.wrongNew = x._w.size; x.improved = x._i.size;
    x.accuracy = x.quizN >= TREND_MIN ? x.quizC / x.quizN : null;
    x.levels = snapAt ? snapAt(x.to) : null;
    delete x._q; delete x._w; delete x._i;
  });
  return rows;
}

/* ------------------------------ 熱力圖與單日紀錄 ------------------------------ */
export const HEAT_METRICS = Object.freeze([
  { key: 'time', label: '有效學習時間', unit: '分鐘' },
  { key: 'events', label: '完成學習事件數', unit: '次' },
  { key: 'new', label: '新學字義數', unit: '個' },
  { key: 'srs', label: '智慧複習次數', unit: '次' },
  { key: 'quiz', label: '測驗題數', unit: '題' },
]);
export const HEAT_SPANS = Object.freeze([{ key: 30, label: '最近 30 天' }, { key: 90, label: '最近 90 天' }, { key: 182, label: '最近半年' }, { key: 365, label: '最近一年' }]);
/* 每日數值（熱力圖）：Map<day, value>；value 的單位見 HEAT_METRICS */
export function dailyValues(facts, from, to, metric, scope, { types = [] } = {}) {
  const v = new Map();
  const add = (d, n) => { if (d >= from && d <= to) v.set(d, (v.get(d) || 0) + n); };
  if (metric === 'time') {
    const t = unionByDay(facts.intervals, { keep: iv => scope.has(iv.sid) });
    t.byDay.forEach((ms, d) => add(d, ms / 60000));
  } else if (metric === 'events') {
    const qk = quizKeep(scope, types);
    facts.fc.forEach(ev => { if (scope.has(ev.sid)) add(ev.day, 1); });
    facts.srs.forEach(ev => { if (scope.has(ev.sid)) add(ev.day, 1); });
    facts.quiz.forEach(ev => { if (qk(ev)) add(ev.day, 1); });
  } else if (metric === 'new') {
    facts.first.forEach((x, sid) => { if (x.at != null && scope.has(sid)) add(dayIndex(x.at), 1); });
  } else if (metric === 'srs') {
    facts.srs.forEach(ev => { if (!ev.practice && scope.has(ev.sid)) add(ev.day, 1); });
  } else if (metric === 'quiz') {
    const qk = quizKeep(scope, types);
    const seen = new Set();
    facts.quiz.forEach(ev => { if (!qk(ev)) return; const k = ev.attemptId + '#' + ev.q; if (seen.has(k)) return; seen.add(k); add(ev.day, 1); });
  }
  return v;
}
/* 0～4 級（0＝沒有紀錄）：以範圍內的最大值分四等分 */
export function heatLevel(value, max) {
  if (!value || value <= 0 || !max) return 0;
  const r = value / max;
  return r > 0.75 ? 4 : r > 0.5 ? 3 : r > 0.25 ? 2 : 1;
}
export function dayDetail(facts, day, scope) {
  const out = { day, timeMs: 0, fc: { events: 0, senses: new Set(), ratings: { again: 0, hard: 0, good: 0, mastered: 0 } },
    srs: { events: 0, practice: 0, ratings: { again: 0, hard: 0, good: 0, easy: 0 }, senses: new Set() },
    quiz: { results: 0, questions: new Set(), correct: 0, wrongSids: new Set() }, newSids: [], marks: 0 };
  facts.fc.forEach(ev => { if (ev.day !== day || !scope.has(ev.sid)) return; out.fc.events++; out.fc.senses.add(ev.sid); if (out.fc.ratings[ev.rating] !== undefined) out.fc.ratings[ev.rating]++; });
  facts.srs.forEach(ev => { if (ev.day !== day || !scope.has(ev.sid)) return; if (ev.practice) out.srs.practice++; else { out.srs.events++; out.srs.senses.add(ev.sid); if (out.srs.ratings[ev.rating] !== undefined) out.srs.ratings[ev.rating]++; } });
  facts.quiz.forEach(ev => { if (ev.day !== day || !scope.has(ev.sid)) return; out.quiz.results++; out.quiz.questions.add(ev.attemptId + '#' + ev.q); if (ev.correct) out.quiz.correct++; else out.quiz.wrongSids.add(ev.sid); });
  facts.first.forEach((x, sid) => { if (x.at != null && scope.has(sid) && dayIndex(x.at) === day) out.newSids.push(sid); });
  const mk = facts.marks.get(day); if (mk) mk.forEach(sid => { if (scope.has(sid)) out.marks++; });
  const t = unionByDay(facts.intervals, { keep: iv => scope.has(iv.sid) });
  out.timeMs = t.byDay.get(day) || 0;
  return out;
}

/* ------------------------------ 測驗表現 ------------------------------ */
function accRow() { return { n: 0, correct: 0, wrong: 0, unanswered: 0, accuracy: null }; }
function addAcc(row, ev) { row.n++; if (ev.correct) row.correct++; else if (ev.outcome === 'unanswered') row.unanswered++; else row.wrong++; }
function finAcc(row) { row.accuracy = pct(row.correct, row.n); row.enough = row.n >= MIN_SAMPLE; return row; }
/*
  所選範圍內的測驗表現。正確率＝答對筆數 ÷ 作答結果筆數（未作答計入分母，與 Phase 5 計分相同；配對題每組一筆）。
  attempts：測驗紀錄（分數趨勢用）；notes：錯題本附註（錯誤原因、已改善）
*/
export function quizAnalysis(facts, dims, r, scope, { types = [], notes = {}, attempts = [] } = {}) {
  const qk = quizKeep(scope, types);
  const list = facts.quiz.filter(ev => inR(r, ev.day) && qk(ev));
  const all = accRow();
  const by = { type: new Map(), year: new Map(), part: new Map(), pos: new Map(), kind: new Map() };
  const get = (m, k) => { let x = m.get(k); if (!x) { x = accRow(); m.set(k, x); } return x; };
  const qms = new Map();
  const perSense = new Map();
  const reasons = new Map();
  list.forEach(ev => {
    addAcc(all, ev);
    const d = dims.byId.get(ev.sid);
    addAcc(get(by.type, ev.type || 'other'), ev);
    if (d) { addAcc(get(by.year, d.year), ev); addAcc(get(by.part, d.part), ev); addAcc(get(by.pos, d.pos), ev); addAcc(get(by.kind, d.kind), ev); }
    const qid = ev.attemptId + '#' + ev.q;
    if (ev.ms) qms.set(qid, (qms.get(qid) || 0) + ev.ms); else if (!qms.has(qid)) qms.set(qid, 0);
    let s = perSense.get(ev.sid); if (!s) { s = { sid: ev.sid, n: 0, wrong: 0, lastWrongAt: 0, types: new Set() }; perSense.set(ev.sid, s); }
    s.n++; if (!ev.correct) { s.wrong++; s.lastWrongAt = Math.max(s.lastWrongAt, ev.at); s.types.add(ev.type); }
    if (!ev.correct && ev.autoReason) { let x = reasons.get(ev.autoReason); if (!x) { x = { auto: new Set(), student: new Set() }; reasons.set(ev.autoReason, x); } x.auto.add(ev.sid); }
  });
  finAcc(all);
  [by.type, by.year, by.part, by.pos, by.kind].forEach(m => m.forEach(finAcc));
  /* 學生自己在錯題本選的錯誤原因（只計算範圍內答錯過的字義） */
  perSense.forEach(s => {
    if (!s.wrong) return;
    const n = notes[s.sid];
    (n && Array.isArray(n.reasons) ? n.reasons : []).forEach(k => { let x = reasons.get(k); if (!x) { x = { auto: new Set(), student: new Set() }; reasons.set(k, x); } x.student.add(s.sid); });
  });
  const timed = [...qms.values()].filter(v => v > 0);
  const topWrong = [...perSense.values()].filter(s => s.wrong > 0).sort((a, b) => (b.wrong - a.wrong) || (b.lastWrongAt - a.lastWrongAt) || (a.sid < b.sid ? -1 : 1)).slice(0, 20)
    .map(s => ({ ...s, types: [...s.types] }));
  /* 最近測驗分數趨勢：範圍內交卷的測驗，依篩選後的作答結果重新計算正確率 */
  const byAtt = new Map();
  list.forEach(ev => { let x = byAtt.get(ev.attemptId); if (!x) { x = accRow(); byAtt.set(ev.attemptId, x); } addAcc(x, ev); });
  const att = new Map((attempts || []).map(a => [a.attemptId, a]));
  const scores = [...byAtt.entries()].map(([id, x]) => {
    const a = att.get(id);
    return { attemptId: id, at: a && a.submittedAt ? a.submittedAt : null, style: a ? a.style : null, label: a ? a.label || '' : '', n: x.n, correct: x.correct, accuracy: pct(x.correct, x.n), pct: a && a.score ? a.score.pct : null };
  }).filter(x => x.at).sort((a, b) => a.at - b.at).slice(-20);
  return {
    all, by, questions: qms.size, avgMs: timed.length ? timed.reduce((s, v) => s + v, 0) / timed.length : null, timedQuestions: timed.length,
    unansweredRate: pct(all.unanswered, all.n), wrongRate: pct(all.wrong, all.n),
    topWrong, reasons, scores,
    retest: errorImprovement(facts, scope, notes, { types }),
    retestInRange: finAcc(list.filter(ev => ev.quizMode === 'retest').reduce((row, ev) => { addAcc(row, ev); return row; }, accRow())),
  };
}

/* ------------------------------ 智慧複習（FSRS） ------------------------------ */
export const IVL_BUCKETS = Object.freeze([[0, 1, '1 天內'], [1, 3, '1～3 天'], [3, 7, '3～7 天'], [7, 14, '1～2 週'], [14, 30, '2 週～1 個月'], [30, 90, '1～3 個月'], [90, 180, '3～6 個月'], [180, Infinity, '6 個月以上']]);
export const R_BUCKETS = Object.freeze([[0, 0.7, '70% 以下'], [0.7, 0.8, '70～80%'], [0.8, 0.9, '80～90%'], [0.9, 0.95, '90～95%'], [0.95, 1.01, '95% 以上']]);
function bucketIdx(B, v) { for (let i = 0; i < B.length; i++) if (v >= B[i][0] && v < B[i][1]) return i; return B.length - 1; }
/*
  states：該範圍內字義的排程狀態（reviewStates）；logs：reviewLogs 原始紀錄（反覆遺忘判定用）
  - 到期／逾期與未來排程：依目前排程（臺灣日期）；未來數字是「目前已排定」的數量，之後每次評價都會改變。
  - 預估記憶保持率：FSRS（ts-fsrs）依記憶穩定度與經過時間推算「此刻仍記得」的機率，只計算已進入長期複習的字義；
    是演算法的預測，不是保證，也不是測驗正確率。
*/
export function srsAnalysis(states, facts, r, scope, now, { logs = [] } = {}) {
  const today = dayIndex(now);
  const st = states.filter(s => s && s.mem && scope.has(s.senseId));
  const status = { learning: 0, review: 0, relearning: 0 };
  let dueToday = 0, overdue = 0, availNow = 0;
  const next = new Array(31).fill(0);
  const ivl = IVL_BUCKETS.map(b => ({ label: b[2], n: 0 }));
  const stab = IVL_BUCKETS.map(b => ({ label: b[2], n: 0 }));
  const ret = R_BUCKETS.map(b => ({ label: b[2], n: 0 }));
  let rSum = 0, rN = 0;
  st.forEach(s => {
    status[s.status] = (status[s.status] || 0) + 1;
    const b = M.dueBucket(s, now);
    if (b === 'overdue') overdue++; else if (b === 'today') dueToday++;
    if (M.isAvailable(s, now)) availNow++;
    const di = dayIndex(s.due) - today;
    if (di >= 1 && di <= 30) next[di]++;
    stab[bucketIdx(IVL_BUCKETS, s.mem.s || 0)].n++;
    if (s.status === 'review') {
      ivl[bucketIdx(IVL_BUCKETS, s.intervalDays || 0)].n++;
      const R = F.retrievability(s.mem, now);
      if (R != null) { rSum += R; rN++; ret[bucketIdx(R_BUCKETS, R)].n++; }
    }
  });
  const sumNext = k => next.slice(1, k + 1).reduce((a, b) => a + b, 0);
  const ratings = { again: 0, hard: 0, good: 0, easy: 0 };
  const practice = { again: 0, hard: 0, good: 0, easy: 0 };
  let n = 0;
  facts.srs.forEach(ev => {
    if (!inR(r, ev.day) || !scope.has(ev.sid)) return;
    if (ev.practice) { if (practice[ev.rating] !== undefined) practice[ev.rating]++; return; }
    if (ratings[ev.rating] !== undefined) { ratings[ev.rating]++; n++; }
  });
  const fs = M.forgetStats(logs, now);
  const leeches = [];
  fs.forEach((v, sid) => { if (M.isLeech(v) && scope.has(sid)) leeches.push({ sid, total: v.total, recent: v.recent }); });
  leeches.sort((a, b) => (b.total - a.total) || (b.recent - a.recent) || (a.sid < b.sid ? -1 : 1));
  return {
    scheduled: st.length, status, dueToday, overdue, availNow,
    next: { d7: sumNext(7), d14: sumNext(14), d30: sumNext(30), byDay: next.slice(1).map((v, k) => ({ day: today + k + 1, n: v })) },
    ratings, practice, n, recall: pct(ratings.hard + ratings.good + ratings.easy, n), recallEnough: n >= MIN_SAMPLE,
    leeches, ivl, stab, ret, meanR: rN ? rSum / rN : null, rN,
  };
}

/* ------------------------------ 多義字與熟字僻義 ------------------------------ */
/*
  rare：{ pending:Set<sid>, approved:Set<sid> }（熟字僻義題庫中待審與已通過教師審查的字義）。
  熟字僻義只採用「已通過教師審查」的字義；延伸字義不等於熟字僻義。
*/
export function polysemy(dims, level, facts, scope, { rare = null, types = [] } = {}) {
  const ents = new Map();
  dims.list.forEach(d => {
    if (!scope.mask[d.i]) return;
    let x = ents.get(d.eid); if (!x) { x = { eid: d.eid, sids: [], lv: [], kinds: [], multi: d.multi, multiPos: d.multiPos, years: d.years }; ents.set(d.eid, x); }
    x.sids.push(d.sid); x.lv.push(level(d.sid) || 0); x.kinds.push(d.kind);
  });
  const mixed = [], kindGap = [], repeatedWeak = [];
  const grp = () => ({ entries: 0, senses: 0, mastered: 0, learned: 0, weak: 0 });
  const g = { multi: grp(), multiPos: grp(), single: grp(), all: grp() };
  ents.forEach(x => {
    if (x.sids.length < 2) return;
    const hi = x.lv.some(v => v >= 3), weakIdx = x.lv.map((v, k) => (v === 1 || v === 2 ? k : -1)).filter(k => k >= 0);
    if (hi && weakIdx.length) mixed.push({ eid: x.eid, strong: x.sids.filter((s, k) => x.lv[k] >= 3), weak: weakIdx.map(k => x.sids[k]) });
    const oM = x.sids.some((s, k) => x.kinds[k] === 'original' && x.lv[k] === 4);
    const eW = x.sids.filter((s, k) => x.kinds[k] === 'extended' && x.lv[k] <= 2);
    if (oM && eW.length) kindGap.push({ eid: x.eid, weak: eW });
    if (x.years >= HIGH_FREQ_YEARS && x.lv.some(v => v <= 2)) repeatedWeak.push({ eid: x.eid, weak: x.sids.filter((s, k) => x.lv[k] <= 2), unlearned: x.lv.filter(v => v === 0).length });
    const add = gg => { gg.entries++; x.lv.forEach(v => { gg.senses++; if (v === 4) gg.mastered++; if (v > 0) gg.learned++; if (v === 1 || v === 2) gg.weak++; }); };
    add(g.all);
    if (x.multi) add(g.multi);
    if (x.multiPos) add(g.multiPos); else add(g.single);
  });
  Object.values(g).forEach(x => { x.masteryRate = pct(x.mastered, x.senses); x.learnedMastery = pct(x.mastered, x.learned); });
  /* 多義字相關的測驗錯誤：多義字辨識、熟字僻義題答錯，或答錯時選了同一個字的其他字義 */
  const T = types && types.length ? new Set(types) : null;
  const polyWrong = new Map();
  facts.quiz.forEach(ev => {
    if (ev.correct || !scope.has(ev.sid) || (T && !T.has(ev.type))) return;
    if (ev.type === 'polysemy' || ev.type === 'rare-sense' || ev.autoReason === 'polysemy') {
      let x = polyWrong.get(ev.sid); if (!x) { x = { sid: ev.sid, n: 0, lastAt: 0, types: new Set() }; polyWrong.set(ev.sid, x); }
      x.n++; x.lastAt = Math.max(x.lastAt, ev.at); x.types.add(ev.type);
    }
  });
  const polyWrongList = [...polyWrong.values()].sort((a, b) => (b.n - a.n) || (b.lastAt - a.lastAt)).map(x => ({ ...x, types: [...x.types] }));
  /* 原題字義與延伸字義：掌握率（已熟練 ÷ 字義數）與已學習字義中的熟練比例 */
  const kind = { original: grp(), extended: grp() };
  dims.list.forEach(d => { if (!scope.mask[d.i]) return; const v = level(d.sid) || 0; const k = kind[d.kind]; k.senses++; if (v === 4) k.mastered++; if (v > 0) k.learned++; if (v === 1 || v === 2) k.weak++; });
  Object.values(kind).forEach(x => { x.masteryRate = pct(x.mastered, x.senses); x.learnedMastery = pct(x.mastered, x.learned); });
  let rareOut = null;
  if (rare) {
    const ap = [...rare.approved].filter(sid => scope.has(sid));
    const pend = [...rare.pending].filter(sid => scope.has(sid) && !rare.approved.has(sid));
    const r = grp();
    ap.forEach(sid => { const v = level(sid) || 0; r.senses++; if (v === 4) r.mastered++; if (v > 0) r.learned++; if (v === 1 || v === 2) r.weak++; });
    r.masteryRate = pct(r.mastered, r.senses);
    rareOut = { approved: ap, pending: pend.length, stats: r };
  }
  /* 專屬多義字練習清單：部分字義已熟悉但其他字義仍弱的字義＋多義字測驗答錯的字義（去重，依詞條排列） */
  const practice = [];
  const seen = new Set();
  const push = sid => { if (!seen.has(sid)) { seen.add(sid); practice.push(sid); } };
  polyWrongList.forEach(x => push(x.sid));
  mixed.forEach(x => x.weak.forEach(push));
  kindGap.forEach(x => x.weak.forEach(push));
  return { groups: g, mixed, kindGap, repeatedWeak, polyWrong: polyWrongList, kind, rare: rareOut, practice };
}
