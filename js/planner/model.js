/* ==========================================================================
   學習計畫：資料模型(Phase 6)— 純計算，不讀寫儲存空間、不操作畫面，可在 Node 中測試
   - 計畫目標、預設學習模式、任務種類、每日負擔的上下限
   - 計畫紀錄的正規化(匯入、跨分頁、舊資料都經過 sanitizePlan，不信任任何外部欄位)
   - 學習範圍：依條件挑出字義後「凍結」成 senseIds(建立當下的範圍)，之後的進度不會因為熟悉度改變而讓範圍縮小
   - 日期：一律以臺灣日期字串 YYYY-MM-DD 儲存，換算成臺灣日序號計算(見 srs/time.js)
   計畫本身不會修改熟悉度、作答紀錄、測驗結果或 FSRS 排程；只讀取它們來計算進度。
   ========================================================================== */
import { ENTRY_RE, SENSE_RE, TARGET_RE, isEntryId, isSenseId } from '../ids.js';
import { indexOfDayKey, dayKeyOfIndex } from '../srs/time.js';

export const PLAN_VERSION = 1;
export const MULTI_SENSE_MIN = 3;
export const HIGH_FREQ_YEARS = 2;
export const MAX_PLAN_DAYS = 730;       // 單一計畫最長兩年
export const MAX_PLANS = 30;            // 同時保存的計畫數上限(含已封存)
export const HISTORY_MAX = 200;
const ID_RE = /^P[A-Z0-9]{6,24}$/;
const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ------------------------------ 目標 ------------------------------ */
/*
  basis：'ever'＝新字義型(字義第一次完成一輪學習就算完成，不限計畫期間)；
         'plan'＝加強型(計畫開始後重新練習一次才算完成本計畫的一輪)。
*/
export const GOALS = Object.freeze([
  { key: 'gsat', label: '準備學測', icon: 'target', basis: 'ever', desc: '以可學習範圍的一般字義為主，在考前完成第一輪學習，並預留考前總複習。' },
  { key: 'year', label: '完成特定級別', icon: 'calendar', basis: 'ever', desc: '選擇一個或多個官方級別 (Level 1～6)，完成其中每個已核准字義的第一輪學習。' },
  { key: 'all', label: '完成全部分級字庫', icon: 'book', basis: 'ever', desc: '目前可學習範圍的全部詞條與已核准字義 (一般字義＋熟字僻義)。' },
  { key: 'weak', label: '加強不熟悉的字義', icon: 'refresh', basis: 'plan', desc: '目前標記為「不熟悉」「模糊印象」或反覆遺忘的字義，逐一重新練習。' },
  { key: 'polysemy', label: '加強多義字', icon: 'layers', basis: 'plan', desc: `有 ${MULTI_SENSE_MIN} 個以上字義的詞條，一次比較同一個字的各個字義。` },
  { key: 'errors', label: '加強個人錯題', icon: 'flag', basis: 'plan', desc: '錯題本中尚未改善的字義，以重新測驗的方式加強。' },
  { key: 'fav', label: '複習收藏單字', icon: 'star', basis: 'plan', desc: '妳收藏的字義，以及收藏詞條的全部字義。' },
  { key: 'custom', label: '自訂學習目標', icon: 'sliders', basis: 'ever', desc: '自己寫下目標，自由設定範圍、日期與每日步調。' },
]);
export const GOAL_BY_KEY = Object.fromEntries(GOALS.map(g => [g.key, g]));

/* ------------------------------ 預設學習模式(皆為建議值，全部可調整) ------------------------------ */
export const MODES = Object.freeze([
  { key: 'light', label: '輕量模式', range: [5, 10], desc: '每日新學 5～10 個字義，搭配適量智慧複習及少量測驗。',
    load: { minutes: 15, newPerDay: 10, reviewCap: 60, quizPerDay: 5, errorsPerDay: 3, focusPerDay: 5, finalPerDay: 20 } },
  { key: 'normal', label: '一般模式', range: [15, 20], desc: '每日新學 15～20 個字義，搭配智慧複習、測驗及錯題加強。',
    load: { minutes: 30, newPerDay: 20, reviewCap: 120, quizPerDay: 10, errorsPerDay: 5, focusPerDay: 10, finalPerDay: 40 } },
  { key: 'intense', label: '加強模式', range: [25, 30], desc: '每日新學 25～30 個字義，並增加複習及測驗量。',
    load: { minutes: 60, newPerDay: 30, reviewCap: 200, quizPerDay: 20, errorsPerDay: 10, focusPerDay: 15, finalPerDay: 60 } },
  { key: 'sprint', label: '學測衝刺模式', range: [10, 20], desc: '優先安排一般字義、歷屆高頻單字、不熟悉與反覆遺忘的字義及個人錯題。',
    load: { minutes: 45, newPerDay: 15, reviewCap: 200, quizPerDay: 15, errorsPerDay: 10, focusPerDay: 15, finalPerDay: 60 },
    tasks: { original: true, errors: true }, priority: { original: true, highFreq: true, weak: true } },
  { key: 'custom', label: '完全自訂模式', range: null, desc: '自行設定全部參數；下方每一項都可以自由調整。' },
]);
export const MODE_BY_KEY = Object.fromEntries(MODES.map(m => [m.key, m]));
export const MINUTE_OPTIONS = [5, 10, 15, 20, 30, 45, 60];
export const FINAL_OPTIONS = [0, 3, 5, 7, 10, 14];
export const LIMITS = Object.freeze({
  minutes: [5, 240], newPerDay: [1, 200], reviewCap: [0, 999], quizPerDay: [0, 200], errorsPerDay: [0, 100],
  focusPerDay: [0, 100], finalPerDay: [0, 300], finalDays: [0, 60],
});

/* ------------------------------ 每日任務種類 ------------------------------ */
export const TASKS = Object.freeze([
  { key: 'review', label: '今日智慧間隔複習', short: '智慧複習', icon: 'refresh', unit: '個字義', desc: '依 FSRS 排程今天到期(含逾期)的字義；只有正式評價才算完成，跳過或加練不會改變排程。' },
  { key: 'new', label: '今日新字義學習', labelPlan: '今日加強字義', short: '新字義', shortPlan: '加強', icon: 'cards', unit: '個字義', desc: '完成第一輪學習(單字卡任一評價、智慧複習評價或在字庫標記熟悉度)。完成第一輪不代表已經熟練。' },
  { key: 'errors', label: '今日錯題加強', short: '錯題', icon: 'flag', unit: '個字義', desc: '錯題本中的字義在今天重新作答(答對或答錯都算練習；改善與否由錯題本判定)。' },
  { key: 'quiz', label: '今日自我測驗', short: '測驗', icon: 'target', unit: '題', desc: '在自我測驗作答的題數(未作答不算)。測驗答對不會讓字義變成已熟練。' },
  { key: 'original', label: '今日一般字義複習', short: '一般字義', icon: 'book', unit: '個字義', desc: '已學過的一般字義，以單字卡「一般字義」模式複習。' },
  { key: 'polysemy', label: '今日多義字練習', short: '多義字', icon: 'layers', unit: '個字義', desc: `有 ${MULTI_SENSE_MIN} 個以上字義的詞條，以「多重字義」模式比較各個字義。` },
  { key: 'fav', label: '今日收藏單字複習', short: '收藏', icon: 'star', unit: '個字義', desc: '妳收藏的字義或詞條，以單字卡複習。' },
  { key: 'final', label: '考前總複習重點', short: '總複習', icon: 'flag', unit: '個字義', desc: '考前總複習期間的每日重點清單：一般字義、高頻字、尚未熟練、曾答錯、反覆遺忘、易混淆多義字與收藏。' },
]);
export const TASK_BY_KEY = Object.fromEntries(TASKS.map(t => [t.key, t]));
export const FOCUS_KEYS = ['original', 'polysemy', 'fav'];
export function taskLabel(key, basis, short = false) {
  const t = TASK_BY_KEY[key];
  if (!t) return key;
  if (key === 'new' && basis === 'plan') return short ? t.shortPlan : t.labelPlan;
  return short ? t.short : t.label;
}

/* 主要學習方式(新字義／加強任務開啟哪一個功能) */
export const VIA = Object.freeze([
  { key: 'fc-en-zh', label: '單字卡(英翻中)' },
  { key: 'fc-original', label: '單字卡(一般字義)' },
  { key: 'fc-multi', label: '單字卡(多重字義)' },
  { key: 'srs', label: '智慧複習(四級評價，直接建立 FSRS 排程)' },
  { key: 'quiz', label: '自我測驗(重新作答)' },
]);
export const VIA_KEYS = VIA.map(v => v.key);

/* ------------------------------ 範圍條件 ------------------------------ */
export const WORD_TYPES = Object.freeze([
  { key: 'word', label: '單字', test: e => e.type === 'word' },
  { key: 'phrase', label: '片語', test: e => e.type === 'phrase' },
  { key: 'multi', label: '多義字', test: e => (e.senses || []).length >= MULTI_SENSE_MIN },
]);
export const PERSONAL = Object.freeze([
  { key: 'fav', label: '收藏單字' },
  { key: 'wrong', label: '個人錯題' },
  { key: 'leech', label: '反覆遺忘字義' },
  { key: 'qlist', label: '測驗複習清單' },
  { key: 'library', label: '目前字庫篩選結果' },
  { key: 'weak', label: '弱點推薦清單' },
  { key: 'wlist', label: '我的單字本' },   // Phase 8：自訂單字本、智慧單字本或標籤(criteria.wordListKey)
]);
export function defaultCriteria() {
  return { years: [], parts: [], kinds: 'all', wordTypes: [], highFreq: false, levels: [], personal: [], listId: null, weakKey: null, wordListKey: null, excludeMastered: true };
}
const arr = (v, ok) => (Array.isArray(v) ? [...new Set(v.filter(ok))] : []);
export function sanitizeCriteria(c) {
  const d = defaultCriteria();
  if (!c || typeof c !== 'object') return d;
  return {
    years: arr(c.years, y => Number.isInteger(y) && y >= 100 && y <= 200).sort(),
    parts: arr(c.parts, p => typeof p === 'string' && /^[a-z]{2,16}$/.test(p)),
    kinds: ['all', 'original', 'extended'].includes(c.kinds) ? c.kinds : d.kinds,
    wordTypes: arr(c.wordTypes, k => WORD_TYPES.some(w => w.key === k)),
    highFreq: !!c.highFreq,
    levels: arr(c.levels, l => Number.isInteger(l) && l >= 0 && l <= 4).sort(),
    personal: arr(c.personal, k => PERSONAL.some(p => p.key === k)),
    listId: typeof c.listId === 'string' ? c.listId.slice(0, 80) : null,
    weakKey: typeof c.weakKey === 'string' && /^[a-z-]{2,24}$/.test(c.weakKey) ? c.weakKey : null,
    wordListKey: typeof c.wordListKey === 'string' && /^(L[A-Z0-9]{6,24}|smart:[a-z]{2,12}|tag:T(-[a-z]{2,12}|[A-Z0-9]{6,24}))$/.test(c.wordListKey) ? c.wordListKey : null,
    excludeMastered: c.excludeMastered !== false,
  };
}

/*
  依條件挑出字義(字義為單位；各類條件之間為「且」，同一類的多個選項為「任一」)。
  ctx：{ level(sid), senseFav(sid), entryFav(eid), wrong:Set, leech:Set, qlist:Set|null, library:Set|null, weak:Set|null, wlist:Set|null }
  回傳 { senseIds(依字庫順序), entries, senses, excludedMastered }
*/
export function computeScope(data, criteria, ctx) {
  const c = sanitizeCriteria(criteria);
  const Y = c.years.length ? new Set(c.years) : null;
  const P = c.parts.length ? new Set(c.parts) : null;
  const L = c.levels.length ? new Set(c.levels) : null;
  const WT = c.wordTypes.length ? WORD_TYPES.filter(w => c.wordTypes.includes(w.key)) : null;
  const out = [];
  const entries = new Set();
  let excludedMastered = 0;
  for (const e of data.entries) {
    if (WT && !WT.some(w => w.test(e))) continue;
    if (c.highFreq && !((e._ && e._.years ? e._.years.length : 0) >= HIGH_FREQ_YEARS)) continue;
    for (const s of e.senses || []) {
      if (Y && !Y.has(s._.year)) continue;
      if (P && !P.has(s._.part)) continue;
      if (c.kinds !== 'all' && s.kind !== c.kinds) continue;
      const lv = ctx.level(s.senseId);
      if (L && !L.has(lv)) continue;
      if (c.personal.length) {
        const hit = c.personal.some(k =>
          (k === 'fav' && (ctx.senseFav(s.senseId) || ctx.entryFav(e.entryId)))
          || (k === 'wrong' && ctx.wrong && ctx.wrong.has(s.senseId))
          || (k === 'leech' && ctx.leech && ctx.leech.has(s.senseId))
          || (k === 'qlist' && ctx.qlist && ctx.qlist.has(s.senseId))
          || (k === 'library' && ctx.library && ctx.library.has(s.senseId))
          || (k === 'weak' && ctx.weak && ctx.weak.has(s.senseId))
          || (k === 'wlist' && ctx.wlist && ctx.wlist.has(s.senseId)));
        if (!hit) continue;
      }
      if (c.excludeMastered && lv === 4) { excludedMastered++; continue; }
      out.push(s.senseId);
      entries.add(e.entryId);
    }
  }
  return { senseIds: out, entries: entries.size, senses: out.length, excludedMastered };
}

/* ------------------------------ 日期 ------------------------------ */
export const keyToIdx = k => (KEY_RE.test(String(k || '')) ? indexOfDayKey(k) : null);
export const idxToKey = i => dayKeyOfIndex(i);
/* 臺灣日序號的星期(0＝星期日)；1970-01-01 是星期四 */
export const weekdayOf = i => (((i + 4) % 7) + 7) % 7;
export const WEEKDAY_LABEL = ['日', '一', '二', '三', '四', '五', '六'];
export function validKey(k) {
  if (!KEY_RE.test(String(k || ''))) return false;
  const i = indexOfDayKey(k);
  return i != null && idxToKey(i) === k; // 排除 2027-02-30 之類不存在的日期
}
export function addDays(key, n) { const i = keyToIdx(key); return i == null ? null : idxToKey(i + n); }

/* ------------------------------ 計畫紀錄 ------------------------------ */
export function newPlanId(now = Date.now()) {
  return 'P' + now.toString(36).toUpperCase() + Math.random().toString(36).slice(2, 7).toUpperCase();
}
const int = (v, [lo, hi], d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : d);
const numOrNull = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

export function defaultLoad(mode = 'normal') {
  const m = MODE_BY_KEY[mode] && MODE_BY_KEY[mode].load ? MODE_BY_KEY[mode] : MODE_BY_KEY.normal;
  return { ...m.load, weekdays: [0, 1, 2, 3, 4, 5, 6], restDays: [], pauses: [] };
}
export function defaultTasks() { return { review: true, new: true, quiz: true, errors: true, original: false, polysemy: false, fav: false }; }

export function sanitizeLoad(l, mode) {
  const d = defaultLoad(mode);
  if (!l || typeof l !== 'object') return d;
  const pauses = (Array.isArray(l.pauses) ? l.pauses : []).filter(p => p && validKey(p.from) && (p.to == null || validKey(p.to)))
    .map(p => ({ from: p.from, to: p.to == null ? null : p.to, auto: !!p.auto }))
    .filter(p => p.to == null || keyToIdx(p.to) >= keyToIdx(p.from)).slice(0, 60);
  return {
    minutes: int(l.minutes, LIMITS.minutes, d.minutes),
    newPerDay: int(l.newPerDay, LIMITS.newPerDay, d.newPerDay),
    reviewCap: int(l.reviewCap, LIMITS.reviewCap, d.reviewCap),
    quizPerDay: int(l.quizPerDay, LIMITS.quizPerDay, d.quizPerDay),
    errorsPerDay: int(l.errorsPerDay, LIMITS.errorsPerDay, d.errorsPerDay),
    focusPerDay: int(l.focusPerDay, LIMITS.focusPerDay, d.focusPerDay),
    finalPerDay: int(l.finalPerDay, LIMITS.finalPerDay, d.finalPerDay),
    weekdays: (() => { const w = arr(l.weekdays, x => Number.isInteger(x) && x >= 0 && x <= 6).sort(); return w.length ? w : d.weekdays; })(),
    restDays: arr(l.restDays, validKey).sort().slice(0, 400),
    pauses,
  };
}

/*
  正規化計畫紀錄；不合格回傳 null。所有外部資料(匯入檔、其他分頁、舊版本)都經過這裡。
*/
export function sanitizePlan(p) {
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !ID_RE.test(p.id)) return null;
  const goal = GOAL_BY_KEY[p.goal] ? p.goal : 'custom';
  const mode = MODE_BY_KEY[p.mode] ? p.mode : 'custom';
  const dates = p.dates && typeof p.dates === 'object' ? p.dates : {};
  if (!validKey(dates.start) || !validKey(dates.end) || keyToIdx(dates.end) < keyToIdx(dates.start)) return null;
  const senseIds = arr(p.senseIds, x => typeof x === 'string' && SENSE_RE.test(x));
  const tasks = { ...defaultTasks() };
  if (p.tasks && typeof p.tasks === 'object') Object.keys(tasks).forEach(k => { if (k in p.tasks) tasks[k] = !!p.tasks[k]; });
  const base = p.baseline && typeof p.baseline === 'object' ? p.baseline : {};
  const levels = typeof base.levels === 'string' && /^[0-4]*$/.test(base.levels) && base.levels.length === senseIds.length ? base.levels : null;
  const prio = p.priority && typeof p.priority === 'object' ? p.priority : {};
  const span = keyToIdx(dates.end) - keyToIdx(dates.start) + 1;
  return {
    id: p.id, v: PLAN_VERSION, rev: int(p.rev, [0, 1e9], 0),
    name: str(p.name, 40).trim() || (GOAL_BY_KEY[goal] || {}).label || '學習計畫',
    goal, goalNote: str(p.goalNote, 120),
    basis: p.basis === 'plan' ? 'plan' : p.basis === 'ever' ? 'ever' : (GOAL_BY_KEY[goal].basis || 'ever'),
    mode,
    criteria: sanitizeCriteria(p.criteria),
    senseIds,
    baseline: { at: numOrNull(base.at), levels, counts: base.counts && typeof base.counts === 'object' ? { ...base.counts } : null },
    dates: {
      start: dates.start, end: dates.end,
      examDate: validKey(dates.examDate) ? dates.examDate : null,
      examId: typeof dates.examId === 'string' ? dates.examId.slice(0, 40) : null,
      finalDays: Math.min(int(dates.finalDays, LIMITS.finalDays, 0), Math.max(0, span - 1)),
    },
    load: sanitizeLoad(p.load, mode),
    tasks,
    via: VIA_KEYS.includes(p.via) ? p.via : 'fc-en-zh',
    priority: { original: !!prio.original, highFreq: !!prio.highFreq, weak: !!prio.weak },
    rebalance: p.rebalance === 'fixed' ? 'fixed' : 'auto',
    finalAllowNew: !!p.finalAllowNew,
    reminders: p.reminders !== false,
    status: ['active', 'paused', 'completed', 'archived'].includes(p.status) ? p.status : 'active',
    statusBefore: ['active', 'paused', 'completed'].includes(p.statusBefore) ? p.statusBefore : null,
    pausedAt: numOrNull(p.pausedAt), completedAt: numOrNull(p.completedAt), archivedAt: numOrNull(p.archivedAt),
    createdAt: numOrNull(p.createdAt) || 0, updatedAt: numOrNull(p.updatedAt) || 0,
    history: (Array.isArray(p.history) ? p.history : []).filter(h => h && Number.isFinite(Number(h.at)) && typeof h.type === 'string')
      .map(h => ({ at: Number(h.at), type: h.type.slice(0, 24), note: str(h.note, 200) })).slice(-HISTORY_MAX),
    completion: p.completion && typeof p.completion === 'object' ? p.completion : null,
  };
}

/* 計畫的天數與各期間 */
export function planSpan(plan) {
  const s = keyToIdx(plan.dates.start), e = keyToIdx(plan.dates.end);
  const fd = Math.max(0, Math.min(plan.dates.finalDays || 0, e - s));
  return { s, e, finalStart: e - fd + 1, learnEnd: e - fd, finalDays: fd, total: e - s + 1 };
}

/*
  某一天在計畫中的類型：
  before(尚未開始)｜after(已結束)｜paused(暫停)｜rest(休息日：非每週學習日或自訂休息日)｜study(學習期)｜final(考前總複習期)
*/
export function dayType(plan, i, span = planSpan(plan)) {
  if (i < span.s) return 'before';
  if (i > span.e) return 'after';
  const key = idxToKey(i);
  for (const p of plan.load.pauses) {
    const f = keyToIdx(p.from), t = p.to == null ? Infinity : keyToIdx(p.to);
    if (i >= f && i <= t) return 'paused';
  }
  if (!plan.load.weekdays.includes(weekdayOf(i)) || plan.load.restDays.includes(key)) return 'rest';
  return i >= span.finalStart ? 'final' : 'study';
}
export const DAY_TYPE_LABEL = { before: '計畫尚未開始', after: '計畫期間外', paused: '暫停', rest: '休息日', study: '學習日', final: '考前總複習' };

/* 期間內的有效日數(types 為要計算的類型) */
export function countDays(plan, from, to, types = ['study'], span = planSpan(plan)) {
  let n = 0;
  for (let i = Math.max(from, span.s); i <= Math.min(to, span.e); i++) if (types.includes(dayType(plan, i, span))) n++;
  return n;
}

/* 依目標產生預設設定(建立精靈的起點；全部可在精靈中修改) */
export function goalDefaults(goal, todayIdx, exam) {
  const g = GOAL_BY_KEY[goal] ? goal : 'custom';
  const criteria = defaultCriteria();
  const tasks = defaultTasks();
  let via = 'fc-en-zh', mode = 'normal', finalDays = 0, endIdx = todayIdx + 59, examDate = null, examId = null;
  if (g === 'gsat') {
    criteria.kinds = 'original';
    if (exam) { examDate = exam.start; examId = exam.id; endIdx = Math.max(todayIdx + 1, keyToIdx(exam.start) - 1); finalDays = 7; }
    else finalDays = 7;
  }
  if (g === 'year') criteria.years = [1];
  if (g === 'weak') { criteria.levels = [1, 2]; criteria.personal = []; endIdx = todayIdx + 20; tasks.quiz = false; }
  if (g === 'polysemy') { criteria.wordTypes = ['multi']; via = 'fc-multi'; endIdx = todayIdx + 29; tasks.polysemy = false; }
  if (g === 'errors') { criteria.personal = ['wrong']; criteria.excludeMastered = false; via = 'quiz'; tasks.errors = false; tasks.quiz = false; endIdx = todayIdx + 13; mode = 'light'; }
  if (g === 'fav') { criteria.personal = ['fav']; criteria.excludeMastered = false; endIdx = todayIdx + 13; mode = 'light'; }
  if (endIdx - todayIdx > MAX_PLAN_DAYS - 1) endIdx = todayIdx + MAX_PLAN_DAYS - 1;
  if (finalDays > endIdx - todayIdx) finalDays = Math.max(0, Math.floor((endIdx - todayIdx) / 4));
  return {
    goal: g, name: GOAL_BY_KEY[g].label, basis: GOAL_BY_KEY[g].basis, mode, criteria, tasks, via,
    priority: mode === 'sprint' ? { ...MODE_BY_KEY.sprint.priority } : { original: g === 'gsat', highFreq: false, weak: false },
    dates: { start: idxToKey(todayIdx), end: idxToKey(endIdx), examDate, examId, finalDays },
    load: defaultLoad(mode), rebalance: 'auto', finalAllowNew: false, reminders: true,
  };
}

/* 套用預設模式：只改模式帶來的數值，學習日、休息日、暫停日期保留 */
export function applyMode(draft, modeKey) {
  const m = MODE_BY_KEY[modeKey];
  if (!m) return draft;
  const next = { ...draft, mode: modeKey };
  if (m.load) next.load = { ...draft.load, ...m.load };
  if (m.tasks) next.tasks = { ...draft.tasks, ...m.tasks };
  if (m.priority) next.priority = { ...m.priority };
  else if (modeKey !== 'custom' && draft.mode === 'sprint') next.priority = { original: draft.goal === 'gsat', highFreq: false, weak: false };
  return next;
}

/* 基準熟悉度(建立計畫當下)：與 senseIds 同順序的數字字串，供完成報告計算熟悉度變化 */
export function baselineOf(senseIds, level, now) {
  const levels = senseIds.map(sid => String(level(sid) || 0)).join('');
  const counts = [0, 0, 0, 0, 0];
  for (const ch of levels) counts[Number(ch)]++;
  return { at: now, levels, counts: { levels: counts, senses: senseIds.length } };
}

/* 編輯紀錄(只保留最近 200 筆)；不記錄任何學習結果，只記錄計畫本身的變更 */
export function withHistory(plan, type, note, now = Date.now()) {
  const h = (plan.history || []).concat([{ at: now, type, note: String(note || '').slice(0, 200) }]);
  return { ...plan, history: h.slice(-HISTORY_MAX) };
}
