"""歷屆學測對照 (GSAT 111～115 crosswalk) 工具單元測試

- 正式對照檔與本站 data/ 一致 (不需要 GSAT repo)；核准紀錄若存在必須與內容雜湊一致。
- 以迷你 GSAT 字庫 (暫存資料夾) 驗證三層判定、排除原因、只用原題義、位置文字、可重現性。
- 驗證會擋下：候選字義詞性不符、非核准字義、sense 層、同一 canonical 對照不一致、counts 不一致。
- 核准：沒有紀錄＝不輸出；雜湊不符、核准者不符＝建置停止；執行期只含核准層級且不含 GSAT 中文字義。
- G1 修正 (2026-12-21)：
  G1-01 抽查核准：空白、重複、缺漏、題號存在但詞條 ID 錯誤、版本不符都拒絕；承接舊抽查要能重建原版 (含 2026-12-19 的 58 筆真實紀錄)
  G1-02 對照＋排除互斥且覆蓋固定快照全部出處 ID；排除清單重複即使重算統計也拒絕；核准雜湊涵蓋排除清單、統計、待決標記
  G1-03／04／05／08 出處覆核：參考答案移出、詞性及位置校正 (原值須與快照相同)、待決標記；分詞 (pp) 不算動詞
  G1-09 不規則詞形只用來辨認排除原因；連字號字與縮約形式分開
  G1-10 詞性只查命中詞形所屬的已核准字義 (括號詞頭)；Howard 剔除在新版由規則涵蓋時仍保留紀錄
  G1-11 位置欄位：題號順序、大題範圍、允許值；執行期只有結構化欄位
- G3 字義層 (2026-12-21)：
  匯入 G2 審查結果 (前 14 欄須與送審版相同、MATCH 須為候選、NEED-HOWARD 須經 Howard 判定、改判保留原判定)；
  generate 套用到每個詞性層對照 (缺審查、未用到的審查、POS-WRONG 未經 Howard 移出都拒絕)；驗證擋下竄改；雜湊 3 涵蓋字義判定；
  核准須三層一起；執行期第 12 欄＝考題字義 (senseId／-／空白)；G1 核准 (2026-12-21 06:50) 移到 history 仍可驗證。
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
HIST = ROOT / 'content' / 'crosswalk' / 'history' / '2026-12-19'
HIST2 = ROOT / 'content' / 'crosswalk' / 'history' / '2026-12-21'
SPOT2 = ROOT / 'content' / 'crosswalk' / 'spot-check' / '2026-12-21'
import gsat_crosswalk as G  # noqa: E402


def load(p):
    return json.loads(Path(p).read_text(encoding='utf-8'))


def mini_gsat(d):
    """迷你 GSAT lab：詞性相符、只有詞頭、詞形 (規則及不規則)、片語、連字號、縮約、6,000 以外、分詞、括號詞頭。"""
    def src(rid, year, part, origin, sp, n=1, raw=None):
        return {'recordId': rid, 'year': year, 'part': {'code': part}, 'origin': origin, 'src': raw or f'{rid}-src', 'srcParsed': sp,
                'senseIds': [f'{rid}-O'] + [f'{rid}-X{i}' for i in range(1, n)]}

    def sense(rid, kind, pos, meaning, slot='O'):
        return {'senseId': f'{rid}-{slot}', 'kind': kind, 'pos': pos, 'posRaw': (pos[0] + '.') if pos else '', 'meaning': meaning,
                'example': {'en': 'GSAT example sentence.', 'zh': 'GSAT 例句中文'}}

    def word(eid, hw, sources, senses, typ='word', sub='single'):
        return {'entryId': eid, 'headword': hw, 'key': hw, 'type': typ, 'subtype': sub, 'variants': [hw], 'sources': sources, 'senses': senses}
    entries = [
        word('E00001', 'apple',
             [src('R111-0001', 111, 'vocab', 'options', {'pattern': 'question-option', 'question': 3, 'questionRange': [3, 3], 'options': ['B']}, 2),
              src('R113-0001', 113, 'reading', 'passage', {'pattern': 'group-paragraph', 'questionRange': [35, 38], 'paragraph': 2})],
             [sense('R111-0001', 'original', ['n'], '蘋果'), sense('R111-0001', 'extended', ['vt'], '延伸義不算', 'X1'), sense('R113-0001', 'original', ['n'], '蘋果')]),
        word('E00002', 'run', [src('R112-0001', 112, 'mixed', 'passage', {'pattern': 'group-scope', 'questionRange': [47, 50], 'scope': '題組'})],
             [sense('R112-0001', 'original', ['n'], '一段時間')]),
        word('E00003', 'running', [src('R114-0001', 114, 'vocab', 'options', {'pattern': 'question-option', 'question': 1, 'questionRange': [1, 1], 'options': ['A']})],
             [sense('R114-0001', 'original', ['adj'], '連續的')]),
        word('E00004', 'a piece of cake', [src('R115-0001', 115, 'mixed', 'passage', {'pattern': 'group-passage', 'questionRange': [47, 50], 'passagePart': 'D'})],
             [sense('R115-0001', 'original', ['idiom'], '容易的事')], typ='phrase', sub='idiom'),
        word('E00005', 'zymurgy', [src('R115-0002', 115, 'wordbank', 'options', {'pattern': 'group-option', 'questionRange': [21, 30], 'options': ['C'], 'answerFor': 25})],
             [sense('R115-0002', 'original', ['n'], '釀造學')]),
        word('E00006', 'ran', [src('R111-0002', 111, 'cloze', 'options', {'pattern': 'question-option', 'question': 12, 'questionRange': [12, 12], 'options': ['B']})],
             [sense('R111-0002', 'original', ['vi'], 'run 過去式')]),
        word('E00007', 'well-known', [src('R112-0002', 112, 'reading', 'passage', {'pattern': 'group-paragraph', 'questionRange': [35, 38], 'paragraph': 1})],
             [sense('R112-0002', 'original', ['adj'], '有名的')], sub='hyphenated'),
        word('E00008', "don't", [src('R112-0003', 112, 'reading', 'passage', {'pattern': 'group-paragraph', 'questionRange': [39, 42], 'paragraph': 1})],
             [sense('R112-0003', 'original', ['aux'], '不')], sub='contraction'),
        word('E00009', 'run', [src('R114-0002', 114, 'reading', 'passage', {'pattern': 'group-paragraph', 'questionRange': [43, 46], 'paragraph': 3})],
             [sense('R114-0002', 'original', ['adj', 'pp'], '經營的 (分詞)')]),
        word('E00010', 'content', [src('R115-0003', 115, 'reading', 'passage', {'pattern': 'group-paragraph', 'questionRange': [43, 46], 'paragraph': 2})],
             [sense('R115-0003', 'original', ['n'], '含量')]),
    ]
    lab = Path(d) / 'lab'
    (lab / 'data').mkdir(parents=True)
    (lab / 'data' / 'lexicon.json').write_text(json.dumps({'title': 'mini', 'dataVersion': '1.0.0', 'counts': {'records': 11}, 'entries': entries}), encoding='utf-8')
    (lab / 'data' / 'canonical-senses.json').write_text(json.dumps({'groups': [{'id': 'R111-0001-O', 'members': ['R111-0001-O', 'R113-0001-O']}]}), encoding='utf-8')
    data = Path(d) / 'data'
    (data / 'levels' / 'L1').mkdir(parents=True)
    off = {'fields': ['entryId', 'headword', 'pos', 'level', 'forms', 'levelPage', 'alphaPage'],
           'entries': [['CEEC108-L1-0001', 'apple', 'n.', 1, ['apple'], 1, 1], ['CEEC108-L1-0002', 'run', 'v.', 1, ['run'], 1, 1],
                       ['CEEC108-L1-0003', 'content(ment)', 'v./(n.)', 1, ['content', 'contentment'], 1, 1],
                       ['CEEC108-L1-0004', 'content', 'n./adj.', 1, ['content'], 1, 1]]}
    (data / 'official.json').write_text(json.dumps(off), encoding='utf-8')
    summ = {'formatVersion': 2, 'level': 1, 'entries': [
        [1, 1, [[1, 'apple', 'headword']], [[1, 1, 'n.', '蘋果'], [2, 1, 'n.', '蘋果樹'], [3, 1, 'vt.', '不存在的動詞']]],
        [2, 1, [[1, 'run', 'headword']], [[1, 1, 'vi.', '跑'], [2, 1, 'vt.', '經營']]],
        [3, 1, [[1, 'content', 'headword'], [2, 'contentment', 'derived']], [[1, 1, 'vt.', '使滿足'], [2, 2, 'n.', '滿足']]],
        [4, 1, [[1, 'content', 'headword']], [[1, 1, 'n.', '內容；含量'], [2, 1, 'adj.', '滿足的']]]]}
    (data / 'levels' / 'L1' / 'summary.json').write_text(json.dumps(summ), encoding='utf-8')
    return lab, data


def review_doc(items):
    base = {'reviewedBy': 'Claude', 'reviewedAt': '2026-12-21', 'reasonZh': '測試', 'evidence': {'exam': '測試'}}
    return {'format': 'vocab6000-lab/gsat-source-review', 'formatVersion': 1, 'crosswalkId': X.CROSSWALK_ID, 'items': [{**base, **x} for x in items]}


OVERRIDE = {'format': 'vocab6000-lab/gsat-crosswalk-overrides', 'items': [
    {'id': 'R112-0001', 'entryId': 'CEEC108-L1-0002', 'action': 'drop', 'decidedBy': 'Howard Chang', 'decidedAt': '2026-12-19T09:00:00+08:00', 'reasonZh': '拼字相同但不是同一個字'}]}


class RealCrosswalk(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = load(X.CROSSWALK_PATH)

    def test_real_file_valid_against_data(self):
        doc = self.doc
        errs = X.validate(doc, X.load_target(ROOT / 'data'), ROOT / 'content')
        self.assertEqual(errs, [])
        layers, probs = X.approval_status(doc, X.load_approval(ROOT / 'content'))
        self.assertEqual(probs, [], '核准紀錄若存在必須與對照內容雜湊一致')
        c = doc['counts']
        self.assertEqual(c['records'], doc['source']['lexicon']['counts']['records'], '每筆 GSAT 出處都在對照或排除清單')
        self.assertEqual(c['records'], doc['source']['lexicon']['recordIds']['count'])
        self.assertEqual(c['linkedRecords'] + sum(c['excluded'].values()), c['records'])
        self.assertTrue(all(r['senseId'].endswith('-O') for r in doc['records']), '只以原題義對照')
        mf = load(ROOT / 'data' / 'manifest.json')
        self.assertEqual(bool((mf.get('crosswalk') or {}).get('path')), bool(layers), '正式 data/ 只在核准後輸出對照檔')
        self.assertEqual((ROOT / 'data' / X.RUNTIME_REL).exists(), bool(layers))
        sw = (ROOT / 'sw.js').read_text(encoding='utf-8')
        self.assertEqual(('data/' + X.RUNTIME_REL) in sw, bool(layers), '核准後對照檔列入離線核心快取')

    def test_g1_corrections_in_real_file(self):
        doc = self.doc
        rec = {r['id']: r for r in doc['records']}
        ex = {x['id']: x for x in doc['excluded']}
        # G1-03：115 第 47、48 題參考答案移出；B 篇 blend 保留；高頻由資料計算
        self.assertEqual(ex['R115-0232']['reason'], 'answer-key')
        self.assertEqual(ex['R115-0233']['reason'], 'answer-key')
        self.assertIn('R115-0218', rec)
        self.assertEqual(rec['R115-0218']['where'].get('passage'), 'B')
        hf = X.high_frequency(doc)
        self.assertEqual(len(hf), doc['counts']['highFrequencyEntries'])
        inno = [l['entryId'] for r in doc['records'] if r['headword'] == 'innovation' for l in r['links']]
        self.assertTrue(inno and all(eid not in hf for eid in inno), 'innovation 只剩 114 學年度，不是歷屆高頻')
        # G1-04：faithful 名詞用法 → 只有詞頭，保留選項 E
        f = rec['R114-0085']
        self.assertEqual((f['gsatPos'], f['origin'], f['where'].get('opt')), (['n'], 'options', 'E'))
        self.assertTrue(all(l['level'] == 'headword' for l in f['links']))
        # G1-05：分詞不算動詞；Howard 2026-12-21 決定 decay、swell 排除，cast 保留只有詞頭；沒有待決出處
        self.assertFalse([r['id'] for r in doc['records'] if r.get('pending')])
        self.assertEqual(doc['counts']['pendingRecords'], 0)
        self.assertFalse([r['id'] for r in doc['records'] if 'v' in r['gsatPos'] and 'pp' in r['gsatPos']])
        self.assertEqual((ex['R115-0148']['reason'], ex['R112-0110']['reason']), ('howard-excluded', 'howard-excluded'))
        self.assertTrue(all(l['level'] == 'headword' for l in rec['R115-0188']['links']))
        # G1-06：fare 維持 Howard 抽查決定 (只有詞頭)
        self.assertTrue(all(l['level'] == 'headword' for l in rec['R113-0146']['links']))
        dec = {(x['id'], x['entryId']): x['restore'] for x in doc['howardDecisions']}
        self.assertEqual(dec[('R115-0148', 'CEEC108-L5-0257')]['effect'], 'applied')
        self.assertIn('record', dec[('R112-0110', 'CEEC108-L3-0879')], '整筆排除：保留原紀錄供承接驗證重建')
        # G1-08
        self.assertEqual((rec['R115-0099']['where'], rec['R115-0099']['origin']), ({'q': [42, 42], 'opt': 'B'}, 'options'))
        self.assertEqual((rec['R115-0100']['where'], rec['R115-0100']['origin']), ({'q': [43, 43], 'opt': 'C'}, 'options'))
        # G1-09
        self.assertEqual(ex['R111-0046']['reason'], 'inflection')
        self.assertEqual(sorted(x['headword'] for x in doc['excluded'] if x['reason'] == 'hyphenated'), ['bottled-up', 'short-lived', 'single-handedly', 'war-torn'])
        self.assertEqual(len([x for x in doc['excluded'] if x['reason'] == 'contraction']), 4)
        # G1-10：content 的剔除決定仍對應同一筆，新版由詞形範圍規則涵蓋
        d = {(x['id'], x['entryId']): x for x in doc['howardDecisions']}
        self.assertEqual(d[('R114-0157', 'CEEC108-L4-0202')]['restore'], {'effect': 'rule'})
        self.assertEqual([l['entryId'] for l in rec['R114-0157']['links']], ['CEEC108-L4-0201'])

    def test_history_spot_check_inheritance(self):
        """G1-01：2026-12-19 的 58 筆抽查 (55 通過＋3 剔除) 可承接到當時核准的版本；新版有其他變更，不能直接承接。"""
        sheet, res = load(HIST / 'Howard_抽查表_項目.json'), load(HIST / 'Howard_抽查結果.json')
        reviewed, approved = load(HIST / 'gsat-111-115.reviewed.json'), load(HIST / 'gsat-111-115.approved.json')
        self.assertEqual(X.records_hash(reviewed, 1), sheet['recordsHash'])
        self.assertEqual(X.records_hash(approved, 1), load(HIST / 'HOWARD_GSAT_CROSSWALK_APPROVAL.json')['recordsHash'])
        r = X.check_spot(approved, sheet, res, reviewed)
        self.assertEqual((r['problems'], r['mode'], r['changes'], r['counts']), ([], 'inherited', [], {'pass': 55, 'dropped': 3, 'fail': 0}))
        self.assertTrue(X.check_spot(approved, sheet, res)['problems'], '沒有送審原版時拒絕承接')
        r = X.check_spot(self.doc, sheet, res, reviewed)
        self.assertTrue(r['problems'] and r['changes'], '新版的其他變更須另行複審')
        changed = {c[0] for c in r['changes']}
        self.assertTrue({'R115-0232', 'R115-0233', 'R114-0085', 'R114-0157'} <= changed)
        appr = X.load_approval(ROOT / 'content')
        if appr:     # 舊核准 (2026-12-19) 不能沿用：目前的核准必須是新版直接抽查
            self.assertNotEqual(appr['recordsHash'], load(HIST / 'HOWARD_GSAT_CROSSWALK_APPROVAL.json')['recordsHash'])
            self.assertEqual(appr['spotCheck']['mode'], 'direct')

    def test_current_approval_matches_spot_check(self):
        """目前的核准紀錄須對應 content/crosswalk/spot-check/ 保存的抽查表、項目清單及 Howard 判定 (逐檔雜湊、逐筆重新核對)。"""
        appr = X.load_approval(ROOT / 'content')
        if not appr:
            self.skipTest('尚未核准')
        sc = appr['spotCheck']
        dirs = [p.parent for p in sorted((ROOT / 'content' / 'crosswalk' / 'spot-check').glob('*/Howard_抽查表_項目.json'))
                if load(p).get('sheet') == sc['sheet']]
        self.assertEqual(len(dirs), 1, '找不到核准紀錄對應的抽查檔')
        d = dirs[0]
        sheet, res = load(d / 'Howard_抽查表_項目.json'), load(d / 'Howard_抽查結果.json')
        self.assertEqual(X.file_sha256(d / sc['sheet']), sc['sheetSha256'])
        self.assertEqual((sheet['sheetSha256'], sheet['recordsHash']), (sc['sheetSha256'], sc['sheetRecordsHash']))
        self.assertEqual(sc['sheetRecordsHash'], appr['recordsHash'])
        self.assertEqual(appr['recordsHash'], X.records_hash(self.doc))
        r = X.check_spot(self.doc, sheet, res)
        self.assertEqual((r['problems'], r['mode']), ([], 'direct'))
        self.assertEqual((r['counts']['pass'], r['counts']['dropped'], len(res['items'])), (sc['passed'], sc['dropped'], sc['items']))
        self.assertTrue(all(x.get('by') == 'Howard Chang' for x in res.get('decision') or [None]), '判定須為 Howard')


class Generate(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.lab, self.data = mini_gsat(self.tmp.name)
        self.doc = X.generate(self.lab, self.data, COMMIT)
        self.ents = X.load_target(self.data)

    def tearDown(self):
        self.tmp.cleanup()

    def rec(self, rid, doc=None):
        return next(r for r in (doc or self.doc)['records'] if r['id'] == rid)

    def ex(self, doc=None):
        return {x['id']: x for x in (doc or self.doc)['excluded']}

    def test_layers_and_exclusions(self):
        a = self.rec('R111-0001')
        self.assertEqual(a['links'], [{'entryId': 'CEEC108-L1-0001', 'level': 'pos', 'senses': ['CEEC108-L1-0001-S001', 'CEEC108-L1-0001-S002']}])
        self.assertEqual(a['senseId'], 'R111-0001-O', '只用原題義，延伸義 X1 的 vt. 不影響詞性判定')
        self.assertEqual(self.rec('R113-0001')['canonical'], 'R111-0001-O')
        self.assertEqual(self.rec('R112-0001')['links'], [{'entryId': 'CEEC108-L1-0002', 'level': 'headword'}], '原題 n.，本站只有動詞 → 只有詞頭相符')
        ex = self.ex()
        self.assertEqual((ex['R114-0001']['reason'], ex['R114-0001']['near']), ('inflection', ['CEEC108-L1-0002']))
        self.assertEqual(ex['R115-0001']['reason'], 'phrase')
        self.assertEqual(ex['R115-0002']['reason'], 'not-official')
        c = self.doc['counts']
        self.assertEqual((c['records'], c['linkedRecords'], c['posRecords'], c['headwordOnlyRecords'], c['linkedEntries'], c['highFrequencyEntries']), (11, 5, 3, 2, 3, 2))
        self.assertEqual(X.validate(self.doc, self.ents), [])

    def test_g1_09_irregular_hyphenated_contraction(self):
        ex = self.ex()
        self.assertEqual((ex['R111-0002']['reason'], ex['R111-0002']['near']), ('inflection', ['CEEC108-L1-0002']), '不規則詞形 ran→run 只用來辨認排除原因')
        self.assertNotIn('R111-0002', {r['id'] for r in self.doc['records']})
        self.assertEqual(ex['R112-0002']['reason'], 'hyphenated')
        self.assertEqual(ex['R112-0003']['reason'], 'contraction')

    def test_g1_05_participle_is_not_verb(self):
        r = self.rec('R114-0002')
        self.assertEqual(r['gsatPos'], ['adj', 'pp'])
        self.assertEqual(r['links'], [{'entryId': 'CEEC108-L1-0002', 'level': 'headword'}], '分詞形容詞不對到本站動詞字義')
        self.assertEqual(X.pos_groups(['adj', 'pp']), ['adj', 'pp'])
        self.assertEqual(X.pos_groups('vt./vi.'), ['v'])

    def test_g1_10_form_scope(self):
        r = self.rec('R115-0003')
        self.assertEqual(r['links'], [{'entryId': 'CEEC108-L1-0004', 'level': 'pos', 'senses': ['CEEC108-L1-0004-S001']}],
                         'content(ment) 只命中詞形 1 (vt.)；詞形 2 contentment 的 n. 不算詞性相符，所以只對到 content (n.)')
        e = self.ents['CEEC108-L1-0003']
        self.assertEqual(X.form_scoped_senses(e, {'content'}, ['n']), [])
        self.assertEqual(X.form_scoped_senses(e, {'contentment'}, ['n']), ['CEEC108-L1-0003-S002'])
        self.assertEqual(X.form_scoped_senses(e, {'content(ment)'}, ['n', 'v']), [], '括號詞頭本身不屬於任何已核准詞形，只能比對詞頭')
        bad = copy.deepcopy(self.doc)
        i = next(i for i, x in enumerate(bad['records']) if x['id'] == 'R115-0003')
        bad['records'][i]['links'].append({'entryId': 'CEEC108-L1-0003', 'level': 'pos', 'senses': ['CEEC108-L1-0003-S002']})
        self.assertTrue(any('不屬於命中的詞形' in e for e in X.validate(bad, self.ents)))
        # build_data 用的目標 (formId) 與 load_target (詞形號) 範圍相同
        off = [{'entryId': 'CEEC108-L1-0003', 'officialHeadword': 'content(ment)', 'level': 1, 'officialPos': 'v./(n.)', 'searchForms': ['content', 'contentment']}]
        appr = {'CEEC108-L1-0003': {'forms': [('CEEC108-L1-0003-F01', 'content'), ('CEEC108-L1-0003-F02', 'contentment')],
                                    'senses': {'CEEC108-L1-0003-S001': ('vt.', 'CEEC108-L1-0003-F01'), 'CEEC108-L1-0003-S002': ('n.', 'CEEC108-L1-0003-F02')}}}
        tb = X.target_from_build(off, appr)['CEEC108-L1-0003']
        self.assertEqual((tb['formOf'], tb['senseForm'], tb['senses'], sorted(tb['forms'])), (e['formOf'], e['senseForm'], e['senses'], sorted(e['forms'])))
        # Howard 剔除 content→content(ment) 在新版由規則涵蓋：仍對應同一筆，保留決定並記為 rule
        ov = {'format': OVERRIDE['format'], 'items': [{**OVERRIDE['items'][0], 'id': 'R115-0003', 'entryId': 'CEEC108-L1-0003'}]}
        d = X.generate(self.lab, self.data, COMMIT, ov)
        self.assertEqual(d['howardDecisions'][0]['restore'], {'effect': 'rule'})
        self.assertEqual(self.rec('R115-0003', d)['links'], r['links'])
        self.assertEqual(X.validate(d, self.ents), [])
        with self.assertRaises(ValueError):     # 剔除的詞條根本不是這筆出處的詞頭 → 錯誤
            X.generate(self.lab, self.data, COMMIT, {**ov, 'items': [{**ov['items'][0], 'id': 'R113-0001', 'entryId': 'CEEC108-L1-0002'}]})

    def build_ents(self):
        """build_data.py 的目標 (target_from_build，formId 字串) — 由迷你 data/ 轉成建置時的輸入格式。"""
        off = load(self.data / 'official.json')
        rows = [dict(zip(off['fields'], r)) for r in off['entries']]
        offs = [{'entryId': e['entryId'], 'officialHeadword': e['headword'], 'level': e['level'], 'officialPos': e['pos'], 'searchForms': e['forms']} for e in rows]
        appr = {}
        for no, _c, forms, senses in load(self.data / 'levels' / 'L1' / 'summary.json')['entries']:
            eid = f'CEEC108-L1-{no:04d}'
            appr[eid] = {'forms': [(f'{eid}-F{fn:02d}', t) for fn, t, *_ in forms],
                         'senses': {f'{eid}-S{sn:03d}': (pos, f'{eid}-F{fn:02d}') for sn, fn, pos, *_ in senses}}
        return X.target_from_build(offs, appr)

    def test_g1_10_single_headword_rule(self):
        """G1-10：generate、verify、build 用同一個正規化 GSAT 詞頭判定；GSAT 的 key／variants 只有命中時不對照。"""
        lex_p = self.lab / 'data' / 'lexicon.json'
        lex = load(lex_p)

        def add(eid, hw, key, variants, rid, pos):
            lex['entries'].append({'entryId': eid, 'headword': hw, 'key': key, 'type': 'word', 'subtype': 'single', 'variants': variants,
                                   'sources': [{'recordId': rid, 'year': 113, 'part': {'code': 'reading'}, 'origin': 'passage', 'src': f'{rid}-src',
                                                'srcParsed': {'pattern': 'group-paragraph', 'questionRange': [39, 42], 'paragraph': 1}, 'senseIds': [f'{rid}-O']}],
                                   'senses': [{'senseId': f'{rid}-O', 'kind': 'original', 'pos': pos, 'posRaw': pos[0] + '.', 'meaning': '測試',
                                               'example': {'en': 'x', 'zh': 'x'}}]})
        add('E00011', 'aple', 'apple', ['aple'], 'R113-0002', ['n'])               # 只有 key 命中
        add('E00012', 'pomme', 'pomme', ['pomme', 'apple'], 'R113-0003', ['n'])     # 只有 variants 命中
        add('E00013', 'Apple', 'apple', ['APPLE'], 'R113-0004', ['n'])             # 詞頭本身正規化後命中
        add('E00014', 'runs', 'run', ['run'], 'R113-0005', ['vi'])                 # key／variants 是原形 → 仍只當詞形不同排除
        lex['counts']['records'] = 15
        lex_p.write_text(json.dumps(lex), encoding='utf-8')
        d = X.generate(self.lab, self.data, COMMIT)
        ex = self.ex(d)
        self.assertEqual((ex['R113-0002']['reason'], ex['R113-0002'].get('near')), ('not-official', None), '只有 key 命中：不對照')
        self.assertEqual((ex['R113-0003']['reason'], ex['R113-0003'].get('near')), ('not-official', None), '只有 variants 命中：不對照')
        self.assertEqual(self.rec('R113-0004', d)['links'], [{'entryId': 'CEEC108-L1-0001', 'level': 'pos', 'senses': ['CEEC108-L1-0001-S001', 'CEEC108-L1-0001-S002']}])
        self.assertEqual((ex['R113-0005']['reason'], ex['R113-0005']['near']), ('inflection', ['CEEC108-L1-0002']))
        build = self.build_ents()
        self.assertEqual(X.validate(d, self.ents), [], 'verify (load_target) 通過')
        self.assertEqual(X.validate(d, build), [], 'build (target_from_build) 通過')
        self.assertEqual(X.key_index(build), X.key_index(self.ents), 'build 與 verify 的詞頭索引相同')

        def recount(doc):
            doc['counts'] = X.summarize(doc['records'], doc['excluded'])
            return doc

        # 把只有 key 命中的出處改成對照 → verify、build 都拒絕
        bad = copy.deepcopy(d)
        x = next(x for x in bad['excluded'] if x['id'] == 'R113-0002')
        bad['excluded'].remove(x)
        base = self.rec('R113-0004', bad)
        bad['records'].append({**base, 'id': 'R113-0002', 'headword': 'aple', 'senseId': 'R113-0002-O', 'canonical': 'R113-0002-O', 'gsatEntryId': 'E00011'})
        recount(bad)
        for ents in (self.ents, build):
            errs = X.validate(bad, ents)
            self.assertTrue(any('aple 與 CEEC108-L1-0001 不相符' in e for e in errs), errs)
            self.assertTrue(any("'aple' 重算" in e for e in errs), errs)
        # 只有 variants 命中的排除紀錄填上 near → 拒絕
        bad = copy.deepcopy(d)
        next(x for x in bad['excluded'] if x['id'] == 'R113-0003')['near'] = ['CEEC108-L1-0001']
        self.assertTrue(any('R113-0003：near 應為' in e for e in X.validate(bad, build)))
        # 詞形不同改標 6,000 以外 → 拒絕；正規化詞頭有命中卻標排除 → 拒絕
        bad = copy.deepcopy(d)
        y = next(x for x in bad['excluded'] if x['id'] == 'R113-0005')
        y['reason'] = 'not-official'
        y.pop('near')
        self.assertTrue(any('R113-0005' in e for e in X.validate(recount(bad), self.ents)))
        bad = copy.deepcopy(d)
        r = self.rec('R113-0004', bad)
        bad['records'].remove(r)
        bad['excluded'].append({'id': 'R113-0004', 'year': 113, 'headword': 'Apple', 'reason': 'not-official'})
        self.assertTrue(any("'apple' 命中本站詞條" in e for e in X.validate(recount(bad), build)))
        # 少對照或多對照一個命中詞條 (例 content 多加 content(ment) 詞頭層) → 依同一判定重算後拒絕
        bad = copy.deepcopy(d)
        self.rec('R115-0003', bad)['links'].append({'entryId': 'CEEC108-L1-0003', 'level': 'headword'})
        self.assertTrue(any("R115-0003：依正規化 GSAT 詞頭 'content' 重算" in e for e in X.validate(recount(bad), build)))

    def test_howard_overrides(self):
        doc = X.generate(self.lab, self.data, COMMIT, OVERRIDE)
        self.assertNotIn('R112-0001', {r['id'] for r in doc['records']})
        self.assertEqual(self.ex(doc)['R112-0001']['reason'], 'howard-excluded')
        self.assertEqual(doc['howardDecisions'][0]['id'], 'R112-0001')
        self.assertEqual(doc['howardDecisions'][0]['restore']['effect'], 'applied')
        self.assertEqual(X.validate(doc, self.ents), [])
        self.assertEqual(doc['counts']['linkedRecords'], 4)
        with self.assertRaises(ValueError):
            X.generate(self.lab, self.data, COMMIT, {**OVERRIDE, 'items': [{**OVERRIDE['items'][0], 'entryId': 'CEEC108-L1-0001'}]})   # 沒有對應的對照
        with self.assertRaises(ValueError):
            X.generate(self.lab, self.data, COMMIT, {**OVERRIDE, 'items': [{**OVERRIDE['items'][0], 'decidedBy': 'Claude'}]})
        restored = X.restore_drops(doc)
        self.assertEqual(X.records_hash(restored), X.records_hash(self.doc), '把剔除加回可重建原版')

    def test_g1_source_review(self):
        rv = review_doc([
            {'key': 'G1-03', 'id': 'R113-0001', 'field': 'occurrence', 'from': 'R113-0001-src', 'to': 'answer-key', 'status': 'applied'},
            {'key': 'G1-04', 'id': 'R111-0001', 'field': 'pos', 'from': ['n'], 'to': ['adj'], 'status': 'applied'},
            {'key': 'G1-08', 'id': 'R114-0002', 'field': 'where', 'from': {'q': [43, 46], 'para': 3}, 'to': {'q': [43, 46], 'para': 4}, 'status': 'applied'},
            {'key': 'G1-05', 'id': 'R114-0002', 'field': 'hold', 'status': 'pending-howard'},
        ])
        d = X.generate(self.lab, self.data, COMMIT, None, rv)
        self.assertEqual(self.ex(d)['R113-0001']['reason'], 'answer-key', '參考答案移出對照與統計')
        self.assertEqual(d['counts']['highFrequencyEntries'], 1, 'apple 只剩 111 (不再是高頻)，run 仍是；高頻由資料重算')
        self.assertEqual(self.rec('R111-0001', d)['links'], [{'entryId': 'CEEC108-L1-0001', 'level': 'headword'}], '詞性校正後只有詞頭相符')
        self.assertEqual(self.rec('R114-0002', d)['where'], {'q': [43, 46], 'para': 4})
        self.assertEqual(self.rec('R114-0002', d)['pending'], 'G1-05')
        self.assertEqual(d['counts']['pendingRecords'], 1)
        self.assertNotEqual(X.records_hash(d), X.records_hash(self.doc))
        ok = {'format': 'vocab6000-lab/gsat-crosswalk-approval', 'crosswalkId': X.CROSSWALK_ID, 'layers': ['headword', 'pos'], 'hashVersion': X.HASH_VERSION,
              'recordsHash': X.records_hash(d), 'recordCount': len(d['records']), 'approvedBy': 'Howard Chang', 'approvedAt': '2026-12-21T00:00:00+08:00'}
        self.assertTrue(any('pending' in p for p in X.approval_status(d, ok)[1]), '有待決出處不能上線')
        with self.assertRaises(ValueError):    # 原值與快照不同
            X.generate(self.lab, self.data, COMMIT, None, review_doc([{'key': 'G1-04', 'id': 'R111-0001', 'field': 'pos', 'from': ['adj'], 'to': ['n'], 'status': 'applied'}]))
        with self.assertRaises(ValueError):    # 沒有對應的出處
            X.generate(self.lab, self.data, COMMIT, None, review_doc([{'key': 'G1-04', 'id': 'R111-0009', 'field': 'pos', 'from': ['n'], 'to': ['adj'], 'status': 'applied'}]))
        with self.assertRaises(ValueError):    # 缺少證據
            X.generate(self.lab, self.data, COMMIT, None, {**rv, 'items': [{**rv['items'][0], 'evidence': None}]})
        # Howard 已決定的 hold：不標 pending；排除要有對應的 drop，保留要是只有詞頭
        hold = {'key': 'G1-05', 'id': 'R114-0002', 'field': 'hold', 'status': 'applied', 'decidedBy': 'Howard Chang', 'decidedAt': '2026-12-21T04:19:44+08:00', 'decisionZh': '測試'}
        rv2 = review_doc([rv['items'][1], {**hold, 'id': 'R111-0001', 'to': 'keep-headword'}])
        d2 = X.generate(self.lab, self.data, COMMIT, None, rv2)
        self.assertNotIn('pending', self.rec('R111-0001', d2))
        self.assertEqual(d2['counts']['pendingRecords'], 0)
        self.assertEqual(d2['sourceReview']['pendingHoward'], 0)
        for bad in ({**hold, 'to': 'maybe'}, {**hold, 'to': 'keep-headword', 'decidedBy': 'Claude'}, {**hold, 'to': 'keep-headword', 'decisionZh': ''},
                    {**hold, 'status': 'pending-howard', 'to': 'keep-headword'}):
            with self.assertRaises(ValueError):
                X.generate(self.lab, self.data, COMMIT, None, review_doc([bad]))
        with tempfile.TemporaryDirectory() as td:
            cdir = Path(td) / 'content' / 'crosswalk'
            cdir.mkdir(parents=True)
            dropped = {**hold, 'to': 'howard-excluded'}
            (cdir / X.REVIEW_NAME).write_text(json.dumps(review_doc([dropped])), encoding='utf-8')
            d3 = X.generate(self.lab, self.data, COMMIT, None, review_doc([dropped]))
            self.assertTrue(any('沒有排除' in p for p in X.source_file_problems(d3, Path(td) / 'content')), '決定排除卻沒有 drop')
            keep = review_doc([{**hold, 'id': 'R111-0001', 'to': 'keep-headword'}])
            (cdir / X.REVIEW_NAME).write_text(json.dumps(keep), encoding='utf-8')
            d4 = X.generate(self.lab, self.data, COMMIT, None, keep)
            self.assertTrue(any('不是只有詞頭' in p for p in X.source_file_problems(d4, Path(td) / 'content')), 'R111-0001 詞性相符，不是只有詞頭')
        with self.assertRaises(ValueError):    # 出現校正只允許 answer-key
            X.generate(self.lab, self.data, COMMIT, None, review_doc([{'key': 'x', 'id': 'R113-0001', 'field': 'occurrence', 'from': 'R113-0001-src', 'to': 'other', 'status': 'applied'}]))

    def test_where_text_and_problems(self):
        self.assertEqual(X.where_text(self.rec('R111-0001')['where']), '第 3 題 (選項 B)')
        self.assertEqual(X.where_text(self.rec('R113-0001')['where']), '第 35～38 題・第 2 段')
        self.assertEqual(X.where_text(self.rec('R112-0001')['where']), '第 47～50 題・題組')
        self.assertEqual(X.where_text({'q': [47, 50], 'passage': 'D'}), '第 47～50 題・D 篇')
        self.assertEqual(X.where_text({'q': [21, 30], 'opt': 'C'}), '第 21～30 題 (選項 C)')
        P = X.where_problems
        self.assertEqual(P('reading', 'passage', {'q': [35, 38], 'para': 2}), [])
        self.assertTrue(P('reading', 'passage', {'q': [38, 35], 'para': 2}), '題號順序')
        self.assertTrue(P('vocab', 'options', {'q': [12, 12], 'opt': 'A'}), '題號不在大題範圍')
        self.assertTrue(P('mixed', 'passage', {'q': [47, 50], 'scope': '題幹與選項'}), '範圍標示不是允許值')
        self.assertTrue(P('reading', 'options', {'q': [39, 42], 'scope': '題組'}), '來源為選項須有選項代號')
        self.assertTrue(P('reading', 'passage', {'q': [39, 42], 'opt': 'B'}), '來源為文章不應有選項')
        self.assertTrue(P('cloze', 'options', {'q': [11, 11], 'opt': 'D～A'}), '選項範圍順序')
        self.assertTrue(P('reading', 'passage', {'q': [35, 38], 'para': 0}), '段落允許值')
        self.assertTrue(P('reading', 'passage', {'q': [35, 38], 'text': '原文'}), '不允許自由文字欄位')
        bad = copy.deepcopy(self.doc)
        bad['records'][0]['where']['q'] = [9, 12]
        self.assertTrue(X.validate(bad, self.ents))

    def test_reproducible_bytes(self):
        b1 = X.dumps_file(self.doc)
        b2 = X.dumps_file(X.generate(self.lab, self.data, COMMIT))
        self.assertEqual(b1, b2)
        self.assertEqual(json.loads(b1), self.doc)

    def test_validate_rejects_tampering(self):
        def bad(mut, recount=False):
            d = copy.deepcopy(self.doc)
            mut(d)
            if recount:
                d['counts'] = X.summarize(d['records'], d['excluded'])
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
        # G1-02：互斥、覆蓋、排除清單重複 (即使重算統計)
        e1 = bad(lambda d: d['excluded'].append(copy.deepcopy(d['excluded'][0])), recount=True)
        self.assertTrue(any('排除清單重複' in e for e in e1), '加入重複排除紀錄並重算統計 → 拒絕')
        self.assertTrue(any('固定快照' in e for e in e1))
        self.assertTrue(any('固定快照' in e for e in bad(lambda d: d['excluded'].pop(), recount=True)), '少一筆出處 ID')
        self.assertTrue(bad(lambda d: d['excluded'].append({'id': d['records'][0]['id'], 'year': 111, 'headword': 'apple', 'reason': 'phrase'}), recount=True), '對照與排除不互斥')
        self.assertTrue(bad(lambda d: d['excluded'][0].update(id='R115-0099'), recount=True), '換成快照沒有的 ID')
        self.assertTrue(bad(lambda d: d['source']['lexicon'].pop('recordIds')), '缺少出處 ID 摘要')

    def test_hash_v2_covers_stats_and_exclusions(self):
        h = X.records_hash(self.doc)
        d = copy.deepcopy(self.doc)
        d['excluded'][0]['reason'] = 'not-official' if d['excluded'][0]['reason'] != 'not-official' else 'phrase'
        self.assertNotEqual(X.records_hash(d), h, '排除原因變更 → 雜湊改變')
        d = copy.deepcopy(self.doc)
        d['counts']['highFrequencyEntries'] += 1
        self.assertNotEqual(X.records_hash(d), h, '統計變更 → 雜湊改變')
        d = copy.deepcopy(self.doc)
        d['records'][0]['pending'] = 'G1-05'
        self.assertNotEqual(X.records_hash(d), h, '待決標記 → 雜湊改變')
        self.assertEqual(X.records_hash(d, 1), X.records_hash(self.doc, 1), '舊版雜湊 (1) 不涵蓋這些欄位，所以停用')

    def test_g1_01_spot_check(self):
        doc = X.generate(self.lab, self.data, COMMIT, OVERRIDE)
        items = [{'no': i + 1, 'id': r['id'], 'entryId': l['entryId']} for i, (r, l) in enumerate((r, l) for r in self.doc['records'] for l in r['links'])]
        items.append({'no': len(items) + 1, 'id': 'R114-0001', 'entryId': None})
        sheet = {'sheet': 's.xlsx', 'sheetSha256': 'x' * 64, 'hashVersion': X.HASH_VERSION, 'recordsHash': X.records_hash(self.doc), 'items': items}

        def results(**over):
            rs = [{**x, 'result': 'dropped' if (x['id'], x['entryId']) == ('R112-0001', 'CEEC108-L1-0002') else 'pass'} for x in items]
            return {'sheet': 's.xlsx', 'sheetSha256': 'x' * 64, 'recordsHash': sheet['recordsHash'], 'items': rs, **over}
        r = X.check_spot(doc, sheet, results(), self.doc)
        self.assertEqual((r['problems'], r['mode'], r['changes']), ([], 'inherited', []), '承接：把剔除加回後與送審原版相同')
        self.assertTrue(X.check_spot(doc, sheet, results())['problems'], '抽查版本不符 (沒有送審原版)')
        self.assertTrue(X.check_spot(doc, {**sheet, 'recordsHash': 'f' * 64}, results(recordsHash='f' * 64), self.doc)['problems'], '送審原版雜湊不符')
        rs = results()
        rs['items'][0]['result'] = ''
        self.assertTrue(any('空白' in p for p in X.check_spot(doc, sheet, rs, self.doc)['problems']))
        rs = results()
        rs['items'].append(dict(rs['items'][0]))
        self.assertTrue(any('重複' in p for p in X.check_spot(doc, sheet, rs, self.doc)['problems']))
        rs = results()
        rs['items'].pop()
        self.assertTrue(any('缺少' in p for p in X.check_spot(doc, sheet, rs, self.doc)['problems']))
        sheet2 = copy.deepcopy(sheet)
        sheet2['items'][0]['entryId'] = 'CEEC108-L1-0002'
        rs = results()
        rs['items'][0]['entryId'] = 'CEEC108-L1-0002'
        self.assertTrue(any('題號存在但詞條 ID 錯誤' in p for p in X.check_spot(doc, sheet2, rs, self.doc)['problems']))
        rs = results()
        rs['items'][0]['result'] = 'dropped'
        self.assertTrue(any('沒有 Howard 決定' in p for p in X.check_spot(doc, sheet, rs, self.doc)['problems']))
        rs = results(sheetSha256='y' * 64)
        self.assertTrue(any('版本' in p for p in X.check_spot(doc, sheet, rs, self.doc)['problems']))
        # 新版還有其他變更 (出處校正) → 不能承接，列出變更
        rv = review_doc([{'key': 'G1-08', 'id': 'R113-0001', 'field': 'where', 'from': {'q': [35, 38], 'para': 2}, 'to': {'q': [35, 38], 'para': 3}, 'status': 'applied'}])
        d2 = X.generate(self.lab, self.data, COMMIT, OVERRIDE, rv)
        r = X.check_spot(d2, sheet, results(), self.doc)
        self.assertTrue(r['problems'])
        self.assertEqual(r['changes'], [('R113-0001', 'changed', 'where', {'q': [35, 38], 'para': 2}, {'q': [35, 38], 'para': 3})])
        # 直接核准 (目前版本即送審版本)
        sheet3 = {**sheet, 'recordsHash': X.records_hash(doc), 'items': [x for x in items if x['id'] != 'R112-0001']}
        rs3 = {'sheet': 's.xlsx', 'sheetSha256': 'x' * 64, 'recordsHash': sheet3['recordsHash'], 'items': [{**x, 'result': 'pass'} for x in sheet3['items']]}
        self.assertEqual(X.check_spot(doc, sheet3, rs3)['problems'], [])

    def test_approval_and_runtime(self):
        self.assertEqual(X.approval_status(self.doc, None), ([], []))
        ok = {'format': 'vocab6000-lab/gsat-crosswalk-approval', 'crosswalkId': X.CROSSWALK_ID, 'layers': ['headword', 'pos'], 'hashVersion': X.HASH_VERSION,
              'recordsHash': X.records_hash(self.doc), 'recordCount': len(self.doc['records']), 'approvedBy': 'Howard Chang', 'approvedAt': '2026-12-19T00:00:00+08:00'}
        self.assertEqual(X.approval_status(self.doc, ok), (['headword', 'pos'], []))
        self.assertTrue(X.approval_status(self.doc, {**ok, 'approvedBy': 'Claude'})[1])
        self.assertTrue(X.approval_status(self.doc, {**ok, 'layers': ['headword']})[1])
        self.assertTrue(X.approval_status(self.doc, {**ok, 'hashVersion': 1, 'recordsHash': X.records_hash(self.doc, 1)})[1], '舊版雜湊的核准不能用')
        self.assertTrue(X.approval_status(self.doc, {**ok, 'hashVersion': 2, 'recordsHash': X.records_hash(self.doc, 2)})[1], 'G1 版雜湊 (2) 的核准不能用')
        self.assertTrue(X.approval_status(self.doc, {**ok, 'layers': ['headword', 'pos', 'sense']})[1], '沒有字義審查不能核准字義層')
        d = copy.deepcopy(self.doc)
        d['records'][0]['where']['q'] = [4, 4]
        self.assertTrue(X.approval_status(d, ok)[1], '內容變更後核准失效')
        d = copy.deepcopy(self.doc)
        d['excluded'][0]['reason'] = 'phrase' if d['excluded'][0]['reason'] != 'phrase' else 'not-official'
        self.assertTrue(X.approval_status(d, ok)[1], '排除清單變更後核准失效')
        rt = X.runtime_doc(self.doc, ['headword', 'pos'])
        self.assertEqual((rt['format'], rt['formatVersion']), ('vocab6000-lab/gsat-crosswalk-runtime', 3))
        self.assertEqual(rt['levels'], ['headword', 'pos'])
        self.assertEqual([e[0] for e in rt['entries']], ['CEEC108-L1-0001', 'CEEC108-L1-0002', 'CEEC108-L1-0004'])
        self.assertEqual(rt['entries'][0][1][0], [111, 0, 0, 1, 'R111-0001', 3, 3, 'B', 0, '', -1, ''])
        self.assertEqual(rt['entries'][0][1][1], [113, 4, 1, 1, 'R113-0001', 35, 38, '', 2, '', -1, ''])
        with self.assertRaises(ValueError):
            X.runtime_doc(self.doc, ['headword', 'pos', 'sense'])
        for _eid, rows in rt['entries']:
            for row in rows:
                self.assertEqual(len(row), 12)
                self.assertTrue(all(isinstance(v, int) or (isinstance(v, str) and v.isascii()) for v in row), f'執行期出處列只有數字及代號：{row}')
        txt = json.dumps(rt, ensure_ascii=False)
        for s in ('蘋果', '一段時間', 'GSAT example', 'GSAT 例句', '第 3 題'):
            self.assertNotIn(s, txt, '執行期不複製 GSAT 中文字義、例句或位置自由文字')
        self.assertEqual(X.runtime_doc(self.doc, [])['entries'], [])


def sense_doc(items, howard=None):
    """迷你字義審查紀錄 (只供測試)。"""
    base = {'source': 'chatgpt-g2', 'reasonZh': '測試'}
    its = [{**base, **x} for x in items]
    d = {'format': 'vocab6000-lab/gsat-sense-review', 'formatVersion': 1, 'crosswalkId': X.CROSSWALK_ID, 'items': its,
         'counts': {'units': len(its), **{j: sum(1 for x in its if x['judgment'] == j) for j in X.SENSE_JUDGMENTS}}}
    if howard:
        d['howard'] = howard
    return d


G2_HEAD = ['審查單位', '包', '出處紀錄', 'GSAT 詞頭', '原題詞性', '原題義', 'GSAT 例句', 'GSAT 例句中文', '本站詞條 ID', '本站詞頭', '候選數', '候選字義',
           '機器建議', '建議分數', '判定', '對應 senseId', '理由']


def g2_row(unit, eid, cands, judge, sid='', why='測試理由'):
    return [unit, '111', 'src', 'w', 'n.', '義', 'ex', '例', eid, 'w', str(len(cands)), '\n'.join(f'{c}｜n.｜義｜一般字義｜ex' for c in cands), cands[0], '0.5', judge, sid, why]


def write_g2(d, rows, name='GSAT字義審查_PART01_111.csv'):
    import csv as _csv
    Path(d).mkdir(parents=True, exist_ok=True)
    with open(Path(d) / name, 'w', newline='', encoding='utf-8-sig') as f:
        w = _csv.writer(f)
        w.writerow(G2_HEAD)
        w.writerows(rows)
    return d


class SenseLayer(unittest.TestCase):
    """G3：字義層匯入、套用、驗證、雜湊、核准及執行期。"""
    A, C = 'CEEC108-L1-0001', 'CEEC108-L1-0004'

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.lab, self.data = mini_gsat(self.tmp.name)
        self.base = X.generate(self.lab, self.data, COMMIT)
        self.ents = X.load_target(self.data)
        self.sr = sense_doc([{'unit': 'R111-0001-O', 'entryId': self.A, 'judgment': 'match', 'senseId': f'{self.A}-S002'},
                             {'unit': 'R115-0003-O', 'entryId': self.C, 'judgment': 'no-match'}])
        self.doc = X.generate(self.lab, self.data, COMMIT, None, None, self.sr)

    def tearDown(self):
        self.tmp.cleanup()

    def links(self, rid, doc=None):
        return next(r for r in (doc or self.doc)['records'] if r['id'] == rid)['links']

    def test_generate_applies_to_every_pos_link(self):
        cand = [f'{self.A}-S001', f'{self.A}-S002']
        for rid in ('R111-0001', 'R113-0001'):     # 同一個 canonical 原題義 (跨年度) 套用同一個判定
            self.assertEqual(self.links(rid), [{'entryId': self.A, 'level': 'pos', 'senses': cand, 'review': 'match', 'sense': f'{self.A}-S002'}])
        self.assertEqual(self.links('R115-0003'), [{'entryId': self.C, 'level': 'pos', 'senses': [f'{self.C}-S001'], 'review': 'no-match'}])
        self.assertEqual(self.links('R112-0001'), [{'entryId': 'CEEC108-L1-0002', 'level': 'headword'}], '只有詞頭相符不判定字義')
        self.assertEqual(self.doc['counts']['sense'], {'matchLinks': 2, 'noMatchLinks': 1, 'confirmedSenses': 1, 'confirmedEntries': 1})
        self.assertNotIn('sense', self.base['counts'], '沒有字義審查時統計不變')
        self.assertEqual(self.doc['senseReview']['units'], 2)
        self.assertEqual(X.validate(self.doc, self.ents), [])
        self.assertEqual(X.doc_layers(self.doc), X.LAYERS)
        self.assertEqual(X.doc_layers(self.base), X.LINK_LEVELS)

    def test_generate_rejects(self):
        def bad(items, ov=None):
            with self.assertRaises(ValueError) as cm:
                X.generate(self.lab, self.data, COMMIT, ov, None, sense_doc(items))
            return str(cm.exception)
        m = {'unit': 'R111-0001-O', 'entryId': self.A, 'judgment': 'match', 'senseId': f'{self.A}-S001'}
        n = {'unit': 'R115-0003-O', 'entryId': self.C, 'judgment': 'no-match'}
        self.assertIn('沒有字義審查', bad([m]), '詞性層對照缺少審查')
        self.assertIn('不是詞性層候選字義', bad([{**m, 'senseId': f'{self.A}-S003'}, n]))
        self.assertIn('沒有對應的詞性層對照', bad([m, n, {'unit': 'R112-0001-O', 'entryId': 'CEEC108-L1-0002', 'judgment': 'no-match'}]), '只有詞頭相符不能有審查')
        pw = {'unit': 'R115-0003-O', 'entryId': self.C, 'judgment': 'pos-wrong'}
        self.assertIn('須先由 Howard 決定移出詞性層', bad([m, pw]))
        self.assertTrue(bad([{**m, 'judgment': 'MATCH'}, n]), '判定值不合法')
        self.assertTrue(bad([{**n, 'senseId': f'{self.C}-S001'}, m]), 'no-match 不能有 senseId')
        self.assertTrue(bad([m, {**n, 'source': 'howard', 'previous': {'judgment': 'need-howard'}}]), 'Howard 判定須有 howard 決定紀錄')
        # POS-WRONG 經 Howard 移出 (drop) 後可以產生：該出處排除，審查紀錄保留
        ov = {'format': 'vocab6000-lab/gsat-crosswalk-overrides', 'items': [
            {'id': 'R115-0003', 'entryId': self.C, 'action': 'drop', 'decidedBy': 'Howard Chang', 'decidedAt': '2026-12-21T08:57:15+08:00', 'reasonZh': '原題詞性有誤'}]}
        d = X.generate(self.lab, self.data, COMMIT, ov, None, sense_doc([m, pw]))
        self.assertEqual({x['id']: x['reason'] for x in d['excluded']}['R115-0003'], 'howard-excluded')
        self.assertEqual((d['senseReview']['pos-wrong'], d['counts']['sense']['matchLinks']), (1, 2))
        self.assertEqual(X.validate(d, self.ents), [])

    def test_validate_rejects_tampering(self):
        def bad(fn):
            d = copy.deepcopy(self.doc)
            fn(d)
            d['counts'] = X.summarize(d['records'], d['excluded'])
            return X.validate(d, self.ents)
        lk = lambda d, rid: next(r for r in d['records'] if r['id'] == rid)['links'][0]   # noqa: E731
        self.assertTrue(bad(lambda d: lk(d, 'R111-0001').update(sense=f'{self.A}-S003')), '判定不是候選字義')
        self.assertTrue(bad(lambda d: lk(d, 'R111-0001').update(sense=f'{self.A}-S001')), '同一 canonical 判定不一致')
        self.assertTrue(bad(lambda d: lk(d, 'R115-0003').pop('review')), '詞性層缺少判定')
        self.assertTrue(bad(lambda d: lk(d, 'R115-0003').update(sense=f'{self.C}-S001')), 'no-match 不能有 sense')
        self.assertTrue(bad(lambda d: lk(d, 'R112-0001').update(review='no-match')), '只有詞頭相符不能判定字義')
        self.assertTrue(bad(lambda d: d.pop('senseReview')), '沒有字義審查摘要卻有判定')
        self.assertTrue(bad(lambda d: lk(d, 'R111-0001').update(level='sense')), '層級只能是 headword／pos')

    def test_hash_v3_and_approval(self):
        h = X.records_hash(self.doc)
        d = copy.deepcopy(self.doc)
        for r in d['records']:
            if r['canonical'] == 'R111-0001-O':
                r['links'][0]['sense'] = f'{self.A}-S001'
        self.assertNotEqual(X.records_hash(d), h, '字義判定變更 → 雜湊改變')
        self.assertNotEqual(X.records_hash(self.doc), X.records_hash(self.base), '加入字義層 → 雜湊改變')
        ok = {'format': 'vocab6000-lab/gsat-crosswalk-approval', 'crosswalkId': X.CROSSWALK_ID, 'layers': list(X.LAYERS), 'hashVersion': 3,
              'recordsHash': h, 'recordCount': len(self.doc['records']), 'approvedBy': 'Howard Chang', 'approvedAt': '2026-12-21T12:00:00+08:00'}
        self.assertEqual(X.approval_status(self.doc, ok), (list(X.LAYERS), []))
        self.assertTrue(X.approval_status(self.doc, {**ok, 'layers': ['headword', 'pos']})[1], '有字義審查須三層一起核准')
        rt = X.runtime_doc(self.doc, list(X.LAYERS))
        rows = dict(rt['entries'])
        self.assertEqual([row[11] for row in rows[self.A]], [f'{self.A}-S002'] * 2)
        self.assertEqual([row[11] for row in rows[self.C]], ['-'], '本站未收錄')
        self.assertEqual([row[11] for row in rows['CEEC108-L1-0002']], ['', ''], '只有詞頭相符＝空白')
        self.assertEqual([row[11] for row in dict(X.runtime_doc(self.doc, ['headword', 'pos'])['entries'])[self.A]], ['', ''], '未核准字義層不輸出')

    def test_import_senses(self):
        d = Path(self.tmp.name) / 'g2'
        cand_a, cand_c = [f'{self.A}-S001', f'{self.A}-S002'], [f'{self.C}-S001']
        good = [g2_row('R111-0001-O', self.A, cand_a, 'MATCH', f'{self.A}-S002'), g2_row('R115-0003-O', self.C, cand_c, 'NEED-HOWARD')]
        write_g2(d, good)
        rec, probs = G.import_senses(self.base, d)
        self.assertTrue(any('NEED-HOWARD' in p for p in probs), 'NEED-HOWARD 須經 Howard 判定')
        hj = Path(self.tmp.name) / 'howard.json'
        hj.write_text(json.dumps({'decidedBy': 'Howard Chang', 'decidedAt': '2026-12-21T08:57:15+08:00', 'decisionZh': '全部通過',
                                  'items': [{'unit': 'R115-0003-O', 'judgment': 'NO-MATCH', 'senseId': None, 'reasonZh': 'Howard 判定'}]}), encoding='utf-8')
        rr = Path(self.tmp.name) / 'rr.csv'
        import csv as _csv
        with open(rr, 'w', newline='', encoding='utf-8-sig') as f:
            w = _csv.writer(f)
            w.writerow(['序號'] * 16)
            w.writerow(['1', '及物性', 'R111-0001-O'] + [''] * 10 + ['MATCH', f'{self.A}-S001', '複核改判'])
        rec, probs = G.import_senses(self.base, d, rr, hj)
        self.assertEqual(probs, [])
        self.assertEqual(X.sense_review_problems(rec), [])
        it = {x['unit']: x for x in rec['items']}
        self.assertEqual(it['R111-0001-O'], {'unit': 'R111-0001-O', 'entryId': self.A, 'judgment': 'match', 'senseId': f'{self.A}-S001', 'source': 'chatgpt-rereview',
                                             'reasonZh': '複核改判', 'previous': {'judgment': 'match', 'senseId': f'{self.A}-S002', 'source': 'chatgpt-g2'}})
        self.assertEqual((it['R115-0003-O']['judgment'], it['R115-0003-O']['source'], it['R115-0003-O']['previous']['judgment']), ('no-match', 'howard', 'need-howard'))
        self.assertEqual(rec['basedOn']['recordsHash'], X.records_hash(self.base, 2))
        self.assertEqual(rec['counts'], {'units': 2, 'match': 1, 'no-match': 1, 'pos-wrong': 0})
        doc = X.generate(self.lab, self.data, COMMIT, None, None, rec)
        self.assertEqual(X.validate(doc, self.ents), [])
        # 拒絕：候選字義與送審版不同、MATCH 不是候選、重複、缺漏、判定不合法、NO-MATCH 填 senseId
        def probs_of(rows):
            dd = Path(self.tmp.name) / f'g2-{len(list(Path(self.tmp.name).glob("g2-*")))}'
            write_g2(dd, rows)
            return G.import_senses(self.base, dd, None, hj)[1]
        self.assertTrue(any('候選字義與送審版不同' in p for p in probs_of([g2_row('R111-0001-O', self.A, cand_a[:1], 'MATCH', cand_a[0]), good[1]])))
        self.assertTrue(any('不是候選之一' in p for p in probs_of([g2_row('R111-0001-O', self.A, cand_a, 'MATCH', f'{self.A}-S003'), good[1]])))
        self.assertTrue(any('重複' in p for p in probs_of([good[0], good[0], good[1]])))
        self.assertTrue(any('沒有判定' in p for p in probs_of([good[0]])))
        self.assertTrue(any('不合法' in p for p in probs_of([g2_row('R111-0001-O', self.A, cand_a, 'OK'), good[1]])))
        self.assertTrue(any('不能填 senseId' in p for p in probs_of([g2_row('R111-0001-O', self.A, cand_a, 'NO-MATCH', cand_a[0]), good[1]])))
        self.assertTrue(any('缺少理由' in p for p in probs_of([g2_row('R111-0001-O', self.A, cand_a, 'MATCH', cand_a[0], ''), good[1]])))


class RealSenseLayer(unittest.TestCase):
    """正式資料：字義審查紀錄、note 移出、G1 核准 (2026-12-21) 移到 history 後仍可驗證。"""
    @classmethod
    def setUpClass(cls):
        cls.doc = load(X.CROSSWALK_PATH)
        cls.sr = X.load_sense_review(ROOT / 'content')

    def test_sense_review_record(self):
        sr = self.sr
        self.assertEqual(X.sense_review_problems(sr), [])
        self.assertEqual(sr['counts'], {'units': 597, 'match': 562, 'no-match': 34, 'pos-wrong': 1})
        self.assertEqual(sr['howard']['decidedBy'], 'Howard Chang')
        approved = load(HIST2 / 'gsat-111-115.approved.json')
        self.assertEqual(sr['basedOn']['recordsHash'], X.records_hash(approved, 2), '依 G1 核准版 (送審版) 審查')
        units = {(r['canonical'], l['entryId']) for r in approved['records'] for l in r['links'] if l['level'] == 'pos'}
        self.assertEqual((sr['basedOn']['posLinks'], len(units)), (597, 597), '送審版 597 個詞性層審查單位')
        self.assertEqual({(x['unit'], x['entryId']) for x in sr['items']}, units, '每個審查單位都有判定，沒有多出')
        it = {x['unit']: x for x in sr['items']}
        src = {x['unit'] for x in sr['items'] if x['source'] == 'chatgpt-rereview'}
        self.assertEqual(len(src), 10, '定向複核 10 列')
        self.assertEqual({k for k in src if it[k]['previous']['judgment'] != it[k]['judgment']},
                         {'R114-0105-O', 'R112-0109-O', 'R113-0136-O', 'R112-0141-O', 'R111-0040-O', 'R113-0018-O', 'R114-0113-O'}, '改判 7 列')
        hw = {x['unit']: (x['judgment'], x.get('senseId')) for x in sr['items'] if x['source'] == 'howard'}
        self.assertEqual(hw, {'R112-0123-O': ('match', 'CEEC108-L2-0186-S003'), 'R113-0153-O': ('no-match', None), 'R115-0143-O': ('match', 'CEEC108-L3-0356-S001'),
                              'R115-0192-O': ('match', 'CEEC108-L6-0615-S002'), 'R115-0216-O': ('match', 'CEEC108-L2-0511-S002'), 'R114-0089-O': ('pos-wrong', None)})
        self.assertEqual(it['R113-0133-O']['judgment'], 'no-match', 'speed 複核維持 NO-MATCH')

    def test_real_doc_sense_layer(self):
        doc = self.doc
        self.assertEqual((doc['rulesVersion'], doc['formatVersion']), (X.RULES_VERSION, X.FORMAT_VERSION))
        pos = [(r, l) for r in doc['records'] for l in r['links'] if l['level'] == 'pos']
        self.assertTrue(pos and all(l.get('review') in ('match', 'no-match') for _r, l in pos), '每個詞性層對照都有字義判定')
        self.assertTrue(all(l['sense'] in l['senses'] for _r, l in pos if l['review'] == 'match'))
        c = doc['counts']
        self.assertEqual((c['linkedRecords'], c['linkedEntries'], c['highFrequencyEntries'], c['excluded']['howard-excluded']), (641, 577, 49, 5))
        self.assertEqual(c['sense']['matchLinks'] + c['sense']['noMatchLinks'], c['posRecords'])
        ex = {x['id']: x for x in doc['excluded']}
        self.assertEqual((ex['R114-0089']['reason'], ex['R114-0089']['near']), ('howard-excluded', ['CEEC108-L1-0591']), 'note 移出詞性層 (Howard 2026-12-21 08:57)')
        self.assertEqual(doc['senseReview'], X.sense_review_summary(self.sr))
        self.assertEqual(X.validate(doc, X.load_target(ROOT / 'data'), ROOT / 'content'), [])

    def test_g1_approval_history(self):
        """G1 核准 (2026-12-21 06:50，雜湊 2) 移到 history：仍可由抽查檔直接驗證，但不能用於目前版本。"""
        appr, approved = load(HIST2 / 'HOWARD_GSAT_CROSSWALK_APPROVAL.json'), load(HIST2 / 'gsat-111-115.approved.json')
        self.assertEqual((appr['hashVersion'], appr['recordsHash']), (2, X.records_hash(approved, 2)))
        sheet, res = load(SPOT2 / 'Howard_抽查表_項目.json'), load(SPOT2 / 'Howard_抽查結果.json')
        r = X.check_spot(approved, sheet, res)
        self.assertEqual((r['problems'], r['mode'], r['counts']['pass']), ([], 'direct', 17))
        self.assertTrue(X.approval_status(self.doc, appr)[1], 'G1 核准不能沿用到加入字義層的版本')
        self.assertTrue(X.check_spot(self.doc, sheet, res)['problems'])
        cur = X.load_approval(ROOT / 'content')
        if cur:
            self.assertEqual((cur['hashVersion'], sorted(cur['layers'])), (X.HASH_VERSION, sorted(X.LAYERS)))
            self.assertNotEqual(cur['recordsHash'], appr['recordsHash'])


if __name__ == '__main__':
    unittest.main()
