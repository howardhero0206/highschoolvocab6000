#!/usr/bin/env python3
"""
Phase 3.4 批次匯入操作測試 (全部在暫存的 repo 複本中執行，正式 content/ 及 data/ 不會被修改)。

  python3 tests/batch/test_import_batch.py            # 約 2～3 分鐘
測試批次以 Pilot 已核准教材為版型、替換到尚未開始的官方詞條 (createdBy=MOCK)，只用來驗證流程，不是教材。

Phase 5.1a：正式教材在 Phase 4 已核准全部 6,012 詞條，沒有「尚未開始」的詞條可模擬。
沙箱改用獨立 test fixture：沙箱內的 content/ 換成模擬教材 (Level 1 前 FIXTURE_ENTRIES 個詞條＋Authored 題，皆 MOCK 並核准)，
重新建置沙箱的 content/derived、data/、sw.js；其餘 Level 1 詞條在沙箱中都是「尚未開始」。正式 content/ 及 data/ 不讀寫 (只讀取版型)。
"""
import copy
import hashlib
import json
import random
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / 'tools'))
sys.path.insert(0, str(REPO / 'tests' / 'fixtures'))
import v6klib as L  # noqa: E402
import make_scale_content as M  # noqa: E402

NOW = '2026-12-12T12:00:00+08:00'
IGNORE = shutil.ignore_patterns('.git', 'node_modules', '__pycache__', 'staging')


def pending(obj):
    for x in [obj] + (obj.get('forms') or []) + (obj.get('senses') or []):
        x['review'] = {'status': 'ai-reviewed', 'author': 'MOCK', 'aiReviewedBy': 'MOCK', 'aiReviewedAt': NOW, 'revision': 0}
    return obj


def tree_hash(root, rels):
    h = hashlib.sha256()
    for rel in rels:
        p = root / rel
        files = sorted(x for x in p.rglob('*') if x.is_file()) if p.is_dir() else ([p] if p.exists() else [])
        for f in files:
            h.update(str(f.relative_to(root)).encode())
            h.update(f.read_bytes())
    return h.hexdigest()


FIXTURE_ENTRIES = 60          # 沙箱中已核准的模擬詞條 (Level 1 官方順序前 60 個)
FIXTURE_BATCH = 'B-L1-100'
FIXTURE_QBATCH = 'QB-L1-100'


SANDBOX_SMOKE = '''"""批次匯入測試沙箱 (獨立 fixture) 的回歸冒煙測試：只檢查沙箱自己的教材與學生端資料。"""
import sys, unittest
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402


class SandboxSmoke(unittest.TestCase):
    def test_sandbox_marker(self):
        self.assertTrue((ROOT / '.v6k-test-sandbox').exists())
        self.assertFalse((ROOT / '.git').exists())

    def test_runtime_only_approved(self):
        qs = list(L.runtime_questions(ROOT / 'data'))
        self.assertTrue(qs)
        self.assertEqual(len({q['questionId'] for q in qs}), len(qs))


if __name__ == '__main__':
    unittest.main()
'''


def empty_lists(path):
    d = L.load_json(path)
    for k, v in list(d.items()):
        if isinstance(v, list):
            d[k] = []
    path.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding='utf-8')


def make_fixture_content(root, official):
    """沙箱專用的獨立教材 (不依賴正式教材的完成進度)。"""
    c = root / 'content'
    # crosswalk/ (歷屆學測對照) 逐筆對應正式已核准字義，對不上即停止建置；模擬教材不適用，整個移除 (沒有對照檔＝學生端「建置中」)
    for d in ('batches', 'questions', 'derived', 'staging', 'drafts', 'crosswalk'):
        shutil.rmtree(c / d, ignore_errors=True)
    rules = L.load_json(c / 'quiz-rules.json')
    rules['authorized'] = []          # 正式授權引用的題目不在模擬教材中
    rules['exclusions'] = []
    (c / 'quiz-rules.json').write_text(json.dumps(rules, ensure_ascii=False, indent=1), encoding='utf-8')
    # derived-cue-register.json 逐筆對應正式已核准字義 (對不上就停止組題)，模擬教材不適用，與其他正式登錄一樣清空
    # derived-number-review.json (Remediation B D-16，引擎 1.6.0) 同樣逐筆對應正式已核准名詞字義 (gum S002、allowance S003)，
    # 對不上即停止建置 (fail-closed)；模擬教材沒有這些字義，同樣清空
    # derived-stem-overrides.json (D4 PART04 題幹改寫) 逐筆對應正式教材例句 (baseEn)，對不上即停止建置；模擬教材同樣清空
    for name in ('derived-pinned.json', 'derived-holds.json', 'derived-answer-variants.json', 'authored-holds.json', 'derived-cue-register.json',
                 'derived-number-review.json', 'derived-stem-overrides.json'):
        if (c / name).exists():
            empty_lists(c / name)
    tpls, qtpls = M.load_templates()
    rnd = random.Random(20261215)
    sc = M.SCEN['full']
    built, qs = [], []
    for i, e in enumerate(x for x in official['entries'] if x['level'] == 1):
        if len(built) >= FIXTURE_ENTRIES:
            break
        x = M.make_entry(e, rnd, sc, tpls, i)
        if x:
            built.append(x)
            qs.extend(M.make_authored(x, qtpls, 2, rnd, i))
    head = {'datasetId': official['datasetId'], 'level': 1, 'createdBy': 'MOCK batch-import fixture', 'createdAt': NOW, 'schemaVersion': L.SPEC_VERSION, 'formatVersion': 1}
    cdoc = {'format': 'vocab6000-lab/content', **head, 'batchId': FIXTURE_BATCH, 'officialSourceSha256': official['sourceSha256'],
            'notes': ['批次匯入測試的獨立 fixture (模擬教材)'], 'entries': built}
    qdoc = {'format': 'vocab6000-lab/question-bank', **head, 'batchId': FIXTURE_QBATCH, 'contentBatchIds': [FIXTURE_BATCH],
            'notes': ['批次匯入測試的獨立 fixture (模擬題目)'], 'questions': qs}
    for sub, doc in (('batches', cdoc), ('questions', qdoc)):
        p = c / sub / 'L1' / f'{doc["batchId"]}.json'
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding='utf-8')
    # promote 的「回歸測試」步驟在沙箱執行 tests/unit：正式教材的單元測試 (依正式資料) 換成 fixture 專用的冒煙測試
    shutil.rmtree(root / 'tests' / 'unit', ignore_errors=True)
    (root / 'tests' / 'unit').mkdir(parents=True)
    (root / 'tests' / 'unit' / 'test_sandbox_smoke.py').write_text(SANDBOX_SMOKE, encoding='utf-8')
    for cmd in (['node', 'tools/build_derived.mjs'], [sys.executable, 'tools/build_data.py', '--quiet'], ['node', 'tools/build_offline.mjs']):
        r = subprocess.run(cmd, cwd=str(root), capture_output=True, text=True)
        assert r.returncode == 0, f'fixture 建置失敗 {cmd}：{(r.stdout + r.stderr)[-3000:]}'
    return built, qs


class Sandbox:
    def __init__(self, official):
        self.dir = Path(tempfile.mkdtemp(prefix='v6k-batch-test-'))
        self.root = self.dir / 'repo'
        shutil.copytree(REPO, self.root, ignore=IGNORE)
        (self.root / '.v6k-test-sandbox').write_text('batch import test sandbox\n')
        self.fixture_entries, self.fixture_questions = make_fixture_content(self.root, official)
        self.inbox = self.dir / 'inbox'
        self.inbox.mkdir()

    def run(self, *args, tool='tools/import_batch.py', check=None):
        r = subprocess.run([sys.executable, tool, *map(str, args)], cwd=str(self.root), capture_output=True, text=True)
        out = r.stdout + r.stderr
        if check is not None:
            assert (r.returncode == 0) == check, f'exit {r.returncode}：{out[-3000:]}'
        return r.returncode, out

    def write(self, name, doc):
        p = self.inbox / name
        p.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding='utf-8')
        return p

    def runtime_ids(self):
        return {q['questionId']: L.question_hash(q) for q in L.runtime_questions(self.root / 'data')}

    def summary_entries(self, level):
        m = L.load_json(self.root / 'data' / 'manifest.json')
        return m['levels'][str(level)]['entries'] if isinstance(m['levels'], dict) else None


class BatchImportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.official = L.load_official(L.OFFICIAL_PATH)
        cls.S = Sandbox(cls.official)
        owned = set()
        for p in (cls.S.root / 'content' / 'batches').glob('L*/*.json'):
            owned |= {e['entryId'] for e in L.load_json(p)['entries']}
        cls.owned = owned
        tpls, qtpls = M.load_templates()
        rnd = random.Random(7)
        sc = M.SCEN['full']
        cls.fresh = []
        for i, e in enumerate(x for x in cls.official['entries'] if x['level'] == 1 and x['entryId'] not in owned):
            x = M.make_entry(e, rnd, sc, tpls, i)
            if x and len(x['senses']) >= 2:
                cls.fresh.append((x, M.make_authored(x, qtpls, 3, rnd, i)))
            if len(cls.fresh) >= 40:
                break
        assert len(cls.fresh) >= 40, f'fixture 尚未開始的詞條不足：{len(cls.fresh)}'
        cls.before_304 = cls.S.runtime_ids()
        assert cls.before_304, 'fixture 應有學生端題目 (用來確認匯入不改動既有題目)'

    def test_00_fixture_independent(self):
        # 沙箱的教材只來自獨立 fixture，與正式教材進度無關
        names = sorted(p.name for p in (self.S.root / 'content' / 'batches').rglob('*.json'))
        self.assertEqual(names, [f'{FIXTURE_BATCH}.json'])
        self.assertEqual(len(self.owned), FIXTURE_ENTRIES)
        self.assertGreater(len(self.before_304), 0)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.S.dir, ignore_errors=True)

    # ---------------------------------------------------------- 產生測試批次
    def content_doc(self, bid, items):
        return {'format': 'vocab6000-lab/content', 'formatVersion': 1, 'schemaVersion': L.SPEC_VERSION, 'batchId': bid,
                'datasetId': self.official['datasetId'], 'officialSourceSha256': self.official['sourceSha256'], 'level': 1,
                'createdBy': 'MOCK batch-import test', 'createdAt': NOW, 'notes': ['測試流程用模擬批次'],
                'entries': [pending(copy.deepcopy(e)) for e, _ in items]}

    def question_doc(self, bid, cbid, items):
        qs = []
        for _, q in items:
            for x in copy.deepcopy(q):
                x['review'] = {'status': 'ai-reviewed', 'author': 'MOCK', 'aiReviewedBy': 'MOCK', 'aiReviewedAt': NOW, 'revision': 0}
                qs.append(x)
        return {'format': 'vocab6000-lab/question-bank', 'formatVersion': 1, 'schemaVersion': L.SPEC_VERSION, 'batchId': bid,
                'datasetId': self.official['datasetId'], 'contentBatchIds': [cbid], 'level': 1, 'createdBy': 'MOCK batch-import test',
                'createdAt': NOW, 'notes': ['測試流程用模擬題目'], 'questions': qs}

    def staged_path(self, imp, rel):
        return self.S.root / 'content' / 'staging' / imp / rel

    def approve(self, imp, rel, *ids):
        args = ['--ids', *ids] if ids else ['--all']
        return self.S.run(self.staged_path(imp, rel), '--by', 'Howard Chang', *args, tool='tools/approve_batch.py', check=True)

    # ---------------------------------------------------------- 情境
    def test_01_dry_run_writes_nothing(self):
        p = self.S.write('B-L1-801.json', self.content_doc('B-L1-801', self.fresh[0:5]))
        h = tree_hash(self.S.root, ['content', 'data'])
        code, out = self.S.run('stage', p, '--dry-run', '--import-id', 'T01')
        self.assertEqual(code, 0, out)
        self.assertIn('dry-run', out)
        self.assertEqual(h, tree_hash(self.S.root, ['content', 'data']))
        self.assertFalse((self.S.root / 'content' / 'staging' / 'T01').exists())

    def test_02_normal_single_batch(self):
        p = self.S.write('B-L1-801.json', self.content_doc('B-L1-801', self.fresh[0:5]))
        self.S.run('stage', p, '--import-id', 'T02', check=True)
        self.assertTrue((self.S.root / 'content' / 'staging' / 'T02' / 'review-summary.md').exists())
        # 尚未核准就鎖定 → 拒絕；尚未鎖定就 promote → 拒絕
        self.assertNotEqual(self.S.run('lock', 'T02', '--by', 'Howard Chang')[0], 0)
        self.assertNotEqual(self.S.run('promote', 'T02', '--by', 'Howard Chang')[0], 0)
        self.assertNotEqual(self.S.run('lock', 'T02', '--by', 'ChatGPT')[0], 0)    # 只有 Howard
        self.approve('T02', 'batches/L1/B-L1-801.json')
        self.S.run('lock', 'T02', '--by', 'Howard Chang', check=True)
        self.S.run('promote', 'T02', '--by', 'Howard Chang', '--dry-run', check=True)
        self.assertFalse((self.S.root / 'content' / 'batches' / 'L1' / 'B-L1-801.json').exists())
        code, out = self.S.run('promote', 'T02', '--by', 'Howard Chang')
        self.assertEqual(code, 0, out)
        self.assertTrue((self.S.root / 'content' / 'batches' / 'L1' / 'B-L1-801.json').exists())
        self.assertTrue((self.S.root / 'content' / 'review' / 'imports' / 'T02.json').exists())
        lv1 = L.load_json(self.S.root / 'content' / 'batches' / 'L1' / 'B-L1-801.json')
        self.assertTrue(all(L.is_approved(e) for e in lv1['entries']))
        # 既有 304 題逐題不變；新詞條只產生待審 Derived 候選題，不會自動授權
        after = self.S.runtime_ids()
        for qid, h in self.before_304.items():
            self.assertEqual(after.get(qid), h, qid)
        self.assertEqual(len(after), len(self.before_304))
        new_ids = {e['entryId'] for e, _ in self.fresh[0:5]}
        cand = [q for p in (self.S.root / 'content' / 'derived').glob('L1/*.json') for q in L.load_json(p)['questions'] if q['entryId'] in new_ids]
        self.assertTrue(cand)
        self.assertTrue(all(q['review']['status'] == 'pending' for q in cand))
        # 重新執行同一批 promote → 拒絕
        self.assertNotEqual(self.S.run('promote', 'T02', '--by', 'Howard Chang')[0], 0)

    def test_03_duplicate_batch_and_entries(self):
        # 同批次 ID 重複匯入
        p = self.S.write('dup.json', self.content_doc('B-L1-801', self.fresh[0:5]))
        code, out = self.S.run('stage', p, '--import-id', 'T03a')
        self.assertNotEqual(code, 0)
        self.assertIn('batch-exists', out)
        # 新批次 ID 但部分詞條已完成 (含沙箱 fixture 已完成的詞條)
        pilot = L.load_json(self.S.root / 'content' / 'batches' / 'L1' / f'{FIXTURE_BATCH}.json')   # 沙箱中已完成的詞條
        doc = self.content_doc('B-L1-802', self.fresh[0:1] + self.fresh[10:12])
        e = pending(copy.deepcopy(pilot['entries'][0]))
        doc['entries'].append(e)
        code, out = self.S.run('stage', self.S.write('partial.json', doc), '--import-id', 'T03b')
        self.assertNotEqual(code, 0)
        self.assertIn(self.fresh[0][0]['entryId'], out)
        self.assertIn(e['entryId'], out)
        self.assertFalse((self.S.root / 'content' / 'staging' / 'T03b').exists())

    def test_04_schema_and_official_errors(self):
        doc = self.content_doc('B-L1-803', self.fresh[12:14])
        del doc['entries'][0]['senses'][0]['meaningZh']
        code, out = self.S.run('stage', self.S.write('schema.json', doc), '--import-id', 'T04a')
        self.assertNotEqual(code, 0)
        self.assertIn('schema', out)
        doc = self.content_doc('B-L1-803', self.fresh[12:14])
        doc['entries'][0]['officialHeadword'] = 'notaword'
        doc['entries'][1]['entryId'] = 'CEEC108-L1-1003'
        code, out = self.S.run('stage', self.S.write('official.json', doc), '--import-id', 'T04b')
        self.assertNotEqual(code, 0)
        self.assertIn('CEEC108-L1-1003', out)
        doc = self.content_doc('B-L1-803', self.fresh[12:14])
        doc['level'] = 2
        code, out = self.S.run('stage', self.S.write('level.json', doc), '--import-id', 'T04c')
        self.assertNotEqual(code, 0)
        self.assertIn('batch-level-mismatch', out)
        # 無效 JSON、ZIP 路徑穿越
        bad = self.S.inbox / 'bad.json'
        bad.write_text('{"format": ', encoding='utf-8')
        z = self.S.inbox / 'evil.zip'
        with zipfile.ZipFile(z, 'w') as f:
            f.writestr('../../escape.json', '{}')
        code, out = self.S.run('stage', bad, z, '--import-id', 'T04d')
        self.assertNotEqual(code, 0)
        self.assertIn('json', out)
        self.assertIn('路徑穿越', out)

    def test_05_revision_conflicts(self):
        base = self.S.root / 'content' / 'batches' / 'L1'
        pilot_r = sorted(base.glob('*.json'))[-1]
        d = L.load_json(pilot_r)
        m = L.BATCH_RE.match(d['batchId'])
        nxt = f'B-L1-{m.group(2)}-R{int(m.group(3) or 0) + 1:02d}'
        rev = copy.deepcopy(d)
        rev['batchId'] = nxt
        rev['supersedes'] = [d['batchId']]
        s = rev['entries'][0]['senses'][0]
        s['meaningZh'] = s['meaningZh'] + '(修訂)'          # 內容改了但 revision 沒加
        code, out = self.S.run('stage', self.S.write('rev.json', rev), '--import-id', 'T05a')
        self.assertNotEqual(code, 0)
        self.assertIn('revision-not-incremented', out)
        rev2 = copy.deepcopy(rev)
        rev2.pop('supersedes')
        code, out = self.S.run('stage', self.S.write('rev2.json', rev2), '--import-id', 'T05b')
        self.assertNotEqual(code, 0)
        self.assertIn('revision-without-supersedes', out)
        rev3 = copy.deepcopy(rev)
        rev3['entries'][0]['senses'] = rev3['entries'][0]['senses'][1:] or rev3['entries'][0]['senses']
        rev3['entries'][0]['senses'][0]['review']['revision'] = L.revision_of(rev3['entries'][0]['senses'][0])
        if len(d['entries'][0]['senses']) > 1:
            code, out = self.S.run('stage', self.S.write('rev3.json', rev3), '--import-id', 'T05c')
            self.assertNotEqual(code, 0)
            self.assertIn('id-removed', out)

    def test_06_content_and_questions_partial_approval(self):
        items = self.fresh[20:24]
        c = self.content_doc('B-L1-804', items)
        q = self.question_doc('QB-L1-804', 'B-L1-804', items)
        self.assertTrue(q['questions'])
        z = self.S.inbox / 'chatgpt-delivery.zip'
        with zipfile.ZipFile(z, 'w') as f:
            f.writestr('delivery/B-L1-804.json', json.dumps(c, ensure_ascii=False))
            f.writestr('delivery/QB-L1-804.json', json.dumps(q, ensure_ascii=False))
            f.writestr('delivery/readme.txt', '略過非 JSON 檔')
        code, out = self.S.run('stage', z, '--import-id', 'T06', '--report-dir', self.S.dir / 'reports')
        self.assertEqual(code, 0, out)
        self.assertTrue((self.S.dir / 'reports' / 'review-T06.md').exists())
        rec = L.load_json(self.staged_path('T06', 'import-record.json'))
        self.assertTrue(all(s['zip']['sha256'] for s in rec['sources']))
        # 教材只核准前 3 個詞條；題目只核准指定的 ID，並暫緩 1 題
        eids = [e['entryId'] for e, _ in items]
        self.approve('T06', 'batches/L1/B-L1-804.json', *eids[:3])
        qids = [x['questionId'] for x in q['questions'] if x['entryId'] in eids[:3]]
        self.assertGreaterEqual(len(qids), 2)
        self.approve('T06', 'questions/L1/QB-L1-804.json', *qids)
        held = qids[0]
        self.S.run('lock', 'T06', '--by', 'Howard Chang', '--hold', held, '--reason', '測試暫緩', check=True)
        # 鎖定後修改待審檔 → promote 拒絕；重新鎖定後可移入
        p = self.staged_path('T06', 'questions/L1/QB-L1-804.json')
        orig = p.read_bytes()
        p.write_text(orig.decode().replace('"notes": [', '"notes": ["changed", ', 1), encoding='utf-8')
        code, out = self.S.run('promote', 'T06', '--by', 'Howard Chang')
        self.assertNotEqual(code, 0)
        self.assertIn('鎖定後被修改', out)
        p.write_bytes(orig)
        code, out = self.S.run('promote', 'T06', '--by', 'Howard Chang', '--skip-tests')
        self.assertEqual(code, 0, out)
        rt = self.S.runtime_ids()
        self.assertNotIn(held, rt)
        for x in qids[1:]:
            self.assertIn(x, rt)
        unapproved_q = [x['questionId'] for x in q['questions'] if x['entryId'] not in eids[:3]]
        for x in unapproved_q:
            self.assertNotIn(x, rt)
        holds = L.load_json(self.S.root / 'content' / 'authored-holds.json')['holds']
        self.assertIn(held, {h['questionId'] for h in holds})
        # 未核准詞條不進入學生字庫
        summ = (self.S.root / 'data' / 'levels' / 'L1').glob('*.json')
        txt = ''.join(x.read_text(encoding='utf-8') for x in summ)
        self.assertNotIn(f'"{eids[3]}-S001"', txt)

    def test_07_dependson_mismatch_and_unapproved(self):
        items = self.fresh[30:32]
        c = self.content_doc('B-L1-805', items)
        q = self.question_doc('QB-L1-805', 'B-L1-805', items)
        q['questions'][0]['dependsOn'][0]['revision'] = 5
        code, out = self.S.run('stage', self.S.write('c5.json', c), self.S.write('q5.json', q), '--import-id', 'T07')
        self.assertNotEqual(code, 0)
        self.assertIn('dependency-stale', out)
        # 題庫批次號 900 段保留給 Derived；Authored 批次不得含 derived 題
        q2 = self.question_doc('QB-L1-905', 'B-L1-805', items)
        code, out = self.S.run('stage', self.S.write('c5.json', c), self.S.write('q905.json', q2), '--import-id', 'T07b')
        self.assertNotEqual(code, 0)
        self.assertIn('batch-number-reserved', out)

    def test_08_failure_rolls_back(self):
        items = self.fresh[33:35]
        p = self.S.write('B-L1-806.json', self.content_doc('B-L1-806', items))
        self.S.run('stage', p, '--import-id', 'T08', check=True)
        self.approve('T08', 'batches/L1/B-L1-806.json')
        self.S.run('lock', 'T08', '--by', 'Howard Chang', check=True)
        h = tree_hash(self.S.root, L_TX)
        code, out = self.S.run('promote', 'T08', '--by', 'Howard Chang', '--fail-at', '更新離線清單')
        self.assertNotEqual(code, 0)
        self.assertIn('已完整還原', out)
        self.assertEqual(h, tree_hash(self.S.root, L_TX))
        # 模擬程序在複製後被中斷 → 下一次任何指令先依交易紀錄還原
        code, out = self.S.run('promote', 'T08', '--by', 'Howard Chang', '--crash-at', 'copy')
        self.assertNotEqual(code, 0)
        self.assertTrue((self.S.root / 'content' / 'staging' / '.transaction.json').exists())
        self.assertNotEqual(h, tree_hash(self.S.root, L_TX))
        code, out = self.S.run('list')
        self.assertIn('已依交易紀錄還原', out)
        self.assertEqual(h, tree_hash(self.S.root, L_TX))
        self.assertFalse(any(x.name.startswith('v6k-tx-') for x in (self.S.root / 'content' / 'staging').iterdir()))
        # 還原後可重新執行並成功
        code, out = self.S.run('promote', 'T08', '--by', 'Howard Chang', '--skip-tests')
        self.assertEqual(code, 0, out)

    def test_09_discard_and_cross_staging_conflict(self):
        items = self.fresh[36:38]
        p = self.S.write('B-L1-807.json', self.content_doc('B-L1-807', items))
        self.S.run('stage', p, '--import-id', 'T09a', check=True)
        p2 = self.S.write('B-L1-808.json', self.content_doc('B-L1-808', items))
        code, out = self.S.run('stage', p2, '--import-id', 'T09b')
        self.assertNotEqual(code, 0)          # 詞條已在另一個待審批次
        self.assertIn('T09a', out)
        self.S.run('discard', 'T09a', check=True)
        self.S.run('stage', p2, '--import-id', 'T09b', check=True)

    def test_10_mock_refused_in_real_repo(self):
        p = self.S.write('mock.json', self.content_doc('B-L1-099', self.fresh[38:39]))
        h = tree_hash(REPO, ['content', 'data'])
        st = REPO / 'content' / 'staging'
        before = sorted(x.name for x in st.iterdir()) if st.exists() else None
        r = subprocess.run([sys.executable, 'tools/import_batch.py', 'stage', str(p), '--dry-run'], cwd=str(REPO), capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('mock-batch', r.stdout + r.stderr)
        self.assertEqual(h, tree_hash(REPO, ['content', 'data']))
        self.assertEqual(before, sorted(x.name for x in st.iterdir()) if st.exists() else None)   # 待審區沒有新增任何匯入

    def test_11_full_checks_after_imports(self):
        for cmd in (['tools/build_data.py', '--check'],):
            self.S.run(*cmd[1:], tool=cmd[0], check=True)
        r = subprocess.run(['node', 'tools/build_derived.mjs', '--check'], cwd=str(self.S.root), capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        r = subprocess.run(['node', 'tools/build_offline.mjs', '--check'], cwd=str(self.S.root), capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        after = self.S.runtime_ids()
        for qid, h in self.before_304.items():
            self.assertEqual(after.get(qid), h, qid)


L_TX = ['content/batches', 'content/questions', 'content/derived', 'content/authored-holds.json', 'data', 'sw.js']

if __name__ == '__main__':
    unittest.main(verbosity=2)
