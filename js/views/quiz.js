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
import { syncOffline, isOffline } from '../quiz/offline-bank.js';
import { isNetworkError } from '../datafetch.js';
import { levelOf } from '../ids.js';
import * as qstore from '../quiz/qstore.js';
import { getData } from '../data.js';
import { hfTag } from '../gsatx.js';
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
import { retestEligibility, blockedText, confirmCustom, consumeCustomIntent, HANDOFF_UNSUPPORTED } from './practice-entry.js';
import { smartEntryOf, computeSmart, canStart, sameDay, reuseAsOf, stableRun, confirmAsOf, paperMemo, resultSummary, MAX_CHANGES, GROUPS } from '../quiz/smart54.js';
import { draftConsent, draftGate, nextRevBase, exactCheck, stamp } from '../quiz/start-guard.js';
import { QUEUED_HASH, clearIntents, handoffKind } from '../quiz/handoff-intent.js';
import { bySenseMemo, activeErrorSet, weakLists, weaknessRanking, WEAK_LISTS, notebookItems } from '../quiz/notebook.js';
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
/* Phase 5.4C (UI54-03)：本次以智慧選題開始的測驗 → 組卷摘要 (字義組別、級別)。只在本頁記憶體 (模組層，換頁仍在、重新整理即消失)；
   不寫入測驗紀錄、草稿、備份或任何儲存，也不推測舊測驗或重新整理後的選題方式 (沒有就不顯示) */
const SMART_RUNS_MAX = 20;
const smartRuns = new Map();
function rememberSmartRun(id, memo) {
  smartRuns.delete(id); smartRuns.set(id, memo);
  while (smartRuns.size > SMART_RUNS_MAX) smartRuns.delete(smartRuns.keys().next().value);
}

/* 其他頁面(錯題本)要求開始一份指定字義的測驗 */
export function queueQuiz(req) {
  try { sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ ...req, at: Date.now() })); } catch (e) { /* noop */ }
  const target = QUEUED_HASH;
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
  /* Phase 5.4C：選題方式 (D54-4／D54-6)。'legacy'＝一般選題 (預設)；'adaptive'＝學生這次在設定頁主動選擇智慧選題。
     只在本頁記憶體：不寫入 lastConfig 或任何設定；換到考試、錯題重測即移除；開始測驗、重新整理、再次練習都回到一般選題 */
  let strategy = 'legacy';
  let smart = null;             // 智慧選題預覽流程 { gen, c, entry, seed, asOf, phase, r, changes, changed }
  let smartGen = 0;             // 請求代號：取消、改設定、換頁後舊回應一律忽略
  function invalidateSmart() { smartGen++; smart = null; }
  /* Phase 5.4C Final Hardening (F54C-02／03)：開始請求代號 (新的開始請求使較早的請求失效)；資料事件計數 (只在記憶體)：
     測驗紀錄、本機審查決定、教師題庫、測驗清單、我的單字本改變時前進，開始前最後邊界比對 */
  let startSeq = 0;
  let dataRev = 0;
  let engine54 = null;          // analytics/engine.js (智慧選題計算時才載入)：學習紀錄版本
  let smartClock = null;        // R-1：本頁上一次智慧預覽的分析時間與當時的學習紀錄版本 { asOf, version } (只在本頁記憶體)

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
    const stats = bySenseMemo(qstore.allResults());       // R-1：同一份作答紀錄只計算一次 (紀錄變動就換新陣列、重新計算)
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
    /* 離線模式：只等待已下載的級別；整個範圍都沒有下載時顯示「未下載」 */
    if (bank.mockReady(lvls)) { const miss = bank.missingLevels('gsat-mock', lvls); mockView = miss.length && lvls.every(n => miss.includes(n)) ? 'offline' : 'ready'; return; }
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
  /* 「重新載入學測模擬題」「重新連線」：離線時說明原因 (不會沒有反應)；有網路時解除離線模式並重新載入 */
  async function retryNetwork() {
    if (isOffline()) { toast('目前離線，還不能載入新的題庫。恢復連線後會自動載入。'); return; }
    await syncOffline();
    if (destroyed) return;
    if (!retryMock()) refreshSetup();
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
    if (r === 'offline' && t.key !== 'gsat-mock') return { k: 'offline', label: '未下載', reason: UNAVAILABLE_REASON.offline };
    if (r === 'offline' || (r === 'loading' && mockView === 'offline')) return { k: 'offline', label: '未下載', reason: '這個範圍的學測模擬題尚未下載。恢復連線後會自動載入。' };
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
      <span class="qz-type-no" aria-hidden="true">${t.no}</span><span class="fc-mode-text"><span class="t">${esc(t.label)}</span><span class="d qz-type-desc">${esc(t.desc)}</span><span class="d qz-avail ${dis ? 'off' : ''}"><span class="qz-avail-tag" data-k="${st.k}">${icon(STATUS_ICON[st.k] || 'info', 'icon-sm')}${esc(st.label)}<span class="sr-only">：</span></span>${esc(st.reason)}</span></span></button>`;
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
      /* 方案 B：本組可用題型全部已選 → 「清除」，否則「全選」(只加入「可用」的題型，不放寬任何開放限制) */
      const allOn = okN > 0 && selN === okN;
      const allBtn = okN ? `<button type="button" class="link-btn qz-tgroup-all" data-qa="tgroup-all" data-g="${g.key}" aria-label="${allOn ? '清除' : '全選'}「${esc(g.label)}」的可用題型">${allOn ? '清除' : '全選'}</button>` : '';
      return `<details class="qz-tgroup" data-tgroup="${g.key}" ${open ? 'open' : ''}><summary class="qz-tgroup-sum${okN ? ' has-all' : ''}"><span class="qz-tgroup-title">${esc(g.label)}</span><span class="qz-tgroup-note">可用 ${fmtNum(okN)}／${fmtNum(ts.length)} 種${selN ? `・已選 ${fmtNum(selN)}` : ''}</span>${icon('chevron', 'qz-tgroup-icon')}</summary>${allBtn}
        <div class="fc-modes qz-types" role="group" aria-label="${esc(g.label)}">${ts.map(t => typeCard(t, avail, true)).join('')}</div>${g.keys.includes('gsat-mock') && (mockView === 'offline' || mockView === 'failed') ? mockRetryHTML() : ''}</details>`;
    }).join('');
    const rest = QUIZ_TYPES.filter(t => !used.has(t.key));
    return groups + (rest.length ? `<div class="fc-modes qz-types" role="group" aria-label="其他題型">${rest.map(t => typeCard(t, avail, true)).join('')}</div>` : '');
  }
  /* 離線模式說明：哪些題目可用、怎麼先下載 */
  function offlineHTML() {
    if (!bank.isLimited()) return '';
    return `<div class="notice qz-offline" data-qz-offline>${icon('wifi-off')}<span><strong>${isOffline() ? '目前離線' : '目前連不上網路'}：</strong>只能用這台裝置已下載的題目測驗。想在離線時練習更多題目，請先在有網路時到<a href="#/settings?section=offline">「個人設定」的「離線與 App」</a>下載各級別。${isOffline() ? '' : `<br><button type="button" class="btn sm" data-qa="net-retry">${icon('refresh', 'icon-sm')}重新連線</button>`}</span></div>`;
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
  /* ------------------------------ 方案 B：手機浮動列、題數選單、題型說明、分組全選 ------------------------------
     手機與平板 (≤899px)：完整的「本次測驗」面板 (2×2 資訊格、全寬主按鈕、單行錯題本入口) 留在頁尾、不再整塊浮動；
     浮動的只剩一條精簡列 (題數按鈕、預估時間／時間限制、開始按鈕)，捲到頁尾看見完整面板時自動隱藏。 */
  const WIDE_MQ = '(min-width: 900px)';
  const isWide = () => !window.matchMedia || window.matchMedia(WIDE_MQ).matches;
  let dockIO = null;
  function watchDock() {
    if (dockIO) { dockIO.disconnect(); dockIO = null; }
    const dock = root.querySelector('[data-qz-dock]'), sumEl = root.querySelector('.qz-summary');
    if (!dock || !sumEl) return;
    const set = on => { dock.classList.toggle('is-off', on); dock.inert = on; };
    const r = sumEl.getBoundingClientRect();
    set(r.top < window.innerHeight && r.bottom > 0);
    if (!('IntersectionObserver' in window)) return;
    dockIO = new IntersectionObserver(es => { const e = es[es.length - 1]; if (e) set(e.isIntersecting); });
    dockIO.observe(sumEl);
  }
  cleanups.push(() => { if (dockIO) dockIO.disconnect(); dockIO = null; });
  if (window.matchMedia) {
    const mq = window.matchMedia(WIDE_MQ);
    const onWide = () => { if (!destroyed && screen === 'setup') refreshSetup(); };
    if (mq.addEventListener) { mq.addEventListener('change', onWide); cleanups.push(() => mq.removeEventListener('change', onWide)); }
  }
  /* 題數選單 (底部選單)：與設定頁「題數」相同的選項與上限 (1～CUSTOM_SIZE_MAX)，選了立即套用並關閉 */
  function applySize(size, customSize) {
    const next = { ...cfg, size };
    if (customSize != null) next.customSize = customSize;
    cfg = sanitizeConfig(next);
    setQz('lastConfig', cfg);
    const y = window.scrollY;
    renderSetup();
    window.scrollTo(0, y);
  }
  async function openSizeSheet() {
    const p = preview(cfg);
    const cur = cfg.size, isCustom = cur === 'custom';
    const opts = SIZES.map(n => `<button type="button" class="qz-ss-opt" data-ss="${n}" aria-pressed="${cur === n}">${n} 題</button>`).join('');
    const html = `<p class="qz-ss-note">目前範圍最多可出 ${fmtNum(p.cap)} 題 (每個字義一題)；超過時會自動調整。</p>
      <div class="qz-ss-grid" role="group" aria-label="題數">${opts}<button type="button" class="qz-ss-opt" data-ss-more aria-pressed="${isCustom}" aria-expanded="${isCustom}" aria-controls="qz-ss-custom">自訂</button></div>
      <div class="qz-ss-custom" id="qz-ss-custom" ${isCustom ? '' : 'hidden'}><label class="qz-inline-field"><span>自訂題數</span><input class="input qz-num-input" type="number" min="1" max="${CUSTOM_SIZE_MAX}" step="1" value="${cfg.customSize}" inputmode="numeric" data-ss-input aria-describedby="qz-ss-hint"> 題</label>
        <button type="button" class="btn sm primary" data-ss="custom">套用</button>
        <p class="qz-ss-hint" id="qz-ss-hint">可輸入 1～${CUSTOM_SIZE_MAX} 題。</p></div>`;
    let picked = null;
    const v = await modal({
      title: '題數', html, cls: 'qz-sheet', actions: [{ label: '取消', value: null }],
      onRender: (wrap, close) => {
        const body = wrap.querySelector('.modal-body');
        const box = body.querySelector('#qz-ss-custom'), inp = body.querySelector('[data-ss-input]');
        body.addEventListener('click', e => {
          if (e.target.closest('[data-ss-more]')) {
            box.hidden = false; e.target.closest('[data-ss-more]').setAttribute('aria-expanded', 'true');
            inp.focus(); inp.select(); return;
          }
          const b = e.target.closest('[data-ss]');
          if (!b) return;
          if (b.dataset.ss === 'custom') {
            const n = Math.round(Number(inp.value));
            if (!Number.isFinite(n) || n < 1 || n > CUSTOM_SIZE_MAX) { toast(`自訂題數請輸入 1～${CUSTOM_SIZE_MAX}`); inp.focus(); return; }
            picked = { size: 'custom', customSize: n };
          } else picked = { size: Number(b.dataset.ss) };
          close('ok');
        });
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); body.querySelector('[data-ss="custom"]').click(); } });
        requestAnimationFrame(() => { const f = body.querySelector('.qz-ss-opt[aria-pressed="true"]') || body.querySelector('.qz-ss-opt'); if (f && wrap.isConnected) f.focus(); });
      },
    });
    if (destroyed || screen !== 'setup') return;
    if (v === 'ok' && picked) applySize(picked.size, picked.customSize);
    const btn = root.querySelector('[data-qa="size-sheet"]');
    if (btn) btn.focus({ preventScroll: true });
  }
  /* 題型說明：畫面上題型改為單行，13 種題型的說明與目前狀態集中在這裡 */
  function showTypesHelp() {
    const avail = preview(cfg).avail;
    const html = TYPE_GROUPS.map(g => `<h3 class="qz-th-group">${esc(g.label)}</h3><dl class="qz-th-list">${g.keys.map(k => TYPE_BY_KEY[k]).filter(Boolean).map(t => {
      const st = typeStatus(t, avail.byType[t.key]);
      return `<div><dt>${t.no}. ${esc(t.label)}</dt><dd>${esc(t.desc)}<span class="qz-th-st">${esc(st.label)}：${esc(st.reason)}</span></dd></div>`;
    }).join('')}</dl>`).join('');
    modal({ title: '題型說明', html: `<div class="qz-th">${html}</div>`, actions: [{ label: '知道了', kind: 'primary', value: true }],
      onRender: wrap => requestAnimationFrame(() => { const m = wrap.querySelector('.modal'); if (m) m.scrollTop = 0; }) });
  }
  /* 分組全選／清除：只加入目前「可用」的題型；清除後至少要留一種題型 (與逐一取消相同規則) */
  function toggleTypeGroup(gk) {
    const g = TYPE_GROUPS.find(x => x.key === gk);
    if (!g) return;
    const avail = preview(cfg).avail;
    const okKeys = g.keys.filter(k => TYPE_BY_KEY[k] && typeStatus(TYPE_BY_KEY[k], avail.byType[k]).k === 'ok');
    if (!okKeys.length) return;
    const allOn = okKeys.every(k => cfg.types.includes(k));
    const types = allOn ? cfg.types.filter(k => !g.keys.includes(k)) : [...new Set([...cfg.types, ...okKeys])];
    if (!types.length) { toast('至少要選一種題型'); return; }
    cfg = sanitizeConfig({ ...cfg, types, typesAuto: false });
    setQz('lastConfig', cfg);
    const y = window.scrollY;
    renderSetup();
    window.scrollTo(0, y);
    const b = root.querySelector(`[data-qa="tgroup-all"][data-g="${CSS.escape(gk)}"]`);
    if (b) b.focus({ preventScroll: true });
    toast(allOn ? `已清除「${g.label}」的題型` : `已選取「${g.label}」的 ${fmtNum(okKeys.length)} 種可用題型`);
  }
  function renderSetup(opts = {}) {
    screen = 'setup';
    if (smart) invalidateSmart();          // 回到設定頁：已產生的智慧預覽失效 (需重新預覽)
    const smartOn = strategy === 'adaptive' && !!smartEntryOf(cfg);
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
    /* 方案 B：電腦版 (≥900px) 題數放在右側「本次測驗」開始按鈕上方；手機與平板留在「題數、模式與時間」，
       另由下方浮動列的「題數」按鈕開啟選單。題數按鈕在畫面上只出現一組 (跨越寬度時重繪) */
    const wide = isWide();
    const sizeField = `<div class="fc-field qz-size-field"><div class="fc-label">題數</div>
              ${seg('size', SIZES.map(s => [s, `${s} 題`]).concat([['custom', '自訂']]), cfg.size, '題數')}
              ${cfg.size === 'custom' ? `<label class="qz-inline-field"><span>自訂題數</span><input class="input qz-num-input" type="number" min="1" max="${CUSTOM_SIZE_MAX}" step="1" value="${cfg.customSize}" data-cfg-input="customSize" inputmode="numeric"> 題(1～${CUSTOM_SIZE_MAX})</label>` : ''}</div>`;
    const startOk = !!p.n && !(cfg.source === 'list' && !cfg.listId) && !(cfg.source === 'wlist' && !cfg.wlistKey);
    const estText = p.n ? `約 ${Math.max(1, Math.round(p.est / 60))} 分` : '—';
    const timeText = timingLabel({ kind: cfg.timing, perSec: cfg.perSec, wholeSec: cfg.wholeMin * 60 });
    const panel = `
      ${resumeHTML()}
      ${offlineHTML()}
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
                ${chip('highFreq', 1, `歷屆高頻${hfTag()}`, cfg.highFreq)}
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
            ${cfg.mode === 'custom' ? `<div class="fc-field qz-types-field"><div class="fc-label qz-types-label"><span>題型 <span class="fc-label-note">可複選・右側為目前範圍可出題數</span></span><button type="button" class="link-btn qz-types-help" data-qa="types-help" aria-haspopup="dialog">${icon('info', 'icon-sm')}題型說明</button></div>
              <div class="qz-tgroups" role="group" aria-label="題型">${typeGroupsHTML(p.avail)}</div></div>` : `<div class="fc-field"><div class="fc-label">本次會使用的題型</div>
              <div class="chips">${p.types.length ? p.types.map(t => `<span class="badge">${esc(typeLabel(t))}</span>`).join('') : '<span class="muted">目前範圍沒有可用題型</span>'}</div>
              ${customOnly.length ? `<p class="fc-hint qz-policy-hint">${icon('info', 'icon-sm')}${esc(customOnly.join('、'))}目前只在「自選題型」提供，不列入混合題型、錯題重測及弱點測驗。</p>` : ''}</div>`}
            ${smartEntryOf(cfg) ? `<fieldset class="fc-field qz-strategy" data-qz-strategy><legend class="fc-label">選題方式</legend>
              <label class="qz-strat"><input type="radio" name="qz-strategy" value="legacy" data-strategy ${smartOn ? '' : 'checked'}><span class="qz-strat-text"><strong>一般選題 (預設)</strong><small>依妳的範圍及題型安排題目。</small></span></label>
              <label class="qz-strat"><input type="radio" name="qz-strategy" value="adaptive" data-strategy ${smartOn ? 'checked' : ''}><span class="qz-strat-text"><strong>智慧選題</strong><small>依妳近期有效學習紀錄、待加強字義與題目練習情形安排題目。</small></span></label>
            </fieldset>` : `<p class="fc-hint qz-strategy-na" data-qz-strategy-na>此模式沿用原本的選題方式。</p>`}
            ${!speechOK ? `<p class="fc-hint warn">${icon('info', 'icon-sm')}這個瀏覽器不支援語音播放。聽音辨義與聽音拼字目前無法使用，其他題型不受影響。</p>` : ''}
            <p class="fc-hint">${icon('info', 'icon-sm')}學測詞彙模擬題共 ${mockTotal} 題，已通過教師審查 ${mockOk} 題${pendingRare ? `；熟字僻義題目前 ${pendingRare} 題待教師審查` : ''}。未通過審查的題目不會出現在測驗中。</p>
          </section>

          <section class="card fc-sec" aria-labelledby="qz-h-size">
            <h2 class="fc-sec-title" id="qz-h-size">${wide ? '作答模式與時間' : '題數、模式與時間'}</h2>
            ${wide ? '' : sizeField}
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
            <div><dt>預估時間</dt><dd data-k="est">${estText}</dd></div>
            <div><dt>時間限制</dt><dd class="sm">${esc(timeText)}</dd></div>
          </dl>
          ${wide ? sizeField : ''}
          <p class="fc-sum-desc">${esc(scopeLabel(cfg))}</p>
          ${p.n && p.n < sizeOf(cfg) ? `<p class="fc-sum-note">目前範圍最多只能出 ${fmtNum(p.cap)} 題(每個字義一題)，已自動調整。</p>` : ''}
          <button type="button" class="btn primary fc-start" data-qa="start" ${smartOn ? 'data-smart="1"' : ''} ${startOk ? '' : 'disabled'}>${icon('target')}${smartOn ? '預覽智慧選題' : `開始${cfg.style === 'exam' ? '考試' : '練習'}${p.n ? `<span class="fc-start-n">(${fmtNum(p.n)} 題)</span>` : ''}`}</button>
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
      </div>
      ${wide ? '' : `<div class="qz-dock" role="group" aria-label="本次測驗快速操作" data-qz-dock>
        <button type="button" class="qz-dock-size" data-qa="size-sheet" aria-haspopup="dialog"><span class="k">題數</span><span class="v"><span data-k="dock-n">${fmtNum(p.n)}</span> 題${icon('chevron', 'icon-sm')}</span></button>
        <span class="qz-dock-info"><span data-k="dock-est">${estText}</span><span>${esc(timeText)}</span></span>
        <button type="button" class="btn primary qz-dock-start" data-qa="start-dock" ${smartOn ? 'data-smart="1"' : ''} ${startOk ? '' : 'disabled'}>${icon('target')}${smartOn ? '預覽智慧選題' : `開始${cfg.style === 'exam' ? '考試' : '練習'}`}</button>
      </div>`}`;
    frame(panel);
    watchDock();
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
    if (!smartEntryOf(cfg)) strategy = 'legacy';     // CUI-07：考試模式、錯題重測不提供智慧選題 (切回仍是一般選題)
    setQz('lastConfig', cfg);
    const y = window.scrollY;
    renderSetup({ focus: { g, v: String(b.dataset.v) } });
    window.scrollTo(0, y);
    return true;
  }

  /* ------------------------------ 開始作答 ------------------------------ */
  /* Phase 5.4C (CUI-51／設計 §8.1)：學生同意放棄舊的未完成測驗後，等正式組卷成功才由新測驗取代；
     取消、題型改變、載入或組卷失敗都保留原草稿 (仍可繼續作答)。
     Final Hardening (F54C-02)：不先清除舊草稿。學生同意放棄的是對話框當下那一份 (編號、revision、擁有分頁)；
     所有 await 之後、同一個同步區段內核對草稿槽 (start-guard.draftGate)，通過才 begin，由新草稿依既有草稿契約取代 (單槽覆寫)。
     中途離開頁面、改送新的開始請求、其他分頁接手或開始了另一份 → 不開始，原草稿原樣保留。 */
  const DISCARD_DRAFT = { title: '還有一份未完成的測驗', html: '<p>開始新的測驗會放棄未完成的那一份(不會留下成績)。要繼續嗎？</p>', actions: [{ label: '取消', value: null }, { label: '放棄並開始新測驗', kind: 'danger-solid', value: 'ok' }] };
  const DRAFT_STOP = {
    'draft-appeared': '剛才有另一份未完成的測驗 (可能是在其他分頁開始的)。為避免覆蓋它，沒有開始新的測驗。',
    'draft-replaced': '妳同意放棄的那份未完成測驗剛剛已換成另一份 (可能是在其他分頁開始的)。為避免覆蓋它，沒有開始新的測驗。',
    'draft-changed': '妳同意放棄的那份未完成測驗剛剛有變動 (可能在其他分頁繼續作答)。為避免覆蓋，沒有開始新的測驗，未完成的測驗已保留。',
    'draft-owned-elsewhere': '這份未完成的測驗正在其他分頁作答中。為避免覆蓋，沒有開始新的測驗，未完成的測驗已保留。請先在那個分頁交卷或放棄，或在這裡接手後再開始。',
  };
  function draftStop(reason) {
    draft = qstore.peekDraft();
    return modal({ title: '沒有開始新的測驗', html: `<p>${esc(DRAFT_STOP[reason] || DRAFT_STOP['draft-changed'])}</p>`, actions: [{ label: '知道了', kind: 'primary', value: true }] });
  }
  /* 草稿槽目前的草稿 (localStorage 為準；無法使用時用記憶體中的這一份) */
  const slotDraft = () => qstore.peekDraft() || draft;
  /* F54C-01：指定題型 (exactTypes) 在已確認字義範圍內是否仍全部可出題 (正式 availability／typesFor：題型政策、本機審查決定、語音、題庫)；
     字義範圍不得縮小；試卷 (選填) 只能有確認的題型與字義 */
  function exactProblem(c, p, ordered, exact, typeContext, questions = null) {
    const sc = ordered ? p.scope.filter(x => ordered.has(x.s.senseId)) : p.scope;
    const av = availability(sc, { speech: speechOK, difficulty: c.difficulty });
    const r = exactCheck({ confirmed: ordered ? [...ordered] : sc.map(x => x.s.senseId), scopeIds: sc.map(x => x.s.senseId), types: exact, okTypes: typesFor(c, av, typeContext), questions });
    return r.ok ? null : r;
  }
  async function exactStop(plan, r) {
    const names = (r.lost || []).map(t => (TYPE_BY_KEY[t] ? TYPE_BY_KEY[t].label : t)).join('、');
    const lvls = [...new Set((plan.senseOrder || []).map(levelOf).filter(Boolean))];
    const offline = (r.lost || []).some(t => bank.missingLevels(t, lvls).length);
    const why = names ? `${names} 目前不能在妳確認的字義範圍出題${offline ? ' (目前離線，題庫尚未下載到這台裝置)' : ''}` : '妳確認的字義範圍或題目已改變';
    const html = `<p>確認後題目狀態已改變：${esc(why)}，所以沒有開始測驗，也不會只用其他題型開始。請重新選擇並確認。</p>`;
    if (plan.recover) { const x = plan.recover; await h2Recover(x.h, x.ids, x.ty, x.size, 'exact-' + (names ? 'type-lost' : 'scope'), { html }); return; }
    modal({ title: '沒有開始測驗', html, actions: [{ label: '知道了', kind: 'primary', value: true }] });
  }
  async function startFrom(c, plan = {}) {
    const tok = ++startSeq;
    const alive = () => !destroyed && tok === startSeq;
    const ordered = plan.onlyOrdered && Array.isArray(plan.senseOrder) && plan.senseOrder.length ? new Set(plan.senseOrder) : null;
    const exact = plan.exactTypes ? [...new Set(c.types || [])] : null;
    const shown = plan.ignoreDraft ? null : slotDraft();
    const seen = draftConsent(shown);              // 學生在對話框看到並同意放棄的那一份
    if (shown) {
      const v = await modal(DISCARD_DRAFT);
      if (v !== 'ok' || !alive()) return;
    }
    let p = preview(c, plan.typeContext);
    /* F54C-01：開始前先在已確認字義範圍核對 (不是整個設定範圍) */
    if (exact) { const bad = exactProblem(c, p, ordered, exact, plan.typeContext); if (bad) { renderTab(); exactStop(plan, bad); return; } }
    const types = p.types;
    if (!types.length || !p.n) { toast(bank.isLimited() ? '這個範圍的題目尚未下載到這台裝置，連上網路後再試。' : '目前範圍沒有可用題目'); return; }
    showLoading('正在準備題目…');
    perfMark('v6k-quiz-start');
    /* Phase 5.3 FINAL (F-AUD-03)：只出指定字義 (onlyOrdered) 時只載入這些字義所在級別的題庫，與入口確認時的可用題型一致
       (離線時只下載了部分級別也能開始；其他級別本來就不會出題) */
    const loadLv = [...new Set((ordered ? p.scope.filter(x => ordered.has(x.s.senseId)) : p.scope).map(x => x.s.ceecLevel))];
    try { await bank.loadTypes(types, loadLv); }
    catch (e) {
      console.error(e);
      if (!alive()) return;
      /* 連不上網路 (包含瀏覽器回報有網路、實際沒有回應)：改為只列出已下載的題目，由學生確認題型後再開始，不自動換題 */
      let limited = false;
      if (isNetworkError(e) && !bank.isLimited()) { limited = await syncOffline({ assume: true }); if (!alive()) return; }
      toast(limited ? '目前連不上網路，部分題庫尚未下載。再次開始時，只會使用這台裝置已下載的題目。' : '題庫載入失敗，請確認網路連線後再試一次。', { duration: 6000 });
      renderTab(); return;
    }
    if (!alive()) return;
    /* F54C-01：等待期間狀態可能改變 (本機審查決定、題庫、語音) → 以目前狀態重新計算範圍與可用題數，在已確認字義範圍再核對一次才組卷
       (確認的題型全部失效、確認範圍變成 0 題時也說明是哪個題型，並請學生重新選擇) */
    if (exact) {
      p = preview(c, plan.typeContext);
      const bad = exactProblem(c, p, ordered, exact, plan.typeContext);
      if (bad) { renderTab(); exactStop(plan, bad); return; }
    }
    const seed = String(Date.now()) + Math.random().toString(36).slice(2, 6);
    perfMark('v6k-quiz-loaded');
    const built = buildQuiz({ data, cfg: c, scope: p.scope, avail: p.avail, seed, senseOrder: plan.senseOrder, preferType: plan.preferType, preferQuestion: plan.preferQuestion, onlyOrdered: plan.onlyOrdered, typeContext: plan.typeContext });
    perfMark('v6k-quiz-built');
    if (!built.questions.length) { toast('目前範圍沒有可用題目'); renderTab(); return; }
    /* ---- 開始邊界 (從這裡到 begin 沒有 await) ---- */
    if (exact) { const bad = exactProblem(c, p, ordered, exact, plan.typeContext, built.questions); if (bad) { renderTab(); exactStop(plan, bad); return; } }
    const gate = draftGate(seen, qstore.peekDraft(), { elsewhere: d => qstore.ownedElsewhere(d) });
    if (!gate.ok) { renderTab(); draftStop(gate.reason); return; }
    // Phase 8.2.1：同一字義、相同例句(或同一字義的審查修訂題)不重複出題，實際題數可能比預估少；不以重複題或待審題補足
    const want = Math.min(p.n, built.target || p.n);
    if (built.questions.length < want) toast(`本次實際出 ${fmtNum(built.questions.length)} 題：為避免同一字義或相同例句在同一次測驗重複出現，可用題目比預估的 ${fmtNum(want)} 題少。`, { duration: 6500 });
    begin(built.questions, c, { seed, label: plan.label || scopeLabel(c) });
  }
  /* 新草稿取代草稿槽：revision 高於舊草稿 (重新整理時 loadDraft 取 revision 較高者，舊草稿不會復活)，並立即寫入 IndexedDB */
  function begin(questions, c, { seed, label, retakeOf }) {
    const timing = { kind: c.timing, perSec: c.perSec, wholeSec: c.wholeMin * 60 };
    const old = slotDraft();
    const d = newDraft({ questions, config: c, style: c.style, timing, label, generator: GENERATOR_VERSION, seed, retakeOf });
    d.rev = nextRevBase(old, draft);
    draft = d;
    runDraft(draft);
    qstore.flushDraft();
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
    const { ps, lists, ranking } = weaknessRanked(listKey);
    const prefer = new Map();
    ranking.forEach(({ senseId }) => { const m = ps.stats.get(senseId); const lw = m && m.wrongResults[m.wrongResults.length - 1]; if (lw) prefer.set(senseId, lw.type); });
    return { senseOrder: ranking.map(r => r.senseId), preferType: prefer, preferQuestion: preferQuestionMap(ranking.map(r => r.senseId), ps.stats, qstore.getAttempt), onlyOrdered: true, lists };
  }
  /* 弱點字義排序 (弱點測驗的範圍及順序)；R-1：智慧選題只需要範圍，不另算偏好題型／題號 (結果與 weaknessPlan 的 senseOrder 相同) */
  function weaknessRanked(listKey) {
    const ps = personalSets();
    const allSenses = []; data.entries.forEach(e => (e.senses || []).forEach(s => allSenses.push({ s, e })));
    const lists = weakLists(ps.stats, qstore.getNotes(), { now: Date.now(), level: store.getSenseLevel, leech: sid => ps.leech.has(sid), allSenses });
    const chosen = listKey ? lists.filter(l => l.key === listKey) : lists;
    return { ps, lists, ranking: weaknessRanking(chosen, ps.stats) };
  }
  async function startCurrent() {
    if (strategy === 'adaptive' && smartEntryOf(cfg)) { smartPreview(); return; }
    let plan = {};
    if (cfg.mode === 'retest') plan = retestPlan(cfg);
    if (cfg.mode === 'weakness') plan = weaknessPlan(null);
    if ((cfg.mode === 'retest' || cfg.mode === 'weakness') && !plan.senseOrder.length) { toast(cfg.mode === 'retest' ? '錯題本目前沒有待加強的字義' : '目前還沒有足夠的紀錄可以分析弱點'); return; }
    startFrom(cfg, plan);
  }

  /* ------------------------------ Phase 5.4C 智慧選題 (S2 計算中 → S3 預覽 → S4 開始前即時重驗) ------------------------------
     - 學生在設定頁主動選擇「智慧選題」並按「預覽智慧選題」才載入策略模組及學習紀錄 (一般選題完全不經過這裡，CUI-01)。
     - seed 在預覽前固定；預覽是同一 seed 的正式 buildQuiz 唯讀預組卷 (不建立測驗、不動草稿、不寫任何紀錄)。
     - 開始前以同一 seed、asOf 重新計算策略與組卷，逐字比對完整權杖；不同就不開始並請學生重新確認，連續 3 次停止 (UI54-05)。
     - 明確智慧意圖缺少本次策略產出的兩個 Map → 不呼叫組卷器、不改用一般選題 (smart54.computeSmart 守門，CUI-59／60)。
     - 學生同意放棄舊的未完成測驗後，等重驗通過才清除；取消、失效、失敗都保留 (CUI-51)。 */
  const ENTRY_LABEL = { custom: '自選題型', mixed: '混合題型', weakness: '個人弱點測驗' };
  const GROUP_LABEL = { reinforce: '優先加強', explore: '探索練習', maintain: '維持練習' };
  const GROUP_WHY = { reinforce: '近期有足夠證據需要加強', explore: '部分字義需要更多練習', maintain: '兼顧已練習內容' };
  /* 本次計算的輸入 (預覽與重驗共用)：先載入本次題型在範圍級別的題庫 (失敗交給策略判定 types-not-loaded／離線缺檔，不跳過題型) */
  async function smartInputs(s, asOf) {
    const [S54, E] = await Promise.all([import('../quiz/strategy54.js'), import('../analytics/engine.js')]);
    engine54 = E;
    const onlySenseIds = s.entry === 'weakness' ? weaknessRanked(null).ranking.map(r => r.senseId) : null;
    const only = onlySenseIds ? new Set(onlySenseIds) : null;
    /* 範圍與 preview() 相同 (scopeSenses＋scopeCtx)，只計算一次 (R-1：不重複計算個人範圍)；
       載入題型檔期間學習紀錄若改變 → 重新計算範圍，範圍與權杖的學習紀錄版本一致 */
    const scopeNow = () => { const sc = scopeSenses(data, s.c, scopeCtx(s.c)); ensureMock([...new Set(sc.map(x => x.s.ceecLevel))]); return sc; };
    const opts = { speech: speechOK, difficulty: s.c.difficulty };
    let version = E.getVersion();
    let full = scopeNow();
    const types = s.entry === 'custom' ? (s.c.types || []) : typesFor(s.c, availability(full, opts), null);
    const lv = [...new Set((only ? full.filter(x => only.has(x.s.senseId)) : full).map(x => x.s.ceecLevel))];
    try { if (types.length && lv.length) await bank.loadTypes(types, lv); } catch (e) { console.warn('[quiz] smart load', e); }
    if (E.getVersion() !== version) { version = E.getVersion(); full = scopeNow(); }
    /* 弱點測驗：範圍就是這次的弱點字義 (與一般弱點測驗只出指定字義相同)；只載入、核對這些字義所在級別 */
    const scope = only ? full.filter(x => only.has(x.s.senseId)) : full;
    const avail = availability(scope, opts);
    return { data, cfg: s.c, scope, avail, entry: s.entry, onlySenseIds, seed: s.seed, asOf, speech: speechOK,
      offline: bank.isLimited() || isOffline(), strategy: S54, stateVersion: version };
  }
  /* R-1 複驗 (a415d5d HOLD)：一次有效的預覽計算。選定分析時間當下的學習紀錄版本 v0 到計算完成都沒有改變，結果才有效；
     等待題庫載入或計算期間有新紀錄 (交卷、其他分頁同步等) → 舊的時間與版本一起失效，以新的快照及現在時間重新計算
     (最多 MAX_CHANGES 輪；仍在變動就回傳最後一輪並標示不穩定：不更新快取，開始前必定以現在時間重算並請學生再確認)。
     pick(v0)：第一輪的分析時間。請求失效 (取消、換頁、較新的請求) → null，呼叫端不得更新快取或畫面 */
  async function smartRun(s, pick, alive) {
    let out = null;
    for (let i = 0; i < MAX_CHANGES; i++) {
      const E = engine54 || (engine54 = await import('../analytics/engine.js'));
      if (!alive()) return null;
      const v0 = E.getVersion();
      const asOf = i === 0 ? pick(v0) : Date.now();
      if (s.phase === 'loading') { s.asOf = asOf; s.v = v0; }
      let r;
      try { r = await computeSmart(await smartInputs(s, asOf)); }
      catch (e) { console.error('[quiz] smart compute', e); r = { kind: 'error' }; }
      if (!alive()) return null;
      out = { r, asOf, v: v0, stable: stableRun(v0, r, E.getVersion()) };
      if (out.stable) return out;
    }
    return out;
  }
  function smartShow(s, run) { s.asOf = run.asOf; s.v = run.v; s.r = run.r; s.phase = 'preview'; renderSmart(); }
  async function smartPreview() {
    const entry = smartEntryOf(cfg);
    if (!entry || strategy !== 'adaptive') return;
    invalidateSmart();
    const gen = smartGen;
    smart = { gen, c: cfg, entry, seed: String(Date.now()) + Math.random().toString(36).slice(2, 6), asOf: reuseAsOf(smartClock, Date.now(), engine54 ? engine54.getVersion() : null), v: null, phase: 'loading', r: null, changes: 0, changed: false };
    const s = smart;
    const alive = () => !destroyed && gen === smartGen && smart === s;
    renderSmart();
    /* R-1：學習紀錄版本與本頁上一次有效預覽相同、同一天、10 分鐘內 → 沿用上一次的分析時間 (5.3 診斷快取命中)；否則現在時間 */
    const run = await smartRun(s, v0 => reuseAsOf(smartClock, Date.now(), v0), alive);
    if (!run) return;                                             // 已取消或有更新的請求：不更新快取、不繪製
    /* 只有仍有效、且計算期間紀錄沒有改變的預覽可以更新快取 */
    if (run.stable && run.r && run.r.inputs && typeof run.r.inputs.stateVersion === 'number') smartClock = { asOf: run.asOf, version: run.v };
    smartShow(s, run);
  }
  /* Final Hardening (F54C-03)：開始前最後邊界的環境／資料摘要 (語音、離線、題型政策、題庫索引、教師題庫、本機審查決定、資料事件) */
  function envStamp() {
    const ix = bank.indexInfo() || {};
    const rv = Object.values(qstore.getReviews() || {});
    return stamp([speechOK, bank.isLimited() || (typeof navigator !== 'undefined' && navigator.onLine === false), bank.typePolicy(), ix.generator || null, ix.lexiconSha256 || null,
      (qstore.getBanks() || []).map(b => [b.bankId, b.updatedAt || 0]), rv.length, rv.reduce((m, r) => Math.max(m, (r && r.reviewedAt) || 0), 0), dataRev]);
  }
  /* 即時重驗結果是否仍代表「現在」：重算期間學習紀錄版本、環境／資料、日期都沒有改變 */
  function liveStale(live, asOf, env0) {
    const v = live && live.inputs ? live.inputs.stateVersion : undefined;
    if (!engine54 || typeof v !== 'number' || engine54.getVersion() !== v) return 'version';
    if (envStamp() !== env0) return 'env';
    if (!sameDay(asOf, Date.now())) return 'day';
    return null;
  }
  /* 預覽失效 (權杖不同、重算期間狀態改變)：連續 MAX_CHANGES 次就停止；否則以目前狀態重新預覽，請學生再確認 (不自動開始)。
     run：即時重驗的結果；只有計算期間紀錄沒有改變 (stable) 才直接作為新預覽，否則 (或 null) 以新的快照及現在時間重新預覽 */
  async function smartChanged(s, gen, run) {
    s.changes++;
    if (s.changes >= MAX_CHANGES) { s.phase = 'stopped'; renderSmart(); return; }
    s.changed = true;
    if (run && run.stable) { smartShow(s, run); return; }
    s.phase = 'loading'; renderSmart();
    const run2 = await smartRun(s, () => Date.now(), () => !destroyed && gen === smartGen && smart === s);
    if (!run2) return;
    smartShow(s, run2);
  }
  async function smartConfirm() {
    const s = smart;
    if (!s || s.phase !== 'preview' || !canStart(s.r, { acceptShort: true })) return;     // 短卷按鈕本身就是「接受並開始 K 題」
    const gen = s.gen;
    const alive = () => !destroyed && gen === smartGen && smart === s;
    /* F54C-02：學生同意放棄的是對話框當下那一份；不先清除，開始邊界再核對 */
    const shown = slotDraft();
    const seen = draftConsent(shown);
    if (shown) {
      const v = await modal(DISCARD_DRAFT);
      if (v !== 'ok' || !alive()) return;
    }
    s.phase = 'confirming'; renderSmart();
    const env0 = envStamp();
    const E = engine54 || (engine54 = await import('../analytics/engine.js'));
    if (!alive()) return;
    /* 跨日或預覽之後學習紀錄有改變 (例：其他分頁交卷)：舊預覽的分析時間失效，以現在時間重新計算並請學生再確認 (R-1 複驗) */
    const v0 = E.getVersion();
    const asOf = confirmAsOf(s, Date.now(), v0);
    let live;
    try { live = await computeSmart(await smartInputs(s, asOf)); }
    catch (e) { console.error('[quiz] smart live', e); live = { kind: 'error' }; }
    if (!alive()) return;
    const run = { r: live, asOf, v: v0, stable: stableRun(v0, live, E.getVersion()) };
    if (asOf !== s.asOf || v0 !== s.v || !canStart(live, { acceptShort: true }) || live.token !== s.r.token) { smartChanged(s, gen, run); return; }
    /* ---- 開始邊界 (從這裡到 begin 沒有 await) ----
       F54C-03：重算期間 (讀取學習證據之後、內容指紋等待等) 學習紀錄版本、環境／資料或日期改變 → 這份重算已不是「現在」，不開始；
       R-1 複驗：改以新的快照及現在時間重新預覽 (不沿用舊時間) */
    if (liveStale(live, asOf, env0)) { smartChanged(s, gen, null); return; }
    const gate = draftGate(seen, qstore.peekDraft(), { elsewhere: d => qstore.ownedElsewhere(d) });
    if (!gate.ok) { s.phase = 'preview'; renderSmart(); draftStop(gate.reason); return; }
    const memo = paperMemo(live, data);
    invalidateSmart();
    strategy = 'legacy';                                         // 開始新測驗後回到一般選題 (智慧選題不記住)
    begin(live.built.questions, s.c, { seed: s.seed, label: scopeLabel(s.c) });
    if (draft) rememberSmartRun(draft.attemptId, memo);
  }
  function smartBack(focusStart = true) {
    invalidateSmart();
    renderSetup();
    if (focusStart) { const b = root.querySelector('[data-qa="start"]'); if (b) b.focus(); }
  }
  function typeReason(t) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return '此題型尚未下載，離線時不能開始。';
    if (TYPE_BY_KEY[t] && TYPE_BY_KEY[t].speech && !speechOK) return '此裝置目前無法使用語音，請調整題型或重新確認語音功能。';
    return '目前沒有可用題目。';
  }
  function smartMessage(r) {
    const k = r ? r.kind : 'error';
    if (k === 'no-weakness-scope') return { title: '目前沒有可用題目', text: '目前沒有符合這次弱點測驗範圍的題目。' };
    if (k === 'no-eligible' || k === 'empty') return { title: '目前沒有可用題目', text: '目前沒有符合這些設定的可用題目。' };
    if (k === 'diagnosis-unavailable') return { title: '目前無法取得學習診斷', text: '目前無法取得學習診斷。請重新計算，或改選一般選題。', retry: true };
    if (k === 'types-not-loaded') return { title: '題庫尚未完成載入', text: '題庫尚未完成載入。請重試。', retry: true };
    if (k === 'reconfirm-types') return { title: '部分題型目前無法開始', text: '可用題型已改變，沒有開始測驗。', types: r.unavailableTypes || [] };
    if (k === 'invalid-hints') return { title: '目前無法確認智慧選題', text: '目前無法確認智慧選題的可用題目。請重新計算，或返回設定並改選一般選題。', retry: true };
    return { title: '目前無法使用智慧選題', text: '目前無法確認智慧選題的可用題目。請重新計算，或返回設定並改選一般選題。', retry: true };
  }
  function smartSettingsHTML(s, m) {
    const c = s.c;
    /* 同一次預覽 (計算中、預覽兩次繪製) 只計算一次顯示用的題型 (R-1) */
    if (!s.shownTypes) s.shownTypes = c.mode === 'custom' ? c.types : preview(c).types;
    const types = s.shownTypes;
    /* 範圍：級別＋其他篩選條件 (題型另列一行，級別不重複) */
    const levels = c.years.length ? c.years.slice().sort((a, b) => a - b).map(y => `Level ${y}`).join('、') : 'Level 1～6';
    const filters = scopeLabel({ ...c, mode: 'custom', types: [], years: [] });
    return `<dl class="qz-sm-set">
        <div><dt>入口</dt><dd>${esc(ENTRY_LABEL[s.entry] || '')}・練習模式</dd></div>
        <div><dt>範圍</dt><dd>${esc(levels)}${filters ? `・${esc(filters)}` : ''}</dd></div>
        <div><dt>題型</dt><dd>${esc(types.map(typeLabel).join('、') || '—')}</dd></div>
        <div><dt>需求題數</dt><dd>${fmtNum(m ? m.requested : sizeOf(c))} 題</dd></div>
      </dl>`;
  }
  function renderSmart() {
    if (destroyed || !smart) return;
    screen = 'smart';
    const s = smart, r = s.r;
    let body;
    if (s.phase === 'loading') {
      body = `<h2 class="fc-sec-title qz-sm-title" id="qz-sm-h" tabindex="-1">正在準備本次練習</h2>
        <p class="qz-sm-status" role="status" aria-live="polite">${icon('refresh', 'icon-sm')}<span>正在核對可用題目與學習紀錄…</span></p>
        <div class="qz-sm-actions"><button type="button" class="btn" data-sm="cancel">取消</button></div>`;
    } else if (s.phase === 'stopped') {
      body = `<h2 class="fc-sec-title qz-sm-title" id="qz-sm-h" tabindex="-1">尚未開始測驗</h2>
        <p class="notice warn" role="alert">${icon('info', 'icon-sm')}<span>可用題目持續改變，尚未開始測驗。請返回設定後重新預覽。</span></p>
        <div class="qz-sm-actions"><button type="button" class="btn primary" data-sm="back">返回設定</button></div>`;
    } else if (!r || !['ready', 'short'].includes(r.kind)) {
      const msg = smartMessage(r);
      body = `<h2 class="fc-sec-title qz-sm-title" id="qz-sm-h" tabindex="-1">${esc(msg.title)}</h2>
        ${s.changed ? `<p class="notice" role="status">${icon('info', 'icon-sm')}<span>可用題目或學習紀錄已更新，尚未開始測驗。</span></p>` : ''}
        <p class="notice warn" role="alert">${icon('info', 'icon-sm')}<span>${esc(msg.text)}</span></p>
        ${msg.types && msg.types.length ? `<ul class="qz-sm-types">${msg.types.map(t => `<li><strong>${esc(typeLabel(t))}</strong>：${esc(typeReason(t))}</li>`).join('')}</ul>` : ''}
        ${smartSettingsHTML(s, null)}
        <div class="qz-sm-actions">${msg.retry ? '<button type="button" class="btn primary" data-sm="retry">重新計算</button>' : ''}<button type="button" class="btn${msg.retry ? '' : ' primary'}" data-sm="edit">修改設定</button></div>`;
    } else {
      const m = r.model;
      const busy = s.phase === 'confirming';
      const total = GROUPS.reduce((n, g) => n + (m.groups[g] || 0), 0);
      const years = s.c.years.length ? s.c.years.slice().sort((a, b) => a - b) : [1, 2, 3, 4, 5, 6];
      const lv = new Map(m.levels.map(x => [x.level, x]));
      body = `<h2 class="fc-sec-title qz-sm-title" id="qz-sm-h" tabindex="-1">智慧選題預覽</h2>
        ${s.changed ? `<p class="notice warn" role="alert" data-sm-changed>${icon('info', 'icon-sm')}<span>可用題目或學習紀錄已更新，尚未開始測驗。請重新確認。</span></p>` : ''}
        <p class="qz-sm-lead">智慧選題會優先安排有足夠證據顯示需要加強的字義，同時保留探索與維持練習。實際題數及分布仍依題型、合法候選與去重規則決定。</p>
        ${m.cold ? `<p class="notice" data-sm-cold>${icon('info', 'icon-sm')}<span>目前有效學習紀錄較少，這次將以探索練習為主；多一些作答紀錄後，選題會更有依據。</span></p>` : ''}
        ${r.kind === 'short' ? `<p class="notice warn" role="alert" data-sm-short>${icon('info', 'icon-sm')}<span>妳設定了 ${fmtNum(r.requested)} 題，目前依已選範圍與題型，本次可組成 ${fmtNum(r.K)} 題。沒有自動增加其他題型或字義。</span></p>` : ''}
        ${smartSettingsHTML(s, m)}
        <dl class="qz-sm-metrics">
          <div><dt>合法候選題</dt><dd data-sm-k="candidates">${fmtNum(m.candidates)}</dd></div>
          <div><dt>可用字義</dt><dd data-sm-k="senses">${fmtNum(m.senses)}</dd></div>
          <div class="big"><dt>本次可出</dt><dd data-sm-k="k">${fmtNum(m.k)}<span class="unit">題</span></dd></div>
        </dl>
        <h3 class="qz-sm-sub">這次練習如何安排</h3>
        ${total ? `<div class="qz-sm-bar" aria-hidden="true">${GROUPS.map(g => (m.groups[g] ? `<span class="g-${g}" style="width:${(100 * m.groups[g] / total).toFixed(2)}%"></span>` : '')).join('')}</div>` : ''}
        <ul class="qz-sm-groups">${GROUPS.map(g => `<li><span class="qz-sm-dot g-${g}" aria-hidden="true"></span><span class="t">${GROUP_LABEL[g]}</span><span class="n" data-sm-g="${g}">${fmtNum(m.groups[g] || 0)} 個字義</span></li>`).join('')}</ul>
        <p class="fc-hint">字義排序目標，並非正式題數比例。實際分布受題型、合法候選及去重規則影響。</p>
        ${m.unavailable ? `<p class="fc-hint" data-sm-unavail>${icon('info', 'icon-sm')}部分題目目前無法使用 (${fmtNum(m.unavailable)} 題)，已排除；只保留目前合法且可核對的題目。</p>` : ''}
        <details class="qz-sm-more"><summary>查看級別涵蓋及選題說明</summary>
          <table class="qz-sm-levels"><thead><tr><th scope="col">級別</th><th scope="col">可用字義</th><th scope="col">本次涵蓋字義</th></tr></thead>
            <tbody>${years.map(y => { const x = lv.get(y); return `<tr><th scope="row">Level ${y}</th><td>${x ? fmtNum(x.available) : '—'}</td><td>${x ? fmtNum(x.covered) : '—'}</td></tr>`; }).join('')}</tbody></table>
          <ul class="qz-sm-why">${GROUPS.map(g => `<li><strong>${GROUP_LABEL[g]}</strong>：${GROUP_WHY[g]}</li>`).join('')}</ul>
          <p class="fc-hint">依 ${esc(fmtTime(s.asOf))} 的本機學習紀錄計算 (只在這台裝置，不會上傳)。配對題一題含 4 個字義。</p>
        </details>
        ${busy ? `<p class="qz-sm-status" role="status" aria-live="polite">${icon('refresh', 'icon-sm')}<span>正在確認可用題目…</span></p>` : ''}
        <div class="qz-sm-actions">
          <button type="button" class="btn primary" data-sm="confirm" ${busy || !canStart(r, { acceptShort: true }) ? 'disabled' : ''}>${icon('target')}${r.kind === 'short' ? '接受並開始' : '確認並開始'} ${fmtNum(r.K)} 題</button>
          <button type="button" class="btn" data-sm="edit" ${busy ? 'disabled' : ''}>修改設定</button>
          <button type="button" class="btn ghost" data-sm="cancel" ${busy ? 'disabled' : ''}>取消</button>
        </div>`;
    }
    frame(`<section class="card qz-smart" aria-labelledby="qz-sm-h" data-sm-phase="${esc(s.phase)}" data-sm-kind="${esc(r ? r.kind || '' : '')}" data-sm-asof="${esc(String(s.asOf))}">${body}</section>`);
    const h = root.querySelector('#qz-sm-h');
    if (h && s.phase !== 'confirming') h.focus({ preventScroll: false });
  }
  /* UI54-03：結果頁「本次選題安排」(只有本頁記憶體中有這份測驗的組卷摘要才顯示) */
  function smartResultHTML(a) {
    const memo = a && smartRuns.get(a.attemptId);
    if (!memo) return '';
    const s = resultSummary(memo, a, data);
    const grp = x => GROUPS.map(g => `<div><dt>${GROUP_LABEL[g]}</dt><dd>${fmtNum(x.groups[g] || 0)}</dd></div>`).join('');
    return `<details class="card qz-sm-result" data-sm-result><summary>本次選題安排</summary>
      <p>這次以智慧選題組成 ${fmtNum(s.questions)} 題，涵蓋 ${fmtNum(s.covered.senses)} 個字義 (配對題以 4 個字義計，同一字義只算一次)。</p>
      <dl class="qz-sm-metrics">${grp(s.covered)}</dl>
      <p>實際有效作答 ${fmtNum(s.answered.senses)} 個字義${s.kept !== s.questions ? ` (作答期間有題目停止使用，已移除的題目不列入)` : ''}。</p>
      ${s.covered.levels.length ? `<p class="fc-hint">涵蓋級別：${s.covered.levels.map(x => `Level ${x.level}：${fmtNum(x.n)} 個`).join('、')}</p>` : ''}
      <p class="fc-hint">只在這次瀏覽期間顯示；重新整理或查看舊測驗不會顯示。選題方式不影響成績計算。</p>
    </details>`;
  }

  /* Phase 5.4C H-2：自選題型交接的確認無效 (未確認、重播、過期、重新整理、內容不同；Final Hardening：來源不同、較早的確認、
     離開後再交接、明確空題型或格式不正確、確認後題型失效) → 不開始，也不改走學習計畫或混合；學生可重新選擇並確認 (預設不勾選) */
  const H2_REFUSED = '<p>尚未確認自選題型，沒有開始測驗。請重新選擇並確認。</p>';
  async function h2Recover(h, ids, ty, size, why, { html = H2_REFUSED } = {}) {
    console.warn('[quiz] H-2 intent', why);
    const v = await modal({ title: '沒有開始測驗', html, actions: [{ label: '取消', value: null }, { label: '重新選擇題型', kind: 'primary', value: 'again' }] });
    if (v !== 'again' || destroyed) return;
    const ok = await confirmCustom({ senseIds: ids, types: ty, checked: ty.length > 1 ? [] : null, size, scopeLabel: h.label || '', title: '指定題型練習', source: 'quiz-recover' });
    if (!ok || destroyed) return;
    queueQuiz({ mode: 'plan', senseIds: ids, size, label: h.label, types: ok.types, intent: ok.intent, source: ok.source });
  }
  /* F54C-05 (Howard 2026-12-17 決定 A)：自選題型交接開始的測驗一律標示「自選題型練習」(作答中、結果頁、測驗紀錄)，保留來源名稱 */
  const customLabel = label => (label ? `自選題型練習 (${String(label).slice(0, 60)})` : '自選題型練習');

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
  /* 結果頁／測驗紀錄的「重做同份測驗」「錯題重測」(Howard 2026-12-17，基準 5e4fe78)：已有未完成的測驗時沿用一般開始的放棄確認 (DISCARD_DRAFT)
     與開始邊界草稿槽核對 (start-guard.draftGate)。取消 → 原測驗原樣保留可續答；等待期間 (對話框、題目可用性／重測資格核對)
     另一個分頁接手或更新 → 不開始、保留最新草稿；只有學生同意且核對通過才 begin (新草稿依既有草稿契約取代單槽)。
     回傳 null＝不開始；{ seen, alive }＝學生同意放棄的那一份 (沒有草稿時為 null) 及請求是否仍有效 (離開頁面或改送新的開始請求即失效) */
  async function askDiscard() {
    const tok = ++startSeq;
    const alive = () => !destroyed && tok === startSeq;
    const shown = slotDraft();
    const seen = draftConsent(shown);
    if (shown) { const v = await modal(DISCARD_DRAFT); if (v !== 'ok' || !alive()) return null; }
    return { seen, alive };
  }
  async function retake(a) {
    const go = await askDiscard();
    if (!go) return;
    const keep = await playable(a, a.questions.map((q, i) => i), '這份測驗');
    if (!keep || !go.alive()) return;
    const qs = keep.length === a.questions.length ? a.questions : keep.map(i => a.questions[i]);
    /* ---- 開始邊界 (從這裡到 begin 沒有 await) ---- */
    const gate = draftGate(go.seen, qstore.peekDraft(), { elsewhere: d => qstore.ownedElsewhere(d) });
    if (!gate.ok) { draftStop(gate.reason); return; }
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
    const go = await askDiscard();                 // 已有未完成的測驗：先詢問是否放棄 (取消 → 原樣保留)
    if (!go) return;
    /* F-AUD-01：每次等待學生確認後、建立測驗前都重新核對資格；逐題位置判定有任何改變就重新說明並再次取得確認，
       不使用確認前的題目位置。連續改變 3 次就停止 (不開始測驗)。 */
    const check = async () => { try { return await retestEligibility(all.map(i => a.questions[i]), { confirmed: true }); } catch (e) { console.error(e); return null; } };
    const same = (x, y) => x.ok.length === y.ok.length && x.ok.every((v, k) => v === y.ok[k] && (x.reasons || [])[k] === (y.reasons || [])[k]);
    let el = await check();
    if (!go.alive()) return;
    if (!el) { toast('題庫載入失敗，請確認網路連線後再試一次。'); return; }
    for (let round = 0; ; round++) {
      if (!go.alive()) return;
      const idx = all.filter((_, k) => el.ok[k]);
      const why = blockedText(el.blocked);
      if (!idx.length) {
        await modal({ title: round ? '重測資格已改變' : '沒有符合錯題重測資格的題目', html: `<p>${round ? '剛才確認後重新檢查，' : ''}這次答錯或未作答的 ${fmtNum(all.length)} 題都不符合錯題重測資格${why ? ` (${esc(why)})` : ''}。錯題重測只出混合測驗開放的題型；作答紀錄、成績與解析都會保留。${round ? '沒有開始測驗。' : ''}</p>${el.blockedTypes.some(t => bank.typeAllowed(t, 'custom')) && (el.blocked || {}).policy ? '<p>可以改用結果頁的「用指定題型練習同一題型」，由妳確認範圍與題型後再開始。</p>' : ''}`, actions: [{ label: '知道了', kind: 'primary', value: true }] });
        return;
      }
      if (idx.length === all.length && !round) break;          // 全部符合：剛完成檢查，直接開始
      if (round >= 3) { toast('重測資格持續改變，沒有開始測驗。請稍後再試。'); return; }
      const v = await modal({ title: round ? '重測資格已改變' : '部分錯題不符合重測資格', html: `${round ? '<p>剛才確認後重新檢查，符合重測資格的題目已改變。</p>' : ''}<p>這次答錯或未作答 ${fmtNum(all.length)} 題：符合錯題重測資格 ${fmtNum(idx.length)} 題、不符合 ${fmtNum(all.length - idx.length)} 題${why ? ` (${esc(why)})` : ''}。不符合的題目紀錄與解析照常保留。</p><p>要用符合資格的 ${fmtNum(idx.length)} 題開始錯題重測嗎？</p>`,
        actions: [{ label: '取消', value: null }, { label: `開始 ${fmtNum(idx.length)} 題`, kind: 'primary', value: 'ok' }] });
      if (v !== 'ok' || !go.alive()) return;
      const now = await check();
      if (!go.alive()) return;
      if (!now) { toast('題庫載入失敗，沒有開始測驗。請確認網路連線後再試一次。'); return; }
      if (same(el, now)) { el = now; break; }
      el = now;
    }
    if (!go.alive()) return;
    const idx = all.filter((_, k) => el.ok[k]);
    const qs = reshuffle(idx.map(i => a.questions[i]), Date.now());
    const c = sanitizeConfig({ ...a.config, mode: 'retest', size: 'custom', customSize: Math.min(CUSTOM_SIZE_MAX, qs.length) });
    /* ---- 開始邊界 (從這裡到 begin 沒有 await) ---- */
    const gate = draftGate(go.seen, qstore.peekDraft(), { elsewhere: d => qstore.ownedElsewhere(d) });
    if (!gate.ok) { draftStop(gate.reason); return; }
    begin(qs, c, { seed: String(Date.now()), label: `錯題重測：${fmtTime(a.submittedAt)} 的測驗`, retakeOf: a.attemptId });
  }
  /* C-03～C-05：不符合重測資格的新題型 → 學生主動選擇的指定題型練習 (範圍、題型、可用題數 → 確認 → 既有組題器) */
  async function typePractice(a, { types, senseIds }) {
    senseIds = senseIds.slice(0, 200);                    // 確認視窗與交接用同一組字義
    const ok = await confirmCustom({ senseIds, types, size: Math.min(20, senseIds.length), title: '用指定題型練習同一題型', scopeLabel: `${fmtTime(a.submittedAt)} 測驗中不符合重測資格的錯題字義`, source: 'quiz-result',
      reason: '這些題型只在「指定題型練習」提供，不列入錯題重測。可以改用同一題型練習這些字義：' });
    if (!ok || destroyed) return;
    queueQuiz({ mode: 'plan', senseIds, size: Math.min(20, senseIds.length), types: ok.types, intent: ok.intent, source: ok.source, label: `${fmtTime(a.submittedAt)} 測驗的錯題字義` });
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
    if (t === tab && screen !== 'smart') return;
    invalidateSmart();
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
    const sm = e.target.closest('[data-sm]');
    if (sm && screen === 'smart') {
      if (sm.disabled) return;
      const a = sm.dataset.sm;
      if (a === 'confirm') smartConfirm();
      else if (a === 'retry') smartPreview();
      else if (a === 'cancel' || a === 'edit' || a === 'back') smartBack();
      return;
    }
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
    if (act === 'start' || act === 'start-dock') startCurrent();
    else if (act === 'size-sheet') openSizeSheet();
    else if (act === 'types-help') showTypesHelp();
    else if (act === 'tgroup-all') toggleTypeGroup(b.dataset.g);
    else if (act === 'resume') { const d = draft; if (d) { draft = d; resumeDraft(d); } }
    else if (act === 'abandon') {
      modal({ title: '放棄這份測驗？', html: '<p>未交卷的作答內容會被刪除，不會留下成績或錯題紀錄。</p>', actions: [{ label: '取消', value: null }, { label: '放棄', kind: 'danger-solid', value: 'ok' }] })
        .then(async v => { if (v === 'ok') { await qstore.clearDraft(); draft = null; toast('已放棄未完成的測驗'); renderSetup(); } });
    }
    else if (act === 'settings') openSettings();
    else if (act === 'keys') showKeys();
    else if (act === 'reset') { cfg = defaultConfig(); strategy = 'legacy'; setQz('lastConfig', cfg); renderSetup(); toast('已重設測驗條件'); }
    else if (act === 'weak-start') startWeak(null);
    else if (act === 'weak-list') startWeak(b.dataset.k);
    else if (act === 'h-retake') { const a = qstore.getAttempt(b.dataset.id); if (a) retake(a); }
    else if (act === 'h-again') { const a = qstore.getAttempt(b.dataset.id); if (a) again(a); }
    else if (act === 'h-delete') deleteAttempt(b.dataset.id);
    else if (act === 'reload') location.reload();
    else if (act === 'mock-retry' || act === 'net-retry') retryNetwork();
  }
  let inputTimer = null;
  function onInput(e) {
    const t = e.target;
    /* Phase 5.4C：選題方式 (只在本頁記憶體；不寫入 lastConfig) */
    if (t.matches('[data-strategy]')) {
      if (e.type !== 'change' || screen !== 'setup') return;
      strategy = t.value === 'adaptive' && t.checked && smartEntryOf(cfg) ? 'adaptive' : 'legacy';
      refreshSetup(`[data-strategy][value="${strategy}"]`);
      const el = root.querySelector(`[data-strategy][value="${strategy}"]`); if (el && document.activeElement !== el) el.focus({ preventScroll: true });
      return;
    }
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
        set('dock-n', fmtNum(sum.n));
        set('dock-est', sum.n ? `約 ${Math.max(1, Math.round(sum.est / 60))} 分` : '—');
        const sd = root.querySelector('[data-qa="start-dock"]');
        if (sd) sd.disabled = !sum.n;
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
  const onOnline = () => { if (!destroyed && !retryMock()) refreshSetup(); };
  /* 作答中離線不影響已載入的試卷；停在設定頁時改為只列出已下載的題目 */
  const onOffline = async () => { await syncOffline(); if (!destroyed) refreshSetup(); };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  cleanups.push(() => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); });
  cleanups.push(onQz((k, cur) => { qz = cur; if (settingsDrawer && settingsDrawer.isOpen) renderSettingsDrawer(); }));
  cleanups.push(speech.onVoices(() => { if (settingsDrawer && settingsDrawer.isOpen) renderSettingsDrawer(); }));
  /* Final Hardening (F54C-03)：資料事件計數 (開始前最後邊界比對；草稿與回報事件不算) */
  cleanups.push(qstore.subscribe(evt => { if (!['draft', 'draft-external', 'reports'].includes(evt.type)) dataRev++; }));
  cleanups.push(mine.subscribe(() => { dataRev++; }));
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
    try { await bank.loadBase(); await syncOffline(); }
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
        extraHTML: smartResultHTML,
        openPaper: x => { location.hash = `#/quiz?result=${encodeURIComponent(x.attemptId)}&view=paper`; },
        openResult: x => { location.hash = `#/quiz?result=${encodeURIComponent(x.attemptId)}`; },
      });
      void needed;
      return;
    }
    if (q.start === 'queued') {
      setHash('#/quiz');
      const h = takeHandoff();
      if (!(h && h.mode === 'plan')) clearIntents();          // 不是指定題型交接：未使用的確認一律作廢 (F54C-04)
      /* Phase 6：學習計畫的「自我測驗」任務與弱點推薦：依計畫指定的字義與題數出題(混合題型) */
      if (h && h.mode === 'plan' && Array.isArray(h.senseIds) && h.senseIds.length) {
        const ids = h.senseIds.filter(sid => data.senseById.has(sid));
        const size = Math.max(1, Math.min(CUSTOM_SIZE_MAX, Number(h.size) || ids.length, ids.length));
        /* Phase 7：學習分析的弱點測驗可指定題型(例如表現較弱的題型、多義字辨識)；未指定時維持混合題型
           Final Hardening (F54C-04)：只有完全沒有 types 欄位 (也沒有確認編號) 才是自動學習計畫；明確空題型、null、非陣列、
           只有確認編號都是無效的指定題型交接 → 不開始，也不改走學習計畫或混合 (請學生重新選擇並確認) */
        const hk = handoffKind(h, t => !!TYPE_BY_KEY[t], HANDOFF_UNSUPPORTED);
        /* Phase 5.3 FINAL (F-AUD-03)：明確指定的題型有任何一種不能用這個方式出題 (學測模擬題、未知題型) 就不開始，
           不靜默拿掉題型，也不改走學習計畫或混合測驗 (指定題型都失效時以前會變成 plan 情境) */
        if (hk.kind === 'unsupported') {
          clearIntents();
          renderTab();
          const bad = hk.bad.map(t => (TYPE_BY_KEY[t] ? TYPE_BY_KEY[t].label : String(t)));
          modal({ title: '沒有開始測驗', html: `<p>指定的題型 (${esc(bad.join('、'))}) 不能用指定字義的方式出題，所以沒有開始測驗，也不會改用其他題型或學習計畫、混合測驗。</p>`, actions: [{ label: '知道了', kind: 'primary', value: true }] });
          return;
        }
        if (hk.kind === 'invalid') {
          clearIntents();
          renderTab();
          h2Recover(h, ids, QUIZ_TYPES.map(t => t.key).filter(t => !HANDOFF_UNSUPPORTED.includes(t)), size, hk.reason);
          return;
        }
        /* Phase 5.4C H-2 (D54-8，H2-N6／N11)：帶題型的交接只有在學生於本分頁按下題型確認、且確認內容 (範圍、題型、題數、題型政策)
           完全相同、60 秒內、尚未使用時，才以自選題型 (custom) 規則開始；payload 的 types 本身不是同意證明。
           確認無效時不開始，也不改用學習計畫、混合或其他題型；由學生重新選擇並確認 (預設不勾選)
           Final Hardening：另核對來源、交接目標、generation 與資料狀態；不論結果，其他未使用的確認全部作廢 (F54C-04)；
           開始時在已確認字義範圍重新核對每個確認的題型 (exactTypes，F54C-01)；標示「自選題型練習」(F54C-05) */
        if (hk.kind === 'typed') {
          const ty = hk.types;
          const chk = consumeCustomIntent(h, ty);
          clearIntents();
          if (!chk.ok) { renderTab(); h2Recover(h, ids, ty, size, chk.reason); return; }
          const c = sanitizeConfig({ ...defaultConfig(), mode: 'custom', types: ty, size: 'custom', customSize: size, style: 'practice' });
          startFrom(c, { senseOrder: ids, onlyOrdered: true, label: customLabel(h.label), typeContext: 'custom', exactTypes: true, recover: { h, ids, ty, size } });
          return;
        }
        /* Phase 5.1a (H-2)：未指定題型時依「學習計畫」題型策略組題 (新題型不自動納入) */
        clearIntents();
        const c = sanitizeConfig({ ...defaultConfig(), mode: 'mixed', size: 'custom', customSize: size, style: 'practice' });
        startFrom(c, { senseOrder: ids, onlyOrdered: true, label: h.label || '學習計畫測驗', typeContext: 'plan' });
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
