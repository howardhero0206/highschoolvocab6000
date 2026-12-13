#!/usr/bin/env node
/* ==========================================================================
   Phase 3.3 效能量測 (Playwright Chromium；不是實機，結果只供相對比較)
   用法：
     node tests/perf/perf.mjs --scenario A|B|C --profile desktop|mobile|mobile-3g [--records none|500|3000|all|heavy]
                              [--runs 5] [--out /tmp/perf-A-desktop.json] [--long 20]
   情境：A＝正式 data/ (Pilot 100)；B＝完整規模模擬 (/tmp/v6k-scale-full/data)；C＝高負載模擬 (/tmp/v6k-scale-high/data)
         (模擬資料由 tests/fixtures/make_scale_content.py 產生並以 tools/build_data.py --out 建置到 /tmp，不會進入 repo)
   設定：desktop＝1280×860、不節流；mobile＝390×844、CPU 4 倍降速、4G (9 Mbps／60 ms)；mobile-3g＝CPU 4 倍、3G (1.6 Mbps／150 ms)
   伺服器以 --compress 1 模擬 GitHub Pages 的 gzip／brotli 傳輸與 ETag。學習紀錄只在暫存的瀏覽器設定檔中產生，不會寫入任何檔案。
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/* B／C 使用網站複本 (/tmp/v6k-site-B、/tmp/v6k-site-C：data/ 換成模擬資料並重新產生 sw.js 離線清單)，由 tests/perf/make_site.sh 建立 */
const SCEN = { A: null, B: '/tmp/v6k-site-B', C: '/tmp/v6k-site-C' };
const scenario = args.scenario || 'A';
const SITE = args.root || SCEN[scenario];
const DATA = SITE ? SITE + '/data' : null;
const profileName = args.profile || 'desktop';
const PROFILES = {
  desktop: { viewport: { width: 1280, height: 860 }, cpu: 1, net: null },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, cpu: 4, net: { latency: 60, down: 9e6, up: 1.5e6 } },
  'mobile-3g': { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, cpu: 4, net: { latency: 150, down: 1.6e6, up: 0.75e6 } },
};
const PF = PROFILES[profileName];
const RUNS = Number(args.runs || 5);
const LONG = Number(args.long || 20);
const RECORDS = args.records || 'none';
const ONLY = args.only ? new Set(args.only.split(',')) : null;   // boot,ui,quiz,backup,offline,long
const want = k => !ONLY || ONLY.has(k);
const PORT = 8790 + Math.floor(Math.random() * 100);
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';

const stats = xs => {
  const a = xs.filter(x => typeof x === 'number' && Number.isFinite(x)).sort((p, q) => p - q);
  if (!a.length) return null;
  const q = f => a[Math.min(a.length - 1, Math.ceil(f * a.length) - 1)];
  return { n: a.length, median: Math.round(q(0.5) * 10) / 10, p95: Math.round(q(0.95) * 10) / 10, min: Math.round(a[0] * 10) / 10, max: Math.round(a[a.length - 1] * 10) / 10 };
};
const out = { scenario, data: DATA || 'data/ (正式)', profile: profileName, records: RECORDS, runs: RUNS, startedAt: new Date().toISOString(), metrics: {}, notes: [] };
const log = (...a) => console.log('…', ...a);
const put = (k, v) => { out.metrics[k] = v; console.log(k.padEnd(34), JSON.stringify(v)); };

async function server() {
  const a = [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT), '--compress', '1'];
  if (SITE) a.push('--root', SITE);
  const srv = spawn('node', a, { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 600));
  return srv;
}

async function newPage(browser, { sw = true } = {}) {
  const ctx = await browser.newContext({ viewport: PF.viewport, isMobile: !!PF.isMobile, hasTouch: !!PF.hasTouch, deviceScaleFactor: PF.deviceScaleFactor || 1, serviceWorkers: sw ? 'allow' : 'block' });
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Network.enable');
  await cdp.send('Performance.enable');
  if (PF.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: PF.cpu });
  if (PF.net) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: PF.net.latency, downloadThroughput: PF.net.down / 8, uploadThroughput: PF.net.up / 8 });
  p.bytes = 0; p.reqs = 0; p.urls = [];
  cdp.on('Network.loadingFinished', e => { p.bytes += e.encodedDataLength || 0; p.reqs++; });
  cdp.on('Network.requestWillBeSent', e => p.urls.push(e.request.url));
  p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  p.cdp = cdp;
  return p;
}
const booted = p => p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 120000 });
async function heap(p) {
  await p.cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  const m = (await p.cdp.send('Performance.getMetrics')).metrics;
  const g = k => (m.find(x => x.name === k) || {}).value;
  return { heapMB: Math.round(g('JSHeapUsedSize') / 1048576 * 10) / 10, nodes: g('Nodes'), listeners: g('JSEventListeners') };
}
/* 在頁面內量測：執行動作後，等待條件成立 (MutationObserver＋輪詢)；回傳 ms (performance.now) */
const uiTime = (p, act, cond, timeout = 60000) => p.evaluate(async ({ act, cond, timeout }) => {
  const A = new Function('return (async () => {' + act + '})()');
  const C = new Function('return (' + cond + ')');
  const t0 = performance.now();
  await A();
  await new Promise((res, rej) => {
    const end = Date.now() + timeout;
    const tick = () => { let ok = false; try { ok = C(); } catch (e) { ok = false; } if (ok) return res(); if (Date.now() > end) return rej(new Error('timeout: ' + cond)); requestAnimationFrame(tick); };
    tick();
  });
  return performance.now() - t0;
}, { act, cond, timeout });
const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, hash); };

/* ---------------- 學習紀錄 (只在瀏覽器暫存設定檔中產生，以正式備份匯入流程寫入) ---------------- */
async function seedRecords(p, kind) {
  if (kind === 'none') return null;
  return p.evaluate(async ({ kind, M }) => {
    const { getData } = await import(M + 'data.js');
    const B = await import(M + 'backup.js');
    const store = await import(M + 'store.js');
    const D = getData();
    const ents = D.entries.filter(e => (e.senses || []).length);
    const nE = kind === '500' ? 500 : kind === '3000' ? 3000 : ents.length;
    const pick = ents.slice(0, Math.min(nE, ents.length));
    const now = Date.now(), day = 86400000;
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const senses = [], logs = [], results = [], entries = [];
    const heavy = kind === 'heavy';
    pick.forEach((e, i) => {
      if (i % (heavy ? 3 : 10) === 0) entries.push({ id: e.entryId, fav: true, favAt: now - i * 1000, updatedAt: now - i * 1000 });
      e.senses.forEach((s, j) => {
        const lv = 1 + Math.floor(rnd() * 4);
        senses.push({ id: s.senseId, entryId: e.entryId, level: lv, fav: heavy && j === 0 && i % 2 === 0, favAt: null, firstStudiedAt: now - 120 * day, lastStudiedAt: now - Math.floor(rnd() * 30) * day, updatedAt: now - i });
      });
    });
    const allS = senses.map(s => s.id);
    const nLogs = heavy ? 22000 : Math.round(senses.length * 1.5);
    for (let k = 0; k < nLogs; k++) {
      const sid = allS[k % allS.length];
      logs.push({ logId: 'PERF-L' + k, at: now - (nLogs - k) * 600000, source: k % 3 ? 'flashcards' : 'srs', senseId: sid, entryId: sid.slice(0, 17), rating: k % 3 ? ['again', 'hard', 'good', 'mastered'][k % 4] : ['again', 'hard', 'good', 'easy'][k % 4], levelBefore: 1, levelAfter: 2, mode: 'perf' });
    }
    const nRes = heavy ? 105000 : Math.round(senses.length * 3);
    for (let k = 0; k < nRes; k++) {
      const sid = allS[(k * 7) % allS.length];
      const ok = rnd() > 0.3;
      results.push({ resultId: 'PERF-R' + k, at: now - (nRes - k) * 60000, attemptId: 'PERF-A' + Math.floor(k / 20), qIndex: k % 20, questionId: null, type: 'meaning-choice', senseId: sid, entryId: sid.slice(0, 17), outcome: ok ? 'correct' : 'wrong', answer: 'x', correctAnswer: 'y', mode: 'practice', elapsedMs: 4000, source: 'perf' });
    }
    const notes = heavy ? allS.slice(0, 1500).map((sid, k) => ({ t: sid, f: { memo: '效能量測筆記 ' + k }, ex: [], createdAt: now - k, updatedAt: now - k })) : [];
    const lists = heavy ? Array.from({ length: 40 }, (_, k) => ({ id: 'LPERF' + String(k).padStart(4, '0'), name: '單字本 ' + k, desc: '', items: allS.slice(k * 50, k * 50 + 200).map(id => ({ k: 's', id })), createdAt: now, updatedAt: now })) : [];
    const obj = { format: store.EXPORT_FORMAT, formatVersion: 6, app: { name: 'Vocabulary 6000 Lab', version: 'perf' }, exportedAt: new Date().toISOString(), dataset: null,
      counts: {}, entries, senses, reviewLogs: logs, quiz: { version: 1, attempts: [], results, notes: {}, lists: [], banks: [], reviews: {}, reports: [] },
      mine: heavy ? { version: 1, lists, notes, tagDefs: [], tagLinks: [] } : undefined };
    const t0 = performance.now();
    const parsed = await B.parseBackup(obj);
    const t1 = performance.now();
    const r = await B.applyBackup(parsed, 'replace', { noSafety: true, allowNoSafety: true });
    const t2 = performance.now();
    return { entries: pick.length, senses: senses.length, favorites: entries.length, reviewLogs: logs.length, answers: results.length, notes: notes.length, lists: lists.length,
      importBytes: JSON.stringify(obj).length, parseMs: Math.round(t1 - t0), applyMs: Math.round(t2 - t1), errors: r.errors };
  }, { kind, M });
}

(async () => {
  const srv = await server();
  const browser = await chromium.launch();
  try {
    /* 1. 冷啟動 (全新瀏覽器設定檔) 及暖啟動 (同一設定檔重新開啟，Service Worker＋快取) */
    const cold = [], coldBytes = [], coldReqs = [], warm = [], warmBytes = [], offlineCore = [];
    for (let i = 0; i < RUNS; i++) {
      const p = await newPage(browser);
      const t0 = Date.now();
      await p.goto(BASE);
      await booted(p);
      cold.push(Date.now() - t0); coldBytes.push(p.bytes); coldReqs.push(p.reqs);
      await p.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller || false, null, { timeout: 90000 }).catch(() => out.notes.push('Service Worker 未在 90 秒內控制頁面'));
      await p.waitForTimeout(300);
      offlineCore.push(await p.evaluate(async () => { let n = 0; for (const k of await caches.keys()) { if (!k.startsWith('vocab6000-lab-')) continue; const c = await caches.open(k); for (const r of await c.keys()) { const b = await (await c.match(r)).arrayBuffer(); n += b.byteLength; } } return n; }));
      p.bytes = 0;
      const t1 = Date.now();
      await p.reload();
      await booted(p);
      warm.push(Date.now() - t1); warmBytes.push(p.bytes);
      if (p.errs.length) out.notes.push('boot errors: ' + p.errs.slice(0, 2).join(' | '));
      await p.context().close();
    }
    put('coldBoot.ms', stats(cold)); put('coldBoot.transferBytes', stats(coldBytes)); put('coldBoot.requests', stats(coldReqs));
    put('warmBoot.ms', stats(warm)); put('warmBoot.transferBytes', stats(warmBytes)); put('offlineCore.storedBytes', stats(offlineCore));

    if (!want('ui') && !want('quiz') && !want('backup') && !want('offline') && !want('long')) return;
    /* 2. 互動量測 (同一個頁面重複 RUNS 次) */
    const p = await newPage(browser);
    await p.goto(BASE); await booted(p);
    await p.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller || false, null, { timeout: 90000 }).catch(() => out.notes.push('Service Worker 未在 90 秒內控制頁面'));
    if (RECORDS !== 'none') {
      const r = await seedRecords(p, RECORDS); put('records.seed', r);
      await p.reload(); await booted(p);
      const t = Date.now(); await p.reload(); await booted(p); put('warmBoot.firstAfterImport.ms', Date.now() - t);   // 讀取快取尚未建立 (逐筆讀取)
      await p.waitForTimeout(12000);   // 讓背景重建作答結果讀取快取 (4 秒後於閒置時寫入)
    }
    const tBootRec = [];
    for (let i = 0; i < Math.min(3, RUNS); i++) { const t = Date.now(); await p.reload(); await booted(p); tBootRec.push(Date.now() - t); }
    put('warmBoot.withRecords.ms', stats(tBootRec));
    put('warmBoot.phases.ms', await p.evaluate(() => { const ms = performance.getEntriesByType('mark').filter(m => m.name.startsWith('v6k-boot-')); let prev = 0; const o = {}; ms.forEach(m => { o[m.name.slice(9)] = Math.round(m.startTime - prev); prev = m.startTime; }); return o; }));
    if (want('diag')) put('diag.idbRead', await p.evaluate(async M => {
      const S = await import(M + 'store.js'); const db = S.getDB(); const o = {};
      for (const name of [...db.objectStoreNames]) {
        const t0 = performance.now();
        const all = await new Promise((res, rej) => { const r = db.transaction(name, 'readonly').objectStore(name).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        o[name] = { n: all.length, getAllMs: Math.round(performance.now() - t0) };
      }
      const Q = await import(M + 'quiz/qstore.js'); const t1 = performance.now(); await Q.init(); o.qstoreInitMs = Math.round(performance.now() - t1);
      return o;
    }, M));
    put('heap.afterBoot', await heap(p));

    const words = await p.evaluate(async M => {
      const D = (await import(M + 'data.js')).getData();
      const es = D.entries.filter(e => (e.senses || []).length);
      const pick = k => es[Math.floor(es.length * k)] || es[0];
      return { en: [0.1, 0.3, 0.5, 0.7, 0.9, 0.2, 0.4, 0.6].map(k => pick(k).headword.slice(0, 4)), zh: [0.15, 0.35, 0.55, 0.75, 0.95, 0.25].map(k => (pick(k).senses[0].meaningZh || '').replace(/[()（）]/g, '').slice(0, 2)), entries: es.length, senses: es.reduce((n, e) => n + e.senses.length, 0), all: D.allEntries.length };
    }, M);
    put('dataset', { learnableEntries: words.entries, approvedSenses: words.senses, officialEntries: words.all });
    if (want('ui')) {
    const lib = [], sEn = [], sZh = [], sEngine = [], filt = [], filtEngine = [], det = [], stale = [];
    for (let i = 0; i < RUNS; i++) {
      await go(p, '#/'); await p.waitForTimeout(150);
      lib.push(await uiTime(p, `location.hash = '#/library'`, `document.querySelector('[data-count="entries"]') && document.querySelectorAll('main article').length > 0`));
      await p.waitForTimeout(200);
      const q = words.en[i % words.en.length], z = words.zh[i % words.zh.length];
      // 等待結果數字更新 (含 150 ms 輸入防抖)
      sEn.push(await uiTime(p, `const el = document.querySelector('main input[type=search]'); window.__c0 = document.querySelector('[data-count="entries"]').textContent; el.value = ${JSON.stringify(q)}; el.dispatchEvent(new Event('input', { bubbles: true }));`, `document.querySelector('[data-count="entries"]').textContent !== window.__c0`).catch(() => null));
      await p.waitForTimeout(250);
      sZh.push(await uiTime(p, `const el = document.querySelector('main input[type=search]'); window.__c0 = document.querySelector('[data-count="entries"]').textContent; el.value = ${JSON.stringify(z)}; el.dispatchEvent(new Event('input', { bubbles: true }));`, `document.querySelector('[data-count="entries"]').textContent !== window.__c0`).catch(() => null));
      await p.waitForTimeout(250);
      // 快速連續輸入：最後結果必須對應最後一次輸入 (不得顯示過期結果)
      const st = await p.evaluate(async ({ a, b, M }) => {
        const el = document.querySelector('main input[type=search]');
        for (const v of [a.slice(0, 1), a.slice(0, 2), a, b]) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(r => setTimeout(r, 40)); }
        await new Promise(r => setTimeout(r, 700));
        const S = await import(M + 'search.js'); const D = (await import(M + 'data.js')).getData();
        const want = S.filterAndSort(D, { ...S.defaultState(), q: b });
        const shown = Number(document.querySelector('[data-count="entries"]').textContent.replace(/[^\d]/g, ''));
        return shown === want.entryCount;
      }, { a: q, b: z, M });
      stale.push(st);
      sEngine.push(await p.evaluate(async ({ q, M }) => { const S = await import(M + 'search.js'); const D = (await import(M + 'data.js')).getData(); const t = performance.now(); S.filterAndSort(D, { ...S.defaultState(), q }); return performance.now() - t; }, { q, M }));
      filtEngine.push(await p.evaluate(async M => { const S = await import(M + 'search.js'); const D = (await import(M + 'data.js')).getData(); const t = performance.now(); S.filterAndSort(D, { ...S.defaultState(), ceecLevels: [3], posGroups: ['n'] }); return performance.now() - t; }, M));
      await p.evaluate(() => { const el = document.querySelector('main input[type=search]'); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
      await p.waitForTimeout(400);
      const lv = 1 + (i % 6);
      filt.push(await uiTime(p, `window.__c0 = document.querySelector('[data-count="entries"]').textContent; const b = document.querySelector('button[data-f="ceecLevels"][data-v="${lv}"]'); b.click();`, `document.querySelector('[data-count="entries"]').textContent !== window.__c0`).catch(() => null));
      await p.evaluate(lv => { const b = document.querySelector(`button[data-f="ceecLevels"][data-v="${lv}"]`); if (b) b.click(); }, lv);
      await p.waitForTimeout(300);
      det.push(await uiTime(p, `window.__d = document.querySelector('main [data-act="detail"]'); window.__dEid = window.__d && window.__d.closest('[data-eid]').dataset.eid; window.__d && window.__d.click();`, `!window.__d || !document.querySelector('main [data-eid="' + window.__dEid + '"] [data-act="detail"]')`).catch(() => null));
    }
    put('library.firstRender.ms', stats(lib));
    put('search.en.ui.ms(含150ms防抖)', stats(sEn)); put('search.zh.ui.ms(含150ms防抖)', stats(sZh)); put('search.engine.ms', stats(sEngine));
    put('search.noStaleResults', stale.every(Boolean) ? `${stale.length}/${stale.length}` : `${stale.filter(Boolean).length}/${stale.length}`);
    put('filter.ceecLevel.ui.ms', stats(filt)); put('filter.engine.ms', stats(filtEngine)); put('detail.open.ms', stats(det));
    put('heap.afterLibrary', await heap(p));

    /* 3. 單字卡、智慧複習、分析、錯題本 */
    const fc = [], rv = [], an = [], eb = [], hist = [];
    for (let i = 0; i < RUNS; i++) {
      await go(p, '#/'); await p.waitForTimeout(150);
      fc.push(await uiTime(p, `location.hash = '#/flashcards'`, `document.querySelector('[data-fc="start"]')`).catch(() => null));
      await go(p, '#/'); await p.waitForTimeout(150);
      rv.push(await uiTime(p, `location.hash = '#/review'`, `document.querySelector('main .rv-view') && !document.querySelector('main .loading')`).catch(() => null));
      await go(p, '#/'); await p.waitForTimeout(150);
      an.push(await uiTime(p, `location.hash = '#/analytics'`, `document.querySelector('main .an-view')`).catch(() => null));
      await go(p, '#/'); await p.waitForTimeout(150);
      eb.push(await uiTime(p, `location.hash = '#/my?tab=errors'`, `document.querySelector('main .eb-view, main [data-tab="errors"][aria-selected="true"]')`).catch(() => null));
      await go(p, '#/'); await p.waitForTimeout(150);
      hist.push(await uiTime(p, `location.hash = '#/quiz?tab=history'`, `document.querySelector('main #qz-tab-history[aria-selected="true"]') && !document.querySelector('main .qz-loading')`).catch(() => null));
    }
    put('flashcards.open.ms', stats(fc)); put('review.open.ms', stats(rv)); put('analytics.open.ms', stats(an)); put('errorbook.open.ms', stats(eb)); put('quizHistory.open.ms', stats(hist));
    }

    /* 4. 自我測驗組卷 (10／20／50 題、跨級別混合)：載入＝題庫檔下載＋解碼；組卷＝buildQuiz */
    const levels = await p.evaluate(async M => (await import(M + 'data.js')).getData().levels, M);
    if (want('quiz')) {
    const quizCase = async (name, cfg) => {
      const tot = [], load = [], build = [], got = [];
      for (let i = 0; i < RUNS; i++) {
        await p.evaluate(async ({ c, M }) => { const Q = await import(M + 'quiz/qsettings.js'); const S = await import(M + 'quiz/qstore.js'); await S.clearDraft(); Q.setQz('lastConfig', c); }, { c: { style: 'practice', timing: 'none', ...cfg }, M });
        await go(p, '#/'); await p.waitForTimeout(100); await go(p, '#/quiz');
        await p.waitForSelector('[data-qa="start"]', { timeout: 60000 });
        await p.waitForTimeout(250);
        if (await p.locator('[data-qa="start"]').isDisabled()) { got.push(0); continue; }
        await p.evaluate(() => performance.clearMarks());
        const t = await uiTime(p, `document.querySelector('[data-qa="start"]').click(); await new Promise(r => setTimeout(r, 0)); const m = document.querySelector('.modal .btn.danger-solid'); if (m) m.click();`, `document.querySelector('main .qz-run') && location.hash.includes('run=')`).catch(e => { out.notes.push(name + ': ' + String(e.message).slice(0, 160)); return null; });
        const m = await p.evaluate(async M => { const g = n => (performance.getEntriesByName(n)[0] || {}).startTime; const d = (await import(M + 'quiz/qstore.js')).peekDraft(); return { load: g('v6k-quiz-loaded') - g('v6k-quiz-start'), build: g('v6k-quiz-built') - g('v6k-quiz-loaded'), n: d ? d.questions.length : 0 }; }, M);
        tot.push(t); load.push(m.load); build.push(m.build); got.push(m.n);
        await p.evaluate(async M => { const S = await import(M + 'quiz/qstore.js'); await S.clearDraft(); }, M);
      }
      put(`quiz.${name}.total.ms`, stats(tot)); put(`quiz.${name}.loadBank.ms`, stats(load)); put(`quiz.${name}.build.ms`, stats(build)); put(`quiz.${name}.questions`, stats(got));
    };
    const lv1 = [levels[0]];
    await quizCase('mixed10.L1', { mode: 'mixed', size: 'custom', customSize: 10, years: lv1 });
    await quizCase('mixed20.L1', { mode: 'mixed', size: 'custom', customSize: 20, years: lv1 });
    await quizCase('mixed50.L1', { mode: 'mixed', size: 'custom', customSize: 50, years: lv1 });
    await quizCase('mixed50.L1-6', { mode: 'mixed', size: 'custom', customSize: 50, years: [] });
    await quizCase('meaning50.L1-3', { mode: 'custom', types: ['meaning-choice'], size: 'custom', customSize: 50, years: levels.slice(0, 3) });
    put('quiz.requestedFiles', await p.evaluate(async M => (await import(M + 'quiz/bank.js')).loadedFiles(), M));
    put('heap.afterQuiz', await heap(p));
    }

    /* 5. 備份匯出及匯入 (含全部學習紀錄) */
    if (want('backup')) {
    const ex = await p.evaluate(async M => {
      const B = await import(M + 'backup.js');
      const t0 = performance.now(); const obj = await B.buildBackup(); const t1 = performance.now();
      const txt = JSON.stringify(obj); const t2 = performance.now();
      const parsed = await B.parseBackup(JSON.parse(txt)); const t3 = performance.now();
      const r = await B.applyBackup(parsed, 'merge', { noSafety: true, allowNoSafety: true }); const t4 = performance.now();
      return { exportMs: Math.round(t1 - t0), stringifyMs: Math.round(t2 - t1), bytes: txt.length, parseMs: Math.round(t3 - t2), mergeImportMs: Math.round(t4 - t3), senses: obj.senses.length, reviewLogs: obj.reviewLogs.length, quizResults: obj.quiz.results.length, integrity: parsed.integrity, errors: r.errors };
    }, M);
    put('backup.exportImport', ex);
    }

    /* 6. 單一級別離線下載 (Service Worker 控制頁面時) */
    if (want('offline')) {
    const dl = await p.evaluate(async ({ M, lv }) => {
      const P = await import(M + 'pwa.js');
      if (!navigator.serviceWorker || !navigator.serviceWorker.controller) return { skipped: 'no-sw' };
      const t0 = performance.now(); let last = null;
      const r = await P.downloadLevel(lv, x => { last = x; });
      return { ms: Math.round(performance.now() - t0), result: r, lastProgress: last };
    }, { M, lv: levels[levels.length - 1] }).catch(e => ({ error: String(e) }));
    put('offline.downloadLevel', dl);
    }

    /* 7. 長時間重複操作：記憶體及 DOM 節點是否持續增加 */
    if (want('long')) {
    const h0 = await heap(p);
    const series = [];
    for (let i = 0; i < LONG; i++) {
      await go(p, '#/library'); await p.waitForTimeout(250);
      await p.evaluate(v => { const el = document.querySelector('main input[type=search]'); if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } }, words.en[i % words.en.length]);
      await p.waitForTimeout(300);
      await go(p, '#/flashcards'); await p.waitForTimeout(200);
      await go(p, '#/quiz'); await p.waitForTimeout(250);
      await go(p, '#/analytics'); await p.waitForTimeout(200);
      await go(p, '#/'); await p.waitForTimeout(150);
      if (i % 5 === 4) series.push(await heap(p));
    }
    const h1 = await heap(p);
    put('longRun', { cycles: LONG, before: h0, after: h1, series, heapGrowthMB: Math.round((h1.heapMB - h0.heapMB) * 10) / 10, nodeGrowth: h1.nodes - h0.nodes });
    }
    put('pageErrors', p.errs.slice(0, 5));
    await p.context().close();
  } finally {
    await browser.close();
    srv.kill();
    out.finishedAt = new Date().toISOString();
    if (args.out) writeFileSync(args.out, JSON.stringify(out, null, 1));
  }
})().catch(e => { console.error(e); process.exit(1); });
