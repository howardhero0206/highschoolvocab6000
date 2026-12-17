/* 單元測試：Phase 5.4A Final Hardening F54A-02 — 偏好題號的快照一致性 (T-A18、X13)
   preferQuestion 只採用能可靠對回原題的紀錄：status submitted、非 voided、非配對、答錯／正式交卷未作答；
   題號、字義、正規化題型都與測驗快照一致；有 qIndex 時嚴格核對同一位置；沒有 qIndex 的舊紀錄只在快照中唯一對應時採用。
   缺少必要識別資料、題型不一致、位置不一致或有歧義 → 不建立偏好題號 (依一般候選規則，不固定首候選)。
   題號、字義由正式題庫動態挑選。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDiskFetch } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';

installDiskFetch();
const RP = await import('../../js/quiz/retest-prefer.js');
const NB = await import('../../js/quiz/notebook.js');
const { rows } = await H.enumerateBank();
const g = H.multiGroups(rows)[0];
const [c1, c2] = g.rows.map(r => r.questionId);
const S = g.senseId, T = g.type;
const OTHER_T = T === 'cloze-choice' ? 'preposition' : 'cloze-choice';
const OTHER_S = rows.find(r => r.senseId !== S && r.type === T).senseId;
const T0 = Date.UTC(2026, 11, 1);
const snap = (qid, type, senseId, extra = {}) => ({ questionId: qid, type, questionType: type, senseId, options: [], ...extra });
const att = (id, questions, extra = {}) => ({ attemptId: id, status: 'submitted', questions, answers: questions.map(() => null), ...extra });
const res = (id, attemptId, qIndex, questionId, extra = {}) => ({ resultId: id, at: T0, attemptId, qIndex, questionId, type: T, senseId: S, entryId: H.entryOf(S), outcome: 'wrong', correct: false, ...extra });
const ok = (r, a) => RP.preferEligible(r, id => (id === a.attemptId ? a : null));

test('正向：快照一致 (有 qIndex 同位置；未作答也採用)', () => {
  const a = att('A1', [snap('Q-X', T, OTHER_S), snap(c1, T, S)]);
  assert.equal(ok(res('R1', 'A1', 1, c1), a), true);
  assert.equal(ok(res('R2', 'A1', 1, c1, { outcome: 'unanswered' }), a), true);
  // 題型只有 type 或只有 questionType 的快照
  assert.equal(ok(res('R3', 'A1', 0, c1), att('A1', [{ questionId: c1, type: T, senseId: S }])), true);
  assert.equal(ok(res('R4', 'A1', 0, c1), att('A1', [{ questionId: c1, questionType: T, senseId: S }])), true);
});

test('正向：沒有 qIndex 的舊紀錄 → 快照中唯一對應且一致才採用', () => {
  const a = att('A1', [snap('Q-X', T, OTHER_S), snap(c1, T, S)]);
  assert.equal(ok(res('R1', 'A1', null, c1), a), true);
  assert.equal(ok(res('R1', 'A1', undefined, c1), a), true);
});

test('負向：快照缺 senseId、結果缺 senseId、字義不一致 → 不採用', () => {
  assert.equal(ok(res('R1', 'A1', 0, c1), att('A1', [{ questionId: c1, type: T, questionType: T }])), false, '快照缺 senseId');
  assert.equal(ok(res('R1', 'A1', 0, c1, { senseId: undefined }), att('A1', [snap(c1, T, S)])), false, '結果缺 senseId');
  assert.equal(ok(res('R1', 'A1', 0, c1), att('A1', [snap(c1, T, OTHER_S)])), false, '字義不一致');
});

test('負向：題型不一致、缺題型、未知題型、快照 type 與 questionType 互相矛盾 → 不採用', () => {
  assert.equal(ok(res('R1', 'A1', 0, c1), att('A1', [snap(c1, OTHER_T, S)])), false, '結果與快照題型不同');
  assert.equal(ok(res('R1', 'A1', 0, c1, { type: undefined }), att('A1', [snap(c1, T, S)])), false, '結果缺題型');
  assert.equal(ok(res('R1', 'A1', 0, c1), att('A1', [{ questionId: c1, senseId: S }])), false, '快照缺題型');
  assert.equal(ok(res('R1', 'A1', 0, c1, { type: 'no-such-type' }), att('A1', [snap(c1, 'no-such-type', S)])), false, '未知題型');
  assert.equal(ok(res('R1', 'A1', 0, c1), att('A1', [{ questionId: c1, type: T, questionType: OTHER_T, senseId: S }])), false, '快照題型互相矛盾');
  assert.equal(ok(res('R1', 'A1', 0, c1, { type: ' ' + T + ' ' }), att('A1', [snap(c1, T, S)])), true, '前後空白正規化後相同 → 採用');
});

test('負向：位置不一致、位置超出範圍、qIndex 不是整數 → 不採用 (不改用題號搜尋)', () => {
  const a = att('A1', [snap(c1, T, S), snap(c2, T, S)]);
  assert.equal(ok(res('R1', 'A1', 1, c1), a), false, 'qIndex 指向另一題');
  assert.equal(ok(res('R1', 'A1', 5, c1), a), false, '超出範圍');
  assert.equal(ok(res('R1', 'A1', -1, c1), a), false, '負數');
  assert.equal(ok(res('R1', 'A1', '0', c1), a), false, '字串位置');
  assert.equal(ok(res('R1', 'A1', 0.5, c1), a), false, '非整數');
});

test('負向：沒有 qIndex 的舊紀錄 → 題號在快照重複 (歧義) 或對不到 → 不採用', () => {
  assert.equal(ok(res('R1', 'A1', null, c1), att('A1', [snap(c1, T, S), snap(c1, T, S)])), false, '歧義');
  assert.equal(ok(res('R1', 'A1', null, c1), att('A1', [snap(c2, T, S)])), false, '對不到');
  assert.equal(ok(res('R1', 'A1', null, c1), att('A1', [snap(c1, OTHER_T, S)])), false, '唯一但題型不一致');
});

test('負向 (維持)：放棄、作廢、配對、答對、找不到測驗 → 不採用', () => {
  const a = att('A1', [snap(c1, T, S)]);
  assert.equal(ok(res('R1', 'A1', 0, c1), { ...a, status: 'abandoned' }), false);
  assert.equal(ok(res('R1', 'A1', 0, c1), { ...a, voided: [{ questionId: c1, position: 0 }] }), false);
  assert.equal(ok(res('R1', 'A1', 0, c1, { outcome: 'correct' }), a), false);
  assert.equal(ok(res('R1', 'A1', 0, 'matching:x', { type: 'matching' }), att('A1', [snap('matching:x', 'matching', S)])), false);
  assert.equal(RP.preferEligible(res('R1', 'A9', 0, c1), () => null), false);
});

test('preferQuestionMap：不合格紀錄不建立偏好題號；合格紀錄由新到舊', () => {
  const A = {
    A1: att('A1', [snap(c1, T, S)]),
    A2: att('A2', [{ questionId: c2, type: T, questionType: T }]),          // 缺 senseId
    A3: att('A3', [snap(c2, OTHER_T, S)]),                                   // 題型不一致
  };
  const results = [res('R1', 'A1', 0, c1), { ...res('R2', 'A2', 0, c2), at: T0 + 1 }, { ...res('R3', 'A3', 0, c2), at: T0 + 2 }];
  const pq = RP.preferQuestionMap([S], NB.bySense(results), id => A[id] || null);
  assert.deepEqual(pq.get(S), [c1], '只採用一致的 R1');
  const none = RP.preferQuestionMap([S], NB.bySense(results.slice(1)), id => A[id] || null);
  assert.equal(none.has(S), false, '全部不合格 → 不建立 (依一般候選規則)');
});
