/* ==========================================================================
   Phase 5 自我測驗：語言工具(純計算，可在 Node.js 單獨測試)
   - 中文字義：切分字義項目、取出「實義字」、判斷兩個字義是否重疊(近義或相同)。
   - 英文：正規化、詞族(同字根)判斷、形近字(編輯距離)、常見同音字。
   這些規則用來「排除」可能造成多重正解的選項；程式無法完全判斷語意，限制見 docs/QUIZ-GENERATION.md。
   ========================================================================== */

/* 中文字義裡常見、但不帶核心語意的字(判斷字義重疊時忽略) */
export const ZH_STOP = new Set([...'的地得之使被讓某人物事者性化度一了著個等於與和及或在對把將從向到而以其所…'] );
const CJK = /[㐀-鿿豈-﫿]/;
const LATIN = /[A-Za-z]/;

/* 去除括號內的補充說明：「(電腦、系統)當機」→「當機」；全形、半形括號都處理 */
export function stripParens(s) {
  let out = String(s || '');
  for (let i = 0; i < 3; i++) out = out.replace(/[((][^(())]*[))]/g, '');
  return out;
}

/* 字義項目：以頓號、逗號、分號、斜線切開 */
export function meaningItems(gloss) {
  return stripParens(gloss).split(/[、，,；;／/]/).map(x => x.replace(/[…\s]/g, '').trim()).filter(Boolean);
}

/* 實義字集合 */
export function contentChars(gloss) {
  const set = new Set();
  for (const ch of stripParens(gloss)) if (CJK.test(ch) && !ZH_STOP.has(ch)) set.add(ch);
  return set;
}

/* 字義特徵(字義項目＋實義字)，以字串快取 */
const SIG = new Map();
export function glossSig(g) {
  const k = String(g || '');
  let s = SIG.get(k);
  if (!s) { s = { items: meaningItems(k), chars: contentChars(k) }; SIG.set(k, s); }
  return s;
}
/* 多個字義合併成一個特徵(「是否與其中任一字義重疊」等同於與合併特徵重疊) */
export function unionSig(list) {
  const items = [], chars = new Set();
  (list || []).forEach(g => { const s = glossSig(g); items.push(...s.items); s.chars.forEach(c => chars.add(c)); });
  return { items, chars };
}
export function sigOverlap(sa, sb) {
  const [small, big] = sa.chars.size <= sb.chars.size ? [sa.chars, sb.chars] : [sb.chars, sa.chars];
  for (const ch of small) if (big.has(ch)) return true;
  for (const x of sa.items) for (const y of sb.items) {
    if (x === y) return true;
    if (x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x))) return true;
  }
  return false;
}
/*
  兩個中文字義是否「重疊」：任一字義項目相同或互相包含，或有共同的實義字。
  這是刻意保守的判斷(寧可多排除)，用來避免把近義字放進同一題。
*/
export function zhOverlap(a, b) { return sigOverlap(glossSig(a), glossSig(b)); }

/*
  「乾淨」的中文字義：可以單獨當作選項或題幹、不會混入英文或說明文字。
  排除：含英文字母、含冒號示例、「本題」「指」等說明、太長或太短、只有括號。
*/
export function isCleanGloss(g) {
  const s = String(g || '').trim();
  if (!s) return false;
  if (LATIN.test(s)) return false;
  if (/[:：=＝→]/.test(s)) return false;
  if (/本題|亦可|常用於|表示|指的是|勿混淆|不可數|簡寫|省略|句型|語態|時態/.test(s)) return false;
  const core = stripParens(s).replace(/[…\s]/g, '');
  if (core.length < 1 || core.length > 18) return false;
  if (!CJK.test(core)) return false;
  return true;
}

/* ------------------------------- 英文 ------------------------------- */
export function normEn(s) {
  return String(s == null ? '' : s)
    .replace(/[‘’ʼ＇`´]/g, "'")
    .replace(/[“”＂]/g, '"')
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/ |　/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/* 可以當作題目目標的英文字詞：只含字母、空白、連字號、撇號，不含 sb／sth／A／B 等代稱 */
const PLACEHOLDER = /^(sb|sth|sb's|sth's|someone|something|one's|oneself|v|v-ing|v-ed|to-v|n|adj|adv|a|b)$/i;
export function isCleanTarget(t, { allowPhrase = true } = {}) {
  const raw = String(t || '').trim();
  if (!raw || raw.length > 32) return false;
  if (!/^[A-Za-z][A-Za-z' ’-]*[A-Za-z]$/.test(raw)) return false;
  if (/[–—]/.test(raw)) return false;
  const tokens = raw.split(/\s+/);
  if (!allowPhrase && tokens.length > 1) return false;
  if (tokens.length > 5) return false;
  if (tokens.some(x => /^[A-Z]$/.test(x))) return false;
  if (tokens.length > 1 && tokens.some(x => PLACEHOLDER.test(x) && !/^(a|one's|oneself)$/i.test(x))) return false;
  if (tokens.some(x => /^(sb|sth|sb's|sth's|v|v-ing|v-ed|to-v)$/i.test(x))) return false;
  return true;
}
export function isSingleWord(t) { return isCleanTarget(t) && !/\s/.test(String(t).trim()); }

/* 編輯距離(Levenshtein)，上限 max 以上直接回傳 max+1 */
export function editDistance(a, b, max = 99) {
  a = String(a); b = String(b);
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const m = a.length, n = b.length;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

function commonPrefix(a, b) { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; }

/*
  同一詞族(同字根衍生字，例：abuse／abusive、compete／competitive)：放在同一題會互相提示或造成混淆，不當作誘答。
  規則：共同字首 ≥ 4 個字母，且至少涵蓋較短一方的 (長度−2) 個字母；或其中一方是另一方的字首。
*/
export function sameFamily(a, b) {
  const x = normEn(a), y = normEn(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const xs = x.split(' '), ys = y.split(' ');
  if (xs.length > 1 || ys.length > 1) {
    // 片語：任何實義字同詞族即視為同族
    const content = arr => arr.filter(w => w.length >= 4);
    return content(xs).some(p => content(ys).some(q => sameFamily(p, q)));
  }
  const p = commonPrefix(x, y);
  const short = Math.min(x.length, y.length);
  if (p >= 4 && p >= short - 2) return true;
  if (short >= 3 && (x.startsWith(y) || y.startsWith(x))) return true;
  return false;
}

/* 形近字：長度相近、編輯距離 1～2，且不是同一詞族(例：adapt／adopt、affect／effect) */
export function lookAlike(a, b) {
  const x = normEn(a), y = normEn(b);
  if (x.includes(' ') || y.includes(' ')) return false;
  if (x.length < 4 || y.length < 4 || sameFamily(x, y)) return false;
  const d = editDistance(x, y, 2);
  return d >= 1 && d <= 2;
}

/* 常見同音字：聽力題中不可同時出現(聽到的聲音相同，無法分辨) */
const HOMOPHONES = `air heir|aisle isle|allowed aloud|altar alter|ate eight|bare bear|be bee|berry bury|board bored|brake break|
buy by bye|ceiling sealing|cell sell|cent scent sent|cereal serial|cheap cheep|chord cord|cite site sight|coarse course|complement compliment|
council counsel|dear deer|die dye|dual duel|fair fare|feat feet|flour flower|for four|grate great|groan grown|hair hare|hall haul|heal heel|
hear here|higher hire|hole whole|hour our|idle idol|in inn|knew new|knight night|knot not|know no|lead led|leak leek|lessen lesson|
made maid|mail male|main mane|meat meet|medal meddle|might mite|mind mined|miner minor|missed mist|moose mousse|morning mourning|
none nun|oar or ore|one won|pail pale|pain pane|pair pare pear|passed past|patience patients|pause paws|peace piece|peak peek pique|
plain plane|pole poll|pray prey|principal principle|profit prophet|rain reign rein|raise rays|rap wrap|read reed|real reel|right rite write|
ring wring|road rode|role roll|root route|rose rows|sail sale|scene seen|sea see|seam seem|sew so sow|shore sure|sole soul|some sum|
son sun|stair stare|stake steak|stationary stationery|steal steel|suite sweet|tail tale|team teem|tear tier|their there they're|
threw through|throne thrown|tide tied|to too two|toe tow|vain vane vein|waist waste|wait weight|war wore|ware wear where|way weigh|
weak week|weather whether|which witch|whine wine|wood would|yoke yolk|your you're|aural oral|bridal bridle|canvas canvass|
discreet discrete|elicit illicit|faint feint|gorilla guerrilla|hoarse horse|naval navel|pedal peddle|presence presents|residence residents|
rough ruff|sight cite|straight strait|symbol cymbal|wade weighed|whale wail|yew you`;
const HOMO = new Map();
HOMOPHONES.split('|').map(x => x.trim()).filter(Boolean).forEach(row => {
  const ws = row.split(/\s+/);
  ws.forEach(w => { const s = HOMO.get(w) || new Set(); ws.forEach(o => { if (o !== w) s.add(o); }); HOMO.set(w, s); });
});
export function homophones(a, b) {
  const x = normEn(a), y = normEn(b);
  if (x === y) return true;
  const s = HOMO.get(x);
  return !!(s && s.has(y));
}

/* 常見同音字表中與 w 同音的其他字 (Phase 2 derived 組題檢查用) */
export function homophonesOf(w) { return [...(HOMO.get(normEn(w)) || [])]; }

/* 詞性群組(與字庫篩選一致)；片語另成一組 */
const VERB = new Set(['v', 'vt', 'vi', 'linking-v', 'pp', 'aux']);
export function posGroupOfToken(t) {
  const x = String(t).toLowerCase();
  if (x === 'n') return 'n';
  if (VERB.has(x)) return 'v';
  if (x === 'adj') return 'adj';
  if (x === 'adv') return 'adv';
  if (x === 'phr' || x === 'idiom') return 'phr';
  return 'other';
}
/* 字義的單一詞性群組；有兩種以上不同群組時回傳 null(無法確定題目要求的詞性) */
export function singlePosGroup(pos) {
  const gs = new Set((pos || []).map(posGroupOfToken));
  if (gs.size !== 1) return null;
  return [...gs][0];
}
export const POS_GROUP_LABEL = { n: '名詞', v: '動詞', adj: '形容詞', adv: '副詞', phr: '片語', other: '其他' };
