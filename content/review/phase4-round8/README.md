# Phase 4 第八輪 (B-L1-008～B-L6-008) 複核及核准紀錄

- 來源：ChatGPT 交付 `Vocabulary6000_Round8_L1-L6_600.zip` (600 詞條、619 詞形、987 字義、1,974 組搭配詞、858 筆衍生字、499 筆易混淆字)，SHA256SUMS 全數吻合；原檔乾跑匯入錯誤 0。
- 匯入：IMP-20261214-R8 (`content/review/imports/IMP-20261214-R8.json`)，依 Howard 原訊息「依照既有有效授權範圍核准及匯入」以 Howard Chang 名義核准，Howard 2026-12-14 以決策卡及訊息再次確認 (`teacher_authorization.json`)，已 promote 到 `content/batches/L{n}/B-L{n}-008.json`。
- Claude 逐筆獨立複核全部 600 詞條、987 字義、632 組讀音、1,974 組搭配詞、衍生字及易混淆字 (非抽樣)，修訂紀錄 `content_revision_record_r8.json` (1,022 筆：字義 940 (含新增 4)、詞形 59、詞條 23；既有物件 revision +1；含 ChatGPT 原檔、修訂檔及核准檔 SHA-256)。
  - 熟字僻義：85 筆判定 (ChatGPT 候選 78、Claude 補列 5、新增字義 2)，確認 52、否決 33 (`rare_sense_review_record.json`)。否決者 isRareSense=false、rareSenseStatus=rejected，字義保留。
  - 音標：619 個詞形 (632 組讀音) 全部查核，58 個更正 (`pronunciation_check_record.json`)；主要為非重讀 re-/pre- 字首 (rɪ/prɪ)、字首多餘次重音 (require、review、replace)、母音前 ɚ→ər、雙主重音 (realization)、retort 重音、-ow/-o 字尾次重音，並依詞性分列 separate、perfume、recall、segment 的讀音。
  - 搭配詞：原檔全部預設 fixed-phrase，逐組判定 type (1,673 組更動)；particle 依既有規則增 38、刪 7，共 128 組 (`collocation_type_particle_record.json`)。
  - 內容修訂：中文字義 16、例句 8 (含彎引號改直撇號 4)、搭配詞 18 個字義、可數性 15、同反義字 6、易混淆字 10 (kind 更正、respectable 官方 ID)、衍生字 7 (移除列自身詞形者)、grammarNotes 8 (審查用語改為學生說明)、用法說明 7、詞性 1 (something S002 改 pron.)、群組 1 (someone/somebody)。
  - 多義字補強新增 4 個字義 (revision 0，author Claude)：ring vt.「按(鈴)；敲(鐘)」、shame n.「可惜的事」(熟字僻義)、rough adj.「艱難的」、pickle n.「困境」(熟字僻義，原 S001 合併兩義)。
  - refreshment 跨詞條：L6-0740 refresh(ment) 的衍生詞形與官方詞條 L6-0741 refreshment(s) 同字，兩邊加用法說明互相指引；L6-0741 S001 與 L6-0740 S004 同義，建議只由 L6-0740 S004 出題。
  - 字義原為 draft、詞條及詞形原為 pending，Claude 複核後改為 ai-reviewed 再核准 (只改審查狀態)；原檔 quizEnabled 欄位依匯入指南移除。
- 官方詞性缺口：something n.、radiate adj.、reptile adj.。Howard 2026-12-14 決定暫列正式例外 (formal-exception)：維持官方原始紀錄及說明，不杜撰字義、不強制出題，納入全字庫官方詞性差異追蹤清單 `content/review/official_pos_gap_index.json` (`content_revision_record_r8.json` 的 officialPosGaps)。
- 暫緩：教材 0 筆。Assessment Hold 26 個字義 (`assessment_holds.json`)：Howard 2026-12-14 確認，保留完整教材、不刪除字義、不強制命題，每筆附原因 (reasonZh) 及後續複核依據 (reviewBasisZh)，已併入 `content/review/assessment_holds_index.json`。
- 音標後續複核：396 個多音節詞形列於 `pronunciation_followup.json` (優先 A 61、C 335)，不阻擋部署。
- 題庫：本輪未新增 Authored 題；Derived 候選題依既有規則重建，授權範圍不變。
- 驗證警告 11 筆 (same-meaning-no-group：shower、smile、reply、respect、review、request、quarrel、shrug、retort、revolt、salute 不同詞性字義中文相同)，因詞性不同維持分開。
