#!/usr/bin/env python3
"""教材或題庫批次驗證 (Vocabulary 6000 Lab 規格 1.0.1)

用法 (repo 根目錄)：
  python3 tools/validate_content.py content  <教材批次.json>  [--out 報告資料夾] [--allow-mixed-level]
  python3 tools/validate_content.py questions <題庫批次.json> --content <教材批次.json> [...] [--out 報告資料夾]
輸出 report-{batchId}.md 及 review-{batchId}.csv；有錯誤時結束碼 1。
本工具只驗證，不修改檔案、不產生任何英文內容。
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402


def active_owner_map(exclude_batch):
    """content/batches 中其他有效批次已擁有的詞條 (被 supersedes 取代的批次不算)。"""
    docs = []
    for p in sorted((L.ROOT / 'content' / 'batches').glob('L*/*.json')):
        d = L.load_json(p)
        docs.append(d)
    superseded = {b for d in docs for b in d.get('supersedes') or []}
    owners = {}
    for d in docs:
        b = d.get('batchId')
        if b == exclude_batch or b in superseded:
            continue
        for e in d.get('entries') or []:
            owners[e.get('entryId')] = b
    return owners


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('kind', choices=['content', 'questions'])
    ap.add_argument('file')
    ap.add_argument('--content', nargs='*', default=[])
    ap.add_argument('--out', default='.')
    ap.add_argument('--allow-mixed-level', action='store_true', help='只用於格式範例')
    a = ap.parse_args()
    doc = L.load_json(a.file)
    issues = L.Issues()
    off = L.official_index(L.load_official())
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    bid = doc.get('batchId', Path(a.file).stem)
    if a.kind == 'content':
        owners = active_owner_map(bid)
        for b in doc.get('supersedes') or []:
            owners = {k: v for k, v in owners.items() if v != b}
        stats = L.validate_content(doc, off, issues, other_batches=owners, allow_mixed_level=a.allow_mixed_level)
        title = f'教材批次驗證報告 {bid}'
    else:
        cdocs = [L.load_json(p) for p in a.content]
        rules = L.load_json(L.ROOT / 'content' / 'quiz-rules.json')
        stats = L.validate_questions(doc, L.content_index(cdocs), rules, issues)
        title = f'題庫批次驗證報告 {bid}'
    L.write_report(out / f'report-{bid}.md', out / f'review-{bid}.csv', title, stats, issues)
    print(f'{title}：Schema {"通過" if stats.get("schemaValid") else "未通過"}，錯誤 {len(issues.errors)}，警告 {len(issues.warnings)} → {out}/report-{bid}.md')
    sys.exit(1 if issues.errors else 0)


if __name__ == '__main__':
    main()
