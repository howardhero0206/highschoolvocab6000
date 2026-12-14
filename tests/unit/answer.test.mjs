/* 單元測試：輸入題作答判定 js/quiz/answer.js (node --test tests/unit/)
   Phase 5.1a 先固定 v0.15.6 現行行為，再加入 answerVariants 明確規格 (H-3) 的測試。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkTyped, normalizeInput, spellingVariants, isHomophone, diffChars, VERDICT_LABEL } from '../../js/quiz/answer.js';

test('正規化：空白、彎引號、破折號、句尾標點', () => {
  assert.equal(normalizeInput('  well   known  '), 'well known');
  assert.equal(normalizeInput('don’t'), "don't");
  assert.equal(normalizeInput('well – known'), 'well-known');
  assert.equal(normalizeInput('apple.'), 'apple');
  assert.equal(normalizeInput('apple。'), 'apple');
  assert.equal(normalizeInput(null), '');
});

test('完全正確、未作答、大小寫', () => {
  assert.equal(checkTyped('apple', ['apple']).verdict, 'correct');
  assert.equal(checkTyped(' Apple ', ['apple']).verdict, 'correct', '預設不分大小寫');
  assert.equal(checkTyped('', ['apple']).verdict, 'empty');
  const cs = checkTyped('Apple', ['apple'], { caseSensitive: true });
  assert.equal(cs.verdict, 'case');
  assert.equal(cs.correct, false);
  assert.equal(checkTyped('Taiwan', ['Taiwan'], { caseSensitive: true }).verdict, 'correct');
});

test('英美拼法：對照表與 -ize／-ise 規則；全域設定可關閉', () => {
  assert.deepEqual(spellingVariants('color'), ['colour']);
  assert.ok(spellingVariants('organize').includes('organise'));
  assert.deepEqual(spellingVariants('advertise'), [], '-ise 不可反推 -ize');
  const v = checkTyped('centre', ['center']);
  assert.equal(v.verdict, 'variant');
  assert.equal(v.correct, true);
  const off = checkTyped('centre', ['center'], { allowVariants: false });
  assert.equal(off.verdict, 'variant-off');
  assert.equal(off.correct, false);
  assert.equal(checkTyped('colours', ['colors']).verdict, 'variant');
});

test('詞形：有 lemma／group 時判為不適當詞形；沒有時不會', () => {
  const r = checkTyped('abuse', ['abused'], { lemma: 'abuse', group: 'v' });
  assert.equal(r.verdict, 'wrong-form');
  assert.equal(r.correct, false);
  assert.equal(checkTyped('apples', ['apple'], { lemma: 'apple', group: 'n' }).verdict, 'wrong-form');
  assert.notEqual(checkTyped('apples', ['apple']).verdict, 'wrong-form', '沒有 lemma 不判斷詞形');
  assert.equal(checkTyped('went', ['go'], { lemma: 'go', group: 'v' }).verdict, 'wrong-form');
});

test('連字號、同音異義、拼字錯誤、答錯', () => {
  assert.equal(checkTyped('well known', ['well-known']).verdict, 'hyphen');
  assert.equal(checkTyped('stationery', ['stationary']).verdict, 'homophone');
  assert.ok(isHomophone('flee', 'flea'));
  const sp = checkTyped('aple', ['apple']);
  assert.equal(sp.verdict, 'spelling');
  assert.ok(Array.isArray(sp.diff));
  assert.equal(checkTyped('banana', ['apple']).verdict, 'wrong');
});

test('字元差異', () => {
  const d = diffChars('aple', 'apple');
  assert.equal(d.filter(x => x.op === 'ins').length, 1);
  assert.equal(d.map(x => x.b).join(''), 'apple');
});

test('判定標籤', () => {
  for (const k of ['correct', 'variant', 'case', 'variant-off', 'wrong-form', 'hyphen', 'spelling', 'homophone', 'wrong', 'empty']) assert.ok(VERDICT_LABEL[k], k);
});
