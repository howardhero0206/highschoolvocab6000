/* ==========================================================================
   智慧複習的資料模型與規則(Phase 4)— 純計算，不讀寫儲存空間、不操作畫面，可在 Node 中測試。

   一、三種資料分開管理
     1. 主觀熟悉度：senseStates.level(0～4，學生自己的判斷，字庫與總覽顯示這個值)
     2. 作答事件：reviewLogs(只增加；單字卡 source:'flashcards'、智慧複習 source:'srs')
     3. 複習排程：reviewStates(每個字義一筆，由「排程事件」依時間順序重播 FSRS 得到，可隨時由事件重建)
     Phase 5 的正式測驗結果另存 quizResults，不會寫入熟悉度或排程(見 evidence.js)。

   二、排程事件(決定 FSRS 記憶狀態的事件)
     a. 智慧複習的正式評價(source:'srs' 且 practice 不為 true)
     b. 「起始資料」：字義第一次智慧複習「之前」的單字卡紀錄中，符合下列條件者(SEED_RULES)：
        - 已翻到背面看過答案(flipped:true)
        - 評價為「不會」→ Again、或「會」→ Good(兩者語意與 FSRS 相同：無法回想／能回想)
        - 「不確定」語意介於忘記與困難回想之間、「已熟練」是手動標記而非回想，兩者都不轉換
        - 聽音拼字評為「會」但拼字錯誤(correct:false)時不轉換
        - 同一輪單字卡中重新評價同一字義時，只取最後一次(避免重複計算)
        字義一旦有智慧複習的正式評價，之後的單字卡練習只算自由練習，不再影響排程。
     考前衝刺中「尚未到期且記得」的評價為加練(practice:true)：記錄作答與熟悉度，但不改變排程。
   ========================================================================== */
import * as F from './fsrs.js';
import { dayIndex, dayStartOfIndex, DAY, MINUTE } from './time.js';

export const STATE_VERSION = 1;
export const RATINGS = ['again', 'hard', 'good', 'easy'];
export const RATING_UI = [
  { key: 'again', en: 'Again', zh: '忘記了', num: '1', desc: '想不起來，或想到的意思不對。' },
  { key: 'hard', en: 'Hard', zh: '有點困難', num: '2', desc: '想了一下才想起來，但最後答對了。' },
  { key: 'good', en: 'Good', zh: '記得', num: '3', desc: '稍微思考後正確想起來。' },
  { key: 'easy', en: 'Easy', zh: '很熟悉', num: '4', desc: '一看到就立刻知道，完全不費力。' },
];
export const RATING_LABEL = Object.fromEntries(RATING_UI.map(r => [r.key, `${r.en}｜${r.zh}`]));
export const STATUS_LABEL = { new: '尚未學習', learning: '學習中', review: '複習中', relearning: '重新學習' };

/* 判定門檻(介面上的說明也引用這些值) */
export const RULE = Object.freeze({
  leechTotal: 3,        // 反覆忘記：累計 3 個不同的日子忘記
  leechRecent: 2,       // 或最近 14 天內有 2 天忘記(同一天多次只算一次)
  leechWindowDays: 14,
  staleDays: 30,        // 久未複習：超過 30 天沒有複習或標記
  masteredStability: 21,// 記憶穩定度達 21 天視為曾經熟練(用於「再次遺忘」與自動升級)
  promoteStreak: 3,     // 自動升為已熟練：連續成功回想 3 次以上
  learnAheadMin: 20,    // 學習中的字義可提前 20 分鐘出現
  multiSenseMin: 3,
  highFreqYears: 2,
});

/* ------------------------------ 起始資料(單字卡紀錄轉換) ------------------------------ */
export const SEED_RULES = [
  '只採用已翻到背面看過答案的單字卡評價(flipped)。',
  '「不會」轉換為 Again、「會」轉換為 Good；「不確定」與「標記已熟練」語意不同，不轉換。',
  '聽音拼字評為「會」但拼錯時不轉換。',
  '同一輪單字卡重新評價同一字義時，只採用最後一次。',
  '字義第一次智慧複習之後的單字卡練習屬於自由練習，不再影響排程。',
];
export function seedRatingOf(log) {
  if (!log || log.source !== 'flashcards' || !log.flipped) return null;
  if (log.rating === 'again') return 'again';
  if (log.rating === 'good') {
    if (log.mode === 'listen-spell' && log.correct === false) return null;
    return 'good';
  }
  return null;
}
/* 由一個字義的全部紀錄取得排程事件(已排序) */
export function scheduleEvents(logs) {
  const srs = [];
  const flash = [];
  (logs || []).forEach(l => {
    if (!l) return;
    if (l.source === 'srs') { if (!l.practice && RATINGS.includes(l.rating)) srs.push(l); }
    else if (l.source === 'flashcards') flash.push(l);
  });
  const byTime = (a, b) => (a.at - b.at) || (a.logId < b.logId ? -1 : a.logId > b.logId ? 1 : 0);
  srs.sort(byTime);
  const firstSrs = srs.length ? srs[0].at : Infinity;
  const last = new Map();
  flash.forEach(l => {
    if (l.at >= firstSrs) return;
    const r = seedRatingOf(l);
    if (!r) return;
    const k = (l.sessionId || l.logId) + '|' + l.senseId;
    const cur = last.get(k);
    if (!cur || l.at > cur.at || (l.at === cur.at && l.logId > cur.logId)) last.set(k, l);
  });
  const seeds = [...last.values()].map(l => ({ at: l.at, rating: seedRatingOf(l), logId: l.logId, seed: true, levelBefore: l.levelBefore }));
  return seeds.sort(byTime).concat(srs.map(l => ({ at: l.at, rating: l.rating, logId: l.logId, seed: false, levelBefore: l.levelBefore })));
}

/* ------------------------------ 重播 → 字義排程狀態 ------------------------------ */
export function statusOf(mem) { return mem ? (F.STATE_KEY[mem.st] || 'new') : 'new'; }

/*
  依事件重播 FSRS。回傳 reviewStates 的一筆紀錄；沒有任何排程事件時回傳 null(＝尚未學習)。
  counters：reviews 累計複習次數、successes 回想成功(Hard／Good／Easy)、failures 回想失敗(Again)、
  lapses 遺忘次數(已進入長期複習後又忘記，FSRS 定義)、streak 連續成功回想次數、lastRating 最近一次評價
*/
export function blankState(senseId, entryId) {
  return {
    senseId, entryId: entryId || '', v: STATE_VERSION, algo: F.ALGO_ID, paramsId: F.PARAMS_ID,
    mem: null, due: null, status: 'new',
    firstReviewAt: null, lastReviewAt: null, intervalDays: 0,
    reviews: 0, successes: 0, failures: 0, lapses: 0, streak: 0, lastRating: null,
    seeded: 0, peakS: 0, relapsed: false,
    basis: { n: 0, lastLogId: null, lastAt: null },
  };
}
export function replay(senseId, entryId, events) {
  if (!events || !events.length) return null;
  let mem = null;
  const st = blankState(senseId, entryId);
  events.forEach(ev => {
    const sBefore = mem ? mem.s : 0;
    const r = F.review(mem, senseId, ev.rating, ev.at);
    mem = r.mem;
    st.reviews++;
    if (ev.rating === 'again') {
      st.failures++; st.streak = 0;
      if ((sBefore >= RULE.masteredStability) || ev.levelBefore === 4) st.relapsed = true;
    } else { st.successes++; st.streak++; }
    if (ev.seed) st.seeded++;
    st.lastRating = ev.rating;
    if (!st.firstReviewAt) st.firstReviewAt = r.at;
    st.lastReviewAt = r.at;
    st.peakS = Math.max(st.peakS, mem.s);
    st.basis = { n: st.basis.n + 1, lastLogId: ev.logId, lastAt: ev.at };
  });
  st.mem = mem;
  st.due = mem.due;
  st.status = statusOf(mem);
  st.lapses = mem.lapses;
  st.intervalDays = mem.st === F.STATE.REVIEW ? mem.sd : Math.max(0, (mem.due - (mem.lr || mem.due)) / DAY);
  return st;
}

/* 在既有狀態上加入一次正式評價(與重播結果相同，供即時使用) */
export function applyReview(state, senseId, entryId, rating, at, levelBefore) {
  const mem = state ? state.mem : null;
  const sBefore = mem ? mem.s : 0;
  const r = F.review(mem, senseId, rating, at);
  const st = state ? JSON.parse(JSON.stringify(state)) : blankState(senseId, entryId);
  st.mem = r.mem;
  st.reviews++;
  if (rating === 'again') {
    st.failures++; st.streak = 0;
    if (sBefore >= RULE.masteredStability || levelBefore === 4) st.relapsed = true;
  } else { st.successes++; st.streak++; }
  st.lastRating = rating;
  if (!st.firstReviewAt) st.firstReviewAt = r.at;
  st.lastReviewAt = r.at;
  st.peakS = Math.max(st.peakS || 0, r.mem.s);
  st.due = r.mem.due;
  st.status = statusOf(r.mem);
  st.lapses = r.mem.lapses;
  st.intervalDays = r.mem.st === F.STATE.REVIEW ? r.mem.sd : Math.max(0, (r.mem.due - (r.mem.lr || r.mem.due)) / DAY);
  return { state: st, review: r };
}

/* 兩筆狀態是否代表相同的排程(比較記憶狀態與次數，忽略 updatedAt) */
export function sameState(a, b) {
  if (!a || !b) return !a && !b;
  const keys = ['due', 'reviews', 'successes', 'failures', 'lapses', 'streak', 'lastRating', 'firstReviewAt', 'lastReviewAt', 'seeded'];
  if (keys.some(k => a[k] !== b[k])) return false;
  const ma = a.mem || {}, mb = b.mem || {};
  return ['due', 'st', 'reps', 'lapses', 'lr', 'ls', 'sd'].every(k => ma[k] === mb[k])
    && Math.abs((ma.s || 0) - (mb.s || 0)) < 1e-9 && Math.abs((ma.d || 0) - (mb.d || 0)) < 1e-9;
}
/* 哪一筆狀態的依據較完整(事件較新、較多) */
export function richer(a, b) {
  if (!a) return b; if (!b) return a;
  const la = (a.basis && a.basis.lastAt) || a.lastReviewAt || 0, lb = (b.basis && b.basis.lastAt) || b.lastReviewAt || 0;
  if (la !== lb) return la > lb ? a : b;
  return (a.reviews || 0) >= (b.reviews || 0) ? a : b;
}

/* ------------------------------ 熟悉度連動規則 ------------------------------ */
/*
  智慧複習評價 → 主觀熟悉度(senseStates.level)。遵守 Howard 確認的學習邏輯規範：
  - Again(忘記了)：一律為 1 不熟悉(已熟練也降為 1)。
  - Hard(有點困難，但答對)：0～2 → 2 模糊印象；3 維持 3；4 已熟練 → 3 大致熟悉(有困難代表尚未完全熟練，適度降一級)。
  - Good／Easy(記得／很熟悉)：0～2 → 3 大致熟悉；4 維持 4；
    3 → 4 只在「多次紀錄」支持時才自動升級：本次之後連續成功回想 ≥ 3 次、記憶穩定度 ≥ 21 天、且已進入長期複習。
    一次正確回想不會直接變成已熟練。(Howard 2026-12-10 確認)
  - 「成功回想」只指學生自己的評價(智慧複習 Hard／Good／Easy、轉換的單字卡「會」)；Phase 5 正式測驗答對不計入，
    測驗正確率另外保存(quizResults，見 evidence.js)。
  - 學生隨時可以在字庫、我的單字本、單字卡手動調整熟悉度：手動調整不改變排程；下一次評價時以調整後的熟悉度為起點套用上述規則。
*/
export const LEVEL_RULES = [
  'Again(忘記了)→ 不熟悉(已熟練也會降為不熟悉)',
  'Hard(有點困難)→ 未學習／不熟悉／模糊印象改為「模糊印象」；大致熟悉維持；已熟練降為「大致熟悉」',
  'Good、Easy(記得、很熟悉)→ 未學習／不熟悉／模糊印象改為「大致熟悉」；已熟練維持「已熟練」',
  `大致熟悉 → 已熟練：只在連續成功回想 ${RULE.promoteStreak} 次以上、記憶穩定度達 ${RULE.masteredStability} 天，且已進入長期複習時自動升級；一次正確回想不會直接升為已熟練`,
  '「成功回想」是妳自己的評價(Hard、Good、Easy)，和之後自我測驗的答對分開計算；測驗答對不會讓字義升為已熟練',
  '只更新被評價的那一個字義；同一詞條的其他字義(包含熟字僻義)不受影響',
  '妳隨時可以在字庫、我的單字本或單字卡手動調整熟悉度；手動調整不會改變複習排程，下一次評價時從調整後的熟悉度開始計算',
];
export function levelAfter(rating, before, ctx = {}) {
  const lb = Number.isInteger(before) ? before : 0;
  if (rating === 'again') return 1;
  if (rating === 'hard') return lb === 4 ? 3 : Math.max(2, Math.min(lb, 3));
  if (rating === 'good' || rating === 'easy') {
    if (lb === 4) return 4;
    if (lb === 3 && (ctx.streak || 0) >= RULE.promoteStreak && (ctx.stability || 0) >= RULE.masteredStability && ctx.status === 'review') return 4;
    return 3;
  }
  return lb;
}

/* ------------------------------ 分類 ------------------------------ */
export function isAvailable(state, now) {
  if (!state || !state.mem) return false;
  const today = dayIndex(now);
  if (state.status === 'review') return dayIndex(state.due) <= today;
  return state.due <= now + RULE.learnAheadMin * MINUTE || dayIndex(state.due) < today;
}
export function dueBucket(state, now) {
  if (!state || !state.mem) return null;
  const di = dayIndex(state.due), t = dayIndex(now);
  if (di < t) return 'overdue';
  if (di === t) return 'today';
  return 'later';
}

/*
  從全部紀錄計算每個字義「忘記的日數」(智慧複習 Again＋單字卡「不會」)與「曾熟練後忘記」。
  同一天(臺灣時間)多次忘記只算一天，避免學習中的短期重練讓字義被誤判為反覆忘記。
  total＝累計忘記的日數；recent＝最近 14 天內忘記的日數；relapsed＝熟悉度為「已熟練」時忘記過。
*/
export function forgetStats(logs, now) {
  const map = new Map();
  const since = now - RULE.leechWindowDays * DAY;
  (logs || []).forEach(l => {
    if (!l || l.rating !== 'again') return;
    let m = map.get(l.senseId);
    if (!m) { m = { total: 0, recent: 0, relapsed: false, days: new Set(), recentDays: new Set() }; map.set(l.senseId, m); }
    const d = dayIndex(l.at);
    if (!m.days.has(d)) { m.days.add(d); m.total++; }
    if (l.at >= since && !m.recentDays.has(d)) { m.recentDays.add(d); m.recent++; }
    if (l.levelBefore === 4) m.relapsed = true;
  });
  return map;
}
export function isLeech(fs) { return !!fs && (fs.total >= RULE.leechTotal || fs.recent >= RULE.leechRecent); }

/* ------------------------------ 14 個智慧清單 ------------------------------ */
/*
  ctx：{ data, now, state(sid), level(sid), fav(sid, eid), forget(sid), lastActivity(sid), inScope(s, e) }
  每個清單都以「字義」為單位計算；同一字義可同時出現在多個清單，但每日任務與統計只算一次。
*/
export const LISTS = [
  { key: 'due-today', title: '今日到期複習', icon: 'clock', rule: '下次複習日期是今天(臺灣時間)的字義。',
    test: (c, s) => dueBucket(c.state(s.senseId), c.now) === 'today' },
  { key: 'overdue', title: '已逾期複習', icon: 'info', rule: '下次複習日期已經過去、還沒複習的字義；不會因為跨日而消失。',
    test: (c, s) => dueBucket(c.state(s.senseId), c.now) === 'overdue' },
  { key: 'new', title: '尚未學習的單字', icon: 'shuffle', rule: '還沒有任何複習排程的字義(單純瀏覽不算學習)。',
    test: (c, s) => !c.state(s.senseId) },
  { key: 'learning', title: '正在學習的字義', icon: 'refresh', rule: '剛學會或剛忘記、仍在分鐘級短期練習中的字義(學習中、重新學習)。',
    test: (c, s) => { const st = c.state(s.senseId); return !!st && (st.status === 'learning' || st.status === 'relearning'); } },
  { key: 'weak', title: '不熟悉的字義', icon: 'target', rule: '熟悉度為「不熟悉」的字義。',
    test: (c, s) => c.level(s.senseId) === 1 },
  { key: 'vague', title: '模糊印象的字義', icon: 'eye', rule: '熟悉度為「模糊印象」的字義。',
    test: (c, s) => c.level(s.senseId) === 2 },
  { key: 'leech', title: '反覆忘記的字義', icon: 'undo', rule: `累計在 ${RULE.leechTotal} 個不同的日子忘記(Again／單字卡「不會」)，或最近 ${RULE.leechWindowDays} 天內有 ${RULE.leechRecent} 天忘記；同一天多次忘記只算一次。`,
    test: (c, s) => isLeech(c.forget(s.senseId)) },
  { key: 'stale', title: '久未複習的單字', icon: 'calendar', rule: `已學習過，但超過 ${RULE.staleDays} 天沒有複習或標記熟悉度的字義。`,
    test: (c, s) => { const t = c.lastActivity(s.senseId); return !!t && c.now - t >= RULE.staleDays * DAY; } },
  { key: 'relapsed', title: '曾經熟練但再次遺忘', icon: 'layers', rule: `曾標記為「已熟練」或記憶穩定度達 ${RULE.masteredStability} 天，之後又忘記的字義。`,
    test: (c, s) => { const st = c.state(s.senseId); const f = c.forget(s.senseId); return !!(st && st.relapsed) || !!(f && f.relapsed); } },
  { key: 'fav', title: '個人收藏重點複習', icon: 'star', rule: '個別收藏的字義，以及收藏詞條的全部字義。',
    test: (c, s, e) => c.fav(s.senseId, e.entryId) },
  { key: 'original', title: '一般字義優先', icon: 'target', rule: '各詞條的「一般字義」(不含熟字僻義)。',
    test: (c, s) => s.kind === 'original' },
  { key: 'highfreq', title: '歷屆高頻單字複習', icon: 'chart', rule: `依歷屆學測對照資料，出現在 ${RULE.highFreqYears} 個以上學年度的詞條 (全部字義)。對照資料建置中，目前沒有符合的詞條。`,
    test: (c, s, e) => (e._ && e._.years ? e._.years.length : 0) >= RULE.highFreqYears },
  { key: 'polysemy', title: '多義字及多詞性加強', icon: 'layers', rule: `有 ${RULE.multiSenseMin} 個以上字義，或同時有兩種以上詞性的詞條。`,
    test: (c, s, e) => (e.senses || []).length >= RULE.multiSenseMin || !!(e._ && e._.multiPos) },
  { key: 'custom', title: '自訂複習範圍', icon: 'filter', rule: '自行選擇級別、字義類型、熟悉度與排程狀態。', custom: true,
    test: () => true },
];
export const LIST_BY_KEY = Object.fromEntries(LISTS.map(l => [l.key, l]));

export function listMembers(listKey, ctx, extra) {
  const def = LIST_BY_KEY[listKey];
  if (!def) return [];
  const out = [];
  ctx.data.entries.forEach(e => (e.senses || []).forEach(s => {
    if (extra && !extra(s, e)) return;
    if (def.test(ctx, s, e)) out.push(s.senseId);
  }));
  return out;
}

/* ------------------------------ 每日優先順序 ------------------------------ */
export function reviewPriority(st, s, e, ctx, settings) {
  const now = ctx.now;
  const over = Math.max(0, now - st.due) / DAY;
  const R = F.retrievability(st.mem, now);
  let score = Math.min(4, over / Math.max(1, st.intervalDays || 1)) * 2 + (R == null ? 0.5 : (1 - R) * 3);
  if (settings.prioOriginal && s.kind === 'original') score += 1;
  const lv = ctx.level(s.senseId);
  if (settings.prioWeak && (lv === 1 || lv === 2)) score += 1;
  if (settings.prioWeak && isLeech(ctx.forget(s.senseId))) score += 0.7;
  if (settings.prioHighFreq && (e._.years || []).length >= RULE.highFreqYears) score += 0.6;
  return score;
}
export function newPriority(s, e, ctx, settings) {
  const lv = ctx.level(s.senseId);
  let score = 0;
  if (settings.prioOriginal && s.kind === 'original') score += 2;
  if (settings.prioWeak && (lv === 1 || lv === 2)) score += 1.5;
  if (settings.prioHighFreq && (e._.years || []).length >= RULE.highFreqYears) score += 1;
  if (lv >= 3) score -= 3; // 已自評大致熟悉／已熟練的字義排在最後
  if (ctx.fav(s.senseId, e.entryId)) score += 0.3;
  return score;
}
function questionOrder(e) { const q = (e._ && e._.orderQ) || [9999, 9, 999, 0]; return q[0] * 1e9 + q[1] * 1e7 + q[2] * 1e3 + Math.min(999, q[3] / 100); }

/*
  避免同一詞條的字義連續出現(降低短期提示效應)：與前 gap 張同詞條時，往後找第一張不同詞條的卡片交換。
*/
export function spreadByEntry(ids, entryOf, gap = 2) {
  const a = ids.slice();
  for (let i = 1; i < a.length; i++) {
    const recent = new Set(a.slice(Math.max(0, i - gap), i).map(entryOf));
    if (!recent.has(entryOf(a[i]))) continue;
    for (let j = i + 1; j < a.length; j++) {
      if (!recent.has(entryOf(a[j]))) { const t = a[i]; a[i] = a[j]; a[j] = t; break; }
    }
  }
  return a;
}

/*
  今日任務：
    第 1 層：已逾期及今天到期的「複習中」字義(受每日複習上限限制)
    第 2 層：重新學習中的字義(已到時間或 20 分鐘內到期)
    第 3 層：學習中的字義(同上)
    第 4 層：新字義(每日新字義量扣除今天已學的新字義；可暫停或關閉自動加入)
  同一層內依逾期程度、記憶風險(FSRS 回想機率)、一般字義、個人弱點、高頻字調整順序。
  today：{ newDone, reviewDone }(今天已完成的新字義數、複習字義數，不重複計算)
*/
export function buildToday(ctx, settings, today, opts = {}) {
  const now = ctx.now;
  const tiers = { review: [], relearning: [], learning: [], fresh: [] };
  const later = { learning: 0, nextLearningDue: null };
  let outOfScopeDue = 0;
  ctx.data.entries.forEach(e => (e.senses || []).forEach(s => {
    const st = ctx.state(s.senseId);
    const inScope = ctx.inScope(s, e);
    if (!st) { if (inScope) tiers.fresh.push({ s, e, p: newPriority(s, e, ctx, settings) }); return; }
    if (!isAvailable(st, now)) {
      if ((st.status === 'learning' || st.status === 'relearning') && inScope) {
        later.learning++;
        if (!later.nextLearningDue || st.due < later.nextLearningDue) later.nextLearningDue = st.due;
      }
      return;
    }
    if (!inScope) { outOfScopeDue++; return; }
    if (st.status === 'review') tiers.review.push({ s, e, st, p: reviewPriority(st, s, e, ctx, settings) });
    else if (st.status === 'relearning') tiers.relearning.push({ s, e, st, p: -st.due });
    else tiers.learning.push({ s, e, st, p: -st.due });
  }));
  const byP = (a, b) => (b.p - a.p) || ((a.st ? a.st.due : 0) - (b.st ? b.st.due : 0)) || (a.s.senseId < b.s.senseId ? -1 : 1);
  tiers.review.sort(byP);
  tiers.relearning.sort(byP);
  tiers.learning.sort(byP);
  tiers.fresh.sort((a, b) => (b.p - a.p) || (questionOrder(a.e) - questionOrder(b.e)) || (a.s.slot || 0) - (b.s.slot || 0) || (a.s.senseId < b.s.senseId ? -1 : 1));

  const reviewCap = settings.reviewsPerDay > 0 ? Math.max(0, settings.reviewsPerDay - (today.reviewDone || 0)) : Infinity;
  const review = tiers.review.slice(0, reviewCap === Infinity ? undefined : reviewCap);
  const overLimit = tiers.review.length - review.length;
  const newPaused = !settings.autoNew || settings.pauseNewDay === dayIndex(now);
  const newCap = newPaused && !opts.forceNew ? 0 : Math.max(0, (opts.forceNew || settings.newPerDay) - (opts.forceNew ? 0 : (today.newDone || 0)));
  const fresh = tiers.fresh.slice(0, newCap);
  const entryOf = sid => ctx.entryOf(sid);
  const order = spreadByEntry(
    review.concat(tiers.relearning, tiers.learning).map(x => x.s.senseId), entryOf,
  ).concat(spreadByEntry(fresh.map(x => x.s.senseId), entryOf));
  const dueAll = tiers.review.length + tiers.relearning.length + tiers.learning.length;
  return {
    order,
    counts: {
      review: review.length, relearning: tiers.relearning.length, learning: tiers.learning.length, fresh: fresh.length,
      overLimit, outOfScopeDue, dueAll, newAvailable: tiers.fresh.length, newPaused,
      laterLearning: later.learning, nextLearningDue: later.nextLearningDue,
    },
  };
}

/* 今日統計(臺灣時間)：以「字義」計，不重複計算 */
export function todayStats(logs, now) {
  const t = dayIndex(now);
  const reviewed = new Set(), fresh = new Set(), reviewQ = new Set(), practice = new Set();
  const ratings = { again: 0, hard: 0, good: 0, easy: 0 };
  let ms = 0, events = 0;
  (logs || []).forEach(l => {
    if (!l || l.source !== 'srs' || dayIndex(l.at) !== t) return;
    events++;
    if (l.practice) { practice.add(l.senseId); return; }
    reviewed.add(l.senseId);
    if (l.queue === 'new') fresh.add(l.senseId);
    else if (l.queue === 'review') reviewQ.add(l.senseId);
    if (ratings[l.rating] !== undefined) ratings[l.rating]++;
    if (Number.isFinite(l.elapsedMs)) ms += Math.min(l.elapsedMs, 120000);
  });
  return { reviewed: reviewed.size, newDone: fresh.size, reviewDone: reviewQ.size, practice: practice.size, ratings, events, ms };
}

/* 平均每張卡所需秒數：採用妳最近 200 筆智慧複習紀錄的中位數；不足 20 筆時以 10 秒估算 */
export const DEFAULT_SEC_PER_CARD = 10;
export function secPerCard(logs) {
  const xs = (logs || []).filter(l => l && l.source === 'srs' && Number.isFinite(l.elapsedMs) && l.elapsedMs > 0)
    .slice(-200).map(l => Math.min(l.elapsedMs, 120000) / 1000).sort((a, b) => a - b);
  if (xs.length < 20) return { sec: DEFAULT_SEC_PER_CARD, personal: false, n: xs.length };
  const m = xs[Math.floor(xs.length / 2)];
  return { sec: Math.max(3, Math.min(60, Math.round(m))), personal: true, n: xs.length };
}

/* ------------------------------ 複習預測 ------------------------------ */
/*
  scheduled：依目前排程「已排定」在當天到期的字義數(今天另列目前累積的逾期數)。
  projected：假設之後每次都評為 Good、每天學 newPerDay 個新字義時，依 FSRS 模擬「額外」會出現的複習數。
  預測只是估計，實際日期會隨每次評價改變。
*/
export function forecast(states, now, days, opt = {}) {
  const t0 = dayIndex(now);
  const out = [];
  for (let d = 0; d < days; d++) out.push({ day: t0 + d, scheduled: 0, overdue: 0, projectedReviews: 0, projectedNew: 0 });
  const sim = [];
  states.forEach(st => {
    if (!st || !st.mem) return;
    const di = dayIndex(st.due);
    if (di < t0) out[0].overdue++;
    else if (di - t0 < days) out[di - t0].scheduled++;
    sim.push({ id: st.senseId, mem: { ...st.mem } });
  });
  let newLeft = Math.max(0, opt.newAvailable || 0);
  const perDay = Math.max(0, opt.newPerDay || 0);
  let nid = 0;
  for (let d = 0; d < days; d++) {
    const dayStartTs = dayStartOfIndex(t0 + d);
    const T = Math.max(now, dayStartTs + 12 * 3600000);
    const end = dayStartTs + DAY;
    let reviews = 0;
    sim.forEach(c => {
      let guard = 0;
      while (c.mem.due < end && guard++ < 6) {
        const at = Math.max(c.mem.due, d === 0 ? now : dayStartTs + 9 * 3600000, (c.mem.lr || 0) + MINUTE);
        if (at >= end) break;
        c.mem = F.review(c.mem, c.id, 'good', at).mem;
        reviews++;
      }
    });
    const n = d === 0 ? Math.max(0, Math.min(newLeft, opt.newToday != null ? opt.newToday : perDay)) : Math.min(newLeft, perDay);
    for (let i = 0; i < n; i++) {
      const id = 'SIM-' + (nid++);
      let mem = F.review(null, id, 'good', T).mem;
      mem = F.review(mem, id, 'good', T + 10 * MINUTE).mem;
      sim.push({ id, mem });
    }
    newLeft -= n;
    const row = out[d];
    row.projectedNew = n;
    const scheduledNow = row.scheduled + row.overdue;
    row.projectedReviews = Math.max(0, reviews - scheduledNow);
    row.total = scheduledNow + row.projectedReviews + row.projectedNew;
  }
  return out;
}

/* ------------------------------ 考前衝刺 ------------------------------ */
/*
  依條件挑選範圍內的字義並排序(分數高者優先)：
  不熟悉 3、模糊 2.5、尚未學習 1.5、大致熟悉 1、已熟練 0.3；
  ＋反覆忘記 2、＋曾熟練又忘記 1(「優先複習不熟悉及反覆忘記」開啟時)；
  ＋高頻詞條 1(「優先複習高頻字彙」開啟時)；＋一般字義 1(全部字義模式)；
  ＋已逾期或今天到期 1.5、＋目前回想機率越低越優先(最多 2)。
*/
export const SPRINT_LEVEL_SCORE = [1.5, 3, 2.5, 1, 0.3];
export function sprintTargets(ctx, cfg) {
  const Y = cfg.years && cfg.years.length ? new Set(cfg.years) : null;
  const P = cfg.parts && cfg.parts.length ? new Set(cfg.parts) : null;
  const out = [];
  ctx.data.entries.forEach(e => (e.senses || []).forEach(s => {
    if (Y && !Y.has(s._.year)) return;
    if (P && !P.has(s._.part)) return;
    if (cfg.kinds === 'original' && s.kind !== 'original') return;
    const lv = ctx.level(s.senseId);
    const st = ctx.state(s.senseId);
    const f = ctx.forget(s.senseId);
    const why = [];
    let p = SPRINT_LEVEL_SCORE[lv] || 0;
    if (cfg.prioWeak) {
      if (isLeech(f)) { p += 2; why.push('反覆忘記'); }
      if ((st && st.relapsed) || (f && f.relapsed)) { p += 1; why.push('曾熟練又忘記'); }
      if (lv === 1) why.push('不熟悉'); else if (lv === 2) why.push('模糊印象');
    }
    if (cfg.prioHighFreq && (e._.years || []).length >= RULE.highFreqYears) { p += 1; why.push('高頻'); }
    if (cfg.kinds !== 'original' && s.kind === 'original') { p += 1; why.push('一般字義'); }
    const b = dueBucket(st, ctx.now);
    if (b === 'overdue' || b === 'today') { p += 1.5; why.push(b === 'overdue' ? '已逾期' : '今天到期'); }
    const R = st ? F.retrievability(st.mem, ctx.now) : null;
    if (R != null) p += Math.min(2, (1 - R) * 4);
    if (!st) why.push('尚未學習');
    out.push({ sid: s.senseId, eid: e.entryId, p, why });
  }));
  out.sort((a, b) => (b.p - a.p) || (a.sid < b.sid ? -1 : 1));
  return out;
}
export function sprintQuota(total, cfg, sec) {
  const days = Math.max(1, cfg.days || 1);
  const byTime = Math.max(5, Math.floor(((cfg.minutes || 20) * 60) / Math.max(3, sec || DEFAULT_SEC_PER_CARD)));
  const byCover = Math.ceil(total / days);
  return { perDay: Math.max(1, Math.min(byTime, Math.max(byCover, 5))), byTime, byCover };
}
