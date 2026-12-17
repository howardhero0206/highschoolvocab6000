/* Phase 5.4B 智慧選題壓力、確定性與效能量測 (Node 無頭環境；工程迴歸比較用，不代替實機驗收 I40)
   node tests/phase54b/stress.mjs --out <檔案.json> [--runs 3] [--history 100000]
   作答歷史為測試行程內產生的合成資料 (正式題號、字義、正式 buildQuiz 題目快照、scoring 計分；含未作答、放棄、作廢)，
   經正式 5.3 adapter53.adapt → diagnose53.diagnose (與 live53.evidenceNow 相同的純函式)，不寫入任何儲存空間。
   情境 (每個都量 冷＝新行程、暖＝同行程第二次)：
     A1 全部級別 自選 4 題型 (英翻中、中翻英、例句選擇、多義字) 50 題
     A2 全部級別 混合 200 題 (上限)
     A3 弱點 (既有弱點選取 300 字義) 智慧排序 30 題
     A4 單一級別 (L3) 自選全部 11 種普通題型 30 題
   每個情境：診斷 (adapt＋diagnose)、策略 (候選＋模型)、組卷 (buildQuiz＋提示) 分開計時；一般練習 (無提示) 對照；
   確定性 (同輸入兩次 JSON 完全相同)、正確性 (範圍內、題號／字義不重複、入選題在策略候選順序內或屬特殊題池)。 */
import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { installDiskFetch } from '../unit/helpers/disk-fetch.mjs';
import * as H from '../unit/helpers/p54a.mjs';
import { realModules, attemptOf, evidenceFrom } from '../unit/helpers/p54b.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SELF = fileURLToPath(import.meta.url);
const RUNS = Number(arg('--runs', 3));
const HISTORY = Number(arg('--history', 100000));
const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 16);
const NOW = Date.UTC(2026, 11, 16, 12);
const DAY = 86400000;
const SCENARIOS = ['A1', 'A2', 'A3', 'A4'];

/* 固定種子合成歷史：25 題一份；正式 buildQuiz 題目快照；10% 未作答、30% 答錯；5% 放棄；2% 份有作廢題 */
function history(M, data, n) {
  const { B } = M;
  const all = H.allScope(data);
  let x = 5402; const rnd = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 4294967296);
  const types = ['meaning-choice', 'word-choice', 'cloze-choice', 'polysemy', 'preposition', 'rare-sense', 'spelling', 'pos-choice'];
  const results = [], attempts = [];
  const avail = B.availability(all, { speech: true });
  for (let a = 0; results.length < n; a++) {
    const t = types[a % types.length];
    const k = Math.floor(rnd() * (all.length - 400));
    const scope = all.slice(k, k + 400);
    const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: [t], typesAuto: false, size: 'custom', customSize: 25 });
    const qs = B.buildQuiz({ data, cfg, scope, avail: B.availability(scope, { speech: true }), seed: 'p54b-st-' + a }).questions;
    if (!qs.length) continue;
    const at = NOW - Math.floor(rnd() * 120 * DAY) - 1000;
    const status = rnd() < 0.05 ? 'abandoned' : 'submitted';
    const voided = rnd() < 0.02 ? [{ questionId: qs[0].questionId, reason: 'revoked' }] : null;
    const { attempt, results: rs } = attemptOf(M, qs, { id: 'ST' + a, at, status, voided, how: () => { const o = rnd(); return o < 0.6 ? 'c' : o < 0.9 ? 'w' : 'u'; } });
    attempts.push(attempt);
    results.push(...rs);
  }
  results.length = Math.min(results.length, n);
  void avail;
  return { results, attempts };
}

async function child(scenario, phase) {
  installDiskFetch();
  const M = await realModules();
  const { bank, B } = M;
  const S54 = await import('../../js/quiz/strategy54.js');
  await M.D.loadData();
  const data = M.D.getData();
  await bank.loadBase();
  const ix = JSON.parse((await import('node:fs')).readFileSync(new URL('../../data/quiz/index.json', import.meta.url), 'utf8'));
  await bank.loadTypes(ix.types, [1, 2, 3, 4, 5, 6]);
  const hist = history(M, data, HISTORY);
  const all = H.allScope(data);
  const m0 = process.memoryUsage().heapUsed;
  let t = performance.now();
  const ev = evidenceFrom(M, data, { ...hist, asOf: NOW });
  const tDiag = performance.now() - t;
  let cfg, scope = all, entry = 'custom', onlySenseIds;
  if (scenario === 'A1') cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: ['meaning-choice', 'word-choice', 'cloze-choice', 'polysemy'], typesAuto: false, size: 50 });
  if (scenario === 'A2') { entry = 'mixed'; cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed', size: 'custom', customSize: 200 }); }
  if (scenario === 'A3') {
    entry = 'weakness';
    cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'weakness', size: 'custom', customSize: 30 });
    onlySenseIds = ev.diag.senses.filter(d => d.obs.latest === 'wrong').slice(0, 300).map(d => d.senseId);
  }
  if (scenario === 'A4') { scope = H.levelScope(data, 3); cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: ix.types.filter(x => !['gsat-mock', 'matching'].includes(x)), typesAuto: false, size: 30 }); }
  const avail = B.availability(scope, { speech: true });
  const seed = 'p54b-stress-' + scenario;
  const run = async () => {
    const t0 = performance.now();
    const r = await S54.adaptivePlan({ entry, strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed, asOf: NOW, speech: true, onlySenseIds, evidence: () => ev });
    const t1 = performance.now();
    const quiz = r.hints ? B.buildQuiz({ data, cfg, scope, avail, seed, ...r.hints }) : null;
    const t2 = performance.now();
    return { r, quiz, strategy: t1 - t0, build: t2 - t1 };
  };
  const first = await run();
  const second = phase === 'warm' ? await run() : null;
  const use = second || first;
  t = performance.now();
  const plain = B.buildQuiz({ data, cfg, scope, avail, seed, ...(onlySenseIds ? { senseOrder: onlySenseIds, onlyOrdered: true } : {}) });
  const tPlain = performance.now() - t;
  const m1 = process.memoryUsage().heapUsed;
  /* 正確性 */
  const q = use.quiz ? use.quiz.questions : [];
  const ids = new Set(scope.map(x => x.s.senseId));
  const allowed = onlySenseIds ? new Set(onlySenseIds) : ids;
  const senses = q.flatMap(x => (x.type === 'matching' ? x.pairs.map(p => p.senseId) : [x.senseId]));
  const ok = {
    status: use.r.status,
    inScope: senses.every(s => allowed.has(s) && ids.has(s)),
    uniqueIds: new Set(q.map(x => x.questionId)).size === q.length,
    uniqueSenses: new Set(senses).size === senses.length,
    inCandidateOrder: q.every(x => x.type === 'matching' || x.type === 'gsat-mock' || !(use.r.hints.candidateOrder.has(x.type + '|' + x.senseId)) || use.r.hints.candidateOrder.get(x.type + '|' + x.senseId).includes(x.questionId)),
    legal: q.every(x => x.type === 'matching' || x.type === 'gsat-mock' || (bank.questionById(x.questionId) && bank.usable(bank.questionById(x.questionId)))),
    admitted: q.every(x => use.r.hints.admit instanceof Map && use.r.hints.admit.has(x.questionId)) && !!(use.quiz && use.quiz.admission && use.quiz.admission.error === null),   // F54B-01
    deterministic: second ? JSON.stringify(first.r) === JSON.stringify(second.r) && JSON.stringify(first.quiz) === JSON.stringify(second.quiz) : null,
  };
  return {
    scenario, phase, history: { results: hist.results.length, attempts: hist.attempts.length, rows: ev.rows.length, exposures: use.r.info.exposures, abandoned: ev.quality.abandoned, voided: ev.quality.voidedResult },
    ms: { diagnosis: tDiag, strategy: use.strategy, build: use.build, total: tDiag + use.strategy + use.build, plainBuild: tPlain },
    heapMB: { start: Math.round(m0 / 1048576), end: Math.round(m1 / 1048576) },
    counts: use.r.plan ? { candidates: use.r.info.candidates, eligible: use.r.plan.counts.candidateRows, senses: use.r.plan.counts.distinctSenses, senseOrder: use.r.plan.senseOrder.length, prefixMix: use.r.plan.prefixMix, blocked: use.r.plan.blocked } : null,
    questions: q.length, plainQuestions: plain.questions.length, target: B.sizeOf(cfg), admission: use.quiz ? use.quiz.admission : null,
    hash: { plan: sha(JSON.stringify(use.r.plan)), quiz: sha(JSON.stringify(use.quiz)) },
    ok,
  };
}

if (process.argv.includes('--child')) {
  const out = await child(arg('--scenario'), arg('--phase'));
  process.stdout.write('\n@@RESULT@@' + JSON.stringify(out) + '\n');
  process.exit(0);
}

const report = { tool: 'tests/phase54b/stress.mjs', node: process.version, runs: RUNS, history: HISTORY, asOf: new Date(NOW).toISOString(), scenarios: {} };
for (const s of SCENARIOS) {
  const rows = { cold: [], warm: [] };
  for (const phase of ['cold', 'warm']) {
    for (let i = 0; i < RUNS; i++) {
      const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
      const p = spawnSync(process.execPath, ['--max-old-space-size=4096', SELF, '--child', '--scenario', s, '--phase', phase, '--history', String(HISTORY)], { encoding: 'utf8', env, maxBuffer: 1 << 26 });
      const m = (p.stdout || '').split('@@RESULT@@')[1];
      if (!m) { console.error(p.stderr); throw new Error('child failed ' + s + ' ' + phase); }
      rows[phase].push(JSON.parse(m));
    }
  }
  const stat = (list, k) => ({ median: Math.round(median(list.map(r => r.ms[k]))), max: Math.round(Math.max(...list.map(r => r.ms[k]))) });
  const keys = ['diagnosis', 'strategy', 'build', 'total', 'plainBuild'];
  const hashes = new Set(rows.cold.concat(rows.warm).map(r => r.hash.plan + '/' + r.hash.quiz));
  report.scenarios[s] = {
    cold: Object.fromEntries(keys.map(k => [k, stat(rows.cold, k)])),
    warm: Object.fromEntries(keys.map(k => [k, stat(rows.warm, k)])),
    heapMB: rows.cold.map(r => r.heapMB),
    sample: rows.warm[0],
    deterministicAcrossProcesses: hashes.size === 1,
    allOk: rows.cold.concat(rows.warm).every(r => r.ok.status === 'strategy-ready' && r.ok.inScope && r.ok.uniqueIds && r.ok.uniqueSenses && r.ok.inCandidateOrder && r.ok.legal && r.ok.admitted && r.ok.deterministic !== false),
  };
  console.log(s, JSON.stringify({ cold: report.scenarios[s].cold.total, warmStrategy: report.scenarios[s].warm.strategy, det: report.scenarios[s].deterministicAcrossProcesses, ok: report.scenarios[s].allOk, q: rows.warm[0].questions + '/' + rows.warm[0].target }));
}
report.pass = Object.values(report.scenarios).every(x => x.allOk && x.deterministicAcrossProcesses);
const out = arg('--out', null);
if (out) writeFileSync(out, JSON.stringify(report, null, 2));
console.log(report.pass ? 'PASS' : 'FAIL');
