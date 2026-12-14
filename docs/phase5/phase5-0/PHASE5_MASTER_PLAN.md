# Vocabulary 6000 Lab｜Phase 5 總體規劃 (PHASE5_MASTER_PLAN)

**Phase 5：Learning Experience & Adaptive Learning Enhancement**

- 文件狀態：Phase 5.0 盤點規劃版 (2026-12-15 台北時間)，待 ChatGPT 獨立審查及 Howard 確認後啟動 Phase 5.1。
- 不可變基準：**Phase 4 Baseline＝`v0.15.6`／`9a5e142`** (網站程式與資料)；記錄合併後 main＝`5ce2398` (只多 5 個結案紀錄檔)。詳見 `PHASE5_BASELINE.json`。
- 本階段 (5.0) 未修改 main、正式網站、教材、題庫、固定 ID、學習紀錄、版本號，也未授權任何 Derived 題目。

## 1. 文件地圖

| 文件 | 內容 |
|---|---|
| `PHASE5_BASELINE.json` | Phase 4 不可變基準：commit、標籤、部署、數量、hold／等效／修訂／dependsOn、測試結果 |
| `PHASE5_EXISTING_FEATURE_INVENTORY.md／.xlsx` | 41 項既有功能與缺口逐項盤點 (程式位置、資料結構、實作程度、測試、限制、分類) |
| `PHASE5_ARCHITECTURE_AUDIT.md` | 架構、資料流、引擎關係、稽核發現 A-01～A-16 |
| `PHASE5_DERIVED_INVENTORY.json／.xlsx` | 8 題型 58,804 候選題 六級×八題型、略過原因、風險旗標、暫不出題、分批抽樣方案 |
| `PHASE5_DERIVED_QUALITY_PLAN.md` | Derived 程式前置 (G0)、分批審查、門檻、授權與回滾流程 |
| `PHASE5_LEARNING_DATA_COMPATIBILITY.md` | 學習紀錄儲存、備份、Phase 5 擴充原則、相容驗收 |
| `PHASE5_UIUX_AUDIT.md` | 本機建置的 UI／無障礙／效能量測與改善建議 U-01～U-11 |
| `PHASE5_TEST_ACCEPTANCE_PLAN.md` | 測試基準、每個 PR 必跑回歸、各階段新增測試、驗收判定 |
| `PHASE5_ROADMAP.md` | 階段順序、依賴、里程碑、版本與分支建議 |
| `PHASE5_PROGRESS.md` | Phase 5 進度總表 |
| `CLAUDE_PHASE5_1_HANDOFF.md` | 給下一個 Claude 工作階段的 5.1 交接 |

## 2. Phase 4 基準摘要 (已驗證)

| 項目 | 數值 |
|---|---|
| 官方詞條 | 6,012 (L1～L6 各 1,002) |
| 有效教材批次 | 66 (98 檔，被取代 32) |
| 核准字義 | 10,189 (Assessment Hold 139 筆：可出題字義 138＋停用 1) |
| 題庫 | 全庫 11,021＝核准 10,990 (克漏字 3,183、多義字 4,632、熟字僻義 747、介系詞 815、學測模擬 1,613)＋暫緩 31 |
| 學生端題數 | 10,994＝Authored 10,990＋Derived 4 (配對) |
| 覆蓋率 | 10,051/10,051 (100%)＝有核准題 10,036＋變體等效 15 |
| 誘答解析 | 32,970 |
| dependsOn | 35,771 筆，0 過期／缺漏 |
| 版本／部署 | v0.15.6；build `849aa68658d8`；Pages run 49355055837 成功 (2026-12-15 02:23 台北) |
| 測試 | CI：Python 76、node 單元 6、資料／文字／隔離檢查全過；E2E 281 項於 Phase 4 結案時全過 |

## 3. 盤點結論

1. **既有功能**：41 項中 EXISTING 14、ENHANCE 17、PARTIAL 6、NEW 2、DEFERRED 2。字庫、單字卡、FSRS、13 題型介面、錯題本、單字本、計畫、分析、備份、PWA、隔離都已完成且有測試，Phase 5 不重寫。
2. **Derived 8 題型**屬 PARTIAL：介面、判定、組題、執行期重建都已完成，58,804 候選題全部 pending (授權 4)。開放前必須先修 3 個程式問題 (A-01 預設題型 0 題、A-02 輸入題判定與規格不一致、A-03 暫不出題字義仍有 661 候選題)，再依 Howard 既有規則「試行期全檢、每級首次上線至少抽查 5%」分批審查。
3. **適性學習 (5.3～5.5)** 的資料與擴充點都已存在：quizResults／reviewLogs／reviewStates／senseStates／分析快照，以及 `buildQuiz` 的 `senseOrder`／`preferType`／`onlyOrdered`。應在既有引擎上加策略，不新增平行紀錄或第二套演算法。
4. **品質基礎**：學習邏輯 JS 沒有單元測試、E2E 不在 CI (A-08)，需在 5.1 先補。
5. **UI/UX**：無水平溢位與頁面錯誤；淺色模式全頁色彩對比不足 (次要文字 4.33:1)、2 種 critical 無障礙問題、手機測驗入口在「更多」、設定頁過長。

## 4. 各階段規格

### 5.1 Derived 8 種題型品質審查及分批開放 (P0)

| 項目 | 內容 |
|---|---|
| 目標 | 依品質門檻分批授權 Derived 題型，讓學生可使用英翻中、中翻英、拼字、填空、聽音、詞性、配對練習 |
| 既有 (沿用) | F10 題型介面、F13 執行期重建、F15 判定、F16 回饋、`build_derived.mjs`、`authorize_rules.py`、`derived-pinned.json`、`derived-holds.json` |
| 新增／修正 | 5.1a：G0-1 排除 Assessment Hold、G0-2 輸入題判定一致 (answerVariants、lemma／group、16 題說明)、G0-3 預設題型、G0-4 題型開放策略、G0-5 審查包與回填工具、G0-6 report 修正、N05 JS 單元測試。5.1b～f：D1 試行全檢 → D2～D5 分批審查授權 |
| 受影響檔案 | `tools/build_derived.mjs`、`tools/authorize_rules.py`、`tools/verify_runtime.mjs`、`tools/build_data.py`、`js/quiz/derived-ref.js`、`scoring.js`、`answer.js`、`builder.js`、`qsettings.js`、`js/views/quiz.js`、`content/quiz-rules.json`、`content/derived/**`、`tests/unit/*`、`tests/e2e/phase2-quiz.mjs` |
| Howard 決定 | 熟字僻義是否進入 Derived；新題型是否納入混合／計畫；answerVariants 優先；E2E 工作流程 |
| 工作量／風險 | 5.1a 2～3 個工作階段，中風險 (改判定邏輯)；每批次 1 個工作階段＋ChatGPT 審查，風險高 (學生可見內容)，以門檻與回滾控制 |
| 驗收 | 見 `PHASE5_DERIVED_QUALITY_PLAN.md` 第 4、7 節 |

### 5.2 UI/UX 改善 (P1)

| 項目 | 內容 |
|---|---|
| 既有 | F01 首頁、F03 字庫、F09 測驗流程、F21 設定、F27 主題與響應式；品牌色與 2×2 摘要已符合規範 |
| 改善 | U-02 對比與 critical 無障礙；U-03 新使用者首屏；U-04 手機測驗入口；U-05 詞條發音；U-06 設定頁分組；U-07 觸控尺寸；U-09 版本標示 |
| 受影響檔案 | `css/app.css` 等、`js/views/home.js`、`js/nav.js`、`js/views/library.js`、`js/views/settings.js`、`js/site.js` |
| 工作量／風險 | 2～3 個工作階段，中風險 (視覺回歸)；不改資料 |
| 驗收 | axe 無 critical／serious (或列例外)、0 水平溢位、步數目標、截圖對照 |

### 5.3 學習儀表板、統計及弱點分析 (P1)

| 項目 | 內容 |
|---|---|
| 既有 | F01、F17 錯題本、F19 分析 10 分頁、`notebook.js` WEAK_RULE 8 類弱點、`analytics/*` |
| 擴充 | Derived 題型納入題型表現；綜合弱點分數 (讀取熟悉度、FSRS 可提取率、測驗正確率，三者寫入規則不變)；每字義／每題型統計；A-07 歷屆高頻在無對照資料時隱藏或改名 |
| 受影響檔案 | `js/analytics/*`、`js/quiz/notebook.js`、`js/views/home.js`、`js/views/analytics.js`、`js/views/errorbook.js`、`js/mine/smart.js`、`js/planner/insights.js` |
| 工作量／風險 | 2 個工作階段，中風險 (統計正確性)，以單元測試固定案例控制 |

### 5.4 適性測驗及智慧選題 (P1)

| 項目 | 內容 |
|---|---|
| 既有 | F12 組卷引擎、F14 錯題重測／弱點測驗、`buildQuiz` 的 senseOrder／preferType／onlyOrdered |
| 新增 | N02 選題策略模組 (例：`js/quiz/adaptive.js`，只產生 senseOrder／preferType，不另寫組卷)；策略名稱與版本寫入 quizAttempt (選填欄位)；A-04 同字義多題輪替 (bank 快取改為每字義多題，避開最近作答的題目) |
| 受影響檔案 | `js/quiz/bank.js`、`builder.js`、新檔 `adaptive.js`、`js/views/quiz.js`、`qstore.js` (選填欄位) |
| 工作量／風險 | 2～3 個工作階段，中高風險 (選題影響所有測驗)，以 seed 可重現測試與預設策略＝現行行為控制 |

### 5.5 FSRS 複習與個人化學習計畫 (P1／P2)

| 項目 | 內容 |
|---|---|
| 既有 | F23 FSRS-6、F24 考前衝刺、F20 學習計畫 (5 步精靈、FSRS 模擬負擔) |
| 擴充 | 計畫依到期量與弱點自動調整每日任務；複習預測視覺化。**N03 測驗結果連動 FSRS 維持 DEFERRED，需 Howard 先決定**；不換演算法、不改 PARAMS 除非 Howard 核准 |
| 受影響檔案 | `js/planner/*`、`js/srs/*` (只讀為主)、`js/views/planner*.js`、`js/views/review.js` |
| 工作量／風險 | 2 個工作階段；若涉及 quizToEvent 則為高風險 (影響既有排程) |

### 5.6 學測衝刺及專項訓練 (P2)

| 項目 | 內容 |
|---|---|
| 既有 | F24 考前衝刺、F29 學測對照頁、F11 學測模擬 1,613 題、熟字僻義 747 題、多義字 4,632 題、介系詞 815 題 |
| 擴充 | 專項訓練入口 (以題型與字義屬性組卷，沿用 buildQuiz)；N04 歷屆學測對照資料 DEFERRED (需 Howard 授權資料來源；gsatvocabulary 只可唯讀參考) |
| 工作量／風險 | 1～2 個工作階段，低～中風險 |

### 5.7 PWA、效能、無障礙及學生回饋 (P1／P2)

| 項目 | 內容 |
|---|---|
| 既有 | F26 PWA／SW、F28 隔離、F32 回饋 (feedbackUrl 空、quizReports 預留) |
| 擴充 | U-10 首次載入請求數；U-11 回饋入口與題目回報 (本機記錄可匯出，不送伺服器)；剩餘無障礙；A-10 文件更新 (STORAGE.md、缺少的 3 份文件) |
| 工作量／風險 | 1～2 個工作階段，中風險 (SW 更新流程) |

### 5.8 整合測試、部署驗收及 Phase 5 結案 (P0)

全部回歸、學習紀錄相容、正式網站實機驗收 (Howard)、結案報告與 ChatGPT 審查包，判定 COMPLETED & DEPLOYED。

## 5. 模組依賴與順序

```
5.0 盤點 (本文件) → ChatGPT 審查 → Howard 確認
   └ 5.1a 程式前置 G0＋JS 單元測試 (N05)
        ├ 5.1b～f Derived 分批審查授權 (D1→D2→D3→D4→D5，可與下列平行)
        ├ 5.2 UI/UX (U-01 已在 5.1a；其餘獨立)
        └ 5.3 儀表板／弱點 (需 5.1 至少一批上線，才能驗證 Derived 題型統計)
              └ 5.4 適性選題 (使用 5.3 的弱點分數與題型表現)
                    ├ 5.5 FSRS／個人計畫
                    └ 5.6 學測專項
   5.7 可在 5.2 之後任一時間；5.8 最後
```

## 6. 優先順序總表

| 優先 | 項目 |
|---|---|
| P0 | A-01 預設題型、A-02 輸入題判定、A-03 Assessment Hold 排除、N05 JS 單元測試、Derived D1 試行全檢、U-02 critical 無障礙 (button-name、label)、5.8 結案 |
| P1 | Derived D2～D5、A-04 同字義多題、A-05／A-06 政策實作、A-07 高頻標示、5.2 主要改善、5.3、5.4、回饋入口、E2E 自動化 |
| P2 | 5.6 專項與對照資料、U-07 觸控細節、U-10 效能、A-09 report、A-10 文件、版本標示 |

## 7. PR、部署與回滾策略

- 每個子階段 (5.1a、每個 Derived 批次、5.2、5.3…) 各自獨立分支與 PR；PR 只檢查不部署；**未經 Howard 確認不合併**；不提前執行未授權的後續階段。
- 版本號建議 (實際以 Howard 確認為準)：程式變更升 minor (例：5.1a → v0.16.0)，Derived 批次授權 (只有資料變更) 升 patch (v0.16.1、v0.16.2…)；`js/site.js`、`build_data.py DATA_VERSION`、`data/changelog.json` 同步。
- 部署：合併 → Pages workflow (build 約 22 分鐘，上限 35 分鐘) → 以 Actions run、deployments API 與 build 編號確認 → Howard 正式網站驗收。
- 回滾：revert PR 重新部署；資料只做選填擴充，回滾不需遷移；Derived 以 `authorize_rules.py --revoke／--exclude` 撤銷。每個 PR 說明須列出回滾步驟。

## 8. 待 Howard 決定事項 (於對應階段以決策卡提出，不在 5.0 決定)

| 編號 | 事項 | 階段 | 建議 |
|---|---|---|---|
| H-1 | 熟字僻義字義是否進入 Derived (3,479 題) | 5.1 | 先全部排除，以 Authored 熟字僻義題測驗 |
| H-2 | 新開放 Derived 題型是否納入混合測驗／學習計畫 | 5.1 | 先只在自我測驗開放，觀察一輪後納入 |
| H-3 | 輸入題英美拼法以題目規格或全域設定為準 | 5.1 | 題目規格優先 |
| H-4 | 新增 E2E 工作流程 (不影響部署時間上限) | 5.1 | 新增獨立 e2e.yml |
| H-5 | 手機底部導覽是否調整 (測驗入口) | 5.2 | 首頁捷徑＋保留 6 鍵 |
| H-6 | 測驗結果是否影響 FSRS 排程 (quizToEvent) | 5.5 | 維持不影響，除非有明確教學需求 |
| H-7 | 歷屆學測對照資料來源與授權 | 5.6 | 另案規格 |
| H-8 | 學生回饋管道 (外部表單網址或只做本機匯出) | 5.7 | 由 Howard 提供表單網址 |

## 9. 分工

- ChatGPT：Derived 候選題逐題審查與判定理由、規則改進建議、英文內容修訂 (若需要)、本 Phase 5.0 交付的獨立審查。
- Claude：程式、資料整合、審查包產生與回填、統計、測試、建置、PR、部署確認；不自行大量生成英文教材或題目。
- Howard：規則與政策決定、授權範圍、PR 合併、正式網站驗收。
