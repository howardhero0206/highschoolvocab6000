/* ==========================================================================
   Phase 5.5 驗證：計畫錯題優先只診斷目標字義 (priority55.diagnoseTargets) ＝ 全站 5.3B 診斷的同一字義 (逐欄相同)
   邊界：resultId 重複／內容衝突、同一題目位置衝突 (含配對題)、作廢題、放棄的測驗、未來時間、30 天窗外、
         沒有測驗紀錄、不在字庫的字義、無效列、題型不符、聽力題。
   另以「只取目標字義結果列」的簡化做法證明這些邊界確實會改變結果 (測試能抓到漏取紀錄)。
   ========================================================================== */
import test from 'node:test';
import assert from 'node:assert/strict';
import { adapt, buildCatalog } from '../../js/analytics/adapter53.js';
import { diagnose } from '../../js/analytics/diagnose53.js';
import { diagnoseTargets, relevantResults } from '../../js/planner/priority55.js';
import { confirmedErrors } from '../../js/planner/calc.js';

const DAY = 86400000;
const asOf = Date.UTC(2026, 11, 21, 3, 0);
let seed = 55;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
const pick = a => a[Math.floor(rnd() * a.length)];
const pad = (n, w) => String(n).padStart(w, '0');

/* 字庫：36 個詞條、每個 1～3 個字義 */
const entries = [];
for (let i = 1; i <= 36; i++) {
  const lv = 1 + (i % 6), eid = `CEEC108-L${lv}-${pad(i, 4)}`;
  entries.push({ entryId: eid, headword: 'w' + i, ceecLevel: lv, senses: Array.from({ length: 1 + (i % 3) }, (_, k) => ({ senseId: `${eid}-S${pad(k + 1, 3)}`, meaningZh: `義${i}-${k}` })) });
}
const data = { entries };
const senses = entries.flatMap(e => e.senses.map(s => s.senseId));
const OUTSIDE = 'CEEC108-L6-9999-S001';            // 不在字庫
const CODES = { 'meaning-choice': 'MCD', 'word-choice': 'WCD', 'cloze-choice': 'CTD', polysemy: 'PY', listening: 'LID', 'pos-choice': 'POD', preposition: 'PR' };
const TYPES = Object.keys(CODES);
const qid = (sid, t, n) => `Q-${sid}-${CODES[t]}${pad(n, 2)}`;

const attempts = [], results = [];
let rid = 0;
const addResult = (a, x) => { const r = { resultId: 'R' + pad(rid++, 6), attemptId: a.attemptId, entryId: x.senseId.slice(0, 19), quizMode: 'custom', ...x }; results.push(r); return r; };
for (let n = 0; n < 260; n++) {
  const at = asOf - Math.floor(rnd() * 45 * DAY) + (n % 37 === 0 ? 2 * DAY : 0);      // 少數在 asOf 之後
  const a = { attemptId: 'A' + pad(n, 5), v: 1, status: n % 41 === 0 ? 'abandoned' : 'submitted', createdAt: at - 60000, submittedAt: at, config: { mode: 'custom', types: [] }, questions: [] };
  for (let k = 0; k < 5; k++) {
    if (k === 4 && n % 7 === 0) {        // 配對題：3 組
      const ps = [pick(senses), pick(senses), pick(senses)];
      const mq = `Q-${ps[0]}-MAD01`;
      a.questions.push({ type: 'matching', questionType: 'matching', questionId: mq, pairs: ps.map(sid => ({ senseId: sid, questionId: mq })) });
      ps.forEach((sid, p) => addResult(a, { senseId: sid, qIndex: k, pair: p, type: 'matching', questionId: mq, outcome: rnd() < 0.5 ? 'correct' : 'wrong', at }));
      continue;
    }
    const sid = pick(senses), t = pick(TYPES), q = qid(sid, t, 1 + Math.floor(rnd() * 3));
    a.questions.push({ type: t, questionType: t, senseId: sid, questionId: q });
    const o = rnd();
    addResult(a, { senseId: sid, qIndex: k, type: n % 53 === 0 && k === 0 ? 'word-choice' : t, questionId: q, outcome: o < 0.45 ? 'correct' : o < 0.92 ? 'wrong' : 'unanswered', at });
  }
  if (n % 29 === 0) a.voided = [{ questionId: a.questions[1].questionId }];
  attempts.push(a);
}
/* 邊界列 */
const base = results.slice();
base.filter((_, i) => i % 31 === 0).forEach(r => results.push({ ...r }));                                    // 同 ID 同內容 (重複)
base.filter((_, i) => i % 43 === 5).forEach(r => results.push({ ...r, outcome: r.outcome === 'correct' ? 'wrong' : 'correct' }));   // 同 ID 不同內容 (衝突)
base.filter((_, i) => i % 37 === 3).forEach(r => results.push({ ...r, resultId: 'S' + r.resultId, senseId: pick(senses) }));     // 同一位置第二筆 (位置衝突)
base.filter((_, i) => i % 47 === 7).forEach(r => results.push({ ...r, resultId: 'N' + r.resultId, attemptId: 'MISSING-' + r.attemptId }));   // 沒有測驗紀錄
base.filter((_, i) => i % 53 === 11).forEach((r, k) => results.push({ ...r, attemptId: attempts[(k * 17 + 3) % attempts.length].attemptId, qIndex: 2, senseId: pick(senses) }));   // 同 ID 出現在別的測驗、別的字義 (衝突)
results.filter(r => r && r.resultId.startsWith('S') && Number(r.resultId.slice(2)) % 2 === 0).slice().forEach(r => results.push({ ...r, attemptId: attempts[7].attemptId, qIndex: 3, outcome: 'correct' }));   // 位置衝突的另一筆本身也有 ID 衝突 (不計入位置)
results.push({ resultId: 'X000001', attemptId: attempts[3].attemptId, senseId: OUTSIDE, qIndex: 9, type: 'meaning-choice', questionId: qid(OUTSIDE, 'meaning-choice', 1), outcome: 'wrong', at: asOf - DAY });
results.push({ resultId: 'bad id!', attemptId: attempts[4].attemptId, senseId: senses[0], qIndex: 0, outcome: 'wrong', at: asOf - DAY });
results.push(null);

/* 字庫讀取 (熟悉度、FSRS 狀態)：固定規則 */
const states = new Map(senses.map((sid, i) => [sid, i % 4 === 0 ? null : { status: i % 5 === 0 ? 'learning' : 'review', due: asOf + ((i % 7) - 3) * DAY, mem: { s: 1 + (i % 9), d: 5, due: asOf + ((i % 7) - 3) * DAY } }]));
const acc = {
  level: sid => { const i = senses.indexOf(sid); return i % 6 === 5 ? null : i % 5; },
  state: sid => states.get(sid) || null,
  retrievability: (mem, at) => Math.max(0, Math.min(1, 0.95 - (at - mem.due) / (40 * DAY))),
  isAvailable: (st, at) => !!st && st.due <= at,
};

function fullDiagnosis() {
  const catalog = buildCatalog(data, { ...acc, now: asOf });
  const ad = adapt({ results, attempts, catalog, entries: entries.map(e => e.entryId), asOf, options: {} });
  return { ad, diag: diagnose({ catalog, rows: ad.rows, asOf }) };
}

test('P1 測試資料涵蓋全部邊界 (重複、衝突、位置衝突、作廢、放棄、未來、沒有測驗、不在字庫、無效、題型不符)', () => {
  const { ad, diag } = fullDiagnosis();
  const q = ad.quality;
  for (const k of ['duplicate', 'conflict', 'slotConflict', 'voidedResult', 'abandoned', 'future', 'noAttempt', 'notInCatalog', 'invalid', 'mismatchType', 'listeningRows']) assert.ok(q[k] > 0, k + '=' + q[k]);
  const ie = diag.senses.filter(d => d.action === 'inspect_errors' && d.obs.enough);
  assert.ok(ie.length >= 5, `足夠證據的待加強字義 ${ie.length}`);
});

test('P2 任一目標字義清單：只診斷目標字義＝全站診斷的同一字義 (逐欄相同)，錯題優先順序相同', () => {
  const { diag } = fullDiagnosis();
  const bySid = new Map(diag.senses.map(d => [d.senseId, d]));
  const lists = [senses.slice(0, 1), senses.slice(5, 25), senses.filter((_, i) => i % 3 === 0), senses.slice(), [OUTSIDE, ...senses.slice(0, 4)]];
  for (let k = 0; k < 20; k++) lists.push(senses.filter(() => rnd() < 0.3));
  for (const ids of lists) {
    const part = diagnoseTargets({ data, results, attempts, ids, asOf, acc });
    const want = senses.filter(sid => ids.includes(sid)).map(sid => bySid.get(sid));
    assert.deepEqual(part, want);
    assert.deepEqual(confirmedErrors(ids, part), confirmedErrors(ids, diag.senses));
  }
});

test('P3 只取目標字義結果列 (不含同位置、同 resultId 紀錄) 會改變結果：確認漏取會被測到', () => {
  const { diag } = fullDiagnosis();
  const bySid = new Map(diag.senses.map(d => [d.senseId, d]));
  let differs = 0;
  for (const sid of senses) {
    const naive = results.filter(r => r && r.senseId === sid);
    const part = diagnoseTargets({ data, results: naive, attempts, ids: [sid], asOf, acc })[0];
    if (JSON.stringify(part) !== JSON.stringify(bySid.get(sid))) differs++;
    /* 正式做法包含：目標字義的全部結果列、同位置及同 ID 的其他列 */
    const rel = relevantResults(results, new Set([sid]));
    assert.ok(naive.every(r => rel.includes(r)));
  }
  assert.ok(differs > 0, '簡化做法沒有差異，邊界資料不足');
});

test('P4 空清單不計算；不改輸入 (結果列、測驗紀錄)', () => {
  const before = JSON.stringify([results, attempts]);
  assert.deepEqual(diagnoseTargets({ data, results, attempts, ids: [], asOf, acc }), []);
  diagnoseTargets({ data, results, attempts, ids: senses.slice(0, 10), asOf, acc });
  assert.equal(JSON.stringify([results, attempts]), before);
});
