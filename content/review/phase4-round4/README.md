# Phase 4 第四輪 (B-L1-004～B-L6-004) 複核及核准紀錄

- 來源：ChatGPT 交付 `Vocabulary6000_Round4_L1-L6_600.zip` (600 詞條、623 詞形、900 字義)，SHA256SUMS 全數吻合；六級詞條清單與第四輪範圍清單一致。
- 匯入：IMP-20261213-R4 (`content/review/imports/IMP-20261213-R4.json`)，Howard Chang 2026-12-13 授權 Claude 以其名義核准 (`teacher_authorization.json`)，已 promote 到 `content/batches/L{n}/B-L{n}-004.json`。
- Claude 逐筆獨立複核全部 600 詞條、900 字義 (非抽樣)，修訂紀錄：`content_revision_record_r4.json` (161 筆：字義 78 (含新增 3)、詞形 74、詞條 9；既有物件 revision +1；含 ChatGPT 原檔、修訂檔及核准檔 SHA-256)。
  - 熟字僻義：54 筆判定 (ChatGPT 候選 44、Claude 補列 10)，確認 42、否決 12 (`rare_sense_review_record.json`)。否決者 isRareSense=false、rareSenseStatus=rejected，字義保留。
  - 音標：623 個詞形 (632 組讀音) 全部查核，74 個更正 (`pronunciation_check_record.json`)。
  - 其他修訂：搭配詞 20、例句 8、中文字義 4、用法說明 8、衍生字 1。
  - 依辭典證據補官方詞性缺口 3 個字義 (revision 0，author Claude)：fist v. (L3-0322-S002)、ethnic n. (L4-0362-S002)、gloom v. (L6-0386-S002)。
  - 字義原為 draft、詞條及詞形原為 pending，Claude 複核完成後改為 ai-reviewed 再核准 (只改審查狀態，不增加 revision)。
- 暫緩：教材 0 筆。暫不出題 14 個字義 (`assessment_holds.json`，Howard 2026-12-13 確認；保留在教材字庫，工具未強制)。四輪共 30 個字義彙整於 `content/review/assessment_holds_index.json`。
- 音標後續複核：418 個多音節詞形的重音未經權威美式字典逐筆確認，列於 `pronunciation_followup.json` (優先 A 77、B 44、C 297)，不阻擋部署。
- 待 ChatGPT 修訂批次補齊 (非阻擋)：831/903 字義只有 1 組搭配詞 (第三輪每義 2 組)；遺漏常用字義 4 個 (fly、get、hand、fetch)。
- 題庫：本輪未新增 Authored 題；Derived 候選題依既有規則重建 (25,832 題)，授權範圍不變 (只 4 題配對)。
- 驗證警告 8 筆 (same-meaning-no-group：guess、help、hope、grin、harm、estimate、gasp、gallop 不同詞性字義中文相同)，因詞性不同維持分開。
