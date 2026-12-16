/* 單元測試：Phase 5.4A 候選池的延遲載入與並發 (Addendum §2.1；T-A12；I10)
   - 同級同題型同時載入只請求一次；失敗移除可重試；只下載範圍需要的分檔 (不預載全庫)
   - 候選逐題延遲解碼：載入分檔不解碼，取用哪個字義才解碼那個字義的候選 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

installDiskFetch();
const disk = globalThis.fetch;
const calls = [];
let failOnce = new Set();
globalThis.fetch = async url => {
  const rel = String(url).replace(/^\.?\//, '').split('?')[0];
  calls.push(rel);
  if (failOnce.has(rel)) { failOnce.delete(rel); throw new Error('network'); }
  return disk(url);
};
const bank = await import('../../js/quiz/bank.js');
await bank.loadBase();
const quizFiles = () => calls.filter(c => /^data\/quiz\/L\d\//.test(c));

test('T-A12：同級同題型並發載入只請求一次，只下載指定級別的分檔', async () => {
  calls.length = 0;
  await Promise.all([bank.loadTypes(['cloze-choice'], [2]), bank.loadTypes(['cloze-choice'], [2]), bank.loadTypes(['cloze-choice', 'preposition'], [2])]);
  assert.deepEqual(quizFiles().sort(), ['data/quiz/L2/cloze-choice.json', 'data/quiz/L2/preposition.json']);
  await bank.loadTypes(['cloze-choice'], [2]);
  assert.equal(quizFiles().length, 2, '已載入的分檔不再請求');
  assert.ok(!bank.typeLoaded('cloze-choice', 1) && bank.typeLoaded('cloze-choice', 2));
});

test('T-A12：載入失敗不留下快取，可重試', async () => {
  calls.length = 0;
  failOnce = new Set(['data/quiz/L3/preposition.json']);
  await assert.rejects(bank.loadTypes(['preposition'], [3]));
  assert.equal(bank.typeLoaded('preposition', 3), false);
  await bank.loadTypes(['preposition'], [3]);
  assert.equal(bank.typeLoaded('preposition', 3), true);
  assert.equal(quizFiles().filter(c => c === 'data/quiz/L3/preposition.json').length, 2);
});

test('T-A12：候選逐題延遲解碼 (Derived 分檔載入時不解碼，取用字義時只解碼該字義的候選)', async () => {
  assert.equal(typeof bank.candidateStats, 'function', 'bank.candidateStats 尚未實作');
  await bank.loadTypes(['word-choice'], [4]);
  const s0 = bank.candidateStats('word-choice');
  assert.ok(s0.candidates > 0 && s0.decoded === 0, JSON.stringify(s0));
  const ix = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
  const bit = 1 << ix.types.indexOf('word-choice');
  const sid = Object.keys(ix.senses).find(s => s.includes('-L4-') && (ix.senses[s] & bit));
  const c = bank.autoCandidates('word-choice', sid);
  assert.ok(c.length >= 1 && c.every(q => q.questionId && q.senseId === sid));
  const s1 = bank.candidateStats('word-choice');
  assert.equal(s1.decoded, c.length, '只解碼這個字義的候選');
  assert.equal(s1.candidates, s0.candidates);
  // 題號反查不解碼整級
  const r = bank.questionById(c[0].questionId);
  assert.equal(r.questionId, c[0].questionId);
  assert.equal(bank.candidateStats('word-choice').decoded, c.length);
});
