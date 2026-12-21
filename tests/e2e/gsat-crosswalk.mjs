#!/usr/bin/env node
/* ==========================================================================
   歷屆學測對照 (GSAT 111～115) E2E (Playwright Chromium)
   用法：node tests/e2e/gsat-crosswalk.mjs [--port 8831] [--out e2e-gsat-crosswalk.json] [--axe <axe.min.js>] [--shots <截圖資料夾>]
   兩種資料：
     正式 data/          ：尚未經 Howard 核准時沒有對照檔 → 「建置中」狀態 (核准後改測上線狀態的一致性)
     暫存測試資料 (/tmp)  ：tests/fixtures/make_crosswalk_data.py 以建置工具同一個 runtime_doc 產生 (只供測試)
   測試：
     G01 未核准：分頁顯示建置中與 0 個、字庫沒有學測標籤、測驗／計畫／複習的歷屆高頻標示建置中
     G02 上線：說明 (範圍、不代表完整頻率、考題字義經 ChatGPT 判定及 Howard 確認)、學年度分布總和＝對照詞條數、高頻數＝資料計算
     G03 篩選：全部／≥2／≥3、學年度、大題、只看尚未熟練、排序、載入更多；變更選單後焦點留在原選單
     G04 練習：單字卡、自我測驗、智慧複習交接、存成單字本、CSV (列數＝詞條數＋1)
     G05 字庫詞條「學測 113・114・115」標籤；沒有對照的詞條沒有標籤；只有詞頭相符的出處另外標示
     G06 其他入口：測驗設定、學習計畫、智慧複習設定不再顯示建置中；智慧單字本「歷屆高頻」字義數＝高頻詞條的全部字義
     G07 版面：320／390／768／1280px × 淺色／深色無水平溢位、唯一 h1；axe (critical／serious 0)；沒有頁面錯誤
     G08 (G1-13) 字義數標示為所列詞條的本站字義；單字卡、智慧複習、自我測驗、單字本的實際帶入範圍；
         CSV 與目前學年度／大題篩選一致 (出處欄只列篩選範圍內、全部出處的統計另欄標明)；學生端文字用「妳」及半形括號
     G09 列印講義：精簡單字表、考前重點清單的「學測」欄＝出現學年度；完整講義標題列標示學測學年度；未上線時沒有學測欄
     G10 (G1-12) 錯誤資料降級：執行期對照檔標頭正確但含空值列 (manifest 雜湊也一致) → 學測對照顯示建置中、字庫照常載入、沒有頁面錯誤
     G11 (G3) 字義層：每筆詞性相符的出處標示考題字義 (與資料逐筆相同) 或「本站未收錄」；只有詞頭相符不標；
         字庫字義旁「學測 年度」標籤＝該字義經確認的學年度；CSV 有考題字義欄
     G12 單字卡 (與智慧複習共用卡面)：正面標示詞條出現的學測年度、背面另標考題字義的年度 (只標學年度)；7 種模式；設定可關閉
     G13 版面方案 B：說明預設收合、點開看全文與分布且篩選後保持展開；計數按鈕＝目前篩選下的詞條數；三個下拉 390px 同一列、320px 兩列；
         練習方塊寫明帶入範圍；切換計數按鈕及開關後焦點留在原處；說明展開時 axe
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8831), PORT2 = PORT + 1;
const base = port => `http://localhost:${port}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const SHOTS = args.shots ? resolve(args.shots) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
const ev = (p, fn, a) => p.evaluate(fn, a);
function axeSource() {
  const cands = [args.axe];
  try { cands.push(require.resolve('axe-core/axe.min.js')); } catch (e) { /* 未安裝 */ }
  for (const c of cands) { if (!c || c === true) continue; try { return readFileSync(c, 'utf8'); } catch (e) { /* 下一個 */ } }
  return null;
}
const AXE = axeSource();

const FIX = mkdtempSync(join(tmpdir(), 'v6k-xw-e2e-'));
execFileSync('python3', [join(ROOT, 'tests/fixtures/make_crosswalk_data.py'), FIX], { stdio: 'pipe' });
const DOC = JSON.parse(readFileSync(join(ROOT, 'content/crosswalk/gsat-111-115.json'), 'utf8'));
const OFFICIAL_MF = JSON.parse(readFileSync(join(ROOT, 'data/manifest.json'), 'utf8'));
const officialHasCrosswalk = !!(OFFICIAL_MF.crosswalk && OFFICIAL_MF.crosswalk.path);

const s1 = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
const s2 = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT2), '--data', FIX], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 700));
const browser = await chromium.launch();

async function newPage(port, { width = 390, height = 844, dark = false, mobile = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', isMobile: mobile, hasTouch: mobile, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true });
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
  await p.goto(base(port));
  await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
  p.port = port;
  return p;
}
async function go(p, hash, sel) {
  await p.goto(base(p.port) + '#/'); await p.goto(base(p.port) + hash);
  if (sel) await p.waitForSelector(sel, { timeout: 30000 });
  await p.waitForTimeout(300);
}
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, name + '.png'), fullPage: false }); };
async function axeRun(p) {
  if (!AXE) return null;
  await p.addScriptTag({ content: AXE });
  return ev(p, async () => { const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }); return r.violations.filter(v => ['critical', 'serious'].includes(v.impact)).map(v => `${v.id}(${v.nodes.length}) ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' / ')}`); });
}
const axeOk = (name, v) => ok(name, v === null || !v.length, v === null ? '未安裝 axe-core，略過' : v.join(' | '));
const count = p => ev(p, () => { const m = /符合\s*([\d,]+)\s*個詞條/.exec(document.querySelector('.gs-count')?.textContent || ''); return m ? Number(m[1].replace(/,/g, '')) : -1; });
const truth = p => ev(p, async M => {
  const d = (await import(M + 'data.js')).getData();
  const L = d.entries.filter(e => e._.years.length);
  return { linked: L.length, hf: L.filter(e => e._.years.length >= 2).length, hf3: L.filter(e => e._.years.length >= 3).length,
    hfSenses: L.filter(e => e._.years.length >= 2).reduce((n, e) => n + e.senses.length, 0),
    y115: L.filter(e => e._.gsat.some(r => r.year === 115)).length, vocab: L.filter(e => e._.gsat.some(r => r.part.code === 'vocab')).length,
    info: d.crosswalk };
}, M);

try {
  /* ---------------- G01 正式 data/ ---------------- */
  {
    const p = await newPage(PORT);
    await go(p, '#/gsat?tab=freq', '.gs-body');
    const txt = await p.locator('main').innerText();
    if (!officialHasCrosswalk) {
      ok('[G01] 未核准：歷屆學測對照顯示建置中、已建立對照 0 個', /建置中/.test(txt) && /已建立對照的詞條\s*0 個/.test(txt), txt.slice(0, 80));
      await go(p, '#/library', 'input[type="search"]');
      await p.fill('input[type="search"]', 'emerge'); await p.waitForTimeout(600);
      ok('[G01] 未核准：字庫沒有學測標籤', (await p.locator('.gsat-badge').count()) === 0);
      await go(p, '#/quiz', '[data-qa="start"]');
      const q = await p.locator('main').innerText();
      ok('[G01] 未核准：測驗設定的歷屆高頻標示建置中', /歷屆高頻 \(對照資料建置中\)/.test(q) || !/歷屆高頻/.test(q), (q.match(/歷屆高頻[^\n]{0,12}/) || [''])[0]);
      const t = await truth(p);
      ok('[G01] 未核准：資料層沒有對照、沒有歷屆高頻', !t.info.available && t.linked === 0 && t.hf === 0, JSON.stringify({ linked: t.linked, hf: t.hf }));
    } else {
      const t = await truth(p);
      ok('[G01] 正式 data/ 已有 Howard 核准的對照：詞條數與對照檔一致', t.info.available && t.linked === DOC.counts.linkedEntries && t.hf === DOC.counts.highFrequencyEntries, JSON.stringify({ linked: t.linked, hf: t.hf }));
    }
    ok('[G01] 沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
  }

  /* ---------------- G02～G06 對照上線 (測試資料) ---------------- */
  const p = await newPage(PORT2);
  const T = await truth(p);
  ok('[G02] 對照資料載入：詞條、高頻與對照檔 counts 一致', T.info.available && T.linked === DOC.counts.linkedEntries && T.hf === DOC.counts.highFrequencyEntries, JSON.stringify({ linked: T.linked, hf: T.hf, hf3: T.hf3 }));
  await go(p, '#/gsat?tab=freq', '[data-gs-list]');
  await shot(p, 'phone-freq-top');
  {
    await p.click('.gs-info > summary'); await p.waitForTimeout(150);
    const txt = await p.locator('main').innerText();
    ok('[G02] 說明：範圍 111～115、不代表完整頻率、選項算出現、考題字義經人工確認', /111～115/.test(txt) && /不代表學測全文的完整出現頻率/.test(txt) && /誘答選項/.test(txt) && /每筆出處標示考題用的本站字義 \(經 ChatGPT 逐筆判定、Howard 確認\)/.test(txt) && /本站未收錄/.test(txt));
    ok('[G02] 頁首不再標示建置中', !/建置中/.test(await p.locator('.page-head').innerText()));
    const dist = await ev(p, () => [...document.querySelectorAll('.gs-dist-cell b')].map(b => Number(b.textContent.replace(/,/g, ''))));
    ok('[G02] 學年度分布總和＝對照詞條數；≥2 合計＝高頻數', dist.reduce((a, b) => a + b, 0) === T.linked && dist.slice(1).reduce((a, b) => a + b, 0) === T.hf, dist.join('/'));
    ok('[G02] 預設「全部」：符合詞條數＝對照詞條數', (await count(p)) === T.linked, await count(p));
    const first = await ev(p, () => [...document.querySelectorAll('[data-gs-list] > li')].slice(0, 3).map(li => li.querySelectorAll('.gs-years .badge').length));
    ok('[G02] 預設依出現學年度數排序 (前 3 名學年度數最多)', first.length === 3 && first.every(n => n === Math.max(...first)) && first[0] >= 3, first.join(','));
  }
  /* G03 篩選 */
  {
    await p.click('[data-gs="minYears"][data-v="2"]'); await p.waitForTimeout(200);
    ok('[G03] ≥ 2 個學年度＝歷屆高頻詞條數', (await count(p)) === T.hf, `${await count(p)}／${T.hf}`);
    ok('[G03] ≥ 2 時標示「歷屆高頻」', /歷屆高頻/.test(await p.locator('.gs-count').innerText()));
    await p.click('[data-gs="minYears"][data-v="3"]'); await p.waitForTimeout(200);
    ok('[G03] ≥ 3 個學年度', (await count(p)) === T.hf3, `${await count(p)}／${T.hf3}`);
    await p.click('[data-gs="minYears"][data-v="1"]'); await p.waitForTimeout(200);
    await p.selectOption('#gs-year', '115'); await p.waitForTimeout(200);
    const yrOk = await ev(p, () => [...document.querySelectorAll('[data-gs-list] > li')].every(li => [...li.querySelectorAll('.gs-src b')].every(b => b.textContent === '115')));
    ok('[G03] 學年度 115：詞條數正確、列出的出處都是 115', (await count(p)) === T.y115 && yrOk, `${await count(p)}／${T.y115}`);
    ok('[G03] 變更選單後焦點留在原選單', await ev(p, () => document.activeElement && document.activeElement.id) === 'gs-year');
    await p.selectOption('#gs-year', '0'); await p.selectOption('#gs-part', 'vocab'); await p.waitForTimeout(200);
    const partOk = await ev(p, () => [...document.querySelectorAll('[data-gs-list] .gs-src')].every(s => s.textContent.includes('詞彙題')));
    ok('[G03] 大題「詞彙題」：詞條數正確、出處都是詞彙題', (await count(p)) === T.vocab && partOk, `${await count(p)}／${T.vocab}`);
    await p.selectOption('#gs-part', ''); await p.selectOption('#gs-sort', 'alpha'); await p.waitForTimeout(200);
    const words = await ev(p, () => [...document.querySelectorAll('[data-gs-list] .gs-word')].slice(0, 6).map(a => a.textContent));
    ok('[G03] 排序「字母 A → Z」', JSON.stringify(words) === JSON.stringify(words.slice().sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))), words.join(','));
    const n0 = await p.locator('[data-gs-list] > li').count();
    await p.click('[data-gs="more"]'); await p.waitForTimeout(200);
    ok('[G03] 載入更多 (每次 40 個)', n0 === 40 && (await p.locator('[data-gs-list] > li').count()) === 80, `${n0}→${await p.locator('[data-gs-list] > li').count()}`);
    await p.click('.gs-weak'); await p.waitForTimeout(200);
    ok('[G03] 只看尚未熟練 (新使用者＝全部)', (await count(p)) === T.linked && await p.isChecked('[data-gs="onlyWeak"]'));
    await p.click('.gs-weak'); await p.waitForTimeout(200); await p.selectOption('#gs-sort', 'years');
  }
  /* G04 練習 */
  {
    await p.click('[data-gs="minYears"][data-v="2"]'); await p.waitForTimeout(200);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-gsa="csv"]')]);
    const csv = readFileSync(await dl.path(), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    ok('[G04] CSV：列數＝高頻詞條數＋標題列，含出處欄及匯出範圍', csv.length === T.hf + 1 && /範圍內出處/.test(csv[0]) && /匯出範圍/.test(csv[0]), csv.length);
    const before = await ev(p, async M => (await import(M + 'mine/mstore.js')).allLists({ archived: false }).length, M);
    await p.click('[data-gsa="save"]'); await p.waitForTimeout(500);
    const lists = await ev(p, async M => (await import(M + 'mine/mstore.js')).allLists({ archived: false }).map(l => ({ name: l.name, n: l.items.length })), M);
    ok('[G04] 存成單字本：字義數＝高頻詞條的全部字義', lists.length === before + 1 && lists.some(l => /歷屆學測字彙/.test(l.name) && l.n === T.hfSenses), JSON.stringify(lists.slice(-1)));
    await p.click('[data-gsa="flashcards"]'); await p.waitForTimeout(600);
    ok('[G04] 單字卡：交接到單字卡頁', /#\/flashcards/.test(p.url()), p.url().split('#')[1]);
    await go(p, '#/gsat?tab=freq', '[data-gs-list]');
    await p.click('[data-gsa="review"]'); await p.waitForTimeout(600);
    ok('[G04] 智慧複習：交接到複習頁', /#\/review/.test(p.url()), p.url().split('#')[1]);
    await go(p, '#/gsat?tab=freq', '[data-gs-list]');
    await p.click('[data-gsa="quiz"]'); await p.waitForTimeout(800);
    ok('[G04] 自我測驗：交接到測驗頁', /#\/quiz/.test(p.url()), p.url().split('#')[1]);
  }
  /* G05 字庫標籤 */
  {
    await go(p, '#/library', 'input[type="search"]');
    await p.fill('input[type="search"]', 'emerge'); await p.waitForTimeout(700);
    const badge = await ev(p, () => [...document.querySelectorAll('article')].filter(a => /^emerge\b/.test((a.querySelector('.entry-word')?.textContent || '').trim())).map(a => a.querySelector('.gsat-badge')?.textContent || ''));
    ok('[G05] 字庫 emerge 顯示「學測 113・114・115」', badge.includes('學測 113・114・115'), badge.join('|'));
    await p.fill('input[type="search"]', 'zebra'); await p.waitForTimeout(700);
    const nb = await ev(p, () => [...document.querySelectorAll('article')].filter(a => /^zebra/.test((a.querySelector('.entry-word')?.textContent || '').trim())).map(a => !!a.querySelector('.gsat-badge')));
    ok('[G05] 沒有對照的詞條沒有學測標籤', nb.length > 0 && nb.every(x => !x), nb.join(','));
    await shot(p, 'phone-library-badge');
    await go(p, '#/gsat?tab=freq', '[data-gs-list]');
    await p.selectOption('#gs-sort', 'alpha');
    const hwOnly = DOC.records.filter(r => r.links.every(l => l.level === 'headword')).length;
    let notes = 0;
    for (let i = 0; i < 20 && notes === 0; i++) {
      notes = await p.locator('.gs-src-note').count();
      if (!notes && await p.locator('[data-gs="more"]').count()) { await p.click('[data-gs="more"]'); await p.waitForTimeout(150); } else break;
    }
    ok('[G05] 只有詞頭相符 (詞性不同) 的出處另外標示', hwOnly > 0 && notes > 0, `${notes} 筆 (對照檔 ${hwOnly} 筆)`);
  }
  /* G11 (G3) 字義層 */
  {
    await go(p, '#/gsat?tab=freq', '[data-gs-list]');
    await p.selectOption('#gs-sort', 'alpha'); await p.waitForTimeout(200);
    for (let i = 0; i < 4 && await p.locator('[data-gs="more"]').count(); i++) { await p.click('[data-gs="more"]'); await p.waitForTimeout(150); }
    const chk = await ev(p, async M => {
      const { getData, splitPos } = await import(M + 'data.js');
      const d = getData();
      let items = 0, match = 0, none = 0, bad = [];
      for (const li of document.querySelectorAll('[data-gs-list] > li')) {
        const e = d.byId.get(li.dataset.eid);
        const want = (e._.gsat || []).map(r => (r.level !== 'pos' ? '' : r.sense ? r.sense : r.senseReview === 'no-match' ? '-' : '?'));
        const got = [...li.querySelectorAll('.gs-src')].map(x => { const n = x.querySelector('.gs-src-sense'); return !n ? '' : n.classList.contains('none') ? '-' : n.dataset.sense; });
        const txtOk = [...li.querySelectorAll('.gs-src-sense[data-sense]')].every(n => { const s = d.senseById.get(n.dataset.sense); const q = splitPos(s); return n.textContent === `考題字義${q.pos ? q.pos + ' ' : ''}${q.rest}`; });
        if (JSON.stringify(want) !== JSON.stringify(got) || !txtOk) bad.push(e.headword);
        items++; match += got.filter(x => x && x !== '-').length; none += got.filter(x => x === '-').length;
      }
      return { items, match, none, bad: bad.slice(0, 5), info: d.crosswalk };
    }, M);
    ok('[G11] 出處的考題字義與資料逐筆相同 (只有詞頭相符不標)', chk.items >= 160 && chk.match > 0 && !chk.bad.length, `${chk.items} 詞條、考題字義 ${chk.match}、本站未收錄 ${chk.none}；不符 ${chk.bad.join(',')}`);
    const pl = DOC.records.flatMap(r => r.links).filter(l => l.level === 'pos');
    ok('[G11] 資料層：考題字義與本站未收錄的出處數＝對照檔', chk.info.senseLayer && chk.info.senseMatched === pl.filter(l => l.review === 'match').length && chk.info.senseNoMatch === pl.filter(l => l.review === 'no-match').length && chk.info.testedSenses === DOC.counts.sense.confirmedSenses,
      JSON.stringify({ m: chk.info.senseMatched, n: chk.info.senseNoMatch, t: chk.info.testedSenses }));
    await p.selectOption('#gs-year', '0'); await p.waitForTimeout(100);
    let none = await p.locator('.gs-src-sense.none').count();
    for (let i = 0; i < 20 && !none && await p.locator('[data-gs="more"]').count(); i++) { await p.click('[data-gs="more"]'); await p.waitForTimeout(120); none = await p.locator('.gs-src-sense.none').count(); }
    ok('[G11] 本站未收錄的出處標示「考題字義 本站未收錄」', none > 0 && /^考題字義本站未收錄$/.test(await p.locator('.gs-src-sense.none').first().textContent()), none);
    await shot(p, 'phone-freq-sense');
    /* 字庫：字義旁的學測標籤 */
    const hw = await ev(p, async M => {
      const d = (await import(M + 'data.js')).getData();
      const e = d.entries.find(x => x.headword === 'emerge');
      return { eid: e.entryId, want: e.senses.filter(s => s._.gsatYears.length).map(s => ({ sid: s.senseId, t: `學測 ${s._.gsatYears.join('・')}` })) };
    }, M);
    await go(p, '#/library', 'input[type="search"]');
    await p.fill('input[type="search"]', 'emerge'); await p.waitForTimeout(700);
    const chips = await ev(p, eid => [...document.querySelectorAll('.sense[data-sid]')].filter(n => n.dataset.sid.startsWith(eid + '-')).map(n => ({ sid: n.dataset.sid, t: n.querySelector('.sense-gsat')?.textContent || '' })).filter(x => x.t), hw.eid);
    ok('[G11] 字庫 emerge：考題字義旁的「學測 年度」標籤與資料相同，其他字義沒有', hw.want.length > 0 && JSON.stringify(chips) === JSON.stringify(hw.want), JSON.stringify(chips));
    await shot(p, 'phone-library-sense-chip');
    ok('[G11] 沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
  }
  /* G12 單字卡 (智慧複習共用卡面)：學測年度，只標學年度 */
  {
    /* 從歷屆高頻交接到單字卡；已有未完成的一輪時選「放棄並開始新的一輪」 */
    const startCards = async () => {
      await go(p, '#/gsat?tab=freq', '[data-gs-list]');
      await p.click('[data-gs="minYears"][data-v="2"]'); await p.waitForTimeout(200);
      await p.click('[data-gsa="flashcards"]');
      await p.waitForSelector('.fc-front .fc-word, .modal .modal-actions .btn.primary', { timeout: 30000 });
      if (await p.locator('.modal .modal-actions .btn.primary').count()) await p.click('.modal .modal-actions .btn.primary');
    };
    await startCards();
    await p.waitForSelector('.fc-front .fc-word', { timeout: 30000 });
    /* 目前這張卡：正面＝詞條學年度；背面＝詞條學年度＋各字義經確認的學年度 (兩面都在 DOM，背面 inert) */
    const cardChk = () => ev(p, async M => {
      const d = (await import(M + 'data.js')).getData();
      const yrs = ys => (ys && ys.length ? `學測 ${ys.join('・')}` : '');
      const sn = [...document.querySelectorAll('.fc-back .fc-sense[data-sid]')];
      const e = d.byId.get(sn[0].dataset.sid.replace(/-S\d{3}$/, ''));
      const front = [...document.querySelectorAll('.fc-front .fc-gsat')].map(n => n.textContent);
      const head = [...document.querySelectorAll('.fc-back .fc-back-gsat .gsat-badge')].map(n => n.textContent);
      const senses = sn.map(n => ({ want: yrs(d.senseById.get(n.dataset.sid)._.gsatYears), got: [...n.querySelectorAll('.fc-sense-gsat')].map(x => x.textContent).join('|') }));
      const want = yrs(e._.years);
      return { w: e.headword, want, ok: JSON.stringify(front) === JSON.stringify(want ? [want] : []) && JSON.stringify(head) === JSON.stringify(want ? [want] : []) && senses.every(x => x.want === x.got),
        sense: senses.filter(x => x.got).length, plain: senses.filter(x => !x.got).length, front: front.join('|') };
    }, M);
    const seen = [];
    for (let i = 0; i < 8; i++) {
      seen.push(await cardChk());
      if (!(await p.locator('[data-fc="skip"]').count())) break;
      await p.click('[data-fc="skip"]'); await p.waitForTimeout(250);
      if (!(await p.locator('.fc-front .fc-word').count())) break;
    }
    ok('[G12] 單字卡正面標示詞條出現的學測年度、背面另標考題字義的年度，與資料逐張相同', seen.length >= 5 && seen.every(x => x.ok && x.want) && seen.some(x => x.sense),
      seen.map(x => `${x.w} ${x.front}${x.ok ? '' : ' ✗'}`).slice(0, 6).join('；'));
    /* 卡面模組：每種學習模式、有／沒有學測出處、設定開／關 */
    const R = await ev(p, async M => {
      const d = (await import(M + 'data.js')).getData();
      const F = await import(M + 'flashcards/render.js');
      const yes = d.entries.find(e => e._.years.length >= 2 && e.senses.length >= 2 && e.senses.some(s => s._.gsatYears.length) && e.senses.some(s => !s._.gsatYears.length));
      const no = d.entries.find(e => !e._.years.length && e.senses.length);
      const FC = { frontPos: true, frontSource: false, frontGsat: true, showPos: true, showExEn: true, showExZh: true, showSource: true, showGsat: true, showExtended: true };
      const ctx = fc => ({ fc, state: {}, speechOK: true, level: () => 0, cloze: () => ({ ok: true, parts: [{ t: 'text', s: 'It is ' }, { t: 'ans', s: 'x' }] }), note: null });
      const dom = h => { const el = document.createElement('div'); el.innerHTML = h; return el; };
      const out = [];
      for (const m of ['en-zh', 'zh-en', 'cloze', 'listen-meaning', 'listen-spell', 'original', 'multi']) {
        for (const [tag, e] of [['yes', yes], ['no', no]]) {
          for (const on of [true, false]) {
            const card = { e: e.entryId, s: (m === 'multi' || m === 'original' ? e.senses : [e.senses[0]]).map(s => s.senseId), u: m === 'multi' || m === 'original' ? 'e' : 's', m, x: m === 'cloze' ? e.senses[0].senseId : undefined };
            const model = F.cardModel(card, d);
            const fc = { ...FC, frontGsat: on, showGsat: on };
            const f = dom(F.frontHTML(card, model, ctx(fc))), b = dom(F.backHTML(card, model, ctx(fc)));
            const want = on && e._.years.length ? `學測 ${e._.years.join('・')}` : '';
            const fr = [...f.querySelectorAll('.fc-gsat')].map(n => n.textContent).join('|');
            const hd = [...b.querySelectorAll('.fc-back-gsat .gsat-badge')].map(n => n.textContent).join('|');
            const sOk = [...b.querySelectorAll('.fc-sense[data-sid]')].every(n => [...n.querySelectorAll('.fc-sense-gsat')].map(x => x.textContent).join('|') === (on && d.senseById.get(n.dataset.sid)._.gsatYears.length ? `學測 ${d.senseById.get(n.dataset.sid)._.gsatYears.join('・')}` : ''));
            const noType = !/題|閱讀|詞彙|綜合|混合|篇章/.test(fr + hd + [...b.querySelectorAll('.fc-sense-gsat')].map(n => n.textContent).join(''));
            out.push({ k: `${m}/${tag}/${on ? 'on' : 'off'}`, ok: fr === want && hd === want && sOk && noType });
          }
        }
      }
      return { yes: yes.headword, no: no.headword, bad: out.filter(x => !x.ok).map(x => x.k), n: out.length };
    }, M);
    ok('[G12] 卡面 7 種模式：有學測出處才標年度 (只標學年度，不標題型)；設定關閉後不顯示', R.n === 28 && !R.bad.length, `${R.yes}／${R.no}；${R.bad.join(',') || '28 種組合全部相同'}`);
    /* 設定：正面、背面各有「顯示學測年度」開關 (預設開啟)，關閉後卡面立即不顯示 */
    await startCards();
    await p.waitForSelector('.fc-front .fc-gsat', { timeout: 30000 });
    await shot(p, 'phone-flashcard-gsat-front');
    await p.keyboard.press('Space'); await p.waitForTimeout(700);
    await shot(p, 'phone-flashcard-gsat-back');
    await p.keyboard.press('Space'); await p.waitForTimeout(500);
    await p.click('[data-fc="open-settings"]'); await p.waitForSelector('[data-fcset="frontGsat"]');
    const sw = await ev(p, () => ['frontGsat', 'showGsat'].map(k => { const i = document.querySelector(`[data-fcset="${k}"]`); return { k, on: i.checked, t: i.closest('.switch-row').querySelector('.t').textContent, g: i.closest('.fgroup').querySelector('.fgroup-title').textContent }; }));
    ok('[G12] 單字卡設定：卡片正面、卡片背面各有「顯示學測年度」(預設開啟)', sw[0].on && sw[1].on && sw.every(x => x.t === '顯示學測年度') && sw[0].g === '卡片正面' && sw[1].g === '卡片背面', JSON.stringify(sw));
    await p.locator('[data-fcset="frontGsat"]').evaluate(i => i.click()); await p.locator('[data-fcset="showGsat"]').evaluate(i => i.click()); await p.waitForTimeout(400);
    const off = await ev(p, () => document.querySelectorAll('.fc-gsat, .fc-back-gsat, .fc-sense-gsat').length);
    await p.locator('[data-fcset="frontGsat"]').evaluate(i => i.click()); await p.locator('[data-fcset="showGsat"]').evaluate(i => i.click()); await p.waitForTimeout(400);
    const back = await ev(p, () => document.querySelectorAll('.fc-front .fc-gsat').length);
    ok('[G12] 關閉後卡面不顯示學測年度，重新開啟後恢復', off === 0 && back === 1, `${off}／${back}`);
    await p.click('[data-fcset-act="close"]').catch(() => {}); await p.waitForTimeout(300);
    /* axe 只檢查卡面 (正面、翻面後的背面)；卡片下方評價按鈕的對比是既有問題，不在本項範圍 */
    const axeFace = async sel => (AXE ? ev(p, async sel => { const r = await window.axe.run({ include: [[sel]] }, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }); return r.violations.filter(v => ['critical', 'serious'].includes(v.impact)).map(v => `${v.id}(${v.nodes.length}) ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' / ')}`); }, sel) : null);
    if (AXE && !(await ev(p, () => !!window.axe))) await p.addScriptTag({ content: AXE });
    const a1 = await axeFace('.fc-front');
    await p.keyboard.press('Space'); await p.waitForTimeout(700);
    const a2 = await axeFace('.fc-back');
    axeOk('[G12] axe：單字卡卡面 (正面、背面的學測年度)', a1 === null ? null : [...a1, ...a2]);
    ok('[G12] 沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
  }
  /* G06 其他入口 */
  {
    await go(p, '#/quiz', '[data-qa="start"]');
    const q = await p.locator('main').innerText();
    ok('[G06] 測驗設定：歷屆高頻不再標示建置中', !/對照資料建置中/.test(q));
    const sm = await ev(p, async M => { const s = await import(M + 'mine/smart.js'); return { n: s.smartIds('highfreq').length, desc: s.SMART_BY_KEY.highfreq.desc }; }, M);
    ok('[G06] 智慧單字本「歷屆高頻」字義數＝高頻詞條的全部字義，說明不再寫建置中', sm.n === T.hfSenses && !/建置中/.test(sm.desc), `${sm.n}／${T.hfSenses}`);
    await go(p, '#/review?tab=settings', 'main');
    const rv = await p.locator('main').innerText();
    ok('[G06] 智慧複習：高頻優先的說明不再寫建置中', !/對照資料 \(建置中\)/.test(rv));
    ok('[G06] 沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
  }
  await p.context().close();

  /* ---------------- G08 (G1-13) 字義範圍標示、CSV 篩選 ---------------- */
  {
    const p = await newPage(PORT2);
    await go(p, '#/gsat?tab=freq', '[data-gs-list]');
    await p.click('[data-gs="minYears"][data-v="2"]'); await p.waitForTimeout(200);
    const T2 = await truth(p);
    const g = await ev(p, () => ({ count: document.querySelector('.gs-count').innerText, senses: Number((document.querySelector('[data-gs-senses]')?.textContent || '').replace(/,/g, '')),
      scope: document.querySelector('[data-gs-scope]')?.innerText || '', body: document.querySelector('.gs-body').innerText }));
    ok('[G08] 字義數標示為「所列詞條在本站的字義」，數字＝高頻詞條的全部本站字義', /所列詞條在本站的字義 /.test(g.scope) && g.senses === T2.hfSenses, `${g.senses}／${T2.hfSenses}`);
    const take = Math.min(T2.hfSenses, 500);
    const cap = await ev(p, () => Object.fromEntries([...document.querySelectorAll('[data-gsa]')].map(b => [b.dataset.gsa, b.innerText.replace(/\s+/g, ' ').trim()])));
    const wantCap = `${T2.hfSenses > 500 ? '前' : '全部'} ${take.toLocaleString('en-US')} 個字義`;
    ok('[G08] 練習方塊標示單字卡、智慧複習、自我測驗、單字本實際帶入範圍', cap.flashcards.endsWith(wantCap) && cap.review.endsWith(wantCap) && /隨機・最多 20 題$/.test(cap.quiz) && /存成單字本 ?\(全部字義\)/.test(cap.save), JSON.stringify(cap));
    const tested = await ev(p, async M => { const d = (await import(M + 'data.js')).getData(); return d.entries.filter(e => e._.years.length >= 2).flatMap(e => e.senses).filter(s => s._.gsatYears.length).length; }, M);
    ok('[G08] (G3) 標示其中考題字義的數量 (資料計算)', new RegExp(`其中考題字義 ${tested.toLocaleString('en-US')} 個`).test(g.scope) && tested > 0, `${tested}；${g.scope.slice(-40)}`);
    ok('[G08] 學生端文字使用半形括號、不用「你」', !/[（）]/.test(g.body) && !/你/.test(g.body));
    await go(p, '#/gsat?tab=freq', '[data-gs-list]');
    await p.selectOption('#gs-year', '115'); await p.waitForTimeout(150); await p.selectOption('#gs-part', 'reading'); await p.waitForTimeout(250);
    const want = await ev(p, async M => {
      const d = (await import(M + 'data.js')).getData();
      const L = d.entries.filter(e => e._.years.length && e._.gsat.some(r => r.year === 115 && r.part.code === 'reading'));
      return { n: L.length, recs: L.reduce((a, e) => a + e._.gsat.filter(r => r.year === 115 && r.part.code === 'reading').length, 0) };
    }, M);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-gsa="csv"]')]);
    const name = dl.suggestedFilename();
    const lines = readFileSync(await dl.path(), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    const head = lines[0].split(',');
    const iScope = head.indexOf('匯出範圍'), iN = head.indexOf('範圍內出處數'), iSrc = head.findIndex(h => /範圍內出處 \(/.test(h));
    const rows = lines.slice(1).map(l => l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')));
    const nSum = rows.reduce((a, r) => a + Number(r[iN]), 0);
    const srcOk = rows.every(r => r[iSrc].split('；').every(x => /^115 閱讀測驗/.test(x)));
    ok('[G08] CSV 與目前篩選一致：詞條數、範圍內出處數、出處都是 115 閱讀測驗', rows.length === want.n && nSum === want.recs && srcOk && rows.every(r => r[iScope] === '115 學年度・閱讀測驗'), `${rows.length}/${want.n} 詞條、${nSum}/${want.recs} 出處；${name}`);
    ok('[G08] CSV 欄位明示全部出處的統計與篩選範圍', head.includes('出現學年度數 (全部出處)') && head.includes('出現次數 (全部出處)') && /115-reading/.test(name), head.join('|').slice(0, 120));
    const iT = head.indexOf('範圍內考題字義 (本站)');
    ok('[G11] CSV 有「範圍內考題字義 (本站)」欄，內容為本站字義 (senseId) 或本站未收錄', iT > 0 && rows.some(r => /\(CEEC108-L\d-\d{4}-S\d{3}\)/.test(r[iT])) && rows.every(r => r[iT].split('｜').every(x => x === '' || x === '本站未收錄' || /\(CEEC108-L\d-\d{4}-S\d{3}\)$/.test(x))), rows.slice(0, 2).map(r => r[iT]).join(' | '));
    ok('[G08] CSV 按鈕標示「目前篩選」', /目前篩選/.test(await p.locator('[data-gsa="csv"]').innerText()));
    ok('[G08] 沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
  }
  /* ---------------- G09 列印講義 ---------------- */
  async function openPrint(p, opt) {
    await p.evaluate(async ({ M, opt }) => {
      const { LS_PREFIX } = await import(M + 'store.js');
      const key = LS_PREFIX + 'tools.v1';
      const cur = JSON.parse(localStorage.getItem(key) || '{}');
      const print = { src: 'highfreq', years: [], parts: [], pos: [], kinds: [], levels: [], format: 'compact', teacherOf: 'zh2en', order: 'alpha', seed: 1,
        show: { en: true, zh: true, pos: true, ex: true, exZh: true, src: true, ext: true, notes: false, answers: true }, perPage: 0, font: 'md', cols: 1, title: '', ...opt };
      localStorage.setItem(key, JSON.stringify({ ...cur, print }));
    }, { M, opt });
    await p.goto(base(p.port) + '#/tools?tab=print');
    await p.reload();
    await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
    await p.waitForSelector('.pr-preview .pr-sheet', { timeout: 60000 });
    await p.waitForTimeout(300);
  }
  const sheetInfo = p => ev(p, () => {
    const sh = document.querySelector('.pr-preview .pr-sheet');
    return { th: [...sh.querySelectorAll('th')].map(t => t.textContent), gx: [...sh.querySelectorAll('td.pr-c-gx')].map(t => t.textContent),
      rows: sh.querySelectorAll('tbody tr').length, spans: [...sh.querySelectorAll('.pr-gx')].map(t => t.textContent), heads: sh.querySelectorAll('.pr-entry').length };
  });
  {
    const p = await newPage(PORT2, { width: 1280, height: 900, mobile: false });
    const T3 = await truth(p);
    await openPrint(p, { format: 'compact' });
    let s1 = await sheetInfo(p);
    const yrsOk = xs => xs.length > 0 && xs.every(t => t.split('・').length >= 2 && t.split('・').every(y => /^11[1-5]$/.test(y)));
    ok('[G09] 精簡單字表 (歷屆高頻)：「學測」欄＝出現學年度 (2 個以上)', s1.th.includes('學測') && s1.rows === T3.hf && yrsOk(s1.gx), `${s1.rows}／${T3.hf}；${s1.gx.slice(0, 3).join(' | ')}`);
    await openPrint(p, { format: 'exam' });
    s1 = await sheetInfo(p);
    ok('[G09] 考前重點清單：「學測」欄', s1.th.includes('學測') && s1.rows === T3.hf && yrsOk(s1.gx), `${s1.rows}`);
    await openPrint(p, { format: 'full' });
    s1 = await sheetInfo(p);
    ok('[G09] 完整講義：標題列標示「學測 111・…」', s1.heads === T3.hf && s1.spans.length === T3.hf && s1.spans.every(t => /^學測 11[1-5](・11[1-5])+$/.test(t)), `${s1.spans.length}／${T3.hf} ${s1.spans[0] || ''}`);
    const ax = await axeRun(p);
    axeOk('[G09] axe：列印預覽 (學測欄)', ax);
    ok('[G09] 沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
    const q = await newPage(PORT, { width: 1280, height: 900, mobile: false });
    if (!officialHasCrosswalk) {
      await openPrint(q, { format: 'compact', src: 'poly' });
      const s2 = await sheetInfo(q);
      ok('[G09] 未上線：精簡單字表沒有「學測」欄、沒有學測標示', s2.rows > 0 && !s2.th.includes('學測') && !s2.gx.length && !s2.spans.length, `${s2.rows} 列`);
    }
    await q.context().close();
  }
  /* ---------------- G10 (G1-12) 錯誤資料降級 ---------------- */
  {
    const good = JSON.parse(readFileSync(join(FIX, 'gsat', 'crosswalk.json'), 'utf8'));
    const bad = JSON.parse(JSON.stringify(good));
    bad.entries[0][1].push(null);
    const body = JSON.stringify(bad);
    const mf = JSON.parse(readFileSync(join(FIX, 'manifest.json'), 'utf8'));
    mf.files = mf.files.map(f => f.path === 'gsat/crosswalk.json' ? { ...f, bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex') } : f);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await ctx.route(/\/data\/gsat\/crosswalk\.json/, r => r.fulfill({ status: 200, contentType: 'application/json', body }));
    await ctx.route(/\/data\/manifest\.json/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mf) }));
    const p = await ctx.newPage();
    p.errs = [];
    p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
    p.port = PORT2;
    await p.goto(base(PORT2));
    await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
    const st = await ev(p, async M => { const d = (await import(M + 'data.js')).getData(); return { avail: d.crosswalk.available, problem: d.crosswalk.problem, entries: d.entries.length, marked: d.entries.filter(e => e._.years.length).length }; }, M);
    ok('[G10] 含空值列的對照檔整份忽略 (結構驗證)、字庫照常載入', !st.avail && st.problem === 'row' && st.entries > 0 && st.marked === 0, JSON.stringify(st));
    await go(p, '#/gsat?tab=freq', '.gs-body');
    const txt = await p.locator('main').innerText();
    ok('[G10] 學測對照顯示建置中', /建置中/.test(txt) && /已建立對照的詞條\s*0 個/.test(txt), txt.slice(0, 60));
    await go(p, '#/library', 'input[type="search"]');
    await p.fill('input[type="search"]', 'emerge'); await p.waitForTimeout(700);
    const lib = await ev(p, () => ({ n: document.querySelectorAll('article').length, badge: document.querySelectorAll('.gsat-badge').length }));
    ok('[G10] 字庫照常搜尋、沒有學測標籤', lib.n > 0 && lib.badge === 0, JSON.stringify(lib));
    ok('[G10] 沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await ctx.close();
  }

  /* ---------------- G13 版面方案 B ---------------- */
  {
    const p = await newPage(PORT2);
    const T4 = await truth(p);
    await go(p, '#/gsat?tab=freq', '[data-gs-list]');
    const segs = () => ev(p, () => [...document.querySelectorAll('.gs-seg [data-gs="minYears"]')].map(b => Number(b.querySelector('.v').textContent.replace(/[^\d]/g, ''))));
    ok('[G13] 說明預設收合', await ev(p, () => !document.querySelector('[data-gs-info]').open));
    ok('[G13] 計數按鈕 (全部／≥2／≥3)＝對照詞條／高頻／3 個學年度以上', JSON.stringify(await segs()) === JSON.stringify([T4.linked, T4.hf, T4.hf3]), (await segs()).join('/'));
    await p.click('.gs-info > summary'); await p.waitForTimeout(150);
    await p.click('[data-gs="minYears"][data-v="2"]'); await p.waitForTimeout(200);
    ok('[G13] 篩選後說明保持展開、全文與分布可見', await ev(p, () => document.querySelector('[data-gs-info]').open) && await p.locator('.gs-dist').isVisible() && /不代表學測全文的完整出現頻率/.test(await p.locator('.gs-info').innerText()));
    ok('[G13] 點計數按鈕後焦點留在該按鈕', await ev(p, () => { const a = document.activeElement; return !!a && a.dataset.gs === 'minYears' && a.dataset.v === '2'; }));
    await p.click('.gs-weak'); await p.waitForTimeout(200);
    ok('[G13] 切換「只看尚未熟練」後焦點留在開關', await ev(p, () => document.activeElement && document.activeElement.dataset.gs === 'onlyWeak'));
    await p.click('.gs-weak'); await p.click('[data-gs="minYears"][data-v="1"]'); await p.waitForTimeout(150);
    await p.selectOption('#gs-year', '115'); await p.waitForTimeout(200);
    const facet = await ev(p, async M => { const d = (await import(M + 'data.js')).getData(); const L = d.entries.filter(e => e._.years.length && e._.gsat.some(r => r.year === 115)); return [1, 2, 3].map(k => L.filter(e => e._.years.length >= k).length); }, M);
    ok('[G13] 選學年度 115 後計數按鈕＝目前篩選下的詞條數', JSON.stringify(await segs()) === JSON.stringify(facet) && facet[0] === (await count(p)), `${(await segs()).join('/')}／${facet.join('/')}`);
    const row = await ev(p, () => [...document.querySelectorAll('.gs-sel .select')].map(s => Math.round(s.getBoundingClientRect().top)));
    ok('[G13] 390px：學年度、大題、排序三個下拉同一列', row.length === 3 && new Set(row).size === 1, row.join(','));
    await p.selectOption('#gs-year', '0'); await p.waitForTimeout(150);
    const fit = await ev(p, () => [...document.querySelectorAll('.gs-sel .select')].map(s => { const cs = getComputedStyle(s); const cx = document.createElement('canvas').getContext('2d'); cx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return [Math.ceil(cx.measureText(s.selectedOptions[0].textContent).width), Math.floor(s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))]; }));
    ok('[G13] 390px：三個下拉的文字 (全部學年度／全部大題／依學年度數) 不被截斷 (字級 16px)', fit.every(([t, r]) => t <= r), JSON.stringify(fit));
    if (AXE) axeOk('[G13] axe：說明展開 (390px 淺色)', await axeRun(p));
    ok('[G13] 沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
    const q = await newPage(PORT2, { width: 320, height: 640 });
    await go(q, '#/gsat?tab=freq', '[data-gs-list]');
    const r2 = await ev(q, () => [...document.querySelectorAll('.gs-sel .select')].map(s => { const b = s.getBoundingClientRect(); const cs = getComputedStyle(s); const cx = document.createElement('canvas').getContext('2d'); cx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; const text = Math.ceil(cx.measureText(s.selectedOptions[0].textContent).width); const room = Math.floor(s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)); return { top: Math.round(b.top), text, room, over: text > room }; }));
    ok('[G13] 320px：學年度、大題同一列、排序在下一列，文字不被截斷', r2[0].top === r2[1].top && r2[2].top > r2[0].top && r2.every(x => !x.over), JSON.stringify(r2));
    await q.context().close();
  }

  /* ---------------- G07 版面與無障礙 ---------------- */
  {
    const bad = [];
    let cells = 0;
    for (const width of [320, 390, 768, 1280]) for (const dark of [false, true]) {
      const q = await newPage(PORT2, { width, height: 800, dark, mobile: width < 900 });
      await go(q, '#/gsat?tab=freq', '[data-gs-list]');
      const m = await ev(q, () => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, h1: document.querySelectorAll('h1').length }));
      cells++;
      if (m.over > 1 || m.h1 !== 1 || q.errs.length) bad.push(`${width}${dark ? 'D' : 'L'} over=${m.over} h1=${m.h1} ${q.errs[0] || ''}`);
      if (width === 390 && dark) await shot(q, 'phone-freq-dark');
      if (width === 1280 && !dark) await shot(q, 'desktop-freq');
      if (width === 390) axeOk(`[G07] axe：歷屆學測對照 (${dark ? '深色' : '淺色'})`, await axeRun(q));
      await q.context().close();
    }
    ok(`[G07] ${cells} 組 (4 寬度 × 淺色／深色)：無水平溢位、唯一 h1、沒有頁面錯誤`, cells === 8 && !bad.length, bad.join(' | '));
  }
} catch (e) {
  ok('執行過程沒有例外', false, e.stack || e.message);
} finally {
  await browser.close();
  s1.kill(); s2.kill();
}
const failed = results.filter(r => !r.pass);
if (args.out) writeFileSync(args.out, JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} 通過`);
process.exit(failed.length ? 1 : 0);
