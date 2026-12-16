#!/usr/bin/env node
/* ==========================================================================
   Phase 5.3A 唯讀聚合 端對端測試 (正式 data/，瀏覽器內實際組卷、計分、交卷寫入，再以新統計層分析)
   用法：node tests/e2e/phase5-3a.mjs [--out e2e-phase5-3a.json] [--perf 50000]
   驗證：
     1. 新使用者：分析不產生任何資料、正確率未知、對帳通過
     2. 實際紀錄 (13 題型、混合、正式考試、配對 0.25、作廢、跨臺灣午夜) ＋舊版備份匯入 (沒有 outcome／題號／題目 ID、放棄測驗、
        未知題型、不在目前字庫的字義、未來時間)：與既有學習分析、錯題本、每日統計及正式成績逐項對帳
     3. 唯讀：多種期間／級別／來源分析與對帳前後，IndexedDB 全部資料、localStorage 及 Cache Storage 完全相同
     4. 重新載入後結果相同；備份 formatVersion 1～6 匯入後可分析，v6 往返結果相同
     5. 儲存隔離：只使用 vocab6000 前綴
     6. 效能 (參考)：大量作答結果時冷／熱分析時間 (Headless Chromium，非實機)
   - 只讀正式資料，不寫入 repo；學習紀錄只存在測試瀏覽器內，不讀寫 GSAT Vocabulary Lab。
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 8762;
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const PERF_N = Number(args.perf || 50000);
const results = [];
const info = {};
const ok = (name, cond, msg = '') => { results.push({ name, pass: !!cond, info: String(msg) }); console.log(`${cond ? '✓' : '✗'} ${name}${msg !== '' ? ' — ' + msg : ''}`); };

async function newPage(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  await ctx.addInitScript(() => {
    try { if (!sessionStorage.getItem('__p53init')) { sessionStorage.setItem('__p53init', '1'); localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true })); } } catch (e) { /* noop */ }
  });
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  return p;
}
const boot = async (p, hash = '') => { await p.goto(BASE + '#/' + hash); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await p.waitForTimeout(400); };

/* 頁面內：IndexedDB 全部資料＋localStorage＋Cache Storage 的雜湊 (比對分析前後是否有任何寫入) */
const dump = p => p.evaluate(async () => {
  const S = await import('/highschoolvocab6000/js/store.js');
  const db = S.getDB();
  const out = { stores: {}, ls: {}, caches: [] };
  if (db) {
    const names = [...db.objectStoreNames];
    const t = db.transaction(names, 'readonly');
    const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    for (const n of names) { const os = t.objectStore(n); out.stores[n] = { keys: await rq(os.getAllKeys()), vals: await rq(os.getAll()) }; }
  }
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); out.ls[k] = localStorage.getItem(k); }
  try { out.caches = await caches.keys(); } catch (e) { out.caches = ['(unavailable)']; }
  const json = JSON.stringify(out, (k, v) => (v instanceof Set ? [...v] : v));
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  const hex = [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
  const counts = Object.fromEntries(Object.entries(out.stores).map(([k, v]) => [k, v.keys.length]));
  return { sha: hex.slice(0, 16), bytes: json.length, counts, lsKeys: Object.keys(out.ls).sort(), caches: out.caches };
});
/* 頁面內：多組期間／級別／來源分析＋對帳 */
const analyzeAll = (p, asOf) => p.evaluate(async asOf => {
  const L = await import('/highschoolvocab6000/js/analytics/live53.js');
  const E = await import('/highschoolvocab6000/js/analytics/engine.js');
  const Q = await import('/highschoolvocab6000/js/quiz/qstore.js');
  const v0 = E.getVersion(), c0 = JSON.stringify(Q.counts());
  L.clearMemo();
  const runs = [];
  for (const days of [7, 30, 90, 'all']) for (const level of ['all', 1, 3, 6]) for (const source of ['all', 'authored', 'derived', 'other']) {
    const a = L.analyze({ asOf, days, level, source });
    runs.push([days, level, source, a.stats.current.n, a.stats.history.n]);
  }
  const rec = L.reconcileNow(asOf);
  const cat = L.catalogInfo(asOf);
  return { runs, rec, cat, versionSame: v0 === E.getVersion(), countsSame: c0 === JSON.stringify(Q.counts()), algorithm: L.ALGORITHM_VERSION };
}, asOf);

/* 頁面內：以正式組卷、計分、交卷寫入 (與 runner.submit 相同的 attempt 結構) 產生紀錄 */
const makeHistory = p => p.evaluate(async () => {
  const D = (await import('/highschoolvocab6000/js/data.js')).getData();
  const bank = await import('/highschoolvocab6000/js/quiz/bank.js');
  const B = await import('/highschoolvocab6000/js/quiz/builder.js');
  const S = await import('/highschoolvocab6000/js/quiz/scoring.js');
  const Q = await import('/highschoolvocab6000/js/quiz/qstore.js');
  const T = await import('/highschoolvocab6000/js/quiz/types.js');
  const { DAY, dayStartOfIndex, dayIndex } = await import('/highschoolvocab6000/js/srs/time.js');
  const TYPES = T.QUIZ_TYPES.map(t => t.key);
  await bank.loadBase(); await bank.loadTypes(TYPES, [1, 2, 3, 4, 5, 6]);
  const scope = D.entries.flatMap(e => e.senses.map(s => ({ s, e })));
  const avail = B.availability(scope, { speech: true, levels: [1, 2, 3, 4, 5, 6] });
  const answerFor = (q, k) => {
    const m = k % 5;
    if (q.type === 'matching') { const n = q.pairs.length; if (m === 4) return null; if (m === 3) return [1, 0, ...Array.from({ length: n - 2 }, (_, i) => i + 2)]; if (m === 2) return [0, ...Array(n - 1).fill(null)]; return Array.from({ length: n }, (_, i) => i); }
    const typed = (T.TYPE_BY_KEY[q.type] || {}).input === 'typed';
    if (m === 4) return typed ? '' : null;
    if (m === 3) return typed ? 'zzqxv' : (q.correctIndex + 1) % q.options.length;
    return typed ? q.correctAnswer : q.correctIndex;
  };
  const now = Date.now();
  const midnight = dayStartOfIndex(dayIndex(now));
  const plan = [
    { mode: 'custom', types: TYPES, size: 80, at: now - 40 * DAY },
    { mode: 'custom', types: TYPES, size: 80, at: now - 8 * DAY, voidFirst: true },
    { mode: 'mixed', types: [], size: 50, at: now - 3 * DAY, style: 'exam' },
    { mode: 'custom', types: ['matching'], size: 6, at: midnight - 1 },
    { mode: 'custom', types: ['listening', 'listen-spell'], size: 10, at: midnight + 1000 < now ? midnight + 1000 : now - 1000 },
    { mode: 'custom', types: ['cloze-choice', 'polysemy'], size: 20, at: now - 3600000, quizMode: 'retest' },
  ];
  const made = [];
  let k = 0;
  for (const [i, x] of plan.entries()) {
    const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: x.mode, types: x.types, typesAuto: false, size: 'custom', customSize: x.size, style: x.style || 'practice' });
    let questions = B.buildQuiz({ data: D, cfg, scope, avail, seed: 'e2e-p53a-' + i }).questions;
    let voided;
    if (x.voidFirst) { voided = [{ questionId: questions[0].questionId, reason: 'revoked' }]; questions = questions.slice(1); }
    const answers = questions.map(q => ({ value: answerFor(q, k++), elapsedMs: 3000 }));
    const { graded, score } = S.scoreAttempt(questions, answers, { caseSensitive: false, allowVariants: true });
    const attempt = {
      attemptId: Q.newId('QA'), v: 1, status: 'submitted', submitReason: 'manual', createdAt: x.at - 600000, startedAt: x.at - 600000, submittedAt: x.at,
      style: x.style || 'practice', config: { ...cfg, mode: x.quizMode || cfg.mode }, label: 'E2E 5.3A', timing: { kind: 'none' }, opts: {},
      questions, answers: answers.map(a => ({ value: a.value ?? null, elapsedMs: a.elapsedMs, flagged: false, timedOut: false, plays: 0, hintUsed: false })),
      graded: graded.map(g => ({ points: g.points, correct: g.correct, outcome: g.outcome })), score, levelBefore: {}, levelAfter: {}, favAdded: [], generator: 'e2e', seed: 'e2e-p53a-' + i,
      ...(voided ? { voided } : {}),
    };
    const rs = S.resultsOf(attempt, graded);
    const r = await Q.submitAttempt(attempt, rs);
    made.push({ id: attempt.attemptId, ok: r.ok, n: rs.length, types: [...new Set(questions.map(q => q.type))].length, points: score.points });
  }
  /* 熟悉度及 FSRS 排程 (讓唯讀檢查涵蓋非空的 senseStates／reviewStates／reviewLogs) */
  const St = await import('/highschoolvocab6000/js/store.js');
  const srs = await import('/highschoolvocab6000/js/srs/engine.js');
  const es = D.entries.slice(300, 312);
  St.change(es.slice(0, 8).map((e, i) => ({ kind: 'sense', id: e.senses[0].senseId, entryId: e.entryId, level: (i % 4) + 1 })), 'E2E 5.3A');
  for (const [i, e] of es.entries()) await srs.rate({ sid: e.senses[0].senseId, eid: e.entryId, rating: i % 3 === 0 ? 'again' : 'good', now: now - (20 - i) * DAY, logId: 'E2E-P53A-' + i, label: 'e2e' });
  for (const [i, e] of es.slice(0, 6).entries()) await srs.rate({ sid: e.senses[0].senseId, eid: e.entryId, rating: 'good', now: now - (5 - i) * DAY, logId: 'E2E-P53A-B' + i, label: 'e2e' });
  return { made, counts: Q.counts(), srs: srs.allStates().length };
});

/* 舊版備份 (formatVersion 5) 合併匯入：沒有 outcome／題號／題目 ID 的結果、放棄測驗及其結果、未知題型、不在目前字庫的字義、未來時間 */
const importLegacy = p => p.evaluate(async () => {
  const B = await import('/highschoolvocab6000/js/backup.js');
  const D = (await import('/highschoolvocab6000/js/data.js')).getData();
  const DAY = 86400000, now = Date.now();
  const full = await B.buildBackup();
  const o = JSON.parse(JSON.stringify(full));
  o.formatVersion = 5; ['mine', 'prefs', 'flashcardSession', 'integrity', 'app'].forEach(f => delete o[f]);
  const sids = D.entries.slice(200, 210).map(e => e.senses[0]);
  let ghost = 'CEEC108-L2-0001-S099';
  if (D.senseToEntry.has(ghost)) ghost = 'CEEC108-L2-0001-S098';
  const extra = [];
  sids.slice(0, 4).forEach((s, i) => extra.push({ resultId: `OLDR${i}-0`, attemptId: `OLDR${i}`, senseId: s.senseId, type: 'meaning-choice', correct: i % 2 === 0, at: now - 300 * DAY - i * 1000 }));
  extra.push({ resultId: 'OLDX-0', attemptId: 'OLDX', qIndex: 0, senseId: sids[4].senseId, type: 'legacy-kind', outcome: 'wrong', correct: false, at: now - 100 * DAY });
  extra.push({ resultId: 'OLDG-0', attemptId: 'OLDG', qIndex: 0, senseId: ghost, type: 'cloze-choice', outcome: 'correct', correct: true, at: now - 50 * DAY });
  extra.push({ resultId: 'OLDF-0', attemptId: 'OLDF', qIndex: 0, senseId: sids[5].senseId, type: 'spelling', outcome: 'correct', correct: true, at: now + 3 * DAY });
  const abQ = [{ type: 'meaning-choice', senseId: sids[6].senseId, questionId: 'meaning-choice:' + sids[6].senseId, options: [], correctIndex: 0 }];
  o.quiz.attempts.push({ attemptId: 'OLDAB', v: 1, status: 'abandoned', createdAt: now - 20 * DAY, questions: abQ, answers: [{ value: 0 }], config: { mode: 'custom' } });
  extra.push({ resultId: 'OLDAB-0', attemptId: 'OLDAB', qIndex: 0, senseId: sids[6].senseId, type: 'meaning-choice', outcome: 'correct', correct: true, at: now - 20 * DAY });
  o.quiz.results.push(...extra);
  const x = await B.parseBackup(o);
  const ap = x.ok ? await B.applyBackup(x, 'merge', { noSafety: true, allowNoSafety: true }) : null;
  return { ok: x.ok, error: x.error || null, errors: ap ? ap.errors.length : -1, ghost, extra: extra.length };
});

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch();
try {
  /* ---------- 1. 新使用者 ---------- */
  {
    const p = await newPage(browser);
    await boot(p, 'analytics');
    await p.waitForTimeout(3000);
    const d0 = await dump(p);
    const asOf = await p.evaluate(() => Date.now());
    const r = await analyzeAll(p, asOf);
    await p.waitForTimeout(3000);
    const d1 = await dump(p);
    const all = r.runs.find(x => x[0] === 'all' && x[1] === 'all' && x[2] === 'all');
    ok('[新使用者] 分析結果 0 筆、對帳通過', all[3] === 0 && all[4] === 0 && r.rec.pass, JSON.stringify(r.rec.checks.filter(c => !c.pass)));
    const acc = await p.evaluate(async asOf => { const L = await import('/highschoolvocab6000/js/analytics/live53.js'); const a = L.analyze({ asOf, days: 30 }); return [a.stats.current.accuracy, a.stats.current.answeredAccuracy, a.stats.byDay.length, a.stats.coverage.total, a.stats.coverage.covered]; }, asOf);
    ok('[新使用者] 正確率為未知 (不顯示 0%)、沒有 0 筆的日子、涵蓋分母＝目前字庫字義數 (動態)', acc[0] === null && acc[1] === null && acc[2] === 0 && acc[3] > 0 && acc[4] === 0, JSON.stringify(acc));
    ok('[新使用者] 分析不寫入任何資料 (IndexedDB／localStorage／Cache Storage 雜湊相同)', d0.sha === d1.sha, `${d0.sha} → ${d1.sha}`);
    ok('[新使用者] 沒有錯誤', p.errs.length === 0, p.errs.join(' | '));
    await p.context().close();
  }

  /* ---------- 2～5. 實際紀錄、舊版備份、唯讀、重新載入、備份相容、隔離 ---------- */
  {
    const p = await newPage(browser);
    await boot(p);
    const h = await makeHistory(p);
    info.history = h;
    ok('[紀錄] 以正式組卷／計分／交卷寫入 6 份測驗 (含 13 題型、混合、正式考試、配對、聽力、重測)，另有熟悉度及 FSRS 評價', h.made.length === 6 && h.made.every(x => x.ok) && h.made[0].types === 13 && h.srs >= 12, JSON.stringify(h.made.map(x => [x.n, x.types, x.points])));
    const lg = await importLegacy(p);
    ok('[相容] 舊版備份 (formatVersion 5) 合併匯入：舊格式結果、放棄測驗、未知題型、不在字庫的字義、未來時間', lg.ok && lg.errors === 0, JSON.stringify(lg));
    await p.waitForTimeout(6000);        // 等候匯入後的背景快取寫入完成 (qstore 作答結果快取、分析快照)
    const d0 = await dump(p);
    await p.waitForTimeout(1500);
    const d0b = await dump(p);
    ok('[唯讀] 對照：不做任何操作時儲存內容穩定', d0.sha === d0b.sha, `${d0.sha} / ${d0b.sha}`);
    const asOf = await p.evaluate(() => Date.now());
    const r = await analyzeAll(p, asOf);
    info.reconcile = r.rec;
    const bad = r.rec.checks.filter(c => !c.pass);
    ok('[對帳] 與既有測驗表現、錯題本、每日統計、正式成績逐項一致', r.rec.pass, bad.map(c => `${c.key}: ${JSON.stringify(c.expected)} vs ${JSON.stringify(c.actual)} ${c.noteZh}`).join(' | ') || `${r.rec.checks.length} 項`);
    const q = r.rec.quality;
    ok('[對帳] 資料品質分類：放棄 1、未來時間 1、未知題型 1、不在字庫 1、舊紀錄無測驗 6、守恆', q.abandoned === 1 && q.future === 1 && q.unknownType === 1 && q.notInCatalog === 1 && q.noAttempt === 6 && q.raw === q.invalid + q.duplicate + q.conflict + q.conflictIds + q.future + q.abandoned + q.kept, JSON.stringify(q));
    const s = r.rec.summary;
    ok('[對帳] 全部有效歷史＝目前有效教材＋不在目前字庫；Authored＋Derived＋其他＝全部', s.history.n === s.current.n + s.notInCatalog.n && s.notInCatalog.n === 1 && s.bySource.authored.n + s.bySource.derived.n + s.bySource.other.n === s.history.n, JSON.stringify({ h: s.history.n, c: s.current.n, x: s.notInCatalog.n, src: [s.bySource.authored.n, s.bySource.derived.n, s.bySource.other.n] }));
    const fs = r.rec.checks.find(c => c.key === 'formal-score');
    ok('[對帳] 正式成績 (配對每組 0.25) 與結果列得分一致', fs && fs.pass && fs.expected >= 6, fs && fs.noteZh);
    ok('[唯讀] 64 組期間／級別／來源分析＋對帳後，分析引擎版本與測驗紀錄筆數不變', r.versionSame && r.countsSame && r.runs.length === 64);
    const mono = [7, 30, 90, 'all'].map(d => r.runs.find(x => x[0] === d && x[1] === 'all' && x[2] === 'all')[3]);
    ok('[統計] 期間越長筆數越多或相同 (7≤30≤90≤全部)', mono[0] <= mono[1] && mono[1] <= mono[2] && mono[2] <= mono[3], mono.join('≤'));
    const srcSum = [7, 30, 90, 'all'].every(d => { const g = src => r.runs.find(x => x[0] === d && x[1] === 'all' && x[2] === src)[4]; return g('authored') + g('derived') + g('other') === g('all'); });
    ok('[統計] 各期間 Authored＋Derived＋其他＝全部 (不混算)', srcSum);
    await p.waitForTimeout(3000);
    const d1 = await dump(p);
    ok('[唯讀] 分析及對帳前後 IndexedDB 全部資料 (含熟悉度、FSRS 排程及複習紀錄)、localStorage、Cache Storage 雜湊相同', d0.sha === d1.sha && d1.counts.senseStates > 0 && d1.counts.reviewStates > 0 && d1.counts.reviewLogs > 0, `${d0.sha} → ${d1.sha} (${JSON.stringify(d1.counts)})`);
    ok('[唯讀] 字庫摘要只讀取熟悉度及 FSRS：已評熟悉度、已排程、預估記憶保持率筆數與紀錄相符', r.cat && r.cat.level >= 8 && r.cat.reviewed === h.srs && r.cat.recall <= r.cat.reviewed && r.cat.total > 0, JSON.stringify(r.cat));
    info.storage = d1;

    /* 重新載入後結果相同 */
    await p.reload(); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await p.waitForTimeout(500);
    const r2 = await analyzeAll(p, asOf);
    ok('[重新載入] 同一分析時間的結果與對帳完全相同', r2.rec.pass && JSON.stringify(r2.runs) === JSON.stringify(r.runs) && JSON.stringify(r2.rec.summary) === JSON.stringify(r.rec.summary));

    /* 備份：formatVersion 6 往返；1～6 匯入後可分析 */
    const bk = await p.evaluate(async () => { const B = await import('/highschoolvocab6000/js/backup.js'); return B.buildBackup(); });
    ok('[備份] 5.3A 不改變備份格式 (formatVersion 6)', bk.formatVersion === 6, String(bk.formatVersion));
    const p2 = await newPage(browser);
    await boot(p2);
    const vers = await p2.evaluate(async ({ bk, asOf }) => {
      const B = await import('/highschoolvocab6000/js/backup.js');
      const L = await import('/highschoolvocab6000/js/analytics/live53.js');
      const ADDED = { 2: ['srs'], 3: ['quiz', 'quizSettings'], 4: ['planner'], 5: ['analytics'], 6: ['mine', 'prefs', 'flashcardSession', 'integrity', 'app'] };
      const out = {};
      for (const v of [6, 1, 2, 3, 4, 5]) {
        const o = JSON.parse(JSON.stringify(bk)); o.formatVersion = v;
        Object.entries(ADDED).forEach(([k, f]) => { if (Number(k) > v) f.forEach(x => delete o[x]); });
        if (v < 6) delete o.integrity;
        const x = await B.parseBackup(o);
        const ap = x.ok ? await B.applyBackup(x, 'replace', { noSafety: true, allowNoSafety: true }) : null;
        L.clearMemo();
        const rec = L.reconcileNow(asOf);
        out[v] = { ok: x.ok, errors: ap ? ap.errors.length : -1, pass: rec.pass, history: rec.summary.history.n, current: rec.summary.current.n, acc: rec.summary.current.accuracy, nic: rec.summary.notInCatalog.n };
      }
      return out;
    }, { bk, asOf });
    info.backup = vers;
    const src = r.rec.summary;
    ok('[備份] v6 往返 (覆蓋匯入到新瀏覽器) 後分析結果相同', vers[6].ok && vers[6].pass && vers[6].history === src.history.n && vers[6].current === src.current.n && vers[6].nic === src.notInCatalog.n, JSON.stringify(vers[6]));
    ok('[備份] v1～v2 (沒有測驗區段) 覆蓋匯入：依既有規則保留目前測驗紀錄，分析結果不變、對帳通過', [1, 2].every(v => vers[v].ok && vers[v].errors === 0 && vers[v].pass && vers[v].history === src.history.n), JSON.stringify([1, 2].map(v => vers[v])));
    ok('[備份] v3～v5 (有測驗區段) 覆蓋匯入後分析結果與原紀錄相同、對帳通過', [3, 4, 5].every(v => vers[v].ok && vers[v].errors === 0 && vers[v].pass && vers[v].history === src.history.n && vers[v].nic === src.notInCatalog.n), JSON.stringify([3, 4, 5].map(v => vers[v])));
    const p3 = await newPage(browser);
    await boot(p3);
    const v1new = await p3.evaluate(async ({ bk, asOf }) => {
      const B = await import('/highschoolvocab6000/js/backup.js');
      const L = await import('/highschoolvocab6000/js/analytics/live53.js');
      const o = JSON.parse(JSON.stringify(bk)); o.formatVersion = 1;
      ['srs', 'quiz', 'quizSettings', 'planner', 'analytics', 'mine', 'prefs', 'flashcardSession', 'integrity', 'app'].forEach(f => delete o[f]);
      const x = await B.parseBackup(o);
      const ap = x.ok ? await B.applyBackup(x, 'replace', { noSafety: true, allowNoSafety: true }) : null;
      const rec = L.reconcileNow(asOf);
      return { ok: x.ok, errors: ap ? ap.errors.length : -1, pass: rec.pass, history: rec.summary.history.n, acc: rec.summary.current.accuracy };
    }, { bk, asOf });
    ok('[備份] v1 匯入到新瀏覽器：沒有測驗紀錄、正確率未知、對帳通過', v1new.ok && v1new.errors === 0 && v1new.pass && v1new.history === 0 && v1new.acc === null, JSON.stringify(v1new));
    await p3.context().close();

    /* 隔離 */
    const iso = await p.evaluate(async () => ({ ls: Object.keys(localStorage), dbs: indexedDB.databases ? (await indexedDB.databases()).map(d => d.name) : null, caches: await caches.keys() }));
    ok('[隔離] localStorage 只有 vocab6000Lab. 前綴、IndexedDB 只有 vocab6000-lab、沒有其他網站的 Cache', iso.ls.every(k => k.startsWith('vocab6000Lab.')) && (!iso.dbs || iso.dbs.every(n => n === 'vocab6000-lab')) && iso.caches.every(k => k.startsWith('vocab6000-lab-')), JSON.stringify(iso));
    ok('[紀錄] 沒有錯誤', p.errs.length === 0 && p2.errs.length === 0, [...p.errs, ...p2.errs].join(' | '));
    await p2.context().close();
    await p.context().close();
  }

  /* ---------- 6. 效能 (參考值)：大量作答結果 ---------- */
  if (PERF_N > 0) {
    const p = await newPage(browser);
    await boot(p);
    const perf = await p.evaluate(async N => {
      const B = await import('/highschoolvocab6000/js/backup.js');
      const D = (await import('/highschoolvocab6000/js/data.js')).getData();
      const T = await import('/highschoolvocab6000/js/quiz/types.js');
      const L = await import('/highschoolvocab6000/js/analytics/live53.js');
      const sids = D.entries.flatMap(e => e.senses.map(s => s.senseId));
      const TYPES = T.QUIZ_TYPES.map(t => t.key);
      const now = Date.now(), DAY = 86400000;
      let x = 12345; const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      const results = [];
      for (let i = 0; i < N; i++) {
        const o = rnd(); const outcome = o < 0.62 ? 'correct' : o < 0.9 ? 'wrong' : 'unanswered';
        results.push({ resultId: `PF${Math.floor(i / 20)}-${i % 20}`, attemptId: `PF${Math.floor(i / 20)}`, qIndex: i % 20, senseId: sids[Math.floor(rnd() * sids.length)], type: TYPES[Math.floor(rnd() * TYPES.length)], outcome, correct: outcome === 'correct', at: now - Math.floor(rnd() * 365 * DAY) - 1000 });
      }
      const bk = await B.buildBackup();
      const o = { ...bk, formatVersion: 5, quiz: { ...bk.quiz, results } };
      ['mine', 'prefs', 'flashcardSession', 'integrity', 'app'].forEach(f => delete o[f]);
      const px = await B.parseBackup(o);
      await B.applyBackup(px, 'replace', { noSafety: true, allowNoSafety: true });
      const t = () => performance.now();
      const asOf = Date.now();
      const times = { cold30: [], warm30: [], day90: [], reconcile: [] };
      for (let k = 0; k < 3; k++) {
        L.clearMemo();
        let a = t(); L.analyze({ asOf: asOf + k, days: 30 }); times.cold30.push(t() - a);
        a = t(); L.analyze({ asOf: asOf + k, days: 30 }); times.warm30.push(t() - a);
        a = t(); L.analyze({ asOf: asOf + k, days: 90, level: 3, source: 'derived' }); times.day90.push(t() - a);
        a = t(); const rec = L.reconcileNow(asOf + k); times.reconcile.push(t() - a);
        if (!rec.pass) return { fail: rec.checks.filter(c => !c.pass) };
      }
      const med = v => v.slice().sort((a, b) => a - b)[1];
      return { n: N, cold30: med(times.cold30), warm30: med(times.warm30), day90: med(times.day90), reconcile: med(times.reconcile), raw: times };
    }, PERF_N);
    info.perf = perf;
    ok(`[效能] ${PERF_N} 筆作答結果：分析可完成且對帳通過 (Headless Chromium 參考值，非實機；D-8 門檻由 phase5-3b 以 10 萬筆驗證)`, perf && !perf.fail, perf.fail ? JSON.stringify(perf.fail) : `冷 30 天 ${perf.cold30.toFixed(0)} ms、熱 ${perf.warm30.toFixed(1)} ms、90 天＋L3＋Derived ${perf.day90.toFixed(0)} ms、對帳 ${perf.reconcile.toFixed(0)} ms`);
    await p.context().close();
  }
} catch (e) {
  ok('執行過程沒有例外', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e));
} finally {
  await browser.close();
  server.kill();
}
const pass = results.filter(r => r.pass).length;
console.log(`\nPhase 5.3A E2E：${pass}/${results.length} 通過`);
if (args.out) writeFileSync(resolve(args.out), JSON.stringify({ pass, total: results.length, results, info }, null, 1));
process.exit(pass === results.length ? 0 : 1);
