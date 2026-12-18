#!/usr/bin/env node
/* ==========================================================================
   測驗個別字義星星收藏 E2E (Playwright Chromium，正式 data/)
   用法：node tests/e2e/quiz-favstar.mjs [--port 8821] [--out e2e-quiz-favstar.json] [--axe <axe.min.js>] [--shots <截圖資料夾>]
   測試：
     A 練習模式 (中翻英)：作答前沒有星星；作答後每個選項右側一顆星星 (與選項並列、不巢狀)；點星星只收藏
       (不選取、不作答、不換題、不暫停)；主要按鈕「收藏這個字義」與正解星星同步；同詞條其他字義展開區不收合；
       鍵盤 Enter／空白鍵只切換收藏；紀錄只改 fav／favAt；重新整理後保留；結果頁「新增收藏」
     B 考試模式 (英文例句克漏字)：作答期間完全沒有星星；交卷後結果回顧與完整試卷可收藏，與主要按鈕同步
     C 配對題：作答後「正確配對」每組一顆星星
     D 寫入失敗 (IndexedDB 與 localStorage 都無法寫入)：星星還原並顯示「收藏沒有儲存成功，請再試一次」；
       只有 IndexedDB 失敗而 localStorage 備援成功時視為已收藏
     E 版面：320／390／768／1280px × 淺色／深色，星星 44×44、在選項卡片內、不遮住代號／文字／對錯標記、沒有水平溢出；
       axe-core (critical／serious 0)；沒有頁面錯誤、沒有新增儲存鍵
     F 撰寫題誘答 (學測詞彙模擬，Howard 2026-12-18)：沒有字義 ID、拼字對應唯一官方詞條的誘答在作答後有詞條星星
       (收藏整個詞條，entryStates.fav) 並顯示字庫字義、保留誘答解析；點星星只收藏；不列入字義的「新增收藏」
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
const PORT = Number(args.port || 8821);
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

async function newPage({ width = 1280, height = 900, dark = false, mobile = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.errs = [];
  p.external = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('console ' + m.text().slice(0, 200)); });
  p.on('request', r => { if (!r.url().startsWith(`http://localhost:${PORT}/`) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) p.external.push(r.url()); });
  await p.goto(BASE);
  await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
  return p;
}
async function startQuiz(p, cfg) {
  await ev(p, async ({ M, c }) => (await import(M + 'quiz/qsettings.js')).setQz('lastConfig', c), { M, c: { mode: 'custom', style: 'practice', timing: 'none', typesAuto: false, ...cfg } });
  await p.goto(BASE + '#/'); await p.goto(BASE + '#/quiz');
  const start = p.locator('[data-qa="start"]'); await start.waitFor({ timeout: 30000 });
  // 學測模擬題等需另外載入的題庫：載入完成前開始按鈕暫時停用
  await p.waitForFunction(() => { const b = document.querySelector('[data-qa="start"]'); return b && !b.disabled; }, null, { timeout: 20000 }).catch(() => null);
  if (await start.isDisabled()) return false;
  await start.click(); await p.waitForSelector('.qz-card', { timeout: 30000 });
  return true;
}
const cur = p => ev(p, async M => {
  const S = await import(M + 'quiz/qstore.js'); const d = S.peekDraft(); if (!d) return null;
  const q = d.questions[d.cur], a = d.answers[d.cur] || {};
  return { cur: d.cur, n: d.questions.length, type: q.type, qid: q.questionId, sid: q.senseId, ci: q.correctIndex, opts: (q.options || []).map(o => o.senseId || null), value: a.value ?? null, checked: !!a.checked, favAdded: (d.favAdded || []).slice(), paused: !!d.paused, pairs: (q.pairs || []).map(p => p.senseId), mo: q.meaningOrder || null };
}, M);
const isFav = (p, sid) => ev(p, async ({ M, sid }) => (await import(M + 'store.js')).isSenseFav(sid), { M, sid });
const rec = (p, sid) => ev(p, async ({ M, sid }) => ({ ...(await import(M + 'store.js')).getSenseRec(sid) }), { M, sid });
const idbRec = (p, sid) => ev(p, async ({ M, sid }) => {
  const st = await import(M + 'store.js');
  const db = st.getDB();
  return new Promise(res => { const r = db.transaction('senseStates', 'readonly').objectStore('senseStates').get(sid); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); });
}, { M, sid });
const lsKeys = p => ev(p, () => Object.keys(localStorage).sort());
const isEntryFav = (p, eid) => ev(p, async ({ M, eid }) => (await import(M + 'store.js')).isEntryFav(eid), { M, eid });
const idbEntry = (p, eid) => ev(p, async ({ M, eid }) => {
  const db = (await import(M + 'store.js')).getDB();
  return new Promise(res => { const r = db.transaction('entryStates', 'readonly').objectStore('entryStates').get(eid); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); });
}, { M, eid });
/* 題目快照中每個選項應有的星星 (與畫面相同的規則：字義 ID 有效 → 字義；沒有字義 ID、拼字對應唯一官方詞條 → 詞條) */
const expectStars = (p, qs) => ev(p, async ({ M, qs }) => {
  const D = (await import(M + 'data.js')).getData();
  const V = await import(M + 'quiz/qview.js');
  return qs.map(q => q.options.map(o => (o.senseId ? (D.senseById.has(o.senseId) ? 's:' + o.senseId : null) : (V.optionEntryId(D, q, o) ? 'e:' + V.optionEntryId(D, q, o) : null))));
}, { M, qs });
async function toastText(p, re, timeout = 4000) {
  try { await p.waitForFunction(r => [...document.querySelectorAll('.toast-stack, .toast')].some(t => new RegExp(r).test(t.textContent)), re, { timeout }); return true; } catch (e) { return false; }
}
const starAttr = (p, sel) => p.locator(sel).getAttribute('aria-pressed');
async function answerRest(p) {
  for (let k = 0; k < 60; k++) {
    const st = await cur(p);
    if (!st) break;
    if (!st.checked) {
      if (st.type === 'matching') { for (let i = 0; i < 4; i++) { await p.click(`[data-mw="${i}"]`); await p.click(`[data-mm="${st.mo.indexOf(i)}"]`); } }
      else if (await p.locator('#qz-input').count()) await p.fill('#qz-input', 'zzzz');
      else await p.click(`[data-opt="${st.ci}"]`);
      await p.click('[data-qz="check"]');
    }
    await p.waitForSelector('[data-qz="next"]', { timeout: 5000 });
    await p.click('[data-qz="next"]');
    await p.waitForTimeout(150);
  }
  await p.waitForSelector('.qz-res, .qz-item, [data-res]', { timeout: 15000 }).catch(() => null);
}
/* axe：整張卡片跑 WCAG 2.2 AA；收藏星星的 target-size 另外逐顆檢查——先把星星捲到畫面中央再跑。
   手機底部的固定作答列 (sticky) 會蓋住剛好在畫面下緣的星星一部分 (只剩 11～18px)，那是捲動位置、
   不是星星本身的大小；使用者會先捲到星星再點 (Phase 5.5 驗證 thread 探查：main 48e308d 42 個情境 7 個)。 */
async function axeRun(p, sel) {
  if (!AXE) return null;
  if (!(await ev(p, () => !!window.axe))) await p.addScriptTag({ content: AXE });
  return ev(p, async s => {
    const fmt = r => r.violations.filter(v => ['critical', 'serious'].includes(v.impact)).map(v => `${v.id}: ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`);
    const root = document.querySelector(s);
    const stars = root ? [...root.querySelectorAll('.fav-star')].filter(b => b.offsetParent) : [];
    const out = fmt(await window.axe.run({ include: [s], exclude: stars.length ? [[s + ' .fav-star']] : [] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } }));
    // 星星的其他規則 (名稱、對比等) 在同一次一起檢查，只有 target-size 逐顆捲到中央後檢查
    if (stars.length) out.push(...fmt(await window.axe.run({ include: [[s + ' .fav-star']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }, rules: { 'target-size': { enabled: false } } })));
    for (const b of stars) {
      b.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      out.push(...fmt(await window.axe.run(b, { runOnly: { type: 'rule', values: ['target-size'] } })));
    }
    return [...new Set(out)];
  }, sel);
}
/* 星星版面：44×44、在選項卡片內、不遮住代號／文字／對錯標記，點中心點到的是星星本身 */
const starLayout = p => ev(p, () => {
  const R = el => el.getBoundingClientRect();
  const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const out = { n: 0, bad: [], overflowX: document.scrollingElement.scrollWidth - window.innerWidth };
  document.querySelectorAll('.toast-stack .toast, .toast').forEach(t => t.remove());   // 提示訊息不算遮擋
  document.querySelectorAll('.qz-opt-wrap').forEach((w, i) => {
    const s = w.querySelector('.fav-star'); if (!s) return;
    w.scrollIntoView({ block: 'center' });   // 手機底部導覽固定在畫面下方：逐一捲到畫面中央再檢查
    out.n++;
    const rs = R(s), rw = R(w), btn = w.querySelector('.qz-opt');
    if (Math.round(rs.width) < 44 || Math.round(rs.height) < 44) out.bad.push(`${i} 大小 ${rs.width}×${rs.height}`);
    if (rs.left < rw.left - 0.5 || rs.right > rw.right + 0.5 || rs.top < rw.top - 0.5 || rs.bottom > rw.bottom + 0.5) out.bad.push(`${i} 超出卡片`);
    if (btn.contains(s)) out.bad.push(`${i} 巢狀`);
    ['.qz-letter-badge', '.qz-opt-text', '.qz-mark'].forEach(sel => btn.querySelectorAll(sel).forEach(el => { if (hit(rs, R(el))) out.bad.push(`${i} 遮住 ${sel}`); }));
    const c = document.elementFromPoint(rs.left + rs.width / 2, rs.top + rs.height / 2);
    if (!c || !s.contains(c)) out.bad.push(`${i} 中心點不是星星`);
  });
  return out;
});

try {
  /* ------------------------------ A 練習模式 ------------------------------ */
  {
    const p = await newPage();
    const ls0 = await lsKeys(p);
    const STORES0 = await ev(p, async M => [...(await import(M + 'store.js')).getDB().objectStoreNames].sort().join(), M);
    const started = await startQuiz(p, { types: ['word-choice'], size: 5, years: [1] });   // 題數須為 SIZES 之一
    ok('[A00] 中翻英練習開始', started);
    ok('[A01] 作答前沒有任何星星或字義收藏按鈕', (await p.locator('.fav-star, [data-fav-sid]').count()) === 0);
    let st = await cur(p);
    const wrong = (st.ci + 1) % 4;
    await p.click(`[data-opt="${wrong}"]`);
    ok('[A01] 選取選項後 (確認前) 仍沒有星星', (await p.locator('.fav-star').count()) === 0);
    await p.click('[data-qz="check"]'); await p.waitForSelector('[data-qz="next"]');
    const stars = await ev(p, () => [...document.querySelectorAll('.qz-options .qz-opt-wrap')].map(w => ({ opt: w.querySelector('[data-opt]').dataset.opt, sid: (w.querySelector('.fav-star') || {}).dataset?.favSid || null, nested: !!w.querySelector('.qz-opt .fav-star') })));
    ok('[A02] 作答後 4 個選項右側各一顆星星，字義 ID 與選項記錄相同、不巢狀', stars.length === 4 && stars.every((s, i) => s.sid === st.opts[i] && !s.nested && s.sid), JSON.stringify(stars));
    // 點沒選的誘答選項星星：只收藏
    const d = [0, 1, 2, 3].find(i => i !== st.ci && i !== wrong);
    const dsid = st.opts[d];
    const before = await rec(p, dsid);
    const checkedBefore = await ev(p, () => [...document.querySelectorAll('[data-opt]')].map(b => b.getAttribute('aria-checked')).join());
    await p.click(`.qz-opt-wrap:nth-child(${d + 1}) .fav-star`);
    const t1 = await toastText(p, '已加入單字本');
    await p.waitForFunction(s => document.querySelector(`.fav-star[data-fav-sid="${s}"]`)?.getAttribute('aria-pressed') === 'true', dsid);
    const st2 = await cur(p);
    const after = await rec(p, dsid);
    ok('[A03] 點誘答選項星星：收藏該字義並提示「已加入單字本」', t1 && await isFav(p, dsid), dsid);
    ok('[A03] 點星星不選取、不改答案、不換題、不暫停', st2.cur === st.cur && st2.value === wrong && st2.checked && !st2.paused && checkedBefore === await ev(p, () => [...document.querySelectorAll('[data-opt]')].map(b => b.getAttribute('aria-checked')).join()) && !(await p.locator('.qz-paused').count()), JSON.stringify(st2));
    ok('[A03] 本次測驗「新增收藏」記入這個字義', st2.favAdded.includes(dsid), st2.favAdded.join());
    const changed = Object.keys({ ...before, ...after }).filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k])).sort();
    // 第一次寫入這個字義時才補上 entryId (與字庫頁收藏相同)；熟悉度、首次／最近學習時間不變
    ok('[A04] 紀錄只改 fav／favAt (與更新時間)；熟悉度、學習時間不變', changed.every(k => ['fav', 'favAt', 'updatedAt'].includes(k) || (k === 'entryId' && !before.entryId)) && after.fav === true && after.level === before.level && after.firstStudiedAt === before.firstStudiedAt && after.lastStudiedAt === before.lastStudiedAt, changed.join());
    const idb = await idbRec(p, dsid);
    ok('[A04] 已寫入 IndexedDB senseStates (以 senseId 為鍵的同一筆紀錄)', idb && idb.fav === true && idb.id === dsid, JSON.stringify(idb));
    // 主要按鈕與正解星星同步
    const csid = st.opts[st.ci];
    ok('[A05] 正解選項星星的字義＝題目字義', csid === st.sid);
    const relOpen = await p.locator('details.qz-related').count();
    if (relOpen) await p.click('details.qz-related summary');
    await p.click('[data-qz="fav"]');
    await toastText(p, '已加入單字本');
    await p.waitForFunction(s => document.querySelector(`.qz-opt-star[data-fav-sid="${s}"]`)?.getAttribute('aria-pressed') === 'true', csid);
    ok('[A05] 按「收藏這個字義」：正解星星同步為已收藏、按鈕顯示「已收藏」', /已收藏/.test(await p.locator('[data-qz="fav"]').innerText()) && await isFav(p, csid));
    if (relOpen) {
      const rs = p.locator('details.qz-related .fav-star').first();
      const rsid = await rs.getAttribute('data-fav-sid');
      await rs.click(); await toastText(p, '已加入單字本');
      ok('[A06] 同詞條其他字義星星可收藏，展開區不收合', await isFav(p, rsid) && await ev(p, () => document.querySelector('details.qz-related').open), rsid);
      await rs.click(); await toastText(p, '已取消收藏');
    } else ok('[A06] (本題詞條只有一個字義，略過同詞條字義檢查)', true);
    // 取消正解收藏：主要按鈕同步
    await p.click(`.qz-opt-star[data-fav-sid="${csid}"]`);
    await toastText(p, '已取消收藏');
    await p.waitForFunction(() => /收藏這個字義/.test(document.querySelector('[data-qz="fav"]').textContent));
    ok('[A05] 點正解星星取消：主要按鈕同步為「收藏這個字義」', !(await isFav(p, csid)));
    // 鍵盤：Enter／空白鍵只切換收藏
    const ks = p.locator(`.qz-opt-star[data-fav-sid="${dsid}"]`);
    await ks.focus();
    await p.keyboard.press('Enter');
    // 寫入確認完成 (aria-busy 移除) 前，第二次切換會被忽略：等確認完成再按空白鍵
    await p.waitForFunction(s => { const b = document.querySelector(`.fav-star[data-fav-sid="${s}"]`); return b && b.getAttribute('aria-pressed') === 'false' && !b.hasAttribute('aria-busy'); }, dsid);
    const k1 = await cur(p);
    await p.keyboard.press(' ');
    await p.waitForFunction(s => document.querySelector(`.fav-star[data-fav-sid="${s}"]`)?.getAttribute('aria-pressed') === 'true', dsid);
    const k2 = await cur(p);
    ok('[A07] 鍵盤 Enter／空白鍵只切換收藏 (不暫停、不換題)，焦點留在星星', k1.cur === st.cur && k2.cur === st.cur && !k2.paused && !(await p.locator('.qz-paused').count()) && await ev(p, () => document.activeElement && document.activeElement.classList.contains('fav-star')) && await isFav(p, dsid));
    ok('[A07] 星星有「收藏字義：英文(詞性)中文」名稱與 aria-pressed', /^收藏字義：.+\(.*\).+/.test(await ks.getAttribute('aria-label')) && (await ks.getAttribute('aria-pressed')) === 'true', await ks.getAttribute('aria-label'));
    if (AXE) { const v = await axeRun(p, '.qz-card'); ok('[E01] axe：作答後題目卡 (含星星) 沒有 critical／serious', v && v.length === 0, (v || []).join(' ;; ')); }
    // 完成測驗：結果頁「新增收藏」
    await answerRest(p);
    const att = await ev(p, async M => { const a = (await import(M + 'quiz/qstore.js')).allAttempts()[0]; return a ? { fav: a.favAdded || [], n: a.questions.length } : null; }, M);
    ok('[A08] 交卷紀錄的新增收藏包含星星收藏的字義', att && att.fav.includes(dsid), JSON.stringify(att));
    ok('[A08] 結果頁「這次測驗帶來的變化」列出新增收藏', /新增收藏/.test(await p.locator('body').innerText()));
    // 重新整理後保留
    await p.reload(); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
    ok('[A09] 重新整理後收藏保留', await isFav(p, dsid) && !(await isFav(p, csid)));
    const ls1 = await lsKeys(p);
    const stores = await ev(p, async M => [...(await import(M + 'store.js')).getDB().objectStoreNames].sort().join(), M);
    ok('[E02] 收藏沿用既有紀錄：localStorage 鍵都屬於本站且沒有收藏專用鍵；IndexedDB 資料表不變', ls1.every(k => k.startsWith('vocab6000Lab.') && !/fav|star/i.test(k)) && stores === STORES0, `${ls1.filter(k => !ls0.includes(k)).join()} | ${stores}`);
    ok('[E03] 沒有頁面錯誤、沒有外部請求', !p.errs.length && !p.external.length, [...p.errs, ...p.external].join(' | '));
    await p.context().close();
  }

  /* ------------------------------ B 考試模式 ------------------------------ */
  {
    const p = await newPage();
    const started = await startQuiz(p, { types: ['cloze-choice'], size: 5, years: [2], style: 'exam' });
    ok('[B00] 克漏字考試開始', started);
    let none = true;
    for (let k = 0; k < 5; k++) {
      const st = await cur(p);
      await p.click(`[data-opt="${(st.ci + 1) % 4}"]`);
      if (await p.locator('.fav-star, [data-fav-sid]').count()) none = false;
      if (k < 4) { await p.click('[data-qz="next"]'); await p.waitForTimeout(120); }
    }
    ok('[B01] 考試作答期間完全沒有星星', none);
    const qs = await ev(p, async M => (await import(M + 'quiz/qstore.js')).peekDraft().questions.map(q => ({ questionId: q.questionId, type: q.type, sid: q.senseId, options: q.options.map(o => ({ text: o.text, senseId: o.senseId || null })) })), M);
    await p.click('[data-qz="submit"]');
    await p.click('.modal-actions .btn.primary');
    await p.waitForSelector('.qz-item', { timeout: 20000 });
    const exp = await expectStars(p, qs);
    const valid = exp.map(a => a.filter(Boolean).length);
    const shown = await ev(p, () => [...document.querySelectorAll('.qz-item')].map(it => [...it.querySelectorAll('.qz-options .qz-opt-wrap')].map(w => { const s = w.querySelector('.fav-star'); return s ? (s.dataset.favEntry ? 'e:' + s.dataset.favEntry : 's:' + s.dataset.favSid) : null; })));
    ok('[B02] 交卷後結果回顧：字義星星＝記錄的字庫字義；詞條星星＝拼字對應唯一官方詞條的誘答；其他沒有', JSON.stringify(shown) === JSON.stringify(exp) && valid.every(n => n >= 1), `${JSON.stringify(shown)} / ${JSON.stringify(exp)}`);
    const sid0 = qs[0].sid;
    const main = p.locator(`.qz-item[data-i="0"] [data-res="fav"]`);
    await p.click(`.qz-item[data-i="0"] .qz-opt-star[data-fav-sid="${sid0}"]`);
    await toastText(p, '已加入單字本');
    await p.waitForFunction(() => /已收藏/.test(document.querySelector('.qz-item[data-i="0"] [data-res="fav"]').textContent));
    ok('[B03] 結果回顧點正解星星：主要按鈕同步、題目不收合', await isFav(p, sid0) && (await main.getAttribute('aria-pressed')) === 'true' && await ev(p, () => document.querySelector('.qz-item[data-i="0"]').open));
    await main.click(); await toastText(p, '已取消收藏');
    await p.waitForFunction(s => document.querySelector(`.qz-item[data-i="0"] .qz-opt-star[data-fav-sid="${s}"]`).getAttribute('aria-pressed') === 'false', sid0);
    ok('[B03] 結果回顧按主要按鈕取消：星星同步', !(await isFav(p, sid0)));
    if (await p.locator('[data-res="paper"]').count()) {
      // 錯題重測資格算完後結果頁會重繪 (按鈕位置下移)：等重繪完成再按「完整試卷」，並確認進入完整試卷畫面
      await p.waitForFunction(() => !document.querySelector('[data-retest="pending"]'), null, { timeout: 15000 }).catch(() => null);
      await p.click('[data-res="paper"]');
      await p.waitForSelector('.qz-paper .qz-item', { timeout: 15000 }).catch(() => null);
      const total = valid.reduce((a, b) => a + b, 0);
      // 完整試卷重繪完成後再計數
      await p.waitForFunction(({ n, total }) => document.querySelectorAll('.qz-item').length === n && document.querySelectorAll('.qz-options .fav-star').length === total, { n: qs.length, total }, { timeout: 10000 }).catch(() => null);
      const paper = await p.locator('.qz-options .fav-star').count();
      const where = paper === total ? '' : await ev(p, () => `${location.hash} | ${(document.querySelector('h1') || {}).textContent || ''} | items ${document.querySelectorAll('.qz-item').length} | paper ${!!document.querySelector('.qz-paper')}`);
      ok('[B04] 完整試卷同樣有選項星星', paper === total, `${paper}${where ? ' | ' + where : ''}`);
    }
    ok('[B05] 沒有頁面錯誤', !p.errs.length, p.errs.join(' | '));
    await p.context().close();
  }

  /* ------------------------------ C 配對題 ------------------------------ */
  {
    const p = await newPage({ width: 390, height: 844, mobile: true });
    const started = await startQuiz(p, { types: ['matching'], size: 5, years: [] });
    if (started) {
      const st = await cur(p);
      for (let i = 0; i < 4; i++) { await p.click(`[data-mw="${i}"]`); await p.click(`[data-mm="${st.mo.indexOf(i)}"]`); }
      ok('[C01] 配對作答中沒有星星', (await p.locator('.fav-star').count()) === 0);
      await p.click('[data-qz="check"]'); await p.waitForSelector('.qz-match-key');
      const keys = await ev(p, () => [...document.querySelectorAll('.qz-match-key .fav-star')].map(s => s.dataset.favSid));
      ok('[C02] 「正確配對」每組一顆星星 (字義 ID＝配對記錄)', keys.length === 4 && [...keys].sort().join() === [...st.pairs].sort().join(), keys.join());
      const k0 = p.locator('.qz-match-key .fav-star').first();
      await k0.click(); await toastText(p, '已加入單字本');
      ok('[C03] 配對星星可收藏', await isFav(p, keys[0]));
      if (SHOTS) await p.screenshot({ path: join(SHOTS, 'phone-light-matching-key.png'), fullPage: false });
      await k0.click(); await toastText(p, '已取消收藏');
    } else ok('[C00] 配對題無法開始 (略過)', false, 'start disabled');
    ok('[C04] 沒有頁面錯誤', !p.errs.length, p.errs.join(' | '));
    await p.context().close();
  }

  /* ------------------------------ D 寫入失敗 ------------------------------ */
  {
    const p = await newPage();
    await startQuiz(p, { types: ['word-choice'], size: 5, years: [2] });
    const st = await cur(p);
    await p.click(`[data-opt="${st.ci}"]`); await p.click('[data-qz="check"]'); await p.waitForSelector('.qz-opt-star');
    const sid = st.opts[(st.ci + 1) % 4];
    await ev(p, () => {
      window.__orig = { put: IDBObjectStore.prototype.put, set: Storage.prototype.setItem };
      IDBObjectStore.prototype.put = function () { throw new Error('E2E 模擬寫入失敗'); };
      Storage.prototype.setItem = function () { throw new Error('E2E 模擬 localStorage 已滿'); };
    });
    await p.click(`.qz-opt-star[data-fav-sid="${sid}"]`);
    const t = await toastText(p, '收藏沒有儲存成功，請再試一次', 6000);
    await p.waitForFunction(s => document.querySelector(`.qz-opt-star[data-fav-sid="${s}"]`).getAttribute('aria-pressed') === 'false' && !document.querySelector(`.qz-opt-star[data-fav-sid="${s}"]`).hasAttribute('aria-busy'), sid, { timeout: 6000 }).catch(() => null);
    const shownOk = await ev(p, () => [...document.querySelectorAll('.toast-stack, .toast')].some(x => /已加入單字本/.test(x.textContent)));
    ok('[D01] 寫入失敗：提示「收藏沒有儲存成功，請再試一次」、星星還原、不顯示成功', t && !shownOk && !(await isFav(p, sid)) && (await starAttr(p, `.qz-opt-star[data-fav-sid="${sid}"]`)) === 'false');
    await ev(p, () => { IDBObjectStore.prototype.put = window.__orig.put; Storage.prototype.setItem = window.__orig.set; });
    await p.waitForTimeout(400);
    await p.click(`.qz-opt-star[data-fav-sid="${sid}"]`);
    ok('[D02] 恢復後再按一次即可收藏', await toastText(p, '已加入單字本') && await isFav(p, sid));
    // 只有 IndexedDB 失敗、localStorage 備援快照寫入成功：視為已儲存 (與既有學習紀錄的備援規則相同)
    const sid2 = st.opts[(st.ci + 2) % 4];
    await p.evaluate(() => document.querySelectorAll('.toast-stack .toast, .toast').forEach(t => t.remove()));
    await ev(p, () => { window.__orig2 = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function () { throw new Error('E2E 模擬 IndexedDB 寫入失敗'); }; });
    await p.click(`.qz-opt-star[data-fav-sid="${sid2}"]`);
    const t3 = await toastText(p, '已加入單字本', 6000);
    const snap = await ev(p, ({ sid }) => { const s = JSON.parse(localStorage.getItem('vocab6000Lab.progressBackup.v1') || '{}'); return s.s && s.s[sid] ? s.s[sid][1] : null; }, { sid: sid2 });
    ok('[D03] 只有 IndexedDB 失敗、localStorage 備援成功：視為已收藏', t3 && await isFav(p, sid2) && snap === 1, `snap=${snap}`);
    await ev(p, () => { IDBObjectStore.prototype.put = window.__orig2; });
    await p.context().close();
  }

  /* ------------------------------ F 撰寫題誘答：詞條星星 ------------------------------ */
  for (const [width, dark] of [[1280, false], [320, true]]) {
    const mobile = width < 700;
    const p = await newPage({ width, height: mobile ? 760 : 900, dark, mobile });
    const started = await startQuiz(p, { types: ['gsat-mock'], size: 5 });
    ok(`[F00] ${width}px 學測詞彙模擬練習開始`, started);
    // 找一題有詞條誘答的題目 (最多 5 題)
    let found = null, preShown = false;
    for (let k = 0; k < 5 && !found; k++) {
      const q = await ev(p, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); const q = d.questions[d.cur]; return { cur: d.cur, questionId: q.questionId, type: q.type, ci: q.correctIndex, options: q.options.map(o => ({ text: o.text, senseId: o.senseId || null, rationaleZh: o.rationaleZh || '' })) }; }, M);
      const [exp] = await expectStars(p, [q]);
      const di = exp.findIndex((x, i) => i !== q.ci && x && x.startsWith('e:'));
      if (await p.locator('.fav-star, [data-fav-entry], .qz-entry-gloss').count()) preShown = true;
      const wrong = di >= 0 ? di : (q.ci + 1) % 4;
      await p.click(`[data-opt="${wrong}"]`); await p.click('[data-qz="check"]'); await p.waitForSelector('[data-qz="next"]');
      if (di >= 0) found = { q, exp, di, wrong };
      else { await p.click('[data-qz="next"]'); await p.waitForTimeout(150); }
    }
    if (!found) { ok(`[F01] ${width}px 找得到有詞條誘答的題目`, false); await p.context().close(); continue; }
    ok(`[F01] ${width}px 作答前沒有星星或字庫字義`, !preShown);
    const { q, exp, di } = found;
    const eid = exp[di].slice(2);
    const shown = await ev(p, () => [...document.querySelectorAll('.qz-options .qz-opt-wrap')].map(w => { const s = w.querySelector('.fav-star'); return s ? (s.dataset.favEntry ? 'e:' + s.dataset.favEntry : 's:' + s.dataset.favSid) : null; }));
    ok(`[F01] ${width}px 作答後：誘答的星星與規則相同 (字義／詞條／沒有)`, JSON.stringify(shown) === JSON.stringify(exp), `${JSON.stringify(shown)} / ${JSON.stringify(exp)}`);
    const wrap = p.locator('.qz-options .qz-opt-wrap').nth(di);
    // 依元素順序比對 (解析可能以選項英文開頭，不能用文字位置判斷)：選項文字 → 字庫字義 → 誘答解析
    const lines = await wrap.locator('.qz-opt-text > span').evaluateAll(els => els.map(e => ({ cls: e.className, text: e.textContent })));
    const rat = q.options[di].rationaleZh;
    const gi = lines.findIndex(l => /\bqz-entry-gloss\b/.test(l.cls));
    const gloss = gi >= 0 ? lines[gi].text : '';
    const ri = rat ? lines.findIndex(l => l.text === rat) : -1;
    ok(`[F02] ${width}px 誘答「${q.options[di].text}」下方顯示字庫字義，誘答解析保留`, gi === 1 && lines[0].text === q.options[di].text && gloss.length > 1 && (!rat || ri === gi + 1), `${gloss} | ${(rat || '').slice(0, 20)} | ${JSON.stringify(lines.map(l => l.cls))}`);
    const star = wrap.locator('.fav-star');
    ok(`[F02] ${width}px 詞條星星名稱「收藏詞條：…」、提示「加入單字本(整個詞条)」`.replace('条', '條'), /^收藏詞條：.+/.test(await star.getAttribute('aria-label')) && (await star.getAttribute('title')) === '加入單字本(整個詞條)' && (await star.getAttribute('aria-pressed')) === 'false', await star.getAttribute('aria-label'));
    const st0 = await cur(p);
    const senseBefore = await ev(p, async ({ M, eid }) => { const st = await import(M + 'store.js'); const D = (await import(M + 'data.js')).getData(); return D.byId.get(eid).senses.map(s => st.isSenseFav(s.senseId)); }, { M, eid });
    await star.click();
    const t1 = await toastText(p, '已加入單字本');
    await p.waitForFunction(e => { const b = document.querySelector(`.fav-star[data-fav-entry="${e}"]`); return b && b.getAttribute('aria-pressed') === 'true' && !b.hasAttribute('aria-busy'); }, eid);
    const st1 = await cur(p);
    const idb = await idbEntry(p, eid);
    const senseAfter = await ev(p, async ({ M, eid }) => { const st = await import(M + 'store.js'); const D = (await import(M + 'data.js')).getData(); return D.byId.get(eid).senses.map(s => st.isSenseFav(s.senseId)); }, { M, eid });
    ok(`[F03] ${width}px 點詞條星星：收藏整個詞條 (entryStates.fav)、提示「已加入單字本」`, t1 && await isEntryFav(p, eid) && idb && idb.fav === true && idb.id === eid, JSON.stringify(idb));
    ok(`[F03] ${width}px 點星星不選取、不改答案、不換題、不暫停；字義收藏與「新增收藏」不變`, st1.cur === st0.cur && st1.value === st0.value && st1.checked && !st1.paused && JSON.stringify(st1.favAdded) === JSON.stringify(st0.favAdded) && JSON.stringify(senseAfter) === JSON.stringify(senseBefore), JSON.stringify({ st1, senseAfter }));
    if (width === 1280) {
      // 分級字庫的詞條收藏是同一筆紀錄：我的單字本看得到
      const er = await ev(p, async ({ M, eid }) => ({ ...(await import(M + 'store.js')).getEntryRec(eid) }), { M, eid });
      ok('[F04] 詞條收藏與分級字庫／單字本的詞條收藏是同一筆紀錄 (entryStates，以 entryId 為鍵)', er.fav === true && er.favAt > 0, JSON.stringify(er));
      // 再點一次取消
      await star.click(); await toastText(p, '已取消收藏');
      await p.waitForFunction(e => { const b = document.querySelector(`.fav-star[data-fav-entry="${e}"]`); return b && b.getAttribute('aria-pressed') === 'false' && !b.hasAttribute('aria-busy'); }, eid);
      ok('[F05] 再點一次取消詞條收藏', !(await isEntryFav(p, eid)) && (await idbEntry(p, eid)).fav === false);
      // 鍵盤
      await star.focus(); await p.keyboard.press('Enter');
      await p.waitForFunction(e => { const b = document.querySelector(`.fav-star[data-fav-entry="${e}"]`); return b && b.getAttribute('aria-pressed') === 'true' && !b.hasAttribute('aria-busy'); }, eid);
      ok('[F05] 鍵盤 Enter 切換詞條收藏，焦點留在星星、不換題', await isEntryFav(p, eid) && (await cur(p)).cur === st0.cur && await ev(p, () => document.activeElement && document.activeElement.classList.contains('fav-star')));
      if (AXE) { const v = await axeRun(p, '.qz-card'); ok('[F06] axe：學測詞彙模擬作答後 (含詞條星星) 沒有 critical／serious', v && v.length === 0, (v || []).join(' ;; ')); }
      // 重新整理後保留
      await p.reload(); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 90000 });
      ok('[F07] 重新整理後詞條收藏保留', await isEntryFav(p, eid));
    } else {
      await p.mouse.move(0, 0);
      const L = await starLayout(p);
      ok(`[F06] ${width}px ${dark ? '深色' : '淺色'}：詞條星星 44×44、在卡片內、不遮住文字、沒有水平溢出`, L.n === exp.filter(Boolean).length && !L.bad.length && L.overflowX <= 0, JSON.stringify(L));
      if (AXE) { const v = await axeRun(p, '.qz-card'); ok(`[F06] axe：${width}px 深色學測詞彙模擬作答後沒有 critical／serious`, v && v.length === 0, (v || []).join(' ;; ')); }
      if (SHOTS) {
        await p.evaluate(() => document.querySelectorAll('.toast-stack .toast, .toast').forEach(t => t.remove()));
        await wrap.scrollIntoViewIfNeeded();
        await p.screenshot({ path: join(SHOTS, `phone-${width}-dark-gsat-mock-entry-star.png`) });
      }
    }
    ok(`[F08] ${width}px 沒有頁面錯誤`, !p.errs.length, p.errs.join(' | '));
    await p.context().close();
  }
  if (SHOTS) {
    const p = await newPage({ width: 390, height: 844, mobile: true });
    await startQuiz(p, { types: ['gsat-mock'], size: 5 });
    for (let k = 0; k < 5; k++) {
      const q = await ev(p, async M => { const d = (await import(M + 'quiz/qstore.js')).peekDraft(); const q = d.questions[d.cur]; return { questionId: q.questionId, type: q.type, ci: q.correctIndex, options: q.options.map(o => ({ text: o.text, senseId: o.senseId || null })) }; }, M);
      const [exp] = await expectStars(p, [q]);
      const di = exp.findIndex((x, i) => i !== q.ci && x && x.startsWith('e:'));
      await p.click(`[data-opt="${di >= 0 ? di : (q.ci + 1) % 4}"]`); await p.click('[data-qz="check"]'); await p.waitForSelector('[data-qz="next"]');
      if (di >= 0) {
        await p.locator('.qz-options .fav-star[data-fav-entry]').first().click(); await toastText(p, '已加入單字本');
        await p.evaluate(() => document.querySelectorAll('.toast-stack .toast, .toast').forEach(t => t.remove()));
        await p.mouse.move(0, 0);
        await p.locator('.qz-options').scrollIntoViewIfNeeded();
        await p.screenshot({ path: join(SHOTS, 'phone-390-light-gsat-mock-entry-star.png'), fullPage: false });
        await p.screenshot({ path: join(SHOTS, 'phone-390-light-gsat-mock-entry-star-full.png'), fullPage: true });
        break;
      }
      await p.click('[data-qz="next"]'); await p.waitForTimeout(150);
    }
    await p.context().close();
  }

  /* ------------------------------ E 版面 ------------------------------ */
  for (const width of [320, 390, 768, 1280]) for (const dark of [false, true]) {
    const mobile = width < 700;
    const p = await newPage({ width, height: mobile ? 760 : 900, dark, mobile });
    await startQuiz(p, { types: ['word-choice'], size: 5, years: [3] });
    const st = await cur(p);
    await p.click(`[data-opt="${(st.ci + 1) % 4}"]`); await p.click('[data-qz="check"]'); await p.waitForSelector('.qz-opt-star');
    await p.click(`.qz-opt-star[data-fav-sid="${st.opts[st.ci]}"]`); await toastText(p, '已加入單字本');
    await p.mouse.move(0, 0);
    const L = await starLayout(p);
    ok(`[E04] ${width}px ${dark ? '深色' : '淺色'}：4 顆星星 44×44、在卡片內、不遮住代號／文字／對錯標記、沒有水平溢出`, L.n === 4 && !L.bad.length && L.overflowX <= 0, JSON.stringify(L));
    const colors = await ev(p, () => [...document.querySelectorAll('.qz-opt-star')].map(s => getComputedStyle(s).color));
    ok(`[E05] ${width}px ${dark ? '深色' : '淺色'}：已收藏實心金色、未收藏灰色`, new Set(colors).size === 2, colors.join(' '));
    if (SHOTS) {
      await p.evaluate(() => document.querySelectorAll('.toast-stack .toast, .toast').forEach(t => t.remove()));
      await p.locator('.qz-options').scrollIntoViewIfNeeded();
      await p.screenshot({ path: join(SHOTS, `${mobile ? 'phone' : width === 768 ? 'tablet' : 'desktop'}-${width}-${dark ? 'dark' : 'light'}-options.png`) });
    }
    if (dark && width === 390 && AXE) { const v = await axeRun(p, '.qz-card'); ok('[E01] axe：手機深色作答後題目卡沒有 critical／serious', v && v.length === 0, (v || []).join(' ;; ')); }
    if (p.errs.length) ok(`[E03] ${width}px 頁面錯誤`, false, p.errs.join(' | '));
    await p.context().close();
  }
} catch (e) {
  ok('執行過程沒有例外', false, e.stack || e.message);
} finally {
  await browser.close();
  server.kill();
}
const fail = results.filter(r => !r.pass);
console.log(`\n${results.length - fail.length}/${results.length} 通過`);
if (args.out) writeFileSync(args.out, JSON.stringify({ total: results.length, failed: fail.length, results }, null, 2));
process.exit(fail.length ? 1 : 0);
