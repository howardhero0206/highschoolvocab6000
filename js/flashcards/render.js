/* ==========================================================================
   單字卡卡面(Phase 3)：依模式產生正面與背面的 HTML。
   字庫文字一律原樣顯示(只做 HTML 跳脫)；「中翻英」正面會把答案字詞以底線遮住，不改寫其他內容。
   ========================================================================== */
import { esc, icon } from '../ui.js';
import { splitPos, KIND_LABELS } from '../data.js';
import { LEVELS } from '../levels.js';
import { verbForms, nounForms, adjForms } from './cloze.js';
import { targetOf } from './deck.js';

export const RATING_UI = [
  { key: 'again', label: '不會', key2: '←', cls: 'again' },
  { key: 'hard', label: '不確定', key2: '↑', cls: 'hard' },
  { key: 'good', label: '會', key2: '→', cls: 'good' },
];
export const SENSE_RATINGS = [
  { key: 'again', label: '不會' },
  { key: 'hard', label: '不確定' },
  { key: 'good', label: '會' },
  { key: 'mastered', label: '已熟練' },
];

/* ------------------------------ 卡片資料 ------------------------------ */
export function cardModel(card, data) {
  const e = data.byId.get(card.e);
  if (!e) return null;
  const senses = card.s.map(id => data.senseById.get(id)).filter(Boolean);
  if (!senses.length) return null;
  const single = card.u === 's';
  return {
    e, senses, single,
    target: single ? [...new Set(senses.map(s => targetOf(e, s)))].join(' / ') : e.headword,
    clozeSense: card.x ? data.senseById.get(card.x) || null : null,
  };
}

/* 背面要呈現(也就是會被評價)的字義：熟字僻義隱藏時，只列一般字義(可個別展開) */
export function visibleSenses(card, model, fc, extOpen) {
  const list = model.senses.slice();
  // 一般字義模式：只評價一般字義；其他字義展開後只供查看(view)，不評價、不改變熟悉度(Howard 2026-12-11 確認)
  if (card.m === 'original') {
    const orig = list.filter(s => s.kind === 'original');
    const others = list.filter(s => s.kind !== 'original');
    if (orig.length) return { shown: orig, hidden: extOpen ? [] : others, view: extOpen ? others : [] };
  }
  if (model.single || fc.showExtended || extOpen) return { shown: list, hidden: [], view: [] };
  const orig = list.filter(s => s.kind === 'original');
  if (!orig.length) return { shown: list, hidden: [], view: [] };
  return { shown: orig, hidden: list.filter(s => s.kind !== 'original'), view: [] };
}

export function srcText(s) {
  const src = s && s._ && s._.source;
  if (!src) return '';
  return `${src.year} 學測・${src.part ? src.part.label : ''}・${src.src}${src.origin === 'passage' ? '(題幹／文章)' : ''}`;
}

/* ------------------------------ 中翻英遮罩 ------------------------------ */
const allForms = w => new Set([...verbForms(w), ...nounForms(w), ...adjForms(w)]);
function prefixLen(a, b) { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; }
function maskTokens(targets) {
  const toks = new Map();
  targets.forEach(t => String(t || '').toLowerCase().replace(/’/g, "'").split(/[\s–]+/).forEach(w => {
    w = w.replace(/^[^a-z]+|[^a-z']+$/g, '');
    if (w.length >= 2 && !toks.has(w)) toks.set(w, allForms(w));
  }));
  return toks;
}
function shouldMask(word, toks) {
  const w = word.toLowerCase().replace(/’/g, "'");
  for (const [t, forms] of toks) {
    if (w === t || forms.has(w)) return true;
    if (t.length <= 3 || w.length <= 3) continue;
    const p = prefixLen(w, t);
    if (p >= 5 && p >= Math.min(w.length, t.length) - 3) return true;
  }
  return false;
}
/* 回傳 HTML：答案相關的英文字以「＿＿＿」取代，其餘文字原樣(已跳脫) */
export function maskedHTML(text, targets) {
  const toks = maskTokens(targets);
  const src = String(text || '');
  let out = '', i = 0, n = 0;
  const re = /[A-Za-z][A-Za-z'’]*/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (!shouldMask(m[0], toks)) continue;
    out += esc(src.slice(i, m.index)) + '<span class="fc-mask" aria-label="(隱藏的英文)">＿＿＿</span>';
    i = m.index + m[0].length;
    n++;
  }
  return { html: out + esc(src.slice(i)), masked: n };
}

/* ------------------------------ 共用片段 ------------------------------ */
/* 學測年度 (只標學年度，不標題型)。詞條＝出現在哪幾個學年度的學測；字義＝經人工確認為考題用字義的學年度。
   沒有對照資料 (或未出現) 時不顯示。與字庫的「學測」標籤相同 */
function gsatEntryChip(e) {
  const ys = (e && e._ && e._.years) || [];
  return ys.length ? `<span class="gsat-badge fc-gsat" title="這個單字出現在 ${ys.join('、')} 學年度學測">學測 ${esc(ys.join('・'))}</span>` : '';
}
function gsatSenseChip(s) {
  const ys = (s && s._ && s._.gsatYears) || [];
  return ys.length ? `<span class="sense-gsat fc-sense-gsat" title="這個字義是 ${ys.join('、')} 學年度學測考題用的字義 (經人工確認)">學測 ${esc(ys.join('・'))}</span>` : '';
}
function frontGsat(model, fc) { return fc.frontGsat ? gsatEntryChip(model.e) : ''; }
function kindChip(s) {
  const orig = s.kind === 'original';
  return `<span class="fc-kind${orig ? ' orig' : ''}">${esc(s.slotLabel || KIND_LABELS[s.kind] || '')}</span>`;
}
function posOf(model) {
  if (model.single) return model.senses[0].posRaw || '';
  const ps = model.e.pos || [];
  return ps.length ? ps.map(p => p + '.').join(' ') : '';
}
function fromLine(model) {
  if (!model.single || model.target === model.e.headword) return '';
  return `<div class="fc-from">出自詞條 <span lang="en">${esc(model.e.headword)}</span></div>`;
}
function speakBtn(label, act = 'speak', extra = '', cls = 'fc-speak') {
  return `<button type="button" class="icon-btn ${cls}" data-fc="${act}" ${extra} aria-label="${esc(label)}" title="${esc(label)}(P)">${icon('sound')}</button>`;
}
function levelTag(level) {
  const l = LEVELS[level] || LEVELS[0];
  return `<span class="fc-sense-lv" title="目前的熟悉度"><span class="lv-dot lv-${l.value}"></span>${esc(l.label)}</span>`;
}
function clozeHTML(parts, reveal, hint) {
  return parts.map(p => {
    if (p.t === 'text') return esc(p.s);
    if (reveal) return `<mark class="fc-answer">${esc(p.s)}</mark>`;
    const len = Math.max(4, Math.min(14, p.s.length));
    const shown = hint ? esc(p.s[0]) : '';
    return `<span class="fc-blank" style="--len:${len}" aria-label="空格">${shown}<span class="fc-blank-line" aria-hidden="true"></span></span>`;
  }).join('');
}

/* ------------------------------ 正面 ------------------------------ */
export function frontHTML(card, model, ctx) {
  const { fc } = ctx;
  const st = ctx.state || {};
  const pos = posOf(model);
  const s0 = model.senses[0];
  switch (card.m) {
    case 'zh-en': {
      const targets = [model.e.headword, ...model.senses.map(s => s.form).filter(Boolean)];
      const lines = (model.single ? [s0] : visibleSenses(card, model, fc, st.extOpen).shown).map(s => {
        const sp = splitPos(s);
        const m = maskedHTML(sp.rest, targets);
        return `<li class="fc-zh-line">${model.single ? '' : kindChip(s)}<span class="fc-zh-text">${fc.frontPos && sp.pos ? `<span class="fc-pos-tag" lang="en">${esc(sp.pos)}</span> ` : ''}${m.html}</span></li>`;
      }).join('');
      return `<div class="fc-front-main fc-zh-front">
        <p class="fc-prompt">${model.single ? '這個字義的英文是？' : '這些字義屬於哪個英文詞條？'}</p>
        <ul class="fc-zh-list${model.single ? ' single' : ''}">${lines}</ul>
        ${model.single ? `<div class="fc-front-meta">${kindChip(s0)}${fc.frontSource ? `<span class="fc-src-line">${esc(srcText(s0))}</span>` : ''}${frontGsat(model, fc)}</div>`
          : (fc.frontSource || frontGsat(model, fc) ? `<div class="fc-front-meta">${fc.frontSource ? `<span class="fc-src-line">Level ${esc(model.e.ceecLevel)}</span>` : ''}${frontGsat(model, fc)}</div>` : '')}
      </div>`;
    }
    case 'cloze': {
      const cs = model.clozeSense || s0;
      const r = ctx.cloze(model.e, cs);
      if (!r || !r.ok) return `<div class="fc-front-main"><p class="fc-prompt">這張卡片的例句無法挖空，請跳過。</p></div>`;
      return `<div class="fc-front-main fc-cloze-front">
        <p class="fc-prompt">依照例句上下文，填入適當的字詞</p>
        <p class="fc-cloze" lang="en">${clozeHTML(r.parts, false, st.hint)}</p>
        ${fc.showExZh && cs.example && cs.example.zh ? `<p class="fc-cloze-zh">${esc(cs.example.zh)}</p>` : ''}
        <div class="fc-front-meta">${fc.frontPos && cs.posRaw ? `<span class="fc-pos-tag" lang="en">${esc(cs.posRaw)}</span>` : ''}${kindChip(cs)}${fc.frontSource ? `<span class="fc-src-line">${esc(srcText(cs))}</span>` : ''}${frontGsat(model, fc)}
          ${st.hint ? '' : `<button type="button" class="link-btn fc-hint-btn" data-fc="hint">提示首字母</button>`}</div>
      </div>`;
    }
    case 'listen-meaning':
    case 'listen-spell': {
      const spell = card.m === 'listen-spell';
      const len = model.target.length;
      return `<div class="fc-front-main fc-listen-front">
        <button type="button" class="fc-listen-btn" data-fc="speak" aria-label="播放發音(P)" ${ctx.speechOK ? '' : 'disabled'}>${icon('sound')}</button>
        <p class="fc-prompt">${spell ? '聆聽發音後，拼出聽到的單字' : '聆聽發音，回想這個字的意思'}</p>
        ${ctx.speechOK ? '' : `<p class="fc-warn">${icon('info', 'icon-sm')}此裝置不支援語音播放，請翻面查看答案或跳過。</p>`}
        ${spell ? `<form class="fc-spell" data-fc-form autocomplete="off">
            <label class="sr-only" for="fc-spell-input">輸入聽到的單字</label>
            <input class="input fc-spell-input" id="fc-spell-input" lang="en" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="輸入聽到的單字" value="${esc(st.typed || '')}">
            <button type="submit" class="btn primary">檢查</button>
          </form>
          <p class="fc-spell-meta">共 ${len} 個字元${st.hint ? `・首字母 <b lang="en">${esc(model.target[0])}</b>` : `・<button type="button" class="link-btn" data-fc="hint">提示首字母</button>`}</p>` : ''}
        ${(fc.frontPos && pos) || frontGsat(model, fc) ? `<div class="fc-front-meta">${fc.frontPos && pos ? `<span class="fc-pos-tag" lang="en">${esc(pos)}</span>` : ''}${frontGsat(model, fc)}</div>` : ''}
      </div>`;
    }
    default: { // en-zh、original、multi
      const isOrig = card.m === 'original';
      const origSense = model.senses.find(s => s.kind === 'original');
      const origCount = model.senses.filter(s => s.kind === 'original').length;
      const showSrc = fc.frontSource || (isOrig && origSense);
      const srcFor = isOrig && origSense ? origSense : s0;
      return `<div class="fc-front-main fc-word-front">
        
        <div class="fc-word" lang="en">${esc(model.target)}</div>
        ${fc.frontPos && pos ? `<div class="fc-pos" lang="en">${esc(pos)}</div>` : ''}
        ${fromLine(model)}
        ${isOrig && !model.single && origCount && origCount < model.senses.length
          ? `<div class="fc-count">只評價一般字義 ${origCount} 個${origCount > 1 ? '(可分別評價)' : ''}・其他 ${model.senses.length - origCount} 個字義可展開查看</div>`
          : card.m === 'multi' || (!model.single && model.senses.length > 1) ? `<div class="fc-count">共 ${model.senses.length} 個字義・翻面後可分別評價</div>` : ''}
        ${showSrc ? `<div class="fc-src-line">${esc(model.single || isOrig ? srcText(srcFor) : 'Level ' + model.e.ceecLevel)}</div>` : ''}
        ${(model.single && !isOrig) || frontGsat(model, fc) ? `<div class="fc-front-meta">${model.single && !isOrig ? kindChip(s0) : ''}${frontGsat(model, fc)}</div>` : ''}
      </div>`;
    }
  }
}

/* ------------------------------ 背面 ------------------------------ */
export function backHTML(card, model, ctx) {
  const { fc } = ctx;
  const st = ctx.state || {};
  const vis = visibleSenses(card, model, fc, st.extOpen);
  const perSense = vis.shown.length > 1;
  let top = '';
  if (card.m === 'listen-spell' && st.checked) {
    top = st.correct
      ? `<div class="fc-result ok" role="status">${icon('check', 'icon-sm')}拼寫正確</div>`
      : `<div class="fc-result bad" role="status">${icon('x', 'icon-sm')}<span>正確拼法 <b lang="en">${esc(model.target)}</b>${st.typed ? `・妳的答案 <span lang="en" class="fc-typed">${esc(st.typed)}</span>` : '・未作答'}</span></div>`;
  }
  if (card.m === 'cloze') {
    const cs = model.clozeSense || model.senses[0];
    const r = ctx.cloze(model.e, cs);
    if (r && r.ok) top += `<p class="fc-cloze filled" lang="en">${clozeHTML(r.parts, true)}${speakBtn('播放例句', 'speak-ex', `data-sid="${esc(cs.senseId)}"`, 'fc-ex-speak')}</p>`;
  }
  const items = vis.shown.map(s => senseItem(s, card, ctx, perSense)).join('');
  const viewOnly = vis.view.length ? `<div class="fc-view-only" role="group" aria-label="其他字義(僅供查看)">
      <p class="fc-view-note">${icon('info', 'icon-sm')}以下字義僅供查看，不會評價，也不會改變熟悉度。</p>
      <ul class="fc-senses view">${vis.view.map(s => senseItem(s, card, ctx, false)).join('')}</ul></div>` : '';
  return `<div class="fc-back-head">
      <div class="fc-back-title"><div class="fc-back-word" lang="en">${esc(model.target)}</div>${fromLine(model)}${fc.showGsat && gsatEntryChip(model.e) ? `<div class="fc-back-gsat">${gsatEntryChip(model.e)}</div>` : ''}</div>
      ${speakBtn('播放單字發音', 'speak', '', 'fc-speak')}
    </div>
    ${top}
    <ul class="fc-senses">${items}</ul>
    ${vis.hidden.length ? `<button type="button" class="link-btn fc-ext-btn" data-fc="ext">${card.m === 'original' ? `查看其他 ${vis.hidden.length} 個字義(僅供查看，不會評價)` : `顯示 ${vis.hidden.length} 個熟字僻義(依設定已隱藏，展開後一併評價)`}</button>` : ''}
    ${viewOnly}
    ${ctx.note ? ctx.note('e:' + model.e.entryId) : ''}
    ${perSense ? `<p class="fc-srate-hint">可分別評價每個字義；未評價的字義套用下方「不會／不確定／會」，整張卡以最低的評價計入本輪統計。</p>` : ''}`;
}

function senseItem(s, card, ctx, perSense) {
  const { fc } = ctx;
  const st = ctx.state || {};
  const sp = splitPos(s);
  const ex = s.example || {};
  const pr = (st.ps && st.ps[s.senseId]) || '';
  return `<li class="fc-sense${s.kind === 'original' ? ' orig' : ''}" data-sid="${esc(s.senseId)}">
    <div class="fc-sense-top">${kindChip(s)}${fc.showGsat ? gsatSenseChip(s) : ''}${fc.showSource ? `<span class="fc-src">${esc(srcText(s))}</span>` : ''}${levelTag(ctx.level(s.senseId))}</div>
    <p class="fc-def">${fc.showPos && sp.pos ? `<span class="sense-pos" lang="en">${esc(sp.pos)}</span>${esc(sp.gap)}` : ''}${esc(sp.rest)}</p>
    ${fc.showExEn && ex.en ? `<p class="fc-ex-en" lang="en">${esc(ex.en)}${speakBtn('播放例句', 'speak-ex', `data-sid="${esc(s.senseId)}"`, 'fc-ex-speak')}</p>` : ''}
    ${fc.showExZh && ex.zh ? `<p class="fc-ex-zh">${esc(ex.zh)}</p>` : ''}
    ${ctx.note ? ctx.note('s:' + s.senseId) : ''}
    ${perSense ? `<div class="fc-srate" role="group" aria-label="評價此字義：${esc(s.text)}">${SENSE_RATINGS.map(r =>
      `<button type="button" class="fc-srate-btn ${r.key}" data-srate="${r.key}" data-sid="${esc(s.senseId)}" aria-pressed="${pr === r.key}">${r.label}</button>`).join('')}</div>` : ''}
  </li>`;
}
