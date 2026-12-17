/* ==========================================================================
   自我測驗(Phase 5)：測驗設定 → 作答(練習／考試)→ 結果；另有弱點分析、測驗紀錄、教師題庫
   網址：#/quiz(開始測驗)、#/quiz?tab=weak|history|bank、#/quiz?result=<測驗 ID>[&view=paper]
   測驗結果只寫入 quizResults 與測驗紀錄；不會修改熟悉度、單字卡紀錄或智慧複習排程。
   ========================================================================== */
import * as store from '../store.js';
import * as speech from '../flashcards/speech.js';
import * as srs from '../srs/engine.js';
import * as M from '../srs/model.js';
import * as bank from '../quiz/bank.js';
import * as qstore from '../quiz/qstore.js';
import { getData } from '../data.js';
import { LEVELS } from '../levels.js';
import { getViewState, getSettings } from '../settings.js';
import { defaultState, sanitizeState, filterAndSort } from '../search.js';
import { esc, icon, fmtNum, fmtTime, toast, modal, createDrawer } from '../ui.js';
import { QUIZ_TYPES, TYPE_BY_KEY, QUIZ_MODES, SIZES, PER_QUESTION_SECONDS, WHOLE_MINUTES, DIFFICULTIES } from '../quiz/types.js';
import {
  defaultConfig, sanitizeConfig, sizeOf, scopeSenses, availability, typesFor, capacity, estimateForConfig, buildQuiz, resolveAutoTypes, contextOf, contextQuestions,
  cloneQuestions, reshuffle, UNAVAILABLE_REASON, PERSONAL, WORD_TYPES, MULTI_SENSE_MIN, HIGH_FREQ_YEARS, CUSTOM_SIZE_MAX, GENERATOR_VERSION,
} from '../quiz/builder.js';
import { getQz, setQz, onQz, RATES, PLAY_LIMITS, CARD_FONTS } from '../quiz/qsettings.js';
import { createRunner, newDraft, QUIZ_SHORTCUTS } from '../quiz/runner.js';
import { createResultView, wrongQuestionIdx } from '../quiz/results.js';
import { availabilityOf } from '../quiz/availability.js';
import { checkDraft, voidUnverifiable, reasonText } from '../quiz/draft-void.js';
import { retestEligibility, blockedText, confirmCustom, HANDOFF_UNSUPPORTED } from './practice-entry.js';
import { bySense, activeErrorSet, weakLists, weaknessRanking, WEAK_LISTS, notebookItems } from '../quiz/notebook.js';
import { preferQuestionMap, handoffRule } from '../quiz/retest-prefer.js';
import { createTeacherPanel } from '../quiz/teacher.js';
import { senseInfo, typeLabel, fmtDuration } from '../quiz/qview.js';
import * as mine from '../mine/mstore.js';
import { SMART, smartCounts, resolve as resolveList, baseFor as wlBase } from '../mine/smart.js';
/* Phase 3.3：效能量測標記 (只寫入本頁 performance timeline，不傳送任何資料) */
const perfMark = n => { try { performance.mark(n); } catch (e) { /* noop */ } };

const TABS = [
  { key: 'start', label: '開始測驗', icon: 'target' },
  { key: 'weak', label: '弱點分析', icon: 'chart' },
  { key: 'history', label: '測驗紀錄', icon: 'list' },
  { key: 'bank', label: '教師題庫', icon: 'book' },
];
const HANDOFF_KEY = store.LS_PREFIX + 'quiz.handoff.v1';

/* 其他頁面(錯題本)要求開始一份指定字義的測驗 */
export function queueQuiz(req) {
  try { sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ ...req, at: Date.now() })); } catch (e) { /* noop */ }
  const target = '#/quiz?start=queued';
  if (location.hash === target) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = target;
}
function takeHandoff() {
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY);
    sessionStorage.removeItem(HANDOFF_KEY);
    const v = raw ? JSON.parse(raw) : null;
    return v && Date.now() - (v.at || 0) < 60000 ? v : null;
  } catch (e) { return null; }
}
function query() {
  const q = (location.hash.split('?')[1] || '');
  const p = new URLSearchParams(q);
  return { tab: p.get('tab'), result: p.get('result'), view: p.get('view'), start: p.get('start'), run: p.get('run') };
}
function setHash(h) { try { history.replaceState(null, '', h); } catch (e) { /* noop */ } }

export function createQuizView(root) {
  const data = getData();
  const speechOK = speech.supported();
  let qz = getQz();
  let cfg = sanitizeConfig(qz.lastConfig || defaultConfig());
  const qp = query();
  let tab = TABS.some(t => t.key === qp.tab) ? qp.tab : 'start';
  let screen = 'loading';
  let sub = null;               // 作答中的 runner、結果頁、教師工具
  let destroyed = false;
  let draft = null;
  let loadError = null;
  let settingsDrawer = null;
  let weakSize = 20, weakStyle = 'practice';
  let histFilter = { q: '', from: '', to: '', years: [], parts: [], types: [] };
  let baseCache = { key: null };
  const cleanups = [];

  /* ------------------------------ 範圍與可用題數 ------------------------------ */
  function baseFor(source, wkey) {
    /* Phase 8：我的單字本(自訂／智慧單字本、標籤) */
    if (source === 'wlist') { const map = wkey ? wlBase(wkey) : new Map(); let n = 0; map.forEach(v => { n += v.size; }); return { map, count: map.size, senses: n }; }
    if (source !== 'library' && source !== 'my') return { map: null, count: data.entries.length };
    const view = source === 'my' ? 'my' : 'library';
    const st = sanitizeState(getViewState(view) || defaultState());
    const key = source + JSON.stringify(st) + store.allEntryRecs().length + ':' + store.allSenseRecs().length;
    if (baseCache.key !== key) {
      const res = filterAndSort(data, st, { forceFav: source === 'my' });
      const map = new Map();
      res.items.forEach(it => map.set(it.e.entryId, it.matched));
      baseCache = { key, map, count: res.entryCount, senses: res.senseCount };
    }
    return baseCache;
  }
  let srsCtxCache = null;
  function personalSets() {
    if (!srsCtxCache || Date.now() - srsCtxCache.at > 20000) {
      const due = new Set(), leech = new Set();
      try {
        if (srs.isReady()) {
          const c = srs.ctx(Date.now(), () => true);
          data.entries.forEach(e => (e.senses || []).forEach(s => {
            const b = M.dueBucket(c.state(s.senseId), c.now);
            if (b === 'today' || b === 'overdue') due.add(s.senseId);
            if (M.isLeech(c.forget(s.senseId))) leech.add(s.senseId);
          }));
        }
      } catch (e) { console.error(e); }
      srsCtxCache = { at: Date.now(), due, leech };
    }
    const stats = bySense(qstore.allResults());
    return { ...srsCtxCache, stats, wrong: activeErrorSet(stats, qstore.getNotes()), wrongEver: new Set([...stats.values()].filter(m => m.wrong).map(m => m.senseId)) };
  }
  function scopeCtx(c) {
    const ps = personalSets();
    const list = c.source === 'list' && c.listId ? qstore.getLists().find(l => l.id === c.listId) : null;
    return {
      base: baseFor(c.source, c.wlistKey).map, level: store.getSenseLevel, entryFav: store.isEntryFav, senseFav: store.isSenseFav,
      wrong: ps.wrongEver, due: ps.due, leech: ps.leech, list: list ? new Set(list.senseIds) : null,
    };
  }
  /* 學測詞彙模擬題依範圍級別載入 (Phase 3.2)。Phase 5.2 補修 (Q01／DF05)：
     - 一次只有一個請求；完成後依「當下」的測驗範圍重新判斷，載入期間切換範圍不會遺漏新級別
     - 失敗時記住是哪個範圍 (key) 及是否離線；同一範圍不在每次重繪時重試，改在「恢復連線 (online)」或學生按「重新載入」時重試
     - 狀態只影響顯示；授權與可出題判斷仍由 bank／builder 決定 */
  let mockLoading = null;      // { key }
  let mockFailed = null;       // { key, offline, at }
  let mockView = 'ready';      // 目前設定畫面範圍的狀態：ready｜loading｜offline｜failed
  const mockKey = lvls => [...new Set(lvls)].sort((x, y) => x - y).join(',');
  function ensureMock(lvls) {
    if (bank.mockReady(lvls)) { mockView = 'ready'; return; }
    const key = mockKey(lvls);
    if (mockLoading) { mockView = 'loading'; return; }
    if (mockFailed && mockFailed.key === key) { mockView = mockFailed.offline ? 'offline' : 'failed'; return; }
    mockLoading = { key };
    mockView = 'loading';
    bank.loadTypes(['gsat-mock'], lvls)
      .then(() => { mockLoading = null; mockFailed = null; refreshSetup(); })
      .catch(e => {
        mockLoading = null; console.error(e);
        mockFailed = { key, offline: typeof navigator !== 'undefined' && navigator.onLine === false, at: Date.now() };
        refreshSetup();
      });
  }
  /* 恢復連線或學生按「重新載入」：清除失敗紀錄後依目前範圍重試 */
  function retryMock() {
    if (!mockFailed) return false;
    mockFailed = null;
    refreshSetup();
    return true;
  }
  function preview(c, typeContext = null) {
    const scope = scopeSenses(data, c, scopeCtx(c));
    ensureMock([...new Set(scope.map(x => x.s.ceecLevel))]);
    const avail = availability(scope, { speech: speechOK, difficulty: c.difficulty });
    const types = typesFor(c, avail, typeContext);
    const cap = capacity(c, avail, scope, typeContext);
    const n = Math.min(sizeOf(c), cap);
    return { scope, avail, types, cap, n, est: estimateForConfig(c, types, n) };
  }

  /* ------------------------------ 共用小元件 ------------------------------ */
  function chip(group, value, label, on, n, extra = '', disabled = false) {
    return `<button type="button" class="chip" data-cfg="${group}" data-v="${esc(String(value))}" aria-pressed="${on}" ${disabled ? 'disabled' : ''}>${extra}${esc(label)}${n != null ? ` <span class="n">${fmtNum(n)}</span>` : ''}</button>`;
  }
  /* Phase 8：選擇單字本(智慧單字本只列出有字義的；自訂單字本列出未封存的) */
  function wlistChips() {
    const counts = smartCounts();
    const smart = SMART.filter(x => counts[x.key] > 0);
    const lists = mine.isReady() ? mine.allLists({ archived: false }) : [];
    return `<div class="chips qz-list-chips" role="group" aria-label="選擇單字本">
      ${smart.map(x => chip('wlistKey', 'smart:' + x.key, x.label, cfg.wlistKey === 'smart:' + x.key, counts[x.key])).join('')}
      ${lists.map(l => chip('wlistKey', l.id, l.name, cfg.wlistKey === l.id, mine.senseIdsOf(l.id).length)).join('')}
    </div>${!cfg.wlistKey ? '<p class="fc-hint">請選擇一個單字本。</p>' : ''}${!smart.length && !lists.length ? '<p class="fc-hint">目前沒有含字義的單字本。可以先在字庫收藏或建立自訂單字本。<a href="#/my?tab=lists">前往我的單字本</a></p>' : ''}`;
  }
  function seg(group, items, cur, label) {
    return `<div class="toggle-group fc-seg" role="group" aria-label="${esc(label)}">${items.map(([v, l, dis]) =>
      `<button type="button" data-cfg="${group}" data-v="${esc(String(v))}" aria-pressed="${String(cur) === String(v)}" ${dis ? 'disabled' : ''}>${esc(l)}</button>`).join('')}</div>`;
  }
  function tabsHTML() {
    return `<nav class="rv-tabs qz-tabs" role="tablist" aria-label="自我測驗">${TABS.map(t =>
      `<button type="button" role="tab" class="rv-tab" data-tab="${t.key}" id="qz-tab-${t.key}" aria-selected="${tab === t.key}" aria-controls="qz-panel" tabindex="${tab === t.key ? 0 : -1}">${icon(t.icon)}<span>${t.label}</span></button>`).join('')}</nav>`;
  }
  function relTime(ts) {
    if (!ts) return '';
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return '剛剛';
    if (m < 60) return `${m} 分鐘前`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} 小時前`;
    return fmtTime(ts);
  }
  function timingLabel(t) {
    if (!t || t.kind === 'none') return '不限時';
    if (t.kind === 'per') return `每題 ${t.perSec} 秒`;
    return `整份 ${Math.round(t.wholeSec / 60)} 分鐘`;
  }
  function scopeLabel(c) {
    const bits = [];
    if (c.mode !== 'custom') bits.push((QUIZ_MODES.find(m => m.key === c.mode) || {}).label);
    else bits.push(c.types.map(typeLabel).join('、'));
    if (c.source === 'library') bits.push('字庫篩選結果');
    if (c.source === 'my') bits.push('我的收藏');
    if (c.source === 'list') { const l = qstore.getLists().find(x => x.id === c.listId); bits.push(l ? `清單「${l.title}」` : '複習清單'); }
    if (c.source === 'wlist') { const r = c.wlistKey ? resolveList(c.wlistKey) : null; bits.push(r ? `單字本「${r.title}」` : '我的單字本'); }
    if (c.years.length) bits.push(c.years.map(y => `Level ${y}`).join('／'));
    if (c.parts.length) bits.push(c.parts.map(p => (data.parts.find(x => x.code === p) || {}).label || p).join('／'));
    if (c.kinds !== 'all') bits.push(c.kinds === 'original' ? '一般字義' : '熟字僻義');
    if (c.wordTypes.length) bits.push(c.wordTypes.map(k => WORD_TYPES.find(w => w.key === k).label).join('／'));
    if (c.multiSense) bits.push('多義字');
    if (c.multiPos) bits.push('多詞性');
    if (c.highFreq) bits.push('歷屆高頻');
    if (c.levels.length) bits.push(c.levels.map(l => LEVELS[l].label).join('／'));
    if (c.personal.length) bits.push(c.personal.map(k => PERSONAL.find(p => p.key === k).label).join('或'));
    if (c.difficulty !== 'mixed') bits.push(`目標難度 ${c.difficulty}`);
    return bits.filter(Boolean).join('・');
  }

  /* ------------------------------ 未完成測驗 ------------------------------ */
  function resumeHTML() {
    if (!draft) return '';
    const answered = draft.answers.filter(a => a.value !== null && a.value !== undefined && a.value !== '').length;
    const elsewhere = qstore.ownedElsewhere(draft);
    return `<section class="card fc-resume qz-resume" aria-labelledby="qz-resume-h">
      <div class="fc-resume-icon">${icon('target')}</div>
      <div class="fc-resume-body">
        <h2 id="qz-resume-h" class="fc-resume-title">繼續未完成的測驗</h2>
        <p class="fc-resume-desc"><span>${draft.style === 'exam' ? '考試模式' : '練習模式'}・${esc(draft.label || '')}</span>
          <span>已作答 <strong>${fmtNum(answered)}</strong> / ${fmtNum(draft.questions.length)} 題・${draft.timing.kind === 'whole' ? `剩餘 ${fmtDuration(draft.remainingMs)}` : timingLabel(draft.timing)}・最近作答 ${esc(relTime(draft.updatedAt))}</span>
          ${elsewhere ? '<span class="qz-warn-text">這份測驗正在其他分頁作答中。</span>' : ''}</p>
      </div>
      <div class="fc-resume-actions">
        <button type="button" class="btn primary" data-qa="resume">${icon('arrow-right')}${elsewhere ? '在這個分頁接手' : '繼續作答'}</button>
        <button type="button" class="btn ghost fc-danger" data-qa="abandon">${icon('trash')}放棄這份測驗</button>
      </div>
    </section>`;
  }

  /* ------------------------------ 開始測驗(設定) ------------------------------ */
  function staticCounts() {
    const years = new Map(), parts = new Map(), levels = [0, 0, 0, 0, 0];
    data.entries.forEach(e => (e.senses || []).forEach(s => {
      years.set(s._.year, (years.get(s._.year) || 0) + 1);
      parts.set(s._.part, (parts.get(s._.part) || 0) + 1);
      levels[store.getSenseLevel(s.senseId)]++;
    }));
    return { years, parts, levels };
  }
  /* Phase 5.2 (P05)：題型可用狀態以「圖示＋文字」呈現，不只靠顏色；原因沿用 builder 的 availability() 與題型開放策略，
     UI 只做分類，不放寬任何授權或情境限制 (未授權、未開放、0 題一律不可選) */
  function typeStatus(t, a) {
    const policyOff = !!(a && a.questions) && !bank.typeAllowed(t.key, 'custom');
    if (policyOff) return { k: 'policy', label: '此測驗方式不適用', reason: UNAVAILABLE_REASON['policy-custom'] };
    if (a && a.questions) return { k: 'ok', label: '可用', reason: `${t.key === 'matching' ? `可出 ${fmtNum(a.questions)} 題(每題 4 組)` : `可出 ${fmtNum(a.questions)} 題`}` };
    const r = a && a.reason;
    if (r === 'loading' && mockView === 'offline') return { k: 'offline', label: '未下載', reason: '這個範圍的學測模擬題尚未下載。恢復連線後會自動載入。' };
    if (r === 'loading' && mockView === 'failed') return { k: 'failed', label: '資料載入失敗', reason: '無法載入學測模擬題，請按本組下方的「重新載入學測模擬題」。' };
    if (r === 'loading') return { k: 'loading', label: '載入中', reason: UNAVAILABLE_REASON.loading };
    if (r === 'no-speech') return { k: 'no-speech', label: '語音不可用', reason: UNAVAILABLE_REASON['no-speech'] };
    /* 狀態標籤已寫「尚未開放」，原因文字去掉重複的「暫未開放：」字首 */
    if (r === 'not-open' || r === 'not-reviewed' || r === 'auto-not-reviewed') return { k: 'not-open', label: '尚未開放', reason: String(UNAVAILABLE_REASON[r] || '').replace(/^暫未開放：/, '') };
    return { k: 'none', label: '目前範圍無題', reason: UNAVAILABLE_REASON[r] || UNAVAILABLE_REASON.none };
  }
  const STATUS_ICON = { ok: 'check', policy: 'info', offline: 'wifi-off', failed: 'info', loading: 'clock', 'no-speech': 'sound', 'not-open': 'info', none: 'info' };
  function typeCard(t, avail, multi) {
    const a = avail.byType[t.key];
    const st = typeStatus(t, a);
    const dis = st.k !== 'ok';
    const on = cfg.types.includes(t.key);
    return `<button type="button" class="fc-mode qz-type" role="${multi ? 'checkbox' : 'radio'}" data-cfg="types" data-v="${t.key}" data-avail="${st.k}" aria-checked="${on && !dis}" ${dis ? 'aria-disabled="true"' : ''}>
      <span class="qz-type-no" aria-hidden="true">${t.no}</span><span class="fc-mode-text"><span class="t">${esc(t.label)}</span><span class="d">${esc(t.desc)}</span><span class="d qz-avail ${dis ? 'off' : ''}"><span class="qz-avail-tag" data-k="${st.k}">${icon(STATUS_ICON[st.k] || 'info', 'icon-sm')}${esc(st.label)}<span class="sr-only">：</span></span>${esc(st.reason)}</span></span></button>`;
  }
  /* 13 種題型分成三組 (可收合；預設展開)。題型 key、編號與順序不變 */
  const TYPE_GROUPS = [
    { key: 'meaning', label: '字義與語境', keys: ['meaning-choice', 'word-choice', 'cloze-choice', 'polysemy', 'rare-sense', 'preposition', 'gsat-mock'] },
    { key: 'form', label: '拼寫與詞性', keys: ['spelling', 'cloze-typing', 'pos-choice'] },
    { key: 'listen', label: '聽力與配對', keys: ['listening', 'listen-spell', 'matching'] },
  ];
  const typeGroupOpen = {};
  let advUserOpen = null;
  function typeGroupsHTML(avail) {
    const used = new Set();
    const groups = TYPE_GROUPS.map(g => {
      const ts = g.keys.map(k => QUIZ_TYPES.find(t => t.key === k)).filter(Boolean);
      ts.forEach(t => used.add(t.key));
      const okN = ts.filter(t => typeStatus(t, avail.byType[t.key]).k === 'ok').length;
      const selN = ts.filter(t => cfg.types.includes(t.key) && typeStatus(t, avail.byType[t.key]).k === 'ok').length;
      const open = typeGroupOpen[g.key] !== false;
      return `<details class="qz-tgroup" data-tgroup="${g.key}" ${open ? 'open' : ''}><summary class="qz-tgroup-sum"><span class="qz-tgroup-title">${esc(g.label)}</span><span class="qz-tgroup-note">可用 ${fmtNum(okN)}／${fmtNum(ts.length)} 種${selN ? `・已選 ${fmtNum(selN)}` : ''}</span>${icon('chevron', 'qz-tgroup-icon')}</summary>
        <div class="fc-modes qz-types" role="group" aria-label="${esc(g.label)}">${ts.map(t => typeCard(t, avail, true)).join('')}</div>${g.keys.includes('gsat-mock') && (mockView === 'offline' || mockView === 'failed') ? mockRetryHTML() : ''}</details>`;
    }).join('');
    const rest = QUIZ_TYPES.filter(t => !used.has(t.key));
    return groups + (rest.length ? `<div class="fc-modes qz-types" role="group" aria-label="其他題型">${rest.map(t => typeCard(t, avail, true)).join('')}</div>` : '');
  }
  function mockRetryHTML() {
    return `<div class="qz-mock-retry" data-mock-retry="${mockView}"><button type="button" class="btn sm" data-qa="mock-retry">${icon('refresh', 'icon-sm')}重新載入學測模擬題</button>${mockView === 'offline' ? '<span class="qz-mock-retry-note">目前離線；恢復連線後也會自動重試。</span>' : ''}</div>`;
  }
  /* Phase 5.2 補修 (DF03)：非同步資料 (學測模擬題載入完成、失敗、重試、外部資料變更) 重繪設定畫面時，
     保留鍵盤焦點、輸入中的文字與捲動位置；原本的元素不存在時，焦點交給學測模擬題卡片或範圍標題，不掉回 BODY */
  function focusKeyOf(el) {
    if (!el || !root.contains(el) || el === root) return null;
    if (el.dataset.cfg) return `[data-cfg="${el.dataset.cfg}"][data-v="${CSS.escape(el.dataset.v || '')}"]`;
    if (el.dataset.cfgInput) return `[data-cfg-input="${CSS.escape(el.dataset.cfgInput)}"]`;
    if (el.dataset.qa) return `[data-qa="${CSS.escape(el.dataset.qa)}"]`;
    if (el.dataset.tab) return `[data-tab="${CSS.escape(el.dataset.tab)}"]`;
    if (el.matches('summary') && el.parentElement) {
      const d = el.parentElement;
      if (d.dataset.tgroup) return `details[data-tgroup="${CSS.escape(d.dataset.tgroup)}"] > summary`;
      if (d.matches('.qz-adv')) return 'details.qz-adv > summary';
    }
    if (el.id) return '#' + CSS.escape(el.id);
    if (el.matches('a[href]')) return `a[href="${CSS.escape(el.getAttribute('href'))}"]`;
    return null;
  }
  function refreshSetup(fallback = null) {
    if (destroyed || screen !== 'setup') return;
    const a = document.activeElement;
    const had = a && a !== document.body && root.contains(a);
    const key = had ? focusKeyOf(a) : null;
    const typed = had && a.matches('input, textarea') ? { value: a.value, start: a.selectionStart, end: a.selectionEnd } : null;
    const x = window.scrollX, y = window.scrollY;
    renderSetup();
    window.scrollTo(x, y);
    if (!had) return;
    let el = key ? root.querySelector(key) : null;
    if (!el && fallback) el = root.querySelector(fallback);
    if (!el) el = root.querySelector('[data-cfg="types"][data-v="gsat-mock"]') || root.querySelector('#qz-h-scope');
    if (!el) return;
    if (el.id === 'qz-h-scope' && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    if (typed && el.matches('input, textarea')) { el.value = typed.value; try { el.setSelectionRange(typed.start, typed.end); } catch (err) { /* noop */ } }
    el.focus({ preventScroll: true });
  }
  function renderSetup(opts = {}) {
    screen = 'setup';
    const sc = staticCounts();
    const lib = baseFor('library'), my = baseFor('my');
    let p = preview(cfg);
    /* Phase 5.1a (G0-3)：新使用者或重設後的題型依目前範圍實際可出題的題型決定；學生自選過的題型不覆寫 */
    const resolved = resolveAutoTypes(cfg, p.avail);
    if (resolved !== cfg) { cfg = sanitizeConfig(resolved); p = preview(cfg); }
    const customOnly = cfg.mode !== 'custom' ? QUIZ_TYPES.filter(t => p.avail.byType[t.key] && p.avail.byType[t.key].questions > contextQuestions(p.avail, t.key, contextOf(cfg))).map(t => t.short) : [];
    const lists = qstore.getLists();
    const ps = personalSets();
    const mockTotal = bank.mockAll().length, mockOk = bank.mockPool('mixed').length;
    const pendingRare = bank.pendingAuto().filter(x => !bank.hasAuto(x.senseId, x.type)).length;
    const modeDesc = { custom: '自己選擇一種或多種題型(第 1～13 種)。', mixed: '第 14 種：從目前範圍所有可用題型平均混合出題。', retest: '第 15 種：從錯題本出題，優先使用上次答錯的題型。', weakness: '第 16 種：依實際作答與複習紀錄找出弱點字義出題。' };
    const nb = notebookItems(ps.stats, qstore.getNotes()).filter(x => !x.hidden && x.status !== 'improved').length;
    /* Phase 5.2：大題、字義範圍、字詞類型、熟悉度、個人紀錄收在「更多範圍條件」；有設定任何條件時自動展開並列出摘要 */
    const advSet = [cfg.parts.length && '試卷大題', cfg.kinds !== 'all' && '字義範圍', (cfg.wordTypes.length || cfg.multiSense || cfg.multiPos || cfg.highFreq) && '字詞類型', cfg.levels.length && '熟悉度', cfg.personal.length && '個人紀錄'].filter(Boolean);
    const advOpen = advUserOpen != null ? advUserOpen : advSet.length > 0;
    /* 摘要只列出畫面上實際有的條件 (本站目前沒有試卷大題資料時不列) */
    const advNote = advSet.length ? `已設定：${advSet.join('、')}` : [data.parts.length && '試卷大題', '字義範圍', '字詞類型', '熟悉度', '個人紀錄'].filter(Boolean).join('、');
    const panel = `
      ${resumeHTML()}
      <div class="fc-setup qz-setup">
        <div class="fc-setup-main">
          <section class="card fc-sec" aria-labelledby="qz-h-scope">
            <h2 class="fc-sec-title" id="qz-h-scope">測驗範圍</h2>
            <div class="fc-field">
              <div class="fc-label">從哪裡出題</div>
              <div class="chips">
                ${chip('source', 'all', '分級字庫(全部)', cfg.source === 'all', data.entries.length)}
                ${chip('source', 'library', '目前字庫篩選結果', cfg.source === 'library', lib.count)}
                ${chip('source', 'my', '我的收藏', cfg.source === 'my', my.count)}
                ${chip('source', 'list', '測驗複習清單', cfg.source === 'list', lists.length, '', !lists.length)}
                ${chip('source', 'wlist', '我的單字本', cfg.source === 'wlist', null)}
              </div>
              ${cfg.source === 'library' || cfg.source === 'my' ? `<p class="fc-hint qz-flow">使用「${cfg.source === 'my' ? '我的單字本' : '分級字庫'}」頁目前的搜尋與篩選條件，再套用下方條件。<a href="#/${cfg.source === 'my' ? 'my' : 'library'}">調整篩選</a></p>` : ''}
              ${cfg.source === 'wlist' ? wlistChips() : ''}
              ${cfg.source === 'list' ? `<div class="chips qz-list-chips">${lists.map(l => chip('listId', l.id, `${l.title}`, cfg.listId === l.id, l.senseIds.length)).join('')}</div>${!cfg.listId ? '<p class="fc-hint">請選擇一個複習清單。</p>' : ''}` : ''}
            </div>
            <div class="fc-field"><div class="fc-label">官方級別 <span class="fc-label-note">可多選，不選＝全部</span></div>
              <div class="chips">${data.years.map(y => chip('years', y, `Level ${y}`, cfg.years.includes(y), sc.years.get(y) || 0)).join('')}</div></div>
            <details class="qz-adv" data-qz-adv ${advOpen ? 'open' : ''}><summary class="qz-adv-sum"><span>更多範圍條件</span><span class="qz-adv-note">${esc(advNote)}</span>${icon('chevron', 'qz-tgroup-icon')}</summary>
            ${data.parts.length ? `<div class="fc-field"><div class="fc-label">試卷大題 <span class="fc-label-note">可多選，不選＝全部</span></div>
              <div class="chips">${data.parts.map(pp => chip('parts', pp.code, pp.label, cfg.parts.includes(pp.code), sc.parts.get(pp.code) || 0)).join('')}</div></div>` : ''}
            <div class="fc-field"><div class="fc-label">字義範圍</div>
              ${seg('kinds', [['original', '一般字義'], ['extended', '熟字僻義'], ['all', '全部字義']], cfg.kinds, '字義範圍')}</div>
            <div class="fc-field"><div class="fc-label">字詞類型 <span class="fc-label-note">可多選，不選＝全部；下方條件需同時符合</span></div>
              <div class="chips">
                ${WORD_TYPES.map(w => chip('wordTypes', w.key, w.label, cfg.wordTypes.includes(w.key))).join('')}
                ${chip('multiSense', 1, `多義字(${MULTI_SENSE_MIN} 個以上字義)`, cfg.multiSense)}
                ${chip('multiPos', 1, '多詞性字彙', cfg.multiPos)}
                ${chip('highFreq', 1, `歷屆高頻 (對照資料建置中)`, cfg.highFreq)}
              </div></div>
            <div class="fc-field"><div class="fc-label">熟悉度 <span class="fc-label-note">依個別字義，可多選</span></div>
              <div class="chips">${LEVELS.map(l => chip('levels', l.value, l.label, cfg.levels.includes(l.value), sc.levels[l.value], `<span class="lv-dot lv-${l.value}"></span>`)).join('')}</div></div>
            <div class="fc-field"><div class="fc-label">個人紀錄 <span class="fc-label-note">可多選，符合任一項即可</span></div>
              <div class="chips">
                ${chip('personal', 'fav', '個人收藏', cfg.personal.includes('fav'), null, icon('star', 'icon-sm'))}
                ${chip('personal', 'wrong', '曾經答錯', cfg.personal.includes('wrong'), ps.wrongEver.size)}
                ${chip('personal', 'due', '今日到期複習', cfg.personal.includes('due'), ps.due.size)}
                ${chip('personal', 'leech', '反覆遺忘', cfg.personal.includes('leech'), ps.leech.size)}
              </div>
              <p class="fc-hint">「今日到期複習」包含今天到期與已逾期的字義；「反覆遺忘」沿用智慧複習的規則。測驗不會改變智慧複習排程。</p></div>
            </details>
          </section>

          <section class="card fc-sec" aria-labelledby="qz-h-mode">
            <h2 class="fc-sec-title" id="qz-h-mode">測驗方式</h2>
            <div class="fc-modes qz-modes" role="radiogroup" aria-label="測驗方式">
              ${QUIZ_MODES.map(m => {
                const dis = (m.key === 'retest' && !nb);
                return `<button type="button" class="fc-mode" role="radio" data-cfg="mode" data-v="${m.key}" aria-checked="${cfg.mode === m.key}" ${dis ? 'disabled' : ''}>
                  <span class="fc-mode-icon">${icon({ custom: 'check-square', mixed: 'shuffle', retest: 'undo', weakness: 'chart' }[m.key])}</span><span class="fc-mode-text"><span class="t">${m.no ? `${m.no}. ` : ''}${esc(m.label)}</span><span class="d">${esc(dis ? '錯題本目前沒有待加強的字義' : modeDesc[m.key])}</span></span></button>`;
              }).join('')}
            </div>
            ${cfg.mode === 'custom' ? `<div class="fc-field qz-types-field"><div class="fc-label">題型 <span class="fc-label-note">可複選。數字表示目前範圍的可出題數。</span></div>
              <div class="qz-tgroups" role="group" aria-label="題型">${typeGroupsHTML(p.avail)}</div></div>` : `<div class="fc-field"><div class="fc-label">本次會使用的題型</div>
              <div class="chips">${p.types.length ? p.types.map(t => `<span class="badge">${esc(typeLabel(t))}</span>`).join('') : '<span class="muted">目前範圍沒有可用題型</span>'}</div>
              ${customOnly.length ? `<p class="fc-hint qz-policy-hint">${icon('info', 'icon-sm')}${esc(customOnly.join('、'))}目前只在「自選題型」提供，不列入混合題型、錯題重測及弱點測驗。</p>` : ''}</div>`}
            ${!speechOK ? `<p class="fc-hint warn">${icon('info', 'icon-sm')}這個瀏覽器不支援語音播放。聽音辨義與聽音拼字目前無法使用，其他題型不受影響。</p>` : ''}
            <p class="fc-hint">${icon('info', 'icon-sm')}學測詞彙模擬題共 ${mockTotal} 題，已通過教師審查 ${mockOk} 題${pendingRare ? `；熟字僻義題目前 ${pendingRare} 題待教師審查` : ''}。未通過審查的題目不會出現在測驗中。</p>
          </section>

          <section class="card fc-sec" aria-labelledby="qz-h-size">
            <h2 class="fc-sec-title" id="qz-h-size">題數、模式與時間</h2>
            <div class="fc-field"><div class="fc-label">題數</div>
              ${seg('size', SIZES.map(s => [s, `${s} 題`]).concat([['custom', '自訂']]), cfg.size, '題數')}
              ${cfg.size === 'custom' ? `<label class="qz-inline-field"><span>自訂題數</span><input class="input qz-num-input" type="number" min="1" max="${CUSTOM_SIZE_MAX}" step="1" value="${cfg.customSize}" data-cfg-input="customSize" inputmode="numeric"> 題(1～${CUSTOM_SIZE_MAX})</label>` : ''}</div>
            <div class="fc-field"><div class="fc-label">作答模式</div>
              ${seg('style', [['practice', '練習模式(即時公布答案)'], ['exam', '考試模式(交卷後公布)']], cfg.style, '作答模式')}</div>
            <div class="fc-field"><div class="fc-label">時間</div>
              ${seg('timing', [['none', '不限時'], ['per', '每題限時'], ['whole', '整份限時']], cfg.timing, '時間限制')}
              ${cfg.timing === 'per' ? `<div class="qz-sub-seg">${seg('perSec', PER_QUESTION_SECONDS.map(s => [s, `${s} 秒`]), cfg.perSec, '每題秒數')}</div>` : ''}
              ${cfg.timing === 'whole' ? `<div class="qz-sub-seg">${seg('wholeMin', WHOLE_MINUTES.map(m => [m, `${m} 分鐘`]), cfg.wholeMin, '整份分鐘數')}</div>` : ''}
              <p class="fc-hint">只有在測驗畫面開啟、沒有暫停時才計時；暫停時題目會隱藏。${cfg.timing === 'per' ? '每題時間到會鎖定該題(練習模式公布答案，考試模式前往下一題)。' : cfg.timing === 'whole' ? '時間到會自動交卷。' : ''}</p></div>
            <div class="fc-field"><div class="fc-label">難度</div>
              ${seg('difficulty', DIFFICULTIES.map(d => [d.key, d.label]), cfg.difficulty, '難度')}
              <p class="fc-hint">${icon('info', 'icon-sm')}字庫沒有可靠的 CEFR 分級資料，自動練習題一律標示「未分級」。選擇 B1／B2／C1 時只會出「學測詞彙模擬題」，其難度為命題者預估、經教師審查，不是官方分級。</p></div>
          </section>
        </div>

        <aside class="card fc-summary qz-summary" aria-labelledby="qz-h-sum">
          <h2 class="fc-sec-title" id="qz-h-sum">本次測驗</h2>
          <dl class="fc-sum-kv" aria-live="polite">
            <div><dt>範圍內字義</dt><dd data-k="senses">${fmtNum(p.scope.length)}</dd></div>
            <div><dt>可用題數</dt><dd data-k="available">${fmtNum(p.cap)}</dd></div>
            <div class="big"><dt>本次題數</dt><dd data-k="n">${fmtNum(p.n)}<span class="unit">題</span></dd></div>
            <div><dt>預估時間</dt><dd data-k="est">${p.n ? `約 ${Math.max(1, Math.round(p.est / 60))} 分` : '—'}</dd></div>
            <div><dt>時間限制</dt><dd class="sm">${esc(timingLabel({ kind: cfg.timing, perSec: cfg.perSec, wholeSec: cfg.wholeMin * 60 }))}</dd></div>
          </dl>
          <p class="fc-sum-desc">${esc(scopeLabel(cfg))}</p>
          ${p.n && p.n < sizeOf(cfg) ? `<p class="fc-sum-note">目前範圍最多只能出 ${fmtNum(p.cap)} 題(每個字義一題)，已自動調整。</p>` : ''}
          <button type="button" class="btn primary fc-start" data-qa="start" ${p.n && !(cfg.source === 'list' && !cfg.listId) && !(cfg.source === 'wlist' && !cfg.wlistKey) ? '' : 'disabled'}>${icon('target')}開始${cfg.style === 'exam' ? '考試' : '練習'}${p.n ? `<span class="fc-start-n">(${fmtNum(p.n)} 題)</span>` : ''}</button>
          ${p.n ? '' : `<p class="fc-sum-note">${cfg.mode === 'custom' && !p.types.length ? '所選題型在目前範圍沒有可用題目，請改選題型或放寬範圍。' : '沒有符合條件的題目，請放寬範圍。'}</p>`}
          <div class="fc-sum-links">
            <button type="button" class="link-btn" data-qa="settings">${icon('sliders', 'icon-sm')}作答與發音設定</button>
            <button type="button" class="link-btn hide-touch" data-qa="keys">${icon('keyboard', 'icon-sm')}快捷鍵說明</button>
            <button type="button" class="link-btn" data-qa="reset">${icon('undo', 'icon-sm')}重設條件</button>
          </div>
          <div class="qz-side-links">
            <a class="quick-item qz-eb-link" href="#/my?tab=errors"><span class="qi-icon">${icon('book')}</span><span class="qz-eb-text"><span class="qi-title">錯題本</span><span class="qi-desc">待加強 ${fmtNum(nb)} 個字義</span></span><span class="qz-eb-chev" aria-hidden="true">${icon('chevron')}</span></a>
          </div>
        </aside>
      </div>`;
    frame(panel);
    if (opts.focus) {
      const el = root.querySelector(`[data-cfg="${opts.focus.g}"][data-v="${CSS.escape(opts.focus.v)}"]`);
      if (el) el.focus({ preventScroll: true });
    }
  }
  function frame(panelHTML) {
    root.innerHTML = `<div class="view qz-view">
      <header class="page-head">
        <h1 class="page-title">自我測驗</h1>
        <p class="page-desc">用多種題型檢查自己是否真的記得。測驗成績和熟悉度分開記錄：答錯的字義會自動整理到錯題本，但不會自動改變熟悉度或智慧複習排程。</p>
      </header>
      ${tabsHTML()}
      <div id="qz-panel" role="tabpanel" aria-labelledby="qz-tab-${tab}">${panelHTML}</div>
    </div>`;
  }
  function onSetupClick(e) {
    const b = e.target.closest('[data-cfg]');
    if (!b || b.disabled) return false;
    if (b.getAttribute('aria-disabled') === 'true') {
      const t = TYPE_BY_KEY[b.dataset.v];
      if (t) toast(`${t.label}：${b.querySelector('.qz-avail') ? b.querySelector('.qz-avail').textContent : '目前無法使用'}`);
      return true;
    }
    const g = b.dataset.cfg;
    let v = b.dataset.v;
    const next = JSON.parse(JSON.stringify(cfg));
    if (['years', 'levels', 'perSec', 'wholeMin'].includes(g)) v = Number(v);
    if (g === 'size') v = v === 'custom' ? 'custom' : Number(v);
    if (['years', 'parts', 'levels', 'types', 'wordTypes', 'personal'].includes(g)) {
      const i = next[g].indexOf(v);
      if (i === -1) next[g].push(v);
      else if (g === 'types' && next.types.length === 1) { toast('至少要選一種題型'); return true; }
      else next[g].splice(i, 1);
      if (g === 'types') next.typesAuto = false;   // 學生自選題型後不再自動調整
    } else if (['multiSense', 'multiPos', 'highFreq'].includes(g)) next[g] = !next[g];
    else next[g] = v;
    if (g === 'source' && v === 'list' && !next.listId && qstore.getLists().length) next.listId = qstore.getLists()[0].id;
    if (g === 'source' && v === 'wlist' && !next.wlistKey) { const ls = mine.isReady() ? mine.allLists({ archived: false }) : []; const c0 = smartCounts(); next.wlistKey = ls.length ? ls[0].id : (SMART.find(x => c0[x.key] > 0) ? 'smart:' + SMART.find(x => c0[x.key] > 0).key : null); }
    cfg = sanitizeConfig(next);
    setQz('lastConfig', cfg);
    const y = window.scrollY;
    renderSetup({ focus: { g, v: String(b.dataset.v) } });
    window.scrollTo(0, y);
    return true;
  }

  /* ------------------------------ 開始作答 ------------------------------ */
  async function startFrom(c, plan = {}) {
    if (draft && !plan.ignoreDraft) {
      const v = await modal({ title: '還有一份未完成的測驗', html: '<p>開始新的測驗會放棄未完成的那一份(不會留下成績)。要繼續嗎？</p>', actions: [{ label: '取消', value: null }, { label: '放棄並開始新測驗', kind: 'danger-solid', value: 'ok' }] });
      if (v !== 'ok') return;
      await qstore.clearDraft(); draft = null;
    }
    const p = preview(c, plan.typeContext);
    const types = p.types;
    /* Phase 5.3 FINAL (F-AUD-03)：學生已確認的指定題型 (exactTypes) 在開始時有任何一種不能出題就停止，不只用剩下的題型開始 */
    if (plan.exactTypes && (c.types || []).some(t => !types.includes(t))) {
      renderTab();
      modal({ title: '沒有開始測驗', html: '<p>確認後題目狀態已改變，妳選的題型有部分目前不能出題，所以沒有開始測驗，也不會改用其他題型。請重新選擇。</p>', actions: [{ label: '知道了', kind: 'primary', value: true }] });
      return;
    }
    if (!types.length || !p.n) { toast('目前範圍沒有可用題目'); return; }
    showLoading('正在準備題目…');
    perfMark('v6k-quiz-start');
    /* Phase 5.3 FINAL (F-AUD-03)：只出指定字義 (onlyOrdered) 時只載入這些字義所在級別的題庫，與入口確認時的可用題型一致
       (離線時只下載了部分級別也能開始；其他級別本來就不會出題) */
    const ordered = plan.onlyOrdered && Array.isArray(plan.senseOrder) && plan.senseOrder.length ? new Set(plan.senseOrder) : null;
    const loadLv = [...new Set((ordered ? p.scope.filter(x => ordered.has(x.s.senseId)) : p.scope).map(x => x.s.ceecLevel))];
    try { await bank.loadTypes(types, loadLv); }
    catch (e) { console.error(e); toast('題庫載入失敗，請確認網路連線後再試一次。'); renderTab(); return; }
    if (destroyed) return;
    const seed = String(Date.now()) + Math.random().toString(36).slice(2, 6);
    perfMark('v6k-quiz-loaded');
    const built = buildQuiz({ data, cfg: c, scope: p.scope, avail: p.avail, seed, senseOrder: plan.senseOrder, preferType: plan.preferType, preferQuestion: plan.preferQuestion, onlyOrdered: plan.onlyOrdered, typeContext: plan.typeContext });
    perfMark('v6k-quiz-built');
    if (!built.questions.length) { toast('目前範圍沒有可用題目'); renderTab(); return; }
    // Phase 8.2.1：同一字義、相同例句(或同一字義的審查修訂題)不重複出題，實際題數可能比預估少；不以重複題或待審題補足
    const want = Math.min(p.n, built.target || p.n);
    if (built.questions.length < want) toast(`本次實際出 ${fmtNum(built.questions.length)} 題：為避免同一字義或相同例句在同一次測驗重複出現，可用題目比預估的 ${fmtNum(want)} 題少。`, { duration: 6500 });
    begin(built.questions, c, { seed, label: plan.label || scopeLabel(c) });
  }
  function begin(questions, c, { seed, label, retakeOf }) {
    const timing = { kind: c.timing, perSec: c.perSec, wholeSec: c.wholeMin * 60 };
    draft = newDraft({ questions, config: c, style: c.style, timing, label, generator: GENERATOR_VERSION, seed, retakeOf });
    runDraft(draft);
  }
  /* G0-R06：繼續未完成的測驗前，以最新題庫索引檢查；未作答且已停止使用的題目移除、不計分，並說明原因
     5.1b：無法取得檢查結果 (離線且沒有題庫索引、讀取失敗) 時不靜默繼續：有未作答的 Derived 題目就請學生選擇
     「稍後再繼續」(草稿原樣保留) 或「移除這些題目並繼續」(不計分)；沒有未作答的 Derived 題目時照常繼續。 */
  async function resumeDraft(d) {
    let info = await checkDraft(d);
    if (destroyed) return;
    if (!info.checked) {
      console.warn('[quiz] void check', info.error);
      if (info.pending > 0) {
        const v = await modal({ title: '暫時無法確認題目開放狀態', html: `<p>目前無法取得最新題庫索引 (可能是離線或網路不穩)，無法確認這份測驗中 ${fmtNum(info.pending)} 題尚未作答的程式組題題目是否仍然開放。</p>
          <p>為避免作答已停止使用的題目，建議先保留這份測驗，連上網路後再繼續 (已作答的題目都會保留)。妳也可以移除這些題目後繼續作答其他題目，被移除的題目不列入計分。</p>`,
          actions: [{ label: '稍後再繼續', value: 'later', kind: 'primary' }, { label: '移除這些題目並繼續', value: 'drop' }] });
        if (destroyed) return;
        if (v !== 'drop') {
          toast('已保留這份未完成的測驗，連上網路後可以從「繼續作答」接續。', { duration: 6000 });
          setHash('#/quiz'); tab = 'start'; renderTab();
          return;
        }
        info = voidUnverifiable(d);
      }
    }
    if (!info.changed) { runDraft(d); return; }
    const why = reasonText(info.byReason);
    if (!d.questions.length) {
      await qstore.clearDraft(); draft = null;
      toast(`這份未完成測驗的題目都已停止使用 (${why})，而且還沒有作答，測驗已結束 (沒有成績需要保留)。`, { duration: 7000 });
      setHash('#/quiz'); tab = 'start'; renderTab();
      return;
    }
    qstore.saveDraft(d, { force: true });
    draft = d;
    const kept = info.answered ? `已作答的 ${fmtNum(info.answered)} 題照常保留並計分。` : '';
    if (!info.unansweredLeft) {
      await modal({ title: '剩餘題目都已停止使用', html: `<p>這份測驗有 ${fmtNum(info.voided)} 題尚未作答的題目已停止使用 (${why})，已移除且不列入計分。${kept}</p><p>剩餘題目都已作答，系統將直接交卷結束這份測驗。</p>`,
        actions: [{ label: '交卷並查看結果', value: 'ok', kind: 'primary' }] });
      if (destroyed) return;
      runDraft(d, { autoSubmit: 'voided' });
      return;
    }
    await modal({ title: '部分題目已停止使用', html: `<p>這份測驗有 ${fmtNum(info.voided)} 題尚未作答的題目已停止使用 (${why})，已移除且不列入計分 (題數、正確率都不計)。${kept}</p><p>其餘 ${fmtNum(info.unansweredLeft)} 題可以繼續作答。</p>`,
      actions: [{ label: '繼續作答', value: 'ok', kind: 'primary' }] });
    if (destroyed) return;
    runDraft(d);
  }
  function runDraft(d, opts = {}) {
    if (sub && sub.destroy) sub.destroy();
    screen = 'run';
    clearTimeout(inputTimer);
    setHash(`#/quiz?run=${encodeURIComponent(d.attemptId)}`);
    window.scrollTo(0, 0);
    sub = createRunner(root, d, {
      data, autoSubmit: opts.autoSubmit || null,
      onExit: () => { sub.destroy(); sub = null; draft = qstore.peekDraft(); setHash('#/quiz'); tab = 'start'; renderTab(); },
      onSubmitted: id => { if (sub) { sub.destroy(); sub = null; } draft = null; location.hash = `#/quiz?result=${encodeURIComponent(id)}`; },
    });
  }
  function showLoading(msg) {
    root.innerHTML = `<div class="view qz-view"><div class="card qz-loading" role="status">${icon('refresh')}<span>${esc(msg)}</span></div></div>`;
  }

  /* 錯題重測(第 15 種)／弱點測驗(第 16 種)
     Phase 5.4A (D54-3)：同字義有多個候選題時優先用最近答錯 (含正式交卷未作答) 且仍合法的原題號 (preferQuestion)；
     學習計畫任務 new 以 retest 模式交接但不是錯題重測 → preferQuestion: false (一般候選規則 D54-1)。既有 preferType 不變。 */
  function retestPlan(c, senseIds, { preferQuestion = true } = {}) {
    const ps = personalSets();
    const ids = senseIds || [...ps.wrong];
    const prefer = new Map();
    ids.forEach(sid => { const m = ps.stats.get(sid); const lw = m && m.wrongResults[m.wrongResults.length - 1]; if (lw) prefer.set(sid, lw.type); });
    return { senseOrder: ids.slice().sort((a, b) => ((ps.stats.get(b) || {}).lastWrongAt || 0) - ((ps.stats.get(a) || {}).lastWrongAt || 0)), preferType: prefer, onlyOrdered: true,
      ...(preferQuestion ? { preferQuestion: preferQuestionMap(ids, ps.stats, qstore.getAttempt) } : {}) };
  }
  function weaknessPlan(listKey) {
    const ps = personalSets();
    const allSenses = []; data.entries.forEach(e => (e.senses || []).forEach(s => allSenses.push({ s, e })));
    const lists = weakLists(ps.stats, qstore.getNotes(), { now: Date.now(), level: store.getSenseLevel, leech: sid => ps.leech.has(sid), allSenses });
    const chosen = listKey ? lists.filter(l => l.key === listKey) : lists;
    const ranking = weaknessRanking(chosen, ps.stats);
    const prefer = new Map();
    ranking.forEach(({ senseId }) => { const m = ps.stats.get(senseId); const lw = m && m.wrongResults[m.wrongResults.length - 1]; if (lw) prefer.set(senseId, lw.type); });
    return { senseOrder: ranking.map(r => r.senseId), preferType: prefer, preferQuestion: preferQuestionMap(ranking.map(r => r.senseId), ps.stats, qstore.getAttempt), onlyOrdered: true, lists };
  }
  async function startCurrent() {
    let plan = {};
    if (cfg.mode === 'retest') plan = retestPlan(cfg);
    if (cfg.mode === 'weakness') plan = weaknessPlan(null);
    if ((cfg.mode === 'retest' || cfg.mode === 'weakness') && !plan.senseOrder.length) { toast(cfg.mode === 'retest' ? '錯題本目前沒有待加強的字義' : '目前還沒有足夠的紀錄可以分析弱點'); return; }
    startFrom(cfg, plan);
  }

  /* ------------------------------ 弱點分析 ------------------------------ */
  function renderWeak() {
    const ps = personalSets();
    const plan = weaknessPlan(null);
    const lists = plan.lists;
    const total = plan.senseOrder.length;
    const anyData = qstore.allResults().length || ps.leech.size || store.allSenseRecs().some(r => r.level > 0);
    const wordsOf = ids => ids.slice(0, 40).map(sid => { const si = senseInfo(data, sid); return si ? `<li><span lang="en">${esc(si.word)}</span> <span class="muted">${esc(si.pos)} ${esc(si.gloss)}</span></li>` : ''; }).join('');
    frame(`<section class="card qz-sec qz-weak-hero">
        <div><h2 class="fc-sec-title">針對我的弱點出題</h2>
          <p class="fc-hint qz-flow">依下方八個清單的實際紀錄排序(符合的清單越多、越近期答錯越優先)，每個字義一題，題型優先使用上次答錯的題型。共有 <strong>${fmtNum(total)}</strong> 個弱點字義。</p></div>
        <div class="qz-weak-ctl">
          ${segW('weakSize', [[10, '10 題'], [20, '20 題'], [30, '30 題'], [50, '50 題']], weakSize, '題數')}
          ${segW('weakStyle', [['practice', '練習模式'], ['exam', '考試模式']], weakStyle, '作答模式')}
          <button type="button" class="btn primary" data-qa="weak-start" ${total ? '' : 'disabled'}>${icon('target')}開始弱點測驗</button>
        </div>
        ${anyData ? '' : '<p class="notice">目前還沒有作答、複習或熟悉度紀錄，所以沒有弱點清單。完成幾次測驗或智慧複習後，這裡會依真實紀錄整理(不使用任何假資料)。</p>'}
      </section>
      <div class="qz-weak-grid">${lists.map(l => `<section class="card qz-weak-card" aria-labelledby="qz-wl-${l.key}">
          <div class="qz-weak-head"><h3 class="qz-bd-title" id="qz-wl-${l.key}">${esc(l.title)}</h3><span class="qz-weak-n">${fmtNum(l.senseIds.length)}</span></div>
          <p class="fc-hint">${esc(l.rule)}</p>
          ${l.senseIds.length ? `<details><summary>查看字義${l.senseIds.length > 40 ? '(前 40 個)' : ''}</summary><ul class="qz-wordlist">${wordsOf(l.senseIds)}</ul></details>
            <button type="button" class="btn sm" data-qa="weak-list" data-k="${l.key}">${icon('target')}以這個清單出題</button>` : '<p class="muted">目前沒有符合的字義。</p>'}
        </section>`).join('')}</div>`);
  }
  function segW(key, items, cur, label) {
    return `<div class="toggle-group fc-seg" role="group" aria-label="${esc(label)}">${items.map(([v, l]) => `<button type="button" data-w="${key}" data-v="${esc(String(v))}" aria-pressed="${String(cur) === String(v)}">${esc(l)}</button>`).join('')}</div>`;
  }
  function startWeak(listKey) {
    const plan = weaknessPlan(listKey);
    if (!plan.senseOrder.length) { toast('這個清單目前沒有字義'); return; }
    const c = sanitizeConfig({ ...defaultConfig(), mode: 'weakness', size: weakSize, style: weakStyle, timing: 'none' });
    const lab = listKey ? `弱點測驗：${(WEAK_LISTS.find(l => l.key === listKey) || {}).title}` : '個人弱點測驗';
    startFrom(c, { ...plan, label: lab });
  }

  /* ------------------------------ 測驗紀錄 ------------------------------ */
  function attemptMatches(a) {
    const f = histFilter;
    if (f.q) {
      const q = f.q.toLowerCase();
      const hay = [a.label, ...a.questions.map(x => x.type === 'matching' ? x.pairs.map(p => p.word).join(' ') : (senseInfo(data, x.senseId) || {}).word || '')].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (f.from && a.submittedAt < new Date(f.from + 'T00:00:00+08:00').getTime()) return false;
    if (f.to && a.submittedAt > new Date(f.to + 'T23:59:59+08:00').getTime()) return false;
    const senses = a.questions.flatMap(x => (x.type === 'matching' ? x.pairs.map(p => p.senseId) : [x.senseId])).map(sid => data.senseById.get(sid)).filter(Boolean);
    if (f.years.length && !senses.some(s => f.years.includes(s._.year))) return false;
    if (f.parts.length && !senses.some(s => f.parts.includes(s._.part))) return false;
    if (f.types.length && !a.questions.some(x => f.types.includes(x.type))) return false;
    return true;
  }
  function renderHistory() {
    const all = qstore.allAttempts().filter(a => a.status === 'submitted');
    const list = all.filter(attemptMatches);
    const hc = (g, v, l) => `<button type="button" class="chip" data-h="${g}" data-v="${esc(String(v))}" aria-pressed="${histFilter[g].includes(v)}">${esc(l)}</button>`;
    frame(`<section class="card fc-sec qz-hist-filter" aria-label="搜尋測驗紀錄">
        <div class="qz-hist-row">
          <label class="qz-inline-field grow"><span class="sr-only">搜尋</span><input class="input" type="search" placeholder="搜尋範圍說明或題目中的英文字詞" value="${esc(histFilter.q)}" data-h-input="q"></label>
          <label class="qz-inline-field"><span>從</span><input class="input" type="date" value="${esc(histFilter.from)}" data-h-input="from"></label>
          <label class="qz-inline-field"><span>到</span><input class="input" type="date" value="${esc(histFilter.to)}" data-h-input="to"></label>
        </div>
        <div class="fc-field"><div class="fc-label">官方級別</div><div class="chips">${data.years.map(y => hc('years', y, `Level ${y}`)).join('')}</div></div>
        ${data.parts.length ? `<div class="fc-field"><div class="fc-label">大題</div><div class="chips">${data.parts.map(pp => hc('parts', pp.code, pp.label)).join('')}</div></div>` : ''}
        <div class="fc-field"><div class="fc-label">題型</div><div class="chips">${QUIZ_TYPES.map(t => hc('types', t.key, t.short)).join('')}</div></div>
      </section>
      <p class="qz-count-line">共 ${fmtNum(list.length)} 份測驗${list.length !== all.length ? `(全部 ${fmtNum(all.length)} 份)` : ''}</p>
      <div class="qz-hist-list">${list.length ? list.map(a => {
        const types = [...new Set(a.questions.map(q => q.type))].map(typeLabel).join('、');
        return `<article class="card qz-hist-item">
          <div class="qz-hist-main">
            <div class="qz-hist-score ${a.score.pct >= 80 ? 'good' : a.score.pct >= 60 ? 'mid' : 'low'}">${a.score.pct}<span>分</span></div>
            <div class="qz-hist-info"><div class="qz-hist-title">${esc(fmtTime(a.submittedAt))}・${a.style === 'exam' ? '考試' : '練習'}・${a.questions.length} 題</div>
              <div class="qz-hist-desc">${esc(a.label || '')}</div>
              <div class="qz-hist-desc muted">${esc(types)}・答對 ${a.score.correct}・答錯 ${a.score.wrong}・未作答 ${a.score.unanswered}・${fmtDuration(a.score.durationMs)}・${esc(timingLabel(a.timing))}</div></div>
          </div>
          <div class="qz-hist-actions">
            <a class="btn sm" href="#/quiz?result=${encodeURIComponent(a.attemptId)}">${icon('chart')}查看結果</a>
            <button type="button" class="btn sm" data-qa="h-retake" data-id="${esc(a.attemptId)}">${icon('layers')}重做同份測驗</button>
            <button type="button" class="btn sm" data-qa="h-again" data-id="${esc(a.attemptId)}">${icon('refresh')}同範圍重新出題</button>
            <button type="button" class="btn sm ghost fc-danger" data-qa="h-delete" data-id="${esc(a.attemptId)}" aria-label="刪除這份測驗紀錄">${icon('trash')}</button>
          </div></article>`;
      }).join('') : `<div class="empty-state">${icon('list')}<p>${all.length ? '沒有符合條件的測驗紀錄。' : '還沒有測驗紀錄。完成第一份測驗後，這裡會保存題目、作答與成績。'}</p></div>`}</div>`);
  }
  async function deleteAttempt(id) {
    const a = qstore.getAttempt(id);
    if (!a) return;
    const v = await modal({ title: '刪除這份測驗紀錄？', html: `<p>會一併刪除這份測驗的 ${a.questions.length} 題作答結果，錯題本的統計也會重新計算。這個動作無法復原(建議先到個人設定匯出備份)。</p>`, actions: [{ label: '取消', value: null }, { label: '刪除', kind: 'danger-solid', value: 'ok' }] });
    if (v !== 'ok') return;
    await qstore.deleteAttempt(id);
    toast('已刪除測驗紀錄');
    renderHistory();
  }

  /* ------------------------------ 重做與重新出題 ------------------------------ */
  /* Phase 5.1a：撤銷授權的 Derived 題目保留紀錄，但不能重新作答 (只用目前仍可出題的題目) */
  async function playable(a, idxs, what) {
    let res;
    try { res = await availabilityOf(idxs.map(i => a.questions[i])); }
    catch (e) { console.error(e); toast('題庫載入失敗，請確認網路連線後再試一次。'); return null; }
    if (destroyed) return null;
    const keep = idxs.filter((_, k) => res.ok[k]);
    const blocked = idxs.length - keep.length;
    if (!blocked) return keep;
    if (!keep.length) { toast(`${what}的題目都已停止使用 (撤銷授權或題目內容已更新)。作答紀錄會保留，但不能重新作答。`, { duration: 6500 }); return null; }
    const go = await modal({
      title: '部分題目已停止使用',
      html: `<p>${what}有 ${fmtNum(blocked)} 題已停止使用 (撤銷授權或題目內容已更新)。作答紀錄會保留，但這些題目不能重新作答。</p><p>要只用其餘 ${fmtNum(keep.length)} 題開始嗎？</p>`,
      actions: [{ label: '取消', value: null }, { label: `開始 ${fmtNum(keep.length)} 題`, kind: 'primary', value: 'ok' }],
    });
    return go === 'ok' && !destroyed ? keep : null;
  }
  async function retake(a) {
    const keep = await playable(a, a.questions.map((q, i) => i), '這份測驗');
    if (!keep) return;
    const qs = keep.length === a.questions.length ? a.questions : keep.map(i => a.questions[i]);
    begin(cloneQuestions(qs), a.config, { seed: a.seed, label: `重做：${a.label || ''}`, retakeOf: a.attemptId });
  }
  function again(a) {
    cfg = sanitizeConfig(a.config); setQz('lastConfig', cfg);
    if (cfg.mode === 'retest') startFrom(cfg, retestPlan(cfg));
    else if (cfg.mode === 'weakness') startFrom(cfg, weaknessPlan(null));
    else startFrom(cfg, { label: a.label });
  }
  /* Phase 5.3C (D-2／C-01、C-02、C-07)：錯題重測依混合測驗 (mixed) 政策逐題確認 (配對原 4 題逐 ID、指紋／撤銷、語音)；
     按下時重新檢查，只用符合資格的題目，並先說明不符合的題數。不改走指定題型 (custom)。 */
  async function retestWrong(a) {
    const all = wrongQuestionIdx(a);
    if (!all.length) return;
    /* F-AUD-01：每次等待學生確認後、建立測驗前都重新核對資格；逐題位置判定有任何改變就重新說明並再次取得確認，
       不使用確認前的題目位置。連續改變 3 次就停止 (不開始測驗)。 */
    const check = async () => { try { return await retestEligibility(all.map(i => a.questions[i]), { confirmed: true }); } catch (e) { console.error(e); return null; } };
    const same = (x, y) => x.ok.length === y.ok.length && x.ok.every((v, k) => v === y.ok[k] && (x.reasons || [])[k] === (y.reasons || [])[k]);
    let el = await check();
    if (!el) { toast('題庫載入失敗，請確認網路連線後再試一次。'); return; }
    for (let round = 0; ; round++) {
      if (destroyed) return;
      const idx = all.filter((_, k) => el.ok[k]);
      const why = blockedText(el.blocked);
      if (!idx.length) {
        await modal({ title: round ? '重測資格已改變' : '沒有符合錯題重測資格的題目', html: `<p>${round ? '剛才確認後重新檢查，' : ''}這次答錯或未作答的 ${fmtNum(all.length)} 題都不符合錯題重測資格${why ? ` (${esc(why)})` : ''}。錯題重測只出混合測驗開放的題型；作答紀錄、成績與解析都會保留。${round ? '沒有開始測驗。' : ''}</p>${el.blockedTypes.some(t => bank.typeAllowed(t, 'custom')) && (el.blocked || {}).policy ? '<p>可以改用結果頁的「用指定題型練習同一題型」，由妳確認範圍與題型後再開始。</p>' : ''}`, actions: [{ label: '知道了', kind: 'primary', value: true }] });
        return;
      }
      if (idx.length === all.length && !round) break;          // 全部符合：剛完成檢查，直接開始
      if (round >= 3) { toast('重測資格持續改變，沒有開始測驗。請稍後再試。'); return; }
      const go = await modal({ title: round ? '重測資格已改變' : '部分錯題不符合重測資格', html: `${round ? '<p>剛才確認後重新檢查，符合重測資格的題目已改變。</p>' : ''}<p>這次答錯或未作答 ${fmtNum(all.length)} 題：符合錯題重測資格 ${fmtNum(idx.length)} 題、不符合 ${fmtNum(all.length - idx.length)} 題${why ? ` (${esc(why)})` : ''}。不符合的題目紀錄與解析照常保留。</p><p>要用符合資格的 ${fmtNum(idx.length)} 題開始錯題重測嗎？</p>`,
        actions: [{ label: '取消', value: null }, { label: `開始 ${fmtNum(idx.length)} 題`, kind: 'primary', value: 'ok' }] });
      if (go !== 'ok' || destroyed) return;
      const now = await check();
      if (!now) { toast('題庫載入失敗，沒有開始測驗。請確認網路連線後再試一次。'); return; }
      if (same(el, now)) { el = now; break; }
      el = now;
    }
    if (destroyed) return;
    const idx = all.filter((_, k) => el.ok[k]);
    const qs = reshuffle(idx.map(i => a.questions[i]), Date.now());
    const c = sanitizeConfig({ ...a.config, mode: 'retest', size: 'custom', customSize: Math.min(CUSTOM_SIZE_MAX, qs.length) });
    begin(qs, c, { seed: String(Date.now()), label: `錯題重測：${fmtTime(a.submittedAt)} 的測驗`, retakeOf: a.attemptId });
  }
  /* C-03～C-05：不符合重測資格的新題型 → 學生主動選擇的指定題型練習 (範圍、題型、可用題數 → 確認 → 既有組題器) */
  async function typePractice(a, { types, senseIds }) {
    senseIds = senseIds.slice(0, 200);                    // 確認視窗與交接用同一組字義
    const ok = await confirmCustom({ senseIds, types, size: Math.min(20, senseIds.length), title: '用指定題型練習同一題型', scopeLabel: `${fmtTime(a.submittedAt)} 測驗中不符合重測資格的錯題字義`,
      reason: '這些題型只在「指定題型練習」提供，不列入錯題重測。可以改用同一題型練習這些字義：' });
    if (!ok || destroyed) return;
    queueQuiz({ mode: 'plan', senseIds, size: Math.min(20, senseIds.length), types: ok.types, label: `指定題型練習：${fmtTime(a.submittedAt)} 的錯題字義` });
  }

  /* ------------------------------ 設定抽屜 ------------------------------ */
  function renderSettingsDrawer() {
    const d = settingsDrawer;
    const theme = getSettings().theme;
    const us = speech.voicesFor('us'), uk = speech.voicesFor('uk');
    const list = speech.voicesFor(qz.accent);
    const sw = (key, title, desc) => `<label class="switch-row"><span class="switch-text"><span class="t">${title}</span>${desc ? `<span class="d">${desc}</span>` : ''}</span>
      <span class="switch"><input type="checkbox" data-qzset="${key}" ${qz[key] ? 'checked' : ''}><span class="track"></span></span></label>`;
    const tg = (key, items, label) => `<div class="toggle-group" role="group" aria-label="${esc(label)}">${items.map(([v, l]) =>
      `<button type="button" data-qzset="${key}" data-v="${esc(String(v))}" aria-pressed="${String(qz[key]) === String(v)}">${esc(l)}</button>`).join('')}</div>`;
    d.body.innerHTML = `
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">拼字判定</h3></div>
        ${sw('caseSensitive', '區分大小寫', '開啟後，大小寫不同會判為錯誤(例：英文專有名詞)。預設不區分。')}
        ${sw('allowVariants', '接受英美拼法差異', '只接受經確認的英美拼法變體(例：color／colour、organize／organise)，不會因為拼法「相似」就判對。題目已逐題判定的拼法變體(依首字母及字母數提示)以題目為準，不受這個設定影響。')}
        <p class="fgroup-hint">一律去除前後空白、統一引號與連字號寫法、忽略句尾標點；連字號、空白或撇號位置錯誤會判為拼字錯誤；拼字正確但詞形不對(時態、單複數)會判為「不適當詞形」。設定只套用到之後開始的測驗。</p></div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">練習模式</h3></div>
        ${sw('instantSubmit', '點選選項後立即公布答案', '關閉時需按「確認答案」或 Enter 才會公布，可以先想清楚再確認。')}
        ${sw('showTimerDuringPractice', '不限時也顯示作答時間', '')}</div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">顯示</h3></div>
        <div class="fc-set-row"><span class="fc-set-label">題目字體</span>${tg('cardFont', CARD_FONTS.map(f => [f.key, f.label]), '題目字體大小')}</div>
        <div class="fc-set-row"><span class="fc-set-label">主題</span><div class="toggle-group" role="group" aria-label="主題">${[['light', '淺色'], ['dark', '深色'], ['system', '跟隨系統']].map(([v, l]) =>
          `<button type="button" data-theme-set="${v}" aria-pressed="${theme === v}">${l}</button>`).join('')}</div></div>
        <div class="fc-set-row"><span class="fc-set-label">減少動態</span>${tg('reduceMotion', [['system', '跟隨系統'], ['on', '開啟'], ['off', '關閉']], '減少動態效果')}</div>
        ${sw('focusDefault', '作答時預設進入專注模式', '隱藏側邊欄與底部導覽，只留下題目。按 Esc 可離開。')}</div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">發音與聽力題</h3></div>
        ${speechOK ? `<p class="fgroup-hint">使用瀏覽器內建語音(免費、不連線到其他服務)。此裝置可用英文語音：美式 ${us.length} 種、英式 ${uk.length} 種。</p>
          <div class="fc-set-row"><span class="fc-set-label">口音</span>${tg('accent', [['us', '美式'], ['uk', '英式']], '口音')}</div>
          ${list.length ? '' : `<p class="fgroup-hint warn">這個裝置沒有${qz.accent === 'uk' ? '英式' : '美式'}英文語音，播放時會改用其他英文語音。</p>`}
          ${list.length > 1 ? `<div class="fc-set-row"><label class="fc-set-label" for="qz-voice">語音</label><select class="select" id="qz-voice" data-qzset="voiceURI"><option value="">自動選擇</option>${list.map(v => `<option value="${esc(v.voiceURI)}" ${qz.voiceURI === v.voiceURI ? 'selected' : ''}>${esc(v.name)}(${esc(v.lang)})</option>`).join('')}</select></div>` : ''}
          <div class="fc-set-row"><span class="fc-set-label">語速</span>${tg('rate', RATES.map(r => [r.value, r.label]), '語速')}</div>
          <div class="fc-set-row"><span class="fc-set-label">播放次數</span>${tg('playLimit', PLAY_LIMITS.map(n => [n, n ? `最多 ${n} 次` : '不限']), '聽力題播放次數上限')}</div>
          ${sw('autoPlay', '聽力題出現時自動播放一次', '自動播放也算一次播放次數。')}
          <div class="fc-set-row"><button type="button" class="btn sm" data-qzset-act="test">${icon('sound')}試聽</button></div>`
        : `<p class="fgroup-hint warn">${icon('info', 'icon-sm')}這個瀏覽器不支援語音播放(Web Speech API)，聽音辨義與聽音拼字暫不開放。可改用最新版 Chrome、Edge 或 Safari。</p>`}
      </div>`;
    d.foot.innerHTML = `<button type="button" class="btn primary" data-qzset-act="close">完成</button>`;
  }
  function openSettings() {
    if (!settingsDrawer) {
      settingsDrawer = createDrawer({ title: '作答與發音設定', id: 'qz-settings' });
      settingsDrawer.el.addEventListener('click', e => {
        const b = e.target.closest('button[data-qzset]');
        if (b) {
          let v = b.dataset.v;
          const k = b.dataset.qzset;
          if (k === 'rate') v = Number(v);
          if (k === 'playLimit') v = Number(v);
          setQz(k, v); return;
        }
        const a = e.target.closest('[data-qzset-act]');
        if (a && a.dataset.qzsetAct === 'close') settingsDrawer.close();
        if (a && a.dataset.qzsetAct === 'test') speech.speak('Every word brings you one step closer.', { accent: qz.accent, voiceURI: qz.voiceURI, rate: qz.rate });
      });
      settingsDrawer.el.addEventListener('change', e => {
        const t = e.target;
        if (t.matches('input[type="checkbox"][data-qzset]')) setQz(t.dataset.qzset, t.checked);
        if (t.matches('select[data-qzset]')) setQz(t.dataset.qzset, t.value);
      });
      cleanups.push(() => settingsDrawer.destroy());
    }
    renderSettingsDrawer();
    settingsDrawer.open();
  }
  function showKeys() {
    modal({ title: '測驗快捷鍵', html: `<dl class="kv keys fc-keys">${QUIZ_SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl>
      <p class="section-note">正在輸入答案時，字母鍵與方向鍵不會觸發快捷鍵；Enter 送出答案。手機可直接點選選項。</p>`, actions: [{ label: '知道了', kind: 'primary', value: true }] });
  }

  /* ------------------------------ 分頁 ------------------------------ */
  function renderTab() {
    if (destroyed) return;
    if (sub && sub.destroy && screen !== 'run') { sub.destroy(); sub = null; }
    if (loadError) { renderError(); return; }
    if (tab === 'start') renderSetup();
    else if (tab === 'weak') { screen = 'weak'; renderWeak(); }
    else if (tab === 'history') { screen = 'history'; renderHistory(); }
    else if (tab === 'bank') {
      screen = 'bank';
      frame('<div class="qz-bank-root"></div>');
      sub = createTeacherPanel(root.querySelector('.qz-bank-root'), { data });
    }
  }
  function switchTab(t) {
    if (t === tab) return;
    tab = t;
    setHash('#/quiz' + (t !== 'start' ? `?tab=${t}` : ''));
    renderTab();
    const el = root.querySelector(`#qz-tab-${t}`);
    if (el) el.focus({ preventScroll: true });
  }
  /* 5.1b：題庫索引讀不到 (離線且沒有快取、索引損毀) 時無法確認未完成測驗的題目開放狀態 → 不提供繼續作答，並說明草稿已保留 */
  function renderError() {
    root.innerHTML = `<div class="view qz-view"><header class="page-head"><h1 class="page-title">自我測驗</h1></header>
      <div class="card error-box"><h2>題庫載入失敗</h2><p>無法讀取 <code>data/quiz/</code> 的題庫檔案(${esc(loadError.message || '')})。請確認網路連線，或確認網站檔案已完整上傳，然後重新整理。</p>
      ${draft ? '<p>妳未完成的測驗已原樣保留 (不會刪除，也不會計分)。連上網路並重新整理後，系統會先確認題目是否仍然開放，再讓妳繼續作答。</p>' : ''}
      <p><button type="button" class="btn" data-qa="reload">${icon('refresh')}重新整理</button></p></div></div>`;
  }

  /* ------------------------------ 事件 ------------------------------ */
  function onClick(e) {
    if (screen === 'run' || screen === 'result') return;
    const tb = e.target.closest('[data-tab]');
    if (tb) { switchTab(tb.dataset.tab); return; }
    if (screen === 'setup' && onSetupClick(e)) return;
    const w = e.target.closest('[data-w]');
    if (w) { if (w.dataset.w === 'weakSize') weakSize = Number(w.dataset.v); else weakStyle = w.dataset.v; renderWeak(); return; }
    const h = e.target.closest('[data-h]');
    if (h) {
      const g = h.dataset.h; let v = h.dataset.v; if (g === 'years') v = Number(v);
      const i = histFilter[g].indexOf(v); if (i < 0) histFilter[g].push(v); else histFilter[g].splice(i, 1);
      const y = window.scrollY; renderHistory(); window.scrollTo(0, y); return;
    }
    const b = e.target.closest('[data-qa]');
    if (!b || b.disabled) return;
    const act = b.dataset.qa;
    if (act === 'start') startCurrent();
    else if (act === 'resume') { const d = draft; if (d) { draft = d; resumeDraft(d); } }
    else if (act === 'abandon') {
      modal({ title: '放棄這份測驗？', html: '<p>未交卷的作答內容會被刪除，不會留下成績或錯題紀錄。</p>', actions: [{ label: '取消', value: null }, { label: '放棄', kind: 'danger-solid', value: 'ok' }] })
        .then(async v => { if (v === 'ok') { await qstore.clearDraft(); draft = null; toast('已放棄未完成的測驗'); renderSetup(); } });
    }
    else if (act === 'settings') openSettings();
    else if (act === 'keys') showKeys();
    else if (act === 'reset') { cfg = defaultConfig(); setQz('lastConfig', cfg); renderSetup(); toast('已重設測驗條件'); }
    else if (act === 'weak-start') startWeak(null);
    else if (act === 'weak-list') startWeak(b.dataset.k);
    else if (act === 'h-retake') { const a = qstore.getAttempt(b.dataset.id); if (a) retake(a); }
    else if (act === 'h-again') { const a = qstore.getAttempt(b.dataset.id); if (a) again(a); }
    else if (act === 'h-delete') deleteAttempt(b.dataset.id);
    else if (act === 'reload') location.reload();
    else if (act === 'mock-retry') { if (!retryMock()) refreshSetup(); }
  }
  let inputTimer = null;
  function onInput(e) {
    const t = e.target;
    if (t.matches('[data-cfg-input="customSize"]')) {
      clearTimeout(inputTimer);
      inputTimer = setTimeout(() => {
        if (destroyed || screen !== 'setup') return;
        const n = Math.round(Number(t.value));
        if (!Number.isFinite(n) || n < 1 || n > CUSTOM_SIZE_MAX) { toast(`自訂題數請輸入 1～${CUSTOM_SIZE_MAX}`); return; }
        cfg = sanitizeConfig({ ...cfg, customSize: n }); setQz('lastConfig', cfg);
        const sum = preview(cfg);
        const set = (k, v) => { const el = root.querySelector(`[data-k="${k}"]`); if (el) el.innerHTML = v; };
        set('n', `${fmtNum(sum.n)}<span class="unit">題</span>`);
        set('est', sum.n ? `約 ${Math.max(1, Math.round(sum.est / 60))} 分` : '—');
        const st = root.querySelector('[data-qa="start"]');
        if (st) { st.disabled = !sum.n; const n2 = st.querySelector('.fc-start-n'); if (n2) n2.textContent = `(${fmtNum(sum.n)} 題)`; }
      }, 350);
    }
    if (t.matches('[data-h-input]')) {
      // 搜尋框在離開焦點時也會觸發 change；已由 input 事件處理，避免開始測驗後又重繪歷史紀錄
      if (e.type === 'change' && t.type === 'search') return;
      clearTimeout(inputTimer);
      inputTimer = setTimeout(() => {
        if (destroyed || screen !== 'history') return;
        histFilter[t.dataset.hInput] = t.value;
        const pos = t.selectionStart;
        renderHistory();
        const el = root.querySelector(`[data-h-input="${t.dataset.hInput}"]`);
        if (el) { el.focus(); try { if (pos !== null && el.type === 'search') el.setSelectionRange(pos, pos); } catch (err) { /* noop */ } }
      }, t.type === 'search' ? 250 : 0);
    }
  }
  function onTabKey(e) {
    const t = e.target.closest('[role="tab"]');
    if (!t || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const i = TABS.findIndex(x => x.key === t.dataset.tab);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
    switchTab(TABS[n].key);
  }
  root.addEventListener('click', onClick);
  /* Phase 5.2：題型分組與「更多範圍條件」的展開狀態在本頁重繪時保持 */
  root.addEventListener('toggle', e => {
    const d = e.target;
    if (!d || !d.matches) return;
    if (d.matches('details.qz-tgroup')) typeGroupOpen[d.dataset.tgroup] = d.open;
    else if (d.matches('details.qz-adv')) advUserOpen = d.open;
  }, true);
  root.addEventListener('input', onInput);
  root.addEventListener('change', onInput);
  root.addEventListener('keydown', onTabKey);
  /* Phase 5.2 補修 (Q01／DF05)：恢復連線時依目前測驗範圍重新載入學測模擬題並更新題型狀態 (不必切換範圍) */
  const onOnline = () => { if (!destroyed) retryMock(); };
  window.addEventListener('online', onOnline);
  cleanups.push(() => window.removeEventListener('online', onOnline));
  cleanups.push(onQz((k, cur) => { qz = cur; if (settingsDrawer && settingsDrawer.isOpen) renderSettingsDrawer(); }));
  cleanups.push(speech.onVoices(() => { if (settingsDrawer && settingsDrawer.isOpen) renderSettingsDrawer(); }));
  cleanups.push(qstore.subscribe(evt => {
    if (destroyed || screen === 'run' || screen === 'result') return;
    if (['external', 'import', 'clear', 'lists', 'delete', 'draft-external'].includes(evt.type)) {
      draft = qstore.peekDraft();
      if (screen === 'setup') refreshSetup();
      else if (screen === 'history' || screen === 'weak') { const y = window.scrollY; renderTab(); window.scrollTo(0, y); }
    }
  }));

  /* ------------------------------ 初始化 ------------------------------ */
  (async () => {
    showLoading('正在載入題庫…');
    try { await bank.loadBase(); }
    catch (e) { console.error(e); loadError = e; }
    if (destroyed) return;
    draft = await qstore.loadDraft();
    if (destroyed) return;
    if (loadError) { renderError(); return; }
    const q = query();
    if (q.result) {
      const a = qstore.getAttempt(q.result);
      if (!a) { tab = 'history'; setHash('#/quiz?tab=history'); renderTab(); toast('找不到這份測驗紀錄'); return; }
      const needed = [...new Set(a.questions.map(x => x.type))];
      screen = 'result';
      sub = createResultView(root, a, {
        data, paper: q.view === 'paper',
        again, retake, retestWrong, typePractice,
        openPaper: x => { location.hash = `#/quiz?result=${encodeURIComponent(x.attemptId)}&view=paper`; },
        openResult: x => { location.hash = `#/quiz?result=${encodeURIComponent(x.attemptId)}`; },
      });
      void needed;
      return;
    }
    if (q.start === 'queued') {
      setHash('#/quiz');
      const h = takeHandoff();
      /* Phase 6：學習計畫的「自我測驗」任務與弱點推薦：依計畫指定的字義與題數出題(混合題型) */
      if (h && h.mode === 'plan' && Array.isArray(h.senseIds) && h.senseIds.length) {
        const ids = h.senseIds.filter(sid => data.senseById.has(sid));
        const size = Math.max(1, Math.min(CUSTOM_SIZE_MAX, Number(h.size) || ids.length, ids.length));
        /* Phase 7：學習分析的弱點測驗可指定題型(例如表現較弱的題型、多義字辨識)；未指定時維持混合題型 */
        const asked = Array.isArray(h.types) ? h.types : [];
        const ty = asked.filter(t => TYPE_BY_KEY[t] && !HANDOFF_UNSUPPORTED.includes(t));
        /* Phase 5.3 FINAL (F-AUD-03)：明確指定的題型有任何一種不能用這個方式出題 (學測模擬題、未知題型) 就不開始，
           不靜默拿掉題型，也不改走學習計畫或混合測驗 (指定題型都失效時以前會變成 plan 情境) */
        if (asked.length && ty.length !== asked.length) {
          renderTab();
          const bad = asked.filter(t => !ty.includes(t)).map(t => (TYPE_BY_KEY[t] ? TYPE_BY_KEY[t].label : String(t)));
          modal({ title: '沒有開始測驗', html: `<p>指定的題型 (${esc(bad.join('、'))}) 不能用指定字義的方式出題，所以沒有開始測驗，也不會改用其他題型或學習計畫、混合測驗。</p>`, actions: [{ label: '知道了', kind: 'primary', value: true }] });
          return;
        }
        const c = sanitizeConfig({ ...defaultConfig(), mode: ty.length ? 'custom' : 'mixed', ...(ty.length ? { types: ty } : {}), size: 'custom', customSize: size, style: 'practice' });
        /* Phase 5.1a (H-2)：未指定題型時依「學習計畫」題型策略組題 (新題型不自動納入)；學生明確指定題型時視同自選 */
        startFrom(c, { senseOrder: ids, onlyOrdered: true, label: h.label || '學習計畫測驗', typeContext: ty.length ? 'custom' : 'plan', exactTypes: ty.length > 0 });
        return;
      }
      /* Phase 5.3C (D-4)：學習分析的弱點推薦 → 自動弱點測驗 (mixed 政策；題型依既有 weakness selector 以上次答錯的題型優先)，
         只出分析頁選取的字義 (畫面已先預覽可用題數並由學生確認) */
      if (h && h.mode === 'weakness' && h.from === 'analytics' && Array.isArray(h.senseIds) && h.senseIds.length) {
        const ids = h.senseIds.filter(sid => data.senseById.has(sid));
        const size = Math.max(1, Math.min(CUSTOM_SIZE_MAX, Number(h.size) || ids.length, ids.length));
        const c = sanitizeConfig({ ...defaultConfig(), mode: 'weakness', size: 'custom', customSize: size, style: h.style || 'practice' });
        const ps = personalSets();
        const prefer = new Map();
        ids.forEach(sid => { const m = ps.stats.get(sid); const lw = m && m.wrongResults[m.wrongResults.length - 1]; if (lw) prefer.set(sid, lw.type); });
        startFrom(c, { senseOrder: ids, preferType: prefer, preferQuestion: preferQuestionMap(ids, ps.stats, qstore.getAttempt), onlyOrdered: true, label: h.label || '弱點測驗' });
        return;
      }
      if (h && Array.isArray(h.senseIds) && h.senseIds.length) {
        const c = sanitizeConfig({ ...defaultConfig(), mode: h.mode === 'weakness' ? 'weakness' : 'retest', size: 'custom', customSize: Math.min(CUSTOM_SIZE_MAX, h.senseIds.length), style: h.style || 'practice' });
        /* Phase 5.4A：是否為錯題重測依既有交接欄位判定 (Decision Register §2.3)，不因有 preferType 就視為重測 */
        const plan = h.mode === 'weakness' ? weaknessPlan(null) : retestPlan(c, h.senseIds, { preferQuestion: handoffRule(h) === 'D54-3' });
        if (h.mode !== 'weakness') { plan.senseOrder = h.senseIds.slice(); }
        startFrom(c, { ...plan, label: h.label || '錯題重測' });
        return;
      }
    }
    if (q.run && draft && draft.attemptId === q.run && !qstore.ownedElsewhere(draft)) { await resumeDraft(draft); return; }
    if (q.run) setHash('#/quiz');
    renderTab();
  })();

  return {
    destroy() {
      destroyed = true;
      if (sub && sub.destroy) sub.destroy();
      sub = null;
      speech.stop();
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      root.removeEventListener('change', onInput);
      root.removeEventListener('keydown', onTabKey);
      cleanups.forEach(fn => { try { fn(); } catch (e) { /* noop */ } });
      document.body.classList.remove('qz-focus', 'qz-running');
    },
  };
}
