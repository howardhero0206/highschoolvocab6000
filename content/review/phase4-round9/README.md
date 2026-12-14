# Phase 4 第九輪 (B-L1-009～B-L6-009) 複核及核准紀錄

- 來源：ChatGPT 交付 `Vocabulary6000_Round9_L1-L6_600.zip` (600 詞條、619 詞形、1,040 字義、2,080 組搭配詞、1,151 筆衍生字、481 筆易混淆字)，SHA256SUMS 全數吻合；原檔逐檔驗證 Schema 通過、錯誤 0、警告 9 (same-meaning-no-group)。
- 匯入：IMP-20261214-R9 (`content/review/imports/IMP-20261214-R9.json`)，依 Howard 原訊息「依照既有有效授權範圍，核准及匯入所有已通過完整獨立複核及正式驗證的教材」以 Howard Chang 名義核准 (`teacher_authorization.json`)，已 promote 到 `content/batches/L{n}/B-L{n}-009.json`。
- Claude 逐筆獨立複核全部 600 詞條、1,040 字義、631 組讀音、2,080 組搭配詞、1,151 筆衍生字及 481 筆易混淆字 (非抽樣)，修訂紀錄 `content_revision_record_r9.json` (1,135 筆：字義 995 (含新增 1)、詞形 47、詞條 93；既有物件 revision +1；含 ChatGPT 原檔、修訂檔及核准檔 SHA-256)。
  - 熟字僻義：102 筆判定 (ChatGPT 候選 83 全部判定、Claude 補列 19 (含新增字義 1))，確認 64、否決 38 (`rare_sense_review_record.json`)。否決者 isRareSense=false、rareSenseStatus=rejected，字義保留。
  - 音標：619 個詞形 (632 組讀音) 全部查核，47 個詞形更正 (`pronunciation_check_record.json`)；主要為母音前 ɚ→ər (11)、非重讀 re- 字首 rɪ (9)、雙主重音 (somewhat、sightseeing、straightforward、thereby)、-ity 標 əti、-o 字尾不標次重音 (tomato、tomorrow、metro、tobacco、tempo)、複合字音節界線 (stomachache、toothache、spokeswoman、sportswoman、thereafter)、-arr- 的 r 前母音 æ (sparrow)；supplement 依詞性分列 (名詞 /ˈsʌpləmənt/、動詞 /ˈsʌpləˌmɛnt/)；the 的弱讀/強讀說明改寫。同形異音字 tear、survey、suspect、refund、subject、subordinate、torment 的分列讀音已逐一核對。
  - 搭配詞：原檔全部預設 fixed-phrase，逐組判定 type (1,818 組更動)；particle 依既有規則 (只標依附於詞頭者；地點/方向介系詞、兩種介系詞皆可、不定詞 to、依附其他字者不標) 從 207 組刪 65、增 6 (be soft on、be strict with、sort out、sweep away、squat down、tick away)、改 1 (team up)，共 146 組 (`collocation_type_particle_record.json`)。
  - 內容修訂：中文字義 58 (其中 35 個為多義字拆分後字義重疊)、例句 8、搭配詞文字 36 個字義、可數性 39、CEFR 22、用法標籤 15、文法說明 9 (審查用語改為學生說明)、用法說明 8、易混淆字 60 個詞條 (kind 更正、刪除 6 組低價值項目、補官方 ID)、衍生字 29 個詞條 (刪除 15 筆：自身詞形、名詞片語、反義字、屈折形；relation 更正)、字義群組 4、同反義字 3。
  - 多義字補強新增 1 個字義 (revision 0，author Claude)：temple n.「太陽穴」(熟字僻義)。
  - 字義原為 draft、詞條及詞形原為 pending，Claude 複核後改為 ai-reviewed 再核准 (只改審查狀態)；原檔 quizEnabled 欄位依匯入指南移除 (7 筆)。
- review_gaps 7 筆低頻/特殊義項：sour S003、stone S002、steady S004、suck S002 修訂後保留教材並列為暫不出題 (Howard 已確認)；steel S002 (steel oneself)、steady S003 (副詞)、synthetic S002 (名詞 synthetics) 修訂說明後正常使用。
- 官方詞性缺口：subjective n.、suppress n.。不杜撰字義，只加學生可讀用法說明，記錄於 `content_revision_record_r9.json` 的 officialPosGaps。Howard 2026-12-14 決策卡確認列為正式例外 (formal-exception)，已納入全字庫追蹤清單 `content/review/official_pos_gap_index.json` (正式例外共 8)。
- 暫緩：教材 0 筆。暫不出題 14 個字義 (`assessment_holds.json`)，保留完整教材；Howard 2026-12-14 決策卡照提案確認 (status decided)，已併入 `content/review/assessment_holds_index.json` (總表共 119)。
- 音標後續複核：多音節詞形列於 `pronunciation_followup.json`，不阻擋部署。
- 題庫：本輪未新增 Authored 題 (第九輪 Authored 由 ChatGPT 負責)；Derived 候選題依既有規則重建，授權範圍不變。strike S003 字義改為「(想法)浮現腦海；使想到」(主詞是想法)，同時避免與 spring 的填空候選題互為合理答案。
- 驗證警告 8 筆 (same-meaning-no-group：tonight、spread、strike、retire(ment)、sacrifice、slight、swap、slaughter 不同詞性字義中文相同)，因詞性不同維持分開，同前幾輪。
