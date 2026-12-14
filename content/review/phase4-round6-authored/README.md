# 第六輪 Authored 題庫 (QB-L1-006～QB-L6-006)：Claude 獨立複核及核准匯入

狀態：**Howard 2026-12-14 核准，IMP-20261214-125043 匯入，v0.14.6 (PR #20)**。正式題目在 `content/questions/L1～L6/QB-L?-006.json`。

- 基準：main 11673e1 (v0.14.5)；ChatGPT 交付 `Vocabulary6000_Round6_Authored_for_Claude.zip`
- 900 題＝ChatGPT 編寫、Claude 複核的 896 題＋Howard 確認解除暫緩的 4 個字義各 1 題 (Claude 命題)。
- 896 題逐題複核：語言品質通過 635、修訂 261；另 137 題學測模擬題 dedupeGroup 字尾 `-MOCK` 改 `-GM-R6` (其中 78 題只有這項技術修正)。保留全部 Question ID，revision +1。
- 2,688 則誘答解析：通過 2,372、改寫 262 (連同誘答更換 54)。
- 903 字義：可命題 890 個 100% 覆蓋；第六輪暫緩 17 → 13 (解除 intimate n.、overall n.、maiden n.、mute n.)，暫緩總表 105 → 101。
- 驗證：六級 validate_content 錯誤 0、警告 0；與全庫 5,796 題無 ID、dedupeGroup、題幹衝突；單元 76/76、批次 11/11、E2E phase3 32/32、phase2-quiz 98/98、scenarios 64/64、停用字義 58/58、GSAT 隔離 29/29。

| 檔案 | 內容 |
|---|---|
| `teacher_authorization.json` | Howard 核准紀錄 |
| `question_revision_record.json` | 339 筆修訂前後完整題目、SHA-256、類別、原因、審查者 |
| `validation.json` | 匯入前驗證、沙盒及測試結果、全庫統計 |
| `sense_coverage_register.json` | 903 字義覆蓋登記 (匯入前，17 個暫緩) |
| `hold_conditional_release_review.json` | 17 個暫緩字義複核 (8 個條件式解除：建議解除 4、維持 4) |
| `hold_release_candidates.json`、`hold_release_record.json` | 解除暫緩的 4 題及解除紀錄 |
| `dedupe_and_protection.json` | 跨輪去重及既有資料保護 |
