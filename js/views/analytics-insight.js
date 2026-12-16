/* ==========================================================================
   Phase 5.3C 學習分析「學習診斷」分頁 (#/analytics?tab=insight&view=<視圖>)
   五個視圖：總覽、弱點、詞條與字義、題型與級別、趨勢 (Design v2.0 原型的正式畫面，沿用 Phase 5.2 設計系統)。
   - 只讀：資料來自 js/analytics/live53.js (5.3A 統計＋5.3B 診斷＋既有 8 類弱點)；不寫入任何學習紀錄、FSRS 或設定。
   - 單一 asOf：一次分析只取一次時間；收到分析引擎 update 事件 (交卷、匯入、改善標記、隱藏、其他分頁更新) 才重算。
   - 篩選 (報表期間、官方級別、來源) 只放在網址，不另存設定；報表期間不影響固定 30 天的診斷。
   - 資料不足時顯示「證據不足」或「—」，不把未知顯示成 0%；長清單分批呈現 (不截斷資料)。
   - 推薦只把學生帶到既有入口：智慧複習、字庫、錯題本、指定題型練習 (要確認)；不組卷、不選題、不排程。
   ========================================================================== */
import * as live from '../analytics/live53.js';
import { DIAG, ACTION_LABEL, EVIDENCE_REASON_LABEL, TYPE_GROUPS, recommendations } from '../analytics/diagnose53.js';
import { TYPES, LISTENING_TYPES } from '../analytics/adapter53.js';
import { ENTRY_LABEL } from '../analytics/entry53.js';
import { TYPE_BY_KEY } from '../quiz/types.js';
import { levelLabel } from '../levels.js';
import { parts } from '../srs/time.js';
import { esc, icon, fmtNum } from '../ui.js';
import { previewFor, STATUS_TEXT, envNow, typeStatus } from './practice-entry.js';

export const VIEWS = Object.freeze([
  { key: 'overview', label: '總覽' },
  { key: 'weak', label: '弱點' },
  { key: 'senses', label: '詞條與字義' },
  { key: 'types', label: '題型與級別' },
  { key: 'trend', label: '趨勢' },
]);
const VIEW_KEYS = VIEWS.map(v => v.key);
export const PERIODS = Object.freeze([[7, '近 7 天'], [30, '近 30 天'], [90, '近 90 天'], ['all', '全部']]);
const SOURCES = Object.freeze([['all', '全部來源'], ['authored', '人工審查題 (Authored)'], ['derived', '程式組題 (Derived)'], ['other', '其他 (學測模擬、教師題等)']]);
const STATE = { insufficient: '證據不足', weak: '需要加強', building: '持續累積', stable: '觀察穩定' };
const STATE_CLS = { insufficient: '', weak: 'is-weak', building: 'is-building', stable: 'is-stable' };
const CONF = { insufficient: '不足', adequate: '足夠', higher: '較多證據' };
const BAND = { high: '高', watch: '留意', low: '低', unknown: '未知' };
const SIG = { Q: '測驗證據 Q', R: 'FSRS 可提取率 R', S: '自評熟悉度 S' };
const NB = { active: '錯題本：待加強', retested: '錯題本：已重測', improved: '錯題本：已改善 (不等於精熟)' };
const PAGE = 20;
const LISTEN = new Set(LISTENING_TYPES);
const pct = v => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v * 100)}%`);
const typeName = t => (TYPE_BY_KEY[t] ? TYPE_BY_KEY[t].label : t === 'unknown' ? '題型未知 (舊紀錄)' : t);
const p2 = n => String(n).padStart(2, '0');
const twTime = ts => { const p = parts(ts); return `${p.y}/${p2(p.m)}/${p2(p.d)} ${p2(p.hh)}:${p2(p.mm)}`; };

export function readQuery() {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const d = q.get('days');
  const lv = Number(q.get('level'));
  return {
    view: VIEW_KEYS.includes(q.get('view')) ? q.get('view') : 'overview',
    days: d === 'all' ? 'all' : [7, 30, 90].includes(Number(d)) ? Number(d) : 30,
    level: [1, 2, 3, 4, 5, 6].includes(lv) ? lv : 'all',
    source: SOURCES.some(s => s[0] === q.get('source')) ? q.get('source') : 'all',
  };
}

/*
  opts：{ go(hash), setHash(hash), openWord(word), customPractice(senseIds, types, label, checked), weaknessPractice(senseIds, label) }
  回傳 { html(), mount(body), onClick(e), onChange(e), onInput(e), onKey(e), invalidate(), state }
*/
export function createInsight(opts) {
  const st = { ...readQuery(), asOf: null, shown: { weak: PAGE, senses: PAGE, trend: 30 }, action: 'all', q: '', withRecords: true, entry: 'custom', entryTypes: [], preview: null, error: null };
  let body = null;
  let seq = 0;
  const recCache = new WeakMap();

  function hash() {
    const p = new URLSearchParams({ tab: 'insight' });
    if (st.view !== 'overview') p.set('view', st.view);
    if (st.days !== 30) p.set('days', String(st.days));
    if (st.level !== 'all') p.set('level', String(st.level));
    if (st.source !== 'all') p.set('source', st.source);
    return '#/analytics?' + p.toString();
  }
  /* 一次分析 (同一 asOf)；任何例外都顯示載入失敗狀態，不顯示 0% */
  function compute(needWeak = false) {
    if (st.asOf == null) st.asOf = Date.now();
    const asOf = st.asOf;
    const A = live.analyze({ asOf, days: st.days, level: st.level, source: st.source });
    const D = live.diagnoseNow({ asOf, level: st.level, source: st.source });
    if (!A || !D) return null;
    const W = needWeak ? live.legacyWeakness(asOf) : null;
    return { A, D, W, asOf };
  }
  const recs = D => { let r = recCache.get(D.diag); if (!r) { r = recommendations(D.diag.senses); recCache.set(D.diag, r); } return r; };

  /* ------------------------------ 外框 ------------------------------ */
  function filtersHTML() {
    const sel = (k, label, items, cur) => `<label class="in-filter"><span>${esc(label)}</span><select class="select sm" data-in-filter="${k}">${items.map(([v, l]) => `<option value="${esc(String(v))}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
    return `<div class="in-filters" role="group" aria-label="學習診斷篩選">
      ${sel('days', '報表期間', PERIODS, st.days)}
      ${sel('level', '官方級別', [['all', '全部級別'], ...[1, 2, 3, 4, 5, 6].map(l => [l, `Level ${l}`])], st.level)}
      ${sel('source', '來源', SOURCES, st.source)}
    </div>`;
  }
  function tabsHTML() {
    return `<div class="rv-tabs in-tabs" role="tablist" aria-label="學習診斷視圖">${VIEWS.map(v => `<button type="button" class="rv-tab" role="tab" id="in-tab-${v.key}" aria-controls="in-panel" aria-selected="${v.key === st.view}" tabindex="${v.key === st.view ? 0 : -1}" data-in-view="${v.key}">${esc(v.label)}</button>`).join('')}</div>`;
  }
  function metaHTML(asOf) {
    const period = st.days === 'all' ? '全部' : `${st.days} 天`;
    return `<p class="in-meta" data-in-meta data-in-asof="${asOf}">資料截至 ${esc(twTime(asOf))} (台北)｜報表 ${esc(period)}｜診斷固定 ${DIAG.days} 天${st.level !== 'all' ? `｜Level ${st.level}` : ''}${st.source !== 'all' ? `｜${esc(SOURCES.find(s => s[0] === st.source)[1])}` : ''}</p>`;
  }
  function html() {
    let inner, meta = '';
    try {
      const r = compute(st.view === 'weak');
      if (!r) inner = `<div class="card in-state" data-in-state="loading" role="status"><h2 class="in-h">正在讀取學習紀錄</h2><p>測驗紀錄或學習資料還在載入，完成後這裡會自動更新。目前不顯示任何正確率，避免把未知當成 0%。</p></div>`;
      else { meta = metaHTML(r.asOf); inner = VIEW_HTML[st.view](r); }
      st.error = null;
    } catch (e) {
      console.error('[insight] render', e);
      st.error = String(e && e.message || e);
      inner = `<div class="card in-state" data-in-state="error" role="alert"><h2 class="in-h">資料載入失敗</h2><p>目前無法確認學習資料，所以不顯示任何數字 (不要將未知呈現為 0%)。妳的學習紀錄不受影響。</p><button type="button" class="btn primary" data-in-retry>${icon('refresh')}重新計算</button></div>`;
    }
    return `<section class="in-wrap" aria-labelledby="in-title">
      <div class="in-head"><h2 class="section-title" id="in-title">學習分析與弱點診斷</h2><span class="an-tag">${icon('info', 'icon-sm')}只讀取紀錄・不改熟悉度或複習排程</span></div>
      ${filtersHTML()}
      ${tabsHTML()}
      ${meta}
      <div class="in-panel" id="in-panel" role="tabpanel" aria-labelledby="in-tab-${st.view}" tabindex="-1">${inner}</div>
      <p class="an-note in-foot">「證據不足」不是「不會」：只表示最近 ${DIAG.days} 天的有效作答還不夠下判斷。加強指數與觀察判定是不同訊號，都不是學測分數預測。</p>
    </section>`;
  }

  /* ------------------------------ 共用片段 ------------------------------ */
  const kpi = (label, value, foot, attrs = '') => `<div class="stat card an-kpi" ${attrs}><div class="stat-label">${esc(label)}</div><div class="stat-value">${value}</div>${foot ? `<div class="stat-foot">${foot}</div>` : ''}</div>`;
  const countText = x => (x.n ? `${fmtNum(x.c)}/${fmtNum(x.n)} 單位答對・${fmtNum(x.u)} 未答` : '尚無紀錄');
  const bar = v => `<div class="in-bar" aria-hidden="true"><span style="width:${Math.max(0, Math.min(100, Math.round(v || 0)))}%"></span></div>`;
  function actionButtons(d, compact = false) {
    const w = esc(d.word || '');
    const label = esc(`${d.word || ''}・${d.meaning || ''}`);
    if (d.action === 'review_due') return `<a class="btn sm${compact ? '' : ' primary'}" href="#/review">${icon('refresh')}開始智慧複習</a>`;
    if (d.action === 'inspect_errors') return `<button type="button" class="btn sm" data-in-word="${w}">${icon('book')}查看字義與解析</button><a class="btn sm ghost" href="#/my?tab=errors">${icon('list')}錯題本</a>`;
    if (d.action === 'collect_evidence') return `<button type="button" class="btn sm" data-in-custom="${esc(d.senseId)}" data-in-label="${label}">${icon('check-square')}再多練習幾題 (由妳選擇題型)</button>`;
    if (d.action === 'inspect_risk') return `<button type="button" class="btn sm" data-in-word="${w}">${icon('book')}查看字義與複習紀錄</button>`;
    return '';
  }
  function senseDetails(d, nb, rep) {
    const o = d.obs;
    const n = nb && nb.get(d.senseId);
    const nbText = n ? `${NB[n.status] || ''}${n.hidden ? '・已在錯題本隱藏 (只是附註，不影響這裡的判斷)' : ''}` : '';
    return `<details class="in-sense" data-in-sense="${esc(d.senseId)}"><summary><span class="in-sum-word" lang="en">${esc(d.word || d.senseId)}</span><span class="in-sum-mean">${esc(d.meaning || '')}</span><span class="in-sum-meta">L${esc(String(d.ceecLevel || '—'))}・<span class="in-state-tag ${STATE_CLS[o.state]}">${STATE[o.state]}</span></span></summary>
      <div class="in-sense-body">
        <div class="in-row"><span class="in-state-tag ${STATE_CLS[o.state]}">${STATE[o.state]}</span><strong>${d.index === null ? '加強指數 —' : `加強指數 ${d.index} (${BAND[d.band]})`}</strong></div>
        ${d.index === null ? '' : bar(d.index)}
        <dl class="in-kv">
          <div><dt>自評熟悉度 S</dt><dd>${d.S === null ? '未知 (沒有自評)' : esc(levelLabel(d.S))}</dd></div>
          <div><dt>FSRS 可提取率 R</dt><dd>${d.R === null ? '未知 (尚未進入智慧複習)' : pct(d.R)}</dd></div>
          <div><dt>測驗證據 Q</dt><dd>${o.enough ? pct(o.q) : '不足'}</dd></div>
          <div><dt>證據量</dt><dd>${fmtNum(o.questions)} 題 / ${fmtNum(o.attempts)} 次測驗</dd></div>
          <div><dt>信心分級</dt><dd>${CONF[o.confidence]}</dd></div>
          <div><dt>使用訊號</dt><dd>${d.signals.length ? esc(d.signals.map(k => SIG[k]).join(' + ')) : '無'}</dd></div>
        </dl>
        <p class="an-note">${rep ? esc(countText(rep)) + ' (所選報表期間)' : '所選報表期間沒有作答紀錄'}${d.due ? '・智慧複習已到期' : ''}${nbText ? '・' + esc(nbText) : ''}</p>
        ${d.disagreement ? '<p class="in-warn">自評「大致熟悉」以上，但最近一次測驗答錯：自評與最近實測可能不一致。</p>' : ''}
        <p class="in-action"><b>下一步：</b>${esc(ACTION_LABEL[d.action])}</p>
        <div class="an-acts">${actionButtons(d, true)}</div>
        ${o.evidenceIds.length ? `<details class="in-ids"><summary>證據紀錄 ID (${fmtNum(o.evidenceIds.length)})</summary><p>${esc(o.evidenceIds.join('、'))}</p></details>` : ''}
      </div></details>`;
  }
  const more = (key, shown, total) => (total > shown ? `<div class="in-more"><button type="button" class="btn sm" data-in-more="${key}">顯示更多 (已顯示 ${fmtNum(shown)}／共 ${fmtNum(total)})</button></div>` : (total > PAGE ? `<p class="an-muted in-more">已顯示全部 ${fmtNum(total)} 項。</p>` : ''));

  /* ------------------------------ 總覽 ------------------------------ */
  function overview({ A, D }) {
    const S = A.stats, sum = D.diag.summary, cur = S.current;
    const first = D.actions.firstScreen.map(id => D.diag.senses.find(d => d.senseId === id)).filter(Boolean);
    const reasons = Object.entries(D.diag.eligibility.reasons).filter(([, n]) => n > 0);
    const audio = D.diag.audio;
    const groups = {};
    D.actions.groups.forEach(g => { groups[g.action] = (groups[g.action] || 0) + g.senseIds.length; });
    return `<div class="stats an-kpis in-kpis" data-in-kpis>
        ${kpi('單位正確率', pct(cur.accuracy), esc(countText(cur)), 'data-kpi="accuracy"')}
        ${kpi('有紀錄字義', `${fmtNum(S.coverage.covered)}<span class="unit">/${fmtNum(S.coverage.total)}</span>`, '所選期間有作答的目前有效字義', 'data-kpi="coverage"')}
        ${kpi('觀察穩定', `${fmtNum(sum.stable)}<span class="unit">/${fmtNum(sum.enough)}</span>`, `證據足夠的字義 (最近 ${DIAG.days} 天)`, 'data-kpi="stable"')}
        ${kpi('到期字義', fmtNum(sum.due), sum.due ? '<a href="#/review">前往智慧複習</a>' : '既有智慧複習排程 (只讀)', 'data-kpi="due"')}
      </div>
      <div class="an-grid2 in-split">
        <article class="card an-card in-next" data-in-next><h3 class="in-h">下一步建議</h3>
          ${first.length ? first.map(d => `<div class="in-item" data-in-rec="${esc(d.senseId)}"><div class="in-row"><strong><span lang="en">${esc(d.word || '')}</span>・${esc(d.meaning || '')}</strong><span class="badge accent">${esc(ACTION_LABEL[d.action])}</span></div>
            <p class="an-muted">${STATE[d.obs.state]}・${d.index === null ? '加強指數未知' : `加強指數 ${d.index} (${esc(d.signals.join('+'))})`}・L${esc(String(d.ceecLevel))}</p><div class="an-acts">${actionButtons(d)}</div></div>`).join('') : '<p class="an-muted">這個範圍目前沒有有效字義。</p>'}
          <p class="an-note">依「到期複習 → 查看錯題 → 累積證據 → 查看風險 → 維持」排序，同組再依加強指數。只帶妳到既有功能，不會自動出題或改變複習排程。${Object.keys(groups).length ? ` 全部：${Object.entries(groups).map(([k, n]) => `${esc(ACTION_LABEL[k])} ${fmtNum(n)}`).join('、')}。` : ''}</p>
          <button type="button" class="btn sm ghost" data-in-view="weak">${icon('arrow-right')}查看全部逐義診斷</button>
        </article>
        <article class="card an-card in-evidence" data-in-evidence><h3 class="in-h">學習證據</h3>
          <p>實際作答正確率：<strong>${pct(cur.answeredAccuracy)}</strong> (${fmtNum(cur.c)}/${fmtNum(cur.c + cur.w)})</p>
          <p>所選期間的有效歷史：${fmtNum(S.history.n)} 單位；不在目前字庫：${fmtNum(S.notInCatalog.n)} 單位 <span class="an-muted">(依詞條是否仍在官方字庫推定)</span></p>
          <p>已標記熟悉度：${fmtNum(sum.marked)}/${fmtNum(sum.total)}・有 FSRS 可提取率：${fmtNum(sum.recall)}/${fmtNum(sum.total)}</p>
          <p>正式試卷成績：${A.scores.attempts ? `${fmtNum(A.scores.attempts)} 份，${A.scores.pct}% (原計分，不重算)` : '所選期間沒有交卷紀錄'}</p>
          <details class="an-details"><summary>最近 ${DIAG.days} 天的有效證據說明</summary>
            <p class="an-note">納入診斷的作答 ${fmtNum(D.diag.eligibility.evidence)} 筆 (共檢查 ${fmtNum(D.diag.eligibility.considered)} 筆)。以下紀錄保留在歷史與成績中，但不作字義診斷證據：</p>
            ${reasons.length ? `<ul class="in-reasons" data-in-reasons>${reasons.map(([k, n]) => `<li data-reason="${esc(k)}">${esc(EVIDENCE_REASON_LABEL[k] || k)}：${fmtNum(n)} 筆</li>`).join('')}</ul>` : '<p class="an-muted">沒有被排除的紀錄。</p>'}
            ${audio.listeningRows ? `<p class="an-note" data-in-audio>聽力題 ${fmtNum(audio.listeningRows)} 筆：語音播放狀態未記錄 (不當成播放成功或失敗)，只列在聽力能力分析。</p>` : ''}
          </details>
        </article>
      </div>`;
  }

  /* ------------------------------ 弱點 ------------------------------ */
  function weak({ A, D, W }) {
    const all = recs(D);
    const list = st.action === 'all' ? all : all.filter(d => d.action === st.action);
    const counts = {};
    all.forEach(d => { counts[d.action] = (counts[d.action] || 0) + 1; });
    const repBy = new Map(A.stats.bySense.map(x => [x.senseId, x]));
    const shown = Math.min(st.shown.weak, list.length);
    const chips = [['all', '全部', all.length], ...Object.keys(ACTION_LABEL).filter(k => counts[k]).map(k => [k, ACTION_LABEL[k], counts[k]])];
    return `<div class="an-grid2 in-split in-weak">
      <article class="card an-card" data-in-weaklist><h3 class="in-h">逐義診斷</h3>
        <div class="chips in-chips" role="group" aria-label="依下一步篩選">${chips.map(([k, l, n]) => `<button type="button" class="chip" data-in-action="${k}" aria-pressed="${st.action === k}">${esc(l)} <span class="n">${fmtNum(n)}</span></button>`).join('')}</div>
        ${list.length ? list.slice(0, shown).map(d => senseDetails(d, D.notebook, repBy.get(d.senseId))).join('') : '<p class="an-muted">這個範圍目前沒有有效字義。</p>'}
        ${more('weak', shown, list.length)}
      </article>
      <div class="in-col">
        ${legacyHTML(W)}
        ${entryPanel(D)}
      </div>
    </div>`;
  }
  function legacyHTML(W) {
    if (!W) return '';
    const nb = W.notebook;
    return `<article class="card an-card in-legacy" data-in-legacy><h3 class="in-h">既有弱點與錯題本</h3>
      <p class="an-note">原有 8 類弱點規則照舊計算 (與測驗頁「弱點分析」相同)，不被新診斷取代。</p>
      <ul class="in-legacy-list">${W.lists.map(l => `<li data-weak="${esc(l.key)}"><span>${esc(l.title)}</span>${l.available ? `<b>${fmtNum(l.count)} 個字義</b>` : '<span class="an-muted">歷屆對照資料尚未建置 (不可用)</span>'}</li>`).join('')}</ul>
      <p class="an-note">錯題本：待加強 ${fmtNum(nb.active)}、已重測 ${fmtNum(nb.retested)}、已改善 ${fmtNum(nb.improved)} (已改善不等於精熟)、已隱藏 ${fmtNum(nb.hidden)} (隱藏只是附註)。</p>
      <div class="an-acts"><a class="btn sm" href="#/quiz?tab=weak">${icon('target')}前往弱點分析 (自動弱點測驗)</a><a class="btn sm ghost" href="#/my?tab=errors">${icon('list')}錯題本</a></div>
    </article>`;
  }

  /* ------------------------------ 五種練習入口預覽 (只預覽，不開始) ------------------------------ */
  const ENTRY_NOTE = {
    custom: '由妳選擇題型；所有已開放的題型都可選 (含只在指定題型提供的題型)。',
    weakness: '依既有 8 類弱點清單選字義，只用混合測驗開放的題型。',
    mixed: '從目前範圍的混合測驗開放題型平均出題。',
    retest: '從錯題本待加強的字義出題，只用混合測驗開放的題型。',
    plan: '學習計畫的自我測驗任務，依學習計畫開放的題型。',
  };
  const ENTRY_LINK = { custom: ['#/quiz', '前往測驗設定 (指定題型)'], weakness: ['#/quiz?tab=weak', '前往弱點分析'], mixed: ['#/quiz', '前往測驗設定 (混合題型)'], retest: ['#/my?tab=errors', '前往錯題本'], plan: ['#/planner', '前往學習計畫'] };
  function entryPanel() {
    const p = st.preview;
    const env = envNow();
    const types = TYPES.map(t => `<label class="check-line"><input type="checkbox" data-in-etype="${t}" ${st.entryTypes.includes(t) ? 'checked' : ''}> ${esc(typeName(t))}</label>`).join('');
    const statusText = p ? `${esc(ENTRY_LABEL[p.entry])}・可用 ${fmtNum(p.count)} 題。${esc(STATUS_TEXT[p.status] || p.status)}` : '選擇入口後按「預覽」，只計算可用題數。';
    return `<article class="card an-card in-entry" data-in-entry><h3 class="in-h">練習入口預覽</h3>
      <label class="in-filter"><span>練習情境</span><select class="select sm" data-in-entry-sel>${Object.entries(ENTRY_LABEL).map(([k, l]) => `<option value="${k}" ${st.entry === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <p class="an-note">${esc(ENTRY_NOTE[st.entry])} 範圍：${st.level === 'all' ? '全部級別' : `Level ${st.level}`}。</p>
      ${st.entry === 'custom' ? `<fieldset class="in-etypes"><legend>指定題型</legend>${types}</fieldset>` : ''}
      ${env.offline || !env.speech ? `<p class="in-warn" data-in-env>${env.offline ? '目前離線：只有已下載的題庫可以出題。' : ''}${!env.speech ? '這個瀏覽器不支援語音：聽力題不開放。' : ''}</p>` : ''}
      <p class="in-status" role="status" aria-live="polite" data-in-preview="${p ? esc(p.status) : 'none'}">${statusText}</p>
      ${p && p.entry === 'custom' && Array.isArray(p.types) && p.types.length ? `<ul class="pe-types in-etype-status" data-in-etype-status>${typeStatus(p).map(x => `<li data-pe-row="${esc(x.type)}" data-pe-startable="${!x.why}"><span class="pe-type-name">${esc(x.label)}</span><span class="pe-type-n">${x.why ? esc(x.why) : `${fmtNum(x.questions)} 題`}</span></li>`).join('')}</ul>` : ''}
      <div class="an-acts"><button type="button" class="btn sm" data-in-preview-go>預覽可用題數</button><button type="button" class="btn sm primary" data-in-preview-confirm ${p && p.count > 0 ? '' : 'disabled'}>確認入口預覽</button>
        ${p && p.status === 'ready-for-existing-builder' ? `<a class="btn sm ghost" href="${ENTRY_LINK[p.entry][0]}">${esc(ENTRY_LINK[p.entry][1])}</a>` : ''}</div>
      <p class="an-muted">預覽與確認都不會開始測驗；實際出題時由測驗組題器依最新題庫再次核對授權、指紋、離線及語音。</p>
    </article>`;
  }
  async function runPreview(confirmed) {
    const my = ++seq;
    const r = compute(true);
    if (!r) return;
    const inLevel = d => st.level === 'all' || d.ceecLevel === st.level;
    const levelIds = r.D.diag.senses.filter(inLevel).map(d => d.senseId);
    const weakIds = [...new Set(r.W.lists.filter(l => l.available && l.key !== 'highfreq').flatMap(l => l.senseIds))];
    const ids = { custom: levelIds, mixed: levelIds, plan: levelIds, weakness: weakIds.filter(id => levelIds.includes(id)), retest: [...r.D.notebook.entries()].filter(([, v]) => v.status === 'active' && !v.hidden).map(([k]) => k).filter(id => levelIds.includes(id)) }[st.entry];
    const el = body && body.querySelector('[data-in-preview]');
    if (el) { el.textContent = '正在計算可用題數…'; el.dataset.inPreview = 'busy'; }
    let p;
    try { p = await previewFor(st.entry, { senseIds: ids, types: st.entry === 'custom' ? st.entryTypes : [], confirmed }); }
    catch (e) { console.error('[insight] preview', e); p = { entry: st.entry, status: 'no-eligible-questions', count: 0, error: true }; }
    if (my !== seq) return;
    st.preview = p;
    paint();
  }

  /* ------------------------------ 詞條與字義 ------------------------------ */
  function senses({ A, D }) {
    const repBy = new Map(A.stats.bySense.map(x => [x.senseId, x]));
    const entStat = new Map(A.stats.byEntry.map(x => [x.entryId, x]));
    const byEntry = new Map();
    D.diag.senses.forEach(d => { let a = byEntry.get(d.entryId); if (!a) { a = []; byEntry.set(d.entryId, a); } a.push(d); });
    const q = st.q.trim().toLowerCase();
    let ents = [...byEntry.entries()];
    if (st.withRecords) ents = ents.filter(([eid]) => entStat.has(eid));
    if (q) ents = ents.filter(([, list]) => String(list[0].word || '').toLowerCase().includes(q));
    const shown = Math.min(st.shown.senses, ents.length);
    return `<article class="card an-card in-entries" data-in-entries><h3 class="in-h">詞條與字義</h3>
      <div class="in-tools"><label class="in-filter"><span>搜尋英文單字</span><input type="search" class="input sm" data-in-q value="${esc(st.q)}" lang="en" autocomplete="off" spellcheck="false"></label>
        <label class="check-line"><input type="checkbox" data-in-with ${st.withRecords ? 'checked' : ''}> 只顯示所選期間有作答紀錄的詞條</label></div>
      <p class="an-muted" data-in-count="${ents.length}">共 ${fmtNum(ents.length)} 個詞條。</p>
      ${ents.slice(0, shown).map(([eid, list]) => { const s = entStat.get(eid); return `<div class="in-entry-item" data-in-eid="${esc(eid)}"><div class="in-row"><strong lang="en">${esc(list[0].word || eid)}</strong><span class="an-muted">${s ? `${fmtNum(s.covered)}/${fmtNum(s.total)} 義有紀錄・${pct(s.accuracy)}` : `0/${fmtNum(list.length)} 義有紀錄`}・L${esc(String(list[0].ceecLevel))}</span></div>${list.map(d => senseDetails(d, D.notebook, repBy.get(d.senseId))).join('')}</div>`; }).join('') || `<p class="an-muted">${st.withRecords ? '所選期間沒有作答紀錄的詞條；可取消「只顯示有作答紀錄的詞條」查看全部。' : '沒有符合的詞條。'}</p>`}
      ${more('senses', shown, ents.length)}
    </article>`;
  }

  /* ------------------------------ 題型與級別 ------------------------------ */
  function types({ A, D }) {
    const rep = new Map(A.stats.byType.map(x => [x.type, x]));
    const obs = new Map(D.diag.types.map(x => [x.type, x]));
    const grp = new Map(TYPE_GROUPS.flatMap(([, label, ts]) => ts.map(t => [t, label])));
    const row = t => {
      const r = rep.get(t) || { c: 0, n: 0, accuracy: null };
      const o = obs.get(t);
      const ev = o ? `${STATE[o.obs.state]}<br><span class="an-muted">${fmtNum(o.obs.questions)} 題 / ${fmtNum(o.obs.attempts)} 次 / ${fmtNum(o.obs.senses)} 義</span>` : '僅歷史';
      return `<tr data-in-type="${esc(t)}"><th scope="row">${esc(typeName(t))}${grp.get(t) ? `<br><span class="an-muted">${esc(grp.get(t))}${LISTEN.has(t) ? '・獨立聽力能力分析' : ''}</span>` : ''}</th><td>${pct(r.accuracy)}<br><span class="an-muted">${fmtNum(r.c)}/${fmtNum(r.n)}</span></td><td>${ev}</td></tr>`;
    };
    const lvStat = new Map(A.stats.byLevel.map(x => [x.level, x]));
    const lvDiag = new Map(D.diag.levels.map(x => [x.level, x]));
    const poly = D.diag.polysemy;
    return `<div class="an-grid2 in-split">
      <article class="card an-card" data-in-types><h3 class="in-h">13 種題型與未知紀錄</h3>
        <div class="an-table-wrap" role="region" aria-label="題型能力表" tabindex="0"><table class="an-table in-table"><thead><tr><th scope="col">題型</th><th scope="col">報表期間</th><th scope="col">${DIAG.days} 天證據</th></tr></thead>
          <tbody>${TYPES.map(row).join('')}${(rep.get('unknown') || {}).n ? row('unknown') : ''}</tbody></table></div>
        <p class="an-note">題型證據需要最近 ${DIAG.days} 天至少 ${DIAG.type.questions} 題、${DIAG.type.attempts} 次測驗、${DIAG.type.senses} 個字義。分組只用於導覽，不合併計分。聽力兩種題型的語音播放狀態未記錄，不作字義診斷證據。</p>
      </article>
      <div class="in-col">
        <article class="card an-card" data-in-levels><h3 class="in-h">Level 1～6 學習覆蓋</h3>
          <div class="an-table-wrap" role="region" aria-label="各級別覆蓋表" tabindex="0"><table class="an-table in-table"><thead><tr><th scope="col">級別</th><th scope="col">有紀錄</th><th scope="col">穩定／足夠</th><th scope="col">到期</th></tr></thead>
          <tbody>${[1, 2, 3, 4, 5, 6].filter(l => st.level === 'all' || l === st.level).map(l => { const s = lvStat.get(l), d = lvDiag.get(l); return `<tr data-in-level="${l}"><th scope="row">Level ${l}</th><td>${s ? `${fmtNum(s.covered)}/${fmtNum(s.total)}` : '—'}</td><td>${d ? `${fmtNum(d.stable)}/${fmtNum(d.enough)}` : '—'}</td><td>${d ? fmtNum(d.due) : '—'}</td></tr>`; }).join('')}</tbody></table></div>
          <p class="an-note">不判定「整級精熟」；只列有紀錄、證據足夠與觀察穩定的字義數。</p>
        </article>
        <article class="card an-card" data-in-poly><h3 class="in-h">多義字</h3>
          <p>有 2 個以上字義的詞條 ${fmtNum(poly.entries)} 個；有作答證據 ${fmtNum(poly.evidenced)} 個；字義表現不一致 ${fmtNum(poly.uneven)} 個。</p>
          ${poly.uneven ? `<ul class="in-poly">${poly.list.filter(x => x.uneven).slice(0, 10).map(x => `<li><button type="button" class="an-word" data-in-word="${esc(x.word || '')}" lang="en">${esc(x.word || x.entryId)}</button><span class="an-muted">穩定 ${x.stable}・需要加強 ${x.weak}・共 ${x.senses} 義</span></li>`).join('')}</ul>` : ''}
          <p class="an-note">同一個字的不同字義各自判斷，不互相推論。</p>
        </article>
        ${entryPanel(D)}
      </div>
    </div>`;
  }

  /* ------------------------------ 趨勢 ------------------------------ */
  function trend({ A }) {
    const days = A.stats.byDay.slice().reverse();
    const shown = Math.min(st.shown.trend, days.length);
    return `<article class="card an-card in-trend" data-in-trend><h3 class="in-h">按日趨勢 (台北曆日)</h3>
      ${days.length ? `<ol class="in-days">${days.slice(0, shown).map(t => `<li data-in-day="${esc(t.day)}"><div class="in-row"><strong>${esc(t.day)}</strong><span>${fmtNum(t.c)}/${fmtNum(t.n)} 單位・${pct(t.accuracy)}</span></div>${bar(t.accuracy == null ? 0 : t.accuracy * 100)}</li>`).join('')}</ol>${more('trend', shown, days.length)}` : '<p class="an-muted">所選期間沒有有效作答紀錄。</p>'}
      <p class="an-note">沒有作答的日子不列出 (不是 0%)。只計目前字庫的有效字義；不在目前字庫的紀錄保留在歷史 (所選期間 ${fmtNum(A.stats.notInCatalog.n)} 單位)。</p>
    </article>`;
  }
  const VIEW_HTML = { overview, weak, senses, types, trend };

  /* ------------------------------ 繪製與事件 ------------------------------ */
  /* C-08：首屏繪製後在閒置時預先計算「弱點」視圖需要的既有 8 類弱點與推薦排序 (同一 asOf、只讀)，切換視圖時不必冷算 */
  let warmTimer = null;
  function prefetch() {
    clearTimeout(warmTimer);
    warmTimer = setTimeout(() => {
      const run = () => { try { if (!body || st.asOf == null) return; const r = compute(true); if (r) recs(r.D); } catch (e) { /* 預先計算失敗不影響畫面；切換時照常計算並顯示錯誤狀態 */ } };
      if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 1500 }); else run();
    }, 120);
  }
  function paint(focusSel = null) {
    if (!body) return;
    const y = window.scrollY;
    const box = body.querySelector('.in-wrap');
    const tmp = document.createElement('div');
    tmp.innerHTML = html();
    if (box) box.replaceWith(tmp.firstElementChild); else body.innerHTML = tmp.innerHTML;
    window.scrollTo(0, y);
    if (focusSel) { const el = body.querySelector(focusSel); if (el) el.focus(); }
    prefetch();
  }
  function setView(key, focus = false) {
    if (!VIEW_KEYS.includes(key)) return;
    st.view = key;
    opts.setHash(hash());
    paint(focus ? `[data-in-view="${key}"][role="tab"]` : null);
  }
  function onClick(e) {
    const t = e.target;
    const v = t.closest('[data-in-view]'); if (v) { setView(v.dataset.inView, v.getAttribute('role') === 'tab'); return true; }
    if (t.closest('[data-in-retry]')) { st.asOf = null; live.clearMemo(); paint('[data-in-view][aria-selected="true"]'); return true; }
    const m = t.closest('[data-in-more]'); if (m) { const k = m.dataset.inMore; st.shown[k] += k === 'trend' ? 30 : PAGE; paint(); return true; }
    const a = t.closest('[data-in-action]'); if (a) { st.action = a.dataset.inAction; st.shown.weak = PAGE; paint(`[data-in-action="${st.action}"]`); return true; }
    const w = t.closest('[data-in-word]'); if (w) { opts.openWord(w.dataset.inWord); return true; }
    const c = t.closest('[data-in-custom]'); if (c) { opts.customPractice([c.dataset.inCustom], c.dataset.inLabel || '這個字義'); return true; }
    if (t.closest('[data-in-preview-go]')) { runPreview(false); return true; }
    if (t.closest('[data-in-preview-confirm]')) { runPreview(true); return true; }
    return false;
  }
  function onChange(e) {
    const t = e.target;
    if (t.matches('[data-in-filter]')) {
      const k = t.dataset.inFilter, v = t.value;
      if (k === 'days') st.days = v === 'all' ? 'all' : Number(v);
      if (k === 'level') st.level = v === 'all' ? 'all' : Number(v);
      if (k === 'source') st.source = v;
      st.shown = { weak: PAGE, senses: PAGE, trend: 30 }; st.preview = null;
      opts.setHash(hash()); paint(`[data-in-filter="${k}"]`); return true;
    }
    if (t.matches('[data-in-entry-sel]')) { st.entry = t.value; st.preview = null; paint('[data-in-entry-sel]'); return true; }
    if (t.matches('[data-in-etype]')) { const k = t.dataset.inEtype; st.entryTypes = t.checked ? [...new Set([...st.entryTypes, k])] : st.entryTypes.filter(x => x !== k); st.preview = null; paint(`[data-in-etype="${k}"]`); return true; }
    if (t.matches('[data-in-with]')) { st.withRecords = t.checked; st.shown.senses = PAGE; paint('[data-in-with]'); return true; }
    return false;
  }
  let qTimer = null;
  function onInput(e) {
    if (!e.target.matches('[data-in-q]')) return false;
    clearTimeout(qTimer);
    const v = e.target.value;
    qTimer = setTimeout(() => { st.q = v.slice(0, 40); st.shown.senses = PAGE; paint('[data-in-q]'); const el = body && body.querySelector('[data-in-q]'); if (el) { el.setSelectionRange(el.value.length, el.value.length); } }, 250);
    return true;
  }
  function onKey(e) {
    const tb = e.target.closest && e.target.closest('[data-in-view][role="tab"]');
    if (!tb || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return false;
    e.preventDefault();
    const i = VIEW_KEYS.indexOf(st.view);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? VIEW_KEYS.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + VIEW_KEYS.length) % VIEW_KEYS.length;
    setView(VIEW_KEYS[n], true);
    return true;
  }
  return {
    state: st,
    html, hash,
    mount(el) { body = el; prefetch(); },
    onClick, onChange, onInput, onKey,
    invalidate() { st.asOf = null; },
    destroy() { clearTimeout(qTimer); clearTimeout(warmTimer); body = null; },
  };
}
