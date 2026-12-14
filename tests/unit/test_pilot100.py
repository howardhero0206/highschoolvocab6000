"""
Pilot 100 發布前單元測試：28 題最終修訂 (final_patch_record)、300 題教師正式核准 (teacher_final_approval_record)、
正式資料只含已核准題目、版本資訊一致 (python3 -m unittest discover -s tests/unit -p 'test_*.py')
本測試只讀取 repo，不修改任何檔案。
"""
import collections, hashlib, json, re, subprocess, sys, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

REV = ROOT / 'content' / 'review' / 'phase2-1'
# Pilot 題目定稿後才發生、只同步 dependsOn 修訂號的教材修訂紀錄 (依時間先後)
LATER_DEP_RECORDS = [ROOT / 'content' / 'review' / 'phase4-remediation-r10' / 'content_revision_record.json']
MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01']


def authored():
    return [q for p in sorted((ROOT / 'content' / 'questions').glob('L*/QB-L?-000*.json')) for q in L.load_json(p)['questions']]


# Pilot 定稿後才發生的整題修訂 (Howard 核准；依時間先後)，接在授權修訂鏈最後
LATER_QREV_RECORDS = [ROOT / 'content' / 'review' / 'phase4-final-remediation' / 'pilot_question_revision_record.json']


def undo_later_question_revisions(q):
    """q 已去除核准欄位；還原 dependsOn 同步後核對 sha256After，再還原為修訂前狀態 (修訂前的 dependsOn 同步仍保留原值)。"""
    late = {}
    for p in LATER_DEP_RECORDS:
        if p.exists():
            for u in L.load_json(p).get('authoredDependsOnUpdates') or []:
                late.setdefault((u['questionId'], u['dependsOnId']), (u['revisionFrom'], u['revisionTo']))
    for p in reversed(LATER_QREV_RECORDS):
        if not p.exists():
            continue
        c = next((x for x in L.load_json(p)['changes'] if x['questionId'] == q['questionId']), None)
        if not c:
            continue
        t = json.loads(json.dumps(q))
        for d in t.get('dependsOn') or []:
            d['revision'] = late.get((t['questionId'], d['id']), (d['revision'],))[0]
        assert L.question_hash(t) == c['sha256After'], q['questionId']
        q = json.loads(json.dumps(c['before']))
        for d in q.get('dependsOn') or []:
            k = (q['questionId'], d['id'])
            if k in late:
                d['revision'] = late[k][1]
    return q


def unapproved(q):
    q = json.loads(json.dumps(q))
    r = q['review']
    if r.get('status') == 'approved':
        r['status'] = 'ai-reviewed'; r.pop('approvedBy', None); r.pop('approvedAt', None)
    return q


class FinalPatchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rec = L.load_json(REV / 'final_patch_record.json')
        cls.patch = L.load_json(REV / 'final_approved_patch.json')
        cls.qs = {q['questionId']: q for q in authored()}

    def test_record_matches_patch(self):
        self.assertEqual(self.rec['decidedBy'], 'Howard Chang')
        self.assertEqual(self.rec['patchSha256'], hashlib.sha256((REV / 'final_approved_patch.json').read_bytes()).hexdigest())
        self.assertEqual(self.rec['applied'], 28)
        self.assertEqual(self.rec['conflicts'], [])
        self.assertEqual(collections.Counter(c['changeType'] for c in self.rec['changes']), {'rationale-only': 25, 'option-and-rationale': 3})
        self.assertEqual({c['questionId'] for c in self.rec['changes']}, {p['questionId'] for p in self.patch['patches']})

    def test_patches_applied_exactly(self):
        pm = {p['questionId']: p for p in self.patch['patches']}
        for c in self.rec['changes']:
            q, b, p = undo_later_question_revisions(unapproved(self.qs[c['questionId']])), c['before'], pm[c['questionId']]
            self.assertEqual(L.question_hash(q), c['sha256After'], c['questionId'])
            self.assertEqual(L.question_hash(b), c['sha256Before'])
            self.assertEqual(b['review'].get('revision', 0), p['expectedRevision'])
            self.assertEqual(q['review']['revision'], p['expectedRevision'] + 1)
            self.assertEqual(q['source'], 'revised')
            for k in ('questionId', 'questionText', 'correctOptionKey', 'correctAnswer', 'translation', 'explanation', 'dependsOn', 'senseId', 'formId', 'entryId'):
                self.assertEqual(q.get(k), b.get(k), (c['questionId'], k))
            o = {x['key']: x for x in q['options']}
            for k in 'ABCD':
                if k == q['correctOptionKey']:
                    self.assertIsNone(o[k].get('rationaleZh'))
                    self.assertEqual(o[k], {x['key']: x for x in b['options']}[k])
                else:
                    self.assertEqual(o[k]['rationaleZh'], p['proposedOptionRationales'][k])
                    self.assertEqual(o[k]['text'], p['proposedOptionTextChanges'].get(k, p['expectedOptions'][k]))


class TeacherApprovalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rec = L.load_json(REV / 'teacher_final_approval_record.json')
        cls.qs = authored()

    def test_record(self):
        a, b = set(self.rec['approvedAsIsQuestionIds']), set(self.rec['approvedAfterPatchQuestionIds'])
        self.assertEqual((len(a), len(b), len(a & b)), (272, 28, 0))
        self.assertEqual(a | b, {q['questionId'] for q in self.qs})
        self.assertEqual(self.rec['authorizedBy'], 'Howard Chang')
        self.assertFalse(self.rec['derivedAuthorizationChanged'])

    def test_all_approved_by_tool(self):
        self.assertEqual(len(self.qs), 300)
        self.assertTrue(all(L.is_approved(q) for q in self.qs))
        self.assertEqual(collections.Counter(q['correctOptionKey'] for q in self.qs), {'A': 75, 'B': 75, 'C': 75, 'D': 75})
        for q in self.qs:
            if q['questionType'] == 'gsat-mock':
                n = len(re.findall(r"[A-Za-z]+(?:['’-][A-Za-z]+)*|_____", q['questionText']))
                self.assertTrue(20 <= n <= 25, (q['questionId'], n))

    def test_verify_chain_requires_approval_record(self):
        base = [sys.executable, 'tools/verify_authorization.py', 'content/review/phase2-pilot/teacher_authorization_record.json',
                '--question-patch', str(REV / 'authored_question_patch.json'), '--content-revisions', str(REV / 'content_revision_record.json'),
                '--rationale-revisions', str(REV / 'rationale_revision_record.json'), '--question-revisions', str(REV / 'question_revision_record.json'),
                '--question-revisions', str(REV / 'final_patch_record.json')]
        base += [a for p in LATER_QREV_RECORDS if p.exists() for a in ('--question-revisions', str(p))]
        # Pilot 定稿之後的教材修訂 (只同步 dependsOn 修訂號)，依時間先後
        for p in LATER_DEP_RECORDS:
            if p.exists():
                base += ['--later-depends-on-updates', str(p)]
        r = subprocess.run(base, cwd=ROOT, capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0, '沒有核准紀錄時，approved 題目必須被拒絕')
        r = subprocess.run(base + ['--approval-record', str(REV / 'teacher_final_approval_record.json')], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)


class ReleaseDataTests(unittest.TestCase):
    def test_data_only_approved(self):
        m = L.load_json(ROOT / 'data' / 'manifest.json')
        c = m['counts']
        got = [q['questionId'] for q in L.runtime_questions(ROOT / 'data')]
        pilot_only = all(p.name.startswith(f'B-{p.parent.name}-000') for p in (ROOT / 'content' / 'batches').glob('L*/*.json'))
        if pilot_only:
            self.assertEqual((c['official'], c['contentEntries'], c['approvedSenses'], c['approvedQuestions'], c['derivedQuestions']), (6012, 100, 321, 300, 4))
            self.assertEqual(sorted(got), sorted([q['questionId'] for q in authored()] + MATCH4))
        else:                    # 已匯入其他正式批次：Pilot 題目全部保留
            self.assertTrue(set([q['questionId'] for q in authored()] + MATCH4) <= set(got))
        holds = {h['questionId'] for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
        holds |= {h['questionId'] for h in L.load_json(ROOT / 'content' / 'authored-holds.json')['holds']}
        self.assertFalse(holds & set(got))
        ix = L.load_json(ROOT / 'data' / 'quiz' / 'index.json')
        per = collections.Counter()
        for k, n in ix['counts'].items():
            per[k.split('/')[1]] += n
        pilot = collections.Counter(q['questionType'] for q in authored()) + collections.Counter({'matching': 4})
        self.assertEqual(pilot, {'cloze-choice': 100, 'polysemy': 60, 'rare-sense': 40, 'preposition': 50, 'gsat-mock': 50, 'matching': 4})
        if pilot_only:
            self.assertEqual(per, pilot)
        else:
            self.assertEqual(sum(per.values()), len(got))
            self.assertTrue(all(per[k] >= n for k, n in pilot.items()))

    def test_versions_consistent(self):
        site = (ROOT / 'js' / 'site.js').read_text(encoding='utf-8')
        v = re.search(r"version: '([0-9.]+)'", site).group(1)
        self.assertEqual(L.load_json(ROOT / 'data' / 'changelog.json')['versions'][0]['version'], v)
        self.assertIn(f"const VERSION = '{v}'", (ROOT / 'sw.js').read_text(encoding='utf-8'))
        self.assertEqual(L.load_json(ROOT / 'data' / 'manifest.json')['dataVersion'], v)


if __name__ == '__main__':
    unittest.main()
