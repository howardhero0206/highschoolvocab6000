/* 單元測試：Derived 引用式執行期格式重建 js/quiz/derived-ref.js (node --test tests/unit/)
   以小型引用表 (lex) 重建 8 種題型的原始候選題及執行期題目；完整規模的逐題比對由 tools/build_data.py 呼叫 tools/verify_runtime.mjs。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { lexTables, decodeSource, toRuntime, decodeFile, lazyFile, SUPPORTED } from '../../js/quiz/derived-ref.js';

const LEX = {
  format: 'vocab6000-lab/quiz-lexicon', formatVersion: 1, level: 1,
  forms: [['CEEC108-L1-0001-F01', 'apple', 1], ['CEEC108-L1-0002-F01', 'banana', 1], ['CEEC108-L1-0003-F01', 'cherry', 2], ['CEEC108-L1-0004-F01', 'grape', 1],
    ['CEEC108-L1-0005-F01', 'center', 1], ['CEEC108-L1-0006-F01', 'walk', 1]],
  senses: [['CEEC108-L1-0001-S001', 0, 'n.', '蘋果', 'A2', 1, 1], ['CEEC108-L1-0002-S001', 1, 'n.', '香蕉', 'A2', 1, 1], ['CEEC108-L1-0003-S001', 2, 'n.', '櫻桃', 'A2', 2, 3],
    ['CEEC108-L1-0004-S001', 3, 'n.', '葡萄', 'A2', 1, 1], ['CEEC108-L1-0005-S001', 4, 'n.', '中心', 'A2', 1, 1], ['CEEC108-L1-0006-S001', 5, 'v.', '走路', 'A2', 1, 1]],
  examples: [['CEEC108-L1-0001-S001-EX01', 'I ate an apple after lunch.', '我午餐後吃了一顆蘋果。', 'apple'],
    ['CEEC108-L1-0005-S001-EX01', 'The center of the town is busy.', '鎮中心很熱鬧。', 'center'],
    ['CEEC108-L1-0006-S001-EX02', 'We walked to school together.', '我們一起走路上學。', 'walked']],
};
const T = (() => { const t = lexTables(LEX); t.formById = new Map(t.forms.map(f => [f.formId, f])); t.senseById = new Map(t.senses.map(s => [s.senseId, s])); return t; })();

test('引用表', () => {
  assert.equal(T.senses[2].rev, 2);
  assert.equal(T.senses[2].entryRev, 3);
  assert.equal(T.senses[5].group, 'v');
  assert.equal(T.senses[0].entryId, 'CEEC108-L1-0001');
});

test('英翻中 1.1.0：選項排列、正解鍵、依附教材', () => {
  const q = decodeSource([0, 1, 2, 3, '1023'], 'meaning-choice', '1.1.0', 1, T);
  assert.equal(q.questionId, 'Q-CEEC108-L1-0001-S001-MCD01');
  assert.deepEqual(q.options.map(o => o.text), ['香蕉', '蘋果', '櫻桃', '葡萄']);
  assert.equal(q.correctOptionKey, 'B');
  assert.equal(q.correctAnswer, '蘋果');
  assert.deepEqual(q.acceptedAnswers, ['蘋果']);
  assert.equal(q.review.status, 'pending');
  assert.deepEqual(q.dependsOn.map(d => [d.id, d.revision, d.role]), [
    ['CEEC108-L1-0001-S001', 1, 'answer'], ['CEEC108-L1-0001-F01', 1, 'answer'], ['CEEC108-L1-0001', 1, 'answer'],
    ['CEEC108-L1-0002-S001', 1, 'distractor'], ['CEEC108-L1-0002-F01', 1, 'distractor'], ['CEEC108-L1-0003-S001', 2, 'distractor'], ['CEEC108-L1-0003-F01', 2, 'distractor'],
    ['CEEC108-L1-0004-S001', 1, 'distractor'], ['CEEC108-L1-0004-F01', 1, 'distractor']]);
  const rt = toRuntime(q, T);
  assert.equal(rt.origin, 'derived');
  assert.equal(rt.source, 'lexicon-auto');
  assert.deepEqual(rt.options.map(o => o.senseId), ['CEEC108-L1-0002-S001', 'CEEC108-L1-0001-S001', 'CEEC108-L1-0003-S001', 'CEEC108-L1-0004-S001']);
});

test('英翻中多義詞形：例句語境 → 執行期 context', () => {
  const q = decodeSource([0, 1, 2, 3, '0123', 0], 'meaning-choice', '1.1.0', 1, T);
  assert.equal(q.questionText, 'I ate an apple after lunch.');
  assert.deepEqual(q.highlight, { text: 'apple', occurrence: 1 });
  assert.equal(q.exampleId, 'CEEC108-L1-0001-S001-EX01');
  const rt = toRuntime(q, T);
  assert.equal(rt.questionText, 'apple');
  assert.deepEqual(rt.context, { sentence: 'I ate an apple after lunch.', spans: [[9, 14]] });
});

test('聽音辨義、中翻英', () => {
  const li = toRuntime(decodeSource([0, 1, 2, 3, '3210'], 'listening', '1.1.0', 1, T), T);
  assert.equal(li.audio, 'apple');
  assert.equal(li.questionId, 'Q-CEEC108-L1-0001-S001-LID01');
  const wc = decodeSource([0, 1, 2, 3, '2301'], 'word-choice', '1.0.0', 1, T);
  assert.deepEqual(wc.options.map(o => o.text), ['cherry', 'grape', 'apple', 'banana']);
  assert.equal(wc.correctOptionKey, 'C');
  assert.equal(wc.questionText, 'n. 蘋果');
  assert.ok(wc.options.every(o => o.partOfSpeech === 'n.'));
});

test('拼字、聽音拼字 (辨義提示)', () => {
  const sp = decodeSource([4], 'spelling', '1.0.0', 1, T);
  assert.equal(sp.correctAnswer, 'center');
  assert.deepEqual(sp.hint, { firstLetter: 'c', letterCount: 6, partOfSpeech: 'n.' });
  const rt = toRuntime(sp, T);
  assert.deepEqual(rt.hint, { first: 'c', length: 6 });
  assert.deepEqual(rt.acceptedAnswers, ['center']);
  const ls = decodeSource([4, 1], 'listen-spell', '1.0.0', 1, T);
  assert.equal(ls.hint.disambiguationZh, '本題要拼的是意思為「中心」的字');
  assert.equal(toRuntime(ls, T).audio, 'center');
});

test('例句填空、詞性辨識', () => {
  const ct = decodeSource([5, 2], 'cloze-typing', '1.0.0', 1, T);
  assert.equal(ct.questionId, 'Q-CEEC108-L1-0006-S001-CTD02');
  assert.equal(ct.questionText, 'We _____ to school together.');
  assert.equal(ct.correctAnswer, 'walked');
  assert.deepEqual(ct.hint, { firstLetter: 'w', letterCount: 6 });
  const po = decodeSource([5, 2, '1023'], 'pos-choice', '1.1.0', 1, T);
  assert.equal(po.correctAnswer, '動詞(v.)');
  assert.deepEqual(po.options.map(o => o.text), ['名詞(n.)', '動詞(v.)', '形容詞(adj.)', '副詞(adv.)']);
  assert.equal(po.correctOptionKey, 'B');
  assert.deepEqual(toRuntime(po, T).spans, [[3, 9]]);
});

test('配對：4 組字義、執行期詞性', () => {
  const ma = decodeSource([0, 1, 2, 3], 'matching', '1.1.0', 1, T);
  assert.equal(ma.pairs.length, 4);
  assert.equal(ma.correctAnswer, 'apple=蘋果 / banana=香蕉 / cherry=櫻桃 / grape=葡萄');
  assert.equal(ma.dependsOn.filter(d => d.role === 'pair').length, 9);
  const rt = toRuntime(ma, T);
  assert.deepEqual(rt.pairs[2], { senseId: 'CEEC108-L1-0003-S001', entryId: 'CEEC108-L1-0003', formId: 'CEEC108-L1-0003-F01', word: 'cherry', meaning: '櫻桃', pos: 'n.' });
});

test('額外欄位 (可接受答案、答案變體) 隨引用保存', () => {
  const av = [{ text: 'centre', variety: 'UK', accepted: true, reasonZh: '測試' }];
  const q = decodeSource([4, { acc: ['center', 'centre'], av }], 'spelling', '1.0.0', 1, T);
  assert.deepEqual(q.acceptedAnswers, ['center', 'centre']);
  assert.deepEqual(q.answerVariants, av);
  assert.notEqual(q.answerVariants[0], av[0], '複製而非共用物件');
});

test('完整格式列與延遲解碼與完整解碼相同', () => {
  const file = { type: 'meaning-choice', ruleVersion: '1.1.0', level: 1, rows: [[0, 1, 2, 3, '1023'], [4, 0, 1, 2, '0123'], { full: { questionId: 'X', senseId: 'S' } }] };
  const full = decodeFile(file, LEX);
  const lazy = lazyFile(file, LEX).map(x => x.get());
  assert.equal(full.length, 3);
  assert.deepEqual(lazy, full);
  assert.ok(SUPPORTED.matching.includes('1.1.0'));
});
