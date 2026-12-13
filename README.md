# Vocabulary 6000 Lab｜高中英文分級字彙學習平台

Small words. Big possibilities.

A free, personalized English vocabulary learning platform based on the CEEC Levels 1–6 vocabulary list.

- 網站：<https://howardhero0206.github.io/highschoolvocab6000/>
- 字庫：大考中心高中英文參考詞彙表 (111 學年度起適用)，Level 1～6 共 6,012 個官方詞條
- 架構：沿用 GSAT Vocabulary Lab v8.2.2 (靜態網站、免登入、本機儲存、PWA 離線)；學習紀錄與 GSAT Vocabulary Lab 完全分開

## 目錄

| 路徑 | 內容 |
|---|---|
| `index.html`、`css/`、`js/`、`assets/`、`sw.js`、`manifest.webmanifest` | 網站 |
| `data/` | 網站資料 (由 `tools/build_data.py` 產生，只含已核准教材，請勿手動修改) |
| `content/official/` | 官方 6,012 詞條 (唯一詞條來源) |
| `content/batches/L{n}/`、`content/questions/L{n}/` | 教材批次及題庫批次 (ChatGPT 編寫、Howard 核准) |
| `content/drafts/` | 試行教材 (不參與建置) |
| `content/quiz-rules.json` | Derived 題型規則及授權清單 |
| `schema/` | 教材及題庫 JSON Schema (規格 1.0.1) 與範例 |
| `tools/` | 驗證、核准、建置及離線清單工具 |
| `tests/` | 靜態檢查、單元測試、端對端測試 |
| `docs/` | 匯入規格、學生使用指南、儲存及 PWA 說明、發布 (DEPLOY.md) |
| `.github/workflows/pages.yml` | GitHub Pages 發布：只部署白名單檔案，只在 main 部署 |

## 常用指令

```
python3 tools/validate_content.py content <教材檔> --out <報告資料夾>
python3 tools/approve_batch.py <教材檔> --by "Howard Chang" --all     # 只有 Howard
python3 tools/build_data.py && node tools/build_offline.mjs
node tools/build_site.mjs --out _site          # 建立並驗證部署產物 (GitHub Actions 同樣執行)

node tests/check-ui-text.mjs && node tests/check-isolation.mjs
node --test tests/unit/*.test.mjs
python3 -m unittest discover -s tests/unit -p 'test_*.py'
python3 tests/fixtures/make_mock_content.py partial /tmp/v6k-mock-partial
python3 tools/build_data.py --content /tmp/v6k-mock-partial --out /tmp/v6k-mock-partial/data
node tests/e2e/scenarios.mjs
node tests/e2e/isolation.mjs --gsat <GSAT Vocabulary Lab 的 lab 資料夾>
node tests/e2e/retired-sense.mjs              # 教材有已上線字義改為 retired 時必跑 (docs/BATCH-IMPORT.md §7)
```

規格見 [docs/content-import-guide.md](docs/content-import-guide.md)。

---
Designed & Developed by Howard Chang｜Kaohsiung Girls' Senior High School
