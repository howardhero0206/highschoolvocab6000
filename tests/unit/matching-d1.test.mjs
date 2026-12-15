/* 單元測試：Phase 5.1b D1 英中配對正式計分 (node --test tests/unit/)
   以 ChatGPT D1_PART06_matching_review.json 的 15 題×24 種排列＝360 個預期計分案例 (tests/unit/fixtures/d1-matching-cases.json)
   對「目前候選題 (content/derived) ＋正式執行期程式 (js/quiz/matching.js、scoring.js)」實際計分：
   - 左欄 (英文) 與右欄 (中文) 各自獨立重排：每個案例在 24×24 種顯示順序下，以「點選畫面位置」作答，分數都必須等於預期；
   - 每組 0.25 分、部分得分、配對以 pair／senseId 對應 (不依顯示位置)；
   - 重複選取同一個中文：後選的取代先選的 (不可能兩組選到同一個中文)；再點已配對的中文可取消重選；
   - 作答紀錄 (resultsOf) 每組一筆、記錄 senseId、題目 ID 及選到的中文；
   - 撤銷授權：未作答的撤銷配對題從草稿移除、不計分 (draft-void)。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
installDiskFetch();
const M = await import('../../js/quiz/matching.js');
const { grade, scoreAttempt, resultsOf } = await import('../../js/quiz/scoring.js');
const { reshuffle } = await import('../../js/quiz/builder.js');

const FIX = JSON.parse(readFileSync(join(ROOT, 'tests/unit/fixtures/d1-matching-cases.json'), 'utf8'));
const CAND = new Map();
for (const lv of readdirSync(join(ROOT, 'content/derived'))) for (const f of readdirSync(join(ROOT, 'content/derived', lv))) {
  for (const q of JSON.parse(readFileSync(join(ROOT, 'content/derived', lv, f), 'utf8')).questions || []) if (q.questionType === 'matching') CAND.set(q.questionId, q);
}
function perms(n) {
  if (n === 1) return [[0]];
  return perms(n - 1).flatMap(p => Array.from({ length: n }, (_, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]));
}
const P4 = perms(4);
/* 候選題 → 執行期快照 (與 builder.js 固定配對題相同欄位) */
function snapOf(c, leftOrder, meaningOrder) {
  return { questionId: c.questionId, type: 'matching', questionType: 'matching', senseId: c.pairs[0].senseId, entryId: c.pairs[0].entryId,
    pairs: c.pairs.map(p => ({ senseId: p.senseId, entryId: p.entryId, formId: p.formId, word: p.en, pos: '', meaning: p.zh, questionId: c.questionId })),
    meaningOrder, leftOrder, options: [] };
}
/* 以「畫面位置」作答：mapping[i]＝第 i 組 (canonical) 要配的中文組；學生點左欄顯示位置，再點右欄顯示位置 */
function answerByClicks(q, mapping) {
  let st = { value: q.pairs.map(() => null), sel: null };
  const left = M.leftOrderOf(q);
  for (let k = 0; k < left.length; k++) {          // 依左欄由上而下
    const pi = left[k];
    st = M.selectWord(st, pi);
    const slot = q.meaningOrder.indexOf(mapping[pi]);
    st = M.assignMatch(st, q.meaningOrder[slot], left);
  }
  return st.value;
}

test('fixture：15 題、360 個預期案例；題目、雜湊及 canonical 組序與目前候選題一致', () => {
  assert.equal(FIX.questions.length, 15);
  assert.equal(FIX.questions.reduce((s, q) => s + q.cases.length, 0), 360);
  for (const x of FIX.questions) {
    const c = CAND.get(x.questionId);
    assert.ok(c, `候選題中找不到 ${x.questionId}`);
    assert.deepEqual(c.pairs.map(p => p.senseId), x.pairSenseIds);
  }
});

test('360 個預期案例 × 左右欄獨立重排 (24×24)：實際計分＝預期分數，每組 0.25 分', () => {
  let n = 0;
  for (const x of FIX.questions) {
    const c = CAND.get(x.questionId);
    for (const cs of x.cases) {
      for (const lo of P4) for (const mo of P4) {
        const q = snapOf(c, lo, mo);
        const value = answerByClicks(q, cs.mapping);
        assert.deepEqual(value, cs.mapping, '作答值以 canonical 組序保存，與顯示位置無關');
        const g = grade(q, { value });
        assert.equal(g.okCount, cs.expectedCorrectPairs);
        assert.equal(g.points, cs.expectedScoreFraction);
        assert.equal(g.points * 4, g.okCount, '每組 0.25 分');
        n++;
      }
    }
  }
  assert.equal(n, 360 * 576);
});

test('部分作答：未配完不能確認 (isAnswered 只要求至少一組)，交卷時未配的組計 0 分', () => {
  const c = CAND.get(FIX.questions[0].questionId);
  const q = snapOf(c, [0, 1, 2, 3], [3, 2, 1, 0]);
  let st = { value: [null, null, null, null], sel: null };
  st = M.selectWord(st, 0); st = M.assignMatch(st, 0, M.leftOrderOf(q));
  st = M.selectWord(st, 1); st = M.assignMatch(st, 2, M.leftOrderOf(q));
  const g = grade(q, { value: st.value });
  assert.deepEqual(st.value, [0, 2, null, null]);
  assert.equal(g.okCount, 1);
  assert.equal(g.points, 0.25);
  assert.equal(g.verdict, 'partial');
});

test('重複選取：同一個中文被第二組選走時，第一組自動清空；再點已配對的中文可取消重選', () => {
  const lo = [2, 0, 3, 1];
  let st = { value: [null, null, null, null], sel: null };
  st = M.selectWord(st, 0); st = M.assignMatch(st, 1, lo);
  st = M.selectWord(st, 3); st = M.assignMatch(st, 1, lo);
  assert.deepEqual(st.value, [null, null, null, 1], '中文 1 只能屬於一組');
  // 下一個待配的是左欄顯示順序中第一個空格 (位置 0 的第 2 組)
  assert.equal(st.sel, 2);
  st = M.assignMatch(st, 0, lo); st = M.assignMatch(st, 2, lo); st = M.assignMatch(st, 3, lo);
  assert.equal(st.value.filter(v => v !== null).length, 4);
  assert.equal(new Set(st.value).size, 4);
  // 全部配完後再點已配對的中文：取消該組並選取該組以便重配
  const st2 = M.assignMatch({ value: st.value.slice(), sel: null }, st.value[1], lo);
  assert.equal(st2.value[1], null);
  assert.equal(st2.sel, 1);
});

test('作答紀錄：每組一筆，記錄 senseId、題目 ID、選到的中文；總分以 0.25 計', () => {
  const x = FIX.questions.find(q => q.sourceStatus === 'authorized-existing');
  const c = CAND.get(x.questionId);
  const q = snapOf(c, [3, 1, 0, 2], [1, 0, 3, 2]);
  const value = [0, 2, 1, 3];
  const { graded, score } = scoreAttempt([q], [{ value }]);
  assert.equal(score.points, 0.5);
  const rows = resultsOf({ attemptId: 'A1', questions: [q], answers: [{ value }], style: 'practice', submittedAt: 1 }, graded);
  assert.equal(rows.length, 4);
  rows.forEach((r, k) => {
    assert.equal(r.senseId, c.pairs[k].senseId);
    assert.equal(r.questionId, c.questionId);
    assert.equal(r.correct, value[k] === k);
    assert.equal(r.answer, c.pairs[value[k]].zh);
  });
});

test('舊作答紀錄 (沒有 leftOrder) 以原順序顯示，計分不變', () => {
  const c = CAND.get(FIX.questions[0].questionId);
  const q = snapOf(c, undefined, [0, 1, 2, 3]);
  delete q.leftOrder;
  assert.deepEqual(M.leftOrderOf(q), [0, 1, 2, 3]);
  assert.equal(grade(q, { value: [0, 1, 2, 3] }).points, 1);
});

test('立即重練 (reshuffle)：左右欄都重新排列，配對內容與計分不變', () => {
  const c = CAND.get(FIX.questions[1].questionId);
  const q = snapOf(c, [0, 1, 2, 3], [0, 1, 2, 3]);
  let leftChanged = false, rightChanged = false;
  for (let s = 0; s < 20; s++) {
    const [r] = reshuffle([q], 'seed' + s);
    assert.deepEqual(r.pairs, q.pairs);
    assert.deepEqual([...r.leftOrder].sort(), [0, 1, 2, 3]);
    assert.deepEqual([...r.meaningOrder].sort(), [0, 1, 2, 3]);
    if (r.leftOrder.join() !== '0,1,2,3') leftChanged = true;
    if (r.meaningOrder.join() !== '0,1,2,3') rightChanged = true;
    assert.equal(grade(r, { value: [0, 1, 2, 3] }).points, 1);
  }
  assert.ok(leftChanged && rightChanged);
});
