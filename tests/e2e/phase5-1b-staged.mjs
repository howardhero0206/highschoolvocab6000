#!/usr/bin/env node
/* ==========================================================================
   Phase 5.1b 第一階段正式開放 (v0.16.1：Howard 逐題授權非聽力 990 題) 端對端測試 (Playwright Chromium)
   用法：node tests/e2e/phase5-1b-staged.mjs [--port 8796] [--prev 03e7fa6] [--out <結果 JSON>]

   網站副本 (只建在 /tmp/v6k-p51bs-<port>，repo 不會被修改)：
     prev：上一個正式版本 v0.16.0 (main 03e7fa6，git archive；Derived 只有 4 題授權配對)
     cur ：目前 repo 網站 (正式資料：content/quiz-rules.json 已依 HOWARD_STAGE1_AUTHORIZATION.json 逐題授權 990 題)
   測試：
     題數對帳：學生端 10,994 → 11,984 (Authored 10,990＋Derived 994)；授權題目＝Howard 清單＋原 4 題配對；聽力 0 題
     新題型只在自選題型：混合測驗、弱點測驗、錯題重測、學習計畫的題型與 v0.16.0 相同；原 4 題配對維持所有情境
     每個新題型 (6 種) 在自選測驗可出題、作答、計分；配對題左右欄各自重排；拼字／填空錯誤答案判為錯誤
     聽力題 (聽音辨義、聽音拼字) 沒有可出的 Derived 題目
     v0.16.0 → v0.16.1 升級 (Service Worker 更新)：學習紀錄逐筆保留；Service Worker 與 data 版本一致
     版本回復：v0.16.1 → v0.16.0 (回復方案) 學習紀錄逐筆保留、頁面無錯誤；再升級回 v0.16.1 仍保留
   這是自動化測試紀錄，不能取代 Howard 實機驗收 (手機、桌機、深淺色、離線)。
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
const APPROVAL = AUTH.questions;
const PREV = String(args.prev || '03e7fa6');      // v0.16.0 (Phase 5.1a 正式版本)
const MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01'];
const NEW_TYPES = ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'pos-choice', 'matching'];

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
const draftState = p => ev(p, async M => { const S = await import(M + 'quiz/qstore.js'); const d = S.peekDraft(); if (!d) return null; const q = d.questions[d.cur]; return { cur: d.cur, n: d.questions.length, type: q.type, qid: q.questionId, ci: q.correctIndex, ca: q.correctAnswer, mo: q.meaningOrder || null, lo: q.leftOrder || null }; }, M);
async function answerAll(p, opt = {}) {
  const seen = [];
  for (let k = 0; k < 250; k++) {
    const st = await draftState(p);
    if (!st) break;
    if (!seen.some(x => x.cur === st.cur)) seen.push(st);
    if (st.type === 'matching') {
      for (let i = 0; i < 4; i++) { const slot = st.mo.indexOf(i); await p.click(`[data-mw="${i}"]`); await p.click(`[data-mm="${slot}"]`); }
    } else if (await p.locator('#qz-input').count()) await p.fill('#qz-input', opt.wrongFirst && st.cur === 0 ? 'zzzzq' : st.ca);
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
  ok('[對帳] v0.16.0 學生端題數 10,994 (Derived 4)', sum(ixPrev) === 10994 && Object.keys(ixPrev.fingerprints || {}).length === 4, `${sum(ixPrev)}／指紋 ${Object.keys(ixPrev.fingerprints || {}).length}`);
  ok('[對帳] v0.16.1 學生端題數 11,984 (Authored 10,990＋Derived 994)', sum(ixCur) === 11984 && Object.keys(ixCur.fingerprints || {}).length === 994
    && manCur.counts.approvedQuestions === 10990 && manCur.counts.derivedQuestions === 994, `${sum(ixCur)}／指紋 ${Object.keys(ixCur.fingerprints || {}).length}／${manCur.counts.approvedQuestions}＋${manCur.counts.derivedQuestions}`);
  const fp = Object.keys(ixCur.fingerprints || {});
  ok('[對帳] 授權題目＝Howard 逐題授權 990 題＋原 4 題配對 (不含聽力)', APPROVAL.length === 990 && fp.length === 994 && APPROVAL.every(x => ixCur.fingerprints[x.questionId]) && MATCH4.every(q => ixCur.fingerprints[q]) && !fp.some(q => /-(LI|LS)D\d\d$/.test(q)));
  ok('[對帳] 原 4 題配對指紋與 v0.16.0 相同', MATCH4.every(q => ixCur.fingerprints[q] === ixPrev.fingerprints[q]));
  ok('[政策] 新配對只在自選；原 4 題配對維持所有情境', JSON.stringify(ixCur.typePolicy.matching.allContextsQuestionIds) === JSON.stringify(MATCH4) && ixCur.typePolicy.matching.mixed === false && ixCur.typePolicy.matching.plan === false);
  ok('[政策] 六種新題型及聽力題型：只開放自選', [...NEW_TYPES, 'listening', 'listen-spell'].every(t => ixCur.typePolicy[t] && ixCur.typePolicy[t].custom === true && ixCur.typePolicy[t].mixed === false && ixCur.typePolicy[t].plan === false));
  const swSrc = readFileSync(join(TMP, 'cur', 'sw.js'), 'utf8');
  const site = readFileSync(join(TMP, 'cur', 'js', 'site.js'), 'utf8');
  const swVer = (swSrc.match(/const VERSION = '([^']+)'/) || [])[1];
  const siteVer = (site.match(/version:\s*'([^']+)'/) || [])[1];
  const clVer = readJSON(join(TMP, 'cur', 'data', 'changelog.json')).versions[0].version;
  ok('[版本] Service Worker、網站、changelog 版本一致 (0.16.1)', swVer === '0.16.1' && siteVer === '0.16.1' && clVer === '0.16.1', `${swVer}／${siteVer}／${clVer}`);
  const browser = await chromium.launch();
  try {
    await serve('prev');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await newPage(ctx);
    await p.goto(BASE); await booted(p); await controlled(p);
    const before = {};
    for (const lv of [1, 2, 3, 4, 5, 6]) before[lv] = await typesInPage(p, lv);
    const base1 = await runCfg(p, { mode: 'custom', types: ['cloze-choice'], size: 5, years: [1] });
    ok('[v0.16.0] 既有題型測驗可完成', base1.att && base1.att.n === 5 && base1.att.correct === 5, JSON.stringify(base1.att && base1.att.types));
    const dump0 = await rawDump(p);

    /* ---------------- 升級到 v0.16.1 (Service Worker 更新) ---------------- */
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
    ok('[版本] 啟用中的快取為 v0.16.1 build', ver.some(k => k.includes('0.16.1')), ver.join(', '));

    let sameCtx = true; const diffs = [];
    const avail = {};
    for (const lv of [1, 2, 3, 4, 5, 6]) {
      const a = await typesInPage(p, lv);
      avail[lv] = a.n;
      for (const k of ['mixed', 'weakness', 'retest', 'plan']) if (a[k].join() !== before[lv][k].join()) { sameCtx = false; diffs.push(`L${lv} ${k}: ${before[lv][k].join()} → ${a[k].join()}`); }
      if (NEW_TYPES.some(t => t !== 'matching' && (a.mixed.includes(t) || a.weakness.includes(t) || a.retest.includes(t) || a.plan.includes(t)))) { sameCtx = false; diffs.push(`L${lv} 非自選情境含新題型`); }
    }
    ok('[政策] 混合測驗、弱點測驗、錯題重測、學習計畫的題型與 v0.16.0 相同 (新題型不納入)', sameCtx, diffs.join('；'));
    const perType = Object.fromEntries(NEW_TYPES.map(t => [t, [1, 2, 3, 4, 5, 6].reduce((s, lv) => s + (avail[lv][t] || 0), 0)]));
    ok('[自選] 各新題型可出題數 > 0', NEW_TYPES.every(t => perType[t] > 0), JSON.stringify(perType));
    ok('[聽力] 聽音辨義、聽音拼字沒有 Derived 題目可出 (實機語音驗收前不授權)', [1, 2, 3, 4, 5, 6].every(lv => !(avail[lv]['listen-spell'] > 0)) && [1, 2, 3, 4, 5, 6].every(lv => !(avail[lv].listening > 0) || before[lv].n.listening === avail[lv].listening),
      JSON.stringify([1, 2, 3, 4, 5, 6].map(lv => [avail[lv].listening || 0, avail[lv]['listen-spell'] || 0])));

    const allowed = new Set([...APPROVAL.map(x => x.questionId), ...MATCH4]);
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
    ok('[政策] Level 1 混合測驗不出新題型 Derived 題', mix.att && mix.att.n >= 10 && !mix.att.ids.some(q => /-(MC|WC|SP|CT|PO)D\d\d$/.test(q)), JSON.stringify(mix.att && mix.att.types));
    ok('[頁面] v0.16.1 沒有錯誤', p.errs.length === 0, p.errs.slice(0, 5).join(' | '));
    const nAtt = await ev(p, async M => (await import(M + 'quiz/qstore.js')).allAttempts().length, M);
    const dump2 = await rawDump(p);

    /* ---------------- 版本回復 v0.16.1 → v0.16.0，再升級回 v0.16.1 ---------------- */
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
    ok('[回復] 回到 v0.16.0：學習紀錄及新題型作答紀錄逐筆保留、頁面無錯誤', w2 && lost3.length === 0 && nAtt3 === nAtt && p.errs.length === 0, `${lost3.slice(0, 3).join('；')}／紀錄 ${nAtt}→${nAtt3}／${p.errs.slice(0, 2).join(' | ')}`);
    const fp3 = await ev(p, async M => { const b = await import(M + 'quiz/bank.js'); await b.loadBase(); return Object.keys((await (await fetch('data/quiz/index.json')).json()).fingerprints || {}).length; }, M);
    ok('[回復] v0.16.0 題庫索引只有原 4 題 Derived (新題目自動停止出題)', fp3 === 4, String(fp3));
    await serve('cur');
    const w3 = await waitWaiting(p);
    if (w3) await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); r.waiting.postMessage({ type: 'SKIP_WAITING' }); });
    await p.waitForTimeout(1500);
    await p.goto(BASE); await booted(p); await controlled(p);
    const dump4 = await rawDump(p);
    const lost4 = diffDump(dump2, dump4);
    ok('[回復] 再升級回 v0.16.1：學習紀錄逐筆保留', w3 && lost4.length === 0, lost4.slice(0, 3).join('；'));
    await ctx.close();
  } finally {
    await browser.close();
    if (server) server.kill();
  }
  const pass = results.filter(r => r.pass).length;
  console.log(`\n${pass}/${results.length} 通過`);
  if (args.out) writeFileSync(args.out, JSON.stringify({ suite: 'phase5-1b-stage1', pass, total: results.length, results }, null, 1) + '\n');
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); if (server) server.kill(); process.exit(1); });
