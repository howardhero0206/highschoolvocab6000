#!/usr/bin/env node
/* ==========================================================================
   字庫搜尋：輸入變化形 (時態、複數、比較級) 找到原形 E2E (Playwright Chromium，正式 data/)
   用法：node tests/e2e/library-lemma.mjs [--port 8862] [--out e2e-library-lemma.json] [--axe <axe.min.js>] [--shots <截圖資料夾>]
   背景：Howard 2026-12-31：輸入 stepping 要找得到 step (且在最上面)，輸入 struck 要找得到 strike；同日追加名詞及形容詞。
   測試：
     L01 stepping → step、struck → strike 都是第一筆，並說明是哪一種變化形 (卡片／清單／精簡)
     L02 輸入的字本身也是收錄詞條 (found) 時先列該詞條，再列原形 (find)，說明寫「也是」
     L07 名詞複數 (children)、比較級 (bigger)、多個原形 (better → good、well)、手機最長的說明文字不溢位
     L03 輸入原形或找不到變化形時沒有說明文字
     L04 從字庫開啟單字卡，範圍與字庫結果相同 (包含原形)
     L05 顯示選項隱藏英文時不顯示說明 (避免先看到答案)
     V01 動詞詞條顯示動詞三態 (卡片、清單展開、精簡開啟的面板)，輸入的變化形在三態中標示；名詞詞條沒有三態；最長的三態不溢位
     V02 依意思不同的三態分行 (lie)；英文隱藏時三態遮住、點擊後顯示；詞性隱藏時不顯示三態
     H01 輸入沒有收錄的衍生字 (evolutionary、unhappy、colours) 時提示收錄字，點了才改查並排第一筆，焦點移到該詞條；原本的結果不變
     H03 有兩個提示時兩個都能點
     H02 收錄的字、變化形、核對時刪除的字、字形相近但無關的字、沒勾「英文單字」、隱藏英文、篩選條件排除該字、我的單字本都不提示
     L06 320／390／1280px 沒有水平溢位；axe-core critical／serious 0 (淺色／深色)；沒有頁面錯誤
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8862);
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const SHOTS = args.shots ? resolve(args.shots) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
function axeSource() {
  const cands = [args.axe];
  try { cands.push(require.resolve('axe-core/axe.min.js')); } catch (e) { /* 未安裝 */ }
  const f = cands.find(x => typeof x === 'string' && existsSync(x));
  return f ? readFileSync(f, 'utf8') : null;
}
const AXE = axeSource();
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch();
const errors = [];

async function open(width, theme = 'light') {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: width < 768, isMobile: width < 768, colorScheme: theme, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${width}: ${e.message}`));
  await p.goto(BASE + '#/library');
  await p.waitForSelector('input[type=search]', { timeout: 30000 });
  await p.evaluate(async t => (await import('/highschoolvocab6000/js/settings.js')).setSetting('theme', t), theme);
  await p.waitForFunction(async () => (await import('/highschoolvocab6000/js/data.js')).allTextLoaded(), null, { timeout: 30000 });
  return { ctx, p };
}
async function search(p, q) {
  await p.fill('input[type=search]', q);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(400);
  return p.evaluate(() => {
    const word = el => (el.querySelector('.entry-word, .row-word, .tile-word') || {}).textContent || '';
    const note = document.querySelector('.lemma-note');
    return {
      heads: [...document.querySelectorAll('.list-host [data-eid]')].slice(0, 4).map(word),
      n: Number(document.querySelector('[data-count="entries"]').textContent.replace(/,/g, '')),
      note: note ? note.textContent : '',
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
    };
  });
}
async function axe(p) {
  await p.addScriptTag({ content: AXE });
  return p.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } })).violations
    .filter(v => ['critical', 'serious'].includes(v.impact)).map(v => `${v.id}: ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(', ')}`));
}

for (const w of [320, 390, 1280]) {
  const { ctx, p } = await open(w);
  for (const view of ['list', 'compact', 'card']) {
    await p.click(`[data-view="${view}"]`); await p.waitForTimeout(150);
    const a = await search(p, 'stepping'), b = await search(p, 'struck');
    ok(`L01 ${w}px ${view}：stepping → step、struck → strike 第一筆並有說明`,
      a.heads[0] === 'step' && a.note === '「stepping」是 step 的現在分詞／動名詞' && b.heads[0] === 'strike' && b.note === '「struck」是 strike 的過去式／過去分詞' && !a.overflow && !b.overflow,
      `${a.heads.join('、')}｜${a.note}｜${b.heads.join('、')}｜${b.note}`);
    if (SHOTS && view === 'card') await p.screenshot({ path: join(SHOTS, `struck-${w}.png`) });
  }
  const c = await search(p, 'found');
  ok(`L02 ${w}px found：先列 found，再列 find，說明寫「也是」`, c.heads[0] === 'found' && c.heads[1] === 'find' && c.note === '「found」也是 find 的過去式／過去分詞' && !c.overflow, `${c.heads.join('、')}｜${c.note}`);
  if (SHOTS) await p.screenshot({ path: join(SHOTS, `found-${w}.png`) });
  const n = await search(p, 'children'), g = await search(p, 'bigger'), t = await search(p, 'better'), l = await search(p, 'leaves');
  ok(`L07 ${w}px 名詞複數與比較級`, n.heads[0] === 'child' && n.note === '「children」是 child 的複數' && g.heads[0] === 'big' && g.note === '「bigger」是 big 的比較級'
    && t.heads.slice(0, 3).join() === 'better,good,well' && t.note === '「better」也是 good、well 的比較級' && l.heads.slice(0, 2).join() === 'leaf,leave' && l.note === '「leaves」是 leaf 的複數，也是 leave 的第三人稱單數'
    && ![n, g, t, l].some(x => x.overflow), [n, g, t, l].map(x => `${x.heads.slice(0, 3).join('、')}｜${x.note}`).join('｜'));
  if (SHOTS) { for (const q of ['children', 'better']) { await search(p, q); await p.screenshot({ path: join(SHOTS, `${q}-${w}.png`) }); } }
  const d = await search(p, 'strike'), e = await search(p, 'seed');
  ok(`L03 ${w}px 輸入原形 (strike、seed) 沒有說明文字`, d.heads[0] === 'strike' && !d.note && e.heads[0] === 'seed' && !e.note, `${d.heads[0]}／${e.heads[0]}`);
  await ctx.close();
}
/* 衍生字提示 (js/hints.js) */
const hint = p => p.evaluate(() => { const n = document.querySelector('.hint-note'); return { text: n ? n.textContent : '', words: n ? [...n.querySelectorAll('[data-act="hint"]')].map(b => b.dataset.word) : [], h: n ? Math.min(...[...n.querySelectorAll('button')].map(b => b.getBoundingClientRect().height)) : 0 }; });
for (const w of [320, 390, 1280]) {
  const { ctx, p } = await open(w);
  await p.waitForFunction(async () => (await import('/highschoolvocab6000/js/hints.js')).hintsReady(), null, { timeout: 10000 });
  const r = {};
  for (const [q, to] of [['evolutionary', 'evolution'], ['unhappy', 'happy'], ['colours', 'color']]) {
    const a = await search(p, q), h = await hint(p);
    const same = await p.evaluate(async x => { const S = await import('/highschoolvocab6000/js/search.js'); return S.filterAndSort((await import('/highschoolvocab6000/js/data.js')).getData(), { ...S.defaultState(), q: x }, { all: true }).entryCount; }, q);
    if (SHOTS) await p.screenshot({ path: join(SHOTS, `hint-${q}-${w}.png`) });
    await p.click('.hint-note [data-act="hint"]'); await p.waitForTimeout(300);
    const after = await p.evaluate(() => ({ q: document.querySelector('input[type=search]').value, first: document.querySelector('.list-host [data-eid] .entry-word').textContent, focus: document.activeElement === document.querySelector('.list-host [data-eid]') }));
    if (SHOTS) await p.screenshot({ path: join(SHOTS, `hint-${q}-${w}-after.png`) });
    r[q] = { pass: h.text === `字庫沒有收錄「${q}」。妳要找的是不是 ${to}？` && h.words.join() === to && h.h >= 24 && a.n === same && !a.overflow && after.q === to && after.first === to && after.focus && !(await hint(p)).text,
      info: `${h.text}｜${a.n} 個詞條｜按鈕高 ${Math.round(h.h)}px｜${JSON.stringify(after)}` };
  }
  ok(`H01 ${w}px evolutionary → evolution、unhappy → happy、colours → color，點了才改查`, Object.values(r).every(x => x.pass), Object.values(r).map(x => x.info).join('\n    '));
  const two = await search(p, 'economically'), t = await hint(p); if (SHOTS) await p.screenshot({ path: join(SHOTS, `hint-two-${w}.png`) });
  ok(`H03 ${w}px 兩個提示 (economically)`, t.text === '字庫沒有收錄「economically」。妳要找的是不是 economic 或 economical？' && t.words.join() === 'economic,economical' && !two.overflow, t.text);
  await ctx.close();
}
{
  const { ctx, p } = await open(390);
  await p.waitForFunction(async () => (await import('/highschoolvocab6000/js/hints.js')).hintsReady(), null, { timeout: 10000 });
  const none = [];
  for (const q of ['happy', 'struck', 'children', 'unhapp', 'xyzzy', '快樂', 'revolutionary', 'checkers']) { await search(p, q); none.push((await hint(p)).text); }
  await search(p, 'unhappy'); const on = (await hint(p)).words.length;
  await p.click('[data-scope="en"]'); await p.waitForTimeout(200); none.push((await hint(p)).text); await p.click('[data-scope="en"]'); await p.waitForTimeout(200);
  const set = v => p.evaluate(async x => (await import('/highschoolvocab6000/js/settings.js')).setSetting('showWord', x), v);
  await set(false); await search(p, 'unhappy'); none.push((await hint(p)).text); await set(true); await search(p, 'unhappy');
  await p.click('.letter-bar [data-letter="b"]'); await p.waitForTimeout(200); none.push((await hint(p)).text);
  await p.goto(BASE + '#/my'); await p.waitForTimeout(500);
  if (await p.locator('input[type=search]').count()) { await p.fill('input[type=search]', 'unhappy'); await p.waitForTimeout(400); none.push((await hint(p)).text); }
  ok('H02 不需要提示的情況都沒有提示', on === 1 && none.every(x => !x), JSON.stringify(none));
  await ctx.close();
}
/* 動詞三態 (js/verbforms.js) */
const forms = (p, host = '.list-host [data-eid]') => p.evaluate(sel => {
  const el = document.querySelector(sel), v = el && el.querySelector('.verb-forms');
  if (!v) return { rows: [], mark: '', fit: true };
  const clean = n => { const c = n.cloneNode(true); c.querySelectorAll('.sr-only').forEach(x => x.remove()); return c.textContent.trim(); };
  const r = v.getBoundingClientRect(), box = el.getBoundingClientRect();
  return { rows: [...v.querySelectorAll('.vf-set')].map(clean), mark: [...v.querySelectorAll('mark')].map(m => m.textContent).join(), masked: !!v.querySelector('.masked'),
    fit: v.scrollWidth <= v.clientWidth + 1 && [...v.querySelectorAll('.vf-w')].every(x => x.getBoundingClientRect().right <= box.right + 1) && r.right <= box.right + 1 && document.documentElement.scrollWidth <= innerWidth + 1 };
}, host);
for (const w of [320, 390, 1280]) {
  const { ctx, p } = await open(w);
  const got = {};
  for (const q of ['struck', 'lie', 'industrialize', 'child']) { await search(p, q); got[q] = await forms(p); if (SHOTS) await p.screenshot({ path: join(SHOTS, `forms-${q}-${w}.png`) }); }
  ok(`V01 ${w}px 卡片：strike 三態並標示 struck；industrialize 不溢位；child 沒有三態`, got.struck.rows.join() === 'strike – struck – struck' && got.struck.mark === 'struck,struck'
    && got.industrialize.rows.join() === 'industrialize – industrialized – industrialized' && !got.child.rows.length && Object.values(got).every(x => x.fit), JSON.stringify(got.struck));
  ok(`V02 ${w}px lie 依意思分行`, got.lie.rows.join('|') === 'lie – lay – lain 躺；位於|lie – lied – lied 說謊', got.lie.rows.join('|'));
  await p.click('[data-view="list"]'); await search(p, 'struck');
  await p.click('.list-host [data-act="row"]'); await p.waitForTimeout(200);
  const row = await forms(p);
  await p.click('[data-view="compact"]'); await search(p, 'struck');
  await p.click('.list-host [data-act="open"]'); await p.waitForSelector('.entry.in-sheet'); await p.waitForTimeout(400);
  const sheet = await forms(p, '.entry.in-sheet');
  ok(`V01 ${w}px 清單展開及精簡開啟的面板都有三態`, [row, sheet].every(x => x.rows.join() === 'strike – struck – struck' && x.fit), `${row.rows}｜${sheet.rows}`);
  await ctx.close();
}
{
  const { ctx, p } = await open(390);
  const set = (k, v) => p.evaluate(async ([a, b]) => (await import('/highschoolvocab6000/js/settings.js')).setSetting(a, b), [k, v]);
  await set('showWord', false); await search(p, 'strike');
  const hid = await forms(p);
  await p.click('.list-host .verb-forms .masked'); await p.waitForTimeout(150);
  const shown = await forms(p);
  await set('showWord', true); await set('showPos', false); await p.waitForTimeout(200);
  const noPos = await forms(p);
  await set('showPos', true); await set('showMeaning', false); await search(p, 'lie');
  const noZh = await forms(p);
  ok('V02 英文隱藏時遮住、點擊後顯示；詞性隱藏時不顯示；中文隱藏時遮住帶有意思的三態', hid.masked && !shown.masked && shown.rows.length === 1 && !noPos.rows.length && noZh.masked, JSON.stringify([hid.masked, shown, noPos.rows, noZh.masked]));
  await ctx.close();
}
{
  const { ctx, p } = await open(390);
  const lib = await search(p, 'struck');
  await p.click('[data-act="flashcards"]');
  await p.waitForFunction(() => location.hash.startsWith('#/flashcards'));
  await p.waitForTimeout(1200);
  const deck = await p.evaluate(async () => {
    const S = await import('/highschoolvocab6000/js/search.js'); const D = (await import('/highschoolvocab6000/js/data.js')).getData();
    const st = (await import('/highschoolvocab6000/js/settings.js')).getViewState('library');
    return { q: st.q, heads: S.filterAndSort(D, S.sanitizeState(st)).items.map(x => x.e.headword), text: document.querySelector('main').innerText };
  });
  ok('L04 從字庫開啟單字卡：範圍與字庫結果相同 (包含 strike)', deck.q === 'struck' && deck.heads.includes('strike') && deck.heads.length === lib.n && new RegExp(`詞條\\s+${lib.n}\\s+字義`).test(deck.text), `字庫 ${lib.n}／單字卡 ${deck.heads.length}`);
  await ctx.close();
}
{
  const { ctx, p } = await open(390);
  await p.evaluate(async () => (await import('/highschoolvocab6000/js/settings.js')).setSetting('showWord', false));
  const r = await search(p, 'struck');
  ok('L05 隱藏英文時不顯示說明，搜尋結果不變', !r.note && r.n > 0, `${r.n} 個詞條`);
  await ctx.close();
}
for (const [w, theme] of [[390, 'light'], [390, 'dark'], [1280, 'dark']]) {
  const { ctx, p } = await open(w, theme);
  await search(p, 'struck');
  if (SHOTS) await p.screenshot({ path: join(SHOTS, `struck-${w}-${theme}.png`) });
  if (!AXE) console.log('- L06 略過：未安裝 axe-core');
  else {
    const v = await axe(p); ok(`L06 axe critical／serious 0 (${w}px ${theme})`, !v.length, v.join(' | '));
    await search(p, 'unhappy'); const v2 = await axe(p); ok(`L06 axe 衍生字提示 (${w}px ${theme})`, (await hint(p)).words.length === 1 && !v2.length, v2.join(' | '));
  }
  await ctx.close();
}
ok('L06 沒有頁面錯誤', !errors.length, errors.join(' | '));

await browser.close();
server.kill();
const pass = results.filter(r => r.pass).length;
console.log(`\n${pass}/${results.length} 通過`);
if (args.out) writeFileSync(args.out, JSON.stringify({ pass, total: results.length, results }, null, 2));
process.exit(pass === results.length ? 0 : 1);
