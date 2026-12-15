#!/usr/bin/env node
/* ==========================================================================
   兩站隔離端對端測試 (同一個瀏覽器、同一個 origin)
   用法：node tests/e2e/isolation.mjs --gsat <GSAT lab 資料夾> [--mock <模擬資料 data 資料夾>] [--port 8770]
   流程：
     1. 建立本站及 GSAT 的暫存副本 (本站副本換成模擬資料並重新產生離線清單；GSAT 副本只在 /tmp，原始 repo 不動)
     2. 兩站各自新增學習紀錄、各自備份、互相拒絕對方備份、各自還原
     3. 本站「清除全部學習紀錄」「重設離線功能」「移除分級離線檔案」不影響 GSAT
     4. 本站 Service Worker 更新只清除本站舊快取；GSAT 更新也不影響本站
   ========================================================================== */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');   // 使用環境已安裝的 Playwright (CommonJS 解析，支援 NODE_PATH)
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8770);
/* GSAT 參考網站唯讀：先解析符號連結，複製時取實體檔案，之後只改暫存副本 (避免符號連結讓「新版 b」寫回參考資料夾) */
const GSAT_ARG = resolve(args.gsat || '/tmp/gsat-src/lab');
const GSAT = existsSync(GSAT_ARG) ? realpathSync(GSAT_ARG) : GSAT_ARG;
const MOCK = resolve(args.mock || '/tmp/v6k-mock-partial/data');
const TMP = '/tmp/v6k-iso';
const ORIGIN = `http://localhost:${PORT}`;
const V6K = `${ORIGIN}/highschoolvocab6000/`, GS = `${ORIGIN}/gsatvocabulary/lab/`;
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info }); console.log(`${cond ? '✓' : '✗'} ${name}${info ? ' — ' + info : ''}`); };

function prepare() {
  rmSync(TMP, { recursive: true, force: true }); mkdirSync(TMP, { recursive: true });
  const skip = new Set(['.git', 'node_modules', 'content', 'tests', 'docs', 'schema']);
  // --site：本站改用部署產物 (tools/build_site.mjs 的輸出)，另放入 build_offline.mjs 以便換成模擬字庫後重建清單
  const copySite = args.site
    ? dst => { cpSync(resolve(args.site), dst, { recursive: true }); mkdirSync(join(dst, 'tools'), { recursive: true }); cpSync(join(ROOT, 'tools', 'build_offline.mjs'), join(dst, 'tools', 'build_offline.mjs')); mkdirSync(join(dst, 'tests'), { recursive: true }); }
    : dst => { cpSync(ROOT, dst, { recursive: true, filter: s => !skip.has(s.slice(ROOT.length + 1).split('/')[0]) || s === ROOT }); mkdirSync(join(dst, 'tests'), { recursive: true }); };
  for (const v of ['a', 'b']) {
    const d = join(TMP, 'v6k-' + v); copySite(d);
    rmSync(join(d, 'data', 'levels'), { recursive: true, force: true });
    cpSync(MOCK, join(d, 'data'), { recursive: true });
    cpSync(join(ROOT, 'data', 'changelog.json'), join(d, 'data', 'changelog.json'));
    if (v === 'b') writeFileSync(join(d, 'css', 'app.css'), readFileSync(join(d, 'css', 'app.css'), 'utf8') + '\n/* e2e update b */\n');
    execFileSync('node', [join(d, 'tools', 'build_offline.mjs')], { stdio: 'pipe' });
  }
  for (const v of ['a', 'b']) {
    const d = join(TMP, 'gsat-' + v, 'lab'); cpSync(join(GSAT, '..'), join(TMP, 'gsat-' + v), { recursive: true, dereference: true, filter: s => !s.includes('/.git') });
    if (realpathSync(d).startsWith(realpathSync(join(GSAT, '..')) + '/')) throw new Error('GSAT 暫存副本指向參考資料夾，停止測試 (不得修改 GSAT)');
    if (v === 'b') {
      writeFileSync(join(d, 'css', 'app.css'), readFileSync(join(d, 'css', 'app.css'), 'utf8') + '\n/* e2e update b */\n');
      execFileSync('node', [join(d, 'tools', 'build_offline.mjs')], { stdio: 'pipe' });
    }
  }
}
let server = null;
async function serve(v6k, gsat) {
  if (server) { server.kill(); await new Promise(r => setTimeout(r, 300)); }
  server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT), '--root', join(TMP, 'v6k-' + v6k), '--gsat', join(TMP, 'gsat-' + gsat, 'lab')], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 600));
}
const booted = (p, flag) => p.waitForFunction(f => window[f] === true, flag, { timeout: 30000 });
const swReady = p => p.evaluate(async () => { const r = await navigator.serviceWorker.ready; return r.scope; });
const waitControlled = p => p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 }).catch(() => null);

(async () => {
  prepare();
  await serve('a', 'a');
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const errs = [];
  ctx.on('page', p => p.on('pageerror', e => errs.push(e.message)));
  const gs = await ctx.newPage(); gs.on('pageerror', e => errs.push('gsat ' + e.message));
  const vk = await ctx.newPage(); vk.on('pageerror', e => errs.push('v6k ' + e.message));
  await gs.goto(GS); await booted(gs, '__gsatBooted');
  await vk.goto(V6K); await booted(vk, '__v6kBooted');
  ok('兩站 Service Worker scope 各自獨立', (await swReady(gs)).endsWith('/gsatvocabulary/lab/') && (await swReady(vk)).endsWith('/highschoolvocab6000/'));
  await gs.reload(); await booted(gs, '__gsatBooted'); await waitControlled(gs);
  await vk.reload(); await booted(vk, '__v6kBooted'); await waitControlled(vk);

  /* ---- 1. 兩站各自新增紀錄 ---- */
  const mark = (p, base, level) => p.evaluate(async ([base, level]) => {
    const store = await import(base + 'js/store.js'); const D = await import(base + 'js/data.js');
    const e = D.getData().entries[0]; const s = e.senses[0];
    store.change([{ kind: 'sense', id: s.senseId, entryId: e.entryId, level, fav: true }], 'e2e');
    await new Promise(r => setTimeout(r, 1200));
    return s.senseId;
  }, [base, level]);
  const levelOf = (p, base, sid) => p.evaluate(async ([base, sid]) => (await import(base + 'js/store.js')).getSenseLevel(sid), [base, sid]);
  const gsSid = await mark(gs, '/gsatvocabulary/lab/', 3);
  const vkSid = await mark(vk, '/highschoolvocab6000/', 2);
  ok('GSAT 新增紀錄', (await levelOf(gs, '/gsatvocabulary/lab/', gsSid)) === 3, gsSid);
  ok('本站新增紀錄 (模擬教材字義)', (await levelOf(vk, '/highschoolvocab6000/', vkSid)) === 2, vkSid);

  const snap = p => p.evaluate(async () => {
    const ls = Object.keys(localStorage);
    const dbs = indexedDB.databases ? (await indexedDB.databases()).map(d => d.name) : [];
    const cs = await caches.keys();
    const cacheSizes = {}; for (const k of cs) cacheSizes[k] = (await (await caches.open(k)).keys()).length;
    const regs = (await navigator.serviceWorker.getRegistrations()).map(r => r.scope);
    return { ls, dbs, cs, cacheSizes, regs };
  });
  let s0 = await snap(vk);
  ok('localStorage 前綴分開', s0.ls.filter(k => k.startsWith('vocab6000Lab.')).length > 0 && s0.ls.filter(k => k.startsWith('gsatVocabLab.')).length > 0 && s0.ls.every(k => k.startsWith('vocab6000Lab.') || k.startsWith('gsatVocabLab.')), s0.ls.length + ' keys');
  ok('IndexedDB 名稱分開', s0.dbs.includes('vocab6000-lab') && s0.dbs.includes('gsat-vocabulary-lab'), s0.dbs.join(', '));
  ok('Cache Storage 前綴分開', s0.cs.some(k => k.startsWith('vocab6000-lab-')) && s0.cs.some(k => k.startsWith('gsat-vocab-lab-')), s0.cs.join(', '));
  const gsatCaches0 = Object.fromEntries(Object.entries(s0.cacheSizes).filter(([k]) => k.startsWith('gsat-')));
  const gsLS0 = await gs.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith('gsatVocabLab.')).map(k => [k, localStorage.getItem(k)])));

  /* ---- 2. 備份：各自匯出、互相拒絕、各自還原 ---- */
  const build = (p, base) => p.evaluate(async base => (await import(base + 'js/backup.js')).buildBackup(), base);
  const vkBackup = await build(vk, '/highschoolvocab6000/');
  const gsBackup = await build(gs, '/gsatvocabulary/lab/');
  ok('本站備份 format', vkBackup.format === 'vocab6000-lab/progress', vkBackup.format + ' v' + vkBackup.formatVersion);
  ok('GSAT 備份 format', gsBackup.format === 'gsat-vocabulary-lab/progress');
  const parse = (p, base, obj) => p.evaluate(async ([base, obj]) => { const r = await (await import(base + 'js/backup.js')).parseBackup(obj); return { ok: r.ok, error: r.error || '' }; }, [base, obj]);
  const r1 = await parse(vk, '/highschoolvocab6000/', gsBackup);
  ok('本站拒絕 GSAT 備份', !r1.ok && /GSAT Vocabulary Lab/.test(r1.error), r1.error);
  const r2 = await parse(gs, '/gsatvocabulary/lab/', vkBackup);
  ok('GSAT 拒絕本站備份', !r2.ok, r2.error);

  /* 本站清除全部學習紀錄 (經設定頁 UI 兩次確認) */
  await vk.goto(V6K + '#/settings?section=privacy'); await vk.waitForTimeout(800);
  await vk.click('[data-act="clear"]');
  await vk.getByRole('button', { name: '繼續' }).click();
  await vk.fill('#confirm-clear', '清除');
  await vk.locator('.modal button.danger-solid, dialog button.danger-solid, [role=dialog] button.danger-solid').last().click();
  await vk.waitForTimeout(1500);
  ok('本站清除紀錄後本站紀錄為 0', (await levelOf(vk, '/highschoolvocab6000/', vkSid)) === 0);
  await gs.reload(); await booted(gs, '__gsatBooted'); await gs.waitForTimeout(500);
  ok('本站清除紀錄不影響 GSAT 紀錄', (await levelOf(gs, '/gsatvocabulary/lab/', gsSid)) === 3);
  const gsLS1 = await gs.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith('gsatVocabLab.')).map(k => [k, localStorage.getItem(k)])));
  ok('本站清除紀錄不影響 GSAT localStorage', Object.keys(gsLS0).every(k => k in gsLS1), `${Object.keys(gsLS1).length} keys`);

  const restore = (p, base, obj, mode) => p.evaluate(async ([base, obj, mode]) => { const B = await import(base + 'js/backup.js'); const pp = await B.parseBackup(obj); if (!pp.ok) return 'parse:' + pp.error; const r = await B.applyBackup(pp, mode); await new Promise(r => setTimeout(r, 800)); return r && r.ok !== false ? 'ok' : JSON.stringify(r); }, [base, obj, mode]);
  ok('本站以自己的備份還原', (await restore(vk, '/highschoolvocab6000/', vkBackup, 'replace')) === 'ok' && (await levelOf(vk, '/highschoolvocab6000/', vkSid)) === 2);
  ok('GSAT 以自己的備份還原 (合併)', (await restore(gs, '/gsatvocabulary/lab/', gsBackup, 'merge')) === 'ok' && (await levelOf(gs, '/gsatvocabulary/lab/', gsSid)) === 3);

  /* ---- 3. 分級離線檔案及重設離線功能 ---- */
  await vk.goto(V6K); await booted(vk, '__v6kBooted'); await waitControlled(vk);
  const dl = await vk.evaluate(async () => (await import('/highschoolvocab6000/js/pwa.js')).downloadLevel(1));
  const st1 = await vk.evaluate(async () => (await import('/highschoolvocab6000/js/pwa.js')).offlineStatus());
  const l1 = st1.extra.items.filter(x => x.lv === 1);
  ok('依級別下載 Level 1 離線檔案', dl.ok && l1.length > 0 && l1.every(x => x.cached), `${l1.length} 個檔案`);
  const rm = await vk.evaluate(async () => (await import('/highschoolvocab6000/js/pwa.js')).removeLevel(1));
  const st2 = await vk.evaluate(async () => (await import('/highschoolvocab6000/js/pwa.js')).offlineStatus());
  ok('移除 Level 1 離線檔案只刪該級', rm.removed === l1.length && st2.extra.items.filter(x => x.lv === 1).every(x => !x.cached) && st2.ready, `removed ${rm.removed}`);
  let s1 = await snap(vk);
  ok('移除分級檔案不影響 GSAT 快取', JSON.stringify(Object.fromEntries(Object.entries(s1.cacheSizes).filter(([k]) => k.startsWith('gsat-')))) === JSON.stringify(gsatCaches0));

  await Promise.all([vk.waitForNavigation({ timeout: 20000 }), vk.evaluate(() => window.__v6kRepair())]);
  await booted(vk, '__v6kBooted');
  s1 = await snap(vk);
  ok('重設離線功能後 GSAT Service Worker 仍在', s1.regs.some(r => r.endsWith('/gsatvocabulary/lab/')), s1.regs.join(', '));
  ok('重設離線功能後 GSAT 快取不變', JSON.stringify(Object.fromEntries(Object.entries(s1.cacheSizes).filter(([k]) => k.startsWith('gsat-')))) === JSON.stringify(gsatCaches0));
  ok('重設離線功能不刪學習紀錄', (await levelOf(vk, '/highschoolvocab6000/', vkSid)) === 2);
  await swReady(vk); await vk.reload(); await booted(vk, '__v6kBooted'); await waitControlled(vk);
  const vkCacheA = (await snap(vk)).cs.filter(k => k.startsWith('vocab6000-lab-'));

  /* ---- 4. Service Worker 更新 ---- */
  await serve('b', 'a');
  const up = await vk.evaluate(async () => { const P = await import('/highschoolvocab6000/js/pwa.js'); let r = await P.checkUpdate(); for (let i = 0; i < 40 && r !== 'ready'; i++) { await new Promise(x => setTimeout(x, 500)); r = P.state().waiting ? 'ready' : r; } return r; });
  ok('本站偵測到新版', up === 'ready', up);
  await Promise.all([vk.waitForNavigation({ timeout: 30000 }), vk.evaluate(async () => (await import('/highschoolvocab6000/js/pwa.js')).applyUpdate())]);
  await booted(vk, '__v6kBooted'); await vk.waitForTimeout(1500);
  const s2 = await snap(vk);
  const vkCacheB = s2.cs.filter(k => k.startsWith('vocab6000-lab-'));
  ok('本站更新後只剩新版快取', vkCacheB.length === 1 && !vkCacheA.includes(vkCacheB[0]), `${vkCacheA.join(',')} → ${vkCacheB.join(',')}`);
  ok('本站更新不影響 GSAT 快取', JSON.stringify(Object.fromEntries(Object.entries(s2.cacheSizes).filter(([k]) => k.startsWith('gsat-')))) === JSON.stringify(gsatCaches0));
  ok('本站更新後紀錄保留', (await levelOf(vk, '/highschoolvocab6000/', vkSid)) === 2);

  await serve('b', 'b');
  await gs.goto(GS); await booted(gs, '__gsatBooted');
  const gup = await gs.evaluate(async () => { const P = await import('/gsatvocabulary/lab/js/pwa.js'); let r = await P.checkUpdate(); for (let i = 0; i < 40 && r !== 'ready'; i++) { await new Promise(x => setTimeout(x, 500)); r = P.state().waiting ? 'ready' : r; } return r; });
  ok('GSAT 偵測到新版', gup === 'ready', gup);
  await Promise.all([gs.waitForNavigation({ timeout: 30000 }), gs.evaluate(async () => (await import('/gsatvocabulary/lab/js/pwa.js')).applyUpdate())]);
  await booted(gs, '__gsatBooted'); await gs.waitForTimeout(1500);
  const s3 = await snap(gs);
  ok('GSAT 更新不影響本站快取', JSON.stringify(s3.cs.filter(k => k.startsWith('vocab6000-lab-'))) === JSON.stringify(vkCacheB));
  ok('GSAT 更新後兩站紀錄都在', (await levelOf(gs, '/gsatvocabulary/lab/', gsSid)) === 3 && (await levelOf(vk, '/highschoolvocab6000/', vkSid)) === 2);
  ok('沒有頁面錯誤', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close(); server.kill();
  const failed = results.filter(r => !r.pass);
  writeFileSync(join(TMP, 'isolation-results.json'), JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} 通過`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); if (server) server.kill(); process.exit(1); });
