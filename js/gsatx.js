/* ==========================================================================
   歷屆學測對照 (GSAT Vocabulary Lab 111～115 學測字庫) 的狀態與共用說明文字
   - 對照資料經 Howard 抽查核准後才由建置工具輸出 (data/gsat/crosswalk.json)；未輸出時各處顯示「建置中」。
   - 「歷屆高頻」＝詞條出現在 2 個以上學測學年度 (e._.years 為學年度清單，見 data.js)。
   ========================================================================== */
import { getData } from './data.js';

export const HF_MIN_YEARS = 2;
export const GSAT_SCOPE = '111～115 學年度學測字庫';

export function crosswalkInfo() { const d = getData(); return (d && d.crosswalk) || { available: false }; }
export function crosswalkReady() { return !!crosswalkInfo().available; }
/* 加在選項名稱後面：沒有對照資料時提示「建置中」 */
export function hfTag() { return crosswalkReady() ? '' : ' (對照資料建置中)'; }
/* 規則說明 */
export function hfRule() {
  return `依歷屆學測對照資料 (${GSAT_SCOPE})，出現在 ${HF_MIN_YEARS} 個以上學年度的詞條 (全部字義)。`
    + (crosswalkReady() ? '' : '對照資料建置中，目前沒有符合的詞條。');
}
export function hfPrioNote(tail) { return `依歷屆學測對照資料${crosswalkReady() ? ` (${GSAT_SCOPE})` : ' (建置中)'}，${tail}`; }
