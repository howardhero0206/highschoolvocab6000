/* Phase 5.4A 等價比較用的凍結副本 (測試專用，不出現在網站)：main 6879577 (v0.18.0) 的 js/quiz/bank.js，
   只把 import 路徑改到 repo 的 js/。舊版 first-wins 候選規則 (每個字義每種題型只保留檔內第一題) 的基準實作，
   供 LEGACY_SEED_EQUIVALENCE (Addendum §3.2) 與新舊可達性對照。不得修改 (修改會使等價比較失去基準)。 */
/* ==========================================================================
   自我測驗：題庫載入 (Vocabulary 6000 Lab：分級、分題型，依需要讀取)
   - data/quiz/index.json：每個字義可用題型 (位元遮罩) 及各級別題型清單；開啟測驗頁時讀取。
   - data/quiz/L{n}/<題型>.json：該級別已核准的題目 (authored 由 Howard 核准；derived 依已授權規則產生)。
     只有範圍包含該級別及題型時才下載。未核准或相依教材已修訂的題目不會出現在任何檔案中。
   - 本機教師題庫與本機審查決定 (qstore) 只影響這台裝置，不會修改網站上的公開題庫。
   ========================================================================== */
import { TYPE_BY_KEY, AUTO_TYPES, DEFAULT_TYPE_POLICY } from '../../../js/quiz/types.js';
import { isUsable } from '../../../js/quiz/validate.js';
import * as qstore from '../../../js/quiz/qstore.js';
import { decodeQuizFileLazy } from '../../../js/quiz/runtime-format.js';
import { fetchDataJSON } from '../../../js/datafetch.js';

export const INDEX_URL = 'data/quiz/index.json';
export const MANIFEST_URL = 'data/manifest.json';
const typeUrl = (n, t) => `data/quiz/L${n}/${t}.json`;

let index = null, manifest = null, mock = { questions: [] }, overrides = {};
let basePromise = null;
const typeCache = new Map();    // type → Map(senseId → question)；配對題為 Map(questionId → 固定 4 組的題目)
const typeLevels = new Map();   // type → Set(已載入的級別)
const fileCache = new Map();    // url → Promise<題目陣列>：同一檔案只發送一次請求 (失敗時移除，可重試)
const lexCache = new Map();     // derived 引用表 url → Promise<lex>
const mockByLevel = new Map();  // 級別 → 學測詞彙模擬題 (依檔案順序)

const getJSON = url => fetchDataJSON(url, url === MANIFEST_URL ? null : undefined);

/* 讀取題庫索引 (各級別、各題型已核准題數；建置工具依資料計算) */
export function loadBase() {
  if (!basePromise) {
    basePromise = (async () => {
      const [ix, mf] = await Promise.all([getJSON(INDEX_URL), getJSON(MANIFEST_URL).catch(() => null)]);
      if (!ix || !ix.senses || !Array.isArray(ix.types)) throw new Error('invalid-index');
      index = ix; manifest = mf;
      // Phase 3.2：學測詞彙模擬題 (測驗設定需要題目內容判斷難度及審查狀態) 不再隨索引載入全部級別，
      // 改由測驗設定依目前範圍的級別載入 (ensureMock)，教師審查頁才載入全部級別。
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

/* Phase 3.2：題庫依「級別 × 題型」分檔載入。同一檔案只請求一次；derived 引用式題庫另載入同級 lex.json 重建。 */
function getLex(rel) {
  const url = 'data/' + rel;
  if (!lexCache.has(url)) lexCache.set(url, getJSON(url).catch(e => { lexCache.delete(url); throw e; }));
  return lexCache.get(url);
}
function fetchFile(n, t) {
  const url = typeUrl(n, t);
  if (!fileCache.has(url)) fileCache.set(url, getJSON(url).then(j => decodeQuizFileLazy(j, getLex)).catch(e => { fileCache.delete(url); throw e; }));
  return fileCache.get(url);
}
/* 載入一種題型在指定級別 (未指定＝全部有題目的級別) 的題庫並合併到查詢表 */
async function fetchType(t, levels = null) {
  const want = levelsOf(t).filter(n => !levels || levels.includes(n));
  const have = typeLevels.get(t) || new Set();
  const need = want.filter(n => !have.has(n));
  if (!need.length) { if (!typeCache.has(t)) typeCache.set(t, new Map()); return; }
  const lists = await Promise.all(need.map(n => fetchFile(n, t)));
  const m = typeCache.get(t) || new Map();
  const done = typeLevels.get(t) || new Set();
  need.forEach((n, i) => {
    if (done.has(n)) return;        // 同時發出的另一個載入已合併
    done.add(n);
    lists[i].forEach(q => {
      const key = t === 'matching' && Array.isArray(q.pairs) ? q.questionId : q.senseId;
      if (!m.has(key)) m.set(key, q);
      if (t === 'gsat-mock') { if (!mockByLevel.has(n)) mockByLevel.set(n, []); mockByLevel.get(n).push(q); }
    });
  });
  if (t === 'gsat-mock') mock = { bankId: 'gsat-mock', title: '學測詞彙模擬', questions: [...mockByLevel.keys()].sort((a, b) => a - b).flatMap(k => mockByLevel.get(k)) };
  typeLevels.set(t, done);
  typeCache.set(t, m);
}
/* 依需要載入題型；levels：測驗範圍實際包含的級別 (跨級混合測驗只下載選取的級別，未指定＝全部) */
export async function loadTypes(types, levels = null) {
  await loadBase();
  const lv = Array.isArray(levels) && levels.length ? [...new Set(levels)] : null;
  const need = [...new Set(types)].filter(t => TYPE_BY_KEY[t]);
  await Promise.all(need.map(t => fetchType(t, lv)));
}
/* 學測詞彙模擬題：指定級別是否都已載入 (沒有模擬題的級別視為已載入) */
export function mockReady(levels) {
  const have = typeLevels.get('gsat-mock') || new Set();
  const withMock = new Set(levelsOf('gsat-mock'));
  return [...new Set(levels || [])].every(n => !withMock.has(n) || have.has(n));
}
export function typeLoaded(t, level = null) { return level ? !!(typeLevels.get(t) && typeLevels.get(t).has(level)) : typeCache.has(t); }
/* 測試及效能報告用：已請求過的題庫檔案 */
export function loadedFiles() { return [...fileCache.keys()]; }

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
  if (maskOf(senseId) & (1 << bit)) {
    if (!hasDecisions()) return true;       // 沒有任何審查決定時不必解碼題目 (延遲解碼)
    const q = autoQuestion(type, senseId); return !q || reviewOf(q).status !== 'rejected';
  }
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

function hasDecisions() { return qstore.reviewCount() > 0 || Object.keys(overrides).length > 0; }
/* 延遲解碼的題目在第一次取用時重建並取代 (Phase 3.3：降低記憶體用量) */
function real(m, key) {
  const v = m.get(key);
  if (v && typeof v.get === 'function' && !v.questionId) { const q = v.get(); m.set(key, q); return q; }
  return v;
}
/* 取得一題自動題(需先 loadTypes) */
export function autoQuestion(type, senseId) {
  const m = typeCache.get(type);
  const q = m && real(m, senseId);
  return q ? withReview(q) : null;
}
export function autoQuestionsOf(type) {
  const m = typeCache.get(type);
  return m ? [...m.keys()].map(k => real(m, k)).filter(Boolean).map(withReview) : [];
}

/* 題庫索引中的固定配對題 (questionId → 4 個 senseId)；不需下載題目即可計算可出題數 */
export function matchingIndex(ids = null) {
  const mi = (index && index.matching) || {};
  return Object.entries(mi).filter(([, sids]) => !ids || sids.every(s => ids.has(s))).map(([qid]) => qid);
}
/* 題型是否已開放：公開題庫任一級別有已核准 (或依已授權規則產生) 的題目，或本機教師題庫有可用題目。
   未開放的題型仍顯示在測驗設定，但標示「暫未開放」且不能選取，不會組出無效測驗。 */
export function isTypeOpen(t) { return levelsOf(t).length > 0 || teacherPool(t).length > 0; }
/* Phase 5.1a (G0-4)：題型開放策略 { 題型: { custom, mixed, plan } }；題庫索引沒有設定時使用預設值 (從嚴) */
export function typePolicy() {
  const p = index && index.typePolicy;
  return p && typeof p === 'object' ? p : DEFAULT_TYPE_POLICY;
}
/* 題型層級在此情境是否開放 (不含沿用全部情境的個別題目) */
export function typeOpenIn(t, ctx) {
  const x = typePolicy()[t] || DEFAULT_TYPE_POLICY[t];
  return !!x && x[ctx] === true;
}
/* G0-R05：題型層級關閉的情境中仍沿用全部情境的題目 (Phase 4 已授權的 4 題配對) */
export function legacyAllContexts(t) {
  const x = typePolicy()[t] || DEFAULT_TYPE_POLICY[t];
  return new Set(x && Array.isArray(x.allContextsQuestionIds) ? x.allContextsQuestionIds : []);
}
/* 此情境可用這個題型 (題型層級開放，或有沿用全部情境的題目；後者只能出列出的題目，見 questionAllowed) */
export function typeAllowed(t, ctx) {
  if (typeOpenIn(t, ctx)) return true;
  return ctx !== 'custom' && legacyAllContexts(t).size > 0;
}
export function questionAllowed(t, qid, ctx) {
  return typeOpenIn(t, ctx) || (ctx !== 'custom' && legacyAllContexts(t).has(qid));
}
/* Phase 5.1a 補修 2 (G0-R03／R04)：核心離線索引的 Derived 核准內容指紋 (questionId → 指紋)。
   索引沒有指紋表時回傳 undefined (舊格式)；有指紋表但沒有這題 (未授權或已撤銷) 回傳 null */
export function hasFingerprints() { return !!(index && index.fingerprints && typeof index.fingerprints === 'object'); }
export function fingerprintOf(qid) { return hasFingerprints() ? (index.fingerprints[qid] || null) : undefined; }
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
