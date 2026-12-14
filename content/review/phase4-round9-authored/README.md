# 第九輪 Authored 題庫 (QB-L1-009～QB-L6-009)：Claude 獨立複核及核准匯入

狀態：**Howard 2026-12-14 核准，IMP-20261214-170255 匯入 (main 82f8be5)，merge main f099858 (第八輪 v0.15.3) 後重建，v0.15.4 (PR #24)**。正式題目在 `content/questions/L1～L6/QB-L?-009.json`；同次匯入教材修訂 B-L5-009-R01 (見 `../phase4-round9-r01/`)。

- 基準：main 82f8be5 (v0.15.2，含第七輪題庫)；ChatGPT 交付 `Vocabulary6000_Round9_Authored_PART05_cumulative.zip` (SHA-256 23a10e5d…，SHA256SUMS 40/40 相符)。
- 1,231 題逐題複核：通過 512、僅技術欄位 83 (介系詞題 partOfSpeech 改為字義詞性)、內容修訂 636 (解析 485、情境重複／跨輪洩答 80、第二答案 45、譯文 11、多義重疊 11、選項格式 2、題幹錯置 2)。全部保留 Question ID、dedupeGroup、正解及正解位置，修訂題 revision +1。
- 3,693 則誘答解析：通過 2,804、解析修訂 827、誘答更換 62。合理第二答案 45 題全部修正，剩 0。
- 跨輪比對：與 main 7,619 題 (含第七輪) 及第八輪 PR #23 待匯入 965 題比對 (merge 後以含第八輪的 main 8,584 題重跑)，改寫第九輪這一側 40 題 (既有輪次 27、第七輪 9、第八輪 4)。
- 1,041 字義：可命題 1,027 個 100% 覆蓋；暫緩 14 個無題目，暫緩總表 136 不變；subjective n.、suppress n. 正式例外維持；Derived 授權不變。stumble S003 下一輪補題。
- 驗證：六級 validate_content 錯誤 0、警告 0；與全庫無 ID、dedupeGroup、題幹衝突；promote 及 CI 等同檢查通過；學生端題目 8,556→9,787 (main f099858 為基準)，既有 8,552 題逐題比對 0 變更。

| 檔案 | 內容 |
|---|---|
| `teacher_authorization.json` | Howard 核准紀錄 |
| `question_revision_record.json` | 719 筆修訂前後完整題目、SHA-256、類別、原因 |
| `validation.json` | 匯入前驗證、匯入及測試結果 |
| `sense_coverage_register.json` | 1,041 字義覆蓋登記 (14 個暫緩) |
| `dedupe_and_protection.json` | 跨輪去重、跨題洩答及既有資料保護 |
| `dependsOn_sync_record.json` | stumble R01 後 3 題 dependsOn 同步 |
| `holds_exceptions_and_stumble_upon.json` | 暫緩字義、詞性例外及 stumble upon 決定 |
