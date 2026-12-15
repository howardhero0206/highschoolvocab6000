/* Phase 5.1a 補修 2 (G0-R06)：作答中的測驗遇到撤銷授權 (js/quiz/draft-void.js)
   暫存題庫索引撤銷配對題 Q-CEEC108-L3-0003-S001-MAD01 (matching、levels、fingerprints 都不再列出)。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

const REVOKED = 'Q-CEEC108-L3-0003-S001-MAD01';
const idx = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const rev = { ...idx, matching: { ...idx.matching }, fingerprints: { ...idx.fingerprints }, levels: { ...idx.levels, 3: idx.levels['3'].filter(t => t !== 'matching') } };
delete rev.matching[REVOKED]; delete rev.fingerprints[REVOKED];
const tmp = mkdtempSync(join(tmpdir(), 'v6k-void-'));
writeFileSync(join(tmp, 'index.json'), JSON.stringify(rev));
installDiskFetch(ROOT, { 'data/quiz/index.json': join(tmp, 'index.json') });
const bank = await import('../../js/quiz/bank.js');
const V = await import('../../js/quiz/draft-void.js');
const { scoreAttempt } = await import('../../js/quiz/scoring.js');
await bank.loadBase();
await bank.loadTypes(['matching', 'cloze-choice'], [1, 5, 6]);

const mSnap = (q, qid = q.questionId) => ({ questionId: qid, type: 'matching', questionType: 'matching', senseId: q.pairs[0].senseId, source: q.source, ruleId: 'R-matching', ruleVersion: '1.1.0',
  questionText: q.questionText, options: [], pairs: q.pairs.map(p => ({ senseId: p.senseId, entryId: p.entryId, formId: p.formId, word: p.word, pos: p.pos, meaning: p.meaning })), meaningOrder: [0, 1, 2, 3] });
const kept = bank.matchingSets();
const revoked = mSnap({ ...kept[0], pairs: idx.matching[REVOKED].map(s => ({ senseId: s, word: 'w', pos: 'n.', meaning: 'm' })) }, REVOKED);
const cc = (() => { const q = bank.autoQuestionsOf('cloze-choice')[0]; return { ...q, type: 'cloze-choice', options: q.options.map(o => ({ text: o.text, senseId: o.senseId })), correctIndex: q.options.findIndex(o => o.text === q.correctAnswer) }; })();
const ans = (v, extra = {}) => ({ value: v, elapsedMs: 1000, ...extra });
const draftOf = (questions, answers, cur = 0) => ({ attemptId: 'QA-test', questions: questions.map(q => JSON.parse(JSON.stringify(q))), answers, cur, opts: {} });

test('未作答且已撤銷的題目移除並記錄；已作答 (含已撤銷題) 保留；目前題號調整', async () => {
  const d = draftOf([mSnap(kept[0]), revoked, cc, revoked, mSnap(kept[1]), cc],
    [ans([0, 1, 2, 3], { checked: true }), ans(null), ans(cc.correctIndex, { checked: true }), ans([1, null, null, null]), ans(null), ans(null, { timedOut: true })], 1);
  // 第 4 題 (index 3) 也是撤銷題但已部分作答 → 保留
  const r = await V.voidRevokedUnanswered(d, 1700000000000);
  assert.deepEqual(r, { changed: true, voided: 1, remaining: 5, unansweredLeft: 1, answered: 4, byReason: { revoked: 1 } });
  assert.deepEqual(d.questions.map(q => q.questionId), [kept[0].questionId, cc.questionId, REVOKED, kept[1].questionId, cc.questionId]);
  assert.equal(d.answers.length, 5);
  assert.equal(d.cur, 1, '原本停在被移除的第 2 題 → 改為下一題');
  assert.deepEqual(d.voided.map(v => [v.questionId, v.position, v.reason]), [[REVOKED, 1, 'revoked']]);
  assert.deepEqual(d.voided[0].senseIds, idx.matching[REVOKED]);
  // 計分只計剩餘題目 (作廢題不列入分母)
  const { score } = scoreAttempt(d.questions, d.answers, {});
  assert.equal(score.total, d.questions.length);
  // 再檢查一次不會重複作廢
  const again = await V.voidRevokedUnanswered(d);
  assert.equal(again.changed, false);
  assert.equal(d.voided.length, 1);
});

test('剩餘題目全部撤銷：有作答 → unansweredLeft 0 (正常交卷)；完全沒有作答 → 草稿清空', async () => {
  const d = draftOf([cc, revoked, revoked], [ans(cc.correctIndex, { checked: true }), ans(null), ans(null)], 2);
  const r = await V.voidRevokedUnanswered(d);
  assert.equal(r.voided, 2);
  assert.equal(r.remaining, 1);
  assert.equal(r.unansweredLeft, 0);
  assert.equal(d.cur, 0);
  const e = draftOf([revoked], [ans(null)]);
  const r2 = await V.voidRevokedUnanswered(e);
  assert.equal(r2.remaining, 0);
  assert.equal(e.questions.length, 0);
});

test('沒有撤銷題、或只有 Authored 題：草稿不變', async () => {
  const d = draftOf([mSnap(kept[0]), cc], [ans(null), ans(null)]);
  const before = JSON.stringify(d);
  const r = await V.voidRevokedUnanswered(d);
  assert.equal(r.changed, false);
  assert.equal(JSON.stringify(d), before);
});
