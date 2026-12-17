#!/usr/bin/env node
/* ==========================================================================
   Phase 5.4B 智慧選題策略引擎 端對端測試 (正式 data/，瀏覽器內以網站模組實際計算；不接學生端介面)
   用法：node tests/e2e/phase5-4b.mjs [--out e2e-phase5-4b.json] [--perf 100000]
   驗證：
     1. [I26／I27] 一般練習、考試、錯題重測、學習計畫、未確認 → 交回原流程 (不載入 5.3 分析模組)；預設不是智慧選題
     2. [I21～I25] 網站實際交卷產生的紀錄經 live53.evidenceNow → 策略 → buildQuiz：弱字義優先、範圍內、題型合法、5:3:2 前綴
     3. [I30] 計算策略、預覽組卷 (不開始作答)、取消前後 IndexedDB／localStorage／Cache 雜湊相同；沒有草稿、沒有新紀錄
     4. [I29] 同 seed／asOf 重算結果相同
     5. 學生端畫面沒有智慧選題入口 (5.4C 才接)；沒有錯誤、沒有外部請求
     6. 效能：10 萬筆作答結果 (正式題號與快照) 冷計算 (診斷＋策略＋組卷) 與暖計算；Headless Chromium 與 CPU 4 倍降速 (模擬，不代替實機)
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
const PORT = 8768;
const ORIGIN = `http://localhost:${PORT}`;
const BASE = `${ORIGIN}/highschoolvocab6000/`;
const PERF_N = Number(args.perf ?? 100000);
const results = [];
const info = {};
const ok = (name, cond, msg = '') => { results.push({ name, pass: !!cond, info: String(msg) }); console.log(`${cond ? '✓' : '✗'} ${name}${msg !== '' ? ' — ' + String(msg).slice(0, 400) : ''}`); };

async function newContext(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('vocab6000Lab.guide.v1')) localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true })); } catch (e) { /* noop */ } });
  return ctx;
}
async function newPage(ctx) {
  const p = await ctx.newPage();
  p.errs = []; p.ext = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 160)); });
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  p.on('request', r => { const u = r.url(); if (/^https?:/.test(u) && !u.startsWith(ORIGIN)) p.ext.push(u); });
  return p;
}
const boot = async (p, hash = '') => { await p.goto(BASE + '#/' + hash); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await p.waitForTimeout(400); };

/* 儲存空間雜湊 (IndexedDB 全部 store、localStorage (畫面檢視狀態除外)、Cache 名稱) */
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
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (!/viewState|\.view\./.test(k)) out.ls[k] = localStorage.getItem(k); }
  try { out.caches = await caches.keys(); } catch (e) { out.caches = ['(unavailable)']; }
  const json = JSON.stringify(out);
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return { sha: [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16), counts: Object.fromEntries(Object.entries(out.stores).map(([k, v]) => [k, v.keys.length])), ls: Object.keys(out.ls).length };
});

/* 頁面內：以正式組卷／計分／交卷產生紀錄 (與網站相同的寫入流程) */
const seed = p => p.evaluate(async () => {
  const D = (await import('/highschoolvocab6000/js/data.js')).getData();
  const bank = await import('/highschoolvocab6000/js/quiz/bank.js');
  const B = await import('/highschoolvocab6000/js/quiz/builder.js');
  const S = await import('/highschoolvocab6000/js/quiz/scoring.js');
  const Q = await import('/highschoolvocab6000/js/quiz/qstore.js');
  const T = await import('/highschoolvocab6000/js/quiz/types.js');
  await bank.loadBase();
  const NT = ['meaning-choice', 'word-choice', 'spelling'];
  await bank.loadTypes(NT, [1, 2, 3, 4, 5, 6]);
  const all = D.entries.flatMap(e => e.senses.map(s => ({ s, e })));
  const rich = [], used = new Set();
  for (const x of all) { if (used.has(x.e.entryId) || !NT.every(t => bank.hasAuto(x.s.senseId, t))) continue; used.add(x.e.entryId); rich.push(x); if (rich.length >= 30) break; }
  const weak = rich.slice(0, 6), stable = rich.slice(6, 12), other = rich.slice(12);
  const now = Date.now(), DAY = 86400000;
  const wrongOf = q => ((T.TYPE_BY_KEY[q.type] || {}).input === 'typed' ? 'zzqxv' : (q.correctIndex + 1) % q.options.length);
  const rightOf = q => ((T.TYPE_BY_KEY[q.type] || {}).input === 'typed' ? q.correctAnswer : q.correctIndex);
  const submit = async (scope, type, at, wrong) => {
    const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: [type], typesAuto: false, size: 'custom', customSize: scope.length });
    const qs = B.buildQuiz({ data: D, cfg, scope, avail: B.availability(scope, { speech: true }), seed: 'e2e-p54b-' + type + at }).questions;
    const answers = qs.map(q => ({ value: wrong ? wrongOf(q) : rightOf(q), elapsedMs: 2000 }));
    const { graded, score } = S.scoreAttempt(qs, answers, { caseSensitive: false, allowVariants: true });
    const attempt = { attemptId: Q.newId('QA'), v: 1, status: 'submitted', submitReason: 'manual', createdAt: at - 60000, startedAt: at - 60000, submittedAt: at, style: 'practice', config: { mode: 'custom', types: [type] }, label: 'E2E 5.4B', timing: { kind: 'none' },
      questions: qs, answers: answers.map(a => ({ value: a.value, elapsedMs: a.elapsedMs, flagged: false, timedOut: false, plays: 0, hintUsed: false })), graded: graded.map(g => ({ points: g.points, correct: g.correct, outcome: g.outcome })), score };
    return (await Q.submitAttempt(attempt, S.resultsOf(attempt, graded))).ok;
  };
  const okAll = [];
  for (const [i, t] of NT.entries()) { okAll.push(await submit(weak, t, now - (10 - i) * DAY, true)); okAll.push(await submit(stable, t, now - (10 - i) * DAY, false)); }
  return { ok: okAll.every(Boolean), weak: weak.map(x => x.s.senseId), stable: stable.map(x => x.s.senseId), other: other.map(x => x.s.senseId) };
});

/* 頁面內：智慧選題 (正式模組) */
const compute = (p, fx, asOf) => p.evaluate(async ({ fx, asOf }) => {
  const D = (await import('/highschoolvocab6000/js/data.js')).getData();
  const bank = await import('/highschoolvocab6000/js/quiz/bank.js');
  const B = await import('/highschoolvocab6000/js/quiz/builder.js');
  const S54 = await import('/highschoolvocab6000/js/quiz/strategy54.js');
  const Q = await import('/highschoolvocab6000/js/quiz/qstore.js');
  const NT = ['meaning-choice', 'word-choice', 'spelling'];
  await bank.loadTypes(NT, [1, 2, 3, 4, 5, 6]);
  const want = new Set([...fx.weak, ...fx.stable, ...fx.other]);
  const scope = D.entries.flatMap(e => e.senses.map(s => ({ s, e }))).filter(x => want.has(x.s.senseId));
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: NT, typesAuto: false, size: 10 });
  const avail = B.availability(scope, { speech: true });
  const base = { entry: 'custom', strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed: 'e2e-p54b', asOf, speech: true };
  const out = {};
  const del = [['default', { strategy: undefined }], ['legacy', { strategy: 'legacy' }], ['exam', { cfg: { ...cfg, style: 'exam' } }], ['retest', { entry: 'retest', onlySenseIds: fx.weak }], ['plan', { entry: 'plan', onlySenseIds: fx.weak }], ['unconfirmed', { confirmed: false }]];
  out.delegates = {};
  for (const [k, o] of del) { const r = await S54.adaptivePlan({ ...base, ...o, ...(k === 'default' ? { strategy: undefined } : {}) }); out.delegates[k] = { status: r.status, hints: r.hints }; }
  const r = await S54.adaptivePlan(base);
  const r2 = await S54.adaptivePlan(base);
  const quiz = r.hints ? B.buildQuiz({ data: D, cfg, scope, avail, seed: 'e2e-p54b', ...r.hints }) : null;
  const quiz2 = r2.hints ? B.buildQuiz({ data: D, cfg, scope, avail, seed: 'e2e-p54b', ...r2.hints }) : null;
  /* 弱點入口：與 startFrom 相同，先載入此入口實際會用的題型 (未載入時策略回傳 types-not-loaded，不以部分候選排序) */
  const cfgW = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'weakness', size: 'custom', customSize: 8 });
  const wBefore = await S54.adaptivePlan({ ...base, entry: 'weakness', onlySenseIds: fx.weak.concat(fx.stable.slice(0, 2)), cfg: cfgW });
  await bank.loadTypes(B.typesFor(cfgW, avail), [...new Set(scope.map(x => x.s.ceecLevel))]);
  const w = await S54.adaptivePlan({ ...base, entry: 'weakness', onlySenseIds: fx.weak.concat(fx.stable.slice(0, 2)), cfg: cfgW });
  out.weaknessBeforeLoad = wBefore.status;
  out.custom = { status: r.status, prefixMix: r.plan && r.plan.prefixMix, senseOrder: r.plan && r.plan.senseOrder.slice(0, 12), buckets: r.plan && r.plan.senseOrder.slice(0, 12).map(s => r.plan.reasons[s].bucket),
    preferType: r.plan && fx.weak.map(s => r.plan.preferType[s]), questions: quiz ? quiz.questions.map(q => ({ id: q.questionId, sid: q.senseId, type: q.type })) : [], same: JSON.stringify(r) === JSON.stringify(r2) && JSON.stringify(quiz) === JSON.stringify(quiz2),
    exposures: r.info.exposures, algorithmVersion: r.info.algorithmVersion,
    /* F54B-01：每題都有策略准入憑證，回報准入結果 */
    admitted: !!(quiz && r.hints.admit instanceof Map && quiz.questions.every(q => r.hints.admit.has(q.questionId))), admission: quiz ? quiz.admission : null };
  out.weakness = { status: w.status, onlyOrdered: w.hints && w.hints.onlyOrdered, senseOrder: w.plan && w.plan.senseOrder };
  out.draft = !!Q.peekDraft();
  out.counts = Q.counts ? Q.counts() : null;
  return out;
}, { fx, asOf });

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch({ args: ['--js-flags=--expose-gc'] });
try {
  {
    const ctx = await newContext(browser);
    const p = await newPage(ctx);
    await boot(p);
    const fx = await seed(p);
    ok('前置：網站正式交卷流程產生學習紀錄 (弱 6、穩定 6 字義，各 3 份測驗)', fx.ok, JSON.stringify({ weak: fx.weak.length, stable: fx.stable.length, other: fx.other.length }));
    await p.goto(BASE + '#/quiz'); await p.waitForTimeout(1200);
    const d0 = await dump(p);
    const asOf = await p.evaluate(() => Date.now());
    const loaded0 = await p.evaluate(() => performance.getEntriesByType('resource').map(e => e.name).filter(n => /adaptive54|adapter54|strategy54/.test(n)).length);
    const r = await compute(p, fx, asOf);
    const d1 = await dump(p);
    info.custom = r.custom; info.weakness = r.weakness;
    ok('[I26／I27] 預設 (未指定策略)、一般練習、考試、錯題重測、學習計畫、未確認 → 交回原流程，沒有提示', Object.entries({ default: 'delegate-legacy', legacy: 'delegate-legacy', exam: 'delegate-legacy', retest: 'delegate-retest', plan: 'delegate-plan', unconfirmed: 'confirm-required' }).every(([k, v]) => r.delegates[k].status === v && r.delegates[k].hints === null), JSON.stringify(r.delegates));
    ok('[I21～I24] 主動啟用 (custom)：讀網站實際紀錄 (live53.evidenceNow)，弱字義在加強群、5:3:2 前綴、弱字義偏好最近答錯題型', r.custom.status === 'strategy-ready' && r.custom.exposures > 0 && fx.weak.every(s => r.custom.senseOrder.includes(s)) && r.custom.buckets[0] === 'reinforce' && r.custom.preferType.every(t => t === 'spelling'),
      JSON.stringify({ status: r.custom.status, mix: r.custom.prefixMix, buckets: r.custom.buckets, prefer: r.custom.preferType, exposures: r.custom.exposures, v: r.custom.algorithmVersion }));
    const inScope = new Set([...fx.weak, ...fx.stable, ...fx.other]);
    ok('[I24／I28] 正式 buildQuiz 以提示組卷：10 題、範圍內、題號與字義不重複、只用選定題型；每題都有策略准入憑證 (F54B-01)', r.custom.admitted && r.custom.admission && r.custom.admission.error === null && r.custom.admission.shortfall === 0 && r.custom.questions.length === 10 && r.custom.questions.every(q => inScope.has(q.sid) && ['meaning-choice', 'word-choice', 'spelling'].includes(q.type)) && new Set(r.custom.questions.map(q => q.id)).size === 10 && new Set(r.custom.questions.map(q => q.sid)).size === 10, JSON.stringify(r.custom.questions.map(q => q.type)));
    ok('[I25] 弱點入口：題庫未載入時 types-not-loaded；載入後只在既有弱點選取內排序 (onlyOrdered)', r.weaknessBeforeLoad === 'types-not-loaded' && r.weakness.status === 'strategy-ready' && r.weakness.onlyOrdered === true && r.weakness.senseOrder.every(s => fx.weak.includes(s) || fx.stable.includes(s)), JSON.stringify({ before: r.weaknessBeforeLoad, ...r.weakness }));
    ok('[I29] 同 seed／asOf 重算：策略與組卷結果相同', r.custom.same === true);
    ok('[I30] 計算策略、預覽組卷、取消 (不開始) 前後 IndexedDB／localStorage／Cache 雜湊相同；沒有草稿', d0.sha === d1.sha && !r.draft, JSON.stringify({ before: d0, after: d1 }));
    ok('[I26] 網站開啟、交卷、進入測驗頁都沒有載入 5.4B 模組 (學生端未啟用)', loaded0 === 0, String(loaded0));
    /* Phase 5.4C 預期差異：學生端已接上「選題方式」(一般選題預設、智慧選題由學生每次主動選擇)；原「沒有智慧選題入口」改為「一般選題為預設、未選擇智慧選題」 */
    const ui = await p.evaluate(() => ({ radios: [...document.querySelectorAll('input[data-strategy]')].map(x => [x.value, x.checked]), start: (document.querySelector('[data-qa="start"]') || {}).innerText || '' }));
    ok('[5.4C 預期差異] 學生端測驗設定：一般選題為預設，未主動選擇智慧選題 (開始鍵維持原流程)', !ui.radios.length || (ui.radios[0][0] === 'legacy' && ui.radios[0][1] && !ui.radios[1][1] && !/預覽智慧選題/.test(ui.start)), JSON.stringify(ui));
    ok('沒有錯誤、沒有外部請求', p.errs.length === 0 && p.ext.length === 0, p.errs.concat(p.ext).join(' | '));
    await ctx.close();
  }

  if (PERF_N > 0) {
    const ctx = await newContext(browser);
    const pp = await newPage(ctx);
    await boot(pp);
    /* 10 萬筆：正式題號與題目快照 (每份 25 題、取自正式題庫候選)，60% 答對、30% 答錯、10% 未作答，120 天內 */
    const seeded = await pp.evaluate(async N => {
      const Bk = await import('/highschoolvocab6000/js/backup.js');
      const bank = await import('/highschoolvocab6000/js/quiz/bank.js');
      const T = await import('/highschoolvocab6000/js/quiz/types.js');
      const types = ['meaning-choice', 'word-choice', 'cloze-choice', 'polysemy', 'preposition', 'rare-sense', 'spelling', 'pos-choice'];
      await bank.loadBase(); await bank.loadTypes(types, [1, 2, 3, 4, 5, 6]);
      const pool = types.flatMap(t => bank.autoCandidatesOf(t).map(q => ({ t, q })));
      const now = Date.now(), DAY = 86400000;
      let x = 5402; const rnd = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 4294967296);
      const results = [], attempts = [];
      for (let a = 0; a * 25 < N; a++) {
        const at = now - Math.floor(rnd() * 120 * DAY) - 1000, questions = [], answers = [];
        for (let k = 0; k < 25 && a * 25 + k < N; k++) {
          const { t, q } = pool[Math.floor(rnd() * pool.length)];
          const o = rnd(), outcome = o < 0.6 ? 'correct' : o < 0.9 ? 'wrong' : 'unanswered';
          questions.push({ type: t, questionType: t, senseId: q.senseId, entryId: q.entryId, questionId: q.questionId, options: [], correctIndex: 0 });
          answers.push({ value: outcome === 'unanswered' ? null : 0 });
          results.push({ resultId: `PF${a}-${k}`, attemptId: `PF${a}`, qIndex: k, senseId: q.senseId, entryId: q.entryId, type: t, questionId: q.questionId, outcome, correct: outcome === 'correct', quizMode: 'custom', at });
        }
        attempts.push({ attemptId: `PF${a}`, v: 1, status: 'submitted', createdAt: at - 60000, submittedAt: at, config: { mode: 'custom', types: [] }, questions, answers });
      }
      const bk = await Bk.buildBackup();
      const o = { ...bk, formatVersion: 5, quiz: { ...bk.quiz, results, attempts } };
      ['mine', 'prefs', 'flashcardSession', 'integrity', 'app'].forEach(f => delete o[f]);
      await Bk.applyBackup(await Bk.parseBackup(o), 'replace', { noSafety: true, allowNoSafety: true });
      void T;
      return { results: results.length, attempts: attempts.length };
    }, PERF_N);
    await pp.waitForTimeout(1500);
    await pp.goto(BASE + '#/quiz'); await pp.waitForTimeout(1500);
    const measure = () => pp.evaluate(async () => {
      const D = (await import('/highschoolvocab6000/js/data.js')).getData();
      const bank = await import('/highschoolvocab6000/js/quiz/bank.js');
      const B = await import('/highschoolvocab6000/js/quiz/builder.js');
      const S54 = await import('/highschoolvocab6000/js/quiz/strategy54.js');
      const L = await import('/highschoolvocab6000/js/analytics/live53.js');
      const types = ['meaning-choice', 'word-choice', 'cloze-choice', 'polysemy'];
      await bank.loadTypes(types, [1, 2, 3, 4, 5, 6]);
      const scope = D.entries.flatMap(e => e.senses.map(s => ({ s, e })));
      const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types, typesAuto: false, size: 50 });
      const avail = B.availability(scope, { speech: true });
      const T = { cold: [], coldDiag: [], coldStrategy: [], warm: [], build: [], plain: [] };
      let last = null;
      for (let k = 0; k < 3; k++) {
        L.clearMemo();
        const asOf = Date.now() + k;
        let t0 = performance.now();
        const ev = L.evidenceNow({ asOf });
        const t1 = performance.now();
        const r = await S54.adaptivePlan({ entry: 'custom', strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed: 'e2e-perf-' + k, asOf, speech: true });
        const t2 = performance.now();
        const q = B.buildQuiz({ data: D, cfg, scope, avail, seed: 'e2e-perf-' + k, ...r.hints });
        const t3 = performance.now();
        T.coldDiag.push(t1 - t0); T.coldStrategy.push(t2 - t1); T.build.push(t3 - t2); T.cold.push(t3 - t0);
        t0 = performance.now();
        const r2 = await S54.adaptivePlan({ entry: 'custom', strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed: 'e2e-perf-' + k, asOf, speech: true });
        B.buildQuiz({ data: D, cfg, scope, avail, seed: 'e2e-perf-' + k, ...r2.hints });
        T.warm.push(performance.now() - t0);
        t0 = performance.now();
        B.buildQuiz({ data: D, cfg, scope, avail, seed: 'e2e-perf-' + k });
        T.plain.push(performance.now() - t0);
        last = { status: r.status, rows: ev.rows.length, exposures: r.info.exposures, candidates: r.info.candidates, questions: q.questions.length };
      }
      const st = v => { const s = v.slice().sort((x, y) => x - y); return { median: Math.round(s[1]), slowest: Math.round(s[2]), runs: v.map(Math.round) }; };
      return { ...Object.fromEntries(Object.entries(T).map(([k, v]) => [k, st(v)])), last, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null };
    });
    const desk = await measure();
    const cdp = await ctx.newCDPSession(pp);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const slow = await measure();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    info.perf = { n: PERF_N, seeded, desktop: desk, cpu4x: slow };
    ok(`[效能] ${PERF_N} 筆：Headless Chromium 冷計算 (5.3 診斷＋策略＋組卷 50 題，全部級別 4 題型) ≤2 秒、暖 ≤300 毫秒`, desk.last.status === 'strategy-ready' && desk.cold.median <= 2000 && desk.warm.median <= 300, JSON.stringify({ cold: desk.cold, diag: desk.coldDiag, strategy: desk.coldStrategy, warm: desk.warm, build: desk.build, plain: desk.plain, last: desk.last, heapMB: desk.heapMB }));
    ok(`[效能] CPU 4 倍降速 (模擬代表性手機，不代替實機)：冷 ≤4 秒`, slow.cold.median <= 4000, JSON.stringify({ cold: slow.cold, warm: slow.warm, strategy: slow.coldStrategy }));
    ok('[效能] 沒有錯誤', pp.errs.length === 0, pp.errs.join(' | '));
    await ctx.close();
  }
} catch (e) {
  ok('執行過程沒有例外', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e));
} finally {
  await browser.close();
  server.kill();
}
const pass = results.filter(r => r.pass).length;
console.log(`\n${pass}/${results.length} 通過`);
if (args.out) writeFileSync(args.out, JSON.stringify({ suite: 'phase5-4b', pass, total: results.length, results, info }, null, 2));
process.exit(pass === results.length ? 0 : 1);
