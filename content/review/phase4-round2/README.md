# Phase 4 第二輪 (B-L1-002～B-L6-002) 複核及核准紀錄

- 來源：ChatGPT 交付 `Vocabulary6000_Round2_L1-L6_600.zip` (600 詞條、1,132 字義、2,264 搭配詞)，SHA256SUMS 全數吻合。
- 匯入：IMP-20261213-R2 (`content/review/imports/IMP-20261213-R2.json`)，Howard Chang 2026-12-13 授權 Claude 以其名義核准 (`teacher_authorization.json`)，已 promote 到 `content/batches/L{n}/B-L{n}-002.json`。
- Claude 逐條獨立複核全部 600 詞條 (非抽樣)，修訂紀錄：`content_revision_record_r2.json` (243 筆：字義 209、詞形 32、詞條 2，revision +1；含 ChatGPT 原檔與修訂檔 SHA-256 及鎖定雜湊)。
  - 熟字僻義：194 筆候選逐一判定，確認 167、否決 27 (`rare_sense_review_record.json`)。否決者沿用第一輪格式 isRareSense=false、rareSenseStatus=rejected，字義保留。
  - 音標：32 個詞形更正 (`pronunciation_check_record.json`)。
  - 其他修訂 23 項：例句 5、搭配詞 10、中文字義 1、字義群組 1、重複文法說明 2、語域標籤 2、重複衍生字 2。
- 暫緩：教材 0 筆。暫不開放出題 5 個字義 (`assessment_holds.json`，Howard 2026-12-13 確認；保留在教材字庫，工具未強制)。
- 題庫：本輪未新增 Authored 題；Derived 候選題依既有規則重建，授權範圍不變 (只 4 題配對)。
- 驗證警告 3 筆 (same-meaning-no-group：chat、cough、caution 的名詞／動詞字義中文相同)，因詞性不同維持分開。
