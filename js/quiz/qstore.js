/* ==========================================================================
   Phase 5 自我測驗：測驗資料儲存(沿用既有 IndexedDB 資料庫，不升級版本)
   - IndexedDB `vocab6000-lab`(v1)：
       quizResults(Phase 2 預留)：每題、每個受測字義一筆作答結果，resultId＝`${attemptId}-${題號}`(配對題再加 -組號)。
       meta：quizAttempt:<attemptId>(測驗歷史，含當時的題目快照)、quizDraft(未交卷的測驗)、
             quizNotes(錯題本：錯誤原因、筆記、已改善標記)、quizLists(測驗複習清單)、
             quizBanks(本機教師題庫)、quizReviews(本機審查決定)、quizReports(題目問題回報)。
   - localStorage：vocab6000Lab.quiz.draft.v1(未交卷測驗的即時備份與分頁擁有者)；
     無法使用 IndexedDB 時改存 vocab6000Lab.quiz.data.v1(保留最近 40 次測驗、6,000 筆作答)。
   - 防止重複計分：作答結果與測驗都以穩定 ID 為鍵；交卷在同一個交易內先確認尚未交卷才寫入，
     重複交卷、重新整理、多分頁同時交卷都不會產生第二筆；備份合併同樣以 ID 去除重複。
   - 不會讀寫 senseStates(熟悉度)、reviewStates(排程)或 reviewLogs(單字卡／智慧複習紀錄)。
   ========================================================================== */
import { ENTRY_RE, SENSE_RE, TARGET_RE, isEntryId, isSenseId } from '../ids.js';
import { getDB, getStatus, lsGet, lsSet, LS_PREFIX } from '../store.js';

export const RESULT_STORE = 'quizResults';
export const LS_DRAFT = LS_PREFIX + 'quiz.draft.v1';
export const LS_DATA = LS_PREFIX + 'quiz.data.v1';
export const META_DRAFT = 'quizDraft';
export const META_NOTES = 'quizNotes';
export const META_LISTS = 'quizLists';
export const META_BANKS = 'quizBanks';
export const META_REVIEWS = 'quizReviews';
export const META_REPORTS = 'quizReports';
export const ATTEMPT_PREFIX = 'quizAttempt:';
export const QUIZ_DATA_VERSION = 1;
export const RESULT_VERSION = 1;
export const OWNER_TTL = 30000;
/* 分頁 ID：同一個分頁重新整理後沿用(sessionStorage)，新開或複製的分頁會取得新的 ID */
export const TAB_ID = (() => {
  const KEY = LS_PREFIX + 'quiz.tab.v1';
  const fresh = 'QT' + Math.random().toString(36).slice(2, 10);
  try {
    const nav = performance.getEntriesByType ? performance.getEntriesByType('navigation')[0] : null;
    const old = nav && nav.type === 'reload' ? sessionStorage.getItem(KEY) : null;
    const id = old || fresh;
    sessionStorage.setItem(KEY, id);
    return id;
  } catch (e) { return fresh; }
})();
const LS_MAX_ATTEMPTS = 40, LS_MAX_RESULTS = 6000;
const ID_RE = /^[A-Za-z0-9._:-]{3,100}$/;
const CHANNEL = 'vocab6000-lab-quiz';

const attempts = new Map();
const results = new Map();
// (sortedResults 宣告於 allResults 旁)
let notes = {};
let lists = [];
let banks = [];
let reviews = {};
let reports = [];
let ready = false;
let channel = null;
const listeners = new Set();

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify(evt) { listeners.forEach(fn => { try { fn(evt); } catch (e) { console.error(e); } }); }
function broadcast(type) { try { if (channel) channel.postMessage({ type, from: TAB_ID }); } catch (e) { /* noop */ } }
const db = () => getDB();
function useLSOnly() { return !db(); }

export function newId(prefix = 'Q') { return prefix + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 7).toUpperCase(); }

/* ------------------------------ 正規化 ------------------------------ */
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : null);
export function cleanResult(r) {
  if (!r || typeof r !== 'object') return null;
  if (typeof r.resultId !== 'string' || !ID_RE.test(r.resultId)) return null;
  if (typeof r.senseId !== 'string' || !SENSE_RE.test(r.senseId)) return null;
  if (typeof r.attemptId !== 'string' || !ID_RE.test(r.attemptId)) return null;
  const at = num(r.at);
  if (!at || at <= 0) return null;
  const outcome = ['correct', 'wrong', 'unanswered'].includes(r.outcome) ? r.outcome : (r.correct ? 'correct' : 'wrong');
  return {
    resultId: r.resultId, v: RESULT_VERSION, at, attemptId: r.attemptId,
    qIndex: Number.isInteger(r.qIndex) ? r.qIndex : null, pair: Number.isInteger(r.pair) ? r.pair : null,
    questionId: str(r.questionId, 120), type: str(r.type, 30),
    senseId: r.senseId, entryId: typeof r.entryId === 'string' && isEntryId(r.entryId) ? r.entryId : null,
    correct: outcome === 'correct', outcome,
    answer: str(r.answer, 200), correctAnswer: str(r.correctAnswer, 200), chosenSenseId: typeof r.chosenSenseId === 'string' && SENSE_RE.test(r.chosenSenseId) ? r.chosenSenseId : null,
    verdict: str(r.verdict, 20), autoReason: str(r.autoReason, 20),
    mode: r.mode === 'exam' ? 'exam' : 'practice', quizMode: str(r.quizMode, 20),
    elapsedMs: num(r.elapsedMs) != null ? Math.max(0, Math.min(3600000, Math.round(num(r.elapsedMs)))) : null,
    source: str(r.source, 30),
  };
}
export function cleanAttempt(a) {
  if (!a || typeof a !== 'object' || typeof a.attemptId !== 'string' || !ID_RE.test(a.attemptId)) return null;
  if (!Array.isArray(a.questions) || !Array.isArray(a.answers)) return null;
  if (!['submitted', 'abandoned'].includes(a.status)) return null;
  return a;
}
function cleanNote(n) {
  if (!n || typeof n !== 'object') return null;
  const reasons = Array.isArray(n.reasons) ? [...new Set(n.reasons.filter(x => typeof x === 'string' && x.length < 20))].slice(0, 11) : [];
  return {
    reasons, note: typeof n.note === 'string' ? n.note.slice(0, 2000) : '',
    improvedAt: num(n.improvedAt), hidden: !!n.hidden, hiddenAt: num(n.hiddenAt),
    updatedAt: num(n.updatedAt) || 0,
  };
}

/* ------------------------------ IndexedDB ------------------------------ */
function req2p(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function txDone(t) { return new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted')); }); }
async function metaGet(key) {
  const d = db(); if (!d) return null;
  try { const r = await req2p(d.transaction('meta', 'readonly').objectStore('meta').get(key)); return r ? r.value : null; } catch (e) { return null; }
}
async function metaPut(key, value) {
  const d = db();
  if (!d) { saveLS(); return; }
  const t = d.transaction('meta', 'readwrite');
  t.objectStore('meta').put({ key, value, updatedAt: Date.now() });
  await txDone(t);
}
/* ---- Phase 3.2：作答結果讀取快取 (可重建；正式資料仍是 quizResults 每筆一個紀錄) ----
   作答結果很多時 (例如 10 萬筆)，IndexedDB 逐筆讀取要數秒。快取把全部結果壓成一個字串存在 meta，開機只讀一筆。
   - 任何寫入 quizResults 的交易都會同時刪除快取，快取的筆數也必須等於 quizResults 目前筆數，否則改為逐筆讀取並重建。
   - 只在記憶體內容確定與資料庫一致時重建 (逐筆讀取或本頁寫入成功之後；寫入失敗後停用到下次逐筆讀取)。
   - 快取寫入失敗 (例如容量不足) 不影響任何學習紀錄；備份、匯出、錯題本仍以正式紀錄為準。 */
const META_RCACHE = 'quizResultsCache';
const RCACHE_VERSION = 1;
const RCACHE_MIN = 2000;
const RFIELDS = ['resultId', 'at', 'attemptId', 'qIndex', 'pair', 'questionId', 'type', 'senseId', 'entryId', 'outcome', 'answer', 'correctAnswer', 'chosenSenseId', 'verdict', 'autoReason', 'mode', 'quizMode', 'elapsedMs', 'source'];
let memTrusted = false;
let cacheTimer = null;
export function packResults(list) { return JSON.stringify(list.map(r => RFIELDS.map(k => (r[k] === undefined ? null : r[k])))); }
export function unpackResults(json) {
  return JSON.parse(json).map(a => ({
    resultId: a[0], v: RESULT_VERSION, at: a[1], attemptId: a[2], qIndex: a[3], pair: a[4], questionId: a[5], type: a[6],
    senseId: a[7], entryId: a[8], correct: a[9] === 'correct', outcome: a[9],
    answer: a[10], correctAnswer: a[11], chosenSenseId: a[12], verdict: a[13], autoReason: a[14],
    mode: a[15], quizMode: a[16], elapsedMs: a[17], source: a[18],
  }));
}
function scheduleCache() {
  if (!memTrusted || results.size < RCACHE_MIN || !db()) return;
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => {
    const run = () => writeCache().catch(() => { /* 只是快取 */ });
    if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 10000 }); else run();
  }, 4000);
}
async function writeCache() {
  const d = db();
  if (!d || !memTrusted || results.size < RCACHE_MIN) return;
  const list = [...results.values()];
  const json = packResults(list);
  await new Promise((resolve, reject) => {
    const t = d.transaction([RESULT_STORE, 'meta'], 'readwrite');
    const c = t.objectStore(RESULT_STORE).count();
    c.onsuccess = () => {
      if (c.result !== list.length || !memTrusted) return;     // 其他分頁剛寫入：不寫快取，下次開機逐筆讀取
      t.objectStore('meta').put({ key: META_RCACHE, value: { v: RCACHE_VERSION, count: list.length, savedAt: Date.now(), json }, updatedAt: Date.now() });
    };
    t.oncomplete = () => resolve(); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error || new Error('aborted'));
  });
}
export function resultsCacheInfo() { return { trusted: memTrusted, min: RCACHE_MIN, version: RCACHE_VERSION }; }
async function loadIDB() {
  const d = db();
  const t = d.transaction([RESULT_STORE, 'meta'], 'readonly');
  const metas = await req2p(t.objectStore('meta').getAll());
  const count = await req2p(t.objectStore(RESULT_STORE).count());
  const cm = (metas || []).find(m => m && m.key === META_RCACHE);
  const cv = cm && cm.value;
  let fromCache = false;
  if (cv && cv.v === RCACHE_VERSION && cv.count === count && typeof cv.json === 'string') {
    try { const list = unpackResults(cv.json); if (list.length === count) { list.forEach(r => results.set(r.resultId, r)); fromCache = true; } } catch (e) { results.clear(); }
  }
  if (!fromCache) {
    const rs = await req2p(t.objectStore(RESULT_STORE).getAll());
    (rs || []).map(cleanResult).filter(Boolean).forEach(r => results.set(r.resultId, r));
  }
  sortedResults = null;
  memTrusted = true;
  if (!fromCache) scheduleCache();
  (metas || []).forEach(m => {
    if (!m || typeof m.key !== 'string' || m.key === META_RCACHE) return;
    if (m.key.startsWith(ATTEMPT_PREFIX)) { const a = cleanAttempt(m.value); if (a) attempts.set(a.attemptId, a); }
    else if (m.key === META_NOTES && m.value && typeof m.value === 'object') notes = m.value;
    else if (m.key === META_LISTS && Array.isArray(m.value)) lists = m.value;
    else if (m.key === META_BANKS && Array.isArray(m.value)) banks = m.value;
    else if (m.key === META_REVIEWS && m.value && typeof m.value === 'object') reviews = m.value;
    else if (m.key === META_REPORTS && Array.isArray(m.value)) reports = m.value;
  });
}

/* ------------------------------ localStorage(無 IndexedDB 時) ------------------------------ */
function loadLS() {
  const d = lsGet(LS_DATA, null);
  if (!d || typeof d !== 'object') return;
  (d.attempts || []).map(cleanAttempt).filter(Boolean).forEach(a => attempts.set(a.attemptId, a));
  (d.results || []).map(cleanResult).filter(Boolean).forEach(r => results.set(r.resultId, r)); sortedResults = null;
  if (d.notes && typeof d.notes === 'object') notes = d.notes;
  if (Array.isArray(d.lists)) lists = d.lists;
  if (Array.isArray(d.banks)) banks = d.banks;
  if (d.reviews && typeof d.reviews === 'object') reviews = d.reviews;
  if (Array.isArray(d.reports)) reports = d.reports;
}
function saveLS() {
  if (!useLSOnly() || !getStatus().ls) return;
  const as = [...attempts.values()].sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0)).slice(0, LS_MAX_ATTEMPTS);
  const rs = [...results.values()].sort((a, b) => b.at - a.at).slice(0, LS_MAX_RESULTS);
  lsSet(LS_DATA, { v: QUIZ_DATA_VERSION, attempts: as, results: rs, notes, lists, banks, reviews, reports });
}

/* ------------------------------ 初始化與同步 ------------------------------ */
export async function init() {
  attempts.clear(); results.clear(); notes = {}; lists = []; banks = []; reviews = {}; reports = []; sortedResults = null;
  if (db()) { try { await loadIDB(); } catch (e) { console.error('[quiz] load failed', e); } }
  // 曾在無法使用 IndexedDB 時存在 localStorage 的資料一併讀入(以 ID 去重)
  const before = attempts.size + results.size;
  loadLS();
  if (db() && attempts.size + results.size > before) {
    try { await writeAll(); try { localStorage.removeItem(LS_DATA); } catch (e) { /* noop */ } } catch (e) { /* 保留 localStorage */ }
  }
  if (!channel) {
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel(CHANNEL);
        channel.onmessage = ev => { if (ev.data && ev.data.from !== TAB_ID) reload(ev.data.type); };
      }
    } catch (e) { channel = null; }
    window.addEventListener('storage', ev => { if (ev.key === LS_DRAFT) notify({ type: 'draft-external' }); });
  }
  ready = true;
  notify({ type: 'ready' });
}
export function isReady() { return ready; }
async function reload(type) {
  attempts.clear(); results.clear(); sortedResults = null;
  if (db()) { try { await loadIDB(); } catch (e) { /* noop */ } }
  loadLS();
  notify({ type: 'external', reason: type });
}
async function writeAll() {
  const d = db(); if (!d) { saveLS(); return; }
  const t = d.transaction([RESULT_STORE, 'meta'], 'readwrite');
  const rs = t.objectStore(RESULT_STORE), ms = t.objectStore('meta');
  ms.delete(META_RCACHE);
  results.forEach(r => rs.put(r));
  attempts.forEach(a => ms.put({ key: ATTEMPT_PREFIX + a.attemptId, value: a, updatedAt: Date.now() }));
  ms.put({ key: META_NOTES, value: notes, updatedAt: Date.now() });
  ms.put({ key: META_LISTS, value: lists, updatedAt: Date.now() });
  ms.put({ key: META_BANKS, value: banks, updatedAt: Date.now() });
  ms.put({ key: META_REVIEWS, value: reviews, updatedAt: Date.now() });
  ms.put({ key: META_REPORTS, value: reports, updatedAt: Date.now() });
  try { await txDone(t); } catch (e) { memTrusted = false; throw e; }
  scheduleCache();
}

/* ------------------------------ 讀取 ------------------------------ */
export function allAttempts() { return [...attempts.values()].sort((a, b) => (b.submittedAt || b.updatedAt || 0) - (a.submittedAt || a.updatedAt || 0)); }
export function getAttempt(id) { return attempts.get(id) || null; }
/* Phase 3.2：排序後的作答紀錄以可重建的快取保存 (紀錄有任何變動即清除)，避免每次顯示頁面都重新排序全部歷史紀錄。
   回傳的陣列由多個頁面共用，呼叫端不可修改 (目前全部只做 filter／map／forEach)。 */
let sortedResults = null;
export function allResults() {
  if (!sortedResults) sortedResults = Object.freeze([...results.values()].sort((a, b) => a.at - b.at || (a.qIndex || 0) - (b.qIndex || 0)));
  return sortedResults;
}
export function resultsFor(senseId) { return allResults().filter(r => r.senseId === senseId); }
export function getNotes() { return { ...notes }; }
export function getNote(senseId) { return cleanNote(notes[senseId]) || cleanNote({}); }
export function getLists() { return lists.slice(); }
export function getBanks() { return banks.slice(); }
export function getReviews() { return { ...reviews }; }
export function reviewCount() { let n = 0; for (const k in reviews) if (Object.prototype.hasOwnProperty.call(reviews, k)) n++; return n; }
export function getReports() { return reports.slice(); }
export function counts() { return { attempts: attempts.size, results: results.size, notes: Object.keys(notes).length, lists: lists.length, banks: banks.length, reports: reports.length }; }

/* ------------------------------ 交卷(防重複) ------------------------------ */
/*
  一次寫入測驗與全部作答結果。已交卷(同一個 attemptId 已存在且為 submitted)→ 回傳 { ok:false, reason:'already-submitted' }，不寫入任何資料。
*/
export async function submitAttempt(attempt, resultList) {
  const a = cleanAttempt(attempt);
  if (!a) return { ok: false, reason: 'invalid' };
  const rs = (resultList || []).map(cleanResult).filter(Boolean);
  const existing = attempts.get(a.attemptId);
  if (existing && existing.status === 'submitted') return { ok: false, reason: 'already-submitted', attempt: existing };
  const d = db();
  if (d) {
    try {
      await new Promise((resolve, reject) => {
        const t = d.transaction([RESULT_STORE, 'meta'], 'readwrite');
        const ms = t.objectStore('meta'), rstore = t.objectStore(RESULT_STORE);
        let aborted = false;
        const g = ms.get(ATTEMPT_PREFIX + a.attemptId);
        g.onsuccess = () => {
          const cur = g.result && g.result.value;
          if (cur && cur.status === 'submitted') { aborted = true; t.abort(); return; }
          ms.put({ key: ATTEMPT_PREFIX + a.attemptId, value: a, updatedAt: Date.now() });
          ms.delete(META_RCACHE);
          rs.forEach(r => rstore.put(r));
          const dg = ms.get(META_DRAFT);
          dg.onsuccess = () => { const dv = dg.result && dg.result.value; if (dv && dv.attemptId === a.attemptId) ms.delete(META_DRAFT); };
        };
        t.oncomplete = () => resolve();
        t.onabort = () => (aborted ? reject(Object.assign(new Error('already-submitted'), { code: 'already-submitted' })) : reject(t.error || new Error('aborted')));
        t.onerror = () => { if (!aborted) reject(t.error); };
      });
    } catch (e) {
      if (e && e.code === 'already-submitted') { await reload('submit'); return { ok: false, reason: 'already-submitted', attempt: attempts.get(a.attemptId) || null }; }
      console.error('[quiz] submit failed', e);
      memTrusted = false;
      if (!getStatus().ls) return { ok: false, reason: 'storage' };
    }
  }
  attempts.set(a.attemptId, a);
  rs.forEach(r => results.set(r.resultId, r)); sortedResults = null;
  saveLS();
  const dr = peekDraft();
  if (dr && dr.attemptId === a.attemptId) clearDraftLS();
  scheduleCache();
  notify({ type: 'submit', attemptId: a.attemptId });
  broadcast('submit');
  return { ok: true, attempt: a, results: rs.length };
}

export async function deleteAttempt(id) {
  const a = attempts.get(id);
  if (!a) return 0;
  const rids = [...results.values()].filter(r => r.attemptId === id).map(r => r.resultId);
  const d = db();
  if (d) {
    const t = d.transaction([RESULT_STORE, 'meta'], 'readwrite');
    t.objectStore('meta').delete(ATTEMPT_PREFIX + id);
    t.objectStore('meta').delete(META_RCACHE);
    rids.forEach(r => t.objectStore(RESULT_STORE).delete(r));
    try { await txDone(t); } catch (e) { memTrusted = false; throw e; }
  }
  attempts.delete(id); rids.forEach(r => results.delete(r)); sortedResults = null;
  scheduleCache();
  saveLS();
  notify({ type: 'delete', attemptId: id }); broadcast('delete');
  return rids.length;
}

/* ------------------------------ 錯題本附註、清單、題庫 ------------------------------ */
export async function updateNotes(patchMap) {
  const now = Date.now();
  Object.entries(patchMap || {}).forEach(([sid, patch]) => {
    if (!SENSE_RE.test(sid)) return;
    const cur = cleanNote(notes[sid]) || cleanNote({});
    notes[sid] = cleanNote({ ...cur, ...patch, updatedAt: now });
  });
  await metaPut(META_NOTES, notes);
  notify({ type: 'notes' }); broadcast('notes');
}
export async function saveList(list) {
  const i = lists.findIndex(l => l.id === list.id);
  const rec = { ...list, updatedAt: Date.now() };
  if (i >= 0) lists[i] = rec; else lists.push(rec);
  await metaPut(META_LISTS, lists);
  notify({ type: 'lists' }); broadcast('lists');
  return rec;
}
export async function deleteList(id) {
  lists = lists.filter(l => l.id !== id);
  await metaPut(META_LISTS, lists);
  notify({ type: 'lists' }); broadcast('lists');
}
export async function saveBank(bank) {
  const i = banks.findIndex(b => b.bankId === bank.bankId);
  const rec = { ...bank, updatedAt: Date.now() };
  if (i >= 0) banks[i] = rec; else banks.push(rec);
  await metaPut(META_BANKS, banks);
  notify({ type: 'banks' }); broadcast('banks');
  return rec;
}
export async function deleteBank(id) {
  banks = banks.filter(b => b.bankId !== id);
  await metaPut(META_BANKS, banks);
  notify({ type: 'banks' }); broadcast('banks');
}
export async function setReview(questionId, decision) {
  if (!decision) delete reviews[questionId];
  else reviews[questionId] = { ...decision, reviewedAt: decision.reviewedAt || Date.now() };
  await metaPut(META_REVIEWS, reviews);
  notify({ type: 'reviews' }); broadcast('reviews');
}
export async function addReport(rep) {
  const rec = { id: newId('P'), at: Date.now(), ...rep };
  reports.push(rec);
  if (reports.length > 500) reports = reports.slice(-500);
  await metaPut(META_REPORTS, reports);
  notify({ type: 'reports' });
  return rec;
}
export async function removeReport(id) {
  reports = reports.filter(r => r.id !== id);
  await metaPut(META_REPORTS, reports);
  notify({ type: 'reports' });
}

/* ------------------------------ 未交卷的測驗(草稿) ------------------------------ */
export function peekDraft() {
  const d = lsGet(LS_DRAFT, null);
  return d && typeof d === 'object' && typeof d.attemptId === 'string' && Array.isArray(d.questions) ? d : null;
}
export async function loadDraft() {
  const ls = peekDraft();
  const idb = await metaGet(META_DRAFT);
  const pick = [ls, idb].filter(x => x && typeof x.attemptId === 'string' && Array.isArray(x.questions)).sort((a, b) => (b.rev || 0) - (a.rev || 0))[0] || null;
  if (pick && attempts.get(pick.attemptId) && attempts.get(pick.attemptId).status === 'submitted') { await clearDraft(); return null; }
  if (pick && (!ls || (ls.rev || 0) < (pick.rev || 0))) lsSet(LS_DRAFT, pick);
  return pick;
}
let idbDraftTimer = null;
/* 儲存草稿：先寫 localStorage(同步)，再延遲寫入 IndexedDB。回傳 false 表示另一個分頁已接手 */
export function saveDraft(draft, { force = false } = {}) {
  const cur = peekDraft();
  if (!force && cur && cur.attemptId === draft.attemptId && cur.owner && cur.owner !== TAB_ID && (cur.rev || 0) > (draft.rev || 0)) return false;
  draft.rev = Math.max(draft.rev || 0, cur && cur.attemptId === draft.attemptId ? (cur.rev || 0) : 0) + 1;
  draft.owner = TAB_ID; draft.ownerAt = Date.now(); draft.updatedAt = Date.now();
  lsSet(LS_DRAFT, draft);
  clearTimeout(idbDraftTimer);
  idbDraftTimer = setTimeout(() => { if (db()) metaPut(META_DRAFT, draft).catch(() => {}); }, 300);
  return true;
}
export function flushDraft() {
  const d = peekDraft();
  clearTimeout(idbDraftTimer);
  if (d && db()) metaPut(META_DRAFT, d).catch(() => {});
}
function clearDraftLS() { try { localStorage.removeItem(LS_DRAFT); } catch (e) { /* noop */ } }
export async function clearDraft() {
  clearTimeout(idbDraftTimer);
  clearDraftLS();
  if (db()) { try { const t = db().transaction('meta', 'readwrite'); t.objectStore('meta').delete(META_DRAFT); await txDone(t); } catch (e) { /* noop */ } }
  notify({ type: 'draft' });
}
export function ownedElsewhere(d, now = Date.now()) { return !!(d && d.owner && d.owner !== TAB_ID && now - (d.ownerAt || 0) < OWNER_TTL); }
/* 離開頁面(重新整理、關閉、切到其他頁面)時釋放擁有權，讓同一個分頁重新整理後或其他分頁可以立即接手 */
export function release() {
  const d = peekDraft();
  if (!d || d.owner !== TAB_ID) return;
  d.ownerAt = 0;
  lsSet(LS_DRAFT, d);
}
export function heartbeat() {
  const d = peekDraft();
  if (!d || d.owner !== TAB_ID) return false;
  d.ownerAt = Date.now();
  lsSet(LS_DRAFT, d);
  return true;
}

/* ------------------------------ 備份 ------------------------------ */
export function exportQuiz(draft) {
  return {
    version: QUIZ_DATA_VERSION,
    attempts: allAttempts(),
    results: allResults(),
    notes: { ...notes },
    lists: lists.slice(),
    banks: banks.slice(),
    reviews: { ...reviews },
    reports: reports.slice(),
    draft: draft || peekDraft() || null,
  };
}
export function parseQuiz(obj) {
  if (obj === undefined || obj === null) return { present: false, attempts: [], results: [], invalid: 0 };
  if (typeof obj !== 'object' || Array.isArray(obj)) return { present: true, attempts: [], results: [], invalid: 1 };
  let invalid = 0;
  const as = (Array.isArray(obj.attempts) ? obj.attempts : []).map(a => { const c = cleanAttempt(a); if (!c) invalid++; return c; }).filter(Boolean);
  const rs = (Array.isArray(obj.results) ? obj.results : []).map(r => { const c = cleanResult(r); if (!c) invalid++; return c; }).filter(Boolean);
  const ns = {};
  if (obj.notes && typeof obj.notes === 'object') Object.entries(obj.notes).forEach(([k, v]) => { if (SENSE_RE.test(k)) { const c = cleanNote(v); if (c) ns[k] = c; } });
  return {
    present: true, version: obj.version || 1, attempts: as, results: rs, notes: ns,
    lists: Array.isArray(obj.lists) ? obj.lists.filter(l => l && typeof l.id === 'string' && Array.isArray(l.senseIds)) : [],
    banks: Array.isArray(obj.banks) ? obj.banks.filter(b => b && typeof b.bankId === 'string' && Array.isArray(b.questions)) : [],
    reviews: obj.reviews && typeof obj.reviews === 'object' ? obj.reviews : {},
    reports: Array.isArray(obj.reports) ? obj.reports.filter(r => r && typeof r.id === 'string') : [],
    draft: obj.draft && typeof obj.draft === 'object' && typeof obj.draft.attemptId === 'string' && Array.isArray(obj.draft.questions) ? obj.draft : null,
    invalid,
  };
}
/* mode：merge(以 ID 合併、不重複累加)或 replace(先清除測驗資料再匯入) */
export async function applyQuizImport(p, mode) {
  if (!p || !p.present) return { attempts: 0, results: 0 };
  if (mode === 'replace') { attempts.clear(); results.clear(); notes = {}; lists = []; reports = []; } sortedResults = null;
  let na = 0, nr = 0;
  p.attempts.forEach(a => {
    const cur = attempts.get(a.attemptId);
    if (!cur || (cur.status !== 'submitted' && a.status === 'submitted')) { attempts.set(a.attemptId, a); na++; }
  });
  p.results.forEach(r => { if (!results.has(r.resultId)) { results.set(r.resultId, r); nr++; } }); sortedResults = null;
  Object.entries(p.notes || {}).forEach(([k, v]) => { const c = cleanNote(notes[k]); if (!c || (v.updatedAt || 0) > (c.updatedAt || 0)) notes[k] = v; });
  (p.lists || []).forEach(l => { const i = lists.findIndex(x => x.id === l.id); if (i < 0) lists.push(l); else if ((l.updatedAt || 0) > (lists[i].updatedAt || 0)) lists[i] = l; });
  (p.banks || []).forEach(b => { const i = banks.findIndex(x => x.bankId === b.bankId); if (i < 0) banks.push(b); else if ((b.updatedAt || 0) > (banks[i].updatedAt || 0)) banks[i] = b; });
  Object.entries(p.reviews || {}).forEach(([k, v]) => { if (!reviews[k] || (v && (v.reviewedAt || 0) > (reviews[k].reviewedAt || 0))) reviews[k] = v; });
  (p.reports || []).forEach(r => { if (!reports.some(x => x.id === r.id)) reports.push(r); });
  if (mode === 'replace' && db()) {
    const t = db().transaction([RESULT_STORE, 'meta'], 'readwrite');
    t.objectStore(RESULT_STORE).clear();
    const ms = t.objectStore('meta');
    const keys = await req2p(ms.getAllKeys());
    (keys || []).forEach(k => { if (typeof k === 'string' && (k.startsWith(ATTEMPT_PREFIX) || k === META_DRAFT || k === META_RCACHE)) ms.delete(k); });
    await txDone(t);
    clearDraftLS();
  }
  await writeAll();
  saveLS();
  // 未交卷測驗：目前沒有進行中的測驗時才匯入
  if (p.draft && !peekDraft() && !(attempts.get(p.draft.attemptId) || {}).status) { lsSet(LS_DRAFT, { ...p.draft, owner: null, ownerAt: 0 }); if (db()) metaPut(META_DRAFT, p.draft).catch(() => {}); }
  notify({ type: 'import' }); broadcast('import');
  return { attempts: na, results: nr };
}
/* 清除測驗紀錄(歷史、作答、錯題本、清單、回報、未交卷測驗)；本機教師題庫與審查決定保留 */
export async function clearAll() {
  attempts.clear(); results.clear(); notes = {}; lists = []; reports = []; sortedResults = null;
  if (db()) {
    try {
      const t = db().transaction([RESULT_STORE, 'meta'], 'readwrite');
      t.objectStore(RESULT_STORE).clear();
      const ms = t.objectStore('meta');
      const keys = await req2p(ms.getAllKeys());
      (keys || []).forEach(k => { if (typeof k === 'string' && (k.startsWith(ATTEMPT_PREFIX) || [META_DRAFT, META_NOTES, META_LISTS, META_REPORTS, META_RCACHE].includes(k))) ms.delete(k); });
      await txDone(t);
    } catch (e) { console.error(e); memTrusted = false; }
  }
  clearDraftLS();
  try { localStorage.removeItem(LS_DATA); } catch (e) { /* noop */ }
  saveLS();
  notify({ type: 'clear' }); broadcast('clear');
}
