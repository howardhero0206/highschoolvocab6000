/* ==========================================================================
   智慧複習引擎(Phase 4)：讀寫排程狀態、正式評價、復原、資料遷移、跨分頁同步、備份
   - 排程狀態存於 IndexedDB `reviewStates`(Phase 2 已預留，keyPath senseId、索引 due；不需升級資料庫版本)，
     另以 localStorage `vocab6000Lab.srs.states.v1` 保存精簡備援。
   - 排程狀態由「排程事件」重播 FSRS 得到(model.js)。IndexedDB 中的作答紀錄是權威來源：
     啟動、匯入、其他分頁更新時都會重新計算，因此不會重複計算、也不會被較舊的狀態覆蓋。
   - 正式評價以單一 IndexedDB 交易同時寫入作答紀錄與排程狀態，並在交易內確認這個字義沒有在其他分頁
     被搶先評價(比較最近一筆智慧複習紀錄)，避免同一事件重複寫入或覆蓋較新的紀錄。
   ========================================================================== */
import { ENTRY_RE, SENSE_RE, TARGET_RE, isEntryId, isSenseId } from '../ids.js';
import * as store from '../store.js';
import * as reviewlog from '../reviewlog.js';
import * as M from './model.js';
import * as F from './fsrs.js';
import { dayIndex } from './time.js';
import { getSrsSettings, exportSrsSettings, importSrsSettings, sanitize as sanitizeSettings, reloadSrsSettings, LS_SRS_SETTINGS } from './settings.js';
import * as SS from './session.js';

export const STATE_STORE = 'reviewStates';
export const LOG_STORE = 'reviewLogs';
export const LS_SRS_BACKUP = store.LS_PREFIX + 'srs.states.v1';
export const LS_MIGRATION = store.LS_PREFIX + 'srs.migration.v1';
export const META_MIGRATION = 'srsMigration';
export const META_MIGRATION_BACKUP = 'srsMigrationBackup';
export const MIGRATION_VERSION = 1;
const CHANNEL = 'vocab6000-lab-srs';
const SENSE_ID_RE = SENSE_RE;

let data = null;
const states = new Map();
let logs = [];
const logsBySense = new Map();
let ready = false;
let initError = null;
let migration = null;
let channel = null;
let selfWrite = 0;
let reloadTimer = null;
const listeners = new Set();

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify(evt) { listeners.forEach(fn => { try { fn(evt); } catch (e) { console.error(e); } }); }
export function isReady() { return ready; }
export function getInitError() { return initError; }
export function getMigration() { return migration ? { ...migration } : null; }

/* ------------------------------ IndexedDB 工具 ------------------------------ */
function db() { return store.getDB(); }
function req2p(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbAllStates() {
  const d = db();
  if (!d) return [];
  try { return await req2p(d.transaction(STATE_STORE, 'readonly').objectStore(STATE_STORE).getAll()) || []; }
  catch (e) { return []; }
}
async function metaGet(key) {
  const d = db();
  if (!d) return null;
  try { const r = await req2p(d.transaction('meta', 'readonly').objectStore('meta').get(key)); return r ? r.value : null; }
  catch (e) { return null; }
}
function txDone(t) {
  return new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted')); });
}
async function writeStates(puts, dels, metaPuts = []) {
  const d = db();
  if (!d) return false;
  const t = d.transaction([STATE_STORE, 'meta'], 'readwrite');
  const st = t.objectStore(STATE_STORE), mt = t.objectStore('meta');
  puts.forEach(s => st.put(s));
  dels.forEach(id => st.delete(id));
  metaPuts.forEach(([key, value]) => mt.put({ key, value, updatedAt: Date.now() }));
  await txDone(t);
  return true;
}

/* ------------------------------ 狀態驗證與精簡備援 ------------------------------ */
const fin = v => Number.isFinite(Number(v)) && v !== null && v !== '';
export function sanitizeState(r) {
  if (!r || typeof r !== 'object' || typeof r.senseId !== 'string' || !SENSE_ID_RE.test(r.senseId)) return null;
  const m = r.mem;
  if (!m || typeof m !== 'object' || !fin(m.due) || !fin(m.s) || !fin(m.d) || ![0, 1, 2, 3].includes(m.st) || !fin(m.reps)) return null;
  const n = (v, d = 0) => (fin(v) ? Number(v) : d);
  const mem = { due: n(m.due), s: n(m.s), d: n(m.d), ed: n(m.ed), sd: n(m.sd), ls: n(m.ls), reps: n(m.reps), lapses: n(m.lapses), st: m.st, lr: fin(m.lr) ? Number(m.lr) : null };
  const b = r.basis && typeof r.basis === 'object' ? r.basis : {};
  return {
    senseId: r.senseId, entryId: typeof r.entryId === 'string' ? r.entryId : '', v: M.STATE_VERSION,
    algo: typeof r.algo === 'string' ? r.algo.slice(0, 60) : F.ALGO_ID, paramsId: typeof r.paramsId === 'string' ? r.paramsId.slice(0, 80) : F.PARAMS_ID,
    mem, due: mem.due, status: M.statusOf(mem),
    firstReviewAt: fin(r.firstReviewAt) ? Number(r.firstReviewAt) : null, lastReviewAt: fin(r.lastReviewAt) ? Number(r.lastReviewAt) : mem.lr,
    intervalDays: n(r.intervalDays), reviews: n(r.reviews), successes: n(r.successes), failures: n(r.failures), lapses: n(r.lapses, mem.lapses),
    streak: n(r.streak), lastRating: M.RATINGS.includes(r.lastRating) ? r.lastRating : null, seeded: n(r.seeded), peakS: n(r.peakS), relapsed: !!r.relapsed,
    basis: { n: n(b.n), lastLogId: typeof b.lastLogId === 'string' ? b.lastLogId : null, lastAt: fin(b.lastAt) ? Number(b.lastAt) : null },
    historyIncomplete: !!r.historyIncomplete,
    updatedAt: n(r.updatedAt),
  };
}
function encode(s) {
  const m = s.mem;
  return [s.entryId, m.due, m.s, m.d, m.ed, m.sd, m.ls, m.reps, m.lapses, m.st, m.lr, s.reviews, s.successes, s.failures, s.streak, s.lastRating,
    s.firstReviewAt, s.lastReviewAt, s.seeded, s.peakS, s.relapsed ? 1 : 0, s.basis.n, s.basis.lastLogId, s.basis.lastAt, s.updatedAt || 0, s.historyIncomplete ? 1 : 0];
}
function decode(sid, a) {
  if (!Array.isArray(a) || a.length < 24) return null;
  return sanitizeState({
    senseId: sid, entryId: a[0], mem: { due: a[1], s: a[2], d: a[3], ed: a[4], sd: a[5], ls: a[6], reps: a[7], lapses: a[8], st: a[9], lr: a[10] },
    reviews: a[11], successes: a[12], failures: a[13], streak: a[14], lastRating: a[15], firstReviewAt: a[16], lastReviewAt: a[17],
    seeded: a[18], peakS: a[19], relapsed: a[20] === 1, basis: { n: a[21], lastLogId: a[22], lastAt: a[23] }, updatedAt: a[24], historyIncomplete: a[25] === 1,
  });
}
let mirrorTimer = null;
function scheduleMirror() { clearTimeout(mirrorTimer); mirrorTimer = setTimeout(writeMirror, 300); }
function writeMirror() {
  clearTimeout(mirrorTimer); mirrorTimer = null;
  const s = {};
  states.forEach((st, id) => { s[id] = encode(st); });
  return store.lsSet(LS_SRS_BACKUP, { v: 1, savedAt: Date.now(), algo: F.ALGO_ID, paramsId: F.PARAMS_ID, s });
}
function readMirror() {
  const snap = store.lsGet(LS_SRS_BACKUP, null);
  const out = new Map();
  if (!snap || snap.v !== 1 || !snap.s || typeof snap.s !== 'object') return out;
  Object.keys(snap.s).forEach(id => { const r = decode(id, snap.s[id]); if (r) out.set(id, r); });
  return out;
}

/* ------------------------------ 作答紀錄索引 ------------------------------ */
function sortLogs(a) { return a.sort((x, y) => (x.at - y.at) || (x.logId < y.logId ? -1 : x.logId > y.logId ? 1 : 0)); }
function indexLogs(arr) {
  logs = sortLogs(arr.slice());
  logsBySense.clear();
  logs.forEach(l => { let a = logsBySense.get(l.senseId); if (!a) { a = []; logsBySense.set(l.senseId, a); } a.push(l); });
}
function addLogLocal(l) {
  logs.push(l); sortLogs(logs);
  let a = logsBySense.get(l.senseId);
  if (!a) { a = []; logsBySense.set(l.senseId, a); }
  a.push(l); sortLogs(a);
}
function removeLogLocal(logId) {
  const i = logs.findIndex(l => l.logId === logId);
  if (i < 0) return null;
  const l = logs[i];
  logs.splice(i, 1);
  const a = logsBySense.get(l.senseId);
  if (a) { const j = a.findIndex(x => x.logId === logId); if (j >= 0) a.splice(j, 1); }
  return l;
}
export function getLogs() { return logs; }
export function historyFor(sid) { return (logsBySense.get(sid) || []).slice(); }
function lastSrsLogId(sid) {
  const a = logsBySense.get(sid) || [];
  for (let i = a.length - 1; i >= 0; i--) if (a[i].source === 'srs') return a[i].logId;
  return null;
}
function entryOf(sid, fallback) { return (data && data.senseToEntry.get(sid)) || fallback || ''; }
function rebuildOne(sid) {
  const a = logsBySense.get(sid) || [];
  const eid = entryOf(sid, a.length ? a[a.length - 1].entryId : '');
  return M.replay(sid, eid, M.scheduleEvents(a));
}

/*
  對齊：作答紀錄在 IndexedDB 中是完整的，以重建結果為準；
  只有在沒有任何作答紀錄(例如 IndexedDB 遭清除但 localStorage 備援仍在、或瀏覽器只能使用 localStorage 且紀錄超過上限)時，
  才保留已儲存的狀態，並標記 historyIncomplete(歷史紀錄不完整)。
*/
function reconcile(stored) {
  const puts = [], dels = [];
  const ids = new Set([...logsBySense.keys(), ...stored.keys()]);
  const idbOK = !!db();
  const next = new Map();
  ids.forEach(sid => {
    const r = rebuildOne(sid);
    const s = stored.get(sid) || null;
    let pick = r;
    if (!r && s) {
      const hasLogs = (logsBySense.get(sid) || []).length > 0;
      pick = hasLogs && idbOK ? null : { ...s, historyIncomplete: true };
    } else if (r && s && !idbOK && M.richer(s, r) === s && !M.sameState(r, s)) {
      pick = { ...s, historyIncomplete: true };
    }
    if (pick) {
      next.set(sid, pick);
      if (!s || !M.sameState(pick, s) || !!s.historyIncomplete !== !!pick.historyIncomplete) { pick.updatedAt = Date.now(); puts.push(pick); }
      else pick.updatedAt = s.updatedAt;
    } else if (s) dels.push(sid);
  });
  states.clear();
  next.forEach((v, k) => states.set(k, v));
  return { puts, dels };
}

/* ------------------------------ 資料遷移(版本化、可重複執行) ------------------------------ */
/*
  v1：由 Phase 3 留下的單字卡作答紀錄建立「起始排程」。
  - 只讀取 senseStates、reviewLogs(不修改、不刪除任何原始紀錄)，只寫入 reviewStates 與 meta。
  - 寫入前先備份 reviewStates 原有內容(meta: srsMigrationBackup)；所有寫入在同一個交易內完成，失敗時整批不生效。
  - 寫入後重新讀取驗證；驗證失敗時把 reviewStates 還原為備份內容並標記 failed，下次開啟網站會再試一次。
  - 重複執行結果相同(相同的紀錄重播出相同的排程)。
*/
function seedReport() {
  const r = { flashcardLogs: 0, converted: 0, skippedUnflipped: 0, skippedUnsure: 0, skippedMastered: 0, skippedSpellWrong: 0, skippedDuplicate: 0, skippedAfterSrs: 0, srsLogs: 0, sensesWithSeed: 0 };
  logsBySense.forEach(arr => {
    const ev = M.scheduleEvents(arr);
    const seeds = ev.filter(e => e.seed).length;
    if (seeds) r.sensesWithSeed++;
    r.converted += seeds;
    const firstSrs = (arr.find(l => l.source === 'srs' && !l.practice) || {}).at || Infinity;
    arr.forEach(l => {
      if (l.source === 'srs') { r.srsLogs++; return; }
      if (l.source !== 'flashcards') return;
      r.flashcardLogs++;
      if (l.at >= firstSrs) { r.skippedAfterSrs++; return; }
      if (!l.flipped) { r.skippedUnflipped++; return; }
      if (l.rating === 'hard') { r.skippedUnsure++; return; }
      if (l.rating === 'mastered') { r.skippedMastered++; return; }
      if (l.mode === 'listen-spell' && l.correct === false && l.rating === 'good') { r.skippedSpellWrong++; }
    });
  });
  r.skippedDuplicate = Math.max(0, r.flashcardLogs - r.skippedAfterSrs - r.skippedUnflipped - r.skippedUnsure - r.skippedMastered - r.skippedSpellWrong - r.converted);
  return r;
}

async function runMigration(storedBefore, opts = {}) {
  const prev = (await metaGet(META_MIGRATION)) || store.lsGet(LS_MIGRATION, null);
  if (!opts.force && prev && prev.version >= MIGRATION_VERSION && prev.status === 'done') return prev;
  const startedAt = Date.now();
  const info = {
    version: MIGRATION_VERSION, status: 'running', startedAt, finishedAt: null, algo: F.ALGO_ID, paramsId: F.PARAMS_ID,
    pre: { senseStates: store.allSenseRecs().length, reviewLogs: logs.length, reviewStates: storedBefore.size },
    seed: seedReport(), states: states.size, runs: ((prev && prev.runs) || 0) + 1, error: null,
  };
  if (!db()) {
    info.status = 'done'; info.finishedAt = Date.now(); info.storage = 'localStorage';
    store.lsSet(LS_MIGRATION, info); writeMirror();
    return info;
  }
  const backup = [...storedBefore.values()];
  try {
    const puts = [...states.values()];
    const keep = new Set(states.keys());
    const dels = [...storedBefore.keys()].filter(id => !keep.has(id));
    await writeStates(puts, dels, [[META_MIGRATION_BACKUP, { at: startedAt, records: backup }]]);
    const check = await idbAllStates();
    const byId = new Map(check.map(r => [r.senseId, r]));
    const bad = puts.filter(s => !M.sameState(sanitizeState(byId.get(s.senseId)), s)).length + dels.filter(id => byId.has(id)).length;
    if (bad) throw new Error(`verify-failed:${bad}`);
    info.status = 'done';
  } catch (err) {
    info.status = 'failed';
    info.error = String(err && err.message || err).slice(0, 200);
    try { // 還原遷移前的 reviewStates
      const d = db();
      const t = d.transaction(STATE_STORE, 'readwrite');
      const st = t.objectStore(STATE_STORE);
      st.clear();
      backup.forEach(r => st.put(r));
      await txDone(t);
      info.restored = true;
    } catch (e) { info.restored = false; }
  }
  info.finishedAt = Date.now();
  try { await writeStates([], [], [[META_MIGRATION, info]]); } catch (e) { /* 仍保存在 localStorage */ }
  store.lsSet(LS_MIGRATION, info);
  writeMirror();
  return info;
}

/* ------------------------------ 初始化與重新載入 ------------------------------ */
export async function init(d) {
  data = d;
  try {
    indexLogs(await reviewlog.all());
    const stored = new Map();
    (await idbAllStates()).forEach(r => { const s = sanitizeState(r); if (s) stored.set(s.senseId, s); });
    readMirror().forEach((s, id) => { const c = stored.get(id); if (!c || M.richer(s, c) === s && !M.sameState(s, c)) stored.set(id, s); });
    const { puts, dels } = reconcile(stored);
    migration = await runMigration(stored);
    if (migration.status === 'done' && (puts.length || dels.length)) {
      try { await writeStates(puts, dels); } catch (e) { /* 下次啟動會再對齊 */ }
      writeMirror();
    }
    ready = true;
  } catch (err) {
    initError = err;
    console.error(err);
    ready = false;
  }
  try {
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = ev => { if (ev.data && ev.data.from !== SS.TAB_ID) scheduleReload(ev.data.type || 'external'); };
    }
  } catch (e) { channel = null; }
  window.addEventListener('storage', ev => {
    if (ev.key === LS_SRS_SETTINGS) reloadSrsSettings();
    if (ev.key === LS_SRS_BACKUP && !channel) scheduleReload('external');
  });
  reviewlog.onLogs(type => { if (!selfWrite) scheduleReload(type === 'clear' ? 'clear' : 'logs'); });
  store.subscribe(evt => { if (evt.type === 'external' || evt.type === 'import') scheduleReload('external'); });
  notify({ type: 'ready' });
  return ready;
}
function broadcast(type) { try { if (channel) channel.postMessage({ type, from: SS.TAB_ID }); } catch (e) { /* noop */ } }
function scheduleReload(reason) { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => reload(reason), 40); }

/* 重新讀取全部作答紀錄並重建排程(其他分頁、單字卡、匯入後) */
export async function reload(reason = 'reload') {
  if (!data) return;
  indexLogs(await reviewlog.all());
  const stored = new Map(states);
  const { puts, dels } = reconcile(stored);
  if (puts.length || dels.length) {
    try { await writeStates(puts, dels); } catch (e) { /* noop */ }
    scheduleMirror();
  }
  ready = true;
  notify({ type: 'reload', reason });
}

/* ------------------------------ 讀取 ------------------------------ */
export function getState(sid) { return states.get(sid) || null; }
export function allStates() { return [...states.values()]; }
export function lastActivity(sid) {
  const st = states.get(sid);
  const r = store.getSenseRec(sid);
  return Math.max((st && st.lastReviewAt) || 0, r.level > 0 ? (r.lastStudiedAt || 0) : 0) || null;
}
export function ctx(now = Date.now(), scopeFn) {
  const forget = M.forgetStats(logs, now);
  return {
    data, now,
    state: sid => states.get(sid) || null,
    level: sid => store.getSenseLevel(sid),
    fav: (sid, eid) => store.isSenseFav(sid) || store.isEntryFav(eid),
    forget: sid => forget.get(sid) || null,
    lastActivity,
    entryOf: sid => entryOf(sid),
    inScope: scopeFn || scopeFromSettings(getSrsSettings()),
  };
}
export function scopeFromSettings(s) {
  const Y = s.years.length ? new Set(s.years) : null;
  const P = s.parts.length ? new Set(s.parts) : null;
  return (sense) => (s.includeExtended || sense.kind === 'original') && (!Y || Y.has(sense._.year)) && (!P || P.has(sense._.part));
}
export function previewFor(sid, now = Date.now()) {
  const st = states.get(sid);
  const p = F.preview(st ? st.mem : null, sid, now);
  const out = {};
  M.RATINGS.forEach(k => { out[k] = { ivl: p[k].ivl, due: p[k].mem.due, status: M.statusOf(p[k].mem) }; });
  return out;
}

/* ------------------------------ 正式評價 ------------------------------ */
function commitIDB(sid, expectLast, log, state) {
  return new Promise((resolve) => {
    const d = db();
    let outcome = 'ok';
    let t;
    try { t = d.transaction([LOG_STORE, STATE_STORE], 'readwrite'); }
    catch (e) { resolve({ error: e }); return; }
    const ls = t.objectStore(LOG_STORE), ss = t.objectStore(STATE_STORE);
    const q = ls.index('senseId').getAll(sid);
    q.onsuccess = () => {
      const arr = (q.result || []).filter(r => r && r.source === 'srs');
      if (arr.some(r => r.logId === log.logId)) { outcome = 'duplicate'; t.abort(); return; }
      arr.sort((a, b) => (a.at - b.at) || (a.logId < b.logId ? -1 : 1));
      const last = arr.length ? arr[arr.length - 1].logId : null;
      if (last !== expectLast) { outcome = 'conflict'; t.abort(); return; }
      ls.put(log);
      if (state) ss.put(state);
    };
    t.oncomplete = () => resolve({ ok: true });
    t.onabort = () => resolve(outcome === 'ok' ? { error: t.error || new Error('aborted') } : { [outcome]: true });
    t.onerror = () => {};
  });
}

/*
  p：{ sid, eid, rating, now, logId, sessionId, elapsedMs, flipped, scope, sprint, practice, label }
  回傳 { ok, log, state, prev, levelBefore, levelAfter, before } 或 { conflict } / { duplicate }
*/
export async function rate(p) {
  if (!ready) throw new Error('srs-not-ready');
  if (!M.RATINGS.includes(p.rating)) throw new Error('invalid rating');
  const sid = p.sid, eid = p.eid || entryOf(sid);
  const cur = states.get(sid) || null;
  const levelBefore = store.getSenseLevel(sid);
  const deviceAt = Number(p.now) || Date.now();
  let next = cur, rv = null;
  if (!p.practice) {
    const r = M.applyReview(cur, sid, eid, p.rating, deviceAt, levelBefore);
    next = r.state; rv = r.review;
    next.basis = { n: ((cur && cur.basis && cur.basis.n) || 0) + 1, lastLogId: p.logId, lastAt: rv.at };
    if (cur && cur.historyIncomplete) next.historyIncomplete = true; else delete next.historyIncomplete;
    next.updatedAt = Date.now();
  }
  const at = rv ? rv.at : Math.max(deviceAt, (cur && cur.lastReviewAt) || 0);
  const levelNew = M.levelAfter(p.rating, levelBefore, { streak: next ? next.streak : 0, stability: next && next.mem ? next.mem.s : 0, status: next ? next.status : 'new' });
  const log = reviewlog.cleanLog({
    logId: p.logId, at, source: 'srs', senseId: sid, entryId: eid, rating: p.rating,
    levelBefore, levelAfter: levelNew, mode: 'srs', cardUnit: 'sense', cardKey: sid, sessionId: p.sessionId,
    flipped: !!p.flipped, revisit: false, elapsedMs: p.elapsedMs,
    queue: cur ? cur.status : 'new', practice: !!p.practice, sprint: !!p.sprint, scope: p.scope || null,
    dueBefore: cur ? cur.due : null, dueAfter: next ? next.due : null, ivl: rv ? rv.ivl : null,
    s: next && next.mem ? next.mem.s : null, d: next && next.mem ? next.mem.d : null,
    skew: !!(rv && rv.skew) || at !== deviceAt, deviceAt: at !== deviceAt ? deviceAt : null, algo: F.PARAMS_ID,
  });
  if (!log) throw new Error('invalid log');
  if (db()) {
    const res = await commitIDB(sid, lastSrsLogId(sid), log, p.practice ? null : next);
    if (res.conflict || res.duplicate) { await reload('conflict'); return res; }
    if (res.error) throw res.error;
  } else {
    if ((logsBySense.get(sid) || []).some(l => l.logId === log.logId)) return { duplicate: true };
    selfWrite++;
    try { await reviewlog.add([log]); } finally { selfWrite--; }
  }
  addLogLocal(log);
  if (!p.practice) states.set(sid, next);
  const ch = levelNew !== levelBefore
    ? store.applyChange([{ kind: 'sense', id: sid, entryId: eid, level: levelNew }], p.label || '智慧複習評價')
    : { before: [] };
  scheduleMirror();
  broadcast('rate');
  notify({ type: 'rate', sid });
  return { ok: true, log, state: next, prev: cur, levelBefore, levelAfter: levelNew, before: ch.before };
}

/* 復原一次評價：刪除該筆作答紀錄、依剩下的紀錄重建排程、還原熟悉度 */
export async function undoRate(u) {
  const removed = removeLogLocal(u.logId);
  const sid = u.sid;
  const rebuilt = rebuildOne(sid);
  if (rebuilt) rebuilt.updatedAt = Date.now();
  if (db()) {
    const d = db();
    const t = d.transaction([LOG_STORE, STATE_STORE], 'readwrite');
    t.objectStore(LOG_STORE).delete(u.logId);
    if (rebuilt) t.objectStore(STATE_STORE).put(rebuilt); else t.objectStore(STATE_STORE).delete(sid);
    try { await txDone(t); } catch (e) { if (removed) addLogLocal(removed); throw e; }
  } else {
    selfWrite++;
    try { await reviewlog.remove([u.logId]); } finally { selfWrite--; }
  }
  if (rebuilt) states.set(sid, rebuilt); else states.delete(sid);
  if (u.before && u.before.length) store.restore(u.before, '復原智慧複習評價');
  scheduleMirror();
  broadcast('undo');
  notify({ type: 'undo', sid });
  return { state: rebuilt };
}

/* 由作答紀錄重新建立全部排程(設定頁可手動執行；可重複執行) */
export async function rebuildAll() {
  const before = new Map(states);
  indexLogs(await reviewlog.all());
  const { puts, dels } = reconcile(before);
  let changed = 0;
  puts.forEach(s => { if (!M.sameState(s, before.get(s.senseId))) changed++; });
  if (puts.length || dels.length) await writeStates(puts, dels);
  writeMirror();
  notify({ type: 'reload', reason: 'rebuild' });
  broadcast('rebuild');
  return { senses: states.size, changed, removed: dels.length, logs: logs.length };
}
export async function rerunMigration() {
  const stored = new Map(states);
  migration = await runMigration(stored, { force: true });
  notify({ type: 'reload', reason: 'migration' });
  return migration;
}

/* ------------------------------ 備份 ------------------------------ */
export function exportSrs() {
  return {
    stateVersion: M.STATE_VERSION,
    algorithm: F.libraryInfo(),
    exportedStates: states.size,
    migration: getMigration(),
    states: [...states.values()].map(s => ({ ...s })),
    settings: exportSrsSettings(),
    session: SS.peek(),
    sprint: SS.loadSprint(),
  };
}
export function parseSrs(obj) {
  if (obj === undefined || obj === null) return { present: false, states: [], invalid: 0, settings: null, session: null, sprint: null };
  if (typeof obj !== 'object' || Array.isArray(obj)) return { present: true, states: [], invalid: 1, settings: null, session: null, sprint: null };
  let invalid = 0;
  const list = [];
  (Array.isArray(obj.states) ? obj.states : []).forEach(r => { const s = sanitizeState(r); if (s) list.push(s); else invalid++; });
  return {
    present: true, states: list, invalid,
    algorithm: obj.algorithm && typeof obj.algorithm === 'object' ? obj.algorithm : null,
    settings: obj.settings && typeof obj.settings === 'object' ? sanitizeSettings(obj.settings) : null,
    session: SS.sanitizeSession(obj.session),
    sprint: SS.sanitizeSprint(obj.sprint),
  };
}
/*
  匯入(在作答紀錄以 logId 去重合併之後呼叫)：
  - 有作答紀錄的字義一律由合併後的事件重建(不單純累加次數)。
  - 檔案中的狀態只用在「目前沒有任何作答紀錄」的字義(例如備份時已無完整歷史)，並標記歷史不完整。
  - 覆蓋模式先清除目前排程。
*/
export async function applySrsImport(parsed, mode, opts = {}) {
  indexLogs(await reviewlog.all());
  const base = mode === 'replace' ? new Map() : new Map(states);
  let fromFile = 0, ignored = 0;
  (parsed && parsed.states || []).forEach(s => {
    if ((logsBySense.get(s.senseId) || []).length) { ignored++; return; }
    const c = base.get(s.senseId);
    if (!c || M.richer(s, c) === s) { base.set(s.senseId, s); fromFile++; }
  });
  if (mode === 'replace' && db()) {
    const t = db().transaction(STATE_STORE, 'readwrite'); t.objectStore(STATE_STORE).clear(); await txDone(t);
  }
  const before = new Map(states);
  const { puts, dels } = reconcile(base);
  if (mode === 'replace') { await writeStates([...states.values()], []); }
  else if (puts.length || dels.length) await writeStates(puts, dels);
  writeMirror();
  if (parsed && opts.settings && parsed.settings) importSrsSettings(parsed.settings);
  if (parsed && opts.session && parsed.session && !SS.peek()) { SS.save(parsed.session, { force: true }); }
  if (parsed && opts.session && parsed.sprint && !SS.loadSprint()) SS.saveSprint(parsed.sprint);
  let changed = 0;
  states.forEach((s, id) => { if (!M.sameState(s, before.get(id))) changed++; });
  notify({ type: 'import' });
  broadcast('import');
  return { senses: states.size, changed, fromFile, ignored };
}

export async function clearAll() {
  states.clear();
  indexLogs([]);
  if (db()) {
    try {
      const t = db().transaction([STATE_STORE, 'meta'], 'readwrite');
      t.objectStore(STATE_STORE).clear();
      t.objectStore('meta').delete(META_MIGRATION_BACKUP);
      await txDone(t);
    } catch (e) { /* noop */ }
  }
  try { localStorage.removeItem(LS_SRS_BACKUP); } catch (e) { /* noop */ }
  SS.clear();
  SS.clearSprint();
  notify({ type: 'clear' });
  broadcast('clear');
}

/* 今天的學習日序號(臺灣時間)，供畫面使用 */
export function todayIndex(now = Date.now()) { return dayIndex(now); }
