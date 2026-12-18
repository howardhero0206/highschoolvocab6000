/* ==========================================================================
   學習計畫引擎(Phase 6)：把計畫資料(pstore)、學習紀錄(store／srs／qstore)與計算(calc)接在一起
   - 任何頁面的學習活動(字庫標記、單字卡、智慧複習、自我測驗)都會即時反映在計畫進度：
     引擎監聽各模組的變更通知，重新推算進度並更新「今天」的任務快照。
   - 過去的日子：網站開啟時把「尚未結算」的快照依紀錄補齊完成量後標記為已結算；目標不會被改寫。
   - 引擎不會寫入熟悉度、作答紀錄、測驗結果或 FSRS 排程。
   ========================================================================== */
import * as store from '../store.js';
import * as srs from '../srs/engine.js';
import * as M from '../srs/model.js';
import * as qstore from '../quiz/qstore.js';
import { retrievability } from '../srs/fsrs.js';
import { diagnoseTargets } from './priority55.js';
import { bySense, activeErrorSet, notebookItems, weakLists as quizWeakLists } from '../quiz/notebook.js';
import { dayIndex, dayKey, MINUTE } from '../srs/time.js';
import * as P from './pstore.js';
import { buildActivity } from './activity.js';
import { confirmedErrors, computeStatus, estimateTimes, dayDone, scheduledLoad, finalCandidates } from './calc.js';
import { planSpan, dayType, idxToKey, keyToIdx, FOCUS_KEYS, MULTI_SENSE_MIN } from './model.js';
import { weakLists } from './insights.js';

let data = null;
let ready = false;
let version = 0;
let act = null, actVersion = -1;
let derived = null, derivedVersion = -1;
let lastToday = null;
let timer = null, dayTimer = null;
const statusCache = new Map();
const schedCache = new Map();
const listeners = new Set();

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify(evt) { listeners.forEach(fn => { try { fn(evt); } catch (e) { console.error(e); } }); }
export function isReady() { return ready; }
export function getData() { return data; }

/* ------------------------------ 紀錄索引(有變更才重建) ------------------------------ */
function bump() { version++; statusCache.clear(); }
export function activity() {
  if (act && actVersion === version) return act;
  act = buildActivity({ logs: srs.getLogs(), results: qstore.allResults(), senseRecs: store.allSenseRecs() });
  actVersion = version;
  return act;
}
/* 衍生集合：反覆遺忘、錯題本待加強、容易混淆多義字、錯題統計 */
function derivedSets(now) {
  if (derived && derivedVersion === version && dayIndex(derived.now) === dayIndex(now)) return derived;
  const logs = srs.getLogs();
  const fs = M.forgetStats(logs, now);
  const leech = new Set();
  fs.forEach((v, sid) => { if (M.isLeech(v)) leech.add(sid); });
  const stats = bySense(qstore.allResults());
  const notes = qstore.getNotes();
  const activeErrors = activeErrorSet(stats, notes);
  const improved = new Set(notebookItems(stats, notes).filter(x => x.status === 'improved').map(x => x.senseId));
  let confusion = new Set();
  try {
    const all = []; data.entries.forEach(e => (e.senses || []).forEach(s => all.push({ s, e })));
    const wl = quizWeakLists(stats, notes, { now, level: store.getSenseLevel, leech: sid => leech.has(sid), allSenses: all });
    const pl = wl.find(l => l.key === 'polysemy');
    confusion = new Set(pl ? pl.senseIds : []);
  } catch (e) { /* 沒有測驗紀錄時為空 */ }
  derived = { now, leech, activeErrors, improved, confusion, stats };
  derivedVersion = version;
  return derived;
}
export function ctxFor(now = Date.now(), plan = null) {
  const a = activity();
  const dv = derivedSets(now);
  return {
    data, act: a, now,
    getState: sid => srs.getState(sid),
    level: sid => store.getSenseLevel(sid),
    fav: (sid, eid) => store.isSenseFav(sid) || store.isEntryFav(eid),
    leech: dv.leech, activeErrors: dv.activeErrors, confusion: dv.confusion, improved: dv.improved,
    times: estimateTimes(a, plan ? plan.via : 'fc-en-zh'),
  };
}
export function leechSet(now = Date.now()) { return derivedSets(now).leech; }
export function activeErrors(now = Date.now()) { return derivedSets(now).activeErrors; }

/* 上一個學習日的新字義目標(避免每日量突然暴增) */
function prevTargetOf(plan, todayKey) {
  const list = P.daysFor(plan.id).filter(r => r.day < todayKey && (r.type === 'study' || r.type === 'final'));
  const last = list[list.length - 1];
  if (!last) return null;
  const t = last.tasks.find(x => x.key === 'new');
  return t ? t.target : null;
}

/* ------------------------------ 狀態 ------------------------------ */
export function statusOf(plan, now = Date.now()) {
  const today = dayIndex(now);
  const key = `${plan.id}:${plan.rev}:${plan.updatedAt}:${today}`;
  const c = statusCache.get(key);
  if (c && now >= c.now && now - c.now < 60000 && now < c.nextReviewAt) return c;
  const ctx = ctxFor(now, plan);
  ctx.prevTarget = prevTargetOf(plan, idxToKey(today));
  const span = planSpan(plan);
  const sk = `${plan.id}:${plan.rev}:${version}:${today}`;
  if (!schedCache.has(sk)) {
    if (schedCache.size > 20) schedCache.clear();
    const ids = plan.senseIds.filter(sid => data.senseById.has(sid));
    schedCache.set(sk, scheduledLoad(ids, ctx.getState, now, Math.max(today, Math.min(span.e, today + 730))));
  }
  ctx.schedCache = schedCache.get(sk);
  const st = computeStatus(plan, ctx);
  st.ctx = ctx;
  statusCache.set(key, st);
  return st;
}
export function activePlans() { return P.allPlans().filter(p => p.status === 'active'); }

/* ------------------------------ 每日快照 ------------------------------ */
function snapshotOf(plan, st, finalized = false) {
  const now = Date.now();
  const k = idxToKey(st.today);
  const pr = st.counts;
  return {
    key: `${P.DAY_PREFIX}${plan.id}:${k}`, planId: plan.id, day: k, v: 1, type: st.type, planStatus: plan.status,
    tasks: st.tasks.map(t => ({ key: t.key, target: t.target, done: t.done })),
    minutesPlanned: Math.round(st.totals.plannedMin * 10) / 10, activeMs: st.done.ms,
    quiz: { answered: st.done.quizAll, correct: st.done.quizAllCorrect },
    progress: { total: pr.total, roundDone: pr.roundDone, remaining: pr.remaining, touched: pr.touched, familiar: pr.familiar, mastered: pr.mastered, levels: pr.levels },
    review: { avail: st.review.availNow, overdue: st.review.overdue },
    errors: { active: st.sc.ids.filter(sid => st.ctx.activeErrors.has(sid)).length },
    pace: { required: st.pace.required, cap: st.pace.cap, newTarget: st.pace.newTarget, notes: st.pace.notes.map(n => n.key) },
    projectedFinish: st.projection.projectedFinish != null ? idxToKey(st.projection.projectedFinish) : null,
    onTrack: st.projection.onTrack,
    createdAt: now, updatedAt: now, finalized,
  };
}
/* 只為「進行中或暫停中、且今天在計畫期間內」的計畫寫入今天的快照 */
export async function updateToday(now = Date.now()) {
  if (!ready) return;
  const today = dayIndex(now);
  const list = [];
  P.allPlans().forEach(p => {
    if (p.status !== 'active' && p.status !== 'paused') return;
    const span = planSpan(p);
    if (today < span.s || today > span.e) return;
    try { list.push(snapshotOf(p, statusOf(p, now))); } catch (e) { console.error('[planner] snapshot', e); }
  });
  if (list.length) await P.upsertDays(list, idxToKey(today));
}
/*
  結算過去的快照：依紀錄重新推算完成量(只會增加，不會減少；目標不變)，並標記為已結算。
  紀錄本身有時間戳記，因此即使當天在關閉網頁前沒有更新快照，也能補上正確的完成量。
*/
export async function finalizePast(now = Date.now()) {
  const todayKey = dayKey(now);
  const pending = P.allDays().filter(r => !r.finalized && r.day < todayKey);
  if (!pending.length) return 0;
  const out = [];
  pending.forEach(r => {
    const plan = P.getPlan(r.planId);
    if (!plan) return;
    const st = statusOf(plan, now);
    const d = keyToIdx(r.day);
    const finalSet = r.type === 'final' ? new Set(finalCandidates(plan, st.sc, st.ctx).map(c => c.sid)) : null;
    const dd = dayDone(plan, st.sc, d, finalSet);
    const doneOf = { review: dd.review.size, new: dd.new.size, errors: dd.errors.size, quiz: dd.quiz, final: dd.final.size, original: dd.original.size, polysemy: dd.polysemy.size, fav: dd.fav.size };
    out.push({ ...r, tasks: r.tasks.map(t => ({ ...t, done: Math.max(t.done, doneOf[t.key] || 0) })), activeMs: Math.max(r.activeMs, dd.ms),
      quiz: dd.quizAll >= r.quiz.answered ? { answered: dd.quizAll, correct: dd.quizAllCorrect } : r.quiz, finalized: true, updatedAt: Date.now() });
  });
  if (out.length) await P.upsertDays(out, todayKey);
  return out.length;
}

/* ------------------------------ 任務的學習清單(開始任務時才計算) ------------------------------ */
function priorityNew(plan, st, ctx) {
  const sc = st.sc;
  const pr = plan.priority || {};
  return sid => {
    const info = sc.info(sid);
    if (!info) return -1e9;
    const lv = ctx.level(sid);
    let p = 0;
    if (plan.basis === 'plan') {
      p += (4 - lv) * 2;
      if (ctx.leech.has(sid)) p += 3;
      if (ctx.activeErrors.has(sid)) p += 2;
      const r = sc.act.sense.get(sid);
      p += r && r.lastAct ? Math.min(3, (Date.now() - r.lastAct) / (30 * 86400000)) : 1;
    } else {
      if (pr.original && info.s.kind === 'original') p += 4;
      if (pr.highFreq && info.high) p += 2;
      if (pr.weak && (lv === 1 || lv === 2 || ctx.leech.has(sid))) p += 3;
    }
    return p;
  };
}
function questionKey(info) { const q = (info.e._ && info.e._.orderQ) || [9999, 9, 999, 0]; return q[0] * 1e9 + q[1] * 1e7 + q[2] * 1e3 + Math.min(999, q[3] / 100); }
function sortBy(ids, score, sc) {
  return ids.map(sid => ({ sid, p: score(sid), info: sc.info(sid) })).filter(x => x.info)
    .sort((a, b) => (b.p - a.p) || (questionKey(a.info) - questionKey(b.info)) || ((a.info.s.slot || 0) - (b.info.s.slot || 0)) || (a.sid < b.sid ? -1 : 1))
    .map(x => x.sid);
}
const practicedToday = (sc, sid, d) => { const x = sc.act.days.get(d); return !!(x && (x.fc.some(v => v.sid === sid) || x.srs.some(v => v.sid === sid))); };
const answeredToday = (sc, sid, d) => { const x = sc.act.days.get(d); return !!(x && x.quiz.some(v => v.sid === sid && v.outcome !== 'unanswered')); };

function eligibleErrors(st) {
  const { sc, ctx, today } = st;
  return sc.ids.filter(sid => ctx.activeErrors.has(sid) && !answeredToday(sc, sid, today));
}

/*
  錯題優先 (Phase 5.5)：只診斷計畫內待重測的錯題字義 (priority55.diagnoseTargets，與全站 5.3B 診斷同規則、同 asOf，
  每個字義的結果逐欄相同)，不必每次重算全站 10 萬筆紀錄。同一份紀錄版本、asOf 與字義清單只算一次。
*/
let prioMemo = null;
function priorityErrors(st, ids) {
  if (st.plan.rebalance !== 'auto' || st.type !== 'study' || !ids.length ||
      !st.tasks.some(task => task.key === 'errors' && task.remaining > 0)) return [];
  if (!data || !qstore.isReady()) return [];
  const key = `${version}|${st.now}|${ids.join(',')}`;
  if (prioMemo && prioMemo.key === key) return prioMemo.out.slice();
  const senses = diagnoseTargets({ data, results: qstore.allResults(), attempts: qstore.allAttempts(), ids, asOf: st.now,
    acc: { level: sid => store.getSenseLevel(sid), state: sid => srs.getState(sid), retrievability, isAvailable: M.isAvailable } });
  const out = confirmedErrors(ids, senses);
  prioMemo = { key, out };
  return out.slice();
}

/*
  回傳開始任務需要的字義清單(依優先順序)。n＝建議數量(剩餘量；已完成時提供「再多練習」的份量)。
*/
export function listFor(plan, key, now = Date.now()) {
  const st = statusOf(plan, now);
  const ctx = st.ctx;
  const sc = st.sc;
  const today = st.today;
  const task = st.tasks.find(t => t.key === key);
  const n = task && task.remaining > 0 ? task.remaining : 10;
  const learned = sid => { const r = sc.act.sense.get(sid); return !!(r && r.first != null); };
  if (key === 'new') return sortBy(st.remainingIds, priorityNew(plan, st, ctx), sc).slice(0, n);
  if (key === 'review') {
    const s = { prioOriginal: !!plan.priority.original, prioWeak: true, prioHighFreq: !!plan.priority.highFreq };
    const fs = M.forgetStats(srs.getLogs(), now);
    const mctx = { now, level: ctx.level, forget: sid => fs.get(sid) || null, fav: ctx.fav };
    const out = [];
    sc.ids.forEach(sid => {
      const stt = ctx.getState(sid);
      if (!stt || !M.isAvailable(stt, now)) return;
      const info = sc.info(sid);
      out.push({ sid, p: stt.status === 'review' ? M.reviewPriority(stt, info.s, info.e, mctx, s) : 10 - (stt.due - now) / 6e5 });
    });
    out.sort((a, b) => (b.p - a.p) || (a.sid < b.sid ? -1 : 1));
    return M.spreadByEntry(out.map(x => x.sid), sid => data.senseToEntry.get(sid)).slice(0, n);
  }
  if (key === 'errors') {
    const stats = derivedSets(now).stats;
    const ids = eligibleErrors(st);
    const first = priorityErrors(st, ids);
    const prioritized = new Set(first);
    const others = ids.filter(sid => !prioritized.has(sid))
      .sort((a, b) => ((stats.get(b) || {}).lastWrongAt || 0) - ((stats.get(a) || {}).lastWrongAt || 0));
    return first.concat(others).slice(0, n);
  }
  if (key === 'quiz') {
    const lastQuiz = sid => { const r = sc.act.sense.get(sid); return r && r.quiz.length ? r.quiz[r.quiz.length - 1] : 0; };
    return sc.ids.filter(sid => learned(sid) && !answeredToday(sc, sid, today))
      .sort((a, b) => (lastQuiz(a) - lastQuiz(b)) || (ctx.level(a) - ctx.level(b)) || (a < b ? -1 : 1)).slice(0, Math.min(200, Math.max(n * 2, n + 5)));
  }
  if (key === 'final' && st.fin) {
    const done = st.done.final;
    return st.fin.cands.filter(c => !st.fin.coveredBefore.has(c.sid) && !done.has(c.sid)).map(c => c.sid).slice(0, n);
  }
  if (FOCUS_KEYS.includes(key)) {
    const test = sid => {
      const info = sc.info(sid);
      if (!info) return false;
      if (key === 'original') return info.s.kind === 'original';
      if (key === 'polysemy') return info.multi;
      return ctx.fav(sid, info.e.entryId);
    };
    const lastAct = sid => { const r = sc.act.sense.get(sid); return (r && r.lastAct) || 0; };
    const ids = sc.ids.filter(sid => learned(sid) && test(sid) && !practicedToday(sc, sid, today) && !st.done.new.has(sid) && !st.done.review.has(sid))
      .sort((a, b) => (ctx.level(a) - ctx.level(b)) || (lastAct(a) - lastAct(b)) || (a < b ? -1 : 1));
    if (key !== 'polysemy') return ids.slice(0, n);
    // 多義字：以詞條為單位比較，取前 n 個字義所屬的詞條，帶入該詞條在範圍內、尚未練習的字義
    const entries = [];
    ids.forEach(sid => { const eid = data.senseToEntry.get(sid); if (!entries.includes(eid)) entries.push(eid); });
    const out = [];
    for (const eid of entries) { ids.filter(sid => data.senseToEntry.get(sid) === eid).forEach(sid => out.push(sid)); if (out.length >= n) break; }
    return out;
  }
  return [];
}

/*
  任務要開啟的功能與範圍：
  { to:'flashcards', mode, unit } ｜ { to:'review', practiceNotDue } ｜ { to:'quiz', mode:'plan'|'retest' }
*/
export function launchSpec(plan, key) {
  if (key === 'review') return { to: 'review', practiceNotDue: false };
  if (key === 'final') return { to: 'review', practiceNotDue: true };
  if (key === 'errors') return { to: 'quiz', mode: 'retest' };
  if (key === 'quiz') return { to: 'quiz', mode: 'plan' };
  if (key === 'original') return { to: 'flashcards', mode: 'original', unit: 'sense' };
  if (key === 'polysemy') return { to: 'flashcards', mode: 'multi', unit: 'entry' };
  if (key === 'fav') return { to: 'flashcards', mode: 'en-zh', unit: 'sense' };
  // 新字義／加強：依計畫的主要學習方式
  if (plan.via === 'srs') return { to: 'review', practiceNotDue: false };
  if (plan.via === 'quiz') return { to: 'quiz', mode: 'retest' };
  if (plan.via === 'fc-original') return { to: 'flashcards', mode: 'original', unit: 'sense' };
  if (plan.via === 'fc-multi') return { to: 'flashcards', mode: 'multi', unit: 'entry' };
  return { to: 'flashcards', mode: 'en-zh', unit: 'sense' };
}

/* 「繼續今日學習」：建議順序(先完成到期複習)中第一個還沒完成的任務 */
export const SUGGESTED_ORDER = ['review', 'new', 'final', 'errors', 'quiz', 'original', 'polysemy', 'fav'];
export function nextTask(st) {
  for (const k of SUGGESTED_ORDER) {
    const task = st.tasks.find(x => x.key === k && x.remaining > 0);
    if (!task) continue;
    if (k === 'new' && st.plan.rebalance === 'auto' && st.type === 'study') {
      const errors = st.tasks.find(x => x.key === 'errors' && x.remaining > 0);
      if (errors && priorityErrors(st, eligibleErrors(st)).length) return { ...errors, weaknessPriority: true };
    }
    return task;
  }
  return null;
}

/* 弱點導向推薦(依全站紀錄) */
export function weakness(now = Date.now()) {
  const dv = derivedSets(now);
  return weakLists({ data, now, logs: srs.getLogs(), results: qstore.allResults(), level: store.getSenseLevel, leech: dv.leech, improved: sid => dv.improved.has(sid) });
}

/* 某一天的類型(日曆用) */
export function dayTypeOf(plan, idx) { return dayType(plan, idx); }
export { finalCandidates, MULTI_SENSE_MIN };

/* ------------------------------ 初始化與監聽 ------------------------------ */
function schedule(reason) {
  bump();
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try { await updateToday(); } catch (e) { console.error(e); }
    notify({ type: 'update', reason });
  }, 500);
}
export async function init(d) {
  data = d;
  try { await P.init(); } catch (e) { console.error('[planner] store init failed', e); }
  ready = true;
  lastToday = dayIndex(Date.now());
  try { await finalizePast(); await updateToday(); } catch (e) { console.error('[planner] init update', e); }
  store.subscribe(evt => { if (evt.type !== 'saved' && evt.type !== 'error') schedule('store'); });
  srs.subscribe(evt => schedule('srs:' + evt.type));
  qstore.subscribe(evt => { if (evt.type !== 'reports') schedule('quiz'); });
  P.subscribe(evt => {
    if (evt.type === 'days') return;
    bump();
    notify({ type: 'plans', evt });
    if (evt.type !== 'ready') schedule('plans');
  });
  /* 跨日(臺灣時間午夜)或裝置時間改變：結算前一天並重新計算 */
  dayTimer = setInterval(async () => {
    const t = dayIndex(Date.now());
    if (t !== lastToday) {
      lastToday = t;
      bump();
      try { await finalizePast(); await updateToday(); } catch (e) { console.error(e); }
      notify({ type: 'day' });
    }
  }, MINUTE / 2);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && dayIndex(Date.now()) !== lastToday) { lastToday = dayIndex(Date.now()); bump(); finalizePast().then(() => updateToday()).then(() => notify({ type: 'day' })); } });
  notify({ type: 'ready' });
  return true;
}
/* 裝置時間比最近一次儲存的快照還早(例如手動把時間調回去)：計畫仍以目前時間計算，已存在的快照不會被改寫 */
export function clockSkew(now = Date.now()) {
  let max = 0;
  P.allDays().forEach(r => { if (r.updatedAt > max) max = r.updatedAt; });
  return max - now > 5 * MINUTE;
}
