/* ==========================================================================
   學習計畫：進度與每日學習量計算(Phase 6)— 純計算，可在 Node 中測試
   規則全文見 docs/PLANNER-RULES.md。重點：
   1. 進度一律由既有紀錄推算(activity.js)，同一個字義在同一天、同一個任務只算一次；計畫不寫入任何學習紀錄。
   2. 每日新字義量＝依「今天開始時」剩餘的字義數 ÷ 剩餘有效學習日(不含休息日、暫停日、考前總複習期)，
      並受每日上限、每日可用時間(扣掉到期複習、測驗、錯題所需時間)限制；不是單純以剩餘字數除以天數。
   3. 複習負擔以 FSRS(ts-fsrs，與智慧複習相同參數)模擬：已排程字義的未來到期日＋每天新學字義衍生的複習，
      休息日沒做的複習順延到下一個學習日；只用來估算，不會修改任何字義的排程。
   4. 剩餘時間不足時清楚標示「可能無法如期完成」並提供調整選項；不會默默降低目標、不會把字義標成已熟練。
   ========================================================================== */
import * as F from '../srs/fsrs.js';
import * as M from '../srs/model.js';
import { dayIndex, dayStartOfIndex, DAY, MINUTE } from '../srs/time.js';
import { recommendations } from '../analytics/diagnose53.js';
import { roundAt, touchedAt } from './activity.js';
import { planSpan, dayType, countDays, keyToIdx, idxToKey, MULTI_SENSE_MIN, HIGH_FREQ_YEARS, FOCUS_KEYS } from './model.js';

export function confirmedErrors(eligibleIds, diagnosedSenses) {
  const eligible = new Set(eligibleIds);
  const supported = diagnosedSenses.filter(d =>
    eligible.has(d.senseId) && d.action === 'inspect_errors' && d.obs.enough);
  return recommendations(supported).map(d => d.senseId);
}

/* ------------------------------ 時間估算 ------------------------------ */
/* 初始估算值(秒)：還沒有足夠紀錄時使用，畫面上會標示「初始估算」 */
export const DEFAULT_SEC = Object.freeze({ new: 20, review: 10, quiz: 15, errors: 20, focus: 12, final: 10 });
export const PERSONAL_MIN_SAMPLES = 10;   // 至少 10 筆才標示為「依妳的紀錄」
export const FULL_WEIGHT_SAMPLES = 50;    // 50 筆以上完全採用個人中位數；之間依筆數逐步調整
const SAMPLE_MAX = 300;
function median(xs) { const a = xs.slice().sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; }
function blend(samples, def) {
  const xs = samples.slice(-SAMPLE_MAX).map(ms => ms / 1000);
  const n = xs.length;
  if (n < 5) return { sec: def, n, personal: false };
  const w = Math.min(1, n / FULL_WEIGHT_SAMPLES);
  const sec = Math.max(2, Math.min(120, Math.round(w * median(xs) + (1 - w) * def)));
  return { sec, n, personal: n >= PERSONAL_MIN_SAMPLES };
}
/*
  依過去實際學習速度估算每個項目需要的秒數(每筆最多 2 分鐘，已排除離開與背景時間；見 activity.TIME_CAP_MS)。
  單字卡、智慧複習、測驗、錯題重測分開計算。
*/
export function estimateTimes(act, via = 'fc-en-zh') {
  const fc = [], srs = [], quiz = [], retest = [];
  [...act.days.keys()].sort((a, b) => a - b).forEach(d => {
    const x = act.days.get(d);
    x.fc.forEach(v => { if (v.ms > 0) fc.push(v.ms); });
    x.srs.forEach(v => { if (v.ms > 0) srs.push(v.ms); });
    x.quiz.forEach(v => { if (v.ms > 0) (v.retest ? retest : quiz).push(v.ms); });
  });
  const newSrc = via === 'srs' ? srs : via === 'quiz' ? retest.concat(quiz) : fc;
  return {
    new: blend(newSrc, DEFAULT_SEC.new),
    review: blend(srs, DEFAULT_SEC.review),
    quiz: blend(quiz, DEFAULT_SEC.quiz),
    errors: blend(retest.length >= 5 ? retest : retest.concat(quiz), DEFAULT_SEC.errors),
    focus: blend(fc, DEFAULT_SEC.focus),
    final: blend(srs, DEFAULT_SEC.final),
  };
}

/* ------------------------------ FSRS 複習負擔模擬 ------------------------------ */
/*
  新字義學習後衍生的複習(以 FSRS 參數模擬「每次都記得」的情況)：學習當天的短期步驟、之後各次到期日。
  實際上有時會忘記或覺得困難，複習次數會比較多，所以估算時再乘上 LAPSE_FACTOR。
*/
export const LAPSE_FACTOR = 1.25;
let TEMPLATE = null;
export function newReviewTemplate() {
  if (TEMPLATE) return TEMPLATE;
  const T0 = Date.UTC(2027, 0, 4, 2, 0); // 任一固定時間即可(間隔是相對值)
  const d0 = dayIndex(T0);
  const out = new Map();
  let mem = F.review(null, 'R000-0000-O', 'good', T0).mem;
  for (let i = 0; i < 10; i++) {
    const at = Math.max(mem.due, T0 + MINUTE);
    const off = dayIndex(at) - d0;
    if (off > 400) break;
    out.set(off, (out.get(off) || 0) + 1);
    mem = F.review(mem, 'R000-0000-O', 'good', at).mem;
  }
  TEMPLATE = out;
  return out;
}
/*
  範圍內已排程字義的未來到期(模擬到 horizon 日為止)：Map<dayIndex, 次數>；已逾期的算在今天。
*/
export function scheduledLoad(senseIds, getState, now, horizon) {
  const today = dayIndex(now);
  const rv = new Map();
  for (const sid of senseIds) {
    const st = getState(sid);
    if (!st || !st.mem) continue;
    let mem = st.mem, due = mem.due, guard = 0, last = -1;
    while (guard++ < 12) {
      let d = dayIndex(due);
      if (d < today) d = today;
      if (d > horizon) break;
      rv.set(d, (rv.get(d) || 0) + 1);
      const at = Math.max(due, now, last + MINUTE);
      last = at;
      mem = F.review(mem, sid, 'good', at).mem;
      due = mem.due;
    }
  }
  return rv;
}

/* ------------------------------ 每日完成量(由紀錄推算) ------------------------------ */
/*
  sc：scopeCtx(plan, ctx)
  回傳某一天(臺灣日序號 d)在這個計畫的實際完成量；每個字義在同一天只歸入一個任務：
    新字義／加強 → 智慧複習 → 錯題(測驗作答)→ 測驗題數 → 考前總複習重點 → 一般字義 → 多義字 → 收藏
*/
export function dayDone(plan, sc, d, finalSet = null) {
  const act = sc.act;
  const x = act.days.get(d) || { fc: [], srs: [], quiz: [] };
  const S = sc.set;
  const t0 = dayStartOfIndex(d);
  const includeQuiz = plan.basis === 'plan' && plan.via === 'quiz';
  const out = { new: new Set(), review: new Set(), errors: new Set(), quiz: 0, quizCorrect: 0, quizAll: 0, quizAllCorrect: 0,
    original: new Set(), polysemy: new Set(), fav: new Set(), final: new Set(), ms: 0, msBy: { fc: 0, srs: 0, quiz: 0 }, active: new Set() };
  /* 新字義：這一天「完成一輪」的字義 */
  const cand = new Set();
  x.fc.forEach(v => cand.add(v.sid));
  x.srs.forEach(v => cand.add(v.sid));
  if (includeQuiz) x.quiz.forEach(v => cand.add(v.sid));
  const mk = act.marks.get(d);
  if (mk) mk.forEach(sid => cand.add(sid));
  cand.forEach(sid => {
    if (!S.has(sid)) return;
    const r = roundAt(act, sid, plan.basis, sc.startTs, includeQuiz);
    if (r != null && dayIndex(r) === d) out.new.add(sid);
  });
  x.srs.forEach(v => { if (S.has(v.sid) && !v.practice && !out.new.has(v.sid)) out.review.add(v.sid); });
  x.quiz.forEach(v => {
    if (!S.has(v.sid) || v.outcome === 'unanswered') return;
    out.quizAll++; if (v.outcome === 'correct') out.quizAllCorrect++;
    if (includeQuiz && out.new.has(v.sid)) return;
    const r = act.sense.get(v.sid);
    const wrongBefore = !!(r && r.firstWrong != null && r.firstWrong < t0);
    if (plan.tasks.errors && wrongBefore) out.errors.add(v.sid);
    else { out.quiz++; if (v.outcome === 'correct') out.quizCorrect++; }
  });
  const practiced = new Set();
  x.fc.forEach(v => practiced.add(v.sid));
  x.srs.forEach(v => practiced.add(v.sid));
  if (finalSet) x.quiz.forEach(v => { if (v.outcome !== 'unanswered') practiced.add(v.sid); });
  practiced.forEach(sid => {
    if (!S.has(sid) || out.new.has(sid) || out.review.has(sid) || out.errors.has(sid)) return;
    if (finalSet && finalSet.has(sid)) { out.final.add(sid); return; }
    const info = sc.info(sid);
    if (!info) return;
    if (plan.tasks.original && info.s.kind === 'original') out.original.add(sid);
    else if (plan.tasks.polysemy && info.multi) out.polysemy.add(sid);
    else if (plan.tasks.fav && sc.fav(sid, info.e.entryId)) out.fav.add(sid);
  });
  [x.fc, x.srs, x.quiz].forEach((list, k) => list.forEach(v => {
    if (!S.has(v.sid)) return;
    if (k === 2 && v.outcome === 'unanswered' && !v.ms) return;
    out.ms += v.ms; out.msBy[['fc', 'srs', 'quiz'][k]] += v.ms; out.active.add(v.sid);
  }));
  if (mk) mk.forEach(sid => { if (S.has(sid)) out.active.add(sid); });
  return out;
}
/* 全站當天的有效學習時間與學習字義數(跨計畫去重；不屬於任何計畫的學習也算) */
export function globalDay(act, d) {
  const x = act.days.get(d) || { fc: [], srs: [], quiz: [] };
  const ids = new Set();
  let ms = 0;
  x.fc.forEach(v => { ms += v.ms; ids.add(v.sid); });
  x.srs.forEach(v => { ms += v.ms; ids.add(v.sid); });
  x.quiz.forEach(v => { ms += v.ms; ids.add(v.sid); });
  const mk = act.marks.get(d);
  if (mk) mk.forEach(sid => ids.add(sid));
  return { ms, senses: ids.size, ids };
}

/* ------------------------------ 範圍內容 ------------------------------ */
/*
  ctx：{ data, act, now, getState(sid), level(sid), fav(sid,eid), leech:Set, activeErrors:Set, confusion:Set }
*/
export function scopeCtx(plan, ctx) {
  const data = ctx.data;
  const ids = plan.senseIds.filter(sid => data.senseById.has(sid));
  const set = new Set(ids);
  const span = planSpan(plan);
  return {
    act: ctx.act, ids, set, missing: plan.senseIds.length - ids.length, span,
    startTs: dayStartOfIndex(span.s),
    info: sid => {
      const s = data.senseById.get(sid);
      if (!s) return null;
      const e = data.byId.get(s._.entryId);
      return { s, e, multi: (e.senses || []).length >= MULTI_SENSE_MIN, high: (e._.years || []).length >= HIGH_FREQ_YEARS };
    },
    fav: ctx.fav,
  };
}

/* 進度階梯(互斥)：未接觸 → 已接觸 → 已完成一輪 → 大致熟悉 → 已熟練 */
export function ladder(plan, sc, ctx) {
  const includeQuiz = plan.basis === 'plan' && plan.via === 'quiz';
  const out = { untouched: 0, touched: 0, round: 0, familiar: 0, mastered: 0, roundDone: 0, levels: [0, 0, 0, 0, 0] };
  const remaining = [];
  sc.ids.forEach(sid => {
    const lv = ctx.level(sid);
    out.levels[lv]++;
    const r = roundAt(sc.act, sid, plan.basis, sc.startTs, includeQuiz);
    if (r != null) out.roundDone++; else remaining.push(sid);
    if (lv === 4) out.mastered++;
    else if (lv === 3) out.familiar++;
    else if (r != null) out.round++;
    else if (touchedAt(sc.act, sid) != null) out.touched++;
    else out.untouched++;
  });
  out.total = sc.ids.length;
  out.remaining = remaining.length;
  out.notMastered = sc.ids.length - out.mastered;
  return { counts: out, remainingIds: remaining };
}

/* 考前總複習的重點字義與優先分數(分數越高越優先；原因顯示在畫面上) */
export function finalCandidates(plan, sc, ctx) {
  const out = [];
  const now = ctx.now;
  sc.ids.forEach(sid => {
    const info = sc.info(sid);
    if (!info) return;
    const r = sc.act.sense.get(sid);
    const learned = !!(r && r.first != null);
    if (!learned && !plan.finalAllowNew) return;
    const lv = ctx.level(sid);
    const why = [];
    let p = 0;
    if (info.s.kind === 'original') { p += 2; why.push('一般字義'); }
    if (info.high) { p += 1; why.push('高頻'); }
    if (lv < 4) { p += (4 - lv) * 0.7; if (lv <= 2) why.push(lv === 0 ? '尚未學習' : '尚未熟練'); }
    if (r && r.firstWrong != null) { p += 1.5; why.push('曾答錯'); }
    if (ctx.leech && ctx.leech.has(sid)) { p += 2; why.push('反覆遺忘'); }
    if (ctx.confusion && ctx.confusion.has(sid)) { p += 1; why.push('易混淆多義'); }
    if (ctx.fav(sid, info.e.entryId)) { p += 1; why.push('收藏'); }
    const st = ctx.getState(sid);
    if (st && st.mem) { const R = F.retrievability(st.mem, now); if (R != null) p += Math.min(2, (1 - R) * 4); }
    if (lv === 4 && !why.length) return; // 已熟練且沒有其他需要注意的原因：不列入重點
    out.push({ sid, p, why });
  });
  out.sort((a, b) => (b.p - a.p) || (a.sid < b.sid ? -1 : 1));
  return out;
}

/* ------------------------------ 主要計算 ------------------------------ */
const ceilDiv = (a, b) => (b > 0 ? Math.ceil(a / b) : Infinity);
const LEARN_TYPES = plan => (plan.finalAllowNew ? ['study', 'final'] : ['study']);

/*
  計算一個計畫「今天」的狀態。
  ctx 另需：times(estimateTimes 結果)、prevTarget(上一個學習日的新字義目標，用於避免突然暴增；沒有則 null)、
           schedCache(選用：已計算的 scheduledLoad)
*/
export function computeStatus(plan, ctx) {
  const now = ctx.now;
  const today = dayIndex(now);
  const sc = scopeCtx(plan, ctx);
  const span = sc.span;
  const type = plan.status === 'paused' ? 'paused' : dayType(plan, today, span);
  const active = plan.status === 'active';
  const times = ctx.times;
  const { counts, remainingIds } = ladder(plan, sc, ctx);
  const isFinal = type === 'final';

  /* 考前總複習：重點清單與已涵蓋(考前期間練習過)的字義 */
  let fin = null;
  if (span.finalDays > 0 && today >= span.finalStart && today <= span.e) {
    const cands = finalCandidates(plan, sc, ctx);
    const set = new Set(cands.map(c => c.sid));
    const coveredBefore = new Set();
    for (let d = span.finalStart; d < today; d++) {
      const x = sc.act.days.get(d);
      if (!x) continue;
      x.fc.concat(x.srs).forEach(v => { if (set.has(v.sid)) coveredBefore.add(v.sid); });
      x.quiz.forEach(v => { if (set.has(v.sid) && v.outcome !== 'unanswered') coveredBefore.add(v.sid); });
    }
    fin = { cands, set, coveredBefore };
  }
  const done = dayDone(plan, sc, today, fin && isFinal ? fin.set : null);

  /* 新字義：今天開始時的剩餘數(已扣除今天以前完成的，不受今天的學習影響) */
  const remainingNow = counts.remaining;
  const remaining0 = remainingNow + done.new.size;
  const learnTypes = LEARN_TYPES(plan);
  const learnEnd = plan.finalAllowNew ? span.e : span.learnEnd;
  const learnDaysLeft = countDays(plan, today, learnEnd, learnTypes, span) - (type === 'paused' && learnTypes.includes(dayType(plan, today, span)) ? 1 : 0);
  const cap = plan.load.newPerDay;
  const required = remaining0 > 0 ? ceilDiv(remaining0, learnDaysLeft) : 0;
  const pace = remaining0 <= 0 ? 0 : plan.rebalance === 'fixed' ? cap : Math.max(1, Math.min(cap, required));
  const todayLearn = active && plan.tasks.new && learnTypes.includes(type);

  /* 智慧複習：範圍內目前可複習的字義(到期、逾期、學習步驟已到時間) */
  let availNow = 0, overdue = 0, nextReviewAt = Infinity;
  sc.ids.forEach(sid => {
    const st = ctx.getState(sid);
    if (!st || !st.mem || done.review.has(sid)) return;
    if (M.isAvailable(st, now)) {
      availNow++;
      if (M.dueBucket(st, now) === 'overdue') overdue++;
    } else if (st.status !== 'review') {
      nextReviewAt = Math.min(nextReviewAt, st.due - M.RULE.learnAheadMin * MINUTE);
    }
  });
  const studyDay = active && (type === 'study' || type === 'final');
  const rcap = plan.load.reviewCap;
  const reviewTarget = !studyDay || !plan.tasks.review ? 0 : rcap > 0 ? Math.min(done.review.size + availNow, rcap) : done.review.size + availNow;

  /* 測驗、錯題、原題／多義字／收藏、考前重點 */
  const learnedIds = sc.ids.filter(sid => { const r = sc.act.sense.get(sid); return r && r.first != null; });
  const quizTarget = studyDay && plan.tasks.quiz && learnedIds.length ? plan.load.quizPerDay : 0;
  const errAvail = ctx.activeErrors ? sc.ids.filter(sid => ctx.activeErrors.has(sid) && !done.errors.has(sid) && !answeredOn(sc.act, sid, today)).length : 0;
  const errorsTarget = studyDay && plan.tasks.errors ? Math.min(plan.load.errorsPerDay, done.errors.size + errAvail) : 0;
  const focus = {};
  FOCUS_KEYS.forEach(k => {
    if (!studyDay || !plan.tasks[k] || isFinal) { focus[k] = { target: 0, avail: 0 }; return; }
    let avail = 0;
    learnedIds.forEach(sid => {
      if (done[k].has(sid) || done.new.has(sid) || done.review.has(sid) || practicedOn(sc.act, sid, today)) return;
      const info = sc.info(sid);
      if (!info) return;
      if (k === 'original' && info.s.kind === 'original') avail++;
      else if (k === 'polysemy' && info.multi) avail++;
      else if (k === 'fav' && sc.fav(sid, info.e.entryId)) avail++;
    });
    focus[k] = { target: Math.min(plan.load.focusPerDay, done[k].size + avail), avail };
  });
  let finalTarget = 0, finalDaysLeft = 0, finalUncovered0 = 0;
  if (fin) {
    finalUncovered0 = fin.cands.filter(c => !fin.coveredBefore.has(c.sid)).length;
    finalDaysLeft = countDays(plan, today, span.e, ['final'], span);
    if (isFinal && active) finalTarget = Math.min(plan.load.finalPerDay, finalUncovered0, ceilDiv(finalUncovered0, finalDaysLeft) || 0);
  }
  /* Phase 5.5：考前總複習還沒開始時，預估圖表的考前重點以目前的重點字義數估算 (之後新學的字義在 project 內加入)；
     只影響預估，不改今天的任務與重點清單 */
  const finalPending = !fin && span.finalDays > 0 && today < span.finalStart;
  const finalEstimate = finalPending ? finalCandidates(plan, sc, ctx).length : finalUncovered0;

  /* 今天的新字義目標：平滑(避免暴增)＋時間預算(先留時間給到期複習) */
  const t = k => (times[k] ? times[k].sec : 0);
  const notes = [];
  let newTarget = 0;
  const otherSec = reviewTarget * t('review') + quizTarget * t('quiz') + errorsTarget * t('errors')
    + FOCUS_KEYS.reduce((n, k) => n + focus[k].target * t('focus'), 0) + finalTarget * t('final');
  const perNew = t('new') + t('review'); // 新字義＋當天的短期複習步驟
  const budgetSec = plan.load.minutes * 60;
  if (todayLearn && remaining0 > 0) {
    let base = pace;
    if (plan.rebalance === 'auto') {
      if (ctx.prevTarget != null && ctx.prevTarget > 0) {
        const lim = Math.ceil(ctx.prevTarget * 1.25) + 3;
        if (base > lim) { notes.push({ key: 'smooth', from: base, to: lim }); base = lim; }
      }
      const byBudget = Math.max(0, Math.floor((budgetSec - otherSec) / perNew));
      if (base > byBudget) { notes.push({ key: 'budget', from: base, to: byBudget }); base = byBudget; }
    }
    newTarget = Math.min(base, remaining0);
  }

  /* 未來每天的預估(含今天)：新字義、複習、時間 */
  const horizon = Math.min(span.e, today + 730);
  const sched = ctx.schedCache || scheduledLoad(sc.ids, ctx.getState, now, Math.max(horizon, today));
  const proj = project(plan, { today, span, sched, times, remaining0, newToday: newTarget, doneNewToday: done.new.size,
    reviewDoneToday: done.review.size, reviewTarget, quizTarget, errorsTarget, focusTargets: FOCUS_KEYS.reduce((n, k) => n + focus[k].target, 0),
    finalUncovered0: finalEstimate, finalPending, finalDaysLeft, learnTypes, learnEnd, errAvail: errAvail + done.errors.size, learnedCount: learnedIds.length });

  /* 任務 */
  const T = (key, target, doneN, sec, extra = {}) => ({ key, target, done: doneN, remaining: Math.max(0, target - doneN), sec,
    estMin: Math.max(0, target - doneN) * sec / 60, plannedMin: target * sec / 60, pct: target ? Math.min(1, doneN / target) : (doneN ? 1 : 0), ...extra });
  const tasks = [];
  if (plan.tasks.review) tasks.push(T('review', reviewTarget, done.review.size, t('review'), { avail: availNow, overdue, capped: rcap > 0 && done.review.size + availNow > rcap }));
  if (plan.tasks.new) tasks.push(T('new', newTarget, done.new.size, perNew, { notes, remaining: Math.max(0, newTarget - done.new.size), left: remainingNow }));
  if (plan.tasks.errors) tasks.push(T('errors', errorsTarget, done.errors.size, t('errors'), { avail: errAvail }));
  if (plan.tasks.quiz) tasks.push(T('quiz', quizTarget, done.quiz, t('quiz'), { correct: done.quizCorrect, learned: learnedIds.length }));
  if (fin && isFinal) tasks.push(T('final', finalTarget, done.final.size, t('final'), { uncovered: finalUncovered0, total: fin.cands.length }));
  FOCUS_KEYS.forEach(k => { if (plan.tasks[k] && !isFinal) tasks.push(T(k, focus[k].target, done[k].size, t('focus'), { avail: focus[k].avail })); });
  const tgt = tasks.reduce((n, x) => n + x.target, 0);
  const got = tasks.reduce((n, x) => n + Math.min(x.done, x.target), 0);
  const totals = {
    target: tgt, done: got, pct: tgt ? got / tgt : null,
    estMin: tasks.reduce((n, x) => n + x.estMin, 0), plannedMin: tasks.reduce((n, x) => n + x.plannedMin, 0),
    actualMs: done.ms, tasksDone: tasks.filter(x => x.target > 0 && x.done >= x.target).length, tasksWithTarget: tasks.filter(x => x.target > 0).length,
  };

  /* 日期與倒數(不會出現負數) */
  const examIdx = plan.dates.examDate ? keyToIdx(plan.dates.examDate) : null;
  const dates = {
    today, s: span.s, e: span.e, finalStart: span.finalStart, learnEnd: span.learnEnd, finalDays: span.finalDays,
    daysToEnd: Math.max(0, span.e - today), daysToStart: Math.max(0, span.s - today), ended: today > span.e, notStarted: today < span.s,
    examIdx, daysToExam: examIdx != null && today <= examIdx ? examIdx - today : null, examPassed: examIdx != null && today > examIdx,
    learnDaysLeft: Math.max(0, learnDaysLeft), finalDaysLeft,
  };
  const status = {
    plan, now, today, type, sc, counts, remainingIds, remaining0, done, tasks, totals, dates, times, fin,
    pace: { required: Number.isFinite(required) ? required : null, cap, pace, newTarget, notes, mode: plan.rebalance, learnDaysLeft: Math.max(0, learnDaysLeft) },
    review: { availNow, overdue, target: reviewTarget }, nextReviewAt,
    projection: proj,
  };
  status.warnings = warningsFor(status);
  return status;
}
function answeredOn(act, sid, d) { const x = act.days.get(d); return !!(x && x.quiz.some(v => v.sid === sid && v.outcome !== 'unanswered')); }
function practicedOn(act, sid, d) { const x = act.days.get(d); return !!(x && (x.fc.some(v => v.sid === sid) || x.srs.some(v => v.sid === sid))); }

/*
  向後模擬每一天：
  - 學習日：先排到期複習(受每日複習上限限制，超過的順延)，再依剩餘時間安排新字義(自動重新分配時每天重算步調)
  - 休息日、暫停日：不安排任務，到期複習順延到下一個學習日
  - 考前總複習期：預設不排新字義，安排重點清單
  若學習期結束仍有字義未完成，繼續以同樣規則往後推算「預估完成日」(最多一年)，供提示使用。
*/
export function project(plan, o) {
  const tmpl = newReviewTemplate();
  const t = k => (o.times[k] ? o.times[k].sec : 0);
  const budgetSec = plan.load.minutes * 60;
  const perNew = t('new') + t('review');
  const rcap = plan.load.reviewCap;
  const extra = new Map(); // 新字義衍生的複習
  const days = [];
  let remP = o.remaining0;
  let backlog = 0;
  let finishIdx = o.remaining0 <= 0 ? o.today - 1 : null;
  let finalLeft = o.finalUncovered0;
  let learnedBefore = 0;   // 考前總複習開始前預估新學的字義 (學過就列入考前重點；finalAllowNew 時重點本來就含未學字義)
  let overBudget = 0, budgetLimited = 0, peak = 0, sumMin = 0, nStudy = 0;
  const limit = Math.min(o.span.e, o.today + 730);
  for (let i = o.today; i <= limit; i++) {
    const type = plan.status === 'paused' && i === o.today ? 'paused' : dayType(plan, i, o.span);
    if (o.finalPending && i === o.span.finalStart && !plan.finalAllowNew) finalLeft += Math.max(0, learnedBefore - (o.doneNewToday || 0));
    const load = backlog + (o.sched.get(i) || 0) + Math.round((extra.get(i) || 0) * LAPSE_FACTOR * 100) / 100;
    const row = { idx: i, type, new: 0, reviews: 0, backlog: 0, quiz: 0, errors: 0, focus: 0, final: 0, minutes: 0, limited: false };
    const study = plan.status !== 'archived' && plan.status !== 'completed' && (type === 'study' || type === 'final');
    if (study) {
      if (i === o.today) {
        row.reviews = o.reviewTarget;
        backlog = plan.tasks.review ? Math.max(0, load - Math.max(0, o.reviewTarget - o.reviewDoneToday)) : 0;
      } else {
        let rv = plan.tasks.review ? load : 0;
        if (rcap > 0) rv = Math.min(rv, rcap);
        backlog = plan.tasks.review ? load - rv : 0;
        row.reviews = Math.round(rv);
      }
      row.quiz = plan.tasks.quiz && (o.learnedCount > 0 || i > o.today) ? plan.load.quizPerDay : 0;
      row.errors = plan.tasks.errors ? Math.min(plan.load.errorsPerDay, o.errAvail) : 0;
      row.focus = type === 'study' ? o.focusTargets : 0;
      if (type === 'final') {
        const fl = countDays(plan, i, o.span.e, ['final'], o.span);
        row.final = Math.min(plan.load.finalPerDay, finalLeft, fl ? Math.ceil(finalLeft / fl) : 0);
        finalLeft = Math.max(0, finalLeft - row.final);
      }
      const otherSec = row.reviews * t('review') + row.quiz * t('quiz') + row.errors * t('errors') + row.focus * t('focus') + row.final * t('final');
      let n = 0;
      if (i === o.today) n = Math.min(remP, Math.max(o.newToday, o.doneNewToday)); // 今天：與任務相同的目標(已多學的也扣除)
      else if (plan.tasks.new && o.learnTypes.includes(type) && remP > 0) {
        const left = countDays(plan, i, o.learnEnd, o.learnTypes, o.span);
        const pace = plan.rebalance === 'fixed' ? plan.load.newPerDay : Math.max(1, Math.min(plan.load.newPerDay, ceilDiv(remP, left)));
        const byBudget = Math.max(0, Math.floor((budgetSec - otherSec) / perNew));
        n = Math.min(pace, remP);
        if (plan.rebalance === 'auto' && byBudget < n) { n = byBudget; row.limited = true; budgetLimited++; }
      }
      if (n > 0) {
        row.new = n;
        remP -= n;
        tmpl.forEach((c, off) => { if (off > 0) { const k = i + off; extra.set(k, (extra.get(k) || 0) + c * n); } });
        if (remP <= 0 && finishIdx == null) finishIdx = i;
      }
      row.minutes = (otherSec + row.new * perNew) / 60;
      if (row.minutes > plan.load.minutes * 1.15) overBudget++;
      peak = Math.max(peak, row.minutes); sumMin += row.minutes; nStudy++;
    } else {
      backlog = load;
      if (i === o.today && o.doneNewToday > 0) { remP -= Math.min(remP, o.doneNewToday); row.new = o.doneNewToday; if (remP <= 0 && finishIdx == null) finishIdx = i; }
    }
    if (o.finalPending && i < o.span.finalStart) learnedBefore += row.new;
    row.backlog = Math.round(backlog);
    days.push(row);
  }
  /* 學習期結束後仍有剩餘：以每日上限往後推算預估完成日(不安排在計畫內，只作提示) */
  let afterIdx = null;
  if (remP > 0) {
    let r = remP;
    for (let i = Math.max(limit + 1, o.today + 1), n = 0; n < 400; i++, n++) {
      const wd = (((i + 4) % 7) + 7) % 7;
      if (!plan.load.weekdays.includes(wd)) continue;
      r -= plan.load.newPerDay;
      if (r <= 0) { afterIdx = i; break; }
    }
  }
  const projectedFinish = finishIdx != null ? finishIdx : afterIdx;
  return {
    days, finishIdx, projectedFinish, beyondPlan: finishIdx == null, remainingAtEnd: Math.max(0, remP),
    onTrack: o.remaining0 <= 0 || (finishIdx != null && finishIdx <= o.learnEnd),
    slipDays: projectedFinish != null && projectedFinish > o.learnEnd ? projectedFinish - o.learnEnd : (projectedFinish == null && remP > 0 ? null : 0),
    peakMin: peak, avgMin: nStudy ? sumMin / nStudy : 0, overBudgetDays: overBudget, budgetLimitedDays: budgetLimited, studyDays: nStudy,
    backlogEnd: Math.round(backlog),
  };
}

/* ------------------------------ 提示與調整選項 ------------------------------ */
export function warningsFor(st) {
  const w = [];
  const { plan, dates, projection: pj, pace, counts, review, totals } = st;
  const fmt = i => { const k = idxToKey(i); return `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`; };
  if (plan.status === 'paused') w.push({ key: 'paused', level: 'info', text: '這個計畫目前暫停中。暫停期間不會安排任務，也不算缺席；恢復後會依剩餘的學習日重新分配進度。', actions: [{ act: 'resume', label: '恢復計畫' }] });
  if (dates.notStarted) w.push({ key: 'not-started', level: 'info', text: `計畫將在 ${fmt(dates.s)} 開始，還有 ${dates.daysToStart} 天。開始前不會安排任務。`, actions: [] });
  if (dates.ended && plan.status === 'active') {
    w.push({ key: 'ended', level: 'warn', text: `已經過了預計完成日期(${fmt(dates.e)})。妳可以延長日期繼續，或把計畫標記為完成；所有學習紀錄都會保留。`,
      actions: [{ act: 'extend', label: '延長完成日期' }, { act: 'complete', label: '完成計畫' }, { act: 'archive', label: '封存' }] });
    return w;
  }
  if (plan.status !== 'active') return w;
  if (counts.remaining === 0 && counts.total > 0 && !dates.ended) {
    w.push({ key: 'round-done', level: 'good', text: plan.basis === 'plan' ? '這個計畫的每個字義都已經練習過一輪了！接下來持續完成每天的智慧複習，就能穩穩記住。' : '範圍內每個字義都已完成第一輪學習！完成第一輪不代表已經熟練，接下來的智慧複習會幫妳把字義記牢。',
      actions: [{ act: 'complete', label: '完成計畫' }] });
  }
  if (counts.total === 0) w.push({ key: 'empty', level: 'warn', text: '這個計畫的學習範圍目前沒有字義，請編輯範圍。', actions: [{ act: 'edit-scope', label: '編輯範圍' }] });
  if (counts.remaining > 0 && pace.learnDaysLeft === 0 && !dates.ended) {
    w.push({ key: 'no-days', level: 'warn', text: `第一輪的學習期已經沒有剩餘的學習日，還有 ${counts.remaining} 個字義尚未${plan.basis === 'plan' ? '練習' : '學習'}。計畫不會自動縮小目標，請選擇調整方式。`,
      actions: [{ act: 'extend', label: '延後完成日期' }, ...(plan.dates.finalDays > 0 && !plan.finalAllowNew ? [{ act: 'final-new', label: '考前期間也學新字義' }] : []), { act: 'edit-scope', label: '縮小學習範圍' }] });
  } else if (counts.remaining > 0 && !pj.onTrack) {
    const fin = pj.projectedFinish;
    const acts = [];
    if (pace.required != null && pace.required > pace.cap && pace.required <= 200) acts.push({ act: 'set-cap', label: `每日新字義上限改為 ${pace.required}`, value: pace.required });
    if (pj.budgetLimitedDays > 0) acts.push({ act: 'edit-load', label: '增加每日學習時間' });
    const examLimit = dates.examIdx != null ? dates.examIdx - 1 : null;
    if (fin != null && (examLimit == null || fin + plan.dates.finalDays <= examLimit)) acts.push({ act: 'set-end', label: `完成日期延到 ${fmt(fin + plan.dates.finalDays)}`, value: idxToKey(fin + plan.dates.finalDays) });
    else if (examLimit == null) acts.push({ act: 'extend', label: '延後完成日期' });
    if (examLimit != null && plan.dates.finalDays > 3) acts.push({ act: 'set-final', label: `考前總複習縮短為 3 天`, value: 3 });
    if (plan.criteria.kinds !== 'original') acts.push({ act: 'only-original', label: '只學一般字義' });
    if (!plan.priority.original) acts.push({ act: 'prio-original', label: '優先學一般字義' });
    w.push({ key: 'behind', level: 'warn',
      text: fin != null
        ? `依目前的每日上限與可用時間，第一輪預計 ${fmt(fin)} 完成，比學習期(至 ${fmt(dates.learnEnd)})晚約 ${pj.slipDays} 天，可能無法如期完成。${dates.examIdx != null && fin >= dates.examIdx ? '這會超過學測日期，建議提高每日學習量，或先縮小範圍、優先學一般字義。' : ''}`
        : `依目前的每日上限與可用時間，第一輪可能無法在計畫期間內完成(學習期結束時約剩 ${pj.remainingAtEnd} 個字義)。`,
      actions: acts });
  }
  const est = totals.plannedMin;
  if (est > plan.load.minutes * 1.15 && est - plan.load.minutes >= 3) {
    w.push({ key: 'overload', level: 'warn', text: `今天的任務預估約 ${Math.round(est)} 分鐘，超過妳設定的每日 ${plan.load.minutes} 分鐘。建議先完成智慧複習；也可以調整每日時間或複習上限。`,
      actions: [{ act: 'edit-load', label: '調整每日學習量' }, { act: 'extend', label: '延後完成日期' }] });
  }
  if (plan.load.reviewCap > 0 && review.overdue > plan.load.reviewCap) {
    w.push({ key: 'backlog', level: 'info', text: `範圍內累積了 ${review.overdue} 個逾期複習，超過每日上限 ${plan.load.reviewCap} 個。超過的部分會留到之後幾天，排程本身不會被更改或刪除。`, actions: [{ act: 'edit-load', label: '調整複習上限' }] });
  }
  const n = pace.notes.find(x => x.key === 'budget');
  if (n) w.push({ key: 'budget', level: 'info', text: `今天到期的複習較多，新字義建議量由 ${n.from} 個調整為 ${n.to} 個，未學的字義會分配到之後的學習日(目標沒有縮小)。`, actions: [{ act: 'edit-load', label: '調整每日學習量' }] });
  const s2 = pace.notes.find(x => x.key === 'smooth');
  if (s2) w.push({ key: 'smooth', level: 'info', text: `為了避免每日學習量突然增加太多，今天的新字義先安排 ${s2.to} 個(依剩餘天數原本需要 ${s2.from} 個)。若之後仍跟不上，計畫會提醒妳調整。`, actions: [{ act: 'set-end', label: '延後完成日期' }] });
  return w;
}

/* 指定日期的預定量(未來)＝ projection 的那一列；過去請用快照或 dayDone */
export function plannedFor(status, idx) { return status.projection.days.find(r => r.idx === idx) || null; }
export { dayIndex };
export const DAY_MS = DAY;
