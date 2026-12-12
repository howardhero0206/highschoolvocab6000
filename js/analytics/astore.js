/* ==========================================================================
   學習分析：每日熟悉度快照（Phase 7）— 沿用 IndexedDB `gsat-vocabulary-lab`（仍為 v1，不升級、不重設）
   為什麼需要：熟悉度（senseStates.level）只保存「目前」的值，舊版沒有保存每天的熟悉度，
   因此 Phase 7 之前的熟悉度變化無法重建（介面會標示「資料不足」，不會虛構）。
   從 Phase 7 開始，網站在學生有學習或標記時，記錄「當天結束時」的熟悉度：
     meta  analyticsDay:<YYYY-MM-DD>   { day, v, order, n, levels（每個字義一個字元 0～4，依 order 排列）, counts[5], createdAt, updatedAt }
     meta  analyticsOrder:<hash>       { hash, ids:[senseId…] }（字義排列順序；字庫更新後舊快照仍能對應）
     meta  analyticsMigration          Phase 7 第一次啟動的紀錄（只新增，不改動任何既有資料）
   - 只有「今天」的快照會被更新；過去的快照不再改寫（匯入時只補上缺少的日子，或在「覆蓋」時整批取代）。
   - 從未學習過的全新瀏覽器不會寫入任何快照。
   - 無法使用 IndexedDB 時改存 localStorage `gsatVocabLab.analytics.v1`（最近 180 天）；有 IndexedDB 時同時備援最近 30 天。
   - 本檔只讀寫上述 analytics* 資料；不會讀寫熟悉度、作答紀錄、測驗結果、學習計畫或 FSRS 排程。
   ========================================================================== */
import { getDB, getStatus, lsGet, lsSet, LS_PREFIX } from '../store.js';

export const DAY_PREFIX = 'analyticsDay:';
export const ORDER_PREFIX = 'analyticsOrder:';
export const META_MIGRATION = 'analyticsMigration';
export const LS_ANALYTICS = LS_PREFIX + 'analytics.v1';
export const LS_UI = LS_PREFIX + 'analytics.settings.v1';
export const ANALYTICS_DATA_VERSION = 1;
export const MIGRATION_VERSION = 1;
const LS_DAYS_MIRROR = 30, LS_DAYS_ONLY = 180;
const CHANNEL = 'gsat-vocabulary-lab-analytics';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HASH_RE = /^[0-9a-f]{8}-\d{1,6}$/;
const LV_RE = /^[0-4]*$/;
const MAX_SENSES = 50000;
export const TAB_ID = 'AT' + Math.random().toString(36).slice(2, 10);

const days = new Map();     // 'YYYY-MM-DD' → 快照
const orders = new Map();   // hash → ids
let migration = null;
let ready = false;
let channel = null;
const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify(evt) { listeners.forEach(fn => { try { fn(evt); } catch (e) { console.error(e); } }); }
function broadcast(type) { try { if (channel) channel.postMessage({ type, from: TAB_ID }); } catch (e) { /* noop */ } }
const db = () => getDB();
export function isReady() { return ready; }

/* ------------------------------ 格式檢查 ------------------------------ */
const nn = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(0, Math.round(Number(v))) : 0);
export function sanitizeSnap(r) {
  if (!r || typeof r !== 'object') return null;
  if (typeof r.day !== 'string' || !DAY_RE.test(r.day)) return null;
  if (typeof r.order !== 'string' || !HASH_RE.test(r.order)) return null;
  if (typeof r.levels !== 'string' || r.levels.length > MAX_SENSES || !LV_RE.test(r.levels)) return null;
  const counts = [0, 0, 0, 0, 0];
  for (let i = 0; i < r.levels.length; i++) counts[r.levels.charCodeAt(i) - 48]++;
  return { day: r.day, v: 1, order: r.order, n: r.levels.length, levels: r.levels, counts, createdAt: nn(r.createdAt), updatedAt: nn(r.updatedAt) };
}
export function sanitizeOrder(hash, ids) {
  if (typeof hash !== 'string' || !HASH_RE.test(hash) || !Array.isArray(ids) || ids.length > MAX_SENSES) return null;
  if (!ids.every(x => typeof x === 'string' && x.length > 0 && x.length < 64)) return null;
  if (Number(hash.split('-')[1]) !== ids.length) return null;
  return ids.slice();
}

/* ------------------------------ IndexedDB ------------------------------ */
function req2p(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function txDone(t) { return new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted')); }); }
async function idbLoad() {
  const d = db();
  if (!d) return null;
  const t = d.transaction('meta', 'readonly');
  const ms = t.objectStore('meta');
  const keys = await req2p(ms.getAllKeys());
  const out = { days: [], orders: [], migration: null };
  for (const k of (keys || [])) {
    if (typeof k !== 'string') continue;
    if (k.startsWith(DAY_PREFIX) || k.startsWith(ORDER_PREFIX) || k === META_MIGRATION) {
      const r = await req2p(ms.get(k));
      if (!r) continue;
      if (k.startsWith(DAY_PREFIX)) out.days.push(r.value);
      else if (k.startsWith(ORDER_PREFIX)) out.orders.push([k.slice(ORDER_PREFIX.length), r.value && r.value.ids]);
      else out.migration = r.value;
    }
  }
  return out;
}
function lsLoad() {
  const o = lsGet(LS_ANALYTICS, null);
  if (!o || typeof o !== 'object' || o.v !== ANALYTICS_DATA_VERSION) return { days: [], orders: [] };
  return { days: Array.isArray(o.days) ? o.days : [], orders: o.orders && typeof o.orders === 'object' ? Object.entries(o.orders) : [] };
}
let lsTimer = null;
function scheduleLS() { clearTimeout(lsTimer); lsTimer = setTimeout(writeLS, 300); }
export function writeLS() {
  clearTimeout(lsTimer); lsTimer = null;
  if (!getStatus().ls) return false;
  if (!days.size) { try { localStorage.removeItem(LS_ANALYTICS); } catch (e) { /* noop */ } return true; }
  const only = !db();
  const ds = [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, only ? LS_DAYS_ONLY : LS_DAYS_MIRROR);
  const need = new Set(ds.map(x => x.order));
  const os = {};
  need.forEach(h => { if (orders.has(h)) os[h] = orders.get(h); });
  const ok = lsSet(LS_ANALYTICS, { v: ANALYTICS_DATA_VERSION, savedAt: Date.now(), orders: os, days: ds });
  if (!ok && only) notify({ type: 'error', error: 'localStorage 空間不足，每日熟悉度紀錄可能無法完整保存。' });
  return ok;
}

/* 合併：同一天保留較新的快照（只有今天會被更新） */
function absorb(src) {
  (src.orders || []).forEach(([h, ids]) => { const c = sanitizeOrder(h, ids); if (c && !orders.has(h)) orders.set(h, c); });
  (src.days || []).forEach(raw => {
    const r = sanitizeSnap(raw);
    if (!r || !orders.has(r.order)) return;
    const c = days.get(r.day);
    if (!c || r.updatedAt > c.updatedAt) days.set(r.day, r);
  });
}

export async function init() {
  days.clear(); orders.clear();
  let fromIDB = null;
  try { fromIDB = await idbLoad(); } catch (e) { console.error('[analytics] idb load failed', e); }
  const fromLS = lsLoad();
  if (fromIDB) absorb(fromIDB);
  const before = days.size;
  absorb(fromLS);
  migration = fromIDB ? fromIDB.migration : lsGet(LS_PREFIX + 'analytics.migration.v1', null);
  if (fromIDB && days.size > before) { try { await writeAllIDB(); } catch (e) { /* 下次再試 */ } }
  if (!migration || migration.version < MIGRATION_VERSION) await markMigration();
  try {
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = ev => { if (ev.data && ev.data.from !== TAB_ID) reload(ev.data.type || 'external'); };
    }
  } catch (e) { channel = null; }
  ready = true;
  notify({ type: 'ready' });
  return true;
}
async function markMigration() {
  const info = { version: MIGRATION_VERSION, at: Date.now(), note: 'Phase 7 新增學習分析（meta analyticsDay:*、analyticsOrder:*）；既有熟悉度、作答紀錄、排程、測驗紀錄與學習計畫未修改。Phase 7 之前沒有每日熟悉度紀錄。', days: days.size };
  migration = info;
  const d = db();
  if (d) {
    try { const t = d.transaction('meta', 'readwrite'); t.objectStore('meta').put({ key: META_MIGRATION, value: info, updatedAt: info.at }); await txDone(t); } catch (e) { /* noop */ }
  } else lsSet(LS_PREFIX + 'analytics.migration.v1', info);
}
export function getMigration() { return migration ? { ...migration } : null; }
async function reload(reason) {
  days.clear(); orders.clear();
  let fromIDB = null;
  try { fromIDB = await idbLoad(); } catch (e) { fromIDB = null; }
  if (fromIDB) absorb(fromIDB);
  absorb(lsLoad());
  notify({ type: 'reload', reason });
}
async function writeAllIDB() {
  const d = db();
  if (!d) { writeLS(); return; }
  const t = d.transaction('meta', 'readwrite');
  const ms = t.objectStore('meta');
  orders.forEach((ids, h) => ms.put({ key: ORDER_PREFIX + h, value: { hash: h, ids }, updatedAt: Date.now() }));
  days.forEach(r => ms.put({ key: DAY_PREFIX + r.day, value: r, updatedAt: r.updatedAt }));
  await txDone(t);
  writeLS();
}

/* ------------------------------ 讀取 ------------------------------ */
export function allDays() { return [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1)); }
export function getDay(day) { return days.get(day) || null; }
export function getOrder(h) { return orders.get(h) || null; }
export function counts() { return { days: days.size, orders: orders.size, first: days.size ? allDays()[0].day : null }; }

/*
  寫入今天的快照。order：{ hash, ids }；levels：依 ids 排列的熟悉度字串。
  過去的日子（dayKey < todayKey）一律不改寫；同一天內容相同時不重複寫入。
*/
export async function putToday(todayKey, order, levels, now = Date.now()) {
  if (!DAY_RE.test(todayKey) || !LV_RE.test(levels)) return false;
  const latest = allDays().filter(x => x.day > todayKey);
  if (latest.length) return false;   // 裝置時間被調回過去：不覆寫比今天更晚的快照
  const cur = days.get(todayKey);
  if (cur && cur.order === order.hash && cur.levels === levels) return false;
  const snap = sanitizeSnap({ day: todayKey, order: order.hash, levels, createdAt: cur ? cur.createdAt : now, updatedAt: now });
  if (!snap) return false;
  const newOrder = !orders.has(order.hash);
  if (newOrder) orders.set(order.hash, order.ids.slice());
  days.set(todayKey, snap);
  const d = db();
  if (d) {
    try {
      const t = d.transaction('meta', 'readwrite');
      const ms = t.objectStore('meta');
      if (newOrder) ms.put({ key: ORDER_PREFIX + order.hash, value: { hash: order.hash, ids: order.ids.slice() }, updatedAt: now });
      ms.put({ key: DAY_PREFIX + todayKey, value: snap, updatedAt: now });
      await txDone(t);
    } catch (e) { console.error('[analytics] snapshot write failed', e); }
  }
  scheduleLS();
  notify({ type: 'days' });
  return true;
}

/* ------------------------------ 備份 ------------------------------ */
export function exportAnalytics() {
  const ds = allDays();
  const os = {};
  new Set(ds.map(x => x.order)).forEach(h => { if (orders.has(h)) os[h] = orders.get(h); });
  return { version: ANALYTICS_DATA_VERSION, orders: os, days: ds.map(x => ({ ...x })), migration: getMigration() };
}
export function parseAnalytics(obj) {
  if (obj === undefined || obj === null) return { present: false, days: [], orders: [], invalid: 0 };
  if (typeof obj !== 'object' || Array.isArray(obj)) return { present: true, days: [], orders: [], invalid: 1 };
  let invalid = 0;
  const os = [];
  Object.entries(obj.orders && typeof obj.orders === 'object' ? obj.orders : {}).forEach(([h, ids]) => { const c = sanitizeOrder(h, ids); if (c) os.push([h, c]); else invalid++; });
  const okOrder = new Set(os.map(x => x[0]));
  const ds = [];
  (Array.isArray(obj.days) ? obj.days : []).forEach(r => { const c = sanitizeSnap(r); if (c && okOrder.has(c.order)) ds.push(c); else invalid++; });
  return { present: true, days: ds, orders: os, invalid };
}
/*
  mode：merge（只補上目前沒有的日子；已有的日子保留本機紀錄）
        replace（清除目前所有每日熟悉度紀錄，再匯入檔案內容；檔案沒有分析資料時保留目前紀錄）
  今天的快照之後會依匯入後的熟悉度重新記錄。
*/
export async function applyAnalyticsImport(p, mode) {
  if (!p || !p.present) return { days: 0 };
  if (mode === 'replace') await removeAll();
  p.orders.forEach(([h, ids]) => { if (!orders.has(h)) orders.set(h, ids); });
  let n = 0;
  p.days.forEach(r => { if (!days.has(r.day)) { days.set(r.day, r); n++; } });
  await writeAllIDB();
  notify({ type: 'import' });
  broadcast('import');
  return { days: n };
}
async function removeAll() {
  const d = db();
  if (d) {
    try {
      const t = d.transaction('meta', 'readwrite');
      const ms = t.objectStore('meta');
      const keys = await req2p(ms.getAllKeys());
      (keys || []).forEach(k => { if (typeof k === 'string' && (k.startsWith(DAY_PREFIX) || k.startsWith(ORDER_PREFIX))) ms.delete(k); });
      await txDone(t);
    } catch (e) { console.error(e); }
  }
  days.clear(); orders.clear();
  try { localStorage.removeItem(LS_ANALYTICS); } catch (e) { /* noop */ }
}
/* 清除所有學習紀錄時一併清除每日熟悉度紀錄（介面偏好設定保留） */
export async function clearAll() {
  await removeAll();
  notify({ type: 'clear' });
  broadcast('clear');
}
