# Phase 4 第一輪教材 (B-L1-001～B-L6-001) 核准紀錄

- 2026-12-13 Howard Chang 核准，依 `teacher_authorization.json`；匯入 ID `IMP-20261213-R1`。
- `locked/`：待審區鎖定後的完整複本 (`import-record.json` 含來源 SHA-256 與 lock 雜湊)。待審區 `content/staging/` 不進 git，這裡是唯一的版本紀錄。
- 尚未 promote：學生網站與 `data/` 不受影響。
- `assessment_holds.json`：6 個字義教材照原文核准，但暫不新增題目。
- 2026-12-13 修訂 (Howard 確認)：bridegroom/groom S001/S002 共用 `CEEC108-L4-0106-G01`、96 筆熟字僻義 `confirmed`，共 98 筆字義 revision +1 後重新核准並重新鎖定 (`content_revision_record_r1.json`，含前後兩次 lock 雜湊)。antonym、brassiere 音標保留 (`pronunciation_check_record.json`)。

還原待審區 (例如換了工作環境之後，promote 之前)：

```
mkdir -p content/staging/IMP-20261213-R1
cp -r content/review/phase4-round1/locked/* content/staging/IMP-20261213-R1/
python3 tools/import_batch.py promote IMP-20261213-R1 --by "Howard Chang" --dry-run
```

promote 會核對 lock 雜湊，檔案只要被改動就會拒絕。
