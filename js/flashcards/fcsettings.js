/* ==========================================================================
   單字卡個人設定(Phase 3)— localStorage `vocab6000Lab.flashcards.v1`，每次變更立即自動儲存
   主題(淺色／深色)沿用全站設定 `vocab6000Lab.settings.v1`，不在這裡重複保存。
   ========================================================================== */
import { lsGet, lsSet, LS_PREFIX } from '../store.js';
import { sanitizeConfig } from './deck.js';

export const LS_FC_SETTINGS = LS_PREFIX + 'flashcards.v1';

export const CARD_FONTS = [
  { key: 'sm', label: '小', value: 0.9 },
  { key: 'md', label: '標準', value: 1 },
  { key: 'lg', label: '大', value: 1.15 },
  { key: 'xl', label: '特大', value: 1.3 },
];
export const FLIP_SECONDS = [3, 5, 8, 12];
export const RATES = [
  { value: 0.7, label: '慢' },
  { value: 0.85, label: '稍慢' },
  { value: 1, label: '正常' },
  { value: 1.15, label: '稍快' },
];
export const REPEATS = [1, 2, 3];

/* 顯示選項：front＝卡片正面，back＝卡片背面 */
export const FC_DISPLAY = [
  { key: 'frontPos', side: 'front', label: '詞性', desc: '在正面顯示詞性提示。' },
  { key: 'frontSource', side: 'front', label: '官方級別', desc: '在正面顯示官方級別 (Level 1～6)。' },
  { key: 'frontGsat', side: 'front', label: '學測年度', desc: '在正面顯示這個單字出現過的學測學年度 (111～115，只標年度)。' },
  { key: 'showPos', side: 'back', label: '詞性', desc: '背面字義前的詞性標示。' },
  { key: 'showExEn', side: 'back', label: '英文例句', desc: '背面每個字義的英文例句。' },
  { key: 'showExZh', side: 'back', label: '中文翻譯', desc: '例句的中文翻譯；例句挖空的正面提示也會依此設定。' },
  { key: 'showSource', side: 'back', label: '官方級別', desc: '在背面顯示官方級別 (Level 1～6)。' },
  { key: 'showGsat', side: 'back', label: '學測年度', desc: '在背面顯示單字出現過的學測學年度；考題用的字義另外標示是哪幾個學年度 (經人工確認)。' },
  { key: 'showExtended', side: 'back', label: '熟字僻義', desc: '「全部詞條」卡片背面的熟字僻義；關閉後可在卡片上個別展開，未展開的字義不會被評價。「一般字義」模式一律只評價學測考過的字義，其他字義展開後僅供查看。' },
];

const DEFAULTS = {
  frontPos: true, frontSource: false, frontGsat: true,
  showPos: true, showExEn: true, showExZh: true, showSource: true, showGsat: true, showExtended: true,
  autoFlip: false, autoFlipSec: 5,
  cardFont: 'md',
  reduceMotion: false,
  accent: 'us', voiceURI: '', rate: 1, repeat: 1,
  autoSpeak: false, autoSpeakExample: false,
  lastConfig: null,
  gestureHintSeen: false,
  mergeGroups: true,      // 同義不同詞形合併成一張卡 (預設)
};
const BOOL = ['mergeGroups', 'frontPos', 'frontSource', 'frontGsat', 'showPos', 'showExEn', 'showExZh', 'showSource', 'showGsat', 'showExtended', 'autoFlip', 'reduceMotion', 'autoSpeak', 'autoSpeakExample', 'gestureHintSeen'];

function sanitize(s) {
  const out = {};
  if (!s || typeof s !== 'object') return out;
  BOOL.forEach(k => { if (typeof s[k] === 'boolean') out[k] = s[k]; });
  if (FLIP_SECONDS.includes(s.autoFlipSec)) out.autoFlipSec = s.autoFlipSec;
  if (CARD_FONTS.some(f => f.key === s.cardFont)) out.cardFont = s.cardFont;
  if (s.accent === 'us' || s.accent === 'uk') out.accent = s.accent;
  if (typeof s.voiceURI === 'string' && s.voiceURI.length < 300) out.voiceURI = s.voiceURI;
  if (RATES.some(r => r.value === s.rate)) out.rate = s.rate;
  if (REPEATS.includes(s.repeat)) out.repeat = s.repeat;
  if (s.lastConfig && typeof s.lastConfig === 'object') out.lastConfig = sanitizeConfig(s.lastConfig);
  return out;
}

let cur = { ...DEFAULTS, ...sanitize(lsGet(LS_FC_SETTINGS, {})) };
const listeners = new Set();

export function getFc() { return { ...cur }; }
export function setFc(key, value) {
  const next = { ...cur, ...sanitize({ [key]: value }) };
  if (JSON.stringify(next[key]) === JSON.stringify(cur[key])) return;
  cur = next;
  lsSet(LS_FC_SETTINGS, cur);
  listeners.forEach(fn => { try { fn(key, cur); } catch (e) { console.error(e); } });
}
export function resetFcDisplay() {
  FC_DISPLAY.forEach(o => { cur[o.key] = DEFAULTS[o.key]; });
  cur.cardFont = DEFAULTS.cardFont;
  cur.autoFlip = DEFAULTS.autoFlip;
  cur.autoFlipSec = DEFAULTS.autoFlipSec;
  lsSet(LS_FC_SETTINGS, cur);
  listeners.forEach(fn => fn('*', cur));
}
export function onFc(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/* 匯出／匯入時使用(不含上次的學習範圍以外的私人資訊) */
export function exportFc() { return { ...cur }; }
export function importFc(obj) {
  cur = { ...cur, ...sanitize(obj) };
  lsSet(LS_FC_SETTINGS, cur);
  listeners.forEach(fn => fn('*', cur));
}
export function prefersReducedMotion() {
  /* Phase 8：全站「減少動態效果」(<html data-motion>)優先；選「一般」時不跟隨裝置設定 */
  const m = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-motion') : null;
  if (cur.reduceMotion || m === 'reduce') return true;
  if (m === 'full') return false;
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
