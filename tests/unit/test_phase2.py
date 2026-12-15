"""
Phase 2 單元測試：試行教材整合、授權紀錄、300 題 authored 題庫、Derived 組題引擎及建置工具
(python3 -m unittest discover -s tests/unit -p 'test_*.py')
所有改動都在暫存資料夾的 content/ 副本進行，不會修改 repo。
"""
import re
import collections, copy, json, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402
import build_data as B  # noqa: E402

PATCH = ROOT / 'content' / 'review' / 'phase2-1' / 'authored_question_patch.json'
CREV = ROOT / 'content' / 'review' / 'phase2-1' / 'content_revision_record.json'
MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01']
VARIANTS = {v['questionId']: v['text'] for v in L.load_json(ROOT / 'content' / 'derived-answer-variants.json')['variants']}
RECORD = ROOT / 'content' / 'review' / 'phase2-pilot' / 'teacher_authorization_record.json'
# Pilot 定稿後才發生、只同步 dependsOn 修訂號的教材修訂紀錄 (依時間先後)
LATER_DEP_ARGS = [a for p in [ROOT / 'content' / 'review' / 'phase4-remediation-r10' / 'content_revision_record.json'] if p.exists()
                  for a in ('--later-depends-on-updates', str(p))]
# Pilot 定稿後才發生的整題修訂紀錄 (Howard 核准；依時間先後)，接在授權修訂鏈最後
LATER_QREV_ARGS = [a for p in [ROOT / 'content' / 'review' / 'phase4-final-remediation' / 'pilot_question_revision_record.json'] if p.exists()
                   for a in ('--question-revisions', str(p))]


def active_docs(content=ROOT / 'content', pilot=True):
    docs = [L.load_json(p) for p in sorted((content / 'batches').glob('L*/B-L?-000*.json' if pilot else 'L*/*.json'))]   # Pilot 100 基準 (其他正式批次另有檢查)
    sup = {b for d in docs for b in d.get('supersedes') or []}
    return [d for d in docs if d['batchId'] not in sup], docs


PILOT_ONLY = all(re.match(r'^B-L[1-6]-000', p.name) for p in (ROOT / 'content' / 'batches').glob('L*/*.json'))


def run(*cmd, cwd=ROOT):
    return subprocess.run(list(cmd), cwd=cwd, capture_output=True, text=True)


def tmp_content():
    d = Path(tempfile.mkdtemp(prefix='v6k-p2-'))
    shutil.copytree(ROOT / 'content', d / 'content')
    pre_stage1_authorization(d / 'content')
    return d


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


def legacy_auth_policy(content):
    """暫存副本關閉 Phase 5.1a「授權必須附審查紀錄」，只測試授權雜湊快照、退回、改版失效等底層機制
    (審查紀錄流程另由 tests/phase5/test_phase51a.py 測試)。"""
    rp = content / 'quiz-rules.json'
    rd = L.load_json(rp)
    rd['authorizationPolicy']['requireReviewRecord'] = False
    rp.write_text(json.dumps(rd, ensure_ascii=False), encoding='utf-8')


def active_batch_path(content, lv, prefix):
    """某級某系列 (如 B-L1-000) 目前生效的批次檔 (排除已被 supersedes 取代的舊版)。"""
    paths = sorted((content / 'batches' / f'L{lv}').glob(f'{prefix}*.json'))
    docs = {x: L.load_json(x) for x in paths}
    sup = {b for d in docs.values() for b in d.get('supersedes') or []}
    act = [x for x, d in docs.items() if d['batchId'] not in sup]
    assert len(act) == 1, act
    return act[0]


class PilotContentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.active, cls.all = active_docs()

    def test_counts(self):
        ents = [e for d in self.active for e in d['entries']]
        senses = [s for e in ents for s in e['senses']]
        self.assertEqual(len(self.active), 6)
        self.assertEqual(len(ents), 100)
        self.assertEqual(sum(len(e['forms']) for e in ents), 111)
        self.assertEqual(len(senses), 321)
        self.assertEqual(sum(len(s.get('examples') or []) for s in senses), 390)
        # 743 組 + 全字庫補修 (phase4-remediation-r10) 為 spring S005、neither S001 各補 1 組
        self.assertEqual(sum(len(s.get('collocations') or []) for s in senses), 745)
        self.assertEqual(sum(1 for s in senses if (s.get('officialPosException') or {}).get('decision') == 'include'), 7)
        self.assertEqual(sum(1 for s in senses if s.get('isRareSense') and s.get('rareSenseStatus') == 'confirmed'), 90)
        self.assertEqual(sum(1 for s in senses if s.get('rareSenseStatus') == 'rejected'), 30)

    def test_all_pilot_senses_approved_by_howard(self):
        for d in self.active:
            for e in d['entries']:
                self.assertTrue(L.is_approved(e), e['entryId'])
                for f in e['forms']:
                    self.assertTrue(L.is_approved(f), f['formId'])
                for s in e['senses']:
                    self.assertTrue(L.is_approved(s), s['senseId'])
                    exc = s.get('officialPosException')
                    if exc:
                        self.assertEqual((exc['decision'], exc['decidedBy']), ('include', 'Howard Chang'))

    def test_original_batches_superseded_and_ids_preserved(self):
        orig = [d for d in self.all if not re.search(r'-R\d{2}$', d['batchId'])]
        self.assertEqual(len(orig), 6)
        for o in orig:
            self.assertNotIn(L.status_of(o['entries'][0]), ('approved',))
        def ids(ds):
            out = set()
            for d in ds:
                for e in d['entries']:
                    out.add(e['entryId']); out.update(f['formId'] for f in e['forms'])
                    for s in e['senses']:
                        out.add(s['senseId']); out.update(x['exampleId'] for x in s.get('examples') or [])
                        out.update(c['collocationId'] for c in s.get('collocations') or [] if c.get('collocationId'))
            return out
        self.assertTrue(ids(orig) <= ids(self.active), '原始 ID 必須全部保留')

    def test_validator_no_errors(self):
        off = L.official_index(L.load_official())
        for d in self.active:
            iss = L.Issues()
            L.validate_content(d, off, iss)
            self.assertEqual(iss.errors, [], d['batchId'])
            # 新增警告只允許：4 項官方詞性例外 + 同中文字義未共用 senseGroupId (跨詞性)
            self.assertTrue({w['code'] for w in iss.warnings} <= {'pos-outside-official', 'same-meaning-no-group'})

    def test_authorization_record(self):
        # Phase 2.1：題庫依修訂提案修改 40 題後，雜湊改由修訂提案核對 (原始雜湊＋replacement 完全一致)
        r = run(sys.executable, 'tools/verify_authorization.py', str(RECORD), '--question-patch', str(PATCH), '--content-revisions', str(CREV), '--rationale-revisions', str(CREV.parent / 'rationale_revision_record.json'),
                '--question-revisions', str(CREV.parent / 'question_revision_record.json'), '--question-revisions', str(CREV.parent / 'final_patch_record.json'), *LATER_QREV_ARGS,
            '--approval-record', str(CREV.parent / 'teacher_final_approval_record.json'), *LATER_DEP_ARGS)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn('字義 321', r.stdout)
        self.assertIn('40 題已套用', r.stdout)
        self.assertIn('Authored 正式核准：300 題', r.stdout)
        # 沒有修訂提案時，題庫雜湊與授權紀錄不同，必須失敗 (不可默默接受修改)
        r = run(sys.executable, 'tools/verify_authorization.py', str(RECORD))
        self.assertNotEqual(r.returncode, 0)

    def test_data_built(self):
        m = L.load_json(ROOT / 'data' / 'manifest.json')
        got = sorted(q['questionId'] for q in L.runtime_questions(ROOT / 'data'))
        appr = [q['questionId'] for p in sorted((ROOT / 'content' / 'questions').glob('L*/QB-L?-000*.json')) for q in L.load_json(p)['questions'] if L.is_approved(q)]
        if not PILOT_ONLY:       # 已匯入 Pilot 以外的正式批次：Pilot 題目必須全部保留 (總數另由批次報告核對)
            self.assertTrue(set(appr + MATCH4) <= set(got))
            return
        self.assertEqual(m['counts']['contentEntries'], 100)
        self.assertEqual(m['counts']['approvedSenses'], 321)
        self.assertEqual(m['counts']['approvedQuestions'], 300, 'Pilot 100：300 題已由 Howard 正式核准')
        self.assertEqual(m['counts']['derivedQuestions'], 4, '只授權 4 組配對題')
        self.assertEqual({k: v['approvedSenses'] for k, v in m['levels'].items()}, {'1': 75, '2': 89, '3': 51, '4': 39, '5': 37, '6': 30})
        self.assertEqual(got, sorted(appr + MATCH4))


class AuthoredQuestionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.qs = [q for p in sorted((ROOT / 'content' / 'questions').glob('L*/QB-L?-000*.json')) for q in L.load_json(p)['questions']]
        active, _ = active_docs()
        cls.cix = L.content_index(active)

    def test_counts_and_balance(self):
        self.assertEqual(len(self.qs), 300)
        self.assertEqual(len({q['questionId'] for q in self.qs}), 300)
        self.assertEqual(collections.Counter(q['questionType'] for q in self.qs),
                         {'cloze-choice': 100, 'polysemy': 60, 'rare-sense': 40, 'preposition': 50, 'gsat-mock': 50})
        self.assertEqual(collections.Counter(q['correctOptionKey'] for q in self.qs), {'A': 75, 'B': 75, 'C': 75, 'D': 75})

    def test_teacher_approved_with_tool(self):
        # Pilot 100：300 題由 Howard 以 approve_batch.py 正式核准 (approvedBy、approvedAt 由工具寫入)
        self.assertEqual({L.status_of(q) for q in self.qs}, {'approved'})
        self.assertTrue(all(L.is_approved(q) for q in self.qs))

    def test_gsat_mock_length(self):
        for q in self.qs:
            if q['questionType'] == 'gsat-mock':
                self.assertTrue(20 <= L.word_count(q['questionText']) <= 25, q['questionId'])
                self.assertEqual(q['cefr'], 'B2')

    def test_rare_sense_uses_confirmed(self):
        for q in self.qs:
            if q['questionType'] == 'rare-sense':
                s = self.cix['senses'][q['senseId']][1]
                self.assertTrue(s.get('isRareSense') and s.get('rareSenseStatus') == 'confirmed', q['questionId'])

    def test_validator_no_errors(self):
        rules = L.load_json(ROOT / 'content' / 'quiz-rules.json')
        for p in sorted((ROOT / 'content' / 'questions').glob('L*/QB-L?-000*.json')):
            iss = L.Issues()
            L.validate_questions(L.load_json(p), self.cix, rules, iss)
            self.assertEqual(iss.errors, [], p.name)

    def test_runtime_conversion(self):
        q = next(x for x in self.qs if x['questionType'] == 'polysemy')
        rt = B.runtime_question(q, self.cix)
        a, b = rt['spans'][0]
        self.assertEqual(q['questionText'][a:b].lower(), q['highlight']['text'].lower())
        self.assertEqual(rt['origin'], 'authored')


class DerivedEngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = sorted((ROOT / 'content' / 'derived').glob('L*/*.json'))
        cls.qs = [q for p in cls.files for q in L.load_json(p)['questions']]
        active, _ = active_docs(pilot=False)
        cls.cix = L.content_index(active)

    def test_up_to_date(self):
        r = run('node', 'tools/build_derived.mjs', '--check')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_all_eight_types(self):
        self.assertEqual({q['questionType'] for q in self.qs}, set(L.DERIVED_TYPES))
        self.assertEqual(len({q['questionId'] for q in self.qs}), len(self.qs))

    def test_validator_no_errors(self):
        rules = L.load_json(ROOT / 'content' / 'quiz-rules.json')
        for p in self.files:
            iss = L.Issues()
            L.validate_questions(L.load_json(p), self.cix, rules, iss)
            self.assertEqual(iss.errors, [], p.name)

    def test_only_approved_content_and_pending(self):
        for q in self.qs:
            self.assertEqual(q['source'], 'derived')
            self.assertEqual(L.status_of(q), 'pending')
            for d in q['dependsOn']:
                self.assertEqual(L.current_revision(self.cix, d['id']), d['revision'])
            e, s = self.cix['senses'][q['senseId']]
            self.assertTrue(L.is_approved(s) and L.is_approved(e))

    def test_rules(self):
        for q in self.qs:
            t = q['questionType']
            s = self.cix['senses'][q['senseId']][1]
            f = self.cix['forms'][q['formId']][1]
            if t in ('meaning-choice', 'listening', 'matching'):
                senses = [p['senseId'] for p in q.get('pairs') or []] or [q['senseId']]
                for sid in senses:
                    x = self.cix['senses'][sid][1]
                    self.assertFalse(x.get('isRareSense') and x.get('rareSenseStatus') == 'confirmed', q['questionId'])
            if t in ('listening', 'listen-spell'):
                self.assertLessEqual(len({p['ipa'] for p in f['pronunciations']}), 1, q['questionId'])
            if t in ('spelling', 'listen-spell', 'cloze-typing'):
                # Phase 5.1a (G0-2)：acceptedAnswers＝正解＋題目逐題判定接受的拼法變體＋Howard 核定變體，與 answerVariants 一致
                av = q.get('answerVariants') or []
                want = [q['correctAnswer']]
                for v in [x['text'] for x in av if x['accepted']] + ([VARIANTS[q['questionId']]] if q['questionId'] in VARIANTS else []):
                    if v not in want:
                        want.append(v)
                self.assertEqual(q['acceptedAnswers'], want, q['questionId'])
                self.assertTrue(q['hint']['firstLetter'] and q['hint']['letterCount'])
                for v in av:
                    n = len(re.sub(r'[^A-Za-z]', '', v['text']))
                    ok = v['text'][0].lower() == q['hint']['firstLetter'].lower() and n == q['hint']['letterCount']
                    self.assertEqual(v['accepted'], ok, (q['questionId'], v))
                    self.assertTrue(v.get('reasonZh'), q['questionId'])
            if t in ('meaning-choice', 'word-choice', 'listening'):
                others = [o for o in q['options'] if o['text'] != q['correctAnswer']]
                self.assertEqual(len(others), 3)
                for o in others:
                    oe, os_ = self.cix['senses'][o['senseId']]
                    self.assertLessEqual(abs(oe['level'] - q['officialLevel']), 1)
                    self.assertNotEqual(oe['entryId'], q['entryId'])
            if t == 'pos-choice':
                self.assertFalse(s.get('officialPosException'))
            if t == 'matching':
                self.assertEqual(len(q['pairs']), 4)
                self.assertEqual(len({p['entryId'] for p in q['pairs']}), 4)
        # 每個字義最多一組配對
        sids = [p['senseId'] for q in self.qs if q['questionType'] == 'matching' for p in q['pairs']]
        self.assertEqual(len(sids), len(set(sids)))

    def test_unapproved_senses_never_used(self):
        tmp = tmp_content()
        try:
            p = active_batch_path(tmp / 'content', 1, 'B-L1-000')
            d = L.load_json(p)
            target = d['entries'][0]['senses'][0]
            target['review'] = {'status': 'ai-reviewed', 'aiReviewedBy': 'ChatGPT', 'aiReviewedAt': '2026-12-12T23:21:09+08:00', 'revision': 1}
            p.write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
            out = tmp / 'derived'
            r = run('node', 'tools/build_derived.mjs', '--content', str(tmp / 'content'), '--out', str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            blob = ''.join(x.read_text(encoding='utf-8') for x in out.rglob('*.json'))
            self.assertNotIn(target['senseId'], blob)
        finally:
            shutil.rmtree(tmp)

    def test_deterministic(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-p2d-'))
        try:
            run('node', 'tools/build_derived.mjs', '--out', str(tmp / 'a'))
            run('node', 'tools/build_derived.mjs', '--out', str(tmp / 'b'))
            fa = sorted(p.relative_to(tmp / 'a') for p in (tmp / 'a').rglob('*.json'))
            self.assertEqual(fa, sorted(p.relative_to(tmp / 'b') for p in (tmp / 'b').rglob('*.json')))
            for rel in fa:
                self.assertEqual((tmp / 'a' / rel).read_bytes(), (tmp / 'b' / rel).read_bytes())
        finally:
            shutil.rmtree(tmp)


class BuildAuthorizationTests(unittest.TestCase):
    """實際建置各種核准／授權情境 (暫存 content 副本 → 暫存 data)"""

    def build(self, tmp):
        out = tmp / 'data'
        r = run(sys.executable, 'tools/build_data.py', '--content', str(tmp / 'content'), '--out', str(out), '--quiet')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return L.load_json(out / 'manifest.json'), out

    def test_rule_authorization_and_exclusion(self):
        tmp = tmp_content()
        try:
            m, _ = self.build(tmp)
            self.assertEqual(m['counts']['derivedQuestions'], 4)
            r = run(sys.executable, 'tools/authorize_rules.py', '--content', str(tmp / 'content'), '--by', 'ChatGPT', '--levels', '1', '--rules', 'R-meaning-choice')
            self.assertNotEqual(r.returncode, 0, '只有 Howard 可以授權')
            r = run(sys.executable, 'tools/authorize_rules.py', '--content', str(tmp / 'content'), '--by', 'Howard Chang', '--levels', '1', '--rules', 'R-meaning-choice')
            self.assertNotEqual(r.returncode, 0, 'Phase 5.1a：沒有審查紀錄不可授權')
            self.assertIn('--review-record', r.stdout + r.stderr)
            legacy_auth_policy(tmp / 'content')
            r = run(sys.executable, 'tools/authorize_rules.py', '--content', str(tmp / 'content'), '--by', 'Howard Chang', '--levels', '1', '--rules', 'R-meaning-choice')
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            # 候選題超過 500 題時同題型會分檔 (QB-L1-901、QB-L1-909…)，依題型彙整全部檔案
            cand = [q for f in sorted((tmp / 'content' / 'derived' / 'L1').glob('QB-L1-9*.json'))
                    for q in L.load_json(f)['questions'] if q.get('questionType') == 'meaning-choice']
            m, out = self.build(tmp)
            self.assertEqual(m['counts']['derivedQuestions'], len(cand) + 4)
            self.assertEqual(m['levels']['1']['derivedQuestions'], len(cand))
            self.assertEqual(sum(m['levels'][str(n)]['derivedQuestions'] for n in range(2, 7)), 4)
            qs = L.load_runtime_quiz(out)['quiz/L1/meaning-choice.json']
            self.assertEqual({q['origin'] for q in qs}, {'derived'})
            # 退回一題
            r = run(sys.executable, 'tools/authorize_rules.py', '--content', str(tmp / 'content'), '--by', 'Howard Chang', '--exclude', cand[0]['questionId'], '--reason', '測試退回')
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            m, _ = self.build(tmp)
            self.assertEqual(m['counts']['derivedQuestions'], len(cand) + 4 - 1)
            # 規則改版 → 舊授權失效
            rp = tmp / 'content' / 'quiz-rules.json'
            rd = L.load_json(rp)
            for x in rd['rules']:
                if x['ruleId'] == 'R-meaning-choice':
                    x['version'] = '1.0.1'
            rp.write_text(json.dumps(rd, ensure_ascii=False), encoding='utf-8')
            run('node', 'tools/build_derived.mjs', '--content', str(tmp / 'content'))
            m, _ = self.build(tmp)
            self.assertEqual(m['counts']['derivedQuestions'], 4)
        finally:
            shutil.rmtree(tmp)

    def test_partial_question_approval(self):
        tmp = tmp_content()
        try:
            # 暫存題庫先還原為未核准 (ai-reviewed)，再只核准 3 題
            for qp in (tmp / 'content' / 'questions').glob('L*/*.json'):
                qd = L.load_json(qp)
                for q in qd['questions']:
                    q['review']['status'] = 'ai-reviewed'; q['review'].pop('approvedBy', None); q['review'].pop('approvedAt', None)
                qp.write_text(json.dumps(qd, ensure_ascii=False), encoding='utf-8')
            p = tmp / 'content' / 'questions' / 'L2' / 'QB-L2-000.json'
            ids = [q['questionId'] for q in L.load_json(p)['questions']][:3]
            r = run(sys.executable, 'tools/approve_batch.py', str(p), '--by', 'Howard Chang', '--ids', *ids)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            m, out = self.build(tmp)
            self.assertEqual(m['counts']['approvedQuestions'], 3)
            got = [q['questionId'] for q in L.runtime_questions(out)]
            self.assertEqual(sorted(got), sorted(ids + MATCH4))
            # 字義改回未核准 → 已核准題目引用未核准教材，建置拒絕
            cp = active_batch_path(tmp / 'content', 2, 'B-L2-000')
            d = L.load_json(cp)
            q0 = L.load_json(p)['questions'][0]
            for e in d['entries']:
                for s in e['senses']:
                    if s['senseId'] == q0['senseId']:
                        s['review'] = {'status': 'ai-reviewed', 'aiReviewedBy': 'ChatGPT', 'aiReviewedAt': '2026-12-12T23:21:09+08:00', 'revision': s['review']['revision']}
            cp.write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
            r = run(sys.executable, 'tools/build_data.py', '--content', str(tmp / 'content'), '--out', str(tmp / 'data2'), '--quiet')
            self.assertNotEqual(r.returncode, 0)
        finally:
            shutil.rmtree(tmp)

    def test_derived_cannot_be_approved_per_question(self):
        p = ROOT / 'content' / 'derived' / 'L1' / 'QB-L1-901.json'
        r = run(sys.executable, 'tools/approve_batch.py', str(p), '--by', 'Howard Chang', '--all', '--dry-run')
        self.assertNotEqual(r.returncode, 0)


if __name__ == '__main__':
    unittest.main()
