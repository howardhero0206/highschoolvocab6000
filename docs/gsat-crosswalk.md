# 歷屆學測對照 (GSAT 111～115) 維護說明

Howard 2026-12-19 決定方案 A (兩段上線) 及 X-2～X-7。本文件說明資料流程、核准方式及工具。

核准紀錄：Howard 2026-12-19 (臺北) 抽查 58 筆，55 筆通過；bound、ground (grind／bind 的過去分詞) 及 content→content(ment) 3 筆決定不對照 (`content/crosswalk/HOWARD_GSAT_CROSSWALK_OVERRIDES.json`)。詞頭／詞性層 646 筆、本站 580 詞條核准上線 (`content/crosswalk/HOWARD_GSAT_CROSSWALK_APPROVAL.json`)。字義層待 ChatGPT 判定 (G2) 及 Howard 抽查 (G3)。

## 資料流程

```
gsatvocabulary (唯讀，固定 commit)          本站 data/ (官方詞表＋已核准字義)
        └──────────── tools/gsat_crosswalk.py generate ────────────┘
                                   │
            content/crosswalk/gsat-111-115.json (對照檔，逐位元組可重現)
                                   │  ＋ HOWARD_GSAT_CROSSWALK_OVERRIDES.json (Howard 抽查決定不對照的出處，選用)
                                   │  ＋ HOWARD_GSAT_CROSSWALK_APPROVAL.json (Howard 抽查核准，內容雜湊鎖定)
                                   ▼
            tools/build_data.py → data/gsat/crosswalk.json (只有核准層級；離線核心快取)
```

- 沒有核准紀錄：不輸出執行期檔案，學生端顯示「建置中」，各處「歷屆高頻」沒有詞條。
- 有核准紀錄但對照內容已改變 (雜湊不符)：建置停止，須重新抽查核准。
- 只引用 GSAT 的 ID、年度、大題及題號位置；不複製 GSAT 的中文字義或例句。

## 三層對照 (規則 1.0.0)

| 層 | 判定 | 本版 |
|---|---|---|
| headword | GSAT 詞頭正規化後與官方 forms 完全相同 (不做詞形還原) | 上線 (Howard 抽查後) |
| pos | 再加上原題義詞性與本站已核准字義詞性有交集 (vt／vi 歸為 v) | 上線 (Howard 抽查後) |
| sense | ChatGPT 逐筆判定＋Howard 抽查核准 | G2～G3 |

- 只以原題義 (GSAT senseId 結尾 `-O`) 判定出現；延伸義、補充義不算。
- 選項字詞 (含誘答選項) 算出現，只標示來源 (選項／題幹及文章)，不標正答。
- 片語、句型、慣用語、縮寫、6,000 以外的單字、只有詞形不同的字 (concerned→concern) 不納入，記錄在 `excluded`。
- 跨年度合併為同一個 canonical 原題義的出處，必須對照到相同的詞條及層級。

## 執行期

- `e._.years`＝出現的學測學年度、`e._.freq`＝出處筆數、`e._.repeated`＝2 個以上學年度、`e._.gsat`＝出處清單。
- 「歷屆高頻」＝2 個以上學年度；測驗、學習計畫、智慧複習、單字本、錯題本、學習分析都依 `e._.years` 判斷。
- 官方級別 (Level 1～6) 維度不變：`e.ceecLevel`、`sense._.year`、`data.years`。

## 指令

```
python3 tools/gsat_crosswalk.py generate --gsat <gsatvocabulary/lab>     # 產生對照檔 (GSAT 須為對照檔固定的 commit)
python3 tools/gsat_crosswalk.py check --gsat <gsatvocabulary/lab>        # 重新產生並逐位元組比對 (CI：e2e-gsat 工作)
python3 tools/gsat_crosswalk.py verify                                   # 結構、ID、詞性、核准雜湊 (CI：Pages 工作)
python3 tools/gsat_crosswalk.py pack --gsat <lab> --out <repo 以外的資料夾>  # Howard 抽查表及 ChatGPT 字義審查包
python3 tools/gsat_crosswalk.py approve --by "Howard Chang" --at <ISO> --spot-check <結果 JSON>   # 依 Howard 指示寫入核准
python3 tools/build_data.py && node tools/build_offline.mjs              # 核准後重新建置 data/ 及離線清單
```

測試：`tests/unit/test_gsat_crosswalk.py`、`tests/unit/gsat-crosswalk.test.mjs`、`tests/e2e/gsat-crosswalk.mjs`
(上線狀態以 `tests/fixtures/make_crosswalk_data.py` 在暫存資料夾產生，只供測試)。
