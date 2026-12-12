/* ==========================================================================
   作答紀錄(Phase 3 起)：每一次「正式評價」一筆，供 Phase 4 智慧間隔複習使用。
   - Phase 4：同一個資料表也存智慧複習的評價(source:'srs'，Again／Hard／Good／Easy)，
     每筆都有穩定的 logId，匯入合併時以 logId 去除重複；排程狀態由這些事件重建(見 js/srs/model.js)。
   - 主要儲存：IndexedDB `vocab6000-lab` 的 `reviewLogs`(Phase 2 預留的資料表，不需升級資料庫版本)。
   - 瀏覽器無法使用 IndexedDB 時，改存 localStorage `vocab6000Lab.reviewLogs.v1`(保留最近 3,000 筆)。
   - 只記錄正式評價(不會／不確定／會／手動標記已熟練)；翻卡、跳過、上一張、單純瀏覽都不寫入這裡。
   - 主觀熟悉度(senseStates.level)、正式作答表現(本檔)與未來的複習排程(reviewStates)三者分開管理。
   - 單字卡的「復原」會刪除對應的紀錄，確保作答紀錄與熟悉度一致。
   ========================================================================== */
import { ENTRY_RE, SENSE_RE, TARGET_RE, isEntryId, isSenseId } from './ids.js';
import { getDB, getStatus, lsGet, lsSet, LS_PREFIX } from './store.js';

export const LOG_STORE = 'reviewLogs';
export const LS_LOGS = LS_PREFIX + 'reviewLogs.v1';
export const LOG_VERSION = 1;        // 單字卡紀錄(source:'flashcards')
export const SRS_LOG_VERSION = 2;    // 智慧複習紀錄(source:'srs'，Phase 4)
const LS_MAX = 3000;
export const RATINGS = ['again', 'hard', 'good', 'mastered'];
export const SRS_RATINGS = ['again', 'hard', 'good', 'easy'];
export const RATING_LABELS = { again: '不會', hard: '不確定', good: '會', mastered: '已熟練', skip: '跳過' };
export const SOURCES = ['flashcards', 'srs'];
const SRS_QUEUES = ['new', 'learning', 'review', 'relearning'];
const SENSE_ID_RE = SENSE_RE;
const LOG_ID_RE = /^[A-Za-z0-9._:-]{3,80}$/;

const listeners = new Set();
export function onLogs(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify(type) { listeners.forEach(fn => { try { fn(type); } catch (e) { console.error(e); } }); }

function idb() { return getDB(); }
function useLS() { return !idb() && getStatus().ls; }

function tx(mode, fn) {
  return new Promise((resolve, reject) => {
    const db = idb();
    if (!db) { reject(new Error('no-idb')); return; }
    let t;
    try { t = db.transaction(LOG_STORE, mode); } catch (e) { reject(e); return; }
    const st = t.objectStore(LOG_STORE);
    let out;
    try { out = fn(st); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(out && 'result' in out ? out.result : out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}

/* 正規化一筆紀錄(匯入時也會使用)；不合格回傳 null */
export function cleanLog(r) {
  if (!r || typeof r !== 'object') return null;
  if (typeof r.logId !== 'string' || !LOG_ID_RE.test(r.logId)) return null;
  if (typeof r.senseId !== 'string' || !SENSE_ID_RE.test(r.senseId)) return null;
  const srs = r.source === 'srs';
  if (!(srs ? SRS_RATINGS : RATINGS).includes(r.rating)) return null;
  const at = Number(r.at);
  if (!Number.isFinite(at) || at <= 0) return null;
  const lv = v => (Number.isInteger(v) && v >= 0 && v <= 4 ? v : null);
  const str = (v, max = 40) => (typeof v === 'string' ? v.slice(0, max) : null);
  const n = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const out = {
    logId: r.logId,
    v: srs ? SRS_LOG_VERSION : LOG_VERSION,
    at,
    source: srs ? 'srs' : 'flashcards',
    senseId: r.senseId,
    entryId: typeof r.entryId === 'string' && isEntryId(r.entryId) ? r.entryId : '',
    rating: r.rating,
    grade: { again: 1, hard: 2, good: 3, mastered: 4, easy: 4 }[r.rating],
    levelBefore: lv(r.levelBefore),
    levelAfter: lv(r.levelAfter),
    mode: str(r.mode, 24),
    cardUnit: r.cardUnit === 'entry' ? 'entry' : 'sense',
    cardKey: str(r.cardKey, 24),
    sessionId: str(r.sessionId, 40),
    flipped: !!r.flipped,
    revisit: !!r.revisit,
    elapsedMs: Number.isFinite(Number(r.elapsedMs)) && Number(r.elapsedMs) >= 0 ? Math.min(Math.round(Number(r.elapsedMs)), 600000) : null,
  };
  if (r.typed !== undefined && r.typed !== null) out.typed = String(r.typed).slice(0, 120);
  if (typeof r.correct === 'boolean') out.correct = r.correct;
  if (srs) {
    // Phase 4 智慧複習：評價前的佇列、是否為衝刺加練、排程前後(供稽核；排程本身由事件重播得到)
    out.queue = SRS_QUEUES.includes(r.queue) ? r.queue : 'new';
    out.practice = !!r.practice;
    out.sprint = !!r.sprint;
    out.scope = str(r.scope, 40);
    out.dueBefore = n(r.dueBefore);
    out.dueAfter = n(r.dueAfter);
    out.ivl = n(r.ivl);
    out.s = n(r.s);
    out.d = n(r.d);
    out.skew = !!r.skew;
    out.deviceAt = n(r.deviceAt);
    out.algo = str(r.algo, 60);
  }
  return out;
}

export async function add(records) {
  const list = (records || []).map(cleanLog).filter(Boolean);
  if (!list.length) return 0;
  if (idb()) {
    try { await tx('readwrite', st => { list.forEach(r => st.put(r)); }); notify('add'); return list.length; }
    catch (e) { /* 改用 localStorage 備援 */ }
  }
  if (getStatus().ls) {
    const arr = lsGet(LS_LOGS, []);
    const all = (Array.isArray(arr) ? arr : []).concat(list);
    lsSet(LS_LOGS, all.slice(-LS_MAX));
    notify('add');
    return list.length;
  }
  return 0;
}

export async function remove(ids) {
  const set = new Set((ids || []).filter(x => typeof x === 'string'));
  if (!set.size) return 0;
  if (idb()) {
    try { await tx('readwrite', st => { set.forEach(id => st.delete(id)); }); }
    catch (e) { /* noop */ }
  }
  if (getStatus().ls) {
    const arr = lsGet(LS_LOGS, null);
    if (Array.isArray(arr) && arr.some(r => r && set.has(r.logId))) lsSet(LS_LOGS, arr.filter(r => !(r && set.has(r.logId))));
  }
  notify('remove');
  return set.size;
}

function lsLogs() {
  const arr = lsGet(LS_LOGS, []);
  return (Array.isArray(arr) ? arr : []).map(cleanLog).filter(Boolean);
}

export async function all() {
  let out = [];
  if (idb()) {
    try { out = await tx('readonly', st => st.getAll()); }
    catch (e) { out = []; }
  }
  // 以 IndexedDB 為主；若曾在無法使用 IndexedDB 時存到 localStorage，一併納入(以 logId 去重)
  const seen = new Set(out.map(r => r.logId));
  lsLogs().forEach(r => { if (!seen.has(r.logId)) out.push(r); });
  return out.map(cleanLog).filter(Boolean).sort((a, b) => a.at - b.at);
}

export async function count() {
  let n = 0;
  if (idb()) {
    try { n = await tx('readonly', st => st.count()); } catch (e) { n = 0; }
  }
  if (useLS() || !idb()) n += lsLogs().length;
  return n;
}

export async function clearAll() {
  if (idb()) { try { await tx('readwrite', st => { st.clear(); }); } catch (e) { /* noop */ } }
  try { localStorage.removeItem(LS_LOGS); } catch (e) { /* noop */ }
  notify('clear');
}

/* 匯入檔中的 reviewLogs(選用欄位)；回傳 { logs, invalid } */
export function parseLogs(arr) {
  if (arr === undefined || arr === null) return { logs: [], invalid: 0, present: false };
  if (!Array.isArray(arr)) return { logs: [], invalid: 1, present: true };
  let invalid = 0;
  const logs = [];
  arr.forEach(r => { const c = cleanLog(r); if (c) logs.push(c); else invalid++; });
  return { logs, invalid, present: true };
}

/* mode：merge(同一個 logId 已存在則略過)或 replace(先清除) */
export async function importLogs(logs, mode) {
  if (mode === 'replace') await clearAll();
  if (!logs || !logs.length) return 0;
  let fresh = logs;
  if (mode !== 'replace') {
    const have = new Set((await all()).map(r => r.logId));
    fresh = logs.filter(r => !have.has(r.logId));
  }
  if (!fresh.length) return 0;
  // 分批寫入，避免單一交易過大
  let n = 0;
  for (let i = 0; i < fresh.length; i += 500) n += await add(fresh.slice(i, i + 500));
  return n;
}
