/* ==========================================================================
   共用 ID 規則 (Vocabulary 6000 Lab Phase 1)
   全站唯一的 ID 格式來源：學習紀錄、FSRS、錯題本、學習計畫、單字本、備份、
   題庫匯入及驗證工具 (tools/) 都從這裡引用，不得在其他檔案另寫 ID 正規表示式。
   - 官方詞條   CEEC108-L{1～6}-{0001～1002}      例：CEEC108-L1-0001
   - 詞形       {entryId}-F{01～99}                例：CEEC108-L1-0001-F02
   - 字義       {entryId}-S{001～999}              例：CEEC108-L1-0002-S001 (試行教材既有 ID 全部沿用)
   - 義群       {entryId}-G{01～99}
   - 例句       {senseId}-EX{01～99}
   - 搭配詞     {senseId}-C{01～99}
   - 題目       Q-{senseId}-{題型代碼}{D?}{兩位流水號}  例：Q-CEEC108-L1-0002-S001-CC01 (authored)、-MCD01 (derived)
   ID 一經發布不得重新編號或重新使用；本檔只驗證格式，存在與否由資料層判定。
   ========================================================================== */

export const ID_SCHEME = 'ceec108-v1';
export const LEVELS = Object.freeze([1, 2, 3, 4, 5, 6]);
export const ENTRIES_PER_LEVEL = 1002;

export const ENTRY_RE = /^CEEC108-L([1-6])-(\d{4})$/;
export const FORM_RE = /^(CEEC108-L[1-6]-\d{4})-F(\d{2})$/;
export const SENSE_RE = /^(CEEC108-L[1-6]-\d{4})-S(\d{3})$/;
export const GROUP_RE = /^(CEEC108-L[1-6]-\d{4})-G(\d{2})$/;
export const EXAMPLE_RE = /^((CEEC108-L[1-6]-\d{4})-S\d{3})-EX(\d{2})$/;
export const COLLOCATION_RE = /^((CEEC108-L[1-6]-\d{4})-S\d{3})-C(\d{2})$/;
export const QUESTION_RE = /^Q-(CEEC108-L[1-6]-\d{4}-S\d{3})-(MC|WC|SP|CC|CT|LI|LS|PO|PY|RS|MA|PR|GM)(D)?(\d{2})$/;
/* 單字本項目：e:{entryId} 或 s:{senseId} */
export const TARGET_RE = /^(e:CEEC108-L[1-6]-\d{4}|s:CEEC108-L[1-6]-\d{4}-S\d{3})$/;

/* 字串可放進 RegExp 原始碼的版本 (供需要組合的模組使用) */
export const ENTRY_SRC = 'CEEC108-L[1-6]-\\d{4}';
export const SENSE_SRC = ENTRY_SRC + '-S\\d{3}';

export const isEntryId = id => typeof id === 'string' && ENTRY_RE.test(id) && entryNo(id) >= 1 && entryNo(id) <= ENTRIES_PER_LEVEL;
export const isFormId = id => typeof id === 'string' && FORM_RE.test(id) && Number(FORM_RE.exec(id)[2]) >= 1;
export const isSenseId = id => typeof id === 'string' && SENSE_RE.test(id) && Number(SENSE_RE.exec(id)[2]) >= 1;
export const isGroupId = id => typeof id === 'string' && GROUP_RE.test(id);
export const isExampleId = id => typeof id === 'string' && EXAMPLE_RE.test(id);
export const isCollocationId = id => typeof id === 'string' && COLLOCATION_RE.test(id);
export const isQuestionId = id => typeof id === 'string' && QUESTION_RE.test(id);
export const isTarget = t => typeof t === 'string' && TARGET_RE.test(t);

function entryNo(id) { const m = ENTRY_RE.exec(id); return m ? Number(m[2]) : 0; }

/* 由任一子 ID 取得所屬詞條 ID；格式不符回傳 null */
export function entryOf(id) {
  if (typeof id !== 'string') return null;
  const m = /^(CEEC108-L[1-6]-\d{4})(?:-|$)/.exec(id);
  return m ? m[1] : null;
}
/* 由 ID 取得官方級別 1～6 (題目 ID 也適用)；格式不符回傳 null */
export function levelOf(id) {
  if (typeof id !== 'string') return null;
  const m = /^(?:Q-)?CEEC108-L([1-6])-/.exec(id);
  return m ? Number(m[1]) : null;
}
export function senseOfExample(id) { const m = EXAMPLE_RE.exec(id || ''); return m ? m[1] : null; }

/* 建立 ID (只用於工具及測試；正式資料一律使用交付檔內的 ID) */
export const makeEntryId = (level, no) => `CEEC108-L${level}-${String(no).padStart(4, '0')}`;
export const makeFormId = (entryId, n) => `${entryId}-F${String(n).padStart(2, '0')}`;
export const makeSenseId = (entryId, n) => `${entryId}-S${String(n).padStart(3, '0')}`;
export const makeExampleId = (senseId, n) => `${senseId}-EX${String(n).padStart(2, '0')}`;

/* 介面顯示用：官方級別 (勿與熟悉度 levels.js 混用) */
export const ceecLabel = n => `Level ${n}`;
export const levelLabel = ceecLabel;   // 別名；注意 levels.js 另有熟悉度的 levelLabel，介面程式請用 ceecLabel
