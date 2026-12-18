"""
Phase 5.1a (G0) 測試：Derived 資格閘門、輸入題答案變體、解析與選項順序、題型開放策略、抽樣審查包及回填、授權限制。
python3 -m unittest discover -s tests/phase5 -p 'test_*.py'   (由 .github/workflows/e2e.yml 執行，不加長 Pages 建置工作)
所有改動都在暫存資料夾的 content/ 副本進行，不會修改 repo。
"""
import csv
import glob
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402
import derived_review_pack as P  # noqa: E402

MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01']
STAGE1 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'HOWARD_STAGE1_AUTHORIZATION.json')['questions'])   # Howard 2026-12-15 19:40 逐題授權 990 題
STAGE2 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'HOWARD_STAGE2_AUTHORIZATION.json')['questions'])   # Howard 2026-12-15 22:25 豁免 TTS 實機驗收，逐題授權聽力 182 題
D2 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1-d2' / 'HOWARD_D2_AUTHORIZATION.json')['questions'])   # Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)：12 單位整級授權 16,531 題
TYPED = ('spelling', 'listen-spell', 'cloze-typing')


def run(*cmd):
    return subprocess.run(list(cmd), cwd=ROOT, capture_output=True, text=True)


def all_candidates(content=ROOT / 'content'):
    return [q for p in sorted((content / 'derived').glob('L*/*.json')) for q in L.load_json(p)['questions']]


def pre_stage1_authorization(content):
    """Phase 5.1b 第一階段 (v0.16.1) 起 repo 已逐題授權 990 題。授權／審查流程的機制測試在暫存副本中
    還原為 v0.16.0 的授權狀態 (只有原 4 題配對；quiz-rules.json authorized 與 derived-pinned.json 逐筆相同)，
    正式授權狀態另由 tests/phase5/test_phase51b_final.py、tools/phase5_baseline_check.py 及 tests/e2e/phase5-1b-staged.mjs 檢查。"""
    m4 = {'Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01'}
    content = Path(content)
    rp = content / 'quiz-rules.json'
    rd = L.load_json(rp)
    rd['authorized'] = [a for a in rd.get('authorized') or [] if {x['questionId'] for x in a.get('questions') or []} <= m4]
    rp.write_text(json.dumps(rd, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    pp = content / 'derived-pinned.json'
    pd = L.load_json(pp)
    pd['questions'] = [q for q in pd.get('questions') or [] if q['questionId'] in m4]
    pp.write_text(json.dumps(pd, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    # Phase 5.1 D2：中翻英、拼字改版 1.3.0 後，v0.16.1 授權題固定在 1.2.0 (pinnedVersions)；撤銷授權的暫存副本改用目前規則的組題結果
    # (等同撤銷授權後重新執行 build_derived)，否則固定版本題目沒有授權會被驗證拒絕 (rule-pinned-unauthorized)
    L.revert_unauthorized_pinned(content)


QS = all_candidates()
CIX = L.content_index(L.active_content_docs(ROOT / 'content'))
HOLDS = L.assessment_holds()
RULES = L.load_json(ROOT / 'content' / 'quiz-rules.json')


class EligibilityTests(unittest.TestCase):
    """G0-1 Assessment Hold、G0-7 熟字僻義 (H-1)"""

    def test_policy_recorded(self):
        pol = RULES['eligibilityPolicy']
        self.assertEqual(pol['assessmentHold'], 'exclude')
        self.assertEqual(pol['rareSense'], 'exclude')
        self.assertEqual(sorted(pol['rareSenseExcludedTypes']), sorted(['word-choice', 'spelling', 'cloze-typing', 'listen-spell', 'pos-choice']))
        self.assertEqual({d['decidedBy'] for d in pol['decisions']}, {'Howard Chang'})

    def test_no_candidate_touches_held_sense(self):
        self.assertEqual(len(HOLDS), 139)
        bad = [q['questionId'] for q in QS if any(s in HOLDS for s in L.question_senses(q))]
        self.assertEqual(bad, [])

    def test_held_sense_not_used_as_distractor(self):
        bad = [q['questionId'] for q in QS if any(s in HOLDS for s in L.option_senses(q))]
        self.assertEqual(bad, [])
        blk = L.derived_policy_blocker(ROOT / 'content', RULES, CIX)
        q = json.loads(json.dumps(next(x for x in QS if x['questionType'] == 'word-choice')))
        self.assertIsNone(blk(q))
        held = sorted(HOLDS)[0]
        o = next(o for o in q['options'] if o['senseId'] != q['senseId'])
        o['senseId'] = held
        self.assertTrue(blk(q).startswith('assessment-hold-distractor:'))
        iss = L.Issues()
        L.validate_questions({'format': 'vocab6000-lab/questions', 'batchId': 'QB-L1-902', 'level': q['officialLevel'], 'questions': [q]}, CIX, RULES, iss)
        self.assertIn('assessment-hold-distractor', {e['code'] for e in iss.errors})

    def test_matching_checks_all_four_senses(self):
        for q in QS:
            if q['questionType'] == 'matching':
                self.assertEqual(len(L.question_senses(q)), 4)
        # 已授權題目 (4 組配對＋v0.16.1 Howard 逐題授權 990 題＋v0.16.2 聽力 182 題＋Phase 5.1 D2 整級授權 16,531 題) 都沒有暫不出題字義，雜湊未變
        auth = {x['questionId']: x['sha256'] for a in RULES['authorized'] for x in a['questions']}
        byid = {q['questionId']: q for q in QS}
        self.assertEqual(sorted(auth), sorted(MATCH4 + STAGE1 + STAGE2 + D2))
        for qid, h in auth.items():
            self.assertEqual(L.question_hash(byid[qid]), h)

    def test_rare_sense_excluded_h1(self):
        bad = []
        for q in QS:
            if q['questionType'] in L.RARE_EXCLUDED_DERIVED:
                s = CIX['senses'][q['senseId']][1]
                if s.get('isRareSense') and s.get('rareSenseStatus') == 'confirmed':
                    bad.append(q['questionId'])
        self.assertEqual(bad, [])
        # 熟字僻義教材及 Authored 熟字僻義題保留
        rare = [sid for sid, (e, s) in CIX['senses'].items() if s.get('isRareSense') and s.get('rareSenseStatus') == 'confirmed' and L.is_approved(s)]
        self.assertGreater(len(rare), 0)
        rs = [q for p in glob.glob(str(ROOT / 'content' / 'questions' / 'L*' / '*.json')) for q in L.load_json(p)['questions'] if q['questionType'] == 'rare-sense' and L.is_approved(q)]
        self.assertGreater(len(rs), 700)

    def test_candidate_counts(self):
        c = Counter(q['questionType'] for q in QS)
        # Phase 5.1b 引擎 1.3.0 (D1 Pilot 共同規則修正) 後：54,667 → 54,572 (只移除 95 題、不新增；配對 853 不變)
        # Phase 5.1b Final (D1 完整複審後)：54,572 → 54,531 (Howard 同意現階段暫不開放 39 題＋calm／cool 拼字及填空 2 題；不新增)
        # Phase 5.1 D2 Remediation (引擎 1.4.0；ChatGPT D2 FINAL＋延伸審查的共同規則)：54,531 → 54,402
        # (中翻英 −35、拼字 −48、例句填空 −46，只移除、不新增；英翻中、聽力、詞性辨識、配對逐題不變；每一題移除原因記錄在略過紀錄)
        # Phase 5.1 D2 Remediation A (引擎 1.5.0；中翻英、拼字 1.4.0)：54,402 → 54,397 (D-20：Howard 核准五題拼字暫緩，只移除、不新增；
        # 其他題型逐題不變 (D-20 競爭字對例句填空以 deferredFor 暫緩、D4 母體不變)；移除原因記錄在 content/review/phase5-1-d2/D2_D20_SUSPENSION.json)
        # Phase 5.1 D2 Remediation B (引擎 1.6.0；中翻英、拼字 1.5.0；Howard 2026-12-16 18:46 台北核准)：54,397 → 54,372
        # (中翻英 −12、拼字 −13：Howard 核准逐題暫緩 24 題＋perfect 中翻英同類誘答不足自動停出；只移除、不新增；其他題型逐題不變)
        # Phase 5.1 D2 Final Targeted Closure (Howard 2026-12-16 22:59 台北核准；規則不改版)：54,372 → 54,371
        # (拼字 −1：miniature 逐題暫緩；some、rather 中翻英只改誘答不增減；其他題型逐題不變)
        # Phase 5.1 D2 Main Sync (Howard 2026-12-17 04:58 台北核准 overturn 拼字逐題暫緩；規則不改版)：54,371 → 54,370 (拼字 −1；其他題型逐題不變)
        # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：combine 列入同形異音字 → 54,370 → 54,368 (聽音辨義、聽音拼字各 −1；excellent 只換誘答；其他題型逐題不變)
        self.assertEqual(len(QS), 54368)
        self.assertEqual(c, Counter({'meaning-choice': 8943, 'word-choice': 8919, 'spelling': 8011, 'cloze-typing': 8355, 'listening': 3271,
                                     'listen-spell': 7834, 'pos-choice': 8182, 'matching': 853}))

    def test_validator_rejects_held_derived(self):
        q = json.loads(json.dumps(next(x for x in QS if x['questionType'] == 'spelling')))
        held = sorted(HOLDS)[0]
        q['senseId'] = held
        iss = L.Issues()
        L.validate_questions({'format': 'vocab6000-lab/questions', 'batchId': 'QB-L1-901', 'level': q['officialLevel'], 'questions': [q]}, CIX, RULES, iss)
        self.assertIn('assessment-hold-derived', {e['code'] for e in iss.errors})

    def test_blocker(self):
        blk = L.derived_policy_blocker(ROOT / 'content', RULES, CIX)
        held = sorted(HOLDS)[0]
        m = json.loads(json.dumps(next(q for q in QS if q['questionId'] == MATCH4[0])))
        self.assertIsNone(blk(m))
        m['pairs'][3]['senseId'] = held           # 第 4 組字義為暫不出題 → 整題阻擋
        self.assertTrue(blk(m).startswith('assessment-hold:'))
        rare = next(sid for sid, (e, s) in CIX['senses'].items() if s.get('isRareSense') and s.get('rareSenseStatus') == 'confirmed' and sid not in HOLDS)
        self.assertEqual(blk({'source': 'derived', 'questionType': 'cloze-typing', 'senseId': rare}), 'rare-sense-excluded-h1')
        self.assertIsNone(blk({'source': 'derived', 'questionType': 'meaning-choice', 'senseId': rare}))   # 英翻中原本規則已排除，閘門不重複判定
        self.assertIsNone(blk({'source': 'authored', 'questionType': 'rare-sense', 'senseId': rare}))      # Authored 不受影響


class TypedAnswerTests(unittest.TestCase):
    """G0-2：answerVariants、acceptedAnswers、評分一致"""

    def test_variants_consistent(self):
        n = Counter()
        for q in QS:
            if q['questionType'] not in TYPED:
                self.assertNotIn('answerVariants', q)
                continue
            for v in q.get('answerVariants') or []:
                letters = len(re.sub(r'[^A-Za-z]', '', v['text']))
                same = v['text'][0].lower() == q['hint']['firstLetter'].lower() and letters == q['hint']['letterCount']
                self.assertEqual(v['accepted'], same, (q['questionId'], v))
                self.assertEqual(v['text'] in q['acceptedAnswers'], v['accepted'], q['questionId'])
                if v['accepted']:
                    self.assertNotIn('只接受', v['reasonZh'])
                else:
                    self.assertTrue(re.search(r'與(字母數|首字母)提示', v['reasonZh']), v['reasonZh'])
                n[(q['questionType'], v['accepted'])] += 1
        self.assertGreater(n[('spelling', True)], 0)
        self.assertGreater(n[('listen-spell', False)], 0)

    def test_same_letter_count_variants_now_accepted(self):
        """Phase 5.0 A-02：16 組 SP／LS 說明寫「字母數提示為 N，只接受…」；字母數相同的變體 (centre、cosy…) 現在接受並評分一致"""
        byid = {q['questionId']: q for q in QS}
        q = byid['Q-CEEC108-L2-0135-S001-LSD01']
        self.assertEqual(q['acceptedAnswers'], ['centimeter', 'centimetre'])
        js = ("import { checkTyped } from './js/quiz/answer.js';"
              "const q = JSON.parse(process.argv[1]);"
              "console.log(JSON.stringify(['centimetre','centimeter','Centimetre','centimetres'].map(x => { const r = checkTyped(x, q.acceptedAnswers, { variants: q.answerVariants, allowVariants: false }); return [r.correct, r.verdict]; })));")
        r = run('node', '--input-type=module', '-e', js, json.dumps(q))
        self.assertEqual(r.returncode, 0, r.stderr)
        got = json.loads(r.stdout.strip().splitlines()[-1])
        self.assertEqual([g[0] for g in got], [True, True, True, False])
        for q in QS:
            if q['questionType'] in TYPED:
                self.assertNotRegex(q.get('explanation', ''), r'只接受')

    def test_rejected_variant_graded_by_spec(self):
        q = next(q for q in QS if q['questionType'] == 'spelling' and any(not v['accepted'] for v in q.get('answerVariants') or []))
        v = next(v for v in q['answerVariants'] if not v['accepted'])
        js = ("import { grade } from './js/quiz/scoring.js';"
              "const q = JSON.parse(process.argv[1]);"
              "const g = grade({ ...q, type: q.questionType }, { value: process.argv[2] }, { allowVariants: true });"
              "console.log(JSON.stringify([g.correct, g.verdict]));")
        r = run('node', '--input-type=module', '-e', js, json.dumps(q), v['text'])
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout.strip().splitlines()[-1]), [False, 'variant-rejected'])

    def test_sprung_decision_kept(self):
        """spring S004／S005 為熟字僻義，H-1 第一階段不產生；Howard 決定保留 (開放後的組題結果在 HoldOverridesAuthorizationTests 驗證)"""
        byid = {q['questionId']: q for q in QS}
        dec = {v['questionId'] for v in L.load_json(ROOT / 'content' / 'derived-answer-variants.json')['variants']}
        for qid in ('Q-CEEC108-L1-0819-S004-CTD01', 'Q-CEEC108-L1-0819-S005-CTD01'):
            self.assertNotIn(qid, byid)
            self.assertIn(qid, dec)


class ExplanationOrderTests(unittest.TestCase):
    """解析「其他選項」與實際選項對應 (不依順序)"""

    def test_mc_li_explanations(self):
        n = 0
        for q in QS:
            if q['questionType'] not in ('meaning-choice', 'listening'):
                continue
            self.assertEqual(q['ruleVersion'], '1.3.0')     # Phase 5.1b：1.3.0 沿用 1.2.0 的逐項解析
            self.assertNotIn('其他選項依序是', q['explanation'])
            for o in q['options']:
                if o['text'] == q['correctAnswer']:
                    continue
                e, s = CIX['senses'][o['senseId']]
                form = CIX['forms'][s['formId']][1]['text'] if s.get('formId') in CIX['forms'] else None
                self.assertIn(f"「{o['text']}」是 ", q['explanation'], q['questionId'])
                if form:
                    self.assertIn(f"「{o['text']}」是 {form}(", q['explanation'], q['questionId'])
                n += 1
        self.assertGreater(n, 30000)

    def test_no_order_dependent_wording_anywhere(self):
        for q in QS:
            self.assertNotIn('選項依序', q.get('explanation', ''), q['questionId'])


class TypePolicyTests(unittest.TestCase):
    """G0-4 題型開放策略 (H-2)"""

    def test_policy_file(self):
        pol = L.load_type_policy(ROOT / 'content')
        for t in ('word-choice', 'spelling', 'cloze-typing', 'listening', 'listen-spell', 'pos-choice', 'meaning-choice'):
            self.assertEqual(pol[t], {'custom': True, 'mixed': False, 'plan': False}, t)
        for t in ('cloze-choice', 'polysemy', 'rare-sense', 'preposition', 'gsat-mock'):
            self.assertEqual(pol[t], {'custom': True, 'mixed': True, 'plan': True}, t)
        # G0-R05：新增配對題只在自選題型；原已授權 4 題沿用全部情境
        self.assertEqual(pol['matching'], {'custom': True, 'mixed': False, 'plan': False, 'allContextsQuestionIds': sorted(MATCH4)})
        idx = L.load_json(ROOT / 'data' / 'quiz' / 'index.json')
        self.assertEqual(idx['typePolicy'], pol)

    def test_policy_missing_or_invalid_refused(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-p5pol-'))
        try:
            with self.assertRaises(SystemExit):
                L.load_type_policy(tmp)
            d = L.load_json(ROOT / 'content' / 'quiz-type-policy.json')
            del d['types']['spelling']['mixed']
            (tmp / 'quiz-type-policy.json').write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
            with self.assertRaises(SystemExit):
                L.load_type_policy(tmp)
            # 沿用全部情境的題目清單只能用於配對題
            d = L.load_json(ROOT / 'content' / 'quiz-type-policy.json')
            d['types']['spelling']['allContextsQuestionIds'] = ['Q-CEEC108-L1-0002-S001-SPD01']
            (tmp / 'quiz-type-policy.json').write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
            with self.assertRaises(SystemExit):
                L.load_type_policy(tmp)
        finally:
            shutil.rmtree(tmp)


class SamplingTests(unittest.TestCase):
    """G0-5 抽樣：固定種子可重現、分層、風險旗標比例、D2～D5 不重複抽 Pilot"""

    @classmethod
    def setUpClass(cls):
        cls.ctx = P.Ctx(ROOT / 'content')

    def test_reproducible(self):
        # Phase 5.1 D2 正式授權後 D2 待審母體為 0 (16,531 題已整級授權，抽樣結果由 D2 審查紀錄的母體鎖定保存，test_phase51_d2_auth 另測)；
        # 改以仍待審的 D3、D4 驗證固定種子可重現
        self.assertEqual(P.plan_batch(self.ctx, 'D2', 'seed-A')[0], [])
        for b in ('D3', 'D4'):
            s1, st1 = P.plan_batch(self.ctx, b, 'seed-A')
            s2, st2 = P.plan_batch(self.ctx, b, 'seed-A')
            self.assertEqual(s1, s2)
            self.assertEqual(st1, st2)
            s3, _ = P.plan_batch(self.ctx, b, 'seed-B')
            self.assertNotEqual(s1, s3)

    def test_strata_sizes_and_flags(self):
        for b in ('D2', 'D3', 'D4', 'D5'):
            sample, stats = P.plan_batch(self.ctx, b, P.DEFAULT_SEED)
            self.assertEqual(len(sample), len(set(sample)))
            rate = P.BATCHES[b]['rate']
            for s in stats:
                base = min(s['population'], max(math.ceil(rate * s['population']), min(20, s['population'])))
                self.assertEqual(s['baseSample'], base)
                self.assertGreaterEqual(s['sample'], base)
                for f, pop_f in s['flagsInPopulation'].items():
                    self.assertGreaterEqual(s['flagsInSample'].get(f, 0), math.ceil(pop_f * base / s['population']), (b, s['level'], s['code'], f))

    def test_batches_partition(self):
        pops = {b: set(P.population(self.ctx, b)) for b in P.BATCHES}
        d1 = pops.pop('D1')
        self.assertTrue(set(MATCH4) <= d1)
        allp = set()
        for b, s in pops.items():
            self.assertFalse(s & d1, f'{b} 與 D1 重複')
            self.assertFalse(s & allp)
            allp |= s
        # Phase 5.1 D2 正式授權後，D2 的 16,531 題已整級授權 (不再屬於待審母體)，另列為一組，與各批次不重疊
        d2auth = set(D2)
        self.assertFalse(d2auth & (allp | d1))
        self.assertEqual(len(allp) + len(d1) + len(d2auth), len(QS))
        for qid in d1:
            self.assertTrue(self.ctx.pilot_related(self.ctx.questions[qid]))


class ReviewPackFlowTests(unittest.TestCase):
    """G0-5 匯出→回填→Howard 核准→逐題授權；內容改變使舊審查失效；D1 不可整級授權"""

    def test_flow(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-p5pack-'))
        try:
            shutil.copytree(ROOT / 'content', tmp / 'content')
            pre_stage1_authorization(tmp / 'content')
            C = str(tmp / 'content')
            r = run('node', 'tools/build_derived.mjs', '--content', C, '--out', str(tmp / 'scratch-derived'), '--skipped', str(tmp / 'skipped.json'))
            self.assertEqual(r.returncode, 0, r.stderr)
            pack = tmp / 'pack'
            r = run(sys.executable, 'tools/derived_review_pack.py', '--content', C, 'export', '--batch', 'D1', '--out', str(pack), '--skipped', str(tmp / 'skipped.json'), '--no-xlsx')
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            m = L.load_json(pack / 'D1_manifest.json')
            self.assertEqual(m['counts']['byStatus'].get('authorized-existing'), 4)
            self.assertEqual(m['counts']['schemaFailed'], 0)
            # 重新匯出 → 候選題集合雜湊相同 (可重現)
            r = run(sys.executable, 'tools/derived_review_pack.py', '--content', C, 'export', '--batch', 'D1', '--out', str(tmp / 'pack2'), '--no-xlsx')
            self.assertEqual(L.load_json(tmp / 'pack2' / 'D1_manifest.json')['candidateSetSha256'], m['candidateSetSha256'])
            cands = L.load_json(pack / 'D1_candidates.json')['candidates']
            mats = {x['id'] for x in L.load_json(pack / 'D1_materials.json')['materials']}
            for c in cands:
                for d in c['question']['dependsOn']:
                    self.assertIn(d['id'], mats)
            pend = [c for c in cands if c['status'] == 'pending-review']
            a_, b_, c_, d_ = (pend[i]['questionId'] for i in range(4))
            shas = {c['questionId']: c['sha256'] for c in cands}
            rows = [{'questionId': a_, 'sha256': shas[a_], 'decision': 'pass', 'severity': 'none'},
                    {'questionId': b_, 'sha256': shas[b_], 'decision': 'pass', 'severity': 'minor', 'reasonZh': '標點'},
                    {'questionId': c_, 'sha256': shas[c_], 'decision': 'reject', 'severity': 'severe', 'reasonZh': '測試退回'},
                    {'questionId': d_, 'sha256': shas[d_], 'decision': 'pass', 'severity': 'none'}]
            rv = tmp / 'review.csv'
            with open(rv, 'w', encoding='utf-8', newline='') as f:
                w = csv.DictWriter(f, fieldnames=P.TEMPLATE_COLS)
                w.writeheader()
                w.writerows(rows)
            rec = tmp / 'record.json'
            r = run(sys.executable, 'tools/derived_review_pack.py', '--content', C, 'backfill', '--pack', str(pack), '--review', str(rv), '--out', str(rec))
            self.assertNotEqual(r.returncode, 0, '未全部回填需 --allow-partial')
            # 判定值錯誤 → 拒絕
            bad = tmp / 'bad.csv'
            bad.write_text(rv.read_text(encoding='utf-8').replace(',reject,', ',maybe,'), encoding='utf-8')
            r = run(sys.executable, 'tools/derived_review_pack.py', '--content', C, 'backfill', '--pack', str(pack), '--review', str(bad), '--out', str(rec), '--allow-partial')
            self.assertNotEqual(r.returncode, 0)
            self.assertFalse(rec.exists())
            # 內容改變：d_ 審查後題目被修改 → stale
            for p in (tmp / 'content' / 'derived').glob('L*/*.json'):
                d = L.load_json(p)
                hit = [q for q in d['questions'] if q['questionId'] == d_]
                if hit:
                    hit[0]['explanation'] += '。'
                    p.write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
            r = run(sys.executable, 'tools/derived_review_pack.py', '--content', C, 'backfill', '--pack', str(pack), '--review', str(rv), '--out', str(rec), '--allow-partial')
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            R = L.load_json(rec)
            items = {i['questionId']: i for i in R['items']}
            self.assertTrue(items[d_]['stale'])
            self.assertTrue(items[a_]['schemaValidated'])
            self.assertIsNone(items[a_]['howardDecision'])
            self.assertEqual(R['proposals']['excludeCandidates'][0]['questionId'], c_)
            # 尚未經 Howard 核准 → 授權拒絕
            auth = [sys.executable, 'tools/authorize_rules.py', '--content', C, '--by', 'Howard Chang']
            r = run(*auth, '--questions', a_, '--review-record', str(rec))
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('Howard 尚未核准', r.stdout + r.stderr)
            r = run(*auth, '--questions', a_)
            self.assertNotEqual(r.returncode, 0, '沒有審查紀錄不可授權')
            # 只有 Howard 可核准；退回題、失效題不可核准；D1 不可核准整級單位
            pk = [sys.executable, 'tools/derived_review_pack.py', '--content', C, 'approve', '--record', str(rec)]
            self.assertNotEqual(run(*pk, '--by', 'ChatGPT', '--questions', a_).returncode, 0)
            self.assertNotEqual(run(*pk, '--by', 'Howard Chang', '--questions', c_).returncode, 0)
            self.assertNotEqual(run(*pk, '--by', 'Howard Chang', '--questions', d_).returncode, 0)
            self.assertNotEqual(run(*pk, '--by', 'Howard Chang', '--units', f"L{items[a_]['level']}:{items[a_]['ruleId']}").returncode, 0)
            r = run(*pk, '--by', 'Howard Chang', '--questions', a_, b_)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            # 手動修改紀錄 → 雜湊不符拒絕
            forged = tmp / 'forged.json'
            F = L.load_json(rec)
            for i in F['items']:
                if i['questionId'] == c_:
                    i['aiReview']['decision'] = 'pass'
                    i['howardDecision'] = {'decision': 'approved', 'decidedBy': 'Howard Chang'}
            forged.write_text(json.dumps(F, ensure_ascii=False), encoding='utf-8')
            r = run(*auth, '--questions', c_, '--review-record', str(forged))
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('雜湊不符', r.stdout + r.stderr)
            # D1 紀錄不可整級授權
            q = next(c['question'] for c in cands if c['questionId'] == a_)
            r = run(*auth, '--levels', str(q['officialLevel']), '--rules', q['ruleId'], '--review-record', str(rec))
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('只能逐題授權', r.stdout + r.stderr)
            # 逐題授權 a_、b_ (三種狀態皆成立、雜湊相同)
            r = run(*auth, '--questions', a_, b_, '--review-record', str(rec))
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            rules = L.load_json(tmp / 'content' / 'quiz-rules.json')
            ids = {x['questionId'] for a in rules['authorized'] for x in a.get('questions') or []}
            self.assertEqual(ids, set(MATCH4) | {a_, b_})
            r = run(sys.executable, 'tools/derived_review_pack.py', '--content', C, 'verify', '--record', str(rec))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn('可授權 2 題', r.stdout)
        finally:
            shutil.rmtree(tmp)


class HoldOverridesAuthorizationTests(unittest.TestCase):
    """G0-1：字義列入暫不出題後，已授權題目及授權工具一律排除；建置記錄 blockedByPolicy"""

    def test_hold_injection(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-p5hold-'))
        try:
            shutil.copytree(ROOT / 'content', tmp / 'content')
            pre_stage1_authorization(tmp / 'content')
            byid = {q['questionId']: q for q in QS}
            m = byid[MATCH4[0]]
            target = m['pairs'][2]['senseId']
            sp = next(q for q in QS if q['questionType'] == 'spelling' and q['senseId'] not in HOLDS)
            hp = tmp / 'content' / 'review' / 'assessment_holds_index.json'
            h = L.load_json(hp)
            h['senses'] += [{'senseId': target, 'status': 'held', 'reasonZh': '測試'}, {'senseId': sp['senseId'], 'status': 'held', 'reasonZh': '測試'}]
            h['count'] = len(h['senses'])
            hp.write_text(json.dumps(h, ensure_ascii=False), encoding='utf-8')
            rp = tmp / 'content' / 'quiz-rules.json'
            rd = L.load_json(rp)
            rd['authorizationPolicy']['requireReviewRecord'] = False      # 只測資格閘門
            rp.write_text(json.dumps(rd, ensure_ascii=False), encoding='utf-8')
            r = run(sys.executable, 'tools/authorize_rules.py', '--content', str(tmp / 'content'), '--by', 'Howard Chang', '--questions', sp['questionId'])
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('暫不出題', r.stdout + r.stderr)
            r = run(sys.executable, 'tools/build_data.py', '--content', str(tmp / 'content'), '--out', str(tmp / 'data'), '--quiet')
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            man = L.load_json(tmp / 'data' / 'manifest.json')
            self.assertEqual(man['counts']['derivedQuestions'], 3)
            self.assertEqual(man['counts']['derivedBlockedByPolicy'], 1)
            got = {q['questionId'] for q in L.runtime_questions(tmp / 'data')}
            self.assertNotIn(MATCH4[0], got)
            # 重新組題：兩個字義都不再產生候選題，pins 不沿用。
            # 同時在暫存副本把熟字僻義改為 include (模擬日後開放)：Howard 的 sprung 決定仍套用
            rd = L.load_json(rp)
            rd['eligibilityPolicy']['rareSense'] = 'include'
            rp.write_text(json.dumps(rd, ensure_ascii=False), encoding='utf-8')
            out = tmp / 'derived2'
            r = run('node', 'tools/build_derived.mjs', '--content', str(tmp / 'content'), '--out', str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            regen = [q for p in out.rglob('*.json') for q in L.load_json(p)['questions']]
            self.assertFalse([q['questionId'] for q in regen if {target, sp['senseId']} & set(L.question_senses(q))])
            rb = {q['questionId']: q for q in regen}
            for qid in ('Q-CEEC108-L1-0819-S004-CTD01', 'Q-CEEC108-L1-0819-S005-CTD01'):
                self.assertEqual(rb[qid]['acceptedAnswers'], ['sprang', 'sprung'])
                self.assertEqual([(v['text'], v['accepted']) for v in rb[qid]['answerVariants']], [('sprung', True)])
            self.assertGreater(sum(1 for q in regen if q['questionType'] == 'cloze-typing'), 8401)     # 熟字僻義開放後多於目前候選數 (Phase 5.1b Final：8,401)
        finally:
            shutil.rmtree(tmp)


if __name__ == '__main__':
    unittest.main()
