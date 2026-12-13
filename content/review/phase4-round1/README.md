# Phase 4 第一輪 (B-L1-001～B-L6-001、QB-L1-001～QB-L6-001) 核准紀錄

- 教材：IMP-20261213-R1，Howard Chang 2026-12-13 核准，已 promote 到 `content/batches/L{n}/B-L{n}-001.json`。
  - 授權：`teacher_authorization.json`。
  - 修訂：`content_revision_record_r1.json` (98 筆字義 revision +1，含前後 lock 雜湊)。
  - 音標查核：`pronunciation_check_record.json`。
  - 暫緩命題字義：`assessment_holds.json`。
- 題庫：IMP-20261213-Q1，ChatGPT 編寫 1,100 題。Howard Chang 2026-12-13 同意核准建議及暫緩範圍 (`question_authorization.json`)。
  - 1,068 題以 `approve_batch.py --ids` 核准，32 題暫緩 (`question_holds.json`，promote 時寫入 `content/authored-holds.json`)。
  - dependsOn 更正：155 筆例句／搭配詞修訂號依驗證器規則 (等於所屬字義 revision) 更正，題目內容不變 (`question_dependsOn_correction_record.json`)。
- 匯入及 promote 紀錄：`content/review/imports/IMP-20261213-R1.json`、`IMP-20261213-Q1.json` (含來源與鎖定雜湊)。
