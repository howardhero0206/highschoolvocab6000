# Phase 4 第七輪 (B-L1-007～B-L6-007) 複核及核准紀錄

- 來源：ChatGPT 交付 `Vocabulary6000_Round7_L1-L6_600.zip` (600 詞條、613 詞形、919 字義、1,838 組搭配詞、581 筆衍生字、229 筆易混淆字)，SHA256SUMS 全數吻合；六級詞條清單與 `Round7_official_targets.csv` 一致，與既有詞條及第六輪分支無重疊，原檔 Schema 全部通過、錯誤 0。
- 匯入：IMP-20261214-R7 (`content/review/imports/IMP-20261214-R7.json`)，Howard 於本專案討論串授權並於決策卡確認 (範圍同第五、六輪)，Claude 以 Howard Chang 名義核准 (`teacher_authorization.json`)，已 promote 到 `content/batches/L{n}/B-L{n}-007.json`。
- Claude 逐筆獨立複核全部 600 詞條、919 字義、623 組讀音及 1,838 組搭配詞 (非抽樣)，修訂紀錄 `content_revision_record_r7.json` (1,005 筆：字義 904 (含新增 13)、詞形 86、詞條 15；既有物件 revision +1；含 ChatGPT 原檔、修訂檔及核准檔 SHA-256)。
  - 熟字僻義：ChatGPT 候選 55 筆全部判定 (確認 22、否決 33)，Claude 補列 12 筆、新增字義 6 筆，共確認 40 (`rare_sense_review_record.json`)。否決者 isRareSense=false、rareSenseStatus=rejected，字義保留。
  - 音標：86 個詞形更正 (`pronunciation_check_record.json`)。本輪起非重讀字首 re-/pre-/ne- 統一標 rɪ/prɪ/nɪ (react、reaction、reality、reassure、reinforce 例外)；另更正母音前 ɚ→ər、r 前母音 æ、-ity 及字尾 -o/-y 多餘次重音、動詞 over- 複合字主重音、雙主重音，並依詞性分列 overnight、outright、overwork；project 只列名詞讀音。
  - 搭配詞：ChatGPT 原檔 1,838 組預設 fixed-phrase，逐組判定 type；particle 只標依附於詞頭者 (140 組)，兩種介系詞皆正確或地點/方向介系詞不標 (`collocation_type_particle_record.json`)。
  - 內容修訂：名詞可數性 69、CEFR 20、搭配詞 16、中文字義 8、用法說明 8、衍生字 6 (移除與本詞條同形或已列詞形者)、例句 4、用法標籤 4、同反義字詞性 4、易混淆字 1。
  - 多義字補強新增 13 個字義 (revision 0，author Claude)：over adv. 過來、paper n. 報紙、past prep. (時間)過了、place n. 名次、poor adj. 可憐的、practice n. 實踐；慣例、read vi. (文字)寫著、positive adj. 確定的、regard n. 問候 (regards)、pole n. (地球的)極、minister n. 牧師、premise n. 場所 (premises)、rail n. 鐵路。
  - 字義原為 draft、詞條及詞形原為 pending，Claude 複核完成後改為 ai-reviewed 再核准 (只改審查狀態)。
- 指定查核：post 副詞義 (Merriam-Webster: with post-horses: express，古舊用法) 依第五輪 initiate adj. 前例只寫用法說明、不補字義；Howard 2026-12-14 確認為正式例外 (保留用法說明，本輪不出題，`content_revision_record_r7.json` 的 officialPosGaps)；perspective adj.、regardless adj.、peril vt. 以 Merriam-Webster 確認存在，屬低頻用法，保留字義並建議暫不出題；oriental 依 Merriam-Webster 用法說明 (用於人通常冒犯、用於文化有過時感) 加註 old-fashioned 並建議暫不出題。
- 暫緩：教材 0 筆。暫緩命題 10 個字義 (`assessment_holds.json`，Howard 2026-12-14 確認，status decided、holdType deferred，非永久排除)：保留各自的 Sense ID、暫緩原因、不適用題型、其他可命題形式、解除條件及複審紀錄，已加入 `content/review/assessment_holds_index.json` (共 79 個)，供後續題庫建置時重新評估；教材保留在字庫，工具未強制。
- 音標後續複核：461 個多音節詞形的重音未經權威美式字典逐筆確認，列於 `pronunciation_followup.json` (優先 A 90、B 50、C 321)，不阻擋部署。
- 題庫：本輪未新增 Authored 題；Derived 候選題依既有規則重建，授權範圍不變。
- 驗證警告 6 筆 (same-meaning-no-group：picnic、practice、rest、pat、regret、raid 不同詞性字義中文相同)，因詞性不同維持分開。
