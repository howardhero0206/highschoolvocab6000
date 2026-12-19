#!/usr/bin/env node
/* ==========================================================================
   手機輸入欄位字級 E2E (Playwright Chromium，正式 data/)
   背景：iPhone／iPad 的 Safari 與主畫面 App 遇到字級小於 16px 的輸入框或下拉選單，叫出鍵盤時會自動放大整頁，
         收起鍵盤後不會縮回 (字庫查字後要手動滑動才看得到完整畫面)。觸控裝置一律讓欄位至少 16px，電腦版不變。
   用法：node tests/e2e/field-zoom.mjs [--port 8850] [--out e2e-field-zoom.json]
   測試：
     Z01 手機 (觸控、無滑鼠) --field-min 為 16px；電腦為 0px
     Z02 分級字庫搜尋框與排序選單：小／標準／特大字級都至少 16px，搜尋框高度仍為 44px
     Z03 各頁 (字庫、單字本、錯題本、學習工具、設定、學習計畫、學習分析、測驗) 所有可輸入欄位與下拉選單都至少 16px
     Z04 各種欄位樣式 (.input、.select、.input.sm、.select.sm、單字本對話框欄位) 在小字級也至少 16px；
         原本就大於 16px 的欄位 (拼字、單字卡拼寫) 不變
     Z05 電腦版欄位字級與修改前相同 (15px／13.5px／13px)
     Z06 手機 320／390px × 標準／特大字級：各頁沒有水平溢位
     Z07 沒有頁面錯誤
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8850);
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const ROUTES = ['/library', '/my', '/my?tab=errors', '/tools', '/settings', '/planner', '/analytics', '/quiz'];
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
const ev = (p, fn, a) => p.evaluate(fn, a);
const px = s => parseFloat(s);

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch();
const errs = [];

async function newPage({ width = 390, height = 844, mobile = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(`${width}px pageerror ${e.message}`));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(`${width}px console ${m.text().slice(0, 200)}`); });
  await p.goto(BASE + '#/');
  await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
  return p;
}
const setFont = (p, f) => ev(p, async ({ M, f }) => (await import(M + 'settings.js')).setSetting('fontScale', f), { M, f });
async function go(p, route) {
  await ev(p, r => { location.hash = '#' + r; }, route);
  await p.waitForFunction(r => (document.querySelector('.app') || {}).dataset?.route === r, route.replace(/^\//, '').split('?')[0] || 'home', { timeout: 30000 });
  await p.waitForTimeout(500);
  await ev(p, () => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
  await p.waitForTimeout(150);
}
/* 頁面上可輸入的欄位 (不含核取方塊、按鈕、唯讀) */
const fields = p => ev(p, () => [...document.querySelectorAll('#main input, #main select, #main textarea')]
  .filter(el => !(el.tagName === 'INPUT' && /^(checkbox|radio|range|button|submit|file|hidden|color)$/.test(el.type)) && !el.readOnly && !el.disabled && el.getClientRects().length)
  .map(el => ({ k: el.id || el.className || el.tagName, fs: getComputedStyle(el).fontSize })));
/* 各種欄位樣式探針 */
const probe = p => ev(p, () => {
  const host = document.createElement('div');
  host.innerHTML = `<input class="input" data-k="input"><select class="select" data-k="select"><option>A</option></select>
    <input class="input sm" data-k="input.sm"><select class="select sm" data-k="select.sm"><option>A</option></select>
    <label class="my-field"><span>名稱</span><input class="input" data-k="my-field input"><textarea class="input" data-k="my-field textarea"></textarea></label>
    <input class="qz-input" data-k="qz-input"><input class="input fc-spell-input" data-k="fc-spell-input">`;
  document.getElementById('main').appendChild(host);
  const o = {};
  host.querySelectorAll('[data-k]').forEach(el => { o[el.dataset.k] = getComputedStyle(el).fontSize; });
  host.remove();
  return o;
});
const fieldMin = p => ev(p, () => getComputedStyle(document.documentElement).getPropertyValue('--field-min').trim());

try {
  /* ---------- Z01～Z04：手機 (iPhone 13) ---------- */
  {
    const p = await newPage();
    ok('[Z01] 手機 --field-min 為 16px', await fieldMin(p) === '16px', await fieldMin(p));
    await go(p, '/library');
    for (const f of ['sm', 'md', 'xl']) {
      await setFont(p, f);
      await p.waitForTimeout(150);
      const r = await ev(p, () => { const q = document.getElementById('q-library'), s = document.getElementById('sort-library'); return { q: getComputedStyle(q).fontSize, s: getComputedStyle(s).fontSize, h: Math.round(q.getBoundingClientRect().height) }; });
      ok(`[Z02] 字庫搜尋框與排序選單至少 16px、搜尋框高 44px (字級 ${f})`, px(r.q) >= 16 && px(r.s) >= 16 && r.h === 44, JSON.stringify(r));
    }
    await setFont(p, 'sm');
    for (const r of ROUTES) {
      await go(p, r);
      const list = await fields(p);
      const bad = list.filter(x => px(x.fs) < 16);
      const need = /^\/(library|my|tools)/.test(r);   // 這幾頁一定有搜尋框或下拉選單
      ok(`[Z03] ${r} 欄位都至少 16px (小字級)`, !bad.length && (!need || list.length > 0), bad.map(x => `${x.k}=${x.fs}`).join(' ') || `共 ${list.length} 個`);
    }
    const o = await probe(p);
    const small = Object.entries(o).filter(([k, v]) => !/qz-input|fc-spell/.test(k) && px(v) < 16);
    ok('[Z04] 各種欄位樣式在小字級也至少 16px', !small.length, JSON.stringify(o));
    ok('[Z04] 原本大於 16px 的欄位不變 (拼字 22×0.92、單字卡拼寫 19×0.92)', Math.abs(px(o['qz-input']) - 20.24) < 0.05 && Math.abs(px(o['fc-spell-input']) - 17.48) < 0.05, `${o['qz-input']}／${o['fc-spell-input']}`);
    await setFont(p, 'md');
    await p.context().close();
  }
  /* ---------- Z05：電腦版不變 ---------- */
  {
    const p = await newPage({ width: 1280, height: 800, mobile: false });
    ok('[Z01] 電腦 --field-min 為 0px', await fieldMin(p) === '0px', await fieldMin(p));
    await go(p, '/library');
    const o = await probe(p);
    const q = await ev(p, () => getComputedStyle(document.getElementById('q-library')).fontSize);
    const want = { input: '15px', select: '13.5px', 'input.sm': '13.5px', 'select.sm': '13.5px', 'my-field input': '13px', 'my-field textarea': '13px', 'qz-input': '22px', 'fc-spell-input': '19px' };
    const diff = Object.entries(want).filter(([k, v]) => o[k] !== v);
    ok('[Z05] 電腦版欄位字級不變', !diff.length && q === '15px', diff.map(([k, v]) => `${k}=${o[k]} (應為 ${v})`).join(' ') || `搜尋框 ${q}`);
    await p.context().close();
  }
  /* ---------- Z06：手機版面沒有水平溢位 ---------- */
  for (const w of [320, 390]) {
    const p = await newPage({ width: w, height: 740 });
    for (const f of ['md', 'xl']) {
      await setFont(p, f);
      const over = [];
      for (const r of ROUTES) {
        await go(p, r);
        const d = await ev(p, () => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (d > 0) over.push(`${r} +${d}px`);
      }
      ok(`[Z06] ${w}px ${f === 'xl' ? '特大' : '標準'}字級各頁沒有水平溢位`, !over.length, over.join(' '));
    }
    await setFont(p, 'md');
    await p.context().close();
  }
  ok('[Z07] 沒有頁面錯誤', !errs.length, errs.slice(0, 5).join(' | '));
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
