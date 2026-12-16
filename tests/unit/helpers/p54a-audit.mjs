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
   E2 只在組題器有 D2 quizGuard 時成立：反事實與舊版 (含 D2) 逐項相同，且由 trace 找出連鎖起點 (quizGuard 判定代碼及被擋候選)
   與觸發它的候選 (改選後的題目，其題面／答案與被擋候選重疊)。 */
const D2_CODES = new Set(['face', 'answer-shown', 'reveals-typed-answer']);
export function classifyFull(B, plan, oldB, newB, multiKeys) {
  if (canon(oldB) === canon(newB)) return { cls: 'E0' };
  const pq = new Map(plan.preferQuestion || []);
  oldB.questions.forEach(q => { if (multiKeys.has(q.type + '|' + q.senseId)) pq.set(q.senseId, [q.questionId]); });
  const cfTrace = [];
  const cf = B.buildQuiz({ ...plan, preferQuestion: pq, trace: cfTrace });
  const cfOk = canon(cf) === canon(oldB);
  const shape = classifyPair(oldB, newB, multiKeys);
  if (!cfOk) return { cls: 'FAIL', why: 'counterfactual', shape: shape.cls };
  if (shape.cls === 'E1') return { cls: 'E1', changed: shape.changed, counterfactual: true };
  if (typeof B.quizGuard !== 'function') return { cls: 'FAIL', why: 'chain-without-d2', shape };
  const trace = [];
  B.buildQuiz({ ...plan, trace });
  const cfFails = new Set(cfTrace.filter(t => t.stage === 'stemTaken' && t.result === 'fail').map(t => t.questionId + '|' + t.reason));
  const start = trace.find(t => t.stage === 'stemTaken' && t.result === 'fail' && D2_CODES.has(t.reason) && !cfFails.has(t.questionId + '|' + t.reason));
  const oldIds = new Map(oldB.questions.map(q => [q.type + '|' + q.senseId, q.questionId]));
  const changed = newB.questions.filter(q => multiKeys.has(q.type + '|' + q.senseId) && oldIds.has(q.type + '|' + q.senseId) && oldIds.get(q.type + '|' + q.senseId) !== q.questionId)
    .map(q => ({ type: q.type, senseId: q.senseId, old: oldIds.get(q.type + '|' + q.senseId), new: q.questionId }));
  let trigger = null;
  if (start) {
    const blockedQ = newB.questions.concat(oldB.questions).find(q => q.questionId === start.questionId) || { questionId: start.questionId, type: start.type };
    const norm = w => String(w || '').normalize('NFC').toLowerCase().trim();
    const tset = q => new Set([...(B.quizTargets ? B.quizTargets(q) : []), ...(B.typedAnswers ? B.typedAnswers(q) : [])].map(norm));
    const bt = tset(blockedQ);
    const c = changed.find(x => { const q = newB.questions.find(y => y.questionId === x.new); return q && [...tset(q)].some(w => bt.has(w)); });
    trigger = c ? c.new : null;
  }
  return start ? { cls: 'E2', changed, chainStart: { questionId: start.questionId, type: start.type, senseId: start.senseId, reason: start.reason }, trigger, counterfactual: true }
    : { cls: 'FAIL', why: 'chain-without-guard-evidence', changed };
}
