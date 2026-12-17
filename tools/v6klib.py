"""Vocabulary 6000 Lab 教材及題庫驗證共用模組 (規格 1.0.1)

只做驗證與轉換，不產生任何英文教材或題目內容。
三種狀態分開計算：
  schemaValid  ＝ JSON Schema 驗證通過 (工具計算，不寫進檔案)
  aiReviewed   ＝ review.status == 'ai-reviewed' (ChatGPT 內容審查完成)
  approved     ＝ review.status == 'approved' 且 approvedBy 為核准者 (Howard 正式核准)
只有 approved 會被 build_data.py 輸出到學生字庫。
"""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA_DIR = ROOT / 'schema'
OFFICIAL_PATH = ROOT / 'content' / 'official' / 'Vocabulary6000_CEEC108_official.json'
OFFICIAL_SHA256 = '27b010f8230b2e8763653ddb35783fe9e0140c143b0040f13839046aebb2a126'
APPROVERS = {'Howard Chang'}          # 只有 Howard 可正式核准
SPEC_VERSION = '1.0.1'
MAX_ENTRIES_PER_BATCH = 200
MAX_QUESTIONS_PER_BATCH = 500

# ---- ID 規則 (與 js/ids.js 相同) ----
ENTRY_RE = re.compile(r'^CEEC108-L([1-6])-(\d{4})$')
FORM_RE = re.compile(r'^(CEEC108-L[1-6]-\d{4})-F(\d{2})$')
SENSE_RE = re.compile(r'^(CEEC108-L[1-6]-\d{4})-S(\d{3})$')
GROUP_RE = re.compile(r'^(CEEC108-L[1-6]-\d{4})-G(\d{2})$')
EXAMPLE_RE = re.compile(r'^((CEEC108-L[1-6]-\d{4})-S\d{3})-EX(\d{2})$')
COLLOC_RE = re.compile(r'^((CEEC108-L[1-6]-\d{4})-S\d{3})-C(\d{2})$')
QUESTION_RE = re.compile(r'^Q-(CEEC108-L[1-6]-\d{4}-S\d{3})-(MC|WC|SP|CC|CT|LI|LS|PO|PY|RS|MA|PR|GM)(D)?(\d{2})$')
BATCH_RE = re.compile(r'^B-L([1-6])-(\d{3})(?:-R(\d{2}))?$')
QBATCH_RE = re.compile(r'^QB-L([1-6])-(\d{3})(?:-R(\d{2}))?$')

TYPE_CODE = {'meaning-choice': 'MC', 'word-choice': 'WC', 'spelling': 'SP', 'cloze-choice': 'CC', 'cloze-typing': 'CT',
             'listening': 'LI', 'listen-spell': 'LS', 'pos-choice': 'PO', 'polysemy': 'PY', 'rare-sense': 'RS',
             'matching': 'MA', 'preposition': 'PR', 'gsat-mock': 'GM'}
DERIVED_TYPES = ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'listening', 'listen-spell', 'pos-choice', 'matching']
AUTHORED_TYPES = ['cloze-choice', 'polysemy', 'rare-sense', 'preposition', 'gsat-mock']
CHOICE_TYPES = {'meaning-choice', 'word-choice', 'cloze-choice', 'listening', 'pos-choice', 'polysemy', 'rare-sense', 'preposition', 'gsat-mock'}
TYPED_TYPES = {'spelling', 'cloze-typing', 'listen-spell'}
SENTENCE_CONTEXT_TYPES = {'cloze-choice', 'cloze-typing', 'polysemy', 'rare-sense', 'preposition', 'gsat-mock', 'pos-choice'}

# 例句字數 (教材編寫目標；CEFR 非官方對應)
LEVEL_WORDS = {1: (8, 15), 2: (10, 18), 3: (15, 20), 4: (15, 22), 5: (20, 25), 6: (20, 25)}
LEVEL_CEFR = {1: ['A1', 'A2'], 2: ['A2', 'B1'], 3: ['B1'], 4: ['B1', 'B2'], 5: ['B2'], 6: ['B2', 'C1']}
GSAT_MOCK_WORDS = (20, 25)

POS_TOKENS_VERB = {'v', 'vt', 'vi'}


def load_json(p):
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def load_official(path=OFFICIAL_PATH):
    d = load_json(path)
    if d.get('sourceSha256') != OFFICIAL_SHA256:
        raise SystemExit(f'官方詞表 SHA-256 不符：{d.get("sourceSha256")}')
    return d


def official_index(d):
    return {e['entryId']: e for e in d['entries']}


def official_pos_tokens(s):
    return [t for t in (re.sub(r'[().\s]', '', x).lower() for x in str(s or '').split('/')) if t]


def pos_token(p):
    return re.sub(r'[.\s]', '', str(p or '')).lower()


def pos_in_official(sense_pos, official_pos):
    t = pos_token(sense_pos)
    off = set(official_pos_tokens(official_pos))
    if t in off:
        return True
    if t in POS_TOKENS_VERB and ('v' in off):   # 官方 v. 涵蓋 vt./vi.
        return True
    return False


def word_count(sentence: str) -> int:
    """字數：以空白分隔的詞 (含 _____ 空格；連字號複合字、縮寫各算一字；純標點不算)。"""
    return len([w for w in str(sentence).split() if re.search(r"[A-Za-z0-9_]", w)])


def find_target(sentence: str, target: str, occurrence: int = 1) -> bool:
    """target 是否恰好以完整單字出現至少 occurrence 次 (不分大小寫)。"""
    pat = re.compile(r'(?<![A-Za-z])' + re.escape(target) + r'(?![A-Za-z])', re.I)
    return len(pat.findall(sentence)) >= occurrence


def schema_validator(name):
    from jsonschema import Draft202012Validator, FormatChecker
    s = load_json(SCHEMA_DIR / name)
    return Draft202012Validator(s, format_checker=FormatChecker())


class Issues:
    def __init__(self):
        self.items = []

    def add(self, sev, code, ref, msg, field=''):
        self.items.append({'severity': sev, 'code': code, 'id': ref or '', 'field': field, 'message': msg})

    def err(self, code, ref, msg, field=''):
        self.add('error', code, ref, msg, field)

    def warn(self, code, ref, msg, field=''):
        self.add('warning', code, ref, msg, field)

    @property
    def errors(self):
        return [i for i in self.items if i['severity'] == 'error']

    @property
    def warnings(self):
        return [i for i in self.items if i['severity'] == 'warning']


def status_of(obj):
    r = (obj or {}).get('review') or {}
    return r.get('status') or 'missing'


def is_approved(obj):
    r = (obj or {}).get('review') or {}
    return r.get('status') == 'approved' and r.get('approvedBy') in APPROVERS and bool(r.get('approvedAt'))


def revision_of(obj):
    r = (obj or {}).get('review') or {}
    return int(r.get('revision') or 0)


# =============================== 教材 ===============================
def validate_content(doc, official_by_id, issues: Issues, *, other_batches=None, allow_mixed_level=False):
    """回傳 stats；issues 收集錯誤及警告。other_batches: {entryId: batchId} (其他有效批次已擁有的詞條)。"""
    stats = {'entries': 0, 'forms': 0, 'senses': 0, 'examples': 0, 'schemaValid': False,
             'status': {}, 'approvedSenses': 0, 'aiReviewedSenses': 0, 'enabledSenses': 0}
    v = schema_validator('vocabulary-content.schema.json')
    schema_errors = sorted(v.iter_errors(doc), key=lambda e: list(e.path))
    for e in schema_errors[:200]:
        issues.err('schema', '/'.join(map(str, e.path)), e.message[:300])
    stats['schemaValid'] = not schema_errors
    if not isinstance(doc, dict) or not isinstance(doc.get('entries'), list):
        return stats
    batch = doc.get('batchId', '')
    m = BATCH_RE.match(batch or '')
    batch_level = int(m.group(1)) if m else None
    level = doc.get('level')
    if level is None and not allow_mixed_level:
        issues.err('batch-level-missing', batch, '正式批次必須填寫 level (同一批只包含同一官方級別)。')
    if level is not None and batch_level and level != batch_level:
        issues.err('batch-level-mismatch', batch, f'batchId 級別 L{batch_level} 與 level {level} 不一致。')
    if len(doc['entries']) > MAX_ENTRIES_PER_BATCH:
        issues.err('batch-too-large', batch, f'每批最多 {MAX_ENTRIES_PER_BATCH} 個詞條。')
    seen = set()
    for ei, e in enumerate(doc['entries']):
        if not isinstance(e, dict):
            continue
        stats['entries'] += 1
        eid = e.get('entryId', '')
        off = official_by_id.get(eid)
        if not off:
            issues.err('entry-not-official', eid, 'entryId 不在官方 6,012 詞條中。')
            continue
        if eid in seen:
            issues.err('duplicate-id', eid, '同一批次中詞條重複。')
        seen.add(eid)
        if other_batches and eid in other_batches:
            issues.err('entry-in-other-batch', eid, f'此詞條已屬於有效批次 {other_batches[eid]}；修訂請用 -Rnn 並在 supersedes 列出被取代的批次。')
        for k, ok in (('officialHeadword', 'officialHeadword'), ('officialPos', 'officialPos'), ('level', 'level')):
            if e.get(k) != off.get(ok):
                issues.err('official-mismatch', eid, f'{k} 與官方資料不符 ({e.get(k)!r} ≠ {off.get(ok)!r})；官方資料不可修改。', k)
        if not allow_mixed_level and level is not None and e.get('level') != level:
            issues.err('batch-mixed-level', eid, f'詞條級別 {e.get("level")} 與批次級別 {level} 不同。')
        entry_ok = is_approved(e)
        forms = {}
        for f in e.get('forms') or []:
            stats['forms'] += 1
            fid = f.get('formId', '')
            fm = FORM_RE.match(fid)
            if not fm or fm.group(1) != eid:
                issues.err('id-prefix', fid, f'formId 不屬於詞條 {eid}。')
            if fid in forms or fid in seen:
                issues.err('duplicate-id', fid, 'formId 重複。')
            forms[fid] = f
            seen.add(fid)
            search = [x.lower() for x in off.get('searchForms') or []]
            if f.get('text', '').lower() not in search and f.get('formType') not in ('derived', 'spelling-variant', 'plural', 'pronoun-form'):
                issues.warn('form-not-in-searchforms', fid, f'詞形 {f.get("text")!r} 不在官方 searchForms {off.get("searchForms")}。')
            if (f.get('inflections') or {}).get('uncountable') is not None:
                issues.warn('deprecated-uncountable', fid, 'inflections.uncountable 已改由 sense.grammar.countability 依字義判定。')
            if is_approved(f):
                prs = f.get('pronunciations') or []
                if not any(p.get('kk') and p.get('ipa') for p in prs):
                    issues.err('approved-form-no-phonetics', fid, '已核准詞形必須有同時具備 KK 及 IPA 的音標。')
        group_meanings = {}
        for s in e.get('senses') or []:
            stats['senses'] += 1
            sid = s.get('senseId', '')
            sm = SENSE_RE.match(sid)
            if not sm or sm.group(1) != eid:
                issues.err('id-prefix', sid, f'senseId 不屬於詞條 {eid}。')
            if sid in seen:
                issues.err('duplicate-id', sid, 'senseId 重複。')
            seen.add(sid)
            st = status_of(s)
            stats['status'][st] = stats['status'].get(st, 0) + 1
            if st == 'ai-reviewed':
                stats['aiReviewedSenses'] += 1
            fid = s.get('formId')
            form = forms.get(fid)
            if not form:
                issues.err('sense-form-missing', sid, f'formId {fid} 不在本詞條的 forms 中。', 'formId')
            gid = s.get('senseGroupId')
            if gid:
                gm = GROUP_RE.match(gid)
                if not gm or gm.group(1) != eid:
                    issues.err('id-prefix', sid, f'senseGroupId {gid} 不屬於詞條 {eid}。', 'senseGroupId')
            key = s.get('meaningZh')
            if key:
                group_meanings.setdefault(key, []).append((sid, gid))
            # 詞性
            pos = s.get('pos')
            exc = s.get('officialPosException')
            pos_ok = pos_in_official(pos, off.get('officialPos'))
            if not pos_ok:
                if not exc:
                    issues.err('pos-outside-official', sid, f'字義詞性 {pos} 超出官方詞性 {off.get("officialPos")}；請填 officialPosException 由 Howard 決定是否收錄。', 'pos')
                else:
                    issues.warn('pos-outside-official', sid, f'字義詞性 {pos} 超出官方詞性 {off.get("officialPos")}，Howard 決定：{exc.get("decision")}。', 'pos')
            # 文法特徵
            g = s.get('grammar') or {}
            t = pos_token(pos)
            if t == 'n' and not g.get('countability'):
                issues.warn('grammar-countability', sid, '名詞字義應依此字義填 grammar.countability。')
            if t in POS_TOKENS_VERB and not g.get('transitivity'):
                issues.warn('grammar-transitivity', sid, '動詞字義應依此字義填 grammar.transitivity。')
            if t in ('vt',) and g.get('transitivity') == 'intransitive' or t == 'vi' and g.get('transitivity') == 'transitive':
                issues.err('grammar-conflict', sid, f'詞性 {pos} 與 grammar.transitivity {g.get("transitivity")} 矛盾。')
            # 例句
            exs = s.get('examples') or []
            lv = e.get('level')
            for x in exs:
                stats['examples'] += 1
                xid = x.get('exampleId', '')
                xm = EXAMPLE_RE.match(xid)
                if not xm or xm.group(1) != sid:
                    issues.err('id-prefix', xid, f'exampleId 不屬於字義 {sid}。')
                if xid in seen:
                    issues.err('duplicate-id', xid, 'exampleId 重複。')
                seen.add(xid)
                en = x.get('en', '')
                tg = (x.get('target') or {})
                if tg.get('text') and not find_target(en, tg['text'], int(tg.get('occurrence') or 1)):
                    issues.err('example-target-missing', xid, f'例句中找不到 target {tg.get("text")!r}。')
                wc = word_count(en)
                if x.get('wordCount') is not None and x.get('wordCount') != wc:
                    issues.warn('wordcount-mismatch', xid, f'wordCount {x.get("wordCount")} 與系統計算 {wc} 不符 (以系統為準)。')
                lo, hi = LEVEL_WORDS.get(lv, (0, 99))
                if not (lo <= wc <= hi):
                    if x.get('lengthExceptionZh'):
                        issues.warn('example-length', xid, f'Level {lv} 例句應為 {lo}～{hi} 字，目前 {wc} 字 (已附理由)。')
                    else:
                        issues.err('example-length', xid, f'Level {lv} 例句應為 {lo}～{hi} 字，目前 {wc} 字。')
                if x.get('cefr') and x['cefr'] not in LEVEL_CEFR.get(lv, []):
                    issues.warn('example-cefr', xid, f'Level {lv} 的 CEFR 目標為 {"～".join(LEVEL_CEFR[lv])}，例句標示 {x["cefr"]}。')
                if '妳' in (x.get('zh') or ''):
                    issues.warn('translation-person', xid, '例句翻譯第二人稱應用「你」(介面才用「妳」)。')
            for ci, c in enumerate(s.get('collocations') or []):
                cid = c.get('collocationId')
                if cid:
                    cm = COLLOC_RE.match(cid)
                    if not cm or cm.group(1) != sid:
                        issues.err('id-prefix', cid, f'collocationId 不屬於字義 {sid}。')
                    if cid in seen:
                        issues.err('duplicate-id', cid, 'collocationId 重複。')
                    seen.add(cid)
                if c.get('particle') and not find_target(c.get('text', ''), c['particle']):
                    issues.err('particle-missing', cid or sid, f'particle {c["particle"]!r} 不在搭配詞 {c.get("text")!r} 中。')
            # 核准條件
            if is_approved(s):
                stats['approvedSenses'] += 1
                enabled = True
                if not entry_ok:
                    issues.err('approved-sense-entry-not-approved', sid, '字義已核准但詞條 (forms 拆分、衍生字等) 尚未核准。')
                    enabled = False
                if form is not None and not is_approved(form):
                    issues.err('approved-sense-form-not-approved', sid, f'字義已核准但所屬詞形 {fid} 未核准 (缺少 review 視為未核准，含 KK 及 IPA 音標審查)。')
                    enabled = False
                if not pos_ok and (not exc or exc.get('decision') != 'include' or exc.get('decidedBy') not in APPROVERS):
                    issues.err('approved-sense-pos-undecided', sid, '詞性超出官方範圍，需 Howard 決定 include 才能啟用。')
                    enabled = False
                if enabled:
                    stats['enabledSenses'] += 1
            elif st == 'approved':
                issues.err('approved-without-approver', sid, f'approved 必須由核准者 ({"、".join(APPROVERS)}) 以核准工具寫入 approvedBy 及 approvedAt。')
        for meaning, lst in group_meanings.items():
            if len(lst) > 1 and len({g for _, g in lst if g}) != 1:
                issues.warn('same-meaning-no-group', eid, f'多個字義中文相同「{meaning}」但沒有共用 senseGroupId：{", ".join(i for i, _ in lst)}')
        for kind in ('review',):
            if status_of(e) == 'approved' and not is_approved(e):
                issues.err('approved-without-approver', eid, '詞條 approved 必須由核准者寫入 approvedBy 及 approvedAt。')
    return stats


# =============================== 題庫 ===============================
def content_index(content_docs):
    """由多個教材批次建立查詢表 (只取 approved 判定交給呼叫端)。"""
    ix = {'entries': {}, 'forms': {}, 'senses': {}, 'examples': {}, 'collocations': {}}
    for doc in content_docs:
        for e in doc.get('entries') or []:
            ix['entries'][e['entryId']] = e
            for f in e.get('forms') or []:
                ix['forms'][f['formId']] = (e, f)
            for s in e.get('senses') or []:
                ix['senses'][s['senseId']] = (e, s)
                for x in s.get('examples') or []:
                    ix['examples'][x['exampleId']] = (e, s, x)
                for c in s.get('collocations') or []:
                    if c.get('collocationId'):
                        ix['collocations'][c['collocationId']] = (e, s, c)
    return ix


def current_revision(ix, ref):
    for k in ('senses', 'forms'):
        if ref in ix[k]:
            return revision_of(ix[k][ref][-1])
    if ref in ix['examples']:
        return revision_of(ix['examples'][ref][1])
    if ref in ix['collocations']:
        return revision_of(ix['collocations'][ref][1])
    if ref in ix['entries']:
        return revision_of(ix['entries'][ref])
    return None


def _scale_index(cix):
    """Phase 3.4 大型字庫：題庫驗證用的查詢索引 (同音詞形、同義群詞形)，結果與逐一掃描全部詞形／字義相同。"""
    ix = cix.get('_scale')
    if ix is None:
        forms_list = [f for _, f in cix['forms'].values()]
        ipa_forms = {}
        for i, f in enumerate(forms_list):
            for p in f.get('pronunciations') or []:
                ipa_forms.setdefault(p.get('ipa'), []).append(i)
        group_forms = {}
        for _, x in cix['senses'].values():
            if x.get('senseGroupId') and x.get('formId') in cix['forms']:
                group_forms.setdefault(x['senseGroupId'], set()).add(cix['forms'][x['formId']][1].get('text', '').lower())
        ix = cix['_scale'] = {'forms_list': forms_list, 'ipa_forms': ipa_forms, 'group_forms': group_forms}
    return ix


# ---------------------------------------------------------------------------
# Phase 5.1a：Derived 資格閘門 (G0-1 Assessment Hold、G0-7 熟字僻義 H-1) 與題型開放策略 (G0-4)
# ---------------------------------------------------------------------------
RARE_EXCLUDED_DERIVED = ('word-choice', 'spelling', 'cloze-typing', 'listen-spell', 'pos-choice')
QUIZ_TYPE_CONTEXTS = ('custom', 'mixed', 'plan')


def assessment_holds(content_dir=None):
    """正式暫不出題字義 {senseId: 紀錄} (content/review/assessment_holds_index.json，status=held)。"""
    p = Path(content_dir or (ROOT / 'content')) / 'review' / 'assessment_holds_index.json'
    if not p.exists():
        return {}
    return {h['senseId']: h for h in load_json(p).get('senses') or [] if (h.get('status') or 'held') == 'held'}


def question_senses(q):
    """題目實際測驗的字義：一般題為 senseId；配對題為 4 組 pairs 的 senseId (全部檢查)。"""
    return [p.get('senseId') for p in q.get('pairs') or []] or [q.get('senseId')]


def option_senses(q):
    """選擇題誘答選項的字義 (Phase 5.1a：暫不出題字義也不當作誘答)。"""
    return [o.get('senseId') for o in q.get('options') or [] if o.get('senseId') and o.get('senseId') != q.get('senseId')]


D4_FOLLOWUP = Path('review') / 'phase5-1-d2' / 'D4_COMPETITOR_FOLLOWUP.json'


def authorization_blockers(content_dir):
    """Remediation A D-20 (Howard 2026-12-16)：D4 獨立審查完成前不可授權的題目 {questionId: 原因}。
    只用於 tools/authorize_rules.py 的授權閘門；不影響候選題產生、審查包母體或鎖定雜湊 (D4 母體不變)。"""
    p = Path(content_dir) / D4_FOLLOWUP
    if not p.exists():
        return {}
    d = load_json(p)
    return {x['questionId']: f'D-20 競爭字 {x.get("competitor")} 對例句填空的作用暫緩，待 D4 獨立審查 ({D4_FOLLOWUP.as_posix()})'
            for x in d.get('questions') or [] if x.get('blocksAuthorization') and x.get('status') == 'pending-D4-review'}


def derived_policy_blocker(content_dir, rules, cix):
    """回傳函式 q → 阻擋原因 (None＝可出題)。依 quiz-rules.json eligibilityPolicy (缺少時從嚴＝排除)。"""
    pol = (rules or {}).get('eligibilityPolicy') or {}
    held = assessment_holds(content_dir) if (pol.get('assessmentHold') or 'exclude') == 'exclude' else {}
    rare_on = (pol.get('rareSense') or 'exclude') == 'exclude'
    rare_types = set(pol.get('rareSenseExcludedTypes') or RARE_EXCLUDED_DERIVED)

    def blocker(q):
        if q.get('source') != 'derived':
            return None
        hs = [sid for sid in question_senses(q) if sid in held]
        if hs:
            return 'assessment-hold:' + ','.join(hs)
        hd = [sid for sid in option_senses(q) if sid in held]
        if hd:
            return 'assessment-hold-distractor:' + ','.join(hd)
        if rare_on and q.get('questionType') in rare_types:
            es = cix['senses'].get(q.get('senseId')) if cix is not None else None
            if es and es[1].get('isRareSense') and es[1].get('rareSenseStatus') == 'confirmed':
                return 'rare-sense-excluded-h1'
        return None
    return blocker


def load_type_policy(content_dir=None):
    """content/quiz-type-policy.json → {題型: {custom, mixed, plan[, allContextsQuestionIds]}}；缺少題型或欄位即停止 (不默默開放)。"""
    p = Path(content_dir or (ROOT / 'content')) / 'quiz-type-policy.json'
    if not p.exists():
        raise SystemExit(f'缺少 {p} (Phase 5.1a 題型開放策略)。')
    d = load_json(p)
    out = {}
    for t in TYPE_CODE:
        x = (d.get('types') or {}).get(t)
        if not isinstance(x, dict) or any(not isinstance(x.get(c), bool) for c in QUIZ_TYPE_CONTEXTS):
            raise SystemExit(f'quiz-type-policy.json 題型 {t} 必須設定 custom／mixed／plan (true/false)。')
        out[t] = {c: x[c] for c in QUIZ_TYPE_CONTEXTS}
        legacy = x.get('allContextsQuestionIds')
        if legacy is not None:
            # G0-R05：題型層級關閉的情境中，只有列出的題目 (Phase 4 已授權的 4 題配對) 沿用全部情境；只支援固定 4 組的配對題
            if t != 'matching' or not isinstance(legacy, list) or not all(isinstance(q, str) and re.fullmatch(r'Q-[A-Z0-9-]+-MAD\d{2}', q) for q in legacy):
                raise SystemExit(f'quiz-type-policy.json 題型 {t} 的 allContextsQuestionIds 只能用於配對題，且必須是配對題 ID 清單。')
            out[t]['allContextsQuestionIds'] = sorted(set(legacy))
    unknown = set(d.get('types') or {}) - set(TYPE_CODE)
    if unknown:
        raise SystemExit(f'quiz-type-policy.json 有未知題型：{sorted(unknown)}')
    return out


REVIEW_RECORD_FORMAT = 'vocab6000-lab/derived-review-decisions'


def active_content_docs(content_dir):
    """content/batches 中現行 (未被 supersedes 取代) 的教材批次。"""
    docs = [load_json(p) for p in sorted(Path(content_dir).glob('batches/L*/*.json'))]
    sup = {b for d in docs for b in d.get('supersedes') or []}
    return [d for d in docs if d.get('batchId') not in sup]


FP_VERSION = 1
FP_TRANSLATION_CUE = {'cloze-typing', 'cloze-choice', 'preposition', 'gsat-mock'}   # 作答時可見翻譯的題型 (Phase 5.1b)


def _fp_canon(v):
    """與 js/quiz/fingerprint.js canon() 相同：物件鍵排序、略過 None、分隔字元不加空白。"""
    if v is None:
        return 'null'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, float):
        if v.is_integer():
            return str(int(v))
        return repr(v)
    if isinstance(v, int):
        return str(v)
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    if isinstance(v, (list, tuple)):
        return '[' + ','.join(_fp_canon(x) for x in v) + ']'
    if isinstance(v, dict):
        return '{' + ','.join(json.dumps(k, ensure_ascii=False) + ':' + _fp_canon(v[k]) for k in sorted(v) if v[k] is not None) + '}'
    raise TypeError(f'無法正規化 {type(v)}')


def fp_projection(q):
    """G0-R03／R04：只投影影響題意或評分的欄位 (與 js/quiz/fingerprint.js projection() 相同)。"""
    t = q.get('questionType') or q.get('type')
    if t == 'matching':
        pairs = sorted(([p.get('senseId'), p.get('word'), p.get('pos'), p.get('meaning')] for p in q.get('pairs') or []),
                       key=lambda x: (x[0] or '', x[1] or ''))
        return [FP_VERSION, t, q.get('questionText'), pairs]
    variants = sorted(q.get('answerVariants') or [], key=lambda v: ((v or {}).get('text') or '', _fp_canon(v)))
    opts = sorted(([o if isinstance(o, str) else (o.get('text') or ''), None if isinstance(o, str) else (o.get('senseId') or None)]
                   for o in q.get('options') or []), key=lambda x: (x[1] or '', x[0]))
    out = [FP_VERSION, t, q.get('questionText'), q.get('correctAnswer'), sorted(q.get('acceptedAnswers') or []), variants,
           q.get('hint'), q.get('audio'), q.get('context'), q.get('highlight'), q.get('spans'), q.get('partOfSpeech'),
           q.get('phrase'), q.get('phraseBlank'), q.get('form'), q.get('lemma'), q.get('group'), opts]
    # Phase 5.1b：作答時可見的中文翻譯 (辨義線索) 列入指紋；與 js/quiz/fingerprint.js TRANSLATION_CUE 相同
    if t in FP_TRANSLATION_CUE:
        out.append(['translation', q.get('translation')])
    return out


def fp_canon(q):
    return _fp_canon(fp_projection(q))


def content_fingerprint(q):
    """執行期題目 (build_data runtime_question 格式或學生端快照) 的核准內容指紋：SHA-256 前 16 個十六進位字元。"""
    import hashlib as _h
    return _h.sha256(fp_canon(q).encode('utf-8')).hexdigest()[:16]


def pilot_sense_ids(docs):
    """Pilot 100 詞條 (B-L?-000* 批次) 的字義 ID；涉及任一這類字義的 Derived 候選題＝D1 (只能逐題授權，G0-R01)。"""
    return {s['senseId'] for d in docs if (d.get('batchId') or '').split('-')[2:3] and d['batchId'].split('-')[2][:3] == '000'
            for e in d.get('entries') or [] for s in e.get('senses') or []}


def load_review_record(path):
    """Derived 審查決定紀錄 (tools/derived_review_pack.py backfill 產生)；格式不符即停止。"""
    import hashlib as _h
    d = load_json(path)
    if d.get('format') != REVIEW_RECORD_FORMAT:
        raise SystemExit(f'{path} 不是 Derived 審查決定紀錄 ({REVIEW_RECORD_FORMAT})。')
    body = {k: v for k, v in d.items() if k != 'recordSha256'}
    if d.get('recordSha256') != _h.sha256(json.dumps(body, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest():
        raise SystemExit(f'{path} 紀錄雜湊不符 (紀錄被手動修改；請用 tools/derived_review_pack.py 產生或核准)。')
    return d


# ------------------------------------------------------------------
# Phase 5.1b：聽力題 (聽音辨義、聽音拼字) 實機語音驗收閘門 (content/derived-tts-evidence.json；格式見 docs/TTS-ACCEPTANCE.md)
# 與 tools/build_derived.mjs ttsEvidenceOk 同一定義：Howard 確認，且 iOS、Android、桌機三類實機 (real=true、mock 不算) 都 pass。
# v0.16.2：另可由 Howard 逐題豁免 (waivers，綁定 questionId＋內容雜湊)；豁免只用於授權閘門，紀錄標為「Howard 豁免 TTS 實機驗收」，不算驗收通過。
# ------------------------------------------------------------------
TTS_EVIDENCE_FORMAT = 'vocab6000-lab/derived-tts-evidence'
TTS_REQUIRED_PLATFORMS = ('ios', 'android', 'desktop')
TTS_TYPES = ('listening', 'listen-spell')


def tts_evidence_ok(rec):
    if not rec or (rec.get('howardConfirmed') or {}).get('by') not in APPROVERS:
        return False
    devs = [d for d in rec.get('devices') or [] if d and d.get('real') is True and not d.get('mock') and d.get('result') == 'pass']
    return all(any(d.get('platform') == p for d in devs) for p in TTS_REQUIRED_PLATFORMS)


def tts_verified_texts(content):
    p = Path(content) / 'derived-tts-evidence.json'
    if not p.exists():
        return set()
    d = load_json(p)
    if d.get('format') != TTS_EVIDENCE_FORMAT:
        raise SystemExit(f'{p} 格式不符 ({TTS_EVIDENCE_FORMAT})。')
    return {str(r.get('text') or '').strip().lower() for r in d.get('evidence') or [] if tts_evidence_ok(r)}


def tts_spoken_text(cix, q):
    """執行期實際播放的文字＝題目詞形 (js/quiz/derived-ref.js：formText(formId) || questionText)。"""
    f = cix['forms'].get(q.get('formId')) if cix else None
    return ((f[1].get('text') if f else None) or q.get('questionText') or '').strip()


TTS_WAIVER_KIND = 'howard-waived-tts-device-acceptance'


def tts_waivers(content):
    """Howard 豁免 TTS 實機驗收 (derived-tts-evidence.json waivers；Phase 5.1b 第二階段，v0.16.2)。
    回傳 {questionId: (sha256, spokenText)}。豁免不是驗收通過：不加入 tts_verified_texts，也不影響
    tools/build_derived.mjs 的候選題產生 (常見同形異音字 LS-HETERONYM 仍維持不出題)。
    只採計 kind＝howard-waived-tts-device-acceptance、waivedBy＝Howard、有 waivedAt 及 statementZh 的豁免；
    每題以 questionId＋題目內容雜湊綁定，內容一改即失效 (不得把豁免套用到新內容)。"""
    p = Path(content) / 'derived-tts-evidence.json'
    if not p.exists():
        return {}
    d = load_json(p)
    out = {}
    for w in d.get('waivers') or []:
        if not (w and w.get('kind') == TTS_WAIVER_KIND and w.get('waivedBy') in APPROVERS and w.get('waivedAt') and w.get('statementZh')):
            continue
        for x in w.get('questions') or []:
            if x and x.get('questionId') and x.get('sha256'):
                out[x['questionId']] = (x['sha256'], str(x.get('spokenText') or '').strip())
    return out


def tts_gate_problems(content, cix, questions):
    """授權聽力題前核對：播放文字必須有 Howard 確認的三平台實機驗收紀錄，或該題 (questionId＋目前內容雜湊＋播放文字)
    列在 Howard 豁免 TTS 實機驗收紀錄中。questions：{questionId: 題目}。回傳 [(questionId, 原因)]。"""
    ok = tts_verified_texts(content)
    waived = tts_waivers(content)
    out = []
    for qid, q in questions.items():
        if q.get('questionType') not in TTS_TYPES:
            continue
        t = tts_spoken_text(cix, q)
        if t.lower() in ok:
            continue
        w = waived.get(qid)
        if w and w[0] == question_hash(q) and w[1] == t:
            continue
        if w:
            out.append((qid, f'「{t}」的 Howard 豁免紀錄與目前題目不符 (內容雜湊或播放文字已變動，豁免失效)'))
        else:
            out.append((qid, f'「{t}」沒有 Howard 確認的 iOS／Android／桌機實機語音驗收紀錄 (mock 不算)，也不在 Howard 豁免紀錄中'))
    return out


def tts_gate_basis(content, cix, questions):
    """已通過閘門的聽力題依據：{questionId: 'device-verified' | 'howard-waived'} (報告用)。"""
    ok = tts_verified_texts(content)
    waived = tts_waivers(content)
    out = {}
    for qid, q in questions.items():
        if q.get('questionType') not in TTS_TYPES:
            continue
        t = tts_spoken_text(cix, q)
        if t.lower() in ok:
            out[qid] = 'device-verified'
        elif (w := waived.get(qid)) and w[0] == question_hash(q) and w[1] == t:
            out[qid] = 'howard-waived'
    return out


def review_record_problems(record, questions):
    """逐題授權前核對審查紀錄：三種狀態 (程式驗證、ChatGPT 審查、Howard 核准) 都成立，且審查時雜湊＝目前雜湊。
    questions：{questionId: 目前候選題}。回傳 [(questionId, 原因)]。"""
    items = {x.get('questionId'): x for x in record.get('items') or []}
    out = []
    for qid, q in questions.items():
        x = items.get(qid)
        if not x:
            out.append((qid, '不在審查紀錄中'))
            continue
        if x.get('sha256') != question_hash(q):
            out.append((qid, '審查後題目內容已改變，舊審查結果失效'))
            continue
        if x.get('schemaValidated') is not True:
            out.append((qid, '程式驗證未通過'))
        elif (x.get('aiReview') or {}).get('decision') != 'pass':
            out.append((qid, f'ChatGPT 審查結果為 {(x.get("aiReview") or {}).get("decision") or "未審查"}'))
        elif not ((x.get('howardDecision') or {}).get('decision') == 'approved' and (x.get('howardDecision') or {}).get('decidedBy') in APPROVERS):
            out.append((qid, 'Howard 尚未核准'))
    return out


_HOLDS = None


def _holds_cache():
    global _HOLDS
    if _HOLDS is None:
        _HOLDS = assessment_holds()
    return _HOLDS


def validate_questions(doc, cix, rules, issues: Issues):
    stats = {'questions': 0, 'schemaValid': False, 'status': {}, 'approved': 0, 'byType': {}}
    v = schema_validator('vocabulary-question.schema.json')
    schema_errors = sorted(v.iter_errors(doc), key=lambda e: list(e.path))
    for e in schema_errors[:200]:
        issues.err('schema', '/'.join(map(str, e.path)), e.message[:300])
    stats['schemaValid'] = not schema_errors
    if not isinstance(doc, dict) or not isinstance(doc.get('questions'), list):
        return stats
    m = QBATCH_RE.match(doc.get('batchId') or '')
    blevel = int(m.group(1)) if m else None
    seen = set()
    rule_versions = {(r.get('ruleId'), r.get('version')) for r in (rules or {}).get('rules', [])}
    # Phase 5.1 D2 (引擎 1.4.0)：rules[].pinnedVersions 是「已授權固定題」保留的舊規則版本，
    # 只有已逐題授權 (authorized 同版本、questionId 及內容雜湊相同) 的題目可以使用；新產生的候選題一律用目前版本。
    pinned_versions = {(r.get('ruleId'), v) for r in (rules or {}).get('rules', []) for v in r.get('pinnedVersions') or []}
    pinned_auth = {(a.get('ruleId'), a.get('version'), x.get('questionId'), x.get('sha256'))
                   for a in (rules or {}).get('authorized') or [] for x in a.get('questions') or []}
    for q in doc['questions']:
        stats['questions'] += 1
        qid = q.get('questionId', '')
        qt = q.get('questionType')
        stats['byType'][qt] = stats['byType'].get(qt, 0) + 1
        st = status_of(q)
        stats['status'][st] = stats['status'].get(st, 0) + 1
        if qid in seen:
            issues.err('duplicate-id', qid, 'questionId 重複。')
        seen.add(qid)
        qm = QUESTION_RE.match(qid)
        sid = q.get('senseId')
        if qm:
            if qm.group(1) != sid:
                issues.err('id-prefix', qid, 'questionId 不屬於 senseId。')
            if TYPE_CODE.get(qt) != qm.group(2):
                issues.err('type-code', qid, f'題型代碼 {qm.group(2)} 與題型 {qt} 不符。')
            if bool(qm.group(3)) != (q.get('source') == 'derived'):
                issues.err('derived-marker', qid, 'derived 題 ID 必須含 D；authored 題不可含 D。')
        if blevel and q.get('officialLevel') != blevel:
            issues.err('batch-mixed-level', qid, f'題目級別 {q.get("officialLevel")} 與批次 L{blevel} 不同。')
        es = cix['senses'].get(sid)
        if not es:
            issues.err('sense-missing', qid, f'senseId {sid} 不在教材中。')
            continue
        e, s = es
        if e['entryId'] != q.get('entryId'):
            issues.err('ref-mismatch', qid, 'entryId 與 senseId 不一致。')
        if s.get('formId') != q.get('formId'):
            issues.err('ref-mismatch', qid, f'formId 應為字義所屬詞形 {s.get("formId")}。')
        if e.get('level') != q.get('officialLevel'):
            issues.err('ref-mismatch', qid, 'officialLevel 與詞條級別不一致。')
        rv = (q.get('ruleId'), q.get('ruleVersion'))
        if q.get('source') == 'derived' and rv not in rule_versions:
            if rv not in pinned_versions:
                issues.err('rule-unknown', qid, f'組題規則 {q.get("ruleId")} {q.get("ruleVersion")} 不在 content/quiz-rules.json。')
            elif (rv[0], rv[1], qid, question_hash(q)) not in pinned_auth:
                issues.err('rule-pinned-unauthorized', qid, f'組題規則 {rv[0]} {rv[1]} 是固定題保留版本 (pinnedVersions)，'
                           '只有已逐題授權且內容雜湊相同的題目可以使用；新候選題必須用目前規則版本。')
        if q.get('source') == 'derived':
            hs = [x for x in question_senses(q) if x in _holds_cache()]
            if hs:
                issues.err('assessment-hold-derived', qid, f'Derived 題目涉及正式暫不出題字義 {hs} (G0-1)，不可列為候選題或授權。')
            hd = [x for x in option_senses(q) if x in _holds_cache()]
            if hd:
                issues.err('assessment-hold-distractor', qid, f'Derived 題目以正式暫不出題字義 {hd} 當作誘答 (G0-1)。')
        opts = q.get('options') or []
        texts = [o.get('text') for o in opts]
        ca = q.get('correctAnswer')
        acc = q.get('acceptedAnswers') or []
        if ca not in acc:
            issues.err('answer-not-accepted', qid, 'correctAnswer 必須在 acceptedAnswers 中。')
        if qt in CHOICE_TYPES:
            if len(set(texts)) != len(texts):
                issues.err('option-duplicate', qid, '選項重複。')
            if ca not in texts:
                issues.err('answer-not-in-options', qid, 'correctAnswer 不在選項中。')
            key = q.get('correctOptionKey')
            if key and next((o.get('text') for o in opts if o.get('key') == key), None) != ca:
                issues.err('option-key', qid, 'correctOptionKey 對應的選項不是 correctAnswer。')
            gid = s.get('senseGroupId')
            syn = {w.get('word', '').lower() for w in s.get('synonyms') or []}
            for o in opts:
                if o.get('text') == ca:
                    continue
                osid = o.get('senseId')
                if osid and osid in cix['senses']:
                    oe, os_ = cix['senses'][osid]
                    if gid and os_.get('senseGroupId') == gid:
                        issues.err('distractor-same-group', qid, f'誘答 {osid} 與正解同義群，不可互為誘答。')
                if (o.get('text') or '').lower() in syn:
                    if qt in SENTENCE_CONTEXT_TYPES:
                        issues.warn('distractor-synonym', qid, f'誘答 {o.get("text")!r} 是正解的同義字，請確認語境能唯一判定。')
                    else:
                        issues.err('distractor-synonym', qid, f'誘答 {o.get("text")!r} 是正解的同義字，缺乏辨識語境時不可作為誘答。')
                if q.get('source') != 'derived' and not o.get('rationaleZh'):
                    issues.warn('rationale-missing', qid, f'誘答 {o.get("text")!r} 缺少 rationaleZh。')
        if qt in TYPED_TYPES or qt == 'listen-spell':
            h = q.get('hint') or {}
            for a in acc:
                if h.get('firstLetter') and not a.lower().startswith(h['firstLetter'].lower()):
                    issues.err('hint-conflict', qid, f'可接受答案 {a!r} 與首字母提示不符。')
                if h.get('letterCount') and len(re.sub(r'[^A-Za-z]', '', a)) != h['letterCount']:
                    issues.err('hint-conflict', qid, f'可接受答案 {a!r} 與字母數提示不符。')
            for av in q.get('answerVariants') or []:
                if av.get('accepted') and av.get('text') not in acc:
                    issues.err('variant-not-accepted', qid, f'answerVariants 標示接受 {av.get("text")!r}，但不在 acceptedAnswers。')
                if not av.get('accepted') and av.get('text') in acc:
                    issues.err('variant-conflict', qid, f'answerVariants 標示不接受 {av.get("text")!r}，卻列在 acceptedAnswers。')
            gid = s.get('senseGroupId')
            if gid:
                sib_forms = set(_scale_index(cix)['group_forms'].get(gid, ()))
                sib_forms.discard((ca or '').lower())
                hits = [w for w in sib_forms if w in {a.lower() for a in acc}]
                if hits:
                    issues.warn('group-form-accepted', qid, f'acceptedAnswers 含同義群其他詞形 {hits}，須確認提示及審查決定。')
                if qt in ('spelling', 'listen-spell') and not (q.get('hint') or {}).get('letterCount'):
                    issues.err('hint-required', qid, '同義群有多個詞形的拼字題必須提供字母數提示。')
        if qt == 'listen-spell':
            # 同音異義字：同拼音不同拼字的已知詞形 (依教材音標比對)
            fobj = cix['forms'].get(q.get('formId'), (None, {}))[1]
            ipas = {p.get('ipa') for p in fobj.get('pronunciations') or []}
            by_ipa = _scale_index(cix)['ipa_forms']
            hits = sorted({i for ip in ipas for i in by_ipa.get(ip, ())})
            forms_list = _scale_index(cix)['forms_list']
            me = (fobj.get('text') or '').lower()
            # 拼字相同的詞形 (例如兩個官方詞條都有 backward) 不是同音異義字，聽音拼字的答案相同
            homo = [forms_list[i].get('text') for i in hits if forms_list[i] is not fobj and (forms_list[i].get('text') or '').lower() != me]
            if homo and not (q.get('hint') or {}).get('disambiguationZh'):
                issues.err('homophone-hint', qid, f'同音異義 ({", ".join(homo)})，聽音拼字題必須提供 hint.disambiguationZh。')
        if qt in ('cloze-choice', 'cloze-typing', 'preposition', 'gsat-mock'):
            stem = q.get('questionText', '')
            if ca and qt != 'preposition' and find_target(stem.replace('_____', ' '), ca):
                issues.err('answer-leak', qid, '正確答案出現在題幹其他位置。')
        if q.get('highlight') and not find_target(q.get('questionText', ''), q['highlight'].get('text', ''), int(q['highlight'].get('occurrence') or 1)):
            issues.err('highlight-missing', qid, 'highlight 不在題幹中。')
        if qt == 'pos-choice':
            t = pos_token(s.get('pos'))
            group = 'v' if t in POS_TOKENS_VERB else t
            if group not in ('n', 'v', 'adj', 'adv'):
                issues.err('pos-choice-not-applicable', qid, f'詞性 {s.get("pos")} 不適用詞性辨識題 (只出名詞、動詞、形容詞、副詞)。')
        if qt == 'gsat-mock':
            wc = word_count(q.get('questionText', ''))
            lo, hi = GSAT_MOCK_WORDS
            if not (lo <= wc <= hi):
                issues.err('gsat-mock-length', qid, f'學測詞彙模擬題題幹應為 {lo}～{hi} 字，目前 {wc} 字。')
            ps = {o.get('partOfSpeech') for o in opts}
            if len(ps) != 1:
                issues.err('gsat-mock-pos', qid, f'四個選項詞性必須一致，目前 {sorted(map(str, ps))}。')
        if qt == 'matching':
            pairs = q.get('pairs') or []
            sids = [p.get('senseId') for p in pairs]
            if len(set(sids)) != len(sids):
                issues.err('matching-duplicate', qid, '配對題字義重複。')
            if len({p.get('zh') for p in pairs}) != len(pairs) or len({p.get('en', '').lower() for p in pairs}) != len(pairs):
                issues.err('matching-ambiguous', qid, '配對題英文或中文重複，無法唯一配對。')
            groups = [cix['senses'][x][1].get('senseGroupId') for x in sids if x in cix['senses']]
            groups = [g for g in groups if g]
            if len(set(groups)) != len(groups):
                issues.err('matching-same-group', qid, '同義群字義不可出現在同一題配對。')
            for p in pairs:
                ps = cix['senses'].get(p.get('senseId'))
                if not ps or ps[1].get('formId') != p.get('formId') or ps[0]['entryId'] != p.get('entryId'):
                    issues.err('matching-ref', qid, f'配對 {p.get("senseId")} 的 entryId/formId 不一致或不存在。')
        # 相依教材修訂
        for d in q.get('dependsOn') or []:
            cur = current_revision(cix, d.get('id'))
            if cur is None:
                issues.err('dependency-missing', qid, f'dependsOn {d.get("id")} 不存在。')
            elif cur != d.get('revision'):
                issues.err('dependency-stale', qid, f'{d.get("id")} 已修訂 (目前 r{cur}，題目依據 r{d.get("revision")})，須重新驗證。')
        if not q.get('dependsOn'):
            issues.warn('dependency-missing', qid, '缺少 dependsOn，教材修訂後無法自動標示需重驗。')
        # 核准
        if is_approved(q):
            stats['approved'] += 1
            if not is_approved(s) or not is_approved(e):
                issues.err('approved-question-content-not-approved', qid, '題目已核准，但所引用的字義或詞條尚未核准 (先核准教材，再開放題庫)。')
        elif st == 'approved':
            issues.err('approved-without-approver', qid, 'approved 必須由核准者寫入 approvedBy 及 approvedAt。')
    authored_quality_checks(doc, issues)
    return stats


# 共同命題品質規範 (docs/AUTHORED-QUESTION-QUALITY.md)：只發警告，不擋匯入
_AN_EXCEPT = ('hour', 'honest', 'honor', 'honour', 'heir', 'herb')
_A_EXCEPT = ('uni', 'use', 'usu', 'uti', 'ute', 'uto', 'ura', 'ure', 'euro', 'eul', 'one', 'once', 'ewe')


def _wants_an(word):
    w = (word or '').strip().lower()
    if not w:
        return None
    if w.startswith(_AN_EXCEPT):
        return True
    if w.startswith(_A_EXCEPT):
        return False
    return w[0] in 'aeiou'


def authored_quality_checks(doc, issues: Issues):
    rat_count = {}
    for q in doc.get('questions') or []:
        if q.get('source') not in ('authored', 'revised'):
            continue
        qid = q.get('questionId', '')
        qt = q.get('questionType')
        opts = q.get('options') or []
        stem = q.get('questionText') or ''
        ck = q.get('correctOptionKey')
        if '_____' in stem and opts:
            m = re.search(r'(?<![A-Za-z])(a|an)\s+_____', stem, re.I)
            if m:
                want = m.group(1).lower() == 'an'
                bad = [o.get('text') for o in opts if _wants_an(o.get('text')) not in (None, want)]
                if bad:
                    issues.warn('quality-article', qid, f'空格前為 {m.group(1)}，選項 {"、".join(bad)} 與冠詞發音不符 (可直接刪去或洩題)。')
            if stem.lstrip().startswith('_____'):
                caps = {(o.get('text') or ' ')[:1].isupper() for o in opts}
                if len(caps) > 1:
                    issues.warn('quality-initial-case', qid, '空格在句首，但選項首字大小寫不一致。')
        if qt in ('polysemy', 'rare-sense'):
            cor = next((o.get('text') or '' for o in opts if o.get('key') == ck), '')
            parts = [x.strip() for x in cor.split('；') if x.strip()]
            if len(parts) > 1:
                for o in opts:
                    if o.get('key') != ck and (o.get('text') or '').strip() in parts:
                        issues.warn('quality-option-overlap', qid, f'誘答「{o.get("text")}」是正解「{cor}」的一部分。')
        for o in opts:
            r = (o.get('rationaleZh') or '').strip()
            if r and o.get('key') != ck:
                rat_count.setdefault(r, []).append(qid)
    for r, ids in rat_count.items():
        if len(ids) >= 5:
            issues.warn('quality-rationale-template', ids[0], f'誘答解析「{r[:40]}」在本批出現 {len(ids)} 次，疑為模板：{"、".join(ids[:5])}…')


# =============================== 報告 ===============================
def write_report(path_md, path_csv, title, stats, issues: Issues, extra_lines=()):
    import csv
    lines = [f'# {title}', '', f'規格版本：{SPEC_VERSION}', '']
    lines += ['## 狀態', '', '| 項目 | 結果 |', '|---|---|']
    lines += [f'| Schema 驗證 | {"通過" if stats.get("schemaValid") else "未通過"} |']
    for k, v in stats.items():
        if k in ('schemaValid',):
            continue
        lines.append(f'| {k} | {json.dumps(v, ensure_ascii=False) if isinstance(v, dict) else v} |')
    lines += ['', f'錯誤 {len(issues.errors)} 筆、警告 {len(issues.warnings)} 筆。錯誤整批退回；警告可匯入但列入審查。', '']
    lines += list(extra_lines)
    if issues.items:
        lines += ['## 明細', '', '| 等級 | 代碼 | ID | 說明 |', '|---|---|---|---|']
        for i in issues.items[:2000]:
            lines.append(f'| {"錯誤" if i["severity"] == "error" else "警告"} | {i["code"]} | {i["id"]} | {i["message"].replace("|", "/")} |')
    Path(path_md).write_text('\n'.join(lines) + '\n', encoding='utf-8')
    with open(path_csv, 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f)
        w.writerow(['severity', 'code', 'id', 'field', 'message'])
        for i in issues.items:
            w.writerow([i['severity'], i['code'], i['id'], i['field'], i['message']])


def load_runtime_quiz(data_dir):
    """Phase 3.1：讀取執行期題庫並還原成完整題目 ({相對路徑: [題目]})；derived-ref 引用式由 tools/dump_runtime.mjs 重建。"""
    import subprocess as _sp
    r = _sp.run(['node', str(ROOT / 'tools' / 'dump_runtime.mjs'), str(data_dir)], capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


def runtime_questions(data_dir):
    return [q for qs in load_runtime_quiz(data_dir).values() for q in qs]


def question_hash(q):
    """題目內容雜湊 (逐題授權用)：題目任何欄位 (含 dependsOn 修訂號) 改變，雜湊就不同，舊授權失效。"""
    import hashlib as _h
    return _h.sha256(json.dumps(q, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()


def revert_unauthorized_pinned(content_dir, audit_path=None):
    """測試 fixture 用 (Phase 5.1 D2)：暫存 content 副本撤銷授權後，把不再有授權的固定題 (規則版本在 pinnedVersions) 換成目前規則產生的內容，
    結果與撤銷授權後執行 node tools/build_derived.mjs 相同 (固定題稽核 content/review/phase5-1-d2/D2_PINNED_AUDIT.json 記錄目前規則的組題結果；
    tests/phase5/test_phase51_d2.py 核對該稽核與引擎一致)。只改暫存副本，回傳換掉／移除的題數。"""
    content_dir = Path(content_dir)
    rules = load_json(content_dir / 'quiz-rules.json')
    pinned_vers = {r['ruleId']: set(r.get('pinnedVersions') or []) for r in rules['rules']}
    cur = {r['ruleId']: r['version'] for r in rules['rules']}
    auth = {x['questionId']: x['sha256'] for a in rules.get('authorized') or [] for x in a.get('questions') or []}
    audit = {x['questionId']: x for x in load_json(audit_path or (content_dir / 'review' / 'phase5-1-d2' / 'D2_PINNED_AUDIT.json'))['pinned']}
    n = 0
    for p in sorted((content_dir / 'derived').glob('L*/*.json')):
        doc = load_json(p)
        out, changed = [], False
        for q in doc.get('questions') or []:
            rid, ver, qid = q.get('ruleId'), q.get('ruleVersion'), q['questionId']
            if ver != cur.get(rid) and ver in pinned_vers.get(rid, set()) and auth.get(qid) != question_hash(q):
                a = audit[qid]
                changed, n = True, n + 1
                if a.get('currentRuleSkip'):
                    continue
                q = a['currentRuleContent'] if a.get('currentRuleContent') else dict(q, ruleVersion=a['currentRuleVersion'])
            out.append(q)
        if changed:
            doc['questions'] = out
            p.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    return n
