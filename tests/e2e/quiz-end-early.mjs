#!/usr/bin/env node
/* ==========================================================================
   測驗提早交卷／結束 E2E (Playwright Chromium，正式 data/)
   用法：node tests/e2e/quiz-end-early.mjs [--port 8823] [--out e2e-quiz-end-early.json] [--axe <axe.min.js>] [--shots <截圖資料夾>]
   測試：
     E01 手機練習模式：頂端計時旁有「結束」，不必捲動就看得到；頁尾不再有小字連結 (全頁只有一個提早結束按鈕)
     E02 練習模式作答 3 題後按「結束」：視窗列出剩餘時間及 7 題未作答題號；「繼續練習」不交卷、草稿保留；
         「結束並查看結果」→ 結果頁，紀錄 submitReason＝early、答對 3、未作答 7
     E03 練習模式每一題都已確認答案：按「結束」直接到結果頁 (submitReason＝finish)，不再多一個視窗
     E04 考試模式：每一題頂端都有「交卷」；非最後一題下方沒有「交卷」；最後一題下方是主要「交卷」，
         手機最後一題的停用「下一題」隱藏，作答列維持一列
     E05 考試模式作答 2 題後按頂端「交卷」：視窗有剩餘時間、8 題未作答；「回去作答」到第 3 題；
         「確定交卷」→ 結果頁，紀錄 submitReason＝manual，交卷時剩餘時間 > 0
     E06 不限時：確認視窗沒有剩餘時間列
     E07 暫停中也可提早交卷
     E08 版面：320／390／768／1280px × 淺色／深色 × 標準／特大字級：按鈕在畫面內、無水平溢位、高度 ≥ 32px、
         不與計時或其他按鈕重疊；手機在第二列靠右
     E09 axe-core (critical／serious 0)：作答畫面 (練習／考試、淺色／深色) 及確認視窗；沒有頁面錯誤
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8823);
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const SHOTS = args.shots ? resolve(args.shots) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
const ev = (p, fn, a) => p.evaluate(fn, a);
function axeSource() {
  const cands = [args.axe];
  try { cands.push(require.resolve('axe-core/axe.min.js')); } catch (e) { /* 未安裝 */ }
  for (const c of cands) { if (!c) continue; try { return readFileSync(c, 'utf8'); } catch (e) { /* 下一個 */ } }
  return null;
}
const AXE = axeSource();

const server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch();
const pages = [];

async function newPage({ width = 390, height = 664, dark = false, fontScale = null } = {}) {
  const mobile = width < 900;
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', isMobile: mobile, hasTouch: mobile, deviceScaleFactor: SHOTS ? 2 : 1 });
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
  await p.goto(BASE);
  await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
  if (fontScale) await ev(p, async ({ M, f }) => (await import(M + 'settings.js')).setSetting('fontScale', f), { M, f: fontScale });
  pages.push(p);
  return p;
}
async function startQuiz(p, cfg) {
  await ev(p, async ({ M, c }) => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', c), { M, c: { mode: 'custom', style: 'practice', timing: 'whole', wholeMin: 10, size: 10, typesAuto: false, types: ['meaning-choice'], ...cfg } });
  await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz');
  const start = p.locator('[data-qa="start"]'); await start.waitFor({ timeout: 30000 });
  await start.click(); await p.waitForSelector('.qz-card', { timeout: 30000 });
}
const draftOf = p => ev(p, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); return d ? { id: d.attemptId, cur: d.cur, n: d.questions.length, ci: d.questions[d.cur].correctIndex, rem: d.remainingMs, paused: !!d.paused } : null; }, M);
const attemptOf = (p, id) => ev(p, async ({ M, id }) => { const a = (await import(M + 'quiz/qstore.js')).getAttempt(id); return a ? { reason: a.submitReason, n: a.questions.length, correct: a.graded.filter(g => g.correct).length, unanswered: a.graded.filter(g => g.outcome === 'unanswered').length } : null; }, { M, id });
/* 作答 k 題 (選正確答案；練習模式按確認) 後前往下一題 */
async function answer(p, k, practice) {
  for (let i = 0; i < k; i++) {
    const d = await draftOf(p);
    await p.click(`[data-opt="${d.ci}"]`);
    if (practice) await p.click('[data-qz="check"]');
    if (i < d.n - 1 || !practice) { if (await p.locator('[data-qz="next"]:not([disabled])').count()) await p.click('[data-qz="next"]'); }
    await p.waitForTimeout(80);
  }
}
const endBtn = p => p.locator('.qz-top [data-qz="submit-early"]');
const modalText = p => ev(p, () => { const m = document.querySelector('.modal'); return m ? m.innerText.replace(/\s+/g, ' ') : null; });
async function shot(p, name) { if (SHOTS) await p.screenshot({ path: join(SHOTS, name + '.png') }); }
async function axeRun(p, sel) {
  if (!AXE) return null;
  if (!(await ev(p, () => !!window.axe))) await p.addScriptTag({ content: AXE });
  return ev(p, async s => {
    const r = await window.axe.run({ include: [s] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.filter(v => ['critical', 'serious'].includes(v.impact)).map(v => `${v.id}: ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`);
  }, sel);
}
const axeIssues = [];

try {
  /* ============ 練習模式 ============ */
  {
    const p = await newPage();
    await startQuiz(p, { style: 'practice' });
    const n = await p.locator('[data-qz="submit-early"]').count();
    const vis = await ev(p, () => { const b = document.querySelector('.qz-top [data-qz="submit-early"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, text: b.innerText.trim(), name: b.getAttribute('aria-label') }; });
    ok('[E01] 手機練習模式：頂端有「結束」、不必捲動就看得到；全頁只有一個提早結束按鈕 (頁尾小字連結已移除)', n === 1 && vis && vis.inView && vis.text === '結束' && /結束/.test(vis.name), JSON.stringify({ n, vis }));
    await shot(p, '01-手機-練習模式');
    const ax1 = await axeRun(p, '.qz-run'); if (ax1) axeIssues.push(...ax1.map(x => '練習 ' + x));

    await answer(p, 3, true);
    const d0 = await draftOf(p);
    await endBtn(p).click(); await p.waitForSelector('.modal');
    const t1 = await modalText(p);
    ok('[E02a] 練習模式作答 3 題後按「結束」：視窗列出剩餘時間及 7 題未作答 (第 4～10 題)', /剩餘時間還有\s*\d+:\d\d/.test(t1) && /還有 7 題沒有作答/.test(t1) && /第 4、5、6、7、8、9、10 題/.test(t1), t1);
    await shot(p, '02-手機-練習模式-結束確認');
    const ax2 = await axeRun(p, '.modal'); if (ax2) axeIssues.push(...ax2.map(x => '練習視窗 ' + x));
    await p.click('.modal-actions .btn:not(.primary)');
    await p.waitForSelector('.modal', { state: 'detached' });
    const d1 = await draftOf(p);
    ok('[E02b] 「繼續練習」：沒有交卷，草稿與目前題號保留', d1 && d1.id === d0.id && d1.cur === d0.cur && !(await attemptOf(p, d0.id)), JSON.stringify({ d0, d1 }));
    await endBtn(p).click(); await p.waitForSelector('.modal');
    await p.click('.modal-actions .btn.primary');
    await p.waitForSelector('.qz-result', { timeout: 20000 });
    const a1 = await attemptOf(p, d0.id);
    ok('[E02c] 「結束並查看結果」→ 結果頁；紀錄 early、10 題、答對 3、未作答 7', a1 && a1.reason === 'early' && a1.n === 10 && a1.correct === 3 && a1.unanswered === 7, JSON.stringify(a1));
  }
  {
    const p = await newPage();
    await startQuiz(p, { style: 'practice', size: 5 });
    const d0 = await draftOf(p);
    for (let i = 0; i < 5; i++) {   // 全部確認，但停在最後一題不按「完成並查看結果」
      const d = await draftOf(p);
      await p.click(`[data-opt="${d.ci}"]`); await p.click('[data-qz="check"]');
      if (i < 4) { await p.click('[data-qz="next"]'); await p.waitForTimeout(80); }
    }
    await endBtn(p).click();
    await p.waitForSelector('.qz-result', { timeout: 20000 });
    const a = await attemptOf(p, d0.id);
    ok('[E03] 練習模式每一題都已確認：按「結束」直接到結果頁 (finish、答對 5)，不再跳確認視窗', a && a.reason === 'finish' && a.correct === 5 && !(await p.locator('.modal').count()), JSON.stringify(a));
  }

  /* ============ 考試模式 ============ */
  {
    const p = await newPage();
    await startQuiz(p, { style: 'exam' });
    const d0 = await draftOf(p);
    const perQ = [];
    for (let i = 0; i < 10; i++) {
      perQ.push({ top: await endBtn(p).count(), topText: (await endBtn(p).innerText()).trim(), bottom: await p.locator('.qz-actions [data-qz="submit"]').count() });
      if (i < 9) { await p.click('[data-qz="next"]'); await p.waitForTimeout(60); }
    }
    const lastBar = await ev(p, () => { const a = document.querySelector('.qz-actions'); const s = a.querySelector('[data-qz="submit"]'); const nx = a.querySelector('[data-qz="next"]'); return { h: a.getBoundingClientRect().height, primary: !!s && s.classList.contains('primary'), nextShown: !!nx && getComputedStyle(nx).display !== 'none' }; });
    ok('[E04a] 考試模式：每一題頂端都有「交卷」；第 1～9 題下方沒有「交卷」；第 10 題下方有', perQ.every(x => x.top === 1 && x.topText === '交卷') && perQ.slice(0, 9).every(x => x.bottom === 0) && perQ[9].bottom === 1, JSON.stringify(perQ));
    ok('[E04b] 手機最後一題：下方「交卷」為主要按鈕、停用的「下一題」隱藏，作答列維持一列 (< 80px)', lastBar.primary && !lastBar.nextShown && lastBar.h < 80, JSON.stringify(lastBar));
    await shot(p, '04-手機-考試模式-最後一題');
    // 回到第 1 題作答 2 題
    await p.click('[data-qz="nav"]'); await p.click('[data-go="0"]'); await p.click('[data-qz="nav"]');
    await answer(p, 2, false);
    await shot(p, '03-手機-考試模式');
    const ax3 = await axeRun(p, '.qz-run'); if (ax3) axeIssues.push(...ax3.map(x => '考試 ' + x));
    await endBtn(p).click(); await p.waitForSelector('.modal');
    const t = await modalText(p);
    ok('[E05a] 考試模式作答 2 題後按頂端「交卷」：視窗有剩餘時間、8 題未作答', /剩餘時間還有\s*\d+:\d\d/.test(t) && /還有 8 題未作答/.test(t), t);
    await shot(p, '05-手機-考試模式-交卷確認');
    const ax4 = await axeRun(p, '.modal'); if (ax4) axeIssues.push(...ax4.map(x => '考試視窗 ' + x));
    await p.click('.modal-actions .btn:not(.primary)'); await p.waitForSelector('.modal', { state: 'detached' });
    const d1 = await draftOf(p);
    ok('[E05b] 「回去作答」：跳到第一個未作答 (第 3 題)，沒有交卷', d1.cur === 2 && !(await attemptOf(p, d0.id)), JSON.stringify(d1));
    await endBtn(p).click(); await p.waitForSelector('.modal');
    const rem = (await draftOf(p)).rem;
    await p.click('.modal-actions .btn.primary');
    await p.waitForSelector('.qz-result', { timeout: 20000 });
    const a = await attemptOf(p, d0.id);
    ok('[E05c] 「確定交卷」→ 結果頁；紀錄 manual、答對 2、未作答 8；交卷時剩餘時間 > 0', a && a.reason === 'manual' && a.correct === 2 && a.unanswered === 8 && rem > 0, JSON.stringify({ a, rem }));
  }
  {
    const p = await newPage();
    await startQuiz(p, { style: 'exam', timing: 'none', size: 5 });
    await endBtn(p).click(); await p.waitForSelector('.modal');
    const t = await modalText(p);
    ok('[E06] 不限時：確認視窗沒有剩餘時間列', !/剩餘時間/.test(t) && /還有 5 題未作答/.test(t), t);
    await p.click('.modal-actions .btn:not(.primary)'); await p.waitForSelector('.modal', { state: 'detached' });
    const d0 = await draftOf(p);
    await p.click('[data-qz="pause"]'); await p.waitForSelector('.qz-paused');
    await endBtn(p).click(); await p.waitForSelector('.modal');
    await p.click('.modal-actions .btn.primary');
    await p.waitForSelector('.qz-result', { timeout: 20000 });
    const a = await attemptOf(p, d0.id);
    ok('[E07] 暫停中也可提早交卷', a && a.reason === 'manual', JSON.stringify(a));
  }

  /* ============ 版面 ============ */
  {
    const bad = [];
    let checked = 0;
    for (const width of [320, 390, 768, 1280]) for (const dark of [false, true]) for (const fs of [null, 'xl']) {
      const p = await newPage({ width, height: width < 900 ? 664 : 800, dark, fontScale: fs });
      for (const style of ['practice', 'exam']) {
        await startQuiz(p, { style, size: 5 });
        const r = await ev(p, () => {
          const R = el => el.getBoundingClientRect();
          const b = document.querySelector('.qz-top [data-qz="submit-early"]');
          const rb = R(b);
          const hit = (a, c) => a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5;
          const others = [...document.querySelectorAll('.qz-top .qz-stat, .qz-top .btn, .qz-top .qz-count, .qz-top .qz-mode-badge')].filter(x => x !== b && x.offsetParent);
          const stats = document.querySelector('.qz-top-stats');
          return { w: rb.width, h: rb.height, inView: rb.left >= 0 && rb.right <= innerWidth + 0.5 && rb.top >= 0, overlap: others.filter(o => hit(R(o), rb)).map(o => o.className), ov: document.scrollingElement.scrollWidth - innerWidth, rightGap: R(stats).right - rb.right, statsW: R(stats).width, rowW: R(document.querySelector('.qz-top-row')).width };
        });
        checked++;
        const mobile = width < 768;
        const issues = [];
        if (!r.inView) issues.push('不在畫面內');
        if (r.ov > 0) issues.push('水平溢位 ' + r.ov);
        if (r.h < 32) issues.push('高度 ' + r.h);
        if (r.overlap.length) issues.push('重疊 ' + r.overlap.join(','));
        if (mobile && (Math.abs(r.rightGap) > 1 || Math.abs(r.statsW - r.rowW) > 1)) issues.push('手機不在第二列靠右 ' + JSON.stringify(r));
        if (issues.length) bad.push(`${width}${dark ? '深' : '淺'}${fs || ''}${style}: ${issues.join('；')}`);
        if (width === 1280 && !dark && !fs && style === 'exam') await shot(p, '06-電腦-考試模式');
        if (width === 390 && dark && !fs && style === 'exam') { await shot(p, '07-手機深色-考試模式'); const ax = await axeRun(p, '.qz-run'); if (ax) axeIssues.push(...ax.map(x => '深色考試 ' + x)); }
        if (width === 320 && !dark && fs && style === 'practice') await shot(p, '08-320px-特大字級-練習模式');
        // 離開作答畫面後清除這份草稿，下一個模式重新開始
        await p.goto(BASE + '#/'); await p.waitForTimeout(150);
        await ev(p, async M => (await import(M + 'quiz/qstore.js')).clearDraft(), M);
      }
      await p.context().close();
    }
    ok(`[E08] 版面：${checked} 種寬度／色彩／字級／模式組合，按鈕在畫面內、無溢位、≥ 32px、不重疊；手機在第二列靠右`, checked === 32 && bad.length === 0, bad.join(' | '));
  }

  if (AXE) ok('[E09] axe-core (critical／serious 0)：作答畫面 (練習／考試／深色) 及確認視窗', axeIssues.length === 0, axeIssues.join(' | '));
  else console.log('－ [E09] 略過 axe (未提供 axe-core)');
  const errs = pages.flatMap(p => p.errs);
  ok('[E10] 沒有頁面錯誤', errs.length === 0, errs.slice(0, 5).join(' | '));
} catch (e) {
  ok('執行中發生例外', false, e && e.stack ? e.stack.split('\n').slice(0, 4).join(' ') : String(e));
} finally {
  await browser.close();
  server.kill();
}
const fail = results.filter(r => !r.pass).length;
console.log(`\n${results.length - fail} / ${results.length} 通過`);
if (args.out) writeFileSync(args.out, JSON.stringify({ results, pass: results.length - fail, fail }, null, 2));
process.exit(fail ? 1 : 0);
