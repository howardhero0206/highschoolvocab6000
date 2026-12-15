#!/usr/bin/env python3
"""
Vocabulary 6000 Lab Phase 5.1b：Derived 審查包新舊版逐題對照 (規則改版後的複審清單)

用法 (repo 根目錄)：
  python3 tools/derived_pack_diff.py --old <舊審查包資料夾> --new <新審查包資料夾> --old-review <舊回填 csv>
      [--skipped <build_derived --skipped 檔 (新版)>] [--issues <非 pass 問題 json>] [--presentation-changed matching ...] --out <資料夾>

輸出：
  <批次>_hash_comparison.json／.csv   新舊版聯集逐題：分類、舊／新題目 ID、舊／新 SHA-256、ruleVersion、實際變動欄位、
                                      舊判定、舊判定是否仍適用新雜湊、是否須複審、複審層級及原因、移除原因
  <批次>_rereview_items.csv           新版母體中須複審的題目 (附舊判定供參考，不可直接沿用)
  <批次>_rereview_summary.json        分類統計

分類：
  unchanged        內容雜湊相同 (含 ruleVersion)
  version-only     只有 ruleVersion 改變，其他欄位逐欄相同 (雜湊仍改變)
  content-changed  題目內容欄位改變
  new              新版才有的題目 ID
  removed          新版不再產生 (附略過原因)

原則：
- 雜湊改變的題目，舊判定一律不可直接套用 (oldReviewValidForNewHash=false)；version-only 須複審確認 (confirm)，
  content-changed、new 及舊判定非 pass 的題目須完整複審 (full)。
- 雜湊相同但受全域呈現／計分方式變更影響的題型 (--presentation-changed) 須複審呈現方式 (presentation)。
- 本工具只讀審查包，不修改 content/ 或任何審查紀錄。
"""
import argparse
import csv
import json
from collections import Counter
from pathlib import Path

CODE = {'meaning-choice': 'MC', 'word-choice': 'WC', 'spelling': 'SP', 'cloze-typing': 'CT', 'listening': 'LI', 'listen-spell': 'LS',
        'pos-choice': 'PO', 'matching': 'MA'}
LEVEL_ZH = {'full': '完整複審', 'confirm': '確認 (內容欄位未變，只有規則版本)', 'presentation': '確認呈現方式', 'none': '不需複審'}


def load_pack(d):
    d = Path(d)
    m = json.loads(next(d.glob('*_manifest.json')).read_text(encoding='utf-8'))
    c = json.loads(next(d.glob('*_candidates.json')).read_text(encoding='utf-8'))
    return m, {x['questionId']: x for x in c['candidates']}


def load_review(p):
    if not p:
        return {}
    with open(p, encoding='utf-8-sig', newline='') as f:
        return {r['questionId']: r for r in csv.DictReader(f)}


def word_of(q):
    """對照表的「字」欄：配對列英文；拼寫類為正解；例句題取標示字詞；聽力取播放文字；其餘為題幹"""
    t = q.get('questionType')
    if t == 'matching':
        return '／'.join(p.get('en', '') for p in q.get('pairs') or [])
    if t in ('word-choice', 'spelling', 'listen-spell', 'cloze-typing'):
        return q.get('correctAnswer')
    return (q.get('highlight') or {}).get('text') or (q.get('audio') or {}).get('text') or q.get('questionText', '')


def changed_fields(a, b):
    keys = sorted(set(a) | set(b))
    return [k for k in keys if k != 'ruleVersion' and a.get(k) != b.get(k)]


def main():
    ap = argparse.ArgumentParser(description='Derived 審查包新舊版逐題對照')
    ap.add_argument('--old', required=True)
    ap.add_argument('--new', required=True)
    ap.add_argument('--old-review', default='')
    ap.add_argument('--skipped', default='')
    ap.add_argument('--issues', default='')
    ap.add_argument('--presentation-changed', nargs='*', default=[])
    ap.add_argument('--out', required=True)
    a = ap.parse_args()

    om, old = load_pack(a.old)
    nm, new = load_pack(a.new)
    rev = load_review(a.old_review)
    issues = {}
    if a.issues:
        for x in json.loads(Path(a.issues).read_text(encoding='utf-8')):
            issues[x['questionId']] = x
    skipped = {}
    if a.skipped:
        for r in json.loads(Path(a.skipped).read_text(encoding='utf-8')).get('skipped') or []:
            skipped.setdefault((r['type'], r['senseId']), []).append(r)
    batch = nm.get('batch') or om.get('batch') or 'D'
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    rows = []
    for qid in sorted(set(old) | set(new), key=lambda x: ((old.get(x) or new.get(x))['question']['officialLevel'],
                                                          list(CODE).index((old.get(x) or new.get(x))['question']['questionType']), x)):
        o, n = old.get(qid), new.get(qid)
        oq, nq = (o or {}).get('question') or {}, (n or {}).get('question') or {}
        q = nq or oq
        t = q['questionType']
        r = rev.get(qid) or {}
        od, osev = r.get('decision', ''), r.get('severity', '')
        if o and n:
            if o['sha256'] == n['sha256']:
                cat = 'unchanged'
            else:
                cat = 'content-changed' if changed_fields(oq, nq) else 'version-only'
        else:
            cat = 'new' if n else 'removed'
        fields = changed_fields(oq, nq) if (o and n) else []
        valid = bool(o and n and o['sha256'] == n['sha256'] and r and r.get('sha256') == n['sha256'])
        reasons = []
        if cat == 'removed':
            level = 'none'
            sk = skipped.get((t, q['senseId'])) or []
            removal = '；'.join(f"{x['reason']}{(' (' + x['note'] + ')') if x.get('note') else ''}" for x in sk) or '(略過紀錄未列出)'
        else:
            removal = ''
            if cat in ('content-changed', 'new'):
                level = 'full'
                reasons.append('內容改變' if cat == 'content-changed' else '新增題目')
            elif cat == 'version-only':
                level = 'confirm'
                reasons.append('規則版本改變 (雜湊改變)，內容欄位與原審查版本相同')
            else:
                level = 'none'
            if od and od != 'pass':
                level = 'full'
                reasons.append(f'原判定 {od} 未解決')
            if t in a.presentation_changed:
                if level == 'none':
                    level = 'presentation'
                reasons.append('全域呈現方式變更 (配對左右欄獨立重排；計分不變)')
            if n and n.get('status') == 'authorized-existing':
                reasons.append('既有授權題：內容雜湊未變，授權仍有效')
        iss = issues.get(qid) or {}
        rows.append({
            'questionId': qid, 'oldQuestionId': qid if o else '', 'newQuestionId': qid if n else '', 'level': q['officialLevel'], 'type': t,
            'typeCode': CODE[t], 'senseId': q['senseId'], 'word': word_of(q), 'category': cat,
            'oldReviewNo': o.get('reviewNo') if o else '', 'newReviewNo': n.get('reviewNo') if n else '',
            'oldSha256': o['sha256'] if o else '', 'newSha256': n['sha256'] if n else '',
            'oldRuleVersion': oq.get('ruleVersion', ''), 'newRuleVersion': nq.get('ruleVersion', ''),
            'changedFields': fields, 'oldDecision': od, 'oldSeverity': osev, 'oldReasonZh': r.get('reasonZh', ''),
            'oldReviewValidForNewHash': valid, 'reReviewRequired': level != 'none', 'reReviewLevel': level, 'reReviewLevelZh': LEVEL_ZH[level],
            'reReviewReasonZh': '；'.join(reasons), 'removalReason': removal,
            'issueReviewNo': iss.get('reviewNo', ''), 'issueCategory': iss.get('ruleCategory', ''),
            'newStatus': n.get('status', '') if n else '', 'newRiskFlags': n.get('riskFlags', []) if n else [],
        })

    summary = {
        'format': 'vocab6000-lab/derived-pack-diff', 'batch': batch,
        'old': {'candidateSetSha256': om.get('candidateSetSha256'), 'toolVersion': om.get('toolVersion'), 'ruleVersions': om.get('ruleVersions'),
                'engineVersion': om.get('engineVersion'), 'population': len(old)},
        'new': {'candidateSetSha256': nm.get('candidateSetSha256'), 'toolVersion': nm.get('toolVersion'), 'ruleVersions': nm.get('ruleVersions'),
                'engineVersion': nm.get('engineVersion'), 'population': len(new)},
        'ruleVersionChanges': {k: [(om.get('ruleVersions') or {}).get(k), v] for k, v in (nm.get('ruleVersions') or {}).items()
                               if (om.get('ruleVersions') or {}).get(k) != v},
        'byCategory': dict(Counter(x['category'] for x in rows)),
        'byCategoryType': {f"{c}:{t}": n for (c, t), n in sorted(Counter((x['category'], x['typeCode']) for x in rows).items())},
        'reReview': dict(Counter(x['reReviewLevel'] for x in rows if x['category'] != 'removed')),
        'reReviewRequired': sum(1 for x in rows if x['reReviewRequired']),
        'oldReviewValidForNewHash': sum(1 for x in rows if x['oldReviewValidForNewHash']),
        'changedFieldCounts': dict(Counter(f for x in rows for f in x['changedFields'])),
        'removedByReason': dict(Counter(x['removalReason'].split(' (')[0].split('；')[0] for x in rows if x['category'] == 'removed')),
        'noteZh': '雜湊改變的題目舊判定不可沿用；version-only 須確認、content-changed／new／原判定非 pass 須完整複審；'
                  '配對題雜湊未變但呈現方式改變須確認呈現。正式回填請用新審查包的 *_review_template.csv (新雜湊)。',
    }
    (out / f'{batch}_hash_comparison.json').write_text(json.dumps({**summary, 'rows': rows}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    cols = ['questionId', 'level', 'typeCode', 'word', 'category', 'oldReviewNo', 'newReviewNo', 'oldSha256', 'newSha256', 'oldRuleVersion',
            'newRuleVersion', 'changedFields', 'oldDecision', 'oldSeverity', 'oldReviewValidForNewHash', 'reReviewRequired', 'reReviewLevel',
            'reReviewReasonZh', 'removalReason', 'issueReviewNo', 'issueCategory', 'newStatus']
    with open(out / f'{batch}_hash_comparison.csv', 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f)
        w.writerow(cols)
        for x in rows:
            w.writerow(['、'.join(x[c]) if isinstance(x[c], list) else x[c] for c in cols])
    rc = ['newReviewNo', 'questionId', 'level', 'typeCode', 'word', 'newSha256', 'category', 'reReviewLevel', 'reReviewLevelZh', 'reReviewReasonZh',
          'changedFields', 'oldDecision', 'oldSeverity', 'oldReasonZh', 'issueReviewNo', 'issueCategory', 'newRiskFlags']
    with open(out / f'{batch}_rereview_items.csv', 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f)
        w.writerow(rc)
        for x in sorted((x for x in rows if x['reReviewRequired']), key=lambda x: x['newReviewNo'] or 0):
            w.writerow(['、'.join(x[c]) if isinstance(x[c], list) else x[c] for c in rc])
    (out / f'{batch}_rereview_summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(json.dumps({k: summary[k] for k in ('byCategory', 'reReview', 'reReviewRequired', 'oldReviewValidForNewHash', 'removedByReason')},
                     ensure_ascii=False))


if __name__ == '__main__':
    main()
