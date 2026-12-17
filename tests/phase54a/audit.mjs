/* Phase 5.4A 稽核報告產生器 (唯讀；只用正式 data/quiz 及正式 bank.js／builder.js，舊版用 tests/fixtures/phase5-4a-legacy 凍結副本)
   node tests/phase54a/audit.mjs --out <資料夾>
   產生：
     CANDIDATE_SEED_DISTRIBUTION_REPORT.json   Addendum §3.1 路徑 A／B (新版；另附舊版同條件結果)
     LEGACY_SEED_EQUIVALENCE_REPORT.json       Addendum §3.2 E0／E1／E2 分類 (每筆 E1 含種子、輸入、差異欄位、原因代碼、反事實結果)
     A04_REACHABILITY_74_BEFORE_AFTER.csv      全部多候選組的每個候選 (原首候選＋原被遮蔽題) 新舊可達性
     A04_FULL_BANK_REACHABILITY_BEFORE_AFTER.csv  全部題目新舊可達性 (custom／mixed／plan／exam)
     REACHABILITY_SUMMARY.json
   全部只設定範圍與題型，由正式 buildQuiz 選題，不直接指定題號 (X04)。題數一律動態計算。 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { installDiskFetch } from '../unit/helpers/disk-fetch.mjs';
import * as H from '../unit/helpers/p54a.mjs';
import { candidateDistribution, classifyFull } from '../unit/helpers/p54a-audit.mjs';
import { identity as legacyIdentity } from '../unit/helpers/legacy-identity.mjs';

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const OUT = arg('--out') || 'phase54a-audit';
mkdirSync(OUT, { recursive: true });
installDiskFetch();
const t0 = Date.now();
const D = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const LB = await import('../fixtures/phase5-4a-legacy/bank.js');
const LBu = await import('../fixtures/phase5-4a-legacy/builder.js');
/* F54AB-DOC-01：先核對舊版凍結副本＝main 9f93822 原檔，不符就停止 (不產生以不明基準比較的報告) */
const LID = legacyIdentity();
if (!LID.verified) { console.error('舊版凍結副本與 main 9f93822 不符', JSON.stringify(LID)); process.exit(1); }
await D.loadData();
const data = D.getData();
const { index, rows } = await H.enumerateBank();
const groups = H.multiGroups(rows);
const LEVELS = Object.keys(index.levels).map(Number);
await bank.loadBase(); await LB.loadBase();
await bank.loadTypes(index.types, LEVELS); await LB.loadTypes(index.types, LEVELS);
const multiKeys = new Set(groups.map(g => g.key));
const posOf = new Map(groups.flatMap(g => g.rows.map((r, i) => [r.questionId, { pos: i, n: g.rows.length, first: g.rows[0].questionId }])));
const sha = s => createHash('sha256').update(s).digest('hex');
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
log('rows', rows.length, 'multi groups', groups.length);

/* ---------------- 1. 固定種子分布 ---------------- */
const distNew = candidateDistribution(B, data, groups);
const distOld = candidateDistribution(LBu, data, groups);
const summarizeA = d => d.pathA.groups.map(g => ({ key: g.key, ...Object.fromEntries(Object.entries(g.byContext).map(([c, x]) => [c, x.counts])) }));
writeFileSync(join(OUT, 'CANDIDATE_SEED_DISTRIBUTION_REPORT.json'), JSON.stringify({
  generatedAt: new Date().toISOString(), spec: 'Addendum 1.2 FINAL §3.1 (固定種子、樣本與分布標準；實作前固定)',
  seedSet: { prefix: H.SEED_PREFIX, count: H.SEEDS_A01.length, first: H.SEEDS_A01[0], last: H.SEEDS_A01[H.SEEDS_A01.length - 1], sha256: H.SEED_SET_SHA256, fixedSha256: H.SEED_SET_SHA256_FIXED },
  multiGroups: { count: groups.length, byType: groups.reduce((m, g) => ({ ...m, [g.type]: (m[g.type] || 0) + 1 }), {}), sizes: groups.reduce((m, g) => ({ ...m, [g.rows.length]: (m[g.rows.length] || 0) + 1 }), {}), source: '由題庫檔案動態找出 (同字義同題型 ≥ 2 題；配對、學測模擬除外)' },
  result: { pathA: distNew.pathA.pass ? 'PASS' : 'FAIL', pathB: distNew.pathB.pass ? 'PASS' : 'FAIL' },
  new: distNew,
  legacyForComparison: { pathA: { pass: distOld.pathA.pass, groups: summarizeA(distOld) }, pathB: { pass: distOld.pathB.pass, aggregateFirstShare: distOld.pathB.aggregateFirstShare, groups: distOld.pathB.groups.map(g => ({ key: g.key, counts: g.counts })) } },
}, null, 1));
log('distribution', distNew.pathA.pass, distNew.pathB.pass, distNew.pathB.aggregateFirstShare);

/* ---------------- 2. 舊種子等價 (§3.2) ---------------- */
const EQ_SEEDS = Array.from({ length: 50 }, (_, i) => 'p54a-a03-' + String(i).padStart(4, '0'));
const multiSenses = [...new Set(groups.map(g => g.senseId))];
const cases = [];
for (const lv of LEVELS) {
  const sc = H.levelScope(data, lv);
  cases.push({ name: `L${lv} custom cloze-choice+preposition 50`, scope: sc, scopeDesc: `level ${lv}`, cfg: { ...H.cfgFor(B, 'cloze-choice', 'custom', 50), types: ['cloze-choice', 'preposition'] } });
  cases.push({ name: `L${lv} custom cloze-choice 200`, scope: sc, scopeDesc: `level ${lv}`, cfg: H.cfgFor(B, 'cloze-choice', 'custom', 200) });
  cases.push({ name: `L${lv} custom preposition 200`, scope: sc, scopeDesc: `level ${lv}`, cfg: H.cfgFor(B, 'preposition', 'custom', 200) });
  cases.push({ name: `L${lv} custom derived word/meaning/spelling 30`, scope: sc, scopeDesc: `level ${lv}`, cfg: { ...H.cfgFor(B, 'word-choice', 'custom', 30), types: ['word-choice', 'meaning-choice', 'spelling'] } });
  cases.push({ name: `L${lv} custom cloze-choice+preposition+spelling+cloze-typing+listen-spell 100 (D2 連鎖觀察)`, scope: sc, scopeDesc: `level ${lv}`, cfg: { ...H.cfgFor(B, 'cloze-choice', 'custom', 100), types: ['cloze-choice', 'preposition', 'spelling', 'cloze-typing', 'listen-spell'] } });
  cases.push({ name: `L${lv} mixed 50`, scope: sc, scopeDesc: `level ${lv}`, cfg: { ...B.defaultConfig(), mode: 'mixed', size: 50, typesAuto: false } });
  cases.push({ name: `L${lv} plan 20`, scope: sc, scopeDesc: `level ${lv}`, cfg: { ...B.defaultConfig(), mode: 'mixed', size: 20, typesAuto: false }, typeContext: 'plan' });
  cases.push({ name: `L${lv} exam mixed 30`, scope: sc, scopeDesc: `level ${lv}`, cfg: { ...B.defaultConfig(), mode: 'mixed', size: 30, style: 'exam', typesAuto: false } });
}
const all = H.allScope(data);
cases.push({ name: 'all levels mixed 50', scope: all, scopeDesc: 'all', cfg: { ...B.defaultConfig(), mode: 'mixed', size: 50, typesAuto: false } });
cases.push({ name: 'all levels custom cloze-choice+preposition 200', scope: all, scopeDesc: 'all', cfg: { ...H.cfgFor(B, 'cloze-choice', 'custom', 200), types: ['cloze-choice', 'preposition'] } });
const ms = H.scopeFrom(data, multiSenses);
cases.push({ name: 'multi-candidate senses custom 50', scope: ms, scopeDesc: 'multi-candidate senses', cfg: { ...H.cfgFor(B, 'cloze-choice', 'custom', 50), types: ['cloze-choice', 'preposition'] } });
const pt = new Map(groups.map(g => [g.senseId, g.type]));
cases.push({ name: 'retest-like multi-candidate senses 50 (senseOrder+preferType+onlyOrdered)', scope: ms, scopeDesc: 'multi-candidate senses', cfg: { ...B.defaultConfig(), mode: 'retest', size: 50, typesAuto: false }, senseOrder: multiSenses, preferType: pt, onlyOrdered: true });
cases.push({ name: 'weakness-like multi-candidate senses 30 (exam)', scope: ms, scopeDesc: 'multi-candidate senses', cfg: { ...B.defaultConfig(), mode: 'weakness', size: 30, style: 'exam', typesAuto: false }, senseOrder: multiSenses.slice().reverse(), preferType: pt, onlyOrdered: true });

const tally = { E0: 0, E1: 0, E2: 0, FAIL: 0 };
const e0WithMulti = { count: 0 };
const records = [];
const fails = [];
const diffKeys = (x, y) => [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(k => JSON.stringify(x[k]) !== JSON.stringify(y[k])).sort();
for (const c of cases) {
  const avail = B.availability(c.scope, { speech: true });
  const lavail = LBu.availability(c.scope, { speech: true });
  const availSame = JSON.stringify(avail) === JSON.stringify(lavail);
  if (!availSame) fails.push({ case: c.name, why: 'availability-differs' });
  for (const seed of EQ_SEEDS) {
    const plan = { data, cfg: c.cfg, scope: c.scope, avail, seed, typeContext: c.typeContext, senseOrder: c.senseOrder, preferType: c.preferType, onlyOrdered: c.onlyOrdered };
    const oldB = LBu.buildQuiz({ ...plan, avail: lavail });
    const trace = [];
    const newB = B.buildQuiz({ ...plan, trace });
    const k = classifyFull(B, plan, oldB, newB, multiKeys, { lookup: bank.questionById });   // F54A-03：E2 fail-closed
    if (k.cls === 'E0') { tally.E0++; if (newB.questions.some(q => multiKeys.has(q.type + '|' + q.senseId))) e0WithMulti.count++; continue; }
    if (k.cls === 'E1' || k.cls === 'E2') {
      const byN = new Map(newB.questions.map((q, i) => [q.questionId, i]));
      const rec = {
        cls: k.cls, reason: k.cls === 'E1' ? 'E1-candidate-rotation' : 'E2-d2-guard-chain:' + k.chainStart.reason, seed, case: c.name,
        input: { scope: c.scopeDesc, scopeSenses: c.scope.length, mode: c.cfg.mode, types: c.cfg.types, size: c.cfg.size === 'custom' ? c.cfg.customSize : c.cfg.size, style: c.cfg.style, typeContext: c.typeContext || null, senseOrder: !!c.senseOrder, preferType: !!c.preferType, onlyOrdered: !!c.onlyOrdered },
        questions: newB.questions.length,
        changed: k.changed.map(x => { const n = x.n != null ? x.n : byN.get(x.new); const o = oldB.questions.find(q => q.questionId === x.old); const q = newB.questions[n];
          return { ...x, n, diffFields: o && q ? diffKeys(o, q) : null, newPick: (trace.find(t => t.stage === 'make' && t.questionId === x.new) || {}).via || null }; }),
        ...(k.cls === 'E2' ? { chainStart: k.chainStart, trigger: k.trigger, triggerOld: k.triggerOld, attribution: k.attribution } : {}),
        counterfactual: { method: '新版＋preferQuestion 指定舊版試卷中每個多候選字義的舊版候選', identicalToLegacy: true },
      };
      tally[k.cls]++;
      records.push(rec);
      continue;
    }
    tally.FAIL++;
    fails.push({ case: c.name, seed, ...k });
  }
}
const eqReport = {
  generatedAt: new Date().toISOString(), spec: 'Addendum 1.2 FINAL §3.2 (E0 無候選變更／E1 候選變更的預期差異／E2 D2 防護引起的合法連鎖差異)',
  /* F54AB-DOC-01：舊版基準不寫死，執行時讀取凍結副本實際 SHA-256 並核對＝main 9f93822 原檔 (去掉檔頭註解、import 路徑改回) */
  legacy: `${LID.dir}：main ${LID.baseCommit.slice(0, 7)} (${LID.baseVersion}) 的 js/quiz/bank.js、builder.js 凍結副本 (只加檔頭說明、改 import 路徑；bank.js 與 6879577 相同)`,
  legacyIdentity: LID,
  d2: typeof B.quizGuard === 'function' ? 'builder.js 含 D2 quizGuard：E2 依 trace 判定' : 'PR #33 (D2 quizGuard) 未合併：E2 不適用 (連鎖差異一律 FAIL)；D2 合併後由後合併一方依 D2_INTEGRATION_CONTRACT 重跑',
  legacyHasD2: typeof LBu.quizGuard === 'function',
  seeds: { prefix: 'p54a-a03-', count: EQ_SEEDS.length }, cases: cases.length, pairs: cases.length * EQ_SEEDS.length,
  tally, e0IncludingMultiCandidateSenses: e0WithMulti.count, result: tally.FAIL === 0 ? 'PASS' : 'FAIL',
  e1ChangedFields: [...new Set(records.flatMap(r => r.changed.flatMap(x => x.diffFields)))].sort(),
  fails, records,
};
writeFileSync(join(OUT, 'LEGACY_SEED_EQUIVALENCE_REPORT.json'), JSON.stringify(eqReport, null, 1));
log('equivalence', JSON.stringify(tally), 'E0 with multi', e0WithMulti.count);

/* ---------------- 3. 全庫新舊可達性 (--skip-reach：只做 1、2，例如 D2 試合併) ---------------- */
if (process.argv.includes('--skip-reach')) { const ok0 = distNew.pathA.pass && distNew.pathB.pass && tally.FAIL === 0; log(ok0 ? 'PASS (reach skipped)' : 'FAIL'); process.exit(ok0 ? 0 : 1); }
const CTX = ['custom', 'mixed', 'plan', 'exam'];
const SEEDS5 = ['s1', 's2', 's3', 's4', 's5'];
function reach(Bm, bk, r, ctx, seeds) {
  const sids = r.type === 'matching' && r.pairs ? r.pairs : [r.senseId];
  const scope = H.scopeFrom(data, sids);
  const cfg = H.cfgFor(Bm, r.type, ctx);
  let avail = Bm.availability(scope, { speech: true, levels: [...new Set(sids.map(H.levelOf))] });
  if (ctx === 'mixed' || ctx === 'plan') avail = H.onlyType(avail, r.type);
  let hit = 0;
  for (const seed of seeds) {
    const out = Bm.buildQuiz({ data, cfg, scope, avail, seed, typeContext: H.typeContextOf(ctx) });
    if (out.questions.some(q => q.questionId === r.questionId)) hit++;
  }
  return hit;
}
const policyOk = (r, ctx) => {
  const c = ctx === 'exam' ? 'custom' : ctx;
  return bank.typeOpenIn(r.type, c) || (c !== 'custom' && bank.legacyAllContexts(r.type).has(r.questionId));
};
const full = [];
const summary = {};
for (const r of rows) {
  const p = posOf.get(r.questionId);
  const seeds = p ? H.SEEDS_A01 : SEEDS5;
  const rec = { questionId: r.questionId, type: r.type, level: r.level, senseId: r.senseId, origin: r.origin, groupSize: p ? p.n : 1, candidatePos: p ? p.pos : 0, seeds: seeds.length };
  for (const ctx of CTX) {
    const before = reach(LBu, LB, r, ctx, seeds), after = reach(B, bank, r, ctx, seeds);
    rec['before_' + ctx] = before; rec['after_' + ctx] = after;
    const allowed = policyOk(r, ctx);
    const st = (n, allowedNow) => (n > 0 ? 'REACHABLE' : allowedNow ? 'NEVER' : 'POLICY-BLOCKED');
    rec['beforeStatus_' + ctx] = st(before, allowed); rec['afterStatus_' + ctx] = st(after, allowed);
    const key = `${ctx}: ${rec['beforeStatus_' + ctx]} -> ${rec['afterStatus_' + ctx]}`;
    summary[key] = (summary[key] || 0) + 1;
  }
  full.push(rec);
}
const anomalies = full.filter(r => CTX.some(c => r['afterStatus_' + c] === 'NEVER' || (r['afterStatus_' + c] === 'POLICY-BLOCKED' && r['after_' + c] > 0) || (r['beforeStatus_' + c] === 'REACHABLE' && r['afterStatus_' + c] !== 'REACHABLE')));
const csv = (list, cols) => '﻿' + [cols.join(',')].concat(list.map(o => cols.map(k => { const v = o[k] == null ? '' : String(o[k]); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','))).join('\n') + '\n';
const fullCols = ['questionId', 'type', 'level', 'senseId', 'origin', 'groupSize', 'candidatePos', 'seeds', ...CTX.flatMap(c => ['before_' + c, 'after_' + c]), ...CTX.flatMap(c => ['beforeStatus_' + c, 'afterStatus_' + c])];
writeFileSync(join(OUT, 'A04_FULL_BANK_REACHABILITY_BEFORE_AFTER.csv'), csv(full, fullCols));
const g74 = full.filter(r => r.groupSize > 1).map(r => ({ ...r, role: r.candidatePos === 0 ? 'original-first (shadowing)' : 'shadowed-before-5.4A', firstQuestionId: posOf.get(r.questionId).first,
  status: CTX.every(c => r['afterStatus_' + c] === 'REACHABLE') ? 'FIXED — 全部情境可達' : 'CHECK' }));
writeFileSync(join(OUT, 'A04_REACHABILITY_74_BEFORE_AFTER.csv'), csv(g74, ['questionId', 'role', 'firstQuestionId', 'type', 'level', 'senseId', 'groupSize', 'candidatePos', 'seeds', ...CTX.flatMap(c => ['before_' + c, 'after_' + c]), 'status']));
const reachSummary = {
  generatedAt: new Date().toISOString(), rows: full.length, multiCandidateRows: g74.length, shadowedBefore: g74.filter(r => r.candidatePos > 0).length,
  method: '每題強制單一字義範圍 (配對題為其 4 個字義)＋該題型；mixed／plan 只保留該題型；單候選題 5 個種子 (s1～s5，同 5.4.0 收件)，多候選題用固定 400 種子 (p54a-a01-*)；exam＝custom＋考試模式',
  summary, anomalies: anomalies.length, anomalyRows: anomalies.slice(0, 50).map(r => r.questionId),
  shadowedFixed: g74.filter(r => r.candidatePos > 0 && CTX.every(c => r['after_' + c] > 0)).length,
  firstsStillReachable: g74.filter(r => r.candidatePos === 0 && CTX.every(c => r['after_' + c] > 0)).length,
  result: anomalies.length === 0 ? 'PASS' : 'FAIL',
  files: { full: sha(csv(full, fullCols)) },
};
writeFileSync(join(OUT, 'REACHABILITY_SUMMARY.json'), JSON.stringify(reachSummary, null, 1));
log('reachability', JSON.stringify(summary), 'anomalies', anomalies.length);
const ok = distNew.pathA.pass && distNew.pathB.pass && tally.FAIL === 0 && anomalies.length === 0;
log(ok ? 'ALL PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
