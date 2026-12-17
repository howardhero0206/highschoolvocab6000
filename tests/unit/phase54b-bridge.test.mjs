/* 單元測試：Phase 5.4B 智慧選題 adapter 與正式組卷橋接 (js/quiz/strategy54.js、adapter54.js、builder.js candidateOrder)
   正式資料 data/ (題庫、字庫、政策、指紋) 原樣使用；學習紀錄以正式 buildQuiz＋scoring 產生，只在測試行程內，
   經正式 5.3 adapter53／diagnose53 (與 live53.evidenceNow 相同的純函式) 取得診斷與可信快照。
   I21 診斷等價、I22 可信曝露、I23 同信號組合／FSRS 唯讀、I25 範圍、I26／I27 預設與隔離、I28 去重、I29 可重現、
   I30 (單元層) 唯讀、X05 無提示時與 5.4A FINAL 逐位元相同、候選順序 fail-closed。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDiskFetch } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';
import { realModules, attemptOf, evidenceFrom, deepFreeze } from './helpers/p54b.mjs';

installDiskFetch();
const M = await realModules();
const { bank, B, D53 } = M;
const BASE = await import('../fixtures/phase5-4b-base/builder.js');
const S54 = await import('../../js/quiz/strategy54.js');
const A = await import('../../js/quiz/adaptive54.js');
const AD = await import('../../js/quiz/adapter54.js');
await M.D.loadData();
const data = M.D.getData();
const { index, rows: bankRows } = await H.enumerateBank();
const LEVELS = Object.keys(index.levels).map(Number);
await bank.loadBase();
await bank.loadTypes(index.types, LEVELS);
const groups = H.multiGroups(bankRows);
const NOW = Date.UTC(2026, 11, 16, 12);
const DAY = 86400000;

/* ---------- 學習紀錄 fixture：L1 字義 ---------- */
const NT = ['meaning-choice', 'word-choice', 'spelling'];
const L1 = H.levelScope(data, 1);
const rich = H.allScope(data).filter(x => NT.every(t => bank.hasAuto(x.s.senseId, t)));      // 各級別都有 (Derived 題型只涵蓋部分字義)
const pickEntries = (list, n, used) => { const out = []; for (const x of list) { if (used.has(x.e.entryId)) continue; used.add(x.e.entryId); out.push(x); if (out.length === n) break; } return out; };
const usedE = new Set();
const WEAK = pickEntries(rich, 6, usedE), STABLE = pickEntries(rich, 6, usedE), ONCE = pickEntries(rich, 3, usedE), UNANS = pickEntries(rich, 3, usedE), ABAND = pickEntries(rich, 3, usedE), VOID = pickEntries(rich, 2, usedE);
const sids = list => list.map(x => x.s.senseId);
function quizOf(scope, type, seed) {
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: [type], typesAuto: false, size: 'custom', customSize: scope.length });
  return B.buildQuiz({ data, cfg, scope, avail: B.availability(scope, { speech: true }), seed }).questions;
}
const results = [], attempts = [];
let n = 0;
const add = (scope, type, at, how, extra = {}) => { const { attempt, results: rs } = attemptOf(M, quizOf(scope, type, 'p54b-h-' + (n++)), { id: 'P54B-' + n, at, how, ...extra }); attempts.push(attempt); results.push(...rs); return { attempt, rs }; };
NT.forEach((t, i) => add(WEAK, t, NOW - (10 - i) * DAY, () => 'w'));
NT.forEach((t, i) => add(STABLE, t, NOW - (10 - i) * DAY, () => 'c'));
add(ONCE, 'meaning-choice', NOW - 2 * DAY, () => 'w');
const unans = add(UNANS, 'meaning-choice', NOW - 3 * DAY, () => 'u');
const aband = add(ABAND, 'meaning-choice', NOW - 4 * DAY, () => 'w', { status: 'abandoned' });
const vq = quizOf(VOID, 'meaning-choice', 'p54b-void');
const voided = attemptOf(M, vq, { id: 'P54B-V', at: NOW - 5 * DAY, how: () => 'w', voided: [{ questionId: vq[0].questionId, reason: 'revoked' }] });
attempts.push(voided.attempt); results.push(...voided.results);
/* 快照不符：結果列題號改成不存在的題號 */
const mm = add(H.scopeFrom(data, [STABLE[0].s.senseId]), 'word-choice', NOW - 6 * DAY, () => 'w');
results.find(r => r.attemptId === mm.attempt.attemptId).questionId += '-X';
const EV = deepFreeze(evidenceFrom(M, data, { results, attempts, asOf: NOW }));
const evidence = () => EV;
const SCOPE1 = H.scopeFrom(data, [...sids(WEAK), ...sids(STABLE), ...sids(ONCE), ...sids(UNANS), ...sids(ABAND), ...sids(VOID)].concat(L1.slice(0, 40).map(x => x.s.senseId)));

const cfgOf = (types, size = 10, extra = {}) => B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types, typesAuto: false, size: [10, 20, 30, 50].includes(size) ? size : 'custom', customSize: size, ...extra });
async function adaptive(o = {}) {
  const cfg = o.cfg || cfgOf(o.types || ['meaning-choice', 'word-choice']);
  const scope = o.scope || SCOPE1;
  const avail = B.availability(scope, { speech: o.speech !== false, difficulty: cfg.difficulty });
  return S54.adaptivePlan({ entry: 'custom', strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed: 'p54b-s1', asOf: NOW, speech: true, evidence, ...o, cfg, scope, avail: o.avail || avail });
}
const buildWith = (r, { cfg, scope, seed = 'p54b-s1', trace } = {}) => B.buildQuiz({ data, cfg, scope, avail: B.availability(scope, { speech: true, difficulty: cfg.difficulty }), seed, ...r.hints, trace });

test('前置：學習紀錄 fixture 經正式 5.3 管線 (弱、穩定、單次錯、未作答、放棄、作廢、快照不符)', () => {
  const sense = sid => EV.diag.senses.find(d => d.senseId === sid);
  WEAK.forEach(x => assert.equal(sense(x.s.senseId).obs.state, 'weak', x.s.senseId));
  STABLE.forEach(x => assert.equal(sense(x.s.senseId).obs.state, 'stable', x.s.senseId));
  ONCE.forEach(x => assert.deepEqual([sense(x.s.senseId).obs.enough, sense(x.s.senseId).obs.latest], [false, 'wrong']));
  UNANS.forEach(x => assert.equal(sense(x.s.senseId).obs.n, 0, '未作答不作診斷證據'));
  ABAND.forEach(x => assert.equal(sense(x.s.senseId).obs.n, 0, '放棄測驗不作證據'));
  assert.equal(EV.quality.abandoned, ABAND.length);
  assert.ok(EV.rows.some(r => r.snapshotStatus === 'voided') && EV.rows.some(r => r.snapshotStatus === 'mismatch-question'));
});

test('I21 5.3 診斷等價：模型字義的 obs／signals／index／due 與 diagnose53 逐項相同；門檻 30 天、3/2、10/3/5、Q/R/S 權重不變', () => {
  assert.deepEqual([D53.DIAG.days, D53.DIAG.sense.questions, D53.DIAG.sense.attempts, D53.DIAG.type.questions, D53.DIAG.type.attempts, D53.DIAG.type.senses, D53.DIAG.weak, D53.DIAG.stable, D53.DIAG.weights.Q, D53.DIAG.weights.R, D53.DIAG.weights.S],
    [30, 3, 2, 10, 3, 5, 0.6, 0.8, 0.6, 0.3, 0.1]);
  const ids = new Set(EV.catalog.map(x => x.senseId));
  const sc = AD.scopeOf(SCOPE1, EV.diag, ids);
  const byId = new Map(EV.diag.senses.map(d => [d.senseId, d]));
  assert.equal(sc.length, SCOPE1.length);
  for (const x of sc) {
    const d = byId.get(x.senseId);
    assert.deepEqual({ enough: x.obs.enough, state: x.obs.state, latest: x.obs.latest, signals: x.signals, index: x.index, due: x.due, ceec: x.ceecLevel, entry: x.entryId },
      { enough: d.obs.enough, state: d.obs.state, latest: d.obs.latest, signals: d.signals, index: d.index, due: d.due, ceec: d.ceecLevel, entry: d.entryId }, x.senseId);
  }
  /* 診斷沒有的字義＝證據不足 (不填假 Q／指數)；不在字庫＝停用 */
  const fake = [{ s: { senseId: 'CEEC108-L1-9999-S001', ceecLevel: 1 }, e: { entryId: 'CEEC108-L1-9999' } }];
  assert.deepEqual(AD.scopeOf(fake, EV.diag, ids)[0], { senseId: 'CEEC108-L1-9999-S001', entryId: 'CEEC108-L1-9999', active: false, ceecLevel: 1, obs: { enough: false, state: 'insufficient', latest: null }, signals: [], index: null, due: false });
  const lw = AD.latestWrongTypeOf(EV.diag, EV.rows);
  WEAK.forEach(x => assert.equal(lw[x.s.senseId], 'spelling', '最近一次有效答錯題型'));
  ONCE.forEach(x => assert.equal(lw[x.s.senseId], 'meaning-choice'));
  UNANS.forEach(x => assert.equal(lw[x.s.senseId], undefined, '未作答不算答錯'));
  ABAND.forEach(x => assert.equal(lw[x.s.senseId], undefined, '放棄測驗不算'));
  assert.deepEqual(AD.typeObservationsOf(EV.diag), Object.fromEntries(EV.diag.types.map(t => [t.type, { enough: t.obs.enough, state: t.obs.state }])));
});

test('I21／D-1 聽力：聽力題答錯不作字義答錯題型 (latestWrongType)，與 5.3 字義證據相同', () => {
  const sc = H.scopeFrom(data, sids(rich.filter(x => bank.hasAuto(x.s.senseId, 'listening')).slice(0, 2)));
  const { attempt, results: rs } = attemptOf(M, quizOf(sc, 'listening', 'p54b-l'), { id: 'P54B-L', at: NOW - DAY, how: () => 'w' });
  const ev = evidenceFrom(M, data, { results: rs, attempts: [attempt], asOf: NOW });
  assert.deepEqual(AD.latestWrongTypeOf(ev.diag, ev.rows), {});
  assert.ok(Object.keys(AD.seenSenseTypesOf(ev.rows, NOW)).length === sc.length, '聽力題仍算已見題 (只用於避免重複)');
});

test('I22 可信曝露：只用已交卷且與快照一致、未作廢的題目；未作答算已見題；放棄／作廢／快照不符／缺題號不算', () => {
  const ex = AD.exposuresOf(EV.rows);
  const ids = new Set(ex.map(e => e.id));
  unans.rs.forEach(r => assert.ok(ids.has(r.questionId), '未作答＝已見題'));
  aband.rs.forEach(r => assert.ok(!ids.has(r.questionId), '放棄測驗不算'));
  assert.ok(!ids.has(voided.attempt.questions[0].questionId), '作廢題不算');
  assert.ok(ids.has(voided.attempt.questions[1].questionId), '同份測驗其他題照算');
  assert.ok(![...ids].some(id => id.endsWith('-X')), '快照不符不算');
  assert.equal(ex.length, EV.rows.filter(r => r.snapshotStatus === 'ok').length);
  assert.ok(ex.every(e => e.verified === true && e.submitted === true && e.voided === false));
  /* 列的欄位缺少或狀態不對 → 不算 */
  const ok = EV.rows.find(r => r.snapshotStatus === 'ok');
  for (const bad of [{ questionId: null }, { snapshotStatus: 'no-attempt' }, { attemptKnown: false }, { voided: true }, { abandoned: true }, { submitted: false }, { at: NaN }])
    assert.equal(AD.trustedExposureRow({ ...ok, ...bad }), false, JSON.stringify(bad));
  /* 未作答只影響輪替 (曝露)，不改 5.3 診斷證據定義 */
  UNANS.forEach(x => assert.equal(EV.diag.senses.find(d => d.senseId === x.s.senseId).obs.n, 0));
});

test('I23 同信號組合：不同 signals 不直接比較指數；指數未知保持 null (不當 0)；FSRS 只讀 (到期只來自 5.3 目錄)', async () => {
  const r = await adaptive();
  assert.equal(r.status, 'strategy-ready');
  for (const sid of r.plan.senseOrder) {
    const d = EV.diag.senses.find(x => x.senseId === sid);
    assert.equal(r.plan.reasons[sid].index, d.index, sid);
    assert.deepEqual(r.plan.reasons[sid].signals, d.signals);
  }
  assert.ok(r.plan.senseOrder.some(sid => r.plan.reasons[sid].index === null), '有未知指數的字義');
  /* 到期 (FSRS 唯讀)：目錄 due 由 srs.getState／isAvailable 讀取，adapter 只照抄 */
  const dueSid = STABLE[1].s.senseId;
  const ev2 = evidenceFrom(M, data, { results, attempts, asOf: NOW, acc: { state: sid => (sid === dueSid ? { mem: { s: 1, d: 5 }, status: 'review' } : null), isAvailable: () => true, retrievability: () => 0.5 } });
  const sc = AD.scopeOf(SCOPE1, ev2.diag, new Set(ev2.catalog.map(x => x.senseId)));
  assert.equal(sc.find(x => x.senseId === dueSid).due, true);
  assert.equal(sc.filter(x => x.due).length, 1);
});

test('I26／I27 預設與隔離：未主動啟用、考試、錯題重測、學習計畫、未確認 → 交回原流程，完全不讀學習歷史', async () => {
  let calls = 0;
  const spy = () => { calls++; return EV; };
  const cases = [
    [{ strategy: undefined }, 'delegate-legacy'], [{ strategy: 'legacy' }, 'delegate-legacy'], [{ cfg: cfgOf(['meaning-choice'], 10, { style: 'exam' }) }, 'delegate-legacy'],
    [{ entry: 'retest', onlySenseIds: sids(WEAK) }, 'delegate-retest'], [{ entry: 'plan', onlySenseIds: sids(WEAK) }, 'delegate-plan'],
    [{ confirmed: false }, 'confirm-required'], [{ entry: 'weakness' }, 'missing-restricted-scope'], [{ entry: 'nope' }, 'invalid'], [{ asOf: undefined }, 'invalid'],
    [{ handoff: true, cfg: cfgOf(['gsat-mock']) }, 'invalid-handoff'],
  ];
  for (const [o, want] of cases) {
    const r = await adaptive({ ...o, evidence: spy, ...(o.strategy === undefined && 'strategy' in o ? { strategy: undefined } : {}) });
    assert.equal(r.status, want, JSON.stringify(o).slice(0, 80));
    assert.equal(r.hints, null);
    assert.equal(r.delegated, want.startsWith('delegate-'));
  }
  assert.equal(calls, 0, '交回原流程的情況不讀學習歷史');
  const r = await adaptive({ evidence: spy });
  assert.equal(r.status, 'strategy-ready');
  assert.equal(calls, 1, '主動啟用時只讀一次');
  /* 預設 strategy＝legacy (不傳 strategy) */
  const d = await S54.adaptivePlan({ entry: 'custom', confirmed: true, cfg: cfgOf(['meaning-choice']), scope: SCOPE1, avail: B.availability(SCOPE1, { speech: true }), seed: 's', asOf: NOW, evidence: spy });
  assert.equal(d.status, 'delegate-legacy');
  assert.equal(calls, 1);
});

test('I27 無法取得診斷 → diagnosis-unavailable (不靜默改用其他策略)；題庫未載入 → types-not-loaded', async () => {
  for (const ev of [() => null, () => ({ rows: [], catalog: [] }), () => ({ diag: EV.diag, rows: null, catalog: [] })]) {
    const r = await adaptive({ evidence: ev });
    assert.equal(r.status, 'diagnosis-unavailable');
    assert.equal(r.hints, null);
  }
});

test('I24 字義排序：5:3:2 前綴 (加強／探索／維持)；6:3:1 題型偏好只在選定且有合法候選的題型內', async () => {
  const sc = H.scopeFrom(data, [...sids(WEAK), ...sids(STABLE), ...sids(ONCE), ...sids(pickEntries(rich, 10, new Set(usedE)))]);
  const r = await adaptive({ scope: sc, types: NT });
  assert.equal(r.status, 'strategy-ready');
  assert.deepEqual(r.plan.prefixMix, { reinforce: 5, explore: 3, maintain: 2 });
  assert.deepEqual(r.plan.senseOrder.slice(0, 10).map(s => r.plan.reasons[s].bucket), ['reinforce', 'explore', 'reinforce', 'maintain', 'reinforce', 'explore', 'reinforce', 'explore', 'maintain', 'reinforce']);
  for (const sid of r.plan.senseOrder) assert.ok(NT.includes(r.plan.preferType[sid]), sid);
  /* 弱字義最近答錯題型 spelling (6 分) */
  WEAK.forEach(x => assert.equal(r.plan.preferType[x.s.senseId], 'spelling'));
  /* 學生沒選 spelling → 偏好不擴大題型 */
  const r2 = await adaptive({ scope: sc, types: ['meaning-choice', 'word-choice'] });
  WEAK.forEach(x => assert.ok(['meaning-choice', 'word-choice'].includes(r2.plan.preferType[x.s.senseId])));
});

test('I24 正式組卷：智慧提示只排序已核對候選；題型配額與一般練習相同 (偏好不覆寫配額)；每題通過正式閘門', async () => {
  const scope = H.levelScope(data, 2);
  for (const k of [0, 1, 2, 3, 4]) {
    const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed', size: 30 });
    const avail = B.availability(scope, { speech: true });
    const seed = 'p54b-mix-' + k;
    const r = await S54.adaptivePlan({ entry: 'mixed', strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed, asOf: NOW, speech: true, evidence });
    assert.equal(r.status, 'strategy-ready');
    const smart = B.buildQuiz({ data, cfg, scope, avail, seed, ...r.hints });
    const plain = B.buildQuiz({ data, cfg, scope, avail, seed });
    const by = b => b.questions.reduce((m, q) => { m[q.type] = (m[q.type] || 0) + 1; return m; }, {});
    assert.deepEqual(by(smart), by(plain), seed + ' 題型配額相同');
    assert.equal(smart.questions.length, plain.questions.length);
    const ids = new Set(scope.map(x => x.s.senseId));
    const ctx = B.contextOf(cfg);
    for (const q of smart.questions) {
      const senses = q.type === 'matching' ? q.pairs.map(p => p.senseId) : [q.senseId];
      assert.ok(senses.every(s => ids.has(s)), '範圍內');
      assert.ok(bank.questionAllowed(q.type, q.questionId, ctx), '情境政策');
      if (q.type !== 'matching' && q.type !== 'gsat-mock') {
        const src = bank.questionById(q.questionId);
        assert.ok(src && bank.usable(src), 'usable ' + q.questionId);
        if (S54.isDerived(src)) assert.ok(bank.fingerprintOf(q.questionId), '指紋');
        const ord = r.hints.candidateOrder.get(q.type + '|' + q.senseId);
        assert.ok(Array.isArray(ord) && ord.includes(q.questionId), '入選題在策略候選順序內');
      }
    }
  }
});

test('I25 範圍：只用 scopeSenses 範圍 (官方級別、熟悉度、單字本) 與弱點選取交集；不擴大；級別用官方 CEEC 級別', async () => {
  const ctxOf = (o = {}) => ({ base: null, level: () => null, entryFav: () => false, senseFav: () => false, wrong: new Set(), due: new Set(), leech: new Set(), list: null, ...o });
  const pool = rich.filter(x => !usedE.has(x.e.entryId)).slice(0, 30);
  const fam = new Set(sids(pool.slice(0, 12)));
  const cases = [
    /* 官方級別 (字庫篩選 base：只有 L3 詞條) */
    [cfgOf(NT, 20, { source: 'library' }), ctxOf({ base: new Map(data.entries.filter(e => e.ceecLevel === 3).map(e => [e.entryId, null])) })],
    /* 熟悉度 (學生自評 3) */
    [cfgOf(NT, 20, { levels: [3] }), ctxOf({ level: sid => (fam.has(sid) ? 3 : null) })],
    /* 自訂單字本 */
    [cfgOf(NT, 20, { source: 'list', listId: 'L1' }), ctxOf({ list: new Set(sids(pool.slice(12, 25))) })],
  ];
  for (const [cfg, ctx] of cases) {
    const scopeL = B.scopeSenses(data, cfg, ctx);
    assert.ok(scopeL.length > 0, cfg.source + ' 範圍');
    const r = await adaptive({ cfg, scope: scopeL, types: NT });
    assert.equal(r.status, 'strategy-ready');
    const ids = new Set(scopeL.map(x => x.s.senseId));
    assert.ok(r.plan.senseOrder.length > 0 && r.plan.senseOrder.every(s => ids.has(s)), '只排序範圍內字義');
    assert.equal(r.info.scope, scopeL.length);
    const sc = AD.scopeOf(scopeL, EV.diag, new Set(EV.catalog.map(x => x.senseId)));
    assert.ok(sc.every((x, i) => x.ceecLevel === scopeL[i].s.ceecLevel), '官方級別');
  }
  /* 弱點：只在既有弱點選取 ∩ 範圍；onlyOrdered */
  const pick = [...sids(WEAK).slice(0, 3), ...sids(STABLE).slice(0, 2), 'CEEC108-L6-9999-S001'];
  const w = await adaptive({ entry: 'weakness', onlySenseIds: pick, cfg: B.sanitizeConfig({ ...B.defaultConfig(), mode: 'weakness', size: 'custom', customSize: 10 }) });
  assert.equal(w.status, 'strategy-ready');
  assert.deepEqual([...w.plan.senseOrder].sort(), pick.slice(0, 5).sort());
  assert.equal(w.hints.onlyOrdered, true);
  const cfgW = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'weakness', size: 'custom', customSize: 10 });
  const qz = B.buildQuiz({ data, cfg: cfgW, scope: SCOPE1, avail: B.availability(SCOPE1, { speech: true }), seed: 'p54b-s1', ...w.hints });
  assert.ok(qz.questions.length > 0 && qz.questions.every(q => (q.type === 'matching' ? q.pairs.map(p => p.senseId) : [q.senseId]).every(s => pick.includes(s))));
  const none = await adaptive({ entry: 'weakness', onlySenseIds: ['CEEC108-L6-9999-S001'] });
  assert.equal(none.status, 'no-weakness-scope');
});

test('I25 指定題型：學生選的題型有一種沒有合法候選 → reconfirm-types (不靜默拿掉)', async () => {
  const sc = H.scopeFrom(data, sids(WEAK));
  const missing = index.types.find(t => t !== 'gsat-mock' && t !== 'matching' && sc.every(x => !bank.hasAuto(x.s.senseId, t)));
  assert.ok(missing, '有範圍內沒有題目的題型');
  const r = await adaptive({ scope: sc, types: ['meaning-choice', missing] });
  assert.equal(r.status, 'reconfirm-types');
  assert.deepEqual(r.plan.unavailableTypes, [missing]);
  assert.equal(r.hints, null);
});

test('I28 去重：智慧組卷不重複題號、字義、題幹；同詞條軟避免；不同級別的同形字不合併 (正式字庫沒有跨級同形詞條)', async () => {
  const scope = H.levelScope(data, 1).concat(H.levelScope(data, 4));
  for (const k of [0, 1, 2]) {
    const cfg = cfgOf(['meaning-choice', 'word-choice', 'cloze-choice', 'spelling'], 50);
    const r = await adaptive({ cfg, scope, seed: 'p54b-d-' + k });
    const qz = buildWith(r, { cfg, scope, seed: 'p54b-d-' + k });
    const qids = qz.questions.map(q => q.questionId), senses = qz.questions.map(q => q.senseId);
    assert.equal(new Set(qids).size, qids.length);
    assert.equal(new Set(senses).size, senses.length);
    const stems = qz.questions.flatMap(q => B.stemKeys(q, data));
    assert.equal(new Set(stems).size, stems.length, '題幹不重複');
  }
  const byWord = new Map();
  data.entries.forEach(e => { const w = e.headword.toLowerCase(); byWord.set(w, (byWord.get(w) || new Set()).add(e.ceecLevel)); });
  assert.equal([...byWord.values()].filter(s => s.size > 1).length, 0, '正式字庫沒有跨級同形詞條 (動態檢查)');
  const m = A.plan({ entry: 'custom', types: ['cloze-choice'], policy: S54.livePolicy(), confirmed: true, style: 'practice', strategy: 'adaptive', asOf: NOW, seed: 'x', size: 10, speech: true, offline: false,
    scope: [{ senseId: 'A1', entryId: 'E-L1', active: true, ceecLevel: 1, obs: { enough: false, state: 'insufficient', latest: null }, signals: [] }, { senseId: 'A4', entryId: 'E-L4', active: true, ceecLevel: 4, obs: { enough: false, state: 'insufficient', latest: null }, signals: [] }],
    candidates: ['A1', 'A4'].map(s => ({ id: 'Q' + s, senseId: s, type: 'cloze-choice', origin: 'authored', verified: true, reviewed: true, active: true, held: false, revoked: false, available: true, downloaded: true })) });
  assert.deepEqual([...m.senseOrder].sort(), ['A1', 'A4'], '同形不同級別字義各自保留');
});

test('I29 可重現：同 seed／asOf／範圍／政策／資料 → 輸出逐位元相同；輸入順序反轉不變；不同 seed 只改同分決勝', async () => {
  const a = await adaptive(), b = await adaptive();
  assert.deepEqual(a, b);
  const rev = await adaptive({ scope: SCOPE1.slice().reverse() });
  assert.deepEqual(rev.plan, a.plan);
  const c = await adaptive({ seed: 'p54b-s2' });
  assert.deepEqual([...c.plan.senseOrder].sort(), [...a.plan.senseOrder].sort());
  assert.deepEqual(c.plan.counts, a.plan.counts);
  const qa = buildWith(a, { cfg: cfgOf(['meaning-choice', 'word-choice']), scope: SCOPE1 }), qb = buildWith(b, { cfg: cfgOf(['meaning-choice', 'word-choice']), scope: SCOPE1 });
  assert.deepEqual(qa, qb);
  /* 原始碼不用 Math.random／目前時間 */
  const { readFileSync } = await import('node:fs');
  for (const f of ['js/quiz/adaptive54.js', 'js/quiz/adapter54.js', 'js/quiz/strategy54.js']) {
    const src = readFileSync(new URL('../../' + f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!/Math\.random|Date\.now|new Date\(|performance\.now/.test(src), f);
  }
});

test('I30 (單元層) 唯讀：學習紀錄、診斷、字庫目錄、範圍深層凍結後仍可計算；輸出提示是複本', async () => {
  const scope = deepFreeze(H.scopeFrom(data, sids(WEAK).concat(sids(STABLE))).map(x => ({ s: { senseId: x.s.senseId, ceecLevel: x.s.ceecLevel }, e: { entryId: x.e.entryId } })));
  const r = await adaptive({ scope });
  assert.equal(r.status, 'strategy-ready');
  r.hints.senseOrder.push('X');
  assert.ok(!r.plan.senseOrder.includes('X'));
});

test('候選旗標正式對應：全庫已載入候選中正式閘門可用的題目，模型不誤擋 (只因政策、範圍、語音)；Derived 內容指紋全部一致', async () => {
  const scope = H.allScope(data);
  const ids = new Set(EV.catalog.map(x => x.senseId));
  const types = index.types.filter(t => t !== 'gsat-mock');
  const c = await S54.candidatesFor({ scope, types, activeIds: ids });
  assert.deepEqual(c.notLoaded, []);
  const ordinary = c.candidates.filter(d => d.type !== 'matching');
  assert.equal(ordinary.length, bankRows.filter(r => r.type !== 'matching' && r.type !== 'gsat-mock').length, '全部普通候選都有描述');
  const derived = c.candidates.filter(d => d.origin === 'derived');
  assert.equal(derived.length, Object.keys(index.fingerprints).length);
  assert.ok(derived.every(d => d.fingerprint && d.fingerprint === d.currentFingerprint), 'Derived 內容指紋＝核心索引指紋');
  for (const ctx of ['custom', 'mixed']) {
    const out = A.plan({ entry: ctx, types, policy: S54.livePolicy(), confirmed: true, style: 'practice', strategy: 'adaptive', asOf: NOW, seed: 'all', size: 200, speech: true, offline: false,
      scope: AD.scopeOf(scope, EV.diag, ids), candidates: c.candidates, exposures: [] });
    const allowed = c.candidates.filter(d => bank.questionAllowed(d.type, d.id, ctx));
    const blocked = Object.entries(out.blocked).filter(([k]) => k !== 'policy' && k !== 'scope');
    assert.deepEqual(blocked, [], ctx + ' 除政策、配對範圍外沒有其他擋下原因 ' + JSON.stringify(out.blocked));
    assert.equal((out.blocked.policy || 0), c.candidates.length - allowed.length, ctx + ' 政策擋下數＝bank.questionAllowed 擋下數');
    assert.equal(out.counts.candidateRows + (out.blocked.scope || 0), allowed.length);
  }
});

test('Derived 內容指紋不符 (同題號不同內容) → 模型以 fingerprint 擋下，不入策略順序', async () => {
  const sc = H.scopeFrom(data, sids(WEAK));
  const ids = new Set(EV.catalog.map(x => x.senseId));
  const c = await S54.candidatesFor({ scope: sc, types: NT, activeIds: ids, fpFn: async () => 'deadbeefdeadbeef' });
  const derived = c.candidates.filter(d => d.origin === 'derived');
  assert.ok(derived.length > 0);
  const out = A.plan({ entry: 'custom', types: NT, policy: S54.livePolicy(), confirmed: true, style: 'practice', strategy: 'adaptive', asOf: NOW, seed: 'fp', size: 10, speech: true, offline: false,
    scope: AD.scopeOf(sc, EV.diag, ids), candidates: c.candidates });
  assert.equal(out.blocked.fingerprint, derived.length);
  assert.ok(Object.values(out.candidateOrder).flat().every(id => !derived.some(d => d.id === id)));
});

test('政策等價：模型 policyAllowed 與正式 bank.questionAllowed 對全部題型、情境、已載入題號一致', () => {
  const pol = S54.livePolicy();
  const qids = ['new', ...bankRows.map(r => r.questionId)];
  for (const t of index.types) for (const ctx of ['custom', 'mixed', 'plan']) for (const id of qids.filter((_, i) => i % 7 === 0).concat(pol.types.matching.allContextsQuestionIds))
    assert.equal(A.policyAllowed(pol, t, id, ctx), bank.questionAllowed(t, id, ctx), t + '/' + ctx + '/' + id);
});

test('X05 回歸：沒有智慧提示時 buildQuiz 與 5.4A FINAL (dca21bf 凍結副本) 逐位元相同 (含 trace)', () => {
  const configs = [];
  groups.slice(0, 40).forEach(g => configs.push({ scope: H.scopeFrom(data, [g.senseId]), cfg: H.cfgFor(B, g.type, 'custom', 10) }));
  configs.push({ scope: H.levelScope(data, 1), cfg: B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed', size: 50 }) });
  configs.push({ scope: H.levelScope(data, 5), cfg: B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: index.types.slice(), size: 50, style: 'exam' }) });
  configs.push({ scope: SCOPE1, cfg: cfgOf(['meaning-choice', 'word-choice']), extra: { senseOrder: sids(WEAK), preferType: new Map(sids(WEAK).map(s => [s, 'word-choice'])), onlyOrdered: true } });
  configs.push({ scope: SCOPE1, cfg: B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed', size: 20 }), extra: { typeContext: 'plan', senseOrder: sids(STABLE), onlyOrdered: true } });
  let n = 0;
  for (const c of configs) {
    const avail = B.availability(c.scope, { speech: true });
    for (const k of [0, 1, 2, 3, 4]) {
      const seed = H.SEEDS_A01[k * 7];
      const t1 = [], t2 = [];
      const a = B.buildQuiz({ data, cfg: c.cfg, scope: c.scope, avail, seed, ...(c.extra || {}), trace: t1 });
      const b = BASE.buildQuiz({ data, cfg: c.cfg, scope: c.scope, avail, seed, ...(c.extra || {}), trace: t2 });
      assert.equal(JSON.stringify(a), JSON.stringify(b), seed);
      assert.equal(JSON.stringify(t1), JSON.stringify(t2));
      assert.equal(a.admission, undefined, '一般選題不回報准入 (F54B-01 檢查不執行)');
      /* F54B-01：空的 candidateOrder 也是智慧選題提示 → 沒有准入憑證，一律不出 (不再等於一般選題) */
      const e = B.buildQuiz({ data, cfg: c.cfg, scope: c.scope, avail, seed, ...(c.extra || {}), candidateOrder: new Map() });
      assert.equal(e.questions.length, 0, '只有候選順序沒有准入憑證＝fail-closed');
      n++;
    }
  }
  assert.ok(n >= 200);
});

test('候選順序 (正式多候選組)：只依序試列出的候選；列出的都不能用就不出 (不回到未列出的候選)；preferQuestion 只在順序內優先', () => {
  for (const g of groups.slice(0, 30)) {
    const scope = H.scopeFrom(data, [g.senseId]);
    const cfg = H.cfgFor(B, g.type, 'custom', 10);
    const avail = B.availability(scope, { speech: true });
    const key = g.type + '|' + g.senseId;
    const ids = g.rows.map(r => r.questionId);
    /* F54B-01：智慧選題提示必須附准入憑證 (與 strategy54 相同的簽章) */
    const admit = new Map(ids.map(id => [id, B.admissionSig(bank.questionById(id))]));
    for (const k of [0, 1, 2, 3]) {
      const seed = H.SEEDS_A01[k];
      const pick = ord => B.buildQuiz({ data, cfg, scope, avail, seed, candidateOrder: new Map([[key, ord]]), admit }).questions.map(q => q.questionId);
      assert.deepEqual(pick(ids.slice().reverse()), [ids[ids.length - 1]], key + ' 依策略順序');
      assert.deepEqual(pick([ids[0]]), [ids[0]]);
      assert.deepEqual(pick(['Q-NOT-A-CANDIDATE']), [], key + ' fail-closed');
      const t = [];
      B.buildQuiz({ data, cfg, scope, avail, seed, candidateOrder: new Map([[key, ids.slice().reverse()]]), admit, trace: t });
      assert.ok(t.some(x => x.stage === 'make' && x.via === 'strategy'));
      /* F54B-02 C：智慧選題模式的 preferQuestion 只在策略核准的順序內優先 (順序外的偏好題號不選，改依順序) */
      const pq = ord => B.buildQuiz({ data, cfg, scope, avail, seed, candidateOrder: new Map([[key, ord]]), admit, preferQuestion: new Map([[g.senseId, [ids[0]]]]) }).questions.map(q => q.questionId);
      assert.deepEqual(pq([ids[1], ids[0]]), [ids[0]], 'D54-3 preferQuestion 在策略順序內優先');
      assert.deepEqual(pq([ids[1]]), [ids[1]], 'F54B-02 順序外的 preferQuestion 不得選入');
    }
  }
});

test('X01 相容：智慧提示可讓 5.4A 的多候選組每個候選都出題 (曝露輪替)', async () => {
  for (const g of groups.slice(0, 20)) {
    const scope = H.scopeFrom(data, [g.senseId]);
    const cfg = H.cfgFor(B, g.type, 'custom', 10);
    const seen = new Set();
    let ex = [];
    for (let i = 0; i < g.rows.length; i++) {
      const rows = ex.map((id, k) => ({ resultId: 'R' + k, senseId: g.senseId, questionId: id, type: g.type, at: NOW - 1000 + k, outcome: 'correct', snapshotStatus: 'ok', attemptKnown: true, trusted: true, submitted: true, voided: false }));
      const ev = { ...EV, rows: EV.rows.concat(rows) };
      const r = await adaptive({ cfg, scope, types: [g.type], evidence: () => ev });
      assert.equal(r.status, 'strategy-ready', g.key);
      const q = buildWith(r, { cfg, scope }).questions[0];
      seen.add(q.questionId);
      ex = ex.concat([q.questionId]);
    }
    assert.equal(seen.size, g.rows.length, g.key + ' 每個候選依序出現 (未曝露優先)');
  }
});

test('T72 matching consumes all four senses (正式組卷)：固定配對題一題用掉 4 個字義；配對題池維持原規則', async () => {
  const mq = bank.matchingSets()[0];
  const scope = H.scopeFrom(data, mq.pairs.map(p => p.senseId));
  const cfg = cfgOf(['matching'], 10);
  const r = await adaptive({ cfg, scope, types: ['matching'] });
  assert.equal(r.status, 'strategy-ready');
  assert.equal(r.hints.candidateOrder.size, 0, '配對題不帶候選順序');
  const qz = buildWith(r, { cfg, scope });
  assert.equal(qz.questions.length, 1);
  assert.equal(new Set(qz.questions[0].pairs.map(p => p.senseId)).size, 4);
  assert.equal(JSON.stringify(qz.questions), JSON.stringify(B.buildQuiz({ data, cfg, scope, avail: B.availability(scope, { speech: true }), seed: 'p54b-s1', senseOrder: r.hints.senseOrder }).questions), '與只給字義順序相同');
});

test('T73 capacity shortfall explicit (正式組卷)：合法題目不足時實際題數少於所選題數，不以重複或非法題補足', async () => {
  const g = groups.find(x => x.type === 'cloze-choice') || groups[0];
  const scope = H.scopeFrom(data, [g.senseId]);
  const cfg = H.cfgFor(B, g.type, 'custom', 10);
  const r = await adaptive({ cfg, scope, types: [g.type] });
  const qz = buildWith(r, { cfg, scope });
  assert.equal(qz.questions.length, 1);
  assert.equal(B.sizeOf(cfg) - qz.questions.length, 9);
});
/* 離線／未載入、語音、難度、題幹碰撞 (T69～T71) 見 tests/unit/phase54b-fixtures.test.mjs (另一個行程，只載入部分級別) */
