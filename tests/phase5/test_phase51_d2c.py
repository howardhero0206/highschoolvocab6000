"""
Phase 5.1 D2 Final Targeted Closure 回歸測試 (Howard 2026-12-16 22:59 台北核准三題最小範圍定向補修)。
- some 中翻英 (Q-CEEC108-L1-0801-S001-WCD01)：逐題排除 few 誘答，換合法且語義不重疊的限定詞。
- rather 中翻英 (Q-CEEC108-L2-0704-S001-WCD01)：逐題排除 plenty 誘答；引擎下一個候選 highly「非常；高度地」與 plenty 同樣含「非常」
  (與已核准 D-05 very「非常」之於 rather 的排除相同)，一併排除，換合法且語義不重疊的副詞。
- miniature 拼字 (Q-CEEC108-L5-0539-S001-SPD01)：Howard 正式核准逐題暫緩；minuscule 不加入 acceptedAnswers，教材及其他題型不改。
不改引擎、不改規則版本 (引擎 1.6.0；中翻英、拼字 1.5.0)、不改教材；只附加 3 筆 selectionOnly 競爭字及 1 筆逐題暫緩。
先在修正前 (PR #33 93e5c71) 執行確認失敗 (RED)，修正後轉綠 (GREEN)。fixture：tests/phase5/fixtures/d2c_expected.json。
python3 -m unittest tests.phase5.test_phase51_d2c   (由 .github/workflows/e2e.yml phase5 工作以 discover 執行)
只讀取 repo，不寫入。
"""
import hashlib
import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

QS = {q['questionId']: q for p in sorted((ROOT / 'content' / 'derived').glob('L*/*.json')) for q in L.load_json(p)['questions']}
FX = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2c_expected.json')
RULES = {r['ruleId']: r for r in L.load_json(ROOT / 'content' / 'quiz-rules.json')['rules']}
BASE = FX['baseCommit']
APPROVED_AT = '2026-12-16T22:59:02+08:00'
SOME, RATHER = 'Q-CEEC108-L1-0801-S001-WCD01', 'Q-CEEC108-L2-0704-S001-WCD01'
MINI = 'Q-CEEC108-L5-0539-S001-SPD01'
# D2 Main Sync (Howard 2026-12-17 04:58 台北核准 overturn 拼字逐題暫緩)：本 fixture 是 Final Targeted Closure (28a2cff) 的狀態；
# 其後只移除 overturn 拼字 1 題 (見 test_phase51_d2d.py＋fixtures/d2d_expected.json)，下列測試以 d2d fixture 明確補回，其他斷言不變
FD = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2d_expected.json')
FE = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd345_expected.json')   # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18)：combine 聽力 2 題移除、excellent 聽音辨義 1 題換誘答
F4 = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd4_stem_expected.json')   # Phase 5.1 D4 PART04 rule-fix (Howard 2026-12-18 21:52 台北)：ambitious、anchor 例句填空及 administrate 詞性辨識改寫題幹


def base_json(path):
    """93e5c71 的檔案 (CI phase5 工作 fetch-depth 0)；取不到時回傳 None。"""
    r = subprocess.run(['git', '-C', str(ROOT), 'show', f'{BASE}:{path}'], capture_output=True)
    return json.loads(r.stdout) if r.returncode == 0 else None


def opts(q):
    return [o['text'] for o in QS[q]['options']]


class FinalClosureScope(unittest.TestCase):
    def test_only_three_questions_differ(self):
        """對 93e5c71：只有 some、rather 兩題內容改變，miniature 拼字 1 題移除，沒有新增；其餘 54,369 題完整 SHA 相同"""
        self.assertEqual(FX['baseCount'], 54372)
        # Final Targeted Closure 54,371；D2 Main Sync 再移除 overturn 拼字 1 題 (Howard 04:58 逐題暫緩) → 54,370
        self.assertEqual(FX['expectedCount'], 54371)
        # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：再移除 combine 聽力 2 題 → 54,368
        self.assertEqual(len(QS), FX['expectedCount'] - len(FD['removed']) - len(FE['removed']))
        self.assertEqual(len(QS), 54368)
        for q, v in FX['changed'].items():
            self.assertIn(q, QS)
            self.assertNotEqual(L.question_hash(QS[q]), v['baseSha256'], q)
            self.assertEqual(L.question_hash(QS[q]), v['expectedSha256'], q)
        for q in FX['removed']:
            self.assertNotIn(q, QS)
        # overturn 拼字在 28a2cff 與 93e5c71 完整 SHA 相同 (屬 54,369 題)；以 d2d fixture 記錄的完整雜湊補回，其他 54,368 題仍實際計算
        rows = {q: L.question_hash(QS[q]) for q in QS if q not in FX['changed'] and q not in FE['changed'] and q not in F4['changed']}
        for q, sha in FD['removed'].items():
            self.assertNotIn(q, QS)
            self.assertNotIn(q, rows)
            rows[q] = sha
        # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：移除 2 題、excellent 換誘答 1 題；以 d345 fixture 記錄的 44fcb2e 完整雜湊 (與 93e5c71 相同) 補回
        for q, sha in FE['baseFullSha256'].items():
            self.assertNotIn(q, rows)
            rows[q] = sha
        # Phase 5.1 D4 PART04 rule-fix (Howard 2026-12-18 21:52 台北)：3 題改寫題幹；以 d4_stem fixture 記錄的 8a99f03 完整雜湊 (與 93e5c71 相同) 補回
        for q, h in F4['changed'].items():
            self.assertNotIn(q, rows)
            rows[q] = h['from']
        keep = sorted(rows)
        self.assertEqual(len(keep), FX['unchanged']['count'])
        self.assertEqual(len(keep) - len(FD['removed']) - len(FE['baseFullSha256']) - len(F4['changed']), 54362)
        agg = hashlib.sha256(''.join(f'{q}\t{rows[q]}\n' for q in keep).encode()).hexdigest()
        self.assertEqual(agg, FX['unchanged']['aggregateSha256'])

    def test_rule_and_engine_versions_unchanged(self):
        """不重新設計規則：引擎 1.6.0、中翻英／拼字 1.5.0、pinnedVersions ["1.2.0"] 不變；quiz-rules.json 與 93e5c71 相同"""
        self.assertEqual(RULES['R-word-choice']['version'], '1.5.0')
        self.assertEqual(RULES['R-spelling']['version'], '1.5.0')
        self.assertIn("ENGINE_VERSION = '1.6.0'", (ROOT / 'tools' / 'build_derived.mjs').read_text(encoding='utf-8'))
        old = base_json('content/quiz-rules.json')
        if old is None:
            self.skipTest('取不到 93e5c71 (淺層 clone)')
        cur = L.load_json(ROOT / 'content' / 'quiz-rules.json')
        # Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)：authorized 只附加 12 筆 D2 整級授權項目；拿掉這 12 筆後與 93e5c71 完全相同
        d2 = [a for a in cur['authorized'] if (a.get('levelGrant') or {}).get('batch') == 'D2']
        self.assertEqual(len(d2), 12)
        self.assertEqual(dict(cur, authorized=[a for a in cur['authorized'] if a not in d2]), old)


class SomeRather(unittest.TestCase):
    def test_some_without_few(self):
        """some「一些」：few 不當誘答；換成 less (較少的)；其他兩個誘答 much、each 不變"""
        v = FX['changed'][SOME]
        self.assertEqual(v['baseOptions'], ['much', 'each', 'some', 'few'])
        self.assertNotIn('few', opts(SOME))
        self.assertEqual(opts(SOME), v['expectedOptions'])
        self.assertEqual(opts(SOME), ['much', 'each', 'some', 'less'])
        self.assertEqual(QS[SOME]['correctAnswer'], 'some')

    def test_rather_without_plenty_or_highly(self):
        """rather「相當；頗」：plenty、highly (都含「非常」) 不當誘答；換成 anyhow (無論如何；反正)；that、too 不變"""
        v = FX['changed'][RATHER]
        self.assertEqual(v['baseOptions'], ['plenty', 'rather', 'that', 'too'])
        self.assertFalse({'plenty', 'highly', 'very'} & set(opts(RATHER)))
        self.assertEqual(opts(RATHER), ['anyhow', 'rather', 'that', 'too'])
        self.assertEqual(QS[RATHER]['correctAnswer'], 'rather')
        self.assertNotIn('非常', QS[RATHER]['explanation'])

    def test_not_global(self):
        """不整詞封鎖：few、plenty 仍是其他題的合法誘答 (no／own／what、likely 等題與 93e5c71 相同)"""
        few_users = sorted(q['questionId'] for q in QS.values() if q['questionType'] == 'word-choice' and 'few' in [o['text'] for o in q['options']] and q['correctAnswer'] != 'few')
        self.assertEqual(few_users, ['Q-CEEC108-L1-0583-S001-WCD01', 'Q-CEEC108-L1-0618-S001-WCD01', 'Q-CEEC108-L1-0963-S002-WCD01'])
        plenty_users = [q['questionId'] for q in QS.values() if q['questionType'] == 'word-choice' and 'plenty' in [o['text'] for o in q['options']] and q['correctAnswer'] != 'plenty']
        self.assertEqual(len(plenty_users), 7)
        self.assertNotIn(RATHER, plenty_users)


class Registers(unittest.TestCase):
    def setUp(self):
        self.old_c = base_json('content/derived-competitors.json')
        self.old_h = base_json('content/derived-holds.json')
        if self.old_c is None or self.old_h is None:
            self.skipTest('取不到 93e5c71 (淺層 clone)')

    def test_competitors_append_three_selection_only(self):
        """competitors 原 89 筆逐筆相同；只附加 3 筆 selectionOnly (few→「一些」、plenty／highly→「相當；頗」，中文照抄正解已核准字義)"""
        new = L.load_json(ROOT / 'content' / 'derived-competitors.json')
        self.assertEqual(len(self.old_c['competitors']), FX['baseRegisterCounts']['competitors'])
        self.assertEqual(new['competitors'][:89], self.old_c['competitors'])
        add = new['competitors'][89:92]   # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北) 再附加 excellent 第 93 筆 (另由 test_phase51_d345 斷言)
        self.assertEqual([(c['word'], c['pos'], c['meaningZh']) for c in add], [('few', 'adj.', '一些'), ('plenty', 'adv.', '相當；頗'), ('highly', 'adv.', '相當；頗')])
        self.assertTrue(all(c['selectionOnly'] is True and c['exclusion'] == 'selection' and c['matchMode'] == 'close' and 'Howard' in c['evidence'] for c in add))
        self.assertEqual(new['version'], '5.1-D345-A')   # Final Targeted Closure 5.1-D2-C；D3～D5 rule-fix 5.1-D345-A
        self.assertEqual({k: v for k, v in new.items() if k not in ('competitors', 'version', 'source')}, {k: v for k, v in self.old_c.items() if k not in ('competitors', 'version', 'source')})
        # 中文逐字等於正解已核准字義 (Claude 不寫新語言內容)
        self.assertEqual(QS[SOME]['questionText'], 'adj. 一些')
        self.assertEqual(QS[RATHER]['questionText'], 'adv. 相當；頗')

    def test_miniature_hold(self):
        """holds 原 88 筆逐筆相同；附加 miniature 拼字 1 筆 (Howard phase-hold，originalSha256＝93e5c71 完整雜湊，附恢復條件)"""
        new = L.load_json(ROOT / 'content' / 'derived-holds.json')
        self.assertEqual(len(self.old_h['holds']), FX['baseRegisterCounts']['holds'])
        self.assertEqual(new['holds'][:88], self.old_h['holds'])
        # Final Targeted Closure 89 筆；D2 Main Sync 附加 overturn 第 90 筆 (Howard 04:58，另由 test_phase51_d2d 斷言)
        self.assertEqual(len(new['holds']), 90)
        self.assertEqual(new['holds'][89]['questionId'], 'Q-CEEC108-L5-0599-S001-SPD01')
        h = new['holds'][88]
        self.assertEqual(h['questionId'], MINI)
        self.assertEqual((h['decision'], h['decidedBy'], h['decidedAt'], h['heldAt']), ('phase-hold', 'Howard Chang', APPROVED_AT, APPROVED_AT))
        self.assertEqual(h['originalSha256'], FX['removed'][MINI])
        self.assertTrue(h['reasonZh'] and h['recoveryZh'] and h['source'])
        self.assertEqual({k: v for k, v in new.items() if k != 'holds'}, {k: v for k, v in self.old_h.items() if k != 'holds'})

    def test_miniature_other_types_and_answers(self):
        """miniature 其他題型照常 (與 93e5c71 相同)；minuscule 不在任何 acceptedAnswers；answer variants 只有原 premiss 等 4 筆"""
        others = [q for q in QS if q.startswith('Q-CEEC108-L5-0539-') and q != MINI]
        self.assertTrue(others)
        self.assertFalse([q['questionId'] for q in QS.values() if any('minuscule' in a.lower() for a in q.get('acceptedAnswers') or [])])
        old_v = base_json('content/derived-answer-variants.json')
        self.assertEqual(L.load_json(ROOT / 'content' / 'derived-answer-variants.json'), old_v)
        self.assertEqual(len(old_v['variants']), FX['baseRegisterCounts']['answerVariants'])


if __name__ == '__main__':
    unittest.main()
