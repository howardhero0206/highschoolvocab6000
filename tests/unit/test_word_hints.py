"""單元測試：衍生字提示的排序、補充清單檢查及匯入 (tools/word_hints.py)"""
import contextlib, copy, csv, io, json, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import word_hints as WH  # noqa: E402

FORMS = {w: w for w in ('evolution', 'evolve', 'revolutionary', 'happy', 'central', 'center', 'public', 'very')}
OFF = [{'forms': [w]} for w in FORMS]
ITEMS = [{'id': 'NW-0001', 'word': 'evolutionary', 'verdict': 'OK', 'to': ['evolution']},
         {'id': 'NW-0002', 'word': 'centric', 'verdict': 'CHANGE', 'to': ['central', 'center'], 'reasonZh': '補一個'},
         {'id': 'NW-0003', 'word': 'verify', 'verdict': 'DROP', 'to': [], 'reasonZh': '意思無關'}]
DOC = {'format': WH.FORMAT, 'formatVersion': 1, 'review': {'counts': {'OK': 1, 'CHANGE': 1, 'DROP': 1}}, 'items': ITEMS}


class WordHints(unittest.TestCase):
    def test_pick(self):
        self.assertEqual(WH.pick('evolutionary', ['evolve', 'evolution']), ['evolution'])
        self.assertEqual(WH.pick('unhappiness', ['happy']), ['happy'])
        self.assertEqual(len(WH.pick('centric', ['central', 'center', 'public'])), 2)

    def test_runtime(self):
        doc, info = WH.runtime_doc([(['happy'], [{'word': 'unhappy'}, {'word': 'Happy'}, {'word': 'evolve'}, {'word': 'happy hour'}])], OFF, DOC)
        self.assertEqual(doc['words'], {'centric': 'central/center', 'evolutionary': 'evolution', 'unhappy': 'happy'})
        self.assertEqual((info['content'], info['reviewed'], info['words'], info['none'], doc['none']), (1, 2, 3, 1, ['verify']))
        # 刪除的字在教材已有對應時，維持教材的對應
        kept = WH.runtime_doc([(['very'], [{'word': 'verify'}])], OFF, DOC)[0]
        self.assertEqual((kept['words']['verify'], kept['none']), ('very', []))
        self.assertEqual(WH.runtime_doc([], OFF, None)[1]['words'], 0)

    def test_check_review(self):
        self.assertEqual(WH.check_review(DOC, FORMS), [])
        for change, text in ((lambda d: d['items'][0].update(to=['unknown']), '不是收錄的字'), (lambda d: d['items'][0].update(word='public'), '本身就是收錄的字'),
                             (lambda d: d['items'][0].update(to=[]), '1～2'), (lambda d: d['items'][1].update(word='evolutionary'), '重複'),
                             (lambda d: d['items'][2].update(verdict='MAYBE'), '判定不符'),
                             (lambda d: (d['items'][2].update(verdict='NEED-HOWARD'), d['review'].update(counts={'OK': 1, 'CHANGE': 1, 'NEED-HOWARD': 1})), '待 Howard')):
            d = copy.deepcopy(DOC)
            change(d)
            self.assertTrue(any(text in p for p in WH.check_review(d, FORMS)), text)

    def _import(self, rows, lines):
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            (t / 'rows.json').write_text(json.dumps(rows), encoding='utf-8')
            with open(t / 'PART01.csv', 'w', encoding='utf-8-sig', newline='') as f:
                w = csv.writer(f)
                w.writerow(['編號', '輸入的字', '判定', '改為', '理由'])
                w.writerows(lines)
            a = type('A', (), {'rows': t / 'rows.json', 'reviewed': [t], 'date': '2027-01-02', 'write': False})
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                try:
                    WH.cmd_import(a)
                    code = 0
                except SystemExit as e:
                    code = e.code
            return code, out.getvalue()

    def test_import(self):
        rows = [{'id': 'NW-0001', 'w': 'unhappy', 'hs': ['happy']}, {'id': 'NW-0002', 'w': 'evolutionary', 'hs': ['evolution']}]
        self.assertEqual(self._import(rows, [['NW-0001', 'unhappy', 'OK', '', ''], ['NW-0002', 'evolutionary', 'CHANGE', 'evolution / evolve', '補']])[0], 0)
        for lines, text in (([['NW-0001', 'unhappy', 'OK', '', '']], '還缺 1 列'), ([['NW-0001', 'happyy', 'OK', '', '']], '與送審清單不符'),
                            ([['NW-0001', 'unhappy', 'OK', '', ''], ['NW-0002', 'evolutionary', '', '', '']], '判定不符')):
            code, out = self._import(rows, lines)
            self.assertEqual(code, 1)
            self.assertIn(text, out)


if __name__ == '__main__':
    unittest.main()
