/* ==========================================================================
   字庫載入：讀取 Phase 1 產生的 data/lexicon.json（整合字庫），
   並建立網站需要的查找表、搜尋索引與排序鍵。字庫內容一律原樣使用，不做增刪或改寫。
   ========================================================================== */
import { normalizeForMatch } from './ui.js';

export const DATA_URL = 'data/lexicon.json';
export const MANIFEST_URL = 'data/manifest.json';

/* 原始網站所用的詞性縮寫與中文名稱；載入後會再併入 lexicon.json 的 posLabels */
export const POS_NAMES = {
  n: '名詞', v: '動詞', vt: '及物動詞', vi: '不及物動詞', adj: '形容詞', adv: '副詞',
  prep: '介系詞', conj: '連接詞', det: '限定詞', pron: '代名詞', phr: '片語', idiom: '慣用語',
  aux: '助動詞', interj: '感嘆詞', pp: '過去分詞', 'linking-v': '連綴動詞',
};
/* 詞性篩選分組：名詞、動詞、形容詞、副詞、其他 */
export const POS_GROUPS = [
  { key: 'n', label: '名詞' },
  { key: 'v', label: '動詞' },
  { key: 'adj', label: '形容詞' },
  { key: 'adv', label: '副詞' },
  { key: 'other', label: '其他' },
];
const VERB_TOKENS = new Set(['v', 'vt', 'vi', 'linking-v', 'pp']);
export function posGroupOf(token) {
  const t = String(token).toLowerCase();
  if (t === 'n') return 'n';
  if (VERB_TOKENS.has(t)) return 'v';
  if (t === 'adj') return 'adj';
  if (t === 'adv') return 'adv';
  return 'other';
}

export const ORIGIN_LABELS = { options: '選項字詞', passage: '題幹及文章重點字詞' };
/* 字詞類型篩選：單字（含連字號、縮寫）＋ Phase 1 的三種片語細類 */
export const TYPE_FILTERS = [
  { key: 'word', label: '單字', test: e => e.type === 'word' },
  { key: 'phrase', label: '片語／詞組', test: e => e.type === 'phrase' && e.subtype === 'phrase' },
  { key: 'idiom', label: '慣用語', test: e => e.type === 'phrase' && e.subtype === 'idiom' },
  { key: 'pattern', label: '句型／文法結構', test: e => e.type === 'phrase' && e.subtype === 'pattern' },
];
export const KIND_LABELS = { original: '原題字義', extended: '延伸字義' };

const CJK_RE = /[　-〿㐀-鿿豈-﫿＀-￯]/g;
const LATIN_RE = /[A-Za-z]+/g;

let DATA = null;
export function getData() { return DATA; }

export async function loadData() {
  let res;
  try { res = await fetch(DATA_URL, { cache: 'no-cache' }); }
  catch (err) { const e = new Error('fetch-failed'); e.detail = err && err.message; throw e; }
  if (!res.ok) { const e = new Error('http-' + res.status); e.status = res.status; throw e; }
  const lex = await res.json();
  let manifest = null;
  try { const m = await fetch(MANIFEST_URL, { cache: 'no-cache' }); if (m.ok) manifest = await m.json(); }
  catch (e) { /* manifest 為選用 */ }
  DATA = build(lex, manifest);
  return DATA;
}

function lineOf(src) { return (src && src.trace && Number(src.trace.line)) || 0; }
function firstQuestion(src) {
  const p = src && src.srcParsed;
  if (p) {
    if (Array.isArray(p.questionRange) && p.questionRange.length) return Number(p.questionRange[0]) || 999;
    if (Array.isArray(p.questions) && p.questions.length) return Number(p.questions[0]) || 999;
    if (p.question) return Number(p.question) || 999;
  }
  return 999;
}
function sortKey(w) { return normalizeForMatch(w).replace(/^[^a-z0-9]+/, ''); }
export function cmpAlpha(a, b) {
  return a._.alpha.localeCompare(b._.alpha, 'en', { sensitivity: 'base' }) || (a._.index - b._.index);
}

/* 字義開頭的詞性（顯示用拆分：詞性標籤＋原有空白＋其餘文字；三者相接即為原始字串，不增刪任何字元） */
export function splitPos(s) {
  const text = String(s.text || '');
  if (s.posRaw && text.startsWith(s.posRaw)) {
    const after = text.slice(s.posRaw.length);
    const gap = (after.match(/^\s+/) || [''])[0];
    return { pos: s.posRaw, gap, rest: after.slice(gap.length) };
  }
  return { pos: null, gap: '', rest: text };
}

function build(lex, manifest) {
  if (!lex || !Array.isArray(lex.entries)) throw new Error('invalid-lexicon');
  const entries = lex.entries;
  const posNames = { ...POS_NAMES, ...(lex.posLabels && typeof lex.posLabels === 'object' ? lex.posLabels : {}) };
  const originLabels = { ...ORIGIN_LABELS };
  (Array.isArray(lex.origins) ? lex.origins : []).forEach(o => { if (o && o.code && o.label) originLabels[o.code] = o.label; });
  const byId = new Map();
  const senseById = new Map();
  const senseToEntry = new Map();
  const senseIdsByEntry = new Map();
  const years = Array.isArray(lex.years) ? lex.years.slice() : [];
  const parts = Array.isArray(lex.parts) ? lex.parts.slice().sort((a, b) => (a.no || 0) - (b.no || 0)) : [];
  const yearSet = new Set(years), partSet = new Set(parts.map(p => p.code));
  let senseTotal = 0, exampleTotal = 0;

  entries.forEach((e, i) => {
    byId.set(e.entryId, e);
    const sources = (e.sources || []).slice().sort((a, b) => (a.year - b.year) || (lineOf(a) - lineOf(b)));
    const srcByRecord = new Map(sources.map(s => [s.recordId, s]));
    sources.forEach(src => {
      if (!yearSet.has(src.year)) { yearSet.add(src.year); years.push(src.year); }
      if (src.part && !partSet.has(src.part.code)) { partSet.add(src.part.code); parts.push(src.part); }
    });
    const sids = [];
    (e.senses || []).forEach(s => {
      senseById.set(s.senseId, s);
      senseToEntry.set(s.senseId, e.entryId);
      sids.push(s.senseId);
      senseTotal++;
      if (s.example && (s.example.en || s.example.zh)) exampleTotal++;
      const src = srcByRecord.get(s.recordId) || null;
      const text = String(s.text || '');
      const withoutPos = s.posRaw ? text.replace(s.posRaw, ' ') : text;
      const posTokens = (s.pos || []).map(p => String(p).toLowerCase());
      const groups = new Set(posTokens.length ? posTokens.map(posGroupOf) : ['other']);
      s._ = {
        entryId: e.entryId,
        source: src,
        year: s.year != null ? s.year : (src ? src.year : null),
        part: src && src.part ? src.part.code : null,
        origin: src ? src.origin : null,
        posGroups: groups,
        hay: {
          en: normalizeForMatch(withoutPos.replace(CJK_RE, ' ') + ' ' + (s.form || '')),
          zh: normalizeForMatch(text.replace(LATIN_RE, ' ')),
          ex: normalizeForMatch((s.example && s.example.en) || ''),
          exzh: normalizeForMatch((s.example && s.example.zh) || ''),
          pos: posTokens,
          src: src ? normalizeForMatch([src.year, src.year + '學測', src.part ? src.part.label : '', src.src, src.section ? src.section.label : '', src.group || '', originLabels[src.origin] || ''].join(' ')) : '',
        },
      };
    });
    senseIdsByEntry.set(e.entryId, sids);

    // 依出處分組的字義（顯示用），保持原始順序；防呆：未被引用的字義另列一組，確保不遺漏
    const groups = sources.map(src => ({ source: src, senses: (src.senseIds || []).map(id => senseById.get(id)).filter(Boolean) }));
    const shown = new Set(groups.flatMap(g => g.senses.map(s => s.senseId)));
    const orphan = (e.senses || []).filter(s => !shown.has(s.senseId));
    if (orphan.length) groups.push({ source: null, senses: orphan });

    const ys = [...new Set(sources.map(s => s.year))];
    const minYear = Math.min(...ys), maxYear = Math.max(...ys);
    const firstOf = y => { const s = sources.find(x => x.year === y); return s ? lineOf(s) : 0; };
    const qSrc = sources.slice().sort((a, b) => (a.year - b.year) || ((a.part ? a.part.no : 9) - (b.part ? b.part.no : 9)) || (firstQuestion(a) - firstQuestion(b)) || (lineOf(a) - lineOf(b)))[0];
    const posForCount = new Set((e.pos || []).map(p => String(p).toLowerCase()).filter(p => p !== 'phr' && p !== 'idiom').map(p => VERB_TOKENS.has(p) ? 'v' : p));
    const alpha = sortKey(e.headword);
    const variants = [e.headword, ...(e.variants || []), ...sources.map(s => s.headwordRaw), ...sources.map(s => s.surfaceForm)].filter(Boolean);

    e._ = {
      index: i,
      groups,
      sources,
      years: ys,
      minYear, maxYear,
      orderOld: minYear * 1e6 + firstOf(minYear),
      orderNew: maxYear * 1e6 + firstOf(maxYear),
      orderQ: qSrc ? [qSrc.year, qSrc.part ? qSrc.part.no : 9, firstQuestion(qSrc), lineOf(qSrc)] : [9999, 9, 999, 0],
      freq: sources.length,
      multiPos: posForCount.size >= 2,
      repeated: ys.length >= 2,
      alpha,
      letter: /^[a-z]/.test(alpha) ? alpha[0] : '#',
      hayWord: normalizeForMatch(variants.join(' \u0001 ')),
    };
  });

  years.sort((a, b) => a - b);
  const alphaOrder = entries.slice().sort(cmpAlpha);
  alphaOrder.forEach((e, i) => { e._.alphaRank = i; });
  const letters = new Map();
  entries.forEach(e => letters.set(e._.letter, (letters.get(e._.letter) || 0) + 1));

  return {
    raw: lex,
    manifest,
    posNames,
    originLabels,
    schemaVersion: lex.schemaVersion || null,
    dataVersion: lex.dataVersion || (manifest && manifest.dataVersion) || null,
    entries,
    byId,
    senseById,
    senseToEntry,
    senseIdsByEntry,
    years,
    parts,
    letters,
    counts: {
      entries: entries.length,
      senses: senseTotal,
      examples: exampleTotal,
      records: entries.reduce((n, e) => n + (e.sources || []).length, 0),
      words: entries.filter(e => e.type === 'word').length,
      phrases: entries.filter(e => e.type === 'phrase').length,
      original: entries.reduce((n, e) => n + (e.senses || []).filter(s => s.kind === 'original').length, 0),
    },
    datasetInfo: {
      dataset: lex.dataset || 'gsat',
      schemaVersion: lex.schemaVersion || null,
      dataVersion: lex.dataVersion || (manifest && manifest.dataVersion) || null,
      entries: entries.length,
      senses: senseTotal,
    },
  };
}

/* 測試用（Phase 3）：讓 Node 單元測試以相同規則建立資料，不影響網站載入流程 */
export { build as buildData };
