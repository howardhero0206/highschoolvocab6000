/* 單元測試：Phase 5.4B F54B-03 Targeted Admission Cache Hardening (ChatGPT 獨立稽核 7cdb176 隔離重現)
   問題：strategy54 的內容指紋暫存 (pre) 以題目物件為鍵。正式 bank.withReview 在「實際採用的審查狀態」與題庫檔案內狀態不同時
   (本機審查決定或已發布決定)，每次讀取都回傳 { ...q, reviewStatus, reviewBy } 新物件；內容、核准指紋、政策都穩定合法時，
   下一輪同步快照仍找不到上一輪算好的內容指紋 → 三輪後 unresolved → 合法 Derived 題被誤擋 (假陰性；不是未授權題放行)。
   正式重現路徑 (本檔前置測試逐一確認)：
   - 備份匯入 (qstore.applyQuizImport) 合併的本機審查決定 reviewStatus 'auto' (匯入不檢查狀態值；isUsable 視 auto 為可用，一般選題照常出題)
   - 稽核情境：題庫狀態 'auto' ＋本機核准 'approved' (正式資料目前 Derived 一律 approved；在行程內把已解碼物件狀態改為 auto，結束前還原)
   - 本機退回 'rejected'：本來就不出，但每輪都是新物件 → 白算指紋、錯報 unresolved
   要求：內容一致的新物件仍可正常核准；同題號不同內容、核准指紋變更、每輪內容變動到上限、同題號衝突仍被擋；
   不可只依題號沿用快取，不得以核准指紋代替實際內容指紋。
   測試只在行程內設定本機審查決定／修改題目物件，結束前撤回、還原；正式 data/quiz 不變。 */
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
await bank.loadTypes(['word-choice', 'matching'], [1]);

/* fixture (由正式題庫動態挑選，不寫死題號)：L1 Derived 中翻英，每字義只有 1 個候選、可用、有核准指紋 */
const single = bank.autoCandidatesOf('word-choice').filter(q => S54.isDerived(q) && bank.usable(q) && bank.fingerprintOf(q.questionId)
  && bank.autoCandidates('word-choice', q.senseId).length === 1);
const [DER, DER2, ...OK_WC] = single.slice(0, 6);
const MS = bank.matchingSets().find(q => S54.isDerived(q) && bank.fingerprintOf(q.questionId)
  && q.pairs.every(p => ![DER, DER2, ...OK_WC].some(x => x.senseId === p.senseId)));
const EV = evidenceFrom(M, data, { results: [], attempts: [], asOf: NOW });
const cfgOf = (types, size) => B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types, typesAuto: false, size: [10, 20, 30, 50].includes(size) ? size : 'custom', customSize: size });
const SIDS = () => [DER, ...OK_WC].map(q => q.senseId);
async function adaptive({ sids = SIDS(), types = ['word-choice'], cfg = cfgOf(types, sids.length), seed = 'f54b03', fp = fingerprint } = {}) {
  const scope = H.scopeFrom(data, sids);
  const avail = B.availability(scope, { speech: true, difficulty: cfg.difficulty });
  const r = await S54.adaptivePlan({ entry: 'custom', strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed, asOf: NOW, speech: true, evidence: () => EV, fpFn: fp });
  return { r, build: (extra = {}) => B.buildQuiz({ data, cfg, scope, avail, seed, ...(r.hints || {}), ...extra }), plain: () => B.buildQuiz({ data, cfg, scope, avail, seed }) };
}
const qids = built => built.questions.map(q => q.questionId);
const counting = () => { const f = async q => { f.n++; return fingerprint(q); }; f.n = 0; return f; };
const cur = q => bank.autoCandidates(q.questionType, q.senseId)[0];
const local = status => ({ reviewStatus: status, note: '', reviewer: 'local', reviewedAt: NOW });
/* 本機審查決定 (行程內；結束前撤回) */
async function withDecision(qid, decision, fn) {
  await Q.setReview(qid, decision);
  try { return await fn(); } finally { await Q.setReview(qid, null); }
}
/* 經正式備份匯入流程合併的本機審查決定 */
async function withImported(qid, decision, fn) {
  await Q.applyQuizImport({ present: true, attempts: [], results: [], notes: {}, lists: [], banks: [], reports: [], reviews: { [qid]: decision } }, 'merge');
  try { return await fn(); } finally { await Q.setReview(qid, null); }
}
/* 原地修改題庫已解碼物件 (行程內；結束前還原) */
async function mutated(obj, key, value, fn) {
  const had = Object.prototype.hasOwnProperty.call(obj, key), orig = obj[key];
  obj[key] = value;
  try { return await fn(); } finally { if (had) obj[key] = orig; else delete obj[key]; }
}

test('前置：fixture 動態挑選；本機審查決定與題庫狀態不同時，bank.withReview 每次回傳內容相同的新物件 (正式路徑)', async () => {
  assert.ok(DER && DER2 && OK_WC.length === 4 && MS, 'fixture');
  assert.equal(DER.reviewStatus, 'approved', '正式資料 Derived 題庫狀態');
  assert.equal(cur(DER), cur(DER), '沒有本機決定：同一物件');
  await withImported(DER.questionId, { reviewStatus: 'auto', reviewer: 'import', reviewedAt: NOW }, async () => {
    const a = cur(DER), b = cur(DER);
    assert.notEqual(a, b, '每次讀取都是新物件');
    assert.deepEqual(a, b, '內容相同');
    assert.equal(a.reviewStatus, 'auto'); assert.equal(a.reviewBy, 'local');
    assert.ok(bank.usable(a), 'isUsable 視 auto 為可用');
    assert.equal(await fingerprint(a), bank.fingerprintOf(DER.questionId), '實際內容指紋＝核准指紋 (合法)');
    const p = await adaptive();
    assert.ok(qids(p.plain()).includes(DER.questionId), '一般選題照常出題');
  });
  assert.equal(cur(DER), cur(DER), '撤回後恢復同一物件');
});

/* ------------------------------ 正向：內容一致的新物件仍可正常核准 ------------------------------ */
test('F54B-03 正向：備份匯入的本機審查決定 (auto) → 內容、核准指紋不變的 Derived 題照常核准並出題 (不得 unresolved)', async () => {
  await withImported(DER.questionId, { reviewStatus: 'auto', reviewer: 'import', reviewedAt: NOW }, async () => {
    const a = await adaptive();
    assert.equal(a.r.status, 'strategy-ready');
    assert.equal(a.r.info.unresolvedFingerprints, 0, '內容穩定的新物件被判為無法確定');
    assert.ok(a.r.hints.admit.has(DER.questionId), '合法 Derived 題被誤擋 (假陰性)');
    const built = a.build();
    assert.ok(qids(built).includes(DER.questionId), '智慧選題沒有出這題，一般選題卻會出');
    assert.equal(built.questions.length, 5);
    assert.equal(built.admission.shortfall, 0);
  });
});

test('F54B-03 正向：題庫狀態 auto＋本機核准 approved (稽核情境) → 照常核准並出題；實際內容指紋仍逐題計算', async () => {
  const obj = cur(DER);
  await mutated(obj, 'reviewStatus', 'auto', () => withDecision(DER.questionId, local('approved'), async () => {
    assert.notEqual(cur(DER), cur(DER), '前置：新物件');
    const fp = counting();
    const a = await adaptive({ fp });
    assert.equal(a.r.info.unresolvedFingerprints, 0);
    assert.ok(a.r.hints.admit.has(DER.questionId), '合法 Derived 題被誤擋 (假陰性)');
    assert.ok(qids(a.build()).includes(DER.questionId));
    assert.ok(qids(a.plain()).includes(DER.questionId), '一般選題也出 (一致)');
    assert.equal(fp.n, 5, '每個 Derived 候選實際計算一次內容指紋 (不以核准指紋代替、不重複計算)');
  }));
});

test('F54B-03 正向：配對題 (固定題組) 有本機審查決定時同樣照常核准', async () => {
  const sids = MS.pairs.map(p => p.senseId);
  await withImported(MS.questionId, { reviewStatus: 'auto', reviewer: 'import', reviewedAt: NOW }, async () => {
    const a = await adaptive({ sids, types: ['matching'], cfg: cfgOf(['matching'], 4) });
    assert.equal(a.r.info.unresolvedFingerprints, 0);
    assert.ok(a.r.hints.admit.has(MS.questionId), '合法配對題被誤擋');
    assert.ok(qids(a.build()).includes(MS.questionId));
  });
});

test('F54B-03 本機退回 (rejected)：不核准、不出題；不因每輪新物件重複計算或錯報 unresolved', async () => {
  const base = counting();
  await adaptive({ fp: base });
  await withDecision(DER.questionId, local('rejected'), async () => {
    const fp = counting();
    const a = await adaptive({ fp });
    assert.ok(!a.r.hints.admit.has(DER.questionId), '本機退回的題目被核准');
    assert.ok(!qids(a.build()).includes(DER.questionId));
    assert.ok(!qids(a.plain()).includes(DER.questionId));
    assert.equal(a.r.info.unresolvedFingerprints, 0, '內容已知，不是無法確定');
    assert.equal(fp.n, base.n, '每輪新物件 → 白算內容指紋');
  });
});

/* ------------------------------ 負向：新物件路徑仍須擋下 ------------------------------ */
test('F54B-03 負向：新物件＋每一輪計算期間題庫內容都改變 → 達到重試上限仍不核准 (不得只依題號沿用)，其他候選照常', async () => {
  const obj = cur(DER), orig = obj.questionText;
  let n = 0;
  const fp = async q => { const v = await fingerprint(q); if (q.questionId === DER.questionId) obj.questionText = orig + 'x'.repeat(++n); return v; };
  await withImported(DER.questionId, { reviewStatus: 'auto', reviewer: 'import', reviewedAt: NOW }, async () => {
    let a;
    try { a = await adaptive({ fp }); } finally { obj.questionText = orig; }
    assert.equal(n, 3, '每輪重新計算 (FP_ROUNDS)');
    assert.equal(a.r.info.unresolvedFingerprints, 1);
    assert.ok(!a.r.hints.admit.has(DER.questionId), '內容一直改變仍被核准');
    assert.ok(OK_WC.every(q => a.r.hints.admit.has(q.questionId)));
  });
});

test('F54B-03 負向：新物件＋計算期間核准指紋改變 → 不核准 (不得以核准指紋代替實際內容指紋)', async () => {
  const id = DER.questionId, orig = IXREF.fingerprints[id];
  const fp = async q => { const v = await fingerprint(q); if (q.questionId === id) IXREF.fingerprints[id] = 'ffffffffffffffff'; return v; };
  await withImported(id, { reviewStatus: 'auto', reviewer: 'import', reviewedAt: NOW }, async () => {
    let a, built;
    try { a = await adaptive({ fp }); built = a.build(); } finally { IXREF.fingerprints[id] = orig; }
    assert.ok(!a.r.hints.admit.has(id), '核准指紋改變後仍核准');
    assert.ok(!qids(built).includes(id));
  });
});

test('F54B-03 負向：新物件＋策略後題目內容或核准指紋改變 → 舊憑證不得入卷；還原後照常', async () => {
  const obj = cur(DER), id = DER.questionId;
  await withImported(id, { reviewStatus: 'auto', reviewer: 'import', reviewedAt: NOW }, async () => {
    const a = await adaptive();
    assert.ok(qids(a.build()).includes(id), '前置');
    const b1 = await mutated(obj, 'explanation', String(obj.explanation || '') + '。', () => a.build());
    assert.ok(!qids(b1).includes(id), '內容改變後舊憑證仍被接受');
    const orig = IXREF.fingerprints[id];
    let b2;
    try { IXREF.fingerprints[id] = orig.split('').reverse().join(''); b2 = a.build(); } finally { IXREF.fingerprints[id] = orig; }
    assert.ok(!qids(b2).includes(id), '核准指紋改變後舊憑證仍被接受');
    assert.ok(qids(a.build()).includes(id), '還原後照常');
  });
});

test('F54B-03 負向：同一快照內同題號、不同內容的兩個候選 → 各自計算實際內容指紋 (不得互相沿用)，兩者都不核准', async () => {
  const id = DER.questionId, other = cur(DER2);
  const fp = counting();
  await withImported(id, { reviewStatus: 'auto', reviewer: 'import', reviewedAt: NOW }, () => mutated(other, 'questionId', id, async () => {
    const scope = H.scopeFrom(data, [DER.senseId, DER2.senseId]);
    const c = await S54.candidatesFor({ scope, types: ['word-choice'], activeIds: new Set([DER.senseId, DER2.senseId]), fpFn: fp });
    const dup = c.candidates.filter(d => d.id === id);
    assert.equal(dup.length, 2, '前置：同題號兩個候選');
    const byContent = new Map(dup.map(d => [d.senseId, d.fingerprint]));
    assert.equal(byContent.get(DER.senseId), IXREF.fingerprints[id], '原題：實際內容指紋＝核准指紋');
    const own = await fingerprint({ ...other });
    assert.notEqual(own, IXREF.fingerprints[id], '前置：另一題內容不同');
    assert.equal(byContent.get(DER2.senseId), own, '不同內容沿用了同題號另一個候選的內容指紋');
    assert.equal(c.unresolved, 0);
    const a = await adaptive({ sids: [DER.senseId, DER2.senseId], cfg: cfgOf(['word-choice'], 2), fp });
    assert.ok(!(a.r.hints && a.r.hints.admit.has(id)), '同題號衝突仍被核准');
    assert.ok(!a.r.hints || !qids(a.build()).includes(id));
  }));
});

test('F54B-03 負向：同一物件在兩次呼叫之間原地改變內容 (正式指紋函式的全域快取) → 重新計算，不核准；還原後照常', async () => {
  const obj = cur(DER2), id = DER2.questionId, sids = [DER2, ...OK_WC].map(q => q.senseId);
  const a0 = await adaptive({ sids });
  assert.ok(a0.r.hints.admit.has(id), '前置 (全域快取已有此物件)');
  const a1 = await mutated(obj, 'questionText', obj.questionText + ' ', () => adaptive({ sids }));
  assert.ok(!a1.r.hints.admit.has(id), '全域快取沿用了舊內容的內容指紋');
  const a2 = await adaptive({ sids });
  assert.ok(a2.r.hints.admit.has(id), '還原後照常');
});
