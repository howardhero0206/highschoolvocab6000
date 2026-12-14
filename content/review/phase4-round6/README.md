# Phase 4 第六輪 (B-L1-006～B-L6-006) 複核及核准紀錄

- 來源：ChatGPT 交付 `Vocabulary6000_Round6_L1-L6_600.zip` (600 詞條、616 詞形、899 字義、1,798 組搭配詞)，SHA256SUMS 全數吻合；六級詞條清單與 `Round6_official_targets.csv` 一致，原檔 Schema 全部通過、錯誤 0。
- 匯入：IMP-20261214-R6 (`content/review/imports/IMP-20261214-R6.json`)，Howard Chang 2026-12-14 授權 Claude 以其名義核准 (`teacher_authorization.json`)，已 promote 到 `content/batches/L{n}/B-L{n}-006.json`。
- Claude 逐筆獨立複核全部 600 詞條、899 字義、619 組讀音及 1,798 組搭配詞 (非抽樣)，修訂紀錄：`content_revision_record_r6.json` (926 筆：字義 819 (含新增 4)、詞形 103、詞條 4；既有物件 revision +1；含 ChatGPT 原檔、修訂檔及核准檔 SHA-256)。
  - 熟字僻義：87 筆判定 (ChatGPT 候選 71、Claude 補列 16)，確認 52、否決 35 (`rare_sense_review_record.json`)。否決者 isRareSense=false、rareSenseStatus=rejected，字義保留。
  - 音標：616 個詞形 (619 組讀音) 全部查核，103 個更正 (`pronunciation_check_record.json`)；主要為母音前 ɚ→ər、r 音節位置、雙主重音、in-/im- 字首多餘次重音、learned (形容詞 ˈlɝnɪd)、nominate (動詞 ˌeɪt)，並依詞性分列 impact、insert、insult、intermediate、overall、overhead、overturn、orient 的讀音。
  - 搭配詞：ChatGPT 原檔 1,718 組預設 fixed-phrase，逐組判定 type，particle 只標依附於詞頭者 (共 115 組)；`collocation_type_particle_record.json` 列出 1,432 組更動。
  - 內容修訂：搭配詞 35 個字義、例句 12、中文字義 11、可數性 2、同義字 1 (narrow 移除 slim)、用法說明 1、易混淆字補官方 ID 3 (mine、laboratory/lab、medium)。
  - 多義字補強新增 4 個字義 (revision 0，author Claude)：or conj.「否則」(L1-0611-S002)、manner n.「禮貌 (manners)」(L2-0524-S002)、particular adj.「挑剔的」(L2-0614-S002，熟字僻義)、mount n.「山 (山名)」(L5-0554-S005)。
  - 字義原為 draft、詞條及詞形原為 pending，Claude 複核完成後改為 ai-reviewed 再核准 (只改審查狀態)。
- 暫緩：教材 0 筆。暫不出題 17 個字義 (`assessment_holds.json`，Howard 2026-12-14 正式核准第六輪複核結果時一併確認；保留在教材字庫，工具未強制)，已加入 `content/review/assessment_holds_index.json`。
- 音標後續複核：479 個多音節詞形的重音未經權威美式字典逐筆確認，列於 `pronunciation_followup.json` (優先 A 105、B 54、C 320)，不阻擋部署。
- 題庫：本輪未新增 Authored 題；Derived 候選題依既有規則重建，授權範圍不變 (只 4 題配對)。
- 驗證警告 14 筆 (same-meaning-no-group：order、manage、mention、nod、murder、nap、impact、insult、invest、lag、manufacture、massage、moan、patrol 不同詞性字義中文相同)，因詞性不同維持分開。
