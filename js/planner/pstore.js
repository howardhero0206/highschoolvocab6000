/* ==========================================================================
   學習計畫：儲存（Phase 6）— 沿用既有 IndexedDB 資料庫 `gsat-vocabulary-lab`（仍為 v1，不升級、不重設）
   - studyPlans（Phase 2 已預留，keyPath id）：每個學習計畫一筆；以 rev（修訂號）防止多分頁互相覆蓋。
   - meta：
       planDay:<計畫ID>:<YYYY-MM-DD>  每日任務快照（當天的目標、實際完成、進度、時間、預估完成日）
       plannerSettings                主要計畫、提醒、介面偏好
       plannerMigration               Phase 6 首次啟動紀錄（只新增，不修改任何既有資料）
   - localStorage `gsatVocabLab.planner.v1`：精簡備援（計畫＋設定＋最近 60 天快照）；
     無法使用 IndexedDB 時改為主要儲存（快照保留最近 400 筆）。
   - 本檔只讀寫上述計畫資料；不會讀寫熟悉度、作答紀錄、測驗結果或 FSRS 排程。
   ========================================================================== */
import { getDB, getStatus, lsGet, lsSet, LS_PREFIX } from '../store.js';
import { sanitizePlan, MAX_PLANS } from './model.js';

export const PLAN_STORE = 'studyPlans';
export const DAY_PREFIX = 'planDay:';
export const META_SETTINGS = 'plannerSettings';
export const META_MIGRATION = 'plannerMigration';
export const LS_PLANNER = LS_PREFIX + 'planner.v1';
export const PLANNER_DATA_VERSION = 1;
export const MIGRATION_VERSION = 1;
const LS_DAYS_MIRROR = 60, LS_DAYS_ONLY = 400;
const CHANNEL = 'gsat-vocabulary-lab-planner';
const DAY_KEY_RE = /^planDay:(P[A-Z0-9]{6,24}):(\d{4}-\d{2}-\d{2})$/;
const TASK_KEYS = ['review', 'new', 'errors', 'quiz', 'final', 'original', 'polysemy', 'fav'];
export const TAB_ID = 'PT' + Math.random().toString(36).slice(2, 10);

const plans = new Map();
const days = new Map();   // key → 快照
let settings = defaultSettings();
let migration = null;
let ready = false;
let channel = null;
const listeners = new Set();

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify(evt) { listeners.forEach(fn => { try { fn(evt); } catch (e) { console.error(e); } }); }
function broadcast(type) { try { if (channel) channel.postMessage({ type, from: TAB_ID }); } catch (e) { /* noop */ } }
const db = () => getDB();
export function isReady() { return ready; }

export function defaultSettings() { return { primaryId: null, reminders: true, dismissedDay: null, calendarMode: 'week', updatedAt: 0 }; }
export function sanitizeSettings(s) {
  const d = defaultSettings();
  if (!s || typeof s !== 'object') return d;
  return {
    primaryId: typeof s.primaryId === 'string' && /^P[A-Z0-9]{6,24}$/.test(s.primaryId) ? s.primaryId : null,
    reminders: s.reminders !== false,
    dismissedDay: typeof s.dismissedDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.dismissedDay) ? s.dismissedDay : null,
    calendarMode: s.calendarMode === 'month' ? 'month' : 'week',
    updatedAt: Number.isFinite(Number(s.updatedAt)) ? Number(s.updatedAt) : 0,
  };
}

/* ------------------------------ 每日快照 ------------------------------ */
const nn = (v, d = 0) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(0, Number(v)) : d);
export function sanitizeDay(r) {
  if (!r || typeof r !== 'object' || typeof r.key !== 'string') return null;
  const m = DAY_KEY_RE.exec(r.key);
  if (!m || r.planId !== m[1] || r.day !== m[2]) return null;
  const tasks = (Array.isArray(r.tasks) ? r.tasks : []).filter(t => t && TASK_KEYS.includes(t.key))
    .map(t => ({ id: `${r.planId}:${r.day}:${t.key}`, key: t.key, target: Math.round(nn(t.target)), done: Math.round(nn(t.done)) }));
  const pg = r.progress && typeof r.progress === 'object' ? r.progress : {};
  const lv = Array.isArray(pg.levels) && pg.levels.length === 5 ? pg.levels.map(x => Math.round(nn(x))) : [0, 0, 0, 0, 0];
  return {
    key: r.key, planId: r.planId, day: r.day, v: 1,
    type: ['study', 'final', 'rest', 'paused', 'before', 'after'].includes(r.type) ? r.type : 'study',
    planStatus: typeof r.planStatus === 'string' ? r.planStatus.slice(0, 12) : 'active',
    tasks,
    minutesPlanned: Math.round(nn(r.minutesPlanned) * 10) / 10,
    activeMs: Math.round(nn(r.activeMs)),
    quiz: { answered: Math.round(nn(r.quiz && r.quiz.answered)), correct: Math.round(nn(r.quiz && r.quiz.correct)) },
    progress: { total: nn(pg.total), roundDone: nn(pg.roundDone), remaining: nn(pg.remaining), touched: nn(pg.touched), familiar: nn(pg.familiar), mastered: nn(pg.mastered), levels: lv },
    review: { avail: nn(r.review && r.review.avail), overdue: nn(r.review && r.review.overdue) },
    errors: { active: nn(r.errors && r.errors.active) },
    pace: { required: r.pace && Number.isFinite(Number(r.pace.required)) ? Number(r.pace.required) : null, cap: nn(r.pace && r.pace.cap), newTarget: nn(r.pace && r.pace.newTarget), notes: Array.isArray(r.pace && r.pace.notes) ? r.pace.notes.filter(x => typeof x === 'string').slice(0, 5) : [] },
    projectedFinish: typeof r.projectedFinish === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.projectedFinish) ? r.projectedFinish : null,
    onTrack: r.onTrack !== false,
    createdAt: nn(r.createdAt), updatedAt: nn(r.updatedAt), finalized: !!r.finalized,
  };
}
/* 合併兩份同一天的快照：目標以「較早定下」的為準（過去的計畫不改寫）；完成量取較大值（同一來源推算，不會重複累加） */
export function mergeDay(a, b, { isToday = false } = {}) {
  if (!a) return b; if (!b) return a;
  if (isToday) return (b.updatedAt >= a.updatedAt ? b : a);
  const base = a.createdAt <= b.createdAt ? a : b, other = base === a ? b : a;
  const doneOf = (rec, k) => { const t = rec.tasks.find(x => x.key === k); return t ? t.done : 0; };
  const tasks = base.tasks.map(t => ({ ...t, done: Math.max(t.done, doneOf(other, t.key)) }));
  return { ...base, tasks, activeMs: Math.max(a.activeMs, b.activeMs), quiz: a.quiz.answered >= b.quiz.answered ? a.quiz : b.quiz,
    progress: a.updatedAt >= b.updatedAt ? a.progress : b.progress, finalized: a.finalized || b.finalized, updatedAt: Math.max(a.updatedAt, b.updatedAt) };
}

/* ------------------------------ IndexedDB ------------------------------ */
function req2p(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function txDone(t) { return new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted')); }); }
async function idbLoad() {
  const d = db();
  if (!d) return null;
  const t = d.transaction([PLAN_STORE, 'meta'], 'readonly');
  const ps = await req2p(t.objectStore(PLAN_STORE).getAll());
  const ms = t.objectStore('meta');
  const keys = await req2p(ms.getAllKeys());
  const dayKeys = (keys || []).filter(k => typeof k === 'string' && k.startsWith(DAY_PREFIX));
  const ds = [];
  for (const k of dayKeys) { const r = await req2p(ms.get(k)); if (r && r.value) ds.push(r.value); }
  const st = await req2p(ms.get(META_SETTINGS));
  const mg = await req2p(ms.get(META_MIGRATION));
  return { plans: ps || [], days: ds, settings: st ? st.value : null, migration: mg ? mg.value : null };
}

/* ------------------------------ localStorage ------------------------------ */
function lsLoad() {
  const o = lsGet(LS_PLANNER, null);
  if (!o || typeof o !== 'object' || o.v !== PLANNER_DATA_VERSION) return { plans: [], days: [], settings: null };
  return { plans: Array.isArray(o.plans) ? o.plans : [], days: Array.isArray(o.days) ? o.days : [], settings: o.settings || null };
}
let lsTimer = null;
function scheduleLS() { clearTimeout(lsTimer); lsTimer = setTimeout(writeLS, 200); }
export function writeLS() {
  clearTimeout(lsTimer); lsTimer = null;
  if (!getStatus().ls) return false;
  const only = !db();
  const keep = only ? [...plans.values()] : [...plans.values()].filter(p => p.status === 'active' || p.status === 'paused');
  const ds = [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, only ? LS_DAYS_ONLY : LS_DAYS_MIRROR);
  const ok = lsSet(LS_PLANNER, { v: PLANNER_DATA_VERSION, savedAt: Date.now(), plans: keep, days: ds, settings });
  if (!ok && only) notify({ type: 'error', error: 'localStorage 空間不足，學習計畫可能無法完整保存。' });
  return ok;
}

/* ------------------------------ 初始化 ------------------------------ */
function absorb(src) {
  (src.plans || []).forEach(raw => {
    const p = sanitizePlan(raw);
    if (!p) return;
    const c = plans.get(p.id);
    if (!c || p.rev > c.rev || (p.rev === c.rev && p.updatedAt > c.updatedAt)) plans.set(p.id, p);
  });
  (src.days || []).forEach(raw => {
    const r = sanitizeDay(raw);
    if (!r) return;
    days.set(r.key, mergeDay(days.get(r.key), r));
  });
  if (src.settings) { const s = sanitizeSettings(src.settings); if (s.updatedAt >= settings.updatedAt) settings = s; }
}
export async function init() {
  plans.clear(); days.clear(); settings = defaultSettings();
  let fromIDB = null;
  try { fromIDB = await idbLoad(); } catch (e) { console.error('[planner] idb load failed', e); }
  const fromLS = lsLoad();
  if (fromIDB) absorb(fromIDB);
  const before = plans.size;
  absorb(fromLS);
  migration = fromIDB ? fromIDB.migration : lsGet(LS_PREFIX + 'planner.migration.v1', null);
  // localStorage 備援比 IndexedDB 新（例如 IndexedDB 遭清除）：寫回 IndexedDB
  if (fromIDB && (plans.size > before || fromLS.days.length)) { try { await writeAll(); } catch (e) { /* 下次再試 */ } }
  if (!migration || migration.version < MIGRATION_VERSION) await markMigration();
  try {
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = ev => { if (ev.data && ev.data.from !== TAB_ID) reload(ev.data.type || 'external'); };
    }
  } catch (e) { channel = null; }
  window.addEventListener('storage', ev => { if (ev.key === LS_PLANNER && !channel) reload('external'); });
  ready = true;
  notify({ type: 'ready' });
  return true;
}
/* Phase 6 第一次啟動：只記錄當時的資料筆數，不改動任何既有資料 */
async function markMigration() {
  const info = { version: MIGRATION_VERSION, at: Date.now(), note: 'Phase 6 新增學習計畫（studyPlans 與 meta planDay:*）；既有熟悉度、作答紀錄、排程、測驗紀錄未修改。', plans: plans.size };
  migration = info;
  const d = db();
  if (d) {
    try { const t = d.transaction('meta', 'readwrite'); t.objectStore('meta').put({ key: META_MIGRATION, value: info, updatedAt: info.at }); await txDone(t); } catch (e) { /* noop */ }
  } else lsSet(LS_PREFIX + 'planner.migration.v1', info);
}
export function getMigration() { return migration ? { ...migration } : null; }
async function reload(reason) {
  plans.clear(); days.clear();
  let fromIDB = null;
  try { fromIDB = await idbLoad(); } catch (e) { fromIDB = null; }
  if (fromIDB) absorb(fromIDB);
  absorb(lsLoad());
  notify({ type: 'reload', reason });
}
async function writeAll() {
  const d = db();
  if (!d) { writeLS(); return; }
  const t = d.transaction([PLAN_STORE, 'meta'], 'readwrite');
  const ps = t.objectStore(PLAN_STORE), ms = t.objectStore('meta');
  plans.forEach(p => ps.put(p));
  days.forEach(r => ms.put({ key: r.key, value: r, updatedAt: r.updatedAt }));
  ms.put({ key: META_SETTINGS, value: settings, updatedAt: settings.updatedAt });
  await txDone(t);
  writeLS();
}

/* ------------------------------ 讀取 ------------------------------ */
export function allPlans() { return [...plans.values()].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)); }
export function getPlan(id) { return plans.get(id) || null; }
export function getSettings() { return { ...settings }; }
export function daysFor(planId) { return [...days.values()].filter(r => r.planId === planId).sort((a, b) => (a.day < b.day ? -1 : 1)); }
export function getDay(planId, dayKey) { return days.get(`${DAY_PREFIX}${planId}:${dayKey}`) || null; }
export function allDays() { return [...days.values()]; }
/* 主要計畫：設定中指定且仍在進行中；否則取最早建立的進行中計畫 */
export function primaryPlan() {
  const p = settings.primaryId && plans.get(settings.primaryId);
  if (p && (p.status === 'active' || p.status === 'paused')) return p;
  return allPlans().find(x => x.status === 'active') || allPlans().find(x => x.status === 'paused') || null;
}

/* ------------------------------ 寫入 ------------------------------ */
/*
  儲存計畫。expectRev：編輯開始時讀到的修訂號；若其他分頁已先修改（修訂號不同），回傳 { conflict:true } 且不寫入。
*/
export async function savePlan(plan, { expectRev = null, isNew = false } = {}) {
  const clean = sanitizePlan(plan);
  if (!clean) return { error: 'invalid' };
  if (isNew && plans.size >= MAX_PLANS) return { error: 'limit' };
  const now = Date.now();
  const d = db();
  if (d) {
    const res = await new Promise(resolve => {
      let outcome = 'ok', saved = null;
      let t;
      try { t = d.transaction(PLAN_STORE, 'readwrite'); } catch (e) { resolve({ error: e }); return; }
      const st = t.objectStore(PLAN_STORE);
      const q = st.get(clean.id);
      q.onsuccess = () => {
        const cur = q.result ? sanitizePlan(q.result) : null;
        if (isNew && cur) { outcome = 'exists'; t.abort(); return; }
        if (!isNew && expectRev != null && cur && cur.rev !== expectRev) { outcome = 'conflict'; t.abort(); return; }
        saved = { ...clean, rev: (cur ? cur.rev : clean.rev || 0) + 1, updatedAt: Math.max(now, (cur && cur.updatedAt || 0) + 1) };
        st.put(saved);
      };
      t.oncomplete = () => resolve({ ok: true, plan: saved });
      t.onabort = () => resolve(outcome === 'ok' ? { error: t.error || new Error('aborted') } : { [outcome]: true });
      t.onerror = () => {};
    });
    if (res.conflict || res.exists) { await reload('conflict'); return res; }
    if (res.error) return res;
    plans.set(res.plan.id, res.plan);
  } else {
    const cur = plans.get(clean.id);
    if (!isNew && expectRev != null && cur && cur.rev !== expectRev) return { conflict: true };
    const saved = { ...clean, rev: (cur ? cur.rev : 0) + 1, updatedAt: now };
    plans.set(saved.id, saved);
  }
  scheduleLS();
  notify({ type: 'plan', id: clean.id });
  broadcast('plan');
  return { ok: true, plan: plans.get(clean.id) };
}

/* 刪除計畫：只刪除計畫設定與它自己的每日任務快照；熟悉度、作答紀錄、排程、測驗與錯題本完全不受影響 */
export async function deletePlan(id) {
  if (!plans.has(id)) return false;
  const keys = [...days.keys()].filter(k => k.startsWith(`${DAY_PREFIX}${id}:`));
  const d = db();
  if (d) {
    const t = d.transaction([PLAN_STORE, 'meta'], 'readwrite');
    t.objectStore(PLAN_STORE).delete(id);
    const ms = t.objectStore('meta');
    keys.forEach(k => ms.delete(k));
    await txDone(t);
  }
  plans.delete(id);
  keys.forEach(k => days.delete(k));
  if (settings.primaryId === id) settings = { ...settings, primaryId: null, updatedAt: Date.now() };
  await saveSettingsNow();
  writeLS();
  notify({ type: 'delete', id });
  broadcast('delete');
  return true;
}

/* 寫入每日快照（同一天由多個分頁或多次計算寫入時合併，不會重複累加） */
export async function upsertDays(list, todayKey) {
  const clean = list.map(sanitizeDay).filter(Boolean);
  if (!clean.length) return 0;
  const d = db();
  const merged = [];
  if (d) {
    await new Promise(resolve => {
      let t;
      try { t = d.transaction('meta', 'readwrite'); } catch (e) { resolve(); return; }
      const ms = t.objectStore('meta');
      clean.forEach(r => {
        const q = ms.get(r.key);
        q.onsuccess = () => {
          const cur = q.result ? sanitizeDay(q.result.value) : null;
          const m = mergeDay(cur, r, { isToday: r.day === todayKey });
          merged.push(m);
          ms.put({ key: m.key, value: m, updatedAt: m.updatedAt });
        };
      });
      t.oncomplete = resolve; t.onerror = resolve; t.onabort = resolve;
    });
  } else clean.forEach(r => merged.push(mergeDay(days.get(r.key), r, { isToday: r.day === todayKey })));
  merged.forEach(m => days.set(m.key, m));
  scheduleLS();
  notify({ type: 'days' });
  return merged.length;
}

let settingsTimer = null;
export function setSetting(key, value) {
  settings = sanitizeSettings({ ...settings, [key]: value, updatedAt: Date.now() });
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(saveSettingsNow, 100);
  scheduleLS();
  notify({ type: 'settings', key });
  broadcast('settings');
}
async function saveSettingsNow() {
  clearTimeout(settingsTimer);
  const d = db();
  if (!d) { writeLS(); return; }
  try { const t = d.transaction('meta', 'readwrite'); t.objectStore('meta').put({ key: META_SETTINGS, value: settings, updatedAt: settings.updatedAt }); await txDone(t); } catch (e) { /* noop */ }
}

/* ------------------------------ 備份 ------------------------------ */
export function exportPlanner() {
  return { version: PLANNER_DATA_VERSION, plans: allPlans().map(p => ({ ...p })), days: [...days.values()].map(r => ({ ...r })), settings: { ...settings }, migration: getMigration() };
}
export function parsePlanner(obj) {
  if (obj === undefined || obj === null) return { present: false, plans: [], days: [], settings: null, invalid: 0 };
  if (typeof obj !== 'object' || Array.isArray(obj)) return { present: true, plans: [], days: [], settings: null, invalid: 1 };
  let invalid = 0;
  const ps = (Array.isArray(obj.plans) ? obj.plans : []).map(p => { const c = sanitizePlan(p); if (!c) invalid++; return c; }).filter(Boolean);
  const ds = (Array.isArray(obj.days) ? obj.days : []).map(r => { const c = sanitizeDay(r); if (!c) invalid++; return c; }).filter(Boolean);
  return { present: true, plans: ps, days: ds, settings: obj.settings ? sanitizeSettings(obj.settings) : null, invalid };
}
/*
  mode：merge（同一計畫保留修訂號較新的版本；同一天的快照合併，完成量不重複累加）
        replace（先清除目前所有計畫，再匯入檔案內容；檔案沒有學習計畫時保留目前計畫）
*/
export async function applyPlannerImport(p, mode) {
  if (!p || !p.present) return { plans: 0, days: 0 };
  if (mode === 'replace') {
    const d = db();
    if (d) {
      const t = d.transaction([PLAN_STORE, 'meta'], 'readwrite');
      t.objectStore(PLAN_STORE).clear();
      const ms = t.objectStore('meta');
      const keys = await req2p(ms.getAllKeys());
      (keys || []).forEach(k => { if (typeof k === 'string' && k.startsWith(DAY_PREFIX)) ms.delete(k); });
      await txDone(t);
    }
    plans.clear(); days.clear();
  }
  let np = 0, nd = 0;
  p.plans.forEach(x => {
    const c = plans.get(x.id);
    if (!c || x.rev > c.rev || (x.rev === c.rev && x.updatedAt > c.updatedAt)) { plans.set(x.id, x); np++; }
  });
  p.days.forEach(r => { const c = days.get(r.key); const m = mergeDay(c, r); if (!c || JSON.stringify(m) !== JSON.stringify(c)) { days.set(r.key, m); nd++; } });
  if (p.settings && (mode === 'replace' || !settings.primaryId)) settings = { ...p.settings, updatedAt: Date.now() };
  if (settings.primaryId && !plans.has(settings.primaryId)) settings.primaryId = null;
  await writeAll();
  notify({ type: 'import' });
  broadcast('import');
  return { plans: np, days: nd };
}
export async function clearAll() {
  const d = db();
  if (d) {
    try {
      const t = d.transaction([PLAN_STORE, 'meta'], 'readwrite');
      t.objectStore(PLAN_STORE).clear();
      const ms = t.objectStore('meta');
      const keys = await req2p(ms.getAllKeys());
      (keys || []).forEach(k => { if (typeof k === 'string' && (k.startsWith(DAY_PREFIX) || k === META_SETTINGS)) ms.delete(k); });
      await txDone(t);
    } catch (e) { console.error(e); }
  }
  plans.clear(); days.clear(); settings = defaultSettings();
  try { localStorage.removeItem(LS_PLANNER); } catch (e) { /* noop */ }
  notify({ type: 'clear' });
  broadcast('clear');
}
export function counts() { return { plans: plans.size, days: days.size }; }
