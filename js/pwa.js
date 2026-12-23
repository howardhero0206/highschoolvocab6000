/* ==========================================================================
   PWA(加入主畫面、離線使用、安全更新)
   - 註冊 sw.js(scope './'＝只有 /highschoolvocab6000/)；不支援 Service Worker 或以 file:// 開啟時，網站照常運作、只是不能離線。
   - 更新：新版在背景下載並驗證完成後顯示提示；只有學生按「立即更新」才切換，絕不在練習中強制重新整理。
     切換前先儲存所有進度(單字卡、智慧複習、未提交的測驗、單字本與筆記)，重新載入後可從原處繼續。
     重新載入有防無限循環保護；更新失敗時繼續使用目前版本。
   - 網路狀態：離線時顯示小標示；恢復連線時不顯示「同步」之類的訊息(本站沒有雲端同步，紀錄一直在這台裝置)。
   - 安裝：只在瀏覽器真的支援時(beforeinstallprompt)顯示安裝按鈕；iPhone／iPad 顯示手動步驟；已安裝或從主畫面開啟時不再提示。
   - 不蒐集任何資料、不傳送任何紀錄；離線快取只包含網站本身的檔案。
   ========================================================================== */
import { SITE } from './site.js';
import { NS } from './namespace.js';
import { esc, icon, toast, modal } from './ui.js';
import { lsGet, lsSet, LS_PREFIX } from './store.js';
import { peek as peekFlashcards, flush as flushFlashcards } from './flashcards/session.js';
import { peek as peekReview, flush as flushReview } from './srs/session.js';
import * as qstore from './quiz/qstore.js';
import * as mine from './mine/mstore.js';
import { flush as flushAnalytics } from './analytics/engine.js';
import { takeDirect, putDirect, onDirect } from './datafetch.js';

const LS_PWA = LS_PREFIX + 'pwa.v1';           // { installedAt, lastInstallError, lastCheck, dismissedBuild }
const SS_UPDATING = 'vocab6000Lab.pwa.updating';
const SS_RELOADED = 'vocab6000Lab.pwa.reloadedAt';
const SS_SNOOZE = 'vocab6000Lab.pwa.snooze';
const CACHE_PREFIX = NS.cachePrefix;
const BUSY_ROUTES = new Set(['flashcards', 'review', 'quiz']);

let reg = null;
let deferredPrompt = null;
let route = '';
let waitingInfo = null;      // { version, build, cache }
let hadController = false;
let lastError = null;
let regError = null;
const listeners = new Set();
const meta = () => { const v = lsGet(LS_PWA, null); return v && typeof v === 'object' ? v : {}; };
const setMeta = patch => lsSet(LS_PWA, { ...meta(), ...patch });
const emit = () => listeners.forEach(fn => { try { fn(state()); } catch (e) { /* noop */ } });
const ss = { get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* noop */ } }, del(k) { try { sessionStorage.removeItem(k); } catch (e) { /* noop */ } } };

export function onPwa(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function swSupported() { return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:'; }
export function isStandalone() {
  try { return !!((window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: minimal-ui)').matches)) || navigator.standalone === true); } catch (e) { return false; }
}
export function platform() {
  const ua = navigator.userAgent || '';
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS/.test(ua) ? 'ios-other' : 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}
export function state() {
  const m = meta();
  return {
    supported: swSupported(), registered: !!reg, controlled: !!(swSupported() && navigator.serviceWorker.controller),
    waiting: !!(reg && reg.waiting), waitingInfo, version: SITE.version,
    standalone: isStandalone(), platform: platform(), canInstall: !!deferredPrompt && !isStandalone(),
    installedAt: m.installedAt || null, online: navigator.onLine, lastInstallError: m.lastInstallError || null, regError,
  };
}

/* ------------------------------ 與 Service Worker 溝通 ------------------------------ */
function ask(worker, msg, timeout = 5000, onProgress = null) {
  return new Promise((resolve, reject) => {
    if (!worker) { reject(new Error('no-worker')); return; }
    const ch = new MessageChannel();
    let t = setTimeout(() => reject(new Error('timeout')), timeout);
    ch.port1.onmessage = e => {
      // Phase 3：下載進度 (不結束等待；每次進度重新計時，大型級別不會因總時間過長而逾時)
      if (e.data && e.data.progress) { clearTimeout(t); t = setTimeout(() => reject(new Error('timeout')), timeout); if (onProgress) onProgress(e.data); return; }
      clearTimeout(t); resolve(e.data);
    };
    try { worker.postMessage(msg, [ch.port2]); } catch (e) { clearTimeout(t); reject(e); }
  });
}
/* 目前使用中的離線檔案狀態：{ version, build, cache, ready, core:{total,cached,bytes}, extra:{...,items}, missing } */
export async function offlineStatus() {
  if (!swSupported()) return null;
  const r = reg || await navigator.serviceWorker.getRegistration('./').catch(() => null);
  const w = r && r.active;
  if (!w) return null;
  try { return await ask(w, { type: 'STATUS' }); } catch (e) { return null; }
}
export async function downloadExtras(only) {
  const r = reg || await navigator.serviceWorker.getRegistration('./');
  if (!r || !r.active) throw new Error('not-ready');
  return ask(r.active, { type: 'CACHE_EXTRA', only: only || null }, 180000);
}
/* 依級別下載／移除分級離線檔案(只動本站目前版本的快取) */
export async function downloadLevel(level, onProgress = null) {
  const r = reg || await navigator.serviceWorker.getRegistration('./');
  if (!r || !r.active) throw new Error('not-ready');
  return ask(r.active, { type: 'CACHE_EXTRA', level: Number(level), progress: !!onProgress }, 60000, onProgress);
}
export async function cancelLevel(level) {
  const r = reg || await navigator.serviceWorker.getRegistration('./');
  if (!r || !r.active) return { ok: false };
  return ask(r.active, { type: 'CANCEL_EXTRA', level: Number(level) }, 5000);
}
export async function removeLevel(level) {
  const r = reg || await navigator.serviceWorker.getRegistration('./');
  if (!r || !r.active) throw new Error('not-ready');
  return ask(r.active, { type: 'UNCACHE_LEVEL', level: Number(level) }, 30000);
}
export async function repairFiles() {
  const r = reg || await navigator.serviceWorker.getRegistration('./');
  if (!r || !r.active) throw new Error('not-ready');
  return ask(r.active, { type: 'REPAIR' }, 180000);
}
/* 完全重設離線功能：只移除本網站的 Service Worker 與 vocab6000-lab- 快取，不動任何學習紀錄 */
export function resetOffline() {
  if (window.__v6kRepair) return window.__v6kRepair();
  location.reload();
  return Promise.resolve();
}
/* 離線功能準備好之前 (第一次開啟網站) 直接由網路載入的例句、題庫等檔案，請 Service Worker 補存一份，下次離線才有。
   伺服器回 304 時沿用瀏覽器剛下載的內容，不會重複下載；失敗時保留清單，下次有檔案載入時再試。 */
let keeping = false;
async function keepUsed() {
  if (keeping || !reg || !reg.active || !navigator.onLine) return;
  const list = takeDirect();
  if (!list.length) return;
  keeping = true;
  try { const r = await downloadExtras(list); if (!r || !r.ok) putDirect(list); }
  catch (e) { putDirect(list); }
  finally { keeping = false; }
}
export async function ownCacheNames() {
  if (!window.caches) return [];
  return (await caches.keys()).filter(k => k.startsWith(CACHE_PREFIX));
}

/* ------------------------------ 更新 ------------------------------ */
/* 上次檢查更新的時間 (學生按「檢查更新」或恢復連線時自動檢查)；從未檢查時為 null */
export function lastCheck() { const t = Number(meta().lastCheck); return Number.isFinite(t) && t > 0 ? t : null; }
export async function checkUpdate() {
  if (!reg) return 'unsupported';
  if (!navigator.onLine) return 'offline';
  try { await reg.update(); setMeta({ lastCheck: Date.now() }); } catch (e) { return 'error'; }
  if (reg.waiting) { await readWaiting(); return 'ready'; }
  if (reg.installing) return 'installing';
  return 'none';
}
async function readWaiting() {
  if (!reg || !reg.waiting) { waitingInfo = null; return; }
  try { const s = await ask(reg.waiting, { type: 'STATUS' }); waitingInfo = { version: s.version, build: s.build, cache: s.cache }; }
  catch (e) { waitingInfo = waitingInfo || null; }
  showUpdate();
  emit();
}
export function busyText() {
  const bits = [];
  try { const f = peekFlashcards(); if (f && f.status === 'active') bits.push('單字卡'); } catch (e) { /* noop */ }
  try { const r = peekReview(); if (r && r.status === 'active') bits.push('智慧複習'); } catch (e) { /* noop */ }
  try { if (qstore.peekDraft()) bits.push('尚未提交的測驗'); } catch (e) { /* noop */ }
  return bits.join('、');
}
async function saveEverything() {
  const jobs = [];
  try { flushFlashcards(); } catch (e) { /* noop */ }
  try { flushReview(); } catch (e) { /* noop */ }
  try { qstore.flushDraft(); } catch (e) { /* noop */ }
  try { flushAnalytics(); } catch (e) { /* noop */ }
  try { jobs.push(mine.flush()); } catch (e) { /* noop */ }
  window.dispatchEvent(new CustomEvent('gsat:before-update'));
  await Promise.race([Promise.allSettled(jobs), new Promise(r => setTimeout(r, 2500))]);
}
export async function applyUpdate() {
  if (!reg || !reg.waiting) { toast('目前沒有待更新的版本'); return false; }
  const busy = busyText();
  if (busy) {
    const ok = await modal({
      title: '現在更新嗎？',
      html: `<p>妳有進行中的${esc(busy)}。更新前會先儲存目前進度，更新後可以從首頁或原頁面繼續。</p><p class="section-note">也可以先完成目前的學習，稍後再到「個人設定 → 離線與 App」更新。</p>`,
      actions: [{ label: '稍後更新', value: false }, { label: '儲存進度並更新', kind: 'primary', value: true }],
    });
    if (!ok) return false;
  }
  await saveEverything();
  ss.set(SS_UPDATING, String(Date.now()));
  const w = reg.waiting;
  if (!w) { ss.del(SS_UPDATING); return false; }
  w.postMessage({ type: 'SKIP_WAITING' });
  setTimeout(() => {
    if (ss.get(SS_UPDATING)) { ss.del(SS_UPDATING); toast('更新沒有完成，目前版本仍可正常使用；稍後會再試一次。'); }
  }, 12000);
  return true;
}
function onControllerChange() {
  if (!hadController) { hadController = true; emit(); keepUsed(); return; }   // 第一次安裝後開始接管：不需要重新載入
  const started = Number(ss.get(SS_UPDATING) || 0);
  if (started && Date.now() - started < 60000) {
    const last = Number(ss.get(SS_RELOADED) || 0);
    if (Date.now() - last < 15000) { ss.del(SS_UPDATING); return; }  // 防止重新載入循環
    ss.set(SS_RELOADED, String(Date.now()));
    ss.del(SS_UPDATING);
    location.reload();
    return;
  }
  /* 其他分頁已更新：這個分頁仍是舊程式，提示在方便時重新整理(不強制) */
  showUpdate(true);
}

/* 更新提示(不搶焦點；練習頁面縮成小標籤) */
let bar = null;
function ensureBar() {
  if (bar) return bar;
  bar = document.createElement('div');
  bar.className = 'pwa-update';
  bar.id = 'pwa-update';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', '網站更新');
  bar.hidden = true;
  document.body.appendChild(bar);
  bar.addEventListener('click', async e => {
    const b = e.target.closest('[data-pwa]');
    if (!b) return;
    const k = b.dataset.pwa;
    if (k === 'apply') applyUpdate();
    if (k === 'later') { ss.set(SS_SNOOZE, (waitingInfo && waitingInfo.build) || 'x'); bar.hidden = true; toast('好的，之後可以在「個人設定 → 離線與 App」更新'); }
    if (k === 'notes') showWhatsNew();
    if (k === 'expand') { bar.classList.remove('is-mini'); paintBar(false); const f = bar.querySelector('[data-pwa="apply"]'); if (f) f.focus(); }
    if (k === 'reload') location.reload();
  });
  return bar;
}
let otherTab = false;
function paintBar(mini) {
  const v = waitingInfo && waitingInfo.version ? `v${waitingInfo.version}` : '新版本';
  if (otherTab) {
    bar.innerHTML = `<p class="pwa-update-text" aria-live="polite">網站已在其他分頁更新。妳可以在完成目前的學習後重新整理這一頁。</p>
      <div class="pwa-update-acts"><button type="button" class="btn sm primary" data-pwa="reload">重新整理</button><button type="button" class="btn sm ghost" data-pwa="later">稍後</button></div>`;
    return;
  }
  if (mini) {
    bar.innerHTML = `<button type="button" class="pwa-mini" data-pwa="expand" aria-label="有新版本，查看更新選項">${icon('refresh')}<span>有新版本</span></button>`;
    return;
  }
  bar.innerHTML = `<p class="pwa-update-text" aria-live="polite">新版網站已準備完成，妳可以在完成目前的學習後更新。</p>
    <p class="pwa-update-ver">目前版本 v${esc(SITE.version)}　→　${esc(v)}</p>
    <div class="pwa-update-acts">
      <button type="button" class="btn sm primary" data-pwa="apply">立即更新</button>
      <button type="button" class="btn sm" data-pwa="later">稍後更新</button>
      <button type="button" class="btn sm ghost" data-pwa="notes">查看更新內容</button>
    </div>`;
}
function showUpdate(fromOtherTab) {
  if (fromOtherTab) otherTab = true;
  if (!otherTab && !(reg && reg.waiting)) return;
  const snooze = ss.get(SS_SNOOZE);
  if (!otherTab && snooze && snooze === ((waitingInfo && waitingInfo.build) || 'x')) return;
  ensureBar();
  const mini = BUSY_ROUTES.has(route) && !otherTab;
  bar.classList.toggle('is-mini', mini);
  paintBar(mini);
  bar.hidden = false;
}
function cmpVer(a, b) { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; }
/* 讀取更新內容：新版的 changelog 在新版快取中(尚未啟用)，舊版程式只讀取資料、不執行新版程式 */
export async function whatsNew() {
  let log = null;
  try {
    if (waitingInfo && waitingInfo.cache && window.caches) {
      const c = await caches.open(waitingInfo.cache);
      const r = await c.match(new URL('data/changelog.json', location.href).href);
      if (r) log = await r.json();
    }
  } catch (e) { /* noop */ }
  if (!log) { try { const r = await fetch('data/changelog.json', { cache: 'no-cache' }); if (r.ok) log = await r.json(); } catch (e) { /* noop */ } }
  const list = log && Array.isArray(log.versions) ? log.versions : [];
  return list.filter(v => v.version && cmpVer(v.version, SITE.version) > 0);
}
async function showWhatsNew() {
  const list = await whatsNew();
  await modal({
    title: '更新內容',
    html: list.length ? list.map(v => `<h3 class="my-sub">v${esc(v.version)}・${esc(v.date || '')}</h3><p>${esc(v.title || '')}</p><ul>${(v.items || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')
      : '<p>目前無法讀取更新內容(可能是離線或新版尚未下載完成)。更新後可在「個人設定 → 版本更新紀錄」查看。</p>',
    actions: [{ label: '關閉', value: true }],
  });
}

/* ------------------------------ 網路狀態 ------------------------------ */
let pill = null;
function paintNet() {
  const off = !navigator.onLine;
  document.documentElement.toggleAttribute('data-offline', off);
  if (!pill) {
    pill = document.createElement('a');
    pill.className = 'net-pill';
    pill.href = '#/settings?section=offline';
    pill.setAttribute('role', 'status');
    document.body.appendChild(pill);
  }
  pill.hidden = !off;
  pill.innerHTML = off ? `${icon('wifi-off')}<span>離線中</span>` : '';
  pill.setAttribute('aria-label', off ? '目前離線，點一下查看可用功能' : '');
}

/* ------------------------------ 安裝 ------------------------------ */
export async function promptInstall() {
  if (!deferredPrompt) return 'unavailable';
  const p = deferredPrompt;
  deferredPrompt = null;
  try { await p.prompt(); const c = await p.userChoice; emit(); return c && c.outcome; } catch (e) { emit(); return 'error'; }
}

/* ------------------------------ 進入點 ------------------------------ */
export function init() {
  paintNet();
  window.addEventListener('online', () => { paintNet(); toast('已恢復網路連線。學習紀錄一直儲存在這台裝置，不受網路影響。'); emit(); if (reg) checkUpdate(); });
  window.addEventListener('offline', () => { paintNet(); toast('目前離線。已下載的功能仍可使用，紀錄會照常儲存在這台裝置。'); emit(); });
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); if (!isStandalone()) { deferredPrompt = e; emit(); } });
  window.addEventListener('appinstalled', () => { deferredPrompt = null; setMeta({ installedAt: Date.now() }); emit(); toast('已加入主畫面'); });
}
export function onRoute(key) {
  route = key || '';
  if (bar && !bar.hidden && !otherTab) { const mini = BUSY_ROUTES.has(route); if (mini !== bar.classList.contains('is-mini')) { bar.classList.toggle('is-mini', mini); paintBar(mini); } }
}
export async function afterBoot() {
  if (!swSupported()) { emit(); return; }
  hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
  try {
    reg = await navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' });
  } catch (e) {
    regError = String(e && e.message || e);
    console.warn('[pwa] register failed', e);
    emit();
    return;
  }
  const watch = w => {
    if (!w) return;
    let installed = false;
    w.addEventListener('statechange', () => {
      if (w.state === 'installed') { installed = true; if (navigator.serviceWorker.controller) readWaiting(); else emit(); }
      if (w.state === 'activated') emit();
      if (w.state === 'redundant' && !installed) { setMeta({ lastInstallError: Date.now() }); emit(); }
    });
  };
  if (!reg) { emit(); return; }
  if (reg.installing) watch(reg.installing);
  reg.addEventListener('updatefound', () => watch(reg.installing));
  if (reg.waiting && navigator.serviceWorker.controller) readWaiting();
  /* 定期檢查新版(只在頁面可見且有網路時；檢查失敗不影響使用) */
  const tick = () => { if (document.visibilityState === 'visible' && navigator.onLine && Date.now() - (meta().lastCheck || 0) > 30 * 60 * 1000) checkUpdate(); };
  document.addEventListener('visibilitychange', tick);
  setInterval(tick, 10 * 60 * 1000);
  let keepTimer = null;
  onDirect(() => { clearTimeout(keepTimer); keepTimer = setTimeout(keepUsed, 1500); });
  keepUsed();
  emit();
}
