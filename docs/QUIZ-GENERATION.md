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

### 撤銷授權後的學生紀錄 (Phase 5.1a 補修)

- 撤銷授權 (從 `quiz-rules.json` 移除逐題或整級授權) 或題目內容改變使逐題授權雜湊不符時，建置不再輸出這題，題庫索引也不再列出。
- 學生端 (`js/quiz/availability.js`)：測驗紀錄、作答結果、完整試卷、錯題本、學習分析照常顯示題目快照，撤銷的題目標示「已停止使用」；學習紀錄與備份不刪除、不改寫。
- 「重做同份測驗」及單次測驗的「錯題重測」只用目前仍可出題的題目：全部停止使用時不開始並說明，部分停止使用時先確認題數。判斷依題庫索引 (離線也可)，題庫檔案可載入時再核對題目內容 (同一 ID 但內容已改變的舊快照也不能重做)。
- 只適用 Derived 題；Authored 題維持原本行為。未完成 (作答中) 的測驗沿用既有規則可以繼續。
