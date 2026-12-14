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
| post_merge_checks.json | 合併後 main 9a5e142 核對：學生端題數／詞條、31 道暫緩題不在學生端、10,578→10,994 差異、612 筆處置理由、等效覆蓋與暫緩、149 道既有題 ID 與學習紀錄相容、全庫 revision／dependsOn |
| dedupe_group_cooccurrence_test_post_merge.json | 合併後部署產物 (build 849aa68658d8) 重跑 L4-0202 同場實測 |
| phase4_closure_record.json | 結案紀錄：核准、合併、GitHub Pages 部署、CI 產物＝本機、Howard 正式網站操作驗收、v0.15.6 標籤、結案確認及凍結基準 |
| PHASE4_PROGRESS.md | Phase 4 全輪次進度總表 (結案版，COMPLETED & DEPLOYED) |

## 結案 (Phase 4 COMPLETED & DEPLOYED)
- PR #27 依 Howard 2026-12-15 00:47 (台北) 授權，於 CI 通過、無衝突、正式驗證 0 錯誤後合併 (00:51，merge 9a5e142)。
- GitHub Pages run 49340267666 部署成功 (01:13:42)；CI 部署產物 v0.15.6 build 849aa68658d8、228 檔、10,994 題，與合併後 main 本機建置一致。合併後正式驗證及完整回歸全部通過。
- Howard 2026-12-15 01:32 (台北) 回報正式網站電腦及手機操作驗收通過 (Claude 環境無法連線 github.io，由 Howard 親自實測)。
- 最終版本標籤 v0.15.6 → 9a5e142 (Howard 01:35 以 GitHub Release 建立)。
- Howard 2026-12-15 01:43 (台北) 確認 Phase 4 正式結案，**結案基準凍結：v0.15.6／commit 9a5e142**。後續新功能、介面改善及學生使用回饋納入 Phase 5 規劃。
