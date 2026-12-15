#!/usr/bin/env node
/* ==========================================================================
   Phase 5.2 UI/UX & Learning Experience 端對端測試 (正式 data/，新使用者＋實際操作產生的紀錄)
   用法：node tests/e2e/phase5-2.mjs [--out e2e-phase5-2.json] [--axe <axe.min.js 路徑>] [--shots <截圖資料夾>] [--old-ref d5821f3]
   - --old-ref：回復測試用的上一個正式版本 (預設 v0.16.2／95205ad，以 git archive 取到暫存資料夾；CI 需 fetch-depth 0)
   - axe-core 不是網站相依套件：CI 以 npm install --no-save 安裝；本機可用 --axe 指定。找不到時 axe 項目記為失敗 (不略過)。
   - 驗收矩陣對應：H01／H02／H05 (首頁、導覽)、L05 (字庫語音)、Q01／Q03 (測驗可用性、摘要)、O02 (設定分組)、
     V01 (5 種寬度×4 字級無水平溢位、唯一 h1)、V03 (觸控目標)、V04 (axe critical／serious 0，含作答、回饋、結果、錯題本)、V06 (深淺色)。
   - 只讀正式資料，不寫入 repo；學習紀錄只存在測試瀏覽器內，不讀寫 GSAT Vocabulary Lab。
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 8752, PORT2 = 8753;
const OLD_REF = args['old-ref'] || '95205ad';
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const SHOTS = args.shots ? resolve(args.shots) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ROUTES = ['', 'library', 'flashcards', 'review', 'quiz', 'planner', 'my', 'gsat', 'analytics', 'tools', 'settings'];
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };

function axeSource() {
  const cands = [args.axe];
  try { cands.push(require.resolve('axe-core/axe.min.js')); } catch (e) { /* 未安裝 */ }
  for (const c of cands) if (c && existsSync(c)) return readFileSync(c, 'utf8');
  return null;
}
const AXE = axeSource();

const LS = { settings: 'vocab6000Lab.settings.v1', guide: 'vocab6000Lab.guide.v1' };
async function newPage(browser, { kind = 'desktop', theme = 'light', settings = {}, speech = null, width = null } = {}) {
  const view = kind === 'mobile' ? devices['iPhone 13'] : { viewport: { width: width || 1366, height: 900 } };
  const ctx = await browser.newContext({ ...view, colorScheme: theme, serviceWorkers: 'block' });
  await ctx.addInitScript(([ls, st, sp]) => {
    try {
      if (!sessionStorage.getItem('__p52init')) {
        sessionStorage.setItem('__p52init', '1');
        localStorage.setItem(ls.settings, JSON.stringify(st));
        localStorage.setItem(ls.guide, JSON.stringify({ done: true }));
      }
    } catch (e) { /* noop */ }
    window.__spoken = [];
    if (sp === 'none') { try { Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true }); } catch (e) { /* noop */ } }
    if (sp === 'fake') {
      const log = window.__spoken;
      const fake = { speaking: false, pending: false, getVoices: () => [{ lang: 'en-US', name: 'Test US', voiceURI: 'test-us', localService: true }],
        cancel() { log.push('cancel'); }, speak(u) { log.push('speak:' + u.text + ':' + u.lang); setTimeout(() => u.onend && u.onend(), 400); },
        pause() {}, resume() {}, addEventListener() {} };
      Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
      window.SpeechSynthesisUtterance = function (t) { this.text = t; };
    }
  }, [LS, { theme, ...settings }, speech]);
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  return p;
}
const boot = async (p, hash = '') => { await p.goto(BASE + '#/' + hash); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await p.waitForTimeout(500); };
const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, '#/' + hash); await p.waitForTimeout(500); };
const routeOf = p => p.evaluate(() => document.querySelector('.app').dataset.route);

async function axeRun(p) {
  if (!AXE) return null;
  if (!(await p.evaluate(() => !!window.axe))) await p.addScriptTag({ content: AXE });
  return p.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.filter(v => v.impact === 'critical' || v.impact === 'serious').map(v => `${v.id}×${v.nodes.length} ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`);
  });
}
const axeOk = (name, v) => ok(name, AXE && v && v.length === 0, AXE ? (v || []).join(' ;; ').slice(0, 400) : 'axe-core 未安裝 (請以 --axe 指定或 npm install axe-core)');

async function answerCurrent(p, wrong) {
  const st = await p.evaluate(async () => {
    const S = await import('/highschoolvocab6000/js/quiz/qstore.js');
    const d = S.peekDraft(); if (!d) return null;
    const q = d.questions[d.cur];
    return { cur: d.cur, n: d.questions.length, type: q.type, ci: q.correctIndex, ca: q.correctAnswer, mo: q.meaningOrder || null, id: d.attemptId };
  });
  if (!st) return null;
  if (st.type === 'matching') {
    for (let i = 0; i < 4; i++) { const slot = st.mo.indexOf(wrong ? (i + 1) % 4 : i); await p.click(`[data-mw="${i}"]`); await p.click(`[data-mm="${slot}"]`); }
  } else if (await p.locator('#qz-input').count()) await p.fill('#qz-input', wrong ? 'zzzz' : st.ca);
  else await p.click(`[data-opt="${wrong ? (st.ci + 1) % 4 : st.ci}"]`);
  await p.click('[data-qz="check"]');
  await p.waitForSelector('[data-qz="next"]', { timeout: 5000 });
  return st;
}

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch();
try {
  /* ---------- 1. 導覽 (H05)：手機 6 鍵、更多、桌面分組、11 路由／alias／錯題本深連結 ---------- */
  {
    const p = await newPage(browser, { kind: 'mobile' });
    await boot(p);
    const tabs = await p.evaluate(() => [...document.querySelectorAll('#tab-nav .tab')].map(t => t.innerText.trim()));
    ok('[導覽] 手機底部 6 鍵：總覽／字庫／單字卡／複習／測驗／更多', tabs.join('/') === '總覽/字庫/單字卡/複習/測驗/更多', tabs.join('/'));
    const cur = await p.evaluate(() => [...document.querySelectorAll('#tab-nav [aria-current="page"]')].map(t => t.innerText.trim()));
    ok('[導覽] 目前頁面 aria-current', cur.join() === '總覽', cur.join());
    await p.click('#tab-nav [data-act="more"]'); await p.waitForTimeout(400);
    const more = await p.evaluate(() => [...document.querySelectorAll('#more-sheet a[href]')].map(a => a.getAttribute('href') + '=' + a.innerText.trim()));
    const need = ['#/my', '#/planner', '#/analytics', '#/gsat', '#/tools', '#/settings', '#/my?tab=errors'];
    ok('[導覽] 「更多」含單字本、學習計畫、學習分析、學測對照、工具、設定及錯題本', need.every(h => more.some(x => x.startsWith(h + '='))), more.join(' | '));
    const sheetAxe = await axeRun(p);
    axeOk('[導覽] 「更多」面板 axe critical／serious 0', sheetAxe);
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    await go(p, 'settings');
    const moreCur = await p.evaluate(() => { const b = document.querySelector('#tab-nav [data-act="more"]'); return b && b.getAttribute('aria-current') + '|' + b.getAttribute('aria-label'); });
    ok('[導覽] 在「更多」內的頁面時，更多鍵標示目前位置', /^page\|更多功能\(目前：/.test(moreCur || ''), moreCur);
    const reach = [];
    for (const r of ROUTES) { await go(p, r); reach.push((await routeOf(p)) === (r || 'home')); }
    ok('[導覽] 11 個路由全部可達', reach.every(Boolean), reach.map((x, i) => `${ROUTES[i] || 'home'}:${x}`).join(' '));
    await go(p, 'favorites');
    ok('[導覽] #/favorites alias 仍可用', (await routeOf(p)) === 'my');
    await go(p, 'my?tab=errors');
    ok('[導覽] 錯題本深連結 #/my?tab=errors', (await routeOf(p)) === 'my' && /錯題本/.test(await p.locator('main').innerText()));
    ok('[導覽] 頁面無錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    await p.context().close();

    const d = await newPage(browser);
    await boot(d);
    const groups = await d.evaluate(() => [...document.querySelectorAll('#side-nav .nav-group, .sidebar .nav-group')].map(g => g.querySelector('.nav-group-label').innerText.trim() + ':' + g.querySelectorAll('a[href]').length));
    ok('[導覽] 桌面側欄分組：學習 5／我的學習 3／資源 3', groups.join() === '學習:5,我的學習:3,資源:3', groups.join());
    await d.context().close();
  }

  /* ---------- 2. 首頁 (H01／H02／H05) ---------- */
  {
    const p = await newPage(browser, { kind: 'mobile' });
    await boot(p);
    const h = await p.evaluate(() => {
      const t = document.querySelector('[data-home-today]');
      const r = t.getBoundingClientRect();
      return { key: t.dataset.homeToday, primary: document.querySelector('[data-home-primary]').getAttribute('href'), primaryTop: document.querySelector('[data-home-primary]').getBoundingClientRect().bottom,
        direct: [...document.querySelectorAll('[data-home-direct]')].map(a => a.dataset.homeDirect), kpis: [...document.querySelectorAll('[data-kpi]')].map(k => k.dataset.kpi + '=' + k.querySelector('.home-kpi-value').innerText.trim()),
        kpiText: document.querySelector('.home-kpis').innerText, sc: [...document.querySelectorAll('[data-home-sc]')].map(a => a.dataset.homeSc), details: document.getElementById('home-details').hidden, vh: innerHeight, top: r.top };
    });
    ok('[首頁] 新使用者：單一主要行動「開始第一次學習」', h.key === 'first-study' && h.primary === '#/review?start=1', JSON.stringify([h.key, h.primary]));
    ok('[首頁] 主要行動在手機首屏內', h.primaryTop <= h.vh, `${Math.round(h.primaryTop)} ≤ ${h.vh}`);
    ok('[首頁] 單字卡／複習／測驗三個直達入口 (主要行動＋其餘兩個)', ['flashcards', 'quiz'].every(k => h.direct.includes(k)) && h.direct.length === 2, h.direct.join());
    ok('[首頁] 2×2 摘要：到期／已學／測驗紀錄／收藏，新使用者全為 0', h.kpis.join() === 'due=0,learned=0,quiz=0次,fav=0', h.kpis.join());
    ok('[首頁] 無紀錄不顯示假百分比或正確率', !/%|％|正確率/.test(h.kpiText), h.kpiText.replace(/\s+/g, ' '));
    ok('[首頁] 捷徑：錯題本、單字本、分析、計畫', h.sc.join() === 'errors,my,analytics,planner', h.sc.join());
    ok('[首頁] 詳細學習統計預設收合', h.details === true);
    await p.click('[data-act="home-details"]'); await p.waitForTimeout(300);
    const opened = await p.evaluate(() => ({ hidden: document.getElementById('home-details').hidden, exp: document.querySelector('[data-act="home-details"]').getAttribute('aria-expanded'), st: JSON.parse(localStorage.getItem('vocab6000Lab.settings.v1')).homeDetails }));
    ok('[首頁] 展開詳細統計：aria-expanded 及偏好 (settings.v1 選填欄位) 同步', !opened.hidden && opened.exp === 'true' && opened.st === 'open', JSON.stringify(opened));
    await p.reload(); await p.waitForFunction(() => window.__v6kBooted === true); await p.waitForTimeout(400);
    ok('[首頁] 重新整理後記住展開狀態', await p.evaluate(() => !document.getElementById('home-details').hidden));
    const stat = await p.evaluate(async () => { const M = await import('/highschoolvocab6000/js/data.js'); const D = M.getData(); return { senses: D.entries.reduce((n, e) => n + e.senses.length, 0), txt: document.querySelector('[data-kpi="learned"] .home-kpi-foot').innerText }; });
    ok('[首頁] 可學習字義數由資料動態計算', stat.txt.replace(/[^\d]/g, '') === String(stat.senses), `${stat.txt} / ${stat.senses}`);
    if (SHOTS) await p.screenshot({ path: join(SHOTS, 'p52-home-mobile-new.png') });

    /* H05：從底部導覽開始測驗 ≤ 2 次操作 (有效預設) */
    await p.click('#tab-nav a[href="#/quiz"]'); await p.waitForTimeout(600);
    await p.click('[data-qa="start"]');
    await p.waitForSelector('.qz-card', { timeout: 15000 });
    ok('[首頁] 底部「測驗」→「開始」2 次操作即開始作答 (新使用者預設)', true);
    /* H02：未完成測驗 → 首頁顯示接續但不自動開始，接續後不重開或覆蓋草稿 */
    const a1 = await answerCurrent(p, true);
    await p.click('[data-qz="next"]'); await p.waitForTimeout(300);
    const before = await p.evaluate(async () => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); return d && { id: d.attemptId, cur: d.cur, n: d.questions.length }; });
    await p.click('#tab-nav a[href="#/"]'); await p.waitForTimeout(600);
    const hd = await p.evaluate(() => ({ key: document.querySelector('[data-home-today]').dataset.homeToday, href: document.querySelector('[data-home-primary]').getAttribute('href') }));
    const still = await p.evaluate(async () => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); return d && { id: d.attemptId, cur: d.cur }; });
    ok('[首頁] 有未完成測驗：主要行動改為「繼續作答」，不自動開始', a1 && hd.key === 'quiz-draft' && hd.href === `#/quiz?run=${encodeURIComponent(before.id)}` && still.id === before.id && still.cur === before.cur, JSON.stringify({ hd, before, still }));
    await p.click('[data-home-primary]');
    await p.waitForSelector('.qz-card', { timeout: 15000 });
    const after = await p.evaluate(async () => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); return d && { id: d.attemptId, cur: d.cur, n: d.questions.length }; });
    ok('[首頁] 繼續作答回到同一份草稿與同一題 (不重開、不覆蓋)', after && after.id === before.id && after.cur === before.cur && after.n === before.n, JSON.stringify({ before, after }));
    /* 完成測驗 → 回饋、結果、錯題本 axe (V04) */
    const fbAxe = await (async () => { await answerCurrent(p, true); return axeRun(p); })();
    axeOk('[無障礙] 練習模式答錯回饋畫面 axe critical／serious 0 (淺色)', fbAxe);
    for (let k = 0; k < 40; k++) {
      await p.click('[data-qz="next"]'); await p.waitForTimeout(150);
      const done = await p.evaluate(async () => !(await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft());
      if (done) break;
      await answerCurrent(p, false);
    }
    await p.waitForTimeout(800);
    const res = await p.evaluate(async () => { const S = await import('/highschoolvocab6000/js/quiz/qstore.js'); const a = S.allAttempts()[0]; return a && { status: a.status, pct: a.score && a.score.pct }; });
    ok('[測驗] 完成後結果寫入一次', res && res.status === 'submitted', JSON.stringify(res));
    axeOk('[無障礙] 測驗結果畫面 axe critical／serious 0', await axeRun(p));
    await go(p, '');
    const hk = await p.evaluate(() => ({ key: document.querySelector('[data-home-today]').dataset.homeToday, quiz: document.querySelector('[data-kpi="quiz"]').innerText.replace(/\s+/g, ' '), err: document.querySelector('[data-home-sc="errors"]').innerText.replace(/\s+/g, ' ') }));
    ok('[首頁] 交卷後：測驗紀錄 1 次、最近分數與錯題本待加強數來自實際紀錄', /1\s*次/.test(hk.quiz) && /最近一次 \d+ 分/.test(hk.quiz) && /待加強/.test(hk.err) && hk.key !== 'quiz-draft', JSON.stringify(hk));
    await go(p, 'my?tab=errors');
    axeOk('[無障礙] 錯題本 axe critical／serious 0', await axeRun(p));
    /* H02：單字卡、智慧複習進行中 → 首頁主要行動改為接續 (不自動開始、不重開) */
    const fcPeek = () => p.evaluate(async () => { const s = (await import('/highschoolvocab6000/js/flashcards/session.js')).peek(); return s && { id: s.id || s.sessionId || s.startedAt, st: s.status }; });
    await go(p, 'flashcards'); await p.waitForTimeout(600);
    await p.click('[data-fc="start"]'); await p.waitForTimeout(800);
    const fc1 = await fcPeek();
    await p.click('#tab-nav a[href="#/"]'); await p.waitForTimeout(600);
    const hf = await p.evaluate(() => document.querySelector('[data-home-today]').dataset.homeToday + ' ' + document.querySelector('[data-home-primary]').getAttribute('href'));
    await p.click('[data-home-primary]'); await p.waitForTimeout(800);
    const fc2 = await fcPeek();
    const fcPanel = await p.locator('[data-fc="resume"], [data-fc="exit"]').count();
    ok('[首頁] 單字卡進行中：主要行動「繼續練習」，回到同一輪練習 (不重開、不新增)', hf === 'flashcards-resume #/flashcards?resume=1' && fc1 && fc2 && fc1.id === fc2.id && fc2.st === 'active' && fcPanel >= 1, JSON.stringify({ hf, fc1, fc2, fcPanel }));
    await go(p, 'review?start=1'); await p.waitForTimeout(1200);
    await p.click('#tab-nav a[href="#/"]'); await p.waitForTimeout(600);
    const hr = await p.evaluate(() => document.querySelector('[data-home-today]').dataset.homeToday + ' ' + document.querySelector('[data-home-primary]').getAttribute('href'));
    ok('[首頁] 智慧複習進行中：主要行動「繼續上次複習」(優先於單字卡)', hr === 'review-resume #/review?resume=1', hr);
    ok('[首頁／測驗] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    await p.context().close();
  }

  /* ---------- 3. 設定分組 (O02) ---------- */
  {
    const p = await newPage(browser, { kind: 'mobile' });
    await boot(p, 'settings');
    const s = await p.evaluate(() => ({ all: [...document.querySelectorAll('details.set-fold')].map(d => d.dataset.setFold), open: [...document.querySelectorAll('details.set-fold[open]')].map(d => d.dataset.setFold), lbl: (() => { const i = document.getElementById('import-file'); return i && (i.getAttribute('aria-label') || (i.labels && i.labels.length)); })() }));
    ok('[設定] 11 個設定區塊都在 (分組收合)', s.all.length === 11, s.all.join());
    ok('[設定] 預設只展開目前區塊 (外觀)', s.open.join() === 'appearance', s.open.join());
    ok('[設定] 匯入檔案欄位有名稱 (label／aria-label)', !!s.lbl, String(s.lbl));
    await go(p, 'settings?section=offline');
    const off = await p.evaluate(() => ({ open: [...document.querySelectorAll('details.set-fold[open]')].map(d => d.dataset.setFold), focus: document.activeElement && document.activeElement.id }));
    ok('[設定] ?section= 深層連結展開該區塊並移動焦點', off.open.join() === 'offline' && off.focus === 'h-offline', JSON.stringify(off));
    await p.click('[data-act="folds-all"]'); await p.waitForTimeout(300);
    const all = await p.evaluate(() => ({ n: document.querySelectorAll('details.set-fold[open]').length, t: document.querySelector('[data-act="folds-all"]').innerText.trim() }));
    ok('[設定] 「全部展開」展開 11 區且按鈕改為「全部收合」', all.n === 11 && all.t === '全部收合', JSON.stringify(all));
    const v = await p.evaluate(() => document.querySelector('.app-version, [data-site-version]') ? 1 : 0);
    const about = await p.locator('[data-section="about"]').innerText();
    const ver = await p.evaluate(async () => (await import('/highschoolvocab6000/js/site.js')).SITE.version);
    ok('[設定] 關於本站版本動態顯示 (js/site.js)', about.includes(ver), ver + ' ' + v);
    axeOk('[無障礙] 設定 (全部展開) axe critical／serious 0 (手機淺色)', await axeRun(p));
    ok('[設定] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    await p.context().close();
  }

  /* ---------- 4. 測驗設定 (Q01／Q03) ---------- */
  {
    const p = await newPage(browser, { kind: 'mobile' });
    await boot(p, 'quiz');
    await p.waitForTimeout(1500);
    const q = await p.evaluate(() => {
      const secs = [...document.querySelectorAll('.qz-view section, .qz-view .card')].map(s => (s.querySelector('h2, h3') || {}).innerText || '');
      const groups = [...document.querySelectorAll('details.qz-tgroup')].map(g => g.dataset.tgroup + ':' + g.querySelectorAll('.qz-type').length + ':' + g.open);
      const types = [...document.querySelectorAll('.qz-type')].map(b => ({ k: b.dataset.v, a: b.dataset.avail, tag: (b.querySelector('.qz-avail-tag') || {}).innerText || '', icon: !!b.querySelector('.qz-avail-tag svg'), dis: b.getAttribute('aria-disabled') === 'true' }));
      const kv = [...document.querySelectorAll('.qz-summary .fc-sum-kv > div')].filter(d => getComputedStyle(d).display !== 'none').length;
      return { secs, groups, types, kv };
    });
    const iScope = q.secs.findIndex(t => /測驗範圍/.test(t)), iMode = q.secs.findIndex(t => /測驗方式/.test(t));
    ok('[測驗設定] 先範圍、再方式、再題型 (DOM／鍵盤順序)', iScope >= 0 && iMode > iScope, q.secs.filter(Boolean).slice(0, 4).join(' > '));
    ok('[測驗設定] 13 種題型分 3 組 (字義與語境 7、拼寫與詞性 3、聽力與配對 3)，預設展開', q.groups.join() === 'meaning:7:true,form:3:true,listen:3:true', q.groups.join());
    ok('[測驗設定] 每種題型都有「圖示＋文字」狀態標籤', q.types.length === 13 && q.types.every(t => t.tag && t.icon), q.types.map(t => t.k + ':' + t.tag).join(' '));
    ok('[測驗設定] 停用題型與狀態一致 (非「可用」一律 aria-disabled)', q.types.every(t => (t.a === 'ok') === !t.dis), q.types.filter(t => (t.a === 'ok') === t.dis).map(t => t.k).join());
    /* 狀態依正式題庫索引判斷 (不寫死哪些題型開放；聽力題日後授權時本項仍成立) */
    const per = await p.evaluate(async () => { const r = await fetch('/highschoolvocab6000/data/quiz/index.json'); const ix = await r.json(); const o = {}; Object.entries(ix.counts).forEach(([k, n]) => { const t = k.split('/')[1]; o[t] = (o[t] || 0) + n; }); return o; });
    const LABELS = ['可用', '尚未開放', '本範圍無題', '情境不允許', '未下載', '語音不可用', '資料載入失敗'];
    const wrongSt = q.types.filter(t => {
      const tag = t.tag.replace(/[\s：]/g, '');
      if (!LABELS.includes(tag)) return true;
      const n = per[t.k] || 0;
      if (!n) return t.a === 'ok';                                             // 正式索引 0 題 → 不可能「可用」
      if (/^listen/.test(t.k)) return !['ok', 'no-speech'].includes(t.a);       // 有題的聽力題依裝置語音
      return t.a !== 'ok';                                                      // 其他有題題型在預設範圍可用
    });
    ok('[測驗設定] 狀態標籤只用 7 種規格文字，且與正式題庫索引一致 (0 題不可用)', !wrongSt.length, wrongSt.map(t => `${t.k}:${t.a}:${t.tag}`).join(' ') || Object.entries(per).map(([k, n]) => k + '=' + n).join(' '));
    ok('[測驗設定] 手機摘要仍為 2×2 資訊格 (可見 4 格)', q.kv === 4, q.kv);
    await p.click('details.qz-adv > summary'); await p.waitForTimeout(300);
    axeOk('[無障礙] 測驗設定 (展開更多範圍條件) axe critical／serious 0', await axeRun(p));
    if (SHOTS) await p.screenshot({ path: join(SHOTS, 'p52-quiz-mobile.png') });
    ok('[測驗設定] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    await p.context().close();
  }

  /* ---------- 5. 字庫發音 (L05) ---------- */
  {
    const p = await newPage(browser, { speech: 'fake' });
    await boot(p, 'library');
    await p.locator('main input[type="search"]').first().fill('a/an'); await p.waitForTimeout(900);
    const btns = await p.evaluate(() => [...document.querySelectorAll('article[data-eid] .say-btn')].slice(0, 2).map(b => b.dataset.say + '|' + b.getAttribute('aria-label') + '|' + b.getAttribute('aria-disabled')));
    ok('[字庫語音] 多詞形詞條每個詞形各有發音按鈕', btns.length === 2 && btns[0].startsWith('a|播放 a 的發音|null') && btns[1].startsWith('an|播放 an 的發音|null'), btns.join(' ; '));
    await p.locator('article[data-eid] .say-btn').nth(1).click();
    await p.waitForTimeout(200);
    const during = await p.evaluate(() => ({ s: window.__spoken.slice(), on: !!document.querySelector('.say-btn.speaking') }));
    await p.waitForTimeout(600);
    const afterEnd = await p.evaluate(() => !!document.querySelector('.say-btn.speaking'));
    ok('[字庫語音] 播放指定詞形 (en)，播放前先停止前一段，播放中有狀態、結束後解除', during.s.includes('speak:an:en-US') && during.s[0] === 'cancel' && during.on && !afterEnd, JSON.stringify(during));
    await p.locator('article[data-eid] .say-btn').nth(0).click(); await p.waitForTimeout(80);
    await go(p, '');
    const stopped = await p.evaluate(() => window.__spoken.filter(x => x === 'cancel').length);
    ok('[字庫語音] 離開字庫時停止朗讀', stopped >= 3, stopped);
    await p.context().close();

    const n = await newPage(browser, { speech: 'none', kind: 'mobile', theme: 'dark' });
    await boot(n, 'library');
    await n.locator('main input[type="search"]').first().fill('ability'); await n.waitForTimeout(900);
    const nb = await n.evaluate(() => { const b = document.querySelector('article[data-eid] .say-btn'); return b && b.getAttribute('aria-disabled') + '|' + b.getAttribute('aria-label'); });
    await n.locator('article[data-eid] .say-btn').first().click({ force: true }); await n.waitForTimeout(300);
    const toastTxt = await n.evaluate(() => (document.querySelector('.toast') || {}).textContent || '');
    ok('[字庫語音] 不支援語音：按鈕標示不可用並說明，不顯示虛假成功', nb === 'true|這台裝置不支援語音播放' && /不支援語音/.test(toastTxt) && !(await n.evaluate(() => !!document.querySelector('.say-btn.speaking'))), `${nb} / ${toastTxt}`);
    axeOk('[無障礙] 字庫 (手機深色、無語音) axe critical／serious 0', await axeRun(n));
    await n.context().close();
  }

  /* ---------- 6. 11 路由 × 雙主題 axe (V04／V06) ---------- */
  for (const [kind, theme] of [['desktop', 'dark'], ['mobile', 'light'], ['mobile', 'dark'], ['desktop', 'light']]) {
    const p = await newPage(browser, { kind, theme });
    await boot(p);
    const bad = [];
    for (const r of ROUTES) {
      await go(p, r); await p.waitForTimeout(300);
      const v = await axeRun(p);
      if (!v || v.length) bad.push(`#/${r}: ${(v || ['axe 未安裝']).join(' ;; ')}`);
    }
    ok(`[無障礙] 11 路由 axe critical／serious 0 (${kind}／${theme})`, AXE && !bad.length, bad.join(' || ').slice(0, 500));
    await p.context().close();
  }

  /* ---------- 7. 5 種寬度 × 4 字級：無水平溢位、唯一 h1 (V01)；觸控目標 (V03) ---------- */
  {
    const bad = [], h1 = [], targets = [];
    for (const width of [320, 390, 768, 1024, 1366]) {
      for (const fs of ['sm', 'md', 'lg', 'xl']) {
        if (fs !== 'xl' && fs !== 'md' && width !== 320) continue; // 小／大字級只在最窄寬度檢查 (最容易溢位)
        const p = await newPage(browser, { width, settings: { fontScale: fs } });
        await boot(p);
        for (const r of ROUTES) {
          await go(p, r); await p.waitForTimeout(250);
          const m = await p.evaluate(() => {
            const de = document.documentElement;
            const vis = el => { const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return s.visibility !== 'hidden' && s.display !== 'none' && b.width > 0 && b.height > 0; };
            const inter = [...document.querySelectorAll('#main button, #main a[href], #main summary, #main [role=button], #tab-nav a, #tab-nav button')].filter(vis);
            const tiny = inter.filter(el => { const b = el.getBoundingClientRect(); return (b.width < 24 || b.height < 24) && !el.closest('p, li, .section-note, .site-credit, .credit, .about'); });
            return { over: de.scrollWidth - de.clientWidth, h1: document.querySelectorAll('h1').length, tiny: tiny.map(el => (el.getAttribute('aria-label') || el.innerText || el.className).trim().slice(0, 24)) };
          });
          if (m.over > 0) bad.push(`${width}/${fs} #/${r} +${m.over}px`);
          if (m.h1 !== 1) h1.push(`${width}/${fs} #/${r} h1=${m.h1}`);
          if (fs === 'md' && m.tiny.length) targets.push(`${width} #/${r}: ${m.tiny.slice(0, 3).join('、')}(${m.tiny.length})`);
        }
        await p.context().close();
      }
    }
    ok('[響應式] 320／390／768／1024／1366 × 字級：11 路由無水平溢位', !bad.length, bad.slice(0, 8).join(' | '));
    ok('[響應式] 每頁唯一 h1', !h1.length, h1.slice(0, 8).join(' | '));
    ok('[觸控] 主內容區互動元素皆 ≥ 24px (句中連結例外)', !targets.length, targets.slice(0, 8).join(' | '));
  }

  /* ---------- 8. 資料相容與回復 (D02／D05)：5.2 → 上一個正式版本 (v0.16.2) → 5.2，同一 origin、同一瀏覽器儲存 ---------- */
  {
    const OLD = '/tmp/v6k-p52-old';
    rmSync(OLD, { recursive: true, force: true }); mkdirSync(OLD, { recursive: true });
    execSync(`git -C "${ROOT}" archive ${OLD_REF} | tar -C "${OLD}" -xf -`);
    let srv2 = null;
    const serve2 = async root => { if (srv2) { srv2.kill(); await new Promise(r => setTimeout(r, 300)); } srv2 = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT2), ...(root ? ['--root', root] : [])], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 600)); };
    const B2 = `http://localhost:${PORT2}/highschoolvocab6000/`;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
    await ctx.addInitScript(() => { try { localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true })); } catch (e) { /* noop */ } });
    const p = await ctx.newPage();
    p.errs = []; p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
    const boot2 = async () => { await p.goto(B2); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); await p.waitForTimeout(600); };
    const snap = () => p.evaluate(async () => {
      const S = await import('/highschoolvocab6000/js/store.js'); const T = await import('/highschoolvocab6000/js/settings.js'); const V = (await import('/highschoolvocab6000/js/site.js')).SITE.version;
      return { v: V, learned: S.allSenseRecs().filter(r => r.level > 0).map(r => r.id + ':' + r.level).sort().join(), fav: S.allEntryRecs().filter(r => r.fav).map(r => r.id).sort().join(), theme: T.getSettings().theme, font: T.getSettings().fontScale };
    });
    try {
      await serve2(null);
      await boot2();
      const made = await p.evaluate(async () => {
        const S = await import('/highschoolvocab6000/js/store.js'); const D = (await import('/highschoolvocab6000/js/data.js')).getData(); const T = await import('/highschoolvocab6000/js/settings.js');
        const es = D.entries.slice(0, 3);
        S.change(es.map((e, i) => ({ kind: 'sense', id: e.senses[0].senseId, entryId: e.entryId, level: i + 1 })), 'E2E');
        S.change([{ kind: 'entry', id: es[0].entryId, fav: true }], 'E2E');
        T.setSetting('fontScale', 'lg'); T.setSetting('homeDetails', 'open');
        await new Promise(r => setTimeout(r, 800));
        const B = await import('/highschoolvocab6000/js/backup.js');
        return { bk: await B.buildBackup(), st: JSON.parse(localStorage.getItem('vocab6000Lab.settings.v1')) };
      });
      const s52 = await snap();
      ok('[相容] 5.2 備份格式版本不變 (formatVersion 6)、settings 只多選填欄位 homeDetails', made.bk.formatVersion === 6 && made.st.homeDetails === 'open' && made.bk.settings && made.bk.settings.homeDetails === 'open', `formatVersion ${made.bk.formatVersion}`);
      await serve2(OLD);
      await boot2();
      const s161 = await snap();
      const isOld = await p.evaluate(() => !document.querySelector('[data-home-today]')); // 舊版首頁沒有 Phase 5.2 今日任務區 (確認確實換成舊版程式)
      ok(`[回復] 回到 ${OLD_REF} (v${s161.v})：熟悉度、收藏、顯示設定全部保留且無錯誤`, isOld && s161.learned === s52.learned && s161.fav === s52.fav && s161.font === 'lg' && s52.learned.split(',').length === 3 && !p.errs.length, `${s161.v}／${s161.learned}／${p.errs.slice(0, 1)}`);
      const oldImp = await p.evaluate(async bk => { const B = await import('/highschoolvocab6000/js/backup.js'); const x = await B.parseBackup(bk); return { ok: x.ok, err: x.error || null, rebk: (await B.buildBackup()).formatVersion }; }, made.bk);
      ok('[回復] 上一版可讀取 5.2 匯出的備份 (不認得的設定欄位忽略)', oldImp.ok, JSON.stringify(oldImp));
      const oldBk = await p.evaluate(async () => (await import('/highschoolvocab6000/js/backup.js')).buildBackup());
      await serve2(null);
      await boot2();
      const sBack = await snap();
      const newImp = await p.evaluate(async bk => { const B = await import('/highschoolvocab6000/js/backup.js'); const x = await B.parseBackup(bk); return { ok: x.ok, err: x.error || null }; }, oldBk);
      const home = await p.evaluate(() => ({ today: !!document.querySelector('[data-home-today]'), learned: document.querySelector('[data-kpi="learned"] .home-kpi-value').innerText.trim() }));
      ok('[再升級] 回到 5.2：紀錄一致、首頁 2×2 已學字義＝3、可讀取上一版備份、無錯誤', sBack.learned === s52.learned && sBack.fav === s52.fav && home.today && home.learned === '3' && newImp.ok && !p.errs.length, JSON.stringify({ home, newImp, errs: p.errs.slice(0, 1) }));
    } finally {
      await ctx.close();
      if (srv2) srv2.kill();
      rmSync(OLD, { recursive: true, force: true });
    }
  }
} catch (e) {
  ok('執行過程無例外', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e));
} finally {
  await browser.close();
  server.kill();
}
const pass = results.filter(r => r.pass).length, fail = results.length - pass;
console.log(`\nPhase 5.2 E2E：${pass} 通過、${fail} 失敗 (axe-core ${AXE ? '已載入' : '未安裝'})`);
if (args.out) writeFileSync(args.out, JSON.stringify({ suite: 'phase5-2', generatedAt: new Date().toISOString(), axe: !!AXE, pass, fail, results }, null, 2));
process.exit(fail ? 1 : 0);
