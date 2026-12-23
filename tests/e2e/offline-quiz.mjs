#!/usr/bin/env node
/* ==========================================================================
   離線時測驗與單字卡 E2E (Playwright Chromium，正式 data/)
   用法：node tests/e2e/offline-quiz.mjs [--port 8861] [--out e2e-offline-quiz.json] [--axe <axe.min.js>] [--shots <截圖資料夾>] [--only first|used|level|update|stall]
   測試 (各組獨立的伺服器與瀏覽器環境，同時執行)：
     first   第一次開啟網站就直接測驗 (離線功能還沒準備好)：用到的題庫事後補存，斷線重開後同一測驗、單字卡例句挖空都能使用
     used    只開過首頁就斷線：單字卡 (含例句挖空) 可用；測驗題型標示「未下載」、開始鍵停用、有離線說明；「重新載入」有回應；
             頁面重新載入後相同；恢復連線後題型恢復可用；axe
     level   只下載 Level 1：不選級別也能開始，且只出已下載的題目 (自選、混合)；沒有下載的題型不能選
     update  新版等待期間才下載的題庫，按「立即更新」後仍保留；期間才下載完成的整級標記也保留
     stall   連著網路但沒有回應：單字卡、字庫不受影響；測驗在期限內放棄，改為只列出已下載的題目並可重新連線
   伺服器在測試程式內 (可切斷、可不回應)；「新版」是 /tmp 內的副本，repo 不會被修改。
   ========================================================================== */
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8861);
const SHOTS = args.shots ? resolve(args.shots) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const PREFIX = '/highschoolvocab6000/';
const M = PREFIX + 'js/';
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

/* ---- 伺服器：mode = ok｜down (直接斷線)｜hang (接受連線但不回應) ---- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
function startServer(port, { delay = 0 } = {}) {
  const st = { mode: 'ok', root: ROOT, delay, base: `http://localhost:${port}${PREFIX}` };
  const srv = createServer(async (req, res) => {
    if (st.mode === 'down') { req.socket.destroy(); return; }
    if (st.mode === 'hang') return;
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (st.delay) await new Promise(r => setTimeout(r, st.delay));
    try {
      if (!path.startsWith(PREFIX)) throw new Error('404');
      const body = await readFile(join(st.root, normalize(path.slice(PREFIX.length) || 'index.html')));
      const etag = '"' + createHash('sha1').update(body).digest('hex').slice(0, 16) + '"';
      const head = { 'Content-Type': TYPES[extname(path)] || (path.endsWith('/') ? TYPES['.html'] : 'application/octet-stream'), ETag: etag, 'Cache-Control': 'max-age=600' };
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); res.end(); return; }
      res.writeHead(200, head); res.end(body);
    } catch (e) { res.writeHead(404); res.end('not found'); }
  }).listen(port);
  st.close = () => { srv.closeAllConnections(); srv.close(); };
  return st;
}

/* ---- 頁面操作 ---- */
const errors = [];
async function newCtx(browser) { return browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: SHOTS ? 2 : 1 }); }
async function open(ctx, st, hash = '#/') {
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(st.base + hash);
  await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 60000 });
  return p;
}
async function until(p, fn, a = null, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ev(p, fn, a).catch(() => false)) return true; await p.waitForTimeout(150); }
  return false;
}
const swReady = p => until(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); return !!(r && r.active && r.active.state === 'activated' && navigator.serviceWorker.controller); });
const files = p => ev(p, async M => { const s = await (await import(M + 'pwa.js')).offlineStatus(); return { core: s.ready, build: s.build, levels: Object.keys(s.levels), extra: s.extra.items.filter(x => x.cached).map(x => x.p.replace('data/', '')) }; }, M);
/* 斷線：伺服器不回應新連線，並關閉全部分頁後重新開啟 (模擬關掉 App 再開) */
async function cut(ctx, st) { for (const p of ctx.pages()) await p.close(); st.mode = 'down'; await ctx.setOffline(true); }
async function route(p, hash) { await ev(p, () => { location.hash = '#/'; }); await p.waitForTimeout(120); await ev(p, h => { location.hash = h; }, hash); }
/* 先離開測驗頁再清除草稿 (離開時會自動儲存進行中的測驗) */
async function dropDraft(p) {
  await ev(p, () => { location.hash = '#/'; });
  await p.waitForFunction(() => !document.querySelector('.qz-card, [data-qa="start"]'), null, { timeout: 10000 });
  await ev(p, async M => { await (await import(M + 'quiz/qstore.js')).clearDraft(); }, M);
}
async function setup(p, cfg = null) {
  await dropDraft(p);
  await ev(p, async ({ M, cfg }) => {
    if (cfg) { const B = await import(M + 'quiz/builder.js'); (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', B.sanitizeConfig({ ...B.defaultConfig(), ...cfg })); }
  }, { M, cfg });
  await route(p, '#/quiz');
  await p.waitForSelector('[data-qa="start"]', { timeout: 20000 });
  return ev(p, () => ({
    disabled: document.querySelector('[data-qa="start"]').disabled, note: (document.querySelector('[data-qz-offline]') || {}).innerText || '',
    types: Object.fromEntries([...document.querySelectorAll('.qz-type')].map(b => [b.dataset.v, b.dataset.avail])),
    tags: Object.fromEntries([...document.querySelectorAll('.qz-type')].map(b => [b.dataset.v, (b.querySelector('.qz-avail-tag') || {}).textContent || ''])),
  }));
}
const toasts = p => ev(p, () => [...document.querySelectorAll('.toast')].map(t => t.innerText.trim()).join(' | '));
/* 開始測驗並讀出試卷；沒有開始時回傳提示文字 */
async function start(p, ms = 15000) {
  await ev(p, () => { document.querySelectorAll('.toast').forEach(t => t.remove()); document.querySelector('[data-qa="start"]').click(); });
  await until(p, () => !!document.querySelector('.qz-card, [data-qz]') || !!document.querySelector('.toast'), null, ms);
  const r = await ev(p, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); return d ? { n: d.questions.length, types: [...new Set(d.questions.map(q => q.type))].sort(), levels: [...new Set(d.questions.map(q => Number(q.senseId.split('-')[1].slice(1))))].sort() } : null; }, M);
  return r || { n: 0, toast: await toasts(p) };
}
async function cards(p, mode) {
  await route(p, '#/flashcards');
  await p.waitForSelector(`.fc-mode[data-v="${mode}"]`, { timeout: 12000 });
  await ev(p, m => document.querySelector(`.fc-mode[data-v="${m}"]`).click(), mode);
  await p.waitForTimeout(200);
  return ev(p, async M => ({ text: (await import(M + 'data.js')).allTextLoaded(), can: ![...document.querySelectorAll('button')].find(b => /^開始練習/.test(b.innerText.trim()) && b.offsetParent).disabled }), M);
}
const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: join(SHOTS, name + '.png') }); } };

/* ---- 測試組 ---- */
const GROUPS = {
  async first(browser, port) {
    const st = startServer(port, { delay: 40 }), ctx = await newCtx(browser);
    let p = await open(ctx, st, '#/quiz');
    await p.waitForSelector('[data-qa="start"]');
    const early = await start(p);
    const controlled = await ev(p, () => !!navigator.serviceWorker.controller);
    ok('[第一次開啟] 離線功能還沒準備好就能開始測驗', early.n === 10 && !controlled, JSON.stringify({ n: early.n, controlled }));
    await swReady(p);
    const kept = await until(p, async M => { const s = await (await import(M + 'pwa.js')).offlineStatus(); return [1, 2, 3, 4, 5, 6].every(n => s.extra.items.find(x => x.p === `data/quiz/L${n}/meaning-choice.json`).cached); }, M, 20000);
    const f = await files(p);
    ok('[第一次開啟] 用到的題庫事後補存，沒用到的不下載', f.core && kept && !f.extra.some(x => /word-choice|spelling|detail/.test(x)), f.extra.length + ' 個');
    await cut(ctx, st);
    p = await open(ctx, st);
    await setup(p, { types: ['meaning-choice'], typesAuto: false });
    const again = await start(p);
    ok('[第一次開啟] 斷線重開後，同一種測驗可以開始', again.n === 10 && again.types.join() === 'meaning-choice', JSON.stringify(again));
    const c = await cards(p, 'cloze');
    ok('[第一次開啟] 斷線重開後，單字卡例句挖空可以開始', c.text && c.can, JSON.stringify(c));
    await ctx.close(); st.close();
  },
  async used(browser, port) {
    const st = startServer(port), ctx = await newCtx(browser);
    let p = await open(ctx, st);
    await swReady(p);
    await cut(ctx, st);
    p = await open(ctx, st);
    for (const m of ['en-zh', 'cloze']) { const c = await cards(p, m); ok(`[只開過首頁] 離線單字卡「${m === 'cloze' ? '例句挖空' : '英翻中'}」可以開始，有例句`, c.text && c.can, JSON.stringify(c)); }
    const s = await setup(p);
    ok('[只開過首頁] 離線時沒有下載的題型標示「未下載」，開始鍵停用', s.disabled && Object.values(s.types).every(x => x !== 'ok') && ['meaning-choice', 'word-choice', 'spelling', 'gsat-mock'].every(t => s.types[t] === 'offline' && /未下載/.test(s.tags[t])), JSON.stringify(s.types));
    ok('[只開過首頁] 說明目前離線及下載方式', /目前離線/.test(s.note) && /離線與 App/.test(s.note), s.note);
    await shot(p, '01-離線且未下載');
    await ev(p, () => { document.querySelectorAll('.toast').forEach(t => t.remove()); document.querySelector('[data-qa="mock-retry"]').click(); });
    await p.waitForTimeout(200);
    ok('[只開過首頁] 離線按「重新載入學測模擬題」有說明 (不會沒有反應)', /目前離線/.test(await toasts(p)), await toasts(p));
    if (AXE) {
      await p.addScriptTag({ content: AXE });
      const v = await ev(p, async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] })).violations.filter(x => ['critical', 'serious'].includes(x.impact)).map(x => `${x.id} ${x.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' / ')}`));
      ok('[axe] 離線測驗設定頁 critical／serious 0', !v.length, v.join(' | '));
    }
    await p.reload();
    await p.waitForSelector('[data-qz-offline]', { timeout: 20000 });
    ok('[只開過首頁] 離線重新載入頁面，畫面與說明相同', /目前離線/.test(await p.locator('[data-qz-offline]').innerText()));
    st.mode = 'ok'; await ctx.setOffline(false);
    const back = await until(p, () => !document.querySelector('[data-qz-offline]') && ['meaning-choice', 'gsat-mock'].every(t => document.querySelector(`.qz-type[data-v="${t}"]`).dataset.avail === 'ok') && !document.querySelector('[data-qa="start"]').disabled, null, 20000);
    ok('[只開過首頁] 恢復連線後自動恢復全部題型', back);
    const r = await start(p);
    ok('[只開過首頁] 恢復連線後可以開始測驗', r.n === 10, JSON.stringify(r));
    await ctx.close(); st.close();
  },
  async level(browser, port) {
    const st = startServer(port), ctx = await newCtx(browser);
    let p = await open(ctx, st);
    await swReady(p);
    const dl = await ev(p, async M => (await import(M + 'pwa.js')).downloadLevel(1), M);
    await cut(ctx, st);
    p = await open(ctx, st);
    const s = await setup(p, { types: ['word-choice', 'spelling'], typesAuto: false });
    await shot(p, '02-離線且已下載Level1');
    const a = await start(p);
    ok('[只下載 Level 1] 離線不選級別也能開始，只出 Level 1', dl.ok && !s.disabled && a.n === 10 && a.levels.join() === '1' && a.types.every(t => ['word-choice', 'spelling'].includes(t)), JSON.stringify(a));
    await setup(p, { mode: 'mixed', size: 20 });
    const m = await start(p);
    ok('[只下載 Level 1] 離線混合題型可以開始，只出 Level 1', m.n === 20 && m.levels.join() === '1' && m.types.length > 3, JSON.stringify(m));
    const s6 = await setup(p, { types: ['word-choice'], typesAuto: false, years: [6] });
    ok('[只下載 Level 1] 離線選 Level 6：標示未下載、不能開始', s6.disabled && s6.types['word-choice'] === 'offline', JSON.stringify(s6.types));
    await ctx.close(); st.close();
  },
  async update(browser, port) {
    const next = join('/tmp', 'v6k-offline-next-' + port);
    rmSync(next, { recursive: true, force: true }); mkdirSync(next, { recursive: true });
    execSync(`tar -C "${ROOT}" --exclude=.git --exclude=content --exclude=tests --exclude=node_modules -cf - . | tar -C "${next}" -xf -`);
    writeFileSync(join(next, 'css', 'app.css'), readFileSync(join(next, 'css', 'app.css'), 'utf8') + '\n/* e2e offline next */\n');
    execSync(`node "${join(next, 'tools', 'build_offline.mjs')}"`, { stdio: 'ignore' });
    const st = startServer(port), ctx = await newCtx(browser);
    let p = await open(ctx, st);
    await swReady(p);
    const b0 = (await files(p)).build;
    st.root = next;
    await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); await r.update(); });
    const waiting = await until(p, async () => !!(await navigator.serviceWorker.getRegistration('./')).waiting);
    await setup(p, { types: ['meaning-choice'], typesAuto: false });
    const used = await start(p);
    await dropDraft(p);
    const dl = await ev(p, async M => (await import(M + 'pwa.js')).downloadLevel(2), M);
    await route(p, '#/settings');
    const f0 = await files(p);
    await Promise.all([p.waitForEvent('load', { timeout: 30000 }), ev(p, async M => { (await import(M + 'pwa.js')).applyUpdate(); }, M)]);
    await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 60000 });
    const f1 = await files(p);
    ok('[更新] 新版等待期間才用到的題庫，更新後全部保留', waiting && used.n === 10 && dl.ok && f1.build !== b0 && f0.extra.length > 0 && f0.extra.every(x => f1.extra.includes(x)), `${f0.extra.length} → ${f1.extra.length} 個`);
    ok('[更新] 等待期間下載完成的 Level 2 標記保留', f1.levels.includes('2'), f1.levels.join());
    const caches = await ev(p, async () => (await caches.keys()).filter(k => k.startsWith('vocab6000-lab-')).length);
    ok('[更新] 舊版快取已清除', caches === 1, caches);
    await cut(ctx, st);
    p = await open(ctx, st);
    await setup(p, { types: ['meaning-choice'], typesAuto: false });
    const r = await start(p);
    ok('[更新] 更新後離線，剛才用過的測驗可以開始', r.n === 10, JSON.stringify(r));
    await ctx.close(); st.close(); rmSync(next, { recursive: true, force: true });
  },
  async stall(browser, port) {
    const st = startServer(port), ctx = await newCtx(browser);
    let p = await open(ctx, st);
    await swReady(p);
    await ev(p, async M => (await import(M + 'pwa.js')).downloadExtras(['data/quiz/L1/meaning-choice.json']), M);
    await p.close(); st.mode = 'hang';
    p = await open(ctx, st);
    const c = await cards(p, 'cloze');
    ok('[沒有回應] 單字卡照常開啟，例句挖空可以開始', c.text && c.can, JSON.stringify(c));
    await route(p, '#/library');
    ok('[沒有回應] 字庫照常開啟', await until(p, () => !document.querySelector('main .loading') && /Level/.test(document.querySelector('main').innerText), null, 10000));
    const s = await setup(p, { types: ['meaning-choice'], typesAuto: false });
    const t0 = Date.now(), a = await start(p, 45000), sec = Math.round((Date.now() - t0) / 1000);
    ok('[沒有回應] 開始測驗在期限內放棄並說明 (不會一直停在載入中)', !s.note && a.n === 0 && /目前連不上網路/.test(a.toast || '') && sec < 40, `${sec} 秒；${a.toast}`);
    const note = await p.locator('[data-qz-offline]').innerText().catch(() => '');
    ok('[沒有回應] 改為只列出已下載的題目，並提供「重新連線」', /目前連不上網路/.test(note) && /重新連線/.test(note), note);
    const b = await start(p);
    ok('[沒有回應] 再次開始只用已下載的 Level 1', b.n === 10 && b.levels.join() === '1', JSON.stringify(b));
    await ctx.close(); st.close();
  },
};

const browser = await chromium.launch();
const names = Object.keys(GROUPS).filter(g => !args.only || args.only === g);
await Promise.all(names.map((g, i) => GROUPS[g](browser, PORT + i).catch(e => ok(`[${g}] 執行過程無例外`, false, String(e && e.stack || e).slice(0, 500)))));
ok('沒有頁面錯誤', !errors.length, errors.slice(0, 3).join(' | '));
await browser.close();
if (args.out) writeFileSync(args.out, JSON.stringify({ suite: 'offline-quiz', pass: results.filter(r => r.pass).length, total: results.length, results }, null, 2));
const bad = results.filter(r => !r.pass).length;
console.log(`\n${results.length - bad}/${results.length} 通過`);
process.exit(bad ? 1 : 0);
