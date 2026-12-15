/* Phase 5.1b：未完成測驗「無法取得授權檢查結果」的安全處理 (js/quiz/draft-void.js checkDraft／voidUnverifiable)
   模擬離線且沒有題庫索引快取：data/quiz/index.json 讀取失敗。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

installDiskFetch(ROOT, { 'data/quiz/index.json': join(ROOT, 'no-such-dir', 'index.json') });
const V = await import('../../js/quiz/draft-void.js');
const { scoreAttempt } = await import('../../js/quiz/scoring.js');

const idx = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const MQ = Object.keys(idx.matching)[0];
const match = { questionId: MQ, type: 'matching', questionType: 'matching', senseId: idx.matching[MQ][0], source: 'lexicon-auto', ruleId: 'R-matching', ruleVersion: '1.1.0',
  questionText: '配對', options: [], pairs: idx.matching[MQ].map(s => ({ senseId: s, word: 'w', pos: 'n.', meaning: 'm' })), meaningOrder: [0, 1, 2, 3] };
const authored = { questionId: 'Q-CEEC108-L1-0001-S001-CC01', type: 'cloze-choice', questionType: 'cloze-choice', senseId: 'CEEC108-L1-0001-S001', source: 'authored',
  questionText: 'A ___ B', correctAnswer: 'x', options: [{ text: 'x' }, { text: 'y' }, { text: 'z' }, { text: 'w' }], correctIndex: 0 };
const ans = (v, extra = {}) => ({ value: v, elapsedMs: 1000, ...extra });
const draftOf = (qs, as) => ({ attemptId: 'QA-unverifiable', questions: qs.map(q => JSON.parse(JSON.stringify(q))), answers: as, cur: 0, opts: {} });

test('無法取得題庫索引：不修改草稿、回報待確認的未作答 Derived 題數 (不靜默繼續)', async () => {
  const d = draftOf([authored, match, match, authored], [ans(0, { checked: true }), ans([0, 1, 2, 3], { checked: true }), ans(null), ans(null)]);
  const before = JSON.stringify(d);
  const r = await V.checkDraft(d);
  assert.equal(r.checked, false);
  assert.equal(r.changed, false);
  assert.equal(r.pending, 1, '只有第 3 題 (未作答的程式組題配對) 需要授權檢查');
  assert.ok(r.error);
  assert.equal(JSON.stringify(d), before, '稍後再繼續：草稿原樣保留');
});

test('學生選擇「移除這些題目並繼續」：未作答的 Derived 題以 unverifiable 作廢、不計分；已作答及 Authored 題保留', async () => {
  const d = draftOf([authored, match, match, authored], [ans(0, { checked: true }), ans([0, 1, 2, 3], { checked: true }), ans(null), ans(null)]);
  d.cur = 2;
  const r = V.voidUnverifiable(d, 1700000000000);
  assert.deepEqual(r, { changed: true, voided: 1, remaining: 3, unansweredLeft: 1, answered: 2, byReason: { unverifiable: 1 } });
  assert.deepEqual(d.questions.map(q => q.type), ['cloze-choice', 'matching', 'cloze-choice']);
  assert.deepEqual(d.voided.map(v => [v.questionId, v.position, v.reason]), [[MQ, 2, 'unverifiable']]);
  assert.equal(d.cur, 2);
  assert.equal(scoreAttempt(d.questions, d.answers, {}).score.total, 3);
  assert.equal(V.reasonText(r.byReason), '無法確認開放狀態 1 題');
  assert.equal(V.voidUnverifiable(d).changed, false, '不重複作廢');
});

test('草稿沒有未作答的 Derived 題目：不需要讀取題庫索引，照常繼續 (不提示)', async () => {
  const d = draftOf([authored, match], [ans(null), ans([0, 1, 2, 3], { checked: true })]);
  const r = await V.checkDraft(d);
  assert.equal(r.checked, true);
  assert.equal(r.changed, false);
  assert.equal(V.unansweredDerived(d).length, 0);
});

test('作廢原因說明依實際原因組合', () => {
  assert.equal(V.reasonText({ revoked: 2, changed: 1 }), '撤銷授權 2 題、題目內容已更新 1 題');
  assert.equal(V.reasonText({}), V.VOID_REASON_ZH);
});
