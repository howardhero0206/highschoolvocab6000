"""
Phase 5.1 D2 Main Synchronization & Final Acceptance Readiness 回歸測試。
- Howard 2026-12-17 04:42 (台北) 核准將最新 main (v0.18.0) 同步到 PR #33 工作分支，並對 overturn 拼字做最後最小範圍補修。
- overturn 拼字 (Q-CEEC108-L5-0599-S001-SPD01)：ChatGPT RB5 Final Confirmation 判 hold (overrule、override 同為 o 開頭 8 個字母，
  且與「推翻」義重疊)。既有 meaningFocus 只能搭配已核准搭配使用，overturn 的已核准搭配只有 overturn a ruling／a decision (法律搭配，
  與「使翻倒」不相容)，不能安全只顯示「使翻倒」→ Howard 2026-12-17 04:58 (台北) 核准逐題暫緩。
不改引擎、不改規則版本 (引擎 1.6.0；中翻英、拼字 1.5.0)、不改教材、不加 acceptedAnswers；只附加 1 筆逐題暫緩。
先在修正前 (同步後 fff3794) 執行確認失敗 (RED)，修正後轉綠 (GREEN)。fixture：tests/phase5/fixtures/d2d_expected.json。
python3 -m unittest tests.phase5.test_phase51_d2d   (由 .github/workflows/e2e.yml phase5 工作以 discover 執行)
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
FX = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2d_expected.json')
BASE = FX['baseCommit']
FE = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd345_expected.json')   # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18)：combine 聽力 2 題移除、excellent 聽音辨義 1 題換誘答
F4 = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd4_stem_expected.json')   # Phase 5.1 D4 PART04 rule-fix (Howard 2026-12-18 21:52 台北)：ambitious、anchor 例句填空及 administrate 詞性辨識改寫題幹
APPROVED_AT = '2026-12-17T04:58:17+08:00'
OVERTURN = 'Q-CEEC108-L5-0599-S001-SPD01'


def base_json(path):
    """28a2cff 的檔案 (CI phase5 工作 fetch-depth 0)；取不到時回傳 None。"""
    r = subprocess.run(['git', '-C', str(ROOT), 'show', f'{BASE}:{path}'], capture_output=True)
    return json.loads(r.stdout) if r.returncode == 0 else None


class SyncScope(unittest.TestCase):
    def test_only_overturn_spelling_removed(self):
        """對 28a2cff：只移除 overturn 拼字 1 題，沒有改變、沒有新增；其餘 54,370 題完整 SHA 相同 (main 同步不影響題庫)"""
        self.assertEqual(FX['baseCount'], 54371)
        self.assertEqual(FX['changed'], {})
        # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：再移除 combine 聽力 2 題 → 54,368；excellent 換誘答
        self.assertEqual(len(QS), FX['expectedCount'] - len(FE['removed']))
        self.assertEqual(len(QS), 54368)
        for q in FX['removed']:
            self.assertNotIn(q, QS)
        # 以 d345 fixture 記錄的 44fcb2e 完整雜湊 (與 28a2cff 相同) 補回 3 題，其他 54,365 題仍逐題實際計算
        rows = {q: L.question_hash(QS[q]) for q in QS if q not in FE['changed'] and q not in F4['changed']}
        for q, sha in FE['baseFullSha256'].items():
            self.assertNotIn(q, rows)
            rows[q] = sha
        # Phase 5.1 D4 PART04 rule-fix (Howard 2026-12-18 21:52 台北)：3 題改寫題幹；以 d4_stem fixture 記錄的 8a99f03 完整雜湊 (與 28a2cff 相同) 補回
        for q, h in F4['changed'].items():
            self.assertNotIn(q, rows)
            rows[q] = h['from']
        keep = sorted(rows)
        self.assertEqual(len(keep), FX['unchanged']['count'])
        self.assertEqual(len(keep) - len(FE['baseFullSha256']) - len(F4['changed']), 54364)
        agg = hashlib.sha256(''.join(f'{q}\t{rows[q]}\n' for q in keep).encode()).hexdigest()
        self.assertEqual(agg, FX['unchanged']['aggregateSha256'])

    def test_rules_and_registers_unchanged(self):
        """不擴大規則：quiz-rules、競爭字、構式提示 (沒有為 overturn 加 meaningFocus)、答案變體登錄與 28a2cff 相同；引擎 1.6.0"""
        self.assertIn("ENGINE_VERSION = '1.6.0'", (ROOT / 'tools' / 'build_derived.mjs').read_text(encoding='utf-8'))
        d2auth = {x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1-d2' / 'HOWARD_D2_AUTHORIZATION.json')['questions']}
        for f in ('quiz-rules.json', 'derived-competitors.json', 'derived-cue-register.json', 'derived-answer-variants.json', 'derived-pinned.json'):
            old = base_json(f'content/{f}')
            if old is None:
                self.skipTest('取不到 28a2cff (淺層 clone)')
            cur = L.load_json(ROOT / 'content' / f)
            # Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)：quiz-rules 只附加 12 筆 D2 整級授權項目、derived-pinned 只附加 16,531 題；
            # 拿掉這些新增後與 28a2cff 完全相同 (規則、競爭字、構式提示、答案變體沒有改變)
            if f == 'quiz-rules.json':
                d2 = [a for a in cur['authorized'] if (a.get('levelGrant') or {}).get('batch') == 'D2']
                self.assertEqual(len(d2), 12)
                cur = dict(cur, authorized=[a for a in cur['authorized'] if a not in d2])
            if f == 'derived-competitors.json':   # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：只附加 excellent 第 93 筆並改版本 5.1-D345-A (另由 test_phase51_d345 斷言)
                self.assertEqual([c['word'] for c in cur['competitors'][len(old['competitors']):]], ['excellent'])
                cur = dict(cur, competitors=cur['competitors'][:len(old['competitors'])], version=old['version'])
            if f == 'derived-pinned.json':
                self.assertEqual(len([q for q in cur['questions'] if q['questionId'] in d2auth]), 16531)
                cur = dict(cur, questions=[q for q in cur['questions'] if q['questionId'] not in d2auth])
            self.assertEqual(cur, old, f)
        cue = L.load_json(ROOT / 'content' / 'derived-cue-register.json')['entries']
        self.assertEqual(len(cue), FX['baseRegisterCounts']['cueEntries'])
        self.assertFalse([e for e in cue if e['word'] == 'overturn'])


class OverturnHold(unittest.TestCase):
    def setUp(self):
        self.old_h = base_json('content/derived-holds.json')
        if self.old_h is None:
            self.skipTest('取不到 28a2cff (淺層 clone)')

    def test_overturn_hold(self):
        """holds 原 89 筆逐筆相同；附加 overturn 拼字 1 筆 (Howard phase-hold，originalSha256＝28a2cff 完整雜湊，附恢復條件)"""
        new = L.load_json(ROOT / 'content' / 'derived-holds.json')
        self.assertEqual(len(self.old_h['holds']), FX['baseRegisterCounts']['holds'])
        self.assertEqual(new['holds'][:89], self.old_h['holds'])
        self.assertEqual(len(new['holds']), 90)
        h = new['holds'][89]
        self.assertEqual((h['questionId'], h['senseId']), (OVERTURN, 'CEEC108-L5-0599-S001'))
        self.assertEqual((h['decision'], h['decidedBy'], h['decidedAt'], h['heldAt']), ('phase-hold', 'Howard Chang', APPROVED_AT, APPROVED_AT))
        self.assertEqual(h['originalSha256'], FX['removed'][OVERTURN])
        self.assertTrue(h['reasonZh'] and h['recoveryZh'] and h['source'])
        self.assertIn('overrule', h['reasonZh'])
        self.assertIn('override', h['reasonZh'])
        self.assertEqual({k: v for k, v in new.items() if k != 'holds'}, {k: v for k, v in self.old_h.items() if k != 'holds'})

    def test_overturn_other_types_and_answers(self):
        """overturn 其他題型照常 (與 28a2cff 完整 SHA 相同)；overrule、override 不在任何 acceptedAnswers"""
        others = sorted(q for q in QS if q.startswith('Q-CEEC108-L5-0599-'))
        self.assertTrue(others)
        self.assertNotIn(OVERTURN, others)
        self.assertFalse([q['questionId'] for q in QS.values() if any(a.lower() in ('overrule', 'override') for a in q.get('acceptedAnswers') or [])])
        r = subprocess.run(['git', '-C', str(ROOT), 'ls-tree', '--name-only', BASE, 'content/derived/L5/'], capture_output=True, text=True)
        old = {}
        for f in r.stdout.split():
            for q in (base_json(f) or {}).get('questions') or []:
                if q['questionId'].startswith('Q-CEEC108-L5-0599-'):
                    old[q['questionId']] = L.question_hash(q)
        self.assertIn(OVERTURN, old)
        self.assertEqual(sorted(old), sorted(others + [OVERTURN]))
        for q in others:
            self.assertEqual(L.question_hash(QS[q]), old[q], q)


if __name__ == '__main__':
    unittest.main()
