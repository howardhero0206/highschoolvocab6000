# Phase 4 第三輪 Authored 題庫 (QB-L1-003～QB-L6-003) 複核及核准紀錄

- 來源：ChatGPT 交付 `Vocabulary6000_Round3_Authored_Final_Candidate.zip` (1,130 題)，SHA256SUMS 全數吻合；匯入版本為 Claude Reviewed 最終版 (`teacher_authorization.json` 記錄兩個 ZIP 的 SHA-256)。
- Claude 逐題獨立複核全部 1,130 題及 3,390 則誘答解析 (非抽樣)：通過 1,105、修訂 25、退回 0、暫緩 0。每題修訂前後對照及雜湊見 `question_revision_record.json` (claudeReviewRevisions)。
- 教材修訂 (Howard 2026-12-13 同意)：`B-L{n}-003-R01` 取代 `B-L{n}-003`，修訂 5 則例句、改善 critic S001、earring(s) S002、downward(s) S002 的中文釋義，並為 earring(s) 及 downward(s) 新增用法說明。沒有刪除、合併或重新編號任何 ID。修訂的字義 revision +1，紀錄見 `content_revision_record.json`。earring(s)、downward(s) 兩組字義原本就共用 senseGroupId，屬於詞形變體，不需要合併。
- 受這些教材修訂影響的 8 題：依新字義 revision 更新 dependsOn，題目 revision +1 (critic PY01 同步更新正解文字；4 題重新連結 exampleId，L5 contemporary PY01 題幹改用新例句)。紀錄見 `question_revision_record.json` (contentSyncRevisions)。
- 核准：題目由 Claude 改為 ai-reviewed (aiReviewedBy Claude) 後，以 Howard Chang 名義核准 (IMP-20261213-235227)。
- 覆蓋：第三輪 1,135 個字義中，已出題 1,130 個；5 個暫不出題字義維持排除 (`coverage_summary.json`)。GM 每級 50 題，共 300 題。
- Derived：只重建候選題，授權範圍不變 (仍為 4 題配對)。
- 驗證警告 6 筆 (same-meaning-no-group) 來自原 B-L?-003 不同詞性字義，與第三輪教材匯入時相同。
