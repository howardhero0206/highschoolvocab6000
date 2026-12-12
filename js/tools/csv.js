/* ==========================================================================
   Phase 8：CSV 工具（純計算，可在 Node 中測試）
   - UTF-8 BOM：Windows Excel 直接開啟中文不會亂碼。
   - RFC 4180 跳脫：含逗號、雙引號、換行的欄位以雙引號包住，內部雙引號寫成兩個。
   - 公式注入防護：開頭為 = + - @ Tab 或 CR 的文字欄位前加上單引號，避免試算表把學生輸入的內容當成公式執行
     （數字欄位維持數字；負數等純數值不受影響）。
   ========================================================================== */
export const BOM = '﻿';
const FORMULA_RE = /^[=+\-@\t\r]/;
export function cell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  let s = String(v);
  if (FORMULA_RE.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function toCSV(header, rows) {
  return BOM + [header, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
export function downloadText(text, filename, type) {
  const blob = new Blob([text], { type: type || 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
export function stampName(d = new Date()) {
  const p = x => String(x).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
/* 檔名只用英數字與 - _：部分瀏覽器（尤其系統語系不是 UTF-8 時）遇到中文檔名會改成「download」且沒有副檔名 */
export function safeFileName(s, fallback = 'list') {
  const ascii = t => String(t || '').normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  return ascii(s) || ascii(fallback) || 'list';
}
