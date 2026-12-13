# Phase 4 第一輪教材 (B-L1-001～B-L6-001) 核准紀錄

- 2026-12-13 Howard Chang 核准，依 `teacher_authorization.json`；匯入 ID `IMP-20261213-R1`。
- `locked/`：待審區鎖定後的完整複本 (`import-record.json` 含來源 SHA-256 與 lock 雜湊)。待審區 `content/staging/` 不進 git，這裡是唯一的版本紀錄。
- 尚未 promote：學生網站與 `data/` 不受影響。
- `assessment_holds.json`：6 個字義教材照原文核准，但暫不新增題目。

還原待審區 (例如換了工作環境之後，promote 之前)：

```
mkdir -p content/staging/IMP-20261213-R1
cp -r content/review/phase4-round1/locked/* content/staging/IMP-20261213-R1/
python3 tools/import_batch.py promote IMP-20261213-R1 --by "Howard Chang" --dry-run
```

promote 會核對 lock 雜湊，檔案只要被改動就會拒絕。
