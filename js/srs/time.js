/* ==========================================================================
   智慧複習的日期與時間（Phase 4）
   - 所有事件時間、下次複習時間一律以「UTC 毫秒時間戳」儲存（與時區無關，可跨時區轉換）。
   - 「學習日」與每日統計採用 Asia/Taipei（UTC+8）。臺灣自 1980 年起不實施日光節約時間，
     全年固定 UTC+8，因此以固定位移計算即可得到正確的日界（跨日、跨月、跨年、閏年皆同）；
     單元測試另以瀏覽器／Node 的 Intl（timeZone: 'Asia/Taipei'）逐日比對驗證。
   - 所有函式都可傳入時間參數，測試可模擬任意日期，不需要真的等待數天。
   ========================================================================== */

export const TIME_ZONE = 'Asia/Taipei';
export const TZ_OFFSET_MIN = 480;            // UTC+8
export const TZ_OFFSET_MS = TZ_OFFSET_MIN * 60000;
export const MINUTE = 60000;
export const HOUR = 3600000;
export const DAY = 86400000;

/* 時間戳 → 臺灣的「日序號」（自 1970-01-01 臺灣時間起算的天數），用於比較是否同一天 */
export function dayIndex(ts) { return Math.floor((Number(ts) + TZ_OFFSET_MS) / DAY); }
/* 日序號 → 該日臺灣時間 00:00 的時間戳 */
export function dayStartOfIndex(i) { return i * DAY - TZ_OFFSET_MS; }
export function dayStart(ts) { return dayStartOfIndex(dayIndex(ts)); }
export function nextDayStart(ts) { return dayStartOfIndex(dayIndex(ts) + 1); }

/* 臺灣時間的年月日時分（不依賴裝置時區） */
export function parts(ts) {
  const d = new Date(Number(ts) + TZ_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mm: d.getUTCMinutes(), wd: d.getUTCDay() };
}
const p2 = n => String(n).padStart(2, '0');
/* 'YYYY-MM-DD'（臺灣日期），作為每日統計的鍵 */
export function dayKey(ts) { const p = parts(ts); return `${p.y}-${p2(p.m)}-${p2(p.d)}`; }
export function dayKeyOfIndex(i) { return dayKey(dayStartOfIndex(i)); }
export function indexOfDayKey(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!m) return null;
  return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY);
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
export function fmtDate(ts, withWeek = false) {
  const p = parts(ts);
  return `${p.m}/${p.d}${withWeek ? `（${WEEK[p.wd]}）` : ''}`;
}
export function fmtClock(ts) { const p = parts(ts); return `${p2(p.hh)}:${p2(p.mm)}`; }
export function fmtDateTime(ts) { const p = parts(ts); return `${p.y}/${p2(p.m)}/${p2(p.d)} ${p2(p.hh)}:${p2(p.mm)}`; }
export function weekdayLabel(ts) { return WEEK[parts(ts).wd]; }

/* 間隔長度（毫秒）→ 簡短中文，例如「1 分鐘」「10 分鐘」「3 小時」「4 天」「約 2.5 個月」「約 1.2 年」 */
export function fmtInterval(ms) {
  const v = Math.max(0, Number(ms) || 0);
  if (v < HOUR) return `${Math.max(1, Math.round(v / MINUTE))} 分鐘`;
  if (v < DAY) return `${Math.round(v / HOUR)} 小時`;
  const d = v / DAY;
  if (d < 30.5) return `${Math.round(d)} 天`;
  if (d < 365) { const mo = d / 30.4; return `約 ${mo < 10 ? Math.round(mo * 10) / 10 : Math.round(mo)} 個月`; }
  const y = d / 365;
  return `約 ${Math.round(y * 10) / 10} 年`;
}

/* 下次複習時間的相對說明（以臺灣日期判斷「今天、明天」） */
export function fmtDue(due, now) {
  if (!due) return '—';
  const di = dayIndex(due) - dayIndex(now);
  if (due <= now) {
    if (di === 0) return '現在';
    return `已逾期 ${-di} 天`;
  }
  if (di === 0) return `今天 ${fmtClock(due)}`;
  if (di === 1) return `明天 ${fmtClock(due)}`;
  if (di < 7) return `${di} 天後（${fmtDate(due, true)}）`;
  return `${fmtDate(due)}（${di} 天後）`;
}
