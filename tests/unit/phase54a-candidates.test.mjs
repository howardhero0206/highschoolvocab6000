/* 單元測試：Phase 5.4A A-04 同字義多題候選池 (Addendum 1.2 FINAL §2～§3)，正式題庫 data/quiz。
   T-A01／T-A02 (X01～X03)：多候選組 (由題庫動態找出) 在正式 buildQuiz 路徑的固定種子分布 (路徑 A、B)
   T-A03／T-A05 (X05、X07)：舊版凍結副本 (tests/fixtures/phase5-4a-legacy) 與新版逐份比較，E0／E1 分類＋反事實重跑
   T-A04 (X06) 確定性、T-A11 舊 API 契約、T-A14 題號反查、T-A15 (X12) 防寫死
   題數、題號一律依題庫動態計算，不寫死。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';
import { candidateDistribution, classifyPair, counterfactual } from './helpers/p54a-audit.mjs';

installDiskFetch();
const D = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const LB = await import('../fixtures/phase5-4a-legacy/bank.js');
const LBu = await import('../fixtures/phase5-4a-legacy/builder.js');
await D.loadData();
const data = D.getData();
const { index, rows } = await H.enumerateBank();
const groups = H.multiGroups(rows);
const LEVELS = Object.keys(index.levels).map(Number);
await bank.loadBase(); await LB.loadBase();
await bank.loadTypes(index.types, LEVELS); await LB.loadTypes(index.types, LEVELS);
const multiKeys = new Set(groups.map(g => g.key));

test('前置：多候選組由題庫動態找出、固定種子集合未被改動', () => {
  assert.ok(groups.length > 0, '題庫應有同字義同題型多題的組');
  groups.forEach(g => assert.equal(new Set(g.rows.map(r => r.level)).size, 1, g.key + ' 候選應在同一分檔'));
  assert.equal(H.SEEDS_A01.length, 400);
  assert.equal(H.SEED_SET_SHA256, H.SEED_SET_SHA256_FIXED, '固定種子集合 (Addendum §3.1) 不得改動');
});

test('T-A11 舊 API 契約：autoQuestion 回傳首候選、autoQuestionsOf 每字義一題 (與舊版相同)', () => {
  for (const t of index.types.filter(x => x !== 'matching')) {
    assert.deepEqual(bank.autoQuestionsOf(t).map(q => q.questionId), LB.autoQuestionsOf(t).map(q => q.questionId), t);
  }
  groups.forEach(g => assert.equal(bank.autoQuestion(g.type, g.senseId).questionId, g.rows[0].questionId, g.key));
  assert.deepEqual(bank.matchingSets().map(q => q.questionId), LB.matchingSets().map(q => q.questionId), '配對題不變');
  assert.deepEqual(bank.mockPool('mixed').map(q => q.questionId), LB.mockPool('mixed').map(q => q.questionId), '學測模擬全池不變');
});

test('T-A11 新 API：autoCandidates 依檔內順序列出同字義同題型全部候選；autoCandidatesOf 列出全部題目', () => {
  assert.equal(typeof bank.autoCandidates, 'function', 'bank.autoCandidates 尚未實作');
  assert.equal(typeof bank.autoCandidatesOf, 'function', 'bank.autoCandidatesOf 尚未實作');
  groups.forEach(g => assert.deepEqual(bank.autoCandidates(g.type, g.senseId).map(q => q.questionId), g.rows.map(r => r.questionId), g.key));
  for (const t of index.types.filter(x => x !== 'matching' && x !== 'gsat-mock')) {
    const want = rows.filter(r => r.type === t).map(r => r.questionId).sort();
    assert.deepEqual(bank.autoCandidatesOf(t).map(q => q.questionId).sort(), want, t);
  }
  const single = rows.find(r => r.type === 'meaning-choice' && !multiKeys.has('meaning-choice|' + r.senseId));
  assert.deepEqual(bank.autoCandidates('meaning-choice', single.senseId).map(q => q.questionId), [single.questionId]);
  assert.deepEqual(bank.autoCandidates('meaning-choice', 'CEEC108-L9-9999-S001'), []);
});

test('T-A14 題號反查：每個正式題目都可依題號取回；不存在回傳 null；正式資料沒有題號衝突', () => {
  assert.equal(typeof bank.questionById, 'function', 'bank.questionById 尚未實作');
  rows.filter(r => r.type !== 'matching').forEach(r => {
    const q = bank.questionById(r.questionId);
    assert.ok(q && q.questionId === r.questionId && q.senseId === r.senseId && (q.questionType || r.type) === r.type, r.questionId);
  });
  assert.equal(bank.questionById('Q-CEEC108-L1-0002-S001-ZZ99'), null);
  assert.equal(bank.questionById(''), null);
  assert.deepEqual(bank.questionIdConflicts(), []);
});

test('T-A01／T-A02 (X01～X04) 路徑 A：單字義範圍 custom／mixed／plan／考試 各 400 個固定種子，每個候選占比 1/n ± 0.2/n', () => {
  const r = candidateDistribution(B, data, groups, { pathB: false });
  const bad = r.pathA.groups.filter(g => !g.pass).map(g => g.key + ' ' + JSON.stringify(Object.fromEntries(Object.entries(g.byContext).map(([c, x]) => [c, x.counts]))));
  assert.deepEqual(bad.slice(0, 5), [], `不符合分布標準 ${bad.length} 組`);
  // T-A02：原首候選全部仍可達
  r.pathA.groups.forEach(g => Object.values(g.byContext).forEach(x => assert.ok(x.counts[g.candidates[0]] >= 1, g.key)));
});

test('T-A01 路徑 B：級別範圍 custom 200 題 400 個固定種子，每個候選 ≥1、首候選占比 30%～70%、合計 45%～55%', () => {
  const r = candidateDistribution(B, data, groups, { contexts: [] });
  const bad = r.pathB.groups.filter(g => !g.pass).map(g => `${g.key} ${JSON.stringify(g.counts)}`);
  assert.deepEqual(bad.slice(0, 5), [], `不符合 ${bad.length} 組`);
  assert.ok(r.pathB.aggregateFirstShare >= 0.45 && r.pathB.aggregateFirstShare <= 0.55, '合計首候選占比 ' + r.pathB.aggregateFirstShare);
});

/* T-A03／T-A05：多組範圍 × 題型 × 情境 × 種子 (Addendum §3.2) */
const EQ_SEEDS = Array.from({ length: 12 }, (_, i) => 'p54a-a03-' + String(i).padStart(4, '0'));
function eqCases() {
  const cases = [];
  const multiSenses = [...new Set(groups.map(g => g.senseId))];
  const lvScope = lv => H.levelScope(data, lv);
  for (const lv of LEVELS) {
    const sc = lvScope(lv);
    cases.push({ name: `L${lv} 自選 例句選擇＋介系詞 50`, scope: sc, cfg: { ...H.cfgFor(B, 'cloze-choice', 'custom', 50), types: ['cloze-choice', 'preposition'] } });
    cases.push({ name: `L${lv} 混合 30`, scope: sc, cfg: { ...B.defaultConfig(), mode: 'mixed', size: 30, typesAuto: false } });
    cases.push({ name: `L${lv} 學習計畫 20`, scope: sc, cfg: { ...B.defaultConfig(), mode: 'mixed', size: 20, typesAuto: false }, typeContext: 'plan' });
    cases.push({ name: `L${lv} 自選 中翻英 (單候選) 30`, scope: sc, cfg: H.cfgFor(B, 'word-choice', 'custom', 30) });
  }
  const ms = H.scopeFrom(data, multiSenses);
  cases.push({ name: '多候選字義 自選 例句選擇＋介系詞 50', scope: ms, cfg: { ...H.cfgFor(B, 'cloze-choice', 'custom', 50), types: ['cloze-choice', 'preposition'] } });
  cases.push({ name: '多候選字義 考試 混合 30', scope: ms, cfg: { ...B.defaultConfig(), mode: 'mixed', size: 30, style: 'exam', typesAuto: false } });
  // 錯題重測型：senseOrder＋preferType＋onlyOrdered (preferType 指向多候選題型)
  const pt = new Map(groups.map(g => [g.senseId, g.type]));
  cases.push({ name: '重測型 多候選字義 30', scope: ms, cfg: { ...B.defaultConfig(), mode: 'retest', size: 30, typesAuto: false }, senseOrder: multiSenses.slice(0, 60), preferType: pt, onlyOrdered: true });
  return cases;
}

test('T-A03／T-A05 (X05、X07) 舊種子等價：E0 逐項相同；E1 只有候選改變的題目不同，反事實重跑與舊版逐項相同', () => {
  const tally = { E0: 0, E1: 0, FAIL: 0 };
  const fails = [];
  for (const c of eqCases()) {
    const avail = B.availability(c.scope, { speech: true });
    const lavail = LBu.availability(c.scope, { speech: true });
    assert.equal(JSON.stringify(avail), JSON.stringify(lavail), c.name + ' 可用題數與舊版相同');
    for (const seed of EQ_SEEDS) {
      const plan = { data, cfg: c.cfg, scope: c.scope, avail, seed, typeContext: c.typeContext, senseOrder: c.senseOrder, preferType: c.preferType, onlyOrdered: c.onlyOrdered };
      const oldB = LBu.buildQuiz({ ...plan, avail: lavail });
      const newB = B.buildQuiz(plan);
      const k = classifyPair(oldB, newB, multiKeys);
      if (k.cls === 'E1' && !counterfactual(B, plan, oldB, k.changed)) { k.cls = 'FAIL'; k.why = 'counterfactual'; }
      tally[k.cls]++;
      if (k.cls === 'FAIL') fails.push(`${c.name} ${seed} ${JSON.stringify(k)}`);
    }
  }
  assert.deepEqual(fails.slice(0, 5), [], `無法歸類 ${fails.length} 份`);
  assert.ok(tally.E0 > 0 && tally.E1 > 0, JSON.stringify(tally));
});

test('T-A04 (X06) 確定性：相同 seed、輸入、候選順序重複執行完全相同 (含記憶體 trace 不影響結果)', () => {
  const sc = H.levelScope(data, 3);
  const cfg = { ...H.cfgFor(B, 'cloze-choice', 'custom', 50), types: ['cloze-choice', 'preposition'] };
  const avail = B.availability(sc, { speech: true });
  for (const seed of EQ_SEEDS.slice(0, 4)) {
    const a = B.buildQuiz({ data, cfg, scope: sc, avail, seed });
    const b = B.buildQuiz({ data, cfg, scope: sc, avail, seed });
    const trace = [];
    const c = B.buildQuiz({ data, cfg, scope: sc, avail, seed, trace });
    assert.equal(H.canon(a), H.canon(b));
    assert.equal(H.canon(a), H.canon(c), 'trace 不改變結果');
    assert.ok(trace.length > 0, 'trace 有紀錄');
  }
});

test('T-A15 (X12) 防寫死：production 程式不含基準統計數字', () => {
  const files = [];
  const walk = d => readdirSync(join(ROOT, d)).forEach(f => { const p = d + '/' + f; if (statSync(join(ROOT, p)).isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); });
  walk('js');
  const BIG = /\b(12,?166|10,?189|10,?038|12,?092|10,?920|1,?172|1,?176)\b/;
  files.forEach(f => assert.ok(!BIG.test(readFileSync(join(ROOT, f), 'utf8')), f));
  // 5.4A 修改的模組也不得寫死多候選組數 (74)、多候選題數 (148)
  for (const f of ['js/quiz/bank.js', 'js/quiz/builder.js', 'js/quiz/availability.js', 'js/quiz/retest-prefer.js', 'js/views/quiz.js']) {
    let s = ''; try { s = readFileSync(join(ROOT, f), 'utf8'); } catch (e) { continue; }
    assert.ok(!/\b(74|148)\b/.test(s), f);
  }
});
