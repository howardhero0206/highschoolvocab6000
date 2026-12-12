/* ==========================================================================
   Phase 5 自我測驗：題庫載入（靜態 JSON，依需要分批讀取）
   - data/quiz/index.json：每個字義可用的自動題型（位元遮罩）＋待審題目清單；開啟測驗頁時讀取（約 50 KB）。
   - data/quiz/auto/<題型>.json：自動練習題，開始測驗時只讀取需要的題型。
   - data/quiz/mock-gsat.json：另行撰寫的學測模擬題（必須通過人工審查才會出題）。
   - data/quiz/review-overrides.json：已發布的教師審查決定（經 GitHub PR 更新）。
   - 本機教師題庫與本機審查決定（qstore）只影響這台裝置，不會修改網站上的公開題庫。
   題庫內容不會寫回字庫（data/lexicon.json）。
   ========================================================================== */
import { TYPE_BY_KEY, AUTO_TYPES } from './types.js';
import { isUsable } from './validate.js';
import * as qstore from './qstore.js';

export const INDEX_URL = 'data/quiz/index.json';
export const MANIFEST_URL = 'data/quiz/manifest.json';
export const MOCK_URL = 'data/quiz/mock-gsat.json';
export const OVERRIDES_URL = 'data/quiz/review-overrides.json';
const typeUrl = t => `data/quiz/auto/${t}.json`;

let index = null, manifest = null, mock = null, overrides = {};
let basePromise = null;
const typeCache = new Map();    // type → Map(senseId → question)
const typeLoading = new Map();

async function getJSON(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`http-${res.status} ${url}`);
  return res.json();
}

/* 讀取索引、模擬題與審查決定（失敗時拋出錯誤，由頁面顯示說明） */
export function loadBase() {
  if (!basePromise) {
    basePromise = (async () => {
      const [ix, mf, mk, ov] = await Promise.all([
        getJSON(INDEX_URL),
        getJSON(MANIFEST_URL).catch(() => null),
        getJSON(MOCK_URL).catch(() => ({ questions: [] })),
        getJSON(OVERRIDES_URL).catch(() => ({ decisions: {} })),
      ]);
      if (!ix || !ix.senses || !Array.isArray(ix.types)) throw new Error('invalid-index');
      index = ix; manifest = mf; mock = mk && Array.isArray(mk.questions) ? mk : { questions: [] };
      overrides = ov && ov.decisions && typeof ov.decisions === 'object' ? ov.decisions : {};
      return true;
    })().catch(e => { basePromise = null; throw e; });
  }
  return basePromise;
}
export function isBaseLoaded() { return !!index; }
export function getManifest() { return manifest; }
export function getOverrides() { return { ...overrides }; }

export async function loadTypes(types) {
  await loadBase();
  const need = [...new Set(types)].filter(t => AUTO_TYPES.includes(t) && !typeCache.has(t));
  await Promise.all(need.map(t => {
    if (!typeLoading.has(t)) {
      typeLoading.set(t, getJSON(typeUrl(t)).then(j => {
        const m = new Map();
        (j.questions || []).forEach(q => m.set(q.senseId, q));
        typeCache.set(t, m);
        typeLoading.delete(t);
      }).catch(e => { typeLoading.delete(t); throw e; }));
    }
    return typeLoading.get(t);
  }));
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
/* 這個字義在某自動題型是否有可用題目（含本機或已發布審查通過的待審題） */
export function hasAuto(senseId, type) {
  if (!index) return false;
  const bit = index.types.indexOf(type);
  if (bit < 0) return false;
  // 自動題預設可用；教師以審查決定標記為「不通過」的題目不再出題
  if (maskOf(senseId) & (1 << bit)) return reviewOf({ questionId: `${type}:${senseId}`, reviewStatus: 'auto' }).status !== 'rejected';
  const pend = index.pending[type];
  if (pend && pend.includes(senseId)) return reviewOf({ questionId: `${type}:${senseId}`, reviewStatus: 'pending' }).status === 'approved';
  return false;
}
export function autoTypesOf(senseId) { return AUTO_TYPES.filter(t => hasAuto(senseId, t)); }
/* 待人工審查的自動題（目前只有熟字僻義） */
export function pendingAuto() {
  if (!index) return [];
  const out = [];
  Object.entries(index.pending || {}).forEach(([t, ids]) => ids.forEach(sid => out.push({ type: t, senseId: sid, questionId: `${t}:${sid}` })));
  return out;
}

/* 取得一題自動題（需先 loadTypes） */
export function autoQuestion(type, senseId) {
  const m = typeCache.get(type);
  const q = m && m.get(senseId);
  return q ? withReview(q) : null;
}
export function autoQuestionsOf(type) {
  const m = typeCache.get(type);
  return m ? [...m.values()].map(withReview) : [];
}

/* 學測模擬題與本機教師題（全部，含未審查；顯示審查清單用） */
export function mockAll() { return (mock ? mock.questions : []).map(q => ({ ...withReview(q), bankId: mock.bankId || 'mock-gsat', bankTitle: mock.title || '學測模擬題' })); }
export function teacherAll() {
  const out = [];
  qstore.getBanks().forEach(b => (b.questions || []).forEach(q => out.push({ ...withReview(q), bankId: b.bankId, bankTitle: b.title || '本機教師題庫', local: true })));
  return out;
}
/* 學生測驗可用的「學測詞彙模擬」題（已通過人工審查），可依難度篩選 */
export function mockPool(difficulty = 'mixed') {
  return mockAll().concat(teacherAll())
    .filter(q => q.questionType === 'gsat-mock' && usable(q))
    .filter(q => difficulty === 'mixed' || q.difficulty === difficulty);
}
/* 本機教師題庫中其他題型（已審查通過）的題目 */
export function teacherPool(type) {
  return teacherAll().filter(q => q.questionType === type && type !== 'gsat-mock' && usable(q));
}
export function typeLabel(t) { return (TYPE_BY_KEY[t] || {}).label || t; }
export function indexInfo() { return index ? { types: index.types.slice(), senses: Object.keys(index.senses).length, generator: index.generator, lexiconSha256: index.lexiconSha256 } : null; }
