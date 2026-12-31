/* ==========================================================================
   字庫搜尋：由動詞變化形找回原形 (純計算，不操作畫面)
   - 例：stepping → step、struck → strike、was → be、could → can。
   - 只處理官方詞性或已核准字義含動詞 (及情態助動詞) 的詞條；從每個動詞「產生」正確的變化形再反查，
     不用去字尾的方式猜測，因此 hoped 只會找到 hope (不會找到 hop)、seed 不會找到 see。
   - 不規則動詞沿用單字卡的同一份表 (js/flashcards/cloze.js)。該表及 js/quiz/inflect.js 也用於正式題庫的組題，
     不可為了搜尋而修改；搜尋需要而該表沒有的寫法一律補在這裡。
   ========================================================================== */
import { IRREGULAR_VERB_SOURCE } from './flashcards/cloze.js';
import { doublesFinal, thirdPerson, FORM_LABEL } from './quiz/inflect.js';

const words = s => new Set(s.trim().split(/\s+/));

/* 不規則動詞補充：原形 過去式 過去分詞 (多種寫法以 / 分隔；同一動詞以這裡為準) */
const MORE_IRREGULAR = `abide abided/abode abided/abode|bid bid/bade bid/bidden|broadcast broadcast/broadcasted broadcast/broadcasted|
clothe clothed/clad clothed/clad|dive dived/dove dived|fit fitted/fit fitted/fit|forecast forecast/forecasted forecast/forecasted|
input input/inputted input/inputted|knit knitted/knit knitted/knit|mow mowed mowed/mown|output output/outputted output/outputted|
overdo overdid overdone|plead pleaded/pled pleaded/pled|saw sawed sawed/sawn|shave shaved shaved/shaven|slay slew slain|
sneak sneaked/snuck sneaked/snuck|spotlight spotlighted/spotlit spotlighted/spotlit|sweat sweated/sweat sweated/sweat|
thrive thrived/throve thrived/thriven|wed wedded/wed wedded/wed|wet wetted/wet wetted/wet`;
const IRREGULAR = new Map();
(IRREGULAR_VERB_SOURCE + '|' + MORE_IRREGULAR).split('|').map(x => x.trim()).filter(Boolean).forEach(row => {
  const [base, past, pp] = row.split(/\s+/);
  IRREGULAR.set(base, { past: past.split('/'), pp: pp.split('/') });
});

/* 情態助動詞只有過去式，沒有 -s／-ed／-ing (can 另有動詞「裝罐」，規則變化照常產生) */
const MODAL_PAST = { can: 'could', may: 'might', shall: 'should', will: 'would' };
const BE_FORMS = [['am', 'now'], ['is', 'now'], ['are', 'now'], ['was', 'past'], ['were', 'past'], ['been', 'pp'], ['being', 'ing']];
/* 沒有詞形變化，或詞頭本身已是變化形 */
const NO_FORMS = words('beware underlying');

/* 多音節動詞的字尾子音：doublesFinal() 不確定時，預設不重複 (重音不在最後一個音節)；以下為例外 */
const DOUBLE = words('forbid transfer input output outfit overlap format handicap program up');
const SINGLE = words('layer');
/* 兩種拼法都通行 (英式／美式) */
const BOTH = words(`travel cancel model label signal fuel marvel quarrel equal total dial rival tunnel channel counsel towel parcel shovel
  pedal nickel spiral initial worship kidnap diagram combat benefit focus`);
const KEEP_E = words('age cue glue awe');   // ageing／aging、cueing／cuing…：兩種都通行

function stems(w) {
  if (/c$/.test(w)) return [w + 'k'];                       // panicked、picnicking
  const twice = w + w[w.length - 1];
  if (BOTH.has(w)) return [w, twice];
  if (DOUBLE.has(w)) return [twice];
  if (SINGLE.has(w)) return [w];
  return [doublesFinal(w) === true ? twice : w];
}

/* 單一動詞的全部變化形：Map<字形, Set<'now'｜'s'｜'past'｜'pp'｜'ing'>>；不含與原形相同的字形 (put、read) */
export function verbInflections(base) {
  const w = String(base);
  const out = new Map();
  const add = (form, tag) => { if (form === w) return; if (!out.has(form)) out.set(form, new Set()); out.get(form).add(tag); };
  if (!/^[a-z]+$/.test(w) || NO_FORMS.has(w)) return out;    // O.K.、OK 等寫法沒有可靠的變化形
  if (w === 'be') { BE_FORMS.forEach(([f, t]) => add(f, t)); return out; }

  add(w === 'photo' ? 'photos' : thirdPerson(w), 's');

  const ir = IRREGULAR.get(w);
  if (ir) { ir.past.forEach(f => add(f, 'past')); ir.pp.forEach(f => add(f, 'pp')); }
  else {
    const eds = /e$/.test(w) ? [w + 'd'] : /[^aeiou]y$/.test(w) ? [w.slice(0, -1) + 'ied'] : stems(w).map(s => s + 'ed');
    eds.forEach(f => { add(f, 'past'); add(f, 'pp'); });
  }

  if (/ie$/.test(w)) add(w.slice(0, -2) + 'ying', 'ing');
  else if (/(ee|ye|oe)$/.test(w)) add(w + 'ing', 'ing');
  else if (/e$/.test(w)) { add(w.slice(0, -1) + 'ing', 'ing'); if (KEEP_E.has(w)) add(w + 'ing', 'ing'); }
  else stems(w).forEach(s => add(s + 'ing', 'ing'));
  return out;
}

function labelOf(tags) {
  if (tags.has('past') && tags.has('pp')) return FORM_LABEL.ed;
  if (tags.has('past')) return FORM_LABEL.past;
  if (tags.has('pp')) return FORM_LABEL.pp;
  if (tags.has('ing')) return FORM_LABEL.ing;
  if (tags.has('s')) return FORM_LABEL.s;
  return '現在式';
}

/* 詞條中可做動詞的詞形：「agree(ment)」一類 (括號內為名詞) 只取第一個，「telephone/phone」一類全部都取 */
function verbBases(e) {
  const isVerb = (e.pos || []).includes('v') || (e.senses || []).some(s => s._ && s._.posGroups.has('v'));
  if (!isVerb) return [];
  const forms = e.variants && e.variants.length ? e.variants : [e.headword];
  return /\(n\.\)/.test(e.officialPos || '') ? forms.slice(0, 1) : forms;
}

const cache = new WeakMap();
function indexFor(data) {
  let idx = cache.get(data);
  if (idx) return idx;
  idx = new Map();                                           // 變化形 → Map<entryId, { base, label }>
  const put = (form, e, base, label) => { if (!idx.has(form)) idx.set(form, new Map()); const m = idx.get(form); if (!m.has(e.entryId)) m.set(e.entryId, { base, label }); };
  (data.allEntries || data.entries).forEach(e => {
    const modal = Object.hasOwn(MODAL_PAST, e.headword) && (e.pos || []).includes('aux') ? MODAL_PAST[e.headword] : null;
    if (modal) put(modal, e, e.headword, FORM_LABEL.past);
    verbBases(e).forEach(base => verbInflections(base).forEach((tags, form) => put(form, e, base, labelOf(tags))));
  });
  cache.set(data, idx);
  return idx;
}

const NONE = new Map();
/* nq＝已正規化 (小寫) 的查詢字串，須與變化形完整相符。回傳 Map<entryId, { base, label }> (第一次使用時才建立反查表) */
export function lemmaHits(data, nq) {
  return (nq && /^[a-z]+$/.test(nq) && indexFor(data).get(nq)) || NONE;
}
