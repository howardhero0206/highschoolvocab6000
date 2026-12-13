# GitHub Pages 發布 (GitHub Actions，Phase 3 起)

網站改由 `.github/workflows/pages.yml` 發布，只部署學生網站需要的檔案。repo 仍完整保存原始教材、題庫、候選題、審查紀錄、Schema 及工具，但這些檔案不會出現在網站上。

## 部署產物 (白名單)

`node tools/build_site.mjs --out _site` 只複製：

- `sw.js` 本身，以及 `sw.js` GENERATED 區塊 CORE／EXTRA 列出的檔案 (網站程式、樣式、圖示、manifest、`data/` 已核准資料、各級分級離線檔案)
- `vendor/ts-fsrs-5.4.2/LICENSE` (授權聲明)

複製時逐檔比對 sw.js 記錄的 SHA-256。另外檢查：

- 沒有 content／tools／tests／docs／schema／.github、.md、.py、模擬資料
- 只用相對路徑 (網站在 `/highschoolvocab6000/` 底下)
- manifest `id`、`start_url`、`scope`、快取前綴、SW 註冊範圍都沒變
- `data/manifest.json` 的檔案都在而且雜湊正確
- 學生端題目全部已核准，數量與 `data/manifest.json` 相同

任何一項不通過就不部署。加上 `--baseline <舊版 data>` 可以和舊版逐題比對。

## 工作流程何時部署

| 事件 | 檢查 | 部署 |
|---|---|---|
| Pull request (→ main) | ✔ | ✘ (不上傳產物，不影響正式網站) |
| push 到 main (合併 PR) | ✔ | ✔ (Pages 來源仍是「Deploy from a branch」時自動略過) |
| 在 main 手動執行 (Run workflow) | ✔ | ✔ |

部署到 `github-pages` 環境。另外，部署工作本身也限定 `refs/heads/main`。

## 切換步驟 (網站不中斷)

1. PR #3 的 Actions 檢查通過 (PR 只檢查，不部署)。
2. 合併 PR #3。這時 Pages 來源還是「Deploy from a branch」，GitHub 會照舊把 main 發布成 v0.3.0，網站照常可用。工作流程的檢查會執行，部署會自動略過。
3. 打開網站，確認 設定 → 版本 是 v0.3.0。
4. 到 Settings → Pages → Build and deployment → Source，選 **GitHub Actions**。不要選範本，repo 已經有 `pages.yml`。切換後網站應該仍然可以開啟 (舊的發布結果會保留到下一次部署)，請立刻重新整理確認一次。
5. 到 Settings → Environments → `github-pages` → Deployment branches，確認只允許 `main`。GitHub 建立環境時通常已經設好。
6. 到 Actions → Pages → **Run workflow** (branch: main)。完成後，網站就改由白名單產物提供。
7. 驗證：
   - 網站可以開啟，版本是 v0.3.0。
   - `…/highschoolvocab6000/content/quiz-rules.json` 和 `…/tools/build_data.py` 回應 404。
   - 已安裝的 App 不會出現更新提示，因為 sw.js 和兩種發布方式的檔案完全相同。

**回復方式**：把 Source 改回「Deploy from a branch」(main／root)，就恢復原本的發布方式。

之後每次合併到 main 都會自動檢查並部署；檢查不通過時，正式網站維持上一版。

## 本機驗證

```
node tools/build_site.mjs --out /tmp/v6k-deploy/site --baseline <舊版 data>
node tests/e2e/phase3.mjs --site /tmp/v6k-deploy/site
node tests/e2e/scenarios.mjs --site /tmp/v6k-deploy/site
node tests/e2e/phase2-quiz.mjs --site /tmp/v6k-deploy/site
node tests/e2e/isolation.mjs --site /tmp/v6k-deploy/site --gsat <GSAT lab 資料夾>
node tests/e2e/retired-sense.mjs --site /tmp/v6k-deploy/site   # 有停用已上線字義時
```
