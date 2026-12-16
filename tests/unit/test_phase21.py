"""
Phase 2.1 單元測試：Authored 40 題修訂、Derived 規則 1.1.0 (多義詞形語境、配對單義、分詞邊界、審查暫緩)、
未核准題不進正式資料及離線清單 (python3 -m unittest discover -s tests/unit -p 'test_*.py')
所有建置都在暫存資料夾進行，不會修改 repo。
"""
import collections, json, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

PATCH = ROOT / 'content' / 'review' / 'phase2-1' / 'authored_question_patch.json'
CREV = ROOT / 'content' / 'review' / 'phase2-1' / 'content_revision_record.json'
RREV = ROOT / 'content' / 'review' / 'phase2-1' / 'rationale_revision_record.json'


def run(*cmd, cwd=ROOT):
    return subprocess.run(list(cmd), cwd=cwd, capture_output=True, text=True)


def active_docs(pilot=True):
    docs = [L.load_json(p) for p in sorted((ROOT / 'content' / 'batches').glob('L*/B-L?-000*.json' if pilot else 'L*/*.json'))]
    sup = {b for d in docs for b in d.get('supersedes') or []}
    return [d for d in docs if d['batchId'] not in sup]


def authored():
    return [q for p in sorted((ROOT / 'content' / 'questions').glob('L*/QB-L?-000*.json')) for q in L.load_json(p)['questions']]


FINAL = ROOT / 'content' / 'review' / 'phase2-1' / 'final_patch_record.json'
STAGE1 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'HOWARD_STAGE1_AUTHORIZATION.json')['questions'])   # Howard 2026-12-15 19:40 逐題授權 990 題
STAGE2 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1b' / 'HOWARD_STAGE2_AUTHORIZATION.json')['questions'])   # Howard 2026-12-15 22:25 豁免 TTS 實機驗收，逐題授權聽力 182 題
D2 = sorted(x['questionId'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1-d2' / 'HOWARD_D2_AUTHORIZATION.json')['questions'])   # Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)：12 單位整級授權 16,531 題
# Pilot 定稿後才發生、只同步 dependsOn 修訂號的教材修訂紀錄 (依時間先後)
LATER_DEP_RECORDS = [ROOT / 'content' / 'review' / 'phase4-remediation-r10' / 'content_revision_record.json']


def undo_later_deps(q):
    late = {}
    for p in LATER_DEP_RECORDS:
        if p.exists():
            for u in L.load_json(p).get('authoredDependsOnUpdates') or []:
                late.setdefault((u['questionId'], u['dependsOnId']), u['revisionFrom'])
    for d in q.get('dependsOn') or []:
        d['revision'] = late.get((q['questionId'], d['id']), d['revision'])
    return q


# Pilot 定稿後才發生的整題修訂 (Howard 核准；依時間先後)。比對 Phase 2.1 修訂鏈前先還原為修訂前狀態
LATER_QREV_RECORDS = [ROOT / 'content' / 'review' / 'phase4-final-remediation' / 'pilot_question_revision_record.json']


def undo_later_question_revisions(q):
    """q 已去除核准欄位並還原 dependsOn 同步；依紀錄 (由新到舊) 核對 sha256After 後還原為 before。"""
    for p in reversed(LATER_QREV_RECORDS):
        if p.exists():
            c = next((x for x in L.load_json(p)['changes'] if x['questionId'] == q['questionId']), None)
            if c:
                assert L.question_hash(q) == c['sha256After'], q['questionId']
                q = json.loads(json.dumps(c['before']))
    return q


def before_final():
    """Pilot 100 最終核准前的狀態：去除核准欄位 (approved → ai-reviewed)，還原 Pilot 定稿後的整題修訂，並依 final_patch_record 還原 28 題最終修訂。
    Phase 2.1 各輪修訂的測試以這個狀態核對；最終修訂及核准另見 test_pilot100.py。"""
    fin = {c['questionId']: c for c in L.load_json(FINAL)['changes']}
    out = []
    for q in authored():
        q = undo_later_deps(json.loads(json.dumps(q)))
        r = q['review']
        if r.get('status') == 'approved':
            r['status'] = 'ai-reviewed'; r.pop('approvedBy', None); r.pop('approvedAt', None)
        q = undo_later_question_revisions(q)
        c = fin.get(q['questionId'])
        if c:
            assert L.question_hash(q) == c['sha256After'], q['questionId']
            q = c['before']
        out.append(q)
    return out


class AuthoredRevisionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.patch = L.load_json(PATCH)
        cls.chg = {c['questionId']: c for c in cls.patch['changes']}
        cls.qs = before_final()
        cls.rat = {c['questionId']: c for c in L.load_json(RREV)['changes']}
        cls.depfix = {(u['questionId'], u['dependsOnId']): u['revisionFrom'] for u in L.load_json(CREV)['authoredDependsOnUpdates']}

    def test_single_bank_per_level(self):
        # 原題庫與修訂題庫不可同時存在 (修訂已就地套用，批次 ID 不變)
        files = sorted(p.name for p in (ROOT / 'content' / 'questions').glob('L*/QB-L?-000*.json'))
        self.assertEqual(files, [f'QB-L{n}-000.json' for n in range(1, 7)])

    def test_ids_and_revisions(self):
        ids = [q['questionId'] for q in self.qs]
        self.assertEqual(len(ids), 300)
        self.assertEqual(set(ids), set(self.patch['questionIdsProposedForApproval']))
        self.assertEqual(len(self.chg), 40)
        for q in self.qs:
            c = self.chg.get(q['questionId'])
            rc = self.rat.get(q['questionId'])
            if q['questionId'] == 'Q-CEEC108-L4-0051-S002-GM01':
                self.assertEqual((q['source'], q['review']['revision']), ('revised', 1))   # Howard 核定整題修訂
            elif rc:
                # 誘答解析修訂：只改誘答 rationaleZh，revision +1，source revised
                self.assertNotIn(q['questionId'], self.chg)
                self.assertEqual(q['review']['revision'], rc['revisionFrom'] + 1)
                self.assertEqual(q['source'], 'revised')
                o = {x['key']: x for x in q['options']}
                for e in rc['edits']:
                    self.assertNotEqual(e['key'], q['correctOptionKey'])
                    self.assertEqual(o[e['key']]['rationaleZh'], e['after'])
            elif c:
                # 教材修訂只更新 dependsOn 修訂號；還原後必須與修訂提案完全相同
                undo = json.loads(json.dumps(q))
                for d in undo['dependsOn']:
                    d['revision'] = self.depfix.get((q['questionId'], d['id']), d['revision'])
                self.assertEqual(undo, c['replacement'])
                self.assertEqual(q['review']['revision'], c['expectedRevision'] + 1)
                self.assertEqual(q['source'], 'revised')
            else:
                self.assertEqual(q['review']['revision'], 0)
                self.assertEqual(q['source'], 'authored')
            self.assertEqual(q['review']['status'], 'ai-reviewed', '未經 Howard 核准不得改成 approved')

    def test_answer_balance_and_gsat_length(self):
        self.assertEqual(collections.Counter(q['correctOptionKey'] for q in self.qs), {'A': 75, 'B': 75, 'C': 75, 'D': 75})
        self.assertEqual(len({q['questionText'] for q in self.qs}), 300)
        import re
        for q in self.qs:
            if q['questionType'] == 'gsat-mock':
                n = len(re.findall(r"[A-Za-z]+(?:['’-][A-Za-z]+)*|_____", q['questionText']))
                self.assertTrue(20 <= n <= 25, (q['questionId'], n))

    def test_validator_and_dependencies(self):
        cix = L.content_index(active_docs())
        rules = L.load_json(ROOT / 'content' / 'quiz-rules.json')
        for p in sorted((ROOT / 'content' / 'questions').glob('L*/QB-L?-000*.json')):
            iss = L.Issues()
            L.validate_questions(L.load_json(p), cix, rules, iss)
            self.assertEqual(iss.errors, [], p.name)
        for q in authored():   # 現行題目 (含 Pilot 定稿後只同步 dependsOn 的教材修訂) 必須引用現行教材修訂號
            for d in q['dependsOn']:
                self.assertEqual(L.current_revision(cix, d['id']), d['revision'], (q['questionId'], d['id']))

    def test_four_flagged_questions_revised(self):
        for qid in ('Q-CEEC108-L4-0003-S003-RS01', 'Q-CEEC108-L6-0033-S002-GM01', 'Q-CEEC108-L5-0608-S002-GM01', 'Q-CEEC108-L1-0117-S006-PR01'):
            self.assertIn(qid, self.chg)
        q = {x['questionId']: x for x in self.qs}
        self.assertNotIn('cropped', [o['text'] for o in q['Q-CEEC108-L6-0033-S002-GM01']['options']])
        self.assertNotIn('minor', [o['text'] for o in q['Q-CEEC108-L5-0608-S002-GM01']['options']])
        self.assertNotIn('under', [o['text'] for o in q['Q-CEEC108-L1-0117-S006-PR01']['options']])


class RationaleRevisionTests(unittest.TestCase):
    def test_counts_and_holds(self):
        rr = L.load_json(RREV)
        self.assertEqual(rr['applied'], 251)
        self.assertEqual(sum(len(c['edits']) for c in rr['changes']), 753)
        self.assertEqual(rr['conflicts'], [])
        pilot_ids = {q['questionId'] for q in authored()}
        self.assertEqual([h for h in L.load_json(ROOT / 'content' / 'authored-holds.json')['holds'] if h['questionId'] in pilot_ids], [])   # Pilot 題目沒有暫緩
        revs = collections.Counter((x['source'], x['review']['revision']) for x in before_final())
        self.assertEqual(revs, {('revised', 1): 292, ('authored', 0): 8})

    def test_gm01_revision(self):
        qr = L.load_json(ROOT / 'content' / 'review' / 'phase2-1' / 'question_revision_record.json')
        self.assertEqual(qr['decidedBy'], 'Howard Chang')
        q = next(x for x in before_final() if x['questionId'] == 'Q-CEEC108-L4-0051-S002-GM01')
        self.assertEqual(L.question_hash(q), qr['changes'][0]['sha256After'])
        self.assertEqual([o['text'] for o in q['options']], ['credit', 'license', 'protect', 'appropriate'])
        self.assertEqual((q['correctOptionKey'], q['correctAnswer']), ('D', 'appropriate'))
        self.assertTrue(all(o.get('rationaleZh') for o in q['options'] if o['key'] != 'D'))
        self.assertTrue(q['explanation'].startswith('appropriate'))
        self.assertEqual(q['review'], {**q['review'], 'status': 'ai-reviewed', 'revision': 1})

    def test_held_question_cannot_be_approved(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-p21h-'))
        try:
            shutil.copytree(ROOT / 'content', tmp / 'content')
            hp = tmp / 'content' / 'authored-holds.json'
            d = L.load_json(hp)
            d['holds'] = [{'questionId': 'Q-CEEC108-L4-0051-S002-GM01', 'reasonZh': '測試'}]
            hp.write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
            p = tmp / 'content' / 'questions' / 'L4' / 'QB-L4-000.json'
            r = run(sys.executable, 'tools/approve_batch.py', str(p), '--by', 'Howard Chang', '--ids', 'Q-CEEC108-L4-0051-S002-GM01', '--dry-run')
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn('核准 0 題', r.stdout)
            self.assertIn('審查暫緩', r.stdout)
        finally:
            shutil.rmtree(tmp)


class Round4Tests(unittest.TestCase):
    def test_question_level_authorization_not_inherited(self):
        """逐題授權：同級別新增或內容改變的配對題不沿用授權"""
        tmp = Path(tempfile.mkdtemp(prefix='v6k-p21m-'))
        try:
            shutil.copytree(ROOT / 'content', tmp / 'content')
            p = tmp / 'content' / 'derived' / 'L6' / 'QB-L6-908.json'
            d = L.load_json(p)
            # 兩題已授權的 L6 配對題 (依 ID 取，不依檔案內順序)
            byid = {q['questionId']: i for i, q in enumerate(d['questions'])}
            i0, i1 = byid['Q-CEEC108-L6-0058-S001-MAD01'], byid['Q-CEEC108-L6-0065-S001-MAD01']
            d['questions'] = [d['questions'][i0], d['questions'][i1]] + [q for i, q in enumerate(d['questions']) if i not in (i0, i1)]
            d['questions'][0]['explanation'] += '。'      # 內容改變 (雜湊不同)
            extra = json.loads(json.dumps(d['questions'][1]))
            extra['questionId'] = 'Q-CEEC108-L6-0127-S001-MAD01'   # 新增題 (不在授權清單)
            p.write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
            sys.path.insert(0, str(ROOT / 'tools'))
            import build_data as B
            rules = L.load_json(tmp / 'content' / 'quiz-rules.json')
            self.assertFalse(B.rule_authorized(rules, 6, 'R-matching', '1.1.0', d['questions'][0]))
            self.assertTrue(B.rule_authorized(rules, 6, 'R-matching', '1.1.0', d['questions'][1]))
            self.assertFalse(B.rule_authorized(rules, 6, 'R-matching', '1.1.0', extra))
            self.assertFalse(B.rule_authorized(rules, 4, 'R-matching', '1.1.0', d['questions'][1]))
        finally:
            shutil.rmtree(tmp)

    def test_spring_variants_accepted(self):
        # Phase 5.1a：spring S004／S005 是熟字僻義，第一階段依 H-1 不產生 Derived 題 (略過原因 rare-sense-excluded-h1)；
        # Howard 的 sprung 決定保留在 derived-answer-variants.json，日後開放時沿用 (tests/phase5 以暫存副本開放驗證)。
        qs = {q['questionId']: q for p in (ROOT / 'content' / 'derived').glob('L1/*.json') for q in L.load_json(p)['questions']}
        dec = {v['questionId']: v for v in L.load_json(ROOT / 'content' / 'derived-answer-variants.json')['variants']}
        js = ("import { checkTyped } from './js/quiz/answer.js';"
              "const acc = JSON.parse(process.argv[1]);"
              "console.log(JSON.stringify(['sprang','sprung','Sprung','spring','sprunk'].map(x => checkTyped(x, acc).correct)));")
        for qid in ('Q-CEEC108-L1-0819-S004-CTD01', 'Q-CEEC108-L1-0819-S005-CTD01'):
            self.assertNotIn(qid, qs)
            self.assertEqual((dec[qid]['text'], dec[qid]['decidedBy']), ('sprung', 'Howard Chang'))
            r = run('node', '--input-type=module', '-e', js, json.dumps(['sprang', dec[qid]['text']]))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(json.loads(r.stdout.strip().splitlines()[-1]), [True, True, True, False, False])

    def test_state_examples(self):
        rec = L.load_json(ROOT / 'content' / 'review' / 'phase2-1' / 'content_revision_record.json')
        st = {c['senseId']: c for c in rec['changes'] if c['senseId'].startswith('CEEC108-L2-0842')}
        self.assertEqual(sorted(st), ['CEEC108-L2-0842-S005', 'CEEC108-L2-0842-S006'])
        ids = {q['questionId'] for p in (ROOT / 'content' / 'derived').glob('L2/*.json') for q in L.load_json(p)['questions']}
        self.assertIn('Q-CEEC108-L2-0842-S005-MCD01', ids)
        self.assertIn('Q-CEEC108-L2-0842-S006-MCD01', ids)
        self.assertIn('Q-CEEC108-L2-0842-S006-CTD01', ids)
        self.assertNotIn('Q-CEEC108-L2-0842-S005-CTD01', ids, '新例句含 States，自動檢查判定洩漏答案')


class ContentRevisionTests(unittest.TestCase):
    """Howard 同意的 4 項教材修訂：保留 ID、revision +1、重新核准、題目 dependsOn 跟著更新"""

    def test_revisions_applied(self):
        rec = L.load_json(CREV)
        self.assertEqual(rec['decidedBy'], 'Howard Chang')
        prop = L.load_json(ROOT / rec['proposalFile'])['proposals']
        cix = L.content_index(active_docs())
        self.assertEqual(len(cix['senses']), 321)
        for c in rec['changes']:
            e, s = cix['senses'][c['senseId']]
            self.assertTrue(L.is_approved(s), c['senseId'])
            self.assertEqual(s['review']['revision'], c['revisionTo'])
            self.assertEqual(c['revisionTo'], c['revisionFrom'] + 1)
            for p in [x for x in prop if x['senseId'] == c['senseId']]:
                if p['field'] == 'meaningZh':
                    self.assertEqual(s['meaningZh'], p['suggestedEnOrMeaning'])
                else:
                    ex = next(x for x in s['examples'] if x['exampleId'] == f"{c['senseId']}-{p['field']}")
                    self.assertEqual((ex['en'], ex['zh']), (p['suggestedEnOrMeaning'], p['suggestedZh']))
        ids = {d['id'] for q in authored() for d in q['dependsOn']}
        for c in rec['changes']:
            for q in authored():
                for d in q['dependsOn']:
                    if d['id'] == c['senseId'] or d['id'].startswith(c['senseId'] + '-'):
                        self.assertEqual(d['revision'], c['revisionTo'], (q['questionId'], d['id']))
        self.assertTrue(ids)


class DerivedPolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.qs = [q for p in sorted((ROOT / 'content' / 'derived').glob('L*/*.json')) for q in L.load_json(p)['questions']]
        cls.cix = L.content_index(active_docs(pilot=False))
        groups = collections.defaultdict(set)
        for sid, (e, s) in cls.cix['senses'].items():
            if L.is_approved(s):
                f = cls.cix['forms'][s['formId']][1]
                groups[f['text'].lower()].add(s.get('senseGroupId') or sid)
        cls.poly = {w for w, g in groups.items() if len(g) > 1}
        cls.holds = {h['questionId'] for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}

    def word(self, sid):
        s = self.cix['senses'][sid][1]
        return self.cix['forms'][s['formId']][1]['text'].lower()

    def test_polysemous_forms_need_context(self):
        mc = [q for q in self.qs if q['questionType'] == 'meaning-choice']
        self.assertTrue(mc)
        for q in mc:
            if self.word(q['senseId']) in self.poly:
                self.assertIn('highlight', q, q['questionId'])
                self.assertIn('exampleId', q, q['questionId'])
                self.assertIn(q['exampleId'], [d['id'] for d in q['dependsOn']])
        for q in self.qs:
            if q['questionType'] == 'listening':
                self.assertNotIn(self.word(q['senseId']), self.poly, q['questionId'])
            if q['questionType'] == 'matching':
                for p in q['pairs']:
                    self.assertNotIn(p['en'].lower(), self.poly, q['questionId'])

    def test_rule_versions(self):
        rules = {r['ruleId']: r['version'] for r in L.load_json(ROOT / 'content' / 'quiz-rules.json')['rules']}
        # R-matching 維持 1.1.0 (4 組授權不失效)
        self.assertEqual(rules['R-matching'], '1.1.0')
        # Phase 5.1b (D1 Pilot 共同規則修正)：英翻中／聽音辨義 1.3.0；中翻英、拼字類、詞性辨識 1.2.0
        for rid in ('R-meaning-choice', 'R-listening'):
            self.assertEqual(rules[rid], '1.3.0')
        for rid in ('R-listen-spell', 'R-cloze-typing', 'R-pos-choice'):
            self.assertEqual(rules[rid], '1.2.0')
        # Phase 5.1 D2 Remediation：中翻英、拼字 1.3.0；Remediation A (Howard 2026-12-16 核准) 再改為 1.4.0；
        # Remediation B (Howard 2026-12-16 18:46 台北核准 D-01～D-19) 再改為 1.5.0 (引擎 1.6.0)
        # (v0.16.1 授權的 1.2.0 固定題以 pinnedVersions 保留，授權雜湊不變；1.3.0／1.4.0 從未授權任何題目，不保留)
        pv = {r['ruleId']: r.get('pinnedVersions') for r in L.load_json(ROOT / 'content' / 'quiz-rules.json')['rules']}
        for rid in ('R-spelling', 'R-word-choice'):
            self.assertEqual(rules[rid], '1.5.0')
            self.assertEqual(pv[rid], ['1.2.0'])
        auth = L.load_json(ROOT / 'content' / 'quiz-rules.json')['authorized']
        # 原 4 組配對逐題授權 (R-matching 1.1.0，L3／L5／L6) 不變；v0.16.1 起加上 Howard 逐題授權的 990 題、v0.16.2 聽力 182 題；
        # Phase 5.1 D2 (Howard 2026-12-17 06:22:30 台北)：12 筆整級授權 (只有 D2 中翻英、拼字 1.5.0，批次 D2)，其他一律逐題授權
        self.assertTrue({(3, 'R-matching', '1.1.0'), (5, 'R-matching', '1.1.0'), (6, 'R-matching', '1.1.0')} <= {(a['level'], a['ruleId'], a['version']) for a in auth})
        self.assertTrue(all(a.get('questions') for a in auth))
        lg = [a for a in auth if a.get('levelGrant')]
        self.assertEqual(sorted((a['level'], a['ruleId'], a['version'], a['levelGrant']['batch']) for a in lg),
                         sorted((n, r, '1.5.0', 'D2') for n in range(1, 7) for r in ('R-word-choice', 'R-spelling')))
        # Phase 5.1 D2：中翻英、拼字改版後，已授權題可固定在 pinnedVersions 列出的舊版本 (1.2.0)，其他規則的授權版本仍等於目前版本
        self.assertTrue(all(a['version'] == rules[a['ruleId']] or a['version'] in (pv[a['ruleId']] or []) for a in auth))
        self.assertEqual(sorted(x['questionId'] for a in auth for x in a['questions']),
                         sorted(['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01'] + STAGE1 + STAGE2 + D2))
        auth_ids = {x['questionId']: x['sha256'] for a in auth for x in a['questions']}
        for q in self.qs:
            if q['ruleVersion'] != rules[q['ruleId']]:      # 只有已授權且雜湊相同的固定題可以用保留版本
                self.assertIn(q['ruleVersion'], pv[q['ruleId']] or [], q['questionId'])
                self.assertEqual(auth_ids.get(q['questionId']), L.question_hash(q), q['questionId'])

    def test_holds_not_generated(self):
        # 11 筆 (Phase 4／5.1a) ＋ Phase 5.1b casual S002 例句相關 3 筆＋5.1b Final 現階段暫不開放 39 筆 (審查暫緩只能新增)
        # ＋Phase 5.1 D2 審查暫緩 6 筆 (grocery、tropic、thank 教材詞形另案審查；正式 No.427／800／862、延伸 No.21／239／272)
        # ＋Remediation A D-20 拼字暫緩 5 筆 (race、drip、horrible、weird、surge；只附加，附原始 SHA-256 及恢復條件)
        # ＋Remediation B D-08 逐題暫緩 24 筆 (Howard 2026-12-16 18:46 台北核准；原 64 筆保留，只附加；
        #   perfect 由候選不足自動停出，不列入 holds)
        # ＋D2 Final Targeted Closure 逐題暫緩 1 筆 (miniature 拼字；Howard 2026-12-16 22:59 台北核准，只附加)
        # ＋D2 Main Sync 逐題暫緩 1 筆 (overturn 拼字；Howard 2026-12-17 04:58 台北核准，只附加)
        self.assertEqual(len(self.holds), 90)
        self.assertTrue({'Q-CEEC108-L3-0131-S002-MCD01', 'Q-CEEC108-L3-0131-S002-CTD01', 'Q-CEEC108-L3-0131-S002-POD01'} <= self.holds)
        self.assertFalse(self.holds & {q['questionId'] for q in self.qs})

    def test_participle_boundary(self):
        js = ("import { participleOfVerb, loadApproved } from './tools/build_derived.mjs';"
              "const ix = loadApproved('content');"
              "console.log(JSON.stringify(['interested','building','tired','spring','bed','king','studied'].map(w => participleOfVerb(ix, w))));")
        r = run('node', '--input-type=module', '-e', js)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout.strip().splitlines()[-1]), [True, True, True, False, False, False, True])

    def test_context_runtime_mapping(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-p21-'))
        try:
            shutil.copytree(ROOT / 'content', tmp / 'content')
            rp = tmp / 'content' / 'quiz-rules.json'    # 只測執行期轉換：關閉 Phase 5.1a 審查紀錄要求 (流程另測)
            rd = L.load_json(rp)
            rd['authorizationPolicy']['requireReviewRecord'] = False
            rp.write_text(json.dumps(rd, ensure_ascii=False), encoding='utf-8')
            r = run(sys.executable, 'tools/authorize_rules.py', '--content', str(tmp / 'content'), '--by', 'Howard Chang', '--levels', '1', '--rules', 'R-meaning-choice')
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            r = run(sys.executable, 'tools/build_data.py', '--content', str(tmp / 'content'), '--out', str(tmp / 'data'), '--quiet')
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            qs = L.load_runtime_quiz(tmp / 'data')['quiz/L1/meaning-choice.json']
            ctx = [q for q in qs if q.get('context')]
            self.assertTrue(ctx)
            for q in ctx:
                s, (a, b) = q['context']['sentence'], q['context']['spans'][0]
                self.assertEqual(s[a:b].lower(), q['highlight'].lower())
                self.assertNotIn(' ', q['questionText'])
        finally:
            shutil.rmtree(tmp)


class OfficialDataIsolationTests(unittest.TestCase):
    def test_no_unapproved_questions_in_data_or_offline(self):
        m = L.load_json(ROOT / 'data' / 'manifest.json')
        # Pilot 100：300 題經 Howard 以核准工具正式核准；之後的正式批次 (Phase 4 起) 也只有核准題進入 data
        every = [q for p in sorted((ROOT / 'content' / 'questions').glob('L*/*.json')) for q in L.load_json(p)['questions']]
        appr = sorted(q['questionId'] for q in every if L.is_approved(q))
        self.assertEqual(len([q for q in authored() if L.is_approved(q)]), 300)
        self.assertEqual(m['counts']['approvedQuestions'], len(appr))
        # v0.16.1：994；v0.16.2：1,176；Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)：17,707
        self.assertEqual(m['counts']['derivedQuestions'], 4 + len(STAGE1) + len(STAGE2) + len(D2))
        got = sorted(q['questionId'] for q in L.runtime_questions(ROOT / 'data'))
        self.assertEqual(got, sorted(appr + ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01'] + STAGE1 + STAGE2 + D2))
        holds = {h['questionId'] for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
        self.assertFalse(holds & set(got))
        sw = (ROOT / 'sw.js').read_text(encoding='utf-8')
        self.assertNotIn("'content/", sw)
        self.assertNotIn('"content/', sw)
        self.assertNotIn('QB-L', sw)


if __name__ == '__main__':
    unittest.main()
