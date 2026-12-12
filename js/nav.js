/* 導覽相關常數與跳轉工具（供各頁面共用，避免循環相依） */
import { defaultState, sanitizeState } from './search.js';
import { getViewState, saveViewState } from './settings.js';

/* 原始五個年度網站（位於 repo 根目錄，lab/ 的上一層；原檔不移動、不修改） */
export const ORIGINAL_SITES = [111, 112, 113, 114, 115].map(year => ({ year, href: `../${year}gsat.html` }));

/*
  平台九大區塊。ready:false 的區塊在導覽中標示「開發中」，
  只顯示說明頁，不提供任何操作或數據。Phase 3 起「單字卡」正式開放，並加入手機底部導覽。
  Phase 4 起「智慧複習」正式開放；手機底部導覽以「複習」取代「設定」（個人設定仍在側邊欄與「更多」選單），維持 6 個按鈕。
  Phase 5 起「自我測驗」正式開放（手機在「更多」選單與總覽卡片；底部導覽維持 6 個按鈕）；錯題本整合在「我的單字本」（#/my?tab=errors）。
  Phase 6 起「學習計畫」正式開放（手機在「更多」選單與總覽的「妳的學習計畫」區塊；底部導覽維持 6 個按鈕）。
  Phase 7 起「學習分析」正式開放（手機在「更多」選單與總覽的「學習分析」摘要卡片；底部導覽維持 6 個按鈕）。
  Phase 8 新增「學測專區」與「學習工具」（列印講義、自動朗讀、資料匯出），都放在側邊欄與「更多」選單；底部導覽維持 6 個按鈕。
*/
export const ROUTES = [
  { path: '/',           key: 'home',       label: '學習總覽',     en: 'Dashboard',          icon: 'home',    ready: true,  tab: '總覽' },
  { path: '/library',    key: 'library',    label: '歷屆學測字庫', en: 'Vocabulary Library', icon: 'book',    ready: true,  tab: '字庫' },
  { path: '/flashcards', key: 'flashcards', label: '單字卡',       en: 'Flashcards',         icon: 'cards',   ready: true,  tab: '單字卡' },
  { path: '/review',     key: 'review',     label: '智慧複習',     en: 'Smart Review',       icon: 'refresh', ready: true,  tab: '複習', desc: '依每個字義的記憶狀態（FSRS）安排間隔複習。' },
  { path: '/quiz',       key: 'quiz',       label: '自我測驗',     en: 'Quiz',               icon: 'target',  ready: true,  desc: '多種題型的自我測驗，並自動整理錯題。' },
  { path: '/planner',    key: 'planner',    label: '學習計畫',     en: 'Study Planner',      icon: 'calendar',ready: true,  desc: '依考試日期與每日時間安排個人化學習計畫。' },
  { path: '/my',         key: 'my',         label: '我的單字本',   en: 'My Vocabulary',      icon: 'star',    ready: true,  tab: '單字本' },
  { path: '/gsat',       key: 'gsat',       label: '學測專區',     en: 'GSAT Insights',      icon: 'layers',  ready: true,  desc: '歷屆高頻字彙、多義字與多詞性、熟字僻義、衍生字與搭配詞、大考中心字彙級別。' },
  { path: '/analytics',  key: 'analytics',  label: '學習分析',     en: 'Analytics',          icon: 'chart',   ready: true,  desc: '學習進度、熟悉度變化、測驗表現、弱點診斷與學習報告。' },
  { path: '/tools',      key: 'tools',      label: '學習工具',     en: 'Tools',              icon: 'printer', ready: true,  desc: '列印單字講義、自動朗讀清單、CSV／JSON 資料匯出。' },
  { path: '/settings',   key: 'settings',   label: '個人設定',     en: 'Settings',           icon: 'sliders', ready: true },
];
export const ROUTE_ALIASES = { '/favorites': '/my' };

/* 以指定條件開啟字庫：保留搜尋範圍與排序，其餘篩選重設後套用 patch */
export function openLibraryWith(patch, view = 'library') {
  const cur = sanitizeState(getViewState(view) || defaultState());
  const next = sanitizeState({ ...defaultState(), scopes: cur.scopes, sort: cur.sort, seed: cur.seed, ...patch });
  saveViewState(view, next);
  const hash = view === 'my' ? '#/my' : '#/library';
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}

/* 接續上次瀏覽：記下要捲動到的詞條，進入頁面後自動定位 */
let pendingScroll = null;
export function setPendingScroll(entryId) { pendingScroll = entryId; }
export function takePendingScroll() { const v = pendingScroll; pendingScroll = null; return v; }
