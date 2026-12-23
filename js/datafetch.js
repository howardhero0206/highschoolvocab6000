/* ==========================================================================
   Phase 3.2／6.2：資料檔載入及版本一致性檢查
   - data/manifest.json 列出本版每個資料檔的 SHA-256 (tools/build_data.py 產生)。
   - 延遲載入的資料 (例句文字包、詳細教材、題庫、引用表) 必須與開機時載入的 manifest 同一版本：
     經由 Service Worker 取得時比對 X-V6k-Hash 標頭；直接由網路取得時計算 SHA-256 比對。
   - 不一致 (例如另一個分頁已更新網站，或網站剛部署新版) → 拋出 data-version-mismatch，
     不把新版資料混入目前畫面，並通知頁面提示學生重新整理。學習紀錄不受影響。
   ========================================================================== */
let FILES = null;           // 'levels/L1/text.json' → sha256
let mismatchNotified = false;

/* 直接由網路取得 (沒有經過 Service Worker) 的資料檔：第一次開啟網站時離線功能還沒準備好，這段時間用到的檔案不會自動存下來。
   記下路徑，等 Service Worker 可用後由 pwa.js 請它補存 (keepUsed)，下次離線才有。 */
const direct = new Set();
let directListener = null;
export function takeDirect() { const l = [...direct]; direct.clear(); return l; }
export function putDirect(list) { (list || []).forEach(p => direct.add(p)); }
export function onDirect(fn) { directListener = fn; }
function noteDirect(url) {
  direct.add(String(url).replace(/^\.?\//, '').split('?')[0]);
  if (directListener) { try { directListener(); } catch (e) { /* noop */ } }
}

/* 連著網路但一直沒有回應 (例如 Wi-Fi 沒有對外連線)：STALL_MS 內所有延遲載入都沒有任何進展就放棄，當作連線失敗處理，
   不讓畫面一直停在載入中。只要任何一個檔案有進展就重新計時，慢速網路仍可載入完成。 */
export const STALL_MS = 20000;
let lastProgress = 0;
const progress = () => { lastProgress = Date.now(); };
async function fetchWithStall(url, init, stallMs) {
  if (!stallMs || typeof AbortController !== 'function') return fetch(url, init);
  const ctl = new AbortController(), start = Date.now();
  let timer = null;
  const check = () => {
    const idle = Date.now() - Math.max(start, lastProgress);
    if (idle >= stallMs) ctl.abort(); else timer = setTimeout(check, stallMs - idle);
  };
  timer = setTimeout(check, stallMs);
  try { const res = await fetch(url, { ...init, signal: ctl.signal }); progress(); return res; }
  finally { clearTimeout(timer); }
}
/* 連線問題 (離線、沒有回應；503＝Service Worker 回報離線且沒有快取)，不含資料版本不一致或檔案不存在 */
export function isNetworkError(e) { return !!e && (e.message === 'fetch-failed' || e.status === 503); }

export function setDataManifest(mf) {
  FILES = mf && Array.isArray(mf.files) ? new Map(mf.files.map(f => [f.path, f.sha256])) : null;
}
export function expectedHash(url) {
  if (!FILES) return null;
  const rel = String(url).replace(/^\.?\/?data\//, '').split('?')[0];
  return FILES.get(rel) || null;
}
async function sha256(buf) {
  if (!(globalThis.crypto && crypto.subtle)) return null;
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function mismatch(url) {
  const e = new Error('data-version-mismatch'); e.url = url;
  if (!mismatchNotified && typeof window !== 'undefined') {
    mismatchNotified = true;
    try { window.dispatchEvent(new CustomEvent('v6k-data-mismatch', { detail: { url } })); } catch (err) { /* noop */ }
  }
  return e;
}
/* 取得 JSON；want 未指定時依 manifest 查詢預期雜湊 (查不到＝不檢查，例如 manifest 本身)。
   stallMs：延遲載入的檔案指定，連線沒有回應時放棄 (開機必載的檔案不指定，由 index.html 的救援提示處理) */
export async function fetchDataJSON(url, want = undefined, { stallMs = 0 } = {}) {
  let res;
  try { res = await fetchWithStall(url, { cache: 'no-cache' }, stallMs); }
  catch (err) { const e = new Error('fetch-failed'); e.detail = err && err.message; e.url = url; throw e; }
  if (!res.ok) { const e = new Error('http-' + res.status); e.status = res.status; e.url = url; throw e; }
  const h = want === undefined ? expectedHash(url) : want;
  if (!h) return res.json();
  const header = res.headers.get('X-V6k-Hash');
  if (header) {
    if (header !== h) throw mismatch(url);
    return res.json();
  }
  const buf = await res.arrayBuffer();
  progress();
  const got = await sha256(buf);
  if (got && got !== h) throw mismatch(url);
  noteDirect(url);
  return JSON.parse(new TextDecoder().decode(buf));
}
/* 開機：manifest 與官方詞表平行下載，manifest 到達後再驗證官方詞表 */
export async function fetchRaw(url) {
  let res;
  try { res = await fetch(url, { cache: 'no-cache' }); }
  catch (err) { const e = new Error('fetch-failed'); e.detail = err && err.message; e.url = url; throw e; }
  if (!res.ok) { const e = new Error('http-' + res.status); e.status = res.status; e.url = url; throw e; }
  return { buf: await res.arrayBuffer(), header: res.headers.get('X-V6k-Hash'), url };
}
export async function verifyRaw(raw) {
  const h = expectedHash(raw.url);
  if (h) {
    const got = raw.header || await sha256(raw.buf);
    if (got && got !== h) throw mismatch(raw.url);
  }
  return JSON.parse(new TextDecoder().decode(raw.buf));
}
