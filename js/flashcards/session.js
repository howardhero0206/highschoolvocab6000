/* ==========================================================================
   單字卡學習進度（Phase 3）：自動儲存本輪範圍、卡片順序、目前位置、各卡評價、時間與復原紀錄。
   - 主要：localStorage `gsatVocabLab.flashcards.session.v1`（同步寫入，重新整理或關閉前不會遺失）
   - 備援：IndexedDB `gsat-vocabulary-lab` → `meta` 資料表，鍵 `flashcardSession`
   - 啟動時兩邊以 updatedAt 較新者為準；任一邊遺失都能還原。
   ========================================================================== */
import { getDB, lsGet, LS_PREFIX } from '../store.js';

export const LS_SESSION = LS_PREFIX + 'flashcards.session.v1';
export const META_KEY = 'flashcardSession';
export const SESSION_VERSION = 1;
export const UNDO_MAX = 60;
export const IDLE_CAP = 120000; // 超過 2 分鐘沒有操作的時間不計入學習時間

const RESULT_KEYS = ['again', 'hard', 'good', 'skip'];

function validCard(c) {
  return c && typeof c.k === 'string' && (c.u === 's' || c.u === 'e') && typeof c.e === 'string'
    && Array.isArray(c.s) && c.s.length && c.s.every(x => typeof x === 'string') && typeof c.m === 'string';
}

/* 讀入時檢查結構；格式不符回傳 null（不會影響熟悉度等其他紀錄） */
export function sanitizeSession(s) {
  if (!s || typeof s !== 'object' || s.v !== SESSION_VERSION || typeof s.id !== 'string') return null;
  if (!Array.isArray(s.cards) || !s.cards.length || !s.cards.every(validCard)) return null;
  const n = s.cards.length;
  const results = Array.isArray(s.results) ? s.results.slice(0, n) : [];
  while (results.length < n) results.push(null);
  for (let i = 0; i < n; i++) {
    const r = results[i];
    if (r && (typeof r !== 'object' || !RESULT_KEYS.includes(r.r))) results[i] = null;
  }
  return {
    ...s,
    status: ['active', 'finished'].includes(s.status) ? s.status : 'active',
    pos: Number.isInteger(s.pos) ? Math.max(0, Math.min(s.pos, n)) : 0,
    results,
    stack: Array.isArray(s.stack) ? s.stack.slice(-UNDO_MAX) : [],
    favAdded: Array.isArray(s.favAdded) ? s.favAdded.filter(x => typeof x === 'string') : [],
    activeMs: Number.isFinite(s.activeMs) ? s.activeMs : 0,
    seq: Number.isInteger(s.seq) ? s.seq : 0,
    flips: Number.isInteger(s.flips) ? s.flips : 0,
  };
}

export function newId() {
  return 'S' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function create(config, cards, extra = {}) {
  const now = Date.now();
  return {
    v: SESSION_VERSION,
    id: newId(),
    status: 'active',
    createdAt: now,
    startedAt: now,
    updatedAt: now,
    lastTickAt: now,
    finishedAt: null,
    activeMs: 0,
    config,
    label: extra.label || '',
    origin: extra.origin || null,      // 重新練習時記錄來源（例：上一輪的不會卡片）
    cards,
    pos: 0,
    results: cards.map(() => null),
    stack: [],
    favAdded: [],
    seq: 0,
    flips: 0,
  };
}

/* ------------------------------ 讀寫 ------------------------------ */
let idbTimer = null;
let lastIDB = null;

function idbPut(session) {
  const db = getDB();
  if (!db) return;
  lastIDB = session;
  clearTimeout(idbTimer);
  idbTimer = setTimeout(() => {
    const s = lastIDB;
    lastIDB = null;
    try {
      const tx = db.transaction('meta', 'readwrite');
      const st = tx.objectStore('meta');
      if (s) st.put({ key: META_KEY, value: s, updatedAt: s.updatedAt });
      else st.delete(META_KEY);
    } catch (e) { /* noop */ }
  }, 120);
}
function idbGet() {
  return new Promise(resolve => {
    const db = getDB();
    if (!db) { resolve(null); return; }
    try {
      const req = db.transaction('meta', 'readonly').objectStore('meta').get(META_KEY);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}

/* 啟動時讀取：localStorage 與 IndexedDB 取較新的一份 */
export async function load() {
  const a = sanitizeSession(lsGet(LS_SESSION, null));
  const b = sanitizeSession(await idbGet());
  const pick = !a ? b : !b ? a : (b.updatedAt > a.updatedAt ? b : a);
  if (pick && pick !== a) writeLS(pick);
  if (pick && pick !== b) idbPut(pick);
  return pick;
}

function writeLS(s) {
  try { localStorage.setItem(LS_SESSION, JSON.stringify(s)); return true; }
  catch (e) { return false; }
}

export function save(session) {
  if (!session) return false;
  session.updatedAt = Date.now();
  const ok = writeLS(session);
  idbPut(session);
  return ok;
}
/* 立即把待寫入的 IndexedDB 備份送出（離開頁面時呼叫） */
export function flush() {
  if (!lastIDB) return;
  clearTimeout(idbTimer);
  const s = lastIDB;
  lastIDB = null;
  const db = getDB();
  if (!db) return;
  try { db.transaction('meta', 'readwrite').objectStore('meta').put({ key: META_KEY, value: s, updatedAt: s.updatedAt }); } catch (e) { /* noop */ }
}

export function clear() {
  try { localStorage.removeItem(LS_SESSION); } catch (e) { /* noop */ }
  lastIDB = null;
  clearTimeout(idbTimer);
  const db = getDB();
  if (db) { try { db.transaction('meta', 'readwrite').objectStore('meta').delete(META_KEY); } catch (e) { /* noop */ } }
}

/* 只讀取（不寫回），供學習總覽顯示「繼續上次練習」 */
export function peek() { return sanitizeSession(lsGet(LS_SESSION, null)); }

/* ------------------------------ 統計 ------------------------------ */
export function tally(session) {
  const t = { total: session.cards.length, again: 0, hard: 0, good: 0, skip: 0, rated: 0, handled: 0 };
  session.results.forEach(r => {
    if (!r) return;
    t[r.r]++;
    t.handled++;
    if (r.r !== 'skip') t.rated++;
  });
  t.remaining = t.total - t.handled;
  return t;
}

/* 學習時間：只計算畫面可見、且最近 2 分鐘內有操作的時間 */
export function tick(session, lastInteractionAt, visible) {
  const now = Date.now();
  const last = session.lastTickAt || now;
  if (visible && now - (lastInteractionAt || 0) <= IDLE_CAP && now > last) session.activeMs += Math.min(now - last, IDLE_CAP);
  session.lastTickAt = now;
}
