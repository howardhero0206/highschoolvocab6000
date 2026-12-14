# Claude 交接：Phase 5.1 (Derived 題型品質審查及分批開放)

> 給下一個執行 Phase 5.1 的 Claude 工作階段。**只有在 Howard 明確授權啟動 Phase 5.1 後才可開始**；5.0 的 ChatGPT 審查意見若要求修正規劃，先修正再動程式。

## 1. 起點

- Repo：`howardhero0206/highschoolvocab6000`，main `5ce2398` (Phase 4 結案紀錄)；網站程式＝`v0.15.6`／`9a5e142`。
- Phase 5.0 文件：`docs/phase5/phase5-0/` (工作分支 `claude/project-thread-qmqrgc`，未合併 main) 及 `/mnt/project-files/phase5/phase5-0/`。
- 參考 repo `gsatvocabulary`：只可唯讀，絕不修改或推送。

## 2. 先讀

1. `PHASE5_MASTER_PLAN.md` (第 4.1 節 5.1 規格、第 8 節待決定事項)
2. `PHASE5_DERIVED_QUALITY_PLAN.md` (G0 前置、分批、門檻)
3. `PHASE5_ARCHITECTURE_AUDIT.md` (A-01～A-03、A-08、A-09)
4. 程式：`tools/build_derived.mjs`、`tools/authorize_rules.py`、`tools/verify_runtime.mjs`、`js/quiz/derived-ref.js`、`js/quiz/scoring.js`、`js/quiz/answer.js`、`js/quiz/builder.js`、`js/quiz/bank.js`、`content/quiz-rules.json`、`content/review/assessment_holds_index.json` (鍵為 `senses`)

## 3. 5.1a 建議工作順序 (單一 PR，不授權任何題目)

1. 新增 JS 單元測試 (`tests/unit/*.test.mjs`，node --test)：answer／scoring、builder、derived-ref toRuntime。先固定現行行為。
2. G0-1：`build_derived.mjs` 排除 Assessment Hold 字義 (預期候選題 58,804 → 58,143，各題型減少數見 `PHASE5_DERIVED_INVENTORY.json` `assessmentHoldCandidateIds`)；`authorize_rules.py` 拒絕這些題目；Python 測試。
3. G0-2：執行期帶 answerVariants (題目規格優先於全域英美拼法，待 H-3 確認)、Derived 補 lemma／group；修 16 題「字母數提示」說明；`verify_runtime.mjs` 比對新欄位。
4. G0-3：測驗預設題型改為範圍內已開放題型 (`builder.js defaultConfig`、`qsettings.js`)；E2E 驗證新使用者可直接開始。
5. G0-4：題型開放策略 (自我測驗／混合／計畫分開)，預設新題型不進混合 (待 H-2)。
6. G0-5：審查包匯出與決定回填工具 (固定種子分層抽樣)。
7. G0-6：`--report` 大型 JSON 改串流或分檔。
8. 版本 v0.16.0 (建議) 三處同步、`node tools/build_offline.mjs`、CI＋E2E 全套、PR assign Howard。

H-1～H-4 用決策卡在 5.1 開始時一次提出，等待期間先做不受影響的 1、2、6、7。

## 4. 指令與時間 (本環境實測)

| 指令 | 時間／備註 |
|---|---|
| `python3 tools/build_data.py --check` | 約 76 秒 |
| `node tools/build_derived.mjs --check` | 約 1～2 分鐘；`--report <dir>` 目前 JSON 會失敗 (CSV 正常) |
| `node tools/build_offline.mjs --check` | 秒級；**改任何 js 後必須執行 `node tools/build_offline.mjs`**，否則 SW 安裝雜湊不符 |
| `node tests/check-ui-text.mjs`、`node tests/check-isolation.mjs`、`node --test tests/unit/*.test.mjs` | 秒級 |
| `python3 -m unittest discover -s tests/unit -p 'test_*.py'` (76 項) | 本環境單核心 20～30 分鐘以上；CI 約 18 分鐘 |
| `node tools/build_site.mjs --out <dir>` | 產生部署白名單產物；`tests/serve.mjs --port 8799 --root <dir>` 本機伺服 |
| E2E | `node tests/e2e/<name>.mjs` (Playwright 已預裝，用 `createRequire` 載入)；`isolation.mjs` 需 `/tmp/gsat-src/lab` 唯讀複本 |
| `scripts/ui_audit.mjs` (本包) | 11 頁×裝置×主題量測＋axe (axe-core 需另裝在暫存目錄) |

## 5. 已知陷阱

- `authorize_rules.py --by` 只接受 "Howard Chang"，且只能在 Howard 明確核准後執行；`--levels/--rules` 會鎖定當下全部候選題雜湊，G0 改變候選題後才可授權。
- `validate_content.py questions` 要帶全部 66 個現行批次＋`--allow-mixed-level`，否則 QB-L?-003 會報跨級 dependency 假錯誤。
- 改 Pilot (QB-L?-000) 題目會打破 Phase 2 授權鏈測試 (釘雜湊)；Phase 5.1 不應改 Authored 題目。
- L6 兩題已授權配對只靠 `derived-pinned.json` 保留，任何相關字義修訂都會使其失效。
- CI build job 上限 35 分鐘 (目前約 22 分鐘)；不要把 E2E 直接加進 build job。
- 本環境無法連到 github.io；部署確認用 Actions run、deployments API、job log 中的 build 編號。標籤／Release 無法由本環境建立，需提供 Howard 預填的 releases/new 網址。
- 學生介面用「妳」、半形括號；所有統計動態計算；手機測驗摘要 2×2 不可改。
- 測驗結果不寫熟悉度與 FSRS (`SCHEDULE_FROM_QUIZ = false`)，5.1 不得改變。

## 6. 完成條件 (5.1a)

- 候選題排除暫不出題字義、輸入題判定與規格一致、新使用者可直接測驗、審查包工具可重現。
- CI＋本機回歸＋學習紀錄相容性全過；學生端題數不變 (10,994，5.1a 不授權新題)。
- PR 待 Howard 確認；合併後再開始 D1 審查包。
