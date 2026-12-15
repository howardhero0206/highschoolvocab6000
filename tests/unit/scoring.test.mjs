/* 單元測試：計分 js/quiz/scoring.js (node --test tests/unit/) */
import test from 'node:test';
import assert from 'node:assert/strict';
import { grade, scoreAttempt, resultsOf, isAnswered, breakdown, KEY } from '../../js/quiz/scoring.js';

const choice = { type: 'meaning-choice', questionId: 'Q-CEEC108-L1-0001-S001-MCD01', senseId: 'CEEC108-L1-0001-S001', entryId: 'CEEC108-L1-0001',
  correctAnswer: '蘋果', correctIndex: 2,
  options: [{ text: '香蕉', senseId: 'CEEC108-L1-0002-S001' }, { text: '橘子', senseId: 'CEEC108-L1-0001-S002' }, { text: '蘋果', senseId: 'CEEC108-L1-0001-S001' }, { text: '梨子', senseId: 'CEEC108-L1-0003-S001' }],
  sameWordOptions: ['CEEC108-L1-0001-S002'] };
const typed = { type: 'spelling', questionId: 'Q-CEEC108-L1-0004-S001-SPD01', senseId: 'CEEC108-L1-0004-S001', entryId: 'CEEC108-L1-0004', correctAnswer: 'center', acceptedAnswers: ['center'] };
const MQ = 'Q-CEEC108-L3-0003-S001-MAD01';
const match = { type: 'matching', questionId: MQ, pairs: [
  { senseId: 'A', entryId: 'EA', word: 'a', meaning: '甲', questionId: MQ }, { senseId: 'B', entryId: 'EB', word: 'b', meaning: '乙', questionId: MQ },
  { senseId: 'C', entryId: 'EC', word: 'c', meaning: '丙', questionId: MQ }, { senseId: 'D', entryId: 'ED', word: 'd', meaning: '丁', questionId: MQ }] };

test('作答判斷', () => {
  assert.equal(isAnswered(choice, { value: 0 }), true);
  assert.equal(isAnswered(choice, { value: null }), false);
  assert.equal(isAnswered(typed, { value: '  ' }), false);
  assert.equal(isAnswered(match, { value: [null, null, null, null] }), false);
  assert.equal(isAnswered(match, { value: [0, null, null, null] }), true);
});

test('選擇題：正確、錯誤、多義字自動原因', () => {
  assert.equal(grade(choice, { value: 2 }).correct, true);
  const g = grade(choice, { value: 1 });
  assert.equal(g.correct, false);
  assert.equal(g.autoReason, 'polysemy');
  assert.equal(g.chosenSenseId, 'CEEC108-L1-0001-S002');
  assert.equal(grade({ ...choice, type: 'pos-choice' }, { value: 0 }).autoReason, 'pos');
  assert.equal(grade(choice, null).outcome, 'unanswered');
});

test('輸入題：沿用 checkTyped，英美拼法依設定', () => {
  assert.equal(grade(typed, { value: 'center' }).verdict, 'correct');
  assert.equal(grade(typed, { value: 'centre' }).correct, true);
  assert.equal(grade(typed, { value: 'centre' }, { allowVariants: false }).correct, false);
  assert.equal(grade(typed, { value: 'centr' }).autoReason, 'spelling');
  assert.equal(grade({ ...typed, lemma: 'center', group: 'n' }, { value: 'centers' }).autoReason, 'form');
});

test('配對題：每組 0.25 分', () => {
  const g = grade(match, { value: [0, 1, 3, 2] });
  assert.equal(g.points, 0.5);
  assert.equal(g.correct, false);
  assert.equal(g.okCount, 2);
  assert.equal(grade(match, { value: [0, 1, 2, 3] }).correct, true);
});

test('整份計分與作答紀錄', () => {
  const qs = [choice, typed, match];
  const ans = [{ value: 2, elapsedMs: 1000 }, { value: 'centr', elapsedMs: 2000 }, { value: [0, 1, 2, 3], elapsedMs: 4000 }];
  const { graded, score } = scoreAttempt(qs, ans);
  assert.equal(score.total, 3);
  assert.equal(score.correct, 2);
  assert.equal(score.wrong, 1);
  assert.equal(score.points, 2);
  assert.equal(score.durationMs, 7000);
  const rs = resultsOf({ attemptId: 'A1', submittedAt: 1, style: 'practice', config: { mode: 'custom' }, questions: qs, answers: ans }, graded);
  assert.equal(rs.length, 1 + 1 + 4, '配對題每組一筆');
  assert.equal(rs[0].questionId, choice.questionId);
  assert.equal(rs[2].questionId, match.questionId);
  assert.equal(rs[2].senseId, 'A');
  const by = breakdown(qs, graded, KEY.type);
  assert.equal(by.get('matching').n, 4);
  assert.equal(by.get('spelling').pct, 0);
});
