/* ==========================================================================
   離線測驗：確認這台裝置已下載哪些題庫檔案
   - 連線時不限制 (題庫依需要下載)；離線時只用已下載 (或本次已載入) 的級別與題型出題，其他題型標示「未下載」。
   - 已下載清單由 Service Worker 目前版本的快取回報 (pwa.offlineStatus)，不自行推測；沒有 Service Worker 時視為都沒有下載。
   - assume：瀏覽器回報有網路，但題庫實際載入失敗 (例如 Wi-Fi 沒有對外連線) 時，由測驗頁指定改為離線模式。
   ========================================================================== */
import * as bank from './bank.js';
import { offlineStatus } from '../pwa.js';

const FILE_RE = /^data\/quiz\/(L[1-6]\/[\w-]+)\.json$/;
export const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/* 快取狀態 → 題庫檔案清單 ['L1/meaning-choice', …] */
export function bankFilesOf(status) {
  const items = (status && status.extra && status.extra.items) || [];
  return items.filter(x => x.cached).map(x => (FILE_RE.exec(x.p) || [])[1]).filter(Boolean);
}
/* 依目前網路狀態更新題庫限制；回傳 true＝離線模式 (只用已下載的題目) */
export async function syncOffline({ assume = false } = {}) {
  if (!assume && !isOffline()) { bank.setLocalFiles(null); return false; }
  const files = bankFilesOf(await offlineStatus());
  if (!assume && !isOffline()) { bank.setLocalFiles(null); return false; }     // 查詢期間已恢復連線
  bank.setLocalFiles(files);
  return true;
}
/* 恢復連線：立即解除限制 (各頁面自己的 online 處理在這之後重繪) */
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('online', () => bank.setLocalFiles(null));
