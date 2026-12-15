#!/usr/bin/env python3
"""
Vocabulary 6000 Lab Phase 5 基準保存檢查 (Baseline Preservation Check)

用法 (repo 根目錄；需要 git 歷史含凍結基準 commit)：
  python3 tools/phase5_baseline_check.py [--ref 9a5e142] [--closure-ref 5ce2398] [--out PHASE5_BASELINE_PRESERVATION.json]

以 Phase 4 凍結基準 v0.15.6 (commit 9a5e142；結案紀錄 main 5ce2398) 為準，核對目前工作目錄：
- 官方詞條、教材批次、Authored 題庫檔案逐位元組相同 (沒有新增、刪除或修改；revision 沒有遞增)。
- Phase 4 審查與稽核紀錄 (content/review/) 沒有被覆寫或刪除 (Phase 5 只能新增 content/review/phase5* 檔案)。
- 暫緩、例外、等效覆蓋、Derived 授權 (4 題配對及雜湊)、Howard 答案變體決定不變。
- 固定 ID 與修訂號、6,012／66／10,189／10,990／31／139／15／32,970／10,051 等數字由資料動態計算，與基準相同。
- v0.15.6 修訂的 149 道既有題與基準逐欄相同 (Phase 5 專用檢查；Phase 4 規則「revision 必須遞增」不適用)。
- 學生端題目集合 (10,994 題) 相同；執行期題目只允許新增 answerVariants (輸入題) 及 lemma／group (Derived 輸入題) 欄位。
- 學習紀錄相關程式 (ID、命名空間、資料庫、備份、FSRS、熟悉度、測驗紀錄儲存) 與基準相同。
本工具唯讀，不修改任何檔案 (除了 --out)。
"""
import argparse
import collections
import hashlib
import json
import subprocess
import sys
import tarfile
import tempfile
import io
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

FROZEN = '9a5e142'
CLOSURE = '5ce2398'      # Phase 4 結案紀錄 (PR #28，只在 9a5e142 之後新增 content/review/phase4-final-remediation/ 5 個紀錄檔)
EXPECT = {'officialEntries': 6012, 'activeBatches': 66, 'approvedSenses': 10189, 'approvedAuthored': 10990, 'derivedAuthorized': 4,
          'studentSide': 10994, 'authoredHolds': 31, 'assessmentHoldRows': 139, 'variantEquivalences': 15, 'distractorRationales': 32970,
          'coverageEligible': 10051, 'coverageCovered': 10051}
IDENTICAL_FILES = ['content/authored-holds.json', 'content/derived-holds.json', 'content/derived-pinned.json', 'content/derived-answer-variants.json',
                   'content/review/assessment_holds_index.json', 'content/review/official_pos_gap_index.json',
                   'content/review/collocation_count_exceptions.json', 'content/review/phase4-final-remediation/variant_coverage_equivalence.json',
                   'schema/vocabulary-content.schema.json', 'schema/vocabulary-question.schema.json', 'manifest.webmanifest']
# 學習紀錄、FSRS、熟悉度、資料庫、備份、隔離相關程式：Phase 5.1a 不得修改
LEARNING_CODE = ['js/ids.js', 'js/namespace.js', 'js/store.js', 'js/backup.js', 'js/srs', 'js/quiz/qstore.js']
RUNTIME_ADDED_OK = {'answerVariants', 'lemma', 'group'}


def id_kind(i):
    import re
    if i.startswith('Q-'):
        return 'question'
    for k, pat in (('example', r'-EX\d+$'), ('collocation', r'-S\d{3}-C\d+$'), ('sense', r'-S\d{3}$'), ('form', r'-F\d+$'), ('entry', r'^CEEC108-L\d-\d{4}$')):
        if re.search(pat, i):
            return k
    return 'other'


def git(*a, binary=False):
    r = subprocess.run(['git', '-C', str(ROOT), *a], capture_output=True)
    if r.returncode:
        raise SystemExit(f'git {" ".join(a)} 失敗：{r.stderr.decode()[:300]}')
    return r.stdout if binary else r.stdout.decode('utf-8')


def ls_ref(ref, path):
    out = git('ls-tree', '-r', ref, '--', path)
    res = {}
    for line in out.splitlines():
        meta, name = line.split('\t', 1)
        res[name] = meta.split()[2]
    return res


# 只能新增的檔案：審查暫緩只會減少候選題 (Phase 5.1b 依 D1 審查新增 casual 例句相關暫緩)
APPEND_ONLY_FILES = {'content/derived-holds.json'}


def append_only(ref, f):
    """既有 holds／released 逐筆相同且順序不變、其他欄位相同；回傳 (是否符合, 新增的 questionId)。"""
    if f not in ls_ref(ref, f):
        return False, []
    old = json.loads(git('show', f'{ref}:{f}'))
    new = json.loads((ROOT / f).read_text(encoding='utf-8'))
    if {k: v for k, v in old.items() if k != 'holds'} != {k: v for k, v in new.items() if k != 'holds'}:
        return False, []
    oh, nh = old.get('holds') or [], new.get('holds') or []
    if nh[:len(oh)] != oh:
        return False, []
    added = nh[len(oh):]
    ok = all(h.get('questionId') and h.get('reasonZh') and h.get('source') and h.get('heldAt') for h in added)
    ok = ok and len({h['questionId'] for h in nh}) == len(nh)
    return ok, [h.get('questionId') for h in added]


def blob_sha(path):
    return git('hash-object', str(path)).strip()


def tree_compare(ref, path, allow_new_prefix=None):
    base = ls_ref(ref, path)
    cur = {p.relative_to(ROOT).as_posix(): p for p in sorted((ROOT / path).rglob('*')) if p.is_file() and '__pycache__' not in p.parts}
    changed = [f for f, h in base.items() if f in cur and blob_sha(cur[f]) != h]
    removed = [f for f in base if f not in cur]
    added = sorted(set(cur) - set(base))
    bad_added = [f for f in added if not (allow_new_prefix and any(f.startswith(x) for x in allow_new_prefix))]
    return {'baseFiles': len(base), 'currentFiles': len(cur), 'changed': changed, 'removed': removed, 'added': added, 'disallowedAdded': bad_added}


def export_ref(ref, paths, dest):
    data = git('archive', '--format=tar', ref, *paths, binary=True)
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        t.extractall(dest, filter='data') if sys.version_info >= (3, 12) else t.extractall(dest)


def metrics(root):
    """由 content/ 及 data/ 動態計算基準數字與 ID→revision 對照。"""
    root = Path(root)
    content = root / 'content'
    off = L.load_json(next((content / 'official').glob('*.json')))
    off_entries = off.get('entries') or off.get('words') or []
    docs = L.active_content_docs(content)
    cix = L.content_index(docs)
    approved_senses = {sid for sid, (e, s) in cix['senses'].items() if L.is_approved(s) and L.is_approved(e)}
    revs = {}
    for d in docs:
        for e in d['entries']:
            revs[e['entryId']] = L.revision_of(e)
            for f in e.get('forms') or []:
                revs[f['formId']] = L.revision_of(f)
            for s in e.get('senses') or []:
                revs[s['senseId']] = L.revision_of(s)
                for x in s.get('examples') or []:
                    revs[x['exampleId']] = L.revision_of(x)
                for c in s.get('collocations') or []:
                    if c.get('collocationId'):
                        revs[c['collocationId']] = L.revision_of(c)
    qs = {}
    for p in sorted((content / 'questions').glob('L*/*.json')):
        for q in L.load_json(p).get('questions') or []:
            qs[q['questionId']] = q
            revs[q['questionId']] = L.revision_of(q)
    appr = {i for i, q in qs.items() if L.is_approved(q)}
    rationales = sum(1 for i in appr for o in qs[i].get('options') or [] if (o.get('rationaleZh') or '').strip())
    holds_ix = L.load_json(content / 'review' / 'assessment_holds_index.json')['senses']
    held = {h['senseId'] for h in holds_ix} & approved_senses
    veq = L.load_json(content / 'review' / 'phase4-final-remediation' / 'variant_coverage_equivalence.json')
    rules = L.load_json(content / 'quiz-rules.json')
    auth = {x['questionId']: x['sha256'] for a in rules.get('authorized') or [] for x in a.get('questions') or []}
    rt = L.runtime_questions(root / 'data')
    rt_senses = set()
    for q in rt:
        for sid in L.question_senses(q):
            rt_senses.add(sid)
    eligible = approved_senses - held
    covered_q = eligible & rt_senses
    covered_eq = {x['senseId'] for x in veq['items']} & (eligible - covered_q)
    return {
        'officialEntries': len(off_entries), 'activeBatches': len(docs), 'approvedSenses': len(approved_senses), 'authoredAll': len(qs),
        'approvedAuthored': len(appr), 'derivedAuthorized': len(auth), 'studentSide': len(rt),
        'authoredHolds': len(L.load_json(content / 'authored-holds.json')['holds']), 'assessmentHoldRows': len(holds_ix),
        'variantEquivalences': len(veq['items']), 'distractorRationales': rationales,
        'coverageEligible': len(eligible), 'coverageCovered': len(covered_q) + len(covered_eq), 'coverageByQuestion': len(covered_q), 'coverageByEquivalence': len(covered_eq),
        '_revs': revs, '_qs': qs, '_auth': auth, '_rt': {q['questionId']: q for q in rt}, '_rules': rules,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--ref', default=FROZEN)
    ap.add_argument('--closure-ref', default=CLOSURE)
    ap.add_argument('--out', default='')
    a = ap.parse_args()
    ref_commit = git('rev-parse', a.ref + '^{commit}').strip()
    R, FAIL = {}, []

    def chk(name, ok, **info):
        R[name] = {'pass': bool(ok), **info}
        if not ok:
            FAIL.append(name)

    # 1. 檔案層級
    for path, key in [('content/official', 'official-identical'), ('content/batches', 'content-batches-identical'), ('content/questions', 'authored-banks-identical')]:
        t = tree_compare(ref_commit, path)
        chk(key, not t['changed'] and not t['removed'] and not t['added'], **t)
    closure_commit = git('rev-parse', a.closure_ref + '^{commit}').strip()
    t = tree_compare(closure_commit, 'content/review', allow_new_prefix=['content/review/phase5'])
    t['comparedWith'] = closure_commit
    chk('phase4-review-records-preserved', not t['changed'] and not t['removed'] and not t['disallowedAdded'], **t,
        noteZh='Phase 4 審查、稽核、結案紀錄不得覆寫或刪除；Phase 5 紀錄只能新增在 content/review/phase5*。')
    diffs = {f: ls_ref(ref_commit, f).get(f) != blob_sha(ROOT / f) for f in IDENTICAL_FILES if f not in APPEND_ONLY_FILES}
    files = {f: ('changed' if v else 'identical') for f, v in diffs.items()}
    appended = {}
    for f in APPEND_ONLY_FILES:
        ok, added = append_only(ref_commit, f)
        files[f] = ('identical' if not added else 'append-only') if ok else 'changed'
        diffs[f] = not ok
        if added:
            appended[f] = added
    chk('holds-exceptions-decisions-identical', not any(diffs.values()), files=files, appended=appended,
        noteZh='Phase 4 暫不出題、例外、決定紀錄與 v0.15.6 相同；content/derived-holds.json 只能「少出題」：既有暫緩及解除紀錄逐筆相同，'
               'Phase 5 只能在最後新增暫緩 (須附 reasonZh、source、heldAt)，不得刪除或改寫。')
    learn = {}
    for p in LEARNING_CODE:
        base = ls_ref(ref_commit, p)
        for f, h in base.items():
            learn[f] = 'identical' if (ROOT / f).exists() and blob_sha(ROOT / f) == h else 'changed'
    chk('learning-records-code-identical', all(v == 'identical' for v in learn.values()), files=learn,
        noteZh='ID、命名空間 (隔離)、IndexedDB、備份格式、FSRS／熟悉度 (js/srs)、測驗紀錄儲存 (qstore) 程式與 v0.15.6 相同。')

    # 2. 動態計算數字
    with tempfile.TemporaryDirectory(prefix='v6k-p5base-') as tmp:
        export_ref(ref_commit, ['content', 'data'], tmp)
        B = metrics(tmp)
    C = metrics(ROOT)
    nums = {k: {'expected': v, 'baseline': B[k], 'current': C[k]} for k, v in EXPECT.items()}
    chk('baseline-counts', all(x['expected'] == x['baseline'] == x['current'] for x in nums.values()), counts=nums,
        coverage={'baseline': [B['coverageByQuestion'], B['coverageByEquivalence']], 'current': [C['coverageByQuestion'], C['coverageByEquivalence']]})
    rb, rc = B['_revs'], C['_revs']
    rev_changed = sorted(i for i in rb if i in rc and rb[i] != rc[i])
    chk('ids-and-revisions-identical', set(rb) == set(rc) and not rev_changed, ids=len(rc), idsByKind=dict(collections.Counter(id_kind(i) for i in rc)),
        removed=sorted(set(rb) - set(rc))[:20], added=sorted(set(rc) - set(rb))[:20], revisionChanged=rev_changed[:20])
    rec = L.load_json(ROOT / 'content' / 'review' / 'phase4-final-remediation' / 'existing_question_revision_record.json')
    leak = L.load_json(ROOT / 'content' / 'review' / 'phase4-final-remediation' / 'claude_leak_fix_record.json')
    ids149 = sorted({r['questionId'] for r in rec} | {r['questionId'] for r in leak})
    diff149 = [i for i in ids149 if B['_qs'].get(i) != C['_qs'].get(i)]
    chk('existing-149-preserved-since-v0.15.6', len(ids149) == 149 and not diff149, count=len(ids149), changed=diff149,
        noteZh='Phase 5 專用：v0.15.6 修訂的 149 題與凍結基準逐欄相同 (revision 不再遞增)。Phase 4 結案時的同名檢查要求「revision 比 Phase 4 前增加」，'
               '以 v0.15.6 為基準重跑必然為 false，不適用 Phase 5，原 Phase 4 紀錄保留不覆寫。')
    auth_same = B['_auth'] == C['_auth']
    rb_rules, rc_rules = B['_rules'], C['_rules']
    chk('derived-authorization-preserved', auth_same and rb_rules.get('authorized') == rc_rules.get('authorized') and rb_rules.get('exclusions') == rc_rules.get('exclusions'),
        authorized=sorted(C['_auth']), sha256Unchanged=auth_same)
    vb = {r['ruleId']: r['version'] for r in rb_rules['rules']}
    vc = {r['ruleId']: r['version'] for r in rc_rules['rules']}
    R['rule-version-changes'] = {'pass': True, 'changes': {k: [vb.get(k), vc.get(k)] for k in sorted(set(vb) | set(vc)) if vb.get(k) != vc.get(k)},
                                 'addedPolicies': sorted(set(rc_rules) - set(rb_rules)),
                                 'noteZh': '規則改版只影響尚未授權的候選題；R-matching 維持 1.1.0，4 題已授權配對不受影響。'}
    # 3. 學生端執行期
    rtb, rtc = B['_rt'], C['_rt']
    field_changes = collections.Counter()
    bad_rt = []
    for i, qb in rtb.items():
        qc = rtc.get(i)
        if qc is None:
            continue
        added = set(qc) - set(qb)
        removed = set(qb) - set(qc)
        changed = {k for k in set(qb) & set(qc) if qb[k] != qc[k]}
        for k in added:
            field_changes['+' + k] += 1
        if removed or changed or (added - RUNTIME_ADDED_OK):
            bad_rt.append({'questionId': i, 'removed': sorted(removed), 'changed': sorted(changed), 'added': sorted(added - RUNTIME_ADDED_OK)})
    chk('student-side-runtime-preserved', set(rtb) == set(rtc) and len(rtc) == EXPECT['studentSide'] and not bad_rt,
        baseline=len(rtb), current=len(rtc), removed=sorted(set(rtb) - set(rtc))[:20], added=sorted(set(rtc) - set(rtb))[:20],
        addedFields=dict(field_changes), problems=bad_rt[:20],
        noteZh='學生端題目集合不變；只允許新增 answerVariants (題目已有的逐題拼法變體規格，G0-2) 及 Derived 輸入題 lemma／group。')
    out = {'documentType': 'phase5-baseline-preservation', 'formatVersion': 1, 'ref': a.ref, 'refCommit': ref_commit, 'closureCommit': closure_commit,
           'head': git('rev-parse', 'HEAD').strip(), 'workingTreeDirty': bool(git('status', '--porcelain').strip()),
           'pass': not FAIL, 'failed': FAIL, 'checks': R}
    txt = json.dumps(out, ensure_ascii=False, indent=1)
    if a.out:
        Path(a.out).write_text(txt + '\n', encoding='utf-8')
    print(json.dumps({k: v['pass'] for k, v in R.items()}, ensure_ascii=False))
    print('Phase 5 基準保存檢查：' + ('全部通過' if not FAIL else '未通過 ' + '、'.join(FAIL)))
    sys.exit(1 if FAIL else 0)


if __name__ == '__main__':
    main()
