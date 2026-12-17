#!/usr/bin/env node
/* ==========================================================================
   Phase 5.1a (G0) 端對端測試 (Playwright Chromium)
   用法：node tests/e2e/phase5-1a.mjs [--port 8795] [--old-ref 9a5e142] [--out <結果 JSON>]

   網站副本 (只建在 /tmp/v6k-p51-<port>，repo 不會被修改)：
     cur  ：目前 repo 網站程式；資料以 v0.16.0 授權狀態 (Derived 只有原 4 題配對) 重建。
            Phase 5.1b 第一階段 (v0.16.1) 起 repo 已逐題授權 990 題；本檔測試 5.1a 機制，正式授權資料另由
            tests/e2e/phase5-1b-staged.mjs (v0.16.0 → v0.16.1 升級、回復、六種新題型作答) 測試
     auth ：暫存 content 副本模擬「Level 1 拼字 (R-spelling) 取得授權」後重建 data 與 sw.js
            (只為測試題型開放策略，不代表 Howard 授權；暫存副本關閉審查紀錄要求)
     old  ：git --old-ref (預設 v0.15.6／9a5e142) 的網站 (程式與資料都是舊版)
   測試：
     G0-3 新使用者預設題型可直接開始；既有學生設定不被覆寫
     G0-4 新授權題型只在自選題型出現；混合測驗、錯題重測、學習計畫的題型不變；學生明確指定題型時視同自選
     G0-2 執行期拼字題依題目 answerVariants 判定 (centre 接受、colour 不接受並說明)、lemma／group 詞形判定
     撤銷授權 (伺服器換回 cur) 後：舊測驗紀錄、作答結果、錯題本、學習分析仍正常顯示；撤銷的題目標示「已停止使用」，重做同份測驗及錯題重測不再出這些題目
     回復 v0.15.6 (rollback) 再升級：IndexedDB 與 localStorage 學習紀錄逐筆保留，頁面無錯誤
     5.1b 無法取得授權檢查結果 (題庫索引讀不到)：未完成測驗不繼續、原樣保留並說明；恢復連線後先檢查再繼續
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn, execSync, execFileSync } from 'node:child_process';
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8795);
const OLD_REF = args['old-ref'] || '9a5e142';
const TMP = '/tmp/v6k-p51-' + PORT;
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
const ev = (p, fn, a) => p.evaluate(fn, a);
const readJSON = p => JSON.parse(readFileSync(p, 'utf8'));

/* ------------------------------ 網站副本 ------------------------------ */
function copySite(dst) {
  mkdirSync(dst, { recursive: true });
  execSync(`tar -C "${ROOT}" --exclude=.git --exclude=content --exclude=tests --exclude=node_modules --exclude=docs -cf - . | tar -C "${dst}" -xf -`);
}
function l1Typed() {
  const out = {};
  for (const f of readdirSync(join(ROOT, 'content', 'derived', 'L1'))) for (const q of readJSON(join(ROOT, 'content', 'derived', 'L1', f)).questions) {
    if (q.questionType !== 'spelling' || !q.answerVariants) continue;
    for (const v of q.answerVariants) { const k = v.accepted ? 'accepted' : 'rejected'; if (!out[k]) out[k] = { qid: q.questionId, sid: q.senseId, answer: q.correctAnswer, variant: v.text }; }
  }
  return out;
}
const MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01'];
function rebuildSite(site) {
  rmSync(join(TMP, site, 'data'), { recursive: true, force: true });
  execFileSync('python3', [join(ROOT, 'tools', 'build_data.py'), '--content', join(TMP, 'content'), '--out', join(TMP, site, 'data'), '--quiet'], { stdio: 'inherit' });
  cpSync(join(ROOT, 'data', 'changelog.json'), join(TMP, site, 'data', 'changelog.json'));
  mkdirSync(join(TMP, site, 'tools'), { recursive: true }); cpSync(join(ROOT, 'tools', 'build_offline.mjs'), join(TMP, site, 'tools', 'build_offline.mjs'));
  execSync(`node "${join(TMP, site, 'tools', 'build_offline.mjs')}"`, { stdio: 'ignore' });
  rmSync(join(TMP, site, 'tools'), { recursive: true, force: true });
}
function prepare() {
  rmSync(TMP, { recursive: true, force: true }); mkdirSync(TMP, { recursive: true });
  copySite(join(TMP, 'cur'));
  execSync(`tar -C "${ROOT}" -cf - content | tar -C "${TMP}" -xf -`);
  // cur：v0.16.0 授權狀態 (quiz-rules.json authorized 與 derived-pinned.json 只留原 4 題配對，與 v0.16.0 逐筆相同)
  const rp = join(TMP, 'content', 'quiz-rules.json');
  const r0 = readJSON(rp); r0.authorized = r0.authorized.filter(a => (a.questions || []).every(x => MATCH4.includes(x.questionId))); writeFileSync(rp, JSON.stringify(r0, null, 2) + '\n');
  const pp = join(TMP, 'content', 'derived-pinned.json');
  const p0 = readJSON(pp); p0.questions = p0.questions.filter(q => MATCH4.includes(q.questionId)); writeFileSync(pp, JSON.stringify(p0, null, 2) + '\n');
  // Phase 5.1 D2：不再有授權的固定題 (規則保留版本 pinnedVersions) 換成目前規則的內容 (與重新執行 build_derived 相同)
  execFileSync('python3', ['-c', 'import sys; sys.path.insert(0, sys.argv[1]); import v6klib as L; L.revert_unauthorized_pinned(sys.argv[2])', join(ROOT, 'tools'), join(TMP, 'content')], { stdio: 'inherit' });
  rebuildSite('cur');
  // auth：L1 拼字授權 (暫存副本)
  const rd = readJSON(rp); rd.authorizationPolicy.requireReviewRecord = false; writeFileSync(rp, JSON.stringify(rd, null, 2) + '\n');
  execFileSync('python3', [join(ROOT, 'tools', 'authorize_rules.py'), '--content', join(TMP, 'content'), '--by', 'Howard Chang', '--levels', '1', '--rules', 'R-spelling', '--note', 'E2E 暫存副本'], { stdio: 'ignore' });
  cpSync(join(TMP, 'cur'), join(TMP, 'auth'), { recursive: true });
  rmSync(join(TMP, 'auth', 'data'), { recursive: true, force: true });
  execFileSync('python3', [join(ROOT, 'tools', 'build_data.py'), '--content', join(TMP, 'content'), '--out', join(TMP, 'auth', 'data'), '--quiet'], { stdio: 'inherit' });
  cpSync(join(ROOT, 'data', 'changelog.json'), join(TMP, 'auth', 'data', 'changelog.json'));
  mkdirSync(join(TMP, 'auth', 'tools'), { recursive: true }); cpSync(join(ROOT, 'tools', 'build_offline.mjs'), join(TMP, 'auth', 'tools', 'build_offline.mjs'));
  execSync(`node "${join(TMP, 'auth', 'tools', 'build_offline.mjs')}"`, { stdio: 'ignore' });
  rmSync(join(TMP, 'auth', 'tools'), { recursive: true, force: true });
  // old：v0.15.6
  mkdirSync(join(TMP, 'old'));
  execSync(`git -C "${ROOT}" archive ${OLD_REF} | tar -C "${join(TMP, 'old')}" -xf -`);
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
async function switchTo(p, site, label) {
  await serve(site);
  const w = await waitWaiting(p);
  ok(`[${label}] 偵測到新版 Service Worker`, w);
  if (w) await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); r.waiting.postMessage({ type: 'SKIP_WAITING' }); });
  await p.waitForTimeout(1500);
  await p.goto(BASE); await booted(p); await controlled(p);
  p.errs.length = 0;
}
async function newPage(ctx) {
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  return p;
}
async function rawDump(p) {
  return ev(p, async M => {
    const store = await import(M + 'store.js');
    const db = store.getDB();
    const out = { idb: {}, ls: {}, version: db.version, stores: [...db.objectStoreNames] };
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
const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const volatileMeta = k => k === 'quizResultsCache' || k === 'quizDraft' || k.startsWith('analyticsDay:' + today());
function diffDump(a, b) {
  const bad = [];
  for (const [name, rows] of Object.entries(a.idb)) {
    const mb = new Map((b.idb[name] || []).map(([k, v]) => [k, v]));
    for (const [k, v] of rows) {
      if (name === 'meta' && volatileMeta(k)) continue;
      if (!mb.has(k)) bad.push(`${name}:${k} 遺失`);
      else if (stable(mb.get(k)) !== stable(v)) bad.push(`${name}:${k} 改變`);
    }
  }
  for (const [k, v] of Object.entries(a.ls)) if (b.ls[k] !== v && !/quiz\.handoff|lastCheck|swUpdate|update/i.test(k)) bad.push(`localStorage ${k} ${b.ls[k] === undefined ? '遺失' : '改變'}`);
  return bad;
}
const draftState = p => ev(p, async M => { const S = await import(M + 'quiz/qstore.js'); const d = S.peekDraft(); if (!d) return null; const q = d.questions[d.cur]; return { cur: d.cur, n: d.questions.length, type: q.type, qid: q.questionId, sid: q.senseId, ci: q.correctIndex, ca: q.correctAnswer, mo: q.meaningOrder || null, chk: !!(d.answers[d.cur] && d.answers[d.cur].checked) }; }, M);
async function answerAll(p, { wrongFirst = false, typed = null } = {}) {
  const seen = [];
  for (let k = 0; k < 250; k++) {
    const st = await draftState(p);
    if (!st) break;
    /* 已作答的題目 (先用題號導覽作答過) 直接到下一題 */
    if (st.chk) { await p.click('[data-qz="next"]'); await p.waitForTimeout(100); if (await ev(p, async M => !(await import(M + 'quiz/qstore.js')).peekDraft(), M)) break; continue; }
    if (!seen.some(x => x.cur === st.cur)) seen.push(st);
    const wrong = wrongFirst && st.cur === 0;
    if (st.type === 'matching') {
      for (let i = 0; i < 4; i++) { const slot = st.mo.indexOf(wrong ? (i + 1) % 4 : i); await p.click(`[data-mw="${i}"]`); await p.click(`[data-mm="${slot}"]`); }
    } else if (await p.locator('#qz-input').count()) await p.fill('#qz-input', typed && typed[st.qid] ? typed[st.qid] : wrong ? 'zzzz' : st.ca);
    else await p.click(`[data-opt="${wrong ? (st.ci + 1) % 4 : st.ci}"]`);
    await p.click('[data-qz="check"]');
    await p.waitForSelector('[data-qz="next"]', { timeout: 5000 });
    if (typed && typed[st.qid]) st.feedback = await p.locator('.qz-card').innerText();
    await p.click('[data-qz="next"]');
    await p.waitForTimeout(100);
    if (await ev(p, async M => !(await import(M + 'quiz/qstore.js')).peekDraft(), M)) break;
  }
  await p.waitForTimeout(500);
  const att = await ev(p, async M => { const S = await import(M + 'quiz/qstore.js'); const a = S.allAttempts()[0]; return a ? { id: a.attemptId, n: a.questions.length, correct: a.graded.filter(g => g.correct).length, types: [...new Set(a.questions.map(q => q.type))], verdicts: a.graded.map(g => g.verdict) } : null; }, M);
  return { seen, att };
}
async function runCfg(p, cfg) {
  await ev(p, async ({ M, c }) => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', c), { M, c: { style: 'practice', timing: 'none', ...cfg } });
  await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz');
  const start = p.locator('[data-qa="start"]'); await start.waitFor({ timeout: 20000 });
  if (await start.isDisabled()) return { error: 'start-disabled' };
  await start.click(); await p.waitForSelector('.qz-card', { timeout: 20000 });
  return answerAll(p);
}
/* Phase 5.4C 預期差異 (H-2，Decision Register D54-8)：指定題型的交接要先由學生在確認視窗按下確認 (一次性確認編號)；
   不能只把 types 放進交接 (H2-N6)。沒有指定題型的交接照舊。 */
/* Phase 5.4C Final Hardening (F54C-04)：確認綁定來源，交接要帶 confirmCustom 回傳的 source (與正式呼叫端 analytics／gsat／quiz 相同) */
async function queueConfirmed(p, req) {
  if (!req.types || !req.types.length) { await p.evaluate(async r => (await import('/highschoolvocab6000/js/views/quiz.js')).queueQuiz(r), req); return true; }
  await p.evaluate(async r => { const PE = await import('/highschoolvocab6000/js/views/practice-entry.js'); window.__h2 = PE.confirmCustom({ senseIds: r.senseIds, types: r.types, size: r.size, scopeLabel: r.label }); }, req);
  await p.waitForSelector('.modal [data-pe]', { timeout: 20000 });
  try { await p.click('.modal-actions .btn.primary', { timeout: 10000 }); } catch (e) { await p.keyboard.press('Escape'); }
  return p.evaluate(async r => { const ok = await window.__h2; if (!ok) return false; (await import('/highschoolvocab6000/js/views/quiz.js')).queueQuiz({ ...r, types: ok.types, intent: ok.intent, source: ok.source }); return true; }, req);
}
async function queue(p, req) {
  await p.goto(BASE + '#/'); await p.waitForTimeout(200);
  await queueConfirmed(p, req);
  return p.waitForSelector('.qz-card', { timeout: 20000 }).then(() => true).catch(() => false);
}
/* Level 1 範圍：各情境實際使用的題型 (與測驗設定畫面相同的計算) */
const typesInPage = p => ev(p, async M => {
  const D = (await import(M + 'data.js')).getData(); const B = await import(M + 'quiz/builder.js'); const bank = await import(M + 'quiz/bank.js');
  const T = await import(M + 'quiz/types.js');
  await bank.loadBase();
  await bank.loadTypes(T.QUIZ_TYPES.map(t => t.key), [1]);
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed' });
  const scope = B.scopeSenses(D, cfg, {}).filter(x => x.s.ceecLevel === 1);
  const avail = B.availability(scope, { speech: true });
  return { mixed: B.typesFor(cfg, avail), weakness: B.typesFor({ ...cfg, mode: 'weakness' }, avail), plan: B.typesFor(cfg, avail, 'plan'),
    custom: B.typesFor({ ...cfg, mode: 'custom', types: ['spelling', 'cloze-choice'] }, avail), spelling: avail.byType.spelling.questions };
}, M);

(async () => {
  const T = l1Typed();
  prepare();
  console.log(`網站副本：${TMP} (cur／auth／old=${OLD_REF})；拼字變體：${JSON.stringify(T)}`);
  const browser = await chromium.launch();
  try {
    /* ---------------- G0-3 新使用者預設題型 (cur，無 Service Worker) ---------------- */
    await serve('cur');
    {
      const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
      const p = await newPage(ctx);
      await p.goto(BASE + '#/quiz'); await booted(p);
      const start = p.locator('[data-qa="start"]'); await start.waitFor({ timeout: 20000 });
      const st = await ev(p, async M => ({ checked: [...document.querySelectorAll('.qz-type[aria-checked="true"]')].map(b => b.dataset.v), saved: ((await import(M + 'quiz/qsettings.js')).getQz().lastConfig) || null }), M);
      const dis = await start.isDisabled();
      ok('[G0-3] 新使用者開啟測驗：預設題型依目前範圍選取可出題的題型，可直接開始', !dis && st.checked.length === 1 && st.checked[0] !== 'meaning-choice', JSON.stringify(st.checked));
      ok('[G0-3] 自動選取的題型不寫入學生設定', !st.saved || st.saved.typesAuto !== false, JSON.stringify(st.saved && st.saved.types));
      await start.click(); await p.waitForSelector('.qz-card', { timeout: 20000 });
      const r = await answerAll(p);
      ok('[G0-3] 新使用者第一次測驗完成並計分', r.att && r.att.n >= 1 && r.att.correct === r.att.n, JSON.stringify(r.att));
      // 既有學生 (v0.15.6 格式設定，選英翻中)：不覆寫
      await ev(p, async M => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', { v: 1, mode: 'custom', types: ['meaning-choice'], size: 20, style: 'practice', timing: 'none' }), M);
      await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz'); await p.locator('[data-qa="start"]').waitFor({ timeout: 20000 });
      const keep = await ev(p, async M => ({ saved: ((await import(M + 'quiz/qsettings.js')).getQz().lastConfig), checked: [...document.querySelectorAll('.qz-type[aria-checked="true"]')].map(b => b.dataset.v) }), M);
      ok('[G0-3] 既有學生自選的題型設定不被覆寫', keep.saved.types.join() === 'meaning-choice' && !keep.checked.length && await p.locator('[data-qa="start"]').isDisabled(), JSON.stringify(keep));
      ok('[G0-3] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
      await ctx.close();
    }

    /* ---------------- 5.1b：無法取得授權檢查結果 (題庫索引讀不到) 時，未完成測驗的安全處理 ---------------- */
    {
      const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
      const p = await newPage(ctx);
      await p.goto(BASE + '#/quiz'); await booted(p);
      await p.locator('[data-qa="start"]').waitFor({ timeout: 20000 });
      // 自選「配對＋克漏字」(配對為已授權的 Derived 題目)，開始後不作答就離開 → 草稿中有未作答的 Derived 題目
      await ev(p, async M => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', { mode: 'custom', types: ['matching', 'cloze-choice'], size: 6, years: [3, 5, 6], style: 'practice', timing: 'none' }), M);
      await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz');
      await p.locator('[data-qa="start"]').click(); await p.waitForSelector('.qz-card', { timeout: 20000 });
      await p.goto(BASE + '#/'); await p.waitForTimeout(800);
      const snap = () => ev(p, async M => {
        const S = await import(M + 'quiz/qstore.js'); const { isDerivedSnapshot } = await import(M + 'quiz/availability.js');
        const d = S.peekDraft() || await S.loadDraft();
        return d ? { id: d.attemptId, n: d.questions.length, derived: d.questions.filter(isDerivedSnapshot).length, ids: d.questions.map(q => q.questionId).join(), voided: (d.voided || []).length } : null;
      }, M);
      const d0 = await snap();
      ok('[5.1b] 未完成測驗含未作答的 Derived 題目 (已授權配對題)', d0 && d0.derived > 0 && d0.n > d0.derived, JSON.stringify(d0));
      // 題庫索引讀不到 (模擬離線且沒有快取)：重新整理後進入測驗頁
      p.errs.length = 0;
      await ctx.route('**/data/quiz/index.json', r => r.abort('internetdisconnected'));
      await p.goto(BASE + '#/quiz'); await p.reload(); await booted(p);
      await p.locator('.error-box').waitFor({ timeout: 20000 }).catch(() => {});
      const errTxt = await p.locator('.error-box').innerText().catch(() => '');
      ok('[5.1b] 無法取得題庫索引：不繼續作答，畫面說明未完成的測驗已原樣保留、連線後先確認再繼續',
        /題庫載入失敗/.test(errTxt) && /未完成的測驗已原樣保留/.test(errTxt) && /確認題目是否仍然開放/.test(errTxt) && !(await p.locator('.qz-card').count()) && !(await p.locator('[data-qa="resume"]').count()),
        errTxt.replace(/\s+/g, ' ').slice(0, 160));
      const d1 = await snap();
      ok('[5.1b] 草稿未被修改 (題目、作答、作廢紀錄都不變)', d1 && d1.ids === d0.ids && d1.voided === 0 && d1.id === d0.id, JSON.stringify(d1));
      // 恢復連線：繼續作答前完成授權檢查，已授權的配對題照常保留
      await ctx.unroute('**/data/quiz/index.json');
      p.errs.length = 0;
      await p.goto(BASE + '#/'); await p.reload(); await booted(p); await p.goto(BASE + '#/quiz');
      await p.locator('[data-qa="resume"]').click(); await p.waitForSelector('.qz-card', { timeout: 20000 }).catch(() => {});
      const d2 = await snap();
      ok('[5.1b] 恢復連線後檢查通過：已授權配對題照常保留並可繼續作答', d2 && d2.ids === d0.ids && d2.voided === 0 && (await p.locator('.qz-card').count()) > 0 && !(await p.locator('.modal').count()), JSON.stringify(d2));
      ok('[5.1b] 無頁面錯誤', !p.errs.filter(e => !/index\.json/.test(e)).length, p.errs.slice(0, 2).join(' | '));
      await ctx.close();
    }

    /* ---------------- 主流程：同一個瀏覽器、同一個 origin (有 Service Worker) ---------------- */
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await newPage(ctx);
    await serve('cur');
    await p.goto(BASE); await booted(p); await controlled(p);
    const curTypes = await typesInPage(p);
    ok('[cur] 正式資料：拼字題尚未開放，混合題型為 v0.15.6 已開放的題型', curTypes.spelling === 0 && curTypes.mixed.length >= 4 && curTypes.mixed.includes('cloze-choice'), JSON.stringify(curTypes));
    // cur 上先做一份正常測驗 (之後回復 v0.15.6 也要看得到)
    const base1 = await runCfg(p, { mode: 'custom', types: ['cloze-choice'], size: 5 });
    ok('[cur] 克漏字測驗完成', base1.att && base1.att.n >= 1, JSON.stringify(base1.att || base1.error));

    /* ---------------- auth：L1 拼字授權 ---------------- */
    await switchTo(p, 'auth', '授權拼字');
    const authTypes = await typesInPage(p);
    ok('[G0-4] 授權後拼字在自選題型可出題', authTypes.spelling > 0 && authTypes.custom.includes('spelling'), JSON.stringify({ n: authTypes.spelling, custom: authTypes.custom }));
    ok('[G0-4] 授權後混合測驗題型與授權前相同 (不含拼字)', authTypes.mixed.join() === curTypes.mixed.join() && !authTypes.mixed.includes('spelling'), authTypes.mixed.join());
    ok('[G0-4] 弱點測驗、學習計畫題型與授權前相同', authTypes.weakness.join() === curTypes.weakness.join() && authTypes.plan.join() === curTypes.plan.join(), authTypes.plan.join());
    await ev(p, async M => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', { mode: 'mixed', size: 10, style: 'practice', timing: 'none' }), M);
    await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz'); await p.waitForSelector('[data-qa="start"]', { timeout: 20000 });
    const hint = await p.locator('.qz-policy-hint').innerText().catch(() => '');
    ok('[G0-4] 混合題型設定說明拼字只在自選題型提供', /拼字/.test(hint) && /自選題型/.test(hint), hint);
    const mix = await runCfg(p, { mode: 'mixed', size: 40, years: [1] });
    ok('[G0-4] Level 1 混合測驗不出拼字題', mix.att && mix.att.n >= 10 && !mix.att.types.includes('spelling'), JSON.stringify(mix.att && mix.att.types));
    const sp = await runCfg(p, { mode: 'custom', types: ['spelling'], size: 8, years: [1] });
    ok('[G0-4] 自選拼字測驗只出拼字題並計分', sp.att && sp.att.types.join() === 'spelling' && sp.att.correct === sp.att.n, JSON.stringify(sp.att || sp.error));
    // 學習計畫 (未指定題型) → 不出拼字；明確指定拼字 → 出拼字
    const planIds = [T.accepted.sid, T.rejected.sid];
    await queue(p, { mode: 'plan', senseIds: planIds, size: 2, label: 'e2e 計畫' });
    const planQ = await answerAll(p);
    ok('[G0-4] 學習計畫 (未指定題型) 不自動納入拼字', planQ.att && !planQ.att.types.includes('spelling'), JSON.stringify(planQ.att && planQ.att.types));

    /* ---------------- G0-2：拼字變體依題目規格判定 ---------------- */
    const typed = { [T.accepted.qid]: T.accepted.variant, [T.rejected.qid]: T.rejected.variant };
    const started = await queue(p, { mode: 'plan', senseIds: planIds, size: 2, types: ['spelling'], label: 'e2e 拼字變體' });
    const vr = started ? await answerAll(p, { typed }) : { seen: [] };
    const fa = vr.seen.find(x => x.qid === T.accepted.qid), fr = vr.seen.find(x => x.qid === T.rejected.qid);
    ok('[G0-2] 學生明確指定拼字題型 (視同自選) 可出題', started && vr.att && vr.att.types.join() === 'spelling', JSON.stringify(vr.att));
    ok(`[G0-2] ${T.accepted.variant} (題目規格接受) 判定正確並說明`, fa && /本題接受/.test(fa.feedback || '') && vr.att.verdicts[vr.seen.indexOf(fa)] === 'correct', fa && (fa.feedback || '').replace(/\s+/g, ' ').slice(0, 160));
    ok(`[G0-2] ${T.rejected.variant} (題目規格不接受) 判錯並說明原因，不受全域英美拼法設定影響`, fr && /本題不接受/.test(fr.feedback || '') && vr.att.verdicts[vr.seen.indexOf(fr)] === 'variant-rejected', fr && (fr.feedback || '').replace(/\s+/g, ' ').slice(0, 160));
    const rt = await ev(p, async ({ M, qid }) => {
      const bank = await import(M + 'quiz/bank.js'); await bank.loadTypes(['spelling'], [1]);
      const q = bank.autoQuestionsOf('spelling').find(x => x.questionId === qid);
      const { grade } = await import(M + 'quiz/scoring.js');
      return q ? { lemma: q.lemma, group: q.group, av: q.answerVariants, form: grade({ ...q, type: 'spelling' }, { value: q.correctAnswer + 's' }).verdict } : null;
    }, { M, qid: T.accepted.qid });
    ok('[G0-2] 執行期拼字題帶 answerVariants、lemma、group (詞形錯誤判定生效)', rt && rt.lemma && rt.group && rt.av && rt.av.length && rt.form === 'wrong-form', JSON.stringify(rt));
    // 留一份含錯題的拼字測驗 (撤銷授權後檢查)
    const spWrong = await (async () => {
      await ev(p, async M => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', { mode: 'custom', types: ['spelling'], size: 5, years: [1], style: 'practice', timing: 'none' }), M);
      await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz');
      await p.locator('[data-qa="start"]').click(); await p.waitForSelector('.qz-card', { timeout: 20000 });
      return answerAll(p, { wrongFirst: true });
    })();
    ok('[auth] 拼字測驗 (第 1 題答錯) 完成', spWrong.att && spWrong.att.correct === spWrong.att.n - 1, JSON.stringify(spWrong.att));
    // 再留一份拼字＋克漏字混合的測驗 (撤銷授權後只有克漏字可重做)
    const mixAtt = await (async () => {
      await ev(p, async M => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', { mode: 'custom', types: ['spelling', 'cloze-choice'], size: 10, years: [1], style: 'practice', timing: 'none' }), M);
      await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz');
      await p.locator('[data-qa="start"]').click(); await p.waitForSelector('.qz-card', { timeout: 20000 });
      return answerAll(p, { wrongFirst: true });
    })();
    const mixTypes = mixAtt.att ? mixAtt.att.types.slice().sort() : [];
    ok('[auth] 拼字＋克漏字混合測驗完成', mixTypes.join(',') === 'cloze-choice,spelling', JSON.stringify(mixAtt.att));
    // G0-R06：留一份作答中的拼字＋克漏字測驗 (兩種題型都至少作答 1 題、仍有未作答的拼字題時離開)，撤銷授權後再繼續
    const inprog = await (async () => {
      await ev(p, async M => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', { mode: 'custom', types: ['spelling', 'cloze-choice'], size: 10, years: [1], style: 'practice', timing: 'none' }), M);
      await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz');
      await p.locator('[data-qa="start"]').click(); await p.waitForSelector('.qz-card', { timeout: 20000 });
      /* 出題順序是亂數：依序作答時，若前 5 題剛好都是克漏字，會把克漏字全部答完 (前提不成立，約 1/252)。
         改用題號導覽：各作答 1 題克漏字與 1 題拼字，再停在 1 題未作答的拼字題離開 (斷言不變，只是不依賴出題順序) */
      const order = await ev(p, async M => (await import(M + 'quiz/qstore.js')).peekDraft().questions.map(q => q.type), M);
      const goQ = async i => {
        if (!(await p.locator(`[data-go="${i}"]`).count())) await p.click('[data-qz="nav"]');
        await p.click(`[data-go="${i}"]`);
        await p.waitForFunction(i => { const b = document.querySelector(`[data-go="${i}"]`); return !!b && b.getAttribute('aria-current') === 'true'; }, i, { timeout: 5000 });
      };
      for (const t of ['cloze-choice', 'spelling']) {
        const i = order.indexOf(t); if (i < 0) continue;
        await goQ(i);
        const st = await draftState(p);
        if (await p.locator('#qz-input').count()) await p.fill('#qz-input', st.ca); else await p.click(`[data-opt="${st.ci}"]`);
        await p.click('[data-qz="check"]'); await p.waitForSelector('[data-qz="next"]', { timeout: 5000 }); await p.waitForTimeout(150);
      }
      /* 離開時停的題目：與原本依序作答相同，撤銷後目前題目要落在未作答題 (作廢後移到下一題)。
         優先停在「下一個保留題是未作答克漏字」的未作答拼字題 (會被作廢)，沒有就停在未作答的克漏字題 */
      const ans = new Set(['cloze-choice', 'spelling'].map(t => order.indexOf(t)).filter(i => i >= 0));
      const nextKept = i => { for (let j = i + 1; j < order.length; j++) if (order[j] !== 'spelling' || ans.has(j)) return j; return -1; };
      let stay = order.findIndex((t, i) => t === 'spelling' && !ans.has(i) && nextKept(i) >= 0 && !ans.has(nextKept(i)));
      if (stay < 0) stay = order.findIndex((t, i) => t === 'cloze-choice' && !ans.has(i));
      if (stay >= 0) { await goQ(stay); await p.waitForTimeout(150); }
      await p.goto(BASE + '#/'); await p.waitForTimeout(800);
      return ev(p, async M => {
        const d = (await import(M + 'quiz/qstore.js')).peekDraft();
        const done = i => !!(d.answers[i] && d.answers[i].checked);
        return { id: d.attemptId, n: d.questions.length, answered: d.questions.filter((q, i) => done(i)).map(q => q.questionId), answeredSp: d.questions.filter((q, i) => done(i) && q.type === 'spelling').length,
          spOpen: d.questions.filter((q, i) => !done(i) && q.type === 'spelling').map(q => q.questionId), ccOpen: d.questions.filter((q, i) => !done(i) && q.type === 'cloze-choice').length };
      }, M);
    })();
    ok('[auth] 作答中的測驗：拼字與克漏字都已作答部分題目、仍有未作答的拼字題 (撤銷授權後繼續作答)', inprog.answered.length >= 2 && inprog.answeredSp >= 1 && inprog.spOpen.length > 0 && inprog.ccOpen > 0, JSON.stringify({ n: inprog.n, answered: inprog.answered.length, answeredSp: inprog.answeredSp, sp: inprog.spOpen.length, cc: inprog.ccOpen }));
    ok('[auth] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));

    /* ---------------- 撤銷授權：換回 cur ---------------- */
    const beforeRevoke = await rawDump(p);
    await switchTo(p, 'cur', '撤銷授權');
    const afterRevoke = await rawDump(p);
    const lost = diffDump(beforeRevoke, afterRevoke);
    ok('[撤銷授權] 學習紀錄逐筆保留', !lost.length, lost.slice(0, 5).join('；'));
    const sp2 = await typesInPage(p);
    ok('[撤銷授權] 拼字題不再出題', sp2.spelling === 0, sp2.spelling);

    /* ---------------- G0-R06：作答中的測驗遇到撤銷授權 ---------------- */
    {
      const keepAtt = await ev(p, async ({ M, ids }) => { const S = await import(M + 'quiz/qstore.js'); return ids.map(id => { const a = S.getAttempt(id); return a ? [a.questions.length, a.graded.length, S.allResults().filter(r => r.attemptId === id).length].join('/') : null; }); }, { M, ids: [spWrong.att.id, mixAtt.att.id] });
      p.errs.length = 0;
      await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz');
      await p.locator('[data-qa="resume"]').click();
      const dlg = p.locator('.modal'); await dlg.waitFor({ timeout: 15000 }).catch(() => {});
      const dlgTxt = (await dlg.count()) ? await dlg.innerText() : '';
      if (await dlg.count()) await p.click('.modal [data-i="0"]');
      await p.waitForSelector('.qz-card', { timeout: 20000 }).catch(() => {});
      const d1 = await ev(p, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); return d && { n: d.questions.length, ids: d.questions.map(q => q.questionId), voided: (d.voided || []).map(v => v.questionId), cur: d.cur, curChecked: !!(d.answers[d.cur] && d.answers[d.cur].checked) }; }, M);
      ok('[G0-R06] 繼續作答前說明：未作答的已撤銷題目移除、不列入計分', /部分題目已停止使用/.test(dlgTxt) && new RegExp(`${inprog.spOpen.length} 題尚未作答`).test(dlgTxt) && /不列入計分/.test(dlgTxt), dlgTxt.replace(/\s+/g, ' ').slice(0, 140));
      ok('[G0-R06] 草稿只移除未作答的已撤銷題目；已作答的 (含拼字) 保留，目前題目為未作答題',
        d1 && d1.n === inprog.n - inprog.spOpen.length && inprog.answered.every(x => d1.ids.includes(x)) && d1.voided.slice().sort().join() === inprog.spOpen.slice().sort().join() && !d1.curChecked,
        JSON.stringify({ d1, inprog }));
      const fin = await answerAll(p);
      const att = await ev(p, async ({ M, id }) => { const a = (await import(M + 'quiz/qstore.js')).getAttempt(id); return a && { n: a.questions.length, graded: a.graded.length, total: a.score.total, voided: (a.voided || []).map(v => v.questionId), ids: a.questions.map(q => q.questionId) }; }, { M, id: inprog.id });
      ok('[G0-R06] 交卷：作廢題目不列入分母，已作答紀錄照常計分',
        att && att.n === inprog.n - inprog.spOpen.length && att.graded === att.n && att.total === att.n && att.voided.length === inprog.spOpen.length && !att.voided.some(x => att.ids.includes(x)) && fin.att && fin.att.id === inprog.id,
        JSON.stringify(att));
      await p.waitForSelector('.qz-voided-note', { timeout: 15000 }).catch(() => {});
      const note = await p.locator('.qz-voided-note').innerText().catch(() => '');
      ok('[G0-R06] 結果頁說明作廢原因及不計分', new RegExp(`${inprog.spOpen.length} 題尚未作答`).test(note) && /不列入計分/.test(note), note.replace(/\s+/g, ' ').slice(0, 120));
      const keepAfter = await ev(p, async ({ M, ids }) => { const S = await import(M + 'quiz/qstore.js'); return ids.map(id => { const a = S.getAttempt(id); return a ? [a.questions.length, a.graded.length, S.allResults().filter(r => r.attemptId === id).length].join('/') : null; }); }, { M, ids: [spWrong.att.id, mixAtt.att.id] });
      ok('[G0-R06] 已完成的測驗與歷史成績完整保留', keepAtt.join() === keepAfter.join() && keepAfter.every(Boolean), JSON.stringify({ keepAtt, keepAfter }));
      // 剩餘題目全部撤銷：有已作答 → 正常交卷；完全沒有作答 → 結束草稿
      const craft = async (withAnswer) => ev(p, async ({ M, sp, mx, withAnswer }) => {
        const S = await import(M + 'quiz/qstore.js'); const R = await import(M + 'quiz/runner.js'); const { grade } = await import(M + 'quiz/scoring.js');
        const cc = S.getAttempt(mx).questions.find(q => q.type === 'cloze-choice');
        const sps = S.getAttempt(sp).questions.slice(0, 2);
        const qs = (withAnswer ? [cc] : []).concat(sps).map(q => JSON.parse(JSON.stringify(q)));
        const d = R.newDraft({ questions: qs, config: { mode: 'custom', types: ['spelling', 'cloze-choice'], size: 10, style: 'practice', timing: 'none' }, style: 'practice', timing: { kind: 'none' }, label: 'E2E 撤銷', generator: 'e2e', seed: 'e2e' });
        if (withAnswer) { const a = d.answers[0]; a.value = qs[0].correctIndex; a.checked = true; a.result = grade(qs[0], a, d.opts); }
        d.cur = withAnswer ? 1 : 0;
        S.saveDraft(d, { force: true }); S.flushDraft();
        return d.attemptId;
      }, { M, sp: spWrong.att.id, mx: mixAtt.att.id, withAnswer });
      const id2 = await craft(true);
      await p.goto(BASE + '#/'); await p.waitForTimeout(500); await p.goto(BASE + '#/quiz');
      await p.locator('[data-qa="resume"]').click();
      const dlg2 = p.locator('.modal'); await dlg2.waitFor({ timeout: 15000 }).catch(() => {});
      const dlg2Txt = (await dlg2.count()) ? await dlg2.innerText() : '';
      if (await dlg2.count()) await p.click('.modal [data-i="0"]');
      await p.waitForSelector('.qz-voided-note', { timeout: 20000 }).catch(() => {});
      const a2 = await ev(p, async ({ M, id }) => { const S = await import(M + 'quiz/qstore.js'); const a = S.getAttempt(id); return a && { n: a.questions.length, reason: a.submitReason, voided: (a.voided || []).length, total: a.score.total, correct: a.graded.filter(g => g.correct).length, draft: !!S.peekDraft() }; }, { M, id: id2 });
      ok('[G0-R06] 剩餘題目全部撤銷且其餘已作答：正常交卷結束，作廢題目不計分', /剩餘題目都已停止使用/.test(dlg2Txt) && a2 && a2.n === 1 && a2.total === 1 && a2.correct === 1 && a2.voided === 2 && a2.reason === 'voided' && !a2.draft, JSON.stringify({ a2, dlg: dlg2Txt.replace(/\s+/g, ' ').slice(0, 80) }));
      const id3 = await craft(false);
      await p.goto(BASE + '#/'); await p.waitForTimeout(500); await p.goto(BASE + '#/quiz');
      await p.locator('[data-qa="resume"]').click(); await p.waitForTimeout(2000);
      const t3 = await p.locator('.toast-stack').innerText().catch(() => '');
      const a3 = await ev(p, async ({ M, id }) => { const S = await import(M + 'quiz/qstore.js'); return { att: !!S.getAttempt(id), draft: !!S.peekDraft() }; }, { M, id: id3 });
      ok('[G0-R06] 題目全部撤銷且沒有作答：結束草稿並說明，不產生成績', !a3.att && !a3.draft && /都已停止使用/.test(t3) && !(await p.locator('.qz-card').count()), JSON.stringify({ a3, t3: t3.replace(/\s+/g, ' ').slice(0, 100) }));
      ok('[G0-R06] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    }
    for (const [label, hash] of [['作答結果', `#/quiz?result=${encodeURIComponent(spWrong.att.id)}`], ['試卷檢視', `#/quiz?result=${encodeURIComponent(spWrong.att.id)}&view=paper`],
      ['測驗紀錄', '#/quiz?tab=history'], ['錯題本', '#/my?tab=errors'], ['學習分析', '#/analytics'], ['弱點分析', '#/quiz?tab=weak']]) {
      p.errs.length = 0;
      await p.goto(BASE + '#/'); await p.goto(BASE + hash); await p.waitForTimeout(1500);
      const txt = await p.locator('main').innerText();
      const good = !p.errs.length && txt.length > 40 && !/undefined|NaN/.test(txt);
      ok(`[撤銷授權] ${label}頁面正常顯示`, good && (label !== '作答結果' || txt.includes(spWrong.seen[0].ca)), p.errs.slice(0, 1).join('') || txt.slice(0, 60).replace(/\s+/g, ' '));
    }

    /* ---------------- 撤銷授權後：紀錄保留，但不能重新作答 ---------------- */
    const peek = () => ev(p, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); return d ? { n: d.questions.length, types: [...new Set(d.questions.map(q => q.type))], ids: d.questions.map(q => q.questionId) } : null; }, M);
    const openResult = async id => { p.errs.length = 0; await p.goto(BASE + '#/'); await p.goto(BASE + `#/quiz?result=${encodeURIComponent(id)}`); await p.waitForSelector('[data-res="retake"]', { timeout: 20000 }); await p.waitForTimeout(1500); };
    await openResult(spWrong.att.id);
    const spRes = await p.evaluate(() => ({ badges: document.querySelectorAll('.qz-blocked').length, retake: document.querySelector('[data-res="retake"]').disabled, rw: document.querySelector('[data-res="retest-wrong"]').disabled, rwText: document.querySelector('[data-res="retest-wrong"]').textContent.trim(), sum: (document.querySelector('.qz-blocked-sum') || {}).textContent || '' }));
    ok('[撤銷授權] 結果頁標示已停止使用的題目，重做及錯題重測停用', spRes.retake && spRes.rw && /錯題重測\(0\)/.test(spRes.rwText) && spRes.badges >= 1 && new RegExp(`有 ${spWrong.att.n} 題已停止使用`).test(spRes.sum), JSON.stringify(spRes));
    await ev(p, async ({ M, id }) => { const S = await import(M + 'quiz/qstore.js'); await S.clearDraft(); }, { M, id: spWrong.att.id });
    p.errs.length = 0;
    await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz?tab=history'); await p.waitForTimeout(1500);
    const hr = p.locator(`[data-qa="h-retake"][data-id="${spWrong.att.id}"]`);
    let toastTxt = '';
    if (await hr.count()) { await hr.first().click(); await p.waitForTimeout(2500); toastTxt = await p.locator('.toast-stack').innerText().catch(() => ''); }
    ok('[撤銷授權] 測驗紀錄「重做同份測驗」不開始作答並說明原因', (await hr.count()) > 0 && !(await peek()) && /停止使用/.test(toastTxt) && !(await p.locator('.qz-card').count()), toastTxt.replace(/\s+/g, ' ').slice(0, 120));
    const rwDirect = await ev(p, async ({ M, id }) => {
      const S = await import(M + 'quiz/qstore.js'); const a = S.getAttempt(id);
      const { availabilityOf } = await import(M + 'quiz/availability.js');
      const r = await availabilityOf(a.questions); return { blocked: r.blocked, n: a.questions.length };
    }, { M, id: spWrong.att.id });
    ok('[撤銷授權] 拼字測驗的題目全部判為停止使用', rwDirect.blocked === rwDirect.n, JSON.stringify(rwDirect));
    await openResult(mixAtt.att.id);
    const mixInfo = await ev(p, async ({ M, id }) => { const a = (await import(M + 'quiz/qstore.js')).getAttempt(id); return { cc: a.questions.filter(q => q.type === 'cloze-choice').map(q => q.questionId), sp: a.questions.filter(q => q.type === 'spelling').length }; }, { M, id: mixAtt.att.id });
    const mixBadges = await p.locator('.qz-blocked').count();
    await p.click('[data-res="retake"]');
    const dlg = p.locator('.modal');
    await dlg.waitFor({ timeout: 10000 }).catch(() => {});
    const dlgTxt = (await dlg.count()) ? await dlg.innerText() : '';
    if (await dlg.count()) await p.click('.modal [data-i="1"]');
    await p.waitForSelector('.qz-card', { timeout: 20000 }).catch(() => {});
    const partial = await peek();
    ok('[撤銷授權] 混合測驗重做：先說明停止使用的題數，只用仍可出題的克漏字題', /部分題目已停止使用/.test(dlgTxt) && new RegExp(`有 ${mixInfo.sp} 題已停止使用`).test(dlgTxt) && partial && partial.types.join() === 'cloze-choice' && partial.n === mixInfo.cc.length && partial.ids.every(x => mixInfo.cc.includes(x)), JSON.stringify({ dlg: dlgTxt.replace(/\s+/g, ' ').slice(0, 100), partial, mixInfo, mixBadges }));
    // 離開作答畫面 (作答中的進度會先寫入) 後再清除這份未完成的測驗，避免影響之後的回復測試
    await p.goto(BASE + '#/'); await p.waitForTimeout(800);
    await ev(p, async M => { await (await import(M + 'quiz/qstore.js')).clearDraft(); }, M);
    await p.reload(); await p.waitForTimeout(1500);
    ok('[撤銷授權] 重做檢查無頁面錯誤，未完成的測驗已清除', !p.errs.length && !(await peek()), p.errs.slice(0, 2).join(' | '));

    /* ---------------- 回復 v0.15.6，再升級回 v0.16.0 ---------------- */
    const beforeRollback = await rawDump(p);
    await switchTo(p, 'old', `回復 ${OLD_REF}`);
    const oldVer = await ev(p, async M => (await import(M + 'site.js')).SITE.version, M);
    ok('[回復] 舊版網站啟動', /^0\.15\./.test(oldVer), oldVer);
    const onOld = await rawDump(p);
    ok('[回復] IndexedDB 版本與 store 不變', onOld.version === beforeRollback.version && onOld.stores.join() === beforeRollback.stores.join(), `${onOld.version} ${onOld.stores.join(',')}`);
    const lost2 = diffDump(beforeRollback, onOld);
    ok('[回復] 新版建立的學習紀錄在舊版逐筆保留', !lost2.length, lost2.slice(0, 5).join('；'));
    for (const [label, hash] of [['作答結果', `#/quiz?result=${encodeURIComponent(spWrong.att.id)}`], ['測驗紀錄', '#/quiz?tab=history'], ['錯題本', '#/my?tab=errors'], ['學習分析', '#/analytics'], ['今日複習', '#/review']]) {
      p.errs.length = 0;
      await p.goto(BASE + '#/'); await p.goto(BASE + hash); await p.waitForTimeout(1500);
      const txt = await p.locator('main').innerText();
      ok(`[回復] 舊版 ${label}頁面正常顯示`, !p.errs.length && txt.length > 40 && !/undefined|NaN/.test(txt), p.errs.slice(0, 1).join('') || txt.slice(0, 60).replace(/\s+/g, ' '));
    }
    const bk = await ev(p, async M => { const B = await import(M + 'backup.js'); const o = await B.buildBackup(); return { format: o.format, v: o.formatVersion, n: JSON.stringify(o).length }; }, M);
    ok('[回復] 舊版可匯出備份', bk.format === 'vocab6000-lab/progress' && bk.n > 1000, JSON.stringify(bk));
    // 舊版上再做一份測驗，升級回新版
    const oldQuiz = await runCfg(p, { mode: 'custom', types: ['cloze-choice'], size: 3 });
    ok('[回復] 舊版測驗可作答', oldQuiz.att && oldQuiz.att.n >= 1, JSON.stringify(oldQuiz.att || oldQuiz.error));
    const beforeUp = await rawDump(p);
    await switchTo(p, 'cur', '再升級');
    const afterUp = await rawDump(p);
    const lost3 = diffDump(beforeUp, afterUp);
    ok('[再升級] 學習紀錄逐筆保留', !lost3.length, lost3.slice(0, 5).join('；'));
    const ver = await ev(p, async M => (await import(M + 'site.js')).SITE.version, M);
    ok('[再升級] 新版網站啟動', ver !== oldVer, ver);
    // 備份匯出→清除→匯入
    const br = await ev(p, async M => {
      const B = await import(M + 'backup.js'); const S = await import(M + 'quiz/qstore.js');
      const before = { attempts: S.allAttempts().length, results: S.allResults().length };
      const obj = await B.buildBackup();
      const pp = await B.parseBackup(JSON.parse(JSON.stringify(obj)));
      return { before, format: obj.format, v: obj.formatVersion, parsed: !!(pp && pp.ok !== false) };
    }, M);
    ok('[再升級] 備份格式不變且可重新解析', br.format === 'vocab6000-lab/progress' && br.v === 6 && br.parsed && br.before.attempts >= 5, JSON.stringify(br));
    ok('[再升級] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    await ctx.close();
  } catch (e) {
    ok('執行過程沒有例外', false, e.stack || e.message);
  } finally {
    if (server) server.kill();
    await browser.close();
  }
  const fail = results.filter(r => !r.pass);
  console.log(`\nPhase 5.1a E2E：${results.length - fail.length}/${results.length} 通過`);
  if (args.out) writeFileSync(resolve(args.out), JSON.stringify({ test: 'phase5-1a', oldRef: OLD_REF, results }, null, 2));
  process.exit(fail.length ? 1 : 0);
})();
