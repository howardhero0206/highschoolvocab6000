/* ==========================================================================
   Phase 5 自我測驗：結果頁與完整試卷
   - 測驗正確率與主觀熟悉度分開：結果頁不會自動修改熟悉度或智慧複習排程。
     熟悉度為「已熟練」但答錯的字義，只提供「由妳決定是否調整」的按鈕(手動調整，與字庫頁相同)。
   - Phase 5.3C (D-2／C-01～C-06)：「錯題重測」依混合測驗 (mixed) 政策逐題檢查 (配對原 4 題逐 ID、指紋／撤銷、語音)，
     結果頁分開顯示符合與不符合資格的題數；不符合的新題型只提供學生自己選擇的「指定題型練習」捷徑 (要確認才開始)。
     原成績、解析與錯題紀錄不刪、不隱藏。
   ========================================================================== */
import * as store from '../store.js';
import * as qstore from './qstore.js';
import { esc, icon, fmtNum, fmtTime, toast, modal } from '../ui.js';
import { LEVELS, levelLabel } from '../levels.js';
import { TYPE_BY_KEY } from './types.js';
import { breakdown, KEY } from './scoring.js';
import { stemHTML, optionsHTML, explainHTML } from './render.js';
import { LETTERS, senseInfo, typeLabel, sourceBadge, fmtDuration, POS_GROUP_ZH } from './qview.js';
import { lexiconLookups } from './validate.js';
import { availabilityOf, BLOCKED_NOTE } from './availability.js';
import { reasonText } from './draft-void.js';
import { retestEligibility, blockedText } from '../views/practice-entry.js';
import * as bank from './bank.js';
import * as favstar from '../favstar.js';
import { printWithHelp } from '../printhelp.js';

let LOOKUPS = null;
const VIEW_FILTERS = [['all', '全部'], ['wrong', '答錯'], ['unanswered', '未作答'], ['correct', '答對'], ['flagged', '曾標記']];

export function senseIdsOf(q) { return q.type === 'matching' ? q.pairs.map(p => p.senseId) : [q.senseId]; }

/* 本次測驗中第一次答錯的字義(以前沒有答錯紀錄) */
export function newWrongOf(attempt) {
  const before = new Set(qstore.allResults().filter(r => r.at < attempt.submittedAt && r.outcome !== 'correct').map(r => r.senseId));
  const out = new Set();
  qstore.allResults().filter(r => r.attemptId === attempt.attemptId && r.outcome !== 'correct').forEach(r => { if (!before.has(r.senseId)) out.add(r.senseId); });
  return [...out];
}
export function wrongSensesOf(attempt) {
  return [...new Set(qstore.allResults().filter(r => r.attemptId === attempt.attemptId && r.outcome !== 'correct').map(r => r.senseId))];
}
export function wrongQuestionIdx(attempt) {
  return attempt.graded.map((g, i) => (g.correct ? -1 : i)).filter(i => i >= 0);
}

export function createResultView(root, attempt, hooks) {
  const data = hooks.data;
  if (!LOOKUPS) LOOKUPS = lexiconLookups(data);
  const paper = !!hooks.paper;
  // 完整試卷顯示全部題目；結果頁預設先看答錯的題目
  let filter = !paper && attempt.graded.some(g => !g.correct) ? 'wrong' : 'all';
  const ctx = { data, lookups: LOOKUPS, speechOK: false, playLimit: 0, favStars: true }; // 結果回顧與完整試卷顯示個別字義星星
  const ansOf = i => ({ ...(attempt.answers[i] || {}), result: attempt.graded[i], checked: true });
  // Phase 5.1a：已停止使用 (撤銷授權) 的題目照常顯示紀錄，但標示出來且不列入重做／錯題重測
  let blocked = new Set();
  let destroyed = false;
  const retestIdx = () => wrongQuestionIdx(attempt).filter(i => !blocked.has(i));
  /* 5.3C：錯題重測資格 (mixed 政策)；null＝確認中，error＝無法確認 */
  let retest = null;
  const retestN = () => (retest && !retest.error ? retest.eligible : 0);
  function retestHTML() {
    const wrong = wrongQuestionIdx(attempt).length;
    if (!wrong) return '';
    if (!retest) return `<p class="fc-hint qz-retest-sum" data-retest="pending">${icon('info', 'icon-sm')}正在確認錯題重測資格…</p>`;
    if (retest.error) return `<p class="fc-hint qz-retest-sum" data-retest="error">${icon('info', 'icon-sm')}暫時無法確認錯題重測資格 (題庫索引沒有載入)。連上網路後重新開啟這個頁面再試。</p>`;
    const why = blockedText(retest.blocked);
    const custom = retest.blockedTypes.filter(t => bank.typeAllowed(t, 'custom'));
    return `<div class="qz-retest-sum" data-retest="ready" data-eligible="${retest.eligible}" data-ineligible="${retest.ineligible}">
      <p class="fc-hint">${icon('info', 'icon-sm')}<span>這次答錯或未作答 <b>${fmtNum(wrong)}</b> 題：符合錯題重測資格 <b>${fmtNum(retest.eligible)}</b> 題、不符合 <b>${fmtNum(retest.ineligible)}</b> 題${why ? ` (${esc(why)})` : ''}。錯題重測依混合測驗開放的題型出題；不符合的題目紀錄與解析照常保留。</span></p>
      ${retest.ineligible && custom.length && (retest.blocked || {}).policy ? `<p class="fc-hint">只在「指定題型練習」提供的題型 (${esc(custom.map(typeLabel).join('、'))}) 可以改用指定題型練習同一題型；會先顯示範圍、題型與可用題數，由妳確認後才開始，不一定會出現原本的題目。</p>
      <button type="button" class="btn sm" data-res="type-practice">${icon('check-square')}用指定題型練習同一題型</button>` : ''}
    </div>`;
  }

  function tableHTML(title, map, labelFn) {
    if (!map.size) return '';
    const rows = [...map.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'zh-Hant'));
    return `<div class="qz-bd"><h3 class="qz-bd-title">${esc(title)}</h3><table class="rv-table qz-table"><thead><tr><th scope="col">分類</th><th scope="col">題數</th><th scope="col">正確率</th></tr></thead><tbody>
      ${rows.map(([k, v]) => `<tr><th scope="row">${esc(labelFn(k))}</th><td>${fmtNum(v.n)}</td><td><span class="qz-bar-cell"><span class="qz-minibar"><span style="width:${v.pct}%"></span></span>${v.pct}%</span></td></tr>`).join('')}
    </tbody></table></div>`;
  }
  function breakdownHTML() {
    const qs = attempt.questions, gs = attempt.graded;
    const partLabel = k => (data.parts.find(p => p.code === k) || {}).label || '其他';
    return `<section class="card qz-sec"><h2 class="fc-sec-title">各項正確率</h2>
      <p class="fc-hint">配對題的四組分別計算；同一題可能同時屬於多個分類。</p>
      <div class="qz-bd-grid">
        ${tableHTML('題型', breakdown(qs, gs, KEY.type, data), typeLabel)}
        ${tableHTML('官方級別', breakdown(qs, gs, KEY.year, data), k => `Level ${k}`)}
        ${tableHTML('大題', breakdown(qs, gs, KEY.part, data), partLabel)}
        ${tableHTML('詞性', breakdown(qs, gs, KEY.pos, data), k => POS_GROUP_ZH[k] || k)}
        ${tableHTML('一般字義／熟字僻義', breakdown(qs, gs, KEY.kind, data), k => (k === 'original' ? '一般字義' : '熟字僻義'))}
      </div></section>`;
  }
  function changesHTML() {
    const nw = newWrongOf(attempt);
    const favs = (attempt.favAdded || []).filter(sid => store.isSenseFav(sid));
    const lvChanges = Object.keys(attempt.levelBefore || {}).map(sid => ({ sid, before: attempt.levelBefore[sid], now: store.getSenseLevel(sid) })).filter(x => x.before !== x.now);
    const word = sid => { const si = senseInfo(data, sid); return si ? `<li><span lang="en">${esc(si.word)}</span>　<span class="muted">${esc(si.pos)} ${esc(si.gloss)}</span></li>` : ''; };
    const mastered = wrongSensesOf(attempt).filter(sid => store.getSenseLevel(sid) === 4);
    return `<section class="card qz-sec"><h2 class="fc-sec-title">這次測驗帶來的變化</h2>
      <div class="qz-chg-grid">
        <div><h3 class="qz-bd-title">本輪新增錯題(${nw.length})</h3>${nw.length ? `<ul class="qz-wordlist">${nw.slice(0, 30).map(word).join('')}</ul>${nw.length > 30 ? `<p class="muted">還有 ${nw.length - 30} 個，請到錯題本查看。</p>` : ''}` : '<p class="muted">沒有新的錯題。</p>'}</div>
        <div><h3 class="qz-bd-title">新增收藏(${favs.length})</h3>${favs.length ? `<ul class="qz-wordlist">${favs.map(word).join('')}</ul>` : '<p class="muted">這次測驗中沒有新增收藏。</p>'}</div>
        <div><h3 class="qz-bd-title">熟悉度變化(${lvChanges.length})</h3>${lvChanges.length ? `<ul class="qz-wordlist">${lvChanges.map(x => { const si = senseInfo(data, x.sid); return si ? `<li><span lang="en">${esc(si.word)}</span>　${esc(levelLabel(x.before))} → ${esc(levelLabel(x.now))}</li>` : ''; }).join('')}</ul>` : '<p class="muted">沒有變化。測驗結果不會自動改變熟悉度，只有妳手動調整時才會改變。</p>'}</div>
      </div>
      ${mastered.length ? `<div class="qz-mastered"><h3 class="qz-bd-title">${icon('info', 'icon-sm')}已熟練但這次答錯的字義</h3>
        <p class="fc-hint">系統不會自動降級。如果妳覺得其實還不熟，可以自己調整熟悉度(不會改變智慧複習排程)。</p>
        <ul class="qz-mlist">${mastered.map(sid => { const si = senseInfo(data, sid); if (!si) return ''; const lv = store.getSenseLevel(sid); return `<li><span><span lang="en">${esc(si.word)}</span>　<span class="muted">${esc(si.pos)} ${esc(si.gloss)}</span></span>
          <span class="qz-mlist-act">${lv === 4 ? `<button type="button" class="btn sm" data-res="level" data-sid="${esc(sid)}" data-v="2">改為模糊印象</button><button type="button" class="btn sm ghost" data-res="keep" data-sid="${esc(sid)}">維持已熟練</button>` : `<span class="badge">目前：${esc(levelLabel(lv))}</span>`}</span></li>`; }).join('')}</ul></div>` : ''}
    </section>`;
  }
  function itemHTML(q, i) {
    const g = attempt.graded[i];
    const a = attempt.answers[i] || {};
    const status = g.outcome === 'unanswered' ? '未作答' : g.correct ? '答對' : q.type === 'matching' ? `配對 ${g.pairs ? g.pairs.filter(p => p.ok).length : 0}/4` : '答錯';
    const open = !paper && !g.correct;
    return `<details class="card qz-item ${g.correct ? 'ok' : 'bad'}" data-i="${i}" ${open || paper ? 'open' : ''}>
      <summary><span class="qz-item-no">${i + 1}</span><span class="badge">${esc(typeLabel(q.type))}</span><span class="qz-item-word" lang="en">${esc(summaryWord(q))}</span>
        <span class="qz-item-status ${g.correct ? 'ok' : 'bad'}">${icon(g.correct ? 'check' : 'x', 'icon-sm')}${esc(status)}</span>${blocked.has(i) ? '<span class="badge qz-blocked">已停止使用</span>' : ''}${a.flagged ? `<span class="badge">${icon('flag', 'icon-sm')}曾標記</span>` : ''}<span class="qz-item-time">${fmtDuration(a.elapsedMs)}</span></summary>
      <div class="qz-item-body">
        <div class="qz-card-head">${sourceBadge(q)}</div>
        ${blocked.has(i) ? `<p class="fc-hint qz-blocked-note">${icon('info', 'icon-sm')}${esc(BLOCKED_NOTE)}。</p>` : ''}
        <p class="qz-prompt sm">${esc((TYPE_BY_KEY[q.type] || {}).prompt || '')}</p>
        <div class="qz-stem">${stemHTML(q, ansOf(i), 'review', ctx)}</div>
        ${optionsHTML(q, ansOf(i), 'review', ctx)}
        ${(TYPE_BY_KEY[q.type] || {}).input === 'choice' ? `<p class="qz-ans-line">妳的答案：<strong>${Number.isInteger(a.value) ? `${LETTERS[a.value]}　${esc(q.options[a.value].text)}` : '未作答'}</strong>　正確答案：<strong>${LETTERS[q.correctIndex]}　${esc(q.correctAnswer)}</strong></p>` : ''}
        ${explainHTML(q, ansOf(i), ctx, { related: !paper })}
        ${q.type !== 'matching' ? `<div class="qz-item-actions"><button type="button" class="btn sm${store.isSenseFav(q.senseId) ? ' on' : ''}" data-res="fav" data-sid="${esc(q.senseId)}" data-eid="${esc(q.entryId || '')}" data-fav-main="${esc(q.senseId)}" aria-pressed="${store.isSenseFav(q.senseId)}">${favstar.mainLabelHTML(store.isSenseFav(q.senseId))}</button></div>` : ''}
      </div></details>`;
  }
  function summaryWord(q) {
    if (q.type === 'matching') return q.pairs.map(p => p.word).join('、');
    const si = senseInfo(data, q.senseId);
    return si ? si.word : q.correctAnswer;
  }
  function listHTML() {
    const idx = attempt.questions.map((q, i) => i).filter(i => {
      const g = attempt.graded[i];
      if (filter === 'wrong') return !g.correct && g.outcome !== 'unanswered';
      if (filter === 'unanswered') return g.outcome === 'unanswered';
      if (filter === 'correct') return g.correct;
      if (filter === 'flagged') return attempt.answers[i] && attempt.answers[i].flagged;
      return true;
    });
    const counts = Object.fromEntries(VIEW_FILTERS.map(([k]) => [k, attempt.questions.filter((q, i) => {
      const g = attempt.graded[i];
      return k === 'all' ? true : k === 'wrong' ? !g.correct && g.outcome !== 'unanswered' : k === 'unanswered' ? g.outcome === 'unanswered' : k === 'correct' ? g.correct : !!(attempt.answers[i] && attempt.answers[i].flagged);
    }).length]));
    return `<section class="qz-sec" aria-labelledby="qz-h-items">
      <div class="section-head"><h2 class="section-title" id="qz-h-items">逐題檢討</h2></div>
      <div class="chips qz-filter" role="group" aria-label="篩選題目">${VIEW_FILTERS.map(([k, l]) => `<button type="button" class="chip" data-res-filter="${k}" aria-pressed="${filter === k}">${esc(l)} <span class="n">${counts[k]}</span></button>`).join('')}</div>
      <div class="qz-items">${idx.length ? idx.map(i => itemHTML(attempt.questions[i], i)).join('') : '<p class="muted">沒有符合的題目。</p>'}</div>
    </section>`;
  }
  function headHTML() {
    const s = attempt.score;
    const types = [...new Set(attempt.questions.map(q => q.type))].map(typeLabel).join('、');
    return `<header class="page-head qz-res-head">
        <h1 class="page-title">${paper ? '完整試卷' : '測驗結果'}</h1>
        <p class="page-desc">${esc(fmtTime(attempt.submittedAt))}・${attempt.style === 'exam' ? '考試模式' : '練習模式'}・${esc(attempt.label || '')}${attempt.submitReason === 'time' ? '・時間到自動交卷' : attempt.submitReason === 'voided' ? '・剩餘題目都已停止使用，系統已交卷' : ''}</p>
        ${Array.isArray(attempt.voided) && attempt.voided.length ? `<p class="notice qz-voided-note">${icon('info', 'icon-sm')}<span>作答期間有 ${fmtNum(attempt.voided.length)} 題尚未作答的題目停止使用或無法確認開放狀態 (${esc(reasonText(attempt.voided.reduce((m, v) => ({ ...m, [v.reason]: (m[v.reason] || 0) + 1 }), {})))})，已移除且不列入計分 (題數、正確率都不計)；已作答的題目照常計分。</span></p>` : ''}
      </header>
      ${paper ? '' : `<section class="card qz-score">
        <div class="qz-score-main"><div class="qz-score-pct">${s.pct}<span>分</span></div><div class="qz-score-sub">得分 ${s.points} / ${s.total}(正確率 ${s.pct}%)</div></div>
        <dl class="qz-score-kv">
          <div><dt>答對</dt><dd>${fmtNum(s.correct)}</dd></div>
          <div><dt>答錯</dt><dd>${fmtNum(s.wrong)}</dd></div>
          <div><dt>未作答</dt><dd>${fmtNum(s.unanswered)}</dd></div>
          <div><dt>作答時間</dt><dd>${fmtDuration(s.durationMs)}</dd></div>
          <div><dt>平均每題</dt><dd>${fmtDuration(s.avgMs)}</dd></div>
          <div><dt>題型</dt><dd class="sm">${esc(types)}</dd></div>
        </dl>
      </section>
      <p class="notice qz-rule-note">${icon('info', 'icon-sm')}<span>測驗成績與熟悉度分開記錄：答對不會自動提升熟悉度，答錯也不會自動降級，智慧複習的排程不受影響。答錯的字義已自動加入「錯題本」。${wrongSensesOf(attempt).length ? '想長期記住它們，可以到<a href="#/review">智慧複習</a>用自己的判斷評價(只有智慧複習的評價會安排下次複習時間)。' : ''}</span></p>`}
      <div class="qz-res-actions">
        ${paper ? `<button type="button" class="btn" data-res="back-result">${icon('arrow-left')}返回結果</button><button type="button" class="btn" data-res="print">${icon('download')}列印／存成 PDF</button>` : `
        <button type="button" class="btn primary" data-res="again">${icon('refresh')}重新測驗(同範圍新題目)</button>
        <button type="button" class="btn" data-res="retest-wrong" ${retestN() ? '' : 'disabled'}>${icon('undo')}錯題重測(${retest ? fmtNum(retestN()) : '…'})</button>
        <button type="button" class="btn" data-res="retake" ${blocked.size && blocked.size >= attempt.questions.length ? 'disabled' : ''}>${icon('layers')}重做同份測驗</button>
        ${blocked.size ? `<p class="fc-hint qz-blocked-sum">${icon('info', 'icon-sm')}這次測驗有 ${fmtNum(blocked.size)} 題已停止使用 (撤銷授權或題目內容已更新)：紀錄保留，但重做及錯題重測不會再出這些題目。</p>` : ''}
        ${retestHTML()}
        <button type="button" class="btn" data-res="paper">${icon('list')}完整試卷</button>
        <button type="button" class="btn" data-res="list" ${wrongSensesOf(attempt).length ? '' : 'disabled'}>${icon('star')}建立複習清單</button>
        <a class="btn ghost" href="#/my?tab=errors">${icon('book')}錯題本</a>
        <a class="btn ghost" href="#/quiz">${icon('target')}返回測驗總覽</a>
        <a class="btn ghost" href="#/">${icon('home')}返回學習總覽</a>`}
      </div>`;
  }
  function render() {
    root.innerHTML = `<div class="view qz-view qz-result${paper ? ' qz-paper' : ''}">
      ${headHTML()}
      ${paper || typeof hooks.extraHTML !== 'function' ? '' : hooks.extraHTML(attempt) || ''}
      ${paper ? '' : breakdownHTML()}
      ${paper ? '' : changesHTML()}
      ${paper ? `<p class="fc-hint">共 ${attempt.questions.length} 題，題目與選項順序與當時作答相同(題目快照)。</p>` : ''}
      ${listHTML()}
    </div>`;
  }
  async function makeList() {
    const sids = wrongSensesOf(attempt);
    const v = await modal({
      title: '建立複習清單',
      html: `<p>把這次答錯或未作答的 ${sids.length} 個字義存成「測驗複習清單」，之後可以在錯題本的「複習清單」中重新測驗。</p>
        <label class="fc-label" for="qz-list-name">清單名稱</label><input id="qz-list-name" class="input" type="text" maxlength="40" value="${esc(`${fmtTime(attempt.submittedAt)} 測驗錯題`)}">
        <label class="check-line"><input type="checkbox" id="qz-list-fav"> 同時加入收藏(可在單字卡與智慧複習的「個人收藏重點複習」練習)</label>`,
      actions: [{ label: '取消', value: null }, { label: '建立清單', kind: 'primary', value: w => ({ name: w.querySelector('#qz-list-name').value.trim(), fav: w.querySelector('#qz-list-fav').checked }) }],
    });
    if (!v) return;
    await qstore.saveList({ id: qstore.newId('L'), title: v.name || '測驗複習清單', senseIds: sids, createdAt: Date.now(), from: attempt.attemptId });
    if (v.fav) {
      store.change(sids.map(sid => ({ kind: 'sense', id: sid, entryId: data.senseToEntry.get(sid), fav: true })), `收藏 ${sids.length} 個測驗錯題字義`);
    }
    toast(`已建立複習清單(${sids.length} 個字義)${v.fav ? '，並加入收藏' : ''}`);
  }
  function onClick(e) {
    if (e.target.closest('[data-fav-sid], [data-fav-entry]')) return; // 星星只負責收藏 (favstar.js 已處理)
    const f = e.target.closest('[data-res-filter]');
    if (f) { filter = f.dataset.resFilter; const y = window.scrollY; render(); window.scrollTo(0, y); return; }
    const b = e.target.closest('[data-res]');
    if (!b || b.disabled) return;
    const act = b.dataset.res;
    if (act === 'again') hooks.again(attempt);
    else if (act === 'retest-wrong') hooks.retestWrong(attempt);
    else if (act === 'type-practice' && hooks.typePractice && retest && !retest.error) {
      const idx = wrongQuestionIdx(attempt).filter((_, k) => !retest.ok[k]);
      const qs = idx.map(i => attempt.questions[i]);
      hooks.typePractice(attempt, { types: [...new Set(qs.map(q => q.type || q.questionType))].filter(t => bank.typeAllowed(t, 'custom')), senseIds: [...new Set(qs.flatMap(senseIdsOf))] });
    }
    else if (act === 'retake') hooks.retake(attempt);
    else if (act === 'paper') hooks.openPaper(attempt);
    else if (act === 'back-result') hooks.openResult(attempt);
    else if (act === 'print') printWithHelp();
    else if (act === 'list') makeList();
    else if (act === 'fav') {
      // 與星星共用同一個收藏流程 (favstar.toggle)；按鈕文字由 favstar.sync() 同步
      const sid = b.dataset.sid;
      favstar.toggle(sid, b.dataset.eid || data.senseToEntry.get(sid));
    } else if (act === 'level') {
      const sid = b.dataset.sid, v = Number(b.dataset.v);
      const si = senseInfo(data, sid);
      store.change([{ kind: 'sense', id: sid, entryId: data.senseToEntry.get(sid), level: v }], `「${si ? si.word : sid}」字義標記為「${levelLabel(v)}」`);
      toast(`已改為「${levelLabel(v)}」(可在字庫頁再調整；智慧複習排程不變)`, { action: { label: '復原', run: () => { store.undo(); render(); } } });
      const y = window.scrollY; render(); window.scrollTo(0, y);
    } else if (act === 'keep') {
      const li = b.closest('li'); if (li) li.querySelector('.qz-mlist-act').innerHTML = '<span class="badge accent">維持已熟練</span>';
    }
  }
  root.addEventListener('click', onClick);
  render();
  availabilityOf(attempt.questions).then(r => {
    if (destroyed || !r.blocked) return;
    blocked = new Set(r.ok.map((v, i) => (v ? -1 : i)).filter(i => i >= 0));
    const y = window.scrollY; render(); window.scrollTo(0, y);
  }).catch(e => console.warn('[quiz] availability', e));
  if (!paper && wrongQuestionIdx(attempt).length) {
    retestEligibility(wrongQuestionIdx(attempt).map(i => attempt.questions[i])).then(r => { retest = r; })
      .catch(e => { console.warn('[quiz] retest eligibility', e); retest = { error: true }; })
      .then(() => { if (destroyed) return; const y = window.scrollY; render(); window.scrollTo(0, y); });
  }
  return { destroy() { destroyed = true; root.removeEventListener('click', onClick); } };
}
export { LEVELS };
