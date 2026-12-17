/* 單元測試：Phase 5.4B Final Hardening F54B-01 — Adaptive Candidate Admission Fail-Closed
   ChatGPT 獨立稽核重現：智慧選題引擎已排除的候選 (例：內容指紋與核准指紋不符)，buildQuiz 仍可經既有路徑
   (沒有候選順序時的一般選題 fallback、preferQuestion、偏好題型迴圈、配對題、學測模擬題、補題迴圈) 重新選入。
   要求：智慧選題模式下每道入卷題目都要有策略引擎的准入憑證 (題號＋內容簽章＋核准指紋)；沒有候選順序、
   順序為空、全部不合法 → 不回到未核准的候選；不足時如實回報 shortfall；指紋快取不可沿用過期結果；
   沒有智慧提示時與 5.4A FINAL 完全相同。
   重現方式 (只在測試行程內)：策略的內容指紋函式 (fpFn) 對三個 Derived 題目 (中翻英、英翻中、配對) 回傳不同值，
   等同「同題號、內容與核准指紋不符」→ 策略以 fingerprint 擋下；學測模擬題以「字義在目前字庫停用」被策略擋下。
   拼字一題用來驗證指紋快取及准入憑證過期 (測試中原地修改內容，結束前還原)。正式 data/quiz 不變。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';
import { realModules, evidenceFrom } from './helpers/p54b.mjs';

const IX = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const NOW = Date.UTC(2026, 11, 16, 12);
installDiskFetch();
const M = await realModules();
const { bank, B } = M;
const S54 = await import('../../js/quiz/strategy54.js');
const { fingerprint } = await import('../../js/quiz/fingerprint.js');
await M.D.loadData();
const data = M.D.getData();
await bank.loadBase();
await bank.loadTypes(IX.types, [1]);
await bank.ensureMock?.([1]);

/* fixture (動態挑選，不寫死題號) */
const singleDerived = type => {
  const out = [], seen = new Set();
  for (const q of bank.autoCandidatesOf(type)) {
    if (seen.has(q.senseId)) continue;
    seen.add(q.senseId);
    const c = bank.autoCandidates(type, q.senseId);
    if (c.length === 1 && S54.isDerived(c[0]) && bank.usable(c[0]) && bank.fingerprintOf(c[0].questionId)) out.push(c[0]);
  }
  return out;
};
const sets = bank.matchingSets().filter(q => S54.isDerived(q) && bank.fingerprintOf(q.questionId));
const XM = sets[0];
const YM = sets.find(q => q.pairs.every(p => !XM.pairs.some(x => x.senseId === p.senseId)));
const used = new Set([...XM.pairs, ...YM.pairs].map(p => p.senseId));
const take = (list, n) => { const out = []; for (const q of list) { if (out.length >= n) break; if (!used.has(q.senseId)) { used.add(q.senseId); out.push(q); } } return out; };
const [XA, ...OK_WC] = take(singleDerived('word-choice'), 5);     // XA：一般選題 fallback 路徑
const [XP, ...OK_MC] = take(singleDerived('meaning-choice'), 5);  // XP：preferQuestion／偏好題型路徑
const [Z] = take(singleDerived('spelling'), 1);                   // 快取／過期憑證
const mocks = bank.mockPool('mixed').filter(q => !used.has(q.senseId) && !q.local);
const mockSenses = [];
for (const q of mocks) { if (!mockSenses.includes(q.senseId) && !used.has(q.senseId)) mockSenses.push(q.senseId); if (mockSenses.length === 4) break; }
const XG = mocks.find(q => q.senseId === mockSenses[0]);          // 學測模擬：字義停用 → 策略擋下
const BAD = new Set([XA.questionId, XP.questionId, XM.questionId]);
const fpFn = async q => (BAD.has(q.questionId) ? '0000000000000000' : fingerprint(q));

const EV = evidenceFrom(M, data, { results: [], attempts: [], asOf: NOW });
const evInactive = sid => ({ ...EV, catalog: EV.catalog.map(x => (x.senseId === sid ? { ...x, active: false } : x)) });
const cfgOf = (types, size = 10, extra = {}) => B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types, typesAuto: false, size: [10, 20, 30, 50].includes(size) ? size : 'custom', customSize: size, ...extra });
async function adaptive({ sids, scope = H.scopeFrom(data, sids), types, cfg = cfgOf(types), seed = 'f54b', evidence = () => EV, entry = 'custom', onlySenseIds, fp = fpFn } = {}) {
  const avail = B.availability(scope, { speech: true, difficulty: cfg.difficulty });
  const r = await S54.adaptivePlan({ entry, strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed, asOf: NOW, speech: true, evidence, onlySenseIds, fpFn: fp });
  return { r, scope, cfg, avail, seed, build: (extra = {}) => B.buildQuiz({ data, cfg, scope, avail, seed, ...(r.hints || {}), ...extra }) };
}
const qids = built => built.questions.map(q => q.questionId);
const eligibleIds = r => new Set(Object.values(r.plan.candidateOrder).flat());
/* 每一題都在策略准入清單內 (題號＋憑證) */
function assertAdmitted(r, built, msg) {
  assert.ok(r.hints && r.hints.admit instanceof Map, msg + '：提示要有准入憑證 admit');
  const el = eligibleIds(r);
  for (const q of built.questions) {
    assert.ok(el.has(q.questionId), msg + '：' + q.questionId + ' 不是策略核准的候選');
    assert.ok(r.hints.admit.has(q.questionId), msg + '：' + q.questionId + ' 沒有准入憑證');
  }
}

test('前置：fixture 動態挑選 (中翻英／英翻中各 1 題被擋＋4 題合法、2 組不重疊配對題、學測模擬 4 字義、拼字 1 題)', () => {
  assert.ok(XA && XP && XM && YM && Z && XG);
  assert.equal(OK_WC.length, 4); assert.equal(OK_MC.length, 4); assert.equal(mockSenses.length, 4);
});

test('F54B-01 一般題型：策略以指紋擋下的唯一候選，buildQuiz 不得經一般選題 fallback 選入 (不足如實回報)', async () => {
  const a = await adaptive({ sids: [XA.senseId, ...OK_WC.map(q => q.senseId)], types: ['word-choice'], cfg: cfgOf(['word-choice'], 10) });
  assert.equal(a.r.status, 'strategy-ready');
  assert.equal(a.r.plan.blocked.fingerprint, 1);
  assert.ok(!eligibleIds(a.r).has(XA.questionId));
  const built = a.build();
  assert.ok(!qids(built).includes(XA.questionId), '被策略擋下的候選入卷了 (fallback)');
  assertAdmitted(a.r, built, '一般題型');
  assert.equal(built.questions.length, 4);
  assert.ok(built.admission, '智慧模式要回報准入結果');
  assert.equal(built.admission.shortfall, built.target - built.questions.length);
  assert.ok(built.admission.shortfall >= 1, '不足要如實回報 (不以不合法候選補足)');
});

test('F54B-01 preferQuestion／偏好題型：指定被擋下的題號也不得入卷', async () => {
  const a = await adaptive({ sids: [XP.senseId, ...OK_MC.map(q => q.senseId)], types: ['meaning-choice'] });
  assert.ok(!eligibleIds(a.r).has(XP.questionId));
  const preferType = new Map([...a.r.hints.preferType, [XP.senseId, 'meaning-choice']]);
  const built = a.build({ preferQuestion: new Map([[XP.senseId, [XP.questionId]]]), preferType });
  assert.ok(!qids(built).includes(XP.questionId), '被策略擋下的候選經 preferQuestion 入卷了');
  assertAdmitted(a.r, built, 'preferQuestion');
});

test('F54B-01 配對題：策略擋下的固定配對題不得經配對題池入卷', async () => {
  const a = await adaptive({ sids: [...XM.pairs, ...YM.pairs].map(p => p.senseId), types: ['matching'] });
  assert.equal(a.r.status, 'strategy-ready');
  assert.ok(!eligibleIds(a.r).has(XM.questionId) && eligibleIds(a.r).has(YM.questionId));
  const built = a.build();
  assert.ok(!qids(built).includes(XM.questionId), '被策略擋下的配對題入卷了');
  assert.ok(qids(built).includes(YM.questionId), '合法配對題照常出題');
  assertAdmitted(a.r, built, '配對題');
});

test('F54B-01 學測模擬題：策略擋下 (字義停用) 的模擬題不得經模擬題池入卷', async () => {
  const a = await adaptive({ sids: mockSenses, types: ['gsat-mock'], evidence: () => evInactive(XG.senseId) });
  assert.equal(a.r.status, 'strategy-ready');
  assert.ok(!eligibleIds(a.r).has(XG.questionId));
  const built = a.build();
  assert.ok(!built.questions.some(q => q.senseId === XG.senseId), '被策略擋下的模擬題入卷了');
  assertAdmitted(a.r, built, '學測模擬題');
});

test('F54B-01 補題迴圈與混合題型：多種題型、題數大於可用候選時，每題都有准入憑證', async () => {
  const sids = [XA, XP, ...OK_WC, ...OK_MC, Z].map(q => q.senseId).concat([...XM.pairs, ...YM.pairs].map(p => p.senseId));
  for (const seed of ['f54b-1', 'f54b-2', 'f54b-3']) {
    const a = await adaptive({ sids, types: ['word-choice', 'meaning-choice', 'spelling', 'matching'], cfg: cfgOf(['word-choice', 'meaning-choice', 'spelling', 'matching'], 30), seed });
    const built = a.build({ preferType: new Map([[XA.senseId, 'word-choice'], [XP.senseId, 'meaning-choice']]) });
    assert.ok(!qids(built).some(id => BAD.has(id)), seed);
    assertAdmitted(a.r, built, '補題 ' + seed);
    assert.equal(built.admission.shortfall, built.target - built.questions.length);
  }
});

test('F54B-01 缺少准入憑證或憑證為空：一律不出題 (fail-closed)，不退回一般選題', async () => {
  const a = await adaptive({ sids: OK_WC.map(q => q.senseId), types: ['word-choice'] });
  const base = { data, cfg: a.cfg, scope: a.scope, avail: a.avail, seed: a.seed };
  const noTicket = B.buildQuiz({ ...base, senseOrder: a.r.hints.senseOrder, preferType: a.r.hints.preferType, candidateOrder: a.r.hints.candidateOrder });
  assert.equal(noTicket.questions.length, 0, '只有候選順序、沒有准入憑證');
  assert.equal(noTicket.admission.error, 'missing-admission');
  const emptyOrder = B.buildQuiz({ ...base, candidateOrder: new Map() });
  assert.equal(emptyOrder.questions.length, 0, '候選順序為空 Map');
  const emptyTicket = B.buildQuiz({ ...base, ...a.r.hints, admit: new Map() });
  assert.equal(emptyTicket.questions.length, 0, '准入憑證為空');
  assert.equal(emptyTicket.admission.shortfall, emptyTicket.target);
  /* 缺少某字義題型的候選順序：即使該字義有一般選題可用的候選也不出 */
  const partial = new Map(a.r.hints.candidateOrder);
  partial.delete('word-choice|' + OK_WC[0].senseId);
  const miss = B.buildQuiz({ ...base, ...a.r.hints, candidateOrder: partial });
  assert.ok(!miss.questions.some(q => q.senseId === OK_WC[0].senseId), '沒有候選順序的字義題型不得 fallback');
  assert.equal(miss.questions.length, 3);
});

test('F54B-01 指紋快取：題目內容原地改變後重新計算策略，不沿用舊的內容指紋', async () => {
  const before = await adaptive({ sids: [Z.senseId, ...OK_WC.map(q => q.senseId)], types: ['spelling', 'word-choice'], fp: fingerprint });
  assert.ok(eligibleIds(before.r).has(Z.questionId), '前置：原內容可用');
  const orig = Z.questionText;
  try {
    Z.questionText = orig + '；';     // 同一物件、同一題號，題幹內容改變 (核准指紋不變；仍通過審查／驗證)
    const after = await adaptive({ sids: [Z.senseId, ...OK_WC.map(q => q.senseId)], types: ['spelling', 'word-choice'], fp: fingerprint });
    assert.ok(!eligibleIds(after.r).has(Z.questionId), '快取沿用了舊內容指紋');
    assert.equal(after.r.plan.blocked.fingerprint, 1);
  } finally { Z.questionText = orig; }
  const again = await adaptive({ sids: [Z.senseId, ...OK_WC.map(q => q.senseId)], types: ['spelling', 'word-choice'], fp: fingerprint });
  assert.ok(eligibleIds(again.r).has(Z.questionId), '還原後重新可用');
});

test('F54B-01 准入憑證過期：策略計算後題目內容改變，buildQuiz 以舊憑證不得選入 (不足如實回報)', async () => {
  const a = await adaptive({ sids: [Z.senseId, ...OK_WC.map(q => q.senseId)], types: ['spelling'], cfg: cfgOf(['spelling'], 10), fp: fingerprint });
  assert.ok(eligibleIds(a.r).has(Z.questionId));
  assert.ok(qids(a.build()).includes(Z.questionId), '前置：內容未變時照常出題');
  const orig = Z.questionText;
  let built;
  try {
    Z.questionText = orig + '；';
    assert.ok(bank.usable(Z), '前置：改內容後仍通過審查／驗證 (只有內容指紋改變)');
    built = a.build();
  } finally { Z.questionText = orig; }
  assert.ok(!qids(built).includes(Z.questionId), '過期的准入憑證仍被接受');
  assert.ok(built.admission.rejected && built.admission.rejected.stale >= 1, '要記錄過期憑證');
  const ok = a.build();
  assert.ok(qids(ok).includes(Z.questionId), '內容一致時照常出題');
});

test('F54B-01 一般選題 (沒有智慧提示) 完全不變：不回報准入、不檢查憑證', async () => {
  const scope = H.scopeFrom(data, [XA, ...OK_WC].map(q => q.senseId));
  const cfg = cfgOf(['word-choice']);
  const avail = B.availability(scope, { speech: true });
  const built = B.buildQuiz({ data, cfg, scope, avail, seed: 'f54b-plain' });
  assert.equal(built.admission, undefined);
  assert.ok(qids(built).includes(XA.questionId), '一般選題照 5.4A 規則 (核准指紋存在即可)');
});

/* 變異測試補強 (Final Hardening 自我稽核)：教師題池准入閘門原本沒有測試覆蓋 → 補下面一項 (動態組合配對題另見 phase54b-hardening-dynmatch.test.mjs)。
   在修正前程式 (e8bde2d) 失敗、在 F54B-01 GREEN 通過；拿掉教師題池閘門 (變異 M5) 時失敗。
   教師題 (本機題庫) 也是策略候選 (describe origin local)；這裡以「字義停用」讓策略擋下它，再確認 buildQuiz 不經教師題池選入。 */
test('F54B-01 本機教師題：策略擋下的教師題不得經教師題池入卷；有准入憑證才出 (路徑可達)', async () => {
  const Q = await import('../../js/quiz/qstore.js');
  const T = { ...XA, questionId: 'T-F54B01-TEACHER-01', source: 'teacher-import', origin: 'teacher', ruleId: undefined, ruleVersion: undefined, reviewStatus: 'approved', validationStatus: 'passed' };
  await Q.saveBank({ bankId: 'f54b01-teacher', title: 'F54B-01 測試', questions: [T] });
  try {
    assert.ok(bank.teacherPool('word-choice').some(q => q.questionId === T.questionId), '前置：教師題可用');
    const plainScope = H.scopeFrom(data, [XA.senseId, ...OK_WC.map(q => q.senseId)]);
    const a0 = await adaptive({ sids: [XA.senseId, ...OK_WC.map(q => q.senseId)], types: ['word-choice'], cfg: cfgOf(['word-choice'], 10), fp: fingerprint });
    assert.ok(a0.r.hints.admit.has(T.questionId), '前置：字義有效時教師題是策略候選 (有准入憑證)');
    const a = await adaptive({ sids: plainScope.map(x => x.s.senseId), types: ['word-choice'], cfg: cfgOf(['word-choice'], 10), evidence: () => evInactive(XA.senseId) });
    assert.ok(!a.r.hints.admit.has(T.questionId), '策略擋下 (字義停用) 的教師題沒有准入憑證');
    const built = a.build();
    assert.ok(!qids(built).includes(T.questionId), '智慧模式經教師題池選入了沒有准入憑證的題目');
    assertAdmitted(a.r, built, '教師題');
    assert.ok(built.admission.rejected['not-admitted'] >= 1);
    /* F54B-02：教師題憑證綁定題庫中的題目內容 (含載入時加上的 local 等資格欄位)，以題庫物件簽章 (與策略相同) */
    const TQ = bank.teacherPool('word-choice').find(q => q.questionId === T.questionId);
    const admit = new Map([...a.r.hints.admit, [T.questionId, B.admissionSig(TQ)]]);
    const withTicket = a.build({ admit });
    assert.ok(qids(withTicket).includes(T.questionId), '有准入憑證時教師題照常 (證明路徑可達、閘門才是排除原因)');
  } finally { await Q.deleteBank('f54b01-teacher'); }
  assert.ok(!bank.teacherPool('word-choice').some(q => q.questionId === T.questionId));
});
