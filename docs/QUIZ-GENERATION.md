# 題目產生方式 (Vocabulary 6000 Lab)

GSAT Vocabulary Lab 在建置時自動由字庫產生 12 種練習題。Vocabulary 6000 Lab 不沿用這個做法，13 種題型分成兩類：

| 類別 | 題型 | 來源 | 啟用條件 |
|---|---|---|---|
| Authored (5 種) | cloze-choice、polysemy、rare-sense、preposition、gsat-mock | ChatGPT 逐題編寫及審查 (`content/questions/L{n}/QB-L{n}-NNN.json`) | Howard 以 `tools/approve_batch.py <題庫檔> --by "Howard Chang" --ids <questionId…>` 逐題核准 |
| Derived (8 種) | meaning-choice、word-choice、spelling、cloze-typing、listening、listen-spell、pos-choice、matching | `tools/build_derived.mjs` 由**已核准教材**組題 (`content/derived/L{n}/QB-L{n}-901～908.json`，候選題 review.status=pending) | Howard 審查候選題及規則後，以 `tools/authorize_rules.py --by "Howard Chang" --levels … --rules …` 授權 (級別、規則、版本)；個別題目可用 `--exclude` 退回 |

教材核准不代表題目或組題規則自動核准；三種狀態 (Schema 驗證通過／AI 審查完成／Howard 正式核准) 分開計算。

## Derived 組題引擎 (Phase 2)

- 只讀取 Howard 核准的詞條、詞形及字義 (官方詞性例外需 `decision=include`)；不產生、不修改英文內容。
- 每題記錄固定 ID (`Q-{senseId}-{代碼}D{NN}`；例句題 NN＝例句 EX 編號，配對題以該組第一個字義命名)、`ruleId`、`ruleVersion`、`dependsOn` (正解、誘答、題幹例句、配對字義的修訂號) 及 `dedupeGroup`。
- 相同教材每次產生的結果完全相同 (`node tools/build_derived.mjs --check` 檢查是否需要重新產生)。
- 各題型的檢查項目寫在 `content/quiz-rules.json` 的 `checksZh`；重點：
  - 英翻中、中翻英、聽音辨義的誘答只取同級別或相鄰級別、同詞性群組的已核准字義，排除同詞條、同拼字、同義群、同詞族、同義字、易混淆字及中文字義重疊者。
  - 熟字僻義沒有語境，不出英翻中、聽音辨義及配對題 (由 authored 熟字僻義題負責)。
  - 拼字、聽音拼字、例句填空一律提供首字母及字母數；有其他合理答案 (同首字母、同字母數、意思相近) 時不出題；英美拼法變體列在 `answerVariants` (Phase 5.1a 起依首字母及字母數提示判定接受與否，見下方)。
  - 聽音題排除同音字 (教材音標或常見同音字表) 及依詞性改變讀音的詞形 (語音合成無法確定讀音)；聽音拼字遇同音字附 `hint.disambiguationZh`。
  - 詞性辨識排除官方詞性例外、名詞／形容詞同形、動名詞／分詞等無法由例句唯一判定的情況。
  - 配對題每級固定 4 組一題，每個字義最多一組，4 組中文彼此不重疊。
- 規則 1.1.0 (Phase 2.1)：
  - 多義詞形 (同一拼字有 2 個以上已核准義群) 沒有語境不能證明學生掌握「指定字義」：英翻中改附該字義的已核准例句 (標示目標字；作答前不顯示翻譯)，聽音辨義及配對題不使用多義詞形。
  - 詞性辨識排除名詞／形容詞字義中屬於官方動詞 -ing／-ed 形式的詞形 (如 interested、building)。
  - `content/derived-holds.json` 列出審查暫緩的候選題，不會產生 (只能少出題；移除暫緩須 Howard 確認)。
- 不足以構成四選一時不出題，並在審查資料中記錄略過原因 (`--report` 輸出 derived-candidates.csv、derived-skipped.csv、候選誘答集合)。

## 建置

`python3 tools/build_data.py` 輸出：已核准 authored 題＋已授權規則的 derived 題 (排除 exclusions)；任何題目引用的教材修訂號過期或引用未核准教材時停止建置。之後執行 `node tools/build_offline.mjs` 更新離線清單。

完整規格見 `docs/content-import-guide.md` 及 `schema/vocabulary-question.schema.json`。

## Phase 4：已授權 Derived 題目固定 (content/derived-pinned.json)

- `authorize_rules.py` 授權或撤銷後，會把逐題授權題目的完整內容寫入 `content/derived-pinned.json`。
- 新增教材會改變誘答池或配對分組。此時 `build_derived.mjs` 仍沿用已授權版本，條件是：
  - 雜湊與授權紀錄相同；
  - 規則版本仍是目前版本；
  - dependsOn 修訂號全部仍是目前已核准教材的版本。
- 這樣已授權題目不會因重新組題而失效。
- 與固定配對題共用字義的其他配對候選題不產生，維持「每個字義最多一組配對」。
- 教材修訂或規則改版時，固定版本自動失效，需要重新審查及授權。

## Phase 5.1a (v0.16.0)：Derived 開放前的品質關卡 (G0)

本階段只建立程式前置條件，**沒有新增任何 Derived 授權**；學生端仍是 10,994 題 (Authored 10,990＋配對 4)。

| 項目 | 規則 | 位置 |
|---|---|---|
| G0-1 暫不出題字義 | `content/review/assessment_holds_index.json` 的字義不產生任何題型的候選題；配對題 4 組字義全部檢查。已授權題目若日後字義列入暫不出題，建置一律不輸出 (manifest `derivedBlockedByPolicy`)，授權工具拒絕授權。 | `quiz-rules.json eligibilityPolicy`、`build_derived.mjs loadEligibility`、`v6klib.derived_policy_blocker`、`validate_questions` (`assessment-hold-derived`) |
| G0-7 熟字僻義 (H-1) | 第一階段熟字僻義不產生中翻英、拼字、例句填空、聽音拼字、詞性辨識 Derived 題 (英翻中、聽音辨義、配對原本已排除)；教材及 Authored 熟字僻義題不變，略過原因 `rare-sense-excluded-h1`。 | 同上 |
| G0-2 輸入題答案變體 (H-3) | 拼字、聽音拼字、例句填空的 `answerVariants` 逐一列出教材拼法變體及英美拼法對照表變體：首字母與字母數都符合提示 → 接受 (同時列入 `acceptedAnswers`)；不符合 → 不接受並寫明原因。評分時題目規格優先於全域「接受英美拼法」設定；沒有逐題規格的題目維持全域設定。Derived 輸入題在執行期帶 `lemma`／`group`，詞形錯誤判定生效。 | 規則 R-spelling／R-listen-spell／R-cloze-typing 1.1.0、`js/quiz/answer.js checkTyped({variants})` |
| 解析與選項順序 | 英翻中、聽音辨義解析改為逐一說明每個誘答選項的字義 (「其他選項：「…」是 X(pos)的字義；…」)，不再寫「依序」(測驗時選項會重新排列)。 | 規則 R-meaning-choice／R-listening 1.2.0 |
| G0-3 新使用者預設題型 | 測驗設定 `typesAuto=true` (新使用者、重設) 時，若目前題型在範圍內沒有題目，依 `DEFAULT_TYPE_ORDER` 選第一個可出題且可自選的題型；學生自己選過的題型 (含 v0.15.6 已儲存設定) 不覆寫。 | `js/quiz/builder.js resolveAutoTypes` |
| G0-4 題型開放策略 (H-2) | `content/quiz-type-policy.json` 分別設定每個題型在「自選題型 (custom)」「混合／錯題重測／弱點 (mixed)」「學習計畫 (plan)」是否使用；新 Derived 題型預設只在自選題型。學習計畫交接未指定題型 → plan；學生明確指定題型 → custom。建置寫入 `data/quiz/index.json typePolicy`。 | `js/quiz/types.js DEFAULT_TYPE_POLICY`、`bank.typeAllowed` |
| G0-5 審查包 | `tools/derived_review_pack.py`：plan／export／backfill／approve／verify (見工具說明)。D1＝Pilot 相關全部候選題 (只能逐題授權)，D2～D5 依「批次＋級別＋題型」分層固定種子抽樣，風險旗標比例不低於母體。 | `authorizationPolicy` (授權必須附 `--review-record`) |
| G0-6 `--report` | 完整規模審查資料逐筆串流寫入 (不再 RangeError)；另有 `--skipped <檔案>` 只輸出略過紀錄。 | `build_derived.mjs writeJSONStream` |

### Derived 授權流程 (Phase 5 起)

```
node tools/build_derived.mjs --skipped /tmp/skipped.json
python3 tools/derived_review_pack.py export --batch D1 --out <審查包> --skipped /tmp/skipped.json      # 交 ChatGPT
python3 tools/derived_review_pack.py backfill --pack <審查包> --review <回填.csv> --out <紀錄.json>   # 程式驗證＋ChatGPT 判定
python3 tools/derived_review_pack.py approve --record <紀錄.json> --by "Howard Chang" --questions …   # 只有 Howard 決定後
python3 tools/authorize_rules.py --by "Howard Chang" --review-record <紀錄.json> --questions …       # 授權工具再核對雜湊及三種狀態
```

- 三種狀態分開：`schemaValidated` (程式驗證)、`aiReview` (ChatGPT 判定 pass／rule-fix／hold／reject 及缺陷等級)、`howardDecision` (Howard 核准)。
- 紀錄含 `recordSha256`，手動修改會被拒絕；題目在審查後內容改變 (教材修訂、重新組題、規則改版) → 雜湊不同 → 舊審查失效。
- D1 只能逐題授權；D2～D5 的「級別×規則」整級授權需 Howard 在紀錄中核准該單位，且該單位樣本嚴重 0、中度 ≤ 2%。

#### 整級授權的範圍與母體鎖定 (Phase 5.1a 補修 2：G0-R01、G0-R02)

- **D1 不會經整級授權上線**：D2～D5 審查包的母體定義排除全部 Pilot 相關候選題，授權工具在寫入前再排除一次；Pilot 相關題目只能以 D1 審查紀錄逐題授權 (用其他批次紀錄逐題授權 Pilot 相關題目會被拒絕)。建置工具另有防線：整級授權項目 (`levelGrant`) 中若出現 Pilot 相關題目，建置停止。
- **既有授權不會被整級授權撤銷**：整級授權另立一筆授權項目 (記錄批次、種子、紀錄雜湊、母體雜湊及統計)，既有同版本的逐題或整級授權項目完全不動；逐題授權也只新增項目、不改寫既有項目。只有規則改版後已失效的舊版本項目會移除 (並列出)。撤銷一律用 `--revoke`。
- **母體鎖定**：D2～D5 審查包 manifest 的 `populationLock` 記錄每個 (級別、規則、版本) 單位的完整母體 (題目 ID→內容雜湊)、種子、依種子算出的必審樣本及風險旗標；回填時複製到紀錄單位。整級授權前重新核對，任一項不符即整批拒絕、不寫入任何授權：
  - 紀錄是 `--allow-partial` 的部分回填 (只保存階段性進度；所有單位 `levelEligible=false`，也不能核准整級單位)；
  - Howard 未核准該單位；紀錄沒有母體鎖定 (舊版工具產生)；
  - 母體 ID 或內容雜湊改變、候選題消失、出現新的候選題、題目變成 Pilot 相關、風險旗標改變；
  - 依種子重新計算的必審樣本與紀錄不同、樣本未全部審查、樣本雜湊失效；
  - 嚴重缺陷 > 0、中度缺陷 > 2%、判定通過但程式驗證失敗、或有「需修正組題規則」(rule-fix) 等未處理阻擋事項。
- 授權範圍＝鎖定母體中「樣本判定通過或未抽中、未退回、未受資格閘門阻擋 (暫不出題、H-1)、非 Pilot 相關、尚未授權」的題目，逐題記錄內容雜湊。
- `requireReviewRecord=false` 只供暫存測試 fixture (沿用舊式整級快照)，正式 `content/` 不可關閉 (授權工具拒絕)。

### 撤銷授權或內容更新後的學生紀錄 (Phase 5.1a 補修、補修 2)

- 撤銷授權 (從 `quiz-rules.json` 移除逐題或整級授權)、退回、列入暫不出題，或題目內容改變使逐題授權雜湊不符時，建置不再輸出這題，題庫索引也不再列出。
- **核准內容指紋** (G0-R03／R04，`js/quiz/fingerprint.js`＝`tools/v6klib.py content_fingerprint`)：只投影影響題意或評分的欄位 (題型、題幹、正解、可接受答案、拼法變體 answerVariants、拼字提示、語音、例句語境、詞性、片語、詞形資訊、選項文字與字義、配對 4 組英文字詞／詞性／中文字義)，SHA-256 前 16 碼；解析、翻譯、難度不列入。建置時寫入核心離線索引 `data/quiz/index.json fingerprints` (已授權 Derived 題目)，`tools/verify_runtime.mjs` 每次建置逐題比對 Python 與網站的正規化字串 (含全部候選題)。新測驗快照記錄 `fp`。
- Phase 5.1b：作答時就看得到中文翻譯的題型 (例句填空一律顯示；克漏字類可按提示顯示，`TRANSLATION_CUE`) 把 `translation` 列入指紋，翻譯改變視為內容已更新；英翻中、詞性辨識等作答後才顯示翻譯的題型不受影響。已授權 4 題配對的指紋不變 (仍為 fingerprintVersion 1)。
- 學生端 (`js/quiz/availability.js`)：測驗紀錄、作答結果、完整試卷、錯題本、學習分析照常顯示題目快照，停止使用的題目標示「已停止使用」；學習紀錄與備份不刪除、不改寫。
- 「重做同份測驗」及單次測驗的「錯題重測」只用目前仍可出題的題目：以快照內容重新計算的指紋 (舊紀錄沒有 `fp` 也可計算，向下相容) 比對核心索引；索引沒有這題 → 撤銷，指紋不同 → 內容已更新，無法計算且沒有記錄指紋 → 無法確認；三者都保留紀錄但不能重新作答。指紋表在核心離線快取中，離線也能判斷。全部停止使用時不開始並說明，部分停止使用時先確認題數。
- 只適用 Derived 題；Authored 題維持原本行為 (Authored 題目的修訂依 Phase 4 停用字義規則處理，A-04 同字義多題列入 5.4)。

#### 作答中的測驗遇到撤銷授權 (G0-R06，`js/quiz/draft-void.js`)

- 已完成的測驗與歷史成績完整保留，不追溯修改。
- 未完成測驗中已作答 (含已檢查、逾時) 的題目保留並照常計分。
- 網站取得最新題庫索引後，「繼續作答」(或重新整理作答頁) 時檢查：未作答且已停止使用的題目從草稿移除、不能再作答，記錄在 `voided` (交卷後寫入 attempt)，不列入題數、得分及正確率分母；畫面先說明原因，結果頁也會說明。
- 剩餘題目全部停止使用：有已作答題目 → 正常交卷結束 (`submitReason: 'voided'`)；完全沒有作答 → 結束這份草稿並說明 (沒有成績可保留)。
- FSRS、錯題本、學習統計及字義熟悉度紀錄一律不刪除 (作廢題目尚未作答，本來就沒有作答結果)。
- **限制**：離線且尚未取得更新的裝置無法立即得知撤銷，仍可作答及交卷；取得更新後，下次繼續作答時才套用上述規則，已交卷的成績保留，之後的重做／錯題重測不再出這些題目。
- **無法取得檢查結果** (Phase 5.1b) 一律不靜默繼續：(1) 進入測驗頁時題庫索引讀不到 (離線且沒有快取、索引損毀)：測驗頁顯示「題庫載入失敗」，不提供繼續作答，並說明未完成的測驗已原樣保留 (不刪除、不計分)，連線重新整理後先確認題目是否仍然開放再繼續 (E2E 驗證)。(2) 檢查過程發生例外 (`checkDraft`)：草稿中有未作答的 Derived 題目 → 提示學生「暫時無法確認題目開放狀態」，二選一：「稍後再繼續」(草稿原樣保留，建議) 或「移除這些題目並繼續」(以 `unverifiable` 作廢、不計分，已作答題目照常保留)；沒有未作答的 Derived 題目時照常繼續。作廢原因分開說明 (撤銷授權／題目內容已更新／這台裝置無法驗證題目內容／無法確認開放狀態)。

#### 新增配對題的使用情境 (G0-R05)

- `content/quiz-type-policy.json` 的配對題：題型層級只開放自選題型；`allContextsQuestionIds` 列出的 Phase 4 已授權 4 題沿用全部情境 (混合、錯題重測、弱點測驗、學習計畫)。之後新增授權的 Derived 配對題只在自選題型出現，除非 Howard 另行核准 (增列 ID 或改題型層級設定)。
- `allContextsQuestionIds` 只能用於配對題 (建置驗證)；混合／學習計畫的可出題數只計列出的題目 (`builder.contextQuestions`)。

## Phase 5.1b (v0.16.1)：D1 Pilot 最終審查後的共同組題規則修正 (引擎 1.3.0)

ChatGPT D1 Pilot 最終審查 (1,260 題；pass 1,184、rule-fix 74、hold 2) 指出的 76 筆問題以**共同規則**處理，不逐題替換內容；規則改版後全部候選題重新產生，所有雜湊改變的題目都要重新審查 (舊判定不可直接套用)。

| 規則 | 版本 | 修正內容 |
|---|---|---|
| R-meaning-choice | 1.3.0 | 已知字義表排除 (WC-ALT 同理)；VALENCY 及物性相容；MC-DIST 例句語境名詞優先同語意類別 (`semClassesOf`)；PHRASE 以例句標示完整片語 |
| R-word-choice | 1.2.0 | WC-ALT 已知字義表；WC-DIST 誘答彼此不同義；VALENCY；PHRASE 片語提示 |
| R-spelling | 1.2.0 | SP-AMB 已知字義表 (含 `content/derived-competitors.json`)；PHRASE 片語提示 |
| R-cloze-typing | 1.2.0 | CT-ALT 已知字義表；解析說明片語 |
| R-listening | 1.3.0 | 同英翻中；片語依存字義不出；LS-HETERONYM 實機驗收前不出 |
| R-listen-spell | 1.2.0 | 同拼字；LS-HETERONYM 實機驗收前不出 |
| R-pos-choice | 1.2.0 | 解析說明片語 |
| R-matching | 1.1.0 (不改版) | 4 題已授權配對的雜湊、指紋、授權與使用情境不變 |

- **已知字義表**：教材已核准字義＋教材同義字／易混淆字的中文 (反義字不列入)＋`content/derived-competitors.json` (審查指出的教材外競爭字)。只用於「少出題」的排除，競爭字永遠不列入 acceptedAnswers 或 answerVariants。
- **中文詞尾相同的近義字** (破裂／爆裂) 誤判率高 (裙子／鞋子)，不自動排除，改由審查包風險旗標 `near-synonym-hint` 標示抽審。
- **審查暫緩只能新增**：`content/derived-holds.json` 新增 casual S002 例句相關 3 題；`tools/phase5_baseline_check.py` 核對既有暫緩逐筆不變、只在最後新增。
- **Howard 決定永久不出**：暫緩項目加上 `decision: "permanent-exclusion"`、`decidedBy: "Howard Chang"`、`decidedAt` 表示 Howard 決定永久不出 (略過原因記為 `howard-excluded`，審查包列為 excluded)；`decidedBy` 不是 Howard 時建置工具拒絕。casual S002 的 3 題依 Howard 2026-12-15 決策卡永久不出，不修訂 Phase 4 教材。(`authorize_rules.py --exclude` 只適用已產生的候選題。)
- **配對題呈現**：左欄英文字詞也依種子重排 (`leftOrder`，與右欄獨立；舊紀錄沒有 leftOrder 以原順序顯示)，計分 (每組 0.25 分) 不變。
- **聽力題授權閘門**：`tools/authorize_rules.py` 授權聽音辨義／聽音拼字前，每題播放文字都必須在 `content/derived-tts-evidence.json` 有 Howard 確認的 iOS／Android／桌機實機驗收紀錄 (mock 永遠不算)。流程見 [TTS-ACCEPTANCE.md](TTS-ACCEPTANCE.md)。
- **審查包匯出器 5.1b-1**：例句的有效修訂號＝上層字義修訂號 (與 dependsOn 同一定義)，例句本身的修訂號另列 `ownRevision`；新增風險旗標 `phrase-cue`、`near-synonym-hint`、`tts-required`。`tools/derived_pack_diff.py` 產生新舊審查包逐題對照 (unchanged／version-only／content-changed／new／removed)。


### Phase 5.1b Final：D1 完整複審後的處置及分階段開放 (規則版本不變)

ChatGPT 新版 1,218 題 D1 完整獨立複審：1,176 pass、7 rule-fix、35 hold。Howard 2026-12-15 17:39 (台北) 決定：

- **3 題嚴重缺陷 (答案不唯一)** 以共同競爭字資料處理 (`content/derived-competitors.json` 5.1b-2，不以題目 ID 指定)：
  - `cool` (vi.「冷靜下來；平靜下來」)：calm 拼字 (c／4 個字母) 及例句填空 (calmed／cooled) 不出 (略過原因 `hint-not-unique`、`other-plausible-answer`)；`notFor: ["listen-spell"]`：聽音拼字有實際發音可區分，calm 聽音拼字維持 (仍在實機語音驗收前不授權)。
  - `strategy` (n.「方法；處理方式」)：approach「方法；處理方式」的中翻英換掉 strategy 誘答 (新雜湊，須重新審查，不在本次核准清單)。
  - 兩筆都加 `matchMode: "close"`：中翻英／英翻中／聽音辨義的誘答第二正解只在中文義項相同或幾乎相同 (`extClose`) 時排除，不用實義字重疊。實義字重疊會連帶排除大量無關題目的誘答候選並改變亂數序列 (測過：全庫 212 題改變，其中 6 題是待核准的 990 題)；`close` 只改變 6 題 (D1 只有 approach 1 題)。既有 14 筆維持原判斷。
  - `notFor` 只能是 `listen-spell`、`matchMode` 只能是 `close`，其他值建置工具拒絕。
- **其餘 4 題 rule-fix 及 35 題 hold**：`content/derived-holds.json` 附加 39 筆 `decision: "phase-hold"` (`decidedBy: "Howard Chang"`、`decidedAt`、`reReviewEligible: true`、`reviewNo`、`reviewedSha256`)，略過原因 `howard-phase-hold`，審查包列為 held。是「現階段暫不開放」，不是永久排除，保留固定 ID、審查紀錄及重新審查資格。4 題 rule-fix 的安全修正須改規則版本 (會改變已通過題目的雜湊)，未來規則另列於暫緩原因 (MC-HYPERNYM、WC-FUNCTION、MC-PHRASE、PO-PHRASE-NOTE)。`decidedBy` 不是 Howard 或 decision 不明時建置工具拒絕。
- **規則版本不變** (MC／LI 1.3.0、WC／SP／CT／LS／PO 1.2.0、配對 1.1.0)；候選題 54,572 → 54,531 (只減少)；D1 1,218 → 1,177 (1,176 題雜湊不變，舊判定仍有效)。
- **分階段開放**：第一階段只開放 990 題非聽力 pass (英翻中 190、中翻英 224、英文拼字 174、例句填空 183、詞性辨識 208、配對 11；不含原 4 題已授權配對)，須 Howard 逐題核准後以 `derived_review_pack.py approve` ＋ `authorize_rules.py --questions … --review-record …` 授權 (不使用整級授權)。新題型只在自選測驗。第二階段 182 題聽力 (聽音辨義 28、聽音拼字 154) 須三平台實機語音驗收及 Howard 確認後另行授權 (v0.16.2 由 Howard 明示豁免實機驗收後授權，見下節)。
- `tests/phase5/test_phase51b_final.py`：失敗測試先紅後綠；990 題內容雜湊不變。

### Phase 5.1b 第一階段正式開放 (v0.16.1，Howard 2026-12-15 19:40 逐題授權 990 題)

- Howard 正式核准 `D1_FINAL_APPROVAL_LIST_990.json` (唯一有效清單 SHA-256 `f4a8639c…`，依 questionId 排序、每行「questionId<TAB>sha256」)。
  紀錄在 `content/review/phase5-1b/`：`HOWARD_STAGE1_AUTHORIZATION.json` (Howard 授權、實際時間、990 題 ID 與雜湊)、`D1_FINAL_review_record.json`
  (正式審查紀錄，990 題 `howardDecision: approved`)、ChatGPT 原始回填 CSV、核准清單及非 pass 清單。
- 授權方式：`derived_review_pack.py approve --by "Howard Chang" --questions …` → `authorize_rules.py --by "Howard Chang" --questions … --review-record content/review/phase5-1b/D1_FINAL_review_record.json`；
  35 筆逐題授權 (依級別、規則分組，每筆附審查紀錄雜湊)，沒有整級授權。原 4 題配對授權逐筆不變。`content/derived-pinned.json` 994 題。
- 學生端 10,994 → 11,984 (Authored 10,990＋Derived 994)；聽力 0 題授權；新題型只在自選題型 (混合、弱點、錯題重測、學習計畫不變，配對沿用清單仍是原 4 題)。
  分析頁「表現較弱的題型」若是新題型，該捷徑以自選題型 (mode custom) 出題，沿用 5.1a 設計 (G0-2：學生明確指定題型時視同自選)。
- 基準保存檢查 (`tools/phase5_baseline_check.py`) 只接受 `content/review/phase5*/HOWARD_*_AUTHORIZATION.json` 所列的新增授權
  (清單雜湊重算一致、approvedBy Howard Chang、逐題、附審查紀錄)；既有授權、pinned、排除規則逐筆不變，數字以「基準＋Howard 授權題數」核對。
- approach 新版 (`Q-CEEC108-L2-0043-S001-WCD01`，SHA-256 `000a8ebb…`) 另案複審 pass：紀錄在 `content/review/phase5-1b/approach-separate/`，不授權、不在第一階段範圍。
- 授權／審查機制的回歸測試在暫存副本還原為 v0.16.0 授權狀態 (原 4 題配對) 後執行 (`pre_stage1_authorization`；`tests/e2e/phase5-1a.mjs` 的 cur 網站同理)；
  正式授權資料由 `tests/phase5/test_phase51b_final.py`、基準保存檢查及 `tests/e2e/phase5-1b-staged.mjs` (v0.16.1 當時為 v0.16.0 → v0.16.1 升級、六種新題型作答、回復 v0.16.0 再升級；v0.16.2 起改為 v0.16.1 → v0.16.2，見下節) 檢查。
- 撤銷 (須 Howard 決定)：個別題目 `authorize_rules.py --by "Howard Chang" --exclude <questionId> … --reason …`，同級別同規則整組 `--revoke --levels N --rules R-…`；之後重建 data 與 sw.js。學生已作答紀錄保留並標示「已停止使用」，重做及錯題重測不再出這些題目 (5.1a 補修機制)。版本回復則重新部署 v0.16.0 (main 03e7fa6) 的網站檔案，見部署報告回復方案。

### Phase 5.1b 第二階段聽力 (v0.16.2，Howard 2026-12-15 22:25 豁免 TTS 實機驗收後逐題授權 182 題)

- Howard 2026-12-15 22:25:06 (台北)：「豁免驗收，正式授權 182 題聽力並部署 v0.16.2」。當時雲端驗收紀錄只有桌機 4／92、iOS 4／92 個播放文字有播放、Android 無紀錄
  (三平台通過 0／92)；紀錄一律標為 **Howard 豁免 TTS 實機驗收**，不是實機驗收通過。
- 豁免紀錄：`content/derived-tts-evidence.json` `waivers` (kind `howard-waived-tts-device-acceptance`、waivedBy Howard Chang、waivedAt、原話 statementZh、
  豁免當時的驗收狀態、182 題 questionId＋SHA-256＋播放文字)。`v6klib.tts_gate_problems` 只在 questionId、目前內容雜湊及播放文字都相符時放行；
  內容一改即失效。豁免不加入 `evidence`，`tts_verified_texts` 及 `tools/build_derived.mjs` 的同形異音字 (LS-HETERONYM) 候選題產生都不受影響，原 affect 兩題維持不出題。
- Howard 授權紀錄 `content/review/phase5-1b/HOWARD_STAGE2_AUTHORIZATION.json` (清單 SHA-256 `decdd878…`，`ttsAcceptance: waived-by-howard`)；
  審查紀錄 `D1_STAGE2_review_record.json`＝`D1_FINAL_review_record.json` (第一階段引用，`addc357b…` 保留不變) 的複本，只在 182 題加上 Howard 核准。
- 授權方式與第一階段相同：`derived_review_pack.py approve` → `authorize_rules.py --questions … --review-record content/review/phase5-1b/D1_STAGE2_review_record.json`；
  11 筆逐題授權 (L1～L6 聽音拼字、L1／L3～L6 聽音辨義)，沒有整級授權；`content/derived-pinned.json` 1,176 題。
- 學生端 11,984 → 12,166 (Authored 10,990＋Derived 1,176)；聽力題只在自選題型 (`content/quiz-type-policy.json` 不變)；沒有英文語音的裝置聽力題型不能選取。
- 測試：`tests/phase5/test_phase51b.py` TtsWaiverTests (豁免綁定雜湊／播放文字、須 Howard、未豁免題仍拒絕、不影響 build_derived)、
  `tests/phase5/test_phase51b_final.py` Stage2AuthorizationTests、`tests/e2e/phase5-1b-staged.mjs` (v0.16.1 → v0.16.2 升級、聽力作答與播放文字攔截、回復再升級)。
  機制測試 (`TtsGateTests`) 在移除豁免的副本上執行。無頭瀏覽器的語音只能攔截播放文字，不是實機發音驗證。
- 撤銷 (須 Howard 決定)：`authorize_rules.py --by "Howard Chang" --exclude <questionId> … --reason …` 後重建；版本回復則重新部署 v0.16.1 (main d5821f3) 的網站檔案。
