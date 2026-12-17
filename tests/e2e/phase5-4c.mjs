#!/usr/bin/env node
/* ==========================================================================
   Phase 5.4C 學生端整合 端對端測試 (正式 data/，瀏覽器內實際預覽、重驗、組卷、作答、交卷)
   用法：node tests/e2e/phase5-4c.mjs [--out e2e-phase5-4c.json] [--axe <axe.min.js>] [--shots <截圖資料夾>] [--only smart|h2|device]
                                      [--device 2000 (智慧選題實機量測頁的作答紀錄筆數；0＝不跑)] [--cpu 4 (量測頁 CPU 降速，只作工程參考)]
   驗證 (編號對應 CUI_CHECKLIST.md、Decision Register v1.1 H2-P／H2-N、工程交接包 C-1～C-8)：
     1. 一般選題是預設；未選智慧選題時不載入策略模組 (CUI-01)；選擇不寫入 lastConfig，重新整理、開始測驗、換到考試都回一般 (CUI-07／10)
     2. 智慧選題：計算中 → 預覽 (只有總數，沒有題號、字詞) → 確認 → 以正式組卷開始；冷啟動說明；短卷需明確接受；取消不建立測驗
     3. 開始前即時重驗：學習紀錄改變 → 不開始並請重新確認；連續 3 次停止 (UI54-05)
     4. 舊的未完成測驗：取消、失效都保留；重驗通過後才清除 (CUI-51)
     5. 智慧混合題型、弱點測驗不含中翻英／拼字 (H2-N2／N3)
     6. 結果頁「本次選題安排」只在本頁記憶體 (重新整理、舊測驗不顯示) (UI54-03)
     7. H-2 一次性確認：沒有確認、偽造、重播、改題型、改題數、重新整理、超過 60 秒 → 不開始 (H2-N6／N11)；確認後才以自選題型開始 (H2-P1)
     8. 320px、200% 縮放、深色、鍵盤焦點、axe-core (critical／serious 0)；沒有頁面錯誤、沒有外部請求；IndexedDB／localStorage 不新增欄位
   - 只讀正式資料，不寫入 repo；學習紀錄只存在測試瀏覽器內。效能數字是 Headless Chromium 模擬，不代替 R-1／I40 實機驗收。
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8774);
const ORIGIN = `http://localhost:${PORT}`;
const BASE = `${ORIGIN}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const SHOTS = args.shots || null;
const ONLY = args.only || null;
const DEVICE_N = Number(args.device ?? 2000);
const CPU = Number(args.cpu || 1);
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
const STRAT_MODULES = /\/js\/quiz\/(strategy54|adaptive54|adapter54)\.js|\/js\/analytics\/(live53|adapter53|diagnose53)\.js/;

async function newContext(browser, { width = 1280, height = 900, theme = 'light', scale = SHOTS ? 2 : 1 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme: theme, serviceWorkers: 'block' });
  await ctx.addInitScript(th => {
    try {
      if (!localStorage.getItem('vocab6000Lab.guide.v1')) localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true }));
      if (th === 'dark') { const k = 'vocab6000Lab.settings.v1'; const s = JSON.parse(localStorage.getItem(k) || '{}'); s.theme = 'dark'; localStorage.setItem(k, JSON.stringify(s)); }
    } catch (e) { /* noop */ }
  }, theme);
  return ctx;
}
async function newPage(ctx) {
  const p = await ctx.newPage();
  p.errs = []; p.ext = []; p.mods = []; p.loads = 0;
  p.on('load', () => { p.loads++; });
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  p.on('request', r => { const u = r.url(); if (/^https?:/.test(u) && !u.startsWith(ORIGIN)) p.ext.push(u); if (STRAT_MODULES.test(u)) p.mods.push(u.replace(ORIGIN, '')); });
  return p;
}
const boot = async (p, hash = '') => { await p.goto(BASE + '#/' + hash); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await p.waitForTimeout(400); };
const settle = (p, ms = 300) => p.waitForTimeout(ms);
const shot = async (p, name, full = false) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, name), fullPage: full }); };
const overflow = p => p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bw: document.body.scrollWidth }));
const noOverflow = o => o.sw <= o.iw + 1 && o.bw <= o.iw + 1;
const ev = (p, fn, arg) => p.evaluate(fn, arg);
const peekDraft = p => ev(p, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); return d ? { id: d.attemptId, mode: d.config.mode, style: d.style, cfgKeys: Object.keys(d.config), types: [...new Set(d.questions.map(q => q.type))], ids: d.questions.map(q => q.questionId), sids: d.questions.flatMap(q => (q.type === 'matching' ? q.pairs.map(x => x.senseId) : [q.senseId])), n: d.questions.length, label: d.label, seed: d.seed } : null; }, M);
/* 作答畫面仍開著時，離開會再存一次草稿：先離開測驗頁再清除 */
const clearDraft = async p => { if (/#\/quiz/.test(await ev(p, () => location.hash))) { await p.goto(BASE + '#/'); await p.waitForTimeout(400); } await ev(p, async M => { await (await import(M + 'quiz/qstore.js')).clearDraft(); }, M); };
const modalText = p => ev(p, () => [...document.querySelectorAll('.modal')].map(m => m.innerText).join('\n'));
async function axeRun(p, include) {
  if (!AXE) return null;
  if (!(await ev(p, () => !!window.axe))) await p.addScriptTag({ content: AXE });
  return ev(p, async sel => {
    const r = await window.axe.run({ include: [sel] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.filter(v => v.impact === 'critical' || v.impact === 'serious').map(v => `${v.id}×${v.nodes.length} ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`);
  }, include);
}
const axeOk = (name, v) => ok(name, AXE && v && v.length === 0, AXE ? (v || []).join(' ;; ').slice(0, 400) : 'axe-core 未安裝 (請以 --axe 指定或 npm install axe-core)');

/* 本機紀錄雜湊 (IndexedDB 全部 store＋localStorage；字庫檢視狀態除外)：預覽、取消不得改變 */
const dump = p => ev(p, async M => {
  const S = await import(M + 'store.js');
  const db = S.getDB();
  const out = { stores: {}, ls: {} };
  if (db) {
    const names = [...db.objectStoreNames];
    const t = db.transaction(names, 'readonly');
    const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    for (const n of names) { const os = t.objectStore(n); out.stores[n] = { keys: await rq(os.getAllKeys()), vals: await rq(os.getAll()) }; }
  }
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (!/viewState|\.view\./.test(k)) out.ls[k] = localStorage.getItem(k); }
  const json = JSON.stringify(out);
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return { sha: [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16), strat: /"(strategy|smart|adaptive)"\s*:/.test(json), lsKeys: Object.keys(out.ls) };
}, M);

/* 測驗設定：寫入 lastConfig (既有設定機制) 後開啟測驗頁 */
async function openSetup(p, cfg) {
  await ev(p, async ({ M, c }) => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', c), { M, c: { style: 'practice', timing: 'none', typesAuto: false, ...cfg } });
  await p.goto(BASE + '#/'); await settle(p, 200);
  await p.goto(BASE + '#/quiz');
  await p.waitForSelector('[data-qa="start"]', { timeout: 20000 });
  await settle(p);
}
const setupState = p => ev(p, () => {
  const st = document.querySelector('[data-qa="start"]');
  const r = [...document.querySelectorAll('input[data-strategy]')].map(x => [x.value, x.checked]);
  return { radios: r, na: !!document.querySelector('[data-qz-strategy-na]'), start: st ? st.innerText.trim() : null, smartBtn: st ? st.dataset.smart === '1' : false, disabled: st ? st.disabled : null };
});
async function chooseSmart(p) { await p.check('input[data-strategy][value="adaptive"]'); await settle(p, 250); }
async function previewSmart(p) {
  /* 計算中畫面可能很短 (快的機器)：按下前先掛 MutationObserver，記錄第一次出現的計算中狀態 (不依賴讀取時機) */
  await ev(p, () => {
    window.__smSeen = null; if (window.__smMo) window.__smMo.disconnect();
    const look = () => { const s = document.querySelector('.qz-smart'); if (s && s.dataset.smPhase === 'loading' && !window.__smSeen) window.__smSeen = { phase: 'loading', text: s.innerText }; };
    window.__smMo = new MutationObserver(look); window.__smMo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-sm-phase'] });
  });
  await p.click('[data-qa="start"]');
  await p.waitForSelector('.qz-smart', { timeout: 10000 });
  await p.waitForFunction(() => { const s = document.querySelector('.qz-smart'); return s && ['preview', 'stopped'].includes(s.dataset.smPhase); }, null, { timeout: 60000 });
  const loading = await ev(p, () => { if (window.__smMo) window.__smMo.disconnect(); window.__smMo = null; return window.__smSeen; });
  return { loading, ...(await smartState(p)) };
}
const smartState = p => ev(p, () => {
  const s = document.querySelector('.qz-smart');
  if (!s) return null;
  const g = k => { const el = s.querySelector(`[data-sm-k="${k}"]`); return el ? Number(el.textContent.replace(/[^0-9]/g, '')) : null; };
  const grp = Object.fromEntries([...s.querySelectorAll('[data-sm-g]')].map(x => [x.dataset.smG, Number(x.textContent.replace(/[^0-9]/g, ''))]));
  const c = s.querySelector('[data-sm="confirm"]');
  return { phase: s.dataset.smPhase, kind: s.dataset.smKind, text: s.innerText, candidates: g('candidates'), senses: g('senses'), k: g('k'), groups: grp,
    confirm: c ? { text: c.innerText.trim(), disabled: c.disabled } : null, cold: !!s.querySelector('[data-sm-cold]'), short: !!s.querySelector('[data-sm-short]'), changed: !!s.querySelector('[data-sm-changed]'),
    focus: document.activeElement && document.activeElement.id };
});
async function confirmSmart(p) {
  await p.click('[data-sm="confirm"]');
  await p.waitForFunction(() => !!document.querySelector('.qz-card') || !!document.querySelector('.modal') || (document.querySelector('.qz-smart') && document.querySelector('.qz-smart').dataset.smPhase !== 'confirming'), null, { timeout: 60000 });
  await settle(p, 250);
}

/* 頁面內：以正式組卷／計分／交卷寫入紀錄 (與網站交卷相同的資料形狀) */
const seedRecords = (p, doSeed = true) => ev(p, async ({ M, doSeed }) => {
  const D = (await import(M + 'data.js')).getData();
  const bank = await import(M + 'quiz/bank.js');
  const B = await import(M + 'quiz/builder.js');
  const S = await import(M + 'quiz/scoring.js');
  const Q = await import(M + 'quiz/qstore.js');
  const T = await import(M + 'quiz/types.js');
  await bank.loadBase(); await bank.loadTypes(['cloze-choice', 'word-choice', 'spelling'], [1]);
  const L1 = D.entries.flatMap(e => e.senses.map(s => ({ s, e }))).filter(x => x.s.ceecLevel === 1);
  const weak = L1.filter(x => ['cloze-choice', 'word-choice', 'spelling'].every(t => bank.hasAuto(x.s.senseId, t))).slice(0, 12);
  const wrongOf = q => ((T.TYPE_BY_KEY[q.type] || {}).input === 'typed' ? 'zzqxv' : (q.correctIndex + 1) % q.options.length);
  window.__p54submit = async (questions, at, how = 'w') => {
    const answers = questions.map(q => ({ value: how === 'w' ? wrongOf(q) : ((T.TYPE_BY_KEY[q.type] || {}).input === 'typed' ? q.correctAnswer : q.correctIndex), elapsedMs: 2000 }));
    const { graded, score } = S.scoreAttempt(questions, answers, { caseSensitive: false, allowVariants: true });
    const attempt = { attemptId: Q.newId('QA'), v: 1, status: 'submitted', submitReason: 'manual', createdAt: at - 60000, startedAt: at - 60000, submittedAt: at, style: 'practice', config: { mode: 'custom', types: [] }, label: 'E2E 5.4C', timing: { kind: 'none' }, opts: {},
      questions, answers: answers.map(a => ({ value: a.value ?? null, elapsedMs: a.elapsedMs, flagged: false, timedOut: false, plays: 0, hintUsed: false })), graded: graded.map(g => ({ points: g.points, correct: g.correct, outcome: g.outcome })), score, levelBefore: {}, levelAfter: {}, favAdded: [], generator: 'e2e', seed: 'x', retakeOf: null };
    const r = await Q.submitAttempt(attempt, S.resultsOf(attempt, graded));
    return { ok: r.ok, id: attempt.attemptId };
  };
  /* 即時重驗用：之後每次呼叫新增一筆交卷紀錄 (學習紀錄改變) */
  window.__p54bump = async k => {
    const one = L1.slice(200 + k * 3, 203 + k * 3).filter(x => bank.hasAuto(x.s.senseId, 'cloze-choice'));
    const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: ['cloze-choice'], typesAuto: false, size: 'custom', customSize: one.length });
    const qs = B.buildQuiz({ data: D, cfg, scope: one, avail: B.availability(one, { speech: true }), seed: 'e2e-bump-' + k }).questions;
    return window.__p54submit(qs, Date.now() - 1000, 'w');
  };
  if (!doSeed) return null;
  const DAY = 86400000, now = Date.now(), made = [];
  for (const [i, t] of ['cloze-choice', 'word-choice', 'spelling'].entries()) {
    const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: [t], typesAuto: false, size: 'custom', customSize: weak.length });
    const qs = B.buildQuiz({ data: D, cfg, scope: weak, avail: B.availability(weak, { speech: true }), seed: 'e2e-p54c-' + t }).questions;
    made.push(await window.__p54submit(qs, now - (3 - i) * DAY, 'w'));
  }
  return { made: made.map(m => m.ok), ids: made.map(m => m.id), weak: weak.map(x => x.s.senseId), results: Q.counts().results };
}, { M, doSeed });

/* H-2：學生在確認視窗按下確認 (正式 confirmCustom，未 await 的 Promise 放在 window)，取得 { types, count, intent } */
async function confirmTypes(p, { senseIds, types, size, pick = null }) {
  await ev(p, async ({ M, senseIds, types, size }) => { const PE = await import(M + 'views/practice-entry.js'); window.__h2 = PE.confirmCustom({ senseIds, types, size, scopeLabel: 'E2E 5.4C' }); }, { M, senseIds, types, size });
  await p.waitForSelector('.modal [data-pe]', { timeout: 20000 });
  const view = await ev(p, () => ({ text: document.querySelector('.modal').innerText, boxes: [...document.querySelectorAll('.modal [data-pe-type]')].map(x => [x.dataset.peType, x.checked]), rule: !!document.querySelector('.modal [data-pe-rule]') }));
  if (pick) for (const [t, on] of view.boxes) if (pick.includes(t) !== on) await p.click(`.modal [data-pe-type="${t}"]`);
  await p.click('.modal-actions .btn.primary');
  const res = await ev(p, async () => { const r = await window.__h2; return r ? { types: r.types, count: r.count, intent: r.intent } : null; });
  return { view, res };
}
const queue = (p, req) => ev(p, async ({ M, req }) => (await import(M + 'views/quiz.js')).queueQuiz(req), { M, req });
async function afterQueue(p) {
  await p.waitForFunction(() => /沒有開始測驗/.test((document.querySelector('.modal') || {}).innerText || '') || !!document.querySelector('.qz-card'), null, { timeout: 30000 }).catch(() => {});
  await settle(p, 200);
  const m = await modalText(p);
  return { refused: /尚未確認自選題型，沒有開始測驗。請重新選擇並確認。/.test(m), modal: m.slice(0, 120), draft: await peekDraft(p) };
}
async function closeModals(p) { for (let i = 0; i < 3 && (await p.locator('.modal').count()); i++) { await p.click('.modal-actions .btn:not(.primary)').catch(() => p.keyboard.press('Escape')); await settle(p, 150); } }

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch();
try {
  const ctx = await newContext(browser);
  const p = await newPage(ctx);
  await boot(p);
  const SIZE20 = { mode: 'custom', types: ['cloze-choice'], years: [1], size: 20 };

  if (!ONLY || ONLY === 'smart') {
    /* ============ 1. 一般選題預設 (CUI-01／07／10) ============ */
    const m0 = p.mods.length;
    await openSetup(p, SIZE20);
    const s0 = await setupState(p);
    ok('[CUI-01] 練習＋自選題型：選題方式預設「一般選題 (預設)」，開始鍵維持「開始練習」', JSON.stringify(s0.radios) === JSON.stringify([['legacy', true], ['adaptive', false]]) && /^開始練習/.test(s0.start) && !s0.smartBtn, JSON.stringify(s0));
    await shot(p, 'setup-general-default-desktop.png');
    await p.click('[data-qa="start"]'); await p.waitForSelector('.qz-card', { timeout: 30000 });
    const g0 = await peekDraft(p);
    ok('[CUI-01／CUI-02／D54-1] 一般選題開始：沿用原流程 (20 題、自選題型)；沒有載入策略模組與學習歷史模組', g0 && g0.n === 20 && g0.mode === 'custom' && p.mods.length === m0, JSON.stringify({ n: g0 && g0.n, mods: p.mods.slice(m0) }));
    await clearDraft(p);
    await openSetup(p, SIZE20);
    await chooseSmart(p);
    const s1 = await setupState(p);
    ok('[CUI-03] 選擇智慧選題：開始鍵改為「預覽智慧選題」(尚未計算、尚未載入策略模組)', s1.smartBtn && /預覽智慧選題/.test(s1.start) && p.mods.length === m0, JSON.stringify(s1));
    await shot(p, 'setup-smart-selected-desktop.png');
    const d1 = await dump(p);
    ok('[CUI-10／D54-4／D54-6] 選題方式沒有寫入 lastConfig 或任何本機儲存', !d1.strat, JSON.stringify(d1.lsKeys));
    await p.click('[data-cfg="style"][data-v="exam"]'); await settle(p);
    const s2 = await setupState(p);
    await p.click('[data-cfg="style"][data-v="practice"]'); await settle(p);
    const s3 = await setupState(p);
    ok('[CUI-07] 換到考試模式：不提供智慧選題 (只顯示「此模式沿用原本的選題方式」)；切回練習仍是一般選題', !s2.radios.length && s2.na && /開始考試/.test(s2.start) && s3.radios[0][1] === true && s3.radios[1][1] === false, JSON.stringify({ s2, s3 }));
    await chooseSmart(p);
    await p.reload(); await p.waitForSelector('[data-qa="start"]', { timeout: 20000 }); await settle(p);
    const s4 = await setupState(p);
    ok('[CUI-07／CUI-10／D54-6] 重新整理後回到一般選題', s4.radios[0][1] === true && !s4.smartBtn, JSON.stringify(s4.radios));
    /* CUI-09：錯題重測不提供智慧選題 (沿用原流程) */
    await openSetup(p, { mode: 'retest', types: [], years: [1], size: 20 });
    const s4r = await setupState(p);
    ok('[CUI-09] 錯題重測：不提供智慧選題 (只顯示「此模式沿用原本的選題方式」)', !s4r.radios.length && s4r.na && !s4r.smartBtn, JSON.stringify(s4r));
    /* CUI-06：沒有弱點字義 (新使用者) → 智慧弱點測驗不能預覽或開始 */
    await openSetup(p, { mode: 'weakness', types: [], years: [], size: 10 });
    await chooseSmart(p);
    const s4w = await setupState(p);
    let w0 = null;
    if (!s4w.disabled) { await p.click('[data-qa="start"]'); await p.waitForFunction(() => { const s = document.querySelector('.qz-smart'); return s && s.dataset.smPhase !== 'loading'; }, null, { timeout: 30000 }).catch(() => {}); w0 = await smartState(p); }
    ok('[CUI-06] 沒有弱點字義：智慧弱點測驗不能開始 (開始鍵停用，或顯示「目前沒有符合這次弱點測驗範圍的題目。」)，不改找全庫、沒有建立測驗', (s4w.disabled || (w0 && w0.kind === 'no-weakness-scope' && /目前沒有符合這次弱點測驗範圍的題目。/.test(w0.text) && !w0.confirm)) && !(await peekDraft(p)), JSON.stringify({ disabled: s4w.disabled, kind: w0 && w0.kind }));
    await openSetup(p, SIZE20);
    /* CUI-41：鍵盤 (方向鍵切換選題方式；焦點保留) */
    await p.focus('input[data-strategy][value="legacy"]');
    await p.keyboard.press('ArrowDown'); await settle(p, 300);
    const kb = await ev(p, () => ({ checked: (document.querySelector('input[data-strategy]:checked') || {}).value, focus: document.activeElement && document.activeElement.value, start: document.querySelector('[data-qa="start"]').innerText.trim() }));
    ok('[CUI-41] 鍵盤：方向鍵切換到智慧選題，焦點留在選項上，開始鍵改為「預覽智慧選題」', kb.checked === 'adaptive' && kb.focus === 'adaptive' && /預覽智慧選題/.test(kb.start), JSON.stringify(kb));
    await p.keyboard.press('ArrowUp'); await settle(p, 300);
    /* CUI-40：觸控目標 44px */
    const tgt = await ev(p, () => [...document.querySelectorAll('.qz-strat')].map(x => Math.round(x.getBoundingClientRect().height)));
    ok('[CUI-40] 選題方式選項觸控高度 ≥ 44px', tgt.length === 2 && tgt.every(h => h >= 44), JSON.stringify(tgt));
    /* CUI-31：按預覽後立刻取消 → 舊請求稍後回來不會蓋掉設定頁、不建立測驗 */
    await chooseSmart(p);
    await p.click('[data-qa="start"]'); await p.waitForSelector('[data-sm="cancel"]');
    await p.click('[data-sm="cancel"]');
    await settle(p, 2500);
    const ghost = await ev(p, () => ({ smart: !!document.querySelector('.qz-smart'), setup: !!document.querySelector('[data-qa="start"]') }));
    ok('[CUI-31] 計算中取消：舊回應不會重新顯示預覽 (沒有幽靈開始)、沒有建立測驗', !ghost.smart && ghost.setup && !(await peekDraft(p)), JSON.stringify(ghost));

    /* ============ 2. 冷啟動預覽、取消 (CUI-03／11／14／16／25) ============ */
    await chooseSmart(p);
    const h0 = await dump(p);
    const pv = await previewSmart(p);
    info.coldPreview = { k: pv.k, candidates: pv.candidates, senses: pv.senses, groups: pv.groups };
    ok('[CUI-03] 按「預覽智慧選題」後才顯示「正在核對可用題目與學習紀錄…」(可取消)', pv.loading && pv.loading.phase === 'loading' && /正在核對可用題目與學習紀錄/.test(pv.loading.text) && /取消/.test(pv.loading.text), JSON.stringify(pv.loading));
    ok('[CUI-01／CUI-03] 策略模組只在學生按下預覽後才載入', p.mods.some(u => /strategy54/.test(u)), p.mods.join(','));
    ok('[CUI-11] 冷啟動 (沒有紀錄)：可預覽、探索為主並說明，沒有虛構優先加強', pv.kind === 'ready' && pv.cold && pv.groups.reinforce === 0 && /目前有效學習紀錄較少，這次將以探索練習為主/.test(pv.text), JSON.stringify({ kind: pv.kind, groups: pv.groups }));
    ok('[CUI-03／CUI-16] 預覽：合法候選 N、可用字義 M、本次可出 K＝20 (正式預組卷)；CTA「確認並開始 20 題」', pv.k === 20 && pv.candidates >= pv.senses && pv.senses >= 20 && /確認並開始 20 題/.test(pv.confirm.text) && !pv.confirm.disabled, JSON.stringify({ k: pv.k, n: pv.candidates, m: pv.senses, c: pv.confirm }));
    ok('[CUI-14] 預覽分組只標示字義排序目標 (優先加強／探索練習／維持練習)，說明「並非正式題數比例」', Object.keys(pv.groups).sort().join() === 'explore,maintain,reinforce' && /字義排序目標，並非正式題數比例/.test(pv.text), JSON.stringify(pv.groups));
    ok('[CUI-16／UI54-02] 預覽不含題號、字義 ID 或答案', !/Q-[A-Z0-9-]{6,}|CEEC\d+-L\d/.test(pv.text), '');
    const setRows = await ev(p, () => Object.fromEntries([...document.querySelectorAll('.qz-sm-set > div')].map(d => [d.querySelector('dt').innerText.trim(), d.querySelector('dd').innerText.trim()])));
    ok('[UI54-02] 設定摘要：範圍只列級別及篩選條件各一次 (不重複級別，不重複題型列)', setRows['範圍'] === 'Level 1' && setRows['題型'] === '英文例句克漏字', JSON.stringify(setRows));
    ok('[UI54-02／CUI-41] 預覽標題取得焦點 (讀屏)', pv.focus === 'qz-sm-h', pv.focus);
    await shot(p, 'smart-preview-cold-desktop.png', true);
    axeOk('[CUI-41] axe：智慧選題預覽沒有 critical／serious', await axeRun(p, '.qz-smart'));
    await p.click('[data-sm="cancel"]'); await settle(p);
    const afterCancel = { draft: await peekDraft(p), dump: await dump(p), st: await setupState(p), focus: await ev(p, () => document.activeElement && document.activeElement.dataset.qa) };
    ok('[CUI-25] 取消：回到設定 (焦點回到原按鈕)、沒有建立測驗、本機紀錄雜湊不變', !afterCancel.draft && afterCancel.dump.sha === h0.sha && afterCancel.focus === 'start' && afterCancel.st.smartBtn, JSON.stringify({ sha: [h0.sha, afterCancel.dump.sha], focus: afterCancel.focus, draft: afterCancel.draft && afterCancel.draft.n, st: afterCancel.st }));

    /* ============ 3. 確認開始；開始後回一般選題 (CUI-10／32／33) ============ */
    await previewSmart(p);
    const btnH = await ev(p, () => [...document.querySelectorAll('.qz-sm-actions .btn')].map(x => Math.round(x.getBoundingClientRect().height)));
    ok('[CUI-40] 預覽按鈕觸控高度 ≥ 44px', btnH.length === 3 && btnH.every(h => h >= 44), JSON.stringify(btnH));
    await p.dblclick('[data-sm="confirm"]');
    await p.waitForSelector('.qz-card', { timeout: 60000 }); await settle(p, 300);
    const st1 = await peekDraft(p);
    ok('[CUI-32] 連點「確認並開始」：只開始一份測驗、沒有頁面錯誤', st1 && !p.errs.length, p.errs.slice(0, 2).join(' | '));
    ok('[CUI-33／CUI-10] 確認並開始：以正式組卷建立 20 題測驗 (自選題型、練習模式)；測驗設定沒有策略欄位', st1 && st1.n === 20 && st1.mode === 'custom' && st1.types.join() === 'cloze-choice' && !st1.cfgKeys.some(k => /strateg|smart|adaptive/i.test(k)), JSON.stringify(st1 && { n: st1.n, types: st1.types, keys: st1.cfgKeys }));
    info.afterSmartStart = await ev(p, () => ({ hash: location.hash, card: !!document.querySelector('.qz-card'), modal: (document.querySelector('.modal') || {}).innerText || null, text: document.querySelector('#app, main, body').innerText.slice(0, 300) }));
    await p.click('[data-qz="exit"]'); await p.waitForSelector('[data-qa="start"]', { timeout: 20000 }); await settle(p);
    const s5 = await setupState(p);
    ok('[CUI-10／D54-6] 開始智慧選題後回到設定：選題方式回到一般選題 (不記住)', s5.radios[0][1] === true && !s5.smartBtn, JSON.stringify(s5.radios));

    /* ============ 4. 舊草稿保留 (CUI-51) ============ */
    const keep = await peekDraft(p);
    await chooseSmart(p);
    await previewSmart(p);
    await p.click('[data-sm="confirm"]');
    await p.waitForSelector('.modal', { timeout: 10000 });
    const mt = await modalText(p);
    await p.click('.modal-actions .btn:not(.danger-solid)'); await settle(p);
    const keep2 = await peekDraft(p);
    const back = await smartState(p);
    ok('[I35／CUI-25] 有未完成測驗時按確認：先徵求放棄同意；按取消 → 舊測驗保留、仍在預覽', /還有一份未完成的測驗/.test(mt) && keep2 && keep2.id === keep.id && back && back.phase === 'preview', JSON.stringify({ keep: keep && keep.id, keep2: keep2 && keep2.id, phase: back && back.phase }));
    await p.click('[data-sm="cancel"]'); await settle(p);
    ok('[I35／CUI-25] 預覽後取消：舊測驗仍保留', (await peekDraft(p) || {}).id === keep.id, '');

    /* ============ 5. 有紀錄：優先加強、短卷 (CUI-12／23／24) ============ */
    await clearDraft(p);
    const sd = await seedRecords(p);
    info.seed = { made: sd.made, weak: sd.weak.length, results: sd.results };
    ok('[前置紀錄] 正式組卷／計分／交卷：12 個 L1 字義以 3 種題型各答錯一次', sd.made.every(Boolean) && sd.weak.length === 12, JSON.stringify(info.seed));
    await settle(p, 800);
    await openSetup(p, SIZE20);
    await chooseSmart(p);
    const pr = await previewSmart(p);
    ok('[CUI-12] 有足夠證據的弱字義 → 預覽有「優先加強」，不是冷啟動', pr.kind === 'ready' && pr.groups.reinforce > 0 && !pr.cold && pr.groups.reinforce + pr.groups.explore + pr.groups.maintain === 20, JSON.stringify(pr.groups));
    await shot(p, 'smart-preview-evidence-desktop.png', true);
    await p.click('[data-sm="edit"]'); await settle(p);
    await openSetup(p, { ...SIZE20, personal: ['wrong'] });
    await chooseSmart(p);
    const sh = await previewSmart(p);
    ok('[CUI-24] 範圍只有 12 個字義、設定 20 題 → 短卷：顯示實際 K 並需「接受並開始 K 題」', sh.kind === 'short' && sh.k > 0 && sh.k < 20 && new RegExp(`妳設定了 20 題，目前依已選範圍與題型，本次可組成 ${sh.k} 題。沒有自動增加其他題型或字義。`).test(sh.text) && new RegExp(`接受並開始 ${sh.k} 題`).test(sh.confirm.text), JSON.stringify({ kind: sh.kind, k: sh.k, c: sh.confirm }));
    await shot(p, 'smart-preview-short-desktop.png', true);
    await confirmSmart(p);
    const sd2 = await peekDraft(p);
    ok('[CUI-24] 接受短卷 → 以實際 K 題開始 (只在選定範圍，不補其他字義或題型)', sd2 && sd2.n === sh.k && sd2.sids.every(s => sd.weak.includes(s)) && sd2.types.join() === 'cloze-choice', JSON.stringify(sd2 && { n: sd2.n, types: sd2.types }));
    await ev(p, () => window.__p54bump(7)); await settle(p, 500);
    const sd3 = await peekDraft(p);
    ok('[CUI-37] 開始後學習紀錄更新：已開始的試卷不重排、不替換', sd3 && sd3.id === sd2.id && JSON.stringify(sd3.ids) === JSON.stringify(sd2.ids), '');

    /* ============ 6. 結果頁本次選題安排 (UI54-03) ============ */
    for (let i = 0; i < 3; i++) {
      const st = await ev(p, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); const q = d.questions[d.cur]; return { ci: q.correctIndex, typed: !!document.querySelector('#qz-input'), ca: q.correctAnswer }; }, M);
      if (st.typed) await p.fill('#qz-input', st.ca); else await p.click(`[data-opt="${st.ci}"]`);
      await p.click('[data-qz="check"]'); await p.waitForSelector('[data-qz="next"]'); await p.click('[data-qz="next"]'); await settle(p, 120);
    }
    await p.click('[data-qz="submit-early"]'); await p.waitForSelector('.modal', { timeout: 5000 }).catch(() => {});
    if (await p.locator('.modal').count()) await p.click('.modal-actions .btn.primary');
    await p.waitForSelector('.qz-result', { timeout: 20000 }); await settle(p);
    const rs = await ev(p, () => { const d = document.querySelector('[data-sm-result]'); return d ? d.innerText : null; });
    ok('[UI54-03／CUI-38] 結果頁：可展開「本次選題安排」(組卷涵蓋與實際有效作答 3 個字義分開)', rs && /本次選題安排/.test(rs), (rs || '').slice(0, 80));
    await p.click('[data-sm-result] summary'); await settle(p, 200);
    const rs2 = await ev(p, () => document.querySelector('[data-sm-result]').innerText);
    ok('[UI54-03／CUI-38] 摘要內容：組卷涵蓋字義、實際有效作答 3 個字義、只在本次瀏覽期間顯示', new RegExp(`涵蓋 ${sh.k} 個字義`).test(rs2) && /實際有效作答 3 個字義/.test(rs2) && /重新整理或查看舊測驗不會顯示/.test(rs2), rs2.replace(/\s+/g, ' ').slice(0, 200));
    ok('[UI54-03] 涵蓋級別以「Level N：M 個」列出 (級別與字義數分開，不黏在一起)', /涵蓋級別：Level \d：\d+ 個/.test(rs2) && !/Level \d \d+ 個/.test(rs2), (rs2.match(/涵蓋級別[^\n]*/) || [''])[0]);
    await shot(p, 'result-smart-summary-desktop.png');
    await p.reload(); await p.waitForSelector('.qz-result', { timeout: 20000 }); await settle(p);
    ok('[UI54-03／CUI-39] 重新整理後不顯示 (不推測、不持久化)', !(await ev(p, () => !!document.querySelector('[data-sm-result]'))), '');
    await p.goto(BASE + '#/quiz?result=' + encodeURIComponent(sd.ids[0])); await p.waitForSelector('.qz-result', { timeout: 20000 }); await settle(p);
    ok('[CUI-39] 舊測驗結果：沒有「本次選題安排」(不推測選題方式)', !(await ev(p, () => !!document.querySelector('[data-sm-result]'))), '');

    /* ============ 7. 開始前即時重驗與 3 次停止 (CUI-26／UI54-05) ============ */
    await openSetup(p, SIZE20);
    await chooseSmart(p);
    await previewSmart(p);
    const flow = [];
    await seedRecords(p, false);          // 重新整理後重新安裝頁面內工具 (不再新增紀錄)
    const pOther = await newPage(ctx);       // CUI-36：另一個分頁交卷
    await boot(pOther); await seedRecords(pOther, false);
    for (let k = 0; k < 3; k++) {
      if (k === 0) { await ev(pOther, () => window.__p54bump(20)); await settle(p, 1200); }
      else await ev(p, k => window.__p54bump(k), k);
      await settle(p, 300);
      await confirmSmart(p);
      const s = await smartState(p);
      flow.push({ phase: s && s.phase, changed: s && s.changed, draft: !!(await peekDraft(p)) });
      if (k === 0) await shot(p, 'smart-invalidated-desktop.png', true);
    }
    const stopText = (await smartState(p) || {}).text || '';
    await pOther.close();
    ok('[CUI-36] 另一個分頁交卷後按確認：偵測到學習紀錄改變，不開始', flow[0].phase === 'preview' && flow[0].changed && !flow[0].draft, JSON.stringify(flow[0]));
    ok('[CUI-26] 預覽後學習紀錄改變 → 不開始，顯示「可用題目或學習紀錄已更新，尚未開始測驗。請重新確認。」', flow[0].phase === 'preview' && flow[0].changed && !flow[0].draft && flow[1].phase === 'preview' && !flow[1].draft, JSON.stringify(flow));
    ok('[UI54-05／CUI-30] 連續 3 次改變 → 停止：「可用題目持續改變，尚未開始測驗。請返回設定後重新預覽。」', flow[2].phase === 'stopped' && !flow[2].draft && /可用題目持續改變，尚未開始測驗。請返回設定後重新預覽。/.test(stopText), JSON.stringify(flow[2]));
    await p.click('[data-sm="back"]'); await settle(p);

    /* ============ 8. 智慧混合題型、弱點測驗 (H2-N2／N3、CUI-04／05) ============ */
    await openSetup(p, { mode: 'mixed', types: [], years: [1], size: 20 });
    await chooseSmart(p);
    const mx = await previewSmart(p);
    await confirmSmart(p);
    const mxd = await peekDraft(p);
    ok('[H2-N2／CUI-04] 智慧混合題型：不含中翻英、英文拼字 (正式題型政策)', ['ready', 'short'].includes(mx.kind) && mxd && mxd.mode === 'mixed' && mxd.types.every(t => !['word-choice', 'spelling'].includes(t)), JSON.stringify(mxd && mxd.types));
    await clearDraft(p);
    await openSetup(p, { mode: 'weakness', types: [], years: [], size: 10 });
    await chooseSmart(p);
    const wk = await previewSmart(p);
    info.weakPreview = { kind: wk.kind, k: wk.k, groups: wk.groups, text: wk.kind === 'ready' || wk.kind === 'short' ? '' : wk.text.slice(0, 200) };
    if (wk.confirm) await confirmSmart(p);
    const wkd = await peekDraft(p);
    ok('[H2-N3／CUI-05] 智慧弱點測驗：只出弱點字義、不含中翻英／拼字', ['ready', 'short'].includes(wk.kind) && wkd && wkd.mode === 'weakness' && wkd.types.every(t => !['word-choice', 'spelling'].includes(t)) && wkd.sids.length > 0, JSON.stringify(wkd && { types: wkd.types, n: wkd.n }));
    await clearDraft(p);

    /* ============ 9a. 題庫載入失敗、離線缺檔、沒有語音 (CUI-19／21／22) ============ */
    {
      const c3 = await newContext(browser);
      const p3 = await newPage(c3);
      await boot(p3);
      await p3.route('**/data/quiz/L3/meaning-choice.json', r => r.abort());
      await openSetup(p3, { mode: 'custom', types: ['meaning-choice'], years: [3], size: 10 });
      await chooseSmart(p3);
      const f1 = await previewSmart(p3);
      ok('[CUI-19] 題庫載入失敗 → 「題庫尚未完成載入。請重試。」，沒有開始鍵、沒有建立測驗', f1.kind === 'types-not-loaded' && /題庫尚未完成載入。請重試。/.test(f1.text) && !f1.confirm && !(await peekDraft(p3)), JSON.stringify({ kind: f1.kind }));
      await shot(p3, 'smart-types-not-loaded-desktop.png');
      await p3.unroute('**/data/quiz/L3/meaning-choice.json');
      await p3.click('[data-sm="retry"]');
      await p3.waitForFunction(() => { const s = document.querySelector('.qz-smart'); return s && s.dataset.smPhase === 'preview'; }, null, { timeout: 60000 });
      const f2 = await smartState(p3);
      ok('[CUI-19] 恢復後「重新計算」→ 可預覽', ['ready', 'short'].includes(f2.kind), f2.kind);
      await p3.click('[data-sm="edit"]'); await settle(p3);
      /* CUI-20：離線且選定題型都已下載 (本頁已載入) → 依本機題庫可以預覽及確認 (按取消，不開始) */
      await openSetup(p3, { mode: 'custom', types: ['meaning-choice'], years: [3], size: 10 });
      await c3.setOffline(true);
      await ev(p3, () => window.dispatchEvent(new Event('offline')));
      await chooseSmart(p3);
      const f20 = await previewSmart(p3);
      ok('[CUI-20] 離線且選定題型都已下載：可以預覽，確認鍵可用 (本次按取消，不開始)', ['ready', 'short'].includes(f20.kind) && f20.confirm && !f20.confirm.disabled && !(await peekDraft(p3)), JSON.stringify({ kind: f20.kind, k: f20.k, confirm: f20.confirm }));
      await p3.click('[data-sm="cancel"]'); await settle(p3);
      await c3.setOffline(false);
      await ev(p3, () => window.dispatchEvent(new Event('online')));
      /* 離線：選定題型尚未下載 */
      await openSetup(p3, { mode: 'custom', types: ['polysemy', 'cloze-choice'], years: [6], size: 10 });
      await c3.setOffline(true);
      await ev(p3, () => window.dispatchEvent(new Event('offline')));
      await chooseSmart(p3);
      const st6 = await setupState(p3);
      let f3 = null;
      if (!st6.disabled) f3 = await previewSmart(p3);
      ok('[CUI-21／I33／B10] 離線且選定題型尚未下載：不開始 (列出「此題型尚未下載，離線時不能開始。」或開始鍵停用)，不自動改用其他題型', (st6.disabled || (f3 && f3.kind === 'reconfirm-types' && /此題型尚未下載，離線時不能開始。/.test(f3.text) && !f3.confirm)) && !(await peekDraft(p3)), JSON.stringify({ disabled: st6.disabled, kind: f3 && f3.kind }));
      if (f3) await shot(p3, 'smart-offline-missing-desktop.png');
      await c3.setOffline(false);
      await c3.close();
      const c4 = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
      await c4.addInitScript(() => { try { localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true })); delete window.speechSynthesis; Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true }); } catch (e) { /* noop */ } });
      const p4 = await newPage(c4);
      await boot(p4);
      await openSetup(p4, { mode: 'custom', types: ['listening'], years: [1], size: 10 });
      const st7 = await setupState(p4);
      let f4 = null;
      if (st7.radios.length) { await chooseSmart(p4); const s7 = await setupState(p4); if (!s7.disabled) f4 = await previewSmart(p4); }
      ok('[CUI-22／I36] 裝置沒有語音：聽力題型不能開始 (開始鍵停用或說明語音不可用)，不自動改成文字題型', (!f4 || (f4.kind !== 'ready' && f4.kind !== 'short' && !f4.confirm)) && !(await peekDraft(p4)), JSON.stringify({ kind: f4 && f4.kind, disabled: st7.disabled }));
      await c4.close();
    }

    /* ============ 9. 響應式、深色、無障礙 (CUI-40／41、I38、B13～B16) ============ */
    for (const [w, h, theme, name] of [[320, 740, 'light', '320'], [640, 900, 'light', '200pct'], [1280, 900, 'dark', 'dark']]) {
      const c2 = await newContext(browser, { width: w, height: h, theme });
      const p2 = await newPage(c2);
      await boot(p2);
      await openSetup(p2, SIZE20);
      await chooseSmart(p2);
      const o1 = await overflow(p2);
      await shot(p2, `setup-smart-${name}.png`);
      const v = await previewSmart(p2);
      const o2 = await overflow(p2);
      await shot(p2, `smart-preview-${name}.png`, true);
      const ax = name === 'dark' ? await axeRun(p2, '.qz-smart') : null;
      ok(`[CUI-40／I38／B13／B14] ${name}：設定與預覽沒有水平捲動、可預覽`, noOverflow(o1) && noOverflow(o2) && v.kind === 'ready', JSON.stringify({ o1, o2, kind: v.kind }));
      if (ax) axeOk('[CUI-41] axe：深色模式預覽沒有 critical／serious', ax);
      ok(`[B15／B16] ${name}：沒有頁面錯誤、沒有外部請求`, !p2.errs.length && !p2.ext.length, p2.errs.slice(0, 2).join(' | '));
      await c2.close();
    }
    axeOk('[CUI-41] axe：設定頁 (含選題方式) 沒有 critical／serious', await (async () => { await openSetup(p, SIZE20); await chooseSmart(p); return axeRun(p, '.qz-setup'); })());
  }

  if (!ONLY || ONLY === 'h2') {
    /* ============ 10. H-2 一次性確認 (D54-8：H2-P1／N6／N11／N12)；新分頁 (確認策略模組沒有被載入) ============ */
    const ctxH = await newContext(browser);
    const p = await newPage(ctxH);
    await boot(p);
    await p.goto(BASE + '#/'); await settle(p, 300);
    const pick = await ev(p, async M => {
      const D = (await import(M + 'data.js')).getData(); const bank = await import(M + 'quiz/bank.js');
      await bank.loadBase(); await bank.loadTypes(['spelling', 'word-choice'], [2]);
      return D.entries.flatMap(e => e.senses).filter(s => s.ceecLevel === 2 && bank.hasAuto(s.senseId, 'spelling') && bank.hasAuto(s.senseId, 'word-choice')).slice(0, 6).map(s => s.senseId);
    }, M);
    const base = { mode: 'plan', senseIds: pick, size: pick.length, label: '指定題型練習：E2E 5.4C' };
    /* N6：payload 只有 types、沒有確認 */
    await queue(p, { ...base, types: ['word-choice', 'spelling'] });
    const n6 = await afterQueue(p);
    await shot(p, 'h2-refused-desktop.png');
    ok('[H2-N6／CUI-52] 交接只帶 types (沒有學生確認) → 不開始：「尚未確認自選題型，沒有開始測驗。請重新選擇並確認。」', n6.refused && !n6.draft, JSON.stringify(n6));
    /* 復原：重新選擇題型 → 確認視窗預設不勾選 → 學生勾選並確認 → 以自選題型開始 */
    await p.click('.modal-actions .btn.primary');
    await p.waitForSelector('.modal [data-pe]', { timeout: 20000 });
    const rv = await ev(p, () => ({ boxes: [...document.querySelectorAll('.modal [data-pe-type]')].map(x => [x.dataset.peType, x.checked]), dis: document.querySelector('.modal-actions .btn.primary').disabled, rule: !!document.querySelector('.modal [data-pe-rule]'), text: document.querySelector('.modal').innerText }));
    ok('[H2-N6 復原／CUI-49] 重新選擇：確認視窗預設不勾選 (預填不是同意)、確認鍵停用；說明自選題型規則', rv.boxes.length >= 1 && rv.boxes.every(b => !b[1]) && rv.dis && rv.rule && /這次將使用自選題型規則練習。妳可以自行選擇中翻英或英文拼字。/.test(rv.text), JSON.stringify(rv.boxes));
    const rvTotal = await ev(p, () => (document.querySelector('.modal [data-pe-total]') || {}).textContent || '');
    ok('[H2-N6 復原／CUI-49] 尚未勾選時說明「請至少選擇一個題型」，不誤稱範圍沒有題目', /請至少選擇一個題型/.test(rvTotal) && !/沒有可出的題目/.test(rvTotal), rvTotal);
    await shot(p, 'h2-reconfirm-modal-desktop.png');
    await p.click('.modal [data-pe-type="spelling"]');
    await p.click('.modal-actions .btn.primary');
    await p.waitForSelector('.qz-card', { timeout: 30000 }).catch(() => {});
    const rec = await peekDraft(p);
    ok('[H2-P1] 學生勾選並確認後 → 以自選題型 (custom) 規則開始，只出確認的題型', rec && rec.mode === 'custom' && rec.types.join() === 'spelling' && rec.sids.every(s => pick.includes(s)), JSON.stringify(rec && { mode: rec.mode, types: rec.types, n: rec.n }));
    await clearDraft(p);
    /* 偽造編號 */
    await p.goto(BASE + '#/'); await settle(p, 300);
    await queue(p, { ...base, types: ['spelling'], intent: 'h2-0123456789abcdef01234567' });
    const forged = await afterQueue(p); await closeModals(p);
    ok('[H2-N6／CUI-52] 偽造的確認編號 → 不開始', forged.refused && !forged.draft, JSON.stringify(forged));
    /* 正向：確認 → 交接 → 開始；同一編號重播 → 不開始 */
    await p.goto(BASE + '#/'); await settle(p, 300);
    const c1 = await confirmTypes(p, { senseIds: pick, types: ['word-choice', 'spelling'], size: pick.length });
    ok('[H2-N12／CUI-57] 確認視窗：標示「指定題型練習」並說明自選題型規則', /指定題型練習/.test(c1.view.text) && c1.view.rule, '');
    await queue(p, { ...base, types: c1.res.types, intent: c1.res.intent });
    const pos = await afterQueue(p);
    ok('[H2-P1／H2-P2／CUI-50] 學生確認後交接 → 以自選題型開始 (中翻英＋拼字)', !pos.refused && pos.draft && pos.draft.mode === 'custom' && pos.draft.types.every(t => ['word-choice', 'spelling'].includes(t)), JSON.stringify(pos.draft && pos.draft.types));
    await clearDraft(p);
    await p.goto(BASE + '#/'); await settle(p, 300);
    await queue(p, { ...base, types: c1.res.types, intent: c1.res.intent });
    const replay = await afterQueue(p); await closeModals(p);
    ok('[H2-N11／CUI-52／CUI-55] 同一確認編號重播 → 不開始', replay.refused && !replay.draft, JSON.stringify(replay));
    /* 內容不同：題型、題數、範圍 */
    const mism = [];
    for (const [k, mut] of [['types', r => ({ ...base, types: ['spelling'], intent: r.intent })], ['size', r => ({ ...base, size: pick.length - 1, types: r.types, intent: r.intent })], ['scope', r => ({ ...base, senseIds: pick.slice().reverse(), types: r.types, intent: r.intent })]]) {
      await p.goto(BASE + '#/'); await settle(p, 300);
      const c = await confirmTypes(p, { senseIds: pick, types: ['word-choice', 'spelling'], size: pick.length });
      await queue(p, mut(c.res));
      const r = await afterQueue(p); await closeModals(p);
      mism.push({ k, refused: r.refused, draft: !!r.draft });
    }
    ok('[H2-N11／CUI-53] 確認後改題型、題數或字義範圍 → 不開始', mism.every(x => x.refused && !x.draft), JSON.stringify(mism));
    /* 重新整理後 (記憶體已清空) */
    await p.goto(BASE + '#/'); await settle(p, 300);
    const c2r = await confirmTypes(p, { senseIds: pick, types: ['spelling'], size: pick.length });
    await p.reload(); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await settle(p, 300);
    await queue(p, { ...base, types: c2r.res.types, intent: c2r.res.intent });
    const rl = await afterQueue(p); await closeModals(p);
    ok('[H2-N11／CUI-55] 確認後重新整理再交接 → 不開始 (確認只在本頁記憶體)', rl.refused && !rl.draft, JSON.stringify(rl));
    /* 超過 60 秒 (時間前移 61 秒) */
    await p.goto(BASE + '#/'); await settle(p, 300);
    const c3 = await confirmTypes(p, { senseIds: pick, types: ['spelling'], size: pick.length });
    await ev(p, () => { const o = Date.now; window.__origNow = o; Date.now = () => o() + 61000; });
    await queue(p, { ...base, types: c3.res.types, intent: c3.res.intent });
    const ttl = await afterQueue(p); await closeModals(p);
    await ev(p, () => { Date.now = window.__origNow; });
    ok('[H2-N11／CUI-55] 確認超過 60 秒才交接 → 不開始', ttl.refused && !ttl.draft, JSON.stringify(ttl));
    /* 沒有指定題型的學習計畫交接：照常 (plan 政策) */
    await p.goto(BASE + '#/'); await settle(p, 300);
    await queue(p, base);
    const plain = await afterQueue(p);
    ok('[H2-N1／CUI-08] 自動學習計畫 (沒有指定題型)：照常以學習計畫政策開始，不含中翻英／拼字', !plain.refused && plain.draft && plain.draft.types.every(t => !['word-choice', 'spelling'].includes(t)), JSON.stringify(plain.draft && plain.draft.types));
    /* CUI-51：已有未完成測驗時，從其他入口打開自選題型確認後取消 → 不開始、原未完成測驗保留 (不清除、不改寫) */
    {
      await p.goto(BASE + '#/'); await settle(p, 300);
      const keep0 = await peekDraft(p);
      await ev(p, async ({ M, pick }) => { const PE = await import(M + 'views/practice-entry.js'); window.__h2k = PE.confirmCustom({ senseIds: pick, types: ['word-choice', 'spelling'], size: pick.length, scopeLabel: 'E2E 5.4C' }); }, { M, pick });
      await p.waitForSelector('.modal [data-pe]');
      await p.click('.modal-actions .btn:not(.primary)');
      const k51 = await ev(p, async () => await window.__h2k);
      const keep1 = await peekDraft(p);
      ok('[CUI-51] 已有未完成測驗：自選題型確認視窗按取消 → 不開始，原未完成測驗保留 (同一份、題目不變)', k51 === null && keep0 && keep1 && keep1.id === keep0.id && keep1.ids.join() === keep0.ids.join(), JSON.stringify({ before: keep0 && keep0.id, after: keep1 && keep1.id }));
    }
    await clearDraft(p);
    /* H2-N5／N7、CUI-49：確認視窗預填但學生取消 → 不開始、沒有簽發確認 */
    await ev(p, async ({ M, pick }) => { const PE = await import(M + 'views/practice-entry.js'); window.__h2 = PE.confirmCustom({ senseIds: pick, types: ['word-choice', 'spelling'], size: pick.length, scopeLabel: 'E2E 5.4C' }); }, { M, pick });
    await p.waitForSelector('.modal [data-pe]');
    await p.click('.modal-actions .btn:not(.primary)');
    const n5 = await ev(p, async M => ({ res: await window.__h2, pending: (await import(M + 'quiz/handoff-intent.js')).pendingCount() }), M);
    ok('[H2-N5／H2-N7／CUI-49／CUI-51] 確認視窗預填題型但學生取消：不開始、沒有簽發確認、沒有草稿', n5.res === null && n5.pending === 0 && !(await peekDraft(p)), JSON.stringify(n5));
    /* CUI-50：只選中翻英 */
    await p.goto(BASE + '#/'); await settle(p, 300);
    const cw = await confirmTypes(p, { senseIds: pick, types: ['word-choice', 'spelling'], size: pick.length, pick: ['word-choice'] });
    await queue(p, { ...base, types: cw.res.types, intent: cw.res.intent });
    const wc = await afterQueue(p);
    ok('[CUI-50／H2-P1] 只勾選中翻英並確認 → 自選題型只出中翻英', !wc.refused && wc.draft && wc.draft.mode === 'custom' && wc.draft.types.join() === 'word-choice', JSON.stringify(wc.draft && wc.draft.types));
    await clearDraft(p);
    /* CUI-55：60 秒邊界前 (59 秒) 仍可開始 */
    await p.goto(BASE + '#/'); await settle(p, 300);
    const c59 = await confirmTypes(p, { senseIds: pick, types: ['spelling'], size: pick.length });
    await ev(p, () => { const o = Date.now; window.__origNow = o; Date.now = () => o() + 59000; });
    await queue(p, { ...base, types: c59.res.types, intent: c59.res.intent });
    const t59 = await afterQueue(p);
    await ev(p, () => { Date.now = window.__origNow; });
    ok('[CUI-55] 確認後 59 秒內交接 → 可開始 (60 秒到期不能)', !t59.refused && t59.draft && t59.draft.types.join() === 'spelling', JSON.stringify(t59.draft && t59.draft.types));
    await clearDraft(p);
    /* 5.3 分析模組 (live53／diagnose53／adapter53) 由 App 靜態模組圖在每次載入頁面時取得 (app.js → views/analytics.js → analytics-insight.js；
       3130f0e 基準相同)，不是選題時讀取學習歷史；選題時讀取學習歷史只經過 strategy54 (adaptivePlan → live53.evidenceNow)。 */
    const strat = p.mods.filter(u => /\/js\/quiz\//.test(u)), a53 = p.mods.filter(u => /\/js\/analytics\//.test(u));
    ok('[CUI-08／CUI-58] H-2 交接、自動學習計畫都沒有載入策略模組 (strategy54／adaptive54／adapter54，交接先是一般選題)；5.3 分析模組只隨頁面載入取得 (每次載入最多 3 個)', !strat.length && a53.length <= 3 * p.loads, JSON.stringify({ strat, a53: a53.length, loads: p.loads }));
    ok('[B15／B16] H-2 分頁：沒有頁面錯誤、沒有外部請求', !p.errs.length && !p.ext.length, p.errs.slice(0, 3).join(' | '));
    await ctxH.close();
  }

  /* ============ 10. 智慧選題實機效能量測頁 (tests/perf/smart-device.html，R-1／I40) ＋ H-01 資料保護 ============
     只驗證量測頁可在本機執行、從真正畫面量測、量測前備份／還原核對一致；Headless 數字只作工程參考，不代替實機。 */
  if ((!ONLY || ONLY === 'device') && DEVICE_N > 0) {
    const cD = await newContext(browser);
    const ph = await newPage(cD);
    await boot(ph);
    /* 量測前先放入原本的學習紀錄 (正式組卷、計分、交卷：12 個字義 3 種題型)，還原後必須一致 */
    await seedRecords(ph, true);
    await ph.waitForTimeout(800);
    const appCanon = pg => pg.evaluate(async () => {
      const B = await import('/highschoolvocab6000/js/backup.js');
      const S = await import('/highschoolvocab6000/tests/perf/device-safety.js');
      const o = await B.buildBackup();
      return { canon: await S.sha256Hex(S.canonicalBackup(o, { dayLimit: S.localDay(Date.now()) })), results: o.quiz.results.length, attempts: o.quiz.attempts.length };
    });
    const orig = await appCanon(ph);
    const ready = pg => pg.waitForFunction(() => window.__v6kPerfHarness && window.__v6kPerfHarness.ready, null, { timeout: 30000 });
    await ph.goto(BASE + 'tests/perf/smart-device.html'); await ready(ph);
    const g0 = await ph.evaluate(() => ({ backup: document.querySelector('#backup').disabled, run: document.querySelector('#run').disabled, env: window.__v6kPerfHarness.env }));
    ok('[R-1 量測頁] 本機環境可執行；開始前只能建立量測前備份 (不能直接量測)', g0.env.ok && g0.env.kind === 'local' && !g0.backup && g0.run, JSON.stringify(g0));
    await ph.selectOption('#n', String(DEVICE_N === 100000 || DEVICE_N === 20000 ? DEVICE_N : 2000)).catch(() => {});
    if (![100000, 20000, 2000].includes(DEVICE_N)) await ph.evaluate(n => { const o = document.createElement('option'); o.value = String(n); o.textContent = n + ' 筆'; document.querySelector('#n').appendChild(o); document.querySelector('#n').value = String(n); }, DEVICE_N);
    await ph.selectOption('#profile', CPU > 1 ? 'mobile' : 'desktop');
    await ph.check('#agree');
    await ph.click('#backup');
    await ph.waitForFunction(() => { const r = window.__v6kPerfHarness.record; return (r && r.state === 'armed' && !document.querySelector('#download').disabled) || /失敗/.test(document.querySelector('#log').textContent); }, null, { timeout: 120000 });
    const [d] = await Promise.all([ph.waitForEvent('download', { timeout: 30000 }), ph.click('#download')]);
    const fp = await d.path();
    const fileSha = createHash('sha256').update(readFileSync(fp, 'utf8'), 'utf8').digest('hex');
    await ph.waitForFunction(() => { const r = window.__v6kPerfHarness.record; return r && r.downloaded && !document.querySelector('#run').disabled; }, null, { timeout: 30000 });
    const rec1 = await ph.evaluate(() => window.__v6kPerfHarness.record);
    ok('[R-1 量測頁／H-01] 量測前備份：App 匯入驗證通過、下載檔 SHA-256＝保存的備份、下載後才可量測', rec1.state === 'armed' && rec1.downloaded && rec1.sha256 === fileSha && /before-perf/.test(d.suggestedFilename()), JSON.stringify({ sha: rec1.sha256.slice(0, 16), file: d.suggestedFilename() }));
    let cdp = null;
    if (CPU > 1) { cdp = await cD.newCDPSession(ph); await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU }); }
    const t0 = Date.now();
    await ph.click('#run');
    await ph.waitForFunction(() => window.__v6kPerfHarness.result || /失敗/.test(document.querySelector('#log').textContent), null, { timeout: 1800000 });
    if (cdp) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const hr = await ph.evaluate(() => window.__v6kPerfHarness.result);
    const logText = await ph.evaluate(() => document.querySelector('#log').textContent);
    info.deviceTool = { n: DEVICE_N, cpu: CPU, wallSec: Math.round((Date.now() - t0) / 1000), result: hr };
    const scen = hr ? Object.values(hr.ui) : [];
    ok('[R-1 量測頁] 從真正畫面量測 3 個情境 (自選 50、混合 200、弱點 50)：冷預覽、暖預覽、確認並開始各 3 次，記錄原始值、中位數、最慢；分段 (診斷／策略／組卷) 另列', !!hr && scen.length === 3 && scen.every(s => s.cold && s.cold.runs.length === 3 && s.warm && s.warm.runs.length === 3 && s.confirm && s.confirm.runs.length === 3) && hr.stages && hr.stages.strategy && hr.app.build, hr ? JSON.stringify({ verdict: hr.verdict, first: hr.first }) : logText.slice(-400));
    ok('[R-1 量測頁] 情境都能完成 (預覽可開始、確認後建立測驗)；門檻不變 (冷 ' + (CPU > 1 ? 4000 : 2000) + ' ms、暖 300 ms)，結果標示通過／未達，不自行豁免', !!hr && !hr.verdict.missing.length && hr.thresholds.warmMs === 300 && hr.thresholds.coldMs === (CPU > 1 ? 4000 : 2000) && typeof hr.verdict.pass.warm === 'boolean', hr ? JSON.stringify(hr.verdict) : '');
    await ph.waitForFunction(() => !document.querySelector('#restore').disabled, null, { timeout: 60000 });
    await ph.click('#restore');
    await ph.waitForFunction(() => window.__v6kPerfHarness.lastRestore || /失敗/.test(document.querySelector('#log').textContent), null, { timeout: 300000 });
    const lr = await ph.evaluate(() => window.__v6kPerfHarness.lastRestore);
    const pa = await cD.newPage(); await boot(pa);
    const back = await appCanon(pa); await pa.close();
    ok('[R-1 量測頁／H-01] 量測後還原：量測頁比對＋另開 App 獨立比對學習資料一致 (沒有留下模擬紀錄或量測用測驗)', lr && lr.verified && back.canon === orig.canon && back.results === orig.results && back.attempts === orig.attempts, JSON.stringify({ verified: lr && lr.verified, diff: lr && lr.diff, orig, back }));
    ok('[R-1 量測頁] 沒有頁面錯誤、沒有外部請求', !ph.errs.length && !ph.ext.length, ph.errs.slice(0, 3).join(' | '));
    await cD.close();
  }

  ok('[B15／B16] 主頁面：沒有頁面錯誤、沒有外部請求', !p.errs.length && !p.ext.length, p.errs.slice(0, 3).join(' | ') + ' ' + p.ext.slice(0, 2).join(' '));
  await ctx.close();
} catch (e) {
  console.error(e); console.error(JSON.stringify(info.weakPreview || null));
  ok('執行過程沒有例外', false, String(e && e.stack || e).slice(0, 400));
} finally {
  await browser.close();
  server.kill();
}
const pass = results.filter(r => r.pass).length;
console.log(`\nPhase 5.4C E2E：${pass}/${results.length} 通過`);
if (args.out) writeFileSync(args.out, JSON.stringify({ pass, total: results.length, results, info, axe: !!AXE }, null, 1));
process.exit(pass === results.length ? 0 : 1);
