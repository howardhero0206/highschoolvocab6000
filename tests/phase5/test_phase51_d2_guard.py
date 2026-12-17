"""
Phase 5.1 D2 — RB7 Final Authorization Guard Hardening 回歸測試。
ChatGPT Post-Authorization Independent Audit (PR #33 HEAD 6cd7f16)：正式授權資料通過 (12/12 單位、16,531 題、852 題紀錄、1,176 題及 90 筆 holds)，
但 tools/phase5_baseline_check.py 整級授權守門完整性 PARTIAL：level_grant_entry_problems 未偵測
(2) 移除一題並同步 authorized、(3) requiredSample／reviewed 改 0、(4) population 改 1、(5) severities 改 severe 99；
重複單位以相同 key 記錄問題時，後一筆會覆蓋先前的失敗結果。
修正 (最小範圍，只改基準檢查)：直接重用 tools/derived_review_pack.py verify_level_unit (authorize_rules.py 整級授權時的同一核對)，
在授權前狀態 (目前授權扣除該 Howard 紀錄所列題目) 重算每個宣告單位：
- 授權題目 (questionId＋sha256) 須「完全等於」重算的授權快照＝鎖定母體扣除有證據的略過項目 (不是只檢查子集)；
- levelGrant 的 batch、seed、recordSha256、populationSha256、population、requiredSample、reviewed、passedInSample、severities、skipped、authorized 逐欄相同；
- 重新封存的錯誤紀錄 (樣本被刪、嚴重／中度超過門檻、stale、schemaValidated=false、partial、必審樣本被改) 由 verify_level_unit 拒絕；
- Howard 宣告欄位須與重算一致，Howard 清單＝各單位授權快照聯集；重複宣告、重複 levelGrant 項目、宣告單位沒有項目都會失敗，且不覆蓋先前問題；
- 合法的略過項目 (例：授權前已列入審查暫緩的題目) 仍可通過 (不破壞 skipped 契約)。
負向測試只在暫存副本執行 (content 複製到暫存資料夾)，不寫入 repo。先在 6cd7f16 執行確認失敗 (RED)，修正後轉綠 (GREEN)。
RB8 Independent Final Guard Audit 後續 (Final Release Preparation，基準 4159d3b)：逐欄比對改為嚴格 canonical 契約——
多出值為 null 的欄位、整數改成等值浮點數 (或布林) 表示、巢狀欄位 (severities、skipped) 的同類變形、授權題目項目多出欄位、
Howard 宣告數值改成等值浮點數，都要偵測得到；欄位順序不同 (canonical 相同) 仍通過，合法 skipped 情境仍通過 (StrictCanonicalContract 等)。
python3 -m unittest tests.phase5.test_phase51_d2_guard   (由 .github/workflows/e2e.yml phase5 工作以 discover 執行)
"""
import copy
import hashlib
import json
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

D2REL = Path('content') / 'review' / 'phase5-1-d2'
HA_NAME = 'HOWARD_D2_AUTHORIZATION.json'
REC_NAME = 'D2_RB6_review_record.json'
HOWARD = 'Howard Chang'
TARGET = (1, 'R-word-choice')
KEY = (1, 'R-word-choice', '1.5.0')
GRANT_FIELDS = ['batch', 'seed', 'recordSha256', 'populationSha256', 'population', 'requiredSample', 'reviewed', 'passedInSample',
                'severities', 'skipped', 'authorized']


def list_sha(items):
    rows = sorted((x['questionId'], x['sha256']) for x in items)
    return hashlib.sha256('\n'.join(f'{i}\t{h}' for i, h in rows).encode('utf-8')).hexdigest()


def rules():
    return L.load_json(ROOT / 'content' / 'quiz-rules.json')


def grants_d2(doc):
    return [a for a in doc['authorized'] if (a.get('levelGrant') or {}).get('batch') == 'D2']


def target_entry(doc):
    return next(a for a in grants_d2(doc) if (a['level'], a['ruleId']) == TARGET)


def unit_of(rec, key=TARGET):
    return next(u for u in rec['units'] if (u['level'], u['ruleId']) == key)


def all_problems(grants):
    return sorted({p for v in grants.values() for p in v['problems']})


class TmpRoot:
    """暫存 root：完整複製 content (基準檢查重算需要候選題、授權、暫緩)，只在暫存副本竄改紀錄。"""

    def __init__(self):
        self.root = Path(tempfile.mkdtemp(prefix='v6k-d2guard-'))
        shutil.copytree(ROOT / 'content', self.root / 'content')
        self.d = self.root / D2REL
        self.orig = {n: (self.d / n).read_bytes() for n in (HA_NAME, REC_NAME)}
        self.orig_rules = (self.root / 'content' / 'quiz-rules.json').read_bytes()

    def reset(self):
        for n, b in self.orig.items():
            (self.d / n).write_bytes(b)
        (self.root / 'content' / 'quiz-rules.json').write_bytes(self.orig_rules)

    def write(self, ha=None, rec=None, rules_doc=None):
        if rules_doc is not None:
            (self.root / 'content' / 'quiz-rules.json').write_text(json.dumps(rules_doc, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        if ha is not None:
            (self.d / HA_NAME).write_text(json.dumps(ha, ensure_ascii=False), encoding='utf-8')
        if rec is not None:
            (self.d / REC_NAME).write_text(json.dumps(rec, ensure_ascii=False), encoding='utf-8')
        return B.declared_level_grants(self.root)

    def close(self):
        shutil.rmtree(self.root, ignore_errors=True)


class FormalDataStillValid(unittest.TestCase):
    """正式 12 單位授權資料在補強後的守門仍全部通過，且重算結果與正式授權逐題、逐欄相同。"""

    def test_formal_grants_equal_recomputation(self):
        grants = B.declared_level_grants()
        self.assertEqual(sorted(grants), sorted((n, r, '1.5.0') for n in range(1, 7) for r in ('R-word-choice', 'R-spelling')))
        self.assertEqual(all_problems(grants), [])
        doc = rules()
        es = grants_d2(doc)
        self.assertEqual(len(es), 12)
        for a in es:
            self.assertEqual(B.level_grant_entry_problems(a, grants), [], f"L{a['level']} {a['ruleId']}")
            d = grants[(a['level'], a['ruleId'], a['version'])]
            self.assertEqual(d['expectedQuestions'], {x['questionId']: x['sha256'] for x in a['questions']})
            self.assertEqual(d['expectedLevelGrant'], a['levelGrant'])
        self.assertEqual(B.level_grant_set_problems(es, grants), [])
        self.assertEqual(sum(len(a['questions']) for a in es), 16531)

    def test_report_on_all_new_entries(self):
        """main 使用的逐筆報告：12 筆都沒有問題、集合層級沒有問題"""
        per, setp = B.level_grant_report([a for a in rules()['authorized'] if a.get('levelGrant')], B.declared_level_grants())
        self.assertEqual(len(per), 12)
        self.assertEqual([p for _, p in per if p], [])
        self.assertEqual(setp, [])


class FailClosed(unittest.TestCase):
    """無法重算 (root 沒有 content) 時，每個宣告單位都列為問題 (fail-closed)，不會略過核對。"""

    def test_missing_content_fails_closed(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-d2guard-nc-'))
        try:
            d = tmp / D2REL
            d.mkdir(parents=True)
            for n in (HA_NAME, REC_NAME):
                shutil.copy(ROOT / D2REL / n, d / n)
            grants = B.declared_level_grants(tmp)
            self.assertEqual(len(grants), 12)
            self.assertTrue(all(any(p.startswith('verify-level-unit: 無法載入') for p in v['problems']) for v in grants.values()))
            for a in grants_d2(rules()):
                self.assertTrue(B.level_grant_entry_problems(a, grants))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class ChatGPTNegativeTests(unittest.TestCase):
    """ChatGPT 實際執行的 5 項負向測試 (函式層級)：全部要偵測得到。"""

    @classmethod
    def setUpClass(cls):
        cls.grants = B.declared_level_grants()
        cls.doc = rules()

    def tampered(self, fn):
        a = copy.deepcopy(target_entry(self.doc))
        fn(a)
        return B.level_grant_entry_problems(a, self.grants)

    def test_c1_question_sha(self):
        self.assertTrue(self.tampered(lambda a: a['questions'][0].update(sha256='0' * 64)))

    def test_c2_remove_one_and_sync_count(self):
        def f(a):
            a['questions'].pop(0)
            a['levelGrant']['authorized'] -= 1
        p = self.tampered(f)
        self.assertTrue(any(x.startswith('questions≠verified-snapshot') for x in p), p)

    def test_c3_sample_zero(self):
        def f(a):
            a['levelGrant']['requiredSample'] = 0
            a['levelGrant']['reviewed'] = 0
        p = self.tampered(f)
        self.assertTrue(any('requiredSample' in x and 'reviewed' in x for x in p), p)

    def test_c4_population_one(self):
        p = self.tampered(lambda a: a['levelGrant'].update(population=1))
        self.assertTrue(any('population' in x for x in p), p)

    def test_c5_severe_99(self):
        p = self.tampered(lambda a: a['levelGrant'].update(severities={'severe': 99}))
        self.assertTrue(any('severities' in x for x in p), p)

    def test_every_level_grant_field(self):
        """levelGrant 每一欄改動、多一欄、少一欄都偵測得到"""
        for k in GRANT_FIELDS:
            g = target_entry(self.doc)['levelGrant']
            v = g[k]
            nv = (v + 1) if isinstance(v, int) else ({'x': 1} if isinstance(v, dict) else (v + 'x'))
            p = self.tampered(lambda a: a['levelGrant'].__setitem__(k, nv))
            self.assertTrue(p, k)
            p = self.tampered(lambda a: a['levelGrant'].pop(k))
            self.assertTrue(p, f'remove {k}')
        self.assertTrue(self.tampered(lambda a: a['levelGrant'].__setitem__('extra', 1)))

    def test_swap_question_from_other_unit(self):
        """題數不變，把一題換成其他單位 (L2 中翻英) 的已授權題目：偵測得到"""
        other = next(a for a in grants_d2(self.doc) if (a['level'], a['ruleId']) == (2, 'R-word-choice'))['questions'][0]

        def f(a):
            a['questions'][0] = dict(other)
        self.assertTrue(self.tampered(f))


class StrictCanonicalContract(unittest.TestCase):
    """RB8：levelGrant 與重算結果須依嚴格 canonical 契約相同 (json.dumps sort_keys)。
    缺欄與值為 null 的多餘欄位不可混同；1733 與 1733.0、1 與 True 是不同表示；巢狀欄位同樣處理；欄位順序不影響。"""

    @classmethod
    def setUpClass(cls):
        cls.grants = B.declared_level_grants()
        cls.doc = rules()

    def tampered(self, fn):
        a = copy.deepcopy(target_entry(self.doc))
        fn(a)
        return B.level_grant_entry_problems(a, self.grants)

    def test_extra_null_field_rejected(self):
        """RB8 變形 1：新增未定義欄位 unrecognized: null"""
        p = self.tampered(lambda a: a['levelGrant'].__setitem__('unrecognized', None))
        self.assertIn('levelGrant-fields≠verified: unrecognized', p)

    def test_every_field_set_to_null_rejected(self):
        """每一欄改成 null (與缺欄不同的另一種表示)：都偵測得到，且診斷指出該欄"""
        for k in GRANT_FIELDS:
            p = self.tampered(lambda a: a['levelGrant'].__setitem__(k, None))
            self.assertIn(f'levelGrant-fields≠verified: {k}', p, k)

    def test_int_as_equal_float_rejected(self):
        """RB8 變形 2：整數欄位 (reviewed 等) 改成相同數值的浮點表示"""
        g = target_entry(self.doc)['levelGrant']
        ints = [k for k in GRANT_FIELDS if type(g[k]) is int]
        self.assertEqual(ints, ['population', 'requiredSample', 'reviewed', 'passedInSample', 'authorized'])
        for k in ints:
            p = self.tampered(lambda a: a['levelGrant'].__setitem__(k, float(a['levelGrant'][k])))
            self.assertIn(f'levelGrant-fields≠verified: {k}', p, k)

    def test_nested_severities_equal_float_rejected(self):
        """RB8 變形 3：severities 內 none 改成相同數值的浮點表示 (巢狀欄位)；minor 同樣"""
        for k in ('none', 'minor'):
            p = self.tampered(lambda a: a['levelGrant']['severities'].__setitem__(k, float(a['levelGrant']['severities'][k])))
            self.assertIn('levelGrant-fields≠verified: severities', p, k)

    def test_nested_extra_null_or_zero_rejected(self):
        """巢狀欄位多出 null 或 0 鍵 (verify_level_unit 只列非 0 嚴重度、略過原因)：與重算表示不同"""
        for fn in (lambda a: a['levelGrant']['severities'].__setitem__('moderate', None),
                   lambda a: a['levelGrant']['severities'].__setitem__('moderate', 0),
                   lambda a: a['levelGrant']['skipped'].__setitem__('review-hold', None),
                   lambda a: a['levelGrant']['skipped'].__setitem__('review-hold', 0)):
            p = self.tampered(fn)
            self.assertTrue(any(x.startswith('levelGrant-fields≠verified: ') for x in p), p)

    def test_several_fields_listed_in_diagnostic(self):
        """多欄同時變形：逐欄診斷全部列出 (依欄位名稱排序)"""
        def f(a):
            a['levelGrant']['reviewed'] = float(a['levelGrant']['reviewed'])
            a['levelGrant']['unrecognized'] = None
        self.assertIn('levelGrant-fields≠verified: reviewed,unrecognized', self.tampered(f))

    def test_question_item_extra_null_field_rejected(self):
        """授權題目項目多出值為 null 的欄位：授權快照的 canonical 表示不同"""
        p = self.tampered(lambda a: a['questions'][0].__setitem__('note', None))
        self.assertIn('questions-fields≠verified-snapshot', p)

    def test_canonical_order_independent_control(self):
        """控制組：欄位順序、巢狀欄位順序、題目順序不同，經 JSON 往返 (canonical 相同) 仍通過"""
        def f(a):
            g = a['levelGrant']
            sev = dict(reversed(list(g['severities'].items())))
            a['levelGrant'] = dict(reversed(list(dict(g, severities=sev).items())))
            a['questions'] = [dict(reversed(list(x.items()))) for x in reversed(a['questions'])]
        a = copy.deepcopy(target_entry(self.doc))
        f(a)
        a = json.loads(json.dumps(a, ensure_ascii=False, indent=3))
        self.assertEqual(B.level_grant_entry_problems(a, self.grants), [])
        self.assertEqual(self.tampered(lambda a: None), [])


class DuplicateAndCoverage(unittest.TestCase):
    """重複單位不得覆蓋先前失敗結果；每個宣告單位恰好一筆項目；同一題不可在兩筆整級授權。"""

    @classmethod
    def setUpClass(cls):
        cls.grants = B.declared_level_grants()
        cls.doc = rules()

    def test_duplicate_empty_entry_before_real_one(self):
        es = [a for a in self.doc['authorized'] if a.get('levelGrant')]
        i = next(n for n, a in enumerate(es) if (a['level'], a['ruleId']) == TARGET)
        bad = copy.deepcopy(es[i])
        bad['questions'] = []
        bad['levelGrant']['authorized'] = 0
        es2 = es[:i] + [bad] + es[i:]
        per, setp = B.level_grant_report(es2, self.grants)
        self.assertEqual(len(per), 13)
        self.assertTrue(per[i][1], '空的重複項目本身要有問題 (不可被後面的正式項目覆蓋)')
        self.assertFalse(per[i + 1][1])
        self.assertTrue(any(x.startswith('duplicate-level-grant-entry') for x in setp), setp)

    def test_identical_duplicate_entry(self):
        es = [a for a in self.doc['authorized'] if a.get('levelGrant')]
        es2 = es + [copy.deepcopy(es[0])]
        setp = B.level_grant_set_problems(es2, self.grants)
        self.assertTrue(any(x.startswith('duplicate-level-grant-entry') for x in setp))
        self.assertTrue(any(x.startswith('question-in-multiple-level-grants') for x in setp))

    def test_declared_unit_without_entry(self):
        es = [a for a in self.doc['authorized'] if a.get('levelGrant') and (a['level'], a['ruleId']) != TARGET]
        setp = B.level_grant_set_problems(es, self.grants)
        self.assertIn('declared-unit-without-entry: L1 R-word-choice 1.5.0', setp)


class RecordAndDeclarationGuard(unittest.TestCase):
    """正式審查紀錄被竄改後重新封存 (紀錄雜湊、Howard 紀錄、levelGrant 同步改)、Howard 宣告重複或錯誤：都要偵測得到。"""

    @classmethod
    def setUpClass(cls):
        cls.T = TmpRoot()
        cls.ha = json.loads(cls.T.orig[HA_NAME])
        cls.rec = json.loads(cls.T.orig[REC_NAME])

    @classmethod
    def tearDownClass(cls):
        cls.T.close()

    def setUp(self):
        self.T.reset()

    def resealed(self, mutate):
        rec = copy.deepcopy(self.rec)
        mutate(rec)
        rec['recordSha256'] = P.record_sha(rec)
        ha = dict(copy.deepcopy(self.ha), reviewRecordSha256=rec['recordSha256'])
        grants = self.T.write(ha, rec)
        doc = rules()
        for a in grants_d2(doc):
            a['levelGrant']['recordSha256'] = rec['recordSha256']
        return grants, B.level_grant_entry_problems(target_entry(doc), grants)

    def assertUnitRejected(self, grants, entry_probs, text):
        self.assertTrue(entry_probs)
        probs = grants[KEY]['problems']
        self.assertTrue(any(text in p for p in probs), probs)

    def test_control_unchanged_copy_valid(self):
        grants = self.T.write(self.ha, self.rec)
        self.assertEqual(all_problems(grants), [])

    def item(self, rec, n=0):
        q = unit_of(rec)['populationLock']['sample'][n]
        return next(i for i in rec['items'] if i['questionId'] == q)

    def test_resealed_sample_severe(self):
        g, p = self.resealed(lambda r: self.item(r)['aiReview'].update(severity='severe'))
        self.assertUnitRejected(g, p, '嚴重缺陷')

    def test_resealed_moderate_over_threshold(self):
        def f(r):
            for n in (0, 1):
                self.item(r, n)['aiReview']['severity'] = 'moderate'
        g, p = self.resealed(f)
        self.assertUnitRejected(g, p, '中度缺陷')

    def test_resealed_sample_item_removed(self):
        def f(r):
            q = unit_of(r)['populationLock']['sample'][0]
            r['items'] = [i for i in r['items'] if i['questionId'] != q]
        g, p = self.resealed(f)
        self.assertUnitRejected(g, p, '未審查')

    def test_resealed_sample_not_pass(self):
        g, p = self.resealed(lambda r: self.item(r)['aiReview'].update(decision='rule-fix'))
        self.assertUnitRejected(g, p, '需修正組題規則')

    def test_resealed_stale(self):
        g, p = self.resealed(lambda r: self.item(r).update(stale=True))
        self.assertUnitRejected(g, p, '樣本雜湊失效')

    def test_resealed_schema_failed(self):
        g, p = self.resealed(lambda r: self.item(r).update(schemaValidated=False))
        self.assertUnitRejected(g, p, '程式驗證未通過')

    def test_resealed_partial(self):
        g, p = self.resealed(lambda r: r.update(partial=True))
        self.assertUnitRejected(g, p, '部分樣本')

    def test_resealed_required_sample_shrunk(self):
        """母體鎖定的必審樣本少 1 題 (sampleSha256、requiredSample 重算後重新封存)：依種子重算的樣本不符"""
        def f(r):
            lk = unit_of(r)['populationLock']
            lk['sample'] = lk['sample'][1:]
            lk['requiredSample'] -= 1
            lk['sampleSha256'] = P.canon_sha(sorted(lk['sample']))
        g, p = self.resealed(f)
        self.assertUnitRejected(g, p, '必審樣本與紀錄不符')

    def test_resealed_population_shrunk(self):
        """鎖定母體少 1 題 (雜湊、題數重算，Howard 宣告同步改) 後重新封存：與目前候選題不符"""
        rec = copy.deepcopy(self.rec)
        lk = unit_of(rec)['populationLock']
        q = sorted(set(lk['population']) - set(lk['sample']))[0]
        del lk['population'][q]
        lk['populationCount'] -= 1
        lk['populationSha256'] = P.canon_sha(lk['population'])
        rec['recordSha256'] = P.record_sha(rec)
        ha = dict(copy.deepcopy(self.ha), reviewRecordSha256=rec['recordSha256'])
        g0 = next(x for x in ha['levelGrants'] if (x['level'], x['ruleId']) == TARGET)
        g0['populationCount'] = lk['populationCount']
        g0['populationSha256'] = lk['populationSha256']
        grants = self.T.write(ha, rec)
        self.assertTrue(any('verify-level-unit' in p for p in grants[KEY]['problems']), grants[KEY]['problems'])

    def test_wrong_declared_population_count(self):
        """Howard 宣告的母體數量錯誤"""
        ha = copy.deepcopy(self.ha)
        next(x for x in ha['levelGrants'] if (x['level'], x['ruleId']) == TARGET)['populationCount'] = 1
        grants = self.T.write(ha, self.rec)
        self.assertTrue(grants[KEY]['problems'])

    def test_wrong_declared_quality_numbers(self):
        """Howard 宣告的必審樣本數、通過數、嚴重度與重算不符"""
        for field, value in (('requiredSample', 0), ('samplePass', 0), ('severe', 99), ('none', 0), ('sampleSha256', '0' * 64), ('seed', 'x')):
            ha = copy.deepcopy(self.ha)
            next(x for x in ha['levelGrants'] if (x['level'], x['ruleId']) == TARGET)[field] = value
            grants = self.T.write(ha, self.rec)
            self.assertIn(f'declared-{field}', grants[KEY]['problems'], field)

    def test_declared_equal_float_or_bool_rejected(self):
        """RB8：Howard 宣告的數值改成相同數值的浮點表示 (或 0 改成 false)：與重算的整數表示不同"""
        g0 = next(x for x in self.ha['levelGrants'] if (x['level'], x['ruleId']) == TARGET)
        for field, value in (('populationCount', float(g0['populationCount'])), ('requiredSample', float(g0['requiredSample'])),
                             ('samplePass', float(g0['samplePass'])), ('none', float(g0['none'])), ('severe', False)):
            ha = copy.deepcopy(self.ha)
            next(x for x in ha['levelGrants'] if (x['level'], x['ruleId']) == TARGET)[field] = value
            grants = self.T.write(ha, self.rec)
            self.assertIn(f'declared-{field}', grants[KEY]['problems'], field)

    def test_duplicate_declared_unit_keeps_first_problems(self):
        """Howard 重複宣告同一單位：第一筆宣告的錯誤不可被第二筆覆蓋"""
        ha = copy.deepcopy(self.ha)
        i = next(n for n, x in enumerate(ha['levelGrants']) if (x['level'], x['ruleId']) == TARGET)
        first = copy.deepcopy(ha['levelGrants'][i])
        first['populationSha256'] = '0' * 64
        ha['levelGrants'].insert(i, first)
        grants = self.T.write(ha, self.rec)
        probs = grants[KEY]['problems']
        self.assertIn('duplicate-unit', probs)
        self.assertIn('population-lock', probs)

    def test_consistent_under_authorization(self):
        """一致地少授權 1 題 (quiz-rules 項目、authorized 數量、Howard 清單、清單雜湊、題數全部同步改)：
        依正式契約該題應授權 (鎖定母體內、樣本外、沒有略過證據) → Howard 清單與重算快照不符、項目與重算快照不符"""
        doc = rules()
        a = target_entry(doc)
        q = a['questions'].pop(0)
        a['levelGrant']['authorized'] -= 1
        ha = copy.deepcopy(self.ha)
        ha['questions'] = [x for x in ha['questions'] if x['questionId'] != q['questionId']]
        ha['count'] = len(ha['questions'])
        ha['approvalListSha256'] = list_sha(ha['questions'])
        grants = self.T.write(ha, self.rec, doc)
        self.assertTrue(any(p.startswith('howard-list≠verified-unit-snapshots') for p in all_problems(grants)), all_problems(grants))
        self.assertTrue(any(p.startswith('questions≠verified-snapshot') for p in B.level_grant_entry_problems(a, grants)))


class LegitimateSkippedContract(unittest.TestCase):
    """合法略過項目：授權前某題已列入審查暫緩 (derived-holds) → authorize_rules 略過 (skipped review-hold)，
    其他題目整級授權。補強後的基準檢查必須接受 (不破壞 skipped 契約)；竄改 skipped 或把暫緩題列入授權則失敗。"""

    @classmethod
    def setUpClass(cls):
        cls.T = TmpRoot()
        C = cls.T.root / 'content'
        rd = L.load_json(C / 'quiz-rules.json')
        rd['authorized'] = [a for a in rd['authorized'] if not a.get('levelGrant')]      # 授權前狀態 (1,176 題)
        (C / 'quiz-rules.json').write_text(json.dumps(rd, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        rec = json.loads(cls.T.orig[REC_NAME])
        lk = unit_of(rec)['populationLock']
        cls.held = sorted(set(lk['population']) - set(lk['sample']))[0]
        # 該題列入審查暫緩並從候選題移除 (build_derived 對暫緩題的處理)
        f = next(x for x in sorted((C / 'derived' / 'L1').glob('*.json')) if f'"{cls.held}"' in x.read_text(encoding='utf-8'))
        d = json.loads(f.read_text(encoding='utf-8'))
        d['questions'] = [q for q in d['questions'] if q['questionId'] != cls.held]
        f.write_text(json.dumps(d, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        hp = C / 'derived-holds.json'
        h = L.load_json(hp)
        h['holds'].append({'questionId': cls.held, 'reasonZh': 'TEST 合法略過', 'source': 'test', 'heldAt': '2026-12-17T00:00:00+08:00'})
        hp.write_text(json.dumps(h, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        r = subprocess.run([sys.executable, 'tools/authorize_rules.py', '--by', HOWARD, '--content', str(C), '--levels', '1', '--rules', 'R-word-choice',
                            '--review-record', str(cls.T.d / REC_NAME)], cwd=ROOT, capture_output=True, text=True)
        if r.returncode != 0:
            raise AssertionError(r.stdout + r.stderr)
        cls.rules_doc = L.load_json(C / 'quiz-rules.json')
        cls.entry = next(a for a in cls.rules_doc['authorized'] if a.get('levelGrant') and (a['level'], a['ruleId']) == TARGET)
        ha = json.loads(cls.T.orig[HA_NAME])
        ha['levelGrants'] = [g for g in ha['levelGrants'] if (g['level'], g['ruleId']) == TARGET]
        ha['questions'] = sorted(cls.entry['questions'], key=lambda x: x['questionId'])
        ha['count'] = len(ha['questions'])
        ha['approvalListSha256'] = list_sha(ha['questions'])
        cls.ha = ha
        (cls.T.d / HA_NAME).write_text(json.dumps(ha, ensure_ascii=False), encoding='utf-8')
        cls.grants = B.declared_level_grants(cls.T.root)

    @classmethod
    def tearDownClass(cls):
        cls.T.close()

    def test_tool_skipped_review_hold(self):
        g = self.entry['levelGrant']
        self.assertEqual(g['skipped'], {'review-hold': 1})
        self.assertEqual(g['authorized'], 1732)
        self.assertNotIn(self.held, {x['questionId'] for x in self.entry['questions']})

    def test_legitimate_skipped_accepted(self):
        self.assertEqual(all_problems(self.grants), [])
        self.assertEqual(B.level_grant_entry_problems(self.entry, self.grants), [])
        self.assertEqual(B.level_grant_set_problems([self.entry], self.grants), [])

    def test_tampered_skipped_rejected(self):
        a = copy.deepcopy(self.entry)
        a['levelGrant']['skipped'] = {}
        self.assertTrue(B.level_grant_entry_problems(a, self.grants))
        a = copy.deepcopy(self.entry)
        a['levelGrant']['skipped'] = {'review-hold': 1, 'excluded': 0}
        self.assertTrue(B.level_grant_entry_problems(a, self.grants))

    def test_skipped_equal_float_bool_null_rejected(self):
        """RB8：合法 skipped 的巢狀計數改成等值浮點、布林，或多出 null 鍵；authorized 改成等值浮點：都偵測得到"""
        for sk in ({'review-hold': 1.0}, {'review-hold': True}, {'review-hold': 1, 'excluded': None}):
            a = copy.deepcopy(self.entry)
            a['levelGrant']['skipped'] = sk
            self.assertIn('levelGrant-fields≠verified: skipped', B.level_grant_entry_problems(a, self.grants), sk)
        a = copy.deepcopy(self.entry)
        a['levelGrant']['authorized'] = 1732.0
        self.assertIn('levelGrant-fields≠verified: authorized', B.level_grant_entry_problems(a, self.grants))

    def test_held_question_cannot_be_added(self):
        """把暫緩題加回授權 (authorized＋1、skipped 清空，Howard 清單同步加入)：不屬於授權快照"""
        pop = unit_of(json.loads(self.T.orig[REC_NAME]))['populationLock']['population']
        a = copy.deepcopy(self.entry)
        a['questions'].append({'questionId': self.held, 'sha256': pop[self.held]})
        a['levelGrant']['authorized'] += 1
        a['levelGrant']['skipped'] = {}
        self.assertTrue(B.level_grant_entry_problems(a, self.grants))
        ha = copy.deepcopy(self.ha)
        ha['questions'].append({'questionId': self.held, 'sha256': pop[self.held]})
        ha['count'] += 1
        ha['approvalListSha256'] = list_sha(ha['questions'])
        (self.T.d / HA_NAME).write_text(json.dumps(ha, ensure_ascii=False), encoding='utf-8')
        try:
            grants = B.declared_level_grants(self.T.root)
            self.assertTrue(any(p.startswith('howard-list≠verified-unit-snapshots') for p in all_problems(grants)))
        finally:
            (self.T.d / HA_NAME).write_text(json.dumps(self.ha, ensure_ascii=False), encoding='utf-8')


if __name__ == '__main__':
    unittest.main()
