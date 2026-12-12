/* ==========================================================================
   學測日期預設值（Phase 6）
   - 只收錄「可驗證的官方公告」：財團法人大學入學考試中心基金會（大考中心）的考試簡章。
   - 每筆都保留來源文件、發布日期、網址與本專案查核日期；不得自行推測未公告的考試日期。
   - 考試結束後不再當作預設值；下一屆日期公告並經查核後，再在這裡新增一筆（經 PR 更新）。
   - 學生可以不使用預設值，自行輸入任何目標日期。
   ========================================================================== */
import { indexOfDayKey } from '../srs/time.js';

export const OFFICIAL_EXAMS = Object.freeze([
  Object.freeze({
    id: 'gsat-116',
    label: '116 學年度學科能力測驗',
    short: '116 學測',
    start: '2027-01-22',   // 星期五
    end: '2027-01-24',     // 星期日
    source: '大考中心《116學年度考試簡章》（初版，民國 115 年 8 月 4 日發行）',
    sourceUrl: 'https://www.ceec.edu.tw/files/file_pool/1/0q215601929252011195/116%e5%ad%b8%e5%b9%b4%e5%ba%a6%e7%b0%a1%e7%ab%a0.pdf',
    publishedAt: '2026-08-04',
    verifiedAt: '2026-12-11',
    note: '簡章載明考試日期為 116 年 1 月 22 日（五）至 1 月 24 日（日）；倒數以第一天考試日計算。英文考科的確切日期請以大考中心公告為準。',
  }),
]);

/* 目前仍可使用的官方日期（考試最後一天之前）；沒有時回傳 null */
export function nextOfficialExam(todayIdx) {
  return OFFICIAL_EXAMS.find(x => indexOfDayKey(x.end) >= todayIdx) || null;
}
export function examById(id) { return OFFICIAL_EXAMS.find(x => x.id === id) || null; }
