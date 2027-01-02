#!/usr/bin/env python3
"""建置學生字庫執行期資料 (Vocabulary 6000 Lab Phase 1)

用法 (repo 根目錄)：
  python3 tools/build_data.py                    依 content/ 重新產生 data/ (正式網站)
  python3 tools/build_data.py --check            只檢查 data/ 是否與 content/ 一致 (不一致結束碼 1)
  python3 tools/build_data.py --content DIR --out DIR   測試用：以其他教材資料夾 (例 tests/fixtures/…) 建置到其他輸出位置
之後執行 node tools/build_offline.mjs 更新 sw.js 離線清單。

規則：
- 官方 6,012 詞條一律輸出 (data/official.json)，只含詞頭、官方詞性、級別、搜尋形式及 PDF 頁碼。
- 教材只輸出「Howard 正式核准」且通過驗證的字義 (v6klib.validate_content)；任何批次有錯誤即停止建置。
- content/drafts/ (例 pilot100) 永遠不會被讀取。tests/fixtures/ 的模擬教材只能用 --content 建置到暫存位置，
  不得輸出到 data/ (--out 指向 data/ 時拒絕非 content/ 的來源)。
- 題庫：authored 題取 content/questions/L{n}/*.json 中已核准、相依教材仍為最新修訂的題目；
  derived 題取 content/derived/L{n}/*.json (tools/build_derived.mjs 由已核准教材產生的候選題) 中，
  (級別、ruleId、ruleVersion) 已由 Howard 在 content/quiz-rules.json authorized 授權、且未列在 exclusions 的題目。
- 所有統計由資料計算後寫入 data/manifest.json，不寫死。
"""
import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402
import crosswalk_lib as XW  # noqa: E402
import word_hints as WH  # noqa: E402

DETAIL_CHUNK = 100
DATA_VERSION = '0.19.0'


def dumps(o):
    return json.dumps(o, ensure_ascii=False, separators=(',', ':'), sort_keys=False)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def summary_sense(s, rev):
    exs = s.get('examples') or []
    ex = exs[0] if exs else None
    out = {'senseId': s['senseId'], 'formId': s['formId'], 'pos': s['pos'], 'meaningZh': s['meaningZh']}
    if s.get('senseGroupId'):
        out['groupId'] = s['senseGroupId']
    if s.get('isRareSense') and s.get('rareSenseStatus') == 'confirmed':
        out['rare'] = True
    if s.get('usageLabels'):
        out['labels'] = s['usageLabels']
    if s.get('grammar'):
        out['grammar'] = s['grammar']
    if ex:
        out['ex'] = {'id': ex['exampleId'], 'en': ex['en'], 'zh': ex['zh'], 'target': (ex.get('target') or {}).get('text')}
    out['exCount'] = len(exs)
    cols = [c['text'] for c in s.get('collocations') or []]
    if cols:
        out['col'] = cols
    if rev:
        out['rev'] = rev
    return out


def split_summary(sum_entries):
    """Phase 3.2：級別摘要拆成「核心」(開機載入：詞形、字義、詞性、中文、狀態) 與「文字包」(第一句例句及搭配詞，需要時才載入)。
    核心以陣列表示並省略可由 entryId 推得的 ID (formId = entryId-Fnn、senseId = entryId-Snnn)；js/data.js 還原成與 v1 相同的摘要物件。
    核心每個詞條：[官方序號, complete, [[詞形序號, 文字, formType, ipa[], kk[]]...], [[字義序號, 詞形序號, 詞性, 中文, 其他欄位{}]...]]
    其他欄位：g 義群序號、rare、labels、grammar、rev、x 例句數 (沒有時省略)。"""
    core, text = [], {}
    for se in sum_entries:
        eid = se['entryId']
        forms = []
        for f in se['forms']:
            assert f['formId'].startswith(eid + '-F')
            forms.append([int(f['formId'][-2:]), f['text'], f['formType'], f['ipa'], f['kk']])
        senses = []
        for x in se['senses']:
            assert x['senseId'].startswith(eid + '-S') and x['formId'].startswith(eid + '-F')
            o = {}
            if x.get('groupId'):
                assert x['groupId'].startswith(eid + '-G')
                o['g'] = int(x['groupId'][-2:])
            for k in ('rare', 'labels', 'grammar', 'rev'):
                if x.get(k):
                    o[k] = x[k]
            if x.get('exCount'):
                o['x'] = x['exCount']
            row = [int(x['senseId'][-3:]), int(x['formId'][-2:]), x['pos'], x['meaningZh']]
            if o:
                row.append(o)
            senses.append(row)
            t = []
            if x.get('ex'):
                ex = x['ex']
                assert ex['id'].startswith(x['senseId'] + '-EX')
                t = [int(ex['id'][-2:]), ex['en'], ex['zh'], ex.get('target')]
            if x.get('col') or t:
                text[x['senseId']] = [t, x.get('col') or []]
        core.append([int(eid[-4:]), 1 if se['complete'] else 0, forms, senses])
    return core, text


def detail_sense(s):
    keep = ['definitionEn', 'examples', 'collocations', 'synonyms', 'antonyms', 'grammarNotes', 'cefr']
    return {k: s[k] for k in keep if s.get(k)}


TYPE_ORDER = list(L.TYPE_CODE.keys())
POS_GROUP = {'n': 'n', 'v': 'v', 'vt': 'v', 'vi': 'v', 'adj': 'adj', 'adv': 'adv'}   # 與 js/quiz/derived-ref.js groupOf 相同


def _spans(text, target, occurrence=1):
    import re
    pat = re.compile(r'(?<![A-Za-z])' + re.escape(target) + r'(?![A-Za-z])', re.I)
    ms = list(pat.finditer(text))
    if len(ms) < occurrence:
        return None
    m = ms[occurrence - 1]
    return [[m.start(), m.end()]]


def runtime_question(q, cix=None):
    """交付格式 → 題庫引擎執行期格式 (欄位名稱沿用 GSAT Vocabulary Lab 題庫)。
    Phase 2：highlight 物件換算成 spans、hint (firstLetter/letterCount) 換算成 first/length、聽音題加上 audio、
    配對題 pairs 換算成 word/meaning/pos；題目 ID 及 dedupeGroup 原樣保留。"""
    out = {k: q[k] for k in ('questionId', 'entryId', 'formId', 'senseId', 'questionType', 'questionText', 'correctAnswer',
                             'acceptedAnswers', 'explanation', 'translation', 'partOfSpeech', 'ruleId', 'ruleVersion',
                             'dedupeGroup', 'collocationId', 'exampleId', 'officialLevel') if q.get(k) is not None}
    out['options'] = [{k: o[k] for k in ('text', 'senseId', 'formId', 'rationaleZh') if o.get(k)} for o in q.get('options') or []]
    out['difficulty'] = q.get('cefr')
    out['source'] = 'lexicon-auto' if q.get('source') == 'derived' else 'curated'
    out['origin'] = 'derived' if q.get('source') == 'derived' else 'authored'
    out['validationStatus'] = 'passed'
    out['reviewStatus'] = 'approved'
    out['revision'] = L.revision_of(q)
    h = q.get('highlight')
    if h:
        sp = _spans(q.get('questionText', ''), h.get('text', ''), int(h.get('occurrence') or 1))
        out['highlight'] = h.get('text')
        if sp:
            out['spans'] = sp
        if q.get('questionType') == 'meaning-choice' and sp:
            # Phase 2.1：多義詞形的英翻中附語境句 (執行期沿用 GSAT 引擎的 context 欄位；題幹顯示詞形，例句標示目標字)
            out['context'] = {'sentence': q.get('questionText'), 'spans': sp}
            f = cix['forms'].get(q.get('formId')) if cix is not None else None
            out['questionText'] = f[1].get('text') if f else h.get('text')
    hint = q.get('hint')
    if hint:
        rh = {}
        if hint.get('firstLetter'):
            rh['first'] = hint['firstLetter']
        if hint.get('letterCount'):
            rh['length'] = hint['letterCount']
        for k in ('disambiguationZh', 'contextZh', 'variety'):
            if hint.get(k):
                rh[k] = hint[k]
        out['hint'] = rh
    qt = q.get('questionType')
    if qt in ('listening', 'listen-spell'):
        f = cix['forms'].get(q.get('formId')) if cix is not None else None
        out['audio'] = f[1].get('text') if f else q.get('questionText')
    if qt in L.TYPED_TYPES:
        # Phase 5.1a (G0-2)：輸入題帶入逐題判定的答案變體 (題目規格優先，H-3) 及詞形資訊 (lemma／group，詞形錯誤判定)
        if q.get('answerVariants'):
            out['answerVariants'] = [{**{'text': v['text'], 'accepted': bool(v.get('accepted'))},
                                      **({'variety': v['variety']} if v.get('variety') else {}),
                                      **({'reasonZh': v['reasonZh']} if v.get('reasonZh') else {})} for v in q['answerVariants']]
        if q.get('source') == 'derived' and cix is not None:
            f = cix['forms'].get(q.get('formId'))
            es = cix['senses'].get(q.get('senseId'))
            if f:
                out['lemma'] = f[1].get('text')
            if es:
                out['group'] = POS_GROUP.get(L.pos_token(es[1].get('pos')), 'other')
    if qt == 'matching' and q.get('pairs'):
        pairs = []
        for p in q['pairs']:
            es = cix['senses'].get(p['senseId']) if cix is not None else None
            pairs.append({'senseId': p['senseId'], 'entryId': p['entryId'], 'formId': p['formId'], 'word': p['en'], 'meaning': p['zh'],
                          'pos': es[1].get('pos') if es else ''})
        out['pairs'] = pairs
    return out


# ---------------------------------------------------------------------------
# Phase 3.1：Derived 題「引用式」執行期格式 (derived-ref)；重建器 js/quiz/derived-ref.js、驗證 tools/verify_runtime.mjs
# ---------------------------------------------------------------------------
REF_SUPPORTED = {'meaning-choice': {'1.1.0', '1.2.0'}, 'listening': {'1.1.0', '1.2.0'}, 'word-choice': {'1.0.0', '1.1.0'}, 'spelling': {'1.0.0', '1.1.0'},
                 'listen-spell': {'1.0.0', '1.1.0'}, 'cloze-typing': {'1.0.0', '1.1.0'}, 'pos-choice': {'1.1.0'}, 'matching': {'1.1.0'}}
DERIVED_LEVEL_CEFR = {1: 'A2', 2: 'A2', 3: 'B1', 4: 'B1', 5: 'B2', 6: 'B2'}   # 與 tools/build_derived.mjs 相同
POS_OPTION_TEXT = ['名詞(n.)', '動詞(v.)', '形容詞(adj.)', '副詞(adv.)']
POS_GROUP_INDEX = {'n': 0, 'v': 1, 'vt': 1, 'vi': 1, 'adj': 2, 'adv': 3}


class Lex:
    """同級 derived 題共用的引用表 (data/quiz/L{n}/lex.json)：只收錄題目實際引用的已核准詞形、字義及例句。"""
    def __init__(self, cix):
        self.cix = cix
        self.forms, self.fi = [], {}
        self.senses, self.si = [], {}
        self.examples, self.xi = [], {}

    def form(self, fid):
        if fid not in self.fi:
            f = self.cix['forms'][fid][1]
            self.fi[fid] = len(self.forms)
            self.forms.append([fid, f['text'], L.revision_of(f)])
        return self.fi[fid]

    def sense(self, sid):
        if sid not in self.si:
            e, x = self.cix['senses'][sid]
            fi = self.form(x['formId'])
            self.si[sid] = len(self.senses)
            self.senses.append([sid, fi, x['pos'], x['meaningZh'], x.get('cefr') or DERIVED_LEVEL_CEFR[e['level']],
                                L.revision_of(x), L.revision_of(e)])
        return self.si[sid]

    def example(self, xid):
        if xid not in self.xi:
            _, _, x = self.cix['examples'][xid]
            self.xi[xid] = len(self.examples)
            self.examples.append([xid, x['en'], x['zh'], (x.get('target') or {}).get('text')])
        return self.xi[xid]

    def doc(self, level):
        return {'format': 'vocab6000-lab/quiz-lexicon', 'formatVersion': 1, 'level': level,
                'forms': self.forms, 'senses': self.senses, 'examples': self.examples}


def _perm(option_ids, order_ids):
    return ''.join(str(order_ids.index(x)) for x in option_ids)


def encode_derived(q, lex, file_version):
    """一題 derived 候選題 → 引用列。無法表示時回傳 {'full': 執行期題目, 'src': 原始題目} (不遺失內容)。"""
    t = q.get('questionType')
    if q.get('ruleVersion') != file_version or q.get('ruleVersion') not in REF_SUPPORTED.get(t, ()):
        return None
    s = lex.sense(q['senseId'])
    ds = [d['id'] for d in q.get('dependsOn') or [] if d.get('role') == 'distractor' and L.SENSE_RE.match(d['id'])]
    if t in ('meaning-choice', 'listening', 'word-choice'):
        if len(ds) != 3:
            return None
        row = [s] + [lex.sense(x) for x in ds] + [_perm([o.get('senseId') for o in q['options']], [q['senseId']] + ds)]
        if t == 'meaning-choice' and q.get('exampleId'):
            row.append(lex.example(q['exampleId']))
    elif t == 'spelling':
        row = [s]
    elif t == 'listen-spell':
        row = [s, 1 if (q.get('hint') or {}).get('disambiguationZh') else 0]
    elif t == 'cloze-typing':
        row = [s, lex.example(q['exampleId'])]
    elif t == 'pos-choice':
        g = POS_GROUP_INDEX.get(L.pos_token(lex.cix['senses'][q['senseId']][1].get('pos')))
        if g is None:
            return None
        order = [POS_OPTION_TEXT[g]] + [x for i, x in enumerate(POS_OPTION_TEXT) if i != g]
        row = [s, lex.example(q['exampleId']), _perm([o.get('text') for o in q['options']], order)]
    elif t == 'matching':
        ps = q.get('pairs') or []
        if len(ps) != 4 or ps[0].get('senseId') != q['senseId']:
            return None
        row = [s] + [lex.sense(p['senseId']) for p in ps[1:]]
    else:
        return None
    extra = {}
    if q.get('acceptedAnswers') != [q.get('correctAnswer')]:
        extra['acc'] = q.get('acceptedAnswers')
    if q.get('answerVariants'):
        extra['av'] = q['answerVariants']
    if extra:
        row.append(extra)
    return row


AUTHORED_DEFAULT_KEYS = ('questionType', 'officialLevel', 'source', 'origin', 'validationStatus', 'reviewStatus', 'difficulty', 'revision')


def compact_authored(qs):
    """Authored 題：完整保留 ChatGPT 編寫的題幹、選項、解析；只把「整個檔案每題都相同」的欄位移到 defaults (無損)。"""
    defaults = {}
    for k in AUTHORED_DEFAULT_KEYS:
        vals = {json.dumps(q.get(k), ensure_ascii=False) for q in qs if k in q}
        if len(vals) == 1 and all(k in q for q in qs):
            defaults[k] = qs[0][k]
    return defaults, [{k: v for k, v in q.items() if k not in defaults} for q in qs]


def authorized_hash(rules, q):
    """授權紀錄中此題的內容雜湊 (同一題有多筆授權時取與目前內容相同者)。"""
    h = L.question_hash(q)
    first = None
    for a in (rules or {}).get('authorized') or []:
        for x in a.get('questions') or []:
            if x.get('questionId') == q.get('questionId'):
                if x.get('sha256') == h:
                    return h
                first = first or x.get('sha256')
    return first


def verify_runtime(files, expected, all_candidates, cix, rules, a):
    """Phase 3.1 前後一致性：以網站相同的重建器 (js/quiz/derived-ref.js) 重建每一題，逐題比對優化前格式
    (runtime_question) 及內容雜湊；另對全部 derived 候選題 (含未授權) 做可重建性檢查 (不輸出、不授權)。"""
    import tempfile
    with tempfile.TemporaryDirectory(prefix='v6k-verify-') as td:
        td = Path(td)
        for rel, b in files.items():
            if rel.startswith('quiz/'):
                (td / rel).parent.mkdir(parents=True, exist_ok=True)
                (td / rel).write_bytes(b)
        # 全部候選題 (含未授權)：另建一份只供驗證的引用檔
        cand_expected = []
        cand_dir = td / 'candidates'
        cand_dir.mkdir(parents=True, exist_ok=True)
        lexes = {}
        for (n, t), qs in sorted(all_candidates.items()):
            lex = lexes.setdefault(n, Lex(cix))
            fv = qs[0].get('ruleVersion')
            rows = []
            for q in qs:
                row = encode_derived(q, lex, fv)
                rq = runtime_question(q, cix)
                rows.append(row if row is not None else {'full': rq, 'src': q})
                cand_expected.append({'file': f'quiz/L{n}/{t}.json', 'questionId': q['questionId'], 'runtime': rq, 'sha256': L.question_hash(q),
                                      'fpCanon': L.fp_canon(rq)})
            pth = cand_dir / f'quiz/L{n}/{t}.json'
            pth.parent.mkdir(parents=True, exist_ok=True)
            pth.write_text(dumps({'format': 'vocab6000-lab/quiz-level', 'formatVersion': 2, 'encoding': 'derived-ref', 'encodingVersion': 1,
                                  'level': n, 'type': t, 'ruleId': qs[0].get('ruleId'), 'ruleVersion': fv, 'lex': f'quiz/L{n}/lex.json',
                                  'count': len(rows), 'rows': rows}), encoding='utf-8')
        for n, lex in lexes.items():
            (cand_dir / f'quiz/L{n}/lex.json').write_text(dumps(lex.doc(n)), encoding='utf-8')
        (td / 'expected.json').write_text(dumps(expected), encoding='utf-8')
        (cand_dir / 'expected.json').write_text(dumps(cand_expected), encoding='utf-8')
        cmd = ['node', str(L.ROOT / 'tools' / 'verify_runtime.mjs'), '--data', str(td), '--expected', str(td / 'expected.json'),
               '--candidates', str(cand_dir), '--candidates-expected', str(cand_dir / 'expected.json')]
        if a.size_report:
            cmd += ['--size-report', str(Path(a.size_report).resolve())]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0:
            print(r.stdout[-4000:], r.stderr[-4000:])
            sys.exit('執行期題庫重建驗證失敗 (優化前後不一致)，停止建置。')
        if not a.quiet:
            print(r.stdout.strip())


def rule_authorized(rules, level, rule_id, version, q=None):
    """(級別、規則、版本) 是否已由 Howard 授權 (content/quiz-rules.json authorized)。
    授權項目有 questions (逐題授權) 時，只有列出且內容雜湊相同的題目算授權；新增或內容改變的題目不沿用。"""
    for a in (rules or {}).get('authorized') or []:
        if (a.get('level') == level and a.get('ruleId') == rule_id and a.get('version') == version
                and a.get('authorizedBy') in L.APPROVERS and a.get('authorizedAt')):
            if a.get('questions') is None:
                # 沒有逐題清單的舊式整批授權：只有明確標示 scope=all-future-content 才適用 (目前只用於模擬資料量測)，
                # 避免新增教材或重新組題後默默繼承授權 (Phase 3.4)
                return a.get('scope') == 'all-future-content'
            if q is not None and any(x.get('questionId') == q.get('questionId') and x.get('sha256') == L.question_hash(q)
                                     for x in a['questions']):
                return True
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--content', default=str(L.ROOT / 'content'))
    ap.add_argument('--out', default=str(L.ROOT / 'data'))
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--quiet', action='store_true')
    ap.add_argument('--size-report', help='Phase 3：輸出優化前後執行期題庫容量統計 (JSON)')
    a = ap.parse_args()
    content_dir = Path(a.content).resolve()
    out_dir = Path(a.out).resolve()
    official_data_dir = (L.ROOT / 'data').resolve()
    if out_dir == official_data_dir and content_dir != (L.ROOT / 'content').resolve():
        sys.exit('拒絕：只有 content/ 可以建置到正式的 data/ (模擬教材不得進入學生字庫)。')

    official = L.load_official(content_dir / 'official' / 'Vocabulary6000_CEEC108_official.json'
                               if (content_dir / 'official').exists() else L.OFFICIAL_PATH)
    off = L.official_index(official)
    ents = official['entries']
    # ---- 官方詞表檢查 ----
    assert len(ents) == official['officialEntryCount'], '官方詞條數不符'
    for n in range(1, 7):
        cnt = sum(1 for e in ents if e['level'] == n)
        assert cnt == official['levelCounts'][str(n)], f'Level {n} 詞條數不符'
    for e in ents:
        m = L.ENTRY_RE.match(e['entryId'])
        assert m and int(m.group(1)) == e['level'], f'ID 與級別不符 {e["entryId"]}'
    files = {}   # 相對路徑 → bytes

    fields = ['entryId', 'headword', 'pos', 'level', 'forms', 'levelPage', 'alphaPage']
    files['official.json'] = dumps({
        'format': 'vocab6000-lab/official', 'formatVersion': 1,
        'datasetId': official['datasetId'], 'sourceTitle': official['sourceTitle'], 'sourceDate': official['sourceDate'],
        'sourceSha256': official['sourceSha256'], 'licenseNotice': official['licenseNotice'],
        'fields': fields,
        'entries': [[e['entryId'], e['officialHeadword'], e['officialPos'], e['level'], e['searchForms'],
                     e['source']['levelPdfPage'], e['source']['alphabeticalPdfPage']] for e in ents],
    }).encode()

    # ---- 教材批次 ----
    batch_docs = []
    for p in sorted((content_dir / 'batches').glob('L*/*.json')):
        batch_docs.append((p, L.load_json(p)))
    superseded = {b for _, d in batch_docs for b in d.get('supersedes') or []}
    active = [(p, d) for p, d in batch_docs if d.get('batchId') not in superseded]
    if out_dir == official_data_dir:
        mock = [p for p, d in batch_docs if str(d.get('createdBy', '')).upper().startswith('MOCK')]
        sandbox = (L.ROOT / '.v6k-test-sandbox').exists() and not (L.ROOT / '.git').exists()   # 批次匯入測試用的 repo 複本
        if mock and not sandbox:
            sys.exit(f'拒絕：{len(mock)} 個模擬批次 (createdBy 以 MOCK 開頭) 不得建置到正式 data/。')
    owners = {}
    failed = []
    for p, d in active:
        issues = L.Issues()
        others = {k: v for k, v in owners.items()}
        L.validate_content(d, off, issues, other_batches=others)
        for e in d.get('entries') or []:
            owners.setdefault(e.get('entryId'), d.get('batchId'))
        if issues.errors:
            failed.append((p, issues.errors[:5]))
    if failed:
        for p, errs in failed:
            print(f'✗ {p}：', *[f'  {x["code"]} {x["id"]} {x["message"]}' for x in errs], sep='\n')
        sys.exit('教材驗證有錯誤，停止建置。請先修正 (python3 tools/validate_content.py content <檔案>)。')

    levels = {n: {'level': n, 'official': sum(1 for e in ents if e['level'] == n), 'contentEntries': 0, 'completeEntries': 0,
                  'approvedSenses': 0, 'approvedQuestions': 0, 'derivedQuestions': 0, 'contentVersion': None, 'questionBankVersion': None,
                  'summary': None, 'detail': [], 'quiz': [], 'batches': []} for n in range(1, 7)}
    by_level = {n: [] for n in range(1, 7)}
    approved_docs = []
    for p, d in active:
        lv = d.get('level')
        levels[lv]['batches'].append(d.get('batchId'))
        approved_docs.append(d)
        for e in d['entries']:
            if not L.is_approved(e):
                continue
            forms_ok = {f['formId']: f for f in e.get('forms') or [] if L.is_approved(f)}
            senses = []
            all_ok = True
            for s in e.get('senses') or []:
                ok = L.is_approved(s) and s.get('formId') in forms_ok
                if ok and not L.pos_in_official(s.get('pos'), e.get('officialPos')):
                    exc = s.get('officialPosException') or {}
                    ok = exc.get('decision') == 'include' and exc.get('decidedBy') in L.APPROVERS
                if ok:
                    senses.append(s)
                elif L.status_of(s) not in ('retired', 'rejected'):
                    all_ok = False
            if not senses:
                continue
            used_forms = [f for f in e.get('forms') or [] if f['formId'] in forms_ok]
            by_level[lv].append((e, used_forms, senses, all_ok))

    detail_files = {}
    for n in range(1, 7):
        lst = sorted(by_level[n], key=lambda x: x[0]['entryId'])
        if not lst:
            continue
        sum_entries = []
        chunks = {}
        for e, forms, senses, complete in lst:
            se = {'entryId': e['entryId'],
                  'forms': [{'formId': f['formId'], 'text': f['text'], 'formType': f['formType'],
                             'ipa': [p['ipa'] for p in f.get('pronunciations') or []], 'kk': [p['kk'] for p in f.get('pronunciations') or []]}
                            for f in forms],
                  'senses': [summary_sense(s, L.revision_of(s)) for s in senses],
                  'complete': complete, 'detail': True}
            sum_entries.append(se)
            chunk = (int(e['entryId'][-4:]) + DETAIL_CHUNK - 1) // DETAIL_CHUNK
            chunks.setdefault(chunk, {})[e['entryId']] = {
                'forms': [{k: f[k] for k in ('formId', 'text', 'formType', 'pronunciations', 'inflections', 'spellingVariants', 'noteZh') if f.get(k)} for f in forms],
                'senses': {s['senseId']: detail_sense(s) for s in senses},
                **{k: e[k] for k in ('derivatives', 'confusables', 'usageNotes') if e.get(k)},
                'examLinks': [x for x in e.get('examLinks') or [] if x.get('matchLevel') != 'sense' or x.get('verifiedBy') in L.APPROVERS],
            }
        core, text = split_summary(sum_entries)
        files[f'levels/L{n}/summary.json'] = dumps({'format': 'vocab6000-lab/level-summary', 'formatVersion': 2, 'level': n,
                                                    'encoding': 'compact-core', 'text': f'levels/L{n}/text.json', 'entries': core}).encode()
        files[f'levels/L{n}/text.json'] = dumps({'format': 'vocab6000-lab/level-text', 'formatVersion': 1, 'level': n, 'senses': text}).encode()
        for c, obj in sorted(chunks.items()):
            rel = f'levels/L{n}/detail-{c:02d}.json'
            files[rel] = dumps({'format': 'vocab6000-lab/level-detail', 'formatVersion': 1, 'level': n, 'chunk': c, 'entries': obj}).encode()
            levels[n]['detail'].append(rel)
        st = levels[n]
        st['summary'] = f'levels/L{n}/summary.json'
        st['text'] = f'levels/L{n}/text.json'
        st['contentEntries'] = len(lst)
        st['completeEntries'] = sum(1 for x in lst if x[3])
        st['approvedSenses'] = sum(len(x[2]) for x in lst)
        st['contentVersion'] = sha(files[st['summary']] + files[st['text']] + b''.join(files[r] for r in st['detail']))[:12]

    # ---- 題庫 (authored；derived 依授權) ----
    rules = L.load_json(content_dir / 'quiz-rules.json') if (content_dir / 'quiz-rules.json').exists() else {'rules': [], 'authorized': []}
    cix = L.content_index(approved_docs)
    quiz_index = {'format': 'vocab6000-lab/quiz-index', 'formatVersion': 1, 'types': TYPE_ORDER, 'senses': {}, 'pending': {}, 'levels': {}, 'counts': {}, 'matching': {},
                  'fingerprintVersion': L.FP_VERSION, 'fingerprints': {}}
    from collections import defaultdict
    per_level_type = defaultdict(list)
    derived_src = defaultdict(list)       # (級別, 題型) → 已授權的 derived 原始題目 (輸出為引用式)
    all_candidates = defaultdict(list)    # 全部候選題 (只做可重建性檢查，不輸出)
    for p in sorted((content_dir / 'questions').glob('L*/*.json')):
        d = L.load_json(p)
        issues = L.Issues()
        L.validate_questions(d, cix, rules, issues)
        if issues.errors:
            print(f'✗ {p}：', *[f'  {x["code"]} {x["id"]} {x["message"]}' for x in issues.errors[:5]], sep='\n')
            sys.exit('題庫驗證有錯誤，停止建置。')
        for q in d['questions']:
            if L.is_approved(q):
                per_level_type[(q['officialLevel'], q['questionType'])].append(runtime_question(q, cix))
    # ---- Derived 題：tools/build_derived.mjs 由已核准教材產生的候選題，只輸出 Howard 已授權的 (級別、規則、版本) ----
    excluded = {x.get('questionId') for x in rules.get('exclusions') or [] if x.get('decidedBy') in L.APPROVERS}
    derived_stats = {'candidates': 0, 'authorized': 0, 'excluded': 0, 'blockedByPolicy': 0}
    # Phase 5.1a 資格閘門 (G0-1、G0-7)：即使已授權，涉及正式暫不出題字義 (配對 4 組皆檢查) 或依 H-1 排除的熟字僻義題目也不輸出
    blocked_reason = L.derived_policy_blocker(content_dir, rules, cix)
    # G0-R01：整級授權項目 (levelGrant) 不得含 Pilot 相關 (D1) 題目；D1 只能逐題授權
    pilot_senses = L.pilot_sense_ids(L.active_content_docs(content_dir))
    level_grant_ids = {x.get('questionId') for a_ in rules.get('authorized') or [] if a_.get('levelGrant') for x in a_.get('questions') or []}
    approved_ids = set()
    for d in approved_docs:
        for e in d.get('entries') or []:
            if not L.is_approved(e):
                continue
            approved_ids.add(e['entryId'])
            approved_ids.update(f['formId'] for f in e.get('forms') or [] if L.is_approved(f))
            for s_ in e.get('senses') or []:
                if L.is_approved(s_):
                    approved_ids.add(s_['senseId'])
                    approved_ids.update(x['exampleId'] for x in s_.get('examples') or [])
    for p in sorted((content_dir / 'derived').glob('L*/*.json')):
        d = L.load_json(p)
        issues = L.Issues()
        L.validate_questions(d, cix, rules, issues)
        if issues.errors:
            print(f'✗ {p}：', *[f'  {x["code"]} {x["id"]} {x["message"]}' for x in issues.errors[:5]], sep='\n')
            sys.exit('Derived 候選題驗證有錯誤 (教材已修訂？請執行 node tools/build_derived.mjs 重新產生)，停止建置。')
        for q in d['questions']:
            if q['questionId'] in level_grant_ids and any(s_ in pilot_senses for s_ in L.question_senses(q)):
                sys.exit(f'Derived 題 {q["questionId"]} 屬於 D1 Pilot 相關題目，卻出現在整級授權 (levelGrant) 項目中；D1 只能逐題授權，停止建置。')
            derived_stats['candidates'] += 1
            all_candidates[(q['officialLevel'], q['questionType'])].append(q)
            if q.get('source') != 'derived' or not rule_authorized(rules, q.get('officialLevel'), q.get('ruleId'), q.get('ruleVersion'), q):
                continue
            if q['questionId'] in excluded or L.status_of(q) in ('rejected', 'retired'):
                derived_stats['excluded'] += 1
                continue
            if blocked_reason(q):
                derived_stats['blockedByPolicy'] += 1
                continue
            if any(x.get('id') not in approved_ids for x in q.get('dependsOn') or []):
                sys.exit(f'Derived 題 {q["questionId"]} 引用未核准教材，停止建置。')
            derived_stats['authorized'] += 1
            per_level_type[(q['officialLevel'], q['questionType'])].append(runtime_question(q, cix))
            derived_src[(q['officialLevel'], q['questionType'])].append(q)
    expected = []        # 逐題重建驗證 (tools/verify_runtime.mjs)
    lexes = {}
    for (n, t), qs in sorted(per_level_type.items()):
        rel = f'quiz/L{n}/{t}.json'
        if (n, t) in derived_src:
            srcs = derived_src[(n, t)]
            lex = lexes.setdefault(n, Lex(cix))
            fv = srcs[0].get('ruleVersion')
            rows = []
            for q, rq in zip(srcs, qs):
                row = encode_derived(q, lex, fv)
                rows.append(row if row is not None else {'full': rq, 'src': q})
                fp = L.content_fingerprint(rq)        # G0-R03／R04：核准內容指紋 (核心離線索引＋新測驗快照)
                quiz_index['fingerprints'][q['questionId']] = fp
                expected.append({'file': rel, 'questionId': q['questionId'], 'runtime': rq, 'sha256': L.question_hash(q),
                                 'authorizedSha256': authorized_hash(rules, q), 'fpCanon': L.fp_canon(rq), 'fp': fp})
            files[rel] = dumps({'format': 'vocab6000-lab/quiz-level', 'formatVersion': 2, 'encoding': 'derived-ref', 'encodingVersion': 1,
                                'level': n, 'type': t, 'ruleId': srcs[0].get('ruleId'), 'ruleVersion': fv,
                                'lex': f'quiz/L{n}/lex.json', 'count': len(rows), 'rows': rows}).encode()
        else:
            defaults, compact = compact_authored(qs)
            for rq in qs:
                expected.append({'file': rel, 'questionId': rq['questionId'], 'runtime': rq})
            files[rel] = dumps({'format': 'vocab6000-lab/quiz-level', 'formatVersion': 2, 'encoding': 'defaults', 'level': n, 'type': t,
                                'count': len(compact), 'defaults': defaults, 'questions': compact}).encode()
        levels[n]['quiz'].append(rel)
        levels[n]['approvedQuestions'] += sum(1 for q in qs if q.get('origin') != 'derived')
        levels[n]['derivedQuestions'] += sum(1 for q in qs if q.get('origin') == 'derived')
        quiz_index['levels'].setdefault(str(n), []).append(t)
        quiz_index['counts'][f'L{n}/{t}'] = len(qs)
        bit = 1 << TYPE_ORDER.index(t)
        for q in qs:
            if q.get('pairs'):
                quiz_index['matching'][q['questionId']] = [p['senseId'] for p in q['pairs']]
            for sid in ([p['senseId'] for p in q['pairs']] if q.get('pairs') else [q['senseId']]):
                quiz_index['senses'][sid] = quiz_index['senses'].get(sid, 0) | bit
    for n, lex in sorted(lexes.items()):
        rel = f'quiz/L{n}/lex.json'
        files[rel] = dumps(lex.doc(n)).encode()
        levels[n]['quiz'].append(rel)
    verify_runtime(files, expected, all_candidates, cix, rules, a)
    for n in range(1, 7):
        if levels[n]['quiz']:
            levels[n]['questionBankVersion'] = sha(b''.join(files[r] for r in levels[n]['quiz']))[:12]
    # Phase 5.1a (G0-4)：題型開放策略 (自選題型／混合／學習計畫分開設定)，網站依此決定各測驗方式可用的題型
    quiz_index['typePolicy'] = L.load_type_policy(content_dir)
    quiz_index['fingerprints'] = dict(sorted(quiz_index['fingerprints'].items()))
    files['quiz/index.json'] = dumps(quiz_index).encode()

    # ---- 歷屆學測對照 (GSAT 111～115)：只有 Howard 抽查核准、且雜湊一致的層級才輸出到學生端 ----
    crosswalk = None
    xw_path = content_dir / 'crosswalk' / XW.CROSSWALK_PATH.name
    if xw_path.exists():
        xdoc = L.load_json(xw_path)
        # 與 generate／verify 相同的詞形範圍：官方 searchForms＋已核准詞形；詞性只查命中詞形所屬的已核准字義 (G1-10)
        approved_map = {e['entryId']: {'forms': [(f['formId'], f['text']) for f in forms], 'senses': {s['senseId']: (s.get('pos'), s.get('formId')) for s in senses}}
                        for n in by_level for e, forms, senses, _ok in by_level[n]}
        xerrs = XW.validate(xdoc, XW.target_from_build(ents, approved_map), content_dir)
        xlayers, xprobs = XW.approval_status(xdoc, XW.load_approval(content_dir))
        if xerrs or xprobs:
            print(*(xerrs[:20] + xprobs), sep='\n')
            sys.exit('歷屆學測對照驗證失敗，停止建置 (python3 tools/gsat_crosswalk.py verify)。')
        c = xdoc['counts']
        crosswalk = {'crosswalkId': xdoc['crosswalkId'], 'rulesVersion': xdoc['rulesVersion'], 'layers': xlayers,
                     'linkedEntries': c['linkedEntries'], 'linkedRecords': c['linkedRecords'], 'highFrequencyEntries': c['highFrequencyEntries'],
                     'pendingRecords': c['pendingRecords'], 'path': None, 'version': None}
        if c.get('sense'):      # 字義層 (G3)：判定為考題字義的對照數、本站未收錄的對照數、考題字義數
            crosswalk['sense'] = c['sense']
        if xlayers:
            rt = XW.runtime_doc(xdoc, xlayers)
            files[XW.RUNTIME_REL] = dumps(rt).encode()
            crosswalk.update(path=XW.RUNTIME_REL, version=rt['version'])

    # ---- 查字時的衍生字提示：已核准教材的衍生字＋核對過的補充清單 ----
    review = None
    rv_path = content_dir / WH.REVIEW_REL
    if rv_path.exists():
        review = L.load_json(rv_path)
        rprobs = WH.check_review(review, WH.official_forms([{'forms': e['searchForms']} for e in ents]))
        if rprobs:
            print(*rprobs[:20], sep='\n')
            sys.exit('衍生字提示補充清單驗證失敗，停止建置 (python3 tools/word_hints.py verify)。')
    hints_doc, hints_info = WH.runtime_doc([([f['text'] for f in forms], e.get('derivatives') or []) for n in by_level for e, forms, _s, _ok in by_level[n]],
                                           [{'forms': e['searchForms']} for e in ents], review)
    files[WH.RUNTIME_REL] = dumps(hints_doc).encode()

    # ---- manifest ----
    counts = {
        'official': len(ents),
        'contentEntries': sum(levels[n]['contentEntries'] for n in levels),
        'completeEntries': sum(levels[n]['completeEntries'] for n in levels),
        'approvedSenses': sum(levels[n]['approvedSenses'] for n in levels),
        'approvedQuestions': sum(levels[n]['approvedQuestions'] for n in levels),
        'derivedQuestions': sum(levels[n]['derivedQuestions'] for n in levels),
        'derivedCandidates': derived_stats['candidates'],
        'derivedExcluded': derived_stats['excluded'],
        'derivedBlockedByPolicy': derived_stats['blockedByPolicy'],
    }
    manifest = {
        'format': 'vocab6000-lab/data-manifest', 'formatVersion': 1, 'schemaVersion': L.SPEC_VERSION, 'dataVersion': DATA_VERSION,
        'dataset': official['datasetId'], 'sourceSha256': official['sourceSha256'], 'generator': 'tools/build_data.py',
        'counts': counts,
        'levels': {str(n): levels[n] for n in levels},
        'files': [{'path': k, 'bytes': len(v), 'sha256': sha(v)} for k, v in sorted(files.items())],
    }
    if crosswalk:
        manifest['crosswalk'] = crosswalk
    manifest['hints'] = {'path': WH.RUNTIME_REL, **hints_info}
    files['manifest.json'] = json.dumps(manifest, ensure_ascii=False, indent=1).encode()

    if a.check:
        bad = []
        for rel, b in files.items():
            p = out_dir / rel
            if not p.exists() or p.read_bytes() != b:
                bad.append(rel)
        extra = [str(p.relative_to(out_dir)) for p in out_dir.rglob('*.json') if str(p.relative_to(out_dir)) not in files and p.name != 'changelog.json']
        if bad or extra:
            print('✗ data/ 與 content/ 不一致：', bad[:10], extra[:10])
            sys.exit(1)
        print(f'✓ data/ 與 content/ 一致：官方 {counts["official"]} 詞條、可學習 {counts["contentEntries"]} 詞條、核准字義 {counts["approvedSenses"]}')
        return
    # 清除舊的級別及題庫檔 (只在輸出資料夾內)
    for sub in ('levels', 'quiz', 'gsat'):
        d = out_dir / sub
        if d.exists():
            for p in sorted(d.rglob('*'), reverse=True):
                if p.is_file():
                    p.unlink()
                else:
                    p.rmdir()
    for rel, b in files.items():
        p = out_dir / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b)
    if not a.quiet:
        total = sum(len(b) for b in files.values())
        print(f'已建置 {out_dir}：官方 {counts["official"]} 詞條、可學習 {counts["contentEntries"]} 詞條、'
              f'完整核准 {counts["completeEntries"]}、核准字義 {counts["approvedSenses"]}、題目 {counts["approvedQuestions"]}+{counts["derivedQuestions"]} (derived)；'
              f'{len(files)} 個檔案 {total / 1048576:.2f} MB')


if __name__ == '__main__':
    main()
