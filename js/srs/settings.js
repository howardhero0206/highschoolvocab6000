/* ==========================================================================
   智慧複習的每日學習設定（Phase 4）— localStorage `gsatVocabLab.srs.settings.v1`，變更後立即自動儲存。
   預設學習量只是建議值，每位學生都可以依自己的時間調整。
   卡片的字體、例句、翻譯、來源等顯示設定沿用單字卡設定（gsatVocabLab.flashcards.v1），不重複保存。
   ========================================================================== */
import { lsGet, lsSet, LS_PREFIX } from '../store.js';

export const LS_SRS_SETTINGS = LS_PREFIX + 'srs.settings.v1';

export const NEW_OPTIONS = [5, 10, 15, 20, 30, 50];
export const REVIEW_OPTIONS = [20, 30, 50, 100, 200, 0]; // 0＝不限
export const ROUND_OPTIONS = [10, 20, 30, 50];
export const MINUTE_OPTIONS = [10, 15, 20, 30, 45, 60];

export const PRESETS = [
  { key: 'light', label: '輕量模式', desc: '每日 5 個新字義，最多 30 個複習字義。', values: { newPerDay: 5, reviewsPerDay: 30, roundSize: 10, dailyMinutes: 10 } },
  { key: 'normal', label: '一般模式', desc: '每日 15 個新字義，最多 50 個複習字義。', values: { newPerDay: 15, reviewsPerDay: 50, roundSize: 20, dailyMinutes: 20 } },
  { key: 'intense', label: '加強模式', desc: '每日 30 個新字義，最多 100 個複習字義。', values: { newPerDay: 30, reviewsPerDay: 100, roundSize: 30, dailyMinutes: 40 } },
  { key: 'sprint', label: '衝刺模式', desc: '優先安排學測原題字義、不熟悉與反覆忘記的字義，練習較密集。', values: { newPerDay: 20, reviewsPerDay: 150, roundSize: 30, dailyMinutes: 45, prioOriginal: true, prioWeak: true, prioHighFreq: true } },
  { key: 'custom', label: '自訂模式', desc: '自行設定下方所有參數。', values: {} },
];

export const DEFAULTS = Object.freeze({
  preset: 'normal',
  newPerDay: 15,
  reviewsPerDay: 50,
  roundSize: 20,
  dailyMinutes: 20,
  prioOriginal: true,
  prioWeak: true,
  prioHighFreq: false,
  includeExtended: true,
  years: [],
  parts: [],
  autoNew: true,
  showNextTime: true,
  requireFlip: true,
  swipe: true,
  pauseNewDay: null,     // 今天暫停新字義（臺灣日序號），隔天自動恢復
  extraReviewDay: null,  // 今天額外增加的複習量（超過每日上限仍要繼續時）
  extraReviews: 0,
  hintSeen: false,
});
const BOOL = ['prioOriginal', 'prioWeak', 'prioHighFreq', 'includeExtended', 'autoNew', 'showNextTime', 'requireFlip', 'swipe', 'hintSeen'];
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

export function sanitize(s) {
  const out = {};
  if (!s || typeof s !== 'object') return out;
  if (PRESETS.some(p => p.key === s.preset)) out.preset = s.preset;
  if (int(s.newPerDay, 0, 200)) out.newPerDay = s.newPerDay;
  if (int(s.reviewsPerDay, 0, 1000)) out.reviewsPerDay = s.reviewsPerDay;
  if (int(s.roundSize, 5, 100)) out.roundSize = s.roundSize;
  if (int(s.dailyMinutes, 5, 240)) out.dailyMinutes = s.dailyMinutes;
  BOOL.forEach(k => { if (typeof s[k] === 'boolean') out[k] = s[k]; });
  if (Array.isArray(s.years)) out.years = [...new Set(s.years.filter(x => Number.isInteger(x) && x > 100 && x < 200))];
  if (Array.isArray(s.parts)) out.parts = [...new Set(s.parts.filter(x => typeof x === 'string' && x.length < 20))];
  if (s.pauseNewDay === null || Number.isInteger(s.pauseNewDay)) out.pauseNewDay = s.pauseNewDay;
  if (s.extraReviewDay === null || Number.isInteger(s.extraReviewDay)) out.extraReviewDay = s.extraReviewDay;
  if (int(s.extraReviews, 0, 1000)) out.extraReviews = s.extraReviews;
  return out;
}

let cur = { ...DEFAULTS, ...sanitize(lsGet(LS_SRS_SETTINGS, {})) };
const listeners = new Set();
function emit(key) { listeners.forEach(fn => { try { fn(key, { ...cur }); } catch (e) { console.error(e); } }); }

export function getSrsSettings() { return { ...cur, years: cur.years.slice(), parts: cur.parts.slice() }; }

/* 實際使用的每日複習上限（含今天額外增加的量；0＝不限） */
export function effectiveReviewLimit(s, todayIdx) {
  if (!s.reviewsPerDay) return 0;
  return s.reviewsPerDay + (s.extraReviewDay === todayIdx ? s.extraReviews || 0 : 0);
}

/* 修改單一設定；更動學習量時預設模式自動切換為「自訂模式」 */
export function setSrs(key, value) {
  const patch = sanitize({ [key]: value });
  if (!(key in patch)) return false;
  const next = { ...cur, ...patch };
  if (['newPerDay', 'reviewsPerDay', 'roundSize', 'dailyMinutes', 'prioOriginal', 'prioWeak', 'prioHighFreq'].includes(key)) {
    const p = PRESETS.find(x => x.key === cur.preset);
    const matches = p && Object.keys(p.values).every(k => next[k] === p.values[k]);
    if (!matches) next.preset = 'custom';
  }
  if (JSON.stringify(next) === JSON.stringify(cur)) return false;
  cur = next;
  lsSet(LS_SRS_SETTINGS, cur);
  emit(key);
  return true;
}
export function applyPreset(key) {
  const p = PRESETS.find(x => x.key === key);
  if (!p) return false;
  cur = { ...cur, ...p.values, preset: key };
  lsSet(LS_SRS_SETTINGS, cur);
  emit('preset');
  return true;
}
export function onSrsSettings(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function exportSrsSettings() { return getSrsSettings(); }
export function importSrsSettings(obj) {
  cur = { ...cur, ...sanitize(obj) };
  lsSet(LS_SRS_SETTINGS, cur);
  emit('*');
}
/* 重新讀取（其他分頁修改設定時） */
export function reloadSrsSettings() {
  cur = { ...DEFAULTS, ...sanitize(lsGet(LS_SRS_SETTINGS, {})) };
  emit('*');
}
