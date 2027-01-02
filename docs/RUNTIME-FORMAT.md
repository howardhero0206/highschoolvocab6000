# 執行期資料格式 (Phase 3，v0.3.0)

教材來源格式 (content/ 的 Schema 1.0.1) 及教師核准流程不變。`data/` 是由 `tools/build_data.py` 從已核准教材產生的**執行期格式**，只供網站讀取，可隨時重建。

## 資料分層

| 層 | 位置 | 說明 |
|---|---|---|
| 來源層 | `content/batches`、`content/questions`、`content/derived` | ChatGPT 編寫、Howard 核准的教材及題目；Derived 候選題 (含未授權)。格式 1.0.1，不因效能而改變 |
| 驗證層 | `tools/v6klib.py`、`tools/validate_content.py`、`tools/build_derived.mjs --check` | Schema、官方詞條、ID、revision、dependsOn、授權雜湊檢查 |
| 執行期層 | `data/` | 只含已核准教材及已授權題目；壓縮格式；每個檔案的 SHA-256 記在 `data/manifest.json` |
| 搜尋索引 | 執行時由 `js/data.js` 從摘要建立 | 不另存檔案，避免與資料不同步 |
| 離線層 | `sw.js` (CORE／EXTRA 清單由 `tools/build_offline.mjs` 產生) | 核心檔案 (含六級例句 `text.json` 及題庫共用表 `lex.json`) 自動快取；各級別詳細教材及題庫用到時快取，或由學生依級別下載 |

## 開機時下載 (核心)

- `data/manifest.json`：版本、統計、各級別檔案清單、全部檔案 SHA-256 (`files[]`)。
- `data/official.json`：官方 6,012 詞條。
- `data/levels/L{n}/summary.json`：`formatVersion 2`、`encoding: "compact-core"`。每個已完成詞條：
  `[officialNo, complete, [[formNo, text, formType, ipa[], kk[]]], [[senseNo, formNo, pos, meaningZh, {g, rare, labels, grammar, rev, x}]]]`
  (ID 由級別與序號還原，例如 L6 的 officialNo 2、senseNo 1 → `CEEC108-L6-0002-S001`；`x` 為例句數)
- `data/quiz/index.json`：各級別、各題型題數 (組卷可用題數計算用)。

## 依需要載入 (分級檔案)

- `data/levels/L{n}/text.json`：每個字義的第一個例句及搭配詞 `{senseId: [[exNo, en, zh, target] 或 [], collocations[]]}`。進入字庫、單字卡、複習、測驗等頁面時，只載入目前需要的級別；檔案屬於離線核心，離線時也有。
- `data/hints.json`：查字時的衍生字提示 `{words: {"unhappy": "happy"}}` (兩個提示以 `/` 分隔)；`none` 是核對時刪除的字，連同其規則變化都不提示。由 `tools/build_data.py` 依已核准教材的衍生字及 `content/hints/word-hints.json` (ChatGPT 核對後以 `tools/word_hints.py import` 匯入) 產生；第一次進入分級字庫時載入，屬於離線核心。
- `data/levels/L{n}/detail-NN.json`：完整教材 (全部例句、衍生字等)，打開詞條詳細內容時載入。
- `data/quiz/L{n}/{type}.json`：依「級別 × 題型」分檔；組卷時只載入所選級別及題型，同一檔案不重複請求。

## 題庫檔 (quiz-level formatVersion 2)

### Authored 題 (`encoding: "defaults"`)

各題共同欄位 (questionType、officialLevel、source、reviewStatus…) 提到 `defaults`，其餘欄位完整保留。讀取時 `defaults` 與每題合併，結果與優化前逐題完全一致 (無損)。

### Derived 題 (`encoding: "derived-ref"`)

Derived 題不存完整題目，只存「參照」，由 `js/quiz/derived-ref.js` 以與 `tools/build_derived.mjs` 相同的規則**確定性重建** (不在執行期產生新的誘答選項)：

```json
{"format": "vocab6000-lab/quiz-level", "formatVersion": 2, "encoding": "derived-ref", "encodingVersion": 1,
 "level": 6, "type": "matching", "ruleId": "R-matching", "ruleVersion": "1.1.0",
 "lex": "quiz/L6/lex.json", "count": 2, "rows": [[0, 1, 2, 3]]}
```

- `lex` (quiz-lexicon)：同級別共用的詞形、字義、例句表。`forms: [formId, text, revision]`、`senses: [senseId, formIdx, pos, meaningZh, cefr, revision, entryRevision]`、`examples: [exampleId, en, zh, target]`。
- `rows`：每題一列，內容是 lex 索引及選項排列。

| 題型 | 每列內容 |
|---|---|
| meaning-choice、listening、word-choice | `[正解字義, 誘答1, 誘答2, 誘答3, 排列, (例句)]` |
| spelling | `[字義]` |
| listen-spell | `[字義, 區分提示]` |
| cloze-typing | `[字義, 例句]` |
| pos-choice | `[字義, 例句, 排列]` |
| matching | `[字義a, 字義b, 字義c, 字義d]` |

列尾可附 `{acc, av}` (接受答案、答案變體)。無法以參照表示的題目以 `{"full": 題目}` 原樣保存。

Phase 5.1a (v0.16.0)：
- 輸入題 (spelling、listen-spell、cloze-typing) 執行期題目帶 `answerVariants: [{text, accepted, variety?, reasonZh?}]`，評分時優先於全域英美拼法設定；Derived 輸入題另帶 `lemma` (詞形原形) 與 `group` (詞性群組 n／v／adj／adv…)，供詞形錯誤判定。
- meaning-choice／listening 規則 1.2.0 的解析逐一說明誘答選項 (不依選項順序)；1.1.0 舊句型仍可重建 (已授權題與舊快照不受影響)。
- `data/quiz/index.json` 新增 `typePolicy` (`{題型: {custom, mixed, plan}}`，來源 `content/quiz-type-policy.json`)。舊版網站忽略此欄位。

### 重建驗證 (建置時強制)

`tools/build_data.py` 每次建置都執行 `tools/verify_runtime.mjs`：把每個執行期檔案解碼回完整題目，與優化前格式**逐題比對**，並核對內容雜湊及逐題授權雜湊 (例如 4 組配對題)。任何一題不一致即停止建置。未授權 Derived 候選題也做同樣的可重建檢查 (只檢查、不輸出到 data/)。

## 版本一致性

`js/datafetch.js` 讀取分級檔案時，以伺服器回應的 `X-V6k-Hash` (Service Worker 快取) 或檔案內容 SHA-256 與 `manifest.files` 比對。不一致 (例如部署途中拿到新舊混合檔案) 會拒絕使用並提示重新整理，不會混用不同版本。

## 作答結果讀取快取 (IndexedDB)

`quizResults` 仍是每筆一個正式紀錄。作答結果 2,000 筆以上時，另在 `meta` 存一份可重建的讀取快取 (`quizResultsCache`)：

- 每個寫入 `quizResults` 的交易都同時刪除快取；快取筆數必須等於正式紀錄筆數才會採用，否則逐筆讀取並在閒置時重建。
- 不屬於備份內容，不影響匯出、匯入、錯題本、FSRS 或學習計畫。

## 相關工具

- `python3 tools/build_data.py [--size-report 檔案]`：建置＋重建驗證 (+容量統計)。
- `node tools/dump_runtime.mjs data`：輸出解碼後的完整題目 (測試用)。
- `node tools/site_size.mjs [網站資料夾]`：核心及各級別離線大小 (raw／gzip／brotli)。
