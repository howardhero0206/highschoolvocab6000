#!/usr/bin/env node
/* ==========================================================================
   端對端情境測試＋響應式＋截圖
   用法：node tests/e2e/scenarios.mjs [--shots <截圖資料夾>] [--partial <data>] [--large <data>]
   情境：
     official：正式 data/ (Phase 2：100 個試行詞條已核准)：統計與 manifest 一致、所有頁面可開啟、其他詞條顯示「教材建置中」
     partial ：模擬 150 詞條／201 字義核准：可標記、單字卡、未核准詞條不能學習且不列入統計
     large   ：模擬 6,012 詞條／12,024 字義：開機、字庫、搜尋時間
     mobile  ：手機版 (390×844) 各頁無水平捲動；自我測驗摘要 2×2 小資訊格
   模擬資料由 tests/fixtures/make_mock_content.py 產生並以 tools/build_data.py --out 建置到 /tmp，
   測試伺服器以 --data 提供，不會寫入本 repo 的 data/。
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = args.shots ? resolve(args.shots) : null;
const PARTIAL = resolve(args.partial || '/tmp/v6k-mock-partial/data');
const LARGE = resolve(args.large || '/tmp/v6k-mock-large/data');
const ROUTES = ['', 'library', 'flashcards', 'review', 'quiz', 'planner', 'my', 'gsat', 'analytics', 'tools', 'settings'];
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function withServer(port, data, fn) {
  const a = [join(ROOT, 'tests', 'serve.mjs'), '--port', String(port)];
  if (data) a.push('--data', data);
  if (args.site) a.push('--root', resolve(args.site)); // 部署產物測試 (tools/build_site.mjs 的輸出)
  const srv = spawn('node', a, { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 500));
  try { return await fn(`http://localhost:${port}/highschoolvocab6000/`); } finally { srv.kill(); }
}
async function page(browser, opts = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  return p;
}
const boot = async (p, url) => { await p.goto(url); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); };
const txt = (p, sel) => p.locator(sel).first().innerText().catch(() => '');
const num = s => Number(String(s).replace(/[^\d]/g, '')) || 0;

(async () => {
  const browser = await chromium.launch();

  /* ---------- official (Phase 2：正式 data/ 為 100 個試行詞條；題目未核准、Derived 規則未授權) ---------- */
  await withServer(8781, null, async base => {
    const p = await page(browser, { viewport: { width: 1280, height: 860 } });
    await boot(p, base);
    const mf = await p.evaluate(async () => (await fetch('/highschoolvocab6000/data/manifest.json')).json());
    ok('[official] 官方詞條 6,012', num(await txt(p, '[data-content="official"] .stat-value')) === mf.counts.official);
    ok('[official] 已完成教材詞條、已核准字義與 manifest 一致 (動態計算)', num(await txt(p, '[data-content="complete"] .stat-value')) === mf.counts.completeEntries && num(await txt(p, '[data-content="senses"] .stat-value')) === mf.counts.approvedSenses, `${mf.counts.completeEntries}/${mf.counts.approvedSenses}`);
    const range = await txt(p, '[data-content="range"] .stat-value');
    ok('[official] 可學習範圍 Level 1～6', [1, 2, 3, 4, 5, 6].every(n => range.includes('Level ' + n)) || /Level 1.*6/.test(range), range);
    const counts = await p.evaluate(async () => { const D = (await import('/highschoolvocab6000/js/data.js')).getData(); return { entries: D.entries.length, all: D.allEntries.length, senses: D.entries.reduce((n, e) => n + e.senses.length, 0) }; });
    ok('[official] 學習引擎只看到核准詞條', counts.entries === mf.counts.contentEntries && counts.all === 6012 && counts.senses === mf.counts.approvedSenses, JSON.stringify(counts));
    for (const r of ROUTES) { p.errs.length = 0; await p.goto(base + '#/' + r); await p.waitForTimeout(500); ok(`[official] #/${r || ''} 無錯誤`, !p.errs.length, p.errs.slice(0, 2).join(' | ')); }
    await p.goto(base + '#/library'); await p.waitForTimeout(800);
    // 第一頁可能已全部是完成教材 (Phase 4 起)：搜尋一個教材建置中的官方詞條 (取最長詞頭，避免 make 等常見字的搜尋結果因例句命中過多而不在第一頁)
    const pendWord = await p.evaluate(async () => { const D = (await import('/highschoolvocab6000/js/data.js')).getData(); const ready = new Set(D.entries.map(e => e.entryId || e.id)); const hw = x => x.headword || x.officialHeadword || x.word || ''; const e = D.allEntries.filter(x => !ready.has(x.entryId || x.id)).sort((a, b) => hw(b).length - hw(a).length)[0]; return e ? hw(e) : ''; });
    if (pendWord) {
      await p.locator('main input[type="search"]').first().fill(pendWord); await p.waitForTimeout(600);
      const pend = await p.locator('article.pending, article.entry.pending').count();
      ok('[official] 字庫顯示教材建置中詞條', pend > 0 && (await p.locator('main').innerText()).includes('教材建置中'), pend + ' 張');
    } else {
      // 第十輪起 6,012 詞條全部核准：字庫沒有教材建置中詞條，說明文字改為全部開放 (教材建置中顯示由 partial 模擬資料測試)
      ok('[official] 全部官方詞條已核准，字庫沒有教材建置中詞條', counts.entries === mf.counts.official && (await p.locator('article.pending').count()) === 0 && (await p.locator('main').innerText()).includes('全部官方詞條都已開放學習'), counts.entries);
    }
    ok('[official] 未核准詞條沒有熟悉度按鈕', (await p.locator('article.pending [data-act="lv"]').count()) === 0);
    // 試行詞條：字庫標記熟悉度 → 單字卡 → 智慧複習
    await p.locator('input[type=search]').first().fill('ability'); await p.waitForTimeout(900);
    const lvBtn = p.locator('article:not(.pending) [data-act="lv"][data-v="2"]').first();
    ok('[official] 試行詞條可標記熟悉度', (await lvBtn.count()) > 0);
    if (await lvBtn.count()) { await lvBtn.click(); await p.waitForTimeout(500); }
    await p.goto(base + '#/flashcards'); await p.waitForTimeout(900);
    const startN = await txt(p, '[data-fc="start"]');
    ok('[official] 單字卡可用核准字義', /開始練習/.test(startN) && num(startN) > 0 && num(startN) <= mf.counts.approvedSenses, startN.replace(/\s+/g, ' '));
    await p.goto(base + '#/review'); await p.waitForTimeout(900);
    ok('[official] 智慧複習頁可開啟', !p.errs.length && (await p.locator('main').innerText()).length > 20);
    const learned = await p.evaluate(async () => { const S = await import('/highschoolvocab6000/js/store.js'); return S.allSenseRecs().filter(r => r.level > 0).length; });
    ok('[official] 熟悉度紀錄寫入', learned >= 1, learned);
    await p.context().close();
  });

  /* ---------- partial ---------- */
  await withServer(8782, PARTIAL, async base => {
    const p = await page(browser, { viewport: { width: 1280, height: 860 } });
    await boot(p, base);
    ok('[partial] 已完成教材詞條 150', num(await txt(p, '[data-content="complete"] .stat-value')) === 150);
    ok('[partial] 已核准字義 201', num(await txt(p, '[data-content="senses"] .stat-value')) === 201);
    ok('[partial] 可學習範圍 Level 1、Level 2', (await txt(p, '[data-content="range"] .stat-value')).includes('Level 1') && (await txt(p, '[data-content="range"] .stat-value')).includes('Level 2'));
    const counts = await p.evaluate(async () => { const D = (await import('/highschoolvocab6000/js/data.js')).getData(); return { entries: D.entries.length, all: D.allEntries.length, senses: D.entries.reduce((n, e) => n + e.senses.length, 0) }; });
    ok('[partial] 學習引擎只看到核准詞條', counts.entries === 150 && counts.all === 6012 && counts.senses === 201, JSON.stringify(counts));
    await p.goto(base + '#/library'); await p.waitForTimeout(800);
    const first = p.locator('article:not(.pending) [data-act="lv"][data-v="3"]').first();
    await first.click(); await p.waitForTimeout(600);
    await p.goto(base + '#/'); await p.waitForTimeout(800);
    const learned = await p.evaluate(async () => { const S = await import('/highschoolvocab6000/js/store.js'); return S.allSenseRecs().filter(r => r.level > 0).length; });
    ok('[partial] 在字庫標記熟悉度', learned >= 1, learned + ' 個字義');
    if (SHOTS) {
      for (const theme of ['light', 'dark']) {
        await p.evaluate(async t => (await import('/highschoolvocab6000/js/settings.js')).setSetting('theme', t), theme);
        await p.goto(base + '#/'); await p.waitForTimeout(600); await p.evaluate(async t => (await import('/highschoolvocab6000/js/settings.js')).setSetting('theme', t), theme);
        await p.screenshot({ path: join(SHOTS, `desktop-${theme}-home.png`) });
        await p.goto(base + '#/library'); await p.waitForTimeout(700); await p.evaluate(async t => (await import('/highschoolvocab6000/js/settings.js')).setSetting('theme', t), theme);
        await p.screenshot({ path: join(SHOTS, `desktop-${theme}-library.png`) });
      }
    }
    for (const r of ROUTES) { p.errs.length = 0; await p.goto(base + '#/' + r); await p.waitForTimeout(450); ok(`[partial] #/${r || ''} 無錯誤`, !p.errs.length, p.errs.slice(0, 2).join(' | ')); }
    await p.goto(base + '#/flashcards'); await p.waitForTimeout(800);
    const startN = await txt(p, '[data-fc="start"]');
    ok('[partial] 單字卡只計核准字義', /開始練習/.test(startN) && num(startN) > 0 && num(startN) <= 201, startN.replace(/\s+/g, ' '));
    const srsPending = await p.evaluate(async () => { const D = (await import('/highschoolvocab6000/js/data.js')).getData(); const ready = new Set(D.entries.flatMap(e => e.senses.map(s => s.senseId))); const S = await import('/highschoolvocab6000/js/store.js'); return S.allSenseRecs().filter(r => !ready.has(r.senseId || r.id)).length; });
    ok('[partial] 沒有未核准字義的學習紀錄', srsPending === 0);
    const unl = await p.evaluate(async () => { const D = (await import('/highschoolvocab6000/js/data.js')).getData(); const S = await import('/highschoolvocab6000/js/search.js'); const st = { ...S.defaultState(), learned: 'unlearned' }; return S.filterAndSort(D, st, { all: true }).items.length; });
    ok('[partial] 「尚未學習」篩選不含教材建置中詞條', unl === 149, unl);
    const merge = await p.evaluate(async () => {
      const D = (await import('/highschoolvocab6000/js/data.js')).getData(); const { buildDeck } = await import('/highschoolvocab6000/js/flashcards/deck.js');
      const e = D.entries.find(x => x.senses.length > 1 && x.senses.every(s => s.senseGroupId && s.senseGroupId === x.senses[0].senseGroupId));
      if (!e) return null;
      const scope = { items: [{ e, senses: e.senses }], entryCount: 1, senseCount: e.senses.length };
      const cfg = { unit: 'sense', mode: 'en-zh', order: 'original', size: 0, mixModes: [], years: [], parts: [] };
      const on = buildDeck(D, cfg, scope, { seed: 1, mergeGroups: true }).cards, off = buildDeck(D, cfg, scope, { seed: 1, mergeGroups: false }).cards;
      const spell = buildDeck(D, { ...cfg, mode: 'cloze' }, scope, { seed: 1, mergeGroups: true }).cards;
      return { word: e.headword, on: on.length, onSenses: on[0] && on[0].s.length, off: off.length, cloze: spell.length };
    });
    ok('[partial] 同義不同詞形單字卡預設合併、可改為分開', merge && merge.on === 1 && merge.onSenses === 2 && merge.off === 2, JSON.stringify(merge));
    await p.goto(base + '#/library?q=zoo'); await p.waitForTimeout(800);
    await p.locator('input[type=search]').first().fill('zoo'); await p.waitForTimeout(900);
    ok('[partial] 搜尋未核准詞條只顯示詞頭與教材建置中', (await p.locator('main').innerText()).includes('教材建置中'));
    await p.context().close();
  });

  /* ---------- large ---------- */
  await withServer(8783, LARGE, async base => {
    const p = await page(browser, { viewport: { width: 1280, height: 860 } });
    const t0 = Date.now(); await boot(p, base); const tBoot = Date.now() - t0;
    ok('[large] 開機 (6,012 詞條／12,024 字義) 小於 8 秒', tBoot < 8000, tBoot + ' ms');
    const t1 = Date.now(); await p.goto(base + '#/library'); await p.locator('article[data-eid]').first().waitFor(); const tLib = Date.now() - t1;
    ok('[large] 字庫第一次顯示小於 3 秒', tLib < 3000, tLib + ' ms');
    const t2 = Date.now(); await p.locator('input[type=search]').first().fill('ab'); await p.waitForTimeout(400); await p.locator('article[data-eid]').first().waitFor(); const tSearch = Date.now() - t2;
    ok('[large] 搜尋回應小於 2 秒', tSearch < 2000, tSearch + ' ms');
    const heap = await p.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null);
    ok('[large] JS heap', heap == null || heap < 400, heap + ' MB');
    for (const r of ['flashcards', 'review', 'quiz', 'analytics', 'planner']) { p.errs.length = 0; const t = Date.now(); await p.goto(base + '#/' + r); await p.waitForTimeout(400); ok(`[large] #/${r} 無錯誤`, !p.errs.length, (Date.now() - t) + ' ms ' + p.errs.slice(0, 1).join('')); }
    await p.context().close();
  });

  /* ---------- mobile ---------- */
  await withServer(8784, PARTIAL, async base => {
    const p = await page(browser, { ...devices['iPhone 13'] });
    await boot(p, base);
    for (const r of ROUTES) {
      await p.goto(base + '#/' + r); await p.waitForTimeout(450);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      ok(`[mobile] #/${r || ''} 無水平捲動`, over <= 1, over + ' px');
    }
    await p.goto(base + '#/quiz'); await p.waitForTimeout(900);
    const grid = await p.evaluate(() => { const kv = document.querySelector('.qz-summary .fc-sum-kv'); if (!kv) return null; const cs = getComputedStyle(kv); const items = [...kv.children].filter(x => getComputedStyle(x).display !== 'none'); const start = document.querySelector('.qz-summary .fc-start'); const sum = document.querySelector('.qz-summary'); return { cols: cs.gridTemplateColumns.split(' ').length, items: items.length, startW: start ? Math.round(start.getBoundingClientRect().width) : 0, sumW: Math.round(sum.getBoundingClientRect().width), h: Math.round(sum.getBoundingClientRect().height) }; });
    ok('[mobile] 自我測驗摘要 2×2 小資訊格', grid && grid.cols === 2 && grid.items === 4, JSON.stringify(grid));
    ok('[mobile] 全寬扁平主按鈕', grid && grid.startW >= grid.sumW - 30, grid && `${grid.startW}/${grid.sumW}`);
    if (SHOTS) {
      for (const theme of ['light', 'dark']) {
        for (const r of ['', 'library', 'quiz']) {
          await p.goto(base + '#/' + r); await p.waitForTimeout(700); await p.evaluate(async t => (await import('/highschoolvocab6000/js/settings.js')).setSetting('theme', t), theme); await p.waitForTimeout(150);
          await p.screenshot({ path: join(SHOTS, `phone-${theme}-${r || 'home'}.png`) });
        }
      }
    }
    await p.context().close();
  });

  await browser.close();
  const failed = results.filter(r => !r.pass);
  writeFileSync('/tmp/v6k-scenarios-results.json', JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} 通過`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
