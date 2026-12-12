#!/usr/bin/env python3
"""
Howard 正式核准工具：把「AI 審查完成 (ai-reviewed)」且驗證無錯誤的教材標為 approved。

用法 (只有 Howard 執行)：
  python3 tools/approve_batch.py content/batches/L1/B-L1-001.json --by "Howard Chang" --all [--dry-run]
  python3 tools/approve_batch.py <檔案> --by "Howard Chang" --ids CEEC108-L1-0002 CEEC108-L1-0005-S002

規則：
- 檔案必須通過 tools/validate_content.py 的驗證 (錯誤 0)。
- 只核准 status 為 ai-reviewed 的項目；draft、pending、revision-needed、rejected 一律略過並列出。
- 核准詞條時，同時核准其 ai-reviewed 的詞形與字義；--ids 指定字義時，所屬詞條及詞形也必須已核准或一併為 ai-reviewed。
- 寫入 approvedBy、approvedAt；其他欄位不變。工具不會建立或修改英文內容。
"""
import argparse, json, sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('file')
    ap.add_argument('--by', required=True)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument('--all', action='store_true')
    g.add_argument('--ids', nargs='+')
    ap.add_argument('--dry-run', action='store_true')
    a = ap.parse_args()
    if a.by not in L.APPROVERS:
        sys.exit(f'拒絕：只有 {"、".join(sorted(L.APPROVERS))} 可以正式核准。')
    p = Path(a.file)
    doc = L.load_json(p)
    off = L.official_index(L.load_official(L.OFFICIAL_PATH))
    issues = L.Issues()
    L.validate_content(doc, off, issues)
    if issues.errors:
        sys.exit(f'拒絕：驗證有 {len(issues.errors)} 個錯誤，請先修正 (python3 tools/validate_content.py content {p})。')
    now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds')
    want = set(a.ids or [])
    done, skipped = [], []

    def approve(obj, oid):
        r = obj.setdefault('review', {'status': 'pending'})
        if r.get('status') == 'approved':
            return True
        if r.get('status') != 'ai-reviewed':
            skipped.append(f'{oid} ({r.get("status")})')
            return False
        r.update(status='approved', approvedBy=a.by, approvedAt=now)
        done.append(oid)
        return True

    for e in doc.get('entries') or []:
        eid = e.get('entryId')
        sel = a.all or eid in want or any(s.get('senseId') in want for s in e.get('senses') or [])
        if not sel:
            continue
        if not approve(e, eid):
            continue
        for f in e.get('forms') or []:
            approve(f, f.get('formId'))
        for s in e.get('senses') or []:
            if a.all or eid in want or s.get('senseId') in want:
                approve(s, s.get('senseId'))
    print(f'核准 {len(done)} 項；略過 {len(skipped)} 項' + (f'：{"、".join(skipped[:20])}' if skipped else ''))
    if not a.dry_run and done:
        p.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(f'已寫入 {p}。請重新執行 python3 tools/build_data.py 及 node tools/build_offline.mjs。')


if __name__ == '__main__':
    main()
