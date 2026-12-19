#!/usr/bin/env node
/* ==========================================================================
   Phase 5.2 UI/UX & Learning Experience 端對端測試 (正式 data/，新使用者＋實際操作產生的紀錄)
   用法：node tests/e2e/phase5-2.mjs [--out e2e-phase5-2.json] [--axe <axe.min.js 路徑>] [--shots <截圖資料夾>] [--old-ref d5821f3]
   - --old-ref：回復測試用的上一個正式版本 (預設 v0.16.2／95205ad，以 git archive 取到暫存資料夾；CI 需 fetch-depth 0)
   - axe-core 不是網站相依套件：CI 以 npm install --no-save 安裝；本機可用 --axe 指定。找不到時 axe 項目記為失敗 (不略過)。
   - 驗收矩陣對應：H01／H02／H05 (首頁、導覽)、L05 (字庫語音)、Q01／Q03 (測驗可用性、摘要)、O02 (設定分組)、
     V01 (5 種寬度×雙主題×4 字級×17 畫面＝680 組：無水平溢位、唯一 h1)、Q03 (題數不足實際組卷)、V03 (主要操作 44px、其餘 24px)、
     V04 (axe critical／serious 0，含作答、回饋、結果、錯題本)、V06 (選取狀態指示、輸入框邊框、焦點指示 3:1；未選取按鈕邊框依例外記錄)、D02 (備份 1～6 版、合併／覆蓋、匯入前安全備份)。
   - Final Review 補修：學測模擬題載入失敗後的恢復 (離線→恢復連線、線上失敗→重新載入、載入期間切換範圍) 與非同步重繪焦點 (DF03)；
     分級字庫搜尋「完整詞頭優先」。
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
/* 答題後回饋區以平滑捲動移入畫面；捲動停止後才檢查 (捲動途中的位置只是動畫的一格，不是學生停留的畫面) */
const scrollSettled = p => p.evaluate(() => new Promise(res => { let last = -1, same = 0; const t = () => { if (scrollY === last) { if (++same > 5) return res(); } else { same = 0; last = scrollY; } requestAnimationFrame(t); }; t(); }));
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
    const moreOrder = await p.evaluate(() => [...document.querySelectorAll('#more-sheet .more-nav a[href]')].map(a => a.getAttribute('href')));
    ok('[導覽] 「更多」個人設定排在錯題本下面 (最後一項)', moreOrder.slice(-2).join() === '#/my?tab=errors,#/settings', moreOrder.join(' '));
    const sheetAxe = await axeRun(p);
    axeOk('[導覽] 「更多」面板 axe critical／serious 0', sheetAxe);
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    await go(p, 'settings');
    const moreCur = await p.evaluate(() => { const b = document.querySelector('#tab-nav [data-act="more"]'); return b && b.getAttribute('aria-current') + '|' + b.getAttribute('aria-label'); });
    ok('[導覽] 在「更多」內的頁面時，更多鍵標示目前位置 (名稱以可見文字「更多」開頭)', /^page\|更多\(目前：個人設定\)$/.test(moreCur || ''), moreCur);
    const reach = [];
    for (const r of ROUTES) { await go(p, r); reach.push((await routeOf(p)) === (r || 'home')); }
    ok('[導覽] 11 個路由全部可達', reach.every(Boolean), reach.map((x, i) => `${ROUTES[i] || 'home'}:${x}`).join(' '));
    await go(p, 'favorites');
    ok('[導覽] #/favorites alias 仍可用', (await routeOf(p)) === 'my');
    await go(p, 'my?tab=errors');
    ok('[導覽] 錯題本深連結 #/my?tab=errors', (await routeOf(p)) === 'my' && /錯題本/.test(await p.locator('main').innerText()));
    const moreEb = await p.evaluate(() => { const b = document.querySelector('#tab-nav [data-act="more"]'); return b && b.getAttribute('aria-current') + '|' + b.getAttribute('aria-label'); });
    ok('[導覽] 錯題本時「更多」鍵讀為「更多(目前：錯題本)」(DF08)', moreEb === 'page|更多(目前：錯題本)', moreEb);
    ok('[導覽] 頁面無錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    await p.context().close();

    const d = await newPage(browser);
    await boot(d);
    const groups = await d.evaluate(() => [...document.querySelectorAll('#side-nav .nav-group, .sidebar .nav-group')].map(g => g.querySelector('.nav-group-label').innerText.trim() + ':' + g.querySelectorAll('a[href]').length));
    ok('[導覽] 桌面側欄分組：學習 5／我的學習 4 (含獨立錯題本)／資源 3', groups.join() === '學習:5,我的學習:4,資源:3', groups.join());
    /* Howard 2026-12-16：首頁四個捷徑對應的功能，在首頁以外的頁面用電腦版側欄及手機版「更多」都能直接進入；錯題本時只標示錯題本 */
    const FOUR = [['#/my?tab=errors', '錯題本', 'my', true], ['#/my', '我的單字本', 'my', false], ['#/analytics', '學習分析', 'analytics', false], ['#/planner', '學習計畫', 'planner', false]];
    const mineItems = await d.evaluate(() => [...document.querySelectorAll('#nav-g-mine ~ a')].map(a => a.getAttribute('href') + '=' + a.querySelector('.nav-label').innerText.trim()));
    ok('[導覽] 電腦版「我的學習」：學習計畫、我的單字本、錯題本 (#/my?tab=errors)、學習分析', mineItems.join() === '#/planner=學習計畫,#/my=我的單字本,#/my?tab=errors=錯題本,#/analytics=學習分析', mineItems.join());
    const sideRes = [];
    for (const [href, label, route, eb] of FOUR) {
      await go(d, 'quiz'); await d.waitForTimeout(300);
      await d.click(`#side-nav a[href="${href}"]`); await d.waitForTimeout(700);
      const r = await d.evaluate(() => ({ hash: location.hash, route: document.querySelector('.app').dataset.route, title: document.title.split('｜')[0], eb: !!document.querySelector('.eb-view'), cur: [...document.querySelectorAll('#side-nav [aria-current="page"]')].map(a => a.innerText.trim().split('\n')[0]) }));
      sideRes.push({ label, ok: r.hash === href && r.route === route && r.eb === eb && r.title === label && r.cur.join() === label, r });
    }
    ok('[導覽] 電腦版從測驗頁點側欄：錯題本、我的單字本、學習分析、學習計畫皆直接進入，且只標示該項為目前頁面', sideRes.every(x => x.ok), JSON.stringify(sideRes.filter(x => !x.ok).map(x => x.r).concat(sideRes.length)));
    ok('[導覽] 電腦版側欄導覽無頁面錯誤', !d.errs.length, d.errs.slice(0, 2).join(' | '));
    await d.context().close();

    const m = await newPage(browser, { kind: 'mobile' });
    await boot(m);
    const moreRes = [];
    for (const [href, label, route, eb] of FOUR) {
      await go(m, 'library'); await m.waitForTimeout(300);
      await m.click('#tab-nav [data-act="more"]'); await m.waitForTimeout(400);
      const has = await m.evaluate(() => ['#/my?tab=errors', '#/my', '#/analytics', '#/planner'].every(h => document.querySelector(`#more-sheet a[href="${h}"]`)));
      await m.click(`#more-sheet a[href="${href}"]`); await m.waitForTimeout(700);
      const r = await m.evaluate(() => ({ hash: location.hash, route: document.querySelector('.app').dataset.route, eb: !!document.querySelector('.eb-view'), more: document.querySelector('#tab-nav [data-act="more"]').getAttribute('aria-label'), moreCur: document.querySelector('#tab-nav [data-act="more"]').getAttribute('aria-current') }));
      await m.click('#tab-nav [data-act="more"]'); await m.waitForTimeout(400);
      r.sheetCur = await m.evaluate(() => [...document.querySelectorAll('#more-sheet [aria-current="page"]')].map(a => a.innerText.trim().split('\n')[0]));
      await m.keyboard.press('Escape'); await m.waitForTimeout(300);
      moreRes.push({ label, ok: has && r.hash === href && r.route === route && r.eb === eb && r.more === `更多(目前：${label})` && r.moreCur === 'page' && r.sheetCur.join() === label, r: { ...r, has } });
    }
    ok('[導覽] 手機版從字庫頁打開「更多」：保留錯題本、我的單字本、學習分析、學習計畫，皆直接進入且只標示該項', moreRes.every(x => x.ok), JSON.stringify(moreRes.filter(x => !x.ok).map(x => x.r).concat(moreRes.length)));
    ok('[導覽] 手機版「更多」導覽無頁面錯誤', !m.errs.length, m.errs.slice(0, 2).join(' | '));
    await m.context().close();
  }

  /* ---------- 2. 首頁 (H01／H02／H05) ---------- */
  {
    const p = await newPage(browser, { kind: 'mobile' });
    await boot(p);
    const h = await p.evaluate(() => {
      const t = document.querySelector('[data-home-today]'); const tab = document.getElementById('tab-nav');
      const pb = document.querySelector('[data-home-primary]').getBoundingClientRect();
      return { key: t.dataset.homeToday, primary: document.querySelector('[data-home-primary]').getAttribute('href'), primaryBottom: pb.bottom, tabTop: tab && tab.getBoundingClientRect().height ? tab.getBoundingClientRect().top : innerHeight,
        lib: (document.querySelector('.home-head a.home-lib') || {}).getAttribute?.('href'), times: document.querySelector('.home-head .home-times').innerText.trim(), timeEls: document.querySelectorAll('.home-head time').length,
        hstats: [...document.querySelectorAll('[data-hstat]')].map(k => k.dataset.hstat + '=' + k.querySelector('.home-stat-value b').innerText.trim()),
        statText: document.querySelector('.home-stats').innerText, sc: [...document.querySelectorAll('[data-home-sc]')].map(a => a.dataset.homeSc), details: document.getElementById('home-details').hidden,
        order: [...document.querySelectorAll('#home-details h2')].map(x => x.id), nextAfterStats: !!document.querySelector('.home-progress + .home-next + .home-scs') };
    });
    ok('[首頁] 新使用者：單一主要行動「開始學習新字義」', h.key === 'first-study' && h.primary === '#/review?start=1', JSON.stringify([h.key, h.primary]));
    ok('[首頁] 主要行動在手機首屏內且不被底部導覽遮住', h.primaryBottom <= h.tabTop, `${Math.round(h.primaryBottom)} ≤ ${Math.round(h.tabTop)}`);
    ok('[首頁] 標語下方：新使用者顯示學習時間說明 (無假時間)，接著「瀏覽分級字庫」連到分級字庫', h.timeEls === 0 && /開始學習後/.test(h.times) && h.lib === '#/library', JSON.stringify([h.times, h.lib]));
    ok('[首頁] 四格順序：字庫收錄／可學字義／已學字義／待複習字義，新使用者已學與待複習為 0', h.hstats.map(x => x.split('=')[0]).join() === 'entries,senses,learned,due' && h.hstats[2] === 'learned=0' && h.hstats[3] === 'due=0', h.hstats.join());
    ok('[首頁] 無紀錄不顯示假百分比或正確率', !/%|％|正確率/.test(h.statText), h.statText.replace(/\s+/g, ' '));
    ok('[首頁] 四格下方接續學習主按鈕，再接四個捷徑：錯題本、單字本、分析、計畫', h.nextAfterStats && h.sc.join() === 'errors,my,analytics,planner', h.sc.join());
    ok('[首頁] 詳細學習統計預設收合，順序：各級學習進度 → 字義熟悉度分布 → 個人學習紀錄 → 熟悉度計算規則', h.details === true && h.order.join() === 'h-years,h-dist,h-personal,h-rules', h.order.join());
    await p.click('[data-act="home-details"]'); await p.waitForTimeout(300);
    const opened = await p.evaluate(() => ({ hidden: document.getElementById('home-details').hidden, exp: document.querySelector('[data-act="home-details"]').getAttribute('aria-expanded'), st: JSON.parse(localStorage.getItem('vocab6000Lab.settings.v1')).homeDetails }));
    ok('[首頁] 展開詳細統計：aria-expanded 及偏好 (settings.v1 選填欄位) 同步', !opened.hidden && opened.exp === 'true' && opened.st === 'open', JSON.stringify(opened));
    await p.reload(); await p.waitForFunction(() => window.__v6kBooted === true); await p.waitForTimeout(400);
    ok('[首頁] 重新整理後記住展開狀態', await p.evaluate(() => !document.getElementById('home-details').hidden));
    await p.click('[data-act="home-details"]'); await p.waitForTimeout(300);
    await p.reload(); await p.waitForFunction(() => window.__v6kBooted === true); await p.waitForTimeout(400);
    const closed = await p.evaluate(() => ({ hidden: document.getElementById('home-details').hidden, st: JSON.parse(localStorage.getItem('vocab6000Lab.settings.v1')).homeDetails }));
    ok('[首頁] 收合後重新整理仍記住收合', closed.hidden && closed.st === 'closed', JSON.stringify(closed));
    await p.click('[data-act="home-details"]'); await p.waitForTimeout(300);
    const stat = await p.evaluate(async () => { const M = await import('/highschoolvocab6000/js/data.js'); const D = M.getData(); return { senses: D.entries.reduce((n, e) => n + e.senses.length, 0), entries: D.entries.length, txt: document.querySelector('[data-hstat="learned"] .home-stat-foot').innerText, e: document.querySelector('[data-hstat="entries"] b').innerText, s: document.querySelector('[data-hstat="senses"] b').innerText }; });
    ok('[首頁] 字庫收錄、可學字義及已學進度分母由資料動態計算', stat.txt.replace(/[^\d／]/g, '') === `0／${stat.senses}` && stat.e.replace(/\D/g, '') === String(stat.entries) && stat.s.replace(/\D/g, '') === String(stat.senses), `${stat.txt} / ${stat.e} / ${stat.s} / ${stat.entries} / ${stat.senses}`);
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
    const fbAxe = await (async () => { await answerCurrent(p, true); await scrollSettled(p); return axeRun(p); })();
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
    const hk = await p.evaluate(() => ({ key: document.querySelector('[data-home-today]').dataset.homeToday, quiz: document.querySelector('[data-stat="quiz"]').innerText.replace(/\s+/g, ' '), err: document.querySelector('[data-home-sc="errors"]').innerText.replace(/\s+/g, ' ') }));
    ok('[首頁] 交卷後：個人學習紀錄的測驗 1 次、最近分數與錯題本待加強數來自實際紀錄', /1\s*次/.test(hk.quiz) && /最近一次 \d+ 分/.test(hk.quiz) && /待加強/.test(hk.err) && hk.key !== 'quiz-draft', JSON.stringify(hk));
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
    await p.click('[data-rv="flip"]'); await p.waitForTimeout(250); await p.click('[data-rate="good"]'); await p.waitForTimeout(500);
    await p.click('#tab-nav a[href="#/"]'); await p.waitForTimeout(600);
    const hr = await p.evaluate(() => document.querySelector('[data-home-today]').dataset.homeToday + ' ' + document.querySelector('[data-home-primary]').getAttribute('href'));
    ok('[首頁] 智慧複習進行中：主要行動「繼續上次複習」(優先於單字卡)', hr === 'review-resume #/review?resume=1', hr);
    const hrec = await p.evaluate(async () => { const P = await import('/highschoolvocab6000/js/progress.js'); const D = (await import('/highschoolvocab6000/js/data.js')).getData(); const st = P.computeStats(D);
      return { text: document.querySelector('.home-next-text').innerText, times: [...document.querySelectorAll('.home-head time')].map(t => t.innerText), learned: document.querySelector('[data-hstat="learned"] b').innerText, foot: document.querySelector('[data-hstat="learned"] .home-stat-foot').innerText, due: document.querySelector('[data-hstat="due"] b').innerText, st: { learned: st.learnedSenses, senses: st.senses } }; });
    ok('[首頁] 有學習紀錄：首次／最近學習時間、已學字義進度及待複習數依實際紀錄顯示，接續文字顯示已完成張數', hrec.times.length === 2 && hrec.times.every(t => /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/.test(t)) && hrec.learned === String(hrec.st.learned) && hrec.st.learned >= 1 && hrec.foot.replace(/[^\d／]/g, '') === `${hrec.st.learned}／${hrec.st.senses}` && /^\d+$/.test(hrec.due) && /上次複習已完成 1／\d+ 張/.test(hrec.text), JSON.stringify(hrec));
    /* Howard 2026-12-16 補修：320px＋特大字級完整顯示「我的單字本」；手機版各級學習進度看得到可學／已學／已熟練字義 */
    await p.setViewportSize({ width: 320, height: 664 });
    await p.evaluate(async () => { const S = await import('/highschoolvocab6000/js/settings.js'); S.setSetting('fontScale', 'xl'); S.setSetting('homeDetails', 'open'); });
    await go(p, 'library'); await go(p, ''); await p.waitForTimeout(500);
    const narrow = await p.evaluate(async () => {
      const P = await import('/highschoolvocab6000/js/progress.js'); const D = (await import('/highschoolvocab6000/js/data.js')).getData(); const st = P.computeStats(D);
      const sc = [...document.querySelectorAll('.home-sc')].map(a => { const l = a.querySelector('.home-sc-label'); const ar = a.getBoundingClientRect(), lr = l.getBoundingClientRect(); return { t: l.textContent, full: lr.right <= ar.right - parseFloat(getComputedStyle(a).paddingRight) + 0.5 && l.scrollWidth <= Math.ceil(lr.width) + 1 }; });
      const tw = document.querySelector('.home-details .table-wrap');
      const cols = [...document.querySelectorAll('.home-details .year-table thead th')].filter(th => th.getBoundingClientRect().width > 0).map(th => th.innerText.replace(/\s+/g, ''));
      const rows = [...document.querySelectorAll('.home-details .year-table tbody tr')].map(tr => { const v = c => { const td = tr.querySelector(`[data-col="${c}"]`); const r = td.getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth ? td.firstChild.textContent.replace(/\D/g, '') : null; }; return [v('senses'), v('learned'), v('mastered')].join('/'); });
      const want = st.byYear.map(r => [r.senses, r.learned, r.mastered].join('/'));
      return { sc, cols: cols.join('|'), rows, want, overflow: tw.scrollWidth - tw.clientWidth, sw: document.documentElement.scrollWidth - innerWidth, learnedAny: st.byYear.some(r => r.learned > 0) };
    });
    ok('[首頁] 320px＋特大字級：四個捷徑名稱 (含「我的單字本」) 完整顯示不截斷', narrow.sc.every(x => x.full) && narrow.sw <= 0, JSON.stringify(narrow.sc));
    ok('[首頁] 手機 320px＋特大字級：各級學習進度顯示可學字義／已學字義／已熟練字義，數字與學習紀錄一致且表格不需橫向捲動', /可學字義\|已學字義\|已熟練字義/.test(narrow.cols) && narrow.rows.join() === narrow.want.join() && narrow.learnedAny && narrow.overflow <= 0, JSON.stringify({ cols: narrow.cols, rows: narrow.rows, overflow: narrow.overflow }));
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
    /* 7 種狀態文字 (Final Review：「本範圍無題」改「目前範圍無題」、「情境不允許」改「此測驗方式不適用」) */
    const LABELS = ['可用', '尚未開放', '目前範圍無題', '此測驗方式不適用', '未下載', '語音不可用', '資料載入失敗'];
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

  /* ---------- 4b. 學測模擬題載入失敗後的恢復 (Q01／DF05) 與非同步重繪的鍵盤焦點 (DF03／V05) ---------- */
  {
    const MOCK = '**/data/quiz/L*/gsat-mock.json';
    const mockState = p => p.evaluate(() => { const b = document.querySelector('.qz-type[data-v="gsat-mock"]'); return b ? { a: b.dataset.avail, tag: ((b.querySelector('.qz-avail-tag') || {}).innerText || '').replace(/[\s：]/g, ''), reason: (b.querySelector('.qz-avail') || {}).innerText || '', retry: !!document.querySelector('[data-qa="mock-retry"]') } : null; });
    const focusInfo = p => p.evaluate(() => { const a = document.activeElement; if (!a || a === document.body) return 'BODY'; if (a.matches('details.qz-adv > summary')) return 'adv-summary'; if (a.dataset.cfg) return `${a.dataset.cfg}=${a.dataset.v}`; if (a.dataset.qa) return 'qa:' + a.dataset.qa; return a.tagName + (a.id ? '#' + a.id : ''); });
    const waitAvail = (p, k, ms = 15000) => p.waitForFunction(k => { const b = document.querySelector('.qz-type[data-v="gsat-mock"]'); return !!b && b.dataset.avail === k; }, k, { timeout: ms }).then(() => true, () => false);
    const pollUntil = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };

    /* (a) 離線未下載 → 恢復連線 → 可用 (不切換範圍)；焦點在「更多範圍條件」 */
    {
      const p = await newPage(browser);
      let hits = 0, mode = 'hold';
      const held = [];
      await p.route(MOCK, r => { hits++; if (mode === 'pass') return r.continue(); if (mode === 'fail') return r.abort('internetdisconnected'); held.push(r); return undefined; });
      await boot(p, 'quiz');
      await p.waitForSelector('.qz-type[data-v="gsat-mock"]');
      const s0 = await mockState(p);
      await p.focus('details.qz-adv > summary');
      await p.context().setOffline(true);
      mode = 'fail';
      for (const r of held.splice(0)) await r.abort('internetdisconnected');
      const offOk = await waitAvail(p, 'offline');
      const off = await mockState(p), fOff = await focusInfo(p);
      ok('[學測模擬題] 載入中顯示「載入中」；離線載入失敗改為「未下載」、說明恢復連線後自動載入，並提供重新載入', s0 && s0.a === 'loading' && offOk && off.tag === '未下載' && /恢復連線後會自動載入/.test(off.reason) && off.retry, JSON.stringify({ s0: s0 && s0.a, off }));
      ok('[焦點] 載入失敗重繪後焦點仍在「更多範圍條件」(不掉回 BODY)', fOff === 'adv-summary', fOff);
      const h1 = hits;
      await p.waitForTimeout(400);
      ok('[學測模擬題] 離線時同一範圍不會每次重繪都重試 (等待恢復連線)', hits === h1, `${h1}→${hits}`);
      mode = 'pass';
      await p.context().setOffline(false);
      const onOk = await waitAvail(p, 'ok');
      const on = await mockState(p), fOn = await focusInfo(p);
      ok('[學測模擬題] 恢復連線：依目前範圍自動重試並改為「可用」，不必切換範圍', onOk && hits > h1 && on.tag === '可用' && !on.retry, `${JSON.stringify(on)}；請求 ${h1}→${hits}`);
      ok('[焦點] 重試成功重繪後焦點仍在「更多範圍條件」', fOn === 'adv-summary', fOn);
      ok('[學測模擬題] 離線／恢復流程無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
      await p.context().close();
    }

    /* (b) 線上載入失敗 → 「重新載入學測模擬題」(鍵盤操作)：仍失敗 → 再試成功 */
    {
      const p = await newPage(browser);
      let hits = 0, mode = 'fail';
      await p.route(MOCK, r => { hits++; return mode === 'pass' ? r.continue() : r.abort('failed'); });
      await boot(p, 'quiz');
      const fOk = await waitAvail(p, 'failed');
      const st = await mockState(p);
      ok('[學測模擬題] 線上載入失敗：顯示「資料載入失敗」並指向「重新載入學測模擬題」按鈕', fOk && st.tag === '資料載入失敗' && st.retry && /重新載入學測模擬題/.test(st.reason), JSON.stringify(st));
      await p.focus('details.qz-adv > summary');
      const h0 = hits;
      await p.waitForTimeout(300);
      ok('[焦點] 失敗狀態下焦點停留在「更多範圍條件」', (await focusInfo(p)) === 'adv-summary' && hits === h0, `${await focusInfo(p)}／請求 ${h0}→${hits}`);
      await p.focus('[data-qa="mock-retry"]'); await p.keyboard.press('Enter');
      const again = await pollUntil(async () => hits > h0 && (await mockState(p)).a === 'failed');
      const f1 = await focusInfo(p);
      ok('[學測模擬題] 按「重新載入」會依目前範圍重試；仍失敗時維持「資料載入失敗」', again, `請求 ${h0}→${hits}`);
      ok('[焦點] 重試後按鈕暫時消失時，焦點移到學測模擬題卡片 (不掉回 BODY)', f1 === 'types=gsat-mock', f1);
      mode = 'pass';
      await p.focus('[data-qa="mock-retry"]'); await p.keyboard.press('Enter');
      const okNow = await waitAvail(p, 'ok');
      const f2 = await focusInfo(p);
      ok('[學測模擬題] 再按「重新載入」成功後改為「可用」', okNow && !(await mockState(p)).retry, JSON.stringify(await mockState(p)));
      ok('[焦點] 重試成功後焦點在學測模擬題卡片', f2 === 'types=gsat-mock', f2);
      axeOk('[無障礙] 測驗設定 (學測模擬題重試後) axe critical／serious 0', await axeRun(p));
      await p.context().close();
    }

    /* (c) 載入期間切換範圍：完成後依「當下」範圍更新；焦點保留 */
    {
      const p = await newPage(browser);
      let mode = 'hold';
      const held = [], urls = [];
      await p.route(MOCK, r => { urls.push(r.request().url()); if (mode === 'pass') return r.continue(); held.push(r); return undefined; });
      await boot(p, 'quiz');
      await p.waitForSelector('.qz-type[data-v="gsat-mock"]');
      const s0 = await mockState(p);
      await p.click('.chip[data-cfg="years"][data-v="3"]'); await p.waitForTimeout(300);
      const s1 = await mockState(p);
      const fChip = await focusInfo(p);
      mode = 'pass';
      for (const r of held.splice(0)) await r.continue();
      const okA = await waitAvail(p, 'ok');
      const f = await focusInfo(p);
      ok('[學測模擬題] 載入期間切換範圍 (Level 3)：期間顯示「載入中」，完成後依新範圍顯示「可用」', s0.a === 'loading' && s1.a === 'loading' && okA, JSON.stringify({ s0: s0.a, s1: s1.a, req: urls.length }));
      ok('[焦點] 載入成功重繪後焦點仍在剛按的範圍按鈕', fChip === 'years=3' && f === 'years=3', `${fChip} → ${f}`);
      await p.context().close();
    }
    /* (d) 載入失敗後切換到另一個範圍 → 以新範圍重試 (失敗紀錄依範圍區分) */
    {
      const p = await newPage(browser);
      let mode = 'fail';
      const urls = [];
      await p.route(MOCK, r => { urls.push(r.request().url()); return mode === 'pass' ? r.continue() : r.abort('failed'); });
      await boot(p, 'quiz');
      await p.waitForSelector('.qz-type[data-v="gsat-mock"]');
      const failedAll = await waitAvail(p, 'failed');
      const n0 = urls.length;
      mode = 'pass';
      await p.evaluate(() => { const d = document.querySelector('details.qz-adv'); if (d) d.open = true; });
      await p.click('.chip[data-cfg="years"][data-v="5"]');
      await p.focus('details.qz-adv > summary');
      const okB = await waitAvail(p, 'ok');
      const fB = await focusInfo(p);
      ok('[學測模擬題] 失敗後切換到另一個範圍：以新範圍重試並更新狀態', failedAll && okB && urls.length > n0, JSON.stringify({ failedAll, ...(await mockState(p)), req: `${n0}→${urls.length}` }));
      ok('[焦點] 新範圍載入完成後焦點仍在「更多範圍條件」', fB === 'adv-summary', fB);
      await p.context().close();
    }
  }

  /* ---------- 4c. 題數不足時的實際組卷 (Q03) ---------- */
  {
    const p = await newPage(browser, { kind: 'mobile' });
    await boot(p, 'quiz');
    await p.waitForSelector('.qz-type[data-v="gsat-mock"]'); await p.waitForTimeout(800);
    await p.click('.fc-mode[data-cfg="mode"][data-v="custom"]'); await p.waitForTimeout(250);
    await p.click('.qz-type[data-v="matching"]'); await p.waitForTimeout(150);
    const onKeys = () => p.evaluate(() => [...document.querySelectorAll('.qz-type[aria-checked="true"]')].map(e => e.dataset.v));
    for (const k of (await onKeys()).filter(k => k !== 'matching')) { await p.click(`.qz-type[data-v="${k}"]`); await p.waitForTimeout(150); }
    await p.click('[data-cfg="size"][data-v="50"]'); await p.waitForTimeout(300);
    const sum = await p.evaluate(() => ({
      kv: Object.fromEntries([...document.querySelectorAll('.qz-summary .fc-sum-kv dd[data-k]')].map(d => [d.dataset.k, d.textContent.replace(/\s+/g, ' ').trim()])),
      note: [...document.querySelectorAll('.qz-summary .fc-sum-note')].map(n => n.textContent.trim()).join(' '),
      start: document.querySelector('[data-qa="start"]').textContent.replace(/\s+/g, ' ').trim(),
    }));
    const types = await onKeys();
    ok('[測驗摘要] 題數不足 (只選配對題、選 50 題)：本次題數自動降為可用題數，顯示調整提示與預估時間', types.join() === 'matching' && sum.kv.available === '15' && /^15/.test(sum.kv.n) && /約 \d+ 分/.test(sum.kv.est) && sum.note.includes('最多只能出 15 題') && sum.start.includes('(15 題)'), JSON.stringify(sum));
    await p.click('[data-qa="start"]'); await p.waitForSelector('.qz-card', { timeout: 15000 });
    const cnt = await p.evaluate(() => (document.querySelector('.qz-count') || {}).textContent || '');
    const items = await p.evaluate(async () => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); return d ? d.questions.length : -1; });
    ok('[測驗摘要] 題數不足：實際組卷題數與摘要一致 (15 題)', /\/\s*15\s*題/.test(cnt) && items === 15, `${cnt.replace(/\s+/g, ' ').trim()}／草稿題數 ${items}`);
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
    ok('[字庫語音] 不支援語音：按鈕標示不可用並說明，不顯示虛假成功', nb === 'true|這個瀏覽器不支援語音播放' && /不支援語音/.test(toastTxt) && !(await n.evaluate(() => !!document.querySelector('.say-btn.speaking'))), `${nb} / ${toastTxt}`);
    axeOk('[無障礙] 字庫 (手機深色、無語音) axe critical／serious 0', await axeRun(n));
    await n.context().close();
  }

  /* ---------- 5b. 分級字庫搜尋：完整詞頭優先 (Howard 追加補修) ---------- */
  {
    const p = await newPage(browser);
    await boot(p, 'library');
    const r = await p.evaluate(async () => {
      const S = await import('/highschoolvocab6000/js/search.js'); const D = (await import('/highschoolvocab6000/js/data.js')).getData();
      const hw = x => x.items.map(i => i.e.headword);
      const st = { ...S.defaultState(), q: 'course' };
      const a = S.filterAndSort(D, st, { all: true, exactFirst: true }), plain = S.filterAndSort(D, st, { all: true });
      const course = D.allEntries.find(e => e.headword === 'course');
      const otherLv = [1, 2, 3, 4, 5, 6].find(n => n !== course.ceecLevel);
      const lvA = S.filterAndSort(D, { ...st, ceecLevels: [otherLv] }, { all: true, exactFirst: true }), lvP = S.filterAndSort(D, { ...st, ceecLevels: [otherLv] }, { all: true });
      const desc = S.filterAndSort(D, { ...st, sort: 'alphaDesc' }, { all: true, exactFirst: true });
      const ceec = S.filterAndSort(D, { ...st, sort: 'ceec' }, { all: true, exactFirst: true }), ceecP = S.filterAndSort(D, { ...st, sort: 'ceec' }, { all: true });
      const noEn = S.filterAndSort(D, { ...st, scopes: ['zh', 'pos', 'ex'] }, { all: true, exactFirst: true }), noEnP = S.filterAndSort(D, { ...st, scopes: ['zh', 'pos', 'ex'] }, { all: true });
      const an = S.filterAndSort(D, { ...S.defaultState(), q: 'an' }, { all: true, exactFirst: true });
      const empty = S.filterAndSort(D, S.defaultState(), { all: true, exactFirst: true });
      return { a: hw(a), n: a.entryCount, s: a.senseCount, plain: hw(plain), courseId: course.entryId, otherLv, lvA: hw(lvA), lvP: hw(lvP), desc: hw(desc), ceec: hw(ceec), ceecP: hw(ceecP), noEn: hw(noEn), noEnP: hw(noEnP), an: hw(an).slice(0, 3), firstAZ: empty.items[0].e.entryId };
    });
    ok('[字庫搜尋] 全部級別、四種範圍：course 第一筆，結果仍為 57 個詞條、60 個字義', r.a[0] === 'course' && r.n === 57 && r.s === 60, `${r.a.slice(0, 3).join('、')}／${r.n}／${r.s}`);
    ok('[字庫搜尋] 其餘命中結果維持原本 A → Z (例句、中文、詞性命中仍保留)', JSON.stringify(r.a.slice(1)) === JSON.stringify(r.plain.filter(h => h !== 'course')) && r.a.length === r.plain.length);
    ok('[字庫搜尋] 完整相符的詞形／搜尋形式排在其次 (an → a/an)', r.an[0] === 'a/an', r.an.join('、'));
    ok('[字庫搜尋] 篩選排除 course 時 (只看其他級別)，置頂規則遵守篩選結果', !r.lvA.includes('course') && JSON.stringify(r.lvA) === JSON.stringify(r.lvP), `Level ${r.otherLv}：${r.lvA.slice(0, 3).join('、')}`);
    ok('[字庫搜尋] 其他排序 (Z → A、官方順序) 及未選英文單字範圍時行為不變', JSON.stringify(r.desc) === JSON.stringify(r.plain.slice().reverse()) && JSON.stringify(r.ceec) === JSON.stringify(r.ceecP) && JSON.stringify(r.noEn) === JSON.stringify(r.noEnP));
    const ui = async q => {
      await p.locator('main input[type="search"]').first().fill(q); await p.waitForTimeout(900);
      return p.evaluate(() => ({ first: (document.querySelector('article[data-eid]') || {}).dataset?.eid || null, n: document.querySelector('[data-count="entries"]').innerText, s: document.querySelector('[data-count="senses"]').innerText }));
    };
    const u1 = await ui('course'), u2 = await ui('COURSE'), u3 = await ui('  course  ');
    ok('[字庫搜尋] 畫面：course／COURSE／前後空白的 course 第一筆都是 course (57／60)', [u1, u2, u3].every(u => u.first === r.courseId && u.n === '57' && u.s === '60'), JSON.stringify([u1, u2, u3]));
    await p.click('[data-letter="d"]'); await p.waitForTimeout(700);
    const u4 = await p.evaluate(() => ({ ids: [...document.querySelectorAll('article[data-eid]')].map(a => a.dataset.eid), n: document.querySelector('[data-count="entries"]').innerText }));
    ok('[字庫搜尋] 畫面：字母 D 篩選排除 course 時不顯示 course', !u4.ids.includes(r.courseId) && Number(u4.n) === u4.ids.length, JSON.stringify(u4));
    await p.click('[data-letter=""]'); await p.waitForTimeout(500);
    const u5 = await ui('');
    ok('[字庫搜尋] 清空搜尋後回到一般 A → Z 排序', u5.first === r.firstAZ, JSON.stringify(u5));
    ok('[字庫搜尋] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    if (SHOTS) await p.screenshot({ path: join(SHOTS, 'p52-library-course.png') });
    await p.context().close();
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

  /* ---------- 7. V01：5 種寬度 × 雙主題 × 4 字級 × 17 畫面 (680 組)：無水平溢位、唯一 h1；V03 24px ---------- */
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
    await ctx.addInitScript(() => { try { if (!sessionStorage.getItem('__p52v01')) { sessionStorage.setItem('__p52v01', '1'); localStorage.setItem('vocab6000Lab.guide.v1', JSON.stringify({ done: true })); } } catch (e) { /* noop */ } });
    const p = await ctx.newPage();
    p.errs = []; p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
    await boot(p, 'quiz');
    /* 測驗結果與作答中畫面：實際作答產生 (結果 1 份＋未交卷草稿 1 份) */
    await p.click('[data-qa="start"]'); await p.waitForSelector('.qz-card', { timeout: 15000 });
    for (let k = 0; k < 40; k++) {
      await answerCurrent(p, k % 3 === 0);
      await p.click('[data-qz="next"]'); await p.waitForTimeout(120);
      if (await p.evaluate(async () => !(await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft())) break;
    }
    await p.waitForTimeout(600);
    const resId = await p.evaluate(async () => { const a = (await import('/highschoolvocab6000/js/quiz/qstore.js')).allAttempts().find(x => x.status === 'submitted'); return a && a.attemptId; });
    await go(p, 'quiz'); await p.waitForTimeout(400);
    await p.click('[data-qa="start"]'); await p.waitForSelector('.qz-card', { timeout: 15000 });
    await answerCurrent(p, false);
    const runId = await p.evaluate(async () => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); return d && d.attemptId; });
    ok('[V01 準備] 產生測驗結果與未交卷草稿', !!resId && !!runId, `${resId}／${runId}`);
    const setS = (k, v) => p.evaluate(async ([k, v]) => { (await import('/highschoolvocab6000/js/settings.js')).setSetting(k, v); }, [k, v]);
    const SCREENS = [
      ['home', ''], ['library', 'library'], ['detail', null], ['flashcards', 'flashcards'], ['review', 'review'], ['quiz', 'quiz'],
      ['runner', `quiz?run=${encodeURIComponent(runId)}`], ['result', `quiz?result=${encodeURIComponent(resId)}`], ['errors', 'my?tab=errors'], ['my', 'my'],
      ['planner', 'planner'], ['analytics', 'analytics'], ['gsat', 'gsat'], ['sprint', 'review?tab=sprint'], ['tools', 'tools'], ['settings', 'settings'], ['more', null],
    ];
    const measure = () => p.evaluate(() => {
      const de = document.documentElement;
      const vis = el => { const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return s.visibility !== 'hidden' && s.display !== 'none' && b.width > 0 && b.height > 0; };
      const inter = [...document.querySelectorAll('#main button, #main a[href], #main summary, #main [role=button], #tab-nav a, #tab-nav button, .drawer.open button, .drawer.open a[href]')].filter(vis);
      const tiny = inter.filter(el => { const b = el.getBoundingClientRect(); return (b.width < 24 || b.height < 24) && !el.closest('p, li, .section-note, .site-credit, .credit, .about'); });
      return { over: de.scrollWidth - de.clientWidth, h1: document.querySelectorAll('h1').length, tiny: tiny.map(el => (el.getAttribute('aria-label') || el.innerText || el.className).trim().slice(0, 24)) };
    });
    const cells = [], bad = [], h1bad = [], tinyBad = [];
    for (const theme of ['light', 'dark']) {
      await setS('theme', theme);
      for (const width of [320, 390, 768, 1024, 1366]) {
        await p.setViewportSize({ width, height: width < 768 ? 844 : 900 });
        for (const fs of ['sm', 'md', 'lg', 'xl']) {
          await setS('fontScale', fs);
          for (const [name, hash] of SCREENS) {
            let m;
            if (name === 'detail') {
              await setS('viewMode', 'compact'); await go(p, 'library'); await p.waitForTimeout(150);
              await p.locator('.tile-main').first().click(); await p.waitForTimeout(350);
              m = await measure(); m.sheet = await p.evaluate(() => !!document.querySelector('.drawer.open'));
              await p.keyboard.press('Escape'); await p.waitForTimeout(150); await setS('viewMode', 'card');
            } else if (name === 'more') {
              await go(p, ''); await p.waitForTimeout(100);
              const vis = await p.evaluate(() => { const b = document.querySelector('#tab-nav [data-act="more"]'); return !!b && b.getBoundingClientRect().width > 0; });
              if (vis) { await p.click('#tab-nav [data-act="more"]'); await p.waitForTimeout(350); }
              m = await measure(); m.sheet = vis;
              if (vis) { await p.keyboard.press('Escape'); await p.waitForTimeout(150); }
            } else { await go(p, hash); await p.waitForTimeout(name === 'runner' || name === 'result' ? 400 : 120); m = await measure(); }
            const id = `${width}/${theme}/${fs}/${name}`;
            cells.push({ id, over: m.over, h1: m.h1 });
            if (m.over > 0) bad.push(`${id} +${m.over}px`);
            if (m.h1 !== 1) h1bad.push(`${id} h1=${m.h1}`);
            if (fs === 'md' && m.tiny.length) tinyBad.push(`${width}/${theme} ${name}: ${m.tiny.slice(0, 3).join('、')}(${m.tiny.length})`);
            if (name === 'detail' && !m.sheet) bad.push(`${id} 詳細面板未開啟`);
          }
        }
      }
    }
    await setS('fontScale', 'md'); await setS('theme', 'light');
    ok(`[響應式] V01：5 種寬度 × 雙主題 × 4 字級 × 17 畫面 = ${cells.length} 組無水平溢位`, cells.length === 680 && !bad.length, bad.slice(0, 8).join(' | '));
    ok('[響應式] V01：680 組每頁唯一 h1', cells.length === 680 && !h1bad.length, h1bad.slice(0, 8).join(' | '));
    ok('[觸控] V03：17 畫面 × 5 寬度 × 雙主題 (標準字級) 互動元素皆 ≥ 24px (句中連結例外)', !tinyBad.length, tinyBad.slice(0, 8).join(' | '));
    ok('[響應式] V01 檢查過程無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    if (args.out) writeFileSync(args.out.replace(/\.json$/, '') + '-v01-matrix.json', JSON.stringify({ screens: SCREENS.map(x => x[0]), widths: [320, 390, 768, 1024, 1366], themes: ['light', 'dark'], fontScales: ['sm', 'md', 'lg', 'xl'], cells }, null, 1));
    await ctx.close();
  }

  /* ---------- 7b. V03：主要操作 44px (手機 iPhone 13、標準字級，逐項量測) ---------- */
  {
    const p = await newPage(browser, { kind: 'mobile' });
    await boot(p);
    const M = sels => p.evaluate(sels => sels.map(([name, sel]) => {
      const els = [...document.querySelectorAll(sel)].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
      return { name, n: els.length, h: els.length ? Math.round(Math.min(...els.map(e => e.getBoundingClientRect().height))) : null, w: els.length ? Math.round(Math.min(...els.map(e => e.getBoundingClientRect().width))) : null };
    }), sels);
    const rows = [];
    rows.push(...(await M([['底部導覽 6 鍵', '#tab-nav .tab'], ['首頁主要行動', '.home-today-go'], ['瀏覽分級字庫', '.home-lib'], ['展開詳細學習統計', '.home-details-fold'], ['首頁捷徑', '.home-sc']])));
    await go(p, 'library'); rows.push(...(await M([['字庫搜尋框', 'main input[type="search"]']])));
    await go(p, 'flashcards'); rows.push(...(await M([['單字卡開始', '[data-fc="start"]']])));
    await go(p, 'review'); rows.push(...(await M([['智慧複習主要按鈕', 'main .btn.primary']])));
    await go(p, 'quiz'); await p.waitForTimeout(600);
    rows.push(...(await M([['測驗開始', '[data-qa="start"]'], ['測驗方式', '.fc-mode[data-cfg="mode"]'], ['題型卡片', '.qz-type'], ['更多範圍條件', 'details.qz-adv > summary'], ['題型分組標題', 'details.qz-tgroup > summary'], ['錯題本入口 (單行)', '.qz-eb-link']])));
    await p.click('[data-qa="start"]'); await p.waitForSelector('.qz-card', { timeout: 15000 });
    rows.push(...(await M([['作答選項', '.qz-opt, [data-opt]'], ['檢查答案', '[data-qz="check"]']])));
    await go(p, 'settings'); rows.push(...(await M([['設定區塊標題', '.set-sum'], ['全部展開／收合', '[data-act="folds-all"]']])));
    await go(p, ''); await p.click('#tab-nav [data-act="more"]'); await p.waitForTimeout(400);
    rows.push(...(await M([['更多選單項目', '#more-sheet .nav-item, .more-nav .nav-item']])));
    const small = rows.filter(r => !r.n || r.h < 44 || r.w < 44);
    ok('[觸控] V03：主要操作 (底部導覽、首頁主要行動／瀏覽分級字庫／捷徑／詳細統計、開始測驗、題型、作答選項、設定標題、更多選單等 19 類) 皆 ≥ 44px', !small.length, (small.length ? small : rows).map(r => `${r.name} ${r.n} 個 ${r.w}×${r.h}`).join('；'));
    if (args.out) writeFileSync(args.out.replace(/\.json$/, '') + '-v03-touch44.json', JSON.stringify(rows, null, 1));
    await p.context().close();
  }

  /* ---------- 7c. V06：控制項邊框與焦點指示對比 (雙主題；WCAG 1.4.11 ≥ 3:1；停用控制項依 WCAG 例外) ---------- */
  {
    const out = [];
    for (const theme of ['light', 'dark']) {
      const p = await newPage(browser, { theme });
      await boot(p, 'quiz'); await p.waitForTimeout(600);
      await p.click('details.qz-adv > summary'); await p.waitForTimeout(200);
      const r = await p.evaluate(() => {
        const rgb = c => { const k = c.match(/color\(srgb ([^)]+)\)/); if (k) { const v = k[1].split(/[ /]+/).filter(Boolean).map(Number); return { r: v[0] * 255, g: v[1] * 255, b: v[2] * 255, a: v.length > 3 ? v[3] : 1 }; } const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 }; };
        const blend = (c, bg) => (c.a >= 1 ? c : { r: c.r * c.a + bg.r * (1 - c.a), g: c.g * c.a + bg.g * (1 - c.a), b: c.b * c.a + bg.b * (1 - c.a), a: 1 });
        const lum = c => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
        const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const bgOf = el => { for (let e = el.parentElement; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c && c.a > 0.5) return c; } return rgb(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255 }; };
        const res = [];
        /* 未選取控制項的邊框：有文字標籤的按鈕以文字辨識，WCAG 1.4.11 不要求邊界 3:1 → 只記錄 (採 Design v1.2 --border token) */
        const NOTE = '有文字標籤的按鈕，以文字辨識；WCAG 1.4.11 不要求邊界 3:1 (採 Design v1.2 --border)';
        const el1 = sel => [...document.querySelectorAll(sel)].find(e => e.getBoundingClientRect().width > 0 && !e.disabled && e.getAttribute('aria-disabled') !== 'true');
        const border = (name, sel, must) => { const el = el1(sel); if (!el) return res.push({ name, missing: true }); const st = getComputedStyle(el); const bg = bgOf(el); const c = rgb(st.borderTopColor); if (!c || c.a === 0 || parseFloat(st.borderTopWidth) === 0) return res.push({ name, note: '無邊框 (以底色與文字辨識)', exempt: true }); const x = { name, ratio: +cr(blend(c, bg), bg).toFixed(2) }; if (!must) { x.exempt = true; x.note = NOTE; } res.push(x); };
        /* 選取狀態的指示 (邊框或內框) 必須 ≥ 3:1 */
        const ring = (name, sel) => { const el = el1(sel); if (!el) return res.push({ name, missing: true }); const st = getComputedStyle(el); const bg = bgOf(el); const seg = st.boxShadow.split(/,(?![^(]*\))/).find(x => /inset/.test(x)); const c = seg ? rgb(seg) : null; if (!c) return res.push({ name, missing: true, note: st.boxShadow }); res.push({ name, ratio: +cr(blend(c, bg), bg).toFixed(2) }); };
        border('未選取：範圍按鈕 (chip) 邊框', '.chip[data-cfg="source"][aria-pressed="false"]', false);
        border('未選取：題型卡片邊框', '.qz-type[data-avail="ok"][aria-checked="false"]', false);
        border('未選取：測驗方式卡片邊框', '.fc-mode[data-cfg="mode"][aria-checked="false"]', false);
        border('選取：範圍按鈕 (chip) 邊框', '.chip[data-cfg="source"][aria-pressed="true"]', true);
        border('選取：題型卡片邊框', '.qz-type[aria-checked="true"]', true);
        border('選取：測驗方式卡片邊框', '.fc-mode[data-cfg="mode"][aria-checked="true"]', true);
        ring('選取：分段按鈕內框', '.toggle-group.fc-seg button[aria-pressed="true"]');
        const root = getComputedStyle(document.documentElement);
        const focus = rgb((() => { const d = document.createElement('div'); d.style.color = root.getPropertyValue('--focus'); document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })());
        const ctrl = rgb((() => { const d = document.createElement('div'); d.style.color = root.getPropertyValue('--control-border'); document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })());
        const bgPage = rgb(getComputedStyle(document.body).backgroundColor) || bgOf(document.body);
        const card = document.querySelector('.card'); const bgCard = rgb(getComputedStyle(card).backgroundColor);
        res.push({ name: '焦點指示 (--focus) vs 頁面背景', ratio: +cr(focus, bgPage).toFixed(2) }, { name: '焦點指示 (--focus) vs 卡片背景', ratio: +cr(focus, bgCard).toFixed(2) });
        res.push({ name: '輸入框／下拉選單邊框 (--control-border) vs 頁面背景', ratio: +cr(ctrl, bgPage).toFixed(2) }, { name: '輸入框／下拉選單邊框 (--control-border) vs 卡片背景', ratio: +cr(ctrl, bgCard).toFixed(2) });
        const dis = [...document.querySelectorAll('.qz-type[aria-disabled="true"], button:disabled')].find(e => e.getBoundingClientRect().width > 0);
        if (dis) res.push({ name: '停用控制項文字 (WCAG 1.4.3／1.4.11 例外，僅記錄)', ratio: +cr(rgb(getComputedStyle(dis).color), bgOf(dis)).toFixed(2), exempt: true });
        return res;
      });
      /* 實際以鍵盤 Tab 移到按鈕：outline 寬度與顏色 */
      await p.keyboard.press('Tab'); await p.keyboard.press('Tab');
      const ring = await p.evaluate(() => { const a = document.activeElement; const s = getComputedStyle(a); return { tag: a.tagName, style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor }; });
      r.push({ name: `鍵盤焦點外框 (${ring.tag})`, ring: `${ring.style} ${ring.width}px ${ring.color}`, ok: ring.style !== 'none' && ring.width >= 2 });
      out.push(...r.map(x => ({ theme, ...x })));
      await p.context().close();
    }
    const fails = out.filter(x => !x.exempt && (x.missing || (x.ratio != null && x.ratio < 3) || x.ok === false));
    ok('[對比] V06：雙主題選取狀態指示、輸入框邊框、焦點指示皆 ≥ 3:1，鍵盤焦點有 ≥ 2px 外框 (未選取按鈕邊框依 WCAG 1.4.11 例外記錄)', !fails.length, (fails.length ? fails : out).map(x => `${x.theme} ${x.name} ${x.ratio ?? x.ring ?? ''}`).join('；').slice(0, 900));
    if (args.out) writeFileSync(args.out.replace(/\.json$/, '') + '-v06-contrast.json', JSON.stringify(out, null, 1));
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
      const home = await p.evaluate(() => ({ today: !!document.querySelector('[data-home-today]'), learned: document.querySelector('[data-hstat="learned"] .home-stat-value b').innerText.trim() }));
      ok('[再升級] 回到 5.2：紀錄一致、首頁四格已學字義＝3、可讀取上一版備份、無錯誤', sBack.learned === s52.learned && sBack.fav === s52.fav && home.today && home.learned === '3' && newImp.ok && !p.errs.length, JSON.stringify({ home, newImp, errs: p.errs.slice(0, 1) }));
    } finally {
      await ctx.close();
      if (srv2) srv2.kill();
      rmSync(OLD, { recursive: true, force: true });
    }
  }
  /* ---------- 8b. D02：備份 formatVersion 1～6 匯入、7 以上拒絕、合併／覆蓋規則、匯入前安全備份與還原 (backup.js 未修改；於 5.2 介面執行) ---------- */
  {
    const p = await newPage(browser);
    await boot(p);
    const r = await p.evaluate(async () => {
      const S = await import('/highschoolvocab6000/js/store.js'); const B = await import('/highschoolvocab6000/js/backup.js'); const D = (await import('/highschoolvocab6000/js/data.js')).getData();
      const es = D.entries.slice(10, 14); const sid = i => es[i].senses[0].senseId;
      const lv = () => Object.fromEntries(es.map((e, i) => [i, S.getSenseLevel(sid(i))]));
      S.change(es.slice(0, 3).map((e, i) => ({ kind: 'sense', id: sid(i), entryId: e.entryId, level: i + 1 })), 'E2E');
      S.change([{ kind: 'entry', id: es[0].entryId, fav: true }], 'E2E');
      await new Promise(r => setTimeout(r, 300));
      const full = await B.buildBackup();
      const out = { full: full.formatVersion, versions: {} };
      /* 依 docs/BACKUP-FORMAT.md §6：各版新增的區塊 (舊版沒有的欄位移除) */
      const ADDED = { 2: ['srs'], 3: ['quiz', 'quizSettings'], 4: ['planner'], 5: ['analytics'], 6: ['mine', 'prefs', 'flashcardSession', 'integrity', 'app'] };
      for (const v of [1, 2, 3, 4, 5, 6]) {
        const o = JSON.parse(JSON.stringify(full)); o.formatVersion = v;
        Object.entries(ADDED).forEach(([k, fields]) => { if (Number(k) > v) fields.forEach(f => delete o[f]); });
        if (v < 6) delete o.integrity;
        S.change(es.slice(0, 3).map((e, i) => ({ kind: 'sense', id: sid(i), entryId: e.entryId, level: 0 })), 'E2E reset');
        const x = await B.parseBackup(o);
        const ap = x.ok ? await B.applyBackup(x, 'replace', { noSafety: true, allowNoSafety: true }) : null;
        const l = lv();
        out.versions[v] = { ok: x.ok, integrity: x.integrity, errors: ap ? ap.errors.length : -1, restored: l[0] === 1 && l[1] === 2 && l[2] === 3, fav: S.isEntryFav(es[0].entryId) };
      }
      const o7 = JSON.parse(JSON.stringify(full)); o7.formatVersion = 7;
      const x7 = await B.parseBackup(o7); out.v7 = { ok: x7.ok, error: x7.error || '' };
      /* 合併：同一字義以 updatedAt 較新者為準；檔案獨有的字義加入；目前獨有的保留 */
      const now = Date.now();
      S.change([{ kind: 'sense', id: sid(0), entryId: es[0].entryId, level: 4 }, { kind: 'sense', id: sid(3), entryId: es[3].entryId, level: 2 }], 'E2E merge base');
      await new Promise(r => setTimeout(r, 200));
      const mf = { ...JSON.parse(JSON.stringify(full)), senses: [
        { id: sid(0), entryId: es[0].entryId, level: 1, updatedAt: now - 86400000 },   // 較舊 → 保留目前的 4
        { id: sid(1), entryId: es[1].entryId, level: 4, updatedAt: now + 60000 },      // 較新 → 改為 4 (熟悉度 0～4)
      ] };
      delete mf.integrity; mf.counts = { ...(mf.counts || {}), senses: 2 };
      const xm = await B.parseBackup(mf); const am = await B.applyBackup(xm, 'merge', { noSafety: true, allowNoSafety: true });
      const lm = lv();
      out.merge = { errors: am.errors.length, keepNewer: lm[0] === 4, takeNewer: lm[1] === 4, keepOwn: lm[3] === 2 };
      const again = await B.applyBackup(await B.parseBackup(mf), 'merge', { noSafety: true, allowNoSafety: true }); const lm2 = lv();
      out.mergeIdempotent = again.errors.length === 0 && JSON.stringify(lm2) === JSON.stringify(lm);
      /* 覆蓋：先清除目前紀錄再匯入；匯入前自動建立安全備份，可一鍵還原 */
      const before = lv();
      const xr = await B.parseBackup(full); const ar = await B.applyBackup(xr, 'replace', {});
      const lr = lv();
      const info = await B.safetyInfo();
      out.replace = { errors: ar.errors.length, safetySaved: ar.safetySaved, cleared: lr[3] === 0, fromFile: lr[0] === 1 && lr[1] === 2 && lr[2] === 3, safety: !!info && /覆蓋還原前/.test(info.reason) };
      const rs = await B.restoreSafety(); const lb = lv();
      out.restore = { ok: rs.ok, back: JSON.stringify(lb) === JSON.stringify(before) };
      return out;
    });
    const vs = Object.entries(r.versions);
    ok('[備份] D02：formatVersion 1～6 備份皆可在 5.2 匯入 (覆蓋還原後熟悉度、收藏一致)', vs.length === 6 && vs.every(([, x]) => x.ok && !x.errors && x.restored && x.fav), JSON.stringify(r.versions));
    ok('[備份] D02：formatVersion 7 (較新版本) 拒絕且不變更紀錄', !r.v7.ok && /較新/.test(r.v7.error), r.v7.error);
    ok('[備份] D02：合併匯入依 updatedAt 保留較新者、加入檔案獨有、保留目前獨有；重複匯入結果相同', r.merge.errors === 0 && r.merge.keepNewer && r.merge.takeNewer && r.merge.keepOwn && r.mergeIdempotent, JSON.stringify({ merge: r.merge, idem: r.mergeIdempotent }));
    ok('[備份] D02：覆蓋還原先清除再匯入，且匯入前自動建立安全備份 (safetyBackup)', r.replace.errors === 0 && r.replace.safetySaved && r.replace.cleared && r.replace.fromFile && r.replace.safety, JSON.stringify(r.replace));
    ok('[備份] D02：「還原到匯入前」回到覆蓋前的紀錄', r.restore.ok && r.restore.back, JSON.stringify(r.restore));
    ok('[備份] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    await p.context().close();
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
