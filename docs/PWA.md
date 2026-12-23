# PWA、Service Worker、離線與更新（Phase 8 起，Phase 8.1 更新）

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

> 分級離線 (Phase 1)：核心快取 = 網站程式＋`data/official.json`＋`data/manifest.json`＋`data/quiz/index.json`＋各級別的 `summary.json`、例句 `text.json` 及題庫共用表 `data/quiz/L{n}/lex.json` (2026-12-24 起例句與共用表改列核心，自動下載)。各級 `detail-NN.json` 與其他 `data/quiz/L{n}/*.json` 為分級檔案 (sw.js `EXTRA` 第 4 欄為級別)，第一次使用時自動快取；設定頁可依級別下載 (`CACHE_EXTRA {level}`) 或移除 (`UNCACHE_LEVEL {level}`，只刪除本站目前快取中的該級檔案)。
>
> 分級檔案的保留 (2026-12-24)：
> - 第一次開啟網站、Service Worker 接管之前直接由網路載入的分級檔案，頁面會請 Service Worker 補存 (`js/datafetch.js` `takeDirect()`、`js/pwa.js` `keepUsed()`)。
> - 新版在等待期間才放入舊快取的分級檔案，`activate` 刪除舊快取前先搬到新快取 (`sw.js` `carryOver()`；只搬雜湊與新版清單相同的檔案，整級都在時保留該級「已下載」標記)。
> - 離線時測驗只用已下載的題庫出題 (`js/quiz/offline-bank.js` → `bank.setLocalFiles()`)：沒有下載的題型標示「未下載」，恢復連線後自動解除。授權與撤銷判斷 (`hasAuto`、指紋) 不受影響。
> - 例句、詳細教材、題庫連續 20 秒沒有收到資料就放棄 (`STALL_MS`)；頁面最多等例句 5 秒就先開啟 (`js/app.js` `TEXT_WAIT_MS`)。

Vocabulary 6000 Lab 從 v8.0.0 起是可安裝的 PWA（Progressive Web App）。本文件說明架構、快取策略、離線範圍、更新與修復流程，以及維護時必須遵守的步驟。

> **最重要的維護規則：修改 `lab/` 中任何網站檔案（HTML、CSS、JS、JSON、圖示）後，都要執行 `node tools/build_offline.mjs` 重建 `lab/sw.js`，再一起提交。**
> 沒有重建時，已安裝的裝置下載到的新檔案雜湊會和清單不符，新版會安裝失敗並繼續使用舊版（不會壞掉，但不會更新）。`node tools/build_offline.mjs --check` 可檢查是否忘了重建（`tests/unit-phase8.mjs` U809 也會檢查）。

## 1. 檔案

| 檔案 | 用途 |
|---|---|
| `lab/manifest.webmanifest` | 名稱 Vocabulary 6000 Lab、短名稱 GSAT Lab、`start_url`／`scope`／`id` 都是 `./`（只涵蓋 lab/）、`display: standalone`、主題色 #3D7470、背景 #F6F4EF、圖示 192／512（any＋maskable）。 |
| `lab/assets/icons/` | `icon-192.png`、`icon-512.png`、`maskable-192.png`、`maskable-512.png`（安全區 80%）、`apple-touch-icon-180.png`。 |
| `lab/sw.js` | Service Worker。上半部是 `tools/build_offline.mjs` 產生的 GENERATED 區塊（`VERSION`、`BUILD`、`CORE`、`EXTRA`），請勿手動修改。 |
| `tools/build_offline.mjs` | 產生離線清單與 SHA-256；`--check` 只檢查。 |
| `js/pwa.js` | 註冊、狀態、更新提示、離線提示、安裝說明、下載題庫、修復。 |
| `lab/index.html` | manifest 與 apple-touch-icon 連結、iOS meta、開機監控（15 秒救援提示、`window.__gsatRepair`）。 |
| `data/changelog.json` | 更新紀錄（「查看更新內容」與設定頁的「更新紀錄」）。最新版本必須等於 `js/site.js` 的 `SITE.version`。 |

## 2. 版本號（單一來源）

- 唯一來源：`js/site.js` 的 `SITE.version`（目前 `8.0.0`）。
- `build_offline.mjs` 會讀取它，寫入 `sw.js` 的 `VERSION`，並檢查 `data/changelog.json` 最新一筆相同，不同就停止。
- `BUILD` 是所有快取檔案雜湊的摘要（前 12 碼），只要任何檔案改變就不同，所以即使版本號沒變，修正檔案也會觸發更新。
- 頁尾、關於本站、離線與 App、備份檔 `app.version` 都讀 `SITE.version`。

## 3. 作用範圍

- 註冊：`navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' })`，所以只控制 `/highschoolvocab6000/` 底下的網址。
- `111gsat.html`～`115gsat.html` 與 repo 根目錄其他檔案不在範圍內，不受影響。
- `fetch` 事件只處理：同源、GET、在 scope 內、而且在清單中的檔案；其他請求（例如 `tests/`、`docs/`、`*.md`）一律直接走網路、不快取。
- 只有「開啟 lab/ 首頁」（`lab/` 或 `lab/index.html`）的導覽會由快取提供；其他導覽直接走網路。

## 4. 快取策略

- 快取名稱：`vocab6000-lab-<VERSION>-<BUILD>`，例如 `vocab6000-lab-8.0.0-f47e7c91d0d2`。
- **核心檔案（CORE，約 112 個、4.4 MB）**：`index.html`、`manifest.webmanifest`、`css/*.css`、`js/**/*.js`、`vendor/*/*.mjs`、`data/lexicon.json`、`data/manifest.json`、`data/changelog.json`、`data/quiz/{index,manifest,mock-gsat,review-overrides}.json`、`data/quiz/templates/*`、`assets/**/*.{svg,png}`。
  安裝時全部取得並逐一驗證 SHA-256；舊快取中雜湊相同的檔案直接沿用，不重新下載。
  **Phase 8.1（v8.1.0）起**先以 `cache: 'no-cache'` 取得（向伺服器以 ETag 確認；沒有變更時回 304，直接使用瀏覽器剛載入頁面時的 HTTP 快取內容），雜湊不符時才改用 `cache: 'reload'` 重新下載，仍不符就放棄安裝（`hash-mismatch`）。v8.0.0 一律用 `reload`，第一次開啟會把頁面剛載入的 96 個檔案再下載一次（2.38 MB → 1.28 MB，見 `reports/phase8.1-scale-and-performance.md`）。安全性不變：放進快取的每個檔案都必須與清單雜湊相同。
  **任何一個核心檔案下載或驗證失敗，整次安裝放棄**（如果新快取是這次建立的就刪除），目前版本繼續運作。這保證不會出現「新版 HTML 搭配舊版 JS 或字庫」。
- **選用題庫（EXTRA，`data/quiz/auto/*.json`，12 個、11.3 MB）**：不自動下載。第一次使用某題型時，從網路取得後驗證雜湊才放入快取；或在「個人設定 → 離線與 App」按「下載全部測驗題庫」。
  新版安裝時，只有之前已下載過的題型才會更新（雜湊相同直接沿用）。
- **不快取**：`tests/`、`tools/`、`docs/`、`*.md`、`sw.js` 本身、原始資料（`data/years/`、`data/index.json`、`data/id-registry.json`）、學生匯出的備份或報告（這些是瀏覽器下載，不經過網路請求）、學生上傳的檔案（以 FileReader 在本機讀取）。
- 回應會加上 `X-Gsat-Hash` 標頭（用來判斷能否沿用），不改變內容。

## 5. 清理規則（資料安全）

- `activate` 時只刪除名稱以 `vocab6000-lab-` 開頭、且不是目前版本的快取。
- **Service Worker 從不讀寫 IndexedDB、localStorage、sessionStorage**（U810 以原始碼檢查）。
- 不刪除同網域其他網站的快取（V32 以 `other-site-cache-v1` 驗證）。
- 「重設離線檔案」（設定頁）與救援提示的「修復」：只解除註冊本網站 scope 的 Service Worker，並刪除 `vocab6000-lab-` 開頭的快取，再重新載入；學習紀錄不受影響。

## 6. 更新流程

1. 網站載入完成後（`pwa.afterBoot()`）註冊 Service Worker；頁面可見且有網路時，每 10 分鐘檢查一次是否超過 30 分鐘沒檢查，才呼叫 `registration.update()`；恢復網路時也會檢查。設定頁可手動「檢查更新」。
2. 新版在背景下載並驗證。安裝完成後**等待**（`waiting`），不會自動啟用。
3. 頁面顯示更新提示：「新版網站已準備完成，妳可以在完成目前的學習後更新。」，附「立即更新／稍後更新／查看更新內容」與「目前版本 → 新版本」。
   在單字卡、智慧複習、測驗頁面時縮成右下角小標籤「有新版本」，不打斷練習。
4. 「稍後更新」：同一個新版在這個分頁不再提示；之後可在「個人設定 → 離線與 App」更新。
5. 「立即更新」：如果有進行中的單字卡、智慧複習或尚未提交的測驗，先詢問「現在更新嗎？」；確認後先儲存所有進度（單字卡、智慧複習、測驗草稿、學習分析快照、單字本與筆記），再送出 `SKIP_WAITING`。
6. 新版啟用後（`controllerchange`）只重新載入一次。保護機制：
   - 只有這個分頁剛按過「立即更新」（sessionStorage `vocab6000Lab.pwa.updating`，60 秒內）才會重新載入；
   - 15 秒內不會重新載入第二次（`vocab6000Lab.pwa.reloadedAt`），避免循環；
   - 第一次安裝時接管頁面不會重新載入；
   - 12 秒內沒有完成就取消並提示「更新沒有完成，目前版本仍可正常使用」。
7. 其他分頁已更新時，這個分頁顯示「網站已在其他分頁更新。妳可以在完成目前的學習後重新整理這一頁。」，不強制重新整理。
8. 「查看更新內容」從新版快取讀取 `data/changelog.json`（只讀資料，不執行新版程式）。

### 更新失敗時

- 核心檔案下載失敗或雜湊不符 → 安裝放棄、刪除不完整的快取、記錄 `vocab6000Lab.pwa.v1` 的 `lastInstallError`（設定頁顯示「下載新版時沒有完成，已繼續使用目前版本，稍後會自動再試」），不顯示更新提示。
- 目前版本完全不受影響，重新整理照常開啟（V31 驗證）。

### v0.3.0 分級檔案的更新 (Phase 3 擴充)

- 已下載級別在快取中有標記 `__v6k/level-N` (內容：版本、檔案數、時間)。新版安裝時，已下載級別的檔案視同核心：全部下載並通過 SHA-256 驗證才完成安裝，任一失敗即放棄，舊版完整保留。
- 雜湊與舊快取相同的檔案直接沿用 (`fromOld`)，不重新下載。
- 級別下載可取消；移除只刪本站目前快取中該級檔案及標記。
- 完整說明見 docs/RUNTIME-FORMAT.md。

## 7. 開機監控與救援

- `index.html` 的小段程式在 15 秒內沒有收到 `window.__gsatBooted` 時，顯示救援提示：「網站載入的時間比平常久。妳的學習紀錄仍保存在這台裝置上。」附「重新載入」「修復離線檔案後重新載入」。
- 字庫載入失敗時（`app.js` 的錯誤畫面）也有「修復離線檔案」按鈕，離線時另外說明需要網路。
- 修復（`window.__gsatRepair`）只處理本網站 scope 的 Service Worker 與 `vocab6000-lab-` 快取。

## 8. 離線範圍

| 離線可以使用 | 需要網路 |
|---|---|
| 字庫瀏覽、搜尋、篩選、熟悉度標記、收藏 | 第一次開啟網站（下載離線檔案） |
| 單字卡 (含例句挖空)、智慧複習、我的單字本、筆記、標籤 | 尚未下載的測驗題型與級別 (離線時標示「未下載」) |
| 已下載題型的自我測驗、錯題本 | 檢查與下載新版本 |
| 學習計畫、學習分析、學測專區、列印講義 | 開啟 111～115 原始網頁 |
| 匯出備份、CSV（下載到本機） | 意見回饋表單（若有設定） |
| 語音朗讀：取決於裝置是否有離線語音 | — |

學習紀錄一直儲存在這台裝置的瀏覽器（IndexedDB＋localStorage 備援），沒有「同步」這件事，所以離線和連線時的紀錄完全相同。

## 9. 安裝（加入主畫面）

- 網站不放假的「安裝」按鈕。Chrome／Edge 觸發 `beforeinstallprompt` 時，事件被保留下來，只在「個人設定 → 離線與 App」顯示「安裝到這台裝置」。
- iPhone／iPad：Safari 分享按鈕 →「加入主畫面」（Safari 不支援 `beforeinstallprompt`）。
- Android：Chrome 選單 →「安裝應用程式」或「加入主畫面」。
- 電腦：Chrome／Edge 網址列右側的安裝圖示，或選單 →「安裝 Vocabulary 6000 Lab」。
- 已安裝（standalone）時顯示「目前以 App 模式開啟」。

## 10. 已知限制

- 瀏覽器可能在空間不足時清除網站資料；可在「資料與隱私」申請持久儲存（不保證），並定期匯出備份。
- iOS Safari 的離線快取與 IndexedDB 在「使用 Safari 7 天都沒有開啟本站」時可能被清除（WebKit 2020-03-24 公告的 ITP 政策）；主畫面 App 有自己的計數、較不受影響，但仍建議備份。
- iPhone／iPad 的主畫面 App 與 Safari 網頁版使用不同的儲存空間（Apple 的設計，WebKit Bug 181849），兩邊的學習紀錄不共用。v8.1.0 在空白裝置首頁加入「匯入學習紀錄」入口、在「離線與 App」加入安裝前備份提醒（見 `reports/phase8.1-data-safety.md`）。
- 同網域若日後放第二份網站副本（例如測試版），兩份都使用 `vocab6000-lab-` 前綴，舊版清理可能互相刪除對方的離線快取（不影響學習紀錄）；屆時應把快取名稱加上網址範圍。
- 語音朗讀使用瀏覽器內建語音；鎖定螢幕或切到背景時通常會停止，不保證可以在鎖定畫面播放。
- 自動化測試只用 Playwright Chromium；Safari／iOS、Android、Firefox 的安裝與離線行為需要實機驗證（見 `phase8-notes.md` 人工驗證清單）。

## 11. 維護步驟（發布新版本）

1. 修改程式或資料。
2. 若是新版本：改 `js/site.js` 的 `SITE.version`，在 `data/changelog.json` 最上方新增同版本紀錄。
3. `node tools/build_offline.mjs`（重建 `sw.js`）。
4. `node tools/build_offline.mjs --check`、`node lab/tests/unit-phase8.mjs`。
5. 提交 `sw.js` 與修改的檔案。GitHub Pages 部署後，學生下次開啟網站（或 30 分鐘後的定期檢查）會在背景下載新版並看到更新提示。
