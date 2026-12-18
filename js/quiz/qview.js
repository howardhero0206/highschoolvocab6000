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
/*
  誘答選項對應官方詞條 (Howard 2026-12-18 決定：撰寫題的誘答「收藏整個詞條」，並顯示該字的字庫字義)
  只在選項沒有記錄字庫字義 ID、選項是英文字詞，而且拼字 (不分大小寫) 與某一個官方詞條的詞頭或詞形完全相同、
  只對應到一個詞條時成立；不去字尾、不猜變化形 (melted、orders 等不對應)，也不指定是哪一個字義。只讀官方資料，不改題目。
*/
const ENTRY_WORDS = new WeakMap();
const EN_WORD = /^[A-Za-z][A-Za-z'’.\- ]*$/;
const normWord = w => String(w || '').trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ');
function entryWordIndex(data) {
  let m = ENTRY_WORDS.get(data);
  if (m) return m;
  m = new Map();
  const add = (w, eid) => { const k = normWord(w); if (!k) return; const set = m.get(k) || new Set(); set.add(eid); m.set(k, set); };
  (data.entries || []).forEach(e => { add(e.headword, e.entryId); (e.forms || []).forEach(f => add(f.text, e.entryId)); });
  ENTRY_WORDS.set(data, m);
  return m;
}
export function optionEntryId(data, q, opt) {
  if (!data || !data.byId || !opt || typeof opt.text !== 'string') return null;
  if (opt.senseId) return null;                                                          // 有字義 ID：用字義星星 (失效的字義 ID 也不改猜詞條)
  if (!EN_WORD.test(opt.text.trim())) return null;                                      // 中文選項 (多義字、熟字僻義)、詞性標籤不對應
  const set = entryWordIndex(data).get(normWord(opt.text));
  if (!set || set.size !== 1) return null;                                               // 沒有或對應到兩個以上詞條：不顯示
  const e = data.byId.get([...set][0]);
  return e && (e.senses || []).length ? e.entryId : null;
}
/* 詞條的字庫字義 (詞性＋中文，最多 max 個；其餘以「共 N 個字義」說明)。
   給了 word 且有字義屬於這個詞形 (例如 argue(argument) 的 argue) 時，只列這個詞形的字義 */
export function entryGlossText(data, eid, max = 3, word = '') {
  const e = data && data.byId ? data.byId.get(eid) : null;
  if (!e) return '';
  const all = e.senses || [];
  const k = normWord(word);
  const own = k ? all.filter(s => normWord(s.formText) === k) : [];
  const list = [...new Map((own.length ? own : all).filter(s => s.meaningZh || s.gloss).map(s => [`${s.posRaw || ''}|${s.meaningZh || s.gloss}`, s])).values()];
  // 連續同詞性的字義只寫一次詞性：vi. 落下；跌倒／下降；下跌／v. 變成
  let prev = null;
  const parts = list.slice(0, max).map(s => { const pos = (s.posRaw || '').trim(); const t = `${pos && pos !== prev ? pos + ' ' : ''}${s.meaningZh || s.gloss}`; prev = pos; return t; });
  return parts.join('／') + (list.length > max ? `／…(共 ${list.length} 個字義)` : '');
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
    // Phase 5.1 D4 (alongside 與 along with 同為 a 開頭 9 個字母)：單字答案明示只填 1 個字
    return `<p class="qz-hint">提示：1 個字，第一個字母是 <strong class="qz-letter">${esc(h.first)}</strong>(${len} 個字母)</p>`;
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
