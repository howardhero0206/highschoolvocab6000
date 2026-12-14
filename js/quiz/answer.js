/* ==========================================================================
   Phase 5 自我測驗：文字作答判定(英文拼字、例句填空、聽音拼字；純計算)
   判定順序(只接受「經確認」的答案，不會因為相似就判為正確)：
     1. 正規化：去除前後空白、合併連續空白、彎引號→直引號、各種破折號→連字號、去除連字號兩側空白、去除句尾標點。
     2. 與標準答案(acceptedAnswers)完全相同 → 完全正確。
     3a. 題目逐題判定的答案變體 (answerVariants，Phase 5.1a／H-3)：accepted:true → 正確；accepted:false → 不接受並說明原因。
         題目規格優先於全域設定 (學生的「接受英美拼法」設定不影響已逐題判定的變體)。
     3. 美式／英式拼法：題目沒有逐題判定時，只接受下方對照表與 -ize／-ise、-yze／-yse 規則產生的變體；可在設定中關閉。
     4. 大小寫：預設不分大小寫；開啟「區分大小寫」後，只有大小寫不同會判為錯誤並註明。
     5. 同一個字的其他詞形(例：答案 abused，寫成 abuse／abusing)→ 不適當詞形。
     5b. 同音異義字(stationary／stationery)→ 同音異義字(Phase 8.2.1；發音相同但意思不同，依中文字義判斷拼法)。
     6. 只差連字號或空白(well known／well-known)→ 拼字錯誤(連字號)。
     7. 與答案或其詞形的編輯距離很小 → 拼字錯誤，並顯示差異。
     8. 其他 → 答錯。
   ========================================================================== */
import { normEn, editDistance, homophones } from './lang.js';
import { allForms } from './inflect.js';

/* 經確認的美式／英式拼法對照(美式 英式；多個以空白分隔，第一個為美式) */
const US_UK = `color colour|colors colours|colored coloured|colorful colourful|behavior behaviour|behaviors behaviours|behavioral behavioural|
favor favour|favorable favourable|favorite favourite|favorites favourites|flavor flavour|flavors flavours|honor honour|honored honoured|honorable honourable|
humor humour|labor labour|laborer labourer|neighbor neighbour|neighbors neighbours|neighborhood neighbourhood|rumor rumour|rumors rumours|
harbor harbour|vapor vapour|endeavor endeavour|savior saviour|glamor glamour|armor armour|odor odour|valor valour|vigor vigour|parlor parlour|
center centre|centers centres|centered centred|theater theatre|theaters theatres|meter metre|meters metres|liter litre|fiber fibre|somber sombre|
specter spectre|caliber calibre|luster lustre|defense defence|offense offence|pretense pretence|
catalog catalogue|dialog dialogue|analog analogue|prolog prologue|
traveled travelled|traveling travelling|traveler traveller|travelers travellers|canceled cancelled|canceling cancelling|modeling modelling|modeled modelled|
labeled labelled|labeling labelling|fueled fuelled|fueling fuelling|signaled signalled|leveled levelled|marveled marvelled|marvelous marvellous|
quarreled quarrelled|equaled equalled|totaled totalled|dialed dialled|counselor counsellor|counseling counselling|jewelry jewellery|woolen woollen|
enroll enrol|enrollment enrolment|fulfill fulfil|fulfillment fulfilment|skillful skilful|willful wilful|installment instalment|distill distil|
judgment judgement|acknowledgment acknowledgement|aging ageing|artifact artefact|ax axe|gray grey|mold mould|plow plough|skeptical sceptical|
skeptic sceptic|pajamas pyjamas|mustache moustache|cozy cosy|donut doughnut|program programme|programs programmes|
aluminum aluminium|anemia anaemia|encyclopedia encyclopaedia|pediatric paediatric|esthetic aesthetic|maneuver manoeuvre|
analyze analyse|analyzed analysed|analyzing analysing|paralyze paralyse|paralyzed paralysed|catalyze catalyse`;
const VARIANT = new Map();
US_UK.split('|').map(x => x.trim()).filter(Boolean).forEach(row => {
  const ws = row.split(/\s+/);
  ws.forEach(w => { const s = VARIANT.get(w) || new Set(); ws.forEach(o => { if (o !== w) s.add(o); }); VARIANT.set(w, s); });
});
/*
  同音異義字(Phase 8.2.1)：lang.js 的對照表(也用於聽力題選項)之外，拼字判定另外認得的同音字。
  只用來說明「為什麼錯」，不會因此判為正確；同音同義的英美拼法(draft／draught)在題庫中逐題列為可接受答案。
*/
const EXTRA_HOMOPHONES = `border boarder|flea flee|pore pour|praise prays preys|chute shoot|sleight slight|dew due|cellar seller|
coarse course|peak peek|scene seen|sent scent cent|whole hole|wrap rap|weigh way|straight strait|stationary stationery`;
const HOMO2 = new Map();
EXTRA_HOMOPHONES.split('|').map(x => x.trim()).filter(Boolean).forEach(row => {
  const ws = row.split(/\s+/);
  ws.forEach(w => { const s = HOMO2.get(w) || new Set(); ws.forEach(o => { if (o !== w) s.add(o); }); HOMO2.set(w, s); });
});
export function isHomophone(a, b) {
  const x = normEn(a), y = normEn(b);
  if (x === y) return false;
  return homophones(x, y) || !!(HOMO2.get(x) && HOMO2.get(x).has(y));
}

/* -ize 系列字可寫成 -ise(英式)；反向不成立(advertise、surprise 只能寫 -ise) */
const IZE = /(iz)(e|es|ed|ing|ation|ations|er|ers)$/;
/* 字尾 -ize 不是 -ize／-ise 動詞字尾的字 (capsize、prize、seize、size…)，沒有 -ise 拼法 (Phase 5.1a) */
const IZE_NOT = /^(capsiz|downsiz|oversiz|resiz|priz|seiz|siz)/;

/* 對照表中這個字的拼法類別：'US'｜'UK'｜null(不在對照表；-ise 規則產生的變體視為 UK) */
export function variantVariety(word) {
  const w = normEn(word);
  for (const row of US_UK.split('|')) {
    const ws = row.trim().split(/\s+/);
    const i = ws.indexOf(w);
    if (i === 0) return 'US';
    if (i > 0) return 'UK';
  }
  if (/is(e|es|ed|ing|ation|ations|er|ers)$/.test(w) && IZE.test(w.replace(/is(e|es|ed|ing|ation|ations|er|ers)$/, 'iz$1'))) return 'UK';
  return null;
}

/* 某個標準答案的英美拼法變體(不含本身) */
export function spellingVariants(answer) {
  const a = normEn(answer);
  const out = new Set();
  const words = a.split(' ');
  words.forEach((w, i) => {
    const alts = new Set(VARIANT.get(w) || []);
    if (IZE.test(w) && w.length > 5 && !IZE_NOT.test(w)) alts.add(w.replace(IZE, 'is$2'));
    alts.forEach(alt => { const ws = words.slice(); ws[i] = alt; out.add(ws.join(' ')); });
  });
  out.delete(a);
  return [...out];
}

/* 正規化學生輸入(保留大小寫，供「區分大小寫」設定判斷) */
export function normalizeInput(s) {
  return String(s == null ? '' : s)
    .replace(/[‘’ʼ＇`´]/g, "'")
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/ |　/g, ' ')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?,;:。，！？；：]+$/u, '')
    .trim();
}

/*
  判定：opts = { caseSensitive:false, allowVariants:true, lemma, group, variants }
    variants：題目的 answerVariants [{ text, accepted, variety, reasonZh }] (Phase 5.1a／H-3：題目規格優先)
  回傳 { verdict, correct, matched, note, diff }
    verdict：'correct'｜'variant'(接受的變體)｜'case'｜'variant-off'｜'variant-rejected'(題目規格不接受的變體)｜'wrong-form'｜'hyphen'｜'spelling'｜'wrong'｜'empty'
*/
const VARIETY_ZH = { US: '美式', UK: '英式' };
function variantNote(v, std) {
  const kind = VARIETY_ZH[v.variety] ? `${VARIETY_ZH[v.variety]}拼法` : '答案變體';
  return v.accepted ? `本題接受這個${kind}(標準答案：${std})。` : `本題不接受這個${kind}${v.reasonZh ? `：${String(v.reasonZh).replace(/[。.]+$/, '')}` : ''}。標準答案為 ${std}。`;
}
export function checkTyped(input, accepted, opts = {}) {
  const raw = normalizeInput(input);
  if (!raw) return { verdict: 'empty', correct: false, note: '尚未作答' };
  const accs = (accepted || []).map(normalizeInput).filter(Boolean);
  const caseSensitive = !!opts.caseSensitive;
  const allowVariants = opts.allowVariants !== false;
  const lower = raw.toLowerCase();
  const accLower = accs.map(a => a.toLowerCase());

  const vars = (Array.isArray(opts.variants) ? opts.variants : []).filter(v => v && typeof v.text === 'string' && normalizeInput(v.text));
  const varOf = t => vars.find(v => normalizeInput(v.text).toLowerCase() === t.toLowerCase()) || null;

  const exactIdx = accs.findIndex(a => (caseSensitive ? a === raw : a.toLowerCase() === lower));
  if (exactIdx >= 0) {
    // 列在 acceptedAnswers 的答案一律「完全正確」(含 Howard 核定的 sprung 等變體)；英美拼法變體另附說明
    const v = exactIdx > 0 ? varOf(accs[exactIdx]) : null;
    const note = v && v.accepted && variantVariety(accs[exactIdx]) ? variantNote(v, accs[0]) : undefined;
    return { verdict: 'correct', correct: true, matched: accs[exactIdx], ...(note ? { note } : {}) };
  }
  if (caseSensitive) {
    const ci = accLower.indexOf(lower);
    if (ci >= 0) return { verdict: 'case', correct: false, matched: accs[ci], note: '拼字正確，但大小寫不同(目前設定為區分大小寫)。' };
  }
  // 題目逐題判定的變體 (優先於全域英美拼法設定)
  const ev = varOf(lower);
  if (ev && ev.accepted) {
    // 規格標示接受、但未列入 acceptedAnswers 的舊資料：仍依題目規格判為正確
    return { verdict: 'variant', correct: true, matched: accs[0], note: variantNote(ev, accs[0]) };
  }
  if (ev) return { verdict: 'variant-rejected', correct: false, matched: accs[0], note: variantNote(ev, accs[0]), diff: diffChars(lower, accLower[0]) };
  for (const a of accs) {
    const vs = spellingVariants(a);
    if (vs.includes(lower)) {
      if (allowVariants) return { verdict: 'variant', correct: true, matched: a, note: `接受英美拼法差異(標準答案：${a})。` };
      return { verdict: 'variant-off', correct: false, matched: a, note: `這是英美拼法差異；目前設定不接受，標準答案為 ${a}。` };
    }
  }
  // 同一個字的其他詞形
  if (opts.lemma) {
    const forms = allForms(normEn(opts.lemma), opts.group || null);
    if (forms.has(lower) && !accLower.includes(lower)) {
      return { verdict: 'wrong-form', correct: false, matched: accs[0], note: `拼字正確，但詞形不適當：這裡需要「${accs[0]}」。`, diff: diffChars(lower, accLower[0]) };
    }
  }
  // 同音異義字：發音相同、意思不同(聽音拼字題要依中文字義判斷拼法)
  const hm = accLower.findIndex(a => isHomophone(lower, a));
  if (hm >= 0) return { verdict: 'homophone', correct: false, matched: accs[hm], note: `妳寫的 ${raw} 和正確答案 ${accs[hm]} 發音相同，但意思不同(同音異義字)；請依題目的中文字義判斷拼法。`, diff: diffChars(lower, accLower[hm]) };
  // 只差連字號或空白
  const squash = s => s.replace(/[-\s']/g, '');
  const hy = accLower.findIndex(a => squash(a) === squash(lower));
  if (hy >= 0) return { verdict: 'hyphen', correct: false, matched: accs[hy], note: `連字號、空白或撇號位置不正確，正確寫法是 ${accs[hy]}。`, diff: diffChars(lower, accLower[hy]) };
  // 拼字錯誤：與答案(或答案的其他詞形)很接近
  let best = null;
  accLower.forEach((a, i) => {
    const lim = Math.max(1, Math.min(3, Math.floor(a.length / 4)));
    const d = editDistance(lower, a, lim);
    if (d <= lim && (!best || d < best.d)) best = { d, i };
  });
  if (best) return { verdict: 'spelling', correct: false, matched: accs[best.i], note: `拼字錯誤，正確拼法是 ${accs[best.i]}。`, diff: diffChars(lower, accLower[best.i]) };
  if (opts.lemma) {
    const forms = [...allForms(normEn(opts.lemma), opts.group || null)];
    for (const f of forms) {
      const lim = Math.max(1, Math.min(2, Math.floor(f.length / 5)));
      if (editDistance(lower, f, lim) <= lim) return { verdict: 'spelling', correct: false, matched: accs[0], note: `拼字錯誤，而且詞形也需要調整：正確答案是 ${accs[0]}。`, diff: diffChars(lower, accLower[0]) };
    }
  }
  return { verdict: 'wrong', correct: false, matched: accs[0], note: `正確答案是 ${accs[0]}。`, diff: diffChars(lower, accLower[0]) };
}

export const VERDICT_LABEL = {
  correct: '完全正確', variant: '正確(英美拼法)', case: '大小寫不同', 'variant-off': '英美拼法(未接受)', 'variant-rejected': '拼法變體(本題不接受)',
  'wrong-form': '不適當詞形', hyphen: '拼字錯誤(連字號)', spelling: '拼字錯誤', homophone: '同音異義字', wrong: '答錯', empty: '未作答',
};

/*
  字元差異(顯示用)：回傳 [{ op:'same'|'del'|'ins'|'sub', a, b }]
  a＝學生輸入的字元，b＝正確答案的字元
*/
export function diffChars(a, b) {
  a = String(a || ''); b = String(b || '');
  const m = a.length, n = b.length;
  if (m * n > 4000) return [{ op: 'sub', a, b }];
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  const out = [];
  let i = m, j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1] && dp[i][j] === dp[i - 1][j - 1]) { out.push({ op: 'same', a: a[i - 1], b: b[j - 1] }); i--; j--; }
    else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) { out.push({ op: 'sub', a: a[i - 1], b: b[j - 1] }); i--; j--; }
    else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) { out.push({ op: 'del', a: a[i - 1], b: '' }); i--; }
    else { out.push({ op: 'ins', a: '', b: b[j - 1] }); j--; }
  }
  return out.reverse();
}
