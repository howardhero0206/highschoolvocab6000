/* Phase 5.4B 測試共用工具
   - 參考測試 fixture (Design v1.0 tests/fixtures.cjs，sha b80b231d…) 的 ESM 移植：合成 30 個字義 (10 弱、10 證據不足、10 穩定)、
     每字義一題例句選擇題；政策改用正式核心索引 data/quiz/index.json 的 typePolicy (與設計包 baseline 政策逐題型相同，測試核對)。
   - 參考模型 (reference/adaptive54.cjs，sha 4477b712…) 原樣保存在 tests/fixtures/phase5-4b-reference/，只供對照，不是正式程式。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { ROOT } from './disk-fetch.mjs';

const require = createRequire(import.meta.url);
export const REFERENCE_PATH = join(ROOT, 'tests/fixtures/phase5-4b-reference/adaptive54.cjs');
export const REFERENCE_SHA256 = '4477b712a96af3e732fa300faa657ebbd34ca7a449e6c74b11c01bc509321527';
export const referenceSha = () => createHash('sha256').update(readFileSync(REFERENCE_PATH)).digest('hex');
export const Ref = require(REFERENCE_PATH);

const index = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
export const policy = { types: index.typePolicy };
export const now = Date.UTC(2026, 11, 16, 12);
export const legacy = policy.types.matching.allContextsQuestionIds;

export function sense(i, state = 'weak') {
  return {
    senseId: 'S' + i, entryId: 'E' + i, active: true, ceecLevel: (i % 6) + 1, word: ['approach', 'sustain', 'remote', 'cultivate', 'evidence', 'precise'][i % 6],
    obs: { state, enough: state !== 'insufficient', latest: state === 'weak' ? 'wrong' : state === 'insufficient' ? null : 'correct' },
    signals: state === 'insufficient' ? [] : ['Q', 'R'], index: state === 'weak' ? 70 : state === 'stable' ? 10 : null, due: false,
  };
}
export function q(id, sid, type = 'cloze-choice', extra = {}) {
  return { id, senseId: sid, type, origin: 'authored', verified: true, reviewed: true, active: true, held: false, revoked: false, available: true, downloaded: true, stemKeys: [], ...extra };
}
export function inp(extra = {}) {
  const scope = Array.from({ length: 30 }, (_, i) => sense(i, i < 10 ? 'weak' : i < 20 ? 'insufficient' : 'stable'));
  return { entry: 'custom', types: ['cloze-choice'], policy, confirmed: true, style: 'practice', strategy: 'adaptive', scope, candidates: scope.map(s => q('Q' + s.senseId, s.senseId)), asOf: now, seed: 'demo-01', size: 10, exposures: [], difficulty: 'mixed', speech: true, offline: false, ...extra };
}
export const exposed = (id, at = now - 100) => ({ id, at, verified: true, submitted: true, voided: false });

/* 正式輸出與參考輸出比較 (只差版本字串) */
export const sansVersion = o => { const x = JSON.parse(JSON.stringify(o)); delete x.version; return x; };

/* 固定種子亂數 (測試用；正式程式不用) */
export function lcg(seed) { let x = seed >>> 0; return () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 4294967296); }

/* ------------------------------ 正式資料 fixture (學習紀錄只在測試行程內) ------------------------------
   以正式 buildQuiz 出題、scoring.scoreAttempt／resultsOf 計分產生測驗紀錄與作答結果 (與網站交卷相同的資料形狀)，
   再經正式 5.3 adapter53.adapt → diagnose53.diagnose 取得診斷 (live53.evidenceNow 的同一組純函式)。 */
export async function realModules() {
  const D = await import('../../../js/data.js');
  const bank = await import('../../../js/quiz/bank.js');
  const B = await import('../../../js/quiz/builder.js');
  const S = await import('../../../js/quiz/scoring.js');
  const T = await import('../../../js/quiz/types.js');
  const A53 = await import('../../../js/analytics/adapter53.js');
  const D53 = await import('../../../js/analytics/diagnose53.js');
  return { D, bank, B, S, T, A53, D53 };
}
/* 一份測驗紀錄。how(q, i)：'c' 答對｜'w' 答錯｜'u' 未作答 */
export function attemptOf(M, questions, { id, at, how = () => 'c', status = 'submitted', voided = null, mode = 'custom' }) {
  const wrongOf = q => (q.type === 'matching' ? [1, 0, ...Array.from({ length: q.pairs.length - 2 }, (_, i) => i + 2)] : (M.T.TYPE_BY_KEY[q.type] || {}).input === 'typed' ? 'zzqxv' : (q.correctIndex + 1) % q.options.length);
  const rightOf = q => (q.type === 'matching' ? Array.from({ length: q.pairs.length }, (_, i) => i) : (M.T.TYPE_BY_KEY[q.type] || {}).input === 'typed' ? q.correctAnswer : q.correctIndex);
  const answers = questions.map((q, i) => { const h = how(q, i); return { value: h === 'u' ? null : h === 'w' ? wrongOf(q) : rightOf(q), elapsedMs: 2000 }; });
  const { graded, score } = M.S.scoreAttempt(questions, answers, { caseSensitive: false, allowVariants: true });
  const attempt = { attemptId: id, v: 1, status, submitReason: 'manual', createdAt: at - 60000, startedAt: at - 60000, submittedAt: at, style: 'practice', config: { mode, types: [] },
    questions, answers, graded: graded.map(g => ({ points: g.points, correct: g.correct, outcome: g.outcome })), score, ...(voided ? { voided } : {}) };
  return { attempt, results: M.S.resultsOf(attempt, graded) };
}
export function evidenceFrom(M, data, { results, attempts, asOf, acc = {} }) {
  const catalog = M.A53.buildCatalog(data, { now: asOf, ...acc });
  const adapted = M.A53.adapt({ results, attempts, catalog, entries: data.entries.map(e => e.entryId), asOf });
  const diag = M.D53.diagnose({ catalog, rows: adapted.rows, asOf, level: 'all', source: 'all' });
  return { algorithmVersion: 'test', asOf, catalog, rows: adapted.rows, quality: adapted.quality, diag };
}
/* 深層凍結 (證明唯讀) */
export function deepFreeze(o, seen = new Set()) {
  if (!o || typeof o !== 'object' || seen.has(o)) return o;
  seen.add(o);
  if (o instanceof Map) { o.forEach(v => deepFreeze(v, seen)); return o; }
  Object.values(o).forEach(v => deepFreeze(v, seen));
  return Object.freeze(o);
}
