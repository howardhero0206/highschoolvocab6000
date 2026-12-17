/* 單元測試：Phase 5.4A × D2 (PR #33 quizGuard) 整合 — Addendum T-A17 (D2 子項)；D2_INTEGRATION_CONTRACT §3
   D2 尚未合併時 builder.js 沒有 quizGuard，本檔全部略過 (skip)；D2 與 5.4A 任一方後合併後自動執行，由後合併的一方負責通過。
   以實際負向測試＋plan.trace 攔截證明候選替代經過 quizGuard (不以入口相同推定)：
     (1) 題面等價候選被 taken 擋下 (face)，改選下一個合法候選
     (2) 輸入題答案已在前題正解／選項出現 → answer-shown 擋下
     (3) 前題是輸入題、候選會顯示其答案 → reveals-typed-answer 擋下
     (4) 經替代入選的候選確實執行 add：其後會顯示它答案的候選被擋下
     (e2) Final Hardening F54A-03：真實 E2 正向 fixture — 舊版 (含 D2) 選首候選、新版選到會顯示後題拼字答案的候選，
          後題被 answer-shown 擋下 → classifyFull 必須判 E2 且完整歸因 (觸發候選、被擋候選、機制、單獨換回重跑)。
          舊版凍結副本必須同樣含 D2 (D2_INTEGRATION_CONTRACT §3.6)，否則失敗。
          同一種子再跑三個真實負向 fixture：quizGuard 無法重現拒絕 (缺少觸發候選)、觸發候選內容對不上 (歸因失敗)、
          新版試卷另有無法重現的變動 (其他非預期差異) → 一律 FAIL。
   暫存題庫 (只在測試行程內)：L1 拼字、中翻英 (Derived) 在真實字義上加入額外候選，並在暫存索引加入其核准指紋。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';

const read = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const idx = read('data/quiz/index.json');
const sp = read('data/quiz/L1/spelling.json');
const wc = read('data/quiz/L1/word-choice.json');
const SP = new Map(sp.rows.map(r => [r.full.senseId, r.full]));
const WC = new Map(wc.rows.map(r => [r.full.senseId, r.full]));
const low = s => String(s || '').toLowerCase();
const wordsOf = q => [q.correctAnswer, ...(q.options || []).map(o => o.text)].map(low);
// 字義由題庫動態挑選：拼字＋中翻英都有、詞條不同、答案互不出現在彼此的中翻英選項
const both = [...SP.keys()].filter(s => WC.has(s));
const pick = [];
for (const s of both) {
  const cand = [...pick, s];
  const ok = cand.every(a => cand.every(b => a === b || (H.entryOf(a) !== H.entryOf(b) && !wordsOf(WC.get(a)).includes(low(SP.get(b).correctAnswer)))));
  if (ok) pick.push(s);
  if (pick.length === 4) break;
}
const [P, Q, R] = pick;
const d = WC.get(P).options.map(o => o.text).find(t => low(t) !== low(SP.get(P).correctAnswer) && !wordsOf(WC.get(Q)).includes(low(t)));
const alt = (q, code, extra) => ({ ...q, questionId: q.questionId.replace(/D01$/, code), dedupeGroup: q.dedupeGroup + '-' + code, ...extra });
const FX = {
  face: alt(SP.get(Q), 'D91', { questionText: SP.get(P).questionText, correctAnswer: SP.get(P).correctAnswer, acceptedAnswers: SP.get(P).acceptedAnswers }),
  shown: alt(SP.get(Q), 'D92', { questionText: SP.get(Q).questionText + ' (fixture)', correctAnswer: d, acceptedAnswers: [d] }),
  stem: alt(SP.get(Q), 'D93', { dedupeGroup: SP.get(P).dedupeGroup, questionText: SP.get(Q).questionText + ' (fixture 2)' }),
  reveal: alt(WC.get(Q), 'D94', { options: [...WC.get(Q).options.slice(0, 3), { text: SP.get(P).correctAnswer, senseId: P }] }),
  leak: alt(WC.get(R), 'D95', { options: [...WC.get(R).options.slice(0, 3), { text: SP.get(Q).correctAnswer, senseId: Q }] }),
  e2: alt(WC.get(P), 'D96', { options: [...WC.get(P).options.slice(0, 3), { text: SP.get(Q).correctAnswer, senseId: Q }] }),
};
const insertAfter = (rows, sid, q) => { const i = rows.findIndex(r => r.full && r.full.senseId === sid); return [...rows.slice(0, i + 1), { full: q }, ...rows.slice(i + 1)]; };
const insertBefore = (rows, sid, q) => { const i = rows.findIndex(r => r.full && r.full.senseId === sid); return [...rows.slice(0, i), { full: q }, ...rows.slice(i)]; };
const write = (name, obj) => { writeFileSync(join(tmp, name), JSON.stringify(obj)); return join(tmp, name); };
const tmp = mkdtempSync(join(tmpdir(), 'v6k-p54a-d2-'));
const variants = {
  face: { sp: insertBefore(sp.rows, Q, FX.face), wc: wc.rows },
  shown: { sp: insertBefore(sp.rows, Q, FX.shown), wc: wc.rows },
  reveal: { sp: sp.rows, wc: insertBefore(wc.rows, Q, FX.reveal) },
  add: { sp: insertBefore(sp.rows, Q, FX.stem), wc: insertBefore(wc.rows, R, FX.leak) },
  e2: { sp: sp.rows, wc: insertAfter(wc.rows, P, FX.e2) },
};
// 每個情境各用一份暫存題庫 (同一行程只能載入一次，以 V6K_D2_CASE 選擇；主行程逐一另起子行程)
const CASE = process.env.V6K_D2_CASE || null;
const fxIdx = { ...idx, fingerprints: { ...idx.fingerprints } };
Object.values(FX).forEach(q => { fxIdx.fingerprints[q.questionId] = 'fixture-' + q.questionId; });
if (CASE) {
  installDiskFetch(ROOT, {
    'data/quiz/index.json': write('index.json', fxIdx),
    'data/quiz/L1/spelling.json': write('sp.json', { ...sp, rows: variants[CASE].sp, count: variants[CASE].sp.length }),
    'data/quiz/L1/word-choice.json': write('wc.json', { ...wc, rows: variants[CASE].wc, count: variants[CASE].wc.length }),
  });
} else installDiskFetch();
const B = await import('../../js/quiz/builder.js');
const HAS_D2 = typeof B.quizGuard === 'function';

if (!CASE) {
  test('T-A17 (D2 子項)：四類 quizGuard 負向測試＋F54A-03 真實 E2 正向 fixture (D2 尚未合併時略過)', { skip: HAS_D2 ? false : 'PR #33 (D2 quizGuard) 尚未合併：由後合併的一方執行' }, async () => {
    const { spawnSync } = await import('node:child_process');
    const { fileURLToPath } = await import('node:url');
    const f = fileURLToPath(import.meta.url);
    for (const c of Object.keys(variants)) {
      const env = { ...process.env, V6K_D2_CASE: c };
      delete env.NODE_TEST_CONTEXT;      // 子行程獨立執行並回報結束碼 (否則巢狀 node --test 不回報失敗)
      const r = spawnSync(process.execPath, ['--test', f], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, c + '\n' + r.stdout.slice(-2500) + r.stderr.slice(-800));
    }
  });
} else {
  const D = await import('../../js/data.js');
  const bank = await import('../../js/quiz/bank.js');
  await D.loadData();
  const data = D.getData();
  (await import('../../js/datafetch.js')).setDataManifest(null);
  await bank.loadBase();
  await bank.loadTypes(['spelling', 'word-choice'], [1]);
  const SEEDS = H.SEEDS_A01.slice(0, 80);
  /* 題型配額依題型數平均分配：preferType 指定每個字義的題型，types 只列需要的題型，使每個字義都分到指定題型 */
  const run = (sids, prefer, seed) => {
    const scope = H.scopeFrom(data, sids);
    const types = [...new Set(Object.values(prefer))].sort((a, b) => (a === 'spelling' ? -1 : 1));
    const cfg = { ...H.cfgFor(B, 'spelling', 'custom', 10), types };
    const avail = B.availability(scope, { speech: true, levels: [1] });
    const trace = [];
    const out = B.buildQuiz({ data, cfg, scope, avail, seed, senseOrder: sids, onlyOrdered: true, preferType: new Map(Object.entries(prefer)), trace });
    return { ids: out.questions.map(q => q.questionId), byType: Object.fromEntries(out.questions.map(q => [q.senseId, q.questionId])), trace };
  };
  const rejectedBy = (trace, qid) => trace.filter(t => t.questionId === qid && t.stage === 'stemTaken' && t.result === 'fail').map(t => t.reason);
  if (CASE === 'e2') test('F54A-03 真實 E2 正向 fixture：候選改變經 quizGuard 連鎖 → E2 完整歸因', async () => {
    const LB = await import('../fixtures/phase5-4a-legacy/bank.js');
    const LBu = await import('../fixtures/phase5-4a-legacy/builder.js');
    assert.equal(typeof LBu.quizGuard, 'function', '舊版凍結副本必須同樣含 D2 quizGuard (D2_INTEGRATION_CONTRACT §3.6)');
    const { classifyFull } = await import('./helpers/p54a-audit.mjs');
    await LB.loadBase(); await LB.loadTypes(['spelling', 'word-choice'], [1]);
    const sids = [P, Q];
    const scope = H.scopeFrom(data, sids);
    const cfg = { ...H.cfgFor(B, 'spelling', 'custom', 10), types: ['spelling', 'word-choice'] };
    const avail = B.availability(scope, { speech: true, levels: [1] });
    const lavail = LBu.availability(scope, { speech: true, levels: [1] });
    const keys = new Set(['word-choice|' + P]);
    const tally = { E0: 0, E1: 0, E2: 0, FAIL: 0 };
    const neg = []; let negDone = false;
    for (const seed of SEEDS) {
      const plan = { data, cfg, scope, avail, seed, senseOrder: sids, onlyOrdered: true, preferType: new Map([[P, 'word-choice'], [Q, 'spelling']]) };
      const oldB = LBu.buildQuiz({ ...plan, avail: lavail });
      const newB = B.buildQuiz(plan);
      const k = classifyFull(B, plan, oldB, newB, keys, { lookup: bank.questionById });
      tally[k.cls]++;
      const pickedAlt = newB.questions.some(q => q.questionId === FX.e2.questionId);
      if (pickedAlt) {
        assert.equal(k.cls, 'E2', seed + ' ' + JSON.stringify(k).slice(0, 600));
        assert.equal(k.trigger, FX.e2.questionId);
        assert.equal(k.chainStart.questionId, SP.get(Q).questionId);
        assert.equal(k.chainStart.reason, 'answer-shown');
        assert.ok(k.attribution.mechanism && k.attribution.sufficient && k.attribution.necessary && k.attribution.singleRevert);
        assert.equal(k.attribution.residual, 'E0', '只換回觸發候選 → 與舊版相同');
        assert.ok(oldB.questions.some(q => q.questionId === k.triggerOld) && oldB.questions.some(q => q.questionId === k.chainStart.questionId), '舊版含被換回的候選及被擋候選');
        if (!negDone) {
          negDone = true;
          // 真實負向 fixture (同一種子、真實 D2 組題器)：任何歸因缺口 → FAIL
          // (1) 缺少觸發候選：quizGuard 無法重現拒絕 (trigger 為 null)
          const noTrig = classifyFull({ ...B, quizGuard: () => ({ taken: () => null, add() {} }) }, plan, oldB, newB, keys, { lookup: bank.questionById });
          assert.equal(noTrig.cls, 'FAIL'); assert.equal(noTrig.why, 'guard-not-reproduced'); neg.push('missing-trigger:' + noTrig.why);
          // (2) 歸因失敗：觸發候選的內容無法對上 (題庫查到的內容不會顯示被擋答案)
          const alt = bank.questionById(FX.e2.questionId), orig = bank.questionById(k.triggerOld);
          const badLookup = id => (id === FX.e2.questionId ? { ...alt, options: orig.options, correctAnswer: orig.correctAnswer } : bank.questionById(id));
          const badAttr = classifyFull(B, plan, oldB, newB, keys, { lookup: badLookup });
          assert.equal(badAttr.cls, 'FAIL'); assert.equal(badAttr.why, 'guard-not-reproduced'); neg.push('attribution:' + badAttr.why);
          // (3) 其他非預期差異：新版試卷另有無法由組題重現的變動
          const tampered = { ...newB, questions: newB.questions.map((q, i) => (i === 0 ? { ...q, questionText: q.questionText + ' ' } : q)) };
          const other = classifyFull(B, plan, oldB, tampered, keys, { lookup: bank.questionById });
          assert.equal(other.cls, 'FAIL'); neg.push('unexpected-diff:' + other.why);
        }
      } else assert.equal(k.cls, 'E0', seed);
    }
    assert.equal(neg.length, 3, '三個真實負向 fixture 都已執行');
    console.log('# e2-negatives ' + neg.join(' | '));
    console.log('# e2-tally ' + JSON.stringify(tally));
    assert.ok(tally.E2 > 0 && tally.FAIL === 0, JSON.stringify(tally));
  });
  if (CASE !== 'e2') test(`D2 子項 ${CASE}`, () => {
    assert.ok(P && Q && R && d, '前置：字義挑選');
    let blocked = 0, viaNext = 0;
    const r0 = run(CASE === 'add' ? [P, Q, R] : [P, Q], CASE === 'add' ? { [P]: 'spelling', [Q]: 'spelling', [R]: 'word-choice' } : { [P]: CASE === 'shown' ? 'word-choice' : 'spelling', [Q]: CASE === 'face' || CASE === 'shown' ? 'spelling' : 'word-choice' }, SEEDS[0]);
    assert.ok(r0.ids.length === (CASE === 'add' ? 3 : 2), '前置：每個字義都出題 ' + r0.ids.join());
    for (const seed of SEEDS) {
      if (CASE === 'face') {
        const r = run([P, Q], { [P]: 'spelling', [Q]: 'spelling' }, seed);
        assert.equal(r.byType[Q], SP.get(Q).questionId, seed + ' 題面等價候選被擋下，改選合法候選');
        const why = rejectedBy(r.trace, FX.face.questionId); if (why.length) { blocked++; assert.ok(why.every(w => w === 'face'), why.join()); }
      }
      if (CASE === 'shown') {
        const r = run([P, Q], { [P]: 'word-choice', [Q]: 'spelling' }, seed);
        assert.equal(r.byType[Q], SP.get(Q).questionId, seed);
        const why = rejectedBy(r.trace, FX.shown.questionId); if (why.length) { blocked++; assert.ok(why.every(w => w === 'answer-shown'), why.join()); }
      }
      if (CASE === 'reveal') {
        const r = run([P, Q], { [P]: 'spelling', [Q]: 'word-choice' }, seed);
        assert.equal(r.byType[Q], WC.get(Q).questionId, seed);
        const why = rejectedBy(r.trace, FX.reveal.questionId); if (why.length) { blocked++; assert.ok(why.every(w => w === 'reveals-typed-answer'), why.join()); }
      }
      if (CASE === 'add') {
        const r = run([P, Q, R], { [P]: 'spelling', [Q]: 'spelling', [R]: 'word-choice' }, seed);
        assert.equal(r.byType[Q], SP.get(Q).questionId, seed + ' 題幹碰撞改選合法候選');
        const mk = r.trace.find(t => t.stage === 'make' && t.questionId === SP.get(Q).questionId);
        if (mk && mk.via === 'next') viaNext++;
        assert.equal(r.byType[R], WC.get(R).questionId, seed + ' 經替代入選的候選已執行 add：會顯示它答案的候選被擋下');
        const why = rejectedBy(r.trace, FX.leak.questionId); if (why.length) { blocked++; assert.ok(why.every(w => w === 'reveals-typed-answer'), why.join()); }
      }
    }
    assert.ok(blocked > 0, '負向候選至少實際被判定一次');
    if (CASE === 'add') assert.ok(viaNext > 0, '至少一個種子是經替代 (via next) 入選');
  });
}
