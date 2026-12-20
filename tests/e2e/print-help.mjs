#!/usr/bin/env node
/* ==========================================================================
   列印按鈕「沒反應」E2E (Playwright Chromium，正式 data/)
   用法：node tests/e2e/print-help.mjs [--port 8872] [--out e2e-print-help.json] [--axe <axe.min.js 路徑>]
   背景：iPhone／iPad 從主畫面開啟的 App，部分 iOS 版本會直接忽略 window.print() (不丟錯誤、不觸發 beforeprint)。
   Chromium 無法重現 iOS 的限制，這裡用「不做事的 window.print」模擬，用「會觸發 beforeprint 的 window.print」模擬正常列印。
   測試：
     H01 列印講義分頁一進入就套用列印版面 (body.pr-printing)；切到其他分頁移除、回來再套用；離開學習工具移除
     H02 print 媒體：不按按鈕 (例如用瀏覽器選單列印) 也只輸出講義，不含表單、頁首、分頁標籤
     H03 正常列印：print() 呼叫 1 次、不顯示說明；按下 1.5 秒後列印版面仍保留 (舊版會計時移除)
     H04 print() 沒反應：約 2 秒後顯示「沒有出現列印視窗」說明 (一般瀏覽器文字)，「知道了」關閉
     H05 iPhone 主畫面 App (standalone)：說明提到 Apple 限制、更新 iOS、Safari 及紀錄分開；「複製網址」複製目前網址且不關閉
     H06 列印視窗較慢 (2.6 秒後才 beforeprint)：說明出現後自動關閉
     H07 連按兩次：只會有一個說明對話框
     H08 學習報告「列印」也使用同一說明；測驗結果模組可正常載入
     H09 說明對話框通過 axe (淺色、深色)
     H10 沒有頁面錯誤
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8872);
const ORIGIN = `http://localhost:${PORT}`;
const BASE = `${ORIGIN}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
const errors = [];

let axeSrc = null;
try { axeSrc = require('fs').readFileSync(args.axe ? resolve(args.axe) : require.resolve('axe-core/axe.min.js'), 'utf8'); } catch (e) { /* CI 另外安裝 axe-core；本機可用 --axe 指定，沒有時略過 H09 */ }

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch();

/* mode：'ok' 正常 (同步觸發 beforeprint)、'noop' 沒反應、'slow' 2.6 秒後才 beforeprint */
const PRINT_STUB = () => {
  window.__printCalls = 0; window.__printMode = 'ok';
  window.print = () => {
    window.__printCalls++;
    if (window.__printMode === 'ok') { window.dispatchEvent(new Event('beforeprint')); window.dispatchEvent(new Event('afterprint')); }
    if (window.__printMode === 'slow') setTimeout(() => window.dispatchEvent(new Event('beforeprint')), 2600);
  };
};

async function newPage(ctxOpts, init) {
  const ctx = await browser.newContext(ctxOpts);
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  if (init) await ctx.addInitScript(init);
  await ctx.addInitScript(PRINT_STUB);
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console ' + m.text().slice(0, 200)); });
  await p.goto(BASE + '#/tools?tab=print');
  await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
  await p.waitForSelector('[data-pa="print"]', { timeout: 60000 });
  /* 範圍用「全部」確保按鈕可按 */
  await p.evaluate(async M => {
    const { LS_PREFIX } = await import(M + 'store.js');
    const key = LS_PREFIX + 'tools.v1';
    const cur = JSON.parse(localStorage.getItem(key) || '{}');
    localStorage.setItem(key, JSON.stringify({ ...cur, print: { ...(cur.print || {}), src: 'all', format: 'compact' } }));
  }, M);
  await p.reload();
  await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
  await p.waitForSelector('[data-pa="print"]:not([disabled])', { timeout: 60000 });
  return { ctx, p };
}
const hasClass = p => p.evaluate(() => document.body.classList.contains('pr-printing'));
const helpOpen = p => p.evaluate(() => !!document.querySelector('.modal-wrap.print-help'));
const helpCount = p => p.evaluate(() => document.querySelectorAll('.modal-wrap.print-help').length);
const setMode = (p, m) => p.evaluate(m => { window.__printMode = m; window.__printCalls = 0; }, m);
const tapPrint = async p => { await p.locator('[data-pa="print"]').scrollIntoViewIfNeeded(); await p.locator('[data-pa="print"]').click(); };

try {
  /* ---------------- 桌機 ---------------- */
  {
    const { ctx, p } = await newPage({ viewport: { width: 1280, height: 900 } });
    // H01
    const a = await hasClass(p);
    await p.click('[data-ttab="listen"]'); const b = await hasClass(p);
    await p.click('[data-ttab="print"]'); const c = await hasClass(p);
    await p.evaluate(() => { location.hash = '#/'; }); await p.waitForTimeout(500); const d = await hasClass(p);
    ok('H01 列印講義分頁套用列印版面，切換分頁／離開頁面移除', a && !b && c && !d, `進入 ${a}、朗讀 ${b}、回來 ${c}、離開 ${d}`);
    await p.goto(BASE + '#/tools?tab=print'); await p.waitForSelector('[data-pa="print"]:not([disabled])', { timeout: 60000 });

    // H02
    await p.emulateMedia({ media: 'print' });
    const vis = await p.evaluate(() => { const v = s => { const el = document.querySelector(s); return !!el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0; }; return { sheet: v('.pr-sheet'), form: v('.pr-form'), head: v('.page-head'), tabs: v('.rv-tabs') }; });
    await p.emulateMedia({ media: 'screen' });
    ok('H02 print 媒體不按按鈕也只輸出講義', vis.sheet && !vis.form && !vis.head && !vis.tabs, JSON.stringify(vis));

    // H03
    await setMode(p, 'ok');
    await tapPrint(p);
    await p.waitForTimeout(2600);
    const calls = await p.evaluate(() => window.__printCalls);
    ok('H03 正常列印：呼叫 1 次、不顯示說明、列印版面保留', calls === 1 && !(await helpOpen(p)) && (await hasClass(p)), `print() ${calls} 次、說明 ${await helpOpen(p)}、pr-printing ${await hasClass(p)}`);

    // H04
    await setMode(p, 'noop');
    await tapPrint(p);
    await p.waitForTimeout(1200);
    const early = await helpOpen(p);
    await p.waitForTimeout(1300);
    const shown = await helpOpen(p);
    const txt = shown ? await p.locator('.modal-wrap.print-help .modal').innerText() : '';
    const generic = /瀏覽器沒有叫出列印視窗/.test(txt) && !/Apple/.test(txt);
    const focusOk = await p.evaluate(() => document.activeElement && document.activeElement.textContent.trim() === '知道了');
    await p.click('.modal-wrap.print-help .btn.primary');
    const closed = !(await helpOpen(p));
    ok('H04 print() 沒反應：約 2 秒後顯示說明，「知道了」關閉', !early && shown && generic && focusOk && closed, `1.2 秒 ${early}、2.5 秒 ${shown}、一般文字 ${generic}、焦點 ${focusOk}、關閉 ${closed}`);

    // H06
    await setMode(p, 'slow');
    await tapPrint(p);
    await p.waitForTimeout(2300);
    const s1 = await helpOpen(p);
    await p.waitForTimeout(800);
    const s2 = await helpOpen(p);
    ok('H06 列印視窗較慢：說明出現後自動關閉', s1 && !s2, `2.3 秒 ${s1}、3.1 秒 ${s2}`);

    // H07
    await setMode(p, 'noop');
    await tapPrint(p);
    await p.waitForTimeout(300);
    await tapPrint(p);
    await p.waitForTimeout(2400);
    const n = await helpCount(p);
    ok('H07 連按兩次只有一個說明', n === 1, `對話框 ${n} 個`);

    // H09 (淺色、深色)
    if (axeSrc) {
      const viol = [];
      for (const theme of ['light', 'dark']) {
        await p.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
        await p.waitForTimeout(150);
        await p.addScriptTag({ content: axeSrc });
        const r = await p.evaluate(async () => (await window.axe.run(document.querySelector('.modal-wrap.print-help'), { runOnly: ['wcag2a', 'wcag2aa'] })).violations.map(v => `${v.id}(${v.nodes.length})`));
        viol.push(`${theme}: ${r.join(', ') || '0'}`);
        if (r.length) viol.bad = true;
      }
      ok('H09 說明對話框 axe 檢查', !viol.bad, viol.join('；'));
    } else ok('H09 說明對話框 axe 檢查 (本機沒有 axe-core，略過)', true, 'skipped');
    await p.keyboard.press('Escape');

    // H08
    await p.goto(BASE + '#/analytics?tab=report');
    await p.waitForSelector('[data-an-report="print"]', { timeout: 60000 });
    await setMode(p, 'noop');
    await p.locator('[data-an-report="print"]').scrollIntoViewIfNeeded();
    await p.click('[data-an-report="print"]');
    await p.waitForTimeout(2500);
    const anHelp = await helpOpen(p);
    await p.keyboard.press('Escape');
    const resMod = await p.evaluate(async M => { try { const m = await import(M + 'quiz/results.js'); return Object.keys(m).length > 0; } catch (e) { return 'ERR ' + e.message; } }, M);
    ok('H08 學習報告列印也顯示說明；測驗結果模組可載入', anHelp && resMod === true, `學習報告 ${anHelp}、results.js ${resMod}`);
    await ctx.close();
  }

  /* ---------------- iPhone 主畫面 App ---------------- */
  {
    const { ctx, p } = await newPage({ ...devices['iPhone 13'] }, () => { try { Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true }); } catch (e) { /* noop */ } });
    await setMode(p, 'noop');
    await tapPrint(p);
    await p.waitForTimeout(2500);
    const shown = await helpOpen(p);
    const txt = shown ? await p.locator('.modal-wrap.print-help .modal').innerText() : '';
    const words = ['主畫面', 'Apple', '更新', 'Safari', '分開'].filter(w => !txt.includes(w));
    await p.click('.modal-wrap.print-help .btn:not(.primary)');
    await p.waitForTimeout(300);
    const clip = await p.evaluate(() => navigator.clipboard.readText().catch(e => 'ERR ' + e.message));
    const still = await helpOpen(p);
    const fits = await p.evaluate(() => { const m = document.querySelector('.modal-wrap.print-help .modal'); const r = m.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; });
    ok('H05 iPhone 主畫面 App：說明內容、複製網址、手機寬度', shown && !words.length && /#\/tools\?tab=print$/.test(clip) && clip.startsWith(BASE) && still && fits, `說明 ${shown}、缺字 [${words.join(',')}]、剪貼簿 ${clip.replace(ORIGIN, '')}、仍開啟 ${still}、寬度 ${fits}`);
    await ctx.close();
  }
} catch (e) {
  ok('執行過程沒有例外', false, e.stack || e.message);
}

ok('H10 沒有頁面錯誤', errors.length === 0, errors.slice(0, 5).join(' | '));
await browser.close();
server.kill();
const fail = results.filter(r => !r.pass).length;
console.log(`\n${results.length - fail}/${results.length} 通過`);
if (args.out) writeFileSync(resolve(args.out), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
process.exit(fail ? 1 : 0);
