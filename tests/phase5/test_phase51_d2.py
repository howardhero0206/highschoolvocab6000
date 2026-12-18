"""
Phase 5.1 D2 Remediation 測試：ChatGPT D2 FINAL 審查 (867 題；52 筆非 pass) 及 D2 Extended Risk Review FINAL (延伸 416 題；98 筆非 pass、
35 個正常用法保護案例；延伸審查不計入正式門檻) 的共同規則修正 (引擎 1.4.0；中翻英、拼字 1.3.0)。
先以修正前的 v0.16.1 (d5821f3) 執行確認失敗 (RED)，修正後轉綠 (GREEN)；反向測試確認沒有誤排。
不以題目 ID 繞過問題：每一類都檢查「規則」對全部候選題的效果，52 筆只當作必須被攔阻的 fixture。
python3 -m unittest tests.phase5.test_phase51_d2   (由 .github/workflows/e2e.yml phase5 工作以 discover 執行)
所有寫入都在暫存資料夾進行，不會修改 repo。
"""
import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

QS = {q['questionId']: q for p in sorted((ROOT / 'content' / 'derived').glob('L*/*.json')) for q in L.load_json(p)['questions']}
RULES = L.load_json(ROOT / 'content' / 'quiz-rules.json')
VERS = {r['ruleId']: r['version'] for r in RULES['rules']}
PINNED_VERS = {r['ruleId']: r.get('pinnedVersions') or [] for r in RULES['rules']}
# 目前 (未固定) 中翻英／拼字規則版本：5.1 D2 Remediation 1.3.0 → Remediation A 1.4.0 → Remediation B 1.5.0
# (Howard 2026-12-16 18:46 台北核准；1.5.0 含 1.4.0、1.3.0 全部規則；下列以「目前規則產生的題目」核對)
D2_CUR = '1.5.0'
# Remediation B D-08：Howard 核准逐題暫緩的 24 題 (derived-holds.json 第 65～88 筆，phase-hold)；
# 審查 fixture 中這些題目改以「不產生＋暫緩紀錄」斷言 (不是放寬原檢查：其他題目仍照原斷言)
RB_HOLDS = {h['questionId']: h for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds'][64:]}


def assert_rb_hold(tc, qid):
    """Remediation B 逐題暫緩：題目不產生、暫緩紀錄由 Howard 核准 (phase-hold) 並附 ad35f00 原始雜湊"""
    h = RB_HOLDS[qid]
    tc.assertNotIn(qid, QS, qid)
    tc.assertEqual((h['decision'], h['decidedBy'], h['decidedAt']), ('phase-hold', 'Howard Chang', '2026-12-16T18:46:24+08:00'), qid)
    tc.assertRegex(h['originalSha256'], r'^[0-9a-f]{64}$')
AUTH = {x['questionId']: (a['ruleId'], a['version'], x['sha256']) for a in RULES['authorized'] for x in a['questions']}
PINS = {q['questionId']: q for q in L.load_json(ROOT / 'content' / 'derived-pinned.json')['questions']}
D2_AUTH = {x['questionId']: x['sha256'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1-d2' / 'HOWARD_D2_AUTHORIZATION.json')['questions']}   # Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北) 12 單位整級授權 16,531 題
FIX = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2_final_regression.json')['issues']
EXT_DOC = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2_extended_regression.json')
EXT, POS, EXT_PASS = EXT_DOC['issues'], EXT_DOC['positiveControls'], EXT_DOC['passItems']
COMP_PATH = ROOT / 'content' / 'derived-competitors.json'
CUE_PATH = ROOT / 'content' / 'derived-cue-register.json'
RECORD_PATH = ROOT / 'content' / 'review' / 'phase5-1-d2' / 'D2_FINAL_review_record.json'
CIX = L.content_index(L.active_content_docs(ROOT / 'content'))


def sense_of(qid):
    return 'CEEC108-' + '-'.join(qid.split('-')[2:5])


def gloss_of(sid):
    return CIX['senses'][sid][1].get('meaningZh', '')


def opt_words(q):
    return [o['text'] for o in q.get('options') or [] if o['text'] != q['correctAnswer']]


def by_rule(rule):
    return [x for x in FIX if x['rule'] == rule]


_ENGINE = {}


def engine():
    """以目前 repo 執行一次 build_derived --check (確認 content/derived 與教材一致)，同時取得略過紀錄及固定題稽核。"""
    if not _ENGINE:
        td = Path(tempfile.mkdtemp(prefix='v6k-d2-'))
        r = subprocess.run(['node', 'tools/build_derived.mjs', '--check', '--skipped', str(td / 'skipped.json'), '--pinned-audit', str(td / 'pinned.json')],
                           cwd=ROOT, capture_output=True, text=True)
        _ENGINE['rc'], _ENGINE['out'] = r.returncode, r.stdout + r.stderr
        sk = json.loads((td / 'skipped.json').read_text(encoding='utf-8'))['skipped'] if (td / 'skipped.json').exists() else []
        _ENGINE['skipped'] = {(x['senseId'], x['type']): x for x in sk}
        _ENGINE['pinned'] = json.loads((td / 'pinned.json').read_text(encoding='utf-8'))['pinned'] if (td / 'pinned.json').exists() else None
    return _ENGINE


def skip_of(qid, qtype):
    return engine()['skipped'].get((sense_of(qid), qtype))


class EngineConsistencyTests(unittest.TestCase):
    def test_candidates_match_engine(self):
        """content/derived 與目前引擎、已核准教材一致 (node tools/build_derived.mjs --check)。"""
        e = engine()
        self.assertEqual(e['rc'], 0, e['out'][-2000:])

    def test_rule_versions(self):
        """中翻英、拼字改版 1.3.0 (保留已授權固定題 1.2.0)；其他題型規則不改版。
        Remediation A (Howard 2026-12-16)：中翻英、拼字再改版 1.3.0→1.4.0 (PR13、PR01、PR14、PR17、D-22、D-23、SP-02、D-20)，
        pinnedVersions 仍只有 1.2.0 (1.3.0 從未授權任何題目，不保留)；其他題型規則仍不改版。
        Remediation B (Howard 2026-12-16 18:46 台北)：再改版 1.4.0→1.5.0 (D2_CUR)，pinnedVersions 仍只有 1.2.0 (1.3.0、1.4.0 沒有授權題)。"""
        self.assertEqual(VERS['R-word-choice'], D2_CUR)
        self.assertEqual(VERS['R-spelling'], D2_CUR)
        self.assertEqual(PINNED_VERS['R-word-choice'], ['1.2.0'])
        self.assertEqual(PINNED_VERS['R-spelling'], ['1.2.0'])
        self.assertEqual(VERS['R-matching'], '1.1.0')
        self.assertEqual(VERS['R-meaning-choice'], '1.3.0')
        self.assertEqual(VERS['R-listening'], '1.3.0')
        for r in ('R-cloze-typing', 'R-listen-spell', 'R-pos-choice'):
            self.assertEqual(VERS[r], '1.2.0', r)
        for r, pv in PINNED_VERS.items():
            if r not in ('R-word-choice', 'R-spelling'):
                self.assertEqual(pv, [], r)


class AuthorizedUnchangedTests(unittest.TestCase):
    """不可破壞基準：正式授權題目 (含固定在舊規則版本的題目) 內容及雜湊完全不變，仍在候選題中且沒有被暫緩。"""

    def test_every_authorized_question_unchanged(self):
        self.assertTrue(AUTH)
        for qid, (rid, ver, sha) in AUTH.items():
            q = QS.get(qid)
            self.assertIsNotNone(q, qid)
            self.assertEqual(L.question_hash(q), sha, qid)
            self.assertEqual(q['ruleVersion'], ver, qid)
            self.assertIn(ver, [VERS[rid]] + PINNED_VERS[rid], qid)
            self.assertEqual(L.question_hash(PINS[qid]), sha, qid)

    def test_pinned_counts(self):
        """v0.16.1 正式授權：中翻英 224、拼字 174 題固定在 1.2.0 (不因規則改版而失效)。"""
        n = {}
        for rid, ver, _ in AUTH.values():
            n[(rid, ver)] = n.get((rid, ver), 0) + 1
        self.assertEqual(n.get(('R-word-choice', '1.2.0')), 224)
        self.assertEqual(n.get(('R-spelling', '1.2.0')), 174)
        for v in ('1.3.0', '1.4.0'):                           # 1.3.0／1.4.0 從未授權任何題目
            self.assertNotIn(('R-word-choice', v), n)
            self.assertNotIn(('R-spelling', v), n)
        # Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)：目前版本 1.5.0 只有 Howard D2 紀錄所列 16,531 題 (中翻英 8,694、拼字 7,837；整級授權)
        self.assertEqual((n.get(('R-word-choice', D2_CUR)), n.get(('R-spelling', D2_CUR))), (8694, 7837))
        self.assertEqual({q for q, (rid, ver, _) in AUTH.items() if rid in ('R-word-choice', 'R-spelling') and ver == D2_CUR}, set(D2_AUTH))

    def test_pinned_audit_recorded(self):
        """固定題稽核：目前規則重新組題的結果逐題記錄 (只記錄，不改變固定題)。"""
        a = engine()['pinned']
        self.assertIsNotNone(a)
        self.assertEqual(len(a), len(PINS))
        for x in a:
            self.assertEqual(x['sha256'], AUTH[x['questionId']][2])
        # 稽核紀錄 (content/review/phase5-1-d2/D2_PINNED_AUDIT.json) 與目前引擎一致 (撤銷授權的測試暫存副本依此改用目前規則組題)
        rec = L.load_json(ROOT / 'content' / 'review' / 'phase5-1-d2' / 'D2_PINNED_AUDIT.json')
        self.assertEqual(rec['pinned'], a)

    def test_review_pack_accepts_pinned_only_when_authorized(self):
        """審查包程式驗證：已授權固定題 (1.2.0、雜湊相同) 不列為規則版本問題；未授權題用舊版本仍列為問題。"""
        import derived_review_pack as P
        ctx = P.Ctx(ROOT / 'content')
        pinned = [q for q, v in AUTH.items() if v[0] in ('R-word-choice', 'R-spelling') and v[1] == '1.2.0']
        self.assertEqual(len(pinned), 398)
        probs = P.schema_ok(ctx, pinned)
        self.assertEqual({q: p for q, p in probs.items() if p}, {})
        other = next(q for q in QS.values() if q['questionType'] == 'word-choice' and q['questionId'] not in AUTH)
        ctx.questions[other['questionId']] = dict(other, ruleVersion='1.2.0')
        self.assertTrue(any('規則版本' in x for x in P.schema_ok(ctx, [other['questionId']])[other['questionId']]))

    def test_pinned_version_only_for_authorized(self):
        """固定題保留版本 (pinnedVersions) 只有已授權且雜湊相同的題目可以使用；新候選題用 1.2.0 會被驗證拒絕。"""
        wc = next(q for q in QS.values() if q['questionType'] == 'word-choice' and q['questionId'] not in AUTH)
        fake = dict(wc, ruleVersion='1.2.0')
        iss = L.Issues()
        L.validate_questions({'format': 'vocab6000-lab/question-batch', 'questions': [fake]}, CIX, RULES, iss)
        self.assertIn('rule-pinned-unauthorized', {e['code'] for e in iss.errors})
        pinned = PINS[next(q for q, v in AUTH.items() if v[0] == 'R-word-choice' and v[1] == '1.2.0')]
        iss = L.Issues()
        L.validate_questions({'format': 'vocab6000-lab/question-batch', 'questions': [pinned]}, CIX, RULES, iss)
        self.assertNotIn('rule-pinned-unauthorized', {e['code'] for e in iss.errors})
        self.assertNotIn('rule-unknown', {e['code'] for e in iss.errors})


class D2NonPassFixtureTests(unittest.TestCase):
    """52 筆非 pass：原題 (審查時雜湊) 不可再出現；被規則攔阻 (略過) 或改出新版。"""

    def test_fixture_complete(self):
        self.assertEqual(len(FIX), 52)
        n = {}
        for x in FIX:
            n[x['rule']] = n.get(x['rule'], 0) + 1
        self.assertEqual(n, {'CUE-CONSTRUCTION': 9, 'WC-NUM-FUNCTION': 3, 'WC-NUMBER': 1, 'WC-FUNCTION': 1, 'WC-SEMANTIC-OVERLAP': 3,
                             'SP-CUE-PRECISION': 6, 'SP-AMB': 26, 'SENSE-FORM-GATE': 3})

    def test_no_original_defect_remains(self):
        same = [x['questionId'] for x in FIX if x['questionId'] in QS and L.question_hash(QS[x['questionId']]) == x['sha256']]
        self.assertEqual(same, [])

    def test_sp_amb_competitors_block(self):
        """SP-AMB 26 題：共同競爭字 (同首字母、同字母數、意思相近) 使提示不唯一 → 不出題；競爭字永不列為可接受答案。"""
        for x in by_rule('SP-AMB'):
            self.assertNotIn(x['questionId'], QS, x['word'])
            s = skip_of(x['questionId'], 'spelling')
            self.assertIsNotNone(s, x['word'])
            self.assertEqual(s['reason'], 'hint-not-unique', x['word'])
            rivals = [w for w in re.split(r'[/、]', x['competitors']) if w and w != x['word']]
            self.assertTrue(any(w in s.get('note', '') for w in rivals), (x['word'], s.get('note')))

    def test_sp_cue_precision(self):
        """SP-CUE-PRECISION 6 題：crash、remote、conductor 附已核准搭配提示；purse、counsel、growl 以待確認競爭字排除。"""
        for x in by_rule('SP-CUE-PRECISION'):
            q = QS.get(x['questionId'])
            if x['word'] in ('crash', 'remote', 'conductor'):
                self.assertIsNotNone(q, x['word'])
                self.assertIn('___', q['questionText'], x['word'])
                self.assertNotIn(x['word'], q['questionText'].lower(), '提示不可直接洩答')
                self.assertIn('題幹提示的', q['explanation'])
            else:
                self.assertIsNone(q, x['word'])
                self.assertEqual(skip_of(x['questionId'], 'spelling')['reason'], 'hint-not-unique')

    def test_cue_construction(self):
        """CUE-CONSTRUCTION 9 題：題幹附已核准搭配 (只遮住目標字)，解析說明完整搭配；不洩答。
        Remediation B：off 拼字 (原 6 題競爭字)、serve 中翻英 (構式直接洩題) 改為 Howard 核准逐題暫緩 (D-08／D-10)，以暫緩紀錄斷言。"""
        held = [x['word'] for x in by_rule('CUE-CONSTRUCTION') if x['questionId'] in RB_HOLDS]
        self.assertEqual(sorted(held), ['off', 'serve'])
        for x in by_rule('CUE-CONSTRUCTION'):
            if x['questionId'] in RB_HOLDS:
                assert_rb_hold(self, x['questionId'])
                continue
            q = QS.get(x['questionId'])
            self.assertIsNotNone(q, x['word'])
            m = re.search(r'\((?:搭配|固定片語|句型)：([^)]*)\)', q['questionText'])
            self.assertIsNotNone(m, (x['word'], q['questionText']))
            self.assertIn('___', m.group(1))
            self.assertNotIn(x['word'], m.group(1).lower().split())
            self.assertIn('題幹提示的', q['explanation'])
            cols = [c['text'] for c in CIX['senses'][sense_of(x['questionId'])][1].get('collocations') or []]
            self.assertTrue(any(re.sub(r'\b%s\b' % re.escape(x['word']), '___', c, flags=re.I) == m.group(1) for c in cols), (x['word'], m.group(1), cols))

    def test_wc_num_function(self):
        """WC-NUM-FUNCTION：數詞、倍數正解只用同類誘答；同類不足即不出題 (不退回不相容誘答池)。"""
        for x in by_rule('WC-NUM-FUNCTION'):
            self.assertNotIn(x['questionId'], QS, x['word'])
            self.assertEqual(skip_of(x['questionId'], 'word-choice')['reason'], 'insufficient-function-compatible-distractors')

    def test_wc_number_plural(self):
        """WC-NUMBER：複數詞形正解 (earrings) 的誘答全部是複數詞形 (規則或不規則複數：詞形標示 plural，或中文字義標示複數，如 bacteria「細菌(複數)」)。"""
        x = by_rule('WC-NUMBER')[0]
        q = QS[x['questionId']]
        self.assertEqual(q['correctAnswer'], 'earrings')
        for o in q['options']:
            self.assertTrue(form_type(o) == 'plural' or '複數' in gloss_of(o['senseId']), o['text'])

    def test_wc_function_determiner(self):
        """WC-FUNCTION：一般形容詞 (ill) 不用限定詞 (any、own…) 當誘答。"""
        x = by_rule('WC-FUNCTION')[0]
        q = QS[x['questionId']]
        dets = {'any', 'some', 'no', 'every', 'each', 'all', 'both', 'either', 'neither', 'much', 'many', 'more', 'most', 'few', 'little',
                'less', 'several', 'enough', 'own', 'other', 'another', 'such'}
        self.assertFalse(set(opt_words(q)) & dets, opt_words(q))

    def test_wc_semantic_overlap(self):
        """WC-SEMANTIC-OVERLAP：process／recycle、dense／tight、slot／dusk 不再同題；muddy 題 dense 與 tight 不同時當誘答。"""
        pairs = {'process': 'recycle', 'dense': 'tight', 'slot': 'dusk'}
        for x in by_rule('WC-SEMANTIC-OVERLAP'):
            q = QS[x['questionId']]
            self.assertNotIn(pairs[x['word']], [o['text'] for o in q['options']], x['word'])
        muddy = QS['Q-CEEC108-L4-0656-S001-WCD01']
        self.assertFalse({'dense', 'tight'} <= {o['text'] for o in muddy['options']})

    def test_sense_form_gate_holds(self):
        """SENSE-FORM-GATE 3 題：grocery (單數義項與「(複數)」義項並列) 由通用閘門排除；tropic (常用複數，審查判定個別教材疑慮) 由審查暫緩排除。
        三題都列審查暫緩 (materialReview：教材另案審查，不改 revision；也不當其他題的誘答)。"""
        holds = {h['questionId']: h for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
        reasons = {}
        for x in by_rule('SENSE-FORM-GATE'):
            self.assertNotIn(x['questionId'], QS, x['word'])
            reasons[x['word']] = reasons.get(x['word'], set()) | {skip_of(x['questionId'], x['type'])['reason']}
            h = holds.get(x['questionId'])
            self.assertIsNotNone(h, x['questionId'])
            self.assertNotIn('decision', h)            # 審查暫緩，不是 Howard 的 phase-hold／永久排除
            self.assertEqual(h['reviewedSha256'], x['sha256'])
            self.assertTrue(h.get('materialReview'))
            self.assertEqual(h['senseId'], sense_of(x['questionId']))
        self.assertEqual(reasons, {'grocery': {'sense-form-number-mixed'}, 'tropic': {'review-hold'}})


def ext_by(rule):
    return [x for x in EXT if x['rule'] == rule]


def form_type(o):
    f = CIX['forms'].get(o.get('formId'))
    return f[1].get('formType') if f else None


DETERMINERS = set('any some no every each all both either neither much many more most few fewer little less least several enough own other another such '
                  'this that these those only'.split())
# Remediation B PR10 (引擎 1.6.0)：疑問限定詞 what「什麼」、which「哪一個」等歸限定詞 (another、each、every 的誘答 which、what 合規)
DETERMINERS_15 = DETERMINERS | {'what', 'which', 'whatever', 'whichever'}
TEMPORAL = set('then former current present previous prior past recent latter future'.split())
TIME_UNITS = set('second minute hour day week month year decade century fortnight quarter millennium'.split())


class D2ExtendedFixtureTests(unittest.TestCase):
    """延伸審查 98 筆非 pass (P0 19、P1 79)：原題 (審查時雜湊) 不可再出現；依審查規則被攔阻或改出新版 (新版須重新審查)。"""

    def test_fixture_complete(self):
        self.assertEqual(len(EXT), 98)
        n = {}
        for x in EXT:
            n[x['rule']] = n.get(x['rule'], 0) + 1
        self.assertEqual(n, {'WC-NUM-FUNCTION': 20, 'WC-FUNCTION': 20, 'CUE-CONSTRUCTION': 18, 'SP-AMB': 15, 'WC-NUMBER': 13, 'SP-CUE-PRECISION': 5,
                             'SENSE-FORM-GATE': 4, 'WC-SEMANTIC-OVERLAP': 2, 'WC-ALT': 1})
        self.assertEqual(sum(1 for x in EXT if x['priority'] == 'P0'), 19)
        self.assertEqual(len(POS), 35)
        self.assertFalse({x['questionId'] for x in EXT} & {x['questionId'] for x in FIX}, '延伸與正式樣本不重疊')

    def test_no_original_defect_remains(self):
        same = [x['questionId'] for x in EXT if x['questionId'] in QS and L.question_hash(QS[x['questionId']]) == x['sha256']]
        self.assertEqual(same, [])

    def test_sp_amb(self):
        """SP-AMB 15 題：審查指出的教材外競爭字 (dingy、packet、race、sup、bin、cease、sustain、parcel、interfere、confess、span、slip、slit、reclaim) 使提示不唯一 → 不出題。"""
        for x in ext_by('SP-AMB'):
            self.assertNotIn(x['questionId'], QS, x['word'])
            s = skip_of(x['questionId'], 'spelling')
            self.assertEqual(s['reason'], 'hint-not-unique', x['word'])
            rivals = [w.strip() for w in re.split(r'[;/、]', re.sub(r'\([^)]*\)', '', x['competitors'])) if w.strip()]
            self.assertTrue(any(w in s.get('note', '') for w in rivals), (x['word'], s.get('note')))

    def test_cue_construction_and_precision(self):
        """CUE-CONSTRUCTION 18 題、SP-CUE-PRECISION 5 題：題幹附已核准搭配 (只遮住目標字)，解析說明完整搭配；不洩答。
        Remediation B：estimate、caution vt.、growl 拼字 (原 6 題競爭字) 改為 Howard 核准逐題暫緩 (D-08)，以暫緩紀錄斷言。"""
        held = [x['word'] for x in ext_by('CUE-CONSTRUCTION') + ext_by('SP-CUE-PRECISION') if x['questionId'] in RB_HOLDS]
        self.assertEqual(sorted(held), ['caution', 'estimate', 'growl'])
        for x in ext_by('CUE-CONSTRUCTION') + ext_by('SP-CUE-PRECISION'):
            if x['questionId'] in RB_HOLDS:
                assert_rb_hold(self, x['questionId'])
                continue
            q = QS.get(x['questionId'])
            self.assertIsNotNone(q, x['word'])
            m = re.search(r'\((?:搭配|固定片語|句型)：([^)]*)\)', q['questionText'])
            self.assertIsNotNone(m, (x['word'], q['questionText']))
            self.assertIn('___', m.group(1))
            self.assertNotIn(x['word'], m.group(1).lower().split())
            self.assertIn('題幹提示的', q['explanation'])
            cols = [c['text'] for c in CIX['senses'][sense_of(x['questionId'])][1].get('collocations') or []]
            self.assertTrue(any(re.sub(r'\b%s\b' % re.escape(x['word']), '___', c, flags=re.I) == m.group(1) for c in cols), (x['word'], m.group(1), cols))

    def test_sense_form_gate(self):
        """SENSE-FORM-GATE：thank (2 題，審查暫緩)、grocery 中翻英 (通用閘門) 不出題；salmon 題不再用教材另案審查中的 tropic 當誘答，
        全部中翻英也不用 grocery、tropic、thank (materialReview) 的待審字義當誘答。"""
        holds = {h['questionId']: h for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
        expect = {'thank': 'review-hold', 'grocery': 'sense-form-number-mixed'}
        for x in ext_by('SENSE-FORM-GATE'):
            if x['word'] == 'salmon':
                q = QS[x['questionId']]
                self.assertNotIn('tropic', opt_words(q))
                continue
            self.assertNotIn(x['questionId'], QS, x['word'])
            self.assertEqual(skip_of(x['questionId'], x['type'])['reason'], expect[x['word']], x['word'])
            h = holds.get(x['questionId'])
            self.assertIsNotNone(h, x['questionId'])
            self.assertNotIn('decision', h)
            self.assertTrue(h.get('materialReview'))
            self.assertEqual(h['reviewedSha256'], x['sha256'])
        review = {h['senseId'] for h in holds.values() if h.get('materialReview')}
        self.assertEqual(len(review), 3)
        for q in QS.values():
            if q['questionType'] == 'word-choice' and q['ruleVersion'] == D2_CUR:
                self.assertFalse({o['senseId'] for o in q['options'] if o['text'] != q['correctAnswer']} & review, q['questionId'])

    def test_wc_function(self):
        """WC-FUNCTION 20 題：限定詞正解只用限定詞誘答；then「當時的」只用時間定語；一般形容詞不用限定詞、時間定語；whereabouts 同類不足不出題。"""
        for x in ext_by('WC-FUNCTION'):
            q = QS.get(x['questionId'])
            w = x['word']
            if q is None:
                self.assertEqual(skip_of(x['questionId'], 'word-choice')['reason'], 'insufficient-function-compatible-distractors', w)
                continue
            opts = set(opt_words(q))
            if w in DETERMINERS:
                self.assertTrue(opts <= DETERMINERS_15, (w, opts))
            elif w == 'then':
                self.assertTrue(opts <= TEMPORAL, (w, opts))
            else:
                self.assertFalse(opts & (DETERMINERS | {'then'}), (w, opts))

    def test_wc_num_function(self):
        """WC-NUM-FUNCTION 20 題：數詞正解只用數詞誘答；quarter「一刻鐘」只用時間單位；plural 只用文法術語；even「偶數的」不用數詞；
        triple 動詞 (倍數動詞) 用動詞誘答、不用數詞／限定詞 (同級距沒有倍數動詞時用一般動詞，延伸 No.251 double v. 判定一般動詞誘答合法)；
        分數、倍數形容詞／副詞／名詞同類不足不出題。"""
        cardinal = GeneralRuleTests.CARDINAL
        grammar = set('singular plural noun verb adjective adverb pronoun preposition conjunction article tense vowel consonant syllable prefix suffix grammar clause'.split())
        for x in ext_by('WC-NUM-FUNCTION'):
            q = QS.get(x['questionId'])
            w = x['word']
            if q is None:
                self.assertEqual(skip_of(x['questionId'], 'word-choice')['reason'], 'insufficient-function-compatible-distractors', w)
                continue
            opts = set(opt_words(q))
            if w in cardinal:
                self.assertTrue(opts <= cardinal, (w, opts))
            elif w == 'quarter':
                self.assertTrue(opts <= TIME_UNITS, (w, opts))
            elif w == 'plural':
                self.assertTrue(opts <= grammar, (w, opts))
            else:
                self.assertFalse(opts & (GeneralRuleTests.SPECIAL - {'double', 'triple', 'quadruple'}), (w, opts))
                self.assertFalse(opts & DETERMINERS, (w, opts))
        removed = {(x['word'], x['source_stem'].split()[0]) for x in ext_by('WC-NUM-FUNCTION') if x['questionId'] not in QS}
        self.assertTrue({('half', 'n.'), ('twice', 'adv.'), ('double', 'adj.'), ('triple', 'adj.'), ('triple', 'n.')} <= removed, removed)

    def test_extended_pass_items_kept(self):
        """反向：延伸審查 318 題 pass (含 184 minor) 全部仍出題 (只因規則版本或內容改變而須重新審查，不因規則修正被誤排)。"""
        ext = {r['questionId']: r for r in EXT_PASS}
        gone = sorted(r['extendedNo'] for q, r in ext.items() if q not in QS)
        self.assertEqual(len(ext), 318)
        self.assertEqual(gone, [])

    def test_wc_number(self):
        """WC-NUMBER 13 題：複數詞形正解 (含不規則複數 bacteria、media、criteria) 的誘答全部是複數詞形。"""
        for x in ext_by('WC-NUMBER'):
            q = QS[x['questionId']]
            for o in q['options']:
                self.assertTrue(form_type(o) == 'plural' or '複數' in gloss_of(o['senseId']), (x['word'], o['text']))

    def test_wc_overlap_and_alt(self):
        """WC-SEMANTIC-OVERLAP：tactic 不再與 recipe、cultivate 不再與 formulate 同題；WC-ALT：out「熄滅的」不再與 off 同題。"""
        rival = {'tactic': 'recipe', 'cultivate': 'formulate', 'out': 'off'}
        for x in ext_by('WC-SEMANTIC-OVERLAP') + ext_by('WC-ALT'):
            q = QS[x['questionId']]
            self.assertNotIn(rival[x['word']], [o['text'] for o in q['options']], x['word'])

    def test_positive_controls(self):
        """35 個正常用法保護案例：全部仍出題、題幹及正解不變 (不因無關義項、未出現的競爭字或已有構式而排除)；內容若改變須重新審查。"""
        changed = []
        for x in POS:
            q = QS.get(x['questionId'])
            self.assertIsNotNone(q, (x['extendedNo'], x['word']))
            self.assertEqual(q['correctAnswer'], x['word'])
            self.assertEqual(q['questionText'], x['source_stem'], x['word'])
            if L.question_hash(q) != x['sha256']:
                changed.append(x['questionId'])
        self.assertEqual(len(changed), 35)          # 規則版本 1.3.0 使雜湊全部改變 → 全部須重新審查 (舊 pass 不沿用)

    def test_extended_competitors(self):
        """延伸審查新增 18 個共同競爭字：只用於排除 (選取時略過)，不改其他題型；永不列為可接受答案 (見 test_competitors_exclusion_only)。"""
        comp = [c for c in L.load_json(COMP_PATH)['competitors'] if 'D2 Extended' in c.get('evidence', '')]
        self.assertEqual(len(comp), 18)
        for c in comp:
            self.assertEqual((c.get('notFor'), c.get('matchMode'), c.get('exclusion')), (['listen-spell'], 'close', 'selection'), c['word'])
        words = {c['word'].lower() for c in comp}
        for q in QS.values():
            if q['questionType'] in ('spelling', 'cloze-typing', 'listen-spell'):
                acc = {a.lower() for a in q.get('acceptedAnswers') or []} | {v['text'].lower() for v in q.get('answerVariants') or [] if v.get('accepted')}
                self.assertFalse((acc - {q['correctAnswer'].lower()}) & words, q['questionId'])


class GeneralRuleTests(unittest.TestCase):
    """全部候選題 (不只 52 筆)：新規則的通用效果。"""

    CARDINAL = set('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen '
                   'nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion trillion dozen'.split())
    ORDINAL = set('first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth twentieth hundredth thousandth millionth quarter'.split())
    MULT = set('double triple quadruple twice thrice half twofold threefold'.split())
    SPECIAL = CARDINAL | ORDINAL | MULT

    def test_wc_number_gate_everywhere(self):
        """中翻英、拼字 1.3.0：同一字義並列單數義項與「(複數)」義項、答案為單數詞形的字義都不出題；
        反向：「常用複數／通常複數」只是用法說明 (direction、term、ruin、bound、coordinate、vocal、fume，延伸審查判定 pass)，單數答案照常出題。"""
        usage = re.compile(r'常用複數|通常複數|通常用複數|多用複數|用複數')
        kept_usage = set()
        for q in QS.values():
            if q['questionType'] not in ('word-choice', 'spelling') or q['ruleVersion'] != D2_CUR:
                continue
            g = gloss_of(q['senseId'])
            f = CIX['forms'].get(q.get('formId'))
            if f and f[1].get('formType') == 'plural':      # 答案本身是複數詞形 (media「媒體；媒介(複數)」)
                continue
            items = [i for i in re.split('[；;]', g) if i.strip()]
            strict = [i for i in items if re.search(r'[(（][^()（）]*複數[^()（）]*[)）]', i) and not usage.search(i)]
            if strict and len(strict) < len(items):
                self.fail((q['questionId'], g))
            if usage.search(g) and not q['correctAnswer'].endswith('s'):
                kept_usage.add(q['correctAnswer'])
        self.assertTrue({'direction', 'term', 'ruin', 'bound', 'coordinate', 'vocal', 'fume'} <= kept_usage, kept_usage)

    def test_cue_never_leaks_answer(self):
        """構式提示只遮住目標字：題幹提示中不含答案字。"""
        for q in QS.values():
            if q['questionType'] in ('word-choice', 'spelling') and q['ruleVersion'] == D2_CUR:
                m = re.search(r'\((?:搭配|固定片語|句型)：([^)]*)\)', q['questionText'])
                if m:
                    self.assertNotIn(q['correctAnswer'].lower(), m.group(1).lower().split(), q['questionId'])

    def test_no_numeral_distractor_for_regular_answer(self):
        """一般正解的中翻英 1.3.0 不用數詞、序數、倍數當誘答 (以不需理解字義就能排除)。"""
        bad = []
        for q in QS.values():
            if q['questionType'] == 'word-choice' and q['ruleVersion'] == D2_CUR and q['correctAnswer'] not in self.SPECIAL:
                hit = [w for w in opt_words(q) if w in self.SPECIAL and re.search(r'%s\((?:n|adj|adv)\.[^)]*[一二三百千萬兆倍半第]' % w, q['explanation'])
                       and not (w in TIME_UNITS and re.search('刻鐘|世紀|年|月|週|天|小時|分鐘|秒', gloss_of(q['senseId'])))]   # 時間單位正解 (century) 的時間單位誘答 (quarter「一刻鐘」)
                if hit:
                    bad.append((q['questionId'], hit))
        self.assertEqual(bad, [])

    def test_competitors_exclusion_only(self):
        """共同競爭字只用於排除：永遠不是任何候選題的正解、可接受答案或拼法變體 (正式詞表中的同形字除外)。"""
        comp = L.load_json(COMP_PATH)['competitors']
        new = [c for c in comp if 'D2 FINAL' in c.get('evidence', '')]
        self.assertEqual(len(new), 34)
        for c in new:
            self.assertEqual(c.get('notFor'), ['listen-spell'], c['word'])
            self.assertEqual(c.get('matchMode'), 'close', c['word'])
            self.assertEqual(c.get('exclusion'), 'selection', c['word'])
        words = {c['word'].lower() for c in new}
        for q in QS.values():
            if q['questionType'] in ('spelling', 'cloze-typing', 'listen-spell'):
                acc = {a.lower() for a in q.get('acceptedAnswers') or []} | {v['text'].lower() for v in q.get('answerVariants') or [] if v.get('accepted')}
                self.assertFalse((acc - {q['correctAnswer'].lower()}) & words, q['questionId'])

    def test_negative_controls(self):
        """反向測試：合法英美拼法仍接受；同一字詞其他獨立義項、5.1b 既有判斷不受影響。"""
        def variants(word):
            return [q for q in QS.values() if q['questionType'] == 'spelling' and q['correctAnswer'] == word]
        for w in ('checkup', 'cozy', 'characterize', 'recognize'):
            qs = variants(w)
            self.assertTrue(qs, w)
            self.assertTrue(all(any(v.get('accepted') for v in q.get('answerVariants') or []) for q in qs), w)
        # away、off 的其他獨立義項仍可出題，且不附構式提示 (不以詞形全域禁用；lot 另一義項是 H-1 熟字僻義，本來就不出 Derived 題)
        for word in ('away', 'off'):
            others = [q for q in QS.values() if q['questionType'] in ('word-choice', 'spelling') and q['correctAnswer'] == word and '___' not in q['questionText']]
            self.assertTrue(others, word)
        # 英翻中、聽音辨義、詞性辨識、配對、聽音拼字不改版：候選題與 v0.16.1 相同 (由全庫差異報告逐題核對；此處檢查數量)
        n = {}
        for q in QS.values():
            n[q['questionType']] = n.get(q['questionType'], 0) + 1
        self.assertEqual(n['meaning-choice'], 8943)
        # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：combine 列入同形異音字，聽音辨義、聽音拼字各 −1 (tests/phase5/test_phase51_d345.py 逐題核對)
        self.assertEqual(n['listening'], 3271)
        self.assertEqual(n['listen-spell'], 7834)
        self.assertEqual(n['pos-choice'], 8182)
        self.assertEqual(n['matching'], 853)

    def test_no_question_id_hardcoded_in_engine(self):
        """不以題目 ID 繞過問題：引擎及登錄檔不含題目 ID；構式提示登錄以詞形＋詞性＋已核准中文字義對應。"""
        src = (ROOT / 'tools' / 'build_derived.mjs').read_text(encoding='utf-8')
        self.assertIsNone(re.search(r'Q-CEEC108-L\d-\d{4}', src))
        reg = L.load_json(CUE_PATH)
        self.assertIsNone(re.search(r'Q-CEEC108|CEEC108-L\d-\d{4}-S\d{3}', json.dumps(reg, ensure_ascii=False)))
        for r in reg['entries']:
            hits = [s for s, (e, s_) in CIX['senses'].items() if s_.get('meaningZh') == r['meaningZh'] and s_.get('pos') == r['pos']]
            self.assertTrue(hits, r['word'])
            if r['action'] == 'cue':
                cols = {c['text'] for s in hits for c in CIX['senses'][s][1].get('collocations') or []}
                self.assertIn(r['collocation'], cols, r['word'])


class BackfillRecordTests(unittest.TestCase):
    """正式回填紀錄：867 題逐題保存；本階段不授權任何 D2 題目。"""

    def test_record(self):
        rec = L.load_json(RECORD_PATH)
        self.assertEqual(rec['batch'], 'D2')
        self.assertEqual(rec['seed'], '20261215-phase5-1a')
        s = rec['summary']
        self.assertEqual(s['reviewed'], 867)
        self.assertEqual(s['decisions'], {'pass': 815, 'rule-fix': 49, 'hold': 3})
        self.assertEqual(s['stale'], 0)
        self.assertEqual(s['schemaFailed'], 0)
        self.assertEqual(len(rec['units']), 12)
        self.assertEqual([(u['level'], u['ruleId']) for u in rec['units'] if u['gatePassed']], [(6, 'R-word-choice')])
        self.assertTrue(all(u.get('howardDecision') is None for u in rec['units']))
        body = {k: v for k, v in rec.items() if k != 'recordSha256'}
        self.assertEqual(rec['recordSha256'], '4163b7036ad734d873e558d8b306f5686964c820e1b711781ee62851953f870c')
        self.assertTrue(body)

    def test_old_decisions_invalid_after_rule_change(self):
        """規則改版後舊判定全部失效 (雜湊不一致)，不可沿用。"""
        rec = L.load_json(RECORD_PATH)
        still = [i['questionId'] for i in rec['items'] if i['questionId'] in QS and L.question_hash(QS[i['questionId']]) == i['sha256']]
        self.assertEqual(still, [])

    def test_no_d2_authorization(self):
        # 舊 D2_FINAL 紀錄 (4163b703…，規則改版後全部失效) 沒有用於任何授權；Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)
        # 後，1.2.0 以外的中翻英、拼字授權＝HOWARD_D2_AUTHORIZATION.json 所列 16,531 題 (questionId＋sha256 完全相同)
        d2 = {qid: sha for qid, (rid, ver, sha) in AUTH.items() if rid in ('R-word-choice', 'R-spelling') and ver != '1.2.0'}
        self.assertEqual(d2, D2_AUTH)
        old = L.load_json(RECORD_PATH)['recordSha256']
        self.assertFalse([a for a in RULES['authorized'] if old in ((a.get('levelGrant') or {}).get('recordSha256'), (a.get('reviewRecord') or {}).get('recordSha256'))])


if __name__ == '__main__':
    unittest.main()
