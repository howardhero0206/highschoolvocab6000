#!/usr/bin/env node
/* ==========================================================================
   學習總覽「資料與版本」膠囊 E2E (Playwright Chromium，正式 data/)
   用法：node tests/e2e/home-version.mjs [--port 8840] [--out e2e-home-version.json] [--axe <axe.min.js>] [--shots <截圖資料夾>]
   測試：
     H01 膠囊在「學習總覽」標題同一列右側，顯示目前版本 (SITE.version)；讀屏名稱包含畫面文字
     H02 版面：320／360／390／768／1280px × 淺色／深色 × 標準／特大字級：無水平溢位、不壓到網站名稱與標題、
         不增加標題區高度 (新使用者主按鈕位置不變)
     H03 面板：手機為底部面板、電腦為置中對話框；目前版本、字庫資料 (與四格同一份計算)、離線檔案、上次檢查
     H04 檢查更新 (沒有新版)：按鈕顯示檢查中後回到「檢查更新」、狀態「已是最新版本」、上次檢查更新、焦點留在按鈕
     H05 Esc 關閉、焦點回到膠囊；「版本更新紀錄」與「離線與 App 設定」關閉面板並前往設定頁；換頁時面板關閉
     H06 離線：膠囊改為離線圖示、檢查更新停用並說明
     H07 有新版 (伺服器換成 v0.19.x 的下一版副本)：檢查後面板顯示新版已下載完成、更新內容、稍後／立即更新；
         膠囊變成「有新版本」；按「立即更新」後重新載入為新版，膠囊顯示新版本號
     H08 axe-core (critical／serious 0)：首頁 (淺色／深色)、面板 (手機／電腦)；沒有頁面錯誤
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn, execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, symlinkSync, copyFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(args.port || 8840);
const BASE = `http://localhost:${PORT}/highschoolvocab6000/`;
const M = '/highschoolvocab6000/js/';
const TMP = '/tmp/v6k-home-version';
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
const CUR_VERSION = (readFileSync(join(ROOT, 'js', 'site.js'), 'utf8').match(/version: '([^']+)'/) || [])[1];
const NEXT_VERSION = CUR_VERSION.replace(/(\d+)$/, d => String(Number(d) + 1));

/* 「下一版」網站副本 (只在暫存資料夾)：程式與樣式為複本，data/ 逐項連結到 repo (changelog.json 為複本並加上新版紀錄) */
function prepareNext() {
  rmSync(TMP, { recursive: true, force: true });
  const dst = join(TMP, 'next');
  mkdirSync(dst, { recursive: true });
  execSync(`tar -C "${ROOT}" --exclude=.git --exclude=content --exclude=tests --exclude=node_modules --exclude=data -cf - . | tar -C "${dst}" -xf -`);
  mkdirSync(join(dst, 'data'));
  for (const n of readdirSync(join(ROOT, 'data'))) {
    if (n === 'changelog.json') continue;
    symlinkSync(join(ROOT, 'data', n), join(dst, 'data', n));
  }
  const log = JSON.parse(readFileSync(join(ROOT, 'data', 'changelog.json'), 'utf8'));
  log.versions.unshift({ version: NEXT_VERSION, date: '2026-12-31', title: `v${NEXT_VERSION}：E2E 測試用新版`, items: ['E2E 測試用的更新項目'] });
  writeFileSync(join(dst, 'data', 'changelog.json'), JSON.stringify(log, null, 2));
  const sp = join(dst, 'js', 'site.js');
  writeFileSync(sp, readFileSync(sp, 'utf8').replace(`version: '${CUR_VERSION}'`, `version: '${NEXT_VERSION}'`));
  execSync(`node "${join(dst, 'tools', 'build_offline.mjs')}"`, { stdio: 'ignore' });
  return dst;
}

let server = null;
async function serve(root) {
  if (server) { server.kill(); await new Promise(r => setTimeout(r, 400)); }
  server = spawn('node', [join(ROOT, 'tests', 'serve.mjs'), '--port', String(PORT), ...(root ? ['--root', root] : [])], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 600));
}
await serve(null);
const browser = await chromium.launch();

async function newPage({ width = 390, height = 844, dark = false, mobile = true, fontScale = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', isMobile: mobile, hasTouch: mobile, deviceScaleFactor: SHOTS ? 2 : 1 });
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
  await p.goto(BASE + '#/');
  await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
  if (fontScale) await ev(p, async ({ M, f }) => (await import(M + 'settings.js')).setSetting('fontScale', f), { M, f: fontScale });
  await p.waitForSelector('.home-head [data-act="ver"]', { timeout: 30000 });
  return p;
}
async function axeRun(p) {
  if (!AXE) return null;
  await p.addScriptTag({ content: AXE });
  return ev(p, async () => { const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }); return r.violations.filter(v => ['critical', 'serious'].includes(v.impact)).map(v => `${v.id}(${v.nodes.length}) ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' / ')}`); });
}
const axeOk = (name, v) => ok(name, v === null || !v.length, v === null ? '未安裝 axe-core，略過' : v.join(' | '));
const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: join(SHOTS, name + '.png') }); } };
const pill = p => ev(p, () => { const b = document.querySelector('.home-head [data-act="ver"]'); return b ? { text: b.innerText.trim(), label: b.getAttribute('aria-label'), isNew: b.classList.contains('is-new'), icon: (b.querySelector('use') || {}).getAttribute?.('href') } : null; });
const panel = p => ev(p, () => {
  const w = document.querySelector('.modal-wrap.ver-sheet');
  if (!w) return null;
  const m = w.querySelector('.modal'), r = m.getBoundingClientRect();
  const k = n => { const e = w.querySelector(`[data-k="${n}"]`); return e ? e.textContent.trim() : null; };
  return { title: w.querySelector('#modal-title').textContent, ver: k('ver'), status: k('status'), last: k('last'), data: k('data'), offline: k('offline'), netHidden: w.querySelector('[data-k="net"]').hidden,
    news: k('news'), acts: [...w.querySelectorAll('.modal-actions .btn')].map(b => ({ t: b.innerText.trim(), dis: b.disabled, h: Math.round(b.getBoundingClientRect().height) })),
    focus: document.activeElement && (document.activeElement.dataset.ver || document.activeElement.dataset.act || document.activeElement.tagName), top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), width: Math.round(r.width), vh: innerHeight, vw: innerWidth };
});
const openPanel = async p => { await p.click('.home-head [data-act="ver"]'); await p.waitForSelector('.modal-wrap.ver-sheet .modal-actions .btn', { timeout: 10000 }); await p.waitForTimeout(150); };
const waitStatus = (p, re, timeout = 15000) => p.waitForFunction(src => { const e = document.querySelector('.ver-sheet [data-k="status"]'); return e && new RegExp(src).test(e.textContent); }, re.source, { timeout });

try {
  /* ---------- H01／H03／H04／H05：手機 (iPhone 13) ---------- */
  {
    const p = await newPage();
    const pi = await pill(p);
    ok('[H01] 膠囊顯示目前版本', pi && pi.text === `v${CUR_VERSION}` && !pi.isNew, JSON.stringify(pi));
    ok('[H01] 讀屏名稱包含畫面文字 (WCAG 2.5.3)', pi && pi.label.includes(pi.text), pi && pi.label);
    const geo = await ev(p, () => {
      const b = document.querySelector('[data-act="ver"]').getBoundingClientRect(), h = document.querySelector('.home-head .page-title').getBoundingClientRect();
      return { bc: (b.top + b.bottom) / 2, hc: (h.top + h.bottom) / 2, right: Math.round(innerWidth - b.right), bh: Math.round(b.height) };
    });
    ok('[H01] 與標題同一列垂直置中 (差 ≤ 4px)、靠右', Math.abs(geo.bc - geo.hc) <= 4 && geo.right >= 12 && geo.right <= 24, JSON.stringify(geo));
    await shot(p, 'phone-home');
    await openPanel(p);
    let s = await panel(p);
    ok('[H03] 手機：底部面板 (貼齊畫面底部、全寬)', s && s.title === '資料與版本' && s.bottom === s.vh && s.width === s.vw, s && `${s.top}～${s.bottom}／${s.vh}，寬 ${s.width}`);
    ok('[H03] 目前版本', s.ver === `v${CUR_VERSION}`, s.ver);
    const want = await ev(p, () => { const n = x => document.querySelector(`[data-hstat="${x}"] b`).textContent.trim(); return `${n('entries')} 個詞條・${n('senses')} 個字義`; });
    ok('[H03] 字庫資料與四格「字庫收錄」「可學字義」一致 (動態計算)', s.data === want, `${s.data}｜${want}`);
    await p.waitForFunction(() => { const e = document.querySelector('.ver-sheet [data-k="offline"]'); return e && e.textContent !== '讀取中…'; }, null, { timeout: 60000 }).catch(() => {});
    s = await panel(p);
    ok('[H03] 離線檔案狀態已讀取', s.offline && s.offline !== '讀取中…', s.offline);
    ok('[H03] 動作：版本更新紀錄／檢查更新 (手機 ≥ 44px)，焦點在檢查更新', s.acts.map(a => a.t).join('|') === '版本更新紀錄|檢查更新' && s.acts.every(a => a.h >= 44) && s.focus === 'check', JSON.stringify(s.acts) + ' focus=' + s.focus);
    await shot(p, 'phone-panel');
    // H04 檢查更新 (沒有新版)
    await p.click('.ver-sheet [data-ver="check"]');
    await waitStatus(p, /已是最新版本/);
    s = await panel(p);
    ok('[H04] 沒有新版：狀態「已是最新版本」、上次檢查為剛剛', /^剛剛 \(\d{4}\/\d\d\/\d\d \d\d:\d\d\)$/.test(s.last), `${s.status}｜${s.last}`);
    ok('[H04] 檢查後按鈕恢復可用、焦點仍在檢查更新', s.acts[1] && s.acts[1].t === '檢查更新' && !s.acts[1].dis && s.focus === 'check', JSON.stringify(s.acts[1]) + ' focus=' + s.focus);
    await shot(p, 'phone-panel-latest');
    // H05 Esc
    await p.keyboard.press('Escape'); await p.waitForTimeout(150);
    ok('[H05] Esc 關閉面板、焦點回到膠囊', !(await panel(p)) && (await ev(p, () => document.activeElement && document.activeElement.dataset.act)) === 'ver');
    await openPanel(p);
    await p.click('.ver-sheet [data-ver="log"]');
    await p.waitForFunction(() => /section=changelog/.test(location.hash), null, { timeout: 5000 }).catch(() => {});
    ok('[H05] 「版本更新紀錄」關閉面板並前往設定頁版本紀錄', !(await panel(p)) && /#\/settings\?section=changelog/.test(await ev(p, () => location.hash)), await ev(p, () => location.hash));
    await p.goto(BASE + '#/'); await p.waitForSelector('[data-act="ver"]');
    await openPanel(p);
    await p.click('.ver-sheet [data-ver="settings"]');
    await p.waitForFunction(() => /section=offline/.test(location.hash), null, { timeout: 5000 }).catch(() => {});
    ok('[H05] 「離線與 App 設定」關閉面板並前往設定頁', !(await panel(p)) && /#\/settings\?section=offline/.test(await ev(p, () => location.hash)), await ev(p, () => location.hash));
    await p.goto(BASE + '#/'); await p.waitForSelector('[data-act="ver"]');
    await openPanel(p);
    await ev(p, () => { location.hash = '#/library'; });
    await p.waitForTimeout(600);
    ok('[H05] 換頁時面板跟著關閉', !(await panel(p)));
    ok('[H08] 手機頁面沒有錯誤', !p.errs.length, p.errs.join(' | '));
    await p.context().close();
  }

  /* ---------- H06 離線 ---------- */
  {
    const p = await newPage();
    await p.context().setOffline(true);
    await p.waitForTimeout(400);
    const pi = await pill(p);
    ok('[H06] 離線：膠囊改為離線圖示、仍顯示版本', pi.icon === '#i-wifi-off' && pi.text === `v${CUR_VERSION}`, JSON.stringify(pi));
    await openPanel(p);
    const s = await panel(p);
    ok('[H06] 離線：檢查更新停用、顯示離線說明', s.acts[1] && s.acts[1].dis && !s.netHidden, JSON.stringify(s.acts) + ' net=' + !s.netHidden);
    await shot(p, 'phone-panel-offline');
    await p.context().setOffline(false);
    await p.waitForTimeout(400);
    const s2 = await panel(p);
    ok('[H06] 恢復連線後檢查更新可用', s2 && s2.acts[1] && !s2.acts[1].dis && s2.netHidden, s2 && JSON.stringify(s2.acts));
    await p.context().close();
  }

  /* ---------- H02 版面矩陣 ---------- */
  {
    const bad = []; let n = 0;
    for (const dark of [false, true]) {
      for (const fs of ['md', 'xl']) {
        for (const w of [320, 360, 390, 768, 1280]) {
          const p = await newPage({ width: w, height: w >= 900 ? 800 : 700, dark, mobile: w < 900, fontScale: fs === 'md' ? null : fs });
          await p.waitForTimeout(150);
          const r = await ev(p, () => {
            const head = document.querySelector('.home-head'), b = head.querySelector('[data-act="ver"]');
            const txt = el => { const rg = document.createRange(); rg.selectNodeContents(el); return rg.getBoundingClientRect(); };
            const br = b.getBoundingClientRect(), eb = txt(head.querySelector('.hero-eyebrow')), h1 = txt(head.querySelector('.page-title'));
            const hit = (a, c) => a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom;
            const h0 = head.getBoundingClientRect().height;
            b.style.display = 'none'; const h1n = head.getBoundingClientRect().height; b.style.display = '';
            return { over: document.scrollingElement.scrollWidth - innerWidth, inView: br.left >= 0 && br.right <= innerWidth, hitEb: hit(br, eb), hitH1: hit(br, h1), dh: Math.round(h0 - h1n), bh: Math.round(br.height) };
          });
          n++;
          const tag = `${w}px ${dark ? '深' : '淺'} ${fs}`;
          if (r.over > 0) bad.push(`${tag} 水平溢位 ${r.over}`);
          if (!r.inView) bad.push(`${tag} 膠囊超出畫面`);
          if (r.hitEb || r.hitH1) bad.push(`${tag} 壓到${r.hitEb ? '網站名稱' : '標題'}`);
          if (r.dh !== 0) bad.push(`${tag} 標題區高度增加 ${r.dh}px`);
          if (r.bh < 32) bad.push(`${tag} 膠囊高度 ${r.bh}px`);
          if (p.errs.length) bad.push(`${tag} ${p.errs[0]}`);
          if (SHOTS && w === 320 && fs === 'xl') await shot(p, `w320-xl-${dark ? 'dark' : 'light'}`);
          await p.context().close();
        }
      }
    }
    ok(`[H02] ${n} 組 (5 寬度 × 雙主題 × 標準／特大字級)：無溢位、不壓字、不增加標題區高度、高度 ≥ 32px`, !bad.length, bad.slice(0, 8).join(' | '));
  }

  /* ---------- H03 電腦版／H08 axe ---------- */
  {
    const p = await newPage({ width: 1280, height: 800, mobile: false });
    axeOk('[H08] 電腦版首頁 axe critical／serious 0', await axeRun(p));
    await shot(p, 'desktop-home');
    await openPanel(p);
    const s = await panel(p);
    ok('[H03] 電腦版：置中對話框 (不貼齊底部)', s && s.bottom < s.vh - 40 && s.width <= 480, s && `${s.top}～${s.bottom}／${s.vh}，寬 ${s.width}`);
    axeOk('[H08] 電腦版面板 axe critical／serious 0', await axeRun(p));
    await shot(p, 'desktop-panel');
    await p.context().close();
  }
  for (const dark of [false, true]) {
    const p = await newPage({ dark });
    axeOk(`[H08] 手機首頁 (${dark ? '深色' : '淺色'}) axe critical／serious 0`, await axeRun(p));
    await openPanel(p);
    axeOk(`[H08] 手機面板 (${dark ? '深色' : '淺色'}) axe critical／serious 0`, await axeRun(p));
    if (dark) await shot(p, 'phone-panel-dark');
    await p.context().close();
  }

  /* ---------- H07 有新版：檢查 → 新版已下載完成 → 立即更新 → 重新載入為新版 ---------- */
  {
    const next = prepareNext();
    const p = await newPage();
    await p.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 90000 });
    await serve(next);
    await openPanel(p);
    await p.click('.ver-sheet [data-ver="check"]');
    await waitStatus(p, /已下載完成/, 120000).catch(() => {});
    await p.waitForFunction(() => !!document.querySelector('.ver-sheet .ver-news'), null, { timeout: 15000 }).catch(() => {});
    const s = await panel(p);
    ok(`[H07] 檢查後顯示「新版 v${NEXT_VERSION} 已下載完成」`, s && s.status === `新版 v${NEXT_VERSION} 已下載完成，可以更新`, s && s.status);
    ok('[H07] 動作改為 稍後／立即更新，焦點移到立即更新', s && s.acts.map(a => a.t).join('|') === '稍後|立即更新' && s.focus === 'apply', s && JSON.stringify(s.acts) + ' focus=' + s.focus);
    ok('[H07] 顯示新版的更新內容', s && /E2E 測試用的更新項目/.test(s.news || ''), s && (s.news || '').slice(0, 80));
    const pi = await pill(p);
    ok('[H07] 膠囊變成「有新版本」', pi && pi.isNew && pi.text === '有新版本' && pi.label.includes('有新版本'), JSON.stringify(pi));
    await shot(p, 'phone-panel-update');
    await p.keyboard.press('Escape');
    await shot(p, 'phone-home-update');
    await openPanel(p);
    await Promise.all([p.waitForEvent('load', { timeout: 60000 }).catch(() => null), p.click('.ver-sheet [data-ver="apply"]')]);
    await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
    await p.waitForSelector('[data-act="ver"]', { timeout: 30000 });
    const pi2 = await pill(p);
    const site = await ev(p, async M => (await import(M + 'site.js')).SITE.version, M);
    ok(`[H07] 立即更新後重新載入為 v${NEXT_VERSION}，膠囊顯示新版本號`, site === NEXT_VERSION && pi2 && pi2.text === `v${NEXT_VERSION}` && !pi2.isNew, `${site}｜${JSON.stringify(pi2)}`);
    ok('[H07] 更新流程沒有頁面錯誤', !p.errs.length, p.errs.join(' | '));
    await p.context().close();
  }
} catch (e) {
  ok('執行過程沒有例外', false, e.stack || e.message);
} finally {
  await browser.close();
  if (server) server.kill();
  rmSync(TMP, { recursive: true, force: true });
}
const failed = results.filter(r => !r.pass);
if (args.out) writeFileSync(args.out, JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} 通過`);
process.exit(failed.length ? 1 : 0);
