"""
Phase 5.1b Final 測試：ChatGPT 新版 1,218 題 D1 完整複審 (1,176 pass／7 rule-fix／35 hold) 後的處置。
- 3 題嚴重 (答案不唯一)：approach／strategy (中翻英)、calm／cool (拼字)、calmed／cooled (例句填空) 以共同競爭字資料排除或替換誘答；
- 其餘 4 題 rule-fix 及 35 題 hold：Howard 2026-12-15 17:39 (台北) 同意現階段暫不開放 (phase-hold，保留重新審查資格，不是永久排除)；
- 990 題非聽力 pass 候選題的內容雜湊不變 (不重組已通過題目)；
- casual 3 題永久不出、affect 2 題實機語音驗收前暫緩維持不變。
python3 -m unittest discover -s tests/phase5 -p 'test_*.py'   (由 .github/workflows/e2e.yml phase5 工作執行)
所有寫入都在暫存資料夾進行，不會修改 repo。
"""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

QS = {q['questionId']: q for p in sorted((ROOT / 'content' / 'derived').glob('L*/*.json')) for q in L.load_json(p)['questions']}
FINAL = L.load_json(HERE / 'fixtures' / 'd1_rereview_final_nonpass.json')['items']
APPROVAL = L.load_json(HERE / 'fixtures' / 'd1_rereview_final_approval_candidates.json')['candidates']
HOLDS = {h['questionId']: h for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
COMPETITORS = L.load_json(ROOT / 'content' / 'derived-competitors.json')['competitors']
MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01']

WC_APPROACH = 'Q-CEEC108-L2-0043-S001-WCD01'
SP_CALM = 'Q-CEEC108-L2-0123-S004-SPD01'
CT_CALM = 'Q-CEEC108-L2-0123-S004-CTD01'
LS_CALM = 'Q-CEEC108-L2-0123-S004-LSD01'
SEVERE = {WC_APPROACH, SP_CALM, CT_CALM}
PHASE_HOLD = sorted(x['questionId'] for x in FINAL if x['questionId'] not in SEVERE)
CASUAL = ['Q-CEEC108-L3-0131-S002-CTD01', 'Q-CEEC108-L3-0131-S002-POD01', 'Q-CEEC108-L3-0131-S002-MCD01']
AFFECT_LS = ['Q-CEEC108-L2-0035-S001-LSD01', 'Q-CEEC108-L2-0035-S002-LSD01']


def run(*cmd):
    return subprocess.run(list(cmd), cwd=ROOT, capture_output=True, text=True)


class _Build:
    """整個檔案只完整建置一次 (約 1 分鐘)，取得略過原因。"""
    tmp = None
    skipped = None

    @classmethod
    def get(cls):
        if cls.skipped is None:
            cls.tmp = Path(tempfile.mkdtemp(prefix='v6k-51bf-'))
            r = run('node', 'tools/build_derived.mjs', '--out', str(cls.tmp / 'derived'), '--skipped', str(cls.tmp / 'skipped.json'))
            if r.returncode != 0:
                raise AssertionError(r.stderr)
            cls.skipped = L.load_json(cls.tmp / 'skipped.json')['skipped']
        return cls.skipped


def tearDownModule():
    if _Build.tmp:
        shutil.rmtree(_Build.tmp, ignore_errors=True)


def skipped_for(sense_id, qtype):
    return [x for x in _Build.get() if x['senseId'] == sense_id and x['type'] == qtype]


class FixtureTests(unittest.TestCase):
    def test_review_counts(self):
        self.assertEqual(len(FINAL), 42)
        self.assertEqual(Counter(x['decision'] for x in FINAL), Counter({'hold': 35, 'rule-fix': 7}))
        self.assertEqual({x['questionId'] for x in FINAL if x['severity'] == 'severe'}, SEVERE)
        self.assertEqual(len(PHASE_HOLD), 39)
        self.assertEqual(len(APPROVAL), 990)
        self.assertEqual(Counter(x['type'] for x in APPROVAL), Counter({'word-choice': 224, 'pos-choice': 208, 'meaning-choice': 190,
                                                                        'cloze-typing': 183, 'spelling': 174, 'matching': 11}))
        self.assertFalse(set(MATCH4) & {x['questionId'] for x in APPROVAL})


class SevereAmbiguityTests(unittest.TestCase):
    """答案不唯一的 3 題嚴重缺陷：共同競爭字資料 (不是逐題硬編碼)。"""

    def test_competitor_entries(self):
        by = {(c['word'], c['pos']): c for c in COMPETITORS}
        cool = by.get(('cool', 'vi.'))
        self.assertIsNotNone(cool, 'cool (冷靜下來) 須列為教材外競爭字')
        self.assertIn('冷靜下來', cool['meaningZh'])
        self.assertIn('427', cool['evidence'])
        self.assertIn('471', cool['evidence'])
        # 聽音拼字有實際發音可區分 calm／cool：競爭字不套用到聽音拼字 (ChatGPT 複審 LS calm 為 pass)
        self.assertEqual(cool.get('notFor'), ['listen-spell'])
        strategy = by.get(('strategy', 'n.'))
        self.assertIsNotNone(strategy, 'strategy (方法) 須列為教材外競爭字義')
        self.assertIn('方法', strategy['meaningZh'])
        self.assertIn('363', strategy['evidence'])
        # 只在中文義項相同或幾乎相同時排除誘答 (不用實義字重疊，避免牽動其他已審查題目)
        self.assertEqual(cool.get('matchMode'), 'close')
        self.assertEqual(strategy.get('matchMode'), 'close')
        # 既有 14 筆維持原判斷
        self.assertFalse([c for c in COMPETITORS if c['word'] not in ('cool', 'strategy') and (c.get('matchMode') or c.get('notFor'))])

    def test_calm_cool_spelling_removed(self):
        self.assertFalse(SP_CALM in QS, SP_CALM)
        sk = skipped_for('CEEC108-L2-0123-S004', 'spelling')
        self.assertEqual([x['reason'] for x in sk], ['hint-not-unique'])
        self.assertIn('cool', sk[0].get('note', ''))
        # 聽音拼字：發音可區分，維持原題 (仍在實機語音驗收前不授權)
        self.assertTrue(LS_CALM in QS, LS_CALM)

    def test_calmed_cooled_cloze_removed(self):
        self.assertFalse(CT_CALM in QS, CT_CALM)
        self.assertFalse([k for k in QS if k.startswith('Q-CEEC108-L2-0123-S004-CTD')])
        sk = skipped_for('CEEC108-L2-0123-S004', 'cloze-typing')
        self.assertEqual([x['reason'] for x in sk], ['other-plausible-answer'])

    def test_approach_strategy_distractor_replaced(self):
        old = next(x for x in FINAL if x['questionId'] == WC_APPROACH)
        x = QS.get(WC_APPROACH)
        if x is None:
            return
        words = {o['text'] for o in x['options']}
        self.assertNotIn('strategy', words)
        self.assertNotEqual(L.question_hash(x), old['sha256'], '內容已變動：須重新審查，不能沿用舊判定')

    def test_competitors_only_exclude(self):
        comp = {c['word'] for c in COMPETITORS}
        for x in QS.values():
            if x['questionType'] in ('spelling', 'listen-spell', 'cloze-typing'):
                accepted = {str(a).lower() for a in x.get('acceptedAnswers', [])} | {str(a).lower() for a in x.get('acceptedExtra', [])}
                self.assertFalse((accepted - {x['correctAnswer'].lower()}) & comp, x['questionId'])

    def test_not_for_only_listen_spell(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-51bf-nf-'))
        try:
            c = tmp / 'content'
            shutil.copytree(ROOT / 'content', c, ignore=shutil.ignore_patterns('derived'))
            d = L.load_json(c / 'derived-competitors.json')
            next(x for x in d['competitors'] if x['word'] == 'cool')['notFor'] = ['spelling']
            (c / 'derived-competitors.json').write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding='utf-8')
            r = run('node', 'tools/build_derived.mjs', '--content', str(c), '--out', str(tmp / 'd'))
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('notFor', r.stderr)
            # matchMode 只能是 close
            next(x for x in d['competitors'] if x['word'] == 'cool')['notFor'] = ['listen-spell']
            next(x for x in d['competitors'] if x['word'] == 'strategy')['matchMode'] = 'chars'
            (c / 'derived-competitors.json').write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding='utf-8')
            r = run('node', 'tools/build_derived.mjs', '--content', str(c), '--out', str(tmp / 'd'))
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('matchMode', r.stderr)
        finally:
            shutil.rmtree(tmp)


class PhaseHoldTests(unittest.TestCase):
    """其餘 4 題 rule-fix 及 35 題 hold：Howard 同意現階段暫不開放 (不是永久排除)。"""

    def test_phase_holds_recorded(self):
        for qid in PHASE_HOLD:
            h = HOLDS.get(qid)
            self.assertIsNotNone(h, qid)
            self.assertEqual(h.get('decision'), 'phase-hold', qid)
            self.assertEqual(h.get('decidedBy'), 'Howard Chang', qid)
            self.assertTrue(h.get('decidedAt', '').startswith('2026-12-15T17:39'), qid)
            self.assertIs(h.get('reReviewEligible'), True, qid)
            self.assertFalse(qid in QS, qid)

    def test_phase_hold_skip_reason(self):
        sk = {}
        for x in _Build.get():
            sk.setdefault(x['reason'], []).append(x)
        got = sorted(f"Q-{x['senseId']}-" for x in sk.get('howard-phase-hold', []))
        self.assertEqual(got, sorted(q.rsplit('-', 1)[0] + '-' for q in PHASE_HOLD))
        self.assertEqual(len([x for x in sk.get('howard-excluded', [])]), 3)

    def test_phase_hold_requires_howard(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-51bf-ph-'))
        try:
            c = tmp / 'content'
            shutil.copytree(ROOT / 'content', c, ignore=shutil.ignore_patterns('derived'))
            d = L.load_json(c / 'derived-holds.json')
            next(h for h in d['holds'] if h['questionId'] == PHASE_HOLD[0])['decidedBy'] = 'Someone'
            (c / 'derived-holds.json').write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding='utf-8')
            r = run('node', 'tools/build_derived.mjs', '--content', str(c), '--out', str(tmp / 'd'))
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('不是 Howard 決定', r.stderr)
        finally:
            shutil.rmtree(tmp)

    def test_casual_and_affect_unchanged(self):
        for qid in CASUAL:
            self.assertEqual(HOLDS[qid]['decision'], 'permanent-exclusion')
            self.assertFalse(qid in QS, qid)
        for qid in AFFECT_LS:
            self.assertFalse(qid in QS, qid)
        self.assertEqual(L.load_json(ROOT / 'content' / 'derived-tts-evidence.json')['evidence'], [])


class PassedContentPreservedTests(unittest.TestCase):
    """990 題非聽力 pass 候選題：內容雜湊不變；仍未授權 (待 Howard 逐題核准)。"""

    def test_990_hashes_unchanged(self):
        changed = [x['questionId'] for x in APPROVAL if x['questionId'] not in QS or L.question_hash(QS[x['questionId']]) != x['sha256']]
        self.assertEqual(changed, [])

    def test_no_new_authorization(self):
        rules = L.load_json(ROOT / 'content' / 'quiz-rules.json')
        auth = rules.get('authorized', [])
        self.assertEqual(sorted(q['questionId'] for a in auth for q in a.get('questions', [])), MATCH4)
        self.assertEqual({a['ruleId'] for a in auth}, {'R-matching'})
        self.assertFalse([a for a in auth if a.get('levelGrant')])


if __name__ == '__main__':
    unittest.main()
