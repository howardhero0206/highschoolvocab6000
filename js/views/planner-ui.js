/* ==========================================================================
   學習計畫：共用的畫面元件(Phase 6)
   進度條、任務列、提示、預估圖表(附表格檢視)、日期格式。所有數字都由呼叫端以真實紀錄計算後傳入。
   ========================================================================== */
import { esc, icon, fmtNum } from '../ui.js';
import { idxToKey, keyToIdx, weekdayOf, WEEKDAY_LABEL, taskLabel, TASK_BY_KEY, DAY_TYPE_LABEL, GOAL_BY_KEY, MODE_BY_KEY } from '../planner/model.js';

/* ------------------------------ 日期 ------------------------------ */
export function fmtIdx(i, { year = false, week = true } = {}) {
  if (i == null) return '—';
  const k = idxToKey(i);
  const y = k.slice(0, 4), m = Number(k.slice(5, 7)), d = Number(k.slice(8, 10));
  return `${year ? y + '/' : ''}${m}/${d}${week ? `(${WEEKDAY_LABEL[weekdayOf(i)]})` : ''}`;
}
export function fmtKey(k, opts) { const i = keyToIdx(k); return i == null ? '—' : fmtIdx(i, opts); }
export const fmtMin = m => {
  const v = Math.max(0, Math.round(m || 0));
  if (v < 60) return `${v} 分鐘`;
  const h = Math.floor(v / 60), r = v % 60;
  return r ? `${h} 小時 ${r} 分` : `${h} 小時`;
};
export const pctText = (a, b) => (b > 0 ? `${Math.round(Math.min(1, a / b) * 100)}%` : '—');

/* ------------------------------ 進度 ------------------------------ */
export function bar(pct, label, cls = '') {
  const p = Math.max(0, Math.min(1, pct || 0));
  return `<div class="pl-bar ${cls}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p * 100)}" aria-label="${esc(label)}"><span style="width:${(p * 100).toFixed(1)}%"></span></div>`;
}
/* 進度階梯：已熟練／大致熟悉／完成一輪／已接觸／未開始(互斥，加總＝範圍字義數) */
export const LADDER = [
  { key: 'mastered', label: '已熟練', cls: 'lv-4' },
  { key: 'familiar', label: '大致熟悉', cls: 'lv-3' },
  { key: 'round', label: '已完成第一輪', cls: 'pl-round' },
  { key: 'touched', label: '已接觸', cls: 'pl-touched' },
  { key: 'untouched', label: '尚未開始', cls: 'pl-untouched' },
];
export function ladderLabel(key, basis) {
  if (key === 'round') return basis === 'plan' ? '本計畫已練習' : '已完成第一輪';
  if (key === 'touched') return basis === 'plan' ? '計畫前學過' : '已接觸';
  if (key === 'untouched') return basis === 'plan' ? '尚未練習' : '尚未開始';
  return (LADDER.find(l => l.key === key) || {}).label || key;
}
export function ladderHTML(c, basis, compact = false) {
  const total = c.total || 0;
  const segs = LADDER.map(l => ({ ...l, n: c[l.key] || 0 }));
  const aria = segs.map(s => `${ladderLabel(s.key, basis)} ${s.n}`).join('，');
  return `<div class="pl-ladder">
    <div class="pl-ladder-bar" role="img" aria-label="${esc(aria)}">${total ? segs.map(s => s.n ? `<span class="${s.cls}" style="width:${(s.n / total * 100).toFixed(2)}%" title="${esc(ladderLabel(s.key, basis))} ${s.n}"></span>` : '').join('') : ''}</div>
    ${compact ? '' : `<ul class="pl-ladder-legend">${segs.map(s => `<li><span class="pl-key ${s.cls}" aria-hidden="true"></span>${esc(ladderLabel(s.key, basis))}<b>${fmtNum(s.n)}</b></li>`).join('')}</ul>`}
  </div>`;
}

/* ------------------------------ 標籤 ------------------------------ */
export function statusBadge(plan) {
  const map = { active: ['進行中', 'accent'], paused: ['暫停中', ''], completed: ['已完成', 'good'], archived: ['已封存', 'outline'] };
  const [t, c] = map[plan.status] || ['', ''];
  return `<span class="badge ${c}">${t}</span>`;
}
export function dayTypeBadge(type) {
  const cls = { rest: 'pl-t-rest', paused: 'pl-t-paused', final: 'pl-t-final', study: 'pl-t-study', before: 'pl-t-out', after: 'pl-t-out' }[type] || '';
  return `<span class="pl-type ${cls}">${esc(DAY_TYPE_LABEL[type] || '')}</span>`;
}
export function goalText(plan) {
  const g = GOAL_BY_KEY[plan.goal];
  return (g ? g.label : '自訂學習目標') + (plan.goalNote ? `：${plan.goalNote}` : '');
}
export function modeText(plan) { const m = MODE_BY_KEY[plan.mode]; return m ? m.label : '自訂'; }

/* ------------------------------ 任務列 ------------------------------ */
export function taskRow(plan, t, { canStart = true, past = false } = {}) {
  const def = TASK_BY_KEY[t.key] || {};
  const name = taskLabel(t.key, plan.basis);
  const done = t.target > 0 && t.done >= t.target;
  const unit = def.unit || '';
  const status = t.target === 0 ? (t.done ? `已練習 ${fmtNum(t.done)} ${unit}` : '今天沒有安排') : `${fmtNum(Math.min(t.done, t.target))} / ${fmtNum(t.target)} ${unit}`;
  const extra = t.done > t.target && t.target > 0 ? `<span class="pl-extra">(另加練 ${fmtNum(t.done - t.target)})</span>` : '';
  const btn = !canStart ? '' : done
    ? `<button type="button" class="btn sm" data-pl-task="${t.key}" aria-label="${esc(name)}：再多練習">${icon('refresh')}再多練習</button>`
    : t.target > 0
      ? `<button type="button" class="btn sm primary" data-pl-task="${t.key}" aria-label="${esc(name)}：${t.done ? '繼續' : '開始'}">${icon(t.done ? 'arrow-right' : 'play')}${t.done ? '繼續' : '開始'}</button>`
      : '';
  return `<li class="pl-task ${done ? 'done' : ''} ${t.target === 0 ? 'none' : ''}" data-task-row="${t.key}">
    <span class="pl-task-icon" aria-hidden="true">${icon(done ? 'check' : def.icon || 'list')}</span>
    <div class="pl-task-main">
      <div class="pl-task-top"><span class="pl-task-name">${esc(name)}</span><span class="pl-task-count" data-task-count>${status}${extra}</span></div>
      ${t.target > 0 ? bar(t.pct, `${name}完成度`, done ? 'done' : '') : ''}
      <div class="pl-task-meta">
        ${t.target > 0 ? `<span>剩餘 <b data-task-left>${fmtNum(t.remaining)}</b> ${unit}</span>` : ''}
        ${t.target > 0 && !past ? `<span>${t.remaining ? `約 ${fmtMin(t.estMin)}` : '已完成'}</span>` : ''}
        ${t.key === 'review' && t.capped ? '<span>超過每日上限的複習會留到之後</span>' : ''}
        ${t.key === 'new' && t.notes?.some(note => note.key === 'budget') ? '<span>已先保留複習等任務的時間</span>' : ''}
        ${t.key === 'new' && t.notes?.some(note => note.key === 'smooth') ? '<span>已按近期進度調整新字義量</span>' : ''}
      </div>
    </div>
    <div class="pl-task-act">${btn}</div>
  </li>`;
}

/* ------------------------------ 提示 ------------------------------ */
export function warningsHTML(ws, { scope = 'plan', limit = 6 } = {}) {
  if (!ws || !ws.length) return '';
  return `<div class="pl-warns">${ws.slice(0, limit).map(w => `<div class="notice pl-warn ${w.level}" data-warn="${w.key}">
      ${icon(w.level === 'good' ? 'check' : w.level === 'warn' ? 'flag' : 'info', 'icon-sm')}
      <div class="pl-warn-body"><p>${esc(w.text)}</p>${w.actions && w.actions.length ? `<div class="pl-warn-acts">${w.actions.map(a =>
        `<button type="button" class="btn sm" data-pl-fix="${esc(a.act)}" data-scope="${scope}" ${a.value != null ? `data-value="${esc(String(a.value))}"` : ''}>${esc(a.label)}</button>`).join('')}</div>` : ''}</div>
    </div>`).join('')}</div>`;
}

/* ------------------------------ 預估圖表 ------------------------------ */
/*
  每天預估的智慧複習、考前重點與新字義數量。日末剩餘的複習量顯示為順延。
  每根長條有滑鼠停留說明，並提供表格檢視，數字不只靠顏色辨識。
*/
export function loadChart(days, { title = '每日預估學習量', maxDays = 28, id = 'pl-chart' } = {}) {
  const rows = days.slice(0, maxDays);
  if (!rows.length) return '';
  const vals = rows.map(r => (r.reviews || 0) + (r.new || 0) + (r.final || 0));
  const max = Math.max(5, ...vals);
  const cols = rows.map(r => {
    const rv = Math.round(r.reviews || 0), nw = r.new || 0, final = r.final || 0;
    const off = r.type !== 'study' && r.type !== 'final';
    const work = off ? '' : `，複習約 ${fmtNum(rv)}、新字義 ${fmtNum(nw)}、考前重點 ${fmtNum(final)}、約 ${Math.round(r.minutes)} 分鐘`;
    const tip = `${fmtIdx(r.idx)}：${DAY_TYPE_LABEL[r.type] || ''}${work}，預估順延 ${fmtNum(r.backlog || 0)}`;
    return `<div class="pl-col${off ? ' off' : ''}" title="${esc(tip)}">
      ${rv > 0 ? `<span class="seg rv" style="height:${(rv / max * 100).toFixed(2)}%"></span>` : ''}
      ${final > 0 ? `<span class="seg final" style="height:${(final / max * 100).toFixed(2)}%"></span>` : ''}
      ${nw > 0 ? `<span class="seg nw" style="height:${(nw / max * 100).toFixed(2)}%"></span>` : ''}
      ${off ? '<span class="seg offm"></span>' : ''}
    </div>`;
  }).join('');
  const n = rows.length;
  const ticks = rows.map((r, i) => (i === 0 || i === n - 1 || (i % 7 === 0 && n - 1 - i >= 3)) ? `<span style="left:${((i + .5) / n * 100).toFixed(2)}%">${esc(fmtIdx(r.idx, { week: false }))}</span>` : '').join('');
  return `<figure class="pl-chart" id="${id}">
    <figcaption class="pl-chart-head"><span class="pl-chart-title">${esc(title)}</span>
      <span class="pl-legend"><span><i class="k nw"></i>新字義</span><span><i class="k rv"></i>智慧複習</span><span><i class="k final"></i>考前重點</span><span><i class="k off"></i>休息／暫停</span></span></figcaption>
    <div class="pl-chart-plot" aria-hidden="true"><span class="pl-chart-max">${fmtNum(Math.round(max))}</span><div class="pl-cols">${cols}</div></div>
    <div class="pl-chart-axis" aria-hidden="true">${ticks}</div>
    <p class="sr-only">${esc(title)}，共 ${n} 天；詳細數字請展開下方表格。</p>
    <p class="pl-note">假設未來的複習評價為 Good。順延量是當日結束時預估仍待複習的數量，留到下一個學習日。</p>
    <details class="pl-table-details"><summary>以表格檢視</summary>
      <div class="table-wrap" role="region" aria-label="${esc(title)}表格" tabindex="0"><table class="pl-table"><thead><tr><th scope="col">日期</th><th scope="col">類型</th><th scope="col" class="num">新字義</th><th scope="col" class="num">智慧複習</th><th scope="col" class="num">考前重點</th><th scope="col" class="num">日末順延</th><th scope="col" class="num">預估時間</th></tr></thead>
      <tbody>${rows.map(r => `<tr><th scope="row">${esc(fmtIdx(r.idx))}</th><td>${esc(DAY_TYPE_LABEL[r.type] || '')}</td><td class="num">${fmtNum(r.new || 0)}</td><td class="num">${fmtNum(Math.round(r.reviews || 0))}</td><td class="num">${fmtNum(r.final || 0)}</td><td class="num">${fmtNum(r.backlog || 0)}</td><td class="num">${r.type === 'study' || r.type === 'final' ? `${Math.round(r.minutes)} 分` : '—'}</td></tr>`).join('')}</tbody></table></div>
    </details>
  </figure>`;
}

/* 時間估算的說明(初始估算或依紀錄) */
export function timesNote(times) {
  const personal = Object.entries(times || {}).filter(([, v]) => v.personal).map(([k]) => k);
  return personal.length
    ? `預估時間依妳最近的實際作答速度計算(${personal.map(k => ({ new: '新字義', review: '複習', quiz: '測驗', errors: '錯題', focus: '加強練習', final: '考前重點' }[k] || k)).join('、')})，只是估計值，實際時間可能不同。`
    : '預估時間目前使用初始估算值(新字義每個約 30 秒含短期複習、複習每個約 10 秒、測驗每題約 15 秒)；累積足夠紀錄後會依妳的實際速度調整。預估只是估計，不是確定的時間。';
}
