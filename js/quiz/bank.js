/* ==========================================================================
   自我測驗：題庫載入 (Vocabulary 6000 Lab：分級、分題型，依需要讀取)
   - data/quiz/index.json：每個字義可用題型 (位元遮罩) 及各級別題型清單；開啟測驗頁時讀取。
   - data/quiz/L{n}/<題型>.json：該級別已核准的題目 (authored 由 Howard 核准；derived 依已授權規則產生)。
     只有範圍包含該級別及題型時才下載。未核准或相依教材已修訂的題目不會出現在任何檔案中。
   - 本機教師題庫與本機審查決定 (qstore) 只影響這台裝置，不會修改網站上的公開題庫。
   ========================================================================== */
import { TYPE_BY_KEY, AUTO_TYPES } from './types.js';
import { isUsable } from './validate.js';
import * as qstore from './qstore.js';

export const INDEX_URL = 'data/quiz/index.json';
export const MANIFEST_URL = 'data/manifest.json';
const typeUrl = (n, t) => `data/quiz/L${n}/${t}.json`;

let index = null, manifest = null, mock = { questions: [] }, overrides = {};
let basePromise = null;
const typeCache = new Map();    // type → Map(senseId → question)；配對題為 Map(questionId → 固定 4 組的題目)
const typeLoading = new Map();

async function getJSON(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`http-${res.status} ${url}`);
  return res.json();
}

/* 讀取題庫索引 (各級別、各題型已核准題數；建置工具依資料計算) */
export function loadBase() {
  if (!basePromise) {
    basePromise = (async () => {
      const [ix, mf] = await Promise.all([getJSON(INDEX_URL), getJSON(MANIFEST_URL).catch(() => null)]);
      if (!ix || !ix.senses || !Array.isArray(ix.types)) throw new Error('invalid-index');
      index = ix; manifest = mf;
      // 學測詞彙模擬題沒有「每個字義一題」的索引位元可用 (測驗設定需要題目內容判斷難度及審查狀態)，
      // 有已核准題目時隨題庫索引一起載入 (Phase 2：試行 50 題，檔案很小)。
      if (levelsOf('gsat-mock').length) await fetchType('gsat-mock');
      return true;
    })().catch(e => { basePromise = null; throw e; });
  }
  return basePromise;
}
export function isBaseLoaded() { return !!index; }
/* 題庫概況 (教師頁使用)：依 index.counts 計算各題型已核准題數；公開題庫只含已核准題目，因此 pending 為 0 */
export function getManifest() {
  if (!index) return null;
  const types = {};
  (index.types || []).forEach(t => { types[t] = { label: (TYPE_BY_KEY[t] || {}).label || t, total: 0, usable: 0, pending: 0, validation: { warning: 0 } }; });
  Object.entries(index.counts || {}).forEach(([k, n]) => { const t = k.split('/')[1]; if (types[t]) { types[t].total += n; types[t].usable += n; } });
  return { types, site: manifest };
}
export function getOverrides() { return { ...overrides }; }
/* 某題型在哪些級別有已核准題目 */
function levelsOf(t) { return Object.entries((index && index.levels) || {}).filter(([, ts]) => ts.includes(t)).map(([n]) => Number(n)); }

/* 下載一種題型的所有級別檔案並建立查詢表 */
function fetchType(t) {
  if (typeCache.has(t)) return Promise.resolve();
  if (!typeLoading.has(t)) {
    typeLoading.set(t, Promise.all(levelsOf(t).map(n => getJSON(typeUrl(n, t)))).then(files => {
      const m = new Map();
      const all = [];
      files.forEach(j => (j.questions || []).forEach(q => {
        all.push(q);
        const key = t === 'matching' && Array.isArray(q.pairs) ? q.questionId : q.senseId;
        if (!m.has(key)) m.set(key, q);
      }));
      if (t === 'gsat-mock') mock = { bankId: 'gsat-mock', title: '學測詞彙模擬', questions: all };
      typeCache.set(t, m);
      typeLoading.delete(t);
    }).catch(e => { typeLoading.delete(t); throw e; }));
  }
  return typeLoading.get(t);
}
/* 依需要載入題型 (只下載有題目的級別檔案) */
export async function loadTypes(types) {
  await loadBase();
  const need = [...new Set(types)].filter(t => TYPE_BY_KEY[t] && !typeCache.has(t));
  await Promise.all(need.map(fetchType));
}
export function typeLoaded(t) { return typeCache.has(t); }

/* ------------------------------ 審查狀態 ------------------------------ */
/* 實際採用的審查狀態：本機審查決定 ＞ 已發布的審查決定 ＞ 題庫檔案內的狀態 */
export function reviewOf(q) {
  const local = qstore.getReviews()[q.questionId];
  if (local && local.reviewStatus) return { status: local.reviewStatus, by: 'local', decision: local };
  const pub = overrides[q.questionId];
  if (pub && pub.reviewStatus) return { status: pub.reviewStatus, by: 'published', decision: pub };
  return { status: q.reviewStatus || 'pending', by: 'bank', decision: null };
}
export function withReview(q) {
  const r = reviewOf(q);
  return r.status === q.reviewStatus ? q : { ...q, reviewStatus: r.status, reviewBy: r.by };
}
export function usable(q) { return isUsable(withReview(q)); }

/* ------------------------------ 可用性查詢 ------------------------------ */
function maskOf(senseId) { return (index && index.senses[senseId]) || 0; }
/* 這個字義在某自動題型是否有可用題目(含本機或已發布審查通過的待審題) */
export function hasAuto(senseId, type) {
  if (!index) return false;
  const bit = index.types.indexOf(type);
  if (bit < 0) return false;
  // 已發布的題目都已核准；教師可在本機以審查決定標記為「不通過」，不再出題
  if (maskOf(senseId) & (1 << bit)) { const q = autoQuestion(type, senseId); return !q || reviewOf(q).status !== 'rejected'; }
  const pend = index.pending[type];
  if (pend && pend.includes(senseId)) return reviewOf({ questionId: `${type}:${senseId}`, reviewStatus: 'pending' }).status === 'approved';
  return false;
}
export function autoTypesOf(senseId) { return AUTO_TYPES.filter(t => hasAuto(senseId, t)); }
/* 待人工審查的自動題(目前只有熟字僻義) */
export function pendingAuto() {
  if (!index) return [];
  const out = [];
  Object.entries(index.pending || {}).forEach(([t, ids]) => ids.forEach(sid => out.push({ type: t, senseId: sid, questionId: `${t}:${sid}` })));
  return out;
}

/* 取得一題自動題(需先 loadTypes) */
export function autoQuestion(type, senseId) {
  const m = typeCache.get(type);
  const q = m && m.get(senseId);
  return q ? withReview(q) : null;
}
export function autoQuestionsOf(type) {
  const m = typeCache.get(type);
  return m ? [...m.values()].map(withReview) : [];
}

/* 題庫索引中的固定配對題 (questionId → 4 個 senseId)；不需下載題目即可計算可出題數 */
export function matchingIndex(ids = null) {
  const mi = (index && index.matching) || {};
  return Object.entries(mi).filter(([, sids]) => !ids || sids.every(s => ids.has(s))).map(([qid]) => qid);
}
/* 題型是否已開放：公開題庫任一級別有已核准 (或依已授權規則產生) 的題目，或本機教師題庫有可用題目。
   未開放的題型仍顯示在測驗設定，但標示「暫未開放」且不能選取，不會組出無效測驗。 */
export function isTypeOpen(t) { return levelsOf(t).length > 0 || teacherPool(t).length > 0; }
export function hasMatchingIndex() { return !!(index && index.matching && Object.keys(index.matching).length); }
/* 配對題 (Phase 2)：每題是建置工具依已授權規則組好的固定 4 組 (pairs 皆記錄 senseId、formId)；
   ids 為可用字義範圍時，只回傳 4 組字義都在範圍內的題目 */
export function matchingSets(ids = null) {
  const m = typeCache.get('matching');
  if (!m) return [];
  return [...m.values()].filter(q => Array.isArray(q.pairs) && q.pairs.length === 4 && (!ids || q.pairs.every(p => ids.has(p.senseId))))
    .map(withReview).filter(q => isUsable(q));
}
/* 學測模擬題與本機教師題(全部，含未審查；顯示審查清單用) */
export function mockAll() { return (mock ? mock.questions : []).map(q => ({ ...withReview(q), bankId: mock.bankId || 'mock-gsat', bankTitle: mock.title || '學測模擬題' })); }
export function teacherAll() {
  const out = [];
  qstore.getBanks().forEach(b => (b.questions || []).forEach(q => out.push({ ...withReview(q), bankId: b.bankId, bankTitle: b.title || '本機教師題庫', local: true })));
  return out;
}
/* 學生測驗可用的「學測詞彙模擬」題(已通過人工審查)，可依難度篩選 */
export function mockPool(difficulty = 'mixed') {
  return mockAll().concat(teacherAll())
    .filter(q => q.questionType === 'gsat-mock' && usable(q))
    .filter(q => difficulty === 'mixed' || q.difficulty === difficulty);
}
/* 本機教師題庫中其他題型(已審查通過)的題目 */
export function teacherPool(type) {
  return teacherAll().filter(q => q.questionType === type && type !== 'gsat-mock' && usable(q));
}
export function typeLabel(t) { return (TYPE_BY_KEY[t] || {}).label || t; }
export function indexInfo() { return index ? { types: index.types.slice(), senses: Object.keys(index.senses).length, generator: index.generator, lexiconSha256: index.lexiconSha256 } : null; }
