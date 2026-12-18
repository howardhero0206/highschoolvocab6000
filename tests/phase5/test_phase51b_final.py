"""
Phase 5.1b Final 測試：ChatGPT 新版 1,218 題 D1 完整複審 (1,176 pass／7 rule-fix／35 hold) 後的處置。
- 3 題嚴重 (答案不唯一)：approach／strategy (中翻英)、calm／cool (拼字)、calmed／cooled (例句填空) 以共同競爭字資料排除或替換誘答；
- 其餘 4 題 rule-fix 及 35 題 hold：Howard 2026-12-15 17:39 (台北) 同意現階段暫不開放 (phase-hold，保留重新審查資格，不是永久排除)；
- 990 題非聽力 pass 候選題的內容雜湊不變 (不重組已通過題目)；
- casual 3 題永久不出、affect 2 題實機語音驗收前暫緩維持不變。
python3 -m unittest discover -s tests/phase5 -p 'test_*.py'   (由 .github/workflows/e2e.yml phase5 工作執行)
所有寫入都在暫存資料夾進行，不會修改 repo。
"""
import collections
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
STAGE1 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'HOWARD_STAGE1_AUTHORIZATION.json')['questions'])   # Howard 2026-12-15 19:40 逐題授權 990 題
STAGE2 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'HOWARD_STAGE2_AUTHORIZATION.json')['questions'])   # Howard 2026-12-15 22:25 豁免 TTS 實機驗收，逐題授權聽力 182 題
D2 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1-d2' / 'HOWARD_D2_AUTHORIZATION.json')['questions'])   # Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)：12 單位整級授權 16,531 題
HOWARD_AUTH2 = L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'HOWARD_STAGE2_AUTHORIZATION.json')
HOWARD_AUTH = L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'HOWARD_STAGE1_AUTHORIZATION.json')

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
        # 既有 14 筆維持原判斷 (Phase 5.1 D2 新增的共同競爭字另由 tests/phase5/test_phase51_d2.py 檢查)
        # Remediation A 新增的 6 筆 (D-23 within、D-20 五組) 另由 tests/phase5/test_phase51_d2a.py 檢查
        # Remediation B 新增的 15 筆 selectionOnly (D-05) 另由 tests/phase5/test_phase51_d2b.py、tests/unit/derived-rules-d2b.test.mjs 檢查
        orig = [c for c in COMPETITORS if 'D2 FINAL' not in c.get('evidence', '') and 'D2 Extended' not in c.get('evidence', '')
                and 'Remediation A' not in c.get('evidence', '') and not c.get('selectionOnly')
                and 'Phase 5.1 D3～D5' not in c.get('evidence', '')]   # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北) 的 excellent 另由 test_phase51_d345 檢查
        self.assertEqual(len(orig), 16)
        self.assertFalse([c for c in orig if c['word'] not in ('cool', 'strategy') and (c.get('matchMode') or c.get('notFor'))])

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
        # Remediation A D-20：Howard 核准暫緩的五題拼字中，weird、surge 兩題以 howard-phase-hold 略過；drip、horrible、race 在競爭字登錄後
        # 先由引擎判定 hint-not-unique (略過原因以引擎為準，見 content/review/phase5-1-d2/D2_D20_SUSPENSION.json effectiveSkipReason)
        sus = L.load_json(ROOT / 'content' / 'review' / 'phase5-1-d2' / 'D2_D20_SUSPENSION.json')
        d20 = [x['questionId'] for x in sus['questions'] if x['effectiveSkipReason'] == 'howard-phase-hold']
        self.assertEqual(len(d20), 2)
        # Remediation B (D-08)：Howard 2026-12-16 18:46 核准逐題暫緩 24 題，24 題都以 howard-phase-hold 略過 (引擎沒有更早的略過原因)
        rb = [h['questionId'] for h in HOLDS.values() if h.get('decidedAt') == '2026-12-16T18:46:24+08:00']
        self.assertEqual(len(rb), 24)
        # D2 Final Targeted Closure：Howard 2026-12-16 22:59 台北核准 miniature 拼字逐題暫緩，以 howard-phase-hold 略過
        fc = [h['questionId'] for h in HOLDS.values() if h.get('decidedAt') == '2026-12-16T22:59:02+08:00']
        self.assertEqual(fc, ['Q-CEEC108-L5-0539-S001-SPD01'])
        # D2 Main Sync：Howard 2026-12-17 04:58 台北核准 overturn 拼字逐題暫緩，以 howard-phase-hold 略過
        ms = [h['questionId'] for h in HOLDS.values() if h.get('decidedAt') == '2026-12-17T04:58:17+08:00']
        self.assertEqual(ms, ['Q-CEEC108-L5-0599-S001-SPD01'])
        self.assertEqual(got, sorted(q.rsplit('-', 1)[0] + '-' for q in PHASE_HOLD + d20 + rb + fc + ms))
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
    """990 題非聽力 pass 候選題：內容雜湊不變；第一階段 (v0.16.1) 由 Howard 逐題授權，範圍恰好是核准清單。"""

    def test_990_hashes_unchanged(self):
        changed = [x['questionId'] for x in APPROVAL if x['questionId'] not in QS or L.question_hash(QS[x['questionId']]) != x['sha256']]
        self.assertEqual(changed, [])

    def test_stage1_authorization_exactly_howard_list(self):
        """授權＝原 4 題配對＋Howard 核准清單 990 題 (questionId 與 sha256 完全一致)；逐題授權、沒有整級授權；
        聽力、phase-hold、永久排除、approach 新版都沒有授權。"""
        rules = L.load_json(ROOT / 'content' / 'quiz-rules.json')
        auth = rules.get('authorized', [])
        got = {q['questionId']: q['sha256'] for a in auth for q in a.get('questions', [])}
        # v0.16.2：＋聽力 182 題 (Stage2AuthorizationTests)；Phase 5.1 D2 (Howard 2026-12-17 06:22:30 台北)：＋D2 整級授權 16,531 題 (test_phase51_d2_auth)
        self.assertEqual(sorted(got), sorted(MATCH4 + STAGE1 + STAGE2 + D2))
        self.assertEqual({x['questionId']: x['sha256'] for x in HOWARD_AUTH['questions']}, {i: got[i] for i in STAGE1})
        self.assertEqual({x['questionId'] for x in APPROVAL}, set(STAGE1))
        # 整級授權只有 Phase 5.1 D2 的 12 筆 (批次 D2，不含第一、二階段任何題目)；第一階段 990 題全部是逐題授權
        lg = [a for a in auth if a.get('levelGrant')]
        self.assertEqual(len(lg), 12)
        self.assertTrue(all(a['levelGrant']['batch'] == 'D2' for a in lg))
        self.assertFalse({q['questionId'] for a in lg for q in a['questions']} & set(STAGE1 + STAGE2 + MATCH4))
        auth = [a for a in auth if not a.get('levelGrant')]
        self.assertFalse([i for i in got if L.question_hash(QS[i]) != got[i]])
        rec = L.load_json(ROOT / HOWARD_AUTH['reviewRecord'])
        new = [a for a in auth if a['ruleId'] != 'R-matching' or any(q['questionId'] not in MATCH4 for q in a['questions'])]
        new = [a for a in new if not {q['questionId'] for q in a['questions']} <= set(STAGE2)]     # 第一階段的授權項目
        self.assertTrue(new)
        for a in new:
            self.assertEqual(a['authorizedBy'], 'Howard Chang')
            self.assertEqual(a['reviewRecord'], {'batch': 'D1', 'recordSha256': rec['recordSha256']})
        self.assertEqual(sorted(i for i in got if QS[i]['questionType'] in ('listening', 'listen-spell')), STAGE2)   # 聽力只有第二階段 182 題
        self.assertFalse(set(got) & (set(PHASE_HOLD) | set(CASUAL) | set(AFFECT_LS) | {WC_APPROACH, SP_CALM, CT_CALM}))
        self.assertEqual(HOWARD_AUTH['approvedBy'], 'Howard Chang')
        self.assertEqual(HOWARD_AUTH['approvalListSha256'], 'f4a8639c5afbba72acf22b7a435d2996f9e543dd4f77245a279505a991610867')
        # 正式審查紀錄：990 題都有 Howard 核准決定；其他題目沒有
        dec = {i['questionId'] for i in rec['items'] if (i.get('howardDecision') or {}).get('decision') == 'approved'}
        self.assertEqual(dec, set(STAGE1))

    def test_approach_separate_rereview_not_authorized(self):
        """approach 新版另案複審 pass：只保存紀錄，不授權、不改變第一階段範圍。
        Phase 5.1 D2 Remediation 中翻英改版 1.3.0 後，approach 候選題雜湊改變 → 另案 pass 失效 (紀錄保留、不沿用，須隨 D2 重新審查)。"""
        v = L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'approach-separate' / 'VERIFICATION.json')
        self.assertEqual(v['question']['questionId'], WC_APPROACH)
        self.assertEqual(v['question']['sha256'], '000a8ebb56c6' + v['question']['sha256'][12:])          # 紀錄本身不改
        self.assertNotEqual(L.question_hash(QS[WC_APPROACH]), v['question']['sha256'])
        # Remediation A：中翻英 1.4.0 (approach 這題只有規則版本改變、語言內容相同，仍未授權；跨批次 D1 待審題另列報告)
        # Remediation B：中翻英 1.5.0 (同上，仍只有規則版本改變，仍未授權)
        self.assertEqual(QS[WC_APPROACH]['ruleVersion'], '1.5.0')
        self.assertEqual(v['status'], 'reviewed-pass-not-authorized')
        self.assertNotIn(WC_APPROACH, STAGE1)
        pinned = {q['questionId'] for q in L.load_json(ROOT / 'content' / 'derived-pinned.json')['questions']}
        self.assertNotIn(WC_APPROACH, pinned)
        self.assertEqual(pinned, set(MATCH4 + STAGE1 + STAGE2 + D2))              # Phase 5.1 D2 正式授權：＋16,531 題 (approach 仍未授權)


class Stage2AuthorizationTests(unittest.TestCase):
    """v0.16.2：Howard 2026-12-15 22:25:06 (台北)「豁免驗收，正式授權 182 題聽力並部署 v0.16.2」。
    紀錄標為 Howard 豁免 TTS 實機驗收 (不是驗收通過)；逐題授權、只在自選題型；第一階段紀錄不變。"""

    def test_howard_record(self):
        a = HOWARD_AUTH2
        self.assertEqual(a['approvedBy'], 'Howard Chang')
        self.assertEqual(a['approvedAt'], '2026-12-15T22:25:06+08:00')
        self.assertEqual(a['approvalListSha256'], 'decdd87871a487a520583753b763bb243b77b1a11ffe298385b4a22eeed48f79')
        self.assertEqual(a['ttsAcceptance'], 'waived-by-howard')
        self.assertTrue(a['ttsAcceptanceLabelZh'].startswith('Howard 豁免 TTS 實機驗收'))
        self.assertEqual(a['count'], 182)
        types = collections.Counter(QS[i]['questionType'] for i in STAGE2)
        self.assertEqual(dict(types), {'listening': 28, 'listen-spell': 154})
        self.assertEqual(a['expected'], {'studentSide': 12166, 'authored': 10990, 'derived': 1176, 'derivedByType': {'listening': 28, 'listen-spell': 154}})
        self.assertFalse(set(STAGE2) & set(STAGE1))
        self.assertFalse(set(STAGE2) & (set(PHASE_HOLD) | set(CASUAL) | set(AFFECT_LS) | set(HOLDS)))
        self.assertEqual({x['questionId']: x['sha256'] for x in a['questions']}, {i: L.question_hash(QS[i]) for i in STAGE2})

    def test_waiver_matches_authorization(self):
        ev = L.load_json(ROOT / 'content' / 'derived-tts-evidence.json')
        self.assertEqual(ev['evidence'], [])                               # 沒有任何實機驗收通過紀錄
        self.assertEqual(len(ev['waivers']), 1)
        w = ev['waivers'][0]
        self.assertEqual(w['waiverId'], HOWARD_AUTH2['ttsWaiver']['waiverId'])
        self.assertEqual((w['waivedBy'], w['waivedAt']), ('Howard Chang', '2026-12-15T22:25:06+08:00'))
        self.assertEqual(w['statementZh'], '豁免驗收，正式授權 182 題聽力並部署 v0.16.2')
        self.assertEqual(w['approvalListSha256'], HOWARD_AUTH2['approvalListSha256'])
        self.assertEqual({x['questionId']: x['sha256'] for x in w['questions']}, {x['questionId']: x['sha256'] for x in HOWARD_AUTH2['questions']})
        cix = L.content_index(L.active_content_docs(ROOT / 'content'))
        self.assertTrue(all(x['spokenText'] == L.tts_spoken_text(cix, QS[x['questionId']]) for x in w['questions']))
        self.assertEqual(len({x['spokenText'] for x in w['questions']}), 92)

    def test_review_records(self):
        r1 = L.load_review_record(ROOT / HOWARD_AUTH['reviewRecord'])
        self.assertEqual(r1['recordSha256'], 'addc357b40dad36a650783f4595041920aef565416c7ff5050bbc1f3cca642c7')   # 第一階段紀錄不變
        r2 = L.load_review_record(ROOT / HOWARD_AUTH2['reviewRecord'])
        self.assertEqual(HOWARD_AUTH2['baseRecordSha256'], r1['recordSha256'])
        i1 = {i['questionId']: i for i in r1['items']}
        i2 = {i['questionId']: i for i in r2['items']}
        self.assertEqual(set(i1), set(i2))
        changed = sorted(q for q in i1 if i1[q] != i2[q])
        self.assertEqual(changed, STAGE2)                                    # 只有 182 題加上 Howard 核准
        for q in changed:
            self.assertEqual({k: v for k, v in i1[q].items() if k != 'howardDecision'}, {k: v for k, v in i2[q].items() if k != 'howardDecision'})
            self.assertIsNone(i1[q]['howardDecision'])
            self.assertEqual(i2[q]['howardDecision']['decision'], 'approved')
            self.assertEqual(i2[q]['howardDecision']['decidedBy'], 'Howard Chang')
            self.assertIn('Howard 豁免 TTS 實機驗收', i2[q]['howardDecision']['noteZh'])
        self.assertEqual(L.review_record_problems(r2, {q: QS[q] for q in STAGE2}), [])

    def test_rules_entries_and_policy(self):
        r2 = L.load_json(ROOT / HOWARD_AUTH2['reviewRecord'])['recordSha256']
        auth = L.load_json(ROOT / 'content' / 'quiz-rules.json')['authorized']
        s2 = [a for a in auth if (a.get('reviewRecord') or {}).get('recordSha256') == r2]
        self.assertEqual(sorted(x['questionId'] for a in s2 for x in a['questions']), STAGE2)
        for a in s2:
            self.assertFalse(a.get('levelGrant'))
            self.assertEqual(a['authorizedBy'], 'Howard Chang')
            self.assertIn(a['ruleId'], ('R-listening', 'R-listen-spell'))
            self.assertIn('Howard 豁免 TTS 實機驗收', a['noteZh'])
        pol = L.load_json(ROOT / 'content' / 'quiz-type-policy.json')
        pol = pol.get('types', pol)
        for t in ('listening', 'listen-spell'):
            self.assertEqual({k: pol[t][k] for k in ('custom', 'mixed', 'plan')}, {'custom': True, 'mixed': False, 'plan': False}, t)

    def test_student_side_counts(self):
        ix = L.load_json(ROOT / 'data' / 'quiz' / 'index.json')
        m = L.load_json(ROOT / 'data' / 'manifest.json')
        # v0.16.2：12,166 (10,990＋1,176)；Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)：＋16,531 → 28,697 (10,990＋17,707)
        self.assertEqual(m['counts']['approvedQuestions'] + m['counts']['derivedQuestions'], 12166 + len(D2))
        self.assertEqual(m['counts']['approvedQuestions'] + m['counts']['derivedQuestions'], 28697)
        self.assertEqual((m['counts']['approvedQuestions'], m['counts']['derivedQuestions']), (10990, 17707))
        self.assertEqual(len(ix['fingerprints']), 17707)
        self.assertTrue(all(i in ix['fingerprints'] for i in STAGE2))


class BaselineHowardAuthorizationTests(unittest.TestCase):
    """基準保存檢查：只有 Howard 逐題授權紀錄所列題目可以新增；紀錄被竄改時偵測得到。"""

    def test_records_valid(self):
        import phase5_baseline_check as B
        allowed, info, problems = B.howard_authorizations()
        self.assertEqual(problems, [])
        self.assertEqual(sorted(allowed), sorted(STAGE1 + STAGE2 + D2))           # Phase 5.1 D2：HOWARD_D2_AUTHORIZATION.json 16,531 題

    def test_tampered_records_detected(self):
        import phase5_baseline_check as B
        tmp = Path(tempfile.mkdtemp(prefix='v6k-51bauth-'))
        try:
            d = tmp / 'content' / 'review' / 'phase5-1b'
            d.mkdir(parents=True)
            shutil.copy(ROOT / HOWARD_AUTH['reviewRecord'], d / 'D1_FINAL_review_record.json')
            def write(obj):
                (d / 'HOWARD_STAGE1_AUTHORIZATION.json').write_text(json.dumps(obj, ensure_ascii=False), encoding='utf-8')
                return B.howard_authorizations(tmp)[2]
            self.assertEqual(write(HOWARD_AUTH), [])
            x = json.loads(json.dumps(HOWARD_AUTH)); x['questions'][0]['sha256'] = '0' * 64        # 改雜湊 → 清單雜湊不符
            self.assertTrue(any('approvalListSha256' in p for p in write(x)))
            x = json.loads(json.dumps(HOWARD_AUTH)); x['questions'].append({'questionId': WC_APPROACH, 'sha256': L.question_hash(QS[WC_APPROACH])})
            self.assertTrue(write(x))                                                                    # 擴大範圍 → 清單雜湊／題數不符
            x = json.loads(json.dumps(HOWARD_AUTH)); x['approvedBy'] = 'ChatGPT'
            self.assertTrue(any('approvedBy' in p for p in write(x)))
            x = json.loads(json.dumps(HOWARD_AUTH)); x['reviewRecord'] = 'content/review/phase5-1b/missing.json'
            self.assertTrue(any('reviewRecord' in p for p in write(x)))
        finally:
            shutil.rmtree(tmp)


if __name__ == '__main__':
    unittest.main()
