# Phase 4 第三輪 (B-L1-003～B-L6-003) 複核及核准紀錄

- 來源：ChatGPT 交付 `Vocabulary6000_Round3_L1-L6_600.zip` (600 詞條、618 詞形、1,135 字義、2,270 搭配詞)，SHA256SUMS 全數吻合。
- 匯入：IMP-20261213-R3 (`content/review/imports/IMP-20261213-R3.json`)，Howard Chang 2026-12-13 授權 Claude 以其名義核准 (`teacher_authorization.json`)，已 promote 到 `content/batches/L{n}/B-L{n}-003.json`。
- Claude 逐筆獨立複核全部 600 詞條 (非抽樣)，修訂紀錄：`content_revision_record_r3.json` (245 筆：字義 167、詞形 77、詞條 1，revision +1；含 ChatGPT 原檔與修訂檔 SHA-256 及鎖定雜湊)。
  - 熟字僻義：162 筆候選逐一判定，確認 121、否決 41 (`rare_sense_review_record.json`)。否決者 isRareSense=false、rareSenseStatus=rejected，字義保留。
  - 音標：618 個詞形全部查核，77 個更正 (`pronunciation_check_record.json`)。
  - 其他修訂 11 項：例句 5、搭配詞 5、易混淆字說明 1。
  - 詞條及詞形原為 pending (字義已 ai-reviewed)，Claude 複核完成後改為 ai-reviewed 再核准 (只改審查狀態，不增加 revision)。
- 暫緩：教材 0 筆。暫不開放出題 5 個字義 (`assessment_holds.json`，Howard 2026-12-13 確認；保留在教材字庫，工具未強制)。三輪共 16 個字義彙整於 `content/review/assessment_holds_index.json`。
- 音標後續複核：491 個多音節詞形的重音未經權威美式字典逐筆確認，列於 `pronunciation_followup.json` (優先 A 34、B 92、C 365)，不阻擋部署。
- 題庫：本輪未新增 Authored 題；Derived 候選題依既有規則重建，授權範圍不變 (只 4 題配對)。
- 驗證警告 6 筆 (same-meaning-no-group：experience、develop、dip、envy、disguise、decline 不同詞性字義中文相同)，因詞性不同維持分開。
