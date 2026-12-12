/* ==========================================================================
   Phase 5 自我測驗：題目自動檢查(建置工具、網站出題、教師題庫匯入共用；純計算)
   自動檢查只能確認格式與可由規則判斷的問題(ID、選項重複、答案是否在選項中、字數、詞性、近義字…)，
   無法保證語意上的答案唯一性；學測模擬題一定要經過人工審查(reviewStatus＝approved)才會出現在學生測驗中。
   ========================================================================== */
import { ENTRY_RE, SENSE_RE, TARGET_RE, isEntryId, isSenseId } from '../ids.js';
import { TYPE_BY_KEY, CHOICE_TYPES, TYPED_TYPES } from './types.js';
import { normEn, sameFamily, zhOverlap, unionSig, sigOverlap, glossSig, singlePosGroup } from './lang.js';

export const BANK_FORMAT = 'vocab6000-lab/question-bank';
export const BANK_FORMAT_VERSION = 1;
export const REVIEW_STATUSES = ['auto', 'pending', 'approved', 'rejected'];
// curated(Phase 8.2.1)：依字庫例句修訂、經教師審查的題目(data/quiz/curated/，建置時寫入題庫)，一定要核准才會出題
export const SOURCES = ['lexicon-auto', 'example-auto', 'mock-authored', 'teacher-import', 'curated'];
export const REVIEWED_SOURCES = new Set(['mock-authored', 'teacher-import', 'curated']);
export const DIFFICULTY_VALUES = ['B1', 'B2', 'C1'];
export const FIELDS = ['questionId', 'entryId', 'senseId', 'questionType', 'questionText', 'options', 'correctAnswer', 'acceptedAnswers',
  'explanation', 'translation', 'partOfSpeech', 'difficulty', 'source', 'validationStatus', 'reviewStatus'];
const QID_RE = /^[A-Za-z0-9:_.-]{3,80}$/;
export const BLANK_RE = /_{3,}/g;
export const MOCK_WORDS = { min: 20, max: 25, hardMin: 12, hardMax: 40 };

export function countWords(text) {
  // 空格(___)算一個字；標點不算
  return String(text || '').replace(BLANK_RE, ' BLANK ').split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w)).length;
}
const optText = o => (o && typeof o === 'object' ? o.text : o);

/*
  檢查一題。ctx = { data(buildData 結果，可省略), seenIds:Set, seenContent:Map, wordGroups(word)→Set }
  回傳 { status:'passed'|'warning'|'failed', errors:[], warnings:[] }
*/
export function validateQuestion(q, ctx = {}) {
  const errors = [], warnings = [];
  const err = m => errors.push(m), warn = m => warnings.push(m);
  if (!q || typeof q !== 'object') return { status: 'failed', errors: ['不是有效的題目物件'], warnings };
  const type = TYPE_BY_KEY[q.questionType];
  if (typeof q.questionId !== 'string' || !QID_RE.test(q.questionId)) err('questionId 格式不正確(3～80 個英數字、冒號、底線、連字號或句點)');
  else if (ctx.seenIds) {
    if (ctx.seenIds.has(q.questionId)) err(`questionId 重複：${q.questionId}`);
    ctx.seenIds.add(q.questionId);
  }
  if (!type) err(`questionType 不是已知題型：${q.questionType}`);
  if (typeof q.senseId !== 'string' || !SENSE_RE.test(q.senseId)) err('senseId 格式不正確(例：CEEC108-L1-0002-S001)');
  if (typeof q.entryId !== 'string' || !ENTRY_RE.test(q.entryId)) err('entryId 格式不正確(例：CEEC108-L1-0002)');
  const data = ctx.data;
  if (data && typeof q.senseId === 'string' && typeof q.entryId === 'string') {
    if (!data.senseById.has(q.senseId)) err(`senseId 不在字庫中：${q.senseId}`);
    else if (data.senseToEntry.get(q.senseId) !== q.entryId) err(`senseId ${q.senseId} 不屬於 entryId ${q.entryId}(應為 ${data.senseToEntry.get(q.senseId)})`);
    if (!data.byId.has(q.entryId)) err(`entryId 不在字庫中：${q.entryId}`);
  }
  if (typeof q.questionText !== 'string' || !q.questionText.trim()) err('questionText 不可空白');
  if (typeof q.correctAnswer !== 'string' || !q.correctAnswer.trim()) err('correctAnswer 不可空白');
  if (q.reviewStatus !== undefined && !REVIEW_STATUSES.includes(q.reviewStatus)) err(`reviewStatus 只能是 ${REVIEW_STATUSES.join('／')}`);
  if (q.source !== undefined && !SOURCES.includes(q.source)) err(`source 只能是 ${SOURCES.join('／')}`);
  if (q.difficulty !== undefined && q.difficulty !== null && q.difficulty !== '' && !DIFFICULTY_VALUES.includes(q.difficulty)) err('difficulty 只能是 B1、B2、C1 或空白');

  if (type && CHOICE_TYPES.has(type.key)) {
    const opts = Array.isArray(q.options) ? q.options.map(optText) : [];
    if (opts.length !== 4) err(`四選一題目需要 4 個選項(目前 ${opts.length} 個)`);
    if (opts.some(o => typeof o !== 'string' || !o.trim())) err('選項不可空白');
    const norm = opts.map(o => normEn(o));
    const dup = norm.filter((o, i) => norm.indexOf(o) !== i);
    if (dup.length) err(`選項重複：${[...new Set(dup)].join('、')}`);
    const hits = norm.filter(o => o === normEn(q.correctAnswer)).length;
    if (hits === 0) err('correctAnswer 不在選項中');
    if (hits > 1) err('correctAnswer 在選項中出現不只一次');
    // 字長是否過度突出(只提醒)
    if (opts.length === 4 && hits === 1) {
      const ci = norm.indexOf(normEn(q.correctAnswer));
      const lens = opts.map(o => o.length);
      const others = lens.filter((_, i) => i !== ci);
      const c = lens[ci], mx = Math.max(...others), mn = Math.min(...others);
      if ((c > mx && c >= mx * 1.7 && c - mx >= 3) || (c < mn && c * 1.7 <= mn && mn - c >= 3)) warn('正確答案的字長明顯比其他選項長或短，可能過度突出');
    }
  }
  if (type && TYPED_TYPES.has(type.key)) {
    const acc = Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : [];
    if (!acc.length) err('acceptedAnswers 至少要有一個答案');
    if (acc.some(a => typeof a !== 'string' || !/^[A-Za-z][A-Za-z' -]*$/.test(a.trim()))) err('acceptedAnswers 只能包含英文字母、空白、連字號與撇號');
    if (typeof q.correctAnswer === 'string' && !acc.map(normEn).includes(normEn(q.correctAnswer))) err('acceptedAnswers 必須包含 correctAnswer');
  }

  if (q.questionType === 'gsat-mock') {
    const blanks = (String(q.questionText || '').match(BLANK_RE) || []).length;
    if (blanks !== 1) err(`題幹需要剛好一個空格(___)，目前 ${blanks} 個`);
    const wc = countWords(q.questionText);
    if (wc < MOCK_WORDS.hardMin || wc > MOCK_WORDS.hardMax) err(`題幹 ${wc} 個字，超出可接受範圍(${MOCK_WORDS.hardMin}～${MOCK_WORDS.hardMax})`);
    else if (wc < MOCK_WORDS.min || wc > MOCK_WORDS.max) warn(`題幹 ${wc} 個字，學測模擬題原則上 ${MOCK_WORDS.min}～${MOCK_WORDS.max} 個字`);
    if (!q.difficulty) warn('未標示目標難度(B1／B2／C1)');
    if (!q.explanation) warn('缺少解析(explanation)');
    if (!q.translation) warn('缺少中文翻譯(translation)');
    const opts = Array.isArray(q.options) ? q.options.map(optText).filter(x => typeof x === 'string') : [];
    // 選項同詞族(例：create／creative)容易互相提示
    for (let i = 0; i < opts.length; i++) for (let j = i + 1; j < opts.length; j++) {
      if (sameFamily(opts[i], opts[j])) warn(`選項 ${opts[i]} 與 ${opts[j]} 屬於同一詞族`);
    }
    // 選項詞性：依字庫判斷每個選項可能的詞性，四個選項沒有共同詞性時提醒
    if (ctx.wordGroups && opts.length === 4) {
      const groups = opts.map(o => ctx.wordGroups(o));
      const known = groups.filter(g => g && g.size);
      if (known.length >= 2) {
        const inter = [...known[0]].filter(g => known.every(s => s.has(g)));
        if (!inter.length) warn('依字庫判斷，選項的詞性可能不一致');
      }
    }
    // 近義字：正確答案與誘答在字庫中的字義重疊(可能造成多重正解)
    if (ctx.wordGlosses && opts.length === 4) {
      const ans = normEn(q.correctAnswer);
      const ag = ctx.wordGlosses(ans);
      if (ag.length) {
        const as = unionSig(ag);
        opts.filter(o => normEn(o) !== ans).forEach(o => {
          const og = ctx.wordGlosses(o);
          if (og.length && sigOverlap(as, unionSig(og))) warn(`誘答 ${o} 與正確答案在字庫中的字義重疊，可能是近義字`);
        });
      }
    }
  }
  if (ctx.seenContent && type && typeof q.questionText === 'string') {
    const key = `${q.questionType}|${normEn(q.questionText)}|${normEn(q.correctAnswer)}`;
    if (ctx.seenContent.has(key)) err(`題目內容與 ${ctx.seenContent.get(key)} 重複`);
    else ctx.seenContent.set(key, q.questionId);
  }
  return { status: errors.length ? 'failed' : warnings.length ? 'warning' : 'passed', errors, warnings };
}

/* 學生測驗可使用的題目：自動檢查未失敗，且(自動練習題)或(已通過人工審查)；學測模擬題、教師匯入題、審查修訂題一定要已審查 */
export function isUsable(q) {
  if (!q || q.validationStatus === 'failed') return false;
  if (q.reviewStatus === 'rejected' || q.reviewStatus === 'pending') return false;
  if (q.questionType === 'gsat-mock' || REVIEWED_SOURCES.has(q.source)) return q.reviewStatus === 'approved';
  return q.reviewStatus === 'auto' || q.reviewStatus === 'approved';
}

/* 由字庫建立「英文字 → 可能詞性」「英文字 → 已知字義」查詢(供學測模擬題檢查) */
export function lexiconLookups(data) {
  const groups = new Map(), glosses = new Map();
  data.entries.forEach(e => (e.senses || []).forEach(s => {
    const w = normEn(s.form || e.headword);
    const g = singlePosGroup(s.pos);
    if (g) { const set = groups.get(w) || new Set(); set.add(g); groups.set(w, set); }
    if (s.gloss) { const arr = glosses.get(w) || []; arr.push(s.gloss); glosses.set(w, arr); }
  }));
  // 選項可能是變化後的字形(例：abandoned)：去掉常見字尾再查一次
  const look = (map, w) => {
    const x = normEn(w);
    if (map.has(x)) return map.get(x);
    for (const [re, rep] of [[/ies$/, 'y'], [/ied$/, 'y'], [/es$/, ''], [/s$/, ''], [/ed$/, ''], [/ed$/, 'e'], [/d$/, ''], [/ing$/, ''], [/ing$/, 'e'], [/([a-z])\1ed$/, '$1'], [/([a-z])\1ing$/, '$1']]) {
      const y = x.replace(re, rep);
      if (y !== x && map.has(y)) return map.get(y);
    }
    return null;
  };
  return { wordGroups: w => look(groups, w) || new Set(), wordGlosses: w => look(glosses, w) || [] };
}

/* 把題目整理成匯出格式(只保留文件列出的欄位與必要的附加欄位) */
export function exportQuestion(q) {
  const out = {};
  FIELDS.forEach(k => { out[k] = q[k] === undefined ? null : q[k]; });
  ['reviewNote', 'reviewer', 'reviewedAt', 'author', 'createdAt'].forEach(k => { if (q[k] !== undefined && q[k] !== null) out[k] = q[k]; });
  return out;
}

export { zhOverlap, glossSig };
