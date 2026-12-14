# 第十輪 Authored 題庫 (QB-L1-010～QB-L6-010)：Claude 最終複核及核准匯入

狀態：**依 Howard 2026-12-14 17:03 指示以 Howard Chang 名義核准，IMP-20261214-174620 匯入；Howard 18:43 合併 PR #25 (main db1ea48，v0.15.5)，GitHub Pages 19:11 部署成功**。正式題目在 `content/questions/L1～L6/QB-L?-010.json`。

- 基準：main f099858 (v0.15.3，含第七、八輪) 匯入，之後合併 main adb641d (v0.15.4，第九輪) 重建；ChatGPT 交付 `Vocabulary6000_Round10_Authored_PART07_FINAL.zip` (SHA-256 e3db7b3d…)
- 791 題逐題複核 (不抽樣)：通過 416、Claude 內容修訂 287、只採納 ChatGPT 提案 13、只改介系詞題 partOfSpeech 欄位 75。題幹改寫 55、誘答更換 40。全部保留 Question ID、Sense ID、dedupeGroup 及正解選項，修訂題 revision +1、source revised、review.changeNote 記錄原因。
- 2,373 則誘答解析：通過 1,952、解析修訂 381、誘答更換 40。主要問題是「沒有…線索／未提及／不一定」式排除 (§5) 及未引用題幹的解析 (§7)。
- ChatGPT 28 筆品質修訂提案：採納 25、調整後採納 3、拒絕 0 (`quality_proposal_decisions.json`)。
- 跨題洩答：與 main 全庫 9,815 題 (含第七～九輪) 比對，改寫 40 題 (類別 H)；ID、dedupeGroup、題幹衝突 0。
- 特別複核 whereabouts adv./n.、wrestle v./n.、whatsoever adj.、vocal n./adj.、whiskey/whisky：都可出題，whatsoever 及 whiskey/whisky 3 題改寫後設語言題幹 (`special_review.json`)；不新增暫緩。
- 教材：weary CEEC108-L6-0987-S002 的 C02 由 weary of sth (不及物) 改為 weary sb with sth (及物)，transitivity 改為 transitive，revision 1→2 (B-L6-010-R01，supersedes B-L6-010)；GM01 只同步 dependsOn。
- 812 字義：可命題 791 個 100% 覆蓋；暫緩 21 個維持、無題目；暫緩總表 136 不變；unique n. 正式例外維持；新增 Derived 授權 0。
- 學生端測驗題 9,787 → 10,578 (Authored 10,574＋Derived 4)；題庫建置率 87.8% → 95.7% (9,621／10,054)。
- 驗證：六級 validate_content 錯誤 0、警告 0；promote 含全部單元測試通過；合併第九輪後完整單元測試 76 項通過；E2E 結果見 `validation.json`。

| 檔案 | 內容 |
|---|---|
| `teacher_authorization.json` | 核准依據及待 Howard 確認事項 |
| `question_revision_record.json` | 362 筆 Claude 修訂前後完整題目、SHA-256、類別、原因 |
| `quality_proposal_decisions.json` | 28 筆 ChatGPT 提案逐筆判定 |
| `weary_content_revision.json` | weary S002 教材修訂及受影響題目 |
| `special_review.json` | 指定字義特別複核結論 |
| `sense_coverage_register.json` | 812 字義覆蓋登記 (21 個暫緩) |
| `dedupe_and_protection.json` | 跨輪去重及既有資料保護 |
| `validation.json` | 驗證、匯入、測試結果及全庫統計 |
