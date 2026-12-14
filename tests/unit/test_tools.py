"""
單元測試：教材／題目驗證、建置及核准工具 (python3 -m unittest discover -s tests/unit -p 'test_*.py')
以 schema/sample-content-and-questions.json 為基準，逐項改壞後確認驗證器會擋下。
"""
import copy, json, subprocess, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

SAMPLE = json.loads((ROOT / 'schema' / 'sample-content-and-questions.json').read_text(encoding='utf-8'))
OFF = L.official_index(L.load_official(L.OFFICIAL_PATH))
RULES = L.load_json(ROOT / 'content' / 'quiz-rules.json')


def check_content(doc):
    iss = L.Issues()
    L.validate_content(doc, OFF, iss)
    return {x['code'] for x in iss.errors}, {x['code'] for x in iss.warnings}


def check_questions(qdoc, cdoc):
    iss = L.Issues()
    L.validate_questions(qdoc, L.content_index([cdoc]), RULES, iss)
    return {x['code'] for x in iss.errors}, {x['code'] for x in iss.warnings}


def approve(obj):
    obj['review'] = {'status': 'approved', 'approvedBy': 'Howard Chang', 'approvedAt': '2026-12-12T12:00:00+08:00'}


class ContentTests(unittest.TestCase):
    def setUp(self):
        self.c1 = copy.deepcopy(SAMPLE['contentL1'])
        self.c4 = copy.deepcopy(SAMPLE['contentL4'])

    def test_sample_valid(self):
        for doc in (self.c1, self.c4):
            err, warn = check_content(doc)
            self.assertEqual(err, set(), err)

    def test_official_6012(self):
        self.assertEqual(len(OFF), 6012)

    def test_example_too_short(self):
        ex = self.c1['entries'][0]['senses'][0]['examples'][0]
        ex['en'] = 'She has ability.'; ex['wordCount'] = 3
        self.assertTrue(check_content(self.c1)[0])

    def test_example_length_by_level(self):
        self.assertEqual(L.LEVEL_WORDS, {1: (8, 15), 2: (10, 18), 3: (15, 20), 4: (15, 22), 5: (20, 25), 6: (20, 25)})

    def test_target_missing(self):
        ex = self.c1['entries'][0]['senses'][0]['examples'][0]
        ex['target'] = {'text': 'capability'}
        self.assertTrue(check_content(self.c1)[0])

    def test_pos_outside_official(self):
        self.c1['entries'][0]['senses'][0]['pos'] = 'v.'
        self.assertTrue(check_content(self.c1)[0])

    def test_pos_exception_is_warning(self):
        s = self.c1['entries'][0]['senses'][0]
        s['pos'] = 'v.'
        s['officialPosException'] = {'decision': 'pending', 'reasonZh': '測試'}
        err, warn = check_content(self.c1)
        self.assertNotIn('pos-outside-official', err)

    def test_approved_requires_howard(self):
        s = self.c1['entries'][0]['senses'][0]
        s['review'] = {'status': 'approved', 'approvedBy': 'ChatGPT', 'approvedAt': '2026-12-12T12:00:00+08:00'}
        self.assertTrue(check_content(self.c1)[0])

    def test_approved_form_needs_phonetics(self):
        e = self.c1['entries'][0]
        approve(e); approve(e['forms'][0]); approve(e['senses'][0])
        e['forms'][0]['pronunciations'] = []
        self.assertTrue(check_content(self.c1)[0])

    def test_missing_form_review_does_not_bypass(self):
        e = self.c1['entries'][0]
        approve(e); approve(e['senses'][0])
        e['forms'][0].pop('review', None)
        self.assertTrue(check_content(self.c1)[0], '詞形沒有 review 時字義不可視為已核准')

    def test_entry_not_official(self):
        self.c1['entries'][0]['officialHeadword'] = 'abilityx'
        self.assertTrue(check_content(self.c1)[0])

    def test_wrong_level_batch(self):
        self.c1['level'] = 2
        self.assertTrue(check_content(self.c1)[0])

    def test_no_max_senses(self):
        e = self.c1['entries'][0]
        base = e['senses'][0]
        for k in range(2, 16):
            s = copy.deepcopy(base); s['senseId'] = f'{e["entryId"]}-S{k:03d}'
            s['examples'][0]['exampleId'] = f'{s["senseId"]}-EX01'
            for c in s.get('collocations') or []:
                c['collocationId'] = f'{s["senseId"]}-C01'
            s['meaningZh'] = f'能力{k}'
            e['senses'].append(s)
        self.assertNotIn('schema', check_content(self.c1)[0])


class QuestionTests(unittest.TestCase):
    def setUp(self):
        self.c1 = copy.deepcopy(SAMPLE['contentL1'])
        self.q1 = copy.deepcopy(SAMPLE['questionsL1'])
        self.c4 = copy.deepcopy(SAMPLE['contentL4'])
        self.q4 = copy.deepcopy(SAMPLE['questionsL4'])

    def q(self, code):
        return next(x for x in self.q1['questions'] if f'-{code}' in x['questionId'])

    def test_sample_valid(self):
        self.assertEqual(check_questions(self.q1, self.c1)[0], set())
        self.assertEqual(check_questions(self.q4, self.c4)[0], set())

    def test_spelling_requires_hint(self):
        self.q('SPD').pop('hint', None)
        self.assertTrue(check_questions(self.q1, self.c1)[0])

    def test_derived_requires_rule(self):
        self.q('MCD').pop('ruleId', None)
        self.assertTrue(check_questions(self.q1, self.c1)[0])

    def test_authored_cannot_have_D(self):
        q = self.q('PR')
        q['questionId'] = q['questionId'].replace('-PR01', '-PRD01')
        self.assertTrue(check_questions(self.q1, self.c1)[0])

    def test_gsat_mock_length_and_cefr(self):
        q = self.q4['questions'][0]
        q['stem'] = 'He ____ it.'
        self.assertTrue(check_questions(self.q4, self.c4)[0])

    def test_stale_dependency(self):
        q = self.q('MCD')
        for d in q.get('dependsOn') or []:
            d['revision'] = 99
        self.assertTrue(check_questions(self.q1, self.c1)[0])

    def test_question_level_mismatch(self):
        self.q1['batchId'] = self.q1['batchId'].replace('QB-L1-', 'QB-L2-')
        self.assertTrue(check_questions(self.q1, self.c1)[0])


class BuildTests(unittest.TestCase):
    def run_build(self, *args):
        return subprocess.run([sys.executable, str(ROOT / 'tools' / 'build_data.py'), *args], capture_output=True, text=True)

    def test_data_matches_content(self):
        r = self.run_build('--check')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_mock_cannot_build_to_data(self):
        with tempfile.TemporaryDirectory() as d:
            subprocess.run([sys.executable, str(ROOT / 'tests' / 'fixtures' / 'make_mock_content.py'), 'partial', d], check=True, capture_output=True)
            r = self.run_build('--content', d, '--out', str(ROOT / 'data'))
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('拒絕', r.stdout + r.stderr)

    def test_mock_writer_refuses_content_dir(self):
        r = subprocess.run([sys.executable, str(ROOT / 'tests' / 'fixtures' / 'make_mock_content.py'), 'partial', str(ROOT / 'content' / 'x')], capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)

    def test_production_data_has_no_mock(self):
        txt = ''.join(p.read_text(encoding='utf-8') for p in (ROOT / 'data').rglob('*.json'))
        self.assertNotIn('模擬字義', txt)
        self.assertNotIn('MOCK', txt)
        m = json.loads((ROOT / 'data' / 'manifest.json').read_text(encoding='utf-8'))
        self.assertEqual(m['counts']['official'], 6012)

    def test_approve_tool_only_howard_and_ai_reviewed(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'b.json'
            doc = copy.deepcopy(SAMPLE['contentL1'])
            p.write_text(json.dumps(doc, ensure_ascii=False), encoding='utf-8')
            tool = str(ROOT / 'tools' / 'approve_batch.py')
            r = subprocess.run([sys.executable, tool, str(p), '--by', 'ChatGPT', '--all'], capture_output=True, text=True)
            self.assertNotEqual(r.returncode, 0)
            r = subprocess.run([sys.executable, tool, str(p), '--by', 'Howard Chang', '--all'], capture_output=True, text=True)
            self.assertIn('核准 0 項', r.stdout, '未經 AI 審查完成的項目不可核准')
            for e in doc['entries']:
                e['review'] = {'status': 'ai-reviewed', 'aiReviewedBy': 'ChatGPT', 'aiReviewedAt': '2026-12-12T12:00:00+08:00'}
                for x in e['forms'] + e['senses']:
                    x['review'] = dict(e['review'])
            p.write_text(json.dumps(doc, ensure_ascii=False), encoding='utf-8')
            r = subprocess.run([sys.executable, tool, str(p), '--by', 'Howard Chang', '--all'], capture_output=True, text=True)
            out = json.loads(p.read_text(encoding='utf-8'))
            self.assertTrue(all(L.is_approved(s) for e in out['entries'] for s in e['senses']), r.stdout + r.stderr)


if __name__ == '__main__':
    unittest.main()


class AuthoredQualityChecks(unittest.TestCase):
    """docs/AUTHORED-QUESTION-QUALITY.md 的自動檢查 (只發警告)。"""

    def run_checks(self, qs):
        iss = L.Issues()
        L.authored_quality_checks({'questions': qs}, iss)
        self.assertEqual(iss.errors, [])
        return [x['code'] for x in iss.warnings]

    def q(self, stem, texts, qt='cloze-choice', key='A'):
        return {'questionId': 'Q-X', 'source': 'authored', 'questionType': qt, 'questionText': stem, 'correctOptionKey': key,
                'options': [{'key': k, 'text': t, 'rationaleZh': f'解析{k}{t}'} for k, t in zip('ABCD', texts)]}

    def test_article(self):
        self.assertIn('quality-article', self.run_checks([self.q('It takes about an _____ to walk.', ['hour', 'liter', 'gram', 'meter'])]))
        self.assertEqual(self.run_checks([self.q('It takes about an _____ to walk.', ['hour', 'inch', 'acre', 'ounce'])]), [])
        self.assertEqual(self.run_checks([self.q('She studies at a _____ in Taipei.', ['university', 'school', 'college', 'library'])]), [])

    def test_initial_case(self):
        self.assertIn('quality-initial-case', self.run_checks([self.q('_____ visits helped him.', ['Frequent', 'rare', 'final', 'forbidden'])]))
        self.assertEqual(self.run_checks([self.q('_____ visits helped him.', ['Frequent', 'Rare', 'Final', 'Forbidden'])]), [])

    def test_option_overlap(self):
        self.assertIn('quality-option-overlap', self.run_checks([self.q('The team reached the final.', ['決賽；期末考', '期末考', '熱身賽', '最後的'], qt='polysemy')]))

    def test_rationale_template(self):
        qs = []
        for i in range(5):
            x = self.q(f'Stem {i} _____.', ['a1', 'b1', 'c1', 'd1'])
            x['options'][1]['rationaleZh'] = '此處非及物動詞。'
            qs.append(x)
        self.assertIn('quality-rationale-template', self.run_checks(qs))
