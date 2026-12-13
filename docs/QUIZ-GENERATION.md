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
  - 拼字、聽音拼字、例句填空一律提供首字母及字母數；有其他合理答案 (同首字母、同字母數、意思相近) 時不出題；英美拼法變體列在 `answerVariants` 並標示不接受。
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
