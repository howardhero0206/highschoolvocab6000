# 學習紀錄備份格式（`vocab6000-lab/progress`）

> **Vocabulary 6000 Lab 的兩站隔離 (Phase 1)**
> 本站與 GSAT Vocabulary Lab 同在 `howardhero0206.github.io` 網域 (同源)，所有識別名稱都分開，集中定義在 `js/namespace.js`：
>
> | 項目 | Vocabulary 6000 Lab | GSAT Vocabulary Lab (唯讀參考) |
> |---|---|---|
> | IndexedDB | `vocab6000-lab` | `gsat-vocabulary-lab` |
> | localStorage 前綴 | `vocab6000Lab.` | `gsatVocabLab.` |
> | BroadcastChannel | `vocab6000-lab*` | `gsat-vocabulary-lab*` |
> | Cache Storage 前綴 | `vocab6000-lab-` | `gsat-vocab-lab-` |
> | Service Worker scope | `/highschoolvocab6000/` | `/gsatvocabulary/lab/` |
> | manifest id | `/highschoolvocab6000/` | `./` (即 `/gsatvocabulary/lab/`) |
> | 備份 format | `vocab6000-lab/progress` | `gsat-vocabulary-lab/progress` |
>
> 規則：不得使用 `localStorage.clear()`、`sessionStorage.clear()`、`indexedDB.deleteDatabase()` 刪除他站資料、未篩選前綴的 `caches.delete()`，或 unregister 其他 scope 的 Service Worker。`tests/check-isolation.mjs` 會檢查程式碼。瀏覽器的儲存配額 (`navigator.storage.estimate()`) 以整個網域計算，兩站共用。

> 備份 `formatVersion` 維持 6 (與 GSAT Vocabulary Lab v8.2.2 的學習紀錄引擎相同)，但 `format` 改為 `vocab6000-lab/progress`，且字義 ID 為 `CEEC108-L{n}-{NNNN}-S{NNN}`。匯入時若 format 是 `gsat-vocabulary-lab/progress` 會直接拒絕並說明原因，不會嘗試轉換；其他格式一律拒絕。

本網站的學習紀錄只存在學生自己的瀏覽器。「匯出備份」產生一個 JSON 檔，可在其他裝置或清除資料後「匯入還原」。
本文件說明 v8.0.0 的備份格式 **formatVersion 6**，以及與舊版備份的相容規則。

## 1. 產生方式

- 只在學生按下「匯出備份」（個人設定 → 資料與隱私、學習工具 → 匯出）時產生，下載到本機，**不會傳送到任何伺服器**。
- 檔名：`vocab6000-lab-backup-YYYYMMDD-HHmm.json`（不含姓名或任何識別資料）。
- 備份不包含字庫本身，只包含紀錄與參照（詞條 ID、字義 ID）。
- Service Worker 不會快取備份檔（備份是瀏覽器下載，不經過網路請求）。

## 2. 欄位

| 欄位 | 版本 | 說明 |
|---|---|---|
| `format` | 1 | 固定 `vocab6000-lab/progress`；不是這個值就拒絕。 |
| `formatVersion` | 1 | 目前 `6`。 |
| `exportedAt` | 1 | 匯出時間（ISO 8601）。 |
| `app` | 6 | `{ name: "Vocabulary 6000 Lab", version: "8.0.0", phase: 8 }`。 |
| `dataset` | 1 | 字庫版本（`dataVersion`、`schemaVersion`、`builtAt`）。匯入時若與目前字庫不同會提示，但仍可匯入（ID 永久穩定）。 |
| `settings` | 1 | 顯示設定（主題、字級、顯示欄位、`showNotes`、`motion`、`homeTools`、Phase 5.2 的 `homeDetails` 等）。匯入時可勾選是否套用；不認得的欄位一律忽略，備份格式版本不變。 |
| `counts` | 1 | 各類筆數，用來檢查檔案是否完整。 |
| `entries` | 1 | 詞條紀錄 `{ id, fav, favAt, updatedAt }`。 |
| `senses` | 1 | 字義紀錄 `{ id, entryId, level, fav, favAt, firstStudiedAt, lastStudiedAt, updatedAt }`。 |
| `reviewLogs` | 1（Phase 3） | 作答紀錄（單字卡、智慧複習），`logId` 唯一。 |
| `flashcardSettings` | 1（Phase 3） | 單字卡設定（口音、速度、重複次數等）。 |
| `srs` | 2 | 智慧複習排程與設定；`session` 為未完成的智慧複習、`sprint` 為衝刺加練。 |
| `quiz`、`quizSettings` | 3 | 測驗紀錄（`attempts`、`results`、錯題備註、複習清單）與設定；`quiz.draft` 為未交卷的測驗（含計時狀態）。 |
| `planner` | 4 | 學習計畫與每日計畫快照。 |
| `analytics` | 5 | 每日熟悉度快照。 |
| `mine` | 6 | `{ version: 1, lists, notes, tagDefs, tagLinks }`：自訂單字本、筆記與自訂例句、標籤（含刪除墓碑）。 |
| `prefs` | 6 | `{ voice }`：語音朗讀偏好（音高、音量、自動朗讀設定）。 |
| `flashcardSession` | 6 | 進行中的單字卡練習（只在有未完成練習時才有）。 |
| `integrity` | 6 | `{ algorithm: "SHA-256", scope: "JSON.stringify(backup without integrity)", sha256 }`。 |

詳細的資料結構見 `docs/STORAGE.md`（第 5～10 節）。

## 3. 匯入流程

1. 選擇檔案（超過 50 MB 直接拒絕）。
2. 解析 JSON；失敗 →「無法匯入：檔案不是有效的 JSON 格式」，**不變更任何紀錄**。
3. 檢查 `format` 與 `formatVersion`（1～6）；不符 → 拒絕，不變更任何紀錄。
4. 逐一驗證每個區塊（ID 格式、熟悉度 0～4、時間戳等），無效的項目略過並計數。
5. 檢查 `counts` 與實際筆數；v6 另外重新計算 SHA-256，不符時顯示「檢查碼不符（檔案可能被編輯、截斷或損壞）」警告，仍可選擇匯入。
6. **預覽**：檔案名稱、匯出時間、網站與字庫版本、各類筆數（熟悉度、收藏、作答、排程、測驗、計畫、單字本、筆記、標籤、未完成的單字卡）、完整性、無法辨識的項目數。
7. 選擇「合併（建議）」「完整覆蓋還原」或「取消匯入」；可勾選「一併套用顯示與語音設定」。
8. 完整覆蓋前再次確認，並提供「先匯出目前紀錄」。
9. 匯入前自動保存一份**安全備份**（IndexedDB meta `safetyBackup`），匯入後可在「資料與隱私」一鍵還原或下載。
10. 任何區塊寫入失敗時，詢問是否「還原到匯入前」。

## 4. 合併規則（不會重複累加）

| 資料 | 規則 |
|---|---|
| 熟悉度、收藏 | 同一詞條／字義以 `updatedAt` 較新的為準。 |
| 作答紀錄 | 以 `logId` 去除重複；複習排程由合併後的作答紀錄重新計算。 |
| 測驗 | 以 `attemptId`／`resultId` 去除重複。 |
| 學習計畫 | 以計畫 `id` 與 `rev` 較新者為準；每日快照以 `planId+日期` 去除重複。 |
| 每日熟悉度快照 | 以日期為準，已有的日子不覆蓋。 |
| 單字本、筆記、標籤 | 以 ID 合併，`updatedAt` 較新者為準；刪除墓碑較新時保持刪除。 |
| 未完成的單字卡 | 只有目前沒有進行中的練習、或檔案中的進度較新時才還原。 |

同一個備份重複匯入兩次，結果完全相同（V19 驗證）。

## 5. 完整覆蓋還原

先清除目前的熟悉度、收藏、作答、排程；檔案中**有**的區塊（測驗、計畫、每日快照、單字本／筆記／標籤）也會被取代，檔案中**沒有**的區塊（例如舊版備份沒有單字本）保留目前內容。

## 6. 舊版備份相容

| formatVersion | 網站版本 | 內容 | v8.0.0 匯入 |
|---|---|---|---|
| 1 | v2.x～v3.0.0 | 熟悉度、收藏（Phase 3 起含 reviewLogs、flashcardSettings） | 可以 |
| 2 | v4.0.0 | ＋智慧複習排程 | 可以 |
| 3 | v5.0.0 | ＋自我測驗 | 可以 |
| 4 | v6.0.0 | ＋學習計畫 | 可以 |
| 5 | v7.0.0 | ＋每日熟悉度快照 | 可以 |
| 6 | v8.0.0 | ＋單字本、筆記、標籤、語音偏好、未完成單字卡、檢查碼 | 可以 |
| 7 以上 | 未來版本 | — | 拒絕：「這個檔案來自較新版本的網站，請先更新網站」 |

舊版網站（v7.0.0 以前）無法匯入 v6 備份；這是設計上的保護（不會只匯入一部分）。

## 7. 隱私

- 備份只包含學習紀錄與偏好，不包含姓名、班級、Email 或裝置識別碼（網站從不收集這些資料）。
- 筆記內容是學生自己寫的文字，會包含在備份中；分享備份檔前請自行確認。
- 「意見回饋」的診斷資訊與備份無關，只有版本、瀏覽器類型與各類紀錄的筆數，不含任何學習內容。
