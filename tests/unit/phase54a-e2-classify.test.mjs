/* 單元測試：Phase 5.4A Final Hardening F54A-03 — E2 分類必須 fail-closed (Addendum §3.2；T-A03、T-A05、X05)
   E2 (D2 防護引起的合法連鎖差異) 必須同時成立：
     1. 反事實重跑 (preferQuestion 指定舊版候選) 與舊版逐項相同
     2. 新版 trace 有 quizGuard 拒絕事件 (face／answer-shown／reveals-typed-answer)，反事實 trace 沒有 (連鎖起點、被擋候選)
     3. 唯一觸發候選：起點之前改選的候選中，只把它換回舊候選時，以當時的 quizGuard 狀態重算就不再拒絕被擋候選
     4. 只把觸發候選換回舊候選重跑，拒絕事件消失 (可重現的因果)
     5. 起點之前的差異只能是同位置的候選替換；其他差異都在起點之後
   任何一項不成立 (含 trigger 為 null) → FAIL。
   這裡用可控制的替身組題器 (只在測試內) 驗證分類器本身；真實 E2 正向 fixture 見 phase54a-d2-guard.test.mjs (D2 合併後必跑)。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFull } from './helpers/p54a-audit.mjs';

const TYPING = new Set(['spelling', 'listen-spell', 'cloze-typing']);
const low = s => String(s || '').toLowerCase();
const targets = q => [q.correctAnswer, ...(q.options || []).map(o => o.text)].map(low);
function quizGuard() {
  const shown = new Set(), typed = new Set();
  return {
    taken(type, q) {
      if (TYPING.has(type) && shown.has(low(q.correctAnswer))) return 'answer-shown';
      if (targets(q).some(w => typed.has(w))) return 'reveals-typed-answer';
      return null;
    },
    add(type, q) { targets(q).forEach(w => shown.add(w)); if (TYPING.has(type)) typed.add(low(q.correctAnswer)); },
  };
}
const Q = (id, type, senseId, answer, opts = []) => ({ questionId: id, type, senseId, entryId: senseId.replace(/-S\d+$/, ''), correctAnswer: answer, options: opts.map(text => ({ text })), correctIndex: 0 });
/* 替身組題器：slots 依建立順序；多候選字義依 preferQuestion 或 pick(plan) 起點；guard 依 hooks 決定 */
function engine(slots, hooks = {}) {
  const byId = new Map(slots.flatMap(s => s.cands).map(q => [q.questionId, q]));
  const B = {
    quizGuard,
    buildQuiz(plan) {
      const trace = Array.isArray(plan.trace) ? plan.trace : null;
      const pq = plan.preferQuestion instanceof Map ? plan.preferQuestion : new Map();
      const g = quizGuard();
      const out = [];
      for (const s of slots) {
        let cands = s.cands;
        if (hooks.swapBefore && hooks.swapBefore(plan, s)) cands = hooks.swapBefore(plan, s);
        const pin = pq.get(s.senseId);
        let k = pin ? cands.findIndex(c => c.questionId === pin[0]) : (s.start || 0);
        if (k < 0) k = 0;
        for (let j = 0; j < cands.length; j++) {
          const q = cands[(k + j) % cands.length];
          const forced = hooks.block && hooks.block(plan, s, q);
          const why = forced || g.taken(s.type, q);
          if (why) { if (trace) trace.push({ type: s.type, senseId: s.senseId, questionId: q.questionId, stage: 'stemTaken', result: 'fail', reason: why }); continue; }
          g.add(s.type, q);
          out.push({ ...q, type: s.type });
          if (trace) trace.push({ type: s.type, senseId: s.senseId, questionId: q.questionId, stage: 'make', result: 'pass', via: 'start' });
          break;
        }
      }
      out.forEach((q, i) => { q.n = i; });
      return { questions: out, types: [...new Set(slots.map(s => s.type))], target: slots.length };
    },
  };
  return { B, lookup: id => byId.get(id) || null };
}
const S1 = 'CEEC108-L1-0001-S001', S2 = 'CEEC108-L1-0002-S001', S3 = 'CEEC108-L1-0003-S001', S0 = 'CEEC108-L1-0004-S001';
const C1 = Q('Q-S1-C1', 'word-choice', S1, 'alpha', ['alpha', 'beta', 'gamma', 'delta']);
const C2 = Q('Q-S1-C2', 'word-choice', S1, 'alpha', ['alpha', 'beta', 'gamma', 'apple']);
const C2x = Q('Q-S1-C2', 'word-choice', S1, 'alpha', ['alpha', 'beta', 'gamma', 'omega']);   // 不會顯示 apple
const SP = Q('Q-S2-SP', 'spelling', S2, 'apple');
const W = Q('Q-S3-W', 'word-choice', S3, 'zeta', ['zeta', 'eta', 'theta', 'iota']);
const W2 = Q('Q-S3-W2', 'word-choice', S3, 'zeta', ['zeta', 'eta', 'theta', 'kappa']);
const D1 = Q('Q-S0-D1', 'word-choice', S0, 'mu', ['mu', 'nu', 'xi', 'pi']);
const D2 = Q('Q-S0-D2', 'word-choice', S0, 'mu', ['mu', 'nu', 'xi', 'apple']);
const plan = { seed: 'e2-fixture' };
const multi = keys => new Set(keys);
const pinned = (B, pins) => B.buildQuiz({ ...plan, preferQuestion: new Map(Object.entries(pins).map(([k, v]) => [k, [v]])) });
function run(slots, hooks, oldPins, keys) {
  const { B, lookup } = engine(slots, hooks);
  const oldB = pinned(B, oldPins);          // 舊版 (首候選)：等同反事實
  const newB = B.buildQuiz({ ...plan });
  return { k: classifyFull(B, plan, oldB, newB, multi(keys), { lookup }), oldB, newB };
}

test('正向：唯一觸發候選、機制成立、單獨換回即消失、差異都在起點之後 → E2 (含完整歸因)', () => {
  const slots = [{ senseId: S1, type: 'word-choice', cands: [C1, C2], start: 1 }, { senseId: S2, type: 'spelling', cands: [SP] }, { senseId: S3, type: 'word-choice', cands: [W] }];
  const { k } = run(slots, {}, { [S1]: C1.questionId }, ['word-choice|' + S1]);
  assert.equal(k.cls, 'E2', JSON.stringify(k));
  assert.equal(k.trigger, C2.questionId);
  assert.equal(k.chainStart.questionId, SP.questionId);
  assert.equal(k.chainStart.reason, 'answer-shown');
  assert.equal(k.attribution && k.attribution.mechanism, true);
  assert.equal(k.attribution && k.attribution.singleRevert, true);
});

test('負向：拒絕事件無法由任何改選候選解釋 (trigger＝null) → FAIL', () => {
  const slots = [{ senseId: S1, type: 'word-choice', cands: [C1, C2x], start: 1 }, { senseId: S2, type: 'spelling', cands: [SP] }, { senseId: S3, type: 'word-choice', cands: [W] }];
  const hooks = { block: (p, s, q) => (s.senseId === S2 && !(p.preferQuestion && p.preferQuestion.get(S1)) ? 'answer-shown' : null) };
  const { k } = run(slots, hooks, { [S1]: C1.questionId }, ['word-choice|' + S1]);
  assert.equal(k.cls, 'FAIL', JSON.stringify(k));
  assert.equal(k.why, 'guard-not-reproduced');
});

test('負向：兩個改選候選都足以觸發 (單一觸發候選不成立) → FAIL', () => {
  const slots = [{ senseId: S0, type: 'word-choice', cands: [D1, D2], start: 1 }, { senseId: S1, type: 'word-choice', cands: [C1, C2], start: 1 }, { senseId: S2, type: 'spelling', cands: [SP] }, { senseId: S3, type: 'word-choice', cands: [W] }];
  const { k } = run(slots, {}, { [S0]: D1.questionId, [S1]: C1.questionId }, ['word-choice|' + S0, 'word-choice|' + S1]);
  assert.equal(k.cls, 'FAIL', JSON.stringify(k));
  assert.equal(k.why, 'ambiguous-trigger');
});

test('負向：只換回觸發候選重跑，拒絕事件仍在 (不可重現的因果) → FAIL', () => {
  const slots = [{ senseId: S0, type: 'word-choice', cands: [D1, Q('Q-S0-D1b', 'word-choice', S0, 'mu', ['mu', 'nu', 'xi', 'rho'])], start: 0 }, { senseId: S1, type: 'word-choice', cands: [C1, C2], start: 1 }, { senseId: S2, type: 'spelling', cands: [SP] }, { senseId: S3, type: 'word-choice', cands: [W] }];
  // 替身：S0 沒有被指定時，S2 一律被擋 (與 S1 的候選無關)
  const hooks = { block: (p, s) => (s.senseId === S2 && !(p.preferQuestion && p.preferQuestion.get(S0)) ? 'answer-shown' : null) };
  const { k } = run(slots, hooks, { [S0]: D1.questionId, [S1]: C1.questionId }, ['word-choice|' + S0, 'word-choice|' + S1]);
  assert.equal(k.cls, 'FAIL', JSON.stringify(k));
  assert.equal(k.why, 'single-revert-not-reproducible');
});

test('負向：起點之前有非候選替換的差異 (其他非預期差異) → FAIL', () => {
  const slots = [{ senseId: S3, type: 'word-choice', cands: [W] }, { senseId: S1, type: 'word-choice', cands: [C1, C2], start: 1 }, { senseId: S2, type: 'spelling', cands: [SP] }];
  // 替身：S1 沒有被指定時，最早的單一候選字義換成另一題 (不是多候選字義的合法替換)
  const hooks = { swapBefore: (p, s) => (s.senseId === S3 && !(p.preferQuestion && p.preferQuestion.get(S1)) ? [W2] : null) };
  const { k } = run(slots, hooks, { [S1]: C1.questionId }, ['word-choice|' + S1]);
  assert.equal(k.cls, 'FAIL', JSON.stringify(k));
  assert.equal(k.why, 'pre-chain-diff');
});

test('負向 (維持)：反事實不同 → FAIL；沒有 quizGuard → FAIL', () => {
  const slots = [{ senseId: S1, type: 'word-choice', cands: [C1, C2], start: 1 }, { senseId: S2, type: 'spelling', cands: [SP] }, { senseId: S3, type: 'word-choice', cands: [W] }];
  const { B, lookup } = engine(slots);
  const newB = B.buildQuiz({ ...plan });
  const fakeOld = { ...newB, questions: newB.questions.map(q => ({ ...q, questionId: q.questionId + '-X' })) };
  assert.equal(classifyFull(B, plan, fakeOld, newB, multi(['word-choice|' + S1]), { lookup }).cls, 'FAIL');
  const oldB = pinned(B, { [S1]: C1.questionId });
  const noGuard = { buildQuiz: B.buildQuiz };
  assert.equal(classifyFull(noGuard, plan, oldB, newB, multi(['word-choice|' + S1]), { lookup }).cls, 'FAIL');
});

test('E0／E1 規則不變：相同 → E0；只有同位置候選替換 → E1 (反事實相同)', () => {
  const slots = [{ senseId: S1, type: 'word-choice', cands: [C1, C2x], start: 1 }, { senseId: S3, type: 'word-choice', cands: [W] }];
  const { B, lookup } = engine(slots);
  const newB = B.buildQuiz({ ...plan });
  assert.equal(classifyFull(B, plan, newB, newB, multi(['word-choice|' + S1]), { lookup }).cls, 'E0');
  const oldB = pinned(B, { [S1]: C1.questionId });
  const k = classifyFull(B, plan, oldB, newB, multi(['word-choice|' + S1]), { lookup });
  assert.equal(k.cls, 'E1', JSON.stringify(k));
});
