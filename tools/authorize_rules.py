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
- Phase 3.4：--levels／--rules 整批授權也會記錄該級別該規則「目前全部候選題」的內容雜湊；之後新增的教材、
  改變的誘答池或重新組合的題目雜湊不同，不會沿用舊授權 (建置工具只輸出雜湊相同的題目)。
- --questions 逐題授權：依題目所屬級別及規則建立授權，並記錄每題內容雜湊；建置工具只輸出列出且雜湊相同的題目，
  同一級別及規則日後新增或內容改變的題目不會沿用授權。
- --exclude 把個別候選題列為退回，建置工具永遠不輸出；ID 必須存在於 content/derived/。
- 本工具不產生、不修改任何題目或英文內容。完成後請執行 python3 tools/build_data.py 及 node tools/build_offline.mjs。

Phase 5.1a (G0-1、G0-5、G0-7)：
- 正式暫不出題字義 (assessment_holds_index.json；配對題 4 組字義全部檢查) 及依 H-1 排除的熟字僻義題目一律不可授權：
  逐題授權列出這類題目 → 拒絕；整批授權 → 不列入雜湊快照並列出略過數。
- quiz-rules.json authorizationPolicy.requireReviewRecord=true 時，--questions 與 --levels／--rules 都必須附
  --review-record <tools/derived_review_pack.py backfill 產生的審查決定紀錄>：
    逐題：每題必須在紀錄中「程式驗證通過＋ChatGPT 審查通過＋Howard 核准」三種狀態皆成立，且紀錄的內容雜湊＝目前候選題雜湊
          (審查後題目內容改變 → 舊審查失效，拒絕)。
    整批：紀錄的批次不可是逐題限定批次 (D1)，且 Howard 已在紀錄中核准該 (級別、規則、版本) 單位。
  撤銷 (--revoke) 與退回 (--exclude) 不需要審查紀錄。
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
    ap.add_argument('--review-record', default='', help='tools/derived_review_pack.py backfill 產生的審查決定紀錄 (Phase 5.1a)')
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
    # Phase 5.1a：資格閘門 (暫不出題字義、H-1 熟字僻義) 與審查紀錄
    cix = L.content_index(L.active_content_docs(content))
    blocker = L.derived_policy_blocker(content, doc, cix)
    policy = doc.get('authorizationPolicy') or {}
    granting = (a.levels and rules and not a.revoke) or bool(a.questions)
    record = None
    if granting and policy.get('requireReviewRecord'):
        if not a.review_record:
            sys.exit('拒絕：Phase 5 起授權 Derived 題目必須附 --review-record (tools/derived_review_pack.py backfill 產生的審查決定紀錄)。')
        record = L.load_review_record(a.review_record)
    elif a.review_record:
        record = L.load_review_record(a.review_record)
    if a.levels and rules and not a.revoke and record is not None:
        if record.get('batch') in (policy.get('perQuestionOnlyBatches') or []):
            sys.exit(f'拒絕：{record.get("batch")} 批次只能逐題授權 (--questions)，不可整級授權。')
        units = {(u.get('level'), u.get('ruleId'), u.get('ruleVersion')) for u in record.get('units') or []
                 if (u.get('howardDecision') or {}).get('decision') == 'approved' and (u.get('howardDecision') or {}).get('decidedBy') in L.APPROVERS}
        missing = [(n, r) for n in a.levels for r in rules if (n, r, versions[r]) not in units]
        if missing:
            sys.exit(f'拒絕：審查紀錄中 Howard 沒有核准這些 (級別、規則) 單位的整級授權：{missing}')
    for n in a.levels:
        for r in rules:
            cur = [x for x in auth if x.get('level') == n and x.get('ruleId') == r]
            if a.revoke:
                for x in cur:
                    auth.remove(x)
                    changes.append(f'撤銷 L{n} {r} {x.get("version")}')
                continue
            for x in cur:      # 舊版授權移除 (同版本重新授權＝以目前候選題重新建立授權快照)
                auth.remove(x)
            # Phase 3.4：整批授權也限制在「目前已審查的候選題」：記錄每題內容雜湊，
            # 之後新增教材、誘答池改變或重新組題產生的題目不會默默沿用這次授權 (需重新審查、重新授權)。
            snap = []
            blocked = 0
            for p in sorted((content / 'derived').glob(f'L{n}/*.json')):
                for q in L.load_json(p).get('questions') or []:
                    if q.get('ruleId') == r and q.get('ruleVersion') == versions[r] and q.get('officialLevel') == n:
                        if blocker(q):       # G0-1／G0-7：暫不出題字義、H-1 熟字僻義不列入授權快照
                            blocked += 1
                            continue
                        snap.append({'questionId': q['questionId'], 'sha256': L.question_hash(q)})
            if blocked:
                changes.append(f'L{n} {r}：略過 {blocked} 題 (暫不出題字義或 H-1 熟字僻義，不可授權)')
            if not snap:
                changes.append(f'略過 L{n} {r}：沒有候選題')
                continue
            item = {'level': n, 'ruleId': r, 'version': versions[r], 'authorizedBy': a.by, 'authorizedAt': now,
                    'questions': sorted(snap, key=lambda i: i['questionId'])}
            if a.note:
                item['noteZh'] = a.note
            auth.append(item)
            changes.append(f'授權 L{n} {r} {versions[r]} (目前候選題 {len(snap)} 題，內容雜湊鎖定)')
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
        refused = [(qid, blocker(found[qid])) for qid in a.questions if blocker(found[qid])]
        if refused:
            sys.exit('拒絕：以下題目涉及正式暫不出題字義或 H-1 排除的熟字僻義，不可授權：' + '；'.join(f'{q} ({r})' for q, r in refused[:10]))
        if record is not None:
            bad = L.review_record_problems(record, {qid: found[qid] for qid in a.questions})
            if bad:
                sys.exit('拒絕：審查紀錄未核准或內容已改變 (舊審查失效)：' + '；'.join(f'{q} ({r})' for q, r in bad[:10]))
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
        print(sync_pins(content, doc))
        print(f'已寫入 {path}。請重新執行 python3 tools/build_data.py 及 node tools/build_offline.mjs。')


def sync_pins(content, rules_doc):
    """Phase 4：把逐題授權題目的完整內容存入 content/derived-pinned.json。
    之後新增教材使誘答池或配對分組改變時，build_derived 會沿用已授權版本 (只要其 dependsOn 修訂號仍是最新)，
    已授權題目不會因重新組題而失效；教材修訂時 dependsOn 不符，固定版本自動失效 (需重新審查、授權)。"""
    pin_path = content / 'derived-pinned.json'
    old = {q['questionId']: q for q in (L.load_json(pin_path).get('questions') or [])} if pin_path.exists() else {}
    cur = {}
    for p in (content / 'derived').glob('L*/*.json'):
        for q in L.load_json(p).get('questions') or []:
            cur[q['questionId']] = q
    pins = []
    for x in rules_doc.get('authorized') or []:
        for i in x.get('questions') or []:
            body = next((q for q in (cur.get(i['questionId']), old.get(i['questionId'])) if q and L.question_hash(q) == i['sha256']), None)
            if body:
                pins.append(body)
    pins.sort(key=lambda q: q['questionId'])
    pin_path.write_text(json.dumps({'format': 'vocab6000-lab/derived-pinned', 'formatVersion': 1,
                                    'noteZh': '由 tools/authorize_rules.py 產生：Howard 逐題授權的 Derived 題目完整內容 (雜湊與 quiz-rules.json authorized 相同)。請勿手動修改。',
                                    'questions': pins}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    return f'已更新 {pin_path} (固定 {len(pins)} 題已授權 Derived 題目)。'


if __name__ == '__main__':
    main()
