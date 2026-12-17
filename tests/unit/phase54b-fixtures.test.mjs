/* 單元測試：Phase 5.4B 智慧選題在正式組卷器的硬限制與情境判定 (暫存題庫只在測試行程內，正式 data/quiz 不變)
   - T69 same sense one per paper、T70 stem collision no duplication、T71 alternate variant after stem conflict：
     參考測試原本以 simulate (示範組卷) 驗證，正式版以唯一正式組卷器 buildQuiz＋策略提示驗證。
   - 策略候選順序 fail-closed：列出的候選不合法 (驗證失敗) 時試下一個列出的候選；沒有列出的合法候選也不會被選。
   - 離線／未載入 (只載入 L1)、語音、難度：types-not-loaded、offline-not-downloaded、reconfirm-types、no-speech、difficulty。
   暫存題庫：L1 例句選擇題 (cloze-choice) 加入
     MULTI：[原題, 合法第二候選]
     STEM ：[題幹與 PART 相同的候選, 原題]
     ONLY ：原題題幹改成與 PART 相同 (唯一候選)
     INVAL：[驗證失敗候選, 原題] */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';
import { realModules, evidenceFrom } from './helpers/p54b.mjs';

const read = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const cc = read('data/quiz/L1/cloze-choice.json');
const count = new Map();
cc.questions.forEach(q => count.set(q.senseId, (count.get(q.senseId) || 0) + 1));
const entries = new Set(), pickSenses = [];
for (const q of cc.questions) {
  if (count.get(q.senseId) !== 1 || entries.has(q.entryId)) continue;
  entries.add(q.entryId); pickSenses.push(q);
  if (pickSenses.length === 5) break;
}
const [A0, S0, X0, I0, P0] = pickSenses;
const alt = (q, code, extra) => ({ ...q, questionId: q.questionId.replace(/CC\d+$/, code), ...extra });
const FX = {
  MULTI: alt(A0, 'CC81', { questionText: 'The fixture sentence for the _____ second candidate.', dedupeGroup: A0.dedupeGroup + '-FX81' }),
  STEM: alt(S0, 'CC82', { questionText: P0.questionText, dedupeGroup: S0.dedupeGroup + '-FX82' }),
  INVAL: alt(I0, 'CC83', { questionText: 'Invalid fixture _____ sentence.', dedupeGroup: I0.dedupeGroup + '-FX83', validationStatus: 'failed' }),
};
const qs = [];
for (const q of cc.questions) {
  if (q === S0) qs.push(FX.STEM);
  if (q === I0) qs.push(FX.INVAL);
  if (q === X0) { qs.push({ ...q, questionText: P0.questionText }); continue; }
  qs.push(q);
  if (q === A0) qs.push(FX.MULTI);
}
const tmp = mkdtempSync(join(tmpdir(), 'v6k-p54b-'));
writeFileSync(join(tmp, 'cc.json'), JSON.stringify({ ...cc, questions: qs, count: qs.length }));
installDiskFetch(ROOT, { 'data/quiz/L1/cloze-choice.json': join(tmp, 'cc.json') });

const M = await realModules();
const { bank, B } = M;
const S54 = await import('../../js/quiz/strategy54.js');
await M.D.loadData();
const data = M.D.getData();
(await import('../../js/datafetch.js')).setDataManifest(null);   // 暫存題庫雜湊與正式 manifest 不同 (只在測試行程內停用版本比對)
await bank.loadBase();
const index = read('data/quiz/index.json');
/* 只載入 L1 (L2～L6 尚未下載) */
await bank.loadTypes(index.types, [1]);
const NOW = Date.UTC(2026, 11, 16, 12);
const EV = evidenceFrom(M, data, { results: [], attempts: [], asOf: NOW });
const evidence = () => EV;
const cfgOf = (types, size = 10, extra = {}) => B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types, typesAuto: false, size: [10, 20, 30, 50].includes(size) ? size : 'custom', customSize: size, ...extra });
async function adaptive({ sids, types = ['cloze-choice'], cfg = cfgOf(types), seed = 'p54b-fx', exposures = [], ...o } = {}) {
  const scope = o.scope || H.scopeFrom(data, sids);
  const ev = exposures.length ? { ...EV, rows: exposures.map((id, k) => ({ resultId: 'X' + k, senseId: o.exSense || '', questionId: id, type: types[0], at: NOW - 1000 + k, outcome: 'correct', snapshotStatus: 'ok', attemptKnown: true, trusted: true, submitted: true, voided: false })) } : EV;
  const avail = B.availability(scope, { speech: o.speech !== false, difficulty: cfg.difficulty });
  const r = await S54.adaptivePlan({ entry: 'custom', strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed, asOf: NOW, speech: o.speech !== false, offline: o.offline === true, evidence: () => ev, ...(o.entry ? { entry: o.entry } : {}) });
  return { r, scope, cfg, avail, build: (extra = {}) => B.buildQuiz({ data, cfg, scope, avail, seed, ...r.hints, ...extra }) };
}
const ids = out => out.questions.map(q => q.questionId);

test('前置：暫存題庫候選依檔內順序；只載入 L1', () => {
  assert.equal(pickSenses.length, 5);
  assert.deepEqual(bank.autoCandidates('cloze-choice', A0.senseId).map(q => q.questionId), [A0.questionId, FX.MULTI.questionId]);
  assert.deepEqual(bank.autoCandidates('cloze-choice', S0.senseId).map(q => q.questionId), [FX.STEM.questionId, S0.questionId]);
  assert.equal(bank.typeLoaded('cloze-choice', 1), true);
  assert.equal(bank.typeLoaded('cloze-choice', 2), false);
});

test('T69 same sense one per paper (正式組卷)：同字義兩個合法候選，一份試卷只出一題', async () => {
  for (const seed of H.SEEDS_A01.slice(0, 20)) {
    const { r, build } = await adaptive({ sids: [A0.senseId], seed });
    assert.equal(r.status, 'strategy-ready');
    assert.equal(r.hints.candidateOrder.get('cloze-choice|' + A0.senseId).length, 2);
    assert.equal(build().questions.length, 1);
  }
});

test('T70 stem collision no duplication (正式組卷)：兩個字義唯一候選題幹相同 → 只出一題', async () => {
  for (const seed of H.SEEDS_A01.slice(0, 20)) {
    const { r, build } = await adaptive({ sids: [P0.senseId, X0.senseId], seed });
    assert.equal(r.status, 'strategy-ready');
    const out = build();
    assert.equal(out.questions.length, 1, seed);
    assert.ok([P0.questionId, X0.questionId].includes(out.questions[0].questionId));
  }
});

test('T71 alternate variant after stem conflict (正式組卷)：策略排第一的候選題幹碰撞 → 改用下一個列出的候選', async () => {
  for (const seed of H.SEEDS_A01.slice(0, 20)) {
    /* S0 的原題曝露過 → 策略把題幹與 PART 相同的候選排第一 */
    const { r, build } = await adaptive({ sids: [P0.senseId, S0.senseId], seed, exposures: [S0.questionId], exSense: S0.senseId });
    assert.deepEqual(r.hints.candidateOrder.get('cloze-choice|' + S0.senseId), [FX.STEM.questionId, S0.questionId]);
    /* PART 先出 (字義順序固定)，S0 的第一個候選撞題幹 → 用第二個 */
    const out = build({ senseOrder: [P0.senseId, S0.senseId], onlyOrdered: true });
    assert.deepEqual(ids(out).sort(), [P0.questionId, S0.questionId].sort(), seed);
    const t = [];
    build({ senseOrder: [P0.senseId, S0.senseId], onlyOrdered: true, trace: t });
    assert.ok(t.some(x => x.questionId === FX.STEM.questionId && x.stage === 'stemTaken' && x.result === 'fail'));
    assert.ok(t.some(x => x.questionId === S0.questionId && x.stage === 'make' && x.via === 'strategy'));
  }
});

test('候選順序 fail-closed：驗證失敗的候選不入策略順序；不合法或未列出的候選不會被選', async () => {
  const { r, build, cfg, scope, avail } = await adaptive({ sids: [I0.senseId] });
  assert.deepEqual(r.hints.candidateOrder.get('cloze-choice|' + I0.senseId), [I0.questionId], '驗證失敗候選被模型擋下');
  assert.equal(r.plan.blocked.unverified, 1);
  assert.deepEqual(ids(build()), [I0.questionId]);
  /* 列出的只有驗證失敗候選 → 正式閘門擋下，也不回到未列出的原題 (即使原題有准入憑證) */
  const admit = new Map([FX.INVAL, I0].map(q => [q.questionId, B.admissionSig(q)]));
  const only = B.buildQuiz({ data, cfg, scope, avail, seed: 's', candidateOrder: new Map([['cloze-choice|' + I0.senseId, [FX.INVAL.questionId]]]), admit });
  assert.deepEqual(ids(only), []);
  /* 智慧選題模式沒有列出這個組合 → 不出 (F54B-01：不退回一般選題；5.4B 初版會回到原題) */
  const none = B.buildQuiz({ data, cfg, scope, avail, seed: 's', candidateOrder: new Map([['cloze-choice|other', ['x']]]), admit });
  assert.deepEqual(ids(none), []);
  assert.equal(none.admission.rejected['no-order'], 1);
  /* 沒有任何智慧提示 → 與 5.4A 相同 (原題) */
  assert.deepEqual(ids(B.buildQuiz({ data, cfg, scope, avail, seed: 's' })), [I0.questionId]);
});

test('離線／未載入：在線但範圍級別未載入 → types-not-loaded；離線 → 只用已下載級別並計數；指定題型都未下載 → reconfirm-types', async () => {
  const L2 = H.levelScope(data, 2).filter(x => bank.hasAuto(x.s.senseId, 'cloze-choice')).slice(0, 4);
  const sids = [A0.senseId, P0.senseId, ...L2.map(x => x.s.senseId)];
  const on = await adaptive({ sids });
  assert.equal(on.r.status, 'types-not-loaded');
  assert.deepEqual(on.r.info.notLoaded, [{ type: 'cloze-choice', level: 2 }]);
  assert.equal(on.r.hints, null);
  const off = await adaptive({ sids, offline: true });
  assert.equal(off.r.status, 'strategy-ready');
  assert.equal(off.r.plan.blocked['offline-not-downloaded'], L2.length);
  assert.ok(off.r.plan.senseOrder.every(s => s.includes('-L1-')), '只排序已下載級別');
  const offOnlyL2 = await adaptive({ sids: L2.map(x => x.s.senseId), offline: true });
  assert.equal(offOnlyL2.r.status, 'reconfirm-types');
});

test('語音、難度：沒有英文語音 → 聽力題型不能用 (no-speech)；特定難度 → 只有符合難度的學測模擬題', async () => {
  const L1 = H.levelScope(data, 1);
  const lis = L1.filter(x => bank.hasAuto(x.s.senseId, 'listen-spell')).slice(0, 3);
  assert.ok(lis.length > 0, 'L1 有聽音拼字題');
  {
    const ns = await adaptive({ sids: lis.map(x => x.s.senseId), types: ['listen-spell'], speech: false });
    assert.equal(ns.r.status, 'reconfirm-types');
    assert.ok(ns.r.plan.blocked['no-speech'] >= lis.length);
    const ys = await adaptive({ sids: lis.map(x => x.s.senseId), types: ['listen-spell'] });
    assert.equal(ys.r.status, 'strategy-ready');
  }
  const mocks = bank.mockAll().filter(q => q.questionType === 'gsat-mock');
  const diffs = [...new Set(mocks.map(q => q.difficulty).filter(Boolean))];
  assert.ok(diffs.length >= 1, '學測模擬題有難度標記');
  const scope = H.scopeFrom(data, [...new Set(mocks.map(q => q.senseId))].slice(0, 60));
  for (const d of ['B1', 'B2', 'C1']) {
    const { r } = await adaptive({ scope, types: ['gsat-mock'], cfg: cfgOf(['gsat-mock'], 10, { difficulty: d }) });
    const ok = mocks.filter(q => q.difficulty === d && scope.some(x => x.s.senseId === q.senseId) && bank.usable(q)).length;
    if (ok) { assert.equal(r.status, 'strategy-ready', d); assert.equal(r.plan.counts.byType['gsat-mock'], ok, d); }
    else { assert.equal(r.status, 'reconfirm-types', d + ' 沒有符合難度的題目'); assert.ok(r.plan.blocked.difficulty > 0); }
  }
  const { r: rd } = await adaptive({ sids: [A0.senseId], cfg: cfgOf(['cloze-choice'], 10, { difficulty: diffs[0] || 'B1' }) });
  assert.equal(rd.status, 'reconfirm-types', '特定難度時普通題不能用');
  assert.equal(rd.plan.blocked.difficulty, 2);
});
