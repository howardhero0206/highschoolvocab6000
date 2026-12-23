#!/usr/bin/env node
/* ==========================================================================
   Phase 5.4C 學生端整合 端對端測試 (正式 data/，瀏覽器內實際預覽、重驗、組卷、作答、交卷)
   用法：node tests/e2e/phase5-4c.mjs [--out e2e-phase5-4c.json] [--axe <axe.min.js>] [--shots <截圖資料夾>] [--only smart|h2|hard|retake|warm|device]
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
     9. Final Hardening (ChatGPT fe0299c 複驗 F54C-01～06，--only hard)：精確題型在等待後於確認範圍重新核對；舊草稿在開始成功前不清除、
        多分頁與 IndexedDB 延遲／失敗不遺失；智慧選題最後邊界重新核對學習紀錄版本；明確空題型等無效交接不改走學習計畫，
        確認綁定來源、generation 並在離開後作廢；自選題型練習的標示；智慧選題結果摘要配對題逐 pair 計數
    10. 結果頁「重做同份測驗」「錯題重測」(--only retake)：已有未完成的測驗時沿用放棄確認與開始邊界草稿核對；
        取消可續答、等待期間其他分頁接手或更新 → 不開始並保留最新內容、同意且核對通過才建立新測驗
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
  const res = await ev(p, async () => { const r = await window.__h2; return r ? { types: r.types, count: r.count, intent: r.intent, source: r.source } : null; });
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

    /* ============ 2b. R-1 暖預覽 (Howard 2026-12-18 00:06 台北授權優化)：同一頁再次預覽沿用分析時間 (5.3 診斷快取命中)；
       學習紀錄改變後改用新的分析時間 ============ */
    const smAsOf = () => ev(p, () => { const s = document.querySelector('.qz-smart'); return s ? Number(s.dataset.smAsof) : null; });
    const memoN = () => ev(p, async M => (await import(M + 'analytics/live53.js')).memoInfo(), M);
    const smartReady = async () => { if (!(await setupState(p)).smartBtn) await chooseSmart(p); };
    await smartReady();
    const w1 = await previewSmart(p); const a1 = await smAsOf(); const m1 = await memoN();
    await p.click('[data-sm="cancel"]'); await settle(p);
    await smartReady();
    const w2 = await previewSmart(p); const a2 = await smAsOf(); const m2 = await memoN();
    ok('[R-1 暖預覽] 同一頁再次預覽 (學習紀錄沒有改變)：沿用上一次的分析時間，5.3 診斷記憶體快取命中 (沒有新增快取項目)；預覽結果相同',
      Number.isFinite(a1) && a1 > 0 && a2 === a1 && m2.size === m1.size && m2.version === m1.version && w2.k === w1.k && w2.candidates === w1.candidates && w2.senses === w1.senses,
      JSON.stringify({ a1, a2, m1, m2, k: [w1.k, w2.k] }));
    await p.click('[data-sm="cancel"]'); await settle(p);
    const sidR1 = await ev(p, async M => { const D = (await import(M + 'data.js')).getData(); const sid = D.entries[3].senses[0].senseId; await (await import(M + 'quiz/qstore.js')).updateNotes({ [sid]: { note: 'R-1' } }); return sid; }, M);
    await settle(p, 400);
    await smartReady();
    const w3 = await previewSmart(p); const a3 = await smAsOf();
    ok('[R-1 暖預覽] 學習紀錄改變 (錯題本筆記) 後再預覽：改用新的分析時間，不沿用舊時間', Number.isFinite(a3) && Number.isFinite(a1) && a3 > a1 && w3.phase === 'preview', JSON.stringify({ a1, a3, phase: w3.phase }));
    await p.click('[data-sm="cancel"]'); await settle(p);
    await ev(p, async ({ M, sid }) => (await import(M + 'quiz/qstore.js')).updateNotes({ [sid]: { note: '' } }), { M, sid: sidR1 });
    await settle(p, 300);
    await smartReady();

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
    await queue(p, { ...base, types: c1.res.types, intent: c1.res.intent, source: c1.res.source });
    const pos = await afterQueue(p);
    ok('[H2-P1／H2-P2／CUI-50] 學生確認後交接 → 以自選題型開始 (中翻英＋拼字)', !pos.refused && pos.draft && pos.draft.mode === 'custom' && pos.draft.types.every(t => ['word-choice', 'spelling'].includes(t)), JSON.stringify(pos.draft && pos.draft.types));
    await clearDraft(p);
    await p.goto(BASE + '#/'); await settle(p, 300);
    await queue(p, { ...base, types: c1.res.types, intent: c1.res.intent, source: c1.res.source });
    const replay = await afterQueue(p); await closeModals(p);
    ok('[H2-N11／CUI-52／CUI-55] 同一確認編號重播 → 不開始', replay.refused && !replay.draft, JSON.stringify(replay));
    /* 內容不同：題型、題數、範圍 */
    const mism = [];
    for (const [k, mut] of [['types', r => ({ ...base, types: ['spelling'], intent: r.intent, source: r.source })], ['size', r => ({ ...base, size: pick.length - 1, types: r.types, intent: r.intent, source: r.source })], ['scope', r => ({ ...base, senseIds: pick.slice().reverse(), types: r.types, intent: r.intent, source: r.source })]]) {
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
    await queue(p, { ...base, types: c2r.res.types, intent: c2r.res.intent, source: c2r.res.source });
    const rl = await afterQueue(p); await closeModals(p);
    ok('[H2-N11／CUI-55] 確認後重新整理再交接 → 不開始 (確認只在本頁記憶體)', rl.refused && !rl.draft, JSON.stringify(rl));
    /* 超過 60 秒 (時間前移 61 秒) */
    await p.goto(BASE + '#/'); await settle(p, 300);
    const c3 = await confirmTypes(p, { senseIds: pick, types: ['spelling'], size: pick.length });
    await ev(p, () => { const o = Date.now; window.__origNow = o; Date.now = () => o() + 61000; });
    await queue(p, { ...base, types: c3.res.types, intent: c3.res.intent, source: c3.res.source });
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
    await queue(p, { ...base, types: cw.res.types, intent: cw.res.intent, source: cw.res.source });
    const wc = await afterQueue(p);
    ok('[CUI-50／H2-P1] 只勾選中翻英並確認 → 自選題型只出中翻英', !wc.refused && wc.draft && wc.draft.mode === 'custom' && wc.draft.types.join() === 'word-choice', JSON.stringify(wc.draft && wc.draft.types));
    await clearDraft(p);
    /* CUI-55：60 秒邊界前 (59 秒) 仍可開始 */
    await p.goto(BASE + '#/'); await settle(p, 300);
    const c59 = await confirmTypes(p, { senseIds: pick, types: ['spelling'], size: pick.length });
    await ev(p, () => { const o = Date.now; window.__origNow = o; Date.now = () => o() + 59000; });
    await queue(p, { ...base, types: c59.res.types, intent: c59.res.intent, source: c59.res.source });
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

  if (!ONLY || ONLY === 'hard') {
    /* ============ 11. Final Hardening (ChatGPT fe0299c 複驗 F54C-01～06)：真實畫面 (正式 quiz.js／practice-entry／runner) ============
       掛勾只用瀏覽器原生 API (不改產品程式)：IndexedDB 刪除草稿延遲、草稿寫入失敗、Web Crypto 內容指紋等待時插入變化、網路分檔延遲。 */
    const HOOKS = () => {
      const del = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete = function (k) {
        const r = del.call(this, k);
        if (k === 'quizDraft' && window.__holdMs > 0) {
          const os = this, end = performance.now() + window.__holdMs;
          window.__holdMs = 0; window.__held = (window.__held || 0) + 1;
          const spin = () => { if (performance.now() < end) os.count().onsuccess = spin; };
          spin();
        }
        return r;
      };
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (v, k) { if (window.__failDraftPut && v && v.key === 'quizDraft') throw new DOMException('blocked by e2e', 'DataError'); return put.call(this, v, k); };
      const dg = crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest = async (...a) => { const f = window.__onDigest; if (typeof f === 'function') { window.__onDigest = null; await f(); } return dg(...a); };
    };
    /* 前置 (另一個瀏覽器環境)：L2 同時有中翻英與拼字的字義、其拼字候選題號；測試環境尚未載入 L2 分檔 */
    const cP = await newContext(browser); const pp = await newPage(cP); await boot(pp);
    const PK = await ev(pp, async M => {
      const D = (await import(M + 'data.js')).getData(); const bank = await import(M + 'quiz/bank.js');
      await bank.loadBase(); await bank.loadTypes(['spelling', 'word-choice'], [2]);
      const ok = D.entries.flatMap(e => e.senses).filter(s => s.ceecLevel === 2 && bank.hasAuto(s.senseId, 'spelling') && bank.hasAuto(s.senseId, 'word-choice'));
      const pick = ok.slice(10, 16).map(s => s.senseId);
      return { pick, other: ok.slice(30, 31).map(s => s.senseId), sp: pick.flatMap(sid => bank.autoCandidates('spelling', sid).map(q => q.questionId)) };
    }, M);
    await cP.close();
    const ctxF = await newContext(browser);
    await ctxF.addInitScript(HOOKS);
    const pf = await newPage(ctxF);
    await boot(pf);
    const baseF = { mode: 'plan', senseIds: PK.pick, size: PK.pick.length, label: 'E2E 硬化' };
    const setReviews = (p, ids, st) => ev(p, async ({ M, ids, st }) => { const Q = await import(M + 'quiz/qstore.js'); for (const id of ids) await Q.setReview(id, st ? { reviewStatus: st } : null); return Q.reviewCount(); }, { M, ids, st });
    /* 草稿槽 (localStorage 原文＋IndexedDB) */
    const slot = p => ev(p, async M => {
      const Q = await import(M + 'quiz/qstore.js'); const S = await import(M + 'store.js');
      const raw = localStorage.getItem(Q.LS_DRAFT);
      const db = S.getDB();
      const idb = db && [...db.objectStoreNames].includes('meta') ? await new Promise(res => { const r = db.transaction('meta', 'readonly').objectStore('meta').get('quizDraft'); r.onsuccess = () => res(r.result ? r.result.value : null); r.onerror = () => res(null); }) : null;
      const l = raw ? JSON.parse(raw) : null;
      return { raw, id: l && l.attemptId, rev: l && l.rev, owner: l && l.owner, label: l && l.label, mode: l && l.config.mode, types: l ? [...new Set(l.questions.map(q => q.type))] : [], n: l ? l.questions.length : 0, idb: idb ? { id: idb.attemptId, rev: idb.rev } : null };
    }, M);
    /* 以正式畫面建立一份未完成的測驗 (開始 → 離開) */
    async function makeDraft(p, cfg = SIZE20) {
      await openSetup(p, cfg);
      await p.click('[data-qa="start"]');
      if (await p.waitForSelector('.modal', { timeout: 1500 }).catch(() => null)) await p.click('.modal-actions .btn.danger-solid');
      await p.waitForSelector('.qz-card', { timeout: 30000 });
      await p.click('[data-qz="exit"]'); await p.waitForSelector('[data-qa="start"]', { timeout: 20000 }); await settle(p);
      return slot(p);
    }
    /* 等待結果：對話框、作答畫面或提示訊息 */
    async function outcome(p, ms = 30000) {
      await p.waitForFunction(() => !!document.querySelector('.modal') || !!document.querySelector('.qz-card') || !!document.querySelector('.toast'), null, { timeout: ms }).catch(() => {});
      await settle(p, 250);
      return { modal: await modalText(p), card: await ev(p, () => !!document.querySelector('.qz-card')), toast: await ev(p, () => [...document.querySelectorAll('.toast')].map(t => t.innerText).join(' ')), slot: await slot(p) };
    }
    /* 放棄舊測驗的同意：按下後等同意對話框關閉 */
    const consent = async p => { await p.click('.modal-actions .btn.danger-solid'); await p.waitForFunction(() => !/還有一份未完成的測驗/.test((document.querySelector('.modal') || {}).innerText || ''), null, { timeout: 10000 }).catch(() => {}); };
    const home = async p => { await ev(p, () => { location.hash = '#/'; }); await settle(p, 400); };

    /* ---------- F54C-01：精確題型在 await 後於已確認字義範圍重新核對 (H2-N8／H2-P5／CUI-50／53／54、I32) ---------- */
    await home(pf);
    let hit01 = 0;
    await pf.route('**/data/quiz/L2/spelling.json', async r => { hit01++; await setReviews(pf, PK.sp, 'rejected'); await r.continue(); });
    const c01 = await confirmTypes(pf, { senseIds: PK.pick, types: ['word-choice', 'spelling'], size: PK.pick.length });
    await queue(pf, { ...baseF, types: c01.res.types, intent: c01.res.intent, source: c01.res.source });
    const o01 = await outcome(pf);
    const glob = await ev(pf, async ({ M, other }) => (await import(M + 'quiz/bank.js')).hasAuto(other[0], 'spelling'), { M, other: PK.other });
    await shot(pf, 'f54c01-exact-type-lost-desktop.png');
    ok('[F54C-01／H2-N8／CUI-53／I32] 確認中翻英＋拼字後，載入題庫期間這些字義的拼字題全部被拒絕：不開始 (不只用中翻英開始)，說明拼字不能在確認範圍出題並請重新選擇',
      hit01 === 1 && glob && !o01.card && !o01.slot.id && /沒有開始測驗/.test(o01.modal) && /英文拼字/.test(o01.modal) && /重新選擇/.test(o01.modal),
      JSON.stringify({ hit01, globalSpellingElsewhere: glob, started: o01.slot.id ? o01.slot.types : null, modal: o01.modal.slice(0, 120) }));
    /* 重新選擇：拼字已不能選，學生改選中翻英並確認 → 只出中翻英 (學生明確的新選擇) */
    let rs01 = null;
    if (/重新選擇/.test(o01.modal)) {
      await pf.click('.modal-actions .btn.primary');
      await pf.waitForSelector('.modal [data-pe]', { timeout: 20000 });
      const bx = await ev(pf, () => [...document.querySelectorAll('.modal [data-pe-type]')].map(x => [x.dataset.peType, x.checked, x.disabled]));
      if (bx.some(b => b[0] === 'word-choice' && !b[1] && !b[2])) await pf.click('.modal [data-pe-type="word-choice"]');
      await pf.click('.modal-actions .btn.primary');
      await pf.waitForFunction(() => !document.querySelector('.modal [data-pe]'), null, { timeout: 20000 }).catch(() => {});
      const o = await outcome(pf);
      rs01 = { boxes: bx, types: o.slot.types, mode: o.slot.mode };
    }
    ok('[F54C-01／H2-P5] 重新選擇時拼字顯示不能選；學生改選中翻英並確認 → 以自選題型只出中翻英', rs01 && rs01.boxes.some(b => b[0] === 'spelling' && b[2]) && rs01.mode === 'custom' && rs01.types.join() === 'word-choice', JSON.stringify(rs01));
    await clearDraft(pf);
    await setReviews(pf, PK.sp, null);
    await pf.unroute('**/data/quiz/L2/spelling.json');
    /* 只確認拼字，載入期間全部被拒絕 (確認範圍 0 題)：不開始 */
    await pf.reload(); await pf.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await settle(pf, 300);
    let hit01b = 0;
    await pf.route('**/data/quiz/L2/spelling.json', async r => { hit01b++; await setReviews(pf, PK.sp, 'rejected'); await r.continue(); });
    const c01b = await confirmTypes(pf, { senseIds: PK.pick, types: ['word-choice', 'spelling'], size: PK.pick.length, pick: ['spelling'] });
    await queue(pf, { ...baseF, types: c01b.res.types, intent: c01b.res.intent, source: c01b.res.source });
    const o01b = await outcome(pf);
    await closeModals(pf);
    ok('[F54C-01／CUI-54] 只確認拼字、載入期間拼字全部被拒絕 (確認範圍 0 題) → 不開始、不改用其他題型，說明拼字不能在確認範圍出題', hit01b === 1 && c01b.res.types.join() === 'spelling' && !o01b.card && !o01b.slot.id && /英文拼字 目前不能在妳確認的字義範圍出題/.test(o01b.modal), JSON.stringify({ hit01b, modal: o01b.modal.slice(0, 60), toast: o01b.toast.slice(0, 60) }));
    /* 已有未完成測驗：同意放棄後才發現題型失效 → 舊測驗逐位元保留 */
    await pf.reload(); await pf.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await settle(pf, 300);
    const A01 = await makeDraft(pf);
    await home(pf);
    let hit01c = 0;
    await pf.route('**/data/quiz/L2/spelling.json', async r => { hit01c++; await setReviews(pf, PK.sp, 'rejected'); await r.continue(); });
    const c01c = await confirmTypes(pf, { senseIds: PK.pick, types: ['word-choice', 'spelling'], size: PK.pick.length });
    await queue(pf, { ...baseF, types: c01c.res.types, intent: c01c.res.intent, source: c01c.res.source });
    await pf.waitForSelector('.modal', { timeout: 20000 });
    const d01c = await modalText(pf);
    if (/還有一份未完成的測驗/.test(d01c)) await consent(pf);
    const o01c = await outcome(pf);
    await closeModals(pf);
    ok('[F54C-01／F54C-02／CUI-51] 有未完成測驗、同意放棄後題型失效 → 不開始，舊測驗逐位元保留 (localStorage 原文相同)', hit01c === 1 && !o01c.card && o01c.slot.raw === A01.raw, JSON.stringify({ hit01c, same: o01c.slot.raw === A01.raw, now: o01c.slot.id, old: A01.id, types: o01c.slot.types }));
    await setReviews(pf, PK.sp, null);
    await pf.unroute('**/data/quiz/L2/spelling.json');
    /* 離線：確認後才離線、題庫尚未下載 → 不開始 */
    await pf.reload(); await pf.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await settle(pf, 300);
    await clearDraft(pf); await home(pf);
    const c01d = await confirmTypes(pf, { senseIds: PK.pick, types: ['word-choice', 'spelling'], size: PK.pick.length });
    await ctxF.setOffline(true); await ev(pf, () => window.dispatchEvent(new Event('offline')));
    await queue(pf, { ...baseF, types: c01d.res.types, intent: c01d.res.intent, source: c01d.res.source });
    const o01d = await outcome(pf);
    await ctxF.setOffline(false); await ev(pf, () => window.dispatchEvent(new Event('online')));
    await closeModals(pf);
    ok('[F54C-01／I33] 確認後離線且題庫尚未下載：不開始 (說明題庫尚未下載)，不改用其他題型', !o01d.card && !o01d.slot.id && /題庫尚未下載/.test(o01d.toast + o01d.modal), JSON.stringify({ toast: o01d.toast.slice(0, 80), modal: o01d.modal.slice(0, 120) }));

    /* ---------- F54C-02：舊草稿交易安全 (CUI-25／26／31／32／51、H2-N5) ---------- */
    /* (a) 智慧選題：同意放棄後、開始完成前離開頁面 (IndexedDB 刪除延遲 2.5 秒) */
    await clearDraft(pf);
    const A02 = await makeDraft(pf);
    await openSetup(pf, SIZE20); await chooseSmart(pf); await previewSmart(pf);
    await ev(pf, () => { window.__holdMs = 2500; window.__held = 0; });
    await pf.click('[data-sm="confirm"]');
    await pf.waitForSelector('.modal', { timeout: 10000 });
    await pf.click('.modal-actions .btn.danger-solid');
    await settle(pf, 400);
    const nav02a = await ev(pf, () => ({ card: !!document.querySelector('.qz-card'), phase: (document.querySelector('.qz-smart') || { dataset: {} }).dataset.smPhase || null }));
    await home(pf); await settle(pf, 3000);
    const s02a = await slot(pf);
    const held02a = await ev(pf, () => { const h = window.__held; window.__holdMs = 0; return h; });
    ok('[F54C-02／CUI-51／CUI-31] 智慧選題：同意放棄舊測驗後、開始完成前離開頁面 → 舊測驗不會消失 (仍是原內容；或已正式開始新測驗才取代)',
      nav02a.card ? (s02a.id && s02a.id !== A02.id && s02a.idb && s02a.idb.id === s02a.id) : s02a.raw === A02.raw,
      JSON.stringify({ atNav: nav02a, held: held02a, old: A02.id, now: s02a.id, idb: s02a.idb }));
    /* (b) 一般開始：同意放棄後、開始完成前離開頁面 → 不在已離開的頁面開始 (沒有幽靈測驗)，舊測驗保留 */
    await clearDraft(pf);
    const A02b = await makeDraft(pf);
    await openSetup(pf, SIZE20);
    await ev(pf, () => { window.__holdMs = 2500; window.__held = 0; });
    await pf.click('[data-qa="start"]'); await pf.waitForSelector('.modal', { timeout: 10000 }); await pf.click('.modal-actions .btn.danger-solid');
    await settle(pf, 400);
    const nav02b = await ev(pf, () => ({ card: !!document.querySelector('.qz-card') }));
    await home(pf); await settle(pf, 3000);
    const s02b = await slot(pf);
    await ev(pf, () => { window.__holdMs = 0; });
    ok('[F54C-02／CUI-51] 一般開始：同意放棄後、開始完成前離開頁面 → 沒有在已離開的頁面建立新測驗，舊測驗保留 (或開始畫面已出現才取代)',
      nav02b.card ? (s02b.id && s02b.id !== A02b.id) : s02b.raw === A02b.raw, JSON.stringify({ atNav: nav02b, old: A02b.id, now: s02b.id }));
    /* (c) 載入題庫期間離開頁面 → 舊測驗保留、沒有新測驗 */
    await clearDraft(pf);
    const A02c = await makeDraft(pf);
    await openSetup(pf, { mode: 'custom', types: ['meaning-choice'], years: [5], size: 10 });
    await pf.route('**/data/quiz/L5/meaning-choice.json', async r => { await new Promise(x => setTimeout(x, 2500)); await r.continue().catch(() => {}); });
    await pf.click('[data-qa="start"]'); await pf.waitForSelector('.modal', { timeout: 10000 }); await pf.click('.modal-actions .btn.danger-solid');
    await settle(pf, 400); await home(pf); await settle(pf, 3000);
    const s02c = await slot(pf);
    await pf.unroute('**/data/quiz/L5/meaning-choice.json');
    ok('[F54C-02／CUI-31] 同意放棄後、題庫載入期間離開頁面 → 舊測驗逐位元保留、沒有新測驗', s02c.raw === A02c.raw, JSON.stringify({ old: A02c.id, now: s02c.id }));
    /* (d) 多分頁：開始期間另一個分頁建立了未完成測驗 (沒有同意放棄它) → 不覆蓋 */
    await clearDraft(pf);
    const p2 = await newPage(ctxF); await boot(p2);
    let C02 = null;
    await openSetup(pf, { mode: 'custom', types: ['meaning-choice'], years: [4], size: 10 });
    await pf.route('**/data/quiz/L4/meaning-choice.json', async r => { C02 = await makeDraft(p2); await r.continue(); });
    await pf.click('[data-qa="start"]');
    const o02d = await outcome(pf, 60000);
    const s02d = await slot(pf);
    await shot(pf, 'f54c02-draft-appeared-desktop.png');
    await closeModals(pf);
    await pf.unroute('**/data/quiz/L4/meaning-choice.json');
    ok('[F54C-02／CUI-36] 開始期間另一個分頁建立了未完成測驗 → 不開始、不覆蓋它 (說明原因)', C02 && s02d.raw === C02.raw && !o02d.card && /沒有開始新的測驗/.test(o02d.modal), JSON.stringify({ other: C02 && C02.id, now: s02d.id, modal: o02d.modal.slice(0, 100) }));
    /* (e) 多分頁：同意放棄後，舊測驗在另一個分頁接手作答 (revision／擁有者改變) → 不開始，保留另一個分頁的最新內容 */
    await p2.goto(BASE + '#/'); await settle(p2, 300);
    const A02e = await slot(pf);
    await openSetup(pf, { mode: 'custom', types: ['meaning-choice'], years: [6], size: 10 });
    let tookOver = null;
    await pf.route('**/data/quiz/L6/meaning-choice.json', async r => {
      await p2.goto(BASE + '#/quiz'); await p2.waitForSelector('[data-qa="resume"]', { timeout: 20000 }); await p2.click('[data-qa="resume"]');
      await p2.waitForSelector('.qz-card', { timeout: 20000 }); await settle(p2, 300);
      await p2.click('[data-qz="exit"]'); await p2.waitForSelector('[data-qa="start"]', { timeout: 20000 });
      tookOver = await slot(p2);
      await r.continue();
    });
    await pf.click('[data-qa="start"]');
    await pf.waitForSelector('.modal', { timeout: 10000 });
    await consent(pf);
    const o02e = await outcome(pf, 60000);
    const s02e = await slot(pf);
    await closeModals(pf);
    await pf.unroute('**/data/quiz/L6/meaning-choice.json');
    ok('[F54C-02／H2-N5] 同意放棄後、舊測驗在另一個分頁接手 (revision 與擁有者改變) → 不開始、保留接手後的內容',
      tookOver && tookOver.id === A02e.id && tookOver.rev > A02e.rev && s02e.raw === tookOver.raw && !o02e.card && /沒有開始新的測驗/.test(o02e.modal),
      JSON.stringify({ old: [A02e.id, A02e.rev, A02e.owner], took: tookOver && [tookOver.id, tookOver.rev, tookOver.owner], now: [s02e.id, s02e.rev], modal: o02e.modal.slice(0, 80) }));
    /* (f) 舊測驗在另一個分頁開著但心跳已逾時；這裡同意放棄並開始 → 另一個分頁停止作答，不再寫回舊測驗 (沒有互相覆蓋) */
    await pf.goto(BASE + '#/'); await settle(pf, 300);
    await p2.goto(BASE + '#/quiz'); await p2.waitForSelector('[data-qa="resume"]', { timeout: 20000 }); await p2.click('[data-qa="resume"]'); await p2.waitForSelector('.qz-card', { timeout: 20000 });
    const A02f = await slot(p2);
    await ev(pf, k => { const d = JSON.parse(localStorage.getItem(k)); d.ownerAt = 0; localStorage.setItem(k, JSON.stringify(d)); }, 'vocab6000Lab.quiz.draft.v1');
    await openSetup(pf, SIZE20);
    await pf.click('[data-qa="start"]'); await pf.waitForSelector('.modal', { timeout: 10000 }); await consent(pf);
    const o02f = await outcome(pf, 30000);
    await closeModals(pf);
    await settle(p2, 600);
    const locked = await ev(p2, () => !!document.querySelector('.qz-locked'));
    if (!locked) { const b = await p2.$('[data-opt="0"]'); if (b) await b.click().catch(() => {}); }
    await settle(p2, 6000);
    const s02f = await slot(pf);
    ok('[F54C-02] 另一個分頁的舊測驗心跳已逾時：同意放棄並開始後，另一個分頁停止作答 (不再寫回舊測驗)；或因仍在其他分頁作答而不開始',
      o02f.card ? (s02f.id && s02f.id !== A02f.id && locked) : (s02f.id === A02f.id),
      JSON.stringify({ started: o02f.card, locked, old: A02f.id, now: s02f.id, modal: o02f.modal.slice(0, 60) }));
    await p2.close();
    /* (g) IndexedDB 寫入失敗：新測驗開始後立即重新整理 → 仍是新測驗 (舊測驗不復活) */
    await clearDraft(pf);
    const A02g = await makeDraft(pf);
    await openSetup(pf, SIZE20);
    await ev(pf, () => { window.__failDraftPut = true; });
    await pf.click('[data-qa="start"]'); await pf.waitForSelector('.modal', { timeout: 10000 }); await pf.click('.modal-actions .btn.danger-solid');
    await pf.waitForSelector('.qz-card', { timeout: 30000 });
    const B02g = await slot(pf);
    await pf.reload(); await pf.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await settle(pf, 500);
    const L02g = await ev(pf, async M => { const d = await (await import(M + 'quiz/qstore.js')).loadDraft(); return d && d.attemptId; }, M);
    ok('[F54C-02] 新測驗開始時 IndexedDB 寫入失敗、立即重新整理 → 載入的是新測驗 (舊測驗不復活)', B02g.id !== A02g.id && L02g === B02g.id, JSON.stringify({ old: A02g.id, neu: B02g.id, loaded: L02g }));
    await clearDraft(pf);

    /* ---------- F54C-03：開始前最後邊界重新核對 (I32、CUI-26／29／31～33／36) ---------- */
    await seedRecords(pf, false);
    const SPL = { mode: 'custom', types: ['spelling'], years: [1], size: 20 };
    /* 讓範圍內一題 Derived 拼字題每次計算都需重新計算內容指紋 (本機審查決定與題庫狀態不同但仍可出題)，製造證據讀取後的等待 */
    const cold = await ev(pf, async M => {
      const bank = await import(M + 'quiz/bank.js'); const Q = await import(M + 'quiz/qstore.js'); const D = (await import(M + 'data.js')).getData();
      await bank.loadTypes(['spelling'], [1]);
      for (const s of D.entries.flatMap(e => e.senses).filter(s => s.ceecLevel === 1)) {
        const q = bank.autoCandidates('spelling', s.senseId).find(x => bank.fingerprintOf(x.questionId) && ['auto', 'approved'].includes(x.reviewStatus));
        if (q) { const to = q.reviewStatus === 'auto' ? 'approved' : 'auto'; await Q.setReview(q.questionId, { reviewStatus: to }); if (bank.usable(bank.withReview(q))) return { qid: q.questionId, from: q.reviewStatus, to }; await Q.setReview(q.questionId, null); }
      }
      return null;
    }, M);
    await openSetup(pf, SPL); await chooseSmart(pf);
    const pv03 = await previewSmart(pf);
    await ev(pf, () => { window.__dgHit = 0; window.__onDigest = async () => { window.__dgHit++; await window.__p54bump(31); }; });
    await pf.click('[data-sm="confirm"]');
    await pf.waitForFunction(() => !!document.querySelector('.qz-card') || (document.querySelector('.qz-smart') && ['preview', 'stopped'].includes(document.querySelector('.qz-smart').dataset.smPhase) && window.__dgHit > 0), null, { timeout: 60000 }).catch(() => {});
    await settle(pf, 400);
    const r03 = { hit: await ev(pf, () => window.__dgHit), st: await smartState(pf), slot: await slot(pf) };
    await ev(pf, () => { window.__onDigest = null; });
    await shot(pf, 'f54c03-changed-after-evidence-desktop.png', true);
    ok('[F54C-03／I32／CUI-26／CUI-33] 確認後重算：讀取學習證據之後 (內容指紋等待期間) 學習紀錄改變 → 不以舊權杖開始，回到預覽並請重新確認',
      cold && pv03.kind && r03.hit === 1 && !r03.slot.id && r03.st && r03.st.phase === 'preview' && r03.st.changed,
      JSON.stringify({ cold, hit: r03.hit, started: r03.slot.id ? r03.slot.n : null, phase: r03.st && r03.st.phase, changed: r03.st && r03.st.changed }));
    let ok03 = null;
    if (r03.st && r03.st.phase === 'preview' && r03.st.confirm) { await confirmSmart(pf); ok03 = await slot(pf); }
    ok('[F54C-03] 狀態穩定後再按確認 → 開始 (同一份已核對的預覽)', ok03 && ok03.id && ok03.mode === 'custom' && ok03.types.join() === 'spelling', JSON.stringify(ok03 && { n: ok03.n, types: ok03.types }));
    await clearDraft(pf);
    /* 計算期間另一個分頁開始了測驗 → 不覆蓋 (沒有新的同意) */
    {
      const p3 = await newPage(ctxF); await boot(p3);
      await openSetup(pf, SPL); await chooseSmart(pf); await previewSmart(pf);
      let C03 = null;
      await ev(pf, () => { window.__onDigest = async () => { window.__wait03 = true; await new Promise(r => { window.__go03 = r; }); }; });
      await pf.click('[data-sm="confirm"]');
      await pf.waitForFunction(() => window.__wait03 === true, null, { timeout: 30000 }).catch(() => {});
      C03 = await makeDraft(p3, SIZE20);
      await ev(pf, () => window.__go03 && window.__go03());
      const o03 = await outcome(pf, 30000);
      const m03 = o03.modal;
      if (/還有一份未完成的測驗/.test(m03)) await pf.click('.modal-actions .btn:not(.danger-solid)');
      await closeModals(pf);
      const s03 = await slot(pf);
      ok('[F54C-03／F54C-02／CUI-36] 智慧選題計算期間另一個分頁開始了測驗 → 不開始、不覆蓋 (說明原因或重新徵求同意)', C03 && s03.raw === C03.raw && !o03.card, JSON.stringify({ other: C03 && C03.id, now: s03.id, modal: m03.slice(0, 80) }));
      await ev(pf, () => { window.__onDigest = null; window.__wait03 = false; });
      await p3.close();
      await clearDraft(pf);
    }
    if (cold) await setReviews(pf, [cold.qid], null);

    /* ---------- F54C-04：交接分類與確認綁定 (H2-N5／N6／N7／N9／N10／N11、CUI-49／51／52／53／55) ---------- */
    const res04 = [];
    for (const [k, payload] of [['types: []', { ...baseF, types: [] }], ['types: null', { ...baseF, types: null }], ['types: "spelling"', { ...baseF, types: 'spelling' }], ['只有確認編號', { ...baseF, intent: 'h2-0123456789abcdef01234567' }]]) {
      await home(pf);
      await queue(pf, payload);
      const r = await afterQueue(pf); await closeModals(pf);
      res04.push({ k, refused: r.refused, started: r.draft ? r.draft.mode : null });
      if (r.draft) await clearDraft(pf);
    }
    ok('[F54C-04／H2-N5／H2-N7／CUI-52] 明確空題型、null、非陣列、只有確認編號 → 不開始、不改走學習計畫 (請重新選擇並確認)', res04.every(x => x.refused && !x.started), JSON.stringify(res04));
    await home(pf);
    const c04s = await confirmTypes(pf, { senseIds: PK.pick, types: ['word-choice', 'spelling'], size: PK.pick.length });
    await queue(pf, { ...baseF, types: c04s.res.types, intent: c04s.res.intent, source: 'e2e-other-source' });
    const r04s = await afterQueue(pf); await closeModals(pf);
    if (r04s.draft) await clearDraft(pf);
    ok('[F54C-04／H2-N11] 確認的來源與交接來源不同 → 不開始', r04s.refused && !r04s.draft, JSON.stringify({ source: c04s.res.source, refused: r04s.refused, started: !!r04s.draft }));
    await home(pf);
    const c04a = await confirmTypes(pf, { senseIds: PK.pick, types: ['word-choice', 'spelling'], size: PK.pick.length });
    await confirmTypes(pf, { senseIds: PK.pick, types: ['word-choice', 'spelling'], size: PK.pick.length });
    await queue(pf, { ...baseF, types: c04a.res.types, intent: c04a.res.intent, source: c04a.res.source });
    const r04a = await afterQueue(pf); await closeModals(pf);
    if (r04a.draft) await clearDraft(pf);
    ok('[F54C-04／H2-N11] 之後又確認了一次：較早的確認 (舊 callback) 不能開始', r04a.refused && !r04a.draft, JSON.stringify({ refused: r04a.refused, started: !!r04a.draft }));
    await home(pf);
    const c04n = await confirmTypes(pf, { senseIds: PK.pick, types: ['word-choice', 'spelling'], size: PK.pick.length });
    await ev(pf, () => { location.hash = '#/my'; }); await settle(pf, 600);
    await queue(pf, { ...baseF, types: c04n.res.types, intent: c04n.res.intent, source: c04n.res.source });
    const r04n = await afterQueue(pf); await closeModals(pf);
    if (r04n.draft) await clearDraft(pf);
    ok('[F54C-04／H2-N11／CUI-55] 確認後離開 (返回或切到其他頁面) 再交接 → 不開始', r04n.refused && !r04n.draft, JSON.stringify({ refused: r04n.refused, started: !!r04n.draft }));

    /* ---------- F54C-05：標示為自選題型練習 (H2-N12、CUI-57) ---------- */
    await home(pf);
    const c05 = await confirmTypes(pf, { senseIds: PK.pick, types: ['word-choice', 'spelling'], size: PK.pick.length });
    await queue(pf, { ...baseF, types: c05.res.types, intent: c05.res.intent, source: c05.res.source });
    const r05 = await afterQueue(pf);
    const lab = { draft: r05.draft && r05.draft.label, mode: r05.draft && r05.draft.mode };
    if (r05.draft) {
      await pf.click('[data-qz="exit"]'); await pf.waitForSelector('[data-qa="start"]', { timeout: 20000 }); await settle(pf);
      lab.resume = await ev(pf, () => (document.querySelector('.qz-resume') || {}).innerText || '');
      await pf.click('[data-qa="resume"]'); await pf.waitForSelector('.qz-card', { timeout: 20000 });
      await pf.click('[data-qz="submit-early"]'); await pf.waitForSelector('.modal', { timeout: 5000 }).catch(() => {});
      if (await pf.locator('.modal').count()) await pf.click('.modal-actions .btn.primary');
      await pf.waitForSelector('.qz-result', { timeout: 20000 }); await settle(pf);
      lab.result = await ev(pf, () => (document.querySelector('.qz-result .page-desc') || {}).innerText || '');
      await shot(pf, 'f54c05-result-label-desktop.png');
      await pf.goto(BASE + '#/quiz?tab=history'); await pf.waitForSelector('.qz-hist-item', { timeout: 20000 }); await settle(pf);
      lab.history = await ev(pf, () => (document.querySelector('.qz-hist-item .qz-hist-desc') || {}).innerText || '');
    }
    const bad05 = /學習計畫測驗|錯題重測/;
    ok('[F54C-05／H2-N12／CUI-57] 自選題型交接開始後，作答中 (繼續作答卡)、結果頁、測驗紀錄都標示「自選題型練習」(不是學習計畫或錯題重測)',
      lab.mode === 'custom' && /^自選題型練習/.test(lab.draft || '') && /自選題型練習/.test(lab.resume || '') && /自選題型練習/.test(lab.result || '') && /自選題型練習/.test(lab.history || '') && ![lab.draft, lab.resume, lab.result, lab.history].some(x => bad05.test(x || '')),
      JSON.stringify(lab));
    await home(pf);
    const c05b = await confirmTypes(pf, { senseIds: PK.pick, types: ['word-choice', 'spelling'], size: PK.pick.length });
    const { label: _drop, ...noLabel } = baseF;
    await queue(pf, { ...noLabel, types: c05b.res.types, intent: c05b.res.intent, source: c05b.res.source });
    const r05b = await afterQueue(pf);
    ok('[F54C-05／H2-N12] 交接沒有名稱時：標示「自選題型練習」(不是「學習計畫測驗」)', r05b.draft && r05b.draft.label === '自選題型練習', JSON.stringify(r05b.draft && r05b.draft.label));
    await clearDraft(pf);
    /* ---------- F54C-06：智慧選題結果頁摘要，配對題部分作答只計有效作答的 pair (UI54-03、CUI-38) ---------- */
    await openSetup(pf, { mode: 'custom', types: ['matching'], years: [1], size: 10 });
    await chooseSmart(pf);
    const pm06 = await previewSmart(pf);
    const r06 = { kind: pm06.kind, k: pm06.k };
    if (['ready', 'short'].includes(pm06.kind)) {
      await confirmSmart(pf);
      r06.q0 = await ev(pf, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); const q = d && d.questions[d.cur]; return q ? { id: d.attemptId, type: q.type, n: d.questions.length, pairs: (q.pairs || []).length } : null; }, M);
      if (r06.q0 && r06.q0.type === 'matching') {
        await pf.click('[data-mw="0"]'); await pf.click('[data-mm="0"]'); await settle(pf, 400);
        r06.value = await ev(pf, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); return d.answers[d.cur].value; }, M);
        await pf.click('[data-qz="submit-early"]'); await pf.waitForSelector('.modal', { timeout: 5000 }).catch(() => {});
        if (await pf.locator('.modal').count()) await pf.click('.modal-actions .btn.primary');
        await pf.waitForSelector('.qz-result', { timeout: 20000 }); await settle(pf);
        await pf.click('[data-sm-result] summary').catch(() => {}); await settle(pf, 200);
        r06.summary = await ev(pf, () => { const d = document.querySelector('[data-sm-result]'); return d ? d.innerText.replace(/\s+/g, ' ') : null; });
        r06.formal = await ev(pf, async ({ M, id }) => { const a = (await import(M + 'quiz/qstore.js')).getAttempt(id); return a ? { value: a.answers[0].value, graded: a.graded[0] } : null; }, { M, id: r06.q0.id });
        await shot(pf, 'f54c06-matching-partial-summary-desktop.png');
      }
    }
    ok('[F54C-06／UI54-03／CUI-38] 智慧選題配對題只作答 1 組 ([x,null,null,null]) 後交卷：結果頁「實際有效作答 1 個字義」(與正式計分逐 pair 相同，不是 4)',
      !!r06.q0 && r06.q0.type === 'matching' && Array.isArray(r06.value) && r06.value.filter(v => v !== null && v !== undefined).length === 1 && /實際有效作答 1 個字義/.test(r06.summary || ''), JSON.stringify(r06).slice(0, 400));
    ok('[B15／B16] Final Hardening 分頁：沒有頁面錯誤、沒有外部請求', !pf.errs.filter(e => !/blocked by e2e|fetch|ERR_|NetworkError/i.test(e)).length && !pf.ext.length, pf.errs.slice(0, 3).join(' | '));
    await ctxF.close();
  }

  /* ============ 12. 結果頁「重做同份測驗」「錯題重測」：已有未完成的測驗時 (Howard 2026-12-17 19:56 台北指示，基準 5e4fe78；--only retake)
     兩個入口都沿用一般開始的放棄確認 (「還有一份未完成的測驗」) 與開始邊界草稿槽核對 (start-guard.draftGate)：
     - 取消 → 留在結果頁，未完成的測驗原樣保留 (答案與進度可續答)
     - 等待期間 (詢問對話框、題目可用性核對、部分不符合資格的說明) 另一個分頁接手或更新了那份測驗 → 不開始、說明原因，保留最新內容
     - 只有學生同意且核對通過才建立新測驗 (取代未完成的那一份)；沒有未完成的測驗時照常直接開始
     真實畫面 (正式 quiz.js／results.js／runner)；另一個分頁＝同一瀏覽器環境的第二個分頁 (共用 localStorage／IndexedDB)。
     掛勾只用瀏覽器原生 API (不改產品程式)：Web Crypto 內容指紋計算時呼叫測試端，讓另一個分頁在「確認後的等待期間」更新測驗。 */
  if (!ONLY || ONLY === 'retake') {
    const LSK = 'vocab6000Lab.quiz.draft.v1';
    const ATT = { mode: 'custom', types: ['cloze-choice'], years: [1], size: 10 };                 // 結果頁來源：全部是混合測驗開放的題型
    const ATT2 = { mode: 'custom', types: ['cloze-choice', 'word-choice'], years: [1], size: 10 };  // 含程式組題 (內容指紋) 及不列入錯題重測的題型
    const DR = { mode: 'custom', types: ['cloze-choice'], years: [2], size: 10 };                  // 未完成的測驗
    const ctxR = await newContext(browser);
    await ctxR.addInitScript(() => {
      const dg = crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest = async (...a) => { const f = window.__onDigest; if (typeof f === 'function') { window.__onDigest = null; await f(); } return dg(...a); };
    });
    const pr = await newPage(ctxR); await boot(pr);
    const pt = await newPage(ctxR); await boot(pt);          // 另一個分頁
    const rs = p => ev(p, k => {
      const raw = localStorage.getItem(k); const l = raw ? JSON.parse(raw) : null;
      return { raw, id: l && l.attemptId, rev: l && l.rev, owner: l && l.owner, label: l && l.label, retakeOf: l && l.retakeOf, mode: l && l.config.mode, n: l ? l.questions.length : 0, cur: l ? l.cur : null, answered: l ? l.answers.filter(a => a && a.value !== null && a.value !== undefined).length : 0 };
    }, LSK);
    const card = p => ev(p, () => !!document.querySelector('.qz-card'));
    async function answerOne(p) {
      await p.click('.qz-card [data-opt="0"]'); await settle(p, 150);
      if (await p.locator('[data-qz="check"]:not([disabled])').count()) await p.click('[data-qz="check"]');
      await p.waitForSelector('[data-qz="next"]', { timeout: 10000 }); await settle(p, 200);
      await p.click('[data-qz="next"]'); await settle(p, 300);
    }
    async function exitRun(p) { await p.click('[data-qz="exit"]'); await p.waitForSelector('[data-qa="start"]', { timeout: 20000 }); await settle(p); }
    /* 以正式畫面完成一份測驗 (作答 1 題後提早交卷)：回傳測驗紀錄編號 */
    async function makeAttempt(p, cfg) {
      await clearDraft(p);
      await openSetup(p, cfg);
      await p.click('[data-qa="start"]');
      await p.waitForSelector('.qz-card', { timeout: 30000 });
      await answerOne(p);
      await p.click('[data-qz="submit-early"]'); await p.waitForSelector('.modal', { timeout: 5000 }).catch(() => {});
      if (await p.locator('.modal').count()) await p.click('.modal-actions .btn.primary');
      await p.waitForSelector('.qz-result', { timeout: 20000 }); await settle(p);
      return ev(p, () => decodeURIComponent((location.hash.match(/result=([^&]+)/) || [])[1] || ''));
    }
    /* 以正式畫面建立一份未完成的測驗 (作答 1 題、到第 2 題後離開) */
    async function makeDraftR(p) {
      await clearDraft(p);
      await openSetup(p, DR);
      await p.click('[data-qa="start"]');
      await p.waitForSelector('.qz-card', { timeout: 30000 });
      await answerOne(p);
      await exitRun(p);
      return rs(p);
    }
    async function openResult(p, id) {
      await p.goto(BASE + '#/'); await settle(p, 200);
      await p.goto(BASE + '#/quiz?result=' + encodeURIComponent(id));
      await p.waitForSelector('.qz-result', { timeout: 20000 }); await settle(p);
    }
    /* 回到測驗頁按「繼續作答」：回傳作答畫面中的測驗 (編號、目前題號、已作答題數) */
    async function resumeAt(p) {
      await p.goto(BASE + '#/'); await settle(p, 200);
      await p.goto(BASE + '#/quiz');
      if (!(await p.waitForSelector('[data-qa="resume"]', { timeout: 20000 }).catch(() => null))) return null;
      await p.click('[data-qa="resume"]');
      if (!(await p.waitForSelector('.qz-card', { timeout: 20000 }).catch(() => null))) return null;
      await settle(p, 300);
      const r = await ev(p, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); return d ? { id: d.attemptId, cur: d.cur, answered: d.answers.filter(a => a && a.value !== null && a.value !== undefined).length } : null; }, M);
      await exitRun(p);
      return r;
    }
    /* 另一個分頁：接手未完成的測驗、再作答 1 題後離開 */
    async function otherTabUpdate() {
      await pt.goto(BASE + '#/'); await settle(pt, 200);
      await pt.goto(BASE + '#/quiz'); await pt.waitForSelector('[data-qa="resume"]', { timeout: 20000 });
      await pt.click('[data-qa="resume"]'); await pt.waitForSelector('.qz-card', { timeout: 20000 }); await settle(pt, 300);
      await answerOne(pt);
      await exitRun(pt);
      return rs(pt);
    }
    await pr.exposeFunction('__e2eOtherTab', async () => { info.retakeOther = await otherTabUpdate(); return true; });
    /* 按下入口後：等到詢問對話框、作答畫面或其他對話框 */
    async function press(p, sel) {
      await p.click(sel);
      await p.waitForFunction(() => !!document.querySelector('.modal') || !!document.querySelector('.qz-card'), null, { timeout: 20000 }).catch(() => {});
      await settle(p, 250);
      return { modal: await modalText(p), card: await card(p) };
    }
    const DISCARD = /還有一份未完成的測驗/;
    /* 結果：開始了新測驗，或出現「沒有開始新的測驗」 */
    async function afterConsent(p) {
      await p.click('.modal-actions .btn.danger-solid');
      await p.waitForFunction(() => !!document.querySelector('.qz-card') || /沒有開始新的測驗|不符合重測資格/.test([...document.querySelectorAll('.modal')].map(m => m.innerText).join('\n')), null, { timeout: 30000 }).catch(() => {});
      await settle(p, 300);
      return { modal: await modalText(p), card: await card(p), slot: await rs(p) };
    }
    async function reset(p) { await closeModals(p); if (await card(p)) await exitRun(p); }

    const AID = await makeAttempt(pr, ATT);
    const AID2 = await makeAttempt(pr, ATT2);
    info.retakeAttempts = { AID, AID2 };
    const ENTRIES = [
      { k: 'retake', sel: '[data-res="retake"]', name: '重做同份測驗', label: /^重做：/ },
      { k: 'retest', sel: '[data-res="retest-wrong"]', name: '錯題重測', label: /^錯題重測：/ },
    ];
    for (const E of ENTRIES) {
      /* (1) 取消：留在結果頁，原測驗原樣保留，可繼續作答 (答案與進度相同) */
      const A = await makeDraftR(pr);
      await openResult(pr, AID);
      const o1 = await press(pr, E.sel);
      if (E.k === 'retake') await shot(pr, 'retake-discard-ask-desktop.png');
      if (DISCARD.test(o1.modal)) { await pr.click('.modal-actions .btn:not(.danger-solid)'); await settle(pr, 600); }
      const s1 = await rs(pr);
      const stay1 = await ev(pr, () => !!document.querySelector('.qz-result') && !document.querySelector('.qz-card') && !document.querySelector('.modal'));
      await reset(pr);
      const r1 = s1.id === A.id ? await resumeAt(pr) : null;
      ok(`[結果頁／${E.name}] 已有未完成的測驗：先詢問是否放棄；按「取消」→ 留在結果頁、未完成的測驗原樣保留 (localStorage 原文相同)，回到測驗頁可繼續作答 (答案與進度相同)`,
        A.id && A.answered === 1 && A.cur === 1 && DISCARD.test(o1.modal) && !o1.card && stay1 && s1.raw === A.raw && r1 && r1.id === A.id && r1.answered === A.answered && r1.cur === A.cur,
        JSON.stringify({ asked: DISCARD.test(o1.modal), startedAtOnce: o1.card, stay: stay1, same: s1.raw === A.raw, old: [A.id, A.answered, A.cur], now: [s1.id, s1.answered, s1.cur, s1.label], resumed: r1 }));

      /* (2) 其他分頁更新 (詢問對話框期間)：另一個分頁接手並多答 1 題 → 同意後不開始、說明原因，保留最新內容 */
      let A2 = await rs(pr);
      if (!A2.id || A2.id === null) A2 = await makeDraftR(pr);
      await openResult(pr, AID);
      const o2 = await press(pr, E.sel);
      let U = null, o2b = { modal: '', card: o2.card, slot: await rs(pr) };
      if (DISCARD.test(o2.modal)) {
        U = await otherTabUpdate();
        o2b = await afterConsent(pr);
        if (E.k === 'retake') await shot(pr, 'retake-other-tab-stop-desktop.png');
      }
      await reset(pr);
      const r2 = await resumeAt(pr);
      ok(`[結果頁／${E.name}] 詢問期間另一個分頁接手並繼續作答 (多答 1 題) → 同意後不開始、說明原因 (「沒有開始新的測驗」)，保留另一個分頁的最新內容 (可從最新進度繼續)`,
        DISCARD.test(o2.modal) && U && U.id === A2.id && U.answered === A2.answered + 1 && U.rev > A2.rev && !o2b.card && /沒有開始新的測驗/.test(o2b.modal) && o2b.slot.raw === U.raw && r2 && r2.id === U.id && r2.answered === U.answered && r2.cur === U.cur,
        JSON.stringify({ asked: DISCARD.test(o2.modal), startedAtOnce: o2.card, old: [A2.id, A2.rev, A2.answered], other: U && [U.id, U.rev, U.answered], now: [o2b.slot.id, o2b.slot.rev, o2b.slot.answered], modal: o2b.modal.slice(0, 90), resumed: r2 }));

      /* (3) 同意：核對通過才建立新測驗 (取代未完成的那一份；重新整理後也不會回到舊測驗) */
      let A3 = await rs(pr);
      if (!A3.id) A3 = await makeDraftR(pr);
      await openResult(pr, AID);
      if (E.k === 'retake' && SHOTS) await pr.setViewportSize({ width: 390, height: 844 });
      const o3 = await press(pr, E.sel);
      if (E.k === 'retake') await shot(pr, 'retake-discard-ask-mobile.png');
      if (E.k === 'retake' && SHOTS) await pr.setViewportSize({ width: 1280, height: 900 });
      let o3b = { modal: '', card: o3.card, slot: await rs(pr) };
      if (DISCARD.test(o3.modal)) o3b = await afterConsent(pr);
      let re3 = null;
      if (o3b.card) {
        await pr.reload(); await pr.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await settle(pr, 500);
        re3 = await ev(pr, async M => { const d = await (await import(M + 'quiz/qstore.js')).loadDraft(); return d && d.attemptId; }, M);
      }
      ok(`[結果頁／${E.name}] 同意放棄且開始前核對通過 → 才建立新測驗 (${E.name}，取代未完成的那一份；重新整理後是新測驗，不會回到舊測驗)`,
        DISCARD.test(o3.modal) && !o3.card && o3b.card && o3b.slot.id && o3b.slot.id !== A3.id && o3b.slot.retakeOf === AID && E.label.test(o3b.slot.label || '') && re3 === o3b.slot.id,
        JSON.stringify({ asked: DISCARD.test(o3.modal), startedAtOnce: o3.card, old: A3.id, neu: [o3b.slot.id, o3b.slot.retakeOf, o3b.slot.label, o3b.slot.mode], reloaded: re3 }));
      await clearDraft(pr);

      /* (4) 沒有未完成的測驗：照常直接開始 (不多問) */
      await openResult(pr, AID);
      const o4 = await press(pr, E.sel);
      const s4 = await rs(pr);
      ok(`[結果頁／${E.name}] 沒有未完成的測驗時照常直接開始 (不顯示放棄詢問)`, !DISCARD.test(o4.modal) && o4.card && s4.retakeOf === AID && E.label.test(s4.label || ''), JSON.stringify({ modal: o4.modal.slice(0, 60), card: o4.card, label: s4.label }));
      await reset(pr); await clearDraft(pr);
    }

    /* (5) 確認後的等待期間另一個分頁更新 (詢問已同意之後)：
       重做同份測驗：同意後核對題目可用性 (程式組題內容指紋計算) 期間；錯題重測：同意後「部分錯題不符合重測資格」說明期間 */
    {
      const A5 = await makeDraftR(pr);
      await openResult(pr, AID2);
      const o5 = await press(pr, '[data-res="retake"]');
      let o5b = { modal: '', card: o5.card, slot: await rs(pr) }, hooked = false;
      info.retakeOther = null;
      if (DISCARD.test(o5.modal)) {
        await ev(pr, () => { window.__onDigest = () => window.__e2eOtherTab(); });
        o5b = await afterConsent(pr);
        hooked = await ev(pr, () => window.__onDigest === null);
      }
      const U5 = info.retakeOther;
      await ev(pr, () => { window.__onDigest = null; });
      await reset(pr);
      ok('[結果頁／重做同份測驗] 同意放棄後、核對題目可用性 (內容指紋) 期間另一個分頁接手並繼續作答 → 不開始，保留最新內容',
        DISCARD.test(o5.modal) && hooked && U5 && U5.id === A5.id && U5.answered === A5.answered + 1 && !o5b.card && /沒有開始新的測驗/.test(o5b.modal) && o5b.slot.raw === U5.raw,
        JSON.stringify({ asked: DISCARD.test(o5.modal), startedAtOnce: o5.card, hooked, old: [A5.id, A5.rev, A5.answered], other: U5 && [U5.id, U5.rev, U5.answered], now: [o5b.slot.id, o5b.slot.rev], modal: o5b.modal.slice(0, 90) }));

      const A6 = await rs(pr);
      await openResult(pr, AID2);
      const o6 = await press(pr, '[data-res="retest-wrong"]');
      let o6b = { modal: '', card: o6.card, slot: await rs(pr) }, U6 = null, partial = false;
      if (DISCARD.test(o6.modal)) {
        o6b = await afterConsent(pr);
        partial = /部分錯題不符合重測資格/.test(o6b.modal);
        if (partial) {
          U6 = await otherTabUpdate();
          await pr.click('.modal-actions .btn.primary');
          await pr.waitForFunction(() => !!document.querySelector('.qz-card') || /沒有開始新的測驗/.test([...document.querySelectorAll('.modal')].map(m => m.innerText).join('\n')), null, { timeout: 30000 }).catch(() => {});
          await settle(pr, 300);
          o6b = { modal: await modalText(pr), card: await card(pr), slot: await rs(pr) };
        }
      }
      await reset(pr);
      ok('[結果頁／錯題重測] 同意放棄後、「部分錯題不符合重測資格」說明期間另一個分頁接手並繼續作答 → 按開始也不開始，保留最新內容',
        DISCARD.test(o6.modal) && partial && U6 && U6.id === A6.id && U6.answered === A6.answered + 1 && !o6b.card && /沒有開始新的測驗/.test(o6b.modal) && o6b.slot.raw === U6.raw,
        JSON.stringify({ asked: DISCARD.test(o6.modal), startedAtOnce: o6.card, partial, old: [A6.id, A6.rev, A6.answered], other: U6 && [U6.id, U6.rev, U6.answered], now: [o6b.slot.id, o6b.slot.rev], modal: o6b.modal.slice(0, 90) }));
    }

    /* (6) 測驗紀錄分頁的「重做同份測驗」也是同一個入口：先詢問，取消保留 */
    {
      const A7 = await rs(pr).then(s => (s.id ? s : makeDraftR(pr)));
      await pr.goto(BASE + '#/'); await settle(pr, 200);
      await pr.goto(BASE + '#/quiz?tab=history'); await pr.waitForSelector('[data-qa="h-retake"]', { timeout: 20000 }); await settle(pr);
      const o7 = await press(pr, '[data-qa="h-retake"]');
      if (DISCARD.test(o7.modal)) { await pr.click('.modal-actions .btn:not(.danger-solid)'); await settle(pr, 600); }
      const s7 = await rs(pr);
      await reset(pr);
      ok('[測驗紀錄／重做同份測驗] 已有未完成的測驗：先詢問；取消 → 未完成的測驗原樣保留', DISCARD.test(o7.modal) && !o7.card && s7.raw === A7.raw, JSON.stringify({ asked: DISCARD.test(o7.modal), startedAtOnce: o7.card, same: s7.raw === A7.raw }));
    }
    ok('[B15／B16] 結果頁重做／錯題重測分頁：沒有頁面錯誤、沒有外部請求', !pr.errs.length && !pt.errs.length && !pr.ext.length && !pt.ext.length, [...pr.errs, ...pt.errs].slice(0, 3).join(' | '));
    await ctxR.close();
  }

  /* ============ 11. R-1 複驗 (a415d5d HOLD)：暖預覽等待期間其他分頁交卷／紀錄改變 ============
     A、B 兩個分頁 (同一個網站資料)。題庫請求以 route 暫停，讓 B 在 A 計算期間交卷；核對 A 的分析時間 (data-sm-asof)、
     正式 5.3 證據是否納入 B 剛同步的作答列、取消及較舊回應延遲返回、確認前紀錄改變時保留原草稿並請學生再確認。 */
  if (!ONLY || ONLY === 'warm') {
    const cW = await newContext(browser);
    const pb = await newPage(cW); const pa = await newPage(cW);
    await boot(pb); await boot(pa);
    const WCFG = { mode: 'custom', years: [1], types: ['cloze-choice'], size: 10 };
    const asOfW = pg => ev(pg, () => { const s = document.querySelector('.qz-smart'); return s ? Number(s.dataset.smAsof) : null; });
    const verW = pg => ev(pg, async M => (await import(M + 'analytics/engine.js')).getVersion(), M);
    const rowsIn = (pg, id, asOf) => ev(pg, async ({ M, id, asOf }) => (await import(M + 'analytics/live53.js')).evidenceNow({ asOf }).rows.filter(r => r.attemptId === id).length, { M, id, asOf });
    const memoW = pg => ev(pg, async M => (await import(M + 'analytics/live53.js')).memoInfo(), M);
    const phaseW = pg => ev(pg, () => { const s = document.querySelector('.qz-smart'); return s ? s.dataset.smPhase : null; });
    const waitPv = pg => pg.waitForFunction(() => { const s = document.querySelector('.qz-smart'); return s && ['preview', 'stopped'].includes(s.dataset.smPhase); }, null, { timeout: 60000 });
    const editW = async pg => { await pg.click('[data-sm="edit"]'); await pg.waitForSelector('[data-qa="start"][data-smart="1"]', { timeout: 10000 }); await settle(pg, 200); };
    const cancelW = async pg => { await pg.click('[data-sm="cancel"]'); await pg.waitForSelector('[data-qa="start"]', { timeout: 10000 }); await settle(pg, 200); };
    const startPv = async pg => { await pg.click('[data-qa="start"]'); await waitPv(pg); await settle(pg, 150); };
    const ensureSmart = async pg => { if (!(await setupState(pg)).smartBtn) await chooseSmart(pg); };
    async function hold(pg, glob) {
      let seen, go; const s = new Promise(r => { seen = r; }); const g = new Promise(r => { go = r; });
      await pg.route(glob, async route => { seen(); await g; await route.continue(); });
      const t = setTimeout(go, 60000);
      return { seen: Promise.race([s, new Promise((_, rej) => setTimeout(() => rej(new Error('題庫請求沒有出現：' + glob)), 15000))]), release: () => { clearTimeout(t); go(); }, off: () => pg.unroute(glob) };
    }
    async function bStart(pg) {
      await openSetup(pg, WCFG);
      await pg.click('[data-qa="start"]'); await pg.waitForSelector('.qz-card', { timeout: 30000 });
      await pg.click('.qz-card [data-opt="0"]'); await settle(pg, 150);
      if (await pg.locator('[data-qz="check"]:not([disabled])').count()) await pg.click('[data-qz="check"]');
      await settle(pg, 200);
    }
    async function bSubmit(pg) {
      await pg.click('[data-qz="submit-early"]'); await pg.waitForSelector('.modal', { timeout: 5000 }).catch(() => {});
      if (await pg.locator('.modal').count()) await pg.click('.modal-actions .btn.primary');
      await pg.waitForSelector('.qz-result', { timeout: 20000 }); await settle(pg);
      return ev(pg, () => decodeURIComponent((location.hash.match(/result=([^&]+)/) || [])[1] || ''));
    }
    const synced = (pg, id, v) => pg.waitForFunction(async ({ M, id, v }) => {
      const [Q, E] = await Promise.all([import(M + 'quiz/qstore.js'), import(M + 'analytics/engine.js')]);
      return E.getVersion() > v && (!id || Q.allResults().some(r => r.attemptId === id));
    }, { M, id, v }, { timeout: 30000, polling: 100 });
    const bNote = (pg, k) => ev(pg, async ({ M, k }) => { const D = (await import(M + 'data.js')).getData(); const sid = D.entries[10 + k].senses[0].senseId; await (await import(M + 'quiz/qstore.js')).updateNotes({ [sid]: { note: 'R1-' + k } }); return sid; }, { M, k });
    const W = {};

    /* --- A. 暖預覽載入 Level 2 期間，B 交卷 --- */
    await bStart(pb);
    await openSetup(pa, WCFG); await chooseSmart(pa);
    await startPv(pa); const a1 = await asOfW(pa);
    await editW(pa);
    const h2 = await hold(pa, '**/data/quiz/L2/cloze-choice.json');
    await pa.click('[data-cfg="years"][data-v="2"]'); await settle(pa, 200);
    const vA = await verW(pa);
    await pa.click('[data-qa="start"]');
    await h2.seen;
    const loadA = { phase: await phaseW(pa), asOf: await asOfW(pa) };
    const idA = await bSubmit(pb);
    await synced(pa, idA, vA);
    h2.release(); await waitPv(pa); await settle(pa, 150); await h2.off();
    const a2 = await asOfW(pa);
    const subA = await ev(pa, async ({ M, id }) => { const rs = (await import(M + 'quiz/qstore.js')).allResults().filter(r => r.attemptId === id); return { n: rs.length, max: Math.max(...rs.map(r => r.at)) }; }, { M, id: idA });
    const rowsA2 = await rowsIn(pa, idA, a2);
    W.A = { a1, loadA, a2, subA, rowsA2 };
    ok('[R-1 複驗 A] 暖預覽等待題庫載入期間其他分頁交卷：舊的分析時間失效，以新的快照及現在時間重新預覽；剛同步的作答列全部納入正式 5.3 證據',
      loadA.phase === 'loading' && subA.n === 10 && a2 > a1 && a2 >= subA.max && rowsA2 === subA.n, JSON.stringify(W.A));
    await editW(pa);
    const mA = await memoW(pa);
    await startPv(pa);
    const a3 = await asOfW(pa); const mA2 = await memoW(pa); const rowsA3 = await rowsIn(pa, idA, a3);
    W.A.next = { a3, mA, mA2, rowsA3 };
    ok('[R-1 複驗 A] 之後紀錄沒有改變時再次預覽：沿用新的分析時間，5.3 診斷快取命中 (暖預覽重用仍有效)，納入的作答列不變',
      a3 === a2 && mA2.size === mA.size && mA2.version === mA.version && rowsA3 === subA.n, JSON.stringify(W.A.next));
    await pa.click('[data-sm="confirm"]');
    await pa.waitForFunction(() => !!document.querySelector('.qz-card') || !!document.querySelector('.modal') || !!document.querySelector('[data-sm-changed]'), null, { timeout: 60000 });
    const openA = await ev(pa, () => ({ card: !!document.querySelector('.qz-card'), modal: !!document.querySelector('.modal'), changed: !!document.querySelector('[data-sm-changed]') }));
    const dA = await peekDraft(pa);
    ok('[R-1 複驗 A] 確認並開始：以完整納入新紀錄的預覽開卷 (10 題)', openA.card && dA && dA.n === 10, JSON.stringify({ openA, n: dA && dA.n }));
    await clearDraft(pa);

    /* --- B. 對照：計算期間取消，B 交卷後舊請求才回來 → 不更新快取；下一次預覽用現在時間 --- */
    await bStart(pb);
    await openSetup(pa, WCFG); await ensureSmart(pa);
    await startPv(pa); const b1 = await asOfW(pa);
    await editW(pa);
    const h3 = await hold(pa, '**/data/quiz/L3/cloze-choice.json');
    await pa.click('[data-cfg="years"][data-v="3"]'); await settle(pa, 200);
    const vB = await verW(pa);
    await pa.click('[data-qa="start"]');
    await h3.seen;
    await cancelW(pa);
    const idB = await bSubmit(pb);
    await synced(pa, idB, vB);
    h3.release(); await settle(pa, 2500); await h3.off();
    const ghostB = await ev(pa, () => !!document.querySelector('.qz-smart'));
    await ensureSmart(pa);
    await startPv(pa);
    const b2 = await asOfW(pa); const rowsB2 = await rowsIn(pa, idB, b2);
    W.B = { b1, b2, rowsB2, ghostB };
    ok('[R-1 複驗 B] 計算中取消、其他分頁交卷後舊請求才返回：舊請求不更新快取也不顯示；下一次預覽用現在時間並納入新作答列',
      !ghostB && b2 > b1 && rowsB2 === 10, JSON.stringify(W.B));
    await cancelW(pa);

    /* --- C. 對照：較舊的請求延遲返回 (較新的請求已完成) → 快取保留較新的分析時間 --- */
    await ensureSmart(pa);
    await startPv(pa); const c1 = await asOfW(pa);
    await editW(pa);
    const h4 = await hold(pa, '**/data/quiz/L4/cloze-choice.json');
    await pa.click('[data-cfg="years"][data-v="4"]'); await settle(pa, 200);
    await pa.click('[data-qa="start"]');
    await h4.seen;
    await cancelW(pa);
    const vC = await verW(pa);
    await bNote(pb, 1);
    await synced(pa, null, vC);
    await pa.click('[data-cfg="years"][data-v="4"]'); await settle(pa, 200);
    await ensureSmart(pa);
    await startPv(pa); const c2 = await asOfW(pa);
    await cancelW(pa);
    h4.release(); await settle(pa, 2500); await h4.off();
    await ensureSmart(pa);
    await startPv(pa); const c3 = await asOfW(pa);
    W.C = { c1, c2, c3 };
    ok('[R-1 複驗 C] 較舊的預覽請求在較新的請求完成後才返回：不覆寫快取；下一次預覽沿用較新請求的分析時間', c2 > c1 && c3 === c2, JSON.stringify(W.C));
    await cancelW(pa);

    /* --- D. 預覽之後其他分頁改變紀錄，再按確認：保留原未完成測驗，以現在時間重新預覽並請學生再確認 --- */
    await clearDraft(pb); await clearDraft(pa);
    await openSetup(pa, WCFG);
    await pa.click('[data-qa="start"]'); await pa.waitForSelector('.qz-card', { timeout: 30000 });
    await pa.click('[data-qz="exit"]'); await pa.waitForSelector('[data-qa="start"]', { timeout: 20000 }); await settle(pa);
    const d0 = await peekDraft(pa);
    await ensureSmart(pa);
    await startPv(pa); const e1 = await asOfW(pa);
    const vD = await verW(pa);
    await bNote(pb, 2);
    await synced(pa, null, vD);
    await pa.click('[data-sm="confirm"]');
    await pa.waitForSelector('.modal', { timeout: 10000 });
    await pa.click('.modal-actions .btn.danger-solid');
    await pa.waitForFunction(() => !!document.querySelector('.qz-card') || (document.querySelector('.qz-smart') && ['preview', 'stopped'].includes(document.querySelector('.qz-smart').dataset.smPhase) && !!document.querySelector('[data-sm-changed]')), null, { timeout: 60000 });
    await settle(pa, 200);
    const stD = await ev(pa, () => ({ card: !!document.querySelector('.qz-card'), changed: !!document.querySelector('[data-sm-changed]') }));
    const e2 = await asOfW(pa); const d1 = await peekDraft(pa);
    W.D = { d0: d0 && d0.id, d1: d1 && d1.id, e1, e2, stD };
    ok('[R-1 複驗 D] 預覽之後其他分頁改變學習紀錄再按確認：不開卷，原未完成測驗保留，以現在時間重新預覽並請學生再確認',
      !!d0 && !stD.card && stD.changed && d1 && d1.id === d0.id && e2 > e1, JSON.stringify(W.D));
    await pa.click('[data-sm="confirm"]');
    if (await pa.waitForSelector('.modal', { timeout: 5000 }).catch(() => null)) await pa.click('.modal-actions .btn.danger-solid');
    await pa.waitForSelector('.qz-card', { timeout: 60000 }); await settle(pa, 200);
    const d2 = await peekDraft(pa);
    ok('[R-1 複驗 D] 再次確認 (紀錄沒有再改變)：同意後才以新的預覽開卷，取代原未完成測驗', d2 && d2.id !== d0.id && d2.n === 10, JSON.stringify({ d0: d0.id, d2: d2 && d2.id }));
    await clearDraft(pa);
    info.r1Warm = W;
    ok('[R-1 複驗] 兩個分頁沒有頁面錯誤、沒有外部請求', !pa.errs.length && !pb.errs.length && !pa.ext.length && !pb.ext.length, [...pa.errs, ...pb.errs].slice(0, 3).join(' | '));
    await cW.close();
  }

  /* ============ 10. 智慧選題實機效能量測頁 (tests/perf/smart-device.html，R-1／I40) ＋ H-01 資料保護 ============
     只驗證量測頁可在本機執行、從真正畫面量測、量測前備份／還原核對一致；Headless 數字只作工程參考，不代替實機。 */
  if ((!ONLY || ONLY === 'device') && DEVICE_N > 0) {
    const cD = await newContext(browser);
    const ph = await newPage(cD);
    await boot(ph);
    /* 量測前先放入原本的學習紀錄 (正式組卷、計分、交卷：12 個字義 3 種題型)，還原後必須一致 */
    await seedRecords(ph, true);
    /* 另有進行中的單字卡練習與智慧複習 (v0.18.0 iPhone 實機還原核對不一致的情況；phase5-3 restore_sessions.mjs 重現) */
    const sess0 = await ph.evaluate(async M => {
      const D = (await import(M + 'data.js')).getData(); const F = await import(M + 'flashcards/session.js'); const R = await import(M + 'srs/session.js'); const srs = await import(M + 'srs/engine.js');
      const es = D.entries.slice(40, 46);
      for (const [i, e] of es.entries()) await srs.rate({ sid: e.senses[0].senseId, eid: e.entryId, rating: 'good', now: Date.now() - (9 - i) * 86400000, logId: 'R1S-' + i, label: 'x' });
      const fs = F.create({ mode: 'test' }, es.map(e => ({ k: e.entryId, u: 'e', e: e.entryId, s: [e.senses[0].senseId], m: 'x' })), { label: '量測前的單字卡' });
      fs.pos = 2; F.save(fs); F.flush();
      const rs = R.create('today', es.map(e => ({ sid: e.senses[0].senseId, eid: e.entryId, q: 'review' })), { label: '量測前的複習' });
      rs.pos = 1; R.save(rs, { force: true });
      await new Promise(r => setTimeout(r, 300));
      const o = await (await import(M + 'backup.js')).buildBackup();
      return { fc: !!o.flashcardSession, srsSession: !!(o.srs && o.srs.session) };
    }, M);
    await ph.waitForTimeout(1200);
    const appCanon = pg => pg.evaluate(async () => {
      const B = await import('/highschoolvocab6000/js/backup.js');
      const S = await import('/highschoolvocab6000/tests/perf/device-safety.js');
      const o = await B.buildBackup();
      return { canon: await S.sha256Hex(S.canonicalBackup(o, { dayLimit: S.localDay(Date.now()) })), results: o.quiz.results.length, attempts: o.quiz.attempts.length };
    });
    const orig = await appCanon(ph);
    const ready = pg => pg.waitForFunction(() => window.__v6kPerfHarness && window.__v6kPerfHarness.ready, null, { timeout: 30000 });
    /* 手機寬度 (390px)：量測頁不需要橫向捲動，按鈕至少 44px 高 */
    await ph.setViewportSize({ width: 390, height: 844 });
    await ph.goto(BASE + 'tests/perf/smart-device.html'); await ready(ph);
    const mob = await ph.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, small: [...document.querySelectorAll('main button, main select')].filter(b => b.getBoundingClientRect().height < 44).map(b => b.id) }));
    await shot(ph, 'r1-smart-device-mobile.png', true);
    ok('[R-1 量測頁] 手機寬度 390px：不需要橫向捲動、按鈕與選單至少 44px 高', mob.sw <= mob.iw + 1 && !mob.small.length, JSON.stringify(mob));
    await ph.setViewportSize({ width: 1280, height: 900 });
    await ph.reload(); await ready(ph);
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
    ok('[R-1 量測頁] 從真正畫面量測 3 個情境 (自選 50、混合 200、弱點 50)：冷預覽、暖預覽 (同設定)、確認並開始各 3 次，記錄原始值、中位數、最慢；分段 (診斷／策略／組卷) 另列', !!hr && scen.length === 3 && scen.every(s => s.cold && s.cold.runs.length === 3 && s.warm && s.warm.runs.length === 3 && s.confirm && s.confirm.runs.length === 3) && hr.stages && hr.stages.strategy && hr.app.build, hr ? JSON.stringify({ verdict: hr.verdict, first: hr.first }) : logText.slice(-400));
    ok('[R-1 量測頁] 情境都能完成 (預覽可開始、確認後建立測驗)；門檻不變 (冷 ' + (CPU > 1 ? 4000 : 2000) + ' ms、暖 300 ms)，結果標示通過／未達，不自行豁免', !!hr && !hr.verdict.missing.length && hr.thresholds.warmMs === 300 && hr.thresholds.coldMs === (CPU > 1 ? 4000 : 2000) && typeof hr.verdict.pass.warm === 'boolean', hr ? JSON.stringify(hr.verdict) : '');
    /* 設定變更後暖重算 (Howard 2026-12-17 21:06 台北)：學生端設定頁實際點選正式設定按鈕 (官方級別取消 Level 6) 後再預覽，單獨記錄 */
    const wc = hr && hr.warmChanged;
    const chg = hr ? Object.values(hr.ui).flatMap(s => s.changes || []) : [];
    ok('[R-1 量測頁] 設定變更後暖重算：每個情境 3 次都在學生端設定頁實際改設定 (官方級別 Level 1～6 → 1～5) 後再預覽，原始值、中位數、最慢單獨記錄並以暖門檻 300 ms 判定',
      !!wc && scen.every(s => s.warmChanged && s.warmChanged.runs.length === 3 && s.warmChanged.runs.every(x => typeof x === 'number')) && chg.length === 9 &&
      chg.every(c => c.before.join() === '1,2,3,4,5,6' && c.after.join() === '1,2,3,4,5' && ['ready', 'short'].includes(c.kind)) &&
      wc.thresholdMs === 300 && typeof wc.pass === 'boolean' && wc.pass === (wc.medianMax <= 300 && !hr.verdict.missing.length) && /Level 6/.test(wc.change) &&
      Object.keys(wc.perScenario || {}).join() === 'S1,S2,S3' && typeof hr.verdict.pass.warmChanged === 'boolean' && hr.verdict.pass.warm === (hr.verdict.pass.warmSame && hr.verdict.pass.warmChanged && hr.verdict.pass.confirm),
      wc ? JSON.stringify({ wc: { change: wc.change, medianMax: wc.medianMax, slowest: wc.slowest, pass: wc.pass }, changes: chg.slice(0, 2) }) : (hr ? 'no warmChanged' : ''));
    ok('[R-1 量測頁] 結果記錄題庫題數 (由題庫索引計算＝28,697 題、Derived 17,707) 及作答紀錄筆數', !!hr && hr.bank && hr.bank.total === 28697 && hr.bank.derived === 17707 && hr.n === DEVICE_N, hr ? JSON.stringify({ bank: hr.bank, n: hr.n }) : '');
    /* 原始 JSON：量測後重新整理量測頁 (手機分頁被重新載入) 仍可下載上次結果 */
    await ph.reload(); await ready(ph);
    const saveOn = await ph.evaluate(() => !document.querySelector('#save').disabled);
    let j1 = null;
    if (saveOn) { const [d1] = await Promise.all([ph.waitForEvent('download', { timeout: 30000 }), ph.click('#save')]); j1 = { name: d1.suggestedFilename(), o: JSON.parse(readFileSync(await d1.path(), 'utf8')) }; }
    ok('[R-1 量測頁] 原始 JSON：量測後重新整理量測頁仍可「下載結果 JSON」(內容＝剛才的結果，含每次原始值)', !!j1 && j1.o.at === hr.at && j1.o.ui.S1.warmChanged.runs.length === 3 && /^vocab6000-smart-perf-/.test(j1.name) && /\.json$/.test(j1.name), j1 ? JSON.stringify({ name: j1.name, at: j1.o.at }) : 'save disabled after reload');
    await ph.waitForFunction(() => !document.querySelector('#restore').disabled, null, { timeout: 60000 });
    await ph.click('#restore');
    await ph.waitForFunction(() => window.__v6kPerfHarness.lastRestore || /失敗/.test(document.querySelector('#log').textContent), null, { timeout: 300000 });
    const lr = await ph.evaluate(() => window.__v6kPerfHarness.lastRestore);
    const pa = await cD.newPage(); await boot(pa);
    const back = await appCanon(pa); await pa.close();
    ok('[R-1 量測頁／H-01] 量測後還原：量測頁比對＋另開 App 獨立比對學習資料一致 (沒有留下模擬紀錄或量測用測驗)', lr && lr.verified && back.canon === orig.canon && back.results === orig.results && back.attempts === orig.attempts, JSON.stringify({ verified: lr && lr.verified, diff: lr && lr.diff, orig, back }));
    ok('[R-1 量測頁／H-01] 量測前有進行中的單字卡練習與智慧複習：還原後核對一致 (只排除 App 匯入時改寫的寫入時間)', sess0.fc && sess0.srsSession && lr && lr.verified, JSON.stringify({ sess0, verified: lr && lr.verified, diff: lr && lr.diff }));
    let j2 = null;
    if (!(await ph.evaluate(() => document.querySelector('#save').disabled))) { const [d2] = await Promise.all([ph.waitForEvent('download', { timeout: 30000 }), ph.click('#save')]); j2 = JSON.parse(readFileSync(await d2.path(), 'utf8')); }
    ok('[R-1 量測頁] 還原後下載的原始 JSON 含還原核對結果 (verified)', !!j2 && j2.at === hr.at && j2.safety && j2.safety.restore && j2.safety.restore.verified === true, j2 ? JSON.stringify(j2.safety && j2.safety.restore && { verified: j2.safety.restore.verified, diff: j2.safety.restore.diff }) : 'save disabled');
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
