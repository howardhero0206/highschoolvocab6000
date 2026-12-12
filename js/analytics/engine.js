/* ==========================================================================
   學習分析引擎（Phase 7）：把字庫、學習紀錄（store／srs／qstore／planner）與分析計算接在一起
   - 不另外記錄學生做了什麼；所有統計都由既有紀錄即時推算，因此備份匯入、復原、刪除計畫、多分頁都會自動反映。
   - 快取：任何紀錄變更時「資料版本號」加一，快取全部失效；下一次開啟分析頁（或首頁摘要）時才重新計算一次，
     不會在每次評價時重算全部歷史。同一版本、同一篩選條件的結果直接取用快取。
   - 每日熟悉度快照：熟悉度變更後 2.5 秒（或離開頁面時）記錄今天的熟悉度（見 astore.js）。
   - 引擎只寫入 analytics* 快照；不會寫入熟悉度、作答紀錄、測驗結果、學習計畫或 FSRS 排程。
   ========================================================================== */
import * as store from '../store.js';
import * as srs from '../srs/engine.js';
import * as qstore from '../quiz/qstore.js';
import * as planner from '../planner/engine.js';
import * as P from '../planner/pstore.js';
import * as A from './astore.js';
import { buildDims, buildFacts, scopeOf } from './facts.js';
import { dayIndex, dayKey, indexOfDayKey, MINUTE } from '../srs/time.js';

export const SNAP_DELAY = 2500;
let data = null, dims = null;
let ready = false;
let version = 0;
let factsCache = null, factsV = -1;
const memo = new Map();
let snapTimer = null, dayTimer = null, lastToday = null;
let snapIdx = null, snapIdxV = -1;
let snapV = 0;
const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify(evt) { listeners.forEach(fn => { try { fn(evt); } catch (e) { console.error(e); } }); }
export function isReady() { return ready; }
export function getData() { return data; }
export function getDims() { return dims; }
export function getVersion() { return version; }

function bump() { version++; memo.clear(); }
/* 同一資料版本、同一天、同一組參數只計算一次 */
export function memoize(key, fn) {
  const k = `${version}|${snapV}|${dayIndex(Date.now())}|${key}`;
  if (memo.has(k)) return memo.get(k);
  const v = fn();
  if (memo.size > 300) memo.clear();
  memo.set(k, v);
  return v;
}
export function facts() {
  if (factsCache && factsV === version) return factsCache;
  factsCache = buildFacts({ logs: srs.getLogs(), results: qstore.allResults(), attempts: qstore.allAttempts(), senseRecs: store.allSenseRecs() });
  factsV = version;
  return factsCache;
}
export const level = sid => store.getSenseLevel(sid) || 0;
export function scope(filters = {}) {
  let planSet = null;
  if (filters.plan) {
    const p = P.getPlan(filters.plan);
    if (p) planSet = new Set(p.senseIds);
  }
  return memoize('scope:' + JSON.stringify([filters.years, filters.parts, filters.pos, filters.kinds, filters.plan]), () => scopeOf(dims, filters, planSet));
}

/* ------------------------------ 每日熟悉度快照 ------------------------------ */
export function levelsString() {
  let s = '';
  for (const sid of dims.order) s += String(level(sid));
  return s;
}
export async function snapNow(now = Date.now()) {
  clearTimeout(snapTimer); snapTimer = null;
  if (!ready || !A.isReady()) return false;
  const lv = levelsString();
  // 從未學習（全部為「尚未學習」）而且沒有任何快照：全新瀏覽器不寫入任何資料
  if (!/[1-4]/.test(lv) && !A.counts().days) return false;
  const ok = await A.putToday(dayKey(now), { hash: dims.orderHash, ids: dims.order }, lv, now);
  return ok;
}
function scheduleSnap() { clearTimeout(snapTimer); snapTimer = setTimeout(() => { snapNow().catch(e => console.error(e)); }, SNAP_DELAY); }
export function flush() { if (snapTimer) snapNow().catch(() => {}); }

/* 某一天（日序號）的熟悉度快照：當天沒有快照時沿用之前最近的一天；在第一筆快照之前回傳 null（資料不足） */
function snapIndex() {
  if (snapIdx && snapIdxV === snapV) return snapIdx;
  snapIdx = A.allDays().map(s => ({ d: indexOfDayKey(s.day), s }));
  snapIdxV = snapV;
  return snapIdx;
}
export function snapshotAt(day) {
  const idx = snapIndex();
  let lo = 0, hi = idx.length - 1, best = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (idx[m].d <= day) { best = idx[m]; lo = m + 1; } else hi = m - 1; }
  if (!best) return null;
  return { ...best.s, ids: A.getOrder(best.s.order), exact: best.d === day, snapDay: best.d };
}
export function firstSnapshotDay() { const idx = snapIndex(); return idx.length ? idx[0].d : null; }
export function snapshotCount() { return snapIndex().length; }

/* ------------------------------ 初始化與監聽 ------------------------------ */
export async function init(d) {
  data = d;
  dims = buildDims(d);
  try { await A.init(); } catch (e) { console.error('[analytics] store init failed', e); }
  ready = true;
  lastToday = dayIndex(Date.now());
  try { await snapNow(); } catch (e) { console.error(e); }
  store.subscribe(evt => {
    if (evt.type === 'saved' || evt.type === 'error') return;
    bump();
    scheduleSnap();
    notify({ type: 'update', reason: 'store' });
  });
  srs.subscribe(evt => { bump(); notify({ type: 'update', reason: 'srs:' + evt.type }); });
  qstore.subscribe(evt => { if (['reports', 'draft', 'draft-external', 'banks'].includes(evt.type)) return; bump(); notify({ type: 'update', reason: 'quiz' }); });
  P.subscribe(evt => { if (evt.type === 'days' || evt.type === 'settings') return; bump(); notify({ type: 'update', reason: 'plans' }); });
  planner.subscribe(evt => { if (evt.type === 'day') { bump(); notify({ type: 'update', reason: 'day' }); } });
  A.subscribe(evt => { if (evt.type === 'ready') return; snapV++; memo.clear(); if (evt.type !== 'days') notify({ type: 'update', reason: 'analytics:' + evt.type }); });
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
    else if (dayIndex(Date.now()) !== lastToday) { lastToday = dayIndex(Date.now()); bump(); snapNow().catch(() => {}); notify({ type: 'update', reason: 'day' }); }
  });
  /* 跨日（臺灣時間午夜）：開始新的一天，昨天的快照從此不再改寫 */
  dayTimer = setInterval(() => {
    const t = dayIndex(Date.now());
    if (t !== lastToday) { lastToday = t; bump(); snapNow().catch(() => {}); notify({ type: 'update', reason: 'day' }); }
  }, MINUTE / 2);
  notify({ type: 'ready' });
  return true;
}
export { A as astore };
