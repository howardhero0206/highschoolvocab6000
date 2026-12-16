/* Phase 5.4A 效能量測 (T-A16；Node 無頭環境，只作工程迴歸比較，不代替實機 I40)
   node tests/phase54a/perf.mjs --out <檔案.json> [--runs 3] [--history 100000]
   每個情境分別用新版 (js/quiz) 與舊版凍結副本 (tests/fixtures/phase5-4a-legacy) 量測：
     冷：每次另起行程 (模組、題庫快取都是空的)，量 loadBase＋loadTypes＋組卷
     暖：同一行程先組一次，再連續量測
   情境：
     S1 全部級別 自選 例句選擇＋介系詞 200 題 (含全部多候選組)
     S2 全部級別 混合 200 題
     S3 錯題重測型 (10 萬筆作答歷史 → 錯題本統計＋D54-3 偏好題號＋preferType＋onlyOrdered) 200 題
   作答歷史為測試行程內產生的合成資料 (真實題號、字義)，不寫入任何儲存空間。 */
import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installDiskFetch } from '../unit/helpers/disk-fetch.mjs';
import * as H from '../unit/helpers/p54a.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SELF = fileURLToPath(import.meta.url);
const RUNS = Number(arg('--runs', 3));
const HISTORY = Number(arg('--history', 100000));
const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

async function measure(impl, scenario, phase) {
  installDiskFetch();
  const D = await import('../../js/data.js');
  const bank = impl === 'legacy' ? await import('../fixtures/phase5-4a-legacy/bank.js') : await import('../../js/quiz/bank.js');
  const B = impl === 'legacy' ? await import('../fixtures/phase5-4a-legacy/builder.js') : await import('../../js/quiz/builder.js');
  const NB = await import('../../js/quiz/notebook.js');
  const RP = await import('../../js/quiz/retest-prefer.js');
  await D.loadData();
  const data = D.getData();
  const all = H.allScope(data);
  const LEVELS = [1, 2, 3, 4, 5, 6];
  let cfg, scope = all, extra = {}, types;
  if (scenario === 'S1') { cfg = { ...H.cfgFor(B, 'cloze-choice', 'custom', 200), types: ['cloze-choice', 'preposition'] }; types = cfg.types; }
  if (scenario === 'S2') { cfg = { ...B.defaultConfig(), mode: 'mixed', size: 'custom', customSize: 200, typesAuto: false }; }
  let hist = null;
  if (scenario === 'S3') {
    const { rows } = await H.enumerateBank();
    const pool = rows.filter(r => r.type === 'cloze-choice' || r.type === 'preposition');
    let s = 12345; const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
    const attempts = new Map(); const results = [];
    const PER = 50;
    for (let a = 0; a * PER < HISTORY; a++) {
      const id = 'Q' + a.toString(36).toUpperCase().padStart(8, '0') + 'PERF';
      const qs = Array.from({ length: Math.min(PER, HISTORY - a * PER) }, () => pool[Math.floor(rnd() * pool.length)]);
      attempts.set(id, { attemptId: id, status: rnd() < 0.02 ? 'abandoned' : 'submitted', questions: qs.map(r => ({ questionId: r.questionId, type: r.type, senseId: r.senseId })), answers: [] });
      qs.forEach((r, i) => { const x = rnd(); results.push({ resultId: id + 'R' + i, at: 1700000000000 + a * 60000 + i, attemptId: id, qIndex: i, questionId: r.questionId, type: r.type, senseId: r.senseId, entryId: H.entryOf(r.senseId), outcome: x < 0.25 ? 'wrong' : x < 0.3 ? 'unanswered' : 'correct' }); });
    }
    hist = { attempts, results };
    types = ['cloze-choice', 'preposition'];
  }
  const t = {};
  let t0 = performance.now();
  await bank.loadBase();
  const needTypes = types || bank.indexInfo().types;
  await bank.loadTypes(needTypes, LEVELS);
  t.load = performance.now() - t0;
  const run = seed => {
    const r = {};
    let p0 = performance.now();
    if (scenario === 'S3') {
      const stats = NB.bySense(hist.results);
      const wrong = [...stats.values()].filter(m => m.wrong).sort((a, b) => b.lastWrongAt - a.lastWrongAt).map(m => m.senseId).slice(0, 200);
      const preferType = new Map(wrong.map(sid => { const m = stats.get(sid); return [sid, m.wrongResults[m.wrongResults.length - 1].type]; }));
      r.stats = performance.now() - p0; p0 = performance.now();
      const preferQuestion = impl === 'legacy' ? undefined : RP.preferQuestionMap(wrong, stats, id => hist.attempts.get(id) || null);
      r.prefer = performance.now() - p0;
      scope = H.scopeFrom(data, wrong);
      cfg = { ...B.defaultConfig(), mode: 'retest', size: 'custom', customSize: 200, typesAuto: false };
      extra = { senseOrder: wrong, preferType, preferQuestion, onlyOrdered: true };
      p0 = performance.now();
    }
    const avail = B.availability(scope, { speech: true });
    const out = B.buildQuiz({ data, cfg, scope, avail, seed, ...extra });
    r.build = performance.now() - p0;
    r.questions = out.questions.length;
    return r;
  };
  let first = run('perf-cold');
  if (phase === 'cold') return { ...t, ...first, total: t.load + first.build + (first.stats || 0) + (first.prefer || 0), heapMB: process.memoryUsage().heapUsed / 1e6 };
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(run('perf-warm-' + i));
  return { runs, heapMB: process.memoryUsage().heapUsed / 1e6 };
}

if (process.argv.includes('--child')) {
  const r = await measure(arg('--impl'), arg('--scenario'), arg('--phase'));
  process.stdout.write(JSON.stringify(r));
  process.exit(0);
}
const out = { generatedAt: new Date().toISOString(), node: process.version, runs: RUNS, history: HISTORY, note: 'Node 無頭環境 (CPU 未降速)；手機與桌機實機效能屬 5.4C I40，5.4A 只比較新舊版有無退化 (D-8：冷桌機 ≤2 s、手機 ≤4 s、暖 ≤300 ms)', scenarios: {} };
for (const sc of ['S1', 'S2', 'S3']) {
  out.scenarios[sc] = {};
  for (const impl of ['legacy', 'new']) {
    const cold = [];
    for (let i = 0; i < RUNS; i++) {
      const p = spawnSync(process.execPath, [SELF, '--child', '--impl', impl, '--scenario', sc, '--phase', 'cold', '--history', String(HISTORY)], { encoding: 'utf8', maxBuffer: 1 << 24 });
      if (p.status !== 0) throw new Error(p.stderr);
      cold.push(JSON.parse(p.stdout));
    }
    const wp = spawnSync(process.execPath, [SELF, '--child', '--impl', impl, '--scenario', sc, '--phase', 'warm', '--runs', String(RUNS), '--history', String(HISTORY)], { encoding: 'utf8', maxBuffer: 1 << 24 });
    if (wp.status !== 0) throw new Error(wp.stderr);
    const warm = JSON.parse(wp.stdout);
    const pick = (list, k) => list.map(x => x[k] || 0);
    out.scenarios[sc][impl] = {
      questions: cold[0].questions,
      cold: { totalMedian: median(pick(cold, 'total')), totalMax: Math.max(...pick(cold, 'total')), loadMedian: median(pick(cold, 'load')), buildMedian: median(pick(cold, 'build')), preferMedian: median(pick(cold, 'prefer')), statsMedian: median(pick(cold, 'stats')), heapMB: median(pick(cold, 'heapMB')), raw: cold },
      warm: { buildMedian: median(warm.runs.map(r => r.build + (r.prefer || 0) + (r.stats || 0))), buildMax: Math.max(...warm.runs.map(r => r.build + (r.prefer || 0) + (r.stats || 0))), raw: warm.runs },
    };
    console.log(sc, impl, JSON.stringify({ cold: out.scenarios[sc][impl].cold.totalMedian, warm: out.scenarios[sc][impl].warm.buildMedian }));
  }
}
const lim = { coldDesktopMs: 2000, warmMs: 300 };
out.d8 = Object.fromEntries(Object.entries(out.scenarios).map(([k, v]) => [k, { coldOk: v.new.cold.totalMax <= lim.coldDesktopMs, warmOk: v.new.warm.buildMax <= lim.warmMs }]));
out.result = Object.values(out.d8).every(x => x.coldOk && x.warmOk) ? 'PASS (無頭桌機基準；實機 PENDING 5.4C I40)' : 'CHECK';
writeFileSync(arg('--out', 'phase54a-perf.json'), JSON.stringify(out, null, 1));
console.log(out.result);
