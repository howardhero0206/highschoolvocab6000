/* ==========================================================================
   Phase 5 自我測驗：題目內容 HTML(作答中、練習回饋、結果檢討共用)
   mode：'run'(作答中，不顯示答案與解析)｜'feedback'(練習模式已作答)｜'review'(交卷後檢討、完整試卷)
   ========================================================================== */
import { esc, icon } from '../ui.js';
import { TYPE_BY_KEY } from './types.js';
import { VERDICT_LABEL, diffChars } from './answer.js';
import { LETTERS, markSpans, blankHTML, hintHTML, optionDetail, senseInfo, relatedSenses, lexiconGlossOf, optionEntryId, entryGlossText } from './qview.js';
import { leftOrderOf } from './matching.js';
import { starHTML, entryStarHTML, isValidSense } from '../favstar.js';

const inputOf = q => (TYPE_BY_KEY[q.type] || {}).input;

/*
  個別字義星星收藏 (沿用 GSAT Vocabulary Lab v8.2.3)：只在答案公布後 (mode 不是 'run') 且呼叫端開啟 ctx.favStars 時顯示；
  只使用題目資料中明確記錄的 senseId (選項 senseId、配對 pairs[].senseId、同詞條字義)，且必須存在於字庫。
  作答中 (練習模式作答前、考試模式交卷前) 完全不輸出星星，避免收藏狀態或字義說明洩漏答案。
*/
const starsOn = (mode, ctx) => mode !== 'run' && !!(ctx && ctx.favStars && ctx.data);
function senseLabel(data, sid) {
  const si = senseInfo(data, sid);
  return si ? `${si.word}(${si.pos || '—'})${si.gloss}` : sid;
}
function senseStar(ctx, sid, cls = '') {
  return isValidSense(ctx.data, sid) ? starHTML(ctx.data, sid, senseLabel(ctx.data, sid), cls) : '';
}
/* 誘答沒有記錄字義、但拼字與官方詞條完全相同：收藏整個詞條 (見 qview.optionEntryId) */
function entryStar(ctx, eid, word, cls = '') {
  const e = ctx.data.byId.get(eid);
  return e ? entryStarHTML(ctx.data, eid, `${e.headword} ${entryGlossText(ctx.data, eid, 2, word)}`, cls) : '';
}

/* 題幹(不含選項) */
export function stemHTML(q, ans, mode, ctx) {
  const reveal = mode !== 'run';
  const g = ans && ans.result;
  switch (q.type) {
    case 'meaning-choice':
      return `<div class="qz-word" lang="en">${esc(q.questionText)}${q.partOfSpeech ? ` <span class="qz-pos">${esc(q.partOfSpeech)}</span>` : ''}</div>
        ${q.context && q.context.sentence ? `<p class="qz-sent" lang="en">${markSpans(q.context.sentence, q.context.spans)}</p>${reveal && q.translation ? `<p class="qz-trans">${esc(q.translation)}</p>` : ''}` : ''}`;
    case 'word-choice':
      return `<div class="qz-zh">${esc(q.questionText)}</div>`;
    case 'spelling':
      return `<div class="qz-zh">${esc(q.questionText)}</div>${mode === 'run' ? hintHTML(q) : ''}`;
    case 'listen-spell':
      return `${audioHTML(q, ans, mode, ctx)}<div class="qz-zh sub">${esc(q.questionText)}</div>${mode === 'run' ? hintHTML(q) : ''}`;
    case 'listening':
      return `${audioHTML(q, ans, mode, ctx)}${reveal ? `<div class="qz-word sm" lang="en">${esc(q.audio || '')}${q.partOfSpeech ? ` <span class="qz-pos">${esc(q.partOfSpeech)}</span>` : ''}</div>` : ''}`;
    case 'cloze-choice': case 'preposition': case 'gsat-mock': {
      const fill = reveal ? q.correctAnswer : (Number.isInteger(ans && ans.value) && q.options[ans.value] ? null : null);
      const showTrans = reveal || (ans && ans.hintUsed);
      return `<p class="qz-sent big" lang="en">${blankHTML(q.questionText, fill, reveal ? (g ? g.correct : null) : null)}</p>
        ${q.type === 'preposition' && q.phraseBlank ? `<p class="qz-phrase">片語：<span lang="en">${esc(q.phraseBlank)}</span></p>` : ''}
        ${q.translation ? (showTrans ? `<p class="qz-trans">${esc(q.translation)}</p>` : (q.type === 'cloze-choice' ? `<button type="button" class="link-btn qz-trans-btn" data-qz="hint">${icon('eye', 'icon-sm')}顯示中文翻譯提示</button>` : '')) : ''}`;
    }
    case 'cloze-typing':
      return `<p class="qz-sent big" lang="en">${blankHTML(q.questionText, reveal ? q.correctAnswer : null, reveal ? (g ? g.correct : null) : null)}</p>
        ${q.translation ? `<p class="qz-trans">${esc(q.translation)}</p>` : ''}${mode === 'run' ? hintHTML(q) : ''}`;
    case 'pos-choice': case 'polysemy': case 'rare-sense':
      return `<p class="qz-sent big" lang="en">${markSpans(q.questionText, q.spans)}</p>${reveal && q.translation ? `<p class="qz-trans">${esc(q.translation)}</p>` : ''}`;
    case 'matching':
      return '';
    default:
      return `<p class="qz-sent">${esc(q.questionText || '')}</p>`;
  }
}

function audioHTML(q, ans, mode, ctx) {
  const plays = (ans && ans.plays) || 0;
  const limit = ctx && ctx.playLimit ? ctx.playLimit : 0;
  const left = limit ? Math.max(0, limit - plays) : null;
  if (ctx && !ctx.speechOK) return `<p class="qz-nospeech">${icon('info', 'icon-sm')}這台裝置目前沒有可用的英文語音，無法播放這一題。妳可以先跳過，或在設定中確認語音。</p>`;
  const dis = mode === 'run' && left === 0;
  return `<div class="qz-audio"><button type="button" class="btn primary qz-play" data-qz="play" ${dis ? 'disabled' : ''} aria-label="播放英文發音">${icon('sound')}${plays ? '重播' : '播放'}發音</button>
    <span class="qz-audio-note">${limit ? (left ? `還可以播放 ${left} 次` : '已達播放次數上限') : '可重複播放'}</span></div>`;
}

/* 選項 */
export function optionsHTML(q, ans, mode, ctx) {
  const input = inputOf(q);
  if (q.type === 'matching') return matchingHTML(q, ans, mode, ctx);
  if (input === 'typed') return typedHTML(q, ans, mode, ctx);
  const reveal = mode !== 'run';
  const chosen = ans && Number.isInteger(ans.value) ? ans.value : null;
  // 答案公布後：沒有字義 ID 的英文誘答對應官方詞條 (顯示字庫字義、詞條星星)；作答中不計算、不輸出
  const eids = reveal && ctx && ctx.data ? q.options.map(o => optionEntryId(ctx.data, q, o)) : q.options.map(() => null);
  const stars = starsOn(mode, ctx) && q.options.some((o, i) => isValidSense(ctx.data, o.senseId) || eids[i]);
  return `<div class="qz-options${stars ? ' has-stars' : ''}" role="radiogroup" aria-label="選項">${q.options.map((o, i) => {
    const isCorrect = i === q.correctIndex;
    const cls = ['qz-opt'];
    if (chosen === i) cls.push('sel');
    if (reveal && isCorrect) cls.push('correct');
    if (reveal && chosen === i && !isCorrect) cls.push('wrong');
    const detail = reveal && ctx && ctx.data ? optionDetail(ctx.data, q, o) : '';
    const eg = !detail && eids[i] ? entryGlossText(ctx.data, eids[i], 3, o.text) : '';
    const lex = reveal && !eg && !o.senseId && q.type === 'gsat-mock' && ctx && ctx.lookups ? lexiconGlossOf(ctx.data, o.text, ctx.lookups) : null;
    const lang = /[A-Za-z]/.test(o.text) && !/[一-鿿]/.test(o.text) ? ' lang="en"' : '';
    const btn = `<button type="button" class="${cls.join(' ')}" role="radio" aria-checked="${chosen === i}" data-opt="${i}" ${reveal ? 'aria-disabled="true"' : ''}>
      <span class="qz-letter-badge" aria-hidden="true">${LETTERS[i]}</span>
      <span class="qz-opt-text"><span class="t"${lang}>${esc(o.text)}</span>${detail ? `<span class="d">${esc(detail)}</span>` : ''}${eg ? `<span class="d qz-entry-gloss">${esc(eg)}</span>` : ''}${reveal && o.rationaleZh && !isCorrect ? `<span class="d">${esc(o.rationaleZh)}</span>` : lex ? `<span class="d">字庫字義：${esc(lex)}</span>` : ''}</span>
      ${reveal && isCorrect ? `<span class="qz-mark ok" aria-label="正確答案">${icon('check')}</span>` : ''}
      ${reveal && chosen === i && !isCorrect ? `<span class="qz-mark bad" aria-label="妳的答案">${icon('x')}</span>` : ''}
    </button>`;
    // 星星與選項是兩個並列的按鈕 (不巢狀)；有字義 ID 收藏字義，對應到官方詞條的誘答收藏整個詞條，其他不顯示星星
    if (!stars) return btn;
    const star = isValidSense(ctx.data, o.senseId) ? senseStar(ctx, o.senseId, 'qz-opt-star') : eids[i] ? entryStar(ctx, eids[i], o.text, 'qz-opt-star') : '';
    return `<div class="qz-opt-wrap">${btn}${star}</div>`;
  }).join('')}</div>`;
}

function typedHTML(q, ans, mode, ctx) {
  const v = ans && typeof ans.value === 'string' ? ans.value : '';
  if (mode === 'run') {
    return `<div class="qz-typed"><label class="sr-only" for="qz-input">輸入答案</label>
      <input id="qz-input" class="qz-input" type="text" lang="en" inputmode="latin" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="60" value="${esc(v)}" placeholder="在這裡輸入英文" data-qz="input"></div>`;
  }
  const g = ans && ans.result;
  const verdict = g ? g.verdict : 'empty';
  // 只有「接近正確」的答案(拼錯幾個字母、詞形、連字號、英美拼法、大小寫)才顯示字母差異；完全不同的答案顯示差異沒有意義
  const close = ['spelling', 'hyphen', 'wrong-form', 'variant-off', 'case', 'homophone'].includes(verdict);
  const diff = g && !g.correct && v && close ? diffChars(v.trim().toLowerCase(), String(q.correctAnswer).toLowerCase()) : null;
  return `<div class="qz-typed-result">
    <div class="qz-kv"><span class="k">妳的答案</span><span class="v ${g && g.correct ? 'ok' : 'bad'}" lang="en">${v ? esc(v) : '(未作答)'}</span><span class="badge ${g && g.correct ? 'accent' : ''}">${esc(VERDICT_LABEL[verdict] || '')}</span></div>
    <div class="qz-kv"><span class="k">正確答案</span><span class="v ok" lang="en">${esc(q.correctAnswer)}</span></div>
    ${diff ? `<div class="qz-kv"><span class="k">差異</span><span class="v qz-diff" lang="en" aria-label="字母差異">${diff.map(d => d.op === 'same' ? esc(d.a) : d.op === 'del' ? `<del>${esc(d.a)}</del>` : d.op === 'ins' ? `<ins>${esc(d.b)}</ins>` : `<del>${esc(d.a)}</del><ins>${esc(d.b)}</ins>`).join('')}</span></div>` : ''}
    ${g && g.note ? `<p class="qz-note">${esc(g.note)}</p>` : ''}
  </div>`;
}

function matchingHTML(q, ans, mode, ctx) {
  const val = ans && Array.isArray(ans.value) ? ans.value : [null, null, null, null];
  const reveal = mode !== 'run';
  const sel = ctx && Number.isInteger(ctx.matchSel) ? ctx.matchSel : null;
  const slotOf = pi => q.meaningOrder.indexOf(pi); // 第 pi 組中文在右欄的位置
  const left = leftOrderOf(q);                      // Phase 5.1b：左欄 (英文) 獨立重排；作答值仍以 canonical 組序保存
  const posOf = i => left.indexOf(i);
  const g = ans && ans.result;
  return `<div class="qz-match" role="group" aria-label="配對題">
    <div class="qz-match-col" aria-label="英文字詞">${left.map((i, k) => {
      const p = q.pairs[i];
      const assigned = val[i];
      const ok = reveal && g && g.pairs ? g.pairs[i].ok : null;
      return `<button type="button" class="qz-mw${sel === i ? ' sel' : ''}${assigned !== null && assigned !== undefined ? ' done' : ''}${ok === true ? ' correct' : ok === false ? ' wrong' : ''}" data-mw="${i}" aria-pressed="${sel === i}" ${reveal ? 'aria-disabled="true"' : ''}>
        <span class="qz-letter-badge" aria-hidden="true">${k + 1}</span><span class="t" lang="en">${esc(p.word)}</span>
        <span class="qz-mtag">${assigned !== null && assigned !== undefined ? `→ ${LETTERS[slotOf(assigned)]}` : ''}</span></button>`;
    }).join('')}</div>
    <div class="qz-match-col" aria-label="中文字義">${q.meaningOrder.map((pi, j) => {
      const who = val.findIndex(v => v === pi);
      return `<button type="button" class="qz-mm${who >= 0 ? ' done' : ''}" data-mm="${j}" ${reveal ? 'aria-disabled="true"' : ''}>
        <span class="qz-letter-badge" aria-hidden="true">${LETTERS[j]}</span><span class="t">${esc(q.pairs[pi].meaning)}</span>
        <span class="qz-mtag">${who >= 0 ? `← ${posOf(who) + 1}` : ''}</span></button>`;
    }).join('')}</div>
    ${reveal ? `<div class="qz-match-key"><div class="fc-label">正確配對</div><ul>${left.map(i => [q.pairs[i], i]).map(([p, i]) => {
      const text = `<span lang="en">${esc(p.word)}</span>(${esc(p.pos || '')})＝ ${esc(p.meaning)}${g && g.pairs && !g.pairs[i].ok ? `<span class="muted">　妳的配對：${val[i] !== null && val[i] !== undefined ? esc(q.pairs[val[i]].meaning) : '未配對'}</span>` : ''}`;
      const star = starsOn(mode, ctx) ? senseStar(ctx, p.senseId) : '';
      return `<li class="${g && g.pairs && g.pairs[i].ok ? 'ok' : 'bad'}${star ? ' has-star' : ''}">${star ? `<div class="qz-star-row"><span class="qz-star-text">${text}</span>${star}</div>` : text}</li>`;
    }).join('')}</ul></div>` : ''}
  </div>`;
}

/* 解析區(練習回饋、結果檢討)：判斷依據、例句與翻譯、學測來源、相關字義 */
export function explainHTML(q, ans, ctx, opts = {}) {
  const data = ctx.data;
  const g = ans && ans.result;
  const si = q.type !== 'matching' ? senseInfo(data, q.senseId) : null;
  const parts = [];
  if (q.explanation) parts.push(`<div class="qz-exp-sec"><div class="qz-exp-h">判斷依據</div><p>${esc(q.explanation)}</p></div>`);
  if (g && !g.correct && g.chosenSenseId && g.chosenSenseId !== q.senseId) {
    const ci = senseInfo(data, g.chosenSenseId);
    if (ci) parts.push(`<div class="qz-exp-sec"><div class="qz-exp-h">妳選的選項</div><p><span lang="en">${esc(ci.word)}</span>(${esc(ci.pos || '—')})${esc(ci.gloss)}${g.autoReason === 'polysemy' ? '，這是同一個字的其他字義。' : ''}${g.lookAlike ? '，拼法和正確答案相近。' : ''}</p></div>`);
  }
  if (si) {
    const ex = si.example;
    const showEx = ex && ex.en && !(q.context && q.context.sentence) && !(q.type === 'cloze-choice' || q.type === 'cloze-typing' || q.type === 'pos-choice' || q.type === 'polysemy' || q.type === 'rare-sense' || q.type === 'preposition');
    parts.push(`<div class="qz-exp-sec"><div class="qz-exp-h">字庫字義</div>
      <p><strong lang="en">${esc(si.word)}</strong>　${esc(si.text)}　<span class="badge">${esc(si.kindLabel)}</span></p>
      ${showEx ? `<p class="qz-ex" lang="en">${esc(ex.en)}</p>${ex.zh ? `<p class="qz-ex-zh">${esc(ex.zh)}</p>` : ''}` : ''}
      ${si.source ? `<p class="qz-src-line">官方級別：${esc(si.source)}</p>` : ''}</div>`);
    if (opts.related !== false) {
      const rel = relatedSenses(data, q.senseId);
      if (rel.length) parts.push(`<details class="qz-related"><summary>查看同一詞條的其他字義(${rel.length})</summary><ul>${rel.map(r => {
        const text = `<span class="badge ${r.kind === 'original' ? 'accent' : ''}">${esc(r.kindLabel)}</span> <span lang="en">${esc(r.word)}</span>　${esc(r.text)}${r.year ? `<span class="muted">(${r.year})</span>` : ''}`;
        const star = ctx.favStars ? senseStar(ctx, r.senseId) : '';
        return `<li${star ? ' class="has-star"' : ''}>${star ? `<div class="qz-star-row"><span class="qz-star-text">${text}</span>${star}</div>` : text}</li>`;
      }).join('')}</ul></details>`);
    }
  }
  if (q.type === 'gsat-mock') parts.push(`<p class="qz-src-line">本題為另行撰寫的學測詞彙模擬題，不是學測原題${q.difficulty ? `；目標難度 ${esc(q.difficulty)} 為命題者預估，非官方 CEFR 分級` : ''}。</p>`);
  else if (q.source === 'lexicon-auto' || q.source === 'example-auto') parts.push(`<p class="qz-src-line">本題為依字庫${q.source === 'example-auto' ? '例句' : '字義'}自動產生的練習題，不是學測原題。</p>`);
  else if (q.source === 'curated') parts.push('<p class="qz-src-line">本題為依字庫例句修訂、經教師審查的練習題，不是學測原題。</p>');
  return `<div class="qz-explain">${parts.join('')}</div>`;
}
