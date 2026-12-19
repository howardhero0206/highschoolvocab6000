"""歷屆學測對照 (GSAT 111～115 crosswalk) 工具單元測試

- 正式對照檔與本站 data/ 一致 (不需要 GSAT repo)；核准紀錄若存在必須與內容雜湊一致。
- 以迷你 GSAT 字庫 (暫存資料夾) 驗證三層判定、排除原因、只用原題義、位置文字、可重現性。
- 驗證會擋下：候選字義詞性不符、非核准字義、sense 層、同一 canonical 對照不一致、counts 不一致。
- 核准：沒有紀錄＝不輸出；雜湊不符、核准者不符＝建置停止；執行期只含核准層級且不含 GSAT 中文字義。
"""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import crosswalk_lib as X  # noqa: E402

COMMIT = 'a' * 40


def mini_gsat(d):
    """迷你 GSAT lab：5 個整合詞條 (詞性相符、只有詞頭、詞形、片語、6,000 以外) 共 7 筆出處。"""
    def src(rid, year, part, origin, sp, n=1):
        return {'recordId': rid, 'year': year, 'part': {'code': part}, 'origin': origin, 'srcParsed': sp,
                'senseIds': [f'{rid}-O'] + [f'{rid}-X{i}' for i in range(1, n)]}

    def sense(rid, kind, pos, meaning, slot='O'):
        return {'senseId': f'{rid}-{slot}', 'kind': kind, 'pos': pos, 'posRaw': (pos[0] + '.') if pos else '', 'meaning': meaning,
                'example': {'en': 'GSAT example sentence.', 'zh': 'GSAT 例句中文'}}
    entries = [
        {'entryId': 'E00001', 'headword': 'apple', 'key': 'apple', 'type': 'word', 'subtype': 'single', 'variants': ['apple'],
         'sources': [src('R111-0001', 111, 'vocab', 'options', {'pattern': 'question-option', 'question': 3, 'questionRange': [3, 3], 'options': ['B']}, 2),
                     src('R113-0001', 113, 'reading', 'passage', {'pattern': 'group-paragraph', 'questionRange': [35, 38], 'paragraph': 2})],
         'senses': [sense('R111-0001', 'original', ['n'], '蘋果'), sense('R111-0001', 'extended', ['vt'], '延伸義不算', 'X1'), sense('R113-0001', 'original', ['n'], '蘋果')]},
        {'entryId': 'E00002', 'headword': 'run', 'key': 'run', 'type': 'word', 'subtype': 'single', 'variants': ['run'],
         'sources': [src('R112-0001', 112, 'cloze', 'passage', {'pattern': 'group-scope', 'questionRange': [47, 50], 'scope': '題組'})],
         'senses': [sense('R112-0001', 'original', ['n'], '一段時間')]},
        {'entryId': 'E00003', 'headword': 'running', 'key': 'running', 'type': 'word', 'subtype': 'single', 'variants': ['running'],
         'sources': [src('R114-0001', 114, 'vocab', 'options', {'pattern': 'question-option', 'question': 1, 'questionRange': [1, 1], 'options': ['A']})],
         'senses': [sense('R114-0001', 'original', ['adj'], '連續的')]},
        {'entryId': 'E00004', 'headword': 'a piece of cake', 'key': 'a piece of cake', 'type': 'phrase', 'subtype': 'idiom', 'variants': [],
         'sources': [src('R115-0001', 115, 'mixed', 'passage', {'pattern': 'group-passage', 'questionRange': [47, 50], 'passagePart': 'D'})],
         'senses': [sense('R115-0001', 'original', ['idiom'], '容易的事')]},
        {'entryId': 'E00005', 'headword': 'zymurgy', 'key': 'zymurgy', 'type': 'word', 'subtype': 'single', 'variants': [],
         'sources': [src('R115-0002', 115, 'wordbank', 'options', {'pattern': 'group-option', 'questionRange': [21, 30], 'options': ['C'], 'answerFor': 25})],
         'senses': [sense('R115-0002', 'original', ['n'], '釀造學')]},
    ]
    lab = Path(d) / 'lab'
    (lab / 'data').mkdir(parents=True)
    (lab / 'data' / 'lexicon.json').write_text(json.dumps({'title': 'mini', 'dataVersion': '1.0.0', 'counts': {'records': 7}, 'entries': entries}), encoding='utf-8')
    (lab / 'data' / 'canonical-senses.json').write_text(json.dumps({'groups': [{'id': 'R111-0001-O', 'members': ['R111-0001-O', 'R113-0001-O']}]}), encoding='utf-8')
    data = Path(d) / 'data'
    (data / 'levels' / 'L1').mkdir(parents=True)
    off = {'fields': ['entryId', 'headword', 'pos', 'level', 'forms', 'levelPage', 'alphaPage'],
           'entries': [['CEEC108-L1-0001', 'apple', 'n.', 1, ['apple'], 1, 1], ['CEEC108-L1-0002', 'run', 'v.', 1, ['run'], 1, 1]]}
    (data / 'official.json').write_text(json.dumps(off), encoding='utf-8')
    summ = {'formatVersion': 2, 'level': 1, 'entries': [
        [1, 1, [[1, 'apple', 'headword']], [[1, 1, 'n.', '蘋果'], [2, 1, 'n.', '蘋果樹'], [3, 1, 'vt.', '不存在的動詞']]],
        [2, 1, [[1, 'run', 'headword']], [[1, 1, 'vi.', '跑'], [2, 1, 'vt.', '經營']]]]}
    (data / 'levels' / 'L1' / 'summary.json').write_text(json.dumps(summ), encoding='utf-8')
    return lab, data


class RealCrosswalk(unittest.TestCase):
    def test_real_file_valid_against_data(self):
        doc = json.loads(X.CROSSWALK_PATH.read_text(encoding='utf-8'))
        errs = X.validate(doc, X.load_target(ROOT / 'data'))
        self.assertEqual(errs, [])
        layers, probs = X.approval_status(doc, X.load_approval(ROOT / 'content'))
        self.assertEqual(probs, [], '核准紀錄若存在必須與對照內容雜湊一致')
        c = doc['counts']
        self.assertEqual(c['records'], doc['source']['lexicon']['counts']['records'], '每筆 GSAT 出處都在對照或排除清單')
        self.assertEqual(c['linkedRecords'] + sum(c['excluded'].values()), c['records'])
        self.assertTrue(all(r['senseId'].endswith('-O') for r in doc['records']), '只以原題義對照')
        mf = json.loads((ROOT / 'data' / 'manifest.json').read_text(encoding='utf-8'))
        self.assertEqual(bool((mf.get('crosswalk') or {}).get('path')), bool(layers), '正式 data/ 只在核准後輸出對照檔')
        self.assertEqual((ROOT / 'data' / X.RUNTIME_REL).exists(), bool(layers))
        sw = (ROOT / 'sw.js').read_text(encoding='utf-8')
        self.assertEqual(('data/' + X.RUNTIME_REL) in sw, bool(layers), '核准後對照檔列入離線核心快取')


class Generate(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.lab, self.data = mini_gsat(self.tmp.name)
        self.doc = X.generate(self.lab, self.data, COMMIT)
        self.ents = X.load_target(self.data)

    def tearDown(self):
        self.tmp.cleanup()

    def rec(self, rid):
        return next(r for r in self.doc['records'] if r['id'] == rid)

    def test_layers_and_exclusions(self):
        a = self.rec('R111-0001')
        self.assertEqual(a['links'], [{'entryId': 'CEEC108-L1-0001', 'level': 'pos', 'senses': ['CEEC108-L1-0001-S001', 'CEEC108-L1-0001-S002']}])
        self.assertEqual(a['senseId'], 'R111-0001-O', '只用原題義，延伸義 X1 的 vt. 不影響詞性判定')
        self.assertEqual(self.rec('R113-0001')['canonical'], 'R111-0001-O')
        self.assertEqual(self.rec('R112-0001')['links'], [{'entryId': 'CEEC108-L1-0002', 'level': 'headword'}], '原題 n.，本站只有動詞 → 只有詞頭相符')
        ex = {x['id']: x for x in self.doc['excluded']}
        self.assertEqual(ex['R114-0001']['reason'], 'inflection')
        self.assertEqual(ex['R114-0001']['near'], ['CEEC108-L1-0002'])
        self.assertEqual(ex['R115-0001']['reason'], 'phrase')
        self.assertEqual(ex['R115-0002']['reason'], 'not-official')
        c = self.doc['counts']
        self.assertEqual((c['records'], c['linkedRecords'], c['posRecords'], c['headwordOnlyRecords'], c['linkedEntries'], c['highFrequencyEntries']), (6, 3, 2, 1, 2, 1))
        self.assertEqual(X.validate(self.doc, self.ents), [])

    def test_howard_overrides(self):
        ov = {'format': 'vocab6000-lab/gsat-crosswalk-overrides', 'items': [
            {'id': 'R112-0001', 'entryId': 'CEEC108-L1-0002', 'action': 'drop', 'decidedBy': 'Howard Chang', 'decidedAt': '2026-12-19T09:00:00+08:00', 'reasonZh': '拼字相同但不是同一個字'}]}
        doc = X.generate(self.lab, self.data, COMMIT, ov)
        self.assertNotIn('R112-0001', {r['id'] for r in doc['records']})
        self.assertEqual(next(x for x in doc['excluded'] if x['id'] == 'R112-0001')['reason'], 'howard-excluded')
        self.assertEqual(doc['howardDecisions'][0]['id'], 'R112-0001')
        self.assertEqual(X.validate(doc, self.ents), [])
        self.assertEqual(doc['counts']['linkedRecords'], 2)
        with self.assertRaises(ValueError):
            X.generate(self.lab, self.data, COMMIT, {**ov, 'items': [{**ov['items'][0], 'entryId': 'CEEC108-L1-0001'}]})   # 沒有對應的對照
        with self.assertRaises(ValueError):
            X.generate(self.lab, self.data, COMMIT, {**ov, 'items': [{**ov['items'][0], 'decidedBy': 'Claude'}]})

    def test_where_text(self):
        self.assertEqual(X.where_text(self.rec('R111-0001')['where']), '第 3 題 (選項 B)')
        self.assertEqual(X.where_text(self.rec('R113-0001')['where']), '第 35～38 題・第 2 段')
        self.assertEqual(X.where_text(self.rec('R112-0001')['where']), '第 47～50 題・題組')
        self.assertEqual(X.where_text({'q': [47, 50], 'passage': 'D'}), '第 47～50 題・D 篇')
        self.assertEqual(X.where_text({'q': [21, 30], 'opt': 'C'}), '第 21～30 題 (選項 C)')

    def test_reproducible_bytes(self):
        b1 = X.dumps_file(self.doc)
        b2 = X.dumps_file(X.generate(self.lab, self.data, COMMIT))
        self.assertEqual(b1, b2)
        self.assertEqual(json.loads(b1), self.doc)

    def test_validate_rejects_tampering(self):
        def bad(mut):
            d = copy.deepcopy(self.doc)
            mut(d)
            return X.validate(d, self.ents)
        self.assertTrue(bad(lambda d: d['records'][0]['links'][0]['senses'].append('CEEC108-L1-0001-S003')), '詞性不符的候選字義')
        self.assertTrue(bad(lambda d: d['records'][0]['links'][0]['senses'].append('CEEC108-L1-0001-S009')), '非核准字義')
        self.assertTrue(bad(lambda d: d['records'][0]['links'][0].update(level='sense')), 'sense 層須 G3 核准')
        self.assertTrue(bad(lambda d: d['records'][0].update(senseId='R111-0001-X1')), '只能用原題義')
        i113 = next(i for i, r in enumerate(self.doc['records']) if r['id'] == 'R113-0001')
        self.assertTrue(bad(lambda d: d['records'][i113]['links'][0].update(entryId='CEEC108-L1-0002', level='headword')), '同一 canonical 不一致')
        self.assertTrue(bad(lambda d: d['counts'].update(linkedEntries=99)), 'counts 不一致')
        self.assertTrue(bad(lambda d: d['records'].append(copy.deepcopy(d['records'][0]))), '重複紀錄')
        self.assertTrue(bad(lambda d: d['records'][i113]['links'][0].update(level='headword') or d['records'][i113]['links'][0].pop('senses')), '有詞性相符字義卻標詞頭層')

    def test_approval_and_runtime(self):
        self.assertEqual(X.approval_status(self.doc, None), ([], []))
        ok = {'format': 'vocab6000-lab/gsat-crosswalk-approval', 'crosswalkId': X.CROSSWALK_ID, 'layers': ['headword', 'pos'],
              'recordsHash': X.records_hash(self.doc), 'recordCount': len(self.doc['records']), 'approvedBy': 'Howard Chang', 'approvedAt': '2026-12-19T00:00:00+08:00'}
        self.assertEqual(X.approval_status(self.doc, ok), (['headword', 'pos'], []))
        self.assertTrue(X.approval_status(self.doc, {**ok, 'approvedBy': 'Claude'})[1])
        self.assertTrue(X.approval_status(self.doc, {**ok, 'layers': ['headword']})[1])
        d = copy.deepcopy(self.doc)
        d['records'][0]['where']['q'] = [4, 4]
        self.assertTrue(X.approval_status(d, ok)[1], '內容變更後核准失效')
        rt = X.runtime_doc(self.doc, ['headword', 'pos'])
        self.assertEqual(rt['format'], 'vocab6000-lab/gsat-crosswalk-runtime')
        self.assertEqual([e[0] for e in rt['entries']], ['CEEC108-L1-0001', 'CEEC108-L1-0002'])
        self.assertEqual(rt['entries'][0][1][0], [111, 0, 0, '第 3 題 (選項 B)', 1, 'R111-0001'])
        txt = json.dumps(rt, ensure_ascii=False)
        for s in ('蘋果', '一段時間', 'GSAT example', 'GSAT 例句'):
            self.assertNotIn(s, txt, '執行期不複製 GSAT 中文字義或例句')
        self.assertEqual(X.runtime_doc(self.doc, [])['entries'], [])


if __name__ == '__main__':
    unittest.main()
