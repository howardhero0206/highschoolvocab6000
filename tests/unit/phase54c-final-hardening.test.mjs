/* 單元測試：Phase 5.4C Final Hardening (ChatGPT fe0299c 獨立複驗 F54C-04／F54C-06；Howard 2026-12-17 授權)
   F54C-04 交接確認的綁定與一次性 (Student Integration Design v1.0.1 §3.1 H3、Decision Register D54-8 H2-N5／N6／N7／N9～N11)：
   - 確認綁定 source／target、generation (較新的確認或清除後舊確認作廢)、範圍／題型／題數、題型政策及資料狀態；任何不同都不開始。
   - 離開交接目標頁 (返回、切到其他頁面) → 未使用的確認全部作廢；只有前往交接目標本身不作廢。
   - 交接分類：只有完全沒有 types (也沒有確認編號) 才是自動學習計畫；明確空題型、null、非陣列、只有確認編號都是無效的指定題型交接
     (不得改走學習計畫或混合)；未知或交接不支援的題型另列 (沿用 F-AUD-03 的拒絕)。
   F54C-06 結果頁「實際有效作答」字義數 (UI54-03)：依正式計分 (scoring.isAnswered／resultsOf) 的逐 pair 有效作答計數；
   配對題只計有作答的 pair，全 null／空陣列計 0；拼寫只有空白計 0；正式計分不變。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDiskFetch } from './helpers/disk-fetch.mjs';

installDiskFetch();
const I = await import('../../js/quiz/handoff-intent.js');
const SM = await import('../../js/quiz/smart54.js');
const SC = await import('../../js/quiz/scoring.js');
const T0 = Date.UTC(2026, 11, 17, 9, 0);
const base = { senseIds: ['s1', 's2', 's3'], types: ['word-choice', 'spelling'], size: 3, policy: 'P1', source: 'analytics', target: 'quiz-custom', data: 'D1' };
const issue = (o = {}) => I.issueIntent({ ...base, now: T0, ...o });
const consume = (id, o = {}) => I.consumeIntent(id, { ...base, now: T0 + 1000, ...o });

/* ------------------------------ F54C-04：確認綁定 ------------------------------ */
test('F54C-04：同一 source／target／資料狀態 → 可消費一次', () => {
  I.clearIntents();
  const id = issue();
  const r = consume(id);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.intent.source, 'analytics');
  assert.equal(r.intent.target, 'quiz-custom');
  assert.equal(consume(id).ok, false, '一次性');
});

test('F54C-04：來源 (source) 不同 → 不開始 (簽發時記錄的來源必須核對)', () => {
  I.clearIntents();
  const id = issue();
  const r = consume(id, { source: 'gsat' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'mismatch-source');
  const id2 = issue();
  assert.equal(consume(id2, { source: undefined }).ok, false, '交接沒有帶來源也不開始');
});

test('F54C-04：交接目標 (target) 不同或缺少 → 不開始', () => {
  I.clearIntents();
  assert.equal(consume(issue(), { target: 'quiz-plan' }).reason, 'mismatch-target');
  assert.equal(consume(issue(), { target: undefined }).ok, false);
  assert.equal(I.issueIntent({ ...base, target: '', now: T0 }), null, '沒有交接目標不簽發');
});

test('F54C-04：資料狀態 (題庫索引、本機審查決定、教師題庫) 不同 → 不開始', () => {
  I.clearIntents();
  const r = consume(issue(), { data: 'D2' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'mismatch-data');
});

test('F54C-04：generation：較新的確認簽發後，較早的確認 (舊 callback、重複確認) 作廢；清除後全部作廢', () => {
  I.clearIntents();
  const g0 = I.generation();
  const a = issue();
  const b = issue();
  assert.ok(I.generation() > g0);
  assert.equal(consume(a).ok, false, '舊確認不能用');
  assert.equal(consume(b).ok, true, '最新的確認可以用');
  const c = issue();
  I.clearIntents();
  assert.equal(consume(c).ok, false, '清除後不能用');
  assert.equal(I.pendingCount(), 0);
});

test('F54C-04：離開交接目標頁 (返回、切換頁面) → 未使用的確認作廢；前往交接目標本身不作廢', () => {
  I.clearIntents();
  const a = issue();
  I.routeChanged(I.QUEUED_HASH);
  assert.equal(consume(a).ok, true, '前往交接目標 (#/quiz?start=queued) 不作廢');
  for (const h of ['#/', '#/analytics', '#/quiz', '#/quiz?tab=history', '#/gsat', '']) {
    const id = issue();
    I.routeChanged(h);
    assert.equal(consume(id).ok, false, h);
  }
});

test('F54C-04：60 秒邊界 ±1 ms (自確認建立起算；59,999 可用、60,000 起失效、時間倒退 1 ms 失效)', () => {
  I.clearIntents();
  assert.equal(consume(issue(), { now: T0 + 59999 }).ok, true);
  assert.equal(consume(issue(), { now: T0 + 60000 }).reason, 'expired');
  assert.equal(consume(issue(), { now: T0 + 60001 }).reason, 'expired');
  assert.equal(consume(issue(), { now: T0 - 1 }).reason, 'expired');
});

test('F54C-04：交接分類：沒有 types 欄位＝自動學習計畫；明確空題型、null、非陣列、只有確認編號 → 無效 (不改走學習計畫)', () => {
  const known = t => ['word-choice', 'spelling', 'cloze-choice', 'gsat-mock'].includes(t);
  const K = h => I.handoffKind(h, known, ['gsat-mock']);
  const h0 = { mode: 'plan', senseIds: ['s1'], size: 1 };
  assert.deepEqual(K(h0), { kind: 'plan' });
  assert.deepEqual(K({ ...h0, types: ['spelling', 'word-choice', 'spelling'] }), { kind: 'typed', types: ['spelling', 'word-choice'] });
  for (const [why, h] of [['types-empty', { ...h0, types: [] }], ['types-not-array', { ...h0, types: null }], ['types-not-array', { ...h0, types: 'spelling' }],
    ['types-not-array', { ...h0, types: { 0: 'spelling' } }], ['intent-without-types', { ...h0, intent: 'h2-0123' }], ['types-empty', { ...h0, types: [], intent: 'h2-0123' }]]) {
    const r = K(h);
    assert.equal(r.kind, 'invalid', JSON.stringify(h));
    assert.equal(r.reason, why, JSON.stringify(h));
  }
  const u = K({ ...h0, types: ['spelling', 'gsat-mock', 'nope', 7] });
  assert.equal(u.kind, 'unsupported');
  assert.deepEqual(u.bad, ['gsat-mock', 'nope', '7']);
});

/* ------------------------------ F54C-06：結果頁有效作答字義數 ------------------------------ */
const P = ['m1', 'm2', 'm3', 'm4'];
const matching = { type: 'matching', questionId: 'M-1', pairs: P.map((senseId, i) => ({ senseId, entryId: 'E' + i, meaning: 'g' + i, pos: 'n.' })) };
const spelling = { type: 'spelling', questionId: 'S-1', senseId: 'x1', correctAnswer: 'apple', acceptedAnswers: ['apple'] };
const choice = { type: 'word-choice', questionId: 'W-1', senseId: 'x2', options: [{ text: 'a' }, { text: 'b' }], correctIndex: 0 };
const memo = { questions: 3, senses: 6, bySense: new Map([...P, 'x1', 'x2'].map(s => [s, { b: 'explore', l: 1 }])), version: 'x' };
const summary = answers => SM.resultSummary(memo, { questions: [matching, spelling, choice], answers: answers.map(v => ({ value: v, elapsedMs: 1 })) }, null).answered.senses;
const formal = answers => {
  const att = { attemptId: 'A', submittedAt: T0, style: 'practice', config: { mode: 'custom' }, questions: [matching, spelling, choice], answers: answers.map(v => ({ value: v, elapsedMs: 1 })) };
  const g = SC.scoreAttempt(att.questions, att.answers, {}).graded;
  return new Set(SC.resultsOf(att, g).filter(r => r.outcome !== 'unanswered').map(r => r.senseId)).size;
};

test('F54C-06：配對題部分作答 [0,null,null,null] 只計 1 個字義 (與正式計分逐 pair 結果相同)', () => {
  assert.equal(summary([[0, null, null, null], null, null]), 1);
  assert.equal(formal([[0, null, null, null], null, null]), 1);
});

test('F54C-06：配對題全 null、空陣列計 0；全部作答計 4', () => {
  assert.equal(summary([[null, null, null, null], null, null]), 0);
  assert.equal(summary([[], null, null]), 0);
  assert.equal(summary([[1, 0, 3, 2], null, null]), 4);
  assert.equal(formal([[1, 0, 3, 2], null, null]), 4);
});

test('F54C-06：拼寫只有空白不算作答 (正式計分 isAnswered)；選擇題 0 是有效作答；與正式計分一致', () => {
  for (const ans of [[null, '   ', null], [null, 'apple', 0], [[0, null, 2, null], ' x ', 1], [null, '', null]]) {
    assert.equal(summary(ans), formal(ans), JSON.stringify(ans));
  }
  assert.equal(summary([null, '   ', null]), 0);
  assert.equal(summary([null, 'apple', 0]), 2);
});

test('F54C-06：同一字義出現在兩題只算一次；不在本次組卷摘要中的字義不計', () => {
  const dup = { ...choice, questionId: 'W-2', senseId: 'm1' };
  const out = { ...choice, questionId: 'W-3', senseId: 'zz' };
  const s = SM.resultSummary(memo, { questions: [matching, dup, out], answers: [{ value: [0, null, null, null] }, { value: 1 }, { value: 0 }] }, null);
  assert.equal(s.answered.senses, 1);
});
