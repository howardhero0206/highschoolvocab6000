# 第七輪 Authored 題庫 (QB-L1-007～QB-L6-007)：Claude 獨立複核及核准匯入

狀態：**Howard 2026-12-14 核准，IMP-20261214-154000 匯入，v0.15.2 (PR #22)**。正式題目在 `content/questions/L1～L6/QB-L?-007.json`。

- 基準：main c8d585a (v0.15.1)；ChatGPT 交付 `Vocabulary6000_Round7_Authored_Final_for_Claude.zip` (SHA-256 a395a200…，SHA256SUMS 149/149 及 approved_source 95/95 相符)
- 923 題逐題複核：通過 801、修訂 122 (題幹改寫 34、誘答更換 46)。全部保留 Question ID、Sense ID、dedupeGroup 及正解，修訂題 revision +1。
- 2,769 則誘答解析：通過 2,596、解析修訂 127、誘答更換 46。
- ChatGPT 弱排除標記 26 題全部修訂；ChatGPT 本輪修訂 9 題中 7 題確認、2 題再修訂。
- 932 字義：可命題 922 個 100% 覆蓋 (每個至少 1 題通過複核)；暫緩 10 個維持、無題目；暫緩總表 136 不變；post adv. 正式例外維持；新增暫緩 0、新增 Derived 授權 0。
- 驗證：六級 validate_content 錯誤 0、警告 0；與全庫 6,696 題無 ID、dedupeGroup、題幹衝突；沙盒 stage→approve→lock→promote 通過；測試結果見 `validation.json`。

| 檔案 | 內容 |
|---|---|
| `teacher_authorization.json` | Howard 核准紀錄 |
| `question_revision_record.json` | 122 筆修訂前後完整題目、SHA-256、類別、原因、審查者 |
| `validation.json` | 匯入前驗證、沙盒及測試結果、全庫統計 |
| `sense_coverage_register.json` | 932 字義覆蓋登記 (10 個暫緩) |
| `dedupe_and_protection.json` | 跨輪去重及既有資料保護 |
