/* ==========================================================================
   學習分析頁(Phase 7)#/analytics?tab=<分頁>
   分頁：總覽、學習診斷 (Phase 5.3C 新增)、熟悉度、各級別、多義字、學習趨勢(含熱力圖)、測驗表現、智慧複習、弱點診斷、學習計畫、學習報告
   - Phase 5.3C：原有 10 個分頁與路由完整保留；「學習診斷」(#/analytics?tab=insight) 見 analytics-insight.js。
     指定題型的測驗捷徑先顯示範圍、題型與可用題數並確認 (D-3)；弱點推薦改走自動弱點測驗 (mixed，D-4)；學習計畫維持 plan。
   - 所有數字都由本機紀錄即時計算(js/analytics/*)，沒有固定或示範用的假數據。
   - 篩選(級別、詞性、字義類型、學習計畫、測驗題型)與時間範圍會同步套用到同一頁的所有圖表。
   - 「目前狀態」不受時間範圍影響；「期間活動」只計算所選期間。
   - 本頁只讀取紀錄；唯一會寫入的動作是學生主動按下的「建立練習清單」(存成測驗複習清單)。
   ========================================================================== */
import * as store from '../store.js';
import * as srs from '../srs/engine.js';
import * as M0 from '../srs/model.js';
import * as qstore from '../quiz/qstore.js';
import * as bank from '../quiz/bank.js';
import * as planner from '../planner/engine.js';
import * as P from '../planner/pstore.js';
import * as H from '../planner/handoff.js';
import * as E from '../analytics/engine.js';
import * as M from '../analytics/metrics.js';
import * as C from '../analytics/charts.js';
import { diagnose, DIAG, RULE as DIAG_RULE } from '../analytics/diagnose.js';
import { ADVICE_LIST } from '../analytics/advice.js';
import * as SUM from '../analytics/summary.js';
import { buildReport, reportHTML, reportCSV, SECTIONS as REPORT_SECTIONS } from '../analytics/report.js';
import { planReport as planReportFn } from '../planner/insights.js';
import { RANGES, RANGE_BY_KEY, DEFAULT_RANGE, resolveRange, buckets, rangeText, fmtDay, fmtDayWeek, weekdayOf, monthKey, validDayKey } from '../analytics/range.js';
import { POS_CATS, POS_LABEL, KIND_LABEL, HIGH_FREQ_YEARS, TIME_CAP_MS } from '../analytics/facts.js';
import { getData } from '../data.js';
import { SITE } from '../site.js';
import { openLibraryWith } from '../nav.js';
import { queueQuiz } from './quiz.js';
import { createInsight } from './analytics-insight.js';
import { confirmCustom, confirmWeakness } from './practice-entry.js';
import { QUIZ_TYPES, TYPE_BY_KEY, REASON_LABEL } from '../quiz/types.js';
import { senseInfo } from '../quiz/qview.js';
import { dayIndex, dayKeyOfIndex, indexOfDayKey, DAY } from '../srs/time.js';
import { esc, icon, fmtNum, toast, modal, createDrawer, downloadJSON } from '../ui.js';
import { printWithHelp } from '../printhelp.js';

export const TABS = Object.freeze([
  { key: 'overview', label: '總覽', icon: 'home' },
  { key: 'insight', label: '學習診斷', icon: 'eye' },
  { key: 'levels', label: '熟悉度', icon: 'layers' },
  { key: 'years', label: '各級別', icon: 'calendar' },
  { key: 'poly', label: '多義字', icon: 'book' },
  { key: 'trends', label: '學習趨勢', icon: 'chart' },
  { key: 'quiz', label: '測驗表現', icon: 'target' },
  { key: 'review', label: '智慧複習', icon: 'refresh' },
  { key: 'diag', label: '弱點診斷', icon: 'flag' },
  { key: 'plans', label: '學習計畫', icon: 'calendar' },
  { key: 'report', label: '學習報告', icon: 'download' },
]);
const TAB_KEYS = TABS.map(t => t.key);
const LS_UI = store.LS_PREFIX + 'analytics.settings.v1';
const GRAN_LABEL = { day: '每日', week: '每週', month: '每月' };
const LEVEL_CLS = ['an-l0', 'an-l1', 'an-l2', 'an-l3', 'an-l4'];
const SERIES = [{ label: '單字卡', cls: 'an-s1' }, { label: '智慧複習', cls: 'an-s2' }, { label: '測驗作答', cls: 'an-s3' }];
const RATING_ROWS = [{ key: 'again', label: 'Again｜忘記了', cls: 'an-l1' }, { key: 'hard', label: 'Hard｜有點困難', cls: 'an-l2' }, { key: 'good', label: 'Good｜記得', cls: 'an-l3' }, { key: 'easy', label: 'Easy｜很熟悉', cls: 'an-l4' }];
const FC_RATING = [{ key: 'again', label: '不會', cls: 'an-l1' }, { key: 'hard', label: '不確定', cls: 'an-l2' }, { key: 'good', label: '會', cls: 'an-l3' }, { key: 'mastered', label: '標記已熟練', cls: 'an-l4' }];

function defaultUI() {
  return { range: { key: DEFAULT_RANGE, from: '', to: '' }, filters: { years: [], parts: [], pos: [], kinds: [], plan: null, types: [] }, gran: 'auto', heat: { metric: 'time', span: 182 }, planId: null, report: { title: '', sections: REPORT_SECTIONS.map(s => s.key) } };
}
function loadUI() {
  const d = defaultUI();
  const o = store.lsGet(LS_UI, null);
  if (!o || typeof o !== 'object') return d;
  const arr = (v, ok) => (Array.isArray(v) ? [...new Set(v.filter(ok))] : []);
  const f = o.filters || {};
  return {
    range: { key: o.range && RANGE_BY_KEY[o.range.key] ? o.range.key : DEFAULT_RANGE, from: o.range && validDayKey(o.range.from) ? o.range.from : '', to: o.range && validDayKey(o.range.to) ? o.range.to : '' },
    filters: {
      years: arr(f.years, Number.isInteger), parts: arr(f.parts, x => typeof x === 'string'), pos: arr(f.pos, x => !!POS_LABEL[x]),
      kinds: arr(f.kinds, x => x === 'original' || x === 'extended'), plan: typeof f.plan === 'string' ? f.plan : null, types: arr(f.types, x => !!TYPE_BY_KEY[x]),
    },
    gran: ['auto', 'day', 'week', 'month'].includes(o.gran) ? o.gran : 'auto',
    heat: { metric: M.HEAT_METRICS.some(m => m.key === (o.heat || {}).metric) ? o.heat.metric : 'time', span: M.HEAT_SPANS.some(s => s.key === (o.heat || {}).span) ? o.heat.span : 182 },
    planId: typeof o.planId === 'string' ? o.planId : null,
    report: { title: typeof (o.report || {}).title === 'string' ? o.report.title.slice(0, 60) : '', sections: arr((o.report || {}).sections, k => REPORT_SECTIONS.some(s => s.key === k)) },
  };
}
function query() {
  const p = new URLSearchParams(location.hash.split('?')[1] || '');
  return { tab: p.get('tab'), day: p.get('day') };
}
function setHash(h) { try { history.replaceState(null, '', h); } catch (e) { /* noop */ } }
const minText = ms => { const m = Math.round((ms || 0) / 60000); return m >= 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m} 分鐘`; };
const minNum = ms => Math.round((ms || 0) / 6000) / 10;
const pct = (v, d = 0) => C.pctText(v, d);
const nText = n => `n=${fmtNum(n)}`;

export function createAnalyticsView(root) {
  const data = getData();
  let ui = loadUI();
  if (!ui.report.sections.length) ui.report.sections = REPORT_SECTIONS.map(s => s.key);
  const q0 = query();
  let tab = TAB_KEYS.includes(q0.tab) ? q0.tab : 'overview';
  let detailDay = q0.day && validDayKey(q0.day) ? indexOfDayKey(q0.day) : null;
  let destroyed = false;
  let drawer = null;
  let tip = null;
  let width = 640;
  let reportRep = null;
  let rareInfo = null;      // 熟字僻義：題庫審查狀態(延遲載入)
  const idsReg = new Map(); // 按鈕對應的字義清單(render 時登錄)
  const cleanups = [];
  let insight = null;       // Phase 5.3C 學習診斷 (只在該分頁建立)

  function saveUI() { store.lsSet(LS_UI, ui); }
  const level = E.level;
  const dims = E.getDims();
  const word = sid => senseInfo(data, sid);
  const reg = (key, ids) => { idsReg.set(key, ids.slice()); return key; };

  /* ------------------------------ 目前的分析情境 ------------------------------ */
  function ctx() {
    const now = Date.now();
    const f = E.facts();
    const today = dayIndex(now);
    const r = resolveRange({ key: ui.range.key, from: ui.range.from, to: ui.range.to }, now, f.firstDay);
    const filters = { ...ui.filters };
    if (filters.plan && !P.getPlan(filters.plan)) filters.plan = null;
    const scope = E.scope(filters);
    const types = filters.types;
    const fk = JSON.stringify(filters);
    const rk = `${r.from}-${r.to}`;
    const S = E.memoize('S:' + fk, () => M.stateSummary(dims, level, scope));
    const ACT = E.memoize(`A:${fk}:${rk}`, () => M.activitySummary(f, r, scope, { types }));
    let gran = ui.gran;
    if (gran === 'auto') gran = r.days <= 31 ? 'day' : r.days <= 190 ? 'week' : 'month';
    return { now, today, f, r, filters, scope, types, fk, rk, S, ACT, gran };
  }
  function filterCount() { const f = ui.filters; return f.years.length + f.parts.length + f.pos.length + f.kinds.length + (f.plan ? 1 : 0) + f.types.length; }
  function scopeText(filters) {
    const bits = [];
    if (filters.years.length) bits.push(filters.years.map(y => `Level ${y}`).join('、'));
    if (filters.parts.length) bits.push(filters.parts.map(p => partLabel(p)).join('、'));
    if (filters.pos.length) bits.push(filters.pos.map(p => POS_LABEL[p]).join('、'));
    if (filters.kinds.length) bits.push(filters.kinds.map(k => KIND_LABEL[k]).join('、'));
    if (filters.plan) { const p = P.getPlan(filters.plan); if (p) bits.push(`計畫「${p.name}」`); }
    if (filters.types.length) bits.push('題型：' + filters.types.map(t => TYPE_BY_KEY[t].short || TYPE_BY_KEY[t].label).join('、'));
    return bits.length ? bits.join('；') : '全部可學習字庫';
  }
  const partLabel = code => { const p = data.parts.find(x => x.code === code); return p ? p.label : code; };
  const typeLabel = t => (TYPE_BY_KEY[t] ? TYPE_BY_KEY[t].label : t === 'other' ? '其他' : t);

  /* ------------------------------ 外框 ------------------------------ */
  function rangeBar(c) {
    return `<div class="an-range" role="group" aria-label="時間範圍">
      <div class="chips an-range-chips">${RANGES.map(x => `<button type="button" class="chip" data-an-range="${x.key}" aria-pressed="${ui.range.key === x.key}">${esc(x.label)}</button>`).join('')}</div>
      ${ui.range.key === 'custom' ? `<div class="an-custom"><label>從 <input type="date" class="input sm" data-an-from value="${esc(dayKeyOfIndex(c.r.from))}" max="${esc(dayKeyOfIndex(c.today))}"></label><label>到 <input type="date" class="input sm" data-an-to value="${esc(dayKeyOfIndex(c.r.to))}" max="${esc(dayKeyOfIndex(c.today))}"></label></div>` : ''}
    </div>`;
  }
  function filterBar(c) {
    const n = filterCount();
    const chips = [];
    const f = ui.filters;
    f.years.forEach(y => chips.push(['years', y, `Level ${y}`]));
    f.parts.forEach(p => chips.push(['parts', p, partLabel(p)]));
    f.pos.forEach(p => chips.push(['pos', p, POS_LABEL[p]]));
    f.kinds.forEach(k => chips.push(['kinds', k, KIND_LABEL[k]]));
    if (f.plan) { const p = P.getPlan(f.plan); chips.push(['plan', f.plan, p ? `計畫：${p.name}` : '計畫(已刪除)']); }
    f.types.forEach(t => chips.push(['types', t, `題型：${TYPE_BY_KEY[t].short || TYPE_BY_KEY[t].label}`]));
    return `<div class="an-filterbar">
      <button type="button" class="btn sm" data-an-open="filters" aria-haspopup="dialog">${icon('filter')}篩選${n ? `<span class="badge accent">${n}</span>` : ''}</button>
      <div class="an-active-filters">${chips.map(([g, v, l]) => `<button type="button" class="chip an-fchip" data-an-unfilter="${g}" data-v="${esc(String(v))}" aria-label="${esc(`移除篩選：${l}`)}">${esc(l)}${icon('x', 'icon-sm')}</button>`).join('')}
        ${n ? `<button type="button" class="btn sm ghost" data-an-clear-filters>清除篩選</button>` : `<span class="an-muted">${esc(scopeText(c.filters))}</span>`}</div>
    </div>`;
  }
  function shell(c) {
    return `<div class="view wide an-view">
      <header class="page-head an-head">
        <div><h1 class="page-title">學習分析</h1>
        <p class="page-desc">依妳在這個瀏覽器的學習紀錄即時計算。單純瀏覽不會被算成已學習；所有資料只存在妳的裝置上。</p></div>
      </header>
      <div class="an-sticky">
        <div class="rv-tabs an-tabs" role="tablist" aria-label="學習分析分頁">${TABS.map(t => `<button type="button" class="rv-tab" role="tab" id="an-tab-${t.key}" aria-controls="an-panel" aria-selected="${t.key === tab}" tabindex="${t.key === tab ? 0 : -1}" data-an-tab="${t.key}">${icon(t.icon)}${esc(t.label)}</button>`).join('')}</div>
        ${tab === 'report' || tab === 'insight' ? '' : `<div class="an-controls">${rangeBar(c)}${filterBar(c)}</div>`}
      </div>
      <div class="an-body" id="an-panel" role="tabpanel" aria-labelledby="an-tab-${tab}"></div>
    </div>`;
  }
  /* 「目前狀態」與「期間活動」的標示 */
  const stateTag = () => `<span class="an-tag">${icon('layers', 'icon-sm')}目前狀態・不受時間範圍影響</span>`;
  const periodTag = c => `<span class="an-tag is-period">${icon('calendar', 'icon-sm')}期間活動・${esc(rangeText(c.r))}</span>`;
  const sec = (title, inner, { tag = '', id = '', note = '' } = {}) => `<section class="section an-sec" ${id ? `id="${id}"` : ''}><div class="section-head"><h2 class="section-title">${esc(title)}</h2>${tag}</div>${note ? `<p class="an-note">${note}</p>` : ''}${inner}</section>`;
  const kpi = (label, value, foot = '', attrs = '') => `<div class="stat card an-kpi" ${attrs}><div class="stat-label">${esc(label)}</div><div class="stat-value">${value}</div>${foot ? `<div class="stat-foot">${foot}</div>` : ''}</div>`;
  const unit = u => `<span class="unit">${esc(u)}</span>`;
  const sample = n => (n < M.MIN_SAMPLE ? `<span class="an-low">樣本不足(${nText(n)})，僅供參考</span>` : `<span class="an-muted">${nText(n)}</span>`);

  /* 字義清單(附詞性與中文字義)；點字詞可在字庫查看 */
  function senseList(items, { max = 20, detail = null, empty = '目前沒有符合的字義。' } = {}) {
    if (!items.length) return `<p class="an-muted">${esc(empty)}</p>`;
    return `<ol class="an-words">${items.slice(0, max).map(it => {
      const sid = typeof it === 'string' ? it : it.sid;
      const w = word(sid);
      if (!w) return '';
      const d = detail ? detail(it) : (it.detail || '');
      return `<li><button type="button" class="an-word" data-an-word="${esc(w.headword || w.word)}" lang="en">${esc(w.word)}</button><span class="an-pos">${esc(w.pos || '')}</span><span class="an-gloss">${esc(w.gloss)}</span><span class="an-kind">${esc(w.kindLabel)}・${esc(String(w.year || ''))}</span>${d ? `<span class="an-why">${esc(d)}</span>` : ''}</li>`;
    }).join('')}</ol>${items.length > max ? `<p class="an-muted">另有 ${fmtNum(items.length - max)} 個字義，可直接用下方按鈕練習全部。</p>` : ''}`;
  }
  /* 練習按鈕：單字卡、智慧複習(含未到期加練)、測驗(可指定題型)、建立學習計畫 */
  function actions(key, ids, label, kinds = ['flashcards', 'review', 'quiz', 'plan'], { types = null, ctx: actx = null } = {}) {
    if (!ids.length) return '';
    reg(key, ids);
    const L = { flashcards: ['cards', '用單字卡練習'], review: ['refresh', '智慧複習加練'], quiz: ['target', types && types.length ? `${types.map(t => TYPE_BY_KEY[t] ? TYPE_BY_KEY[t].short : t).join('、')}測驗` : '弱點測驗'], plan: ['calendar', '建立學習計畫'] };
    return `<div class="an-acts">${kinds.map(k => `<button type="button" class="btn sm${k === kinds[0] ? ' primary' : ''}" data-an-go="${k}" data-an-ids="${esc(key)}" data-an-label="${esc(label)}"${types ? ` data-an-types="${esc(types.join(','))}"` : ''}${actx ? ` data-an-ctx="${esc(actx)}"` : ''}>${icon(L[k][0])}${esc(L[k][1])}</button>`).join('')}</div>`;
  }

  /* ------------------------------ 共用計算(依資料版本快取) ------------------------------ */
  const globalScope = () => E.scope({});
  function srsInfo(c, scope = c.scope, r = c.r) {
    return E.memoize(`srs:${c.fk}:${r.from}-${r.to}:${scope === c.scope ? 'f' : 'g'}`, () => M.srsAnalysis(srs.allStates(), c.f, r, scope, c.now, { logs: srs.getLogs() }));
  }
  function diagAll(c, scope = c.scope) {
    return E.memoize(`diag:${scope === c.scope ? c.fk : 'g'}`, () => diagnose({ dims, level, facts: c.f, scope, now: c.now, notes: qstore.getNotes(), state: sid => srs.getState(sid), typeLabel }));
  }
  function quizInfo(c) {
    return E.memoize(`quiz:${c.fk}:${c.rk}`, () => M.quizAnalysis(c.f, dims, c.r, c.scope, { types: c.types, notes: qstore.getNotes(), attempts: qstore.allAttempts() }));
  }
  function errInfo(c) { return E.memoize(`err:${c.fk}`, () => M.errorImprovement(c.f, c.scope, qstore.getNotes(), { types: c.types })); }
  function polyInfo(c) {
    return E.memoize(`poly:${c.fk}:${rareInfo ? rareInfo.v : 0}`, () => M.polysemy(dims, level, c.f, c.scope, { rare: rareInfo, types: c.types }));
  }
  function planInfo(plan, now) {
    const st = planner.statusOf(plan, now);
    const days = P.daysFor(plan.id);
    let tgt = 0, got = 0, studyDays = 0;
    days.forEach(d => { if (d.type !== 'study' && d.type !== 'final') return; const t = d.tasks.reduce((n, x) => n + x.target, 0); if (!t) return; studyDays++; tgt += t; got += d.tasks.reduce((n, x) => n + Math.min(x.done, x.target), 0); });
    return { plan, st, days, taskTarget: tgt, taskDone: got, taskRate: tgt ? got / tgt : null, taskDays: studyDays };
  }
  function adviceFor() { return SUM.globalAdvice(Date.now()); }
  function adviceHTML(c) {
    const list = adviceFor();
    if (!list.length) return '';
    const btn = a => {
      const m = {
        review: ['#/review', '開始智慧複習'], plan: ['#/planner', '查看學習計畫'], 'flashcards-new': ['#/flashcards', '開啟單字卡'], library: ['#/library', '前往字庫'],
        'diag-mismatch': ['#/analytics?tab=diag', '查看弱點診斷'],
      }[a.action];
      if (m) return `<a class="btn sm" href="${m[0]}">${esc(m[1])}</a>`;
      if (a.action === 'review-leech') return `<button type="button" class="btn sm" data-an-advice="review-leech">複習反覆忘記的字義</button>`;
      if (a.action === 'quiz-poly') return `<button type="button" class="btn sm" data-an-advice="quiz-poly">多義字辨識測驗</button>`;
      if (a.action.startsWith('flashcards-')) return `<button type="button" class="btn sm" data-an-advice="${esc(a.action)}">用單字卡練習</button>`;
      return '';
    };
    return `<section class="card an-advice" aria-labelledby="an-adv-h"><h2 class="an-advice-h" id="an-adv-h">${icon('info')}給妳的學習建議</h2>
      <ul>${list.map(a => `<li data-advice="${esc(a.key)}"><p>${esc(a.text)}</p>${btn(a)}</li>`).join('')}</ul>
      <details class="an-details"><summary>建議是怎麼產生的？</summary><p class="an-note">只依妳的紀錄與固定規則產生，不使用 AI 或任何外部服務；資料不足時不會推論。</p><ul class="an-rules">${ADVICE_LIST.map(x => `<li>${esc(x.rule)}</li>`).join('')}</ul></details>
    </section>`;
  }

  /* ------------------------------ 總覽 ------------------------------ */
  function levelDonut(S, title, attrsFn) {
    const segs = S.dist.map((n, lv) => ({ key: lv, label: C.LEVEL_NAMES[lv], value: n, cls: LEVEL_CLS[lv] }));
    return `<div class="an-donut-wrap">${C.donut({ segs, center: { value: pct(S.masteryRate, 1), label: '字義掌握率' }, title, attrs: s => attrsFn(s.key) })}
      ${C.legend(segs.map(s => ({ label: s.label, value: fmtNum(s.value), extra: pct(S.senses ? s.value / S.senses : null, 1), cls: s.cls, btn: s.value > 0, lv: s.key })), { attrs: it => attrsFn(it.lv) })}</div>`;
  }
  const catAttr = cat => `data-an-cat="${esc(JSON.stringify(cat))}"`;
  function tabOverview(c) {
    const S = c.S, A = c.ACT;
    const f = c.f;
    if (!S.learnedSenses && !f.fc.length && !f.srs.length && !f.quiz.length) {
      return `${adviceHTML(c)}<div class="card an-start">${icon('chart', 'placeholder-icon')}<h2>還沒有學習紀錄</h2>
        <p>開始使用單字卡、智慧複習、自我測驗，或在字庫標記熟悉度後，這裡就會出現妳的學習分析。</p>
        <div class="placeholder-actions"><a class="btn primary" href="#/flashcards">${icon('cards')}開始單字卡</a><a class="btn" href="#/library">${icon('book')}瀏覽字庫</a><a class="btn" href="#/planner">${icon('calendar')}建立學習計畫</a></div>
        <p class="an-muted">字庫共有 ${fmtNum(dims.entries.size)} 個詞條、${fmtNum(dims.list.length)} 個字義。</p></div>`;
    }
    const ALL = E.memoize(`ALL:${c.fk}`, () => M.activitySummary(f, resolveRange({ key: 'all' }, c.now, f.firstDay), c.scope, { types: c.types }));
    const err = errInfo(c);
    const pp = P.primaryPlan();
    const pi = pp ? planInfo(pp, c.now) : null;
    const st = `<div class="stats an-kpis">
        ${kpi('詞條(唯一)', `${fmtNum(S.learnedEntries)}${unit(`/ ${fmtNum(S.entries)} 已學習`)}`, `已熟練 ${fmtNum(S.masteredEntries)}・尚未學習 ${fmtNum(S.unlearnedEntries)}`, 'data-an-kpi="entries"')}
        ${kpi('字義(個別)', `${fmtNum(S.learnedSenses)}${unit(`/ ${fmtNum(S.senses)} 已學習`)}`, `已熟練 ${fmtNum(S.masteredSenses)}・尚未學習 ${fmtNum(S.unlearnedSenses)}`, 'data-an-kpi="senses"')}
        ${kpi('整體字義掌握率', pct(S.masteryRate, 1), `已熟練 ${fmtNum(S.masteredSenses)} ÷ 字義 ${fmtNum(S.senses)}`, 'data-an-kpi="mastery"')}
        ${kpi('一般字義掌握率', pct(S.originalRate, 1), `熟字僻義掌握率 ${pct(S.extendedRate, 1)}`, 'data-an-kpi="kind"')}
        ${kpi('錯題改善率', err.total ? pct(err.rate, 0) : '—', err.total ? `${fmtNum(err.retested + err.improved)} / ${fmtNum(err.total)} 個曾答錯的字義` : '還沒有答錯的紀錄', 'data-an-kpi="errors"')}
        ${kpi('學習計畫完成率', pi ? pct(pi.st.counts.total ? pi.st.counts.roundDone / pi.st.counts.total : null, 0) : '—', pi ? `「${esc(pp.name)}」第一輪 ${fmtNum(pi.st.counts.roundDone)} / ${fmtNum(pi.st.counts.total)}${pi.taskRate != null ? `・每日任務 ${pct(pi.taskRate, 0)}` : ''}` : '<a href="#/planner">還沒有進行中的計畫</a>', 'data-an-kpi="plan"')}
      </div>`;
    const lv = levelDonut(S, '熟悉度分布', l => catAttr({ levels: [l] }));
    const per = `<div class="stats an-kpis">
        ${kpi('有效學習時間', minText(A.timeMs), `單字卡 ${minText(A.timeBySrc.fc)}・複習 ${minText(A.timeBySrc.srs)}・測驗 ${minText(A.timeBySrc.quiz)}`, 'data-an-kpi="time"')}
        ${kpi('學習天數', `${fmtNum(A.studyDays)}${unit('天')}`, `期間共 ${fmtNum(c.r.days)} 天`, 'data-an-kpi="days"')}
        ${kpi('新學字義', `${fmtNum(A.newSenses)}${unit('個')}`, '第一次學習發生在期間內', 'data-an-kpi="new"')}
        ${kpi('單字卡評價', `${fmtNum(A.fc.events)}${unit('次')}`, `${fmtNum(A.fc.senses)} 個不同字義`, 'data-an-kpi="fc"')}
        ${kpi('智慧複習', `${fmtNum(A.srs.events)}${unit('次')}`, `${fmtNum(A.srs.senses)} 個字義${A.srs.practice ? `・加練 ${fmtNum(A.srs.practice)} 次` : ''}`, 'data-an-kpi="srs"')}
        ${kpi('測驗題數', `${fmtNum(A.quiz.questions)}${unit('題')}`, `${fmtNum(A.quiz.results)} 筆作答結果`, 'data-an-kpi="quiz"')}
        ${kpi('測驗平均正確率', A.quiz.results ? pct(A.quiz.accuracy, 1) : '—', A.quiz.results ? sample(A.quiz.results) : '期間內沒有作答', 'data-an-kpi="acc"')}
        ${kpi('學習事件', `${fmtNum(A.events)}${unit('次')}`, '單字卡＋智慧複習＋測驗作答', 'data-an-kpi="events"')}
      </div>`;
    const cum = `<p class="an-cum">累計(全部紀錄)：有效學習時間 ${minText(ALL.timeMs)}・學習 ${fmtNum(ALL.studyDays)} 天・單字卡 ${fmtNum(ALL.fc.events)} 次・智慧複習 ${fmtNum(ALL.srs.events)} 次・測驗 ${fmtNum(ALL.quiz.questions)} 題${ALL.quiz.results ? `(正確率 ${pct(ALL.quiz.accuracy, 1)}，${nText(ALL.quiz.results)})` : ''}</p>`;
    const tr = M.trend(f, c.r, c.gran, c.scope, { types: c.types });
    const mini = C.figure({ title: `${GRAN_LABEL[c.gran]}學習事件`, chart: C.columns({ buckets: tr.map(b => ({ label: b.label, full: b.from === b.to ? fmtDayWeek(b.from) : `${fmtDay(b.from)}～${fmtDay(b.to)}`, values: [b.fc, b.srs, b.quizN] })), series: SERIES, w: width, h: 160, unit: ' 次', title: '學習事件' }),
      legendHTML: C.legend(SERIES.map(s => ({ label: s.label, cls: s.cls }))), actions: `<a class="btn sm ghost" href="#/analytics?tab=trends">更多趨勢</a>` });
    return `${adviceHTML(c)}
      ${sec('目前的學習狀態', st + `<div class="an-grid2"><div class="card an-card">${lv}</div><div class="card an-card">${progressBlock(S)}</div></div>`, { tag: stateTag() })}
      ${sec('期間活動', per + cum + mini, { tag: periodTag(c), note: '有效學習時間：每筆作答最多計入 2 分鐘，重疊的時間(例如同時開兩個分頁)只算一次。學習事件＝單字卡評價＋智慧複習評價＋測驗作答筆數；累計複習次數只算智慧複習的正式評價。' })}
      ${definitionsHTML()}`;
  }
  function progressBlock(S) {
    const row = (label, n, d, cls, cat) => `<div class="an-prog"><div class="an-prog-top"><span>${esc(label)}${cat ? ` <button type="button" class="an-link" ${catAttr(cat)} aria-label="${esc(`查看${label}`)}">查看</button>` : ''}</span><b>${fmtNum(n)} / ${fmtNum(d)}</b><span class="an-muted">${pct(d ? n / d : null, 1)}</span></div>${C.meter(d ? n / d : 0, { cls, label: `${label} ${pct(d ? n / d : null, 1)}` })}</div>`;
    return `<h3 class="an-subh">進度條</h3>
      ${row('已學習字義', S.learnedSenses, S.senses, 'an-l3', { levels: [1, 2, 3, 4] })}
      ${row('已熟練字義', S.masteredSenses, S.senses, 'an-l4', { levels: [4] })}
      ${row('一般字義已熟練', S.kind.original.mastered, S.kind.original.n, 'an-l4', { kinds: ['original'], levels: [4] })}
      ${row('熟字僻義已熟練', S.kind.extended.mastered, S.kind.extended.n, 'an-l4', { kinds: ['extended'], levels: [4] })}
      ${row('已學習詞條', S.learnedEntries, S.entries, 'an-l3', null)}
      ${row('已熟練詞條(全部字義都已熟練)', S.masteredEntries, S.entries, 'an-l4', null)}`;
  }
  function definitionsHTML() {
    return `<details class="an-details an-defs"><summary>統計定義與分母</summary><ul class="an-rules">
      <li><b>已學習字義</b>：熟悉度為「不熟悉」以上(1～4)的字義；只瀏覽、未評價或未標記不算。</li>
      <li><b>已熟練字義</b>：熟悉度為「已熟練」(4)的字義。<b>字義掌握率</b>＝已熟練字義 ÷ 範圍內字義數。</li>
      <li><b>一般字義／熟字僻義掌握率</b>：分母分別為範圍內的一般字義數、熟字僻義數。</li>
      <li><b>詞條</b>：同一個詞條只算一次。<b>已學習詞條</b>＝範圍內至少一個字義已學習；<b>已熟練詞條</b>＝範圍內全部字義都已熟練。</li>
      <li><b>尚未掌握</b>：熟悉度為尚未學習、不熟悉或模糊印象(0～2)。</li>
      <li><b>測驗正確率</b>＝答對筆數 ÷ 作答結果筆數(未作答計入分母；配對題每組算一筆)。與單字卡自評、FSRS 預估保持率不同，三者分開呈現。</li>
      <li><b>錯題改善率</b>＝最近一次重測已答對或已標記改善的字義 ÷ 曾經答錯(含未作答)的字義。</li>
      <li><b>學習天數</b>：有單字卡、智慧複習、測驗或熟悉度標記紀錄的日子(臺灣時間)；沒有紀錄的日子是休息日，不代表任何缺失。</li>
      <li>完整公式見網站文件 docs/ANALYTICS-METRICS.md。</li></ul></details>`;
  }

  /* ------------------------------ 熟悉度 ------------------------------ */
  function snapAtFn(c) {
    const cache = new Map();
    return day => { const sn = E.snapshotAt(day); return sn ? M.snapshotDist(sn, dims, c.scope, cache) : null; };
  }
  function tabLevels(c) {
    const S = c.S;
    const rate = r => `<b>${pct(r.masteryRate, 1)}</b><span class="an-muted">掌握率</span>`;
    const kindRows = M.groupState(dims, level, c.scope, d => d.kind, ['original', 'extended']).map(r => ({ ...r, label: KIND_LABEL[r.key], total: r.senses }));
    const yearRows = M.groupState(dims, level, c.scope, d => d.year, data.years).map(r => ({ ...r, label: `Level ${r.key}`, total: r.senses }));
    const partRows = M.groupState(dims, level, c.scope, d => d.part, data.parts.map(p => p.code)).map(r => ({ ...r, label: partLabel(r.key), total: r.senses }));
    const posRows = M.groupState(dims, level, c.scope, d => d.pos, POS_CATS.map(p => p.key)).map(r => ({ ...r, label: POS_LABEL[r.key], total: r.senses }));
    const tableOf = (rows, head) => C.table([head, ...C.LEVEL_NAMES, '字義數', '掌握率'], rows.filter(r => r.senses).map(r => [esc(r.label), ...r.dist.map(n => fmtNum(n)), fmtNum(r.senses), pct(r.masteryRate, 1)]));
    const block = (title, rows, key, head) => C.figure({ title, chart: C.stackRows(rows.filter(r => r.senses), { segAttrs: (r, lv) => catAttr({ [key]: [r.key], levels: [lv] }), right: rate }), legendHTML: C.legend(C.LEVEL_NAMES.map((l, i) => ({ label: l, cls: LEVEL_CLS[i] }))), tableHTML: tableOf(rows, head) });
    const entryRow = { key: 'entries', label: '詞條(以最低字義計)', dist: S.entryDist, total: S.entries };
    /* 熟悉度變化：每日快照 */
    const first = E.firstSnapshotDay();
    const gran = c.gran;
    const bs = buckets(c.r, gran);
    const snapAt = snapAtFn(c);
    const hist = bs.map(b => ({ b, dist: b.to >= (first == null ? Infinity : first) ? snapAt(b.to) : null }));
    const anyHist = hist.some(x => x.dist);
    const tr = M.trend(c.f, c.r, gran, c.scope, { types: c.types });
    const up = tr.reduce((n, b) => n + b.up, 0), down = tr.reduce((n, b) => n + b.down, 0);
    const histFig = anyHist ? C.figure({
      title: `已學習字義的熟悉度變化(${GRAN_LABEL[gran]}，該時段最後一天的分布；尚未學習的數量見表格)`,
      note: first != null && first > c.r.from ? `每日熟悉度從 ${esc(fmtDay(first))} 開始記錄；之前的日子沒有保存熟悉度，顯示為空白(資料不足)，不會推算或虛構。` : '依每天結束時記錄的熟悉度；當天沒有使用網站時沿用前一次的紀錄。',
      chart: C.columns({ buckets: hist.map(x => ({ label: x.b.label, full: x.b.from === x.b.to ? fmtDayWeek(x.b.from) : `${fmtDay(x.b.from)}～${fmtDay(x.b.to)}`, values: x.dist ? x.dist.slice(1) : [0, 0, 0, 0], extra: x.dist ? `尚未學習：${fmtNum(x.dist[0])}` : '資料不足(這段期間還沒有每日熟悉度紀錄)' })), series: C.LEVEL_NAMES.slice(1).map((l, i) => ({ label: l, cls: LEVEL_CLS[i + 1] })), w: width, h: 200, unit: ' 個', title: '熟悉度變化(已學習的字義)' }),
      legendHTML: C.legend(C.LEVEL_NAMES.slice(1).map((l, i) => ({ label: l, cls: LEVEL_CLS[i + 1] }))),
      tableHTML: C.table(['時段', ...C.LEVEL_NAMES], hist.map(x => [esc(x.b.label), ...(x.dist ? x.dist.map(fmtNum) : ['資料不足', '', '', '', ''])])),
    }) : C.empty(`熟悉度的歷史變化需要每日紀錄。Phase 7 之前的版本沒有保存每天的熟悉度，因此${first == null ? '目前還沒有紀錄；從今天起學習或標記熟悉度後就會開始記錄' : `從 ${esc(fmtDay(first))} 起才有紀錄，所選期間之前的資料不足`}，不會推算或虛構。`);
    return `${sec('熟悉度分布', `<div class="an-grid2"><div class="card an-card">${levelDonut(S, '熟悉度分布', l => catAttr({ levels: [l] }))}</div><div class="card an-card">${progressBlock(S)}</div></div>`, { tag: stateTag(), note: '點選圖表中的任一分類(或「查看」)，可以直接在字庫查看、用單字卡練習或測驗這些字義。熟悉度只來自妳的評價與標記；瀏覽不會改變熟悉度。' })}
      ${sec('各分類的熟悉度', [
        block('一般字義與熟字僻義', kindRows, 'kinds', '字義類型'),
        C.figure({ title: '詞條熟悉度(詞條以範圍內最低的字義熟悉度計)', chart: C.stackRows([entryRow], { right: () => `<b>${fmtNum(S.masteredEntries)}</b><span class="an-muted">全部熟練</span>` }), tableHTML: C.table(['詞條', ...C.LEVEL_NAMES, '詞條數'], [['詞條', ...S.entryDist.map(fmtNum), fmtNum(S.entries)]]) }),
        block('各級別', yearRows, 'years', '級別'),
        block('各大題', partRows, 'parts', '大題'),
        block('各詞性', posRows, 'pos', '詞性'),
      ].join(''), { tag: stateTag(), note: '每個詞條只屬於一個官方級別 (Level 1～6)，因此各級別字義數相加等於全部可學習字義。' })}
      ${sec('熟悉度變化', histFig + `<p class="an-note">期間內單字卡與智慧複習的評價讓熟悉度上升 <b>${fmtNum(up)}</b> 次、下降 <b>${fmtNum(down)}</b> 次(依作答紀錄的評價前後熟悉度)。在字庫手動標記的變化沒有逐筆紀錄，只反映在每日熟悉度中。</p>`, { tag: periodTag(c) })}`;
  }

  /* ------------------------------ 各級別 ------------------------------ */
  function tabYears(c) {
    const QI = quizInfo(c);
    const yr = M.groupState(dims, level, c.scope, d => d.year, data.years);
    const pr = M.groupState(dims, level, c.scope, d => d.part, data.parts.map(p => p.code));
    const posr = M.groupState(dims, level, c.scope, d => d.pos, POS_CATS.map(p => p.key));
    /* 各級別最常答錯的字義(期間內) */
    const topWrongBy = keyOf => {
      const m = new Map();
      c.f.quiz.forEach(ev => {
        if (ev.correct || ev.day < c.r.from || ev.day > c.r.to || !c.scope.has(ev.sid) || (c.types.length && !c.types.includes(ev.type))) return;
        const d = dims.byId.get(ev.sid); if (!d) return;
        const k = keyOf(d);
        let x = m.get(k); if (!x) { x = new Map(); m.set(k, x); }
        x.set(ev.sid, (x.get(ev.sid) || 0) + 1);
      });
      const out = new Map();
      m.forEach((x, k) => { const best = [...x.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]; out.set(k, best); });
      return out;
    };
    const twY = topWrongBy(d => d.year), twP = topWrongBy(d => d.part);
    const acc = (m, k) => { const x = m.get(k); return x ? `${pct(x.accuracy, 0)}<span class="an-muted">${nText(x.n)}</span>` : '<span class="an-muted">—</span>'; };
    const tw = (m, k) => { const x = m.get(k); if (!x) return '<span class="an-muted">—</span>'; const w = word(x[0]); return w ? `<button type="button" class="an-word" data-an-word="${esc(w.headword || w.word)}" lang="en">${esc(w.word)}</button><span class="an-muted">${esc(w.gloss)}・錯 ${x[1]} 次</span>` : '—'; };
    const cell = (n, cat) => `<button type="button" class="an-link num" ${catAttr(cat)}>${fmtNum(n)}</button>`;
    const yearTable = C.table(['級別', '詞條', '字義', '已學習', '已熟練', '尚未掌握', '一般字義掌握率', '熟字僻義掌握率', '測驗正確率', '最常答錯'], yr.filter(r => r.senses).map(r => [
      `Level ${r.key}`, fmtNum(r.entries), cell(r.senses, { years: [r.key] }), cell(r.learned, { years: [r.key], levels: [1, 2, 3, 4] }), cell(r.mastered, { years: [r.key], levels: [4] }), cell(r.notYet, { years: [r.key], levels: [0, 1, 2] }),
      pct(r.originalRate, 1), pct(r.extendedRate, 1), acc(QI.by.year, r.key), tw(twY, r.key),
    ]), { cls: 'an-wide' });
    const ws = [...new Set(dims.list.filter(d => c.scope.mask[d.i]).map(d => d.eid))].length;
    const yearsSum = yr.reduce((n, r) => n + r.entries, 0);
    const cmp = C.figure({
      title: '跨級別比較：一般字義與熟字僻義掌握率',
      chart: C.columns({ buckets: yr.filter(r => r.senses).map(r => ({ label: `L${r.key}`, full: `Level ${r.key}`, values: [r.originalRate || 0, r.extendedRate || 0], extra: `已學習 ${fmtNum(r.learned)} / ${fmtNum(r.senses)} 個字義` })), series: [{ label: '一般字義掌握率', cls: 'an-s1' }, { label: '熟字僻義掌握率', cls: 'an-s2' }], grouped: true, w: width, h: 200, fmt: v => pct(v, 0), yMax: niceRate(yr.map(r => Math.max(r.originalRate || 0, r.extendedRate || 0))), title: '跨年度比較' }),
      legendHTML: C.legend([{ label: '一般字義掌握率', cls: 'an-s1' }, { label: '熟字僻義掌握率', cls: 'an-s2' }]),
      tableHTML: C.table(['級別', '一般字義掌握率', '熟字僻義掌握率', '已學習比例'], yr.filter(r => r.senses).map(r => [`Level ${r.key}`, pct(r.originalRate, 1), pct(r.extendedRate, 1), pct(r.senses ? r.learned / r.senses : null, 1)])),
    });
    const partTable = C.table(['大題', '詞條', '字義', '已學習', '已熟練', '尚未掌握', '掌握率', '測驗正確率', '最常答錯'], pr.filter(r => r.senses).map(r => [esc(partLabel(r.key)), fmtNum(r.entries), cell(r.senses, { parts: [r.key] }), cell(r.learned, { parts: [r.key], levels: [1, 2, 3, 4] }), cell(r.mastered, { parts: [r.key], levels: [4] }), cell(r.notYet, { parts: [r.key], levels: [0, 1, 2] }), pct(r.masteryRate, 1), acc(QI.by.part, r.key), tw(twP, r.key)]), { cls: 'an-wide' });
    const posTable = C.table(['詞性', '字義', '已學習', '已熟練', '尚未掌握', '掌握率', '測驗正確率'], posr.filter(r => r.senses).map(r => [esc(POS_LABEL[r.key]), cell(r.senses, { pos: [r.key] }), cell(r.learned, { pos: [r.key], levels: [1, 2, 3, 4] }), cell(r.mastered, { pos: [r.key], levels: [4] }), cell(r.notYet, { pos: [r.key], levels: [0, 1, 2] }), pct(r.masteryRate, 1), acc(QI.by.pos, r.key)]), { cls: 'an-wide' });
    return `${sec('Level 1～6 各級別', yearTable + `<p class="an-note">每個詞條只屬於一個官方級別 (各級別詞條數加總 ${fmtNum(yearsSum)}，目前範圍 ${fmtNum(ws)} 個)，只計算已核准字義。測驗正確率與最常答錯只計算${esc(rangeText(c.r))}的作答；點數字可查看或練習這些字義。</p>` + cmp, { tag: stateTag() })}
      ${data.parts.length ? sec('六大題型', partTable, { note: '詞彙題、綜合測驗、文意選填、篇章結構、閱讀測驗、混合題依字義在學測中的出處分類。' }) : ''}
      ${sec('詞性', posTable, { note: '「多詞性」是同一個字義同時標示兩種以上詞性；「片語」包含片語、慣用語與句型。' })}`;
  }
  function niceRate(vals) { const m = Math.max(0, ...vals); return m <= 0 ? 1 : Math.min(1, Math.ceil(m * 10 + 0.0001) / 10); }

  /* ------------------------------ 多義字 ------------------------------ */
  function tabPoly(c) {
    if (!rareInfo) loadRare();
    const PI = polyInfo(c);
    const g = PI.groups;
    const grpRow = (label, x, note) => [esc(label), fmtNum(x.entries), fmtNum(x.senses), fmtNum(x.learned), fmtNum(x.mastered), fmtNum(x.weak), pct(x.masteryRate, 1), pct(x.learnedMastery, 1), note ? `<span class="an-muted">${esc(note)}</span>` : ''];
    const groups = C.table(['類別', '詞條', '字義', '已學習', '已熟練', '不熟／模糊', '掌握率', '已學習中熟練比例', '說明'], [
      grpRow('多義字(3 個以上字義)', g.multi, '與字庫篩選、智慧複習清單相同'),
      grpRow('多詞性詞條', g.multiPos, '同一詞條有兩種以上詞性'),
      grpRow('其他(2 個字義以上)', g.single, '不是多詞性的詞條'),
    ]);
    const k = PI.kind;
    const kindFig = C.figure({ title: '一般字義與熟字僻義', chart: C.barList([
      { label: '一般字義掌握率', value: k.original.masteryRate, n: k.original.senses, cls: 'an-s1', tip: `已熟練 ${k.original.mastered} / ${k.original.senses}` },
      { label: '熟字僻義掌握率', value: k.extended.masteryRate, n: k.extended.senses, cls: 'an-s2', tip: `已熟練 ${k.extended.mastered} / ${k.extended.senses}` },
      { label: '一般字義：已學習中熟練比例', value: k.original.learnedMastery, n: k.original.learned, cls: 'an-s1', tip: `已熟練 ${k.original.mastered} / 已學習 ${k.original.learned}` },
      { label: '延伸：已學習中熟練比例', value: k.extended.learnedMastery, n: k.extended.learned, cls: 'an-s2', tip: `已熟練 ${k.extended.mastered} / 已學習 ${k.extended.learned}` },
    ]) });
    const ent = eid => dims.entries.get(eid);
    const mixedHTML = PI.mixed.length ? `<ol class="an-words">${PI.mixed.slice(0, 20).map(x => { const e = ent(x.eid); return `<li><button type="button" class="an-word" data-an-word="${esc(e.word)}" lang="en">${esc(e.word)}</button><span class="an-why">已熟悉 ${x.strong.length} 個字義・待加強 ${x.weak.length} 個：${x.weak.slice(0, 3).map(sid => esc((word(sid) || {}).gloss || '')).join('、')}</span></li>`; }).join('')}</ol>${PI.mixed.length > 20 ? `<p class="an-muted">共 ${fmtNum(PI.mixed.length)} 個詞條。</p>` : ''}` : '<p class="an-muted">目前沒有「部分字義已熟悉、其他字義仍不熟」的詞條。</p>';
    const mixedIds = PI.mixed.flatMap(x => x.weak);
    const repIds = PI.repeatedWeak.flatMap(x => x.weak);
    const rare = PI.rare;
    const rareHTML = !rareInfo ? '<p class="an-muted">正在讀取題庫審查狀態…</p>'
      : rareInfo.failed ? '<p>目前無法讀取題庫的審查狀態，暫不提供熟字僻義統計。熟字僻義不等於熟字僻義。</p>'
      : rare && rare.approved.length ? `<p>已通過教師審查的熟字僻義：${fmtNum(rare.stats.senses)} 個字義，掌握率 ${pct(rare.stats.masteryRate, 1)}(已熟練 ${fmtNum(rare.stats.mastered)})。另有 ${fmtNum(rare.pending)} 題待審查，暫不列入。</p>`
      : `<p>熟字僻義題庫目前有 <b>${fmtNum(rare ? rare.pending : 0)}</b> 題尚待教師審查，還沒有可靠的分類依據，因此暫不提供熟字僻義統計。熟字僻義不等於熟字僻義，不會把所有熟字僻義當成熟字僻義。</p>`;
    const practice = PI.practice;
    return `${sec('多義字掌握情形', groups + kindFig, { tag: stateTag(), note: '同一個詞條的不同字義各自記錄熟悉度；「已學習中熟練比例」只看已經學過的字義，比較原題與熟字僻義時較公平。' })}
      ${sec('部分字義已熟悉、其他字義仍不熟的詞條', mixedHTML + actions('poly:mixed', mixedIds, '多義字：待加強字義'), { note: '同一個詞條中，有字義已達「大致熟悉」以上，但其他字義仍是「不熟悉」或「模糊印象」。' })}
      ${sec('歷屆重複出現但尚未掌握', PI.repeatedWeak.length ? `<ol class="an-words">${PI.repeatedWeak.slice(0, 20).map(x => { const e = ent(x.eid); return `<li><button type="button" class="an-word" data-an-word="${esc(e.word)}" lang="en">${esc(e.word)}</button><span class="an-why">出現在 ${e.years} 個學測學年度・尚未掌握 ${x.weak.length} 個字義(未學習 ${x.unlearned})</span></li>`; }).join('')}</ol>${PI.repeatedWeak.length > 20 ? `<p class="an-muted">共 ${fmtNum(PI.repeatedWeak.length)} 個詞條。</p>` : ''}` + actions('poly:rep', repIds, '歷屆高頻待加強') : '<p class="an-muted">歷屆重複出現的詞條都已掌握，或目前篩選範圍內沒有這類詞條。</p>', { note: `詞條出現在 ${HIGH_FREQ_YEARS} 個以上學測學年度 (歷屆學測對照，111～115)，且有字義熟悉度仍在「模糊印象」以下。` })}
      ${sec('多義字的測驗錯誤', senseList(PI.polyWrong, { detail: x => `答錯 ${x.n} 次・${x.types.map(typeLabel).join('、')}` }) + actions('poly:wrong', PI.polyWrong.map(x => x.sid), '多義字測驗錯誤', ['quiz', 'flashcards', 'plan'], { types: ['polysemy'] }), { note: '多義字辨識題、熟字僻義題答錯，或答錯時選了同一個字的其他字義(全部作答紀錄)。' })}
      ${sec('熟字僻義', rareHTML)}
      ${sec('一鍵建立多義字練習清單', `<p>把上面「待加強的字義」與「多義字測驗錯誤」合併成一份清單(${fmtNum(practice.length)} 個字義，不重複)，存到「我的單字本 → 複習清單」，之後可以用單字卡、測驗或學習計畫練習。</p>
        <div class="an-acts"><button type="button" class="btn primary" data-an-polylist ${practice.length ? '' : 'disabled'}>${icon('list')}建立多義字練習清單</button>${practice.length ? actions('poly:practice', practice, '多義字練習清單', ['flashcards', 'quiz']).replace('<div class="an-acts">', '').replace(/<\/div>$/, '') : ''}</div>`)}`;
  }
  function loadRare() {
    bank.loadBase().then(() => {
      const pend = new Set(), ap = new Set();
      bank.pendingAuto().filter(x => x.type === 'rare-sense').forEach(x => {
        pend.add(x.senseId);
        if (bank.reviewOf({ questionId: x.questionId, reviewStatus: 'pending' }).status === 'approved') ap.add(x.senseId);
      });
      /* 已發布核准的熟字僻義題(Phase 8.2.1 起)建置時已列入可出題索引、不在待審清單，也要算進「已通過教師審查」 */
      dims.list.forEach(d => { if (bank.hasAuto(d.sid, 'rare-sense')) ap.add(d.sid); });
      rareInfo = { pending: pend, approved: ap, v: Date.now() };
      if (!destroyed && tab === 'poly') renderBody();
    }).catch(() => { rareInfo = { pending: new Set(), approved: new Set(), v: -1, failed: true }; if (!destroyed && tab === 'poly') renderBody(); });
  }

  /* ------------------------------ 學習趨勢與熱力圖 ------------------------------ */
  function granChips(c) {
    return `<div class="chips an-gran" role="group" aria-label="時間單位">${['auto', 'day', 'week', 'month'].map(g => `<button type="button" class="chip" data-an-gran="${g}" aria-pressed="${ui.gran === g}">${g === 'auto' ? `自動(${GRAN_LABEL[c.gran]})` : GRAN_LABEL[g]}</button>`).join('')}</div>`;
  }
  function tabTrends(c) {
    const tr = M.trend(c.f, c.r, c.gran, c.scope, { types: c.types });
    const full = b => (b.from === b.to ? fmtDayWeek(b.from) : `${fmtDay(b.from)}～${fmtDay(b.to)}`);
    const dayAttr = b => (c.gran === 'day' ? `data-an-day="${b.from}" role="button" tabindex="-1" aria-label="${esc(`${fmtDayWeek(b.from)} 的詳細紀錄`)}"` : '');
    const fig = (title, series, val, { fmt, unit: u = '', note = '', grouped = false, table } = {}) => C.figure({
      title, note,
      chart: C.columns({ buckets: tr.map(b => ({ label: b.label, full: full(b), values: val(b), attrs: dayAttr(b) })), series, w: width, h: 180, fmt, unit: u, title, click: c.gran === 'day', grouped }),
      legendHTML: series.length > 1 ? C.legend(series.map(s => ({ label: s.label, cls: s.cls }))) : '',
      tableHTML: C.table(['時段', ...(table || series.map(s => s.label))], tr.map(b => [esc(b.label), ...val(b).map(v => (fmt ? fmt(v) : fmtNum(v)))])),
    });
    const any = tr.some(b => b.fc || b.srs || b.quizN || b.timeMs || b.newSenses || b.practice);
    const accFig = C.figure({ title: `測驗正確率(${GRAN_LABEL[c.gran]})`, note: `作答少於 ${M.TREND_MIN} 筆的時段不畫正確率，避免把單次表現當成長期能力。`,
      chart: C.line({ points: tr.map(b => ({ label: b.label, full: full(b), v: b.accuracy, n: b.quizN, empty: b.quizN ? `樣本不足(n=${b.quizN})` : '沒有作答' })), w: width, h: 170, title: '測驗正確率' }),
      tableHTML: C.table(['時段', '作答筆數', '答對', '正確率'], tr.map(b => [esc(b.label), fmtNum(b.quizN), fmtNum(b.quizC), b.quizN ? pct(b.quizC / b.quizN, 1) : '—'])) });
    const body = !any ? C.empty('所選期間沒有學習紀錄。沒有紀錄的日子是休息日，不代表任何問題；可以換一個時間範圍看看。') : [
      fig('學習事件', SERIES, b => [b.fc, b.srs, b.quizN], { unit: ' 次' }),
      fig('有效學習時間', [{ label: '分鐘', cls: 'an-s1' }], b => [minNum(b.timeMs)], { fmt: v => `${Math.round(v * 10) / 10}`, unit: ' 分鐘', table: ['有效學習時間(分鐘)'] }),
      fig('新學字義', [{ label: '新學字義', cls: 'an-l3' }], b => [b.newSenses], { unit: ' 個', note: '字義第一次被評價(單字卡、智慧複習)或標記熟悉度的日子。舊版在字庫標記且沒有時間紀錄的字義不列入。' }),
      fig('單字卡與智慧複習', [{ label: '單字卡', cls: 'an-s1' }, { label: '智慧複習', cls: 'an-s2' }, { label: '考前加練', cls: 'an-l0' }], b => [b.fc, b.srs, b.practice], { unit: ' 次' }),
      fig('測驗題數', [{ label: '測驗題數', cls: 'an-s3' }], b => [b.quizQ], { unit: ' 題' }),
      accFig,
      fig('熟悉度升降(依作答紀錄)', [{ label: '上升', cls: 'an-l4' }, { label: '下降', cls: 'an-l1' }], b => [b.up, b.down], { unit: ' 次', grouped: true, note: '單字卡與智慧複習評價前後的熟悉度變化。下降是正常的學習過程(例如重新確認後調整)，不代表退步。' }),
      fig('錯題改善', [{ label: '新出現的錯題字義', cls: 'an-l1' }, { label: '重測答對的字義', cls: 'an-l4' }], b => [b.wrongNew, b.improved], { unit: ' 個', grouped: true }),
    ].join('');
    return `${sec(`${GRAN_LABEL[c.gran]}學習趨勢`, granChips(c) + body, { tag: periodTag(c), note: c.gran === 'day' ? '點選長條可查看當天的詳細紀錄。' : '' })}
      ${heatSection(c)}
      ${detailDay != null ? dayDetailHTML(c, detailDay) : ''}`;
  }
  function heatSection(c) {
    const span = ui.heat.span, metric = ui.heat.metric;
    const from = c.today - span + 1;
    const vals = E.memoize(`heat:${c.fk}:${metric}:${span}`, () => M.dailyValues(c.f, from, c.today, metric, c.scope, { types: c.types }));
    let max = 0; vals.forEach(v => { if (v > max) max = v; });
    const def = M.HEAT_METRICS.find(m => m.key === metric);
    const fmtV = v => (metric === 'time' ? `${Math.round(v)} 分鐘` : `${fmtNum(Math.round(v))} ${def.unit}`);
    const days = [];
    let active = 0;
    for (let d = from; d <= c.today; d++) {
      const v = vals.get(d) || 0;
      if (v > 0) active++;
      days.push({ day: d, key: dayKeyOfIndex(d), value: v, level: M.heatLevel(v, max), today: d === c.today,
        tip: `<b>${fmtDayWeek(d)}</b><br>${v > 0 ? `${def.label}：${fmtV(v)}` : '休息日'}`, aria: `${fmtDayWeek(d)}，${v > 0 ? `${def.label} ${fmtV(v)}` : '休息日'}` });
    }
    const chart = C.heatmap({ w: width - 4, days, weekdayOf: d => (weekdayOf(d) + 6) % 7, monthLabel: d => `${Number(dayKeyOfIndex(d).slice(5, 7))}月`, title: `${def.label}熱力圖` });
    const steps = [0, 0.25, 0.5, 0.75, 1].map((x, i) => (i === 0 ? '0' : fmtV(max * x)));
    const top = [...vals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7);
    return sec('學習熱力圖', `<div class="an-heat-ctl">
        <label>統計依據 <select class="select sm" data-an-heat="metric">${M.HEAT_METRICS.map(m => `<option value="${m.key}" ${m.key === metric ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label>
        <div class="chips" role="group" aria-label="熱力圖期間">${M.HEAT_SPANS.map(s => `<button type="button" class="chip" data-an-heat-span="${s.key}" aria-pressed="${s.key === span}">${esc(s.label)}</button>`).join('')}</div>
        <label>查看日期 <input type="date" class="input sm" data-an-pick-day min="${esc(dayKeyOfIndex(from))}" max="${esc(dayKeyOfIndex(c.today))}" value="${detailDay != null ? esc(dayKeyOfIndex(detailDay)) : ''}"></label>
      </div>
      <div class="card an-card an-heat-card"><div class="an-heat-scroll" data-an-heat-scroll>${chart}</div>
      <div class="an-heat-legend" aria-hidden="true"><span>少</span>${[0, 1, 2, 3, 4].map(i => `<span class="an-key an-h${i}" title="${esc(steps[i])}"></span>`).join('')}<span>多</span></div>
      <p class="an-note">最近 ${span} 天中有 ${fmtNum(active)} 天有${esc(def.label)}紀錄。顏色越深表示越多(以期間內最多的一天為基準分四級)；沒有紀錄的日子是休息日，休息也是學習節奏的一部分。學習日以臺灣時間(Asia/Taipei)計算。點選日期可查看當天紀錄。</p>
      <details class="an-details"><summary>以表格檢視(紀錄最多的 7 天)</summary>${C.table(['日期', def.label], top.map(([d, v]) => [esc(fmtDayWeek(d)), esc(fmtV(v))]))}</details></div>`, { note: '級別、詞性等篩選會套用到熱力圖；熱力圖不受上方的時間範圍影響，固定顯示到今天。' });
  }
  function dayDetailHTML(c, day) {
    const D = M.dayDetail(c.f, day, c.scope);
    const rs = (obj, rows) => rows.map(r => `${r.label} ${fmtNum(obj[r.key] || 0)}`).join('・');
    const items = [];
    items.push(`<dt>有效學習時間</dt><dd>${minText(D.timeMs)}</dd>`);
    items.push(`<dt>單字卡</dt><dd>${D.fc.events ? `${fmtNum(D.fc.events)} 次(${fmtNum(D.fc.senses.size)} 個字義)：${rs(D.fc.ratings, FC_RATING)}` : '—'}</dd>`);
    items.push(`<dt>智慧複習</dt><dd>${D.srs.events || D.srs.practice ? `${fmtNum(D.srs.events)} 次${D.srs.practice ? `＋加練 ${fmtNum(D.srs.practice)} 次` : ''}：${rs(D.srs.ratings, RATING_ROWS.map(r => ({ ...r, label: r.label.split('｜')[0] })))}` : '—'}</dd>`);
    items.push(`<dt>自我測驗</dt><dd>${D.quiz.results ? `${fmtNum(D.quiz.questions.size)} 題、${fmtNum(D.quiz.results)} 筆作答，答對 ${fmtNum(D.quiz.correct)}(${pct(D.quiz.correct / D.quiz.results, 0)})` : '—'}</dd>`);
    items.push(`<dt>新學字義</dt><dd>${D.newSids.length ? `${fmtNum(D.newSids.length)} 個` : '—'}</dd>`);
    if (D.marks) items.push(`<dt>標記熟悉度</dt><dd>${fmtNum(D.marks)} 個字義</dd>`);
    const none = !D.timeMs && !D.fc.events && !D.srs.events && !D.srs.practice && !D.quiz.results && !D.newSids.length && !D.marks;
    return `<section class="section an-sec an-day" id="an-day" tabindex="-1" aria-labelledby="an-day-h"><div class="section-head"><h2 class="section-title" id="an-day-h">${esc(fmtDay(day))}(${esc(fmtDayWeek(day).split('(')[1].replace(')', ''))})的紀錄</h2><button type="button" class="btn sm ghost" data-an-day-close>${icon('x')}關閉</button></div>
      <div class="card an-card">${none ? '<p>這天是休息日，沒有學習紀錄。</p>' : `<dl class="kv">${items.join('')}</dl>
        ${D.newSids.length ? `<h3 class="an-subh">新學字義</h3>${senseList(D.newSids, { max: 12 })}` : ''}
        ${D.quiz.wrongSids.size ? `<h3 class="an-subh">答錯的字義</h3>${senseList([...D.quiz.wrongSids], { max: 12 })}${actions('day:wrong', [...D.quiz.wrongSids], `${fmtDay(day)} 答錯的字義`, ['quiz', 'flashcards'])}` : ''}`}</div></section>`;
  }

  /* ------------------------------ 測驗表現 ------------------------------ */
  function tabQuiz(c) {
    const Q = quizInfo(c);
    const A = c.ACT;
    if (!Q.all.n) return sec('測驗表現', C.empty(`所選期間沒有測驗紀錄。<a href="#/quiz">開始自我測驗</a>後，這裡會顯示各題型、年度與詞性的正確率。`), { tag: periodTag(c) });
    const rowsOf = (m, labelOf, keys) => (keys || [...m.keys()]).filter(k => m.has(k)).map(k => { const x = m.get(k); return { key: k, label: labelOf(k), value: x.accuracy, n: x.n, tip: `答對 ${x.correct}・答錯 ${x.wrong}・未作答 ${x.unanswered}(共 ${x.n} 筆)` }; });
    const types = rowsOf(Q.by.type, typeLabel, QUIZ_TYPES.map(t => t.key).concat(['other']));
    const accFig = (title, rows, note = '') => C.figure({ title, note, chart: C.barList(rows, { minN: M.MIN_SAMPLE }), tableHTML: C.table(['分類', '正確率', '作答筆數'], rows.map(r => [esc(r.label), pct(r.value, 1), fmtNum(r.n)])) });
    const scores = Q.scores;
    const scoreFig = scores.length ? C.figure({ title: '最近測驗分數趨勢', note: '每份測驗依目前篩選範圍內的作答重新計算正確率(最近 20 份)。',
      chart: C.line({ points: scores.map((s, i) => ({ label: `${i + 1}`, full: `${fmtDay(dayIndex(s.at))} ${s.label || ''}`.trim(), v: s.accuracy, n: s.n })), w: width, h: 170, title: '測驗分數趨勢' }),
      tableHTML: C.table(['#', '日期', '測驗', '正確率', '作答筆數'], scores.map((s, i) => [String(i + 1), esc(fmtDay(dayIndex(s.at))), esc(s.label || (s.style === 'exam' ? '測驗模式' : '練習模式')), pct(s.accuracy, 1), fmtNum(s.n)])) }) : '';
    const reasons = [...Q.reasons.entries()].map(([k, v]) => ({ key: k, label: REASON_LABEL[k] || k, auto: v.auto.size, student: v.student.size })).sort((a, b) => (b.auto + b.student) - (a.auto + a.student));
    const reasonHTML = reasons.length ? C.table(['錯誤原因', '系統自動判斷(字義數)', '妳在錯題本選擇(字義數)'], reasons.map(r => [esc(r.label), fmtNum(r.auto), fmtNum(r.student)])) + '<p class="an-note">系統只能判斷拼字、詞形、詞性與多義字混淆；其他原因來自妳在錯題本的標記。同一字義可有多個原因。</p>' : '<p class="an-muted">期間內答錯的題目沒有可判斷的原因；可以在錯題本為錯題標記原因。</p>';
    const rt = Q.retest;
    const fc = A.fc;
    return `${sec('測驗表現', `<div class="stats an-kpis">
        ${kpi('測驗正確率', pct(Q.all.accuracy, 1), sample(Q.all.n))}
        ${kpi('作答', `${fmtNum(Q.questions)}${unit('題')}`, `${fmtNum(Q.all.n)} 筆作答結果`)}
        ${kpi('答錯比例', pct(Q.wrongRate, 1), `答錯 ${fmtNum(Q.all.wrong)} 筆`)}
        ${kpi('未作答比例', pct(Q.unansweredRate, 1), `未作答 ${fmtNum(Q.all.unanswered)} 筆`)}
        ${kpi('平均作答時間', Q.avgMs != null ? `${(Q.avgMs / 1000).toFixed(1)}${unit('秒／題')}` : '—', Q.timedQuestions ? `${fmtNum(Q.timedQuestions)} 題有計時` : '沒有計時資料')}
        ${kpi('錯題改善率', rt.total ? pct(rt.rate, 0) : '—', rt.total ? `${fmtNum(rt.retested + rt.improved)} / ${fmtNum(rt.total)} 個字義(全部紀錄)` : '還沒有錯題')}
      </div>
      <p class="an-note">測驗正確率只計算正式作答(答對 ÷ 全部作答筆數，未作答計入分母)。單字卡的自評回想(評「會」或標記已熟練的比例)是 <b>${fc.events ? pct(fc.recall, 0) : '—'}</b>${fc.events ? `(${nText(fc.events)})` : ''}，屬於自我評價，與測驗正確率分開計算。</p>`, { tag: periodTag(c) })}
      ${sec('各分類正確率', [
        accFig('各題型', types),
        accFig('一般字義與熟字僻義', rowsOf(Q.by.kind, k => KIND_LABEL[k], ['original', 'extended'])),
        accFig('各級別', rowsOf(Q.by.year, k => `Level ${k}`, data.years)),
        data.parts.length ? accFig('各大題', rowsOf(Q.by.part, partLabel, data.parts.map(p => p.code))) : '',
        accFig('各詞性', rowsOf(Q.by.pos, k => POS_LABEL[k], POS_CATS.map(p => p.key))),
      ].join(''), { note: `每列右側為作答筆數(n)。少於 ${M.MIN_SAMPLE} 筆的分類標示「樣本少」，只代表這段期間的表現，不代表長期能力。` })}
      ${scoreFig ? sec('分數趨勢', scoreFig) : ''}
      ${sec('最常答錯的 20 個字義', senseList(Q.topWrong, { detail: x => `答錯 ${x.wrong} 次／作答 ${x.n} 次・${x.types.map(typeLabel).join('、')}` }) + actions('quiz:top', Q.topWrong.map(x => x.sid), '最常答錯的字義', ['quiz', 'flashcards', 'plan']))}
      ${sec('錯誤原因分布', reasonHTML)}
      ${sec('錯題重測改善', `<div class="stats an-kpis">${kpi('曾答錯的字義', fmtNum(rt.total), '全部紀錄')}${kpi('待加強', fmtNum(rt.active), '尚未重測答對')}${kpi('重測已答對', fmtNum(rt.retested), '可在錯題本標記改善')}${kpi('已改善', fmtNum(rt.improved), '已標記改善')}</div>
        <p class="an-note">期間內的錯題重測：${Q.retestInRange.n ? `${fmtNum(Q.retestInRange.n)} 筆作答，正確率 ${pct(Q.retestInRange.accuracy, 1)}` : '沒有使用錯題重測'}。<a href="#/my?tab=errors">前往錯題本</a></p>`)}`;
  }

  /* ------------------------------ 智慧複習 ------------------------------ */
  function tabReview(c) {
    const R = srsInfo(c);
    if (!R.scheduled && !R.n) return sec('智慧複習', C.empty('還沒有智慧複習排程。<a href="#/review">開始智慧複習</a>或用單字卡學習後，這裡會顯示到期量、回想成功率與記憶穩定度。'), { tag: stateTag() });
    const next = R.next.byDay;
    const fc = C.figure({ title: '未來 30 天已排定的複習', note: '依目前排程計算；之後每次評價都會改變排程。今天到期與逾期的不在此圖中。',
      chart: C.columns({ buckets: next.map(x => ({ label: fmtDay(x.day, false), full: fmtDayWeek(x.day), values: [x.n] })), series: [{ label: '到期字義', cls: 'an-s2' }], w: width, h: 160, unit: ' 個', title: '未來 30 天的複習' }),
      tableHTML: C.table(['日期', '到期字義'], next.filter(x => x.n).map(x => [esc(fmtDayWeek(x.day)), fmtNum(x.n)])) });
    const ratingRows = RATING_ROWS.map(r => ({ label: r.label, value: R.n ? R.ratings[r.key] / R.n : null, n: R.ratings[r.key], cls: r.cls, tip: `${R.ratings[r.key]} / ${R.n} 次` }));
    const hist = (title, rows, note) => C.figure({ title, note, chart: C.columns({ buckets: rows.map(x => ({ label: x.label, full: x.label, values: [x.n] })), series: [{ label: '字義數', cls: 'an-s1' }], w: width, h: 160, unit: ' 個', title }), tableHTML: C.table(['區間', '字義數'], rows.map(x => [esc(x.label), fmtNum(x.n)])) });
    return `${sec('目前的複習狀態', `<div class="stats an-kpis">
        ${kpi('已排程字義', fmtNum(R.scheduled), `複習中 ${fmtNum(R.status.review || 0)}・學習中 ${fmtNum((R.status.learning || 0) + (R.status.relearning || 0))}`)}
        ${kpi('今天到期', fmtNum(R.dueToday), '依臺灣時間')}
        ${kpi('已逾期', fmtNum(R.overdue), '不會因跨日消失')}
        ${kpi('未來 7 天', fmtNum(R.next.d7), `14 天 ${fmtNum(R.next.d14)}・30 天 ${fmtNum(R.next.d30)}`)}
        ${kpi('反覆遺忘', fmtNum(R.leeches.length), 'Phase 4 規則')}
        ${kpi('預估記憶保持率', R.meanR != null ? pct(R.meanR, 0) : '—', R.rN ? `FSRS 預測・${nText(R.rN)}` : '還沒有長期複習的字義')}
      </div>` + fc, { tag: stateTag(), note: '依 Phase 4 的 FSRS(ts-fsrs 5.4.2)排程計算。' })}
      ${sec('評價分布與回想成功率', C.figure({ title: 'Again／Hard／Good／Easy', chart: C.barList(ratingRows, { minN: 0 }) }) + `<p class="an-note">回想成功率(Hard＋Good＋Easy ÷ 正式評價)：<b>${R.n ? pct(R.recall, 1) : '—'}</b> ${R.n ? sample(R.n) : ''}。考前加練(不改排程)另計 ${fmtNum(Object.values(R.practice).reduce((a, b) => a + b, 0))} 次，不列入回想成功率。這是妳的自我評價，與測驗正確率不同。</p>`, { tag: periodTag(c) })}
      ${sec('反覆遺忘的字義', senseList(R.leeches, { detail: x => `累計 ${x.total} 天忘記・最近 14 天 ${x.recent} 天` }) + actions('srs:leech', R.leeches.map(x => x.sid), '反覆遺忘的字義', ['review', 'flashcards', 'plan']), { note: `累計 ${M0.RULE.leechTotal} 個不同的日子忘記，或最近 ${M0.RULE.leechWindowDays} 天內有 ${M0.RULE.leechRecent} 天忘記(同一天多次只算一次)。` })}
      ${sec('記憶狀態分布', [
        hist('複習間隔分布(複習中的字義)', R.ivl, '下一次複習與上一次複習相隔的天數。'),
        hist('記憶穩定度分布', R.stab, 'FSRS 的記憶穩定度：回想機率降到 90% 需要的天數。'),
        hist('預估記憶保持率分布(複習中的字義)', R.ret, 'FSRS 依記憶穩定度與經過時間推算「此刻仍記得」的機率；這是演算法的預測，不是保證，也不是測驗正確率。'),
      ].join(''), { tag: stateTag() })}`;
  }

  /* ------------------------------ 弱點診斷 ------------------------------ */
  function tabDiag(c) {
    const list = diagAll(c);
    const total = new Set(list.filter(d => d.key !== 'highfreq' && d.key !== 'stale').flatMap(d => d.sids)).size;
    const card = d => {
      const acts = actions(`diag:${d.key}`, d.sids, `弱點：${d.title}`, d.actions, { types: d.key === 'group' ? groupTypes(d) : null });
      let body;
      if (d.key === 'group') {
        body = d.insufficient ? `<p class="an-muted">最近 ${DIAG_RULE.groupWindowDays} 天的作答少於 ${DIAG_RULE.groupMinN} 筆(目前 ${fmtNum(d.sampleN)} 筆)，樣本不足，暫不判斷。</p>`
          : d.groups.length ? C.table(['分類', '正確率', '作答筆數', '整體正確率'], d.groups.map(g => [esc(`${g.kind === 'type' ? '題型' : '詞性'}：${g.label}`), pct(g.accuracy, 1), fmtNum(g.n), pct(g.overall, 1)])) : `<p class="an-muted">樣本足夠的詞性與題型中，沒有明顯低於整體(${pct(d.overall, 0)})的分類。</p>`;
      } else if (d.key === 'highfreq' && d.insufficient) body = `<p class="an-muted">範圍內已學習 ${fmtNum(d.learnedN)} 個字義；累積 ${DIAG_RULE.highFreqMinLearned} 個以上後才會判斷。</p>`;
      else body = senseList(d.items, { max: 10, empty: '目前沒有符合這項規則的字義。' });
      return `<article class="card an-diag" data-diag="${d.key}"><header class="an-diag-head">${icon(d.icon)}<h3>${esc(d.title)}</h3><span class="badge${d.count ? ' accent' : ''}">${fmtNum(d.count)} 個字義</span></header>
        <p class="an-rule"><b>判斷規則：</b>${esc(d.rule)}</p>${body}${d.count ? acts : ''}</article>`;
    };
    return `${sec('個人弱點診斷', `<p class="an-lead">依妳的作答、複習與熟悉度紀錄，目前有 <b>${fmtNum(total)}</b> 個字義符合「反覆答錯、熟悉度與測驗不一致、再次遺忘或多義字弱勢字義」等需要加強的規則。每一項都列出判斷規則與資料依據，可以直接開始練習。</p>
      <div class="an-diags">${list.map(card).join('')}</div>`, { note: '弱點診斷不受上方時間範圍影響(每條規則有自己的觀察期間)，但會套用級別、詞性、字義類型與計畫篩選。資料不足時不會產生結論。' })}`;
  }
  function groupTypes(d) { return d.groups ? d.groups.filter(g => g.kind === 'type' && TYPE_BY_KEY[g.value] && g.value !== 'gsat-mock').map(g => g.value).slice(0, 3) : null; }

  /* ------------------------------ 學習計畫 ------------------------------ */
  function tabPlans(c) {
    const plans = P.allPlans();
    if (!plans.length) return sec('學習計畫分析', C.empty('還沒有學習計畫。<a href="#/planner?new=1">建立學習計畫</a>後，這裡會顯示完成率、預計與實際進度及計畫前後的成果比較。'));
    let sel = plans.find(p => p.id === ui.planId) || P.primaryPlan() || plans[plans.length - 1];
    const I = planInfo(sel, c.now);
    const st = I.st, cnt = st.counts;
    const span = st.sc.span;
    /* 計畫期間每天的類型(休息日、暫停日、學習日) */
    const endD = Math.min(c.today, span.e);
    const types = { study: 0, final: 0, rest: 0, paused: 0 };
    const snapByDay = new Map(I.days.map(d => [indexOfDayKey(d.day), d]));
    for (let d = span.s; d <= endD; d++) { const s = snapByDay.get(d); const t = s ? s.type : planner.dayTypeOf(sel, d); if (types[t] != null) types[t]++; }
    /* 預計 vs 實際：每日快照的第一輪完成數 */
    const ds = I.days.filter(d => indexOfDayKey(d.day) <= c.today);
    let cumTarget = null;
    const pts = ds.map(d => {
      const t = d.tasks.find(x => x.key === 'new');
      cumTarget = (cumTarget == null ? Math.max(0, d.progress.roundDone - (t ? t.done : 0)) : cumTarget) + (t ? t.target : 0);
      return { d, actual: d.progress.roundDone, planned: Math.min(cumTarget, d.progress.total || cumTarget) };
    });
    const progFig = pts.length ? C.figure({ title: '預計與實際進度(第一輪完成的字義，累計)', note: '「預計」為每日新字義目標的累計；「實際」為當天結束時的第一輪完成數。只有開啟網站的日子有紀錄，其他日子略過。',
      chart: C.columns({ buckets: pts.map(p => ({ label: fmtDay(indexOfDayKey(p.d.day), false), full: fmtDayWeek(indexOfDayKey(p.d.day)), values: [p.planned, p.actual] })), series: [{ label: '預計', cls: 'an-l0' }, { label: '實際', cls: 'an-s1' }], grouped: true, w: width, h: 180, unit: ' 個', title: '預計與實際進度' }),
      legendHTML: C.legend([{ label: '預計', cls: 'an-l0' }, { label: '實際', cls: 'an-s1' }]),
      tableHTML: C.table(['日期', '類型', '預計累計', '實際累計', '當日任務完成'], pts.map(p => { const t = p.d.tasks.reduce((n, x) => n + x.target, 0), g = p.d.tasks.reduce((n, x) => n + Math.min(x.done, x.target), 0); return [esc(fmtDayWeek(indexOfDayKey(p.d.day))), esc({ study: '學習日', final: '考前總複習', rest: '休息日', paused: '暫停', before: '開始前', after: '結束後' }[p.d.type] || p.d.type), fmtNum(p.planned), fmtNum(p.actual), t ? `${fmtNum(g)} / ${fmtNum(t)}` : '—']; })) }) : C.empty('這個計畫還沒有每日紀錄(開啟網站的日子會自動記錄)。');
    /* 學習時間分配：計畫期間、計畫範圍內字義 */
    const set = new Set(sel.senseIds);
    const startTs = st.sc.startTs, endTs = sel.completedAt || c.now;
    const tm = E.memoize(`plantime:${sel.id}:${sel.rev}`, () => M.activitySummary(c.f, { from: span.s, to: dayIndex(endTs), startTs, endTs }, { has: sid => set.has(sid), mask: null }, {}));
    const rep = (() => { try { return planReportSafe(sel, st); } catch (e) { return null; } })();
    const weakIds = rep ? rep.stillWeak : [];
    const proj = st.projection || {};
    const hist = (sel.history || []).slice().reverse();
    const HIST_LABEL = { create: '建立計畫', edit: '調整計畫', pause: '暫停', resume: '繼續', complete: '完成', archive: '封存', unarchive: '取消封存', reopen: '重新開啟', calendar: '調整日曆', 'set-end': '調整結束日', 'only-original': '只學一般字義', review: '調整複習量', quiz: '調整測驗量' };
    return `${sec('學習計畫分析', `<label class="an-plan-pick">選擇計畫 <select class="select" data-an-plan>${plans.map(p => `<option value="${esc(p.id)}" ${p.id === sel.id ? 'selected' : ''}>${esc(p.name)}(${esc({ active: '進行中', paused: '暫停中', completed: '已完成', archived: '已封存' }[p.status])})</option>`).join('')}</select></label>
      <div class="stats an-kpis">
        ${kpi('第一輪完成率', pct(cnt.total ? cnt.roundDone / cnt.total : null, 1), `${fmtNum(cnt.roundDone)} / ${fmtNum(cnt.total)} 個字義`)}
        ${kpi('真正已熟練', pct(cnt.total ? cnt.mastered / cnt.total : null, 1), `${fmtNum(cnt.mastered)} 個(大致熟悉 ${fmtNum(cnt.familiar)})`)}
        ${kpi('每日任務完成率', I.taskRate != null ? pct(I.taskRate, 1) : '—', I.taskTarget ? `${fmtNum(I.taskDone)} / ${fmtNum(I.taskTarget)}(${fmtNum(I.taskDays)} 個學習日)` : '還沒有每日任務紀錄')}
        ${kpi('預計完成日期', proj.projectedFinish != null ? esc(fmtDay(proj.projectedFinish)) : '—', `計畫結束日 ${esc(fmtDay(span.e))}${proj.projectedFinish != null ? (proj.onTrack ? '・照目前步調可以完成' : '・可以調整每日份量') : ''}`)}
        ${kpi('學習日／休息日／暫停', `${fmtNum(types.study + types.final)}${unit('天')}`, `休息日 ${fmtNum(types.rest)}・暫停 ${fmtNum(types.paused)}(至今天)`)}
        ${kpi('計畫內有效學習時間', minText(tm.timeMs), `單字卡 ${minText(tm.timeBySrc.fc)}・複習 ${minText(tm.timeBySrc.srs)}・測驗 ${minText(tm.timeBySrc.quiz)}`)}
      </div>
      <p class="an-note">「第一輪完成」是計畫範圍內已經學過(或已在本計畫練習過)一輪的字義；「真正已熟練」是熟悉度達到「已熟練」的字義，兩者的差距代表還需要複習鞏固的量。計畫只讀取學習紀錄，同一筆活動符合多個計畫時，全站統計仍只算一次。</p>
      ${progFig}`, { tag: '<span class="an-tag">' + icon('layers', 'icon-sm') + '計畫期間</span>' })}
      ${rep ? sec('計畫前後成果比較', planCompareHTML(rep)) : ''}
      ${sec('計畫範圍內待加強的字義', senseList(weakIds, { max: 15, detail: sid => C.LEVEL_NAMES[level(sid)] }) + actions(`plan:weak:${sel.id}`, weakIds, `${sel.name}：待加強`, ['flashcards', 'review', 'quiz'], { ctx: 'plan' }), { note: '熟悉度為「不熟悉」「模糊印象」或仍在錯題本待加強的字義。' })}
      ${sec('計畫調整紀錄', hist.length ? `<ol class="an-hist">${hist.map(h => `<li><span class="an-muted">${esc(fmtDay(dayIndex(h.at)))}</span><b>${esc(HIST_LABEL[h.type] || '調整')}</b>${h.note ? `<span>${esc(h.note)}</span>` : ''}</li>`).join('')}</ol>` : '<p class="an-muted">還沒有調整紀錄。</p>', { note: '計畫的每一次調整都會保留；過去的每日任務目標不會被改寫。' })}`;
  }
  function planReportSafe(plan, st) {
    const ctx0 = planner.ctxFor(Date.now());
    return planReportFn(plan, st, { ...ctx0, results: qstore.allResults(), logs: srs.getLogs(), activeErrors: ctx0.activeErrors });
  }
  function planCompareHTML(r) {
    const lv = r.levels;
    const rows = [['熟悉度分布', lv.baseline ? lv.baseline.map((n, i) => `${C.LEVEL_NAMES[i]} ${fmtNum(n)}`).join('・') : '建立時沒有記錄', lv.now.map((n, i) => `${C.LEVEL_NAMES[i]} ${fmtNum(n)}`).join('・')],
      ['熟悉度上升／下降的字義', '—', lv.baseline ? `上升 ${fmtNum(lv.up)}・下降 ${fmtNum(lv.down)}` : '—'],
      ['測驗正確率', r.quiz.before != null ? pct(r.quiz.before, 1) : '沒有作答', r.quiz.during != null ? pct(r.quiz.during, 1) : '沒有作答'],
      ['錯題', `計畫前答錯 ${fmtNum(r.errors.before)} 個字義`, `已改善 ${fmtNum(r.errors.improved)}・期間新錯題 ${fmtNum(r.errors.newDuring)}`]];
    return C.table(['項目', '建立計畫時／計畫前', '目前／計畫期間'], rows.map(x => x.map(esc))) + `<p class="an-note">測驗正確率只計算計畫範圍內字義、已作答的題目；樣本少時僅供參考。</p>`;
  }

  /* ------------------------------ 學習報告 ------------------------------ */
  function reportInput(c) {
    const Q = quizInfo(c);
    const R = srsInfo(c);
    const yr = M.groupState(dims, level, c.scope, d => d.year, data.years).filter(r => r.senses);
    const prt = M.groupState(dims, level, c.scope, d => d.part, data.parts.map(p => p.code)).filter(r => r.senses);
    const plans = P.allPlans().filter(p => p.status === 'active' || p.status === 'paused' || p.status === 'completed').map(p => { const I = planInfo(p, c.now); return { name: p.name, total: I.st.counts.total, roundDone: I.st.counts.roundDone, mastered: I.st.counts.mastered, taskRate: I.taskRate, taskTarget: I.taskTarget }; });
    const dg = diagAll(c);
    const reasonOf = new Map();
    dg.filter(d => ['recentWrong', 'mismatch', 'relapse', 'polyWeak', 'group'].includes(d.key)).forEach(d => d.items.forEach(it => { if (!reasonOf.has(it.sid)) reasonOf.set(it.sid, `${d.title}：${it.detail}`); }));
    const words = [...reasonOf.entries()].slice(0, 40).map(([sid, why]) => { const w = word(sid); return w ? { senseId: sid, word: w.word, pos: w.pos || '', gloss: w.gloss, kind: w.kindLabel, year: w.year, reason: why } : null; }).filter(Boolean);
    return {
      title: ui.report.title.trim(), generatedAt: Date.now(), rangeText: rangeText(c.r), scopeText: scopeText(c.filters), site: { name: SITE.name, version: SITE.version },
      sections: ui.report.sections, act: c.ACT, state: c.S,
      years: yr.map(r => { const q = Q.by.year.get(r.key); return { label: `Level ${r.key}`, senses: r.senses, learned: r.learned, mastered: r.mastered, masteryRate: r.masteryRate, accuracy: q ? q.accuracy : null, n: q ? q.n : 0 }; }),
      parts: prt.map(r => { const q = Q.by.part.get(r.key); return { label: partLabel(r.key), senses: r.senses, learned: r.learned, mastered: r.mastered, masteryRate: r.masteryRate, accuracy: q ? q.accuracy : null, n: q ? q.n : 0 }; }),
      quiz: { ...Q, typeRows: [...Q.by.type.entries()].map(([k, x]) => ({ label: typeLabel(k), accuracy: x.accuracy, n: x.n })) },
      srs: R, errors: errInfo(c), plans, words,
    };
  }
  function tabReport(c) {
    reportRep = buildReport(reportInput(c));
    return `${sec('學習成果報告', `<div class="card an-card an-report-form">
        <div class="an-report-row">${rangeBar(c)}</div>
        <div class="an-report-row">${filterBar(c)}</div>
        <label class="an-field">報告標題(選填)<input class="input" data-an-rtitle maxlength="60" value="${esc(ui.report.title)}" placeholder="例如：寒假字彙複習成果"></label>
        <fieldset class="an-field"><legend>報告內容</legend><div class="chips">${REPORT_SECTIONS.map(s => `<button type="button" class="chip" data-an-rsec="${s.key}" aria-pressed="${ui.report.sections.includes(s.key)}">${esc(s.label)}</button>`).join('')}</div></fieldset>
        <p class="an-note">報告不需要也不會自動填入姓名、班級等個人資料。報告只在妳按下按鈕時於本機產生，不會自動傳送給任何人；要不要分享由妳決定。</p>
        <div class="an-acts">
          <button type="button" class="btn primary" data-an-report="print">${icon('download')}列印或另存 PDF</button>
          <button type="button" class="btn" data-an-report="csv">${icon('download')}下載 CSV</button>
          <button type="button" class="btn" data-an-report="json">${icon('download')}下載 JSON</button>
        </div></div>`, { note: '選擇日期範圍與學習範圍後，下方會即時預覽報告(A4 版面)。列印時只會輸出報告本身；在列印視窗選「另存為 PDF」即可儲存成 PDF。' })}
      <div class="an-report-preview">${reportHTML(reportRep)}</div>`;
  }

  /* ------------------------------ 繪製 ------------------------------ */
  function insightOf() {
    if (!insight) insight = createInsight({
      setHash, go,
      openWord: w => openLibraryWith({ q: w }),
      customPractice: (ids, label) => practice('quiz', ids, `再多練習：${label}`.slice(0, 60), QUIZ_TYPES.map(t => t.key).filter(t => t !== 'gsat-mock'), null, { checked: [], title: '再多練習幾題 (由妳選擇題型)' }),
    });
    return insight;
  }
  const RENDER = { overview: tabOverview, insight: () => insightOf().html(), levels: tabLevels, years: tabYears, poly: tabPoly, trends: tabTrends, quiz: tabQuiz, review: tabReview, diag: tabDiag, plans: tabPlans, report: tabReport };
  function measure() {
    const b = root.querySelector('.an-body');
    const w = b ? b.clientWidth : 640;
    width = Math.max(280, Math.min(1080, w - 34));
  }
  function renderBody() {
    if (destroyed) return;
    const body = root.querySelector('.an-body');
    if (!body) return;
    measure();
    idsReg.clear();
    let html;
    try { html = tab === 'insight' ? RENDER.insight() : RENDER[tab](ctx()); }
    catch (e) { console.error('[analytics] render', e); html = C.empty('這個分頁暫時無法計算。妳的學習紀錄不受影響，請重新整理頁面再試一次。'); }
    body.innerHTML = html;
    if (tab === 'insight' && insight) insight.mount(body);
    const hs = body.querySelector('[data-an-heat-scroll]');
    if (hs) hs.scrollLeft = hs.scrollWidth;
  }
  function render() {
    if (destroyed) return;
    if (!E.isReady()) { root.innerHTML = `<div class="view"><div class="card placeholder"><h2>學習分析暫時無法使用</h2><p>分析模組沒有順利啟動，其他功能與學習紀錄不受影響。請重新整理頁面。</p></div></div>`; return; }
    root.innerHTML = shell(tab === 'insight' ? null : ctx());
    renderBody();
  }
  function rerender() { const y = window.scrollY; render(); window.scrollTo(0, y); }
  let rerenderTimer = null;
  function rerenderSoon() { clearTimeout(rerenderTimer); rerenderTimer = setTimeout(() => { if (!destroyed && !document.querySelector('.modal-wrap')) rerender(); }, 350); }

  /* ------------------------------ 提示框 ------------------------------ */
  function ensureTip() {
    if (tip) return tip;
    tip = document.createElement('div');
    tip.className = 'an-tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true;
    document.body.appendChild(tip);
    return tip;
  }
  function showTip(el, x, y) {
    const t = ensureTip();
    t.innerHTML = el.getAttribute('data-tip');
    t.hidden = false;
    const r = t.getBoundingClientRect();
    if (x == null) { const b = el.getBoundingClientRect(); x = b.left + b.width / 2; y = b.top; }
    let left = x + 14, top = y + 14;
    if (left + r.width > window.innerWidth - 8) left = Math.max(8, x - r.width - 14);
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, y - r.height - 14);
    t.style.left = `${left}px`; t.style.top = `${top}px`;
  }
  function hideTip() { if (tip) tip.hidden = true; }
  let tipTimer = null;
  function onPointerMove(e) {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (!el || !root.contains(el)) { hideTip(); return; }
    showTip(el, e.clientX, e.clientY);
    if (e.pointerType === 'touch') { clearTimeout(tipTimer); tipTimer = setTimeout(hideTip, 2500); }
  }
  function onFocusIn(e) { const el = e.target.closest && e.target.closest('[data-tip]'); if (el) showTip(el); else hideTip(); }

  /* ------------------------------ 篩選抽屜 ------------------------------ */
  function filtersHTML() {
    const f = ui.filters;
    const chip = (g, v, l, on) => `<button type="button" class="chip" data-an-f="${g}" data-v="${esc(String(v))}" aria-pressed="${on}">${esc(l)}</button>`;
    const plans = P.allPlans();
    return `<div class="an-fgroups">
      <fieldset><legend>官方級別</legend><div class="chips">${data.years.map(y => chip('years', y, `Level ${y}`, f.years.includes(y))).join('')}</div></fieldset>
      ${data.parts.length ? `<fieldset><legend>大題</legend><div class="chips">${data.parts.map(p => chip('parts', p.code, p.label, f.parts.includes(p.code))).join('')}</div></fieldset>` : ''}
      <fieldset><legend>詞性</legend><div class="chips">${POS_CATS.map(p => chip('pos', p.key, p.label, f.pos.includes(p.key))).join('')}</div><p class="an-note">大考中心字彙級別尚未匯入，暫不提供級別篩選。</p></fieldset>
      <fieldset><legend>字義類型</legend><div class="chips">${['original', 'extended'].map(k => chip('kinds', k, KIND_LABEL[k], f.kinds.includes(k))).join('')}</div></fieldset>
      <fieldset><legend>學習計畫</legend>${plans.length ? `<select class="select" data-an-fplan><option value="">全部字義(不限計畫)</option>${plans.map(p => `<option value="${esc(p.id)}" ${f.plan === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : '<p class="an-muted">還沒有學習計畫。</p>'}</fieldset>
      <fieldset><legend>測驗題型</legend><div class="chips">${QUIZ_TYPES.map(t => chip('types', t.key, t.short || t.label, f.types.includes(t.key))).join('')}</div><p class="an-note">題型只影響測驗相關的數字(正確率、測驗題數等)。</p></fieldset>
    </div>`;
  }
  function openFilters() {
    if (!drawer) {
      drawer = createDrawer({ title: '篩選學習範圍', id: 'an-filters' });
      drawer.el.addEventListener('click', e => {
        const b = e.target.closest('[data-an-f]');
        if (b) { toggleFilter(b.dataset.anF, b.dataset.v); return; }
        if (e.target.closest('[data-an-fclear]')) { ui.filters = defaultUI().filters; afterFilter(); return; }
        if (e.target.closest('[data-an-fdone]')) drawer.close();
      });
      drawer.el.addEventListener('change', e => { if (e.target.matches('[data-an-fplan]')) { ui.filters.plan = e.target.value || null; afterFilter(); } });
    }
    drawer.body.innerHTML = filtersHTML();
    drawer.foot.innerHTML = `<button type="button" class="btn ghost" data-an-fclear>清除全部</button><button type="button" class="btn primary" data-an-fdone>完成</button>`;
    drawer.open();
  }
  function toggleFilter(g, v) {
    const f = ui.filters;
    const val = g === 'years' ? Number(v) : v;
    if (g === 'plan') f.plan = null;
    else { const a = f[g]; const i = a.indexOf(val); if (i >= 0) a.splice(i, 1); else a.push(val); }
    afterFilter();
  }
  function afterFilter() {
    saveUI();
    if (drawer && drawer.isOpen) { const y = drawer.body.scrollTop; drawer.body.innerHTML = filtersHTML(); drawer.body.scrollTop = y; }
    rerender();
  }

  /* ------------------------------ 動作 ------------------------------ */
  function go(hash) { if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = hash; }
  /* Phase 5.3C：測驗捷徑
     - 指定題型 (types)：D-3 先顯示範圍、題型、可用題數，學生確認後才交給既有入口 (仍為指定題型練習 custom)
     - 學習計畫分頁 (pctx＝plan)、範圍查看 (catAction)：維持 plan 政策
     - 其他弱點推薦：D-4 自動弱點測驗 (mixed 政策＋既有 weakness selector 的題型優先)，先預覽可用題數 */
  async function practice(kind, ids, label, types, pctx = null, extra = {}) {
    const list = ids.filter(sid => data.senseById.has(sid));
    if (!list.length) { toast('這個清單目前沒有字義'); return; }
    if (kind === 'quiz') {
      const pick = list.slice(0, 200);
      if (types && types.length) {
        const ok = await confirmCustom({ senseIds: pick, types, checked: extra.checked || null, title: extra.title || '指定題型練習', scopeLabel: label, size: Math.min(20, pick.length), source: 'analytics' });
        if (ok && !destroyed) queueQuiz({ mode: 'plan', senseIds: pick, size: Math.min(20, pick.length), label: label.slice(0, 60), types: ok.types, intent: ok.intent, source: ok.source });
        return;
      }
      if (pctx === 'plan') { queueQuiz({ mode: 'plan', senseIds: pick, size: Math.min(20, pick.length), label: label.slice(0, 60) }); return; }
      const ok = await confirmWeakness({ senseIds: pick, scopeLabel: label });
      if (ok && !destroyed) queueQuiz({ mode: 'weakness', from: 'analytics', senseIds: pick, size: Math.min(20, pick.length), label: label.slice(0, 60) });
      return;
    }
    if (kind === 'review') { H.put('review', { ids: list.slice(0, 100), label: label.slice(0, 60), practiceNotDue: true }); go('#/review?start=plan'); if (list.length > 100) toast('一次最多練習 100 個字義(依優先順序取前 100 個)'); return; }
    if (kind === 'flashcards') { H.put('flashcards', { ids: list.slice(0, 100), label: label.slice(0, 60), mode: 'en-zh', unit: 'sense' }); go('#/flashcards?from=plan'); if (list.length > 100) toast('一次最多練習 100 個字義(依優先順序取前 100 個)'); return; }
    if (kind === 'plan') {
      const ok = await modal({ title: '用這些字義建立學習計畫', html: `<p>會先把這 ${fmtNum(list.length)} 個字義存成複習清單「${esc(label)}」(可在「我的單字本 → 錯題本 → 複習清單」查看或刪除)，再開啟學習計畫精靈；計畫要按下「建立」才會儲存。</p>`, actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '繼續', kind: 'primary', value: true }] });
      if (!ok) return;
      const l = await qstore.saveList({ id: qstore.newId('L'), title: label.slice(0, 40), senseIds: list.slice(0, 500), createdAt: Date.now(), from: null, origin: 'analytics' });
      go(`#/planner?new=1&goal=weak&list=${encodeURIComponent(l.id)}`);
    }
  }
  function catDesc(cat) {
    const bits = [];
    if (cat.years) bits.push(cat.years.map(y => `Level ${y}`).join('、'));
    if (cat.parts) bits.push(cat.parts.map(partLabel).join('、'));
    if (cat.pos) bits.push(cat.pos.map(p => POS_LABEL[p]).join('、'));
    if (cat.kinds) bits.push(cat.kinds.map(k => KIND_LABEL[k]).join('、'));
    if (cat.levels) bits.push(cat.levels.length === 4 && !cat.levels.includes(0) ? '已學習' : cat.levels.length === 3 && cat.levels.includes(0) ? '尚未掌握' : cat.levels.map(l => C.LEVEL_NAMES[l]).join('、'));
    return bits.join('・') || '全部字義';
  }
  async function catAction(cat) {
    const c = ctx();
    const ids = M.sensesWhere(dims, level, c.scope, (d, lv) => (!cat.levels || cat.levels.includes(lv)) && (!cat.years || cat.years.includes(d.year)) && (!cat.parts || cat.parts.includes(d.part)) && (!cat.pos || cat.pos.includes(d.pos)) && (!cat.kinds || cat.kinds.includes(d.kind)));
    const ents = new Set(ids.map(sid => dims.byId.get(sid).eid)).size;
    const desc = catDesc(cat);
    const pos = cat.pos || c.filters.pos;
    const approx = pos.length > 0 || !!c.filters.plan;
    const v = await modal({ title: desc, html: `<p>目前範圍內有 <b>${fmtNum(ids.length)}</b> 個字義(${fmtNum(ents)} 個詞條)。${filterCount() ? `已套用篩選：${esc(scopeText(c.filters))}。` : ''}</p>${approx ? '<p class="an-note">字庫的詞性與計畫篩選方式和這裡不完全相同，字庫顯示的範圍可能略大。</p>' : ''}${ids.length > 100 ? '<p class="an-note">單字卡與智慧複習一次最多 100 個字義；測驗每次 20 題。</p>' : ''}`,
      actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '在字庫查看', value: 'library' }, { label: '測驗這些字義', value: 'quiz' }, { label: '用單字卡練習', kind: 'primary', value: 'flashcards' }] });
    if (!v) return;
    if (v === 'library') {
      const pg = pos.filter(p => ['n', 'v', 'adj', 'adv', 'other'].includes(p));
      openLibraryWith({ years: cat.years || c.filters.years, parts: cat.parts || c.filters.parts, kinds: cat.kinds || c.filters.kinds, levels: cat.levels || [], posGroups: pg, types: pos.length && pos.every(p => p === 'phrase') ? ['phrase', 'idiom', 'pattern'] : [] });
      return;
    }
    practice(v, ids, `學習分析：${desc}`.slice(0, 60), null, 'plan');
  }
  async function createPolyList() {
    const c = ctx();
    const PI = polyInfo(c);
    if (!PI.practice.length) { toast('目前沒有需要加強的多義字字義'); return; }
    const title = `多義字練習 ${fmtDay(c.today)}`;
    const ok = await modal({ title: '建立多義字練習清單', html: `<p>會建立複習清單「${esc(title)}」，包含 ${fmtNum(PI.practice.length)} 個字義。清單可在「我的單字本 → 錯題本 → 複習清單」查看、測驗或刪除，不會改變任何熟悉度或複習排程。</p>`, actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '建立', kind: 'primary', value: true }] });
    if (!ok) return;
    await qstore.saveList({ id: qstore.newId('L'), title, senseIds: PI.practice.slice(0, 500), createdAt: Date.now(), from: null, origin: 'analytics' });
    toast(`已建立「${title}」`);
  }
  function adviceAction(key) {
    const c = ctx();
    const g = globalScope();
    const pick = test => dims.list.filter(d => g.mask[d.i] && test(d, level(d.sid))).sort((a, b) => level(a.sid) - level(b.sid)).map(d => d.sid);
    if (key === 'quiz-poly') { const PI = M.polysemy(dims, level, c.f, g, {}); practice('quiz', PI.practice.length ? PI.practice : pick((d, lv) => d.multi && lv > 0), '多義字辨識練習', ['polysemy']); return; }
    if (key === 'review-leech') { const R = srsInfo(c, g, c.r); practice('review', R.leeches.map(x => x.sid), '反覆忘記的字義'); return; }
    if (key === 'flashcards-extended') { practice('flashcards', pick((d, lv) => d.kind === 'extended' && lv >= 1 && lv <= 3), '加強熟字僻義'); return; }
    if (key === 'flashcards-original') { practice('flashcards', pick((d, lv) => d.kind === 'original' && lv >= 1 && lv <= 3), '加強一般字義'); return; }
    if (key === 'flashcards-highfreq') { practice('flashcards', pick((d, lv) => d.years >= HIGH_FREQ_YEARS && lv === 0), '歷屆高頻字義'); }
  }
  function stamp() { const d = new Date(); const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; }
  function doReport(kind) {
    if (!reportRep) reportRep = buildReport(reportInput(ctx()));
    if (kind === 'json') { downloadJSON(reportRep, `vocab6000-lab-report-${stamp()}.json`); toast('已下載 JSON 報告'); return; }
    if (kind === 'csv') {
      const blob = new Blob([reportCSV(reportRep)], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `vocab6000-lab-report-${stamp()}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('已下載 CSV 報告');
      return;
    }
    if (kind === 'print') {
      document.body.classList.add('an-printing');
      const done = () => { document.body.classList.remove('an-printing'); window.removeEventListener('afterprint', done); };
      window.addEventListener('afterprint', done);
      printWithHelp();
      setTimeout(done, 1500);
    }
  }
  function showDay(day) {
    if (day == null || !Number.isFinite(day)) return;
    detailDay = day;
    if (tab !== 'trends') tab = 'trends';
    setHash(`#/analytics?tab=trends&day=${dayKeyOfIndex(day)}`);
    rerender();
    const el = root.querySelector('#an-day');
    if (el) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); el.focus({ preventScroll: true }); }
  }
  function switchTab(key, focus = false) {
    if (!TAB_KEYS.includes(key)) return;
    tab = key;
    if (key !== 'trends') detailDay = null;
    setHash(key === 'overview' ? '#/analytics' : key === 'insight' && insight ? insight.hash() : `#/analytics?tab=${key}`);
    render();
    if (focus) { const b = root.querySelector(`[data-an-tab="${key}"]`); if (b) b.focus(); }
  }

  /* ------------------------------ 事件 ------------------------------ */
  function onClick(e) {
    const t = e.target;
    const tb = t.closest('[data-an-tab]'); if (tb) { switchTab(tb.dataset.anTab); return; }
    if (tab === 'insight' && insight && insight.onClick(e)) return;
    const rg = t.closest('[data-an-range]');
    if (rg) {
      ui.range.key = rg.dataset.anRange;
      if (ui.range.key === 'custom' && (!ui.range.from || !ui.range.to)) { const td = dayIndex(Date.now()); ui.range.from = dayKeyOfIndex(td - 29); ui.range.to = dayKeyOfIndex(td); }
      saveUI(); rerender(); return;
    }
    if (t.closest('[data-an-open="filters"]')) { openFilters(); return; }
    const uf = t.closest('[data-an-unfilter]');
    if (uf) { toggleFilter(uf.dataset.anUnfilter, uf.dataset.v); return; }
    if (t.closest('[data-an-clear-filters]')) { ui.filters = defaultUI().filters; afterFilter(); return; }
    const cat = t.closest('[data-an-cat]');
    if (cat) { try { catAction(JSON.parse(cat.dataset.anCat)); } catch (err) { console.error(err); } return; }
    const gb = t.closest('[data-an-go]');
    if (gb) { practice(gb.dataset.anGo, idsReg.get(gb.dataset.anIds) || [], gb.dataset.anLabel || '學習分析', gb.dataset.anTypes ? gb.dataset.anTypes.split(',') : null, gb.dataset.anCtx || null); return; }
    const wd = t.closest('[data-an-word]');
    if (wd) { openLibraryWith({ q: wd.dataset.anWord }); return; }
    const dd = t.closest('[data-an-day]');
    if (dd) { showDay(Number(dd.dataset.anDay)); return; }
    if (t.closest('[data-an-day-close]')) { detailDay = null; setHash('#/analytics?tab=trends'); rerender(); return; }
    const gr = t.closest('[data-an-gran]'); if (gr) { ui.gran = gr.dataset.anGran; saveUI(); rerender(); return; }
    const hsb = t.closest('[data-an-heat-span]'); if (hsb) { ui.heat.span = Number(hsb.dataset.anHeatSpan); saveUI(); rerender(); return; }
    if (t.closest('[data-an-polylist]')) { createPolyList(); return; }
    const ad = t.closest('[data-an-advice]'); if (ad) { adviceAction(ad.dataset.anAdvice); return; }
    const rs = t.closest('[data-an-rsec]');
    if (rs) {
      const k = rs.dataset.anRsec, a = ui.report.sections, i = a.indexOf(k);
      if (i >= 0) { if (a.length > 1) a.splice(i, 1); else { toast('報告至少要包含一個項目'); return; } } else a.push(k);
      ui.report.sections = REPORT_SECTIONS.map(s => s.key).filter(x => a.includes(x));
      saveUI(); rerender(); return;
    }
    const rp = t.closest('[data-an-report]'); if (rp) { doReport(rp.dataset.anReport); }
  }
  let titleTimer = null;
  function onInput(e) {
    const t = e.target;
    if (tab === 'insight' && insight && insight.onInput(e)) return;
    if (t.matches('[data-an-rtitle]')) {
      ui.report.title = t.value.slice(0, 60); saveUI();
      clearTimeout(titleTimer);
      titleTimer = setTimeout(() => { const pv = root.querySelector('.an-report-preview'); if (pv) { reportRep = buildReport(reportInput(ctx())); pv.innerHTML = reportHTML(reportRep); } }, 250);
    }
  }
  function onChange(e) {
    const t = e.target;
    if (tab === 'insight' && insight && insight.onChange(e)) return;
    if (t.matches('[data-an-from], [data-an-to]')) {
      const from = root.querySelector('[data-an-from]'), to = root.querySelector('[data-an-to]');
      if (from && validDayKey(from.value)) ui.range.from = from.value;
      if (to && validDayKey(to.value)) ui.range.to = to.value;
      saveUI(); rerender(); return;
    }
    if (t.matches('[data-an-heat="metric"]')) { ui.heat.metric = t.value; saveUI(); rerender(); return; }
    if (t.matches('[data-an-pick-day]')) { if (validDayKey(t.value)) showDay(indexOfDayKey(t.value)); return; }
    if (t.matches('[data-an-plan]')) { ui.planId = t.value; saveUI(); rerender(); }
  }
  function onKey(e) {
    const tb = e.target.closest && e.target.closest('[data-an-tab]');
    if (tb && (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End')) {
      e.preventDefault();
      const i = TAB_KEYS.indexOf(tab);
      const n = e.key === 'Home' ? 0 : e.key === 'End' ? TAB_KEYS.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + TAB_KEYS.length) % TAB_KEYS.length;
      switchTab(TAB_KEYS[n], true);
      return;
    }
    if (tab === 'insight' && insight && insight.onKey(e)) return;
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-an-day][role="button"]')) { e.preventDefault(); showDay(Number(e.target.dataset.anDay)); }
  }
  let resizeTimer = null;
  function onResize() { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { const b = root.querySelector('.an-body'); if (!b) return; const w = Math.max(280, Math.min(1080, b.clientWidth - 34)); if (Math.abs(w - width) > 30) renderBody(); }, 200); }

  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  root.addEventListener('change', onChange);
  root.addEventListener('keydown', onKey);
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerleave', hideTip);
  root.addEventListener('focusin', onFocusIn);
  window.addEventListener('resize', onResize);
  window.addEventListener('scroll', hideTip, { passive: true });
  cleanups.push(E.subscribe(evt => { if (evt.type === 'update' || evt.type === 'ready') { if (insight) insight.invalidate(); rerenderSoon(); } }));
  if (detailDay != null) tab = 'trends';
  render();
  if (detailDay != null) setTimeout(() => showDay(detailDay), 0);

  return {
    destroy() {
      destroyed = true;
      clearTimeout(rerenderTimer); clearTimeout(resizeTimer); clearTimeout(titleTimer); clearTimeout(tipTimer);
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      root.removeEventListener('change', onChange);
      root.removeEventListener('keydown', onKey);
      root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerleave', hideTip);
      root.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', hideTip);
      cleanups.forEach(fn => { try { fn(); } catch (e) { /* noop */ } });
      if (drawer) drawer.destroy();
      if (insight) insight.destroy();
      if (tip) tip.remove();
      document.body.classList.remove('an-printing');
    },
  };
}
