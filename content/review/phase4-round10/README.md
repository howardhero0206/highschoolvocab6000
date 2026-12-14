# Phase 4 第十輪 (B-L1-010～B-L6-010) 複核及核准紀錄

- 來源：ChatGPT 交付 `Vocabulary6000_Round10_L1-L6_512.zip` (512 詞條、531 詞形、808 字義、808 則例句、1,616 組搭配詞、1,359 筆衍生字及詞族、445 筆易混淆字)，SHA256SUMS 全數吻合；原檔逐檔驗證 Schema 通過、錯誤 0、警告 9 (same-meaning-no-group)。
- 匯入：IMP-20261214-R10 (`content/review/imports/IMP-20261214-R10.json`)，依 Howard 原訊息「依既有有效授權範圍完成核准及匯入。有疑慮的資料個別暫緩，不需逐級停下等待確認」以 Howard Chang 名義核准 (`teacher_authorization.json`)，已 promote 到 `content/batches/L{n}/B-L{n}-010.json`。至此 6,012 個官方詞條在本分支全部有已核准教材。
- Claude 逐筆獨立複核全部 512 詞條、808 字義、545 組讀音、1,616 組搭配詞、1,359 筆衍生字及 445 筆易混淆字 (非抽樣)，修訂紀錄 `content_revision_record_r10.json` (1,211 筆：字義 732 (含新增 4)、詞形 55、詞條 424；既有物件 revision +1；含 ChatGPT 原檔、修訂檔及核准檔 SHA-256)。
  - 熟字僻義：79 筆判定 (ChatGPT 候選 78 全部判定、Claude 補列 1)，確認 33、否決 46 (`rare_sense_review_record.json`)。否決者 isRareSense=false、rareSenseStatus=rejected，字義保留。
  - 音標：531 個詞形 (545 組讀音) 全部查核，56 個詞形更正 (`pronunciation_check_record.json`)；主要為母音前 ɚ→ər (victory、variety、veteran、vulnerable、vigorous、treasury、tolerate 等)、雙主重音 (widespread、worthwhile)、-o 字尾不標次重音 (tornado、veto)、音節界線 (transmit、transmission、transparent、transplant、upright、uprising、workout)、動詞重音 (undermine、undertake)、首音節次重音 (typhoon、trustee、vaccine)；transplant、underestimate、upset 依詞性分列讀音；KK 欄位依 IPA 重新轉寫 (telegraph、undergraduate、upgrade)。
  - 搭配詞：原檔全部預設 fixed-phrase，逐組判定 type (1,269 組更動)；particle 依既有規則 (只標依附於詞頭者；地點/方向介系詞、兩種介系詞皆可、不定詞 to、依附其他字、位於詞頭前的固定片語 (in vain、under warranty) 者不標) 從 164 組刪 63、增 7 (trip up、while away、tense up、tumble down 等)、改 3，共 108 組 (`collocation_type_particle_record.json`)。
  - 衍生字：原檔 1,359 筆 relation 全部為 other 並附通用說明，刪除通用說明並逐筆判定 relation；刪除 48 筆自身詞形、屈折形 (複數、過去分詞、-ing 形式)、片語動詞及非衍生字，共 1,311 筆 (`derivative_relation_record.json`)。
  - 內容修訂：中文字義 25、例句 1 (worse S003)、搭配詞文字 48 (與其他字義重複、不自然或只含詞頭)、可數性 31、及物性 3、CEFR 46、文法說明 16 (審查用語改為學生說明)、用法說明 8、易混淆字 16 個詞條 (kind 更正、刪除反義字及拼法變體、補官方 ID)、同義字 1、詞形變化 1。
  - 多義字補強新增 4 個字義 (revision 0，author Claude)：when pron.「(用於介系詞後)何時」、where pron.「哪裡；什麼地方」、while conj.「然而；雖然」、whip vt.「鞭打」。
  - 字義原為 draft、詞條及詞形原為 pending，Claude 複核後改為 ai-reviewed 再核准 (只改審查狀態)；原檔 quizEnabled 欄位依匯入指南移除 (17 筆，即 ChatGPT 標示的 17 筆低頻或特殊用法)。
- 17 筆低頻或特殊用法：16 筆修訂說明後保留教材並列為暫不出題 (weekend S002、where S003、why S002、without S002、true S002/S003、whenever S002、zipper S002、universal S002、whatsoever S002、yacht S002、tropic S002、underneath S003/S004、velvet S002、wharf S002)；underway S001 為唯一字義、常見於新聞，改寫說明後正常使用。
- 官方詞性缺口：when pron.、where pron. 依辭典補代名詞字義 (列暫不出題)；unique n. 不杜撰字義，只加學生可讀用法說明，記錄於 `content_revision_record_r10.json` 的 officialPosGaps；Howard 2026-12-14 決策卡確認列為正式例外，全字庫追蹤清單 `content/review/official_pos_gap_index.json` 已重產 (正式例外 9)。
- 暫緩：教材 0 筆。暫不出題 21 個字義 (`assessment_holds.json`：上述 16 筆，加 when S003、where S004、verbal S002、vice S002、virgin S001)，保留完整教材；Howard 2026-12-14 決策卡「全部照提案確認」，已改為 decided 並併入 `content/review/assessment_holds_index.json` (共 136)。
- 音標後續複核：多音節詞形列於 `pronunciation_followup.json`，不阻擋部署。
- 題庫：本輪未新增 Authored 題 (第十輪 Authored 由 ChatGPT 負責)；Derived 候選題依既有規則重建，授權範圍不變。
- 驗證警告 8 筆 (same-meaning-no-group：visit、wait、welcome、travel、trust、wash、tremble、upgrade 不同詞性字義中文相同)，因詞性不同維持分開，同前幾輪 (全庫既有 94 組相同情形)。
