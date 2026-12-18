/* ==========================================================================
   學習紀錄儲存層
   - 主要儲存：IndexedDB(資料庫 vocab6000-lab)
   - 備援儲存：localStorage(vocab6000Lab.progressBackup.v1，精簡快照)
   - 兩邊皆以 updatedAt(毫秒)判斷新舊；啟動時自動對齊，任一邊遺失都可從另一邊還原。
   - 熟悉度與收藏以「字義」為單位記錄；詞條另有自己的收藏狀態。詞條熟悉度一律由字義計算(見 progress.js)。
   - 單純瀏覽不會寫入任何熟悉度；只有學生主動標記才會改變紀錄。
   - 所有名稱皆加上本專案前綴，避免與同網域其他網站衝突。
   ========================================================================== */
import { ENTRY_RE, SENSE_RE, TARGET_RE, isEntryId, isSenseId } from './ids.js';
import { NS, OTHER_SITE } from './namespace.js';
import { isValidLevel } from './levels.js';

export const DB_NAME = NS.db;
export const DB_VERSION = 1;
export const STORE_ENTRY = 'entryStates';
export const STORE_SENSE = 'senseStates';
/* 預留給後續階段(Phase 2 只建立、不寫入)：間隔複習、單字卡／複習紀錄、測驗、學習計畫、自訂單字本 */
export const RESERVED_STORES = [
  { name: 'reviewStates', options: { keyPath: 'senseId' }, indexes: [['due', 'due']] },
  { name: 'reviewLogs', options: { keyPath: 'logId', autoIncrement: true }, indexes: [['senseId', 'senseId'], ['at', 'at']] },
  { name: 'quizResults', options: { keyPath: 'resultId', autoIncrement: true }, indexes: [['at', 'at']] },
  { name: 'studyPlans', options: { keyPath: 'id' }, indexes: [] },
  { name: 'wordLists', options: { keyPath: 'id' }, indexes: [] },
  { name: 'meta', options: { keyPath: 'key' }, indexes: [] },
];
export const LS_PREFIX = NS.lsPrefix;
export const LS_BACKUP = LS_PREFIX + 'progressBackup.v1';
export const LS_SETTINGS = LS_PREFIX + 'settings.v1';
export const LS_UI = LS_PREFIX + 'ui.v1';
export const LS_LASTVIEW = LS_PREFIX + 'lastView.v1';
export const EXPORT_FORMAT = NS.backupFormat;
export const EXPORT_FORMAT_VERSION = 6; // Phase 8：新增 mine(自訂單字本、筆記、標籤)、prefs(語音偏好)、integrity(SHA-256 檢查碼)；Phase 4：新增 srs(智慧複習排程)欄位；Phase 5：新增 quiz(自我測驗、錯題本)欄位；Phase 6：新增 planner(學習計畫)欄位；Phase 7：新增 analytics(每日熟悉度紀錄)欄位；可匯入 1～6 版
const SENSE_ID_RE = SENSE_RE; // 共用 ID 規則 (js/ids.js)
const SNAPSHOT_VERSION = 2;
const CHANNEL = NS.channelPrefix;

const entries = new Map(); // entryId -> { id, fav, favAt, updatedAt }
const senses = new Map();  // senseId -> { id, entryId, level, fav, favAt, firstStudiedAt, lastStudiedAt, updatedAt }
const listeners = new Set();
const undoStack = [];
const UNDO_MAX = 50;

let db = null;
let channel = null;
const status = {
  idb: false, ls: false, saving: false, error: null, lastSavedAt: null, restoredFromBackup: 0,
};

/* ---------------------------- localStorage 工具 ---------------------------- */
function lsAvailable() {
  try { const k = LS_PREFIX + '__test'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return true; }
  catch (e) { return false; }
}
export function lsGet(key, fallback) {
  try { const raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); }
  catch (e) { return fallback; }
}
export function lsSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch (e) { return false; }
}

/* ------------------------------ IndexedDB 工具 ----------------------------- */
function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('indexedDB not supported')); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      // 只新增、不刪除：日後版本升級也必須保留既有 store 與學生紀錄
      const d = req.result;
      if (!d.objectStoreNames.contains(STORE_ENTRY)) d.createObjectStore(STORE_ENTRY, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(STORE_SENSE)) {
        const s = d.createObjectStore(STORE_SENSE, { keyPath: 'id' });
        s.createIndex('entryId', 'entryId', { unique: false });
      }
      RESERVED_STORES.forEach(def => {
        if (d.objectStoreNames.contains(def.name)) return;
        const st = d.createObjectStore(def.name, def.options);
        def.indexes.forEach(([n, k]) => st.createIndex(n, k, { unique: false }));
      });
    };
    req.onsuccess = () => {
      const d = req.result;
      d.onversionchange = () => { d.close(); db = null; status.idb = false; };
      resolve(d);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('indexedDB blocked'));
  });
}
function idbGetAll(storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
function idbWrite(entryRecs, senseRecs, clearFirst) {
  return new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction([STORE_ENTRY, STORE_SENSE], 'readwrite'); } catch (e) { reject(e); return; }
    try {
      const es = tx.objectStore(STORE_ENTRY);
      const ss = tx.objectStore(STORE_SENSE);
      if (clearFirst) { es.clear(); ss.clear(); }
      entryRecs.forEach(r => es.put(r));
      senseRecs.forEach(r => ss.put(r));
    } catch (e) {
      /* Phase 8.1：同步錯誤(例如資料無法複製)時中止整筆交易，避免「已清除、未寫入」只完成一半 */
      try { tx.abort(); } catch (e2) { /* noop */ }
      reject(e);
      return;
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
  });
}

/* --------------------------------- 正規化 --------------------------------- */
const num = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
function cleanEntry(r) {
  if (!r || typeof r.id !== 'string' || !r.id) return null;
  return { id: r.id, fav: !!r.fav, favAt: num(r.favAt), updatedAt: num(r.updatedAt) || 0 };
}
function cleanSense(r) {
  if (!r || typeof r.id !== 'string' || !r.id) return null;
  const level = isValidLevel(r.level) ? r.level : 0;
  return {
    id: r.id,
    entryId: typeof r.entryId === 'string' ? r.entryId : '',
    level,
    fav: !!r.fav,
    favAt: num(r.favAt),
    firstStudiedAt: level > 0 ? num(r.firstStudiedAt) : null,
    lastStudiedAt: level > 0 ? num(r.lastStudiedAt) : null,
    updatedAt: num(r.updatedAt) || 0,
  };
}
const defaultEntry = id => ({ id, fav: false, favAt: null, updatedAt: 0 });
const defaultSense = (id, entryId) => ({ id, entryId: entryId || '', level: 0, fav: false, favAt: null, firstStudiedAt: null, lastStudiedAt: null, updatedAt: 0 });

/* ------------------------------ localStorage 快照 -------------------------- */
function snapshot() {
  const e = {}, s = {};
  entries.forEach(r => { e[r.id] = [r.fav ? 1 : 0, r.favAt, r.updatedAt]; });
  senses.forEach(r => { s[r.id] = [r.level, r.fav ? 1 : 0, r.firstStudiedAt, r.lastStudiedAt, r.updatedAt, r.entryId, r.favAt]; });
  return { v: SNAPSHOT_VERSION, savedAt: Date.now(), e, s };
}
function readSnapshot() {
  const snap = lsGet(LS_BACKUP, null);
  const out = { entries: [], senses: [] };
  if (!snap || typeof snap !== 'object') return out;
  if (snap.v === SNAPSHOT_VERSION) {
    Object.keys(snap.e || {}).forEach(id => {
      const a = snap.e[id];
      const r = cleanEntry({ id, fav: a[0] === 1, favAt: a[1], updatedAt: a[2] });
      if (r) out.entries.push(r);
    });
    Object.keys(snap.s || {}).forEach(id => {
      const a = snap.s[id];
      const r = cleanSense({ id, level: a[0], fav: a[1] === 1, firstStudiedAt: a[2], lastStudiedAt: a[3], updatedAt: a[4], entryId: a[5], favAt: a[6] });
      if (r) out.senses.push(r);
    });
  } else if (snap.v === 1) {
    // 相容早期開發版快照：e = [level, fav, updatedAt]、s = [level, updatedAt, entryId]
    Object.keys(snap.e || {}).forEach(id => {
      const a = snap.e[id];
      const r = cleanEntry({ id, fav: a[1] === 1, updatedAt: a[2] });
      if (r) out.entries.push(r);
    });
    Object.keys(snap.s || {}).forEach(id => {
      const a = snap.s[id];
      const r = cleanSense({ id, level: a[0], updatedAt: a[1], entryId: a[2], firstStudiedAt: a[1], lastStudiedAt: a[1] });
      if (r) out.senses.push(r);
    });
  }
  return out;
}
let lsTimer = null;
function scheduleSnapshot() {
  if (!status.ls) return;
  clearTimeout(lsTimer);
  lsTimer = setTimeout(writeSnapshotNow, 250);
}
function writeSnapshotNow() {
  clearTimeout(lsTimer);
  lsTimer = null;
  if (!status.ls) return true;
  const ok = lsSet(LS_BACKUP, snapshot());
  if (!ok) status.error = 'localStorage 空間不足，備援快照未更新。';
  else if (!status.idb) { status.lastSavedAt = Date.now(); notify({ type: 'saved' }); broadcast(); }
  return ok;
}

/* --------------------------------- 寫入佇列 -------------------------------- */
const pendingE = new Map();
const pendingS = new Map();
let flushScheduled = false;
let saveWaiters = []; // 測驗星星收藏：whenSaved() 的等待者，由下一次 flushIDB() 完成時通知
function queue(eRecs, sRecs) {
  eRecs.forEach(r => pendingE.set(r.id, r));
  sRecs.forEach(r => pendingS.set(r.id, r));
  scheduleSnapshot();
  if (!status.idb || flushScheduled) return;
  flushScheduled = true;
  status.saving = true;
  setTimeout(flushIDB, 0);
}
async function flushIDB() {
  flushScheduled = false;
  /* 測驗星星收藏：這一批寫入完成 (或失敗) 時通知 whenSaved() 的等待者 */
  const waiters = saveWaiters;
  saveWaiters = [];
  const done = ok => waiters.forEach(fn => { try { fn(ok); } catch (e) { /* noop */ } });
  if (!db) { status.saving = false; done(writeSnapshotNow()); return; }
  const es = [...pendingE.values()];
  const ss = [...pendingS.values()];
  pendingE.clear(); pendingS.clear();
  if (!es.length && !ss.length) { status.saving = false; done(true); return; }
  try {
    await idbWrite(es, ss, false);
    status.saving = false;
    status.error = null;
    status.lastSavedAt = Date.now();
    notify({ type: 'saved' });
    broadcast();
    done(true);
  } catch (err) {
    status.saving = false;
    status.error = 'IndexedDB 寫入失敗，已改由 localStorage 備援保存。';
    const lsOk = writeSnapshotNow();
    notify({ type: 'error', error: err });
    done(!!(lsOk && status.ls));
  }
}

/*
  測驗星星收藏 (favstar.js)：等待目前已排入佇列的修改寫入完成。
  回傳 Promise<boolean>：true＝已寫入 IndexedDB (或 IndexedDB 失敗但 localStorage 備援快照成功)；false＝兩邊都沒有寫入。
  只等待呼叫之前已排入的修改；不會改變寫入流程本身。
*/
export function whenSaved() {
  return new Promise(resolve => {
    if (!status.idb) { resolve(status.ls ? writeSnapshotNow() : false); return; }
    if (!flushScheduled && !pendingE.size && !pendingS.size) { resolve(true); return; }
    saveWaiters.push(resolve);
    if (!flushScheduled) { flushScheduled = true; status.saving = true; setTimeout(flushIDB, 0); }
  });
}

/* ------------------------------ 跨分頁同步 ------------------------------ */
const tabId = Math.random().toString(36).slice(2);
function broadcast() {
  try { if (channel) channel.postMessage({ type: 'changed', from: tabId }); } catch (e) { /* noop */ }
}
async function reloadAll() {
  const fresh = await loadSources();
  entries.clear(); senses.clear();
  mergeInto(fresh.idb, fresh.ls);
  notify({ type: 'external' });
}

/* ---------------------------------- 初始化 --------------------------------- */
async function loadSources() {
  const ls = status.ls ? readSnapshot() : { entries: [], senses: [] };
  const idb = { entries: [], senses: [] };
  if (db) {
    try {
      idb.entries = (await idbGetAll(STORE_ENTRY)).map(cleanEntry).filter(Boolean);
      idb.senses = (await idbGetAll(STORE_SENSE)).map(cleanSense).filter(Boolean);
    } catch (e) { /* 讀取失敗時僅用快照 */ }
  }
  return { idb, ls };
}
function mergeInto(fromIDB, fromLS) {
  fromIDB.entries.forEach(r => entries.set(r.id, r));
  fromIDB.senses.forEach(r => senses.set(r.id, r));
  const toE = [], toS = [];
  fromLS.entries.forEach(r => { const c = entries.get(r.id); if (!c || r.updatedAt > c.updatedAt) { entries.set(r.id, r); toE.push(r); } });
  fromLS.senses.forEach(r => { const c = senses.get(r.id); if (!c || r.updatedAt > c.updatedAt) { senses.set(r.id, r); toS.push(r); } });
  return { toE, toS, lsStale: fromIDB.entries.length + fromIDB.senses.length !== fromLS.entries.length + fromLS.senses.length };
}

export async function init() {
  status.ls = lsAvailable();
  try { db = await openDB(); status.idb = true; } catch (err) { db = null; status.idb = false; }
  const src = await loadSources();
  const { toE, toS, lsStale } = mergeInto(src.idb, src.ls);
  if (status.idb && (toE.length || toS.length)) {
    status.restoredFromBackup = toE.length + toS.length;
    try { await idbWrite(toE, toS, false); } catch (e) { /* 仍保留在記憶體與 localStorage */ }
  }
  if (lsStale || toE.length || toS.length) writeSnapshotNow();

  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* noop */ }
  const flushNow = () => { if (lsTimer) writeSnapshotNow(); };
  window.addEventListener('pagehide', flushNow);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushNow(); });
  try {
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = ev => { if (ev.data && ev.data.from !== tabId) reloadAll(); };
    }
  } catch (e) { channel = null; }
  window.addEventListener('storage', ev => { if (ev.key === LS_BACKUP && !channel) reloadAll(); });

  if (entries.size || senses.size) status.lastSavedAt = status.lastSavedAt || Date.now();
  return getStatus();
}

export function getStatus() { return { ...status }; }
/* Phase 3：供作答紀錄(reviewLogs)與單字卡進度(meta)共用同一個 IndexedDB 連線；無法使用時回傳 null */
export function getDB() { return db; }
export async function listStores() {
  return db ? [...db.objectStoreNames] : [];
}

/* ---------------------------------- 讀取 ---------------------------------- */
export function getEntryRec(id) { return entries.get(id) || defaultEntry(id); }
export function isEntryFav(id) { const r = entries.get(id); return r ? r.fav : false; }
export function getSenseRec(id) { return senses.get(id) || defaultSense(id); }
export function getSenseLevel(id) { const r = senses.get(id); return r ? r.level : 0; }
export function isSenseFav(id) { const r = senses.get(id); return r ? r.fav : false; }
export function allEntryRecs() { return [...entries.values()]; }
export function allSenseRecs() { return [...senses.values()]; }

/* ---------------------------------- 寫入 ---------------------------------- */
function stamp() {
  const now = Date.now();
  stamp.last = now > (stamp.last || 0) ? now : stamp.last + 1;
  return stamp.last;
}

/*
  所有修改都經過 change()：
  ops = [{ kind:'sense', id, entryId, level?, fav? }, { kind:'entry', id, fav? }]
  會記錄修改前狀態供「復原」，並自動寫入 IndexedDB 與 localStorage。
*/
function applyOps(ops) {
  const t = stamp();
  const before = [];
  const eOut = [], sOut = [];
  const touchedEntries = new Set();
  ops.forEach(op => {
    if (op.kind === 'entry') {
      const cur = entries.get(op.id);
      const base = cur || defaultEntry(op.id);
      if (op.fav === undefined || base.fav === !!op.fav) return;
      before.push({ kind: 'entry', rec: { ...base } });
      const rec = { ...base, fav: !!op.fav, favAt: op.fav ? t : null, updatedAt: t };
      entries.set(op.id, rec); eOut.push(rec); touchedEntries.add(op.id);
    } else {
      const cur = senses.get(op.id);
      const base = cur || defaultSense(op.id, op.entryId);
      const rec = { ...base, entryId: op.entryId || base.entryId };
      let changed = false;
      if (op.level !== undefined && isValidLevel(op.level) && op.level !== base.level) {
        rec.level = op.level;
        if (op.level > 0) { rec.firstStudiedAt = base.firstStudiedAt || t; rec.lastStudiedAt = t; }
        else { rec.firstStudiedAt = null; rec.lastStudiedAt = null; } // 取消標記＝回到尚未學習
        changed = true;
      }
      if (op.fav !== undefined && !!op.fav !== base.fav) { rec.fav = !!op.fav; rec.favAt = op.fav ? t : null; changed = true; }
      if (!changed) return;
      before.push({ kind: 'sense', rec: { ...base, entryId: rec.entryId } });
      rec.updatedAt = t;
      senses.set(op.id, rec); sOut.push(rec); touchedEntries.add(rec.entryId);
    }
  });
  return { t, before, eOut, sOut, touchedEntries };
}

export function change(ops, label, opts = {}) {
  const { t, before, eOut, sOut, touchedEntries } = applyOps(ops);
  if (!eOut.length && !sOut.length) return 0;
  queue(eOut, sOut);
  if (!opts.noUndo && label) {
    undoStack.push({ label, before, at: t });
    if (undoStack.length > UNDO_MAX) undoStack.shift();
  }
  notify({ type: 'change', entryIds: [...touchedEntries], label });
  return eOut.length + sOut.length;
}

/*
  Phase 3：單字卡專用的修改入口。與 change() 相同地寫入紀錄並通知各頁面，
  但不放進全站復原堆疊，而是把「修改前狀態」交給呼叫端(單字卡自己的復原紀錄，會一併復原作答紀錄與進度)。
  回傳 { count, before, entryIds }；before 可原封不動交給 restore() 還原。
  測驗星星收藏 (favstar.js) 也使用這個入口 (source 'fav-star')，寫入失敗時以 restore() 還原；預設 source 仍為 'flashcards'。
*/
export function applyChange(ops, label, source = 'flashcards') {
  const { before, eOut, sOut, touchedEntries } = applyOps(ops);
  if (!eOut.length && !sOut.length) return { count: 0, before: [], entryIds: [] };
  queue(eOut, sOut);
  notify({ type: 'change', entryIds: [...touchedEntries], label, source });
  return { count: eOut.length + sOut.length, before, entryIds: [...touchedEntries] };
}

/* 將 applyChange() 回傳的修改前狀態寫回(以新的時間戳寫入，確保合併匯入時以復原後為準) */
export function restore(before, label, source = 'flashcards') {
  if (!Array.isArray(before) || !before.length) return 0;
  const t = stamp();
  const eOut = [], sOut = [];
  const touched = new Set();
  before.forEach(b => {
    const rec = { ...b.rec, updatedAt: t };
    if (b.kind === 'entry') { entries.set(rec.id, rec); eOut.push(rec); touched.add(rec.id); }
    else { senses.set(rec.id, rec); sOut.push(rec); touched.add(rec.entryId); }
  });
  queue(eOut, sOut);
  notify({ type: 'change', entryIds: [...touched], label: label || '復原', undo: true, source });
  return eOut.length + sOut.length;
}

export function canUndo() { return undoStack.length > 0; }
export function undoLabel() { return undoStack.length ? undoStack[undoStack.length - 1].label : ''; }
export function undo() {
  const u = undoStack.pop();
  if (!u) return null;
  const t = stamp();
  const eOut = [], sOut = [];
  const touched = new Set();
  u.before.forEach(b => {
    const rec = { ...b.rec, updatedAt: t }; // 以新時間戳寫回，確保合併匯入時以「復原後」為準
    if (b.kind === 'entry') { entries.set(rec.id, rec); eOut.push(rec); touched.add(rec.id); }
    else { senses.set(rec.id, rec); sOut.push(rec); touched.add(rec.entryId); }
  });
  queue(eOut, sOut);
  notify({ type: 'change', entryIds: [...touched], label: '復原', undo: true });
  return u.label;
}

/* ---------------------------------- 訂閱 ---------------------------------- */
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify(evt) { listeners.forEach(fn => { try { fn(evt); } catch (e) { console.error(e); } }); }

/* -------------------------------- 匯出／匯入 ------------------------------- */
export function exportData(datasetInfo, settings) {
  return {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    app: { name: 'Vocabulary 6000 Lab', site: NS.site },
    exportedAt: new Date().toISOString(),
    dataset: datasetInfo || null,
    idScheme: { scheme: 'ceec108-v1', entry: 'entryId (例：CEEC108-L1-0002)', sense: 'senseId (例：CEEC108-L1-0002-S001)' },
    counts: { entries: entries.size, senses: senses.size },
    entries: [...entries.values()].map(r => ({ id: r.id, fav: r.fav, favAt: r.favAt, updatedAt: r.updatedAt })),
    senses: [...senses.values()].map(r => ({
      id: r.id, entryId: r.entryId, level: r.level, fav: r.fav, favAt: r.favAt,
      firstStudiedAt: r.firstStudiedAt, lastStudiedAt: r.lastStudiedAt, updatedAt: r.updatedAt,
    })),
    settings: settings || null,
  };
}

/* 驗證匯入檔；回傳 { ok, error?, entries, senses, settings, info, invalid } */
export function parseImport(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: '檔案內容不是有效的 JSON 物件。' };
  if (obj.format === OTHER_SITE.backupFormat) return { ok: false, otherSite: true, error: `這是 ${OTHER_SITE.name} (學測英文字彙學習平台) 的備份檔，兩個網站的學習紀錄互相獨立、不能混用。請到原網站匯入這個檔案。` };
  if (obj.format !== EXPORT_FORMAT) return { ok: false, error: '這不是 Vocabulary 6000 Lab 匯出的學習紀錄檔 (format 欄位不符)。' };
  if (typeof obj.formatVersion !== 'number' || obj.formatVersion < 1) return { ok: false, error: '缺少或無效的 formatVersion 版本資訊。' };
  if (obj.formatVersion > EXPORT_FORMAT_VERSION) return { ok: false, error: '學習紀錄格式版本較新，請先更新網站後再匯入。' };
  if (!Array.isArray(obj.entries) || !Array.isArray(obj.senses)) return { ok: false, error: '檔案缺少 entries 或 senses 欄位。' };
  let invalid = 0;
  const es = [], ss = [];
  obj.entries.forEach(r => {
    if (!r || typeof r.id !== 'string' || !isEntryId(r.id)) { invalid++; return; }
    es.push(cleanEntry(r));
  });
  obj.senses.forEach(r => {
    if (!r || typeof r.id !== 'string' || !SENSE_ID_RE.test(r.id) || (r.level !== undefined && !isValidLevel(r.level))) { invalid++; return; }
    ss.push(cleanSense(r));
  });
  return {
    ok: true, entries: es, senses: ss, invalid,
    settings: obj.settings && typeof obj.settings === 'object' ? obj.settings : null,
    info: { exportedAt: obj.exportedAt || null, dataset: obj.dataset || null, formatVersion: obj.formatVersion },
  };
}

/* mode: 'merge'(依 updatedAt 保留較新者)或 'replace'(先清除再匯入) */
export async function applyImport(parsed, mode) {
  /* Phase 8.1：先算出匯入後的結果並寫入 IndexedDB(單一交易)，成功後才更新記憶體與 localStorage 快照。
     寫入失敗時目前紀錄完全不變，並拋出錯誤讓匯入流程提示學生(舊版會吞掉錯誤、顯示匯入成功，記憶體與資料庫可能不一致)。 */
  const changedE = [], changedS = [];
  const nextE = mode === 'replace' ? new Map() : new Map(entries);
  const nextS = mode === 'replace' ? new Map() : new Map(senses);
  if (mode === 'replace') {
    parsed.entries.forEach(r => { nextE.set(r.id, r); changedE.push(r); });
    parsed.senses.forEach(r => { nextS.set(r.id, r); changedS.push(r); });
  } else {
    parsed.entries.forEach(r => { const c = nextE.get(r.id); if (!c || r.updatedAt > c.updatedAt) { nextE.set(r.id, r); changedE.push(r); } });
    parsed.senses.forEach(r => { const c = nextS.get(r.id); if (!c || r.updatedAt > c.updatedAt) { nextS.set(r.id, r); changedS.push(r); } });
  }
  if (status.idb) {
    try {
      await idbWrite(mode === 'replace' ? [...nextE.values()] : changedE, mode === 'replace' ? [...nextS.values()] : changedS, mode === 'replace');
      status.lastSavedAt = Date.now();
    } catch (e) {
      status.error = 'IndexedDB 寫入失敗(可能是儲存空間不足)，這次匯入的熟悉度與收藏沒有寫入，目前紀錄維持不變。';
      notify({ type: 'error', error: e });
      throw e;
    }
  }
  entries.clear(); senses.clear();
  nextE.forEach((r, k) => entries.set(k, r));
  nextS.forEach((r, k) => senses.set(k, r));
  if (!writeSnapshotNow() && !status.idb) throw new Error('localStorage 寫入失敗');
  undoStack.length = 0;
  notify({ type: 'import' });
  broadcast();
  return { entries: changedE.length, senses: changedS.length };
}

export async function clearAll() {
  entries.clear(); senses.clear();
  pendingE.clear(); pendingS.clear();
  if (status.idb) { try { await idbWrite([], [], true); } catch (e) { status.error = 'IndexedDB 清除失敗。'; } }
  if (status.ls) { try { localStorage.removeItem(LS_BACKUP); localStorage.removeItem(LS_LASTVIEW); } catch (e) { /* noop */ } }
  undoStack.length = 0;
  status.lastSavedAt = Date.now();
  notify({ type: 'clear' });
  broadcast();
}
