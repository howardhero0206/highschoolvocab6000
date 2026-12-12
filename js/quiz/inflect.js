/* ==========================================================================
   Phase 5 自我測驗：詞形變化（純計算）
   - 判斷例句中的實際字形屬於哪一種變化（原形、第三人稱單數、過去式、過去分詞、現在分詞、複數、比較級…）。
   - 把誘答選項變成「同一種」詞形（例：答案是 abused → 誘答也要是 -ed 形式）。
   - 只在有把握時才產生字形；不確定（例：多音節字尾子音是否重複、-o／-f 結尾的複數、英美拼法不同）一律回傳 null，
     由出題程式改選其他誘答或略過該題，避免出現錯誤的英文。
   - 不規則動詞與複數沿用 Phase 3 單字卡的同一份表（js/flashcards/cloze.js）。
   ========================================================================== */
import { IRREGULAR_VERB_SOURCE, IRREGULAR_PLURAL_SOURCE } from '../flashcards/cloze.js';

/* 不規則動詞：base → { past:[...], pp:[...] } */
const IRR = new Map();
IRREGULAR_VERB_SOURCE.split('|').map(x => x.trim()).filter(Boolean).forEach(row => {
  const [base, past, pp] = row.split(/\s+/);
  IRR.set(base, { past: past.split('/'), pp: pp.split('/') });
});
const IRR_PAST = new Map(); // 字形 → 原形
IRR.forEach((v, base) => { v.past.forEach(f => IRR_PAST.set(f, base)); v.pp.forEach(f => IRR_PAST.set(f, base)); });
const IRR_PL = new Map();
IRREGULAR_PLURAL_SOURCE.split('|').map(x => x.trim()).filter(Boolean).forEach(row => {
  const [sg, pl] = row.split(/\s+/);
  IRR_PL.set(sg, pl);
});
export function isIrregularVerb(w) { return IRR.has(w); }
export function irregular(w) { return IRR.get(w) || null; }

const V = /[aeiou]/;
const cons = ch => /[a-z]/.test(ch) && !V.test(ch);
function syllables(w) { const m = w.replace(/e$/, '').match(/[aeiouy]+/g); return m ? m.length : 1; }

/* 多音節 CVC 結尾：需要重複字尾子音的動詞（重音在最後一個音節） */
const DOUBLE = new Set(('admit commit permit omit submit emit transmit remit occur prefer refer confer defer infer deter regret control '
  + 'patrol compel expel propel repel rebel excel acquit abhor incur recur concur outwit forget begin upset equip').split(' '));
/* 多音節 CVC 結尾：不重複子音（重音不在最後） */
const NO_DOUBLE = new Set(('visit open happen offer develop listen limit edit benefit target credit profit deposit exhibit inhabit inherit '
  + 'prohibit threaten widen gather enter suffer differ consider wonder answer discover cover deliver remember order bother alter filter '
  + 'register render conquer budget market vomit orbit audit cohabit solicit elicit fidget gallop murmur whisper wander water flatter '
  + 'flicker linger glimmer hover lower power shower recover discover uncover empower reckon beckon summon lessen strengthen lengthen '
  + 'frighten brighten lighten fasten soften harden broaden deepen sharpen awaken happen open reopen mention question pardon season '
  + 'iron caution ransom blossom bottom').split(' '));
/* 英美拼法不同（travelled／traveled 等）：不產生字形 */
const UKUS_DOUBLE = new Set('travel cancel model label signal fuel level marvel quarrel equal total dial duel rival tunnel channel pencil counsel worship kidnap'.split(' '));

/* 字尾子音是否重複：true／false／null（不確定） */
export function doublesFinal(w) {
  const n = w.length;
  if (n < 3) return false;
  if (UKUS_DOUBLE.has(w)) return null;
  if (DOUBLE.has(w)) return true;
  if (NO_DOUBLE.has(w)) return false;
  const a = w[n - 3], b = w[n - 2], c = w[n - 1];
  const cvc = (cons(a) || (a === 'u' && w[n - 4] === 'q')) && V.test(b) && cons(c) && !/[wxy]/.test(c);
  if (!cvc) return false;
  if (syllables(w) === 1) return true;
  return null;
}

export function thirdPerson(w) {
  if (w === 'be') return 'is';
  if (w === 'have') return 'has';
  if (w === 'do') return 'does';
  if (w === 'go') return 'goes';
  if (/(s|x|z|ch|sh)$/.test(w)) return w + 'es';
  if (/[^aeiou]y$/.test(w)) return w.slice(0, -1) + 'ies';
  if (/[^aeiou]o$/.test(w)) return w + 'es';
  return w + 's';
}
/* 規則動詞的 -ed（過去式＝過去分詞）；不確定時 null */
export function regularEd(w) {
  if (/e$/.test(w)) return w + 'd';
  if (/[^aeiou]y$/.test(w)) return w.slice(0, -1) + 'ied';
  if (/c$/.test(w)) return null;
  const d = doublesFinal(w);
  if (d === null) return null;
  return d ? w + w[w.length - 1] + 'ed' : w + 'ed';
}
export function ingForm(w) {
  if (w === 'be') return 'being';
  if (/ie$/.test(w)) return w.slice(0, -2) + 'ying';
  if (/(ee|ye|oe)$/.test(w)) return w + 'ing';
  if (/[^aeiou]e$/.test(w) || /[aiu]e$/.test(w)) return w.slice(0, -1) + 'ing';
  if (/c$/.test(w)) return null;
  const d = doublesFinal(w);
  if (d === null) return null;
  return d ? w + w[w.length - 1] + 'ing' : w + 'ing';
}
export function pastForm(w) { const ir = IRR.get(w); return ir ? (ir.past.length === 1 ? ir.past[0] : null) : regularEd(w); }
export function ppForm(w) { const ir = IRR.get(w); return ir ? (ir.pp.length === 1 ? ir.pp[0] : null) : regularEd(w); }

/* 名詞複數；-o、-f／-fe 結尾（potatoes／photos、knives／roofs）不確定時回傳 null */
export function pluralForm(w) {
  if (IRR_PL.has(w)) return IRR_PL.get(w);
  if (/(s|x|z|ch|sh)$/.test(w)) return w + 'es';
  if (/[^aeiou]y$/.test(w)) return w.slice(0, -1) + 'ies';
  if (/o$/.test(w) || /fe?$/.test(w)) return null;
  return w + 's';
}

/*
  判斷例句中實際字形 surface 相對於原形 lemma 的變化類型（只處理單字）。
  回傳：'base'｜'s'（第三人稱單數或名詞複數，依詞性）｜'past'｜'pp'｜'ed'（規則動詞，過去式＝過去分詞）｜'ing'｜'plural'｜'cmp'｜'sup'｜null（無法判斷）
*/
export function classifyForm(lemma, surface, group) {
  const w = String(lemma).toLowerCase(), s = String(surface).toLowerCase();
  if (s === w) return 'base';
  if (group === 'v') {
    const ir = IRR.get(w);
    if (ir) {
      const inPast = ir.past.includes(s), inPP = ir.pp.includes(s);
      if (inPast && inPP) return 'ed';
      if (inPast) return 'past';
      if (inPP) return 'pp';
    }
    if (s === thirdPerson(w)) return 's';
    if (s === ingForm(w) || s === w + 'ing' || s === w.replace(/e$/, '') + 'ing') return 'ing';
    if (!ir && (s === regularEd(w) || s === w + 'ed' || s === w + 'd' || (/[^aeiou]y$/.test(w) && s === w.slice(0, -1) + 'ied') || s === w + w[w.length - 1] + 'ed')) return 'ed';
    return null;
  }
  if (group === 'n') {
    if (IRR_PL.get(w) === s) return 'plural';
    if (s === w + 's' || s === w + 'es' || (/[^aeiou]y$/.test(w) && s === w.slice(0, -1) + 'ies')) return 'plural';
    return null;
  }
  if (group === 'adj' || group === 'adv') {
    if (s === w + 'er' || s === w + 'r' || s === w.replace(/y$/, 'ier')) return 'cmp';
    if (s === w + 'est' || s === w + 'st' || s === w.replace(/y$/, 'iest')) return 'sup';
    return null;
  }
  return null;
}

/* 依變化類型產生字形；不確定時回傳 null */
export function inflect(lemma, tag, group) {
  const w = String(lemma).toLowerCase();
  switch (tag) {
    case 'base': return w;
    case 's': return group === 'n' ? pluralForm(w) : thirdPerson(w);
    case 'plural': return pluralForm(w);
    case 'ing': return ingForm(w);
    case 'past': return pastForm(w);
    case 'pp': return ppForm(w);
    case 'ed': {
      // 規則動詞的 -ed：過去式與過去分詞相同；不規則動詞只在兩者相同時才可使用（例：built、kept）
      const ir = IRR.get(w);
      if (ir) return ir.past.length === 1 && ir.pp.length === 1 && ir.past[0] === ir.pp[0] ? ir.past[0] : null;
      return regularEd(w);
    }
    default: return null;
  }
}

export const FORM_LABEL = {
  base: '原形', s: '第三人稱單數', plural: '複數', past: '過去式', pp: '過去分詞', ed: '過去式／過去分詞', ing: '現在分詞／動名詞', cmp: '比較級', sup: '最高級',
};
/* 依詞性說明字形（題目解析用） */
export function formLabel(tag, group) {
  if (tag === 's') return group === 'n' ? '複數' : '第三人稱單數';
  if (tag === 'base') return group === 'n' ? '單數' : '原形';
  return FORM_LABEL[tag] || '';
}

/* 同一個字的所有常見字形（判斷「詞形錯誤」用；不含不確定的形式） */
export function allForms(lemma, group) {
  const w = String(lemma).toLowerCase();
  const out = new Set([w]);
  const add = x => { if (x) out.add(x); };
  if (group === 'v' || group === 'phr' || !group) {
    add(thirdPerson(w)); add(ingForm(w)); add(w + 'ing'); add(regularEd(w)); add(w + 'ed'); add(w + 'd');
    const ir = IRR.get(w); if (ir) { ir.past.forEach(add); ir.pp.forEach(add); }
    if (w === 'be') ['am', 'is', 'are', 'was', 'were', 'been', 'being'].forEach(add);
  }
  if (group === 'n' || !group) { add(pluralForm(w)); add(w + 's'); add(w + 'es'); }
  if (group === 'adj' || group === 'adv') { add(w + 'er'); add(w + 'est'); add(w.replace(/y$/, 'ier')); add(w.replace(/y$/, 'iest')); add('more ' + w); add('most ' + w); }
  return out;
}
export function baseOfIrregular(form) { return IRR_PAST.get(String(form).toLowerCase()) || null; }
