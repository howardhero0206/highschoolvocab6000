#!/usr/bin/env python3
"""Howard 授權 Derived 組題規則 (寫入 content/quiz-rules.json 的 authorized / exclusions)

用法 (只有 Howard 執行；審查 Derived 候選題及規則報告之後)：
  python3 tools/authorize_rules.py --by "Howard Chang" --levels 1 2 --rules R-meaning-choice R-spelling [--dry-run]
  python3 tools/authorize_rules.py --by "Howard Chang" --levels 1 2 3 4 5 6 --all-rules
  python3 tools/authorize_rules.py --by "Howard Chang" --exclude Q-CEEC108-L1-0002-S001-MCD01 --reason "誘答與正解語意相近"
  python3 tools/authorize_rules.py --by "Howard Chang" --revoke --levels 1 --rules R-spelling
  python3 tools/authorize_rules.py --by "Howard Chang" --questions Q-CEEC108-L3-0003-S001-MAD01 …   逐題授權 (只開放列出的題目及其目前內容版本)

規則：
- 授權的是 (級別、ruleId、目前版本)；規則改版後舊授權自動失效 (建置工具比對版本)。
- --questions 逐題授權：依題目所屬級別及規則建立授權，並記錄每題內容雜湊；建置工具只輸出列出且雜湊相同的題目，
  同一級別及規則日後新增或內容改變的題目不會沿用授權。
- --exclude 把個別候選題列為退回，建置工具永遠不輸出；ID 必須存在於 content/derived/。
- 本工具不產生、不修改任何題目或英文內容。完成後請執行 python3 tools/build_data.py 及 node tools/build_offline.mjs。
"""
import argparse
import json
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--by', required=True)
    ap.add_argument('--content', default=str(L.ROOT / 'content'))
    ap.add_argument('--levels', nargs='*', type=int, default=[])
    g = ap.add_mutually_exclusive_group()
    g.add_argument('--rules', nargs='*', default=[])
    g.add_argument('--all-rules', action='store_true')
    ap.add_argument('--questions', nargs='*', default=[])
    ap.add_argument('--exclude', nargs='*', default=[])
    ap.add_argument('--reason', default='')
    ap.add_argument('--revoke', action='store_true')
    ap.add_argument('--note', default='')
    ap.add_argument('--dry-run', action='store_true')
    a = ap.parse_args()
    if a.by not in L.APPROVERS:
        sys.exit(f'拒絕：只有 {"、".join(sorted(L.APPROVERS))} 可以授權組題規則。')
    content = Path(a.content)
    path = content / 'quiz-rules.json'
    doc = L.load_json(path)
    versions = {r['ruleId']: r['version'] for r in doc.get('rules') or []}
    rules = list(versions) if a.all_rules else a.rules
    unknown = [r for r in rules if r not in versions]
    if unknown:
        sys.exit(f'未知的規則：{unknown}')
    if any(n not in range(1, 7) for n in a.levels):
        sys.exit('級別必須是 1～6。')
    now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds')
    auth = doc.setdefault('authorized', [])
    changes = []
    for n in a.levels:
        for r in rules:
            cur = [x for x in auth if x.get('level') == n and x.get('ruleId') == r]
            if a.revoke:
                for x in cur:
                    auth.remove(x)
                    changes.append(f'撤銷 L{n} {r} {x.get("version")}')
                continue
            if any(x.get('version') == versions[r] for x in cur):
                continue
            for x in cur:      # 舊版授權移除
                auth.remove(x)
            item = {'level': n, 'ruleId': r, 'version': versions[r], 'authorizedBy': a.by, 'authorizedAt': now}
            if a.note:
                item['noteZh'] = a.note
            auth.append(item)
            changes.append(f'授權 L{n} {r} {versions[r]}')
    if a.questions:
        if a.levels or rules or a.revoke:
            sys.exit('--questions 不能與 --levels／--rules／--revoke 同時使用。')
        found = {}
        for p in (content / 'derived').glob('L*/*.json'):
            for q in L.load_json(p).get('questions') or []:
                if q['questionId'] in a.questions:
                    found[q['questionId']] = q
        bad = [q for q in a.questions if q not in found]
        if bad:
            sys.exit(f'content/derived 中沒有這些題目：{bad[:10]}')
        groups = {}
        for qid in a.questions:
            q = found[qid]
            if q.get('ruleVersion') != versions.get(q.get('ruleId')):
                sys.exit(f'{qid} 的規則版本與 quiz-rules.json 不同，請先重新產生候選題。')
            groups.setdefault((q['officialLevel'], q['ruleId']), []).append({'questionId': qid, 'sha256': L.question_hash(q)})
        for (n, r), items in sorted(groups.items()):
            for x in [x for x in auth if x.get('level') == n and x.get('ruleId') == r]:
                if not x.get('questions'):
                    sys.exit(f'L{n} {r} 已有整級授權，不能改為逐題授權 (請先 --revoke)。')
                auth.remove(x)
                items = x['questions'] + [i for i in items if i['questionId'] not in {y['questionId'] for y in x['questions']}] if x.get('version') == versions[r] else items
            item = {'level': n, 'ruleId': r, 'version': versions[r], 'authorizedBy': a.by, 'authorizedAt': now,
                    'questions': sorted(items, key=lambda i: i['questionId'])}
            if a.note:
                item['noteZh'] = a.note
            auth.append(item)
            changes.append(f'逐題授權 L{n} {r} {versions[r]}：' + '、'.join(i['questionId'] for i in items))
    auth.sort(key=lambda x: (x['level'], x['ruleId']))
    if a.exclude:
        known = set()
        for p in (content / 'derived').glob('L*/*.json'):
            known.update(q['questionId'] for q in L.load_json(p).get('questions') or [])
        bad = [q for q in a.exclude if q not in known]
        if bad:
            sys.exit(f'content/derived 中沒有這些題目：{bad[:10]}')
        if not a.reason:
            sys.exit('退回題目必須附 --reason。')
        ex = doc.setdefault('exclusions', [])
        have = {x['questionId'] for x in ex}
        for q in a.exclude:
            if q not in have:
                ex.append({'questionId': q, 'reasonZh': a.reason, 'decidedBy': a.by, 'decidedAt': now})
                changes.append(f'退回 {q}')
        ex.sort(key=lambda x: x['questionId'])
    print('\n'.join(changes) if changes else '沒有變更。')
    if changes and not a.dry_run:
        path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(f'已寫入 {path}。請重新執行 python3 tools/build_data.py 及 node tools/build_offline.mjs。')


if __name__ == '__main__':
    main()
