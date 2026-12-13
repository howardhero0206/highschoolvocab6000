# Phase 4 第二輪 Authored 題庫 (QB-L1-002～QB-L6-002) 複核、核准及匯入紀錄 (已結案)

- 來源：ChatGPT 交付第二輪 Authored 題庫 1,156 題，Claude 第一次複核 (通過 1,130、修訂 17、退回 9；阻擋：3,468 個誘答解析全為模板)。
  ChatGPT 補強版 1,159 題 (逐一改寫 3,477 個誘答解析，含 3 題條件式補題) 經 Claude 第二次獨立逐題複核：通過 1,151、Claude 修訂 8 (只改 12 個誘答解析)、退回 0、暫緩 0。
  複核交付包 `Vocabulary6000_Round2_Authored_Remediated_Claude_Reviewed.zip` (SHA-256 5f99566b414cf9d3918b7488497e08e0b87183c03200889c116cb947b8397d51)。
- 授權：Howard Chang 2026-12-13 授權 Claude 以其名義核准全部 1,159 題及四份教材修訂批次 (`teacher_authorization.json`)。不含 Derived 授權。
- 匯入順序 (先教材、後題目)：
  1. IMP-20261213-R2R01：B-L1-002-R01、B-L2-002-R01、B-L3-002-R01、B-L5-002-R01 (supersedes 原批次)，核准 9 項 (chest S003 retired 略過)，promote。
     修訂紀錄 `content_revision_record_r01.json`：內容修訂 6 筆 (club S003、day 詞條易混淆字、cancer S001、chest S002、canal S002、canvas S002)，chest S003 改為 retired。
  2. IMP-20261213-Q2：QB-L1-002～QB-L6-002 共 1,159 題，Claude 複核後改為 ai-reviewed (aiReviewedBy Claude) 再核准，暫緩 0，promote。
     3 題條件式補題 (L2-0126-S001-CC01、L3-0140-S002-RS01、L5-0115-S002-RS01) 在教材修訂上線後才通過 dependsOn 檢查。
- 複核紀錄：`question_review_record.csv` (逐題決定)、`rationale_review_record.csv` (3,477 個誘答解析逐項)、`claude_question_revision_record.json` (8 題修訂前後 SHA-256 及內容)。
- chest S003 (一組裝有特定物品的箱子；箱櫃) 併入 S002 後停用：保留原始 ID、revision 2、內容及學生紀錄，不刪除、不強制遷移。
  相容性回歸測試 `retired_sense_compatibility.json` (tests/e2e/retired-sense.mjs，58 項 × 3 種情境全數通過)。
- 結果：學生端 Authored 1,368 → 2,527 題、Derived 授權 4 題不變；既有 1,372 題逐題相同。字義 4,597 → 4,596 (以 v0.7.1 為基準，只少 chest S003)，熟字僻義確認 517 → 516。
  Derived 候選重建後排除 chest S003 (5 題)，授權範圍、derived-pinned、authored-holds、assessment holds 均未變更。版本 v0.8.0 (基於 main v0.7.1)。

## 延續至第三輪及後續批次的品質及相容性標準

1. 題目：逐題複核 (非抽樣)，四個選項都要有個別、非模板的誘答解析，不得誤引題幹或使用「新題幹」等過程用語；唯一正解、不洩題、不使用學生介面不允許的字詞。
2. 教材修訂一律用 -Rnn 批次 (supersedes)；內容有變 revision +1；被修訂而已上線的物件審查狀態必須是 ai-reviewed 才會被核准，避免從學生端消失。
3. 依賴新版教材 revision 的題目，必須在教材修訂 promote 之後另一次匯入 (dependsOn 閘門)。
4. 已上線字義只能改為 retired，不刪除、不重新編號、不強制遷移學生紀錄；promote 後、PR 前執行 `tests/e2e/retired-sense.mjs` (docs/BATCH-IMPORT.md §7)。
5. 每次匯入核對：Derived 授權、derived-pinned、authored-holds、assessment holds 不變；全庫 ID 無重複、無消失、revision 不倒退；既有學生端題目逐題相同。
