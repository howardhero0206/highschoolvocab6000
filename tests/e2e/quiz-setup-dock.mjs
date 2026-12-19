#!/usr/bin/env node
/* ==========================================================================
   測驗設定頁方案 B E2E (Playwright Chromium，正式 data/)
   用法：node tests/e2e/quiz-setup-dock.mjs [--port 8822] [--out e2e-quiz-setup-dock.json] [--axe <axe.min.js>] [--shots <截圖資料夾>]
   測試：
     S01 手機：下方只浮動一條精簡列 (題數、預估時間／時間限制、開始)，固定區 ≤ 25%；完整「本次測驗」面板
         (2×2 資訊格、全寬主按鈕、單行錯題本入口) 留在頁尾、不再浮動
     S02 捲到頁尾看見完整面板時浮動列隱藏 (不可操作)，捲回設定區時再出現
     S03 題數選單：開啟、焦點在目前題數、選取即套用並關閉、焦點回到「題數」按鈕、Esc 不變更、自訂 1～上限
     S04 浮動列的開始按鈕與面板主按鈕相同：開始後題數一致
     S05 題型單行：卡片高度、題型區高度、說明文字仍在讀屏名稱內、狀態標籤 (圖示＋文字) 仍可見
     S06 分組全選／清除：只選「可用」題型、清除後至少留一種、焦點留在按鈕、不在 summary 內 (無巢狀互動元素)
     S07 題型說明對話框：13 種題型名稱與說明、Esc 關閉、焦點回到按鈕
     S08 電腦版：沒有浮動列；題數只有一組，在右側「本次測驗」開始按鈕上方；左欄標題「作答模式與時間」
     S09 跨越 900px 寬度時重繪，題數始終只有一組
     S10 版面：320／360／390／768／1280px × 淺色／深色 × 標準／特大字級：無水平溢位、浮動列不溢出且在底部導覽上方、
         主要操作 ≥ 44px；iPhone SE 尺寸 (375×548) 固定區 ≤ 26%
     S11 axe-core (critical／serious 0)：手機設定頁 (淺色／深色)、題數選單、題型說明、電腦版設定頁；沒有頁面錯誤
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8822);
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const SHOTS = args.shots ? resolve(args.shots) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
const ev = (p, fn, a) => p.evaluate(fn, a);
function axeSource() {
  const cands = [args.axe];
  try { cands.push(require.resolve('axe-core/axe.min.js')); } catch (e) { /* 未安裝 */ }
  for (const c of cands) { if (!c) continue; try { return readFileSync(c, 'utf8'); } catch (e) { /* 下一個 */ } }
  return null;
}
const AXE = axeSource();

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch();

async function newPage({ width = 390, height = 664, dark = false, mobile = true, fontScale = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', isMobile: mobile, hasTouch: mobile, deviceScaleFactor: SHOTS ? 2 : 1 });
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
  await p.goto(BASE);
  await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
  if (fontScale) await ev(p, async ({ M, f }) => (await import(M + 'settings.js')).setSetting('fontScale', f), { M, f: fontScale });
  return p;
}
async function openSetup(p, cfg = null) {
  if (cfg) await ev(p, async ({ M, c }) => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', c), { M, c: cfg });
  await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz');
  await p.waitForSelector('[data-qa="start"]', { timeout: 30000 });
  await p.waitForTimeout(500);
}
const lastCfg = p => ev(p, async M => (await import(M + 'quiz/qsettings.js')).getQz().lastConfig, M);
const scrollToSel = (p, sel, off = 80) => ev(p, ([s, o]) => { const e = document.querySelector(s); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - o); }, [sel, off]);
const dockState = p => ev(p, () => {
  const d = document.querySelector('[data-qz-dock]');
  if (!d) return null;
  const r = d.getBoundingClientRect(), cs = getComputedStyle(d);
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), vh: window.innerHeight, off: d.classList.contains('is-off'), inert: !!d.inert, vis: cs.visibility, over: d.scrollWidth - d.clientWidth };
});
async function axeRun(p) {
  if (!AXE) return null;
  await p.addScriptTag({ content: AXE });
  return ev(p, async () => { const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }); return r.violations.filter(v => ['critical', 'serious'].includes(v.impact)).map(v => `${v.id}(${v.nodes.length}) ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' / ')}`); });
}
const axeOk = (name, v) => ok(name, v === null || !v.length, v === null ? '未安裝 axe-core，略過' : v.join(' | '));
const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(250); await p.screenshot({ path: join(SHOTS, name + '.png') }); } };

try {
  /* ---------- S01～S07 手機 390×664 (iPhone 13 Safari 可視範圍) ---------- */
  {
    const p = await newPage();
    await openSetup(p, { mode: 'custom', types: ['meaning-choice'], typesAuto: false, size: 10, style: 'practice', timing: 'none' });
    const s1 = await ev(p, () => {
      const sum = document.querySelector('.qz-summary'), cs = getComputedStyle(sum);
      const kv = [...sum.querySelectorAll('.fc-sum-kv > div')].filter(d => getComputedStyle(d).display !== 'none').length;
      const start = sum.querySelector('.fc-start').getBoundingClientRect(), sr = sum.getBoundingClientRect();
      const eb = sum.querySelector('.qz-eb-link');
      return { pos: cs.position, kv, cols: getComputedStyle(sum.querySelector('.fc-sum-kv')).gridTemplateColumns.split(' ').length, startW: Math.round(start.width), sumW: Math.round(sr.width), eb: !!eb && Math.round(eb.getBoundingClientRect().height),
        sizeGroups: document.querySelectorAll('[role="group"][aria-label="題數"]').length, sizeInMain: !!document.querySelector('.fc-setup-main [aria-label="題數"]') };
    });
    ok('[S01] 完整面板不再浮動 (position 非 sticky／fixed)', !['sticky', 'fixed'].includes(s1.pos), s1.pos);
    ok('[S01] 面板仍為 2×2 資訊格、全寬主按鈕、單行錯題本入口', s1.kv === 4 && s1.cols === 2 && s1.startW >= s1.sumW - 30 && s1.eb >= 44 && s1.eb <= 52, JSON.stringify(s1));
    ok('[S01] 手機題數按鈕只有一組，在「題數、模式與時間」區', s1.sizeGroups === 1 && s1.sizeInMain, JSON.stringify(s1));
    await scrollToSel(p, '.qz-types-field', 70); await p.waitForTimeout(300);
    const d1 = await dockState(p);
    const tab = await ev(p, () => Math.round(document.querySelector('.tabbar').getBoundingClientRect().top));
    ok('[S01] 浮動列顯示、高度 ≤ 64px、在底部導覽上方', d1 && !d1.off && d1.vis === 'visible' && d1.h <= 64 && d1.bottom <= tab, JSON.stringify({ ...d1, tab }));
    ok('[S01] 浮動列＋底部導覽占畫面 ≤ 25% (原 42%)', d1 && (d1.vh - d1.top) / d1.vh <= 0.25, d1 && `${d1.vh - d1.top}px／${d1.vh}px`);
    const dl = await ev(p, () => { const d = document.querySelector('[data-qz-dock]'); return { size: d.querySelector('[data-qa="size-sheet"]').innerText.replace(/\s+/g, ' '), start: d.querySelector('[data-qa="start-dock"]').innerText.trim(), info: d.querySelector('.qz-dock-info').innerText.replace(/\s+/g, ' ') }; });
    ok('[S01] 浮動列內容：題數 10 題、預估時間／時間限制、開始練習', /題數 10 題/.test(dl.size) && /約 \d+ 分/.test(dl.info) && /不限時/.test(dl.info) && dl.start === '開始練習', JSON.stringify(dl));
    ok('[S01] 開始按鈕 (data-qa="start") 只有面板一個 (浮動列另用 start-dock)', await p.locator('[data-qa="start"]').count() === 1);
    await shot(p, 'phone-light-types');
    axeOk('[S11] 手機設定頁 (淺色) axe critical／serious 0', await axeRun(p));

    /* S02 */
    await ev(p, () => window.scrollTo(0, document.documentElement.scrollHeight)); await p.waitForTimeout(500);
    const d2 = await dockState(p);
    ok('[S02] 捲到頁尾看見完整面板時，浮動列隱藏且不可操作', d2 && d2.off && d2.inert && d2.vis === 'hidden', JSON.stringify(d2));
    await shot(p, 'phone-light-end');
    await scrollToSel(p, '.qz-types-field', 70); await p.waitForTimeout(500);
    const d3 = await dockState(p);
    ok('[S02] 捲回設定區時浮動列再出現', d3 && !d3.off && !d3.inert, JSON.stringify(d3));

    /* S03 題數選單 */
    await p.click('[data-qa="size-sheet"]'); await p.waitForSelector('.modal-wrap.qz-sheet [role="dialog"]');
    await p.waitForTimeout(200);
    const s3 = await ev(p, () => { const w = document.querySelector('.modal-wrap.qz-sheet'); const m = w.querySelector('.modal').getBoundingClientRect(); return { focus: document.activeElement.dataset.ss || '', opts: [...w.querySelectorAll('.qz-ss-opt')].map(b => b.textContent.trim()), bottom: Math.round(window.innerHeight - m.bottom), full: Math.round(m.width) === window.innerWidth }; });
    ok('[S03] 題數選單從下方開啟、焦點在目前題數 (10 題)、選項 5～100 題＋自訂', s3.focus === '10' && s3.opts.join() === '5 題,10 題,15 題,20 題,30 題,50 題,100 題,自訂' && s3.bottom === 0 && s3.full, JSON.stringify(s3));
    await shot(p, 'phone-light-size-sheet');
    axeOk('[S11] 題數選單 axe critical／serious 0', await axeRun(p));
    await p.click('[data-ss="20"]'); await p.waitForTimeout(400);
    const s3b = await ev(p, () => ({ modal: !!document.querySelector('.modal-wrap'), dock: document.querySelector('[data-k="dock-n"]').textContent, seg: (document.querySelector('[data-cfg="size"][aria-pressed="true"]') || {}).dataset?.v, focus: document.activeElement.dataset.qa || document.activeElement.tagName, start: document.querySelector('[data-qa="start"]').innerText.replace(/\s+/g, ' ') }));
    const c3 = await lastCfg(p);
    ok('[S03] 選 20 題：立即套用並關閉、浮動列與題數按鈕同步、存入上次設定、焦點回到「題數」', !s3b.modal && s3b.dock === '20' && s3b.seg === '20' && c3.size === 20 && s3b.focus === 'size-sheet' && /20 題/.test(s3b.start), JSON.stringify({ ...s3b, size: c3.size }));
    await p.click('[data-qa="size-sheet"]'); await p.waitForSelector('.qz-sheet [role="dialog"]'); await p.keyboard.press('Escape'); await p.waitForTimeout(250);
    ok('[S03] Esc 關閉題數選單，不變更題數', !(await p.$('.modal-wrap')) && (await lastCfg(p)).size === 20);
    await p.click('[data-qa="size-sheet"]'); await p.waitForSelector('.qz-sheet [role="dialog"]');
    await p.click('[data-ss-more]'); await p.waitForTimeout(150);
    const exp = await ev(p, () => ({ hidden: document.querySelector('#qz-ss-custom').hidden, expanded: document.querySelector('[data-ss-more]').getAttribute('aria-expanded'), focus: document.activeElement.matches('[data-ss-input]') }));
    await p.fill('[data-ss-input]', '0'); await p.keyboard.press('Enter'); await p.waitForTimeout(250);
    const stillOpen = !!(await p.$('.qz-sheet [role="dialog"]'));
    await p.fill('[data-ss-input]', '37'); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
    const c3c = await lastCfg(p);
    const s3c = await ev(p, () => ({ dock: document.querySelector('[data-k="dock-n"]').textContent, seg: (document.querySelector('[data-cfg="size"][aria-pressed="true"]') || {}).dataset?.v, inp: (document.querySelector('[data-cfg-input="customSize"]') || {}).value }));
    ok('[S03] 自訂：展開輸入框並聚焦；0 題不接受 (選單不關閉)；37 題 Enter 套用', !exp.hidden && exp.expanded === 'true' && exp.focus && stillOpen && c3c.size === 'custom' && c3c.customSize === 37 && s3c.dock === '37' && s3c.seg === 'custom' && s3c.inp === '37', JSON.stringify({ exp, stillOpen, size: c3c.size, cs: c3c.customSize, s3c }));

    /* S05 題型單行 */
    const s5 = await ev(p, () => {
      const cards = [...document.querySelectorAll('.qz-type')];
      const hs = cards.map(c => Math.round(c.getBoundingClientRect().height)).sort((a, b) => a - b);
      const desc = cards.map(c => { const d = c.querySelector('.qz-type-desc'); const r = d.getBoundingClientRect(); return { inName: c.textContent.includes(d.textContent), vis: r.width > 2 && r.height > 2 }; });
      const tags = cards.map(c => { const t = c.querySelector('.qz-avail-tag'); const r = t.getBoundingClientRect(); return t.innerText.trim() && r.width > 10 && !!t.querySelector('svg'); });
      return { n: cards.length, med: hs[Math.floor(hs.length / 2)], max: hs[hs.length - 1], min: hs[0], field: Math.round(document.querySelector('.qz-types-field').getBoundingClientRect().height), descOk: desc.every(d => d.inName && !d.vis), tagsOk: tags.every(Boolean) };
    });
    ok('[S05] 題型單行：13 種、中位高度 ≤ 52px、最高 ≤ 72px、至少 44px', s5.n === 13 && s5.med <= 52 && s5.max <= 72 && s5.min >= 44, JSON.stringify(s5));
    ok('[S05] 題型區高度 ≤ 1,000px (原 1,559px)', s5.field <= 1000, s5.field + 'px');
    ok('[S05] 說明文字畫面上隱藏但仍在按鈕名稱內 (讀屏)；狀態標籤仍為圖示＋文字', s5.descOk && s5.tagsOk, JSON.stringify(s5));

    /* S06 分組全選／清除 */
    const nested = await ev(p, () => document.querySelectorAll('summary [data-qa="tgroup-all"], summary button').length);
    ok('[S06] 全選按鈕不在 summary 內 (無巢狀互動元素)', nested === 0, nested);
    const checked = () => ev(p, () => [...document.querySelectorAll('.qz-type[aria-checked="true"]')].map(e => e.dataset.v));
    const okIn = g => ev(p, g => [...document.querySelectorAll(`details[data-tgroup="${g}"] .qz-type[data-avail="ok"]`)].map(e => e.dataset.v), g);
    const okMeaning = await okIn('meaning'), okForm = await okIn('form');
    await p.click('[data-qa="tgroup-all"][data-g="meaning"]'); await p.waitForTimeout(350);
    let ch = await checked();
    const f6 = await ev(p, () => ({ qa: document.activeElement.dataset.qa, g: document.activeElement.dataset.g, label: document.activeElement.textContent.trim() }));
    const c6 = await lastCfg(p);
    ok('[S06] 「字義與語境」全選：只選該組可用題型、焦點留在按鈕 (改為「清除」)、不再自動調整題型', okMeaning.length && okMeaning.every(k => ch.includes(k)) && ch.length === okMeaning.length && f6.qa === 'tgroup-all' && f6.g === 'meaning' && f6.label === '清除' && c6.typesAuto === false, JSON.stringify({ ch, f6 }));
    await p.click('[data-qa="tgroup-all"][data-g="meaning"]'); await p.waitForTimeout(350);
    ch = await checked();
    ok('[S06] 清除後不能沒有題型 (維持原選取並提示)', ch.length === okMeaning.length, ch.join());
    await p.click('[data-qa="tgroup-all"][data-g="form"]'); await p.waitForTimeout(350);
    await p.click('[data-qa="tgroup-all"][data-g="meaning"]'); await p.waitForTimeout(350);
    ch = await checked();
    ok('[S06] 「拼寫與詞性」全選後再清除「字義與語境」：只剩拼寫與詞性', ch.length === okForm.length && okForm.every(k => ch.includes(k)), ch.join());
    const sumN = await ev(p, () => [...document.querySelectorAll('.qz-tgroup-note')].map(n => n.textContent).join(' | '));
    ok('[S06] 分組標題的「已選」數字同步更新', /已選 3/.test(sumN) && !/字義與語境.*已選/.test(sumN), sumN);

    /* S07 題型說明 */
    await p.click('[data-qa="types-help"]'); await p.waitForSelector('.modal .qz-th');
    /* 對話框開啟時焦點先移到底部「知道了」(會把內容捲到底)，showTypesHelp 在下一個畫格才捲回頂端；等兩個畫格再量，
       否則 CI 機器忙碌時會量到捲回前的位置 (曾量到 top 872) */
    await ev(p, () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const s7 = await ev(p, () => { const m = document.querySelector('.modal'); return { n: m.querySelectorAll('.qz-th-list > div').length, title: m.querySelector('h2').textContent, top: m.scrollTop, hasDesc: m.textContent.includes('看英文字詞，從四個中文字義中選出正確答案') }; });
    ok('[S07] 題型說明列出 13 種題型與說明，從頂端開始顯示', s7.n === 13 && s7.title === '題型說明' && s7.hasDesc && s7.top === 0, JSON.stringify(s7));
    await shot(p, 'phone-light-types-help');
    axeOk('[S11] 題型說明 axe critical／serious 0', await axeRun(p));
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    ok('[S07] Esc 關閉後焦點回到「題型說明」', await ev(p, () => !document.querySelector('.modal-wrap') && document.activeElement.dataset.qa === 'types-help'));

    /* S04 浮動列開始 */
    await openSetup(p, { mode: 'custom', types: ['word-choice'], typesAuto: false, size: 5, style: 'practice', timing: 'none' });
    await scrollToSel(p, '.qz-types-field', 70); await p.waitForTimeout(300);
    await p.click('[data-qa="start-dock"]');
    await p.waitForSelector('.qz-card', { timeout: 20000 });
    const s4 = await ev(p, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); return d ? { n: d.questions.length, types: [...new Set(d.questions.map(q => q.type))] } : null; }, M);
    ok('[S04] 浮動列「開始練習」開始測驗，題數與題型同設定', s4 && s4.n === 5 && s4.types.join() === 'word-choice', JSON.stringify(s4));
    await ev(p, async M => (await import(M + 'quiz/qstore.js')).clearDraft(), M);
    ok('[S01～S07] 手機無頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
  }

  /* ---------- 手機深色 ---------- */
  {
    const p = await newPage({ dark: true });
    await openSetup(p, { mode: 'custom', types: ['meaning-choice', 'word-choice'], typesAuto: false, size: 10, style: 'practice', timing: 'none' });
    await scrollToSel(p, '.qz-types-field', 70); await p.waitForTimeout(300);
    await shot(p, 'phone-dark-types');
    axeOk('[S11] 手機設定頁 (深色) axe critical／serious 0', await axeRun(p));
    await p.click('[data-qa="size-sheet"]'); await p.waitForSelector('.qz-sheet [role="dialog"]'); await p.waitForTimeout(200);
    await shot(p, 'phone-dark-size-sheet');
    axeOk('[S11] 題數選單 (深色) axe critical／serious 0', await axeRun(p));
    await p.keyboard.press('Escape');
    ok('[深色] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
  }

  /* ---------- S08／S09 電腦版與跨越寬度 ---------- */
  {
    const p = await newPage({ width: 1280, height: 900, mobile: false });
    await openSetup(p, { mode: 'custom', types: ['meaning-choice'], typesAuto: false, size: 10, style: 'practice', timing: 'none' });
    const s8 = await ev(p, () => {
      const g = [...document.querySelectorAll('[role="group"][aria-label="題數"]')];
      const sum = document.querySelector('.qz-summary');
      const seg = g[0], start = sum.querySelector('[data-qa="start"]');
      return { dock: !!document.querySelector('[data-qz-dock]'), groups: g.length, inAside: !!seg && sum.contains(seg), before: !!seg && !!(seg.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING), h2: document.querySelector('#qz-h-size').textContent };
    });
    ok('[S08] 電腦版沒有浮動列；題數只有一組，在右側「本次測驗」開始按鈕上方；左欄標題「作答模式與時間」', !s8.dock && s8.groups === 1 && s8.inAside && s8.before && s8.h2 === '作答模式與時間', JSON.stringify(s8));
    await p.click('.qz-summary [data-cfg="size"][data-v="50"]'); await p.waitForTimeout(350);
    const s8b = await ev(p, () => ({ n: document.querySelector('[data-k="n"]').textContent.replace(/\s+/g, ''), start: document.querySelector('[data-qa="start"]').innerText.replace(/\s+/g, ' ') }));
    ok('[S08] 在右側改 50 題：本次題數與開始按鈕同步', /^50題$/.test(s8b.n) && /50 題/.test(s8b.start), JSON.stringify(s8b));
    await ev(p, () => window.scrollTo(0, 420)); await shot(p, 'desktop-light');
    axeOk('[S11] 電腦版設定頁 axe critical／serious 0', await axeRun(p));
    await p.setViewportSize({ width: 800, height: 900 }); await p.waitForTimeout(600);
    const s9a = await ev(p, () => ({ dock: !!document.querySelector('[data-qz-dock]'), groups: document.querySelectorAll('[role="group"][aria-label="題數"]').length, inMain: !!document.querySelector('.fc-setup-main [aria-label="題數"]'), h2: document.querySelector('#qz-h-size').textContent }));
    await p.setViewportSize({ width: 1280, height: 900 }); await p.waitForTimeout(600);
    const s9b = await ev(p, () => ({ dock: !!document.querySelector('[data-qz-dock]'), groups: document.querySelectorAll('[role="group"][aria-label="題數"]').length, inAside: !!document.querySelector('.qz-summary [aria-label="題數"]') }));
    ok('[S09] 1280→800px：出現浮動列、題數移到左欄；800→1280px：回到右側 (始終只有一組)', s9a.dock && s9a.groups === 1 && s9a.inMain && s9a.h2 === '題數、模式與時間' && !s9b.dock && s9b.groups === 1 && s9b.inAside, JSON.stringify({ s9a, s9b }));
    ok('[S08／S09] 電腦版無頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
  }

  /* ---------- S10 版面矩陣 ---------- */
  {
    const bad = [], small = [];
    let cells = 0;
    for (const fontScale of ['md', 'xl']) {
      for (const dark of [false, true]) {
        for (const [w, h] of [[320, 568], [360, 640], [390, 664], [768, 1024], [1280, 900]]) {
          const p = await newPage({ width: w, height: h, dark, mobile: w < 900, fontScale });
          await openSetup(p, { mode: 'custom', types: ['meaning-choice', 'matching', 'spelling'], typesAuto: false, size: 'custom', customSize: 120, style: 'exam', timing: 'whole', wholeMin: 60 });
          await scrollToSel(p, '.qz-types-field', 70); await p.waitForTimeout(250);
          const r = await ev(p, () => {
            const over = document.documentElement.scrollWidth - window.innerWidth;
            const d = document.querySelector('[data-qz-dock]');
            const tab = document.querySelector('.tabbar'), tr = tab && getComputedStyle(tab).display !== 'none' ? tab.getBoundingClientRect() : null;
            const dr = d && d.getBoundingClientRect();
            const cut = d ? [...d.querySelectorAll('button, .qz-dock-info')].filter(e => e.scrollWidth - e.clientWidth > 1 && !e.matches('.qz-dock-info')).length : 0;
            const tiny = [...document.querySelectorAll('[data-qz-dock] button, [data-qa="tgroup-all"], [data-qa="types-help"], .qz-type')].filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.height < 44 && !e.matches('[data-qa="types-help"]') || b.height < 24 || b.width < 24); }).map(e => (e.dataset.qa || e.className) + ':' + Math.round(e.getBoundingClientRect().height));
            return { over, dockOver: d ? d.scrollWidth - d.clientWidth : 0, cut, aboveTab: !d || !tr || dr.bottom <= tr.top + 0.5, tiny, h1: document.querySelectorAll('h1').length };
          });
          cells++;
          const tag = `${w}px ${dark ? '深' : '淺'} ${fontScale}`;
          if (r.over > 1 || r.dockOver > 1 || r.cut || !r.aboveTab || r.h1 !== 1) bad.push(`${tag} ${JSON.stringify(r)}`);
          if (fontScale === 'md' && r.tiny.length) small.push(`${tag} ${r.tiny.join(',')}`);
          if (w === 320 && fontScale === 'xl' && !dark) await shot(p, 'phone-320-xl');
          if (p.errs.length) bad.push(`${tag} errors ${p.errs[0]}`);
          await p.context().close();
        }
      }
    }
    ok(`[S10] ${cells} 組 (5 寬度 × 雙主題 × 標準／特大字級)：無水平溢位、浮動列不溢出且在底部導覽上方、唯一 h1、無頁面錯誤`, cells === 20 && !bad.length, bad.slice(0, 6).join(' | '));
    ok('[S10] 浮動列按鈕、全選、題型列 ≥ 44px；題型說明 ≥ 24px (標準字級)', !small.length, small.slice(0, 6).join(' | '));
    const p = await newPage({ width: 375, height: 548 });
    await openSetup(p, { mode: 'custom', types: ['meaning-choice'], typesAuto: false, size: 10, style: 'practice', timing: 'none' });
    await scrollToSel(p, '.qz-types-field', 70); await p.waitForTimeout(300);
    const se = await dockState(p);
    ok('[S10] iPhone SE 尺寸 (375×548)：浮動列＋底部導覽占畫面 ≤ 26% (原 51%)', se && (se.vh - se.top) / se.vh <= 0.26, se && `${se.vh - se.top}px／${se.vh}px`);
    await shot(p, 'phone-se-types');
    await p.context().close();
  }
} catch (e) {
  ok('執行過程沒有例外', false, e.stack || e.message);
} finally {
  await browser.close();
  server.kill();
}
const failed = results.filter(r => !r.pass);
if (args.out) writeFileSync(args.out, JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} 通過`);
process.exit(failed.length ? 1 : 0);
