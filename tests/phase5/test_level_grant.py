"""
Phase 5.1a 補修 2 測試 (G0-R01、G0-R02)：整級授權不可繞過 D1 逐題審查、審查母體鎖定。
python3 -m unittest discover -s tests/phase5 -p 'test_*.py'
所有改動都在暫存資料夾的 content/ 副本進行，不會修改 repo。
"""
import csv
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

MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01']
COLS = P.TEMPLATE_COLS


def run(*cmd):
    return subprocess.run([str(c) for c in cmd], cwd=ROOT, capture_output=True, text=True)


def write_csv(path, rows):
    with open(path, 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=COLS)
        w.writeheader()
        w.writerows(rows)


def derived_file_of(content, qid):
    for p in (content / 'derived').glob('L*/*.json'):
        d = L.load_json(p)
        if any(q['questionId'] == qid for q in d['questions']):
            return p
    raise KeyError(qid)


def reseal(rec):
    rec['recordSha256'] = P.record_sha(rec)
    return rec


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


class LevelGrantTests(unittest.TestCase):
    """D2 審查包：母體鎖定、部分回填、門檻、母體/樣本改變、D1 排除、既有逐題授權保留"""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix='v6k-p5lvl-'))
        cls.C = cls.tmp / 'content'
        shutil.copytree(ROOT / 'content', cls.C)
        pre_stage1_authorization(cls.C)
        cls.pack = cls.tmp / 'pack'
        r = run(sys.executable, 'tools/derived_review_pack.py', '--content', cls.C, 'export', '--batch', 'D2', '--out', cls.pack, '--no-xlsx')
        assert r.returncode == 0, r.stdout + r.stderr
        cls.m = L.load_json(cls.pack / 'D2_manifest.json')
        lk = cls.m['populationLock']['units']
        cls.u1, cls.u2 = lk['L1:R-spelling'], lk['L2:R-spelling']
        cls.reject_qid = cls.u1['sample'][0]
        cls.rulefix_qid = cls.u2['sample'][0]
        rows = []
        for qid, sha in cls.m['questionHashes'].items():
            row = {'questionId': qid, 'sha256': sha, 'decision': 'pass', 'severity': 'none'}
            if qid == cls.reject_qid:
                row.update(decision='reject', severity='minor', reasonZh='測試退回')
            if qid == cls.rulefix_qid:
                row.update(decision='rule-fix', severity='moderate', reasonZh='測試規則修正')
            rows.append(row)
        write_csv(cls.tmp / 'full.csv', rows)
        write_csv(cls.tmp / 'part.csv', rows[:-3])
        cls.rec, cls.rec_part = cls.tmp / 'rec.json', cls.tmp / 'rec_part.json'
        bf = [sys.executable, 'tools/derived_review_pack.py', '--content', cls.C, 'backfill', '--pack', cls.pack]
        r = run(*bf, '--review', cls.tmp / 'full.csv', '--out', cls.rec)
        assert r.returncode == 0, r.stdout + r.stderr
        r = run(*bf, '--review', cls.tmp / 'part.csv', '--out', cls.rec_part, '--allow-partial')
        assert r.returncode == 0, r.stdout + r.stderr
        r = run(sys.executable, 'tools/derived_review_pack.py', '--content', cls.C, 'approve', '--record', cls.rec, '--by', 'Howard Chang', '--units', 'L1:R-spelling')
        assert r.returncode == 0, r.stdout + r.stderr
        cls.auth = [sys.executable, 'tools/authorize_rules.py', '--content', cls.C, '--by', 'Howard Chang']

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp)

    def authorize(self, *extra, record=None):
        return run(*self.auth, '--levels', '1', '--rules', 'R-spelling', '--review-record', record or self.rec, *extra)

    def test_01_lock_excludes_pilot(self):
        ctx = P.Ctx(self.C)
        lk = self.m['populationLock']
        self.assertEqual(P.canon_sha(lk), self.m['populationLockSha256'])
        self.assertEqual(sum(u['populationCount'] for u in lk['units'].values()), self.m['counts']['population'])
        self.assertEqual(sum(u['requiredSample'] for u in lk['units'].values()), self.m['counts']['sample'])
        for u in lk['units'].values():
            self.assertEqual(P.canon_sha(u['population']), u['populationSha256'])
            self.assertFalse([q for q in u['population'] if ctx.pilot_related(ctx.questions[q])], 'D2 母體不可含 Pilot 相關題目')
            self.assertTrue(set(u['sample']) <= set(u['population']))
        R = L.load_json(self.rec)
        self.assertFalse(R['partial'])
        self.assertTrue(all('populationLock' in u for u in R['units']))

    def test_02_partial_never_eligible(self):
        R = L.load_json(self.rec_part)
        self.assertTrue(R['partial'])
        self.assertTrue(R['units'] and not any(u['levelEligible'] for u in R['units']))
        # 部分回填中 L1 拼字已完整回填，仍不可核准整級
        u = next(u for u in R['units'] if u['level'] == 1 and u['ruleId'] == 'R-spelling')
        self.assertTrue(u['complete'])
        r = run(sys.executable, 'tools/derived_review_pack.py', '--content', self.C, 'approve', '--record', self.rec_part, '--by', 'Howard Chang', '--units', 'L1:R-spelling')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('部分樣本', r.stdout + r.stderr)
        # 即使偽造 Howard 單位核准 (重算紀錄雜湊)，授權工具仍拒絕
        F = L.load_json(self.rec_part)
        for x in F['units']:
            x['howardDecision'] = {'decision': 'approved', 'decidedBy': 'Howard Chang'}
            x['levelEligible'] = True
        forged = self.tmp / 'forged_part.json'
        forged.write_text(json.dumps(reseal(F), ensure_ascii=False), encoding='utf-8')
        r = self.authorize('--dry-run', record=forged)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('部分樣本', r.stdout + r.stderr)

    def test_03_gate_and_unresolved_blockers(self):
        R = L.load_json(self.rec)
        u2 = next(u for u in R['units'] if u['level'] == 2 and u['ruleId'] == 'R-spelling')
        self.assertFalse(u2['gatePassed'])
        self.assertFalse(u2['levelEligible'])
        r = run(sys.executable, 'tools/derived_review_pack.py', '--content', self.C, 'approve', '--record', self.rec, '--by', 'Howard Chang', '--units', 'L2:R-spelling')
        self.assertNotEqual(r.returncode, 0)
        # 偽造核准 L2 → 授權工具重算：需修正組題規則 (未處理阻擋事項)
        F = L.load_json(self.rec)
        next(u for u in F['units'] if u['level'] == 2 and u['ruleId'] == 'R-spelling')['howardDecision'] = {'decision': 'approved', 'decidedBy': 'Howard Chang'}
        forged = self.tmp / 'forged_l2.json'
        forged.write_text(json.dumps(reseal(F), ensure_ascii=False), encoding='utf-8')
        r = run(*self.auth, '--levels', '2', '--rules', 'R-spelling', '--review-record', forged, '--dry-run')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('需修正組題規則', r.stdout + r.stderr)
        # 嚴重缺陷 (偽造) → 拒絕
        F = L.load_json(self.rec)
        it = next(i for i in F['items'] if i['questionId'] == self.u1['sample'][1])
        it['aiReview']['severity'] = 'severe'
        it['aiReview']['decision'] = 'reject'
        forged = self.tmp / 'forged_severe.json'
        forged.write_text(json.dumps(reseal(F), ensure_ascii=False), encoding='utf-8')
        r = self.authorize('--dry-run', record=forged)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('嚴重缺陷', r.stdout + r.stderr)

    def _touch(self, qid):
        p = derived_file_of(self.C, qid)
        orig = p.read_bytes()
        d = L.load_json(p)
        q = next(q for q in d['questions'] if q['questionId'] == qid)
        q['explanation'] = (q.get('explanation') or '') + '。'
        p.write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
        return p, orig

    def test_04_population_or_sample_changed(self):
        non_sample = next(q for q in sorted(self.u1['population']) if q not in set(self.u1['sample']))
        p, orig = self._touch(non_sample)
        try:
            r = self.authorize('--dry-run')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('審查母體已改變', r.stdout + r.stderr)
        finally:
            p.write_bytes(orig)
        p, orig = self._touch(self.u1['sample'][3])
        try:
            r = self.authorize('--dry-run')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('樣本雜湊失效', r.stdout + r.stderr)
        finally:
            p.write_bytes(orig)
        # 竄改樣本 (少一題，重算紀錄雜湊) → 依種子重算不符
        F = L.load_json(self.rec)
        u = next(u for u in F['units'] if u['level'] == 1 and u['ruleId'] == 'R-spelling')
        lk = u['populationLock']
        lk['sample'] = lk['sample'][:-1]
        lk['sampleSha256'] = P.canon_sha(sorted(lk['sample']))
        lk['requiredSample'] -= 1
        forged = self.tmp / 'forged_sample.json'
        forged.write_text(json.dumps(reseal(F), ensure_ascii=False), encoding='utf-8')
        r = self.authorize('--dry-run', record=forged)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('必審樣本與紀錄不符', r.stdout + r.stderr)
        # 母體新增候選題 (鎖定中少一題 → 目前候選題多出) → 拒絕
        F = L.load_json(self.rec)
        u = next(u for u in F['units'] if u['level'] == 1 and u['ruleId'] == 'R-spelling')
        lk = u['populationLock']
        lk['population'].pop(non_sample)
        lk['populationSha256'] = P.canon_sha(lk['population'])
        lk['populationCount'] -= 1
        forged = self.tmp / 'forged_added.json'
        forged.write_text(json.dumps(reseal(F), ensure_ascii=False), encoding='utf-8')
        r = self.authorize('--dry-run', record=forged)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('母體新增候選題', r.stdout + r.stderr)
        # 舊版工具紀錄 (無母體鎖定) → 拒絕
        F = L.load_json(self.rec)
        for x in F['units']:
            x.pop('populationLock', None)
        forged = self.tmp / 'forged_nolock.json'
        forged.write_text(json.dumps(reseal(F), ensure_ascii=False), encoding='utf-8')
        r = self.authorize('--dry-run', record=forged)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('沒有母體鎖定', r.stdout + r.stderr)

    def test_05_grant_excludes_d1_and_keeps_existing(self):
        ctx = P.Ctx(self.C)
        pil = sorted(q for q, x in ctx.questions.items() if x['officialLevel'] == 1 and x['ruleId'] == 'R-spelling'
                     and ctx.pilot_related(x) and ctx.status(x) == 'pending-review')
        self.assertGreater(len(pil), 1)
        rp = self.C / 'quiz-rules.json'
        orig_rules = rp.read_bytes()
        try:
            # 模擬 D1 已逐題授權 1 題 (L1 拼字、Pilot 相關)
            rd = L.load_json(rp)
            d1_item = {'level': 1, 'ruleId': 'R-spelling', 'version': ctx.versions['R-spelling'], 'authorizedBy': 'Howard Chang',
                       'authorizedAt': '2026-12-15T12:00:00+08:00', 'questions': [{'questionId': pil[0], 'sha256': ctx.qhash(pil[0])}]}
            rd['authorized'].append(d1_item)
            rp.write_text(json.dumps(rd, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            before = L.load_json(rp)['authorized']
            r = self.authorize()
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            after = L.load_json(rp)['authorized']
            for x in before:
                self.assertIn(x, after, '既有授權必須完整保留')
            grants = [x for x in after if x.get('levelGrant')]
            self.assertEqual(len(grants), 1)
            g = grants[0]
            ids = {x['questionId'] for x in g['questions']}
            self.assertEqual(g['levelGrant']['batch'], 'D2')
            self.assertEqual(len(ids), self.u1['populationCount'] - 1)
            self.assertNotIn(self.reject_qid, ids)
            self.assertFalse(ids & set(pil), 'D1 Pilot 相關題目不可經整級授權上線')
            self.assertFalse([q for q in ids if ctx.pilot_related(ctx.questions[q])])
            all_auth = {x['questionId'] for a in after for x in a.get('questions') or []}
            self.assertFalse(set(pil[1:]) & all_auth, '未審查的 D1 題目仍不可授權')
            self.assertTrue(set(MATCH4) <= all_auth)
            # 再執行一次 → 不重複授權
            r = self.authorize()
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertEqual(len([x for x in L.load_json(rp)['authorized'] if x.get('levelGrant')]), 1)
            # D2 紀錄不可逐題授權 Pilot 相關題目 (偽造紀錄含 Pilot 題且重算雜湊)
            F = L.load_json(self.rec)
            tpl = json.loads(json.dumps(next(i for i in F['items'] if i['questionId'] == self.u1['sample'][2])))
            tpl.update(questionId=pil[1], sha256=ctx.qhash(pil[1]), currentSha256=ctx.qhash(pil[1]))
            tpl['howardDecision'] = {'decision': 'approved', 'decidedBy': 'Howard Chang'}
            F['items'].append(tpl)
            forged = self.tmp / 'forged_pilot.json'
            forged.write_text(json.dumps(reseal(F), ensure_ascii=False), encoding='utf-8')
            r = run(*self.auth, '--questions', pil[1], '--review-record', forged, '--dry-run')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('D1 審查紀錄', r.stdout + r.stderr)
            # 逐題授權不改動整級授權項目
            rd = L.load_json(rp)
            g_before = next(x for x in rd['authorized'] if x.get('levelGrant'))
            F = L.load_json(self.rec)
            run(sys.executable, 'tools/derived_review_pack.py', '--content', self.C, 'approve', '--record', self.rec, '--by', 'Howard Chang',
                '--questions', self.u1['sample'][4])
            r = run(*self.auth, '--questions', self.u1['sample'][4], '--review-record', self.rec)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertIn("不重複授權", r.stdout)
            rd = L.load_json(rp)
            self.assertIn(g_before, rd['authorized'])
            self.assertIn(d1_item, rd['authorized'])
            # 建置防線：手動把 Pilot 題塞進整級授權項目 → build_data 停止
            g = next(x for x in rd['authorized'] if x.get('levelGrant'))
            g['questions'].append({'questionId': pil[1], 'sha256': ctx.qhash(pil[1])})
            rp.write_text(json.dumps(rd, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            r = run(sys.executable, 'tools/build_data.py', '--content', self.C, '--out', self.tmp / 'data', '--quiet')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('D1 Pilot 相關', r.stdout + r.stderr)
        finally:
            rp.write_bytes(orig_rules)


class PolicyTests(unittest.TestCase):
    def test_formal_policy(self):
        pol = L.load_json(ROOT / 'content' / 'quiz-rules.json')['authorizationPolicy']
        self.assertIs(pol['requireReviewRecord'], True)
        self.assertIn('D1', pol['perQuestionOnlyBatches'])


if __name__ == '__main__':
    unittest.main()
