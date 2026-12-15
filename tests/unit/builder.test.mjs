/* 單元測試：測驗設定、可用題數及出題 js/quiz/builder.js (node --test tests/unit/)
   以 repo 內正式 data/quiz (v0.15.6 起的已核准題庫) 計算，fetch 改為讀取本機檔案。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
installDiskFetch();
const B = await import('../../js/quiz/builder.js');
const bank = await import('../../js/quiz/bank.js');
const { QUIZ_TYPES } = await import('../../js/quiz/types.js');
await bank.loadBase();

const index = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const levelOf = sid => Number(sid.split('-')[1].slice(1));
const allScope = Object.keys(index.senses).map(sid => ({ s: { senseId: sid, ceecLevel: levelOf(sid) }, e: { entryId: sid.replace(/-S\d{3}$/, '') } }));
const data = { senseToEntry: new Map(allScope.map(x => [x.s.senseId, x.e.entryId])), senseById: new Map() };

test('設定預設值與清理：保留學生自選題型、移除無效值', () => {
  const d = B.defaultConfig();
  assert.equal(d.mode, 'custom');
  assert.equal(d.size, 10);
  const keep = B.sanitizeConfig({ ...d, types: ['cloze-choice', 'polysemy', 'no-such-type'], size: 20 });
  assert.deepEqual(keep.types, ['cloze-choice', 'polysemy']);
  assert.equal(keep.size, 20);
  const bad = B.sanitizeConfig({ mode: 'x', types: [], size: 7 });
  assert.equal(bad.mode, 'custom');
  assert.equal(bad.size, 10);
  assert.ok(bad.types.length >= 1);
  assert.deepEqual(B.sanitizeConfig(null), d);
});

test('可用題數依正式題庫索引動態計算', () => {
  const av = B.availability(allScope, { speech: true });
  // 每個字義每種題型最多出一題：可出題數＝索引中有該題型的字義數 (A-04 同字義多題輪替列入 Phase 5.4)
  const senses = t => Object.values(index.senses).filter(m => m & (1 << index.types.indexOf(t))).length;
  for (const t of ['cloze-choice', 'polysemy', 'rare-sense', 'preposition']) assert.equal(av.byType[t].questions, senses(t), t);
  assert.equal(av.byType.matching.questions, Object.keys(index.matching).length, '配對題依固定 4 組計算');
  // v0.16.1：Howard 逐題授權的 Derived 題 (英翻中、中翻英、拼字、例句填空、詞性辨識) 依索引計算
  // v0.16.2：聽力題 (聽音辨義 28、聽音拼字 154；Howard 豁免 TTS 實機驗收後逐題授權) 也依索引計算
  for (const t of ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'pos-choice', 'listening', 'listen-spell']) {
    assert.ok(senses(t) > 0, t);
    assert.equal(av.byType[t].questions, senses(t), t);
  }
  assert.equal(senses('listening'), 28);
  assert.equal(senses('listen-spell'), 154);
  // 沒有英文語音的裝置：聽力題不出題 (其他題型不受影響)
  const noSpeech = B.availability(allScope, { speech: false });
  assert.ok(QUIZ_TYPES.filter(t => t.speech).every(t => noSpeech.byType[t.key].questions === 0));
  assert.ok(QUIZ_TYPES.filter(t => !t.speech).every(t => noSpeech.byType[t.key].questions === av.byType[t.key].questions));
});

test('題型選擇：自選只用已勾選且可出題的題型；混合用全部可出題的題型', () => {
  const av = B.availability(allScope, { speech: true });
  // v0.16.2 起聽音拼字已開放；沒有英文語音的裝置仍只用可出題的題型
  assert.deepEqual(B.typesFor({ ...B.defaultConfig(), types: ['cloze-choice', 'listen-spell'] }, av), ['cloze-choice', 'listen-spell']);
  assert.deepEqual(B.typesFor({ ...B.defaultConfig(), types: ['cloze-choice', 'listen-spell'] }, B.availability(allScope, { speech: false })), ['cloze-choice']);
  assert.deepEqual(B.typesFor({ ...B.defaultConfig(), types: ['cloze-choice', 'spelling'] }, av), ['cloze-choice', 'spelling']);
  // 混合：全部可出題的題型，但新題型 (Derived 程式組題，只開放自選) 不納入；配對題只用原 4 題
  const CUSTOM_ONLY = ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'pos-choice', 'listening', 'listen-spell'];
  const mixed = B.typesFor({ ...B.defaultConfig(), mode: 'mixed' }, av);
  assert.deepEqual(mixed.sort(), QUIZ_TYPES.map(t => t.key).filter(t => av.byType[t].questions > 0 && !CUSTOM_ONLY.includes(t)).sort());
});

test('出題：固定種子可重現、每個字義最多一題、答案位置平均', async () => {
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), types: ['cloze-choice'], years: [1], size: 20 });
  const scope = allScope.filter(x => x.s.ceecLevel === 1);
  await bank.loadTypes(['cloze-choice'], [1]);
  const av = B.availability(scope, { speech: true });
  const a = B.buildQuiz({ data, cfg, scope, avail: av, seed: 'unit-seed' });
  const b = B.buildQuiz({ data, cfg, scope, avail: av, seed: 'unit-seed' });
  assert.equal(a.questions.length, 20);
  assert.deepEqual(a.questions.map(q => q.questionId), b.questions.map(q => q.questionId));
  assert.equal(new Set(a.questions.map(q => q.senseId)).size, 20);
  assert.ok(a.questions.every(q => q.type === 'cloze-choice' && q.options[q.correctIndex].text === q.correctAnswer));
  const pos = [0, 0, 0, 0]; a.questions.forEach(q => pos[q.correctIndex]++);
  assert.ok(Math.max(...pos) - Math.min(...pos) <= 1, pos.join(','));
});

test('快照保留作答判定需要的欄位', () => {
  const s = B.snapshot({ questionId: 'Q', questionType: 'spelling', correctAnswer: 'center', acceptedAnswers: ['center'], lemma: 'center', group: 'n', hint: { first: 'c', length: 6 }, options: [] });
  assert.equal(s.type, 'spelling');
  assert.deepEqual(s.acceptedAnswers, ['center']);
  assert.equal(s.lemma, 'center');
  assert.equal(s.group, 'n');
});
