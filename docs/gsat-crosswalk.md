# 歷屆學測對照 (GSAT 111～115) 維護說明

Howard 2026-12-19 決定方案 A (兩段上線) 及 X-2～X-7；2026-12-21 授權 G1 修正 (G1-01～13)，並決定 4 筆收錄邊界；
同日 08:58 授權 G3 字義層匯入。本文件說明資料流程、核准方式及工具。

目前狀態 (2026-12-21)：**G3 字義層已由 Howard 抽查核准** (09:46 抽查表 32 列「全部通過」，direct，雜湊 v3 6bd9bbb1deb5)。
對照檔規則 1.2.0、雜湊版本 3；核准 headword、pos、sense 三層，`data/gsat/crosswalk.json` 為執行期格式 3
(正式站在合併部署前仍是 G1 版)。抽查檔在 `content/crosswalk/spot-check/2026-12-21-g3/`。
G1 新版的核准 (Howard 06:50，雜湊 v2 60f2bffd8c74，642 筆／578 詞條／高頻 49，PR #50 合併為 main 773289f) 已移到
`content/crosswalk/history/2026-12-21/` (含核准版對照檔，也是 G2 字義審查包的送審版本)；抽查檔仍在 `content/crosswalk/spot-check/2026-12-21/`。
Howard 2026-12-21 08:57 G2 待決項目回覆「howard全部通過」：note (R114-0089，原卷 be noted for) 比照 decay、swell 移出 (Howard 決定 drop)；
目前對照 641 筆 (詞性相符 629＋只有詞頭 12)、本站 577 詞條、歷屆高頻 49；字義判定 match 594、no-match 35 (數字以 `verify` 輸出為準)。

2026-12-19 的抽查及核准 (58 筆：55 通過＋bound、ground、content→content(ment) 3 筆剔除，646 筆／580 詞條) 已移到
`content/crosswalk/history/2026-12-19/` 保留追溯；Howard 剔除決定仍在 `HOWARD_GSAT_CROSSWALK_OVERRIDES.json` 生效。
Howard 2026-12-21 04:19 決策卡選「照建議」：decay (decayed teeth)、swell (swollen faces) 分詞形容詞字形與詞頭不同，排除
(Howard 決定 drop)；cast (cast iron)、fare (fare well) 保留只有詞頭相符 (記在 GSAT_SOURCE_REVIEW.json 的 hold)。目前沒有待決出處，
G1 版對照 642 筆 (詞性相符 630＋只有詞頭 12)、本站 578 詞條、歷屆高頻 49。

## 資料流程

```
gsatvocabulary (唯讀，固定 commit)          本站 data/ (官方詞表＋已核准字義)
        └──────────── tools/gsat_crosswalk.py generate ────────────┘
                                   │  ＋ GSAT_SOURCE_REVIEW.json (出處覆核：逐筆校正 GSAT 快照的出處欄位，原值須與快照相同)
                                   │  ＋ HOWARD_GSAT_CROSSWALK_OVERRIDES.json (Howard 抽查決定不對照的出處)
                                   │  ＋ GSAT_SENSE_REVIEW.json (字義審查：import-senses 由 G2 結果匯入)
            content/crosswalk/gsat-111-115.json (對照檔，逐位元組可重現)
                                   │  ＋ HOWARD_GSAT_CROSSWALK_APPROVAL.json (Howard 抽查核准，雜湊版本 3 鎖定)
                                   ▼
            tools/build_data.py → data/gsat/crosswalk.json (只有核准層級；執行期格式 3；離線核心快取)
```

- 沒有核准紀錄：不輸出執行期檔案，學生端顯示「建置中」，各處「歷屆高頻」沒有詞條。
- 有核准紀錄但對照內容已改變 (雜湊不符)、雜湊版本不是 3、或仍有待決出處：建置停止，須重新抽查核准。
- 有字義審查的對照檔只能 headword、pos、sense 三層一起核准。
- 只引用 GSAT 的 ID、年度、大題及題號位置；不複製 GSAT 的中文字義或例句。

## 出現口徑與三層對照 (規則 1.2.0)

「出現」只計**實際印在試卷上的題幹、文章與選項** (選項含誘答，學生端只顯示位置與來源，不標正答)。
填充題參考答案不算出現：排除原因 `answer-key`，原始紀錄保留供追溯 (例 115 第 47、48 題 innovation、blended)。

| 層 | 判定 | 本版 |
|---|---|---|
| headword | GSAT 詞頭正規化後與官方 forms 完全相同 (不做詞形還原) | Howard 抽查核准後上線 |
| pos | 再加上原題義詞性與**命中詞形所屬**的本站已核准字義詞性有交集 (vt／vi 歸為 v；分詞 pp 不算動詞) | Howard 抽查核准後上線 |
| sense | 每個詞性層對照再判定考題用的本站字義：`review`＝match (`sense`＝senseId，須為候選之一) 或 no-match (本站未收錄) | G3：Howard 2026-12-21 09:46 抽查核准 |

- 只以原題義 (GSAT senseId 結尾 `-O`) 判定；延伸義、補充義不算。
- 詞形範圍 (G1-10)：generate、verify、build_data 都用「官方 searchForms＋已核准詞形」比對詞頭；詞性只查命中詞形 (formId) 底下的已核准字義。
  括號詞頭 (例 content(ment)) 的 content 只命中詞形 1 (vt.)，不會因詞形 2 contentment 的 n. 而算詞性相符。
- 詞頭判定 (G1-10)：三處共用 `crosswalk_lib.gsat_key` (GSAT headword 正規化：NFKC、小寫、彎引號及破折號、空白) 及 `plan_links`。
  GSAT 的 key、variants 不參與比對：只有 key 或 variants 命中本站詞條時不對照 (依其他條件排除，例 6,000 以外)。
  verify 及 build_data 依同一判定重算每筆對照 (含層級、候選字義、Howard 決定) 及排除原因，不一致即停止。
- 排除原因：片語 `phrase`、連字號字 `hyphenated`、縮約形式 `contraction`、詞形不同 `inflection` (含不規則詞形，例 sprang→spring；只用來辨認原因)、
  6,000 以外 `not-official`、參考答案 `answer-key`、Howard 決定 `howard-excluded`。
- 跨年度合併為同一個 canonical 原題義的出處，必須對照到相同的詞條及層級。
- 對照＋排除互斥，且合計覆蓋固定快照的全部唯一出處 ID (941)；`source.lexicon.recordIds` 記錄筆數及 ID 雜湊。
- 位置欄位 (G1-11) 只允許 q (題號起迄，須在該大題範圍內)、opt (A～L 或 A～D 範圍)、para (1～9)、passage (A～F)、scope (題組／引言／題幹／題幹及填空)；
  來源為選項必須有選項代號。

## 出處覆核 (content/crosswalk/GSAT_SOURCE_REVIEW.json)

逐筆記錄 key (G1-xx)、id、field (occurrence／pos／where／origin／hold)、from (須與 GSAT 快照相同，快照改變時 generate 停止)、to、
status (applied／pending-howard)、reasonZh、evidence (原卷頁碼、印出的字形)、reviewedBy、reviewedAt；`examSources` 記錄大考中心原卷網址及雜湊。
`hold`：status pending-howard＝待 Howard 決定 (不改資料，只標示 pending，不能核准)；status applied＝Howard 已決定，to 只能是
`keep-headword` (須為只有詞頭相符) 或 `howard-excluded` (須在 Howard 決定紀錄有對應的 drop)，並記 decidedBy＝Howard Chang、decidedAt、decisionZh。

## 字義審查 (G3，content/crosswalk/GSAT_SENSE_REVIEW.json)

- 審查單位＝GSAT canonical 原題義＋本站詞條 (跨年度合併；同一單位的全部出處套用同一判定)。只有詞頭相符的出處不判定字義。
- 來源：ChatGPT G2 逐筆判定 (597 單位，6 個 PART CSV) → 收件核對後 10 列定向複核 (改判 7 列) → Howard 判定 NEED-HOWARD 5 列及 POS-WRONG 1 列。
  每筆記 judgment、senseId (match 才有)、source (chatgpt-g2／chatgpt-rereview／howard)、reasonZh；改判保留原判定 `previous`。
  `basedOn` 記送審版雜湊 (history/2026-12-21 的 G1 核准版)，`inputs` 記每個輸入檔的 sha256 (輸入檔保存在專案檔案，不放 repo)。
- `import-senses` 會拒絕：前 14 欄 (出處、候選字義) 與送審版不同、MATCH 不是候選、NO-MATCH／POS-WRONG 填 senseId、單位重複或缺漏、仍有 NEED-HOWARD。
- `generate` 套用時：每個詞性層對照都必須有判定；未用到的判定、POS-WRONG 留在詞性層 (須先由 Howard 決定 drop 移出) 都會停止。
- verify／build_data 再核對：match 的 sense 是候選字義、no-match 沒有 sense、只有詞頭相符沒有判定、同一 canonical 判定一致、與審查紀錄逐筆相同。

## 核准與承接 (G1-01)

- `approve` 須同時提供抽查項目清單 (`pack` 產生，含 sheetSha256、recordsHash、hashVersion) 及 Howard 的判定。
  拒絕：判定空白、重複、缺漏或多出、題號存在但詞條 ID 錯誤、抽查版本不符、dropped 沒有 Howard 決定紀錄、仍有待決出處。
- 承接舊抽查 (`--base <送審原版>`)：把 Howard 剔除決定加回目前版本重建原版 (`restore_drops`)，雜湊須與抽查表相同；
  其他任何差異 (規則、出處校正) 都列為需要另行複審的變更，不能承接。
- 核准雜湊版本 3 涵蓋：出處 (年度、大題、來源、位置)、原題詞性、層級、候選字義、字義判定 (review、sense)、字義審查摘要、
  待決標記、排除清單及原因、Howard 決定、統計。版本 2 (G1，2026-12-21) 及 1 (2026-12-19) 只供歷史驗證。

## 執行期

- `e._.years`＝出現的學測學年度、`e._.freq`＝出處筆數、`e._.repeated`＝2 個以上學年度、`e._.gsat`＝出處清單。
- 執行期格式 3 的出處列只有數字、代號及 ID `[年度, 大題, 來源, 層級, 紀錄 ID, 題號起, 題號迄, 選項, 段落, 篇別, 範圍, 考題字義]`；
  考題字義＝本站 senseId、`-` (本站未收錄) 或空白 (只有詞頭相符、或未核准字義層)，須為該詞條的已核准字義。格式 2 (11 欄) 仍可讀取。
  出處的 `sense`／`senseReview` 及字義的 `s._.gsatYears` (經確認的學年度) 供學測對照頁 (「考題字義」)、字庫字義旁「學測 年度」標籤及 CSV 使用；
  位置文字由 `js/data.js` 的 `whereText` 產生 (與 `where_text` 相同)。整份驗證通過才套用；任何一列不符 → 整份忽略 (建置中)，字庫照常載入。
- 「歷屆高頻」＝2 個以上學年度；測驗、學習計畫、智慧複習、單字本、錯題本、學習分析都依 `e._.years` 判斷。
- 官方級別 (Level 1～6) 維度不變：`e.ceecLevel`、`sense._.year`、`data.years`。

## 指令

```
python3 tools/gsat_crosswalk.py generate --gsat <gsatvocabulary/lab>     # 產生對照檔 (GSAT 須為對照檔固定的 commit)
python3 tools/gsat_crosswalk.py check --gsat <gsatvocabulary/lab>        # 重新產生並逐位元組比對 (CI：e2e-gsat 工作)
python3 tools/gsat_crosswalk.py verify                                   # 結構、ID 覆蓋、詞性、位置、覆核紀錄、核准雜湊 (CI：Pages 工作)
python3 tools/gsat_crosswalk.py pack --gsat <lab> --out <repo 以外的資料夾>  # Howard 抽查表及 ChatGPT 字義審查包
python3 tools/gsat_crosswalk.py import-senses --base content/crosswalk/history/2026-12-21/gsat-111-115.approved.json \
    --review <G2 PART CSV 資料夾> --rereview <定向複核 CSV> --howard <Howard 判定 JSON>  # 匯入字義審查 (之後 generate)
python3 tools/gsat_crosswalk.py approve --by "Howard Chang" --at <ISO> --items <抽查項目> --spot-check <結果> [--base <送審原版>] [--dry-run]
python3 tools/gsat_crosswalk.py spot --items <抽查項目> --spot-check <結果> [--base <送審原版>] --out <對照檔>   # 只核對抽查能否承接
python3 tools/gsat_crosswalk.py diff --base <舊版對照檔> [--csv <輸出>]    # 兩版逐筆差異 (複審用)
python3 tools/build_data.py && node tools/build_offline.mjs              # 核准後重新建置 data/ 及離線清單
```

測試：`tests/unit/test_gsat_crosswalk.py`、`tests/unit/gsat-crosswalk.test.mjs`、`tests/e2e/gsat-crosswalk.mjs`
(上線狀態以 `tests/fixtures/make_crosswalk_data.py` 在暫存資料夾產生，只供測試)。
