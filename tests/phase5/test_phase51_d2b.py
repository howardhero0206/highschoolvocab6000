"""
Phase 5.1 D2 Remediation B 正式實作回歸測試 (Howard 2026-12-16 18:46 台北核准 D-01～D-19)。
引擎 1.6.0；中翻英 R-word-choice、拼字 R-spelling 1.4.0→1.5.0 (pinnedVersions 1.2.0 保留已授權固定題)；其他題型規則不改版。
先在修正前 (PR #33 ad35f00) 執行確認失敗 (RED)，修正後轉綠 (GREEN)。
fixture：tests/phase5/fixtures/d2b_expected.json (ad35f00 題目內容雜湊，去掉 ruleVersion；預期內容來自 REC-v3 模擬，正式實作須逐題相同)。
不以題目 ID 修正規則；題目 ID 只用來核對審查案例及保護案例。
python3 -m unittest tests.phase5.test_phase51_d2b   (由 .github/workflows/e2e.yml phase5 工作以 discover 執行)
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
FX = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2b_expected.json')
# D2 Final Targeted Closure (Howard 2026-12-16 22:59 台北核准)：本 fixture 是 Remediation B (93e5c71) 的狀態；
# 其後只有 some、rather 中翻英改誘答及 miniature 拼字逐題暫緩 (見 test_phase51_d2c.py＋fixtures/d2c_expected.json)。
# 下列測試對這 3 題改以 d2c fixture 明確斷言，其他題目維持原斷言 (不放寬)。
FC = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2c_expected.json')
# D2 Main Sync (Howard 2026-12-17 04:58 台北核准)：再移除 overturn 拼字 1 題 (見 test_phase51_d2d.py＋fixtures/d2d_expected.json)
FD = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2d_expected.json')
FE = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd345_expected.json')   # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18)：combine 聽力 2 題移除、excellent 聽音辨義 1 題換誘答
F4 = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd4_stem_expected.json')   # Phase 5.1 D4 PART04 rule-fix (Howard 2026-12-18 21:52 台北)：ambitious、anchor 例句填空及 administrate 詞性辨識改寫題幹
RULES = {r['ruleId']: r for r in L.load_json(ROOT / 'content' / 'quiz-rules.json')['rules']}
D2_AUTH = {x['questionId']: x['sha256'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1-d2' / 'HOWARD_D2_AUTHORIZATION.json')['questions']}   # Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北) 12 單位整級授權 16,531 題
PINS_ALL = {q['questionId']: q for q in L.load_json(ROOT / 'content' / 'derived-pinned.json')['questions']}
# PINS＝v0.16.1／v0.16.2 已授權固定題 (1,176 題，含 1.2.0 中翻英、拼字)。Phase 5.1 D2 正式授權後 derived-pinned 另含 D2 整級授權 16,531 題 (1.5.0，
# 內容＝目前規則組題結果)；本檔以 PINS 區分「舊版固定題」與「目前規則題目」，D2 授權題仍屬目前規則題目，照常受各項規則檢查 (不因授權而略過)
PINS = {q: p for q, p in PINS_ALL.items() if q not in D2_AUTH}
BASE = FX['baseCommit']
APPROVED_AT = '2026-12-16T18:46:24+08:00'
PREMISE = FX['premise']['questionId']
TYPE_RULE = {'meaning-choice': 'R-meaning-choice', 'word-choice': 'R-word-choice', 'spelling': 'R-spelling', 'cloze-typing': 'R-cloze-typing',
             'listening': 'R-listening', 'listen-spell': 'R-listen-spell', 'pos-choice': 'R-pos-choice', 'matching': 'R-matching'}


def strip(q):
    return L.question_hash({k: v for k, v in q.items() if k != 'ruleVersion'})


def base_json(path):
    """ad35f00 的檔案 (CI phase5 工作 fetch-depth 0)；取不到時回傳 None。"""
    r = subprocess.run(['git', '-C', str(ROOT), 'show', f'{BASE}:{path}'], capture_output=True)
    return json.loads(r.stdout) if r.returncode == 0 else None


class RemediationBPopulation(unittest.TestCase):
    def test_count_and_scope(self):
        """改 383、移 25、增 0 (54,397→54,372)；差異全部在中翻英、拼字"""
        self.assertEqual(FX['baseCount'], 54397)
        self.assertEqual(len(FX['changed']), 383)
        self.assertEqual(len(FX['removed']), 25)
        # Remediation B 54,372；Final Targeted Closure 再移除 miniature 拼字 1 題 (Howard 22:59 逐題暫緩) → 54,371
        self.assertEqual(FX['expectedCount'], 54372)
        # D2 Main Sync 再移除 overturn 拼字 1 題 (Howard 04:58 逐題暫緩) → 54,370
        # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：再移除 combine 聽力 2 題 → 54,368
        self.assertEqual(len(QS), FX['expectedCount'] - len(FC['removed']) - len(FD['removed']) - len(FE['removed']))
        self.assertEqual(len(QS), 54368)
        for q in list(FX['changed']) + list(FX['removed']):
            self.assertRegex(q, r'-(WC|SP)D\d+$')
        self.assertEqual(sum(1 for v in FX['changed'].values() if v['type'] == 'WC'), 377)
        self.assertEqual(sum(1 for v in FX['changed'].values() if v['type'] == 'SP'), 6)

    def test_removed_absent(self):
        """移除 25 題 = Howard 核准逐題暫緩 24 題＋perfect 中翻英自動停出 (同類誘答不足)"""
        # 第 65～88 筆是 Remediation B 24 題；第 89 筆 miniature 是 Final Targeted Closure 新增 (另由 test_phase51_d2c 斷言)
        holds = {h['questionId'] for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds'][64:88]}
        for q in FX['removed']:
            self.assertNotIn(q, QS)
        self.assertEqual(set(FX['removed']) - holds, {'Q-CEEC108-L2-0627-S003-WCD01'})
        self.assertEqual(len(holds), 24)
        self.assertLessEqual(holds, set(FX['removed']))

    def test_changed_equal_rec3_simulation(self):
        """實質變更 383 題逐題等於 REC-v3 模擬內容 (去掉 ruleVersion)；premise S001 另以欄位斷言 (正式核定理由與模擬不同)"""
        bad = []
        # Final Targeted Closure：some、rather 再改誘答 (few／plenty 排除)，改以 d2c fixture 完整雜湊斷言；其他 381 題仍逐題等於 REC-v3
        self.assertLessEqual(set(FC['changed']), set(FX['changed']))
        for q, v in FX['changed'].items():
            self.assertIn(q, QS)
            h = strip(QS[q])
            self.assertNotEqual(h, v['base'], q)
            if q in FC['changed']:
                self.assertNotEqual(h, v['expected'], q)
                self.assertEqual(L.question_hash(QS[q]), FC['changed'][q]['expectedSha256'], q)
            elif v['expected'] is None:
                self.assertEqual(q, PREMISE)
            elif h != v['expected']:
                bad.append(q)
        self.assertEqual(bad, [])

    def test_version_only_equivalence(self):
        """其他 53,989 題內容與 ad35f00 相同 (中翻英、拼字只改規則版本；其他題型逐題相同)；沒有新增題目"""
        # Final Targeted Closure：miniature 拼字 (Remediation B 為版本等價題) 本輪逐題暫緩移除；以 d2c fixture 記錄的 93e5c71 內容雜湊
        # 補回對照集合，其他 53,988 題仍逐題計入 ad35f00 彙總雜湊 (不放寬)
        # D2 Main Sync：overturn 拼字 (同為 Remediation B 版本等價題) 逐題暫緩移除；同樣以 d2d fixture 記錄的內容雜湊補回，其他 53,987 題仍實際計算
        gone = dict(FC['removedContentSha256'])
        gone.update(FD['removedContentSha256'])
        self.assertEqual(set(gone), set(FC['removed']) | set(FD['removed']))
        for q in gone:
            self.assertNotIn(q, QS)
            self.assertNotIn(q, FX['changed'])
        # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：combine 聽力 2 題移除、excellent 聽音辨義換誘答；以 d345 fixture 記錄的 44fcb2e 內容雜湊 (與 ad35f00 相同) 補回，其他 53,984 題仍實際計算
        for q in FE['removed']:
            self.assertNotIn(q, QS)
        gone.update(FE['baseContentSha256'])
        # Phase 5.1 D4 PART04 rule-fix (Howard 2026-12-18 21:52 台北)：3 題改寫題幹；以 d4_stem fixture 記錄的 8a99f03 內容雜湊 (與 ad35f00 相同) 補回，其他 53,981 題仍實際計算
        gone.update(F4['baseContentSha256'])
        rows = {q: strip(QS[q]) for q in QS if q not in FX['changed'] and q not in FE['changed'] and q not in F4['changed']}
        rows.update(gone)
        same = sorted(rows)
        self.assertEqual(len(same), FX['unchanged']['count'])
        self.assertEqual(len(same) - len(gone), 53981)
        agg = hashlib.sha256(''.join(f'{q}\t{rows[q]}\n' for q in same).encode()).hexdigest()
        self.assertEqual(agg, FX['unchanged']['aggregateSha256'])

    def test_rule_versions(self):
        """中翻英、拼字非固定題 1.5.0；固定題 1.2.0 與 derived-pinned.json 相同；其他題型版本不變"""
        self.assertEqual(RULES['R-word-choice']['version'], '1.5.0')
        self.assertEqual(RULES['R-spelling']['version'], '1.5.0')
        for r in ('R-word-choice', 'R-spelling'):
            self.assertEqual(RULES[r]['pinnedVersions'], ['1.2.0'])
        for q in QS.values():
            if q['questionId'] in PINS:
                self.assertEqual(q, PINS[q['questionId']])
            else:
                self.assertEqual(q['ruleVersion'], RULES[TYPE_RULE[q['questionType']]]['version'], q['questionId'])

    def test_premise_variant_only(self):
        """premise S001：只加 premiss (Howard D-11)；其他欄位與 ad35f00 相同；解析加註變體"""
        q = QS[PREMISE]
        p = FX['premise']
        self.assertEqual(L.question_hash({k: v for k, v in q.items() if k not in ('ruleVersion', 'acceptedAnswers', 'answerVariants', 'explanation')}), p['otherFieldsSha256'])
        self.assertEqual(p['baseAcceptedAnswers'], ['premise'])
        self.assertEqual(q['acceptedAnswers'], ['premise', 'premiss'])
        self.assertEqual([(v['text'], v['accepted']) for v in q['answerVariants']], [('premiss', True)])
        self.assertEqual(q['explanation'], p['baseExplanation'] + '英式拼法 premiss(7 個字母)也接受。')

    def test_accepted_answers_only_premise(self):
        """acceptedAnswers 與 ad35f00 不同的題目只有 premise S001 (未變更題的 acceptedAnswers 由內容等價測試涵蓋)"""
        diff = [q for q, v in FX['changed'].items() if QS[q].get('acceptedAnswers') != v['baseAcceptedAnswers']]
        self.assertEqual(diff, [PREMISE])
        self.assertFalse([q['questionId'] for q in QS.values() if any('independency' in a.lower() for a in q.get('acceptedAnswers') or [])])

    def test_no_change_outside_d2_types(self):
        """D2 以外 (英翻中、例句填空、聽音辨義、聽音拼字、詞性辨識、配對) 沒有任何題目改變或移除"""
        for q in list(FX['changed']) + list(FX['removed']):
            self.assertIn(q.rsplit('-', 1)[1][:2], ('WC', 'SP'))
            self.assertNotIn(q, PINS)


class RemediationBRegisters(unittest.TestCase):
    """登錄只附加或依核准修改 (對 ad35f00)"""

    def setUp(self):
        self.base = {f: base_json(f'content/{f}') for f in ('derived-holds.json', 'derived-competitors.json', 'derived-cue-register.json', 'derived-answer-variants.json')}
        if any(v is None for v in self.base.values()):
            self.skipTest(f'取不到 {BASE} (需要完整 git 歷史)')

    def test_holds_append_only(self):
        old, new = self.base['derived-holds.json'], L.load_json(ROOT / 'content' / 'derived-holds.json')
        self.assertEqual({k: v for k, v in old.items() if k != 'holds'}, {k: v for k, v in new.items() if k != 'holds'})
        self.assertEqual(new['holds'][:64], old['holds'])
        self.assertEqual(len(old['holds']), 64)
        # Remediation B 88 筆；Final Targeted Closure 附加 miniature 第 89 筆 (Howard 22:59，另由 test_phase51_d2c 斷言)
        # D2 Main Sync 再附加 overturn 第 90 筆 (Howard 2026-12-17 04:58，另由 test_phase51_d2d 斷言)
        self.assertEqual(len(new['holds']), 90)
        self.assertEqual(new['holds'][88]['questionId'], 'Q-CEEC108-L5-0539-S001-SPD01')
        self.assertEqual(new['holds'][89]['questionId'], 'Q-CEEC108-L5-0599-S001-SPD01')
        for h in new['holds'][64:88]:
            self.assertEqual((h['decision'], h['decidedBy'], h['decidedAt']), ('phase-hold', 'Howard Chang', APPROVED_AT))
            self.assertEqual(h['originalSha256'], FX['removedFullSha256'][h['questionId']], h['questionId'])   # ad35f00 題目完整雜湊

    def test_competitors_append_only(self):
        old, new = self.base['derived-competitors.json'], L.load_json(ROOT / 'content' / 'derived-competitors.json')
        self.assertEqual(new['competitors'][:74], old['competitors'])
        # Remediation B 第 75～89 筆 15 筆；Final Targeted Closure 再附加 few、plenty、highly 3 筆 (版本 5.1-D2-C，另由 test_phase51_d2c 斷言)
        add = new['competitors'][74:89]
        self.assertEqual(len(add), 15)
        self.assertTrue(all(c.get('selectionOnly') is True and c['exclusion'] == 'selection' and c['matchMode'] == 'close' for c in add))
        self.assertEqual([c['word'] for c in new['competitors'][89:92]], ['few', 'plenty', 'highly'])
        # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：再附加 excellent 第 93 筆，版本 5.1-D345-A (另由 test_phase51_d345 斷言)
        self.assertEqual([c['word'] for c in new['competitors'][92:]], ['excellent'])
        self.assertEqual(new['version'], '5.1-D345-A')

    def test_cue_register_changes(self):
        """caution n. 改用 issue a caution (同一字義，只改搭配及紀錄)；新增 gentle、term、terminal、lead；OK n. 不加"""
        old, new = self.base['derived-cue-register.json']['entries'], L.load_json(ROOT / 'content' / 'derived-cue-register.json')['entries']
        self.assertEqual(len(old), 24)
        self.assertEqual(len(new), 28)
        changed = [i for i in range(24) if old[i] != new[i]]
        self.assertEqual(changed, [18])
        o, n = old[18], new[18]
        self.assertEqual({k: v for k, v in o.items() if k not in ('collocation', 'evidence')}, {k: v for k, v in n.items() if k not in ('collocation', 'evidence')})
        self.assertEqual((o['word'], o['collocation'], n['collocation']), ('caution', 'a word of caution', 'issue a caution'))
        self.assertEqual([e['word'] for e in new[24:]], ['gentle', 'term', 'terminal', 'lead'])
        self.assertFalse(any(e['word'] == 'OK' for e in new))

    def test_answer_variants_append_only(self):
        old, new = self.base['derived-answer-variants.json'], L.load_json(ROOT / 'content' / 'derived-answer-variants.json')
        self.assertEqual(new['variants'][:3], old['variants'])
        self.assertEqual([(v['questionId'], v['text'], v['decidedBy'], v['decidedAt']) for v in new['variants'][3:]],
                         [(PREMISE, 'premiss', 'Howard Chang', APPROVED_AT)])


if __name__ == '__main__':
    unittest.main()
