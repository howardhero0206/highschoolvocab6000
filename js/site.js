/* ==========================================================================
   網站識別資訊：網站名稱、版本、開發者署名 (Vocabulary 6000 Lab)
   全站署名 (側邊導覽列、頁尾、首頁標語、個人設定「關於本站」) 都從這裡讀取，
   修改時只改這一個檔案；index.html 的 <meta name="author"> 需同步維持「Howard Chang」。
   框架沿用 GSAT Vocabulary Lab v8.2.2 (commit 6bf9de1)，兩站資料完全隔離 (見 js/namespace.js)。
   ========================================================================== */

export const SITE = Object.freeze({
  name: 'Vocabulary 6000 Lab',
  shortName: 'Vocab 6000',
  nameZh: '高中英文分級字彙學習平台',
  /* 網站版本：0.x 為開發及試行階段 (Phase 1 框架 → 0.1.x；Phase 2 Pilot 100 試行 → 0.2.x)，6,012 詞條完整教材正式發布後才進入 1.0.0。
     這是全站唯一的版本來源：sw.js 的快取版本由 tools/build_offline.mjs 從這裡讀取，data/changelog.json 最新版本必須相同。
     資料版本另見 data/manifest.json (dataVersion，以及各級別 contentVersion / questionBankVersion)。 */
  version: '0.17.0',
  /* 版本階段說明 (Phase 5.2，U-09)：移除過時的「Pilot 100 試行版」；6,012 詞條教材已全部開放，網站仍在 0.x 公開測試 */
  phase: '公開測試版',
  releasedAt: '2026-12-14',
  /* 框架來源 (唯讀參考) */
  basedOn: Object.freeze({ name: 'GSAT Vocabulary Lab', version: '8.2.2', commit: '6bf9de1648bf2f34ed380b26879f63d871682235' }),
  intro: '專為臺灣高中生設計的英文分級字彙學習平台。以大考中心高中英文參考詞彙表 (111 學年度起適用) 的全部官方詞條為核心，'
    + '依 Level 1～6 分級整理。教材經審查核准後，每個字義都附中英文例句，並可個別標記熟悉度、收藏、以互動單字卡練習、'
    + '依 FSRS 演算法安排每個字義的智慧間隔複習、以多種題型自我測驗並自動整理錯題本、'
    + '依目標與考試日期建立個人化學習計畫、以學習分析了解自己的進度與弱點，'
    + '整理自己的單字本、筆記與標籤，列印講義，並備份學習紀錄。'
    + '免登入、不需安裝 (也可以加入主畫面離線使用)，學習紀錄只存在妳自己的瀏覽器。',
  /* 開發中 (低調標示) */
  beta: true,
  /* Phase 8：意見回饋表單網址(Google 表單)。留空時網站不顯示回饋連結；設定後才會出現「填寫意見回饋」。
     只接受 https://docs.google.com/forms/ 或 https://forms.gle/ 開頭的網址。 */
  feedbackUrl: '',
});

/* 開發者署名：三行文字及正式標語固定不變，請勿改寫或翻譯 */
export const CREDIT = Object.freeze({
  lead: 'Designed & Developed by',
  author: 'Howard Chang',
  school: "Kaohsiung Girls' Senior High School",
  motto: 'Small words. Big possibilities.',
});

/* 「關於本站」的網址(個人設定頁內的區塊) */
export const ABOUT_HREF = '#/settings?section=about';

/* 品牌標誌：深藍底白色 V (樣式見 css/app.css .brand-mark) */
export const BRAND_MARK_SVG = '<svg viewBox="0 0 64 64" width="20" height="20" focusable="false"><path d="M15 16h9.2L32 39.6 39.8 16H49L36.9 48h-9.8z" fill="currentColor"/></svg>';
