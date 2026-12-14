# 第六輪 Authored 題庫 Claude 獨立複核 (QB-L1-006～QB-L6-006)

狀態：**pending，待 Howard 核准**。本資料夾只存放複核結果，不在 `content/questions/`，學生網站不受影響。

- 基準：main 11673e1 (v0.14.5)；ChatGPT 交付 `Vocabulary6000_Round6_Authored_for_Claude.zip`
- 896 題逐題複核：語言品質通過 635、修訂 261；另 137 題學測模擬題 dedupeGroup 字尾 `-MOCK` 改 `-GM-R6` (其中 78 題只有這項技術修正)。保留全部 Question ID，revision +1。
- 2,688 則誘答解析：通過 2,372、改寫 262 (連同誘答更換 54)。
- 903 字義：可命題 886 個 100% 覆蓋；17 個暫緩字義維持 held、無題目。
- 驗證：六級 validate_content 錯誤 0、警告 0；與全庫 5,796 題無 ID、dedupeGroup、題幹衝突；沙盒 stage→approve (模擬)→lock→promote 通過；單元 76/76、批次 11/11、E2E phase3 32/32、phase2-quiz 98/98、scenarios 64/64、停用字義 58/58、GSAT 隔離 29/29。

| 檔案 | 內容 |
|---|---|
| `questions_pending/QB-L?-006.json` | 最終版題庫 (pending) |
| `question_revision_record.json` | 339 筆修訂前後完整題目、SHA-256、類別、原因、審查者 |
| `validation.json` | 驗證、沙盒及測試結果、全庫統計 |
| `sense_coverage_register.json` | 903 字義覆蓋登記 |
| `hold_conditional_release_review.json` | 17 個暫緩字義複核 (8 個條件式解除：建議解除 4、維持 4) |
| `hold_release_candidates.json` | 建議解除 4 個字義的候選題 (提案，未匯入) |
| `dedupe_and_protection.json` | 跨輪去重及既有資料保護 |

Howard 核准後：`review.status` 改 ai-reviewed → `tools/import_batch.py stage` 本資料夾的 `questions_pending/` → `approve_batch.py --by "Howard Chang"` → lock → promote，版本取合併當下 main 的下一個 patch，並補 `teacher_authorization.json`。
