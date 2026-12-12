# ts-fsrs 5.4.2（本機副本）

GSAT Vocabulary Lab 的智慧間隔複習（Phase 4）使用開源套件 **ts-fsrs** 計算 FSRS 排程。
為了讓網站可以直接部署在 GitHub Pages、離線使用，也不依賴任何 CDN 或後端，套件檔案直接放在這個資料夾。

| 項目 | 內容 |
|---|---|
| 套件 | `ts-fsrs`（Open Spaced Repetition） |
| 版本 | **5.4.2**（固定版本，不自動更新） |
| 演算法 | FSRS-6（`FSRSVersion` 回傳 `v5.4.2 using FSRS-6.0`） |
| 授權 | MIT（全文見同資料夾 `LICENSE`） |
| 原始碼 | https://github.com/open-spaced-repetition/ts-fsrs（`packages/fsrs`） |
| 來源 | npm registry `ts-fsrs-5.4.2.tgz`，sha256 `f91a53b58c7269db5528ad420208217384be610a4146a137b85dcaa07e3301cb` |

## 檔案（皆未經修改，與 npm 套件內容逐位元組相同）

| 檔案 | 套件內路徑 | 大小 | SHA-256 |
|---|---|---|---|
| `index.mjs` | `package/dist/index.mjs`（ES Module 版本） | 61,245 bytes | `ad4a4b3b7e259fcbf02764454c8f9db4ea3bf5aae2f473198129ecb7728f1a19` |
| `LICENSE` | `package/LICENSE` | 1,079 bytes | `8b83a73dd2894ff553d6de6113064b3ad9dfad3f839837b61f3b183881131d01` |
| `package.json` | `package/package.json` | 2,234 bytes | `69a263f71ac532649957480fbd125b4eb4a9ed80716ccf1d567abfa0c605c651` |

`index.mjs` 沒有任何外部相依，瀏覽器以 `import … from '../../vendor/ts-fsrs-5.4.2/index.mjs'` 直接載入。
`lab/tests/unit-phase4.mjs` 的 S01 會檢查這三個檔案的雜湊，檔案被改動時測試會失敗。

## 本網站如何使用

- 只由 `lab/js/srs/fsrs.js` 匯入；其他程式一律透過 `fsrs.js` 取得排程結果，不直接呼叫套件。
- 固定參數與參數代號（`PARAMS_ID = gsat-fsrs6-default-r90-max365-v1`）寫在 `fsrs.js`，說明見 `lab/docs/SRS-ALGORITHM.md`。
- 所有間隔、記憶穩定度、難度與回想機率都由 ts-fsrs 計算；本網站沒有自行修改演算法。

## 更新套件的步驟（未來若需要）

1. 下載新版本 npm 套件，把 `dist/index.mjs`、`LICENSE`、`package.json` 放到新的資料夾 `lab/vendor/ts-fsrs-<版本>/`（保留舊資料夾直到驗證完成）。
2. 修改 `lab/js/srs/fsrs.js` 的匯入路徑與 `LIB_VERSION`；若演算法或預設參數改變，提高 `PARAMS_ID`。
3. 更新本檔與 `unit-phase4.mjs` 的雜湊，執行 Phase 4 單元測試與端對端測試。
4. 排程由作答紀錄重播得到，參數改變後可在「個人設定 → 由作答紀錄重新建立複習排程」重建，學生的作答紀錄不會遺失。
