/* ==========================================================================
   學習計畫：弱點導向推薦與完成報告(Phase 6)— 純計算，可在 Node 中測試
   - 推薦只依真實紀錄(作答紀錄、測驗結果、熟悉度)計算；每個清單都附規則說明，沒有紀錄時不顯示假資料。
   - 主觀熟悉度(自評)與正式測驗正確率分開計算、分開顯示；一次四選一答對不代表已熟練。
   ========================================================================== */
import { dayIndex, dayStartOfIndex, DAY } from '../srs/time.js';
import { MULTI_SENSE_MIN, HIGH_FREQ_YEARS, idxToKey } from './model.js';
import { dayDone, globalDay } from './calc.js';

export const WEAK_RULE = Object.freeze({ recentDays: 7, frequentMin: 2, declineDays: 14, mismatchLevel: 3, mismatchAccuracy: 0.6 });
export const WEAK_LISTS = Object.freeze([
  { key: 'recent-wrong', title: '最近答錯的字義', rule: `最近 ${WEAK_RULE.recentDays} 天內在自我測驗答錯(未作答也算答錯)，而且還沒有在錯題本標記為已改善。` },
  { key: 'frequent-wrong', title: '最常答錯的字義', rule: `自我測驗累計答錯 ${WEAK_RULE.frequentMin} 次以上(已標記改善的除外)，答錯次數多的排在前面。` },
  { key: 'leech', title: '反覆遺忘的字義', rule: '累計在 3 個不同的日子忘記(智慧複習 Again、單字卡「不會」)，或最近 14 天內有 2 天忘記；同一天多次只算一次。' },
  { key: 'decline', title: '已熟練但近期表現下降', rule: `熟悉度是「已熟練」，但最近 ${WEAK_RULE.declineDays} 天內在智慧複習評為 Again／Hard、單字卡評為「不會／不確定」，或在測驗答錯。` },
  { key: 'mismatch', title: '熟悉度與測驗表現不一致', rule: `自評為「大致熟悉」或「已熟練」，但測驗正確率低於 ${Math.round(WEAK_RULE.mismatchAccuracy * 100)}%(至少作答 2 次)，或最近一次測驗答錯。自評與測驗結果分開保存，不會互相覆蓋。` },
  { key: 'highfreq', title: '尚未掌握的學測高頻字彙', rule: `出現在 ${HIGH_FREQ_YEARS} 個以上學測學年度 (歷屆學測對照) 的詞條中，熟悉度仍是「尚未學習」「不熟悉」或「模糊印象」的字義。` },
  { key: 'weak-original', title: '一般字義的弱項', rule: '學測一般字義中，熟悉度為「不熟悉」「模糊印象」，或最近一次測驗答錯的字義。' },
  { key: 'weak-extended', title: '熟字僻義的弱項', rule: '熟字僻義中，熟悉度為「不熟悉」「模糊印象」，或最近一次測驗答錯的字義。' },
]);

/*
  ctx：{ data, now, logs(reviewLogs), results(quizResults，舊到新), level(sid), leech:Set, improved(sid)→bool }
  回傳 [{ key, title, rule, senseIds }]
*/
export function weakLists(ctx) {
  const now = ctx.now;
  const L = Object.fromEntries(WEAK_LISTS.map(l => [l.key, []]));
  const recentSince = now - WEAK_RULE.recentDays * DAY, declineSince = now - WEAK_RULE.declineDays * DAY;
  const q = new Map();
  (ctx.results || []).forEach(r => {
    let m = q.get(r.senseId);
    if (!m) { m = { total: 0, correct: 0, wrong: 0, lastWrongAt: 0, lastAt: 0, last: null }; q.set(r.senseId, m); }
    m.total++;
    if (r.outcome === 'correct') m.correct++; else { m.wrong++; m.lastWrongAt = Math.max(m.lastWrongAt, r.at); }
    if (r.at >= m.lastAt) { m.lastAt = r.at; m.last = r.outcome; }
  });
  const declined = new Set();
  (ctx.logs || []).forEach(l => {
    if (l.at < declineSince) return;
    if (l.rating === 'again' || l.rating === 'hard') declined.add(l.senseId);
  });
  q.forEach((m, sid) => { if (m.lastWrongAt >= declineSince) declined.add(sid); });
  const improved = sid => (ctx.improved ? ctx.improved(sid) : false);
  q.forEach((m, sid) => {
    if (m.wrong && m.lastWrongAt >= recentSince && !improved(sid)) L['recent-wrong'].push(sid);
    if (m.wrong >= WEAK_RULE.frequentMin && !improved(sid)) L['frequent-wrong'].push(sid);
    const lv = ctx.level(sid);
    if (lv >= WEAK_RULE.mismatchLevel && ((m.total >= 2 && m.correct / m.total < WEAK_RULE.mismatchAccuracy) || m.last !== 'correct')) L.mismatch.push(sid);
  });
  ctx.data.entries.forEach(e => (e.senses || []).forEach(s => {
    const sid = s.senseId;
    const lv = ctx.level(sid);
    if (ctx.leech && ctx.leech.has(sid)) L.leech.push(sid);
    if (lv === 4 && declined.has(sid)) L.decline.push(sid);
    if ((e._.years || []).length >= HIGH_FREQ_YEARS && lv <= 2) L.highfreq.push(sid);
    const m = q.get(sid);
    const weak = lv === 1 || lv === 2 || (m && m.last && m.last !== 'correct');
    if (weak) L[s.kind === 'original' ? 'weak-original' : 'weak-extended'].push(sid);
  }));
  L['recent-wrong'].sort((a, b) => q.get(b).lastWrongAt - q.get(a).lastWrongAt);
  L['frequent-wrong'].sort((a, b) => q.get(b).wrong - q.get(a).wrong || q.get(b).lastWrongAt - q.get(a).lastWrongAt);
  return WEAK_LISTS.map(l => ({ ...l, senseIds: L[l.key] }));
}

/* ------------------------------ 完成報告 ------------------------------ */
/*
  plan、status(computeStatus 結果)、ctx(同 computeStatus)＋ results(quizResults)、logs(reviewLogs)、activeErrors:Set
  所有數字都由紀錄計算；計畫期間＝開始日 00:00(臺灣時間)至完成時間(未完成時為現在)。
*/
export function planReport(plan, status, ctx) {
  const sc = status.sc;
  const S = sc.set;
  const startTs = sc.startTs;
  const endTs = plan.completedAt || ctx.now;
  const d0 = sc.span.s, d1 = dayIndex(endTs);
  let studyDays = 0, activeMs = 0, reviews = 0, flash = 0, quizN = 0;
  const firstRoundDuring = new Set();
  for (let d = d0; d <= d1; d++) {
    const x = sc.act.days.get(d);
    if (!x) continue;
    const dd = dayDone(plan, sc, d);
    if (dd.active.size) studyDays++;
    activeMs += dd.ms;
    dd.new.forEach(sid => firstRoundDuring.add(sid));
    x.srs.forEach(v => { if (S.has(v.sid) && v.at >= startTs && v.at <= endTs) reviews++; });
    x.fc.forEach(v => { if (S.has(v.sid) && v.at >= startTs && v.at <= endTs) flash++; });
    x.quiz.forEach(v => { if (S.has(v.sid) && v.at >= startTs && v.at <= endTs && v.outcome !== 'unanswered') quizN++; });
  }
  /* 熟悉度變化：與建立計畫時的基準比較(只比較建立時就在範圍內的字義) */
  const base = plan.baseline && plan.baseline.levels;
  const lvNow = [0, 0, 0, 0, 0];
  let up = 0, down = 0;
  const baseCounts = [0, 0, 0, 0, 0];
  plan.senseIds.forEach((sid, i) => {
    const now = ctx.level(sid);
    lvNow[now]++;
    if (base) { const b = Number(base[i]); baseCounts[b]++; if (now > b) up++; else if (now < b) down++; }
  });
  /* 測驗正確率：計畫開始前 vs. 計畫期間(只算範圍內字義、已作答的題目) */
  const acc = list => (list.length ? list.filter(r => r.outcome === 'correct').length / list.length : null);
  const inScope = (ctx.results || []).filter(r => S.has(r.senseId) && r.outcome !== 'unanswered');
  const before = inScope.filter(r => r.at < startTs), during = inScope.filter(r => r.at >= startTs && r.at <= endTs);
  const half = Math.floor(during.length / 2);
  /* 錯題改善：計畫開始前答錯過的字義，現在已不在錯題本「待加強」；以及計畫期間新出現的錯題 */
  const wrongBefore = new Set(before.filter(r => r.outcome !== 'correct').map(r => r.senseId));
  const wrongDuring = new Set(during.filter(r => r.outcome !== 'correct').map(r => r.senseId));
  const active = ctx.activeErrors || new Set();
  const improvedErr = [...wrongBefore].filter(sid => !active.has(sid)).length;
  const newErr = [...wrongDuring].filter(sid => !wrongBefore.has(sid)).length;
  const stillWeak = sc.ids.filter(sid => { const lv = ctx.level(sid); return lv === 1 || lv === 2 || active.has(sid); });
  const sugg = [];
  if (status.counts.remaining) sugg.push(`還有 ${status.counts.remaining} 個字義尚未${plan.basis === 'plan' ? '在本計畫練習' : '完成第一輪學習'}，可以建立下一個計畫接續。`);
  if (stillWeak.length) sugg.push(`有 ${stillWeak.length} 個字義仍是「不熟悉／模糊印象」或在錯題本中，建議建立「加強不熟悉的字義」或「加強個人錯題」計畫。`);
  sugg.push('持續完成每天的智慧複習，已學過的字義會依 FSRS 排程在快忘記前再次出現。');
  return {
    format: 'vocab6000-lab/plan-report', version: 1,
    plan: { id: plan.id, name: plan.name, goal: plan.goal, basis: plan.basis, status: plan.status },
    period: { start: plan.dates.start, plannedEnd: plan.dates.end, createdAt: plan.createdAt, completedAt: plan.completedAt || null, reportAt: ctx.now, actualEnd: idxToKey(d1) },
    studyDays, activeMinutes: Math.round(activeMs / 60000),
    scope: { senses: status.counts.total, entries: new Set(sc.ids.map(sid => ctx.data.senseToEntry.get(sid))).size },
    roundDone: status.counts.roundDone, roundDuring: firstRoundDuring.size, familiar: status.counts.familiar, mastered: status.counts.mastered,
    levels: { baseline: base ? baseCounts : null, now: lvNow, up, down },
    quiz: { before: acc(before), during: acc(during), firstHalf: acc(during.slice(0, half)), secondHalf: acc(during.slice(half)), answered: quizN },
    reviews: { srs: reviews, flashcards: flash },
    errors: { before: wrongBefore.size, improved: improvedErr, newDuring: newErr, active: sc.ids.filter(sid => active.has(sid)).length },
    stillWeak: stillWeak.slice(0, 200),
    suggestions: sugg,
  };
}

/* 報告的純文字版本(Markdown；匯出用) */
export function reportMarkdown(r, wordOf) {
  const pct = v => (v == null ? '—' : `${Math.round(v * 100)}%`);
  const lv = a => (a ? `未學習 ${a[0]}／不熟悉 ${a[1]}／模糊 ${a[2]}／大致熟悉 ${a[3]}／已熟練 ${a[4]}` : '—');
  return [
    `# 學習計畫報告：${r.plan.name}`,
    '',
    `- 計畫期間：${r.period.start} ～ ${r.period.actualEnd}(預定完成 ${r.period.plannedEnd})`,
    `- 實際學習天數：${r.studyDays} 天；累計有效學習時間：約 ${r.activeMinutes} 分鐘`,
    `- 學習範圍：${r.scope.entries} 個詞條、${r.scope.senses} 個字義`,
    `- 完成${r.plan.basis === 'plan' ? '本計畫一輪練習' : '第一輪學習'}：${r.roundDone} 個字義(其中 ${r.roundDuring} 個在計畫期間完成)`,
    `- 大致熟悉：${r.familiar}；已熟練：${r.mastered}`,
    `- 熟悉度(建立計畫時)：${lv(r.levels.baseline)}`,
    `- 熟悉度(現在)：${lv(r.levels.now)}；進步 ${r.levels.up} 個、退步 ${r.levels.down} 個`,
    `- 測驗正確率：計畫前 ${pct(r.quiz.before)} → 計畫期間 ${pct(r.quiz.during)}(前半 ${pct(r.quiz.firstHalf)}、後半 ${pct(r.quiz.secondHalf)}；作答 ${r.quiz.answered} 題)`,
    `- 累計複習：智慧複習 ${r.reviews.srs} 次、單字卡 ${r.reviews.flashcards} 次`,
    `- 錯題：計畫前答錯 ${r.errors.before} 個，其中 ${r.errors.improved} 個已不在待加強清單；計畫期間新增 ${r.errors.newDuring} 個；目前待加強 ${r.errors.active} 個`,
    '',
    '## 尚待加強的字義',
    ...(r.stillWeak.length ? r.stillWeak.slice(0, 50).map(sid => `- ${wordOf ? wordOf(sid) : sid}(${sid})`) : ['- 沒有']),
    '',
    '## 建議後續複習',
    ...r.suggestions.map(s => `- ${s}`),
    '',
    '自評熟悉度與測驗正確率分開計算；測驗答對不代表已熟練。報告由瀏覽器中的學習紀錄即時計算，數字為當下狀態。',
    '',
  ].join('\n');
}

/* 某一天的全站學習摘要(跨計畫去重)，供日曆與 Phase 7 使用 */
export function daySummary(act, d) {
  const g = globalDay(act, d);
  const x = act.days.get(d) || { fc: [], srs: [], quiz: [] };
  const answered = x.quiz.filter(v => v.outcome !== 'unanswered');
  return { day: idxToKey(d), senses: g.senses, minutes: Math.round(g.ms / 60000), flashcards: x.fc.length, reviews: x.srs.filter(v => !v.practice).length,
    practice: x.srs.filter(v => v.practice).length, quiz: answered.length, quizCorrect: answered.filter(v => v.outcome === 'correct').length };
}
export { dayStartOfIndex };
