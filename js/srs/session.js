/* ==========================================================================
   智慧複習的本輪進度(Phase 4)
   - 主要：localStorage `vocab6000Lab.srs.session.v1`(每次操作後同步寫入，關閉網頁也不會遺失)
   - 備援：IndexedDB `meta` 資料表，鍵 `srsSession`；啟動時取 updatedAt 較新的一份
   - 內容：本輪範圍、卡片順序、目前位置、已完成與未完成卡片、各卡評價、開始時間、最近操作時間、有效學習時間、復原堆疊
   - 多分頁：進度記錄「目前操作的分頁」與心跳時間；另一個分頁要接手時需確認，原分頁會停止操作，避免互相覆蓋。
   另存考前衝刺計畫：localStorage `vocab6000Lab.srs.sprint.v1`。
   ========================================================================== */
import { ENTRY_RE, SENSE_RE, TARGET_RE, isEntryId, isSenseId } from '../ids.js';
import { getDB, lsGet, lsSet, LS_PREFIX } from '../store.js';

export const LS_SRS_SESSION = LS_PREFIX + 'srs.session.v1';
export const LS_SPRINT = LS_PREFIX + 'srs.sprint.v1';
export const META_SESSION = 'srsSession';
export const SESSION_VERSION = 1;
export const UNDO_MAX = 80;
export const IDLE_CAP = 120000;
export const OWNER_TTL = 30000; // 超過 30 秒沒有心跳，視為原分頁已關閉
export const TAB_ID = 'T' + Math.random().toString(36).slice(2, 10);

const KINDS = ['today', 'list', 'custom', 'sprint', 'retry', 'plan']; // Phase 6：plan＝由學習計畫的任務開始
const RESULT_KEYS = ['again', 'hard', 'good', 'easy', 'skip'];
const QUEUES = ['new', 'learning', 'review', 'relearning'];
const SID_RE = SENSE_RE;

function validCard(c) {
  return c && typeof c.u === 'string' && typeof c.sid === 'string' && SID_RE.test(c.sid) && typeof c.eid === 'string' && QUEUES.includes(c.q);
}
export function sanitizeSession(s) {
  if (!s || typeof s !== 'object' || s.v !== SESSION_VERSION || typeof s.id !== 'string' || !KINDS.includes(s.kind)) return null;
  if (!Array.isArray(s.cards) || !s.cards.every(validCard)) return null;
  const results = {};
  if (s.results && typeof s.results === 'object') {
    Object.keys(s.results).forEach(u => {
      const r = s.results[u];
      if (r && typeof r === 'object' && RESULT_KEYS.includes(r.r)) results[u] = r;
    });
  }
  return {
    ...s,
    status: s.status === 'finished' ? 'finished' : 'active',
    pos: Number.isInteger(s.pos) ? Math.max(0, Math.min(s.pos, s.cards.length)) : 0,
    results,
    stack: Array.isArray(s.stack) ? s.stack.slice(-UNDO_MAX) : [],
    activeMs: Number.isFinite(s.activeMs) ? s.activeMs : 0,
    seq: Number.isInteger(s.seq) ? s.seq : s.cards.length,
    label: typeof s.label === 'string' ? s.label.slice(0, 80) : '',
  };
}

export function newId(prefix = 'R') { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

export function create(kind, cards, extra = {}) {
  const now = Date.now();
  return {
    v: SESSION_VERSION, id: newId('R'), kind, label: extra.label || '', listKey: extra.listKey || null,
    sprintId: extra.sprintId || null, config: extra.config || null,
    planId: extra.planId || null, planTask: extra.planTask || null, practiceNotDue: !!extra.practiceNotDue,
    status: 'active', createdAt: now, startedAt: now, updatedAt: now, lastActionAt: now, lastTickAt: now, finishedAt: null,
    activeMs: 0, owner: TAB_ID, ownerAt: now,
    cards: cards.map((c, i) => ({ u: 'c' + (i + 1), sid: c.sid, eid: c.eid, q: c.q, rep: 0 })),
    pos: 0, results: {}, stack: [], seq: cards.length,
  };
}

/* ------------------------------ 讀寫 ------------------------------ */
let idbTimer = null;
let pendingIDB = undefined;
function idbPut(s) {
  const db = getDB();
  if (!db) return;
  pendingIDB = s;
  clearTimeout(idbTimer);
  idbTimer = setTimeout(flush, 150);
}
export function flush() {
  clearTimeout(idbTimer);
  if (pendingIDB === undefined) return;
  const s = pendingIDB;
  pendingIDB = undefined;
  const db = getDB();
  if (!db) return;
  try {
    const st = db.transaction('meta', 'readwrite').objectStore('meta');
    if (s) st.put({ key: META_SESSION, value: s, updatedAt: s.updatedAt }); else st.delete(META_SESSION);
  } catch (e) { /* noop */ }
}
function idbGet(key) {
  return new Promise(resolve => {
    const db = getDB();
    if (!db) { resolve(null); return; }
    try {
      const req = db.transaction('meta', 'readonly').objectStore('meta').get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}
export async function load() {
  const a = sanitizeSession(lsGet(LS_SRS_SESSION, null));
  const b = sanitizeSession(await idbGet(META_SESSION));
  const pick = !a ? b : !b ? a : (b.updatedAt > a.updatedAt ? b : a);
  if (pick && pick !== a) lsSet(LS_SRS_SESSION, pick);
  if (pick && pick !== b) idbPut(pick);
  return pick;
}
export function peek() { return sanitizeSession(lsGet(LS_SRS_SESSION, null)); }

/* 寫入前確認沒有被其他分頁接手；回傳 false 表示其他分頁正在操作這一輪(不覆蓋) */
export function save(s, opts = {}) {
  if (!s) return false;
  const disk = sanitizeSession(lsGet(LS_SRS_SESSION, null));
  if (!opts.force && disk && disk.id === s.id && disk.owner && disk.owner !== TAB_ID && disk.ownerAt > (s.ownerAt || 0)) return false;
  const now = Date.now();
  s.updatedAt = now;
  if (s.owner === TAB_ID) s.ownerAt = now;
  lsSet(LS_SRS_SESSION, s);
  idbPut(s);
  return true;
}
export function clear() {
  try { localStorage.removeItem(LS_SRS_SESSION); } catch (e) { /* noop */ }
  pendingIDB = null;
  flush();
}
export function ownedElsewhere(s, now = Date.now()) {
  return !!(s && s.status === 'active' && s.owner && s.owner !== TAB_ID && now - (s.ownerAt || 0) < OWNER_TTL);
}
export function takeOver(s) { s.owner = TAB_ID; s.ownerAt = Date.now(); return save(s, { force: true }); }

/* ------------------------------ 統計 ------------------------------ */
export function tally(s) {
  const t = { total: s.cards.length, again: 0, hard: 0, good: 0, easy: 0, skip: 0, rated: 0, handled: 0 };
  s.cards.forEach(c => {
    const r = s.results[c.u];
    if (!r) return;
    t[r.r]++;
    t.handled++;
    if (r.r !== 'skip') t.rated++;
  });
  t.remaining = t.total - t.handled;
  return t;
}
export function tick(s, lastInteractionAt, visible) {
  const now = Date.now();
  const last = s.lastTickAt || now;
  if (visible && now - (lastInteractionAt || 0) <= IDLE_CAP && now > last) s.activeMs += Math.min(now - last, IDLE_CAP);
  s.lastTickAt = now;
}

/* ------------------------------ 考前衝刺計畫 ------------------------------ */
export function sanitizeSprint(p) {
  if (!p || typeof p !== 'object' || p.v !== 1 || typeof p.id !== 'string' || !p.config || typeof p.config !== 'object') return null;
  const c = p.config;
  const arr = (v, ok) => (Array.isArray(v) ? [...new Set(v.filter(ok))] : []);
  return {
    v: 1, id: p.id, createdAt: Number(p.createdAt) || Date.now(), startDay: Number.isInteger(p.startDay) ? p.startDay : null,
    config: {
      days: Number.isInteger(c.days) && c.days >= 1 && c.days <= 400 ? c.days : 14,
      years: arr(c.years, x => Number.isInteger(x)),
      parts: arr(c.parts, x => typeof x === 'string' && x.length < 20),
      minutes: Number.isInteger(c.minutes) && c.minutes >= 5 && c.minutes <= 240 ? c.minutes : 30,
      kinds: c.kinds === 'original' ? 'original' : 'all',
      prioHighFreq: c.prioHighFreq !== false,
      prioWeak: c.prioWeak !== false,
    },
  };
}
export function loadSprint() { return sanitizeSprint(lsGet(LS_SPRINT, null)); }
export function saveSprint(p) { return lsSet(LS_SPRINT, p); }
export function clearSprint() { try { localStorage.removeItem(LS_SPRINT); } catch (e) { /* noop */ } }
