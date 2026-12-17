/* ==========================================================================
   Phase 5.3 FINAL (H-01)：實機效能量測頁的資料保護規則 (純函式，可在瀏覽器及 Node 單元測試中使用)
   - 只在指定測試環境執行：本機 (localhost／127.0.0.1／[::1]) 或固定 commit 的 githack 預覽網址
   - 量測前備份：App 本身的備份格式 (可在 App「匯入備份」還原)，需通過 App 的匯入驗證及檢查碼
   - 還原來源存在本頁自己的 IndexedDB (vocab6000-lab-perf-guard，App 不會讀寫)，重新整理或頁面被終止也不會遺失
   - 狀態：armed (已備份、尚未取代) → replaced (已取代為模擬資料) → restored (已還原並核對一致)
     replaced 之後只能還原，不能重新備份或重新量測 (避免用模擬資料覆蓋原備份)
   - 還原後以「學習資料內容」比對：只排除匯出時間、檢查碼、App 資訊及 App 匯入時本來就會改寫的寫入時間 (EXCLUDED_FIELDS)
     R-1／I40 實機流程補齊 (2026-12-17)：另排除進行中的單字卡練習、智慧複習的 updatedAt (App 匯入時設成匯入時間；
     v0.18.0 iPhone 實機還原核對不一致的原因)；比對基準由保存的備份內容依目前規則重新計算 (restoreVerdict)
   - 記憶體：瀏覽器不提供 heap 數值 (例如 Safari) 時標記「不可量測」，不算通過
   本檔在 tests/ 之下，不會進入 GitHub Pages 正式產物 (tools/build_site.mjs 禁止 tests/)。
   ========================================================================== */

export const GUARD_DB = 'vocab6000-lab-perf-guard';
export const GUARD_STORE = 'recovery';
export const GUARD_KEY = 'current';
export const REPO_PATH = '/howardhero0206/highschoolvocab6000/';
export const TOOL_PATH = 'tests/perf/insight-device.html';
/* Phase 5.4C：智慧選題實機量測頁 (R-1／I40) 沿用同一套環境規則及還原紀錄 (同一個 GUARD_DB：任一量測頁取代資料後，兩頁都只能先還原) */
export const TOOL_PATHS = [TOOL_PATH, 'tests/perf/smart-device.html'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const PREVIEW_HOSTS = new Set(['rawcdn.githack.com', 'raw.githack.com']);

/* 執行環境檢查：回傳 { ok, kind, commit, reason } */
export function envCheck(href) {
  let u;
  try { u = new URL(href); } catch (e) { return { ok: false, kind: 'invalid', reason: '網址無法辨識，不執行量測。' }; }
  const host = u.hostname.toLowerCase();
  if (/(^|\.)github\.io$/.test(host)) return { ok: false, kind: 'production', reason: '這裡是正式網站 (github.io)，不執行量測，也不會讀寫任何學習資料。請改用指定的預覽網址。' };
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, kind: 'protocol', reason: '只能用 http／https 開啟，不執行量測。' };
  if (!TOOL_PATHS.some(t => u.pathname.endsWith('/' + t))) return { ok: false, kind: 'path', reason: '量測頁的路徑不正確，不執行量測。' };
  if (LOCAL_HOSTS.has(host)) return { ok: true, kind: 'local', commit: null, reason: '本機測試環境' };
  if (PREVIEW_HOSTS.has(host)) {
    if (u.protocol !== 'https:') return { ok: false, kind: 'protocol', reason: '預覽網址必須使用 https，不執行量測。' };
    const m = u.pathname.match(/^\/howardhero0206\/highschoolvocab6000\/([0-9a-f]{40})\/tests\/perf\/(?:insight|smart)-device\.html$/);
    if (!m) return { ok: false, kind: 'preview-ref', reason: '預覽網址必須指定完整 commit (40 碼)，不能用分支名稱或其他 repo，不執行量測。' };
    return { ok: true, kind: 'preview', commit: m[1], reason: '固定 commit 的預覽網址' };
  }
  return { ok: false, kind: 'host', reason: `「${host}」不是指定的測試環境 (只允許本機或固定 commit 的 githack 預覽網址)，不執行量測。` };
}

/* 依狀態決定可以做什麼 (rec＝保存的還原紀錄或 null) */
export function guardState(rec, { env = { ok: true }, agreed = false } = {}) {
  if (!env.ok) return { canBackup: false, canDownload: false, canRun: false, canRestore: false, message: env.reason };
  if (rec && rec.state === 'replaced') {
    return { canBackup: false, canDownload: true, canRun: false, canRestore: true,
      message: `這個預覽網址的學習紀錄目前是量測用的模擬資料 (${rec.replacedAt || rec.createdAt || ''})。請先按「還原量測前資料」並核對一致，才能重新備份或重新量測。` };
  }
  if (rec && rec.state === 'armed') {
    const can = !!rec.downloaded && agreed;
    return { canBackup: true, canDownload: true, canRun: can, canRestore: false,
      message: rec.downloaded ? (agreed ? '量測前備份已建立並驗證、已提供下載。可以開始量測。' : '請勾選「我了解會暫時取代這個預覽網址的學習紀錄」。') : '量測前備份已建立並驗證。請先下載備份檔保存，才能開始量測。' };
  }
  return { canBackup: true, canDownload: false, canRun: false, canRestore: false, message: '請先按「1. 建立量測前備份」。' };
}

/* 比對用的標準內容：排除匯出時間、檢查碼、App 資訊，以及 App 匯入 (還原) 時本來就會改寫的「寫入時間」：
   學習計畫設定 updatedAt、每筆智慧複習狀態 updatedAt (紀錄寫入時間，不是排程欄位；due、stability、difficulty 等排程欄位照樣逐筆比對)。
   每日熟悉度快照只比到備份當天 (跨日還原時 App 會自動加上當天快照)。物件鍵排序後輸出。 */
export const EXCLUDED_FIELDS = Object.freeze(['exportedAt', 'integrity', 'app', 'planner.settings.updatedAt', 'srs.states[].updatedAt', 'flashcardSession.updatedAt', 'srs.session.updatedAt', 'analytics.days (備份日之後)']);
export function canonicalBackup(obj, { dayLimit = null } = {}) {
  const o = JSON.parse(JSON.stringify(obj || {}));
  delete o.exportedAt; delete o.integrity; delete o.app;
  if (o.planner && o.planner.settings && typeof o.planner.settings === 'object') delete o.planner.settings.updatedAt;
  if (o.srs && Array.isArray(o.srs.states)) o.srs.states.forEach(x => { if (x && typeof x === 'object') delete x.updatedAt; });
  /* 進行中的單字卡練習／智慧複習：App 匯入時把 updatedAt 設成匯入時間 (寫入時間)；進度、題目等其他欄位照樣比對 */
  if (o.flashcardSession && typeof o.flashcardSession === 'object') delete o.flashcardSession.updatedAt;
  if (o.srs && o.srs.session && typeof o.srs.session === 'object') delete o.srs.session.updatedAt;
  if (dayLimit && o.analytics && Array.isArray(o.analytics.days)) {
    o.analytics.days = o.analytics.days.filter(d => !(d && typeof d.day === 'string' && d.day > dayLimit));
    if (o.counts && typeof o.counts === 'object' && 'analyticsDays' in o.counts) o.counts.analyticsDays = o.analytics.days.length;
  }
  return stable(o);
}
export function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
/* 兩份備份 (物件) 哪些區段不同 (已排除上述欄位) */
export function sectionDiff(a, b, opts = {}) {
  const A = JSON.parse(canonicalBackup(a, opts)), B = JSON.parse(canonicalBackup(b, opts));
  return [...new Set([...Object.keys(A), ...Object.keys(B)])].filter(k => stable(A[k]) !== stable(B[k])).sort();
}
export function localDay(ms) { const d = new Date(ms); const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }

/* 還原核對：backupJson＝保存的量測前備份 (呼叫端已核對 SHA-256)，afterObj＝還原後重新載入 App 匯出的備份。
   比對基準依目前規則由備份內容重新計算 (舊版量測頁保存的 canon 不再是唯一依據，否則規則更新前的紀錄永遠無法完成還原) */
export async function restoreVerdict(backupJson, afterObj, { dayLimit = null } = {}) {
  const before = JSON.parse(backupJson);
  const diff = sectionDiff(before, afterObj, { dayLimit });
  const expected = await sha256Hex(canonicalBackup(before, { dayLimit }));
  const canon = await sha256Hex(canonicalBackup(afterObj, { dayLimit }));
  return { verified: !diff.length && canon === expected, diff, canon, expected };
}

/* 備份摘要 (筆數)，並確認 counts 與實際內容一致 */
export function backupSummary(obj) {
  const c = (obj && obj.counts) || {};
  const q = (obj && obj.quiz) || {};
  const real = { senses: (obj.senses || []).length, entries: (obj.entries || []).length, reviewLogs: (obj.reviewLogs || []).length, quizAttempts: (q.attempts || []).length, quizResults: (q.results || []).length };
  const mismatch = Object.keys(real).filter(k => k in c && c[k] !== real[k]);
  return { ...real, counts: c, consistent: !mismatch.length, mismatch };
}

export async function sha256Hex(text) {
  const buf = new TextEncoder().encode(String(text));
  const h = await globalThis.crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/* 記憶體判定：heap 數值不可得時「不可量測」(PENDING)，不算通過 */
export function memoryVerdict({ heapStart = null, heapAfterMeasure = null, heapAfterSwitches = null, memoSize = 0, memoMax = 0, senseCards = 0 } = {}) {
  const bounded = memoSize <= memoMax && senseCards <= 20;
  const nums = [heapStart, heapAfterMeasure, heapAfterSwitches];
  if (nums.some(x => typeof x !== 'number' || !Number.isFinite(x))) {
    return { status: 'NOT_MEASURABLE', pass: false, bounded, text: '不可量測：這個瀏覽器不提供 JavaScript heap 數值 (例如 Safari)。記憶體實測維持 PENDING，不視為通過；快取與分批上限另列。' };
  }
  const stable = heapAfterSwitches <= heapAfterMeasure * 1.5;
  const pass = bounded && stable;
  return { status: pass ? 'PASS' : 'FAIL', pass, bounded, text: pass ? '記憶體穩定 (40 次切換後 ≤ 量測後 1.5 倍)，快取與分批在上限內。' : '記憶體或快取未達標準。' };
}

/* ---------------- 還原紀錄 (IndexedDB，與 App 資料庫分開) ---------------- */
function openGuard(idb = globalThis.indexedDB) {
  return new Promise((res, rej) => {
    const r = idb.open(GUARD_DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(GUARD_STORE)) r.result.createObjectStore(GUARD_STORE); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error || new Error('無法開啟還原紀錄資料庫'));
  });
}
export async function readRecovery(idb) {
  const db = await openGuard(idb);
  try {
    return await new Promise((res, rej) => { const t = db.transaction(GUARD_STORE, 'readonly'); const g = t.objectStore(GUARD_STORE).get(GUARD_KEY); g.onsuccess = () => res(g.result || null); g.onerror = () => rej(g.error); });
  } finally { db.close(); }
}
/* 寫入後等交易完成，再讀回核對檢查碼 (確認真的存進去了) */
export async function writeRecovery(rec, idb) {
  const db = await openGuard(idb);
  try {
    await new Promise((res, rej) => { const t = db.transaction(GUARD_STORE, 'readwrite'); t.objectStore(GUARD_STORE).put(rec, GUARD_KEY); t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('寫入中止')); });
  } finally { db.close(); }
  const back = await readRecovery(idb);
  if (!back || back.sha256 !== rec.sha256 || back.state !== rec.state || (rec.json && back.json !== rec.json)) throw new Error('還原紀錄寫入後核對不一致');
  return back;
}

/* ---------------- 量測結果 (R-1／I40)：最後一次結果存在同一個資料庫的另一個鍵 (手機分頁被重新載入後仍可下載原始 JSON) ---------------- */
export const RESULT_KEY = 'smart-last-result';
export async function readResult(idb) {
  const db = await openGuard(idb);
  try {
    return await new Promise((res, rej) => { const t = db.transaction(GUARD_STORE, 'readonly'); const g = t.objectStore(GUARD_STORE).get(RESULT_KEY); g.onsuccess = () => res(g.result || null); g.onerror = () => rej(g.error); });
  } finally { db.close(); }
}
export async function writeResult(result, idb) {
  const db = await openGuard(idb);
  try {
    await new Promise((res, rej) => { const t = db.transaction(GUARD_STORE, 'readwrite'); t.objectStore(GUARD_STORE).put(JSON.parse(JSON.stringify(result)), RESULT_KEY); t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('寫入中止')); });
  } finally { db.close(); }
}
