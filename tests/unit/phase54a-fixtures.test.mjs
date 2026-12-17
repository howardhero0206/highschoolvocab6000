/* 單元測試：Phase 5.4A 候選替代的合法判定 (Addendum §2.3、T-A06／T-A07／T-A09／T-A14／T-A17；X08、X09、X14；I12、I13、I15)
   以暫存題庫 (只在測試行程內，正式 data/quiz 不變) 在真實字義上加入額外候選：
     ALT    ：[原題, 合法第二候選]                     → 本機拒絕原題時第二候選可出 (D54-7)
     INVAL  ：[驗證失敗候選, 原題]                     → 只出原題
     HELD   ：[未核准 (pending) 候選, 原題]            → 只出原題
     STEM   ：[題幹與 PART 相同的候選, 原題]           → PART 先出時改選原題 (題幹硬去重)
     GROUP  ：[dedupeGroup 與 PART 相同的候選, 原題]   → PART 先出時改選原題
     ALLCOL ：[題幹撞 PART, dedupeGroup 撞 PART]       → PART 先出時此字義此題型不出
     DUP    ：[原題, 同題號不同內容]                   → 兩者都不可用並記錄 (I13)
     NOFP   ：Derived 英翻中題，索引指紋表刪除這題     → 不出 (只會收緊的指紋防護)
   字義由題庫動態挑選 (L1 例句選擇題只有一題的字義)，不寫死題號。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';

const read = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const idx = read('data/quiz/index.json');
const cc = read('data/quiz/L1/cloze-choice.json');
const mc = read('data/quiz/L1/meaning-choice.json');
const count = new Map();
cc.questions.forEach(q => count.set(q.senseId, (count.get(q.senseId) || 0) + 1));
const entries = new Set();
const pickSenses = [];
for (const q of cc.questions) {
  if (count.get(q.senseId) !== 1 || entries.has(q.entryId)) continue;
  entries.add(q.entryId); pickSenses.push(q);
  if (pickSenses.length === 8) break;
}
const [A0, I0, HD0, S0, G0, X0, P0, K0] = pickSenses;
const alt = (q, code, extra) => ({ ...q, questionId: q.questionId.replace(/CC\d+$/, code), ...extra });
const ID = {
  ALT: [A0.questionId, alt(A0, 'CC91').questionId],
  INVAL: [alt(I0, 'CC92').questionId, I0.questionId],
  HELD: [alt(HD0, 'CC93').questionId, HD0.questionId],
  STEM: [alt(S0, 'CC94').questionId, S0.questionId],
  GROUP: [alt(G0, 'CC95').questionId, G0.questionId],
  ALLCOL: [X0.questionId, alt(X0, 'CC96').questionId],
  PART: P0.questionId, DUP: K0.questionId,
};
const extra = {
  ALT: alt(A0, 'CC91', { questionText: 'The fixture sentence for the _____ alternate candidate.', dedupeGroup: A0.dedupeGroup + '-FX91' }),
  INVAL: alt(I0, 'CC92', { questionText: 'Invalid fixture _____ sentence.', dedupeGroup: I0.dedupeGroup + '-FX92', validationStatus: 'failed' }),
  HELD: alt(HD0, 'CC93', { questionText: 'Held fixture _____ sentence.', dedupeGroup: HD0.dedupeGroup + '-FX93', reviewStatus: 'pending' }),
  STEM: alt(S0, 'CC94', { questionText: P0.questionText, dedupeGroup: S0.dedupeGroup + '-FX94' }),
  GROUP: alt(G0, 'CC95', { questionText: 'Group fixture _____ sentence.', dedupeGroup: P0.dedupeGroup }),
  ALLCOL: alt(X0, 'CC96', { questionText: 'All collide fixture _____ sentence.', dedupeGroup: P0.dedupeGroup }),
  DUP: { ...K0, questionText: 'Duplicate id with different content _____.', dedupeGroup: K0.dedupeGroup + '-FX97' },
};
const qs = [];
for (const q of cc.questions) {
  if (q === I0) qs.push(extra.INVAL);
  if (q === HD0) qs.push(extra.HELD);
  if (q === S0) qs.push(extra.STEM);
  if (q === G0) qs.push(extra.GROUP);
  if (q === X0) { qs.push({ ...q, questionText: P0.questionText }, extra.ALLCOL); continue; }    // ALLCOL：原題題幹改成與 PART 相同
  qs.push(q);
  if (q === A0) qs.push(extra.ALT);
  if (q === K0) qs.push(extra.DUP);
}
const fxCC = { ...cc, questions: qs, count: qs.length };
// NOFP：L1 英翻中 (Derived) 第一題的指紋從索引移除
const NOFP = mc.rows[0].full;
const fxIdx = { ...idx, fingerprints: { ...idx.fingerprints } };
delete fxIdx.fingerprints[NOFP.questionId];
const tmp = mkdtempSync(join(tmpdir(), 'v6k-p54a-'));
writeFileSync(join(tmp, 'cc.json'), JSON.stringify(fxCC));
writeFileSync(join(tmp, 'index.json'), JSON.stringify(fxIdx));
installDiskFetch(ROOT, { 'data/quiz/L1/cloze-choice.json': join(tmp, 'cc.json'), 'data/quiz/index.json': join(tmp, 'index.json') });

const D = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const qstore = await import('../../js/quiz/qstore.js');
await D.loadData();
const data = D.getData();
(await import('../../js/datafetch.js')).setDataManifest(null);   // 暫存題庫的雜湊與正式 manifest 不同 (只在測試行程內停用版本比對)
await bank.loadBase();
await bank.loadTypes(['cloze-choice', 'meaning-choice', 'preposition'], [1]);
const SEEDS = H.SEEDS_A01.slice(0, 60);
const sid = id => id.replace(/^Q-/, '').replace(/-[A-Z]+\d+$/, '');
/* 依 senseOrder 出題 (PART 先出)；回傳每份試卷的 cloze-choice 題號 */
function build(sids, { seed, order = null, trace = null, type = 'cloze-choice', ctx = 'custom', preferQuestion } = {}) {
  const scope = H.scopeFrom(data, sids);
  const cfg = H.cfgFor(B, type, ctx, 10);
  const avail = B.availability(scope, { speech: true, levels: [1] });
  return B.buildQuiz({ data, cfg, scope, avail, seed, senseOrder: order || undefined, onlyOrdered: !!order, trace: trace || undefined, preferQuestion });
}
const idsOf = out => out.questions.map(q => q.questionId);

test('前置：暫存題庫的候選順序依檔內順序', () => {
  assert.equal(pickSenses.length, 8);
  if (typeof bank.autoCandidates !== 'function') assert.fail('bank.autoCandidates 尚未實作');
  assert.deepEqual(bank.autoCandidates('cloze-choice', A0.senseId).map(q => q.questionId), ID.ALT);
  assert.deepEqual(bank.autoCandidates('cloze-choice', I0.senseId).map(q => q.questionId), ID.INVAL);
  assert.deepEqual(bank.autoCandidates('cloze-choice', X0.senseId).map(q => q.questionId), ID.ALLCOL);
});

test('T-A06 (X08)：驗證失敗、未核准 (暫緩) 的候選不因替代進入；同字義合法原題照常可出', () => {
  for (const seed of SEEDS) {
    const out = idsOf(build([I0.senseId, HD0.senseId], { seed }));
    assert.ok(!out.includes(ID.INVAL[0]) && !out.includes(ID.HELD[0]), seed);
    assert.ok(out.includes(ID.INVAL[1]) && out.includes(ID.HELD[1]), seed + ' 首候選不合法時改選下一個合法候選');
  }
});

test('T-A07 (I15)：首候選題幹／dedupeGroup 碰撞 → 改選合法候選；全部碰撞 → 此字義此題型不出', () => {
  for (const seed of SEEDS) {
    const s = idsOf(build([P0.senseId, S0.senseId], { seed, order: [P0.senseId, S0.senseId] }));
    assert.deepEqual(s.sort(), [ID.PART, ID.STEM[1]].sort(), seed + ' 題幹碰撞');
    const g = idsOf(build([P0.senseId, G0.senseId], { seed, order: [P0.senseId, G0.senseId] }));
    assert.deepEqual(g.sort(), [ID.PART, ID.GROUP[1]].sort(), seed + ' dedupeGroup 碰撞');
    const x = idsOf(build([P0.senseId, X0.senseId], { seed, order: [P0.senseId, X0.senseId] }));
    assert.deepEqual(x, [ID.PART], seed + ' 全部碰撞');
  }
});

test('T-A09 (X14、I12)：本機拒絕首候選 → 第二候選可出；全部拒絕 → hasAuto false；公開統計不受本機決定影響', async () => {
  const before = JSON.stringify(bank.getManifest());
  assert.ok(bank.hasAuto(A0.senseId, 'cloze-choice'));
  await qstore.setReview(ID.ALT[0], { reviewStatus: 'rejected' });
  try {
    assert.ok(bank.hasAuto(A0.senseId, 'cloze-choice'), '首候選被本機拒絕時字義仍有合法候選');
    for (const seed of SEEDS) assert.deepEqual(idsOf(build([A0.senseId], { seed })), [ID.ALT[1]], seed);
    await qstore.setReview(ID.ALT[1], { reviewStatus: 'rejected' });
    assert.equal(bank.hasAuto(A0.senseId, 'cloze-choice'), false, '全部候選都被拒絕');
    assert.deepEqual(idsOf(build([A0.senseId], { seed: SEEDS[0] })), []);
    assert.equal(JSON.stringify(bank.getManifest()), before, '本機審查決定不改公開統計');
  } finally {
    await qstore.setReview(ID.ALT[0], null); await qstore.setReview(ID.ALT[1], null);
  }
  const seen = new Set(SEEDS.flatMap(seed => idsOf(build([A0.senseId], { seed }))));
  assert.deepEqual([...seen].sort(), ID.ALT.slice().sort(), '撤銷本機決定後兩個候選都可出 (D54-1)');
});

test('T-A14 (I13)：同題號不同內容 → 都不可用、不覆蓋，並記錄', () => {
  assert.equal(typeof bank.questionById, 'function', 'bank.questionById 尚未實作');
  assert.equal(bank.questionById(ID.DUP), null);
  const c = bank.questionIdConflicts();
  assert.ok(c.some(x => x.questionId === ID.DUP && x.count === 2), JSON.stringify(c));
  for (const seed of SEEDS.slice(0, 10)) assert.deepEqual(idsOf(build([K0.senseId], { seed })), [], seed);
});

test('Derived 指紋防護 (只收緊)：索引有指紋表但沒有這題 → 不出', () => {
  for (const seed of SEEDS.slice(0, 10)) {
    const out = idsOf(build([NOFP.senseId], { seed, type: 'meaning-choice' }));
    assert.ok(!out.includes(NOFP.questionId), seed);
  }
  const ok = mc.rows[1].full;
  assert.deepEqual(idsOf(build([ok.senseId], { seed: SEEDS[0], type: 'meaning-choice' })), [ok.questionId], '有指紋的照常出題');
});

test('情境政策在題型層級先判定：混合測驗不出只開放自選的 Derived 題型，也不產生候選紀錄', () => {
  const trace = [];
  const sc = H.scopeFrom(data, [A0.senseId, mc.rows[1].full.senseId]);
  const cfg = { ...B.defaultConfig(), mode: 'mixed', size: 10, typesAuto: false };
  const avail = B.availability(sc, { speech: true, levels: [1] });
  const out = B.buildQuiz({ data, cfg, scope: sc, avail, seed: SEEDS[0], trace });
  const customOnly = Object.keys(idx.typePolicy).filter(t => idx.typePolicy[t].custom && !idx.typePolicy[t].mixed);
  assert.ok(customOnly.includes('meaning-choice'));
  assert.ok(out.questions.every(q => !customOnly.includes(q.type)));
  assert.ok(trace.every(x => !customOnly.includes(x.type)), '不開放的題型不進入候選判定');
  assert.ok(trace.length > 0, 'trace 有紀錄');
});

/* T-A17：以 plan.trace 攔截證明每個入選題依序通過 usable → (Derived) fingerprint → stemTaken → make，
   被拒候選停在第一個失敗階段且沒有 make (允許合法短路) */
const ORDER = ['usable', 'fingerprint', 'stemTaken', 'make'];
function checkTrace(trace, label) {
  const picks = new Map();
  let cur = [];
  for (const t of trace) {
    if (t.stage === 'make' && t.via === 'pool') continue;     // 學測模擬／本機教師題 (另有題池，不經候選判定)
    assert.ok(ORDER.includes(t.stage), label + ' 未知階段 ' + t.stage);
    cur.push(t);
    if (t.result === 'fail' || t.stage === 'make') { picks.set(t.questionId, (picks.get(t.questionId) || []).concat([cur])); cur = []; }
  }
  for (const [qid, runs] of picks) {
    for (const run of runs) {
      const stages = run.map(x => x.stage);
      assert.ok(run.every(x => x.questionId === qid && x.type === run[0].type && x.senseId === run[0].senseId), label + ' 同一候選');
      const idxs = stages.map(s => ORDER.indexOf(s));
      assert.ok(idxs.every((v, i) => i === 0 || v > idxs[i - 1]), label + ' 階段順序 ' + stages.join('>'));
      const last = run[run.length - 1];
      if (last.stage === 'make') {
        assert.ok(run.slice(0, -1).every(x => x.result === 'pass'), label + ' 入選前全部通過');
        assert.ok(stages.includes('usable') && stages.includes('stemTaken'), label + ' 入選題必經 usable 與 stemTaken ' + stages.join('>'));
      } else assert.equal(last.result, 'fail', label + ' 被拒候選停在失敗階段');
    }
  }
  return picks;
}
test('T-A17 (X09)：trace 攔截證明入選題經過全部適用階段並以 make 結束、被拒候選 0 筆入選', () => {
  const all = [A0, I0, HD0, S0, G0, X0, P0, K0].map(q => q.senseId);
  const evaluated = new Set();
  for (const seed of SEEDS.slice(0, 20)) {
    const trace = [];
    const out = build(all, { seed, order: [P0.senseId, ...all.filter(s => s !== P0.senseId)], trace });
    const picks = checkTrace(trace, seed);
    const made = new Set(trace.filter(t => t.stage === 'make').map(t => t.questionId));
    assert.deepEqual([...made].sort(), idsOf(out).sort(), seed + ' make 紀錄＝實際入選');
    // 負向：每種不合法候選都停在對應階段
    const stop = qid => { const r = picks.get(qid); return r ? r.map(run => run[run.length - 1]) : []; };
    assert.ok(stop(ID.INVAL[0]).every(x => x.stage === 'usable' && x.result === 'fail'));
    assert.ok(stop(ID.HELD[0]).every(x => x.stage === 'usable' && x.result === 'fail'));
    assert.ok(stop(ID.STEM[0]).every(x => x.stage === 'stemTaken' && x.result === 'fail'));
    assert.ok(stop(ID.GROUP[0]).every(x => x.stage === 'stemTaken' && x.result === 'fail'));
    assert.ok(stop(ID.DUP).every(x => x.stage === 'usable' && x.result === 'fail'));
    [ID.INVAL[0], ID.HELD[0], ID.STEM[0], ID.GROUP[0], ID.DUP].forEach(q => { assert.ok(!made.has(q), seed + ' ' + q); if (picks.has(q)) evaluated.add(q); });
  }
  assert.deepEqual([...evaluated].sort(), [ID.INVAL[0], ID.HELD[0], ID.STEM[0], ID.GROUP[0], ID.DUP].sort(), '每種負向候選都實際被判定過 (不是因為沒被抽到才沒入選)');
  // Derived：指紋階段
  const trace = [];
  build([NOFP.senseId, mc.rows[1].full.senseId], { seed: SEEDS[0], type: 'meaning-choice', trace });
  const runs = checkTrace(trace, 'derived');
  assert.ok(runs.get(NOFP.questionId).length >= 1);
  runs.get(NOFP.questionId).forEach(run => assert.deepEqual(run.map(t => t.stage + ':' + t.result), ['usable:pass', 'fingerprint:fail']));
  assert.deepEqual(runs.get(mc.rows[1].full.questionId).map(run => run.map(t => t.stage + ':' + t.result)), [['usable:pass', 'fingerprint:pass', 'stemTaken:pass', 'make:pass']]);
});

test('T-A10 (X10)：重做、立即重練、精確重測使用原快照，不重新選候選；Authored 歷史快照不核對 (D54-5)', async () => {
  const A = await import('../../js/quiz/availability.js');
  const out = build([A0.senseId], { seed: SEEDS[0], preferQuestion: new Map([[A0.senseId, [ID.ALT[1]]]]) });
  assert.deepEqual(idsOf(out), [ID.ALT[1]], '指定第二候選');
  assert.deepEqual(B.cloneQuestions(out.questions).map(q => q.questionId), [ID.ALT[1]]);
  assert.deepEqual(B.reshuffle(out.questions, 'x').map(q => q.questionId), [ID.ALT[1]]);
  const av = await A.availabilityOf(out.questions);
  assert.deepEqual(av.ok, [true]);
});
