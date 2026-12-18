"""
Phase 5.1b 測試：D1 Pilot 最終審查 76 筆非 pass 問題的共同規則修正 (引擎 1.3.0)、審查包匯出器 5.1b-1、
新舊審查包逐題對照、實機語音驗收閘門、暫緩檔只能新增。
python3 -m unittest discover -s tests/phase5 -p 'test_*.py'   (由 .github/workflows/e2e.yml phase5 工作執行)
所有寫入都在暫存資料夾進行，不會修改 repo。
"""
import csv
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402
import derived_review_pack as P  # noqa: E402
import phase5_baseline_check as B  # noqa: E402

QS = {q['questionId']: q for p in sorted((ROOT / 'content' / 'derived').glob('L*/*.json')) for q in L.load_json(p)['questions']}
RULES = L.load_json(ROOT / 'content' / 'quiz-rules.json')
VERS = {r['ruleId']: r['version'] for r in RULES['rules']}
CIX = L.content_index(L.active_content_docs(ROOT / 'content'))
MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01']
STAGE1 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'HOWARD_STAGE1_AUTHORIZATION.json')['questions'])   # Howard 2026-12-15 19:40 逐題授權 990 題
STAGE2 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'HOWARD_STAGE2_AUTHORIZATION.json')['questions'])   # Howard 2026-12-15 22:25 豁免 TTS 實機驗收，逐題授權聽力 182 題
D2 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1-d2' / 'HOWARD_D2_AUTHORIZATION.json')['questions'])   # Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)：12 單位整級授權 16,531 題


def run(*cmd):
    return subprocess.run(list(cmd), cwd=ROOT, capture_output=True, text=True)


def q(qid):
    return QS.get(qid)


def opt_words(x):
    """中翻英選項的英文字 (不含正解)。"""
    return {o['text'] for o in x['options'] if o['text'] != x['correctAnswer']}


ISSUES = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd1_final_nonpass_issues.json')['issues']


class RuleVersionTests(unittest.TestCase):
    def test_versions_and_matching_unchanged(self):
        self.assertEqual(VERS['R-matching'], '1.1.0')
        self.assertEqual(VERS['R-meaning-choice'], '1.3.0')
        self.assertEqual(VERS['R-listening'], '1.3.0')
        for r in ('R-cloze-typing', 'R-listen-spell', 'R-pos-choice'):
            self.assertEqual(VERS[r], '1.2.0', r)
        # Phase 5.1 D2：中翻英、拼字改版 1.3.0；v0.16.1 授權的 1.2.0 固定題以 pinnedVersions 保留 (雜湊不變，見下方逐題核對)
        pinned = {r['ruleId']: r.get('pinnedVersions') for r in RULES['rules']}
        # Remediation A (Howard 2026-12-16)：中翻英、拼字 1.3.0 → 1.4.0；1.2.0 固定題的 pinnedVersions 不變
        # Remediation B (Howard 2026-12-16 18:46 台北)：中翻英、拼字 1.4.0 → 1.5.0；pinnedVersions 仍不變
        for r in ('R-word-choice', 'R-spelling'):
            self.assertEqual(VERS[r], '1.5.0', r)
            self.assertEqual(pinned[r], ['1.2.0'], r)
        auth = {x['questionId']: x['sha256'] for a in RULES['authorized'] for x in a['questions']}
        # v0.16.1：原 4 題配對＋Howard 逐題授權 990 題；v0.16.2：聽力 182 題；Phase 5.1 D2 (Howard 2026-12-17 06:22:30 台北)：整級授權 16,531 題
        self.assertEqual(sorted(auth), sorted(MATCH4 + STAGE1 + STAGE2 + D2))
        for qid in MATCH4 + STAGE1 + STAGE2 + D2:
            self.assertEqual(L.question_hash(QS[qid]), auth[qid], qid)
        self.assertEqual(len(QS), 54368)   # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：combine 聽力 2 題 54,370 → 54,368；D2 Main Sync (Howard 2026-12-17 04:58 overturn 拼字逐題暫緩)：54,371 → 54,370；5.1b Final：54,572 → 54,531；5.1 D2 Remediation：54,531 → 54,402；Remediation A (D-20 拼字暫緩 5 題)：54,402 → 54,397；Remediation B (D-08 逐題暫緩 24 題＋perfect 候選不足停出 1 題)：54,397 → 54,372；Final Targeted Closure (Howard 22:59 miniature 拼字逐題暫緩)：54,372 → 54,371 (tests/phase5/test_phase51a.py)


class D1DispositionTests(unittest.TestCase):
    """D1 最終審查 76 筆：以共同規則處理 (不是逐題替換內容)；每一類至少檢查審查指出的題目。"""

    def test_sp_amb_ct_alt_sense_heteronym_removed(self):
        """SP-AMB 14、CT-ALT 3、LS-HETERONYM 2、CT-SENSE 1、PO-SENSE 1：新版不再產生 (規則排除或暫緩)。"""
        gone = [x for x in ISSUES if x['ruleCategory'] in ('SP-AMB', 'CT-ALT', 'LS-HETERONYM', 'CT-SENSE', 'PO-SENSE')]
        self.assertEqual(len(gone), 21)
        self.assertEqual([x['questionId'] for x in gone if x['questionId'] in QS], [])

    def test_no_issue_keeps_old_hash(self):
        """76 筆仍存在的題目全部雜湊改變 (規則版本或內容)：舊判定不能直接套用。"""
        same = [x['questionId'] for x in ISSUES if x['questionId'] in QS and L.question_hash(QS[x['questionId']]) == x['sha256']]
        self.assertEqual(same, [])

    def test_competitors_never_accepted(self):
        comp = {c['word'].lower() for c in L.load_json(ROOT / 'content' / 'derived-competitors.json')['competitors']}
        for x in QS.values():
            for a in x.get('acceptedAnswers') or []:
                if x['questionType'] in ('spelling', 'listen-spell', 'cloze-typing'):
                    self.assertNotIn(a.lower(), comp - {x['correctAnswer'].lower()}, x['questionId'])
            for v in x.get('answerVariants') or []:
                self.assertNotIn(v['text'].lower(), comp, x['questionId'])

    def test_affect_listening_held(self):
        self.assertFalse([k for k in QS if k.startswith('Q-CEEC108-L2-0016-') and k[-5:-3] in ('LS', 'LI')])

    def test_casual_sense_context_held_pending_howard(self):
        holds = {h['questionId'] for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
        for qid in ('Q-CEEC108-L3-0131-S002-CTD01', 'Q-CEEC108-L3-0131-S002-POD01', 'Q-CEEC108-L3-0131-S002-MCD01'):
            self.assertIn(qid, holds)
            self.assertNotIn(qid, QS)

    def test_wc_alt_brush_and_wc_dist_annual(self):
        x = QS[next(i['questionId'] for i in ISSUES if i['ruleCategory'] == 'WC-ALT')]
        self.assertEqual(x['correctAnswer'], 'apply')
        self.assertNotIn('brush', opt_words(x))
        for v in QS.values():
            if v['questionType'] == 'word-choice':
                w = opt_words(v)
                self.assertFalse({'annual', 'yearly'} <= w, v['questionId'])

    def test_phrase_cues(self):
        """PHRASE／SP-PHRASE／LS-PHRASE／PO-PHRASE 9 題：題幹附片語提示 (不露出答案) 或標示完整片語，解析說明片語。"""
        ph = [x for x in ISSUES if x['ruleCategory'] in ('PHRASE', 'SP-PHRASE', 'LS-PHRASE', 'PO-PHRASE')]
        self.assertEqual(len(ph), 9)
        # 5.1b Final：advantage 英翻中／詞性 2 題 ChatGPT 複審仍為 rule-fix，Howard 同意現階段暫不開放 (phase-hold，tests/phase5/test_phase51b_final.py)
        phase_hold = {h['questionId'] for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds'] if h.get('decision') == 'phase-hold'}
        self.assertEqual({i['questionId'] for i in ph} & phase_hold, {'Q-CEEC108-L3-0009-S002-MCD01', 'Q-CEEC108-L3-0009-S002-POD01'})
        for i in ph:
            if i['questionId'] in phase_hold:
                self.assertNotIn(i['questionId'], QS)
                continue
            v = QS[i['questionId']]
            t = v['questionType']
            if t in ('word-choice', 'spelling', 'listen-spell'):
                self.assertRegex(v['questionText'], r'\((搭配|固定片語|句型)：[^)]*___[^)]*\)', v['questionId'])
                self.assertNotIn(v['correctAnswer'].lower(), v['questionText'].lower(), v['questionId'])
            if t == 'meaning-choice':
                self.assertIn(' ', v['highlight']['text'], v['questionId'])      # 標示完整片語 (take advantage of)
            self.assertRegex(v['explanation'], r'本句用的是|是(搭配|固定片語|句型)「', v['questionId'])
        care = QS[next(i['questionId'] for i in ph if i['word'] == 'care' and i['type'] == 'spelling')]
        self.assertIn('(搭配：___ for sb)', care['questionText'])
        nei = QS[next(i['questionId'] for i in ph if i['word'] == 'neither')]
        self.assertIn('(句型：___ A nor B)', nei['questionText'])

    def test_valency_compatible_distractors(self):
        """動詞題：誘答至少 2 個與正解及物性相容 (vt./vi. 標示；v. 為兩者皆可)。"""
        def comp(a, b):
            return a == b or 'v.' in (a, b)
        bad = []
        for v in QS.values():
            if v['questionType'] not in ('meaning-choice', 'word-choice', 'listening') or v.get('partOfSpeech') not in ('vt.', 'vi.'):
                continue
            pos = [o.get('partOfSpeech') for o in v['options'] if o['text'] != v['correctAnswer']]
            if all(pos) and sum(1 for p in pos if comp(p, v['partOfSpeech'])) < 2:
                bad.append(v['questionId'])
        self.assertEqual(bad, [])


class ReviewPackTests(unittest.TestCase):
    def test_example_effective_revision_is_parent_sense(self):
        ctx = P.Ctx(ROOT / 'content')
        n = 0
        for ref, (e, s, x) in list(CIX['examples'].items())[:3000]:
            m = ctx.material(ref)
            self.assertEqual(m['revision'], L.revision_of(s))
            self.assertEqual(m['revisionSource'], 'parent-sense')
            self.assertEqual(m['ownRevision'], L.revision_of(x))
            n += 1
        self.assertGreater(n, 1000)
        self.assertEqual(P.TOOL_VERSION, '5.1b-2')

    def test_new_flags(self):
        ctx = P.Ctx(ROOT / 'content')
        care = QS[next(i['questionId'] for i in ISSUES if i['ruleCategory'] == 'SP-PHRASE' and i['word'] == 'care')]
        self.assertIn('phrase-cue', ctx.flags(care))
        li = next(v for v in QS.values() if v['questionType'] == 'listening')
        self.assertIn('tts-required', ctx.flags(li))

    def test_pack_diff_categories(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-51b-diff-'))
        try:
            a, b = QS['Q-CEEC108-L1-0002-S001-MCD01'], QS['Q-CEEC108-L1-0002-S001-LSD01']
            a_old = dict(a, ruleVersion='1.2.0')
            b_old = dict(b, explanation=b.get('explanation', '') + '舊')
            gone = dict(b, questionId='Q-X-GONE-LSD01')
            for name, cands in (('old', [a_old, b_old, gone]), ('new', [a, b])):
                d = tmp / name
                d.mkdir()
                (d / 'D1_manifest.json').write_text(json.dumps({'batch': 'D1', 'ruleVersions': {}}), encoding='utf-8')
                (d / 'D1_candidates.json').write_text(json.dumps({'candidates': [
                    {'reviewNo': i + 1, 'questionId': x['questionId'], 'sha256': L.question_hash(x), 'status': 'pending-review', 'question': x}
                    for i, x in enumerate(cands)]}, ensure_ascii=False), encoding='utf-8')
            with open(tmp / 'rev.csv', 'w', encoding='utf-8-sig', newline='') as f:
                w = csv.writer(f)
                w.writerow(['questionId', 'sha256', 'decision', 'severity', 'reasonZh', 'suggestionZh', 'reviewer'])
                w.writerow([a_old['questionId'], L.question_hash(a_old), 'pass', 'none', '', '', 'ChatGPT'])
                w.writerow([b_old['questionId'], L.question_hash(b_old), 'rule-fix', 'moderate', '', '', 'ChatGPT'])
            r = run(sys.executable, 'tools/derived_pack_diff.py', '--old', str(tmp / 'old'), '--new', str(tmp / 'new'), '--old-review', str(tmp / 'rev.csv'),
                    '--out', str(tmp / 'out'))
            self.assertEqual(r.returncode, 0, r.stderr)
            rows = {x['questionId']: x for x in json.loads((tmp / 'out' / 'D1_hash_comparison.json').read_text(encoding='utf-8'))['rows']}
            self.assertEqual(rows[a['questionId']]['category'], 'version-only')
            self.assertEqual(rows[a['questionId']]['reReviewLevel'], 'confirm')
            self.assertFalse(rows[a['questionId']]['oldReviewValidForNewHash'])     # 舊 pass 不可直接套用新雜湊
            self.assertEqual(rows[b['questionId']]['category'], 'content-changed')
            self.assertEqual(rows[b['questionId']]['changedFields'], ['explanation'])
            self.assertEqual(rows[b['questionId']]['reReviewLevel'], 'full')
            self.assertEqual(rows['Q-X-GONE-LSD01']['category'], 'removed')
        finally:
            shutil.rmtree(tmp)


class TtsGateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='v6k-51b-tts-'))
        (self.tmp / 'content').mkdir()
        # 機制測試在沒有 Howard 豁免的副本上進行 (v0.16.2 正式豁免另由 TtsWaiverTests 及 test_phase51b_final.py 測試)
        d = L.load_json(ROOT / 'content' / 'derived-tts-evidence.json')
        d.pop('waivers', None)
        (self.tmp / 'content' / 'derived-tts-evidence.json').write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
        self.li = next(v for v in QS.values() if v['questionType'] == 'listening')
        self.text = L.tts_spoken_text(CIX, self.li)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def evidence(self, devices, confirmed=True):
        p = self.tmp / 'content' / 'derived-tts-evidence.json'
        d = json.loads(p.read_text(encoding='utf-8'))
        rec = {'text': self.text, 'devices': devices}
        if confirmed:
            rec['howardConfirmed'] = {'by': 'Howard Chang', 'at': '2026-12-15T00:00:00+08:00'}
        d['evidence'] = [rec]
        p.write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')

    def gate(self):
        return L.tts_gate_problems(self.tmp / 'content', CIX, {self.li['questionId']: self.li})

    def test_repo_evidence_empty_and_gate_blocks(self):
        self.assertEqual(L.load_json(ROOT / 'content' / 'derived-tts-evidence.json')['evidence'], [])
        self.assertEqual(len(self.gate()), 1)      # 沒有實機紀錄、也沒有豁免 → 拒絕

    def test_mock_never_counts(self):
        self.evidence([{'platform': p, 'real': True, 'mock': True, 'result': 'pass'} for p in L.TTS_REQUIRED_PLATFORMS])
        self.assertEqual(len(self.gate()), 1)
        self.evidence([{'platform': p, 'real': False, 'mock': False, 'result': 'pass'} for p in L.TTS_REQUIRED_PLATFORMS])
        self.assertEqual(len(self.gate()), 1)

    def test_all_platforms_and_howard_required(self):
        real = [{'platform': p, 'real': True, 'mock': False, 'result': 'pass'} for p in L.TTS_REQUIRED_PLATFORMS]
        self.evidence(real[:2])
        self.assertEqual(len(self.gate()), 1)
        self.evidence(real, confirmed=False)
        self.assertEqual(len(self.gate()), 1)
        self.evidence(real)
        self.assertEqual(self.gate(), [])
        # 非聽力題不受影響
        mc = next(v for v in QS.values() if v['questionType'] == 'meaning-choice')
        self.assertEqual(L.tts_gate_problems(self.tmp / 'content', CIX, {mc['questionId']: mc}), [])

    def test_import_refuses_mock_and_unplayed(self):
        ev = self.tmp / 'content' / 'derived-tts-evidence.json'
        run_ok = {'format': 'vocab6000-lab/tts-device-run', 'mock': False, 'device': {'platform': 'ios', 'speechSupported': True},
                  'results': [{'text': self.text, 'result': 'pass', 'played': 0}]}
        f = self.tmp / 'run.json'
        f.write_text(json.dumps(dict(run_ok, mock=True)), encoding='utf-8')
        r = run(sys.executable, 'tools/tts_acceptance.py', '--content', str(self.tmp / 'content'), 'import', '--run', str(f))
        self.assertNotEqual(r.returncode, 0)
        f.write_text(json.dumps(run_ok), encoding='utf-8')
        r = run(sys.executable, 'tools/tts_acceptance.py', '--content', str(self.tmp / 'content'), 'import', '--run', str(f))
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads(ev.read_text(encoding='utf-8'))['evidence'][0]
        self.assertEqual((rec['devices'][0]['real'], rec['devices'][0]['result']), (False, 'not-played'))
        r = run(sys.executable, 'tools/tts_acceptance.py', '--content', str(self.tmp / 'content'), 'confirm', '--by', 'ChatGPT', '--all-complete')
        self.assertNotEqual(r.returncode, 0)

    def test_build_derived_heteronym_gate_matches_python(self):
        """JS (build_derived.mjs ttsEvidenceOk) 與 Python (v6klib.tts_evidence_ok) 同一定義。"""
        cases = [
            {'devices': [{'platform': p, 'real': True, 'mock': False, 'result': 'pass'} for p in L.TTS_REQUIRED_PLATFORMS], 'howardConfirmed': {'by': 'Howard Chang'}},
            {'devices': [{'platform': p, 'real': True, 'mock': True, 'result': 'pass'} for p in L.TTS_REQUIRED_PLATFORMS], 'howardConfirmed': {'by': 'Howard Chang'}},
            {'devices': [{'platform': p, 'real': True, 'mock': False, 'result': 'pass'} for p in L.TTS_REQUIRED_PLATFORMS], 'howardConfirmed': {'by': 'ChatGPT'}},
            {'devices': [{'platform': 'ios', 'real': True, 'mock': False, 'result': 'pass'}], 'howardConfirmed': {'by': 'Howard Chang'}},
        ]
        js = ("import { ttsEvidenceOk } from './tools/build_derived.mjs';"
              f"console.log(JSON.stringify({json.dumps(cases)}.map(ttsEvidenceOk)));")
        r = run('node', '--input-type=module', '-e', js)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout.strip().splitlines()[-1]), [L.tts_evidence_ok(c) for c in cases])
        self.assertEqual([L.tts_evidence_ok(c) for c in cases], [True, False, False, False])


class TtsWaiverTests(unittest.TestCase):
    """v0.16.2：Howard 豁免 TTS 實機驗收 (derived-tts-evidence.json waivers)。豁免以 questionId＋內容雜湊＋播放文字綁定，
    只供授權閘門使用；不是實機驗收通過，不加入已驗收播放文字，也不影響 build_derived.mjs 的同形異音字候選題。"""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='v6k-51b-waiver-'))
        (self.tmp / 'content').mkdir()
        self.base = L.load_json(ROOT / 'content' / 'derived-tts-evidence.json')
        self.w = self.base['waivers'][0]
        self.li = QS[self.w['questions'][0]['questionId']]

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def gate_with(self, mutate=None, questions=None):
        d = json.loads(json.dumps(self.base))
        if mutate:
            mutate(d)
        (self.tmp / 'content' / 'derived-tts-evidence.json').write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
        return L.tts_gate_problems(self.tmp / 'content', CIX, questions or {self.li['questionId']: self.li})

    def test_repo_waiver_only_listed_questions(self):
        waived = {x['questionId'] for x in self.w['questions']}
        self.assertEqual(waived, set(STAGE2))
        listen = {k: v for k, v in QS.items() if v['questionType'] in L.TTS_TYPES}
        self.assertEqual(L.tts_gate_problems(ROOT / 'content', CIX, {k: listen[k] for k in STAGE2}), [])
        others = {k: v for k, v in listen.items() if k not in waived}
        self.assertTrue(others)
        some = dict(list(others.items())[:50])
        self.assertEqual(len(L.tts_gate_problems(ROOT / 'content', CIX, some)), len(some))     # 未豁免的聽力題仍拒絕
        basis = L.tts_gate_basis(ROOT / 'content', CIX, {k: listen[k] for k in STAGE2})
        self.assertEqual(set(basis.values()), {'howard-waived'})                                # 依據是豁免，不是實機驗收

    def test_waiver_bound_to_hash_and_spoken_text(self):
        self.assertEqual(self.gate_with(), [])
        def bad_sha(d):
            d['waivers'][0]['questions'][0]['sha256'] = '0' * 64
        r = self.gate_with(bad_sha)
        self.assertEqual(len(r), 1)
        self.assertIn('豁免紀錄與目前題目不符', r[0][1])
        def bad_text(d):
            d['waivers'][0]['questions'][0]['spokenText'] = 'something-else'
        self.assertEqual(len(self.gate_with(bad_text)), 1)
        changed = json.loads(json.dumps(self.li))
        changed['explanation'] = (changed.get('explanation') or '') + '。'
        self.assertEqual(len(self.gate_with(questions={self.li['questionId']: changed})), 1)  # 內容一改，豁免失效

    def test_waiver_requires_howard_kind_time_statement(self):
        for k, v in (('waivedBy', 'ChatGPT'), ('kind', 'device-acceptance-pass'), ('waivedAt', ''), ('statementZh', '')):
            def m(d, k=k, v=v):
                d['waivers'][0][k] = v
            self.assertEqual(len(self.gate_with(m)), 1, k)

    def test_waiver_is_not_device_evidence(self):
        self.assertEqual(self.base['evidence'], [])
        self.assertEqual(L.tts_verified_texts(ROOT / 'content'), set())
        self.assertEqual(self.w['kind'], 'howard-waived-tts-device-acceptance')
        self.assertEqual(self.w['labelZh'], 'Howard 豁免 TTS 實機驗收')
        self.assertEqual(self.w['acceptanceStatusAtWaiver']['threePlatformPassTexts'], 0)
        js = ("import { loadTtsVerified } from './tools/build_derived.mjs';"
              "console.log(JSON.stringify([...loadTtsVerified('content')]));")
        r = run('node', '--input-type=module', '-e', js)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout.strip().splitlines()[-1]), [])                    # 同形異音字候選題不受豁免影響
        self.assertFalse({'Q-CEEC108-L2-0035-S001-LSD01', 'Q-CEEC108-L2-0035-S002-LSD01'} & {x['questionId'] for x in self.w['questions']})
        self.assertNotIn('affect', {x['spokenText'] for x in self.w['questions']})


class BaselineAppendOnlyTests(unittest.TestCase):
    def test_holds_append_only(self):
        ok, added = B.append_only(B.git('rev-parse', 'v0.15.6^{commit}').strip(), 'content/derived-holds.json')
        self.assertTrue(ok)
        self.assertEqual(added[:3], ['Q-CEEC108-L3-0131-S002-CTD01', 'Q-CEEC108-L3-0131-S002-POD01', 'Q-CEEC108-L3-0131-S002-MCD01'])
        # 5.1b Final：Howard 同意現階段暫不開放 39 題 (D1 完整複審 35 hold＋4 rule-fix) 附加在其後
        # 5.1 D2 Remediation：ChatGPT D2 正式 3 題＋延伸 3 題 hold 依審查判定列為審查暫緩 (教材待審，不是 Howard 決定)，只附加在最後
        d2 = ['Q-CEEC108-L3-0372-S001-SPD01', 'Q-CEEC108-L6-0931-S001-WCD01', 'Q-CEEC108-L6-0931-S001-SPD01',
              'Q-CEEC108-L1-0870-S002-SPD01', 'Q-CEEC108-L1-0870-S002-WCD01', 'Q-CEEC108-L3-0372-S001-WCD01']
        # 5.1 D2 Remediation A (D-20)：Howard 2026-12-16 07:50 核准五題拼字暫緩 (phase-hold，附原始雜湊及恢復條件)，只附加在最後
        d20 = ['Q-CEEC108-L3-0262-S002-SPD01', 'Q-CEEC108-L3-0412-S001-SPD01', 'Q-CEEC108-L5-0984-S001-SPD01',
               'Q-CEEC108-L6-0891-S002-SPD01', 'Q-CEEC108-L1-0693-S003-SPD01']
        # 5.1 D2 Remediation B (D-08)：Howard 2026-12-16 18:46 核准逐題暫緩 24 題 (phase-hold，附原始雜湊及恢復條件)，只附加在最後
        rb = [h['questionId'] for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds'][64:88]]
        self.assertEqual(len(rb), 24)
        # 5.1 D2 Final Targeted Closure：Howard 2026-12-16 22:59 台北核准 miniature 拼字逐題暫緩 1 題，只附加在最後
        fc = ['Q-CEEC108-L5-0539-S001-SPD01']
        # 5.1 D2 Main Sync：Howard 2026-12-17 04:58 台北核准 overturn 拼字逐題暫緩 1 題，只附加在最後
        ms = ['Q-CEEC108-L5-0599-S001-SPD01']
        self.assertEqual(len(added), 3 + 39 + len(d2) + len(d20) + len(rb) + len(fc) + len(ms))
        self.assertEqual(added[-len(ms):], ms)
        added = added[:-len(ms)]
        self.assertEqual(added[-len(fc):], fc)
        added = added[:-len(fc)]
        self.assertEqual(added[-len(rb):], rb)
        added = added[:-len(rb)]
        self.assertEqual(added[-len(d20) - len(d2):-len(d20)], d2)
        self.assertEqual(added[-len(d20):], d20)
        holds = {h['questionId']: h for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
        for qid in d2:
            self.assertTrue(holds[qid].get('materialReview'))
            self.assertIsNone(holds[qid].get('decision'))
        for qid in d20:
            self.assertEqual(holds[qid].get('decision'), 'phase-hold', qid)
            self.assertEqual(holds[qid].get('decidedBy'), 'Howard Chang', qid)
            self.assertTrue(holds[qid].get('originalSha256') and holds[qid].get('recoveryZh'), qid)

    def test_casual_permanent_exclusion_by_howard(self):
        # Howard 2026-12-15 決策卡：casual S002 例句相關 3 題永久不出 (不修訂教材)
        ids = ['Q-CEEC108-L3-0131-S002-CTD01', 'Q-CEEC108-L3-0131-S002-POD01', 'Q-CEEC108-L3-0131-S002-MCD01']
        holds = {h['questionId']: h for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
        for qid in ids:
            self.assertEqual(holds[qid]['decision'], 'permanent-exclusion')
            self.assertEqual(holds[qid]['decidedBy'], 'Howard Chang')
            self.assertNotIn(qid, QS)
        # 其他暫緩：一般審查暫緩 (沒有 decision) 或 Howard 同意現階段暫不開放 (phase-hold，不是永久排除)
        self.assertFalse([q for q, h in holds.items() if q not in ids and h.get('decision') not in (None, 'phase-hold')])
        tmp = Path(tempfile.mkdtemp(prefix='v6k-51b-excl-'))
        try:
            r = run('node', 'tools/build_derived.mjs', '--out', str(tmp / 'derived'), '--skipped', str(tmp / 'skipped.json'))
            self.assertEqual(r.returncode, 0, r.stderr)
            sk = [x for x in L.load_json(tmp / 'skipped.json')['skipped'] if x['senseId'] == 'CEEC108-L3-0131-S002' and x['reason'] == 'howard-excluded']
            self.assertEqual(sorted(x['type'] for x in sk), ['cloze-typing', 'meaning-choice', 'pos-choice'])
            # 不是 Howard 的決定 → 建置工具拒絕
            c = tmp / 'content'
            shutil.copytree(ROOT / 'content', c, ignore=shutil.ignore_patterns('derived'))
            d = L.load_json(c / 'derived-holds.json')
            next(h for h in d['holds'] if h['questionId'] == ids[0])['decidedBy'] = 'Someone'
            (c / 'derived-holds.json').write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding='utf-8')
            r = run('node', 'tools/build_derived.mjs', '--content', str(c), '--out', str(tmp / 'd2'))
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('不是 Howard 決定', r.stderr)
        finally:
            shutil.rmtree(tmp)


if __name__ == '__main__':
    unittest.main()
