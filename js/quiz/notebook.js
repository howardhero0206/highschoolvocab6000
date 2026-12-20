/* ==========================================================================
   Phase 5 自我測驗：錯題本、弱點分析與每日統計(純計算，不寫入任何資料)
   一律由 quizResults(每題、每個字義一筆作答結果)重新計算，備份合併後不會重複累加。
   錯題本以「字義(senseId)」為單位；同一個字的其他字義各自獨立。
   ========================================================================== */
import { dayIndex } from '../srs/time.js';

const DAY = 86400000;
export const WEAK_RULE = Object.freeze({
  frequentMin: 2,        // 最常答錯：累計答錯 2 次以上
  recentDays: 7,         // 最近答錯：最近 7 天內答錯
  relapseDays: 14,       // 曾答對但近期再錯：答對過，之後在最近 14 天內又答錯
  mismatchLevel: 3,      // 熟悉度高但測驗差：熟悉度「大致熟悉」或「已熟練」
  mismatchAccuracy: 0.6, //   且測驗正確率低於 60%(至少作答 2 次)，或最近一次答錯
  highFreqYears: 2,      // 高頻未掌握：出現在 2 個以上學年度
});

/*
  依字義整理作答結果。results 需已排序(舊到新)。
  回傳 Map<senseId, { senseId, entryId, total, correct, wrong, unanswered, firstWrongAt, lastWrongAt, lastAt, lastOutcome,
                      wrongDays:Set, types:Map, autoReasons:Set, wrongResults:[r], lastCorrectAfterWrong, events:[r] }>
*/
export function bySense(results) {
  const map = new Map();
  results.forEach(r => {
    let m = map.get(r.senseId);
    if (!m) {
      m = { senseId: r.senseId, entryId: r.entryId, total: 0, correct: 0, wrong: 0, unanswered: 0, firstWrongAt: null, lastWrongAt: null, lastAt: 0, lastOutcome: null,
        firstCorrectAt: null, wrongDays: new Set(), types: new Map(), autoReasons: new Set(), wrongResults: [], events: [] };
      map.set(r.senseId, m);
    }
    m.total++;
    m.events.push(r);
    if (r.entryId && !m.entryId) m.entryId = r.entryId;
    m.types.set(r.type, (m.types.get(r.type) || 0) + 1);
    if (r.outcome === 'correct') { m.correct++; if (!m.firstCorrectAt) m.firstCorrectAt = r.at; }
    else {
      if (r.outcome === 'unanswered') m.unanswered++;
      m.wrong++;
      if (!m.firstWrongAt) m.firstWrongAt = r.at;
      m.lastWrongAt = r.at;
      m.wrongDays.add(dayIndex(r.at));
      if (r.autoReason) m.autoReasons.add(r.autoReason);
      m.wrongResults.push(r);
    }
    if (r.at >= m.lastAt) { m.lastAt = r.at; m.lastOutcome = r.outcome; }
  });
  map.forEach(m => {
    // 最近一次答錯之後的作答(錯題重測結果)
    const after = m.lastWrongAt ? m.events.filter(r => r.at > m.lastWrongAt) : [];
    m.afterLastWrong = after;
    m.retestCorrect = after.length > 0 && after[after.length - 1].outcome === 'correct';
    m.accuracy = m.total ? m.correct / m.total : null;
  });
  return map;
}

/* R-1／I40 暖預覽：同一個作答紀錄陣列只計算一次 bySense (結果與 bySense 完全相同)。
   qstore.allResults() 回傳凍結的共用陣列，紀錄有任何變動 (交卷、刪除、匯入、其他分頁) 就換成新的陣列，所以以陣列為鍵沿用；
   只沿用凍結的陣列 (不能原地增刪)，其他陣列每次重新計算。
   回傳的 Map 由呼叫端共用，只能讀取 (目前測驗頁的 notebookItems／activeErrorSet／weakLists／weaknessRanking／
   preferQuestionMap 都只讀取) */
const senseMemo = new WeakMap();
export function bySenseMemo(results) {
  if (!Array.isArray(results) || !Object.isFrozen(results)) return bySense(results || []);
  let m = senseMemo.get(results);
  if (!m) { m = bySense(results); senseMemo.set(results, m); }
  return m;
}

/*
  錯題本項目(曾經答錯或未作答的字義)。notes：qstore.getNotes()
  status：'active'(待加強)｜'retested'(最近一次重測答對，可標記已改善)｜'improved'(已標記改善)
*/
export function notebookItems(stats, notes) {
  const out = [];
  stats.forEach(m => {
    if (!m.wrong) return;
    const n = notes[m.senseId] || {};
    let status = 'active';
    if (n.improvedAt && n.improvedAt >= m.lastWrongAt) status = 'improved';
    else if (m.retestCorrect) status = 'retested';
    out.push({
      ...m, note: n.note || '', reasons: Array.isArray(n.reasons) ? n.reasons : [], improvedAt: n.improvedAt || null,
      hidden: !!n.hidden && (n.hiddenAt || 0) >= m.lastWrongAt, status,
      lastWrong: m.wrongResults[m.wrongResults.length - 1] || null,
    });
  });
  return out;
}
export const STATUS_LABEL = { active: '待加強', retested: '重測已答對', improved: '已改善' };

/* 有效錯題(錯題重測的範圍)：待加強＋重測已答對(尚未標記改善)，不含已隱藏 */
export function activeErrorSet(stats, notes) {
  /* R-1：與 notebookItems(stats, notes).filter(x => !x.hidden && x.status !== 'improved') 相同的判定與順序，
     不複製每個字義的全部欄位 (10 萬筆作答紀錄時每次可省數十毫秒) */
  const out = new Set();
  stats.forEach(m => {
    if (!m.wrong) return;
    const n = notes[m.senseId] || {};
    if (n.improvedAt && n.improvedAt >= m.lastWrongAt) return;            // 已改善
    if (!!n.hidden && (n.hiddenAt || 0) >= m.lastWrongAt) return;         // 已隱藏
    out.add(m.senseId);
  });
  return out;
}

/* ------------------------------ 弱點分析 ------------------------------ */
/*
  ctx = { now, level(sid), leech(sid)→bool, entry(sid)→entry, multiSense(entry) }
  回傳 [{ key, title, rule, senseIds:[...] }]，每個清單都只根據實際紀錄計算。
*/
export const WEAK_LISTS = [
  { key: 'frequent', title: '最常答錯的字義', rule: `測驗累計答錯 ${WEAK_RULE.frequentMin} 次以上(未作答也算答錯)，依答錯次數排序。` },
  { key: 'recent', title: '最近答錯的字義', rule: `最近 ${WEAK_RULE.recentDays} 天內在測驗中答錯，依時間排序。` },
  { key: 'leech', title: '反覆遺忘的字義', rule: '智慧複習的「反覆忘記」清單(依單字卡與智慧複習紀錄判斷，與測驗無關)。' },
  { key: 'mismatch', title: '熟悉度高但測驗表現不佳', rule: `熟悉度為「大致熟悉」或「已熟練」，但測驗正確率低於 ${Math.round(WEAK_RULE.mismatchAccuracy * 100)}%(至少作答 2 次)或最近一次答錯。` },
  { key: 'pos', title: '容易混淆詞性的字義', rule: '詞性辨識題答錯，或錯題本中標記為「混淆詞性」。' },
  { key: 'polysemy', title: '容易混淆多重字義的字義', rule: '答錯時選了同一個字的其他字義、多義字或熟字僻義題答錯，或錯題本中標記為「混淆多重字義」。' },
  { key: 'relapse', title: '曾答對但近期再次答錯', rule: `以前答對過，但在最近 ${WEAK_RULE.relapseDays} 天內又答錯。` },
  { key: 'highfreq', title: '歷屆高頻但尚未掌握', rule: `出現在 ${WEAK_RULE.highFreqYears} 個以上學測學年度 (歷屆學測對照) 的字詞，熟悉度為「不熟悉」「模糊印象」，或測驗最近一次答錯(尚未學習的字義不列入)。` },
];
export function weakLists(stats, notes, ctx) {
  const now = ctx.now || Date.now();
  const L = Object.fromEntries(WEAK_LISTS.map(l => [l.key, []]));
  const recentSince = now - WEAK_RULE.recentDays * DAY, relapseSince = now - WEAK_RULE.relapseDays * DAY;
  stats.forEach(m => {
    const sid = m.senseId;
    const n = notes[sid] || {};
    const reasons = new Set([...(n.reasons || []), ...m.autoReasons]);
    const improved = n.improvedAt && n.improvedAt >= (m.lastWrongAt || 0);
    if (m.wrong >= WEAK_RULE.frequentMin && !improved) L.frequent.push(sid);
    if (m.lastWrongAt && m.lastWrongAt >= recentSince && !improved) L.recent.push(sid);
    const lv = ctx.level(sid);
    if (lv >= WEAK_RULE.mismatchLevel && m.total && ((m.total >= 2 && m.accuracy < WEAK_RULE.mismatchAccuracy) || m.lastOutcome !== 'correct')) L.mismatch.push(sid);
    if (!improved && (reasons.has('pos') || m.wrongResults.some(r => r.type === 'pos-choice'))) L.pos.push(sid);
    if (!improved && (reasons.has('polysemy') || m.wrongResults.some(r => r.type === 'polysemy' || r.type === 'rare-sense'))) L.polysemy.push(sid);
    if (m.firstCorrectAt && m.lastWrongAt && m.lastWrongAt > m.firstCorrectAt && m.lastWrongAt >= relapseSince && !improved) L.relapse.push(sid);
  });
  // 反覆遺忘與高頻未掌握也包含沒有測驗紀錄的字義
  (ctx.allSenses || []).forEach(({ s, e }) => {
    const sid = s.senseId;
    if (ctx.leech && ctx.leech(sid)) L.leech.push(sid);
    const years = e._ && e._.years ? e._.years.length : 0;
    if (years >= WEAK_RULE.highFreqYears) {
      const lv = ctx.level(sid);
      const m = stats.get(sid);
      if (lv === 1 || lv === 2 || (m && m.lastOutcome && m.lastOutcome !== 'correct')) L.highfreq.push(sid);
    }
  });
  L.frequent.sort((a, b) => stats.get(b).wrong - stats.get(a).wrong || stats.get(b).lastWrongAt - stats.get(a).lastWrongAt);
  L.recent.sort((a, b) => stats.get(b).lastWrongAt - stats.get(a).lastWrongAt);
  return WEAK_LISTS.map(l => ({ ...l, senseIds: L[l.key] }));
}
/* 「針對我的弱點出題」的優先分數：符合的弱點清單越多、越近期答錯越優先 */
export function weaknessRanking(lists, stats, now = Date.now()) {
  const W = { frequent: 3, recent: 3, leech: 3, mismatch: 2, pos: 1, polysemy: 1, relapse: 2, highfreq: 1 };
  const score = new Map();
  lists.forEach(l => l.senseIds.forEach(sid => score.set(sid, (score.get(sid) || 0) + (W[l.key] || 1))));
  return [...score.entries()].map(([sid, sc]) => {
    const m = stats.get(sid);
    const recency = m && m.lastWrongAt ? Math.max(0, 1 - (now - m.lastWrongAt) / (30 * DAY)) : 0;
    return { senseId: sid, score: sc + recency };
  }).sort((a, b) => b.score - a.score);
}

/* ------------------------------ 每日統計(Phase 6 學習計畫預留) ------------------------------ */
/*
  回傳 Map<dayIndex, { day, questions, correct, accuracy, timeMs, attempts, retestQuestions, years:Set, types:Set }>
  attempts：qstore.allAttempts()；results：qstore.allResults()
*/
export function dailyStats(results, attempts) {
  const days = new Map();
  const get = d => { let x = days.get(d); if (!x) { x = { day: d, questions: 0, correct: 0, accuracy: null, timeMs: 0, attempts: 0, retestQuestions: 0, wrongSenses: new Set() }; days.set(d, x); } return x; };
  results.forEach(r => {
    const x = get(dayIndex(r.at));
    x.questions++;
    if (r.outcome === 'correct') x.correct++; else x.wrongSenses.add(r.senseId);
    if (r.quizMode === 'retest') x.retestQuestions++;
  });
  attempts.forEach(a => {
    if (a.status !== 'submitted' || !a.submittedAt) return;
    const x = get(dayIndex(a.submittedAt));
    x.attempts++;
    x.timeMs += (a.score && a.score.durationMs) || 0;
  });
  days.forEach(x => { x.accuracy = x.questions ? x.correct / x.questions : null; });
  return days;
}
/* 今日待重測的錯題數(Phase 6 每日任務用)：今天以前答錯、尚未改善、今天還沒重測的字義 */
export function retestDue(stats, notes, now = Date.now()) {
  const today = dayIndex(now);
  let n = 0;
  notebookItems(stats, notes).forEach(x => {
    if (x.hidden || x.status === 'improved') return;
    if (dayIndex(x.lastAt) === today) return;
    n++;
  });
  return n;
}
