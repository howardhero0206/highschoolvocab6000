/* ==========================================================================
   Phase 5 自我測驗：作答判定、計分與成績分析(純計算)
   - 每題 1 分；配對題 4 組各 0.25 分。未作答計為答錯(另列「未作答」)。
   - 錯誤原因只在規則能可靠判斷時自動標記(詞性題答錯→混淆詞性；選了同一個字的其他字義→混淆多重字義；
     拼字題的拼字錯誤→拼字錯誤；拼字正確但詞形不對→詞形變化錯誤)；其他原因由學生自己選擇。
   ========================================================================== */
import { TYPE_BY_KEY } from './types.js';
import { checkTyped } from './answer.js';

export function isAnswered(q, a) {
  if (!a) return false;
  if (q.type === 'matching') return Array.isArray(a.value) && a.value.some(v => v !== null && v !== undefined);
  if ((TYPE_BY_KEY[q.type] || {}).input === 'typed') return typeof a.value === 'string' && a.value.trim() !== '';
  return Number.isInteger(a.value);
}

/*
  判定一題。opts：{ caseSensitive, allowVariants }
  回傳 { points(0～1), correct:bool, outcome, verdict, note, pairs:[{ ok, chosen }](配對題), autoReason, chosenSenseId }
*/
export function grade(q, a, opts = {}) {
  const input = (TYPE_BY_KEY[q.type] || {}).input;
  if (!isAnswered(q, a)) {
    if (q.type === 'matching') return { points: 0, correct: false, outcome: 'unanswered', verdict: 'empty', pairs: q.pairs.map(() => ({ ok: false, chosen: null })) };
    return { points: 0, correct: false, outcome: 'unanswered', verdict: 'empty' };
  }
  if (q.type === 'matching') {
    const pairs = q.pairs.map((_, i) => ({ ok: a.value[i] === i, chosen: a.value[i] ?? null }));
    const ok = pairs.filter(p => p.ok).length;
    return { points: ok / q.pairs.length, correct: ok === q.pairs.length, outcome: ok === q.pairs.length ? 'correct' : 'wrong', verdict: ok === q.pairs.length ? 'correct' : 'partial', pairs, okCount: ok };
  }
  if (input === 'typed') {
    // Phase 5.1a：題目逐題判定的答案變體 (answerVariants) 優先於全域英美拼法設定 (H-3)
    const r = checkTyped(a.value, q.acceptedAnswers || [q.correctAnswer], { caseSensitive: !!opts.caseSensitive, allowVariants: opts.allowVariants !== false, lemma: q.lemma, group: q.group, variants: q.answerVariants });
    let autoReason = null;
    if (!r.correct) {
      if (r.verdict === 'wrong-form') autoReason = 'form';
      else if (r.verdict === 'spelling' || r.verdict === 'hyphen' || r.verdict === 'homophone') autoReason = 'spelling';
    }
    return { points: r.correct ? 1 : 0, correct: r.correct, outcome: r.correct ? 'correct' : 'wrong', verdict: r.verdict, note: r.note || '', diff: r.diff || null, autoReason };
  }
  const correct = a.value === q.correctIndex;
  const chosen = q.options[a.value] || null;
  let autoReason = null;
  if (!correct) {
    if (q.type === 'pos-choice') autoReason = 'pos';
    else if (chosen && chosen.senseId && chosen.senseId !== q.senseId && sameEntry(q, chosen.senseId)) autoReason = 'polysemy';
  }
  return { points: correct ? 1 : 0, correct, outcome: correct ? 'correct' : 'wrong', verdict: correct ? 'correct' : 'wrong', autoReason, chosenSenseId: chosen && chosen.senseId ? chosen.senseId : null, lookAlike: !correct && chosen && chosen.senseId && Array.isArray(q.lookAlike) && q.lookAlike.includes(chosen.senseId) };
}
/* 選項是否為同一個詞條的其他字義(多義字、熟字僻義題會標記 sameWordOptions) */
function sameEntry(q, sid) {
  if (Array.isArray(q.sameWordOptions) && q.sameWordOptions.includes(sid)) return true;
  return false;
}

/* 一份測驗的全部判定與分數 */
export function scoreAttempt(questions, answers, opts = {}) {
  const graded = questions.map((q, i) => grade(q, answers[i], opts));
  const total = questions.length;
  const points = graded.reduce((s, g) => s + g.points, 0);
  const correct = graded.filter(g => g.correct).length;
  const unanswered = graded.filter(g => g.outcome === 'unanswered').length;
  const wrong = total - correct - unanswered;
  const durationMs = answers.reduce((s, a) => s + ((a && a.elapsedMs) || 0), 0);
  return {
    graded,
    score: {
      total, points: Math.round(points * 100) / 100, pct: total ? Math.round((points / total) * 1000) / 10 : 0,
      correct, wrong, unanswered, durationMs, avgMs: total ? Math.round(durationMs / total) : 0,
    },
  };
}

/* 作答結果(quizResults)：每題、每個受測字義一筆 */
export function resultsOf(attempt, graded) {
  const out = [];
  const at = attempt.submittedAt || Date.now();
  attempt.questions.forEach((q, i) => {
    const g = graded[i];
    const a = attempt.answers[i] || {};
    const base = { at, attemptId: attempt.attemptId, qIndex: i, type: q.type, mode: attempt.style, quizMode: attempt.config ? attempt.config.mode : null, source: q.source || null, elapsedMs: a.elapsedMs || 0 };
    if (q.type === 'matching') {
      q.pairs.forEach((p, k) => {
        const pg = g.pairs[k];
        const chosen = pg.chosen !== null && pg.chosen !== undefined ? q.pairs[pg.chosen] : null;
        out.push({ ...base, resultId: `${attempt.attemptId}-${i}-${k}`, pair: k, questionId: p.questionId || `matching:${p.senseId}`, senseId: p.senseId, entryId: p.entryId,
          outcome: pg.chosen === null || pg.chosen === undefined ? 'unanswered' : pg.ok ? 'correct' : 'wrong', correct: pg.ok,
          answer: chosen ? chosen.meaning : null, correctAnswer: p.meaning, chosenSenseId: chosen ? chosen.senseId : null, verdict: pg.ok ? 'correct' : 'wrong', autoReason: null,
          elapsedMs: Math.round((a.elapsedMs || 0) / q.pairs.length) });
      });
      return;
    }
    const input = (TYPE_BY_KEY[q.type] || {}).input;
    const ans = input === 'typed' ? (a.value || null) : Number.isInteger(a.value) ? (q.options[a.value] || {}).text || null : null;
    out.push({ ...base, resultId: `${attempt.attemptId}-${i}`, questionId: q.questionId, senseId: q.senseId, entryId: q.entryId,
      outcome: g.outcome, correct: g.correct, answer: ans, correctAnswer: q.correctAnswer, chosenSenseId: g.chosenSenseId || null, verdict: g.verdict, autoReason: g.autoReason || null });
  });
  return out;
}

/* ------------------------------ 成績分析 ------------------------------ */
/*
  依分類計算正確率。keyFn(q, i) → 分類鍵(可回傳陣列)；配對題以每組計算。
  回傳 Map<key, { n, points, pct }>
*/
export function breakdown(questions, graded, keyFn, data) {
  const map = new Map();
  const add = (k, pts) => { if (k === null || k === undefined) return; const x = map.get(k) || { n: 0, points: 0 }; x.n++; x.points += pts; map.set(k, x); };
  questions.forEach((q, i) => {
    const g = graded[i];
    if (q.type === 'matching') {
      q.pairs.forEach((p, k) => { const keys = [].concat(keyFn({ ...q, senseId: p.senseId, entryId: p.entryId, partOfSpeech: p.pos, type: 'matching' }, i, data)); keys.forEach(key => add(key, g.pairs[k].ok ? 1 : 0)); });
      return;
    }
    [].concat(keyFn(q, i, data)).forEach(key => add(key, g.points));
  });
  map.forEach(x => { x.pct = x.n ? Math.round((x.points / x.n) * 1000) / 10 : 0; });
  return map;
}
export const KEY = {
  type: q => q.type,
  year: (q, i, data) => { const s = data && data.senseById.get(q.senseId); return s && s._ ? s._.year : null; },
  part: (q, i, data) => { const s = data && data.senseById.get(q.senseId); return s && s._ ? s._.part : null; },
  kind: (q, i, data) => { const s = data && data.senseById.get(q.senseId); return s ? s.kind : null; },
  pos: (q, i, data) => {
    const s = data && data.senseById.get(q.senseId);
    const groups = s && s._ && s._.posGroups ? [...s._.posGroups] : [];
    if (!groups.length) return null;
    return groups.length === 1 ? groups[0] : 'multi';
  },
};
