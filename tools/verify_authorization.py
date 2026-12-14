#!/usr/bin/env python3
"""教師授權紀錄核對工具 (Vocabulary 6000 Lab Phase 2)

用法 (repo 根目錄)：
  python3 tools/verify_authorization.py content/review/phase2-pilot/teacher_authorization_record.json [--pre-approval]
  python3 tools/verify_authorization.py <紀錄> --print-ids B-L1-000-R01      列出該批授權核准的字義 ID (給 approve_batch.py --ids)

檢查：
- 紀錄是獨立授權文件 (documentType=teacher-authorization-record)，不是教材 Schema，不會被匯入 content/batches。
- --pre-approval：教材及題庫檔案的 SHA-256 必須與紀錄完全相同 (核准前；核准工具寫入 approvedBy 後雜湊會改變)。
- 核准後：比對「去除 review 核准欄位後」的內容是否仍與紀錄雜湊所指的原始檔一致 (需 --original-dir 指向未核准原檔)。
- 紀錄列出的 entryIds、formIds、senseIdsForApproval 與檔案中的 ID 完全一致 (不多不少)。
- 題庫紀錄的 questionIdsPendingTeacherApproval 與題庫檔案完全一致，且全部仍不是 approved。
- --question-patch：題庫依修訂提案 (phase2-authored-review-proposal) 修改後，雜湊不再等於紀錄；改為核對
  提案的 baseBatchSha256 與紀錄相同、修訂題與 replacement 完全相同、未修訂題 revision 未變；
  若同時給 --original-dir，另核對「原始檔＋40 個 replacement」與目前檔案逐題完全相同。
- --content-revisions：Howard 同意的教材修訂紀錄 (content-revision-record)。列出的字義先核對「目前內容＝提案值、原始內容＝紀錄的 before」
  且已重新核准，再從比對中排除；題目 dependsOn 依紀錄的 authoredDependsOnUpdates 還原修訂號後再比對。
- --rationale-revisions：誘答解析修訂紀錄 (rationale-revision-record)。核對目前解析＝紀錄 after、雜湊一致、只改誘答 rationaleZh，
  再把解析、revision、source 還原後比對 (修訂鏈：原始檔 → 40 題修訂 → 教材修訂 dependsOn → 誘答解析 → 整題修訂)。
- --question-revisions：Howard 核定的整題修訂紀錄 (question-revision-record)。目前題目雜湊＝紀錄 after，還原為 before 後再比對。
  可重複指定，依時間先後列出；還原時由最後一份開始。紀錄若附 patchFile 及逐欄 edits，另核對只改了 edits 列出的誘答欄位及 revision/source/changeNote。
- --later-depends-on-updates：整條修訂鏈之後 (Pilot 題目定稿後) 才發生的教材修訂紀錄 (content-remediation-record 或 content-revision-record)，
  可重複，依時間先後。只允許 authoredDependsOnUpdates 列出的 dependsOn 修訂號改變；比對前先還原為最早的 revisionFrom，再走既有修訂鏈。
- --approval-record：Howard 的 Authored 題正式核准紀錄 (teacher-question-approval-record)。核對題庫中 approved 的題目＝紀錄列出的題目、
  皆由核准者以工具寫入，再去除核准欄位後走上述修訂鏈比對。
本工具只讀取，不修改任何檔案。
"""
import argparse
import copy
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402


def sha256(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def find_batch(batch_id, kind):
    sub = 'batches' if kind == 'content' else 'questions'
    hits = list((L.ROOT / 'content' / sub).glob(f'L*/{batch_id}.json'))
    return hits[0] if hits else None


def strip_approval(doc):
    """去除核准工具寫入的欄位 (approvedBy、approvedAt，status approved → ai-reviewed)，用於核准後比對內容未變。"""
    d = copy.deepcopy(doc)

    def fix(o):
        r = o.get('review') if isinstance(o, dict) else None
        if r and r.get('status') == 'approved':
            r['status'] = 'ai-reviewed'
            r.pop('approvedBy', None)
            r.pop('approvedAt', None)
    for e in d.get('entries') or []:
        fix(e)
        for f in e.get('forms') or []:
            fix(f)
        for s in e.get('senses') or []:
            fix(s)
    for q in d.get('questions') or []:
        fix(q)
    return d


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('record')
    ap.add_argument('--pre-approval', action='store_true')
    ap.add_argument('--original-dir', help='核准後比對：未核准原始檔所在資料夾 (檔名 {batchId}.json)')
    ap.add_argument('--print-ids')
    ap.add_argument('--question-patch', help='Authored 題修訂提案 JSON (phase2-authored-review-proposal)')
    ap.add_argument('--content-revisions', help='Howard 同意的教材修訂紀錄 JSON (content-revision-record)')
    ap.add_argument('--rationale-revisions', help='誘答解析修訂紀錄 JSON (rationale-revision-record)')
    ap.add_argument('--question-revisions', action='append', default=[], help='Howard 核定的整題修訂紀錄 JSON (question-revision-record)，可重複，依時間先後')
    ap.add_argument('--later-depends-on-updates', action='append', default=[], help='修訂鏈之後的教材修訂紀錄 JSON (只同步題目 dependsOn 修訂號)，可重複，依時間先後')
    ap.add_argument('--approval-record', help='Howard 的 Authored 題正式核准紀錄 JSON (teacher-question-approval-record)')
    a = ap.parse_args()
    rec = L.load_json(a.record)
    if rec.get('documentType') != 'teacher-authorization-record':
        sys.exit('不是教師授權紀錄 (documentType 不符)。')
    if a.print_ids:
        b = next((x for x in rec['batches'] if x['batchId'] == a.print_ids), None)
        if not b:
            sys.exit(f'紀錄中沒有 {a.print_ids}')
        print(' '.join(b['senseIdsForApproval']))
        return
    errs, lines = [], []
    crev, cprop, depfix = {}, {}, {}
    if a.content_revisions:
        cr = L.load_json(a.content_revisions)
        if cr.get('documentType') != 'content-revision-record' or cr.get('decidedBy') not in L.APPROVERS:
            sys.exit('教材修訂紀錄格式不符或不是 Howard 的決定。')
        crev = {c['senseId']: c for c in cr.get('changes') or []}
        for pp in L.load_json(L.ROOT / cr['proposalFile'])['proposals']:
            cprop.setdefault(pp['senseId'], []).append(pp)
        for u in cr.get('authoredDependsOnUpdates') or []:
            depfix[(u['questionId'], u['dependsOnId'])] = u['revisionFrom']

    def check_revised_sense(s, orig_s):
        c = crev[s['senseId']]
        r = s.get('review') or {}
        if L.status_of(s) != 'approved' or r.get('revision') != c['revisionTo']:
            errs.append(f'{s["senseId"]}：修訂後未重新核准或 revision 不是 {c["revisionTo"]}')
        if orig_s is not None and (orig_s.get('review') or {}).get('revision', 0) != c['revisionFrom']:
            errs.append(f'{s["senseId"]}：原始 revision 與紀錄不符')
        for pp in c.get('proposals') or cprop.get(s['senseId'], []):
            if pp['field'] == 'meaningZh':
                cur, old = s.get('meaningZh'), (orig_s or {}).get('meaningZh')
                want_old = c['before'].get('meaningZh')
                if cur != pp['suggestedEnOrMeaning'] or (orig_s is not None and old != want_old):
                    errs.append(f'{s["senseId"]}：meaningZh 與提案或原始值不符')
            else:
                ex = next((x for x in s.get('examples') or [] if x['exampleId'].endswith(pp['field'])), None)
                ox = next((x for x in (orig_s or {}).get('examples') or [] if x['exampleId'].endswith(pp['field'])), None)
                if not ex or ex['en'] != pp['suggestedEnOrMeaning'] or ex['zh'] != pp['suggestedZh']:
                    errs.append(f'{s["senseId"]} {pp["field"]}：例句與提案不符')
                if orig_s is not None and (not ox or {'en': ox['en'], 'zh': ox['zh']} != c['before'].get(pp['field'])):
                    errs.append(f'{s["senseId"]} {pp["field"]}：原始例句與紀錄不符')

    def drop_revised(doc):
        d = copy.deepcopy(doc)
        for e in d.get('entries') or []:
            e['senses'] = [x for x in e.get('senses') or [] if x['senseId'] not in crev]
        return d

    rat = {}
    if a.rationale_revisions:
        rr = L.load_json(a.rationale_revisions)
        if rr.get('documentType') != 'rationale-revision-record':
            sys.exit('不是誘答解析修訂紀錄 (documentType 不符)。')
        rat = {c['questionId']: c for c in rr.get('changes') or []}

    def qhash(q):
        return hashlib.sha256(json.dumps(q, ensure_ascii=False, sort_keys=True).encode()).hexdigest()

    qrevs = []
    for path in a.question_revisions:
        qr = L.load_json(path)
        if qr.get('documentType') != 'question-revision-record' or qr.get('decidedBy') not in L.APPROVERS:
            sys.exit('整題修訂紀錄格式不符或不是 Howard 的決定。')
        if qr.get('patchFile') and qr.get('patchSha256') != sha256(L.ROOT / qr['patchFile']):
            errs.append(f'{path}：patchFile 雜湊與紀錄不符')
        qrevs.append({c['questionId']: c for c in qr.get('changes') or []})

    def check_field_edits(qid, before, after, edits):
        # 只允許 edits 列出的誘答 text / rationaleZh 改變，另加 revision+1、source、changeNote
        b, t = copy.deepcopy(before), copy.deepcopy(after)
        bo = {x['key']: x for x in b['options']}
        for e in edits:
            if e['key'] == b.get('correctOptionKey'):
                errs.append(f'{qid}：不得修改正解選項'); continue
            if bo[e['key']].get(e['field']) != e['before']:
                errs.append(f'{qid} {e["key"]}.{e["field"]}：修訂前內容與紀錄不符')
            bo[e['key']][e['field']] = e['after']
        if t['review'].get('revision') != b['review'].get('revision', 0) + 1:
            errs.append(f'{qid}：revision 不是 +1')
        for k in ('revision', 'changeNote'):
            b['review'].pop(k, None); t['review'].pop(k, None)
        b.pop('source', None); t.pop('source', None)
        if b != t:
            errs.append(f'{qid}：修訂後有 edits 以外的欄位改變')

    late = {}
    for path in a.later_depends_on_updates:
        lr = L.load_json(path)
        if lr.get('documentType') not in ('content-remediation-record', 'content-revision-record') or lr.get('decidedBy') not in L.APPROVERS:
            sys.exit(f'{path}：教材修訂紀錄格式不符或不是 Howard 的決定。')
        for u in lr.get('authoredDependsOnUpdates') or []:
            k = (u['questionId'], u['dependsOnId'])
            late[k] = (late[k][0] if k in late else u['revisionFrom'], u['revisionTo'])

    def undo_late_deps(q):
        if not late:
            return q
        q = copy.deepcopy(q)
        for dep in q.get('dependsOn') or []:
            k = (q['questionId'], dep['id'])
            if k in late:
                if dep['revision'] != late[k][1]:
                    errs.append(f'{q["questionId"]} {dep["id"]}：dependsOn 修訂號與教材修訂紀錄的 revisionTo 不符')
                dep['revision'] = late[k][0]
        return q

    def undo_question(q):
        q = undo_late_deps(q)
        for qrev in reversed(qrevs):
            c = qrev.get(q['questionId'])
            if not c:
                continue
            if qhash(q) != c['sha256After'] or qhash(c['before']) != c['sha256Before']:
                errs.append(f'{q["questionId"]}：與整題修訂紀錄的雜湊不同')
            if q.get('questionId') != c['before'].get('questionId') or q.get('correctOptionKey') != c['before'].get('correctOptionKey'):
                errs.append(f'{q["questionId"]}：整題修訂不得改變 questionId 或正解位置')
            if c.get('edits') is not None:
                check_field_edits(q['questionId'], c['before'], q, c['edits'])
            q = copy.deepcopy(c['before'])
        return q

    def undo_rationale(q):
        q = undo_question(q)
        c = rat.get(q['questionId'])
        if not c:
            return q
        if qhash(q) != c['sha256After']:
            errs.append(f'{q["questionId"]}：與誘答解析修訂紀錄的雜湊不同 (修訂後被改動)')
        q = copy.deepcopy(q)
        o = {x['key']: x for x in q['options']}
        for e in c['edits']:
            if e['key'] == q.get('correctOptionKey'):
                errs.append(f'{q["questionId"]}：不得修改正解選項的解析')
            if o[e['key']].get('rationaleZh') != e['after']:
                errs.append(f'{q["questionId"]} {e["key"]}：解析與修訂紀錄不符')
            o[e['key']]['rationaleZh'] = e['before']
        q['review']['revision'] = c['revisionFrom']
        q['review'].pop('changeNote', None)
        q['source'] = c['sourceFrom']
        if qhash(q) != c['sha256Before']:
            errs.append(f'{q["questionId"]}：還原後與修訂前雜湊不同 (解析以外的欄位被改動)')
        return q

    def undo_deps(q):
        q = undo_rationale(q)
        q = copy.deepcopy(q)
        for dep in q.get('dependsOn') or []:
            k = (q['questionId'], dep['id'])
            if k in depfix:
                dep['revision'] = depfix[k]
        return q
    tot = {'entries': 0, 'forms': 0, 'senses': 0, 'questions': 0}
    for b in rec.get('batches') or []:
        p = find_batch(b['batchId'], 'content')
        if not p:
            errs.append(f'{b["batchId"]}：content/batches 找不到檔案'); continue
        doc = L.load_json(p)
        h = sha256(p)
        if a.pre_approval:
            if h != b['sha256']:
                errs.append(f'{b["batchId"]}：SHA-256 不符 ({h} ≠ 紀錄 {b["sha256"]})')
        elif a.original_dir:
            op = Path(a.original_dir) / f'{b["batchId"]}.json'
            if sha256(op) != b['sha256']:
                errs.append(f'{b["batchId"]}：原始檔 SHA-256 與紀錄不符')
            else:
                od = L.load_json(op)
                if crev:
                    osen = {x['senseId']: x for e in od['entries'] for x in e.get('senses') or []}
                    for e in doc['entries']:
                        for x in e.get('senses') or []:
                            if x['senseId'] in crev:
                                check_revised_sense(x, osen.get(x['senseId']))
                if drop_revised(strip_approval(doc)) != drop_revised(od):
                    errs.append(f'{b["batchId"]}：去除核准欄位後內容與授權原始檔不同 (核准過程不得修改教材)')
        if crev and not a.original_dir:
            for e in doc['entries']:
                for x in e.get('senses') or []:
                    if x['senseId'] in crev:
                        check_revised_sense(x, None)
        ents = [e['entryId'] for e in doc['entries']]
        forms = [f['formId'] for e in doc['entries'] for f in e.get('forms') or []]
        senses = [s['senseId'] for e in doc['entries'] for s in e.get('senses') or []]
        for name, have, want in (('entryIds', ents, b['entryIds']), ('formIds', forms, b['formIds']), ('senseIdsForApproval', senses, b['senseIdsForApproval'])):
            if set(have) != set(want) or len(have) != len(want):
                errs.append(f'{b["batchId"]}：{name} 不一致；檔案多 {sorted(set(have) - set(want))[:5]}，紀錄多 {sorted(set(want) - set(have))[:5]}')
        exc = [s['senseId'] for e in doc['entries'] for s in e.get('senses') or [] if (s.get('officialPosException') or {}).get('decision') == 'include']
        rare = [s['senseId'] for e in doc['entries'] for s in e.get('senses') or [] if s.get('isRareSense') and s.get('rareSenseStatus') == 'confirmed']
        for name, have in (('posExceptionIncluded', exc), ('rareSenseConfirmed', rare)):
            want = b.get(name)
            if want is None:
                continue
            if isinstance(want, list):
                if set(want) != set(have):
                    errs.append(f'{b["batchId"]}：{name} 不一致；檔案多 {sorted(set(have) - set(want))}，紀錄多 {sorted(set(want) - set(have))}')
            elif len(have) != want:
                errs.append(f'{b["batchId"]}：{name} {len(have)} ≠ 紀錄 {want}')
        tot['entries'] += len(ents); tot['forms'] += len(forms); tot['senses'] += len(senses)
        lines.append(f'{b["batchId"]}：詞條 {len(ents)}、詞形 {len(forms)}、字義 {len(senses)}、詞性例外 {len(exc)}、熟字僻義 {len(rare)}')
    patch, chg, used = None, {}, set()
    if a.question_patch:
        patch = L.load_json(a.question_patch)
        if patch.get('kind') != 'phase2-authored-review-proposal':
            sys.exit('不是 Authored 題修訂提案 (kind 不符)。')
        chg = {c['questionId']: c for c in patch.get('changes') or []}
        if len(chg) != len(patch.get('changes') or []):
            errs.append('修訂提案有重複 questionId')
    appr_rec = None
    if a.approval_record:
        appr_rec = L.load_json(a.approval_record)
        if appr_rec.get('documentType') != 'teacher-question-approval-record' or appr_rec.get('authorizedBy') not in L.APPROVERS:
            sys.exit('Authored 題核准紀錄格式不符或不是 Howard 的決定。')
        appr_want = set(appr_rec.get('approvedAsIsQuestionIds') or []) | set(appr_rec.get('approvedAfterPatchQuestionIds') or [])
        appr_seen = set()
    for b in rec.get('questionBatches') or []:
        p = find_batch(b['batchId'], 'questions')
        if not p:
            errs.append(f'{b["batchId"]}：content/questions 找不到檔案'); continue
        h = sha256(p)
        doc = L.load_json(p)
        if patch is None:
            if b.get('sha256') and h != b['sha256']:
                errs.append(f'{b["batchId"]}：SHA-256 不符 (題庫不經核准工具修改，雜湊應維持不變)')
        else:
            base = (patch.get('baseBatchSha256') or {}).get(b['batchId'])
            if base != b.get('sha256'):
                errs.append(f'{b["batchId"]}：修訂提案的原始 SHA-256 與授權紀錄不符')
            orig = None
            if a.original_dir:
                op = Path(a.original_dir) / f'{b["batchId"]}.json'
                if sha256(op) != b['sha256']:
                    errs.append(f'{b["batchId"]}：原始檔 SHA-256 與紀錄不符')
                else:
                    orig = {q['questionId']: q for q in L.load_json(op)['questions']}
            for q in doc['questions']:
                qid = q['questionId']
                c = chg.get(qid)
                if appr_rec is not None:
                    q = strip_approval({'questions': [q]})['questions'][0]
                q = undo_deps(q)
                if c:
                    used.add(qid)
                    if q != c['replacement']:
                        errs.append(f'{qid}：與修訂提案 replacement 不同')
                    if orig is not None and orig[qid]['review'].get('revision') != c['expectedRevision']:
                        errs.append(f'{qid}：原始 revision 與 expectedRevision 不符')
                elif orig is not None and strip_approval({'questions': [q]})['questions'][0] != orig.get(qid):
                    errs.append(f'{qid}：未列入修訂，但內容與原始檔不同')
                elif orig is None and (q.get('review') or {}).get('revision', 0) != 0:
                    errs.append(f'{qid}：未列入修訂，但 revision 已改變')
        ids = [q['questionId'] for q in doc['questions']]
        want = b.get('questionIdsPendingTeacherApproval') or []
        if set(ids) != set(want) or len(ids) != len(want):
            errs.append(f'{b["batchId"]}：題目 ID 與紀錄不一致')
        appr = [q['questionId'] for q in doc['questions'] if L.status_of(q) == 'approved']
        if appr_rec is None:
            if appr:
                errs.append(f'{b["batchId"]}：{len(appr)} 題已是 approved，但紀錄註明尚未逐題核准')
            lines.append(f'{b["batchId"]}：題目 {len(ids)} (待教師逐題核准)')
        else:
            bad = [q['questionId'] for q in doc['questions'] if L.status_of(q) == 'approved' and not L.is_approved(q)]
            if bad:
                errs.append(f'{b["batchId"]}：{len(bad)} 題 approved 但缺核准者或核准時間：{bad[:3]}')
            extra = sorted(set(appr) - appr_want)
            if extra:
                errs.append(f'{b["batchId"]}：{len(extra)} 題 approved 但不在核准紀錄：{extra[:3]}')
            appr_seen |= set(appr)
            lines.append(f'{b["batchId"]}：題目 {len(ids)}，教師核准 {len(appr)}')
        tot['questions'] += len(ids)
    if appr_rec is not None:
        miss = sorted(appr_want - appr_seen)
        if miss:
            errs.append(f'核准紀錄有 {len(miss)} 題在題庫中不是 approved：{miss[:5]}')
        lines.append(f'Authored 正式核准：{len(appr_seen)} 題 (紀錄 {len(appr_want)} 題)')
    if patch is not None:
        missing = sorted(set(chg) - used)
        if missing:
            errs.append(f'修訂提案有 {len(missing)} 題不在題庫中：{missing[:5]}')
        lines.append(f'Authored 修訂提案：{len(used)} 題已套用，其餘題目維持原內容')
    print('\n'.join(lines))
    print(f'合計：詞條 {tot["entries"]}、詞形 {tot["forms"]}、字義 {tot["senses"]}、題目 {tot["questions"]}')
    if errs:
        print('✗ 授權紀錄核對失敗：', *errs, sep='\n  ')
        sys.exit(1)
    print('✓ 授權紀錄核對通過' + ('(核准前雜湊)' if a.pre_approval else ''))


if __name__ == '__main__':
    main()
