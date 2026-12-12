/* ==========================================================================
   Phase 5 自我測驗：測驗設定（localStorage gsatVocabLab.quiz.settings.v1）
   作答判定、發音、顯示與操作偏好；測驗範圍與題型另存於 lastConfig（下次開啟沿用）。
   ========================================================================== */
import { lsGet, lsSet, LS_PREFIX } from '../store.js';

export const LS_QUIZ_SETTINGS = LS_PREFIX + 'quiz.settings.v1';
export const RATES = [{ value: 0.7, label: '慢' }, { value: 0.85, label: '稍慢' }, { value: 1, label: '正常' }, { value: 1.15, label: '稍快' }];
export const PLAY_LIMITS = [0, 1, 2, 3]; // 0＝不限次數
export const CARD_FONTS = [{ key: 'sm', label: '小' }, { key: 'md', label: '標準' }, { key: 'lg', label: '大' }, { key: 'xl', label: '特大' }];

const DEFAULTS = Object.freeze({
  caseSensitive: false,     // 拼字題區分大小寫
  allowVariants: true,      // 接受經確認的英美拼法
  accent: 'us',             // us | uk
  voiceURI: '',
  rate: 1,
  playLimit: 0,             // 聽力題每題播放次數上限（0＝不限）
  autoPlay: true,           // 聽力題出現時自動播放一次
  instantSubmit: false,     // 練習模式：點選選項後立即送出（關閉時需按「確認答案」或 Enter）
  showTimerDuringPractice: true,
  reduceMotion: 'system',   // system | on | off
  cardFont: 'md',
  focusDefault: false,
  lastConfig: null,
});

let cur = { ...DEFAULTS, ...sanitize(lsGet(LS_QUIZ_SETTINGS, {})) };
const listeners = new Set();

export function sanitize(s) {
  const out = {};
  if (!s || typeof s !== 'object') return out;
  ['caseSensitive', 'allowVariants', 'autoPlay', 'instantSubmit', 'showTimerDuringPractice', 'focusDefault'].forEach(k => { if (typeof s[k] === 'boolean') out[k] = s[k]; });
  if (s.accent === 'us' || s.accent === 'uk') out.accent = s.accent;
  if (typeof s.voiceURI === 'string' && s.voiceURI.length < 300) out.voiceURI = s.voiceURI;
  if (RATES.some(r => r.value === s.rate)) out.rate = s.rate;
  if (PLAY_LIMITS.includes(s.playLimit)) out.playLimit = s.playLimit;
  if (['system', 'on', 'off'].includes(s.reduceMotion)) out.reduceMotion = s.reduceMotion;
  if (CARD_FONTS.some(f => f.key === s.cardFont)) out.cardFont = s.cardFont;
  if (s.lastConfig && typeof s.lastConfig === 'object') out.lastConfig = s.lastConfig;
  return out;
}
export function getQz() { return { ...cur }; }
export function setQz(key, value) {
  cur = { ...cur, ...sanitize({ [key]: value }) };
  lsSet(LS_QUIZ_SETTINGS, cur);
  listeners.forEach(fn => { try { fn(key, cur); } catch (e) { /* noop */ } });
}
export function onQz(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function exportQz() { return { ...cur }; }
export function importQz(obj) {
  cur = { ...cur, ...sanitize(obj) };
  lsSet(LS_QUIZ_SETTINGS, cur);
  listeners.forEach(fn => { try { fn('*', cur); } catch (e) { /* noop */ } });
}
export function reducedMotion() {
  if (cur.reduceMotion === 'on') return true;
  if (cur.reduceMotion === 'off') return false;
  /* Phase 8：跟隨全站「減少動態效果」設定 */
  const m = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-motion') : null;
  if (m === 'reduce') return true;
  if (m === 'full') return false;
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
}
