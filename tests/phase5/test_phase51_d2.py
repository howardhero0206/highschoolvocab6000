"""
Phase 5.1 D2 Remediation 測試：ChatGPT D2 FINAL 審查 (867 題；52 筆非 pass) 的共同規則修正 (引擎 1.4.0；中翻英、拼字 1.3.0)。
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
AUTH = {x['questionId']: (a['ruleId'], a['version'], x['sha256']) for a in RULES['authorized'] for x in a['questions']}
PINS = {q['questionId']: q for q in L.load_json(ROOT / 'content' / 'derived-pinned.json')['questions']}
FIX = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2_final_regression.json')['issues']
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
        """中翻英、拼字改版 1.3.0 (保留已授權固定題 1.2.0)；其他題型規則不改版。"""
        self.assertEqual(VERS['R-word-choice'], '1.3.0')
        self.assertEqual(VERS['R-spelling'], '1.3.0')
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
        self.assertNotIn(('R-word-choice', '1.3.0'), n)       # 本階段不授權任何 D2 題目
        self.assertNotIn(('R-spelling', '1.3.0'), n)

    def test_pinned_audit_recorded(self):
        """固定題稽核：目前規則重新組題的結果逐題記錄 (只記錄，不改變固定題)。"""
        a = engine()['pinned']
        self.assertIsNotNone(a)
        self.assertEqual(len(a), len(PINS))
        for x in a:
            self.assertEqual(x['sha256'], AUTH[x['questionId']][2])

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
        """CUE-CONSTRUCTION 9 題：題幹附已核准搭配 (只遮住目標字)，解析說明完整搭配；不洩答。"""
        for x in by_rule('CUE-CONSTRUCTION'):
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
        """WC-NUMBER：複數詞形正解 (earrings) 的誘答全部是複數詞形。"""
        x = by_rule('WC-NUMBER')[0]
        q = QS[x['questionId']]
        self.assertEqual(q['correctAnswer'], 'earrings')
        for w in opt_words(q):
            self.assertTrue(w.endswith('s'), w)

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
        """SENSE-FORM-GATE 3 題：單複數義項並列或常用複數 → 中翻英、拼字不出題；另列審查暫緩 (不改教材 revision)。"""
        holds = {h['questionId']: h for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
        for x in by_rule('SENSE-FORM-GATE'):
            self.assertNotIn(x['questionId'], QS, x['word'])
            self.assertEqual(skip_of(x['questionId'], x['type'])['reason'], 'sense-form-number-mixed')
            h = holds.get(x['questionId'])
            self.assertIsNotNone(h, x['questionId'])
            self.assertNotIn('decision', h)            # 審查暫緩，不是 Howard 的 phase-hold／永久排除
            self.assertEqual(h['reviewedSha256'], x['sha256'])


class GeneralRuleTests(unittest.TestCase):
    """全部候選題 (不只 52 筆)：新規則的通用效果。"""

    CARDINAL = set('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen '
                   'nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion trillion dozen'.split())
    ORDINAL = set('first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth twentieth hundredth thousandth millionth quarter'.split())
    MULT = set('double triple quadruple twice thrice half twofold threefold'.split())
    SPECIAL = CARDINAL | ORDINAL | MULT

    def test_wc_number_gate_everywhere(self):
        """中翻英、拼字 1.3.0：中文標示常用複數或混合單複數義項、答案為單數詞形的字義都不出題。"""
        mixed = re.compile(r'常用複數|通常複數|通常用複數|多用複數|用複數')
        for q in QS.values():
            if q['questionType'] not in ('word-choice', 'spelling') or q['ruleVersion'] != '1.3.0':
                continue
            g = gloss_of(q['senseId'])
            if q['correctAnswer'].endswith('s') or not re.search('複數', g):
                continue
            self.assertFalse(mixed.search(g), (q['questionId'], g))

    def test_cue_never_leaks_answer(self):
        """構式提示只遮住目標字：題幹提示中不含答案字。"""
        for q in QS.values():
            if q['questionType'] in ('word-choice', 'spelling') and q['ruleVersion'] == '1.3.0':
                m = re.search(r'\((?:搭配|固定片語|句型)：([^)]*)\)', q['questionText'])
                if m:
                    self.assertNotIn(q['correctAnswer'].lower(), m.group(1).lower().split(), q['questionId'])

    def test_no_numeral_distractor_for_regular_answer(self):
        """一般正解的中翻英 1.3.0 不用數詞、序數、倍數當誘答 (以不需理解字義就能排除)。"""
        bad = []
        for q in QS.values():
            if q['questionType'] == 'word-choice' and q['ruleVersion'] == '1.3.0' and q['correctAnswer'] not in self.SPECIAL:
                hit = [w for w in opt_words(q) if w in self.SPECIAL and re.search(r'%s\((?:n|adj|adv)\.[^)]*[一二三百千萬兆倍半第]' % w, q['explanation'])]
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
        self.assertEqual(n['listening'], 3272)
        self.assertEqual(n['listen-spell'], 7835)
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
        d2 = [qid for qid, (rid, ver, _) in AUTH.items() if rid in ('R-word-choice', 'R-spelling') and ver != '1.2.0']
        self.assertEqual(d2, [])


if __name__ == '__main__':
    unittest.main()
