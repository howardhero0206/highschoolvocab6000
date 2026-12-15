/* Phase 5.1b：D1 (Pilot 相關) 聽力候選題逐題核對 — 播放文字、提示、計分、答案變體 (node --test tests/unit/)
   這裡只驗證「題目規格 × 網站計分」；實際語音是否讀對須實機驗收 (docs/TTS-ACCEPTANCE.md)，本測試不能代替。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { grade } from '../../js/quiz/scoring.js';
import { isKnownHeteronym } from '../../js/quiz/lang.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const json = p => JSON.parse(readFileSync(p, 'utf8'));
const docs = [];
for (const L of readdirSync(join(ROOT, 'content', 'batches'))) {
  for (const f of readdirSync(join(ROOT, 'content', 'batches', L))) if (f.endsWith('.json')) docs.push(json(join(ROOT, 'content', 'batches', L, f)));
}
const superseded = new Set(docs.flatMap(d => d.supersedes || []));
const active = docs.filter(d => !superseded.has(d.batchId));
const pilot = new Set(active.filter(d => d.batchId.split('-')[2].startsWith('000')).flatMap(d => d.entries.flatMap(e => e.senses.map(s => s.senseId))));
const formText = new Map(active.flatMap(d => d.entries.flatMap(e => (e.forms || []).map(f => [f.formId, f.text]))));
const qs = [];
for (const L of readdirSync(join(ROOT, 'content', 'derived'))) {
  for (const f of readdirSync(join(ROOT, 'content', 'derived', L))) {
    for (const q of json(join(ROOT, 'content', 'derived', L, f)).questions) {
      if ((q.questionType === 'listening' || q.questionType === 'listen-spell') && pilot.has(q.senseId)) qs.push(q);
    }
  }
}
const audioOf = q => formText.get(q.formId) || q.questionText;     // js/quiz/derived-ref.js：out.audio
const KEYS = ['A', 'B', 'C', 'D'];

test('D1 聽力候選題：182 題 (聽音辨義 28、聽音拼字 154)，常見同形異音字 (affect 等) 未驗收前不出題', () => {
  assert.equal(qs.length, 182);
  assert.equal(qs.filter(q => q.questionType === 'listening').length, 28);
  assert.ok(qs.every(q => !isKnownHeteronym(audioOf(q))), qs.filter(q => isKnownHeteronym(audioOf(q))).map(q => q.questionId).join());
  assert.ok(!qs.some(q => q.questionId.startsWith('Q-CEEC108-L2-0016-')), 'affect 兩題維持不出題');
});

test('播放文字＝教材詞形；聽音辨義題幹就是播放文字、作答前不顯示中文正解', () => {
  for (const q of qs) {
    const t = audioOf(q);
    assert.ok(t && /^[A-Za-z][A-Za-z' -]*$/.test(t), q.questionId);
    if (q.questionType === 'listening') assert.equal(q.questionText, t, q.questionId);
    else {
      assert.equal(q.correctAnswer.toLowerCase(), t.toLowerCase(), q.questionId);
      assert.ok(!q.questionText.toLowerCase().includes(t.toLowerCase()), `${q.questionId} 題幹不可出現答案`);
    }
  }
});

test('聽音拼字：首字母、字母數提示與答案一致；正解及 acceptedAnswers 全部判為正確；不接受的變體判為錯誤', () => {
  for (const q of qs.filter(x => x.questionType === 'listen-spell')) {
    const h = q.hint;
    assert.equal(h.firstLetter.toLowerCase(), q.correctAnswer[0].toLowerCase(), q.questionId);
    assert.equal(h.letterCount, q.correctAnswer.replace(/[^A-Za-z]/g, '').length, q.questionId);
    const rq = { type: 'listen-spell', correctAnswer: q.correctAnswer, acceptedAnswers: q.acceptedAnswers, answerVariants: q.answerVariants, lemma: q.correctAnswer, group: null };
    for (const a of q.acceptedAnswers) assert.equal(grade(rq, { value: a }).correct, true, `${q.questionId} ${a}`);
    for (const v of q.answerVariants || []) {
      assert.equal(grade(rq, { value: v.text }).correct, !!v.accepted, `${q.questionId} 變體 ${v.text}`);
      if (v.accepted) assert.equal(v.text[0].toLowerCase(), h.firstLetter.toLowerCase());
    }
    assert.equal(grade(rq, { value: '' }).outcome, 'unanswered');
    assert.equal(grade(rq, { value: 'zzzz' }).correct, false);
  }
});

test('聽音辨義：正解選項唯一、選項重排後計分仍對應正解', () => {
  for (const q of qs.filter(x => x.questionType === 'listening')) {
    const opts = q.options.map(o => ({ text: o.text, senseId: o.senseId }));
    const ci = KEYS.indexOf(q.correctOptionKey);
    assert.equal(q.options[ci].text, q.correctAnswer, q.questionId);
    assert.equal(new Set(opts.map(o => o.text)).size, 4, q.questionId);
    for (let r = 0; r < 4; r++) {
      const order = [0, 1, 2, 3].map(i => (i + r) % 4);
      const rq = { type: 'listening', senseId: q.senseId, options: order.map(i => opts[i]), correctIndex: order.indexOf(ci) };
      for (let pick = 0; pick < 4; pick++) assert.equal(grade(rq, { value: pick }).correct, order[pick] === ci, `${q.questionId} r${r} p${pick}`);
    }
  }
});
