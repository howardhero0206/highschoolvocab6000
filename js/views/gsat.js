/* ==========================================================================
   學測對照(#/gsat?tab=freq|poly|rare|relations)
   - 歷屆學測對照：與 GSAT Vocabulary Lab 的對照資料建置中(詞頭／詞性／字義三層)，未完成前只顯示狀態。
   - 多義字及多詞性、熟字僻義、衍生字與搭配詞：只使用已核准教材，不推測。
   本頁只讀取紀錄，不寫入任何學習紀錄。
   ========================================================================== */
import { getData, splitPos, KIND_LABELS } from '../data.js';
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
function qp() { return new URLSearchParams((location.hash.split('?')[1] || '')); }
function setHash(h) { try { history.replaceState(null, '', h); } catch (e) { /* noop */ } }
const go = h => { if (location.hash === h) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = h; };

export function createGsatView(root) {
  const data = getData();
  let tab = TABS.some(t => t.key === qp().get('tab')) ? qp().get('tab') : 'freq';
  const st = { polyKind: 'multi', polyWeakExt: false, polyShown: PAGE };
  let destroyed = false;

  /* ------------------------------ 學測對照 ------------------------------ */
  function idsOf(entries) { return entries.flatMap(e => (e.senses || []).map(s => s.senseId)); }
  function freqHTML() {
    return `<div class="notice">${icon('info')}<span>歷屆學測對照資料建置中。對照會分三層判定：詞頭相符、詞性相符，以及經人工確認的字義相符；不會只因拼字相同就標示「學測考過此字義」。</span></div>
      <dl class="kv gs-kv" data-gs-crosswalk>
        <dt>已建立對照的詞條</dt><dd data-k="linked">${fmtNum(data.entries.filter(e => e._.freq > 0).length)} 個</dd>
        <dt>對照資料來源</dt><dd>GSAT Vocabulary Lab 111～115 學測字庫 (唯讀引用 ID，不複製原內容)</dd>
      </dl>
      <p class="section-note">對照完成並經 Howard 抽查確認後，這裡會列出歷屆學測出現的詞條及字義，並開放「歷屆高頻」篩選、智慧清單與練習。</p>`;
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
        <p class="page-desc">多義字與多詞性、熟字僻義、衍生字與搭配詞，以及歷屆學測對照 (建置中)。只讀取紀錄，不會改變妳的熟悉度。</p></header>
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
      if (k === 'polyKind') { st.polyKind = g.dataset.v; st.polyShown = PAGE; render(); return; }
      if (k === 'polyMore') { st.polyShown += PAGE; render(); return; }
    }
    const a = e.target.closest('[data-gsa]');
    if (!a || a.disabled) return;
    const k = a.dataset.gsa;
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
  const unsub = store.subscribe(evt => { if (evt.type !== 'saved' && evt.type !== 'error' && tab === 'poly') { clearTimeout(rt); rt = setTimeout(() => { if (!destroyed) render(); }, 200); } });
  let rt = null;
  render();
  return { destroy() { destroyed = true; unsub(); clearTimeout(rt); root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); root.removeEventListener('keydown', onKey); } };
}
