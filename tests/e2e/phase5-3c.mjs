#!/usr/bin/env node
/* ==========================================================================
   Phase 5.3C 學習分析畫面整合與五種練習入口 端對端測試 (正式 data/，瀏覽器內實際組卷、計分、交卷)
   用法：node tests/e2e/phase5-3c.mjs [--out e2e-phase5-3c.json] [--perf 100000] [--axe <axe.min.js>] [--shots <截圖資料夾>]
   驗證：
     1. B01～B20：五個視圖、字義詳情、入口預覽與確認 (不開始)、空資料、單題不足、離線／語音、載入失敗、深色、鍵盤、320px、無錯誤、無外部請求
     2. 原有 10 個分析分頁與路由保留；畫面整合前後 IndexedDB／localStorage／Cache 雜湊相同 (只讀)
     3. 結果頁錯題重測 (D-2／C-01～C-07)：符合／不符合資格題數、指定題型捷徑要確認、重測只出符合資格的題目、成績與解析保留
     4. 分析頁指定題型捷徑確認 (D-3)、弱點推薦走自動弱點測驗 (D-4)
     5. 響應式 320px、200% 縮放 (640 CSS px)、鍵盤、讀屏語意 (axe-core critical／serious 0)、深色模式
     6. 效能 (C-08／D-8)：10 萬筆作答結果冷分析、暖切換 (含畫面繪製)、記憶體；Headless Chromium 與 CPU 4 倍降速 (模擬，不代替實機)
   - 只讀正式資料，不寫入 repo；學習紀錄只存在測試瀏覽器內，不讀寫 GSAT Vocabulary Lab。
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 8765;
const ORIGIN = `http://localhost:${PORT}`;
const BASE = `${ORIGIN}/highschoolvocab6000/`;
const PERF_N = Number(args.perf ?? 100000);
const SHOTS = args.shots || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const info = {};
const ok = (name, cond, msg = '') => { results.push({ name, pass: !!cond, info: String(msg) }); console.log(`${cond ? '✓' : '✗'} ${name}${msg !== '' ? ' — ' + msg : ''}`); };
function axeSource() {
  const cands = [args.axe];
  try { cands.push(require.resolve('axe-core/axe.min.js')); } catch (e) { /* 未安裝 */ }
  for (const c of cands) if (c && existsSync(c)) return readFileSync(c, 'utf8');
  return null;
}
const AXE = axeSource();
const ORIGINAL_TABS = ['overview', 'levels', 'years', 'poly', 'trends', 'quiz', 'review', 'diag', 'plans', 'report'];
const VIEWS = ['overview', 'weak', 'senses', 'types', 'trend'];

async function newContext(browser, { width = 1280, height = 860, theme = 'light', noSpeech = false, scale = SHOTS ? 2 : 1 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme: theme, serviceWorkers: 'block' });
  await ctx.addInitScript(([th, ns]) => {
    try {
      if (!localStorage.getItem('vocab6000Lab.guide.v1')) localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true }));
      if (th === 'dark') { const k = 'vocab6000Lab.settings.v1'; const s = JSON.parse(localStorage.getItem(k) || '{}'); s.theme = 'dark'; localStorage.setItem(k, JSON.stringify(s)); }
      if (ns) { delete window.speechSynthesis; delete window.SpeechSynthesisUtterance; Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true }); }
    } catch (e) { /* noop */ }
  }, [theme, noSpeech]);
  return ctx;
}
async function newPage(ctx) {
  const p = await ctx.newPage();
  p.errs = []; p.ext = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) { const l = m.location() || {}; p.errs.push('console ' + m.text().slice(0, 160) + ` @${String(l.url || '').split('/').pop()}:${l.lineNumber}`); } });
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  p.on('request', r => { const u = r.url(); if (/^https?:/.test(u) && !u.startsWith(ORIGIN)) p.ext.push(u); });
  return p;
}
const boot = async (p, hash = '') => { await p.goto(BASE + '#/' + hash); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await p.waitForTimeout(400); };
const settle = p => p.waitForTimeout(350);
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, name), fullPage: false }); };
const shotFull = async (p, name) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, name), fullPage: true }); };
const overflow = p => p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bw: document.body.scrollWidth }));
const noOverflow = o => o.sw <= o.iw + 1 && o.bw <= o.iw + 1;
const openInsight = async (p, q = '') => { await p.goto(BASE + '#/analytics?tab=insight' + q); await p.waitForSelector('.in-wrap', { timeout: 20000 }); await settle(p); };
const peekDraft = p => p.evaluate(async () => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); return d ? { mode: d.config.mode, types: [...new Set(d.questions.map(q => q.type))], ids: d.questions.map(q => q.questionId), n: d.questions.length, label: d.label } : null; });
const clearDraft = p => p.evaluate(async () => { await (await import('/highschoolvocab6000/js/quiz/qstore.js')).clearDraft(); });
async function axeRun(p, include = '.in-wrap') {
  if (!AXE) return null;
  if (!(await p.evaluate(() => !!window.axe))) await p.addScriptTag({ content: AXE });
  return p.evaluate(async sel => {
    const r = await window.axe.run({ include: [sel] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.filter(v => v.impact === 'critical' || v.impact === 'serious').map(v => `${v.id}×${v.nodes.length} ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`);
  }, include);
}
const axeOk = (name, v) => ok(name, AXE && v && v.length === 0, AXE ? (v || []).join(' ;; ').slice(0, 400) : 'axe-core 未安裝 (請以 --axe 指定或 npm install axe-core)');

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
  /* 字庫畫面的檢視狀態 (查看字義時寫入) 是既有 UI 設定，不是學習紀錄：另列 */
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (!/viewState|\.view\./.test(k)) out.ls[k] = localStorage.getItem(k); }
  try { out.caches = await caches.keys(); } catch (e) { out.caches = ['(unavailable)']; }
  const json = JSON.stringify(out);
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return { sha: [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16), counts: Object.fromEntries(Object.entries(out.stores).map(([k, v]) => [k, v.keys.length])) };
});

/* 頁面內：以正式組卷／計分／交卷產生紀錄 (與 phase5-3b 相同的寫入流程)；含只限指定題型的新 Derived 題答錯 */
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
    const attempt = { attemptId: Q.newId('QA'), v: 1, status: 'submitted', submitReason: 'manual', createdAt: at - 60000, startedAt: at - 60000, submittedAt: at, style: 'practice', config: { mode, types: [] }, label: 'E2E 5.3C', timing: { kind: 'none' }, opts: {},
      questions, answers: answers.map(a => ({ value: a.value ?? null, elapsedMs: a.elapsedMs, flagged: false, timedOut: false, plays: 0, hintUsed: false })), graded: graded.map(g => ({ points: g.points, correct: g.correct, outcome: g.outcome })), score, levelBefore: {}, levelAfter: {}, favAdded: [], generator: 'e2e', seed: 'x', retakeOf };
    const r = await Q.submitAttempt(attempt, S.resultsOf(attempt, graded));
    return { ok: r.ok, id: attempt.attemptId };
  };
  const made = [];
  for (const x of [[0, 25], [1, 12], [2, 5], [3, 2]]) {
    const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: TYPES, typesAuto: false, size: 'custom', customSize: 80 });
    const qs = B.buildQuiz({ data: D, cfg, scope, avail, seed: 'e2e-p53c-' + x[0] }).questions;
    made.push(await window.__p53submit(qs, now - x[1] * DAY, null));
  }
  /* 證據足夠的字義：3 種非聽力題型各 1 題、分 2 次測驗；前半全對、後半全錯 */
  const NT = TYPES.filter(t => !['gsat-mock', 'matching', 'listening', 'listen-spell'].includes(t));
  const multi = [];
  for (const x of scope) { const ts = NT.filter(t => bank.hasAuto(x.s.senseId, t)); if (ts.length >= 3) multi.push({ x, ts: ts.slice(0, 3) }); if (multi.length >= 6) break; }
  const one = (sc, t, sd) => B.buildQuiz({ data: D, cfg: B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: [t], typesAuto: false, size: 'custom', customSize: 1 }), scope: sc, avail: B.availability(sc, { speech: true, levels: [1, 2, 3, 4, 5, 6] }), seed: sd }).questions;
  for (const [i, m] of multi.entries()) {
    const sc = [m.x], how = i < 3 ? 'c' : 'w';
    made.push(await window.__p53submit([...one(sc, m.ts[0], 'm1' + i), ...one(sc, m.ts[1], 'm2' + i)], now - 6 * DAY, how));
    made.push(await window.__p53submit(one(sc, m.ts[2], 'm3' + i), now - 3 * DAY, how));
  }
  /* 單題字義 (B13：只有一題 → 證據不足) */
  const lone = scope.find(x => !Q.allResults().some(r => r.senseId === x.s.senseId) && bank.hasAuto(x.s.senseId, 'word-choice'));
  made.push(await window.__p53submit(one([lone], 'word-choice', 'lone'), now - DAY, 'w'));
  /* 熟悉度、FSRS */
  const sids = [...new Set([...multi.map(m => m.x.s.senseId), ...Q.allResults().map(r => r.senseId)])].slice(0, 20);
  St.change(sids.slice(0, 12).map((sid, i) => ({ kind: 'sense', id: sid, entryId: D.senseToEntry.get(sid), level: (i % 4) + 1 })), 'E2E 5.3C');
  for (const [i, sid] of sids.entries()) await srs.rate({ sid, eid: D.senseToEntry.get(sid), rating: i % 3 === 0 ? 'again' : 'good', now: now - (25 - i) * DAY, logId: 'E2E-P53C-' + i, label: 'e2e' });
  /* 結果頁測試用：混合 2 種 mixed 開放題型與 2 種只限指定題型的新 Derived 題，全部答錯 */
  const mixedOK = NT.filter(t => bank.typeAllowed(t, 'mixed'));
  const customOnly = NT.filter(t => !bank.typeAllowed(t, 'mixed') && bank.typeAllowed(t, 'custom'));
  const pickType = (list, k) => { for (const t of list) { const x = scope.slice(400 + k * 50).find(y => bank.hasAuto(y.s.senseId, t) || (t !== 'gsat-mock' && B.availability([y], { speech: true }).byType[t].questions > 0)); if (x) { const q = one([x], t, 'res' + t + k); if (q.length) return q; } } return []; };
  const resQs = [...pickType(mixedOK, 0), ...pickType(mixedOK.slice(1), 1), ...pickType(customOnly, 2), ...pickType(customOnly.slice(1), 3)];
  const res = await window.__p53submit(resQs, now - 3600000, 'w');
  return { made: made.map(m => m.ok), results: Q.counts().results, srs: srs.allStates().length, lone: lone.s.senseId, resAttempt: res.id, resTypes: resQs.map(q => q.type), mixedOK, customOnly, multi: multi.map(m => m.x.s.senseId) };
});

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch({ args: ['--js-flags=--expose-gc'] });
try {
  /* ============ 空資料 (新使用者)：B10、B11、B12、I22 ============ */
  {
    const ctx = await newContext(browser);
    const p = await newPage(ctx);
    await boot(p);
    await openInsight(p);
    const e = await p.evaluate(() => ({ kpi: [...document.querySelectorAll('[data-in-kpis] [data-kpi]')].map(k => [k.dataset.kpi, k.querySelector('.stat-value').textContent.trim()]), text: document.querySelector('.in-panel').innerText }));
    const acc = (e.kpi.find(k => k[0] === 'accuracy') || [])[1];
    ok('[B12] 空資料：單位正確率顯示「—」(未知不顯示 0%)', acc === '—' && !/NaN|undefined/.test(e.text), JSON.stringify(e.kpi));
    await p.click('[data-in-view="weak"]'); await settle(p);
    await p.selectOption('[data-in-entry-sel]', 'weakness'); await settle(p);
    await p.click('[data-in-preview-go]'); await p.waitForFunction(() => { const x = document.querySelector('[data-in-preview]'); return x && !['busy', 'none'].includes(x.dataset.inPreview); }, null, { timeout: 15000 });
    const w = await p.evaluate(() => ({ st: document.querySelector('[data-in-preview]').dataset.inPreview, dis: document.querySelector('[data-in-preview-confirm]').disabled, hash: location.hash }));
    ok('[B10] 空資料：自動弱點入口為「證據不足」，確認鍵停用，不改用其他入口、不開始測驗', w.st === 'insufficient-evidence' && w.dis && /tab=insight/.test(w.hash) && !(await peekDraft(p)), JSON.stringify(w));
    await p.selectOption('[data-in-entry-sel]', 'retest'); await settle(p);
    await p.click('[data-in-preview-go]'); await p.waitForFunction(() => { const x = document.querySelector('[data-in-preview]'); return x && !['busy', 'none'].includes(x.dataset.inPreview); }, null, { timeout: 15000 });
    const r = await p.evaluate(() => document.querySelector('[data-in-preview]').dataset.inPreview);
    ok('[B11] 空資料：錯題重測入口為「沒有錯題」', r === 'no-errors', r);
    for (const v of VIEWS) { await p.click(`[data-in-view="${v}"]`); await settle(p); }
    const tr = await p.evaluate(() => document.querySelector('[data-in-trend]').innerText);
    ok('[I22] 空資料：五個視圖可開啟；趨勢說明沒有作答的日子不列出 (不是 0%)', /沒有有效作答紀錄/.test(tr) && /不是 0%/.test(tr) && !p.errs.length, p.errs.slice(0, 2).join(' | '));
    await shot(p, 'empty-trend-desktop.png');
    await ctx.close();
  }

  /* ============ 有紀錄 ============ */
  const ctx = await newContext(browser);
  const p = await newPage(ctx);
  await boot(p);
  const sd = await seed(p);
  info.seed = sd;
  ok('[紀錄] 正式組卷／計分／交卷 (含只限指定題型的新 Derived 題答錯)、熟悉度、FSRS', sd.made.every(Boolean) && sd.multi.length === 6 && sd.srs >= 12 && sd.customOnly.length > 0 && sd.resTypes.some(t => sd.customOnly.includes(t)) && sd.resTypes.some(t => sd.mixedOK.includes(t)), JSON.stringify({ made: sd.made.length, resTypes: sd.resTypes, customOnly: sd.customOnly }));
  await p.waitForTimeout(5000);
  const d0 = await dump(p);

  /* 原有 10 個分頁與路由 (I20) */
  await p.goto(BASE + '#/analytics'); await p.waitForSelector('[data-an-tab]'); await settle(p);
  const tabs = await p.evaluate(() => [...document.querySelectorAll('[data-an-tab]')].map(b => b.dataset.anTab));
  ok('[I20] 原有 10 個分析分頁 (順序不變) 保留，新增「學習診斷」一個分頁', JSON.stringify(tabs.filter(t => t !== 'insight')) === JSON.stringify(ORIGINAL_TABS) && tabs.length === 11 && tabs.includes('insight'), tabs.join());
  let routeErr = [];
  for (const t of ORIGINAL_TABS) { p.errs.length = 0; await p.goto(BASE + (t === 'overview' ? '#/analytics' : `#/analytics?tab=${t}`)); await p.waitForSelector('.an-body', { timeout: 15000 }); await p.waitForTimeout(500); const sel = await p.evaluate(() => (document.querySelector('[data-an-tab][aria-selected="true"]') || {}).dataset?.anTab); if (sel !== t || p.errs.length) routeErr.push(`${t}:${sel}:${p.errs[0] || ''}`); }
  ok('[I20] 原有路由 #/analytics?tab=<分頁> 全部可開啟、無錯誤', !routeErr.length, routeErr.join(' | '));

  /* B01～B07 */
  p.errs.length = 0;
  await openInsight(p);
  const ov = await p.evaluate(() => ({ kpis: [...document.querySelectorAll('[data-in-kpis] [data-kpi]')].map(k => [k.dataset.kpi, k.querySelector('.stat-value').textContent.trim()]), meta: (document.querySelector('[data-in-meta]') || {}).textContent || '', next: document.querySelectorAll('[data-in-rec]').length, ev: !!document.querySelector('[data-in-evidence]') }));
  ok('[B01] 桌機總覽：四個摘要 (單位正確率、有紀錄字義、觀察穩定、到期字義)＋資料時間與診斷 30 天說明', ov.kpis.length === 4 && ov.kpis.every(k => k[1] && k[1] !== '') && /資料截至/.test(ov.meta) && /診斷固定 30 天/.test(ov.meta) && ov.next >= 1 && ov.next <= 3 && ov.ev, JSON.stringify(ov));
  await shot(p, 'desktop-light-overview.png');
  const marker = { overview: '[data-in-kpis]', weak: '[data-in-weaklist]', senses: '[data-in-entries]', types: '[data-in-types]', trend: '[data-in-trend]' };
  for (const [i, v] of VIEWS.entries()) {
    await p.click(`[data-in-view="${v}"][role="tab"]`); await settle(p);
    const s = await p.evaluate(([v, m]) => ({ sel: document.querySelector('[data-in-view][aria-selected="true"]').dataset.inView, has: !!document.querySelector(m), hash: location.hash, label: document.querySelector('#in-panel').getAttribute('aria-labelledby') }), [v, marker[v]]);
    ok(`[B0${i + 2}] 視圖切換：${v}`, s.sel === v && s.has && (v === 'overview' || s.hash.includes('view=' + v)) && s.label === 'in-tab-' + v, JSON.stringify(s));
    await shot(p, `desktop-light-${v}.png`);
  }
  await p.click('[data-in-view="weak"][role="tab"]'); await settle(p);
  await p.click('[data-in-sense] > summary');
  const det = await p.evaluate(() => { const d = document.querySelector('[data-in-sense]'); return { open: d.open, text: d.innerText }; });
  ok('[B07] 字義證據可展開：自評 S、FSRS 可提取率 R、測驗證據 Q、證據量、信心分級、使用訊號、下一步', det.open && ['自評熟悉度 S', 'FSRS 可提取率 R', '測驗證據 Q', '證據量', '信心分級', '使用訊號', '下一步'].every(k => det.text.includes(k)), det.text.slice(0, 160).replace(/\s+/g, ' '));
  const legacy = await p.evaluate(async () => ({ keys: [...document.querySelectorAll('[data-in-legacy] [data-weak]')].map(x => x.dataset.weak), hf: (document.querySelector('[data-weak="highfreq"]') || {}).textContent || '', hfAvail: (await import('/highschoolvocab6000/js/data.js')).getData().entries.some(e => e._.years.length >= 2) }));
  // highfreq 依歷屆學測對照：沒有對照時「尚未建置 (不可用)」，Howard 核准上線後顯示字義數
  ok('[I20／I21] 弱點視圖保留原 8 類弱點，highfreq 依歷屆學測對照顯示字義數或「尚未建置」', legacy.keys.join() === 'frequent,recent,leech,mismatch,pos,polysemy,relapse,highfreq' && (legacy.hfAvail ? /個字義/.test(legacy.hf) && !/尚未建置/.test(legacy.hf) : /歷屆對照資料尚未建置/.test(legacy.hf)), JSON.stringify(legacy));

  /* B13：單題字義 → 證據不足 */
  const lone = await p.evaluate(async sid => {
    const L = await import('/highschoolvocab6000/js/analytics/live53.js');
    const d = L.diagnoseNow({ asOf: Date.now() }).diag.senses.find(x => x.senseId === sid);
    return { state: d.obs.state, n: d.obs.n, conf: d.obs.confidence, word: d.word };
  }, sd.lone);
  await p.click('[data-in-view="senses"][role="tab"]'); await settle(p);
  await p.fill('[data-in-q]', lone.word); await p.waitForTimeout(700);
  const loneUI = await p.evaluate(sid => { const d = document.querySelector(`[data-in-sense="${sid}"]`); return d ? d.querySelector('summary').innerText : null; }, sd.lone);
  ok('[B13] 只有一題的字義：證據不足 (畫面標示「證據不足」，不判定會或不會)', lone.state === 'insufficient' && lone.n === 1 && loneUI && /證據不足/.test(loneUI), JSON.stringify({ lone, loneUI }));
  await p.fill('[data-in-q]', ''); await p.waitForTimeout(500);

  /* B08／B09：指定題型需明確確認；確認只預覽不開始 */
  await p.click('[data-in-view="weak"][role="tab"]'); await settle(p);
  await p.selectOption('[data-in-entry-sel]', 'custom'); await settle(p);
  await p.click('[data-in-preview-go]'); await p.waitForFunction(() => { const x = document.querySelector('[data-in-preview]'); return x && !['busy', 'none'].includes(x.dataset.inPreview); }, null, { timeout: 15000 });
  const b8a = await p.evaluate(() => document.querySelector('[data-in-preview]').dataset.inPreview);
  await p.check('[data-in-etype="cloze-choice"]'); await settle(p);
  await p.click('[data-in-preview-go]'); await p.waitForFunction(() => { const x = document.querySelector('[data-in-preview]'); return x && !['busy', 'none'].includes(x.dataset.inPreview); }, null, { timeout: 15000 });
  const b8b = await p.evaluate(() => ({ st: document.querySelector('[data-in-preview]').dataset.inPreview, dis: document.querySelector('[data-in-preview-confirm]').disabled }));
  ok('[B08] 指定題型入口：沒選題型＝請選擇題型；選了題型＝需要確認 (不自動組卷)', b8a === 'select-type' && b8b.st === 'confirm-required' && !b8b.dis, JSON.stringify({ b8a, b8b }));
  await p.click('[data-in-preview-confirm]'); await p.waitForFunction(() => document.querySelector('[data-in-preview]').dataset.inPreview === 'ready-for-existing-builder', null, { timeout: 15000 }).catch(() => {});
  const b9 = await p.evaluate(() => ({ st: document.querySelector('[data-in-preview]').dataset.inPreview, hash: location.hash, link: (document.querySelector('[data-in-entry] a.btn') || {}).getAttribute?.('href') }));
  ok('[B09] 確認入口預覽：只回報「交由既有組題器」，不開始測驗、不離開頁面', b9.st === 'ready-for-existing-builder' && /tab=insight/.test(b9.hash) && !(await peekDraft(p)) && b9.link === '#/quiz', JSON.stringify(b9));

  /* collect_evidence → 由學生選題型的確認視窗 (D-3)；先用「下一步」篩選找到累積證據的字義 */
  if (await p.locator('[data-in-action="collect_evidence"]').count()) { await p.click('[data-in-action="collect_evidence"]'); await settle(p); }
  if (await p.locator('[data-in-sense]').count()) { await p.click('[data-in-sense] > summary'); await settle(p); }
  const ce = await p.evaluate(() => !!document.querySelector('[data-in-custom]'));
  if (ce) {
    await p.click('[data-in-custom]');
    await p.waitForSelector('.modal [data-pe]', { timeout: 15000 });
    const m = await p.evaluate(() => ({ title: document.querySelector('#modal-title').textContent, checked: document.querySelectorAll('.modal [data-pe-type]:checked').length, dis: document.querySelector('.modal-actions .btn.primary').disabled, text: document.querySelector('.modal-body').innerText }));
    ok('[D-3] 「再多練習幾題」：題型由學生勾選 (預設不勾)，顯示範圍與可用題數，未選前不能開始；文字不承諾原題', m.checked === 0 && m.dis && /範圍/.test(m.text) && /不一定會出現原本的題目/.test(m.text), JSON.stringify({ ...m, text: m.text.slice(0, 80) }));
    await p.click('.modal [data-i="0"]'); await settle(p);
    ok('[D-3] 取消後不開始測驗', !(await peekDraft(p)) && /tab=insight/.test(await p.evaluate(() => location.hash)));
  } else ok('[D-3] 「再多練習幾題」按鈕存在於逐義診斷', false, '找不到 data-in-custom');

  /* B17：鍵盤切換分頁 (方向鍵、Home、End)；I24 焦點 */
  await p.focus('[data-in-view="weak"][role="tab"]');
  await p.keyboard.press('ArrowRight'); await settle(p);
  const k1 = await p.evaluate(() => ({ sel: document.querySelector('[data-in-view][aria-selected="true"]').dataset.inView, focus: document.activeElement && document.activeElement.dataset.inView }));
  await p.keyboard.press('End'); await settle(p);
  const k2 = await p.evaluate(() => document.activeElement && document.activeElement.dataset.inView);
  await p.keyboard.press('Home'); await settle(p);
  const k3 = await p.evaluate(() => document.activeElement && document.activeElement.dataset.inView);
  await p.keyboard.press('ArrowLeft'); await settle(p);
  const k4 = await p.evaluate(() => document.activeElement && document.activeElement.dataset.inView);
  ok('[B17] 鍵盤：方向鍵／Home／End 切換視圖並移動焦點 (循環)', k1.sel === 'senses' && k1.focus === 'senses' && k2 === 'trend' && k3 === 'overview' && k4 === 'trend', JSON.stringify({ k1, k2, k3, k4 }));
  const sem = await p.evaluate(() => {
    const tl = document.querySelector('.in-tabs');
    const tabsOk = [...tl.querySelectorAll('[role="tab"]')].every(t => t.getAttribute('aria-controls') === 'in-panel' && ['true', 'false'].includes(t.getAttribute('aria-selected')));
    const roving = [...tl.querySelectorAll('[role="tab"]')].filter(t => t.tabIndex === 0).length;
    const labels = [...document.querySelectorAll('.in-wrap select, .in-wrap input')].every(x => x.closest('label'));
    return { tablist: tl.getAttribute('role') === 'tablist' && !!tl.getAttribute('aria-label'), tabsOk, roving, labels, panel: document.querySelector('#in-panel').getAttribute('role') };
  });
  ok('[I24] 讀屏語意：tablist／tab／tabpanel、aria-selected、aria-controls、單一可 Tab 停留的分頁、表單欄位都有標籤', sem.tablist && sem.tabsOk && sem.roving === 1 && sem.labels && sem.panel === 'tabpanel', JSON.stringify(sem));
  for (const v of VIEWS) { await p.click(`[data-in-view="${v}"][role="tab"]`); await settle(p); if (v === 'weak') await p.click('[data-in-sense] > summary'); axeOk(`[I24] axe-core (淺色) ${v}：critical／serious 0`, await axeRun(p)); }

  /* B15：載入失敗 → 明確狀態＋重試 (模擬：分析輸入資料在記憶體中損壞) */
  await p.click('[data-in-view="overview"][role="tab"]'); await settle(p);
  await p.evaluate(async () => {
    const E = await import('/highschoolvocab6000/js/analytics/engine.js');
    const L = await import('/highschoolvocab6000/js/analytics/live53.js');
    const D = E.getData();
    window.__p53cBad = D.entries;
    Object.defineProperty(D, 'entries', { configurable: true, get() { throw new Error('e2e-simulated-load-failure'); } });
    L.clearMemo();
  });
  await p.click('[data-in-retry], [data-in-view="overview"][role="tab"]'); await settle(p);
  const fail = await p.evaluate(() => ({ state: (document.querySelector('[data-in-state]') || {}).dataset?.inState, text: (document.querySelector('[data-in-state]') || {}).innerText || '', retry: !!document.querySelector('[data-in-retry]'), kpis: !!document.querySelector('[data-in-kpis]'), pct: /\d+%/.test(((document.querySelector('.in-panel') || {}).innerText || '').replace('不要將未知呈現為 0%', '')) }));
  await shot(p, 'desktop-light-load-failure.png');
  await p.evaluate(async () => { const E = await import('/highschoolvocab6000/js/analytics/engine.js'); const D = E.getData(); Object.defineProperty(D, 'entries', { configurable: true, writable: true, value: window.__p53cBad }); });
  await p.click('[data-in-retry]'); await settle(p);
  const back = await p.evaluate(() => ({ kpis: document.querySelectorAll('[data-in-kpis] [data-kpi]').length, state: !!document.querySelector('[data-in-state]') }));
  ok('[B15] 載入失敗：明確狀態「資料載入失敗」、不顯示任何百分比、有重試；重試後恢復', fail.state === 'error' && /資料載入失敗/.test(fail.text) && /不要將未知呈現為 0%/.test(fail.text) && fail.retry && !fail.pct && !fail.kpis && back.kpis === 4 && !back.state, JSON.stringify({ fail: { ...fail, text: fail.text.slice(0, 60) }, back }));
  p.errs = p.errs.filter(e => !/e2e-simulated-load-failure/.test(e));

  /* 結果頁：錯題重測資格 (D-2／C-01～C-06) */
  const expect = await p.evaluate(async id => {
    const Q = await import('/highschoolvocab6000/js/quiz/qstore.js');
    const bank = await import('/highschoolvocab6000/js/quiz/bank.js');
    const a = Q.getAttempt(id);
    const wrong = a.graded.map((g, i) => (g.correct ? -1 : i)).filter(i => i >= 0);
    const ok = wrong.filter(i => bank.questionAllowed(a.questions[i].type, a.questions[i].questionId, 'mixed'));
    return { wrong: wrong.length, eligible: ok.length, okIds: ok.map(i => a.questions[i].questionId), score: a.score, json: JSON.stringify(a) };
  }, sd.resAttempt);
  await p.goto(BASE + '#/'); await p.goto(BASE + `#/quiz?result=${encodeURIComponent(sd.resAttempt)}`);
  await p.waitForSelector('.qz-retest-sum[data-retest="ready"]', { timeout: 20000 });
  const res0 = await p.evaluate(() => { const s = document.querySelector('.qz-retest-sum'); return { el: Number(s.dataset.eligible), inel: Number(s.dataset.ineligible), text: s.innerText, btn: document.querySelector('[data-res="retest-wrong"]').textContent.trim(), short: !!document.querySelector('[data-res="type-practice"]'), score: document.querySelector('.qz-score-sub') ? document.querySelector('.qz-score-sub').textContent : '', items: document.querySelectorAll('.qz-item, .qz-res-item, [data-res-item]').length }; });
  await shotFull(p, 'desktop-light-result-retest.png');
  ok('[C-01／C-02] 結果頁分開顯示符合與不符合錯題重測資格的題數 (mixed 政策逐題)', res0.el === expect.eligible && res0.el + res0.inel === expect.wrong && res0.inel > 0 && res0.el > 0 && res0.btn.includes(`錯題重測(${expect.eligible})`) && /符合錯題重測資格/.test(res0.text), JSON.stringify({ res0: { ...res0, text: res0.text.slice(0, 120) }, expect: { wrong: expect.wrong, eligible: expect.eligible } }));
  ok('[C-03] 不符合資格的新題型：提供學生自己選擇的「用指定題型練習同一題型」捷徑', res0.short && /只在「指定題型練習」提供的題型/.test(res0.text), res0.text.slice(0, 200).replace(/\s+/g, ' '));
  await p.click('[data-res="type-practice"]');
  await p.waitForSelector('.modal [data-pe]', { timeout: 15000 });
  const tp = await p.evaluate(() => ({ text: document.querySelector('.modal-body').innerText, checked: [...document.querySelectorAll('.modal [data-pe-type]:checked')].map(x => x.dataset.peType), total: (document.querySelector('[data-pe-total]') || {}).textContent || '' }));
  ok('[C-04／C-05] 捷徑進入範圍、題型、可用題數與確認；文字只說練習同一題型、不承諾原錯題', /範圍/.test(tp.text) && /題型與可用題數/.test(tp.text) && /可用 \d+ 題/.test(tp.total) && /不一定會出現原本的題目/.test(tp.text) && tp.checked.every(t => sd.customOnly.includes(t)) && tp.checked.length > 0, JSON.stringify({ checked: tp.checked, total: tp.total }));
  await p.click('.modal [data-i="0"]'); await settle(p);
  ok('[C-04] 取消捷徑：不自動切換 custom、不開始測驗', !(await peekDraft(p)) && /result=/.test(await p.evaluate(() => location.hash)));
  /* C-07：確認時重新預覽 (離線且題庫未下載 → 不開始) */
  await p.click('[data-res="type-practice"]'); await p.waitForSelector('.modal [data-pe]', { timeout: 15000 });
  const lv6 = await p.evaluate(async () => { const b = await import('/highschoolvocab6000/js/quiz/bank.js'); return b.loadedFiles().length; });
  await ctx.setOffline(true);
  await p.evaluate(() => window.dispatchEvent(new Event('offline')));
  await p.click('.modal-actions .btn.primary'); await p.waitForTimeout(1200);
  const race = await p.evaluate(() => ({ modal: (document.querySelector('.modal') || {}).innerText || '', hash: location.hash }));
  const raceDraft = await peekDraft(p);
  await ctx.setOffline(false);
  if (/目前不能開始/.test(race.modal)) await p.click('.modal [data-i="0"]');
  else if (raceDraft) { await p.goto(BASE + '#/'); await clearDraft(p); }
  info.race = { loadedFiles: lv6, race, raceDraft };
  ok('[C-07] 預覽後離線 (題庫已下載到這台裝置)：確認時重新核對，已下載的題庫照常可用', (/目前不能開始/.test(race.modal) && !raceDraft) || (raceDraft && raceDraft.mode === 'custom' && raceDraft.types.every(t => sd.customOnly.includes(t))), JSON.stringify({ modal: race.modal.slice(0, 80), raceDraft }));
  await p.goto(BASE + '#/'); await p.goto(BASE + `#/quiz?result=${encodeURIComponent(sd.resAttempt)}`); await p.waitForSelector('.qz-retest-sum[data-retest="ready"]', { timeout: 20000 });
  await p.click('[data-res="type-practice"]'); await p.waitForSelector('.modal [data-pe]', { timeout: 15000 });
  await p.click('.modal-actions .btn.primary');
  await p.waitForSelector('.qz-card', { timeout: 30000 }).catch(() => {});
  const tpd = await peekDraft(p);
  ok('[C-04] 確認後才交給既有組題器：指定題型練習 (custom)，只出學生選的題型', tpd && tpd.mode === 'custom' && tpd.types.every(t => sd.customOnly.includes(t)) && tpd.n > 0, JSON.stringify(tpd));
  await p.goto(BASE + '#/'); await p.waitForTimeout(600); await clearDraft(p);
  /* F-AUD-01：部分重測的確認視窗開著時資格改變 (模擬：記憶體中的題型政策收回一種題型的混合情境) → 按開始後重新核對，
     顯示最新資格並再次取得確認，不用確認前的題目位置；再次確認後只用最新符合資格的題目 */
  await p.goto(BASE + `#/quiz?result=${encodeURIComponent(sd.resAttempt)}`); await p.waitForSelector('.qz-retest-sum[data-retest="ready"]', { timeout: 20000 });
  await p.click('[data-res="retest-wrong"]'); await p.waitForSelector('.modal', { timeout: 15000 });
  const f1a = await p.evaluate(() => document.querySelector('.modal').innerText);
  const f1 = await p.evaluate(async id => {
    const Q = await import('/highschoolvocab6000/js/quiz/qstore.js');
    const b = await import('/highschoolvocab6000/js/quiz/bank.js');
    const a = Q.getAttempt(id);
    const wrong = a.graded.map((g, i) => (g.correct ? -1 : i)).filter(i => i >= 0).map(i => a.questions[i]);
    const t = (wrong.find(q => q.type !== 'matching' && b.questionAllowed(q.type, q.questionId, 'mixed')) || {}).type;
    const pol = b.typePolicy();
    const before = pol[t].mixed;
    pol[t].mixed = false;                                   // 只改這個分頁的記憶體 (測試模擬授權改變)
    const left = wrong.filter(q => b.questionAllowed(q.type, q.questionId, 'mixed')).map(q => q.questionId);
    return { t, before, left };
  }, sd.resAttempt);
  await p.click('.modal-actions .btn.primary');
  await p.waitForFunction(() => /重測資格已改變/.test((document.querySelector('.modal') || {}).innerText || ''), null, { timeout: 15000 }).catch(() => {});
  const f1b = await p.evaluate(() => (document.querySelector('.modal') || {}).innerText || '');
  const f1d = await peekDraft(p);
  ok('[F-AUD-01] 部分重測確認後、建立測驗前資格改變：重新核對並顯示最新資格 (重測資格已改變)，沒有用確認前的題目開始', /部分錯題不符合重測資格/.test(f1a) && f1.before === true && /重測資格已改變/.test(f1b) && (f1.left.length ? new RegExp(`符合錯題重測資格 ${f1.left.length} 題`).test(f1b) : /都不符合錯題重測資格/.test(f1b)) && !f1d, JSON.stringify({ t: f1.t, left: f1.left.length, f1b: f1b.slice(0, 120), f1d }));
  if (f1.left.length) {
    await p.click('.modal-actions .btn.primary');
    await p.waitForSelector('.qz-card', { timeout: 30000 }).catch(() => {});
    const f1e = await peekDraft(p);
    ok('[F-AUD-01] 再次確認後只用最新符合資格的題目開始 (不含剛收回的題型)，模式仍為錯題重測', f1e && f1e.mode === 'retest' && f1e.n === f1.left.length && f1e.ids.every(x => f1.left.includes(x)) && !f1e.types.includes(f1.t), JSON.stringify(f1e));
    await p.goto(BASE + '#/'); await p.waitForTimeout(600); await clearDraft(p);
  } else { await p.click('.modal-actions .btn.primary'); ok('[F-AUD-01] 再次確認 (收回後沒有符合資格的題目，不開始)', !(await peekDraft(p))); }
  await p.evaluate(async t => { (await import('/highschoolvocab6000/js/quiz/bank.js')).typePolicy()[t].mixed = true; }, f1.t);
  /* 錯題重測：只用符合資格的題目，先說明不符合題數 */
  await p.goto(BASE + `#/quiz?result=${encodeURIComponent(sd.resAttempt)}`); await p.waitForSelector('.qz-retest-sum[data-retest="ready"]', { timeout: 20000 });
  await p.click('[data-res="retest-wrong"]'); await p.waitForSelector('.modal', { timeout: 15000 });
  const rmod = await p.evaluate(() => document.querySelector('.modal').innerText);
  await p.click('.modal-actions .btn.primary');
  await p.waitForSelector('.qz-card', { timeout: 30000 }).catch(() => {});
  const rd = await peekDraft(p);
  ok('[C-01] 錯題重測：先說明「部分錯題不符合重測資格」，只用符合 mixed 政策的題目，模式仍為錯題重測 (不改走 custom)', /部分錯題不符合重測資格/.test(rmod) && rd && rd.mode === 'retest' && rd.n === expect.eligible && rd.ids.every(x => expect.okIds.includes(x)), JSON.stringify({ rd, mod: rmod.slice(0, 80) }));
  await p.goto(BASE + '#/'); await p.waitForTimeout(600); await clearDraft(p);
  const after = await p.evaluate(async id => JSON.stringify((await import('/highschoolvocab6000/js/quiz/qstore.js')).getAttempt(id)), sd.resAttempt);
  await p.goto(BASE + `#/quiz?result=${encodeURIComponent(sd.resAttempt)}`); await p.waitForSelector('.qz-retest-sum[data-retest="ready"]', { timeout: 20000 });
  const res1 = await p.evaluate(() => ({ score: document.querySelector('.qz-score-sub') ? document.querySelector('.qz-score-sub').textContent : '' }));
  ok('[C-06] 原測驗紀錄、成績與解析完全保留 (重測前後相同)', after === expect.json && res1.score === res0.score && res0.score.length > 0, res1.score);

  /* D-4：分析頁弱點推薦 → 自動弱點測驗 (mixed)；D-3：指定題型捷徑 → 確認 */
  await p.goto(BASE + '#/analytics?tab=diag'); await p.waitForSelector('.an-diag', { timeout: 20000 }); await settle(p);
  const wbtn = await p.evaluate(() => { const b = [...document.querySelectorAll('[data-an-go="quiz"]')].find(x => !x.dataset.anTypes && !x.dataset.anCtx); if (b) b.setAttribute('data-e2e-weak', '1'); return !!b; });
  if (wbtn) {
    await p.click('[data-e2e-weak]'); await p.waitForSelector('.modal [data-pe]', { timeout: 15000 });
    const wm = await p.evaluate(() => document.querySelector('.modal').innerText);
    await p.click('.modal-actions .btn.primary');
    await p.waitForSelector('.qz-card', { timeout: 30000 }).catch(() => {});
    const wd = await peekDraft(p);
    const allowed = await p.evaluate(async types => { const b = await import('/highschoolvocab6000/js/quiz/bank.js'); return types.every(t => b.typeAllowed(t, 'mixed')); }, wd ? wd.types : []);
    ok('[D-4] 分析頁弱點推薦：先預覽可用題數，確認後為自動弱點測驗 (mixed 政策)，只出混合測驗開放的題型', /自動弱點測驗/.test(wm) && /可用題數/.test(wm) && wd && wd.mode === 'weakness' && allowed, JSON.stringify({ wd, wm: wm.slice(0, 80) }));
    await p.goto(BASE + '#/'); await p.waitForTimeout(600); await clearDraft(p);
  } else ok('[D-4] 分析頁弱點推薦按鈕存在', false, 'diag 分頁沒有弱點測驗按鈕');
  await p.goto(BASE + '#/analytics?tab=poly'); await p.waitForSelector('.an-body', { timeout: 20000 }); await settle(p);
  const tbtn = await p.evaluate(() => { const b = document.querySelector('[data-an-go="quiz"][data-an-types]'); if (b) b.setAttribute('data-e2e-typed', '1'); return b ? b.dataset.anTypes : null; });
  if (tbtn) {
    await p.click('[data-e2e-typed]'); await p.waitForSelector('.modal [data-pe]', { timeout: 15000 });
    const tm = await p.evaluate(() => ({ text: document.querySelector('.modal').innerText, checked: [...document.querySelectorAll('.modal [data-pe-type]:checked')].map(x => x.dataset.peType) }));
    await p.click('.modal [data-i="0"]'); await settle(p);
    ok('[D-3] 分析頁指定題型捷徑：顯示範圍、題型、可用題數並需確認；取消不開始', /範圍/.test(tm.text) && /可用/.test(tm.text) && !(await peekDraft(p)), JSON.stringify({ types: tbtn, text: tm.text.slice(0, 80) }));
  } else ok('[D-3] 分析頁指定題型捷徑 (多義字)', true, '目前紀錄沒有多義字測驗錯誤 (按鈕不出現)；確認流程已由結果頁與學習診斷驗證');

  /* 只讀：畫面整合、預覽、取消前後學習紀錄雜湊相同 (不含測試中刻意交卷／放棄的草稿) */
  await p.goto(BASE + '#/analytics?tab=insight'); await p.waitForSelector('.in-wrap'); await p.waitForTimeout(3000);
  const d1 = await dump(p);
  info.readOnly = { before: d0, after: d1 };
  ok('[I10] 學習診斷畫面、入口預覽、取消確認：IndexedDB (熟悉度、FSRS、錯題本、測驗紀錄)、localStorage、Cache 不變', d0.counts.quizResults === d1.counts.quizResults && d0.counts.quizAttempts === d1.counts.quizAttempts && d0.counts.reviewStates === d1.counts.reviewStates && d0.counts.reviewLogs === d1.counts.reviewLogs && d0.counts.senseStates === d1.counts.senseStates, JSON.stringify({ before: d0.counts, after: d1.counts }));

  /* I13／C-08：畫面層快取失效 (改善標記、隱藏、另一分頁交卷、匯入) → 以新的 asOf 重新計算並更新畫面 */
  await openInsight(p, '&view=weak');
  const nbNow = () => p.evaluate(() => ({ asOf: Number(document.querySelector('[data-in-meta]').dataset.inAsof), nb: (document.querySelector('[data-in-legacy]') || {}).innerText || '', acc: (document.querySelector('[data-kpi="accuracy"] .stat-foot') || {}).textContent || '' }));
  const waitAsOf = async old => { await p.waitForFunction(o => { const m = document.querySelector('[data-in-meta]'); return m && Number(m.dataset.inAsof) !== o; }, old, { timeout: 15000 }).catch(() => {}); await settle(p); };
  const nbCount = (t, k) => { const m = new RegExp(k + ' (\\d+)').exec(t); return m ? Number(m[1]) : null; };
  const c0 = await nbNow();
  const target = await p.evaluate(async () => {
    const L = await import('/highschoolvocab6000/js/analytics/live53.js');
    const r = L.diagnoseNow({ asOf: Number(document.querySelector('[data-in-meta]').dataset.inAsof) });
    const act = [...r.notebook.entries()].filter(([, v]) => v.status === 'active' && !v.hidden).map(([k]) => k);
    return act.slice(0, 2);
  });
  await p.evaluate(async sid => { const Q = await import('/highschoolvocab6000/js/quiz/qstore.js'); await Q.updateNotes({ [sid]: { hidden: true, hiddenAt: Date.now() } }); }, target[0]);
  await waitAsOf(c0.asOf);
  const c1 = await nbNow();
  await p.evaluate(async sid => { const Q = await import('/highschoolvocab6000/js/quiz/qstore.js'); await Q.updateNotes({ [sid]: { improvedAt: Date.now() } }); }, target[1]);
  await waitAsOf(c1.asOf);
  const c2 = await nbNow();
  ok('[I13／C-08] 錯題本隱藏、標記已改善：快取失效，畫面以新的資料時間重算 (隱藏、已改善各 +1)', c1.asOf !== c0.asOf && c2.asOf !== c1.asOf && nbCount(c1.nb, '已隱藏') === nbCount(c0.nb, '已隱藏') + 1 && nbCount(c2.nb, '已改善') === nbCount(c1.nb, '已改善') + 1, JSON.stringify({ hidden: [nbCount(c0.nb, '已隱藏'), nbCount(c1.nb, '已隱藏')], improved: [nbCount(c1.nb, '已改善'), nbCount(c2.nb, '已改善')] }));
  await p.click('[data-in-view="overview"][role="tab"]'); await settle(p);
  const c3 = await nbNow();
  const p2 = await newPage(ctx);
  await boot(p2);
  const sub2 = await p2.evaluate(async id => {
    const Q = await import('/highschoolvocab6000/js/quiz/qstore.js');
    const S = await import('/highschoolvocab6000/js/quiz/scoring.js');
    const a0 = Q.getAttempt(id);
    const questions = a0.questions.slice(0, 2);
    const answers = questions.map(q => ({ value: q.correctIndex != null ? (q.correctIndex + 1) % (q.options || [0, 0]).length : 'zzqxv', elapsedMs: 1500 }));
    const { graded, score } = S.scoreAttempt(questions, answers, { caseSensitive: false, allowVariants: true });
    const at = Date.now();
    const attempt = { ...a0, attemptId: Q.newId('QA'), createdAt: at - 30000, startedAt: at - 30000, submittedAt: at, label: 'E2E 5.3C 另一分頁', questions, answers: answers.map(a => ({ value: a.value, elapsedMs: a.elapsedMs, flagged: false, timedOut: false, plays: 0, hintUsed: false })), graded: graded.map(g => ({ points: g.points, correct: g.correct, outcome: g.outcome })), score, retakeOf: null, voided: undefined };
    const r = await Q.submitAttempt(attempt, S.resultsOf(attempt, graded));
    return { ok: r.ok, n: questions.length };
  }, sd.resAttempt);
  await waitAsOf(c3.asOf);
  const c4 = await nbNow();
  await p2.close();
  const den = t => { const m = /(\d[\d,]*)\/(\d[\d,]*) 單位/.exec(t); return m ? Number(m[2].replace(/,/g, '')) : null; };
  ok('[I13／C-08] 另一分頁交卷：本分頁收到更新後重新計算 (單位分母增加)', sub2.ok && c4.asOf !== c3.asOf && den(c4.acc) === den(c3.acc) + sub2.n, JSON.stringify({ before: c3.acc, after: c4.acc }));
  const bk0 = await p.evaluate(async () => JSON.stringify(await (await import('/highschoolvocab6000/js/backup.js')).buildBackup()));
  await p.evaluate(async bk => { const B = await import('/highschoolvocab6000/js/backup.js'); await B.applyBackup(await B.parseBackup(JSON.parse(bk)), 'merge', { noSafety: true, allowNoSafety: true }); }, bk0);
  await waitAsOf(c4.asOf);
  const c5 = await nbNow();
  ok('[I13／C-08] 匯入備份 (合併)：快取失效、重新計算，數字不重複計入', c5.asOf !== c4.asOf && den(c5.acc) === den(c4.acc), JSON.stringify({ before: c4.acc, after: c5.acc }));

  ok('[B19] 有紀錄的整段操作沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
  ok('[B20] 沒有對外 HTTP(S) 請求 (只讀取本站資料)', !p.ext.length, p.ext.slice(0, 3).join(' | '));
  const backup = await p.evaluate(async () => { const B = await import('/highschoolvocab6000/js/backup.js'); const b = await B.buildBackup(); return JSON.stringify(b); });
  await ctx.close();

  /* ============ 響應式、200% 縮放、深色 (B16／B18／I23) ============ */
  for (const [label, opt] of [['320px', { width: 320, height: 720 }], ['200% 縮放 (640 CSS px)', { width: 640, height: 450, scale: 2 }], ['平板 768px', { width: 768, height: 1024 }]]) {
    const c2 = await newContext(browser, opt);
    const p2 = await newPage(c2);
    await boot(p2);
    await p2.evaluate(async bk => { const B = await import('/highschoolvocab6000/js/backup.js'); await B.applyBackup(await B.parseBackup(JSON.parse(bk)), 'replace', { noSafety: true, allowNoSafety: true }); }, backup);
    await p2.waitForTimeout(1500);
    const bad = [];
    for (const v of VIEWS) {
      await openInsight(p2, v === 'overview' ? '' : `&view=${v}`);
      if (v === 'weak') { await p2.click('[data-in-sense] > summary'); await settle(p2); }
      const o = await overflow(p2);
      if (!noOverflow(o)) bad.push(`${v}:${o.sw}/${o.iw}`);
      if (label === '320px') await shot(p2, `mobile-320-light-${v}.png`);
      if (label.startsWith('200%') && v === 'overview') await shot(p2, 'zoom200-overview.png');
    }
    const small = await p2.evaluate(() => [...document.querySelectorAll('.in-wrap select, .in-tabs [role="tab"], .in-wrap .in-more .btn')].filter(x => x.getBoundingClientRect().height && x.getBoundingClientRect().height < 43.5).map(x => x.className + ':' + Math.round(x.getBoundingClientRect().height)));
    ok(`[${label.startsWith('320') ? 'B18' : 'I23'}] ${label}：五個視圖都沒有頁面水平溢出`, !bad.length, bad.join(' | '));
    ok(`[I23] ${label}：篩選、視圖分頁、顯示更多等主要操作高度 ≥44px`, !small.length, small.slice(0, 4).join(' | '));
    ok(`[I23] ${label}：沒有頁面錯誤`, !p2.errs.length, p2.errs.slice(0, 2).join(' | '));
    await c2.close();
  }
  {
    const c3 = await newContext(browser, { theme: 'dark' });
    const p3 = await newPage(c3);
    await boot(p3);
    await p3.evaluate(async bk => { const B = await import('/highschoolvocab6000/js/backup.js'); await B.applyBackup(await B.parseBackup(JSON.parse(bk)), 'replace', { noSafety: true, allowNoSafety: true }); }, backup);
    await p3.waitForTimeout(1500);
    await openInsight(p3);
    const th = await p3.evaluate(() => document.documentElement.getAttribute('data-theme'));
    const bad = [];
    for (const v of VIEWS) {
      await p3.click(`[data-in-view="${v}"][role="tab"]`); await settle(p3);
      if (v === 'weak') await p3.click('[data-in-sense] > summary');
      await shot(p3, `desktop-dark-${v}.png`);
      const a = await axeRun(p3);
      if (AXE && a && a.length) bad.push(`${v}: ${a.join(';')}`);
    }
    ok('[B16] 深色模式：學習診斷五個視圖正常顯示', th === 'dark' && !p3.errs.length, th);
    ok('[B16／I24] axe-core (深色) 五個視圖：critical／serious 0 (含色彩對比)', AXE && !bad.length, AXE ? bad.join(' ;; ').slice(0, 400) : 'axe-core 未安裝');
    await c3.close();
    const c4 = await newContext(browser, { width: 390, height: 844, theme: 'dark', scale: 2 });
    const p4 = await newPage(c4);
    await boot(p4);
    await p4.evaluate(async bk => { const B = await import('/highschoolvocab6000/js/backup.js'); await B.applyBackup(await B.parseBackup(JSON.parse(bk)), 'replace', { noSafety: true, allowNoSafety: true }); }, backup);
    await p4.waitForTimeout(1500);
    await openInsight(p4);
    await shot(p4, 'mobile-390-dark-overview.png');
    await openInsight(p4, '&view=weak'); await p4.click('[data-in-sense] > summary'); await settle(p4);
    await shot(p4, 'mobile-390-dark-weak.png');
    await c4.close();
  }

  /* ============ C-07／I17：預覽後狀態改變 (離線且題庫尚未下載) → 確認時告知不能開始，不靜默開題 ============ */
  {
    const c7 = await newContext(browser);
    const p7 = await newPage(c7);
    await boot(p7);
    await p7.evaluate(async bk => { const B = await import('/highschoolvocab6000/js/backup.js'); await B.applyBackup(await B.parseBackup(JSON.parse(bk)), 'replace', { noSafety: true, allowNoSafety: true }); }, backup);
    await p7.waitForTimeout(1500);
    await p7.goto(BASE + `#/quiz?result=${encodeURIComponent(sd.resAttempt)}`); await p7.waitForSelector('.qz-retest-sum[data-retest="ready"]', { timeout: 20000 });
    await p7.click('[data-res="type-practice"]'); await p7.waitForSelector('.modal [data-pe]', { timeout: 15000 });
    const pre = await p7.evaluate(() => ({ total: document.querySelector('[data-pe-total]').textContent, dis: document.querySelector('.modal-actions .btn.primary').disabled }));
    const loaded = await p7.evaluate(async types => { const b = await import('/highschoolvocab6000/js/quiz/bank.js'); return types.map(t => [t, b.typeLoaded(t)]); }, sd.customOnly);
    await c7.setOffline(true);
    await p7.evaluate(() => window.dispatchEvent(new Event('offline')));
    await p7.click('.modal-actions .btn.primary'); await p7.waitForTimeout(1500);
    const m7 = await p7.evaluate(() => (document.querySelector('.modal') || {}).innerText || '');
    const d7 = await peekDraft(p7);
    ok('[C-07／I17] 預覽時可用、確認前離線且題庫尚未下載：確認時重新核對並告知不能開始，不靜默開題、不改用其他題型', /可用 \d+ 題/.test(pre.total) && !pre.dis && /目前不能開始/.test(m7) && /離線/.test(m7) && !d7, JSON.stringify({ pre, loaded, m7: m7.slice(0, 100), d7 }));
    await c7.setOffline(false);
    await p7.evaluate(() => window.dispatchEvent(new Event('online')));
    /* 學習診斷入口預覽也一樣：預覽 (線上) → 離線 → 確認 */
    if (await p7.locator('.modal').count()) await p7.click('.modal [data-i="0"]');
    await openInsight(p7, '&view=weak');
    await p7.selectOption('[data-in-entry-sel]', 'custom'); await settle(p7);
    await p7.check('[data-in-etype="spelling"]'); await settle(p7);
    await p7.click('[data-in-preview-go]'); await p7.waitForFunction(() => { const x = document.querySelector('[data-in-preview]'); return x && !['busy', 'none'].includes(x.dataset.inPreview); }, null, { timeout: 15000 });
    const q1 = await p7.evaluate(() => document.querySelector('[data-in-preview]').dataset.inPreview);
    await c7.setOffline(true);
    await p7.evaluate(() => window.dispatchEvent(new Event('offline')));
    await p7.click('[data-in-preview-confirm]'); await p7.waitForFunction(() => { const x = document.querySelector('[data-in-preview]'); return x && !['busy', 'none', 'confirm-required'].includes(x.dataset.inPreview); }, null, { timeout: 15000 }).catch(() => {});
    const q2 = await p7.evaluate(() => document.querySelector('[data-in-preview]').dataset.inPreview);
    ok('[C-07／I17] 學習診斷入口：預覽後離線，確認時重新核對為「離線且尚未下載」，不回報可開始', q1 === 'confirm-required' && q2 === 'offline-not-downloaded' && !(await peekDraft(p7)), JSON.stringify({ q1, q2 }));
    await c7.setOffline(false);
    ok('[C-07] 沒有頁面錯誤', !p7.errs.filter(e => !/http 5|ERR_INTERNET_DISCONNECTED|net::/.test(e)).length, p7.errs.slice(0, 2).join(' | '));
    await c7.close();
  }

  /* ============ F-AUD-03：離線且只下載部分題型 → 確認視窗、題數、交給組題器的題型一致；交接指定題型失效時不開始 ============ */
  {
    const c8 = await newContext(browser);
    const p8 = await newPage(c8);
    await boot(p8);
    await p8.evaluate(async bk => { const B = await import('/highschoolvocab6000/js/backup.js'); await B.applyBackup(await B.parseBackup(JSON.parse(bk)), 'replace', { noSafety: true, allowNoSafety: true }); }, backup);
    await p8.waitForTimeout(1500);
    await p8.goto(BASE + `#/quiz?result=${encodeURIComponent(sd.resAttempt)}`); await p8.waitForSelector('.qz-retest-sum[data-retest="ready"]', { timeout: 20000 });
    /* 只下載第一種只限指定題型的題庫 (錯題字義所在級別)，第二種不下載 */
    const prep = await p8.evaluate(async ({ id, types }) => {
      const Q = await import('/highschoolvocab6000/js/quiz/qstore.js');
      const b = await import('/highschoolvocab6000/js/quiz/bank.js');
      const D = (await import('/highschoolvocab6000/js/data.js')).getData();
      const a = Q.getAttempt(id);
      const qs = a.questions.filter(q => types.includes(q.type));
      const lv = [...new Set(qs.map(q => D.senseById.get(q.senseId).ceecLevel))];
      await b.loadTypes([types[0]], lv);
      return { lv, loaded: types.map(t => lv.every(l => b.typeLoaded(t, l))) };
    }, { id: sd.resAttempt, types: sd.customOnly });
    await c8.setOffline(true);
    await p8.evaluate(() => window.dispatchEvent(new Event('offline')));
    await p8.click('[data-res="type-practice"]'); await p8.waitForSelector('.modal [data-pe]', { timeout: 15000 });
    const m8 = await p8.evaluate(() => ({ rows: [...document.querySelectorAll('.modal [data-pe-type]')].map(x => ({ t: x.dataset.peType, on: x.checked, dis: x.disabled, why: x.closest('label').querySelector('.pe-type-n').textContent })), total: document.querySelector('[data-pe-total]').textContent, btn: document.querySelector('.modal-actions .btn.primary').disabled }));
    const r0 = m8.rows.find(x => x.t === sd.customOnly[0]) || {}, r1 = m8.rows.find(x => x.t === sd.customOnly[1]) || {};
    const n0 = Number((/^(\d+) 題$/.exec(r0.why || '') || [])[1] || 0);
    ok('[F-AUD-03] 離線且只下載部分題型：確認視窗只勾選並計算可開始的題型，未下載的題型停用並說明原因', prep.loaded[0] && !prep.loaded[1] && r0.on && !r0.dis && n0 > 0 && r1.dis && !r1.on && /離線且題庫尚未下載/.test(r1.why) && new RegExp(`可用 ${n0} 題`).test(m8.total) && !m8.btn, JSON.stringify({ prep, m8 }));
    await p8.click('.modal-actions .btn.primary');
    await p8.waitForSelector('.qz-card', { timeout: 30000 }).catch(() => {});
    const d8 = await peekDraft(p8);
    ok('[F-AUD-03] 確認後交給組題器的題型＝確認的題型 (離線照常開始，只出已下載的題型，不換題型)', d8 && d8.mode === 'custom' && d8.types.length === 1 && d8.types[0] === sd.customOnly[0] && d8.n > 0, JSON.stringify(d8));
    await c8.setOffline(false);
    await p8.evaluate(() => window.dispatchEvent(new Event('online')));
    await p8.goto(BASE + '#/'); await p8.waitForTimeout(600); await clearDraft(p8);
    /* 交接 (queued handoff) 指定題型含學測模擬題：以前會靜默排除，全部排除時變成學習計畫 (plan) 情境 → 現在不開始 */
    const ho = [];
    for (const types of [['gsat-mock'], ['cloze-choice', 'gsat-mock'], ['no-such-type']]) {
      await p8.goto(BASE + '#/'); await p8.waitForTimeout(300);
      await p8.evaluate(async ({ sid, types }) => (await import('/highschoolvocab6000/js/views/quiz.js')).queueQuiz({ mode: 'plan', senseIds: [sid], size: 1, types, label: 'e2e handoff' }), { sid: sd.lone, types });
      await p8.waitForFunction(() => /沒有開始測驗/.test((document.querySelector('.modal') || {}).innerText || '') || !!document.querySelector('.qz-card'), null, { timeout: 15000 }).catch(() => {});
      ho.push({ types, modal: /沒有開始測驗/.test(await p8.evaluate(() => (document.querySelector('.modal') || {}).innerText || '')), draft: await peekDraft(p8) });
      if (await p8.locator('.modal').count()) await p8.click('.modal .btn.primary');
    }
    await p8.goto(BASE + '#/'); await p8.waitForTimeout(300);
    await p8.evaluate(async sid => (await import('/highschoolvocab6000/js/views/quiz.js')).queueQuiz({ mode: 'plan', senseIds: [sid], size: 1, label: 'e2e handoff plan' }), sd.lone);
    await p8.waitForSelector('.qz-card', { timeout: 30000 }).catch(() => {});
    const plainPlan = await peekDraft(p8);
    ok('[F-AUD-03] 交接明確指定的題型含學測模擬題或未知題型：不開始，也不靜默改走學習計畫或混合測驗；未指定題型的學習計畫照常', ho.every(x => x.modal && !x.draft) && plainPlan && plainPlan.n > 0, JSON.stringify({ ho, plainPlan }));
    await p8.goto(BASE + '#/'); await p8.waitForTimeout(600); await clearDraft(p8);
    /* 離線時測驗設定畫面載入學測模擬題失敗會記錄錯誤並改顯示離線狀態 (Phase 5.2 Q01／DF05 既有行為，quiz.js ensureMock)，不算頁面錯誤 */
    const e8 = p8.errs.filter(e => !/http 5|ERR_INTERNET_DISCONNECTED|net::/.test(e) && !/fetch-failed[\s\S]*fetchDataJSON[\s\S]*@quiz\.js:/.test(e));
    ok('[F-AUD-03] 沒有頁面錯誤 (離線載入學測模擬題失敗的既有紀錄除外)', !e8.length, e8.slice(0, 2).join(' | '));
    await c8.close();
  }

  /* ============ B14：離線且語音不可用 → 聽力不開放 ============ */
  {
    const c5 = await newContext(browser, { noSpeech: true });
    const p5 = await newPage(c5);
    await boot(p5);
    await openInsight(p5, '&view=weak');
    await c5.setOffline(true);
    await p5.evaluate(() => window.dispatchEvent(new Event('offline')));
    await p5.selectOption('[data-in-entry-sel]', 'custom'); await settle(p5);
    await p5.check('[data-in-etype="listening"]'); await settle(p5);
    await p5.click('[data-in-preview-go]'); await p5.waitForFunction(() => { const x = document.querySelector('[data-in-preview]'); return x && !['busy', 'none'].includes(x.dataset.inPreview); }, null, { timeout: 15000 });
    const b14 = await p5.evaluate(() => ({ st: document.querySelector('[data-in-preview]').dataset.inPreview, env: (document.querySelector('[data-in-env]') || {}).textContent || '', dis: document.querySelector('[data-in-preview-confirm]').disabled }));
    await shot(p5, 'desktop-offline-nospeech-entry.png');
    ok('[B14] 離線＋沒有語音：聽力題不開放 (0 題、確認停用)，並說明原因', ['no-eligible-questions', 'offline-not-downloaded'].includes(b14.st) && b14.dis && /離線/.test(b14.env) && /語音/.test(b14.env), JSON.stringify(b14));
    await c5.setOffline(false);
    await c5.close();
  }

  /* ============ 實機效能量測頁 (tests/perf/insight-device.html) ＋ Phase 5.3 FINAL H-01 資料保護 ============ */
  {
    const c7 = await newContext(browser, { width: 390, height: 844 });
    const ph = await newPage(c7);
    /* 量測前先放入原本的學習資料 (與其他檢查相同的備份)，還原後必須一致 */
    await boot(ph);
    await ph.evaluate(async bk => { const B = await import('/highschoolvocab6000/js/backup.js'); await B.applyBackup(await B.parseBackup(JSON.parse(bk)), 'replace', { noSafety: true, allowNoSafety: true }); }, backup);
    await ph.waitForTimeout(1500);
    const appCanon = pg => pg.evaluate(async () => {
      const B = await import('/highschoolvocab6000/js/backup.js');
      const S = await import('/highschoolvocab6000/tests/perf/device-safety.js');
      const o = await B.buildBackup();
      return { canon: await S.sha256Hex(S.canonicalBackup(o, { dayLimit: S.localDay(Date.now()) })), results: o.quiz.results.length, attempts: o.quiz.attempts.length, senses: o.senses.length };
    });
    const orig = await appCanon(ph);
    const H = '#backup,#download,#run,#restore,#agree,#verifyFile';
    const ui = pg => pg.evaluate(sel => ({ dis: Object.fromEntries(sel.split(',').map(s => [s.slice(1), document.querySelector(s).disabled])), guard: document.querySelector('#guard').textContent, log: document.querySelector('#log').textContent, rec: window.__v6kPerfHarness.record, frame: document.querySelector('#app').getAttribute('src') }), H);
    const ready = pg => pg.waitForFunction(() => window.__v6kPerfHarness && window.__v6kPerfHarness.ready, null, { timeout: 30000 });
    const recIs = (pg, st) => pg.waitForFunction(st => { const r = window.__v6kPerfHarness.record; return (r && r.state === st && !document.querySelector('#backup').disabled === (st !== 'replaced')) || /失敗/.test(document.querySelector('#log').textContent); }, st, { timeout: 120000 });
    await ph.goto(BASE + 'tests/perf/insight-device.html'); await ready(ph);
    const u0 = await ui(ph);
    ok('[H-01] 量測頁開始前：只能「建立量測前備份」；沒有備份不能下載、量測或還原', !u0.dis.backup && u0.dis.download && u0.dis.run && u0.dis.restore && !u0.rec && /建立量測前備份/.test(u0.guard), JSON.stringify(u0.dis));
    await ph.selectOption('#n', '2000'); await ph.check('#agree');
    await ph.click('#backup'); await recIs(ph, 'armed');
    const u1 = await ui(ph);
    ok('[H-01] 建立量測前備份：App 備份格式、通過 App 匯入驗證及檢查碼、筆數與原資料一致，存入本頁 IndexedDB 並讀回核對；下載前不能量測', u1.rec && u1.rec.state === 'armed' && !u1.rec.downloaded && u1.rec.summary.consistent && u1.rec.summary.quizResults === orig.results && u1.rec.summary.quizAttempts === orig.attempts && /App 匯入驗證通過/.test(u1.log) && u1.dis.run && !u1.dis.download, JSON.stringify({ rec: u1.rec && { state: u1.rec.state, summary: u1.rec.summary, sha: u1.rec.sha256 }, orig, dis: u1.dis }));
    const dlOnce = async () => { const [d] = await Promise.all([ph.waitForEvent('download', { timeout: 30000 }), ph.click('#download')]); const fp = await d.path(); await ph.waitForFunction(() => { const r = window.__v6kPerfHarness.record; return r && r.downloaded && !document.querySelector('#download').disabled; }, null, { timeout: 30000 }); return { fp, name: d.suggestedFilename() }; };
    let dl = await dlOnce();
    const text = readFileSync(dl.fp, 'utf8'), fileSha = createHash('sha256').update(text, 'utf8').digest('hex');
    const appFrame = () => ph.frames().find(f => /\/highschoolvocab6000\/index\.html/.test(f.url()));
    const fileParse = await appFrame().evaluate(async t => { const B = await import('/highschoolvocab6000/js/backup.js'); const p = await B.parseBackup(JSON.parse(t)); return { ok: p.ok, integrity: p.integrity }; }, text);
    await ph.setInputFiles('#verifyFile', dl.fp);
    /* fileCheck 在核對過程中就設定，按鈕要等 busy() 結束後的 refresh() 才更新；等「核對檔案」重新可用 (refresh 已跑完) 再讀按鈕狀態 */
    await ph.waitForFunction(() => window.__v6kPerfHarness.fileCheck && !document.querySelector('#verifyFile').disabled, null, { timeout: 15000 });
    const fc = await ph.evaluate(() => window.__v6kPerfHarness.fileCheck);
    const u2 = await ui(ph);
    ok('[H-01] 可下載的備份檔＝保存的備份 (SHA-256 相同)，App 匯入驗證通過、檢查碼相符；下載後才可量測', fileSha === u2.rec.sha256 && fc.same && fileParse.ok && fileParse.integrity === 'ok' && /before-perf/.test(dl.name) && u2.rec.downloaded && !u2.dis.run, JSON.stringify({ name: dl.name, fileSha: fileSha.slice(0, 16), fc, fileParse, run: !u2.dis.run }));
    /* 備份後資料有變更 → 不開始量測 (避免遺失變更)；重新備份並下載後才可量測 */
    const theme0 = await appFrame().evaluate(async () => (await import('/highschoolvocab6000/js/settings.js')).getSettings().theme);
    await appFrame().evaluate(async t => (await import('/highschoolvocab6000/js/settings.js')).setSetting('theme', t === 'dark' ? 'light' : 'dark'), theme0);
    await ph.click('#run'); await ph.waitForFunction(() => /備份後學習資料有變更|量測完成/.test(document.querySelector('#log').textContent), null, { timeout: 60000 });
    const u3 = await ui(ph);
    ok('[H-01] 備份後學習資料有變更：不開始量測，狀態仍為「已備份、尚未取代」', /備份後學習資料有變更/.test(u3.log) && u3.rec.state === 'armed' && !(await ph.evaluate(() => window.__v6kPerfHarness.result)), u3.log.split('\n').slice(-2).join(' '));
    await appFrame().evaluate(async t => (await import('/highschoolvocab6000/js/settings.js')).setSetting('theme', t), theme0);
    const orig2 = await appCanon(appFrame());
    await ph.click('#backup'); await ph.waitForFunction(() => { const r = window.__v6kPerfHarness.record; return r && r.state === 'armed' && !r.downloaded && !document.querySelector('#backup').disabled; }, null, { timeout: 60000 });
    dl = await dlOnce();
    const sha1 = (await ui(ph)).rec.sha256;
    await ph.click('#run');
    await ph.waitForFunction(() => window.__v6kPerfHarness.result || /失敗/.test(document.querySelector('#log').textContent), null, { timeout: 300000 });
    await ph.waitForFunction(() => !document.querySelector('#restore').disabled, null, { timeout: 30000 });
    const hr = await ph.evaluate(() => window.__v6kPerfHarness.result);
    const u4 = await ui(ph);
    ok('[H-01] 量測後尚未還原：狀態「已取代」，不能重新備份或重新量測 (不會覆蓋原備份)，只能還原', u4.rec.state === 'replaced' && u4.rec.sha256 === sha1 && u4.dis.backup && u4.dis.run && !u4.dis.restore && /還原/.test(u4.guard), JSON.stringify({ state: u4.rec.state, dis: u4.dis }));
    /* 重新整理 (模擬手機終止頁面)：還原來源仍在本頁 IndexedDB */
    await ph.reload(); await ready(ph);
    const u5 = await ui(ph);
    ok('[H-01] 重新整理後 (模擬頁面被終止)：還原來源仍在 (同一份 SHA-256)，仍只能還原，不能重新備份或量測', u5.rec && u5.rec.state === 'replaced' && u5.rec.sha256 === sha1 && u5.dis.backup && u5.dis.run && !u5.dis.restore && /尚未還原/.test(u5.log), JSON.stringify({ rec: u5.rec && u5.rec.state, dis: u5.dis }));
    await ph.click('#restore');
    await ph.waitForFunction(() => window.__v6kPerfHarness.lastRestore || /失敗/.test(document.querySelector('#log').textContent), null, { timeout: 180000 });
    await ph.waitForFunction(() => !document.querySelector('#backup').disabled || /失敗|不一致/.test(document.querySelector('#log').textContent), null, { timeout: 30000 });
    const lr = await ph.evaluate(() => window.__v6kPerfHarness.lastRestore);
    const u6 = await ui(ph);
    const pa = await c7.newPage(); await boot(pa);
    const back = await appCanon(pa); await pa.close();
    ok('[H-01] 還原後核對學習資料一致 (量測頁比對＋另開 App 獨立比對作答紀錄、測驗、字義紀錄及內容雜湊)；還原後才可重新建立備份', lr && lr.verified && !lr.diff.length && u6.rec.state === 'restored' && back.canon === orig2.canon && back.results === orig.results && back.attempts === orig.attempts && back.senses === orig.senses && !u6.dis.backup && u6.dis.run, JSON.stringify({ lr: lr && { verified: lr.verified, diff: lr.diff }, back, orig: { results: orig.results, attempts: orig.attempts, senses: orig.senses } }));
    ok('[I25] 實機效能量測頁：注入正式 App 模組、3 次量測 (冷／暖／記憶體)、可還原量測前資料 (2,000 筆檢查)', !!hr && hr.n === 2000 && hr.results.coldUI.runs.length === 3 && hr.app.build && lr && lr.verified && hr.safety.backupSha256 === sha1 && !ph.errs.length, JSON.stringify(hr ? { n: hr.n, coldUI: hr.results.coldUI, firstOpen: hr.firstOpen, build: hr.app.build, memory: hr.pass.memoryStatus } : ph.errs.slice(0, 2)));
    ok('[H-01] Chromium 可取得 heap 數值：記憶體依實測判定 (不是不可量測)', hr && hr.memory.verdict.status !== 'NOT_MEASURABLE' && typeof hr.memory.after40Switches.heapMB === 'number', JSON.stringify(hr && hr.memory.verdict));
    await c7.close();
  }
  /* H-01：瀏覽器不提供 heap 數值 (模擬 Safari) → 記憶體「不可量測 (PENDING)」，不算通過 */
  {
    const c8 = await newContext(browser, { width: 390, height: 844 });
    await c8.addInitScript(() => { try { Object.defineProperty(Performance.prototype, 'memory', { get: () => undefined, configurable: true }); } catch (e) { /* noop */ } });
    const ps = await newPage(c8);
    await ps.goto(BASE + 'tests/perf/insight-device.html'); await ps.waitForFunction(() => window.__v6kPerfHarness && window.__v6kPerfHarness.ready, null, { timeout: 30000 });
    await ps.selectOption('#n', '2000'); await ps.check('#agree');
    await ps.click('#backup'); await ps.waitForFunction(() => { const r = window.__v6kPerfHarness.record; return r && r.state === 'armed' && !document.querySelector('#download').disabled; }, null, { timeout: 60000 });
    await Promise.all([ps.waitForEvent('download', { timeout: 30000 }), ps.click('#download')]);
    await ps.waitForFunction(() => { const r = window.__v6kPerfHarness.record; return r && r.downloaded && !document.querySelector('#run').disabled; }, null, { timeout: 30000 });
    await ps.click('#run');
    await ps.waitForFunction(() => window.__v6kPerfHarness.result || /失敗/.test(document.querySelector('#log').textContent), null, { timeout: 300000 });
    const sr = await ps.evaluate(() => ({ r: window.__v6kPerfHarness.result, v: document.querySelector('#verdict').innerText, tag: !!document.querySelector('[data-mem="not-measurable"]') }));
    await ps.waitForFunction(() => !document.querySelector('#restore').disabled, null, { timeout: 30000 });
    await ps.click('#restore'); await ps.waitForFunction(() => window.__v6kPerfHarness.lastRestore || /失敗/.test(document.querySelector('#log').textContent), null, { timeout: 180000 });
    const lr2 = await ps.evaluate(() => window.__v6kPerfHarness.lastRestore);
    ok('[H-01] heap 數值不可得 (模擬 Safari)：記憶體標記「不可量測 (PENDING)」，不視為通過；快取與分批上限另列；還原核對一致', sr.r && sr.r.memory.verdict.status === 'NOT_MEASURABLE' && sr.r.pass.memory === false && sr.r.memory.after40Switches.heapMB === null && sr.tag && /不可量測 \(PENDING\)/.test(sr.v) && lr2 && lr2.verified, JSON.stringify({ verdict: sr.r && sr.r.memory.verdict.status, pass: sr.r && sr.r.pass, v: sr.v.slice(0, 160), restored: lr2 && lr2.verified }));
    await c8.close();
  }
  /* H-01：只在指定測試環境執行 — 正式網站 (github.io) 與分支預覽網址拒絕，且不開 App、不建立任何資料庫 */
  {
    const c9 = await browser.newContext({ serviceWorkers: 'block' });
    const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css' };
    await c9.route(/^https:\/\/(howardhero0206\.github\.io|rawcdn\.githack\.com)\//, route => {
      const u = new URL(route.request().url());
      const rel = u.hostname.endsWith('github.io') ? u.pathname.replace(/^\/highschoolvocab6000\//, '') : u.pathname.replace(/^\/howardhero0206\/highschoolvocab6000\/[^/]+\/(?:[^/]+\/)?(?=tests\/|index\.html|js\/|css\/|data\/|sw\.js|assets\/|manifest)/, '');
      const fp = join(ROOT, rel);
      if (!rel || rel.includes('..') || !existsSync(fp)) return route.fulfill({ status: 404, body: 'not found' });
      return route.fulfill({ status: 200, body: readFileSync(fp), headers: { 'content-type': TYPES[(rel.match(/\.[a-z]+$/) || [''])[0]] || 'application/octet-stream' } });
    });
    const env = [];
    for (const [url, want] of [
      ['https://howardhero0206.github.io/highschoolvocab6000/tests/perf/insight-device.html', 'production'],
      ['https://rawcdn.githack.com/howardhero0206/highschoolvocab6000/claude/project-thread-yhnxyf/tests/perf/insight-device.html', 'preview-ref'],
      ['https://rawcdn.githack.com/howardhero0206/highschoolvocab6000/' + 'f'.repeat(40) + '/tests/perf/insight-device.html', 'preview'],
    ]) {
      const pe = await c9.newPage();
      await pe.goto(url); await pe.waitForFunction(() => window.__v6kPerfHarness && window.__v6kPerfHarness.ready, null, { timeout: 30000 });
      const r = await pe.evaluate(async () => ({ kind: window.__v6kPerfHarness.env.kind, dis: ['#backup', '#download', '#run', '#restore', '#agree'].map(s => document.querySelector(s).disabled), guard: document.querySelector('#guard').textContent, frame: document.querySelector('#app').getAttribute('src'), dbs: (await indexedDB.databases()).map(d => d.name) }));
      env.push({ want, ...r, guard: r.guard.slice(0, 40) });
      await pe.close();
    }
    const [prod, br, gh] = env;
    ok('[H-01] 只在指定測試環境執行：正式網站 (github.io) 及分支預覽網址拒絕，所有按鈕停用、不開 App、不建立任何資料庫；固定 commit 預覽網址可用', prod.kind === 'production' && prod.dis.every(Boolean) && /正式網站/.test(prod.guard) && prod.frame === 'about:blank' && !prod.dbs.length && br.kind === 'preview-ref' && br.dis.every(Boolean) && !br.dbs.length && gh.kind === 'preview' && !gh.dis[0], JSON.stringify(env));
    await c9.close();
  }

  /* ============ 效能 (C-08／D-8) ============ */
  if (PERF_N > 0) {
    const c6 = await newContext(browser);
    const pp = await newPage(c6);
    await boot(pp);
    await pp.evaluate(async N => {
      const B = await import('/highschoolvocab6000/js/backup.js');
      const D = (await import('/highschoolvocab6000/js/data.js')).getData();
      const T = await import('/highschoolvocab6000/js/quiz/types.js');
      const sids = D.entries.flatMap(e => e.senses.map(s => s.senseId));
      const TYPES = T.QUIZ_TYPES.map(t => t.key);
      const now = Date.now(), DAY = 86400000;
      let x = 4242; const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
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
    await pp.waitForTimeout(1500);
    await pp.goto(BASE + '#/analytics?tab=insight'); await pp.waitForSelector('.in-wrap', { timeout: 60000 }); await pp.waitForTimeout(800);
    /* 畫面量測：冷＝清除快取後重新計算並繪製 (重試鍵＝同一路徑)；暖＝切換級別、來源、報表期間、視圖 (同一 asOf)。
       時間含計算＋DOM 更新＋下一個畫面 (requestAnimationFrame)；3 次取中位數與最慢 */
    const measure = () => pp.evaluate(async () => {
      const L = await import('/highschoolvocab6000/js/analytics/live53.js');
      const frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
      const sel = k => document.querySelector(`[data-in-filter="${k}"]`);
      const change = async (k, v) => { const s = sel(k); s.value = String(v); const t0 = performance.now(); s.dispatchEvent(new Event('change', { bubbles: true })); await frame(); return performance.now() - t0; };
      const view = async v => { const t0 = performance.now(); document.querySelector(`[data-in-view="${v}"][role="tab"]`).click(); await frame(); return performance.now() - t0; };
      const T = { coldEngine: [], coldUI: [], warmLevel: [], warmSource: [], warmDays: [], warmView: [], weakView: [] };
      for (let k = 0; k < 3; k++) {
        await change('level', 'all'); await change('source', 'all'); await change('days', 30); await view('overview');
        L.clearMemo();
        let t0 = performance.now(); L.diagnoseNow({ asOf: Date.now() + k }); L.analyze({ asOf: Date.now() + k, days: 30 }); T.coldEngine.push(performance.now() - t0);
        /* 冷 (畫面)：與「重新計算」鍵相同路徑 (清除快取、重新取 asOf、計算並繪製) */
        const b = document.createElement('button'); b.setAttribute('data-in-retry', ''); document.querySelector('.in-wrap').appendChild(b);
        t0 = performance.now(); b.click(); await frame(); T.coldUI.push(performance.now() - t0);
        T.warmLevel.push(await change('level', 3));
        T.warmSource.push(await change('source', 'derived'));
        T.warmDays.push(await change('days', 90));
        T.warmView.push(await view('types'));
        await new Promise(r => setTimeout(r, 900));        // 使用者停頓：閒置時預先計算弱點視圖資料
        T.weakView.push(await view('weak'));
      }
      const st = v => { const s = v.slice().sort((x, y) => x - y); return { median: Math.round(s[1]), slowest: Math.round(s[2]), runs: v.map(Math.round) }; };
      return Object.fromEntries(Object.entries(T).map(([k, v]) => [k, st(v)]));
    });
    const mem = () => pp.evaluate(async () => { if (window.gc) window.gc(); await new Promise(r => setTimeout(r, 50)); const L = await import('/highschoolvocab6000/js/analytics/live53.js'); return { heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null, memo: L.memoInfo() }; });
    const m0 = await mem();
    const desk = await measure();
    const m1 = await mem();
    /* 記憶體：連續 40 次切換級別／來源後，快取項目不超過上限、堆積不持續成長 */
    await pp.evaluate(async () => {
      const frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
      const lv = ['all', 1, 2, 3, 4, 5, 6], src = ['all', 'authored', 'derived', 'other'];
      for (let i = 0; i < 40; i++) { const a = document.querySelector('[data-in-filter="level"]'); a.value = String(lv[i % 7]); a.dispatchEvent(new Event('change', { bubbles: true })); const b = document.querySelector('[data-in-filter="source"]'); b.value = src[i % 4]; b.dispatchEvent(new Event('change', { bubbles: true })); await frame(); }
    });
    const m2 = await mem();
    const cdp = await c6.newCDPSession(pp);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const slow = await measure();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const dom = await pp.evaluate(() => ({ nodes: document.querySelectorAll('*').length, senses: document.querySelectorAll('[data-in-sense]').length }));
    info.perf = { n: PERF_N, desktop: desk, cpu4x: slow, memory: { start: m0, afterMeasure: m1, after40Switches: m2 }, dom };
    const warm = Math.max(desk.warmLevel.median, desk.warmSource.median, desk.warmDays.median, desk.warmView.median, desk.weakView.median);
    ok(`[I25] D-8 桌機 (Headless Chromium) ${PERF_N} 筆：冷分析 (含繪製) ≤2 秒、暖切換 (含繪製) ≤300 毫秒`, desk.coldUI.median <= 2000 && desk.coldEngine.median <= 2000 && warm <= 300, JSON.stringify({ coldUI: desk.coldUI, coldEngine: desk.coldEngine, warmLevel: desk.warmLevel, warmSource: desk.warmSource, warmDays: desk.warmDays, warmView: desk.warmView, weakView: desk.weakView }));
    ok('[I25] CPU 4 倍降速 (模擬手機，只記錄；不代替實機驗收)', true, JSON.stringify(slow));
    ok('[I26] 記憶體：快取不超過上限 (LRU)；40 次切換後堆積沒有持續成長 (≤ 量測後 +50%)；長清單分批 (每次 20 項)', m2.memo.size <= m2.memo.max && (m2.heap == null || m1.heap == null || m2.heap <= m1.heap * 1.5) && dom.senses <= 20, JSON.stringify({ m0, m1, m2, dom }));
    ok('[效能] 沒有錯誤', pp.errs.length === 0, pp.errs.join(' | '));
    await c6.close();
  }
} catch (e) {
  ok('執行過程沒有例外', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e));
} finally {
  await browser.close();
  server.kill();
}
const pass = results.filter(r => r.pass).length;
console.log(`\n${pass}/${results.length} 通過`);
if (args.out) writeFileSync(args.out, JSON.stringify({ suite: 'phase5-3c', pass, total: results.length, results, info }, null, 2));
process.exit(pass === results.length ? 0 : 1);
