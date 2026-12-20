/* ==========================================================================
   學習計畫：建立／編輯精靈(Phase 6)
   STEP 1 目標 → STEP 2 範圍 → STEP 3 日期 → STEP 4 每日學習量 → STEP 5 預覽與確認
   - 「快速建立」：選好目標後直接以建議設定進入預覽；進階設定預設收合。
   - 範圍數字(唯一詞條數、字義數、實際待學習數量)即時依真實紀錄計算。
   - 預覽使用與正式計畫相同的計算(calc.computeStatus)，所以預覽看到的就是建立後的結果。
   ========================================================================== */
import * as store from '../store.js';
import * as qstore from '../quiz/qstore.js';
import * as E from '../planner/engine.js';
import * as P from '../planner/pstore.js';
import { getViewState } from '../settings.js';
import { defaultState, sanitizeState, filterAndSort } from '../search.js';
import { LEVELS } from '../levels.js';
import { hfTag } from '../gsatx.js';
import { esc, icon, fmtNum, toast, modal } from '../ui.js';
import { dayIndex } from '../srs/time.js';
import { computeStatus } from '../planner/calc.js';
import { roundAt } from '../planner/activity.js';
import { OFFICIAL_EXAMS, nextOfficialExam, examById } from '../planner/exam.js';
import {
  GOALS, GOAL_BY_KEY, MODES, MODE_BY_KEY, MINUTE_OPTIONS, FINAL_OPTIONS, LIMITS, TASKS, VIA, WORD_TYPES, PERSONAL,
  sanitizeCriteria, computeScope, goalDefaults, applyMode, sanitizePlan, newPlanId, baselineOf, withHistory, planSpan,
  keyToIdx, idxToKey, validKey, WEEKDAY_LABEL, MAX_PLAN_DAYS, countDays, taskLabel,
} from '../planner/model.js';
import { WEAK_LISTS } from '../planner/insights.js';
import * as mine from '../mine/mstore.js';
import { SMART, smartCounts, resolve as resolveList } from '../mine/smart.js';
import { fmtIdx, fmtKey, fmtMin, warningsHTML, loadChart, timesNote, modeText } from './planner-ui.js';

const STEPS = [
  { n: 1, key: 'goal', label: '目標' },
  { n: 2, key: 'scope', label: '範圍' },
  { n: 3, key: 'dates', label: '日期' },
  { n: 4, key: 'load', label: '每日學習量' },
  { n: 5, key: 'preview', label: '預覽' },
];
const LOAD_FIELDS = [
  { key: 'newPerDay', label: '每日新字義上限', hint: '「加強」型計畫則是每日加強的字義數', unit: '個' },
  { key: 'reviewCap', label: '每日智慧複習上限', hint: '0＝不設上限；超過的複習會留到之後，排程本身不會改變', unit: '個' },
  { key: 'quizPerDay', label: '每日測驗題數', hint: '0＝不安排測驗', unit: '題' },
  { key: 'errorsPerDay', label: '每日錯題加強數', hint: '錯題本中的字義重新作答', unit: '個' },
  { key: 'focusPerDay', label: '每日一般字義／多義字／收藏複習數', hint: '開啟這些任務時使用', unit: '個' },
  { key: 'finalPerDay', label: '考前總複習每日重點數', hint: '考前總複習期間使用', unit: '個' },
];

/*
  opts：{ data, plan(編輯時), preset({ goal, weakKey, personal }), onDone(plan), onCancel() }
*/
export function createWizard(root, opts) {
  const data = opts.data;
  const editing = opts.plan ? sanitizePlan(opts.plan) : null;
  const now0 = Date.now();
  const today = dayIndex(now0);
  const exam = nextOfficialExam(today);
  let step = editing ? (opts.step || 5) : 1;
  let maxStep = editing ? 5 : 1;
  let draft;
  let scopeCache = { key: '', res: null };
  let rescope = !!(opts.fix && opts.fix.act === 'only-original'); // 編輯時：是否依新的條件重新計算範圍
  let saving = false;
  let destroyed = false;

  if (editing) {
    draft = JSON.parse(JSON.stringify(editing));
  } else {
    const g = (opts.preset && opts.preset.goal) || 'gsat';
    draft = goalDefaults(g, today, exam);
    if (opts.preset && opts.preset.weakKey) { draft.criteria.personal = ['weak']; draft.criteria.weakKey = opts.preset.weakKey; draft.criteria.levels = []; draft.criteria.excludeMastered = false; const wl = WEAK_LISTS.find(l => l.key === opts.preset.weakKey); if (wl) draft.name = `加強：${wl.title}`.slice(0, 40); }
    /* Phase 7：由學習分析(弱點診斷、多義字練習清單)建立計畫：範圍＝指定的測驗複習清單 */
    if (opts.preset && opts.preset.listId) { const ql = qstore.getLists().find(l => l.id === opts.preset.listId); if (ql) { draft.criteria.personal = ['qlist']; draft.criteria.listId = ql.id; draft.criteria.weakKey = null; draft.criteria.levels = []; draft.criteria.excludeMastered = false; draft.name = `加強：${ql.title || '分析清單'}`.slice(0, 40); } }
    if (opts.preset && opts.preset.wordListKey) { const r = resolveList(opts.preset.wordListKey); if (r) { draft.criteria.personal = ['wlist']; draft.criteria.wordListKey = r.key; draft.criteria.weakKey = null; draft.criteria.levels = []; draft.criteria.excludeMastered = false; draft.name = `單字本：${r.title}`.slice(0, 40); } }
    if (opts.preset && opts.preset.goal) maxStep = 1;
  }
  const original = editing ? JSON.stringify({ c: editing.criteria }) : null;
  /* 由提示的快速調整進入：先套用調整，直接到預覽確認(確認後才儲存) */
  if (editing && opts.fix) {
    const { act, value } = opts.fix;
    if (act === 'set-cap') { draft.load.newPerDay = Math.min(LIMITS.newPerDay[1], Number(value)); draft.mode = 'custom'; }
    else if (act === 'set-end' && value) draft.dates.end = value;
    else if (act === 'set-final') draft.dates.finalDays = Number(value);
    else if (act === 'only-original') { draft.criteria = sanitizeCriteria({ ...draft.criteria, kinds: 'original' }); }
    else if (act === 'prio-original') draft.priority = { ...draft.priority, original: true };
    else if (act === 'final-new') draft.finalAllowNew = true;
  }

  /* ------------------------------ 範圍 ------------------------------ */
  function libraryIds() {
    const st = sanitizeState(getViewState('library') || defaultState());
    const res = filterAndSort(data, st, {});
    const set = new Set();
    res.items.forEach(it => {
      if (it.matched) it.matched.forEach(sid => set.add(sid));
      else (it.e.senses || []).forEach(s => set.add(s.senseId));
    });
    return { set, entries: res.entryCount, senses: res.senseCount };
  }
  function scopeCtx() {
    const weak = draft.criteria.personal.includes('weak') ? (() => {
      const lists = E.weakness();
      const chosen = draft.criteria.weakKey ? lists.filter(l => l.key === draft.criteria.weakKey) : lists;
      return new Set(chosen.flatMap(l => l.senseIds));
    })() : null;
    const ql = draft.criteria.personal.includes('qlist') ? qstore.getLists().find(l => l.id === draft.criteria.listId) : null;
    return {
      level: store.getSenseLevel, senseFav: store.isSenseFav, entryFav: store.isEntryFav,
      wrong: E.activeErrors(), leech: E.leechSet(), qlist: ql ? new Set(ql.senseIds) : null,
      wlist: draft.criteria.personal.includes('wlist') && draft.criteria.wordListKey ? new Set(((resolveList(draft.criteria.wordListKey) || {}).ids) || []) : null,
      library: draft.criteria.personal.includes('library') ? libraryIds().set : null, weak,
    };
  }
  function scope() {
    const key = JSON.stringify(draft.criteria) + '|' + store.allSenseRecs().length + '|' + E.activity().sense.size;
    if (scopeCache.key === key && scopeCache.res) return scopeCache.res;
    const res = computeScope(data, draft.criteria, scopeCtx());
    scopeCache = { key, res };
    return res;
  }
  function currentIds() {
    if (editing && !rescope && JSON.stringify({ c: draft.criteria }) === original) return draft.senseIds;
    return scope().senseIds;
  }
  function remainingOf(ids) {
    const act = E.activity();
    const sIdx = keyToIdx(draft.dates.start);
    const startTs = sIdx != null ? sIdx * 86400000 - 8 * 3600000 : Date.now();
    const includeQuiz = draft.basis === 'plan' && draft.via === 'quiz';
    return ids.filter(sid => roundAt(act, sid, draft.basis, startTs, includeQuiz) == null).length;
  }

  /* ------------------------------ 預覽用的暫時計畫 ------------------------------ */
  function tempPlan() {
    const ids = currentIds();
    const p = sanitizePlan({ ...draft, id: draft.id || 'PPREVIEW0', senseIds: ids, status: 'active', createdAt: now0, updatedAt: now0 });
    return p;
  }
  function previewStatus() {
    const p = tempPlan();
    if (!p) return null;
    const now = Date.now();
    const ctx = E.ctxFor(now, p);
    ctx.prevTarget = null;
    const st = computeStatus(p, ctx);
    return st;
  }

  /* ------------------------------ 驗證 ------------------------------ */
  function dateErrors() {
    const errs = [];
    const d = draft.dates;
    if (!validKey(d.start)) errs.push('請輸入正確的開始日期。');
    if (!validKey(d.end)) errs.push('請輸入正確的預計完成日期。');
    if (errs.length) return errs;
    const s = keyToIdx(d.start), e = keyToIdx(d.end);
    if (e < s) errs.push('預計完成日期不能早於開始日期。');
    if (e - s + 1 > MAX_PLAN_DAYS) errs.push(`單一計畫最長 ${MAX_PLAN_DAYS} 天，請縮短期間。`);
    if (!editing && s < today) errs.push('開始日期不能早於今天(過去的日子無法重新安排)。');
    if (!editing && e < today) errs.push('預計完成日期已經過去了。');
    if (d.examDate && !validKey(d.examDate)) errs.push('請輸入正確的考試日期。');
    return errs;
  }
  function dateNotes() {
    const out = [];
    const d = draft.dates;
    if (!validKey(d.start) || !validKey(d.end)) return out;
    const s = keyToIdx(d.start), e = keyToIdx(d.end);
    const x = d.examDate ? keyToIdx(d.examDate) : null;
    if (x != null && x < today) out.push('考試日期已經過去，倒數不會顯示。');
    if (x != null && e >= x) out.push('預計完成日期在考試當天或之後；建議把完成日期設在考試前一天以前。');
    const p = tempPlan();
    if (p) {
      const span = planSpan(p);
      const learn = countDays(p, Math.max(today, s), span.learnEnd, ['study']);
      if (learn === 0) out.push('學習期(扣除考前總複習、休息日與暫停日)沒有任何學習日，請調整日期或每週學習日。');
      if (span.finalDays > 0 && span.finalDays >= span.total) out.push('考前總複習天數不能占滿整個計畫。');
    }
    return out;
  }

  /* ------------------------------ 畫面 ------------------------------ */
  function chip(group, value, label, on, n, disabled = false) {
    return `<button type="button" class="chip" data-wz="${group}" data-v="${esc(String(value))}" aria-pressed="${on}" ${disabled ? 'disabled' : ''}>${esc(label)}${n != null ? ` <span class="n">${fmtNum(n)}</span>` : ''}</button>`;
  }
  function seg(group, items, cur, label) {
    return `<div class="toggle-group pl-seg" role="group" aria-label="${esc(label)}">${items.map(([v, l]) =>
      `<button type="button" data-wz="${group}" data-v="${esc(String(v))}" aria-pressed="${String(cur) === String(v)}">${esc(l)}</button>`).join('')}</div>`;
  }
  function sw(key, on, title, desc) {
    return `<label class="switch-row pl-switch"><span class="switch-text"><span class="setting-title">${esc(title)}</span>${desc ? `<span class="setting-desc">${esc(desc)}</span>` : ''}</span>
      <span class="switch"><input type="checkbox" data-wz-check="${key}" ${on ? 'checked' : ''}><span class="track"></span></span></label>`;
  }
  function stepsNav() {
    return `<ol class="pl-steps" aria-label="建立步驟">${STEPS.map(s => {
      const can = s.n <= maxStep || editing;
      return `<li><button type="button" class="pl-step" data-wz-step="${s.n}" ${s.n === step ? 'aria-current="step"' : ''} ${can ? '' : 'disabled'}>
        <span class="pl-step-n">${s.n < step && !editing ? icon('check') : s.n}</span><span class="pl-step-l">${esc(s.label)}</span></button></li>`;
    }).join('')}</ol>`;
  }

  function stepGoal() {
    return `<section class="card pl-wz-card" aria-labelledby="wz-h">
      <h2 class="pl-wz-title" id="wz-h" tabindex="-1">STEP 1｜妳想達成什麼目標？</h2>
      <p class="pl-wz-desc">選一個目標，系統會帶入建議的範圍、日期與每日學習量；每一項之後都可以修改。</p>
      <div class="pl-goals" role="radiogroup" aria-label="學習目標">${GOALS.map(g => `<button type="button" class="pl-goal" role="radio" aria-checked="${draft.goal === g.key}" data-wz="goal" data-v="${g.key}">
          <span class="pl-goal-icon">${icon(g.icon)}</span><span class="pl-goal-text"><span class="pl-goal-name">${esc(g.label)}</span><span class="pl-goal-desc">${esc(g.desc)}</span></span></button>`).join('')}</div>
      <div class="pl-fields">
        <label class="pl-field"><span class="pl-label">計畫名稱</span><input class="input" type="text" maxlength="40" data-wz-input="name" value="${esc(draft.name)}" placeholder="例如：116 學測衝刺"></label>
        ${draft.goal === 'custom' ? `<label class="pl-field"><span class="pl-label">自訂目標說明(選填)</span><input class="input" type="text" maxlength="120" data-wz-input="goalNote" value="${esc(draft.goalNote || '')}" placeholder="例如：寒假前把 114、115 年度的字義全部學過一輪"></label>` : ''}
      </div>
      <div class="pl-wz-quick">
        <div><strong>快速建立</strong><span class="muted">直接使用「${esc(GOAL_BY_KEY[draft.goal].label)}」的建議設定，進入最後的預覽確認(仍可回頭修改)。</span></div>
        <button type="button" class="btn" data-wz-act="quick">${icon('arrow-right')}使用建議設定</button>
      </div>
    </section>`;
  }

  function stepScope() {
    const c = draft.criteria;
    const sc = scope();
    const ids = currentIds();
    const keep = editing && ids === draft.senseIds;
    const entriesN = keep ? new Set(ids.map(sid => data.senseToEntry.get(sid))).size : sc.entries;
    const rem = remainingOf(ids);
    const lists = qstore.getLists();
    const counts = { years: new Map(), parts: new Map(), levels: [0, 0, 0, 0, 0] };
    data.entries.forEach(e => (e.senses || []).forEach(s => {
      counts.years.set(s._.year, (counts.years.get(s._.year) || 0) + 1);
      counts.parts.set(s._.part, (counts.parts.get(s._.part) || 0) + 1);
      counts.levels[store.getSenseLevel(s.senseId)]++;
    }));
    const basisNote = draft.basis === 'plan'
      ? '這是「加強」型目標：每個字義在計畫開始後重新練習一次，才算完成本計畫的一輪。'
      : '這是「新字義」型目標：每個字義完成第一輪學習就算完成(以前學過的不必重學)。完成第一輪不代表已經熟練。';
    return `<section class="card pl-wz-card" aria-labelledby="wz-h">
      <h2 class="pl-wz-title" id="wz-h" tabindex="-1">STEP 2｜選擇學習範圍</h2>
      <p class="pl-wz-desc">各類條件之間是「而且」，同一類可複選(符合任一個)。沒有選的類別代表不限。</p>
      <div class="pl-scope-count" aria-live="polite" data-scope-count>
        <div><span class="pl-k">唯一詞條</span><b data-n="entries">${fmtNum(entriesN)}</b></div>
        <div><span class="pl-k">字義</span><b data-n="senses">${fmtNum(ids.length)}</b></div>
        <div><span class="pl-k">${draft.basis === 'plan' ? '待練習' : '實際待學習'}</span><b data-n="remaining">${fmtNum(rem)}</b></div>
        ${c.excludeMastered && !keep ? `<div><span class="pl-k">已排除已熟練</span><b>${fmtNum(sc.excludedMastered)}</b></div>` : ''}
      </div>
      <p class="pl-note">${esc(basisNote)}</p>
      ${editing ? `<div class="notice pl-inline">${icon('info', 'icon-sm')}<span>${keep ? '目前使用建立計畫時的範圍。修改下方條件後，儲存時會依新的條件重新計算範圍；過去的學習紀錄都會保留。' : '範圍將依新的條件重新計算。'}</span>${keep ? `<button type="button" class="btn sm" data-wz-act="rescope">依目前紀錄重新套用條件</button>` : ''}</div>` : ''}
      <div class="pl-fgroups">
        <div class="fgroup"><div class="fgroup-head"><span class="fgroup-title">官方級別</span></div>
          <div class="chips">${data.years.map(y => chip('years', y, `Level ${y}`, c.years.includes(y), counts.years.get(y) || 0)).join('')}</div></div>
        ${data.parts.length ? `<div class="fgroup"><div class="fgroup-head"><span class="fgroup-title">題型(六大題)</span></div>
          <div class="chips">${data.parts.map(p => chip('parts', p.code, p.label, c.parts.includes(p.code), counts.parts.get(p.code) || 0)).join('')}</div></div>` : ''}
        <div class="fgroup"><div class="fgroup-head"><span class="fgroup-title">字義種類</span></div>
          ${seg('kinds', [['all', '全部字義'], ['original', '一般字義'], ['extended', '熟字僻義']], c.kinds, '字義種類')}</div>
        <div class="fgroup"><div class="fgroup-head"><span class="fgroup-title">詞條類型</span></div>
          <div class="chips">${WORD_TYPES.map(w => chip('wordTypes', w.key, w.label, c.wordTypes.includes(w.key))).join('')}${chip('highFreq', 1, '歷屆高頻' + hfTag(), c.highFreq)}</div></div>
        <div class="fgroup"><div class="fgroup-head"><span class="fgroup-title">個人熟悉度</span></div>
          <div class="chips">${LEVELS.map(l => chip('levels', l.value, l.label, c.levels.includes(l.value), counts.levels[l.value])).join('')}</div></div>
        <div class="fgroup"><div class="fgroup-head"><span class="fgroup-title">個人清單</span><span class="fgroup-hint">選多個時符合任一個即可</span></div>
          <div class="chips">${PERSONAL.map(p => chip('personal', p.key, p.label, c.personal.includes(p.key), null, p.key === 'qlist' && !lists.length)).join('')}
</div>
          ${c.personal.includes('wlist') ? (() => { const cnt = smartCounts(); const ls = mine.isReady() ? mine.allLists({ archived: false }) : []; return `<label class="pl-field pl-inline-field"><span class="pl-label">我的單字本</span><select class="select" data-wz-input="wordListKey"><option value="">請選擇</option><optgroup label="智慧單字本">${SMART.map(x => `<option value="smart:${x.key}" ${c.wordListKey === 'smart:' + x.key ? 'selected' : ''}>${esc(x.label)}(${fmtNum(cnt[x.key])})</option>`).join('')}</optgroup>${ls.length ? `<optgroup label="自訂單字本">${ls.map(l => `<option value="${esc(l.id)}" ${c.wordListKey === l.id ? 'selected' : ''}>${esc(l.name)}(${fmtNum(mine.senseIdsOf(l.id).length)})</option>`).join('')}</optgroup>` : ''}</select></label>`; })() : ''}
          ${c.personal.includes('qlist') && lists.length ? `<label class="pl-field pl-inline-field"><span class="pl-label">測驗複習清單</span><select class="select" data-wz-input="listId">${lists.map(l => `<option value="${esc(l.id)}" ${l.id === c.listId ? 'selected' : ''}>${esc(l.title || '未命名清單')}(${fmtNum(l.senseIds.length)})</option>`).join('')}</select></label>` : ''}
          ${c.personal.includes('weak') ? `<label class="pl-field pl-inline-field"><span class="pl-label">弱點推薦清單</span><select class="select" data-wz-input="weakKey"><option value="">全部弱點清單</option>${WEAK_LISTS.map(l => `<option value="${l.key}" ${l.key === c.weakKey ? 'selected' : ''}>${esc(l.title)}</option>`).join('')}</select></label>` : ''}
          ${c.personal.includes('library') ? `<p class="pl-note">使用「分級字庫」頁面目前的搜尋與篩選結果(${fmtNum(libraryIds().senses)} 個字義)。</p>` : ''}
        </div>
      </div>
      ${sw('excludeMastered', c.excludeMastered, '排除已熟練的字義', '熟悉度為「已熟練」的字義不列入範圍(之後仍會出現在智慧複習中)。')}
      ${ids.length === 0 ? `<p class="field-error" role="alert">目前的條件沒有任何字義，請放寬條件。</p>` : ''}
    </section>`;
  }

  function stepDates() {
    const d = draft.dates;
    const errs = dateErrors();
    const notes = errs.length ? [] : dateNotes();
    const usingOfficial = d.examId && examById(d.examId);
    const startLocked = editing && keyToIdx(editing.dates.start) <= today;
    const sIdx = keyToIdx(d.start);
    const quickEnd = [
      ...(d.examDate && keyToIdx(d.examDate) > today ? [[idxToKey(keyToIdx(d.examDate) - 1), '考試前一天']] : []),
      ...[30, 60, 90].map(n => [idxToKey((sIdx != null ? sIdx : today) + n - 1), `${n} 天`]),
    ];
    return `<section class="card pl-wz-card" aria-labelledby="wz-h">
      <h2 class="pl-wz-title" id="wz-h" tabindex="-1">STEP 3｜設定日期</h2>
      <p class="pl-wz-desc">日期以臺灣時間計算。計畫建立後仍可隨時修改日期；過去的紀錄不會被改寫。</p>
      <div class="pl-fields two">
        <label class="pl-field"><span class="pl-label">開始日期</span><input class="input" type="date" data-wz-input="start" value="${esc(d.start)}" ${startLocked ? 'disabled' : ''} ${!editing ? `min="${idxToKey(today)}"` : ''}>${startLocked ? '<span class="pl-hint">計畫已開始，開始日期不能更改(避免改寫已經過去的進度)。</span>' : ''}</label>
        <label class="pl-field"><span class="pl-label">預計完成日期</span><input class="input" type="date" data-wz-input="end" value="${esc(d.end)}">
          <span class="pl-quick-dates">${quickEnd.map(([k, l]) => `<button type="button" class="chip" data-wz="endQuick" data-v="${k}" aria-pressed="${k === d.end}">${esc(l)}</button>`).join('')}</span></label>
      </div>
      <fieldset class="pl-fieldset"><legend class="pl-label">學測日期(倒數用)</legend>
        <div class="radio-list">
          ${OFFICIAL_EXAMS.filter(x => keyToIdx(x.end) >= today || x.id === d.examId).map(x => `<label class="radio-item"><input type="radio" name="wz-exam" data-wz-exam="${x.id}" ${d.examId === x.id ? 'checked' : ''}>
            <span><b>${esc(x.label)}</b>：${esc(fmtKey(x.start, { year: true }))}～${esc(fmtKey(x.end))}<span class="pl-src">來源：${esc(x.source)}，<a href="${esc(x.sourceUrl)}" target="_blank" rel="noopener">大考中心簡章 PDF</a>；本站查核日期 ${esc(x.verifiedAt)}</span></span></label>`).join('')}
          <label class="radio-item"><input type="radio" name="wz-exam" data-wz-exam="custom" ${!usingOfficial && d.examDate ? 'checked' : ''}><span>自訂考試或目標日期</span></label>
          <label class="radio-item"><input type="radio" name="wz-exam" data-wz-exam="none" ${!d.examDate ? 'checked' : ''}><span>不設定考試日期</span></label>
        </div>
        ${!usingOfficial && d.examDate !== null ? `<label class="pl-field"><span class="pl-label">考試或目標日期</span><input class="input" type="date" data-wz-input="examDate" value="${esc(d.examDate || '')}"></label>` : ''}
        ${!exam ? '<p class="pl-note">目前沒有已公告且尚未舉行的學測日期，請自行輸入考試日期。本站不會自行推測考試日期。</p>' : '<p class="pl-note">本站只使用大考中心公告的日期作為預設值；下一屆日期公告後才會更新。</p>'}
      </fieldset>
      <fieldset class="pl-fieldset"><legend class="pl-label">考前總複習保留天數</legend>
        <div class="chips">${FINAL_OPTIONS.map(n => chip('finalDays', n, n ? `${n} 天` : '不保留', d.finalDays === n)).join('')}
          <label class="pl-num-inline">自訂 <input class="input sm" type="number" min="0" max="${LIMITS.finalDays[1]}" data-wz-input="finalDays" value="${d.finalDays}" aria-label="考前總複習天數"> 天</label></div>
        <p class="pl-hint">考前總複習期間預設不加入新字義，改為每天複習重點清單(一般字義、高頻、尚未熟練、曾答錯、反覆遺忘、易混淆多義字、收藏)。長期 FSRS 排程不會被重設。</p>
      </fieldset>
      ${errs.length ? `<div class="field-error" role="alert">${errs.map(esc).join('<br>')}</div>` : ''}
      ${notes.length ? `<div class="notice">${icon('info', 'icon-sm')}<span>${notes.map(esc).join('<br>')}</span></div>` : ''}
    </section>`;
  }

  function stepLoad() {
    const l = draft.load;
    const t = draft.tasks;
    const futureRest = l.restDays.filter(k => keyToIdx(k) >= today);
    const pastRest = l.restDays.length - futureRest.length;
    return `<section class="card pl-wz-card" aria-labelledby="wz-h">
      <h2 class="pl-wz-title" id="wz-h" tabindex="-1">STEP 4｜每日學習量</h2>
      <p class="pl-wz-desc">預設模式只是建議值，可以再自由調整每一項。實際每天的新字義數會依剩餘天數與複習負擔自動計算，不會超過妳設定的上限。</p>
      <div class="pl-modes" role="radiogroup" aria-label="預設模式">${MODES.map(m => `<button type="button" class="pl-mode" role="radio" aria-checked="${draft.mode === m.key}" data-wz="mode" data-v="${m.key}">
        <span class="pl-mode-name">${esc(m.label)}</span><span class="pl-mode-desc">${esc(m.desc)}</span>${m.load ? `<span class="pl-mode-meta">每日約 ${m.load.minutes} 分鐘</span>` : ''}</button>`).join('')}</div>
      <fieldset class="pl-fieldset"><legend class="pl-label">每天可用的學習時間</legend>
        <div class="chips">${MINUTE_OPTIONS.map(n => chip('minutes', n, `${n} 分鐘`, l.minutes === n)).join('')}
          <label class="pl-num-inline">自訂 <input class="input sm" type="number" min="${LIMITS.minutes[0]}" max="${LIMITS.minutes[1]}" data-wz-num="minutes" value="${l.minutes}" aria-label="每天可用分鐘數"> 分鐘</label></div>
      </fieldset>
      <div class="pl-num-grid">${LOAD_FIELDS.map(f => `<label class="pl-field"><span class="pl-label">${esc(f.label)}</span>
        <span class="pl-num-row"><input class="input" type="number" inputmode="numeric" min="${LIMITS[f.key][0]}" max="${LIMITS[f.key][1]}" data-wz-num="${f.key}" value="${l[f.key]}"><span class="pl-unit">${f.unit}</span></span>
        <span class="pl-hint">${esc(f.hint)}</span></label>`).join('')}</div>
      <fieldset class="pl-fieldset"><legend class="pl-label">每週學習日</legend>
        <div class="chips">${[1, 2, 3, 4, 5, 6, 0].map(w => chip('weekdays', w, `星期${WEEKDAY_LABEL[w]}`, l.weekdays.includes(w))).join('')}</div>
        <p class="pl-hint">沒有勾選的日子是休息日，不安排任務，也不算缺席；那天到期的複習會順延到下一個學習日。</p>
      </fieldset>
      <fieldset class="pl-fieldset"><legend class="pl-label">自訂休息日</legend>
        <div class="pl-date-list">${futureRest.map(k => `<span class="chip pl-date-chip">${esc(fmtKey(k, { year: true }))}<button type="button" class="pl-x" data-wz-act="rm-rest" data-v="${k}" aria-label="移除休息日 ${esc(k)}">${icon('x', 'icon-sm')}</button></span>`).join('') || '<span class="muted">尚未設定</span>'}
          ${pastRest ? `<span class="muted">(另有 ${pastRest} 個已過去的休息日，保留不變)</span>` : ''}</div>
        <div class="pl-add-row"><input class="input" type="date" data-wz-new="rest" min="${idxToKey(today)}" aria-label="新增休息日"><button type="button" class="btn sm" data-wz-act="add-rest">${icon('calendar')}新增休息日</button></div>
      </fieldset>
      <fieldset class="pl-fieldset"><legend class="pl-label">暫停學習日期</legend>
        <div class="pl-date-list">${l.pauses.map((p, i) => {
          const past = (p.to != null && keyToIdx(p.to) < today);
          return `<span class="chip pl-date-chip">${esc(fmtKey(p.from, { year: true }))}～${p.to ? esc(fmtKey(p.to)) : '恢復前'}${p.auto ? '(暫停計畫)' : ''}${past || keyToIdx(p.from) < today ? '' : `<button type="button" class="pl-x" data-wz-act="rm-pause" data-v="${i}" aria-label="移除暫停期間">${icon('x', 'icon-sm')}</button>`}</span>`;
        }).join('') || '<span class="muted">尚未設定</span>'}</div>
        <div class="pl-add-row"><input class="input" type="date" data-wz-new="pause-from" min="${idxToKey(today)}" aria-label="暫停開始日期"><span>～</span><input class="input" type="date" data-wz-new="pause-to" min="${idxToKey(today)}" aria-label="暫停結束日期"><button type="button" class="btn sm" data-wz-act="add-pause">${icon('pause')}新增暫停期間</button></div>
        <p class="pl-hint">例如段考、出遊。暫停期間不安排任務，計畫會依剩餘的學習日重新分配。</p>
      </fieldset>
      <details class="pl-adv" ${opts.openAdvanced ? 'open' : ''}><summary>進階設定：每日任務、學習方式與優先順序</summary>
        <div class="pl-adv-body">
          <fieldset class="pl-fieldset"><legend class="pl-label">每日任務</legend>
            <div class="chips">${TASKS.filter(x => x.key !== 'final').map(x => chip('tasks', x.key, taskLabel(x.key, draft.basis, true), !!t[x.key])).join('')}</div>
            <p class="pl-hint">考前總複習任務在設定保留天數後自動加入。</p>
          </fieldset>
          <label class="pl-field"><span class="pl-label">${draft.basis === 'plan' ? '加強' : '新字義'}的學習方式</span><select class="select" data-wz-input="via">${VIA.map(v => `<option value="${v.key}" ${draft.via === v.key ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
          <fieldset class="pl-fieldset"><legend class="pl-label">新字義的優先順序</legend>
            <div class="chips">${chip('priority', 'original', '一般字義優先', draft.priority.original)}${chip('priority', 'highFreq', '歷屆高頻優先', draft.priority.highFreq)}${chip('priority', 'weak', '不熟悉／反覆遺忘優先', draft.priority.weak)}</div></fieldset>
          <fieldset class="pl-fieldset"><legend class="pl-label">進度落後或超前時</legend>
            ${seg('rebalance', [['auto', '自動重新分配'], ['fixed', '維持原計畫(固定每日量)']], draft.rebalance, '重新分配方式')}
            <p class="pl-hint">自動重新分配：每天依剩餘字義與剩餘學習日重算，並避免單日暴增；維持原計畫：每天固定為上限數量。兩者都不會更改 FSRS 排程或刪除紀錄。</p></fieldset>
          ${sw('finalAllowNew', draft.finalAllowNew, '考前總複習期間也學新字義', '預設關閉；開啟後考前期間也會安排剩下的新字義。')}
          ${sw('reminders', draft.reminders, '在網站中顯示這個計畫的提醒', '只在妳開啟網站時顯示；不會在背景推播通知。')}
        </div>
      </details>
    </section>`;
  }

  function stepPreview() {
    const st = previewStatus();
    const errs = dateErrors();
    if (!st || errs.length) {
      return `<section class="card pl-wz-card"><h2 class="pl-wz-title" id="wz-h" tabindex="-1">STEP 5｜預覽</h2><div class="field-error" role="alert">${(errs.length ? errs : ['計畫設定不完整，請檢查日期與範圍。']).map(esc).join('<br>')}</div></section>`;
    }
    const pj = st.projection;
    const studyRows = pj.days.filter(r => r.type === 'study' || r.type === 'final');
    const avgReview = studyRows.length ? studyRows.reduce((n, r) => n + r.reviews, 0) / studyRows.length : 0;
    const learnDays = st.pace.learnDaysLeft;
    const finish = pj.projectedFinish;
    const span = planSpan(st.plan);
    const g = GOAL_BY_KEY[draft.goal];
    const k = (label, value, foot = '', attr = '') => `<div class="pl-kv" ${attr}><span class="pl-k">${esc(label)}</span><b>${value}</b>${foot ? `<span class="pl-kf">${foot}</span>` : ''}</div>`;
    const examIdx = draft.dates.examDate ? keyToIdx(draft.dates.examDate) : null;
    const noun = draft.basis === 'plan' ? '待練習字義' : '剩餘待學字義';
    return `<section class="card pl-wz-card" aria-labelledby="wz-h">
      <h2 class="pl-wz-title" id="wz-h" tabindex="-1">STEP 5｜預覽與確認</h2>
      <p class="pl-wz-desc">以下數字依妳目前的學習紀錄與設定即時計算；確認後才會建立${editing ? '(儲存)' : ''}計畫。</p>
      <div class="pl-preview-head"><span class="pl-goal-icon">${icon(g.icon)}</span><div><div class="pl-preview-name">${esc(draft.name || g.label)}</div><div class="muted">${esc(g.label)}・${esc(modeText(draft))}・${esc(fmtKey(draft.dates.start, { year: true }))}～${esc(fmtKey(draft.dates.end, { year: true }))}</div></div></div>
      <div class="pl-kvs" data-preview>
        ${k('學習範圍', `${fmtNum(new Set(st.sc.ids.map(s => data.senseToEntry.get(s))).size)} 詞條・${fmtNum(st.counts.total)} 字義`, '', 'data-pv="scope"')}
        ${k(noun, fmtNum(st.remaining0), draft.basis === 'plan' ? '計畫開始後各練習一次' : '已完成第一輪的字義不必重學', 'data-pv="remaining"')}
        ${k('有效學習日', `${fmtNum(learnDays)} 天`, `扣除休息日、暫停日${span.finalDays && !draft.finalAllowNew ? '與考前總複習' : ''}`, 'data-pv="days"')}
        ${k('每日建議新學量', st.remaining0 ? `${fmtNum(st.pace.pace)} 個` : '—', st.pace.required != null && st.pace.required > st.pace.cap ? `依剩餘天數需要 ${fmtNum(st.pace.required)} 個，超過上限 ${fmtNum(st.pace.cap)}` : `上限 ${fmtNum(draft.load.newPerDay)} 個`, 'data-pv="pace"')}
        ${k('每日預估複習量', `約 ${fmtNum(Math.round(avgReview))} 個`, '依 FSRS 排程模擬(含新字義衍生的複習)', 'data-pv="review"')}
        ${k('每日預估時間', `約 ${fmtMin(pj.avgMin)}`, `最多約 ${fmtMin(pj.peakMin)}；設定 ${draft.load.minutes} 分鐘`, 'data-pv="minutes"')}
        ${k('預計完成第一輪', finish != null ? esc(fmtIdx(finish, { year: true })) : '無法在一年內完成', pj.onTrack ? '在學習期內' : '比學習期晚，請參考下方建議', 'data-pv="finish"')}
        ${k('考前總複習', span.finalDays ? `${span.finalDays} 天` : '不保留', span.finalDays ? `${esc(fmtIdx(span.finalStart))}～${esc(fmtIdx(span.e))}，每天約 ${draft.load.finalPerDay} 個重點` : '', 'data-pv="final"')}
        ${examIdx != null && examIdx >= today ? k('距離考試', `${fmtNum(examIdx - today)} 天`, esc(fmtIdx(examIdx, { year: true }))) : ''}
      </div>
      ${warningsHTML(st.warnings.filter(w => !['paused', 'not-started', 'round-done'].includes(w.key)), { scope: 'draft' })}
      ${loadChart(pj.days, { title: '未來 4 週每日預估學習量', id: 'pl-wz-chart' })}
      <p class="pl-note">${esc(timesNote(st.times))}</p>
      <p class="pl-note">建立計畫不會更改任何熟悉度、作答紀錄、測驗結果或 FSRS 排程；進度只由妳實際的學習紀錄計算。</p>
    </section>`;
  }

  function render() {
    if (destroyed) return;
    const body = step === 1 ? stepGoal() : step === 2 ? stepScope() : step === 3 ? stepDates() : step === 4 ? stepLoad() : stepPreview();
    const canNext = step === 2 ? currentIds().length > 0 : step === 3 ? !dateErrors().length : true;
    root.innerHTML = `<div class="view pl-view pl-wizard" data-wz-step="${step}">
      <header class="page-head rv-head"><div>
        <p class="hero-eyebrow">學習計畫・${editing ? '編輯' : '建立'}</p>
        <h1 class="page-title">${editing ? `編輯「${esc(editing.name)}」` : '建立學習計畫'} <span class="rv-en-title" lang="en">Study Planner</span></h1>
      </div></header>
      ${stepsNav()}
      ${body}
      <div class="pl-wz-foot">
        <button type="button" class="btn ghost" data-wz-act="cancel">取消</button>
        <span class="toolrow-spacer"></span>
        ${step > 1 ? `<button type="button" class="btn" data-wz-act="prev">${icon('arrow-left')}上一步</button>` : ''}
        ${step < 5 ? `<button type="button" class="btn primary" data-wz-act="next" ${canNext ? '' : 'disabled'}>下一步${icon('arrow-right')}</button>`
          : `<button type="button" class="btn primary" data-wz-act="save" ${dateErrors().length || !currentIds().length ? 'disabled' : ''}>${icon('check')}${editing ? '儲存變更' : '確認建立計畫'}</button>`}
      </div>
    </div>`;
  }
  function focusTitle() { const h = root.querySelector('#wz-h'); if (h) h.focus({ preventScroll: true }); window.scrollTo(0, 0); }
  function go(n) { step = Math.max(1, Math.min(5, n)); maxStep = Math.max(maxStep, step); render(); focusTitle(); }
  /* 局部更新：只重繪目前步驟(保留捲動位置) */
  function rerender() { const y = window.scrollY; const a = document.activeElement; const sel = a && a.dataset ? Object.entries(a.dataset).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, m => '-' + m.toLowerCase())}="${v}"]`).join('') : ''; render(); window.scrollTo(0, y); if (sel) { const el = root.querySelector(sel); if (el) el.focus({ preventScroll: true }); } }

  /* ------------------------------ 事件 ------------------------------ */
  function toggleArr(arr, v) { return arr.includes(v) ? arr.filter(x => x !== v) : arr.concat([v]); }
  function setGoal(g) {
    if (editing) return;
    const keepName = draft.name && draft.name !== GOAL_BY_KEY[draft.goal].label;
    const next = goalDefaults(g, today, exam);
    if (keepName) next.name = draft.name;
    draft = next;
  }
  async function applyFix(act, value) {
    if (act === 'set-cap') draft.load.newPerDay = Math.min(LIMITS.newPerDay[1], Number(value));
    else if (act === 'set-end') { if (value) draft.dates.end = value; else { go(3); return; } }
    else if (act === 'set-final') draft.dates.finalDays = Number(value);
    else if (act === 'only-original') { draft.criteria.kinds = 'original'; rescope = true; }
    else if (act === 'prio-original') draft.priority.original = true;
    else if (act === 'final-new') draft.finalAllowNew = true;
    else if (act === 'edit-load') { go(4); return; }
    else if (act === 'extend') { go(3); return; }
    else if (act === 'edit-scope') { go(2); return; }
    else return;
    if (draft.mode !== 'custom' && (act === 'set-cap')) draft.mode = 'custom';
    rerender();
    toast('已套用到預覽，確認後才會儲存');
  }
  async function save() {
    if (saving) return;
    const errs = dateErrors();
    if (errs.length) { toast(errs[0]); go(3); return; }
    const ids = currentIds();
    if (!ids.length) { toast('學習範圍沒有字義'); go(2); return; }
    saving = true;
    const now = Date.now();
    try {
      if (!editing) {
        let plan = sanitizePlan({ ...draft, id: newPlanId(now), rev: 0, senseIds: ids, baseline: baselineOf(ids, store.getSenseLevel, now), status: 'active', createdAt: now, updatedAt: now, history: [] });
        if (!plan) { toast('計畫設定有誤，請檢查日期'); return; }
        plan = withHistory(plan, 'create', `建立計畫：${plan.name}(${fmtNum(ids.length)} 個字義，${plan.dates.start}～${plan.dates.end})`, now);
        const res = await P.savePlan(plan, { isNew: true });
        if (res.error === 'limit') { toast('計畫數量已達上限，請先刪除或封存不需要的計畫'); return; }
        if (!res.ok) { toast('儲存失敗，請再試一次'); return; }
        if (!P.getSettings().primaryId || !P.getPlan(P.getSettings().primaryId)) P.setSetting('primaryId', res.plan.id);
        toast('已建立學習計畫');
        opts.onDone(res.plan);
      } else {
        const changed = [];
        const scopeChanged = ids !== editing.senseIds && JSON.stringify(ids) !== JSON.stringify(editing.senseIds);
        if (draft.name !== editing.name) changed.push('名稱');
        if (JSON.stringify(draft.dates) !== JSON.stringify(editing.dates)) changed.push('日期');
        if (scopeChanged) changed.push(`範圍(${fmtNum(editing.senseIds.length)} → ${fmtNum(ids.length)} 個字義)`);
        if (JSON.stringify(draft.load) !== JSON.stringify(editing.load) || draft.mode !== editing.mode) changed.push('每日學習量');
        if (JSON.stringify(draft.tasks) !== JSON.stringify(editing.tasks) || draft.via !== editing.via || JSON.stringify(draft.priority) !== JSON.stringify(editing.priority)) changed.push('任務與學習方式');
        if (draft.rebalance !== editing.rebalance || draft.finalAllowNew !== editing.finalAllowNew || draft.reminders !== editing.reminders) changed.push('其他設定');
        let baseline = editing.baseline;
        if (scopeChanged) {
          const old = new Map(editing.senseIds.map((sid, i) => [sid, editing.baseline && editing.baseline.levels ? editing.baseline.levels[i] : null]));
          const levels = ids.map(sid => (old.get(sid) != null ? old.get(sid) : String(store.getSenseLevel(sid)))).join('');
          const counts = [0, 0, 0, 0, 0]; for (const ch of levels) counts[Number(ch)]++;
          baseline = { at: editing.baseline && editing.baseline.at || now, levels, counts: { levels: counts, senses: ids.length } };
        }
        let plan = sanitizePlan({ ...editing, ...draft, id: editing.id, rev: editing.rev, senseIds: ids, baseline, status: editing.status, createdAt: editing.createdAt, history: editing.history });
        if (!plan) { toast('計畫設定有誤，請檢查日期'); return; }
        plan = withHistory(plan, 'edit', changed.length ? `修改：${changed.join('、')}` : '儲存(沒有變更)', now);
        const res = await P.savePlan(plan, { expectRev: editing.rev });
        if (res.conflict) {
          await modal({ title: '計畫已在其他分頁修改', html: '<p>這個計畫剛剛在另一個分頁或視窗被修改過。為了避免互相覆蓋，這次的變更沒有儲存；請重新開啟編輯，確認最新內容後再修改。</p>', actions: [{ label: '知道了', kind: 'primary', value: true }] });
          opts.onCancel();
          return;
        }
        if (!res.ok) { toast('儲存失敗，請再試一次'); return; }
        toast('已儲存計畫');
        opts.onDone(res.plan);
      }
    } finally { saving = false; }
  }

  function onClick(e) {
    const st = e.target.closest('[data-wz-step]');
    if (st && st.tagName === 'BUTTON') { go(Number(st.dataset.wzStep)); return; }
    const fix = e.target.closest('[data-pl-fix]');
    if (fix && fix.dataset.scope === 'draft') { applyFix(fix.dataset.plFix, fix.dataset.value); return; }
    const a = e.target.closest('[data-wz-act]');
    if (a) {
      const act = a.dataset.wzAct;
      if (act === 'cancel') { opts.onCancel(); return; }
      if (act === 'prev') { go(step - 1); return; }
      if (act === 'next') { go(step + 1); return; }
      if (act === 'quick') { maxStep = 5; go(5); return; }
      if (act === 'save') { save(); return; }
      if (act === 'rescope') { rescope = true; rerender(); return; }
      if (act === 'rm-rest') { draft.load.restDays = draft.load.restDays.filter(k => k !== a.dataset.v); rerender(); return; }
      if (act === 'rm-pause') { draft.load.pauses = draft.load.pauses.filter((p, i) => i !== Number(a.dataset.v)); rerender(); return; }
      if (act === 'add-rest') {
        const v = root.querySelector('[data-wz-new="rest"]').value;
        if (!validKey(v) || keyToIdx(v) < today) { toast('請選擇今天或之後的日期'); return; }
        if (!draft.load.restDays.includes(v)) draft.load.restDays = draft.load.restDays.concat([v]).sort();
        rerender(); return;
      }
      if (act === 'add-pause') {
        const f = root.querySelector('[data-wz-new="pause-from"]').value, t = root.querySelector('[data-wz-new="pause-to"]').value;
        if (!validKey(f) || keyToIdx(f) < today) { toast('請選擇今天或之後的開始日期'); return; }
        if (t && (!validKey(t) || keyToIdx(t) < keyToIdx(f))) { toast('結束日期不能早於開始日期'); return; }
        draft.load.pauses = draft.load.pauses.concat([{ from: f, to: t || f, auto: false }]);
        rerender(); return;
      }
      return;
    }
    const b = e.target.closest('[data-wz]');
    if (!b || b.disabled) return;
    const g = b.dataset.wz, v = b.dataset.v;
    const c = draft.criteria;
    if (g === 'goal') { setGoal(v); rerender(); return; }
    if (g === 'years') c.years = toggleArr(c.years, Number(v)).sort();
    else if (g === 'parts') c.parts = toggleArr(c.parts, v);
    else if (g === 'kinds') c.kinds = v;
    else if (g === 'wordTypes') c.wordTypes = toggleArr(c.wordTypes, v);
    else if (g === 'highFreq') c.highFreq = !c.highFreq;
    else if (g === 'levels') c.levels = toggleArr(c.levels, Number(v)).sort();
    else if (g === 'personal') {
      c.personal = toggleArr(c.personal, v);
      if (v === 'qlist' && c.personal.includes('qlist') && !c.listId && qstore.getLists().length) c.listId = qstore.getLists()[0].id;
      if (v === 'wlist' && c.personal.includes('wlist') && !c.wordListKey) { const ls = mine.isReady() ? mine.allLists({ archived: false }) : []; c.wordListKey = ls.length ? ls[0].id : 'smart:fav'; }
    }
    else if (g === 'endQuick') draft.dates.end = v;
    else if (g === 'finalDays') draft.dates.finalDays = Number(v);
    else if (g === 'mode') draft = applyMode(draft, v);
    else if (g === 'minutes') { draft.load.minutes = Number(v); draft.mode = draft.mode === 'custom' ? 'custom' : draft.mode; }
    else if (g === 'weekdays') { const w = toggleArr(draft.load.weekdays, Number(v)); if (!w.length) { toast('至少要保留一個學習日'); return; } draft.load.weekdays = w.sort(); }
    else if (g === 'tasks') { draft.tasks = { ...draft.tasks, [v]: !draft.tasks[v] }; if (!Object.values(draft.tasks).some(Boolean)) { draft.tasks[v] = true; toast('至少要保留一項每日任務'); return; } }
    else if (g === 'priority') draft.priority = { ...draft.priority, [v]: !draft.priority[v] };
    else if (g === 'rebalance') draft.rebalance = v;
    if (['years', 'parts', 'kinds', 'wordTypes', 'highFreq', 'levels', 'personal'].includes(g)) { draft.criteria = sanitizeCriteria(c); if (editing) rescope = true; }
    rerender();
  }
  function onChange(e) {
    const t = e.target;
    if (t.dataset.wzInput) {
      const k = t.dataset.wzInput, v = t.value;
      if (k === 'name') { draft.name = v.slice(0, 40); return; }
      if (k === 'goalNote') { draft.goalNote = v.slice(0, 120); return; }
      if (k === 'start' || k === 'end') { draft.dates[k] = v; }
      else if (k === 'examDate') { draft.dates.examDate = v || ''; draft.dates.examId = null; }
      else if (k === 'finalDays') { const n = Math.max(0, Math.min(LIMITS.finalDays[1], Math.round(Number(v) || 0))); draft.dates.finalDays = n; }
      else if (k === 'via') draft.via = v;
      else if (k === 'listId') { draft.criteria.listId = v; if (editing) rescope = true; }
      else if (k === 'weakKey') { draft.criteria.weakKey = v || null; if (editing) rescope = true; }
      else if (k === 'wordListKey') { draft.criteria.wordListKey = v || null; if (editing) rescope = true; }
      rerender();
      return;
    }
    if (t.dataset.wzNum) {
      const k = t.dataset.wzNum;
      const lim = LIMITS[k];
      let n = Math.round(Number(t.value));
      if (!Number.isFinite(n)) n = draft.load[k];
      n = Math.max(lim[0], Math.min(lim[1], n));
      draft.load = { ...draft.load, [k]: n };
      draft.mode = 'custom';
      rerender();
      return;
    }
    if (t.dataset.wzCheck) {
      const k = t.dataset.wzCheck;
      if (k === 'excludeMastered') { draft.criteria.excludeMastered = t.checked; if (editing) rescope = true; }
      else draft[k] = t.checked;
      rerender();
      return;
    }
    if (t.dataset.wzExam) {
      const v = t.dataset.wzExam;
      if (v === 'none') { draft.dates.examDate = null; draft.dates.examId = null; }
      else if (v === 'custom') { draft.dates.examDate = draft.dates.examDate || ''; draft.dates.examId = null; }
      else { const x = examById(v); if (x) { draft.dates.examDate = x.start; draft.dates.examId = x.id; } }
      rerender();
    }
  }
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  render();
  focusTitle();
  return {
    destroy() { destroyed = true; root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); },
    refresh() { if (step === 2 || step === 5) rerender(); },
  };
}
