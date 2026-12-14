# Vocabulary 6000 Lab｜Phase 5 測試與驗收計畫 (PHASE5_TEST_ACCEPTANCE_PLAN)

## 1. 現有測試基準 (v0.15.6)

| 類別 | 檔案 | 規模 | 在 CI | 最近結果 |
|---|---|---|---|---|
| 資料建置檢查 | `build_data.py --check`、`build_derived.mjs --check`、`build_offline.mjs --check` | 10,994 題執行期逐題重建、58,804 候選題重產、sw manifest | 是 | CI run 49355055837 通過；本機 2026-12-14 重跑通過 |
| 文字規範 | `tests/check-ui-text.mjs` | 100 檔 (妳、半形括號) | 是 | 通過 |
| 隔離 | `tests/check-isolation.mjs` | 93 檔 | 是 | 通過 |
| JS 單元 | `tests/unit/ids-namespace.test.mjs` | 6 項 | 是 | 通過 |
| Python 單元 | `test_phase2.py`、`test_phase21.py`、`test_pilot100.py`、`test_tools.py` | 76 項 (CI 約 18 分鐘) | 是 | 通過 (CI 1,090 秒) |
| 批次匯入 | `tests/batch/test_import_batch.py` | 11 組 | 否 | Phase 3 通過 |
| E2E | `phase2-quiz.mjs` (13 題型 98 項)、`phase3.mjs` (升級／離線／原子更新／多分頁 32 項)、`scenarios.mjs` (64 項)、`retired-sense.mjs` (58 項)、`isolation.mjs` (29 項，需 GSAT lab 唯讀複本) | 281 項 | **否** | Phase 4 結案時全過 (v0.15.6) |
| 效能 | `tests/perf/perf.mjs`、`run_matrix.sh` | 模擬大量紀錄 | 否 | Phase 3 基準 |
| 結案稽核 | Phase 4 `audit_final.py`、`closure_checks.py` (本包 `scripts/`) | 全庫統計 | 否 | 本次重跑通過 (第 2 節) |

**缺口 (A-08)**：學習邏輯 JS 模組沒有單元測試 (srs/model、srs/engine、quiz/builder、quiz/answer、quiz/scoring、quiz/notebook、planner/calc、analytics/metrics)；E2E 不在 CI，靠每次手動執行。

## 2. Phase 5.0 本次實際執行的驗證

| 檢查 | 結果 |
|---|---|
| PR #28 合併狀態、標籤 v0.15.6 → 9a5e142、無開啟中 PR | 通過 |
| 9a5e142..5ce2398 只差 5 個結案紀錄檔；網站程式與資料 tree 相同 | 通過 |
| Pages run 49355055837 build＋deploy 成功，build `849aa68658d8`＝本機 | 通過 |
| `build_data --check` (6,012 詞條／10,189 字義／10,994 題)、`build_derived --check`、`build_offline --check`、`check-ui-text`、`check-isolation`、node 單元 6 項、`build_site` | 全部通過 |
| `audit_final.py`：66 有效批次、固定 ID 無重複、11,021 題 (核准 10,990＋暫緩 31)、覆蓋 10,051/10,051 (題目 10,036＋等效 15)、誘答解析 32,970 | 通過 |
| `closure_checks.py` (以 9a5e142 為基準)：執行期數量、hold 不入執行期、數量對帳、612 筆處置、等效與 hold、revision／dependsOn (35,771 筆 0 過期) | 通過 (「既有 149 題 revision 增加」一項因比較基準即標籤本身而不適用，屬預期) |
| Python 單元與 E2E | 本次未重跑：網站程式自 v0.15.6 無任何變更，CI 已於合併後執行 Python 76 項通過 |

## 3. Phase 5 每個 PR 的固定回歸 (必跑)

1. CI 全部 (資料檢查、文字、隔離、JS 單元、Python 單元、build_site)。
2. 本機 E2E 全套：`phase2-quiz`、`phase3`、`scenarios`、`retired-sense`、`isolation` (以 `--site <build_site 產物>` 測部署產物)。
3. 學習紀錄相容性 (見 `PHASE5_LEARNING_DATA_COMPATIBILITY.md` 第 6 節)：舊資料升級、備份往返、降級、隔離、多分頁。
4. UI 量測腳本 `ui_audit.mjs`：11 頁×桌面／手機×淺色／深色 0 水平溢位、0 頁面錯誤、axe 不得新增 critical／serious。
5. 資料數字對帳：詞條 6,012、核准字義 10,189、學生端題數 = 上一版 ± 本 PR 宣告的變更。

## 4. 各階段新增測試

| 階段 | 新增測試 | 驗收條件 |
|---|---|---|
| 5.1 起 (N05) | `tests/unit/*.test.mjs`：answer／scoring (英美拼法、answerVariants、lemma／group、同音、連字號)、builder (配額、每字義一題、dedupeGroup、答案位置、seed 可重現)、notebook (WEAK_RULE)、srs/model (重播決定性)、derived-ref (toRuntime 欄位) | 每個被修改的模組先有測試再修改；全部進 CI (`node --test` 秒級，不影響 35 分鐘上限) |
| 5.1 | 授權工具測試：Assessment Hold 字義不可授權、`--revoke` 後執行期移除、pinned 題失效規則；E2E：新使用者預設題型可開始、各新開放題型作答與回饋、撤銷授權後舊紀錄顯示 | Derived 開放的每個級別×題型都有至少 1 題 E2E 作答 |
| 5.2 | 視覺回歸截圖 (同腳本固定視窗)、axe、觸控尺寸、導覽步數 | 第 4 節 UI 量測不退步；手機摘要 2×2 不變 |
| 5.3 | 統計模組單元測試 (以固定假資料計算弱點分數、題型正確率)；E2E：儀表板數字與資料庫一致 | 所有數字動態，與 `scenarios.mjs` 交叉比對 |
| 5.4 | 適性選題單元測試 (同 seed 同結果、策略版本寫入 attempt、不出暫緩／未授權題、範圍邊界) | 選題分布符合規格 (統計檢定或固定案例) |
| 5.5 | FSRS 重播相容 (舊 reviewLogs 重播結果不變)；若核准 quizToEvent，新 source 的重播與匯入合併測試 | 既有學生 reviewStates 升級前後一致 (除非 Howard 核准改變) |
| 5.6 | 專項測驗組卷與紀錄 | 同 5.4 |
| 5.7 | 慢速網路效能 (Playwright 節流)、PWA 更新、離線、題目回報匯出 | 效能不低於基準；離線流程 `phase3.mjs` 全過 |
| 5.8 | 全部回歸＋正式網站實機驗收清單 (Howard) | 結案判定 |

## 5. E2E 納入自動化的建議

E2E 全套在單核心環境需數十分鐘，直接放進 Pages build job 會逼近 35 分鐘上限。建議 5.1 新增獨立的 `e2e.yml` (PR 觸發、可平行、不阻擋部署 job 的時間上限)，或先以每次 PR 手動執行並附結果。是否新增工作流程屬程式架構調整，於 5.1 PR 中提出由 Howard 確認。

## 6. 驗收判定

- 每個子階段：CI 通過＋本機回歸全過＋相容性檢查通過＋Howard 確認 PR → 合併部署 → Actions／產物雜湊確認 → Howard 正式網站驗收。
- Phase 5 結案 (5.8)：所有子階段驗收紀錄齊全、學生資料相容性全過、正式網站實機驗收通過，才標記 COMPLETED & DEPLOYED。
