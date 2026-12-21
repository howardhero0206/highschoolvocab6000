/* ==========================================================================
   學測對照(#/gsat?tab=freq|poly|rare|relations)
   - 歷屆學測對照：GSAT Vocabulary Lab 111～115 學測字庫與本站官方詞條的對照 (詞頭／詞性／字義三層)。
     經 Howard 抽查核准的層級才會由建置工具輸出 (data/gsat/crosswalk.json)；沒有資料時只顯示「建置中」狀態。
     列出出現年度、大題及題號位置；字義層核准後，每筆出處再標示考題用的本站字義 (ChatGPT 逐筆判定、Howard 確認)，
     或「本站未收錄」(考題用的字義不在本站教材)。只有詞頭相符的出處不標字義。
     統計數字全部依資料動態計算；「歷屆高頻」＝出現在 2 個以上學年度 (與測驗、計畫、複習、單字本相同)。
     版面 (方案 B，2026-12-21)：說明摺疊列 (全文與學年度數分布)、計數按鈕 (目前篩選下的詞條數)、三個下拉、結果列＋開關、練習方塊。
   - 多義字及多詞性、熟字僻義、衍生字與搭配詞：只使用已核准教材，不推測。
   本頁只讀取紀錄，不寫入任何學習紀錄。
   ========================================================================== */
import { getData, splitPos, KIND_LABELS } from '../data.js';
import { entryLevel } from '../progress.js';
import { toCSV, downloadText, stampName } from '../tools/csv.js';
import { GSAT_SCOPE } from '../gsatx.js';
import * as store from '../store.js';
import { levelLabel } from '../levels.js';
import { esc, icon, fmtNum, toast } from '../ui.js';
import { openLibraryWith, setPendingScroll } from '../nav.js';
import * as mine from '../mine/mstore.js';
import { MULTI_SENSE_MIN } from '../mine/smart.js';
import { queueQuiz } from './quiz.js';
import { confirmCustom } from './practice-entry.js';
import * as H from '../planner/handoff.js';

const TABS = [
  { key: 'freq', label: '歷屆學測對照', icon: 'layers' },
  { key: 'poly', label: '多義字與多詞性', icon: 'layers' },
  { key: 'rare', label: '熟字僻義', icon: 'flag' },
  { key: 'relations', label: '衍生字與搭配詞', icon: 'tag' },
];
const PAGE = 40;
/* 練習交接的實際範圍 (與 practice() 相同)：單字卡、智慧複習最多 500 個字義；自我測驗從最多 200 個字義隨機出題 */
const HANDOFF_MAX = 500, QUIZ_POOL = 200, QUIZ_SIZE = 20;
const PARTS_FALLBACK = [['vocab', '詞彙題'], ['cloze', '綜合測驗'], ['wordbank', '文意選填'], ['structure', '篇章結構'], ['reading', '閱讀測驗'], ['mixed', '混合題']];
function qp() { return new URLSearchParams((location.hash.split('?')[1] || '')); }
function setHash(h) { try { history.replaceState(null, '', h); } catch (e) { /* noop */ } }
const go = h => { if (location.hash === h) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = h; };

export function createGsatView(root) {
  const data = getData();
  let tab = TABS.some(t => t.key === qp().get('tab')) ? qp().get('tab') : 'freq';
  const st = { minYears: 1, year: 0, part: '', onlyWeak: false, sort: 'years', shown: PAGE, infoOpen: false, polyKind: 'multi', polyWeakExt: false, polyShown: PAGE };
  const XW = data.crosswalk || { available: false };
  let destroyed = false;

  /* ------------------------------ 學測對照 ------------------------------ */
  function idsOf(entries) { return entries.flatMap(e => (e.senses || []).map(s => s.senseId)); }
  /* 歷屆學測對照：對照資料未上線 → 只顯示建置狀態 */
  function freqPendingHTML() {
    return `<div class="notice">${icon('info')}<span>歷屆學測對照資料建置中。對照會分三層判定：詞頭相符、詞性相符，以及經人工確認的字義相符；不會只因拼字相同就標示「學測考過此字義」。</span></div>
      <dl class="kv gs-kv" data-gs-crosswalk>
        <dt>已建立對照的詞條</dt><dd data-k="linked">${fmtNum(data.entries.filter(e => e._.freq > 0).length)} 個</dd>
        <dt>對照資料來源</dt><dd>GSAT Vocabulary Lab 111～115 學測字庫 (唯讀引用 ID，不複製原內容)</dd>
      </dl>
      <p class="section-note">對照完成並經 Howard 抽查確認後，這裡會列出歷屆學測出現的詞條及字義，並開放「歷屆高頻」篩選、智慧清單與練習。</p>`;
  }
  const linked = () => data.entries.filter(e => e._.years.length);
  function recsOf(e) {
    return (e._.gsat || []).filter(r => (!st.year || r.year === st.year) && (!st.part || (r.part && r.part.code === st.part)));
  }
  /* 目前篩選 (學年度、大題、只看尚未熟練) 下，出現在 min 個以上學年度的詞條 (未排序)；計數按鈕與清單共用 */
  function freqFilter(min) {
    let list = linked().filter(e => e._.years.length >= min);
    if (st.year || st.part) list = list.filter(e => recsOf(e).length);
    if (st.onlyWeak) list = list.filter(e => entryLevel(e) < 4);
    return list;
  }
  function freqItems() {
    const list = freqFilter(st.minYears);
    const by = {
      years: (a, b) => (b._.years.length - a._.years.length) || (b._.freq - a._.freq) || (a._.alphaRank - b._.alphaRank),
      count: (a, b) => (b._.freq - a._.freq) || (b._.years.length - a._.years.length) || (a._.alphaRank - b._.alphaRank),
      level: (a, b) => (entryLevel(a) - entryLevel(b)) || (b._.years.length - a._.years.length) || (a._.alphaRank - b._.alphaRank),
      ceec: (a, b) => (a.ceecLevel - b.ceecLevel) || (b._.years.length - a._.years.length) || (a._.alphaRank - b._.alphaRank),
      alpha: (a, b) => a._.alphaRank - b._.alphaRank,
    }[st.sort] || ((a, b) => a._.alphaRank - b._.alphaRank);
    return list.slice().sort(by);
  }
  /* 字義層：考題用的本站字義 (經人工確認)；本站未收錄＝考題用的字義不在本站教材 */
  function senseText(sid) {
    const s = data.senseById.get(sid);
    if (!s) return '';
    const p = splitPos(s);
    return `${p.pos ? `${p.pos} ` : ''}${p.rest}`;
  }
  function senseNote(r) {
    if (!XW.senseLayer || r.level !== 'pos') return '';
    if (r.sense) {
      const s = data.senseById.get(r.sense);
      if (!s) return '';
      const p = splitPos(s);
      return `<span class="gs-src-sense" data-sense="${esc(r.sense)}"><span class="gs-src-k">考題字義</span>${p.pos ? `<span class="sense-pos">${esc(p.pos)}</span> ` : ''}${esc(p.rest)}</span>`;
    }
    return r.senseReview === 'no-match' ? '<span class="gs-src-sense none"><span class="gs-src-k">考題字義</span>本站未收錄</span>' : '';
  }
  function srcLine(r) {
    return `<span class="gs-src"><span class="gs-src-at"><b>${r.year}</b> ${esc(r.part ? r.part.label : '')}${r.where ? `・${esc(r.where)}` : ''}・${esc(r.originLabel)}${r.level === 'headword' ? '<span class="gs-src-note">詞頭相符 (詞性不同)</span>' : ''}</span>${senseNote(r)}</span>`;
  }
  /* CSV 匯出範圍：目前的出處篩選 (學年度、大題) 及詞條篩選 */
  function filterScope() {
    const part = st.part ? (PARTS_FALLBACK.find(p => p[0] === st.part) || ['', st.part])[1] : '';
    const bits = [st.year ? `${st.year} 學年度` : '全部學年度', part || '全部大題'];
    if (st.minYears > 1) bits.push(`${st.minYears} 個學年度以上`);
    if (st.onlyWeak) bits.push('只看尚未熟練');
    return { label: bits.join('・'), slug: [st.year || 'all', st.part || 'all', `y${st.minYears}`, st.onlyWeak ? 'weak' : ''].filter(Boolean).join('-') };
  }
  function freqLabel() {
    return `歷屆學測字彙${st.minYears > 1 ? ` (${st.minYears} 個學年度以上)` : ''}${st.year ? ` ${st.year} 學年度` : ''}${st.part ? ` ${(PARTS_FALLBACK.find(p => p[0] === st.part) || ['', ''])[1]}` : ''}${st.onlyWeak ? '・尚未熟練' : ''}`;
  }
  function freqHTML() {
    if (!XW.available) return freqPendingHTML();
    const all = linked();
    const items = freqItems();
    const ids = idsOf(items);
    const maxY = Math.max(5, (XW.years || []).length);
    const dist = Array.from({ length: maxY }, (_, i) => all.filter(e => e._.years.length === i + 1).length);
    const parts = PARTS_FALLBACK.filter(([k]) => all.some(e => (e._.gsat || []).some(r => r.part && r.part.code === k)));
    const fc = !ids.length ? '沒有字義' : ids.length > HANDOFF_MAX ? `前 ${fmtNum(HANDOFF_MAX)} 個字義` : `全部 ${fmtNum(ids.length)} 個字義`;
    const qz = ids.length ? `隨機・最多 ${Math.min(QUIZ_SIZE, ids.length)} 題` : '沒有字義';
    const yrs = XW.years || [];
    const span = yrs.length ? `${yrs[0]}～${yrs[yrs.length - 1]}` : GSAT_SCOPE.split(' ')[0];
    const dis = ids.length ? '' : 'disabled';
    /* 方塊上只寫帶入數量；完整範圍放在 title (桌機滑鼠停留時顯示) */
    const fcTip = ids.length > HANDOFF_MAX ? `帶入前 ${fmtNum(HANDOFF_MAX)} 個字義 (依目前排序)` : `帶入全部 ${fmtNum(ids.length)} 個字義`;
    const qzTip = `從${ids.length > QUIZ_POOL ? `其中隨機 ${fmtNum(QUIZ_POOL)} 個` : '這些'}字義出題 (最多 ${QUIZ_SIZE} 題)`;
    /* 方案 B (Howard 2026-12-21)：說明收成一行可展開 (全文與學年度數分布在裡面)；分布併入「全部／≥2／≥3」計數按鈕 (目前篩選下的詞條數)；
       三個下拉同一列；練習改成三個方塊並寫明帶入範圍；存成單字本、CSV 改為次要按鈕 */
    return `<details class="gs-info" data-gs-info ${st.infoOpen ? 'open' : ''}>
        <summary>${icon('info')}<span class="gs-info-sum">${esc(span)} 學測 <b>${fmtNum(XW.sourceRecords)}</b> 筆出處 → <b>${fmtNum(all.length)}</b> 個詞條</span><span class="gs-info-more">說明${icon('chevron')}</span></summary>
        <div class="gs-info-body">
          <p>對照範圍是 GSAT Vocabulary Lab ${esc(GSAT_SCOPE)}整理的重點字詞 (共 ${fmtNum(XW.sourceRecords)} 筆出處)，對照到本站 <strong>${fmtNum(all.length)}</strong> 個官方詞條；<strong>不代表學測全文的完整出現頻率</strong>。「出現」只計印在試卷上的題幹、文章與選項 (含誘答選項)，填充題的參考答案不算。${XW.senseLayer ? '每筆出處標示考題用的本站字義 (經 ChatGPT 逐筆判定、Howard 確認)；「本站未收錄」表示考題用的字義不在本站教材，只有詞頭相符的出處不標字義。' : '目前對照到詞頭及詞性，考題用的是哪一個字義，經人工確認後才會標示。'}</p>
          <p class="gs-info-k" id="gs-dist-k">依出現學年度數分布</p>
          <div class="gs-dist" role="table" aria-labelledby="gs-dist-k">
            ${dist.map((n, i) => `<div class="gs-dist-cell" role="row"><span role="rowheader">${i + 1} 個學年度</span><b role="cell">${fmtNum(n)}</b><span role="cell" class="sr-only">個詞條</span></div>`).join('')}
          </div>
        </div>
      </details>
      <div class="gs-ctrl">
        <div class="gs-seg" role="group" aria-label="最少出現學年度數">${[[1, '全部'], [2, '≥ 2 個學年度'], [3, '≥ 3 個學年度']].map(([n, l]) => `<button type="button" data-gs="minYears" data-v="${n}" aria-pressed="${st.minYears === n}"><span class="k">${l}</span><span class="v">${fmtNum(st.minYears === n ? items.length : freqFilter(n).length)}<span class="sr-only"> 個詞條</span></span></button>`).join('')}</div>
        <div class="gs-sel">
          <label class="sr-only" for="gs-year">學年度</label>
          <select class="select sm" id="gs-year" data-gs="year"><option value="0">全部學年度</option>${yrs.map(y => `<option value="${y}" ${st.year === y ? 'selected' : ''}>${y} 學年度</option>`).join('')}</select>
          <label class="sr-only" for="gs-part">大題</label>
          <select class="select sm" id="gs-part" data-gs="part"><option value="">全部大題</option>${parts.map(([k, l]) => `<option value="${k}" ${st.part === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <label class="sr-only" for="gs-sort">排序</label>
          <select class="select sm" id="gs-sort" data-gs="sort">${[['years', '依學年度數'], ['count', '依出現次數'], ['level', '依熟悉度'], ['ceec', '依官方級別'], ['alpha', '依字母']].map(([k, l]) => `<option value="${k}" ${st.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        </div>
        <div class="gs-res">
          <p class="gs-count" aria-live="polite">符合 <strong>${fmtNum(items.length)}</strong> 個詞條${st.minYears >= 2 ? ' (歷屆高頻)' : ''}</p>
          <label class="gs-weak"><span class="switch"><input type="checkbox" data-gs="onlyWeak" ${st.onlyWeak ? 'checked' : ''}><span class="track"></span></span>只看尚未熟練</label>
        </div>
        ${ids.length ? `<p class="gs-sub" data-gs-scope>所列詞條在本站的字義 <strong data-gs-senses>${fmtNum(ids.length)}</strong> 個${XW.senseLayer ? `，其中考題字義 <strong data-gs-tested>${fmtNum(ids.filter(id => ((data.senseById.get(id) || {})._ || {}).gsatYears && data.senseById.get(id)._.gsatYears.length).length)}</strong> 個` : '；考題用的是哪一個字義，經人工確認後才會標示'}</p>` : ''}
        <div class="gs-tiles" role="group" aria-label="用這些字彙學習">
          <button type="button" class="gs-tile" data-gsa="flashcards" title="${fcTip}" ${dis}>${icon('cards')}<span class="t">單字卡</span><span class="c">${fc}</span></button>
          <button type="button" class="gs-tile" data-gsa="quiz" title="${qzTip}" ${dis}>${icon('target')}<span class="t">自我測驗</span><span class="c">${qz}</span></button>
          <button type="button" class="gs-tile" data-gsa="review" title="${fcTip}" ${dis}>${icon('refresh')}<span class="t">智慧複習</span><span class="c">${fc}</span></button>
        </div>
        <div class="gs-links">
          <button type="button" class="btn sm ghost" data-gsa="save" title="收錄全部 ${fmtNum(ids.length)} 個字義" ${dis}>${icon('star')}存成單字本<span class="c">(全部字義)</span></button>
          <button type="button" class="btn sm ghost" data-gsa="csv" ${items.length ? '' : 'disabled'} title="匯出目前篩選的詞條及出處">${icon('download')}匯出 CSV<span class="c">(目前篩選)</span></button>
        </div>
      </div>
      <ol class="gs-list" data-gs-list>${items.slice(0, st.shown).map((e, i) => {
        const lv = entryLevel(e);
        return `<li class="card gs-item" data-eid="${e.entryId}">
          <div class="gs-item-head"><span class="gs-rank">${i + 1}</span><a class="gs-word" lang="en" href="#/library" data-open="${e.entryId}">${esc(e.headword)}</a>
            <span class="gs-nums"><span class="ceec-badge">${esc('Level ' + e.ceecLevel)}</span><span><b>${fmtNum(e._.years.length)}</b> 個學年度</span><span><b>${fmtNum(e._.freq)}</b> 次</span></span>
            <span class="gs-level"><span class="lv-dot lv-${lv}"></span>${esc(levelLabel(lv))}</span></div>
          <div class="gs-years">${e._.years.map(y => `<span class="badge">${y}</span>`).join('')}</div>
          <div class="gs-srcs">${(st.year || st.part ? recsOf(e) : e._.gsat || []).map(srcLine).join('')}</div>
        </li>`;
      }).join('')}</ol>
      ${items.length > st.shown ? `<button type="button" class="btn sm ghost gs-more" data-gs="more">已顯示 ${fmtNum(st.shown)} / ${fmtNum(items.length)}，載入更多</button>` : ''}
      <p class="section-note">資料來源：${esc(XW.title || 'GSAT Vocabulary Lab 111～115 學測字庫')} (只引用 ID、年度、大題及題號位置，不複製原內容)。</p>`;
  }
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
    return `<li class="gs-sense${s.kind === 'original' ? ' orig' : ''}"><span class="gs-kind">${esc(KIND_LABELS[s.kind] || s.kind)}</span>
      <span class="gs-def">${p.pos ? `<span class="sense-pos">${esc(p.pos)}</span> ` : ''}${esc(p.rest)}</span>

      <span class="gs-level"><span class="lv-dot lv-${lv}"></span>${esc(levelLabel(lv))}</span></li>`;
  }
  function polyHTML() {
    const items = polyItems();
    const ids = idsOf(items);
    const weakExt = items.flatMap(e => (e.senses || []).filter(s => s.kind !== 'original' && store.getSenseLevel(s.senseId) < 4).map(s => s.senseId));
    return `<p class="section-note">多義字＝${MULTI_SENSE_MIN} 個以上字義的詞條(與單字卡、學習計畫相同的標準)；多詞性＝有兩種以上詞性。同一詞條的每個字義都分別記錄熟悉度。</p>
      <div class="gs-tools">
        <div class="toggle-group sm" role="group" aria-label="類型">${[['multi', '多義字'], ['pos', '多詞性'], ['both', '多義字或多詞性']].map(([k, l]) => `<button type="button" data-gs="polyKind" data-v="${k}" aria-pressed="${st.polyKind === k}">${l}</button>`).join('')}</div>
        <label class="opt"><input type="checkbox" data-gs="polyWeakExt" ${st.polyWeakExt ? 'checked' : ''}>只看「一般字義已學、熟字僻義尚未掌握」</label>
      </div>
      <p class="gs-count" aria-live="polite">符合 <strong>${fmtNum(items.length)}</strong> 個詞條、${fmtNum(ids.length)} 個字義；尚未熟練的熟字僻義 ${fmtNum(weakExt.length)} 個</p>
      <div class="gs-acts" role="group" aria-label="多義字練習">
        <button type="button" class="btn sm" data-gsa="poly-cards" ${ids.length ? '' : 'disabled'}>${icon('layers')}多義字單字卡(多重字義)</button>
        <button type="button" class="btn sm" data-gsa="poly-quiz" ${weakExt.length ? '' : 'disabled'}>${icon('target')}多義字弱點練習</button>
        <button type="button" class="btn sm" data-gsa="poly-save" ${weakExt.length ? '' : 'disabled'}>${icon('star')}未掌握熟字僻義存成單字本</button>
      </div>
      <ul class="gs-list poly">${items.slice(0, st.polyShown).map(e => {
        const orig = (e.senses || []).filter(s => s.kind === 'original');
        const ext = (e.senses || []).filter(s => s.kind !== 'original');
        const yearsWithOrig = [...new Set(orig.map(s => s._.year))];
        return `<li class="card gs-item">
          <div class="gs-item-head"><a class="gs-word" lang="en" href="#/library" data-open="${e.entryId}">${esc(e.headword)}</a>
            <span class="gs-nums"><span class="ceec-badge">${esc('Level ' + e.ceecLevel)}</span><span><b>${fmtNum((e.senses || []).length)}</b> 個字義</span>${e.officialPos ? `<span lang="en">${esc(e.officialPos)}</span>` : ''}</span></div>
          <div class="gs-cols">
            <div><h4 class="gs-h">一般字義</h4><ul class="gs-senses">${orig.map(senseRow).join('') || '<li class="muted">—</li>'}</ul></div>
            <div><h4 class="gs-h">熟字僻義</h4><ul class="gs-senses">${ext.map(senseRow).join('') || '<li class="muted">沒有熟字僻義</li>'}</ul></div>
          </div>
        </li>`;
      }).join('')}</ul>
      ${items.length > st.polyShown ? `<button type="button" class="btn sm ghost gs-more" data-gs="polyMore">已顯示 ${fmtNum(st.polyShown)} / ${fmtNum(items.length)}，載入更多</button>` : ''}`;
  }

  /* ------------------------------ 熟字僻義 ------------------------------ */
  function rareHTML() {
    const mine2 = mine.isReady() ? mine.senseIdsForTags(['T-rare']) : [];
    const rare = data.entries.flatMap(e => (e.senses || []).filter(s => s.kind === 'extended'));
    return `<div class="notice">${icon('info')}<span>熟字僻義 (常見單字較少見、學生容易忽略的字義) 由 ChatGPT 編寫及審查、Howard 核准後才會標示；本站不會自動推測哪個字義是熟字僻義。</span></div>
      <dl class="kv gs-kv" data-gs-rare>
        <dt>已核准的熟字僻義</dt><dd data-k="approved">${fmtNum(rare.length)} 個字義</dd>
        <dt>已核准的熟字僻義題</dt><dd data-k="pending">${fmtNum(Number((((data.manifest || {}).counts) || {}).approvedQuestions || 0))} 題 (全部 authored 題，依題型分別計算)</dd>
      </dl>
      ${rare.length ? `<ul class="gs-list">${rare.slice(0, 200).map(s => `<li class="gs-item card"><a class="gs-word" lang="en" href="#/library" data-open="${esc(s.entryId)}">${esc((data.byId.get(s.entryId) || {}).headword || '')}</a> ${senseRow(s)}</li>`).join('')}</ul>` : ''}
      <h3 class="my-sub">妳自己標記的熟字僻義 (個人分類)</h3>
      <p class="section-note">這是妳用「熟字僻義」標籤標記的字彙，屬於個人筆記性質，和正式分類分開。</p>
      ${mine2.length ? `<p><strong>${fmtNum(mine2.length)}</strong> 個字義　<a class="btn sm" href="#/my?tab=list&id=${encodeURIComponent('tag:T-rare')}">查看與練習</a></p>` : '<p class="muted">還沒有標記。在字庫的字義旁按「整理」，即可加上「熟字僻義」標籤。</p>'}`;
  }

  /* ------------------------------ 衍生字與搭配詞 ------------------------------ */
  function relationsHTML() {
    const fields = [['derivatives', '衍生字家族'], ['synonyms', '同義字'], ['antonyms', '反義字'], ['collocations', '搭配詞']];
    const have = Object.fromEntries(fields.map(([k]) => [k, data.entries.reduce((n, e) => n + (e[k] ? 1 : 0) + (e.senses || []).reduce((m, s) => m + (s[k] ? 1 : 0), 0), 0)]));
    const notes = mine.isReady() ? mine.allNotes() : [];
    const conf = notes.filter(n => n.f.confusable).length, coll = notes.filter(n => n.f.collocation).length;
    return `<div class="notice">${icon('info')}<span>衍生字、同義字、反義字、易混淆字與搭配詞屬於教材內容，由 ChatGPT 編寫及審查、Howard 核准後隨各級教材發布；詳細內容在字庫詞條按「顯示詳細教材」時載入。本站不會自行產生這些資料。</span></div>
      <dl class="kv gs-kv">${fields.map(([k, l]) => `<dt>${l}</dt><dd data-rel="${k}">${have[k] ? `${fmtNum(have[k])} 筆` : '尚未提供資料'}</dd>`).join('')}</dl>
      <p class="section-note">資料格式與匯入方式見 <code>docs/content-import-guide.md</code>。</p>
      <h3 class="my-sub">妳自己的整理(個人筆記)</h3>
      <p>容易混淆的單字 <strong>${fmtNum(conf)}</strong> 則、個人搭配詞整理 <strong>${fmtNum(coll)}</strong> 則。<a class="btn sm" href="#/my?tab=notes">查看筆記</a></p>`;
  }

  /* ------------------------------ 繪製與互動 ------------------------------ */
  function render() {
    const y = window.scrollY;
    root.innerHTML = `<div class="view">
      <header class="page-head"><h1 class="page-title">學測對照</h1>
        <p class="page-desc">歷屆學測對照${XW.available ? '' : ' (建置中)'}、多義字與多詞性、熟字僻義、衍生字與搭配詞。只讀取紀錄，不會改變妳的熟悉度。</p></header>
      <nav class="rv-tabs" aria-label="學測對照" role="tablist">${TABS.map(t => `<button type="button" class="rv-tab" role="tab" data-gtab="${t.key}" aria-selected="${tab === t.key}" ${tab === t.key ? 'aria-current="page"' : ''}>${icon(t.icon)}<span>${esc(t.label)}</span></button>`).join('')}</nav>
      <section class="section gs-body" aria-label="${esc(TABS.find(t => t.key === tab).label)}">
        ${tab === 'freq' ? freqHTML() : tab === 'poly' ? polyHTML() : tab === 'rare' ? rareHTML() : relationsHTML()}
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
      const pick = pool.slice(0, 200);
      /* Phase 5.3C (D-3)：指定題型的捷徑先顯示範圍、題型、可用題數，學生確認後才開始 (仍為指定題型練習) */
      if (extra.types && extra.types.length) {
        confirmCustom({ senseIds: pick, types: extra.types, scopeLabel: label, size: Math.min(20, pick.length), source: 'gsat' }).then(ok => { if (ok) queueQuiz({ mode: 'plan', senseIds: pick, size: Math.min(20, pick.length), label, types: ok.types, intent: ok.intent, source: ok.source }); });
        return;
      }
      queueQuiz({ mode: 'plan', senseIds: pick, size: Math.min(20, pick.length), label });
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
      if (k === 'minYears') { st.minYears = Number(g.dataset.v); st.shown = PAGE; render(); root.querySelector(`[data-gs="minYears"][data-v="${st.minYears}"]`)?.focus(); return; }
      if (k === 'more') { st.shown += PAGE; render(); return; }
      if (k === 'polyKind') { st.polyKind = g.dataset.v; st.polyShown = PAGE; render(); return; }
      if (k === 'polyMore') { st.polyShown += PAGE; render(); return; }
    }
    const a = e.target.closest('[data-gsa]');
    if (!a || a.disabled) return;
    const k = a.dataset.gsa;
    if (tab === 'freq' && XW.available) {
      const items = freqItems();
      const ids = idsOf(items);
      const label = freqLabel().slice(0, 40);
      if (k === 'save') { saveList(ids, label); return; }
      if (k === 'csv') {
        /* 與畫面相同的篩選 (學年度數、學年度、大題、只看尚未熟練、排序)；出處欄只列篩選範圍內的出處，全部出處的統計另欄標明 */
        const scope = filterScope();
        const src = r => `${r.year} ${r.part ? r.part.label : ''} ${r.where} ${r.originLabel}${r.level === 'headword' ? ' (詞頭相符、詞性不同)' : ''}`.replace(/\s+/g, ' ').trim();
        /* 字義層：範圍內每筆出處的考題字義 (同一字義只列一次；本站未收錄另列)。字義本身常含「；」，所以用「｜」分隔 */
        const tested = x => [...new Set(recsOf(x).filter(r => r.level === 'pos').map(r => (r.sense ? `${senseText(r.sense)} (${r.sense})` : r.senseReview === 'no-match' ? '本站未收錄' : '')).filter(Boolean))].join('｜');
        const sl = !!XW.senseLayer;
        const rows = items.map(x => [x.entryId, x.headword, 'Level ' + x.ceecLevel, x._.years.length, x._.freq, x._.years.join('、'),
          scope.label, recsOf(x).length, recsOf(x).map(src).join('；'), ...(sl ? [tested(x)] : []), (x.senses || []).length, levelLabel(entryLevel(x))]);
        downloadText(toCSV(['詞條ID', '單字', '官方級別', '出現學年度數 (全部出處)', '出現次數 (全部出處)', '出現學年度 (全部出處)', '匯出範圍',
          '範圍內出處數', '範圍內出處 (學年度 大題 位置 來源)', ...(sl ? ['範圍內考題字義 (本站)'] : []), '本站字義數', '詞條熟悉度'], rows), `vocab6000-gsat-crosswalk-${scope.slug}-${stampName()}.csv`);
        toast(`已匯出 ${fmtNum(items.length)} 個詞條的歷屆學測對照 CSV (${scope.label})`);
        return;
      }
      practice(k, ids, label);
      return;
    }
    if (tab === 'poly') {
      const items = polyItems();
      const weakExt = items.flatMap(x => (x.senses || []).filter(s => s.kind !== 'original' && store.getSenseLevel(s.senseId) < 4).map(s => s.senseId));
      if (k === 'poly-cards') practice('flashcards', idsOf(items), '多義字練習', { mode: 'multi' });
      if (k === 'poly-quiz') practice('quiz', weakExt, '多義字弱點練習(尚未掌握的熟字僻義)');
      if (k === 'poly-save') saveList(weakExt, '尚未掌握的熟字僻義');
    }
  }
  function onChange(e) {
    const g = e.target.closest('[data-gs]');
    if (g && g.dataset.gs === 'polyWeakExt') { st.polyWeakExt = g.checked; st.polyShown = PAGE; render(); return; }
    if (g && g.dataset.gs === 'onlyWeak') { st.onlyWeak = g.checked; st.shown = PAGE; render(); root.querySelector('[data-gs="onlyWeak"]')?.focus(); return; }
    const refocus = id => { const el = root.querySelector('#' + id); if (el) el.focus(); };
    if (g && g.dataset.gs === 'year') { st.year = Number(g.value) || 0; st.shown = PAGE; render(); refocus('gs-year'); return; }
    if (g && g.dataset.gs === 'part') { st.part = g.value || ''; st.shown = PAGE; render(); refocus('gs-part'); return; }
    if (g && g.dataset.gs === 'sort') { st.sort = g.value; st.shown = PAGE; render(); refocus('gs-sort'); return; }
  }
  /* 說明摺疊：重新繪製 (篩選變更) 時保持展開／收合 */
  function onToggle(e) { if (e.target.matches && e.target.matches('[data-gs-info]')) st.infoOpen = e.target.open; }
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
  root.addEventListener('toggle', onToggle, true);
  const unsub = store.subscribe(evt => { if (evt.type !== 'saved' && evt.type !== 'error' && (tab === 'poly' || (tab === 'freq' && XW.available))) { clearTimeout(rt); rt = setTimeout(() => { if (!destroyed) render(); }, 200); } });
  let rt = null;
  render();
  return { destroy() { destroyed = true; unsub(); clearTimeout(rt); root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); root.removeEventListener('keydown', onKey); root.removeEventListener('toggle', onToggle, true); } };
}
