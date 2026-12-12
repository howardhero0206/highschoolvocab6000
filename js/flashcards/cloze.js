/* ==========================================================================
   例句挖空（Phase 3）：在例句中找出目標單字或片語（含詞形變化），並以空格取代。
   - 純計算模組，不操作畫面，也不修改字庫；可在 Node.js 單獨測試（lab/tests/unit-phase3.mjs）。
   - 只在「可靠」時才挖空：找不到目標、目標只出現在連字號複合字中、片語含 A／B 等代稱時，
     一律回傳 ok:false，由單字卡略過該卡片，絕不產生錯誤例句。
   - 詞形變化：規則變化（-s／-es／-ies、-ed／-d／-ied、-ing、子音重複、-er／-est）、
     不規則動詞表、不規則複數表、one's／oneself 代換。
   ========================================================================== */

/* 不規則動詞：原形 過去式 過去分詞（多種寫法以 / 分隔） */
const IRREGULAR_VERBS = `arise arose arisen|awake awoke awoken|be was/were been|bear bore borne/born|beat beat beaten|become became become|
begin began begun|bend bent bent|bet bet bet|bid bid bid|bind bound bound|bite bit bitten|bleed bled bled|blow blew blown|break broke broken|
breed bred bred|bring brought brought|broadcast broadcast broadcast|build built built|burn burned/burnt burned/burnt|burst burst burst|
buy bought bought|cast cast cast|catch caught caught|choose chose chosen|cling clung clung|come came come|cost cost cost|creep crept crept|
cut cut cut|deal dealt dealt|dig dug dug|do did done|draw drew drawn|dream dreamed/dreamt dreamed/dreamt|drink drank drunk|drive drove driven|
dwell dwelt/dwelled dwelt/dwelled|eat ate eaten|fall fell fallen|feed fed fed|feel felt felt|fight fought fought|find found found|flee fled fled|
fling flung flung|fly flew flown|forbid forbade forbidden|forecast forecast forecast|foresee foresaw foreseen|forget forgot forgotten|
forgive forgave forgiven|forsake forsook forsaken|freeze froze frozen|get got got/gotten|give gave given|go went gone|grind ground ground|
grow grew grown|hang hung/hanged hung/hanged|have had had|hear heard heard|hide hid hidden|hit hit hit|hold held held|hurt hurt hurt|
keep kept kept|kneel knelt/kneeled knelt/kneeled|know knew known|lay laid laid|lead led led|lean leaned/leant leaned/leant|
leap leaped/leapt leaped/leapt|learn learned/learnt learned/learnt|leave left left|lend lent lent|let let let|lie lay/lied lain/lied|
light lit/lighted lit/lighted|lose lost lost|make made made|mean meant meant|meet met met|mislead misled misled|mistake mistook mistaken|
misunderstand misunderstood misunderstood|outdo outdid outdone|outgrow outgrew outgrown|overcome overcame overcome|overhear overheard overheard|
override overrode overridden|overrun overran overrun|oversee oversaw overseen|overtake overtook overtaken|overthrow overthrew overthrown|
pay paid paid|prove proved proved/proven|put put put|quit quit quit|read read read|rebuild rebuilt rebuilt|redo redid redone|repay repaid repaid|
rewrite rewrote rewritten|rid rid rid|ride rode ridden|ring rang rung|rise rose risen|run ran run|say said said|see saw seen|seek sought sought|
sell sold sold|send sent sent|set set set|sew sewed sewn/sewed|shake shook shaken|shed shed shed|shine shone/shined shone/shined|
shoot shot shot|show showed shown/showed|shrink shrank/shrunk shrunk|shut shut shut|sing sang sung|sink sank sunk|sit sat sat|sleep slept slept|
slide slid slid|sling slung slung|slit slit slit|smell smelled/smelt smelled/smelt|sow sowed sown/sowed|speak spoke spoken|speed sped/speeded sped/speeded|
spell spelled/spelt spelled/spelt|spend spent spent|spill spilled/spilt spilled/spilt|spin spun spun|spit spat/spit spat/spit|split split split|
spoil spoiled/spoilt spoiled/spoilt|spread spread spread|spring sprang/sprung sprung|stand stood stood|steal stole stolen|stick stuck stuck|
sting stung stung|stink stank/stunk stunk|stride strode stridden|strike struck struck/stricken|string strung strung|strive strove/strived striven/strived|
swear swore sworn|sweep swept swept|swell swelled swollen/swelled|swim swam swum|swing swung swung|take took taken|teach taught taught|
tear tore torn|tell told told|think thought thought|throw threw thrown|thrust thrust thrust|tread trod trodden|undergo underwent undergone|
understand understood understood|undertake undertook undertaken|undo undid undone|uphold upheld upheld|upset upset upset|wake woke woken|
wear wore worn|weave wove woven|weep wept wept|win won won|wind wound wound|withdraw withdrew withdrawn|withhold withheld withheld|
withstand withstood withstood|wring wrung wrung|write wrote written`;

/* be／have／do 的人稱變化 */
const EXTRA_VERB_FORMS = { be: ['am', 'is', 'are', 'being'], have: ['has', 'having'], do: ['does', 'doing'], go: ['goes', 'going'] };

/* 不規則複數 */
const IRREGULAR_PLURALS = `child children|man men|woman women|person people|foot feet|tooth teeth|mouse mice|goose geese|ox oxen|
phenomenon phenomena|criterion criteria|analysis analyses|crisis crises|thesis theses|hypothesis hypotheses|basis bases|diagnosis diagnoses|
emphasis emphases|medium media|datum data|bacterium bacteria|curriculum curricula|stimulus stimuli|cactus cacti|fungus fungi|nucleus nuclei|
syllabus syllabi|appendix appendices|index indices|life lives|wife wives|knife knives|leaf leaves|half halves|shelf shelves|thief thieves|
wolf wolves|calf calves|loaf loaves|self selves|species species|series series|sheep sheep|deer deer|fish fish|aircraft aircraft`;

function parseTable(src) {
  const m = new Map();
  src.split('|').map(x => x.trim()).filter(Boolean).forEach(row => {
    const [base, ...rest] = row.split(/\s+/);
    const forms = rest.flatMap(x => x.split('/'));
    m.set(base, (m.get(base) || []).concat(forms));
  });
  return m;
}
const IRR_V = parseTable(IRREGULAR_VERBS);
const IRR_N = parseTable(IRREGULAR_PLURALS);

/* 片語中不做詞形變化的功能詞 */
const FUNCTION_WORDS = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'for', 'by', 'with', 'from', 'into', 'onto', 'upon',
  'about', 'as', 'and', 'or', 'but', 'not', 'no', 'up', 'down', 'out', 'off', 'over', 'under', 'back', 'away', 'than', 'that',
  'this', 'it', 'its', 'so', 'such', 'all', 'any', 'some', 'well', 'very', 'more', 'most', 'least', 'much', 'one', 'what', 'how', 'if']);
const POSSESSIVES = ["one's", 'my', 'your', 'his', 'her', 'its', 'our', 'their', "someone's", "somebody's"];
const REFLEXIVES = ['oneself', 'myself', 'yourself', 'himself', 'herself', 'itself', 'ourselves', 'yourselves', 'themselves'];

const VOWEL = /[aeiou]/;
const isCons = ch => /[a-z]/.test(ch) && !VOWEL.test(ch);

/* 長度不變的正規化（引號、破折號、全形空白、大小寫），才能對應回原句位置 */
export function normalizeSameLength(s) {
  return String(s == null ? '' : s)
    .replace(/[‘’ʼ＇`]/g, "'")
    .replace(/[“”＂]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/　/g, ' ')
    .toLowerCase();
}

function doubled(w) {
  // 單音節 CVC 或重音在後的雙音節：stop → stopp、refer → referr、travel → travell（英式）、quiz → quizz
  const n = w.length;
  if (n < 3) return null;
  if (/qu[aeiou][^aeiouwxy]$/.test(w)) return w + w[n - 1];
  const a = w[n - 3], b = w[n - 2], c = w[n - 1];
  if (isCons(a) && VOWEL.test(b) && isCons(c) && !/[wxy]/.test(c)) return w + c;
  return null;
}

export function verbForms(w) {
  const out = new Set([w]);
  if (IRR_V.has(w)) IRR_V.get(w).forEach(f => out.add(f));
  if (EXTRA_VERB_FORMS[w]) EXTRA_VERB_FORMS[w].forEach(f => out.add(f));
  const n = w.length;
  const last = w[n - 1];
  // 第三人稱單數
  if (/(s|x|z|ch|sh|o)$/.test(w)) out.add(w + 'es');
  else if (last === 'y' && n > 1 && isCons(w[n - 2])) out.add(w.slice(0, -1) + 'ies');
  else out.add(w + 's');
  // 過去式／過去分詞
  if (last === 'e') out.add(w + 'd');
  else if (last === 'y' && n > 1 && isCons(w[n - 2])) out.add(w.slice(0, -1) + 'ied');
  else if (last === 'c') { out.add(w + 'ked'); out.add(w + 'ed'); }
  else out.add(w + 'ed');
  // 現在分詞
  if (/ie$/.test(w)) out.add(w.slice(0, -2) + 'ying');
  else if (last === 'e' && !/(ee|ye|oe)$/.test(w)) out.add(w.slice(0, -1) + 'ing');
  else if (last === 'c') { out.add(w + 'king'); out.add(w + 'ing'); }
  else out.add(w + 'ing');
  if (last === 'e') out.add(w + 'ing'); // 例：dyeing、seeing、agreeing
  const d = doubled(w);
  if (d) { out.add(d + 'ed'); out.add(d + 'ing'); }
  return out;
}

export function nounForms(w) {
  const out = new Set([w]);
  if (IRR_N.has(w)) IRR_N.get(w).forEach(f => out.add(f));
  const n = w.length;
  const last = w[n - 1];
  if (/(s|x|z|ch|sh)$/.test(w)) out.add(w + 'es');
  else if (last === 'y' && n > 1 && isCons(w[n - 2])) out.add(w.slice(0, -1) + 'ies');
  else if (last === 'o') { out.add(w + 's'); out.add(w + 'es'); }
  else out.add(w + 's');
  if (/fe$/.test(w)) out.add(w.slice(0, -2) + 'ves');
  else if (/[^f]f$/.test(w)) out.add(w.slice(0, -1) + 'ves');
  return out;
}

export function adjForms(w) {
  const out = new Set([w]);
  const n = w.length;
  const last = w[n - 1];
  if (last === 'e') { out.add(w + 'r'); out.add(w + 'st'); }
  else if (last === 'y' && n > 1 && isCons(w[n - 2])) { out.add(w.slice(0, -1) + 'ier'); out.add(w.slice(0, -1) + 'iest'); }
  else { out.add(w + 'er'); out.add(w + 'est'); }
  const d = doubled(w);
  if (d && n <= 4) { out.add(d + 'er'); out.add(d + 'est'); }
  return out;
}

/* 依詞性決定可接受的詞形：動詞 → 動詞變化；名詞 → 複數；形容詞／副詞 → 比較級；不明（片語等）→ 動詞＋名詞 */
export function formsFor(word, pos) {
  const w = normalizeSameLength(word);
  const p = (pos || []).map(x => String(x).toLowerCase());
  const isV = p.some(x => ['v', 'vt', 'vi', 'linking-v', 'aux', 'pp'].includes(x));
  const isN = p.includes('n');
  const isA = p.includes('adj') || p.includes('adv');
  const unknown = !isV && !isN && !isA;
  const out = new Set([w]);
  if (isV || unknown) verbForms(w).forEach(f => out.add(f));
  if (isN || unknown) nounForms(w).forEach(f => out.add(f));
  if (isA) adjForms(w).forEach(f => out.add(f));
  return out;
}

const PLACEHOLDER = /^(sb|sth|sb's|sth's|v|v-ing|v-ed|p\.p\.|adj\.?|n\.?|to-v)$/i;
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORD_CH = /[a-z0-9]/;

/*
  在 sentence 中尋找 target（單字或片語）。
  回傳 { ok:true, spans:[[start,end],...], surface:'原句中的實際字形' } 或 { ok:false, reason }
*/
export function findTarget(sentence, target, pos) {
  const text = String(sentence || '');
  const tgt = String(target || '').trim();
  if (!text || !tgt) return { ok: false, reason: 'empty' };
  const tokens = tgt.split(/\s+/);
  // A／B、sb／sth、V-ing、p.p.、斜線選項等代稱（例：range from A to B、pass on sth）無法可靠挖空
  if (tokens.some(t => /^[A-Z]$/.test(t) || PLACEHOLDER.test(t) || /[\/()+…]|\.\./.test(t))) return { ok: false, reason: 'placeholder' };
  const norm = normalizeSameLength(text);
  const multi = tokens.length > 1;
  const parts = tokens.map(raw => {
    // 三態寫法（例：flee–fled–fled、spring–sprang–sprung）：任一形式都可接受
    if (/[a-z]–[a-z]/i.test(raw)) {
      const all = new Set();
      raw.split('–').filter(Boolean).forEach(p => formsFor(p, multi ? null : pos).forEach(f => all.add(f)));
      return '(?:' + [...all].sort((a, b) => b.length - a.length).map(escRe).join('|') + ')';
    }
    const t = normalizeSameLength(raw);
    if (t === "one's") return '(?:' + POSSESSIVES.map(escRe).join('|') + ')';
    if (t === 'oneself') return '(?:' + REFLEXIVES.map(escRe).join('|') + ')';
    if (multi && FUNCTION_WORDS.has(t)) return escRe(t);
    if (/[^a-z'-]/.test(t)) return escRe(t);
    const forms = [...formsFor(t, multi ? null : pos)].sort((a, b) => b.length - a.length);
    return '(?:' + forms.map(escRe).join('|') + ')';
  });
  const re = new RegExp(parts.join('\\s+'), 'g');
  const spans = [];
  let bad = 0;
  let m;
  while ((m = re.exec(norm)) !== null) {
    const s = m.index, e = s + m[0].length;
    if (m[0].length === 0) { re.lastIndex++; continue; }
    const before = s > 0 ? norm[s - 1] : '';
    const after = e < norm.length ? norm[e] : '';
    re.lastIndex = s + 1;
    // 只是其他單字的一部分（例：perform 中的 for）→ 不算出現
    if ((before && (WORD_CH.test(before) || before === "'")) || (after && WORD_CH.test(after))) continue;
    // 連字號複合字的一部分（例：well-known 的 well）→ 記為不可靠
    if (before === '-' || after === '-') { bad++; continue; }
    spans.push([s, e]);
  }
  // 去除重疊（保留較早、較長者）
  const clean = [];
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]).forEach(sp => {
    const last = clean[clean.length - 1];
    if (!last || sp[0] >= last[1]) clean.push(sp);
  });
  if (!clean.length) return { ok: false, reason: bad ? 'compound' : 'not-found' };
  // 目標同時出現在連字號複合字中：挖空後仍會露出答案或語意不明，視為不可靠
  if (bad) return { ok: false, reason: 'compound' };
  return { ok: true, spans: clean, surface: text.slice(clean[0][0], clean[0][1]) };
}

/*
  產生挖空結果：parts 依序為 { t:'text', s } 或 { t:'blank', s:原字形 }。
  回傳 { ok, parts, answer, count } 或 { ok:false, reason }
*/
export function makeCloze(sentence, target, pos) {
  const f = findTarget(sentence, target, pos);
  if (!f.ok) return f;
  const text = String(sentence);
  const parts = [];
  let i = 0;
  f.spans.forEach(([s, e]) => {
    if (s > i) parts.push({ t: 'text', s: text.slice(i, s) });
    parts.push({ t: 'blank', s: text.slice(s, e) });
    i = e;
  });
  if (i < text.length) parts.push({ t: 'text', s: text.slice(i) });
  return { ok: true, parts, answer: f.surface, count: f.spans.length };
}

/* Phase 5：自我測驗的詞形變化模組（js/quiz/inflect.js）沿用同一份不規則動詞與複數表 */
export { IRREGULAR_VERBS as IRREGULAR_VERB_SOURCE, IRREGULAR_PLURALS as IRREGULAR_PLURAL_SOURCE };
