#!/usr/bin/env node
/* ==========================================================================
   字庫詞條「詳細教材」左右內距 E2E (Playwright Chromium，正式 data/)
   用法：node tests/e2e/entry-detail-inset.mjs [--port 8860] [--out e2e-entry-detail.json] [--shots <截圖資料夾>]
   背景：詳細教材 (全部例句、搭配詞、易混淆字…) 原本沒有左右內距，卡片模式與清單模式展開後文字貼齊卡片左框、
         詞性標籤被框線切到 (Howard 2026-12-19 iPhone 截圖)。
   測試 (320／390／1280px)：
     D01 卡片模式：未展開時「顯示詳細教材」按鈕不貼邊 (與字義同一條內距)
     D02 卡片模式展開後：字義標題、例句、搭配詞、易混淆字等左緣＝上方字義左緣；右側內距＝左側；無水平溢位
     D03 清單模式展開列：同 D02
     D04 精簡模式點開的詞條面板：詳細教材與字義對齊 (面板本身提供內距，不重複加)
     D05 沒有頁面錯誤
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8860);
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const SHOTS = args.shots ? resolve(args.shots) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const WORD = 'historic';
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch();
const errors = [];

/* 量測：以詞條外框內緣為 0，回傳字義文字左緣、詳細教材內各區塊左緣及左右內距 */
function measure(el) {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const left = r.left + parseFloat(cs.borderLeftWidth);
  const right = r.right - parseFloat(cs.borderRightWidth);
  const det = el.querySelector('.entry-detail');
  const sense = el.querySelector('.sense-def');
  const parts = det ? [...det.querySelectorAll('h4, .detail-label, :scope > p, .link-btn, .detail-ex, .detail-col')] : [];
  const dcs = det ? getComputedStyle(det) : null;
  return {
    sense: sense ? Math.round(sense.getBoundingClientRect().left - left) : null,
    n: parts.length,
    parts: [...new Set(parts.map(x => Math.round(x.getBoundingClientRect().left - left)))],
    detLeft: det ? Math.round(det.getBoundingClientRect().left - left + parseFloat(dcs.paddingLeft)) : null,
    detRight: det ? Math.round(right - (det.getBoundingClientRect().right - parseFloat(dcs.paddingRight))) : null,
    hasOpen: !!el.querySelector('.entry-detail.open'),
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
  };
}
async function open(width, mode) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: width < 768, isMobile: width < 768, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${width} ${mode}: ${e.message}`));
  await p.goto(BASE + '#/library');
  await p.waitForSelector('input[type=search]', { timeout: 30000 });
  await p.click(`[data-view="${mode}"]`);
  await p.waitForTimeout(300);
  await p.fill('input[type=search]', WORD);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(1000);
  return { ctx, p };
}
const cardOf = p => p.locator('article.entry[data-eid]').filter({ has: p.locator('.entry-word', { hasText: new RegExp(`^${WORD}$`) }) }).first();
const rowOf = p => p.locator('article.row[data-eid]').filter({ has: p.locator('.row-word', { hasText: new RegExp(`^${WORD}$`) }) }).first();
async function shot(loc, name) { if (SHOTS) await loc.screenshot({ path: join(SHOTS, name + '.png') }); }
const fmt = m => `字義 ${m.sense}px、詳細教材 ${m.n} 個區塊 ${m.parts.join('/')}px、左右 ${m.detLeft}/${m.detRight}px`;

for (const w of [320, 390, 1280]) {
  /* 卡片模式 */
  {
    const { ctx, p } = await open(w, 'card');
    const pre = await cardOf(p).evaluate(measure);
    ok(`D01 ${w}px 卡片：「顯示詳細教材」不貼邊`, pre.sense > 0 && pre.parts.length && pre.parts.every(x => x >= pre.sense), fmt(pre));
    await cardOf(p).locator('[data-act="detail"]').click();
    await p.waitForSelector('article.entry .entry-detail.open');
    const m = await cardOf(p).evaluate(measure);
    ok(`D02 ${w}px 卡片展開：與字義對齊、左右內距相同、無水平溢位`, m.hasOpen && m.n > 2 && m.parts.every(x => x === m.sense) && m.detLeft === m.sense && Math.abs(m.detRight - m.detLeft) <= 1 && !m.overflow, fmt(m));
    await shot(cardOf(p), `card-${w}`);
    await ctx.close();
  }
  /* 清單模式 */
  {
    const { ctx, p } = await open(w, 'list');
    await rowOf(p).locator('[data-act="row"]').click();
    await p.waitForTimeout(300);
    await rowOf(p).locator('[data-act="detail"]').click();
    await p.waitForSelector('article.row .entry-detail.open');
    const m = await rowOf(p).evaluate(measure);
    ok(`D03 ${w}px 清單展開：與字義對齊、左右內距相同、無水平溢位`, m.hasOpen && m.n > 2 && m.parts.every(x => x === m.sense) && Math.abs(m.detRight - m.detLeft) <= 1 && !m.overflow, fmt(m));
    await shot(rowOf(p), `list-${w}`);
    await ctx.close();
  }
  /* 精簡模式 → 詞條面板 */
  {
    const { ctx, p } = await open(w, 'compact');
    await p.locator('.tile[data-eid]').filter({ hasText: new RegExp(`${WORD}\\b`) }).first().click();
    const sheet = p.locator('.entry.in-sheet').first();
    await sheet.waitFor();
    await sheet.locator('[data-act="detail"]').click();
    await p.waitForSelector('.entry.in-sheet .entry-detail.open');
    const m = await sheet.evaluate(measure);
    ok(`D04 ${w}px 詞條面板：詳細教材與字義對齊`, m.hasOpen && m.n > 2 && m.parts.every(x => x === m.sense) && !m.overflow, fmt(m));
    await shot(sheet, `sheet-${w}`);
    await ctx.close();
  }
}
ok('D05 沒有頁面錯誤', !errors.length, errors.join(' | '));

await browser.close();
server.kill();
const pass = results.filter(r => r.pass).length;
console.log(`\n${pass}/${results.length} 通過`);
if (args.out) writeFileSync(args.out, JSON.stringify({ pass, total: results.length, results }, null, 2));
process.exit(pass === results.length ? 0 : 1);
