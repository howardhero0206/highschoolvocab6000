# Phase 4 第五輪 (B-L1-005～B-L6-005) 複核及核准紀錄

- 來源：ChatGPT 交付 `Vocabulary6000_Round5_L1-L6_600.zip` (600 詞條、618 詞形、913 字義、913 例句、1,826 搭配詞)，SHA256SUMS 全數吻合；六級詞條清單與 `Round5_official_targets.csv` 一致。
- 匯入：IMP-20261213-R5 (`content/review/imports/IMP-20261213-R5.json`)，Howard Chang 2026-12-13 授權 Claude 以其名義核准 (`teacher_authorization.json`)，已 promote 到 `content/batches/L{n}/B-L{n}-005.json`。
- Claude 逐筆獨立複核全部 600 詞條、913 字義 (非抽樣)，修訂紀錄：`content_revision_record_r5.json` (311 筆：字義 173、詞形 133、詞條 5；revision +1；含 ChatGPT 原檔、修訂檔及核准檔 SHA-256)。
  - 熟字僻義：115 筆判定 (ChatGPT 候選 112、Claude 補列 3：last 持續、line 台詞、lap 一圈)，確認 72、否決 43 (`rare_sense_review_record.json`，Howard 2026-12-14 同意)。否決者 isRareSense=false、rareSenseStatus=rejected，字義保留。
  - 音標：618 個詞形 (629 組讀音) 全部查核，131 個更正 (`pronunciation_check_record.json`)；inside、implement 依詞性分列讀音。
  - 字義拆分及釋義：17 個中文字義修訂 (移除與其他字義重複或例句未示範的義項，如 lesson、hunger、label、hospitable、itch)。
  - 搭配詞：50 個字義修訂 (句子片段改為句型、屬其他字義者改為本義搭配)；介系詞題候選標記取消 27 組 (可替換的地點/方向介系詞或兩種介系詞皆正確者)，餘 79 組 (Howard 2026-12-14 同意；命題時仍須依實際題幹確認答案唯一性)。
  - 例句及翻譯 11 筆、用法說明 2 筆、詞形備註 2 筆、自我指涉衍生字 3 筆。
  - 字義原為 draft、詞條及詞形原為 pending，Claude 複核完成後改為 ai-reviewed 再核准 (只改審查狀態，不增加 revision)。
- 官方詞性缺口 2 個 (initiate adj.、initiative adj.)：現代英文罕見，不補字義，只於詞條備註說明。Howard 2026-12-14 決定暫列為正式例外，保留官方詞性及追蹤紀錄 (`content_revision_record_r5.json` 的 officialPosGaps)。
- 暫緩：教材 0 筆。暫不出題 22 個字義 (`assessment_holds.json`，Howard 2026-12-14 確認；保留在教材字庫，不納入 Authored 及 Derived 命題，工具未強制)。五輪共 52 個字義彙整於 `content/review/assessment_holds_index.json`。
- 音標後續複核：431 個多音節詞形的重音未經權威美式字典逐筆確認，列於 `pronunciation_followup.json` (優先 A 135、B 47、C 249)，不阻擋部署。
- 題庫：本輪未新增 Authored 題 (第五輪 Authored 題庫由 ChatGPT 負責)；Derived 候選題依既有規則重建 (31,338 題)，授權範圍不變 (只 4 題配對)。
- 驗證警告 4 筆 (same-meaning-no-group：jump、kiss、hurry、jog 不同詞性字義中文相同)，因詞性不同維持分開。
