/* ==========================================================================
   Phase 3.1：執行期題庫檔案格式 (網站載入題庫及建置驗證共用)
   - formatVersion 1 (v0.2.0)：{ questions: [完整執行期題目] }
   - formatVersion 2：
     encoding "defaults"    (authored)：每檔相同的欄位 (題型、級別、狀態…) 放在 defaults，題目只保留其他欄位；
                                         題幹、選項、正解、翻譯、個別化誘答解析全部原樣保存。
     encoding "derived-ref" (derived) ：每題只存引用，內容由同級 lex.json 重建 (js/quiz/derived-ref.js)。
   ========================================================================== */
import { decodeFile, lazyFile } from './derived-ref.js';

export function expandAuthored(file) {
  const d = file.defaults || {};
  return (file.questions || []).map(q => ({ ...d, ...q }));
}

/* file：題庫檔物件；getLex(path) → Promise<lex 物件> (derived-ref 才需要) */
export async function decodeQuizFile(file, getLex) {
  if (!file || typeof file !== 'object') throw new Error('invalid-quiz-file');
  if (file.formatVersion === 1 || !file.encoding) return file.questions || [];
  if (file.encoding === 'defaults') return expandAuthored(file);
  if (file.encoding === 'derived-ref') {
    const lex = await getLex(file.lex);
    const qs = decodeFile(file, lex);
    if (typeof file.count === 'number' && qs.length !== file.count) throw new Error('quiz-file-count-mismatch');
    return qs;
  }
  throw new Error('unknown-quiz-encoding');
}

/* 網站載入用：derived-ref (配對題除外) 回傳延遲解碼項目 { senseId, get() }，其他格式回傳完整題目 */
export async function decodeQuizFileLazy(file, getLex) {
  if (file && file.encoding === 'derived-ref' && file.type !== 'matching') {
    const lex = await getLex(file.lex);
    const qs = lazyFile(file, lex);
    if (typeof file.count === 'number' && qs.length !== file.count) throw new Error('quiz-file-count-mismatch');
    return qs;
  }
  return decodeQuizFile(file, getLex);
}
