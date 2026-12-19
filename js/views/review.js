/* ==========================================================================
   智慧複習 Smart Review(Phase 4)
   頁面：今日(學習總覽)｜智慧清單｜複習預測｜考前衝刺｜學習設定｜複習紀錄；練習畫面；完成報告
   - 排程由 FSRS(ts-fsrs 5.4.2，本地端)依每個字義的作答事件計算；畫面上的所有數字都由個人紀錄即時計算，沒有假數據。
   - 卡片沿用 Phase 3 的單字卡元件(卡面、翻卡、發音、收藏、字體與顯示設定、專注模式、全螢幕)。
   - 四級評價 Again／Hard／Good／Easy(數字鍵 1～4)與一般單字卡的三種評價分開；預設先翻卡再評價。
   ========================================================================== */
import * as store from '../store.js';
import * as srs from '../srs/engine.js';
import * as M from '../srs/model.js';
import * as F from '../srs/fsrs.js';
import * as T from '../srs/time.js';
import * as SS from '../srs/session.js';
import { take as takePlanHandoff } from '../planner/handoff.js';
import {
  getSrsSettings, setSrs, applyPreset, onSrsSettings, PRESETS, NEW_OPTIONS, REVIEW_OPTIONS, ROUND_OPTIONS, MINUTE_OPTIONS, effectiveReviewLimit,
} from '../srs/settings.js';
import * as speech from '../flashcards/speech.js';
import { getFc, setFc, onFc, CARD_FONTS, FC_DISPLAY, prefersReducedMotion } from '../flashcards/fcsettings.js';
import { cardModel, frontHTML, backHTML } from '../flashcards/render.js';
import { noteBlockHTML } from '../mine/organize.js';
import { clozeFor } from '../flashcards/deck.js';
import { attachSwipe } from '../flashcards/gesture.js';
import { getData, splitPos } from '../data.js';
import { hfPrioNote, hfRule } from '../gsatx.js';
/* js/srs/model.js 屬學習紀錄程式 (Phase 5 基準凍結不得修改)，其「歷屆高頻」規則文字寫於對照資料上線前，顯示時改用目前狀態的說明 */
const listRule = l => (l.key === 'highfreq' ? hfRule() : l.rule);
import { LEVELS } from '../levels.js';
import { esc, icon, fmtNum, fmtPct, toast, modal, createDrawer } from '../ui.js';

export const TABS = [
  { key: 'today', label: '今日', en: 'Today', icon: 'home' },
  { key: 'lists', label: '智慧清單', en: 'Lists', icon: 'list' },
  { key: 'forecast', label: '複習預測', en: 'Forecast', icon: 'chart' },
  { key: 'sprint', label: '考前衝刺', en: 'Sprint', icon: 'target' },
  { key: 'settings', label: '學習設定', en: 'Settings', icon: 'sliders' },
  { key: 'history', label: '複習紀錄', en: 'History', icon: 'clock' },
];
export const SRS_SHORTCUTS = [
  ['Space／Enter', '翻面(顯示答案)'],
  ['1', 'Again｜忘記了'],
  ['2', 'Hard｜有點困難'],
  ['3', 'Good｜記得'],
  ['4', 'Easy｜很熟悉'],
  ['U', '復原上一個評價(排程、熟悉度、紀錄一併復原)'],
  ['N', '跳過這張(不會改變排程)'],
  ['S', '收藏／取消收藏這個字義'],
  ['P', '播放英文發音'],
  ['Esc', '離開專注模式或全螢幕'],
  ['?', '開啟這個說明'],
];
const KIND_LABEL = { today: '今日複習', list: '智慧清單', custom: '自訂範圍', sprint: '考前衝刺', retry: '重新練習', plan: '學習計畫' };
const Q_LABEL = { new: '新字義', learning: '學習中', review: '複習', relearning: '重新學習' };
const REINSERT_MAX = 2;

function fmtDuration(ms) {
  const s = Math.round((ms || 0) / 1000);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return r ? `${m} 分 ${r} 秒` : `${m} 分鐘`;
  return `${Math.floor(m / 60)} 小時 ${m % 60} 分`;
}
function fmtMinutes(sec) {
  const m = Math.ceil(sec / 60);
  if (m < 60) return `約 ${m} 分鐘`;
  return `約 ${Math.floor(m / 60)} 小時 ${m % 60} 分`;
}
function relTime(ts, now = Date.now()) {
  const m = Math.round((now - ts) / 60000);
  if (m < 1) return '剛剛';
  if (m < 60) return `${m} 分鐘前`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} 小時前`;
  return `${Math.round(h / 24)} 天前`;
}

export function createReviewView(root) {
  const data = getData();
  let fc = getFc();
  let tab = 'today';
  let screen = 'home';
  let session = null;
  let destroyed = false;
  let busy = false;
  let busyTimer = null, tickTimer = null, beatTimer = null;
  let cardState = freshCard();
  let cardShownAt = Date.now();
  let lastInteractionAt = Date.now();
  let swipe = null;
  let focusMode = false, fsActive = false;
  let forecastDays = 7;
  let showTable = false;
  let showFullList = false;
  let customCfg = { years: [], parts: [], kinds: 'all', levels: [], status: 'all' };
  let displayDrawer = null;
  let lastReport = null;
  const cleanups = [];
  const speechOK = speech.supported();
  const $ = sel => root.querySelector(sel);

  const q = (location.hash.split('?')[1] || '');
  const qp = new URLSearchParams(q);
  if (TABS.some(t => t.key === qp.get('tab'))) tab = qp.get('tab');
  const wantResume = qp.get('resume') === '1';
  const wantStart = qp.get('start') === '1';
  const wantPlan = qp.get('start') === 'plan'; // Phase 6：由學習計畫的任務開始(範圍經 sessionStorage 交接)

  function freshCard() { return { flipped: false, flippedOnce: false, ps: {}, extOpen: false, typed: '', checked: false, correct: null, hint: false, preview: null }; }
  function markInteraction() { lastInteractionAt = Date.now(); }
  function reduced() { return prefersReducedMotion(); }
  function setTabHash(t) { try { history.replaceState(null, '', '#/review' + (t && t !== 'today' ? `?tab=${t}` : '')); } catch (e) { /* noop */ } }

  /* ============================== 計算 ============================== */
  function compute(now = Date.now()) {
    const s = getSrsSettings();
    const today = T.dayIndex(now);
    const c = srs.ctx(now);
    const logs = srs.getLogs();
    const ts = M.todayStats(logs, now);
    const eff = { ...s, reviewsPerDay: effectiveReviewLimit(s, today) };
    const plan = M.buildToday(c, eff, { newDone: ts.newDone, reviewDone: ts.reviewDone });
    let overdue = 0, dueToday = 0, learning = 0, laterToday = 0, next = null, maxReview = 0;
    srs.allStates().forEach(st => {
      const b = M.dueBucket(st, now);
      if (b === 'overdue') overdue++;
      else if (b === 'today') dueToday++;
      if (st.status === 'learning' || st.status === 'relearning') {
        learning++;
        if (!M.isAvailable(st, now) && T.dayIndex(st.due) === today) laterToday++;
      }
      if (st.due > now && (!next || st.due < next.due)) next = st;
      if (st.lastReviewAt > maxReview) maxReview = st.lastReviewAt;
    });
    const remaining = plan.order.length + laterToday;
    const target = ts.reviewed + remaining;
    const sec = M.secPerCard(logs);
    const newTarget = plan.counts.newPaused ? 0 : Math.min(s.newPerDay, ts.newDone + plan.counts.newAvailable);
    const recent = [];
    for (let i = logs.length - 1; i >= 0 && recent.length < 8; i--) if (logs[i].source === 'srs') recent.push(logs[i]);
    const hasAny = srs.allStates().length > 0 || logs.some(l => l.source === 'srs');
    return { s, now, today, c, ts, plan, overdue, dueToday, learning, laterToday, next, remaining, target, sec, newTarget, recent, hasAny, skew: maxReview - now > 5 * T.MINUTE };
  }
  function senseText(sid) {
    const s = data.senseById.get(sid);
    if (!s) return '';
    const sp = splitPos(s);
    return (sp.pos ? sp.pos + ' ' : '') + sp.rest;
  }
  function wordOf(sid) {
    const s = data.senseById.get(sid);
    const e = s && data.byId.get(s._.entryId);
    return s && s.form ? s.form : e ? e.headword : sid;
  }

  /* ============================== 共用片段 ============================== */
  function tabsHTML() {
    return `<nav class="rv-tabs" role="tablist" aria-label="智慧複習功能">${TABS.map(t =>
      `<button type="button" role="tab" class="rv-tab" data-tab="${t.key}" id="rv-tab-${t.key}" aria-selected="${tab === t.key}" aria-controls="rv-panel" tabindex="${tab === t.key ? 0 : -1}">${icon(t.icon)}<span>${t.label}</span></button>`).join('')}</nav>`;
  }
  function headHTML() {
    return `<header class="page-head rv-head">
        <div>
          <h1 class="page-title">智慧複習 <span class="rv-en-title" lang="en">Smart Review</span></h1>
          <p class="page-desc">依照妳每個字義的記憶狀態，自動安排今天該複習的內容。排程使用 FSRS 間隔複習演算法，每個字義各自獨立。</p>
        </div>
      </header>`;
  }
  function tile(label, value, foot, key, cls = '') {
    return `<div class="card stat rv-stat ${cls}" data-rv-stat="${key}"><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`;
  }
  function ratingChip(r) {
    const u = M.RATING_UI.find(x => x.key === r);
    return u ? `<span class="rv-chip ${r}"><span lang="en">${u.en}</span>｜${u.zh}</span>` : '';
  }
  function resumeCard(c) {
    const ps = SS.peek();
    if (!ps || ps.status !== 'active') return '';
    const t = SS.tally(ps);
    const elsewhere = SS.ownedElsewhere(ps);
    return `<section class="card fc-resume rv-resume" data-rv-resume>
        <div class="fc-resume-icon">${icon('refresh')}</div>
        <div class="fc-resume-body">
          <h2 class="fc-resume-title">繼續上次複習</h2>
          <p class="fc-resume-desc"><span>${esc(ps.label || KIND_LABEL[ps.kind])}・已完成 <strong>${fmtNum(t.handled)}</strong> / ${fmtNum(t.total)} 張・剩 ${fmtNum(t.remaining)} 張</span>
            <span>最近操作 ${esc(relTime(ps.lastActionAt || ps.updatedAt, c.now))}・有效學習時間 ${esc(fmtDuration(ps.activeMs))}</span>
            ${elsewhere ? `<span class="rv-warn-text">${icon('info', 'icon-sm')}這一輪正在另一個分頁進行中。</span>` : ''}</p>
        </div>
        <div class="fc-resume-actions">
          <button type="button" class="btn primary" data-rv="resume">${elsewhere ? '在這個分頁繼續' : '繼續上次複習'}${icon('arrow-right')}</button>
          <button type="button" class="btn ghost" data-rv="end-session">結束這一輪</button>
        </div>
      </section>`;
  }

  /* ============================== 首頁(今日) ============================== */
  function renderHome() {
    screen = 'home';
    document.body.classList.remove('fc-studying');
    if (!srs.isReady()) {
      root.innerHTML = `<div class="view rv-view">${headHTML()}<section class="card placeholder"><h2>智慧複習暫時無法使用</h2>
        <p>${srs.getInitError() ? '讀取複習排程時發生問題，妳的學習紀錄沒有被修改。請重新整理頁面；若仍無法使用，請先到「個人設定」匯出備份。' : '正在讀取複習排程…'}</p>
        <p><button type="button" class="btn" data-rv="reload-page">重新整理</button></p></section></div>`;
      return;
    }
    const y = window.scrollY;
    root.innerHTML = `<div class="view rv-view">${headHTML()}${tabsHTML()}<div id="rv-panel" role="tabpanel" aria-labelledby="rv-tab-${tab}" class="rv-panel">${panelHTML()}</div></div>`;
    if (tab === 'forecast') bindChart();
    if (typeof y === 'number') window.scrollTo(0, y);
  }
  function panelHTML() {
    switch (tab) {
      case 'lists': return listsHTML();
      case 'forecast': return forecastHTML();
      case 'sprint': return sprintHTML();
      case 'settings': return settingsHTML();
      case 'history': return historyHTML();
      default: return todayHTML();
    }
  }
  function rerenderPanel() {
    if (screen !== 'home') return;
    const p = $('#rv-panel');
    if (!p) { renderHome(); return; }
    const y = window.scrollY;
    const fk = document.activeElement && p.contains(document.activeElement) ? focusKey(document.activeElement) : null;
    p.innerHTML = panelHTML();
    if (tab === 'forecast') bindChart();
    window.scrollTo(0, y);
    if (fk) { const el = p.querySelector(fk); if (el) el.focus({ preventScroll: true }); }
  }
  function focusKey(el) {
    for (const a of ['data-rv', 'data-set', 'data-preset', 'data-list', 'data-fdays', 'data-cus', 'data-spr']) {
      if (el.hasAttribute(a)) { const v = el.getAttribute('data-v'); return `[${a}="${CSS.escape(el.getAttribute(a))}"]${v != null ? `[data-v="${CSS.escape(v)}"]` : ''}`; }
    }
    return el.id ? '#' + CSS.escape(el.id) : null;
  }

  function todayHTML() {
    const c = compute();
    const { s, ts, plan } = c;
    const pct = c.target ? fmtPct(ts.reviewed, c.target) : '—';
    const ratio = c.target ? Math.min(1, ts.reviewed / c.target) : 0;
    const nextTxt = c.next ? `<span lang="en">${esc(wordOf(c.next.senseId))}</span>・${esc(T.fmtDue(c.next.due, c.now))}` : '目前沒有排定的複習';
    const notices = [];
    if (c.skew) notices.push(`${icon('info', 'icon-sm')}<span>裝置時間似乎比上次複習的時間還早。請確認裝置的日期與時間設定；排程會以上次複習時間為準，不會產生錯誤的間隔。</span>`);
    const backlog = plan.counts.dueAll;
    if (backlog >= Math.max(30, s.newPerDay * 3) && !plan.counts.newPaused && s.newPerDay > 0) {
      notices.push(`${icon('info', 'icon-sm')}<span>今天有 ${fmtNum(backlog)} 個字義等待複習，建議先完成複習、今天少學一些新字義。</span><button type="button" class="btn sm" data-rv="pause-new">今天先不學新字義</button>`);
    }
    if (plan.counts.newPaused && s.autoNew) notices.push(`${icon('info', 'icon-sm')}<span>今天已暫停加入新字義，明天會自動恢復。</span><button type="button" class="btn sm" data-rv="resume-new">恢復今天的新字義</button>`);
    if (plan.counts.overLimit > 0) notices.push(`${icon('info', 'icon-sm')}<span>還有 ${fmtNum(plan.counts.overLimit)} 個到期字義超過今天的複習上限，會保留到明天，不會消失。</span><button type="button" class="btn sm" data-rv="extra-reviews">今天再多複習 20 個</button>`);
    if (plan.counts.outOfScopeDue > 0) notices.push(`${icon('info', 'icon-sm')}<span>有 ${fmtNum(plan.counts.outOfScopeDue)} 個到期字義不在目前設定的範圍內(級別或熟字僻義)，排程仍保留，可在「學習設定」調整範圍或從「智慧清單」複習。</span>`);

    if (!c.hasAny) {
      return `${resumeCard(c)}
      <section class="card rv-empty" data-rv-empty>
        <div class="rv-empty-icon">${icon('refresh')}</div>
        <h2>開始妳的第一次智慧複習</h2>
        <p>還沒有任何複習排程。按下「開始今日複習」後，系統會先介紹 <strong>${fmtNum(plan.counts.fresh)}</strong> 個新字義(依「學習設定」的每日新字義量)，之後依妳的記憶狀態自動安排複習時間。</p>
        <ol class="rv-steps">
          <li><b>看卡片、回想意思</b>：先在心裡想一想，再翻面看答案。</li>
          <li><b>誠實評價</b>：Again 忘記了、Hard 有點困難、Good 記得、Easy 很熟悉。</li>
          <li><b>每天回來</b>：到期的字義會出現在「今日」，沒完成的不會消失。</li>
        </ol>
        <div class="rv-empty-actions">
          <button type="button" class="btn primary lg" data-rv="start-today" ${plan.order.length ? '' : 'disabled'}>${icon('cards')}開始今日複習</button>
          <button type="button" class="btn" data-rv-tab="settings">${icon('sliders')}調整每日學習量</button>
        </div>
        ${plan.order.length ? '' : `<p class="section-note">目前的學習範圍沒有可學習的字義，請到「學習設定」調整級別或開啟自動加入新字義。</p>`}
      </section>
      ${ratingGuideHTML()}`;
    }

    return `${resumeCard(c)}
      ${notices.length ? `<div class="rv-notices">${notices.map(n => `<div class="notice rv-notice">${n}</div>`).join('')}</div>` : ''}
      <section class="card rv-hero" aria-labelledby="h-rv-today">
        <div class="rv-hero-main">
          <p class="hero-eyebrow">${esc(T.fmtDate(c.now, true))}・臺灣時間</p>
          <h2 class="rv-hero-title" id="h-rv-today">${c.remaining ? `今天還有 <strong data-k="remaining">${fmtNum(c.remaining)}</strong> 個字義要學習` : '今天的複習都完成了'}</h2>
          <p class="rv-hero-sub">${c.remaining ? `預估還需要 ${esc(fmtMinutes(c.remaining * c.sec.sec))}(${c.sec.personal ? `依妳最近平均每張 ${c.sec.sec} 秒估算` : `以每張約 ${c.sec.sec} 秒估算`})` : (c.next ? `下一個複習：${nextTxt}` : '可以到「智慧清單」加強弱點，或調整學習設定。')}</p>
          <div class="rv-goal" role="img" aria-label="今日目標完成率 ${pct}">
            <div class="rv-goal-bar"><span style="width:${(ratio * 100).toFixed(1)}%"></span></div>
            <div class="rv-goal-meta"><span>今日目標完成率 <strong data-k="goal">${pct}</strong></span><span>已完成 ${fmtNum(ts.reviewed)} / ${fmtNum(c.target)} 個字義</span></div>
          </div>
          <div class="rv-hero-actions">
            <button type="button" class="btn primary lg" data-rv="start-today" ${plan.order.length ? '' : 'disabled'}>${icon('cards')}開始今日複習${plan.order.length ? `<span class="rv-btn-n">${fmtNum(Math.min(plan.order.length, s.roundSize))} 張</span>` : ''}</button>
            ${SS.peek() && SS.peek().status === 'active' ? `<button type="button" class="btn lg" data-rv="resume">${icon('refresh')}繼續上次複習</button>` : ''}
            ${!plan.order.length && c.laterToday ? `<p class="section-note">還有 ${fmtNum(c.laterToday)} 個學習中的字義稍後到期(${esc(T.fmtClock(plan.counts.nextLearningDue || c.now))})，時間到了再回來。</p>` : ''}
            ${!plan.order.length && !c.laterToday && plan.counts.newPaused ? '' : ''}
          </div>
        </div>
      </section>

      <section class="section" aria-labelledby="h-rv-stats">
        <div class="section-head"><h2 class="section-title" id="h-rv-stats">今日概況</h2><span class="section-note">以字義計算、同一字義不重複計算；跨日以臺灣時間午夜為準</span></div>
        <div class="stats rv-stats">
          ${tile('今日新字義', `${fmtNum(ts.newDone)}<span class="unit">/ ${fmtNum(c.newTarget)}</span>`, plan.counts.newPaused ? (s.autoNew ? '今天已暫停新字義' : '已關閉自動加入新字義') : `尚可學 ${fmtNum(plan.counts.fresh)} 個`, 'new')}
          ${tile('今日到期', fmtNum(c.dueToday), '今天到期待複習的字義', 'due')}
          ${tile('已逾期', fmtNum(c.overdue), c.overdue ? '日期已過、仍保留在排程中' : '沒有逾期的複習', 'overdue', c.overdue ? 'warn' : '')}
          ${tile('學習中', fmtNum(c.learning), c.laterToday ? `其中 ${fmtNum(c.laterToday)} 個稍後到期` : '分鐘級短期練習中的字義', 'learning')}
          ${tile('今日已完成', fmtNum(ts.reviewed), `評價 ${fmtNum(ts.events)} 次${ts.practice ? `・衝刺加練 ${fmtNum(ts.practice)} 個` : ''}`, 'done')}
          ${tile('今日剩餘', fmtNum(c.remaining), `複習 ${fmtNum(plan.counts.review + plan.counts.relearning + plan.counts.learning + c.laterToday)}・新字義 ${fmtNum(plan.counts.fresh)}`, 'remaining')}
          ${tile('預估剩餘時間', c.remaining ? esc(fmtMinutes(c.remaining * c.sec.sec)) : '0 分鐘', `每日目標 ${fmtNum(s.dailyMinutes)} 分鐘`, 'time')}
          ${tile('下一個到期', c.next ? `<span class="rv-next-word" lang="en">${esc(wordOf(c.next.senseId))}</span>` : '—', c.next ? esc(T.fmtDue(c.next.due, c.now)) : '目前沒有排定的複習', 'next')}
        </div>
      </section>

      <section class="section" aria-labelledby="h-rv-week">
        <div class="section-head"><h2 class="section-title" id="h-rv-week">未來七天預計複習量</h2><button type="button" class="link-btn" data-rv-tab="forecast">完整預測${icon('arrow-right', 'icon-sm')}</button></div>
        ${weekStripHTML(c)}
      </section>

      <section class="section" aria-labelledby="h-rv-recent">
        <div class="section-head"><h2 class="section-title" id="h-rv-recent">最近複習紀錄</h2><button type="button" class="link-btn" data-rv-tab="history">全部紀錄${icon('arrow-right', 'icon-sm')}</button></div>
        ${c.recent.length ? `<ul class="card rv-recent">${c.recent.map(l => recentItem(l, c.now)).join('')}</ul>` : `<p class="card rv-none">還沒有智慧複習的評價紀錄。</p>`}
      </section>
      ${ratingGuideHTML()}`;
  }
  function recentItem(l, now) {
    return `<li class="rv-recent-item"><span class="rv-recent-word" lang="en">${esc(wordOf(l.senseId))}</span>
      <span class="rv-recent-def">${esc(senseText(l.senseId))}</span>
      ${ratingChip(l.rating)}${l.practice ? '<span class="rv-chip ghost">衝刺加練</span>' : ''}
      <span class="rv-recent-time">${esc(relTime(l.at, now))}</span></li>`;
  }
  function weekStripHTML(c) {
    const fcst = M.forecast(srs.allStates(), c.now, 7, { newPerDay: c.plan.counts.newPaused ? 0 : c.s.newPerDay, newToday: c.plan.counts.fresh, newAvailable: c.plan.counts.newAvailable });
    const max = Math.max(1, ...fcst.map(d => d.scheduled + d.overdue));
    return `<div class="card rv-week" role="list">${fcst.map((d, i) => {
      const ts = T.dayStartOfIndex(d.day);
      const n = d.scheduled + d.overdue;
      return `<div class="rv-week-day" role="listitem" aria-label="${i === 0 ? '今天' : T.fmtDate(ts, true)}：已排定 ${n} 個${i === 0 && d.overdue ? `(含逾期 ${d.overdue} 個)` : ''}">
        <span class="rv-week-n">${fmtNum(n)}</span>
        <span class="rv-week-bar">${n ? `<span class="rv-wb" style="height:${Math.max(6, (n / max) * 100)}%">${d.overdue ? `<span class="ov" style="flex:${d.overdue}"></span>` : ''}${d.scheduled ? `<span class="sc" style="flex:${d.scheduled}"></span>` : ''}</span>` : ''}</span>
        <span class="rv-week-label">${i === 0 ? '今天' : T.weekdayLabel(ts)}</span><span class="rv-week-date">${esc(T.fmtDate(ts))}</span></div>`;
    }).join('')}</div><p class="section-note">只計算目前已排定的到期字義；之後每次評價都會改變日期。</p>`;
  }
  function ratingGuideHTML() {
    return `<section class="section" aria-labelledby="h-rv-guide">
      <div class="section-head"><h2 class="section-title" id="h-rv-guide">四種評價怎麼選？</h2><span class="section-note">誠實評價，系統才能安排最適合妳的複習時間</span></div>
      <div class="rv-guide">${M.RATING_UI.map(r => `<div class="card rv-guide-item ${r.key}"><div class="rv-guide-top"><kbd>${r.num}</kbd><span class="rv-guide-name"><span lang="en">${r.en}</span>｜${r.zh}</span></div><p>${esc(r.desc)}</p></div>`).join('')}</div>
      <p class="section-note">Hard 代表「雖然有困難，但最後有想起來」，和 Again(沒有想起來)不同。想不起來或想錯時請選 Again，系統會在幾分鐘後再讓妳練習一次(按鈕下方會顯示確切時間)。</p>
    </section>`;
  }

  /* ============================== 智慧清單 ============================== */
  function listsHTML() {
    const now = Date.now();
    const c = srs.ctx(now, () => true);
    const s = getSrsSettings();
    const cards = M.LISTS.filter(l => !l.custom).map(l => {
      const ids = M.listMembers(l.key, c);
      const entries = new Set(ids.map(id => data.senseToEntry.get(id))).size;
      const due = ids.filter(id => M.isAvailable(srs.getState(id), now)).length;
      return `<article class="card rv-list" data-list-card="${l.key}">
        <div class="rv-list-head"><span class="rv-list-icon">${icon(l.icon)}</span><h3 class="rv-list-title">${esc(l.title)}</h3></div>
        <div class="rv-list-num"><strong data-k="senses">${fmtNum(ids.length)}</strong><span>個字義</span><span class="rv-list-sub">${fmtNum(entries)} 個詞條${due ? `・可複習 ${fmtNum(due)}` : ''}</span></div>
        <p class="rv-list-rule">${esc(listRule(l))}</p>
        <button type="button" class="btn sm${ids.length ? '' : ' ghost'}" data-list="${l.key}" ${ids.length ? '' : 'disabled'}>${ids.length ? `開始複習(${fmtNum(Math.min(ids.length, s.roundSize))} 張)` : '目前沒有字義'}</button>
      </article>`;
    }).join('');
    return `<p class="section-note rv-lead">清單會依妳的紀錄即時更新。同一個字義可能同時符合多個清單，但每日任務與統計只計算一次。從清單開始的複習也是正式評價，會更新排程與熟悉度。</p>
      <div class="rv-lists">${cards}</div>
      ${customHTML(c)}`;
  }
  function customMembers(c) {
    const Y = customCfg.years.length ? new Set(customCfg.years) : null;
    const P = customCfg.parts.length ? new Set(customCfg.parts) : null;
    const L = customCfg.levels.length ? new Set(customCfg.levels) : null;
    const out = [];
    data.entries.forEach(e => (e.senses || []).forEach(s => {
      if (Y && !Y.has(s._.year)) return;
      if (P && !P.has(s._.part)) return;
      if (customCfg.kinds !== 'all' && s.kind !== customCfg.kinds) return;
      if (L && !L.has(store.getSenseLevel(s.senseId))) return;
      const st = srs.getState(s.senseId);
      if (customCfg.status === 'new' && st) return;
      if (customCfg.status === 'learning' && !(st && (st.status === 'learning' || st.status === 'relearning'))) return;
      if (customCfg.status === 'review' && !(st && st.status === 'review')) return;
      if (customCfg.status === 'due' && !M.isAvailable(st, c.now)) return;
      out.push(s.senseId);
    }));
    return out;
  }
  function chipsHTML(group, items, sel, label) {
    return `<div class="chips" role="group" aria-label="${esc(label)}">${items.map(([v, l]) =>
      `<button type="button" class="chip" data-cus="${group}" data-v="${esc(String(v))}" aria-pressed="${sel.includes(v)}">${esc(l)}</button>`).join('')}</div>`;
  }
  function segHTML(attr, group, items, cur, label) {
    return `<div class="toggle-group fc-seg" role="group" aria-label="${esc(label)}">${items.map(([v, l]) =>
      `<button type="button" ${attr}="${group}" data-v="${esc(String(v))}" aria-pressed="${String(cur) === String(v)}">${esc(l)}</button>`).join('')}</div>`;
  }
  function customHTML(c) {
    const ids = customMembers(c);
    const s = getSrsSettings();
    return `<section class="card rv-custom" aria-labelledby="h-rv-custom" data-list-card="custom">
      <div class="rv-list-head"><span class="rv-list-icon">${icon('filter')}</span><h3 class="rv-list-title" id="h-rv-custom">自訂複習範圍</h3></div>
      <p class="rv-list-rule">${esc(M.LIST_BY_KEY.custom.rule)}</p>
      <div class="rv-form">
        <div class="rv-field"><span class="fc-label">官方級別</span>${chipsHTML('years', data.years.map(y => [y, `Level ${y}`]), customCfg.years, '官方級別')}</div>
        ${data.parts.length ? `<div class="rv-field"><span class="fc-label">大題</span>${chipsHTML('parts', data.parts.map(p => [p.code, p.label]), customCfg.parts, '大題')}</div>` : ''}
        <div class="rv-field"><span class="fc-label">字義類型</span>${segHTML('data-cus', 'kinds', [['all', '全部'], ['original', '一般字義'], ['extended', '熟字僻義']], customCfg.kinds, '字義類型')}</div>
        <div class="rv-field"><span class="fc-label">熟悉度</span>${chipsHTML('levels', LEVELS.map(l => [l.value, l.label]), customCfg.levels, '熟悉度')}</div>
        <div class="rv-field"><span class="fc-label">排程狀態</span>${segHTML('data-cus', 'status', [['all', '不限'], ['due', '可複習'], ['new', '尚未學習'], ['learning', '學習中'], ['review', '複習中']], customCfg.status, '排程狀態')}</div>
      </div>
      <div class="rv-custom-foot"><span>符合 <strong data-k="custom-count">${fmtNum(ids.length)}</strong> 個字義</span>
        <button type="button" class="btn primary" data-list="custom" ${ids.length ? '' : 'disabled'}>開始複習(${fmtNum(Math.min(ids.length, s.roundSize))} 張)</button></div>
    </section>`;
  }

  /* ============================== 複習預測 ============================== */
  function forecastData() {
    const c = compute();
    const rows = M.forecast(srs.allStates(), c.now, forecastDays, {
      newPerDay: c.s.autoNew ? c.s.newPerDay : 0, newToday: c.plan.counts.fresh, newAvailable: c.plan.counts.newAvailable,
    });
    const limit = effectiveReviewLimit(c.s, c.today);
    return { c, rows, target: c.s.autoNew ? c.s.newPerDay + (limit || 0) : (limit || 0), limited: !!limit };
  }
  function forecastHTML() {
    const { c, rows, target, limited } = forecastData();
    const tot = k => rows.reduce((n, r) => n + r[k], 0);
    return `<div class="rv-fc-top">
        ${segHTML('data-fdays', 'days', [[7, '7 天'], [14, '14 天'], [30, '30 天']], forecastDays, '預測天數')}
        <button type="button" class="btn sm ghost" data-rv="toggle-table" aria-pressed="${showTable}">${icon('list')}${showTable ? '顯示圖表' : '表格檢視'}</button>
      </div>
      <section class="card rv-fc" aria-labelledby="h-rv-fc">
        <h2 class="rv-fc-title" id="h-rv-fc">未來 ${forecastDays} 天複習預測</h2>
        <p class="rv-fc-sub">已排定 ${fmtNum(tot('scheduled'))}・目前逾期 ${fmtNum(rows[0].overdue)}・依假設的額外複習 ${fmtNum(tot('projectedReviews'))}・預計新字義 ${fmtNum(tot('projectedNew'))}</p>
        <ul class="rv-legend" aria-label="圖例">
          <li><span class="sw overdue"></span>目前逾期</li><li><span class="sw scheduled"></span>已排定到期</li>
          <li><span class="sw projected"></span>依假設的額外複習</li><li><span class="sw fresh"></span>預計新字義</li>
          ${target ? `<li><span class="sw target"></span>每日上限(新字義＋複習)</li>` : ''}
        </ul>
        ${showTable ? forecastTable(rows, c) : `<div class="rv-chart" id="rv-chart" data-days="${forecastDays}">${chartSVG(rows, target, chartWidth())}</div><div class="rv-tip" id="rv-tip" role="status" hidden></div>`}
        <div class="rv-fc-notes">
          <p><b>已排定到期</b>：依目前每個字義的排程，確定在那一天到期的數量(今天另外標示目前累積的逾期)。</p>
          <p><b>依假設的額外複習、預計新字義</b>：假設之後每次都評為 Good、每天學 ${fmtNum(c.s.autoNew ? c.s.newPerDay : 0)} 個新字義，用相同的 FSRS 演算法模擬出的數量。</p>
          <p class="rv-fc-warn">${icon('info', 'icon-sm')}預測不是確定的數字：妳之後的每一次評價(例如選 Again)都會改變下次複習的日期。${limited ? '' : '目前沒有設定每日複習上限。'}</p>
        </div>
      </section>`;
  }
  function forecastTable(rows, c) {
    return `<div class="table-wrap"><table class="rv-table"><caption class="sr-only">每日複習預測</caption>
      <thead><tr><th scope="col">日期</th><th scope="col">已排定</th><th scope="col">逾期</th><th scope="col">額外(假設)</th><th scope="col">新字義(假設)</th><th scope="col">合計</th><th scope="col">預估時間</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr><th scope="row">${i === 0 ? '今天' : esc(T.fmtDate(T.dayStartOfIndex(r.day), true))}</th><td>${fmtNum(r.scheduled)}</td><td>${fmtNum(r.overdue)}</td><td>${fmtNum(r.projectedReviews)}</td><td>${fmtNum(r.projectedNew)}</td><td>${fmtNum(r.total)}</td><td>${esc(fmtMinutes(r.total * c.sec.sec))}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function chartSVG(rows, target, width) {
    const n = rows.length;
    const W = Math.max(280, Math.round(width || 720)), H = W < 500 ? 230 : 260, padL = 34, padR = 10, padT = 20, padB = 34;
    const pw = W - padL - padR, ph = H - padT - padB;
    const maxV = Math.max(4, target || 0, ...rows.map(r => r.total));
    const step = maxV <= 10 ? 2 : maxV <= 25 ? 5 : maxV <= 60 ? 10 : maxV <= 150 ? 25 : maxV <= 300 ? 50 : 100;
    const top = Math.ceil(maxV / step) * step;
    const y = v => padT + ph - (v / top) * ph;
    const band = pw / n;
    const bw = Math.min(24, Math.max(6, band * 0.62));
    const grid = [];
    for (let v = 0; v <= top; v += step) grid.push(`<line class="rv-grid" x1="${padL}" x2="${W - padR}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="rv-axis" x="${padL - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${v}</text>`);
    const bars = rows.map((r, i) => {
      const x = padL + band * i + (band - bw) / 2;
      const segs = [['overdue', r.overdue], ['scheduled', r.scheduled], ['projected', r.projectedReviews], ['fresh', r.projectedNew]].filter(sg => sg[1] > 0);
      let acc = 0;
      const parts = segs.map(([k, v], j) => {
        const y1 = y(acc + v), y0 = y(acc);
        acc += v;
        const h = Math.max(0, y0 - y1 - (j < segs.length - 1 ? 2 : 0)); // 2px 間隔
        const last = j === segs.length - 1;
        const rr = last ? Math.min(4, h / 2, bw / 2) : 0;
        const yy = y1 + (j < segs.length - 1 ? 0 : 0);
        return last && rr > 0
          ? `<path class="rv-seg ${k}" d="M${x.toFixed(1)},${(yy + h).toFixed(1)} V${(yy + rr).toFixed(1)} Q${x.toFixed(1)},${yy.toFixed(1)} ${(x + rr).toFixed(1)},${yy.toFixed(1)} H${(x + bw - rr).toFixed(1)} Q${(x + bw).toFixed(1)},${yy.toFixed(1)} ${(x + bw).toFixed(1)},${(yy + rr).toFixed(1)} V${(yy + h).toFixed(1)} Z"/>`
          : `<rect class="rv-seg ${k}" x="${x.toFixed(1)}" y="${yy.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}"/>`;
      }).join('');
      const ts = T.dayStartOfIndex(r.day);
      const every = Math.max(1, Math.ceil(40 / band));
      const showLabel = i % every === 0;
      const lab = showLabel ? `<text class="rv-axis" x="${(padL + band * i + band / 2).toFixed(1)}" y="${H - padB + 16}" text-anchor="middle">${i === 0 ? '今天' : esc(T.fmtDate(ts))}</text>` : '';
      const val = r.total && band >= 22 ? `<text class="rv-val" x="${(x + bw / 2).toFixed(1)}" y="${(y(r.total) - 5).toFixed(1)}" text-anchor="middle">${r.total}</text>` : '';
      return `<g class="rv-col" data-i="${i}">${parts}${val}${lab}<rect class="rv-hit" x="${(padL + band * i).toFixed(1)}" y="${padT}" width="${band.toFixed(1)}" height="${ph}" tabindex="0" role="img" aria-label="${esc(colLabel(r, i))}"/></g>`;
    }).join('');
    const tline = target ? `<line class="rv-target" x1="${padL}" x2="${W - padR}" y1="${y(target).toFixed(1)}" y2="${y(target).toFixed(1)}"/><text class="rv-target-label" x="${W - padR}" y="${(y(target) - 6).toFixed(1)}" text-anchor="end">每日上限 ${target}</text>` : '';
    return `<svg viewBox="0 0 ${W} ${H}" class="rv-svg" role="group" aria-label="未來 ${n} 天複習預測長條圖">${grid.join('')}<line class="rv-base" x1="${padL}" x2="${W - padR}" y1="${y(0)}" y2="${y(0)}"/>${bars}${tline}</svg>`;
  }
  function colLabel(r, i) {
    const d = i === 0 ? '今天' : T.fmtDate(T.dayStartOfIndex(r.day), true);
    return `${d}：已排定 ${r.scheduled}${r.overdue ? `、目前逾期 ${r.overdue}` : ''}、依假設的額外複習 ${r.projectedReviews}、預計新字義 ${r.projectedNew}，合計 ${r.total}`;
  }
  /* 圖表以實際寬度繪製(1 單位＝1 像素)，手機上的文字才不會被縮小 */
  let lastChartW = 0;
  function chartWidth() { const el = $('#rv-chart') || $('#rv-panel'); return el && el.clientWidth ? el.clientWidth - (el.id === 'rv-panel' ? 38 : 0) : 720; }
  function bindChart() {
    const chart = $('#rv-chart'), tip = $('#rv-tip');
    if (!chart || !tip) return;
    const { rows, target } = forecastData();
    if (Math.abs(chart.clientWidth - lastChartW) > 4) { lastChartW = chart.clientWidth; chart.innerHTML = chartSVG(rows, target, chart.clientWidth); }
    const show = (g) => {
      const i = Number(g.dataset.i);
      const r = rows[i];
      if (!r) return;
      chart.querySelectorAll('.rv-col').forEach(x => x.classList.toggle('on', x === g));
      tip.hidden = false;
      tip.innerHTML = `<b>${i === 0 ? '今天' : esc(T.fmtDate(T.dayStartOfIndex(r.day), true))}</b>
        ${r.overdue ? `<span><i class="sw overdue"></i>目前逾期 ${r.overdue}</span>` : ''}<span><i class="sw scheduled"></i>已排定 ${r.scheduled}</span>
        <span><i class="sw projected"></i>額外(假設)${r.projectedReviews}</span><span><i class="sw fresh"></i>新字義(假設)${r.projectedNew}</span><span>合計 ${r.total}</span>`;
    };
    chart.addEventListener('pointerover', e => { const g = e.target.closest('.rv-col'); if (g) show(g); });
    chart.addEventListener('focusin', e => { const g = e.target.closest('.rv-col'); if (g) show(g); });
    chart.addEventListener('pointerleave', () => { tip.hidden = true; chart.querySelectorAll('.rv-col.on').forEach(x => x.classList.remove('on')); });
  }

  /* ============================== 考前衝刺 ============================== */
  function sprintProgress(plan, now) {
    const today = T.dayIndex(now);
    const scope = 'sprint:' + plan.id;
    const done = new Map(), todayDone = new Set();
    srs.getLogs().forEach(l => {
      if (l.source !== 'srs' || l.scope !== scope) return;
      done.set(l.senseId, (done.get(l.senseId) || 0) + 1);
      if (T.dayIndex(l.at) === today && l.rating !== 'again') todayDone.add(l.senseId);
    });
    return { done, todayDone };
  }
  function sprintPlanInfo(plan, now = Date.now()) {
    const c = srs.ctx(now);
    const targets = M.sprintTargets(c, plan.config);
    const sec = M.secPerCard(srs.getLogs()).sec;
    const startDay = plan.startDay != null ? plan.startDay : T.dayIndex(plan.createdAt);
    const daysLeft = Math.max(1, plan.config.days - (T.dayIndex(now) - startDay));
    const quota = M.sprintQuota(targets.length, { ...plan.config, days: daysLeft }, sec);
    const prog = sprintProgress(plan, now);
    const covered = targets.filter(t => prog.done.has(t.sid)).length;
    return { targets, quota, prog, daysLeft, covered, sec };
  }
  function sprintHTML() {
    const plan = SS.loadSprint();
    const cfg = plan ? plan.config : (sprintDraft || defaultSprintCfg());
    const form = `<div class="rv-form">
        <div class="rv-field"><span class="fc-label">距離學測剩餘天數</span><div class="rv-inline">${segHTML('data-spr', 'days', [[3, '3 天'], [7, '7 天'], [14, '14 天'], [30, '30 天'], [60, '60 天']], cfg.days, '距離學測剩餘天數')}
          <label class="rv-num"><span>自訂</span><input type="number" class="input" min="1" max="400" step="1" inputmode="numeric" data-spr-num="days" value="${[3, 7, 14, 30, 60].includes(cfg.days) ? '' : cfg.days}" placeholder="1～400" aria-label="自訂剩餘天數"></label></div></div>
        <div class="rv-field"><span class="fc-label">官方級別</span><div class="chips" role="group" aria-label="衝刺級別">${data.years.map(y => `<button type="button" class="chip" data-spr="years" data-v="${y}" aria-pressed="${cfg.years.includes(y)}">Level ${y}</button>`).join('')}</div><span class="fc-label-note">不選＝全部年度</span></div>
        ${data.parts.length ? `<div class="rv-field"><span class="fc-label">六大題範圍</span><div class="chips" role="group" aria-label="衝刺大題">${data.parts.map(p => `<button type="button" class="chip" data-spr="parts" data-v="${esc(p.code)}" aria-pressed="${cfg.parts.includes(p.code)}">${esc(p.label)}</button>`).join('')}</div><span class="fc-label-note">不選＝全部大題</span></div>` : ''}
        <div class="rv-field"><span class="fc-label">每日可使用時間</span>${segHTML('data-spr', 'minutes', [[10, '10 分'], [20, '20 分'], [30, '30 分'], [45, '45 分'], [60, '60 分'], [90, '90 分']], cfg.minutes, '每日可使用時間')}</div>
        <div class="rv-field"><span class="fc-label">字義範圍</span>${segHTML('data-spr', 'kinds', [['original', '一般字義'], ['all', '全部字義']], cfg.kinds, '字義範圍')}</div>
        <label class="switch-row"><span class="switch-text"><span class="t">優先複習高頻字彙</span><span class="d">${esc(hfPrioNote('出現在 2 個以上學年度的詞條優先。'))}</span></span><span class="switch"><input type="checkbox" data-spr-sw="prioHighFreq" ${cfg.prioHighFreq ? 'checked' : ''} ${plan ? 'disabled' : ''}><span class="track"></span></span></label>
        <label class="switch-row"><span class="switch-text"><span class="t">優先複習不熟悉及反覆忘記的字義</span><span class="d">不熟悉、模糊印象、反覆忘記與曾熟練又忘記的字義排在前面。</span></span><span class="switch"><input type="checkbox" data-spr-sw="prioWeak" ${cfg.prioWeak ? 'checked' : ''} ${plan ? 'disabled' : ''}><span class="track"></span></span></label>
      </div>`;
    const rules = `<details class="rv-details"><summary>衝刺模式如何記錄評價？</summary>
        <ul><li>衝刺不會清除、覆蓋或重設妳原本的長期複習排程。</li>
        <li>新字義、已到期或已逾期的字義：與一般智慧複習相同，是正式評價，會更新排程。</li>
        <li>尚未到期的字義選 Again：視為正式評價(忘記了就需要重新安排)。</li>
        <li>尚未到期的字義選 Hard／Good／Easy：記為「考前加練」，保留作答紀錄並依規則更新熟悉度，但不改變記憶穩定度與下次複習時間。</li>
        <li>每一次評價都有唯一的紀錄編號，不會重複寫入。</li></ul></details>`;
    if (!plan) {
      return `<p class="section-note rv-lead">學測前的短期加強：依剩餘天數、範圍與每天可用的時間，產生考前重點清單。完整的個人化學習計畫將在 Phase 6 提供。</p>
        <section class="card rv-sprint">${form}
          <div class="rv-custom-foot"><span>符合範圍 <strong data-k="sprint-count">${fmtNum(M.sprintTargets(srs.ctx(), cfg).length)}</strong> 個字義</span><button type="button" class="btn primary" data-rv="sprint-create">建立考前重點清單</button></div>
          ${rules}</section>`;
    }
    const info = sprintPlanInfo(plan);
    const todayLeft = Math.max(0, info.quota.perDay - info.prog.todayDone.size);
    const top = info.targets.slice(0, 30);
    return `<section class="card rv-sprint-plan" data-sprint="${esc(plan.id)}">
        <div class="rv-sp-head"><div><p class="hero-eyebrow">考前衝刺</p><h2 class="rv-hero-title">距離學測還有 <strong>${fmtNum(info.daysLeft)}</strong> 天</h2>
          <p class="rv-hero-sub">${esc(describeSprint(plan.config))}</p></div>
          <button type="button" class="btn sm ghost" data-rv="sprint-end">結束衝刺計畫</button></div>
        <div class="stats rv-stats">
          ${tile('重點字義', fmtNum(info.targets.length), `已練習 ${fmtNum(info.covered)} 個(${fmtPct(info.covered, info.targets.length)})`, 'sp-total')}
          ${tile('今日目標', fmtNum(info.quota.perDay), `依每日 ${plan.config.minutes} 分鐘、每張約 ${info.sec} 秒`, 'sp-quota')}
          ${tile('今日已完成', fmtNum(info.prog.todayDone.size), todayLeft ? `還有 ${fmtNum(todayLeft)} 個` : '今天的衝刺目標已完成', 'sp-done')}
        </div>
        <div class="rv-hero-actions"><button type="button" class="btn primary lg" data-rv="sprint-start" ${info.targets.length ? '' : 'disabled'}>${icon('target')}開始今日衝刺</button></div>
        ${rules}
      </section>
      <section class="section" aria-labelledby="h-rv-sp-list">
        <div class="section-head"><h2 class="section-title" id="h-rv-sp-list">考前重點清單</h2><span class="section-note">依優先順序排列，前 ${fmtNum(top.length)} 個</span></div>
        <ol class="card rv-sp-list">${top.map(t => `<li><span class="rv-recent-word" lang="en">${esc(wordOf(t.sid))}</span><span class="rv-recent-def">${esc(senseText(t.sid))}</span><span class="rv-sp-why">${t.why.slice(0, 3).map(w => `<span class="rv-chip ghost">${esc(w)}</span>`).join('')}</span>${info.prog.done.has(t.sid) ? `<span class="rv-chip good">已練習 ${info.prog.done.get(t.sid)} 次</span>` : ''}</li>`).join('')}</ol>
      </section>`;
  }
  let sprintDraft = null;
  function defaultSprintCfg() { return { days: 14, years: [], parts: [], minutes: 30, kinds: 'original', prioHighFreq: true, prioWeak: true }; }
  function describeSprint(cfg) {
    const yrs = cfg.years.length ? cfg.years.map(y => 'Level ' + y).join('、') : '全部級別';
    const parts = cfg.parts.length ? cfg.parts.map(p => (data.parts.find(x => x.code === p) || {}).label || p).join('、') : '全部大題';
    return `${yrs}・${parts}・${cfg.kinds === 'original' ? '一般字義' : '全部字義'}・每日 ${cfg.minutes} 分鐘${cfg.prioHighFreq ? '・高頻優先' : ''}${cfg.prioWeak ? '・弱點優先' : ''}`;
  }

  /* ============================== 學習設定 ============================== */
  function settingsHTML() {
    const s = getSrsSettings();
    const sw = (key, title, desc) => `<label class="switch-row"><span class="switch-text"><span class="t">${title}</span><span class="d">${desc}</span></span>
      <span class="switch"><input type="checkbox" data-set-sw="${key}" ${s[key] ? 'checked' : ''}><span class="track"></span></span></label>`;
    const customNew = !NEW_OPTIONS.includes(s.newPerDay);
    return `<p class="section-note rv-lead">設定會自動儲存。預設學習量只是建議，每位學生都可以依自己的時間調整，不需要和別人完成相同的數量。</p>
      <section class="card rv-set" aria-labelledby="h-rv-mode">
        <h2 class="rv-set-title" id="h-rv-mode">學習模式</h2>
        <div class="rv-presets" role="radiogroup" aria-label="學習模式">${PRESETS.map(p => `<button type="button" class="rv-preset" role="radio" data-preset="${p.key}" aria-checked="${s.preset === p.key}"><span class="t">${esc(p.label)}</span><span class="d">${esc(p.desc)}</span></button>`).join('')}</div>
      </section>
      <section class="card rv-set" aria-labelledby="h-rv-amount">
        <h2 class="rv-set-title" id="h-rv-amount">每日學習量</h2>
        <div class="rv-field"><span class="fc-label">每日新字義量</span>
          <div class="rv-inline">${segHTML('data-set', 'newPerDay', NEW_OPTIONS.map(n => [n, String(n)]), customNew ? '' : s.newPerDay, '每日新字義量')}
          <label class="rv-num"><span>自訂</span><input type="number" class="input" min="0" max="200" step="1" inputmode="numeric" data-set-num="newPerDay" value="${customNew ? s.newPerDay : ''}" placeholder="0～200" aria-label="自訂每日新字義量"></label></div></div>
        <div class="rv-field"><span class="fc-label">每日複習量上限</span>${segHTML('data-set', 'reviewsPerDay', REVIEW_OPTIONS.map(n => [n, n ? String(n) : '不限']), s.reviewsPerDay, '每日複習量')}
          <span class="fc-label-note">只限制「複習中」的到期字義；學習中與重新學習的字義不受限制，超過上限的會保留到明天。</span></div>
        <div class="rv-field"><span class="fc-label">每次複習卡片數量</span>${segHTML('data-set', 'roundSize', ROUND_OPTIONS.map(n => [n, `${n} 張`]), s.roundSize, '每次複習卡片數量')}</div>
        <div class="rv-field"><span class="fc-label">每日學習時間目標</span>${segHTML('data-set', 'dailyMinutes', MINUTE_OPTIONS.map(n => [n, `${n} 分`]), s.dailyMinutes, '每日學習時間目標')}</div>
      </section>
      <section class="card rv-set" aria-labelledby="h-rv-prio">
        <h2 class="rv-set-title" id="h-rv-prio">優先順序與範圍</h2>
        ${sw('prioOriginal', '優先複習一般字義', '一般字義 (不含熟字僻義) 排在前面。')}
        ${sw('prioWeak', '優先複習不熟悉字彙', '不熟悉、模糊印象與反覆忘記的字義排在前面。')}
        ${sw('prioHighFreq', '優先複習歷屆高頻單字', hfPrioNote('出現在 2 個以上學年度的詞條排在前面。'))}
        ${sw('includeExtended', '納入熟字僻義', '關閉後，每日任務只安排一般字義；已排程的熟字僻義仍保留排程，可從智慧清單複習。')}
        ${sw('autoNew', '自動加入新字義', '關閉後，今日任務只有到期的複習。')}
        <div class="rv-field"><span class="fc-label">官方級別範圍</span><div class="chips" role="group" aria-label="官方級別範圍">${data.years.map(y => `<button type="button" class="chip" data-set-arr="years" data-v="${y}" aria-pressed="${s.years.includes(y)}">Level ${y}</button>`).join('')}</div><span class="fc-label-note">不選＝全部年度</span></div>
        ${data.parts.length ? `<div class="rv-field"><span class="fc-label">六大題分類範圍</span><div class="chips" role="group" aria-label="六大題分類範圍">${data.parts.map(p => `<button type="button" class="chip" data-set-arr="parts" data-v="${esc(p.code)}" aria-pressed="${s.parts.includes(p.code)}">${esc(p.label)}</button>`).join('')}</div><span class="fc-label-note">不選＝全部大題</span></div>` : ''}
      </section>
      <section class="card rv-set" aria-labelledby="h-rv-card">
        <h2 class="rv-set-title" id="h-rv-card">複習卡片</h2>
        ${sw('showNextTime', '顯示預計下次複習時間', '在四個評價按鈕下方顯示選擇後的下次複習時間(依實際演算法計算)。')}
        ${sw('requireFlip', '先翻卡再評價', '建議開啟：先在心裡回想，再翻面確認答案後評價。')}
        ${sw('swipe', '滑動評價', '翻面後向左滑＝Again、向右滑＝Good；Hard 與 Easy 請用按鈕。與一般單字卡的三種滑動不同。')}
        <p class="section-note">卡片字體、例句、翻譯、來源與發音設定與「單字卡」共用，可在複習畫面右上角調整。</p>
      </section>
      ${algoHTML()}`;
  }
  function algoHTML() {
    const info = F.libraryInfo();
    const mig = srs.getMigration();
    return `<section class="card rv-set" aria-labelledby="h-rv-algo">
      <h2 class="rv-set-title" id="h-rv-algo">演算法與規則說明</h2>
      <dl class="kv rv-kv">
        <dt>演算法</dt><dd>FSRS-6(Free Spaced Repetition Scheduler，開源間隔複習演算法)</dd>
        <dt>套件</dt><dd><span lang="en">${esc(info.library)} ${esc(info.libraryVersion)}</span>(${esc(info.license)} 授權，已存放於網站內，不需連線到外部服務)</dd>
        <dt>目標記憶率</dt><dd>${Math.round(info.params.request_retention * 100)}%(到期當天約有 90% 的機率還記得)</dd>
        <dt>最長間隔</dt><dd>${info.params.maximum_interval} 天</dd>
        <dt>短期學習步驟</dt><dd>新字義 ${esc(info.params.learning_steps.join('、'))}；忘記後 ${esc(info.params.relearning_steps.join('、'))}(m＝分鐘)</dd>
        <dt>參數版本</dt><dd><code>${esc(info.paramsId)}</code></dd>
        ${mig ? `<dt>資料遷移</dt><dd>v${mig.version}・${mig.status === 'done' ? '已完成' : mig.status === 'failed' ? '失敗(原始紀錄未修改)' : esc(mig.status)}・由 ${fmtNum(mig.seed ? mig.seed.converted : 0)} 筆單字卡紀錄建立 ${fmtNum(mig.seed ? mig.seed.sensesWithSeed : 0)} 個字義的起始排程</dd>` : ''}
      </dl>
      <details class="rv-details"><summary>熟悉度與排程如何連動？</summary><ul>${M.LEVEL_RULES.map(r => `<li>${esc(r)}</li>`).join('')}</ul></details>
      <details class="rv-details"><summary>一般單字卡的評價會影響排程嗎？</summary><ul>${M.SEED_RULES.map(r => `<li>${esc(r)}</li>`).join('')}</ul></details>
      <details class="rv-details"><summary>智慧清單的判定規則</summary><ul>${M.LISTS.map(l => `<li><b>${esc(l.title)}</b>：${esc(listRule(l))}</li>`).join('')}</ul></details>
      <details class="rv-details"><summary>每日任務的排列順序</summary><ol>
        <li>已逾期及今天到期的複習(受每日複習量上限限制)。</li><li>正在重新學習的字義。</li><li>其他符合排程的學習中字義。</li><li>尚未學習的新字義(依每日新字義量)。</li></ol>
        <p>同一層中依逾期程度、FSRS 估計的遺忘風險、一般字義、個人弱點與高頻字調整順序，並避免同一個詞條的字義連續出現。</p></details>
    </section>`;
  }

  /* ============================== 複習紀錄 ============================== */
  function historyHTML() {
    const logs = srs.getLogs().filter(l => l.source === 'srs');
    const list = logs.slice(-100).reverse();
    const now = Date.now();
    if (!list.length) return `<p class="card rv-none">還沒有智慧複習的評價紀錄。完成第一次複習後，這裡會列出最近 100 筆紀錄。</p>`;
    return `<p class="section-note rv-lead">共 ${fmtNum(logs.length)} 筆智慧複習紀錄(單字卡的自由練習另計，不列在這裡)。時間以臺灣時間顯示。</p>
      <div class="table-wrap card"><table class="rv-table rv-hist"><caption class="sr-only">最近的智慧複習紀錄</caption>
      <thead><tr><th scope="col">時間</th><th scope="col">字詞與字義</th><th scope="col">評價</th><th scope="col">類型</th><th scope="col">熟悉度</th><th scope="col">下次複習</th></tr></thead>
      <tbody>${list.map(l => `<tr><td class="nowrap">${esc(T.fmtDateTime(l.at))}</td>
        <td><span lang="en" class="rv-recent-word">${esc(wordOf(l.senseId))}</span> <span class="rv-recent-def">${esc(senseText(l.senseId))}</span></td>
        <td>${ratingChip(l.rating)}</td><td>${esc(Q_LABEL[l.queue] || '')}${l.practice ? '・衝刺加練' : l.sprint ? '・衝刺' : ''}</td>
        <td class="nowrap">${lvPair(l.levelBefore, l.levelAfter)}</td><td class="nowrap">${l.dueAfter ? esc(T.fmtDue(l.dueAfter, now)) : '—(不改排程)'}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function lvPair(a, b) {
    const la = LEVELS[a || 0], lb = LEVELS[b || 0];
    if (a === b) return `<span class="lv-dot lv-${lb.value}"></span>${esc(lb.short)}`;
    return `<span class="lv-dot lv-${la.value}"></span>${esc(la.short)} → <span class="lv-dot lv-${lb.value}"></span>${esc(lb.short)}`;
  }

  /* ============================== 建立本輪 ============================== */
  function cardsFor(ids) {
    return ids.map(sid => {
      const st = srs.getState(sid);
      return { sid, eid: data.senseToEntry.get(sid) || '', q: st ? st.status : 'new' };
    }).filter(c => c.eid);
  }
  async function confirmReplace() {
    const ps = SS.peek();
    if (!ps || ps.status !== 'active') return true;
    const t = SS.tally(ps);
    if (!t.remaining) return true;
    const v = await modal({
      title: '要開始新的一輪嗎？',
      html: `<p>上一輪「${esc(ps.label || KIND_LABEL[ps.kind])}」還有 ${fmtNum(t.remaining)} 張沒有完成。開始新的一輪會結束上一輪；已完成的評價都已儲存，沒複習到的字義仍保留在排程中，不會消失。</p>`,
      actions: [{ label: '繼續上一輪', kind: '', value: 'resume' }, { label: '取消', kind: 'ghost', value: null }, { label: '開始新的一輪', kind: 'primary', value: 'new' }],
    });
    if (v === 'resume') { resume(); return false; }
    return v === 'new';
  }
  async function startToday() {
    if (!(await confirmReplace())) return;
    const c = compute();
    const ids = c.plan.order.slice(0, c.s.roundSize);
    if (!ids.length) { toast('目前沒有需要複習或學習的字義'); renderHome(); return; }
    begin('today', cardsFor(ids), { label: `今日複習・${T.fmtDate(c.now, true)}` });
  }
  async function startList(key) {
    if (!(await confirmReplace())) return;
    const now = Date.now();
    const c = srs.ctx(now, () => true);
    const s = getSrsSettings();
    const ids = key === 'custom' ? customMembers(c) : M.listMembers(key, c);
    const ordered = orderForList(ids, c, s).slice(0, s.roundSize);
    if (!ordered.length) { toast('這個清單目前沒有字義'); return; }
    const title = key === 'custom' ? '自訂範圍' : M.LIST_BY_KEY[key].title;
    begin(key === 'custom' ? 'custom' : 'list', cardsFor(ordered), { label: title, listKey: key, config: key === 'custom' ? { ...customCfg } : null });
  }
  /* 清單中的字義：可複習的優先(依每日優先順序)，其次新字義，再來是尚未到期但回想機率較低的字義 */
  function orderForList(ids, c, s) {
    const avail = [], fresh = [], rest = [];
    ids.forEach(sid => {
      const st = srs.getState(sid);
      const sense = data.senseById.get(sid);
      const e = sense && data.byId.get(sense._.entryId);
      if (!sense || !e) return;
      if (!st) fresh.push({ sid, p: M.newPriority(sense, e, c, s) });
      else if (M.isAvailable(st, c.now)) avail.push({ sid, p: st.status === 'review' ? M.reviewPriority(st, sense, e, c, s) + 10 : 20 - (st.due - c.now) / 6e4 });
      else rest.push({ sid, p: 1 - (F.retrievability(st.mem, c.now) || 1) });
    });
    const by = (a, b) => (b.p - a.p) || (a.sid < b.sid ? -1 : 1);
    return M.spreadByEntry(avail.sort(by).concat(fresh.sort(by), rest.sort(by)).map(x => x.sid), sid => data.senseToEntry.get(sid));
  }
  async function startSprint() {
    const plan = SS.loadSprint();
    if (!plan) return;
    if (!(await confirmReplace())) return;
    const info = sprintPlanInfo(plan);
    const s = getSrsSettings();
    const left = info.quota.perDay - info.prog.todayDone.size;
    const pool = info.targets.filter(t => !info.prog.todayDone.has(t.sid))
      .sort((a, b) => ((info.prog.done.get(a.sid) || 0) - (info.prog.done.get(b.sid) || 0)) || (b.p - a.p));
    const n = Math.max(left > 0 ? left : 0, 0) || Math.min(s.roundSize, 10);
    const ids = M.spreadByEntry(pool.slice(0, Math.min(s.roundSize, n)).map(t => t.sid), sid => data.senseToEntry.get(sid));
    if (!ids.length) { toast('衝刺清單中的字義今天都練習過了'); return; }
    begin('sprint', cardsFor(ids), { label: `考前衝刺・剩 ${info.daysLeft} 天`, sprintId: plan.id });
    if (left <= 0) toast('今天的衝刺目標已完成，這一輪是額外練習');
  }
  /* Phase 6：學習計畫的任務(到期複習、新字義、考前重點)；範圍由學習計畫頁面交接 */
  async function startPlan() {
    const h = takePlanHandoff('review');
    if (!h) { toast('沒有收到學習計畫的範圍，請從「學習計畫」重新開始任務'); renderHome(); return; }
    if (!(await confirmReplace())) return;
    const cards = cardsFor(h.ids.filter(sid => data.senseById.has(sid)));
    if (!cards.length) { toast('這個任務目前沒有可複習的字義'); renderHome(); return; }
    begin('plan', cards, { label: String(h.label || '學習計畫').slice(0, 60), planId: h.planId || null, planTask: h.task || null, practiceNotDue: !!h.practiceNotDue });
    if (h.practiceNotDue) toast('尚未到期的字義評為 Hard／Good／Easy 只算考前加練，不會改變長期排程');
  }
  async function retryForgotten(fromSession) {
    const src = fromSession || session;
    if (!src) return;
    const ids = [...new Set(src.cards.filter(c => src.results[c.u] && src.results[c.u].r === 'again').map(c => c.sid))];
    if (!ids.length) { toast('這一輪沒有忘記的字義'); return; }
    begin('retry', cardsFor(ids), { label: '重新練習忘記的字義', sprintId: src.sprintId || null, planId: src.planId || null, practiceNotDue: !!src.practiceNotDue });
  }
  function begin(kind, cards, extra) {
    session = SS.create(kind, cards, extra);
    SS.save(session, { force: true });
    enterStudy();
  }
  function resume() {
    const ps = SS.peek();
    if (!ps) { renderHome(); return; }
    session = ps;
    if (SS.ownedElsewhere(session)) SS.takeOver(session);
    else { session.owner = SS.TAB_ID; SS.save(session, { force: true }); }
    if (session.status !== 'active') { renderReport(); return; }
    enterStudy();
  }

  /* ============================== 練習畫面 ============================== */
  function curCard() { return session && session.cards[session.pos] || null; }
  function cardFor(c) {
    const s = data.senseById.get(c.sid);
    return { k: c.sid, u: 's', e: c.eid, s: [c.sid], m: s && s.kind === 'original' ? 'original' : 'en-zh' };
  }
  /* Phase 8：答案面顯示個人筆記(依設定；與正式字庫分開標示) */
  function renderCtx() { return { fc, state: cardState, level: sid => store.getSenseLevel(sid), cloze: clozeFor, speechOK, note: key => noteBlockHTML(key, { compact: true, editable: false }) }; }
  function enterStudy() {
    if (!session) return;
    screen = 'study';
    document.body.classList.add('fc-studying');
    session.lastTickAt = Date.now();
    markInteraction();
    renderStudyShell();
    renderCard({ enter: 'fade' });
    startTimers();
    window.scrollTo(0, 0);
  }
  function renderStudyShell() {
    const font = (CARD_FONTS.find(f => f.key === fc.cardFont) || CARD_FONTS[1]).key;
    const s = getSrsSettings();
    root.innerHTML = `<div class="view fc-view fc-study-view rv-study-view">
      <div class="fc-study rv-study fc-font-${font}${reduced() ? ' fc-reduce' : ''}" id="fc-study">
        <header class="fc-bar">
          <button type="button" class="icon-btn" data-rv="pause" aria-label="暫停(進度已自動儲存)" title="暫停(進度已自動儲存)">${icon('x')}</button>
          <div class="fc-bar-title"><span class="fc-bar-mode">智慧複習 <span class="rv-en-title" lang="en">Smart Review</span></span><span class="fc-bar-scope">${esc(session.label || KIND_LABEL[session.kind])}</span></div>
          <div class="fc-bar-actions">
            <button type="button" class="icon-btn" data-rv="guide" aria-label="評價說明與快捷鍵(?)" title="評價說明與快捷鍵(?)">${icon('info')}</button>
            <button type="button" class="icon-btn" data-rv="display" aria-label="卡片顯示與發音設定" title="卡片顯示與發音設定">${icon('sliders')}</button>
            <button type="button" class="icon-btn" data-rv="focus" aria-pressed="${focusMode}" aria-label="專注模式" title="專注模式(Esc 離開)">${icon('focus')}</button>
            <button type="button" class="icon-btn" data-rv="fullscreen" aria-pressed="false" aria-label="全螢幕" title="全螢幕(Esc 離開)">${icon('expand')}</button>
          </div>
        </header>
        <div class="fc-progress">
          <div class="fc-pbar" id="rv-pbar" role="progressbar" aria-label="本輪進度" aria-valuemin="0"></div>
          <div class="fc-pmeta"><span id="rv-pos" class="fc-pos-text"></span><span id="rv-tally" class="fc-tally"></span><span id="rv-remaining" class="fc-remaining"></span></div>
        </div>
        <div class="fc-stage" id="fc-stage"></div>
        <div class="rv-rate" id="rv-rate"></div>
        <div class="fc-tools rv-tools">
          <button type="button" class="btn sm ghost" data-rv="undo" aria-keyshortcuts="U">${icon('undo')}復原</button>
          <button type="button" class="btn sm ghost" data-rv="skip" aria-keyshortcuts="N">${icon('skip')}跳過</button>
          <button type="button" class="btn sm ghost" data-rv="pause">${icon('clock')}暫停</button>
          <button type="button" class="btn sm ghost" data-rv="finish">${icon('check')}結束本輪</button>
        </div>
        ${s.hintSeen ? '' : `<p class="fc-ghint" id="rv-ghint">${icon('info', 'icon-sm')}<span>先回想意思，再點卡片翻面。${s.swipe ? '翻面後可向左滑＝Again、向右滑＝Good。' : ''}<span class="hide-touch">鍵盤：Space 翻面、1～4 評價。</span></span></p>`}
        <div class="sr-only" aria-live="polite" id="rv-live"></div>
      </div>
    </div>`;
    if (focusMode) document.querySelector('.app').classList.add('fc-focus');
  }
  function announce(msg) { const el = $('#rv-live'); if (el) { el.textContent = ''; setTimeout(() => { if (el.isConnected) el.textContent = msg; }, 30); } }
  function renderProgress() {
    const t = SS.tally(session);
    const bar = $('#rv-pbar');
    if (!bar) return;
    bar.innerHTML = ['easy', 'good', 'hard', 'again', 'skip'].map(k => t[k] ? `<span class="seg ${k}" style="width:${(t[k] / t.total) * 100}%"></span>` : '').join('');
    bar.setAttribute('aria-valuemax', String(t.total));
    bar.setAttribute('aria-valuenow', String(t.handled));
    bar.setAttribute('aria-valuetext', `已完成 ${t.handled} 張，共 ${t.total} 張`);
    $('#rv-pos').innerHTML = `第 <strong>${fmtNum(Math.min(session.pos + 1, t.total))}</strong> / ${fmtNum(t.total)} 張`;
    $('#rv-tally').innerHTML = M.RATING_UI.map(r => `<span class="tg ${r.key}" title="${r.en}｜${r.zh}"><span lang="en">${r.en}</span> ${fmtNum(t[r.key])}</span>`).join('') + (t.skip ? `<span class="tg skip">跳過 ${fmtNum(t.skip)}</span>` : '');
    $('#rv-remaining').textContent = `剩餘 ${fmtNum(t.remaining)} 張`;
    const u = root.querySelector('[data-rv="undo"]');
    if (u) { u.disabled = !session.stack.length; u.title = session.stack.length ? '復原上一個評價(U)' : '目前沒有可復原的評價'; }
  }
  function favBtn(c) {
    const on = store.isSenseFav(c.sid);
    const entryOn = !on && store.isEntryFav(c.eid);
    const label = on ? '取消收藏此字義(S)' : entryOn ? '整個詞條已收藏；按下另外收藏此字義(S)' : '收藏此字義(S)';
    return `<button type="button" class="icon-btn fav-btn fc-fav${entryOn ? ' partial' : ''}" data-rv="fav" aria-pressed="${on}" aria-label="${esc(label)}" title="${esc(label)}">${icon('star')}</button>`;
  }
  function faceTop(c, side) {
    const st = srs.getState(c.sid);
    const meta = st ? `已複習 ${st.reviews} 次${st.lastReviewAt ? `・上次 ${relTime(st.lastReviewAt)}` : ''}` : '第一次學習';
    return `<div class="fc-face-top">
      <span class="fc-mode-chip rv-q ${c.q}">${esc(Q_LABEL[c.q])}${c.rep ? '・再練一次' : ''}</span>
      ${side === 'back' ? `<span class="rv-meta">${esc(meta)}</span>` : ''}
      <span class="fc-face-actions">${favBtn(c)}${side === 'front' ? `<button type="button" class="icon-btn fc-speak" data-rv="speak" aria-label="播放發音(P)" title="播放發音(P)" ${speechOK ? '' : 'disabled'}>${icon('sound')}</button>` : ''}</span>
    </div>`;
  }
  function facesHTML(c) {
    const card = cardFor(c);
    const model = cardModel(card, data);
    if (!model) return null;
    const ctx = renderCtx();
    const f = cardState.flipped;
    return `<div class="fc-face fc-front" ${f ? 'inert aria-hidden="true"' : ''}>
        ${faceTop(c, 'front')}
        <div class="fc-face-body" data-scroll>${frontHTML(card, model, ctx)}</div>
        <div class="fc-face-foot"><span class="hide-touch">先回想意思，再點一下或按 Space 翻面</span><span class="show-touch">先回想意思，再點一下翻面</span></div>
      </div>
      <div class="fc-face fc-back" ${f ? '' : 'inert aria-hidden="true"'}>
        ${faceTop(c, 'back')}
        <div class="fc-face-body" data-scroll>${backHTML(card, model, ctx)}</div>
      </div>`;
  }
  function rateAreaHTML() {
    const s = getSrsSettings();
    const c = curCard();
    if (!c) return '';
    if (s.requireFlip && !cardState.flipped) {
      return `<button type="button" class="rv-show" data-rv="flip" aria-keyshortcuts="Space">${icon('eye')}顯示答案<kbd aria-hidden="true">Space</kbd></button>`;
    }
    const pv = cardState.preview || (cardState.preview = srs.previewFor(c.sid, Date.now()));
    const practice = practiceFor(c, null);
    return `<div class="rv-rate-grid" role="group" aria-label="評價這個字義">${M.RATING_UI.map(r => {
      const isPractice = practice && r.key !== 'again';
      const ivl = isPractice ? '不改排程' : T.fmtInterval(pv[r.key].ivl);
      return `<button type="button" class="rv-rate-btn ${r.key}" data-rate="${r.key}" aria-keyshortcuts="${r.num}" aria-label="${r.en}｜${r.zh}${s.showNextTime ? `，下次複習：${ivl}${isPractice ? '' : '後'}` : ''}">
        <span class="rv-rate-top"><span class="rv-rate-en" lang="en">${r.en}</span><kbd aria-hidden="true">${r.num}</kbd></span>
        <span class="rv-rate-zh">${r.zh}</span>
        ${s.showNextTime ? `<span class="rv-rate-ivl">${esc(ivl)}</span>` : ''}
      </button>`;
    }).join('')}</div>`;
  }
  function renderRateArea() { const el = $('#rv-rate'); if (el) el.innerHTML = rateAreaHTML(); }

  function renderCard(opts = {}) {
    if (screen !== 'study' || !session) return;
    speech.stop();
    if (!opts.keepState) cardState = freshCard();
    const stage = $('#fc-stage');
    if (!stage) return;
    if (swipe) { swipe.destroy(); swipe = null; }
    renderProgress();
    const c = curCard();
    if (!c) { finish(); return; }
    const faces = facesHTML(c);
    if (!faces) {
      stage.innerHTML = `<div class="fc-card-wrap"><div class="fc-card fc-missing" tabindex="0"><div class="fc-face fc-front"><div class="fc-face-body"><p class="fc-prompt">這個字義已不在目前的字庫中，請按「跳過」。</p></div></div></div></div>`;
      renderRateArea();
      return;
    }
    const enter = opts.enter && !reduced() ? ` fc-in-${opts.enter}` : '';
    stage.innerHTML = `<div class="fc-card-wrap${enter}" id="fc-wrap">
      <div class="fc-swipe-tag left rv-tag" aria-hidden="true"><span lang="en">Again</span> 忘記了</div>
      <div class="fc-swipe-tag right rv-tag" aria-hidden="true"><span lang="en">Good</span> 記得</div>
      <div class="fc-card" id="fc-card" tabindex="0" role="group" aria-roledescription="複習卡" data-sid="${esc(c.sid)}" data-u="${esc(c.u)}" data-flipped="${cardState.flipped}"
        aria-label="第 ${session.pos + 1} 張，共 ${session.cards.length} 張，${cardState.flipped ? '背面' : '正面'}">${faces}</div>
    </div>`;
    renderRateArea();
    const s = getSrsSettings();
    swipe = attachSwipe($('#fc-wrap'), {
      canStart: () => !busy && screen === 'study' && s.swipe && cardState.flipped,
      onStart: () => markInteraction(),
      onMove: (dx, dy, axis, p) => dragFeedback(dx, axis, p),
      onSwipe: dir => { if (dir === 'right' || dir === 'left') { if (!rate(dir === 'right' ? 'good' : 'again', { swipe: true })) springBack(); } else springBack(); },
      onCancel: () => springBack(),
    });
    updateScrollable();
    if (!opts.keepState) {
      cardShownAt = Date.now();
      if (fc.autoSpeak) setTimeout(() => { if (curCard() === c && screen === 'study') speakTarget(true); }, 200);
    }
    const active = document.activeElement;
    if ((!active || active === document.body || root.contains(active)) && !document.querySelector('.modal-wrap') && !(displayDrawer && displayDrawer.isOpen)) {
      const el = $('#fc-card'); if (el) el.focus({ preventScroll: true });
    }
  }
  function refreshFaces() {
    const c = curCard();
    const el = $('#fc-card');
    if (!c || !el) return;
    const faces = facesHTML(c);
    if (!faces) return;
    const body = el.querySelector('.fc-back .fc-face-body');
    const sc = body ? body.scrollTop : 0;
    el.innerHTML = faces;
    el.dataset.flipped = String(cardState.flipped);
    const nb = el.querySelector('.fc-back .fc-face-body');
    if (nb) nb.scrollTop = sc;
    updateScrollable();
  }
  function updateScrollable() { root.querySelectorAll('#fc-card .fc-face-body').forEach(b => b.classList.toggle('scrollable', b.scrollHeight > b.clientHeight + 2)); }
  function dragFeedback(dx, axis, p) {
    const wrap = $('#fc-wrap');
    if (!wrap || axis !== 'x') return;
    wrap.classList.add('dragging');
    wrap.style.transform = `translate(${dx}px, 0) rotate(${reduced() ? 0 : dx / 22}deg)`;
    wrap.dataset.dir = dx > 0 ? 'right' : 'left';
    wrap.style.setProperty('--p', String(p));
    root.querySelectorAll('.rv-rate-btn').forEach(b => b.classList.toggle('hint', p > 0.35 && b.dataset.rate === (dx > 0 ? 'good' : 'again')));
  }
  function springBack() {
    const wrap = $('#fc-wrap');
    if (!wrap) return;
    wrap.classList.remove('dragging');
    wrap.style.transform = '';
    wrap.dataset.dir = '';
    wrap.style.setProperty('--p', '0');
    root.querySelectorAll('.rv-rate-btn.hint').forEach(b => b.classList.remove('hint'));
  }
  function flip() {
    if (busy || screen !== 'study') return;
    const c = curCard();
    const el = $('#fc-card');
    if (!c || !el) return;
    markInteraction();
    cardState.flipped = !cardState.flipped;
    if (cardState.flipped) { cardState.flippedOnce = true; cardState.preview = srs.previewFor(c.sid, Date.now()); }
    el.dataset.flipped = String(cardState.flipped);
    const front = el.querySelector('.fc-front'), back = el.querySelector('.fc-back');
    [front, back].forEach((f, i) => {
      const hidden = cardState.flipped ? i === 0 : i === 1;
      if (hidden) { f.setAttribute('inert', ''); f.setAttribute('aria-hidden', 'true'); } else { f.removeAttribute('inert'); f.removeAttribute('aria-hidden'); }
    });
    el.setAttribute('aria-label', `第 ${session.pos + 1} 張，共 ${session.cards.length} 張，${cardState.flipped ? '背面' : '正面'}`);
    renderRateArea();
    if (document.activeElement && !el.contains(document.activeElement) && root.contains(document.activeElement) && !document.activeElement.closest('.fc-tools, .fc-bar')) el.focus({ preventScroll: true });
    requestAnimationFrame(updateScrollable);
    if (cardState.flipped) {
      speech.stop();
      if (fc.autoSpeakExample && speechOK) { const s = data.senseById.get(c.sid); if (s && s.example && s.example.en) speech.speak(s.example.en, voiceOpts()); }
      announce('已翻到背面，請選擇評價');
    }
  }
  function voiceOpts() { return { accent: fc.accent, voiceURI: fc.voiceURI, rate: fc.rate, repeat: fc.repeat }; }
  function speakTarget(auto) {
    if (!speechOK) { if (!auto) toast('此裝置不支援語音播放'); return; }
    const c = curCard();
    if (!c) return;
    speech.speak(wordOf(c.sid), voiceOpts());
  }

  /* 衝刺中(Phase 6：學習計畫的考前總複習)尚未到期的字義選 Hard／Good／Easy＝考前加練(不改排程) */
  function practiceFor(c, rating) {
    if (!session) return false;
    const sprintLike = session.kind === 'sprint' || (session.kind === 'retry' && session.sprintId) || ((session.kind === 'plan' || session.kind === 'retry') && session.practiceNotDue);
    if (!sprintLike) return false;
    if (rating === 'again') return false;
    const st = srs.getState(c.sid);
    return !!st && !M.isAvailable(st, Date.now());
  }

  async function rate(rating, opts = {}) {
    if (busy || destroyed || screen !== 'study' || !session || session.status !== 'active') return false;
    const s = getSrsSettings();
    if (s.requireFlip && !cardState.flipped) { toast('請先翻面查看答案，再進行評價'); return false; }
    const idx = session.pos;
    const c = session.cards[idx];
    if (!c || session.results[c.u]) return false;
    if (!data.senseById.get(c.sid)) { skip(); return true; }
    busy = true;
    SS.tick(session, lastInteractionAt, document.visibilityState === 'visible');
    markInteraction();
    speech.stop();
    const now = Date.now();
    const practice = practiceFor(c, rating);
    const logId = `${session.id}-${c.u}`;
    let res;
    try {
      res = await srs.rate({
        sid: c.sid, eid: c.eid, rating, now, logId, sessionId: session.id, elapsedMs: now - cardShownAt, flipped: cardState.flippedOnce,
        scope: session.kind === 'sprint' || (session.kind === 'retry' && session.sprintId) ? 'sprint:' + session.sprintId : session.kind === 'list' ? 'list:' + session.listKey : session.kind,
        sprint: session.kind === 'sprint' || !!session.sprintId, practice, label: `智慧複習「${wordOf(c.sid)}」評為 ${M.RATING_LABEL[rating]}`,
      });
    } catch (err) {
      busy = false;
      console.error(err);
      toast('評價沒有儲存成功，請再試一次(紀錄未被修改)');
      return false;
    }
    if (destroyed) return true;
    if (!res.ok) {
      // 其他分頁已先評價這個字義(或同一事件重複送出)：略過，不重複寫入
      session.results[c.u] = { r: 'skip', at: now, conflict: true };
      session.stack.push({ t: 'skip', u: c.u, pos: idx });
      session.pos = idx + 1;
      session.lastActionAt = now;
      SS.save(session);
      toast(res.duplicate ? '這張卡片已經評價過，不會重複記錄' : '這個字義剛在其他分頁複習過，已略過，不會重複記錄');
      go('skip');
      return true;
    }
    const st = res.state;
    session.results[c.u] = { r: rating, at: now, logId, practice, lv: [res.levelBefore, res.levelAfter], due: st ? st.due : null, q: c.q };
    let inserted = null;
    if (!practice && st && (st.status === 'learning' || st.status === 'relearning') && st.due - now <= M.RULE.learnAheadMin * T.MINUTE && (c.rep || 0) < REINSERT_MAX) {
      const nc = { u: 'c' + (++session.seq), sid: c.sid, eid: c.eid, q: st.status, rep: (c.rep || 0) + 1 };
      const at = Math.min(session.cards.length, idx + 1 + 4);
      session.cards.splice(at, 0, nc);
      inserted = nc.u;
    }
    session.stack.push({ t: 'rate', u: c.u, pos: idx, logId, sid: c.sid, before: res.before, inserted, r: rating, w: wordOf(c.sid) });
    if (session.stack.length > SS.UNDO_MAX) session.stack.shift();
    session.pos = idx + 1;
    session.lastActionAt = now;
    SS.save(session);
    if (!s.hintSeen) { setSrs('hintSeen', true); const h = $('#rv-ghint'); if (h) h.remove(); }
    const lvMsg = res.levelAfter !== res.levelBefore ? `，熟悉度：${LEVELS[res.levelAfter].label}` : '';
    announce(`${wordOf(c.sid)}：${M.RATING_LABEL[rating]}${practice ? '(考前加練，不改排程)' : st ? `，下次複習 ${T.fmtDue(st.due, now)}` : ''}${lvMsg}`);
    go(rating === 'again' ? 'left' : rating === 'hard' ? 'up' : 'right', opts.swipe);
    return true;
  }
  function go(dir, fromSwipe) {
    const done = session.pos >= session.cards.length;
    const wrap = $('#fc-wrap');
    const after = () => {
      clearTimeout(busyTimer);
      if (destroyed) return;
      busy = false;
      if (done) finish(); else renderCard({ enter: dir === 'back' ? 'back' : 'next' });
    };
    if (reduced() || !wrap) { after(); return; }
    wrap.classList.remove('dragging');
    wrap.style.transform = '';
    wrap.classList.add('fc-out', `fc-out-${dir}`);
    if (!fromSwipe) wrap.dataset.dir = dir === 'left' || dir === 'right' ? dir : '';
    busyTimer = setTimeout(after, 240);
  }
  function skip() {
    if (busy || screen !== 'study' || !session || session.status !== 'active') return;
    const idx = session.pos;
    const c = session.cards[idx];
    if (!c || session.results[c.u]) return;
    busy = true;
    SS.tick(session, lastInteractionAt, document.visibilityState === 'visible');
    markInteraction();
    session.results[c.u] = { r: 'skip', at: Date.now() };
    session.stack.push({ t: 'skip', u: c.u, pos: idx });
    session.pos = idx + 1;
    session.lastActionAt = Date.now();
    SS.save(session);
    announce('已跳過，這個字義的排程不變');
    go('skip');
  }
  async function undo() {
    if (busy || !session) return false;
    const u = session.stack[session.stack.length - 1];
    if (!u) { toast('目前沒有可復原的評價'); return true; }
    busy = true;
    markInteraction();
    try {
      if (u.t === 'rate') await srs.undoRate({ sid: u.sid, logId: u.logId, before: u.before });
    } catch (err) {
      busy = false;
      toast('復原失敗，請再試一次');
      return true;
    }
    session.stack.pop();
    if (u.inserted) {
      const i = session.cards.findIndex(x => x.u === u.inserted);
      if (i >= 0 && !session.results[u.inserted]) session.cards.splice(i, 1);
    }
    delete session.results[u.u];
    session.pos = u.pos;
    if (session.status === 'finished') { session.status = 'active'; session.finishedAt = null; }
    session.lastActionAt = Date.now();
    SS.save(session);
    busy = false;
    const msg = u.t === 'skip' ? '已復原：跳過' : `已復原「${u.w}」的評價(排程、熟悉度與紀錄已還原)`;
    if (screen !== 'study') enterStudy(); else renderCard({ enter: 'back' });
    toast(msg);
    announce(msg);
    return true;
  }
  function toggleFav() {
    const c = curCard();
    if (!c || screen !== 'study') return;
    markInteraction();
    const on = !store.isSenseFav(c.sid);
    store.applyChange([{ kind: 'sense', id: c.sid, entryId: c.eid, fav: on }], `${on ? '收藏' : '取消收藏'}「${wordOf(c.sid)}」`);
    root.querySelectorAll('[data-rv="fav"]').forEach(b => { b.outerHTML = favBtn(c); });
    toast(on ? `已收藏「${wordOf(c.sid)}」的這個字義` : `已取消收藏「${wordOf(c.sid)}」的這個字義`);
  }
  function finish() {
    if (!session) return;
    if (screen === 'study') SS.tick(session, lastInteractionAt, document.visibilityState === 'visible');
    session.status = 'finished';
    session.finishedAt = Date.now();
    SS.save(session);
    busy = false;
    stopTimers();
    renderReport();
  }
  function pause() {
    if (session) { SS.tick(session, lastInteractionAt, document.visibilityState === 'visible'); SS.save(session); SS.flush(); }
    stopTimers();
    setFocusMode(false);
    tab = 'today';
    setTabHash('today');
    renderHome();
    window.scrollTo(0, 0);
    toast('進度已自動儲存，可隨時繼續');
  }

  /* ============================== 完成報告 ============================== */
  function renderReport() {
    screen = 'report';
    document.body.classList.remove('fc-studying');
    setFocusMode(false);
    stopTimers();
    if (!session) { renderHome(); return; }
    const t = SS.tally(session);
    const now = Date.now();
    const rated = session.cards.filter(c => session.results[c.u] && session.results[c.u].r !== 'skip');
    const uniqSenses = new Set(rated.map(c => c.sid));
    const uniqEntries = new Set(rated.map(c => c.eid));
    const firstQ = new Map();
    rated.forEach(c => { if (!firstQ.has(c.sid)) firstQ.set(c.sid, c.q); });
    const newN = [...firstQ.values()].filter(q => q === 'new').length;
    const success = t.hard + t.good + t.easy;
    let up = 0, down = 0;
    const lvFirst = new Map(), lvLast = new Map();
    rated.forEach(c => { const r = session.results[c.u]; if (!r.lv) return; if (!lvFirst.has(c.sid)) lvFirst.set(c.sid, r.lv[0]); lvLast.set(c.sid, r.lv[1]); });
    lvLast.forEach((v, sid) => { const a = lvFirst.get(sid); if (v > a) up++; else if (v < a) down++; });
    let nextDue = null;
    uniqSenses.forEach(sid => { const st = srs.getState(sid); if (st && st.due > now && (!nextDue || st.due < nextDue)) nextDue = st.due; });
    const c = compute(now);
    const practiceN = rated.filter(x => session.results[x.u].practice).length;
    lastReport = session;
    root.innerHTML = `<div class="view rv-view rv-report">
      <header class="page-head"><div><p class="hero-eyebrow">智慧複習・本輪完成</p><h1 class="page-title">${esc(session.label || KIND_LABEL[session.kind])}</h1>
        <p class="page-desc">${esc(T.fmtDateTime(session.startedAt))} 開始・有效學習時間 <strong data-k="active">${esc(fmtDuration(session.activeMs))}</strong></p></div></header>
      <div class="stats rv-stats">
        ${tile('完成字義', fmtNum(uniqSenses.size), `評價 ${fmtNum(t.rated)} 次${practiceN ? `(衝刺加練 ${practiceN})` : ''}`, 'r-senses')}
        ${tile('不重複詞條', fmtNum(uniqEntries.size), '本輪涵蓋的詞條數', 'r-entries')}
        ${tile('新學字義', fmtNum(newN), '第一次學習的字義', 'r-new')}
        ${tile('複習字義', fmtNum(uniqSenses.size - newN), '先前已學過的字義', 'r-review')}
        ${tile('自評回想成功率', t.rated ? fmtPct(success, t.rated) : '—', 'Hard＋Good＋Easy ÷ 已評價(自己的判斷，不是測驗正確率)', 'r-rate')}
        ${tile('跳過', fmtNum(t.skip), '跳過的卡片排程不變', 'r-skip')}
        ${tile('下一次複習', nextDue ? esc(T.fmtDue(nextDue, now)) : '—', '本輪字義中最早到期的時間', 'r-next')}
        ${tile('今日剩餘複習', fmtNum(c.remaining), c.remaining ? `預估 ${esc(fmtMinutes(c.remaining * c.sec.sec))}` : '今天的任務都完成了', 'r-left')}
      </div>
      <section class="section" aria-labelledby="h-rv-r1">
        <div class="section-head"><h2 class="section-title" id="h-rv-r1">評價分布與熟悉度變化</h2></div>
        <div class="card rv-r-dist">
          <div class="rv-r-bars">${M.RATING_UI.map(r => `<div class="rv-r-row"><span class="rv-r-label"><span lang="en">${r.en}</span>｜${r.zh}</span><span class="rv-r-bar"><span class="${r.key}" style="width:${t.rated ? (t[r.key] / t.rated) * 100 : 0}%"></span></span><span class="rv-r-n" data-k="n-${r.key}">${fmtNum(t[r.key])}</span></div>`).join('')}</div>
          <p class="fc-lv-summary"><span class="up">熟悉度提升<strong>${fmtNum(up)}</strong></span><span class="down">熟悉度下降<strong>${fmtNum(down)}</strong></span><span>維持<strong>${fmtNum(lvLast.size - up - down)}</strong></span></p>
          <p class="section-note">回想成功率是妳自己評價的結果；正式測驗的正確率將在 Phase 5 自我測驗中另外計算，兩者不混在一起。</p>
        </div>
      </section>
      <section class="section" aria-labelledby="h-rv-r2">
        <div class="section-head"><h2 class="section-title" id="h-rv-r2">接下來</h2></div>
        <div class="quick rv-next-actions">
          <button type="button" class="quick-item" data-rv="start-today" ${c.plan.order.length ? '' : 'disabled'}><span class="qi-icon">${icon('cards')}</span><span><span class="qi-title">繼續今日剩餘複習</span><span class="qi-desc">${c.plan.order.length ? `還有 ${fmtNum(c.plan.order.length)} 個字義可以複習` : '目前沒有可複習的字義'}</span></span></button>
          <button type="button" class="quick-item" data-rv="retry" ${t.again ? '' : 'disabled'}><span class="qi-icon">${icon('refresh')}</span><span><span class="qi-title">重新練習忘記的字義</span><span class="qi-desc">${t.again ? `本輪選 Again 的 ${fmtNum(new Set(session.cards.filter(x => session.results[x.u] && session.results[x.u].r === 'again').map(x => x.sid)).size)} 個字義` : '本輪沒有忘記的字義'}</span></span></button>
          <button type="button" class="quick-item" data-rv="toggle-full"><span class="qi-icon">${icon('list')}</span><span><span class="qi-title">${showFullList ? '收合本輪紀錄' : '查看本輪完整紀錄'}</span><span class="qi-desc">每張卡片的評價、熟悉度與下次複習時間</span></span></button>
          <button type="button" class="quick-item" data-rv-tab="forecast"><span class="qi-icon">${icon('chart')}</span><span><span class="qi-title">查看未來複習安排</span><span class="qi-desc">未來 7／14／30 天的複習預測</span></span></button>
          <a class="quick-item" href="#/"><span class="qi-icon">${icon('home')}</span><span><span class="qi-title">返回學習總覽</span><span class="qi-desc">查看整體學習進度</span></span></a>
        </div>
      </section>
      ${showFullList ? fullListHTML(now) : ''}
    </div>`;
    window.scrollTo(0, 0);
  }
  function fullListHTML(now) {
    return `<section class="section" id="rv-full" aria-labelledby="h-rv-full"><div class="section-head"><h2 class="section-title" id="h-rv-full">本輪完整紀錄</h2></div>
      <div class="table-wrap card"><table class="rv-table"><thead><tr><th scope="col">#</th><th scope="col">字詞與字義</th><th scope="col">評價</th><th scope="col">熟悉度</th><th scope="col">下次複習</th></tr></thead>
      <tbody>${session.cards.map((c, i) => {
        const r = session.results[c.u];
        return `<tr><td>${i + 1}</td><td><span lang="en" class="rv-recent-word">${esc(wordOf(c.sid))}</span> <span class="rv-recent-def">${esc(senseText(c.sid))}</span>${c.rep ? ' <span class="rv-chip ghost">再練一次</span>' : ''}</td>
          <td>${!r ? '未完成' : r.r === 'skip' ? (r.conflict ? '略過(其他分頁已評價)' : '跳過') : ratingChip(r.r) + (r.practice ? ' <span class="rv-chip ghost">衝刺加練</span>' : '')}</td>
          <td class="nowrap">${r && r.lv ? lvPair(r.lv[0], r.lv[1]) : '—'}</td><td class="nowrap">${r && r.due && !r.practice ? esc(T.fmtDue(r.due, now)) : '—'}</td></tr>`;
      }).join('')}</tbody></table></div></section>`;
  }

  /* ============================== 專注模式、全螢幕、顯示設定 ============================== */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function setFocusMode(on) {
    focusMode = on;
    const app = document.querySelector('.app');
    if (app) app.classList.toggle('fc-focus', on);
    const b = root.querySelector('[data-rv="focus"]');
    if (b) b.setAttribute('aria-pressed', String(on));
    if (!on && fsElement()) exitFs();
    requestAnimationFrame(updateScrollable);
  }
  function exitFs() {
    const ex = document.exitFullscreen || document.webkitExitFullscreen;
    if (ex && fsElement()) { try { const p = ex.call(document); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ } }
    fsActive = false;
  }
  async function toggleFullscreen() {
    if (fsElement()) { exitFs(); setFocusMode(false); return; }
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    setFocusMode(true);
    if (!req) { toast('此瀏覽器不支援全螢幕，已改用專注模式'); return; }
    try { await req.call(el); fsActive = true; } catch (e) { toast('無法進入全螢幕，已改用專注模式'); }
    const b = root.querySelector('[data-rv="fullscreen"]');
    if (b) b.setAttribute('aria-pressed', String(!!fsElement()));
  }
  function onFsChange() {
    const b = root.querySelector('[data-rv="fullscreen"]');
    if (b) b.setAttribute('aria-pressed', String(!!fsElement()));
    if (!fsElement() && fsActive) { fsActive = false; setFocusMode(false); }
  }
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  cleanups.push(() => { document.removeEventListener('fullscreenchange', onFsChange); document.removeEventListener('webkitfullscreenchange', onFsChange); });

  function renderDisplayDrawer() {
    const d = displayDrawer;
    const sw = (key, title, desc) => `<label class="switch-row"><span class="switch-text"><span class="t">${title}</span>${desc ? `<span class="d">${desc}</span>` : ''}</span>
      <span class="switch"><input type="checkbox" data-fcset="${key}" ${fc[key] ? 'checked' : ''}><span class="track"></span></span></label>`;
    d.body.innerHTML = `<p class="fgroup-hint">這些設定與「單字卡」共用。</p>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">卡片正面</h3></div>${FC_DISPLAY.filter(o => o.side === 'front').map(o => sw(o.key, '顯示' + o.label, o.desc)).join('')}</div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">卡片背面</h3></div>${FC_DISPLAY.filter(o => o.side === 'back' && o.key !== 'showExtended').map(o => sw(o.key, '顯示' + o.label, o.desc)).join('')}</div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">外觀</h3></div>
        <div class="fc-set-row"><span class="fc-set-label">卡片字體</span><div class="toggle-group" role="group" aria-label="卡片字體大小">${CARD_FONTS.map(f => `<button type="button" data-fcset="cardFont" data-v="${f.key}" aria-pressed="${fc.cardFont === f.key}">${f.label}</button>`).join('')}</div></div>
        ${sw('reduceMotion', '降低動態效果', '關閉翻卡旋轉與滑出動畫。')}</div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">發音</h3></div>
        ${speechOK ? `<div class="fc-set-row"><span class="fc-set-label">口音</span><div class="toggle-group" role="group" aria-label="口音">${[['us', '美式'], ['uk', '英式']].map(([v, l]) => `<button type="button" data-fcset="accent" data-v="${v}" aria-pressed="${fc.accent === v}">${l}</button>`).join('')}</div></div>
          ${sw('autoSpeak', '自動朗讀單字', '出現卡片時朗讀英文。')}${sw('autoSpeakExample', '翻面後朗讀例句', '翻到背面時朗讀英文例句。')}`
          : `<p class="fgroup-hint warn">${icon('info', 'icon-sm')}這個瀏覽器不支援語音播放，其他功能不受影響。</p>`}</div>`;
    d.foot.innerHTML = `<button type="button" class="btn primary" data-fcset-act="close">完成</button>`;
  }
  function openDisplay() {
    if (!displayDrawer) {
      displayDrawer = createDrawer({ title: '卡片顯示與發音', id: 'rv-display' });
      displayDrawer.el.addEventListener('click', e => {
        const b = e.target.closest('button[data-fcset]');
        if (b) { setFc(b.dataset.fcset, b.dataset.v); if (b.dataset.fcset === 'accent') setFc('voiceURI', ''); return; }
        if (e.target.closest('[data-fcset-act="close"]')) displayDrawer.close();
      });
      displayDrawer.el.addEventListener('change', e => { const t = e.target; if (t.matches('input[type="checkbox"][data-fcset]')) setFc(t.dataset.fcset, t.checked); });
      cleanups.push(() => displayDrawer.destroy());
    }
    renderDisplayDrawer();
    displayDrawer.open();
  }
  function showGuide() {
    if (document.querySelector('.modal-wrap')) return;
    modal({
      title: '評價說明與快捷鍵',
      html: `<div class="rv-guide modal-guide">${M.RATING_UI.map(r => `<div class="rv-guide-item ${r.key}"><div class="rv-guide-top"><kbd>${r.num}</kbd><span class="rv-guide-name"><span lang="en">${r.en}</span>｜${r.zh}</span></div><p>${esc(r.desc)}</p></div>`).join('')}</div>
        <p class="section-note">按鈕下方的時間是選擇後的下次複習時間，依 FSRS 與這個字義的紀錄實際計算。</p>
        <dl class="kv keys fc-keys">${SRS_SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl>
        <p class="section-note">手機：翻面後向左滑＝Again、向右滑＝Good；Hard 與 Easy 請用按鈕。這和一般單字卡的三種滑動不同。</p>`,
      actions: [{ label: '知道了', kind: 'primary', value: true }],
    });
  }

  /* ============================== 事件 ============================== */
  async function onClick(e) {
    const tb = e.target.closest('[data-tab]');
    if (tb && screen === 'home') { tab = tb.dataset.tab; setTabHash(tab); renderHome(); const t = $(`#rv-tab-${tab}`); if (t) t.focus(); return; }
    const tl = e.target.closest('[data-rv-tab]');
    if (tl) { tab = tl.dataset.rvTab; setTabHash(tab); renderHome(); window.scrollTo(0, 0); return; }
    const rb = e.target.closest('[data-rate]');
    if (rb && screen === 'study') { rate(rb.dataset.rate); return; }
    const lb = e.target.closest('[data-list]');
    if (lb && !lb.disabled) { startList(lb.dataset.list); return; }
    const pb = e.target.closest('[data-preset]');
    if (pb) { applyPreset(pb.dataset.preset); toast(`已套用「${PRESETS.find(p => p.key === pb.dataset.preset).label}」`); return; }
    const sb = e.target.closest('button[data-set]');
    if (sb) { setSrs(sb.dataset.set, Number(sb.dataset.v)); return; }
    const sa = e.target.closest('button[data-set-arr]');
    if (sa) {
      const k = sa.dataset.setArr, v = k === 'years' ? Number(sa.dataset.v) : sa.dataset.v;
      const cur = getSrsSettings()[k];
      setSrs(k, cur.includes(v) ? cur.filter(x => x !== v) : cur.concat(v));
      return;
    }
    const fd = e.target.closest('[data-fdays]');
    if (fd) { forecastDays = Number(fd.dataset.v); rerenderPanel(); return; }
    const cu = e.target.closest('[data-cus]');
    if (cu) {
      const g = cu.dataset.cus, v = cu.dataset.v;
      if (g === 'years' || g === 'levels') { const n = Number(v); customCfg[g] = customCfg[g].includes(n) ? customCfg[g].filter(x => x !== n) : customCfg[g].concat(n); }
      else if (g === 'parts') customCfg.parts = customCfg.parts.includes(v) ? customCfg.parts.filter(x => x !== v) : customCfg.parts.concat(v);
      else customCfg[g] = v;
      rerenderPanel();
      return;
    }
    const sp = e.target.closest('[data-spr]');
    if (sp && !SS.loadSprint()) {
      sprintDraft = sprintDraft || defaultSprintCfg();
      const g = sp.dataset.spr, v = sp.dataset.v;
      if (g === 'years') { const n = Number(v); sprintDraft.years = sprintDraft.years.includes(n) ? sprintDraft.years.filter(x => x !== n) : sprintDraft.years.concat(n); }
      else if (g === 'parts') sprintDraft.parts = sprintDraft.parts.includes(v) ? sprintDraft.parts.filter(x => x !== v) : sprintDraft.parts.concat(v);
      else if (g === 'kinds') sprintDraft.kinds = v;
      else sprintDraft[g] = Number(v);
      rerenderPanel();
      return;
    }
    const a = e.target.closest('[data-rv]');
    if (!a) {
      const card = e.target.closest('#fc-card');
      // 拖曳(例如翻面前試著滑動)放開時不視為點擊，避免意外翻面
      const moved = downAt && e.clientX != null && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 12;
      if (card && screen === 'study' && !moved && !e.target.closest('input, label, form, a, button')) flip();
      return;
    }
    if (a.disabled) return;
    switch (a.dataset.rv) {
      case 'start-today': startToday(); break;
      case 'resume': resume(); break;
      case 'end-session': {
        const ps = SS.peek();
        if (!ps) break;
        const ok = await modal({ title: '結束這一輪？', html: '<p>已完成的評價都已儲存；沒複習到的字義仍保留在排程中，不會消失。</p>', actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '結束這一輪', kind: 'primary', value: true }] });
        if (!ok) break;
        ps.status = 'finished'; ps.finishedAt = Date.now(); SS.save(ps, { force: true });
        renderHome();
        break;
      }
      case 'pause-new': setSrs('pauseNewDay', T.dayIndex(Date.now())); toast('今天先不加入新字義，明天會自動恢復'); break;
      case 'resume-new': setSrs('pauseNewDay', null); toast('已恢復今天的新字義'); break;
      case 'extra-reviews': {
        const s = getSrsSettings(); const today = T.dayIndex(Date.now());
        setSrs('extraReviewDay', today);
        setSrs('extraReviews', (s.extraReviewDay === today ? s.extraReviews : 0) + 20);
        toast('今天的複習上限增加 20 個');
        break;
      }
      case 'toggle-table': showTable = !showTable; rerenderPanel(); break;
      case 'sprint-create': {
        const cfg = sprintDraft || defaultSprintCfg();
        const plan = { v: 1, id: SS.newId('P'), createdAt: Date.now(), startDay: T.dayIndex(Date.now()), config: { ...cfg } };
        SS.saveSprint(SS.sanitizeSprint(plan));
        sprintDraft = null;
        rerenderPanel();
        toast('已建立考前重點清單');
        break;
      }
      case 'sprint-end': {
        const ok = await modal({ title: '結束衝刺計畫？', html: '<p>只會刪除這份衝刺清單的設定；已經完成的評價、熟悉度與長期複習排程都會保留。</p>', actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '結束衝刺計畫', kind: 'primary', value: true }] });
        if (ok) { SS.clearSprint(); rerenderPanel(); toast('已結束衝刺計畫'); }
        break;
      }
      case 'sprint-start': startSprint(); break;
      case 'retry': retryForgotten(lastReport); break;
      case 'toggle-full': showFullList = !showFullList; renderReport(); if (showFullList) { const f = $('#rv-full'); if (f) f.scrollIntoView({ block: 'start' }); } break;
      case 'flip': flip(); break;
      case 'undo': undo(); break;
      case 'skip': skip(); break;
      case 'pause': pause(); break;
      case 'finish': {
        const t = SS.tally(session);
        if (t.remaining) {
          const ok = await modal({ title: '結束本輪？', html: `<p>還有 ${fmtNum(t.remaining)} 張沒有完成，這些字義仍保留在排程中，之後會再出現。</p>`, actions: [{ label: '繼續複習', kind: 'ghost', value: null }, { label: '結束並查看報告', kind: 'primary', value: true }] });
          if (!ok) break;
        }
        finish();
        break;
      }
      case 'fav': toggleFav(); break;
      case 'speak': markInteraction(); speakTarget(false); break;
      case 'guide': showGuide(); break;
      case 'display': openDisplay(); break;
      case 'focus': setFocusMode(!focusMode); break;
      case 'fullscreen': toggleFullscreen(); break;
      case 'reload-page': location.reload(); break;
    }
  }
  function onChange(e) {
    const t = e.target;
    if (t.matches('input[data-set-sw]')) { setSrs(t.dataset.setSw, t.checked); return; }
    if (t.matches('input[data-set-num]')) {
      const v = Math.round(Number(t.value));
      if (Number.isFinite(v) && v >= 0 && v <= 200) { setSrs('newPerDay', v); toast(`每日新字義量已設為 ${v}`); }
      else { t.value = ''; toast('請輸入 0～200 的整數'); }
      return;
    }
    if (t.matches('input[data-spr-num]') && !SS.loadSprint()) {
      const v = Math.round(Number(t.value));
      if (Number.isFinite(v) && v >= 1 && v <= 400) { sprintDraft = sprintDraft || defaultSprintCfg(); sprintDraft.days = v; rerenderPanel(); }
      else { t.value = ''; toast('請輸入 1～400 的整數'); }
      return;
    }
    if (t.matches('input[data-spr-sw]') && !SS.loadSprint()) { sprintDraft = sprintDraft || defaultSprintCfg(); sprintDraft[t.dataset.sprSw] = t.checked; rerenderPanel(); }
  }
  function onKeyDown(e) {
    if (destroyed) return;
    if (screen === 'home' && e.target && e.target.matches && e.target.matches('[role="tab"]') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      const i = TABS.findIndex(t => t.key === tab);
      const n = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
      tab = n.key; setTabHash(tab); renderHome(); const el = $(`#rv-tab-${tab}`); if (el) el.focus(); e.preventDefault();
      return;
    }
    if (screen !== 'study') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('.modal-wrap') || (displayDrawer && displayDrawer.isOpen)) return;
    const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    if (t && t !== document.body && t !== document.documentElement && !root.contains(t)) return;
    markInteraction();
    const k = e.key;
    const onControl = t && t.closest && t.closest('button, a, [role="button"], summary');
    if (k === 'Escape') { if (focusMode || fsElement()) { e.preventDefault(); setFocusMode(false); } return; }
    if (k === ' ' || k === 'Spacebar' || k === 'Enter') {
      if (onControl) return;
      e.preventDefault();
      if (!e.repeat) flip();
      return;
    }
    if (e.repeat) return;
    const r = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' }[k];
    if (r) { e.preventDefault(); rate(r); return; }
    if (k === 'u' || k === 'U') { e.preventDefault(); undo(); }
    else if (k === 'n' || k === 'N') { e.preventDefault(); skip(); }
    else if (k === 's' || k === 'S') { e.preventDefault(); toggleFav(); }
    else if (k === 'p' || k === 'P') { e.preventDefault(); speakTarget(false); }
    else if (k === '?') { e.preventDefault(); showGuide(); }
  }
  function startTimers() {
    stopTimers();
    tickTimer = setInterval(() => { if (session && screen === 'study' && document.visibilityState === 'visible') { SS.tick(session, lastInteractionAt, true); SS.save(session); } }, 15000);
    beatTimer = setInterval(() => { if (session && screen === 'study') checkOwner(); }, 5000);
  }
  function stopTimers() { clearInterval(tickTimer); clearInterval(beatTimer); }
  /* 另一個分頁接手這一輪時，本分頁停止操作，避免互相覆蓋 */
  function checkOwner() {
    const disk = SS.peek();
    if (!session || !disk || disk.id !== session.id) return;
    if (disk.owner && disk.owner !== SS.TAB_ID && disk.ownerAt >= (session.ownerAt || 0)) {
      session = disk;
      stopTimers();
      setFocusMode(false);
      tab = 'today';
      renderHome();
      toast('這一輪已在另一個分頁繼續，這個分頁已停止操作');
    }
  }
  function onStorage(ev) {
    if (ev.key === SS.LS_SRS_SESSION && screen === 'study') checkOwner();
    else if (ev.key === SS.LS_SPRINT && screen === 'home' && tab === 'sprint') rerenderPanel();
  }
  function onVisibility() {
    if (document.visibilityState === 'hidden') { speech.stop(); if (session && screen === 'study') { SS.tick(session, lastInteractionAt, true); SS.save(session); SS.flush(); } }
    else if (session) { session.lastTickAt = Date.now(); if (screen === 'study') checkOwner(); else if (screen === 'home') rerenderPanel(); }
  }
  function onPageHide() { if (session && screen === 'study') { SS.tick(session, lastInteractionAt, true); SS.save(session); } SS.flush(); speech.stop(); }
  let resizeTimer = null;
  function onResize() {
    if (screen === 'study') updateScrollable();
    if (screen === 'home' && tab === 'forecast') { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { const ch = $('#rv-chart'); if (ch && Math.abs(ch.clientWidth - lastChartW) > 4) { lastChartW = 0; bindChartSize(); } }, 150); }
  }
  function bindChartSize() { const ch = $('#rv-chart'); if (!ch) return; const { rows, target } = forecastData(); lastChartW = ch.clientWidth; ch.innerHTML = chartSVG(rows, target, ch.clientWidth); }

  let downAt = null;
  const onPointerDown = e => { downAt = { x: e.clientX, y: e.clientY }; };
  root.addEventListener('pointerdown', onPointerDown, true);
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('resize', onResize);
  window.addEventListener('storage', onStorage);
  cleanups.push(() => {
    root.removeEventListener('pointerdown', onPointerDown, true);
    root.removeEventListener('click', onClick);
    root.removeEventListener('change', onChange);
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('storage', onStorage);
  });
  cleanups.push(onSrsSettings(() => { if (screen === 'home') rerenderPanel(); }));
  cleanups.push(onFc(key => {
    fc = getFc();
    if (displayDrawer && displayDrawer.isOpen) renderDisplayDrawer();
    if (screen === 'study') {
      const study = $('#fc-study');
      if (study) { CARD_FONTS.forEach(f => study.classList.toggle(`fc-font-${f.key}`, f.key === fc.cardFont)); study.classList.toggle('fc-reduce', reduced()); }
      refreshFaces();
    }
  }));
  cleanups.push(srs.subscribe(evt => {
    if (destroyed) return;
    if (screen === 'home') { if (evt.type === 'ready' && !$('#rv-panel')) renderHome(); else rerenderPanel(); }
    else if (screen === 'study' && (evt.type === 'reload' || evt.type === 'import' || evt.type === 'clear')) {
      if (evt.type === 'clear') { session = null; renderHome(); return; }
      cardState.preview = null;
      if (cardState.flipped) renderRateArea();
    }
  }));
  cleanups.push(store.subscribe(evt => {
    if (destroyed || evt.type === 'saved' || evt.type === 'error') return;
    if (screen === 'study' && evt.source !== 'flashcards') refreshFaces();
    if (screen === 'home' && evt.type !== 'change') rerenderPanel();
  }));

  /* ============================== 啟動 ============================== */
  if (wantResume && SS.peek() && SS.peek().status === 'active') resume();
  else if (wantStart && srs.isReady()) { renderHome(); startToday(); }
  else if (wantPlan && srs.isReady()) { renderHome(); startPlan(); }
  else renderHome();
  if (wantResume || wantStart || wantPlan) setTabHash(tab);

  return {
    handleUndoShortcut() { if (screen === 'study' || screen === 'report') { undo(); return true; } return false; },
    destroy() {
      destroyed = true;
      if (session && screen === 'study') { SS.tick(session, lastInteractionAt, document.visibilityState === 'visible'); SS.save(session); }
      SS.flush();
      speech.stop();
      stopTimers();
      clearTimeout(busyTimer);
      if (swipe) swipe.destroy();
      setFocusMode(false);
      if (fsElement()) exitFs();
      document.body.classList.remove('fc-studying');
      cleanups.forEach(fn => { try { fn(); } catch (e) { /* noop */ } });
    },
  };
}
