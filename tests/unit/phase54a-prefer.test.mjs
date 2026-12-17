/* 單元測試：Phase 5.4A D54-3 最近答錯原題優先 (Addendum §2.5；T-A08／T-A18；X13)
   - preferQuestion 只取「正式交卷 (status submitted)、不在該測驗 voided、不是配對、題號與測驗快照一致」的答錯 (含正式交卷未作答) 結果，由新到舊。
   - 只在既有重測／弱點來源建立 (Decision Register §2.3 交接來源表)；學習計畫任務 new、mode plan 交接一律不建立。
   - 不改錯題本清單、重測資格、5.3 診斷、FSRS 或任何紀錄 (純函式，輸入凍結)。
   題號、字義由正式題庫動態挑選。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';

installDiskFetch();
const D = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const qstore = await import('../../js/quiz/qstore.js');
const NB = await import('../../js/quiz/notebook.js');
const RP = await import('../../js/quiz/retest-prefer.js').catch(() => null);
await D.loadData();
const data = D.getData();
const { index, rows } = await H.enumerateBank();
const groups = H.multiGroups(rows);
const g = groups[0];
const [c1, c2] = g.rows.map(r => r.questionId);
await bank.loadBase();
await bank.loadTypes([g.type, 'meaning-choice'], [g.level]);
const QUIZ_SRC = readFileSync(join(ROOT, 'js/views/quiz.js'), 'utf8');
const need = () => { if (!RP) assert.fail('js/quiz/retest-prefer.js 尚未實作'); };

/* 測驗與結果 (qstore 正式格式欄位) */
const T0 = Date.UTC(2026, 11, 1);
const snap = (qid, type, senseId) => ({ questionId: qid, type, questionType: type, senseId, options: [] });
function fixture() {
  const S = g.senseId, T = g.type;
  const attempts = {
    A1: { attemptId: 'A1', status: 'submitted', questions: [snap(c1, T, S)], answers: [null] },
    A2: { attemptId: 'A2', status: 'submitted', questions: [snap('Q-OTHER', T, 'CEEC108-L1-0002-S001'), snap(c2, T, S)], answers: [null, null] },
    A3: { attemptId: 'A3', status: 'abandoned', questions: [snap(c1, T, S)], answers: [null] },
    A4: { attemptId: 'A4', status: 'submitted', questions: [snap(c2, T, S)], answers: [null], voided: [{ questionId: c2, type: T, senseId: S, position: 0, reason: 'revoked' }] },
    A5: { attemptId: 'A5', status: 'submitted', questions: [{ questionId: 'Q-MATCH', type: 'matching', questionType: 'matching', senseId: S, pairs: [] }], answers: [null] },
    A7: { attemptId: 'A7', status: 'submitted', questions: [snap(c1, T, S)], answers: [null] },
  };
  const r = (id, at, attemptId, qIndex, questionId, type, outcome) => ({ resultId: id, at: T0 + at, attemptId, qIndex, questionId, type, senseId: S, entryId: H.entryOf(S), outcome, correct: outcome === 'correct' });
  const results = [
    r('R1', 1, 'A1', 0, c1, T, 'wrong'),                 // 合法：答錯
    r('R2', 2, 'A2', 1, c2, T, 'unanswered'),            // 合法：正式交卷未作答
    r('R3', 3, 'A3', 0, c1, T, 'wrong'),                 // 放棄測驗 (例如備份匯入) → 不採用
    r('R4', 4, 'A4', 0, c2, T, 'wrong'),                 // 作廢題 → 不採用
    r('R5', 5, 'A5', 0, 'Q-MATCH', 'matching', 'wrong'), // 配對 → 不採用
    r('R6', 6, 'A6', 0, c1, T, 'wrong'),                 // 找不到正式交卷的測驗 (未交卷草稿) → 不採用
    r('R7', 7, 'A7', 0, c2, T, 'wrong'),                 // 題號與測驗快照不一致 → 不採用
    r('R8', 8, 'A1', 0, c1, T, 'correct'),               // 答對 (不是錯題)
  ];
  return { attempts, results };
}
const deepFreeze = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };

test('T-A18 偏好題號來源過濾：只採正式交卷、非作廢、非配對、與快照一致的答錯／未作答結果，由新到舊', () => {
  need();
  const { attempts, results } = fixture();
  const stats = NB.bySense(results);
  const pq = RP.preferQuestionMap([g.senseId], stats, id => attempts[id] || null);
  assert.deepEqual(pq.get(g.senseId), [c2, c1], '未作答 (R2) 比答錯 (R1) 新，排前面');
  // 只有不合法紀錄 → 不建立
  const only = NB.bySense(results.filter(x => ['R3', 'R4', 'R5', 'R6', 'R7'].includes(x.resultId)));
  assert.equal(RP.preferQuestionMap([g.senseId], only, id => attempts[id] || null).has(g.senseId), false);
});

test('T-A18 唯讀：輸入凍結也能執行；錯題本清單、字義統計前後相同；模組不讀寫儲存、FSRS 或紀錄', () => {
  need();
  const { attempts, results } = fixture();
  const before = NB.bySense(results);
  const book = JSON.stringify([NB.notebookItems(before, {}), [...NB.activeErrorSet(before, {})]], (k, v) => (v instanceof Set ? [...v] : v instanceof Map ? [...v] : v));
  deepFreeze(attempts); deepFreeze(results);
  const stats = NB.bySense(results);
  RP.preferQuestionMap([g.senseId], stats, id => attempts[id] || null);
  const after = JSON.stringify([NB.notebookItems(NB.bySense(results), {}), [...NB.activeErrorSet(NB.bySense(results), {})]], (k, v) => (v instanceof Set ? [...v] : v instanceof Map ? [...v] : v));
  assert.equal(after, book);
  const src = readFileSync(join(ROOT, 'js/quiz/retest-prefer.js'), 'utf8');
  // F54A-02：只允許匯入題型清單常數 (./types.js)；不匯入儲存、FSRS 或紀錄模組
  const imports = src.match(/^import .*$/gm) || [];
  assert.ok(imports.every(l => /from '\.\/types\.js';/.test(l)), '純函式模組，只匯入 ./types.js，不匯入儲存、FSRS 或紀錄模組：' + imports.join(' | '));
  assert.ok(!/indexedDB|localStorage|sessionStorage|caches\.|fetch\(/.test(src));
});

test('交接來源規則 (Decision Register §2.3)：只有既有重測／弱點來源建立偏好題號', () => {
  need();
  const cases = [
    [{ mode: 'retest' }, 'D54-3', '錯題本重測／單字本錯題加強'],
    [{ mode: 'retest', planId: 'P1', task: 'errors' }, 'D54-3', '學習計畫任務 errors'],
    [{ mode: 'retest', planId: 'P1', task: 'new' }, 'D54-1', '學習計畫任務 new (以 retest 模式交接)'],
    [{ mode: 'weakness', from: 'analytics' }, 'D54-3', '學習分析弱點推薦'],
    [{ mode: 'weakness' }, 'D54-3', '弱點測驗'],
    [{ mode: 'plan', planId: 'P1', task: 'quiz' }, 'D54-1', '學習計畫任務 quiz'],
    [{ mode: 'plan' }, 'D54-1', '單字本測驗／practiceIds'],
    [{ mode: 'plan', types: ['cloze-choice'] }, 'D54-1', '指定題型練習'],
    [null, 'D54-1', '沒有交接'],
  ];
  cases.forEach(([h, want, label]) => assert.equal(RP.handoffRule(h), want, label));
});

/* T-A08：buildQuiz preferQuestion */
const retestBuild = (seed, preferQuestion) => {
  const scope = H.scopeFrom(data, [g.senseId]);
  const cfg = { ...B.defaultConfig(), mode: 'retest', size: 10, typesAuto: false };
  const avail = B.availability(scope, { speech: true, levels: [g.level] });
  return B.buildQuiz({ data, cfg, scope, avail, seed, senseOrder: [g.senseId], preferType: new Map([[g.senseId, g.type]]), onlyOrdered: true, preferQuestion });
};
const pickedOf = out => (out.questions.find(q => q.senseId === g.senseId && q.type === g.type) || {}).questionId;
test('T-A08 (X13)：偏好題號合法 → 入選；最新一筆不合法、較舊一筆合法 → 用較舊一筆；都不合法 → 一般候選規則 (不固定首候選)', async () => {
  const seeds = H.SEEDS_A01.slice(0, 60);
  for (const s of seeds) assert.equal(pickedOf(retestBuild(s, new Map([[g.senseId, [c2]]]))), c2, s);
  for (const s of seeds) assert.equal(pickedOf(retestBuild(s, new Map([[g.senseId, [c1]]]))), c1, s);
  await qstore.setReview(c2, { reviewStatus: 'rejected' });
  try {
    for (const s of seeds) assert.equal(pickedOf(retestBuild(s, new Map([[g.senseId, [c2, c1]]]))), c1, s + ' 最新一筆被本機拒絕');
  } finally { await qstore.setReview(c2, null); }
  const fb = new Set(seeds.map(s => pickedOf(retestBuild(s, new Map([[g.senseId, ['Q-NOT-A-CANDIDATE', 'Q-' + g.senseId + '-MCD01']]])))));
  assert.deepEqual([...fb].sort(), [c1, c2].sort(), '沒有合法偏好題號時依種子獨立亂數輪替，不固定回首候選');
  const none = new Set(seeds.map(s => pickedOf(retestBuild(s, undefined))));
  assert.deepEqual([...none].sort(), [c1, c2].sort());
});

test('T-A08 畫面接線 (js/views/quiz.js)：重測／弱點來源建立 preferQuestion，學習計畫 plan／task new 不建立，startFrom 交給 buildQuiz', () => {
  const sf = QUIZ_SRC.slice(QUIZ_SRC.indexOf('async function startFrom'), QUIZ_SRC.indexOf('function begin('));
  assert.match(sf, /buildQuiz\(\{[^}]*preferQuestion: plan\.preferQuestion/);
  const rp = QUIZ_SRC.slice(QUIZ_SRC.indexOf('function retestPlan'), QUIZ_SRC.indexOf('function weaknessPlan'));
  assert.match(rp, /preferQuestionMap\(/);
  const wp = QUIZ_SRC.slice(QUIZ_SRC.indexOf('function weaknessPlan'), QUIZ_SRC.indexOf('async function startCurrent'));
  assert.match(wp, /preferQuestion: preferQuestionMap\(/);
  const planBranch = QUIZ_SRC.slice(QUIZ_SRC.indexOf("if (h && h.mode === 'plan'"), QUIZ_SRC.indexOf('/* Phase 5.3C (D-4)'));
  assert.ok(!/preferQuestion/.test(planBranch), 'mode plan 交接不建立偏好題號');
  const weakBranch = QUIZ_SRC.slice(QUIZ_SRC.indexOf("if (h && h.mode === 'weakness' && h.from === 'analytics'"), QUIZ_SRC.indexOf("if (h && Array.isArray(h.senseIds) && h.senseIds.length) {"));
  assert.match(weakBranch, /preferQuestion: preferQuestionMap\(/);
  const rest = QUIZ_SRC.slice(QUIZ_SRC.indexOf("if (h && Array.isArray(h.senseIds) && h.senseIds.length) {"), QUIZ_SRC.indexOf('if (q.run && draft'));
  assert.match(rest, /handoffRule\(h\) === 'D54-3'/);
  // retestPlan 以替身執行：preferQuestion 依選項建立
  const fn = new Function('personalSets', 'preferQuestionMap', 'qstore', `return (${rp.trim()});`);
  const { attempts, results } = fixture();
  const ps = { wrong: new Set([g.senseId]), stats: NB.bySense(results) };
  const retestPlan = fn(() => ps, RP ? RP.preferQuestionMap : () => new Map(), { getAttempt: id => attempts[id] || null });
  const on = retestPlan({}, [g.senseId]);
  assert.deepEqual(on.preferQuestion.get(g.senseId), [c2, c1]);
  assert.equal(on.preferType.get(g.senseId), g.type, '既有 preferType 不變 (最後一筆錯題的題型)');
  const off = retestPlan({}, [g.senseId], { preferQuestion: false });
  assert.equal(off.preferQuestion, undefined, '學習計畫任務 new 不建立偏好題號');
});
