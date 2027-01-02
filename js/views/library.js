/* ==========================================================================
   分級字庫 (全部官方詞條，未核准詞條標示教材建置中)／我的單字本
   搜尋、多條件交叉篩選、排序、三種檢視模式(卡片／清單／精簡)、
   個別字義熟悉度與收藏、批次標記、復原、點擊顯示答案、鍵盤操作、最近瀏覽位置
   ========================================================================== */
import * as store from '../store.js';
import { LEVELS, levelLabel } from '../levels.js';
import { getData, splitPos, POS_GROUPS, TYPE_FILTERS, KIND_LABELS, CONTENT_FILTERS, loadDetail } from '../data.js';
import { ceecLabel } from '../ids.js';
import { SCOPES, SORTS, SENSE_THRESHOLDS, defaultState, sanitizeState, activeFilterCount, hasSenseFilters, filterAndSort, exactMatchTier } from '../search.js';
import { describeLemmas } from '../lemma.js';
import { verbForms } from '../verbforms.js';
import { hintsFor, hintsReady, loadHints } from '../hints.js';
import { getSettings, setSetting, onSettings, getViewState, saveViewState, saveLastView, VIEW_MODES, DISPLAY_OPTIONS, FONT_SCALES } from '../settings.js';
import { entryLevel, entryMarkedCount, isLearned, isFavAny } from '../progress.js';
import { takePendingScroll } from '../nav.js';
import { esc, icon, highlight, normalizeForMatch, fmtNum, toast, createDrawer, modal } from '../ui.js';
import * as srs from '../srs/engine.js';
import { dayIndex, fmtDate as fmtTwDate } from '../srs/time.js';
import { myTabsHTML } from './errorbook.js';
import * as mine from '../mine/mstore.js';
import { resolve as resolveList } from '../mine/smart.js';
import { baseFromSenseIds } from '../mine/model.js';
import { organize, editNote, noteBlockHTML, tagChipsHTML, batchAddToList, batchTag } from '../mine/organize.js';
import { launchList, ACTIONS as LIST_ACTIONS } from '../mine/launch.js';
import { exportListCSV, exportListJSON } from '../tools/export.js';
import * as speech from '../flashcards/speech.js';
import { getFc } from '../flashcards/fcsettings.js';

const BATCH = 30;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');

export function createLibraryView(root, { mode, listKey }) {
  const data = getData();
  const isMy = mode === 'my';
  const isList = mode === 'list';          // Phase 8：單字本(自訂、智慧、標籤)
  let listInfo = isList ? resolveList(listKey) : null;
  let listBase = listInfo ? baseFromSenseIds(listInfo.ids, data) : null;
  function refreshListInfo() { if (!isList) return; listInfo = resolveList(listKey); listBase = listInfo ? baseFromSenseIds(listInfo.ids, data) : new Map(); }
  let state = sanitizeState(getViewState(mode) || defaultState());
  let S = getSettings();

  let result = { items: [], entryCount: 0, senseCount: 0, lemmas: [] };
  let rendered = 0;
  let stale = false;
  let selectMode = false;
  let onlyMatched = true;          // 批次標記時只套用到符合篩選的字義
  const selected = new Set();
  const exOverride = new Map();    // 個別詞條例句展開狀態
  const rowOpen = new Set();       // 清單模式已展開的詞條
  const showAll = new Set();       // 顯示被篩選隱藏的字義
  const extOpen = new Set();       // 隱藏熟字僻義時，個別展開
  const revealed = new Set();      // 已點開的遮罩
  let sheetEntryId = null;
  const cleanups = [];

  /* ------------------------------ 靜態統計(篩選面板數字) ------------------------------ */
  const facet = { years: new Map(), parts: new Map(), origins: new Map(), kinds: new Map(), pos: new Map(), types: new Map(), senses: new Map(), multiPos: 0, repeated: 0, ceec: new Map(), content: new Map() };
  const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  (isMy || isList ? data.entries : data.allEntries).forEach(e => {
    bump(facet.ceec, e.ceecLevel);
    bump(facet.content, (e.senses || []).length ? 'ready' : 'pending');
  });
  data.entries.forEach(e => {
    const ys = new Set(), ps = new Set(), os = new Set();
    e._.sources.forEach(s => { ys.add(s.year); if (s.part) ps.add(s.part.code); os.add(s.origin); });
    ys.forEach(y => bump(facet.years, y));
    ps.forEach(p => bump(facet.parts, p));
    os.forEach(o => bump(facet.origins, o));
    TYPE_FILTERS.forEach(t => { if (t.test(e)) bump(facet.types, t.key); });
    SENSE_THRESHOLDS.forEach(t => { if ((e.senses || []).length >= t) bump(facet.senses, t); });
    if (e._.multiPos) facet.multiPos++;
    if (e._.repeated) facet.repeated++;
    (e.senses || []).forEach(s => {
      bump(facet.kinds, s.kind);
      s._.posGroups.forEach(g => bump(facet.pos, g));
    });
  });
  const origins = ['options', 'passage'].filter(o => facet.origins.has(o));

  /* ------------------------------ 版面 ------------------------------ */
  root.innerHTML = `
  <div class="view wide">
    <header class="page-head">
      <h1 class="page-title">${isList ? '我的單字本' : isMy ? '我的單字本' : '分級字庫'}</h1>
      <p class="page-desc lib-desc">${isList ? '單字本只保存詞條與字義的參照；刪除單字本或移除項目不會影響熟悉度、收藏、複習排程與測驗紀錄。' : isMy
        ? '我的收藏：妳收藏的詞條與字義都在這裡，可以搜尋、篩選、標記熟悉度與批次取消收藏。'
        : `大考中心高中英文參考詞彙表 (111 學年度起適用) ${fmtNum(data.counts.official)} 個官方詞條，依 Level 1～6 分級。已核准 ${fmtNum(data.counts.contentEntries)} 個詞條、${fmtNum(data.counts.approvedSenses)} 個字義${data.counts.contentEntries >= data.counts.official ? '，全部官方詞條都已開放學習。' : '；其餘詞條教材建置中，可先瀏覽詞頭、詞性及級別。'}`}</p>
    </header>
    ${isMy ? myTabsHTML('fav') : isList ? myTabsHTML('lists') : ''}
    ${isList ? '<section class="card wl-head" id="wl-head" aria-live="polite"></section>' : ''}
    <div class="lib">
      <div class="lib-main">
        <div class="toolbar" id="toolbar-${mode}">
          <div class="search">
            ${icon('search')}
            <label class="sr-only" for="q-${mode}">搜尋</label>
            <input class="input" id="q-${mode}" type="search" placeholder="搜尋單字、中文、詞性或例句" title="按 / 可快速移到搜尋框" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
            <button type="button" class="icon-btn clear" data-act="clear-q" aria-label="清除搜尋" hidden>${icon('x', 'icon-sm')}</button>
          </div>
          <div class="scope" role="group" aria-label="搜尋範圍">
            <span class="scope-label">搜尋範圍</span>
            ${SCOPES.map(s => `<button type="button" class="chip" data-scope="${s.key}">${s.label}</button>`).join('')}
          </div>
          <div class="toolrow">
            <label class="sr-only" for="sort-${mode}">排序方式</label>
            <select class="select" id="sort-${mode}">${SORTS.map(s => `<option value="${s.key}">${s.label}</option>`).join('')}</select>
            <button type="button" class="btn sm ghost" data-act="reshuffle" hidden>${icon('shuffle')}重新洗牌</button>
            <div class="toggle-group" role="group" aria-label="檢視模式">
              ${VIEW_MODES.map(v => `<button type="button" data-view="${v.key}" title="${v.label}模式" aria-label="${v.label}">${icon(v.icon)}<span>${v.label}</span></button>`).join('')}
            </div>
            <span class="toolrow-spacer"></span>
            <button type="button" class="btn sm" data-act="expand-all" aria-pressed="false" aria-label="展開全部">${icon('layers')}<span>展開全部</span></button>
            <button type="button" class="btn sm" data-act="open-display" aria-haspopup="dialog" aria-label="顯示">${icon('eye')}<span>顯示</span></button>
            <button type="button" class="btn sm" data-act="select-mode" aria-pressed="false" aria-label="批次操作">${icon('check-square')}<span>批次</span></button>
            ${isList ? '' : `<button type="button" class="btn sm fc-launch" data-act="flashcards" title="以目前的搜尋與篩選結果練習單字卡">${icon('cards')}<span>單字卡</span></button>`}
            <button type="button" class="btn sm" data-act="save-list" title="把目前的搜尋與篩選結果存成新的單字本">${icon('star')}<span>存成單字本</span></button>
            <button type="button" class="btn sm filter-btn" data-act="open-filters" aria-haspopup="dialog" aria-label="篩選">${icon('filter')}<span>篩選</span><span class="badge-count" hidden></span></button>
          </div>
          <div class="letter-bar" role="group" aria-label="字母索引" id="letters-${mode}"></div>
          <div class="toolrow count-row">
            <div class="result-count" aria-live="polite" id="count-${mode}"></div>
            <button type="button" class="btn sm ghost" data-act="undo" disabled aria-label="復原">${icon('undo')}<span>復原</span></button>
          </div>
          <div class="active-filters" id="active-${mode}" hidden></div>
          <div class="select-bar" id="selbar-${mode}" hidden></div>
        </div>
        <div id="list-${mode}" class="list-host" aria-label="詞條列表"></div>
        <div class="list-sentinel" id="sentinel-${mode}"></div>
        <div class="list-more" id="more-${mode}" hidden></div>
      </div>
      <aside class="filter-panel card" aria-label="篩選條件" id="panel-${mode}"></aside>
    </div>
  </div>`;

  const $ = sel => root.querySelector(sel);
  const qInput = $(`#q-${mode}`);
  const listEl = $(`#list-${mode}`);
  const countEl = $(`#count-${mode}`);
  const sortSel = $(`#sort-${mode}`);
  const panel = $(`#panel-${mode}`);
  const activeEl = $(`#active-${mode}`);
  const selbar = $(`#selbar-${mode}`);
  const lettersEl = $(`#letters-${mode}`);
  const moreEl = $(`#more-${mode}`);
  const sentinel = $(`#sentinel-${mode}`);
  const toolbar = $(`#toolbar-${mode}`);

  const filterDrawer = createDrawer({ title: '篩選條件', id: `fdrawer-${mode}` });
  const displayDrawer = createDrawer({ title: '顯示選項', id: `ddrawer-${mode}` });
  const sheet = createDrawer({ title: '詞條內容', id: `sheet-${mode}`, wide: true });
  cleanups.push(() => { filterDrawer.destroy(); displayDrawer.destroy(); sheet.destroy(); });
  sheet.onClose = () => { sheetEntryId = null; stopSaying(); };

  qInput.value = state.q;
  sortSel.value = state.sort;

  /* ------------------------------ 狀態保存(上次使用的篩選條件) ------------------------------ */
  let saveTimer = null;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; saveViewState(mode, state); }, 200);
  }
  cleanups.push(() => { if (saveTimer) { clearTimeout(saveTimer); saveViewState(mode, state); } });

  /* ------------------------------ 篩選面板 ------------------------------ */
  function baseEntries() { return isList ? data.entries.filter(e => listBase && listBase.has(e.entryId)) : isMy ? data.entries.filter(isFavAny) : data.allEntries; }
  function chip(group, value, label, n, extra = '') {
    const cur = state[group];
    const on = Array.isArray(cur) ? cur.includes(value) : cur === value;
    return `<button type="button" class="chip" data-f="${group}" data-v="${esc(String(value))}" aria-pressed="${on}">${extra}${esc(label)}${n != null ? ` <span class="n">${fmtNum(n)}</span>` : ''}</button>`;
  }
  function groupHead(title, key) {
    const v = key ? state[key] : null;
    const active = key && (Array.isArray(v) ? v.length : !!v);
    return `<div class="fgroup-head"><h3 class="fgroup-title">${title}</h3>${active ? `<button type="button" class="link-btn" data-clear="${key}">清除</button>` : ''}</div>`;
  }
  function filtersHTML(withFoot) {
    const base = baseEntries();
    const lc = [0, 0, 0, 0, 0];
    let learned = 0, favN = 0;
    const learnable = base.filter(e => (e.senses || []).length);   // 教材建置中的詞條不列入學習狀態及收藏統計
    learnable.forEach(e => {
      (e.senses || []).forEach(s => lc[store.getSenseLevel(s.senseId)]++);
      if (isLearned(e)) learned++;
      if (isFavAny(e)) favN++;
    });
    return `
      <div class="fgroup">
        ${groupHead('熟悉度(依字義)', 'levels')}
        <div class="chips">${LEVELS.map(l => chip('levels', l.value, l.label, lc[l.value], `<span class="lv-dot lv-${l.value}"></span>`)).join('')}</div>
      </div>
      <div class="fgroup">
        ${groupHead('學習狀態', 'learned')}
        <div class="chips">${chip('learned', 'learned', '已學習', learned)}${chip('learned', 'unlearned', '尚未學習', learnable.length - learned)}</div>
      </div>
      ${isMy ? '' : `<div class="fgroup">
        ${groupHead('收藏', 'fav')}
        <div class="chips">${chip('fav', 'fav', '已收藏', favN)}${chip('fav', 'unfav', '未收藏', learnable.length - favN)}</div>
      </div>`}
      <div class="fgroup">
        ${groupHead('官方級別', 'ceecLevels')}
        <div class="chips">${data.levels.map(n => chip('ceecLevels', n, ceecLabel(n), facet.ceec.get(n) || 0)).join('')}</div>
      </div>
      ${isMy || isList ? '' : `<div class="fgroup">
        ${groupHead('教材狀態', 'content')}
        <div class="chips">${CONTENT_FILTERS.map(c => chip('content', c.key, c.label, facet.content.get(c.key) || 0)).join('')}</div>
        <p class="fgroup-hint">教材經 Howard 核准後才開放學習；建置中的詞條只顯示官方詞頭、詞性及級別。</p>
      </div>`}
      <div class="fgroup">
        ${groupHead('字義類型', 'kinds')}
        <div class="chips">${['original', 'extended'].map(k => chip('kinds', k, KIND_LABELS[k], facet.kinds.get(k) || 0)).join('')}</div>
      </div>
      <div class="fgroup">
        ${groupHead('詞性', 'posGroups')}
        <div class="chips">${POS_GROUPS.map(g => chip('posGroups', g.key, g.label, facet.pos.get(g.key) || 0)).join('')}</div>
      </div>
      <div class="fgroup">
        ${groupHead('字詞類型', 'types')}
        <div class="chips">${TYPE_FILTERS.filter(t => facet.types.has(t.key)).map(t => chip('types', t.key, t.label, facet.types.get(t.key))).join('')}</div>
      </div>
      <div class="fgroup">
        ${groupHead('多義字與多詞性', 'minSenses')}
        <div class="chips">${SENSE_THRESHOLDS.filter(t => t).map(t => chip('minSenses', t, `${t} 個以上字義`, facet.senses.get(t) || 0)).join('')}</div>
        <div class="chips">${chip('multiPos', true, '多詞性字彙', facet.multiPos)}</div>
      </div>
      ${tagFilterHTML()}
      ${withFoot ? `<div class="panel-foot"><button type="button" class="btn sm" data-act="clear-all" ${activeFilterCount(state, isMy) ? '' : 'disabled'}>清除全部篩選</button></div>` : ''}`;
  }
  /* Phase 8：我的標籤(交叉篩選：任一／全部) */
  function tagFilterHTML() {
    if (!mine.isReady()) return '';
    const usage = mine.tagUsage();
    const tags = mine.allTags().filter(t => usage.get(t.id) || state.tags.includes(t.id));
    return `<div class="fgroup">
        ${groupHead('我的標籤', 'tags')}
        ${tags.length ? `<div class="chips">${tags.map(t => chip('tags', t.id, t.name, null, `<span class="my-tag-dot" style="background:${esc(t.color)}" aria-hidden="true"></span>`)).join('')}</div>
        ${state.tags.length > 1 ? `<div class="toggle-group sm" role="group" aria-label="多個標籤的組合方式"><button type="button" data-f="tagMode" data-v="any" aria-pressed="${state.tagMode === 'any'}">任一標籤</button><button type="button" data-f="tagMode" data-v="all" aria-pressed="${state.tagMode === 'all'}">同時具有</button></div>` : ''}`
          : '<p class="fgroup-hint">還沒有加上任何標籤。在詞條或字義的「整理」可以加上標籤。</p>'}
        <p class="fgroup-hint">標籤是妳自己的分類，不是字庫的正式分類。</p>
      </div>`;
  }
  let filtersQueued = false;
  function renderFilters() {
    filtersQueued = false;
    const html = filtersHTML(true);
    panel.innerHTML = html;
    const st = filterDrawer.body.scrollTop;
    filterDrawer.body.innerHTML = filtersHTML(false);
    filterDrawer.body.scrollTop = st;
    filterDrawer.foot.innerHTML = `<button type="button" class="btn" data-act="clear-all">清除全部</button>
      <button type="button" class="btn primary" data-act="close-drawer">顯示 ${fmtNum(result.entryCount)} 個詞條</button>`;
  }
  function queueFilters() { if (!filtersQueued) { filtersQueued = true; requestAnimationFrame(renderFilters); } }

  function onFilterClick(e) {
    const clr = e.target.closest('[data-clear]');
    if (clr) { clearGroup(clr.dataset.clear); return; }
    const act = e.target.closest('[data-act]');
    if (act && act.dataset.act === 'clear-all') { clearAllFilters(); return; }
    if (act && act.dataset.act === 'close-drawer') { filterDrawer.close(); return; }
    const b = e.target.closest('button[data-f]');
    if (!b) return;
    const g = b.dataset.f;
    let v = b.dataset.v;
    if (g === 'years' || g === 'levels' || g === 'minSenses' || g === 'ceecLevels') v = Number(v);
    if (g === 'minSenses') state.minSenses = state.minSenses === v ? 0 : v;
    else if (g === 'tagMode') state.tagMode = v === 'all' ? 'all' : 'any';
    else if (g === 'multiPos' || g === 'repeated') state[g] = !state[g];
    else if (g === 'fav' || g === 'learned') state[g] = state[g] === v ? '' : v;
    else {
      const arr = state[g];
      const i = arr.indexOf(v);
      if (i === -1) arr.push(v); else arr.splice(i, 1);
    }
    update();
  }
  [panel, filterDrawer.el].forEach(el => el.addEventListener('click', onFilterClick));

  function clearGroup(key) {
    if (key === 'minSenses') { state.minSenses = 0; state.multiPos = false; }
    else if (key === 'multiPos' || key === 'repeated') state[key] = false;
    else if (key === 'fav' || key === 'learned' || key === 'letter') state[key] = '';
    else state[key] = [];
    if (key === 'tags') state.tagMode = 'any';
    update();
  }
  function clearAllFilters() {
    const keep = { q: state.q, scopes: state.scopes, sort: state.sort, seed: state.seed };
    state = { ...defaultState(), ...keep };
    update();
    toast('已清除全部篩選條件');
  }

  /* ------------------------------ 顯示選項 ------------------------------ */
  function renderDisplay() {
    displayDrawer.body.innerHTML = `
      <div class="fgroup">
        <div class="fgroup-head"><h3 class="fgroup-title">字體大小</h3></div>
        <div class="toggle-group" role="group" aria-label="字體大小">${FONT_SCALES.map(f => `<button type="button" data-font="${f.key}" aria-pressed="${S.fontScale === f.key}">${f.label}</button>`).join('')}</div>
      </div>
      <div class="fgroup">
        <div class="fgroup-head"><h3 class="fgroup-title">顯示內容</h3></div>
        <p class="fgroup-hint">關閉的答案會以遮罩呈現，點一下即可個別顯示，方便主動回想。</p>
        ${DISPLAY_OPTIONS.map(o => `<label class="switch-row"><span class="switch-text"><span class="t">${o.key === 'expandAll' ? '展開全部(收合全部)' : '顯示' + o.label}</span><span class="d">${o.desc}</span></span>
          <span class="switch"><input type="checkbox" data-disp="${o.key}" ${S[o.key] ? 'checked' : ''}><span class="track"></span></span></label>`).join('')}
      </div>`;
    displayDrawer.foot.innerHTML = `<button type="button" class="btn" data-act="reset-display">恢復預設</button><button type="button" class="btn primary" data-act="close-display">完成</button>`;
  }
  displayDrawer.el.addEventListener('click', e => {
    const f = e.target.closest('button[data-font]');
    if (f) { setSetting('fontScale', f.dataset.font); return; }
    const a = e.target.closest('[data-act]');
    if (a && a.dataset.act === 'close-display') displayDrawer.close();
    if (a && a.dataset.act === 'reset-display') {
      DISPLAY_OPTIONS.forEach(o => setSetting(o.key, o.key !== 'expandAll'));
      setSetting('fontScale', 'md');
    }
  });
  displayDrawer.el.addEventListener('change', e => {
    if (e.target.matches('[data-disp]')) setSetting(e.target.dataset.disp, e.target.checked);
  });

  /* ------------------------------ 已套用條件、字母索引 ------------------------------ */
  function renderActive() {
    const items = [];
    const partLabel = c => (data.parts.find(p => p.code === c) || {}).label || c;
    state.levels.forEach(v => items.push(['levels', v, '字義：' + levelLabel(v)]));
    if (state.learned) items.push(['learned', state.learned, state.learned === 'learned' ? '已學習' : '尚未學習']);
    if (state.fav && !isMy) items.push(['fav', state.fav, state.fav === 'fav' ? '已收藏' : '未收藏']);
    (state.ceecLevels || []).forEach(v => items.push(['ceecLevels', v, ceecLabel(v)]));
    if (state.content) items.push(['content', state.content, (CONTENT_FILTERS.find(c => c.key === state.content) || {}).label || state.content]);
    state.parts.forEach(v => items.push(['parts', v, partLabel(v)]));
    state.origins.forEach(v => items.push(['origins', v, data.originLabels[v] || v]));
    state.kinds.forEach(v => items.push(['kinds', v, KIND_LABELS[v]]));
    state.posGroups.forEach(v => items.push(['posGroups', v, (POS_GROUPS.find(g => g.key === v) || {}).label]));
    state.types.forEach(v => items.push(['types', v, (TYPE_FILTERS.find(t => t.key === v) || {}).label]));
    if (state.minSenses) items.push(['minSenses', state.minSenses, `${state.minSenses} 個以上字義`]);
    if (state.multiPos) items.push(['multiPos', '', '多詞性']);
    if (state.repeated) items.push(['repeated', '', '歷屆重複出現']);
    if (state.letter) items.push(['letter', state.letter, `字母 ${state.letter.toUpperCase()}`]);
    state.tags.forEach(v => { const t = mine.getTag(v); items.push(['tags', v, `標籤：${t ? t.name : '(已刪除)'}`]); });
    activeEl.hidden = !items.length;
    activeEl.innerHTML = items.map(([g, v, l]) =>
      `<button type="button" class="chip on" data-rm="${g}" data-v="${esc(String(v))}" aria-label="移除條件：${esc(l)}">${esc(l)}<span class="x">${icon('x', 'icon-sm')}</span></button>`).join('')
      + (items.length ? `<button type="button" class="link-btn" data-act="clear-all">清除全部篩選</button>` : '');
    const n = activeFilterCount(state, isMy);
    const badge = root.querySelector('.filter-btn .badge-count');
    badge.hidden = !n;
    badge.textContent = n;
  }
  activeEl.addEventListener('click', e => {
    if (e.target.closest('[data-act="clear-all"]')) { clearAllFilters(); return; }
    const b = e.target.closest('[data-rm]');
    if (!b) return;
    const g = b.dataset.rm;
    if (g === 'minSenses') { state.minSenses = 0; update(); }
    else if (['multiPos', 'repeated', 'fav', 'learned', 'letter'].includes(g)) clearGroup(g);
    else {
      let v = b.dataset.v;
      if (g === 'years' || g === 'levels') v = Number(v);
      state[g] = state[g].filter(x => x !== v);
      update();
    }
  });
  function renderLetters() {
    const counts = new Map();
    baseEntries().forEach(e => bump(counts, e._.letter));
    lettersEl.innerHTML = `<button type="button" class="letter all" data-letter="" aria-pressed="${!state.letter}">全部</button>`
      + LETTERS.map(l => {
        const n = counts.get(l) || 0;
        return `<button type="button" class="letter" data-letter="${l}" aria-pressed="${state.letter === l}" ${n ? '' : 'disabled'} title="${l.toUpperCase()}：${n} 個詞條" aria-label="字母 ${l.toUpperCase()}(${n} 個詞條)">${l.toUpperCase()}</button>`;
      }).join('')
      + (counts.get('#') ? `<button type="button" class="letter" data-letter="#" aria-pressed="${state.letter === '#'}" title="非英文字母開頭">#</button>` : '');
  }
  lettersEl.addEventListener('click', e => {
    const b = e.target.closest('[data-letter]');
    if (!b || b.disabled) return;
    state.letter = b.dataset.letter === state.letter ? '' : b.dataset.letter;
    update();
  });

  /* ------------------------------ 工具列 ------------------------------ */
  function renderToolbar() {
    root.querySelectorAll('[data-scope]').forEach(b => b.setAttribute('aria-pressed', state.scopes.includes(b.dataset.scope)));
    root.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', S.viewMode === b.dataset.view));
    root.querySelector('[data-act="reshuffle"]').hidden = state.sort !== 'random';
    root.querySelector('[data-act="clear-q"]').hidden = !qInput.value;
    const sm = root.querySelector('[data-act="select-mode"]');
    sm.setAttribute('aria-pressed', selectMode);
    const ex = root.querySelector('[data-act="expand-all"]');
    ex.setAttribute('aria-pressed', S.expandAll);
    ex.querySelector('span').textContent = S.expandAll ? '收合全部' : '展開全部';
    ex.setAttribute('aria-label', S.expandAll ? '收合全部' : '展開全部'); // Phase 5.2 (U-02)：手機只顯示圖示時仍有可讀名稱
    renderUndo();
  }
  function renderUndo() {
    const u = root.querySelector('[data-act="undo"]');
    u.disabled = !store.canUndo();
    u.title = store.canUndo() ? `復原：${store.undoLabel()}(Ctrl／⌘＋Z)` : '目前沒有可復原的動作';
  }
  /* 輸入的是變化形時，說明為什麼會出現原形 (英文設為隱藏時不顯示，避免先看到答案) */
  function lemmaNoteHTML() {
    if (!S.showWord || !result.lemmas.length) return '';
    const q = nq(), hit = new Set(result.lemmas.map(x => x.e));
    const own = result.items.some(it => !hit.has(it.e) && exactMatchTier(it.e, q) < 2);   // 本身也是另一個收錄的字 (found、left、better)
    const list = describeLemmas(result.lemmas).map(g => `${g.bases.map(b => `<strong lang="en">${esc(b)}</strong>`).join('、')} 的${g.label}`);
    return `<span class="lemma-note">「<span lang="en">${esc(state.q.trim())}</span>」${own ? '也' : ''}是 ${list.join('，也是 ')}</span>`;
  }
  /* 輸入的字沒有收錄時，提示同一詞族的收錄字 (evolutionary → evolution)；點了才改查那個字，不影響目前的結果。
     只在分級字庫顯示；目前的篩選條件會排除的字不提示，避免點了之後沒有結果。英文設為隱藏時不顯示 */
  function hintNoteHTML() {
    if (isMy || isList || !S.showWord || !state.scopes.includes('en')) return '';
    const words = hintsFor(data, nq()).filter(w => filterAndSort(data, { ...state, q: w }, { all: true }).items.some(it => exactMatchTier(it.e, normalizeForMatch(w)) < 2));
    if (!words.length) return '';
    return `<span class="hint-note">字庫沒有收錄「<span lang="en">${esc(state.q.trim())}</span>」。妳要找的是不是 ${words.map(w => `<button type="button" class="link-btn" data-act="hint" data-word="${esc(w)}"><span lang="en">${esc(w)}</span></button>`).join(' 或 ')}？</span>`;
  }
  function renderCount() {
    const total = isList
      ? `(單字本共 ${fmtNum(baseEntries().length)} 個詞條、${fmtNum(listInfo ? listInfo.ids.length : 0)} 個字義)`
      : isMy
      ? `(收藏共 ${fmtNum(baseEntries().length)} 個詞條)`
      : `(官方 ${fmtNum(data.counts.official)} 個詞條；可學習 ${fmtNum(data.counts.entries)} 個詞條、${fmtNum(data.counts.senses)} 個字義)`;
    countEl.innerHTML = `符合 <strong data-count="entries">${fmtNum(result.entryCount)}</strong> 個詞條、<strong data-count="senses">${fmtNum(result.senseCount)}</strong> 個字義`
      + `<span class="count-total">${total}</span>`
      + lemmaNoteHTML() + hintNoteHTML()
      + (stale ? ` <button type="button" class="link-btn" data-act="refresh">${icon('refresh', 'icon-sm')}紀錄已變更，更新結果</button>` : '');
    const close = filterDrawer.foot.querySelector('[data-act="close-drawer"]');
    if (close) close.textContent = `顯示 ${fmtNum(result.entryCount)} 個詞條`;
  }

  let qTimer = null;
  qInput.addEventListener('input', () => {
    root.querySelector('[data-act="clear-q"]').hidden = !qInput.value;
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { state.q = qInput.value; update({ keepScroll: true }); }, 150);
  });
  cleanups.push(() => clearTimeout(qTimer));
  qInput.addEventListener('keydown', e => {
    if (e.key === 'Escape' && qInput.value) { e.stopPropagation(); qInput.value = ''; state.q = ''; update(); }
    if (e.key === 'Enter') { clearTimeout(qTimer); state.q = qInput.value; update({ keepScroll: true }); }
  });
  sortSel.addEventListener('change', () => {
    state.sort = sortSel.value;
    if (state.sort === 'random') state.seed = 1 + Math.floor(Math.random() * 2147483646);
    update();
  });

  toolbar.addEventListener('click', e => {
    const sc = e.target.closest('[data-scope]');
    if (sc) {
      const k = sc.dataset.scope;
      const i = state.scopes.indexOf(k);
      if (i === -1) state.scopes.push(k);
      else if (state.scopes.length > 1) state.scopes.splice(i, 1);
      else { toast('至少需保留一個搜尋範圍'); return; }
      update({ keepScroll: true });
      return;
    }
    const v = e.target.closest('button[data-view]');
    if (v) { setSetting('viewMode', v.dataset.view); return; }
    const a = e.target.closest('[data-act]');
    if (!a || a.disabled) return;
    switch (a.dataset.act) {
      case 'clear-q': qInput.value = ''; state.q = ''; update(); qInput.focus(); break;
      case 'reshuffle': state.seed = 1 + Math.floor(Math.random() * 2147483646); update(); break;
      case 'open-filters': renderFilters(); filterDrawer.open(); break;
      case 'open-display': renderDisplay(); displayDrawer.open(); break;
      case 'select-mode': setSelectMode(!selectMode); break;
      case 'expand-all': setSetting('expandAll', !S.expandAll); break;
      case 'refresh': update({ keepScroll: true }); break;
      case 'hint': {
        clearTimeout(qTimer);
        qInput.value = a.dataset.word; state.q = a.dataset.word; update({ keepScroll: true });
        const first = listEl.querySelector('[data-eid]');       // 按鈕已隨結果更新移除，焦點移到找到的詞條 (不叫出手機鍵盤)
        if (first) first.focus({ preventScroll: true });
        break;
      }
      case 'undo': doUndo(); break;
      case 'save-list': saveResultAsList(); break;
      case 'flashcards':
        // 以目前的搜尋與篩選結果建立單字卡(Phase 3)
        clearTimeout(saveTimer); saveTimer = null; saveViewState(mode, state);
        location.hash = `#/flashcards?from=${isMy ? 'my' : 'library'}`;
        break;
    }
  });
  function doUndo() {
    const label = store.undo();
    if (label) toast(`已復原：${label}`);
  }

  /* 衍生字提示的對照表：第一次進入分級字庫才讀取，讀到後補上提示 */
  let alive = true;
  cleanups.push(() => { alive = false; });
  if (!isMy && !isList && !hintsReady()) loadHints().then(ok => { if (ok && alive && state.q.trim()) renderCount(); });

  cleanups.push(onSettings(key => {
    S = getSettings();
    if (key === 'fontScale') { if (displayDrawer.isOpen) renderDisplay(); return; }
    if (key === 'theme') return;
    revealed.clear();
    if (key === 'expandAll' || key === '*') { exOverride.clear(); rowOpen.clear(); }
    if (key === 'showExtended') extOpen.clear();
    if (displayDrawer.isOpen) renderDisplay();
    renderToolbar();
    rerenderVisible();
    if (sheetEntryId) openSheet(sheetEntryId);
  }));

  /* ------------------------------ 批次標記 ------------------------------ */
  function setSelectMode(on) {
    selectMode = on;
    root.classList.toggle('selecting', on);
    document.body.classList.toggle('selecting', on);
    if (!on) selected.clear();
    renderToolbar();
    renderSelbar();
    rerenderVisible();
  }
  function narrowed() { return hasSenseFilters(state) || !!state.q.trim(); }
  function renderSelbar() {
    selbar.hidden = !selectMode;
    if (!selectMode) { selbar.innerHTML = ''; return; }
    const n = selected.size;
    const dis = n ? '' : 'disabled';
    selbar.innerHTML = `
      <div class="sel-row">
        <span class="sel-count" aria-live="polite">已選 <strong>${fmtNum(n)}</strong> 個詞條</span>
        <button type="button" class="btn sm" data-sel="all">全選結果(${fmtNum(result.entryCount)})</button>
        <button type="button" class="btn sm ghost" data-sel="none" ${dis}>取消選取</button>
        <button type="button" class="btn sm primary sel-done" data-sel="done">完成</button>
      </div>
      <div class="sel-row">
        <span class="opt">字義標記為</span>
        <div class="lvseg" role="group" aria-label="將所選詞條的字義標記為">
          ${LEVELS.map(l => `<button type="button" class="lv-${l.value}" data-sel="level" data-v="${l.value}" ${dis}>${l.label}</button>`).join('')}
        </div>
        <button type="button" class="btn sm ghost" data-sel="clear" ${dis}>取消標記</button>
      </div>
      ${narrowed() ? `<label class="opt sel-only"><input type="checkbox" data-sel="only" ${onlyMatched ? 'checked' : ''}>只套用到符合目前搜尋／篩選條件的字義</label>` : ''}
      <div class="sel-row">
        ${isMy ? '' : `<button type="button" class="btn sm" data-sel="fav" ${dis}>${icon('star')}收藏詞條</button>`}
        <button type="button" class="btn sm" data-sel="unfav" ${dis}>${isMy ? '批次取消收藏' : '取消收藏'}</button>
      </div>
      <div class="sel-row">
        <button type="button" class="btn sm" data-sel="addlist" ${dis}>加入單字本</button>
        ${isList && listInfo && listInfo.editable ? `<button type="button" class="btn sm" data-sel="rmlist" ${dis}>從此單字本移除</button>` : ''}
        <button type="button" class="btn sm" data-sel="tag-on" ${dis}>加上標籤</button>
        <button type="button" class="btn sm ghost" data-sel="tag-off" ${dis}>移除標籤</button>
      </div>`;
  }
  selbar.addEventListener('change', e => { if (e.target.matches('[data-sel="only"]')) onlyMatched = e.target.checked; });
  selbar.addEventListener('click', e => {
    const b = e.target.closest('button[data-sel]');
    if (!b || b.disabled) return;
    const ids = [...selected];
    const items = result.items.filter(it => selected.has(it.e.entryId));
    switch (b.dataset.sel) {
      case 'all': result.items.forEach(it => selected.add(it.e.entryId)); renderSelbar(); syncChecks(); break;
      case 'none': selected.clear(); renderSelbar(); syncChecks(); break;
      case 'done': setSelectMode(false); break;
      case 'level':
      case 'clear': {
        const v = b.dataset.sel === 'clear' ? 0 : Number(b.dataset.v);
        const restrict = narrowed() && onlyMatched;
        const ops = [];
        items.forEach(it => (it.e.senses || []).forEach(s => {
          if (restrict && it.matched && !it.matched.has(s.senseId)) return;
          ops.push({ kind: 'sense', id: s.senseId, entryId: it.e.entryId, level: v });
        }));
        const label = b.dataset.sel === 'clear' ? `取消 ${ids.length} 個詞條的標記` : `${ids.length} 個詞條的字義標記為「${levelLabel(v)}」`;
        const n = store.change(ops, label);
        toast(n ? `已${label}(${fmtNum(n)} 個字義)` : '所選字義已是此狀態', n ? { action: { label: '復原', run: doUndo } } : {});
        break;
      }
      case 'addlist': {
        const restrict = narrowed() && onlyMatched;
        const its = [];
        items.forEach(it => { if (restrict && it.matched) it.matched.forEach(sid => its.push({ k: 's', id: sid })); else its.push({ k: 'e', id: it.e.entryId }); });
        batchAddToList(its, `所選 ${fmtNum(ids.length)} 個詞條${restrict ? '(只加入符合目前條件的字義)' : ''}`);
        break;
      }
      case 'rmlist': {
        const its = [];
        items.forEach(it => (it.matched ? [...it.matched] : (data.senseIdsByEntry.get(it.e.entryId) || [])).forEach(sid => its.push({ k: 's', id: sid })));
        const n = mine.removeFromList(listKey, its);
        toast(n ? `已從「${listInfo.title}」移除 ${fmtNum(ids.length)} 個詞條(熟悉度與學習紀錄不受影響)` : '所選項目不在這個單字本中');
        selected.clear();
        break;
      }
      case 'tag-on':
      case 'tag-off':
        batchTag(ids.map(id => 'e:' + id), b.dataset.sel === 'tag-on');
        break;
      case 'fav':
      case 'unfav': {
        const on = b.dataset.sel === 'fav';
        const ops = ids.map(id => ({ kind: 'entry', id, fav: on }));
        if (!on) items.forEach(it => (it.e.senses || []).forEach(s => { if (store.isSenseFav(s.senseId)) ops.push({ kind: 'sense', id: s.senseId, entryId: it.e.entryId, fav: false }); }));
        const label = `${on ? '收藏' : '取消收藏'} ${ids.length} 個詞條`;
        const n = store.change(ops, label);
        toast(n ? `已${label}` : '所選詞條已是此狀態', n ? { action: { label: '復原', run: doUndo } } : {});
        break;
      }
    }
  });
  function toggleSel(id, el) {
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    const on = selected.has(id);
    el.classList.toggle('selected', on);
    const cb = el.querySelector('.entry-check');
    if (cb) cb.checked = on;
    renderSelbar();
  }
  function syncChecks() {
    listEl.querySelectorAll('[data-eid]').forEach(el => {
      const on = selected.has(el.dataset.eid);
      el.classList.toggle('selected', on);
      const cb = el.querySelector('.entry-check');
      if (cb) cb.checked = on;
    });
  }

  /* ------------------------------ 詞條繪製 ------------------------------ */
  function nq() { return normalizeForMatch(state.q.trim()); }
  function masked(key, html, label, show, cls = '') {
    if (show || revealed.has(key)) return html;
    return `<span class="masked ${cls}" data-reveal="${esc(key)}" data-mask="${esc(label)}" role="button" tabindex="0" aria-label="${esc(label)}"><span class="mask-content">${html}</span></span>`;
  }
  function lvseg(level, act, attrs, label, small, toggleHint) {
    return `<div class="lvseg${small ? ' sm' : ''}" role="group" aria-label="${esc(label)}">${LEVELS.map(l =>
      `<button type="button" class="lv-${l.value}" data-act="${act}" data-v="${l.value}" ${attrs} aria-pressed="${level === l.value}" title="${l.label}${toggleHint && level === l.value && l.value ? '(再按一次取消標記)' : ''}">${small ? `<span aria-hidden="true">${l.short}</span><span class="sr-only">${l.label}</span>` : l.label}</button>`).join('')}</div>`;
  }
  function senseDots(e) {
    return `<span class="sense-dots" aria-hidden="true">${(e.senses || []).map(s => `<span class="lv-dot lv-${store.getSenseLevel(s.senseId)}"></span>`).join('')}</span>`;
  }
  function typeBadge(e) {
    if (e.type === 'phrase') return `<span class="badge" title="字詞類型">${esc(e.subtypeLabel || e.typeLabel || '片語')}</span>`;
    if (e.subtype && e.subtype !== 'single' && e.subtypeLabel) return `<span class="badge" title="字詞類型">${esc(e.subtypeLabel)}</span>`;
    return '';
  }
  function srcLabel(s) { return `${s.year} ${s.part ? s.part.label : ''} · ${s.src}${s.origin === 'passage' ? ' · 題幹／文章' : ''}`; }
  function srcTitle(s) { return `${s.year} 學測｜${s.section ? s.section.label : ''}${s.group ? '｜' + s.group : ''}｜${s.src}｜${s.originLabel || ''}`; }

  function wordInner(e) {
    const q = nq();
    return q && state.scopes.includes('en') ? highlight(e.headword, q) : esc(e.headword);
  }
  function entryLevelHTML(e) {
    const lv = entryLevel(e);
    const total = (e.senses || []).length;
    const marked = entryMarkedCount(e);
    const ls = (e.senses || []).map(s => store.getSenseLevel(s.senseId));
    const uniform = ls.every(x => x === ls[0]) ? ls[0] : -1;
    return `<div class="entry-level">
      <div class="lv-summary" title="詞條熟悉度＝所有字義中最低的熟悉度">
        <span class="lbl">詞條熟悉度</span>
        <span class="lv-now"><span class="lv-dot lv-${lv}"></span>${levelLabel(lv)}</span>
        ${senseDots(e)}
        <span class="lv-count">已標記 ${marked}/${total} 個字義</span>
      </div>
      <div class="lv-actions">
        <span class="lbl">整個單字標記為</span>
        ${lvseg(uniform, 'lv', '', `將 ${e.headword} 的全部字義標記為`, false, false)}
        ${marked ? `<button type="button" class="link-btn" data-act="clear">取消標記</button>` : ''}
      </div>
    </div>`;
  }
  function visibleSenses(e, matched) {
    const id = e.entryId;
    const filterOn = matched && !showAll.has(id);
    let hiddenByFilter = 0, hiddenExt = 0;
    const groups = e._.groups.map(g => {
      let list = g.senses;
      if (filterOn) { const before = list.length; list = list.filter(s => matched.has(s.senseId)); hiddenByFilter += before - list.length; }
      if (!S.showExtended && !extOpen.has(id)) { const before = list.length; list = list.filter(s => s.kind === 'original'); hiddenExt += before - list.length; }
      return { source: g.source, senses: list };
    }).filter(g => g.senses.length);
    return { groups, hiddenByFilter, hiddenExt };
  }
  function showExFor(e) {
    if (S.expandAll) return true;
    if (exOverride.has(e.entryId)) return exOverride.get(e.entryId);
    const q = nq();
    // 搜尋只命中例句時，預設展開該詞條的例句
    return !!(q && state.scopes.includes('ex') && !(state.scopes.includes('en') && e._.hayWord.indexOf(q) !== -1)
      && (e.senses || []).some(s => s._.hay.ex.indexOf(q) !== -1 || s._.hay.exzh.indexOf(q) !== -1));
  }
  function sensesHTML(e, matched) {
    const { groups, hiddenByFilter, hiddenExt } = visibleSenses(e, matched);
    const multi = e._.groups.length > 1 && S.showSource;
    const showEx = showExFor(e);
    let html = groups.map(g => (multi && g.source ? `<div class="src-group"><span class="badge accent" title="${esc(srcTitle(g.source))}">${esc(srcLabel(g.source))}</span></div>` : '')
      + g.senses.map(s => senseHTML(e, s, showEx)).join('')).join('');
    const notes = [];
    if (hiddenByFilter) notes.push(`<button type="button" class="link-btn" data-act="allsenses">另有 ${hiddenByFilter} 個字義不符合目前條件，顯示全部</button>`);
    if (showAll.has(e.entryId) && matched) notes.push(`<button type="button" class="link-btn" data-act="allsenses">只顯示符合條件的字義</button>`);
    if (hiddenExt) notes.push(`<button type="button" class="link-btn" data-act="ext">顯示 ${hiddenExt} 個熟字僻義</button>`);
    if (notes.length) html += `<div class="sense-notes">${notes.join('')}</div>`;
    return html;
  }
  function senseHTML(e, s, showEx) {
    const q = nq();
    const sc = state.scopes;
    const rec = store.getSenseRec(s.senseId);
    const orig = s.kind === 'original';
    const { pos, gap, rest } = splitPos(s);
    const hlDef = q && (sc.includes('en') || sc.includes('zh'));
    const posHTML = pos ? masked(s.senseId + ':p', `<span class="sense-pos">${esc(pos)}</span>`, '詞性', S.showPos, 'mask-pos') + esc(gap) : '';
    const restHTML = masked(s.senseId + ':d', hlDef ? highlight(rest, q) : esc(rest), '點擊顯示中文意思', S.showMeaning, 'mask-def');
    let ex = '';
    if (showEx && s.example && (s.example.en || s.example.zh)) {
      const hlEx = q && sc.includes('ex');
      const en = s.example.en ? `<p class="ex-en">${masked(s.senseId + ':en', hlEx ? highlight(s.example.en, q) : esc(s.example.en), '點擊顯示英文例句', S.showExEn)}</p>` : '';
      const zh = s.example.zh ? `<p class="ex-zh">${masked(s.senseId + ':zh', hlEx ? highlight(s.example.zh, q) : esc(s.example.zh), '點擊顯示中文翻譯', S.showExZh)}</p>` : '';
      ex = `<div class="sense-ex${orig ? ' orig' : ''}">${en}${zh}</div>`;
    }
    const time = rec.lastStudiedAt ? `<span class="sense-time" title="首次學習 ${fmtFull(rec.firstStudiedAt)}｜最近學習 ${fmtFull(rec.lastStudiedAt)}">最近學習 ${fmtDate(rec.lastStudiedAt)}</span>` : '';
    const srsChip = srsChipHTML(s.senseId);
    return `<div class="sense${orig ? ' orig' : ''}" data-sid="${esc(s.senseId)}" tabindex="-1">
      <div class="sense-main">
        <div class="sense-kind"><span class="k${orig ? ' orig' : ''}">${esc(s.slotLabel || (orig ? '一般字義' : '熟字僻義'))}</span>${S.showSource ? gsatSenseChip(s) : ''}${time}${srsChip}${tagChipsHTML(mine.isReady() ? mine.tagsOf('s:' + s.senseId) : [])}</div>
        <p class="sense-def">${posHTML}${restHTML}</p>
      </div>
      <div class="sense-ctrl">
        ${lvseg(rec.level, 'slv', `data-sid="${esc(s.senseId)}"`, `字義熟悉度：${s.text}`, true, true)}
        <button type="button" class="icon-btn fav-btn sm" data-act="sfav" data-sid="${esc(s.senseId)}" aria-pressed="${rec.fav}" aria-label="${rec.fav ? '取消收藏此字義' : '收藏此字義'}" title="${rec.fav ? '取消收藏此字義' : '收藏此字義'}">${icon('star')}</button>
        <button type="button" class="icon-btn org-btn sm" data-act="sorg" data-sid="${esc(s.senseId)}" aria-label="整理此字義：加入單字本、標籤、筆記" title="整理此字義">${icon('more')}</button>
      </div>
      ${ex}
      ${noteBlockHTML('s:' + s.senseId)}
    </div>`;
  }
  /* Phase 4：智慧複習排程(每個字義獨立)；沒有排程的字義不顯示 */
  function srsChipHTML(sid) {
    const st = srs.isReady() ? srs.getState(sid) : null;
    if (!st || !st.due) return '';
    const now = Date.now();
    const d = dayIndex(st.due) - dayIndex(now);
    const txt = d < 0 ? '複習已逾期' : d === 0 ? '今天複習' : `下次複習 ${fmtTwDate(st.due)}`;
    return `<span class="sense-srs${d <= 0 ? ' due' : ''}" title="智慧複習：已複習 ${st.reviews} 次，下次複習 ${fmtFull(st.due)}">${icon('refresh', 'icon-sm')}${txt}</span>`;
  }
  /* 歷屆學測對照 (字義層)：這個字義是哪幾個學年度學測考題用的字義 (ChatGPT 逐筆判定、Howard 確認) */
  function gsatSenseChip(s) {
    const ys = (s._ && s._.gsatYears) || [];
    if (!ys.length) return '';
    return `<span class="sense-gsat" title="這個字義是 ${ys.join('、')} 學年度學測考題用的字義 (經人工確認)">學測 ${esc(ys.join('・'))}</span>`;
  }
  /* 歷屆學測對照：出現的學測學年度 (詞頭／詞性相符；考題用的字義標在各字義旁) */
  function gsatBadge(e) {
    const ys = (e._ && e._.years) || [];
    if (!ys.length) return '';
    return `<span class="gsat-badge" title="出現在 ${ys.join('、')} 學年度學測 (GSAT Vocabulary Lab 111～115 學測字庫，共 ${e._.freq} 筆出處)">學測 ${esc(ys.join('・'))}</span>`;
  }
  function headerHTML(e, opts = {}) {
    const id = e.entryId;
    const fav = store.isEntryFav(id);
    const posLine = e.officialPos ? masked(id + ':pp', `<span class="badge outline" title="官方詞性">${esc(e.officialPos)}</span>`, '詞性', S.showPos, 'mask-pos') : '';
    const pending = !(e.senses || []).length;
    const srcBadges = `<div class="entry-meta">${S.showSource ? `<span class="ceec-badge" title="大考中心高中英文參考詞彙表 官方級別">${esc(ceecLabel(e.ceecLevel))}</span>` : ''}${pending ? '<span class="content-pending" title="教材尚未完成審查核准，暫不開放學習">教材建置中</span>' : ''}${S.showSource ? gsatBadge(e) : ''}${phoneticsHTML(e)}</div>`;
    return `<div class="entry-head">
        ${selectMode && !opts.inSheet ? `<input type="checkbox" class="entry-check" aria-label="選取 ${esc(e.headword)}" ${selected.has(id) ? 'checked' : ''}>` : ''}
        <div class="entry-title">
          <div class="entry-word-row"><h3 class="entry-word">${masked(id + ':w', wordInner(e), '點擊顯示英文', S.showWord, 'mask-word')}</h3>${typeBadge(e)}${posLine}</div>
          ${srcBadges}
          ${tagChipsHTML(mine.isReady() ? mine.tagsOf('e:' + id) : [])}
        </div>
        ${pending ? '' : `<button type="button" class="icon-btn org-btn" data-act="org" aria-label="整理詞條：加入單字本、標籤、筆記" title="整理：加入單字本、標籤、筆記">${icon('layers')}</button>
        <button type="button" class="icon-btn fav-btn" data-act="fav" aria-pressed="${fav}" aria-label="${fav ? '取消收藏詞條' : '收藏詞條'}" title="${fav ? '取消收藏詞條' : '收藏詞條'}">${icon('star')}</button>`}
      </div>
      ${verbFormsHTML(e)}
      ${noteBlockHTML('e:' + id)}`;
  }
  /* 動詞三態：原形 – 過去式 – 過去分詞。英文隱藏時整列遮住 (中文隱藏時，帶有意思說明的 lie、hang 等也遮住)；詞性隱藏時不顯示，避免先看出是動詞 */
  function verbFormsHTML(e) {
    const sets = S.showPos ? verbForms(e) : [];
    if (!sets.length) return '';
    const q = state.scopes.includes('en') ? nq() : '';
    const part = (label, list, base) => `<span class="sr-only">${label}：</span><span lang="en">${list.map(f =>
      `<span class="vf-w">${f !== base && f.toLowerCase() === q ? `<mark>${esc(f)}</mark>` : esc(f)}</span>`).join('/<wbr>')}</span>`;   // 輸入的變化形 (struck) 在三態中標示
    const html = `<span class="vf-sets">${sets.map(x => `<span class="vf-set">${[
      `${part('原形', [x.base], x.base)}${x.now ? ` <span class="vf-note" lang="en">(${esc(x.now)})</span>` : ''}`,
      ...(x.past.length ? [part('過去式', x.past, x.base)] : []),
      ...(x.pp.length ? [part('過去分詞', x.pp, x.base)] : []),
    ].join('<span class="vf-sep" aria-hidden="true"> – </span>')}${x.note ? ` <span class="vf-note">${esc(x.note)}</span>` : ''}</span>`).join('')}</span>`;
    return `<div class="verb-forms" title="原形 – 過去式 – 過去分詞"><span class="vf-label">動詞三態</span>${masked(e.entryId + ':vf', html, '點擊顯示動詞三態', S.showWord && (S.showMeaning || !sets.some(x => x.note)), 'mask-vf')}</div>`;
  }
  function exFootHTML(e) {
    const exCount = (e.senses || []).filter(s => s.example && (s.example.en || s.example.zh)).length;
    if (S.expandAll || !exCount) return '';
    const open = showExFor(e);
    return `<div class="entry-foot"><button type="button" class="ex-toggle" data-act="ex" data-open="${open ? 1 : 0}" aria-expanded="${open}">${open ? '收合例句' : `展開例句(${exCount})`}${icon('chevron')}</button></div>`;
  }
  /* 詞形音標 (已核准詞形才有) */
  function phoneticsHTML(e) {
    const fs = (e.forms || []).filter(f => (f.kk || []).length || (f.ipa || []).length);
    if (!fs.length) return '';
    return fs.map(f => `<span class="phon" lang="en" title="KK 音標／IPA">${e.forms.length > 1 ? `<b>${esc(f.text)}</b> ` : ''}${esc((f.kk || []).join(' '))}${(f.ipa || []).length ? ` <span class="phon-ipa">${esc(f.ipa.join(' '))}</span>` : ''}</span>${sayBtnHTML(e, f)}`).join('');
  }
  /* Phase 5.2 (U-05／A-13)：詞條詳細的英文發音。重用單字卡／智慧複習的語音服務 (flashcards/speech.js) 與口音、語音、速度設定；
     每個已核准詞形各一個按鈕，播放該詞形；裝置不支援語音時按鈕標示不可用並說明原因，不顯示虛假的播放成功 */
  function sayBtnHTML(e, f) {
    const ok = speech.supported();
    const named = S.showWord || (e.forms || []).length > 1;
    const label = ok ? (named ? `播放 ${f.text} 的發音` : '播放英文發音') : '這個瀏覽器不支援語音播放';
    return `<button type="button" class="icon-btn say-btn" data-act="say" data-say="${esc(f.text)}" aria-label="${esc(label)}" title="${esc(label)}"${ok ? '' : ' aria-disabled="true"'}>${icon('sound', 'icon-sm')}</button>`;
  }
  let sayingBtn = null;
  function stopSaying() {
    speech.stop();
    if (sayingBtn) { sayingBtn.classList.remove('speaking'); sayingBtn = null; }
  }
  function sayForm(btn) {
    if (!speech.supported()) { toast('這個瀏覽器不支援語音播放。'); return; }
    stopSaying();
    const fc = getFc();
    const done = () => { if (sayingBtn === btn) { btn.classList.remove('speaking'); sayingBtn = null; } };
    const started = speech.speak(btn.dataset.say, { accent: fc.accent, voiceURI: fc.voiceURI, rate: fc.rate, repeat: 1, onend: done });
    if (!started) { toast('無法播放這個詞形的發音。'); return; }
    sayingBtn = btn; btn.classList.add('speaking');
    if (!speech.englishVoices().length) toast('目前找不到英文語音。請到「個人設定 → 語音」試聽或選擇其他語音。');
  }
  cleanups.push(stopSaying);
  function pendingHTML(e) {
    return `<div class="pending-note"><p>${icon('info', 'icon-sm')}此詞條的中文字義、例句及音標正在編寫及審查中，核准後才會開放單字卡、複習及測驗。</p>
      ${e.variants && e.variants.length > 1 ? `<p class="section-note">搜尋形式：<span lang="en">${esc(e.variants.join('、'))}</span></p>` : ''}</div>`;
  }
  /* 詳細教材 (延遲載入)：全部例句、搭配詞、同反義字、文法、衍生字、易混淆字 */
  function detailHTML(e) {
    if (!e.hasDetail) return '';
    if (!e.detail) return `<div class="entry-detail"><button type="button" class="link-btn" data-act="detail">${icon('chevron', 'icon-sm')}顯示詳細教材 (全部例句、搭配詞、衍生字…)</button></div>`;
    const d = e.detail;
    const words = arr => (arr || []).map(w => `<span lang="en">${esc(w.word)}</span>${w.meaningZh ? ` ${esc(w.meaningZh)}` : ''}`).join('、');
    const senseBlocks = (e.senses || []).map(s => {
      const x = (d.senses || {})[s.senseId] || {};
      const exs = (x.examples || []).map(ex => `<li><p class="ex-en" lang="en">${esc(ex.en)}</p><p class="ex-zh">${esc(ex.zh)}</p></li>`).join('');
      const cols = (x.collocations || []).map(c => `<li><span lang="en">${esc(c.text)}</span> ${esc(c.meaningZh || '')}</li>`).join('');
      const g = s.grammar ? Object.entries(s.grammar).filter(([k]) => k !== 'noteZh' && k !== 'verbPatterns').map(([k, v]) => `${esc(k)}: ${esc(String(v))}`).join('・') : '';
      return `<div class="detail-sense"><h4><span class="sense-pos">${esc(s.posRaw || '')}</span> ${esc(s.meaningZh || '')}</h4>
        ${exs ? `<ul class="detail-ex">${exs}</ul>` : ''}
        ${cols ? `<p class="detail-label">搭配詞</p><ul class="detail-col">${cols}</ul>` : ''}
        ${(x.synonyms || []).length ? `<p class="detail-label">同義字</p><p>${words(x.synonyms)}</p>` : ''}
        ${(x.antonyms || []).length ? `<p class="detail-label">反義字</p><p>${words(x.antonyms)}</p>` : ''}
        ${g ? `<p class="section-note">${g}</p>` : ''}
        ${(x.grammarNotes || []).map(n => `<p class="section-note">${esc(n.textZh)}</p>`).join('')}</div>`;
    }).join('');
    return `<div class="entry-detail open">${senseBlocks}
      ${(d.derivatives || []).length ? `<p class="detail-label">衍生字</p><p>${d.derivatives.map(w => `<span lang="en">${esc(w.word)}</span> ${esc(w.pos || '')} ${esc(w.meaningZh || '')}`).join('、')}</p>` : ''}
      ${(d.confusables || []).length ? `<p class="detail-label">易混淆字</p>${d.confusables.map(c => `<p><span lang="en">${esc(c.word)}</span>：${esc(c.distinctionZh)}</p>`).join('')}` : ''}
      ${(d.usageNotes || []).map(n => `<p class="section-note">${esc(n.textZh)}</p>`).join('')}
    </div>`;
  }
  function cardHTML(it, opts = {}) {
    const e = it.e;
    const cls = 'entry' + (opts.inSheet ? ' in-sheet' : '') + (selected.has(e.entryId) && !opts.inSheet ? ' selected' : '') + ((e.senses || []).length ? '' : ' pending');
    if (!(e.senses || []).length) {
      return `<article class="${cls}" data-eid="${e.entryId}" tabindex="0" aria-label="${S.showWord ? esc(e.headword) + ' 詞條 (教材建置中)' : '詞條'}">
      ${headerHTML(e, opts)}
      ${pendingHTML(e)}
    </article>`;
    }
    return `<article class="${cls}" data-eid="${e.entryId}" tabindex="0" aria-label="${S.showWord ? esc(e.headword) + ' 詞條' : '詞條'}">
      ${headerHTML(e, opts)}
      ${entryLevelHTML(e)}
      <div class="senses">${sensesHTML(e, it.matched)}</div>
      ${exFootHTML(e)}
      ${detailHTML(e)}
    </article>`;
  }
  function firstMeaning(e, matched) {
    const ss = e.senses || [];
    const s = ss.find(x => x.kind === 'original' && (!matched || matched.has(x.senseId))) || ss.find(x => !matched || matched.has(x.senseId)) || ss[0];
    return s ? splitPos(s) : { pos: null, rest: '' };
  }
  function rowHTML(it) {
    const e = it.e;
    const id = e.entryId;
    const open = rowOpen.has(id) || S.expandAll;
    const lv = entryLevel(e);
    const fm = firstMeaning(e, it.matched);
    const efav = store.isEntryFav(id);
    return `<article class="row${selected.has(id) ? ' selected' : ''}${open ? ' open' : ''}" data-eid="${id}" tabindex="0" aria-label="${S.showWord ? esc(e.headword) + ' 詞條' : '詞條'}">
      <div class="row-line">
        ${selectMode ? `<input type="checkbox" class="entry-check" aria-label="選取 ${esc(e.headword)}" ${selected.has(id) ? 'checked' : ''}>` : ''}
        <button type="button" class="row-main" data-act="row" aria-expanded="${open}">
          <span class="row-word">${S.showWord ? wordInner(e) : '<span class="row-hidden">英文已隱藏</span>'}</span>
          ${S.showPos && fm.pos ? `<span class="row-pos">${esc(fm.pos)}</span>` : ''}
          <span class="row-meaning">${!(e.senses || []).length ? `<span class="row-pos">${esc(e.officialPos || '')}</span><span class="content-pending">教材建置中</span>` : S.showMeaning ? esc(fm.rest) : '<span class="row-hidden">中文已隱藏，展開後點擊顯示</span>'}${(e.senses || []).length > 1 ? `<span class="row-more">＋${(e.senses || []).length - 1} 個字義</span>` : ''}</span>
        </button>
        ${S.showSource ? `<span class="row-src">${esc(ceecLabel(e.ceecLevel))}</span>` : ''}
        <span class="row-level" title="詞條熟悉度：${levelLabel(lv)}"><span class="lv-dot lv-${lv}"></span><span class="row-level-t">${levelLabel(lv)}</span></span>
        ${!(e.senses || []).length ? '' : `<button type="button" class="icon-btn fav-btn${!efav && isFavAny(e) ? ' partial' : ''}" data-act="fav" aria-pressed="${efav}" aria-label="${efav ? '取消收藏詞條' : '收藏詞條'}" title="${efav ? '取消收藏詞條' : (isFavAny(e) ? '已收藏部分字義；點擊收藏整個詞條' : '收藏詞條')}">${icon('star')}</button>`}
        <span class="row-chev" aria-hidden="true">${icon('chevron')}</span>
      </div>
      ${open ? ((e.senses || []).length ? `<div class="row-detail">${verbFormsHTML(e)}${entryLevelHTML(e)}<div class="senses">${sensesHTML(e, it.matched)}</div>${exFootHTML(e)}${detailHTML(e)}</div>` : `<div class="row-detail">${pendingHTML(e)}</div>`) : ''}
    </article>`;
  }
  function tileHTML(it) {
    const e = it.e;
    const id = e.entryId;
    const lv = entryLevel(e);
    const fm = firstMeaning(e, it.matched);
    return `<article class="tile${selected.has(id) ? ' selected' : ''}" data-eid="${id}" tabindex="0" aria-label="${S.showWord ? esc(e.headword) + ' 詞條' : '詞條'}，按 Enter 開啟">
      ${selectMode ? `<input type="checkbox" class="entry-check" aria-label="選取 ${esc(e.headword)}" ${selected.has(id) ? 'checked' : ''}>` : ''}
      <button type="button" class="tile-main" data-act="open" tabindex="-1">
        <span class="tile-word">${S.showWord ? wordInner(e) : '<span class="row-hidden">英文已隱藏</span>'}</span>
        <span class="tile-meaning">${!(e.senses || []).length ? `<span class="row-pos">${esc(e.officialPos || '')}</span> <span class="content-pending">教材建置中</span>` : `${S.showPos && fm.pos ? `<span class="row-pos">${esc(fm.pos)}</span>` : ''}${S.showMeaning ? esc(fm.rest) : '<span class="row-hidden">中文已隱藏</span>'}`}</span>
        <span class="tile-foot"><span class="lv-dot lv-${lv}"></span><span>${levelLabel(lv)}</span>${senseDots(e)}${isFavAny(e) ? `<span class="tile-fav" title="已收藏">${icon('star', 'icon-sm')}</span>` : ''}</span>
      </button>
    </article>`;
  }
  function itemHTML(it) {
    return S.viewMode === 'list' ? rowHTML(it) : S.viewMode === 'compact' ? tileHTML(it) : cardHTML(it);
  }

  /* ------------------------------ 列表繪製(分批載入，避免一次繪製全部字義) ------------------------------ */
  function container() { return listEl.firstElementChild; }
  function hostClass() { return S.viewMode === 'list' ? 'row-list' : S.viewMode === 'compact' ? 'tile-grid' : 'entry-list'; }
  function renderMore() {
    const c = container();
    if (!c || !c.matches('.row-list, .tile-grid, .entry-list') || rendered >= result.items.length) { moreEl.hidden = true; return; }
    const next = result.items.slice(rendered, rendered + BATCH);
    c.insertAdjacentHTML('beforeend', next.map(itemHTML).join(''));
    rendered += next.length;
    moreEl.hidden = rendered >= result.items.length;
    moreEl.innerHTML = rendered < result.items.length ? `<button type="button" class="btn sm ghost" data-act="more">已顯示 ${fmtNum(rendered)} / ${fmtNum(result.items.length)} 個詞條，載入更多</button>` : '';
  }
  moreEl.addEventListener('click', e => { if (e.target.closest('[data-act="more"]')) renderMore(); });
  function renderList(count) {
    rendered = 0;
    if (!result.items.length) {
      const noFav = isMy && !data.entries.some(isFavAny);
      if (isList && (!listInfo || !listInfo.ids.length)) {
        listEl.innerHTML = `<div class="empty-state card">${icon('star')}<h3>${listInfo ? '這個單字本目前沒有字彙' : '找不到這個單字本'}</h3><p>${listInfo && listInfo.kind === 'smart' ? '智慧單字本會依妳的學習紀錄自動更新，開始學習後就會出現字彙。' : '在字庫中按詞條或字義旁的「整理」，或用「批次」選取後加入單字本。'}</p><a class="btn primary" href="#/library">前往分級字庫</a> <a class="btn" href="#/my?tab=lists">全部單字本</a></div>`;
        moreEl.hidden = true;
        return;
      }
      listEl.innerHTML = noFav
        ? `<div class="empty-state card">${icon('star')}<h3>還沒有收藏任何詞條或字義</h3><p>在字庫中點選詞條或字義旁的星號，就能加入我的單字本。</p><a class="btn primary" href="#/library">前往分級字庫</a></div>`
        : `<div class="empty-state card">${icon('search')}<h3>沒有符合條件的詞條</h3><p>試著換個關鍵字，或放寬篩選條件。</p><button type="button" class="btn" data-act="reset-all">清除搜尋與篩選</button></div>`;
      moreEl.hidden = true;
      return;
    }
    listEl.innerHTML = `<div class="${hostClass()}"></div>`;
    const target = Math.max(count || 0, BATCH);
    while (rendered < Math.min(target, result.items.length)) renderMore();
    queueFill();
  }
  function rerenderVisible() {
    const y = window.scrollY;
    renderList(rendered);
    window.scrollTo(0, y);
  }

  /* 接近列表底部時載入下一批；若載入後仍在範圍內(例如精簡模式一批較矮)就繼續載入 */
  let fillQueued = false;
  function fill() {
    fillQueued = false;
    if (destroyed || rendered >= result.items.length) return;
    if (sentinel.getBoundingClientRect().top < window.innerHeight + 900) {
      renderMore();
      if (rendered < result.items.length && !fillQueued) { fillQueued = true; requestAnimationFrame(fill); }
    }
  }
  function queueFill() { if (!fillQueued) { fillQueued = true; requestAnimationFrame(fill); } }
  let destroyed = false;
  cleanups.push(() => { destroyed = true; });
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(ents => { if (ents.some(x => x.isIntersecting)) queueFill(); }, { rootMargin: '900px 0px' });
    io.observe(sentinel);
    cleanups.push(() => io.disconnect());
  }

  function itemFor(id) { return result.items.find(it => it.e.entryId === id) || { e: data.byId.get(id), matched: null }; }

  /* 重新繪製單一詞條(列表與內容面板)，並把焦點還原到原本的按鈕 */
  function replaceEntry(id) {
    const it = itemFor(id);
    if (!it.e) return;
    const fix = (el, html) => {
      if (!el) return;
      const active = document.activeElement;
      let desc = null;
      if (active && el.contains(active)) desc = { act: active.dataset.act, v: active.dataset.v, sid: active.dataset.sid, root: active === el, sense: active.classList.contains('sense') };
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      const fresh = tmp.firstElementChild;
      el.replaceWith(fresh);
      if (desc) {
        let target = fresh;
        if (!desc.root) {
          let sel = null;
          if (desc.act) sel = `[data-act="${desc.act}"]` + (desc.v != null ? `[data-v="${desc.v}"]` : '') + (desc.sid ? `[data-sid="${CSS.escape(desc.sid)}"]` : '');
          else if (desc.sense && desc.sid) sel = `.sense[data-sid="${CSS.escape(desc.sid)}"]`;
          target = (sel && fresh.querySelector(sel)) || fresh;
        }
        target.focus({ preventScroll: true });
      }
    };
    fix(listEl.querySelector(`[data-eid="${CSS.escape(id)}"]`), itemHTML(it));
    if (sheetEntryId === id) fix(sheet.body.querySelector(`[data-eid="${CSS.escape(id)}"]`), cardHTML(it, { inSheet: true }));
  }

  function openSheet(id) {
    const it = itemFor(id);
    if (!it.e) return;
    stopSaying(); // 切換詞條時停止前一個發音
    sheetEntryId = id;
    sheet.setTitle('詞條內容');
    sheet.body.innerHTML = cardHTML(it, { inSheet: true });
    const i = result.items.findIndex(x => x.e.entryId === id);
    sheet.foot.innerHTML = `<button type="button" class="btn" data-act="sheet-prev" ${i > 0 ? '' : 'disabled'}>${icon('chevron', 'rot90')}上一個</button>
      <span class="sheet-pos">${i >= 0 ? `${fmtNum(i + 1)} / ${fmtNum(result.items.length)}` : ''}</span>
      <button type="button" class="btn" data-act="sheet-next" ${i >= 0 && i < result.items.length - 1 ? '' : 'disabled'}>下一個${icon('chevron', 'rot-90')}</button>`;
    if (!sheet.isOpen) sheet.open();
    saveLastView({ view: mode, entryId: id, headword: it.e.headword });
  }
  sheet.foot.addEventListener('click', e => {
    const a = e.target.closest('[data-act]');
    if (!a || a.disabled || !sheetEntryId) return;
    const i = result.items.findIndex(it => it.e.entryId === sheetEntryId);
    const j = a.dataset.act === 'sheet-next' ? i + 1 : i - 1;
    if (j >= 0 && j < result.items.length) {
      openSheet(result.items[j].e.entryId);
      const b = sheet.foot.querySelector(`[data-act="${a.dataset.act}"]`);
      (b && !b.disabled ? b : sheet.el.querySelector('[data-drawer-close]')).focus();
    }
  });

  /* ------------------------------ 互動 ------------------------------ */
  function setSenseLevel(ent, sid, v) {
    return store.change([{ kind: 'sense', id: sid, entryId: ent.entryId, level: v }], v ? `「${ent.headword}」字義標記為「${levelLabel(v)}」` : `取消「${ent.headword}」字義的標記`);
  }
  function setEntryLevel(ent, v) {
    return store.change((ent.senses || []).map(s => ({ kind: 'sense', id: s.senseId, entryId: ent.entryId, level: v })),
      v ? `「${ent.headword}」全部字義標記為「${levelLabel(v)}」` : `取消「${ent.headword}」的標記`);
  }
  function toggleEntryFav(ent) {
    const on = !store.isEntryFav(ent.entryId);
    store.change([{ kind: 'entry', id: ent.entryId, fav: on }], `${on ? '收藏' : '取消收藏'}「${ent.headword}」`);
  }
  function toggleSenseFav(ent, sid) {
    const on = !store.isSenseFav(sid);
    store.change([{ kind: 'sense', id: sid, entryId: ent.entryId, fav: on }], `${on ? '收藏' : '取消收藏'}「${ent.headword}」的字義`);
  }

  function handleEntryClick(e) {
    const rv = e.target.closest('[data-reveal]');
    if (rv) { reveal(rv); return; }
    const ne = e.target.closest('[data-my-note]');
    if (ne) { editNote(ne.dataset.myNote); return; }
    if (e.target.closest('[data-act="reset-all"]')) {
      state = { ...defaultState(), sort: state.sort, seed: state.seed, scopes: state.scopes };
      qInput.value = ''; update(); return;
    }
    const rootEl = e.target.closest('[data-eid]');
    if (!rootEl) return;
    const id = rootEl.dataset.eid;
    const ent = data.byId.get(id);
    const a = e.target.closest('[data-act]');
    if (!a) {
      if (selectMode && rootEl.parentElement && rootEl.parentElement.matches('.entry-list, .row-list, .tile-grid') && !e.target.closest('input, button, a, .sense')) toggleSel(id, rootEl);
      return;
    }
    switch (a.dataset.act) {
      case 'fav': toggleEntryFav(ent); break;
      case 'sfav': toggleSenseFav(ent, a.dataset.sid); break;
      case 'org': organize('e', id); break;
      case 'say': sayForm(a); break;
      case 'sorg': organize('s', a.dataset.sid); break;
      case 'slv': {
        const sid = a.dataset.sid;
        const v = Number(a.dataset.v);
        setSenseLevel(ent, sid, store.getSenseLevel(sid) === v ? 0 : v); // 再按一次目前等級＝取消標記
        break;
      }
      case 'lv': setEntryLevel(ent, Number(a.dataset.v)); break;
      case 'clear': setEntryLevel(ent, 0); toast(`已取消「${ent.headword}」的標記`, { action: { label: '復原', run: doUndo } }); break;
      case 'ex': exOverride.set(id, a.dataset.open !== '1'); replaceEntry(id); break;
      case 'row':
        if (selectMode) { toggleSel(id, rootEl); break; }
        if (rowOpen.has(id)) rowOpen.delete(id); else { rowOpen.add(id); saveLastView({ view: mode, entryId: id, headword: ent.headword }); }
        replaceEntry(id);
        break;
      case 'open': if (selectMode) toggleSel(id, rootEl); else openSheet(id); break;
      case 'allsenses': if (showAll.has(id)) showAll.delete(id); else showAll.add(id); replaceEntry(id); break;
      case 'ext': extOpen.add(id); replaceEntry(id); break;
      case 'detail':
        a.disabled = true;
        loadDetail([id]).then(() => replaceEntry(id)).catch(() => { a.disabled = false; toast('無法載入詳細教材，請確認網路連線或先下載該級別離線資料'); });
        break;
    }
  }
  listEl.addEventListener('click', handleEntryClick);
  sheet.body.addEventListener('click', handleEntryClick);

  listEl.addEventListener('change', e => {
    if (!e.target.matches('.entry-check')) return;
    const el = e.target.closest('[data-eid]');
    const id = el.dataset.eid;
    if (e.target.checked) selected.add(id); else selected.delete(id);
    el.classList.toggle('selected', e.target.checked);
    renderSelbar();
  });

  /* 鍵盤：在詞條上按 1～4 標記熟悉度、0 取消標記、F 收藏、Enter 展開／開啟、↑↓ 或 J／K 移動 */
  function handleKey(e) {
    if (e.target.matches('[data-reveal]') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); reveal(e.target); return; }
    if (e.target.matches('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    const rootEl = e.target.closest('[data-eid]');
    if (!rootEl) return;
    const id = rootEl.dataset.eid;
    const ent = data.byId.get(id);
    const senseEl = e.target.closest('.sense');
    if (/^[0-4]$/.test(e.key)) {
      e.preventDefault();
      const v = Number(e.key);
      if (senseEl) setSenseLevel(ent, senseEl.dataset.sid, v); else setEntryLevel(ent, v);
      toast(`${S.showWord ? ent.headword : '此詞條'}：${senseEl ? '此字義' : '全部字義'}${v ? `標記為「${levelLabel(v)}」` : '已取消標記'}`);
      return;
    }
    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      if (senseEl) toggleSenseFav(ent, senseEl.dataset.sid); else toggleEntryFav(ent);
      return;
    }
    if (e.target === rootEl && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      if (rootEl.classList.contains('tile')) { if (selectMode) toggleSel(id, rootEl); else openSheet(id); }
      else if (rootEl.classList.contains('row')) { if (rowOpen.has(id)) rowOpen.delete(id); else rowOpen.add(id); replaceEntry(id); }
      else if (selectMode) toggleSel(id, rootEl);
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'j', 'k', 'J', 'K'].includes(e.key) && listEl.contains(rootEl) && (e.target === rootEl || senseEl)) {
      const all = [...listEl.querySelectorAll('[data-eid]')];
      const down = e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J';
      const next = all[all.indexOf(rootEl) + (down ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); next.scrollIntoView({ block: 'nearest' }); }
      else if (down) renderMore();
    }
  }
  listEl.addEventListener('keydown', handleKey);
  sheet.body.addEventListener('keydown', handleKey);

  function reveal(el) {
    revealed.add(el.dataset.reveal);
    const inner = el.querySelector('.mask-content');
    const parent = el.parentElement;
    el.outerHTML = inner ? inner.innerHTML : '';
    if (parent) parent.classList.add('revealed');
  }

  /* 學習紀錄變更 → 立即更新相關詞條；若影響目前篩選，提示可更新結果(不立即移除，避免列表跳動) */
  cleanups.push(store.subscribe(evt => {
    if (evt.type === 'saved' || evt.type === 'error') return;
    renderUndo();
    if (evt.type === 'import' || evt.type === 'clear') { update({ keepScroll: true }); return; }
    if (evt.type === 'external') { stale = true; renderCount(); rerenderVisible(); if (sheetEntryId) openSheet(sheetEntryId); queueFilters(); return; }
    const ids = evt.entryIds || [];
    if (ids.length > 40) { rerenderVisible(); if (sheetEntryId) replaceEntry(sheetEntryId); }
    else ids.forEach(replaceEntry);
    const affects = state.levels.length || state.learned || state.fav || isMy || state.sort === 'levelAsc' || state.sort === 'levelDesc';
    if (affects) { stale = true; renderCount(); }
    queueFilters();
    if (isMy) renderLetters();
  }));

  /* Phase 4：智慧複習評價、復原、其他分頁更新 → 更新畫面上的複習排程標示(熟悉度變更已由上方處理) */
  cleanups.push(srs.subscribe(evt => {
    if (evt.type === 'rate' || evt.type === 'undo') { const eid = data.senseToEntry.get(evt.sid); if (eid) replaceEntry(eid); return; }
    if (evt.type === 'reload' || evt.type === 'import' || evt.type === 'clear' || evt.type === 'ready') rerenderVisible();
  }));

  /* Phase 8：單字本、標籤、筆記變更 → 更新畫面(單字本頁的範圍也會重新計算) */
  let mineTimer = null;
  cleanups.push(mine.subscribe(evt => {
    clearTimeout(mineTimer);
    mineTimer = setTimeout(() => {
      if (destroyed) return;
      if (isList && evt.type !== 'notes') { refreshListInfo(); update({ keepScroll: true }); return; }
      if (evt.type === 'notes' || evt.type === 'tagLinks') {
        const eids = new Set((evt.keys || []).map(k => (k[0] === 'e' ? k.slice(2) : data.senseToEntry.get(k.slice(2)))).filter(Boolean));
        if (eids.size && eids.size < 40) eids.forEach(replaceEntry); else rerenderVisible();
        if (state.tags.length) { stale = true; renderCount(); }
      } else rerenderVisible();
      queueFilters();
    }, 60);
  }));
  cleanups.push(() => clearTimeout(mineTimer));
  if (isList) {
    /* 智慧單字本依學習紀錄變化；標記熟悉度後提示可更新結果(不立即移除，避免列表跳動) */
    cleanups.push(store.subscribe(evt => { if (evt.type === 'saved' || evt.type === 'error') return; if (listInfo && listInfo.kind === 'smart') { refreshListInfo(); stale = true; renderCount(); renderListHead(); } }));
  }

  /* ------------------------------ 單字本標頭(Phase 8) ------------------------------ */
  function renderListHead() {
    const el = root.querySelector('#wl-head');
    if (!el) return;
    if (!listInfo) { el.innerHTML = `<p>找不到這個單字本，可能已被刪除。</p><a class="btn" href="#/my?tab=lists">回到全部單字本</a>`; return; }
    const kindLabel = { smart: '智慧單字本・依學習紀錄自動更新', custom: listInfo.list && listInfo.list.archived ? '自訂單字本・已封存' : '自訂單字本', tag: '我的標籤', tags: '標籤交叉篩選' }[listInfo.kind];
    el.innerHTML = `<div class="wl-head-top">
        <a class="link-btn wl-back" href="#/my?tab=lists">${icon('arrow-left', 'icon-sm')}全部單字本</a>
        <span class="wl-kind">${esc(kindLabel)}</span>
      </div>
      <h2 class="wl-title">${esc(listInfo.title)}</h2>
      ${listInfo.desc ? `<p class="wl-desc">${esc(listInfo.desc)}</p>` : ''}
      <p class="wl-count"><strong>${fmtNum(listBase ? listBase.size : 0)}</strong> 個詞條、<strong>${fmtNum(listInfo.ids.length)}</strong> 個字義</p>
      <div class="wl-actions" role="group" aria-label="用這個單字本學習">
        ${LIST_ACTIONS.map(a => `<button type="button" class="btn sm" data-wl="${a.key}" ${listInfo.ids.length || a.key === 'plan' ? '' : 'disabled'}>${icon(a.icon)}${esc(a.label)}</button>`).join('')}
        <button type="button" class="btn sm" data-wl="csv" ${listInfo.ids.length ? '' : 'disabled'}>${icon('download')}CSV</button>
        <button type="button" class="btn sm" data-wl="json" ${listInfo.ids.length ? '' : 'disabled'}>${icon('download')}JSON</button>
        ${listInfo.kind !== 'custom' ? `<button type="button" class="btn sm" data-wl="save">${icon('star')}存成自訂單字本</button>` : ''}
      </div>`;
  }
  if (isList) {
    root.querySelector('#wl-head').addEventListener('click', e => {
      const b = e.target.closest('[data-wl]');
      if (!b || b.disabled || !listInfo) return;
      const k = b.dataset.wl;
      if (k === 'csv') { exportListCSV(listInfo); return; }
      if (k === 'json') { exportListJSON(listInfo); return; }
      if (k === 'save') {
        const r = mine.createList({ name: listInfo.title.slice(0, 40), desc: `由「${listInfo.title}」於 ${new Date().toLocaleDateString('zh-TW')} 建立的固定清單`, items: listInfo.ids.map(sid => ({ k: 's', id: sid })), origin: { from: listInfo.kind, note: listKey } });
        if (r.ok) toast(`已存成自訂單字本「${r.list.name}」(${fmtNum(listInfo.ids.length)} 個字義)`, { action: { label: '開啟', run: () => { location.hash = `#/my?tab=list&id=${encodeURIComponent(r.list.id)}`; } } }); else toast(r.error);
        return;
      }
      launchList(listKey, k);
    });
  }

  /* ------------------------------ 存成單字本(Phase 8) ------------------------------ */
  async function saveResultAsList() {
    if (!result.items.length) { toast('目前沒有符合條件的詞條'); return; }
    const narrowed2 = hasSenseFilters(state) || !!state.q.trim();
    const items = [];
    result.items.forEach(it => { if (narrowed2 && it.matched) it.matched.forEach(sid => items.push({ k: 's', id: sid })); else items.push({ k: 'e', id: it.e.entryId }); });
    const html = `<p>把目前的結果(${fmtNum(result.entryCount)} 個詞條、${fmtNum(result.senseCount)} 個字義)存成新的自訂單字本。${narrowed2 ? '只會加入符合目前條件的字義。' : ''}</p>
      <label class="my-field"><span>單字本名稱</span><input class="input" id="sl-name" maxlength="40" value="${esc((isList && listInfo ? listInfo.title + '・篩選' : isMy ? '我的收藏・篩選結果' : '字庫篩選結果').slice(0, 40))}"></label>
      <label class="my-field"><span>說明(選填)</span><input class="input" id="sl-desc" maxlength="300" placeholder="例如：114 學測文意選填"></label>`;
    const r = await modal({ title: '存成單字本', html, actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '建立', kind: 'primary', value: w => {
      const name = w.querySelector('#sl-name').value.trim();
      if (!name) { w.querySelector('#sl-name').focus(); return undefined; }
      return { name, desc: w.querySelector('#sl-desc').value.trim() };
    } }] });
    if (!r) return;
    const c = mine.createList({ ...r, items, origin: { from: mode, note: '' } });
    if (!c.ok) { toast(c.error); return; }
    toast(`已建立「${c.list.name}」`, { action: { label: '開啟', run: () => { location.hash = `#/my?tab=list&id=${encodeURIComponent(c.list.id)}`; } } });
  }

  /* ------------------------------ 最近瀏覽位置 ------------------------------ */
  let viewTimer = null;
  function trackView() {
    if (viewTimer) return;
    viewTimer = setTimeout(() => {
      viewTimer = null;
      if (window.scrollY < 200) return;
      const top = window.innerWidth >= 768 ? toolbar.getBoundingClientRect().bottom : 0;
      const el = [...listEl.querySelectorAll('[data-eid]')].find(x => x.getBoundingClientRect().bottom > top + 20);
      if (el) {
        const ent = data.byId.get(el.dataset.eid);
        saveLastView({ view: mode, entryId: el.dataset.eid, headword: ent ? ent.headword : '' });
      }
    }, 700);
  }
  function scrollToEntry(id) {
    const idx = result.items.findIndex(it => it.e.entryId === id);
    if (idx === -1) {
      if (data.byId.has(id)) { openSheet(id); toast('這個詞條不在目前的篩選結果中，已直接開啟'); }
      return;
    }
    while (rendered <= idx && rendered < result.items.length) renderMore();
    const el = listEl.querySelector(`[data-eid="${CSS.escape(id)}"]`);
    if (el) {
      el.scrollIntoView({ block: 'center' });
      el.classList.add('flash');
      el.focus({ preventScroll: true });
      setTimeout(() => el.classList.remove('flash'), 1800);
    }
  }

  /* ------------------------------ 主更新流程 ------------------------------ */
  let lastQ = state.q;
  function update(opts = {}) {
    if (state.q !== lastQ) { exOverride.clear(); revealed.clear(); showAll.clear(); lastQ = state.q; }
    /* Phase 5.2：分級字庫 (不含我的單字本、單字本清單) 的預設 A → Z 搜尋，完整相符的詞頭／詞形置頂，其次是輸入的變化形 (struck、children、bigger) 的原形 */
    result = filterAndSort(data, state, { forceFav: isMy, base: isList ? (listBase || new Map()) : null, all: !isMy && !isList, exactFirst: !isMy && !isList });
    if (isList) renderListHead();
    stale = false;
    if (selectMode) {
      const ids = new Set(result.items.map(r => r.e.entryId));
      [...selected].forEach(id => { if (!ids.has(id)) selected.delete(id); });
    }
    sortSel.value = state.sort;
    renderToolbar();
    renderActive();
    renderLetters();
    renderFilters();
    renderCount();
    renderSelbar();
    renderList();
    persist();
    if (!opts.keepScroll) {
      const top = root.querySelector('.lib').getBoundingClientRect().top + window.scrollY - 8;
      if (window.scrollY > top) window.scrollTo({ top, behavior: 'auto' });
    }
  }

  const onScroll = () => { trackView(); queueFill(); };
  window.addEventListener('scroll', onScroll, { passive: true });
  cleanups.push(() => { window.removeEventListener('scroll', onScroll); clearTimeout(viewTimer); });

  const onKey = e => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = /input|textarea|select/i.test(document.activeElement.tagName);
    const overlay = document.querySelector('.drawer.open, .modal-wrap');
    if (!typing && !overlay) { e.preventDefault(); qInput.focus(); qInput.select(); }
  };
  document.addEventListener('keydown', onKey);
  cleanups.push(() => document.removeEventListener('keydown', onKey));

  update({ keepScroll: true });
  const pending = takePendingScroll();
  if (pending) requestAnimationFrame(() => scrollToEntry(pending));

  return {
    destroy() { document.body.classList.remove('selecting'); cleanups.forEach(fn => fn()); },
  };
}

function fmtDate(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
function fmtFull(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = x => String(x).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
