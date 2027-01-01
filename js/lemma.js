/* ==========================================================================
   字庫搜尋：由變化形找回原形 (純計算，不操作畫面)
   - 動詞：stepping → step、struck → strike、was → be、could → can。
   - 名詞複數：children → child、boxes → box、criteria → criterion。只處理有可數字義的名詞 (教材的 countability)。
   - 形容詞及副詞的比較級、最高級：bigger → big、worst → bad。只處理 COMPARABLE 及 IRREGULAR_CMP 列出的字
     (beautiful 一類用 more／most 的字沒有 -er／-est 形式，不列入)。
   - 從每個詞條「產生」正確的變化形再反查，不用去字尾的方式猜測，因此 hoped 只會找到 hope (不會找到 hop)、
     seed 不會找到 see。
   - 不規則變化沿用單字卡的同一份表 (js/flashcards/cloze.js)。該表及 js/quiz/inflect.js 也用於正式題庫的組題，
     不可為了搜尋而修改；搜尋需要而該表沒有的寫法一律補在這裡。
   ========================================================================== */
import { IRREGULAR_VERB_SOURCE, IRREGULAR_PLURAL_SOURCE } from './flashcards/cloze.js';
import { doublesFinal, thirdPerson, FORM_LABEL } from './quiz/inflect.js';

const words = s => new Set(s.trim().split(/\s+/));
const rows = s => s.split('|').map(x => x.trim()).filter(Boolean).map(x => x.split(/\s+/).map(y => y.split('/')));

/* 不規則動詞補充：原形 過去式 過去分詞 (多種寫法以 / 分隔；同一動詞以這裡為準) */
const MORE_IRREGULAR = `abide abided/abode abided/abode|bid bid/bade bid/bidden|broadcast broadcast/broadcasted broadcast/broadcasted|
clothe clothed/clad clothed/clad|dive dived/dove dived|fit fitted/fit fitted/fit|forecast forecast/forecasted forecast/forecasted|
input input/inputted input/inputted|knit knitted/knit knitted/knit|mow mowed mowed/mown|output output/outputted output/outputted|
overdo overdid overdone|plead pleaded/pled pleaded/pled|saw sawed sawed/sawn|shave shaved shaved/shaven|slay slew slain|
sneak sneaked/snuck sneaked/snuck|spotlight spotlighted/spotlit spotlighted/spotlit|sweat sweated/sweat sweated/sweat|
thrive thrived/throve thrived/thriven|wed wedded/wed wedded/wed|wet wetted/wet wetted/wet`;
const IRREGULAR = new Map();
rows(IRREGULAR_VERB_SOURCE + '|' + MORE_IRREGULAR).forEach(([[base], past, pp]) => IRREGULAR.set(base, { past, pp }));

/* 情態助動詞只有過去式，沒有 -s／-ed／-ing (can 另有動詞「裝罐」，規則變化照常產生) */
export const MODAL_PAST = { can: 'could', may: 'might', shall: 'should', will: 'would' };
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

/* 過去式與過去分詞的全部寫法 (含與原形相同者，例：put、read)：{ past: [...], pp: [...] }；字庫的動詞三態也用這裡 (js/verbforms.js) */
export function pastForms(w) {
  if (IRREGULAR.has(w)) return IRREGULAR.get(w);
  const eds = /e$/.test(w) ? [w + 'd'] : /[^aeiou]y$/.test(w) ? [w.slice(0, -1) + 'ied'] : stems(w).map(s => s + 'ed');
  return { past: eds, pp: eds };
}

/* 單一動詞的全部變化形：Map<字形, Set<'now'｜'s'｜'past'｜'pp'｜'ing'>>；不含與原形相同的字形 (put、read) */
export function verbInflections(base) {
  const w = String(base);
  const out = new Map();
  const add = (form, tag) => { if (form === w) return; if (!out.has(form)) out.set(form, new Set()); out.get(form).add(tag); };
  if (!/^[a-z]+$/.test(w) || NO_FORMS.has(w)) return out;    // O.K.、OK 等寫法沒有可靠的變化形
  if (w === 'be') { BE_FORMS.forEach(([f, t]) => add(f, t)); return out; }

  add(w === 'photo' ? 'photos' : thirdPerson(w), 's');

  const ed = pastForms(w);
  ed.past.forEach(f => add(f, 'past')); ed.pp.forEach(f => add(f, 'pp'));

  if (/ie$/.test(w)) add(w.slice(0, -2) + 'ying', 'ing');
  else if (/(ee|ye|oe)$/.test(w)) add(w + 'ing', 'ing');
  else if (/e$/.test(w)) { add(w.slice(0, -1) + 'ing', 'ing'); if (KEEP_E.has(w)) add(w + 'ing', 'ing'); }
  else stems(w).forEach(s => add(s + 'ing', 'ing'));
  return out;
}

/* ---------- 名詞複數 ---------- */
/* 不規則複數補充：單數 複數 (多種寫法以 / 分隔；同一名詞以這裡為準) */
const MORE_PLURALS = `aquarium aquariums/aquaria|auditorium auditoriums/auditoria|buffalo buffaloes/buffalos/buffalo|bureau bureaus/bureaux|
cargo cargoes/cargos|chairperson chairpersons/chairpeople|chili chilies/chillies/chilis|criterion criteria|curriculum curricula/curriculums|
deer deer|dwarf dwarfs/dwarves|echo echoes|fish fish/fishes|focus focuses/foci|formula formulas/formulae|forum forums/fora|go goes|
gymnasium gymnasiums/gymnasia|hero heroes|hippopotamus hippopotamuses/hippopotami|housewife housewives|index indexes/indices|mango mangoes/mangos|
maximum maximums/maxima|medium media/mediums|minimum minimums/minima|monarch monarchs|mosquito mosquitoes/mosquitos|motto mottoes/mottos|
nucleus nuclei|octopus octopuses/octopi|penny pennies/pence|person people/persons|potato potatoes|quiz quizzes|radius radii/radiuses|
referendum referendums/referenda|salesperson salespeople/salespersons|scarf scarves/scarfs|spectrum spectra/spectrums|
spokesperson spokespeople/spokespersons|stadium stadiums/stadia|stepchild stepchildren|stomach stomachs|tomato tomatoes|
tornado tornadoes/tornados|vacuum vacuums/vacua|veto vetoes|volcano volcanoes/volcanos|wharf wharves/wharfs|zero zeros/zeroes`;
const PLURALS = new Map();
rows(IRREGULAR_PLURAL_SOURCE + '|' + MORE_PLURALS).forEach(([[base], pl]) => PLURALS.set(base, pl));
/* 單複數同形，或本身已是複數、沒有複數寫法 */
const NO_PLURAL = words(`aircraft criteria east headquarters meanwhile means media no nope north offspring once prey series sheep shrimp somebody someone south
  spacecraft species underneath upstairs west while yeah`);

export function nounPlurals(base) {
  const w = String(base).toLowerCase();                      // T-shirt、TV 的複數以小寫比對
  if (!/^[a-zé]+(-[a-z]+)*$/.test(w) || NO_PLURAL.has(w)) return [];
  if (PLURALS.has(w)) return PLURALS.get(w).filter(f => f !== w);
  if (/(^|[^u])man$/.test(w)) return [w.slice(0, -2) + 'en'];  // man、woman、fireman (不含 human)
  if (/sis$/.test(w)) return [w.slice(0, -2) + 'es'];         // crisis、analysis
  if (/(s|x|z|ch|sh)$/.test(w)) return [w + 'es'];
  if (/[^aeiou]y$/.test(w)) return [w.slice(0, -1) + 'ies'];
  return [w + 's'];
}

/* ---------- 形容詞／副詞的比較級與最高級 ---------- */
const IRREGULAR_CMP = new Map(rows(`bad worse worst|badly worse worst|good better best|ill worse worst|many more most|much more most|well better best|
little less/littler least/littlest|far farther/further farthest/furthest|old older/elder oldest/eldest|
cruel crueler/crueller cruelest/cruellest|dry drier driest|shy shyer/shier shyest/shiest|sly slyer/slier slyest/sliest`)
  .map(([[base], cmp, sup]) => [base, { cmp, sup }]));
const COMPARABLE = words(`able acute ample angry apt bald bare big bitter black blind blond bloody blue blunt bold brave brief bright broad brown bulky
  busy calm cheap chilly chubby clean clear clever close cloudy clumsy coarse cold common cool costly cozy crazy crispy crude crunchy cute
  damp dark deadly deaf dear deep dense dim dirty dizzy drowsy dull dumb dusty early easy empty faint fair fancy fast fat feeble few fierce fine
  firm fit flat foggy fond foul frank free fresh friendly full funny gay gentle glad gloomy grand grassy grave gray greasy great greedy green
  grim gross guilty handsome handy happy hard harsh hasty healthy hearty heavy high hoarse hollow holy hot huge humble hungry icy idle jolly
  juicy keen kind large late lazy lean lengthy light likely lively lofty lonely long loose loud lousy lovely low lucky lush mad mature mean
  merry messy mighty mild moist moody muddy narrow nasty naughty near neat needy new nice noble noisy odd pale petty pink plain pleasant
  polite poor pretty profound proud pure queer quick quiet rainy rare rash raw ready red remote rich ripe risky rocky rough round rude rusty sad
  safe salty scarce scary severe sexy shabby shady shallow sharp shiny short sick silly simple sincere skinny sleepy slender slight slim
  slippery sloppy slow small smart smooth sneaky snowy soft soon sore sorry sour spicy stable stale steady steep sticky stiff still stingy stormy
  straight strange strict strong stupid sturdy subtle sunny sure sweet swift tall tame tasty tender tense thick thin thirsty tidy tight tiny
  tough tricky true ugly vague vain vast warm wary weak wealthy weary weird wet white wicked wide wild windy wise witty worthy yellow young`);

/* 有 -er／-est 形式的字：{ cmp: [...], sup: [...] }；沒有時回傳 null */
export function comparisonForms(base) {
  const w = String(base);
  if (IRREGULAR_CMP.has(w)) return IRREGULAR_CMP.get(w);
  if (!COMPARABLE.has(w)) return null;
  const stem = /e$/.test(w) ? w.slice(0, -1) : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'i' : doublesFinal(w) === true ? w + w[w.length - 1] : w;
  return { cmp: [stem + 'er'], sup: [stem + 'est'] };
}
export const COMPARABLE_WORDS = Object.freeze([...COMPARABLE, ...IRREGULAR_CMP.keys()]);

/* ---------- 反查 ---------- */
/* 一個字形可能同時是名詞複數與動詞第三人稱單數 (steps)，依序全部列出 */
function labelOf(tags) {
  const out = [];
  if (tags.has('plural')) out.push(FORM_LABEL.plural);
  if (tags.has('cmp')) out.push(FORM_LABEL.cmp);
  if (tags.has('sup')) out.push(FORM_LABEL.sup);
  if (tags.has('past') && tags.has('pp')) out.push(FORM_LABEL.ed);
  else if (tags.has('past')) out.push(FORM_LABEL.past);
  else if (tags.has('pp')) out.push(FORM_LABEL.pp);
  if (tags.has('ing')) out.push(FORM_LABEL.ing);
  if (tags.has('s')) out.push(FORM_LABEL.s);
  if (tags.has('now')) out.push('現在式');
  return out.join('／');
}

const hasGroup = (e, codes, group) => (e.pos || []).some(p => codes.includes(p)) || (e.senses || []).some(s => s._ && s._.posGroups.has(group));
const formsOf = e => (e.variants && e.variants.length ? e.variants : [e.headword]);
const nounInParens = e => /\(n\.\)/.test(e.officialPos || '');   // agree(ment)：第一個詞形是動詞，其餘是名詞

/* 詞條中作動詞用的詞形；沒有動詞字義時為空陣列 */
export function verbBases(e) {
  if (!hasGroup(e, ['v'], 'v')) return [];
  return nounInParens(e) ? formsOf(e).slice(0, 1) : formsOf(e);
}
function nounBases(e) {
  if (!hasGroup(e, ['n'], 'n')) return [];
  const senses = (e.senses || []).filter(s => s._ && s._.posGroups.has('n'));
  if (senses.length && !senses.some(s => !s.grammar || ['countable', 'both'].includes(s.grammar.countability))) return [];   // 只有不可數或只用複數的字義
  if (nounInParens(e)) return formsOf(e).slice(1);
  return /\(s\)$/.test(e.headword) ? formsOf(e).slice(0, 1) : formsOf(e);   // glove(s)：第二個詞形已是複數
}
function comparableBases(e) {
  return hasGroup(e, ['adj', 'adv'], 'adj') || hasGroup(e, [], 'adv') ? formsOf(e) : [];
}

const cache = new WeakMap();
function indexFor(data) {
  let idx = cache.get(data);
  if (idx) return idx;
  idx = new Map();                                           // 變化形 → Map<entryId, { base, tags }>
  const put = (form, e, base, tag) => {
    if (!idx.has(form)) idx.set(form, new Map());
    const m = idx.get(form);
    if (!m.has(e.entryId)) m.set(e.entryId, { base, tags: new Set() });
    m.get(e.entryId).tags.add(tag);
  };
  (data.allEntries || data.entries).forEach(e => {
    if (Object.hasOwn(MODAL_PAST, e.headword) && (e.pos || []).includes('aux')) put(MODAL_PAST[e.headword], e, e.headword, 'past');
    verbBases(e).forEach(base => verbInflections(base).forEach((tags, form) => tags.forEach(t => put(form, e, base, t))));
    nounBases(e).forEach(base => nounPlurals(base).forEach(form => put(form, e, base, 'plural')));
    comparableBases(e).forEach(base => {
      const c = comparisonForms(base);
      if (c) { c.cmp.forEach(f => put(f, e, base, 'cmp')); c.sup.forEach(f => put(f, e, base, 'sup')); }
    });
  });
  cache.set(data, idx);
  return idx;
}

const NONE = new Map();
/* nq＝已正規化 (小寫) 的查詢字串，須與變化形完整相符。回傳 Map<entryId, { base, tags }> (第一次使用時才建立反查表) */
export function lemmaHits(data, nq) {
  return (nq && /^[a-zé]+(-[a-z]+)*$/.test(nq) && indexFor(data).get(nq)) || NONE;
}
/* 畫面說明用：同一原形合併 (chair 有兩個詞條)、變化種類相同的原形列在一起 (more → many、much)：[{ bases, label }] */
export function describeLemmas(list) {
  const byBase = new Map();
  list.forEach(x => { if (!byBase.has(x.base)) byBase.set(x.base, new Set()); x.tags.forEach(t => byBase.get(x.base).add(t)); });
  const byLabel = new Map();
  byBase.forEach((tags, base) => { const l = labelOf(tags); byLabel.set(l, (byLabel.get(l) || []).concat(base)); });
  return [...byLabel].map(([label, bases]) => ({ bases, label }));
}
