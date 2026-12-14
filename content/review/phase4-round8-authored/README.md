# 第八輪 Authored 題庫 (QB-L1-008～QB-L6-008)：Claude 獨立複核及核准匯入

狀態：**Howard 2026-12-14 16:49 (台北) 核准，IMP-20261214-165013 匯入，v0.15.3 (PR #23)**。正式題目在 `content/questions/L1～L6/QB-L?-008.json`；學生端 7,591 → 8,556 題，既有 7,587 題逐題不變。

- 基準：main c8d585a (v0.15.1)，交付前改對 82f8be5 (v0.15.2，第七輪已上線) 重比對；ChatGPT 交付 `Vocabulary6000_Round8_Authored_PART07_final_cumulative.zip` (SHA-256 0ac744d4…)，其 v0.14.5 索引 (5,796 題、holds 105、POS 例外 6) 已過時，全部以 main 重產 (6,696 題、holds 136、POS 例外 9)。
- 965 題逐題複核：通過 505、修訂 460 (第二答案 123、解析不具體/hedge/循環 308、跨題洩答 19、冠詞洩題 10、其他 8，計次)；刪除 0、暫緩 0。保留全部 Question ID、dedupeGroup、senseId 及正解，revision 0→1。
- 2,895 則誘答解析：通過 2,220、改寫 607、誘答更換 68；題幹改寫 98 題。PART 07 修訂 14 題：通過 7、再修 7。
- 991 字義：可命題 965 個 100% 覆蓋；第八輪 26 個暫不出題字義目標題 0、誘答 0 (main 總表 136 不變)。
- 跨題洩答：對 main 82f8be5 (v0.15.2，7,619 題，含第七輪)＋Derived 4 題及第九輪待審 1,231 題雙向比對。
- 驗證：六級 validate_content 錯誤 0、警告 0；沙盒 (main c8d585a) stage→approve (模擬)→lock→promote 通過，學生端 6,668 → 7,633，既有 6,664 題逐題不變；CI 等同檢查全過；E2E phase3 32/32、phase2-quiz 98/98、scenarios 64/64、停用字義 58/58、GSAT 隔離 29/29；單元 Node 6/6、Python 76/76。

| 檔案 | 內容 |
|---|---|
| `teacher_authorization.json` | Howard 核准紀錄 |
| `question_revision_record.json` | 460 題修訂前後完整題目、SHA-256、類別、原因 |
| `validation.json` | 匯入前驗證、沙盒、測試及全庫統計 |
| `sense_coverage_register.json` | 991 字義覆蓋登記 |
| `holds_and_pos_exceptions.json` | 26 個暫不出題字義、3 個官方詞性正式例外、refreshment 檢查 |
| `dedupe_and_protection.json` | 跨輪去重、跨題洩答判定及既有資料保護 |
