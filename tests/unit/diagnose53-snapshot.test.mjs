/* 單元測試：Phase 5.3B 稽核修正 B-AUD-01 —— 結果列與測驗快照的身分核對
   ChatGPT 獨立稽核 (ae9aee6)：snapshotMatches 只核對 senseId，與快照 Question ID 不符的結果列被當成有效診斷證據。
   修正後：Question ID、題型、字義、配對組別都要與該題快照一致；作廢題、同一題目位置 (配對為同一組) 的重複結果列、
   缺欄的舊紀錄都不作診斷證據。這些紀錄依既有歷史保存政策留在歷史統計，不改學生紀錄、正式成績或 FSRS。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDiskFetch } from './helpers/disk-fetch.mjs';
import { adapt, SNAPSHOT_STATUS } from '../../js/analytics/adapter53.js';
import { diagnose, EVIDENCE_REASON_LABEL } from '../../js/analytics/diagnose53.js';
import { aggregate } from '../../js/analytics/stats53.js';

const NOW = Date.UTC(2026, 11, 16);
const SID = 'CEEC108-L1-0001-S001', EID = 'CEEC108-L1-0001';
const SENSES = ['CEEC108-L1-0001-S001', 'CEEC108-L1-0002-S001', 'CEEC108-L1-0003-S001', 'CEEC108-L1-0004-S001', 'CEEC108-L1-0005-S001'];
const catalog = SENSES.map(s => ({ senseId: s, entryId: s.slice(0, 15), active: true, ceecLevel: 1 }));
const QID = (sid, code) => `Q-${sid}-${code}`;
const ord = (sid, type, code) => ({ questionId: QID(sid, code), type, senseId: sid });
const match = (code = 'MAD01') => ({ type: 'matching', questionId: QID(SENSES[0], code), pairs: SENSES.slice(0, 4).map((s, k) => ({ senseId: s, questionId: QID(s, code + 'P' + k) })) });
const att = (id, questions, extra = {}) => ({ attemptId: id, status: 'submitted', submittedAt: NOW - 1000, config: { mode: 'custom' }, questions, answers: questions.map(() => ({ value: 0 })), ...extra });
const res = (id, attemptId, qIndex, fields) => ({ resultId: id, attemptId, qIndex, at: NOW - 1000, outcome: 'wrong', correct: false, ...fields });
const run = (results, attempts) => {
  const a = adapt({ results, attempts, catalog, asOf: NOW });
  const d = diagnose({ rows: a.rows, catalog, asOf: NOW });
  return { a, d, sense: sid => d.senses.find(x => x.senseId === sid) };
};
const statusOf = (a, rid) => a.rows.find(r => r.resultId === rid).snapshotStatus;

test('B-AUD-01 重現：三筆 Question ID 與快照不符的結果列不能算成 3 題有效證據 (稽核報告原案例)', () => {
  /* reproduce_snapshot_mismatch.mjs 的資料：2 份測驗各 1 題 (WCD01)，3 筆結果指向不存在的 WCD02～04 */
  const actual = QID(SID, 'WCD01');
  const attempts = [1, 2].map(i => ({ attemptId: 'att' + i, status: 'submitted', questions: [{ questionId: actual, type: 'word-choice', senseId: SID }] }));
  const results = [1, 2, 3].map(i => ({ resultId: 'res' + i, attemptId: 'att' + (i % 2 + 1), qIndex: 0, questionId: QID(SID, 'WCD0' + (i + 1)), type: 'word-choice', senseId: SID, at: NOW - i, outcome: 'wrong' }));
  const { a, d } = run(results, attempts);
  assert.ok(a.rows.every(r => r.diagnosticEligible === false && r.attemptKnown === false), '三筆都不是有效診斷證據');
  const obs = d.senses.find(x => x.senseId === SID).obs;
  assert.deepEqual([obs.n, obs.questions, obs.attempts, obs.enough, obs.state], [0, 0, 0, false, 'insufficient']);
  /* att2 第 0 題有兩筆結果 (res1、res3)＝同位置衝突；res2 在 att1＝Question ID 不符 */
  assert.equal(statusOf(a, 'res2'), 'mismatch-question');
  assert.equal(statusOf(a, 'res1'), 'slot-conflict');
  assert.equal(statusOf(a, 'res3'), 'slot-conflict');
  assert.equal(a.quality.mismatchQuestion, 1);
  assert.equal(a.quality.slotConflict, 2);
  assert.equal(a.rows.length, 3, '歷史紀錄保留 (依既有歷史保存政策)');
  assert.equal(d.eligibility.reasons['snapshot-mismatch'] + d.eligibility.reasons['slot-conflict'], 3);
});

test('Question ID 不符 (每份測驗一筆，沒有位置衝突)：3 份測驗仍為 0 題證據', () => {
  const attempts = [1, 2, 3].map(i => att('QM' + i, [ord(SID, 'word-choice', 'WCD01')]));
  const results = [1, 2, 3].map(i => res('QM' + i + '-0', 'QM' + i, 0, { senseId: SID, type: 'word-choice', questionId: QID(SID, 'WCD0' + (i + 1)) }));
  const { a, sense } = run(results, attempts);
  assert.ok(a.rows.every(r => r.snapshotStatus === 'mismatch-question' && !r.diagnosticEligible));
  assert.equal(a.quality.snapshotMismatch, 3);
  assert.equal(sense(SID).obs.questions, 0);
});

test('題型不符、字義不符：不作診斷證據，分開計數', () => {
  const attempts = [att('TM1', [ord(SID, 'word-choice', 'WCD01')]), att('SM1', [ord(SENSES[1], 'word-choice', 'WCD01')])];
  const results = [
    res('TM1-0', 'TM1', 0, { senseId: SID, type: 'spelling', questionId: QID(SID, 'WCD01') }),
    res('SM1-0', 'SM1', 0, { senseId: SID, type: 'word-choice', questionId: QID(SENSES[1], 'WCD01') }),
  ];
  const { a } = run(results, attempts);
  assert.equal(statusOf(a, 'TM1-0'), 'mismatch-type');
  assert.equal(statusOf(a, 'SM1-0'), 'mismatch-sense');
  assert.deepEqual([a.quality.mismatchType, a.quality.mismatchSense, a.quality.snapshotMismatch], [1, 1, 2]);
  assert.ok(a.rows.every(r => !r.diagnosticEligible && !r.attemptKnown));
});

test('配對題：組別、組別字義、組別 Question ID 都要一致；不同組各自有效', () => {
  const m = match();
  const attempts = [att('MA1', [m])];
  const ok = m.pairs.map((p, k) => res(`MA1-0-${k}`, 'MA1', 0, { pair: k, senseId: p.senseId, type: 'matching', questionId: p.questionId }));
  const good = run(ok, attempts);
  assert.ok(good.a.rows.every(r => r.snapshotStatus === 'ok' && r.diagnosticEligible), '合法配對題 4 組都有效');
  assert.equal(good.a.rows.reduce((s, r) => s + r.points, 0), 0, '答錯 0 分');
  const bad = [
    res('MBX-0-0', 'MBX', 0, { pair: 2, senseId: m.pairs[1].senseId, type: 'matching', questionId: m.pairs[1].questionId }),   // 組別與字義不符
    res('MBX-0-1', 'MBX', 0, { pair: 7, senseId: m.pairs[0].senseId, type: 'matching', questionId: m.pairs[0].questionId }),   // 組別不存在
    res('MBX-0-2', 'MBX', 0, { pair: null, senseId: m.pairs[0].senseId, type: 'matching', questionId: m.pairs[0].questionId }), // 沒有組別
    res('MBX-0-3', 'MBX', 0, { pair: 3, senseId: m.pairs[3].senseId, type: 'matching', questionId: QID(SENSES[3], 'XXX') }),   // 組別 Question ID 不符
  ];
  const { a } = run(bad, [att('MBX', [m])]);
  assert.deepEqual(bad.map(r => statusOf(a, r.resultId)), ['mismatch-pair', 'mismatch-pair', 'mismatch-pair', 'mismatch-question']);
  assert.ok(a.rows.every(r => !r.diagnosticEligible));
  /* 一般題快照、結果卻標成配對題 */
  const x = run([res('MCX-0-0', 'MCX', 0, { pair: 0, senseId: SID, type: 'matching', questionId: QID(SID, 'WCD01') })], [att('MCX', [ord(SID, 'word-choice', 'WCD01')])]);
  assert.equal(statusOf(x.a, 'MCX-0-0'), 'mismatch-type');
});

test('作廢題：結果列的 Question ID 在 attempt.voided → 不作診斷證據 (歷史保留)', () => {
  const q0 = ord(SID, 'word-choice', 'WCD01');
  const voidedQ = ord(SENSES[1], 'word-choice', 'WCD01');
  const attempts = [att('VD1', [q0, voidedQ], { voided: [{ questionId: voidedQ.questionId, position: 1, reason: 'revoked', voidedAt: NOW - 2000 }] })];
  const results = [res('VD1-0', 'VD1', 0, { senseId: SID, type: 'word-choice', questionId: q0.questionId }), res('VD1-1', 'VD1', 1, { senseId: SENSES[1], type: 'word-choice', questionId: voidedQ.questionId })];
  const { a, d } = run(results, attempts);
  assert.equal(statusOf(a, 'VD1-0'), 'ok');
  assert.equal(statusOf(a, 'VD1-1'), 'voided');
  const v = a.rows.find(r => r.resultId === 'VD1-1');
  assert.deepEqual([v.voided, v.diagnosticEligible], [true, false]);
  assert.equal(a.quality.voidedResult, 1);
  assert.equal(d.eligibility.reasons.voided, 1);
  const agg = aggregate({ catalog, rows: a.rows, asOf: NOW, days: 'all' });
  assert.equal(agg.history.n, 2, '歷史統計依既有規則保留');
});

test('同一題目位置的衝突紀錄：一般題同位置兩筆、配對題同組兩筆都不作證據；正常位置不受影響', () => {
  const m = match();
  const attempts = [att('SC1', [ord(SID, 'word-choice', 'WCD01'), m, ord(SENSES[4], 'spelling', 'SPD01')])];
  const results = [
    res('SC1-0', 'SC1', 0, { senseId: SID, type: 'word-choice', questionId: QID(SID, 'WCD01'), outcome: 'correct', correct: true }),
    res('SC1-0b', 'SC1', 0, { senseId: SID, type: 'word-choice', questionId: QID(SID, 'WCD01'), outcome: 'wrong' }),
    ...m.pairs.map((p, k) => res(`SC1-1-${k}`, 'SC1', 1, { pair: k, senseId: p.senseId, type: 'matching', questionId: p.questionId })),
    res('SC1-1-0b', 'SC1', 1, { pair: 0, senseId: m.pairs[0].senseId, type: 'matching', questionId: m.pairs[0].questionId }),
    res('SC1-2', 'SC1', 2, { senseId: SENSES[4], type: 'spelling', questionId: QID(SENSES[4], 'SPD01') }),
  ];
  const { a } = run(results, attempts);
  assert.deepEqual(['SC1-0', 'SC1-0b', 'SC1-1-0', 'SC1-1-0b'].map(id => statusOf(a, id)), Array(4).fill('slot-conflict'));
  assert.deepEqual(['SC1-1-1', 'SC1-1-2', 'SC1-1-3', 'SC1-2'].map(id => statusOf(a, id)), Array(4).fill('ok'));
  assert.equal(a.quality.slotConflict, 4);
});

test('合法一般題：3 題 2 次測驗仍為足夠證據 (修正不影響正常紀錄)', () => {
  const attempts = [att('OK1', [ord(SID, 'word-choice', 'WCD01'), ord(SID, 'spelling', 'SPD01')]), att('OK2', [ord(SID, 'meaning-choice', 'MCD01')])];
  const results = [
    res('OK1-0', 'OK1', 0, { senseId: SID, type: 'word-choice', questionId: QID(SID, 'WCD01'), outcome: 'correct', correct: true }),
    res('OK1-1', 'OK1', 1, { senseId: SID, type: 'spelling', questionId: QID(SID, 'SPD01'), outcome: 'correct', correct: true }),
    res('OK2-0', 'OK2', 0, { senseId: SID, type: 'meaning-choice', questionId: QID(SID, 'MCD01'), outcome: 'correct', correct: true, at: NOW - 500 }),
  ];
  const { a, sense } = run(results, attempts);
  assert.ok(a.rows.every(r => r.snapshotStatus === 'ok' && r.diagnosticEligible && r.attemptKnown));
  const o = sense(SID).obs;
  assert.deepEqual([o.questions, o.attempts, o.enough, o.state], [3, 2, true, 'stable']);
  assert.equal(a.quality.snapshotMismatch + a.quality.slotConflict + a.quality.voidedResult, 0);
});

test('舊紀錄相容：缺題號、缺快照 Question ID／題型、缺結果 Question ID、沒有測驗紀錄 → 保守降級為只計歷史', () => {
  const attempts = [att('LG1', [{ type: 'word-choice', senseId: SID }, { questionId: QID(SID, 'SPD01'), senseId: SID }]), att('LG2', [ord(SID, 'meaning-choice', 'MCD01')])];
  const results = [
    res('LG1-0', 'LG1', 0, { senseId: SID, type: 'word-choice', questionId: QID(SID, 'WCD01') }),   // 快照沒有 Question ID：無法核驗
    res('LG1-1', 'LG1', 1, { senseId: SID, type: 'spelling', questionId: QID(SID, 'SPD01') }),       // 快照沒有題型：無法核驗
    res('LG2-x', 'LG2', null, { senseId: SID, type: 'meaning-choice', questionId: QID(SID, 'MCD01') }), // 沒有題號
    res('LG2-0', 'LG2', 0, { senseId: SID, type: 'meaning-choice' }),                                  // 結果沒有 Question ID
    res('OLD-0', 'OLD', 0, { senseId: SID, type: 'word-choice', questionId: QID(SID, 'WCD09') }),    // 沒有測驗紀錄
  ];
  const { a, d, sense } = run(results, attempts);
  assert.equal(statusOf(a, 'LG2-0'), 'no-question-id');
  assert.equal(statusOf(a, 'LG1-0'), 'mismatch-question');
  assert.equal(statusOf(a, 'LG1-1'), 'mismatch-type');
  assert.equal(statusOf(a, 'LG2-x'), 'no-snapshot');
  assert.equal(statusOf(a, 'OLD-0'), 'no-attempt');
  assert.ok(a.rows.every(r => !r.diagnosticEligible));
  assert.equal(sense(SID).obs.n, 0);
  assert.equal(a.rows.length, 5, '全部留在歷史');
  assert.equal(aggregate({ catalog, rows: a.rows, asOf: NOW, days: 'all' }).history.n, 5);
  assert.equal(d.eligibility.reasons['no-question-id'], 1);
  for (const k of ['snapshot-mismatch', 'slot-conflict', 'voided']) assert.ok(EVIDENCE_REASON_LABEL[k], `原因說明 ${k}`);
  assert.deepEqual(Object.keys(SNAPSHOT_STATUS).sort(), ['mismatch-pair', 'mismatch-question', 'mismatch-sense', 'mismatch-type', 'no-attempt', 'no-question-id', 'no-snapshot', 'ok', 'slot-conflict', 'voided'].sort());
});

test('不改輸入：修正後的核對不修改結果列及測驗紀錄', () => {
  const attempts = [att('RO1', [ord(SID, 'word-choice', 'WCD01')])];
  const results = [res('RO1-0', 'RO1', 0, { senseId: SID, type: 'word-choice', questionId: QID(SID, 'WCD02') })];
  const before = JSON.stringify([results, attempts]);
  run(results, attempts);
  assert.equal(JSON.stringify([results, attempts]), before);
});

/* ---------- R1 複審 (7fba2e1) 邊界：B-AUD-01a 一般題異常 pair、B-AUD-01b 配對母題作廢 ---------- */
const R1Q = { type: 'word-choice', senseId: SID, questionId: QID(SID, 'WCD01') };
const r1row = (extra = {}) => ({ resultId: 'res1', attemptId: 'att1', qIndex: 0, type: R1Q.type, senseId: SID, questionId: R1Q.questionId, at: NOW - 1, outcome: 'wrong', ...extra });

test('B-AUD-01a：同一一般題位置兩筆 (一筆 pair＝null、一筆異常 pair＝0)：同位置衝突，兩筆都不作證據；歷史與得分不變', () => {
  const { a, sense } = run([r1row(), r1row({ resultId: 'res2', pair: 0, outcome: 'correct' })], [{ attemptId: 'att1', status: 'submitted', questions: [R1Q] }]);
  assert.deepEqual(a.rows.map(r => [r.resultId, r.snapshotStatus, r.diagnosticEligible]), [['res1', 'slot-conflict', false], ['res2', 'slot-conflict', false]]);
  assert.deepEqual(a.rows.map(r => r.points), [0, 1], '正式計分用的每列得分不受影響');
  assert.equal(a.rows.length, 2);
  assert.equal(sense(SID).obs.n, 0);
});

test('B-AUD-01a：一般題單筆帶異常 pair：組別不符 (明確原因)，不作證據；正常一般題仍有效', () => {
  const bad = run([r1row({ pair: 1 })], [{ attemptId: 'att1', status: 'submitted', questions: [R1Q] }]);
  assert.equal(bad.a.rows[0].snapshotStatus, 'mismatch-pair');
  assert.equal(bad.a.rows[0].diagnosticEligible, false);
  assert.equal(bad.a.quality.mismatchPair, 1);
  assert.equal(bad.d.eligibility.reasons['snapshot-mismatch'], 1);
  const good = run([r1row()], [{ attemptId: 'att1', status: 'submitted', questions: [R1Q] }]);
  assert.deepEqual([good.a.rows[0].snapshotStatus, good.a.rows[0].diagnosticEligible], ['ok', true]);
});

test('B-AUD-01b：舊版配對題 (組沒有 questionId，結果為 matching:<senseId>)，母題 Question ID 在 attempt.voided → 作廢，不能繞過', () => {
  const mq = { type: 'matching', senseId: SID, questionId: R1Q.questionId, pairs: [{ senseId: SID }] };
  const { a } = run([r1row({ type: 'matching', pair: 0, questionId: `matching:${SID}` })], [{ attemptId: 'att1', status: 'submitted', questions: [mq], voided: [{ questionId: R1Q.questionId }] }]);
  assert.deepEqual([a.rows[0].snapshotStatus, a.rows[0].voided, a.rows[0].diagnosticEligible], ['voided', true, false]);
  assert.equal(a.rows.length, 1, '歷史保留');
});

test('B-AUD-01b：母題作廢只排除該位置；同一測驗其他題目、其他配對題不受影響', () => {
  const legacyM = { type: 'matching', questionId: QID(SENSES[0], 'MAD07'), pairs: SENSES.slice(0, 4).map(s => ({ senseId: s })) };
  const okM = { type: 'matching', questionId: QID(SENSES[1], 'MAD08'), pairs: SENSES.slice(0, 4).map(s => ({ senseId: s, questionId: QID(SENSES[1], 'MAD08') })) };
  const ordQ = ord(SENSES[4], 'spelling', 'SPD01');
  const attempts = [att('VMX', [legacyM, okM, ordQ], { voided: [{ questionId: legacyM.questionId, reason: 'revoked' }] })];
  const results = [
    ...legacyM.pairs.map((p, k) => res(`VMX-0-${k}`, 'VMX', 0, { pair: k, senseId: p.senseId, type: 'matching', questionId: `matching:${p.senseId}` })),
    ...okM.pairs.map((p, k) => res(`VMX-1-${k}`, 'VMX', 1, { pair: k, senseId: p.senseId, type: 'matching', questionId: p.questionId })),
    res('VMX-2', 'VMX', 2, { senseId: SENSES[4], type: 'spelling', questionId: ordQ.questionId }),
  ];
  const { a } = run(results, attempts);
  assert.deepEqual([0, 1, 2, 3].map(k => statusOf(a, `VMX-0-${k}`)), Array(4).fill('voided'));
  assert.deepEqual([0, 1, 2, 3].map(k => statusOf(a, `VMX-1-${k}`)), Array(4).fill('ok'), '合法四組配對題');
  assert.equal(statusOf(a, 'VMX-2'), 'ok');
  assert.equal(a.quality.voidedResult, 4);
});

test('配對題的位置仍以組別區分：合法四組各自有效；舊快照四組 (matching:<senseId>) 也有效', () => {
  const legacyM = { type: 'matching', questionId: QID(SENSES[0], 'MAD09'), pairs: SENSES.slice(0, 4).map(s => ({ senseId: s })) };
  const { a, d } = run(legacyM.pairs.map((p, k) => res(`LM9-0-${k}`, 'LM9', 0, { pair: k, senseId: p.senseId, type: 'matching', questionId: `matching:${p.senseId}` })), [att('LM9', [legacyM])]);
  assert.ok(a.rows.every(r => r.snapshotStatus === 'ok' && r.diagnosticEligible));
  assert.equal(d.eligibility.evidence, 4, '4 組 (各自字義) 都是有效證據');
});

/* ---------- 正式題庫：實際組卷、計分、結果清理 ---------- */
installDiskFetch();
const Dm = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const S = await import('../../js/quiz/scoring.js');
const Q = await import('../../js/quiz/qstore.js');
const { QUIZ_TYPES } = await import('../../js/quiz/types.js');
const AD = await import('../../js/analytics/adapter53.js');
await Dm.loadData();
const data = Dm.getData();
const TYPES = QUIZ_TYPES.map(t => t.key);
await bank.loadBase();
await bank.loadTypes(TYPES, [1, 2, 3, 4, 5, 6]);
const scopeAll = data.entries.flatMap(e => e.senses.map(s => ({ s, e })));
const avail = B.availability(scopeAll, { speech: true, levels: [1, 2, 3, 4, 5, 6] });
const realCatalog = AD.buildCatalog(data);
function real(seed, at) {
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: TYPES, typesAuto: false, size: 'custom', customSize: 60 });
  const questions = B.buildQuiz({ data, cfg, scope: scopeAll, avail, seed }).questions;
  const answers = questions.map((q, i) => ({ value: i % 3 === 0 ? null : q.type === 'matching' ? q.pairs.map((_, k) => k) : q.correctIndex ?? q.correctAnswer, elapsedMs: 1000 }));
  const { graded, score } = S.scoreAttempt(questions, answers, {});
  const attempt = Q.cleanAttempt({ attemptId: 'QR' + seed.toUpperCase() + 'X', v: 1, status: 'submitted', submittedAt: at, style: 'practice', config: { mode: 'custom', types: [] }, questions, answers, score });
  return { attempt, results: S.resultsOf(attempt, graded).map(Q.cleanResult) };
}

test('正式題庫：實際組卷的 13 題型 (含配對、聽力) 結果列全部通過身分核對；結果列得分＝正式成績', () => {
  const x = real('snapok', NOW - 5000);
  assert.equal(new Set(x.attempt.questions.map(q => q.type)).size, TYPES.length);
  const a = adapt({ results: x.results, attempts: [x.attempt], catalog: realCatalog, entries: data.entries.map(e => e.entryId), asOf: NOW });
  assert.ok(a.rows.every(r => r.snapshotStatus === 'ok' && r.attemptKnown), JSON.stringify(a.rows.filter(r => r.snapshotStatus !== 'ok').slice(0, 3).map(r => [r.type, r.snapshotStatus])));
  assert.equal(a.quality.snapshotMismatch + a.quality.slotConflict + a.quality.voidedResult, 0);
  const pts = Math.round(a.rows.reduce((s, r) => s + r.points, 0) * 100) / 100;
  assert.equal(pts, x.attempt.score.points, '正式成績對帳 (配對每組 0.25)');
});

test('正式題庫 (R1)：一般題結果列加上異常 pair、配對母題作廢 (舊快照 matching:<senseId>)：不作證據；正式成績對帳不變', () => {
  const x = real('snapr1', NOW - 5000);
  const ordIdx = x.results.findIndex(r => r.type !== 'matching');
  const rows = x.results.map((r, i) => (i === ordIdx ? { ...r, pair: 0 } : { ...r }));
  const mIdx = x.attempt.questions.findIndex(q => q.type === 'matching');
  const mq = x.attempt.questions[mIdx];
  /* 舊版快照：組沒有 questionId、結果為 matching:<senseId>；母題列入作廢 */
  const legacyQ = { ...mq, pairs: mq.pairs.map(p => { const { questionId, ...rest } = p; return rest; }) };
  const attempt = { ...x.attempt, questions: x.attempt.questions.map((q, i) => (i === mIdx ? legacyQ : q)), voided: [{ questionId: mq.questionId, reason: 'revoked' }] };
  rows.forEach(r => { if (r.qIndex === mIdx) r.questionId = `matching:${r.senseId}`; });
  const a = adapt({ results: rows, attempts: [attempt], catalog: realCatalog, entries: data.entries.map(e => e.entryId), asOf: NOW });
  const st = id => a.rows.find(r => r.resultId === id).snapshotStatus;
  assert.equal(st(rows[ordIdx].resultId), 'mismatch-pair');
  rows.filter(r => r.qIndex === mIdx).forEach(r => assert.equal(st(r.resultId), 'voided'));
  assert.equal(a.rows.filter(r => r.snapshotStatus === 'ok').length, rows.length - 1 - mq.pairs.length, '其他題目不受影響');
  const pts = Math.round(a.rows.reduce((s, r) => s + r.points, 0) * 100) / 100;
  assert.equal(pts, x.attempt.score.points);
});

test('正式題庫：竄改的結果列 (Question ID、題型、字義、配對組別) 不作證據；正式成績對帳不變', () => {
  const x = real('snaptamper', NOW - 5000);
  assert.ok(x.results.filter(r => r.type === 'matching').length >= 1 && x.results.filter(r => r.type !== 'matching').length >= 4);
  const rows = x.results.map(r => ({ ...r }));
  const ordinary = rows.filter(r => r.type !== 'matching');
  const pairs = rows.filter(r => r.type === 'matching');
  ordinary[0].questionId = ordinary[0].questionId + 'X';
  ordinary[1].type = ordinary[1].type === 'spelling' ? 'word-choice' : 'spelling';
  ordinary[2].senseId = ordinary[3].senseId !== ordinary[2].senseId ? ordinary[3].senseId : SENSES[1];
  pairs[0].pair = 9;
  const tampered = new Set([ordinary[0], ordinary[1], ordinary[2], pairs[0]].map(r => r.resultId));
  const a = adapt({ results: rows, attempts: [x.attempt], catalog: realCatalog, entries: data.entries.map(e => e.entryId), asOf: NOW });
  a.rows.forEach(r => assert.equal(r.snapshotStatus === 'ok', !tampered.has(r.resultId), `${r.resultId} ${r.snapshotStatus}`));
  assert.equal(a.quality.snapshotMismatch, 4);
  const pts = Math.round(a.rows.reduce((s, r) => s + r.points, 0) * 100) / 100;
  assert.equal(pts, x.attempt.score.points, '得分只用於對帳，竄改列的得分計算不變');
});
