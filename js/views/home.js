/* ==========================================================================
   學習總覽(Dashboard)：所有數字皆由字庫與個人紀錄即時計算；新使用者從 0 開始
   Phase 5.2 定稿版面：標語與學習時間 → 瀏覽分級字庫 → 字庫與學習進度四格 → 接續學習 → 四個捷徑 → 詳細學習統計 (預設收合)
   標題列右側：資料與版本膠囊 (平時顯示目前版本，有已下載完成的新版時改為「有新版本」)，點開「資料與版本」面板檢查／套用更新
   ========================================================================== */
import * as store from '../store.js';
import { LEVELS } from '../levels.js';
import { getData } from '../data.js';
import { getLastView, getSettings, setSetting } from '../settings.js';
import { guideCardHTML, handleGuideClick } from '../guide.js';
import { backupReminderHTML, handleReminderClick, welcomeImportHTML, handleWelcomeClick } from '../backup.js';
import { computeStats, RULES } from '../progress.js';
import { esc, icon, fmtNum, fmtPct, fmtTime, modal } from '../ui.js';
import * as pwa from '../pwa.js';
import { openLibraryWith, setPendingScroll } from '../nav.js';
import { CREDIT, SITE } from '../site.js';
import { ceecLabel } from '../ids.js';
import { peek as peekFlashcards, tally as fcTally } from '../flashcards/session.js';
import * as srs from '../srs/engine.js';
import * as M from '../srs/model.js';
import { peek as peekReview, tally as rvTally } from '../srs/session.js';
import { getSrsSettings, effectiveReviewLimit } from '../srs/settings.js';
import { dayIndex, fmtDue } from '../srs/time.js';
import * as qstore from '../quiz/qstore.js';
import { bySense, notebookItems } from '../quiz/notebook.js';

/* 字庫建置進度 (放在詳細統計「各級學習進度」最前面)：官方總數、完整核准詞條、核准字義、實際可學習範圍 (全部依資料計算) */
function contentStatusHTML(data) {
  const c = data.counts;
  const ready = data.readyLevels;
  const range = ready.length ? ready.map(ceecLabel).join('、') : '尚未開放';
  return `<div class="stats content-stats">
          <div class="card stat" data-content="official"><div class="stat-label">官方詞條</div><div class="stat-value">${fmtNum(c.official)}</div><div class="stat-foot">大考中心高中英文參考詞彙表 Level 1～6</div></div>
          <div class="card stat" data-content="complete"><div class="stat-label">已完成教材詞條</div><div class="stat-value">${fmtNum(c.completeEntries)}</div><div class="stat-foot">全部字義皆已核准</div></div>
          <div class="card stat" data-content="senses"><div class="stat-label">已核准字義</div><div class="stat-value">${fmtNum(c.approvedSenses)}</div><div class="stat-foot">${fmtNum(c.contentEntries)} 個詞條已有核准字義</div></div>
          <div class="card stat" data-content="range"><div class="stat-label">可學習範圍</div><div class="stat-value stat-value-sm">${esc(range)}</div><div class="stat-foot">${c.contentEntries ? `共 ${fmtNum(c.contentEntries)} 個詞條、${fmtNum(c.approvedSenses)} 個字義` : '教材建置中，目前可瀏覽官方詞頭、詞性及級別'}</div></div>
        </div>`;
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

  /* 智慧複習今日狀態：只讀取既有 FSRS 引擎的結果 (buildToday／todayStats)，四格摘要與接續學習共用同一次計算 */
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

  /* ---------------- 接續學習 (Phase 5.2 定稿) ----------------
     沿用既有下一步判斷 (接續未交卷測驗 → 接續複習 → 接續單字卡 → 今日複習 → 第一次學習 → 自我測驗)；
     只是連結，不會自動開始、不改變任何排程或測驗規則。text 為卡片上的一行狀態，title 供讀屏辨識區塊。 */
  function primaryAction(rv) {
    const d = qstore.peekDraft();
    if (d) return { key: 'quiz-draft', title: '繼續未完成的測驗', text: `妳有一份尚未完成的${d.style === 'exam' ? '考試' : '練習'}模式測驗(${fmtNum(d.questions.length)} 題)`, href: `#/quiz?run=${encodeURIComponent(d.attemptId)}`, label: '繼續作答' };
    if (rv && rv.active) { const t = rvTally(rv.ps); return { key: 'review-resume', title: '繼續智慧複習', text: `上次複習已完成 ${fmtNum(t.handled)}／${fmtNum(t.total)} 張`, href: '#/review?resume=1', label: '繼續上次複習' }; }
    const fs = peekFlashcards();
    if (fs && fs.status === 'active') { const t = fcTally(fs); return { key: 'flashcards-resume', title: '繼續單字卡練習', text: `上次單字卡練習已完成 ${fmtNum(t.handled)}／${fmtNum(t.total)} 張`, href: '#/flashcards?resume=1', label: '繼續練習' }; }
    if (rv && rv.plan.order.length && rv.started) return { key: 'review-today', title: '今日智慧複習', text: rv.due ? `今天有 ${fmtNum(rv.due)} 個字義待複習${rv.plan.counts.fresh ? `，以及 ${fmtNum(rv.plan.counts.fresh)} 個新字義` : ''}` : `今天有 ${fmtNum(rv.plan.counts.fresh)} 個新字義可以學習`, href: '#/review?start=1', label: '開始今日複習' };
    if (rv && rv.plan.order.length) return { key: 'first-study', title: '開始第一次學習', text: '智慧複習會先介紹幾個新字義，之後依妳記得的程度自動安排複習時間', href: '#/review?start=1', label: '開始學習新字義' };
    return { key: 'quiz', title: rv && rv.started ? '今天的複習都完成了' : '準備開始自我測驗', text: rv && rv.started ? `今天的複習都完成了${rv.next ? `，下次複習：${fmtDue(rv.next, rv.now)}` : ''}` : '用多種題型檢查學習成果，答錯的字義會自動記入錯題本', href: '#/quiz', label: '開始測驗' };
  }
  function nextHTML(rv) {
    const a = primaryAction(rv);
    return `<section class="card home-next" aria-label="${esc(a.title)}" data-home-today="${a.key}">
        <p class="home-next-text" id="home-next-text">${esc(a.text)}</p>
        <a class="btn primary home-today-go" href="${a.href}" data-home-primary="${a.key}" aria-describedby="home-next-text">${esc(a.label)}${icon('arrow-right')}</a>
      </section>`;
  }

  /* 四格「字庫與學習進度」：字庫收錄、可學字義、已學字義 (進度)、待複習字義；全部由字庫與個人紀錄即時計算 */
  function progressHTML(st, rv) {
    const card = (k, label, value, unit, foot) => `<div class="card home-stat" data-hstat="${k}"><span class="home-stat-label">${label}</span><span class="home-stat-value"><b>${value}</b><span class="unit">${unit}</span></span>${foot ? `<span class="home-stat-foot">${foot}</span>` : ''}</div>`;
    return `<section class="section home-progress" aria-labelledby="h-progress">
        <h2 class="section-title" id="h-progress">字庫與學習進度</h2>
        <div class="home-stats">
          ${card('entries', '字庫收錄', fmtNum(data.entries.length), '個詞條', '')}
          ${card('senses', '可學字義', fmtNum(st.senses), '個字義', '')}
          ${card('learned', '已學字義', fmtNum(st.learnedSenses), '個字義', `進度 <span class="frac">${fmtNum(st.learnedSenses)}／${fmtNum(st.senses)}</span>`)}
          ${card('due', '待複習字義', rv ? fmtNum(rv.due) : '—', '個字義', rv ? '' : '複習排程讀取中')}
        </div>
      </section>`;
  }

  function shortcutsHTML(open) {
    const sc = (k, href, i, label, note) => `<a class="home-sc" href="${href}" data-home-sc="${k}">${icon(i)}<span class="home-sc-label">${label}</span>${note ? `<span class="home-sc-note">${note}</span>` : ''}</a>`;
    return `<nav class="home-scs" aria-label="學習捷徑">
        ${sc('errors', '#/my?tab=errors', 'flag', '錯題本', open ? `${fmtNum(open)} 個字義待加強` : '')}
        ${sc('my', '#/my', 'star', '我的單字本', '')}
        ${sc('analytics', '#/analytics', 'chart', '學習分析', '')}
        ${sc('planner', '#/planner', 'calendar', '學習計畫', '')}
      </nav>`;
  }

  /* 詳細學習統計：預設收合，記住使用者的展開選擇 (settings.v1 選填欄位 homeDetails) */
  function detailsOpen() { return getSettings().homeDetails === 'open'; }
  function detailsFoldHTML(open) {
    return `<button type="button" class="home-fold home-details-fold" data-act="home-details" aria-expanded="${open}" aria-controls="home-details">
        <span class="home-fold-text">${open ? '收合詳細學習統計' : '展開詳細學習統計'}</span>${icon('chevron', 'home-fold-icon')}</button>`;
  }

  /* 首次／最近學習時間：窄螢幕或大字級時自然換行 (分隔線只出現在同一行的兩段之間) */
  function timesHTML(st) {
    const t = (label, ts) => `<span class="home-time">${label} <time datetime="${new Date(ts).toISOString()}">${esc(fmtTime(ts))}</time></span>`;
    return `<div class="home-times"><p class="home-times-row">${t('首次學習', st.firstStudiedAt)}${t('最近學習', st.lastStudiedAt)}</p></div>`;
  }

  /* 個人學習紀錄：測驗、錯題、收藏及字義掌握等細項；另保留「接續上次瀏覽」 */
  function personalHTML(st, rv, open) {
    const tile = (k, label, value, foot) => `<div class="card stat" data-stat="${k}"><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`;
    const subs = qstore.allAttempts().filter(x => x.status === 'submitted');
    const last = subs[0];
    const lv = getLastView();
    const lastEntry = lv && data.byId.get(lv.entryId);
    return `<section class="section" aria-labelledby="h-personal">
        <div class="section-head"><h2 class="section-title" id="h-personal">個人學習紀錄</h2><span class="section-note">依妳在本機的學習紀錄即時計算</span></div>
        <div class="stats">
          ${tile('quiz', '測驗紀錄', `${fmtNum(subs.length)}<span class="unit">次</span>`, last ? `最近一次 ${last.score && last.score.pct != null ? last.score.pct + ' 分' : '—'}` : '尚未測驗')}
          ${tile('errors', '錯題本', `${fmtNum(open)}<span class="unit">個字義</span>`, open ? '待加強' : '目前沒有待加強的字義')}
          ${tile('fav', '收藏詞條', `${fmtNum(st.favEntries)}<span class="unit">詞條</span>`, st.favSenses ? `另有個別收藏字義 ${fmtNum(st.favSenses)} 個` : '還沒有個別收藏的字義')}
          ${tile('reviewToday', '今日已複習', `${rv ? fmtNum(rv.ts.reviewed) : '—'}<span class="unit">張</span>`, rv && rv.started ? `今日新字義 ${fmtNum(rv.plan.counts.fresh)} 個待學` : '尚未開始智慧複習')}
          ${tile('learnedEntries', '已學習詞條', fmtNum(st.learnedEntries), `占全部 ${fmtPct(st.learnedEntries, st.entries)}`)}
          ${tile('masteredSenses', '已熟練字義', fmtNum(st.masteredSenses), `字義掌握率 ${fmtPct(st.masteredSenses, st.senses)}`)}
          ${tile('masteredEntries', '已熟練詞條', fmtNum(st.masteredEntries), '所有字義皆已熟練')}
          ${tile('unlearned', '尚未學習', `${fmtNum(st.unlearnedEntries)}<span class="unit">詞條</span>`, `${fmtNum(st.unlearnedSenses)} 個字義尚未標記`)}
        </div>
        <div class="card resume home-lastview">
          <div class="resume-icon">${icon('clock')}</div>
          <div class="resume-body">
            <h3 class="resume-title">接續上次瀏覽</h3>
            ${lastEntry
              ? `<p class="resume-desc">上次看到 <strong class="resume-word">${esc(lastEntry.headword)}</strong>(${lv.view === 'my' ? '我的單字本' : '分級字庫'}・${esc(relTime(lv.at))})</p>`
              : '<p class="resume-desc">還沒有瀏覽紀錄。開始瀏覽字庫後，這裡會記住妳看到的位置。</p>'}
          </div>
          ${lastEntry ? `<button type="button" class="btn" data-act="resume">繼續瀏覽${icon('arrow-right')}</button>` : ''}
        </div>
      </section>`;
  }

  /* ---------- 資料與版本：標題列右側膠囊＋面板 (更新流程全部沿用 pwa.js：先儲存進度、學生確認後才切換新版) ---------- */
  let senseCount = 0;        // 「字庫資料」字義數：與四格「可學字義」同一次計算
  let closePanel = null;
  function verPillInner() {
    const s = pwa.state();
    if (s.waiting) return { cls: 'home-ver is-new', html: `${icon('refresh')}<span>有新版本</span>`, label: '有新版本，點一下查看並更新' };
    return { cls: 'home-ver', html: `${icon(s.online ? 'check' : 'wifi-off')}<span>v${esc(SITE.version)}</span>`, label: `資料與版本：目前 v${SITE.version}，點一下檢查更新` };
  }
  function verPillHTML() {
    const p = verPillInner();
    return `<button type="button" class="${p.cls}" data-act="ver" aria-haspopup="dialog" aria-label="${esc(p.label)}">${p.html}</button>`;
  }
  function paintPill() {
    const b = root.querySelector('[data-act="ver"]');
    if (!b) return;
    const p = verPillInner();
    b.className = p.cls; b.innerHTML = p.html; b.setAttribute('aria-label', p.label);
  }
  const CHECK_TEXT = { none: '已是最新版本', installing: '正在下載新版，完成後會在這裡顯示', offline: '目前離線，無法檢查更新', error: '暫時無法檢查更新，請稍後再試', unsupported: '這個瀏覽器不支援自動更新檢查' };
  function openVersionPanel() {
    if (closePanel) return;
    let busy = false, result = '', off, news = [], mode = '', unsubP = null;
    const statusText = s => {
      if (s.waiting) { const v = s.waitingInfo && s.waitingInfo.version; return `新版${v && v !== SITE.version ? ` v${v} ` : ''}已下載完成，可以更新`; }
      if (busy) return '檢查中…';
      if (result && CHECK_TEXT[result]) return CHECK_TEXT[result];
      if (!s.supported) return '這個瀏覽器不支援自動更新檢查';
      return '網站會在背景自動檢查新版';
    };
    const offText = s => {
      if (!s.supported) return location.protocol === 'file:' ? '以檔案方式開啟時無法離線使用' : '這個瀏覽器不支援離線使用';
      if (off === undefined) return '讀取中…';
      if (!off) return '正在準備離線檔案…';
      return off.ready ? '已完成，可離線使用' : `未完成：缺少 ${fmtNum(off.missing.length)} 個檔案`;
    };
    const lastText = () => { const t = pwa.lastCheck(); return t ? `${relTime(t)} (${fmtTime(t)})` : '尚未檢查'; };
    const body = `<dl class="kv ver-kv">
        <dt>目前版本</dt><dd data-k="ver">v${esc(SITE.version)}</dd>
        <dt>更新狀態</dt><dd data-k="status" aria-live="polite"></dd>
        <dt>上次檢查</dt><dd data-k="last"></dd>
        <dt>字庫資料</dt><dd data-k="data">${fmtNum(data.entries.length)} 個詞條・${fmtNum(senseCount)} 個字義</dd>
        <dt>離線檔案</dt><dd data-k="offline"></dd>
      </dl>
      <p class="ver-note" data-k="net" hidden>目前離線，連上網路後才能檢查更新。學習紀錄一直儲存在這台裝置，不受影響。</p>
      <div data-k="news"></div>
      <a class="ver-link" href="#/settings?section=offline" data-ver="settings">離線與 App 設定${icon('chevron')}</a>`;
    modal({
      title: '資料與版本', cls: 'ver-sheet', html: body, actions: [],
      onRender(wrap, done) {
        closePanel = done;
        const $ = k => wrap.querySelector(`[data-k="${k}"]`);
        const acts = wrap.querySelector('.modal-actions');
        const paint = () => {
          const s = pwa.state();
          $('status').textContent = statusText(s);
          $('last').textContent = lastText();
          $('offline').textContent = offText(s);
          $('net').hidden = s.online || s.waiting;
          $('news').innerHTML = s.waiting && news.length ? `<details class="ver-news"><summary>更新內容${icon('chevron')}</summary>${news.map(v => `<h3 class="my-sub">v${esc(v.version)}・${esc(v.date || '')}</h3><p>${esc(v.title || '')}</p><ul>${(v.items || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')}</details>` : '';
          const m = s.waiting ? 'apply' : busy ? 'busy' : 'check';
          const canCheck = s.online && s.registered;
          if (m === mode && m !== 'check') return;
          const hadFocus = acts.contains(document.activeElement);
          mode = m;
          acts.innerHTML = m === 'apply'
            ? '<button type="button" class="btn ghost" data-ver="later">稍後</button><button type="button" class="btn primary" data-ver="apply">立即更新</button>'
            : `<button type="button" class="btn ghost" data-ver="log">版本更新紀錄</button><button type="button" class="btn primary" data-ver="check" ${busy || !canCheck ? 'disabled' : ''}>${icon('refresh', busy ? 'spin' : '')}${busy ? '檢查中…' : '檢查更新'}</button>`;
          if (hadFocus) { const f = acts.querySelector('.btn.primary:not([disabled])') || acts.querySelector('.btn'); if (f) f.focus(); }
        };
        const loadNews = () => { if (pwa.state().waiting && !news.length) pwa.whatsNew().then(l => { news = l || []; if (closePanel) paint(); }).catch(() => {}); };
        unsubP = pwa.onPwa(() => { if (!closePanel) return; paint(); loadNews(); });
        wrap.addEventListener('click', async e => {
          const b = e.target.closest('[data-ver]');
          if (!b) return;
          const k = b.dataset.ver;
          if (k === 'settings') { done(null); return; }     // 連結照常前往設定頁
          if (k === 'later') { done(null); return; }
          if (k === 'log') { done(null); location.hash = '#/settings?section=changelog'; return; }
          if (k === 'apply') { done(null); pwa.applyUpdate(); return; }
          if (k === 'check' && !busy) {
            busy = true; result = ''; paint();
            let r = 'error';
            try { r = await pwa.checkUpdate(); } catch (err) { r = 'error'; }
            busy = false; result = r === 'ready' ? '' : r;
            if (closePanel) { paint(); loadNews(); }
          }
        });
        paint(); loadNews();
        pwa.offlineStatus().then(v => { off = v; if (closePanel) paint(); }).catch(() => { off = null; if (closePanel) paint(); });
      },
    }).then(() => { closePanel = null; if (unsubP) unsubP(); });
  }

  function render() {
    const st = computeStats(data);
    senseCount = st.senses;
    let rv = null;
    try { rv = reviewInfo(); } catch (e) { console.error(e); }
    const dOpen = detailsOpen();
    const open = notebookItems(bySense(qstore.allResults()), qstore.getNotes()).filter(x => !x.hidden && x.status !== 'improved').length;
    const hasTimes = st.firstStudiedAt && st.lastStudiedAt;

    root.innerHTML = `
    <div class="view home-view">
      <header class="page-head home-head">
        <p class="hero-eyebrow" lang="en">${esc(SITE.name)}</p>
        <h1 class="page-title">學習總覽</h1>
        ${verPillHTML()}
        <p class="hero-motto" lang="en">${esc(CREDIT.motto)}</p>
        ${hasTimes ? timesHTML(st) : '<div class="home-times"><p class="home-times-row home-times-empty">開始學習後，這裡會顯示首次與最近學習時間。</p></div>'}
        <a class="btn home-lib" href="#/library">${icon('book')}瀏覽分級字庫</a>
      </header>
      ${progressHTML(st, rv)}
      ${nextHTML(rv)}
      ${shortcutsHTML(open)}
      ${welcomeImportHTML()}
      ${guideCardHTML()}
      ${backupReminderHTML()}
      <div class="home-folds">${detailsFoldHTML(dOpen)}</div>
      <div class="home-details" id="home-details" ${dOpen ? '' : 'hidden'}>

      <section class="section" aria-labelledby="h-years">
        <div class="section-head"><h2 class="section-title" id="h-years">各級學習進度</h2><span class="section-note">Level 1～6 依大考中心高中英文參考詞彙表；只計算已核准字義</span></div>
        ${contentStatusHTML(data)}
        <div class="table-wrap"><div class="card">
          <table class="year-table">
            <thead><tr><th scope="col">級別</th><th scope="col" class="num hide-sm">官方詞條</th><th scope="col" class="num hide-sm">可學習詞條</th><th scope="col" class="num"><span class="th-w">可學</span><span class="th-w">字義</span></th><th scope="col" class="num"><span class="th-w">已學</span><span class="th-w">字義</span></th><th scope="col" class="num"><span class="th-w">已熟練</span><span class="th-w">字義</span></th><th scope="col" class="hide-sm">熟悉度分布</th><th scope="col"><span class="sr-only">操作</span></th></tr></thead>
            <tbody>
              ${st.byYear.map(r => { const ls = data.levelStats[r.year] || {}; return `<tr data-row-year="${r.year}">
                <th scope="row"><strong>${esc(ceecLabel(r.year))}</strong></th>
                <td class="num hide-sm">${fmtNum(ls.official || 0)}</td>
                <td class="num hide-sm">${fmtNum(ls.contentEntries || 0)}</td>
                <td class="num" data-col="senses">${fmtNum(r.senses)}</td>
                <td class="num" data-col="learned">${fmtNum(r.learned)}</td>
                <td class="num" data-col="mastered">${fmtNum(r.mastered)}<span class="pct-sm">${fmtPct(r.mastered, r.senses)}</span></td>
                <td class="hide-sm">${r.senses ? `<div class="mini-bar" role="img" aria-label="${LEVELS.map(l => `${l.label} ${r.dist[l.value]}`).join('，')}">${LEVELS.map(l => r.dist[l.value] ? `<span class="lv-${l.value}" style="width:${(r.dist[l.value] / r.senses) * 100}%"></span>` : '').join('')}</div>` : '<span class="muted">教材建置中</span>'}</td>
                <td class="act"><button type="button" class="btn sm" data-year="${r.year}" aria-label="查看 ${esc(ceecLabel(r.year))} 的詞條">查看</button></td>
              </tr>`; }).join('')}
            </tbody>
          </table>
        </div></div>
      </section>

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
          ${st.unlearnedEntries ? `<div class="home-dist-more"><button type="button" class="btn sm" data-quick="new">${icon('shuffle')}隨機學習尚未學習的詞條</button></div>` : ''}
        </div>
      </section>

      ${personalHTML(st, rv, open)}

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
    if (e.target.closest('[data-act="ver"]')) { openVersionPanel(); return; }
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
    if (q.dataset.quick === 'new') openLibraryWith({ learned: 'unlearned', sort: 'random', seed: 1 + Math.floor(Math.random() * 2147483646) });
  }
  root.addEventListener('click', onClick);

  const unsub = store.subscribe(evt => { if (evt.type !== 'saved' && evt.type !== 'error') render(); });
  const unsubSrs = srs.subscribe(evt => { if (evt.type !== 'rate' && evt.type !== 'undo') render(); });
  const unsubQz = qstore.subscribe(evt => { if (evt.type !== 'notes' && evt.type !== 'reports') render(); });
  const unsubPwa = pwa.onPwa(paintPill);
  render();
  return { destroy() { unsub(); unsubSrs(); unsubQz(); unsubPwa(); if (closePanel) closePanel(null); root.removeEventListener('click', onClick); } };
}
