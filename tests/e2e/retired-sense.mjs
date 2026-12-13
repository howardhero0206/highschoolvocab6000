#!/usr/bin/env node
/* ==========================================================================
   停用字義 (review.status = retired) 與歷史學習紀錄相容性回歸測試 (Playwright Chromium)
   用法：node tests/e2e/retired-sense.mjs [--port 8786] [--senses <senseId,...>] [--old-ref <git ref>] [--site <部署產物>] [--out <結果 JSON>]

   每次教材修訂把「已上線字義」改為 retired 時都要執行 (Phase 4 第二輪 chest S003 起的永久回歸測試)。
   - 預設自動找出：有效批次中 retired、且在被取代的舊批次中曾經 approved 的字義 (＝曾經上線、現在停用)。
   - 「舊版網站」：預設以目前網站為基礎，只把這些字義還原成舊批次的核准版本後重建 data/ 與 sw.js
     (只差在停用這件事)；--old-ref 改用 git 上的舊版本 (程式與資料都是舊版，模擬真實升級)。
   - 「新版網站」：目前 repo (或 --site 指定的部署產物)。
   流程：舊版網站 (有 Service Worker) 上建立該字義及對照字義的熟悉度、收藏、單字卡評價／複習排程、
   測驗作答與錯題、錯題筆記、自訂單字本、個人筆記、標籤、未完成的複習回合 → 伺服器換成新版 →
   Service Worker 更新 → 檢查：
     1. 舊紀錄 (IndexedDB 所有 store 與 localStorage) 逐筆保留，沒有刪除或改寫
     2. 停用字義不在新版字庫；同詞條其他有效字義正常
     3. 各頁面 (含單字卡、複習、測驗紀錄、錯題本、單字本、筆記、標籤、分析) 無錯誤、無空白、無 undefined/NaN
     4. 新的學習及測驗流程 (單字卡牌組、今日複習、清單複習、測驗範圍、錯題重測) 不含停用字義；未完成的舊回合可繼續
     5. 學習統計只計有效字義 (與既有規則一致)
     6. 備份匯出仍含停用字義的歷史紀錄，匯入到新裝置不遺失
     7. 離線重新開啟正常，舊版快取已清除
   網站副本都在 /tmp/v6k-rs；repo 不會被修改。
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn, execSync, execFileSync } from 'node:child_process';
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8786);
const TMP = '/tmp/v6k-rs';
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const SITE = args.site ? resolve(args.site) : null;
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
const ev = (p, fn, a) => p.evaluate(fn, a);
const readJSON = p => JSON.parse(readFileSync(p, 'utf8'));
const status = o => ((o && o.review) || {}).status || 'missing';

/* ------------------------------ 找出停用字義 ------------------------------ */
function batchFiles(contentDir) {
  const out = [];
  const bd = join(contentDir, 'batches');
  for (const lv of readdirSync(bd).filter(x => /^L\d$/.test(x)).sort()) for (const f of readdirSync(join(bd, lv)).filter(x => x.endsWith('.json')).sort()) out.push(join(bd, lv, f));
  return out;
}
function retiredTargets(contentDir, only) {
  const docs = batchFiles(contentDir).map(p => ({ p, d: readJSON(p) }));
  const superseded = new Set(docs.flatMap(x => x.d.supersedes || []));
  const eff = docs.filter(x => !superseded.has(x.d.batchId));
  const old = docs.filter(x => superseded.has(x.d.batchId));
  const targets = [];
  for (const { p, d } of eff) for (const e of d.entries || []) (e.senses || []).forEach((s, i) => {
    if (only ? !only.includes(s.senseId) : status(s) !== 'retired') return;
    // 舊批次中最後一個核准版本 (曾經上線)
    let prev = null;
    for (const o of old) for (const oe of o.d.entries || []) for (const os of oe.senses || []) {
      if (os.senseId === s.senseId && status(os) === 'approved' && (!prev || (os.review.revision || 0) >= (prev.review.revision || 0))) prev = os;
    }
    if (!prev && !only) return;
    targets.push({ file: p, entryId: e.entryId, index: i, senseId: s.senseId, prev, entryApproved: status(e) === 'approved' });
  });
  return targets;
}

/* ------------------------------ 網站副本 ------------------------------ */
function copySite(dst) {
  mkdirSync(dst, { recursive: true });
  if (SITE) { cpSync(SITE, dst, { recursive: true }); return; }
  execSync(`tar -C "${ROOT}" --exclude=.git --exclude=content --exclude=tests --exclude=node_modules -cf - . | tar -C "${dst}" -xf -`);
}
function rebuildOffline(site) {
  const tool = join(site, 'tools', 'build_offline.mjs');
  const temp = !existsSync(tool);
  if (temp) { mkdirSync(join(site, 'tools'), { recursive: true }); cpSync(join(ROOT, 'tools', 'build_offline.mjs'), tool); }
  execSync(`node "${tool}"`, { stdio: 'ignore' });
  if (temp) rmSync(join(site, 'tools'), { recursive: true, force: true });
}
function prepare(targets) {
  rmSync(TMP, { recursive: true, force: true }); mkdirSync(TMP, { recursive: true });
  copySite(join(TMP, 'new'));
  if (args['old-ref']) {
    mkdirSync(join(TMP, 'old'));
    execSync(`git -C "${ROOT}" archive ${args['old-ref']} | tar -C "${join(TMP, 'old')}" -xf -`);
    return 'git ' + args['old-ref'];
  }
  // 舊版＝新版網站，只把停用字義還原成舊批次的核准版本，再重建 data/ 及 sw.js
  execSync(`tar -C "${ROOT}" -cf - content | tar -C "${TMP}" -xf -`);
  const byFile = new Map();
  targets.forEach(t => { if (!byFile.has(t.file)) byFile.set(t.file, []); byFile.get(t.file).push(t); });
  byFile.forEach((ts, f) => {
    const p = join(TMP, 'content', f.slice(join(ROOT, 'content').length + 1));
    const d = readJSON(p);
    ts.forEach(t => { const e = d.entries.find(x => x.entryId === t.entryId); e.senses[t.index] = t.prev; });
    writeFileSync(p, JSON.stringify(d, null, 2) + '\n');
  });
  cpSync(join(TMP, 'new'), join(TMP, 'old'), { recursive: true });
  rmSync(join(TMP, 'old', 'data', 'levels'), { recursive: true, force: true });
  rmSync(join(TMP, 'old', 'data', 'quiz'), { recursive: true, force: true });
  execFileSync('python3', [join(ROOT, 'tools', 'build_data.py'), '--content', join(TMP, 'content'), '--out', join(TMP, 'old', 'data'), '--quiet'], { stdio: 'inherit' });
  rebuildOffline(join(TMP, 'old'));
  return '只還原停用字義';
}

let server = null;
async function serve(site) {
  if (server) { server.kill(); await new Promise(r => setTimeout(r, 300)); }
  server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT), '--root', join(TMP, site)], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 500));
}
const booted = p => p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
const controlled = p => p.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 90000 });
async function waitWaiting(p, timeout = 90000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); if (!r) return 'none'; try { await r.update(); } catch (e) { /* noop */ } return r.waiting ? 'waiting' : r.installing ? 'installing' : 'idle'; });
    if (s === 'waiting') return true;
    await p.waitForTimeout(700);
  }
  return false;
}
async function newPage(ctx) {
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  return p;
}
/* IndexedDB 全部 store 原始紀錄＋本站 localStorage */
async function rawDump(p) {
  return ev(p, async M => {
    const store = await import(M + 'store.js');
    const db = store.getDB();
    const out = { idb: {}, ls: {} };
    for (const name of [...db.objectStoreNames]) {
      out.idb[name] = await new Promise((res, rej) => {
        const t = db.transaction(name, 'readonly'); const os = t.objectStore(name); const k = os.getAllKeys(); const v = os.getAll();
        t.oncomplete = () => res(k.result.map((key, i) => [String(key), v.result[i]])); t.onerror = () => rej(t.error);
      });
    }
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(store.LS_PREFIX)) out.ls[k] = localStorage.getItem(k); }
    return out;
  }, M);
}
const stable = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(y => [y, x[y]])) : x));
/* 啟動時會自動更新的執行狀態 (不是學習紀錄)：
   quizResultsCache＝作答結果讀取快取 (會重建)；analyticsDay:<今天>＝今天的熟悉度快照 (隨目前字庫重算；過去日期不得改變)；
   quizDraft＝作答中草稿 (已交卷的草稿啟動時清除，下方另外檢查) */
const today = () => { const d = new Date(); const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const volatileMeta = k => k === 'quizResultsCache' || k === 'quizDraft' || k === 'analyticsDay:' + today();

(async () => {
  const only = args.senses ? args.senses.split(',').map(x => x.trim()).filter(Boolean) : null;
  const targets = retiredTargets(join(ROOT, 'content'), only);
  if (!targets.length) { console.log('沒有曾經上線後停用的字義 (略過)'); process.exit(0); }
  const how = prepare(targets);
  const T = targets[0];
  const SID = T.senseId, EID = T.entryId;
  console.log(`停用字義：${targets.map(t => t.senseId).join(', ')}；舊版網站：${how}`);

  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await newPage(ctx);

    /* ---------------- 1. 舊版網站：建立學習紀錄 ---------------- */
    await serve('old');
    await p.goto(BASE); await booted(p); await controlled(p);
    const oldInfo = await ev(p, async ({ M, SID, EID }) => {
      const D = (await import(M + 'data.js')).getData();
      const e = D.byId.get(EID);
      const P = await import(M + 'progress.js');
      return { has: D.senseById.has(SID), senses: e ? e.senses.map(s => s.senseId) : [], meaning: (D.senseById.get(SID) || {}).meaningZh || (D.senseById.get(SID) || {}).zh || '',
        total: D.counts.senses, version: (await import(M + 'site.js')).SITE.version, caches: await caches.keys() };
    }, { M, SID, EID });
    ok('[舊版] 停用字義在舊版字庫中 (曾經上線)', oldInfo.has, `${SID}；${EID} 字義 ${oldInfo.senses.join('/')}`);
    const OTHERS = oldInfo.senses.filter(s => !targets.some(t => t.senseId === s));
    const ALL = [...OTHERS, SID];
    const OLD_MEANING = oldInfo.meaning;

    // 先做一次真正的測驗，取得實際測驗紀錄格式
    await ev(p, async M => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', { style: 'practice', timing: 'none', mode: 'mixed', size: 5 }), M);
    await p.goto(BASE + '#/quiz');
    const start = p.locator('[data-qa="start"]'); await start.waitFor({ timeout: 20000 });
    await start.click(); await p.waitForSelector('.qz-card', { timeout: 20000 });
    for (let k = 0; k < 30; k++) {
      const st = await ev(p, async M => { const S = await import(M + 'quiz/qstore.js'); const d = S.peekDraft(); if (!d) return null; const q = d.questions[d.cur]; return { type: q.type, ci: q.correctIndex, mo: q.meaningOrder || null }; }, M);
      if (!st) break;
      if (st.type === 'matching') { for (let i = 0; i < 4; i++) { await p.click(`[data-mw="${i}"]`); await p.click(`[data-mm="${st.mo.indexOf(i)}"]`); } }
      else if (await p.locator('#qz-input').count()) await p.fill('#qz-input', 'zzzz');
      else await p.click(`[data-opt="${(st.ci + 1) % 4}"]`);
      await p.click('[data-qz="check"]'); await p.waitForSelector('[data-qz="next"]', { timeout: 5000 }); await p.click('[data-qz="next"]'); await p.waitForTimeout(120);
      if (await ev(p, async M => !(await import(M + 'quiz/qstore.js')).peekDraft(), M)) break;
    }
    await p.waitForTimeout(800);

    const seeded = await ev(p, async ({ M, SID, EID, OTHERS }) => {
      const store = await import(M + 'store.js'); const srs = await import(M + 'srs/engine.js'); const Q = await import(M + 'quiz/qstore.js');
      const mine = await import(M + 'mine/mstore.js'); const SS = await import(M + 'srs/session.js');
      const day = 86400000, now = Date.now();
      // 熟悉度＋收藏 (停用字義＝熟悉、收藏；對照字義各一)
      store.change([{ kind: 'sense', id: SID, entryId: EID, level: 3, fav: true }, { kind: 'sense', id: OTHERS[0], entryId: EID, level: 2 }, ...(OTHERS[1] ? [{ kind: 'sense', id: OTHERS[1], entryId: EID, level: 4, fav: true }] : []), { kind: 'entry', id: EID, fav: true }], 'e2e 停用字義');
      await new Promise(r => setTimeout(r, 600));
      // 單字卡評價／複習排程：停用字義已到期
      await srs.rate({ sid: SID, eid: EID, rating: 'good', now: now - 9 * day, logId: 'E2E-RS-1', label: 'e2e' });
      await srs.rate({ sid: SID, eid: EID, rating: 'again', now: now - 3 * day, logId: 'E2E-RS-2', label: 'e2e' });
      await srs.rate({ sid: OTHERS[0], eid: EID, rating: 'good', now: now - 2 * day, logId: 'E2E-RS-3', label: 'e2e' });
      // 測驗作答與錯題：複製剛才的實際測驗，第一題改成停用字義 (答錯)、第二題改成對照字義 (答錯)
      const a0 = Q.allAttempts()[0];
      const rs0 = Q.allResults().filter(r => r.attemptId === a0.attemptId);
      const A = JSON.parse(JSON.stringify(a0)); A.attemptId = 'E2ERSA' + now.toString(36).toUpperCase();
      const remap = [SID, OTHERS[0]];
      remap.forEach((sid, i) => { if (A.questions[i]) { A.questions[i].senseId = sid; A.questions[i].entryId = EID; if (A.questions[i].pairs) A.questions[i].pairs.forEach(x => { x.senseId = sid; x.entryId = EID; }); } });
      const R = rs0.map((r, i) => ({ ...r, resultId: 'E2ERSR' + i + now.toString(36).toUpperCase(), attemptId: A.attemptId, ...(r.qIndex < 2 ? { senseId: remap[r.qIndex], entryId: EID, outcome: 'wrong', correct: false } : {}) }));
      const sub = await Q.submitAttempt(A, R);
      await Q.updateNotes({ [SID]: { reasons: ['字義混淆'], note: 'e2e 停用字義錯題筆記', updatedAt: now } });
      // 自訂單字本、個人筆記、標籤
      const l1 = mine.createList({ name: 'e2e 停用字義', items: [{ k: 's', id: SID }, { k: 's', id: OTHERS[0] }] });
      const l2 = mine.createList({ name: 'e2e 整個詞條', items: [{ k: 'e', id: EID }] });
      const n1 = mine.saveNote('s:' + SID, { f: { note: 'e2e 停用字義筆記', mnemonic: 'box' } });
      const tag = mine.allTags()[0];
      if (tag) mine.applyTag(['s:' + SID], tag.id, true);
      await mine.flush();
      // 未完成的複習回合 (停用字義是第一張)
      const s = SS.create('custom', [{ sid: SID, eid: EID, q: 'relearning' }, ...OTHERS.map(x => ({ sid: x, eid: EID, q: 'review' }))], { label: 'e2e 未完成回合' });
      SS.save(s, { force: true });
      await new Promise(r => setTimeout(r, 1200));
      return { sub: sub.ok, attemptId: A.attemptId, list: l1.ok && l1.list.id, list2: l2.ok && l2.list.id, note: n1.ok, tag: tag ? tag.id : null, session: s.id,
        rec: store.getSenseRec(SID), state: !!srs.getState(SID), logs: srs.historyFor(SID).length, results: Q.resultsFor(SID).length };
    }, { M, SID, EID, OTHERS });
    ok('[舊版] 建立停用字義的熟悉度、收藏、複習排程、測驗錯題、筆記、單字本、標籤、未完成回合',
      seeded.sub && seeded.list && seeded.note && seeded.rec.level > 0 && seeded.rec.fav && seeded.state && seeded.logs === 2 && seeded.results >= 1, JSON.stringify({ logs: seeded.logs, results: seeded.results, tag: seeded.tag }));
    // 學習分析：今天的快照之外，另放一天「昨天」的快照 (舊字庫順序)，確認過去的快照及其字義順序都保留
    await p.goto(BASE + '#/analytics'); await p.waitForTimeout(2500);
    const yday = await ev(p, async M => {
      const store = await import(M + 'store.js'); const A = await import(M + 'analytics/astore.js'); const db = store.getDB();
      const d = new Date(Date.now() - 86400000); const pd = x => String(x).padStart(2, '0'); const y = `${d.getFullYear()}-${pd(d.getMonth() + 1)}-${pd(d.getDate())}`;
      const all = await new Promise(r => { const t = db.transaction('meta', 'readonly'); const q = t.objectStore('meta').getAll(); q.onsuccess = () => r(q.result); });
      const cur = all.find(x => x.key.startsWith(A.DAY_PREFIX));
      if (!cur) return null;
      await new Promise(r => { const t = db.transaction('meta', 'readwrite'); t.objectStore('meta').put({ ...cur, key: A.DAY_PREFIX + y, value: { ...cur.value, day: y } }); t.oncomplete = r; });
      return { day: y, order: cur.value.order };
    }, M);
    ok('[舊版] 建立過去一天的學習分析快照', !!yday, yday ? `${yday.day} 順序 ${yday.order}` : '');
    const oldStats = await ev(p, async M => { const D = (await import(M + 'data.js')).getData(); const P = await import(M + 'progress.js'); const s = P.computeStats(D); return { senses: s.senses, learned: s.learnedSenses, fav: s.favSenses, mastered: s.masteredSenses }; }, M);
    await p.reload(); await booted(p);
    const before = await rawDump(p);
    const beforeBackup = await ev(p, async M => { const B = await import(M + 'backup.js'); return JSON.stringify(await B.buildBackup()); }, M);
    ok('[舊版] 舊版備份含停用字義', beforeBackup.includes(SID));

    /* ---------------- 2. 換成新版網站，Service Worker 更新 ---------------- */
    await serve('new');
    ok('[升級] 偵測到新版 Service Worker', await waitWaiting(p));
    await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); r.waiting.postMessage({ type: 'SKIP_WAITING' }); });
    await p.waitForTimeout(1500);
    p.errs.length = 0;
    await p.reload(); await booted(p);
    const newInfo = await ev(p, async ({ M, SID, EID }) => {
      const D = (await import(M + 'data.js')).getData();
      const e = D.byId.get(EID);
      return { has: D.senseById.has(SID), senses: e ? e.senses.map(s => s.senseId) : [], s2e: D.senseToEntry.has(SID), total: D.counts.senses, version: (await import(M + 'site.js')).SITE.version, caches: await caches.keys(),
        ctrl: navigator.serviceWorker.controller && navigator.serviceWorker.controller.scriptURL };
    }, { M, SID, EID });
    ok('[升級] 升級後無錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    ok('[字庫] 停用字義不在新版字庫', targets.every(() => !newInfo.has) && !newInfo.s2e);
    ok('[字庫] 同詞條其他有效字義正常', OTHERS.every(s => newInfo.senses.includes(s)) && newInfo.senses.length === OTHERS.length, newInfo.senses.join('/'));
    ok('[字庫] 字義總數＝舊版減停用字義數', newInfo.total === oldInfo.total - targets.length, `${oldInfo.total} → ${newInfo.total}`);
    ok('[PWA] 新版 Service Worker 接手、舊版快取已清除', newInfo.caches.length > 0 && !newInfo.caches.some(c => oldInfo.caches.includes(c)) && newInfo.caches.some(c => c.includes(newInfo.version)), `${oldInfo.version} ${oldInfo.caches.join(',')} → ${newInfo.version} ${newInfo.caches.join(',')}`);

    /* ---------------- 3. 舊紀錄逐筆保留 ---------------- */
    const after = await rawDump(p);
    const lost = [], changed = [];
    const submitted = new Set((after.idb.meta || []).filter(([k, v]) => k.startsWith('quizAttempt:') && v.value && v.value.status === 'submitted').map(([k]) => k.slice('quizAttempt:'.length)));
    let draftNote = '';
    for (const [name, recs] of Object.entries(before.idb)) {
      const am = new Map(after.idb[name] || []);
      for (const [k, r] of recs) {
        const a = am.get(k);
        if (name === 'meta' && k === 'quizDraft' && !a) { const id = r.value && r.value.attemptId; if (id && submitted.has(id)) { draftNote = `已交卷草稿 ${id} 已清除`; continue; } }
        if (!a) { lost.push(`${name}:${k}`); continue; }
        if (name === 'meta' && volatileMeta(k)) continue;
        if (stable(a) !== stable(r)) changed.push(`${name}:${k}`);
      }
    }
    const lsLost = Object.keys(before.ls).filter(k => !(k in after.ls));
    const sidHits = n => JSON.stringify(n).split(SID).length - 1;
    ok('[紀錄] IndexedDB 舊紀錄沒有任何遺失', !lost.length, lost.slice(0, 5).join(', ') || Object.entries(before.idb).map(([n, r]) => `${n} ${r.length}`).join('、') + (draftNote ? '；' + draftNote : ''));
    ok('[紀錄] 舊紀錄內容未被改寫', !changed.length, changed.slice(0, 5).join(', '));
    ok('[紀錄] localStorage 舊紀錄沒有遺失', !lsLost.length, lsLost.slice(0, 5).join(', '));
    ok('[紀錄] 含停用字義的紀錄筆數不減少', sidHits(after.idb) >= sidHits(before.idb), `${sidHits(before.idb)} → ${sidHits(after.idb)}`);
    // 升級後立即匯出備份 (之後的頁面操作會結束舊複習回合)
    const bk = await ev(p, async M => { const B = await import(M + 'backup.js'); return JSON.stringify(await B.buildBackup()); }, M);
    writeFileSync(join(TMP, 'backup-old.json'), beforeBackup); writeFileSync(join(TMP, 'backup-new.json'), bk);
    // 今天的分析快照會依目前字庫重算 (既有設計)，其餘紀錄中出現停用字義的次數必須相同
    const noToday = j => { const o = JSON.parse(j); if (o.analytics) { const t = today(); o.analytics.days = (o.analytics.days || []).filter(x => x.day !== t); const keep = new Set(o.analytics.days.map(x => x.order)); o.analytics.orders = Object.fromEntries(Object.entries(o.analytics.orders || {}).filter(([h]) => keep.has(h))); } return JSON.stringify(o); };
    const nB = noToday(beforeBackup).split(SID).length - 1, nA = noToday(bk).split(SID).length - 1;
    ok('[備份] 新版備份仍含停用字義的全部歷史紀錄', nA === nB && nB > 0, `${nB} → ${nA} 處 (不含今天的分析快照)`);
    const an = JSON.parse(bk).analytics || {};
    const yd = (an.days || []).find(x => yday && x.day === yday.day);
    ok('[備份] 過去的學習分析快照及舊字庫順序保留', !!yd && yd.order === yday.order && Array.isArray((an.orders || {})[yday.order]) && an.orders[yday.order].includes(SID), yd ? `${yd.day} ${yd.order}` : '缺少');
    const kept = await ev(p, async ({ M, SID, list }) => {
      const store = await import(M + 'store.js'); const srs = await import(M + 'srs/engine.js'); const Q = await import(M + 'quiz/qstore.js'); const mine = await import(M + 'mine/mstore.js');
      const l = mine.getList(list);
      return { rec: store.getSenseRec(SID), state: srs.getState(SID), logs: srs.historyFor(SID).length, results: Q.resultsFor(SID).length, qnote: Q.getNote(SID), list: l ? l.items.map(i => i.id) : null, note: mine.getNote('s:' + SID), tags: mine.tagsOf('s:' + SID) };
    }, { M, SID, list: seeded.list });
    ok('[紀錄] 熟悉度、收藏可讀取', kept.rec.level === seeded.rec.level && kept.rec.level > 0 && kept.rec.fav === true && stable(kept.rec) === stable(seeded.rec), `熟悉度 ${kept.rec.level}`);
    ok('[紀錄] 複習排程及評價紀錄保留', !!kept.state && kept.logs === 2, `排程 ${kept.state ? kept.state.status : '無'}；評價 ${kept.logs}`);
    ok('[紀錄] 測驗作答、錯題筆記保留', kept.results === seeded.results && kept.qnote && kept.qnote.note === 'e2e 停用字義錯題筆記');
    ok('[紀錄] 自訂單字本項目、個人筆記、標籤保留', kept.list && kept.list.includes(SID) && kept.note && (!seeded.tag || (kept.tags || []).length > 0), JSON.stringify(kept.list));

    /* ---------------- 4. 各頁面 ---------------- */
    const ROUTES = ['', 'library', 'flashcards', 'review', 'review?resume=1', 'quiz', 'quiz?tab=weak', 'quiz?tab=history', `quiz?result=${seeded.attemptId}`, `quiz?result=${seeded.attemptId}&view=paper`,
      'my?tab=lists', `my?tab=list&id=${seeded.list}`, `my?tab=list&id=${seeded.list2}`, 'my?tab=notes', 'my?tab=tags', 'my?tab=errors', 'planner', 'analytics', 'analytics?tab=levels', 'analytics?tab=trends', 'analytics?tab=diag', 'analytics?tab=report', 'tools', 'settings'];
    const leaked = [];
    for (const r of ROUTES) {
      p.errs.length = 0;
      await p.goto(BASE + '#/' + r); await p.waitForTimeout(700);
      const t = await p.locator('main').innerText().catch(() => '');
      const bad = /\bundefined\b|\bNaN\b|\[object Object\]/.exec(t);
      ok(`[頁面] #/${r} 無錯誤、無空白`, !p.errs.length && t.trim().length > 20 && !bad, p.errs.slice(0, 2).join(' | ') || (bad ? `出現「${bad[0]}」` : ''));
      // 停用字義的中文字義不應出現在學習流程頁面 (歷史測驗卷原題文字除外)
      if (OLD_MEANING && t.includes(OLD_MEANING) && !/^quiz\?result=/.test(r) && !/^my\?tab=(notes|errors)/.test(r)) leaked.push(r);
    }
    ok('[頁面] 停用字義的中文字義不再顯示於學習頁面', !leaked.length, leaked.join(', '));
    // 字庫搜尋該詞條：顯示有效字義
    await p.goto(BASE + '#/library'); await p.waitForTimeout(700);
    const head = await ev(p, async ({ M, EID }) => { const D = (await import(M + 'data.js')).getData(); return D.byId.get(EID).headword; }, { M, EID });
    await p.locator('input[type=search]').first().fill(head); await p.waitForTimeout(900);
    const lib = await p.locator('main').innerText();
    const otherMeanings = await ev(p, async ({ M, OTHERS }) => { const D = (await import(M + 'data.js')).getData(); return OTHERS.map(s => D.senseById.get(s).meaningZh || D.senseById.get(s).zh || ''); }, { M, OTHERS });
    ok('[頁面] 字庫詞條只顯示有效字義', otherMeanings.every(m => !m || lib.includes(m.split('；')[0])) && (!OLD_MEANING || !lib.includes(OLD_MEANING)), `${head}`);

    /* ---------------- 5. 新的學習及測驗流程不含停用字義 ---------------- */
    const flows = await ev(p, async ({ M, SID, EID, list }) => {
      const D = (await import(M + 'data.js')).getData(); const store = await import(M + 'store.js'); const srs = await import(M + 'srs/engine.js');
      const Mo = await import(M + 'srs/model.js'); const SM = await import(M + 'srs/settings.js').catch(() => null);
      const deck = await import(M + 'flashcards/deck.js'); const mine = await import(M + 'mine/mstore.js'); const B = await import(M + 'quiz/builder.js'); const Q = await import(M + 'quiz/qstore.js');
      const ids = mine.senseIdsOf(list);
      const base = new Map(); ids.forEach(sid => { const e = D.senseToEntry.get(sid); if (!e) return; if (!base.has(e)) base.set(e, new Set()); base.get(e).add(sid); });
      const fcCtx = { level: s => store.getSenseLevel(s), entryFav: e => store.isEntryFav(e), senseFav: s => store.isSenseFav(s) };
      const cfg = deck.sanitizeConfig({ unit: 'sense', mode: 'en-zh', size: 0, order: 'original' });
      const sc1 = deck.selectScope(D, cfg, { ...fcCtx, base });
      const sc2 = deck.selectScope(D, deck.sanitizeConfig({ ...cfg, fav: true }), { ...fcCtx, base: null });
      const cards = [...deck.buildDeck(D, cfg, sc1, { seed: 1 }).cards, ...deck.buildDeck(D, cfg, sc2, { seed: 1 }).cards];
      const cardSids = cards.flatMap(c => (c.s || []).map(s => s.senseId || s));
      const settings = SM && SM.getSrsSettings ? SM.getSrsSettings() : {};
      const c = srs.ctx(Date.now(), () => true);
      const plan = Mo.buildToday(c, { ...settings, reviewsPerDay: 9999, newPerDay: 50 }, { newDone: 0, reviewDone: 0 });
      const order = (plan.order || []);
      const wrong = new Set(Q.allResults().filter(r => !r.correct).map(r => r.senseId));
      const qcfg = B.sanitizeConfig({ ...B.defaultConfig(), source: 'all', personal: ['wrong', 'fav', 'due'] });
      const qs = B.scopeSenses(D, qcfg, { level: s => store.getSenseLevel(s), senseFav: s => store.isSenseFav(s), entryFav: e => store.isEntryFav(e), wrong, due: new Set(srs.allStates().map(x => x.senseId)), leech: new Set() });
      return { listIds: ids, cards: cardSids.length, cardHas: cardSids.includes(SID), cardOk: cardSids.length > 0,
        planHas: order.includes(SID), planN: order.length, quizHas: qs.some(x => x.s.senseId === SID), quizN: qs.length, wrongHasSid: wrong.has(SID) };
    }, { M, SID, EID, list: seeded.list });
    ok('[流程] 單字本字義清單不含停用字義 (紀錄仍保留)', !flows.listIds.includes(SID) && flows.listIds.length > 0, flows.listIds.join('/'));
    ok('[流程] 單字卡牌組 (單字本、收藏) 不含停用字義', flows.cardOk && !flows.cardHas, `${flows.cards} 張`);
    ok('[流程] 今日複習排程不含停用字義 (即使已到期)', !flows.planHas && flows.planN > 0, `${flows.planN} 張`);
    ok('[流程] 測驗範圍 (錯題、收藏、到期) 不含停用字義', flows.wrongHasSid && !flows.quizHas && flows.quizN > 0, `${flows.quizN} 字義`);
    // 未完成的舊回合：可繼續；停用字義的卡片顯示「已不在目前的字庫中」並可跳過，接著顯示有效字義
    p.errs.length = 0;
    await p.goto(BASE + '#/'); await p.waitForTimeout(300);
    await p.goto(BASE + '#/review?resume=1'); await p.waitForTimeout(1200);
    const resumeBtn = p.locator('[data-rv="resume"]');
    if (await resumeBtn.count()) { await resumeBtn.first().click(); await p.waitForTimeout(1200); }
    const rv0 = await ev(p, async ({ M }) => { const SS = await import(M + 'srs/session.js'); const s = SS.peek(); return s ? { pos: s.pos, cur: s.cards[s.pos] && s.cards[s.pos].sid } : null; }, { M });
    const missingMsg = await p.locator('.fc-missing').count();
    const skipBtn = p.locator('[data-rv="skip"]');
    if (await skipBtn.count()) { await skipBtn.first().click(); await p.waitForTimeout(900); }
    const rv = await ev(p, async ({ M, SID }) => { const SS = await import(M + 'srs/session.js'); const s = SS.peek(); const c = s && s.cards[s.pos]; return { pos: s ? s.pos : null, cur: c ? c.sid : null, total: s ? s.cards.length : 0, skipped: s ? (s.results[s.cards[0].u] || {}).r : null }; }, { M, SID });
    const rvText = await p.locator('main').innerText();
    const cardSid = await p.locator('#fc-card').getAttribute('data-sid').catch(() => null);
    ok('[流程] 未完成的舊複習回合可繼續：停用字義卡片提示已不在字庫並可跳過', !p.errs.length && rv0 && rv0.cur === SID && missingMsg === 1 && rv.skipped === 'skip' && rv.pos === 1 && (!OLD_MEANING || !rvText.includes(OLD_MEANING)), JSON.stringify({ rv0, missingMsg, rv }) + ' ' + p.errs.slice(0, 1).join(''));
    ok('[流程] 跳過後接著顯示有效字義卡片', OTHERS.includes(cardSid), cardSid);
    // 結束舊回合後開始今日複習
    p.errs.length = 0;
    await p.goto(BASE + '#/'); await p.waitForTimeout(500);
    await ev(p, async M => (await import(M + 'srs/session.js')).clear(), M);
    await p.goto(BASE + '#/review?start=1'); await p.waitForTimeout(2000);
    const todaySess = await ev(p, async ({ M, SID }) => { const SS = await import(M + 'srs/session.js'); const s = SS.peek(); return s ? { kind: s.kind, n: s.cards.length, has: s.cards.some(c => c.sid === SID) } : null; }, { M, SID });
    ok('[流程] 開始今日複習：回合不含停用字義', !p.errs.length && todaySess && todaySess.kind === 'today' && todaySess.n > 0 && !todaySess.has, JSON.stringify(todaySess) + ' ' + p.errs.slice(0, 1).join(''));
    await p.goto(BASE + '#/'); await p.waitForTimeout(300);

    /* ---------------- 6. 學習統計 ---------------- */
    const stats = await ev(p, async ({ M, SID }) => {
      const D = (await import(M + 'data.js')).getData(); const P = await import(M + 'progress.js'); const store = await import(M + 'store.js');
      const s = P.computeStats(D);
      const act = new Set(D.entries.flatMap(e => e.senses.map(x => x.senseId)));
      const recs = store.allSenseRecs().filter(r => act.has(r.id));
      return { senses: s.senses, learned: s.learnedSenses, fav: s.favSenses, mastered: s.masteredSenses, expLearned: recs.filter(r => r.level > 0).length, expFav: recs.filter(r => r.fav).length, expMastered: recs.filter(r => r.level === 4).length, retiredRec: store.getSenseRec(SID).level };
    }, { M, SID });
    ok('[統計] 已學、收藏、精熟只計有效字義 (依既有規則)', stats.learned === stats.expLearned && stats.fav === stats.expFav && stats.mastered === stats.expMastered, JSON.stringify(stats));
    ok('[統計] 與舊版相比只少停用字義', stats.learned === oldStats.learned - 1 && stats.fav === oldStats.fav - 1 && stats.senses === oldStats.senses - targets.length, `已學 ${oldStats.learned}→${stats.learned}、收藏 ${oldStats.fav}→${stats.fav}、字義 ${oldStats.senses}→${stats.senses}`);

    /* ---------------- 7. 備份與新裝置匯入 ---------------- */
    const ctx2 = await browser.newContext();
    const p2 = await newPage(ctx2);
    await p2.goto(BASE); await booted(p2);
    const imp = await ev(p2, async ({ M, bk, SID, list }) => {
      const B = await import(M + 'backup.js'); const store = await import(M + 'store.js'); const srs = await import(M + 'srs/engine.js'); const Q = await import(M + 'quiz/qstore.js'); const mine = await import(M + 'mine/mstore.js');
      const r = await B.applyBackup(await B.parseBackup(JSON.parse(bk)), 'replace', { noSafety: true, allowNoSafety: true });
      await new Promise(x => setTimeout(x, 1500));
      const l = mine.getList(list);
      return { errors: r.errors || [], rec: store.getSenseRec(SID), logs: srs.historyFor(SID).length, results: Q.resultsFor(SID).length, list: l ? l.items.some(i => i.id === SID) : false, note: !!mine.getNote('s:' + SID) };
    }, { M, bk, SID, list: seeded.list });
    ok('[備份] 匯入新裝置：停用字義紀錄完整', !imp.errors.length && imp.rec.level === seeded.rec.level && imp.rec.fav && imp.logs === 2 && imp.results === seeded.results && imp.list && imp.note, JSON.stringify(imp).slice(0, 200));
    p2.errs.length = 0;
    for (const r of ['flashcards', 'review', 'my?tab=errors', `my?tab=list&id=${seeded.list}`, 'analytics']) { await p2.goto(BASE + '#/' + r); await p2.waitForTimeout(600); }
    ok('[備份] 匯入後各頁面無錯誤', !p2.errs.length, p2.errs.slice(0, 2).join(' | '));
    await ctx2.close();

    /* ---------------- 8. 離線重新開啟 ---------------- */
    await ctx.setOffline(true);
    p.errs.length = 0;
    await p.goto(BASE + '#/my?tab=errors'); await booted(p); await p.waitForTimeout(800);
    const off = await ev(p, async ({ M, SID }) => { const store = await import(M + 'store.js'); const D = (await import(M + 'data.js')).getData(); return { level: store.getSenseRec(SID).level, has: D.senseById.has(SID), v: (await import(M + 'site.js')).SITE.version }; }, { M, SID });
    ok('[離線] 離線重新開啟為新版、紀錄仍在', !p.errs.length && off.level === seeded.rec.level && !off.has && off.v === newInfo.version, JSON.stringify(off) + ' ' + p.errs.slice(0, 1).join(''));
    await ctx.setOffline(false);
    await ctx.close();
  } finally {
    await browser.close();
    if (server) server.kill();
  }
  const fails = results.filter(r => !r.pass);
  console.log(`\n${results.length - fails.length}/${results.length} 通過`);
  if (args.out) writeFileSync(args.out, JSON.stringify({ targets: targets.map(t => t.senseId), results }, null, 1));
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); if (server) server.kill(); process.exit(1); });
