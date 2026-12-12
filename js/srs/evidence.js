/* ==========================================================================
   測驗結果與智慧複習的介面(Phase 4 定義；Phase 5 自我測驗已實作，但仍「不啟用」排程連動)
   - Phase 5：測驗作答結果由 js/quiz/qstore.js 寫入 quizResults(resultId＝測驗 ID-題號)，題型定義在 js/quiz/types.js。
     依 Howard 確認的規則，SCHEDULE_FROM_QUIZ 維持 false：測驗正確與否不會改變熟悉度或 FSRS 排程。
   - Phase 5 的自我測驗成績存在 IndexedDB `quizResults`(Phase 2 已預留，keyPath resultId 自動遞增、索引 at)。
   - Phase 4 規定：測驗結果「不會」自動寫入熟悉度(senseStates.level)或複習排程(reviewStates)，
     三者分開保存：主觀熟悉度、智慧複習的自評回想(reviewLogs source:'srs')、客觀測驗正確率(quizResults)。
   - 完成報告的「自評回想率」只來自智慧複習的自評，與測驗正確率分開計算、分開顯示。
   - Phase 5 若要讓測驗結果影響排程，必須先經 Howard 確認，並遵守學習邏輯規範
     (已熟練答錯要降級、答對維持、一次答對不升為已熟練、只影響被測驗的那一個字義)。
     屆時把 SCHEDULE_FROM_QUIZ 改為 true，並在 model.scheduleEvents 加入 quizToEvent 的結果即可，不需要升級資料庫版本。
   ========================================================================== */

import { ENTRY_RE, SENSE_RE, TARGET_RE, isEntryId, isSenseId } from '../ids.js';
import { QUIZ_TYPES as QT } from '../quiz/types.js';

export const SCHEDULE_FROM_QUIZ = false;   // Phase 4／5：測驗結果不影響排程
export const QUIZ_RESULT_VERSION = 1;

/* 題型(Phase 4 預留前 5 種；Phase 5 擴充為 13 種，定義在 js/quiz/types.js；ID 一經使用不可更改) */
export const QUIZ_TYPES = Object.freeze(QT.map(t => ({ key: t.key, label: t.label })));
const TYPE_KEYS = new Set(QUIZ_TYPES.map(t => t.key));
const SENSE_ID_RE = SENSE_RE;
const ENTRY_ID_RE = ENTRY_RE;

/*
  一筆測驗結果(一題、一個字義)的格式。不合格回傳 null。
  { v, at, quizId, type, senseId, entryId, correct, elapsedMs, answer, choices }
*/
export function cleanQuizResult(r) {
  if (!r || typeof r !== 'object') return null;
  const at = Number(r.at);
  if (!Number.isFinite(at) || at <= 0) return null;
  if (typeof r.senseId !== 'string' || !SENSE_ID_RE.test(r.senseId)) return null;
  if (!TYPE_KEYS.has(r.type)) return null;
  if (typeof r.correct !== 'boolean') return null;
  const ms = Number(r.elapsedMs);
  return {
    v: QUIZ_RESULT_VERSION,
    at,
    quizId: typeof r.quizId === 'string' ? r.quizId.slice(0, 80) : null,
    type: r.type,
    senseId: r.senseId,
    entryId: typeof r.entryId === 'string' && ENTRY_ID_RE.test(r.entryId) ? r.entryId : null,
    correct: r.correct,
    elapsedMs: Number.isFinite(ms) && ms >= 0 ? Math.min(Math.round(ms), 3600000) : null,
    answer: typeof r.answer === 'string' ? r.answer.slice(0, 200) : null,
    choices: Array.isArray(r.choices) ? r.choices.filter(c => typeof c === 'string').slice(0, 8).map(c => c.slice(0, 200)) : null,
  };
}

/* 測驗結果 → 排程事件。Phase 4 一律回傳 null(不影響排程)。 */
export function quizToEvent(result) {
  if (!SCHEDULE_FROM_QUIZ) return null;
  const r = cleanQuizResult(result);
  if (!r) return null;
  return { at: r.at, rating: r.correct ? 'good' : 'again', logId: `quiz-${r.quizId || 'x'}-${r.at}`, seed: false, quiz: true };
}

/* 同一批結果的正確率(客觀表現；不要與自評回想率混在一起) */
export function accuracy(results) {
  const list = (results || []).map(cleanQuizResult).filter(Boolean);
  if (!list.length) return null;
  return list.filter(r => r.correct).length / list.length;
}
