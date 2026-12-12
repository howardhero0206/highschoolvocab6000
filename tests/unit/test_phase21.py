"""
Phase 2.1 單元測試：Authored 40 題修訂、Derived 規則 1.1.0 (多義詞形語境、配對單義、分詞邊界、審查暫緩)、
未核准題不進正式資料及離線清單 (python3 -m unittest discover -s tests/unit -p 'test_*.py')
所有建置都在暫存資料夾進行，不會修改 repo。
"""
import collections, json, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

PATCH = ROOT / 'content' / 'review' / 'phase2-1' / 'authored_question_patch.json'
CREV = ROOT / 'content' / 'review' / 'phase2-1' / 'content_revision_record.json'
RREV = ROOT / 'content' / 'review' / 'phase2-1' / 'rationale_revision_record.json'


def run(*cmd, cwd=ROOT):
    return subprocess.run(list(cmd), cwd=cwd, capture_output=True, text=True)


def active_docs():
    docs = [L.load_json(p) for p in sorted((ROOT / 'content' / 'batches').glob('L*/*.json'))]
    sup = {b for d in docs for b in d.get('supersedes') or []}
    return [d for d in docs if d['batchId'] not in sup]


def authored():
    return [q for p in sorted((ROOT / 'content' / 'questions').glob('L*/*.json')) for q in L.load_json(p)['questions']]


class AuthoredRevisionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.patch = L.load_json(PATCH)
        cls.chg = {c['questionId']: c for c in cls.patch['changes']}
        cls.qs = authored()
        cls.rat = {c['questionId']: c for c in L.load_json(RREV)['changes']}
        cls.depfix = {(u['questionId'], u['dependsOnId']): u['revisionFrom'] for u in L.load_json(CREV)['authoredDependsOnUpdates']}

    def test_single_bank_per_level(self):
        # 原題庫與修訂題庫不可同時存在 (修訂已就地套用，批次 ID 不變)
        files = sorted(p.name for p in (ROOT / 'content' / 'questions').glob('L*/*.json'))
        self.assertEqual(files, [f'QB-L{n}-000.json' for n in range(1, 7)])

    def test_ids_and_revisions(self):
        ids = [q['questionId'] for q in self.qs]
        self.assertEqual(len(ids), 300)
        self.assertEqual(set(ids), set(self.patch['questionIdsProposedForApproval']))
        self.assertEqual(len(self.chg), 40)
        for q in self.qs:
            c = self.chg.get(q['questionId'])
            rc = self.rat.get(q['questionId'])
            if rc:
                # 誘答解析修訂：只改誘答 rationaleZh，revision +1，source revised
                self.assertNotIn(q['questionId'], self.chg)
                self.assertEqual(q['review']['revision'], rc['revisionFrom'] + 1)
                self.assertEqual(q['source'], 'revised')
                o = {x['key']: x for x in q['options']}
                for e in rc['edits']:
                    self.assertNotEqual(e['key'], q['correctOptionKey'])
                    self.assertEqual(o[e['key']]['rationaleZh'], e['after'])
            elif c:
                # 教材修訂只更新 dependsOn 修訂號；還原後必須與修訂提案完全相同
                undo = json.loads(json.dumps(q))
                for d in undo['dependsOn']:
                    d['revision'] = self.depfix.get((q['questionId'], d['id']), d['revision'])
                self.assertEqual(undo, c['replacement'])
                self.assertEqual(q['review']['revision'], c['expectedRevision'] + 1)
                self.assertEqual(q['source'], 'revised')
            else:
                self.assertEqual(q['review']['revision'], 0)
                self.assertEqual(q['source'], 'authored')
            self.assertEqual(q['review']['status'], 'ai-reviewed', '未經 Howard 核准不得改成 approved')

    def test_answer_balance_and_gsat_length(self):
        self.assertEqual(collections.Counter(q['correctOptionKey'] for q in self.qs), {'A': 75, 'B': 75, 'C': 75, 'D': 75})
        self.assertEqual(len({q['questionText'] for q in self.qs}), 300)
        import re
        for q in self.qs:
            if q['questionType'] == 'gsat-mock':
                n = len(re.findall(r"[A-Za-z]+(?:['’-][A-Za-z]+)*|_____", q['questionText']))
                self.assertTrue(20 <= n <= 25, (q['questionId'], n))

    def test_validator_and_dependencies(self):
        cix = L.content_index(active_docs())
        rules = L.load_json(ROOT / 'content' / 'quiz-rules.json')
        for p in sorted((ROOT / 'content' / 'questions').glob('L*/*.json')):
            iss = L.Issues()
            L.validate_questions(L.load_json(p), cix, rules, iss)
            self.assertEqual(iss.errors, [], p.name)
        for q in self.qs:
            for d in q['dependsOn']:
                self.assertEqual(L.current_revision(cix, d['id']), d['revision'], (q['questionId'], d['id']))

    def test_four_flagged_questions_revised(self):
        for qid in ('Q-CEEC108-L4-0003-S003-RS01', 'Q-CEEC108-L6-0033-S002-GM01', 'Q-CEEC108-L5-0608-S002-GM01', 'Q-CEEC108-L1-0117-S006-PR01'):
            self.assertIn(qid, self.chg)
        q = {x['questionId']: x for x in self.qs}
        self.assertNotIn('cropped', [o['text'] for o in q['Q-CEEC108-L6-0033-S002-GM01']['options']])
        self.assertNotIn('minor', [o['text'] for o in q['Q-CEEC108-L5-0608-S002-GM01']['options']])
        self.assertNotIn('under', [o['text'] for o in q['Q-CEEC108-L1-0117-S006-PR01']['options']])


class RationaleRevisionTests(unittest.TestCase):
    def test_counts_and_holds(self):
        rr = L.load_json(RREV)
        self.assertEqual(rr['applied'], 251)
        self.assertEqual(rr['conflicts'], [])
        held = L.load_json(ROOT / 'content' / 'authored-holds.json')['holds']
        self.assertEqual([h['questionId'] for h in held], ['Q-CEEC108-L4-0051-S002-GM01'])
        self.assertEqual(rr['skippedHeld'], ['Q-CEEC108-L4-0051-S002-GM01'])
        q = next(x for x in authored() if x['questionId'] == 'Q-CEEC108-L4-0051-S002-GM01')
        self.assertEqual(q['review']['revision'], 0, '暫緩題目內容維持原樣')
        self.assertIn('display', [o['text'] for o in q['options']])
        revs = collections.Counter((x['source'], x['review']['revision']) for x in authored())
        self.assertEqual(revs, {('revised', 1): 291, ('authored', 0): 9})

    def test_held_question_cannot_be_approved(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-p21h-'))
        try:
            shutil.copytree(ROOT / 'content', tmp / 'content')
            p = tmp / 'content' / 'questions' / 'L4' / 'QB-L4-000.json'
            r = run(sys.executable, 'tools/approve_batch.py', str(p), '--by', 'Howard Chang', '--ids', 'Q-CEEC108-L4-0051-S002-GM01', '--dry-run')
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn('核准 0 題', r.stdout)
            self.assertIn('審查暫緩', r.stdout)
        finally:
            shutil.rmtree(tmp)


class ContentRevisionTests(unittest.TestCase):
    """Howard 同意的 4 項教材修訂：保留 ID、revision +1、重新核准、題目 dependsOn 跟著更新"""

    def test_revisions_applied(self):
        rec = L.load_json(CREV)
        self.assertEqual(rec['decidedBy'], 'Howard Chang')
        prop = L.load_json(ROOT / rec['proposalFile'])['proposals']
        cix = L.content_index(active_docs())
        self.assertEqual(len(cix['senses']), 321)
        for c in rec['changes']:
            e, s = cix['senses'][c['senseId']]
            self.assertTrue(L.is_approved(s), c['senseId'])
            self.assertEqual(s['review']['revision'], c['revisionTo'])
            self.assertEqual(c['revisionTo'], c['revisionFrom'] + 1)
            for p in [x for x in prop if x['senseId'] == c['senseId']]:
                if p['field'] == 'meaningZh':
                    self.assertEqual(s['meaningZh'], p['suggestedEnOrMeaning'])
                else:
                    ex = next(x for x in s['examples'] if x['exampleId'] == f"{c['senseId']}-{p['field']}")
                    self.assertEqual((ex['en'], ex['zh']), (p['suggestedEnOrMeaning'], p['suggestedZh']))
        ids = {d['id'] for q in authored() for d in q['dependsOn']}
        for c in rec['changes']:
            for q in authored():
                for d in q['dependsOn']:
                    if d['id'] == c['senseId'] or d['id'].startswith(c['senseId'] + '-'):
                        self.assertEqual(d['revision'], c['revisionTo'], (q['questionId'], d['id']))
        self.assertTrue(ids)


class DerivedPolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.qs = [q for p in sorted((ROOT / 'content' / 'derived').glob('L*/*.json')) for q in L.load_json(p)['questions']]
        cls.cix = L.content_index(active_docs())
        groups = collections.defaultdict(set)
        for sid, (e, s) in cls.cix['senses'].items():
            if L.is_approved(s):
                f = cls.cix['forms'][s['formId']][1]
                groups[f['text'].lower()].add(s.get('senseGroupId') or sid)
        cls.poly = {w for w, g in groups.items() if len(g) > 1}
        cls.holds = {h['questionId'] for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}

    def word(self, sid):
        s = self.cix['senses'][sid][1]
        return self.cix['forms'][s['formId']][1]['text'].lower()

    def test_polysemous_forms_need_context(self):
        mc = [q for q in self.qs if q['questionType'] == 'meaning-choice']
        self.assertTrue(mc)
        for q in mc:
            if self.word(q['senseId']) in self.poly:
                self.assertIn('highlight', q, q['questionId'])
                self.assertIn('exampleId', q, q['questionId'])
                self.assertIn(q['exampleId'], [d['id'] for d in q['dependsOn']])
        for q in self.qs:
            if q['questionType'] == 'listening':
                self.assertNotIn(self.word(q['senseId']), self.poly, q['questionId'])
            if q['questionType'] == 'matching':
                for p in q['pairs']:
                    self.assertNotIn(p['en'].lower(), self.poly, q['questionId'])

    def test_rule_versions(self):
        rules = {r['ruleId']: r['version'] for r in L.load_json(ROOT / 'content' / 'quiz-rules.json')['rules']}
        for rid in ('R-meaning-choice', 'R-listening', 'R-pos-choice', 'R-matching'):
            self.assertEqual(rules[rid], '1.1.0')
        self.assertEqual(L.load_json(ROOT / 'content' / 'quiz-rules.json')['authorized'], [], '本輪不得授權規則')
        for q in self.qs:
            self.assertEqual(q['ruleVersion'], rules[q['ruleId']])

    def test_holds_not_generated(self):
        self.assertEqual(len(self.holds), 16)
        self.assertFalse(self.holds & {q['questionId'] for q in self.qs})

    def test_participle_boundary(self):
        js = ("import { participleOfVerb, loadApproved } from './tools/build_derived.mjs';"
              "const ix = loadApproved('content');"
              "console.log(JSON.stringify(['interested','building','tired','spring','bed','king','studied'].map(w => participleOfVerb(ix, w))));")
        r = run('node', '--input-type=module', '-e', js)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout.strip().splitlines()[-1]), [True, True, True, False, False, False, True])

    def test_context_runtime_mapping(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-p21-'))
        try:
            shutil.copytree(ROOT / 'content', tmp / 'content')
            r = run(sys.executable, 'tools/authorize_rules.py', '--content', str(tmp / 'content'), '--by', 'Howard Chang', '--levels', '1', '--rules', 'R-meaning-choice')
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            r = run(sys.executable, 'tools/build_data.py', '--content', str(tmp / 'content'), '--out', str(tmp / 'data'), '--quiet')
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            qs = L.load_json(tmp / 'data' / 'quiz' / 'L1' / 'meaning-choice.json')['questions']
            ctx = [q for q in qs if q.get('context')]
            self.assertTrue(ctx)
            for q in ctx:
                s, (a, b) = q['context']['sentence'], q['context']['spans'][0]
                self.assertEqual(s[a:b].lower(), q['highlight'].lower())
                self.assertNotIn(' ', q['questionText'])
        finally:
            shutil.rmtree(tmp)


class OfficialDataIsolationTests(unittest.TestCase):
    def test_no_unapproved_questions_in_data_or_offline(self):
        m = L.load_json(ROOT / 'data' / 'manifest.json')
        self.assertEqual(m['counts']['approvedQuestions'], 0)
        self.assertEqual(m['counts']['derivedQuestions'], 0)
        self.assertFalse(list((ROOT / 'data' / 'quiz').glob('L*/*.json')))
        sw = (ROOT / 'sw.js').read_text(encoding='utf-8')
        self.assertNotIn("'content/", sw)
        self.assertNotIn('"content/', sw)
        self.assertNotIn('QB-L', sw)


if __name__ == '__main__':
    unittest.main()
