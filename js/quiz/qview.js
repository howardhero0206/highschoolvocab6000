/* ==========================================================================
   Phase 5 自我測驗：題目與字義的顯示工具(測驗、結果、錯題本、教師審查共用)
   ========================================================================== */
import { esc } from '../ui.js';
import { TYPE_BY_KEY, SOURCE_LABEL, REVIEW_LABEL } from './types.js';
import { posLabelOf, sourceText } from './generate.js';
import { BLANK_RE } from './validate.js';

export const LETTERS = ['A', 'B', 'C', 'D'];
export const POS_GROUP_ZH = { n: '名詞', v: '動詞', adj: '形容詞', adv: '副詞', other: '其他詞性', multi: '多種詞性' };

/* 字義資訊 */
export function senseInfo(data, sid) {
  const s = data && data.senseById.get(sid);
  if (!s) return null;
  const e = data.byId.get(data.senseToEntry.get(sid));
  return {
    s, e, senseId: sid, entryId: e ? e.entryId : null,
    word: (s.form || (e && e.headword) || '').trim(), headword: e ? e.headword : '',
    pos: posLabelOf(s), gloss: s.gloss || s.meaning || '', text: s.text || '', kind: s.kind,
    kindLabel: s.kind === 'original' ? '一般字義' : '熟字僻義',
    source: sourceText(s), year: s._ ? s._.year : s.year,
    example: s.example && (s.example.en || s.example.zh) ? s.example : null,
  };
}
/* 同一個詞條的其他字義(顯示「相關熟字僻義」) */
export function relatedSenses(data, sid) {
  const e = data.byId.get(data.senseToEntry.get(sid));
  if (!e) return [];
  return (e.senses || []).filter(s => s.senseId !== sid).map(s => senseInfo(data, s.senseId));
}

/* 例句：標示指定位置 spans=[[start,end]] */
export function markSpans(text, spans, cls = 'qz-hl') {
  const t = String(text || '');
  if (!Array.isArray(spans) || !spans.length) return esc(t);
  let out = '', last = 0;
  spans.slice().sort((a, b) => a[0] - b[0]).forEach(([a, b]) => {
    if (a < last || b > t.length) return;
    out += esc(t.slice(last, a)) + `<mark class="${cls}">${esc(t.slice(a, b))}</mark>`;
    last = b;
  });
  return out + esc(t.slice(last));
}
/* 題幹中的空格(___)：作答前顯示底線；fill 給定時填入答案 */
export function blankHTML(text, fill = null, ok = null) {
  return esc(String(text || '')).replace(BLANK_RE, () => fill
    ? `<span class="qz-fill${ok === true ? ' ok' : ok === false ? ' bad' : ''}">${esc(fill)}</span>`
    : '<span class="qz-blank" aria-label="空格">＿＿＿＿</span>');
}
export function typeLabel(t) { return (TYPE_BY_KEY[t] || {}).label || t; }
export function sourceBadge(q) {
  const src = SOURCE_LABEL[q.source] || '自動練習題';
  const rv = q.source === 'mock-authored' || q.source === 'teacher-import' || q.source === 'curated'
    ? (REVIEW_LABEL[q.reviewStatus] || '') + (q.reviewBy === 'local' ? '(本機審查)' : '')
    : '';
  return `<span class="badge outline qz-src" title="${esc(src)}">${esc(src)}</span>${rv ? `<span class="badge ${q.reviewStatus === 'approved' ? 'accent' : ''}">${esc(rv)}</span>` : ''}`;
}

/* 選項的補充說明(結果頁、錯題本)：有字義 ID 時顯示該字詞、詞性與中文 */
export function optionDetail(data, q, opt) {
  if (opt && opt.senseId) {
    const si = senseInfo(data, opt.senseId);
    if (si) {
      if (q.type === 'meaning-choice' || q.type === 'listening') return `${si.word}(${si.pos || '—'})`;
      if (q.type === 'polysemy' || q.type === 'rare-sense') return si.senseId === q.senseId ? '' : `${si.word}`;
      return `${si.pos ? si.pos + ' ' : ''}${si.gloss}`;
    }
  }
  return '';
}
/* 學測模擬題、介系詞題的選項：查字庫是否收錄該字(沒有可靠資料就不解釋) */
export function lexiconGlossOf(data, word, lookups) {
  if (!lookups) return null;
  const gl = lookups.wordGlosses(word);
  return gl && gl.length ? [...new Set(gl)].slice(0, 3).join('；') : null;
}

/* 「介系詞＋關係代名詞」的正式關係詞組(for which、to whom…)：口語常用 why／where 或把介系詞放句尾，提示要說清楚 */
const REL_PHRASE = /^(about|across|after|against|among|at|before|behind|beneath|beside|between|beyond|by|during|for|from|in|into|of|on|over|through|throughout|to|toward|towards|under|upon|with|within|without) (which|whom|whose)$/i;
export function isRelativePhrase(answer) { return REL_PHRASE.test(String(answer || '').trim().replace(/\s+/g, ' ')); }

/* 聽力、拼字題的提示文字 */
export function hintHTML(q) {
  const h = q.hint;
  if (!h) return '';
  if (q.type === 'cloze-typing') {
    // 多字答案：由標準答案算出每個字的首字母與字母數(題庫的 hint.length 只記錄單字答案，舊的作答快照也適用)
    const words = String(q.correctAnswer || '').trim().split(/\s+/).filter(Boolean);
    if (words.length > 1) {
      const firsts = words.map(w => `<strong class="qz-letter">${esc(w.charAt(0))}</strong>`).join('、');
      const lens = words.map(w => w.length).join('＋');
      const rel = isRelativePhrase(words.join(' ')) ? '；要填「介系詞＋關係代名詞」的正式關係詞組' : '';
      return `<p class="qz-hint">提示：共 ${words.length} 個字，每個字的第一個字母依序是 ${firsts}(${lens} 個字母${rel})</p>`;
    }
    const len = h.length || String(q.correctAnswer || '').length;
    return `<p class="qz-hint">提示：第一個字母是 <strong class="qz-letter">${esc(h.first)}</strong>(${len} 個字母)</p>`;
  }
  const slots = Array.from({ length: h.length }, (_, i) => (i === 0 ? esc(h.first) : '_')).join(' ');
  const dis = h.disambiguationZh ? `<p class="qz-hint">${esc(h.disambiguationZh)}(有同音字)</p>` : '';
  return `${dis}<p class="qz-hint">提示：<span class="qz-slots" aria-label="第一個字母 ${esc(h.first)}，共 ${h.length} 個字母">${slots}</span>(${h.length} 個字母)</p>`;
}

export function fmtDuration(ms) {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  const m = Math.floor(s / 60), r = s % 60;
  if (m >= 60) return `${Math.floor(m / 60)} 小時 ${m % 60} 分`;
  return m ? `${m} 分 ${String(r).padStart(2, '0')} 秒` : `${r} 秒`;
}
export function fmtClock(ms) {
  const s = Math.max(0, Math.ceil((ms || 0) / 1000));
  const m = Math.floor(s / 60), r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}
