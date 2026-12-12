/* ==========================================================================
   Phase 8：學測專區（#/gsat?tab=freq|poly|rare|relations|levels）
   - 歷屆高頻字彙：依 111～115 字庫的實際出處統計「出現次數」（出處筆數）與「出現年度數」，並列出年度、大題、題號。
     只統計這五個年度的字庫，不代表所有歷屆學測的完整出現頻率。
   - 多義字及多詞性：同一詞條的原題字義與延伸字義、不同年度的考法、個別字義熟悉度。
   - 熟字僻義：只採用已審查的資料（Phase 8.2.1 起 75 題經教師核准），不把延伸字義當成熟字僻義。
   - 衍生字與搭配詞、大考中心 Level 1～6：字庫尚無正式資料，只提供可擴充架構與比對工具，不推測。
   本頁只讀取紀錄，不寫入任何學習紀錄。
   ========================================================================== */
import { getData, splitPos, KIND_LABELS } from '../data.js';
import * as store from '../store.js';
import { levelLabel } from '../levels.js';
import { entryLevel } from '../progress.js';
import { esc, icon, fmtNum, toast, normalizeForMatch } from '../ui.js';
import { openLibraryWith, setPendingScroll } from '../nav.js';
import * as mine from '../mine/mstore.js';
import { MULTI_SENSE_MIN } from '../mine/smart.js';
import { launchList } from '../mine/launch.js';
import { queueQuiz } from './quiz.js';
import * as H from '../planner/handoff.js';
import { toCSV, downloadText, stampName } from '../tools/csv.js';
import { downloadJSON } from '../ui.js';

const TABS = [
  { key: 'freq', label: '歷屆高頻字彙', icon: 'layers' },
  { key: 'poly', label: '多義字與多詞性', icon: 'layers' },
  { key: 'rare', label: '熟字僻義', icon: 'flag' },
  { key: 'relations', label: '衍生字與搭配詞', icon: 'tag' },
  { key: 'levels', label: '字彙級別', icon: 'chart' },
];
const PAGE = 40;
function qp() { return new URLSearchParams((location.hash.split('?')[1] || '')); }
function setHash(h) { try { history.replaceState(null, '', h); } catch (e) { /* noop */ } }
const go = h => { if (location.hash === h) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = h; };

export function createGsatView(root) {
  const data = getData();
  let tab = TABS.some(t => t.key === qp().get('tab')) ? qp().get('tab') : 'freq';
  const st = { minYears: 2, onlyWeak: false, sort: 'years', shown: PAGE, polyKind: 'multi', polyWeakExt: false, polyShown: PAGE };
  let levelReport = null;
  let destroyed = false;

  /* ------------------------------ 高頻字彙 ------------------------------ */
  const yearsDist = [1, 2, 3, 4, 5].map(n => data.entries.filter(e => e._.years.length === n).length);
  function freqItems() {
    let list = data.entries.filter(e => e._.years.length >= st.minYears);
    if (st.onlyWeak) list = list.filter(e => entryLevel(e) < 4);
    const by = {
      years: (a, b) => (b._.years.length - a._.years.length) || (b._.freq - a._.freq) || (a._.alphaRank - b._.alphaRank),
      count: (a, b) => (b._.freq - a._.freq) || (b._.years.length - a._.years.length) || (a._.alphaRank - b._.alphaRank),
      alpha: (a, b) => a._.alphaRank - b._.alphaRank,
      level: (a, b) => (entryLevel(a) - entryLevel(b)) || (b._.years.length - a._.years.length) || (a._.alphaRank - b._.alphaRank),
    }[st.sort];
    return list.slice().sort(by);
  }
  function idsOf(entries) { return entries.flatMap(e => (e.senses || []).map(s => s.senseId)); }
  function srcLine(s) { return `<span class="gs-src"><b>${s.year}</b> ${esc(s.part ? s.part.label : '')}・${esc(s.src || '')}${s.origin === 'passage' ? '・題幹／文章' : ''}</span>`; }
  function freqHTML() {
    const items = freqItems();
    const ids = idsOf(items);
    return `<div class="notice">${icon('info')}<span>統計範圍只有 111～115 學年度學測英文的五份字庫（${fmtNum(data.counts.entries)} 個詞條、${fmtNum(data.counts.records)} 筆出處），<strong>不代表所有歷屆學測的完整出現頻率</strong>。「出現次數」＝在這五年字庫中的出處筆數（同一年可能出現多次）；「出現年度數」＝出現在幾個不同年度。</span></div>
      <div class="gs-dist card" role="table" aria-label="依出現年度數分布">
        ${yearsDist.map((n, i) => `<div class="gs-dist-cell" role="row"><span role="rowheader">${i + 1} 個年度</span><b role="cell">${fmtNum(n)}</b><span role="cell">個詞條</span></div>`).join('')}
      </div>
      <div class="gs-tools">
        <div class="toggle-group sm" role="group" aria-label="最少出現年度數">${[2, 3, 4, 5].map(n => `<button type="button" data-gs="minYears" data-v="${n}" aria-pressed="${st.minYears === n}">≥ ${n} 個年度</button>`).join('')}</div>
        <label class="opt"><input type="checkbox" data-gs="onlyWeak" ${st.onlyWeak ? 'checked' : ''}>只看尚未熟練</label>
        <label class="sr-only" for="gs-sort">排序</label>
        <select class="select sm" id="gs-sort" data-gs="sort">${[['years', '出現年度數 多 → 少'], ['count', '出現次數 多 → 少'], ['level', '熟悉度 低 → 高'], ['alpha', '字母 A → Z']].map(([k, l]) => `<option value="${k}" ${st.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <p class="gs-count" aria-live="polite">符合 <strong>${fmtNum(items.length)}</strong> 個詞條、${fmtNum(ids.length)} 個字義${st.onlyWeak ? '（高頻但尚未熟練）' : ''}</p>
      <div class="gs-acts" role="group" aria-label="用這些字彙學習">
        <button type="button" class="btn sm" data-gsa="flashcards" ${ids.length ? '' : 'disabled'}>${icon('cards')}單字卡</button>
        <button type="button" class="btn sm" data-gsa="quiz" ${ids.length ? '' : 'disabled'}>${icon('target')}自我測驗</button>
        <button type="button" class="btn sm" data-gsa="review" ${ids.length ? '' : 'disabled'}>${icon('refresh')}智慧複習</button>
        <button type="button" class="btn sm" data-gsa="plan">${icon('calendar')}複習計畫</button>
        <button type="button" class="btn sm" data-gsa="save" ${ids.length ? '' : 'disabled'}>${icon('star')}存成單字本</button>
        <button type="button" class="btn sm" data-gsa="csv" ${ids.length ? '' : 'disabled'}>${icon('download')}CSV</button>
      </div>
      <ol class="gs-list">${items.slice(0, st.shown).map((e, i) => {
        const lv = entryLevel(e);
        return `<li class="card gs-item">
          <div class="gs-item-head"><span class="gs-rank">${i + 1}</span><a class="gs-word" lang="en" href="#/library" data-open="${e.entryId}">${esc(e.headword)}</a>
            <span class="gs-nums"><span><b>${fmtNum(e._.years.length)}</b> 個年度</span><span><b>${fmtNum(e._.freq)}</b> 次</span></span>
            <span class="gs-level"><span class="lv-dot lv-${lv}"></span>${esc(levelLabel(lv))}</span></div>
          <div class="gs-years">${e._.years.map(y => `<span class="badge">${y}</span>`).join('')}</div>
          <div class="gs-srcs">${e._.sources.map(srcLine).join('')}</div>
        </li>`;
      }).join('')}</ol>
      ${items.length > st.shown ? `<button type="button" class="btn sm ghost gs-more" data-gs="more">已顯示 ${fmtNum(st.shown)} / ${fmtNum(items.length)}，載入更多</button>` : ''}`;
  }

  /* ------------------------------ 多義字與多詞性 ------------------------------ */
  function polyItems() {
    let list = data.entries.filter(e => {
      const multi = (e.senses || []).length >= MULTI_SENSE_MIN;
      return st.polyKind === 'multi' ? multi : st.polyKind === 'pos' ? e._.multiPos : (multi || e._.multiPos);
    });
    if (st.polyWeakExt) list = list.filter(e => (e.senses || []).some(s => s.kind === 'original' && store.getSenseLevel(s.senseId) > 0) && (e.senses || []).some(s => s.kind !== 'original' && store.getSenseLevel(s.senseId) < 4));
    return list;
  }
  function senseRow(s) {
    const lv = store.getSenseLevel(s.senseId);
    const p = splitPos(s);
    const src = s._.source;
    return `<li class="gs-sense${s.kind === 'original' ? ' orig' : ''}"><span class="gs-kind">${esc(KIND_LABELS[s.kind] || s.kind)}</span>
      <span class="gs-def">${p.pos ? `<span class="sense-pos">${esc(p.pos)}</span> ` : ''}${esc(p.rest)}</span>
      ${src ? `<span class="gs-src-mini">${src.year}・${esc(src.part ? src.part.label : '')}</span>` : ''}
      <span class="gs-level"><span class="lv-dot lv-${lv}"></span>${esc(levelLabel(lv))}</span></li>`;
  }
  function polyHTML() {
    const items = polyItems();
    const ids = idsOf(items);
    const weakExt = items.flatMap(e => (e.senses || []).filter(s => s.kind !== 'original' && store.getSenseLevel(s.senseId) < 4).map(s => s.senseId));
    return `<p class="section-note">多義字＝${MULTI_SENSE_MIN} 個以上字義的詞條（與單字卡、學習計畫相同的標準）；多詞性＝有兩種以上詞性。同一詞條的每個字義都分別記錄熟悉度。</p>
      <div class="gs-tools">
        <div class="toggle-group sm" role="group" aria-label="類型">${[['multi', '多義字'], ['pos', '多詞性'], ['both', '多義字或多詞性']].map(([k, l]) => `<button type="button" data-gs="polyKind" data-v="${k}" aria-pressed="${st.polyKind === k}">${l}</button>`).join('')}</div>
        <label class="opt"><input type="checkbox" data-gs="polyWeakExt" ${st.polyWeakExt ? 'checked' : ''}>只看「原題已學、延伸字義尚未掌握」</label>
      </div>
      <p class="gs-count" aria-live="polite">符合 <strong>${fmtNum(items.length)}</strong> 個詞條、${fmtNum(ids.length)} 個字義；尚未熟練的延伸字義 ${fmtNum(weakExt.length)} 個</p>
      <div class="gs-acts" role="group" aria-label="多義字練習">
        <button type="button" class="btn sm" data-gsa="poly-cards" ${ids.length ? '' : 'disabled'}>${icon('layers')}多義字單字卡（多重字義）</button>
        <button type="button" class="btn sm" data-gsa="poly-quiz" ${weakExt.length ? '' : 'disabled'}>${icon('target')}多義字弱點練習</button>
        <button type="button" class="btn sm" data-gsa="poly-save" ${weakExt.length ? '' : 'disabled'}>${icon('star')}未掌握延伸字義存成單字本</button>
      </div>
      <ul class="gs-list poly">${items.slice(0, st.polyShown).map(e => {
        const orig = (e.senses || []).filter(s => s.kind === 'original');
        const ext = (e.senses || []).filter(s => s.kind !== 'original');
        const yearsWithOrig = [...new Set(orig.map(s => s._.year))];
        return `<li class="card gs-item">
          <div class="gs-item-head"><a class="gs-word" lang="en" href="#/library" data-open="${e.entryId}">${esc(e.headword)}</a>
            <span class="gs-nums"><span><b>${fmtNum((e.senses || []).length)}</b> 個字義</span>${(e.pos || []).length ? `<span lang="en">${esc(e.pos.map(p => p + '.').join(' '))}</span>` : ''}</span></div>
          <div class="gs-cols">
            <div><h4 class="gs-h">原題字義${yearsWithOrig.length > 1 ? `（${yearsWithOrig.length} 個年度的考法）` : ''}</h4><ul class="gs-senses">${orig.map(senseRow).join('') || '<li class="muted">—</li>'}</ul></div>
            <div><h4 class="gs-h">延伸字義</h4><ul class="gs-senses">${ext.map(senseRow).join('') || '<li class="muted">沒有延伸字義</li>'}</ul></div>
          </div>
        </li>`;
      }).join('')}</ul>
      ${items.length > st.polyShown ? `<button type="button" class="btn sm ghost gs-more" data-gs="polyMore">已顯示 ${fmtNum(st.polyShown)} / ${fmtNum(items.length)}，載入更多</button>` : ''}`;
  }

  /* ------------------------------ 熟字僻義 ------------------------------ */
  function rareHTML() {
    const mine2 = mine.isReady() ? mine.senseIdsForTags(['T-rare']) : [];
    return `<div class="notice">${icon('info')}<span>熟字僻義（常見單字的不常見字義）只採用有可靠依據或經教師確認的內容。字庫中的「延伸字義」不等於熟字僻義，本站不會自動把延伸字義認定為熟字僻義。</span></div>
      <dl class="kv gs-kv" data-gs-rare>
        <dt>經教師審查通過的熟字僻義題</dt><dd data-k="approved">0 題（目前沒有）</dd>
        <dt>待教師人工審查的熟字僻義題</dt><dd data-k="pending">140 題（維持待審，不會出題）</dd>
        <dt>學測詞彙模擬題</dt><dd data-k="mock">40 題（維持待審，不會出題）</dd>
        <dt data-k="poly-dt" hidden>改列一般多義字辨識的審查修訂題</dt><dd data-k="poly" hidden></dd>
      </dl>
      <p class="section-note">審查方式：老師在「自我測驗 → 教師題庫」審查後匯出審查決定，經 GitHub 更新 <code>data/quiz/review-overrides.json</code> 才會正式開放。網站更新不會自動批准任何待審題目。</p>
      <h3 class="my-sub">妳自己標記的熟字僻義（個人分類）</h3>
      <p class="section-note">這是妳用「熟字僻義」標籤標記的字彙，屬於個人筆記性質，和正式分類分開。</p>
      ${mine2.length ? `<p><strong>${fmtNum(mine2.length)}</strong> 個字義　<a class="btn sm" href="#/my?tab=list&id=${encodeURIComponent('tag:T-rare')}">查看與練習</a></p>` : '<p class="muted">還沒有標記。在字庫的字義旁按「整理」，即可加上「熟字僻義」標籤。</p>'}`;
  }

  /* ------------------------------ 衍生字與搭配詞 ------------------------------ */
  function relationsHTML() {
    const fields = [['derivatives', '衍生字家族'], ['synonyms', '同義字'], ['antonyms', '反義字'], ['collocations', '搭配詞']];
    const have = Object.fromEntries(fields.map(([k]) => [k, data.entries.reduce((n, e) => n + (e[k] ? 1 : 0) + (e.senses || []).reduce((m, s) => m + (s[k] ? 1 : 0), 0), 0)]));
    const notes = mine.isReady() ? mine.allNotes() : [];
    const conf = notes.filter(n => n.f.confusable).length, coll = notes.filter(n => n.f.collocation).length;
    return `<div class="notice">${icon('info')}<span>字庫已預留衍生字、同義字、反義字與搭配詞欄位，但目前沒有經過確認的資料。本站不會自行產生衍生字關係、介系詞搭配或字義；待有可靠資料（例如老師提供的整理表）後再匯入。</span></div>
      <dl class="kv gs-kv">${fields.map(([k, l]) => `<dt>${l}</dt><dd data-rel="${k}">${have[k] ? `${fmtNum(have[k])} 筆` : '尚未提供資料'}</dd>`).join('')}</dl>
      <p class="section-note">資料格式與匯入方式見 <code>lab/docs/EXTENSION-DATA.md</code>；匯入後會出現在字庫詞條與本頁。</p>
      <h3 class="my-sub">妳自己的整理（個人筆記）</h3>
      <p>容易混淆的單字 <strong>${fmtNum(conf)}</strong> 則、個人搭配詞整理 <strong>${fmtNum(coll)}</strong> 則。<a class="btn sm" href="#/my?tab=notes">查看筆記</a></p>`;
  }

  /* ------------------------------ 大考中心字彙級別（比對工具） ------------------------------ */
  function levelsHTML() {
    const r = levelReport;
    return `<div class="notice">${icon('info')}<span>大考中心 Level 1～6 分級需要正式字彙表。在 Howard 提供大考中心正式對照表之前，本站不會推測任何單字的級別，字庫與篩選也不會顯示級別。</span></div>
      <h3 class="my-sub">正式字彙表比對工具（預覽用）</h3>
      <p class="section-note">選擇 CSV 檔（兩欄：英文單字, 級別 1～6；第一列可為標題），在這個瀏覽器中比對 ${fmtNum(data.counts.words)} 個單字詞條。比對結果只在此頁顯示與下載，<strong>不會儲存、不會套用到網站</strong>；正式套用需經 GitHub 更新字庫。</p>
      <input type="file" accept=".csv,text/csv,.tsv,.txt" id="gs-level-file" class="sr-only" tabindex="-1">
      <button type="button" class="btn sm" data-gs="level-pick">${icon('upload')}選擇字彙表 CSV</button>
      ${r ? `<div class="card gs-level-report" data-gs-level-report>
        <dl class="kv">
          <dt>檔案</dt><dd>${esc(r.file)}</dd>
          <dt>有效列數</dt><dd>${fmtNum(r.valid)}（略過 ${fmtNum(r.invalid)} 列格式不正確）</dd>
          <dt>對應到字庫單字</dt><dd>${fmtNum(r.matched)} / ${fmtNum(r.words)} 個單字詞條</dd>
          ${[1, 2, 3, 4, 5, 6].map(l => `<dt>Level ${l}</dt><dd>${fmtNum(r.byLevel[l] || 0)}</dd>`).join('')}
          <dt>字庫中未對應</dt><dd>${fmtNum(r.unmatchedLex.length)} 個（片語不在比對範圍）</dd>
          <dt>字彙表中不在字庫</dt><dd>${fmtNum(r.notInLex)} 個</dd>
          ${r.conflicts ? `<dt>同一單字多個級別</dt><dd>${fmtNum(r.conflicts)} 個（採最低級別）</dd>` : ''}
        </dl>
        <div class="gs-acts"><button type="button" class="btn sm" data-gs="level-csv">${icon('download')}下載比對結果 CSV</button><button type="button" class="btn sm" data-gs="level-json">${icon('download')}下載對照草稿 JSON</button></div>
      </div>` : ''}`;
  }
  function parseLevelCSV(text, name) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/);
    const map = new Map();
    let valid = 0, invalid = 0, conflicts = 0;
    lines.forEach((ln, i) => {
      if (!ln.trim()) return;
      const cols = ln.split(/[,\t;]/).map(x => x.trim().replace(/^"|"$/g, ''));
      const w = normalizeForMatch(cols[0] || '').replace(/\s+/g, ' ').trim();
      const lv = Number(String(cols[1] || '').replace(/[^\d]/g, ''));
      if (!w || !/^[a-z][a-z' .-]*$/.test(w) || !(lv >= 1 && lv <= 6)) { if (i > 0) invalid++; return; }
      valid++;
      if (map.has(w) && map.get(w) !== lv) { conflicts++; map.set(w, Math.min(map.get(w), lv)); } else map.set(w, lv);
    });
    const words = data.entries.filter(e => e.type === 'word');
    const levels = {};
    const byLevel = {};
    const unmatchedLex = [];
    const lexSet = new Set();
    words.forEach(e => {
      const k = normalizeForMatch(e.headword).trim();
      lexSet.add(k);
      if (map.has(k)) { levels[e.entryId] = map.get(k); byLevel[map.get(k)] = (byLevel[map.get(k)] || 0) + 1; }
      else unmatchedLex.push(e);
    });
    const notInLex = [...map.keys()].filter(k => !lexSet.has(k)).length;
    return { file: name, valid, invalid, conflicts, words: words.length, matched: Object.keys(levels).length, byLevel, levels, unmatchedLex, notInLex };
  }

  /* ------------------------------ 繪製與互動 ------------------------------ */
  function render() {
    const y = window.scrollY;
    root.innerHTML = `<div class="view">
      <header class="page-head"><h1 class="page-title">學測專區</h1>
        <p class="page-desc">依 111～115 學測字庫整理的高頻字彙、多義字、熟字僻義與延伸資料。只讀取紀錄，不會改變妳的熟悉度。</p></header>
      <nav class="rv-tabs" aria-label="學測專區" role="tablist">${TABS.map(t => `<button type="button" class="rv-tab" role="tab" data-gtab="${t.key}" aria-selected="${tab === t.key}" ${tab === t.key ? 'aria-current="page"' : ''}>${icon(t.icon)}<span>${esc(t.label)}</span></button>`).join('')}</nav>
      <section class="section gs-body" aria-label="${esc(TABS.find(t => t.key === tab).label)}">
        ${tab === 'freq' ? freqHTML() : tab === 'poly' ? polyHTML() : tab === 'rare' ? rareHTML() : tab === 'relations' ? relationsHTML() : levelsHTML()}
      </section>
    </div>`;
    window.scrollTo(0, y);
  }
  function practice(how, ids, label, extra = {}) {
    if (!ids.length) { toast('目前沒有字義'); return; }
    if (how === 'flashcards') { H.put('flashcards', { ids: ids.slice(0, 500), label, mode: extra.mode || 'en-zh', unit: extra.mode === 'multi' ? 'entry' : 'sense' }); go('#/flashcards?from=plan'); return; }
    if (how === 'review') { H.put('review', { ids: ids.slice(0, 500), label, practiceNotDue: true }); go('#/review?start=plan'); return; }
    if (how === 'quiz') {
      const pool = ids.slice(); for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      queueQuiz({ mode: 'plan', senseIds: pool.slice(0, 200), size: Math.min(20, pool.length), label, ...(extra.types ? { types: extra.types } : {}) });
    }
  }
  function saveList(ids, name) {
    const r = mine.createList({ name, items: ids.map(sid => ({ k: 's', id: sid })), origin: { from: 'gsat', note: tab } });
    if (r.ok) toast(`已存成單字本「${r.list.name}」`, { action: { label: '開啟', run: () => go(`#/my?tab=list&id=${encodeURIComponent(r.list.id)}`) } }); else toast(r.error);
  }
  async function onClick(e) {
    const t = e.target.closest('[data-gtab]');
    if (t) { tab = t.dataset.gtab; setHash(`#/gsat?tab=${tab}`); render(); root.querySelector(`[data-gtab="${tab}"]`).focus(); return; }
    const op = e.target.closest('[data-open]');
    if (op) { e.preventDefault(); setPendingScroll(op.dataset.open); openLibraryWith({}); return; }
    const g = e.target.closest('[data-gs]');
    if (g && g.tagName === 'BUTTON') {
      const k = g.dataset.gs;
      if (k === 'minYears') { st.minYears = Number(g.dataset.v); st.shown = PAGE; render(); return; }
      if (k === 'polyKind') { st.polyKind = g.dataset.v; st.polyShown = PAGE; render(); return; }
      if (k === 'more') { st.shown += PAGE; render(); return; }
      if (k === 'polyMore') { st.polyShown += PAGE; render(); return; }
      if (k === 'level-pick') { root.querySelector('#gs-level-file').click(); return; }
      if (k === 'level-csv' && levelReport) {
        const rows = data.entries.filter(x => x.type === 'word').map(x => [x.entryId, x.headword, levelReport.levels[x.entryId] || '']);
        downloadText(toCSV(['詞條ID', '單字', '比對到的級別（空白＝未對應）'], rows), `gsat-ceec-level-compare-${stampName()}.csv`);
        return;
      }
      if (k === 'level-json' && levelReport) {
        downloadJSON({ format: 'gsat-vocabulary-lab/ceec-levels-draft', formatVersion: 1, note: '比對草稿，尚未經確認，不可直接當成正式分級。', source: levelReport.file, createdAt: new Date().toISOString(), dataset: data.datasetInfo, matched: levelReport.matched, levels: levelReport.levels, unmatchedEntryIds: levelReport.unmatchedLex.map(x => x.entryId) }, `gsat-ceec-levels-draft-${stampName()}.json`);
        return;
      }
    }
    const a = e.target.closest('[data-gsa]');
    if (!a || a.disabled) return;
    const k = a.dataset.gsa;
    if (tab === 'freq') {
      const items = freqItems();
      const ids = idsOf(items);
      const label = `歷屆高頻字彙（${st.minYears} 個年度以上${st.onlyWeak ? '・尚未熟練' : ''}）`;
      if (k === 'plan') { launchList('smart:highfreq', 'plan'); return; }
      if (k === 'save') { saveList(ids, label.slice(0, 40)); return; }
      if (k === 'csv') {
        const rows = items.map(x => [x.entryId, x.headword, x._.years.length, x._.freq, x._.years.join('、'), x._.sources.map(s => `${s.year} ${s.part ? s.part.label : ''} ${s.src}`).join('；'), levelLabel(entryLevel(x))]);
        downloadText(toCSV(['詞條ID', '單字', '出現年度數', '出現次數', '出現年度', '出處（年度 大題 題號）', '詞條熟悉度'], rows), `gsat-high-frequency-${stampName()}.csv`);
        toast('已匯出高頻字彙 CSV（只統計 111～115 五個年度）');
        return;
      }
      practice(k, ids, label);
      return;
    }
    if (tab === 'poly') {
      const items = polyItems();
      const weakExt = items.flatMap(x => (x.senses || []).filter(s => s.kind !== 'original' && store.getSenseLevel(s.senseId) < 4).map(s => s.senseId));
      if (k === 'poly-cards') practice('flashcards', idsOf(items), '多義字練習', { mode: 'multi' });
      if (k === 'poly-quiz') practice('quiz', weakExt, '多義字弱點練習（尚未掌握的延伸字義）');
      if (k === 'poly-save') saveList(weakExt, '尚未掌握的延伸字義');
    }
  }
  function onChange(e) {
    const g = e.target.closest('[data-gs]');
    if (g && g.dataset.gs === 'onlyWeak') { st.onlyWeak = g.checked; st.shown = PAGE; render(); return; }
    if (g && g.dataset.gs === 'polyWeakExt') { st.polyWeakExt = g.checked; st.polyShown = PAGE; render(); return; }
    if (g && g.dataset.gs === 'sort') { st.sort = g.value; render(); return; }
    if (e.target.id === 'gs-level-file' && e.target.files && e.target.files[0]) {
      const f = e.target.files[0];
      e.target.value = '';
      if (f.size > 5 * 1024 * 1024) { toast('檔案太大（超過 5 MB）'); return; }
      f.text().then(txt => { if (destroyed) return; levelReport = parseLevelCSV(txt, f.name); render(); toast(`比對完成：對應 ${fmtNum(levelReport.matched)} 個單字（未套用到網站）`); }).catch(() => toast('無法讀取檔案'));
    }
  }
  function onKey(e) {
    const t = e.target.closest('[data-gtab]');
    if (!t || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    const i = TABS.findIndex(x => x.key === t.dataset.gtab);
    const n = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    e.preventDefault();
    tab = n.key; setHash(`#/gsat?tab=${tab}`); render(); root.querySelector(`[data-gtab="${tab}"]`).focus();
  }
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('keydown', onKey);
  const unsub = store.subscribe(evt => { if (evt.type !== 'saved' && evt.type !== 'error' && (tab === 'freq' || tab === 'poly')) { clearTimeout(rt); rt = setTimeout(() => { if (!destroyed) render(); }, 200); } });
  let rt = null;
  render();
  /* 待審題數由題庫清單讀取（與自我測驗相同來源） */
  fetch('data/quiz/manifest.json').then(r => r.json()).then(m => {
    if (destroyed || tab !== 'rare') return;
    const rs = m.types && m.types['rare-sense'];
    const el = root.querySelector('[data-gs-rare]');
    if (!el || !rs) return;
    el.querySelector('[data-k="approved"]').textContent = `${fmtNum(rs.usable)} 題${rs.usable ? '' : '（目前沒有）'}`;
    el.querySelector('[data-k="pending"]').textContent = `${fmtNum(rs.pending)} 題（維持待審，不會出題）`;
    if (m.mock) {
      const parts = [];
      if (m.mock.usable) parts.push(`${fmtNum(m.mock.usable)} 題經教師審查通過`);
      if (m.mock.pending) parts.push(`${fmtNum(m.mock.pending)} 題維持待審（不會出題）`);
      el.querySelector('[data-k="mock"]').textContent = parts.join('；') || '0 題';
    }
    // Phase 8.2.1：審查時改列「一般多義字辨識」的題目，經教師核准後併入「多義字辨識」題型出題
    if (m.curated && m.curated.polysemyApplied) {
      el.querySelector('[data-k="poly-dt"]').hidden = false;
      const dd = el.querySelector('[data-k="poly"]');
      dd.hidden = false;
      dd.textContent = `${fmtNum(m.curated.polysemyApplied)} 題（在「多義字辨識」題型出題）`;
    }
  }).catch(() => { /* 離線且尚未快取時使用預設說明 */ });
  return { destroy() { destroyed = true; unsub(); clearTimeout(rt); root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); root.removeEventListener('keydown', onKey); } };
}
