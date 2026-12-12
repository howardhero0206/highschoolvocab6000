/* ==========================================================================
   本站儲存命名空間 (Vocabulary 6000 Lab Phase 1)
   GSAT Vocabulary Lab (/gsatvocabulary/lab/) 與本站 (/highschoolvocab6000/) 位於同一個
   origin (howardhero0206.github.io)，IndexedDB、localStorage、sessionStorage、Cache Storage、
   BroadcastChannel 都是同 origin 共用，只能靠名稱隔離。全站名稱一律從這裡取得。
   規則：
   1. 禁止 localStorage.clear()、sessionStorage.clear()、indexedDB.databases() 批次刪除、
      刪除非本站前綴的快取，或註冊/移除其他 scope 的 Service Worker (tests/check-isolation.mjs 會檢查)。
   2. 本站名稱一律以 vocab6000 開頭，不得以 gsat 開頭 (GSAT 站的清理程式以 gsat-vocab-lab- 前綴篩選)。
   3. 清除本站資料只刪本站資料庫、本站前綴鍵及本站前綴快取。
   ========================================================================== */

export const NS = Object.freeze({
  site: 'vocab6000-lab',
  db: 'vocab6000-lab',
  lsPrefix: 'vocab6000Lab.',
  channelPrefix: 'vocab6000-lab',
  cachePrefix: 'vocab6000-lab-',
  filePrefix: 'vocab6000-lab-',
  backupFormat: 'vocab6000-lab/progress',
  questionBankFormat: 'vocab6000-lab/question-bank',
  contentFormat: 'vocab6000-lab/content',
  scopePath: '/highschoolvocab6000/',
});

/* 另一個網站 (只用於辨識並拒絕匯入，絕不讀寫其資料) */
export const OTHER_SITE = Object.freeze({
  name: 'GSAT Vocabulary Lab',
  backupFormat: 'gsat-vocabulary-lab/progress',
  questionBankFormat: 'gsat-vocabulary-lab/question-bank',
  lsPrefix: 'gsatVocabLab.',
  cachePrefix: 'gsat-vocab-lab-',
  db: 'gsat-vocabulary-lab',
});

export const isOwnKey = k => typeof k === 'string' && k.startsWith(NS.lsPrefix);
export const isOwnCache = k => typeof k === 'string' && k.startsWith(NS.cachePrefix);

/* 列出 / 移除本站 localStorage 或 sessionStorage 鍵 (只碰本站前綴) */
export function ownStorageKeys(storage) {
  const out = [];
  try { for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (isOwnKey(k)) out.push(k); } }
  catch (e) { /* 儲存不可用 */ }
  return out;
}
export function removeOwnKeys(storage, keep = []) {
  const keepSet = new Set(keep);
  const ks = ownStorageKeys(storage).filter(k => !keepSet.has(k));
  ks.forEach(k => { try { storage.removeItem(k); } catch (e) { /* noop */ } });
  return ks.length;
}
/* 移除本站快取 (只刪本站前綴；可指定只刪某些) */
export async function removeOwnCaches(filter = () => true) {
  if (typeof caches === 'undefined') return 0;
  const ks = (await caches.keys()).filter(k => isOwnCache(k) && filter(k));
  await Promise.all(ks.map(k => caches.delete(k)));
  return ks.length;
}
