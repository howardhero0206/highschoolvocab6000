# Vocabulary 6000 Lab｜Phase 5 學習紀錄與資料相容性 (PHASE5_LEARNING_DATA_COMPATIBILITY)

- 基準：`v0.15.6` 網站程式 (main `5ce2398`)。依 `js/store.js`、`js/reviewlog.js`、`js/srs/*`、`js/quiz/qstore.js`、`js/planner/pstore.js`、`js/analytics/astore.js`、`js/mine/mstore.js`、`js/backup.js` 原始碼整理。
- 結論：Phase 5 所需的學習資料 (熟悉度、作答、FSRS、測驗結果、錯題、單字本、計畫、分析快照) 都已存在且以固定 senseId／entryId 為鍵。**Phase 5 應沿用現有資料表與欄位，以「新增選填欄位／新增 meta 鍵」方式擴充，不升級 IndexedDB 版本、不改既有欄位意義、不新增平行的學習紀錄。**

## 1. 儲存位置總表

### 1.1 IndexedDB `vocab6000-lab` (DB_VERSION 1)

| 資料表 | 主鍵／索引 | 內容 | 寫入者 | 備份 |
|---|---|---|---|---|
| entryStates | id (entryId) | 詞條收藏 fav、favAt、updatedAt | 字庫、單字卡 | entries |
| senseStates | id (senseId)；index entryId | 主觀熟悉度 level 0～4、fav、firstStudiedAt、lastStudiedAt、updatedAt | 字庫、單字卡、智慧複習、測驗結果頁 (學生手動) | senses |
| reviewLogs | logId (自動)；index senseId、at | 正式評價事件：單字卡 (v1：again／hard／good／mastered) 與智慧複習 (v2：again／hard／good／easy、queue) | 單字卡、智慧複習 | reviewLogs |
| reviewStates | senseId；index due | FSRS 狀態 (由 reviewLogs 重播)：mem (FSRS 記憶狀態)、due、status、intervalDays、reviews、successes、failures、lapses、streak、lastRating、seeded、peakS、relapsed、basis、algo、paramsId | 智慧複習 (重建) | srs.states |
| quizResults | resultId＝attemptId-題號[-組]；index at | 每題 (配對每組) 一筆：questionId、type、senseId、entryId、outcome、answer、correctAnswer、chosenSenseId、verdict、autoReason、mode、quizMode、elapsedMs、source | 測驗交卷 (單一交易) | quiz.results |
| studyPlans | id | 學習計畫 | 學習計畫 | planner.plans |
| wordLists | id | 自訂單字本 | 我的單字本 | mine |
| meta | key | quizAttempt:<id> (含題目快照)、quizDraft、quizNotes (錯題原因 11 類、筆記、已改善、隱藏)、quizLists、quizBanks (教師題庫)、quizReviews、quizReports (預留未用)、quizResultsCache、planDay:*、analyticsDay:*、mineNotes、mineTags、safetyBackup 等 | 各模組 | 各模組區段 |

### 1.2 localStorage (前綴 `vocab6000Lab.`)

設定與輕量狀態：`settings.v1`、`ui.v1`、`guide.v1`、`lastView.v1`、`voice.v1`、`pwa.v1`、`tools.v1`、`flashcards.v1`、`flashcards.session.v1`、`srs.settings.v1`、`srs.session.v1`、`srs.sprint.v1`、`quiz.settings.v1`、`quiz.draft.v1`、`quiz.handoff.v1`、`quiz.tab.v1`、`planner.v1`、`analytics.v1`、`analytics.settings.v1`、`mine.v1`、`backupMeta.v1`、`progressBackup.v1` 及 3 個 migration 旗標。IndexedDB 無法使用時的備援：`reviewLogs.v1` (最近 3,000 筆)、`srs.states.v1`、`quiz.data.v1`。

### 1.3 其他

- Cache Storage：`vocab6000-lab-*` 前綴 (核心＋分級)；Service Worker scope `/highschoolvocab6000/`；manifest id 獨立。
- BroadcastChannel：`vocab6000-lab*`，跨分頁同步。
- 全部命名集中在 `js/namespace.js` (NS)，`tools/check-isolation.mjs` 在 CI 檢查 93 個檔案不得出現 GSAT 命名空間。

## 2. 三種學習訊號 (分開管理，Phase 5 必須維持)

| 訊號 | 來源 | 用途 | 規則 |
|---|---|---|---|
| 主觀熟悉度 | senseStates.level (0～4)，詞條＝字義最低值 | 字庫篩選、進度、範圍 | 只有學生操作 (單字卡、手動標記、智慧複習建議) 會改 |
| 記憶排程 | reviewLogs → reviewStates (FSRS-6) | 今日複習、到期、遺忘預測 | 只有智慧複習正式評價與符合 SEED_RULES 的單字卡紀錄進入排程 |
| 測驗表現 | quizResults | 錯題本、弱點清單、題型表現、分析、計畫 | `SCHEDULE_FROM_QUIZ = false`：測驗不寫熟悉度、不改 FSRS (Howard 規則) |

Phase 5.3～5.5 可以「讀取」三者做綜合判斷 (例如弱點分數、適性選題)，但寫入規則不變；若要讓測驗影響 FSRS (N03，quizToEvent 已預留)，必須先由 Howard 決定。

## 3. 備份格式

- `format: vocab6000-lab/progress`、`formatVersion 6`，可匯入 1～6 版；較新版本拒絕匯入並提示更新網站。
- 區段：entries、senses、reviewLogs、srs、quiz、quizSettings、planner、analytics、mine、prefs (語音)、settings、counts、dataset、idScheme `ceec108-v1`、integrity (SHA-256)。
- 匯入：預覽 → 合併 (以 logId／resultId／attemptId 去重；熟悉度以 updatedAt 較新者為準) 或覆蓋；匯入前自動保存 safetyBackup；拒絕 GSAT Vocabulary Lab 備份 (format／site 不同)；50 MB 上限。
- 文件：`docs/BACKUP-FORMAT.md` (正確)；`docs/STORAGE.md` 第 1～4 節仍是 GSAT ID 範例，需在 Phase 5 更新 (A-10)。

## 4. Phase 5 各階段的資料使用方式

| 階段 | 讀取 | 新增 (選填、向下相容) | 不可做 |
|---|---|---|---|
| 5.1 Derived 開放 | quizResults.type／questionId | 無新欄位；撤銷授權後舊紀錄照常顯示 (以快照與 senseId) | 改 resultId 或 questionId 規則 |
| 5.2 UI/UX | settings.v1、ui.v1 | 新的介面偏好鍵放在 ui.v1 或 settings.v1 (加預設值) | 刪除既有設定鍵 |
| 5.3 儀表板／弱點 | senseStates、reviewStates、quizResults、quizNotes、analyticsDay:* | 新統計一律即時計算或寫入 analyticsDay 新欄位 (舊快照缺欄位時視為未知) | 寫死數字；新增第二份作答紀錄 |
| 5.4 適性測驗 | 同上＋題型表現 | quizAttempt 增加選填 `strategy` (選題策略與版本)，供回溯 | 改既有 attempt／result 欄位意義 |
| 5.5 FSRS／個人計畫 | reviewLogs、reviewStates、studyPlans | 計畫新欄位選填；若 Howard 核准 quizToEvent，以新的 log source (例如 `quiz`) 寫入 reviewLogs，並改 PARAMS_ID 或 basis 以便重播 | 未經決定讓測驗改排程；換掉 FSRS 演算法 |
| 5.6 學測專項 | 同 5.3 | 專項練習紀錄沿用 quizResults (quizMode 新值) | 新資料表 |
| 5.7 回饋 | — | 啟用 meta quizReports (已預留，格式先寫入規格) | 送出到外部伺服器 (不得有後端／追蹤) |

## 5. 格式版本與遷移原則

1. 不升級 `DB_VERSION`：目前所有新需求都能用既有資料表＋meta 鍵完成。若未來真的需要新資料表，必須同一次提供 `onupgradeneeded` 遷移、備份往返測試、舊版網站開啟新資料的降級測試。
2. 備份 `formatVersion`：只有新增「需要被備份的新區段」時才升到 7；匯入端繼續接受 1～6 版。新欄位皆為選填，舊版網站匯入新版備份會因版本較新被拒 (既有行為，安全)。
3. 每個模組的 clean* 函式 (cleanResult、cleanAttempt、cleanSense…) 是輸入防線：新增欄位要同時更新 clean 函式、export／parse 函式與單元測試，否則匯入時會被丟棄。
4. 固定 ID：entryId、senseId、exampleId、questionId、resultId、attemptId、logId 規則不得改變；停用字義 (retired) 的紀錄保留不刪 (`tests/e2e/retired-sense.mjs` 已覆蓋)。

## 6. 相容性驗收與回滾 (每個 Phase 5 PR 都要做)

| 檢查 | 方法 |
|---|---|
| 舊資料升級 | 以 v0.15.6 建立含全部區段的學習資料 (熟悉度、單字卡、智慧複習、測驗含 13 題型、錯題筆記、單字本、計畫、分析快照)，升級到新版後逐項比對數量與內容 (延伸 `tests/e2e/phase3.mjs` 升級測試、`scenarios.mjs`) |
| 備份往返 | 新版匯出 → 新版匯入 (合併、覆蓋) 結果一致；v0.15.6 匯出的備份可匯入新版；SHA-256 驗證通過 |
| 降級 | 新版寫入資料後切回 v0.15.6 (Pages 回滾情境)，網站可開啟、既有資料可讀，新欄位被忽略而非造成錯誤 |
| 隔離 | `check-isolation.mjs` (CI)＋`tests/e2e/isolation.mjs` (同 origin 兩站互不讀寫) |
| 多分頁 | 兩個分頁同時操作測驗／複習不重複寫入 (`phase3.mjs` 既有) |
| 回滾 | 以 Pages 重新部署上一版 (revert PR)；因資料只做選填擴充，回滾不需要資料遷移；回滾前建議學生不必任何操作 |
