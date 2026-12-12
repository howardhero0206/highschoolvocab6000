/* ==========================================================================
   Phase 5 自我測驗：自動練習題產生器(純計算；建置工具 tools/build_quiz_bank.mjs 與網站共用)
   - 只使用字庫既有資料(字義、詞性、例句、中文翻譯、學測來源)，不杜撰字義或例句，也不修改字庫。
   - 每一題都經過固定規則檢查；無法可靠產生時回傳 { ok:false, reason }，由建置工具記錄略過原因。
   - 產生結果是「自動練習題」，source 為 lexicon-auto／example-auto，reviewStatus 為 auto，絕不標示為學測原題。
   - 隨機性以字義 ID 為種子(同一份字庫每次產生的題目相同，題目 ID 永久穩定)。
   詳細規則見 docs/QUIZ-GENERATION.md。
   ========================================================================== */
import {
  zhOverlap, glossSig, unionSig, sigOverlap, isCleanGloss, normEn, isCleanTarget, isSingleWord, sameFamily, lookAlike, homophones,
  singlePosGroup, posGroupOfToken, stripParens, meaningItems, POS_GROUP_LABEL,
} from './lang.js';
import { classifyForm, inflect, formLabel, baseOfIrregular, isIrregularVerb } from './inflect.js';
import { makeCloze, findTarget } from '../flashcards/cloze.js';

export const GENERATOR_VERSION = 'vocab6000-derived-1.0.0';

/* ------------------------------ 共用工具 ------------------------------ */
export function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
export function rngFor(seedStr) {
  let s = hashStr(String(seedStr)) | 0;
  return function () {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle(a, rnd) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const coreLen = g => stripParens(g).replace(/[…\s]/g, '').length;
const hasParen = g => /[((]/.test(g);
const hasEllipsis = g => /…/.test(g);
/* 解析中的詞性括號：字庫沒有詞性的片語不顯示空括號「()」(Phase 8.2.1) */
const paren = t => (t ? `(${t})` : '');

/* 字義的詞性標示(顯示用)：沿用字庫原本寫法，例如 vt.、n.、adj.、phr. */
export function posLabelOf(s) {
  if (s.posRaw) return s.posRaw.trim();
  if (s.pos && s.pos.length) return s.pos.map(p => p + '.').join('/');
  return '';
}
/* 學測來源文字(官方級別及順序) */
export function sourceText(s) {
  const src = s._ && s._.source;
  if (!src) return s.year ? `Level ${s.year}` : '';
  return [`Level ${src.year}`, src.part ? src.part.label : '', src.src || ''].filter(Boolean).join('・');
}

/* 介系詞／副詞小品詞(介系詞題使用) */
export const PREPS = ['about', 'across', 'after', 'against', 'along', 'among', 'around', 'at', 'away', 'back', 'by', 'down', 'for', 'from',
  'in', 'into', 'of', 'off', 'on', 'onto', 'out', 'over', 'through', 'to', 'toward', 'towards', 'under', 'up', 'upon', 'with', 'within', 'without'];
const PREP_SET = new Set(PREPS);
const PREP_CONFUSE = {
  in: ['on', 'at', 'into', 'for', 'with'], on: ['in', 'at', 'to', 'for', 'with'], at: ['in', 'on', 'to', 'for', 'by'],
  for: ['to', 'of', 'with', 'from', 'at'], to: ['for', 'with', 'at', 'into', 'on'], with: ['to', 'for', 'by', 'of', 'at'],
  of: ['for', 'from', 'about', 'with', 'to'], from: ['of', 'to', 'by', 'with', 'for'], about: ['of', 'for', 'on', 'with', 'at'],
  by: ['with', 'from', 'in', 'of', 'at'], into: ['in', 'onto', 'to', 'through', 'on'], onto: ['into', 'on', 'to', 'at', 'over'],
  up: ['out', 'down', 'off', 'on', 'away'], out: ['up', 'off', 'away', 'down', 'over'], off: ['out', 'up', 'away', 'down', 'on'],
  down: ['up', 'out', 'off', 'away', 'over'], over: ['under', 'through', 'across', 'off', 'up'], through: ['across', 'over', 'into', 'along', 'by'],
  away: ['off', 'out', 'back', 'up', 'down'], back: ['up', 'out', 'down', 'off', 'away'], across: ['through', 'over', 'along', 'into', 'around'],
  against: ['with', 'for', 'to', 'at', 'on'], around: ['about', 'over', 'through', 'along', 'across'], upon: ['on', 'at', 'in', 'to', 'with'],
  toward: ['to', 'for', 'at', 'with', 'into'], towards: ['to', 'for', 'at', 'with', 'into'], under: ['over', 'below', 'in', 'on', 'by'],
  after: ['for', 'before', 'to', 'at', 'with'], along: ['across', 'through', 'over', 'with', 'by'], among: ['between', 'with', 'in', 'within', 'through'],
  within: ['without', 'in', 'into', 'among', 'inside'], without: ['within', 'with', 'except', 'out', 'beyond'],
};
/* 意思相近、常可互換的介系詞(不當作彼此的誘答，避免出現兩個可接受的答案，例：drawn into／drawn to) */
const PREP_CLOSE = {
  into: ['to', 'in', 'onto', 'toward', 'towards'], onto: ['on', 'into', 'upon', 'to'], in: ['into', 'within', 'inside', 'at'], at: ['in', 'on', 'toward', 'towards'],
  on: ['upon', 'onto', 'about', 'at'], upon: ['on', 'onto'], to: ['into', 'toward', 'towards', 'onto', 'for'], toward: ['to', 'towards', 'at', 'into'],
  towards: ['to', 'toward', 'at', 'into'], about: ['on', 'of', 'over', 'around'], of: ['about', 'from'], from: ['of', 'out'], for: ['to', 'toward'],
  with: ['by'], by: ['with', 'through'], through: ['across', 'by', 'over'], across: ['through', 'over'], over: ['about', 'across', 'through', 'above'],
  around: ['about', 'round'], among: ['between', 'within'], within: ['in', 'inside', 'among'], up: ['out'], out: ['up', 'away', 'off'],
  off: ['away', 'out'], away: ['off', 'out'], down: [], back: [], under: ['below', 'beneath'], against: [], along: [], after: [], without: [],
};
const PREP_FALLBACK = ['of', 'for', 'with', 'by', 'at', 'from', 'on', 'in', 'to', 'up', 'out', 'off'];
const DET_PREP = new Set(['a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'some', 'any',
  'no', 'every', 'each', 'such', "one's", 'of', 'in', 'on', 'at', 'for', 'by', 'with', 'from', 'about', 'without', 'after', 'before',
  'into', 'through', 'against', 'upon', 'despite', 'instead', 'like']);
const MODALS = new Set(['to', 'will', 'would', 'can', 'could', 'shall', 'should', 'may', 'might', 'must', "won't", "can't", "don't", "doesn't", "didn't"]);

/* ------------------------------ 字庫索引 ------------------------------ */
/*
  建立出題所需的索引(每個字義一筆 info)：
    target：本字義的英文目標(熟字僻義若有 form 以 form 為準)
    group：單一詞性群組 n／v／adj／adv／phr(多種詞性或無法判斷時為 null)
    clean：中文字義可單獨當作選項
*/
export function buildIndex(data) {
  const infos = [];
  const byTarget = new Map();     // 正規化目標 → [info]
  const glossesOf = new Map();    // 正規化英文 → [中文字義](含同拼法的所有字義，供「是否也是正解」檢查)
  const attested = new Set();     // 字庫例句中出現過的所有英文字(小寫)
  const addGloss = (w, g) => { if (!g) return; const k = normEn(w); const arr = glossesOf.get(k) || []; arr.push(g); glossesOf.set(k, arr); };
  data.entries.forEach(e => {
    (e.senses || []).forEach(s => {
      const target = (s.form || e.headword || '').trim();
      const tnorm = normEn(target);
      const isPhraseEntry = e.type === 'phrase';
      const multi = /\s/.test(target);
      let group = singlePosGroup(s.pos);
      if ((!s.pos || !s.pos.length) && multi) group = 'phr';
      if (group === 'phr' && !multi) group = null;
      if (group && group !== 'phr' && multi) group = isPhraseEntry || multi ? 'phr' : group;
      const gloss = String(s.gloss || s.meaning || '').trim();
      const clean = isCleanGloss(gloss) && !s.label && e.subtype !== 'pattern' && e.subtype !== 'contraction';
      // 解析用的簡短字義：字義欄混有其他字的補充(如「歡樂的；social adj. …」)時改用字庫的 meaning(第一個字義)
      const brief = clean ? gloss : (String(s.meaning || '').trim() || gloss);
      const info = {
        s, e, senseId: s.senseId, entryId: e.entryId, target, tnorm, gloss, clean, brief,
        group, posLabel: posLabelOf(s), single: isSingleWord(target), cleanTarget: isCleanTarget(target),
        part: s._ ? s._.part : null, year: s._ ? s._.year : s.year, kind: s.kind, pk: null,
      };
      infos.push(info);
      if (info.cleanTarget) {
        const arr = byTarget.get(tnorm) || []; arr.push(info); byTarget.set(tnorm, arr);
      }
      addGloss(target, gloss);
      if (!s.form) addGloss(e.headword, gloss);
      if (s.example && s.example.en) normEn(s.example.en).split(/[^a-z'-]+/).forEach(w => { if (w) attested.add(w.replace(/^'+|'+$/g, '')); });
    });
  });
  // 片語再細分：介系詞片語、動詞片語、其他(名詞片語等)，誘答只取同一類，避免「動詞片語配名詞片語」一眼就能排除
  const verbs = new Set(infos.filter(x => x.single && x.group === 'v').map(x => x.tnorm));
  infos.forEach(x => {
    if (x.group !== 'phr') return;
    const first = x.tnorm.split(' ')[0];
    const base = baseOfIrregular(first) || first.replace(/(ied)$/, 'y').replace(/(ed|ing|s)$/, '');
    if (PREP_SET.has(first)) x.pk = 'pp';
    else if (first === 'be' || verbs.has(first) || verbs.has(base) || verbs.has(base + 'e') || isIrregularVerb(first) || !!baseOfIrregular(first)) x.pk = 'vp';
    else x.pk = 'other';
  });
  const byId = new Map(infos.map(x => [x.senseId, x]));
  return { data, infos, byId, byTarget, glossesOf, attested };
}

/* 這個英文字詞在字庫中所有已知的中文字義 */
function knownGlosses(ix, word) { return ix.glossesOf.get(normEn(word)) || []; }
const KNOWN_SIG = new WeakMap();
function knownSig(ix, word) {
  let m = KNOWN_SIG.get(ix); if (!m) { m = new Map(); KNOWN_SIG.set(ix, m); }
  const k = normEn(word);
  let s = m.get(k);
  if (!s) { s = unionSig(knownGlosses(ix, k)); m.set(k, s); }
  return s;
}
function overlapsAny(gloss, list) { return !!list.length && sigOverlap(glossSig(gloss), unionSig(list)); }
/* gloss 是否與某個英文字詞的任一已知字義重疊 */
function overlapsWord(ix, gloss, word) { return sigOverlap(glossSig(gloss), knownSig(ix, word)); }

/* 字長是否過度突出：正確答案是唯一最長且明顯比第二長的長，或唯一最短且明顯更短 */
export function lengthOutlier(correctLen, others) {
  if (!others.length) return false;
  const mx = Math.max(...others), mn = Math.min(...others);
  if (correctLen > mx && correctLen >= mx * 1.7 && correctLen - mx >= 3) return true;
  if (correctLen < mn && correctLen * 1.7 <= mn && mn - correctLen >= 3) return true;
  return false;
}

/*
  從候選中挑出 k 個誘答：候選已通過「不會是正解」檢查；這裡再確保誘答彼此不重疊、不同詞族，
  並避免正確答案的字長或格式過度突出。lenOf：取得用來比較長短的值。
*/
function pickDistractors(cands, k, rnd, { correctLen, lenOf, mutualOk, maxTries = 30 }) {
  if (cands.length < k) return null;
  const sorted = cands.map(c => ({ c, r: (c.score || 0) + rnd() * 1.2 })).sort((a, b) => b.r - a.r).map(x => x.c);
  for (let t = 0; t < maxTries; t++) {
    const chosen = [];
    const start = t === 0 ? 0 : Math.floor(rnd() * Math.min(sorted.length, 12));
    const order = t === 0 ? sorted : sorted.slice(start).concat(sorted.slice(0, start));
    for (const c of order) {
      if (chosen.length >= k) break;
      if (chosen.every(x => mutualOk(x, c))) chosen.push(c);
    }
    if (chosen.length < k) return null;
    if (!lengthOutlier(correctLen, chosen.map(lenOf))) return chosen;
    shuffle(sorted, rnd);
  }
  return null;
}

/* ------------------------------ 共同欄位 ------------------------------ */
function baseRecord(type, info, extra = {}) {
  return {
    questionId: `${type}:${info.senseId}`,
    entryId: info.entryId,
    senseId: info.senseId,
    questionType: type,
    questionText: '',
    options: [],
    correctAnswer: '',
    acceptedAnswers: [],
    explanation: '',
    translation: (info.s.example && info.s.example.zh) || '',
    partOfSpeech: info.posLabel,
    difficulty: null,
    source: 'lexicon-auto',
    validationStatus: 'passed',
    reviewStatus: 'auto',
    ...extra,
  };
}
/* 選項：text＝顯示文字；senseId＝選項對應的字庫字義(詞性、中文字義、英文由字庫查得，供解析顯示) */
const optOfInfo = (info, text) => ({ text, senseId: info.senseId });

/* ------------------------------ 1. 英翻中 ／ 6. 聽音辨義 ------------------------------ */
function meaningCandidates(ix, info, { listening = false, exclude = null } = {}) {
  const T = info.tnorm;
  const knownS = unionSig(knownGlosses(ix, info.target).concat(info.e.headword ? knownGlosses(ix, info.e.headword) : []));
  const len = coreLen(info.gloss);
  const out = [];
  for (const c of ix.infos) {
    if (!c.clean || !c.cleanTarget || c.group !== info.group || c.pk !== info.pk) continue;
    if (c.entryId === info.entryId || c.tnorm === T) continue;
    if (sigOverlap(glossSig(c.gloss), knownS)) continue;
    if (sameFamily(c.target, info.target)) continue;
    if (listening && homophones(c.target, info.target)) continue;
    if (exclude && exclude.has(c.tnorm)) continue;
    const cl = coreLen(c.gloss);
    if (cl > Math.max(len * 2, len + 4) || cl < Math.min(len / 2, len - 4)) continue;
    let score = -Math.abs(cl - len) * 0.35;
    if (hasParen(c.gloss) === hasParen(info.gloss)) score += 0.4;
    if (hasEllipsis(c.gloss) === hasEllipsis(info.gloss)) score += 0.3;
    if (Math.abs(meaningItems(c.gloss).length - meaningItems(info.gloss).length) <= 1) score += 0.3;
    if (!listening && lookAlike(c.target, info.target)) score += 2.2;
    if (c.part && c.part === info.part) score += 0.3;
    out.push({ ...c, score });
  }
  return out;
}
const glossMutual = (a, b) => !zhOverlap(a.gloss, b.gloss) && a.tnorm !== b.tnorm && !sameFamily(a.target, b.target) && meaningText(a) !== meaningText(b);
const meaningText = i => i.gloss.trim();

export function genMeaningChoice(ix, info, { listening = false, exclude = null } = {}) {
  const type = listening ? 'listening' : 'meaning-choice';
  if (!info.clean) return { ok: false, reason: 'gloss-not-clean' };
  if (!info.cleanTarget) return { ok: false, reason: 'target-not-clean' };
  if (!info.group) return { ok: false, reason: 'pos-ambiguous' };
  if (listening && info.target.split(' ').length > 3) return { ok: false, reason: 'too-long-for-listening' };
  const rnd = rngFor(type + info.senseId);
  const cands = meaningCandidates(ix, info, { listening, exclude });
  // 形近字最多一個
  const lookA = cands.filter(c => lookAlike(c.target, info.target));
  const rest = cands.filter(c => !lookAlike(c.target, info.target));
  const pool = (lookA.length ? [lookA.sort((a, b) => b.score - a.score)[0]] : []).concat(rest);
  const picked = pickDistractors(pool, 3, rnd, { correctLen: coreLen(info.gloss), lenOf: c => coreLen(c.gloss), mutualOk: glossMutual });
  if (!picked) return { ok: false, reason: 'no-distractors' };
  // 多字義詞或熟字僻義：附上例句作為語境，降低「字庫以外的常見字義」造成多重正解的機會
  const ctx = !listening && (info.kind !== 'original' || (ix.byTarget.get(info.tnorm) || []).length > 1) ? contextOf(info) : null;
  const q = baseRecord(type, info, {
    questionText: listening ? '(播放英文發音)' : info.target,
    options: [optOfInfo(info, info.gloss)].concat(picked.map(c => optOfInfo(c, c.gloss))),
    correctAnswer: info.gloss,
    acceptedAnswers: [info.gloss],
    audio: listening ? info.target : null,
    context: ctx,
    explanation: `${info.target}(${info.posLabel || POS_GROUP_LABEL[info.group]})在本題的字義是「${info.gloss}」。`
      + `其他選項依序是 ${picked.map(c => `${c.target}${paren(c.posLabel)}`).join('、')} 的字義。`,
    lookAlike: picked.filter(c => lookAlike(c.target, info.target)).map(c => c.senseId),
  });
  if (!ctx) q.translation = '';
  return { ok: true, q };
}

/* 例句語境(題幹附例句、標示目標字詞；不附中文翻譯，避免直接洩漏答案) */
function contextOf(info) {
  const en = info.s.example && info.s.example.en;
  if (!en) return null;
  const f = findTarget(en, info.target, info.s.pos);
  if (!f.ok) return null;
  return { sentence: en, spans: f.spans };
}

/* ------------------------------ 2. 中翻英 ------------------------------ */
export function genWordChoice(ix, info, { exclude = null } = {}) {
  const type = 'word-choice';
  if (!info.clean) return { ok: false, reason: 'gloss-not-clean' };
  if (!info.cleanTarget) return { ok: false, reason: 'target-not-clean' };
  if (!info.group) return { ok: false, reason: 'pos-ambiguous' };
  // 題幹的中文字義若同時是字庫中其他字詞的字義(同義字)，這些字詞不能當誘答
  const T = info.tnorm, tTokens = T.split(' ').length, tLen = T.length;
  const rnd = rngFor(type + info.senseId);
  const seen = new Set();
  const cands = [];
  for (const c of ix.infos) {
    if (!c.cleanTarget || c.group !== info.group || c.pk !== info.pk || c.tnorm === T || seen.has(c.tnorm)) continue;
    if (c.tnorm.split(' ').length !== tTokens) continue;
    if (Math.abs(c.tnorm.length - tLen) > Math.max(3, Math.round(tLen * 0.4))) continue;
    if (!c.clean) continue;
    if (overlapsWord(ix, info.gloss, c.target)) continue;
    if (sameFamily(c.target, info.target)) continue;
    if (exclude && exclude.has(c.tnorm)) continue;
    seen.add(c.tnorm);
    let score = -Math.abs(c.tnorm.length - tLen) * 0.3;
    if (lookAlike(c.target, info.target)) score += 2.2;
    if (c.part && c.part === info.part) score += 0.3;
    cands.push({ ...c, score });
  }
  const lookA = cands.filter(c => lookAlike(c.target, info.target)).sort((a, b) => b.score - a.score).slice(0, 1);
  const pool = lookA.concat(cands.filter(c => !lookAlike(c.target, info.target)));
  const picked = pickDistractors(pool, 3, rnd, {
    correctLen: tLen, lenOf: c => c.tnorm.length,
    mutualOk: (a, b) => a.tnorm !== b.tnorm && !sameFamily(a.target, b.target),
  });
  if (!picked) return { ok: false, reason: 'no-distractors' };
  const q = baseRecord(type, info, {
    questionText: `${info.posLabel ? info.posLabel + ' ' : ''}${info.gloss}`,
    options: [optOfInfo(info, info.target)].concat(picked.map(c => optOfInfo(c, c.target))),
    correctAnswer: info.target,
    acceptedAnswers: [info.target],
    explanation: `「${info.gloss}」(${info.posLabel || POS_GROUP_LABEL[info.group]})對應的英文是 ${info.target}。`
      + `其他選項：${picked.map(c => `${c.target}${paren([c.posLabel, c.gloss].filter(Boolean).join(' '))}`).join('、')}。`,
    lookAlike: picked.filter(c => lookAlike(c.target, info.target)).map(c => c.senseId),
  });
  q.translation = '';
  return { ok: true, q };
}

/* ------------------------------ 3. 英文拼字 ／ 7. 聽音拼字 ------------------------------ */
export function genSpelling(ix, info, { listening = false } = {}) {
  const type = listening ? 'listen-spell' : 'spelling';
  if (!info.clean) return { ok: false, reason: 'gloss-not-clean' };
  if (!info.single) return { ok: false, reason: 'not-single-word' };
  if (!info.group || info.group === 'phr') return { ok: false, reason: 'pos-ambiguous' };
  const w = info.target;
  if (!/^[A-Za-z][A-Za-z'-]*$/.test(w) || w.length < 3 || w.length > 16) return { ok: false, reason: 'length' };
  if (!listening) {
    // 同首字母、同字母數、字義重疊的其他字庫單字 → 提示不足以確定唯一答案
    const first = w[0].toLowerCase();
    const clash = ix.infos.some(c => c.single && c.tnorm !== info.tnorm && c.tnorm.length === w.length && c.tnorm[0] === first && c.gloss && zhOverlap(c.gloss, info.gloss));
    if (clash) return { ok: false, reason: 'ambiguous-hint' };
  }
  const q = baseRecord(type, info, {
    questionText: `${info.posLabel ? info.posLabel + ' ' : ''}${info.gloss}`,
    correctAnswer: w,
    acceptedAnswers: [w],
    hint: listening ? null : { first: w[0], length: w.length },
    audio: listening ? w : null,
    lemma: w, group: info.group,
    explanation: `「${info.gloss}」${paren(info.posLabel)}的英文拼法是 ${w}(${w.length} 個字母)。`,
  });
  q.translation = '';
  return { ok: true, q };
}

/* ------------------------------ 例句挖空共用 ------------------------------ */
function tokensOutside(sentence, spans) {
  let rest = '';
  let i = 0;
  spans.forEach(([s, e]) => { rest += sentence.slice(i, s) + ' '; i = e; });
  rest += sentence.slice(i);
  return normEn(rest).split(/[^a-z'-]+/).filter(Boolean);
}
/* 答案的同詞族字是否出現在例句其他位置(會直接洩漏答案) */
function leaks(sentence, spans, target) {
  const toks = tokensOutside(sentence, spans);
  const T = normEn(target).split(' ').filter(w => w.length >= 3 && !PREP_SET.has(w));
  return toks.some(tk => T.some(w => sameFamily(tk, w) && tk.length >= 3));
}
function blankText(sentence, spans, blank = '_____') {
  let out = '', i = 0;
  spans.forEach(([s, e]) => { out += sentence.slice(i, s) + blank; i = e; });
  return out + sentence.slice(i);
}
function wordCount(s) { return String(s).trim().split(/\s+/).filter(Boolean).length; }
function prevToken(sentence, start) {
  const m = normEn(sentence.slice(0, start)).match(/([a-z']+)[^a-z']*$/);
  return m ? m[1] : null;
}
function capLike(word, surface) { return /^[A-Z]/.test(surface) ? word.charAt(0).toUpperCase() + word.slice(1) : word; }

/* ------------------------------ 4. 英文例句克漏字 ------------------------------ */
export function genClozeChoice(ix, info, { exclude = null } = {}) {
  const type = 'cloze-choice';
  if (!info.single || !info.cleanTarget) return { ok: false, reason: 'not-single-word' };
  if (!['n', 'v', 'adj', 'adv'].includes(info.group)) return { ok: false, reason: 'pos-ambiguous' };
  const en = info.s.example && info.s.example.en;
  if (!en) return { ok: false, reason: 'no-example' };
  const cz = makeCloze(en, info.target, info.s.pos);
  if (!cz.ok) return { ok: false, reason: 'cloze-' + cz.reason };
  if (cz.count !== 1) return { ok: false, reason: 'multiple-blanks' };
  const f = findTarget(en, info.target, info.s.pos);
  const surface = cz.answer;
  const tag = classifyForm(info.tnorm, surface.toLowerCase(), info.group);
  if (!tag || tag === 'cmp' || tag === 'sup') return { ok: false, reason: 'form-unknown' };
  if (leaks(en, f.spans, info.target)) return { ok: false, reason: 'leak' };
  if (wordCount(en) < 6) return { ok: false, reason: 'sentence-too-short' };
  const tPos = (info.s.pos || [])[0];
  const knownS = unionSig(knownGlosses(ix, info.target).concat(knownGlosses(ix, info.e.headword)));
  const sentTokens = new Set(normEn(en).split(/[^a-z'-]+/));
  const prev = prevToken(en, f.spans[0][0]);
  const article = prev === 'a' || prev === 'an' ? prev : null;
  const rnd = rngFor(type + info.senseId);
  const seen = new Set();
  const cands = [];
  for (const c of ix.infos) {
    if (!c.single || !c.cleanTarget || c.group !== info.group || c.tnorm === info.tnorm || seen.has(c.tnorm)) continue;
    // 動詞須同為及物／不及物；其他詞性同群組即可
    if (info.group === 'v' && !(c.s.pos || []).includes(tPos)) continue;
    if (sameFamily(c.target, info.target)) continue;
    if (exclude && exclude.has(c.tnorm)) continue;
    const form = inflect(c.tnorm, tag, info.group);
    if (!form) continue;
    // 名詞複數：只用字庫例句中實際出現過的複數形，避免把不可數名詞變成複數
    if ((tag === 'plural' || (tag === 's' && info.group === 'n')) && !ix.attested.has(form)) continue;
    // 冠詞 a／an 必須與誘答的開頭發音一致
    if (article === 'an' && !/^[aeio]/.test(form)) continue;
    if (article === 'a' && (/^[aeiou]/.test(form) || /^(hour|honest|honou?r|heir)/.test(form))) continue;
    if (sentTokens.has(form) || sentTokens.has(c.tnorm)) continue;
    if (!c.clean || sigOverlap(knownSig(ix, c.target), knownS)) continue;
    seen.add(c.tnorm);
    let score = -Math.abs(form.length - surface.length) * 0.3;
    if (c.part === 'vocab') score += 0.6;
    if (lookAlike(c.target, info.target)) score += 1.2;
    cands.push({ ...c, form, score });
  }
  const lookA = cands.filter(c => lookAlike(c.target, info.target)).sort((a, b) => b.score - a.score).slice(0, 1);
  const pool = lookA.concat(cands.filter(c => !lookAlike(c.target, info.target)));
  const picked = pickDistractors(pool, 3, rnd, {
    correctLen: surface.length, lenOf: c => c.form.length,
    mutualOk: (a, b) => a.tnorm !== b.tnorm && !sameFamily(a.target, b.target) && !zhOverlap(a.gloss, b.gloss),
  });
  if (!picked) return { ok: false, reason: 'no-distractors' };
  const fl = formLabel(tag, info.group);
  const q = baseRecord(type, info, {
    source: 'example-auto',
    questionText: blankText(en, f.spans),
    options: [optOfInfo(info, capLike(surface.toLowerCase(), surface))].concat(picked.map(c => optOfInfo(c, capLike(c.form, surface)))),
    correctAnswer: capLike(surface.toLowerCase(), surface),
    acceptedAnswers: [surface],
    form: tag, lemma: info.tnorm, group: info.group,
    explanation: `空格需要${POS_GROUP_LABEL[info.group]}${paren(info.posLabel)}的${fl}；答案 ${surface} 是 ${info.target}「${info.brief}」的${fl}。`
      + `四個選項都是${POS_GROUP_LABEL[info.group]}的${fl}，需依上下文與中文翻譯判斷字義。`,
  });
  return { ok: true, q };
}

/* ------------------------------ 5. 英文例句填空 ------------------------------ */
export function genClozeTyping(ix, info) {
  const type = 'cloze-typing';
  if (!info.cleanTarget) return { ok: false, reason: 'target-not-clean' };
  const en = info.s.example && info.s.example.en;
  const zh = info.s.example && info.s.example.zh;
  if (!en || !zh) return { ok: false, reason: 'no-example' };
  const cz = makeCloze(en, info.target, info.s.pos);
  if (!cz.ok) return { ok: false, reason: 'cloze-' + cz.reason };
  if (cz.count !== 1) return { ok: false, reason: 'multiple-blanks' };
  const f = findTarget(en, info.target, info.s.pos);
  const surface = cz.answer;
  if (/[^A-Za-z' ’-]/.test(surface)) return { ok: false, reason: 'surface-not-clean' };
  if (leaks(en, f.spans, info.target)) return { ok: false, reason: 'leak' };
  const words = surface.split(/\s+/);
  const tag = info.single && info.group ? classifyForm(info.tnorm, surface.toLowerCase(), info.group) : null;
  const q = baseRecord(type, info, {
    source: 'example-auto',
    questionText: blankText(en, f.spans),
    correctAnswer: surface.replace(/’/g, "'"),
    acceptedAnswers: [surface.replace(/’/g, "'")],
    hint: { first: words.map(w => w[0]).join(' '), words: words.length, length: words.length === 1 ? surface.length : null },
    form: tag, lemma: info.single ? info.tnorm : null, group: info.single ? info.group : 'phr',
    explanation: `空格答案是 ${surface}(${info.target}「${info.brief || info.s.text}」${tag && tag !== 'base' ? '的' + formLabel(tag, info.group) : ''})。`,
  });
  return { ok: true, q };
}

/* ------------------------------ 8. 詞性辨識 ------------------------------ */
export const POS_OPTIONS = [
  { key: 'n', text: '名詞(n.)' }, { key: 'v', text: '動詞(v.)' }, { key: 'adj', text: '形容詞(adj.)' }, { key: 'adv', text: '副詞(adv.)' },
];
export function genPosChoice(ix, info) {
  const type = 'pos-choice';
  if (!info.single || !info.cleanTarget) return { ok: false, reason: 'not-single-word' };
  if (!['n', 'v', 'adj', 'adv'].includes(info.group)) return { ok: false, reason: 'pos-ambiguous' };
  const en = info.s.example && info.s.example.en;
  if (!en) return { ok: false, reason: 'no-example' };
  const f = findTarget(en, info.target, info.s.pos);
  if (!f.ok) return { ok: false, reason: 'cloze-' + f.reason };
  if (f.spans.length !== 1) return { ok: false, reason: 'multiple-occurrences' };
  const surface = f.surface;
  const tag = classifyForm(info.tnorm, surface.toLowerCase(), info.group);
  const prev = prevToken(en, f.spans[0][0]);
  if (info.group === 'v') {
    if (!tag) return { ok: false, reason: 'form-unknown' };
    if (['ing', 'ed', 'pp', 'past'].includes(tag) && (prev === null || DET_PREP.has(prev))) return { ok: false, reason: 'participle-ambiguous' };
    if (tag === 'base' && prev && DET_PREP.has(prev) && !['to'].includes(prev)) return { ok: false, reason: 'context-ambiguous' };
  } else if (info.group === 'n') {
    if (tag !== 'base' && tag !== 'plural') return { ok: false, reason: 'form-unknown' };
    if (prev && MODALS.has(prev)) return { ok: false, reason: 'context-ambiguous' };
  } else if (tag !== 'base') return { ok: false, reason: 'form-unknown' };
  const correct = POS_OPTIONS.find(o => o.key === info.group);
  const q = baseRecord(type, info, {
    source: 'example-auto',
    questionText: en,
    spans: f.spans,
    options: [{ text: correct.text }].concat(POS_OPTIONS.filter(o => o.key !== info.group).map(o => ({ text: o.text }))),
    correctAnswer: correct.text,
    acceptedAnswers: [correct.text],
    highlight: surface,
    multiPos: !!(info.e._ && info.e._.multiPos),
    explanation: `例句中的 ${surface} 是${POS_GROUP_LABEL[info.group]}(字庫標示 ${info.posLabel})，字義為「${info.brief || info.s.text}」。`
      + (info.e._ && info.e._.multiPos ? `${info.e.headword} 在字庫中有多種詞性：${(info.e.pos || []).join('、')}。` : ''),
  });
  return { ok: true, q };
}

/* ------------------------------ 9. 多義字辨識 ／ 10. 熟字僻義 ------------------------------ */
export function genPolysemy(ix, info, { rare = false, exclude = null } = {}) {
  const type = rare ? 'rare-sense' : 'polysemy';
  if (!info.clean || !info.cleanTarget || !info.group) return { ok: false, reason: 'gloss-not-clean' };
  const en = info.s.example && info.s.example.en;
  if (!en) return { ok: false, reason: 'no-example' };
  const f = findTarget(en, info.target, info.s.pos);
  if (!f.ok) return { ok: false, reason: 'cloze-' + f.reason };
  const same = (ix.byTarget.get(info.tnorm) || []).filter(c => c.senseId !== info.senseId && c.clean && c.group);
  /*
    同一個字的其他字義只在「詞性不同」時才可當誘答：字庫同詞性的字義常是細微差別(例：retain 記住／保留、emerge 浮現／顯露)，
    放在一起會出現兩個合理答案。詞性不同時，例句的文法位置可以確定唯一答案。
    其餘選項取自其他字詞的同詞性字義(且不是本字任何已知字義)。
  */
  const distinct = [];
  same.forEach(c => {
    if (c.group === info.group) return;
    if (zhOverlap(c.gloss, info.gloss)) return;
    if (distinct.some(d => zhOverlap(d.gloss, c.gloss) || d.group === c.group)) return;
    distinct.push(c);
  });
  let orig = null;
  if (rare) {
    if (info.kind === 'original') return { ok: false, reason: 'not-extended' };
    orig = distinct.find(c => c.kind === 'original');
    if (!orig) return { ok: false, reason: 'no-distinct-original' };
  }
  if (distinct.length < 1) return { ok: false, reason: 'too-few-senses' };
  const rnd = rngFor(type + info.senseId);
  let chosen = rare ? [orig].concat(shuffle(distinct.filter(c => c !== orig), rnd)).slice(0, 2) : shuffle(distinct.slice(), rnd).slice(0, 2);
  // exclude(Phase 8.2.1，只有 quality-fixes.json 指定的題目才會傳入)：不可當誘答的其他字詞
  const extra = shuffle(ix.infos.filter(c => c.clean && c.cleanTarget && c.group === info.group && c.pk === info.pk && c.tnorm !== info.tnorm
    && !sameFamily(c.target, info.target) && !overlapsWord(ix, c.gloss, info.target) && !(exclude && exclude.has(c.tnorm))), rnd);
  for (const c of extra) {
    if (chosen.length >= 3) break;
    if (chosen.every(d => !zhOverlap(d.gloss, c.gloss) && d.tnorm !== c.tnorm)) chosen.push(c);
  }
  if (chosen.length < 3) return { ok: false, reason: 'no-distractors' };
  const label = c => `${c.posLabel ? c.posLabel + ' ' : ''}${c.gloss}`;
  const texts = [label(info)].concat(chosen.map(label));
  if (new Set(texts).size !== 4) return { ok: false, reason: 'duplicate-options' };
  const q = baseRecord(type, info, {
    source: 'example-auto',
    // 熟字僻義：字庫沒有字頻資料，無法自動判斷哪個字義「常見」、哪個「少見」(例：taste 的學測一般字義「喜好」反而是較少見的字義)，
    // 因此只產生候選題，必須經教師審查通過後才會出現在學生的測驗中。
    ...(rare ? { reviewStatus: 'pending', validationStatus: 'warning', reviewNote: '需由教師確認「熟字」與「僻義」的判定' } : {}),
    questionText: en,
    spans: f.spans,
    highlight: f.surface,
    options: [optOfInfo(info, label(info))].concat(chosen.map(c => optOfInfo(c, label(c)))),
    correctAnswer: label(info),
    acceptedAnswers: [label(info)],
    sameWordOptions: chosen.filter(c => c.tnorm === info.tnorm).map(c => c.senseId),
    explanation: `例句中的 ${f.surface} 是「${info.gloss}」${paren(info.posLabel)}。`
      + (rare && orig ? `${info.target} 的學測一般字義是「${orig.gloss}」，本題考的是熟字僻義。` : '')
      + `其他選項中，同一個字的字義詞性與例句用法不同；其餘選項是其他字詞的字義。`,
  });
  return { ok: true, q };
}

/* ------------------------------ 11. 英文與中文配對(每個字義一筆配對資料，測驗時四組一題) ------------------------------ */
export function genMatchingItem(ix, info) {
  if (!info.clean || !info.cleanTarget || !info.group) return { ok: false, reason: 'gloss-not-clean' };
  if (info.target.split(' ').length > 4) return { ok: false, reason: 'too-long' };
  const q = baseRecord('matching', info, {
    questionText: info.target,
    correctAnswer: info.gloss,
    acceptedAnswers: [info.gloss],
    explanation: `${info.target}${paren(info.posLabel)}：${info.gloss}`,
  });
  q.translation = '';
  return { ok: true, q };
}
/* 組成一題配對：四組字義彼此不重疊、英文不同詞族，且任一英文的已知字義都不會對到其他組的中文 */
export function composeMatching(ix, items, rnd, size = 4) {
  const chosen = [];
  for (const it of items) {
    const info = ix.byId.get(it.senseId);
    if (!info) continue;
    // avoidWith(Phase 8.2，建置題庫時由 quality-fixes.json 的 matchingConflicts 加入)：字義相近、不可放在同一組的字詞
    const avoid = it.avoidWith || [];
    const ok = chosen.every(c => c.info.entryId !== info.entryId && c.info.tnorm !== info.tnorm && !sameFamily(c.info.target, info.target)
      && !zhOverlap(c.info.gloss, info.gloss)
      && !overlapsWord(ix, info.gloss, c.info.target) && !overlapsWord(ix, c.info.gloss, info.target)
      && !avoid.includes(c.info.tnorm) && !(c.it.avoidWith || []).includes(info.tnorm));
    if (ok) chosen.push({ it, info });
    if (chosen.length >= size) break;
  }
  if (chosen.length < size) return null;
  const order = shuffle(chosen.map((_, i) => i), rnd);
  return {
    pairs: chosen.map(c => ({ senseId: c.info.senseId, entryId: c.info.entryId, word: c.info.target, pos: c.info.posLabel, meaning: c.info.gloss, questionId: c.it.questionId })),
    meaningOrder: order, // 中文欄位的顯示順序(pairs 的索引)
  };
}

/* ------------------------------ 12. 介系詞 ------------------------------ */
export function genPreposition(ix, info) {
  const type = 'preposition';
  if (!info.cleanTarget || info.single) return { ok: false, reason: 'not-phrase' };
  if (!info.clean) return { ok: false, reason: 'gloss-not-clean' };
  const toks = info.tnorm.split(' ');
  const idxs = toks.map((t, i) => (PREP_SET.has(t) ? i : -1)).filter(i => i >= 0);
  if (idxs.length !== 1) return { ok: false, reason: idxs.length ? 'multiple-preps' : 'no-prep' };
  const pi = idxs[0];
  if (toks.length < 2) return { ok: false, reason: 'not-phrase' };
  const en = info.s.example && info.s.example.en;
  if (!en) return { ok: false, reason: 'no-example' };
  const f = findTarget(en, info.target, null);
  if (!f.ok) return { ok: false, reason: 'cloze-' + f.reason };
  if (f.spans.length !== 1) return { ok: false, reason: 'multiple-occurrences' };
  // 在例句中找出片語裡的那個介系詞位置
  const [s0, e0] = f.spans[0];
  const seg = en.slice(s0, e0);
  const re = /[A-Za-z’']+/g;
  let m, k = 0, span = null;
  while ((m = re.exec(seg)) !== null) { if (k === pi) { span = [s0 + m.index, s0 + m.index + m[0].length]; break; } k++; }
  if (!span || normEn(en.slice(span[0], span[1])) !== toks[pi]) return { ok: false, reason: 'prep-not-located' };
  const correct = toks[pi];
  // 排除：換成該介系詞後也是字庫中的片語(可能是另一個正確說法)
  const entryTexts = normEn((info.e.senses || []).map(s => `${s.text} ${s.form || ''}`).join(' ； ') + ' ' + info.e.headword);
  const alt = p => { const t = toks.slice(); t[pi] = p; return t.join(' '); };
  const altOk = p => {
    const phrase = alt(p);
    if (ix.byTarget.has(phrase) || ix.glossesOf.has(phrase)) return false;
    if (entryTexts.includes(phrase)) return false;
    const rest = toks.filter((_, i) => i !== pi).join(' ');
    if (new RegExp(`${rest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+${correct}\\s*/\\s*${p}|${correct}\\s*/\\s*${p}`).test(entryTexts)) return false;
    return true;
  };
  const rnd = rngFor(type + info.senseId);
  const close = new Set(PREP_CLOSE[correct] || []);
  const pool = (PREP_CONFUSE[correct] || ['in', 'on', 'at', 'for', 'to', 'with']).concat(PREP_FALLBACK)
    .filter((p, i, a) => a.indexOf(p) === i && p !== correct && !close.has(p) && altOk(p));
  if (pool.length < 3) return { ok: false, reason: 'no-distractors' };
  const picked = shuffle(pool.slice(0, 5), rnd).slice(0, 3);
  const surf = en.slice(span[0], span[1]);
  const opts = [correct].concat(picked).map(p => ({ text: capLike(p, surf) }));
  const q = baseRecord(type, info, {
    source: 'example-auto',
    questionText: blankText(en, [span]),
    phrase: info.target, phraseBlank: toks.map((t, i) => (i === pi ? '___' : t)).join(' '),
    options: opts.map((o, i) => (i === 0 ? { text: o.text, senseId: info.senseId } : { text: o.text })),
    correctAnswer: capLike(correct, surf),
    acceptedAnswers: [capLike(correct, surf)],
    explanation: `片語 ${info.target} 的意思是「${info.gloss}」。`,
  });
  return { ok: true, q };
}

/* ------------------------------ 全部題型 ------------------------------ */
/*
  opts(只有建置題庫時由 data/quiz/quality-fixes.json 提供)：
    exclude：Set<正規化英文>，這一題不可使用的誘答(Phase 8.2 人工審查發現「誘答在句中也可能成立」時使用)。
  其他題目不受影響：每題的隨機種子仍是「題型＋字義 ID」，候選清單只在被指定的那一題改變。
*/
export const GENERATORS = {
  'meaning-choice': (ix, i, o = {}) => genMeaningChoice(ix, i, { exclude: o.exclude || null }),
  'word-choice': (ix, i, o = {}) => genWordChoice(ix, i, { exclude: o.exclude || null }),
  'spelling': (ix, i) => genSpelling(ix, i),
  'cloze-choice': (ix, i, o = {}) => genClozeChoice(ix, i, { exclude: o.exclude || null }),
  'cloze-typing': (ix, i) => genClozeTyping(ix, i),
  'listening': (ix, i, o = {}) => genMeaningChoice(ix, i, { listening: true, exclude: o.exclude || null }),
  'listen-spell': (ix, i) => genSpelling(ix, i, { listening: true }),
  'pos-choice': (ix, i) => genPosChoice(ix, i),
  'polysemy': (ix, i, o = {}) => genPolysemy(ix, i, { exclude: o.exclude || null }),
  'rare-sense': (ix, i, o = {}) => genPolysemy(ix, i, { rare: true, exclude: o.exclude || null }),
  'matching': (ix, i) => genMatchingItem(ix, i),
  'preposition': (ix, i) => genPreposition(ix, i),
};

/*
  答案位置(A～D)平均且隨機：n 題、每題 4 個選項。
  每個位置的次數相差最多 1；連續相同答案最多 maxRun 題(預設 2，允許少量連續但避免規律)。
*/
export function balancedPositions(n, rnd, k = 4, maxRun = 2) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const counts = new Array(k).fill(Math.floor(n / k));
    const extra = shuffle([...Array(k).keys()], rnd).slice(0, n % k);
    extra.forEach(i => counts[i]++);
    const out = [];
    let ok = true;
    for (let i = 0; i < n; i++) {
      const run = (p) => { let r = 0; for (let j = out.length - 1; j >= 0 && out[j] === p; j--) r++; return r; };
      const allowed = [...Array(k).keys()].filter(p => counts[p] > 0 && run(p) < maxRun);
      if (!allowed.length) { ok = false; break; }
      // 依剩餘次數加權，避免最後只剩同一個位置
      const total = allowed.reduce((s, p) => s + counts[p], 0);
      let r = rnd() * total, pick = allowed[0];
      for (const p of allowed) { r -= counts[p]; if (r <= 0) { pick = p; break; } }
      out.push(pick); counts[pick]--;
    }
    if (ok) return out;
  }
  // 理論上不會發生；保險起見回傳單純輪替
  return Array.from({ length: n }, (_, i) => i % k);
}
