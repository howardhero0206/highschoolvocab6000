/* ==========================================================================
   學習分析：時間範圍（Phase 7）— 純計算，不讀寫儲存空間，可在 Node 中測試
   - 學習日一律以 Asia/Taipei（UTC+8）計算，沿用 srs/time.js 的日序號（dayIndex）。
   - 「本週」從星期一開始；「本月」從當月 1 日開始；「全部紀錄」從第一筆學習紀錄的那一天開始。
   - 範圍一律包含起訖兩天；結束日不會超過今天（未來沒有學習紀錄）。
   ========================================================================== */
import { dayIndex, dayKeyOfIndex, indexOfDayKey, parts, dayStartOfIndex } from '../srs/time.js';

export const RANGES = Object.freeze([
  { key: 'today', label: '今天' },
  { key: '7d', label: '最近 7 天', days: 7 },
  { key: '14d', label: '最近 14 天', days: 14 },
  { key: '30d', label: '最近 30 天', days: 30 },
  { key: '90d', label: '最近 90 天', days: 90 },
  { key: 'week', label: '本週' },
  { key: 'month', label: '本月' },
  { key: 'all', label: '全部紀錄' },
  { key: 'custom', label: '自訂日期' },
]);
export const RANGE_BY_KEY = Object.fromEntries(RANGES.map(r => [r.key, r]));
export const DEFAULT_RANGE = '30d';
export const MAX_CUSTOM_DAYS = 3660;
const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/* 臺灣日序號的星期（0＝星期日）；1970-01-01 是星期四 */
export const weekdayOf = i => (((i + 4) % 7) + 7) % 7;
export const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
/* 該週的星期一 */
export const weekStart = i => i - ((weekdayOf(i) + 6) % 7);
/* 該月 1 日 */
export function monthStart(i) { const p = parts(dayStartOfIndex(i)); return i - (p.d - 1); }
export function monthKey(i) { return dayKeyOfIndex(i).slice(0, 7); }
export function validDayKey(k) {
  if (!KEY_RE.test(String(k || ''))) return false;
  const i = indexOfDayKey(k);
  return i != null && dayKeyOfIndex(i) === k;
}

/*
  sel：{ key, from?, to? }（from／to 為 'YYYY-MM-DD'，自訂日期用）
  firstDay：第一筆學習紀錄的日序號（沒有紀錄時為 null）
  回傳 { key, label, from, to, days, fromKey, toKey, startTs, endTs, empty }（from／to 為日序號，包含兩端）
*/
export function resolveRange(sel, now, firstDay = null) {
  const today = dayIndex(now);
  const key = sel && RANGE_BY_KEY[sel.key] ? sel.key : DEFAULT_RANGE;
  let from = today, to = today;
  const def = RANGE_BY_KEY[key];
  if (def.days) from = today - def.days + 1;
  else if (key === 'week') from = weekStart(today);
  else if (key === 'month') from = monthStart(today);
  else if (key === 'all') from = firstDay != null ? Math.min(firstDay, today) : today;
  else if (key === 'custom') {
    const a = validDayKey(sel.from) ? indexOfDayKey(sel.from) : today - 29;
    const b = validDayKey(sel.to) ? indexOfDayKey(sel.to) : today;
    from = Math.min(a, b); to = Math.max(a, b);
    if (to > today) to = today;
    if (from > to) from = to;
    if (to - from + 1 > MAX_CUSTOM_DAYS) from = to - MAX_CUSTOM_DAYS + 1;
  }
  const days = to - from + 1;
  const label = key === 'custom' || key === 'all' ? `${fmtDay(from)}～${fmtDay(to)}` : def.label;
  return {
    key, label, name: def.label, from, to, days, fromKey: dayKeyOfIndex(from), toKey: dayKeyOfIndex(to),
    startTs: dayStartOfIndex(from), endTs: dayStartOfIndex(to + 1) - 1, today,
  };
}
export function inRange(r, day) { return day >= r.from && day <= r.to; }
/* 'YYYY/M/D'（臺灣日期） */
export function fmtDay(i, withYear = true) {
  const k = dayKeyOfIndex(i);
  const y = k.slice(0, 4), m = Number(k.slice(5, 7)), d = Number(k.slice(8, 10));
  return withYear ? `${y}/${m}/${d}` : `${m}/${d}`;
}
export function fmtDayWeek(i) { return `${fmtDay(i, false)}（${WEEKDAY[weekdayOf(i)]}）`; }
export function rangeText(r) { return r.from === r.to ? fmtDay(r.from) : `${fmtDay(r.from)}～${fmtDay(r.to)}（${r.days} 天）`; }

/* 時間粒度：每日／每週／每月 → 分組鍵與標籤 */
export const GRANS = Object.freeze([
  { key: 'day', label: '每日' },
  { key: 'week', label: '每週' },
  { key: 'month', label: '每月' },
]);
export function bucketOf(gran, i) {
  if (gran === 'week') return weekStart(i);
  if (gran === 'month') return monthStart(i);
  return i;
}
/* 範圍內每個分組（依時間排序）：{ key（分組起始日序號）, from, to, label } */
export function buckets(r, gran) {
  const out = [];
  let i = r.from;
  while (i <= r.to) {
    const b = bucketOf(gran, i);
    let end = i;
    if (gran === 'week') end = b + 6;
    else if (gran === 'month') { while (end + 1 <= r.to && monthStart(end + 1) === b) end++; }
    const to = Math.min(end, r.to);
    const from = Math.max(b, r.from);
    out.push({ key: b, from, to, label: bucketLabel(gran, b, from, to) });
    i = to + 1;
  }
  return out;
}
export function bucketLabel(gran, b, from, to) {
  if (gran === 'month') { const k = dayKeyOfIndex(b); return `${k.slice(0, 4)}/${Number(k.slice(5, 7))}`; }
  if (gran === 'week') return from === to ? fmtDay(from, false) : `${fmtDay(from, false)}–${fmtDay(to, false)}`;
  return fmtDay(b, false);
}
