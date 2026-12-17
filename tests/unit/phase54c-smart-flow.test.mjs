/* 單元測試：Phase 5.4C 智慧選題學生端流程控制 (js/quiz/smart54.js)
   對應：C-2～C-6 (工程交接包)、CUI-01／03／07～09／14～16／23／24／26～28／33／59～63、H2-P4、H2-N2／N3
   - 只有練習模式的 custom／mixed／weakness 才提供智慧選題 (考試、錯題重測、學習計畫一律不提供)
   - 明確智慧意圖：hints.admit 與 candidateOrder 都必須是本次策略產出的 Map；缺少、null、一般物件、JSON 復原 → 不呼叫組卷器 (不回一般選題)
   - 預覽以唯一正式 buildQuiz 唯讀預組卷 (同一 seed)；預覽資料只有總數 (不含題號、字詞、答案)
   - 權杖比對完整有序試卷快照、提示 (含准入憑證)、資料版本、政策、環境；同題號內容改變、順序改變、版本改變都視為不同
   正式資料 fixture 由題庫動態挑選，學習紀錄只在測試行程內；正式 data 不變。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDiskFetch } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';
import { realModules, evidenceFrom, attemptOf } from './helpers/p54b.mjs';

installDiskFetch();
const SM = await import('../../js/quiz/smart54.js');
const M = await realModules();
const { bank, B } = M;
const S54 = await import('../../js/quiz/strategy54.js');
await M.D.loadData();
const data = M.D.getData();
await bank.loadBase();
const { QUIZ_TYPES } = await import('../../js/quiz/types.js');
await bank.loadTypes(QUIZ_TYPES.map(t => t.key), [1]);
const NOW = Date.UTC(2026, 11, 17, 4);

/* 範圍：L1 前 40 個有中翻英及例句選擇題的字義 (動態挑選) */
const SIDS = H.levelScope(data, 1).map(x => x.s.senseId).filter(sid => bank.hasAuto(sid, 'cloze-choice') && bank.hasAuto(sid, 'word-choice')).slice(0, 40);
const scope = H.scopeFrom(data, SIDS);
const cfgOf = (extra = {}) => B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: ['cloze-choice'], typesAuto: false, size: 20, style: 'practice', ...extra });
const availOf = cfg => B.availability(scope, { speech: true, difficulty: cfg.difficulty });
/* 學習紀錄：前 10 個字義以 3 種題型各答錯一次 (5.3 字義證據門檻：3 題、2 次測驗；同一題重複作答只算一題) → 證據足夠且弱，其餘無紀錄 */
const sc10 = H.scopeFrom(data, SIDS.slice(0, 10));
const PRIOR = ['cloze-choice', 'word-choice', 'spelling'].map((t, i) => attemptOf(M,
  B.buildQuiz({ data, cfg: cfgOf({ size: 10, types: [t] }), scope: sc10, avail: B.availability(sc10, { speech: true }), seed: 'p54c-prior-' + t }).questions,
  { id: 'A-p54c-' + (i + 1), at: NOW - (3 - i) * 86400000, how: () => 'w' }));
const EV = evidenceFrom(M, data, { results: PRIOR.flatMap(a => a.results), attempts: PRIOR.map(a => a.attempt), asOf: NOW });
const EV0 = evidenceFrom(M, data, { results: [], attempts: [], asOf: NOW });

const run = (extra = {}) => {
  const cfg = extra.cfg || cfgOf();
  return SM.computeSmart({ data, cfg, scope, avail: availOf(cfg), entry: SM.smartEntryOf(cfg), seed: 'p54c-seed-1', asOf: NOW, speech: true, offline: false,
    strategy: S54, evidence: () => EV, stateVersion: 7, ...extra });
};
const fakeRes = (hints, ...st) => ({ adaptivePlan: async o => ({ version: 'fake', status: st.length ? st[0] : 'strategy-ready', delegated: false, opts: o,
  plan: { counts: { candidateRows: 3, distinctSenses: 3 }, reasons: {}, prefixMix: {}, senseOrder: [], blocked: {} }, hints, info: {} }) });
const okHints = () => ({ senseOrder: [], preferType: new Map(), candidateOrder: new Map(), onlyOrdered: false, admit: new Map([['x', 'c:1']]) });

test('入口：只有練習模式的自選題型、混合題型、個人弱點測驗提供智慧選題 (考試、錯題重測不提供；設定頁沒有學習計畫)', () => {
  const c = (mode, style = 'practice') => SM.smartEntryOf({ ...cfgOf(), mode, style });
  assert.deepEqual([c('custom'), c('mixed'), c('weakness')], ['custom', 'mixed', 'weakness']);
  assert.deepEqual([c('retest'), c('plan'), c('custom', 'exam'), c('mixed', 'exam'), c('weakness', 'exam')], [null, null, null, null, null]);
  assert.equal(SM.smartEntryOf(null), null);
});

test('CUI-59／60：智慧意圖的提示不是本次策略產出的兩個 Map → 不呼叫組卷器、不回一般選題', async () => {
  const bad = {
    'hints-null': null,
    'admit-missing': (() => { const h = okHints(); delete h.admit; return h; })(),
    'admit-null': { ...okHints(), admit: null },
    'admit-object': { ...okHints(), admit: { x: 'c:1' } },
    'admit-json': JSON.parse(JSON.stringify(okHints())),
    'order-missing': (() => { const h = okHints(); delete h.candidateOrder; return h; })(),
    'order-array': { ...okHints(), candidateOrder: [['cloze-choice|s', ['x']]] },
    'prefer-object': { ...okHints(), preferType: {} },
    'admit-empty': { ...okHints(), admit: new Map() },
  };
  for (const [k, hints] of Object.entries(bad)) {
    let calls = 0;
    const r = await run({ strategy: fakeRes(hints), build: () => { calls++; return { questions: [], admission: { error: null } }; } });
    assert.equal(r.kind, 'invalid-hints', k);
    assert.equal(calls, 0, `${k}：不得以缺少或無效的提示呼叫組卷器`);
    assert.equal(r.token, undefined, k);
  }
});

test('CUI-59：組卷器回報缺少准入憑證 (missing-admission) 或沒有准入報告 → 無效 (不當成短卷)', async () => {
  for (const admission of [{ error: 'missing-admission', built: 0 }, undefined]) {
    const r = await run({ strategy: fakeRes(okHints()), build: () => ({ questions: [{ questionId: 'x' }], target: 1, ...(admission ? { admission } : {}) }) });
    assert.equal(r.kind, 'invalid-hints');
  }
});

test('狀態對應：未知或不應出現的狀態一律 fail-closed (不開始)；各狀態有固定的畫面類別', async () => {
  const map = { 'diagnosis-unavailable': 'diagnosis-unavailable', 'types-not-loaded': 'types-not-loaded', 'no-weakness-scope': 'no-weakness-scope',
    'no-eligible': 'no-eligible', 'reconfirm-types': 'reconfirm-types', 'confirm-required': 'unavailable', invalid: 'unavailable', 'invalid-handoff': 'unavailable',
    'missing-restricted-scope': 'unavailable', 'delegate-legacy': 'unavailable', 'delegate-retest': 'unavailable', 'delegate-plan': 'unavailable', 'something-new': 'unavailable', undefined: 'unavailable' };
  for (const [st, kind] of Object.entries(map)) {
    let calls = 0;
    const r = await run({ strategy: fakeRes(null, st === 'undefined' ? undefined : st), build: () => { calls++; return {}; } });
    assert.equal(r.kind, kind, st);
    assert.equal(calls, 0, st);
    assert.equal(SM.canStart(r), false, st);
  }
  assert.equal((await run({ strategy: { adaptivePlan: async () => { throw new Error('boom'); } } })).kind, 'error');
});

test('呼叫策略的參數：學生明確選擇智慧 (strategy adaptive、confirmed)；本次 seed、asOf；弱點限定字義', async () => {
  let seen = null;
  const s = { adaptivePlan: async o => { seen = o; return { status: 'no-eligible', plan: null, hints: null, info: {} }; } };
  const two = SIDS.slice(0, 2);       // 範圍內的弱點字義 (範圍外或空的弱點範圍見 CUI-06)
  await run({ strategy: s, onlySenseIds: two, cfg: cfgOf({ mode: 'weakness' }) });
  assert.equal(seen.strategy, 'adaptive'); assert.equal(seen.confirmed, true); assert.equal(seen.handoff, false);
  assert.equal(seen.entry, 'weakness'); assert.deepEqual(seen.onlySenseIds, two);
  assert.equal(seen.seed, 'p54c-seed-1'); assert.equal(seen.asOf, NOW);
});

test('CUI-03／33：正式資料預覽 → 唯讀預組卷 K 題；同 seed 同資料重算權杖相同、試卷逐題相同', async () => {
  const a = await run(), b = await run();
  assert.equal(a.kind, 'ready', JSON.stringify({ kind: a.kind, reason: a.reason }));
  assert.equal(a.K, 20); assert.equal(a.requested, 20);
  assert.ok(a.built.admission && a.built.admission.error === null && a.built.admission.shortfall === 0);
  assert.equal(a.token, b.token);
  assert.equal(JSON.stringify(a.built.questions), JSON.stringify(b.built.questions));
  assert.ok(SM.canStart(a));
});

test('CUI-16：預覽資料只有總數 (合法候選 N／可用字義 M／本次可出 K、組別、級別)，不含題號、字詞、題幹或答案', async () => {
  const a = await run();
  const m = a.model;
  assert.ok(m.candidates >= m.senses && m.senses >= 1 && m.k === 20);
  assert.equal(m.groups.reinforce + m.groups.explore + m.groups.maintain, 20, '字義排序目標前綴 (不是試卷題數比例)');
  assert.ok(m.groups.reinforce > 0, '有證據足夠且弱的字義');
  assert.ok(Array.isArray(m.levels) && m.levels.every(x => Number.isInteger(x.level) && x.available >= x.covered));
  const s = JSON.stringify(m);
  for (const q of a.built.questions) {
    assert.ok(!s.includes(q.questionId), '不得出現題號');
    assert.ok(!s.includes(q.senseId), '不得出現字義 ID');
  }
  for (const sid of SIDS) { const w = (data.byId.get(data.senseToEntry.get(sid)) || {}).word; if (w && w.length > 5) assert.ok(!s.includes(`"${w}"`), '不得出現字詞'); }
});

test('CUI-11：冷啟動 (沒有有效紀錄) → 探索為主，不虛構弱點', async () => {
  const a = await run({ evidence: () => EV0 });
  assert.equal(a.kind, 'ready');
  assert.equal(a.model.cold, true);
  assert.equal(a.model.groups.reinforce, 0);
  const b = await run();
  assert.equal(b.model.cold, false);
});

test('CUI-24：正式預組卷不足需求 → short (顯示實際 K、需學生明確接受)；K＝0 → empty，不能開始', async () => {
  const few = H.scopeFrom(data, SIDS.slice(0, 6));
  const cfg = cfgOf({ size: 'custom', customSize: 15 });
  const r = await SM.computeSmart({ data, cfg, scope: few, avail: B.availability(few, { speech: true }), entry: 'custom', seed: 's', asOf: NOW, speech: true, offline: false, strategy: S54, evidence: () => EV, stateVersion: 1 });
  assert.equal(r.kind, 'short');
  assert.equal(r.requested, 15); assert.ok(r.K > 0 && r.K < 15);
  assert.equal(SM.canStart(r), false, '短卷要學生明確接受');
  assert.equal(SM.canStart(r, { acceptShort: true }), true);
  const e = await run({ strategy: fakeRes(okHints()), build: () => ({ questions: [], target: 20, admission: { error: null, admitted: 1, built: 0, shortfall: 20, rejected: { stale: 1 } } }) });
  assert.equal(e.kind, 'empty');
  assert.equal(SM.canStart(e, { acceptShort: true }), false);
});

test('CUI-26／27／28：權杖涵蓋資料版本、同題號內容、准入憑證、順序；任何差異都不同', async () => {
  const a = await run();
  assert.notEqual((await run({ stateVersion: 8 })).token, a.token, '學習紀錄版本改變');
  assert.notEqual((await run({ seed: 'p54c-seed-2' })).token, a.token, 'seed 改變');
  assert.notEqual((await run({ speech: false })).token, a.token, '語音能力改變');
  /* 同題號內容改變 (入卷題的解析文字)：憑證簽章不同 → 權杖不同 (行程內修改，結束前還原) */
  const q0 = a.built.questions.find(q => q.type === 'cloze-choice');
  const obj = bank.autoCandidates('cloze-choice', q0.senseId).find(c => c.questionId === q0.questionId);
  const orig = obj.explanation;
  obj.explanation = (orig || '') + ' (p54c)';
  try {
    const b = await run();
    assert.notEqual(b.token, a.token, '同題號內容改變必須偵測');
  } finally { obj.explanation = orig; }
  assert.equal((await run()).token, a.token, '還原後相同');
  /* 順序：同一組題目換順序 → 不同 */
  const parts = SM.tokenParts(a);
  const swapped = { ...parts, paper: parts.paper.slice().reverse() };
  assert.notEqual(SM.tokenOf(swapped), SM.tokenOf(parts));
});

test('CUI-27／28：同題號但選項順序或試卷順序不同、或准入憑證不同 → 權杖不同 (不是只比題數或題號集合)', async () => {
  const q = (id, opts, ci) => ({ questionId: id, type: 'cloze-choice', senseId: 's-' + id, options: opts, correctIndex: ci });
  const build = paper => () => ({ questions: paper, target: paper.length, admission: { error: null, admitted: 2, built: paper.length, shortfall: 0, rejected: {} } });
  const hintsWith = sig => () => ({ senseOrder: ['s-x', 's-y'], preferType: new Map(), candidateOrder: new Map([['cloze-choice|s-x', ['x']], ['cloze-choice|s-y', ['y']]]), onlyOrdered: true, admit: new Map([['x', sig], ['y', 'c:2']]) });
  const fake = hf => ({ adaptivePlan: async () => ({ version: 'fake', status: 'strategy-ready', plan: { counts: { candidateRows: 2, distinctSenses: 2 }, reasons: {}, prefixMix: {}, senseOrder: [], blocked: {} }, hints: hf(), info: {} }) });
  const cfg = cfgOf({ size: 'custom', customSize: 2 });
  const go = (hf, paper) => run({ cfg, strategy: fake(hf), build: build(paper) });
  const base = await go(hintsWith('c:1'), [q('x', ['a', 'b', 'c', 'd'], 0), q('y', ['e', 'f', 'g', 'h'], 1)]);
  const again = await go(hintsWith('c:1'), [q('x', ['a', 'b', 'c', 'd'], 0), q('y', ['e', 'f', 'g', 'h'], 1)]);
  assert.equal(base.kind, 'ready');
  assert.equal(again.token, base.token, '完全相同 → 權杖相同');
  const optSwap = await go(hintsWith('c:1'), [q('x', ['b', 'a', 'c', 'd'], 1), q('y', ['e', 'f', 'g', 'h'], 1)]);
  assert.notEqual(optSwap.token, base.token, '同題號、選項順序不同');
  const order = await go(hintsWith('c:1'), [q('y', ['e', 'f', 'g', 'h'], 1), q('x', ['a', 'b', 'c', 'd'], 0)]);
  assert.notEqual(order.token, base.token, '同一組題號、試卷順序不同');
  const sig = await go(hintsWith('c:9'), [q('x', ['a', 'b', 'c', 'd'], 0), q('y', ['e', 'f', 'g', 'h'], 1)]);
  assert.notEqual(sig.token, base.token, '同一份試卷、准入憑證不同');
});

test('CUI-04／H2-N2：智慧混合題型不含中翻英／拼字 (正式政策)；CUI-05／H2-N3：智慧弱點只在限定字義、不含兩型', async () => {
  const mixed = cfgOf({ mode: 'mixed', types: [] });
  const m = await run({ cfg: mixed });
  assert.ok(['ready', 'short'].includes(m.kind), m.kind);
  assert.ok(m.built.questions.every(q => !['word-choice', 'spelling'].includes(q.type)));
  const weak = cfgOf({ mode: 'weakness', types: [], size: 10 });
  const only = SIDS.slice(0, 10);
  const w = await run({ cfg: weak, onlySenseIds: only });
  assert.ok(['ready', 'short'].includes(w.kind), w.kind);
  assert.ok(w.built.questions.every(q => only.includes(q.senseId) && !['word-choice', 'spelling'].includes(q.type)));
  const none = await run({ cfg: weak, onlySenseIds: [] });
  assert.equal(none.kind, 'no-weakness-scope');
});

test('CUI-06：學生端只帶弱點字義範圍 (沒有弱點字義 → 範圍、可用題型都是空的) → no-weakness-scope (不找全庫、不組卷)；弱點範圍缺少 → fail-closed', async () => {
  const weak = cfgOf({ mode: 'weakness', types: [], size: 10 });
  let calls = 0;
  const build = (...a) => { calls++; return B.buildQuiz(...a); };
  const empty = await run({ cfg: weak, onlySenseIds: [], scope: [], avail: B.availability([], { speech: true }), build });
  assert.equal(empty.kind, 'no-weakness-scope');
  assert.equal(calls, 0);
  /* 有弱點字義但都不在本次範圍 (學生端範圍已限定) → 同樣是 no-weakness-scope */
  const gone = await run({ cfg: weak, onlySenseIds: ['S-not-in-scope'], scope: [], avail: B.availability([], { speech: true }), build });
  assert.equal(gone.kind, 'no-weakness-scope');
  assert.equal(calls, 0);
  /* 弱點範圍缺少 (不是陣列) → 不當成空弱點，交由策略 fail-closed (不開始) */
  const missing = await run({ cfg: weak, onlySenseIds: null, build });
  assert.equal(missing.kind, 'unavailable');
  assert.equal(calls, 0);
  assert.equal(SM.canStart(empty, { acceptShort: true }), false);
});

test('H2-P4：智慧自選中翻英／拼字 → 每題都有本次准入憑證且簽章相同', async () => {
  for (const t of ['word-choice', 'spelling']) {
    const has = SIDS.filter(sid => bank.hasAuto(sid, t));
    const sc = H.scopeFrom(data, has);
    const cfg = cfgOf({ types: [t], size: 10 });
    const r = await SM.computeSmart({ data, cfg, scope: sc, avail: B.availability(sc, { speech: true }), entry: 'custom', seed: 'h2p4', asOf: NOW, speech: true, offline: false, strategy: S54, evidence: () => EV, stateVersion: 1 });
    assert.ok(['ready', 'short'].includes(r.kind), `${t} ${r.kind}`);
    assert.ok(r.built.questions.length > 0 && r.built.questions.every(q => q.type === t && r.res.hints.admit.get(q.questionId) === B.admissionSig(bank.autoCandidates(t, q.senseId).find(c => c.questionId === q.questionId))));
  }
});

test('跨日：asOf 與現在不同一天 → 預覽失效', () => {
  const t = Date.UTC(2026, 11, 17, 4);
  assert.equal(SM.sameDay(t, t + 3600000), true);
  assert.equal(SM.sameDay(t, t + 86400000), false);
});

test('結果摘要 (UI54-03)：組卷涵蓋與有效作答分開；配對題算 4 個字義；只用記憶體', async () => {
  const a = await run();
  const memo = SM.paperMemo(a, data);
  assert.equal(memo.questions, 20);
  const att = { questions: a.built.questions.slice(0, 15), answers: a.built.questions.slice(0, 15).map((q, i) => ({ value: i < 10 ? 0 : null })) };
  const s = SM.resultSummary(memo, att, data);
  assert.equal(s.covered.senses, memo.senses);
  assert.equal(s.answered.senses, 10);
  assert.ok(s.covered.groups.reinforce + s.covered.groups.explore + s.covered.groups.maintain + (s.covered.groups.other || 0) === s.covered.senses);
  const src = (await import('node:fs')).readFileSync(new URL('../../js/quiz/smart54.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|caches\.|qstore|setQz|saveDraft|newDraft/);
});
