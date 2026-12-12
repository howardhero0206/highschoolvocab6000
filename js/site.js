/* ==========================================================================
   網站識別資訊（Phase 2.1）：網站名稱、版本、開發者署名
   中文品牌名稱 Phase 8.2.1 起為「學測英文字彙學習平台」（Howard 指定；英文名稱 GSAT Vocabulary Lab 不變）
   全站署名（側邊導覽列、頁尾、首頁標語、個人設定「關於本站」）都從這裡讀取，
   修改時只改這一個檔案；index.html 的 <meta name="author"> 需同步維持「Howard Chang」。
   ========================================================================== */

export const SITE = Object.freeze({
  name: 'GSAT Vocabulary Lab',
  nameZh: '學測英文字彙學習平台',
  /* 網站版本：主版號對應開發階段（Phase 2.1 → 2.1.x、Phase 3 → 3.0.x、Phase 4 → 4.0.x、Phase 5 → 5.0.x、Phase 6 → 6.0.x、Phase 7 → 7.0.x、Phase 8 → 8.0.x、Phase 8.1 → 8.1.x、Phase 8.2 → 8.2.0、Phase 8.2.1 → 8.2.1、v8.2.2 手機版介面微調 → 8.2.2）；字庫資料版本另見 data/manifest.json。
     這是全站唯一的版本來源：sw.js 的快取版本由 tools/build_offline.mjs 從這裡讀取，data/changelog.json 最新版本必須相同。 */
  version: '8.2.2',
  phase: 'Phase 8.2.2 手機版介面微調',
  releasedAt: '2026-12-12',
  intro: '專為臺灣高中生準備學測英文設計的字彙學習平台。整合 111～115 學年度學測英文單字，'
    + '每個字義都附中英文例句與學測出處，並可個別標記熟悉度、收藏、以互動單字卡練習、'
    + '依 FSRS 演算法安排每個字義的智慧間隔複習、以多種題型自我測驗並自動整理錯題本、'
    + '依目標與考試日期建立個人化學習計畫、以學習分析了解自己的進度與弱點，'
    + '整理自己的單字本、筆記與標籤，列印講義，並備份學習紀錄。'
    + '免登入、不需安裝（也可以加入主畫面離線使用），學習紀錄只存在妳自己的瀏覽器。',
  /* Phase 8：公開測試中（低調標示，不代表所有瀏覽器與裝置都已驗證） */
  beta: true,
  /* Phase 8：意見回饋表單網址（Google 表單）。留空時網站不顯示回饋連結；設定後才會出現「填寫意見回饋」。
     只接受 https://docs.google.com/forms/ 或 https://forms.gle/ 開頭的網址。 */
  feedbackUrl: '',
});

/* 開發者署名：三行文字固定不變，請勿改寫或翻譯 */
export const CREDIT = Object.freeze({
  lead: 'Designed & Developed by',
  author: 'Howard Chang',
  school: "Kaohsiung Girls' Senior High School",
  motto: 'Every word brings you one step closer.',
});

/* 「關於本站」的網址（個人設定頁內的區塊） */
export const ABOUT_HREF = '#/settings?section=about';
