# Vocabulary 6000 Lab｜Phase 5.0 既有功能盤點 (PHASE5_EXISTING_FEATURE_INVENTORY)

- 盤點基準：main `5ce2398`＝`v0.15.6` (`9a5e142`) 網站程式。依實際原始碼、資料檔、測試及本機建置判定，不以 README 或先前報告為準。
- 同內容試算表：`PHASE5_EXISTING_FEATURE_INVENTORY.xlsx` (欄位：編號、區塊、功能項目、程式位置、主要資料結構、實作程度、測試覆蓋、已知限制、分類、Phase 5 階段、優先)。
- 「程式位置」行數為 `wc -l` 實數；「測試覆蓋」只列實際存在的測試檔與項目。

## 分類定義

| 分類 | 定義 | 數量 |
|---|---|---|
| EXISTING | 已完整存在，Phase 5 直接沿用，不需修改 (至多文件或文字微調) | 14 |
| ENHANCE | 已存在且可用，Phase 5 在既有程式上擴充或修正，不重寫 | 17 |
| PARTIAL | 程式或介面已存在，但尚未完整啟用 (例如資料未授權、設定未填) | 6 |
| NEW | 目前不存在、Phase 5 需新增 | 2 |
| DEFERRED | 需要 Howard 規則決定或新資料，Phase 5 先不做或待授權 | 2 |
| 合計 |  | 41 |

重要原則：Phase 5 的「Learning Experience & Adaptive Learning Enhancement」中，大部分項目屬於既有功能擴充 (ENHANCE／PARTIAL)。真正需要新寫的只有「Derived 分批審查授權流程工具 (N01 的一部分)」、「適性選題策略 (N02，掛在既有 buildQuiz 的 senseOrder／preferType 上)」及「JS 學習邏輯單元測試 (N05)」。8 種 Derived 題型的介面、判定、組題、執行期重建都已存在 (F10、F13、F15)，屬 PARTIAL，不是新功能。

## 區塊對照 (Howard 指定的 15 個盤點區塊)

| 指定區塊 | 對應項目 |
|---|---|
| 首頁及學習總覽 | F01、F02 |
| 分級字庫、搜尋及篩選 | F03 |
| 詞條頁、例句、搭配詞、衍生字及詞彙辨析 | F04 |
| KK、IPA 及語音朗讀 | F05、F06 |
| 單字卡及熟悉度標記 | F07、F08 |
| 自我測驗及 13 種題型 | F09、F10、F11、F15、F16 |
| 混合測驗及出題引擎 | F12、F13、F14 |
| 錯題本、單字本及學習統計 | F17、F18、F19、F20 |
| 設定、學習目標及個人化選項 | F21、F22 |
| FSRS 複習排程 | F23、F24 |
| 備份及還原 | F25 |
| PWA、Service Worker 及離線學習 | F26 |
| 深色／淺色模式及響應式介面 | F27 |
| 與 GSAT Vocabulary Lab 的資料隔離 | F28 |
| 其他既有功能 (學測對照、工具、教師題庫、回饋、建置工具、測試、部署、文件) | F29～F36 |
| Phase 5 需新增或待決定 | N01～N05 |

## 總表

| 編號 | 區塊 | 功能項目 | 分類 | 階段 | 優先 |
|---|---|---|---|---|---|
| F01 | 首頁及學習總覽 | 學習總覽 Dashboard (進度、今日複習、測驗、計畫、分析摘要、快速入口) | **ENHANCE** | 5.2／5.3 | P1 |
| F02 | 首頁及學習總覽 | 新手使用指南 (可略過小卡片) | **EXISTING** | 5.2 | P2 |
| F03 | 分級字庫、搜尋及篩選 | 分級字庫列表：搜尋、兩層篩選 (詞條層／字義層)、排序、卡片／清單／精簡三種檢視、批次標記、復原 50 步、最近瀏覽位置 | **ENHANCE** | 5.2／5.7 | P1 |
| F04 | 詞條頁、例句、搭配詞、衍生字及詞彙辨析 | 詞條詳細內容：全部字義、例句及翻譯、搭配詞、同義／反義字、衍生字、易混淆字、用法說明 | **EXISTING** | 5.6 (專項訓練可重用) | P2 |
| F05 | KK、IPA及語音朗讀 | KK／IPA 音標顯示 | **EXISTING** | — | — |
| F06 | KK、IPA及語音朗讀 | 英文語音朗讀 (Web Speech API)：單字卡、智慧複習、測驗聽音題、學習工具自動朗讀、設定試聽 | **ENHANCE** | 5.2 | P1 |
| F07 | 單字卡及熟悉度標記 | 互動單字卡 8 種模式 (英翻中、中翻英、一般字義、多重字義、例句挖空、聽音辨義、聽音拼字、混合)、手勢、專注模式、進度接續 | **EXISTING** | 5.2 | P2 |
| F08 | 單字卡及熟悉度標記 | 個別字義熟悉度 0～4、收藏、詞條熟悉度＝字義最低值 | **EXISTING** | — | — |
| F09 | 自我測驗及13種題型 | 測驗設定 → 作答 (練習／考試、三種計時、暫停、草稿接續、多分頁接手) → 結果、完整試卷、重做 | **ENHANCE** | 5.1／5.2 | P0 |
| F10 | 自我測驗及13種題型 | 13 種題型前端介面 (四選一、輸入、配對；聽音播放次數、首字母／字母數提示、例句標示) | **PARTIAL** | 5.1 | P0 |
| F11 | 自我測驗及13種題型 | Authored 題庫 10,990 題 (克漏字 3,183、多義字 4,632、熟字僻義 747、介系詞 815、學測模擬 1,613) | **ENHANCE** | 5.4 | P1 |
| F12 | 混合測驗及出題引擎 | 組卷引擎：範圍篩選、題型配額 (少的先分配)、每字義一題、同詞條避免、題幹／dedupeGroup 去重、答案位置平衡、題目快照 | **ENHANCE** | 5.4 | P1 |
| F13 | 混合測驗及出題引擎 | Derived 執行期重建 (derived-ref＋lex，延遲解碼)、資料版本一致性 (X-V6k-Hash) | **EXISTING** | 5.1 | — |
| F14 | 混合測驗及出題引擎 | 錯題重測 (retest)、弱點測驗 (weakness)：依字義優先順序及上次答錯題型出題 | **ENHANCE** | 5.4 | P1 |
| F15 | 自我測驗及13種題型 | 輸入題答案判定 (正規化、英美拼法、大小寫、詞形、同音字、連字號、編輯距離) 與計分 (配對每組 0.25) | **ENHANCE** | 5.1 | P0 |
| F16 | 自我測驗及13種題型 | 答題回饋與個別誘答解析 | **PARTIAL** | 5.1 | P1 |
| F17 | 錯題本、單字本及學習統計 | 錯題本 (以字義為單位、錯誤原因 11 類、筆記、已改善、隱藏) | **EXISTING** | 5.3 | — |
| F18 | 錯題本、單字本及學習統計 | 我的單字本：自訂單字本、10 個智慧單字本、標籤、個人筆記與例句、一鍵轉為學習／測驗 | **EXISTING** | 5.3 | P2 |
| F19 | 錯題本、單字本及學習統計 | 學習分析 10 分頁 (總覽、熟悉度、各級別、多義字、趨勢與熱力圖、測驗表現 (依題型)、智慧複習、弱點診斷、計畫、報告) | **ENHANCE** | 5.3 | P1 |
| F20 | 錯題本、單字本及學習統計 | 學習計畫 (5 步精靈、每日任務、日曆、弱點推薦、完成報告；FSRS 模擬複習負擔) | **ENHANCE** | 5.5／5.6 | P2 |
| F21 | 個人設定 | 外觀 (主題、字級、動態)、字庫顯示、語音、鍵盤、資料與隱私、離線與 App、使用指南、關於本站 | **ENHANCE** | 5.2／5.7 | P2 |
| F22 | 個人設定 | 學習目標 (每日新字義、複習上限、每輪張數、每日分鐘) | **ENHANCE** | 5.5 | P2 |
| F23 | FSRS智慧複習 | FSRS-6 (ts-fsrs 5.4.2 本地端) 每字義一張卡；今日複習、智慧清單、複習預測、反覆遺忘、復原、多分頁 | **ENHANCE** | 5.5 | P1 |
| F24 | FSRS智慧複習 | 考前衝刺 (尚未到期且記得只算加練，不改長期排程) | **PARTIAL** | 5.6 | P2 |
| F25 | 備份與還原 | 完整備份 formatVersion 6 (SHA-256 完整性)、預覽、合併／覆蓋、匯入前安全備份、拒絕 GSAT 備份 | **EXISTING** | 全階段 | — |
| F26 | PWA、Service Worker及離線功能 | PWA 安裝、Service Worker 核心快取＋分級下載／移除、雜湊驗證原子更新、使用者確認後才更新 | **EXISTING** | 5.7 | P2 |
| F27 | 深淺色模式及響應式介面 | 淺色／深色／跟隨系統、字級 4 段、減少動態、桌面側欄＋手機底部 6 鍵導覽＋「更多」 | **ENHANCE** | 5.2／5.7 | P1 |
| F28 | 與GSAT Vocabulary Lab的隔離機制 | IndexedDB／localStorage／BroadcastChannel／Cache 前綴／SW scope／manifest id／備份 format 全部分開 | **EXISTING** | 全階段 | — |
| F29 | 其他既有功能 | 學測對照頁 (多義字與多詞性、熟字僻義、衍生字與搭配詞；歷屆學測對照) | **PARTIAL** | 5.6 | P2 |
| F30 | 其他既有功能 | 學習工具：列印講義 10 版型、自動朗讀清單、CSV／JSON 匯出 (防公式注入) | **EXISTING** | 5.7 | P2 |
| F31 | 其他既有功能 | 教師題庫工具 (本機匯入 JSON／CSV、自動檢查、本機審查決定) | **EXISTING** | 5.7 | P2 |
| F32 | 其他既有功能 | 學生意見回饋與題目回報 | **PARTIAL** | 5.7 | P1 |
| F33 | 建置、測試及部署 | 教材／題庫建置、驗證、核准、授權、批次匯入工具 | **ENHANCE** | 5.1 | P1 |
| F34 | 建置、測試及部署 | 測試架構 | **ENHANCE** | 5.0 規劃／5.1 起 | P0 |
| F35 | 建置、測試及部署 | GitHub Actions 部署 (白名單產物、PR 只檢查、main 才部署) | **EXISTING** | 全階段 | — |
| F36 | 建置、測試及部署 | 技術文件 | **ENHANCE** | 5.1～5.8 隨階段補齊 | P2 |
| N01 | Phase 5 需新增 | Derived 分批審查紀錄與授權流程 (審查包匯出、ChatGPT／Howard 決定回填、抽查紀錄、自動排除 Assessment Hold) | **PARTIAL** | 5.1 | P0 |
| N02 | Phase 5 需新增 | 適性選題策略 (依題型正確率、作答時間、FSRS 可提取率、錯題狀態調整題型與字義優先) | **NEW** | 5.4 | P1 |
| N03 | Phase 5 需新增 | 測驗結果連動 FSRS (quizToEvent) | **DEFERRED** | 5.5 | P1 |
| N04 | Phase 5 需新增 | 歷屆學測高頻／對照資料 (crosswalk) | **DEFERRED** | 5.6 | P2 |
| N05 | Phase 5 需新增 | JS 學習邏輯單元測試與 E2E 進 CI (或定期) | **NEW** | 5.1 起 | P0 |

## 逐項明細

### F01 學習總覽 Dashboard (進度、今日複習、測驗、計畫、分析摘要、快速入口)

- 區塊：首頁及學習總覽
- 分類：**ENHANCE** (Phase 5 階段 5.2／5.3，優先 P1)
- 程式位置：js/views/home.js (408 行)、js/progress.js、js/analytics/summary.js
- 主要資料結構：store (entryStates/senseStates)、srs reviewStates、qstore quizResults/quizDraft、planner studyPlans；數字全部即時計算
- 實作程度：完成
- 測試覆蓋：E2E scenarios.mjs [official] 各頁可開啟、統計與 manifest 一致；retired-sense.mjs 統計回歸
- 已知限制：新使用者「學習功能卡片」預設收合，首屏只有「瀏覽分級字庫」一個主要按鈕；「字庫建置進度」區塊在 6,012 詞條全部核准後仍以建置進度呈現；自我測驗不在手機底部導覽

### F02 新手使用指南 (可略過小卡片)

- 區塊：首頁及學習總覽
- 分類：**EXISTING** (Phase 5 階段 5.2，優先 P2)
- 程式位置：js/guide.js
- 主要資料結構：localStorage vocab6000Lab.guide.v1
- 實作程度：完成
- 測試覆蓋：無專屬測試 (E2E 以 guide.v1 略過)
- 已知限制：指南內容未說明 Derived 題型逐步開放

### F03 分級字庫列表：搜尋、兩層篩選 (詞條層／字義層)、排序、卡片／清單／精簡三種檢視、批次標記、復原 50 步、最近瀏覽位置

- 區塊：分級字庫、搜尋及篩選
- 分類：**ENHANCE** (Phase 5 階段 5.2／5.7，優先 P1)
- 程式位置：js/views/library.js (1,253 行)、js/search.js、js/data.js、js/datafetch.js
- 主要資料結構：data/official.json (6,012)、data/levels/L{n}/summary.json (compact-core)、text.json、detail-NN.json；localStorage ui.v1／lastView.v1
- 實作程度：完成
- 測試覆蓋：E2E scenarios.mjs (搜尋、篩選、未核准詞條、large 6,012 詞條效能)；perf.mjs
- 已知限制：手機預設清單頁高 15,170px；每頁 286 個小於 24px 的觸控目標 (熟悉度小按鈕)；axe color-contrast 約 350 個節點 (熟悉度色塊文字)；2 個圖示按鈕缺可讀名稱 (expand-all、open-display)

### F04 詞條詳細內容：全部字義、例句及翻譯、搭配詞、同義／反義字、衍生字、易混淆字、用法說明

- 區塊：詞條頁、例句、搭配詞、衍生字及詞彙辨析
- 分類：**EXISTING** (Phase 5 階段 5.6 (專項訓練可重用)，優先 P2)
- 程式位置：js/views/library.js (詳細內容)、data/levels/L{n}/detail-NN.json (依需要載入)
- 主要資料結構：例句 10,261、搭配詞 20,479 (小品詞搭配 1,544)、衍生字 5,958、易混淆字 3,078、用法 1,105、同義 520、反義 514
- 實作程度：完成
- 測試覆蓋：E2E scenarios.mjs／retired-sense.mjs 頁面檢查；Python 測試驗證資料建置
- 已知限制：詞彙辨析只有「顯示」，沒有對應的練習或測驗；詳細內容依需要載入，離線時需先下載該級別

### F05 KK／IPA 音標顯示

- 區塊：KK、IPA及語音朗讀
- 分類：**EXISTING** (Phase 5 階段 —，優先 —)
- 程式位置：js/views/library.js (phon)、data.js
- 主要資料結構：發音紀錄 6,364 (詞形全部有 IPA 及 KK)
- 實作程度：完成
- 測試覆蓋：資料由 validate_content 檢查 (approved 詞形必須有音標)
- 已知限制：無

### F06 英文語音朗讀 (Web Speech API)：單字卡、智慧複習、測驗聽音題、學習工具自動朗讀、設定試聽

- 區塊：KK、IPA及語音朗讀
- 分類：**ENHANCE** (Phase 5 階段 5.2，優先 P1)
- 程式位置：js/flashcards/speech.js、js/voice.js、js/views/tools.js、js/quiz/runner.js
- 主要資料結構：localStorage flashcards.v1 (口音、語音、速度)、voice.v1、quiz.settings.v1
- 實作程度：完成 (分級字庫詞條頁除外)
- 測試覆蓋：E2E phase2-quiz.mjs 聽音題 (無語音裝置顯示提示)
- 已知限制：分級字庫詞條頁沒有發音按鈕 (library.js 沒有呼叫 speak)；實際讀音及離線可用性取決於裝置語音；聽音題在無英文語音裝置上不開放

### F07 互動單字卡 8 種模式 (英翻中、中翻英、一般字義、多重字義、例句挖空、聽音辨義、聽音拼字、混合)、手勢、專注模式、進度接續

- 區塊：單字卡及熟悉度標記
- 分類：**EXISTING** (Phase 5 階段 5.2，優先 P2)
- 程式位置：js/views/flashcards.js (1,318 行)、js/flashcards/*.js
- 主要資料結構：reviewLogs (source:flashcards)、localStorage flashcards.session.v1＋meta flashcardSession
- 實作程度：完成
- 測試覆蓋：E2E scenarios.mjs [partial] 單字卡、retired-sense.mjs 牌組
- 已知限制：無專屬 JS 單元測試 (例句挖空 cloze.js 原 GSAT 單元測試未移植)

### F08 個別字義熟悉度 0～4、收藏、詞條熟悉度＝字義最低值

- 區塊：單字卡及熟悉度標記
- 分類：**EXISTING** (Phase 5 階段 —，優先 —)
- 程式位置：js/store.js、js/levels.js、js/progress.js
- 主要資料結構：IndexedDB senseStates {id, entryId, level, fav, favAt, firstStudiedAt, lastStudiedAt, updatedAt}、entryStates；localStorage progressBackup.v1 快照
- 實作程度：完成
- 測試覆蓋：E2E scenarios.mjs 熟悉度寫入、phase3.mjs 升級保留、retired-sense.mjs
- 已知限制：熟悉度為主觀自評，與測驗、FSRS 分開 (設計如此)

### F09 測驗設定 → 作答 (練習／考試、三種計時、暫停、草稿接續、多分頁接手) → 結果、完整試卷、重做

- 區塊：自我測驗及13種題型
- 分類：**ENHANCE** (Phase 5 階段 5.1／5.2，優先 P0)
- 程式位置：js/views/quiz.js (822 行)、js/quiz/runner.js、results.js、qsettings.js
- 主要資料結構：meta quizAttempt:<id> (題目快照)、quizDraft、localStorage quiz.draft.v1／quiz.settings.v1
- 實作程度：完成
- 測試覆蓋：E2E phase2-quiz.mjs (13 題型作答、混合、錯題重測)、phase3.mjs (快取)
- 已知限制：新使用者預設題型為「英翻中」(meaning-choice)，該題型未開放 → 預設可用題數 0、開始按鈕停用，需自行改選題型 (本機實測)；手機設定頁高約 3,926px

### F10 13 種題型前端介面 (四選一、輸入、配對；聽音播放次數、首字母／字母數提示、例句標示)

- 區塊：自我測驗及13種題型
- 分類：**PARTIAL** (Phase 5 階段 5.1，優先 P0)
- 程式位置：js/quiz/types.js、render.js、qview.js
- 主要資料結構：QUIZ_TYPES (題型 key 不可更改)
- 實作程度：13 種介面完成；正式開放 Authored 5 種＋配對 4 題
- 測試覆蓋：E2E phase2-quiz.mjs [full] 以暫存複本模擬全部授權，13 種題型出題、作答、評分、同字義不重複
- 已知限制：Derived 8 種中 7 種「暫未開放」、配對只有 4 題 (L3 1、L5 1、L6 2)

### F11 Authored 題庫 10,990 題 (克漏字 3,183、多義字 4,632、熟字僻義 747、介系詞 815、學測模擬 1,613)

- 區塊：自我測驗及13種題型
- 分類：**ENHANCE** (Phase 5 階段 5.4，優先 P1)
- 程式位置：data/quiz/L{n}/<題型>.json (encoding defaults)、js/quiz/bank.js
- 主要資料結構：執行期題目 (含個別誘答解析 rationaleZh 32,970 筆)
- 實作程度：完成
- 測試覆蓋：Python unittest、build_data --check 逐題重建驗證、final_smoke (Phase 4)
- 已知限制：題庫快取以「題型＋字義」為鍵，同一字義同一題型有 2 題以上時只保留第一題：74 題已核准題目學生永遠抽不到 (克漏字 26、介系詞 48)

### F12 組卷引擎：範圍篩選、題型配額 (少的先分配)、每字義一題、同詞條避免、題幹／dedupeGroup 去重、答案位置平衡、題目快照

- 區塊：混合測驗及出題引擎
- 分類：**ENHANCE** (Phase 5 階段 5.4，優先 P1)
- 程式位置：js/quiz/builder.js (429 行)、generate.js (共用工具)
- 主要資料結構：plan {cfg, scope, avail, seed, senseOrder, preferType, onlyOrdered}
- 實作程度：完成
- 測試覆蓋：E2E phase2-quiz.mjs 混合測驗、同字義不重複；Phase 4 DG 同場實測 (dg_test.mjs)
- 已知限制：每份測驗每字義最多一題 (上限＝範圍字義數)；混合模式自動納入所有「已開放」題型，Derived 開放後會立即改變混合測驗組成；題型配額為平均分配，未依學生表現調整

### F13 Derived 執行期重建 (derived-ref＋lex，延遲解碼)、資料版本一致性 (X-V6k-Hash)

- 區塊：混合測驗及出題引擎
- 分類：**EXISTING** (Phase 5 階段 5.1，優先 —)
- 程式位置：js/quiz/derived-ref.js、runtime-format.js、js/datafetch.js、tools/verify_runtime.mjs
- 主要資料結構：data/quiz/L{n}/lex.json、<題型>.json rows
- 實作程度：完成
- 測試覆蓋：build_data --check 每次建置逐題重建比對 (58,804 候選＋10,994 正式)；phase3.mjs 版本不一致偵測
- 已知限制：執行期題目不帶 answerVariants、lemma、group (見 F15)

### F14 錯題重測 (retest)、弱點測驗 (weakness)：依字義優先順序及上次答錯題型出題

- 區塊：混合測驗及出題引擎
- 分類：**ENHANCE** (Phase 5 階段 5.4，優先 P1)
- 程式位置：js/views/quiz.js retestPlan／weaknessPlan、js/quiz/notebook.js weakLists／weaknessRanking
- 主要資料結構：WEAK_RULE (2 次、7 天、14 天、60%)、8 個弱點清單、固定權重
- 實作程度：完成 (規則式)
- 測試覆蓋：E2E phase2-quiz.mjs 錯題重測
- 已知限制：「歷屆高頻」規則以 e._.years＝[官方級別] 判斷，每個詞條只有 1 個級別 → 清單永遠為空；權重固定，未考慮題型難度、作答時間、FSRS 可提取率

### F15 輸入題答案判定 (正規化、英美拼法、大小寫、詞形、同音字、連字號、編輯距離) 與計分 (配對每組 0.25)

- 區塊：自我測驗及13種題型
- 分類：**ENHANCE** (Phase 5 階段 5.1，優先 P0)
- 程式位置：js/quiz/answer.js、scoring.js
- 主要資料結構：verdict：correct／variant／case／variant-off／wrong-form／hyphen／spelling／homophone／wrong／empty
- 實作程度：完成
- 測試覆蓋：無 JS 單元測試；E2E phase2-quiz.mjs 拼字作答；Python test_spring_variants_accepted
- 已知限制：(1) 題目的 answerVariants (accepted:false) 執行期不使用，由全域「接受英美拼法」決定 → 例：center 題輸入 centre 會判正確，與候選題規格不一致 (SP／LS 各 16 題)；(2) 16 題 reasonZh 寫「字母數提示為 N」但 centre／cosy 等變體字母數相同；(3) Derived 題沒有 lemma／group → 「不適當詞形」判定對 Derived 輸入題不作用

### F16 答題回饋與個別誘答解析

- 區塊：自我測驗及13種題型
- 分類：**PARTIAL** (Phase 5 階段 5.1，優先 P1)
- 程式位置：js/quiz/render.js explainHTML／optionsHTML、qview.js optionDetail
- 主要資料結構：Authored：options[].rationaleZh；Derived：固定句型 explanation＋選項 senseId → 字庫字義對照
- 實作程度：Authored 完成；Derived 為固定句型
- 測試覆蓋：E2E phase2-quiz.mjs 回饋截圖
- 已知限制：Derived 沒有逐選項解析，只顯示「妳選的選項」字義及判斷依據；詞性題沒有說明判斷線索 (例：前面的冠詞)

### F17 錯題本 (以字義為單位、錯誤原因 11 類、筆記、已改善、隱藏)

- 區塊：錯題本、單字本及學習統計
- 分類：**EXISTING** (Phase 5 階段 5.3，優先 —)
- 程式位置：js/views/errorbook.js、js/quiz/notebook.js
- 主要資料結構：quizResults (每題每字義一筆)、meta quizNotes
- 實作程度：完成
- 測試覆蓋：E2E phase2-quiz.mjs 錯題本、retired-sense.mjs
- 已知限制：無

### F18 我的單字本：自訂單字本、10 個智慧單字本、標籤、個人筆記與例句、一鍵轉為學習／測驗

- 區塊：錯題本、單字本及學習統計
- 分類：**EXISTING** (Phase 5 階段 5.3，優先 P2)
- 程式位置：js/views/mine.js、js/mine/*.js
- 主要資料結構：IndexedDB wordLists (墓碑刪除)、meta mineNotes／mineTags、localStorage mine.v1
- 實作程度：完成
- 測試覆蓋：E2E retired-sense.mjs 單字本、筆記、標籤
- 已知限制：智慧單字本「歷屆高頻」同 F14 永遠為空

### F19 學習分析 10 分頁 (總覽、熟悉度、各級別、多義字、趨勢與熱力圖、測驗表現 (依題型)、智慧複習、弱點診斷、計畫、報告)

- 區塊：錯題本、單字本及學習統計
- 分類：**ENHANCE** (Phase 5 階段 5.3，優先 P1)
- 程式位置：js/views/analytics.js (1,020 行)、js/analytics/*.js
- 主要資料結構：meta analyticsDay:*／analyticsOrder:*、facts 由 reviewLogs／quizResults／senseStates 即時推算
- 實作程度：完成
- 測試覆蓋：E2E 頁面可開啟 (scenarios、retired-sense)；無 JS 單元測試
- 已知限制：程式與介面引用 docs/ANALYTICS-METRICS.md，但 repo 沒有此檔；by.part 維度恆為 null (GSAT 遺留)；高頻規則不適用；題型表現未區分 Authored／Derived

### F20 學習計畫 (5 步精靈、每日任務、日曆、弱點推薦、完成報告；FSRS 模擬複習負擔)

- 區塊：錯題本、單字本及學習統計
- 分類：**ENHANCE** (Phase 5 階段 5.5／5.6，優先 P2)
- 程式位置：js/views/planner*.js、js/planner/*.js
- 主要資料結構：IndexedDB studyPlans (rev)、meta planDay:*／plannerSettings、localStorage planner.v1
- 實作程度：完成
- 測試覆蓋：E2E 頁面可開啟；無 JS 單元測試
- 已知限制：計畫預設「歷屆高頻優先」但沒有高頻資料；docs/PLANNER-RULES.md 被引用但不存在

### F21 外觀 (主題、字級、動態)、字庫顯示、語音、鍵盤、資料與隱私、離線與 App、使用指南、關於本站

- 區塊：個人設定
- 分類：**ENHANCE** (Phase 5 階段 5.2／5.7，優先 P2)
- 程式位置：js/views/settings.js (684 行)、js/settings.js
- 主要資料結構：localStorage settings.v1 等
- 實作程度：完成
- 測試覆蓋：E2E isolation.mjs／phase3.mjs (清除、離線)
- 已知限制：「關於本站」顯示「v0.15.6 (Pilot 100 試行版)」標籤已過時；#import-file 缺可讀標籤 (axe label)；主題切換按鈕對比不足；手機頁高 21,418px

### F22 學習目標 (每日新字義、複習上限、每輪張數、每日分鐘)

- 區塊：個人設定
- 分類：**ENHANCE** (Phase 5 階段 5.5，優先 P2)
- 程式位置：js/srs/settings.js、js/planner/model.js
- 主要資料結構：localStorage srs.settings.v1、studyPlans
- 實作程度：完成
- 測試覆蓋：無 JS 單元測試
- 已知限制：目標分散在智慧複習設定與學習計畫兩處

### F23 FSRS-6 (ts-fsrs 5.4.2 本地端) 每字義一張卡；今日複習、智慧清單、複習預測、反覆遺忘、復原、多分頁

- 區塊：FSRS智慧複習
- 分類：**ENHANCE** (Phase 5 階段 5.5，優先 P1)
- 程式位置：js/srs/*.js (fsrs、model、engine、session、settings、time)、js/views/review.js (1,569 行)、vendor/ts-fsrs-5.4.2
- 主要資料結構：IndexedDB reviewStates {senseId, mem{due,s,d,…}, status, reviews, lapses, streak, basis…}、reviewLogs source:srs；PARAMS r=0.9、max 365 天、PARAMS_ID vocab6000-fsrs6-default-r90-max365-v1
- 實作程度：完成
- 測試覆蓋：E2E phase2-quiz.mjs「FSRS 以正式字義評分並排程」、retired-sense.mjs 排程保留；無 JS 單元測試 (SRS-ALGORITHM.md 有規則)
- 已知限制：測驗結果不影響排程 (SCHEDULE_FROM_QUIZ=false，Howard 已確認的規則)；參數未個人化；排程事件只來自智慧複習及單字卡起始資料

### F24 考前衝刺 (尚未到期且記得只算加練，不改長期排程)

- 區塊：FSRS智慧複習
- 分類：**PARTIAL** (Phase 5 階段 5.6，優先 P2)
- 程式位置：js/srs/model.js sprintTargets／sprintQuota、js/views/review.js
- 主要資料結構：localStorage srs.sprint.v1
- 實作程度：完成
- 測試覆蓋：無專屬測試
- 已知限制：只涵蓋複習；沒有學測題型專項衝刺

### F25 完整備份 formatVersion 6 (SHA-256 完整性)、預覽、合併／覆蓋、匯入前安全備份、拒絕 GSAT 備份

- 區塊：備份與還原
- 分類：**EXISTING** (Phase 5 階段 全階段，優先 —)
- 程式位置：js/backup.js (409 行)、js/store.js
- 主要資料結構：vocab6000-lab/progress v6：entries、senses、reviewLogs、srs、quiz、planner、analytics、mine、prefs、flashcardSession、integrity
- 實作程度：完成
- 測試覆蓋：E2E isolation.mjs (互相拒絕、各自還原)、phase3.mjs、retired-sense.mjs (新裝置匯入)
- 已知限制：新增資料區塊須升 formatVersion 7 並保留 1～6 匯入

### F26 PWA 安裝、Service Worker 核心快取＋分級下載／移除、雜湊驗證原子更新、使用者確認後才更新

- 區塊：PWA、Service Worker及離線功能
- 分類：**EXISTING** (Phase 5 階段 5.7，優先 P2)
- 程式位置：sw.js、js/pwa.js、tools/build_offline.mjs、manifest.webmanifest
- 主要資料結構：Cache vocab6000-lab-<版本>-<build>；核心 118 檔 3.69 MB (gzip 1.04 MB)、分級 108 檔 22.08 MB
- 實作程度：完成
- 測試覆蓋：E2E phase3.mjs (分級下載、離線重開、更新失敗回復、多分頁)、isolation.mjs
- 已知限制：聽音題離線時取決於裝置語音

### F27 淺色／深色／跟隨系統、字級 4 段、減少動態、桌面側欄＋手機底部 6 鍵導覽＋「更多」

- 區塊：深淺色模式及響應式介面
- 分類：**ENHANCE** (Phase 5 階段 5.2／5.7，優先 P1)
- 程式位置：css/*.css (8 檔)、index.html (主題預先套用)
- 主要資料結構：CSS 變數 (品牌色 #203D63／#345C8C／#86A9D6／#F1F5FA／#101827／#1B293D)
- 實作程度：完成
- 測試覆蓋：E2E scenarios.mjs mobile 各頁無水平捲動；本次量測 11 頁×4 組合 水平溢出 0
- 已知限制：axe：淺色各頁有 color-contrast 問題 (次要文字、熟悉度色塊)；手機互動元件多數小於 44px

### F28 IndexedDB／localStorage／BroadcastChannel／Cache 前綴／SW scope／manifest id／備份 format 全部分開

- 區塊：與GSAT Vocabulary Lab的隔離機制
- 分類：**EXISTING** (Phase 5 階段 全階段，優先 —)
- 程式位置：js/namespace.js、tests/check-isolation.mjs、tests/e2e/isolation.mjs
- 主要資料結構：NS {db: vocab6000-lab, lsPrefix: vocab6000Lab., cachePrefix: vocab6000-lab-, scopePath: /highschoolvocab6000/}
- 實作程度：完成
- 測試覆蓋：check-isolation.mjs (CI 每次執行，93 檔)；isolation.mjs (需 GSAT lab 複本)
- 已知限制：瀏覽器儲存配額以網域計算，兩站共用

### F29 學測對照頁 (多義字與多詞性、熟字僻義、衍生字與搭配詞；歷屆學測對照)

- 區塊：其他既有功能
- 分類：**PARTIAL** (Phase 5 階段 5.6，優先 P2)
- 程式位置：js/views/gsat.js
- 主要資料結構：只讀已核准教材
- 實作程度：3 個分頁完成；「歷屆學測對照」建置中
- 測試覆蓋：E2E 頁面可開啟
- 已知限制：與 GSAT Vocabulary Lab 的歷屆對照資料 (crosswalk) 尚未建立，需另行授權

### F30 學習工具：列印講義 10 版型、自動朗讀清單、CSV／JSON 匯出 (防公式注入)

- 區塊：其他既有功能
- 分類：**EXISTING** (Phase 5 階段 5.7，優先 P2)
- 程式位置：js/views/tools.js、js/tools/*.js
- 主要資料結構：只讀
- 實作程度：完成
- 測試覆蓋：E2E 頁面可開啟
- 已知限制：列印預覽區無法以鍵盤捲動 (axe scrollable-region-focusable)

### F31 教師題庫工具 (本機匯入 JSON／CSV、自動檢查、本機審查決定)

- 區塊：其他既有功能
- 分類：**EXISTING** (Phase 5 階段 5.7，優先 P2)
- 程式位置：js/quiz/teacher.js、validate.js
- 主要資料結構：meta quizBanks／quizReviews
- 實作程度：完成 (教師用)
- 測試覆蓋：E2E 未涵蓋
- 已知限制：正式題庫仍須經 PR；學生無法回報題目問題 (meta quizReports 預留未使用)

### F32 學生意見回饋與題目回報

- 區塊：其他既有功能
- 分類：**PARTIAL** (Phase 5 階段 5.7，優先 P1)
- 程式位置：js/site.js feedbackUrl (空)、js/quiz/qstore.js META_REPORTS (預留)
- 主要資料結構：—
- 實作程度：預留
- 測試覆蓋：無
- 已知限制：回饋表單網址未設定，網站不顯示回饋連結；題目回報資料表預留但介面未使用

### F33 教材／題庫建置、驗證、核准、授權、批次匯入工具

- 區塊：建置、測試及部署
- 分類：**ENHANCE** (Phase 5 階段 5.1，優先 P1)
- 程式位置：tools/*.py、tools/*.mjs (14 支)
- 主要資料結構：content/ (Schema 1.0.1)、data/ (執行期)
- 實作程度：完成
- 測試覆蓋：Python unittest 76 項 (CI 約 18 分鐘)、build_data／build_derived／build_offline --check
- 已知限制：build_derived --report 在 6,012 詞條規模下輸出 derived-candidates.json 失敗 (RangeError: Invalid string length)，CSV 正常

### F34 測試架構

- 區塊：建置、測試及部署
- 分類：**ENHANCE** (Phase 5 階段 5.0 規劃／5.1 起，優先 P0)
- 程式位置：tests/ (unit 5 檔、e2e 5 檔、perf、batch、fixtures)
- 主要資料結構：—
- 實作程度：部分
- 測試覆蓋：CI：靜態檢查＋JS 單元 6 項＋Python 76 項；E2E (Playwright) 不在 CI，需手動執行
- 已知限制：JS 學習邏輯模組 (srs/model、quiz/builder、answer、notebook、planner/calc、analytics/metrics) 沒有單元測試，只靠 E2E 間接覆蓋

### F35 GitHub Actions 部署 (白名單產物、PR 只檢查、main 才部署)

- 區塊：建置、測試及部署
- 分類：**EXISTING** (Phase 5 階段 全階段，優先 —)
- 程式位置：.github/workflows/pages.yml、tools/build_site.mjs、docs/DEPLOY.md
- 主要資料結構：_site (228 檔 25.81 MB)
- 實作程度：完成
- 測試覆蓋：main 5ce2398 run 49355055837 build＋deploy 成功 (build 21.5 分鐘)
- 已知限制：版本標籤無法由本環境建立 (需 Howard 以 GitHub Release 建立)

### F36 技術文件

- 區塊：建置、測試及部署
- 分類：**ENHANCE** (Phase 5 階段 5.1～5.8 隨階段補齊，優先 P2)
- 程式位置：docs/*.md (11 檔)、README.md
- 主要資料結構：—
- 實作程度：部分
- 測試覆蓋：—
- 已知限制：STORAGE.md 第 1～4 節仍為 GSAT ID 範例 (E00012、R111-…)；ANALYTICS-METRICS.md、PLANNER-RULES.md、QUESTION-BANK.md 被引用但不存在；QUIZ-GENERATION.md 未說明 Assessment Hold 與 Derived 的關係

### N01 Derived 分批審查紀錄與授權流程 (審查包匯出、ChatGPT／Howard 決定回填、抽查紀錄、自動排除 Assessment Hold)

- 區塊：Phase 5 需新增
- 分類：**PARTIAL** (Phase 5 階段 5.1，優先 P0)
- 程式位置：可重用：tools/build_derived.mjs --report、authorize_rules.py (--levels/--rules/--questions/--exclude)、derived-holds.json、derived-answer-variants.json
- 主要資料結構：新增：content/review/phase5-1/<批次>/derived_review_record.json (規劃)
- 實作程度：未開始
- 測試覆蓋：—
- 已知限制：build_derived 不讀 assessment_holds_index → 661 題候選題落在 139 個暫不出題字義上，授權工具也不阻擋

### N02 適性選題策略 (依題型正確率、作答時間、FSRS 可提取率、錯題狀態調整題型與字義優先)

- 區塊：Phase 5 需新增
- 分類：**NEW** (Phase 5 階段 5.4，優先 P1)
- 程式位置：擴充 js/quiz/builder.js plan (senseOrder／preferType 已是掛鉤)、notebook.js
- 主要資料結構：新增：策略模組 js/quiz/adaptive.js (規劃，不另建作答紀錄)
- 實作程度：未開始
- 測試覆蓋：—
- 已知限制：目前只有規則式錯題重測／弱點測驗

### N03 測驗結果連動 FSRS (quizToEvent)

- 區塊：Phase 5 需新增
- 分類：**DEFERRED** (Phase 5 階段 5.5，優先 P1)
- 程式位置：js/srs/evidence.js 已預留 SCHEDULE_FROM_QUIZ 與 quizToEvent
- 主要資料結構：不需升級資料庫
- 實作程度：預留
- 測試覆蓋：—
- 已知限制：須 Howard 先確認規則 (已熟練答錯降級、一次答對不升熟練、只影響受測字義)

### N04 歷屆學測高頻／對照資料 (crosswalk)

- 區塊：Phase 5 需新增
- 分類：**DEFERRED** (Phase 5 階段 5.6，優先 P2)
- 程式位置：js/views/gsat.js 預留、data.js e._.years 相容層
- 主要資料結構：需新資料檔 (規劃)
- 實作程度：未開始
- 測試覆蓋：—
- 已知限制：資料來源與授權未定；在此之前「歷屆高頻」相關清單應隱藏或改名

### N05 JS 學習邏輯單元測試與 E2E 進 CI (或定期)

- 區塊：Phase 5 需新增
- 分類：**NEW** (Phase 5 階段 5.1 起，優先 P0)
- 程式位置：tests/unit/*.test.mjs (node --test 已在 CI)
- 主要資料結構：—
- 實作程度：未開始
- 測試覆蓋：—
- 已知限制：見 F34

