/* 單元測試：Phase 5.3B 參考模型與正式 repo 計算對帳
   以 Design v2.0 參考模型 (tests/fixtures/phase5-3-reference/analytics.cjs，原檔 SHA-256 已記錄，未修改) 與
   正式模組 (diagnose53＋stats53) 計算同一份可重現的合成契約資料，逐字義、逐題型、逐級別、逐日比對。
   兩邊必須完全相同 (參考模型的 eligible／intent 為設計替身，不比對；正式授權見 diagnose53-entry.test.mjs)。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';
import * as DG from '../../js/analytics/diagnose53.js';
import * as ST from '../../js/analytics/stats53.js';
import { TYPES } from '../../js/analytics/adapter53.js';

const REF_PATH = join(ROOT, 'tests/fixtures/phase5-3-reference/analytics.cjs');
const REF_SHA = '26764f2a0059e7f123c7355f542d26f79d2a2ee87716d085188257ebf1e5770e';    // Design v2.0 ZIP reference/analytics.js
const P53 = createRequire(import.meta.url)(REF_PATH);
const now = Date.UTC(2026, 11, 15, 12), DAY = 86400000;

function dataset(seed = 7, nRows = 6000, nSenses = 400) {
  let x = seed; const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const catalog = Array.from({ length: nSenses }, (_, i) => ({
    senseId: 's' + i, entryId: 'e' + Math.floor(i / 3), word: 'w' + Math.floor(i / 3), meaning: 'm' + i, ceecLevel: 1 + (Math.floor(i / 3) % 6),
    active: rnd() > 0.03, level: pick([0, 0, 1, 2, 3, 4, 3]), reviewed: rnd() > 0.4, recall: pick([0.3, 0.48, 0.7, 0.9, 0.97, null, 1.2]), due: rnd() > 0.85,
  }));
  const rows = [];
  for (let i = 0; i < nRows; i++) {
    const s = rnd() < 0.97 ? pick(catalog) : { senseId: 'ghost' + (i % 7), entryId: 'eg', ceecLevel: 1 + (i % 6) };
    const type = rnd() < 0.02 ? 'legacy-type' : pick(TYPES);
    const att = 'a' + Math.floor(rnd() * 60);
    const r = {
      resultId: 'r' + i, senseId: s.senseId, entryId: s.entryId, attemptId: att,
      questionId: rnd() < 0.03 ? null : 'q' + Math.floor(rnd() * 5) + '-' + s.senseId + '-' + type,
      type, pair: type === 'matching' ? Math.floor(rnd() * 4) : null,
      at: now - Math.floor(rnd() * 70 * DAY) + (rnd() < 0.01 ? 2 * DAY : 0),
      outcome: rnd() < 0.01 ? 'skip' : pick(['correct', 'correct', 'correct', 'wrong', 'wrong', 'unanswered']),
      trusted: rnd() > 0.01, submitted: rnd() > 0.01, voided: rnd() < 0.01, abandoned: rnd() < 0.01, audioFailed: rnd() < 0.005,
      officialMapping: !String(s.senseId).startsWith('ghost') && rnd() > 0.02, diagnosticEligible: rnd() > 0.08,
      source: pick(['authored', 'derived', 'other']), level: s.ceecLevel, equivalenceKey: rnd() < 0.05 ? 'eq-' + s.senseId : null,
    };
    rows.push(r);
    if (rnd() < 0.01) rows.push({ ...r });                                  // 同 ID 同內容
    if (rnd() < 0.005) rows.push({ ...r, outcome: r.outcome === 'correct' ? 'wrong' : 'correct' });   // 同 ID 衝突
  }
  return { catalog, rows };
}
const OBS_KEYS = ['n', 'questions', 'attempts', 'senses', 'q', 'enough', 'state', 'confidence', 'latest', 'evidenceIds'];
const pickObs = o => (o ? Object.fromEntries(OBS_KEYS.map(k => [k, o[k]])) : o);
const cnt = c => ({ c: c.c, w: c.w, u: c.u, n: c.n, accuracy: c.accuracy, answeredAccuracy: c.answeredAccuracy });

function compare({ catalog, rows }, scope) {
  const ref = P53.analyze({ catalog, rows, asOf: now, days: scope.days, selectedLevel: scope.level, source: scope.source });
  const n = DG.normalizeContract(rows, now);
  assert.deepEqual(n.warnings, ref.warnings, '資料品質計數');
  const agg = ST.aggregate({ catalog, rows: n.rows, asOf: now, days: scope.days, level: scope.level, source: scope.source });
  const dg = DG.diagnose({ catalog, rows: n.rows, asOf: now, level: scope.level, source: scope.source });
  const tag = JSON.stringify(scope);
  assert.deepEqual(cnt(agg.current), cnt(ref.report), `report ${tag}`);
  assert.deepEqual(cnt(agg.history), cnt(ref.history), `history ${tag}`);
  assert.equal(agg.notInCatalog.n, ref.unmappedHistory, `unmapped ${tag}`);
  /* 字義診斷 */
  assert.equal(dg.senses.length, ref.senses.length);
  ref.senses.forEach((r, i) => {
    const m = dg.senses[i];
    assert.equal(m.senseId, r.senseId);
    assert.deepEqual(pickObs(m.obs), pickObs(r.obs), `obs ${r.senseId} ${tag}`);
    assert.deepEqual([m.R, m.S, m.index, m.signals, m.band, m.due, m.action, m.disagreement], [r.R, r.S, r.index, r.signals, r.band, r.due, r.action, r.disagreement], `diag ${r.senseId} ${tag}`);
  });
  /* 行動排序 */
  assert.deepEqual(DG.recommendations(dg.senses).map(x => x.senseId), P53.recommendations(ref.senses).map(x => x.senseId), `recommendations ${tag}`);
  /* 13 題型＋unknown：期間統計 (stats53) 與 30 天觀察 (diagnose53) */
  ref.typeStats.forEach(t => {
    const a = agg.byType.find(x => x.type === t.type);
    assert.deepEqual(cnt(a), cnt(t.report), `type report ${t.type} ${tag}`);
    if (t.obs) assert.deepEqual(pickObs(dg.types.find(x => x.type === t.type).obs), pickObs(t.obs), `type obs ${t.type} ${tag}`);
  });
  /* 涵蓋與級別 */
  const covEnough = dg.summary.enough, covStable = dg.summary.stable;
  assert.deepEqual([agg.coverage.covered, agg.coverage.total, covEnough, covStable, dg.summary.marked, dg.summary.due],
    [ref.coverage.covered, ref.coverage.total, ref.coverage.enough, ref.coverage.stable, ref.coverage.marked, ref.coverage.due], `coverage ${tag}`);
  ref.levels.forEach(g => {
    const a = agg.byLevel.find(x => x.level === g.key), d = dg.levels.find(x => x.level === g.key);
    assert.deepEqual([a.total, a.covered, a.c, a.w, a.u, a.n, d.stable, d.enough], [g.senses, g.covered, g.c, g.w, g.u, g.n, g.stable, g.enough], `level ${g.key} ${tag}`);
  });
  /* 詞條 (有作答的詞條；分母加總) */
  ref.entries.filter(g => g.n > 0).forEach(g => {
    const a = agg.byEntry.find(x => x.entryId === g.key);
    assert.deepEqual([a.total, a.covered, a.c, a.w, a.u, a.n, a.accuracy], [g.senses, g.covered, g.c, g.w, g.u, g.n, g.accuracy], `entry ${g.key} ${tag}`);
  });
  /* 每日 (臺灣日期，不補 0) */
  assert.deepEqual(agg.byDay.map(d => cnt(d)), ref.trend.map(d => cnt(d)), `trend ${tag}`);
  return { senses: dg.senses.length, evidence: dg.eligibility.evidence };
}

test('參考模型原檔未修改 (SHA-256)', () => {
  assert.equal(createHash('sha256').update(readFileSync(REF_PATH)).digest('hex'), REF_SHA);
});
test('參考模型與正式計算完全相同：7／30／90 天及全部 × 全部／L1／L3／L6 × 全部／Authored／Derived／其他', () => {
  const ds = dataset();
  let checked = 0;
  for (const days of [7, 30, 90, 'all']) for (const level of ['all', 1, 3, 6]) for (const source of ['all', 'authored', 'derived', 'other']) { compare(ds, { days, level, source }); checked++; }
  assert.equal(checked, 64);
});
test('參考模型與正式計算完全相同：另 3 組隨機種子、稀疏與密集資料', () => {
  for (const [seed, n, s] of [[11, 300, 200], [23, 20000, 600], [97, 4000, 30]]) compare(dataset(seed, n, s), { days: 30, level: 'all', source: 'all' });
});
