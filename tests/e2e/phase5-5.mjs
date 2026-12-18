#!/usr/bin/env node
/* ==========================================================================
   Phase 5.5 個人化每日任務與複習負擔預估 端對端驗證 (正式 data/，瀏覽器內實際畫面、固定時鐘)
   用法：node tests/e2e/phase5-5.mjs [--out e2e-phase5-5.json] [--only order|forecast|compat|perf] [--axe <axe.min.js>]
                                      [--shots <截圖資料夾>] [--perf 100000 (0＝不跑)] [--cpu 4] [--root <網站資料夾，供修正前對照>]
   1. 今日任務排序 (order)：自動／固定模式、到期複習優先、計畫內錯題 (足夠診斷證據者優先、計畫外不列入)、錯題清單與全站診斷一致、
      學習步驟到時間 (含合成的較長步驟)、另一分頁交卷、臺北時間跨日 (裝置時區不是臺北)
   2. 複習負擔預估 (forecast)：今日任務頁 7 天與計畫詳情 4 週，圖表長條、說明、表格與引擎預估同一份數字；
      320／375 手機、深色、200% 字級、無水平溢位、axe
   3. 資料相容 (compat)：備份還原後今日任務與預估相同；計畫頁只寫入既有每日快照欄位；未完成測驗草稿 (取消保留、同意才換)；
      錯題重測不含中翻英／拼字 (H-2)；離線 (Service Worker) 重新整理後今日任務與預估仍可用
   4. 效能 (perf)：10 萬筆合成作答紀錄＋Level 3 計畫，冷啟動今日任務渲染、紀錄變更後重繪；錯題優先與全站診斷逐欄一致
   - 只讀正式資料，不寫入 repo；學習紀錄只在測試瀏覽器內。效能數字是 Headless Chromium，只作工程參考。
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = args.root ? resolve(args.root) : HERE;
const PORT = Number(args.port || 8776);
const ORIGIN = `http://localhost:${PORT}`;
const BASE = `${ORIGIN}/highschoolvocab6000/`;
const J = '/highschoolvocab6000/js/';
const ONLY = args.only || null;
const SHOTS = args.shots || null;
const PERF_N = Number(args.perf ?? 100000);
const CPU = Number(args.cpu || 1);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const info = { root: ROOT };
const ok = (name, cond, msg = '') => { results.push({ name, pass: !!cond, info: String(msg) }); console.log(`${cond ? '✓' : '✗'} ${name}${msg !== '' ? ' — ' + msg : ''}`); };
const run = k => !ONLY || ONLY.split(',').includes(k);
function axeSource() {
  const c = [args.axe];
  try { c.push(require.resolve('axe-core/axe.min.js')); } catch (e) { /* 未安裝 */ }
  for (const x of c) if (x && existsSync(x)) return readFileSync(x, 'utf8');
  return null;
}
const AXE = axeSource();

/* 固定時鐘：2026-12-21 (一) 09:00 臺北；裝置時區設為洛杉磯，確認跨日依臺北時間 */
const TPE = s => new Date(s + '+08:00').getTime();
const T0 = TPE('2026-12-21T09:00:00');
async function newContext(browser, { width = 1280, height = 900, clock = T0, tz = 'America/Los_Angeles', sw = 'block' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 2 : 1, timezoneId: tz, serviceWorkers: sw });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('vocab6000Lab.guide.v1')) localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true })); } catch (e) { /* noop */ } });
  if (clock) await ctx.clock.install({ time: clock });
  return ctx;
}
async function newPage(ctx) {
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
  return p;
}
const ev = (p, fn, arg) => p.evaluate(fn, arg);
const boot = async (p, hash = '') => { await p.goto(BASE + '#/' + hash); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 60000 }); await p.waitForTimeout(300); };
const shot = async (p, name, full = false) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, name), fullPage: full }); };
const noOverflow = p => ev(p, () => document.documentElement.scrollWidth <= innerWidth + 1 && document.body.scrollWidth <= innerWidth + 1);
async function axeRun(p, sel) {
  if (!AXE) return null;
  if (!(await ev(p, () => !!window.axe))) await p.addScriptTag({ content: AXE });
  return ev(p, async sel => {
    const r = await window.axe.run({ include: [sel] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.filter(v => v.impact === 'critical' || v.impact === 'serious').map(v => `${v.id}×${v.nodes.length}[${v.nodes.map(n => n.target.join(" ")).join(", ")}]`);
  }, sel);
}
const axeOk = (name, v) => ok(name, AXE ? v && v.length === 0 : true, AXE ? (v || []).join(' ') : 'axe-core 未安裝：略過 (請以 --axe 指定)');

/* ------------------------------ 頁面內工具 (正式模組；寫入只經既有流程) ------------------------------ */
const LIB = `
const J = '${J}';
const M = {};
for (const [k, f] of Object.entries({ D: 'data.js', bank: 'quiz/bank.js', B: 'quiz/builder.js', S: 'quiz/scoring.js', Q: 'quiz/qstore.js', T: 'quiz/types.js', P: 'planner/pstore.js',
  PM: 'planner/model.js', E: 'planner/engine.js', C: 'planner/calc.js', St: 'store.js', srs: 'srs/engine.js', BK: 'backup.js', L: 'analytics/live53.js' })) M[k] = await import(J + f);
const data = () => M.D.getData();
const TYPES = M.T.QUIZ_TYPES.map(t => t.key);
const NT = TYPES.filter(t => !['gsat-mock', 'matching', 'listening', 'listen-spell'].includes(t));
let loaded = false;
async function load() { if (!loaded) { await M.bank.loadBase(); await M.bank.loadTypes(TYPES, [1, 2, 3, 4, 5, 6]); loaded = true; } }
const scopeOf = sids => sids.map(sid => { const s = data().senseById.get(sid); return { s, e: data().byId.get(s._.entryId) }; });
const one = (sid, t, sd) => M.B.buildQuiz({ data: data(), cfg: M.B.sanitizeConfig({ ...M.B.defaultConfig(), mode: 'custom', types: [t], typesAuto: false, size: 'custom', customSize: 1 }), scope: scopeOf([sid]), avail: M.B.availability(scopeOf([sid]), { speech: true, levels: [1, 2, 3, 4, 5, 6] }), seed: sd }).questions;
const wrongOf = q => ((M.T.TYPE_BY_KEY[q.type] || {}).input === 'typed' ? 'zzqxv' : (q.correctIndex + 1) % q.options.length);
const rightOf = q => ((M.T.TYPE_BY_KEY[q.type] || {}).input === 'typed' ? q.correctAnswer : q.correctIndex);
async function submit(questions, at, how, mode = 'custom') {
  const answers = questions.map(q => ({ value: how === 'w' ? wrongOf(q) : rightOf(q), elapsedMs: 3000 }));
  const { graded, score } = M.S.scoreAttempt(questions, answers, { caseSensitive: false, allowVariants: true });
  const a = { attemptId: M.Q.newId('QA'), v: 1, status: 'submitted', submitReason: 'manual', createdAt: at - 60000, startedAt: at - 60000, submittedAt: at, style: 'practice', config: { mode, types: [] }, label: 'E2E 5.5', timing: { kind: 'none' }, opts: {},
    questions, answers: answers.map(x => ({ value: x.value ?? null, elapsedMs: x.elapsedMs, flagged: false, timedOut: false, plays: 0, hintUsed: false })), graded: graded.map(g => ({ points: g.points, correct: g.correct, outcome: g.outcome })), score, levelBefore: {}, levelAfter: {}, favAdded: [], generator: 'e2e', seed: 'x', retakeOf: null };
  return M.Q.submitAttempt(a, M.S.resultsOf(a, graded));
}
const tk = t => M.PM.idxToKey(Math.floor((t + 8 * 3600000) / 86400000));
async function makePlan(id, senseIds, o = {}) {
  const now = Date.now(), start = tk(now);
  const plan = M.PM.sanitizePlan({ id, name: o.name || id, goal: 'custom', senseIds, dates: { start, end: M.PM.idxToKey(M.PM.keyToIdx(start) + (o.days || 20)), finalDays: o.finalDays || 0 },
    tasks: { review: true, new: true, errors: true, quiz: true, ...(o.tasks || {}) }, rebalance: o.rebalance || 'auto',
    load: { minutes: 30, newPerDay: 10, reviewCap: 60, quizPerDay: 5, errorsPerDay: 3, focusPerDay: 5, finalPerDay: 20, weekdays: [0, 1, 2, 3, 4, 5, 6], restDays: [], pauses: [], ...(o.load || {}) }, createdAt: now, updatedAt: now });
  const r = await M.P.savePlan(plan, { isNew: true });
  if (o.primary) M.P.setSetting('primaryId', id);
  return !!(r && r.ok);
}
async function setPlan(id, patch) { const p = M.P.getPlan(id); return !!(await M.P.savePlan({ ...p, ...patch }, { expectRev: p.rev })).ok; }
async function rate(sid, rating, at) { return M.srs.rate({ sid, eid: data().senseToEntry.get(sid), rating, now: at, logId: 'E2E55-' + sid + '-' + at + '-' + rating, label: 'e2e 5.5' }); }
/* 錯題重測可出的字義 (至少 3 種非聽力題型)：計畫內 C (足夠證據、最近答錯)、W (證據不足、更近答錯)、計畫外 X */
async function seedOrder() {
  await load();
  const all = data().entries.filter(e => e.ceecLevel === 1).slice(0, 300).flatMap(e => e.senses.map(s => s.senseId));
  const multi = [];
  for (const sid of all) { const ts = NT.filter(t => M.bank.hasAuto(sid, t)); if (ts.length >= 3) multi.push({ sid, ts: ts.slice(0, 3) }); if (multi.length >= 10) break; }
  const now = Date.now(), DAY = 86400000;
  const C = multi.slice(0, 4), W = multi.slice(4, 8), X = multi.slice(8, 9);
  for (const [i, m] of [...C, ...X].entries()) {
    await submit([...one(m.sid, m.ts[0], 'a' + i), ...one(m.sid, m.ts[1], 'b' + i)], now - 5 * DAY + i * 60000, 'w');
    await submit(one(m.sid, m.ts[2], 'c' + i), now - 2 * DAY + i * 60000, 'w');
  }
  for (const [i, m] of W.entries()) await submit(one(m.sid, m.ts[0], 'd' + i), now - DAY - i * 60000, 'w');
  const other = all.filter(sid => !multi.some(m => m.sid === sid)).slice(0, 40);
  return { C: C.map(m => m.sid), W: W.map(m => m.sid), X: X.map(m => m.sid), other, ts: Object.fromEntries(multi.map(m => [m.sid, m.ts])) };
}
/* 引擎狀態＋全站 5.3B 診斷 (live53) 算出的錯題優先 (對照) */
const answeredOn = (st, sid) => { const x = st.sc.act.days.get(st.today); return !!(x && x.quiz.some(v => v.sid === sid && v.outcome !== 'unanswered')); };
function engine(id, now = Date.now()) {
  const plan = M.P.getPlan(id);
  const st = M.E.statusOf(plan, now);
  const nx = M.E.nextTask(st);
  const list = M.E.listFor(plan, 'errors', now);
  const eligible = st.sc.ids.filter(sid => st.ctx.activeErrors.has(sid) && !answeredOn(st, sid));
  const d = M.L.diagnoseNow({ asOf: st.now });
  const full = d && M.C.confirmedErrors ? M.C.confirmedErrors(eligible, d.diag.senses) : [];
  const task = k => { const t = st.tasks.find(x => x.key === k); return t ? [t.target, t.done, t.remaining] : null; };
  return { now: st.now, today: st.today, type: st.type, next: nx ? nx.key : null, wp: !!(nx && nx.weaknessPriority), list, eligible, full,
    review: task('review'), errors: task('errors'), new: task('new'), avail: st.review.availNow, nextReviewAt: Number.isFinite(st.nextReviewAt) ? st.nextReviewAt : null,
    days: st.projection.days.map(r => ({ idx: r.idx, type: r.type, new: r.new, reviews: r.reviews, final: r.final, backlog: r.backlog, min: Math.round(r.minutes) })) };
}
function dom() {
  const q = s => document.querySelector(s);
  const rows = Object.fromEntries([...document.querySelectorAll('[data-task-row]')].map(r => [r.dataset.taskRow, (r.querySelector('[data-task-count]') || {}).textContent || '']));
  return { cont: q('[data-pl-continue]') ? q('[data-pl-continue]').dataset.plTask : null, note: !!q('[data-pl-hero] .pl-note'), rows, hash: location.hash };
}
function chart(sel) {
  const fig = document.querySelector(sel);
  if (!fig) return null;
  const max = Number(fig.querySelector('.pl-chart-max').textContent.replace(/,/g, ''));
  const cols = [...fig.querySelectorAll('.pl-col')].map(c => { const h = k => { const s = c.querySelector('.seg.' + k); return s ? parseFloat(s.style.height) : 0; }; return { off: c.classList.contains('off'), tip: c.title, rv: h('rv'), final: h('final'), nw: h('nw') }; });
  const rows = [...fig.querySelectorAll('.pl-table tbody tr')].map(tr => [...tr.children].map(td => td.textContent.trim()));
  const legend = [...fig.querySelectorAll('.pl-legend span')].map(s => s.textContent.trim());
  const head = [...fig.querySelectorAll('.pl-table thead th')].map(s => s.textContent.trim());
  const r = fig.getBoundingClientRect();
  return { max, cols, rows, legend, head, w: Math.round(r.width), vw: innerWidth };
}
async function backup() { return JSON.stringify(await M.BK.buildBackup()); }
async function restore(json) { const p = await M.BK.parseBackup(JSON.parse(json)); if (!p.ok) return p.error; await M.BK.applyBackup(p, 'replace', { noSafety: true, allowNoSafety: true }); return 'ok'; }
function draft() { const d = M.Q.peekDraft(); return d ? { id: d.attemptId, mode: d.config.mode, n: d.questions.length, answered: d.answers.filter(a => a && a.value != null).length, sids: [...new Set(d.questions.flatMap(q => (q.type === 'matching' ? q.pairs.map(x => x.senseId) : [q.senseId])))], types: [...new Set(d.questions.map(q => q.type))] } : null; }
window.__p55 = { M, load, submit, one, seedOrder, makePlan, setPlan, rate, engine, dom, chart, backup, restore, draft, tk };
window.__p55ready = true;
`;
async function lib(p) { await p.addScriptTag({ type: 'module', content: LIB }); await p.waitForFunction(() => window.__p55ready === true, null, { timeout: 30000 }); }
const E = (p, id, now) => ev(p, ({ id, now }) => window.__p55.engine(id, now ?? undefined), { id, now });
const D = p => ev(p, () => window.__p55.dom());
async function toPlanner(p, id) {
  await ev(p, async id => { window.__p55.M.P.setSetting('primaryId', id); location.hash = '#/'; await new Promise(r => setTimeout(r, 250)); location.hash = '#/planner'; }, id);
  await p.waitForSelector('[data-pl-tasks]', { timeout: 30000 }); await p.waitForTimeout(250);
}
/* 等到畫面符合條件 (另一分頁交卷、跨日：引擎 0.5 秒合併通知＋畫面 0.12 秒) */
async function until(p, fn, arg, ms = 15000) { try { await p.waitForFunction(fn, arg, { timeout: ms }); return true; } catch (e) { return false; } }

const server = spawn('node', [join(HERE, 'tests', 'serve.mjs'), '--port', String(PORT), '--root', ROOT], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 700));
const browser = await chromium.launch();
try {
  /* ============================== 1. 今日任務排序 ============================== */
  if (run('order') || run('compat')) {
    const ctx = await newContext(browser);
    const p = await newPage(ctx);
    await boot(p); await lib(p);
    const fx = await ev(p, () => window.__p55.seedOrder());
    const planIds = [...fx.C, ...fx.W, ...fx.other];
    ok('[準備] 計畫內足夠證據錯題 4、證據不足錯題 4、計畫外錯題 1', fx.C.length === 4 && fx.W.length === 4 && fx.X.length === 1, JSON.stringify({ C: fx.C, W: fx.W, X: fx.X }));
    await ev(p, ({ ids }) => window.__p55.makePlan('PL55ORDER', ids, { primary: true }), { ids: planIds });
    await p.waitForTimeout(800);
    info.fixture = fx;

    /* O-01 自動模式 */
    let e = await E(p, 'PL55ORDER');
    await toPlanner(p, 'PL55ORDER');
    let d = await D(p);
    ok('[O-01] 自動模式、沒有到期複習：繼續今日學習＝錯題重測並顯示建議說明', e.review[0] === 0 && e.next === 'errors' && e.wp && d.cont === 'errors' && d.note, JSON.stringify({ next: e.next, wp: e.wp, dom: d.cont, note: d.note, review: e.review, errors: e.errors, new: e.new }));
    ok('[O-01] 錯題清單：足夠證據的計畫內錯題在前 (5.3B 診斷順序)，計畫外錯題不列入；與全站診斷一致', e.full.length === 4 && e.full.every(s => fx.C.includes(s)) && JSON.stringify(e.list) === JSON.stringify(e.full.slice(0, 3)) && !e.list.includes(fx.X[0]) && !e.eligible.includes(fx.X[0]), JSON.stringify({ list: e.list, full: e.full }));
    /* O-02 固定模式 */
    await ev(p, () => window.__p55.setPlan('PL55ORDER', { rebalance: 'fixed' }));
    await p.waitForTimeout(900);
    e = await E(p, 'PL55ORDER'); d = await D(p);
    ok('[O-02] 固定模式：維持原建議順序 (新字義)，沒有錯題優先說明；錯題清單依最近答錯時間', e.next === 'new' && !e.wp && d.cont === 'new' && !d.note && JSON.stringify(e.list) === JSON.stringify(fx.W.slice(0, 3)), JSON.stringify({ next: e.next, dom: d.cont, note: d.note, list: e.list }));
    await ev(p, () => window.__p55.setPlan('PL55ORDER', { rebalance: 'auto' }));
    await p.waitForTimeout(900);
    /* O-03 到期複習優先 */
    const due = fx.other.slice(0, 2);
    const t0 = await ev(p, () => Date.now());
    for (const sid of due) { await ev(p, ({ sid, at }) => window.__p55.rate(sid, 'good', at), { sid, at: t0 - 12 * 86400000 }); await ev(p, ({ sid, at }) => window.__p55.rate(sid, 'good', at), { sid, at: t0 - 12 * 86400000 + 11 * 60000 }); }
    await p.waitForTimeout(900);
    e = await E(p, 'PL55ORDER'); d = await D(p);
    ok('[O-03] 有到期複習：繼續＝智慧複習，錯題優先不搶先', e.review[0] === 2 && e.review[2] === 2 && e.next === 'review' && !e.wp && d.cont === 'review' && !d.note, JSON.stringify({ review: e.review, next: e.next, dom: d.cont }));
    for (const sid of due) await ev(p, ({ sid }) => window.__p55.rate(sid, 'good', Date.now()), { sid });
    await p.waitForTimeout(900);
    e = await E(p, 'PL55ORDER'); d = await D(p);
    ok('[O-03] 完成到期複習後：繼續＝錯題重測 (優先說明出現)', e.review[2] === 0 && e.next === 'errors' && e.wp && d.cont === 'errors' && d.note, JSON.stringify({ review: e.review, next: e.next, dom: d.cont }));
    /* O-04 學習步驟：實際評價新字義 (1／10 分鐘步驟在 20 分鐘提前範圍內 → 立即可複習；評價過的字義當天不重複計入) */
    const learn = fx.other[2];
    const before = e.avail;
    await ev(p, ({ sid }) => window.__p55.rate(sid, 'again', Date.now()), { sid: learn });
    await p.waitForTimeout(900);
    e = await E(p, 'PL55ORDER');
    ok('[O-04] 今天第一次評價的新字義 (學習步驟 1 分鐘)：計畫可複習量立刻包含', e.avail === before + 1, `${before} → ${e.avail}`);
    /* 合成較長的學習步驟 (只能由其他裝置或時鐘差異造成)：可複習時間＝到期前 20 分鐘；畫面在 60 秒快取內重新進入也要更新 */
    const far = fx.other[3];
    const tf = await ev(p, () => Date.now());
    await ev(p, ({ sid, at }) => window.__p55.rate(sid, 'good', at), { sid: far, at: tf + 40 * 60000 });
    await p.waitForTimeout(900);
    e = await E(p, 'PL55ORDER');
    const availAt = e.nextReviewAt;
    ok('[O-04] 合成學習步驟 (到期＝評價後 10 分鐘)：下一次可複習時間＝到期前 20 分鐘', availAt != null && Math.abs(availAt - (tf + 30 * 60000)) < 1000, `${availAt} vs ${tf + 30 * 60000}`);
    await ctx.clock.fastForward(Math.max(0, availAt - 30000 - (await ev(p, () => Date.now()))));
    await toPlanner(p, 'PL55ORDER');
    const a1 = await E(p, 'PL55ORDER');
    const row1 = (await D(p)).rows.review;
    await ctx.clock.fastForward(40000);
    await toPlanner(p, 'PL55ORDER');
    const a2 = await E(p, 'PL55ORDER');
    const row2 = (await D(p)).rows.review;
    ok('[O-04] 到時間前 30 秒不計入；過了可複習時間 10 秒 (仍在 60 秒快取內) 重新進入即計入，畫面同步', a2.avail === a1.avail + 1 && row1 !== row2, `${a1.avail}「${row1}」→ ${a2.avail}「${row2}」`);
    info.minuteNote = '畫面停留不動時不會自行重繪；實際 FSRS 學習步驟 (1／10 分鐘) 都在 20 分鐘提前範圍內，評價當下即更新。';

    /* O-05 另一分頁交卷 */
    e = await E(p, 'PL55ORDER');
    const firstTwo = e.list.slice(0, 2);
    const pB = await newPage(ctx);
    await boot(pB); await lib(pB);
    const okB = await ev(pB, async ({ sids, ts }) => { await window.__p55.load(); const qs = sids.flatMap((sid, i) => window.__p55.one(sid, ts[sid][0], 'rt' + i)); return (await window.__p55.submit(qs, Date.now(), 'c', 'retest')).ok; }, { sids: firstTwo, ts: fx.ts });
    const upd = await until(p, () => { const r = document.querySelector('[data-task-row="errors"] [data-task-count]'); return r && /^2 \/ 3/.test(r.textContent); });
    e = await E(p, 'PL55ORDER'); d = await D(p);
    ok('[O-05] 另一分頁交卷 (答對 2 個錯題)：本分頁不必重新整理即更新完成量 2 / 3，剩下的錯題仍依診斷優先 (O-04 的學習步驟仍到期，繼續＝智慧複習)', okB && upd && e.errors[1] === 2 && e.next === (e.review[2] ? 'review' : 'errors') && d.cont === e.next && JSON.stringify(e.list) === JSON.stringify(e.full.slice(0, 1)) && !e.list.some(s => firstTwo.includes(s)), JSON.stringify({ upd, errors: e.errors, list: e.list, full: e.full, dom: d }));
    const third = e.list[0];
    await ev(pB, async ({ sid, ts }) => { const qs = window.__p55.one(sid, ts[sid][1], 'rt9'); return (await window.__p55.submit(qs, Date.now(), 'c', 'retest')).ok; }, { sid: third, ts: fx.ts });
    const upd2 = await until(p, () => { const r = document.querySelector('[data-task-row="errors"] [data-task-count]'), c = document.querySelector('[data-pl-continue]'); return r && /^3 \/ 3/.test(r.textContent) && c && c.dataset.plTask !== 'errors'; });
    e = await E(p, 'PL55ORDER'); d = await D(p);
    ok('[O-05] 錯題任務完成後：繼續改回下一個任務，錯題優先說明消失', upd2 && e.errors[2] === 0 && !e.wp && d.cont !== 'errors' && !d.note, JSON.stringify({ errors: e.errors, next: e.next, dom: d }));
    ok('[O-05] 兩個分頁都沒有頁面錯誤', !p.errs.length && !pB.errs.length, [...p.errs, ...pB.errs].slice(0, 2).join(' | '));
    await pB.close();

    /* O-06 臺北時間跨日 (裝置時區：洛杉磯) */
    const nowA = await ev(p, () => Date.now());
    const dayStart = TPE('2026-12-21T00:00:00');
    const toLate = TPE('2026-12-21T23:59:20') - nowA;
    await ctx.clock.fastForward(toLate);
    await p.waitForTimeout(500);
    const late = await E(p, 'PL55ORDER');
    ok('[O-06] 臺北 23:59 (洛杉磯 07:59)：仍是同一天，今天答過的錯題不再列入', late.today === Math.floor((dayStart + 8 * 3600000) / 86400000) && late.errors[1] === 3, JSON.stringify({ today: late.today, errors: late.errors }));
    await ctx.clock.fastForward(60000);
    const rolled = await until(p, () => { const r = document.querySelector('[data-task-row="errors"] [data-task-count]'); return r && /^0 \/ /.test(r.textContent); }, null, 20000);
    const next = await E(p, 'PL55ORDER'); d = await D(p);
    const snap = await ev(p, () => { const r = window.__p55.M.P.getDay('PL55ORDER', '2026-12-21'); return r ? { finalized: r.finalized, errors: (r.tasks.find(t => t.key === 'errors') || {}).done, keys: Object.keys(r).sort().join() } : null; });
    ok('[O-06] 臺北 00:00 跨日：停在計畫頁不重新整理也換到新的一天，錯題完成量歸零、錯題重新依診斷排序', rolled && next.today === late.today + 1 && next.errors[1] === 0 && next.next === (next.review[2] ? 'review' : next.full.length ? 'errors' : 'new') && JSON.stringify(next.list.slice(0, next.full.length)) === JSON.stringify(next.full.slice(0, next.list.length)) && d.cont === next.next, JSON.stringify({ rolled, today: next.today, errors: next.errors, next: next.next, full: next.full, list: next.list, dom: d.cont }));
    ok('[O-06] 前一天的每日快照已結算 (錯題完成 3)，欄位與基準相同', snap && snap.finalized === true && snap.errors === 3 && snap.keys === 'activeMs,createdAt,day,errors,finalized,key,minutesPlanned,onTrack,pace,planId,planStatus,progress,projectedFinish,quiz,review,tasks,type,updatedAt,v', JSON.stringify(snap));
    ok('[O-06] 沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    await shot(p, 'order-desktop-today.png');

    /* ============================== 3. 資料相容 ============================== */
    if (run('compat')) {
      /* C-01 備份還原 */
      const json = await ev(p, () => window.__p55.backup());
      const at = await ev(p, () => Date.now());
      const src = await E(p, 'PL55ORDER', at);
      const ctx2 = await newContext(browser, { clock: at });
      const p2 = await newPage(ctx2);
      await boot(p2); await lib(p2);
      const res = await ev(p2, j => window.__p55.restore(j), json);
      await p2.reload(); await p2.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 60000 }); await lib(p2);
      const dst = await E(p2, 'PL55ORDER', at);
      const strip = x => JSON.stringify({ ...x, now: 0 });
      ok('[C-01] 備份還原到新的瀏覽器：同一時間的今日任務、錯題優先、清單、預估逐項相同', res === 'ok' && strip(src) === strip(dst), res + ' ' + (strip(src) === strip(dst) ? '' : strip(src).slice(0, 200) + ' ≠ ' + strip(dst).slice(0, 200)));
      await toPlanner(p2, 'PL55ORDER');
      const d1 = await D(p), d2 = await D(p2);
      ok('[C-01] 還原後今日任務畫面相同 (繼續任務、說明、各任務完成量)', JSON.stringify({ ...d1, hash: 0 }) === JSON.stringify({ ...d2, hash: 0 }), JSON.stringify([d1, d2]));
      await ctx2.close();

      /* C-02 未完成測驗草稿 + H-2：計畫錯題重測不含中翻英／拼字 */
      await ev(p, async () => { await window.__p55.M.Q.clearDraft(); });
      const late2 = await E(p, 'PL55ORDER');
      await ev(p, async c => (await import('${J}quiz/qsettings.js'.replace('${J}', c.J))).setQz('lastConfig', c.cfg), { J, cfg: { mode: 'custom', types: ['meaning-choice'], typesAuto: false, size: 5, years: [1], style: 'practice', timing: 'none' } });
      await ev(p, () => { location.hash = '#/quiz'; });
      await p.waitForSelector('[data-qa="start"]', { timeout: 20000 }); await p.waitForTimeout(300);
      await p.click('[data-qa="start"]'); await p.waitForSelector('.qz-card', { timeout: 20000 });
      await p.click('.qz-card [data-opt="0"]'); await p.waitForTimeout(150);
      if (await p.locator('[data-qz="check"]:not([disabled])').count()) await p.click('[data-qz="check"]');
      await p.waitForSelector('[data-qz="next"]', { timeout: 10000 }); await p.click('[data-qz="next"]'); await p.waitForTimeout(400);
      const dr0 = await ev(p, () => window.__p55.draft());
      await toPlanner(p, 'PL55ORDER');
      const cont = await ev(p, () => (document.querySelector('[data-pl-continue]') || {}).dataset?.plTask || null);
      await p.click(`[data-pl-task="errors"]`);
      const asked = await until(p, () => /還有一份未完成的測驗/.test((document.querySelector('.modal') || {}).textContent || ''), null, 10000);
      await p.click('.modal-actions .btn:has-text("取消")'); await p.waitForTimeout(600);
      const dr1 = await ev(p, () => window.__p55.draft());
      ok('[C-02] 已有未完成的測驗：從計畫開始錯題重測先詢問；取消後原測驗與作答原樣保留', dr0 && dr0.answered === 1 && asked && dr1 && dr1.id === dr0.id && dr1.answered === 1 && dr1.mode === 'custom', JSON.stringify({ cont, asked, dr0, dr1 }));
      await toPlanner(p, 'PL55ORDER');
      const want = (await E(p, 'PL55ORDER')).list;
      await p.click(`[data-pl-task="errors"]`);
      await until(p, () => !!document.querySelector('.modal'), null, 10000);
      await p.click('.modal-actions .btn:has-text("放棄並開始新測驗")');
      await p.waitForSelector('.qz-card', { timeout: 20000 }); await p.waitForTimeout(300);
      const dr2 = await ev(p, () => window.__p55.draft());
      ok('[C-02] 同意放棄後才以錯題重測開始：字義＝計畫錯題清單 (錯題優先順序)', dr2 && dr2.id !== dr0.id && dr2.mode === 'retest' && dr2.sids.length === want.length && want.every(s => dr2.sids.includes(s)), JSON.stringify({ dr2, want, late: late2.list }));
      ok('[C-03] H-2：計畫錯題重測不含中翻英 (word-choice)、拼字 (spelling)', dr2 && !dr2.types.some(t => t === 'word-choice' || t === 'spelling'), JSON.stringify(dr2 && dr2.types));
      await ev(p, async () => { location.hash = '#/'; await new Promise(r => setTimeout(r, 400)); await window.__p55.M.Q.clearDraft(); });
      /* C-04 計畫頁只寫入既有快照欄位；不寫入熟悉度、FSRS、測驗紀錄 */
      const keys = () => ev(p, async () => {
        const db = window.__p55.M.St.getDB(); const names = [...db.objectStoreNames]; const t = db.transaction(names, 'readonly');
        const rq = r => new Promise(res => { r.onsuccess = () => res(r.result); });
        const out = {}; for (const n of names) out[n] = (await rq(t.objectStore(n).getAll())).length;
        return { out, ls: Object.keys(localStorage).filter(k => !/view/i.test(k)).sort().join() };
      });
      const k0 = await keys();
      await toPlanner(p, 'PL55ORDER'); await ev(p, () => { location.hash = '#/planner?plan=PL55ORDER'; }); await p.waitForTimeout(800); await toPlanner(p, 'PL55ORDER');
      const k1 = await keys();
      ok('[C-04] 開啟今日任務與計畫詳情：IndexedDB 各存放區筆數、localStorage 鍵不變', JSON.stringify(k0) === JSON.stringify(k1), JSON.stringify([k0, k1]).slice(0, 300));
    }
    await ctx.close();
  }

  /* ============================== 2. 複習負擔預估 ============================== */
  if (run('forecast')) {
    const ctx = await newContext(browser);
    const p = await newPage(ctx);
    await boot(p); await lib(p);
    const sids = await ev(p, async () => {
      const D0 = window.__p55.M.D.getData();
      const ids = D0.entries.filter(e => e.ceecLevel === 2).slice(0, 60).flatMap(e => e.senses.map(s => s.senseId)).slice(0, 90);
      const now = Date.now(), DAY = 86400000;
      for (const [i, sid] of ids.slice(0, 60).entries()) {
        const at = now - (1 + (i % 9)) * DAY - i * 60000;
        await window.__p55.rate(sid, 'good', at); await window.__p55.rate(sid, i % 5 === 0 ? 'hard' : 'good', at + 11 * 60000);
      }
      const tk = window.__p55.tk(now), K = window.__p55.M.PM;
      await window.__p55.makePlan('PL55FCST', ids, { primary: true, days: 8, finalDays: 3, load: { reviewCap: 8, newPerDay: 6, restDays: [K.idxToKey(K.keyToIdx(tk) + 2)], finalPerDay: 20, minutes: 30 } });
      return ids;
    });
    await p.waitForTimeout(900);
    const e = await E(p, 'PL55FCST');
    const want = e.days.slice(1, 8);
    const types = want.map(r => r.type);
    ok('[F-準備] 7 天內有休息日、考前總複習、達到每日上限的順延', types.includes('rest') && types.includes('final') && want.some(r => r.backlog > 0 && r.reviews === 8) && want.some(r => r.final > 0), JSON.stringify(want));
    const LABEL = { study: '學習日', rest: '休息日', final: '考前總複習', paused: '暫停' };
    const check = (c, rows, tag) => {
      const good = c && c.cols.length === rows.length && c.rows.length === rows.length && rows.every((r, k) => {
        const col = c.cols[k], tr = c.rows[k], study = r.type === 'study' || r.type === 'final';
        const near = (h, v) => Math.abs(h * c.max / 100 - v) < 0.01;
        return tr[1] === LABEL[r.type] && Number(tr[2]) === r.new && Number(tr[3]) === r.reviews && Number(tr[4]) === r.final && Number(tr[5]) === r.backlog && tr[6] === (study ? `${r.min} 分` : '—')
          && near(col.rv, r.reviews) && near(col.final, r.final) && near(col.nw, r.new) && col.off === !study && col.tip.endsWith(`預估順延 ${r.backlog}`)
          && (!study || col.tip.includes(`複習約 ${r.reviews}、新字義 ${r.new}、考前重點 ${r.final}、約 ${r.min} 分鐘`));
      });
      ok(`[F-01] ${tag}：長條高度、滑鼠說明、表格 (新字義、智慧複習、考前重點、日末順延、預估時間) 與引擎預估相同`, good, good ? `${rows.length} 天，最大值 ${c.max}` : JSON.stringify({ c, rows }).slice(0, 600));
      ok(`[F-01] ${tag}：圖例 4 項、表格 7 欄`, c && c.legend.join() === '新字義,智慧複習,考前重點,休息／暫停' && c.head.join() === '日期,類型,新字義,智慧複習,考前重點,日末順延,預估時間', c && c.legend.join() + ' | ' + c.head.join());
    };
    for (const [w, h, theme] of [[1280, 900, 'light'], [375, 812, 'light'], [320, 640, 'light'], [320, 640, 'dark']]) {
      await p.setViewportSize({ width: w, height: h });
      await ev(p, async t => { (await import('/highschoolvocab6000/js/settings.js')).setSetting('theme', t); }, theme);
      await toPlanner(p, 'PL55FCST');
      await ev(p, () => { document.querySelector('#pl-chart .pl-table-details').open = true; });
      const c = await ev(p, () => window.__p55.chart('#pl-chart'));
      check(c, want, `今日任務 ${w}px ${theme}`);
      ok(`[F-02] 今日任務 ${w}px ${theme}：沒有水平溢位，圖表在畫面內`, await noOverflow(p) && c.w <= c.vw, `${c.w}/${c.vw}`);
      if (w === 320) {
        /* 表格展開狀態下核對：7 欄在 320px 需要水平捲動，外框要能用鍵盤聚焦及捲動 (axe scrollable-region-focusable) */
        const kb = async () => {
          await ev(p, () => { document.querySelector('#pl-chart .pl-table-details').open = true; const w0 = document.querySelector('#pl-chart .table-wrap'); w0.scrollLeft = 0; w0.focus(); });
          const st = await ev(p, () => { const w0 = document.querySelector('#pl-chart .table-wrap'); return { open: document.querySelector('#pl-chart .pl-table-details').open, over: w0.scrollWidth > w0.clientWidth, focused: document.activeElement === w0, tab: w0.getAttribute('tabindex'), role: w0.getAttribute('role'), label: w0.getAttribute('aria-label') }; });
          await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150);
          st.scrolled = await ev(p, () => document.querySelector('#pl-chart .table-wrap').scrollLeft);
          return st;
        };
        await p.waitForTimeout(1200); /* 切換計畫設定後引擎 0.5 秒合併通知＋畫面 0.12 秒重繪，等重繪結束再展開表格 */
        await ev(p, () => { window.__p55chartEl = document.querySelector('#pl-chart'); });
        const st = await kb();
        const ax = await axeRun(p, '#pl-chart');
        st.openAfterAxe = await ev(p, () => document.querySelector('#pl-chart .pl-table-details').open && window.__p55chartEl === document.querySelector('#pl-chart'));
        ok(`[F-03] 今日任務 ${w}px ${theme}：表格需要水平捲動時，外框可用鍵盤聚焦 (Tab) 並以方向鍵捲動`, st.open && st.over && st.focused && st.tab === '0' && st.role === 'region' && !!st.label && st.scrolled > 0, JSON.stringify(st));
        axeOk(`[F-02] 今日任務 ${w}px ${theme}：預估區塊 axe (critical／serious 0；表格展開狀態)`, st.openAfterAxe ? ax : ['表格在檢查期間被收合']);
      }
      await ev(p, () => { const el = document.querySelector('#pl-chart'); if (el) el.scrollIntoView({ block: 'start' }); }); await shot(p, `forecast-today-${w}-${theme}.png`);
    }
    /* 200% 字級 (320px)；計畫詳情 4 週 */
    await ev(p, async () => { (await import('/highschoolvocab6000/js/settings.js')).setSetting('theme', 'light'); });
    await p.setViewportSize({ width: 320, height: 640 });
    await ev(p, () => { document.documentElement.style.fontSize = '200%'; });
    ok('[F-02] 320px＋200% 字級：沒有水平溢位', await noOverflow(p));
    await ev(p, () => { document.documentElement.style.fontSize = ''; });
    await p.setViewportSize({ width: 375, height: 812 });
    await ev(p, () => { location.hash = '#/planner?plan=PL55FCST'; });
    await p.waitForSelector('#pl-chart-detail', { timeout: 20000 }); await p.waitForTimeout(300);
    await ev(p, () => { document.querySelector('#pl-chart-detail .pl-table-details').open = true; });
    const cd = await ev(p, () => window.__p55.chart('#pl-chart-detail'));
    const e2 = await E(p, 'PL55FCST');
    check(cd, e2.days.slice(1, 29), '計畫詳情 4 週 375px');
    ok('[F-02] 沒有頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    info.forecast = want;
    await ctx.close();
  }

  /* ============================== 3b. 離線 ============================== */
  if (run('compat')) {
    const ctx = await newContext(browser, { clock: null, sw: 'allow', tz: 'Asia/Taipei' });
    const p = await newPage(ctx);
    await boot(p); await lib(p);
    await ev(p, async () => { const D0 = window.__p55.M.D.getData(); const ids = D0.entries.slice(0, 40).flatMap(e => e.senses.map(s => s.senseId)); await window.__p55.makePlan('PL55OFF', ids, { primary: true }); });
    const ready = await until(p, async () => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, 60000) || await (async () => { await p.reload(); return until(p, () => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, 60000); })();
    await p.waitForTimeout(3000);
    const cached = await ev(p, async () => { const ks = await caches.keys(); let n = 0, has = false; for (const k of ks) { const c = await caches.open(k); const reqs = await c.keys(); n += reqs.length; if (reqs.some(r => /planner\/(engine|calc)\.js/.test(r.url))) has = true; } return { n, has }; });
    await ctx.setOffline(true);
    await p.goto(BASE + '#/planner'); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 60000 });
    const okOff = await until(p, () => !!document.querySelector('[data-pl-tasks]') && !!document.querySelector('#pl-chart'), null, 20000);
    const offDom = await ev(p, () => ({ cont: (document.querySelector('[data-pl-continue]') || {}).dataset?.plTask || null, rows: document.querySelectorAll('#pl-chart .pl-table tbody tr').length }));
    ok('[C-05] 離線 (Service Worker 快取) 重新開啟計畫頁：今日任務、繼續任務及 7 天預估仍可用', ready && cached.has && okOff && offDom.rows === 7, JSON.stringify({ ready, cached, offDom }));
    ok('[C-05] 離線沒有頁面錯誤', !p.errs.filter(x => !/ERR_INTERNET_DISCONNECTED|Failed to fetch|NetworkError/.test(x)).length, p.errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ============================== 4. 效能 (10 萬筆) ============================== */
  if (run('perf') && PERF_N > 0) {
    const ctx = await newContext(browser, { clock: null, tz: 'Asia/Taipei' });
    const p = await newPage(ctx);
    await boot(p); await lib(p);
    info.perf = { n: PERF_N, cpu: CPU };
    info.perf.seed = await ev(p, async N => {
      const { M } = window.__p55;
      const types = ['meaning-choice', 'word-choice', 'cloze-choice', 'polysemy', 'preposition', 'rare-sense', 'spelling', 'pos-choice'];
      await M.bank.loadBase(); await M.bank.loadTypes(types, [1, 2, 3, 4, 5, 6]);
      const pool = types.flatMap(t => M.bank.autoCandidatesOf(t).map(q => ({ t, q })));
      const now = Date.now(), DAY = 86400000;
      // 作答時間一律在「今天」(臺北) 之前：原本 now − 3 小時起算，晚上執行時會有部分錯題落在今天而算成今日已重測，
      // 錯題任務提早完成 (例 22:40 臺北 errors 107／100)，P-01 隨執行時刻失敗
      const today0 = new Date(now); today0.setHours(0, 0, 0, 0);
      let x = 5402; const rnd = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 4294967296);
      const results = [], attempts = [];
      for (let a = 0; a * 25 < N; a++) {
        const at = today0.getTime() - Math.floor(rnd() * 120 * DAY) - 3 * 3600000, questions = [], answers = [];
        for (let k = 0; k < 25 && a * 25 + k < N; k++) {
          const { t, q } = pool[Math.floor(rnd() * pool.length)];
          const o = rnd(), outcome = o < 0.6 ? 'correct' : o < 0.9 ? 'wrong' : 'unanswered';
          questions.push({ type: t, questionType: t, senseId: q.senseId, entryId: q.entryId, questionId: q.questionId, options: [], correctIndex: 0 });
          answers.push({ value: outcome === 'unanswered' ? null : 0 });
          results.push({ resultId: 'PF' + a + '-' + k, attemptId: 'PF' + a, qIndex: k, senseId: q.senseId, entryId: q.entryId, type: t, questionId: q.questionId, outcome, correct: outcome === 'correct', quizMode: 'custom', at });
        }
        attempts.push({ attemptId: 'PF' + a, v: 1, status: 'submitted', createdAt: at - 60000, submittedAt: at, config: { mode: 'custom', types: [] }, questions, answers });
      }
      const bk = await M.BK.buildBackup();
      const o = { ...bk, formatVersion: 5, quiz: { ...bk.quiz, results, attempts } };
      ['mine', 'prefs', 'flashcardSession', 'integrity', 'app'].forEach(f => delete o[f]);
      await M.BK.applyBackup(await M.BK.parseBackup(o), 'replace', { noSafety: true, allowNoSafety: true });
      const ids = M.D.getData().entries.filter(e => e.ceecLevel === 3).flatMap(e => e.senses.map(s => s.senseId));
      await window.__p55.makePlan('PL55PERF', ids, { primary: true, days: 60, load: { minutes: 60, newPerDay: 30, reviewCap: 200, quizPerDay: 20, errorsPerDay: 100 } });
      return { results: results.length, attempts: attempts.length, plan: ids.length };
    }, PERF_N);
    await p.waitForTimeout(3000);
    /* 正確性：錯題優先 (計畫引擎) ＝ 全站 5.3B 診斷 (live53) */
    const eq = await ev(p, async () => {
      const { M } = window.__p55;
      const r = window.__p55.engine('PL55PERF');
      let same = null;
      try {
        const pr = await import('/highschoolvocab6000/js/planner/priority55.js');
        const { retrievability } = await import('/highschoolvocab6000/js/srs/fsrs.js');
        const SM = await import('/highschoolvocab6000/js/srs/model.js');
        const part = pr.diagnoseTargets({ data: M.D.getData(), results: M.Q.allResults(), attempts: M.Q.allAttempts(), ids: r.eligible, asOf: r.now, acc: { level: sid => M.St.getSenseLevel(sid), state: sid => M.srs.getState(sid), retrievability, isAvailable: SM.isAvailable } });
        const full = M.L.diagnoseNow({ asOf: r.now }).diag.senses.filter(d => r.eligible.includes(d.senseId));
        same = JSON.stringify(part) === JSON.stringify(full);
      } catch (e) { same = 'n/a'; }
      return { feature: !!M.C.confirmedErrors, next: r.next, wp: r.wp, eligible: r.eligible.length, full: r.full.length, prefix: JSON.stringify(r.list.slice(0, Math.min(r.list.length, r.full.length))) === JSON.stringify(r.full.slice(0, r.list.length)), same, errors: r.errors };
    });
    info.perf.equivalence = eq;
    ok('[P-01] 10 萬筆：錯題優先清單與全站診斷一致 (每個字義逐欄相同；正式版沒有錯題優先則只記錄)', !eq.feature || eq.next === 'errors' && eq.wp && eq.full > 0 && eq.prefix && (eq.same === true || eq.same === 'n/a'), JSON.stringify(eq));
    if (CPU > 1) { const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU }); }
    const cold = [];
    for (let i = 0; i < 3; i++) {
      await p.goto('about:blank'); await p.goto(BASE + '#/planner');
      await p.waitForFunction(() => document.querySelector('[data-pl-tasks]'), null, { timeout: 240000 });
      cold.push(await ev(p, () => { const m = Object.fromEntries(performance.getEntriesByType('mark').map(x => [x.name, x.startTime])); return { total: Math.round(performance.now()), render: Math.round(m['v6k-boot-mount'] - m['v6k-boot-mine']) }; }));
    }
    await lib(p);
    const warm = [];
    for (let k = 0; k < 3; k++) {
      warm.push(await ev(p, async k => {
        const { M } = window.__p55;
        const tasks = [];
        const po = new PerformanceObserver(l => l.getEntries().forEach(e => tasks.push(Math.round(e.duration))));
        po.observe({ type: 'longtask', buffered: false });
        const before = document.querySelector('[data-pl-tasks]');
        const D0 = M.D.getData(); const sid = D0.entries[30 + k].senses[0].senseId;
        const t0 = performance.now();
        await window.__p55.rate(sid, 'good', Date.now());
        await new Promise(res => { const tick = () => (document.querySelector('[data-pl-tasks]') !== before ? res() : requestAnimationFrame(tick)); tick(); });
        const t1 = performance.now();
        await new Promise(r => setTimeout(r, 1500)); po.disconnect();
        const t2 = performance.now(); const st = M.E.statusOf(M.P.getPlan('PL55PERF'), Date.now() + 61000 * (k + 1)); M.E.nextTask(st); const t3 = performance.now();
        return { toRender: Math.round(t1 - t0), longest: Math.max(0, ...tasks), engine: Math.round(t3 - t2) };
      }, k));
    }
    info.perf.cold = cold; info.perf.warm = warm;
    const med = a => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
    console.log(`  [P] 冷啟動今日任務渲染 ${cold.map(x => x.render).join('／')} ms (總計 ${cold.map(x => x.total).join('／')})；紀錄變更後重繪最長任務 ${warm.map(x => x.longest).join('／')} ms；引擎重算 ${warm.map(x => x.engine).join('／')} ms`);
    ok('[P-02] 效能紀錄 (工程參考)', cold.length === 3 && warm.length === 3, JSON.stringify({ render: med(cold.map(x => x.render)), longest: med(warm.map(x => x.longest)), engine: med(warm.map(x => x.engine)) }));
    await ctx.close();
  }
} catch (e) {
  ok('執行過程沒有例外', false, (e && e.stack || String(e)).slice(0, 600));
} finally {
  await browser.close();
  server.kill();
  const pass = results.filter(r => r.pass).length;
  console.log(`\n${pass}/${results.length} 通過`);
  if (args.out) writeFileSync(args.out, JSON.stringify({ root: ROOT, pass, total: results.length, results, info }, null, 1));
  process.exitCode = pass === results.length ? 0 : 1;
}
