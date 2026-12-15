/* ==========================================================================
   學習總覽(Dashboard)：所有數字皆由字庫與個人紀錄即時計算；新使用者從 0 開始
   ========================================================================== */
import * as store from '../store.js';
import { LEVELS } from '../levels.js';
import { getData } from '../data.js';
import { getLastView, getSettings, setSetting, reducedMotion } from '../settings.js';
import { guideCardHTML, handleGuideClick } from '../guide.js';
import { backupReminderHTML, handleReminderClick, welcomeImportHTML, handleWelcomeClick } from '../backup.js';
import { computeStats, RULES } from '../progress.js';
import { esc, icon, fmtNum, fmtPct, fmtTime } from '../ui.js';
import { openLibraryWith, setPendingScroll } from '../nav.js';
import { CREDIT, SITE } from '../site.js';
import { ceecLabel } from '../ids.js';
import { peek as peekFlashcards, tally as fcTally } from '../flashcards/session.js';
import { MODE_LABEL } from '../flashcards/deck.js';
import * as srs from '../srs/engine.js';
import * as M from '../srs/model.js';
import { peek as peekReview, tally as rvTally } from '../srs/session.js';
import { getSrsSettings, effectiveReviewLimit } from '../srs/settings.js';
import { dayIndex, fmtDue, dayKeyOfIndex } from '../srs/time.js';
import * as qstore from '../quiz/qstore.js';
import { bySense, notebookItems } from '../quiz/notebook.js';
import * as planner from '../planner/engine.js';
import * as pstore from '../planner/pstore.js';
import { launchTask } from '../planner/launch.js';
import { taskLabel } from '../planner/model.js';
import * as analytics from '../analytics/engine.js';
import * as anSum from '../analytics/summary.js';

/* 字庫建置進度：官方總數、完整核准詞條、核准字義、實際可學習範圍 (全部依資料計算；未核准詞條不計入學習進度) */
function contentStatusHTML(data) {
  const c = data.counts;
  const ready = data.readyLevels;
  const range = ready.length ? ready.map(ceecLabel).join('、') : '尚未開放';
  return `<section class="section" aria-labelledby="h-content">
        <div class="section-head"><h2 class="section-title" id="h-content">字庫建置進度</h2><span class="section-note">教材經審查核准後才開放學習</span></div>
        <div class="stats content-stats">
          <div class="card stat" data-content="official"><div class="stat-label">官方詞條</div><div class="stat-value">${fmtNum(c.official)}</div><div class="stat-foot">大考中心高中英文參考詞彙表 Level 1～6</div></div>
          <div class="card stat" data-content="complete"><div class="stat-label">已完成教材詞條</div><div class="stat-value">${fmtNum(c.completeEntries)}</div><div class="stat-foot">全部字義皆已核准</div></div>
          <div class="card stat" data-content="senses"><div class="stat-label">已核准字義</div><div class="stat-value">${fmtNum(c.approvedSenses)}</div><div class="stat-foot">${fmtNum(c.contentEntries)} 個詞條已有核准字義</div></div>
          <div class="card stat" data-content="range"><div class="stat-label">可學習範圍</div><div class="stat-value stat-value-sm">${esc(range)}</div><div class="stat-foot">${c.contentEntries ? `共 ${fmtNum(c.contentEntries)} 個詞條、${fmtNum(c.approvedSenses)} 個字義` : '教材建置中，目前可瀏覽官方詞頭、詞性及級別'}</div></div>
        </div>
      </section>`;
}

export function createHomeView(root) {
  const data = getData();

  function relTime(ts) {
    if (!ts) return '';
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return '剛剛';
    if (m < 60) return `${m} 分鐘前`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} 小時前`;
    const d = Math.round(h / 24);
    return d < 30 ? `${d} 天前` : fmtTime(ts).slice(0, 10);
  }

  /* 單字卡：有尚未完成的一輪時顯示「繼續練習」(Phase 3) */
  function flashcardCard() {
    const fs = peekFlashcards();
    const active = fs && fs.status === 'active';
    const t = active ? fcTally(fs) : null;
    return `<section class="card resume fc-home" aria-labelledby="h-fc" data-fc-home="${active ? 'active' : 'idle'}">
        <div class="resume-icon">${icon('cards')}</div>
        <div class="resume-body">
          <h2 class="resume-title" id="h-fc">${active ? '繼續單字卡練習' : '單字卡練習'}</h2>
          ${active
            ? `<p class="resume-desc">上次練習：${esc(MODE_LABEL[fs.config && fs.config.mode] || '單字卡')}・已完成 <strong>${fmtNum(t.handled)}</strong> / ${fmtNum(t.total)} 張(${esc(relTime(fs.updatedAt))})</p>`
            : `<p class="resume-desc">點一下翻面、左右滑動標記會與不會，評價會直接更新妳每個字義的熟悉度。</p>`}
        </div>
        ${active
          ? `<a class="btn primary" href="#/flashcards?resume=1">繼續練習${icon('arrow-right')}</a>`
          : `<a class="btn" href="#/flashcards">開始單字卡</a>`}
      </section>`;
  }

  /* 智慧複習(Phase 4)：今日剩餘的複習與新字義、或繼續上一輪；數字都由個人排程即時計算 */
  /* Phase 5：自我測驗卡片(未交卷的測驗、最近成績、錯題本) */
  function quizCard() {
    const d = qstore.peekDraft();
    const last = qstore.allAttempts().find(a => a.status === 'submitted');
    const open = notebookItems(bySense(qstore.allResults()), qstore.getNotes()).filter(x => !x.hidden && x.status !== 'improved').length;
    const desc = d
      ? `還有一份未交卷的測驗(${d.style === 'exam' ? '考試' : '練習'}模式，${fmtNum(d.questions.length)} 題)，進度已自動儲存。`
      : last
        ? `<span class="rv-home-nums"><span>最近一次 <b>${last.score.pct}</b> 分</span><span>錯題本待加強 <b>${fmtNum(open)}</b></span></span>`
        : '用英翻中、中翻英、拼字、克漏字、聽力等多種題型檢查自己是否真的記得；答錯的字義會自動整理成錯題本。';
    return `<section class="card resume rv-home qz-home" aria-labelledby="h-qz-home" data-qz-home="${d ? 'draft' : last ? 'done' : 'new'}">
        <div class="resume-icon">${icon('target')}</div>
        <div class="resume-body">
          <h2 class="resume-title" id="h-qz-home">${d ? '繼續未完成的測驗' : '自我測驗'}</h2>
          <p class="resume-desc">${desc}</p>
        </div>
        ${d ? `<a class="btn primary" href="#/quiz?run=${encodeURIComponent(d.attemptId)}">繼續作答${icon('arrow-right')}</a>`
          : `<span class="qz-home-acts">${open ? `<a class="btn" href="#/my?tab=errors">錯題本</a>` : ''}<a class="btn primary" href="#/quiz">開始測驗${icon('arrow-right')}</a></span>`}
      </section>`;
  }

  /* Phase 6：「妳的學習計畫」；沒有計畫時只顯示簡潔的建立入口(不顯示任何假數據) */
  function planHomeCard() {
    if (!planner.isReady()) return '';
    const plan = pstore.primaryPlan();
    if (!plan) {
      return `<section class="card resume rv-home pl-home" aria-labelledby="h-pl-home" data-pl-home="none">
        <div class="resume-icon">${icon('calendar')}</div>
        <div class="resume-body"><h2 class="resume-title" id="h-pl-home">妳的學習計畫</h2>
          <p class="resume-desc">設定目標與完成日期，網站會依妳每天的時間安排新字義、複習與測驗。</p></div>
        <a class="btn" href="#/planner?new=1">建立學習計畫</a>
      </section>`;
    }
    const st = planner.statusOf(plan);
    const c = st.counts, d = st.dates;
    const T = k => st.tasks.find(t => t.key === k);
    const tn = T('new'), tr = T('review'), tq = T('quiz'), te = T('errors');
    const nxt = planner.nextTask(st);
    const pct = c.total ? Math.round(c.roundDone / c.total * 100) : 0;
    const todayPct = st.totals.target ? Math.round(st.totals.done / st.totals.target * 100) : null;
    const k = st.projection.projectedFinish;
    const fin = c.remaining === 0 ? '第一輪已完成' : k != null ? `預估 ${Number(dayKeyOf(k).slice(5, 7))}/${Number(dayKeyOf(k).slice(8, 10))} 完成第一輪` : '';
    const bits = [];
    if (tn && tn.target) bits.push(`<span>${esc(taskLabel('new', plan.basis, true))} <b>${fmtNum(Math.min(tn.done, tn.target))}/${fmtNum(tn.target)}</b></span>`);
    if (tr && tr.target) bits.push(`<span>待複習 <b>${fmtNum(tr.remaining)}</b></span>`);
    if (tq && tq.target) bits.push(`<span>測驗 <b>${fmtNum(Math.min(tq.done, tq.target))}/${fmtNum(tq.target)}</b></span>`);
    if (te && te.target) bits.push(`<span>錯題 <b>${fmtNum(Math.min(te.done, te.target))}/${fmtNum(te.target)}</b></span>`);
    const typeNote = { rest: '今天是休息日', paused: '計畫暫停中', before: '計畫尚未開始', after: '計畫期間已結束', final: '考前總複習期間' }[st.type];
    return `<section class="card resume rv-home pl-home" aria-labelledby="h-pl-home" data-pl-home="${plan.id}">
        <div class="resume-icon">${icon('calendar')}</div>
        <div class="resume-body">
          <h2 class="resume-title" id="h-pl-home">妳的學習計畫<span class="pl-home-name">${esc(plan.name)}</span></h2>
          <p class="resume-desc"><span class="rv-home-nums">
            <span>${d.daysToExam != null ? `學測倒數 <b>${fmtNum(d.daysToExam)}</b> 天` : d.ended ? '已過完成日' : `距目標 <b>${fmtNum(d.daysToEnd)}</b> 天`}</span>
            <span>整體 <b>${pct}%</b></span>
            <span>今日 <b>${todayPct == null ? '—' : todayPct + '%'}</b></span>
            ${bits.join('')}
          </span>${typeNote ? `<span class="pl-home-note">${esc(typeNote)}</span>` : ''}${fin ? `<span class="pl-home-note">${esc(fin)}</span>` : ''}</p>
          <div class="pl-bar sm" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="計畫整體進度"><span style="width:${pct}%"></span></div>
        </div>
        ${nxt && plan.status === 'active' ? `<button type="button" class="btn primary" data-act="plan-continue" data-plan="${plan.id}" data-task="${nxt.key}">繼續今日學習${icon('arrow-right')}</button>`
          : `<a class="btn" href="#/planner">查看計畫</a>`}
      </section>`;
  }
  const dayKeyOf = i => dayKeyOfIndex(i);

  /* Phase 7：學習分析摘要(只放最重要的三個數字與一條建議；詳細圖表在學習分析頁) */
  function analyticsCard() {
    if (!analytics.isReady()) return '';
    let S, weak, adv;
    try { S = anSum.globalState(); weak = anSum.weakSenseIds().length; adv = anSum.globalAdvice()[0] || null; } catch (e) { console.error(e); return ''; }
    const pct = v => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
    return `<section class="card an-home" aria-labelledby="h-an-home" data-an-home>
        <div class="an-home-top"><h2 class="an-home-title" id="h-an-home">${icon('chart')}學習分析</h2><a class="btn sm" href="#/analytics">查看完整分析${icon('arrow-right')}</a></div>
        <div class="an-home-nums">
          <a class="an-home-num" href="#/analytics?tab=levels" data-an-home-stat="mastery"><span>整體字義掌握率</span><b>${pct(S.masteryRate)}</b></a>
          <a class="an-home-num" href="#/analytics?tab=levels" data-an-home-stat="original"><span>一般字義掌握率</span><b>${pct(S.originalRate)}</b></a>
          <a class="an-home-num" href="#/analytics?tab=diag" data-an-home-stat="weak"><span>待加強字義</span><b>${fmtNum(weak)}</b></a>
        </div>
        ${adv ? `<p class="an-home-tip" data-an-home-tip="${esc(adv.key)}">${esc(adv.text)}</p>` : ''}
      </section>`;
  }

  /* 智慧複習今日狀態：只讀取既有 FSRS 引擎的結果 (buildToday／todayStats)，首頁摘要與複習卡片共用同一次計算 */
  function reviewInfo() {
    if (!srs.isReady()) return null;
    const now = Date.now();
    const ps = peekReview();
    const active = ps && ps.status === 'active';
    const s = getSrsSettings();
    const ts = M.todayStats(srs.getLogs(), now);
    const plan = M.buildToday(srs.ctx(now), { ...s, reviewsPerDay: effectiveReviewLimit(s, dayIndex(now)) }, { newDone: ts.newDone, reviewDone: ts.reviewDone });
    const due = plan.counts.review + plan.counts.relearning + plan.counts.learning;
    const started = srs.allStates().length > 0;
    let next = null;
    if (!plan.order.length) srs.allStates().forEach(st => { if (st.due > now && (!next || st.due < next)) next = st.due; });
    return { now, ps, active, ts, plan, due, started, next };
  }

  function reviewCard(info) {
    if (!info) return '';
    const { now, ps, active, ts, plan, due, started, next } = info;
    const t = active ? rvTally(ps) : null;
    const desc = active
      ? `上一輪已完成 <strong>${fmtNum(t.handled)}</strong> / ${fmtNum(t.total)} 張(${esc(relTime(ps.lastActionAt || ps.updatedAt))})，沒完成的字義不會消失。`
      : !started
        ? '依妳每個字義的記憶狀態自動安排複習時間(FSRS 演算法)。第一次使用會先介紹幾個新字義。'
        : plan.order.length
          ? `<span class="rv-home-nums"><span>今天待複習 <b>${fmtNum(due)}</b></span><span>新字義 <b>${fmtNum(plan.counts.fresh)}</b></span><span>已完成 <b>${fmtNum(ts.reviewed)}</b></span></span>`
          : `今天的複習都完成了${next ? `，下一個複習：${esc(fmtDue(next, now))}` : ''}。`;
    return `<section class="card resume rv-home" aria-labelledby="h-rv-home" data-rv-home="${active ? 'active' : plan.order.length ? 'todo' : 'done'}">
        <div class="resume-icon">${icon('refresh')}</div>
        <div class="resume-body">
          <h2 class="resume-title" id="h-rv-home">${active ? '繼續智慧複習' : '今日智慧複習'}</h2>
          <p class="resume-desc">${desc}</p>
        </div>
        ${active
          ? `<a class="btn primary" href="#/review?resume=1">繼續上次複習${icon('arrow-right')}</a>`
          : plan.order.length
            ? `<a class="btn primary" href="#/review?start=1">開始今日複習${icon('arrow-right')}</a>`
            : `<a class="btn" href="#/review">查看智慧複習</a>`}
      </section>`;
  }

  /* ---------------- Phase 5.2 (U-03)：首屏「今天從這裡開始」 ----------------
     依既有紀錄決定一個主要行動 (接續未交卷測驗 → 接續複習 → 接續單字卡 → 今日複習 → 第一次學習 → 自我測驗)；
     只是連結，不會自動開始、不改變任何排程或測驗規則。另外提供單字卡／智慧複習／自我測驗直達入口。 */
  function primaryAction(rv) {
    const d = qstore.peekDraft();
    if (d) return { key: 'quiz-draft', route: 'quiz', title: '繼續未完成的測驗', desc: `妳有一份尚未完成的${d.style === 'exam' ? '考試' : '練習'}模式測驗(${fmtNum(d.questions.length)} 題)。進度已自動儲存。`, href: `#/quiz?run=${encodeURIComponent(d.attemptId)}`, label: '繼續作答' };
    if (rv && rv.active) { const t = rvTally(rv.ps); return { key: 'review-resume', route: 'review', title: '繼續智慧複習', desc: `上次複習已完成 ${fmtNum(t.handled)}／${fmtNum(t.total)} 張，這次會從上次停下的位置繼續。`, href: '#/review?resume=1', label: '繼續上次複習' }; }
    const fs = peekFlashcards();
    if (fs && fs.status === 'active') { const t = fcTally(fs); return { key: 'flashcards-resume', route: 'flashcards', title: '繼續單字卡練習', desc: `${MODE_LABEL[fs.config && fs.config.mode] || '單字卡'}・已完成 ${fmtNum(t.handled)} / ${fmtNum(t.total)} 張。`, href: '#/flashcards?resume=1', label: '繼續練習' }; }
    if (rv && rv.plan.order.length && rv.started) return { key: 'review-today', route: 'review', title: '今日智慧複習', desc: rv.due ? `今天有 ${fmtNum(rv.due)} 個字義待複習${rv.plan.counts.fresh ? `，以及 ${fmtNum(rv.plan.counts.fresh)} 個新字義` : ''}。` : `今天有 ${fmtNum(rv.plan.counts.fresh)} 個新字義可以學習。`, href: '#/review?start=1', label: '開始今日複習' };
    if (rv && rv.plan.order.length) return { key: 'first-study', route: 'review', title: '開始第一次學習', desc: '智慧複習會先介紹幾個新字義，之後依妳記得的程度自動安排複習時間。也可以先到分級字庫瀏覽。', href: '#/review?start=1', label: '開始學習新字義' };
    return { key: 'quiz', route: 'quiz', title: rv && rv.started ? '今天的複習都完成了' : '準備開始自我測驗', desc: rv && rv.started ? `用自我測驗看看哪些字義還需要練習。${rv.next ? `下次複習：${fmtDue(rv.next, rv.now)}。` : ''}` : '用多種題型檢查學習成果，答錯的字義會自動記入錯題本。', href: '#/quiz', label: '開始測驗' };
  }
  function todayHTML(st, rv) {
    const a = primaryAction(rv);
    const direct = [['flashcards', '#/flashcards', '單字卡', 'cards'], ['review', '#/review', '智慧複習', 'refresh'], ['quiz', '#/quiz', '自我測驗', 'target']].filter(x => x[0] !== a.route);
    const last = qstore.allAttempts().find(x => x.status === 'submitted');
    const done = qstore.allAttempts().filter(x => x.status === 'submitted').length;
    const kpi = (k, label, value, foot, href) => `<a class="home-kpi" href="${href}" data-kpi="${k}"><span class="home-kpi-label">${label}</span><span class="home-kpi-value">${value}</span><span class="home-kpi-foot">${foot}</span></a>`;
    return `<section class="card home-today" aria-labelledby="h-today" data-home-today="${a.key}">
        <div class="home-today-main">
          <h2 class="home-today-title" id="h-today">${esc(a.title)}</h2>
          <p class="home-today-desc">${esc(a.desc)}</p>
          <a class="btn primary home-today-go" href="${a.href}" data-home-primary="${a.key}">${esc(a.label)}${icon('arrow-right')}</a>
          <div class="home-direct" role="group" aria-label="學習功能捷徑">${direct.map(([k, h, l, i]) => `<a class="btn home-direct-link" href="${h}" data-home-direct="${k}">${icon(i)}${l}</a>`).join('')}</div>
        </div>
        <div class="home-kpis" aria-label="學習摘要">
          ${kpi('due', '待複習字義', rv ? fmtNum(rv.due) : '—', rv ? (rv.started ? `新字義 ${fmtNum(rv.plan.counts.fresh)}` : '尚未開始複習') : '複習排程讀取中', '#/review')}
          ${kpi('learned', '已學字義', fmtNum(st.learnedSenses), `可學習 ${fmtNum(st.senses)} 個字義`, '#/analytics?tab=levels')}
          ${kpi('quiz', '測驗紀錄', `${fmtNum(done)}<span class="unit">次</span>`, last ? `最近一次 ${last.score && last.score.pct != null ? last.score.pct + ' 分' : '—'}` : '尚未測驗', '#/quiz?tab=history')}
          ${kpi('fav', '收藏詞條', fmtNum(st.favEntries), st.favSenses ? `收藏字義 ${fmtNum(st.favSenses)}` : '還沒有收藏', '#/my')}
        </div>
      </section>`;
  }
  function shortcutsHTML() {
    const open = notebookItems(bySense(qstore.allResults()), qstore.getNotes()).filter(x => !x.hidden && x.status !== 'improved').length;
    const sc = (k, href, i, label, note) => `<a class="home-sc" href="${href}" data-home-sc="${k}">${icon(i)}<span class="home-sc-label">${label}</span>${note ? `<span class="home-sc-note">${note}</span>` : ''}</a>`;
    return `<nav class="home-scs" aria-label="學習捷徑">
        ${sc('errors', '#/my?tab=errors', 'flag', '錯題本', open ? `${fmtNum(open)} 個字義待加強` : '')}
        ${sc('my', '#/my', 'star', '我的單字本', '')}
        ${sc('analytics', '#/analytics', 'chart', '學習分析', '')}
        ${sc('planner', '#/planner', 'calendar', '學習計畫', pstore.primaryPlan() ? '' : '尚未建立')}
      </nav>`;
  }

  /* Phase 5.2：首頁詳細學習統計 (字庫建置、學習統計、分析摘要、熟悉度分布、快速進入、各級進度、規則)；預設收合，記住上次狀態 */
  function detailsOpen() {
    const v = getSettings().homeDetails;
    if (v === 'open') return true;
    /* P01：詳細內容預設收合 (手機與桌面一致)；學生展開或收合後記住選擇 */
    return false;
  }
  function detailsFoldHTML(open) {
    return `<button type="button" class="home-fold home-details-fold" data-act="home-details" aria-expanded="${open}" aria-controls="home-details">
        <span class="home-fold-text">${open ? '收合詳細學習統計' : '展開詳細學習統計'}</span>${icon('chevron', 'home-fold-icon')}</button>`;
  }

  /* Phase 8：首頁學習功能卡片群組(接續上次瀏覽～單字卡練習)一次收合／展開；新使用者手機收合、電腦展開，之後記住上次狀態 */
  function toolsOpen() {
    const v = getSettings().homeTools;
    if (v === 'open') return true;
    if (v === 'closed') return false;
    return window.innerWidth >= 768;
  }
  function busyText() {
    const bits = [];
    const fs = peekFlashcards(); if (fs && fs.status === 'active') bits.push('單字卡');
    const ps = peekReview(); if (ps && ps.status === 'active') bits.push('智慧複習');
    if (qstore.peekDraft()) bits.push('測驗');
    return bits.length ? `有進行中的${bits.join('、')}` : '';
  }
  function foldHTML(open) {
    const busy = open ? '' : busyText();
    return `<button type="button" class="home-fold" data-act="home-fold" aria-expanded="${open}" aria-controls="home-tools" title="${open ? '收合學習功能卡片' : '展開學習功能卡片'}">
        <span class="home-fold-text">${open ? '收合學習功能' : '展開學習功能'}</span>${icon('chevron', 'home-fold-icon')}${busy ? `<span class="home-fold-dot" aria-hidden="true"></span><span class="sr-only">(${esc(busy)})</span>` : ''}
      </button>`;
  }
  function setFold(open, animate) {
    const box = root.querySelector('#home-tools');
    const btn = root.querySelector('[data-act="home-fold"]');
    if (!box || !btn) return;
    setSetting('homeTools', open ? 'open' : 'closed');
    const done = () => { box.hidden = !open; box.classList.remove('is-closing'); };
    btn.outerHTML = foldHTML(open);
    root.querySelector('[data-act="home-fold"]').focus({ preventScroll: true });
    if (open) {
      box.hidden = false;
      box.classList.remove('is-closing');
      if (animate && !reducedMotion()) { box.classList.remove('is-opening'); void box.offsetWidth; box.classList.add('is-opening'); }
    } else if (animate && !reducedMotion()) {
      box.classList.add('is-closing');
      setTimeout(done, 150);
    } else done();
  }

  function render() {
    const st = computeStats(data);
    const open = toolsOpen();
    const lv = getLastView();
    const lastEntry = lv && data.byId.get(lv.entryId);
    const weakEntries = data.entries.filter(e => (e.senses || []).some(s => store.getSenseLevel(s.senseId) === 1)).length;
    const vagueEntries = data.entries.filter(e => (e.senses || []).some(s => store.getSenseLevel(s.senseId) === 2)).length;
    const isNew = !st.learnedSenses && !st.favEntries;
    let rv = null;
    try { rv = reviewInfo(); } catch (e) { console.error(e); }
    const dOpen = detailsOpen();

    const tile = (label, value, foot, attrs = '') =>
      `<div class="card stat" ${attrs}><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`;

    root.innerHTML = `
    <div class="view">
      <header class="page-head home-head">
        <div>
          <p class="hero-eyebrow" lang="en">${esc(SITE.name)}</p>
          <h1 class="page-title">學習總覽</h1>
          <p class="hero-motto" lang="en">${esc(CREDIT.motto)}</p>
          <p class="page-desc">${isNew
            ? '歡迎使用！在字庫中為每個字義標記熟悉度，這裡會即時統計妳的學習進度。'
            : `首次學習 ${esc(fmtTime(st.firstStudiedAt))}｜最近學習 ${esc(fmtTime(st.lastStudiedAt))}`}</p>
        </div>
      </header>
      ${todayHTML(st, rv)}
      ${shortcutsHTML()}
      ${welcomeImportHTML()}
      ${guideCardHTML()}
      ${backupReminderHTML()}
      <div class="home-folds">
        <a class="btn ghost home-lib" href="#/library">${icon('book')}瀏覽分級字庫</a>
        ${foldHTML(open)}
      </div>

      <div class="home-tools" id="home-tools" ${open ? '' : 'hidden'}>
      <section class="card resume" aria-labelledby="h-resume">
        <div class="resume-icon">${icon('clock')}</div>
        <div class="resume-body">
          <h2 class="resume-title" id="h-resume">接續上次瀏覽</h2>
          ${lastEntry
            ? `<p class="resume-desc">上次看到 <strong class="resume-word">${esc(lastEntry.headword)}</strong>(${lv.view === 'my' ? '我的單字本' : '分級字庫'}・${esc(relTime(lv.at))})</p>`
            : `<p class="resume-desc">還沒有瀏覽紀錄。開始瀏覽字庫後，這裡會記住妳看到的位置。</p>`}
        </div>
        ${lastEntry
          ? `<button type="button" class="btn primary" data-act="resume">繼續${icon('arrow-right')}</button>`
          : `<a class="btn" href="#/library">從 A 開始</a>`}
      </section>

      ${planHomeCard()}
      ${reviewCard(rv)}
      ${quizCard()}
      ${flashcardCard()}
      </div>

      <div class="home-folds">${detailsFoldHTML(dOpen)}</div>
      <div class="home-details" id="home-details" ${dOpen ? '' : 'hidden'}>
      ${contentStatusHTML(data)}

      <section class="section" aria-labelledby="h-stats">
        <div class="section-head"><h2 class="section-title" id="h-stats">學習統計</h2><span class="section-note">只計算已核准字義 (可學習範圍)，依個別字義的熟悉度即時計算</span></div>
        <div class="stats">
          ${tile('可學習詞條', fmtNum(st.entries), `官方 ${fmtNum(data.counts.official)} 詞條中已有核准字義`, 'data-stat="entries"')}
          ${tile('可學習字義', fmtNum(st.senses), `一般 ${fmtNum(data.counts.original)}・熟字僻義 ${fmtNum(st.senses - data.counts.original)}`, 'data-stat="senses"')}
          ${tile('已學習詞條', fmtNum(st.learnedEntries), `占全部 ${fmtPct(st.learnedEntries, st.entries)}`, 'data-stat="learnedEntries"')}
          ${tile('已熟練詞條', fmtNum(st.masteredEntries), '所有字義皆已熟練', 'data-stat="masteredEntries"')}
          ${tile('已熟練字義', fmtNum(st.masteredSenses), `已學習字義 ${fmtNum(st.learnedSenses)}`, 'data-stat="masteredSenses"')}
          ${tile('尚未學習', fmtNum(st.unlearnedEntries) + '<span class="unit">詞條</span>', `${fmtNum(st.unlearnedSenses)} 個字義尚未標記`, 'data-stat="unlearned"')}
          ${tile('個人收藏', fmtNum(st.favEntries) + '<span class="unit">詞條</span>', `其中個別收藏字義 ${fmtNum(st.favSenses)} 個`, 'data-stat="fav"')}
          ${tile('字義掌握率', fmtPct(st.masteredSenses, st.senses), `已熟練 ${fmtNum(st.masteredSenses)} / ${fmtNum(st.senses)} 個字義`, 'data-stat="mastery"')}
        </div>
      </section>
      ${analyticsCard()}

      <section class="section" aria-labelledby="h-dist">
        <div class="section-head"><h2 class="section-title" id="h-dist">字義熟悉度分布</h2><span class="section-note">點選各級可直接查看該熟悉度的字義</span></div>
        <div class="card progress-card">
          <div class="dist-bar" role="img" aria-label="${LEVELS.map(l => `${l.label} ${st.senseDist[l.value]} 個字義`).join('，')}">
            ${LEVELS.map(l => st.senseDist[l.value] ? `<span class="lv-${l.value}" style="width:${(st.senseDist[l.value] / st.senses) * 100}%"></span>` : '').join('')}
          </div>
          <div class="dist-legend">
            ${LEVELS.map(l => `<button type="button" class="dist-item" data-level="${l.value}">
              <span class="top"><span class="lv-dot lv-${l.value}"></span>${l.label}</span>
              <span class="num">${fmtNum(st.senseDist[l.value])}</span>
              <span class="pct">${fmtPct(st.senseDist[l.value], st.senses)}</span>
            </button>`).join('')}
          </div>
        </div>
      </section>

      <section class="section" aria-labelledby="h-quick">
        <div class="section-head"><h2 class="section-title" id="h-quick">快速進入</h2></div>
        <div class="quick">
          <button type="button" class="quick-item" data-quick="weak">
            <span class="qi-icon">${icon('target')}</span>
            <span><span class="qi-title">不熟悉單字清單</span><span class="qi-desc">${weakEntries ? `${fmtNum(weakEntries)} 個詞條有標記為「不熟悉」的字義` : '目前沒有標記為「不熟悉」的字義'}</span></span>
          </button>
          <button type="button" class="quick-item" data-quick="vague">
            <span class="qi-icon">${icon('refresh')}</span>
            <span><span class="qi-title">模糊印象清單</span><span class="qi-desc">${vagueEntries ? `${fmtNum(vagueEntries)} 個詞條有標記為「模糊印象」的字義` : '目前沒有標記為「模糊印象」的字義'}</span></span>
          </button>
          <button type="button" class="quick-item" data-quick="new">
            <span class="qi-icon">${icon('shuffle')}</span>
            <span><span class="qi-title">隨機學習新詞條</span><span class="qi-desc">從 ${fmtNum(st.unlearnedEntries)} 個尚未學習的詞條隨機開始</span></span>
          </button>
          <a class="quick-item" href="#/my">
            <span class="qi-icon">${icon('star')}</span>
            <span><span class="qi-title">我的單字本</span><span class="qi-desc">${st.favEntries ? `${fmtNum(st.favEntries)} 個收藏詞條` : '還沒有收藏'}</span></span>
          </a>
        </div>
      </section>

      <section class="section" aria-labelledby="h-years">
        <div class="section-head"><h2 class="section-title" id="h-years">各級學習進度</h2><span class="section-note">Level 1～6 依大考中心高中英文參考詞彙表；只計算已核准字義</span></div>
        <div class="table-wrap"><div class="card">
          <table class="year-table">
            <thead><tr><th scope="col">級別</th><th scope="col" class="num">官方詞條</th><th scope="col" class="num">可學習詞條</th><th scope="col" class="num">核准字義</th><th scope="col" class="num hide-sm">已學習</th><th scope="col" class="num">已熟練</th><th scope="col" class="hide-sm">熟悉度分布</th><th scope="col"><span class="sr-only">操作</span></th></tr></thead>
            <tbody>
              ${st.byYear.map(r => { const ls = data.levelStats[r.year] || {}; return `<tr data-row-year="${r.year}">
                <th scope="row"><strong>${esc(ceecLabel(r.year))}</strong></th>
                <td class="num">${fmtNum(ls.official || 0)}</td>
                <td class="num">${fmtNum(ls.contentEntries || 0)}</td>
                <td class="num">${fmtNum(r.senses)}</td>
                <td class="num hide-sm">${fmtNum(r.learned)}</td>
                <td class="num">${fmtNum(r.mastered)}<span class="pct-sm">${fmtPct(r.mastered, r.senses)}</span></td>
                <td class="hide-sm">${r.senses ? `<div class="mini-bar" role="img" aria-label="${LEVELS.map(l => `${l.label} ${r.dist[l.value]}`).join('，')}">${LEVELS.map(l => r.dist[l.value] ? `<span class="lv-${l.value}" style="width:${(r.dist[l.value] / r.senses) * 100}%"></span>` : '').join('')}</div>` : '<span class="muted">教材建置中</span>'}</td>
                <td class="act"><button type="button" class="btn sm" data-year="${r.year}">查看</button></td>
              </tr>`; }).join('')}
            </tbody>
          </table>
        </div></div>
      </section>

      <section class="section" aria-labelledby="h-rules">
        <details class="home-rules"><summary class="section-head"><h2 class="section-title" id="h-rules">熟悉度計算規則</h2><span class="section-note">點選展開</span></summary>
        <div class="card rules">
          <ol>${RULES.map(r => `<li>${esc(r)}</li>`).join('')}</ol>
        </div></details>
      </section>
      </div>

    </div>`;
  }

  function onClick(e) {
    if (e.target.closest('[data-act="home-fold"]')) { setFold(!toolsOpen(), true); return; }
    if (e.target.closest('[data-act="home-details"]')) {
      const open = !detailsOpen();
      setSetting('homeDetails', open ? 'open' : 'closed');
      const box = root.querySelector('#home-details');
      if (box) box.hidden = !open;
      const b = root.querySelector('[data-act="home-details"]');
      if (b) { b.outerHTML = detailsFoldHTML(open); root.querySelector('[data-act="home-details"]').focus({ preventScroll: true }); }
      return;
    }
    if (handleWelcomeClick(e, render) || handleGuideClick(e, render) || handleReminderClick(e, render)) return;
    const pc = e.target.closest('[data-act="plan-continue"]');
    if (pc) { const p = pstore.getPlan(pc.dataset.plan); if (p) launchTask(p, pc.dataset.task); return; }
    if (e.target.closest('[data-act="resume"]')) {
      const lv = getLastView();
      if (!lv) return;
      setPendingScroll(lv.entryId);
      const hash = lv.view === 'my' ? '#/my' : '#/library';
      if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = hash;
      return;
    }
    const lv = e.target.closest('[data-level]');
    if (lv) { openLibraryWith({ levels: [Number(lv.dataset.level)] }); return; }
    const yr = e.target.closest('[data-year]');
    if (yr) { openLibraryWith({ ceecLevels: [Number(yr.dataset.year)], sort: 'ceec' }); return; }
    const q = e.target.closest('[data-quick]');
    if (!q) return;
    if (q.dataset.quick === 'weak') openLibraryWith({ levels: [1], sort: 'alpha' });
    if (q.dataset.quick === 'vague') openLibraryWith({ levels: [2], sort: 'alpha' });
    if (q.dataset.quick === 'new') openLibraryWith({ learned: 'unlearned', sort: 'random', seed: 1 + Math.floor(Math.random() * 2147483646) });
  }
  root.addEventListener('click', onClick);

  const unsub = store.subscribe(evt => { if (evt.type !== 'saved' && evt.type !== 'error') render(); });
  const unsubSrs = srs.subscribe(evt => { if (evt.type !== 'rate' && evt.type !== 'undo') render(); });
  const unsubQz = qstore.subscribe(evt => { if (evt.type !== 'notes' && evt.type !== 'reports') render(); });
  let plTimer = null;
  const unsubPl = planner.subscribe(() => { clearTimeout(plTimer); plTimer = setTimeout(() => { const y = window.scrollY; render(); window.scrollTo(0, y); }, 150); });
  /* 學習分析的摘要在其他分頁同步紀錄後也會更新(只重繪摘要卡片) */
  const unsubAn = analytics.subscribe(evt => { if (evt.type !== 'update') return; clearTimeout(plTimer); plTimer = setTimeout(() => { const el = root.querySelector('[data-an-home]'); if (el) { const tmp = document.createElement('div'); tmp.innerHTML = analyticsCard(); if (tmp.firstElementChild) el.replaceWith(tmp.firstElementChild); } }, 400); });
  render();
  return { destroy() { unsub(); unsubSrs(); unsubQz(); unsubPl(); unsubAn(); clearTimeout(plTimer); root.removeEventListener('click', onClick); } };
}
