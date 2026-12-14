# Vocabulary 6000 Lab｜Phase 5.0 架構稽核報告 (PHASE5_ARCHITECTURE_AUDIT)

- 稽核基準：main `5ce2398` (PR #28 合併) ＝ 標籤 `v0.15.6` (`9a5e142`) 的網站程式與資料。兩者 `data/`、`js/`、`css/`、`tools/`、`tests/`、`schema/`、`docs/` 的 git tree 完全相同，差異只有 `content/review/phase4-final-remediation/` 5 個結案紀錄檔。
- 方法：實際閱讀原始碼 (js 91 檔 25,701 行、css 8 檔 3,100 行、tools 14 支 3,985 行、tests 19 檔 3,968 行)，重跑資料檢查、Derived 重新組題、本機建置及 Playwright／axe 量測。README、結案報告與先前對話只作為對照，不作為判定依據。
- 本階段為唯讀：沒有修改正式網站、教材、題庫、固定 ID、學習紀錄、版本號，也沒有部署。

## 1. 整體架構

### 1.1 資料流 (教材 → 學生網站)

| 層 | 位置 | 說明 | 稽核結果 |
|---|---|---|---|
| 官方詞條 | `content/official/Vocabulary6000_CEEC108_official.json` | 6,012 詞條 (每級 1,002)，唯一詞條來源 | 一致 |
| 來源層 | `content/batches/L{n}/` (98 檔，有效 66、被取代 32)、`content/questions/L{n}/`、`content/derived/L{n}/` (142 檔) | Schema 1.0.1；ChatGPT 編寫、Howard 核准；Derived 由程式組題 (pending) | 固定 ID 無重複；dependsOn 35,771 筆全部有效 |
| 規則與決定 | `content/quiz-rules.json`、`derived-pinned.json`、`derived-holds.json`、`derived-answer-variants.json`、`authored-holds.json`、`content/review/*` | 授權、暫緩、例外、等效覆蓋、各輪紀錄 | 授權 4 題 (配對)；Derived 暫緩 11；Authored 暫緩 31；Assessment Hold 139 |
| 驗證層 | `tools/v6klib.py`、`validate_content.py`、`build_derived.mjs --check`、`verify_runtime.mjs` | Schema、官方詞條、revision、dependsOn、授權雜湊 | 本機重跑全部通過 |
| 執行期層 | `data/` (118 檔，`tools/build_data.py` 產生) | 只含已核准教材、已核准／已授權題目；manifest 記錄每檔 SHA-256 | 10,994 題逐題重建一致 |
| 離線層 | `sw.js` (GENERATED 區塊由 `tools/build_offline.mjs` 產生) | 核心 118 檔 3.69 MB＋分級 108 檔 22.08 MB | 與目前檔案一致 |
| 部署層 | `tools/build_site.mjs` 白名單 → GitHub Actions → Pages | PR 只檢查；main 才部署 | run 49355055837 成功；build `849aa68658d8`＝本機 |

### 1.2 前端架構

- 原生 ES Modules，無打包工具、無框架、無外部 CDN；`js/app.js` 以 hash 路由載入 11 個頁面 (`js/nav.js` ROUTES)。
- 每個學習引擎各自擁有儲存，彼此只讀不寫：

| 引擎 | 儲存 (IndexedDB `vocab6000-lab` v1) | 寫入者 | 讀取者 |
|---|---|---|---|
| 熟悉度／收藏 `js/store.js` | `senseStates`、`entryStates`＋localStorage 快照 | 字庫、單字卡、智慧複習、測驗結果頁 (學生手動) | 全站 |
| 作答紀錄 `js/reviewlog.js` | `reviewLogs` (flashcards／srs) | 單字卡、智慧複習 | FSRS、分析、計畫 |
| FSRS `js/srs/*` | `reviewStates` (由 reviewLogs 重播) | 智慧複習 | 測驗範圍 (到期)、分析、計畫、單字本 |
| 測驗 `js/quiz/qstore.js` | `quizResults`、`meta quizAttempt:*／quizNotes／quizLists…` | 測驗 | 錯題本、弱點、分析、計畫、單字本 |
| 計畫 `js/planner/pstore.js` | `studyPlans`、`meta planDay:*` | 學習計畫 | 首頁、分析 |
| 分析 `js/analytics/astore.js` | `meta analyticsDay:*` | 分析引擎 (每日快照) | 分析 |
| 單字本 `js/mine/mstore.js` | `wordLists`、`meta mineNotes／mineTags` | 我的單字本 | 全站範圍選擇 |
| 備份 `js/backup.js` | 彙整以上全部 (formatVersion 6) | 學生匯入 | — |

- 跨分頁：BroadcastChannel (`vocab6000-lab*`)＋交易內「先讀後寫」；測驗與複習有分頁擁有者心跳。
- 相容層：`js/data.js` 把 GSAT Vocabulary Lab 引擎原本的「年度」維度映射為官方級別 (`sense.year = entry.ceecLevel`、`e._.years = [ceecLevel]`)，讓熟悉度、FSRS、測驗、計畫、分析引擎原封沿用。

### 1.3 題庫引擎

```
types.js (13 題型定義，key 不可改)
  └ bank.js：依「級別×題型」載入 data/quiz/L{n}/<type>.json (authored: defaults；derived: derived-ref＋lex 延遲解碼)
       └ builder.js：scopeSenses → availability → buildQuiz(plan{cfg, scope, avail, seed, senseOrder, preferType, onlyOrdered})
            ├ 題型配額 (可用題數少者先分配)、每字義一題、同詞條避免、題幹／dedupeGroup 去重、答案位置平衡
            └ snapshot (題目快照存入測驗紀錄)
       runner.js／results.js：作答、計時、草稿、評分 (scoring.js、answer.js)
       qstore.js：quizResults (每題每字義一筆) → notebook.js (錯題本、弱點清單) → analytics／planner／mine
```

- 選題策略的擴充點已經存在：`plan.senseOrder` (字義優先順序)、`plan.preferType` (偏好題型)、`plan.onlyOrdered`。錯題重測、弱點測驗、學習計畫、單字本都經這三個參數進入同一個 `buildQuiz`。Phase 5.4 應在這裡加策略，而不是另寫組卷引擎。

### 1.4 FSRS

- `vendor/ts-fsrs-5.4.2` (FSRS-6，MIT，本地檔案)；`js/srs/fsrs.js` 固定參數 `request_retention 0.9`、`maximum_interval 365`、`enable_fuzz`、`learning_steps ['1m','10m']`，`PARAMS_ID = vocab6000-fsrs6-default-r90-max365-v1`。
- 排程由事件重播：智慧複習正式評價＋第一次智慧複習前符合條件的單字卡紀錄 (SEED_RULES)。`reviewStates` 可隨時由 `reviewLogs` 重建。
- `js/srs/evidence.js`：`SCHEDULE_FROM_QUIZ = false` (Howard 已確認：測驗結果不影響熟悉度與排程)；`quizToEvent()` 已預留。

## 2. 稽核發現 (依嚴重度)

| 編號 | 嚴重度 | 發現 | 證據 | 建議處理階段 |
|---|---|---|---|---|
| A-01 | P0 | 新使用者開啟自我測驗時，預設題型是「英翻中」(meaning-choice)，該題型未開放 → 可用題數 0、「開始練習」停用，學生要自己改選題型才能測驗 | `js/quiz/builder.js` defaultConfig `types: ['meaning-choice']`；本機 Playwright 實測 (摘要「可用題數 0」、提示「所選題型在目前範圍沒有可用題目」)，截圖 `uiux/shots/mobile-light-quiz-default-new-user.png` | 5.1 (隨 Derived 開放一併處理) 或 5.2 |
| A-02 | P0 (開放拼字類前) | 輸入題答案判定與候選題規格不一致：(1) 題目 `answerVariants` (accepted:false) 執行期不使用，由全域「接受英美拼法」(預設開) 決定，例：center 題輸入 centre 判正確；(2) 16 題 reasonZh「字母數提示為 N，只接受…」，但 centre、cosy、civilisation 等變體字母數相同；(3) Derived 題沒有 lemma／group，「不適當詞形」判定不作用 | `js/quiz/derived-ref.js` toRuntime 不帶 answerVariants／lemma／group；`js/quiz/scoring.js` 只傳 acceptedAnswers；`answer.js` US_UK 對照表；候選題 SP／LS 各 16 題 | 5.1 (Gate) |
| A-03 | P0 (授權前) | Derived 組題引擎與授權工具不讀 Assessment Hold：139 個暫不出題字義上仍有 661 題候選題 (英翻中 97、中翻英 127、拼字 115、填空 120、聽音辨義 2、聽音拼字 103、詞性 94、配對 3)。目前全部 pending 未外流，但若以 `--levels/--rules` 整批授權會一併開放 | `tools/build_derived.mjs` 只讀 derived-holds；`assessment_holds_index.json` 說明「不授權 Derived 候選題」；本次統計 | 5.1 (Gate) |
| A-04 | P1 | 題庫快取以「題型＋字義」為鍵，同字義同題型有 2 題以上時只保留第一題：74 題已核准 Authored 題目學生永遠抽不到 (克漏字 26、介系詞 48)。覆蓋率不受影響 (字義仍有題)，但題目重複練習時固定同一題 | `js/quiz/bank.js` fetchType `if (!m.has(key)) m.set(key, q)`；本次逐檔統計 | 5.4 |
| A-05 | P1 | 熟字僻義字義在中翻英、拼字、填空、聽音拼字、詞性辨識仍產生候選題 (扣除暫不出題後 771／660／703／624／721 題)；英翻中、聽音辨義、配對已依規則排除。是否開放屬教學決定 | `tools/build_derived.mjs` genWordChoice／genSpelling／genClozeTyping／genPos 未檢查 rare | 5.1 (Howard 決定) |
| A-06 | P1 | 混合測驗 (mixed) 使用「所有已開放題型」平均配額；Derived 一旦授權就會立即進入混合測驗與學習計畫測驗，題型比例會大幅改變 (Derived 題數遠多於 Authored) | `builder.typesFor` mode≠custom 時取全部可用題型 | 5.1 (開放策略)／5.4 |
| A-07 | P1 | 「歷屆高頻」相關功能在本站永遠為空或無作用：弱點清單 highfreq、智慧單字本、學習計畫「歷屆高頻優先」(預設開)、分析建議都以 `e._.years.length ≥ 2` 判斷，但每個詞條只有 1 個官方級別 | `js/data.js` `years: [e.ceecLevel]`；`notebook.js`、`planner/insights.js`、`views/analytics.js`；介面已標「對照資料建置中」 | 5.3／5.6 (對照資料未授權前改名或隱藏) |
| A-08 | P1 | 學習邏輯 JS 模組沒有單元測試 (srs/model、quiz/builder、answer、scoring、notebook、planner/calc、analytics/metrics)；JS 單元測試只有 ids-namespace 6 項；E2E (Playwright) 不在 CI | `tests/unit/ids-namespace.test.mjs`；`.github/workflows/pages.yml` | 5.1 起 (每改一個模組先補測試) |
| A-09 | P2 | `node tools/build_derived.mjs --report` 在完整規模輸出 derived-candidates.json 時失敗 (RangeError: Invalid string length)；CSV 正常 | 本次執行紀錄 | 5.1 (審查工具) |
| A-10 | P2 | 文件過時或缺漏：STORAGE.md 第 1～4 節仍為 GSAT ID 範例 (E00012、R111-…、2,616 字義)；ANALYTICS-METRICS.md、PLANNER-RULES.md、QUESTION-BANK.md 被程式／介面引用但不存在；「關於本站」顯示「v0.15.6 (Pilot 100 試行版)」 | `docs/`、`js/site.js` phase | 隨各階段 |
| A-11 | P2 | 學生回饋未啟用：`SITE.feedbackUrl` 為空 (不顯示回饋連結)；`meta quizReports` 預留但介面未使用 | `js/site.js`、`js/quiz/qstore.js` | 5.7 |
| A-12 | P1 (無障礙) | axe-core 4.14 (WCAG 2.2 AA 規則) 本機量測：淺色模式 11 頁全部有 color-contrast 問題 (字庫約 350 個節點、設定 20、測驗 21)；2 個圖示按鈕缺名稱 (字庫、單字本)；匯入檔案欄位缺標籤；列印預覽無法鍵盤捲動 | `uiux/ui-audit.json` | 5.2／5.7 |
| A-13 | P2 | 分級字庫詞條頁有 KK／IPA，但沒有發音按鈕 (單字卡、複習、測驗、工具才有) | `js/views/library.js` 無 speak 呼叫 | 5.2 |
| A-14 | 資訊 | 已授權 4 題配對中，L6 2 題與目前重新組題結果已不同，靠 `derived-pinned.json` 固定版本保留 (機制正常)；任何字義修訂都會使其失效需重審 | build_derived --check：58,802 題重新組題＋2 題 pinned | 5.1 |
| A-15 | 資訊 | 測驗結果不影響 FSRS 排程是 Howard 確認的規則；Phase 5.5 若要連動必須先由 Howard 決定 | `js/srs/evidence.js` | 5.5 |
| A-16 | 資訊 | 每份測驗每字義最多一題；配對題固定 4 組，小範圍測驗很難出到 | `builder.capacity`、`matchingSets` | 5.4 |

## 3. 建置、測試與部署架構

- CI (`.github/workflows/pages.yml`)：`build_data --check` → `build_derived --check` → `build_offline --check` → `check-ui-text` → `check-isolation` → `node --test tests/unit/*.test.mjs` → Python unittest (76 項，約 18 分鐘) → `build_site` 白名單產物 → 只有 main push 部署。最近一次 build job 21.5 分鐘 (上限 35 分鐘)。
- 本機 E2E (Playwright Chromium)：`phase2-quiz.mjs` (13 題型)、`phase3.mjs` (升級、離線、更新原子性、多分頁、快取)、`scenarios.mjs` (統計、響應式、6,012 規模)、`retired-sense.mjs` (停用字義與紀錄相容)、`isolation.mjs` (兩站隔離，需 GSAT lab 複本)；另有 `tests/perf/`、`tests/batch/`。
- 部署驗證：本環境無法開啟 github.io (網路白名單外)，以 Actions run、deployments API 及產物 build 編號比對；Phase 4 正式網站實際操作由 Howard 驗收。

## 4. 效能與資料大小 (本機建置 `/tmp` 複本)

| 項目 | 數值 |
|---|---|
| 核心 (開機背景快取) | 118 檔：raw 3.69 MB、gzip 1.04 MB、brotli 0.95 MB |
| 每級離線檔 | 17～19 檔：raw 3.49～4.10 MB、gzip 0.95～1.06 MB |
| 全部級別 | raw 25.77 MB、gzip 7.02 MB、brotli 5.92 MB |
| 首頁可用時間 (本機、無節流、無 SW) | 桌面 1.67 秒、iPhone 13 模擬 1.44 秒 (108 個請求) |
| Derived 開放的資料成本 | derived-ref 每題只存索引；Phase 3 全規模模擬 (`phase3/perf-results/size/runtime-quiz-size-full.json`)：每級 lex 約 0.96 MB raw／117 KB gzip，題型檔每千題約 10～15 KB raw |

## 5. 結論

1. Phase 1～4 已完成的平台功能 (字庫、單字卡、FSRS、13 題型介面、錯題本、單字本、計畫、分析、備份、PWA、隔離) 全部存在且有測試，Phase 5 不需要也不應重寫。
2. 最大的實際缺口是「Derived 題型開放」：介面與引擎完成，但品質審查、授權流程與 3 個程式前置問題 (A-01、A-02、A-03) 必須先處理。
3. 適性學習 (5.3～5.5) 有完整的資料基礎 (quizResults、reviewLogs、reviewStates、senseStates、analytics 快照)，應擴充既有 `buildQuiz` 計畫參數與分析模組，不新增平行紀錄。
4. 測試基礎需要先補 JS 單元測試，否則 5.3～5.5 修改學習邏輯時缺乏回歸保護。
