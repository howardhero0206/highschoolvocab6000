# Vocabulary 6000 Lab 教材及題庫匯入規格 (content-import-guide)

版本：1.0.1 (Phase 1，2026-12-12；formatVersion 仍為 1，與 1.0.0 檔案相容，差異見第 12 節)
適用：ChatGPT 分批編寫及審查教材、題目；Claude 驗證、匯入、組卷；Howard 核准。
搭配檔案：`schema/vocabulary-content.schema.json`、`schema/vocabulary-question.schema.json`、`schema/sample-content-and-questions.json`、`content/quiz-rules.json`

> 本文件中的中文括號一律使用半形 ( )，與品牌規範一致。

---

## 1. 分工及原則

| 角色 | 負責 | 不負責 |
|---|---|---|
| ChatGPT | 編寫及審查中文字義、英文例句、翻譯、搭配詞、衍生字、同反義字、易混淆字、文法說明、熟字僻義判定、英文測驗題、答案解析、誘答說明 | 不修改官方詞條 (entryId、詞頭、級別、官方詞性)；不自行把狀態設為 approved |
| Claude | Schema 驗證、交叉檢查、匯入、ID 管理、Derived 題型組卷程式、答案判定、學習紀錄 | 不大量編寫英文教材或題目；不自行核准 |
| Howard | 最終核准 (review.status=approved)、決定例外規則 | — |

1. 三種狀態必須分開，不可混用：
   - **Schema 驗證通過**：工具計算結果 (`validate_content.py` 錯誤 0)，不寫在檔案裡。
   - **AI 內容審查完成**：`review.status = "ai-reviewed"`，填 `aiReviewedBy`、`aiReviewedAt`。ChatGPT 交付的最高狀態。
   - **Howard 正式核准**：`review.status = "approved"`，`approvedBy = "Howard Chang"`、`approvedAt`，只能由 Howard 用 `tools/approve_batch.py` 寫入。
   只有第三種會進入學生字庫。試行教材 (pilot100) 在正式教材提供前一律不設為 approved。
2. 題目上線還需要「它引用的教材也已核准」；教材核准不等於所有題型組合及誘答都已核准。字義被退回或修訂時，相關題目自動停止出題並需重新驗證 (dependsOn 修訂號比對)。
3. 官方 6,012 詞條 (`Vocabulary6000_CEEC108_official.json`) 是唯一的詞條來源。教材只能引用 entryId，不可新增、改名、重新編號或改級別。
4. 所有 ID 一經發布永不重用、永不重新編號。要停用時把 `review.status` 改成 `retired`，不要刪除。

---

## 2. 交付檔案及批次管理

| 項目 | 規定 |
|---|---|
| 教材檔名 | `{batchId}.json`，例 `B-L1-001.json`；修訂版 `B-L1-001-R01.json`。匯入後放在 `content/batches/L{n}/` |
| 題庫檔名 | `{batchId}.json`，例 `QB-L1-001.json`；匯入後放在 `content/questions/L{n}/` |
| 每批大小 | 教材建議 100 詞條，最多 200；題目最多 500 題 |
| 級別 | 一批只放一個級別 (根物件 `level` 必填，與 batchId 一致) |
| 編碼 | UTF-8 (無 BOM)、LF 換行；必須是可直接解析的 JSON (不可有註解、結尾逗號) |
| 根物件 | 教材 `format = "vocab6000-lab/content"`；題庫 `format = "vocab6000-lab/question-bank"`；`formatVersion = 1`；`schemaVersion = "1.0.1"` (選填) |
| 批次編號 | 教材 `B-L{n}-{001…}`；題庫 `QB-L{n}-{001…}`，並在 `contentBatchIds` 列出依據的教材批次。**000 保留給試行教材**：pilot100 依級別拆成 B-L1-000～B-L6-000，原始 entryId／senseId 全部保留 (Phase 2 修訂版為 B-L{n}-000-R01，supersedes B-L{n}-000)。**題庫 900～999 保留給建置工具產生的 Derived 候選題** (`content/derived/`，QB-L{n}-901～908)，ChatGPT 交付的 authored 題庫請勿使用此號段 |
| 交付順序 | 先交教材 → Howard 核准 → 才交對應題目 (authored) 或授權 derived 規則 |
| 題庫增補批次 | 某一輪 Authored 題庫核准後再追加題目 (不取代原批) 時，用 `QB-L{n}-1RR` (RR 為輪次，例如第四輪增補 `QB-L{n}-104`；同一輪第二次增補依序用下一個未用號，例如 `QB-L{n}-204`)，`contentBatchIds` 列出該輪教材批次。增補不可用 `-Rnn` (`-Rnn` 表示修訂取代原批)。questionId 仍為 `Q-{senseId}-{代碼}{序號}`，序號接該字義該題型在全部題庫中已用的最大號 (已有 GM01 就用 GM02) |

批次及修訂管理：

1. 同一個 batchId 不可交付兩份不同內容。修訂一律交整批新檔 `-R01`、`-R02`…，並在根物件 `supersedes` 列出被取代的批次 (例 `["B-L1-001"]`)。
2. 建置工具只採用「未被 supersedes 取代」的有效批次；同一詞條同時出現在兩個有效批次時直接報錯。
3. 被取代的舊檔保留在 repo 中 (歷史紀錄)，不刪除。
4. 每個有效批次各自驗證；任何一批有錯誤，整個建置停止，正式網站資料不會更新。

---

## 3. ID 規則

| ID | 格式 | 範例 | 誰建立 |
|---|---|---|---|
| entryId | `CEEC108-L{1-6}-{0001-1002}` | `CEEC108-L1-0018` | 官方檔 (已固定) |
| formId | `{entryId}-F{01-99}` | `CEEC108-L1-0018-F02` | ChatGPT;F01 固定為主詞形 |
| senseId | `{entryId}-S{001-999}` | `CEEC108-L1-0018-S002` | ChatGPT;**試行教材已有的 senseId 必須沿用** |
| senseGroupId | `{entryId}-G{01-99}` | `CEEC108-L1-0091-G01` | ChatGPT；同詞條內意義相同的不同詞形共用 |
| exampleId | `{senseId}-EX{01-99}` | `CEEC108-L1-0002-S001-EX01` | ChatGPT |
| collocationId | `{senseId}-C{01-99}` | `CEEC108-L1-0018-S001-C01` | ChatGPT (可省略，匯入時自動補) |
| questionId (authored) | `Q-{senseId}-{題型代碼}{01-99}` | `Q-CEEC108-L1-0018-S001-PR01` | ChatGPT |
| questionId (derived) | `Q-{senseId}-{題型代碼}D{01-99}` | `Q-CEEC108-L1-0018-S001-MCD01` | 建置工具 (D＝derived，與 authored 不衝突) |
| dedupeGroup | `DG-{英數及連字號}` | `DG-CEEC108-L1-0018-S001-PREP` | ChatGPT |

* 所有 ID (含題目 ID 及學習紀錄引用的 ID) 一經發布永不更改、永不重用。
* 流水號在同一上層 ID 內依序遞增，不可跳號重用。新增字義接在最後 (例：已有 S001～S003，新增的是 S004)，不要插隊重排。
* 字義陣列的順序是「建議學習順序」，和 senseId 流水號可以不同。
* 題型代碼：MC 英翻中、WC 中翻英、SP 拼字、CC 克漏字、CT 例句填空、LI 聽音辨義、LS 聽音拼字、PO 詞性、PY 多義字、RS 熟字僻義、MA 配對、PR 介系詞、GM 學測模擬。

---

## 4. 教材四層結構及欄位

```
Official Entry (官方詞條,只引用)
 ├─ forms[]  Word Form (實際詞形:拼字、音標、詞形變化、拼字變體)
 ├─ senses[] Sense (一個詞形 × 一個詞性 × 一個意義)
 │    └─ Learning Content:examples、collocations、synonyms、antonyms、grammarNotes、熟字僻義
 └─ Learning Content (詞條層):derivatives、confusables、usageNotes、examLinks
```

### 4.1 Official Entry 層 (entries[])

| 欄位 | 型態 | 必要 | 規則 |
|---|---|---|---|
| entryId | string | 必 | 必須存在於官方檔 |
| officialHeadword | string | 必 | 回填核對用，必須與官方檔完全相同 (含 `agree(ment)`、`bicycle/bike` 等原貌) |
| level | integer 1～6 | 必 | 與官方檔相同 |
| officialPos | string | 必 | 與官方檔相同 (例 `v./(n.)`) |
| forms | array ≥1 | 必 | 見 4.2；**不設上限** |
| senses | array ≥1 | 必 | 見 4.3；**不設上限**，字義數量依實際用法及教學價值決定 |
| derivatives | array | 選 | `{word, pos, meaningZh, officialEntryId, relation, noteZh}`；衍生字本身是官方詞條時必填 officialEntryId |
| confusables | array | 選 | `{word, kind, distinctionZh, officialEntryId, meaningZh, relatedSenseIds, exampleEn, exampleZh}`;kind:look-alike / sound-alike / near-synonym / same-root / false-friend |
| usageNotes | array | 選 | 整個詞條共用的文法及用法說明 `{topic, textZh, exampleEn, exampleZh}` |
| examLinks | array | 選 | 歷屆學測來源，見 4.4 |
| review | object | 必 | 詞條層審查 (涵蓋詞形拆分、衍生字、易混淆字、usageNotes) |

### 4.2 Word Form 層 (forms[])

官方詞頭含斜線或括號時，要拆成實際詞形：

| 官方詞頭 | forms |
|---|---|
| `a/an` | a (headword)、an (alternate) |
| `agree(ment)` | agree (headword)、agreement (derived) |
| `bicycle/bike` | bicycle (headword)、bike (informal) |
| `hero/heroine` | hero (headword)、heroine (gender-variant) |
| `glove(s)` | glove (headword)、gloves (plural) |
| `I (me, my, mine, myself)` | I (headword)、me、my、mine、myself (pronoun-form) |
| `television/TV` | television (headword)、TV (abbreviation) |
| `judgment/judgement` | judgment (headword) + spellingVariants: judgement (UK) |

| 欄位 | 型態 | 必要 | 規則 |
|---|---|---|---|
| formId | string | 必 | F01 = 主詞形 |
| text | string | 必 | 必須是官方 searchForms 之一；不是時 formType 須為 derived 或 spelling-variant 並在 noteZh 說明 |
| formType | enum | 必 | headword / alternate / informal / gender-variant / plural / derived / pronoun-form / abbreviation / spelling-variant |
| pronunciations | array | 啟用的詞形必 | `{ipa, kk, variety, pos, noteZh}`；**KK 及 IPA 必須同時完整並經審查**；IPA 用 `/…/`，KK 用 `[…]`，KK 重音符號用 ˋ (U+02CB)，以美式 (US) 為主；同形異音 (record n./v.) 分開列並填 pos |
| spellingVariants | array | 選 | `{text, variety: US/UK/other, acceptInAnswers, noteZh}`；拼字題是否接受由 acceptInAnswers 決定 |
| inflections | object | 選 | 只填不規則或易錯變化：plural、thirdPerson、past、pastParticiple、presentParticiple、comparative、superlative、uncountable |
| review | object | 啟用時必 | 詞形及音標審查。**省略 review 視為未核准**，指向它的字義不會進入學生字庫 (不能用省略 review 來略過音標審查) |

**注意：官方 searchForms 只是搜尋候選，不代表同義，也不代表可以互相當作答案。** 例：`mine` 同時是代名詞 I 的詞形與名詞 mine (礦)，兩者是不同詞條、不同字義。

### 4.3 Sense 層 (senses[])

| 欄位 | 型態 | 必要 | 規則 |
|---|---|---|---|
| senseId | string | 必 | 沿用試行 ID |
| formId | string | 必 | 必須指向本詞條中**正確的詞形** (例 criteria 的字義指向 criteria 詞形) |
| pos | enum | 必 | n. / v. / vt. / vi. / adj. / adv. / prep. / conj. / pron. / art. / aux. / det.；必須在官方詞性範圍內 (官方 v. 涵蓋 vt./vi.) |
| officialPosException | object | 超出官方詞性時必 | `{decision, reasonZh, decidedBy, decidedAt}`；官方資料一律保留，decision 預設 pending 並列入警告；只有 Howard 可改為 include 或 exclude；pending 及 exclude 不進入學生字庫 |
| grammar | object | 建議 | **依此字義**判定的文法特徵：`countability` (名詞字義)、`transitivity` (動詞字義)、`adjectivePosition`、`comparison`、`verbPatterns`、`noteZh`。同一個字不同字義可能不同 (paper 紙／報告) |
| meaningZh | string | 必 | 繁體中文；多個譯法以「；」(全形分號) 分隔；補充說明用半形括號，例 `登上(交通工具)` |
| definitionEn | string | 選 | 簡短英文定義 |
| senseGroupId | string | 選 | 同義不同詞形時必填 (bicycle/bike)。單字卡預設把同群組合併成一張 (設定可改為分開學習)。**同義群組不等於可接受答案**：輸入題能接受哪些答案只看 acceptedAnswers，且由題目逐題審查 |
| usageLabels | array | 選 | formal / informal / spoken / written / literary / AmE / BrE / usually-plural / usually-passive / uncountable / countable / figurative / old-fashioned |
| isRareSense | boolean | 選 | 熟字僻義 |
| rareSenseStatus | enum | isRareSense=true 時必 | unreviewed / confirmed / rejected；只有 confirmed 可出熟字僻義題 |
| cefr | enum | 選 | A1～C2，命題者預估 |
| examples | array 1～3 | 必 | 見下表 |
| collocations | array | 選 | `{collocationId, text, meaningZh(必), type, particle, exampleEn, exampleZh}`；佔位符用 sb / sth / V / Ving；介系詞題需要 particle，且 particle 必須出現在 text 中 |
| synonyms / antonyms | array | 選 | `{word, officialEntryId, pos, meaningZh, noteZh}`；放在字義層，因為同義及反義只對特定字義成立 |
| grammarNotes | array | 選 | `{topic, textZh, exampleEn, exampleZh}`;topic:usage / pattern / countability / transitivity / tense-form / register / regional / preposition / word-order / other |
| quizEnabled | false | 選 | 省略或 false。是否出題由系統計算 |
| review | object | 必 | 字義審查 |

例句 (examples[])：

| 欄位 | 型態 | 必要 | 規則 |
|---|---|---|---|
| exampleId | string | 必 | |
| en | string | 必 | 完整句子、首字大寫、句末標點；字數依下表；語境要能清楚指向本字義；不使用真實人名、品牌、政治或敏感題材 |
| zh | string | 必 | 自然通順的繁體中文，半形括號；**第二人稱用「你」** |
| lengthExceptionZh | string | 選 | 字數超出範圍時說明理由 (例：固定片語必須完整)，錯誤會降為警告，仍需 Howard 核准 |
| target | object | 必 | `{text, occurrence}`：句中實際出現的詞形 (例 appeared、armed)，系統用它計算挖空及標示位置，必須在句中出現 |
| wordCount | integer | 選 | 系統會重新計算 |
| source | enum | 必 | original-draft / adapted-from-gsat (須在 noteZh 註明年度題號) |

例句字數及 CEFR 寫作目標 (以空白分隔、含英數字的 token 計算；CEFR 只是寫作參考目標，**不是大考中心官方對照**)：

| 級別 | CEFR 寫作目標 | 英文例句字數 |
|---|---|---|
| Level 1 | A1～A2 | 8～15 |
| Level 2 | A2～B1 | 10～18 |
| Level 3 | B1 | 15～20 |
| Level 4 | B1～B2 | 15～22 |
| Level 5 | B2 | 20～25 |
| Level 6 | B2～C1 | 20～25 |

句型：依級別允許並鼓勵多元句型，包括分詞構句、關係子句、名詞子句、不定詞及動名詞片語、被動語態等；低級別以清楚易懂為主，不必為了湊字數而硬加子句。

### 4.4 歷屆學測來源 (examLinks[])

| matchLevel | 意義 | 必填 |
|---|---|---|
| headword | 只確認詞頭 (拼字) 相符 | examYear、gsatRecordId |
| pos | 詞頭及詞性相符，但尚未確認意義 | + senseId |
| sense | 人工確認原網站字義與本站字義實際相同 | + senseId、gsatSenseId、verifiedBy、verifiedAt |

**不得只因拼字相同就標 sense。** 範例：原網站 abandon 有「n. 放縱、無拘束 (with abandon)」，但官方 abandon 只有 v.，只能標 headword (見範例檔)。

### 4.5 審查物件 (review)

| status | 意義 | 誰可以設定 |
|---|---|---|
| draft | 草稿 | ChatGPT |
| pending | 待審 | ChatGPT |
| ai-reviewed | ChatGPT 審查完成 (必填 aiReviewedBy、aiReviewedAt) | ChatGPT |
| revision-needed | 需修訂 (在 issues 列出問題) | 任何審查者 |
| approved | 正式核准 (必填 approvedBy = "Howard Chang"、approvedAt) | 只有 Howard，以 `tools/approve_batch.py` 寫入 |
| rejected | 不採用 | 審查者 |
| retired | 已停用 (曾上線，ID 保留) | Claude 依 Howard 指示 |

`revision` 每修改一次 +1;`changeNote` 簡述改了什麼。

---

## 5. 題型規格

13 種題型分成兩類：

* **Derived (8 種)**：由建置工具依 `content/quiz-rules.json` 中**已由 Howard 授權**的規則、用**已核准**教材程式組題。每題必填 `ruleId`、`ruleVersion`、`dependsOn`，題目 ID 帶 D，`source = "derived"`。ChatGPT 不編寫 derived 題，只需把教材欄位寫完整。
* **Authored (5 種)**：ChatGPT 逐題編寫及審查，Howard 核准；`source = authored` 或 `revised`，題目 ID 不帶 D。

| 題型 key (代碼) | 名稱 | 類別 | 必要教材欄位 | 題目格式重點 |
|---|---|---|---|---|
| meaning-choice (MC) | 英翻中四選一 | derived | meaningZh、pos | 題幹=詞形；誘答取同級別、同詞性、意義不重疊的已核准字義 |
| word-choice (WC) | 中翻英四選一 | derived | meaningZh、form | 題幹=中文字義+詞性；同義及近義詞形不可當誘答 |
| spelling (SP) | 英文拼字 | derived | form.text、spellingVariants | **必須提示首字母及字母數** (hint.firstLetter、hint.letterCount) |
| cloze-typing (CT) | 英文例句填空 | derived | example、target、inflections | 有其他合理答案時須加提示，或 acceptedAnswers 經審查，否則停用 |
| listening (LI) | 聽音辨義 | derived | form.text、pronunciations | 語音合成朗讀詞形 |
| listen-spell (LS) | 聽音拼字 | derived | form.text、spellingVariants | 首字母及字母數；同音異義字 (right/write) 必須加 disambiguationZh |
| pos-choice (PO) | 詞性辨識 | derived | example、target、pos | 只用於能明確判斷詞性的句子 |
| matching (MA) | 英中配對 | derived | meaningZh | 一題四組，`pairs` 記錄每組 senseId 及 formId；四個字義彼此不重疊 |
| cloze-choice (CC) | 英文例句克漏字 | authored | example、target | 恰好一個 `_____`；4 個選項詞性及詞形一致；每個誘答要有 rationaleZh |
| polysemy (PY) | 多義字辨識 | authored | 同詞條 ≥2 個已核准字義 | highlight 標示目標字；語境只容許一個答案 |
| rare-sense (RS) | 熟字僻義 | authored | isRareSense=true、rareSenseStatus=confirmed | 解析說明常見義與本題字義的差別 |
| preposition (PR) | 搭配詞及介系詞 | authored | collocation.particle | 恰好一個 `_____`；必填 collocationId |
| gsat-mock (GM) | 學測詞彙模擬 | authored | 字義、例句 | **CEFR B2、20～25 字**；4 個選項同詞性 (options[].partOfSpeech)；唯一正解；誘答合理 |

### 5.0 答案唯一性規則 (12 條，匯入工具逐條檢查)

1. 沒有語境時，同義及近義字不可互為誘答 (選擇題誘答若與正解同群組或互列同義字 → 錯誤)。
2. 除了 senseGroupId，也檢查跨詞條的語意重疊 (synonyms 交叉引用、meaningZh 相同)。
3. 例句填空必須有提示 (首字母、語境) 或經審查的 acceptedAnswers；做不到就停用該題。
4. 英文拼字題必須有首字母及字母數。
5. 英美拼法逐題判定，記在 `answerVariants` (accepted=true 的拼法必須也在 acceptedAnswers)；需要時用 hint.variety 指定。
6. 同音異義字的聽音拼字題必須加中文提示。
7. 詞性辨識只用於適用的字義及句子。
8. 教材任何修訂後，引用它的題目 (dependsOn 修訂號不符) 自動停用，重新驗證後才可再用。
9. 題目不足時寧可少出，不用未核准題目補足。
10. Derived 題必須有已授權規則、規則版本及穩定 ID。
11. 配對題逐組記錄 senseId 及 formId。
12. 題目 ID 及學習紀錄 ID 永不更改。

Authored 題的命題品質 (冠詞及句首大小寫洩題、誘答與語境相關、誘答不可集中或成立、多義題選項重疊、個別解析) 另見 [`AUTHORED-QUESTION-QUALITY.md`](AUTHORED-QUESTION-QUALITY.md)，第五輪起適用；匯入工具會對這幾項發出 `quality-*` 警告。

### 5.0.1 抽查比例

* 試行期：所有可產生的題目、正確答案及誘答組合全部檢查。
* 規則經審查授權後：正式每個級別首次上線時，每個題型至少抽查 5%。
* 發現錯誤的題目立即停用；若是規則問題，該規則從 `authorized` 移除，所有依它產生的題目一起停用。

Phase 1 只完成規則清單 (`authorized` 為空)、驗證及題庫載入；derived 組題程式屬 Phase 2。

### 5.1 題目欄位 (questions[])

| 欄位 | 型態 | 必要 | 規則 |
|---|---|---|---|
| questionId | string | 必 | 代碼必須與 questionType 相符，前綴必須是 senseId；derived 帶 D |
| questionType | enum | 必 | 上表 13 種，不可新增 |
| entryId / formId / senseId | string | 必 | 三者必須屬於同一詞條，且 formId 必須是該字義的 formId |
| officialLevel | integer | 必 | 等於 entryId 的級別 |
| cefr | enum | 必 | A1～C2 建議難度 |
| questionText | string | 必 | 題幹 |
| highlight | object | PO/PY/RS 必 | `{text, occurrence}`，必須出現在題幹 |
| options | array | 必 | 選擇題恰好 4 個 `{key, text, senseId, formId, rationaleZh}`；輸入題及配對題為 `[]` |
| correctAnswer | string | 必 | 選擇題必須與某個選項 text 完全相同 |
| correctOptionKey | A～D | 選擇題必 | 與 correctAnswer 對應的選項 |
| acceptedAnswers | array ≥1 | 必 | 必須包含 correctAnswer；輸入題列出所有可接受拼法 (只限同一詞形的拼字變體) |
| translation | string | 句子題必 | 題幹的中文翻譯 |
| explanation | string | 必 | 答案解析 |
| options[].rationaleZh | string | 誘答必 | 誘答說明 |
| distractorSummaryZh | string | 選 | 誘答設計總說明 |
| partOfSpeech | enum | 選 | 正確答案的詞性 |
| collocationId | string | PR 必 | |
| exampleId | string | 選 | 題幹改寫自教材例句時填 |
| dedupeGroup | string | 必 | 同一知識點、題幹相近的題目同群組；一次測驗同群組只出一題 |
| source | enum | 必 | authored / revised；derived 只由建置工具使用 |
| ruleId / ruleVersion | string | derived 必 | 對應 `content/quiz-rules.json` |
| dependsOn | array | derived 必，authored 建議 | `{id, revision, role}`：正解、誘答、題幹、配對引用的教材及修訂號 |
| hint | object | SP、LS 必 | `{firstLetter, letterCount, partOfSpeech, variety, disambiguationZh, contextZh}` |
| answerVariants | array | 選 | 拼字變體逐一判定 |
| pairs | array 4 | MA 必 | `{entryId, formId, senseId, en, zh}` |
| review | object | 必 | 同教材 |

### 5.2 答案判定規則 (Claude 實作，供命題參考)

* 選擇題：比對選項 (網站會重新洗牌，學生看到的代號與交付時不同)。
* 輸入題：去除前後空白、合併連續空白、忽略大小寫、彎撇號 ’ 視同 '；必須完全等於 acceptedAnswers 其中之一。不接受其他時態或單複數。
* 配對題：四組全部對才算對，另記錄各組對錯。

---

## 6. 文字規範

1. 中文一律繁體 (臺灣用語)，**括號用半形 ( )**，禁止全形()，Schema 會直接擋下。
2. 字義內多個譯法用全形分號「；」；同一譯法內的補充用半形括號。
3. 英文使用美式拼法為主；撇號用 '，不用全形符號；英文欄位不可夾中文字。
4. 學生介面、學習提示及使用指南用「妳」；**英文例句及題目的中文翻譯用「你」** (Howard 2026-12-12 決定)。翻譯出現「妳」會列警告。
5. 搭配詞佔位符統一：sb、sth、V (原形動詞)、Ving、to V、one's。
6. 例句及題目避免：真實人物或品牌、政治宗教爭議、暴力、醫療建議、刻板印象；避免與其他字義混淆的語境。
7. 不得照抄大考中心試題原文 (著作權)；改寫須註明 adapted-from-gsat 及年度題號。

---

## 7. 匯入驗證 (Claude 執行)

匯入工具先做 JSON Schema 驗證，再做交叉檢查。**錯誤 (error) 整批退回；警告 (warning) 可匯入但列入審查報告。**

錯誤：

* JSON 無法解析、不符 Schema
* entryId 不存在；officialHeadword / level / officialPos 與官方檔不符
* ID 前綴不一致 (formId、senseId、exampleId、collocationId、questionId 不屬於上層 ID)；ID 重複；重用已停用 ID；既有 senseId 消失 (應改 retired)
* sense.formId 不存在
* 例句 target 不在句中；介系詞 particle 不在搭配詞中
* 題目：questionId 代碼與題型不符；entryId/formId/senseId 不一致；選項不是 4 個或有重複；correctAnswer 不在選項中或不在 acceptedAnswers 中；correctOptionKey 對不上；空格數不是 1;highlight 不在題幹；答案出現在題幹其他位置 (洩題)；引用的字義或搭配詞不存在
* 中文欄位出現全形括號；英文欄位出現中文字
* ChatGPT 交付檔中出現 approved；approved 但 approvedBy 不是 Howard Chang 或缺 approvedAt
* 字義詞性超出官方詞性且沒有 officialPosException
* 例句字數超出該級別範圍且沒有 lengthExceptionZh
* 啟用的詞形缺 KK 或 IPA；已核准字義所屬的詞條、詞形或詞性決定未核准
* 一批混合多個級別；詞條同時屬於兩個有效批次
* 題目：derived 缺 ruleId／ruleVersion／dependsOn；authored 題型帶 D；拼字題缺首字母或字母數；同義字互為誘答；dependsOn 修訂號不符 (過期)；學測模擬題字數或詞性不符；配對題組別重複或語意重疊

警告：

* 字義詞性超出官方詞性但已填 officialPosException (待 Howard 決定)
* 名詞字義缺 countability、動詞字義缺 transitivity；文法特徵與用法標籤衝突
* 同詞條兩個字義的 meaningZh 完全相同但沒有 senseGroupId
* 例句有 lengthExceptionZh；sense.cefr 不在該級別寫作目標內；wordCount 不符
* 誘答缺少 rationaleZh
* 同一 dedupeGroup 題幹相似度過低 (可能分錯群) 或不同群組題幹幾乎相同 (可能重複)
* 拼字題同義群有多個詞形，且提示無法唯一判定
* approved 時缺音標
* 翻譯使用「妳」(應為「你」)

驗證報告輸出 `report-{batchId}.md` 及 `review-{batchId}.csv` (每列一個問題)，交給 ChatGPT 修訂或 Howard 核准。

工具 (在 repo 根目錄執行)：

```
python3 tools/validate_content.py content <教材檔> --out <報告資料夾>
python3 tools/validate_content.py questions <題庫檔> --content <教材檔…> --out <報告資料夾>
python3 tools/approve_batch.py <教材檔> --by "Howard Chang" --all | --ids <ID…> [--dry-run]   # 只有 Howard
python3 tools/build_data.py            # content/ → data/ (只輸出已核准內容；任何錯誤即停止)
node tools/build_offline.mjs           # 更新 sw.js 離線清單
python3 tools/build_data.py --check    # 確認 data/ 與 content/ 一致
```

---

## 8. 修訂及版本

1. 修訂時交付整批新檔 (`-R01`、`-R02`…) 並填 `supersedes`，不要只交差異片段；未修改的項目照原樣保留。
2. 每個被修改的項目 `review.revision + 1`，寫 `changeNote`，狀態回到 pending 或 ai-reviewed，需要重新核准。
3. 字義修改後，dependsOn 修訂號不符的題目自動停用 (不出題)，直到題目重新驗證及核准。
4. 刪除改為 `retired`;ID 永不重用。
5. 網站資料版本：每次建置依內容雜湊產生每級別的 `contentVersion` 及全站 `dataVersion`；離線快取依檔案雜湊更新，學生在「離線與 App」依級別下載。

---

## 9. 試行教材 (pilot-0.1.0) 遷移

試行教材保存在 `content/drafts/pilot100/`，不參與建置。正式化時依級別拆成 `B-L1-000`～`B-L6-000` 六批，entryId、senseId 全部保留，再依本規格補齊欄位、經 AI 審查及 Howard 核准。

試行檔可自動轉換，欄位對應如下：

| 試行欄位 | 新欄位 |
|---|---|
| senses[].form (字串) | 轉為 forms[] (依出現順序編 F01、F02…)；sense.formId 指向它 |
| entry.pronunciations | forms[].pronunciations |
| senses[].reviewStatus = pending | senses[].review.status = pending |
| examples[].source = "original draft" | "original-draft" |
| examples[] (無 target) | 補 target.text (預設為詞形；有詞形變化的句子需人工確認，例 appeared、armed) |
| collocations[].meaningZh = null | 必須補中文 (目前 134 筆全空) |
| entry.synonyms / antonyms | 移到對應字義的 synonyms / antonyms |
| quizEnabled | 移除 (系統計算) |

已用試行檔實測轉換：100 詞條／134 字義轉換後只剩 **5 個 Schema 錯誤**，全部是 meaningZh 使用全形括號，請改為半形：

| senseId | 目前 | 應改為 |
|---|---|---|
| CEEC108-L2-0100-S002 | 登上（交通工具） | 登上(交通工具) |
| CEEC108-L5-0244-S001 | 標準；準則（單數） | 標準；準則(單數) |
| CEEC108-L5-0244-S002 | 標準；準則（複數） | 標準；準則(複數) |
| CEEC108-L6-0002-S001 | 遵守（與by連用） | 遵守(與 by 連用) |
| CEEC108-L6-0034-S001 | 聲稱；指稱（未經證實） | 聲稱；指稱(未經證實) |

另需補齊：音標、搭配詞中文、例句 target、詞條及字義 review、衍生字、同反義字、易混淆字 (視需要)。

---

## 10. 交付前自我檢查 (ChatGPT)

- [ ] 根物件 format、formatVersion、batchId、datasetId、officialSourceSha256 正確
- [ ] 每個 entryId 都在官方檔，詞頭、級別、官方詞性原樣回填
- [ ] 斜線及括號詞頭已拆成 forms,formId 從 F01 開始
- [ ] 試行 senseId 全部沿用，新字義接續編號
- [ ] 每個字義 1～3 句例句，target 是句中實際詞形，字數符合該級別
- [ ] 每個字義指向正確的 formId 及 pos；名詞填 countability、動詞填 transitivity
- [ ] 超出官方詞性的字義填 officialPosException (decision = pending)
- [ ] 啟用的詞形 KK 及 IPA 完整
- [ ] 翻譯用「你」
- [ ] 中文全部半形括號；英文欄位沒有中文
- [ ] 搭配詞都有中文；介系詞題的搭配詞有 particle
- [ ] 意義相同的不同詞形有 senseGroupId
- [ ] 題目 questionId 代碼正確；選擇題 4 個選項、correctOptionKey 正確、每個誘答有 rationaleZh
- [ ] 所有狀態最高到 ai-reviewed，沒有 approved
- [ ] 一批只有一個級別，教材 ≤ 200 詞條、題目 ≤ 500 題
- [ ] 用 JSON Schema 驗證工具 (Draft 2020-12) 驗證通過

### 給 ChatGPT 的交付指示範本

```
請依照附件 vocabulary-content.schema.json 及 content-import-guide.md,
為以下官方詞條編寫 Level {n} 教材,批次編號 B-L{n}-{批次}:
{entryId 清單}
要求:沿用既有 senseId;中文用半形括號;每個字義 1～3 句例句並填 target,
字數符合 Level {n} 規定;翻譯用「你」;搭配詞附中文;名詞字義填 countability、動詞字義填 transitivity;
review.status 填 ai-reviewed 並填 aiReviewedBy、aiReviewedAt;
只輸出一個完整 JSON 檔,不要加任何說明文字。
```

---

## 11. 學生字庫顯示規則

* 官方 6,012 詞條全部顯示；沒有核准教材的詞條只顯示詞頭、官方詞性、級別及「教材建置中」，不提供假資料，不進入測驗及 FSRS。
* 首頁分別顯示：官方詞條、已完成教材詞條 (全部字義核准)、已核准字義、可學習範圍；全部由建置工具依資料計算。

## 12. 與 1.0.0 的差異 (相容性)

| 項目 | 1.0.0 | 1.0.1 | 相容性 |
|---|---|---|---|
| forms／senses 上限 | 8／12 | 不設上限 | 相容 (放寬) |
| collocations、synonyms、grammarNotes 上限 | 有 | 不設上限 | 相容 (放寬) |
| 例句字數 | 建議 8～20 | 依級別 (第 4.3 節)，超出需 lengthExceptionZh | **不相容**：舊檔字數不符者需修訂或填理由 |
| 根物件 level | 選填 | 匯入工具要求 | **不相容**：需補 level |
| 詞形 review | 選填 | 啟用時必填 | **不相容**：省略視為未核准 |
| 字義 grammar、officialPosException | 無 | 新增 | 相容 (新增選填欄位，名詞／動詞缺 grammar 為警告) |
| supersedes、schemaVersion | 無 | 新增 | 相容 |
| 題目 ruleId、ruleVersion、hint、answerVariants、pairs、dependsOn、options[].partOfSpeech | 無 | 新增 | derived 題、拼字題、配對題、學測模擬題為**必填** (不相容處只影響這些題型) |
| 題目 ID 的 D | 無 | derived 專用 | 相容 (authored 不變) |
| 學測模擬題 | 15～30 字 | CEFR B2、20～25 字、選項同詞性 | **不相容**：需修訂 |
| 翻譯第二人稱 | 待決定 | 「你」 | 相容 |

formatVersion 維持 1；`schemaVersion` 標示規格版本。
