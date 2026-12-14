# Phase 4 Final Quality Remediation 紀錄 (v0.15.6)

- 基準：main 8004a65 (v0.15.5)。輸入：ChatGPT Vocabulary6000_Phase4_Final_Quality_Remediation_PART05_FINAL.zip (只用 effective_import_drafts 13 批 415 題、effective_existing_revision_proposals 135 題)。
- 匯入：就地修訂 148 題 (135 修訂稿扣除當時暫緩的拍賣題＋Claude 洩答修訂 14 題) 以 approve_batch --ids 核准；新增 415 題 IMP-20261214-224639 (stage → approve → lock → promote)。
- Howard 2026-12-14 23:14 (台北) 決策卡「全部依 Claude 建議核准」19 項：拼法變體等效覆蓋 15 組、Assessment Hold 3 個字義、拍賣題解除暫緩。

| 檔案 | 內容 |
|---|---|
| new_question_review_record.json | 415 題逐題決定 (通過／Claude 修訂、類別、理由、修訂前後全文) |
| existing_question_revision_record.json | 135 道修訂稿逐題決定 (採納／再修訂／補詞性、issueIds、前後全文) |
| claude_leak_fix_record.json | Claude 改寫既有核准題 14 題 (revision+1) |
| pilot_question_revision_record.json | 其中 Pilot (QB-L?-000) 9 題的整題修訂紀錄，接在 Pilot 授權修訂鏈最後 (verify_authorization --question-revisions) |
| leak_rescan_record.json | 三種洩答掃描標準、13 組殘留判定、派生詞形接受清單、近似重複結果 |
| dedupe_group_cooccurrence_test.json | L4-0202-S001 CC01／RS01 及全級同 DG／同字義不同場實測 |
| issue_disposition_612.json | 最終整合稽核 612 筆問題的最終處置 |
| exception_and_hold_decisions.json | 19 項例外及暫緩的建議與決定 |
| variant_coverage_equivalence.json | Howard 核准的拼法變體等效覆蓋 15 組 (覆蓋率計入「等效覆蓋」並分開列示) |
| assessment_holds.json | 本次新增的 Assessment Hold 3 個字義 (blonde n.、club v.、Coke)；總表 content/review/assessment_holds_index.json 已重產 (139) |
