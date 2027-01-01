/* ==========================================================================
   字庫詞條的動詞三態：原形 – 過去式 – 過去分詞 (純計算，不操作畫面)
   - 字形由 js/lemma.js 的同一套規則及不規則動詞表產生，與變化形搜尋一致。
   - 搜尋要認得所有寫法；這裡是給學生記的，罕用或古體寫法 (abode、throve、stricken…) 不列出，
     同樣通行的寫法以 / 並列 (burned/burnt、canceled/cancelled)。用法細節以詞條的用法說明為準。
   - 三態依意思不同的動詞 (lie、hang、bid、can) 分組列出並註明意思。
   - 情態助動詞沒有過去分詞；must 及 beware 沒有過去式及過去分詞。
   ========================================================================== */
import { pastForms, verbBases, MODAL_PAST } from './lemma.js';

const parse = s => { const [base, past, pp] = s.trim().split(/\s+/); return { base, past: past.split('/'), pp: pp.split('/') }; };

/* 顯示用的常用寫法 (搜尋用的表另收罕用寫法，或並列順序不同) */
const COMMON = new Map(`abide abided abided|broadcast broadcast broadcast|clothe clothed clothed|diagram diagrammed/diagramed diagrammed/diagramed|
  kidnap kidnapped kidnapped|mow mowed mown/mowed|shine shone shone|strike struck struck|thrive thrived thrived|
  worship worshipped/worshiped worshipped/worshiped`.split('|').map(parse).map(x => [x.base, x]));

/* 依意思分組 */
const BY_SENSE = {
  lie: [{ ...parse('lie lay lain'), note: '躺；位於' }, { ...parse('lie lied lied'), note: '說謊' }],
  hang: [{ ...parse('hang hung hung'), note: '懸掛' }, { ...parse('hang hanged hanged'), note: '處以絞刑' }],
  bid: [{ ...parse('bid bid bid'), note: '出價；投標' }, { ...parse('bid bade bidden'), note: '道別 (正式)' }],
};

const modal = w => ({ base: w, past: [MODAL_PAST[w]], pp: [], note: '助動詞，沒有過去分詞' });

/* 個別處理的詞條 */
const BY_HEADWORD = {
  be: [{ ...parse('be was/were been'), now: 'am/is/are' }],
  can: [modal('can'), { ...parse('can canned canned'), note: '裝罐保存' }],
  'O.K./OK/okay': [parse("OK OK'd OK'd"), parse('okay okayed okayed')],
  'photograph/photo': [parse('photograph photographed photographed')],   // photo 一般只作名詞
  underlying: [parse('underlie underlay underlain')],                    // 官方詞頭是 underlie 的現在分詞
  must: [{ base: 'must', past: [], pp: [], note: '助動詞，沒有過去式及過去分詞' }],
  beware: [{ base: 'beware', past: [], pp: [], note: '只用原形，沒有過去式及過去分詞' }],
};

/*
  詞條的動詞三態：[{ base, past: [...], pp: [...], note?, now? }]；沒有動詞用法時為空陣列。
  past 或 pp 為空＝沒有該形式 (note 有說明)；now＝be 的現在式。
*/
export function verbForms(e) {
  if (BY_HEADWORD[e.headword]) return BY_HEADWORD[e.headword];
  if ((e.pos || []).includes('aux') && Object.hasOwn(MODAL_PAST, e.headword)) return [modal(e.headword)];   // may、shall、will
  return verbBases(e).flatMap(base => BY_SENSE[base] || [{ base, ...(COMMON.get(base) || pastForms(base)) }]);
}
