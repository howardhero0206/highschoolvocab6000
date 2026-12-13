# 待審批次 IMP-20261213-R1

- 匯入時間：2026-12-13T11:31:31+08:00
- 機械驗證：通過 (錯誤 0、警告 8)
- **機械驗證通過不等於英文品質審查通過**：自然度、CEFR、詞義、答案唯一性及誘答品質須由 ChatGPT 審查及 Howard 核准。

## 來源檔案

| 檔案 | 類型 | 批次 | SHA-256 |
|---|---|---|---|
| Round1_review_import_only.zip:B-L1-001.json | content | B-L1-001 | `009455cb70f889e9…` |
| Round1_review_import_only.zip:B-L2-001.json | content | B-L2-001 | `98fc6a0ff92ac3f3…` |
| Round1_review_import_only.zip:B-L3-001.json | content | B-L3-001 | `9324d5d95a5ef4bc…` |
| Round1_review_import_only.zip:B-L4-001.json | content | B-L4-001 | `a224f6998893332f…` |
| Round1_review_import_only.zip:B-L5-001.json | content | B-L5-001 | `5274acff755b6577…` |
| Round1_review_import_only.zip:B-L6-001.json | content | B-L6-001 | `b505e674b1ba5c23…` |

## 內容統計

- 詞條 600、字義 1,101、例句 1,101、搭配詞 2,202、題目 0

- B-L1-001：Level 1，100 詞條；審查狀態 {'ai-reviewed': 332}
- B-L2-001：Level 2，100 詞條；審查狀態 {'ai-reviewed': 300}
- B-L3-001：Level 3，100 詞條；審查狀態 {'ai-reviewed': 277}
- B-L4-001：Level 4，100 詞條；審查狀態 {'ai-reviewed': 289}
- B-L5-001：Level 5，100 詞條；審查狀態 {'ai-reviewed': 257}
- B-L6-001：Level 6，100 詞條；審查狀態 {'ai-reviewed': 246}

## 警告 (請人工確認)

- `same-meaning-no-group` CEEC108-L1-0013：多個字義中文相同「在……之後」但沒有共用 senseGroupId：CEEC108-L1-0013-S001, CEEC108-L1-0013-S002
- `same-meaning-no-group` CEEC108-L1-0034：多個字義中文相同「另一個；再一個」但沒有共用 senseGroupId：CEEC108-L1-0034-S001, CEEC108-L1-0034-S002
- `same-meaning-no-group` CEEC108-L1-0051：多個字義中文相同「攻擊；襲擊」但沒有共用 senseGroupId：CEEC108-L1-0051-S001, CEEC108-L1-0051-S003
- `same-meaning-no-group` CEEC108-L1-0079：多個字義中文相同「在……之前」但沒有共用 senseGroupId：CEEC108-L1-0079-S001, CEEC108-L1-0079-S002
- `same-meaning-no-group` CEEC108-L3-0035：多個字義中文相同「逮捕」但沒有共用 senseGroupId：CEEC108-L3-0035-S001, CEEC108-L3-0035-S002
- `same-meaning-no-group` CEEC108-L4-0106：多個字義中文相同「新郎」但沒有共用 senseGroupId：CEEC108-L4-0106-S001, CEEC108-L4-0106-S002
- `same-meaning-no-group` CEEC108-L5-0070：多個字義中文相同「拍賣」但沒有共用 senseGroupId：CEEC108-L5-0070-S001, CEEC108-L5-0070-S002
- `same-meaning-no-group` CEEC108-L5-0087：多個字義中文相同「出價；投標」但沒有共用 senseGroupId：CEEC108-L5-0087-S001, CEEC108-L5-0087-S003

## 下一步

1. ChatGPT／Howard 審查內容 (錯誤需先修正後重新交付)。
2. Howard 以 `python3 tools/approve_batch.py <待審檔> --by "Howard Chang" --all|--ids …` 核准。
3. `python3 tools/import_batch.py lock IMP-20261213-R1 --by "Howard Chang"` 鎖定核准版本。
4. `python3 tools/import_batch.py promote IMP-20261213-R1 --by "Howard Chang"` 移入正式教材並建置。
