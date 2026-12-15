#!/usr/bin/env node
/* ==========================================================================
   Phase 5.1b Final 分階段開放 (第一階段：非聽力 990 題) 端對端測試 (Playwright Chromium)
   用法：node tests/e2e/phase5-1b-staged.mjs [--port 8796] [--out <結果 JSON>]

   網站副本 (只建在 /tmp/v6k-p51bs-<port>，repo 不會被修改)：
     cur   ：目前 repo 網站 (正式資料：Derived 只有 4 題授權配對)
     staged：暫存 content 副本「模擬」Howard 逐題授權 tests/phase5/fixtures/d1_rereview_final_approval_candidates.json 的 990 題
             (英翻中 190、中翻英 224、英文拼字 174、例句填空 183、詞性辨識 208、配對 11) 後重建 data 與 sw.js。
             只為驗證開放後的學生端行為，不代表 Howard 授權；暫存副本關閉審查紀錄要求 (正式授權須 --review-record)。
   測試：
     題數對帳：學生端 10,994 → 11,984 (Derived 4 → 994)；聽力題 0 題授權
     新題型只在自選題型：混合測驗、弱點測驗、學習計畫的題型與 cur 相同；原 4 題配對維持所有情境
     每個新題型 (6 種) 在自選測驗可出題、作答、計分，頁面無錯誤
     聽力題 (聽音辨義、聽音拼字) 沒有可出的 Derived 題目
     cur → staged 升級 (Service Worker 更新)：學習紀錄逐筆保留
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
const APPROVAL = readJSON(join(ROOT, 'tests', 'phase5', 'fixtures', 'd1_rereview_final_approval_candidates.json')).candidates;
const MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01'];
const NEW_TYPES = ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'pos-choice', 'matching'];

function prepare() {
  rmSync(TMP, { recursive: true, force: true }); mkdirSync(TMP, { recursive: true });
  const cur = join(TMP, 'cur');
  mkdirSync(cur, { recursive: true });
  execSync(`tar -C "${ROOT}" --exclude=.git --exclude=content --exclude=tests --exclude=node_modules --exclude=docs -cf - . | tar -C "${cur}" -xf -`);
  execSync(`tar -C "${ROOT}" -cf - content | tar -C "${TMP}" -xf -`);
  const rp = join(TMP, 'content', 'quiz-rules.json');
  const rd = readJSON(rp); rd.authorizationPolicy.requireReviewRecord = false; writeFileSync(rp, JSON.stringify(rd, null, 2) + '\n');
  execFileSync('python3', [join(ROOT, 'tools', 'authorize_rules.py'), '--content', join(TMP, 'content'), '--by', 'Howard Chang', '--questions',
    ...APPROVAL.map(x => x.questionId), '--note', 'E2E 暫存副本模擬 (不是正式授權)'], { stdio: 'ignore' });
  const st = join(TMP, 'staged');
  cpSync(cur, st, { recursive: true });
  rmSync(join(st, 'data'), { recursive: true, force: true });
  execFileSync('python3', [join(ROOT, 'tools', 'build_data.py'), '--content', join(TMP, 'content'), '--out', join(st, 'data'), '--quiet'], { stdio: 'inherit' });
  cpSync(join(ROOT, 'data', 'changelog.json'), join(st, 'data', 'changelog.json'));
  mkdirSync(join(st, 'tools'), { recursive: true }); cpSync(join(ROOT, 'tools', 'build_offline.mjs'), join(st, 'tools', 'build_offline.mjs'));
  execSync(`node "${join(st, 'tools', 'build_offline.mjs')}"`, { stdio: 'ignore' });
  rmSync(join(st, 'tools'), { recursive: true, force: true });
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
const draftState = p => ev(p, async M => { const S = await import(M + 'quiz/qstore.js'); const d = S.peekDraft(); if (!d) return null; const q = d.questions[d.cur]; return { cur: d.cur, n: d.questions.length, type: q.type, qid: q.questionId, ci: q.correctIndex, ca: q.correctAnswer, mo: q.meaningOrder || null }; }, M);
async function answerAll(p) {
  const seen = [];
  for (let k = 0; k < 250; k++) {
    const st = await draftState(p);
    if (!st) break;
    if (!seen.some(x => x.cur === st.cur)) seen.push(st);
    if (st.type === 'matching') {
      for (let i = 0; i < 4; i++) { const slot = st.mo.indexOf(i); await p.click(`[data-mw="${i}"]`); await p.click(`[data-mm="${slot}"]`); }
    } else if (await p.locator('#qz-input').count()) await p.fill('#qz-input', st.ca);
    else await p.click(`[data-opt="${st.ci}"]`);
    await p.click('[data-qz="check"]');
    await p.waitForSelector('[data-qz="next"]', { timeout: 5000 });
    await p.click('[data-qz="next"]');
    await p.waitForTimeout(80);
    if (await ev(p, async M => !(await import(M + 'quiz/qstore.js')).peekDraft(), M)) break;
  }
  await p.waitForTimeout(500);
  const att = await ev(p, async M => { const S = await import(M + 'quiz/qstore.js'); const a = S.allAttempts()[0]; return a ? { id: a.attemptId, n: a.questions.length, correct: a.graded.filter(g => g.correct).length, types: [...new Set(a.questions.map(q => q.type))], ids: a.questions.map(q => q.questionId) } : null; }, M);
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
  return { mixed: B.typesFor(cfg, avail), weakness: B.typesFor({ ...cfg, mode: 'weakness' }, avail), plan: B.typesFor(cfg, avail, 'plan'), n };
}, { M, level });

(async () => {
  prepare();
  const ixCur = readJSON(join(TMP, 'cur', 'data', 'quiz', 'index.json'));
  const ixSt = readJSON(join(TMP, 'staged', 'data', 'quiz', 'index.json'));
  const sum = ix => Object.values(ix.counts).reduce((a, b) => a + b, 0);
  ok('[對帳] cur 學生端題數 10,994 (Derived 4)', sum(ixCur) === 10994 && Object.keys(ixCur.fingerprints || {}).length === 4, `${sum(ixCur)}／指紋 ${Object.keys(ixCur.fingerprints || {}).length}`);
  ok('[對帳] 第一階段學生端題數 11,984 (10,994＋990；Derived 994)', sum(ixSt) === 11984 && Object.keys(ixSt.fingerprints || {}).length === 994, `${sum(ixSt)}／指紋 ${Object.keys(ixSt.fingerprints || {}).length}`);
  const fp = Object.keys(ixSt.fingerprints || {});
  ok('[對帳] 授權題目＝990 題核准清單＋原 4 題配對 (不含聽力)', fp.length === 994 && APPROVAL.every(x => ixSt.fingerprints[x.questionId]) && MATCH4.every(q => ixSt.fingerprints[q]) && !fp.some(q => /-(LI|LS)D\d\d$/.test(q)));
  ok('[政策] 新配對只在自選；原 4 題配對維持所有情境', JSON.stringify(ixSt.typePolicy.matching.allContextsQuestionIds) === JSON.stringify(MATCH4) && ixSt.typePolicy.matching.mixed === false);
  const browser = await chromium.launch();
  try {
    await serve('cur');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await newPage(ctx);
    await p.goto(BASE); await booted(p); await controlled(p);
    const before = {};
    for (const lv of [1, 2, 3, 4, 5, 6]) before[lv] = await typesInPage(p, lv);
    const base1 = await runCfg(p, { mode: 'custom', types: ['cloze-choice'], size: 5, years: [1] });
    ok('[cur] 既有題型測驗可完成', base1.att && base1.att.n === 5 && base1.att.correct === 5, JSON.stringify(base1.att && base1.att.types));
    const dump0 = await rawDump(p);

    /* ---------------- 升級到第一階段 (Service Worker 更新) ---------------- */
    await serve('staged');
    const w = await waitWaiting(p);
    ok('[升級] 偵測到新版 Service Worker', w);
    if (w) await ev(p, async () => { const r = await navigator.serviceWorker.getRegistration('./'); r.waiting.postMessage({ type: 'SKIP_WAITING' }); });
    await p.waitForTimeout(1500);
    await p.goto(BASE); await booted(p); await controlled(p);
    p.errs.length = 0;
    const dump1 = await rawDump(p);
    const lost = diffDump(dump0, dump1);
    ok('[升級] 學習紀錄 (IndexedDB／localStorage) 逐筆保留', lost.length === 0, lost.slice(0, 5).join('；'));

    let sameCtx = true; const diffs = [];
    const avail = {};
    for (const lv of [1, 2, 3, 4, 5, 6]) {
      const a = await typesInPage(p, lv);
      avail[lv] = a.n;
      for (const k of ['mixed', 'weakness', 'plan']) if (a[k].join() !== before[lv][k].join()) { sameCtx = false; diffs.push(`L${lv} ${k}: ${before[lv][k].join()} → ${a[k].join()}`); }
      if (NEW_TYPES.some(t => t !== 'matching' && a.mixed.includes(t))) { sameCtx = false; diffs.push(`L${lv} mixed 含新題型`); }
    }
    ok('[政策] 混合測驗、弱點測驗、學習計畫的題型與開放前相同 (新題型不自動納入)', sameCtx, diffs.join('；'));
    const perType = Object.fromEntries(NEW_TYPES.map(t => [t, [1, 2, 3, 4, 5, 6].reduce((s, lv) => s + (avail[lv][t] || 0), 0)]));
    ok('[自選] 各新題型可出題數 > 0', NEW_TYPES.every(t => perType[t] > 0), JSON.stringify(perType));
    ok('[聽力] 聽音辨義、聽音拼字沒有 Derived 題目可出 (實機語音驗收前不授權)', [1, 2, 3, 4, 5, 6].every(lv => !(avail[lv]['listen-spell'] > 0)) && [1, 2, 3, 4, 5, 6].every(lv => !(avail[lv].listening > 0) || before[lv].n.listening === avail[lv].listening),
      JSON.stringify([1, 2, 3, 4, 5, 6].map(lv => [avail[lv].listening || 0, avail[lv]['listen-spell'] || 0])));

    for (const t of NEW_TYPES) {
      const r = await runCfg(p, { mode: 'custom', types: [t], size: 8, years: [1, 2, 3, 4, 5, 6] });
      const okIds = r.att && r.att.ids.every(q => q.startsWith('Q-') && (APPROVAL.some(x => x.questionId === q) || MATCH4.includes(q) || !/D\d\d$/.test(q)));
      ok(`[自選] ${t} 只出該題型並計分 (全對)`, r.att && r.att.types.join() === t && r.att.n >= 4 && r.att.correct === r.att.n && okIds, JSON.stringify(r.error || { n: r.att.n, correct: r.att.correct, types: r.att.types }));
    }
    const mix = await runCfg(p, { mode: 'mixed', size: 20, years: [1] });
    ok('[政策] Level 1 混合測驗不出新題型 Derived 題', mix.att && mix.att.n >= 10 && !mix.att.ids.some(q => /-(MC|WC|SP|CT|PO)D\d\d$/.test(q)), JSON.stringify(mix.att && mix.att.types));
    ok('[頁面] 沒有錯誤', p.errs.length === 0, p.errs.slice(0, 5).join(' | '));
    await ctx.close();
  } finally {
    await browser.close();
    if (server) server.kill();
  }
  const pass = results.filter(r => r.pass).length;
  console.log(`\n${pass}/${results.length} 通過`);
  if (args.out) writeFileSync(args.out, JSON.stringify({ suite: 'phase5-1b-staged', pass, total: results.length, results }, null, 1) + '\n');
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); if (server) server.kill(); process.exit(1); });
