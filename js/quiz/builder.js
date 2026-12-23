/* ==========================================================================
   Phase 5 自我測驗：測驗設定、範圍篩選與出題(純計算；題庫需先由 bank.js 載入)
   - 每個字義在同一份測驗最多出現一次；同一個詞條盡量不重複(避免一題提示另一題的答案)。
   - 題型依可用題數平均分配；答案位置(A～D)以 balancedPositions 平均且隨機分配。
   - 出題結果是「題目快照」：題目、選項順序、正確答案都存進測驗紀錄，之後重看或重做同份測驗都不受題庫更新影響。
   ========================================================================== */
import { QUIZ_TYPES, TYPE_BY_KEY, AUTO_TYPES, SIZES, PER_QUESTION_SECONDS, WHOLE_MINUTES } from './types.js';
import { rngFor, shuffle, balancedPositions, composeMatching, buildIndex, GENERATOR_VERSION } from './generate.js';
import { leftOrderOf } from './matching.js';
import * as bank from './bank.js';

export const CONFIG_VERSION = 1;
export const CUSTOM_SIZE_MAX = 200;
export const MULTI_SENSE_MIN = 3;
export const HIGH_FREQ_YEARS = 2;
export const PERSONAL = [
  { key: 'fav', label: '個人收藏' },
  { key: 'wrong', label: '曾經答錯' },
  { key: 'due', label: '今日到期複習' },
  { key: 'leech', label: '反覆遺忘' },
];
export const WORD_TYPES = [
  { key: 'word', label: '單字', test: e => e.type === 'word' },
  { key: 'phrase', label: '片語／慣用語／句型', test: e => e.type === 'phrase' },
];

/*
  Phase 5.1a (G0-3)：新使用者 (或按「重設」) 的題型由 typesAuto 標記，測驗設定畫面依目前範圍實際可出題的題型選取預設值
  (defaultTypesFor)；學生自己勾選過題型 (typesAuto 不是 true，包括 v0.15.6 已儲存的設定) 一律保留原設定，不覆寫。
*/
export function defaultConfig() {
  return {
    v: CONFIG_VERSION, mode: 'custom', types: ['meaning-choice'], typesAuto: true, style: 'practice',
    size: 10, customSize: 25, timing: 'none', perSec: 20, wholeMin: 10, difficulty: 'mixed',
    source: 'all', years: [], parts: [], kinds: 'all', wordTypes: [], multiSense: false, multiPos: false, highFreq: false,
    levels: [], personal: [], listId: null, wlistKey: null,
  };
}
export function sanitizeConfig(c) {
  const d = defaultConfig();
  if (!c || typeof c !== 'object') return d;
  const arr = (v, ok) => (Array.isArray(v) ? [...new Set(v.filter(ok))] : []);
  const out = {
    v: CONFIG_VERSION,
    mode: ['custom', 'mixed', 'retest', 'weakness'].includes(c.mode) ? c.mode : d.mode,
    types: arr(c.types, t => !!TYPE_BY_KEY[t]),
    typesAuto: c.typesAuto === true,
    style: c.style === 'exam' ? 'exam' : 'practice',
    size: SIZES.includes(c.size) || c.size === 'custom' ? c.size : d.size,
    customSize: Number.isInteger(c.customSize) && c.customSize >= 1 && c.customSize <= CUSTOM_SIZE_MAX ? c.customSize : d.customSize,
    timing: ['none', 'per', 'whole'].includes(c.timing) ? c.timing : d.timing,
    perSec: PER_QUESTION_SECONDS.includes(c.perSec) ? c.perSec : d.perSec,
    wholeMin: WHOLE_MINUTES.includes(c.wholeMin) ? c.wholeMin : d.wholeMin,
    difficulty: ['mixed', 'B1', 'B2', 'C1'].includes(c.difficulty) ? c.difficulty : d.difficulty,
    source: ['all', 'library', 'my', 'list', 'wlist'].includes(c.source) ? c.source : d.source,
    years: arr(c.years, y => Number.isInteger(y)),
    parts: arr(c.parts, p => typeof p === 'string' && p.length < 20),
    kinds: ['all', 'original', 'extended'].includes(c.kinds) ? c.kinds : d.kinds,
    wordTypes: arr(c.wordTypes, k => WORD_TYPES.some(w => w.key === k)),
    multiSense: !!c.multiSense, multiPos: !!c.multiPos, highFreq: !!c.highFreq,
    levels: arr(c.levels, l => Number.isInteger(l) && l >= 0 && l <= 4),
    personal: arr(c.personal, k => PERSONAL.some(p => p.key === k)),
    listId: typeof c.listId === 'string' ? c.listId : null,
    /* Phase 8：我的單字本(自訂單字本 L…、智慧單字本 smart:…、標籤 tag:…) */
    wlistKey: typeof c.wlistKey === 'string' && /^(L[A-Z0-9]{6,24}|smart:[a-z]{2,12}|tag:T(-[a-z]{2,12}|[A-Z0-9]{6,24}))$/.test(c.wlistKey) ? c.wlistKey : null,
  };
  if (!out.types.length) out.types = d.types.slice();
  return out;
}
export function sizeOf(cfg) { return cfg.size === 'custom' ? cfg.customSize : cfg.size; }

/*
  範圍篩選(字義單位)。ctx：
    base：Map<entryId, Set<senseId>|null>(目前字庫或我的單字本篩選結果)或 null
    level(sid)、entryFav(eid)、senseFav(sid)、wrong:Set、due:Set、leech:Set、list:Set|null
  回傳 [{ s, e }]
*/
export function scopeSenses(data, cfg, ctx) {
  const Y = cfg.years.length ? new Set(cfg.years) : null;
  const P = cfg.parts.length ? new Set(cfg.parts) : null;
  const L = cfg.levels.length ? new Set(cfg.levels) : null;
  const WT = cfg.wordTypes.length ? WORD_TYPES.filter(w => cfg.wordTypes.includes(w.key)) : null;
  const personal = cfg.personal;
  const out = [];
  for (const e of data.entries) {
    if (cfg.source !== 'all' && cfg.source !== 'list' && ctx.base && !ctx.base.has(e.entryId)) continue;
    if (WT && !WT.some(w => w.test(e))) continue;
    if (cfg.multiSense && (e.senses || []).length < MULTI_SENSE_MIN) continue;
    if (cfg.multiPos && !(e._ && e._.multiPos)) continue;
    if (cfg.highFreq && !((e._ && e._.years ? e._.years.length : 0) >= HIGH_FREQ_YEARS)) continue;
    const baseSet = cfg.source !== 'all' && cfg.source !== 'list' && ctx.base ? ctx.base.get(e.entryId) : null;
    for (const s of e.senses || []) {
      if (baseSet && !baseSet.has(s.senseId)) continue;
      if (cfg.source === 'list' && !(ctx.list && ctx.list.has(s.senseId))) continue;
      if (Y && !Y.has(s._.year)) continue;
      if (P && !P.has(s._.part)) continue;
      if (cfg.kinds !== 'all' && s.kind !== cfg.kinds) continue;
      if (L && !L.has(ctx.level(s.senseId))) continue;
      if (personal.length) {
        const hit = personal.some(k =>
          (k === 'fav' && (ctx.senseFav(s.senseId) || ctx.entryFav(e.entryId)))
          || (k === 'wrong' && ctx.wrong && ctx.wrong.has(s.senseId))
          || (k === 'due' && ctx.due && ctx.due.has(s.senseId))
          || (k === 'leech' && ctx.leech && ctx.leech.has(s.senseId)));
        if (!hit) continue;
      }
      out.push({ s, e });
    }
  }
  return out;
}

/* ------------------------------ 可用題數 ------------------------------ */
/*
  opts：{ speech:bool, difficulty }
  回傳 { byType: { type: { senses, questions, reason } }, scopeSenses }
  questions：此題型最多可出的題數(配對題每 4 個字義一題)
*/
export function availability(scope, opts = {}) {
  const speech = opts.speech !== false;
  const diff = opts.difficulty || 'mixed';
  const ids = new Set(scope.map(x => x.s.senseId));
  const byType = {};
  QUIZ_TYPES.forEach(t => {
    let senses = 0, questions = 0, reason = null;
    if (t.key === 'gsat-mock' && !bank.mockReady(opts.levels || [...new Set(scope.map(x => x.s.ceecLevel))])) {
      reason = 'loading';
    } else if (t.key === 'gsat-mock') {
      const pool = bank.mockPool(diff).filter(q => ids.has(q.senseId));
      questions = pool.length; senses = new Set(pool.map(q => q.senseId)).size;
      if (!questions) reason = bank.missingLevels('gsat-mock', scope.map(x => x.s.ceecLevel)).length ? 'offline' : bank.mockAll().length && !bank.mockPool('mixed').length ? 'not-reviewed' : 'none';
    } else if (diff !== 'mixed') {
      reason = 'no-difficulty';
    } else if (t.key === 'matching' && bank.hasMatchingIndex()) {
      // 固定 4 組的配對題：4 組字義都在範圍內才可出題 (題數依題庫索引計算)
      const all = bank.matchingIndex(ids);
      const sets = all.filter(q => bank.matchingReady(q));        // 離線時只計已下載的級別
      questions = sets.length; senses = sets.length * 4;
      if (!questions) reason = all.length ? 'offline' : 'matching-scope';
      const legacy = bank.legacyAllContexts('matching');      // G0-R05：混合／學習計畫只能用原 4 題
      byType[t.key] = { senses, questions, reason, legacyQuestions: sets.filter(q => legacy.has(q)).length };
      if (t.speech && !speech) { byType[t.key].reason = 'no-speech'; byType[t.key].questions = 0; byType[t.key].legacyQuestions = 0; }
      return;
    } else {
      scope.forEach(({ s }) => { if (bank.canUse(s.senseId, t.key)) senses++; });
      const missing = !senses && bank.isLimited() && scope.some(({ s }) => bank.hasAuto(s.senseId, t.key));
      senses += bank.teacherPool(t.key).filter(q => ids.has(q.senseId)).length;
      questions = t.key === 'matching' ? Math.floor(senses / 4) : senses;
      if (!questions) reason = missing ? 'offline' : bank.pendingAuto().some(x => x.type === t.key) ? 'auto-not-reviewed' : 'none';
    }
    if (!questions && !bank.isTypeOpen(t.key)) reason = 'not-open';
    else if (t.speech && !speech) { reason = 'no-speech'; questions = 0; }
    byType[t.key] = { senses, questions, reason };
  });
  return { byType, scopeSenses: scope.length };
}
export const UNAVAILABLE_REASON = {
  'none': '目前範圍內沒有可用題目',
  'loading': '題庫載入中…',
  'offline': '這個範圍的題目尚未下載到這台裝置。恢復連線後就能使用。',
  'no-speech': '這台裝置沒有英文語音，暫不開放',
  'no-difficulty': '自動練習題沒有可靠的 CEFR 分級，選擇特定難度時只出學測模擬題',
  'not-reviewed': '學測模擬題尚未通過教師審查，暫不開放',
  'auto-not-reviewed': '熟字與僻義的判定需教師審查，通過審查的題目才會開放',
  'matching-scope': '配對題每題固定 4 組，目前範圍內沒有 4 組字義都在範圍中的題目',
  'not-open': '暫未開放：題目及出題規則尚待教師審查',
  'policy-custom': '這個題型目前不開放自選 (教師設定)',
};

/* 測驗情境 (題型開放策略)：自選題型＝custom；混合、錯題重測、弱點測驗＝mixed；學習計畫交接＝plan */
export function contextOf(cfg, typeContext = null) {
  if (typeContext && ['custom', 'mixed', 'plan'].includes(typeContext)) return typeContext;
  return cfg && cfg.mode === 'custom' ? 'custom' : 'mixed';
}
/* 此情境實際可出的題數：題型層級開放時為全部；只有個別題目沿用全部情境時 (配對題原 4 題) 只計這些題目 (G0-R05) */
export function contextQuestions(avail, t, ctx) {
  const b = avail.byType[t];
  if (!b) return 0;
  if (bank.typeOpenIn(t, ctx)) return b.questions;
  return bank.typeAllowed(t, ctx) ? (b.legacyQuestions || 0) : 0;
}
/* 依測驗模式決定實際使用的題型 (Phase 5.1a：再依題型開放策略篩選，新題型取得授權不會自動加入混合測驗或學習計畫) */
export function typesFor(cfg, avail, typeContext = null) {
  const ctx = contextOf(cfg, typeContext);
  const ok = t => contextQuestions(avail, t, ctx) > 0 && bank.typeAllowed(t, ctx);
  if (cfg.mode === 'custom') return cfg.types.filter(ok);
  return QUIZ_TYPES.map(t => t.key).filter(ok);
}
/* 新使用者預設題型的優先順序 (Phase 5.1a G0-3)：取第一個在目前範圍可出題、且可自選的題型 */
export const DEFAULT_TYPE_ORDER = ['meaning-choice', 'word-choice', 'cloze-choice', 'polysemy', 'preposition', 'rare-sense', 'spelling', 'cloze-typing',
  'pos-choice', 'matching', 'gsat-mock', 'listening', 'listen-spell'];
export function defaultTypesFor(avail) {
  const t = DEFAULT_TYPE_ORDER.find(k => avail.byType[k] && avail.byType[k].questions > 0 && bank.typeAllowed(k, 'custom'));
  return t ? [t] : null;
}
/* typesAuto 的設定依目前可用題數決定題型；學生自訂的設定原樣回傳 */
export function resolveAutoTypes(cfg, avail) {
  if (!cfg || cfg.mode !== 'custom' || cfg.typesAuto !== true) return cfg;
  if (typesFor(cfg, avail).length) return cfg;
  const d = defaultTypesFor(avail);
  return d ? { ...cfg, types: d } : cfg;
}
/* 最多可出的題數(每個字義一題；配對題 4 個字義一題) */
export function capacity(cfg, avail, scope, typeContext = null) {
  const types = typesFor(cfg, avail, typeContext);
  if (!types.length) return 0;
  const nonMatch = types.filter(t => t !== 'matching' && t !== 'gsat-mock');
  const ids = new Set();
  if (nonMatch.length) scope.forEach(({ s }) => { if (nonMatch.some(t => bank.canUse(s.senseId, t))) ids.add(s.senseId); });
  nonMatch.forEach(t => bank.teacherPool(t).forEach(q => ids.add('T:' + q.questionId)));
  let n = ids.size;
  if (types.includes('gsat-mock')) n += avail.byType['gsat-mock'].questions;
  if (types.includes('matching')) n += contextQuestions(avail, 'matching', contextOf(cfg, typeContext));
  return n;
}
export function estimateSeconds(questions) {
  return questions.reduce((s, q) => s + ((TYPE_BY_KEY[q.type] || {}).sec || 20), 0);
}
export function estimateForConfig(cfg, types, n) {
  if (!types.length || !n) return 0;
  const avg = types.reduce((s, t) => s + (TYPE_BY_KEY[t].sec || 20), 0) / types.length;
  return Math.round(avg * n);
}

/* ------------------------------ 題目快照 ------------------------------ */
const KEEP = ['questionId', 'entryId', 'formId', 'senseId', 'origin', 'ruleId', 'ruleVersion', 'dedupeGroup', 'exampleId', 'questionType', 'questionText', 'correctAnswer', 'acceptedAnswers', 'answerVariants', 'explanation', 'translation',
  'partOfSpeech', 'difficulty', 'source', 'validationStatus', 'reviewStatus', 'reviewBy', 'audio', 'context', 'hint', 'form', 'lemma', 'group',
  'spans', 'highlight', 'multiPos', 'sameWordOptions', 'lookAlike', 'phrase', 'phraseBlank', 'author', 'bankId', 'bankTitle'];
export function snapshot(q) {
  const out = {};
  KEEP.forEach(k => { if (q[k] !== undefined && q[k] !== null) out[k] = JSON.parse(JSON.stringify(q[k])); });
  out.type = q.questionType;
  out.options = Array.isArray(q.options) ? q.options.map(o => (typeof o === 'string' ? { text: o } : { text: o.text, ...(o.senseId ? { senseId: o.senseId } : {}), ...(o.rationaleZh ? { rationaleZh: o.rationaleZh } : {}) })) : [];
  const fp = q.questionId ? bank.fingerprintOf(q.questionId) : null;   // G0-R03／R04：Derived 核准內容指紋
  if (fp) out.fp = fp;
  return out;
}
/* 把正確答案放到指定位置(其餘選項以隨機順序排列) */
export function placeAnswer(snap, pos, rnd) {
  const ci = snap.options.findIndex(o => o.text === snap.correctAnswer);
  if (ci < 0 || snap.options.length !== 4) { snap.correctIndex = ci; return snap; }
  const correct = snap.options[ci];
  const others = shuffle(snap.options.filter((_, i) => i !== ci), rnd);
  const opts = [];
  for (let i = 0; i < 4; i++) opts.push(i === pos ? correct : others.shift());
  snap.options = opts;
  snap.correctIndex = pos;
  return snap;
}

let IX = null;
function ixFor(data) { if (!IX || IX.data !== data) IX = buildIndex(data); return IX; }

/*
  題幹比對鍵(Phase 8.2)：字庫中有 68 組字義共用完全相同的例句(多半是同一詞條在不同年度重複收錄，
  熟字僻義 140 題也只有 128 個不同題幹)。同一次測驗裡，會顯示例句的題目不可出現相同的例句；
  學測模擬題與匯入的教師題以題目文字比對。不顯示例句的題型(中翻英、拼字、聽音、配對)不受限制。
*/
const SENTENCE_TYPES = new Set(['cloze-choice', 'cloze-typing', 'pos-choice', 'preposition', 'polysemy', 'rare-sense']);
const normStem = s => String(s || '').toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']+/g, ' ').trim();
/*
  題幹比對鍵(可能有多個)：審查修訂題(Phase 8.2.1，source＝curated)同時以字庫例句、修訂後的題幹與 dedupeGroup 比對：
  同一詞條、同一字義在不同年度重複收錄(例：feature「專題報導」4 個字義 ID)時共用 dedupeGroup，同一次測驗只出一題。
*/
export function stemKeys(q, data) {
  const k = stemKey(q, data);
  const keys = k ? [k] : [];
  if (q.source === 'curated' || q.origin) {
    // Vocabulary 6000 Lab (規格 1.0.1)：authored 與 derived 題都以題幹文字及 dedupeGroup 去重
    const type = q.type || q.questionType;
    const t = SENTENCE_TYPES.has(type) || type === 'gsat-mock' ? normStem(q.questionText) : '';
    if (t) keys.push('tx:' + t);
    if (q.dedupeGroup) keys.push('grp:' + q.dedupeGroup);
  }
  return keys;
}
/*
  Phase 5.1 D2 (D2_DUPLICATE_AUDIT_FINAL)：組卷層的題面等價去重及答案洩露防護。只影響「同一份測驗選哪些題」，
  不合併官方詞條、字義、固定題目 ID、教材修訂、學習紀錄或 FSRS 排程 (L1 與 L6 兩個 chair 官方詞條、各自的題目 ID 及紀錄完整保留)。
  1. 題面等價 (faceKey)：題型、題幹、正解 (大小寫不分) 完全相同的題目 (例：L1-0155 與 L6-0138 的拼字題「n. 主席；主持人」→ chair)
     同一份測驗最多一題。不同字義只要題幹或正解不同就不合併。
  2. 答案洩露 (quizTargets／typedAnswers)：要「輸入拼字」的題目 (拼字、聽音拼字、例句填空) 的答案，不可在同一份測驗的其他題目中
     以正解、選項或題幹單字出現 (先在中翻英看到 chair 再考 chair 拼字)；兩題輸入題答案相同也只出一題。
  題庫不足時依固定種子少出題 (與題幹去重相同，結果可重現)，不退回重複或洩露的組合。
*/
const FACE_TYPES = new Set(['word-choice', 'spelling', 'listen-spell', 'meaning-choice', 'listening', 'cloze-typing', 'cloze-choice', 'pos-choice', 'preposition', 'polysemy', 'rare-sense']);
const TYPING_TYPES = new Set(['spelling', 'listen-spell', 'cloze-typing']);
const normWord = s => String(s || '').normalize('NFC').toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
const isLatin = s => /^[A-Za-z][A-Za-z' .-]*$/.test(String(s || '').trim());
export function faceKey(q) {
  const type = q.type || q.questionType;
  if (!FACE_TYPES.has(type) || !q.questionText) return null;
  return `face:${type}|${String(q.questionText).replace(/\s+/g, ' ').trim()}|${normWord(q.correctAnswer)}`;
}
/* 輸入題的答案 (正解及可接受答案)；其他題型回傳空陣列 */
export function typedAnswers(q) {
  const type = q.type || q.questionType;
  if (!TYPING_TYPES.has(type)) return [];
  return [...new Set([q.correctAnswer, ...(q.acceptedAnswers || [])].map(normWord).filter(Boolean))];
}
/* 題目在作答前 (或作答後回饋) 會讓學生看到的英文目標字：英文正解、英文選項、單字題幹、例句標示字、配對英文字 */
export function quizTargets(q) {
  const out = new Set(typedAnswers(q));
  if (isLatin(q.correctAnswer)) out.add(normWord(q.correctAnswer));
  (q.options || []).forEach(o => { const t = typeof o === 'string' ? o : o && o.text; if (isLatin(t)) out.add(normWord(t)); });
  if (isLatin(q.questionText) && !/\s/.test(String(q.questionText).trim())) out.add(normWord(q.questionText));
  if (q.highlight && isLatin(q.highlight.text)) out.add(normWord(q.highlight.text));
  (q.pairs || []).forEach(p => { const w = p.word || p.en; if (isLatin(w)) out.add(normWord(w)); });
  return [...out];
}
/* 組卷防護狀態：taken(q) 是否與已選題目題面等價或洩露答案；add(q) 記錄已選題目 */
export function quizGuard() {
  const faces = new Set(), shown = new Set(), typed = new Set();
  return {
    taken(type, q) {
      const x = { ...q, type };
      const f = faceKey(x);
      if (f && faces.has(f)) return 'face';
      if (typedAnswers(x).some(a => shown.has(a))) return 'answer-shown';
      if (quizTargets(x).some(w => typed.has(w))) return 'reveals-typed-answer';
      return null;
    },
    add(type, q) {
      const x = { ...q, type };
      const f = faceKey(x);
      if (f) faces.add(f);
      quizTargets(x).forEach(w => shown.add(w));
      typedAnswers(x).forEach(a => typed.add(a));
    },
  };
}
export function stemKey(q, data) {
  const type = q.type || q.questionType;
  if (!type || type === 'matching') return null;
  if (q.source === 'mock-authored' || q.source === 'teacher-import' || type === 'gsat-mock') {
    const t = normStem(q.questionText);
    return t ? 'tx:' + t : null;
  }
  if (SENTENCE_TYPES.has(type) || (q.context && q.context.sentence)) {
    const s = data && data.senseById ? data.senseById.get(q.senseId) : null;
    const en = (s && s.example && s.example.en) || (q.context && q.context.sentence) || '';
    return en ? 'ex:' + normStem(en) : null;
  }
  return null;
}

/*
  出題。plan：{ data, cfg, scope, avail, seed, senseOrder?:[senseId](重測／弱點測驗的優先順序), preferType?:Map<senseId,type>,
               preferQuestion?:Map<senseId,[questionId]>(Phase 5.4A D54-3：重測／弱點來源的最近答錯題號，由新到舊),
               candidateOrder?:Map<'題型|字義',[questionId]>(Phase 5.4B：智慧選題策略的已核對候選順序；只由 js/quiz/strategy54.js 產生),
               admit?:Map<questionId,簽章>(Phase 5.4B F54B-01：智慧選題准入憑證；只由 js/quiz/strategy54.js 產生),
               trace?:[](Phase 5.4A：只在記憶體記錄逐候選判定，不保存) }
  回傳 { questions:[snap], skipped, types }；智慧選題模式另回傳 admission { error, admitted, built, shortfall, rejected } (只在記憶體，不保存)

  Phase 5.4A (A-04)：同字義同題型有多個候選時由 pickCandidate 選題 (普通題與偏好題型迴圈共用)：
    0. Phase 5.4B 智慧選題模式 (有 admit 或 candidateOrder) → 只依序試此字義此題型 candidateOrder 列出的候選
       (偏好題號只在順序內優先；仍逐題 legal)，缺少／為空／都不合法就不出，不回到未列出的候選，也不執行下面 1、2
       (F54B-02：preferQuestion 不得繞過)。一般選題不執行本段，行為與 5.4A 逐位元相同；配對題、學測模擬題不經 pickCandidate，維持原題池規則
    1. 有合法的偏好題號 (preferQuestion，依序第一個屬於此題型、仍是候選且合法的題號) → 選它
    Phase 5.4B F54B-01 (智慧選題准入 fail-closed)：plan 有 admit 或 candidateOrder ＝智慧選題模式 (只由 strategy54 產生)。
      每道入卷題目 (普通題、偏好題號、偏好題型迴圈、補題迴圈、配對題池、學測模擬題池、教師題) 都必須在 admit 內且簽章相同
      (admissionSig：所有來源綁定題目內容及選題資格，Derived 另綁定目前核准指紋 (F54B-02)；策略計算後改變 → 簽章不同＝憑證過期 → 不出)；
      普通題沒有此字義此題型的 candidateOrder → 不出 (不回到一般選題)；動態組合配對題不是策略候選 → 不出；
      缺少 admit (只有 candidateOrder) → 一律不出 (missing-admission)。不足時以 admission.shortfall 如實回報，不以未核准候選補足。
      沒有智慧提示 (一般選題、考試、重測、學習計畫) 時這些檢查都不執行，與 5.4A FINAL 逐位元相同。
    2. 否則起點 k＝候選只有 1 個時為 0；多個時用獨立亂數流 rngFor('cand:'＋seed＋':'＋題型＋':'＋字義) 決定，
       從 k 循環找第一個合法候選；都不合法 → 此字義此題型本輪不出 (與以前「跳過」相同)
    合法＝usable (審查／驗證／題號衝突) → Derived 題在索引有指紋表時必須有核准指紋 (只收緊) → stemTaken (題幹／dedupeGroup 去重)；
    入選一律經 make。候選亂數不使用主亂數流，所以只有單一候選的組合與以前逐項相同。
*/
const derivedQ = q => !!(q && (q.ruleId || q.origin === 'derived' || q.source === 'lexicon-auto' || q.source === 'example-auto'));
/* Phase 5.4B 智慧選題准入憑證簽章 (F54B-01；F54B-02 擴大到全部來源)。strategy54 簽發憑證與組題器核對共用同一組函式。
   - admissionContent：題目物件全部欄位的 JSON (不略過任何欄位)。涵蓋題型、題號、字義、詞條、配對成員、題幹、選項 (含順序)、
     答案、可接受答案、解析、翻譯、難度、來源、審查／驗證狀態、教師題庫標示等影響選題與呈現的欄位。
     不排序鍵 (效能)：策略與組題器讀的是同一個題庫物件或同一建構方式的副本 (鍵順序相同)；若將來出現鍵順序不同的等價副本，
     結果只會是簽章不同 → 不出 (fail-closed)，不會讓內容不同的題目通過
   - contentSig：上式的 64 位元雜湊 (兩條 32 位元乘法雜湊，同步、只在記憶體；用於變更偵測，不是安全用途)
   - admissionSig：所有來源 'c:'＋內容簽章；Derived 另加目前核心索引的正式核准指紋 ('d:'＋內容簽章＋':'＋核准指紋)。
     approved 參數讓策略以「同一個同步區段內讀到的核准指紋」簽發 (F54B-02 B)；組題器核對時即時讀取。
     不擴張 Authored／學測模擬／教師題的授權制度 (只綁定內容與資格狀態，不要求核准指紋) */
export function admissionContent(q) {
  return JSON.stringify(q);
}
const h64 = s => {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0');
};
export function contentSig(q) { return h64(admissionContent(q)); }
export function admissionSig(q, csig = null, approved = undefined) {
  const c = csig || contentSig(q);
  if (!derivedQ(q)) return 'c:' + c;
  return 'd:' + c + ':' + ((approved === undefined ? bank.fingerprintOf(q.questionId) : approved) || '-');
}
export function buildQuiz(plan) {
  const { data, cfg, scope, avail } = plan;
  const seed = plan.seed || String(Date.now());
  const rnd = rngFor('quiz:' + seed);
  const types = typesFor(cfg, avail, plan.typeContext);
  const ctx = contextOf(cfg, plan.typeContext);
  const target = Math.min(sizeOf(cfg), capacity(cfg, avail, scope, plan.typeContext));
  const used = new Set(), usedEntries = new Set(), usedStems = new Set();
  const out = [];
  // Phase 5.4B F54B-01：智慧選題模式 (有准入憑證或候選順序)；缺少憑證 → 空憑證 (一律不出)
  const smart = plan.admit instanceof Map || plan.candidateOrder instanceof Map;
  const admit = smart ? (plan.admit instanceof Map ? plan.admit : new Map()) : null;
  const rejected = new Map();      // 題號 (或 題型|字義) → 拒絕原因 (每個只記一次)
  const admitted = q => {
    const s = admit.get(q.questionId);
    const why = s === undefined ? 'not-admitted' : s !== admissionSig(q) ? 'stale' : null;
    if (why && !rejected.has(q.questionId)) rejected.set(q.questionId, why);
    return !why;
  };
  const admission = n => (admit ? { admission: { error: plan.admit instanceof Map ? null : 'missing-admission', admitted: admit.size, built: n, shortfall: Math.max(0, target - n),
    rejected: [...rejected.values()].reduce((m, k) => ((m[k] = (m[k] || 0) + 1), m), {}) } } : {});
  if (!types.length || !target) return { questions: [], types, target: 0, ...(admit ? { admission: { error: plan.admit instanceof Map ? null : 'missing-admission', admitted: admit.size, built: 0, shortfall: 0, rejected: {} } } : {}) };
  const scopeIds = new Set(scope.map(x => x.s.senseId));
  const entryOf = sid => data.senseToEntry.get(sid);

  // 候選字義順序：重測／弱點測驗依優先順序，其他隨機
  let order = shuffle(scope.map(x => x.s.senseId), rnd);
  if (plan.senseOrder) {
    const pri = plan.senseOrder.filter(sid => scopeIds.has(sid));
    const set = new Set(pri);
    order = pri.concat(order.filter(sid => !set.has(sid)));
    if (plan.onlyOrdered) order = pri;
  }
  // 只出指定字義(錯題重測、弱點測驗、學習計畫、單字本)時，學測模擬題與教師題也只能用這些字義
  // (Phase 8.2.1：模擬題開放後發現原本用整個範圍篩選，會混入指定字義以外的題目)
  const allowIds = plan.onlyOrdered ? new Set(order) : scopeIds;

  const stemOf = (type, q) => stemKeys({ ...q, type }, data);
  const qguard = quizGuard();     // Phase 5.1 D2：題面等價去重及答案洩露防護
  const stemTaken = (type, q) => stemOf(type, q).some(k => usedStems.has(k)) || !!qguard.taken(type, q);
  const trace = Array.isArray(plan.trace) ? plan.trace : null;
  const tr = (type, q, stage, result, extra) => { trace.push({ type, senseId: q.senseId, questionId: q.questionId, stage, result, ...extra }); };
  const make = (type, q, pick = null) => {
    const snap = snapshot(q);
    snap.type = type;
    out.push(snap);
    used.add(q.senseId); usedEntries.add(q.entryId || entryOf(q.senseId));
    stemOf(type, q).forEach(k => usedStems.add(k));
    qguard.add(type, q);
    if (trace) tr(type, q, 'make', 'pass', pick ? { via: pick.via, pos: pick.pos, n: pick.n } : { via: 'pool' });
  };
  // Phase 5.4A：同字義同題型的候選選擇 (見上方說明)
  const fpOn = bank.hasFingerprints();
  const preferQ = plan.preferQuestion instanceof Map ? plan.preferQuestion : null;
  const candQ = plan.candidateOrder instanceof Map ? plan.candidateOrder : null;    // Phase 5.4B (選填；沒有時與 5.4A 完全相同)
  const pickCandidate = (type, sid) => {
    const cands = bank.autoCandidates(type, sid);
    const n = cands.length;
    if (!n) return null;
    const memo = new Map();
    const legal = i => {
      if (memo.has(i)) return memo.get(i);
      const q = cands[i];
      if (admit && !admitted(q)) {
        if (trace) tr(type, q, 'admission', 'fail', { reason: rejected.get(q.questionId) });
        memo.set(i, false);
        return false;
      }
      let ok = bank.usable(q);
      if (trace) tr(type, q, 'usable', ok ? 'pass' : 'fail');
      if (ok && fpOn && derivedQ(q)) {
        ok = !!bank.fingerprintOf(q.questionId);
        if (trace) tr(type, q, 'fingerprint', ok ? 'pass' : 'fail');
      }
      if (ok) {
        ok = !stemTaken(type, q);
        if (trace) tr(type, q, 'stemTaken', ok ? 'pass' : 'fail', ok ? undefined : { reason: stemOf(type, q).some(k => usedStems.has(k)) ? 'stem' : qguard.taken(type, q) });
      }
      memo.set(i, ok);
      return ok;
    };
    // Phase 5.4B 智慧選題模式 (F54B-01／F54B-02)：只依策略核准的此字義此題型候選順序 (策略以正式閘門核對、准入憑證簽發的範圍)。
    //   缺少或為空 → 不出 (no-order)，preferQuestion 也不得繞過；偏好題號 (D54-3 最近答錯題號) 只在順序內優先，其餘依順序；
    //   每題仍經 legal (准入 → usable → 指紋 → stemTaken)；都不合法就不出，不回到未列出的候選 (fail-closed)
    if (admit) {
      const ord = candQ && candQ.get(type + '|' + sid);
      if (!Array.isArray(ord) || !ord.length) { if (!rejected.has(type + '|' + sid)) rejected.set(type + '|' + sid, 'no-order'); return null; }
      const pref = preferQ && preferQ.get(sid);
      const tries = (Array.isArray(pref) ? pref.filter(qid => ord.includes(qid)).map(qid => [qid, 'prefer']) : []).concat(ord.map(qid => [qid, 'strategy']));
      for (const [qid, via] of tries) {
        const i = cands.findIndex(c => c.questionId === qid);
        if (i >= 0 && legal(i)) return { q: cands[i], pos: i, n, via };
      }
      return null;
    }
    // 一般選題 (與 5.4A FINAL 相同)：偏好題號 → 獨立亂數起點循環
    const pref = preferQ && preferQ.get(sid);
    if (Array.isArray(pref)) {
      for (const qid of pref) {
        const i = cands.findIndex(c => c.questionId === qid);
        if (i >= 0 && legal(i)) return { q: cands[i], pos: i, n, via: 'prefer' };
      }
    }
    const k = n > 1 ? Math.floor(rngFor('cand:' + seed + ':' + type + ':' + sid)() * n) : 0;
    for (let j = 0; j < n; j++) {
      const i = (k + j) % n;
      if (legal(i)) return { q: cands[i], pos: i, n, via: j ? 'next' : 'start' };
    }
    return null;
  };
  // 題型配額：可用題數少的題型先分配，剩餘題數再平均分給其他題型
  const cap = Object.fromEntries(types.map(t => [t, contextQuestions(avail, t, ctx)]));
  const quota = Object.fromEntries(types.map(t => [t, 0]));
  let left = target;
  const sorted = types.slice().sort((a, b) => cap[a] - cap[b]);
  while (left > 0) {
    const open = sorted.filter(t => quota[t] < cap[t]);
    if (!open.length) break;
    const share = Math.max(1, Math.floor(left / open.length));
    for (const t of open) { if (left <= 0) break; const add = Math.min(share, cap[t] - quota[t], left); quota[t] += add; left -= add; }
  }
  // 依配額取題；偏好的題型(錯題重測時是上次答錯的題型)優先
  const pickFor = (type, n) => {
    let got = 0;
    if (type === 'gsat-mock') {
      const pool = shuffle(bank.mockPool(cfg.difficulty).filter(q => allowIds.has(q.senseId)), rnd);
      if (plan.senseOrder) { const rank = new Map(order.map((s, i) => [s, i])); pool.sort((a, b) => (rank.get(a.senseId) ?? 1e9) - (rank.get(b.senseId) ?? 1e9)); }
      for (const pass of [0, 1]) for (const q of pool) {
        if (got >= n) return got;
        if (used.has(q.senseId) || out.some(x => x.questionId === q.questionId)) continue;
        if (admit && !admitted(q)) continue;      // F54B-01
        if (pass === 0 && usedEntries.has(q.entryId)) continue;
        if (stemTaken(type, q)) continue;
        make(type, q); got++;
      }
      return got;
    }
    if (type === 'matching' && bank.matchingSets().length) {
      // Phase 2：固定 4 組的配對題 (建置工具依已授權規則組題)；4 組字義都必須在範圍內且本次測驗尚未使用
      // G0-R05：混合／錯題重測／弱點／學習計畫只用沿用全部情境的原 4 題；新增授權的配對題只在自選題型出現
      const rank = new Map(order.map((s, i) => [s, i]));
      const best = q => Math.min(...q.pairs.map(p => rank.get(p.senseId) ?? 1e9));
      const pool = shuffle(bank.matchingSets(allowIds).filter(q => bank.questionAllowed('matching', q.questionId, ctx)), rnd)
        .sort((a, b) => (plan.senseOrder ? best(a) - best(b) : 0));
      for (const pass of [0, 1]) for (const q of pool) {
        if (got >= n) return got;
        if (out.some(x => x.questionId === q.questionId)) continue;
        if (admit && !admitted(q)) continue;      // F54B-01
        if (q.pairs.some(p => used.has(p.senseId))) continue;
        if (pass === 0 && q.pairs.some(p => usedEntries.has(p.entryId))) continue;
        if (qguard.taken('matching', q)) continue;
        const snap = {
          questionId: q.questionId, type: 'matching', questionType: 'matching', senseId: q.pairs[0].senseId, entryId: q.pairs[0].entryId,
          source: q.source, origin: q.origin, ruleId: q.ruleId, ruleVersion: q.ruleVersion, reviewStatus: q.reviewStatus, validationStatus: 'passed',
          questionText: q.questionText, options: [], difficulty: q.difficulty || null,
          pairs: q.pairs.map(p => ({ senseId: p.senseId, entryId: p.entryId, formId: p.formId, word: p.word, pos: p.pos, meaning: p.meaning, questionId: q.questionId })),
          meaningOrder: shuffle([0, 1, 2, 3], rnd),
          // Phase 5.1b：左欄獨立重排 (另用以題目 ID 為種子的亂數，不影響本份測驗其他題目的抽題結果)
          leftOrder: shuffle([0, 1, 2, 3], rngFor('left:' + seed + ':' + q.questionId)),
        };
        const fp = bank.fingerprintOf(q.questionId);
        if (fp) snap.fp = fp;
        out.push(snap);
        q.pairs.forEach(p => { used.add(p.senseId); usedEntries.add(p.entryId); });
        qguard.add('matching', snap);
        got++;
      }
      return got;
    }
    if (type === 'matching') {
      if (!bank.typeOpenIn('matching', ctx)) return got;     // 動態組合的配對題不屬於沿用全部情境的原 4 題
      if (admit) { if (!rejected.has('matching|dynamic')) rejected.set('matching|dynamic', 'dynamic-matching'); return got; }   // F54B-01：動態組合不是策略候選
      const items = order.filter(sid => !used.has(sid) && bank.canUse(sid, 'matching')).map(sid => bank.autoQuestion('matching', sid)).filter(q => q && bank.usable(q));
      const ix = ixFor(data);
      let pool = items.filter(q => !usedEntries.has(q.entryId)).concat(items.filter(q => usedEntries.has(q.entryId)));
      while (got < n && pool.length >= 4) {
        const m = composeMatching(ix, pool, rnd, 4);
        if (!m) break;
        const ids = new Set(m.pairs.map(p => p.senseId));
        const snap = {
          questionId: 'matching:' + m.pairs.map(p => p.senseId).join('+'), type: 'matching', questionType: 'matching',
          senseId: m.pairs[0].senseId, entryId: m.pairs[0].entryId, source: 'lexicon-auto', reviewStatus: 'auto', validationStatus: 'passed',
          questionText: '配對英文字詞與中文字義', options: [], pairs: m.pairs, meaningOrder: m.meaningOrder, difficulty: null,
          leftOrder: shuffle(m.pairs.map((_, k) => k), rngFor('left:' + seed + ':' + m.pairs.map(p => p.senseId).join('+'))),
        };
        out.push(snap);
        m.pairs.forEach(p => { used.add(p.senseId); usedEntries.add(p.entryId); });
        qguard.add('matching', snap);
        pool = pool.filter(q => !ids.has(q.senseId));
        got++;
      }
      return got;
    }
    const teacher = shuffle(bank.teacherPool(type).filter(q => allowIds.has(q.senseId)), rnd);
    for (const pass of [0, 1]) {
      for (const sid of order) {
        if (got >= n) return got;
        if (used.has(sid)) continue;
        if (pass === 0 && usedEntries.has(entryOf(sid))) continue;
        if (plan.preferType && plan.preferType.get(sid) && plan.preferType.get(sid) !== type && pass === 0 && types.includes(plan.preferType.get(sid)) && bank.canUse(sid, plan.preferType.get(sid))) continue;
        if (!bank.canUse(sid, type)) continue;
        const pick = pickCandidate(type, sid);
        if (!pick) continue;
        make(type, pick.q, pick); got++;
      }
      for (const q of teacher) {
        if (got >= n) return got;
        if (used.has(q.senseId)) continue;
        if (admit && !admitted(q)) continue;      // F54B-01
        if (pass === 0 && usedEntries.has(q.entryId)) continue;
        if (stemTaken(type, q)) continue;
        make(type, q); got++;
      }
    }
    return got;
  };
  // 錯題重測／弱點測驗：先依字義優先順序、以偏好題型出題
  if (plan.preferType) {
    for (const sid of order) {
      if (out.length >= target) break;
      const t = plan.preferType.get(sid);
      if (!t || used.has(sid) || !types.includes(t) || t === 'matching' || t === 'gsat-mock' || quota[t] <= 0) continue;
      if (!bank.canUse(sid, t)) continue;
      const pick = pickCandidate(t, sid);
      if (!pick) continue;
      make(t, pick.q, pick); quota[t]--;
    }
  }
  sorted.forEach(t => { if (quota[t] > 0) quota[t] -= pickFor(t, quota[t]); });
  // 某些題型因字義已被使用而不足：由其他題型補足
  let guard = 0;
  while (out.length < target && guard++ < 3) {
    for (const t of types) { if (out.length >= target) break; pickFor(t, target - out.length); }
  }
  // 題目順序：打散題型，再把相鄰的同詞條分開
  let qs = shuffle(out, rnd);
  for (let i = 1; i < qs.length; i++) {
    if (qs[i].entryId && qs[i].entryId === qs[i - 1].entryId) {
      const j = qs.findIndex((x, k) => k > i && x.entryId !== qs[i - 1].entryId);
      if (j > 0) [qs[i], qs[j]] = [qs[j], qs[i]];
    }
  }
  // 答案位置：四選一題目平均分配 A～D
  const choice = qs.filter(q => (TYPE_BY_KEY[q.type] || {}).input === 'choice' && q.options && q.options.length === 4);
  const pos = balancedPositions(choice.length, rnd);
  choice.forEach((q, i) => placeAnswer(q, pos[i], rnd));
  qs.forEach((q, i) => { q.n = i; });
  return { questions: qs, types, target, ...admission(qs.length) };
}

/* 重做同份測驗：沿用題目快照與選項順序 */
export function cloneQuestions(questions) {
  return questions.map((q, i) => ({ ...JSON.parse(JSON.stringify(q)), n: i }));
}
/* 立即重練：以相同題目重新排列選項位置 */
export function reshuffle(questions, seed) {
  const rnd = rngFor('reshuffle:' + seed);
  const qs = shuffle(cloneQuestions(questions), rnd);
  const choice = qs.filter(q => (TYPE_BY_KEY[q.type] || {}).input === 'choice' && q.options && q.options.length === 4);
  const pos = balancedPositions(choice.length, rnd);
  choice.forEach((q, i) => placeAnswer(q, pos[i], rnd));
  qs.forEach(q => { if (q.type === 'matching') q.meaningOrder = shuffle(q.meaningOrder.slice(), rnd); });
  // Phase 5.1b：左欄也重新排列 (獨立亂數，不改變既有的題序與選項排列結果)
  qs.forEach(q => { if (q.type === 'matching') q.leftOrder = shuffle(leftOrderOf(q).slice(), rngFor('reshuffle-left:' + seed + ':' + q.questionId)); });
  qs.forEach((q, i) => { q.n = i; });
  return qs;
}

export { GENERATOR_VERSION, AUTO_TYPES };
