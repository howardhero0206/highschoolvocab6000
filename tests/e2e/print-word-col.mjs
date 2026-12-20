#!/usr/bin/env node
/* ==========================================================================
   列印講義：精簡單字表／考前重點清單的單字欄寬與級別欄 E2E (Playwright Chromium，正式 data/)
   用法：node tests/e2e/print-word-col.mjs [--port 8870] [--out e2e-print-word-col.json] [--shots <截圖資料夾>]
   測試：
     W01 單字欄寬由資料量測：最寬的字取自收錄的全部詞條 (不寫死)，欄寬 ≥ 該字寬度
     W02 Level 1～6 各 1,002 個詞條 (精簡單字表、標準字級)：沒有任何一個字被拆成兩行；
         多種拼法 (a/b/c) 只在「/」後換行；表頭不拆字
     W03 分頁 (每頁 30 個) 後每一頁表格的單字欄寬度相同
     W04 小／大字級也不拆字，欄寬跟著字級縮放
     W05 列印 (A4 可列印寬度、print 媒體) 也不拆字
     W06 原「年度」欄改為「級別」，內容為該詞條的官方級別 Level N；考前重點清單同樣 (不再出現恆為 1 的「年度數」)；
         完整講義／多義字比較講義的標題列也顯示 Level N
     W07 沒有頁面錯誤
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
const PORT = Number(args.port || 8870);
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const SHOTS = args.shots ? resolve(args.shots) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
const errors = [];

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });
const p = await ctx.newPage();
p.on('pageerror', e => errors.push('pageerror ' + e.message));
p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console ' + m.text().slice(0, 200)); });
await p.goto(BASE);
await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });

/* 以 localStorage 設定列印選項後重新進入學習工具 */
async function openPrint(opt) {
  await p.evaluate(async ({ M, opt }) => {
    const { LS_PREFIX } = await import(M + 'store.js');
    const key = LS_PREFIX + 'tools.v1';
    const cur = JSON.parse(localStorage.getItem(key) || '{}');
    const print = { src: 'all', years: [], parts: [], pos: [], kinds: [], levels: [], format: 'compact', teacherOf: 'zh2en', order: 'alpha', seed: 1,
      show: { en: true, zh: true, pos: true, ex: true, exZh: true, src: true, ext: true, notes: false, answers: true }, perPage: 0, font: 'md', cols: 1, title: '', ...opt };
    localStorage.setItem(key, JSON.stringify({ ...cur, print }));
  }, { M, opt });
  /* 學習工具會把選項留在記憶體中，重新載入才會讀取新的設定 */
  await p.goto(BASE + '#/tools?tab=print');
  await p.reload();
  await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
  await p.waitForSelector('.pr-preview .pr-sheet', { timeout: 60000 });
  await p.waitForTimeout(400);
}

/* 在頁面內量測：每個 td.pr-w 的每個字 (以空白分開，<wbr> 前後是不同文字節點) 是否只佔一行 */
const measure = () => {
  const sheet = document.querySelector('.pr-preview .pr-sheet');
  const tds = [...sheet.querySelectorAll('td.pr-w')];
  const broken = [], multi = [];
  let tokens = 0;
  for (const td of tds) {
    const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const re = /\S+/g; let m;
      while ((m = re.exec(n.data))) {
        tokens++;
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        const tops = new Set([...r.getClientRects()].filter(x => x.width > 0).map(x => Math.round(x.top)));
        if (tops.size > 1) broken.push(td.textContent);
      }
    }
    if (td.getClientRects()[0] && td.textContent.includes('/')) {
      const lh = parseFloat(getComputedStyle(td).lineHeight) || 20;
      if (td.clientHeight > lh * 1.6) multi.push(td.textContent);
    }
  }
  const ths = [...sheet.querySelectorAll('th')];
  const thBroken = ths.filter(th => { const r = document.createRange(); r.selectNodeContents(th); return new Set([...r.getClientRects()].filter(x => x.width > 0).map(x => Math.round(x.top))).size > 1; }).map(th => th.textContent);
  const firstW = sheet.querySelector('td.pr-w');
  const fs = firstW ? parseFloat(getComputedStyle(firstW).fontSize) : 0;
  const tables = [...sheet.querySelectorAll('table.pr-table')].map(t => { const td = t.querySelector('td.pr-w'); return td ? Math.round(td.getBoundingClientRect().width * 10) / 10 : null; }).filter(x => x != null);
  return { rows: tds.length, tokens, broken: [...new Set(broken)], multi: [...new Set(multi)].slice(0, 6), thBroken, fs, colW: firstW ? firstW.getBoundingClientRect().width : 0,
    wcol: sheet.style.getPropertyValue('--pr-wcol'), tables, heads: ths.map(th => th.textContent),
    lv: [...sheet.querySelectorAll('td.pr-c-yr')].map(td => td.textContent) };
};

/* W01：最寬的字 (依資料量測) */
const info = await p.evaluate(async ({ M }) => {
  const { getData } = await import(M + 'data.js');
  const t = await import(M + 'views/tools.js');
  const all = getData().allEntries;
  const r = t.wordColEm(all);
  /* 以 DOM 獨立量測同一個字型的每個字，確認量測結果確實是最寬的 */
  const s = document.createElement('span');
  s.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;font:700 100px var(--font-serif)';
  document.body.appendChild(s);
  let max = 0, word = '';
  const seen = new Set();
  for (const e of all) for (const tok of t.wordTokens(e.headword)) { if (seen.has(tok)) continue; seen.add(tok); s.textContent = tok; const w = s.getBoundingClientRect().width / 100; if (w > max) { max = w; word = tok; } }
  s.remove();
  return { n: all.length, em: r.em, word: r.word, domMax: max, domWord: word };
}, { M });
ok('W01 單字欄寬依收錄的全部詞條量測 (最寬的字)', info.n >= 6000 && info.em > 0 && info.word === info.domWord && info.em >= info.domMax, `${info.n} 個詞條、最寬的字 ${info.word}、${info.em}em (DOM 量測 ${info.domWord} ${info.domMax.toFixed(3)}em)`);

/* W02：Level 1～6 精簡單字表 */
for (const L of [1, 2, 3, 4, 5, 6]) {
  await openPrint({ years: [L] });
  const m = await p.evaluate(measure);
  const need = info.em * m.fs;
  ok(`W02 Level ${L} 精簡單字表：沒有單字被拆成兩行、表頭不拆字、欄寬 ≥ 最寬的字`, m.rows >= 1000 && !m.broken.length && !m.thBroken.length && m.colW + 0.5 >= need,
    `${m.rows} 列、${m.tokens} 個字、拆字 ${m.broken.length}${m.broken.length ? ' (' + m.broken.slice(0, 5).join('、') + ')' : ''}、表頭拆字 ${m.thBroken.join('/') || 0}、欄寬 ${m.colW.toFixed(1)}px ≥ ${need.toFixed(1)}px${m.multi.length ? '、斜線後換行：' + m.multi.join('、') : ''}`);
  if (L === 6) {
    const lvOk = m.heads.includes('級別') && !m.heads.some(h => /年度/.test(h)) && m.lv.length === m.rows && m.lv.every(x => x === 'Level 6');
    ok('W06 精簡單字表：「年度」欄改為「級別」，內容為 Level N', lvOk, `表頭 ${m.heads.join('｜')}；級別欄 ${[...new Set(m.lv)].join('/')}`);
    if (SHOTS) {
      await p.locator('.pr-preview').evaluate(el => { el.scrollTop = 0; el.scrollIntoView(); });
      const b = await p.locator('.pr-preview .pr-sheet').boundingBox();
      await p.screenshot({ path: join(SHOTS, 'compact-L6.png'), clip: { x: b.x, y: Math.max(0, b.y), width: b.width, height: 760 } });
    }
  }
}
/* 含多種拼法的級別 (chairperson/chair/chairman/chairwoman 等) 檢查只在斜線後換行 */
{
  await openPrint({ years: [] , src: 'all' });
  const m = await p.evaluate(measure);
  ok('W02 全部字庫 (前 1,200 個)：沒有單字被拆成兩行', m.rows > 0 && !m.broken.length, `${m.rows} 列、拆字 ${m.broken.length}`);
}

/* W03：每頁 30 個，各表格欄寬一致 */
await openPrint({ years: [6], perPage: 30 });
{
  const m = await p.evaluate(measure);
  const same = m.tables.length > 10 && m.tables.every(w => Math.abs(w - m.tables[0]) < 0.6);
  ok('W03 分頁後每一頁的單字欄寬度相同', same && !m.broken.length, `${m.tables.length} 個表格、寬度 ${[...new Set(m.tables)].join('/')}px`);
}

/* W04：小／大字級 */
for (const font of ['sm', 'lg']) {
  await openPrint({ years: [5], font });
  const m = await p.evaluate(measure);
  ok(`W04 字級 ${font}：不拆字、欄寬跟著字級 (≥ ${info.em}em)`, !m.broken.length && !m.thBroken.length && m.colW + 0.5 >= info.em * m.fs, `字級 ${m.fs}px、欄寬 ${m.colW.toFixed(1)}px、拆字 ${m.broken.length}`);
}

/* W05：列印 (A4 可列印寬度 186mm ≈ 703px，print 媒體) */
await openPrint({ years: [6] });
await p.setViewportSize({ width: 703, height: 1000 });
await p.evaluate(() => document.body.classList.add('pr-printing'));
await p.emulateMedia({ media: 'print' });
await p.waitForTimeout(300);
{
  const m = await p.evaluate(measure);
  ok('W05 列印 (A4、print 媒體)：不拆字、表頭不拆字', m.rows >= 1000 && !m.broken.length && !m.thBroken.length && m.colW + 0.5 >= info.em * m.fs, `欄寬 ${m.colW.toFixed(1)}px、拆字 ${m.broken.length}、表頭拆字 ${m.thBroken.length}`);
  if (SHOTS) {
    await p.screenshot({ path: join(SHOTS, 'print-L6-a4.png'), clip: { x: 0, y: 0, width: 703, height: 1000 } });
  }
}
await p.emulateMedia({ media: 'screen' });
await p.evaluate(() => document.body.classList.remove('pr-printing'));
await p.setViewportSize({ width: 1280, height: 900 });

/* W06：考前重點清單、完整講義、多義字比較講義 */
await openPrint({ years: [3], format: 'exam' });
{
  const m = await p.evaluate(measure);
  ok('W06 考前重點清單：「年度數」改為「級別」，內容為 Level N，不拆字', m.heads.includes('級別') && !m.heads.some(h => /年度/.test(h)) && m.lv.length === m.rows && m.lv.every(x => x === 'Level 3') && !m.broken.length,
    `表頭 ${m.heads.join('｜')}；級別欄 ${[...new Set(m.lv)].join('/')}`);
}
for (const [format, L] of [['full', 2], ['poly', 4]]) {
  await openPrint({ years: [L], format });
  const yrs = await p.evaluate(() => [...document.querySelectorAll('.pr-preview .pr-yrs')].map(x => x.textContent));
  ok(`W06 ${format === 'full' ? '完整講義' : '多義字比較講義'}：標題列顯示 Level ${L}`, yrs.length > 0 && yrs.every(x => x.endsWith(`Level ${L}`)), `${yrs.length} 個、例：${yrs[0] || ''}`);
}

ok('W07 沒有頁面錯誤', !errors.length, errors.join(' | '));

await browser.close();
server.kill();
const pass = results.filter(r => r.pass).length;
console.log(`\n${pass}/${results.length} 通過`);
if (args.out) writeFileSync(args.out, JSON.stringify({ pass, total: results.length, results }, null, 2));
process.exit(pass === results.length ? 0 : 1);
