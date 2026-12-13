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
/* 取得 JSON；want 未指定時依 manifest 查詢預期雜湊 (查不到＝不檢查，例如 manifest 本身) */
export async function fetchDataJSON(url, want = undefined) {
  let res;
  try { res = await fetch(url, { cache: 'no-cache' }); }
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
  const got = await sha256(buf);
  if (got && got !== h) throw mismatch(url);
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
