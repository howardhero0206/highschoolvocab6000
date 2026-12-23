/* 單元測試：Phase 5.3A 唯讀 adapter 及統計層 (js/analytics/adapter53.js、stats53.js)
   以小型 fixture 逐項驗證 Design v2.0 adapter 契約、資料品質、分母及期間語意；
   另以靜態檢查鎖定「只讀」：新模組不得引用任何寫入函式或儲存 API。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';
import * as AD from '../../js/analytics/adapter53.js';
import * as ST from '../../js/analytics/stats53.js';
import { dayStartOfIndex, dayIndex, DAY } from '../../js/srs/time.js';

const NOW = Date.UTC(2026, 11, 16, 4, 0, 0);          // 2026-12-16 12:00 臺灣時間
const S1 = 'CEEC108-L1-0001-S001', S2 = 'CEEC108-L1-0001-S002', S3 = 'CEEC108-L3-0010-S001', S4 = 'CEEC108-L6-0005-S001';
const RETIRED = 'CEEC108-L2-0007-S009';                // 不在目前字庫 (停用或未知)
const catalog = [
  { senseId: S1, entryId: 'CEEC108-L1-0001', word: 'apple', meaning: '蘋果', ceecLevel: 1, active: true, level: 2, reviewed: false, recall: null, due: false },
  { senseId: S2, entryId: 'CEEC108-L1-0001', word: 'apple', meaning: '蘋果樹', ceecLevel: 1, active: true, level: 0, reviewed: false, recall: null, due: false },
  { senseId: S3, entryId: 'CEEC108-L3-0010', word: 'cast', meaning: '投擲', ceecLevel: 3, active: true, level: null, reviewed: true, recall: 0.8, due: true },
  { senseId: S4, entryId: 'CEEC108-L6-0005', word: 'zeal', meaning: '熱忱', ceecLevel: 6, active: true, level: 4, reviewed: false, recall: null, due: false },
];
const qa = (sid, code) => `Q-${sid}-${code}`;
function attempt(id, at, questions, status = 'submitted', extra = {}) {
  return { attemptId: id, status, submittedAt: at, questions, answers: questions.map(() => ({ value: null })), config: { mode: 'custom' }, score: { total: questions.length, points: 0 }, ...extra };
}
function row(attemptId, qIndex, sid, type, outcome, at, extra = {}) {
  return { resultId: `${attemptId}-${qIndex}${extra.pair != null ? '-' + extra.pair : ''}`, attemptId, qIndex, senseId: sid, entryId: sid.replace(/-S\d{3}$/, ''), type, outcome, correct: outcome === 'correct', at, mode: 'practice', quizMode: 'custom', source: extra.source || null, questionId: extra.questionId !== undefined ? extra.questionId : null, pair: extra.pair ?? null };
}
const contractFields = ['resultId', 'senseId', 'entryId', 'attemptId', 'questionId', 'type', 'pair', 'at', 'outcome', 'source', 'level', 'trusted', 'submitted', 'officialMapping', 'diagnosticEligible', 'voided', 'abandoned', 'audioFailed', 'equivalenceKey'];

function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; }

/* ---------------- 一組涵蓋各種情況的 fixture ---------------- */
function fixture() {
  const t1 = NOW - 2 * DAY, t2 = NOW - DAY;
  const A1q = [
    { type: 'cloze-choice', senseId: S1, questionId: qa(S1, 'CC01'), origin: 'authored', source: 'curated' },
    { type: 'meaning-choice', senseId: S3, questionId: qa(S3, 'MCD01'), origin: 'derived', source: 'lexicon-auto', ruleId: 'R-meaning-choice' },
    { type: 'matching', questionType: 'matching', senseId: S1, questionId: qa(S1, 'MAD01'), origin: 'derived', ruleId: 'R-matching', pairs: [S1, S2, S3, S4].map(s => ({ senseId: s })) },
    { type: 'listening', senseId: S4, questionId: qa(S4, 'LID01'), origin: 'derived', ruleId: 'R-listening' },
  ];
  const A1 = attempt('QA-A1', t1, A1q, 'submitted', { voided: [{ questionId: qa(S2, 'SPD01'), reason: 'revoked' }] });
  const rows = [
    row('QA-A1', 0, S1, 'cloze-choice', 'correct', t1, { questionId: qa(S1, 'CC01'), source: 'curated' }),
    row('QA-A1', 1, S3, 'meaning-choice', 'wrong', t1, { questionId: qa(S3, 'MCD01'), source: 'lexicon-auto' }),
    ...[S1, S2, S3, S4].map((s, k) => row('QA-A1', 2, s, 'matching', k < 2 ? 'correct' : k === 2 ? 'wrong' : 'unanswered', t1, { pair: k, questionId: qa(S1, 'MAD01'), source: 'lexicon-auto' })),
    row('QA-A1', 3, S4, 'listening', 'correct', t1, { questionId: qa(S4, 'LID01'), source: 'lexicon-auto' }),
  ];
  /* 舊紀錄：沒有 outcome、沒有 questionId；所屬測驗不在 (例如無法使用 IndexedDB 時只保留 40 份) */
  const legacy = { resultId: 'QA-OLD-0', attemptId: 'QA-OLD', qIndex: 0, senseId: S2, type: 'meaning-choice', correct: false, at: t2 - 3600000 };
  /* 早期動態題、教師題、停用字義、未知題型 */
  const A2q = [
    { type: 'spelling', senseId: S2, questionId: 'spelling:' + S2, source: 'lexicon-auto' },
    { type: 'gsat-mock', senseId: S1, questionId: 'T-001', source: 'teacher-import' },
    { type: 'polysemy', senseId: RETIRED, questionId: qa(RETIRED, 'PY01'), origin: 'authored', source: 'curated' },
    { type: 'legacy-type', senseId: S1, questionId: 'x:1' },
  ];
  const A2 = attempt('QA-A2', t2, A2q);
  rows.push(
    row('QA-A2', 0, S2, 'spelling', 'wrong', t2, { questionId: 'spelling:' + S2, source: 'lexicon-auto' }),
    row('QA-A2', 1, S1, 'gsat-mock', 'correct', t2, { questionId: 'T-001', source: 'teacher-import' }),
    row('QA-A2', 2, RETIRED, 'polysemy', 'wrong', t2, { questionId: qa(RETIRED, 'PY01'), source: 'curated' }),
    row('QA-A2', 3, S1, 'legacy-type', 'correct', t2, { questionId: 'x:1' }),
    legacy,
  );
  /* 匯入的放棄測驗 (舊版)、未來時間、同 ID 重複／衝突、不合法 */
  const A3 = attempt('QA-A3', t2, [{ type: 'cloze-choice', senseId: S1, questionId: qa(S1, 'CC01') }], 'abandoned');
  rows.push(row('QA-A3', 0, S1, 'cloze-choice', 'correct', t2, { questionId: qa(S1, 'CC01') }));
  rows.push(row('QA-F', 0, S1, 'cloze-choice', 'correct', NOW + 60000, { questionId: qa(S1, 'CC01') }));
  rows.push({ ...rows[0] });                                                   // 同 ID 同內容 → 重複
  rows.push(row('QA-C', 0, S1, 'cloze-choice', 'correct', t1, { questionId: qa(S1, 'CC01') }));
  rows.push(row('QA-C', 0, S1, 'cloze-choice', 'wrong', t1, { questionId: qa(S1, 'CC01') }));   // 同 ID 不同內容 → 衝突，兩筆都隔離
  rows.push({ resultId: 'bad id!', attemptId: 'QA-X', senseId: S1, at: t1, outcome: 'correct' });
  rows.push(row('QA-X', 0, S1, 'cloze-choice', 'maybe', t1));
  rows[rows.length - 1].correct = undefined;                                   // 不合法 outcome 且沒有舊格式 correct
  return { rows, attempts: [A1, A2, A3] };
}

test('adapter：契約欄位齊全，布林欄依實際資料判斷，不預設為真', () => {
  const { rows, attempts } = fixture();
  const r = AD.adapt({ results: rows, attempts, catalog, asOf: NOW });
  assert.ok(r.rows.length > 0);
  for (const x of r.rows) {
    contractFields.forEach(k => assert.ok(k in x, k));
    assert.equal(x.trusted, true); assert.equal(x.submitted, true);
    assert.equal(x.voided, false); assert.equal(x.abandoned, false); assert.equal(x.audioFailed, false);
    assert.equal(x.equivalenceKey, null);
    assert.ok(['correct', 'wrong', 'unanswered'].includes(x.outcome));
    assert.ok(['authored', 'derived', 'other'].includes(x.source));
    assert.equal(x.level, Number(x.senseId.split('-')[1].slice(1)), '級別由穩定 ID 解析');
  }
});

test('adapter：資料品質計數 (T03 重複、T04 衝突、T05 未來、T06 放棄、T54 不合法) 與守恆', () => {
  const { rows, attempts } = fixture();
  const r = AD.adapt({ results: rows, attempts, catalog, asOf: NOW });
  const q = r.quality;
  assert.equal(q.duplicate, 1);
  assert.equal(q.conflict, 1); assert.equal(q.conflictIds, 1);
  assert.equal(q.future, 1);
  assert.equal(q.abandoned, 1);
  assert.equal(q.invalid, 2);
  assert.equal(q.raw, q.invalid + q.duplicate + q.conflict + q.conflictIds + q.future + q.abandoned + q.kept);
  assert.ok(!r.rows.some(x => x.resultId === 'QA-C-0'), '衝突的 ID 全部隔離');
  assert.deepEqual(r.excluded.map(x => x.reason).sort(), ['abandoned', 'conflict', 'future']);
  assert.equal(r.attempts.voidedQuestions, 1, '作答中作廢的題目只計數，不產生結果列');
  assert.equal(r.attempts.abandoned, 1);
});

test('adapter：舊紀錄沒有 outcome 時由 correct 推定 (沒有未答)，沒有測驗紀錄時只統計不診斷 (T52)', () => {
  const { rows, attempts } = fixture();
  const r = AD.adapt({ results: rows, attempts, catalog, asOf: NOW });
  const old = r.rows.find(x => x.resultId === 'QA-OLD-0');
  assert.equal(old.outcome, 'wrong');
  assert.equal(r.quality.legacyOutcome, 1);
  assert.equal(old.attemptKnown, false);
  assert.equal(old.diagnosticEligible, false);
  assert.equal(old.questionId, null);
  assert.equal(r.quality.noAttempt, 1);
});

test('adapter：停用／未知字義保留歷史但不作診斷 (T08)，未知題型保留但不診斷 (T51)', () => {
  const { rows, attempts } = fixture();
  const r = AD.adapt({ results: rows, attempts, catalog, asOf: NOW });
  const ret = r.rows.find(x => x.senseId === RETIRED);
  assert.equal(ret.officialMapping, false);
  assert.equal(ret.diagnosticEligible, false);
  assert.equal(ret.level, 2);
  const unk = r.rows.find(x => x.resultId === 'QA-A2-3');
  assert.equal(unk.type, 'unknown');
  assert.equal(unk.diagnosticEligible, false);
});

test('adapter：來源分類 (快照優先，其次題目 ID，再次結果來源)', () => {
  const { rows, attempts } = fixture();
  const r = AD.adapt({ results: rows, attempts, catalog, asOf: NOW });
  const by = id => r.rows.find(x => x.resultId === id);
  assert.equal(by('QA-A1-0').source, 'authored');
  assert.equal(by('QA-A1-1').source, 'derived');
  assert.equal(by('QA-A1-2-0').source, 'derived');
  assert.equal(by('QA-A2-0').source, 'other'); assert.equal(by('QA-A2-0').sourceDetail, 'legacy-auto');
  assert.equal(by('QA-A2-1').source, 'other'); assert.equal(by('QA-A2-1').sourceDetail, 'teacher');
  assert.equal(by('QA-OLD-0').source, 'other');
  assert.equal(AD.sourceOfQuestionId('Q-CEEC108-L1-0001-S001-PY03'), 'authored');
  assert.equal(AD.sourceOfQuestionId('Q-CEEC108-L1-0001-S001-LSD01'), 'derived');
  assert.equal(AD.sourceOfQuestionId('matching:CEEC108-L1-0001-S001'), 'legacy-auto');
  const c = AD.classifySource({ questionId: 'Q-CEEC108-L1-0001-S001-CC01' }, { origin: 'derived', ruleId: 'R-x' });
  assert.equal(c.source, 'derived'); assert.equal(c.conflict, true, '快照與題目 ID 不一致列入警告');
});

test('adapter：聽力沒有播放失敗紀錄 (G-01)：audioFailed＝false、audioEvidence＝none；預設不作字義診斷證據', () => {
  const { rows, attempts } = fixture();
  const r = AD.adapt({ results: rows, attempts, catalog, asOf: NOW });
  const li = r.rows.find(x => x.type === 'listening');
  assert.equal(li.audioFailed, false); assert.equal(li.audioEvidence, 'none');
  assert.equal(li.diagnosticEligible, false);
  const r2 = AD.adapt({ results: rows, attempts, catalog, asOf: NOW, options: { listeningDiagnostic: true } });
  assert.equal(r2.rows.find(x => x.type === 'listening').diagnosticEligible, true);
  assert.equal(r.rows.find(x => x.resultId === 'QA-A1-1').diagnosticEligible, true, '有測驗快照的正式題目可作證據');
});

test('adapter：配對題每組一列，得分 0.25；快照與結果列不符時不作診斷', () => {
  const { rows, attempts } = fixture();
  const r = AD.adapt({ results: rows, attempts, catalog, asOf: NOW });
  const m = r.rows.filter(x => x.type === 'matching');
  assert.equal(m.length, 4);
  assert.deepEqual(m.map(x => x.points), [0.25, 0.25, 0, 0]);
  const bad = rows.map(x => (x.resultId === 'QA-A1-2-1' ? { ...x, senseId: S4 } : x));
  const r2 = AD.adapt({ results: bad, attempts, catalog, asOf: NOW });
  assert.equal(r2.quality.snapshotMismatch, 1);
  assert.equal(r2.rows.find(x => x.resultId === 'QA-A1-2-1').diagnosticEligible, false);
});

test('adapter／stats：不修改任何輸入 (T60)', () => {
  const { rows, attempts } = fixture();
  const before = JSON.stringify([rows, attempts, catalog]);
  deepFreeze(rows); deepFreeze(attempts); deepFreeze(catalog);
  const r = AD.adapt({ results: rows, attempts, catalog, asOf: NOW });
  ST.aggregate({ catalog, rows: deepFreeze(r.rows), asOf: NOW, days: 'all' });
  assert.equal(JSON.stringify([rows, attempts, catalog]), before);
});

test('stats：空資料正確率未知、0 分母不呈現 0% (T01、T59)', () => {
  const a = ST.aggregate({ catalog, rows: [], asOf: NOW, days: 30 });
  assert.equal(a.current.n, 0);
  assert.equal(a.current.accuracy, null); assert.equal(a.current.answeredAccuracy, null);
  assert.equal(a.byDay.length, 0, '沒有作答的日子不產生資料點');
  a.byType.forEach(x => assert.equal(x.accuracy, null));
  assert.equal(a.coverage.covered, 0); assert.equal(a.coverage.total, 4);
});

test('stats：未答計入單位分母但不算實際作答 (T02)；配對每組一個單位、一題 (T35)', () => {
  const { rows, attempts } = fixture();
  const r = AD.adapt({ results: rows, attempts, catalog, asOf: NOW });
  const a = ST.aggregate({ catalog, rows: r.rows, asOf: NOW, days: 'all' });
  const m = a.byType.find(x => x.type === 'matching');
  assert.deepEqual([m.c, m.w, m.u, m.n, m.questions], [2, 1, 1, 4, 1]);
  assert.equal(m.accuracy, 0.5); assert.equal(m.answeredAccuracy, 2 / 3);
});

test('stats：13 題型＋unknown 皆列出 (T29)，全部有效歷史＝目前教材＋不在字庫', () => {
  const { rows, attempts } = fixture();
  const r = AD.adapt({ results: rows, attempts, catalog, asOf: NOW });
  const a = ST.aggregate({ catalog, rows: r.rows, asOf: NOW, days: 'all' });
  assert.equal(a.byType.length, 14);
  assert.deepEqual(a.byType.map(x => x.type), [...AD.TYPES, 'unknown']);
  assert.equal(a.history.n, a.current.n + a.notInCatalog.n);
  assert.equal(a.notInCatalog.n, 1); assert.equal(a.notInCatalog.senses, 1);
  assert.equal(a.byType.find(x => x.type === 'unknown').n, 1);
});

test('stats：滾動期間下界包含、下界前排除 (T09)；曆日範圍另算', () => {
  const lo = NOW - 7 * DAY;
  const rs = [row('QA-W', 0, S1, 'cloze-choice', 'correct', lo), row('QA-W', 1, S2, 'cloze-choice', 'wrong', lo - 1)];
  const r = AD.adapt({ results: rs, attempts: [], catalog, asOf: NOW });
  const a = ST.aggregate({ catalog, rows: r.rows, asOf: NOW, days: 7 });
  assert.equal(a.current.n, 1);
  assert.equal(a.window.kind, 'rolling');
  const today = dayIndex(NOW);
  const cal = ST.aggregate({ catalog, rows: r.rows, asOf: NOW, calendar: { startTs: dayStartOfIndex(today - 6), endTs: dayStartOfIndex(today + 1) - 1 } });
  assert.equal(cal.window.kind, 'calendar');
  assert.equal(cal.current.n, 0, '曆日「最近 7 天」從 6 天前 00:00 起，與滾動 7×24 小時不同');
});

test('stats：每日依臺灣日期，不補 0 筆日子 (T53)', () => {
  const d = dayIndex(NOW);
  const midnight = dayStartOfIndex(d);       // 臺灣 00:00＝UTC 前一天 16:00
  const rs = [row('QA-D', 0, S1, 'cloze-choice', 'correct', midnight - 1), row('QA-D2', 0, S1, 'cloze-choice', 'correct', midnight), row('QA-D3', 0, S1, 'cloze-choice', 'wrong', midnight - 3 * DAY)];
  const r = AD.adapt({ results: rs, attempts: [], catalog, asOf: NOW });
  const a = ST.aggregate({ catalog, rows: r.rows, asOf: NOW, days: 30 });
  assert.equal(a.byDay.length, 3);
  assert.deepEqual(a.byDay.map(x => x.dayIndex), [d - 3, d - 1, d]);
  assert.ok(a.byDay.every(x => x.n > 0));
});

test('stats：詞條以分母加總而非平均百分比 (T28)；級別篩選用官方級別 (T32)；來源不混算 (T33)', () => {
  const rs = [
    row('QA-E', 0, S1, 'cloze-choice', 'correct', NOW - 1000, { questionId: qa(S1, 'CC01') }),
    row('QA-E', 1, S2, 'cloze-choice', 'wrong', NOW - 1000, { questionId: qa(S2, 'CC01') }),
    row('QA-E', 2, S2, 'word-choice', 'wrong', NOW - 1000, { questionId: qa(S2, 'WCD01') }),
    row('QA-E', 3, S3, 'cloze-choice', 'correct', NOW - 1000, { questionId: qa(S3, 'CC01') }),
    row('QA-E', 4, RETIRED, 'cloze-choice', 'correct', NOW - 1000, { questionId: qa(RETIRED, 'CC01') }),
  ];
  const r = AD.adapt({ results: rs, attempts: [], catalog, asOf: NOW });
  const a = ST.aggregate({ catalog, rows: r.rows, asOf: NOW, days: 30 });
  const e = a.byEntry.find(x => x.entryId === 'CEEC108-L1-0001');
  assert.equal(e.n, 3); assert.equal(e.accuracy, 1 / 3, '1/3 而不是 (100%＋0%)÷2');
  assert.equal(e.total, 2); assert.equal(e.covered, 2);
  const l1 = ST.aggregate({ catalog, rows: r.rows, asOf: NOW, days: 30, level: 1 });
  assert.equal(l1.current.n, 3); assert.equal(l1.coverage.total, 2); assert.equal(l1.byLevel.length, 1);
  const l2 = ST.aggregate({ catalog, rows: r.rows, asOf: NOW, days: 30, level: 2 });
  assert.equal(l2.current.n, 0); assert.equal(l2.notInCatalog.n, 1, '不在字庫的字義以 ID 級別歸級');
  const au = ST.aggregate({ catalog, rows: r.rows, asOf: NOW, days: 30, source: 'authored' });
  const de = ST.aggregate({ catalog, rows: r.rows, asOf: NOW, days: 30, source: 'derived' });
  assert.equal(au.current.n, 3); assert.equal(de.current.n, 1);
  assert.equal(au.history.n + de.history.n, a.history.n);
});

test('stats：正式試卷成績只讀 attempt.score', () => {
  const s = ST.attemptScores([{ attemptId: 'A', status: 'submitted', submittedAt: NOW - 1, score: { points: 2.25, total: 3, pct: 75 } }, { attemptId: 'B', status: 'abandoned', submittedAt: NOW - 1, score: { points: 1, total: 1 } }], ST.windowOf(NOW, 'all'));
  assert.equal(s.attempts, 1); assert.equal(s.points, 2.25); assert.equal(s.pct, 75);
});

test('buildCatalog：只用唯讀存取函式；recall 只取 review 狀態，沒有存取函式時不假造', () => {
  const data = { entries: [{ entryId: 'CEEC108-L1-0001', headword: 'apple', ceecLevel: 1, senses: [{ senseId: S1, meaningZh: '蘋果' }, { senseId: S2, meaningZh: '蘋果樹' }] }] };
  const bare = AD.buildCatalog(data);
  assert.deepEqual(bare.map(x => [x.level, x.reviewed, x.recall, x.due]), [[null, false, null, false], [null, false, null, false]]);
  const st = { [S1]: { mem: { lr: 1 }, status: 'review' }, [S2]: { mem: { lr: 1 }, status: 'learning' } };
  const c = AD.buildCatalog(data, { level: () => 3, state: sid => st[sid], retrievability: () => 0.7, isAvailable: s => s.status === 'review', now: NOW });
  assert.deepEqual(c.map(x => [x.level, x.reviewed, x.recall, x.due]), [[3, true, 0.7, true], [3, true, null, false]]);
});

/* ---------------- 靜態檢查：只讀 ---------------- */
const src = f => readFileSync(join(ROOT, f), 'utf8');
const code = f => src(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const PURE = ['js/analytics/adapter53.js', 'js/analytics/stats53.js', 'js/analytics/reconcile53.js', 'js/analytics/diagnose53.js'];
test('靜態檢查：純計算模組只引用純計算模組，沒有任何儲存 API', () => {
  const allowed = new Set(['../ids.js', '../quiz/types.js', '../srs/time.js', './adapter53.js', './stats53.js']);
  for (const f of PURE) {
    const s = code(f);
    const imps = [...s.matchAll(/^import .* from '([^']+)';$/gm)].map(m => m[1]);
    imps.forEach(p => assert.ok(allowed.has(p), `${f} 引用 ${p}`));
    assert.ok(!/indexedDB|localStorage|sessionStorage|caches\.|BroadcastChannel|navigator\.serviceWorker|fetch\(/.test(s), `${f} 不得使用儲存或網路 API`);
  }
});
test('靜態檢查：即時接線只呼叫讀取函式', () => {
  const s = code('js/analytics/live53.js').replace(/^import .*$/gm, '');
  const READ = {
    qstore: new Set(['allResults', 'allAttempts', 'getNotes', 'isReady']),
    store: new Set(['getSenseLevel']),
    srs: new Set(['getState', 'isReady', 'ctx']),
    E: new Set(['getVersion', 'getData', 'isReady', 'facts', 'getDims', 'scope']),
  };
  for (const [mod, ok] of Object.entries(READ)) {
    const used = [...s.matchAll(new RegExp(`\\b${mod}\\.(\\w+)`, 'g'))].map(m => m[1]);
    assert.ok(used.length, mod);
    used.forEach(fn => assert.ok(ok.has(fn), `live53 呼叫 ${mod}.${fn}`));
  }
  assert.ok(!/indexedDB|localStorage|sessionStorage|caches\.|snapNow|putToday|submitAttempt|updateNotes|applyQuizImport|rate\(|setSenseLevel|metaPut/.test(s));
});
test('靜態檢查：入口預覽只使用既有授權閘門的讀取函式，不組卷、不開始測驗、不寫入', () => {
  const s = code('js/analytics/entry53.js').replace(/^import .*$/gm, '');
  const imps = [...src('js/analytics/entry53.js').matchAll(/^import .* from '([^']+)';$/gm)].map(m => m[1]);
  assert.deepEqual(imps.sort(), ['../quiz/availability.js', '../quiz/bank.js', '../quiz/builder.js', '../quiz/types.js']);
  const used = [...s.matchAll(/\bbank\.(\w+)/g)].map(m => m[1]);
  used.forEach(fn => assert.ok(['typeAllowed', 'questionAllowed', 'typeLoaded', 'isLimited'].includes(fn), `entry53 呼叫 bank.${fn}`));
  assert.ok(!/buildQuiz|newDraft|startFrom|begin\(|submitAttempt|saveDraft|indexedDB|localStorage|sessionStorage|caches\.|qstore|store\./.test(s));
});
test('靜態檢查：受基準保護的學習紀錄程式沒有被 5.3A 修改 (由 phase5_baseline_check 另行比對雜湊)', () => {
  /* 只確認 5.3A 新檔案沒有被受保護檔案引用 (受保護檔案不需要知道新層存在) */
  for (const f of ['js/store.js', 'js/backup.js', 'js/quiz/qstore.js', 'js/ids.js', 'js/namespace.js']) assert.ok(!/adapter53|stats53|live53|reconcile53/.test(src(f)), f);
});
