"""
Phase 5.1 D2 — Formal Authorization & Post-Authorization Verification 回歸測試。
- Howard 2026-12-17 06:22:30 (台北) 正式核准 PR #33 HEAD ee65d3e 的 D2 12 個單位 (L1～L6 R-word-choice、R-spelling)：
  鎖定候選母體 16,531 題、正式審查樣本 852 題 (ChatGPT RB6 Independent Final Acceptance 12/12 建議核准)。
- 依既有工具契約：tools/derived_review_pack.py approve (只核准 12 個「級別×規則」單位) → tools/authorize_rules.py --levels／--rules
  --review-record (整級授權，verify_level_unit 重新核對母體鎖定、抽樣、門檻)。
- 852 題正式樣本經 ChatGPT 逐題審查；母體其餘 15,679 題是整級 (單位) 授權，沒有逐題人工審查，紀錄分開。
- 既有 1,176 題授權 (含聽力 182 題) 及 derived-pinned 逐筆不變；D1／D3／D4／D5 沒有新增授權；暫緩、排除題不進學生端。
先在授權前 (ee65d3e) 執行確認失敗 (RED)，授權後轉綠 (GREEN)。fixture：tests/phase5/fixtures/d2auth_expected.json
(由授權前狀態及 RB6 回填紀錄 recordSha256 725422… 產生)。
python3 -m unittest tests.phase5.test_phase51_d2_auth   (由 .github/workflows/e2e.yml phase5 工作以 discover 執行)
負向守門測試只在暫存副本執行，不寫入 repo。
"""
import hashlib
import json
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

FX = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2auth_expected.json')
FE = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd345_expected.json')   # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18)：combine 聽力 2 題移除、excellent 聽音辨義 1 題換誘答
D2DIR = ROOT / 'content' / 'review' / 'phase5-1-d2'
HA_PATH = D2DIR / 'HOWARD_D2_AUTHORIZATION.json'
REC_PATH = D2DIR / 'D2_RB6_review_record.json'
HOWARD = 'Howard Chang'
APPROVED_AT = '2026-12-17T06:22:30+08:00'
UNITS = [f'L{n}:{r}' for n in range(1, 7) for r in ('R-word-choice', 'R-spelling')]
OVERTURN = 'Q-CEEC108-L5-0599-S001-SPD01'
MINIATURE = 'Q-CEEC108-L5-0539-S001-SPD01'


def canon(x):
    return hashlib.sha256(json.dumps(x, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()


def list_sha(items):
    rows = sorted((x['questionId'], x['sha256']) for x in items)
    return hashlib.sha256('\n'.join(f'{i}\t{h}' for i, h in rows).encode('utf-8')).hexdigest()


def load(p):
    return L.load_json(p) if Path(p).exists() else None


def rules():
    return L.load_json(ROOT / 'content' / 'quiz-rules.json')


def d2_grants(doc=None):
    return [a for a in (doc or rules())['authorized'] if (a.get('levelGrant') or {}).get('batch') == 'D2']


def base_authorized(doc=None):
    """授權前 (ee65d3e) 的授權項目：本次只新增 D2 整級授權項目，其他項目逐筆不變。"""
    return [a for a in (doc or rules())['authorized'] if not a.get('levelGrant')]


def base_record(rec):
    """授權前的 RB6 回填紀錄：把 12 個單位的 Howard 決定還原為空白 (approve 只寫入單位決定)。"""
    r = json.loads(json.dumps(rec))
    for u in r['units']:
        u['howardDecision'] = None
    r['recordSha256'] = P.record_sha(r)
    return r


class HowardDecisionRecord(unittest.TestCase):
    def test_howard_authorization_file(self):
        """HOWARD_D2_AUTHORIZATION.json：Howard 06:22:30 核准、12 單位、16,531 題清單 (questionId＋sha256) 雜湊重算一致"""
        ha = load(HA_PATH)
        self.assertIsNotNone(ha, '尚未建立 Howard D2 授權紀錄')
        self.assertEqual(ha['format'], 'vocab6000-lab/howard-authorization')
        self.assertEqual((ha['approvedBy'], ha['approvedAt']), (HOWARD, APPROVED_AT))
        self.assertEqual(ha['authorizationMode'], 'level-grant')
        self.assertEqual(ha['count'], FX['authorizationCount'])
        self.assertEqual(ha['count'], 16531)
        self.assertEqual(len({x['questionId'] for x in ha['questions']}), 16531)
        self.assertEqual(list_sha(ha['questions']), ha['approvalListSha256'])
        self.assertEqual(ha['approvalListSha256'], FX['approvalListSha256'])
        self.assertEqual((ha['baseHead'], ha['mainBase']), (FX['base'], FX['main']))
        self.assertEqual((ha['candidateSetSha256'], ha['populationLockSha256'], ha['baseRecordSha256']),
                         (FX['candidateSetSha256'], FX['populationLockSha256'], FX['baseRecordSha256']))
        self.assertEqual(sorted(u['unit'] for u in ha['levelGrants']), sorted(UNITS))
        for u, f in zip(sorted(ha['levelGrants'], key=lambda x: x['unit']), sorted(FX['units'], key=lambda x: x['unit'])):
            for k in ('level', 'ruleId', 'ruleVersion', 'batch', 'populationCount', 'populationSha256', 'requiredSample', 'sampleSha256'):
                self.assertEqual(u[k], f[k], (u['unit'], k))
        # 852 題正式樣本審查與 16,531 題母體單位授權分開記錄 (不宣稱全部母體逐題人工審查)
        rc = ha['reviewCoverage']
        self.assertEqual((rc['formalSampleReviewedByChatGPT'], rc['populationAuthorizedByUnit'], rc['notIndividuallyHumanReviewed']), (852, 16531, 15679))
        self.assertEqual(ha['reviewRecord'], 'content/review/phase5-1-d2/D2_RB6_review_record.json')

    def test_review_record_only_unit_decisions(self):
        """正式審查紀錄＝RB6 回填紀錄 (725422…) 只加上 12 個單位的 Howard 核准；852 題逐題 Howard 決定維持空白"""
        rec = load(REC_PATH)
        self.assertIsNotNone(rec, '尚未建立 D2 正式審查紀錄')
        L.load_review_record(REC_PATH)                       # 紀錄雜湊正確 (由工具產生)
        self.assertEqual(base_record(rec)['recordSha256'], FX['baseRecordSha256'])
        self.assertEqual(load(HA_PATH)['reviewRecordSha256'], rec['recordSha256'])
        self.assertEqual(sorted(f"L{u['level']}:{u['ruleId']}" for u in rec['units']), sorted(UNITS))
        for u in rec['units']:
            hd = u['howardDecision']
            self.assertEqual((hd['decision'], hd['decidedBy']), ('approved', HOWARD))
            self.assertIn('06:22:30', hd['noteZh'])
            self.assertTrue(u['gatePassed'] and u['levelEligible'])
        self.assertTrue(all(i['howardDecision'] is None for i in rec['items']))
        self.assertEqual(Counter(i['aiReview']['decision'] for i in rec['items']), Counter({'pass': 852}))
        self.assertEqual(Counter(i['aiReview']['severity'] for i in rec['items']), Counter({'none': 825, 'minor': 27}))
        self.assertFalse(rec['partial'] or rec['missing'] or [i for i in rec['items'] if i['stale'] or not i['schemaValidated']])


class AuthorizationScope(unittest.TestCase):
    def test_existing_authorizations_unchanged(self):
        """既有 49 筆授權項目 (1,176 題：原 4 題配對、第一階段 990 題、聽力 182 題) 逐筆不變；沒有既有整級授權被改寫"""
        base = base_authorized()
        self.assertEqual(len(base), FX['baseAuthorized']['entries'])
        self.assertEqual(sum(len(a['questions']) for a in base), 1176)
        self.assertEqual(canon(sorted(base, key=lambda a: json.dumps(a, sort_keys=True, ensure_ascii=False))), FX['baseAuthorized']['canonSha256'])

    def test_twelve_level_grants_exactly_locked_population(self):
        """D2 整級授權 12 筆：每筆＝鎖定母體 (questionId＋sha256 完全相同)，levelGrant 記錄批次、種子、紀錄雜湊、母體雜湊"""
        rec = load(REC_PATH)
        self.assertIsNotNone(rec)
        g = d2_grants()
        self.assertEqual([f"L{a['level']}:{a['ruleId']}" for a in sorted(g, key=lambda a: (a['level'], a['ruleId'] != 'R-word-choice'))], UNITS)
        self.assertEqual(len(rules()['authorized']), FX['baseAuthorized']['entries'] + 12)
        for a in g:
            u = next(x for x in rec['units'] if x['level'] == a['level'] and x['ruleId'] == a['ruleId'])
            lk = u['populationLock']
            self.assertEqual((a['version'], a['authorizedBy']), ('1.5.0', HOWARD))
            lg = a['levelGrant']
            self.assertEqual((lg['batch'], lg['seed'], lg['recordSha256'], lg['populationSha256']), ('D2', '20261215-phase5-1a', rec['recordSha256'], lk['populationSha256']))
            self.assertEqual((lg['population'], lg['requiredSample'], lg['reviewed'], lg['passedInSample'], lg['authorized']),
                             (lk['populationCount'], lk['requiredSample'], lk['requiredSample'], lk['requiredSample'], lk['populationCount']))
            self.assertEqual(lg['skipped'], {})
            self.assertEqual({x['questionId']: x['sha256'] for x in a['questions']}, lk['population'])
        got = {x['questionId']: x['sha256'] for a in g for x in a['questions']}
        self.assertEqual(len(got), 16531)
        self.assertEqual({x['questionId']: x['sha256'] for x in load(HA_PATH)['questions']}, got)
        self.assertEqual(Counter(f"L{a['level']}:{a['ruleId'][2:]}" for a in g for _ in a['questions']), Counter(FX['byLevelType']))

    def test_no_other_batch_authorized(self):
        """D1／D3／D4／D5 沒有新增任何授權；新增授權只在 D2 母體；暫緩 (90 筆含 overturn、miniature) 及排除題沒有授權"""
        ctx = P.Ctx(ROOT / 'content')
        new = {x['questionId'] for a in d2_grants() for x in a['questions']}
        self.assertEqual(len(new), 16531)
        rec = load(REC_PATH)
        self.assertEqual(new, {q for u in rec['units'] for q in u['populationLock']['population']})
        self.assertEqual(P.population(ctx, 'D2'), [])                      # D2 待審母體全部授權 (沒有遺漏、沒有超出)
        self.assertEqual({ctx.questions[q]['questionType'] for q in new}, {'word-choice', 'spelling'})
        self.assertFalse([q for q in new if ctx.pilot_related(ctx.questions[q])])
        for b in ('D1', 'D3', 'D4', 'D5'):                                  # 其他批次的待審母體與授權前相同 (沒有任何題目被授權)
            pop = P.population(ctx, b)
            if b == 'D5':   # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：combine 聽力 2 題不再產生 (不是授權)；補回後與授權前相同
                self.assertFalse(set(FE['removed']) & set(pop))
                pop = sorted(pop + list(FE['removed']))
            self.assertEqual((len(pop), canon(pop)), tuple(FX['otherBatchPopulations'][b]), b)
            self.assertFalse(new & set(pop), b)
        holds = L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']
        self.assertEqual(len(holds), FX['holds']['count'])
        self.assertEqual(canon([h['questionId'] for h in holds]), FX['holds']['idsSha256'])
        auth = {x['questionId'] for a in rules()['authorized'] for x in a['questions']}
        self.assertFalse(auth & {h['questionId'] for h in holds})
        self.assertFalse(auth & {OVERTURN, MINIATURE})
        self.assertFalse(auth & {x['questionId'] for x in rules().get('exclusions') or []})

    def test_pinned_existing_unchanged_and_new_bodies_match(self):
        """derived-pinned：既有 1,176 題逐筆不變；新增 16,531 題＝目前候選題內容 (雜湊＝授權清單)"""
        pins = L.load_json(ROOT / 'content' / 'derived-pinned.json')['questions']
        self.assertEqual(len(pins), FX['expected']['derived'])
        new = {x['questionId']: x['sha256'] for a in d2_grants() for x in a['questions']}
        base = [q for q in pins if q['questionId'] not in new]
        self.assertEqual(len(base), FX['basePinned']['count'])
        self.assertEqual(canon(base), FX['basePinned']['canonSha256'])
        self.assertTrue(all(L.question_hash(q) == new[q['questionId']] for q in pins if q['questionId'] in new))
        self.assertEqual(len([q for q in pins if q['questionId'] in new]), 16531)

    def test_type_policy_unchanged(self):
        """中翻英、拼字只在自選題型 (H-2)；混合測驗、學習計畫不因授權改變"""
        pol = L.load_json(ROOT / 'content' / 'quiz-type-policy.json')['types']
        for t in ('word-choice', 'spelling'):
            self.assertEqual(pol[t], {'custom': True, 'mixed': False, 'plan': False})


class StudentSide(unittest.TestCase):
    def test_counts(self):
        """學生端：Authored 10,990＋Derived 17,707＝28,697 (由正式產出及唯一 ID 計算)"""
        m = L.load_json(ROOT / 'data' / 'manifest.json')['counts']
        self.assertEqual((m['approvedQuestions'], m['derivedQuestions']), (FX['expected']['authored'], FX['expected']['derived']))
        self.assertEqual(m['approvedQuestions'] + m['derivedQuestions'], FX['expected']['studentSide'])
        self.assertEqual(FX['expected']['studentSide'], 28697)
        rt = L.runtime_questions(ROOT / 'data')
        ids = [q['questionId'] for q in rt]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(len(ids), 28697)
        ix = L.load_json(ROOT / 'data' / 'quiz' / 'index.json')
        self.assertEqual(len(ix['fingerprints']), 17707)

    def test_runtime_derived_equals_authorized(self):
        """學生端 Derived 題目 ID＝授權清單 (指紋 17,707 另見 test_counts)；暫緩、排除、未授權候選題都不在學生端"""
        rq = L.runtime_questions(ROOT / 'data')
        self.assertEqual(Counter(q.get('origin') for q in rq), Counter({'authored': 10990, 'derived': 17707}))
        rt = {q['questionId'] for q in rq if q.get('origin') == 'derived'}
        auth = {x['questionId'] for a in rules()['authorized'] for x in a['questions']}
        self.assertEqual(rt, auth)
        new = {x['questionId']: x['sha256'] for a in d2_grants() for x in a['questions']}
        self.assertEqual(Counter(f"L{q['officialLevel']}:{q['questionType']}" for q in rq if q['questionId'] in new), Counter(FX['byLevelType']))
        holds = {h['questionId'] for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
        self.assertFalse(rt & holds)
        self.assertNotIn(OVERTURN, rt)
        self.assertNotIn(MINIATURE, rt)


class NegativeGuards(unittest.TestCase):
    """負向守門 (只在暫存副本)：未核准單位、暫緩題、錯誤 SHA、錯誤母體鎖定、D1 整級、非 Howard 核准都無法取得授權；
    以授權前狀態＋工具重新執行 12 單位授權，結果與正式授權相同 (可重現)。"""

    @classmethod
    def setUpClass(cls):
        cls.rec = load(REC_PATH)
        if cls.rec is None:
            raise unittest.SkipTest('尚未建立 D2 正式審查紀錄 (RED)')
        cls.tmp = Path(tempfile.mkdtemp(prefix='v6k-d2auth-'))
        cls.C = cls.tmp / 'content'
        shutil.copytree(ROOT / 'content', cls.C)
        rp = cls.C / 'quiz-rules.json'
        rd = L.load_json(rp)
        rd['authorized'] = base_authorized(rd)
        rp.write_text(json.dumps(rd, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        cls.base_rules = rp.read_text(encoding='utf-8')
        cls.base_rec = cls.tmp / 'base_record.json'
        cls.base_rec.write_text(json.dumps(base_record(cls.rec), ensure_ascii=False, indent=1) + '\n', encoding='utf-8')

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self):
        (self.C / 'quiz-rules.json').write_text(self.base_rules, encoding='utf-8')

    def run_tool(self, *args):
        return subprocess.run([sys.executable, *args], cwd=ROOT, capture_output=True, text=True)

    def record_copy(self, name, mutate=None, approve_units=None, by=HOWARD):
        p = self.tmp / name
        shutil.copy(self.base_rec, p)
        if mutate:
            r = L.load_json(p)
            mutate(r)
            p.write_text(json.dumps(r, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        if approve_units:
            r = self.run_tool('tools/derived_review_pack.py', '--content', str(self.C), 'approve', '--record', str(p), '--by', by, '--units', *approve_units, '--note', 'TEST')
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return p

    def authorize(self, rec, levels, rule_ids):
        return self.run_tool('tools/authorize_rules.py', '--by', HOWARD, '--content', str(self.C), '--levels', *map(str, levels),
                             '--rules', *rule_ids, '--review-record', str(rec))

    def assertRefused(self, r, text):
        self.assertNotEqual(r.returncode, 0, r.stdout)
        self.assertIn(text, r.stdout + r.stderr)
        self.assertEqual((self.C / 'quiz-rules.json').read_text(encoding='utf-8'), self.base_rules)   # 沒有寫入任何授權

    def test_reproducible_with_tools(self):
        """授權前狀態＋approve 12 單位＋authorize_rules 整級授權 → 與正式授權項目相同 (只差授權時間及附註)"""
        p = self.record_copy('ok.json', approve_units=UNITS)
        r = self.authorize(p, range(1, 7), ['R-word-choice', 'R-spelling'])
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        strip = lambda a: {k: v for k, v in a.items() if k not in ('authorizedAt', 'noteZh', 'levelGrant')} | {'levelGrant': {k: v for k, v in a['levelGrant'].items() if k != 'recordSha256'}}
        got = sorted((strip(a) for a in d2_grants(L.load_json(self.C / 'quiz-rules.json'))), key=lambda a: (a['level'], a['ruleId']))
        want = sorted((strip(a) for a in d2_grants()), key=lambda a: (a['level'], a['ruleId']))
        self.assertEqual(got, want)

    def test_unapproved_unit_refused(self):
        """Howard 未核准 (或核准其他單位) 的單位不可整級授權"""
        p = self.record_copy('one.json', approve_units=['L1:R-word-choice'])
        self.assertRefused(self.authorize(p, [1], ['R-spelling']), 'Howard 尚未在紀錄中核准此單位')
        self.assertRefused(self.authorize(self.base_rec, [2], ['R-word-choice']), 'Howard 尚未在紀錄中核准此單位')

    def test_unit_outside_d2_refused(self):
        """D2 紀錄不能授權其他題型 (例：中英選義屬 D1／D3 範圍)"""
        p = self.record_copy('ok2.json', approve_units=UNITS)
        self.assertRefused(self.authorize(p, [1], ['R-meaning-choice']), '不屬於 D2 批次題型')

    def test_rejected_decision_refused(self):
        p = self.record_copy('rej.json')
        r = self.run_tool('tools/derived_review_pack.py', '--content', str(self.C), 'approve', '--record', str(p), '--by', HOWARD, '--units', 'L3:R-spelling', '--decision', 'rejected')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertRefused(self.authorize(p, [3], ['R-spelling']), 'Howard 尚未在紀錄中核准此單位')

    def test_non_howard_approval_refused(self):
        p = self.tmp / 'gpt.json'
        shutil.copy(self.base_rec, p)
        r = self.run_tool('tools/derived_review_pack.py', '--content', str(self.C), 'approve', '--record', str(p), '--by', 'ChatGPT', '--units', 'L1:R-spelling')
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(p.read_bytes(), self.base_rec.read_bytes())

    def test_tampered_record_refused(self):
        """紀錄被手動修改 (雜湊不符) → 拒絕；偽造並重新封存的錯誤母體鎖定 → 拒絕"""
        p = self.record_copy('ok3.json', approve_units=UNITS)
        r = L.load_json(p)
        r['units'][0]['populationLock']['populationCount'] += 1
        bad = self.tmp / 'tampered.json'
        bad.write_text(json.dumps(r, ensure_ascii=False), encoding='utf-8')
        self.assertRefused(self.authorize(bad, [1], ['R-word-choice']), '紀錄雜湊不符')

        def wrong_lock(rec):
            u = next(x for x in rec['units'] if (x['level'], x['ruleId']) == (1, 'R-word-choice'))
            q = sorted(u['populationLock']['population'])[0]
            u['populationLock']['population'][q] = '0' * 64
        p2 = self.record_copy('lock.json', mutate=wrong_lock)
        r2 = L.load_json(p2)
        r2['recordSha256'] = P.record_sha(r2)
        p2.write_text(json.dumps(r2, ensure_ascii=False), encoding='utf-8')
        r3 = self.run_tool('tools/derived_review_pack.py', '--content', str(self.C), 'approve', '--record', str(p2), '--by', HOWARD, '--units', 'L1:R-word-choice', '--note', 'TEST')
        self.assertEqual(r3.returncode, 0, r3.stdout + r3.stderr)
        self.assertRefused(self.authorize(p2, [1], ['R-word-choice']), '母體鎖定內容與其雜湊不符')

    def test_changed_question_sha_refused(self):
        """母體中任一題內容改變 (SHA 不同) → 整級授權拒絕"""
        p = self.record_copy('ok4.json', approve_units=UNITS)
        unit = next(x for x in self.rec['units'] if (x['level'], x['ruleId']) == (4, 'R-spelling'))
        target = sorted(unit['populationLock']['population'])[0]
        f = next(x for x in sorted((self.C / 'derived' / 'L4').glob('*.json')) if f'"{target}"' in x.read_text(encoding='utf-8'))
        orig = f.read_text(encoding='utf-8')
        try:
            d = json.loads(orig)
            q = next(q for q in d['questions'] if q['questionId'] == target)
            q['explanation'] = (q.get('explanation') or '') + ' '
            f.write_text(json.dumps(d, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
            self.assertRefused(self.authorize(p, [4], ['R-spelling']), '題目內容雜湊已改變')
        finally:
            f.write_text(orig, encoding='utf-8')

    def test_held_questions_cannot_be_authorized(self):
        """暫緩題 (overturn、miniature) 不在候選題中，逐題授權直接拒絕；也不在任何鎖定母體"""
        p = self.record_copy('ok5.json', approve_units=UNITS)
        r = self.run_tool('tools/authorize_rules.py', '--by', HOWARD, '--content', str(self.C), '--questions', OVERTURN, '--review-record', str(p))
        self.assertRefused(r, '沒有這些題目')
        pop = {q for u in self.rec['units'] for q in u['populationLock']['population']}
        self.assertFalse(pop & {OVERTURN, MINIATURE})

    def test_d1_record_cannot_level_grant(self):
        """D1 紀錄只能逐題授權，不可整級授權"""
        d1 = ROOT / 'content' / 'review' / 'phase5-1b' / 'D1_STAGE2_review_record.json'
        self.assertRefused(self.authorize(d1, [1], ['R-spelling']), '只能逐題授權')


class BaselineLevelGrantGuard(unittest.TestCase):
    """基準保存檢查 (tools/phase5_baseline_check.py)：整級授權項目必須逐項對應 Howard 授權紀錄宣告的單位，否則失敗。"""

    def test_formal_records_and_grants_valid(self):
        import phase5_baseline_check as B
        allowed, info, problems = B.howard_authorizations()
        self.assertEqual(problems, [])
        self.assertEqual(len(allowed), 1172 + 16531)
        grants = B.declared_level_grants()
        self.assertEqual(sorted(grants), sorted((n, r, '1.5.0') for n in range(1, 7) for r in ('R-word-choice', 'R-spelling')))
        for a in d2_grants():
            self.assertEqual(B.level_grant_entry_problems(a, grants), [])

    def test_tampered_grants_detected(self):
        import phase5_baseline_check as B
        grants = B.declared_level_grants()
        a = d2_grants()[0]
        bad = json.loads(json.dumps(a)); bad['levelGrant']['batch'] = 'D1'
        self.assertTrue(B.level_grant_entry_problems(bad, grants))
        bad = json.loads(json.dumps(a)); bad['levelGrant']['recordSha256'] = '0' * 64
        self.assertTrue(B.level_grant_entry_problems(bad, grants))
        bad = json.loads(json.dumps(a)); bad['questions'][0]['sha256'] = '0' * 64
        self.assertTrue(B.level_grant_entry_problems(bad, grants))
        bad = json.loads(json.dumps(a)); bad['questions'].append({'questionId': OVERTURN, 'sha256': '0' * 64})
        self.assertTrue(B.level_grant_entry_problems(bad, grants))
        bad = json.loads(json.dumps(a)); bad['level'] = 1 if a['level'] != 1 else 2; bad['ruleId'] = 'R-meaning-choice'; bad['version'] = '1.3.0'
        self.assertTrue(B.level_grant_entry_problems(bad, grants))                 # 未宣告的單位
        bad = json.loads(json.dumps(a)); bad['authorizedBy'] = 'ChatGPT'
        self.assertTrue(B.level_grant_entry_problems(bad, grants))
        bad = json.loads(json.dumps(a)); bad['levelGrant']['populationSha256'] = '0' * 64
        self.assertTrue(B.level_grant_entry_problems(bad, grants))
        bad = json.loads(json.dumps(a)); del bad['levelGrant']
        self.assertTrue(B.level_grant_entry_problems(bad, grants))

    def test_tampered_howard_level_grant_record_detected(self):
        """Howard 授權紀錄或其審查紀錄被竄改 (單位未核准、母體雜湊、紀錄雜湊、清單超出母體、D1 批次) → 偵測得到"""
        import phase5_baseline_check as B
        ha, rec = load(HA_PATH), load(REC_PATH)
        self.assertIsNotNone(ha)
        tmp = Path(tempfile.mkdtemp(prefix='v6k-d2bl-'))
        try:
            # RB7 Final Guard 起，宣告單位以 verify_level_unit 重算 (需要候選題、授權、暫緩)：暫存 root 改為完整複製 content，只竄改紀錄檔
            shutil.copytree(ROOT / 'content', tmp / 'content')
            d = tmp / 'content' / 'review' / 'phase5-1-d2'

            def write(h, r):
                (d / 'HOWARD_D2_AUTHORIZATION.json').write_text(json.dumps(h, ensure_ascii=False), encoding='utf-8')
                (d / 'D2_RB6_review_record.json').write_text(json.dumps(r, ensure_ascii=False), encoding='utf-8')
                g = B.declared_level_grants(tmp)
                return B.howard_authorizations(tmp)[2], sorted({p for v in g.values() for p in v['problems']})
            self.assertEqual(write(ha, rec), ([], []))
            r = json.loads(json.dumps(rec)); r['units'][0]['howardDecision'] = None; r['recordSha256'] = P.record_sha(r)
            h = dict(ha, reviewRecordSha256=r['recordSha256'])
            self.assertIn('unit-not-approved-by-howard', write(h, r)[1])
            r = json.loads(json.dumps(rec)); r['units'][1]['populationLock']['populationSha256'] = '0' * 64; r['recordSha256'] = P.record_sha(r)
            self.assertIn('population-lock', write(dict(ha, reviewRecordSha256=r['recordSha256']), r)[1])
            r = json.loads(json.dumps(rec)); r['units'][2]['ruleVersion'] = '1.4.0'
            self.assertIn('review-record-sha', write(ha, r)[1])                      # 紀錄被手動修改 (雜湊不符)
            r = json.loads(json.dumps(rec)); r['batch'] = 'D1'; r['recordSha256'] = P.record_sha(r)
            self.assertIn('batch', write(dict(ha, reviewRecordSha256=r['recordSha256']), r)[1])
            h = json.loads(json.dumps(ha)); h['questions'].append({'questionId': OVERTURN, 'sha256': '0' * 64})
            h['count'] += 1; h['approvalListSha256'] = list_sha(h['questions'])
            self.assertTrue(any('outside-locked-population' in p for p in write(h, rec)[0]))
            h = json.loads(json.dumps(ha)); h['levelGrants'][0]['populationSha256'] = '0' * 64
            self.assertIn('population-lock', write(h, rec)[1])
        finally:
            shutil.rmtree(tmp)


if __name__ == '__main__':
    unittest.main()
