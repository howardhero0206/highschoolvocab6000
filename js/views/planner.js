/* ==========================================================================
   學習計畫(Study Planner，Phase 6)
   分頁：今日任務｜我的計畫｜學習日曆｜弱點推薦；另有計畫詳情(含完成報告)與建立／編輯精靈。
   - 所有數字都由既有學習紀錄即時計算；沒有計畫時只顯示建立入口，不顯示任何假數據。
   - 計畫的任何操作(建立、編輯、暫停、封存、刪除…)都不會修改熟悉度、作答紀錄、測驗結果或 FSRS 排程。
   ========================================================================== */
import * as store from '../store.js';
import * as srs from '../srs/engine.js';
import * as qstore from '../quiz/qstore.js';
import * as E from '../planner/engine.js';
import * as P from '../planner/pstore.js';
import { getData } from '../data.js';
import { esc, icon, fmtNum, fmtTime, toast, modal, downloadJSON } from '../ui.js';
import { dayIndex, dayKey } from '../srs/time.js';
import { dayDone, plannedFor, finalCandidates } from '../planner/calc.js';
import { planReport, reportMarkdown, daySummary, WEAK_LISTS } from '../planner/insights.js';
import {
  GOALS, GOAL_BY_KEY, TASK_BY_KEY, VIA, MAX_PLANS, WEEKDAY_LABEL, DAY_TYPE_LABEL, sanitizePlan, newPlanId, baselineOf, withHistory,
  planSpan, dayType, keyToIdx, idxToKey, weekdayOf, taskLabel, validKey,
} from '../planner/model.js';
import { examById } from '../planner/exam.js';
import { launchTask, practiceIds } from '../planner/launch.js';
import { createWizard } from './planner-wizard.js';
import { senseInfo } from '../quiz/qview.js';
import {
  fmtIdx, fmtKey, fmtMin, pctText, bar, ladderHTML, ladderLabel, statusBadge, dayTypeBadge, goalText, modeText, taskRow, warningsHTML, loadChart, timesNote,
} from './planner-ui.js';

const TABS = [
  { key: 'today', label: '今日任務', icon: 'check' },
  { key: 'plans', label: '我的計畫', icon: 'list' },
  { key: 'calendar', label: '學習日曆', icon: 'calendar' },
  { key: 'weak', label: '弱點推薦', icon: 'target' },
];
const STATUS_GROUPS = [
  { key: 'active', label: '進行中' }, { key: 'paused', label: '暫停中' }, { key: 'completed', label: '已完成' }, { key: 'archived', label: '已封存' },
];

function query() {
  const q = (location.hash.split('?')[1] || '');
  const p = new URLSearchParams(q);
  return { tab: p.get('tab'), plan: p.get('plan'), edit: p.get('edit'), isNew: p.get('new') === '1', goal: p.get('goal'), weak: p.get('weak'), list: p.get('list'), wlist: p.get('wlist'), step: Number(p.get('step')) || null, fix: p.get('fix'), value: p.get('value'), day: p.get('day') };
}
function setHash(h) { try { history.replaceState(null, '', h); } catch (e) { /* noop */ } }

export function createPlannerView(root) {
  const data = getData();
  const q = query();
  let tab = TABS.some(t => t.key === q.tab) ? q.tab : 'today';
  let selId = null;            // 今日任務／日曆目前選擇的計畫
  let calCursor = null;        // 日曆目前顯示的日期(日序號)
  let calSel = q.day && validKey(q.day) ? keyToIdx(q.day) : null;
  let detailId = q.plan || null;
  let showReport = false;
  let wizard = null;
  let destroyed = false;
  let busy = false;
  const cleanups = [];

  const todayIdx = () => dayIndex(Date.now());
  const plansAll = () => P.allPlans();
  const livePlans = () => plansAll().filter(p => p.status === 'active' || p.status === 'paused');
  function selected() {
    const live = livePlans();
    let p = selId && P.getPlan(selId);
    if (!p || (p.status !== 'active' && p.status !== 'paused')) p = P.primaryPlan();
    return p || live[0] || null;
  }
  const wordOf = sid => { const si = senseInfo(data, sid); return si ? si.word : sid; };

  /* ============================== 共用 ============================== */
  function tabsHTML() {
    return `<nav class="rv-tabs pl-tabs" role="tablist" aria-label="學習計畫">${TABS.map(t =>
      `<button type="button" role="tab" class="rv-tab" data-pl-tab="${t.key}" id="pl-tab-${t.key}" aria-selected="${tab === t.key}" aria-controls="pl-panel" tabindex="${tab === t.key ? 0 : -1}">${icon(t.icon)}<span>${t.label}</span></button>`).join('')}</nav>`;
  }
  function header(extra = '') {
    return `<header class="page-head rv-head"><div>
        <h1 class="page-title">學習計畫 <span class="rv-en-title" lang="en">Study Planner</span></h1>
        <p class="page-desc">依妳的目標、考試日期與每天的時間，自動安排每日任務；進度由妳實際的學習紀錄計算。</p>
      </div>${extra}</header>`;
  }
  function createBtn(cls = 'btn primary') {
    const full = plansAll().length >= MAX_PLANS;
    return `<a class="${cls}" href="#/planner?new=1" ${full ? 'aria-disabled="true" data-pl-full' : ''}>${icon('calendar')}建立學習計畫</a>`;
  }
  function planSelector(list, cur, attr = 'data-pl-sel') {
    if (list.length < 2) return '';
    return `<div class="chips pl-plan-sel" role="group" aria-label="選擇計畫">${list.map(p =>
      `<button type="button" class="chip" ${attr}="${p.id}" aria-pressed="${cur && cur.id === p.id}">${esc(p.name)}${P.getSettings().primaryId === p.id ? ' <span class="n">主要</span>' : ''}</button>`).join('')}</div>`;
  }

  /* ============================== 空狀態 ============================== */
  function emptyHTML() {
    return `<section class="card rv-empty pl-empty" data-pl-empty>
      <div class="rv-empty-icon">${icon('calendar')}</div>
      <h2>還沒有學習計畫</h2>
      <p>選一個目標，設定完成日期與每天可用的時間，網站會幫妳把字義分配到每一天，並在每天提醒妳該複習什麼。</p>
      <ol class="rv-steps"><li><b>選目標</b>：準備學測、完成特定級別、加強弱點…</li><li><b>選範圍與日期</b>：系統即時算出要學的字義數與有效學習日</li><li><b>確認每日學習量</b>：預覽每天的新字義、複習量與預估時間</li></ol>
      <div class="pl-goal-quick">${GOALS.map(g => `<a class="pl-goal-link" href="#/planner?new=1&goal=${g.key}">${icon(g.icon)}<span>${esc(g.label)}</span></a>`).join('')}</div>
      <div class="rv-empty-actions">${createBtn()}</div>
    </section>`;
  }

  /* ============================== 提醒(只在網站內顯示) ============================== */
  function remindersHTML(plan, st) {
    const s = P.getSettings();
    const tk = idxToKey(todayIdx());
    if (!s.reminders || !plan.reminders || s.dismissedDay === tk || plan.status !== 'active') return '';
    const items = [];
    const left = st.tasks.filter(t => t.target > 0 && t.remaining > 0);
    if (st.type === 'study' || st.type === 'final') {
      if (left.length) items.push(`今天還有 ${left.length} 項任務，約 ${fmtMin(st.totals.estMin)}。從「${esc(taskLabel(left[0].key, plan.basis, true))}」開始就好。`);
      else if (st.totals.target > 0) items.push('今天的任務都完成了，辛苦了！');
    } else if (st.type === 'rest') items.push('今天是休息日，不安排任務。好好休息也是計畫的一部分。');
    if (st.warnings.some(w => w.key === 'behind' || w.key === 'no-days')) items.push('依目前的設定，第一輪可能來不及在預定日期完成；可以看看下方的調整建議，不必一次補完。');
    if (st.dates.daysToExam != null) {
      const x = examById(plan.dates.examId);
      items.push(`距離${x ? ` ${esc(x.short)} ` : '考試'}還有 ${fmtNum(st.dates.daysToExam)} 天。`);
    }
    if (!items.length) return '';
    return `<aside class="card pl-remind" aria-label="今日提醒" data-pl-remind>
      <div class="pl-remind-icon" aria-hidden="true">${icon('info')}</div>
      <div class="pl-remind-body">${items.map(t => `<p>${t}</p>`).join('')}<p class="pl-remind-note">提醒只會在妳打開網站時顯示；靜態網站無法在關閉網頁後推播通知。</p></div>
      <button type="button" class="btn sm ghost" data-pl-act="dismiss">今天不再顯示</button>
    </aside>`;
  }

  /* ============================== 今日任務 ============================== */
  function todayHTML() {
    const plan = selected();
    if (!plan) return emptyHTML();
    const st = E.statusOf(plan);
    const c = st.counts;
    const d = st.dates;
    const live = livePlans();
    const nxt = E.nextTask(st);
    const noun = plan.basis === 'plan' ? '本計畫已練習' : '已完成第一輪';
    const g = GOAL_BY_KEY[plan.goal];
    const typeMsg = {
      rest: '今天是休息日，不安排任務，也不算缺席。到期的複習會順延到下一個學習日；想學的話仍然可以自由練習。',
      paused: '計畫暫停中，不安排任務。恢復後會依剩餘的學習日重新分配。',
      before: `計畫將在 ${fmtIdx(d.s)} 開始，開始前不會安排任務。`,
      after: '計畫期間已經結束。',
      final: '考前總複習期間：今天的重點是複習，不再加入大量新字義。',
    }[st.type];
    const otherLive = live.length > 1 ? (() => {
      const g2 = daySummary(st.ctx.act, todayIdx());
      return `<p class="pl-note" data-global-today>今天全站共學習 ${fmtNum(g2.senses)} 個字義、約 ${fmtMin(g2.minutes)}(同一個字義同時屬於多個計畫時只算一次)。</p>`;
    })() : '';
    const nextDays = st.projection.days.slice(1);
    return `${planSelector(live, plan)}
      ${remindersHTML(plan, st)}
      <section class="card rv-hero pl-hero" data-pl-hero="${plan.id}">
        <div class="pl-hero-top"><span class="pl-goal-icon">${icon(g ? g.icon : 'calendar')}</span>
          <div class="pl-hero-titles"><p class="hero-eyebrow">${esc(goalText(plan))}${P.getSettings().primaryId === plan.id || live.length === 1 ? '・主要計畫' : ''}</p>
            <h2 class="rv-hero-title pl-hero-name">${esc(plan.name)}</h2></div>
          ${statusBadge(plan)}</div>
        <div class="pl-hero-nums">
          <div><span class="pl-k">今日完成</span><b data-today-pct>${st.totals.target ? pctText(st.totals.done, st.totals.target) : '—'}</b><span class="pl-kf">${st.totals.target ? `${fmtNum(st.totals.tasksDone)} / ${fmtNum(st.totals.tasksWithTarget)} 項任務` : esc(DAY_TYPE_LABEL[st.type])}</span></div>
          <div><span class="pl-k">${esc(noun)}</span><b data-round>${fmtNum(c.roundDone)}<small> / ${fmtNum(c.total)}</small></b><span class="pl-kf">已熟練 ${fmtNum(c.mastered)}・大致熟悉 ${fmtNum(c.familiar)}</span></div>
          <div><span class="pl-k">距離完成日</span><b data-days-left>${d.ended ? '已結束' : `${fmtNum(d.daysToEnd)} 天`}</b><span class="pl-kf">${esc(fmtIdx(d.e, { year: true }))}</span></div>
          ${d.daysToExam != null ? `<div><span class="pl-k">學測倒數</span><b data-exam-left>${fmtNum(d.daysToExam)} 天</b><span class="pl-kf">${esc(fmtIdx(d.examIdx, { year: true }))}</span></div>` : ''}
          <div><span class="pl-k">預計完成第一輪</span><b data-finish>${c.remaining === 0 ? '已完成' : st.projection.projectedFinish != null ? esc(fmtIdx(st.projection.projectedFinish)) : '—'}</b><span class="pl-kf">${c.remaining === 0 ? '' : st.projection.onTrack ? '在學習期內' : '比預定晚'}</span></div>
        </div>
        ${ladderHTML(c, plan.basis)}
        ${typeMsg ? `<p class="pl-daytype">${dayTypeBadge(st.type)} ${esc(typeMsg)}</p>` : ''}
        <div class="rv-hero-actions">
          ${nxt ? `<button type="button" class="btn primary lg" data-pl-task="${nxt.key}" data-pl-continue>${icon('play')}繼續今日學習<span class="rv-btn-n">${esc(taskLabel(nxt.key, plan.basis, true))}</span></button>` : ''}
          ${st.type === 'rest' || st.type === 'paused' ? `<a class="btn" href="#/review">${icon('refresh')}自由練習智慧複習</a>` : ''}
          <a class="btn" href="#/planner?plan=${plan.id}">${icon('chart')}查看計畫詳情</a>
          ${plan.status === 'paused' ? `<button type="button" class="btn" data-pl-act="resume" data-id="${plan.id}">${icon('play')}恢復計畫</button>` : ''}
        </div>
        ${nxt?.weaknessPriority ? '<p class="pl-note">這份計畫有近期需要加強的字義，建議先做錯題重測。</p>' : ''}
      </section>
      ${warningsHTML(st.warnings, { scope: plan.id })}
      <section class="section" aria-labelledby="pl-h-tasks">
        <div class="section-head"><h2 class="section-title" id="pl-h-tasks">今日任務</h2><span class="section-note">${st.totals.target ? `預估還需 ${fmtMin(st.totals.estMin)}(設定每天 ${plan.load.minutes} 分鐘)` : esc(DAY_TYPE_LABEL[st.type])}</span></div>
        <ul class="card pl-tasks" data-pl-tasks>${st.tasks.map(t => taskRow(plan, t, { canStart: plan.status === 'active' })).join('')}</ul>
        <p class="pl-note">任務完成量只計算實際作答：單字卡要評價、智慧複習要評分、測驗要作答；單純開啟頁面、翻看答案或重複點擊不會增加完成量。同一個字義同一天只算一次。</p>
        ${otherLive}
      </section>
      ${nextDays.length ? `<section class="section" aria-labelledby="pl-h-next"><div class="section-head"><h2 class="section-title" id="pl-h-next">接下來的安排</h2><span class="section-note">預估值，會依每天實際完成的情況自動調整</span></div>
        <div class="card pl-chart-card">${loadChart(nextDays, { title: '這份計畫的每日預估學習量', maxDays: 7 })}<p class="pl-note">${esc(timesNote(st.times))}</p></div></section>` : ''}`;
  }

  /* ============================== 我的計畫 ============================== */
  function planCard(p) {
    const st = E.statusOf(p);
    const c = st.counts;
    const primary = P.getSettings().primaryId === p.id;
    const noun = p.basis === 'plan' ? '已練習' : '完成第一輪';
    return `<article class="card pl-card" data-plan-card="${p.id}">
      <div class="pl-card-top"><div><h3 class="pl-card-name"><a href="#/planner?plan=${p.id}">${esc(p.name)}</a></h3>
        <p class="pl-card-meta">${esc(goalText(p))}・${esc(modeText(p))}・${esc(fmtKey(p.dates.start))}～${esc(fmtKey(p.dates.end, { year: true }))}</p></div>
        <div class="pl-card-badges">${primary && (p.status === 'active' || p.status === 'paused') ? '<span class="badge accent">主要</span>' : ''}${statusBadge(p)}</div></div>
      ${ladderHTML(c, p.basis, true)}
      <p class="pl-card-nums"><span>${noun} <b>${fmtNum(c.roundDone)}</b> / ${fmtNum(c.total)}</span><span>已熟練 <b>${fmtNum(c.mastered)}</b></span>
        ${p.status === 'active' ? `<span>今日 <b>${st.totals.target ? pctText(st.totals.done, st.totals.target) : '—'}</b></span>` : ''}
        ${p.status === 'completed' && p.completedAt ? `<span>完成於 ${esc(fmtTime(p.completedAt).slice(0, 10))}</span>` : ''}</p>
      <div class="pl-card-acts">
        <a class="btn sm" href="#/planner?plan=${p.id}">${icon('chart')}查看</a>
        ${p.status === 'active' || p.status === 'paused' ? `<a class="btn sm" href="#/planner?edit=${p.id}">${icon('edit')}編輯</a>` : ''}
        ${(p.status === 'active' || p.status === 'paused') && !primary ? `<button type="button" class="btn sm" data-pl-act="primary" data-id="${p.id}">${icon('star')}設為主要</button>` : ''}
        ${p.status === 'active' ? `<button type="button" class="btn sm" data-pl-act="pause" data-id="${p.id}">${icon('pause')}暫停</button>` : ''}
        ${p.status === 'paused' ? `<button type="button" class="btn sm" data-pl-act="resume" data-id="${p.id}">${icon('play')}恢復</button>` : ''}
        <button type="button" class="btn sm" data-pl-act="duplicate" data-id="${p.id}">${icon('copy')}複製</button>
        ${p.status === 'archived' ? `<button type="button" class="btn sm" data-pl-act="unarchive" data-id="${p.id}">${icon('undo')}取消封存</button>` : `<button type="button" class="btn sm" data-pl-act="archive" data-id="${p.id}">${icon('archive')}封存</button>`}
        <button type="button" class="btn sm danger" data-pl-act="delete" data-id="${p.id}">${icon('trash')}刪除</button>
      </div>
    </article>`;
  }
  function plansHTML() {
    const all = plansAll();
    if (!all.length) return emptyHTML();
    const s = P.getSettings();
    return `<div class="pl-plans-head">${createBtn()}<span class="section-note">共 ${fmtNum(all.length)} 個計畫(上限 ${MAX_PLANS} 個，含已封存)</span></div>
      ${STATUS_GROUPS.map(g => {
        const list = all.filter(p => p.status === g.key);
        if (!list.length) return '';
        return `<section class="section" aria-labelledby="pl-g-${g.key}"><div class="section-head"><h2 class="section-title" id="pl-g-${g.key}">${g.label}</h2><span class="section-note">${fmtNum(list.length)} 個</span></div>
          <div class="pl-cards">${list.map(planCard).join('')}</div></section>`;
      }).join('')}
      <section class="section" aria-labelledby="pl-h-rem"><div class="section-head"><h2 class="section-title" id="pl-h-rem">網站內提醒</h2></div>
        <div class="card pl-settings">
          <label class="switch-row"><span class="switch-text"><span class="setting-title">顯示每日提醒、進度提醒與考前倒數</span><span class="setting-desc">提醒只在妳開啟網站時，顯示在「學習計畫」與「學習總覽」。這是靜態網站，關閉網頁後無法在背景推播通知，所以本站不提供推播通知。</span></span>
          <span class="switch"><input type="checkbox" data-pl-setting="reminders" ${s.reminders ? 'checked' : ''}><span class="track"></span></span></label>
        </div></section>
      <p class="pl-note">刪除或封存計畫只會影響計畫本身與它的每日任務紀錄；字義熟悉度、FSRS 排程、測驗結果、錯題本與所有歷史紀錄都會完整保留。多個計畫包含同一個字義時，學習成果會同時反映在每個計畫中；全站統計不會重複計算。</p>`;
  }

  /* ============================== 計畫詳情 ============================== */
  function historyRows(plan, st) {
    const t = todayIdx();
    const span = st.sc.span;
    const from = Math.max(span.s, t - 13), to = Math.min(t - 1, span.e);
    const rows = [];
    for (let d = to; d >= from; d--) {
      const snap = P.getDay(plan.id, idxToKey(d));
      const type = snap ? snap.type : dayType(plan, d, span);
      const dd = dayDone(plan, st.sc, d);
      const tgt = snap ? snap.tasks.reduce((n, x) => n + x.target, 0) : null;
      const got = snap ? snap.tasks.reduce((n, x) => n + Math.min(x.target, Math.max(x.done, ({ review: dd.review.size, new: dd.new.size, errors: dd.errors.size, quiz: dd.quiz })[x.key] || 0)), 0) : null;
      rows.push(`<tr><th scope="row">${esc(fmtIdx(d))}</th><td>${esc(DAY_TYPE_LABEL[type] || '')}</td>
        <td class="num">${tgt ? pctText(got, tgt) : '—'}</td><td class="num">${fmtNum(dd.new.size)}</td><td class="num">${fmtNum(dd.review.size)}</td>
        <td class="num">${dd.quizAll ? `${fmtNum(dd.quizAll)}(${pctText(dd.quizAllCorrect, dd.quizAll)})` : '0'}</td><td class="num">${fmtMin(dd.ms / 60000)}</td></tr>`);
    }
    if (!rows.length) return '<p class="rv-none">計畫開始後，這裡會列出每天的實際完成情況。</p>';
    return `<div class="table-wrap"><table class="pl-table"><thead><tr><th scope="col">日期</th><th scope="col">類型</th><th scope="col" class="num">任務完成</th><th scope="col" class="num">${plan.basis === 'plan' ? '加強' : '新字義'}</th><th scope="col" class="num">複習</th><th scope="col" class="num">測驗(正確率)</th><th scope="col" class="num">有效時間</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
      <p class="pl-note">休息日與暫停日不算缺席。過去的日子以當天的任務目標為準，不會被之後的調整改寫。</p>`;
  }
  function finalSection(plan, st) {
    const span = st.sc.span;
    if (!span.finalDays) return '';
    const cands = finalCandidates(plan, st.sc, st.ctx);
    const inFinal = todayIdx() >= span.finalStart && todayIdx() <= span.e;
    return `<section class="section" aria-labelledby="pl-h-final"><div class="section-head"><h2 class="section-title" id="pl-h-final">考前總複習</h2><span class="section-note">${esc(fmtIdx(span.finalStart))}～${esc(fmtIdx(span.e))}，共 ${span.finalDays} 天</span></div>
      <div class="card pl-final">
        <p>期間${plan.finalAllowNew ? '仍會安排剩下的新字義，並' : '不加入新字義，'}每天複習約 ${fmtNum(plan.load.finalPerDay)} 個重點字義(依剩下的天數平均分配)。尚未到期的字義在智慧複習中評為 Hard／Good／Easy 只算考前加練，不會更改長期 FSRS 排程；評為 Again 則照常重新安排。</p>
        <p class="pl-note">優先順序：學測一般字義、歷屆高頻、尚未熟練、曾經答錯、反覆遺忘、易混淆的多義字、收藏，以及目前回想機率較低的字義。</p>
        ${cands.length ? `<ol class="pl-final-list">${cands.slice(0, 12).map(x => `<li><span class="pl-fw" lang="en">${esc(wordOf(x.sid))}</span><span class="pl-why">${x.why.map(w => `<span class="badge">${esc(w)}</span>`).join('')}</span></li>`).join('')}</ol>
          <p class="pl-note">目前共有 ${fmtNum(cands.length)} 個重點字義(以上是前 12 個；清單會依最新紀錄更新)。</p>
          <div class="pl-acts">${inFinal ? '' : `<button type="button" class="btn sm" data-pl-act="practice-final" data-id="${plan.id}">${icon('refresh')}先練習前 30 個重點</button>`}</div>` : '<p class="pl-note">目前沒有需要列入重點的字義。</p>'}
      </div></section>`;
  }
  function settingsSummary(plan) {
    const l = plan.load;
    const span = planSpan(plan);
    const futureRest = l.restDays.filter(k => keyToIdx(k) >= todayIdx());
    const pauses = l.pauses.map(p => `${fmtKey(p.from)}～${p.to ? fmtKey(p.to) : '恢復前'}`);
    const tasks = Object.keys(plan.tasks).filter(k => plan.tasks[k]).map(k => taskLabel(k, plan.basis, true));
    return `<dl class="pl-dl">
      <dt>期間</dt><dd>${esc(fmtKey(plan.dates.start, { year: true }))}～${esc(fmtKey(plan.dates.end, { year: true }))}(${span.total} 天${span.finalDays ? `，含考前總複習 ${span.finalDays} 天` : ''})</dd>
      ${plan.dates.examDate ? `<dt>考試日期</dt><dd>${esc(fmtKey(plan.dates.examDate, { year: true }))}${plan.dates.examId && examById(plan.dates.examId) ? `(${esc(examById(plan.dates.examId).source)})` : '(自訂)'}</dd>` : ''}
      <dt>每天時間</dt><dd>${l.minutes} 分鐘</dd>
      <dt>每日上限</dt><dd>${plan.basis === 'plan' ? '加強' : '新字義'} ${l.newPerDay}・複習 ${l.reviewCap || '不限'}・測驗 ${l.quizPerDay} 題・錯題 ${l.errorsPerDay}・原題／多義字／收藏 ${l.focusPerDay}・考前重點 ${l.finalPerDay}</dd>
      <dt>每週學習日</dt><dd>${l.weekdays.length === 7 ? '每天' : [1, 2, 3, 4, 5, 6, 0].filter(w => l.weekdays.includes(w)).map(w => '星期' + WEEKDAY_LABEL[w]).join('、')}</dd>
      <dt>休息日</dt><dd>${futureRest.length ? futureRest.map(k => esc(fmtKey(k))).join('、') : '沒有'}</dd>
      <dt>暫停期間</dt><dd>${pauses.length ? pauses.map(esc).join('、') : '沒有'}</dd>
      <dt>每日任務</dt><dd>${tasks.map(esc).join('、')}</dd>
      <dt>學習方式</dt><dd>${esc((VIA.find(v => v.key === plan.via) || {}).label || '')}</dd>
      <dt>優先順序</dt><dd>${[plan.priority.original && '一般字義', plan.priority.highFreq && '歷屆高頻', plan.priority.weak && '不熟悉／反覆遺忘'].filter(Boolean).join('、') || '依學測題目順序'}</dd>
      <dt>進度調整</dt><dd>${plan.rebalance === 'auto' ? '自動重新分配' : '維持原計畫(固定每日量)'}</dd>
    </dl>`;
  }
  function reportCtx(now) {
    const ctx = E.ctxFor(now);
    return { ...ctx, results: qstore.allResults(), logs: srs.getLogs(), activeErrors: ctx.activeErrors };
  }
  function reportHTML(plan, st) {
    const r = planReport(plan, st, reportCtx(Date.now()));
    const pct = v => (v == null ? '—' : `${Math.round(v * 100)}%`);
    const lv = a => (a ? a.map((n, i) => `<span class="lv-chip"><span class="lv-dot lv-${i}"></span>${['未學', '不熟', '模糊', '大致', '熟練'][i]} ${fmtNum(n)}</span>`).join('') : '—');
    return `<section class="section" aria-labelledby="pl-h-report" data-pl-report><div class="section-head"><h2 class="section-title" id="pl-h-report">${plan.status === 'completed' ? '計畫完成報告' : '目前的計畫報告'}</h2><span class="section-note">由學習紀錄即時計算</span></div>
      <div class="card pl-report">
        <div class="pl-kvs">
          <div class="pl-kv"><span class="pl-k">期間</span><b>${esc(fmtKey(r.period.start))}～${esc(fmtKey(r.period.actualEnd))}</b><span class="pl-kf">預定完成 ${esc(fmtKey(r.period.plannedEnd))}</span></div>
          <div class="pl-kv"><span class="pl-k">實際學習天數</span><b>${fmtNum(r.studyDays)} 天</b></div>
          <div class="pl-kv"><span class="pl-k">有效學習時間</span><b>約 ${fmtMin(r.activeMinutes)}</b></div>
          <div class="pl-kv"><span class="pl-k">${plan.basis === 'plan' ? '本計畫練習一輪' : '完成第一輪'}</span><b>${fmtNum(r.roundDone)} / ${fmtNum(r.scope.senses)}</b><span class="pl-kf">計畫期間完成 ${fmtNum(r.roundDuring)}</span></div>
          <div class="pl-kv"><span class="pl-k">已熟練</span><b>${fmtNum(r.mastered)}</b><span class="pl-kf">大致熟悉 ${fmtNum(r.familiar)}</span></div>
          <div class="pl-kv"><span class="pl-k">累計複習</span><b>${fmtNum(r.reviews.srs + r.reviews.flashcards)} 次</b><span class="pl-kf">智慧複習 ${fmtNum(r.reviews.srs)}・單字卡 ${fmtNum(r.reviews.flashcards)}</span></div>
        </div>
        <h3 class="pl-sub">熟悉度變化(自評)</h3>
        <p class="pl-lv-row"><span class="muted">建立時</span>${lv(r.levels.baseline)}</p>
        <p class="pl-lv-row"><span class="muted">現在</span>${lv(r.levels.now)}</p>
        <p class="pl-note">進步 ${fmtNum(r.levels.up)} 個字義、退步 ${fmtNum(r.levels.down)} 個字義(與建立計畫時比較)。</p>
        <h3 class="pl-sub">測驗正確率(與自評分開計算)</h3>
        <p>計畫前 <b>${pct(r.quiz.before)}</b> → 計畫期間 <b>${pct(r.quiz.during)}</b>(前半 ${pct(r.quiz.firstHalf)}、後半 ${pct(r.quiz.secondHalf)}；作答 ${fmtNum(r.quiz.answered)} 題)</p>
        <h3 class="pl-sub">錯題改善</h3>
        <p>計畫前答錯過 ${fmtNum(r.errors.before)} 個字義，其中 ${fmtNum(r.errors.improved)} 個已不在錯題本的待加強清單；計畫期間新出現 ${fmtNum(r.errors.newDuring)} 個錯題；目前待加強 ${fmtNum(r.errors.active)} 個。</p>
        <h3 class="pl-sub">仍需加強的字義</h3>
        ${r.stillWeak.length ? `<p class="pl-words">${r.stillWeak.slice(0, 30).map(sid => `<span lang="en">${esc(wordOf(sid))}</span>`).join('、')}${r.stillWeak.length > 30 ? ` 等 ${fmtNum(r.stillWeak.length)} 個` : ''}</p>` : '<p class="muted">沒有。</p>'}
        <h3 class="pl-sub">建議</h3>
        <ul class="pl-sugg">${r.suggestions.map(s => `<li>${esc(s)}</li>`).join('')}</ul>
        <div class="pl-acts">
          <a class="btn sm primary" href="#/planner?new=1">${icon('calendar')}建立下一個計畫</a>
          <a class="btn sm" href="#/review">${icon('refresh')}繼續智慧複習</a>
          ${r.stillWeak.length ? `<button type="button" class="btn sm" data-pl-act="weak-plan" data-id="${plan.id}">${icon('target')}加強仍需加強的字義</button>` : ''}
          <button type="button" class="btn sm" data-pl-act="export-md" data-id="${plan.id}">${icon('download')}匯出報告(Markdown)</button>
          <button type="button" class="btn sm" data-pl-act="export-json" data-id="${plan.id}">${icon('download')}匯出報告(JSON)</button>
        </div>
        <p class="pl-note">報告只在妳的瀏覽器中計算與下載，不會上傳到任何地方。</p>
      </div></section>`;
  }
  function detailHTML(plan) {
    const st = E.statusOf(plan);
    const c = st.counts;
    const d = st.dates;
    const primary = P.getSettings().primaryId === plan.id;
    const live = plan.status === 'active' || plan.status === 'paused';
    return `<header class="page-head rv-head pl-detail-head"><div>
        <p class="hero-eyebrow"><a href="#/planner?tab=plans">${icon('arrow-left', 'icon-sm')}我的計畫</a></p>
        <h1 class="page-title">${esc(plan.name)} ${statusBadge(plan)}${primary && live ? ' <span class="badge accent">主要</span>' : ''}</h1>
        <p class="page-desc">${esc(goalText(plan))}・${esc(modeText(plan))}・${esc(fmtKey(plan.dates.start, { year: true }))}～${esc(fmtKey(plan.dates.end, { year: true }))}</p>
      </div></header>
      <div class="pl-acts pl-detail-acts">
        ${live ? `<a class="btn sm primary" href="#/planner?edit=${plan.id}">${icon('edit')}編輯計畫</a>` : ''}
        ${live && !primary ? `<button type="button" class="btn sm" data-pl-act="primary" data-id="${plan.id}">${icon('star')}設為主要計畫</button>` : ''}
        ${plan.status === 'active' ? `<button type="button" class="btn sm" data-pl-act="pause" data-id="${plan.id}">${icon('pause')}暫停</button>` : ''}
        ${plan.status === 'paused' ? `<button type="button" class="btn sm" data-pl-act="resume" data-id="${plan.id}">${icon('play')}恢復</button>` : ''}
        ${live ? `<button type="button" class="btn sm" data-pl-act="complete" data-id="${plan.id}">${icon('check')}標記為完成</button>` : ''}
        ${plan.status === 'completed' ? `<button type="button" class="btn sm" data-pl-act="reopen" data-id="${plan.id}">${icon('refresh')}重新開啟</button>` : ''}
        <button type="button" class="btn sm" data-pl-act="duplicate" data-id="${plan.id}">${icon('copy')}複製</button>
        ${plan.status === 'archived' ? `<button type="button" class="btn sm" data-pl-act="unarchive" data-id="${plan.id}">${icon('undo')}取消封存</button>` : `<button type="button" class="btn sm" data-pl-act="archive" data-id="${plan.id}">${icon('archive')}封存</button>`}
        <button type="button" class="btn sm danger" data-pl-act="delete" data-id="${plan.id}">${icon('trash')}刪除</button>
      </div>
      <section class="card pl-summary">
        <div class="pl-kvs">
          <div class="pl-kv"><span class="pl-k">學習範圍</span><b>${fmtNum(c.total)} 字義</b><span class="pl-kf">${fmtNum(new Set(st.sc.ids.map(s => data.senseToEntry.get(s))).size)} 個詞條</span></div>
          <div class="pl-kv"><span class="pl-k">${plan.basis === 'plan' ? '本計畫已練習' : '已完成第一輪'}</span><b>${fmtNum(c.roundDone)}</b><span class="pl-kf">剩 ${fmtNum(c.remaining)} 個</span></div>
          <div class="pl-kv"><span class="pl-k">大致熟悉／已熟練</span><b>${fmtNum(c.familiar)}／${fmtNum(c.mastered)}</b></div>
          <div class="pl-kv"><span class="pl-k">剩餘有效學習日</span><b>${fmtNum(d.learnDaysLeft)} 天</b><span class="pl-kf">距完成日 ${d.ended ? '已結束' : `${fmtNum(d.daysToEnd)} 天`}</span></div>
          ${d.daysToExam != null ? `<div class="pl-kv"><span class="pl-k">學測倒數</span><b>${fmtNum(d.daysToExam)} 天</b></div>` : ''}
          <div class="pl-kv"><span class="pl-k">預計完成第一輪</span><b>${c.remaining === 0 ? '已完成' : st.projection.projectedFinish != null ? esc(fmtIdx(st.projection.projectedFinish, { year: true })) : '—'}</b></div>
        </div>
        ${ladderHTML(c, plan.basis)}
        <p class="pl-note">進度階段互斥：已熟練(4)＞大致熟悉(3)＞${esc(ladderLabel('round', plan.basis))}＞${esc(ladderLabel('touched', plan.basis))}＞${esc(ladderLabel('untouched', plan.basis))}。完成第一輪只代表學過一次，不代表已熟練；已熟練只能透過智慧複習的穩定紀錄或妳手動標記。</p>
        ${st.sc.missing ? `<p class="pl-note">有 ${fmtNum(st.sc.missing)} 個字義不在目前的字庫中，已略過。</p>` : ''}
      </section>
      ${live ? warningsHTML(st.warnings, { scope: plan.id }) : ''}
      ${plan.status === 'active' ? `<section class="section" aria-labelledby="pl-h-dt"><div class="section-head"><h2 class="section-title" id="pl-h-dt">今日任務</h2><span class="section-note">${esc(DAY_TYPE_LABEL[st.type])}</span></div>
        <ul class="card pl-tasks">${st.tasks.map(t => taskRow(plan, t)).join('')}</ul></section>` : ''}
      ${live && st.projection.days.length > 1 ? `<section class="section"><div class="section-head"><h2 class="section-title">接下來的安排</h2></div><div class="card pl-chart-card">${loadChart(st.projection.days.slice(1), { title: '未來 4 週每日預估學習量', id: 'pl-chart-detail' })}</div></section>` : ''}
      ${finalSection(plan, st)}
      <section class="section" aria-labelledby="pl-h-hist"><div class="section-head"><h2 class="section-title" id="pl-h-hist">最近 14 天</h2><a class="section-note" href="#/planner?tab=calendar">查看學習日曆</a></div>
        <div class="card">${historyRows(plan, st)}</div></section>
      ${showReport || plan.status === 'completed' ? reportHTML(plan, st) : `<section class="section"><button type="button" class="btn" data-pl-act="show-report" data-id="${plan.id}">${icon('chart')}查看目前的計畫報告</button></section>`}
      <section class="section" aria-labelledby="pl-h-set"><div class="section-head"><h2 class="section-title" id="pl-h-set">計畫設定</h2></div><div class="card">${settingsSummary(plan)}</div></section>
      <details class="card pl-rules"><summary>每日學習量是怎麼算的？</summary>${rulesHTML()}</details>
      <details class="card pl-rules"><summary>計畫修改紀錄(${fmtNum(plan.history.length)})</summary>
        <ol class="pl-hist">${plan.history.slice().reverse().map(h => `<li><span class="muted">${esc(fmtTime(h.at))}</span> ${esc(h.note || h.type)}</li>`).join('') || '<li class="muted">沒有紀錄</li>'}</ol></details>`;
  }
  function rulesHTML() {
    return `<ol class="pl-rule-list">
      <li><b>剩餘字義</b>：範圍內還沒完成這一輪的字義(新字義型：曾以單字卡評價、在智慧複習評分或在字庫標記熟悉度就算完成第一輪；加強型：計畫開始後再練習一次)。</li>
      <li><b>有效學習日</b>：從今天到學習期最後一天，扣除休息日、暫停日與考前總複習期。</li>
      <li><b>每日新字義</b>：今天開始時的剩餘字義 ÷ 剩餘有效學習日(無條件進位)，不超過妳設定的上限；自動重新分配時，若到期複習較多，會先保留複習時間，並避免比前一個學習日暴增(最多約 1.25 倍＋3 個)。</li>
      <li><b>複習負擔</b>：以和智慧複習相同的 FSRS 參數，模擬已排程字義的到期日與新字義衍生的複習；休息日沒做的複習順延到下一個學習日。這只是估算，不會更改任何排程。</li>
      <li><b>落後時</b>：清楚標示預計完成日，並提供提高每日量、延後日期、縮短考前總複習、只學一般字義等選項；計畫不會自己縮小目標，也不會把任何字義標成已熟練。</li>
      <li><b>完成量</b>：只計算實際作答；同一個字義同一天只算進一個任務(新字義 → 智慧複習 → 錯題 → 測驗 → 考前重點 → 原題 → 多義字 → 收藏)。</li>
      <li><b>時間</b>：每次作答最多計 2 分鐘(排除離開、切到背景的時間)；新使用者先用初始估算值，累積紀錄後逐步改用妳的實際速度。</li>
    </ol>`;
  }

  /* ============================== 學習日曆 ============================== */
  function calendarHTML() {
    const all = plansAll();
    if (!all.length) return emptyHTML();
    let plan = (selId && P.getPlan(selId)) || selected() || all[all.length - 1];
    const st = E.statusOf(plan);
    const t = todayIdx();
    const mode = P.getSettings().calendarMode;
    if (calCursor == null) calCursor = calSel != null ? calSel : t;
    let from, to, title;
    if (mode === 'week') {
      from = calCursor - weekdayOf(calCursor); to = from + 6;
      title = `${fmtIdx(from, { year: true, week: false })}～${fmtIdx(to, { week: false })}`;
    } else {
      const k = idxToKey(calCursor);
      const first = keyToIdx(`${k.slice(0, 7)}-01`);
      const y = Number(k.slice(0, 4)), m = Number(k.slice(5, 7));
      const nextFirst = keyToIdx(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`);
      from = first - weekdayOf(first); to = nextFirst - 1 + (6 - weekdayOf(nextFirst - 1));
      title = `${y} 年 ${m} 月`;
    }
    const monthOf = i => idxToKey(i).slice(0, 7);
    const curMonth = monthOf(calCursor);
    const cells = [];
    for (let i = from; i <= to; i++) cells.push(dayCell(plan, st, i, t, mode === 'month' && monthOf(i) !== curMonth));
    return `${planSelector(all.filter(p => p.status !== 'archived' || p.id === plan.id), plan, 'data-pl-calsel')}
      <div class="pl-cal-bar">
        <div class="toggle-group" role="group" aria-label="日曆檢視"><button type="button" data-pl-calmode="week" aria-pressed="${mode === 'week'}">週</button><button type="button" data-pl-calmode="month" aria-pressed="${mode === 'month'}">月</button></div>
        <div class="pl-cal-nav"><button type="button" class="icon-btn" data-pl-calnav="-1" aria-label="上一${mode === 'week' ? '週' : '個月'}">${icon('arrow-left')}</button>
          <span class="pl-cal-title" aria-live="polite">${esc(title)}</span>
          <button type="button" class="icon-btn" data-pl-calnav="1" aria-label="下一${mode === 'week' ? '週' : '個月'}">${icon('arrow-right')}</button>
          <button type="button" class="btn sm" data-pl-calnav="0">今天</button></div>
      </div>
      <p class="pl-note">計畫：<b>${esc(plan.name)}</b>。過去的日子顯示實際完成，今天顯示即時進度，未來顯示預估安排；點選日期查看詳細內容。</p>
      <div class="pl-cal ${mode}" role="grid" aria-label="${esc(title)}學習日曆">
        <div class="pl-cal-row pl-cal-headrow" role="row">${[0, 1, 2, 3, 4, 5, 6].map(w => `<span class="pl-cal-wd" role="columnheader">${WEEKDAY_LABEL[w]}</span>`).join('')}</div>
        ${chunk(cells, 7).map(r => `<div class="pl-cal-row" role="row">${r.join('')}</div>`).join('')}
      </div>
      <div class="pl-cal-legend"><span><i class="pl-key pl-t-study"></i>學習日</span><span><i class="pl-key pl-t-final"></i>考前總複習</span><span><i class="pl-key pl-t-rest"></i>休息日</span><span><i class="pl-key pl-t-paused"></i>暫停</span></div>
      ${calSel != null ? dayDetailHTML(plan, st, calSel) : '<p class="pl-note">點選日期可以查看當天的任務、實際完成與全站學習紀錄；未來的日子可以改成休息日或暫停日。</p>'}`;
  }
  function chunk(a, n) { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; }
  function dayData(plan, st, i, t) {
    const span = st.sc.span;
    const type = i === t ? st.type : dayType(plan, i, span);
    if (i < t) {
      const snap = P.getDay(plan.id, idxToKey(i));
      const dd = i >= span.s && i <= span.e ? dayDone(plan, st.sc, i) : null;
      const doneOf = k => (dd ? ({ review: dd.review.size, new: dd.new.size, errors: dd.errors.size, quiz: dd.quiz, original: dd.original.size, polysemy: dd.polysemy.size, fav: dd.fav.size, final: dd.final.size })[k] || 0 : 0);
      const tasks = snap ? snap.tasks.map(x => ({ ...x, done: Math.max(x.done, doneOf(x.key)) })) : null;
      const tgt = tasks ? tasks.reduce((n, x) => n + x.target, 0) : 0;
      const got = tasks ? tasks.reduce((n, x) => n + Math.min(x.target, x.done), 0) : 0;
      return { when: 'past', type: snap ? snap.type : type, tasks, pct: tgt ? got / tgt : null, dd, snap };
    }
    if (i === t) return { when: 'today', type, tasks: st.tasks, pct: st.totals.target ? st.totals.done / st.totals.target : null, dd: st.done };
    return { when: 'future', type, plan: plannedFor(st, i) };
  }
  function dayCell(plan, st, i, t, dim) {
    const x = dayData(plan, st, i, t);
    const inPlan = !['before', 'after'].includes(x.type);
    const k = idxToKey(i);
    let body = '';
    if (inPlan && x.when !== 'future' && x.dd) {
      body = `${x.pct != null ? `<span class="pl-cal-pct">${Math.round(x.pct * 100)}%</span>` : ''}<span class="pl-cal-mini">${x.dd.new.size ? `新 ${x.dd.new.size}` : ''}${x.dd.review.size ? ` 複 ${x.dd.review.size}` : ''}</span>`;
    } else if (inPlan && x.when === 'future' && x.plan && (x.type === 'study' || x.type === 'final')) {
      body = `<span class="pl-cal-mini plan">預估${x.plan.new ? `<br>新 ${x.plan.new}` : ''}<br>複習 ${Math.round(x.plan.reviews + x.plan.final)}</span>`;
    }
    const label = `${fmtIdx(i, { year: true })}，${DAY_TYPE_LABEL[x.type] || ''}${x.pct != null ? `，完成 ${Math.round(x.pct * 100)}%` : ''}`;
    return `<button type="button" role="gridcell" class="pl-cal-day ${x.when} t-${x.type}${dim ? ' dim' : ''}${calSel === i ? ' sel' : ''}${i === t ? ' today' : ''}" data-pl-day="${k}" aria-label="${esc(label)}" aria-selected="${calSel === i}">
      <span class="pl-cal-n">${Number(k.slice(8, 10))}</span>${inPlan && x.type !== 'study' ? `<span class="pl-cal-type">${esc({ rest: '休息', paused: '暫停', final: '總複習' }[x.type] || '')}</span>` : ''}
      ${x.pct != null ? `<span class="pl-cal-prog"><span style="width:${Math.round(Math.min(1, x.pct) * 100)}%"></span></span>` : ''}${body}</button>`;
  }
  function dayDetailHTML(plan, st, i) {
    const t = todayIdx();
    const x = dayData(plan, st, i, t);
    const k = idxToKey(i);
    const g = daySummary(st.ctx.act, i);
    const inPlan = !['before', 'after'].includes(x.type);
    const span = st.sc.span;
    let main = '';
    if (!inPlan) main = `<p>這天不在計畫期間(${esc(fmtKey(plan.dates.start))}～${esc(fmtKey(plan.dates.end))})內。</p>`;
    else if (x.when === 'future') {
      const r = x.plan;
      main = x.type === 'study' || x.type === 'final'
        ? (r ? `<p>預估安排：${plan.basis === 'plan' ? '加強' : '新字義'} ${fmtNum(r.new)} 個、複習約 ${fmtNum(Math.round(r.reviews))} 個${r.final ? `、考前重點 ${fmtNum(r.final)} 個` : ''}${r.quiz ? `、測驗 ${fmtNum(r.quiz)} 題` : ''}，約 ${fmtMin(r.minutes)}。</p><p class="pl-note">這是預估值，會依之前每天實際完成的情況自動調整。</p>` : '<p>超出預估範圍。</p>')
        : `<p>${esc(DAY_TYPE_LABEL[x.type])}：不安排任務。</p>`;
    } else {
      const tasks = x.tasks;
      main = tasks && tasks.length ? `<ul class="pl-day-tasks">${tasks.map(tk => `<li><span>${esc(taskLabel(tk.key, plan.basis, true))}</span><span>${fmtNum(Math.min(tk.done, tk.target))} / ${fmtNum(tk.target)}${tk.done > tk.target ? `(另加練 ${fmtNum(tk.done - tk.target)})` : ''}</span></li>`).join('')}</ul>`
        : x.type === 'study' || x.type === 'final' ? '<p>這天沒有開啟網站，所以沒有任務紀錄(不會被補上或改寫)。下面是當天實際的學習紀錄。</p>' : `<p>${esc(DAY_TYPE_LABEL[x.type])}：沒有安排任務，不算缺席。</p>`;
      if (x.dd) main += `<p>本計畫範圍：${plan.basis === 'plan' ? '加強' : '新學'} ${fmtNum(x.dd.new.size)} 個、複習 ${fmtNum(x.dd.review.size)} 個、測驗 ${fmtNum(x.dd.quizAll)} 題${x.dd.quizAll ? `(正確率 ${pctText(x.dd.quizAllCorrect, x.dd.quizAll)})` : ''}、有效時間約 ${fmtMin(x.dd.ms / 60000)}。</p>`;
    }
    const pause = plan.load.pauses.find(p => keyToIdx(p.from) <= i && (p.to == null || keyToIdx(p.to) >= i));
    const editable = inPlan && i > t && (plan.status === 'active' || plan.status === 'paused') && i <= span.e;
    const isRest = plan.load.restDays.includes(k);
    const singlePause = pause && !pause.auto && pause.from === k && pause.to === k;
    return `<section class="card pl-day-detail" data-pl-daydetail="${k}" aria-labelledby="pl-dd-h">
      <div class="pl-dd-head"><h3 id="pl-dd-h" tabindex="-1">${esc(fmtIdx(i, { year: true }))}</h3>${dayTypeBadge(x.type)}<span class="pl-dd-when">${x.when === 'past' ? '實際紀錄' : x.when === 'today' ? '今天' : '預估'}</span></div>
      ${main}
      <p class="pl-note">全站當天：學習 ${fmtNum(g.senses)} 個字義、單字卡 ${fmtNum(g.flashcards)} 次、智慧複習 ${fmtNum(g.reviews)} 次、測驗 ${fmtNum(g.quiz)} 題${g.quiz ? `(答對 ${fmtNum(g.quizCorrect)})` : ''}、約 ${fmtMin(g.minutes)}(跨計畫不重複計算)。</p>
      ${editable ? `<div class="pl-acts">
        ${pause && !singlePause ? `<span class="pl-note">這天屬於暫停期間(${esc(fmtKey(pause.from))}～${pause.to ? esc(fmtKey(pause.to)) : '恢復前'})，可在「編輯計畫」中修改。</span>`
          : singlePause ? `<button type="button" class="btn sm" data-pl-act="unpause-day" data-id="${plan.id}" data-day="${k}">${icon('play')}取消這天的暫停</button>`
          : `<button type="button" class="btn sm" data-pl-act="${isRest ? 'unrest-day' : 'rest-day'}" data-id="${plan.id}" data-day="${k}">${icon('calendar')}${isRest ? '取消休息日' : '設為休息日'}</button>
             ${!isRest && plan.load.weekdays.includes(weekdayOf(i)) ? `<button type="button" class="btn sm" data-pl-act="pause-day" data-id="${plan.id}" data-day="${k}">${icon('pause')}這天暫停</button>` : ''}`}
        ${!plan.load.weekdays.includes(weekdayOf(i)) ? `<span class="pl-note">星期${WEEKDAY_LABEL[weekdayOf(i)]}不是每週學習日，可在「編輯計畫」中調整。</span>` : ''}
      </div>` : x.when === 'past' && inPlan ? '<p class="pl-note">過去的紀錄不能修改。</p>' : ''}
    </section>`;
  }

  /* ============================== 弱點推薦 ============================== */
  function weakHTML() {
    const lists = E.weakness();
    /* 依個人作答紀錄判斷的清單；「學測高頻字彙」只看字庫出現年度與熟悉度，新使用者也會有內容，所以分開判斷 */
    const personal = lists.filter(l => l.key !== 'highfreq');
    const any = personal.some(l => l.senseIds.length);
    const shown = any ? lists : lists.filter(l => l.key === 'highfreq' && l.senseIds.length);
    const card = l => `<article class="card pl-weak" data-weak="${l.key}">
          <div class="pl-weak-top"><h3>${esc(l.title)}</h3><b class="pl-weak-n">${fmtNum(l.senseIds.length)}</b></div>
          <p class="pl-weak-rule">${esc(l.rule)}</p>
          ${l.senseIds.length ? `<p class="pl-words">${l.senseIds.slice(0, 8).map(sid => `<span lang="en">${esc(wordOf(sid))}</span>`).join('、')}${l.senseIds.length > 8 ? '…' : ''}</p>
            <div class="pl-acts"><a class="btn sm primary" href="#/planner?new=1&goal=weak&weak=${l.key}">${icon('calendar')}建立加強計畫</a>
              <button type="button" class="btn sm" data-pl-act="weak-fc" data-key="${l.key}">${icon('cards')}單字卡</button>
              <button type="button" class="btn sm" data-pl-act="weak-quiz" data-key="${l.key}">${icon('target')}測驗</button></div>` : '<p class="muted">目前沒有符合的字義。</p>'}
        </article>`;
    return `<p class="pl-lead">依妳真實的作答、複習與測驗紀錄找出需要加強的字義。每個清單都附上判斷規則；可以直接練習，或建立一個加強計畫。</p>
      <div class="notice">${icon('info', 'icon-sm')}<span>自評熟悉度(字庫、單字卡、智慧複習)與測驗正確率分開計算、分開保存；一次四選一答對不代表已經熟練，測驗結果也不會自動改變熟悉度。</span></div>
      ${!any ? `<section class="card rv-empty" data-weak-empty><div class="rv-empty-icon">${icon('target')}</div><h2>還沒有足夠的作答紀錄</h2><p>完成一些單字卡、智慧複習或自我測驗後，這裡會依實際紀錄推薦需要加強的字義(最近答錯、反覆遺忘、熟悉度與測驗不一致…)。</p>
        <div class="rv-empty-actions"><a class="btn primary" href="#/flashcards">開始單字卡</a><a class="btn" href="#/quiz">自我測驗</a></div></section>` : ''}
      ${shown.length ? `${!any ? '<p class="pl-note">以下清單只依歷屆學測對照資料與妳目前的熟悉度判斷：</p>' : ''}<div class="pl-weak-grid">${shown.map(card).join('')}</div>` : ''}`;
  }

  /* ============================== 繪製 ============================== */
  function render() {
    if (destroyed) return;
    if (!E.isReady()) { root.innerHTML = `<div class="view"><div class="card loading" role="status">正在讀取學習計畫…</div></div>`; return; }
    const y = window.scrollY;
    if (detailId) {
      const plan = P.getPlan(detailId);
      if (!plan) { root.innerHTML = `<div class="view pl-view"><section class="card rv-empty"><h2>找不到這個計畫</h2><p>它可能已經在其他分頁被刪除了。</p><div class="rv-empty-actions"><a class="btn primary" href="#/planner?tab=plans">回到我的計畫</a></div></section></div>`; return; }
      root.innerHTML = `<div class="view pl-view pl-detail" data-pl-detail="${plan.id}">${detailHTML(plan)}</div>`;
      return;
    }
    const body = tab === 'today' ? todayHTML() : tab === 'plans' ? plansHTML() : tab === 'calendar' ? calendarHTML() : weakHTML();
    const skew = E.clockSkew() ? `<div class="notice pl-warn warn">${icon('info', 'icon-sm')}<span>裝置時間似乎比最近一次的紀錄還早(可能被調整過)。計畫會以目前的裝置時間計算，已存在的紀錄不會被改寫；請確認裝置的日期與時間設定正確。</span></div>` : '';
    root.innerHTML = `<div class="view pl-view" data-pl-tab="${tab}">
      ${header(plansAll().length && tab !== 'plans' ? `<div class="hero-actions">${createBtn('btn')}</div>` : '')}
      ${tabsHTML()}${skew}
      <div id="pl-panel" role="tabpanel" aria-labelledby="pl-tab-${tab}">${body}</div>
    </div>`;
    void y;
  }
  function rerender() { const y = window.scrollY; render(); window.scrollTo(0, y); }

  /* ============================== 計畫操作 ============================== */
  async function save(plan, type, note, expectRev) {
    const next = withHistory(plan, type, note);
    const res = await P.savePlan(next, { expectRev });
    if (res.conflict) { toast('這個計畫剛剛在其他分頁被修改，已載入最新內容，請再試一次'); rerender(); return null; }
    if (!res.ok) { toast('儲存失敗，請再試一次'); return null; }
    return res.plan;
  }
  async function act(action, id, el) {
    if (busy) return;
    const plan = id ? P.getPlan(id) : null;
    const tk = idxToKey(todayIdx());
    busy = true;
    try {
      if (action === 'dismiss') { P.setSetting('dismissedDay', tk); rerender(); return; }
      if (!plan && !['weak-fc', 'weak-quiz'].includes(action)) return;
      switch (action) {
        case 'primary': P.setSetting('primaryId', plan.id); toast(`已將「${plan.name}」設為主要計畫`); rerender(); break;
        case 'pause': {
          const pauses = plan.load.pauses.concat([{ from: tk, to: null, auto: true }]);
          const r = await save({ ...plan, status: 'paused', pausedAt: Date.now(), load: { ...plan.load, pauses } }, 'pause', `暫停計畫(${tk} 起)`, plan.rev);
          if (r) toast('已暫停計畫；暫停期間不安排任務'); break;
        }
        case 'resume': {
          const y = idxToKey(todayIdx() - 1);
          const pauses = plan.load.pauses.map(p => (p.auto && p.to == null ? (keyToIdx(p.from) >= todayIdx() ? null : { ...p, to: y }) : p)).filter(Boolean);
          const r = await save({ ...plan, status: 'active', pausedAt: null, load: { ...plan.load, pauses } }, 'resume', '恢復計畫，依剩餘學習日重新分配', plan.rev);
          if (r) toast('已恢復計畫，已依剩餘的學習日重新分配'); break;
        }
        case 'complete': {
          const st = E.statusOf(plan);
          const ok = await modal({ title: '把這個計畫標記為完成？', html: `<p>${st.counts.remaining ? `範圍內還有 ${fmtNum(st.counts.remaining)} 個字義尚未${plan.basis === 'plan' ? '練習' : '完成第一輪'}。` : '範圍內的字義都已完成這一輪。'}完成後會產生完成報告，計畫不再安排每日任務；所有學習紀錄都會保留，之後也可以重新開啟。</p>`, actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '標記為完成', kind: 'primary', value: true }] });
          if (!ok) break;
          const r = planReport({ ...plan, completedAt: Date.now() }, st, reportCtx(Date.now()));
          const completion = { at: Date.now(), roundDone: r.roundDone, total: r.scope.senses, mastered: r.mastered, familiar: r.familiar, studyDays: r.studyDays, activeMinutes: r.activeMinutes, quizBefore: r.quiz.before, quizDuring: r.quiz.during };
          const saved = await save({ ...plan, status: 'completed', completedAt: Date.now(), completion }, 'complete', '標記為完成', plan.rev);
          if (saved) { toast('已完成計畫，辛苦了！'); detailId = saved.id; setHash(`#/planner?plan=${saved.id}`); rerender(); }
          break;
        }
        case 'reopen': { const r = await save({ ...plan, status: 'active', completedAt: null }, 'reopen', '重新開啟計畫', plan.rev); if (r) toast('已重新開啟計畫'); break; }
        case 'archive': { const r = await save({ ...plan, statusBefore: plan.status, status: 'archived', archivedAt: Date.now() }, 'archive', '封存計畫', plan.rev); if (r) toast('已封存計畫；紀錄都保留，可隨時取消封存'); break; }
        case 'unarchive': { const r = await save({ ...plan, status: plan.statusBefore || 'active', statusBefore: null, archivedAt: null }, 'unarchive', '取消封存', plan.rev); if (r) toast('已取消封存'); break; }
        case 'duplicate': {
          if (plansAll().length >= MAX_PLANS) { toast('計畫數量已達上限，請先刪除不需要的計畫'); break; }
          const now = Date.now();
          const s = keyToIdx(plan.dates.start), e = keyToIdx(plan.dates.end);
          const ns = Math.max(s, todayIdx());
          const ne = Math.max(e, ns + Math.max(0, e - s));
          let copy = sanitizePlan({ ...plan, id: newPlanId(now), rev: 0, name: `${plan.name}(副本)`.slice(0, 40), status: 'active', statusBefore: null, pausedAt: null, completedAt: null, archivedAt: null, completion: null,
            dates: { ...plan.dates, start: idxToKey(ns), end: idxToKey(ne) }, load: { ...plan.load, pauses: plan.load.pauses.filter(p => !p.auto && keyToIdx(p.from) >= todayIdx()), restDays: plan.load.restDays.filter(k2 => keyToIdx(k2) >= todayIdx()) },
            baseline: baselineOf(plan.senseIds, store.getSenseLevel, now), createdAt: now, updatedAt: now, history: [] });
          if (!copy) { toast('無法複製這個計畫'); break; }
          copy = withHistory(copy, 'create', `由「${plan.name}」複製`, now);
          const res = await P.savePlan(copy, { isNew: true });
          if (res.ok) { toast('已複製計畫'); location.hash = `#/planner?plan=${res.plan.id}`; }
          break;
        }
        case 'delete': {
          const ok = await modal({ title: `刪除「${plan.name}」？`, html: '<p>只會刪除這個計畫的設定與每日任務紀錄。<b>字義熟悉度、FSRS 排程、測驗結果、錯題本與所有歷史紀錄都會完整保留</b>，不受影響。</p><p>刪除後無法復原；如果只是暫時不用，可以改用「封存」。</p>', actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '刪除計畫', kind: 'danger-solid', value: true }] });
          if (!ok) break;
          await P.deletePlan(plan.id);
          toast('已刪除計畫(學習紀錄都保留)');
          if (detailId) { location.hash = '#/planner?tab=plans'; return; }
          rerender();
          break;
        }
        case 'show-report': showReport = true; rerender(); { const r = root.querySelector('[data-pl-report]'); if (r) r.scrollIntoView({ block: 'start' }); } break;
        case 'export-md': case 'export-json': {
          const st = E.statusOf(plan);
          const r = planReport(plan, st, reportCtx(Date.now()));
          const name = `vocab6000-plan-report-${plan.id}-${dayKey(Date.now())}`;
          if (action === 'export-json') downloadJSON(r, name + '.json');
          else {
            const blob = new Blob([reportMarkdown(r, wordOf)], { type: 'text/markdown;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = name + '.md'; document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
          }
          toast('已下載報告');
          break;
        }
        case 'weak-plan': location.hash = '#/planner?new=1&goal=weak'; break;
        case 'practice-final': {
          const st = E.statusOf(plan);
          practiceIds(finalCandidates(plan, st.sc, st.ctx).slice(0, 30).map(c => c.sid), 'review', `${plan.name}・考前重點加練`);
          break;
        }
        case 'rest-day': case 'unrest-day': case 'pause-day': case 'unpause-day': {
          const day = el.dataset.day;
          if (!validKey(day) || keyToIdx(day) <= todayIdx()) { toast('過去和今天的安排不能修改'); break; }
          const l = { ...plan.load };
          let note = '';
          if (action === 'rest-day') { l.restDays = l.restDays.concat([day]).sort(); note = `設定休息日 ${day}`; }
          if (action === 'unrest-day') { l.restDays = l.restDays.filter(x => x !== day); note = `取消休息日 ${day}`; }
          if (action === 'pause-day') { l.pauses = l.pauses.concat([{ from: day, to: day, auto: false }]); note = `設定暫停日 ${day}`; }
          if (action === 'unpause-day') { l.pauses = l.pauses.filter(p => !(p.from === day && p.to === day && !p.auto)); note = `取消暫停日 ${day}`; }
          const r = await save({ ...plan, load: l }, 'calendar', note, plan.rev);
          if (r) toast('已更新，之後的進度已重新分配');
          break;
        }
        default: break;
      }
    } finally { busy = false; }
  }
  function weakIds(key) { const l = E.weakness().find(x => x.key === key); return l ? l.senseIds : []; }
  function applyFix(planId, fix, value) {
    const plan = P.getPlan(planId);
    if (!plan) return;
    if (fix === 'resume' || fix === 'complete' || fix === 'archive') { act(fix, planId); return; }
    const stepOf = { extend: 3, 'set-end': value ? 5 : 3, 'edit-load': 4, 'edit-scope': 2 };
    const params = new URLSearchParams({ edit: planId });
    if (stepOf[fix]) params.set('step', String(stepOf[fix]));
    if (['set-cap', 'set-end', 'set-final', 'only-original', 'prio-original', 'final-new'].includes(fix) && !(fix === 'set-end' && !value)) { params.set('fix', fix); if (value != null) params.set('value', value); }
    location.hash = `#/planner?${params.toString()}`;
  }

  /* ============================== 事件 ============================== */
  function onClick(e) {
    const full = e.target.closest('[data-pl-full]');
    if (full) { e.preventDefault(); toast(`計畫數量已達上限(${MAX_PLANS} 個)，請先刪除不需要的計畫`); return; }
    const tb = e.target.closest('[data-pl-tab]');
    if (tb && tb.tagName === 'BUTTON') { tab = tb.dataset.plTab; setHash('#/planner' + (tab !== 'today' ? `?tab=${tab}` : '')); render(); const b = root.querySelector(`#pl-tab-${tab}`); if (b) b.focus(); return; }
    const task = e.target.closest('[data-pl-task]');
    if (task) {
      const plan = detailId ? P.getPlan(detailId) : selected();
      if (plan) launchTask(plan, task.dataset.plTask);
      return;
    }
    const fix = e.target.closest('[data-pl-fix]');
    if (fix && fix.dataset.scope && fix.dataset.scope !== 'draft') { applyFix(fix.dataset.scope, fix.dataset.plFix, fix.dataset.value); return; }
    const sel = e.target.closest('[data-pl-sel]');
    if (sel) { selId = sel.dataset.plSel; rerender(); return; }
    const cs = e.target.closest('[data-pl-calsel]');
    if (cs) { selId = cs.dataset.plCalsel; calSel = null; rerender(); return; }
    const cm = e.target.closest('[data-pl-calmode]');
    if (cm) { P.setSetting('calendarMode', cm.dataset.plCalmode); rerender(); return; }
    const cn = e.target.closest('[data-pl-calnav]');
    if (cn) {
      const n = Number(cn.dataset.plCalnav);
      const mode = P.getSettings().calendarMode;
      if (n === 0) calCursor = todayIdx();
      else if (mode === 'week') calCursor += 7 * n;
      else { const k = idxToKey(calCursor); let y = Number(k.slice(0, 4)), m = Number(k.slice(5, 7)) + n; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } calCursor = keyToIdx(`${y}-${String(m).padStart(2, '0')}-01`); }
      rerender();
      return;
    }
    const day = e.target.closest('[data-pl-day]');
    if (day) {
      const i = keyToIdx(day.dataset.plDay);
      calSel = calSel === i ? null : i;
      rerender();
      const h = root.querySelector('#pl-dd-h'); if (h) h.focus({ preventScroll: false });
      return;
    }
    const a = e.target.closest('[data-pl-act]');
    if (a) {
      const action = a.dataset.plAct;
      if (action === 'weak-fc' || action === 'weak-quiz') {
        const l = WEAK_LISTS.find(x => x.key === a.dataset.key);
        practiceIds(weakIds(a.dataset.key), action === 'weak-fc' ? 'flashcards' : 'quiz', `弱點推薦：${l ? l.title : ''}`);
        return;
      }
      act(action, a.dataset.id, a);
    }
  }
  function onChange(e) {
    const s = e.target.closest('[data-pl-setting]');
    if (s) { P.setSetting(s.dataset.plSetting, s.checked); toast(s.checked ? '已開啟網站內提醒' : '已關閉網站內提醒'); }
  }
  function onKey(e) {
    const t = e.target.closest('[role="tab"][data-pl-tab]');
    if (!t || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const i = TABS.findIndex(x => x.key === t.dataset.plTab);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
    tab = TABS[n].key; setHash('#/planner' + (tab !== 'today' ? `?tab=${tab}` : '')); render();
    const b = root.querySelector(`#pl-tab-${tab}`); if (b) b.focus();
  }

  /* ============================== 啟動 ============================== */
  function startWizard() {
    const opts = { data, onDone: plan => { location.hash = `#/planner?plan=${plan.id}`; }, onCancel: () => { history.length > 1 ? history.back() : (location.hash = '#/planner'); } };
    if (q.edit) {
      const plan = P.getPlan(q.edit);
      if (!plan) { toast('找不到這個計畫'); location.hash = '#/planner?tab=plans'; return; }
      if (plan.status === 'completed' || plan.status === 'archived') { toast('已完成或已封存的計畫請先重新開啟'); location.hash = `#/planner?plan=${plan.id}`; return; }
      opts.plan = plan; opts.step = q.step; opts.openAdvanced = q.step === 4;
      if (q.fix) opts.fix = { act: q.fix, value: q.value };
    } else {
      if (plansAll().length >= MAX_PLANS) { toast(`計畫數量已達上限(${MAX_PLANS} 個)，請先刪除不需要的計畫`); location.hash = '#/planner?tab=plans'; return; }
      opts.preset = { goal: GOAL_BY_KEY[q.goal] ? q.goal : null, weakKey: WEAK_LISTS.some(l => l.key === q.weak) ? q.weak : null, listId: q.list && qstore.getLists().some(l => l.id === q.list) ? q.list : null, wordListKey: q.wlist || null };
    }
    wizard = createWizard(root, opts);
  }
  function boot() {
    if (destroyed) return;
    if (q.isNew || q.edit) { startWizard(); return; }
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('keydown', onKey);
    cleanups.push(() => { root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); root.removeEventListener('keydown', onKey); });
    render();
  }
  let refreshTimer = null;
  cleanups.push(E.subscribe(evt => {
    if (destroyed) return;
    if (wizard) { if (evt.type === 'update') wizard.refresh(); return; }
    if (evt.type === 'ready') { boot(); return; }
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => { if (!document.querySelector('.modal-wrap')) rerender(); }, 120);
  }));
  if (E.isReady()) boot();
  else root.innerHTML = `<div class="view"><div class="card loading" role="status">正在讀取學習計畫…</div></div>`;

  return {
    destroy() {
      destroyed = true;
      clearTimeout(refreshTimer);
      if (wizard) wizard.destroy();
      cleanups.forEach(fn => { try { fn(); } catch (e) { /* noop */ } });
    },
  };
}
