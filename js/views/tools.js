/* ==========================================================================
   Phase 8：學習工具(#/tools?tab=print|listen|export)
   - 列印講義：10 種版型、A4、預覽後用瀏覽器「列印／另存 PDF」；列印時只輸出講義本身。
   - 自動朗讀：依清單逐一朗讀(Web Speech API)，可上一個／下一個／暫停／停止；離開頁面即停止。
   - 資料匯出：CSV(UTF-8 BOM、防公式注入)、JSON、學習報告(Phase 7)。全部由學生按下按鈕才在本機產生檔案。
   本頁只讀取紀錄，不改變熟悉度、FSRS 排程或測驗紀錄。
   ========================================================================== */
import { getData, splitPos, KIND_LABELS, POS_GROUPS } from '../data.js';
import * as store from '../store.js';
import { LEVELS, levelLabel } from '../levels.js';
import { entryLevel } from '../progress.js';
import { esc, icon, fmtNum, toast } from '../ui.js';
import { getViewState } from '../settings.js';
import { sanitizeState, filterAndSort } from '../search.js';
import * as mine from '../mine/mstore.js';
import { SMART, resolve, smartIds, MULTI_SENSE_MIN } from '../mine/smart.js';
import { NOTE_FIELDS } from '../mine/model.js';
import * as qstore from '../quiz/qstore.js';
import { bySense, notebookItems, STATUS_LABEL } from '../quiz/notebook.js';
import { clozeFor } from '../flashcards/deck.js';
import * as speech from '../flashcards/speech.js';
import { getFc, setFc, RATES } from '../flashcards/fcsettings.js';
import { getVoice, setVoice, PITCHES, VOLUMES, GAPS, THINKS } from '../voice.js';
import { DATASETS, downloadDataset, exportListJSON } from '../tools/export.js';
import { doExport } from '../backup.js';
import { lsGet, lsSet, LS_PREFIX } from '../store.js';
import { SITE } from '../site.js';
import { hfTag, crosswalkReady } from '../gsatx.js';
import { printWithHelp } from '../printhelp.js';
/* 列印：出現的學測學年度 (歷屆學測對照)；官方級別另列 (Level N) */
const gsatYrs = e => (e._.years || []).length ? `學測 ${e._.years.join('・')}` : '';
const gsatSpan = e => gsatYrs(e) ? `<span class="pr-gx">${esc(gsatYrs(e))}</span>` : '';

const TABS = [
  { key: 'print', label: '列印講義', icon: 'printer' },
  { key: 'listen', label: '自動朗讀', icon: 'sound' },
  { key: 'export', label: '資料匯出', icon: 'download' },
];
const LS_TOOLS = LS_PREFIX + 'tools.v1';   // 列印與朗讀的選項(不含學習紀錄)
const MAX_PRINT = 1200;

/* 列印表格 (精簡單字表／考前重點清單) 的單字欄：
   欄寬＝收錄的全部單字中「最寬的一個字」(依資料及裝置字型量測，不寫死)，單字本身不跳行；
   多種拼法 (subway/underground/metro) 只在「/」後換行，帶括號的人稱代名詞只在空白處換行。 */
export const wordTokens = h => String(h || '').replace(/\//g, '/ ').split(/\s+/).filter(Boolean);
export const wordCellHTML = h => esc(h).replace(/\//g, '/<wbr>');
let wcolCache = null;
export function wordColEm(entries) {
  const fam = (getComputedStyle(document.documentElement).getPropertyValue('--font-serif') || '').trim() || 'serif';
  if (wcolCache && wcolCache.fam === fam && wcolCache.list === entries) return wcolCache;
  let em = 0, word = '';
  try {
    const cx = document.createElement('canvas').getContext('2d');
    cx.font = `700 100px ${fam}`;   // 與 .pr-w 相同：粗體襯線字
    for (const e of entries || []) for (const t of wordTokens(e.headword)) { const w = cx.measureText(t).width / 100; if (w > em) { em = w; word = t; } }
  } catch (err) { em = 0; }
  wcolCache = { fam, list: entries, em: em ? Math.ceil(em * 100) / 100 + 0.1 : 0, word };
  return wcolCache;
}
export const FORMATS = Object.freeze([
  { key: 'full', label: '完整講義', unit: 'entry', desc: '單字、詞性、全部所選字義、例句與出處。' },
  { key: 'compact', label: '精簡單字表', unit: 'entry', desc: '一行一個單字的表格，適合快速瀏覽。' },
  { key: 'en2zh', label: '英翻中練習單', unit: 'entry', practice: true, desc: '看英文寫中文意思。' },
  { key: 'zh2en', label: '中翻英練習單', unit: 'sense', practice: true, desc: '看中文意思寫英文。' },
  { key: 'spell', label: '拼字練習單', unit: 'sense', practice: true, desc: '中文意思＋首字母與字母數提示。' },
  { key: 'cloze', label: '例句填空', unit: 'sense', practice: true, desc: '把字庫例句中的單字挖空；無法可靠挖空的例句會略過。' },
  { key: 'poly', label: '多義字比較講義', unit: 'entry', desc: '同一單字的一般字義與熟字僻義並列比較(只列 2 個以上字義的單字)。' },
  { key: 'errors', label: '個人錯題講義', unit: 'sense', desc: '只列錯題本中的字義：答錯次數、最近答錯與錯題筆記。' },
  { key: 'exam', label: '考前重點清單', unit: 'entry', desc: '可勾選的重點清單，附官方級別與目前熟悉度。' },
  { key: 'teacher', label: '教師答案版', unit: 'sense', practice: true, desc: '練習單附上答案，方便老師或自己對答案。' },
]);
const PRACTICE_KINDS = ['en2zh', 'zh2en', 'spell', 'cloze'];
const DEF_PRINT = { src: 'filter', years: [], parts: [], pos: [], kinds: [], levels: [], format: 'full', teacherOf: 'zh2en', order: 'alpha', seed: 1,
  show: { en: true, zh: true, pos: true, ex: true, exZh: true, src: true, ext: true, notes: false, answers: true }, perPage: 0, font: 'md', cols: 1, title: '' };
const DEF_LISTEN = { src: 'smart:fav', unit: 'entry', hide: true };

function qp() { return new URLSearchParams((location.hash.split('?')[1] || '')); }
function setHash(h) { try { history.replaceState(null, '', h); } catch (e) { /* noop */ } }
function loadOpts() {
  const o = lsGet(LS_TOOLS, {}) || {};
  const p = { ...DEF_PRINT, ...(o.print && typeof o.print === 'object' ? o.print : {}) };
  p.show = { ...DEF_PRINT.show, ...(o.print && o.print.show && typeof o.print.show === 'object' ? o.print.show : {}) };
  ['years', 'parts', 'pos', 'kinds', 'levels'].forEach(k => { if (!Array.isArray(p[k])) p[k] = []; });
  if (!FORMATS.some(f => f.key === p.format)) p.format = 'full';
  if (!PRACTICE_KINDS.includes(p.teacherOf)) p.teacherOf = 'zh2en';
  if (![0, 10, 15, 20, 25, 30].includes(p.perPage)) p.perPage = 0;
  if (!['sm', 'md', 'lg'].includes(p.font)) p.font = 'md';
  if (![1, 2].includes(p.cols)) p.cols = 1;
  if (!['alpha', 'question', 'level', 'random'].includes(p.order)) p.order = 'alpha';
  if (typeof p.title !== 'string') p.title = '';
  const l = { ...DEF_LISTEN, ...(o.listen && typeof o.listen === 'object' ? o.listen : {}) };
  if (!['entry', 'sense'].includes(l.unit)) l.unit = 'entry';
  return { print: p, listen: l };
}

/* ------------------------------ 範圍(列印、朗讀、匯出共用) ------------------------------ */
function sourceOptions(cur) {
  const lists = mine.isReady() ? mine.allLists({ archived: false }) : [];
  const tags = mine.isReady() ? mine.allTags() : [];
  const o = (v, l) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`;
  return `<optgroup label="字庫">${o('all', '全部字庫')}${o('filter', '字庫目前的篩選結果')}${o('highfreq', '歷屆高頻字彙' + hfTag())}${o('poly', `多義字(${MULTI_SENSE_MIN} 個以上字義)`)}</optgroup>
    <optgroup label="智慧單字本">${SMART.map(s => o('smart:' + s.key, s.label)).join('')}</optgroup>
    ${lists.length ? `<optgroup label="自訂單字本">${lists.map(l => o(l.id, l.name)).join('')}</optgroup>` : ''}
    ${tags.length ? `<optgroup label="我的標籤">${tags.map(t => o('tag:' + t.id, '標籤：' + t.name)).join('')}</optgroup>` : ''}`;
}
export function sourceSenseIds(src) {
  const data = getData();
  if (src === 'all') return { ids: data.entries.flatMap(e => (e.senses || []).map(s => s.senseId)), title: '全部字庫' };
  if (src === 'filter') {
    const st = sanitizeState(getViewState('library'));
    const r = filterAndSort(data, st);
    return { ids: r.items.flatMap(it => (it.e.senses || []).filter(s => !it.matched || it.matched.has(s.senseId)).map(s => s.senseId)), title: '字庫目前的篩選結果', filtered: true };
  }
  if (src === 'highfreq') return { ids: smartIds('highfreq'), title: '歷屆高頻字彙' };
  if (src === 'poly') return { ids: data.entries.filter(e => (e.senses || []).length >= MULTI_SENSE_MIN).flatMap(e => e.senses.map(s => s.senseId)), title: '多義字' };
  const r = resolve(src);
  return r ? { ids: r.ids, title: r.title } : { ids: [], title: '(找不到這個範圍)' };
}

export function createToolsView(root) {
  const data = getData();
  const opts = loadOpts();
  const P = opts.print, LO = opts.listen;
  const q = qp();
  let tab = TABS.some(t => t.key === q.get('tab')) ? q.get('tab') : 'print';
  if (q.get('list')) { const k = q.get('list'); if (resolve(k) || ['all', 'filter', 'highfreq', 'poly'].includes(k)) { if (tab === 'listen') LO.src = k; else P.src = k; } }
  let destroyed = false;
  let saveT = null;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => lsSet(LS_TOOLS, { print: P, listen: LO }), 200); };

  /* ============================== 列印講義 ============================== */
  function printSelection() {
    const src = sourceSenseIds(P.src);
    const Y = P.years.length ? new Set(P.years.map(Number)) : null, PT = P.parts.length ? new Set(P.parts) : null;
    const G = P.pos.length ? P.pos : null, K = P.kinds.length ? new Set(P.kinds) : null, L = P.levels.length ? new Set(P.levels.map(Number)) : null;
    const set = new Set(src.ids);
    const groups = [];
    data.entries.forEach(e => {
      const ss = (e.senses || []).filter(s => set.has(s.senseId)
        && (!Y || Y.has(s._.year)) && (!PT || PT.has(s._.part)) && (!G || G.some(g => s._.posGroups.has(g)))
        && (!K || K.has(s.kind)) && (!L || L.has(store.getSenseLevel(s.senseId))) && (P.show.ext || s.kind === 'original'));
      if (ss.length) groups.push({ e, senses: ss });
    });
    const rnd = mulberry(P.seed || 1);
    const by = {
      alpha: (a, b) => a.e._.alphaRank - b.e._.alphaRank,
      question: (a, b) => { const p = a.e._.orderQ, q2 = b.e._.orderQ; return (p[0] - q2[0]) || (p[1] - q2[1]) || (p[2] - q2[2]) || (p[3] - q2[3]); },
      level: (a, b) => (entryLevel(a.e) - entryLevel(b.e)) || (a.e._.alphaRank - b.e._.alphaRank),
    }[P.order];
    if (by) groups.sort(by); else { groups.sort((a, b) => a.e._.alphaRank - b.e._.alphaRank); for (let i = groups.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [groups[i], groups[j]] = [groups[j], groups[i]]; } }
    return { src, groups, senseCount: groups.reduce((n, g) => n + g.senses.length, 0) };
  }
  function srcText(s) { const x = s._.source; return x ? `${x.year} ${x.part ? x.part.label : ''} ${x.src || ''}`.trim() : (s._.year || ''); }
  function noteHTML(key) {
    const n = mine.isReady() ? mine.getNote(key) : null;
    if (!n) return '';
    const rows = NOTE_FIELDS.filter(f => n.f[f.key]).map(f => `<div><b>${esc(f.label)}</b>　${esc(n.f[f.key])}</div>`);
    (n.ex || []).forEach(x => rows.push(`<div><b>自訂例句</b>　<span lang="en">${esc(x.en)}</span>${x.zh ? `　${esc(x.zh)}` : ''}</div>`));
    return `<div class="pr-note"><span class="pr-note-tag">我的筆記</span>${rows.join('')}</div>`;
  }
  const posOf = s => { const p = splitPos(s); return p.pos || ''; };
  const meanOf = s => splitPos(s).rest;
  function hint(word) { return word.split(/\s+/).map(w => w.replace(/[A-Za-z]/g, (c, i) => i === 0 ? c : '＿')).join('　'); }
  function practiceItems(kind, groups) {
    const items = [];
    if (kind === 'en2zh') groups.forEach(g => items.push({ q: `<span lang="en" class="pr-w">${esc(g.e.headword)}</span>${P.show.pos ? ` <span class="pr-pos">${esc([...new Set(g.senses.map(posOf).filter(Boolean))].join(' '))}</span>` : ''}`, a: esc(g.senses.map(meanOf).join('；')) }));
    else groups.forEach(g => g.senses.forEach(s => {
      if (kind === 'zh2en') items.push({ q: `${P.show.pos && posOf(s) ? `<span class="pr-pos">${esc(posOf(s))}</span> ` : ''}${esc(meanOf(s))}`, a: `<span lang="en">${esc(g.e.headword)}</span>` });
      if (kind === 'spell') items.push({ q: `${P.show.pos && posOf(s) ? `<span class="pr-pos">${esc(posOf(s))}</span> ` : ''}${esc(meanOf(s))}<div class="pr-hint" lang="en">${esc(hint(g.e.headword))}(${g.e.headword.replace(/[^A-Za-z]/g, '').length} 個字母)</div>`, a: `<span lang="en">${esc(g.e.headword)}</span>` });
      if (kind === 'cloze') {
        const c = clozeFor(g.e, s);
        if (!c || !c.ok) return;
        const sent = c.parts.map(p => p.t === 'blank' ? '<span class="pr-blank">＿＿＿＿＿</span>' : esc(p.s)).join('');
        items.push({ q: `<span lang="en">${sent}</span>${P.show.exZh && s.example && s.example.zh ? `<div class="pr-sub">${esc(s.example.zh)}</div>` : ''}${P.show.zh ? `<div class="pr-sub">提示：${esc(meanOf(s))}</div>` : ''}`, a: `<span lang="en">${esc(c.answer)}</span>` });
      }
    }));
    return items;
  }
  function brk(i, n) { return P.perPage && (i + 1) % P.perPage === 0 && i + 1 < n ? '<div class="pr-break" aria-hidden="true"></div>' : ''; }
  function sheetHTML(sel) {
    const f = FORMATS.find(x => x.key === P.format);
    const title = (P.title || '').trim() || `${f.label}｜${sel.src.title}`;
    const meta = `${SITE.name}・${new Date().toLocaleDateString('zh-TW')}`;
    let body = '', count = 0, skipped = 0, truncated = false;
    const groups = sel.groups;
    const cap = list => { if (list.length > MAX_PRINT) { truncated = true; return list.slice(0, MAX_PRINT); } return list; };
    const wcol = (f.key === 'compact' || f.key === 'exam') && P.show.en ? wordColEm(getData().allEntries).em : 0;
    if (f.key === 'full') {
      const gs = cap(groups); count = gs.length;
      body = gs.map((g, i) => `<article class="pr-entry"><h3 class="pr-head"><span lang="en" class="pr-w">${P.show.en ? esc(g.e.headword) : '＿＿＿＿'}</span>${P.show.pos && (g.e.pos || []).length ? ` <span class="pr-pos">${esc(g.e.pos.map(p => p + '.').join(' '))}</span>` : ''}<span class="pr-yrs">Level ${g.e.ceecLevel}</span>${gsatSpan(g.e)}</h3>
        <ol class="pr-senses">${g.senses.map(s => `<li>${s.kind !== 'original' ? '<span class="pr-kind">延伸</span>' : ''}${P.show.pos && posOf(s) ? `<span class="pr-pos">${esc(posOf(s))}</span> ` : ''}${P.show.zh ? esc(meanOf(s)) : '＿＿＿＿＿＿'}
          ${P.show.ex && s.example && s.example.en ? `<div class="pr-ex" lang="en">${esc(s.example.en)}</div>` : ''}${P.show.exZh && s.example && s.example.zh ? `<div class="pr-ex-zh">${esc(s.example.zh)}</div>` : ''}
          ${P.show.src ? `<div class="pr-src">${esc(srcText(s))}</div>` : ''}${P.show.notes ? noteHTML('s:' + s.senseId) : ''}</li>`).join('')}</ol>
        ${P.show.notes ? noteHTML('e:' + g.e.entryId) : ''}</article>${brk(i, gs.length)}`).join('');
    } else if (f.key === 'compact' || f.key === 'exam') {
      const gs = cap(groups); count = gs.length;
      const exam = f.key === 'exam';
      const gx = crosswalkReady();   // 歷屆學測對照上線後才加「學測」欄 (出現的學測學年度)
      body = `<table class="pr-table"><thead><tr>${exam ? '<th class="pr-c-chk">✓</th>' : '<th class="pr-c-no">#</th>'}${P.show.en ? '<th>單字</th>' : ''}${P.show.pos ? '<th>詞性</th>' : ''}${P.show.zh ? '<th>中文意思</th>' : ''}${exam ? `<th class="pr-c-yr">級別</th>${gx ? '<th class="pr-c-gx">學測</th>' : ''}<th>熟悉度</th>` : P.show.src ? `<th class="pr-c-yr">級別</th>${gx ? '<th class="pr-c-gx">學測</th>' : ''}` : ''}</tr></thead><tbody>
        ${gs.map((g, i) => `<tr>${exam ? '<td class="pr-c-chk">□</td>' : `<td class="pr-c-no">${i + 1}</td>`}${P.show.en ? `<td lang="en" class="pr-w">${wordCellHTML(g.e.headword)}</td>` : ''}${P.show.pos ? `<td class="pr-pos">${esc([...new Set(g.senses.map(posOf).filter(Boolean))].join(' '))}</td>` : ''}${P.show.zh ? `<td>${esc(g.senses.map(meanOf).join('；'))}${P.show.notes ? noteHTML('e:' + g.e.entryId) : ''}</td>` : ''}${exam ? `<td class="pr-c-yr">Level ${g.e.ceecLevel}</td>${gx ? `<td class="pr-c-gx">${esc((g.e._.years || []).join('・'))}</td>` : ''}<td>${esc(levelLabel(entryLevel(g.e)))}</td>` : P.show.src ? `<td class="pr-c-yr">Level ${g.e.ceecLevel}</td>${gx ? `<td class="pr-c-gx">${esc((g.e._.years || []).join('・'))}</td>` : ''}` : ''}</tr>${P.perPage && (i + 1) % P.perPage === 0 && i + 1 < gs.length ? '</tbody></table><div class="pr-break" aria-hidden="true"></div><table class="pr-table"><tbody>' : ''}`).join('')}</tbody></table>`;
    } else if (f.key === 'poly') {
      const gs = cap(groups.filter(g => g.senses.length >= 2)); count = gs.length; skipped = groups.length - gs.length;
      body = gs.map((g, i) => {
        const o = g.senses.filter(s => s.kind === 'original'), x = g.senses.filter(s => s.kind !== 'original');
        const li = s => `<li>${P.show.pos && posOf(s) ? `<span class="pr-pos">${esc(posOf(s))}</span> ` : ''}${esc(meanOf(s))}${P.show.src && s.kind === 'original' ? ` <span class="pr-src-i">${esc(srcText(s))}</span>` : ''}${P.show.ex && s.example && s.example.en ? `<div class="pr-ex" lang="en">${esc(s.example.en)}</div>` : ''}${P.show.exZh && s.example && s.example.zh ? `<div class="pr-ex-zh">${esc(s.example.zh)}</div>` : ''}</li>`;
        return `<article class="pr-entry"><h3 class="pr-head"><span lang="en" class="pr-w">${esc(g.e.headword)}</span><span class="pr-yrs">${g.senses.length} 個字義・Level ${g.e.ceecLevel}</span>${gsatSpan(g.e)}</h3>
          <div class="pr-cmp"><div><h4>一般字義</h4><ol>${o.map(li).join('') || '<li>—</li>'}</ol></div><div><h4>熟字僻義</h4><ol>${x.map(li).join('') || '<li>—</li>'}</ol></div></div>
          ${P.show.notes ? noteHTML('e:' + g.e.entryId) : ''}</article>${brk(i, gs.length)}`;
      }).join('');
    } else if (f.key === 'errors') {
      const stats = bySense(qstore.allResults());
      const items = new Map(notebookItems(stats, qstore.getNotes()).filter(it => !it.hidden).map(it => [it.senseId, it]));
      const rows = cap(groups.flatMap(g => g.senses.filter(s => items.has(s.senseId)).map(s => ({ g, s, it: items.get(s.senseId) }))));
      count = rows.length;
      body = rows.length ? rows.map((r, i) => `<article class="pr-entry"><h3 class="pr-head"><span lang="en" class="pr-w">${esc(r.g.e.headword)}</span> ${P.show.pos && posOf(r.s) ? `<span class="pr-pos">${esc(posOf(r.s))}</span>` : ''}<span class="pr-yrs">答錯 ${r.it.wrong || 0} 次・${esc(STATUS_LABEL[r.it.status] || '')}${r.it.lastWrongAt ? `・最近 ${new Date(r.it.lastWrongAt).toLocaleDateString('zh-TW')}` : ''}</span></h3>
          <div>${esc(meanOf(r.s))}</div>${P.show.ex && r.s.example && r.s.example.en ? `<div class="pr-ex" lang="en">${esc(r.s.example.en)}</div>` : ''}${P.show.exZh && r.s.example && r.s.example.zh ? `<div class="pr-ex-zh">${esc(r.s.example.zh)}</div>` : ''}
          ${(r.it.reasons || []).length ? `<div class="pr-sub">錯誤原因：${esc(r.it.reasons.join('、'))}</div>` : ''}${r.it.note ? `<div class="pr-note"><span class="pr-note-tag">錯題筆記</span>${esc(r.it.note)}</div>` : ''}${P.show.notes ? noteHTML('s:' + r.s.senseId) : ''}</article>${brk(i, rows.length)}`).join('') : '<p>這個範圍內沒有錯題本中的字義。</p>';
    } else {
      const kind = f.key === 'teacher' ? P.teacherOf : f.key;
      const all = practiceItems(kind, groups);
      if (kind === 'cloze') skipped = sel.senseCount - all.length;
      const items = cap(all); count = items.length;
      const showA = f.key === 'teacher';
      const label = FORMATS.find(x => x.key === kind).label;
      body = `${showA ? '' : '<p class="pr-fill">日期：＿＿＿＿＿＿　得分：＿＿＿＿＿＿</p>'}
        <ol class="pr-practice ${kind}">${items.map((it, i) => `<li><div class="pr-q">${it.q}</div><div class="pr-a">${showA ? `<span class="pr-ans">${it.a}</span>` : '<span class="pr-line"></span>'}</div></li>${brk(i, items.length)}`).join('')}</ol>
        ${!showA && P.show.answers && items.length ? `<section class="pr-key"><h3>解答(${esc(label)})</h3><ol>${items.map(it => `<li>${it.a}</li>`).join('')}</ol></section>` : ''}`;
    }
    return { count, skipped, truncated, html: `<div class="pr-sheet pr-${f.key} pr-f-${P.font} pr-cols-${P.cols}" lang="zh-Hant"${wcol ? ` style="--pr-wcol:${wcol}em"` : ''}>
      <header class="pr-title"><h2>${esc(title)}${f.key === 'teacher' ? '<span class="pr-badge">教師答案版</span>' : ''}</h2><p>${esc(meta)}・${fmtNum(count)} 項</p></header>
      ${body || '<p>這個範圍沒有可列印的內容。</p>'}
      <footer class="pr-foot">${esc(SITE.name)}・大考中心高中英文參考詞彙表 Level 1～6</footer></div>` };
  }
  function chipGroup(key, items, label) {
    return `<fieldset class="pr-fs"><legend>${label}</legend><div class="chips">${items.map(([v, l]) => `<button type="button" class="chip sm" data-pf="${key}" data-v="${esc(String(v))}" aria-pressed="${P[key].map(String).includes(String(v))}">${esc(l)}</button>`).join('')}</div></fieldset>`;
  }
  function printHTML() {
    const sel = printSelection();
    const sh = sheetHTML(sel);
    const f = FORMATS.find(x => x.key === P.format);
    const sw = (k, l) => `<label class="opt"><input type="checkbox" data-ps="${k}" ${P.show[k] ? 'checked' : ''}>${l}</label>`;
    return `<div class="pr-layout">
      <div class="pr-form card">
        <div class="pr-row"><label for="pr-src">範圍</label><select class="select" id="pr-src" data-pk="src">${sourceOptions(P.src)}</select></div>
        <details class="pr-more" ${P.years.length || P.parts.length || P.pos.length || P.kinds.length || P.levels.length ? 'open' : ''}><summary>進一步篩選(級別、詞性、字義類型、熟悉度)</summary>
          ${chipGroup('years', data.years.map(y => [y, `Level ${y}`]), '官方級別')}
          ${data.parts.length ? chipGroup('parts', data.parts.map(p => [p.code, p.label]), '大題') : ''}
          ${chipGroup('pos', POS_GROUPS.map(g => [g.key, g.label]), '詞性')}
          ${chipGroup('kinds', [['original', KIND_LABELS.original], ['extended', KIND_LABELS.extended]], '字義類型')}
          ${chipGroup('levels', LEVELS.map(l => [l.value, l.label]), '熟悉度')}
        </details>
        <div class="pr-row"><label for="pr-format">版型</label><select class="select" id="pr-format" data-pk="format">${FORMATS.map(x => `<option value="${x.key}" ${P.format === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>
        <p class="section-note">${esc(f.desc)}</p>
        ${P.format === 'teacher' ? `<div class="pr-row"><label for="pr-tof">對應練習單</label><select class="select" id="pr-tof" data-pk="teacherOf">${PRACTICE_KINDS.map(k => `<option value="${k}" ${P.teacherOf === k ? 'selected' : ''}>${esc(FORMATS.find(x => x.key === k).label)}</option>`).join('')}</select></div>` : ''}
        <fieldset class="pr-fs"><legend>顯示內容</legend><div class="pr-opts">
          ${sw('en', '英文')}${sw('zh', '中文')}${sw('pos', '詞性')}${sw('ex', '英文例句')}${sw('exZh', '例句翻譯')}${sw('src', '學測出處')}${sw('ext', '熟字僻義')}${sw('notes', '個人筆記')}${f.practice && P.format !== 'teacher' ? sw('answers', '最後附解答') : ''}
        </div></fieldset>
        <div class="pr-grid">
          <div class="pr-row"><label for="pr-order">順序</label><select class="select sm" id="pr-order" data-pk="order">${[['alpha', '字母'], ['question', '年度與題號'], ['level', '熟悉度 低 → 高'], ['random', '隨機']].map(([k, l]) => `<option value="${k}" ${P.order === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="pr-row"><label for="pr-pp">每頁數量</label><select class="select sm" id="pr-pp" data-pk="perPage">${[[0, '自動'], [10, '10'], [15, '15'], [20, '20'], [25, '25'], [30, '30']].map(([k, l]) => `<option value="${k}" ${P.perPage === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="pr-row"><label for="pr-font">字體</label><select class="select sm" id="pr-font" data-pk="font">${[['sm', '小'], ['md', '標準'], ['lg', '大']].map(([k, l]) => `<option value="${k}" ${P.font === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="pr-row"><label for="pr-cols">欄數</label><select class="select sm" id="pr-cols" data-pk="cols">${[[1, '單欄'], [2, '雙欄']].map(([k, l]) => `<option value="${k}" ${P.cols === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        </div>
        <div class="pr-row"><label for="pr-title">標題(選填)</label><input class="input" id="pr-title" data-pk="title" maxlength="60" value="${esc(P.title)}" placeholder="${esc(`${f.label}｜${sel.src.title}`)}"></div>
        <p class="gs-count" aria-live="polite">範圍內 ${fmtNum(sel.groups.length)} 個詞條、${fmtNum(sel.senseCount)} 個字義；講義 ${fmtNum(sh.count)} 項${sh.skipped ? `(${P.format === 'cloze' || P.teacherOf === 'cloze' && P.format === 'teacher' ? `${fmtNum(sh.skipped)} 個字義沒有可挖空的例句，已略過` : `${fmtNum(sh.skipped)} 個只有一個字義的單字未列入`})` : ''}${sh.truncated ? `；一次最多 ${fmtNum(MAX_PRINT)} 項，請縮小範圍` : ''}</p>
        <div class="pr-actions">
          <button type="button" class="btn primary" data-pa="print" ${sh.count ? '' : 'disabled'}>${icon('printer')}列印或另存 PDF</button>
          ${P.order === 'random' ? `<button type="button" class="btn" data-pa="reshuffle">${icon('shuffle')}重新排序</button>` : ''}
        </div>
        <p class="section-note">在列印視窗的「目的地」選擇「另存為 PDF」即可存成 PDF。紙張選 A4；若要去除頁首頁尾的網址與日期，取消勾選「頁首及頁尾」。</p>
      </div>
      <div class="pr-preview" role="region" tabindex="0" aria-label="講義預覽(A4)">${sh.html}</div>
    </div>`;
  }

  /* ============================== 自動朗讀 ============================== */
  const player = { items: [], idx: 0, playing: false, phase: '', timer: null, revealed: false, srcKey: null };
  function listenItems() {
    const set = new Set(sourceSenseIds(LO.src).ids);
    const out = [];
    data.entries.forEach(e => {
      const ss = (e.senses || []).filter(s => set.has(s.senseId));
      if (!ss.length) return;
      if (LO.unit === 'entry') out.push({ e, senses: ss });
      else ss.forEach(s => out.push({ e, senses: [s] }));
    });
    out.sort((a, b) => a.e._.alphaRank - b.e._.alphaRank);
    return out;
  }
  function refreshItems() {
    const key = `${LO.src}|${LO.unit}`;
    if (player.srcKey !== key) { stopPlayer(true); player.items = listenItems(); player.idx = 0; player.srcKey = key; }
  }
  function stopPlayer(reset) {
    player.playing = false; player.phase = '';
    clearTimeout(player.timer); player.timer = null;
    speech.stop();
    if (reset) player.idx = 0;
  }
  function seqFor(it) {
    const v = getVoice();
    const ex = it.senses.find(s => s.example && s.example.en);
    const seq = [];
    for (let i = 0; i < v.repeatWord; i++) seq.push({ text: it.e.headword, lang: 'en', after: i + 1 < v.repeatWord ? 600 : (v.think ? v.think * 1000 : 400), phase: 'word' });
    seq.push({ reveal: true });
    if (v.readZh) seq.push({ text: it.senses.map(meanOf).join('；'), lang: 'zh-TW', after: 500, phase: 'zh' });
    if (v.readEx && ex) seq.push({ text: ex.example.en, lang: 'en', after: 300, phase: 'ex' });
    return seq;
  }
  function run(seq, k) {
    if (!player.playing || destroyed) return;
    if (k >= seq.length) { player.phase = 'gap'; paintPlayer(); player.timer = setTimeout(() => advance(1, true), getVoice().gap * 1000); return; }
    const p = seq[k];
    if (p.reveal) { player.revealed = true; paintPlayer(); run(seq, k + 1); return; }
    player.phase = p.phase; paintPlayer();
    const fc = getFc();
    const ok = speech.speak(p.text, { accent: fc.accent, voiceURI: fc.voiceURI, rate: fc.rate, lang: p.lang === 'en' ? undefined : p.lang, onend: () => { if (!player.playing) return; player.phase = p.phase === 'word' ? 'think' : p.phase; paintPlayer(); player.timer = setTimeout(() => run(seq, k + 1), p.after); } });
    if (!ok) { stopPlayer(false); paintPlayer(); toast('這個裝置或瀏覽器目前無法朗讀'); }
  }
  function playCurrent() {
    clearTimeout(player.timer); speech.stop();
    const it = player.items[player.idx];
    if (!it) { stopPlayer(true); paintPlayer(); return; }
    player.revealed = !LO.hide;
    player.playing = true;
    paintPlayer();
    run(seqFor(it), 0);
  }
  function advance(d, auto) {
    const n = player.items.length;
    if (!n) return;
    let i = player.idx + d;
    if (i >= n) { if (auto && !getVoice().loop) { stopPlayer(false); player.idx = n - 1; player.revealed = true; paintPlayer(); toast('已朗讀完畢'); return; } i = 0; }
    if (i < 0) i = n - 1;
    player.idx = i; player.revealed = !LO.hide;
    clearTimeout(player.timer); speech.stop();
    if (player.playing) playCurrent(); else paintPlayer();
  }
  function cardHTML() {
    const it = player.items[player.idx];
    if (!it) return `<div class="ls-card card empty"><p>這個範圍目前沒有字彙。請換一個範圍，例如「全部字庫」或妳的單字本。</p></div>`;
    const ex = it.senses.find(s => s.example && s.example.en);
    const phaseText = { word: '朗讀單字', think: '回想字義…', zh: '朗讀中文', ex: '朗讀例句', gap: '下一個…' }[player.phase] || (player.playing ? '' : '已停止');
    return `<div class="ls-card card" aria-live="polite">
      <div class="ls-meta"><span>${fmtNum(player.idx + 1)} / ${fmtNum(player.items.length)}</span><span class="ls-phase">${esc(phaseText)}</span></div>
      <div class="ls-word" lang="en">${esc(it.e.headword)}</div>
      <div class="ls-mean ${player.revealed ? '' : 'is-hidden'}">${player.revealed ? it.senses.map(s => `<div>${posOf(s) ? `<span class="sense-pos">${esc(posOf(s))}</span> ` : ''}${esc(meanOf(s))}</div>`).join('') : '<span>(先回想中文意思)</span>'}</div>
      ${ex && player.revealed ? `<div class="ls-ex" lang="en">${esc(ex.example.en)}</div>${ex.example.zh ? `<div class="ls-ex-zh">${esc(ex.example.zh)}</div>` : ''}` : ''}
    </div>`;
  }
  function controlsHTML() {
    const n = player.items.length;
    return `<div class="ls-ctrl" role="group" aria-label="朗讀控制">
      <button type="button" class="btn icon-btn" data-ls="prev" ${n ? '' : 'disabled'} aria-label="上一個">${icon('prev')}</button>
      <button type="button" class="btn primary ls-play" data-ls="${player.playing ? 'pause' : 'play'}" ${n ? '' : 'disabled'}>${icon(player.playing ? 'pause' : 'play')}${player.playing ? '暫停' : (player.idx > 0 ? '繼續' : '開始朗讀')}</button>
      <button type="button" class="btn icon-btn" data-ls="next" ${n ? '' : 'disabled'} aria-label="下一個">${icon('next')}</button>
      <button type="button" class="btn icon-btn" data-ls="stop" ${n ? '' : 'disabled'} aria-label="停止並回到第一個">${icon('stop')}</button>
    </div>`;
  }
  function paintPlayer() {
    const c = root.querySelector('[data-ls-card]'), k = root.querySelector('[data-ls-ctrl]');
    if (c) c.innerHTML = cardHTML();
    if (k) { const had = document.activeElement && k.contains(document.activeElement) ? document.activeElement.dataset.ls : null; k.innerHTML = controlsHTML(); if (had) { const b = k.querySelector(`[data-ls="${had === 'play' || had === 'pause' ? (player.playing ? 'pause' : 'play') : had}"]`); if (b) b.focus(); } }
  }
  function listenHTML() {
    refreshItems();
    const fc = getFc(), v = getVoice();
    const sel = (id, k, list, cur, store2) => `<div class="pr-row"><label for="${id}">${k}</label><select class="select sm" id="${id}" data-lv="${store2}">${list.map(([val, l]) => `<option value="${val}" ${String(cur) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
    const sw = (k, l, on) => `<label class="opt"><input type="checkbox" data-lv="${k}" ${on ? 'checked' : ''}>${l}</label>`;
    return `${speech.supported() ? '' : `<div class="notice warn">${icon('info')}<span>這個瀏覽器不支援語音朗讀(Web Speech API)。可以改用 Chrome、Edge 或 Safari。</span></div>`}
      <div class="pr-layout ls-layout">
        <div class="pr-form card">
          <div class="pr-row"><label for="ls-src">朗讀清單</label><select class="select" id="ls-src" data-lv="src">${sourceOptions(LO.src)}</select></div>
          <div class="toggle-group sm" role="group" aria-label="朗讀單位"><button type="button" data-lv="unit" data-v="entry" aria-pressed="${LO.unit === 'entry'}">每個單字一次</button><button type="button" data-lv="unit" data-v="sense" aria-pressed="${LO.unit === 'sense'}">逐一字義</button></div>
          <div class="pr-grid">
            ${sel('ls-accent', '口音', [['us', '美式'], ['uk', '英式']], fc.accent, 'accent')}
            ${sel('ls-rate', '速度', RATES.map(r => [r.value, r.label]), fc.rate, 'rate')}
            ${sel('ls-pitch', '音高', PITCHES.map(r => [r.value, r.label]), v.pitch, 'pitch')}
            ${sel('ls-vol', '音量', VOLUMES.map(r => [r.value, r.label]), v.volume, 'volume')}
            ${sel('ls-rep', '單字重複', [[1, '1 次'], [2, '2 次'], [3, '3 次']], v.repeatWord, 'repeatWord')}
            ${sel('ls-think', '回想停頓', THINKS.map(t => [t, t ? `${t} 秒` : '不停頓']), v.think, 'think')}
            ${sel('ls-gap', '項目間隔', GAPS.map(t => [t, `${t} 秒`]), v.gap, 'gap')}
          </div>
          <div class="pr-opts">${sw('hide', '先隱藏中文(回想模式)', LO.hide)}${sw('readEx', '朗讀例句', v.readEx)}${sw('readZh', '朗讀中文意思', v.readZh)}${sw('loop', '播完從頭重複', v.loop)}</div>
          ${v.readZh && !speech.hasZhVoice() ? '<p class="section-note">這個裝置目前沒有中文語音，中文意思可能無法朗讀或念法不正確。</p>' : ''}
          <p class="section-note">實際可用的語音、離線時能否朗讀、關閉螢幕或切換到其他 App 後是否繼續播放，都由妳的裝置與瀏覽器決定；離開本頁時會自動停止。朗讀不會改變熟悉度或複習排程。</p>
        </div>
        <div class="ls-stage">
          <div data-ls-card>${cardHTML()}</div>
          <div data-ls-ctrl>${controlsHTML()}</div>
        </div>
      </div>`;
  }

  /* ============================== 資料匯出 ============================== */
  let exSrc = 'all';
  function exportHTML() {
    const n = sourceSenseIds(exSrc).ids.length;
    return `<div class="notice">${icon('shield')}<span>所有檔案都只在妳按下按鈕時，在這台裝置上產生並下載；本站不會把學習紀錄上傳或傳送給任何人。CSV 使用 UTF-8 編碼，可用 Excel、Numbers 或 Google 試算表開啟。</span></div>
      <section class="section"><h2 class="section-title">CSV 表格</h2>
        <div class="pr-row"><label for="ex-src">字彙範圍(適用前兩項)</label><select class="select" id="ex-src" data-ex="src">${sourceOptions(exSrc)}</select></div>
        <p class="gs-count">範圍內 ${fmtNum(n)} 個字義</p>
        <ul class="ex-list">${DATASETS.map(d => `<li class="card ex-item"><div><h3>${esc(d.label)}</h3><p class="section-note">${esc(d.desc)}</p></div><button type="button" class="btn sm" data-exd="${d.key}" ${(d.key === 'senses' || d.key === 'entries') && !n ? 'disabled' : ''}>${icon('download')}下載 CSV</button></li>`).join('')}</ul>
      </section>
      <section class="section"><h2 class="section-title">JSON 與學習報告</h2>
        <ul class="ex-list">
          <li class="card ex-item"><div><h3>完整備份(JSON)</h3><p class="section-note">包含所有學習紀錄與設定，可在其他裝置「匯入還原」。不包含字庫本身。</p></div><button type="button" class="btn sm primary" data-exj="backup">${icon('download')}下載備份</button></li>
          <li class="card ex-item"><div><h3>範圍字彙(JSON)</h3><p class="section-note">上方範圍內的字義清單與個人紀錄，方便自行整理。</p></div><button type="button" class="btn sm" data-exj="list" ${n ? '' : 'disabled'}>${icon('download')}下載 JSON</button></li>
          <li class="card ex-item"><div><h3>學習成果報告(列印／PDF／CSV)</h3><p class="section-note">可選擇日期範圍、級別與內容，在學習分析頁產生。</p></div><a class="btn sm" href="#/analytics?tab=report">${icon('chart')}前往學習報告</a></li>
        </ul>
      </section>`;
  }

  /* ============================== 繪製與互動 ============================== */
  function body() { return tab === 'print' ? printHTML() : tab === 'listen' ? listenHTML() : exportHTML(); }
  function render(keepScroll) {
    const y = window.scrollY;
    root.innerHTML = `<div class="view tools-view">
      <header class="page-head"><h1 class="page-title">學習工具</h1>
        <p class="page-desc">列印講義、自動朗讀與資料匯出。這些工具只讀取紀錄，不會改變妳的熟悉度或複習排程。</p></header>
      <nav class="rv-tabs" aria-label="學習工具" role="tablist">${TABS.map(t => `<button type="button" class="rv-tab" role="tab" data-ttab="${t.key}" aria-selected="${tab === t.key}">${icon(t.icon)}<span>${esc(t.label)}</span></button>`).join('')}</nav>
      <section class="section tools-body" data-tools-body>${body()}</section>
    </div>`;
    document.body.classList.toggle('pr-printing', tab === 'print');
    if (keepScroll) window.scrollTo(0, y);
  }
  function rerenderBody() {
    const b = root.querySelector('[data-tools-body]');
    if (!b) { render(true); return; }
    const y = window.scrollY;
    const focusId = document.activeElement && b.contains(document.activeElement) ? (document.activeElement.id || null) : null;
    const focusSel = document.activeElement && b.contains(document.activeElement) && !focusId ? selectorOf(document.activeElement) : null;
    b.innerHTML = body();
    window.scrollTo(0, y);
    const el = focusId ? b.querySelector('#' + CSS.escape(focusId)) : focusSel ? b.querySelector(focusSel) : null;
    if (el) el.focus();
  }
  function selectorOf(el) {
    for (const a of ['data-pf', 'data-ps', 'data-lv', 'data-pa', 'data-exd', 'data-exj']) {
      if (el.hasAttribute(a)) { const v = el.getAttribute('data-v'); return `[${a}="${CSS.escape(el.getAttribute(a))}"]${v != null ? `[data-v="${CSS.escape(v)}"]` : ''}`; }
    }
    return null;
  }
  /* 列印版面(body.pr-printing，只在 @media print 生效)在「列印講義」分頁一直套用，不在按鈕後計時移除：
     手機的列印視窗不會讓 print() 等待，選紙張等設定時會重新排版，提早移除會印出整個畫面；
     用瀏覽器選單「列印」／「分享 → 列印」也一樣只印講義。列印視窗沒有出現時(iPhone 主畫面 App 等)顯示說明。 */
  function doPrint() {
    document.body.classList.add('pr-printing');
    printWithHelp();
  }
  function onClick(e) {
    const t = e.target.closest('[data-ttab]');
    if (t) { if (tab === 'listen') stopPlayer(false); tab = t.dataset.ttab; setHash(`#/tools?tab=${tab}`); render(true); root.querySelector(`[data-ttab="${tab}"]`).focus(); return; }
    const pf = e.target.closest('[data-pf]');
    if (pf) { const k = pf.dataset.pf, v = pf.dataset.v, a = P[k].map(String); const i = a.indexOf(v); if (i >= 0) a.splice(i, 1); else a.push(v); P[k] = (k === 'years' || k === 'levels') ? a.map(Number) : a; save(); rerenderBody(); return; }
    const pa = e.target.closest('[data-pa]');
    if (pa && !pa.disabled) { if (pa.dataset.pa === 'print') doPrint(); if (pa.dataset.pa === 'reshuffle') { P.seed = (P.seed % 100000) + 1; save(); rerenderBody(); } return; }
    const ls = e.target.closest('[data-ls]');
    if (ls && !ls.disabled) {
      const k = ls.dataset.ls;
      if (k === 'play') { if (!speech.supported()) { toast('這個瀏覽器不支援語音朗讀'); return; } player.playing = true; playCurrent(); }
      if (k === 'pause') { stopPlayer(false); player.revealed = true; paintPlayer(); }
      if (k === 'stop') { stopPlayer(true); player.revealed = !LO.hide; paintPlayer(); }
      if (k === 'prev') advance(-1, false);
      if (k === 'next') advance(1, false);
      return;
    }
    const lv = e.target.closest('button[data-lv="unit"]');
    if (lv) { LO.unit = lv.dataset.v; save(); rerenderBody(); return; }
    const exd = e.target.closest('[data-exd]');
    if (exd) { const r = sourceSenseIds(exSrc); downloadDataset(exd.dataset.exd, r.ids, r.title); return; }
    const exj = e.target.closest('[data-exj]');
    if (exj) {
      if (exj.dataset.exj === 'backup') { doExport(); return; }
      const r = sourceSenseIds(exSrc);
      exportListJSON({ key: exSrc, kind: 'range', title: r.title, ids: r.ids });
    }
  }
  function onChange(e) {
    const el = e.target;
    if (el.dataset.pk) {
      const k = el.dataset.pk;
      P[k] = ['perPage', 'cols'].includes(k) ? Number(el.value) : el.value;
      if (k === 'format' && FORMATS.find(f => f.key === el.value).practice) P.show.answers = P.show.answers !== false;
      save(); if (k !== 'title') rerenderBody(); return;
    }
    if (el.dataset.ps) { P.show[el.dataset.ps] = el.checked; save(); rerenderBody(); return; }
    if (el.dataset.lv) {
      const k = el.dataset.lv;
      if (k === 'src') { LO.src = el.value; save(); rerenderBody(); return; }
      if (k === 'hide') { LO.hide = el.checked; save(); if (!player.playing) player.revealed = !LO.hide; paintPlayer(); return; }
      if (k === 'accent') { setFc('accent', el.value); setFc('voiceURI', ''); return; }
      if (k === 'rate') { setFc('rate', Number(el.value)); return; }
      if (['readEx', 'readZh', 'loop'].includes(k)) { setVoice(k, el.checked); if (k === 'readZh') rerenderBody(); return; }
      setVoice(k, Number(el.value));
      return;
    }
    if (el.dataset.ex === 'src') { exSrc = el.value; rerenderBody(); }
  }
  let titleT = null;
  function onInput(e) {
    if (e.target.dataset.pk === 'title') {
      P.title = e.target.value.slice(0, 60); save();
      clearTimeout(titleT);
      titleT = setTimeout(() => { const pv = root.querySelector('.pr-preview'); if (pv && !destroyed) pv.innerHTML = sheetHTML(printSelection()).html; }, 250);
    }
  }
  function onKey(e) {
    const t = e.target.closest('[data-ttab]');
    if (!t || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    e.preventDefault();
    const i = TABS.findIndex(x => x.key === t.dataset.ttab);
    if (tab === 'listen') stopPlayer(false);
    tab = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length].key;
    setHash(`#/tools?tab=${tab}`); render(true); root.querySelector(`[data-ttab="${tab}"]`).focus();
  }
  const onVis = () => { /* 背景時不主動停止(由瀏覽器決定)；回到前景時同步畫面 */ if (!document.hidden && tab === 'listen') paintPlayer(); };
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  root.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVis);
  const unsubMine = mine.subscribe(() => { if (destroyed || player.playing) return; player.srcKey = null; if (tab !== 'listen') rerenderBody(); });
  render(false);
  return {
    destroy() {
      destroyed = true;
      stopPlayer(false);
      clearTimeout(saveT); clearTimeout(titleT);
      lsSet(LS_TOOLS, { print: P, listen: LO });
      unsubMine();
      document.body.classList.remove('pr-printing');
      root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); root.removeEventListener('input', onInput); root.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
    },
  };
}

function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
