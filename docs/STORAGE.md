# 學習紀錄資料結構（Phase 2 起；Phase 3～7 更新）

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

Vocabulary 6000 Lab 免登入，學習紀錄只儲存在使用者自己的瀏覽器中，不會上傳到任何伺服器。
所有儲存名稱都使用本專案專屬名稱，避免與同一網域（例如同一個 GitHub Pages 帳號下的其他網站）衝突：

- IndexedDB 資料庫：`vocab6000-lab`
- localStorage 鍵：一律以 `vocab6000Lab.` 開頭

> **Phase 2.1（網站 v2.1.0）**：沒有新增或修改任何儲存空間、資料表、鍵名或匯出格式。
> 網站版本與開發者署名放在程式碼 `js/site.js`，不寫入學習紀錄；從 Phase 2 升級後既有紀錄完整沿用。
>
> **Phase 3（網站 v3.0.0，互動單字卡）**：**沒有升級資料庫版本、沒有更動任何既有紀錄的格式**，不需要資料遷移。
> 新增的資料只寫入 Phase 2 已預留的 `reviewLogs`、`meta` 資料表與三個新的 localStorage 鍵（見第 5 節）；
> 單字卡的評價直接寫入原本的 `senseStates.level`，所以字庫、我的單字本與學習總覽即時同步。
> 匯出檔維持 `formatVersion: 1`，只多了可省略的 `reviewLogs`、`flashcardSettings` 欄位，Phase 2／2.1 的備份檔可直接匯入。
>
> **Phase 4（網站 v4.0.0，智慧間隔複習）**：**仍然沒有升級資料庫版本（v1），沒有改動任何既有紀錄**。
> 排程寫入 Phase 2 預留的 `reviewStates`；智慧複習的評價寫入同一個 `reviewLogs`（`source: "srs"`、`v: 2`，單字卡紀錄格式不變）；
> 新增 5 個 localStorage 鍵與 3 個 `meta` 鍵（第 6 節）。第一次開啟時執行**資料遷移 v1**：只讀取單字卡紀錄建立起始排程，
> 不修改、不刪除任何原始紀錄，可重複執行（第 6.4 節）。匯出檔升為 `formatVersion: 2`（新增 `srs` 區塊），
> 新版網站仍可匯入 Phase 2／3 的 v1 備份；**舊版網站無法匯入 v2 備份**（會提示先更新網站）。
>
> **Phase 6（網站 v6.0.0，個人化學習計畫）**：**仍然沒有升級資料庫版本（v1），沒有改動、重設或搬移任何既有紀錄**。
> 學習計畫寫入 Phase 2 預留的 `studyPlans`，每日任務紀錄寫入 `meta`（`planDay:*`），另有 1 個 localStorage 備援鍵與 1 個 sessionStorage 交接鍵（第 8 節）。
> 計畫只**讀取**熟悉度、作答紀錄、測驗結果與排程來計算進度，從不寫入。匯出檔升為 `formatVersion: 4`（新增 `planner` 區塊），仍可匯入 v1～v3。
>
> **Phase 7（網站 v7.0.0，個人學習分析）**：**仍然沒有升級資料庫版本（v1），沒有新增資料表，沒有改動、重設或搬移任何既有紀錄**。
> 分析頁的數字全部由既有紀錄即時計算（只讀）；唯一新增的是 `meta` 的每日熟悉度快照 `analyticsDay:*`／`analyticsOrder:*`／`analyticsMigration`，
> 以及 localStorage `vocab6000Lab.analytics.v1`（備援）與 `vocab6000Lab.analytics.settings.v1`（分析頁設定）（第 9 節）。
> 匯出檔升為 `formatVersion: 5`（新增 `analytics` 區塊），仍可匯入 v1～v4。
>
> **學習邏輯規範**（Howard 已確認；Phase 4 智慧間隔複習、Phase 5 測驗系統必須遵守）：已熟練答「不會」／「不確定」要降級、答「會」維持，
> 一次「會」不會升為已熟練；「原題字義」模式只評價原題字義，其他字義只供查看、不得修改。詳見第 5 節〈學習邏輯規範〉。

紀錄一律以 Phase 1 字庫的永久 ID 為鍵，所以網站或字庫更新（例如加入 116 學測）時，既有紀錄仍能對應到原本的詞條與字義，不會被清除：

| 紀錄 | 鍵 | 來源 |
|---|---|---|
| 詞條收藏 | `entryId`（例：`E00012`） | `data/lexicon.json` → `entries[].entryId` |
| 字義熟悉度、字義收藏、學習時間 | `senseId`（例：`R111-0001-O`、`R111-0001-X1`） | `entries[].senses[].senseId` |

## 1. 熟悉度數值與計算規則

| 值 | 名稱 | 簡稱 |
|---|---|---|
| 0 | 尚未學習 | 未學 |
| 1 | 不熟悉 | 不熟 |
| 2 | 模糊印象 | 模糊 |
| 3 | 大致熟悉 | 大致 |
| 4 | 已熟練 | 熟練 |

數值定義在 `js/levels.js`，**不可更改既有數值的意義**，否則會影響已儲存的紀錄。

熟悉度只記錄在「字義」上；詞條的熟悉度一律即時計算（`js/progress.js`）：

1. 未標記的字義視為「尚未學習」（0）。
2. 詞條熟悉度＝該詞條所有字義中**最低**的熟悉度。每個字義都達到某一級，詞條才算達到那一級。
3. 已學習詞條＝至少有一個字義標記為 1 以上。**單純瀏覽、展開、開啟詳細內容都不會寫入任何熟悉度。**
4. 已熟練詞條＝所有字義都是 4。
5. 字義掌握率＝已熟練字義數 ÷ 全部字義數（2,616）。
6. 收藏與熟悉度各自獨立；「已收藏詞條」＝詞條本身或其任一字義被收藏。

## 2. 主要儲存：IndexedDB `vocab6000-lab`（版本 1）

### `entryStates`（keyPath `id`）

```json
{ "id": "E00012", "fav": true, "favAt": 1765384800123, "updatedAt": 1765384800123 }
```

### `senseStates`（keyPath `id`，索引 `entryId`）

```json
{
  "id": "R111-0001-X1",
  "entryId": "E00012",
  "level": 2,
  "fav": false,
  "favAt": null,
  "firstStudiedAt": 1765384700000,
  "lastStudiedAt": 1765384800456,
  "updatedAt": 1765384800456
}
```

- `firstStudiedAt`：第一次標記為 1 以上的時間；`lastStudiedAt`：最近一次標記（或變更等級）的時間。
- 取消標記（改回 0）時兩者都清空，該字義回到「尚未學習」。
- `updatedAt` 為毫秒時間戳，用來在 IndexedDB、localStorage 備援、匯入檔與其他分頁之間判斷哪一筆較新。

### 預留資料表（Phase 2 建立；Phase 3 開始使用其中兩個）

為後續階段預先建立，日後新增功能時不需要升級資料庫版本、也不會影響現有紀錄：

| Object store | keyPath／索引 | 用途 | 狀態 |
|---|---|---|---|
| `reviewStates` | `senseId`；索引 `due` | 智慧間隔複習：每個字義的 FSRS 記憶狀態與下次複習時間 | **Phase 4 啟用**（第 6.1 節） |
| `reviewLogs` | `logId`；索引 `senseId`、`at` | 單字卡／智慧複習的正式作答紀錄 | **Phase 3 啟用**（第 5.1 節）；Phase 4 加入 `source:"srs"`（第 6.2 節） |
| `quizResults` | `resultId`（自動遞增）；索引 `at` | 自我測驗成績與錯題 | 預留（Phase 5；格式草案見 `js/srs/evidence.js`） |
| `studyPlans` | `id` | 學習計畫 | 預留 |
| `wordLists` | `id` | 自訂單字本 | 預留 |
| `meta` | `key` | 內部資訊 | **Phase 3**：`flashcardSession`（第 5.2 節）；**Phase 4**：`srsSession`、`srsMigration`、`srsMigrationBackup`（第 6 節） |

`reviewLogs` 建立時設定了自動遞增，但 Phase 3 一律自行指定字串 `logId`（`工作階段ID-序號`），
匯入、匯出與復原都以這個 ID 對應，同一筆紀錄重複匯入不會重複計算。

## 3. 備援與介面狀態：localStorage

| 鍵 | 內容 |
|---|---|
| `vocab6000Lab.progressBackup.v1` | 學習紀錄精簡快照（每次變更後約 0.25 秒寫入；切換分頁或關閉時立即寫入） |
| `vocab6000Lab.settings.v1` | 個人顯示設定：`theme`（system／light／dark）、`fontScale`（sm／md／lg／xl）、`viewMode`（card／list／compact）、`showWord`、`showMeaning`、`showPos`、`showExEn`、`showExZh`、`showExtended`、`showSource`、`expandAll` |
| `vocab6000Lab.ui.v1` | 上次使用的搜尋、篩選與排序條件（字庫頁 `library`、我的單字本 `my` 各自保存） |
| `vocab6000Lab.lastView.v1` | 最近瀏覽位置：`{ view, entryId, headword, at }`（只記錄位置，不影響熟悉度） |
| `vocab6000Lab.flashcards.v1` | **Phase 3**：單字卡顯示與發音設定、上次使用的學習範圍（第 5.3 節） |
| `vocab6000Lab.flashcards.session.v1` | **Phase 3**：目前（或最近完成）的單字卡練習進度（第 5.2 節） |
| `vocab6000Lab.reviewLogs.v1` | **Phase 3**：只在瀏覽器無法使用 IndexedDB 時才使用，保存最近 3,000 筆作答紀錄 |
| `vocab6000Lab.srs.settings.v1` | **Phase 4**：智慧複習學習設定（第 6.5 節） |
| `vocab6000Lab.srs.session.v1` | **Phase 4**：目前（或最近完成）的智慧複習進度（第 6.3 節） |
| `vocab6000Lab.srs.sprint.v1` | **Phase 4**：考前衝刺計畫（第 6.6 節） |
| `vocab6000Lab.srs.states.v1` | **Phase 4**：排程精簡備援（第 6.1 節） |
| `vocab6000Lab.srs.migration.v1` | **Phase 4**：資料遷移紀錄（第 6.4 節，與 `meta.srsMigration` 相同） |

快照格式（`v: 2`）：

```json
{
  "v": 2,
  "savedAt": 1765384800999,
  "e": { "E00012": [1, 1765384800123, 1765384800123] },
  "s": { "R111-0001-X1": [2, 0, 1765384700000, 1765384800456, 1765384800456, "E00012", null] }
}
```

- `e`：`[fav(0/1), favAt, updatedAt]`
- `s`：`[level, fav(0/1), firstStudiedAt, lastStudiedAt, updatedAt, entryId, favAt]`
- 仍可讀取早期開發版的 `v: 1` 快照。

### 啟動時的對齊流程

1. 讀取 IndexedDB 與 localStorage 快照。
2. 同一個 ID 以 `updatedAt` 較新的一筆為準。
3. 只存在於快照中的紀錄寫回 IndexedDB；IndexedDB 較完整時重寫快照。

因此只要兩者之一仍存在，紀錄就能完整還原（已用自動化測試驗證）。瀏覽器不支援 IndexedDB 時，自動改以 localStorage 單獨保存。
網站也會呼叫 `navigator.storage.persist()`，請瀏覽器盡量不要自動清除本站資料。

### 跨分頁同步與復原

- 同一瀏覽器開啟多個分頁時，透過 `BroadcastChannel('vocab6000-lab')` 通知其他分頁重新讀取，收藏與熟悉度即時同步。
- 每次標記、收藏、批次操作都會記錄修改前狀態，可「復原」最多 50 步（只保存在目前分頁的記憶體中）。復原會以新的時間戳寫回，確保合併匯入時以復原後為準。

## 4. 匯出／匯入檔（JSON）

```json
{
  "format": "vocab6000-lab/progress",
  "formatVersion": 1,
  "app": { "name": "Vocabulary 6000 Lab", "phase": 2 },
  "exportedAt": "2026-12-10T09:30:00.000Z",
  "dataset": { "dataset": "gsat", "schemaVersion": "1.0.0", "dataVersion": "1.0.0", "entries": 868, "senses": 2616 },
  "idScheme": { "entry": "entryId（例：E00012）", "sense": "senseId（例：R111-0001-O）" },
  "counts": { "entries": 1, "senses": 3 },
  "entries": [ { "id": "E00012", "fav": true, "favAt": 1765384800123, "updatedAt": 1765384800123 } ],
  "senses": [ { "id": "R111-0001-X1", "entryId": "E00012", "level": 2, "fav": false, "favAt": null,
                "firstStudiedAt": 1765384700000, "lastStudiedAt": 1765384800456, "updatedAt": 1765384800456 } ],
  "settings": { "theme": "system", "fontScale": "md", "viewMode": "card", "showWord": true },
  "reviewLogs": [ { "logId": "Smj3k2a9x1-1", "v": 1, "at": 1765384900000, "senseId": "R111-0001-X1", "rating": "good", "…": "…" } ],
  "flashcardSettings": { "showExEn": true, "accent": "us", "rate": 1, "…": "…" }
}
```

- `reviewLogs`、`flashcardSettings`、`counts.reviewLogs` 是 Phase 3 新增的**可省略**欄位；`app.phase` 改為 3。
- **Phase 4 起 `formatVersion` 為 2**、`app.phase` 為 4，新增可省略的 `srs` 區塊與 `counts.srsStates`（格式見第 6.7 節）。
  升版的原因：舊版網站若匯入含智慧複習的備份，會因不認得 `source:"srs"` 的紀錄而默默遺失排程；升版後舊版網站會直接提示「請先更新網站」，不會遺失資料。
  新版網站仍接受 `formatVersion` 1（Phase 2／2.1／3 的備份）。
- 匯入時 `reviewLogs` 逐筆驗證（第 5.1 節），合併模式以 `logId` 去除重複；覆蓋模式先清除目前的作答紀錄。
- `flashcardSettings` 只有在匯入時勾選「一併套用顯示設定」才會套用。

匯入時的驗證：

- `format` 必須是 `vocab6000-lab/progress`；`formatVersion` 必須是 1 以上、且不大於網站支援的版本（版本較新時要求先更新網站）。
- 必須有 `entries` 與 `senses` 陣列；詞條 ID 必須符合 `E` ＋數字、字義 ID 必須符合 `R年度-序號-O／X序號`、熟悉度必須是 0～4，不符合的紀錄略過並顯示筆數。
- 檔案不是 JSON 或超過 20 MB 時直接拒絕，現有紀錄不受影響。
- ID 不在目前字庫中的紀錄仍會保留，待字庫更新後可再次對應。

匯入方式：

- **合併**：同一個 ID 保留 `updatedAt` 較新的一筆，其他紀錄不受影響。
- **覆蓋**：先清除目前所有紀錄，再匯入檔案內容（需再次確認）。
- 可選擇是否一併套用檔案中的顯示設定與主題。

清除紀錄：刪除 IndexedDB 紀錄（含 Phase 3 的作答紀錄）、localStorage 快照、最近瀏覽位置與單字卡練習進度；顯示設定保留。需在第二個對話框輸入「清除」才會執行。

## 5. Phase 3：單字卡

### 評價與熟悉度（寫入原本的 `senseStates.level`）

| 評價（按鈕／手勢／快捷鍵） | 寫入的字義熟悉度 |
|---|---|
| 不會（向左滑、←） | 1 不熟悉（**原本是 4 已熟練也會降為 1**） |
| 不確定（向上滑、↑） | 2 模糊印象（**原本是 4 已熟練也會降為 2**） |
| 會（向右滑、→） | 3 大致熟悉；**原本已是 4 已熟練時維持 4**，一次「會」不會變成已熟練 |
| 標記已熟練（按鈕、多字義卡上的「已熟練」） | 4 已熟練（只能手動標記） |

- 每張卡只評價卡片上**實際評價**的字義：一張卡一個字義時只更新那一個字義，不會套用到同詞條的其他字義；
  一張卡一個詞條時，未展開的延伸字義不會被評價。
- 「原題字義」模式只評價原題字義（`kind: "original"`）：一張卡一個字義時只用原題字義製卡（延伸字義不製成卡片，開始前顯示略過數量）；
  一張卡一個詞條時只評價原題字義，其他字義按「查看其他 N 個字義」展開後**僅供查看**（虛線框、沒有評價按鈕），
  不會改變熟悉度，也不會寫入 `reviewLogs`。範圍內沒有原題字義的詞條不會出現在這個模式。
- 多字義卡片可以分別評價每個字義；沒有個別評價的字義套用整張卡的評價。整張卡在本輪統計中以最低的評價計算（已熟練計為「會」）。
- 翻面、跳過、上一張、瀏覽都**不會**改變熟悉度，也不會寫入作答紀錄。

### 學習邏輯規範（Howard 已確認；Phase 4 智慧間隔複習、Phase 5 測驗系統必須遵守）

Phase 3 的以下兩項設計經 Howard 確認維持，作為後續所有會寫入 `senseStates.level` 的功能（智慧間隔複習、測驗、錯題練習等）的開發規範。
需要改變時，先經 Howard 同意，並同時更新本節與 README〈學習邏輯規範〉。

1. **熟悉度升降級**
   - 已熟練（`level` 4）的字義再次評價為「不會」或「不確定」，應適度降級（Phase 3：`again` → 1、`hard` → 2）。
   - 已熟練的字義評價為「會」（`good`）時維持 4。
   - 尚未熟練（`level` 0～3）的字義**不得僅因一次「會」就升為 4**（Phase 3：`good` 最高寫入 3；4 只來自學生手動「標記已熟練」，`rating: "mastered"`）。
     Phase 4／5 若要自動升為已熟練，必須依據多次作答紀錄，不能只看單次結果。
2. **只評價題目實際考的字義**
   - 「原題字義」模式只評價原題字義；其他延伸字義可展開查看，但**不得**連帶修改它們的 `level`，也不寫入 `reviewLogs`。
   - 一次評價（或一題測驗）只寫入被評價的那些 `senseId`；同一詞條的其他字義維持原狀。
   - `reviewLogs.mode` 為 `original` 的紀錄只會出現原題字義的 `senseId`，可據此檢查。

| 規範 | Phase 3 程式位置 | 測試 |
|---|---|---|
| 升降級 | `js/views/flashcards.js` → `levelFor(rating, current)` | e2e F13、F31 |
| 原題字義只評價原題義、其他字義只供查看 | `js/flashcards/render.js` → `visibleSenses()`（`view` 清單）、`js/flashcards/deck.js` → 牌組範圍 | e2e F30；單元 U12、U16 |

### 5.1 作答紀錄 `reviewLogs`（Phase 4 智慧複習的原始資料）

每一次正式評價、每個字義各一筆：

```json
{
  "logId": "Smj3k2a9x1-7",
  "v": 1,
  "at": 1765384900000,
  "source": "flashcards",
  "senseId": "R111-0001-X1",
  "entryId": "E00012",
  "rating": "good",
  "grade": 3,
  "levelBefore": 0,
  "levelAfter": 3,
  "mode": "en-zh",
  "cardUnit": "sense",
  "cardKey": "R111-0001-X1",
  "sessionId": "Smj3k2a9x1",
  "flipped": true,
  "revisit": false,
  "elapsedMs": 4210,
  "typed": "advnace",
  "correct": false
}
```

| 欄位 | 說明 |
|---|---|
| `rating`／`grade` | `again`＝1、`hard`＝2、`good`＝3、`mastered`＝4（手動標記已熟練） |
| `levelBefore`／`levelAfter` | 評價前後的主觀熟悉度（0～4） |
| `mode` | `en-zh`、`zh-en`、`original`、`multi`、`cloze`、`listen-meaning`、`listen-spell`（混合模式記錄實際的模式） |
| `cardUnit`／`cardKey` | 卡片單位（`sense` 或 `entry`）與卡片鍵（字義 ID 或詞條 ID） |
| `flipped` | 評價前是否翻到背面看過答案 |
| `revisit` | 是否為本輪中回到上一張後重新評價 |
| `elapsedMs` | 卡片出現到評價的時間（上限 10 分鐘） |
| `typed`／`correct` | 只有聽音拼字：輸入的拼法與是否正確 |

三種資料各自獨立，Phase 4 不需要改動既有資料：

1. **主觀熟悉度**：`senseStates.level`（學生自己的判斷，字庫與總覽顯示這個值）。
2. **正式作答表現**：`reviewLogs`（每一次評價的歷史，只增加；單字卡「復原」會刪除對應的紀錄）。
3. **未來的複習排程**：`reviewStates`（Phase 4 再依作答紀錄計算，Phase 3 不寫入；本階段不實作 FSRS）。

### 5.2 練習進度 `vocab6000Lab.flashcards.session.v1`（備份：IndexedDB `meta` 鍵 `flashcardSession`）

每次操作後立即寫入 localStorage，並在約 0.12 秒後寫入 IndexedDB；啟動時取 `updatedAt` 較新的一份，任一邊遺失都能繼續。

```json
{
  "v": 1,
  "id": "Smj3k2a9x1",
  "status": "active",
  "createdAt": 1765384800000, "startedAt": 1765384800000, "updatedAt": 1765384990000,
  "lastTickAt": 1765384990000, "finishedAt": null,
  "activeMs": 185000,
  "config": { "source": "all", "years": [111], "parts": [], "unit": "sense", "kinds": "all", "levels": [],
              "fav": false, "multiSense": false, "multiPos": false, "repeated": false,
              "mode": "en-zh", "mixModes": ["en-zh", "zh-en", "cloze"], "size": 20, "order": "random" },
  "label": "111 學測・全部字義",
  "origin": null,
  "cards": [ { "k": "R111-0001-X1", "u": "s", "e": "E00012", "s": ["R111-0001-X1"], "m": "en-zh" } ],
  "pos": 5,
  "results": [ { "r": "good", "at": 1765384900000, "n": 1, "ps": { "R111-0001-X1": "good" }, "lv": { "R111-0001-X1": [0, 3] } } ],
  "stack": [ { "t": "rate", "i": 0, "before": ["…修改前的紀錄…"], "logs": ["Smj3k2a9x1-1"] } ],
  "favAdded": ["s:R111-0001-X1"],
  "seq": 7,
  "flips": 9
}
```

- `cards`：本輪固定的卡片順序（`u`：`s`＝一張卡一個字義、`e`＝一張卡一個詞條；`m`：該卡的模式；例句挖空另有 `x`＝挖空用的字義）。
- `results[i]`：第 i 張卡的結果（`again`／`hard`／`good`／`skip`）、各字義評價 `ps` 與熟悉度變化 `lv`；`null`＝未完成。
- `stack`：復原堆疊（最多 60 步）。復原評價會把熟悉度寫回修改前的狀態並刪除對應的作答紀錄；也可復原跳過、收藏與「標記已熟練」。
- `activeMs`：本輪學習時間，只計算畫面可見且 2 分鐘內有操作的時間。
- 只保留一輪進度。開始新的一輪前會詢問是否放棄目前的練習；「放棄本輪」只刪除進度，熟悉度、收藏與作答紀錄都保留。
- 格式不符（例如被手動修改）時直接忽略，不影響其他紀錄。

### 5.3 單字卡設定 `vocab6000Lab.flashcards.v1`

| 欄位 | 預設 | 說明 |
|---|---|---|
| `frontPos`、`frontSource` | `true`、`false` | 正面顯示詞性、學測來源 |
| `showPos`、`showExEn`、`showExZh`、`showSource`、`showExtended` | 皆 `true` | 背面顯示詞性、英文例句、中文翻譯、學測來源、延伸字義 |
| `autoFlip`、`autoFlipSec` | `false`、5 | 自動翻卡與間隔（3／5／8／12 秒；只翻面，不會自動評價） |
| `cardFont` | `md` | 卡片字體（`sm`／`md`／`lg`／`xl`） |
| `reduceMotion` | `false` | 降低動態效果（系統開啟「減少動態效果」時自動套用） |
| `accent`、`voiceURI`、`rate`、`repeat` | `us`、`""`、1、1 | 發音口音、指定語音、速度（0.7～1.15）、重複次數（1～3） |
| `autoSpeak`、`autoSpeakExample` | `false`、`false` | 自動朗讀單字、翻面後朗讀例句 |
| `lastConfig` | `null` | 上次使用的學習範圍與模式 |
| `gestureHintSeen` | `false` | 是否已看過手勢提示 |

主題（淺色／深色）沿用全站設定 `vocab6000Lab.settings.v1`，不重複保存。發音只使用瀏覽器內建的 Web Speech API。

## 6. Phase 4：智慧間隔複習

演算法、評價與熟悉度規則、轉換規則見 `SRS-ALGORITHM.md`。本節只說明儲存格式。
三種資料分開保存，任何一種都不會覆蓋另一種：

| 資料 | 位置 | 說明 |
|---|---|---|
| 主觀熟悉度 | `senseStates.level` | 學生自己的判斷（字庫、總覽顯示的值）；智慧複習評價依規則更新 |
| 作答事件 | `reviewLogs` | 只增加（復原時刪除對應的一筆）；單字卡 `source:"flashcards"`、智慧複習 `source:"srs"` |
| 複習排程 | `reviewStates` | 每個字義一筆，**由作答事件重播 FSRS 得到**，可隨時重建 |

### 6.1 `reviewStates`（keyPath `senseId`，索引 `due`）

```json
{
  "senseId": "R113-0007-O", "entryId": "E00412", "v": 1,
  "algo": "fsrs@ts-fsrs-5.4.2", "paramsId": "gsat-fsrs6-default-r90-max365-v1",
  "mem": { "due": 1765900800000, "s": 8.29, "d": 5.31, "ed": 0, "sd": 8, "ls": 0, "reps": 3, "lapses": 0, "st": 2, "lr": 1765209600000 },
  "due": 1765900800000, "status": "review",
  "firstReviewAt": 1765100000000, "lastReviewAt": 1765209600000, "intervalDays": 8,
  "reviews": 3, "successes": 3, "failures": 0, "lapses": 0, "streak": 3, "lastRating": "good",
  "seeded": 1, "peakS": 8.29, "relapsed": false,
  "basis": { "n": 3, "lastLogId": "Rmj9a2b3c-c4", "lastAt": 1765209600000 },
  "historyIncomplete": false, "updatedAt": 1765209600123
}
```

| 欄位 | 說明 |
|---|---|
| `mem` | FSRS 記憶狀態：`due` 下次複習時間、`s` 記憶穩定度（天）、`d` 難度（1～10）、`ed` 上次經過天數、`sd` 排定間隔（天）、`ls` 學習步驟、`reps`、`lapses`、`st` 狀態（0 新、1 學習中、2 複習、3 重新學習）、`lr` 上次複習時間 |
| `status` | `learning`／`review`／`relearning`（沒有紀錄＝尚未學習，不建立資料） |
| `reviews`／`successes`／`failures` | 累計評價次數、回想成功（Hard／Good／Easy）、回想失敗（Again） |
| `lapses` | 遺忘次數（FSRS 定義：已進入長期複習後忘記） |
| `streak` | 連續成功回想次數（自動升為已熟練的條件之一） |
| `seeded` | 由 Phase 3 單字卡紀錄轉換而來的事件數 |
| `peakS`／`relapsed` | 曾達到的最高穩定度、曾熟練後又忘記 |
| `basis` | 重播依據：事件數、最後一筆紀錄的 `logId` 與時間（雙分頁衝突檢查用） |
| `historyIncomplete` | 作答紀錄不完整時（例如只剩 localStorage 備援）沿用已儲存的狀態，並標記為 true |

所有時間都是 UTC 毫秒；「今天」以 Asia/Taipei 計算。

精簡備援 `vocab6000Lab.srs.states.v1`：`{ v: 1, savedAt, algo, paramsId, s: { senseId: [26 個欄位的陣列] } }`，
每次評價後約 0.3 秒寫入。啟動時以 IndexedDB 的作答紀錄重建為準；只有某個字義完全沒有作答紀錄時才採用備援，並標記 `historyIncomplete`。

### 6.2 智慧複習作答紀錄（`reviewLogs`，`source:"srs"`，`v: 2`）

與單字卡紀錄共用欄位（第 5.1 節），另外加上：

| 欄位 | 說明 |
|---|---|
| `rating` | `again`／`hard`／`good`／`easy`（`grade` 1～4） |
| `mode`／`cardUnit` | 固定為 `srs`／`sense` |
| `queue` | 評價前的狀態：`new`／`learning`／`review`／`relearning` |
| `practice` | 考前衝刺的加練（尚未到期且記得）：記錄作答與熟悉度，**不影響排程** |
| `sprint`／`scope` | 是否在考前衝刺中、本輪範圍（`today`、`custom`、`retry`、`list:清單鍵`，例如 `list:leech`，或 `sprint:計畫ID`） |
| `dueBefore`／`dueAfter`／`ivl` | 評價前後的下次複習時間、間隔（毫秒）；供稽核，排程本身由重播得到 |
| `s`／`d` | 評價後的記憶穩定度與難度 |
| `skew`／`deviceAt` | 裝置時間早於上次複習時為 true，並記下裝置原本的時間 |
| `algo` | 參數代號 `gsat-fsrs6-default-r90-max365-v1` |

`logId` 為「本輪 ID－卡片序號」（例如 `Rmj9a2b3c-c4`），同一張卡只能寫入一次；雙分頁同時評價時，交易內比對最後一筆紀錄，
後到的一方會被拒絕並重新讀取。單字卡紀錄（`v: 1`）的格式完全不變。

### 6.3 複習進度 `vocab6000Lab.srs.session.v1`（備份：`meta` 鍵 `srsSession`）

```json
{
  "v": 1, "id": "Rmj9a2b3c", "kind": "today", "label": "今日任務", "listKey": null, "sprintId": null, "config": null,
  "status": "active", "createdAt": 1765209000000, "startedAt": 1765209000000, "updatedAt": 1765209600000,
  "lastActionAt": 1765209600000, "lastTickAt": 1765209600000, "finishedAt": null, "activeMs": 312000,
  "owner": "Tk3j2h1g0", "ownerAt": 1765209600000,
  "cards": [ { "u": "c1", "sid": "R113-0007-O", "eid": "E00412", "q": "review", "rep": 0 } ],
  "pos": 1, "seq": 16,
  "results": { "c1": { "r": "good", "at": 1765209600000, "logId": "Rmj9a2b3c-c1", "practice": false, "lv": [2, 3], "due": 1765900800000, "q": "review" } },
  "stack": [ { "kind": "rate", "u": "c1", "…": "…" } ]
}
```

- `kind`：`today`、`list`、`custom`、`sprint`、`retry`；`cards[].rep` 為本輪重排次數（學習中的字義最多重排 2 次，`seq` 是下一個卡片序號）。
- `results[u].r`：`again`／`hard`／`good`／`easy`／`skip`；`conflict: true` 表示另一個分頁已評價而略過。
- `stack`：復原堆疊（最多 80 步）。`activeMs`：有效學習時間（閒置超過 2 分鐘不計）。
- `owner`／`ownerAt`：目前操作這一輪的分頁與心跳時間；超過 30 秒沒有心跳視為已關閉，可由其他分頁接手。
- localStorage 與 IndexedDB 兩份以 `updatedAt` 較新者為準；格式不符的進度不會被套用。

### 6.4 資料遷移 v1（`meta` 鍵 `srsMigration`、`srsMigrationBackup`；localStorage `vocab6000Lab.srs.migration.v1`）

```json
{
  "version": 1, "status": "done", "startedAt": 1765209000000, "finishedAt": 1765209000040, "runs": 1, "error": null,
  "algo": "fsrs@ts-fsrs-5.4.2", "paramsId": "gsat-fsrs6-default-r90-max365-v1",
  "pre": { "senseStates": 120, "reviewLogs": 340, "reviewStates": 0 },
  "seed": { "flashcardLogs": 340, "converted": 210, "skippedUnflipped": 12, "skippedUnsure": 70, "skippedMastered": 8,
            "skippedSpellWrong": 3, "skippedDuplicate": 37, "skippedAfterSrs": 0, "srsLogs": 0, "sensesWithSeed": 150 },
  "states": 150
}
```

- 狀態為 `done` 且版本相同時不再執行；`failed` 時下次開啟網站自動重試；也可在個人設定手動「由作答紀錄重新建立複習排程」。
- `srsMigrationBackup`：`{ at, records: [遷移前的 reviewStates] }`，驗證失敗時用來還原。
- 遷移**只寫入** `reviewStates` 與 `meta`，`senseStates`、`entryStates`、`reviewLogs` 一筆都不修改。

### 6.5 學習設定 `vocab6000Lab.srs.settings.v1`

`preset`（light／normal／intense／sprint／custom）、`newPerDay`（選項 5／10／15／20／30／50，或自訂 0～200）、`reviewsPerDay`（選項 20／30／50／100／200，0＝不限；可接受 0～1000）、
`roundSize`、`dailyMinutes`、`prioOriginal`、`prioWeak`、`prioHighFreq`、`includeExtended`、`years`、`parts`、`autoNew`、
`showNextTime`、`requireFlip`、`swipe`、`pauseNewDay`（今天暫停新字義的日序號，隔天自動恢復）、`extraReviewDay`＋`extraReviews`（今天多複習的數量）、`hintSeen`。
讀取時逐項驗證，不合法的值改用預設值。

### 6.6 考前衝刺計畫 `vocab6000Lab.srs.sprint.v1`

`{ v: 1, id, createdAt, startDay, config: { days 1～400, years, parts, minutes 5～240, kinds: "original"|"all", prioHighFreq, prioWeak } }`。
只存計畫本身；結束計畫只刪除這個鍵，`reviewStates` 不受影響。

### 6.7 匯出檔的 `srs` 區塊（`formatVersion: 2`）

```json
"srs": {
  "stateVersion": 1,
  "algorithm": { "name": "FSRS", "library": "ts-fsrs", "libraryVersion": "5.4.2", "fsrsVersion": "v5.4.2 using FSRS-6.0",
                 "license": "MIT", "paramsId": "gsat-fsrs6-default-r90-max365-v1", "params": { "request_retention": 0.9, "…": "…" } },
  "exportedStates": 150,
  "migration": { "version": 1, "status": "done", "…": "…" },
  "states": [ { "senseId": "R113-0007-O", "mem": { "…": "…" }, "…": "…" } ],
  "settings": { "preset": "normal", "newPerDay": 15, "…": "…" },
  "session": { "v": 1, "id": "Rmj9a2b3c", "…": "…" },
  "sprint": null
}
```

匯入流程（合併與覆蓋都相同）：

1. 先依第 4 節匯入熟悉度與收藏，作答紀錄以 `logId` 去除重複後合併（覆蓋模式先清除）。
2. **由合併後的作答紀錄重新計算排程**，不是把檔案中的次數加上去，所以同一份檔案匯入兩次結果不變。
3. 檔案中的 `states` 只用在「目前完全沒有作答紀錄」的字義（例如備份時已無完整歷史），並標記 `historyIncomplete`。
4. 進度 `session` 與衝刺計畫只在目前沒有進行中的進度／計畫時套用；學習設定只在勾選「一併套用設定」時套用。
5. 每筆狀態都會驗證（字義 ID、記憶狀態數值），不合格的略過並顯示筆數。

清除紀錄：一併清除 `reviewStates`、作答紀錄、`srsMigrationBackup`、排程備援、複習進度與衝刺計畫；學習設定保留（與顯示設定相同）。

## 7. Phase 5：自我測驗與錯題本

題目產生與判定規則見 `QUIZ-GENERATION.md`，教師題庫格式見 `QUESTION-BANK.md`。本節只說明儲存格式。

### 7.1 原則

- **不升級資料庫版本**（仍為 v1），只使用 Phase 2 預留的 `quizResults` 資料表與 `meta`。
- **不讀寫** `senseStates`（熟悉度）、`reviewStates`（排程）、`reviewLogs`（單字卡／智慧複習紀錄）。唯一的例外是學生自己按的按鈕：
  作答回饋中的「收藏這個字義」與成績頁的「改為模糊印象／維持已熟練」，經 `store.change` 寫入，與在字庫頁操作相同（不改排程）。
- 錯題本、弱點分析、每日統計一律由 `quizResults` **重新計算**，不另存累計數字，所以備份合併、重複匯入都不會重複累加。
- 測驗（attempt）存的是**題目快照**：題目、選項順序、正確答案、當時的審查狀態。題庫日後更新，舊成績與「重做同份測驗」都不受影響。

### 7.2 IndexedDB `quizResults`（keyPath `resultId`）

每題、每個受測字義一筆；配對題每組一筆。

| 欄位 | 說明 |
|---|---|
| `resultId` | `<attemptId>-<題號>`；配對題 `<attemptId>-<題號>-<組>`（穩定、可去重） |
| `v` | 1 |
| `at` | 交卷時間（ms） |
| `attemptId`、`qIndex`、`pair` | 所屬測驗、題號（0 起）、配對組（非配對題為 null） |
| `questionId`、`type`、`source` | 題目 ID（例 `meaning-choice:R111-0030-O`）、題型、來源（`lexicon-auto`／`example-auto`／`mock-authored`／`teacher-import`／`curated`，curated 為 Phase 8.2.1 新增） |
| `senseId`、`entryId` | 受測字義與詞條 |
| `outcome`、`correct` | `correct`／`wrong`／`unanswered`；未作答計為答錯 |
| `answer`、`correctAnswer`、`chosenSenseId` | 學生答案文字、正確答案、選到的選項所代表的字義（若有） |
| `verdict` | 判定細節（`correct`、`variant`、`wrong`、`spelling`、`wrong-form`、`hyphen`、`case`、`variant-off`、`empty`、`partial`；Phase 8.2.1 新增 `homophone`＝聽音拼字寫成同音異義字，判錯但另外說明，`autoReason` 為 `spelling`） |
| `autoReason` | 系統可可靠判斷的錯誤原因：`pos`（詞性題）、`polysemy`（選了同一個字的其他字義）、`spelling`、`form`；其他為 null |
| `mode`、`quizMode` | `practice`／`exam`；`custom`／`mixed`／`retest`／`weakness` |
| `elapsedMs` | 這題的作答時間（只計算題目顯示且未暫停的時間） |

### 7.3 `meta`

| key | 內容 |
|---|---|
| `quizAttempt:<attemptId>` | 一份已交卷的測驗：`status:"submitted"`、`submitReason`（manual／finish／early／time）、`createdAt`、`startedAt`、`submittedAt`、`style`、`config`（範圍與題型）、`label`、`timing`、`opts`（大小寫、英美拼法）、`questions`（題目快照）、`answers`（答案、時間、標記、是否逾時、播放次數）、`graded`、`score`、`levelBefore`／`levelAfter`（只供顯示）、`favAdded`、`generator`、`seed`、`retakeOf` |
| `quizDraft` | 未交卷測驗的備份（與 localStorage 相同內容，供重新開啟時接續） |
| `quizNotes` | 錯題本筆記：`{ senseId: { reasons:[原因], note, improvedAt, hidden, hiddenAt, updatedAt } }` |
| `quizLists` | 測驗複習清單：`[{ id, title, senseIds, createdAt, updatedAt, from }]` |
| `quizBanks` | 本機教師題庫：`[{ bankId, title, fileName, importedAt, format, formatVersion, questions }]` |
| `quizReviews` | 本機審查決定：`{ questionId: { reviewStatus, note, reviewer:"local", reviewedAt } }` |
| `quizReports` | 題目問題回報（預留，目前介面未使用） |
| `quizResultsCache` | (v0.3.0) `quizResults` 讀取快取：`{ v:1, count, savedAt, json }` (欄式壓縮)。只在作答紀錄 ≥ 2,000 筆時於閒置時建立；任何寫入 `quizResults` 的交易都會同時刪除它；筆數不符就不用。只是可重建的快取，不進入備份，刪除不影響紀錄。 |

### 7.4 localStorage

| 鍵 | 內容 |
|---|---|
| `vocab6000Lab.quiz.draft.v1` | 未交卷測驗的即時備份（每 3 秒與每次作答時寫入），含 `owner`（分頁 ID）、`ownerAt`（心跳時間）、`rev`（版本） |
| `vocab6000Lab.quiz.settings.v1` | 作答與發音設定（區分大小寫、英美拼法、口音、語音、語速、播放次數、自動播放、選答即送出、卡片字級、專注模式、減少動態）與上次的測驗條件 `lastConfig` |
| `vocab6000Lab.quiz.data.v1` | 無法使用 IndexedDB 時的備援（最近 40 份測驗、6,000 筆作答紀錄）；恢復 IndexedDB 後自動搬回並刪除 |
| sessionStorage `vocab6000Lab.quiz.tab.v1` | 分頁 ID（同一分頁重新整理後沿用） |
| sessionStorage `vocab6000Lab.quiz.handoff.v1` | 從錯題本／弱點清單開始測驗時，暫存要出題的字義（一次性） |

### 7.5 防重複計分與多分頁

- 交卷時在**同一個 IndexedDB 交易**內先讀取 `quizAttempt:<id>`，已交卷就中止交易，所以重複點擊、重新整理後重送、兩個分頁同時交卷都只會有一份成績。
- 未交卷測驗以 `owner`＋`ownerAt` 標示正在作答的分頁（每 5 秒心跳，30 秒內有效）；另一個分頁開啟時顯示「在這個分頁接手」，接手後原分頁立即停止作答
  （`storage` 事件＋`BroadcastChannel vocab6000-lab-quiz`）。關閉或重新整理分頁時釋放擁有權。

### 7.6 匯出／匯入（`formatVersion: 3`）

匯出檔新增兩個可省略的區塊（v1／v2 備份沒有這兩個區塊，匯入時測驗資料不受影響）：

```json
{
  "formatVersion": 3,
  "quiz": { "version": 1, "attempts": [], "results": [], "notes": {}, "lists": [], "banks": [], "reviews": {}, "reports": [], "draft": null },
  "quizSettings": { "caseSensitive": false, "allowVariants": true, "accent": "us", "lastConfig": {} }
}
```

- **合併**：測驗與作答紀錄以 ID 去重（已交卷的不會被覆蓋）；筆記、清單、題庫、審查決定以較新的為準；未交卷測驗只在目前沒有進行中的測驗時匯入。
- **取代**：清除目前的測驗、作答紀錄、筆記、清單與未交卷測驗後匯入；本機題庫與審查決定以合併方式保留。
- 格式錯誤的紀錄會略過並在匯入摘要中顯示筆數。
- 「清除學習紀錄」會一併清除測驗、作答紀錄、筆記、清單與未交卷測驗；本機題庫與審查決定（教師資料）保留。

### 7.7 錯題本欄位的來源

錯題本不另存一份「錯題資料表」，每次開啟時由 `quizResults`（依 `senseId` 分組，`js/quiz/notebook.js` 的 `bySense()`、`notebookItems()`）與 `quizNotes` 計算，所以合併備份或重複匯入不會讓次數加倍。

| 需求欄位 | 來源 |
|---|---|
| 詞條及字義 | `senseId`、`entryId` → 字庫 |
| 首次／最近答錯時間 | 該字義第一筆、最後一筆 `outcome ≠ correct` 的 `at` |
| 累計答錯／答對次數 | 該字義所有作答紀錄的 `outcome` 計數（未作答算答錯） |
| 原始題目、學生作答、正確答案、題型 | 最近一次答錯紀錄的 `attemptId`＋`qIndex` → `quizAttempt` 的題目快照；`answer`、`correctAnswer`、`type` |
| 錯誤原因 | 系統判斷的 `autoReason`（詞性、多重字義、拼字、詞形）＋學生在 `quizNotes.reasons` 選的原因（11 類） |
| 最近一次重測結果 | 最近一次答錯**之後**的最後一筆作答 |
| 是否已改善 | `quizNotes.improvedAt` 晚於最近一次答錯 → 已改善；之後若再答錯，自動回到「待加強」，歷史紀錄保留 |
| 個人筆記 | `quizNotes.note` |

狀態：`active` 待加強、`retested` 重測已答對（可標記已改善）、`improved` 已改善。「移出錯題本」只設 `hidden`，之後再答錯會重新出現。

### 7.8 給 Phase 6 學習計畫的介面

- `notebook.dailyStats(results, attempts)`：每個臺北學習日的題數、答對數、正確率、作答時間、完成測驗數、錯題重測題數、答錯字義。
- `notebook.retestDue(stats, notes)`：今天應重測的錯題數（今天以前答錯、尚未改善、今天還沒重測）。
- `notebook.weakLists(...)`：8 個弱點清單，規則（`WEAK_RULE`，介面上逐一顯示）：
  最常答錯＝累計答錯 2 次以上；最近答錯＝7 天內；反覆遺忘＝沿用智慧複習的「反覆忘記」；熟悉度高但測驗差＝大致熟悉／已熟練且正確率 < 60%（至少 2 次）或最近一次答錯；
  詞性混淆＝詞性題答錯或標記「混淆詞性」；多重字義混淆＝選到同字其他字義、多義字／僻義題答錯或標記「混淆多重字義」；曾對再錯＝答對過且 14 天內又答錯；
  高頻未掌握＝出現在 2 個以上年度，熟悉度為不熟悉／模糊印象或最近一次答錯。已標記改善的字義不列入（反覆遺忘、熟悉度不符除外）。
- 作答紀錄含年度、大題可由 `senseId` 對回字庫，用來計算各年度字庫的掌握程度。

## 8. Phase 6：個人化學習計畫

計算規則見 [`PLANNER-RULES.md`](PLANNER-RULES.md)。程式：`js/planner/pstore.js`（唯一讀寫計畫資料的模組）。

### 8.1 原則

- 資料庫仍為 `vocab6000-lab` **v1**；只使用 Phase 2 已預留的 `studyPlans` 與既有的 `meta`，不新增資料表、不升級、不重設。
- 計畫**不寫入**任何學習紀錄：`entryStates`、`senseStates`、`reviewLogs`、`reviewStates`、`quizResults` 只被讀取。
  任務完成量由這些紀錄即時推算（只算實際作答；同一字義同一天只算一次）。
- 刪除計畫只刪除該計畫與它的 `planDay:*`；清除全部紀錄（個人設定）時一併清除計畫資料。
- 第一次開啟 Phase 6 時只新增 `meta` 的 `plannerMigration`（記錄版本與時間），不修改任何既有資料（e2e S28 以 Phase 5 網站實際升級驗證）。

### 8.2 `studyPlans`（keyPath `id`）

| 欄位 | 說明 |
|---|---|
| `id` | `P` ＋大寫英數 6～24 碼（例：`PMJ3K2A9X1QZ`），建立時產生、永不變更 |
| `v`／`rev` | 資料版本（1）／修訂號：每次儲存 +1；儲存時若資料庫中的修訂號與編輯開始時不同（其他分頁已修改），拒絕覆蓋並請學生重新載入 |
| `name`、`goal`、`goalNote` | 名稱（≤40 字）、目標（`gsat`／`year`／`all`／`weak`／`polysemy`／`errors`／`fav`／`custom`）、自訂目標說明 |
| `basis` | `ever`（新字義型：曾經完成第一輪即可）／`plan`（加強型：計畫開始後再練習一次） |
| `mode` | `light`／`normal`／`intense`／`sprint`／`custom` |
| `criteria` | 建立時的範圍條件（年度、大題、字義種類、詞條類型、高頻、熟悉度、個人清單、`listId`、`weakKey`、`excludeMastered`） |
| `senseIds` | 範圍字義 ID（建立或重新套用條件時固定） |
| `baseline` | 建立時的熟悉度：`levels` 為與 `senseIds` 同順序的 0～4 數字字串，`counts` 為各級數量（完成報告比較用） |
| `dates` | `start`、`end`（`YYYY-MM-DD`，臺灣時間）、`examDate`、`examId`（官方日期 ID，例 `gsat-116`；自訂為 `null`）、`finalDays` |
| `load` | `minutes`、`newPerDay`、`reviewCap`（0＝不限）、`quizPerDay`、`errorsPerDay`、`focusPerDay`、`finalPerDay`、`weekdays`（0＝星期日）、`restDays`、`pauses`（`{from,to,auto}`，`to:null` 表示暫停中） |
| `tasks` | 每日任務開關：`review`、`new`、`quiz`、`errors`、`original`、`polysemy`、`fav` |
| `via`、`priority`、`rebalance`、`finalAllowNew`、`reminders` | 新字義學習方式、優先順序、`auto`／`fixed`、考前是否學新字義、是否顯示提醒 |
| `status` | `active`／`paused`／`completed`／`archived`（`statusBefore` 記錄封存前的狀態） |
| `pausedAt`、`completedAt`、`archivedAt`、`createdAt`、`updatedAt` | 時間戳記（毫秒） |
| `history` | 修改紀錄 `{at, type, note}`（最多 200 筆；建立、編輯、暫停、恢復、日曆調整、完成、封存…） |
| `completion` | 標記完成時的摘要（完成一輪數、熟練數、學習天數、有效時間、測驗正確率） |

計畫數量上限 30 個（含已封存）。

### 8.3 `meta`

| 鍵 | 內容 |
|---|---|
| `planDay:<計畫ID>:<YYYY-MM-DD>` | 每日任務紀錄：`type`（study／final／rest／paused／before／after）、`tasks:[{id,key,target,done}]`（`id`＝`計畫ID:日期:任務`）、`minutesPlanned`、`activeMs`、`quiz`、`progress`（範圍、完成一輪、熟悉度分布）、`review`、`errors`、`pace`、`projectedFinish`、`onTrack`、`finalized` |
| `plannerSettings` | `primaryId`（主要計畫）、`reminders`（網站內提醒開關）、`dismissedDay`、`calendarMode`（week／month） |
| `plannerMigration` | `{version:1, at, note, plans}`：Phase 6 首次啟動紀錄 |

每日紀錄的寫入規則：今天的紀錄隨學習即時更新；**過去的日子以最早定下的目標為準**，完成量取較大值（同一來源推算，不會重複累加）；
沒有開啟網站的日子不會補寫紀錄。

### 8.4 localStorage／sessionStorage

| 鍵 | 內容 |
|---|---|
| `vocab6000Lab.planner.v1` | 備援：進行中／暫停中的計畫、計畫設定、最近 60 天的每日紀錄。IndexedDB 無法使用時改為主要儲存（全部計畫＋最近 400 筆每日紀錄）；IndexedDB 被清除時，啟動時以此寫回 |
| `vocab6000Lab.planner.migration.v1` | 只有在沒有 IndexedDB 時使用，內容同 `plannerMigration` |
| sessionStorage `vocab6000Lab.planner.handoff.v1` | 從計畫開始任務時，把字義清單交給單字卡／智慧複習（同一分頁、60 秒內有效、讀取一次即刪除；不是學習紀錄） |

自我測驗沿用 Phase 5 的 `vocab6000Lab.quiz.handoff.v1`（新增 `mode:"plan"`：依指定字義與題數出混合題型練習）。
智慧複習的進度（`vocab6000Lab.srs.session.v1`）新增可省略欄位 `kind:"plan"`、`planId`、`planTask`、`practiceNotDue`；
單字卡進度的 `origin` 新增可省略的 `{planId, task}`。舊版進度檔沒有這些欄位時照常讀取。

### 8.5 跨分頁同步

- `BroadcastChannel('vocab6000-lab-planner')`（不支援時改用 `storage` 事件）：一個分頁修改計畫後，其他分頁重新讀取。
- 儲存計畫時比對修訂號（`rev`），避免兩個分頁互相覆蓋；每日紀錄以合併方式寫入。

### 8.6 匯出／匯入（`formatVersion: 4`）

```json
{
  "format": "vocab6000-lab/progress",
  "formatVersion": 4,
  "app": { "name": "Vocabulary 6000 Lab", "phase": 6 },
  "counts": { "…": "…", "studyPlans": 2, "planDays": 14 },
  "…": "（v3 的全部欄位）",
  "planner": {
    "version": 1,
    "plans": [ { "id": "PMJ3K2A9X1QZ", "rev": 3, "name": "準備學測", "goal": "gsat", "senseIds": ["R111-0001-O", "…"], "…": "…" } ],
    "days": [ { "key": "planDay:PMJ3K2A9X1QZ:2026-12-14", "planId": "PMJ3K2A9X1QZ", "day": "2026-12-14", "tasks": [ { "key": "new", "target": 20, "done": 12 } ], "…": "…" } ],
    "settings": { "primaryId": "PMJ3K2A9X1QZ", "reminders": true, "calendarMode": "week" },
    "migration": { "version": 1, "at": 1765684800000 }
  }
}
```

- **合併**：同一計畫保留修訂號較新的版本；同一天的每日紀錄合併（目標以較早定下的為準、完成量取較大值）；重複匯入同一份檔案不會增加任何紀錄。
- **覆蓋**：檔案有 `planner` 區塊時，先清除目前的計畫再匯入；**檔案沒有 `planner`（v1～v3 舊版備份）時，目前的計畫保留**，匯入對話框會說明。
- 格式不正確的計畫或每日紀錄逐筆略過並顯示筆數；`formatVersion` 大於 4 時拒絕匯入並請先更新網站。
- 舊版網站（v5.0.0 以前）無法匯入 v4 備份（會提示先更新網站），不會遺失資料。


## 9. Phase 7：個人學習分析

指標公式與規則見 [`ANALYTICS-METRICS.md`](ANALYTICS-METRICS.md)。程式：`js/analytics/astore.js`（唯一讀寫分析資料的模組）、`js/analytics/engine.js`（計算與快取）。

### 9.1 原則

- 資料庫仍為 `vocab6000-lab` **v1**；不新增資料表、不升級、不重設。
- 分析**只讀取** `senseStates`、`entryStates`、`reviewLogs`、`reviewStates`、`quizResults`、`studyPlans`、`meta`（測驗紀錄、錯題本附註、`planDay:*`），從不寫入。
- 唯一新增的紀錄是**每日熟悉度快照**：Phase 7 之前熟悉度只保存「目前的值」，沒有每天的歷史，因此舊的日子在介面上標示「資料不足」，不會回推或虛構。
- 從未學習過的全新瀏覽器（所有字義都是「尚未學習」且沒有任何快照）**不寫入任何快照**；只會有一筆 `analyticsMigration` 版本標記。
- 清除所有學習紀錄（個人設定）時一併清除快照；分析頁的介面設定（期間、篩選）保留。

### 9.2 `meta`

| 鍵 | 內容 |
|---|---|
| `analyticsDay:<YYYY-MM-DD>` | 每日熟悉度快照（臺灣日期）：`{ day, v:1, order, n, levels, counts:[5], createdAt, updatedAt }`。`levels` 是字串，每個字義一個字元（`0`～`4`），依 `order` 指向的字義順序排列；`counts` 為各級數量 |
| `analyticsOrder:<雜湊>` | 快照使用的字義順序：`{ hash, ids:[senseId…] }`。`hash`＝字義 ID 排序後的 FNV-1a 32 位元雜湊＋`-`＋字義數（例：`703d84ae-2616`）。字庫日後新增字義時會產生新的順序，舊快照仍以舊順序對應，字庫找不到的字義略過 |
| `analyticsMigration` | `{ version:1, at, note }`：Phase 7 第一次啟動的紀錄（只新增，不改動任何既有資料） |

**寫入規則**：熟悉度改變（單字卡、智慧複習、字庫標記、匯入）後約 2.5 秒、離開頁面時與跨過臺灣午夜時，記錄「今天」的快照；
**只有今天的快照會被更新，過去的日子不再改寫**（裝置時間被調回過去時，也不會覆蓋已存在的較晚快照）。一天一筆，約 2.6 KB。

### 9.3 localStorage

| 鍵 | 內容 |
|---|---|
| `vocab6000Lab.analytics.v1` | 備援：最近 30 天的快照與順序。IndexedDB 無法使用時改為主要儲存（最近 180 天） |
| `vocab6000Lab.analytics.migration.v1` | 只有在沒有 IndexedDB 時使用，內容同 `analyticsMigration` |
| `vocab6000Lab.analytics.settings.v1` | 分析頁介面設定：`range {key, from, to}`、`filters {years, parts, pos, kinds, plan, types}`、`gran`、`heat {metric, span}`、`planId`、`report {title, sections}`。不是學習紀錄，不會匯出 |

### 9.4 跨分頁同步

`BroadcastChannel('vocab6000-lab-analytics')`：一個分頁寫入快照或匯入後，其他分頁重新讀取。同一天只保留一筆快照；兩個分頁寫入同一天時，內容都是當下資料庫中的熟悉度，以最後寫入者為準，不會改寫其他日子。
其他統計由既有紀錄即時計算，紀錄改變（評價、復原、匯入、清除、計畫變更、跨日）時清除快取並重新計算。

### 9.5 匯出／匯入（`formatVersion: 5`）

```json
{
  "format": "vocab6000-lab/progress",
  "formatVersion": 5,
  "app": { "name": "Vocabulary 6000 Lab", "phase": 7 },
  "counts": { "…": "…", "analyticsDays": 12 },
  "…": "（v4 的全部欄位）",
  "analytics": {
    "version": 1,
    "orders": { "703d84ae-2616": ["R111-0001-O", "…"] },
    "days": [ { "day": "2026-12-14", "v": 1, "order": "703d84ae-2616", "n": 2616, "levels": "0012…", "counts": [2441, 40, 40, 50, 45], "createdAt": 1765674000000, "updatedAt": 1765677600000 } ],
    "migration": { "version": 1, "at": 1765674000000 }
  }
}
```

- **合併**：只補上目前沒有的日子；已有的日子保留本機紀錄。重複匯入同一份檔案不會增加任何紀錄。
- **覆蓋**：檔案有 `analytics` 區塊時，先清除目前的快照再匯入；**檔案沒有 `analytics`（v1～v4 舊版備份）時保留目前的快照**，匯入對話框會說明。
- 匯入後依新的熟悉度重新記錄「今天」的快照。格式不正確的快照逐筆略過並顯示筆數；`formatVersion` 大於 5 時拒絕匯入並請先更新網站。
- 舊版網站（v6.0.0 以前）無法匯入 v5 備份（會提示先更新網站），不會遺失資料。

### 9.6 學習報告

報告（JSON 格式 `vocab6000-lab/analytics-report` v1、CSV、列印版）只在學生按下按鈕時於本機產生並下載，**不儲存在網站中、不會自動傳送給任何人**；
不包含姓名、班級等個人資料（標題為選填）。JSON 欄位：`format`、`version`、`title`、`generatedAt`、`range`、`scope`、`site{name,version}`、`sections`、
`metrics:[{section, metric, value, denominator, unit, display}]`、`words:[{word,pos,gloss,kind,year,reason}]`、`privacy`。

## 10. Phase 8：我的單字本、筆記、標籤、備份 v6、PWA

### 10.1 原則
- **IndexedDB 版本仍是 1**（`vocab6000-lab`）。`wordLists` 物件倉庫在 Phase 2 就已建立（保留給自訂單字本），Phase 8 才開始使用，不需要升級資料庫。
- 單字本、筆記、標籤只保存「詞條 ID（`E00001`）／字義 ID（`R111-0001-O`）」的參照，不複製字庫文字；字庫 `lexicon.json` 從不寫入。
- 單字本、標籤本身沒有任何熟悉度、排程或測驗紀錄；同一個字義可在多個單字本，全站統計（熟悉度、分析、計畫）不會重複計算。
- 刪除單字本、標籤或筆記只刪除它本身，不影響熟悉度、收藏、作答、排程、測驗、計畫。刪除以「墓碑」（`deleted: true`＋`updatedAt`）記錄，讓備份合併時不會把已刪除的項目又合併回來。
- 合併規則：同一個 ID 以 `updatedAt` 較新的為準，不累加（`js/mine/model.js` 的 `mergeMap`）。

### 10.2 `wordLists`（keyPath `id`）
```json
{ "id": "LMXJBHMG86XRRNK", "name": "第 3 課補充單字", "desc": "", "archived": false, "deleted": false,
  "items": [{ "k": "e", "id": "E00123", "at": 1797000000000 }, { "k": "s", "id": "R113-0042-X2", "at": 1797000000000 }],
  "origin": { "from": "library", "note": "" }, "createdAt": 1797000000000, "updatedAt": 1797000000000 }
```
- `k: 'e'` 代表整個詞條（目前與未來的全部字義）；`k: 's'` 代表單一字義。加入詞條時會移除同詞條的個別字義項目；移除詞條中的一個字義時，會把詞條項目展開成其他字義。
- 上限：200 個單字本、每本 3,000 項、名稱 40 字、說明 300 字（`model.js`）。
- 智慧單字本（`smart:fav` 等 10 個）與標籤清單（`tag:T-exam`）不儲存，每次由紀錄即時計算（`js/mine/smart.js`）。

### 10.3 `meta`
| key | 內容 |
|---|---|
| `mineNotes` | `{ "e:E00123": { t, f: { note, mnemonic, meaning, teacher, confusable, collocation, reflection }, ex: [{ en, zh }], createdAt, updatedAt } }`；每欄最多 2,000 字、自訂例句最多 5 句。 |
| `mineTags` | `{ v: 1, defs: { "T-exam": { id, name, color, preset, deleted, updatedAt }, "TABC123": {…} }, links: { "e:E00123": { t: ["T-exam"], u } } }`；預設標籤 10 個（`T-essay`、`T-rare`、`T-confuse`、`T-spell`、`T-poly`、`T-multipos`、`T-prep`、`T-teacher`、`T-exam`、`T-again`），自訂標籤最多 60 個、名稱 16 字、顏色 `#RRGGBB`。 |
| `safetyBackup` | 匯入（合併或覆蓋）前自動保存的完整備份 `{ at, reason, siteVersion, data }`，只保留最近一份；可在「資料與隱私」還原或下載。清除紀錄時一併刪除。 |

### 10.4 localStorage（全部以 `vocab6000Lab.` 開頭）
| key | 內容 |
|---|---|
| `mine.v1` | 單字本、筆記、標籤的備援複本（IndexedDB 無法使用或資料遺失時還原）。新使用者在建立第一個單字本、筆記或標籤之前不會寫入。 |
| `voice.v1` | 音高、音量、自動朗讀的內容與間隔、循環。口音、語音、速度、重複次數沿用 `flashcards.v1`。 |
| `guide.v1` | 新手指南看到第幾步、是否完成／跳過（不含個人資料）。 |
| `backupMeta.v1` | `{ lastExportAt, lastImportAt, snoozeUntil, remindDays, welcomeDismissed }`：備份提醒用。`remindDays`（Phase 8.1）為提醒間隔天數 7／14／30，0＝不提醒，沒有時預設 7；`welcomeDismissed`（Phase 8.1）為按「我是第一次使用」的時間，之後不再顯示首次匯入卡片。這兩個欄位只存在本機，不寫入備份檔。 |
| `tools.v1` | 列印與朗讀頁的選項（範圍、版型、顯示欄位、字體、欄數等）。 |
| `pwa.v1` | `{ installedAt, lastInstallError, lastCheck }`。 |
| `settings.v1` 新欄位 | `showNotes`（預設 true）、`motion`（`system`／`reduce`／`full`，預設 `system`）、`homeTools`（`open`／`closed`／`null`＝依裝置：手機收合、電腦展開）。**Phase 5.2**：`homeDetails`（`open`／`closed`／`null`＝預設收合）＝首頁「詳細學習統計」是否展開；選填欄位，舊設定或舊備份沒有時沿用預設，舊版網站讀到時會忽略。Phase 5.2 首頁改版 (學習總覽) 後 `homeTools` 不再使用、設定頁也移除該選項，但欄位保留，以相容舊設定與舊備份。不新增任何 localStorage 鍵或 IndexedDB 資料表。 |

sessionStorage：`vocab6000Lab.pwa.updating`、`vocab6000Lab.pwa.reloadedAt`、`vocab6000Lab.pwa.snooze`（更新流程防重複重新載入、稍後更新），只在同一個分頁有效。

### 10.5 跨分頁同步
- BroadcastChannel `vocab6000-lab-mine`：一個分頁修改單字本、筆記或標籤，其他分頁重新讀取。
- 寫入 `wordLists` 時若 IndexedDB 中的版本較新（其他分頁剛改過），以較新的為準，不覆蓋。

### 10.6 匯出／匯入（`formatVersion: 6`）
完整說明見 `docs/BACKUP-FORMAT.md`。新增區塊：
- `app: { name, version: "8.0.0", phase: 8 }`
- `mine: { version: 1, lists: [...], notes: [...], tagDefs: [...], tagLinks: [{ k, t, u }] }`
- `prefs: { voice: {...} }`
- `flashcardSession`：只有進行中的單字卡練習才會備份。
- `integrity: { algorithm: "SHA-256", scope: "JSON.stringify(backup without integrity)", sha256 }`
- 可匯入 v1～v6；v7 以上拒絕（請更新網站）。合併時作答、測驗、計畫、每日快照以唯一 ID 去除重複；單字本、筆記、標籤以 `updatedAt` 較新者為準。

### 10.7 Service Worker 快取
- Cache Storage 名稱 `vocab6000-lab-<版本>-<組建>`，只存放網站檔案（見 `docs/PWA.md`）。
- 學習紀錄從不放進 Cache Storage；Service Worker 不讀寫 IndexedDB／localStorage；清理時只刪除 `vocab6000-lab-` 開頭的舊快取。
