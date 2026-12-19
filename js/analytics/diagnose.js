/* ==========================================================================
   學習分析：個人弱點診斷(Phase 7)— 純計算，可在 Node 中測試
   每一項都只根據本機的真實紀錄與下方 RULE 的明確門檻判斷；資料不足時不產生結論。
   診斷不受分析頁的「時間範圍」影響(各規則有自己的觀察期間)，但會套用級別、詞性、字義類型等篩選。
   規則全文與範例見 docs/ANALYTICS-METRICS.md 第 4 節。
   ========================================================================== */
import { DAY } from '../srs/time.js';
import { RULE as SRS_RULE } from '../srs/model.js';
import { WEAK_RULE } from '../quiz/notebook.js';
import { HIGH_FREQ_YEARS, POS_LABEL } from './facts.js';

export const RULE = Object.freeze({
  recentWrongDays: 14,     // D1 最近反覆答錯：最近 14 天
  recentWrongMin: 2,       //    答錯(含未作答)2 次以上，且之後尚未重測答對、也沒有標記已改善
  mismatchLevel: WEAK_RULE.mismatchLevel,        // D2 熟悉度高但測驗偏低：熟悉度 ≥ 大致熟悉(與 Phase 5 錯題本相同)
  mismatchMinN: 2,                               //    且作答 ≥ 2 次正確率 < 60%，或最近一次答錯
  mismatchAccuracy: WEAK_RULE.mismatchAccuracy,
  relapseDays: 30,         // D3 曾熟練但近期再次遺忘：最近 30 天在單字卡評「不會」或智慧複習評 Again，
  relapseStability: SRS_RULE.masteredStability, //    而當時熟悉度為已熟練，或記憶穩定度已達 21 天(與 Phase 4 相同)
  highFreqYears: HIGH_FREQ_YEARS,               // D4 歷屆高頻但尚未掌握：詞條出現在 2 個以上學年度，字義熟悉度 ≤ 模糊印象
  highFreqMinLearned: 20,                       //    範圍內已學習 20 個以上字義後才判斷(剛開始學習時不把整份字庫列為弱點)
  polyStrong: 3,           // D5 多義字中的弱勢字義：同詞條另有字義 ≥ 大致熟悉，此字義為不熟悉／模糊印象，或最近一次測驗答錯
  groupWindowDays: 90,     // D6 較弱的詞性及題型：最近 90 天
  groupMinN: 20,           //    該組作答 ≥ 20 筆，且正確率比整體低 10 個百分點以上(整體也需 ≥ 20 筆)
  groupGap: 0.10,
  staleDays: SRS_RULE.staleDays, // D7 長時間未複習：已學習、最近 30 天沒有任何學習或測驗紀錄，且沒有尚未到期的複習排程
  showMax: 30,             // 每項最多列出 30 個字義(全部字義都可直接練習)
});

export const DIAG = Object.freeze([
  { key: 'recentWrong', title: '最近反覆答錯', icon: 'x',
    rule: `最近 ${RULE.recentWrongDays} 天內在測驗中答錯(未作答也算)${RULE.recentWrongMin} 次以上，之後還沒有重測答對，也沒有在錯題本標記已改善。`,
    actions: ['quiz', 'flashcards', 'plan'] },
  { key: 'mismatch', title: '熟悉度高但測驗正確率偏低', icon: 'target',
    rule: `熟悉度為「大致熟悉」或「已熟練」，但測驗作答 ${RULE.mismatchMinN} 次以上正確率低於 ${Math.round(RULE.mismatchAccuracy * 100)}%，或最近一次作答答錯(與錯題本的判斷相同)。`,
    actions: ['quiz', 'flashcards', 'plan'] },
  { key: 'relapse', title: '曾熟練但近期再次遺忘', icon: 'undo',
    rule: `最近 ${RULE.relapseDays} 天內在單字卡評「不會」或智慧複習評 Again，而評價前熟悉度為「已熟練」或記憶穩定度已達 ${RULE.relapseStability} 天。`,
    actions: ['review', 'flashcards', 'plan'] },
  { key: 'highfreq', title: '歷屆高頻但尚未掌握', icon: 'chart',
    rule: `依歷屆學測對照資料 (111～115 學年度學測字庫)，詞條出現在 ${RULE.highFreqYears} 個以上學年度，但這個字義的熟悉度仍是「尚未學習」「不熟悉」或「模糊印象」。範圍內已學習 ${RULE.highFreqMinLearned} 個以上字義後才會判斷。`,
    actions: ['flashcards', 'quiz', 'plan'] },
  { key: 'polyWeak', title: '多義字中的弱勢字義', icon: 'layers',
    rule: '同一個詞條已有字義達「大致熟悉」以上，但這個字義仍是「不熟悉」「模糊印象」，或最近一次測驗答錯。(尚未學習的字義不列入)',
    actions: ['flashcards', 'quiz', 'plan'] },
  { key: 'group', title: '作答樣本足夠但表現較弱的詞性及題型', icon: 'filter',
    rule: `最近 ${RULE.groupWindowDays} 天的測驗中，某個詞性或題型作答 ${RULE.groupMinN} 筆以上，且正確率比整體低 ${Math.round(RULE.groupGap * 100)} 個百分點以上。樣本不足時不判斷。`,
    actions: ['quiz', 'flashcards', 'plan'] },
  { key: 'stale', title: '長時間未複習', icon: 'calendar',
    rule: `已學習過的字義，最近 ${RULE.staleDays} 天沒有任何單字卡、智慧複習、測驗或熟悉度標記紀錄，而且沒有尚未到期的複習排程(已排定在未來複習的字義不算)。`,
    actions: ['review', 'flashcards', 'plan'] },
]);
export const DIAG_BY_KEY = Object.fromEntries(DIAG.map(d => [d.key, d]));

/*
  ctx：{ dims, level(sid), facts, scope, now, notes(錯題本附註), state(sid)(智慧複習排程), typeLabel(key) }
  回傳 [{ key, title, rule, icon, actions, sids(全部符合的字義，依優先排序), items(前 showMax 筆，含 detail 說明), groups?(D6), count }]
*/
export function diagnose(ctx) {
  const { dims, level, facts, scope, now } = ctx;
  const notes = ctx.notes || {};
  const state = ctx.state || (() => null);
  const lv = sid => level(sid) || 0;
  const out = {};
  const add = (key, sid, score, detail) => { (out[key] = out[key] || []).push({ sid, score, detail }); };

  /* D1、D2：依字義整理測驗紀錄 */
  const since1 = now - RULE.recentWrongDays * DAY;
  facts.quizBySense.forEach((evs, sid) => {
    if (!scope.has(sid)) return;
    const n = notes[sid] || {};
    let wrongRecent = 0, lastWrongAt = 0, total = 0, correct = 0;
    evs.forEach(ev => { total++; if (ev.correct) correct++; else { lastWrongAt = Math.max(lastWrongAt, ev.at); if (ev.at >= since1) wrongRecent++; } });
    const last = evs[evs.length - 1];
    const improved = n.improvedAt && n.improvedAt >= lastWrongAt;
    const retestedOk = lastWrongAt && last.correct && last.at > lastWrongAt;
    if (wrongRecent >= RULE.recentWrongMin && !improved && !retestedOk) add('recentWrong', sid, wrongRecent * 10 + lastWrongAt / 1e13, `最近 ${RULE.recentWrongDays} 天答錯 ${wrongRecent} 次`);
    const L = lv(sid);
    if (L >= RULE.mismatchLevel && total && ((total >= RULE.mismatchMinN && correct / total < RULE.mismatchAccuracy) || !last.correct)) {
      add('mismatch', sid, (1 - correct / total) * 10 + L, `熟悉度 ${L === 4 ? '已熟練' : '大致熟悉'}，測驗 ${correct}/${total} 題答對${last.correct ? '' : '，最近一次答錯'}`);
    }
  });

  /* D3：曾熟練但近期再次遺忘 */
  const since3 = now - RULE.relapseDays * DAY;
  const prevS = new Map();
  const relapse = new Map();
  const evs3 = facts.srs.concat(facts.fc).sort((a, b) => a.at - b.at);
  evs3.forEach(ev => {
    const sBefore = prevS.get(ev.sid) || 0;
    if (ev.practice === false && Number.isFinite(ev.s)) prevS.set(ev.sid, ev.s);
    if (ev.rating !== 'again' || ev.at < since3 || !scope.has(ev.sid)) return;
    if (ev.lb === 4 || (ev.practice === false && sBefore >= RULE.relapseStability)) {
      const r = relapse.get(ev.sid) || { n: 0, at: 0, why: ev.lb === 4 ? '評價前為已熟練' : `評價前記憶穩定度 ${Math.round(sBefore)} 天` };
      r.n++; r.at = Math.max(r.at, ev.at); relapse.set(ev.sid, r);
    }
  });
  relapse.forEach((r, sid) => add('relapse', sid, r.n * 10 + r.at / 1e13, `最近 ${RULE.relapseDays} 天忘記 ${r.n} 次(${r.why})`));

  /* D4、D5、D7：依字義目前狀態 */
  const ents = new Map();
  dims.list.forEach(d => { if (!scope.mask[d.i]) return; let a = ents.get(d.eid); if (!a) { a = []; ents.set(d.eid, a); } a.push(d); });
  const staleSince = now - RULE.staleDays * DAY;
  let learnedInScope = 0;
  dims.list.forEach(d => { if (scope.mask[d.i] && lv(d.sid) > 0) learnedInScope++; });
  const hfOn = learnedInScope >= RULE.highFreqMinLearned;
  ents.forEach(list => {
    const hi = list.filter(d => lv(d.sid) >= RULE.polyStrong);
    list.forEach(d => {
      const L = lv(d.sid);
      if (hfOn && d.years >= RULE.highFreqYears && L <= 2) add('highfreq', d.sid, d.years * 10 + (L === 0 ? 0 : 5) + (d.kind === 'original' ? 1 : 0), `出現在 ${d.years} 個年度，目前${L === 0 ? '尚未學習' : L === 1 ? '不熟悉' : '模糊印象'}`);
      if (list.length >= 2 && hi.some(x => x.sid !== d.sid)) {
        const evs = facts.quizBySense.get(d.sid);
        const lastWrong = evs && evs.length && !evs[evs.length - 1].correct;
        if (L === 1 || L === 2 || (L > 0 && lastWrong)) add('polyWeak', d.sid, (lastWrong ? 10 : 0) + (3 - Math.min(L, 3)) + hi.length, `同詞條有 ${hi.filter(x => x.sid !== d.sid).length} 個字義已達大致熟悉以上；此字義${L === 1 ? '不熟悉' : L === 2 ? '模糊印象' : '最近一次測驗答錯'}`);
      }
      if (L > 0) {
        const t = facts.last.get(d.sid);
        const st = state(d.sid);
        const future = st && st.mem && st.due > now && st.status === 'review';
        if (t && t < staleSince && !future) add('stale', d.sid, (now - t) / DAY, `已 ${Math.floor((now - t) / DAY)} 天沒有紀錄`);
      }
    });
  });

  /* D6：作答樣本足夠但表現較弱的詞性及題型(最近 90 天) */
  const since6 = now - RULE.groupWindowDays * DAY;
  const all = { n: 0, c: 0 };
  const g = new Map();
  const gget = (k, label) => { let x = g.get(k); if (!x) { x = { key: k, label, n: 0, c: 0, wrongSids: new Set() }; g.set(k, x); } return x; };
  facts.quiz.forEach(ev => {
    if (ev.at < since6 || !scope.has(ev.sid)) return;
    all.n++; if (ev.correct) all.c++;
    const d = dims.byId.get(ev.sid);
    const rows = [gget('type:' + (ev.type || 'other'), ctx.typeLabel ? ctx.typeLabel(ev.type) : ev.type)];
    if (d) rows.push(gget('pos:' + d.pos, POS_LABEL[d.pos] || d.pos));
    rows.forEach(x => { x.n++; if (ev.correct) x.c++; else x.wrongSids.add(ev.sid); });
  });
  const overall = all.n >= RULE.groupMinN ? all.c / all.n : null;
  const groups = [];
  if (overall != null) {
    g.forEach(x => {
      if (x.n < RULE.groupMinN) return;
      const acc = x.c / x.n;
      if (acc <= overall - RULE.groupGap + 1e-9) groups.push({ key: x.key, kind: x.key.split(':')[0], value: x.key.slice(x.key.indexOf(':') + 1), label: x.label, n: x.n, correct: x.c, accuracy: acc, overall, sids: [...x.wrongSids] });
    });
    groups.sort((a, b) => a.accuracy - b.accuracy);
    groups.forEach(x => x.sids.forEach(sid => add('group', sid, 1 - x.accuracy, `${x.kind === 'type' ? '題型' : '詞性'}「${x.label}」正確率 ${Math.round(x.accuracy * 100)}%(${x.correct}/${x.n})，整體 ${Math.round(overall * 100)}%`)));
  }

  return DIAG.map(def => {
    const raw = out[def.key] || [];
    const best = new Map();
    raw.forEach(x => { const c = best.get(x.sid); if (!c || x.score > c.score) best.set(x.sid, x); });
    const items = [...best.values()].sort((a, b) => (b.score - a.score) || (a.sid < b.sid ? -1 : 1));
    const res = { ...def, sids: items.map(x => x.sid), items: items.slice(0, RULE.showMax), count: items.length };
    if (def.key === 'group') { res.groups = groups; res.overall = overall; res.sampleN = all.n; res.insufficient = overall == null; }
    if (def.key === 'highfreq') { res.insufficient = !hfOn; res.learnedN = learnedInScope; }
    return res;
  });
}
