#!/usr/bin/env node
/* ==========================================================================
   Phase 3 端對端測試 (Playwright Chromium；網站副本都在 /tmp/v6k-p3，repo 不會被修改)
   用法：node tests/e2e/phase3.mjs [--port 8775]
     1. v0.2.0 (main 51949b7) → 目前版本升級：學習紀錄、ID、備份格式、manifest ID、快取前綴保留
     2. 分級離線下載：進度、取消、移除、級別標記與檔案一致
     3. 離線重新開啟：六級例句及已下載級別可用，未下載級別的詳細教材回報失敗
     4. 版本更新原子性：新版有檔案驗證失敗 → 放棄安裝、舊版及已下載級別完整保留；正確新版 → 已下載級別完整更新
     5. 多分頁：一個分頁套用更新，另一個分頁仍正常
     6. 題庫依級別／題型載入：同時重複請求只下載一次；載入失敗後可重試
     7. 資料版本不一致 (檔案雜湊與 manifest 不符) 會被偵測並提示
     8. 作答結果讀取快取：與逐筆讀取完全一致；寫入後立即失效並重建；快取筆數不符時改為逐筆讀取
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn, execSync } from 'node:child_process';
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8775);
const TMP = '/tmp/v6k-p3';
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const OLD_REF = args.old || '51949b7';
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
const sha = b => createHash('sha256').update(b).digest('hex');

const SITE = args.site ? resolve(args.site) : null; // 部署產物測試：「目前版本」改用 tools/build_site.mjs 的輸出
function copySite(dst) {
  mkdirSync(dst, { recursive: true });
  if (SITE) { cpSync(SITE, dst, { recursive: true }); return; }
  execSync(`tar -C "${ROOT}" --exclude=.git --exclude=content --exclude=tests --exclude=node_modules -cf - . | tar -C "${dst}" -xf -`);
}
/* 在網站副本重建 sw.js 清單；部署產物沒有 tools/，暫時放入 build_offline.mjs 後移除 */
function rebuildOffline(site) {
  const tool = join(site, 'tools', 'build_offline.mjs');
  const temp = !existsSync(tool);
  if (temp) { mkdirSync(join(site, 'tools'), { recursive: true }); cpSync(join(ROOT, 'tools', 'build_offline.mjs'), tool); }
  execSync(`node "${tool}"`, { stdio: 'ignore' });
  if (temp) rmSync(join(site, 'tools'), { recursive: true, force: true });
}
/* 改動一個級別檔案 (內容相同、排版不同 → 雜湊不同) 並同步 manifest，產生「新版」網站 */
function bumpLevelFile(site, rel) {
  const p = join(site, 'data', rel);
  const obj = JSON.parse(readFileSync(p, 'utf8'));
  const buf = Buffer.from(JSON.stringify(obj, null, 1));
  writeFileSync(p, buf);
  const mp = join(site, 'data', 'manifest.json');
  const mf = JSON.parse(readFileSync(mp, 'utf8'));
  const f = mf.files.find(x => x.path === rel);
  f.sha256 = sha(buf); f.bytes = buf.length;
  writeFileSync(mp, JSON.stringify(mf));
  writeFileSync(join(site, 'css', 'app.css'), readFileSync(join(site, 'css', 'app.css'), 'utf8') + '\n/* e2e phase3 next */\n');
  rebuildOffline(site);
}
function prepare() {
  rmSync(TMP, { recursive: true, force: true }); mkdirSync(TMP, { recursive: true });
  mkdirSync(join(TMP, 'old'));
  execSync(`git -C "${ROOT}" archive ${OLD_REF} | tar -C "${join(TMP, 'old')}" -xf -`);
  copySite(join(TMP, 'cur'));
  cpSync(join(TMP, 'cur'), join(TMP, 'next'), { recursive: true });
  bumpLevelFile(join(TMP, 'next'), 'levels/L2/text.json');
  cpSync(join(TMP, 'next'), join(TMP, 'broken'), { recursive: true });
  // broken：sw.js 清單與 manifest 是新版，但伺服器上的一個 L2 檔案被改壞 (雜湊不符) → 安裝必須失敗
  const bp = join(TMP, 'broken', 'data', 'levels', 'L2', 'text.json');
  writeFileSync(bp, readFileSync(bp, 'utf8').replace(/\n/, '\n '));
}
let server = null;
async function serve(site) {
  if (server) { server.kill(); await new Promise(r => setTimeout(r, 300)); }
  server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT), '--root', join(TMP, site)], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 500));
}
const booted = p => p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 60000 });
const controlled = p => p.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 60000 });
const ev = (p, fn, a) => p.evaluate(fn, a);
async function swInfo(p) {
  return ev(p, async () => {
    const r = await navigator.serviceWorker.getRegistration('./');
    const st = w => w ? w.scriptURL + '|' + w.state : null;
    const caches_ = (await caches.keys());
    return { active: st(r && r.active), waiting: st(r && r.waiting), installing: st(r && r.installing), caches: caches_ };
  });
}
async function waitWaiting(p, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); if (!r) return 'none'; try { await r.update(); } catch (e) { /* noop */ } return r.waiting ? 'waiting' : r.installing ? 'installing' : 'idle'; });
    if (s === 'waiting') return true;
    await p.waitForTimeout(700);
  }
  return false;
}
async function levelConsistent(p, lv) {
  return ev(p, async ({ lv, M }) => {
    const P = await import(M + 'pwa.js');
    const s = await P.offlineStatus();
    const items = s.extra.items.filter(x => x.lv === lv);
    return { marked: !!(s.levels && s.levels[lv]), all: items.length > 0 && items.every(x => x.cached), some: items.some(x => x.cached), n: items.length, version: s.version, build: s.build };
  }, { lv, M });
}

(async () => {
  prepare();
  const browser = await chromium.launch();
  try {
    /* ---------- 1. v0.2.0 → 目前版本 ---------- */
    await serve('old');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE); await booted(p); await controlled(p);
    const seeded = await ev(p, async M => {
      const { getData } = await import(M + 'data.js'); const B = await import(M + 'backup.js'); const store = await import(M + 'store.js');
      const D = getData(); const ss = D.entries.flatMap(e => e.senses.map(s => ({ e, s }))).slice(0, 40); const now = Date.now();
      const obj = { format: store.EXPORT_FORMAT, formatVersion: 6, entries: [{ id: ss[0].e.entryId, fav: true, favAt: now, updatedAt: now }],
        senses: ss.map(({ e, s }, i) => ({ id: s.senseId, entryId: e.entryId, level: 1 + (i % 4), fav: i % 5 === 0, favAt: null, firstStudiedAt: now - 86400000, lastStudiedAt: now, updatedAt: now })),
        reviewLogs: ss.slice(0, 20).map(({ e, s }, i) => ({ logId: 'E2E-L' + i, at: now - i * 1000, source: 'flashcards', senseId: s.senseId, entryId: e.entryId, rating: 'good', levelBefore: 1, levelAfter: 2, mode: 'e2e' })),
        quiz: { version: 1, attempts: [], results: ss.slice(0, 30).map(({ e, s }, i) => ({ resultId: 'E2E-R' + i, at: now - i, attemptId: 'E2E-A1', qIndex: i, type: 'meaning-choice', senseId: s.senseId, entryId: e.entryId, outcome: i % 3 ? 'correct' : 'wrong', mode: 'practice' })), notes: {}, lists: [], banks: [], reviews: {}, reports: [] } };
      const r = await B.applyBackup(await B.parseBackup(obj), 'replace', { noSafety: true, allowNoSafety: true });
      const Q = await import(M + 'quiz/qstore.js'); const R = await import(M + 'reviewlog.js');
      return { errors: r.errors, senses: store.allSenseRecs().map(x => [x.id, x.level, x.fav]).sort(), results: Q.allResults().length, logs: (await R.all()).length };
    }, M);
    const oldInfo = await ev(p, async () => ({ manifest: await (await fetch('manifest.webmanifest')).json().catch(() => null), site: (await import('/highschoolvocab6000/js/site.js')).SITE.version, caches: await caches.keys() }));
    ok('[升級] v0.2.0 建立學習紀錄', !seeded.errors.length && seeded.senses.length === 40 && seeded.results === 30 && seeded.logs === 20, `${seeded.senses.length}/${seeded.results}/${seeded.logs}`);
    await serve('cur');
    ok('[升級] 偵測到新版 Service Worker (等待套用)', await waitWaiting(p));
    await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); r.waiting.postMessage({ type: 'SKIP_WAITING' }); });
    await p.waitForTimeout(1500);
    await p.reload(); await booted(p);
    const after = await ev(p, async M => {
      const store = await import(M + 'store.js'); const Q = await import(M + 'quiz/qstore.js'); const R = await import(M + 'reviewlog.js'); const B = await import(M + 'backup.js');
      const bk = await B.buildBackup();
      return { senses: store.allSenseRecs().map(x => [x.id, x.level, x.fav]).sort(), results: Q.allResults().length, logs: (await R.all()).length, fmt: [bk.format, bk.formatVersion], db: store.DB_NAME,
        manifest: await (await fetch('manifest.webmanifest')).json().catch(() => null), caches: await caches.keys() };
    }, M);
    ok('[升級] 熟悉度、收藏與字義 ID 完全保留', JSON.stringify(after.senses) === JSON.stringify(seeded.senses));
    ok('[升級] 作答紀錄與測驗結果保留', after.results === 30 && after.logs === 20, `${after.results}/${after.logs}`);
    ok('[升級] 備份格式維持 vocab6000-lab/progress v6', after.fmt[0] === 'vocab6000-lab/progress' && after.fmt[1] === 6, after.fmt.join(' '));
    ok('[升級] manifest id／start_url／scope 不變', oldInfo.manifest && after.manifest && ['id', 'start_url', 'scope', 'name'].every(k => oldInfo.manifest[k] === after.manifest[k]), after.manifest && after.manifest.id);
    ok('[升級] 只有本站前綴快取，舊版快取已清除', after.caches.length >= 1 && after.caches.every(k => k.startsWith('vocab6000-lab-')) && !after.caches.some(k => oldInfo.caches.includes(k)), after.caches.join(','));
    ok('[升級] 無頁面錯誤', !errs.length, errs.slice(0, 2).join(' | '));

    /* ---------- 2. 分級離線下載 ---------- */
    const prog = await ev(p, async M => { const P = await import(M + 'pwa.js'); const seen = []; const r = await P.downloadLevel(2, x => seen.push(x.done)); return { r, seen }; }, M);
    ok('[離線] 下載 Level 2：有進度回報且完成', prog.r.ok && prog.r.done === prog.r.total && prog.seen.length >= 1 && prog.seen.every((x, i, a) => !i || x >= a[i - 1]), `${prog.r.done}/${prog.r.total}，${prog.r.bytes} bytes`);
    let lc = await levelConsistent(p, 2);
    ok('[離線] Level 2 標記與檔案一致', lc.marked && lc.all, JSON.stringify(lc));
    const canc = await ev(p, async M => { const P = await import(M + 'pwa.js'); const d = P.downloadLevel(3, () => {}); await P.cancelLevel(3); return d; }, M);
    lc = await levelConsistent(p, 3);
    ok('[離線] 取消下載：沒有完成的級別不會被標記為已下載', canc.cancelled ? !lc.marked : (lc.marked && lc.all), `cancelled=${canc.cancelled} ${JSON.stringify(lc)}`);
    await ev(p, async M => (await import(M + 'pwa.js')).removeLevel(3), M);
    lc = await levelConsistent(p, 3);
    ok('[離線] 移除 Level 3：標記與檔案都移除', !lc.marked && !lc.some, JSON.stringify(lc));
    /* Phase 5.2 (P11) 測試調整：設定頁改為分組收合，預設只展開目前區段；以 section 深層連結開啟「離線學習」區段後再檢查 */
    await p.goto(BASE + '#/settings?section=offline'); await p.waitForTimeout(800);
    const setTxt = await p.locator('main').innerText();
    ok('[離線] 設定頁顯示分級下載狀態與大小', /Level 2/.test(setTxt) && /已下載|下載/.test(setTxt) && /MB|KB/.test(setTxt));

    /* ---------- 3. 離線重新開啟 ---------- */
    await ctx.setOffline(true);
    await p.goto(BASE + '#/'); await booted(p);
    /* 2026-12-24 測試調整：例句 (text.json) 改為核心自動下載，六級離線都有；「未下載」改以詳細教材檢查 */
    const off = await ev(p, async M => {
      const D = await import(M + 'data.js'); const text = await D.ensureLevelText();
      const first = lv => D.getData().entries.find(e => e.ceecLevel === lv && e.hasDetail).entryId;
      const det = lv => D.loadDetail([first(lv)]).then(l => l.length === 1 && !!l[0].detail, e => 'failed:' + e.message);
      return { text, d2: await det(2), d5: await det(5) };
    }, M);
    ok('[離線] 離線重新開啟可啟動，六級例句都可用', off.text.ok, JSON.stringify(off.text));
    ok('[離線] 已下載 Level 2 詳細教材可用', off.d2 === true, String(off.d2));
    ok('[離線] 未下載的 Level 5 詳細教材回報失敗 (不會假裝可用)', String(off.d5).startsWith('failed'), String(off.d5));
    await ctx.setOffline(false);

    /* ---------- 4. 版本更新原子性 ---------- */
    const before = await swInfo(p);
    await serve('broken');
    await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); try { await r.update(); } catch (e) { /* noop */ } });
    await p.waitForTimeout(4000);
    const mid = await swInfo(p);
    lc = await levelConsistent(p, 2);
    ok('[更新] 新版檔案驗證失敗：放棄安裝，舊版繼續運作', !mid.waiting && mid.active === before.active, JSON.stringify(mid));
    ok('[更新] 失敗後舊版已下載 Level 2 仍完整', lc.marked && lc.all);
    ok('[更新] 失敗後沒有留下不完整的新快取', JSON.stringify(mid.caches) === JSON.stringify(before.caches), mid.caches.join(','));
    await serve('next');
    const p2 = await ctx.newPage();
    await p2.goto(BASE + '#/library'); await booted(p2);
    ok('[多分頁] 第二個分頁開啟 (舊版)', true);
    ok('[更新] 正確新版：安裝完成等待套用', await waitWaiting(p));
    const waitingLv = await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); return new Promise(res => { const ch = new MessageChannel(); ch.port1.onmessage = e => res(e.data); r.waiting.postMessage({ type: 'STATUS' }, [ch.port2]); setTimeout(() => res(null), 5000); }); });
    ok('[更新] 新版已完整更新已下載的 Level 2 (含變更的檔案)', waitingLv && waitingLv.levels && waitingLv.levels[2] && waitingLv.extra.items.filter(x => x.lv === 2).every(x => x.cached), waitingLv ? JSON.stringify(waitingLv.levels) : 'no status');
    await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); r.waiting.postMessage({ type: 'SKIP_WAITING' }); });
    await p.waitForTimeout(1500);
    await p.reload(); await booted(p);
    const nt = await ev(p, async M => { const D = await import(M + 'data.js'); return D.ensureLevelText([2]); }, M);
    ok('[更新] 套用後 Level 2 新版教材通過雜湊驗證', nt.ok, JSON.stringify(nt));
    const p2ok = await ev(p2, () => window.__v6kBooted === true && !!document.querySelector('main'));
    await p2.reload(); await booted(p2);
    ok('[多分頁] 另一分頁在更新後仍可使用並可重新載入', p2ok);
    await p2.close();
    await ctx.close();

    /* ---------- 6／7／8：不使用 Service Worker，直接觀察網路請求 ---------- */
    await serve('cur');
    const c2 = await browser.newContext({ serviceWorkers: 'block' });
    const q = await c2.newPage();
    q.on('pageerror', e => console.log('  [pageerror]', e.message));
    q.on('console', m => { if (m.type() === 'error') console.log('  [console]', m.text().slice(0, 300)); });
    const reqs = new Map();
    q.on('request', r => { const u = new URL(r.url()).pathname; reqs.set(u, (reqs.get(u) || 0) + 1); });
    await q.goto(BASE); await booted(q);
    await ev(q, async M => { const B = await import(M + 'quiz/bank.js'); await Promise.all([B.loadTypes(['cloze-choice'], [1]), B.loadTypes(['cloze-choice'], [1]), B.loadTypes(['cloze-choice', 'polysemy'], [1])]); }, M);
    ok('[題庫] 同時重複請求同一檔案只下載一次', reqs.get('/highschoolvocab6000/data/quiz/L1/cloze-choice.json') === 1, reqs.get('/highschoolvocab6000/data/quiz/L1/cloze-choice.json'));
    ok('[題庫] 只載入所選級別 (沒有請求 Level 2～6 的題庫)', ![...reqs.keys()].some(u => /\/quiz\/L[2-6]\/(cloze-choice|polysemy)/.test(u)));
    await q.route('**/data/quiz/L3/cloze-choice.json', r => r.abort());
    const fail = await ev(q, async M => { const B = await import(M + 'quiz/bank.js'); try { await B.loadTypes(['cloze-choice'], [3]); return 'loaded'; } catch (e) { return 'failed:' + e.message; } }, M);
    await q.unroute('**/data/quiz/L3/cloze-choice.json');
    const retry = await ev(q, async M => { const B = await import(M + 'quiz/bank.js'); await B.loadTypes(['cloze-choice'], [3]); return B.typeLoaded('cloze-choice', 3); }, M);
    ok('[題庫] 載入失敗會回報錯誤，之後可重試成功', fail.startsWith('failed') && retry, `${fail} → ${retry}`);
    await q.route('**/data/levels/L4/text.json', async r => { const res = await r.fetch(); const b = await res.text(); await r.fulfill({ response: res, body: b.replace('{', '{ ') }); });
    const mm = await ev(q, async M => { let fired = false; window.addEventListener('v6k-data-mismatch', () => { fired = true; }); const D = await import(M + 'data.js'); const r = await D.ensureLevelText([4]); return { r, fired }; }, M);
    ok('[版本] 檔案與 manifest 雜湊不符會被偵測並提示', !mm.r.ok && mm.fired, JSON.stringify(mm));

    const cache = await ev(q, async M => {
      const Q = await import(M + 'quiz/qstore.js'); const store = await import(M + 'store.js'); const { getData } = await import(M + 'data.js');
      const sids = getData().entries.flatMap(e => e.senses.map(s => s.senseId));
      const now = Date.now();
      const res = Array.from({ length: 2600 }, (_, i) => ({ resultId: 'E2E-C' + i, at: now - i * 1000, attemptId: 'E2E-CA' + Math.floor(i / 20), qIndex: i % 20, pair: i % 7 === 0 ? 1 : null, questionId: i % 2 ? 'Q-X' + i : null, type: 'meaning-choice', senseId: sids[i % sids.length], entryId: sids[i % sids.length].slice(0, 17), outcome: ['correct', 'wrong', 'unanswered'][i % 3], answer: i % 4 ? 'a' + i : null, correctAnswer: 'b', chosenSenseId: null, verdict: null, autoReason: null, mode: i % 2 ? 'exam' : 'practice', quizMode: 'custom', elapsedMs: i * 3, source: 'e2e' }));
      await Q.applyQuizImport(Q.parseQuiz({ version: 1, attempts: [], results: res, notes: {}, lists: [], banks: [], reviews: {}, reports: [] }), 'merge');
      return Q.allResults().length;
    }, M);
    const readRaw = () => ev(q, async M => {
      const Q = await import(M + 'quiz/qstore.js'); const store = await import(M + 'store.js'); const db = store.getDB();
      const raw = await new Promise(r => { const g = db.transaction('quizResults').objectStore('quizResults').getAll(); g.onsuccess = () => r(g.result); });
      const meta = await new Promise(r => { const g = db.transaction('meta').objectStore('meta').get('quizResultsCache'); g.onsuccess = () => r(g.result); });
      const canon = l => JSON.stringify(l.map(Q.cleanResult).sort((a, b) => (a.resultId < b.resultId ? -1 : 1)));
      return { mem: canon(Q.allResults()), raw: canon(raw), n: raw.length, cache: meta ? meta.value.count : null };
    }, M);
    await q.waitForTimeout(9000);
    let r1 = await readRaw();
    ok('[快取] 作答結果超過 2,000 筆時建立讀取快取', r1.cache === r1.n && r1.n === cache, `${r1.cache}/${r1.n}`);
    await q.reload(); await booted(q);
    r1 = await readRaw();
    ok('[快取] 由快取載入的結果與逐筆讀取完全一致', r1.mem === r1.raw && r1.n === cache);
    const sub = await ev(q, async M => { const Q = await import(M + 'quiz/qstore.js'); const sid = Q.allResults()[0].senseId; return Q.submitAttempt({ attemptId: 'E2E-SUB1', status: 'submitted', submittedAt: Date.now(), questions: [], answers: [], score: { pct: 100, correct: 1, total: 1 } }, [{ resultId: 'E2E-SUBR1', at: Date.now(), attemptId: 'E2E-SUB1', senseId: sid, outcome: 'correct', type: 'meaning-choice' }]); }, M);
    r1 = await readRaw();
    ok('[快取] 交卷寫入後快取立即失效', sub.ok && r1.cache === null && r1.n === cache + 1, `${r1.cache}/${r1.n}`);
    await q.reload(); await booted(q);
    r1 = await readRaw();
    ok('[快取] 失效後重新開啟改為逐筆讀取，結果一致', r1.mem === r1.raw && r1.n === cache + 1);
    await q.waitForTimeout(9000);
    // 竄改快取筆數 → 不得採用
    await ev(q, async M => { const store = await import(M + 'store.js'); const db = store.getDB(); await new Promise(r => { const t = db.transaction('meta', 'readwrite'); const s = t.objectStore('meta'); const g = s.get('quizResultsCache'); g.onsuccess = () => { const v = g.result; v.value.count += 5; s.put(v); }; t.oncomplete = r; }); }, M);
    await q.reload(); await booted(q);
    r1 = await readRaw();
    ok('[快取] 快取筆數與正式紀錄不符時不採用 (逐筆讀取)', r1.mem === r1.raw && r1.n === cache + 1);
    await c2.close();
  } finally {
    await browser.close();
    if (server) server.kill();
  }
  const fails = results.filter(r => !r.pass);
  console.log(`\n${results.length - fails.length}/${results.length} 通過`);
  if (args.out) writeFileSync(args.out, JSON.stringify(results, null, 1));
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); if (server) server.kill(); process.exit(1); });
