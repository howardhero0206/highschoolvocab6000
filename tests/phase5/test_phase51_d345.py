"""
Phase 5.1 D3～D5 第二、三批審查 rule-fix 回歸測試 (Howard 2026-12-18 19:40:59 台北選「照建議修正三題」)。
ChatGPT 審查包 PART02／PART03 (基準 098a528) 判 rule-fix 3 題：
- D5 combine 聽音辨義 (Q-CEEC108-L2-0176-S001-LID01)：combine 名詞／動詞重音不同，同形異音字清單 (js/quiz/lang.js KNOWN_HETERONYMS) 未列
  → 加入清單 (既有 LS-HETERONYM 守門；取得動詞實機語音紀錄後自動恢復出題)。聽音辨義、聽音拼字 2 題不產生，其他題型照常。
- D5 excellent 聽音辨義 (Q-CEEC108-L1-0277-S001-LID01)：誘答 choice「精選的；上等的」與「極好的；優秀的」都表示品質優良
  → derived-competitors.json 附加 excellent adj.「上等的」(exclusion selection、matchMode close、notFor listen-spell)：只在選取誘答時略過，
  只有這 1 題換誘答。
- D4 alongside 例句填空 (Q-CEEC108-L5-0039-S001-CTD01)：along with 也是 a 開頭 9 個字母 → 單字答案提示明示「1 個字」
  (js/quiz/qview.js 畫面文字，題庫不變；見 tests/unit/derived-rules-d345.test.mjs)。
規則版本及引擎不改版 (題目 SHA 含 ruleVersion，改版會讓 D4／D5 全部判定失效)。
先在修正前 (main 44fcb2e) 執行確認失敗 (RED)，修正後轉綠 (GREEN)。fixture：tests/phase5/fixtures/d345_expected.json。
python3 -m unittest tests.phase5.test_phase51_d345   (由 .github/workflows/e2e.yml phase5 工作以 discover 執行)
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
FX = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd345_expected.json')
F4 = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd4_stem_expected.json')   # Phase 5.1 D4 PART04 rule-fix (Howard 2026-12-18 21:52 台北)：ambitious、anchor 例句填空及 administrate 詞性辨識改寫題幹
BASE = FX['baseCommit']
COMBINE = ('Q-CEEC108-L2-0176-S001-LID01', 'Q-CEEC108-L2-0176-S001-LSD01')
EXCELLENT = 'Q-CEEC108-L1-0277-S001-LID01'
ALONGSIDE = 'Q-CEEC108-L5-0039-S001-CTD01'
CHOICE_ADJ = 'CEEC108-L1-0164-S002'


def base_json(path):
    """44fcb2e 的檔案 (CI phase5 工作 fetch-depth 0)；取不到時回傳 None。"""
    r = subprocess.run(['git', '-C', str(ROOT), 'show', f'{BASE}:{path}'], capture_output=True)
    return json.loads(r.stdout) if r.returncode == 0 else None


def heteronyms():
    s = (ROOT / 'js' / 'quiz' / 'lang.js').read_text(encoding='utf-8')
    return set(re.search(r'const HETERONYM_LIST = `([^`]*)`', s).group(1).split())


class Scope(unittest.TestCase):
    def test_only_three_questions_differ(self):
        """對 44fcb2e：只移除 combine 聽音辨義、聽音拼字 2 題，只改 excellent 聽音辨義 1 題；其餘 54,367 題完整 SHA 相同 (含全部已授權題)"""
        self.assertEqual((FX['baseCount'], FX['expectedCount']), (54370, 54368))
        self.assertEqual(sorted(FX['removed']), sorted(COMBINE))
        self.assertEqual(sorted(FX['changed']), [EXCELLENT])
        self.assertEqual(len(QS), 54368)
        for q in COMBINE:
            self.assertNotIn(q, QS)
        self.assertEqual(L.question_hash(QS[EXCELLENT]), FX['changed'][EXCELLENT]['to'])
        keep = sorted(q for q in QS if q not in FX['changed'])
        self.assertEqual(len(keep), FX['unchanged']['count'])
        # Phase 5.1 D4 PART04 rule-fix (Howard 2026-12-18 21:52 台北)：3 題改寫題幹；以 d4_stem fixture 記錄的 8a99f03 完整雜湊 (與 44fcb2e 相同) 補回，其他 54,364 題仍實際計算
        sha = {q: (F4['changed'][q]['from'] if q in F4['changed'] else L.question_hash(QS[q])) for q in keep}
        agg = hashlib.sha256(''.join(f'{q}\t{sha[q]}\n' for q in keep).encode()).hexdigest()
        self.assertEqual(agg, FX['unchanged']['aggregateSha256'])
        # alongside 題庫內容不變 (只改畫面提示文字)，仍在 D4 母體
        self.assertIn(ALONGSIDE, QS)
        self.assertEqual(QS[ALONGSIDE]['hint'], {'firstLetter': 'a', 'letterCount': 9})

    def test_rule_versions_and_other_registers_unchanged(self):
        """規則、引擎不改版；holds、構式提示、答案變體、固定題與 44fcb2e 相同"""
        self.assertIn("ENGINE_VERSION = '1.6.0'", (ROOT / 'tools' / 'build_derived.mjs').read_text(encoding='utf-8'))
        for f in ('quiz-rules.json', 'derived-holds.json', 'derived-cue-register.json', 'derived-answer-variants.json', 'derived-pinned.json', 'derived-tts-evidence.json'):
            old = base_json(f'content/{f}')
            if old is None:
                self.skipTest('取不到 44fcb2e (淺層 clone)')
            self.assertEqual(L.load_json(ROOT / 'content' / f), old, f)


class Combine(unittest.TestCase):
    def test_combine_in_heteronym_list(self):
        """combine 加入同形異音字清單 (只附加，既有 90 字不變)；沒有實機語音驗收紀錄"""
        h = heteronyms()
        self.assertIn('combine', h)
        self.assertEqual(len(h), 91)
        r = subprocess.run(['git', '-C', str(ROOT), 'show', f'{BASE}:js/quiz/lang.js'], capture_output=True, text=True)
        if r.returncode == 0:
            old = set(re.search(r'const HETERONYM_LIST = `([^`]*)`', r.stdout).group(1).split())
            self.assertEqual(h - old, {'combine'})
            self.assertEqual(old - h, set())
        ev = json.dumps(L.load_json(ROOT / 'content' / 'derived-tts-evidence.json'), ensure_ascii=False)
        self.assertNotIn('"combine"', ev)

    def test_combine_other_types_kept(self):
        """combine 其他題型 (英翻中、中翻英、拼字、例句填空、詞性辨識) 照常產生 (SHA 由 Scope 斷言)"""
        others = sorted(q for q in QS if q.startswith('Q-CEEC108-L2-0176-'))
        self.assertTrue(others)
        self.assertFalse([q for q in others if QS[q]['questionType'] in ('listening', 'listen-spell')])


class Excellent(unittest.TestCase):
    def test_competitor_appended(self):
        """competitors 原 92 筆逐筆相同；只附加 excellent adj.「上等的」1 筆 (selection、close、notFor listen-spell)；版本 5.1-D345-A"""
        old = base_json('content/derived-competitors.json')
        if old is None:
            self.skipTest('取不到 44fcb2e (淺層 clone)')
        new = L.load_json(ROOT / 'content' / 'derived-competitors.json')
        self.assertEqual(len(old['competitors']), FX['baseRegisterCounts']['competitors'])
        self.assertEqual(new['competitors'][:92], old['competitors'])
        self.assertEqual(len(new['competitors']), 93)
        c = new['competitors'][92]
        self.assertEqual((c['word'], c['pos'], c['meaningZh']), ('excellent', 'adj.', '上等的'))
        self.assertEqual((c['notFor'], c['matchMode'], c['exclusion']), (['listen-spell'], 'close', 'selection'))
        self.assertNotIn('selectionOnly', c)
        self.assertNotIn('deferredFor', c)
        self.assertIn('Howard', c['evidence'])
        self.assertIn('excellent', c['evidence'])
        self.assertEqual(new['version'], '5.1-D345-A')
        self.assertEqual({k: v for k, v in new.items() if k not in ('competitors', 'version')}, {k: v for k, v in old.items() if k not in ('competitors', 'version')})

    def test_excellent_distractor(self):
        """excellent 聽音辨義不再以 choice「精選的；上等的」當誘答；正解及其他兩個誘答不變"""
        q = QS[EXCELLENT]
        sids = [o['senseId'] for o in q['options']]
        self.assertNotIn(CHOICE_ADJ, sids)
        self.assertEqual(sids, FX['excellentOptionSenseIds'])
        self.assertEqual(q['correctAnswer'], '極好的；優秀的')
        self.assertNotIn('上等', json.dumps(q, ensure_ascii=False))
        self.assertFalse([o['text'] for o in q['options'] if o['senseId'] != q['senseId'] and re.search('極好|優秀|上等|精選', o['text'])])

    def test_choice_other_uses_unchanged(self):
        """choice adj. 在其他 9 題仍是誘答 (exclusion selection 只作用於正解本字 excellent)"""
        users = [k for k, q in QS.items() if CHOICE_ADJ in [o.get('senseId') for o in q.get('options') or []]]
        self.assertEqual(len(users), 9)
        self.assertNotIn(EXCELLENT, users)


class Relock(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import derived_review_pack as P
        cls.P = P
        cls.ctx = P.Ctx(ROOT / 'content')

    def lock(self, batch):
        P = self.P
        ids = P.population(self.ctx, batch)
        lock = P.population_lock(self.ctx, batch, P.DEFAULT_SEED)
        sample = {q for u in lock['units'].values() for q in u['sample']}
        return ids, sample, P.canon_sha(lock)

    def test_d3_d4_locks_unchanged(self):
        """D3、D4 母體鎖定與 ChatGPT 審查包相同 (alongside 只改畫面文字，D4 判定 73 筆仍綁定)。
        D4 之後因 PART04 rule-fix 3 題改寫題幹重新鎖定 (母體、樣本不變，只有題目 SHA 改變；見 test_phase51_d4_stem)"""
        self.assertEqual(F4['locks']['D4']['previous']['populationLockSha256'], FX['locks']['D4']['populationLockSha256'])
        for b in ('D3', 'D4'):
            ids, sample, sha = self.lock(b)
            self.assertEqual(len(ids), FX['locks'][b]['population'], b)
            self.assertEqual(len(sample), FX['locks'][b]['sample'], b)
            self.assertEqual(sha, F4['locks']['D4']['populationLockSha256'] if b == 'D4' else FX['locks'][b]['populationLockSha256'], b)

    def test_d5_relock_and_carry_over(self):
        """D5 母體 10,925→10,923、樣本 590；combine 移出樣本、ketchup 補入；ChatGPT 72 筆判定中 70 筆 ID＋SHA 相同可承接"""
        ids, sample, sha = self.lock('D5')
        fx = FX['locks']['D5']
        self.assertEqual((len(ids), fx['previous']['population']), (10923, 10925))
        self.assertEqual(sha, fx['populationLockSha256'])
        self.assertNotEqual(sha, fx['previous']['populationLockSha256'])
        self.assertEqual(len(sample), 590)
        self.assertEqual(FX['d5SampleOut'], [COMBINE[0]])
        self.assertEqual(FX['d5SampleIn'], ['Q-CEEC108-L2-0483-S001-LID01'])
        for q in FX['d5SampleOut']:
            self.assertNotIn(q, sample)
        for q in FX['d5SampleIn']:
            self.assertIn(q, sample)
        self.assertIn(EXCELLENT, sample)
        carried = FX['d5CarriedDecisions']
        self.assertEqual(len(carried), 70)
        self.assertNotIn(EXCELLENT, carried)
        self.assertNotIn(COMBINE[0], carried)
        for q, h in carried.items():
            self.assertEqual(L.question_hash(QS[q]), h, q)


if __name__ == '__main__':
    unittest.main()
