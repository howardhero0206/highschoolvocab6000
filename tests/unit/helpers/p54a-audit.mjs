/* Phase 5.4A 稽核計算 (單元測試與 tests/phase54a/audit.mjs 共用)：
   - candidateDistribution：Addendum §3.1 路徑 A (單字義範圍，custom／mixed／plan／exam 各 400 次) 及路徑 B (級別範圍，custom，200 題，400 次)
   - legacyEquivalence：Addendum §3.2 E0／E1／E2 分類＋反事實重跑
   全部只設定範圍與題型，由正式 buildQuiz 選題 (X04)，不直接指定題號。 */
import { SEEDS_A01, scopeFrom, levelScope, cfgFor, typeContextOf, onlyType, canon } from './p54a.mjs';

export const PATH_A_CONTEXTS = ['custom', 'mixed', 'plan', 'exam'];
export const PATH_B_SIZE = 200;

function pathAFor(B, data, g, ctx, seeds) {
  const scope = scopeFrom(data, [g.senseId]);
  const cfg = cfgFor(B, g.type, ctx);
  let avail = B.availability(scope, { speech: true, levels: [g.level] });
  if (ctx === 'mixed' || ctx === 'plan') avail = onlyType(avail, g.type);
  const counts = Object.fromEntries(g.rows.map(r => [r.questionId, 0]));
  let none = 0, other = 0;
  for (const seed of seeds) {
    const out = B.buildQuiz({ data, cfg, scope, avail, seed, typeContext: typeContextOf(ctx) });
    const q = out.questions.find(x => x.type === g.type && x.senseId === g.senseId);
    if (!q) none++;
    else if (q.questionId in counts) counts[q.questionId]++;
    else other++;
  }
  return { counts, none, other };
}

export function candidateDistribution(B, data, groups, { seeds = SEEDS_A01, contexts = PATH_A_CONTEXTS, pathB = true } = {}) {
  const A = [];
  for (const g of groups) {
    const n = g.rows.length;
    const byCtx = {};
    for (const ctx of contexts) {
      const r = pathAFor(B, data, g, ctx, seeds);
      const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
      const shares = Object.fromEntries(Object.entries(r.counts).map(([k, v]) => [k, total ? v / total : 0]));
      const okShare = total > 0 && Object.values(shares).every(s => Math.abs(s - 1 / n) <= 0.2 / n + 1e-12);
      byCtx[ctx] = { ...r, total, shares, pass: okShare && r.other === 0 && r.none === 0 };
    }
    A.push({ key: g.key, type: g.type, senseId: g.senseId, level: g.level, n, candidates: g.rows.map(r => r.questionId), byContext: byCtx,
      pass: Object.values(byCtx).every(x => x.pass) });
  }
  const out = { pathA: { contexts, seeds: seeds.length, criterion: 'share within 1/n ± 0.2/n, every context', groups: A, pass: A.every(x => x.pass) } };
  if (!pathB) return out;
  // 路徑 B：以級別 × 題型為單位組卷 (同一份試卷同時觀察該級別該題型全部多候選組)
  const units = new Map();
  groups.forEach(g => { const k = g.level + '|' + g.type; if (!units.has(k)) units.set(k, []); units.get(k).push(g); });
  const Bg = [];
  let firstAll = 0, totalAll = 0;
  for (const [k, gs] of units) {
    const [lv, type] = [Number(k.split('|')[0]), k.split('|')[1]];
    const scope = levelScope(data, lv);
    const cfg = cfgFor(B, type, 'custom', PATH_B_SIZE);
    const avail = B.availability(scope, { speech: true, levels: [lv] });
    const counts = new Map(gs.map(g => [g.key, Object.fromEntries(g.rows.map(r => [r.questionId, 0]))]));
    const sizes = [];
    for (const seed of seeds) {
      const outQ = B.buildQuiz({ data, cfg, scope, avail, seed });
      sizes.push(outQ.questions.length);
      outQ.questions.forEach(q => { const c = counts.get(q.type + '|' + q.senseId); if (c && q.questionId in c) c[q.questionId]++; });
    }
    gs.forEach(g => {
      const c = counts.get(g.key);
      const total = Object.values(c).reduce((a, b) => a + b, 0);
      const first = c[g.rows[0].questionId];
      firstAll += first; totalAll += total;
      const firstShare = total ? first / total : null;
      const zero = Object.entries(c).filter(([, v]) => v === 0).map(([q]) => q);
      Bg.push({ key: g.key, type, senseId: g.senseId, level: lv, counts: c, total, firstShare, zero,
        pass: zero.length === 0 && firstShare !== null && firstShare >= 0.3 && firstShare <= 0.7 });
    });
    Bg.sizes = Bg.sizes || {};
    Bg.sizes[k] = { min: Math.min(...sizes), max: Math.max(...sizes), scopeSenses: scope.length, capacity: B.capacity(cfg, avail, scope) };
  }
  const agg = totalAll ? firstAll / totalAll : null;
  out.pathB = { size: PATH_B_SIZE, seeds: seeds.length, criterion: 'each candidate >= 1; per-group first share 30%-70%; aggregate first share 45%-55%',
    groups: Bg.map(x => x), units: Bg.sizes || {}, aggregateFirstShare: agg, firstAll, totalAll,
    pass: Bg.every(x => x.pass) && agg !== null && agg >= 0.45 && agg <= 0.55 };
  return out;
}

/* ---------------- Addendum §3.2：舊版 (凍結副本) 與新版逐份比較 ---------------- */
/* E1：只允許候選改變的那些題目本身不同 (以題目整體比較；同位置的字義、題型、詞條、n、correctIndex 必須相同) */
export function classifyPair(oldB, newB, multiKeys) {
  const a = oldB.questions, b = newB.questions;
  if (canon(oldB) === canon(newB)) return { cls: 'E0' };
  if (a.length !== b.length || canon(oldB.types) !== canon(newB.types) || oldB.target !== newB.target) return { cls: 'FAIL', why: 'shape' };
  const changed = [];
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (canon(x) === canon(y)) continue;
    const sameSlot = x.type === y.type && x.senseId === y.senseId && x.n === y.n && x.correctIndex === y.correctIndex && x.entryId === y.entryId;
    if (sameSlot && x.questionId !== y.questionId && multiKeys.has(x.type + '|' + x.senseId)) { changed.push({ n: i, type: x.type, senseId: x.senseId, old: x.questionId, new: y.questionId }); continue; }
    return { cls: 'FAIL', why: 'non-candidate-diff', at: i, old: x.questionId, new: y.questionId };
  }
  return changed.length ? { cls: 'E1', changed } : { cls: 'FAIL', why: 'unexplained' };
}
/* E1 反事實重跑：新版＋preferQuestion 指定舊版選的候選 → 必須與舊版逐項相同 (同時證明候選選擇沒有消耗主亂數流) */
export function counterfactual(B, plan, oldB, changed) {
  const pq = new Map(plan.preferQuestion || []);
  changed.forEach(c => pq.set(c.senseId, [c.old]));
  const cf = B.buildQuiz({ ...plan, preferQuestion: pq });
  return canon(cf) === canon(oldB);
}

/* 完整分類 (Addendum §3.2)：E0／E1／E2／FAIL。反事實＝新版＋preferQuestion 把舊版試卷中每個多候選字義指定為舊版選的候選。
   Final Hardening F54A-03：E2 一律 fail-closed，必須同時成立 (任何一項不成立 → FAIL，不以文字重疊推定因果)：
     1. 反事實重跑與舊版逐項相同；新版重跑 (含 trace) 與新版逐項相同
     2. 組題器有 D2 quizGuard；新版 trace 有反事實 trace 沒有的 quizGuard 拒絕事件 (連鎖起點、被擋候選)
     3. 起點之前的建立事件與反事實逐項同位置；差異只能是多候選字義的同位置候選替換
     4. 機制：以起點前的建立事件重建 quizGuard 狀態，全部用新版題目 → 對被擋候選回傳同一拒絕代碼；
        恰好一個替換候選「單獨改選就足以觸發」，且「只把它換回舊候選」就不再拒絕 (唯一觸發候選)
        (配對題不寫 trace，加入與不加入新版配對題的結果必須一致，否則歸因不完整)
     5. 只把觸發候選換回舊候選重跑：拒絕事件消失，且結果與舊版只剩同位置候選替換 (E0／E1)
   題目內容來源依序：opts.lookup (題庫原題)、新版、舊版快照；任何一題找不到 → FAIL。 */
const D2_CODES = new Set(['face', 'answer-shown', 'reveals-typed-answer']);
const fail = (why, extra = {}) => ({ cls: 'FAIL', why, ...extra });
export function classifyFull(B, plan, oldB, newB, multiKeys, opts = {}) {
  if (canon(oldB) === canon(newB)) return { cls: 'E0' };
  const pq = new Map(plan.preferQuestion || []);
  oldB.questions.forEach(q => { if (multiKeys.has(q.type + '|' + q.senseId)) pq.set(q.senseId, [q.questionId]); });
  const cfTrace = [];
  const cf = B.buildQuiz({ ...plan, preferQuestion: pq, trace: cfTrace });
  const shape = classifyPair(oldB, newB, multiKeys);
  if (canon(cf) !== canon(oldB)) return fail('counterfactual', { shape: shape.cls });
  if (shape.cls === 'E1') return { cls: 'E1', changed: shape.changed, counterfactual: true };
  if (typeof B.quizGuard !== 'function') return fail('chain-without-d2', { shape });
  const trace = [];
  const re = B.buildQuiz({ ...plan, trace });
  if (canon(re) !== canon(newB)) return fail('nondeterministic');
  const cfFails = new Set(cfTrace.filter(t => t.stage === 'stemTaken' && t.result === 'fail').map(t => t.questionId + '|' + t.reason));
  const si = trace.findIndex(t => t.stage === 'stemTaken' && t.result === 'fail' && D2_CODES.has(t.reason) && !cfFails.has(t.questionId + '|' + t.reason));
  if (si < 0) return fail('chain-without-guard-evidence');
  const start = trace[si];
  const chainStart = { questionId: start.questionId, type: start.type, senseId: start.senseId, reason: start.reason };
  // 題目內容 (guard 用原題；找不到就 fail-closed)
  const snaps = new Map(newB.questions.concat(oldB.questions).map(q => [q.questionId, q]));
  const lookup = typeof opts.lookup === 'function' ? opts.lookup : () => null;
  const content = qid => lookup(qid) || snaps.get(qid) || null;
  const blockedQ = content(start.questionId);
  if (!blockedQ) return fail('blocked-candidate-unknown', { chainStart });
  // 3. 起點前建立事件逐項對照
  const newMakes = trace.slice(0, si).filter(t => t.stage === 'make');
  const cfMakes = cfTrace.filter(t => t.stage === 'make');
  if (cfMakes.length < newMakes.length) return fail('pre-chain-diff', { chainStart, why2: 'length' });
  const repl = [];
  for (let i = 0; i < newMakes.length; i++) {
    const a = newMakes[i], b = cfMakes[i];
    if (a.type !== b.type || a.senseId !== b.senseId) return fail('pre-chain-diff', { chainStart, at: i, new: a.questionId, old: b.questionId });
    if (a.questionId === b.questionId) continue;
    if (!multiKeys.has(a.type + '|' + a.senseId)) return fail('pre-chain-diff', { chainStart, at: i, new: a.questionId, old: b.questionId });
    repl.push(i);
  }
  if (!repl.length) return fail('no-replaced-candidate-before-chain', { chainStart });
  const items = newMakes.map((a, i) => ({ type: a.type, nq: content(a.questionId), oq: content(cfMakes[i].questionId), nid: a.questionId, oid: cfMakes[i].questionId }));
  if (items.some(x => !x.nq || !x.oq)) return fail('made-question-unknown', { chainStart });
  const extrasList = [[], newB.questions.filter(q => q.type === 'matching')];
  const rejects = (useNew, extras) => {
    const g = B.quizGuard();
    extras.forEach(q => g.add('matching', q));
    items.forEach((x, i) => g.add(x.type, useNew(i) ? x.nq : x.oq));
    return g.taken(start.type, blockedQ) === start.reason;
  };
  const stable = f => { const r = extrasList.map(f); return r.every(v => v === r[0]) ? r[0] : null; };
  // 4. 機制
  const full = stable(ex => rejects(() => true, ex));
  if (full === null) return fail('attribution-incomplete', { chainStart, why2: 'matching-order' });
  if (!full) return fail('guard-not-reproduced', { chainStart, trigger: null });
  const evals = [];
  for (const j of repl) {
    const sufficient = stable(ex => rejects(i => i === j || !repl.includes(i), ex));
    const necessary = stable(ex => !rejects(i => i !== j, ex));
    if (sufficient === null || necessary === null) return fail('attribution-incomplete', { chainStart, why2: 'matching-order' });
    evals.push({ j, sufficient, necessary });
  }
  const suff = evals.filter(e => e.sufficient);
  if (suff.length !== 1) return fail(suff.length ? 'ambiguous-trigger' : 'no-sufficient-trigger', { chainStart, trigger: null, candidates: suff.map(e => items[e.j].nid) });
  if (!suff[0].necessary) return fail('trigger-not-necessary', { chainStart, trigger: null });
  const tg = items[suff[0].j], tgMake = newMakes[suff[0].j];
  // 5. 只把觸發候選換回舊候選重跑
  const pq1 = new Map(plan.preferQuestion || []);
  pq1.set(tgMake.senseId, [tg.oid]);
  const srTrace = [];
  const sr = B.buildQuiz({ ...plan, preferQuestion: pq1, trace: srTrace });
  if (srTrace.some(t => t.stage === 'stemTaken' && t.result === 'fail' && t.questionId === start.questionId && t.reason === start.reason))
    return fail('single-revert-not-reproducible', { chainStart, trigger: tg.nid });
  const residual = classifyPair(oldB, sr, multiKeys);
  if (residual.cls !== 'E0' && residual.cls !== 'E1') return fail('residual-unexplained', { chainStart, trigger: tg.nid, residual });
  const oldIds = new Map(oldB.questions.map(q => [q.type + '|' + q.senseId, q.questionId]));
  const changed = newB.questions.filter(q => multiKeys.has(q.type + '|' + q.senseId) && oldIds.has(q.type + '|' + q.senseId) && oldIds.get(q.type + '|' + q.senseId) !== q.questionId)
    .map(q => ({ type: q.type, senseId: q.senseId, old: oldIds.get(q.type + '|' + q.senseId), new: q.questionId }));
  return {
    cls: 'E2', changed, chainStart, trigger: tg.nid, triggerOld: tg.oid, triggerSense: tgMake.senseId, triggerType: tgMake.type,
    attribution: { mechanism: true, sufficient: true, necessary: true, singleRevert: true, residual: residual.cls, preChainReplacements: repl.length, matchingChecked: extrasList[1].length },
    counterfactual: true,
  };
}
