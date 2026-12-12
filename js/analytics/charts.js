/* ==========================================================================
   學習分析：圖表元件（Phase 7）— 自行撰寫的 SVG／HTML，不使用第三方圖表函式庫、不連外部 CDN
   設計原則（見 docs/ANALYTICS-METRICS.md 第 7 節）：
   - 顏色依用途：熟悉度五級（--an-lv0～4）、活動類別（--an-s1～3）、熱力圖單一色相深淺（--an-h0～4）；
     色盤已用色覺辨識檢查（一般視覺與色覺差異），深色模式另選一組色階。
   - 顏色不是唯一的辨識方式：每張圖都有圖例或直接標示、滑鼠移入／鍵盤焦點的數值提示（data-tip），
     以及可切換的表格（無障礙替代）。數字使用文字顏色，不使用系列顏色。
   - 單一 y 軸；不使用雙 y 軸。資料不足時顯示說明，不畫空白圖。
   ========================================================================== */
import { esc, fmtNum } from '../ui.js';

export const LEVEL_NAMES = ['尚未學習', '不熟悉', '模糊印象', '大致熟悉', '已熟練'];
const r1 = v => Math.round(v * 10) / 10;
export const pctText = (v, d = 0) => (v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(d)}%`);

/* 美觀的刻度上限 */
/* 刻度上限與刻度數：讓每一格都是好讀的整數（例如 0、10、20、30、40） */
const NICE = [[1, 4], [2, 4], [3, 3], [4, 4], [5, 5], [6, 3], [8, 4], [10, 5]];
export function niceScale(v) {
  if (!(v > 0)) return { max: 4, n: 4 };
  if (v <= 4) return { max: Math.max(1, Math.ceil(v)), n: Math.max(1, Math.ceil(v)) };
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / p;
  const [c, n] = NICE.find(([x]) => m <= x + 1e-9) || [10, 5];
  return { max: c * p, n };
}
export function niceMax(v) { return niceScale(v).max; }
function ticks(max, n = 4) { const out = []; for (let i = 0; i <= n; i++) out.push(max * i / n); return out; }
const tipAttr = html => `data-tip="${esc(html)}"`;

/* 圓角只在資料端（頂端）的長條 */
function barPath(x, y, w, h, r = 4) {
  if (h <= 0 || w <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${r1(x)},${r1(y + h)}V${r1(y + rr)}Q${r1(x)},${r1(y)} ${r1(x + rr)},${r1(y)}H${r1(x + w - rr)}Q${r1(x + w)},${r1(y)} ${r1(x + w)},${r1(y + rr)}V${r1(y + h)}Z`;
}

/* ------------------------------ 環形圖 ------------------------------ */
/*
  segs：[{ key, label, value, cls }]；center：{ value, label }；attrs(seg)：附加在每段上的屬性（點選用）
*/
export function donut({ segs, center, size = 180, thick = 26, attrs = () => '', title = '' }) {
  const total = segs.reduce((n, s) => n + s.value, 0);
  const R = (size - thick) / 2, C = 2 * Math.PI * R, cx = size / 2;
  let off = 0;
  const gap = total > 0 && segs.filter(s => s.value > 0).length > 1 ? 2 : 0;
  const arcs = segs.map(s => {
    if (!s.value) return '';
    const len = (s.value / total) * C;
    const dash = Math.max(0.5, len - gap);
    const out = `<circle class="an-arc ${s.cls}" cx="${cx}" cy="${cx}" r="${r1(R)}" fill="none" stroke-width="${thick}" stroke-dasharray="${r1(dash)} ${r1(C - dash)}" stroke-dashoffset="${r1(-off)}" transform="rotate(-90 ${cx} ${cx})" ${tipAttr(`<b>${s.label}</b><br>${fmtNum(s.value)}（${pctText(s.value / total, 1)}）`)} ${attrs(s)}></circle>`;
    off += len;
    return out;
  }).join('');
  return `<svg class="an-donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(title || segs.map(s => `${s.label} ${s.value}`).join('、'))}">
    <circle cx="${cx}" cy="${cx}" r="${r1(R)}" fill="none" class="an-track" stroke-width="${thick}"></circle>${arcs}
    ${center ? `<text x="${cx}" y="${cx - 2}" text-anchor="middle" class="an-donut-v">${esc(center.value)}</text><text x="${cx}" y="${cx + 18}" text-anchor="middle" class="an-donut-l">${esc(center.label)}</text>` : ''}
  </svg>`;
}

/* ------------------------------ 圖例 ------------------------------ */
export function legend(items, { attrs = () => '' } = {}) {
  return `<ul class="an-legend">${items.map(it => `<li><span class="an-key ${it.cls}" aria-hidden="true"></span><span>${esc(it.label)}</span>${it.value != null ? `<b>${esc(String(it.value))}</b>` : ''}${it.extra ? `<span class="an-muted">${esc(it.extra)}</span>` : ''}${it.btn ? `<button type="button" class="an-legend-btn" ${attrs(it)} aria-label="${esc(`查看${it.label}`)}">查看</button>` : ''}</li>`).join('')}</ul>`;
}

/* ------------------------------ 熟悉度堆疊橫條（HTML） ------------------------------ */
/*
  rows：[{ key, label, dist:[5], total, note }]；segAttrs(row, level)：點選屬性
  每一段寬度＝該熟悉度字義數 ÷ 該列字義數；段與段之間有 2px 間隔；每列右側標示掌握率。
*/
export function stackRows(rows, { segAttrs = () => '', right = r => '', labelW = '' } = {}) {
  return `<div class="an-stacks" ${labelW ? `style="--an-label-w:${labelW}"` : ''}>${rows.map(r => {
    const t = r.total || r.dist.reduce((a, b) => a + b, 0);
    const segs = r.dist.map((n, lv) => (n ? `<button type="button" class="an-seg an-l${lv}" style="flex-grow:${n}" ${tipAttr(`<b>${esc(r.label)}・${LEVEL_NAMES[lv]}</b><br>${fmtNum(n)} 個字義（${pctText(n / t, 1)}）`)} aria-label="${esc(`${r.label}，${LEVEL_NAMES[lv]} ${n} 個字義`)}" ${segAttrs(r, lv)}></button>` : '')).join('');
    return `<div class="an-stack-row"><div class="an-stack-label">${esc(r.label)}${r.note ? `<span class="an-muted">${esc(r.note)}</span>` : ''}</div>
      <div class="an-stack" role="group" aria-label="${esc(r.label)}">${t ? segs : '<span class="an-stack-empty">沒有字義</span>'}</div>
      <div class="an-stack-right">${right(r)}</div></div>`;
  }).join('')}</div>`;
}

/* 單一進度條（HTML）：value 0～1 */
export function meter(value, { cls = 'an-l4', label = '' } = {}) {
  const v = value == null ? 0 : Math.max(0, Math.min(1, value));
  return `<span class="an-meter" role="img" aria-label="${esc(label || pctText(value))}"><span class="${cls}" style="width:${(v * 100).toFixed(2)}%"></span></span>`;
}

/* 橫向長條清單（正確率等比例值），每列附樣本數 */
export function barList(rows, { fmt = v => pctText(v), max = 1, cls = 'an-s1', rowAttrs = () => '', minN = 0 } = {}) {
  return `<div class="an-bars">${rows.map(r => {
    const low = minN && r.n < minN;
    const v = r.value == null ? 0 : r.value / (max || 1);
    return `<div class="an-bar-row${low ? ' is-low' : ''}" ${rowAttrs(r)}><div class="an-bar-label">${esc(r.label)}</div>
      <div class="an-bar-track" ${tipAttr(`<b>${esc(r.label)}</b><br>${esc(r.tip || fmt(r.value))}`)}><span class="an-bar ${r.cls || cls}" style="width:${(Math.max(0, Math.min(1, v)) * 100).toFixed(2)}%"></span></div>
      <div class="an-bar-val"><b>${esc(r.value == null ? '—' : fmt(r.value))}</b>${r.n != null ? `<span class="an-muted">n=${fmtNum(r.n)}${low ? '・樣本少' : ''}</span>` : ''}</div></div>`;
  }).join('')}</div>`;
}

/* ------------------------------ 直條圖（可堆疊） ------------------------------ */
/*
  buckets：[{ label（座標軸短標籤）, full（提示標題）, values:[各系列數值], attrs }]
  series：[{ label, cls }]；fmt：數值格式；w：寬度（像素）
*/
export function columns({ buckets, series, w = 640, h = 190, fmt = v => fmtNum(v), unit = '', title = '', yMax = null, click = false, grouped = false }) {
  const L = 40, R = 8, T = 10, B = 24;
  const iw = Math.max(40, w - L - R), ih = h - T - B;
  const n = buckets.length || 1;
  const tot = buckets.map(b => (grouped ? Math.max(0, ...b.values.map(v => v || 0)) : b.values.reduce((a, v) => a + (v || 0), 0)));
  const sc = yMax ? { max: yMax, n: yMax <= 1 && Math.abs(Math.round(yMax * 100) % 5) === 0 ? 5 : 4 } : niceScale(Math.max(0, ...tot));
  const max = sc.max;
  const band = iw / n;
  const bw = Math.max(2, Math.min(28, band * 0.72));
  const y = v => T + ih - (v / max) * ih;
  const grid = ticks(max, sc.n).map(t => `<line class="an-grid" x1="${L}" x2="${L + iw}" y1="${r1(y(t))}" y2="${r1(y(t))}"></line><text class="an-axis" x="${L - 6}" y="${r1(y(t) + 4)}" text-anchor="end">${esc(fmt(t))}</text>`).join('');
  const step = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(iw / 46))));
  const bars = buckets.map((b, i) => {
    const x = L + band * i + (band - bw) / 2;
    if (grouped) {
      const k = series.length, sw = Math.max(1.5, (bw - 2 * (k - 1)) / k);
      const segs = b.values.map((v, s) => (v > 0 ? `<path class="an-col ${series[s].cls}" d="${barPath(x + s * (sw + 2), y(v), sw, Math.max(1, T + ih - y(v)))}"></path>` : '')).join('');
      const tip = `<b>${esc(b.full || b.label)}</b>` + series.map((s, k2) => `<br><span class="an-tip-key ${s.cls}"></span>${esc(s.label)}：${esc(fmt(b.values[k2] || 0))}${esc(unit)}`).join('') + (b.extra ? `<br>${esc(b.extra)}` : '');
      const lab = i % step === 0 ? `<text class="an-axis" x="${r1(L + band * i + band / 2)}" y="${h - 6}" text-anchor="middle">${esc(b.label)}</text>` : '';
      return `<g>${segs}<rect class="an-hit${click ? ' is-click' : ''}" x="${r1(L + band * i)}" y="${T}" width="${r1(band)}" height="${ih}" ${tipAttr(tip)} ${b.attrs || ''}></rect>${lab}</g>`;
    }
    let acc = 0;
    const top = b.values.reduce((k, v, s) => (v > 0 ? s : k), -1);
    const segs = b.values.map((v, s) => {
      if (!(v > 0)) return '';
      const y0 = y(acc), y1 = y(acc + v);
      acc += v;
      const hh = Math.max(0, y0 - y1 - (s === top ? 0 : 2));
      return s === top ? `<path class="an-col ${series[s].cls}" d="${barPath(x, y1, bw, Math.max(1, y0 - y1))}"></path>` : `<rect class="an-col ${series[s].cls}" x="${r1(x)}" y="${r1(y1 + 2)}" width="${r1(bw)}" height="${r1(Math.max(0.5, hh))}"></rect>`;
    }).join('');
    const tip = `<b>${esc(b.full || b.label)}</b>` + series.map((s, k) => `<br><span class="an-tip-key ${s.cls}"></span>${esc(s.label)}：${esc(fmt(b.values[k] || 0))}${esc(unit)}`).join('') + (b.extra ? `<br>${esc(b.extra)}` : '');
    const lab = i % step === 0 ? `<text class="an-axis" x="${r1(L + band * i + band / 2)}" y="${h - 6}" text-anchor="middle">${esc(b.label)}</text>` : '';
    return `<g>${segs}<rect class="an-hit${click ? ' is-click' : ''}" x="${r1(L + band * i)}" y="${T}" width="${r1(band)}" height="${ih}" ${tipAttr(tip)} ${b.attrs || ''}></rect>${lab}</g>`;
  }).join('');
  return `<svg class="an-svg" viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" role="img" aria-label="${esc(title)}">${grid}<line class="an-base" x1="${L}" x2="${L + iw}" y1="${T + ih}" y2="${T + ih}"></line>${bars}</svg>`;
}

/* ------------------------------ 折線圖（單一系列；null 為斷點） ------------------------------ */
export function line({ points, w = 640, h = 180, fmt = v => pctText(v), yMax = 1, title = '', cls = 'an-s1', area = false }) {
  const L = 40, R = 10, T = 12, B = 24;
  const iw = Math.max(40, w - L - R), ih = h - T - B;
  const n = points.length;
  const max = yMax || niceMax(Math.max(0, ...points.map(p => p.v || 0)));
  const x = i => L + (n <= 1 ? iw / 2 : (iw * i) / (n - 1));
  const y = v => T + ih - (v / max) * ih;
  const grid = ticks(max, 4).map(t => `<line class="an-grid" x1="${L}" x2="${L + iw}" y1="${r1(y(t))}" y2="${r1(y(t))}"></line><text class="an-axis" x="${L - 6}" y="${r1(y(t) + 4)}" text-anchor="end">${esc(fmt(t))}</text>`).join('');
  let d = '', pen = false;
  points.forEach((p, i) => { if (p.v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${r1(x(i))},${r1(y(p.v))}`; pen = true; });
  const valid = points.filter(p => p.v != null).length;
  const dots = points.map((p, i) => (p.v == null ? '' : `<circle class="an-dot ${cls}" cx="${r1(x(i))}" cy="${r1(y(p.v))}" r="${valid > 40 ? 2.5 : 4}"></circle>`)).join('');
  const band = n ? iw / n : iw;
  const step = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(iw / 50))));
  const hits = points.map((p, i) => `<rect class="an-hit" x="${r1(x(i) - band / 2)}" y="${T}" width="${r1(Math.max(6, band))}" height="${ih}" ${tipAttr(`<b>${esc(p.full || p.label)}</b><br>${p.v == null ? esc(p.empty || '資料不足') : esc(fmt(p.v))}${p.n != null ? `（n=${fmtNum(p.n)}）` : ''}`)}></rect>${i % step === 0 ? `<text class="an-axis" x="${r1(x(i))}" y="${h - 6}" text-anchor="middle">${esc(p.label)}</text>` : ''}`).join('');
  return `<svg class="an-svg" viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" role="img" aria-label="${esc(title)}">${grid}<line class="an-base" x1="${L}" x2="${L + iw}" y1="${T + ih}" y2="${T + ih}"></line>
    <path class="an-line ${cls}" d="${d}" fill="none"></path>${dots}${hits}</svg>`;
}

/* ------------------------------ 熱力圖（每週一欄、週一到週日） ------------------------------ */
/*
  days：[{ day（日序號）, key, value, level（0～4）, tip }]，依日期排序且連續；weekdayOf(day)：0＝週一
  monthOf(day)：月份標籤（每月第一週顯示）
*/
export function heatmap({ days, weekdayOf, monthLabel, w = 0, cell = 13, gap = 3, title = '' }) {
  if (!days.length) return '';
  const first = days[0].day - weekdayOf(days[0].day);
  const weeks = Math.floor((days[days.length - 1].day - first) / 7) + 1;
  if (w) cell = Math.max(11, Math.min(20, Math.floor((w - 26) / weeks) - gap));
  const L = 22, T = 18;
  const W = L + weeks * (cell + gap), H = T + 7 * (cell + gap);
  const rows = ['一', '', '三', '', '五', '', '日'].map((t, i) => (t ? `<text class="an-axis" x="${L - 6}" y="${T + i * (cell + gap) + cell - 2}" text-anchor="end">${t}</text>` : '')).join('');
  // 月份標籤：每月第一次出現的那一週；兩個標籤太近放不下時（通常是範圍開頭只剩幾天的月份），略過前一個，保留完整的月份
  const marks = [];
  let lastM = null;
  const cells = days.map(d => {
    const wk = Math.floor((d.day - first) / 7), wd = weekdayOf(d.day);
    const x = L + wk * (cell + gap), yy = T + wd * (cell + gap);
    const m = monthLabel(d.day);
    if (m !== lastM) { marks.push({ wk, x, m }); lastM = m; }
    return `<rect class="an-cell an-h${d.level}${d.today ? ' is-today' : ''}" x="${x}" y="${yy}" width="${cell}" height="${cell}" rx="2" data-an-day="${d.day}" tabindex="-1" role="button" aria-label="${esc(d.aria || d.key)}" ${tipAttr(d.tip)}></rect>`;
  }).join('');
  const months = marks.filter((k, i) => i === marks.length - 1 || marks[i + 1].x - k.x >= 34)
    .map(k => `<text class="an-axis" x="${k.x}" y="${T - 6}">${esc(k.m)}</text>`).join('');
  return `<svg class="an-heat" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="group" aria-label="${esc(title)}">${months}${rows}${cells}</svg>`;
}

/* ------------------------------ 表格（圖表的文字替代） ------------------------------ */
export function table(head, rows, { caption = '', cls = '' } = {}) {
  return `<div class="an-table-wrap"><table class="an-table ${cls}">${caption ? `<caption>${esc(caption)}</caption>` : ''}<thead><tr>${head.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${c}</th>` : `<td>${c}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
}
/* 圖表＋可展開的表格 */
export function figure({ title, note = '', chart, tableHTML = '', legendHTML = '', id = '', actions = '' }) {
  return `<figure class="an-fig" ${id ? `id="${id}"` : ''}>
    <figcaption class="an-fig-head"><span class="an-fig-title">${esc(title)}</span>${actions}</figcaption>
    ${note ? `<p class="an-note">${note}</p>` : ''}
    ${legendHTML}
    <div class="an-chart">${chart}</div>
    ${tableHTML ? `<details class="an-details"><summary>以表格檢視數值</summary>${tableHTML}</details>` : ''}
  </figure>`;
}
export function empty(msg, cls = '') { return `<div class="an-empty ${cls}"><p>${msg}</p></div>`; }
