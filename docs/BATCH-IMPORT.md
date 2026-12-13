# 標準化批次匯入指南 (Phase 3.4)

適用：ChatGPT 交付正式教材及題庫 (Schema 1.0.1) → Howard 核准 → 學生網站。
工具：`tools/import_batch.py` (匯入、鎖定、移入)、`tools/approve_batch.py` (核准)、`tools/authorize_rules.py` (Derived 授權)、`tools/content_progress.py` (進度與下一批清單)。
格式規範仍以 `docs/content-import-guide.md` (1.0.1) 為準，本文件只說明流程。

## 1. 原則

- 一批只含一個官方級別；教材建議 100 詞條、最多 200；題庫每批最多 500 題。
- 下一批詞條依官方 ID 順序，由 `python3 tools/content_progress.py --next 100 --zip next-content-batches.zip` 產生清單 (JSON／CSV)，已完成或在待審區的詞條不會重複列入。Pilot 100 詞條不得重新匯入。
- 機械驗證通過 ≠ 英文品質通過。自然度、CEFR、字義正確性、答案唯一性、誘答品質，須由 ChatGPT 審查並由 Howard 核准。
- 只有 Howard (`--by "Howard Chang"`) 可以核准、鎖定及移入正式教材。工具不產生、不修改任何英文內容。
- 模擬 (createdBy 以 MOCK 開頭) 批次一律拒絕進入正式 `content/` 及 `data/`。

## 2. 流程 (17 步)

| # | 步驟 | 指令／負責 |
|---|---|---|
| 1 | 產生下一批詞條清單 | `python3 tools/content_progress.py --next 100 --zip next-content-batches.zip` |
| 2 | ChatGPT 依清單編寫教材 (B-L{n}-NNN)，狀態最高 ai-reviewed | ChatGPT |
| 3 | ChatGPT 依核准後教材編寫 Authored 題庫 (QB-L{n}-NNN，001～899) | ChatGPT |
| 4 | 交付 JSON 或 ZIP (ZIP 內非 JSON 檔略過；拒絕路徑穿越) | ChatGPT → Howard |
| 5 | 試跑檢查，不寫入任何檔案 | `python3 tools/import_batch.py stage <檔案> --dry-run` |
| 6 | 匯入待審區 `content/staging/<importId>/` (不進 git，學生網站不受影響) | `python3 tools/import_batch.py stage <檔案…> [--import-id ID] [--report-dir 資料夾]` |
| 7 | 閱讀審查摘要 `review-summary.md` (來源 SHA-256、統計、錯誤、警告) | Howard |
| 8 | 有錯誤：退回 ChatGPT 修正後重新交付 (不可手動改待審檔後直接核准) | ChatGPT |
| 9 | 核准教材：整批 `--all`，或部分 `--ids 詞條或字義 ID…` | `python3 tools/approve_batch.py content/staging/<ID>/batches/L1/B-L1-001.json --by "Howard Chang" --all` |
| 10 | 核准題目：逐題 `--ids`，或確認整批後 `--all` (字義未核准的題目自動略過) | `python3 tools/approve_batch.py content/staging/<ID>/questions/L1/QB-L1-001.json --by "Howard Chang" --ids Q-…` |
| 11 | 鎖定核准版本 (記錄每個檔案 SHA-256)；可同時暫緩個別題目 | `python3 tools/import_batch.py lock <ID> --by "Howard Chang" [--hold Q-… --reason "…"]` |
| 12 | 移入前試跑 | `python3 tools/import_batch.py promote <ID> --by "Howard Chang" --dry-run` |
| 13 | 移入正式教材並建置 (原子操作) | `python3 tools/import_batch.py promote <ID> --by "Howard Chang"` |
| 14 | 工具自動執行：複製到 content/ → 產生 Derived 候選題 (待審) → 建置 data/ (含重建驗證) → 離線清單 → 一致性檢查 → 單元測試 | 自動 |
| 15 | 檢查批次報告 `content/staging/<ID>/batch-report.md` 及匯入紀錄 `content/review/imports/<ID>.json` | Howard |
| 16 | Derived 候選題審查後，依範圍授權 (逐題雜湊鎖定) | `python3 tools/authorize_rules.py --levels 1 --rules R-meaning-choice --by "Howard Chang"` 或 `--questions …` |
| 17 | 建立分支、提交 (git diff 確認)、建立 PR；Howard 確認後合併 | Claude → Howard |

其他指令：`list` (列出待審批次)、`discard <ID>` (放棄未移入的待審批次)。

## 3. 自動檢查項目 (stage 及 promote 時)

| 類別 | 檢查 |
|---|---|
| 檔案 | UTF-8 JSON、format／schemaVersion 1.0.1、ZIP 路徑安全、來源及 ZIP SHA-256 記錄 |
| Schema | vocabulary-content／question schema 全部欄位 |
| 官方詞條 | entryId 在 6,012 詞條內、詞頭、級別、官方詞性 (例外需 officialPosException) |
| 批次 | batchId 格式、級別一致、一批一級別、大小上限、批次 ID 未在正式 content/ 或待審區出現 |
| ID | 同批及跨批 (正式、待審區、同一次匯入) 不重複；已完成詞條 (含 Pilot) 不可重複匯入；題庫 900～999 保留給 Derived |
| 修訂 | -Rnn 必須有 supersedes 且被取代批次存在；內容有變 revision 必須增加、不可倒退；不可刪除既有 ID (改用 retired) |
| 教材內容 | 例句字數範圍、目標字出現在例句、半形括號、「你」用於翻譯、同義字義群組等 (validate_content 規則) |
| 題目 | dependsOn 與目前教材 revision 一致、選項唯一、正解在選項中、誘答不同字義群組、同音字、題幹重複、正解位置分布 |
| 核准 | approved 必須由 Howard 以工具寫入；鎖定後檔案被修改 → promote 拒絕 |

## 4. 核准模式

| 模式 | 作法 |
|---|---|
| 整批 | `approve_batch.py … --all` |
| 部分 | `--ids` 指定詞條 (含其全部字義) 或個別字義；未核准者留在 ai-reviewed，不會進入學生網站 |
| 指定題目 | 題庫只能 `--ids` 逐題，或 Howard 明確確認整批後 `--all` |
| 暫緩 | `lock --hold Q-… --reason`：撤回該題核准、移入時加入 `content/authored-holds.json` |
| 修訂後重新核准 | ChatGPT 交付 -Rnn 修訂批次 (revision+1) → 重新 stage、核准、鎖定 |
| 版本／雜湊鎖定 | lock 記錄核准後 SHA-256；Derived 授權記錄逐題雜湊，內容改變即失效 |
| 失敗／衝突報告 | stage／promote 失敗時列出錯誤代碼及 ID；`--report-dir` 另存 JSON 與 Markdown |

Derived 授權不會自動延伸到新教材：`authorize_rules.py --levels/--rules` 會把授權當下已審查的候選題逐題記錄雜湊，之後新匯入詞條產生的候選題仍是待審，須另外審查授權。

## 5. 原子性及中斷復原

- `stage`：先寫到暫存資料夾，全部完成後一次改名；檢查失敗時不寫入任何檔案。
- `promote`：開始前把 content/batches、questions、derived、authored-holds.json、review/imports、data/、sw.js 備份並寫入交易紀錄；任何一步失敗都完整還原。
- 中斷 (例如關閉終端機)：下一次執行任何 `import_batch.py` 指令，會先依交易紀錄自動還原到 promote 之前的狀態，之後可重新執行。

## 6. 測試

`python3 tests/batch/test_import_batch.py` 在暫存的 repo 複本中測試 16 種情境：dry-run、正常單批、多批 (ZIP 教材＋題庫)、重複批次、部分重複 ID、Schema 錯誤、官方詞條錯誤、修訂衝突、dependsOn 不符、未核准教材／題目、部分核准、鎖定後修改、重建、失敗還原、中斷復原、重新執行、模擬資料污染。

## 7. 停用已上線字義 (retired) 的資料相容性標準

Phase 4 第二輪 (chest S003 併入 S002) 起適用於所有教材修訂。把曾經上線的字義改為 `retired` 時：

1. 保留原始 senseId、revision 及內容，不刪除、不重新編號，不把學生紀錄強制遷移到其他字義。
2. 學生端 (data/) 不再包含該字義：不進入新的單字卡、複習排程、測驗範圍、錯題重測及題庫；引用它的題目由 dependsOn 擋下或移除，Derived 候選重建後自動排除。
3. 學生既有紀錄 (熟悉度、收藏、FSRS 排程及評價紀錄、測驗作答、錯題筆記、自訂單字本項目、個人筆記、標籤、學習分析快照、備份) 一律原樣保留；統計只計有效字義 (既有規則)。
4. promote 後、建立 PR 前必須執行永久回歸測試：

```
node tests/e2e/retired-sense.mjs                          # 只差在停用這件事：舊批次核准版本 → 停用 (自動找出所有曾上線後停用的字義)
node tests/e2e/retired-sense.mjs --old-ref origin/main    # 實際升級：上一個正式版本 (程式＋資料) → 目前版本
node tests/e2e/retired-sense.mjs --site _site             # 部署產物
```

測試在舊版網站 (Service Worker 已安裝) 建立上述各類紀錄，換成新版並完成 Service Worker 更新後，檢查 IndexedDB／localStorage 逐筆保留、
各頁面無錯誤或空白、新流程不含停用字義、未完成的舊複習回合可繼續 (停用字義卡片提示「已不在目前的字庫中」並可跳過)、統計、備份匯出及新裝置匯入、離線重新開啟。
任何一項失敗即停止合併及部署。
