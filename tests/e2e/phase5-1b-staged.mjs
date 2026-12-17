#!/usr/bin/env node
/* ==========================================================================
   Phase 5.1b 正式開放端對端測試 (Playwright Chromium)
     第一階段 v0.16.1：Howard 逐題授權非聽力 990 題 (已部署；本檔原以 v0.16.0 → v0.16.1 測試，紀錄見 PR #30)
     第二階段 v0.16.2：聽力 182 題 (聽音辨義 28、聽音拼字 154)，Howard 豁免 TTS 實機驗收後逐題授權
   用法：node tests/e2e/phase5-1b-staged.mjs [--port 8796] [--prev d5821f3] [--out <結果 JSON>]

   網站副本 (只建在 /tmp/v6k-p51bs-<port>，repo 不會被修改)：
     prev：上一個正式版本 v0.16.1 (main d5821f3，git archive；Derived 994 題，聽力 0 題)
     cur ：目前 repo 網站 (正式資料：HOWARD_STAGE1_AUTHORIZATION.json 990 題＋HOWARD_STAGE2_AUTHORIZATION.json 聽力 182 題
           ＋Phase 5.1 D2 HOWARD_D2_AUTHORIZATION.json 中翻英、拼字 12 單位整級授權 16,531 題 (Howard 2026-12-17 06:22:30 台北))
   測試：
     題數對帳：學生端 11,984 → 12,166 (Authored 10,990＋Derived 1,176)；授權題目＝Howard 兩份清單＋原 4 題配對；
       聽力題＝第二階段清單 182 題；v0.16.1 已授權 994 題的指紋逐題不變
     新題型及聽力題只在自選題型：混合測驗、弱點測驗、錯題重測、學習計畫的題型與 v0.16.1 相同；原 4 題配對維持所有情境
     每個新題型 (6 種) 及聽力 2 種在自選測驗可出題、作答、計分；聽力題播放的文字＝題目詞形 (以攔截 speechSynthesis 記錄，
       無頭瀏覽器沒有實際發音，不是實機發音驗證)；配對題左右欄各自重排；拼字／填空／聽音拼字錯誤答案判為錯誤
     v0.16.1 → v0.16.2 升級 (Service Worker 更新)：學習紀錄逐筆保留；Service Worker 與 data 版本一致
     版本回復：v0.16.2 → v0.16.1 (回復方案) 學習紀錄逐筆保留、頁面無錯誤；再升級回 v0.16.2 仍保留
   這是自動化測試紀錄，不能取代 Howard 實機驗收 (手機、桌機、深淺色、離線、實際語音)。
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn, execSync, execFileSync } from 'node:child_process';
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8796);
const TMP = '/tmp/v6k-p51bs-' + PORT;
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
const ev = (p, fn, a) => p.evaluate(fn, a);
const readJSON = p => JSON.parse(readFileSync(p, 'utf8'));
const AUTH = readJSON(join(ROOT, 'content', 'review', 'phase5-1b', 'HOWARD_STAGE1_AUTHORIZATION.json'));
const AUTH2 = readJSON(join(ROOT, 'content', 'review', 'phase5-1b', 'HOWARD_STAGE2_AUTHORIZATION.json'));
const APPROVAL = AUTH.questions;
const APPROVAL2 = AUTH2.questions;
// Phase 5.1 D2 正式授權：12 單位整級授權 16,531 題 (只有中翻英、拼字；只在自選題型)
const AUTH_D2 = readJSON(join(ROOT, 'content', 'review', 'phase5-1-d2', 'HOWARD_D2_AUTHORIZATION.json'));
const APPROVAL_D2 = AUTH_D2.questions;
const PREV = String(args.prev || 'd5821f3');      // v0.16.1 (Phase 5.1b 第一階段正式版本)
const PREV_VER = '0.16.1', CUR_VER = '0.19.0';
const MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01'];
const NEW_TYPES = ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'pos-choice', 'matching'];
const LISTEN = ['listening', 'listen-spell'];

function prepare() {
  rmSync(TMP, { recursive: true, force: true }); mkdirSync(TMP, { recursive: true });
  const cur = join(TMP, 'cur');
  mkdirSync(cur, { recursive: true });
  execSync(`tar -C "${ROOT}" --exclude=.git --exclude=content --exclude=tests --exclude=node_modules --exclude=docs -cf - . | tar -C "${cur}" -xf -`);
  const prev = join(TMP, 'prev');
  mkdirSync(prev, { recursive: true });
  execSync(`git -C "${ROOT}" archive --format=tar ${PREV} | tar -C "${prev}" -xf - --anchored --exclude=content --exclude=tests --exclude=docs --exclude=tools`);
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
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  return p;
}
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
const draftState = p => ev(p, async M => { const S = await import(M + 'quiz/qstore.js'); const d = S.peekDraft(); if (!d) return null; const q = d.questions[d.cur]; return { cur: d.cur, n: d.questions.length, type: q.type, qid: q.questionId, ci: q.correctIndex, ca: q.correctAnswer, mo: q.meaningOrder || null, lo: q.leftOrder || null, au: q.audio || null }; }, M);
/* 攔截 speechSynthesis.speak：記錄播放文字並模擬 start／end 事件 (無頭瀏覽器沒有實際發音；這不是實機發音驗證) */
const SPEECH_SPY = () => {
  window.__spoken = [];
  const s = window.speechSynthesis;
  if (!s) return;
  s.speak = u => { window.__spoken.push(u.text); setTimeout(() => { try { u.onstart && u.onstart(); } catch (e) { /* noop */ } try { u.onend && u.onend(); } catch (e) { /* noop */ } }, 10); };
};
async function answerAll(p, opt = {}) {
  const seen = [];
  for (let k = 0; k < 250; k++) {
    const st = await draftState(p);
    if (!st) break;
    if (!seen.some(x => x.cur === st.cur)) seen.push(st);
    if (st.type === 'matching') {
      for (let i = 0; i < 4; i++) { const slot = st.mo.indexOf(i); await p.click(`[data-mw="${i}"]`); await p.click(`[data-mm="${slot}"]`); }
    } else if (await p.locator('#qz-input').count()) {
      await p.waitForTimeout(st.au ? 350 : 0);    // 聽力題：等自動播放
      await p.fill('#qz-input', opt.wrongFirst && st.cur === 0 ? 'zzzzq' : st.ca);
    } else if (st.au) { await p.waitForTimeout(350); await p.click(`[data-opt="${st.ci}"]`); }
    else await p.click(`[data-opt="${st.ci}"]`);
    await p.click('[data-qz="check"]');
    await p.waitForSelector('[data-qz="next"]', { timeout: 5000 });
    await p.click('[data-qz="next"]');
    await p.waitForTimeout(80);
    if (await ev(p, async M => !(await import(M + 'quiz/qstore.js')).peekDraft(), M)) break;
  }
  await p.waitForTimeout(500);
  const att = await ev(p, async M => { const S = await import(M + 'quiz/qstore.js'); const a = S.allAttempts()[0]; return a ? { id: a.attemptId, n: a.questions.length, correct: a.graded.filter(g => g.correct).length, first: a.graded[0] ? !!a.graded[0].correct : null, types: [...new Set(a.questions.map(q => q.type))], ids: a.questions.map(q => q.questionId) } : null; }, M);
  return { seen, att };
}
async function runCfg(p, cfg, opt = {}) {
  await ev(p, async ({ M, c }) => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', c), { M, c: { style: 'practice', timing: 'none', ...cfg } });
  await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz');
  const start = p.locator('[data-qa="start"]'); await start.waitFor({ timeout: 20000 });
  if (await start.isDisabled()) return { error: 'start-disabled' };
  await start.click(); await p.waitForSelector('.qz-card', { timeout: 20000 });
  return answerAll(p, opt);
}
/* 各級別：各情境實際使用的題型及可出題數 (與測驗設定畫面相同的計算) */
const typesInPage = (p, level) => ev(p, async ({ M, level }) => {
  const D = (await import(M + 'data.js')).getData(); const B = await import(M + 'quiz/builder.js'); const bank = await import(M + 'quiz/bank.js');
  const T = await import(M + 'quiz/types.js');
  await bank.loadBase();
  await bank.loadTypes(T.QUIZ_TYPES.map(t => t.key), [level]);
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed' });
  const scope = B.scopeSenses(D, cfg, {}).filter(x => x.s.ceecLevel === level);
  const avail = B.availability(scope, { speech: true });
  const n = Object.fromEntries(T.QUIZ_TYPES.map(t => [t.key, (avail.byType[t.key] || {}).questions || 0]));
  return { mixed: B.typesFor(cfg, avail), weakness: B.typesFor({ ...cfg, mode: 'weakness' }, avail), retest: B.typesFor({ ...cfg, mode: 'retest' }, avail), plan: B.typesFor(cfg, avail, 'plan'), n };
}, { M, level });

(async () => {
  prepare();
  const ixPrev = readJSON(join(TMP, 'prev', 'data', 'quiz', 'index.json'));
  const ixCur = readJSON(join(TMP, 'cur', 'data', 'quiz', 'index.json'));
  const sum = ix => Object.values(ix.counts).reduce((a, b) => a + b, 0);
  const manCur = readJSON(join(TMP, 'cur', 'data', 'manifest.json'));
  const fpPrev = Object.keys(ixPrev.fingerprints || {});
  ok('[對帳] v0.16.1 學生端題數 11,984 (Derived 994，聽力 0)', sum(ixPrev) === 11984 && fpPrev.length === 994 && !fpPrev.some(q => /-(LI|LS)D\d\d$/.test(q)), `${sum(ixPrev)}／指紋 ${fpPrev.length}`);
  // Phase 5.1 D2 正式授權後：v0.16.2 的 12,166 題＋D2 整級授權 16,531 題 (中翻英、拼字)
  ok('[對帳] 目前學生端題數 28,697 (Authored 10,990＋Derived 17,707＝v0.16.2 1,176＋D2 16,531)', sum(ixCur) === 28697 && Object.keys(ixCur.fingerprints || {}).length === 17707
    && manCur.counts.approvedQuestions === 10990 && manCur.counts.derivedQuestions === 17707 && APPROVAL_D2.length === 16531,
    `${sum(ixCur)}／指紋 ${Object.keys(ixCur.fingerprints || {}).length}／${manCur.counts.approvedQuestions}＋${manCur.counts.derivedQuestions}`);
  const fp = Object.keys(ixCur.fingerprints || {});
  const li = fp.filter(q => /-(LI|LS)D\d\d$/.test(q)).sort();
  ok('[對帳] 授權題目＝Howard 第一階段 990 題＋第二階段聽力 182 題＋原 4 題配對＋D2 整級授權 16,531 題', APPROVAL.length === 990 && APPROVAL2.length === 182 && fp.length === 1176 + APPROVAL_D2.length
    && [...APPROVAL, ...APPROVAL2, ...APPROVAL_D2].every(x => ixCur.fingerprints[x.questionId]) && MATCH4.every(q => ixCur.fingerprints[q]));
  ok('[對帳] D2 整級授權只有中翻英、拼字 (非聽力)', APPROVAL_D2.every(x => /-(WC|SP)D\d\d$/.test(x.questionId)));
  ok('[對帳] 聽力題＝第二階段清單 182 題 (聽音辨義 28、聽音拼字 154)', JSON.stringify(li) === JSON.stringify(APPROVAL2.map(x => x.questionId).sort())
    && li.filter(q => /-LID\d\d$/.test(q)).length === 28 && li.filter(q => /-LSD\d\d$/.test(q)).length === 154, `${li.length}`);
  ok('[對帳] v0.16.1 已授權 994 題 (含原 4 題配對) 的指紋逐題不變', fpPrev.every(q => ixCur.fingerprints[q] === ixPrev.fingerprints[q]));
  ok('[政策] 新配對只在自選；原 4 題配對維持所有情境', JSON.stringify(ixCur.typePolicy.matching.allContextsQuestionIds) === JSON.stringify(MATCH4) && ixCur.typePolicy.matching.mixed === false && ixCur.typePolicy.matching.plan === false);
  ok('[政策] 六種新題型及聽力題型：只開放自選', [...NEW_TYPES, 'listening', 'listen-spell'].every(t => ixCur.typePolicy[t] && ixCur.typePolicy[t].custom === true && ixCur.typePolicy[t].mixed === false && ixCur.typePolicy[t].plan === false));
  const swSrc = readFileSync(join(TMP, 'cur', 'sw.js'), 'utf8');
  const site = readFileSync(join(TMP, 'cur', 'js', 'site.js'), 'utf8');
  const swVer = (swSrc.match(/const VERSION = '([^']+)'/) || [])[1];
  const siteVer = (site.match(/version:\s*'([^']+)'/) || [])[1];
  const clVer = readJSON(join(TMP, 'cur', 'data', 'changelog.json')).versions[0].version;
  ok(`[版本] Service Worker、網站、changelog 版本一致 (${CUR_VER})`, swVer === CUR_VER && siteVer === CUR_VER && clVer === CUR_VER, `${swVer}／${siteVer}／${clVer}`);
  const browser = await chromium.launch();
  try {
    await serve('prev');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(SPEECH_SPY);
    const p = await newPage(ctx);
    await p.goto(BASE); await booted(p); await controlled(p);
    const before = {};
    for (const lv of [1, 2, 3, 4, 5, 6]) before[lv] = await typesInPage(p, lv);
    const base1 = await runCfg(p, { mode: 'custom', types: ['cloze-choice'], size: 5, years: [1] });
    ok(`[v${PREV_VER}] 既有題型測驗可完成`, base1.att && base1.att.n === 5 && base1.att.correct === 5, JSON.stringify(base1.att && base1.att.types));
    const dump0 = await rawDump(p);

    /* ---------------- 升級到 v0.16.2 (Service Worker 更新) ---------------- */
    await serve('cur');
    const w = await waitWaiting(p);
    ok('[升級] 偵測到新版 Service Worker', w);
    if (w) await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); r.waiting.postMessage({ type: 'SKIP_WAITING' }); });
    await p.waitForTimeout(1500);
    await p.goto(BASE); await booted(p); await controlled(p);
    p.errs.length = 0;
    const dump1 = await rawDump(p);
    const lost = diffDump(dump0, dump1);
    ok('[升級] 學習紀錄 (IndexedDB／localStorage) 逐筆保留', lost.length === 0, lost.slice(0, 5).join('；'));
    const ver = await ev(p, async () => { const ks = await caches.keys(); return ks.filter(k => k.startsWith('vocab6000-lab-')); });
    ok(`[版本] 啟用中的快取為 v${CUR_VER} build`, ver.some(k => k.includes(CUR_VER)) && !ver.some(k => k.includes(PREV_VER)), ver.join(', '));

    let sameCtx = true; const diffs = [];
    const avail = {};
    for (const lv of [1, 2, 3, 4, 5, 6]) {
      const a = await typesInPage(p, lv);
      avail[lv] = a.n;
      for (const k of ['mixed', 'weakness', 'retest', 'plan']) if (a[k].join() !== before[lv][k].join()) { sameCtx = false; diffs.push(`L${lv} ${k}: ${before[lv][k].join()} → ${a[k].join()}`); }
      if ([...NEW_TYPES, ...LISTEN].some(t => t !== 'matching' && (a.mixed.includes(t) || a.weakness.includes(t) || a.retest.includes(t) || a.plan.includes(t)))) { sameCtx = false; diffs.push(`L${lv} 非自選情境含新題型或聽力題`); }
    }
    ok(`[政策] 混合測驗、弱點測驗、錯題重測、學習計畫的題型與 v${PREV_VER} 相同 (新題型及聽力題不納入)`, sameCtx, diffs.join('；'));
    const perType = Object.fromEntries([...NEW_TYPES, ...LISTEN].map(t => [t, [1, 2, 3, 4, 5, 6].reduce((s, lv) => s + (avail[lv][t] || 0), 0)]));
    const perPrev = Object.fromEntries(LISTEN.map(t => [t, [1, 2, 3, 4, 5, 6].reduce((s, lv) => s + (before[lv].n[t] || 0), 0)]));
    ok('[自選] 各新題型可出題數 > 0', NEW_TYPES.every(t => perType[t] > 0), JSON.stringify(perType));
    ok('[聽力] 自選可出題數：聽音辨義 28、聽音拼字 154 (v0.16.1 為 0)', perType.listening === 28 && perType['listen-spell'] === 154 && perPrev.listening === 0 && perPrev['listen-spell'] === 0,
      JSON.stringify({ cur: [perType.listening, perType['listen-spell']], prev: [perPrev.listening, perPrev['listen-spell']] }));

    // Phase 5.1 D2 正式授權後，自選中翻英、拼字也會出 D2 整級授權題 (仍只能是 Howard 授權清單內的題目)
    const allowed = new Set([...APPROVAL.map(x => x.questionId), ...APPROVAL2.map(x => x.questionId), ...MATCH4, ...APPROVAL_D2.map(x => x.questionId)]);
    for (const t of LISTEN) {
      await ev(p, () => { window.__spoken = []; });
      const r = await runCfg(p, { mode: 'custom', types: [t], size: 12, years: [1, 2, 3, 4, 5, 6] });
      const spoken = await ev(p, () => window.__spoken || []);
      const okIds = r.att && r.att.ids.every(q => allowed.has(q) && APPROVAL2.some(x => x.questionId === q));
      const heard = r.seen.length > 0 && r.seen.every(x => x.au && spoken.includes(x.au));
      ok(`[自選] ${t} 只出第二階段授權題、作答並計分 (全對)`, r.att && r.att.types.join() === t && r.att.n >= 4 && r.att.correct === r.att.n && okIds, JSON.stringify(r.error || { n: r.att.n, correct: r.att.correct, types: r.att.types }));
      ok(`[聽力] ${t} 每題播放的文字＝題目詞形 (攔截記錄，不是實機發音)`, heard, JSON.stringify(r.seen.slice(0, 3).map(x => [x.qid, x.au])) + ' ' + JSON.stringify(spoken.slice(0, 3)));
    }
    {
      const r = await runCfg(p, { mode: 'custom', types: ['listen-spell'], size: 4, years: [1, 2] }, { wrongFirst: true });
      ok('[判定] listen-spell 錯誤答案判為錯誤、正確答案判為正確', r.att && r.att.first === false && r.att.correct === r.att.n - 1, JSON.stringify(r.error || r.att));
    }
    for (const t of NEW_TYPES) {
      const r = await runCfg(p, { mode: 'custom', types: [t], size: 8, years: [1, 2, 3, 4, 5, 6] });
      const okIds = r.att && r.att.ids.every(q => q.startsWith('Q-') && (allowed.has(q) || !/D\d\d$/.test(q)));
      ok(`[自選] ${t} 只出該題型並計分 (全對)`, r.att && r.att.types.join() === t && r.att.n >= 4 && r.att.correct === r.att.n && okIds, JSON.stringify(r.error || { n: r.att.n, correct: r.att.correct, types: r.att.types }));
      if (t === 'matching') {
        const lo = r.seen.map(x => x.lo);
        const perm = x => Array.isArray(x) && x.length === 4 && [...x].sort().join() === '0,1,2,3';
        ok('[配對] 左欄英文 (leftOrder) 與右欄中文 (meaningOrder) 各自重排，作答以組別計分', lo.length >= 4 && lo.every(perm) && r.seen.every(x => perm(x.mo)) && lo.some(x => x.join() !== '0,1,2,3'),
          JSON.stringify(lo.slice(0, 4)));
      }
    }
    for (const t of ['spelling', 'cloze-typing']) {
      const r = await runCfg(p, { mode: 'custom', types: [t], size: 4, years: [1, 2] }, { wrongFirst: true });
      ok(`[判定] ${t} 錯誤答案判為錯誤、正確答案判為正確`, r.att && r.att.first === false && r.att.correct === r.att.n - 1, JSON.stringify(r.error || r.att));
    }
    const mix = await runCfg(p, { mode: 'mixed', size: 20, years: [1] });
    ok('[政策] Level 1 混合測驗不出新題型及聽力 Derived 題', mix.att && mix.att.n >= 10 && !mix.att.ids.some(q => /-(MC|WC|SP|CT|PO|LI|LS)D\d\d$/.test(q)), JSON.stringify(mix.att && mix.att.types));
    ok(`[頁面] v${CUR_VER} 沒有錯誤`, p.errs.length === 0, p.errs.slice(0, 5).join(' | '));
    const nAtt = await ev(p, async M => (await import(M + 'quiz/qstore.js')).allAttempts().length, M);
    const dump2 = await rawDump(p);

    /* ---------------- 版本回復 v0.16.2 → v0.16.1，再升級回 v0.16.2 ---------------- */
    await serve('prev');
    const w2 = await waitWaiting(p);
    if (w2) await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); r.waiting.postMessage({ type: 'SKIP_WAITING' }); });
    await p.waitForTimeout(1500);
    await p.goto(BASE); await booted(p); await controlled(p);
    p.errs.length = 0;
    await p.goto(BASE + '#/quiz'); await p.waitForTimeout(1500);
    const dump3 = await rawDump(p);
    const lost3 = diffDump(dump2, dump3);
    const nAtt3 = await ev(p, async M => (await import(M + 'quiz/qstore.js')).allAttempts().length, M);
    ok(`[回復] 回到 v${PREV_VER}：學習紀錄及聽力題作答紀錄逐筆保留、頁面無錯誤`, w2 && lost3.length === 0 && nAtt3 === nAtt && p.errs.length === 0, `${lost3.slice(0, 3).join('；')}／紀錄 ${nAtt}→${nAtt3}／${p.errs.slice(0, 2).join(' | ')}`);
    const fp3 = await ev(p, async M => { const b = await import(M + 'quiz/bank.js'); await b.loadBase(); return Object.keys((await (await fetch('data/quiz/index.json')).json()).fingerprints || {}).length; }, M);
    ok(`[回復] v${PREV_VER} 題庫索引只有 994 題 Derived (聽力題自動停止出題)`, fp3 === 994, String(fp3));
    await serve('cur');
    const w3 = await waitWaiting(p);
    if (w3) await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); r.waiting.postMessage({ type: 'SKIP_WAITING' }); });
    await p.waitForTimeout(1500);
    await p.goto(BASE); await booted(p); await controlled(p);
    const dump4 = await rawDump(p);
    const lost4 = diffDump(dump2, dump4);
    ok(`[回復] 再升級回 v${CUR_VER}：學習紀錄逐筆保留`, w3 && lost4.length === 0, lost4.slice(0, 3).join('；'));
    await ctx.close();
  } finally {
    await browser.close();
    if (server) server.kill();
  }
  const pass = results.filter(r => r.pass).length;
  console.log(`\n${pass}/${results.length} 通過`);
  if (args.out) writeFileSync(args.out, JSON.stringify({ suite: 'phase5-1b-stage2', pass, total: results.length, results }, null, 1) + '\n');
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); if (server) server.kill(); process.exit(1); });
