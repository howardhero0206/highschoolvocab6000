/* ==========================================================================
   錯題本(Phase 5，整合在「我的單字本」：#/my?tab=errors)
   - 以字義(senseId)為單位：同一個字的其他字義各自獨立，不會互相影響。
   - 由測驗作答結果(quizResults)即時計算，備份合併後不會重複累加。
   - 「已改善」只是標記：作答歷史全部保留；之後再答錯會自動回到「待加強」。
   - 錯誤原因：系統只在規則可靠時自動標記(詞性、多重字義、拼字、詞形)，其他由妳自己勾選。
   ========================================================================== */
import * as store from '../store.js';
import * as qstore from '../quiz/qstore.js';
import { getData } from '../data.js';
import { esc, icon, fmtNum, fmtTime, toast, modal, normalizeForMatch } from '../ui.js';
import { levelLabel } from '../levels.js';
import { REASONS, REASON_LABEL, TYPE_BY_KEY, QUIZ_TYPES } from '../quiz/types.js';
import { bySense, notebookItems, STATUS_LABEL } from '../quiz/notebook.js';
import { senseInfo, typeLabel, LETTERS } from '../quiz/qview.js';
import { VERDICT_LABEL } from '../quiz/answer.js';
import { queueQuiz } from './quiz.js';

const PAGE = 40;
const SORTS = [['recent', '最近答錯'], ['count', '答錯次數'], ['first', '首次答錯'], ['alpha', '字母順序']];

export function myTabsHTML(active) {
  /* Phase 8：加入單字本、筆記、標籤(list＝單字本內頁，歸在「單字本」分頁) */
  const cur = active === 'list' ? 'lists' : active;
  return `<nav class="rv-tabs my-tabs" aria-label="我的單字本">
    <a class="rv-tab" href="#/my" ${cur === 'fav' ? 'aria-current="page"' : ''}>${icon('star')}<span>收藏單字</span></a>
    <a class="rv-tab" href="#/my?tab=lists" ${cur === 'lists' ? 'aria-current="page"' : ''}>${icon('layers')}<span>單字本</span></a>
    <a class="rv-tab" href="#/my?tab=errors" ${cur === 'errors' ? 'aria-current="page"' : ''}>${icon('target')}<span>錯題本</span></a>
    <a class="rv-tab" href="#/my?tab=notes" ${cur === 'notes' ? 'aria-current="page"' : ''}>${icon('edit')}<span>筆記</span></a>
    <a class="rv-tab" href="#/my?tab=tags" ${cur === 'tags' ? 'aria-current="page"' : ''}>${icon('flag')}<span>標籤</span></a>
  </nav>`;
}

export function createErrorbookView(root) {
  const data = getData();
  let sec = 'errors';
  let q = '';
  let status = 'open';
  let types = [], reasons = [], years = [];
  let sort = 'recent';
  let shown = PAGE;
  const selected = new Set();
  const expanded = new Set();
  let destroyed = false;
  const cleanups = [];

  function items() {
    const stats = bySense(qstore.allResults());
    return notebookItems(stats, qstore.getNotes()).map(x => ({ ...x, si: senseInfo(data, x.senseId) })).filter(x => x.si);
  }
  function filtered(all) {
    const nq = normalizeForMatch(q);
    let list = all.filter(x => {
      if (status === 'hidden') { if (!x.hidden) return false; }
      else if (x.hidden) return false;
      if (status === 'open' && x.status === 'improved') return false;
      if (status === 'active' && x.status !== 'active') return false;
      if (status === 'retested' && x.status !== 'retested') return false;
      if (status === 'improved' && x.status !== 'improved') return false;
      if (types.length && !x.wrongResults.some(r => types.includes(r.type))) return false;
      if (reasons.length && !reasons.some(k => x.reasons.includes(k) || x.autoReasons.has(k))) return false;
      if (years.length && !years.includes(x.si.year)) return false;
      if (nq && !normalizeForMatch(`${x.si.word} ${x.si.headword} ${x.si.text} ${x.note}`).includes(nq)) return false;
      return true;
    });
    const cmp = {
      recent: (a, b) => b.lastWrongAt - a.lastWrongAt,
      count: (a, b) => b.wrong - a.wrong || b.lastWrongAt - a.lastWrongAt,
      first: (a, b) => a.firstWrongAt - b.firstWrongAt,
      alpha: (a, b) => a.si.word.localeCompare(b.si.word, 'en', { sensitivity: 'base' }),
    }[sort];
    list = list.sort(cmp);
    return list;
  }
  function snapshotOf(r) {
    const a = r && qstore.getAttempt(r.attemptId);
    if (!a || !a.questions) return null;
    return { a, q: a.questions[r.qIndex], ans: a.answers[r.qIndex], g: a.graded ? a.graded[r.qIndex] : null };
  }
  function lastRetestHTML(x) {
    if (!x.afterLastWrong.length) return '<span class="muted">尚未重測</span>';
    const r = x.afterLastWrong[x.afterLastWrong.length - 1];
    return r.outcome === 'correct' ? `<span class="ok">${icon('check', 'icon-sm')}答對(${esc(fmtTime(r.at))})</span>` : `<span class="bad">答錯(${esc(fmtTime(r.at))})</span>`;
  }
  function wrongDetailHTML(r) {
    const sn = snapshotOf(r);
    const ans = r.answer || '(未作答)';
    if (!sn || !sn.q) return `<p>妳的答案：<strong>${esc(ans)}</strong>；正確答案：<strong>${esc(r.correctAnswer || '')}</strong></p>`;
    const qq = sn.q;
    let stem = '';
    if (qq.type === 'matching') stem = `配對題：${qq.pairs.map(p => `<span lang="en">${esc(p.word)}</span>`).join('、')}`;
    else if (qq.questionText) stem = `<span lang="${/[一-鿿]/.test(qq.questionText) ? 'zh-Hant' : 'en'}">${esc(qq.questionText.replace(/_{3,}/g, '＿＿＿'))}</span>`;
    const opts = qq.options && qq.options.length ? `<ol class="qz-rv-opts sm">${qq.options.map((o, i) => `<li class="${i === qq.correctIndex ? 'ok' : sn.ans && sn.ans.value === i ? 'bad' : ''}"><span class="qz-letter-badge">${LETTERS[i]}</span>${esc(o.text)}</li>`).join('')}</ol>` : '';
    return `<div class="eb-q"><p class="eb-q-meta">${esc(fmtTime(r.at))}・${esc(typeLabel(r.type))}・${r.mode === 'exam' ? '考試模式' : '練習模式'}・<a href="#/quiz?result=${encodeURIComponent(r.attemptId)}">查看那份測驗</a></p>
      <p class="eb-q-stem">${stem}</p>${opts}
      <p>妳的答案：<strong class="bad">${esc(ans)}</strong>${r.verdict && VERDICT_LABEL[r.verdict] && r.verdict !== 'wrong' ? `(${esc(VERDICT_LABEL[r.verdict])})` : ''}；正確答案：<strong class="ok">${esc(r.correctAnswer || '')}</strong></p></div>`;
  }
  function itemHTML(x) {
    const open = expanded.has(x.senseId);
    const sel = selected.has(x.senseId);
    const fav = store.isSenseFav(x.senseId);
    const lv = store.getSenseLevel(x.senseId);
    const allReasons = new Set([...x.reasons, ...x.autoReasons]);
    return `<article class="card eb-item ${x.status}" data-sid="${esc(x.senseId)}">
      <div class="eb-row">
        <label class="eb-check"><input type="checkbox" data-eb-sel="${esc(x.senseId)}" ${sel ? 'checked' : ''} aria-label="選取 ${esc(x.si.word)}"></label>
        <button type="button" class="eb-main" data-eb="toggle" aria-expanded="${open}">
          <span class="eb-word" lang="en">${esc(x.si.word)}</span>
          <span class="eb-gloss">${esc(x.si.pos)} ${esc(x.si.gloss)}</span>
          <span class="eb-meta"><span class="badge ${x.si.kind === 'original' ? 'accent' : ''}">${esc(x.si.kindLabel)}</span>
            <span class="badge eb-st ${x.status}">${esc(STATUS_LABEL[x.status])}</span>
            <span class="eb-count">答錯 ${x.wrong}・答對 ${x.correct}</span>
            <span class="eb-time">最近答錯 ${esc(fmtTime(x.lastWrongAt))}</span>
            ${[...allReasons].slice(0, 3).map(k => `<span class="badge outline">${esc(REASON_LABEL[k] || k)}</span>`).join('')}
            ${x.note ? `<span class="badge outline">${icon('edit', 'icon-sm')}筆記</span>` : ''}</span>
        </button>
        <span class="eb-icons">${fav ? `<span class="eb-fav" title="已收藏">${icon('star', 'icon-sm')}</span>` : ''}${icon('chevron', 'icon-sm eb-chev')}</span>
      </div>
      ${open ? `<div class="eb-body">
        <dl class="eb-kv">
          <div><dt>首次答錯</dt><dd>${esc(fmtTime(x.firstWrongAt))}</dd></div>
          <div><dt>最近答錯</dt><dd>${esc(fmtTime(x.lastWrongAt))}</dd></div>
          <div><dt>累計答錯／答對</dt><dd>${x.wrong}／${x.correct}${x.unanswered ? `(其中未作答 ${x.unanswered})` : ''}</dd></div>
          <div><dt>最近重測</dt><dd>${lastRetestHTML(x)}</dd></div>
          <div><dt>是否改善</dt><dd>${x.status === 'improved' ? `已標記改善(${esc(fmtTime(x.improvedAt))})` : x.status === 'retested' ? '最近一次重測答對，可以標記為已改善' : '尚未改善'}</dd></div>
          <div><dt>熟悉度</dt><dd>${esc(levelLabel(lv))}<span class="muted">(測驗不會自動改變)</span></dd></div>
        </dl>
        <p class="eb-sense"><strong lang="en">${esc(x.si.word)}</strong>　${esc(x.si.text)}${x.si.source ? `<span class="muted">　${esc(x.si.source)}</span>` : ''}</p>
        ${x.si.example && x.si.example.en ? `<p class="qz-ex" lang="en">${esc(x.si.example.en)}</p>${x.si.example.zh ? `<p class="qz-ex-zh">${esc(x.si.example.zh)}</p>` : ''}` : ''}
        <h3 class="eb-h">最近一次答錯</h3>
        ${wrongDetailHTML(x.lastWrong)}
        ${x.wrongResults.length > 1 ? `<details class="eb-hist"><summary>全部作答紀錄(${x.total})</summary><ul>${x.events.slice().reverse().map(r => `<li><span class="${r.outcome === 'correct' ? 'ok' : 'bad'}">${r.outcome === 'correct' ? '答對' : r.outcome === 'unanswered' ? '未作答' : '答錯'}</span>　${esc(fmtTime(r.at))}・${esc(typeLabel(r.type))}${r.outcome !== 'correct' && r.answer ? `・妳的答案：${esc(r.answer)}` : ''}</li>`).join('')}</ul></details>` : ''}
        <h3 class="eb-h">錯誤原因 <span class="fc-label-note">系統可可靠判斷的原因會自動標記(無法取消)；其他請依自己的情況勾選</span></h3>
        <div class="chips">${REASONS.map(r => {
          const auto = x.autoReasons.has(r.key);
          const on = auto || x.reasons.includes(r.key);
          return `<button type="button" class="chip" data-eb-reason="${r.key}" aria-pressed="${on}" ${auto ? 'disabled title="系統依作答內容自動判斷"' : ''}>${esc(r.label)}${auto ? '(系統)' : ''}</button>`;
        }).join('')}</div>
        <h3 class="eb-h"><label for="eb-note-${esc(x.senseId)}">個人筆記</label></h3>
        <textarea id="eb-note-${esc(x.senseId)}" class="input eb-note" rows="2" maxlength="2000" placeholder="寫下記憶方法、容易混淆的地方…" data-eb-note="${esc(x.senseId)}">${esc(x.note)}</textarea>
        <div class="eb-actions">
          <button type="button" class="btn sm primary" data-eb="retest-one">${icon('target')}重測這個字義</button>
          ${x.status === 'improved' ? `<button type="button" class="btn sm" data-eb="unimprove">${icon('undo')}取消「已改善」</button>` : `<button type="button" class="btn sm" data-eb="improve" ${x.status === 'retested' ? '' : 'title="建議先重測答對再標記"'}>${icon('check')}標記已改善</button>`}
          <button type="button" class="btn sm" data-eb="fav" aria-pressed="${fav}">${icon('star')}${fav ? '已收藏' : '收藏'}</button>
          <button type="button" class="btn sm ghost" data-eb="${x.hidden ? 'unhide' : 'hide'}">${icon(x.hidden ? 'eye' : 'x')}${x.hidden ? '恢復顯示' : '從錯題本隱藏'}</button>
        </div>
      </div>` : ''}
    </article>`;
  }
  function listsHTML() {
    const lists = qstore.getLists().slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return `<section class="eb-lists">${lists.length ? lists.map(l => `<article class="card eb-list">
        <div><h3 class="eb-list-title">${esc(l.title)}</h3><p class="fc-hint qz-flow">${fmtNum(l.senseIds.length)} 個字義・建立於 ${esc(fmtTime(l.createdAt))}${l.from ? `・<a href="#/quiz?result=${encodeURIComponent(l.from)}">來源測驗</a>` : ''}</p>
          <p class="eb-list-words">${l.senseIds.slice(0, 12).map(sid => { const si = senseInfo(data, sid); return si ? `<span lang="en">${esc(si.word)}</span>` : ''; }).filter(Boolean).join('、')}${l.senseIds.length > 12 ? '…' : ''}</p></div>
        <div class="eb-actions">
          <button type="button" class="btn sm primary" data-ebl="quiz" data-id="${esc(l.id)}">${icon('target')}以這個清單測驗</button>
          <button type="button" class="btn sm" data-ebl="fav" data-id="${esc(l.id)}">${icon('star')}全部加入收藏</button>
          <button type="button" class="btn sm ghost" data-ebl="rename" data-id="${esc(l.id)}">${icon('edit')}重新命名</button>
          <button type="button" class="btn sm ghost fc-danger" data-ebl="delete" data-id="${esc(l.id)}">${icon('trash')}刪除</button>
        </div></article>`).join('') : `<div class="empty-state">${icon('list')}<p>還沒有複習清單。在測驗結果頁按「建立複習清單」，就能把答錯的字義存成清單。</p></div>`}</section>`;
  }
  function render() {
    if (destroyed) return;
    const all = items();
    const vis = all.filter(x => !x.hidden);
    const cnt = { active: vis.filter(x => x.status === 'active').length, retested: vis.filter(x => x.status === 'retested').length, improved: vis.filter(x => x.status === 'improved').length, hidden: all.filter(x => x.hidden).length };
    const list = filtered(all);
    const page = list.slice(0, shown);
    const yrs = data.years;
    const fchip = (g, v, l, arr) => `<button type="button" class="chip" data-ebf="${g}" data-v="${esc(String(v))}" aria-pressed="${arr.includes(v)}">${esc(l)}</button>`;
    const y = window.scrollY;
    root.innerHTML = `<div class="view eb-view">
      <header class="page-head">
        <h1 class="page-title">我的單字本</h1>
        <p class="page-desc">錯題本：測驗中答錯或未作答的字義會自動加入。以字義為單位記錄，重測答對後可標記「已改善」，作答歷史會完整保留。</p>
      </header>
      ${myTabsHTML('errors')}
      <section class="eb-summary">
        <div class="stat card"><div class="stat-label">待加強</div><div class="stat-value">${fmtNum(cnt.active)}</div></div>
        <div class="stat card"><div class="stat-label">重測已答對</div><div class="stat-value">${fmtNum(cnt.retested)}</div></div>
        <div class="stat card"><div class="stat-label">已改善</div><div class="stat-value">${fmtNum(cnt.improved)}</div></div>
        <div class="eb-sum-act">
          <button type="button" class="btn primary" data-eb-all="retest" ${cnt.active + cnt.retested ? '' : 'disabled'}>${icon('target')}錯題重測(${fmtNum(cnt.active + cnt.retested)})</button>
          <a class="btn ghost" href="#/quiz?tab=weak">${icon('chart')}弱點分析</a>
        </div>
      </section>
      <div class="chips eb-sec" role="group" aria-label="錯題本內容">
        <button type="button" class="chip" data-eb-sec="errors" aria-pressed="${sec === 'errors'}">錯題 <span class="n">${fmtNum(vis.length)}</span></button>
        <button type="button" class="chip" data-eb-sec="lists" aria-pressed="${sec === 'lists'}">複習清單 <span class="n">${fmtNum(qstore.getLists().length)}</span></button>
      </div>
      ${sec === 'lists' ? listsHTML() : `
      <section class="card fc-sec eb-tools">
        <div class="qz-hist-row">
          <label class="qz-inline-field grow"><span class="sr-only">搜尋錯題</span><input class="input" type="search" placeholder="搜尋英文、中文或筆記" value="${esc(q)}" data-eb-q></label>
          <label class="qz-inline-field"><span>排序</span><select class="select" data-eb-sort>${SORTS.map(([k, l]) => `<option value="${k}" ${sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        </div>
        <div class="fc-field"><div class="fc-label">狀態</div><div class="chips">
          ${[['open', '待加強＋重測已答對', cnt.active + cnt.retested], ['active', '待加強', cnt.active], ['retested', '重測已答對', cnt.retested], ['improved', '已改善', cnt.improved], ['hidden', '已隱藏', cnt.hidden]].map(([k, l, n]) => `<button type="button" class="chip" data-eb-status="${k}" aria-pressed="${status === k}">${esc(l)} <span class="n">${fmtNum(n)}</span></button>`).join('')}
        </div></div>
        <details class="eb-more-filters" ${types.length || reasons.length || years.length ? 'open' : ''}><summary>更多篩選(題型、錯誤原因、年度)</summary>
          <div class="fc-field"><div class="fc-label">答錯的題型</div><div class="chips">${QUIZ_TYPES.map(t => fchip('types', t.key, t.short, types)).join('')}</div></div>
          <div class="fc-field"><div class="fc-label">錯誤原因</div><div class="chips">${REASONS.map(r => fchip('reasons', r.key, r.label, reasons)).join('')}</div></div>
          <div class="fc-field"><div class="fc-label">官方級別</div><div class="chips">${yrs.map(yy => fchip('years', yy, `Level ${yy}`, years)).join('')}</div></div>
        </details>
      </section>
      ${selected.size ? `<div class="eb-batch card" role="region" aria-label="批次操作">
        <span>已選取 <strong>${selected.size}</strong> 個字義</span>
        <button type="button" class="btn sm primary" data-eb-batch="retest">${icon('target')}重測所選</button>
        <button type="button" class="btn sm" data-eb-batch="improve">${icon('check')}標記已改善</button>
        <button type="button" class="btn sm" data-eb-batch="fav">${icon('star')}加入收藏</button>
        <button type="button" class="btn sm" data-eb-batch="${status === 'hidden' ? 'unhide' : 'hide'}">${icon(status === 'hidden' ? 'eye' : 'x')}${status === 'hidden' ? '恢復顯示' : '從錯題本隱藏'}</button>
        <button type="button" class="btn sm ghost" data-eb-batch="clear">取消選取</button>
      </div>` : ''}
      <div class="eb-list-head"><span>共 ${fmtNum(list.length)} 個字義</span>${list.length ? `<button type="button" class="link-btn" data-eb-batch="select-page">選取這一頁(${page.length})</button>` : ''}</div>
      <div class="eb-items">${page.length ? page.map(itemHTML).join('') : `<div class="empty-state">${icon('target')}<p>${all.length ? '沒有符合條件的錯題。' : '目前沒有錯題。完成測驗後，答錯的字義會自動出現在這裡。'}</p>${all.length ? '' : `<p><a class="btn primary" href="#/quiz">${icon('target')}開始測驗</a></p>`}</div>`}</div>
      ${list.length > shown ? `<p class="eb-more"><button type="button" class="btn" data-eb="more">顯示更多(還有 ${fmtNum(list.length - shown)} 個)</button></p>` : ''}`}
    </div>`;
    window.scrollTo(0, y);
  }

  async function setNote(sids, patchFn, label) {
    const notes = qstore.getNotes();
    const patch = {};
    sids.forEach(sid => { patch[sid] = patchFn(notes[sid] || {}); });
    await qstore.updateNotes(patch);
    if (label) toast(label);
    render();
  }
  function retest(sids, label) {
    if (!sids.length) return;
    queueQuiz({ mode: 'retest', senseIds: sids, label });
  }
  async function onClick(e) {
    const t = e.target;
    const secB = t.closest('[data-eb-sec]');
    if (secB) { sec = secB.dataset.ebSec; render(); return; }
    const st = t.closest('[data-eb-status]');
    if (st) { status = st.dataset.ebStatus; shown = PAGE; selected.clear(); render(); return; }
    const f = t.closest('[data-ebf]');
    if (f) {
      const g = f.dataset.ebf; let v = f.dataset.v; if (g === 'years') v = Number(v);
      const arr = g === 'types' ? types : g === 'reasons' ? reasons : years;
      const i = arr.indexOf(v); if (i < 0) arr.push(v); else arr.splice(i, 1);
      shown = PAGE; render(); return;
    }
    const all = t.closest('[data-eb-all]');
    if (all) { const sids = filtered(items()).filter(x => x.status !== 'improved' && !x.hidden).map(x => x.senseId); retest(sids.length ? sids : items().filter(x => x.status !== 'improved' && !x.hidden).map(x => x.senseId), '錯題重測'); return; }
    const bb = t.closest('[data-eb-batch]');
    if (bb) {
      const act = bb.dataset.ebBatch;
      const sids = [...selected];
      if (act === 'clear') { selected.clear(); render(); return; }
      if (act === 'select-page') { filtered(items()).slice(0, shown).forEach(x => selected.add(x.senseId)); render(); return; }
      if (!sids.length) return;
      if (act === 'retest') retest(sids, `錯題重測(選取 ${sids.length} 個字義)`);
      else if (act === 'improve') { await setNote(sids, () => ({ improvedAt: Date.now() }), `已將 ${sids.length} 個字義標記為已改善`); selected.clear(); render(); }
      else if (act === 'fav') { store.change(sids.map(sid => ({ kind: 'sense', id: sid, entryId: data.senseToEntry.get(sid), fav: true })), `收藏 ${sids.length} 個錯題字義`); toast(`已收藏 ${sids.length} 個字義`); render(); }
      else if (act === 'hide') { await setNote(sids, () => ({ hidden: true, hiddenAt: Date.now() }), `已隱藏 ${sids.length} 個字義(作答紀錄保留，再答錯會重新出現)`); selected.clear(); render(); }
      else if (act === 'unhide') { await setNote(sids, () => ({ hidden: false, hiddenAt: null }), `已恢復顯示 ${sids.length} 個字義`); selected.clear(); render(); }
      return;
    }
    const lb = t.closest('[data-ebl]');
    if (lb) {
      const l = qstore.getLists().find(x => x.id === lb.dataset.id);
      if (!l) return;
      const act = lb.dataset.ebl;
      if (act === 'quiz') retest(l.senseIds.slice(), `複習清單：${l.title}`);
      else if (act === 'fav') { store.change(l.senseIds.map(sid => ({ kind: 'sense', id: sid, entryId: data.senseToEntry.get(sid), fav: true })), `收藏清單「${l.title}」的字義`); toast('已加入收藏'); }
      else if (act === 'rename') {
        const v = await modal({ title: '重新命名清單', html: `<input class="input" id="eb-ln" type="text" maxlength="40" value="${esc(l.title)}" aria-label="清單名稱">`, actions: [{ label: '取消', value: null }, { label: '儲存', kind: 'primary', value: w => w.querySelector('#eb-ln').value.trim() }] });
        if (v) { await qstore.saveList({ ...l, title: v }); render(); }
      } else if (act === 'delete') {
        const v = await modal({ title: '刪除複習清單？', html: `<p>只會刪除清單「${esc(l.title)}」，字義的作答紀錄與收藏不受影響。</p>`, actions: [{ label: '取消', value: null }, { label: '刪除', kind: 'danger-solid', value: 'ok' }] });
        if (v === 'ok') { await qstore.deleteList(l.id); toast('已刪除清單'); render(); }
      }
      return;
    }
    const item = t.closest('.eb-item');
    if (!item) {
      const m = t.closest('[data-eb="more"]');
      if (m) { shown += PAGE; render(); }
      return;
    }
    const sid = item.dataset.sid;
    const rb = t.closest('[data-eb-reason]');
    if (rb && !rb.disabled) {
      const k = rb.dataset.ebReason;
      await setNote([sid], n => { const rs = new Set(n.reasons || []); if (rs.has(k)) rs.delete(k); else rs.add(k); return { reasons: [...rs] }; });
      return;
    }
    const b = t.closest('[data-eb]');
    if (!b) return;
    const act = b.dataset.eb;
    if (act === 'toggle') { if (expanded.has(sid)) expanded.delete(sid); else expanded.add(sid); render(); return; }
    if (act === 'retest-one') retest([sid], '錯題重測(單一字義)');
    else if (act === 'improve') setNote([sid], () => ({ improvedAt: Date.now() }), '已標記為已改善(作答歷史保留)');
    else if (act === 'unimprove') setNote([sid], () => ({ improvedAt: null }), '已取消「已改善」');
    else if (act === 'hide') setNote([sid], () => ({ hidden: true, hiddenAt: Date.now() }), '已從錯題本隱藏(作答紀錄保留，再答錯會重新出現)');
    else if (act === 'unhide') setNote([sid], () => ({ hidden: false, hiddenAt: null }), '已恢復顯示');
    else if (act === 'fav') {
      const on = !store.isSenseFav(sid);
      store.change([{ kind: 'sense', id: sid, entryId: data.senseToEntry.get(sid), fav: on }], on ? '收藏字義' : '取消收藏字義');
      toast(on ? '已收藏' : '已取消收藏');
      render();
    }
  }
  let noteTimer = null, qTimer = null;
  function onInput(e) {
    const t = e.target;
    if (t.matches('[data-eb-q]')) {
      clearTimeout(qTimer);
      qTimer = setTimeout(() => { q = t.value; shown = PAGE; render(); const el = root.querySelector('[data-eb-q]'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 250);
    }
    if (t.matches('[data-eb-note]')) {
      clearTimeout(noteTimer);
      const sid = t.dataset.ebNote, v = t.value;
      noteTimer = setTimeout(() => { qstore.updateNotes({ [sid]: { ...qstore.getNote(sid), note: v } }); }, 600);
    }
  }
  function onChange(e) {
    const t = e.target;
    if (t.matches('[data-eb-sort]')) { sort = t.value; render(); }
    if (t.matches('[data-eb-sel]')) { const sid = t.dataset.ebSel; if (t.checked) selected.add(sid); else selected.delete(sid); render(); }
    if (t.matches('[data-eb-note]')) { clearTimeout(noteTimer); const sid = t.dataset.ebNote; qstore.updateNotes({ [sid]: { ...qstore.getNote(sid), note: t.value } }).then(() => toast('筆記已儲存')); }
  }
  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  root.addEventListener('change', onChange);
  cleanups.push(qstore.subscribe(evt => { if (['external', 'import', 'clear', 'submit', 'delete'].includes(evt.type)) render(); }));
  render();
  return {
    destroy() {
      destroyed = true;
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      root.removeEventListener('change', onChange);
      cleanups.forEach(fn => fn());
      clearTimeout(noteTimer); clearTimeout(qTimer);
    },
  };
}
export { TYPE_BY_KEY };
