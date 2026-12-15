#!/usr/bin/env node
/* ==========================================================================
   Phase 5.2 UI/UX 量測 (沿用 Phase 5.0 scripts/ui_audit.mjs 的量測方式並擴充)
   用法：node tests/perf/ui-audit.mjs --port 8799 --out /tmp/ui-audit [--axe <axe.min.js 路徑>] [--runs 5] [--label base]
   - 需先以 tests/serve.mjs 提供網站 (建議 --compress 1，並以 tools/build_site.mjs 的產物當 --root)。
   - 量測：11 個路由 × (桌面 1366×900／手機 390 iPhone 13) × (淺色／深色) 的頁高、水平溢位、互動元素、
     小於 44px／24px 的觸控目標、h1 數量、axe-core (WCAG 2.0／2.1／2.2 A、AA) 違規；
     冷啟動 (無快取、無 Service Worker) 與暖啟動 (同一瀏覽器第二次以後) 首頁就緒時間各 --runs 次 (取中位數)。
   - 新使用者 (沒有任何學習紀錄)；只讀網站，不修改 repo，也不寫入 GSAT Vocabulary Lab。
   - axe-core 不是網站的相依套件：需另外以 npm 安裝到暫存資料夾後用 --axe 指定 (未指定時略過 axe)。
   ========================================================================== */
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const PORT = args.port || '8799';
const OUT = args.out || '/tmp/ui-audit';
const RUNS = Number(args.runs || 5);
const LABEL = args.label || 'run';
const AXE = args.axe ? readFileSync(args.axe, 'utf8') : null;
const SHOT_ROUTES = new Set((args.shots || '').split(',').filter(Boolean));
mkdirSync(OUT + '/shots', { recursive: true });
const BASE = `http://127.0.0.1:${PORT}/highschoolvocab6000/`;
const ROUTES = ['', 'library', 'flashcards', 'review', 'quiz', 'planner', 'my', 'gsat', 'analytics', 'tools', 'settings'];
const R = { label: LABEL, base: BASE, generatedAt: new Date().toISOString(), runs: RUNS, loads: [], pages: [], errors: [] };
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

const DESKTOP = { viewport: { width: 1366, height: 900 } };
const MOBILE = { ...devices['iPhone 13'] };

async function settle(page, route) {
  await page.waitForFunction(r => { const a = document.querySelector('.app'); const m = document.getElementById('main');
    return a && a.dataset.route === (r || 'home') && m && m.innerText.trim().length > 40; }, route, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(700);
}
async function newCtx(browser, kind, theme) {
  const ctx = await browser.newContext({ ...(kind === 'mobile' ? MOBILE : DESKTOP), colorScheme: theme, serviceWorkers: 'block' });
  await ctx.addInitScript(t => { try { localStorage.setItem('vocab6000Lab.settings.v1', JSON.stringify({ theme: t })); localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true })); } catch (e) {} }, theme);
  return ctx;
}

const browser = await chromium.launch();

/* 1. 冷／暖啟動：冷＝每次新的瀏覽器環境 (無 HTTP 快取、無 Service Worker)；暖＝同一環境重新載入 (HTTP 快取，ETag 304) */
for (const kind of ['desktop', 'mobile']) {
  const cold = [], warm = [];
  let reqs = null;
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({ ...(kind === 'mobile' ? MOBILE : DESKTOP), serviceWorkers: 'block' });
    await ctx.addInitScript(() => { try { localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true })); } catch (e) {} });
    const page = await ctx.newPage();
    let n = 0;
    page.on('request', () => { n++; });
    let t0 = Date.now();
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__v6kBooted === true && document.getElementById('main').innerText.trim().length > 40, null, { timeout: 30000 });
    cold.push(Date.now() - t0);
    if (reqs === null) reqs = n;
    t0 = Date.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__v6kBooted === true && document.getElementById('main').innerText.trim().length > 40, null, { timeout: 30000 });
    warm.push(Date.now() - t0);
    await ctx.close();
  }
  R.loads.push({ kind, coldHomeReadyMs: cold, warmHomeReadyMs: warm, coldMedianMs: median(cold), warmMedianMs: median(warm), requestsFirstVisit: reqs });
}

/* 2. 各頁版面、觸控目標、axe */
for (const [kind, theme] of [['desktop', 'light'], ['desktop', 'dark'], ['mobile', 'light'], ['mobile', 'dark']]) {
  const ctx = await newCtx(browser, kind, theme);
  const page = await ctx.newPage();
  page.on('pageerror', e => R.errors.push(`${kind}/${theme}: ${e.message}`));
  for (const r of ROUTES) {
    await page.goto(BASE + '#/' + r, { waitUntil: 'domcontentloaded' });
    await settle(page, r);
    const m = await page.evaluate(() => {
      const de = document.documentElement;
      const vis = el => { const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return s.visibility !== 'hidden' && s.display !== 'none' && b.width > 0 && b.height > 0; };
      const inter = [...document.querySelectorAll('a[href],button,input,select,textarea,summary,[role=button],[role=radio],[role=tab],[tabindex]:not([tabindex="-1"])')].filter(vis);
      const small44 = inter.filter(el => { const b = el.getBoundingClientRect(); return b.width < 44 || b.height < 44; });
      const small24 = inter.filter(el => { const b = el.getBoundingClientRect(); return b.width < 24 || b.height < 24; });
      const nm = el => (el.getAttribute('aria-label') || el.innerText || el.value || el.className || el.tagName).toString().trim().slice(0, 30);
      return { hOverflow: de.scrollWidth - de.clientWidth, docHeight: de.scrollHeight, interactive: inter.length, smallerThan44: small44.length, smallerThan24: small24.length,
        sample24: small24.slice(0, 6).map(nm), h1Count: document.querySelectorAll('h1').length, h1: (document.querySelector('#main h1') || {}).innerText || null,
        tabbar: [...document.querySelectorAll('#tab-nav .tab')].map(t => t.innerText.trim()) };
    });
    let axe = null;
    if (AXE) {
      await page.addScriptTag({ content: AXE });
      axe = await page.evaluate(async () => { const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
        return r.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, sample: v.nodes.slice(0, 3).map(n => n.target.join(' ')) })); });
    }
    R.pages.push({ kind, theme, route: '#/' + r, ...m, axe });
    if (SHOT_ROUTES.has(r || 'home')) await page.screenshot({ path: `${OUT}/shots/${LABEL}-${kind}-${theme}-${r || 'home'}.png`, fullPage: false });
  }
  await ctx.close();
}
await browser.close();

/* 摘要 */
const sum = { label: LABEL, loads: R.loads.map(l => ({ kind: l.kind, coldMedianMs: l.coldMedianMs, warmMedianMs: l.warmMedianMs, requests: l.requestsFirstVisit })), pages: {} };
for (const p of R.pages) {
  const k = `${p.kind}/${p.theme}`;
  (sum.pages[k] ||= {})[p.route] = { h: p.docHeight, over: p.hOverflow, lt44: p.smallerThan44, lt24: p.smallerThan24, h1: p.h1Count,
    axe: p.axe ? p.axe.filter(v => v.impact === 'critical' || v.impact === 'serious').map(v => `${v.id}:${v.impact}:${v.nodes}`) : null };
}
R.summary = sum;
writeFileSync(`${OUT}/ui-audit-${LABEL}.json`, JSON.stringify(R, null, 1));
console.log(JSON.stringify(sum, null, 1));
console.log('pages', R.pages.length, 'errors', R.errors.length);
