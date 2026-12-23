/* ==========================================================================
   Vocabulary 6000 Lab — 程式進入點 (框架沿用 GSAT Vocabulary Lab v8.2.2)
   載入順序：主題與字體 → 學習紀錄(IndexedDB／localStorage)→ 字庫 JSON → 路由
   ========================================================================== */
import * as store from './store.js';
import { loadData, getData, ensureLevelText, allTextLoaded } from './data.js';
import { applyTheme, applyFontScale, applyMotion, getSettings, setSetting, onSettings } from './settings.js';
import { esc, icon, fmtNum, fmtTime, toast, createDrawer } from './ui.js';
import { ROUTES, ROUTE_ALIASES, NAV_GROUPS } from './nav.js';
import { SITE, CREDIT, ABOUT_HREF } from './site.js';
import { isFavAny } from './progress.js';
import { createHomeView } from './views/home.js';
import { createLibraryView } from './views/library.js';
import { createSettingsView } from './views/settings.js';
import { createFlashcardsView } from './views/flashcards.js';
import { createReviewView } from './views/review.js';
import { createQuizView } from './views/quiz.js';
import { createErrorbookView } from './views/errorbook.js';
import { createPlannerView } from './views/planner.js';
import { createAnalyticsView } from './views/analytics.js';
import * as analytics from './analytics/engine.js';
import * as planner from './planner/engine.js';
import * as qstore from './quiz/qstore.js';
import * as srs from './srs/engine.js';
import * as srsSession from './srs/session.js';
import * as mine from './mine/mstore.js';
import * as smart from './mine/smart.js';
import { createMineView } from './views/mine.js';
import { createGsatView } from './views/gsat.js';
import { createToolsView } from './views/tools.js';
import * as speech from './flashcards/speech.js';
import * as pwa from './pwa.js';
import * as favstar from './favstar.js';

const main = document.getElementById('main');
let current = null;
let currentKey = null;
let moreSheet = null;

function currentPath() {
  const h = (location.hash || '#/').replace(/^#/, '').split('?')[0] || '/';
  return ROUTE_ALIASES[h] || h;
}
/* 網址中的區塊定位，例如 #/settings?section=about */
function currentSection() {
  const q = (location.hash || '').split('?')[1] || '';
  const m = /(?:^|&)section=([\w-]+)/.exec(q);
  return m ? m[1] : null;
}
/* 網址中的分頁，例如 #/my?tab=errors(錯題本) */
function currentTab() {
  const q = (location.hash || '').split('?')[1] || '';
  const m = /(?:^|&)tab=([\w-]+)/.exec(q);
  return m ? m[1] : null;
}
function routeFor(path) { return ROUTES.find(x => x.path === path) || ROUTES[0]; }
function currentParam(name) {
  try { return new URLSearchParams((location.hash || '').split('?')[1] || '').get(name); } catch (e) { return null; }
}

/* Phase 8：返回上一頁時回到原本的捲動位置(只在「回到剛剛離開的頁面」時套用，一般點選連結仍從頁首開始) */
const scrollMemo = [];
function rememberScroll(hash) {
  if (!hash) return;
  const i = scrollMemo.findIndex(x => x.hash === hash);
  if (i >= 0) scrollMemo.splice(i, 1);
  scrollMemo.push({ hash, y: window.scrollY });
  if (scrollMemo.length > 12) scrollMemo.shift();
}
let lastHash = null;

function favCount() {
  const d = getData();
  return d ? d.entries.filter(isFavAny).length : 0;
}

function navItem(r, key, cls) {
  const favs = r.key === 'my' ? favCount() : 0;
  return `<a class="${cls}" href="#${r.path}" ${r.key === key ? 'aria-current="page"' : ''}>${icon(r.icon)}<span class="nav-label">${r.label}</span>`
    + (r.ready ? (favs ? `<span class="count" aria-label="${favs} 個收藏">${fmtNum(favs)}</span>` : '') : `<span class="soon">開發中</span>`)
    + `</a>`;
}

/* 錯題本入口 (#/my?tab=errors，與我的單字本同一份資料，不另建錯題資料庫)；在錯題本時只標示這一項為目前頁面 */
function errorsNavItem(cur) {
  return `<a class="nav-item" href="#/my?tab=errors" data-nav="errors" ${cur ? 'aria-current="page"' : ''}>${icon('flag')}<span class="nav-label">錯題本</span></a>`;
}

function groupedNav(key) {
  /* Phase 5.2：側邊欄分組 (學習／我的學習／資源)；未列入分組的路由放在最後，避免遺漏。
     「我的學習」在我的單字本之後另列錯題本；在錯題本時我的單字本不標示為目前頁面 */
  const errorsCur = key === 'my' && currentTab() === 'errors';
  const k = errorsCur ? null : key;
  const used = new Set();
  const html = NAV_GROUPS.map(g => {
    const items = g.keys.map(x => ROUTES.find(r => r.key === x)).filter(Boolean);
    items.forEach(r => used.add(r.key));
    return `<div class="nav-group" role="group" aria-labelledby="nav-g-${g.key}"><div class="nav-group-label" id="nav-g-${g.key}">${esc(g.label)}</div>${items.map(r => navItem(r, k, 'nav-item' + (r.ready ? '' : ' not-ready')) + (g.key === 'mine' && r.key === 'my' ? errorsNavItem(errorsCur) : '')).join('')}</div>`;
  }).join('');
  const rest = ROUTES.filter(r => !used.has(r.key));
  return html + rest.map(r => navItem(r, k, 'nav-item' + (r.ready ? '' : ' not-ready'))).join('');
}

function renderNav() {
  const key = currentKey;
  document.getElementById('side-nav').innerHTML = groupedNav(key);
  const tabs = ROUTES.filter(r => r.tab);
  const inTabs = tabs.some(r => r.key === key);
  document.getElementById('tab-nav').innerHTML = tabs.map(r =>
    `<a class="tab" href="#${r.path}" ${r.key === key ? 'aria-current="page"' : ''}>${icon(r.icon)}<span>${r.tab}</span></a>`).join('')
    /* 「更多」：目前頁面在更多選單裡 (例如我的單字本、設定) 時標示為目前位置 (DF08)。
       可存取名稱以可見文字「更多」開頭；錯題本 (#/my?tab=errors) 讀為「錯題本」 */
    + `<button type="button" class="tab" data-act="more" aria-haspopup="dialog" aria-label="更多${!inTabs && key ? `(目前：${esc(key === 'my' && currentTab() === 'errors' ? '錯題本' : ((ROUTES.find(r => r.key === key) || {}).label || ''))})` : ''}" ${!inTabs && key ? 'aria-current="page"' : ''}>${icon('more')}<span>更多</span></button>`;
  if (moreSheet && moreSheet.isOpen) renderMoreSheet();
}

function renderMoreSheet() {
  /* Phase 5.2 (U-04)：底部導覽已有的 5 個功能不重複列出；「更多」只放其餘功能 (單字本、學習計畫、學習分析、學測對照、工具、設定)，
     另列錯題本捷徑 (#/my?tab=errors，與我的單字本同一份資料，不另建錯題資料庫)。
     個人設定固定排在最後 (錯題本下面)，其餘依 ROUTES 順序 */
  const more = ROUTES.filter(r => !r.tab);
  const errorsCur = currentKey === 'my' && currentTab() === 'errors';
  const item = r => navItem(r, errorsCur ? null : currentKey, 'nav-item' + (r.ready ? '' : ' not-ready'));
  moreSheet.body.innerHTML = `<nav class="more-nav" aria-label="更多功能">${more.filter(r => r.key !== 'settings').map(item).join('')}
      ${errorsNavItem(errorsCur)}${more.filter(r => r.key === 'settings').map(item).join('')}</nav>
    <div class="side-section"><div class="side-label" id="more-theme-label">主題</div><div class="theme-switch" role="group" aria-labelledby="more-theme-label">${themeButtons()}</div></div>
    ${creditLink()}`;
}

/* ---------------- 開發者署名(Phase 2.1)：側邊導覽列底部、行動版「更多」選單、全站頁尾 ---------------- */
function creditLink() {
  return `<a class="side-credit" href="${ABOUT_HREF}" title="關於本站" lang="en">
    <span class="sc-lead">${esc(CREDIT.lead)}</span>
    <span class="sc-name">${esc(CREDIT.author)}</span>
    <span class="sc-school">${esc(CREDIT.school)}</span>
  </a>`;
}
function renderCredit() {
  document.getElementById('side-credit').innerHTML = creditLink();
  /* 頁尾三行依頁面與螢幕寬度顯示(見 app.css「開發者署名」)，同一畫面不重複出現 */
  document.getElementById('site-footer').innerHTML = `<div class="footer-inner">
    <p class="footer-motto" lang="en">${esc(CREDIT.motto)}</p>
    <p class="footer-credit" lang="en"><span>${esc(CREDIT.lead)} <strong>${esc(CREDIT.author)}</strong></span><span class="footer-dot" aria-hidden="true">·</span><span>${esc(CREDIT.school)}</span></p>
    <p class="footer-meta"><span lang="en">${esc(SITE.name)}</span> <span class="footer-ver">v${esc(SITE.version)}</span><span class="footer-dot" aria-hidden="true">·</span><a href="${ABOUT_HREF}">關於本站</a></p>
  </div>`;
}

function themeButtons() {
  const t = getSettings().theme;
  return [['light', '淺色', '淺色', 'sun'], ['dark', '深色', '深色', 'moon'], ['system', '系統', '跟隨系統', 'monitor']].map(([v, l, full, i]) =>
    `<button type="button" data-theme-set="${v}" aria-pressed="${t === v}" title="${full}" aria-label="主題：${full}">${icon(i)}<span class="lbl">${l}</span></button>`).join('');
}
function renderThemeSwitch() {
  document.getElementById('theme-switch').innerHTML = themeButtons();
  if (moreSheet && moreSheet.isOpen) renderMoreSheet();
}

function renderSaveStatus(evt) {
  const s = store.getStatus();
  const el = document.getElementById('save-status');
  const txt = document.getElementById('save-text');
  if (!s.idb && !s.ls) { el.dataset.state = 'error'; txt.textContent = '無法儲存紀錄'; el.title = '瀏覽器封鎖了儲存空間(例如無痕模式)，重新整理後紀錄會遺失。'; return; }
  if ((evt && evt.type === 'error') || s.error) {
    el.dataset.state = 'error'; txt.textContent = s.idb || s.ls ? '已改用備援儲存' : '儲存失敗'; el.title = s.error || '';
    /* Phase 8.1：第一次發生寫入問題時明確提示一次(例如儲存空間不足)，並引導匯出備份；不會自動刪除任何資料 */
    if (!renderSaveStatus.warned) { renderSaveStatus.warned = true; toast('學習紀錄寫入瀏覽器時發生問題(可能是儲存空間不足)。建議到「個人設定 → 資料與隱私」立即匯出備份。', { duration: 9000 }); }
    return;
  }
  el.dataset.state = 'saved';
  txt.textContent = s.lastSavedAt ? `已自動儲存 ${fmtTime(s.lastSavedAt).slice(-5)}` : '學習紀錄自動儲存';
  el.title = `學習紀錄儲存於此瀏覽器(${s.idb ? 'IndexedDB' : ''}${s.idb && s.ls ? ' + ' : ''}${s.ls ? 'localStorage' : ''})`;
}

/* 尚未開放的區塊：只顯示說明，不提供任何操作或假數據 */
function createPlaceholderView(root, r) {
  root.innerHTML = `<div class="view">
    <header class="page-head">
      <h1 class="page-title">${esc(r.label)} <span class="badge soon-badge">開發中</span></h1>
      <p class="page-desc">${esc(r.en)}</p>
    </header>
    <section class="card placeholder">
      ${icon(r.icon, 'placeholder-icon')}
      <h2>這個區塊將在後續階段開放</h2>
      <p>${esc(r.desc || '')}</p>
      <p class="muted">Phase 2 已在學習紀錄中預留這個功能需要的資料結構；妳現在標記的字義熟悉度與收藏，之後都會直接沿用。</p>
      <div class="placeholder-actions">
        <a class="btn primary" href="#/library">${icon('book')}前往分級字庫</a>
        <a class="btn" href="#/my">${icon('star')}我的單字本</a>
      </div>
    </section>
  </div>`;
  return { destroy() {} };
}

/* Phase 3.2：需要顯示例句、搭配詞的頁面在第一次進入前載入各級文字包 (開機只載入摘要核心) */
const TEXT_ROUTES = new Set(['library', 'my', 'flashcards', 'review', 'quiz', 'tools']);
/* 例句最多等 TEXT_WAIT_MS：連線很慢或沒有回應時先開啟頁面 (暫時沒有例句)，例句在背景載入完成後，之後顯示的內容就會有例句 */
const TEXT_WAIT_MS = 5000;
let textLate = false;       // 上一次等待已逾時且仍在背景載入 → 換頁時不再重複等待
let mountSeq = 0;
function mount() {
  const path = currentPath();
  const r = routeFor(path);
  const seq = ++mountSeq;
  if (r.ready && TEXT_ROUTES.has(r.key) && !allTextLoaded() && !textLate) {
    main.innerHTML = '<div class="loading" role="status"><div class="spinner"></div><p>正在載入例句…</p></div>';
    let opened = false;
    const proceed = () => { if (opened) return; opened = true; if (seq === mountSeq) mountNow(path, r); };
    const timer = setTimeout(() => {
      textLate = true;
      if (seq === mountSeq) toast('網路連線較慢，例句稍後才會顯示，其他功能照常使用。', { duration: 5000 });
      proceed();
    }, TEXT_WAIT_MS);
    ensureLevelText().then(res => {
      clearTimeout(timer);
      textLate = false;
      if (!res.ok && !opened) toast('部分級別的例句暫時無法載入(離線且尚未下載)，其他功能照常使用。', { duration: 5000 });
      proceed();
    });
    return;
  }
  mountNow(path, r);
}
function mountNow(path, r) {
  const prevHash = lastHash;
  rememberScroll(prevHash);
  lastHash = location.hash || '#/';
  const back = scrollMemo.length >= 2 && scrollMemo[scrollMemo.length - 2].hash === lastHash ? scrollMemo[scrollMemo.length - 2] : null;
  if (current && current.destroy) current.destroy();
  current = null;
  speech.stop(); // 切換頁面時停止正在播放的語音
  currentKey = r.key;
  document.querySelector('.app').dataset.route = r.key;
  main.innerHTML = '';
  if (moreSheet && moreSheet.isOpen) moreSheet.close();
  if (!r.ready) current = createPlaceholderView(main, r);
  else if (r.key === 'home') current = createHomeView(main);
  else if (r.key === 'library') current = createLibraryView(main, { mode: 'library' });
  else if (r.key === 'my') {
    const tab = currentTab();
    if (tab === 'errors') current = createErrorbookView(main);
    else if (tab === 'list' && currentParam('id')) current = createLibraryView(main, { mode: 'list', listKey: currentParam('id') });
    else if (tab === 'lists' || tab === 'notes' || tab === 'tags') current = createMineView(main, tab);
    else current = createLibraryView(main, { mode: 'my' });
  }
  else if (r.key === 'gsat') current = createGsatView(main);
  else if (r.key === 'tools') current = createToolsView(main);
  else if (r.key === 'settings') current = createSettingsView(main);
  else if (r.key === 'flashcards') current = createFlashcardsView(main);
  else if (r.key === 'review') current = createReviewView(main);
  else if (r.key === 'quiz') current = createQuizView(main);
  else if (r.key === 'planner') current = createPlannerView(main);
  else if (r.key === 'analytics') current = createAnalyticsView(main);
  const pageLabel = r.key === 'my' && currentTab() === 'errors' ? '錯題本' : r.label;
  document.title = (r.key !== 'home' ? pageLabel + '｜' : '') + `${SITE.name}｜${SITE.nameZh}`;
  renderNav();
  window.scrollTo(0, 0);
  if (back && back.y > 0 && r.key !== 'library' && r.key !== 'my') requestAnimationFrame(() => { if (lastHash === back.hash) window.scrollTo(0, back.y); });
  pwa.onRoute(r.key);
  const sec = currentSection();
  const target = sec && main.querySelector(`[data-section="${sec}"]`);
  if (target) {
    target.scrollIntoView({ block: 'start' });
    const h = target.querySelector('[tabindex="-1"]');
    if (h) h.focus({ preventScroll: true });
  }
}

function showError(err) {
  const isFile = location.protocol === 'file:';
  main.innerHTML = `<div class="error-box card">
    <h2>字庫載入失敗</h2>
    ${isFile
      ? `<p>瀏覽器不允許以「直接開啟檔案(file://)」的方式讀取字庫 JSON。請改用以下任一方式開啟：</p>
         <ul><li>部署到 GitHub Pages 後，以網址開啟 <code>/highschoolvocab6000/</code>。</li>
         <li>在專案資料夾的上一層執行 <code>python3 -m http.server</code>，再開啟 <code>http://localhost:8000/highschoolvocab6000/</code>。</li></ul>`
      : !navigator.onLine
        ? `<p>目前沒有網路連線，而且這台裝置還沒有完成離線下載。請連上網路後重新整理；妳的學習紀錄仍保存在這台裝置上。</p>`
        : `<p>無法讀取字庫資料 <code>${esc((err && err.url) || 'data/official.json')}</code> (${esc(err && err.message || '未知錯誤')})。請確認 <code>data/</code> 資料夾已完整上傳，然後重新整理頁面。</p>`}
    <p><button type="button" class="btn" data-act="reload">重新整理</button>
    ${'serviceWorker' in navigator && navigator.serviceWorker.controller ? '<button type="button" class="btn" data-act="repair">修復離線檔案後重新載入</button>' : ''}</p>
    ${'serviceWorker' in navigator && navigator.serviceWorker.controller ? '<p class="section-note">「修復」只會移除本網站的離線快取與背景程式，不會刪除學習紀錄。</p>' : ''}
  </div>`;
  main.querySelector('[data-act="reload"]').addEventListener('click', () => location.reload());
  const rp = main.querySelector('[data-act="repair"]');
  if (rp) rp.addEventListener('click', () => { if (window.__v6kRepair) window.__v6kRepair(); else location.reload(); });
}

async function boot() {
  /* Phase 3：資料版本不一致 (另一個分頁已更新網站或網站剛部署新版) → 不混用新舊資料，提示重新整理 */
  window.addEventListener('v6k-data-mismatch', () => toast('網站資料已更新，請重新整理頁面後再繼續(學習紀錄不受影響)。', { duration: 10000 }));
  applyTheme();
  applyFontScale();
  applyMotion();
  pwa.init();
  renderThemeSwitch();
  renderCredit();
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-theme-set]');
    if (t) setSetting('theme', t.dataset.themeSet);
    /* 已在同一個網址(例如再次點「關於本站」)時，重新定位到該區塊 */
    const same = e.target.closest('a[href*="?section="]');
    if (same && same.getAttribute('href') === location.hash && !e.defaultPrevented) {
      e.preventDefault();
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
    const m = e.target.closest('.tabbar [data-act="more"]');
    if (m) {
      if (!moreSheet) moreSheet = createDrawer({ title: '全部功能', id: 'more-sheet' });
      renderMoreSheet();
      moreSheet.open();
    }
  });
  onSettings(key => { if (key === 'theme' || key === '*') renderThemeSwitch(); });

  /* 全站快捷鍵：Ctrl／⌘＋Z 復原上一個學習紀錄變更(單字卡練習中改為復原單字卡操作) */
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (e.key !== 'z' && e.key !== 'Z')) return;
    const a = document.activeElement;
    if (a && (/input|textarea|select/i.test(a.tagName) || a.isContentEditable)) return;
    if (document.querySelector('.modal-wrap')) return;
    if (current && typeof current.handleUndoShortcut === 'function' && current.handleUndoShortcut()) { e.preventDefault(); return; }
    if (!store.canUndo()) return;
    e.preventDefault();
    const label = store.undo();
    if (label) toast(`已復原：${label}`);
  });

  await store.init();
  bootMark('store');
  renderSaveStatus();
  store.subscribe(evt => {
    renderSaveStatus(evt);
    if (evt.type !== 'saved') renderNav();
  });
  favstar.install(); // 測驗中的個別字義星星收藏 (全站事件委派與狀態同步)

  try {
    await loadData();
    bootMark('data');
  } catch (err) {
    console.error(err);
    currentKey = 'home';
    document.querySelector('.app').dataset.route = 'error';
    renderNav();
    showError(err);
    window.__v6kBooted = 'error';
    return;
  }
  /* Phase 4：智慧複習排程引擎(讀取作答紀錄 → 重建／遷移每個字義的排程)。失敗時不影響其他功能，原始紀錄不會被修改。 */
  try {
    await srsSession.load();
    await srs.init(getData());
    bootMark('srs');
  } catch (err) {
    console.error('[srs] init failed', err);
  }
  srs.subscribe(evt => { if (evt.type !== 'rate' && evt.type !== 'undo') renderNav(); else renderNavSoon(); });
  /* Phase 5：自我測驗紀錄(測驗歷史、作答結果、錯題本)；失敗時不影響其他功能 */
  try { await qstore.init(); } catch (err) { console.error('[quiz] init failed', err); }
  bootMark('quiz');
  /* Phase 6：學習計畫(只讀取既有紀錄計算進度；計畫資料存在 studyPlans 與 meta planDay:*)；失敗時不影響其他功能 */
  try { await planner.init(getData()); } catch (err) { console.error('[planner] init failed', err); }
  bootMark('planner');
  /* Phase 7：學習分析(由既有紀錄即時計算；只另外記錄每日熟悉度快照 meta analyticsDay:*)；失敗時不影響其他功能 */
  try { await analytics.init(getData()); } catch (err) { console.error('[analytics] init failed', err); }
  bootMark('analytics');
  /* Phase 8：個人單字本、筆記、標籤(IndexedDB wordLists＋meta；失敗時不影響其他功能)與智慧單字本 */
  try { await mine.init(getData()); } catch (err) { console.error('[mine] init failed', err); }
  try { smart.init(getData()); } catch (err) { console.error('[smart] init failed', err); }
  bootMark('mine');
  window.addEventListener('hashchange', mount);
  mount();
  bootMark('mount');
  window.__v6kBooted = true;
  pwa.afterBoot();
}
/* Phase 3.3：開機各階段效能標記 (只寫入本頁 performance timeline) */
function bootMark(n) { try { performance.mark('v6k-boot-' + n); } catch (e) { /* noop */ } }
let navTimer = null;
function renderNavSoon() { clearTimeout(navTimer); navTimer = setTimeout(renderNav, 400); }

boot();
