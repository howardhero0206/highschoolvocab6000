/* ==========================================================================
   Phase 5 自我測驗：作答畫面(練習模式／考試模式)
   計時規則：
   - 只有在測驗畫面開啟、分頁顯示中、沒有按「暫停」時才計時；切到其他分頁、關閉頁面或暫停時停止計時。
   - 暫停時題目會隱藏，避免暫停中思考；按「繼續」後從剩餘時間接著倒數。
   - 每題限時：每題各自倒數，只在該題顯示時計時；時間到該題鎖定(已作答內容保留，未作答計為未作答)。
     練習模式會立即公布答案，考試模式自動前往下一題；全部題目都鎖定時自動交卷。
   - 整份限時：時間到自動交卷(練習、考試模式相同)。
   - 提早交卷：頂端計時旁的「交卷」(考試模式)／「結束」(練習模式) 隨時可按，確認視窗列出剩餘時間及未作答題號；
     考試模式最後一題的下方另有「交卷」主要按鈕。
   進度(作答、標記、剩餘時間、目前題號)每次操作後自動儲存，重新整理或關閉後可接續。
   ========================================================================== */
import * as store from '../store.js';
import * as qstore from './qstore.js';
import * as speech from '../flashcards/speech.js';
import { esc, icon, fmtNum, toast, modal } from '../ui.js';
import { TYPE_BY_KEY } from './types.js';
import { getQz, reducedMotion } from './qsettings.js';
import { grade, isAnswered, scoreAttempt, resultsOf } from './scoring.js';
import { leftOrderOf, selectWord, assignMatch } from './matching.js';
import { stemHTML, optionsHTML, explainHTML } from './render.js';
import { LETTERS, fmtClock, sourceBadge } from './qview.js';
import { lexiconLookups } from './validate.js';
import * as favstar from '../favstar.js';

export const QUIZ_SHORTCUTS = [
  ['A／B／C／D 或 1／2／3／4', '選擇選項(配對題：1～4 選英文、A～D 選中文)'],
  ['Enter', '確認答案；已作答時前往下一題'],
  ['← ／ →', '上一題／下一題(輸入框中不適用)'],
  ['F', '標記待檢查(考試模式)'],
  ['P', '播放發音(只在不會洩漏答案的題型與作答後提供)'],
  ['Space', '暫停／繼續計時(輸入框中不適用)'],
  ['Esc', '離開專注模式'],
  ['?', '開啟這個快捷鍵說明'],
];
const TICK = 250;
const SAVE_EVERY = 3000;
let LOOKUPS = null;

export function createRunner(root, draft, hooks) {
  const data = hooks.data;
  const speechOK = speech.supported();
  let qz = getQz();
  let destroyed = false, submitting = false, submitted = false, lockedByOther = false, replaced = false;
  let paused = !!draft.paused;
  let matchSel = null;
  let lastTick = Date.now(), lastSave = 0;
  let timer = null, hbTimer = null;
  let focus = !!(draft.focus ?? qz.focusDefault);
  if (!LOOKUPS) LOOKUPS = lexiconLookups(data);
  // favStars：答案公布後在選項、同詞條字義與配對正確配對旁顯示個別字義星星 (作答中不顯示，見 render.js)
  const ctxBase = () => ({ data, lookups: LOOKUPS, speechOK, playLimit: qz.playLimit, matchSel, favStars: true });
  const Q = () => draft.questions[draft.cur];
  const A = (i = draft.cur) => draft.answers[i];
  const exam = draft.style === 'exam';
  const perMs = draft.timing.kind === 'per' ? draft.timing.perSec * 1000 : 0;

  function save(force = false) {
    if (submitted || lockedByOther) return;
    draft.paused = paused; draft.focus = focus;
    const ok = qstore.saveDraft(draft, { force });
    if (!ok) takeoverDetected();
    lastSave = Date.now();
  }
  function takeoverDetected() {
    if (lockedByOther || submitted) return;
    lockedByOther = true;
    stopTimer();
    speech.stop();
    render();
  }

  /* ------------------------------ 計時 ------------------------------ */
  function running() { return !paused && !submitting && !submitted && !lockedByOther && document.visibilityState === 'visible'; }
  function startTimer() {
    stopTimer();
    lastTick = Date.now();
    timer = setInterval(tick, TICK);
    hbTimer = setInterval(() => { if (!submitted && !lockedByOther) { const d = qstore.peekDraft(); if (d && d.attemptId === draft.attemptId && d.owner && d.owner !== qstore.TAB_ID) takeoverDetected(); else qstore.heartbeat(); } }, 5000);
  }
  function stopTimer() { clearInterval(timer); clearInterval(hbTimer); timer = null; hbTimer = null; }
  function tick() {
    const now = Date.now();
    const dt = Math.min(now - lastTick, 2000);
    lastTick = now;
    if (!running()) return;
    const a = A();
    if (!a.locked && !a.checked) a.elapsedMs = (a.elapsedMs || 0) + dt;
    else a.reviewMs = (a.reviewMs || 0) + dt;
    draft.activeMs = (draft.activeMs || 0) + dt;
    if (draft.timing.kind === 'whole') {
      draft.remainingMs = Math.max(0, (draft.remainingMs || 0) - dt);
      if (draft.remainingMs <= 0) { timeUp(); return; }
    }
    if (perMs && !a.locked && !a.checked && a.elapsedMs >= perMs) { questionTimeout(); return; }
    updateClock();
    if (now - lastSave > SAVE_EVERY) save();
  }
  function updateClock() {
    const el = root.querySelector('[data-clock]');
    if (!el) return;
    el.textContent = clockText();
    const low = draft.timing.kind === 'whole' ? draft.remainingMs < 60000 : perMs ? perMs - (A().elapsedMs || 0) < 5000 : false;
    el.classList.toggle('low', low);
  }
  function clockText() {
    if (draft.timing.kind === 'whole') return fmtClock(draft.remainingMs);
    if (perMs) { const a = A(); return a.locked || a.checked ? '—' : fmtClock(perMs - (a.elapsedMs || 0)); }
    return fmtClock(draft.activeMs || 0);
  }
  function questionTimeout() {
    const a = A();
    a.locked = true; a.timedOut = true;
    if (!exam) { check(true); return; }
    save();
    const next = draft.answers.findIndex((x, i) => i > draft.cur && !x.locked);
    const any = next >= 0 ? next : draft.answers.findIndex(x => !x.locked);
    if (any < 0) { toast('每一題的作答時間都已用完，系統已自動交卷。'); submit('time'); return; }
    toast(`第 ${draft.cur + 1} 題時間到，已自動前往下一題。`);
    go(any);
  }
  function timeUp() {
    toast('時間到，系統已自動交卷。');
    submit('time');
  }

  /* ------------------------------ 作答 ------------------------------ */
  function canEdit(i = draft.cur) { const a = A(i); return !a.locked && !a.checked && !submitting && !submitted && !lockedByOther; }
  function choose(i) {
    const q = Q();
    if (!canEdit() || !q.options || i < 0 || i >= q.options.length) return;
    A().value = i; A().at = Date.now();
    save();
    if (!exam && qz.instantSubmit) { check(); return; }
    renderBody();
  }
  function setTyped(v) {
    if (!canEdit()) return;
    A().value = String(v).slice(0, 60); A().at = Date.now();
    if (Date.now() - lastSave > 800) save();
    const btn = root.querySelector('[data-qz="check"]');
    if (btn) btn.disabled = !String(v).trim();
  }
  function matchWord(i) {
    if (!canEdit()) return;
    matchSel = selectWord({ value: [], sel: matchSel }, i).sel;
    renderBody();
  }
  function matchMeaning(slot) {
    if (!canEdit()) return;
    const q = Q();
    const pi = q.meaningOrder[slot];
    const a = A();
    if (!Array.isArray(a.value)) a.value = q.pairs.map(() => null);
    // Phase 5.1b：作答值以 canonical 組序保存；左欄依 leftOrder 顯示 (js/quiz/matching.js)
    const before = a.value.slice();
    const st = assignMatch({ value: a.value, sel: matchSel }, pi, leftOrderOf(q));
    a.value = st.value;
    matchSel = st.sel;
    if (st.value.some((v, k) => v !== before[k]) && st.value.some((v, k) => v !== null && v !== undefined && v !== before[k])) a.at = Date.now();
    save();
    renderBody();
  }
  function check(timeout = false) {
    if (exam) return;
    const q = Q(), a = A();
    if (a.checked) return;
    if (!timeout && !isAnswered(q, a)) { toast(q.type === 'matching' ? '請先完成配對' : '請先作答'); return; }
    if (q.type === 'matching' && !timeout && a.value.some(v => v === null || v === undefined)) { toast('請先把四組都配對完成'); return; }
    a.checked = true; a.locked = true;
    a.result = grade(q, a, draft.opts);
    save();
    renderBody();
    renderTop();
    const fb = root.querySelector('.qz-feedback');
    syncScrollPad();
    if (fb && !reducedMotion()) fb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    else if (fb) fb.scrollIntoView({ block: 'nearest' });
  }
  function go(i) {
    if (i < 0 || i >= draft.questions.length || lockedByOther) return;
    speech.stop();
    draft.cur = i; matchSel = null;
    save();
    renderBody(); renderTop();
    const card = root.querySelector('.qz-card');
    if (card) card.focus({ preventScroll: false });
    autoPlay();
  }
  function next() {
    if (draft.cur < draft.questions.length - 1) go(draft.cur + 1);
    else if (!exam) {
      const left = draft.answers.findIndex(x => !x.checked);
      if (left >= 0) go(left); else submit('finish');
    } else confirmSubmit();
  }
  function prev() { if (draft.cur > 0) go(draft.cur - 1); }
  function toggleFlag() {
    if (!exam || lockedByOther) return;
    A().flagged = !A().flagged;
    save(); renderBody(); renderTop();
  }
  function play() {
    const q = Q(), a = A();
    if (!speechOK) { toast('這台裝置沒有可用的英文語音'); return; }
    const listen = q.type === 'listening' || q.type === 'listen-spell';
    let text = null;
    if (listen) text = q.audio;
    else if (q.type === 'meaning-choice') text = q.questionText;
    else if (a.checked) { const s = data.senseById.get(q.senseId); text = (s && (s.form || (data.byId.get(data.senseToEntry.get(q.senseId)) || {}).headword)) || null; }
    if (!text) { toast('作答期間不播放這一題的發音，以免洩漏答案'); return; }
    if (listen && !a.checked && qz.playLimit && (a.plays || 0) >= qz.playLimit) { toast('已達播放次數上限'); return; }
    if (listen && !a.checked) { a.plays = (a.plays || 0) + 1; save(); }
    speech.speak(text, { accent: qz.accent, voiceURI: qz.voiceURI, rate: qz.rate });
    if (listen) renderBody();
  }
  function autoPlay() {
    const q = Q(), a = A();
    if (!qz.autoPlay || !speechOK || a.checked || a.locked) return;
    if ((q.type === 'listening' || q.type === 'listen-spell') && !(a.plays > 0) && running()) setTimeout(() => { if (!destroyed && Q() === q) play(); }, 250);
  }
  /* 「收藏這個字義」主要按鈕：與星星共用同一個收藏流程與紀錄 (favstar.toggle)；
     畫面由 favstar.sync() 就地更新，不重繪題目 (展開中的「同一詞條的其他字義」不會收合) */
  function toggleFav() {
    const q = Q();
    favstar.toggle(q.senseId, q.entryId || data.senseToEntry.get(q.senseId));
  }
  /* 收藏成功 (星星或主要按鈕) 後記入本次測驗的「新增收藏」清單；不改作答內容、計分與計時 */
  function onFavChanged(e) {
    if (destroyed || submitted || lockedByOther || !e.detail || !e.detail.senseId) return;   // 詞條星星不列入字義的新增收藏
    const sid = e.detail.senseId;
    draft.favAdded = (draft.favAdded || []).filter(x => x !== sid);
    if (e.detail.on) draft.favAdded.push(sid);
    save();
  }
  function togglePause() {
    if (submitted || lockedByOther) return;
    paused = !paused;
    if (paused) speech.stop();
    lastTick = Date.now();
    save();
    render();
  }

  /* ------------------------------ 交卷 ------------------------------ */
  const unansweredIdx = () => draft.questions.map((q, i) => (isAnswered(q, A(i)) ? -1 : i)).filter(i => i >= 0);
  const idxList = arr => arr.slice(0, 20).map(i => i + 1).join('、') + (arr.length > 20 ? '…' : '');
  /* 整份限時：確認視窗告知還剩多少時間 (視窗開著時仍照常計時，時間到照常自動交卷) */
  const timeLeftHTML = () => (draft.timing.kind === 'whole' ? `<p class="qz-time-left">${icon('clock', 'icon-sm')}<span>剩餘時間還有 <strong>${fmtClock(draft.remainingMs)}</strong>。</span></p>` : '');
  function confirmSubmit() {
    if (submitting || submitted || lockedByOther) return;
    const unanswered = unansweredIdx();
    const flagged = draft.answers.map((a, i) => (a.flagged ? i : -1)).filter(i => i >= 0);
    modal({
      title: '確定要交卷嗎？',
      html: `${timeLeftHTML()}<p>交卷後就不能再修改答案，系統會公布答案與解析。</p>
        ${unanswered.length ? `<p class="qz-warn">${icon('info', 'icon-sm')}還有 <strong>${unanswered.length}</strong> 題未作答(第 ${idxList(unanswered)} 題)，未作答會計為答錯。</p>` : '<p>所有題目都已作答。</p>'}
        ${flagged.length ? `<p>妳標記了 ${flagged.length} 題待檢查(第 ${idxList(flagged)} 題)。</p>` : ''}`,
      actions: [
        { label: unanswered.length ? '回去作答' : '再檢查一下', value: 'back' },
        { label: '確定交卷', value: 'ok', kind: 'primary' },
      ],
    }).then(v => {
      if (v === 'ok') submit('manual');
      else if (v === 'back' && unanswered.length) go(unanswered[0]);
    });
  }
  /* 頂端「交卷／結束」(提早交卷)：考試模式＝交卷確認；練習模式＝提早結束並查看結果。
     練習模式每一題都已確認答案時直接結束 (與最後一題「完成並查看結果」相同)；
     否則先確認，已選答案但還沒按「確認答案」的題目依目前的選擇計分，沒有作答的計為未作答 (答錯)。 */
  function confirmEnd() {
    if (submitting || submitted || lockedByOther) return;
    if (exam) { confirmSubmit(); return; }
    if (draft.answers.every(a => a.checked)) { submit('finish'); return; }
    const unanswered = unansweredIdx();
    modal({
      title: '提早結束這次練習？',
      html: `${timeLeftHTML()}${unanswered.length ? `<p class="qz-warn">${icon('info', 'icon-sm')}還有 <strong>${unanswered.length}</strong> 題沒有作答(第 ${idxList(unanswered)} 題)，結束後會計為未作答(答錯)。</p>` : '<p>所有題目都已作答，還沒按「確認答案」的題目會依目前的選擇計分。</p>'}`,
      actions: [{ label: '繼續練習', value: 'no' }, { label: '結束並查看結果', value: 'ok', kind: 'primary' }],
    }).then(v => { if (v === 'ok') submit('early'); });
  }

  async function submit(reason) {
    if (submitting || submitted || lockedByOther) return;
    submitting = true;
    stopTimer(); speech.stop();
    renderTop();
    const now = Date.now();
    const { graded, score } = scoreAttempt(draft.questions, draft.answers, draft.opts);
    score.durationMs = draft.activeMs || score.durationMs;
    const senseIds = new Set();
    draft.questions.forEach(q => (q.type === 'matching' ? q.pairs.forEach(p => senseIds.add(p.senseId)) : senseIds.add(q.senseId)));
    const levelAfter = {};
    senseIds.forEach(sid => { levelAfter[sid] = store.getSenseLevel(sid); });
    const attempt = {
      attemptId: draft.attemptId, v: 1, status: 'submitted', submitReason: reason,
      createdAt: draft.createdAt, startedAt: draft.startedAt, submittedAt: now,
      style: draft.style, config: draft.config, label: draft.label, timing: draft.timing, opts: draft.opts,
      questions: draft.questions,
      answers: draft.answers.map(a => ({ value: a.value ?? null, elapsedMs: Math.round(a.elapsedMs || 0), flagged: !!a.flagged, timedOut: !!a.timedOut, plays: a.plays || 0, hintUsed: !!a.hintUsed })),
      graded: graded.map(g => ({ points: g.points, correct: g.correct, outcome: g.outcome, verdict: g.verdict, note: g.note || null, autoReason: g.autoReason || null, chosenSenseId: g.chosenSenseId || null, lookAlike: !!g.lookAlike, pairs: g.pairs || null })),
      score, levelBefore: draft.levelBefore || {}, levelAfter, favAdded: draft.favAdded || [],
      generator: draft.generator, retakeOf: draft.retakeOf || null, seed: draft.seed,
      ...(Array.isArray(draft.voided) && draft.voided.length ? { voided: draft.voided } : {}),   // G0-R06：作答中停止使用、未作答而移除的題目 (不計分)
    };
    const results = resultsOf(attempt, graded);
    let r;
    try { r = await qstore.submitAttempt(attempt, results); }
    catch (e) { console.error(e); r = { ok: false, reason: 'storage' }; }
    if (r.ok || r.reason === 'already-submitted') {
      submitted = true;
      if (r.reason === 'already-submitted') toast('這份測驗已經交卷(可能是在其他分頁)，不會重複計分。');
      hooks.onSubmitted(draft.attemptId);
      return;
    }
    submitting = false;
    toast('交卷時無法儲存紀錄，請再試一次；作答內容仍保留在這台裝置。', { duration: 6000 });
    startTimer();
    render();
  }

  /* ------------------------------ 畫面 ------------------------------ */
  function answeredCount() { return draft.questions.filter((q, i) => isAnswered(q, A(i))).length; }
  function practiceScore() {
    const done = draft.answers.filter(a => a.checked);
    const pts = done.reduce((s, a) => s + (a.result ? a.result.points : 0), 0);
    return { done: done.length, pts: Math.round(pts * 100) / 100 };
  }
  function topHTML() {
    const n = draft.questions.length;
    const q = Q();
    const ps = practiceScore();
    const showClock = draft.timing.kind !== 'none' || !exam ? (draft.timing.kind !== 'none' || qz.showTimerDuringPractice) : true;
    const pct = exam ? Math.round(answeredCount() / n * 100) : Math.round(ps.done / n * 100);
    return `<div class="qz-top-row">
        <button type="button" class="btn ghost sm qz-exit" data-qz="exit" aria-label="離開測驗(進度會自動儲存)">${icon('arrow-left')}<span class="hide-sm">離開</span></button>
        <div class="qz-top-title"><span class="qz-mode-badge ${exam ? 'exam' : ''}">${exam ? '考試模式' : '練習模式'}</span><span class="qz-count">第 <strong>${draft.cur + 1}</strong> / ${n} 題</span></div>
        <div class="qz-top-stats">
          ${!exam ? `<span class="qz-stat" title="目前得分(已作答題目)">${icon('check', 'icon-sm')}<span>${ps.pts} / ${ps.done}</span></span>` : `<span class="qz-stat" title="已作答題數">${icon('check-square', 'icon-sm')}<span>${answeredCount()} / ${n}</span></span>`}
          ${showClock ? `<span class="qz-stat qz-clock" title="${draft.timing.kind === 'whole' ? '整份測驗剩餘時間' : perMs ? '本題剩餘時間' : '已作答時間'}">${icon('clock', 'icon-sm')}<span data-clock>${clockText()}</span></span>` : ''}
          <button type="button" class="btn sm qz-end" data-qz="submit-early" aria-label="${exam ? '提早交卷' : '提早結束並查看結果'}" ${submitting || lockedByOther ? 'disabled' : ''}>${icon(exam ? 'send' : 'chart', 'icon-sm')}<span>${exam ? '交卷' : '結束'}</span></button>
        </div>
        <div class="qz-top-actions">
          <button type="button" class="btn ghost sm" data-qz="nav" aria-label="題號" aria-expanded="${!!draft.navOpen}" aria-controls="qz-nav">${icon('grid')}<span class="hide-sm">題號</span></button>
          <button type="button" class="btn ghost sm" data-qz="pause" aria-label="${paused ? '繼續' : '暫停'}" aria-pressed="${paused}">${icon(paused ? 'play' : 'pause')}<span class="hide-sm">${paused ? '繼續' : '暫停'}</span></button>
          <button type="button" class="btn ghost sm hide-touch" data-qz="focus" aria-pressed="${focus}">${icon('focus')}<span class="hide-sm">專注</span></button>
          <button type="button" class="btn ghost sm hide-touch" data-qz="keys" aria-label="快捷鍵說明">${icon('keyboard')}</button>
        </div>
      </div>
      <div class="qz-progress" role="progressbar" aria-label="作答進度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>
      ${draft.navOpen ? navHTML() : ''}`;
  }
  function navHTML() {
    return `<nav class="qz-nav" id="qz-nav" aria-label="題號導覽"><div class="qz-nav-grid">${draft.questions.map((q, i) => {
      const a = A(i);
      const cls = ['qz-num'];
      if (i === draft.cur) cls.push('cur');
      if (isAnswered(q, a)) cls.push('done');
      if (a.flagged) cls.push('flag');
      if (!exam && a.checked && a.result) cls.push(a.result.correct ? 'ok' : 'bad');
      if (a.locked && !a.checked) cls.push('locked');
      const st = [isAnswered(q, a) ? '已作答' : '未作答', a.flagged ? '已標記' : '', !exam && a.checked && a.result ? (a.result.correct ? '答對' : '答錯') : ''].filter(Boolean).join('，');
      return `<button type="button" class="${cls.join(' ')}" data-go="${i}" aria-label="第 ${i + 1} 題，${st}" ${i === draft.cur ? 'aria-current="true"' : ''}>${i + 1}${a.flagged ? '<i class="qz-flag-dot" aria-hidden="true"></i>' : ''}</button>`;
    }).join('')}</div>
    <p class="qz-nav-legend"><span class="lg done"></span>已作答<span class="lg"></span>未作答${exam ? '<span class="lg flag"></span>標記待檢查' : '<span class="lg ok"></span>答對<span class="lg bad"></span>答錯'}</p></nav>`;
  }
  function bodyHTML() {
    if (lockedByOther && replaced) {
      return `<div class="card qz-locked">${icon('info')}<div><h2>其他分頁已開始新的測驗</h2><p>這份未完成的測驗已在其他分頁放棄 (不會留下成績)，這個分頁已停止作答。重新整理這一頁可以看到目前的測驗。</p>
        <button type="button" class="btn" data-qz="reload">${icon('refresh')}重新整理</button></div></div>`;
    }
    if (lockedByOther) {
      return `<div class="card qz-locked">${icon('info')}<div><h2>這份測驗已在其他分頁繼續作答</h2><p>為了避免重複計分，這個分頁已停止作答。請回到另一個分頁繼續；如果那個分頁已經關閉，可以重新整理這一頁後接手。</p>
        <button type="button" class="btn" data-qz="reload">${icon('refresh')}重新整理</button></div></div>`;
    }
    if (paused) {
      return `<div class="card qz-paused" role="status"><div class="qz-paused-icon">${icon('pause')}</div><h2>已暫停</h2><p>計時已停止，題目暫時隱藏。準備好後按「繼續作答」。</p>
        <button type="button" class="btn primary" data-qz="pause">${icon('play')}繼續作答</button></div>`;
    }
    const q = Q(), a = A();
    const def = TYPE_BY_KEY[q.type] || {};
    const mode = a.checked && !exam ? 'feedback' : 'run';
    const ctx = ctxBase();
    const fav = store.isSenseFav(q.senseId);
    const input = def.input;
    const canCheck = !exam && !a.checked && (input === 'typed' ? isAnswered(q, a) : q.type === 'matching' ? Array.isArray(a.value) && a.value.every(v => v !== null && v !== undefined) : Number.isInteger(a.value));
    const last = draft.cur === draft.questions.length - 1;
    const g = a.result;
    return `<article class="card qz-card fs-${esc(qz.cardFont)}" tabindex="-1" aria-labelledby="qz-prompt" data-type="${esc(q.type)}">
      <div class="qz-card-head">
        <span class="badge accent">${esc(def.label || q.type)}</span>
        ${sourceBadge(q)}
        ${a.flagged ? `<span class="badge qz-flag-badge">${icon('flag', 'icon-sm')}待檢查</span>` : ''}
        ${a.timedOut ? '<span class="badge">時間到</span>' : ''}
      </div>
      <h2 class="qz-prompt" id="qz-prompt">${esc(def.prompt || '')}</h2>
      <div class="qz-stem">${stemHTML(q, a, mode, ctx)}</div>
      ${optionsHTML(q, a, mode, ctx)}
      ${mode === 'feedback' ? feedbackHTML(q, a, fav) : ''}
    </article>
    <div class="qz-actions">
      <button type="button" class="btn" data-qz="prev" aria-label="上一題" ${draft.cur === 0 ? 'disabled' : ''}>${icon('arrow-left')}<span>上一題</span></button>
      ${exam ? `<button type="button" class="btn ${a.flagged ? 'on' : ''}" data-qz="flag" aria-label="${a.flagged ? '取消標記' : '標記待檢查'}" aria-pressed="${!!a.flagged}">${icon('flag')}<span>${a.flagged ? '取消標記' : '標記待檢查'}</span></button>` : ''}
      ${q.type === 'meaning-choice' && speechOK ? `<button type="button" class="btn" data-qz="play" aria-label="播放英文發音">${icon('sound')}<span class="hide-sm">發音</span></button>` : ''}
      <span class="qz-actions-spacer"></span>
      ${!exam && !a.checked ? `<button type="button" class="btn primary" data-qz="check" ${canCheck ? '' : 'disabled'}>${icon('check')}確認答案</button>` : ''}
      ${!exam && a.checked ? `<button type="button" class="btn primary" data-qz="next">${last && draft.answers.every(x => x.checked) ? `${icon('chart')}完成並查看結果` : `下一題${icon('arrow-right')}`}</button>` : ''}
      ${exam ? `<button type="button" class="btn ${last ? '' : 'primary'}" data-qz="next" ${last ? 'disabled' : ''}>下一題${icon('arrow-right')}</button>
        ${last ? `<button type="button" class="btn primary" data-qz="submit" ${submitting ? 'disabled' : ''}>${icon('send')}交卷</button>` : ''}` : ''}
    </div>
    ${!exam ? (g ? '' : '<p class="qz-foot-note">練習模式：作答後立即公布答案與解析。隨時可按上方「結束」提早查看結果。</p>') : `<p class="qz-foot-note">考試模式：交卷後才公布答案與解析，作答期間不提供答案、解析或會洩漏答案的發音。隨時可按上方「交卷」提早交卷。</p>`}`;
  }
  function feedbackHTML(q, a, fav) {
    const g = a.result || {};
    const head = a.timedOut && g.outcome === 'unanswered' ? '時間到，這題沒有作答' : g.correct ? '答對了' : g.outcome === 'unanswered' ? '這題沒有作答' : q.type === 'matching' ? `配對對了 ${g.okCount || 0} / 4 組` : '答錯了';
    return `<section class="qz-feedback ${g.correct ? 'ok' : 'bad'}" aria-live="polite">
      <div class="qz-fb-head">${icon(g.correct ? 'check' : 'info')}<strong>${esc(head)}</strong>${!g.correct && q.type !== 'matching' && TYPE_BY_KEY[q.type].input === 'choice' ? `<span>正確答案是 <strong>${LETTERS[q.correctIndex]}</strong></span>` : ''}</div>
      ${explainHTML(q, a, ctxBase())}
      <div class="qz-fb-actions">
        ${q.type !== 'matching' ? `<button type="button" class="btn sm ${fav ? 'on' : ''}" data-qz="fav" data-fav-main="${esc(q.senseId)}" aria-pressed="${fav}">${favstar.mainLabelHTML(fav)}</button>` : ''}
        ${speechOK && q.type !== 'matching' ? `<button type="button" class="btn sm" data-qz="play">${icon('sound')}單字發音</button><button type="button" class="btn sm" data-qz="play-ex">${icon('sound')}例句發音</button>` : ''}
      </div>
    </section>`;
  }
  function renderTop() { const el = root.querySelector('.qz-top'); if (el) el.innerHTML = topHTML(); }
  /*
    捲動保留區：作答頁頂端固定的作答列、手機底部固定的按鈕列 (含導覽列) 會蓋住捲到下面的內容。
    以 scroll-padding 告訴瀏覽器這兩塊不算可見範圍，答題後捲到回饋、鍵盤移動焦點時，回饋、選項及旁邊的收藏星星
    就不會停在固定列底下 (原本最上面選項的星星常停在返回／暫停按鈕底下，只露出一小截)。離開作答頁時移除。
  */
  function syncScrollPad() {
    const de = document.documentElement;
    if (destroyed) { de.style.scrollPaddingTop = ''; de.style.scrollPaddingBottom = ''; return; }
    const top = root.querySelector('.qz-top'), act = root.querySelector('.qz-actions');
    const sticky = el => el && getComputedStyle(el).position === 'sticky';
    const t = sticky(top) ? Math.ceil(top.getBoundingClientRect().height) + 8 : 0;
    const b = sticky(act) ? Math.ceil(act.getBoundingClientRect().height + (parseFloat(getComputedStyle(act).bottom) || 0)) + 8 : 0;
    de.style.scrollPaddingTop = t ? `${t}px` : '';
    de.style.scrollPaddingBottom = b ? `${b}px` : '';
  }
  function renderBody() {
    const el = root.querySelector('.qz-body');
    if (!el) return;
    const active = document.activeElement;
    const wasInput = active && active.id === 'qz-input';
    el.innerHTML = bodyHTML();
    const inp = el.querySelector('#qz-input');
    if (inp && (wasInput || !matchMedia('(hover: none)').matches)) { inp.focus({ preventScroll: true }); const v = inp.value; inp.setSelectionRange(v.length, v.length); }
    syncScrollPad();
  }
  function render() {
    document.body.classList.toggle('qz-focus', focus);
    document.body.classList.toggle('qz-running', true);
    /* Phase 5.2 (V01)：作答頁補讀屏用的頁面標題 (每頁唯一 h1；畫面不變) */
    root.innerHTML = `<div class="view qz-run${reducedMotion() ? ' reduce' : ''}">
      <h1 class="sr-only">自我測驗作答(${draft.style === 'exam' ? '考試' : '練習'}模式)</h1>
      <header class="qz-top">${topHTML()}</header>
      <div class="qz-body">${bodyHTML()}</div>
    </div>`;
    syncScrollPad();
    const inp = root.querySelector('#qz-input');
    if (inp && !matchMedia('(hover: none)').matches) inp.focus({ preventScroll: true });
  }

  /* ------------------------------ 事件 ------------------------------ */
  function onClick(e) {
    const t = e.target;
    if (t.closest('[data-fav-sid], [data-fav-entry]')) return; // 星星只負責收藏 (favstar.js 已在捕捉階段處理)，不選取、不作答
    const opt = t.closest('[data-opt]');
    if (opt && !opt.getAttribute('aria-disabled')) { choose(Number(opt.dataset.opt)); return; }
    const mw = t.closest('[data-mw]');
    if (mw && !mw.getAttribute('aria-disabled')) { matchWord(Number(mw.dataset.mw)); return; }
    const mm = t.closest('[data-mm]');
    if (mm && !mm.getAttribute('aria-disabled')) { matchMeaning(Number(mm.dataset.mm)); return; }
    const goB = t.closest('[data-go]');
    if (goB) { go(Number(goB.dataset.go)); return; }
    const b = t.closest('[data-qz]');
    if (!b || b.disabled) return;
    const act = b.dataset.qz;
    if (act === 'check') check();
    else if (act === 'next') next();
    else if (act === 'prev') prev();
    else if (act === 'flag') toggleFlag();
    else if (act === 'submit') confirmSubmit();
    else if (act === 'submit-early') confirmEnd();
    else if (act === 'play') play();
    else if (act === 'play-ex') { const s = data.senseById.get(Q().senseId); if (s && s.example && s.example.en) speech.speak(s.example.en, { accent: qz.accent, voiceURI: qz.voiceURI, rate: qz.rate }); else toast('這個字義沒有例句'); }
    else if (act === 'fav') toggleFav();
    else if (act === 'hint') { A().hintUsed = true; save(); renderBody(); }
    else if (act === 'nav') { draft.navOpen = !draft.navOpen; save(); renderTop(); }
    else if (act === 'pause') togglePause();
    else if (act === 'focus') { focus = !focus; document.body.classList.toggle('qz-focus', focus); save(); renderTop(); }
    else if (act === 'keys') showKeys();
    else if (act === 'exit') exit();
    else if (act === 'reload') location.reload();
  }
  function onInput(e) { if (e.target.id === 'qz-input') setTyped(e.target.value); }
  function onKey(e) {
    if (destroyed || document.querySelector('.modal-wrap')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const inInput = e.target && e.target.id === 'qz-input';
    const k = e.key;
    if (k === 'Escape') { if (focus) { focus = false; document.body.classList.remove('qz-focus'); save(); renderTop(); } return; }
    if (lockedByOther) return;
    if (inInput) {
      if (k === 'Enter') { e.preventDefault(); setTyped(e.target.value); if (!exam && !A().checked) check(); else next(); }
      return;
    }
    if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
    if (k === '?') { e.preventDefault(); showKeys(); return; }
    if (k === ' ') { e.preventDefault(); togglePause(); return; }
    if (paused) return;
    const q = Q();
    const up = k.toUpperCase();
    if (q.type === 'matching') {
      if (/^[1-4]$/.test(k)) { e.preventDefault(); matchWord(leftOrderOf(q)[Number(k) - 1]); return; }
      if (/^[A-D]$/.test(up) && k.length === 1) { e.preventDefault(); matchMeaning(LETTERS.indexOf(up)); return; }
    } else if ((TYPE_BY_KEY[q.type] || {}).input === 'choice') {
      if (/^[1-4]$/.test(k)) { e.preventDefault(); choose(Number(k) - 1); return; }
      if (/^[A-D]$/.test(up) && k.length === 1) { e.preventDefault(); choose(LETTERS.indexOf(up)); return; }
    }
    if (k === 'Enter') {
      if (e.target && e.target.closest && e.target.closest('button,a,summary')) return;
      e.preventDefault();
      if (!exam && !A().checked) check(); else next();
      return;
    }
    if (k === 'ArrowRight') { e.preventDefault(); if (draft.cur < draft.questions.length - 1) go(draft.cur + 1); return; }
    if (k === 'ArrowLeft') { e.preventDefault(); prev(); return; }
    if (up === 'F' && k.length === 1) { e.preventDefault(); toggleFlag(); return; }
    if (up === 'P' && k.length === 1) { e.preventDefault(); play(); return; }
  }
  function showKeys() {
    modal({ title: '測驗快捷鍵', html: `<dl class="kv keys fc-keys">${QUIZ_SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl>`, actions: [{ label: '知道了', value: 'ok', kind: 'primary' }] });
  }
  function exit() {
    save(true); qstore.flushDraft();
    toast('進度已儲存，之後可以從「自我測驗」繼續作答。');
    hooks.onExit();
  }
  function onVis() {
    lastTick = Date.now();
    if (document.visibilityState === 'hidden') { save(); qstore.flushDraft(); speech.stop(); }
  }
  function onPageHide() { if (!submitted && !lockedByOther) { save(); qstore.flushDraft(); qstore.release(); } }
  const offStore = qstore.subscribe(evt => {
    if (evt.type === 'draft-external' && !submitted) {
      const d = qstore.peekDraft();
      if (!d || d.attemptId !== draft.attemptId) {
        // 草稿被其他分頁交卷或放棄；Phase 5.4C Final Hardening (F54C-02)：或其他分頁經學生同意放棄這一份後開始了新的測驗
        // (槽內已是另一份) → 這個分頁也停止作答，不再把舊測驗寫回而覆蓋新的測驗
        const at = qstore.getAttempt(draft.attemptId);
        if (!lockedByOther) { lockedByOther = true; replaced = !!d; stopTimer(); speech.stop(); render(); if (at) hooks.onSubmitted(draft.attemptId); }
      } else if (d.owner && d.owner !== qstore.TAB_ID && (d.rev || 0) > (draft.rev || 0)) takeoverDetected();
    }
    if (evt.type === 'external' && evt.reason === 'submit' && qstore.getAttempt(draft.attemptId) && !submitted) {
      submitted = true; stopTimer(); toast('這份測驗已在其他分頁交卷。'); hooks.onSubmitted(draft.attemptId);
    }
  });

  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  document.addEventListener('keydown', onKey);
  document.addEventListener(favstar.EVENT, onFavChanged);
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('resize', syncScrollPad);

  save(true);
  render();
  if (hooks.autoSubmit) { submit(hooks.autoSubmit); }   // G0-R06：剩餘題目都已停止使用且其餘都已作答 → 正常交卷
  else { startTimer(); autoPlay(); }

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (!submitted && !lockedByOther) { save(); qstore.flushDraft(); qstore.release(); }
      stopTimer(); speech.stop();
      offStore();
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener(favstar.EVENT, onFavChanged);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('resize', syncScrollPad);
      document.body.classList.remove('qz-focus', 'qz-running');
      syncScrollPad();
    },
    get draft() { return draft; },
    submitNow: () => submit('manual'),
    get submitted() { return submitted; },
  };
}

/* 建立新的作答草稿(開始測驗) */
export function newDraft({ questions, config, style, timing, label, generator, seed, retakeOf }) {
  const qz = getQz();
  const now = Date.now();
  const levelBefore = {};
  questions.forEach(q => (q.type === 'matching' ? q.pairs.forEach(p => { levelBefore[p.senseId] = store.getSenseLevel(p.senseId); }) : (levelBefore[q.senseId] = store.getSenseLevel(q.senseId))));
  return {
    attemptId: qstore.newId('QA'), v: 1, createdAt: now, startedAt: now, updatedAt: now, rev: 0,
    config, style, label, generator, seed, retakeOf: retakeOf || null,
    timing: { kind: timing.kind, perSec: timing.perSec || null, wholeSec: timing.wholeSec || null },
    remainingMs: timing.kind === 'whole' ? timing.wholeSec * 1000 : null,
    activeMs: 0,
    opts: { caseSensitive: qz.caseSensitive, allowVariants: qz.allowVariants },
    questions, answers: questions.map(() => ({ value: null, elapsedMs: 0 })), cur: 0,
    levelBefore, favAdded: [], paused: false, navOpen: false,
  };
}
export { fmtNum };
