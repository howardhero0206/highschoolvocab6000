/* 介面設定(主題、字體、顯示選項、檢視模式)與頁面狀態(篩選、排序、最近瀏覽)— 存於 localStorage */
import { lsGet, lsSet, LS_SETTINGS, LS_UI, LS_LASTVIEW } from './store.js';

export const FONT_SCALES = [
  { key: 'sm', label: '小', value: 0.92 },
  { key: 'md', label: '標準', value: 1 },
  { key: 'lg', label: '大', value: 1.12 },
  { key: 'xl', label: '特大', value: 1.26 },
];
export const VIEW_MODES = [
  { key: 'card', label: '卡片', icon: 'cards' },
  { key: 'list', label: '清單', icon: 'list' },
  { key: 'compact', label: '精簡', icon: 'grid' },
];
/* 顯示選項：key、名稱、說明；關閉「答案類」項目時以遮罩呈現，可點擊個別顯示 */
export const DISPLAY_OPTIONS = [
  { key: 'showWord',     label: '英文單字',     desc: '關閉後單字會先遮住，點擊即可顯示，適合看中文回想英文。' },
  { key: 'showMeaning',  label: '中文意思',     desc: '關閉後字義會先遮住，點擊即可顯示，適合看英文回想字義。' },
  { key: 'showPos',      label: '詞性',         desc: '關閉後字義前的詞性改為遮罩，點擊即可顯示。' },
  { key: 'showExEn',     label: '英文例句',     desc: '關閉後英文例句會先遮住，點擊即可顯示。' },
  { key: 'showExZh',     label: '例句中文翻譯', desc: '關閉後例句的中文翻譯會先遮住，點擊即可顯示。' },
  { key: 'showExtended', label: '熟字僻義',     desc: '關閉後只顯示一般字義；每個詞條仍可個別展開熟字僻義。' },
  { key: 'showSource',   label: '官方級別',     desc: '關閉後不顯示 Level 1～6 標籤。' },
  { key: 'showNotes',    label: '個人筆記',     desc: '妳自己寫的筆記與自訂例句(和正式字庫分開顯示)；自我測驗作答前一律不顯示。' },
  { key: 'expandAll',    label: '展開全部',     desc: '開啟後卡片模式直接顯示全部例句，清單模式展開每個詞條的完整內容。' },
];

const DEFAULTS = {
  theme: 'system',     // system | light | dark
  fontScale: 'md',
  viewMode: 'card',
  showWord: true, showMeaning: true, showPos: true, showExEn: true, showExZh: true,
  showExtended: true, showSource: true, expandAll: false, showNotes: true,
  motion: 'system',    // Phase 8：system＝跟隨裝置｜reduce＝減少動態效果｜full＝一般
  homeTools: null,     // Phase 8：首頁學習功能卡片群組 open｜closed。Phase 5.2 首頁改版後不再使用，保留欄位以相容舊設定與備份
  homeDetails: null,   // Phase 5.2：首頁「詳細學習統計」open｜closed；null＝預設收合。選填欄位，舊設定沒有時沿用預設
};
const BOOL_KEYS = DISPLAY_OPTIONS.map(o => o.key);

const listeners = new Set();
let settings = { ...DEFAULTS, ...sanitize(lsGet(LS_SETTINGS, {})) };

function sanitize(s) {
  const out = {};
  if (!s || typeof s !== 'object') return out;
  if (['system', 'light', 'dark'].includes(s.theme)) out.theme = s.theme;
  if (FONT_SCALES.some(f => f.key === s.fontScale)) out.fontScale = s.fontScale;
  if (VIEW_MODES.some(v => v.key === s.viewMode)) out.viewMode = s.viewMode;
  BOOL_KEYS.forEach(k => { if (typeof s[k] === 'boolean') out[k] = s[k]; });
  if (['system', 'reduce', 'full'].includes(s.motion)) out.motion = s.motion;
  if (s.homeTools === 'open' || s.homeTools === 'closed' || s.homeTools === null) out.homeTools = s.homeTools;
  if (s.homeDetails === 'open' || s.homeDetails === 'closed' || s.homeDetails === null) out.homeDetails = s.homeDetails;
  return out;
}

export function getSettings() { return { ...settings }; }
export function setSetting(key, value) {
  settings = { ...settings, ...sanitize({ [key]: value }) };
  lsSet(LS_SETTINGS, settings);
  if (key === 'theme') applyTheme();
  if (key === 'fontScale') applyFontScale();
  if (key === 'motion') applyMotion();
  listeners.forEach(fn => fn(key, settings));
}
/* Phase 8：減少動態效果(跟隨裝置設定或手動開啟)；<html data-motion="reduce"> 由 CSS 關閉動畫與轉場 */
export function reducedMotion() {
  if (settings.motion === 'reduce') return true;
  if (settings.motion === 'full') return false;
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
export function applyMotion() {
  document.documentElement.setAttribute('data-motion', settings.motion === 'reduce' ? 'reduce' : settings.motion === 'full' ? 'full' : 'system');
}
/* Phase 8：恢復顯示設定(主題、字體、顯示選項、動態效果、首頁收合)；不會動到任何學習紀錄 */
export function resetDisplaySettings() {
  settings = { ...DEFAULTS, viewMode: settings.viewMode };
  lsSet(LS_SETTINGS, settings);
  applyTheme(); applyFontScale(); applyMotion();
  listeners.forEach(fn => fn('*', settings));
}
export function importSettings(obj) {
  settings = { ...settings, ...sanitize(obj) };
  lsSet(LS_SETTINGS, settings);
  applyTheme(); applyFontScale(); applyMotion();
  listeners.forEach(fn => fn('*', settings));
}
export function onSettings(fn) { listeners.add(fn); return () => listeners.delete(fn); }

const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
export function resolvedTheme() {
  if (settings.theme === 'dark' || settings.theme === 'light') return settings.theme;
  return mq && mq.matches ? 'dark' : 'light';
}
export function applyTheme() {
  const t = resolvedTheme();
  document.documentElement.setAttribute('data-theme', t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#101827' : '#F1F5FA');
}
export function applyFontScale() {
  const f = FONT_SCALES.find(x => x.key === settings.fontScale) || FONT_SCALES[1];
  document.documentElement.style.setProperty('--fs', String(f.value));
  document.documentElement.setAttribute('data-fontscale', f.key);
}
if (mq) {
  const onChange = () => { if (settings.theme === 'system') { applyTheme(); listeners.forEach(fn => fn('theme', settings)); } };
  if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
}

/* 各頁面(字庫、我的單字本)的篩選與排序狀態 */
export function getViewState(view) {
  const all = lsGet(LS_UI, {});
  return all && typeof all === 'object' && all[view] && typeof all[view] === 'object' ? all[view] : null;
}
export function saveViewState(view, state) {
  const all = lsGet(LS_UI, {}) || {};
  all[view] = state;
  lsSet(LS_UI, all);
}

/* 最近瀏覽位置(只記錄位置，不影響熟悉度) */
export function getLastView() {
  const v = lsGet(LS_LASTVIEW, null);
  return v && typeof v === 'object' && typeof v.entryId === 'string' ? v : null;
}
export function saveLastView(v) { lsSet(LS_LASTVIEW, { ...v, at: Date.now() }); }
