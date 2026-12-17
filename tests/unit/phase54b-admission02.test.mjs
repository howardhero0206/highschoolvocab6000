/* 單元測試：Phase 5.4B Final Admission Consistency Hardening F54B-02 (ChatGPT 獨立稽核 3d4fbf9 重現)
   A. 所有來源的准入憑證一致性：Authored、學測模擬、本機教師題的准入簽章原本固定為 'id'，同題號內容改變後舊憑證仍可入卷；
      Derived 的簽章只用核准指紋的投影 (不含解析、配對成員詞條等)。要求：所有來源都綁定影響選題與呈現的題目內容及選題資格，
      Derived 另核對正式核准指紋；不擴張 Authored／教師題的授權制度。
   B. 非同步核准指紋一致性：describe 在 await 前讀核准指紋、await 後簽發憑證時讀到新值 → 策略用舊值判定、憑證用新值簽發。
      要求：內容、實際計算的內容指紋、核准指紋屬於同一狀態；期間有變更 → 拒絕該候選或安全重算，不簽發不一致憑證。
   C. 智慧選題模式的普通題型：preferQuestion 不得繞過缺少或為空的 candidateOrder；偏好題號只能在策略核准的順序內優先。
      一般選題、既有重測契約及配對題／學測模擬題等特殊池不受影響。
   重現方式只在測試行程內：原地修改題目內容 (結束前還原)；核心索引以同一個物件提供給題庫模組 (以 manifest 雜湊標頭通過
   資料版本檢查)，測試中修改其核准指紋 (結束前還原)。正式 data/quiz 不變。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';
import { realModules, evidenceFrom } from './helpers/p54b.mjs';

const read = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const IXREF = read('data/quiz/index.json');      // 題庫模組實際使用的核心索引物件 (同一參照)
const IXH = read('data/manifest.json').files.find(f => f.path === 'quiz/index.json').sha256;
installDiskFetch();
const diskFetch = globalThis.fetch;
globalThis.fetch = async (url, o) => {
  const rel = String(url).replace(/^\.?\//, '').split('?')[0];
  if (rel === 'data/quiz/index.json') return { ok: true, status: 200, headers: { get: k => (k === 'X-V6k-Hash' ? IXH : null) }, json: async () => IXREF };
  return diskFetch(url, o);
};
const NOW = Date.UTC(2026, 11, 16, 12);
const M = await realModules();
const { bank, B } = M;
const S54 = await import('../../js/quiz/strategy54.js');
const { fingerprint } = await import('../../js/quiz/fingerprint.js');
const Q = await import('../../js/quiz/qstore.js');
await M.D.loadData();
const data = M.D.getData();
await bank.loadBase();
await bank.loadTypes(IXREF.types, [1]);
await bank.ensureMock?.([1]);

/* fixture (由正式題庫動態挑選，不寫死題號) */
const used = new Set();
const take = (list, n, ok = () => true) => { const out = []; for (const q of list) { if (out.length >= n) break; if (!used.has(q.senseId) && ok(q)) { used.add(q.senseId); out.push(q); } } return out; };
const single = (type, derived) => bank.autoCandidatesOf(type).filter(q => S54.isDerived(q) === derived && bank.usable(q) && bank.autoCandidates(type, q.senseId).length === 1
  && (!derived || (bank.fingerprintOf(q.questionId) && true)));
const [AUTH, ...OK_CC] = take(single('cloze-choice', false), 5);              // Authored 例句選擇
const [DER, DER2, DER3, ...OK_WC] = take(single('word-choice', true), 7);      // Derived 中翻英
const sets = bank.matchingSets().filter(q => S54.isDerived(q) && bank.fingerprintOf(q.questionId) && q.pairs.every(p => !used.has(p.senseId)));
const MS = sets[0]; MS.pairs.forEach(p => used.add(p.senseId));
const mocks = bank.mockPool('mixed').filter(q => !q.local && !used.has(q.senseId));
const mockSenses = [];
for (const q of mocks) { if (!mockSenses.includes(q.senseId)) mockSenses.push(q.senseId); if (mockSenses.length === 4) break; }
mockSenses.forEach(s => used.add(s));
const MOCK = mocks.find(q => q.senseId === mockSenses[0]);
const multiSense = (() => { for (const q of bank.autoCandidatesOf('preposition')) { const c = bank.autoCandidates('preposition', q.senseId); if (!used.has(q.senseId) && c.length >= 2 && c.every(x => bank.usable(x))) return q.senseId; } return null; })();
if (multiSense) used.add(multiSense);

const EV = evidenceFrom(M, data, { results: [], attempts: [], asOf: NOW });
const cfgOf = (types, size = 10) => B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types, typesAuto: false, size: [10, 20, 30, 50].includes(size) ? size : 'custom', customSize: size });
async function adaptive({ sids, types, cfg = cfgOf(types), seed = 'f54b02', fp = fingerprint } = {}) {
  const scope = H.scopeFrom(data, sids);
  const avail = B.availability(scope, { speech: true, difficulty: cfg.difficulty });
  const r = await S54.adaptivePlan({ entry: 'custom', strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed, asOf: NOW, speech: true, evidence: () => EV, fpFn: fp });
  return { r, scope, cfg, avail, seed, build: (extra = {}) => B.buildQuiz({ data, cfg, scope, avail, seed, ...(r.hints || {}), ...extra }) };
}
const qids = built => built.questions.map(q => q.questionId);
/* 原地修改題目欄位，執行 fn 後還原 */
async function mutated(obj, key, value, fn) {
  const had = Object.prototype.hasOwnProperty.call(obj, key), orig = obj[key];
  obj[key] = value;
  try { return await fn(); } finally { if (had) obj[key] = orig; else delete obj[key]; }
}

test('前置：fixture 動態挑選 (Authored 例句選擇、Derived 中翻英、固定配對題、學測模擬題、多候選介系詞)', () => {
  assert.ok(AUTH && DER && DER2 && DER3 && MS && MOCK && multiSense);
  assert.equal(OK_CC.length, 4); assert.equal(OK_WC.length, 4); assert.equal(mockSenses.length, 4);
  assert.ok(!S54.isDerived(AUTH) && !S54.isDerived(MOCK) && S54.isDerived(DER));
  const k = 'f54b02-probe'; IXREF[k] = 1; assert.equal(bank.indexInfo() !== null, true); delete IXREF[k];
  const fp = bank.fingerprintOf(DER.questionId); IXREF.fingerprints[DER.questionId] = 'probe'; const seen = bank.fingerprintOf(DER.questionId); IXREF.fingerprints[DER.questionId] = fp;
  assert.equal(seen, 'probe', '核心索引是同一物件 (測試可在非同步期間改變核准指紋)');
});

/* ------------------------------ A. 所有來源的內容綁定 ------------------------------ */
const sidsCC = () => [AUTH, ...OK_CC].map(q => q.senseId);

test('F54B-02 A Authored：同題號內容改變 (題幹、選項、答案、解析、翻譯) → 舊憑證不得入卷；內容不變照常', async () => {
  const a = await adaptive({ sids: sidsCC(), types: ['cloze-choice'] });
  assert.equal(a.r.status, 'strategy-ready');
  assert.ok(a.r.hints.admit.has(AUTH.questionId));
  assert.ok(qids(a.build()).includes(AUTH.questionId), '前置：內容不變時照常出題');
  const opts = AUTH.options.map(o => (typeof o === 'string' ? o : { ...o }));
  const wrong = opts.findIndex(o => (o.text || o) !== AUTH.correctAnswer);
  const changes = [
    ['questionText', AUTH.questionText + ' '],
    ['options', opts.map((o, i) => (i === wrong ? (typeof o === 'string' ? o + 'x' : { ...o, text: o.text + 'x' }) : o))],
    ['explanation', String(AUTH.explanation || '') + '。'],
    ['translation', String(AUTH.translation || '') + '。'],
    ['acceptedAnswers', [...(AUTH.acceptedAnswers || []), 'zzz']],
  ];
  for (const [key, value] of changes) {
    const built = await mutated(AUTH, key, value, () => a.build());
    assert.ok(!qids(built).includes(AUTH.questionId), 'Authored 內容改變 (' + key + ') 後舊憑證仍被接受');
    assert.ok(built.admission.rejected.stale >= 1, key);
  }
  assert.ok(qids(a.build()).includes(AUTH.questionId), '還原後照常出題');
});

test('F54B-02 A Derived：核准指紋投影以外的欄位 (解析) 改變 → 舊憑證不得入卷 (核准指紋仍另外核對)', async () => {
  const a = await adaptive({ sids: [DER, ...OK_WC].map(q => q.senseId), types: ['word-choice'] });
  assert.ok(qids(a.build()).includes(DER.questionId), '前置');
  const built = await mutated(DER, 'explanation', String(DER.explanation || '') + '。', () => a.build());
  assert.ok(!qids(built).includes(DER.questionId), 'Derived 解析改變後舊憑證仍被接受');
  assert.ok(built.admission.rejected.stale >= 1);
});

/* 補充 (GREEN 後，變異測試 N5 需要)：內容不變、核准指紋改成另一個值 (例：重新核准) → Derived 憑證另綁定核准指紋 */
test('F54B-02 A Derived：內容不變但策略後核准指紋改為其他值 → 舊憑證不得入卷；還原後照常', async () => {
  const a = await adaptive({ sids: [DER, ...OK_WC].map(q => q.senseId), types: ['word-choice'] });
  const id = DER.questionId, orig = IXREF.fingerprints[id];
  assert.ok(qids(a.build()).includes(id), '前置');
  let built;
  try { IXREF.fingerprints[id] = orig.split('').reverse().join(''); built = a.build(); }
  finally { IXREF.fingerprints[id] = orig; }
  assert.ok(!qids(built).includes(id), '核准指紋改變後舊憑證仍被接受');
  assert.ok(built.admission.rejected.stale >= 1);
  assert.ok(qids(a.build()).includes(id), '還原後照常出題');
});

test('F54B-02 A 配對題：配對成員欄位 (詞條) 改變 → 舊憑證不得入卷', async () => {
  const a = await adaptive({ sids: MS.pairs.map(p => p.senseId), types: ['matching'] });
  assert.ok(qids(a.build()).includes(MS.questionId), '前置');
  const p0 = MS.pairs[0];
  const built = await mutated(p0, 'entryId', p0.entryId + 'X', () => a.build());
  assert.ok(!qids(built).includes(MS.questionId), '配對成員改變後舊憑證仍被接受');
});

test('F54B-02 A 學測模擬題：同題號選項改變 → 舊憑證不得入卷；內容不變照常', async () => {
  const a = await adaptive({ sids: mockSenses, types: ['gsat-mock'] });
  assert.equal(a.r.status, 'strategy-ready');
  assert.ok(a.r.hints.admit.has(MOCK.questionId));
  assert.ok(qids(a.build()).includes(MOCK.questionId), '前置：內容不變時照常出題');
  const shared = MOCK.options;                     // 學測模擬題的選項陣列由題庫原物件共用 (mockAll 為淺複製)
  const i = shared.findIndex(o => (o.text || o) !== MOCK.correctAnswer);
  const orig = shared[i];
  shared[i] = typeof orig === 'string' ? orig + 'x' : { ...orig, text: orig.text + 'x' };
  let built;
  try { built = a.build(); } finally { shared[i] = orig; }
  assert.ok(!qids(built).includes(MOCK.questionId), '學測模擬題內容改變後舊憑證仍被接受');
  assert.ok(qids(a.build()).includes(MOCK.questionId), '還原後照常出題');
});

test('F54B-02 A 本機教師題：同題號重新匯入不同內容 → 舊憑證不得入卷；內容不變照常', async () => {
  const T = { ...AUTH, questionId: 'T-F54B02-TEACHER-01', source: 'teacher-import', origin: 'teacher', reviewStatus: 'approved', validationStatus: 'passed' };
  await Q.saveBank({ bankId: 'f54b02-teacher', title: 'F54B-02 測試', questions: [T] });
  try {
    const a = await adaptive({ sids: sidsCC(), types: ['cloze-choice'], cfg: cfgOf(['cloze-choice'], 10) });
    assert.ok(a.r.hints.admit.has(T.questionId), '前置：教師題是策略候選');
    /* 同字義的 Authored 題不出 (拿掉它的候選順序)，讓教師題池路徑可達 */
    const candidateOrder = new Map(a.r.hints.candidateOrder); candidateOrder.delete('cloze-choice|' + AUTH.senseId);
    assert.ok(qids(a.build({ candidateOrder })).includes(T.questionId), '前置：內容不變時教師題照常出題');
    await Q.saveBank({ bankId: 'f54b02-teacher', title: 'F54B-02 測試', questions: [{ ...T, questionText: T.questionText + ' (edited)' }] });
    const built = a.build({ candidateOrder });
    assert.ok(!qids(built).includes(T.questionId), '教師題重新匯入不同內容後舊憑證仍被接受');
    assert.ok(built.admission.rejected.stale >= 1);
    await Q.saveBank({ bankId: 'f54b02-teacher', title: 'F54B-02 測試', questions: [T] });
    assert.ok(qids(a.build({ candidateOrder })).includes(T.questionId), '內容相同時憑證有效');
  } finally { await Q.deleteBank('f54b02-teacher'); }
});

/* ------------------------------ B. 非同步核准指紋一致性 ------------------------------ */
test('F54B-02 B 策略計算 (await) 期間核准指紋改變：不得以新核准指紋簽發舊判定的憑證，該題不得入卷', async () => {
  const id = DER2.questionId, orig = IXREF.fingerprints[id];
  const fp = async q => { const v = await fingerprint(q); if (q.questionId === id) IXREF.fingerprints[id] = 'ffffffffffffffff'; return v; };
  let a, built;
  try {
    a = await adaptive({ sids: [DER2, ...OK_WC].map(q => q.senseId), types: ['word-choice'], fp });
    built = a.build();
  } finally { IXREF.fingerprints[id] = orig; }
  assert.ok(!a.r.hints.admit.has(id), '核准指紋在計算期間改變，仍簽發了憑證');
  assert.ok(!qids(built).includes(id), '內容指紋與新核准指紋不符的題目入卷了');
  assert.ok(OK_WC.every(q => a.r.hints.admit.has(q.questionId)), '其他正常候選不受影響');
});

test('F54B-02 B 策略計算 (await) 期間題目內容改變：不得以舊內容判定簽發憑證', async () => {
  const orig = DER3.questionText;
  const fp = async q => { const v = await fingerprint(q); if (q.questionId === DER3.questionId) DER3.questionText = orig + '；'; return v; };
  let a;
  try { a = await adaptive({ sids: [DER3, ...OK_WC].map(q => q.senseId), types: ['word-choice'], fp }); }
  finally { DER3.questionText = orig; }
  assert.ok(!a.r.hints.admit.has(DER3.questionId), '內容在計算期間改變 (內容指紋已不等於核准指紋)，仍簽發了憑證');
  assert.ok(OK_WC.every(q => a.r.hints.admit.has(q.questionId)));
});

test('F54B-02 B 正向：非同步計算較慢但狀態沒有改變 → 正常候選全部核准並出題', async () => {
  const fp = async q => { await new Promise(r => setTimeout(r, 1)); return fingerprint(q); };
  const a = await adaptive({ sids: [DER, DER2, DER3, ...OK_WC].map(q => q.senseId), types: ['word-choice'], fp });
  for (const q of [DER, DER2, DER3, ...OK_WC]) assert.ok(a.r.hints.admit.has(q.questionId), q.questionId);
  const built = a.build();
  assert.equal(built.questions.length, 7);
  assert.equal(built.admission.shortfall, built.target - 7);
  assert.deepEqual(built.admission.rejected, {});
});

/* 補充 (GREEN 後，變異測試 S3 需要)：每一輪計算期間內容都改變 → 重試上限後仍無法確定 */
test('F54B-02 B 每一輪計算期間內容都改變：達到重試上限仍無法確定 → 不核准 (不得沿用核准指紋)，其他候選照常', async () => {
  const orig = DER3.questionText; let n = 0;
  const fp = async q => { const v = await fingerprint(q); if (q.questionId === DER3.questionId) DER3.questionText = orig + '#' + (++n); return v; };
  let a;
  try { a = await adaptive({ sids: [DER3, ...OK_WC].map(q => q.senseId), types: ['word-choice'], fp }); }
  finally { DER3.questionText = orig; }
  assert.ok(!a.r.hints.admit.has(DER3.questionId), '內容指紋無法確定的題目仍簽發了憑證');
  assert.ok(n >= 2, '內容改變後有重新計算');
  assert.equal(a.r.info.unresolvedFingerprints, 1);
  assert.ok(OK_WC.every(q => a.r.hints.admit.has(q.questionId)), '其他正常候選不受影響');
  assert.ok(!qids(a.build()).includes(DER3.questionId));
});

/* ------------------------------ C. preferQuestion 不得繞過候選順序 ------------------------------ */
test('F54B-02 C 普通題型缺少或為空的候選順序：preferQuestion 不得選入', async () => {
  const a = await adaptive({ sids: OK_WC.map(q => q.senseId), types: ['word-choice'] });
  const X = OK_WC[0], key = 'word-choice|' + X.senseId;
  const preferQuestion = new Map([[X.senseId, [X.questionId]]]);
  const missing = new Map(a.r.hints.candidateOrder); missing.delete(key);
  const m = a.build({ candidateOrder: missing, preferQuestion });
  assert.ok(!qids(m).includes(X.questionId), '缺少候選順序時經 preferQuestion 入卷');
  assert.ok(m.admission.rejected['no-order'] >= 1);
  const empty = new Map(a.r.hints.candidateOrder); empty.set(key, []);
  const e = a.build({ candidateOrder: empty, preferQuestion });
  assert.ok(!qids(e).includes(X.questionId), '候選順序為空時經 preferQuestion 入卷');
  assert.equal(e.questions.length, 3);
});

test('F54B-02 C 偏好題號只能在策略核准的順序內優先：不在順序內 → 不出；在順序內 → 優先', async () => {
  const cands = bank.autoCandidates('preposition', multiSense);
  const a = await adaptive({ sids: [multiSense], types: ['preposition'] });
  const key = 'preposition|' + multiSense;
  const ord = a.r.hints.candidateOrder.get(key);
  assert.ok(Array.isArray(ord) && ord.length >= 2, '前置：多候選都核准');
  const [first, second] = ord;
  /* 在順序內：偏好第二個 → 選第二個 (保留 D54-3 偏好最近答錯題號) */
  const p = a.build({ preferQuestion: new Map([[multiSense, [second]]]) });
  assert.deepEqual(qids(p), [second]);
  /* 偏好題號有憑證但不在此字義題型的候選順序內 → 不選它，改依順序 */
  const only = new Map(a.r.hints.candidateOrder); only.set(key, [first]);
  const n = a.build({ candidateOrder: only, preferQuestion: new Map([[multiSense, [second]]]) });
  assert.deepEqual(qids(n), [first], '不在候選順序內的偏好題號入卷了');
  assert.ok(cands.length >= 2);
});

test('F54B-02 C 不誤傷：特殊池 (配對題、學測模擬題) 不需要普通候選順序；一般選題的 preferQuestion 照舊', async () => {
  const a = await adaptive({ sids: [...MS.pairs.map(p => p.senseId), ...mockSenses], types: ['matching', 'gsat-mock'], cfg: cfgOf(['matching', 'gsat-mock'], 10) });
  const pq = new Map([[mockSenses[0], [MOCK.questionId]], [MS.pairs[0].senseId, [MS.questionId]]]);
  const built = a.build({ preferQuestion: pq });
  assert.ok(qids(built).includes(MS.questionId), '配對題照常 (不需要普通候選順序)');
  assert.ok(built.questions.filter(q => q.type === 'gsat-mock').length >= 3, '學測模擬題照常');
  assert.ok(built.questions.every(q => a.r.hints.admit.has(q.questionId)));
  const w = await adaptive({ sids: OK_WC.map(q => q.senseId), types: ['word-choice'] });
  const wb = w.build({ preferQuestion: new Map([[OK_WC[0].senseId, [OK_WC[0].questionId]]]) });
  assert.ok(qids(wb).includes(OK_WC[0].questionId), '候選順序內的偏好題號照常');
  assert.equal(wb.questions.length, 4);
  /* 一般選題 (沒有智慧提示)：preferQuestion 照 5.4A 契約優先 */
  const scope = H.scopeFrom(data, [multiSense]);
  const cfg = cfgOf(['preposition']);
  const plain = B.buildQuiz({ data, cfg, scope, avail: B.availability(scope, { speech: true }), seed: 'f54b02-plain', preferQuestion: new Map([[multiSense, [bank.autoCandidates('preposition', multiSense)[1].questionId]]]) });
  assert.deepEqual(qids(plain), [bank.autoCandidates('preposition', multiSense)[1].questionId]);
  assert.equal(plain.admission, undefined);
});
