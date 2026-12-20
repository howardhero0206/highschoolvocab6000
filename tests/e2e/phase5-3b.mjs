#!/usr/bin/env node
/* ==========================================================================
   Phase 5.3B 診斷引擎 端對端測試 (正式 data/，瀏覽器內實際組卷、計分、交卷、熟悉度、FSRS 評價及錯題本筆記)
   用法：node tests/e2e/phase5-3b.mjs [--out e2e-phase5-3b.json] [--perf 100000]
   驗證：
     1. 診斷、既有 8 類弱點、入口預覽前後：IndexedDB 全部資料 (含熟悉度、FSRS、錯題本)、localStorage、Cache 雜湊相同
     2. FSRS 唯讀整合：已排程字義、可提取率、到期數與排程紀錄一致；SCHEDULE_FROM_QUIZ＝false
     3. 已改善後再次答錯：錯題本回到待加強、診斷顯示最近答錯；快取依資料版本失效
     4. 多分頁：另一分頁交卷、匯入後，本分頁重新分析取得新資料 (不讀過期快取)
     5. 入口預覽 (瀏覽器)：新 Derived 題型只在指定題型；mixed／plan 只有政策允許的題型
     6. 效能 (D-8)：10 萬筆作答結果冷分析、暖切換 (Headless Chromium；另以 CPU 4 倍降速模擬手機，只記錄)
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
const PORT = 8764;
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const PERF_N = Number(args.perf || 100000);
const results = [];
const info = {};
const ok = (name, cond, msg = '') => { results.push({ name, pass: !!cond, info: String(msg) }); console.log(`${cond ? '✓' : '✗'} ${name}${msg !== '' ? ' — ' + msg : ''}`); };

async function newContext(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('vocab6000Lab.guide.v1')) localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true })); } catch (e) { /* noop */ } });
  return ctx;
}
async function newPage(ctx) {
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  return p;
}
const boot = async (p, hash = '') => { await p.goto(BASE + '#/' + hash); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await p.waitForTimeout(400); };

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
  const json = JSON.stringify(out);
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return { sha: [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16), counts: Object.fromEntries(Object.entries(out.stores).map(([k, v]) => [k, v.keys.length])) };
});

/* 頁面內：以正式組卷／計分／交卷產生紀錄，另有熟悉度、FSRS 評價及錯題本「已改善」筆記 (都走既有寫入流程) */
const seed = p => p.evaluate(async () => {
  const D = (await import('/highschoolvocab6000/js/data.js')).getData();
  const bank = await import('/highschoolvocab6000/js/quiz/bank.js');
  const B = await import('/highschoolvocab6000/js/quiz/builder.js');
  const S = await import('/highschoolvocab6000/js/quiz/scoring.js');
  const Q = await import('/highschoolvocab6000/js/quiz/qstore.js');
  const T = await import('/highschoolvocab6000/js/quiz/types.js');
  const St = await import('/highschoolvocab6000/js/store.js');
  const srs = await import('/highschoolvocab6000/js/srs/engine.js');
  const TYPES = T.QUIZ_TYPES.map(t => t.key);
  await bank.loadBase(); await bank.loadTypes(TYPES, [1, 2, 3, 4, 5, 6]);
  const scope = D.entries.flatMap(e => e.senses.map(s => ({ s, e })));
  const avail = B.availability(scope, { speech: true, levels: [1, 2, 3, 4, 5, 6] });
  const DAY = 86400000, now = Date.now();
  const wrongOf = q => {
    if (q.type === 'matching') { const n = q.pairs.length; return [1, 0, ...Array.from({ length: n - 2 }, (_, i) => i + 2)]; }
    return (T.TYPE_BY_KEY[q.type] || {}).input === 'typed' ? 'zzqxv' : (q.correctIndex + 1) % q.options.length;
  };
  const rightOf = q => (q.type === 'matching' ? Array.from({ length: q.pairs.length }, (_, i) => i) : (T.TYPE_BY_KEY[q.type] || {}).input === 'typed' ? q.correctAnswer : q.correctIndex);
  window.__p53submit = async (questions, at, how, mode = 'custom', retakeOf = null) => {
    const answers = questions.map((q, i) => ({ value: how === 'w' || (how !== 'c' && i % 4 === 3) ? wrongOf(q) : rightOf(q), elapsedMs: 2000 }));
    const { graded, score } = S.scoreAttempt(questions, answers, { caseSensitive: false, allowVariants: true });
    const attempt = { attemptId: Q.newId('QA'), v: 1, status: 'submitted', submitReason: 'manual', createdAt: at - 60000, startedAt: at - 60000, submittedAt: at, style: 'practice', config: { mode, types: [] }, label: 'E2E 5.3B', timing: { kind: 'none' }, opts: {},
      questions, answers: answers.map(a => ({ value: a.value ?? null, elapsedMs: a.elapsedMs, flagged: false, timedOut: false, plays: 0, hintUsed: false })), graded: graded.map(g => ({ points: g.points, correct: g.correct, outcome: g.outcome })), score, levelBefore: {}, levelAfter: {}, favAdded: [], generator: 'e2e', seed: 'x', retakeOf };
    return Q.submitAttempt(attempt, S.resultsOf(attempt, graded));
  };
  const made = [];
  for (const [i, x] of [[0, 25], [1, 12], [2, 5], [3, 2]].entries()) {
    const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: TYPES, typesAuto: false, size: 'custom', customSize: 80 });
    const qs = B.buildQuiz({ data: D, cfg, scope, avail, seed: 'e2e-p53b-' + x[0] }).questions;
    made.push((await window.__p53submit(qs, now - x[1] * DAY, null)).ok);
  }
  const first = Q.allAttempts().slice(-1)[0];
  /* 結果頁重測 (同一份題目重做，mode retest＋retakeOf)：重複作答 */
  made.push((await window.__p53submit(first.questions, now - DAY, null, 'retest', first.attemptId)).ok);
  /* 證據足夠的字義：3 種非聽力題型各 1 題、分 2 次測驗 (動態尋找有 3 種題型的字義，不寫死 ID)；前半全對、後半全錯 */
  const NT = TYPES.filter(t => !['gsat-mock', 'matching', 'listening', 'listen-spell'].includes(t));
  const multi = [];
  for (const x of scope) { const ts = NT.filter(t => bank.hasAuto(x.s.senseId, t)); if (ts.length >= 3) multi.push({ x, ts: ts.slice(0, 3) }); if (multi.length >= 6) break; }
  const one = (sc, t, sd) => B.buildQuiz({ data: D, cfg: B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: [t], typesAuto: false, size: 'custom', customSize: 1 }), scope: sc, avail: B.availability(sc, { speech: true, levels: [1, 2, 3, 4, 5, 6] }), seed: sd }).questions;
  for (const [i, m] of multi.entries()) {
    const sc = [m.x], how = i < 3 ? 'c' : 'w';
    made.push((await window.__p53submit([...one(sc, m.ts[0], 'm1' + i), ...one(sc, m.ts[1], 'm2' + i)], now - 6 * DAY, how)).ok);
    made.push((await window.__p53submit(one(sc, m.ts[2], 'm3' + i), now - 3 * DAY, how)).ok);
  }
  /* 熟悉度、FSRS */
  const sids = [...new Set([...multi.map(m => m.x.s.senseId), ...Q.allResults().map(r => r.senseId)])].slice(0, 20);
  St.change(sids.slice(0, 12).map((sid, i) => ({ kind: 'sense', id: sid, entryId: D.senseToEntry.get(sid), level: (i % 4) + 1 })), 'E2E 5.3B');
  for (const [i, sid] of sids.entries()) await srs.rate({ sid, eid: D.senseToEntry.get(sid), rating: i % 3 === 0 ? 'again' : 'good', now: now - (25 - i) * DAY, logId: 'E2E-P53B-' + i, label: 'e2e' });
  for (const [i, sid] of sids.slice(0, 10).entries()) await srs.rate({ sid, eid: D.senseToEntry.get(sid), rating: 'good', now: now - (9 - i) * DAY, logId: 'E2E-P53B-B' + i, label: 'e2e' });
  /* 錯題本：把一個答錯的字義標記為已改善 (既有錯題本寫入流程) */
  const NB = await import('/highschoolvocab6000/js/quiz/notebook.js');
  const items = NB.notebookItems(NB.bySense(Q.allResults()), Q.getNotes()).filter(x => x.status === 'active' && x.lastWrong && !['matching', 'listening', 'listen-spell'].includes(x.lastWrong.type));
  const target = items[0];
  await Q.updateNotes({ [target.senseId]: { improvedAt: Date.now() } });
  const lw = target.lastWrong;
  window.__p53again = Q.getAttempt(lw.attemptId).questions[lw.qIndex];
  return { made, results: Q.counts().results, srs: srs.allStates().length, improved: target.senseId, improvedType: lw.type, multi: multi.map(m => [m.x.s.senseId, ...m.ts]) };
});

const diagAll = (p, asOf) => p.evaluate(async asOf => {
  const L = await import('/highschoolvocab6000/js/analytics/live53.js');
  const E = await import('/highschoolvocab6000/js/analytics/engine.js');
  const EV = await import('/highschoolvocab6000/js/srs/evidence.js');
  const v0 = E.getVersion();
  L.clearMemo();
  const runs = [];
  for (const level of ['all', 1, 2, 3, 4, 5, 6]) for (const source of ['all', 'authored', 'derived', 'other']) {
    const r = L.diagnoseNow({ asOf, level, source });
    runs.push([level, source, r.diag.summary.total, r.diag.eligibility.evidence, r.diag.summary.enough, r.diag.summary.weak]);
  }
  const all = L.diagnoseNow({ asOf });
  const w = L.legacyWeakness(asOf);
  const cat = L.catalogInfo(asOf);
  const rec = L.reconcileNow(asOf);
  const sense = sid => all.diag.senses.find(d => d.senseId === sid);
  return {
    runs, versionSame: v0 === E.getVersion(), schedule: EV.SCHEDULE_FROM_QUIZ, summary: all.diag.summary, eligibility: all.diag.eligibility, audio: all.diag.audio,
    types: all.diag.types.map(t => [t.type, t.obs.n, t.obs.state]), levels: all.diag.levels, poly: { entries: all.diag.polysemy.entries, uneven: all.diag.polysemy.uneven },
    firstScreen: all.actions.firstScreen.length, groups: all.actions.groups.length, intents: all.intents, weak: w.lists.map(l => [l.key, l.count, l.available]), notebook: w.notebook,
    hfAvail: (await import('/highschoolvocab6000/js/data.js')).getData().entries.some(e => e._.years.length >= 2),
    cat, reconcile: rec.pass, quality: all.quality,
  };
}, asOf);
const senseDiag = (p, asOf, sid) => p.evaluate(async ({ asOf, sid }) => {
  const L = await import('/highschoolvocab6000/js/analytics/live53.js');
  const r = L.diagnoseNow({ asOf });
  const d = r.diag.senses.find(x => x.senseId === sid);
  return { latest: d.obs.latest, action: d.action, n: d.obs.n, nb: r.notebook.get(sid) || null };
}, { asOf, sid });

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch();
try {
  const ctx = await newContext(browser);
  const p = await newPage(ctx);
  await boot(p);
  const sd = await seed(p);
  info.seed = sd;
  ok('[紀錄] 正式組卷／計分／交卷 (80 題 4 份、結果頁重做 1 份、6 個字義各 2 份)、熟悉度、FSRS 評價、錯題本已改善', sd.made.length === 17 && sd.made.every(Boolean) && sd.multi.length === 6 && sd.srs >= 20 && !!sd.improved, JSON.stringify(sd));
  await p.waitForTimeout(6000);
  const d0 = await dump(p);
  const asOf = await p.evaluate(() => Date.now());
  const r = await diagAll(p, asOf);
  info.diag = r;
  await p.waitForTimeout(3000);
  const d1 = await dump(p);
  ok('[唯讀] 28 組級別／來源診斷＋8 類弱點＋對帳前後，IndexedDB (含熟悉度、FSRS、錯題本)、localStorage、Cache 雜湊相同', d0.sha === d1.sha && d1.counts.reviewStates > 0 && d1.counts.senseStates > 0, `${d0.sha} → ${d1.sha} ${JSON.stringify(d1.counts)}`);
  ok('[唯讀] 分析引擎版本不變、SCHEDULE_FROM_QUIZ＝false、5.3A 對帳仍通過', r.versionSame && r.schedule === false && r.reconcile);
  ok('[FSRS] 唯讀整合：已排程字義＝排程紀錄數，可提取率只取長期複習，到期數一致', r.cat.reviewed === sd.srs && r.summary.recall === r.cat.recall && r.summary.due === r.cat.due && r.summary.marked === r.cat.level, JSON.stringify({ cat: r.cat, sum: { recall: r.summary.recall, due: r.summary.due, marked: r.summary.marked } }));
  ok('[診斷] 分母＝目前字庫字義數；各級別加總一致；有足夠證據的字義', r.summary.total === r.cat.total && r.levels.reduce((s, l) => s + l.senses, 0) === r.summary.total && r.summary.enough >= 6 && r.summary.stable >= 3 && r.summary.weak >= 3 && r.summary.indexed > 0, JSON.stringify({ total: r.summary.total, enough: r.summary.enough, weak: r.summary.weak, stable: r.summary.stable, indexed: r.summary.indexed }));
  ok('[診斷] 13 題型獨立觀察；聽力不入字義證據 (另列聽力能力)，語音狀態未記錄', r.types.length === 13 && r.eligibility.reasons.listening > 0 && r.audio.unrecorded === r.audio.listeningRows && r.types.filter(t => t[0] === 'listening' || t[0] === 'listen-spell').every(t => t[1] > 0), JSON.stringify({ reasons: r.eligibility.reasons, audio: r.audio }));
  // highfreq 是否可用依歷屆學測對照 (Howard 核准後 data/ 才有 2 個以上學年度的詞條)，不寫死
  ok('[相容] 原 8 類弱點完整 (順序、規則不變)，highfreq 依歷屆學測對照標示可用／不可用', r.weak.map(x => x[0]).join() === 'frequent,recent,leech,mismatch,pos,polysemy,relapse,highfreq' && r.weak.find(x => x[0] === 'highfreq')[2] === r.hfAvail && r.notebook.improved >= 1, JSON.stringify({ weak: r.weak, hfAvail: r.hfAvail, nb: r.notebook }));
  ok('[行動] 首屏最多 3 張、依優先級分組', r.firstScreen <= 3 && r.groups > 0, `${r.firstScreen} 張／${r.groups} 組`);
  ok('[情境] D-5 只依既有欄位：自選＝custom、重做標示 retake，混合／計畫無法區分時為 unknown', r.intents.custom > 0, JSON.stringify(r.intents));

  /* 已改善後再次答錯 + 快取失效 (同一分析時間) */
  const s0 = await senseDiag(p, asOf, sd.improved);
  ok('[錯題本] 標記已改善：錯題本狀態 improved (只附註，不改診斷證據)', s0.nb && s0.nb.status === 'improved', JSON.stringify(s0));
  const sub = await p.evaluate(async () => {
    const q = window.__p53again;
    const r = await window.__p53submit([q], Date.now(), 'w');
    return { ok: r.ok, type: q.type };
  });
  await p.waitForTimeout(500);
  const asOf2 = await p.evaluate(() => Date.now());
  const s1 = await senseDiag(p, asOf2, sd.improved);
  ok('[錯題本] 已改善後再次答錯：回到待加強、診斷最近一次答錯 → 查看錯題', sub.ok && s1.nb && s1.nb.status === 'active' && s1.latest === 'wrong' && ['inspect_errors', 'review_due'].includes(s1.action), JSON.stringify(s1));
  const memo = await p.evaluate(async asOf => {
    const L = await import('/highschoolvocab6000/js/analytics/live53.js');
    const Q = await import('/highschoolvocab6000/js/quiz/qstore.js');
    const a = L.diagnoseNow({ asOf }); const b = L.diagnoseNow({ asOf });
    const n0 = a.diag.eligibility.considered;
    const D = (await import('/highschoolvocab6000/js/data.js')).getData();
    const B = await import('/highschoolvocab6000/js/quiz/builder.js');
    const scope = D.entries.slice(500, 520).flatMap(e => e.senses.map(s => ({ s, e })));
    const avail = B.availability(scope, { speech: true });
    const qs = B.buildQuiz({ data: D, cfg: B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed', size: 'custom', customSize: 5 }), scope, avail, seed: 'memo' }).questions;
    await window.__p53submit(qs, asOf - 5000, null, 'mixed');
    const c = L.diagnoseNow({ asOf });
    return { same: a === b, n0, n1: c.diag.eligibility.considered, added: Q.counts().results };
  }, asOf2);
  ok('[快取] 同一資料版本重複分析直接使用快取；交卷後資料版本改變，快取失效並重新計算', memo.same && memo.n1 > memo.n0, JSON.stringify(memo));

  /* 多分頁：B 分頁先分析；A 分頁交卷、匯入 → B 分頁取得新資料 */
  const pB = await newPage(ctx);
  await boot(pB);
  const asOf3 = await p.evaluate(() => Date.now() + 1);
  const atTab = asOf3 - 1000;
  const b0 = await pB.evaluate(async asOf => { const L = await import('/highschoolvocab6000/js/analytics/live53.js'); return L.diagnoseNow({ asOf }).diag.eligibility.considered; }, asOf3);
  await p.evaluate(async at => {
    const D = (await import('/highschoolvocab6000/js/data.js')).getData();
    const B = await import('/highschoolvocab6000/js/quiz/builder.js');
    const scope = D.entries.slice(800, 830).flatMap(e => e.senses.map(s => ({ s, e })));
    const avail = B.availability(scope, { speech: true });
    const qs = B.buildQuiz({ data: D, cfg: B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed', size: 'custom', customSize: 6 }), scope, avail, seed: 'tab' }).questions;
    await window.__p53submit(qs, at, null, 'mixed');
  }, atTab);
  await pB.waitForTimeout(1500);
  const b1 = await pB.evaluate(async asOf => { const L = await import('/highschoolvocab6000/js/analytics/live53.js'); return L.diagnoseNow({ asOf }).diag.eligibility.considered; }, asOf3);
  ok('[多分頁] 另一分頁交卷後，本分頁重新分析取得新資料', b1 > b0, `${b0} → ${b1}`);
  const imp = await p.evaluate(async at => {
    const Bk = await import('/highschoolvocab6000/js/backup.js');
    const D = (await import('/highschoolvocab6000/js/data.js')).getData();
    const full = await Bk.buildBackup();
    const o = JSON.parse(JSON.stringify(full)); o.formatVersion = 5; ['mine', 'prefs', 'flashcardSession', 'integrity', 'app'].forEach(f => delete o[f]);
    const sid = D.entries[900].senses[0].senseId;
    o.quiz.results.push({ resultId: 'IMPX-0', attemptId: 'IMPX', qIndex: 0, senseId: sid, type: 'cloze-choice', outcome: 'wrong', correct: false, at });
    const x = await Bk.parseBackup(o); const ap = await Bk.applyBackup(x, 'merge', { noSafety: true, allowNoSafety: true });
    return ap.errors.length;
  }, atTab);
  await pB.waitForTimeout(1500);
  const b2 = await pB.evaluate(async asOf => { const L = await import('/highschoolvocab6000/js/analytics/live53.js'); return L.diagnoseNow({ asOf }).diag.eligibility.considered; }, asOf3);
  ok('[多分頁] 另一分頁匯入備份後，本分頁重新分析取得新資料', imp === 0 && b2 === b1 + 1, `${b1} → ${b2}`);

  /* B-AUD-01 (稽核修正)：與測驗快照 Question ID 不符的結果列 (以舊版備份合併匯入) 不作診斷證據，歷史保留、對帳通過 */
  const aud = await p.evaluate(async () => {
    const Bk = await import('/highschoolvocab6000/js/backup.js');
    const L = await import('/highschoolvocab6000/js/analytics/live53.js');
    const D = (await import('/highschoolvocab6000/js/data.js')).getData();
    const sid = D.entries[1500].senses[0].senseId, now = Date.now();
    const t0 = now - 1;
    const before = { diag: L.diagnoseNow({ asOf: t0 }), hist: L.analyze({ asOf: t0, days: 'all' }).stats.history.n };
    const n0 = before.diag.diag.senses.find(d => d.senseId === sid).obs.n, q0 = before.diag.quality;
    const full = await Bk.buildBackup();
    const o = JSON.parse(JSON.stringify(full)); o.formatVersion = 5; ['mine', 'prefs', 'flashcardSession', 'integrity', 'app'].forEach(f => delete o[f]);
    const snap = { type: 'cloze-choice', senseId: sid, questionId: `Q-${sid}-CC01`, options: [], correctIndex: 0 };
    [1, 2, 3].forEach(i => {
      o.quiz.attempts.push({ attemptId: 'AUDX' + i, v: 1, status: 'submitted', createdAt: now - 70000, submittedAt: now - 60000 + i, config: { mode: 'custom', types: [] }, questions: [snap], answers: [{ value: 1 }] });
      o.quiz.results.push({ resultId: `AUDX${i}-0`, attemptId: 'AUDX' + i, qIndex: 0, senseId: sid, type: 'cloze-choice', questionId: `Q-${sid}-CC0${i + 1}`, outcome: 'wrong', correct: false, at: now - 60000 + i });
    });
    const ap = await Bk.applyBackup(await Bk.parseBackup(o), 'merge', { noSafety: true, allowNoSafety: true });
    const asOf = Date.now();
    const after = L.diagnoseNow({ asOf });
    const d = after.diag.senses.find(x => x.senseId === sid);
    return { errors: ap.errors.length, n0, n1: d.obs.n, questions: d.obs.questions, state: d.obs.state, mq: after.quality.mismatchQuestion - (q0.mismatchQuestion || 0),
      reason: after.diag.eligibility.reasons['snapshot-mismatch'], hist: [before.hist, L.analyze({ asOf, days: 'all' }).stats.history.n], reconcile: L.reconcileNow(asOf).pass };
  });
  ok('[B-AUD-01] 3 筆與快照 Question ID 不符的結果列：不算 3 題有效證據 (證據不足)、歷史保留、對帳通過', aud.errors === 0 && aud.n1 === aud.n0 && aud.questions === 0 && aud.state === 'insufficient' && aud.mq === 3 && aud.reason >= 3 && aud.hist[1] === aud.hist[0] + 3 && aud.reconcile, JSON.stringify(aud));

  /* 入口預覽 (瀏覽器) */
  const ent = await p.evaluate(async () => {
    const EN = await import('/highschoolvocab6000/js/analytics/entry53.js');
    const D = (await import('/highschoolvocab6000/js/data.js')).getData();
    const scope = D.entries.flatMap(e => e.senses.map(s => ({ s, e })));
    const ids = scope.map(x => x.s.senseId);
    const out = {};
    for (const e of ['custom', 'weakness', 'mixed', 'retest', 'plan']) {
      const r = await EN.previewEntry({ entry: e, scope, types: e === 'custom' ? ['listening', 'word-choice', 'cloze-choice'] : [], senseIds: ['weakness', 'plan', 'retest'].includes(e) ? ids : null });
      out[e] = { status: r.status, context: r.context, usable: r.usable };
    }
    return out;
  });
  const NEW = ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'listening', 'listen-spell', 'pos-choice'];
  ok('[入口] 指定題型需確認；新 Derived 題型 (含聽力) 只在指定題型；其他入口不放寬', ent.custom.status === 'confirm-required' && ['weakness', 'mixed', 'retest', 'plan'].every(e => !ent[e].usable.some(t => NEW.includes(t))) && ent.plan.context === 'plan' && ent.retest.context === 'mixed', JSON.stringify(ent));
  ok('[紀錄] 沒有錯誤', p.errs.length === 0 && pB.errs.length === 0, [...p.errs, ...pB.errs].join(' | '));
  await ctx.close();

  /* ---------- 效能 (D-8) ---------- */
  if (PERF_N > 0) {
    const ctx2 = await newContext(browser);
    const pp = await newPage(ctx2);
    await boot(pp);
    await pp.evaluate(async N => {
      const B = await import('/highschoolvocab6000/js/backup.js');
      const D = (await import('/highschoolvocab6000/js/data.js')).getData();
      const T = await import('/highschoolvocab6000/js/quiz/types.js');
      const sids = D.entries.flatMap(e => e.senses.map(s => s.senseId));
      const TYPES = T.QUIZ_TYPES.map(t => t.key);
      const now = Date.now(), DAY = 86400000;
      let x = 4242; const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      /* 每份 25 題：有題目快照的已交卷測驗 (結果列可對應快照，才會進入診斷證據)；時間分布在 120 天內 */
      const results = [], attempts = [];
      for (let a = 0; a * 25 < N; a++) {
        const at = now - Math.floor(rnd() * 120 * DAY) - 1000, questions = [], answers = [];
        for (let k = 0; k < 25 && a * 25 + k < N; k++) {
          const o = rnd(), outcome = o < 0.62 ? 'correct' : o < 0.9 ? 'wrong' : 'unanswered';
          const sid = sids[Math.floor(rnd() * sids.length)], type = TYPES[Math.floor(rnd() * TYPES.length)], qid = `Q-${sid}-PF${type.length}`;
          const mt = type === 'matching';
          questions.push(mt ? { type, pairs: [{ senseId: sid, questionId: qid, meaning: 'x' }] } : { type, senseId: sid, questionId: qid, options: [], correctIndex: 0 });
          answers.push({ value: mt ? [0] : 0 });
          results.push({ resultId: `PF${a}-${k}${mt ? '-0' : ''}`, attemptId: `PF${a}`, qIndex: k, ...(mt ? { pair: 0 } : {}), senseId: sid, type, questionId: qid, outcome, correct: outcome === 'correct', quizMode: 'custom', at });
        }
        attempts.push({ attemptId: `PF${a}`, v: 1, status: 'submitted', createdAt: at - 60000, submittedAt: at, config: { mode: 'custom', types: [] }, questions, answers });
      }
      const bk = await B.buildBackup();
      const o = { ...bk, formatVersion: 5, quiz: { ...bk.quiz, results, attempts } };
      ['mine', 'prefs', 'flashcardSession', 'integrity', 'app'].forEach(f => delete o[f]);
      await B.applyBackup(await B.parseBackup(o), 'replace', { noSafety: true, allowNoSafety: true });
    }, PERF_N);
    const measure = () => pp.evaluate(async () => {
      const L = await import('/highschoolvocab6000/js/analytics/live53.js');
      const t = () => performance.now();
      const T = { cold: [], warmLevel: [], warmSource: [], stats30: [], weak: [] };
      const asOf0 = Date.now();
      for (let k = 0; k < 3; k++) {
        const asOf = asOf0 + k;
        L.clearMemo();
        let a = t(); L.diagnoseNow({ asOf }); T.cold.push(t() - a);           // adapter＋診斷 (冷)
        a = t(); L.diagnoseNow({ asOf, level: 3 }); T.warmLevel.push(t() - a);   // 切換級別 (adapter 已快取)
        a = t(); L.diagnoseNow({ asOf, source: 'derived' }); T.warmSource.push(t() - a);
        a = t(); L.analyze({ asOf, days: 30 }); T.stats30.push(t() - a);
        a = t(); L.legacyWeakness(asOf); T.weak.push(t() - a);
      }
      const st = v => { const s = v.slice().sort((x, y) => x - y); return { median: Math.round(s[1]), slowest: Math.round(s[2]) }; };
      return Object.fromEntries(Object.entries(T).map(([k, v]) => [k, st(v)]));
    });
    const desk = await measure();
    const cdp = await ctx2.newCDPSession(pp);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const slow = await measure();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    info.perf = { n: PERF_N, desktop: desk, cpu4x: slow };
    const warm = Math.max(desk.warmLevel.median, desk.warmSource.median);
    ok(`[效能] D-8 桌機 (Headless Chromium) ${PERF_N} 筆：冷分析 ≤2 秒、暖切換 ≤300 毫秒`, desk.cold.median <= 2000 && warm <= 300, JSON.stringify(desk));
    ok('[效能] CPU 4 倍降速 (模擬手機，只記錄；實機驗收在 5.3C)', true, JSON.stringify(slow));
    ok('[效能] 沒有錯誤', pp.errs.length === 0, pp.errs.join(' | '));
    await ctx2.close();
  }
} catch (e) {
  ok('執行過程沒有例外', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e));
} finally {
  await browser.close();
  server.kill();
}
const pass = results.filter(r => r.pass).length;
console.log(`\nPhase 5.3B E2E：${pass}/${results.length} 通過`);
if (args.out) writeFileSync(resolve(args.out), JSON.stringify({ pass, total: results.length, results, info }, null, 1));
process.exit(pass === results.length ? 0 : 1);
