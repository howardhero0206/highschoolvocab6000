"""
Phase 5.1 D2 Remediation A 測試 (Howard 2026-12-16 07:50 台北核准第一梯次：PR13、PR01、PR14、PR17、D-22、D-23、SP-02、MULT-03、D-20)。
引擎 1.5.0；中翻英 R-word-choice、拼字 R-spelling 1.3.0→1.4.0 (pinnedVersions 1.2.0 保留已授權固定題)；其他題型規則不改版。
先在修正前 (PR #33 519debc) 執行確認失敗 (RED)，修正後轉綠 (GREEN)。基準 fixture：tests/phase5/fixtures/d2a_baseline.json (519debc 的題目雜湊)。
不以題目 ID 修正規則；題目 ID 只用來核對 ChatGPT／Howard 指出的審查案例及不可破壞的保護案例。
python3 -m unittest tests.phase5.test_phase51_d2a   (由 .github/workflows/e2e.yml phase5 工作以 discover 執行)
所有寫入都在暫存資料夾進行，不會修改 repo。
"""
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

QS = {q['questionId']: q for p in sorted((ROOT / 'content' / 'derived').glob('L*/*.json')) for q in L.load_json(p)['questions']}
RULES = L.load_json(ROOT / 'content' / 'quiz-rules.json')
RULE = {r['ruleId']: r for r in RULES['rules']}
AUTH = {x['questionId']: x['sha256'] for a in RULES['authorized'] for x in a['questions']}
D2_AUTH = {x['questionId']: x['sha256'] for x in L.load_json(ROOT / 'content' / 'review' / 'phase5-1-d2' / 'HOWARD_D2_AUTHORIZATION.json')['questions']}   # Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北) 12 單位整級授權 16,531 題
PINS_ALL = {q['questionId']: q for q in L.load_json(ROOT / 'content' / 'derived-pinned.json')['questions']}
# PINS＝v0.16.1／v0.16.2 已授權固定題 (1,176 題，含 1.2.0 中翻英、拼字)。Phase 5.1 D2 正式授權後 derived-pinned 另含 D2 整級授權 16,531 題 (1.5.0，
# 內容＝目前規則組題結果)；本檔以 PINS 區分「舊版固定題」與「目前規則題目」，D2 授權題仍屬目前規則題目，照常受各項規則檢查 (不因授權而略過)
PINS = {q: p for q, p in PINS_ALL.items() if q not in D2_AUTH}
BASE = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd2a_baseline.json')
FE = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd345_expected.json')   # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18)：combine 聽力 2 題移除、excellent 聽音辨義 1 題換誘答
F4 = L.load_json(Path(__file__).resolve().parent / 'fixtures' / 'd4_stem_expected.json')   # Phase 5.1 D4 PART04 rule-fix (Howard 2026-12-18 21:52 台北)：ambitious、anchor 例句填空及 administrate 詞性辨識改寫題幹
CIX = L.content_index(L.active_content_docs(ROOT / 'content'))
REVIEW = ROOT / 'content' / 'review' / 'phase5-1-d2'
FOLLOWUP = REVIEW / 'D4_COMPETITOR_FOLLOWUP.json'
SUSPENSION = REVIEW / 'D2_D20_SUSPENSION.json'
APPROVED_AT = '2026-12-16T07:50:45+08:00'      # Howard Remediation A 核准訊息 (2026-12-15T23:50:45Z)

# PART10 回歸：複數詞形 (ChatGPT 複審 language_recommendations_29 及 PART10 P10_89 調查)
BRACE = 'CEEC108-L6-0096-S002'
CONFIRMED_PLURAL = {        # 詞形為複數＋義項中文明確標示複數 (519debc 教材，d5821f3 來源)；brace 為 PR13 誤判，不在其中
    'CEEC108-L1-0176-S001', 'CEEC108-L1-0352-S002', 'CEEC108-L1-0766-S002', 'CEEC108-L2-0189-S002', 'CEEC108-L2-0287-S002', 'CEEC108-L2-0807-S002',
    'CEEC108-L2-0816-S002', 'CEEC108-L3-0057-S001', 'CEEC108-L3-0528-S003', 'CEEC108-L3-0972-S002', 'CEEC108-L4-0621-S003', 'CEEC108-L4-0917-S002',
    'CEEC108-L5-0244-S002', 'CEEC108-L6-0407-S002', 'CEEC108-L6-0826-S002'}
PLURAL_CLASS = {       # 功能類別為複數詞形的名詞字義 (正解屬此類時沿用原有複數誘答閘門，PR01 不適用)；brace 經 PR13 改回單數詞形
    'CEEC108-L1-0176-S001', 'CEEC108-L1-0352-S002', 'CEEC108-L1-0626-S002', 'CEEC108-L1-0766-S002', 'CEEC108-L2-0156-S002', 'CEEC108-L2-0177-S003',
    'CEEC108-L2-0189-S002', 'CEEC108-L2-0287-S002', 'CEEC108-L2-0807-S002', 'CEEC108-L2-0816-S002', 'CEEC108-L2-0991-S002', 'CEEC108-L3-0057-S001',
    'CEEC108-L3-0528-S003', 'CEEC108-L3-0758-S002', 'CEEC108-L3-0759-S005', 'CEEC108-L3-0972-S002', 'CEEC108-L4-0464-S002', 'CEEC108-L4-0621-S003',
    'CEEC108-L4-0912-S002', 'CEEC108-L4-0917-S002', 'CEEC108-L5-0244-S002', 'CEEC108-L5-0348-S002', 'CEEC108-L5-0886-S002', 'CEEC108-L6-0407-S002',
    'CEEC108-L6-0741-S002', 'CEEC108-L6-0826-S002'}
MIXED_NUMBER = {'CEEC108-L5-0348-S002': 'ethics', 'CEEC108-L5-0886-S002': 'tactics', 'CEEC108-L4-0912-S002': 'statistics'}
PR01_TARGETS = {    # 審查編號：(題目, 應移除的複數詞形誘答)
    'formal 355 governor': ('Q-CEEC108-L3-0363-S001-WCD01', 'bacteria'), 'formal 371 receiver': ('Q-CEEC108-L3-0703-S001-WCD01', 'bacteria'),
    'formal 376 sauce': ('Q-CEEC108-L3-0755-S001-WCD01', 'socks'), 'formal 384 slave': ('Q-CEEC108-L3-0806-S001-WCD01', 'wages'),
    'targeted 241 appetite': ('Q-CEEC108-L2-0040-S002-WCD01', 'slippers'), 'targeted 533 genetics': ('Q-CEEC108-L5-0408-S001-WCD01', 'sneakers')}
PR01_MATERIAL_GAP = {   # 教材沒有 (複數) 標記：依第七節教材提案處理 (不改教材、不在規則中硬判)，題目維持原狀
    'formal 53 museum': ('Q-CEEC108-L1-0566-S001-WCD01', 'riches'), 'formal 198 crime': ('Q-CEEC108-L2-0208-S001-WCD01', 'teens'),
    'targeted 635 headphone': ('Q-CEEC108-L6-0407-S001-WCD01', 'outskirts')}
THERE_N = 'CEEC108-L1-0875-S002'        # there n.「那個地方(介系詞後)」
THERE_ADV = 'CEEC108-L1-0875-S001'
MEANWHILE = 'Q-CEEC108-L3-0526-S002'
D20 = {     # D2 拼字題：(目標字, 競爭字, 核准登錄義)
    'Q-CEEC108-L3-0262-S002-SPD01': ('drip', 'drop', '滴下'), 'Q-CEEC108-L3-0412-S001-SPD01': ('horrible', 'horrific', '可怕的'),
    'Q-CEEC108-L5-0984-S001-SPD01': ('weird', 'wacky', '古怪的；異想天開的'), 'Q-CEEC108-L6-0891-S002-SPD01': ('surge', 'swell', '增加；膨脹(數量或規模)'),
    'Q-CEEC108-L1-0693-S003-SPD01': ('race', 'rush', '迅速移動')}
BARRIER, SECURE = 'Q-CEEC108-L4-0087-S002-WCD01', 'Q-CEEC108-L4-0878-S001-WCD01'
ABSENCE_NEITHER_CRITERIA = ('absence', 'neither', 'criteria')


def opt_senses(q):
    return [o.get('senseId') for o in q.get('options') or [] if o.get('text') != q.get('correctAnswer')]


def opt_words(q):
    return [o['text'] for o in q.get('options') or [] if o['text'] != q['correctAnswer']]


def sense_of(qid):
    return 'CEEC108-' + '-'.join(qid.split('-')[2:5])


def agg(d):
    return hashlib.sha256(''.join(f'{k}\t{d[k]}\n' for k in sorted(d)).encode()).hexdigest()


def strip_version(q):
    c = dict(q)
    c.pop('ruleVersion', None)
    return c


_ENGINE = {}


def engine():
    if not _ENGINE:
        td = Path(tempfile.mkdtemp(prefix='v6k-d2a-'))
        r = subprocess.run(['node', 'tools/build_derived.mjs', '--check', '--skipped', str(td / 'skipped.json'), '--pinned-audit', str(td / 'pinned.json')],
                           cwd=ROOT, capture_output=True, text=True)
        _ENGINE['rc'], _ENGINE['out'] = r.returncode, r.stdout + r.stderr
        sk = json.loads((td / 'skipped.json').read_text(encoding='utf-8'))['skipped'] if (td / 'skipped.json').exists() else []
        _ENGINE['skipped'] = {(x['senseId'], x['type']): x for x in sk}
        shutil.rmtree(td, ignore_errors=True)
    return _ENGINE


def skip_of(qid, qtype):
    return engine()['skipped'].get((sense_of(qid), qtype))


class VersionTests(unittest.TestCase):
    def test_engine_consistent(self):
        e = engine()
        self.assertEqual(e['rc'], 0, e['out'][-2000:])

    def test_rule_versions(self):
        """中翻英、拼字 1.4.0 (pinnedVersions 只保留已授權固定題的 1.2.0)；其他題型不改版。
        Remediation B (Howard 2026-12-16 18:46 台北核准)：中翻英、拼字 1.4.0→1.5.0、引擎 1.5.0→1.6.0 為預期改版 (見 test_phase51_d2b.py)；其他斷言不變。"""
        self.assertEqual({k: v['version'] for k, v in RULE.items()},
                         {'R-meaning-choice': '1.3.0', 'R-word-choice': '1.5.0', 'R-spelling': '1.5.0', 'R-cloze-typing': '1.2.0',
                          'R-listening': '1.3.0', 'R-listen-spell': '1.2.0', 'R-pos-choice': '1.2.0', 'R-matching': '1.1.0'})
        self.assertEqual(RULE['R-word-choice']['pinnedVersions'], ['1.2.0'])
        self.assertEqual(RULE['R-spelling']['pinnedVersions'], ['1.2.0'])
        self.assertIn("ENGINE_VERSION = '1.6.0'", (ROOT / 'tools' / 'build_derived.mjs').read_text(encoding='utf-8'))

    def test_migration_notes(self):
        """1.4.0 版本遷移說明：每個核准項目都有一條 checksZh；凍結的提案 (PR02～PR12、PR15、PR16) 不出現在規格中。
        Remediation B (Howard 2026-12-16 18:46 台北核准)：PR10 (疑問限定詞) 隨 B3P 在 1.5.0 正式實作，只出現在 1.5.0 的說明；其他凍結提案仍不出現。"""
        wc = '\n'.join(RULE['R-word-choice']['checksZh'])
        sp = '\n'.join(RULE['R-spelling']['checksZh'])
        for code in ('PR13', 'PR01', 'PR14', 'PR17', 'D-23', 'MULT-03'):
            self.assertIn(f'1.4.0 ({code}', wc, code)
        for code in ('PR17', 'D-22', 'SP-02', 'D-20'):
            self.assertIn(f'1.4.0 ({code}', sp, code)
        for frozen in ('PR02', 'PR03', 'PR04', 'PR05', 'PR06', 'PR07', 'PR08', 'PR09', 'PR11', 'PR12', 'PR15', 'PR16'):
            self.assertNotIn(frozen, wc + sp, frozen)
        self.assertEqual([c[:6] for c in RULE['R-word-choice']['checksZh'] + RULE['R-spelling']['checksZh'] if 'PR10' in c], ['1.5.0 '])

    def test_d2_questions_use_new_version(self):
        # Remediation B：非固定的中翻英、拼字題一律以 1.5.0 重新產生 (預期改版；內容等價證明見 test_phase51_d2b.py)
        for q in QS.values():
            if q['questionType'] in ('word-choice', 'spelling') and q['questionId'] not in PINS:
                self.assertEqual(q['ruleVersion'], '1.5.0', q['questionId'])


class PluralTests(unittest.TestCase):
    """A. 複數詞形 (PR13、PR01)。"""

    def test_pr13_brace_not_plural_distractor(self):
        """PR13：brace「牙齒矯正器(複數braces)」不再當複數正解的同類誘答 (定向 No.672 sneakers、No.531 ethics)。"""
        for qid in ('Q-CEEC108-L6-0826-S002-WCD01', 'Q-CEEC108-L5-0348-S002-WCD01'):
            self.assertNotIn(BRACE, opt_senses(QS[qid]), qid)
        for q in QS.values():
            if q['questionType'] == 'word-choice' and q['questionId'] not in PINS and q['senseId'] in CONFIRMED_PLURAL:
                self.assertNotIn(BRACE, opt_senses(q), q['questionId'])

    def test_pr01_regular_noun_no_confirmed_plural_distractor(self):
        """PR01：一般名詞正解不用已確認的複數限定詞形 (詞形＋義項雙重確認) 當誘答；固定授權題不重新組題。"""
        bad = []
        for q in QS.values():
            if q['questionType'] != 'word-choice' or q['questionId'] in PINS or q['senseId'] in PLURAL_CLASS:
                continue
            if not str(q.get('partOfSpeech') or '').startswith('n'):
                continue
            hit = [x for x in opt_senses(q) if x in CONFIRMED_PLURAL]
            if hit:
                bad.append((q['questionId'], hit))
        self.assertEqual(bad, [])

    def test_pr01_targets(self):
        for name, (qid, word) in PR01_TARGETS.items():
            self.assertTrue(qid in QS, name)
            self.assertNotIn(word, opt_words(QS[qid]), name)

    def test_pr01_material_gap_unchanged(self):
        """riches、teens、outskirts 教材維持原版 (沒有 (複數) 標記)：Remediation A 時題目不因規則改變，改列教材提案。
        Remediation B (B1V2，Howard 2026-12-16 18:46 台北核准)：改依教材既有 countability=plural-only 判為 P，一般名詞正解不再用它們當誘答
        (預期改變：museum、crime、headphone 三題內容改變，列在 test_phase51_d2b.py 的 383 題中)；教材仍不改。"""
        for name, (qid, word) in PR01_MATERIAL_GAP.items():
            self.assertNotIn(word, opt_words(QS[qid]), name)
        for sid, word in (('CEEC108-L2-0733-S001', 'riches'), ('CEEC108-L2-0892-S001', 'teens'), ('CEEC108-L6-0632-S001', 'outskirts')):
            self.assertNotIn('複數', CIX['senses'][sid][1].get('meaningZh', ''), word)
            self.assertEqual((CIX['senses'][sid][1].get('grammar') or {}).get('countability'), 'plural-only', word)   # B1V2 依據 (教材既有欄位)

    def test_pr01_mixed_number_not_blocked(self):
        """ethics、tactics 等混合語法數義項：缺少分類政策前不整詞封鎖 (仍可當一般名詞誘答；本身的題目照常出題)。"""
        used = {w: 0 for w in MIXED_NUMBER.values()}
        for q in QS.values():
            if q['questionType'] == 'word-choice' and q['questionId'] not in PINS:
                for sid in opt_senses(q):
                    if sid in MIXED_NUMBER:
                        used[MIXED_NUMBER[sid]] += 1
        # 519debc：ethics 5 題、tactics 4 題當誘答 (statistics 0 題，純函式另測)；PR01 後仍可使用
        # Remediation B (B1V2)：ethics S002、statistics S002 判為混合語法數 M，一般正解不用 M 誘答 (預期改變 0 題)；
        # tactics S002 教材 countability 不是混合語法數 (不屬 M)，仍可當一般名詞誘答
        self.assertEqual((used['ethics'], used['statistics']), (0, 0), used)
        self.assertTrue(used['tactics'], used)
        self.assertTrue('Q-CEEC108-L5-0348-S002-WCD01' in QS)
        self.assertTrue('Q-CEEC108-L5-0886-S002-WCD01' in QS)

    def test_pr01_protected_normal_usage(self):
        """athletics、genetics、direction、term、ruin、fume、bound、coordinate、vocal：照常出題 (中翻英、拼字)，不被當成複數限定詞形。"""
        for w in ('athletics', 'genetics', 'direction', 'term', 'ruin', 'fume', 'bound', 'coordinate', 'vocal'):
            hits = [q for q in QS.values() if q['questionType'] in ('word-choice', 'spelling') and q['correctAnswer'] == w]
            self.assertTrue(hits, w)


class ConstructionTests(unittest.TestCase):
    """B. 構式及功能類別 (PR14、PR17、D-22、D-23)。"""

    def test_pr14_there_prep_sense_not_distractor(self):
        for q in QS.values():
            if q['questionType'] == 'word-choice' and q['questionId'] not in PINS:
                self.assertNotIn(THERE_N, opt_senses(q), q['questionId'])
        # there 的副詞義項及本身的題目不受影響 (不整詞封鎖)
        self.assertTrue('Q-CEEC108-L1-0875-S002-WCD01' in QS)
        self.assertTrue('Q-CEEC108-L1-0875-S001-WCD01' in QS)
        self.assertTrue(any(THERE_ADV in opt_senses(q) for q in QS.values() if q['questionType'] == 'word-choice'))

    def test_pr17_meanwhile_comma(self):
        for t in ('WCD01', 'SPD01'):
            q = QS[f'{MEANWHILE}-{t}']
            self.assertTrue(q['questionText'].endswith('(固定片語：in the ___, sb does sth)'), q['questionText'])
            self.assertIn('「in the meanwhile, sb does sth」', q['explanation'])
        # 聽音拼字 (D5，R-listen-spell 不改版) 維持原內容；另列 D5 後續清單
        ls = QS[f'{MEANWHILE}-LSD01']
        self.assertEqual(L.question_hash(ls), BASE['listenSpellWatch'][f'{MEANWHILE}-LSD01'])

    def test_d22_taste_work_cues(self):
        cases = {'Q-CEEC108-L1-0855-S004-SPD01': ('vi. 嚐起來 (搭配：___ good)', 'taste good'),
                 'Q-CEEC108-L1-0986-S005-SPD01': ('vt. 操作 (搭配：___ a machine)', 'work a machine')}
        for qid, (text, col) in cases.items():
            q = QS[qid]
            self.assertEqual(q['questionText'], text)
            self.assertIn(f'題幹提示的搭配是「{col}」', q['explanation'])
            self.assertEqual(q['acceptedAnswers'], [q['correctAnswer']])
            # 教材依賴的修訂號都是目前已核准教材的版本 (不改 revision)
            for d in q['dependsOn']:
                if d['id'] in CIX['senses'] or d['id'] in CIX['forms']:
                    self.assertEqual(L.current_revision(CIX, d['id']), d['revision'], d['id'])
        # 同詞條其他義項不附提示
        for q in QS.values():
            if q['questionType'] in ('word-choice', 'spelling') and q['correctAnswer'] in ('taste', 'work') and q['questionId'] not in cases:
                self.assertNotIn('___ good', q['questionText'])
                self.assertNotIn('___ a machine', q['questionText'])

    def test_d23_within_inside_not_together(self):
        comp = L.load_json(ROOT / 'content' / 'derived-competitors.json')['competitors']
        w = [c for c in comp if c['word'] == 'within' and c['meaningZh'] == '在裡面']
        self.assertEqual(len(w), 1)
        self.assertEqual((w[0].get('matchMode'), w[0].get('exclusion')), ('close', 'selection'))
        before = QS['Q-CEEC108-L1-0079-S003-WCD01']
        self.assertNotIn('within', opt_words(before))
        for q in QS.values():
            if q['questionType'] == 'word-choice' and q['questionId'] not in PINS:
                self.assertFalse({'within', 'inside'} <= set(opt_words(q)), q['questionId'])


class VariantTests(unittest.TestCase):
    """C. 英美拼法 (SP-02)。"""

    def test_registry_entry(self):
        vs = [v for v in L.load_json(ROOT / 'content' / 'derived-answer-variants.json')['variants'] if v['text'] == 'co-ordinate']
        self.assertEqual([v['questionId'] for v in vs], ['Q-CEEC108-L5-0227-S001-SPD01'])
        self.assertEqual((vs[0]['variety'], vs[0]['decidedBy'], vs[0]['decidedAt']), ('UK', 'Howard Chang', APPROVED_AT))

    def test_pinned_accepted_answers_unchanged(self):
        for qid, p in PINS.items():
            if qid in QS:
                self.assertEqual(QS[qid]['acceptedAnswers'], p['acceptedAnswers'], qid)

    def test_only_coordinate_gets_new_hyphen_variant(self):
        """新增的連字號變體只有 coordinate S001 的 co-ordinate；既有教材變體 check-up (英式，519debc 已接受) 維持不變。"""
        got = set()
        for q in QS.values():
            for a in q['acceptedAnswers'][1:]:
                if '-' in a and '-' not in q['correctAnswer']:
                    got.add((q['questionId'], a))
        self.assertEqual(got, {('Q-CEEC108-L5-0227-S001-SPD01', 'co-ordinate'), ('Q-CEEC108-L6-0142-S001-SPD01', 'check-up'),
                               ('Q-CEEC108-L6-0142-S001-CTD01', 'check-up'), ('Q-CEEC108-L6-0142-S001-LSD01', 'check-up')})


class CompetitorTests(unittest.TestCase):
    """E. 拼字競爭字 (D-20) 及 D4 隔離。"""

    def test_d2_spelling_suspended_traceable(self):
        holds = {h['questionId']: h for h in L.load_json(ROOT / 'content' / 'derived-holds.json')['holds']}
        rec = {x['questionId']: x for x in L.load_json(SUSPENSION)['questions']}
        self.assertEqual(set(rec), set(D20))
        for qid, (word, comp, zh) in D20.items():
            self.assertFalse(qid in QS, word)
            h = holds[qid]
            self.assertEqual((h['decision'], h['decidedBy'], h['decidedAt']), ('phase-hold', 'Howard Chang', APPROVED_AT), word)
            self.assertEqual(h['originalSha256'], BASE['d2Suspended'][qid], word)
            self.assertTrue(h.get('recoveryZh'), word)
            self.assertEqual(rec[qid]['originalSha256'], BASE['d2Suspended'][qid], word)
            self.assertEqual((rec[qid]['competitor'], rec[qid]['competitorMeaningZh']), (comp, zh), word)
            self.assertTrue(rec[qid]['recoveryZh'], word)
            sk = skip_of(qid, 'spelling')
            self.assertIn(sk['reason'], ('hint-not-unique', 'howard-phase-hold'), word)
            self.assertEqual(sk['reason'], rec[qid]['effectiveSkipReason'], word)

    def test_d4_population_untouched(self):
        """D4 五題例句填空：內容及雜湊與基準相同 (未授權的 D4 變更不進入本次提交)；列入 D4 正式授權前阻擋事項。"""
        doc = L.load_json(FOLLOWUP)
        items = {x['questionId']: x for x in doc['questions']}
        self.assertEqual(set(items), set(BASE['d4CompetitorFollowup']))
        for qid, sha in BASE['d4CompetitorFollowup'].items():
            self.assertTrue(qid in QS)
            self.assertEqual(L.question_hash(QS[qid]), sha, qid)
            self.assertEqual(items[qid]['sha256'], sha, qid)
            self.assertEqual(items[qid]['status'], 'pending-D4-review', qid)
            self.assertTrue(items[qid]['blocksAuthorization'], qid)
        self.assertEqual(set(L.authorization_blockers(ROOT / 'content')), set(BASE['d4CompetitorFollowup']))

    def test_d4_authorization_refused(self):
        tmp = Path(tempfile.mkdtemp(prefix='v6k-d2a-auth-'))
        try:
            c = tmp / 'content'
            shutil.copytree(ROOT / 'content', c)
            d = L.load_json(c / 'quiz-rules.json')
            d['authorizationPolicy']['requireReviewRecord'] = False
            (c / 'quiz-rules.json').write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            qid = 'Q-CEEC108-L3-0412-S001-CTD01'
            r = subprocess.run([sys.executable, 'tools/authorize_rules.py', '--by', 'Howard Chang', '--content', str(c), '--questions', qid, '--dry-run'],
                               cwd=ROOT, capture_output=True, text=True)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('D4 獨立審查', r.stdout + r.stderr)
            r = subprocess.run([sys.executable, 'tools/authorize_rules.py', '--by', 'Howard Chang', '--content', str(c), '--levels', '3', '--rules', 'R-cloze-typing', '--dry-run'],
                               cwd=ROOT, capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertIn('D4 獨立審查', r.stdout)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_listen_spell_untouched(self):
        for qid, sha in BASE['listenSpellWatch'].items():
            self.assertEqual(L.question_hash(QS[qid]), sha, qid)


class NonDestructiveTests(unittest.TestCase):
    """F. 不可破壞回歸。"""

    def test_other_batches_identical(self):
        """D3 (英翻中、配對)、D4 (例句填空、詞性)、D5 (聽音辨義、聽音拼字) 全部題目雜湊與 519debc 相同。"""
        by = {}
        for k, q in QS.items():
            by.setdefault(q['questionType'], {})[k] = L.question_hash(q)
        # Phase 5.1 D3～D5 rule-fix (Howard 2026-12-18 19:40 台北)：移除 2 題、excellent 換誘答 1 題；以 d345 fixture 記錄的 44fcb2e 完整雜湊 (與 519debc 相同) 補回，其他題目仍逐題實際計算
        for k, sha in FE['baseFullSha256'].items():
            by[FE['baseTypes'][k]][k] = sha
        # Phase 5.1 D4 PART04 rule-fix (Howard 2026-12-18 21:52 台北)：3 題改寫題幹；以 d4_stem fixture 記錄的 8a99f03 完整雜湊 (與 519debc 相同) 補回
        for k, h in F4['changed'].items():
            by[F4['baseTypes'][k]][k] = h['from']
        for t in ('meaning-choice', 'matching', 'cloze-typing', 'pos-choice', 'listening', 'listen-spell'):
            self.assertEqual({'count': len(by[t]), 'aggSha256': agg(by[t])}, BASE['byType'][t], t)

    def test_pinned_1176(self):
        self.assertEqual(len(PINS), 1176)
        self.assertEqual(len(PINS_ALL), 1176 + 16531)                       # Phase 5.1 D2 正式授權：＋16,531 題
        self.assertEqual({q: L.question_hash(p) for q, p in PINS_ALL.items() if q in D2_AUTH}, D2_AUTH)
        for qid, p in PINS.items():
            self.assertEqual(L.question_hash(p), AUTH[qid], qid)
            self.assertEqual(QS[qid], p, qid)

    def test_pinned_barrier_secure_absence_neither_criteria(self):
        for qid in (BARRIER, SECURE):
            self.assertEqual(L.question_hash(QS[qid]), AUTH[qid], qid)
            self.assertEqual(QS[qid]['ruleVersion'], '1.2.0', qid)
        self.assertIn('tactics', opt_words(QS[BARRIER]))
        self.assertIn('plural', opt_words(QS[SECURE]))
        for w in ABSENCE_NEITHER_CRITERIA:
            pins = [q for q in PINS.values() if q['correctAnswer'] == w and q['questionType'] in ('word-choice', 'spelling')]
            self.assertTrue(pins, w)
            for q in pins:
                self.assertEqual(QS[q['questionId']], q, w)

    def test_d1_pending_word_choice_version_only(self):
        """D1 pending 中翻英 1 題 (Pilot 相關，未授權)：規則改版只改 ruleVersion，語言內容相同 (另列跨批次影響)。"""
        qid = 'Q-CEEC108-L2-0043-S001-WCD01'
        q = QS[qid]
        # Remediation B：中翻英 1.5.0 (approach 這題仍只有規則版本改變、語言內容相同，仍未授權；跨批次 D1 待審題另列報告)
        self.assertEqual(q['ruleVersion'], '1.5.0')
        old = dict(q, ruleVersion='1.3.0')
        self.assertEqual(L.question_hash(old), BASE['d1PendingWordChoice'][qid])

    def test_student_bank_12166(self):
        stu_all = {q['questionId']: L.question_hash(q) for q in L.runtime_questions(ROOT / 'data')}
        # Phase 5.1 D2 正式授權後學生端＝原 12,166 題 (逐題內容不變)＋D2 整級授權 16,531 題＝28,697
        self.assertEqual(len(stu_all), BASE['studentBank']['count'] + len(D2_AUTH))
        self.assertTrue(set(D2_AUTH) <= set(stu_all))
        stu = {q: h for q, h in stu_all.items() if q not in D2_AUTH}
        self.assertEqual(len(stu), BASE['studentBank']['count'])
        self.assertEqual(hashlib.sha256('\n'.join(sorted(stu)).encode()).hexdigest(), BASE['studentBank']['idListSha256'])
        self.assertEqual(agg(stu), BASE['studentBank']['contentAggSha256'])

    def test_material_unchanged(self):
        """MATERIAL 只提出修訂提案：content/batches 與教材基準 d5821f3 相同。"""
        r = subprocess.run(['git', 'diff', '--quiet', 'd5821f3', '--', 'content/batches'], cwd=ROOT)
        self.assertEqual(r.returncode, 0)


if __name__ == '__main__':
    unittest.main()
