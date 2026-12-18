"""
Phase 5.1 D4 PART04 rule-fix 回歸測試 (Howard 2026-12-18 21:52 台北指示修正三題)。
ChatGPT 審查包 PART04 (基準 8a99f03) 判 D4 rule-fix 3 題：
- 例句填空 ambitious (Q-CEEC108-L4-0036-S002-CTD01)：audacious 也是 a 開頭 9 個字母 → 重寫題幹 (DSO-0001)。
- 例句填空 anchor (Q-CEEC108-L6-0043-S003-CTD01)：attach 也是 a 開頭 6 個字母 → 重寫題幹 (DSO-0002)。
- 詞性辨識 administrate (Q-CEEC108-L6-0021-S003-POD01)：句中 the more common verb administer 直接提示詞性 → 重寫題幹 (DSO-0003)。
做法：content/derived-stem-overrides.json 逐題替換題幹句子及翻譯；教材例句 (content/batches，Phase 4 結案凍結) 不變，
同一例句的其他題型照用教材例句。規則、引擎不改版。fixture：tests/phase5/fixtures/d4_stem_expected.json。
python3 -m unittest tests.phase5.test_phase51_d4_stem   (由 .github/workflows/e2e.yml phase5 工作以 discover 執行)
只讀取 repo，不寫入。
"""
import hashlib
import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

QS = {q['questionId']: q for p in sorted((ROOT / 'content' / 'derived').glob('L*/*.json')) for q in L.load_json(p)['questions']}
FX = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd4_stem_expected.json')
REG = L.load_json(ROOT / 'content' / 'derived-stem-overrides.json')
BASE = FX['baseCommit']
AMB, ANC, ADM = 'Q-CEEC108-L4-0036-S002-CTD01', 'Q-CEEC108-L6-0043-S003-CTD01', 'Q-CEEC108-L6-0021-S003-POD01'


def git_ok(*args):
    return subprocess.run(['git', '-C', str(ROOT), *args], capture_output=True).returncode == 0


class Scope(unittest.TestCase):
    def test_only_three_questions_differ(self):
        """對 8a99f03：題數 54,368 不變，只有 3 題 SHA 改變；其餘 54,365 題完整 SHA 相同 (含全部已授權題)"""
        self.assertEqual(len(QS), FX['count'])
        self.assertEqual(sorted(FX['changed']), sorted([AMB, ANC, ADM]))
        for q, h in FX['changed'].items():
            self.assertEqual(L.question_hash(QS[q]), h['to'], q)
            self.assertNotEqual(h['from'], h['to'])
        keep = sorted(q for q in QS if q not in FX['changed'])
        self.assertEqual(len(keep), FX['unchanged']['count'])
        agg = hashlib.sha256(''.join(f'{q}\t{L.question_hash(QS[q])}\n' for q in keep).encode()).hexdigest()
        self.assertEqual(agg, FX['unchanged']['aggregateSha256'])

    def test_only_stem_fields_changed(self):
        """3 題只改 questionText、translation 及 review.changeNote；ID、答案、提示、選項、dependsOn (仍記錄原例句) 不變"""
        if not git_ok('cat-file', '-e', f'{BASE}^{{commit}}'):
            self.skipTest('取不到 8a99f03 (淺層 clone)')
        for qid in FX['changed']:
            q = QS[qid]
            lv = qid.split('-')[2]
            files = subprocess.run(['git', '-C', str(ROOT), 'ls-tree', '--name-only', f'{BASE}', f'content/derived/{lv}/'], capture_output=True, text=True).stdout.split()
            old = next(x for f in files for x in json.loads(subprocess.run(['git', '-C', str(ROOT), 'show', f'{BASE}:{f}'], capture_output=True, text=True).stdout)['questions'] if x['questionId'] == qid)
            diff = sorted(k for k in set(q) | set(old) if q.get(k) != old.get(k))
            self.assertEqual(diff, ['questionText', 'review', 'translation'], qid)
            self.assertEqual({k: v for k, v in q['review'].items() if k != 'changeNote'}, old['review'])
            self.assertEqual(old['questionText'], FX['changed'][qid]['baseQuestionText'])
            self.assertIn(f'{q["exampleId"]}', [d['id'] for d in q['dependsOn'] if d['role'] == 'stem'])

    def test_teaching_material_and_rules_unchanged(self):
        """教材 (content/batches、official、questions) 與 8a99f03 相同；規則、引擎不改版；其他登錄不變"""
        if not git_ok('cat-file', '-e', f'{BASE}^{{commit}}'):
            self.skipTest('取不到 8a99f03 (淺層 clone)')
        self.assertTrue(git_ok('diff', '--quiet', BASE, '--', 'content/batches', 'content/official', 'content/questions', 'content/quiz-rules.json',
                               'content/derived-holds.json', 'content/derived-competitors.json', 'content/derived-cue-register.json',
                               'content/derived-pinned.json', 'content/derived-answer-variants.json', 'js/quiz/lang.js'))
        self.assertIn("ENGINE_VERSION = '1.6.0'", (ROOT / 'tools' / 'build_derived.mjs').read_text(encoding='utf-8'))


class Register(unittest.TestCase):
    def test_register_entries(self):
        """登錄 3 筆：題型、例句、baseEn 等於目前教材例句；英文句子只出現目標字一次；記錄 Howard 指示及起草者"""
        cix = L.content_index(L.active_content_docs(ROOT / 'content'))
        self.assertEqual([o['questionId'] for o in REG['overrides']], [AMB, ANC, ADM])
        self.assertEqual([o['overrideId'] for o in REG['overrides']], ['DSO-0001', 'DSO-0002', 'DSO-0003'])
        for o in REG['overrides']:
            ex = cix['examples'][o['exampleId']][2]
            self.assertEqual(ex['en'], o['baseEn'], o['overrideId'])
            self.assertNotEqual(o['en'], o['baseEn'])
            self.assertEqual(len(re.findall(rf'(?<![A-Za-z]){o["target"]["text"]}(?![A-Za-z])', o['en'], re.I)), 1)
            self.assertEqual((o['requestedBy'], o['draftedBy']), ('Howard', 'Claude'))
            self.assertTrue(o['reasonZh'] and '(' not in o['zh'] and '（' not in o['zh'])
            q = QS[o['questionId']]
            self.assertEqual(q['questionType'], o['questionType'])
            self.assertEqual(q['translation'], o['zh'])
            self.assertIn(o['overrideId'], q['review']['changeNote'])

    def test_stems(self):
        """例句填空：題幹＝改寫句只遮住答案，提示仍為 a＋9／a＋6；詞性辨識：題幹＝改寫句，畫線 administrate，沒有 verb、administer 等直接線索"""
        by = {o['questionId']: o for o in REG['overrides']}
        for qid, n in ((AMB, 9), (ANC, 6)):
            q, o = QS[qid], by[qid]
            self.assertEqual(q['questionText'], o['en'].replace(o['target']['text'], '_____', 1))
            self.assertEqual(q['hint'], {'firstLetter': 'a', 'letterCount': n})
            self.assertEqual(q['acceptedAnswers'], [o['target']['text']])
        q = QS[ADM]
        self.assertEqual(q['questionText'], by[ADM]['en'])
        self.assertEqual(q['highlight'], {'text': 'administrate', 'occurrence': 1})
        self.assertEqual(q['correctAnswer'], '動詞(v.)')
        self.assertFalse(re.search(r'\b(verb|noun|adjective|adverb|administer|administration)\b', q['questionText'], re.I))
        self.assertNotIn('administer', q['translation'])

    def test_other_types_keep_teaching_example(self):
        """同一例句的其他題型 (英翻中、詞性辨識) 照用教材例句"""
        for qid, ex in (('Q-CEEC108-L4-0036-S002-MCD01', 'CEEC108-L4-0036-S002-EX01'), ('Q-CEEC108-L4-0036-S002-POD01', 'CEEC108-L4-0036-S002-EX01'),
                        ('Q-CEEC108-L6-0043-S003-MCD01', 'CEEC108-L6-0043-S003-EX01'), ('Q-CEEC108-L6-0043-S003-POD01', 'CEEC108-L6-0043-S003-EX01')):
            base = next(o['baseEn'] for o in REG['overrides'] if o['exampleId'] == ex)
            self.assertEqual(QS[qid]['questionText'], base, qid)
            self.assertNotIn('changeNote', QS[qid]['review'])


class Relock(unittest.TestCase):
    def test_d4_relock_and_carry_over(self):
        """D4 母體 16,146、樣本 3,260 不變 (樣本題目相同)；只有 3 個單位因題目 SHA 改變而更新母體雜湊；PART04 109 筆判定中 106 筆 ID＋SHA 相同可承接"""
        import derived_review_pack as P
        ctx = P.Ctx(ROOT / 'content')
        lock = P.population_lock(ctx, 'D4', P.DEFAULT_SEED)
        fx = FX['locks']['D4']
        self.assertEqual(sum(u['populationCount'] for u in lock['units'].values()), fx['population'])
        self.assertEqual(sum(len(u['sample']) for u in lock['units'].values()), fx['sample'])
        self.assertEqual(P.canon_sha(lock), fx['populationLockSha256'])
        self.assertNotEqual(fx['populationLockSha256'], fx['previous']['populationLockSha256'])
        for k, u in fx['changedUnits'].items():
            self.assertEqual(lock['units'][k]['populationSha256'], u['populationSha256']['to'], k)
            self.assertEqual(lock['units'][k]['sampleSha256'], u['sampleSha256'], k)
        sample = {q for u in lock['units'].values() for q in u['sample']}
        for q in (AMB, ANC, ADM):
            self.assertIn(q, sample)
        carried = FX['d4CarriedDecisions']
        self.assertEqual(len(carried), 106)
        for q, h in carried.items():
            self.assertIn(q, sample)
            self.assertEqual(L.question_hash(QS[q]), h, q)


if __name__ == '__main__':
    unittest.main()
