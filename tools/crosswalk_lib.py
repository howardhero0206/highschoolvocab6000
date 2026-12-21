"""歷屆學測對照 (GSAT 111～115 crosswalk) 共用模組

對照檔：content/crosswalk/gsat-111-115.json (tools/gsat_crosswalk.py generate 產生，逐位元組可重現)
出處覆核：content/crosswalk/GSAT_SOURCE_REVIEW.json (逐筆校正 GSAT 快照的出處欄位：原值、新值、證據、理由；generate 時套用)
Howard 決定：content/crosswalk/HOWARD_GSAT_CROSSWALK_OVERRIDES.json (抽查剔除)
字義審查：content/crosswalk/GSAT_SENSE_REVIEW.json (G2 ChatGPT 逐筆判定＋定向複核＋Howard 決定；tools/gsat_crosswalk.py import-senses 匯入，generate 時套用)
核准紀錄：content/crosswalk/HOWARD_GSAT_CROSSWALK_APPROVAL.json (tools/gsat_crosswalk.py approve，依 Howard 指示寫入)
歷史紀錄：content/crosswalk/history/ (已失效的核准及抽查結果，只供追溯與承接驗證)
執行期：data/gsat/crosswalk.json (tools/build_data.py 輸出；只有 Howard 核准、且雜湊一致的層級才會輸出)

三層對照 (規則 1.2.0；Howard 2026-12-19 決定方案 A 及 X-2～X-7，2026-12-21 授權 G1 修正及 G3 字義層)：
  headword ＝ GSAT 詞頭正規化後與官方 forms 完全相同 (不做詞形還原)
  pos      ＝ 再加上原題義詞性與「命中詞形」所屬的本站已核准字義詞性有交集 (vt／vi 歸為 v；分詞 pp 不算動詞)
  sense    ＝ 詞性層的每個對照再經 ChatGPT 逐筆判定 (G2) 及 Howard 決定：review＝match (sense＝考題用的本站字義，必須是候選之一)
             或 no-match (本站未收錄考題用的字義)；只有詞頭相符的對照不判定字義。整份經 Howard 抽查核准後才輸出。
- 「出現」只計實際印在試卷上的題幹、文章與選項 (選項含誘答)；填充題參考答案不算出現 (answer-key，保留紀錄供追溯)。
- 只以原題義 (GSAT senseId 結尾 -O) 判定；延伸義、補充義不算。學生端只標示來源 (選項／題幹及文章)，不標正答。
- 片語、句型、慣用語、連字號字、縮約形式、6,000 以外的單字、詞形不同的字 (concerned→concern、sprang→spring) 都不納入，記錄在 excluded。
- 有疑義、待 Howard 決定的出處標 pending (不能核准上線，直到 Howard 決定)。
- 只引用 GSAT 的 ID、年度、大題及題號位置；不複製 GSAT 的中文字義或例句。
本模組只做轉換與驗證，不產生任何英文教材或題目內容。
"""
from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CROSSWALK_ID = 'gsat-111-115'
CROSSWALK_PATH = ROOT / 'content' / 'crosswalk' / 'gsat-111-115.json'
APPROVAL_NAME = 'HOWARD_GSAT_CROSSWALK_APPROVAL.json'
OVERRIDES_NAME = 'HOWARD_GSAT_CROSSWALK_OVERRIDES.json'   # Howard 抽查決定：個別出處不對照到某詞條 (例同形異義的詞頭)
REVIEW_NAME = 'GSAT_SOURCE_REVIEW.json'                   # 出處覆核：逐筆校正 GSAT 快照的出處欄位
HISTORY_DIR = 'history'
RUNTIME_REL = 'gsat/crosswalk.json'
SENSE_REVIEW_NAME = 'GSAT_SENSE_REVIEW.json'             # 字義層審查 (G2 判定＋定向複核＋Howard 決定)
FORMAT_VERSION = 3                      # 3＝詞性層對照加上字義判定 (review、sense)
RULES_VERSION = '1.2.0'
HASH_VERSION = 3                        # 核准雜湊版本：3＝再涵蓋字義判定 (2＝2026-12-21 G1 版、1＝2026-12-19 舊版，只供歷史驗證)
RUNTIME_VERSION = 3                     # 3＝出處列多一欄考題字義 (senseId／- 本站未收錄／空白 未判定)
APPROVERS = {'Howard Chang'}
LINK_LEVELS = ('headword', 'pos')       # 對照的層級 (link.level)
LAYERS = ('headword', 'pos', 'sense')   # 可核准的層級：有字義審查的對照檔三層一起核准
SENSE_JUDGMENTS = ('match', 'no-match', 'pos-wrong')     # pos-wrong 須先由 Howard 決定移出詞性層，不能留在對照中
SENSE_SOURCES = ('chatgpt-g2', 'chatgpt-rereview', 'howard')
LINK_REVIEW_KEYS = ('review', 'sense')
YEARS = (111, 112, 113, 114, 115)
GSAT_REPOSITORY = 'howardhero0206/gsatvocabulary'
PARTS = [('vocab', '詞彙題'), ('cloze', '綜合測驗'), ('wordbank', '文意選填'), ('structure', '篇章結構'), ('reading', '閱讀測驗'), ('mixed', '混合題')]
ORIGINS = [('options', '選項'), ('passage', '題幹及文章')]
PART_CODES = [p for p, _ in PARTS]
ORIGIN_CODES = [o for o, _ in ORIGINS]
# 111 學年度起學測英文考科的題號範圍 (位置欄位驗證用)
PART_QUESTIONS = {'vocab': (1, 10), 'cloze': (11, 20), 'wordbank': (21, 30), 'structure': (31, 34), 'reading': (35, 46), 'mixed': (47, 50)}
SCOPES = ['題組', '引言', '題幹', '題幹及填空']   # 位置的範圍標示只允許這些值 (學生端顯示用，不含原文)
WHERE_KEYS = ('q', 'opt', 'para', 'passage', 'scope')
OPT_RE = re.compile(r'^([A-L])(?:～([A-L]))?$')
PASSAGE_RE = re.compile(r'^[A-F]$')
EXCLUDE_REASONS = {
    'phrase': '片語、句型或慣用語 (不在官方 6,000 詞條)',
    'hyphenated': '連字號字 (例 war-torn；不在官方 6,000 詞條)',
    'contraction': "縮約形式 (例 don't；不在官方 6,000 詞條)",
    'inflection': '只有詞形不同 (例 concerned→concern、sprang→spring)，依 X-5 不納入',
    'not-official': '不在官方 6,000 詞條 (含衍生字)',
    'answer-key': '填充題參考答案，未印在試卷上 (不算出現；原始紀錄保留供追溯)',
    'howard-excluded': 'Howard 抽查決定不對照 (例同形異義：拼字相同但不是同一個字)',
}
REVIEW_FIELDS = ('occurrence', 'pos', 'where', 'origin', 'hold')
REVIEW_STATUS = ('applied', 'pending-howard')
# hold：pending-howard＝待 Howard 決定 (標示 pending，不能核准)；applied＝Howard 已決定 (to 記決定，須 decidedBy/decidedAt/decisionZh)
HOLD_DECISIONS = ('keep-headword', 'howard-excluded')
NO_HIT_REASONS = ('phrase', 'contraction', 'hyphenated', 'inflection', 'not-official')    # 正規化詞頭沒有命中本站詞條才會有的原因
GSAT_RECORD_RE = re.compile(r'^R1\d{2}-\d{4}$')
GSAT_SENSE_RE = re.compile(r'^R1\d{2}-\d{4}-(O|X\d+)$')
ENTRY_RE = re.compile(r'^CEEC108-L([1-6])-(\d{4})$')
SENSE_RE = re.compile(r'^(CEEC108-L[1-6]-\d{4})-S(\d{3})$')
FORM_RE = re.compile(r'-F(\d+)$')
# 不規則動詞的過去式／過去分詞 → 原形 (只用來辨認排除原因「詞形不同」，不會因此建立對照)
IRREGULAR = {
    'arose': 'arise', 'arisen': 'arise', 'awoke': 'awake', 'awoken': 'awake', 'bore': 'bear', 'borne': 'bear', 'beat': 'beat', 'beaten': 'beat',
    'became': 'become', 'began': 'begin', 'begun': 'begin', 'bent': 'bend', 'bet': 'bet', 'bit': 'bite', 'bitten': 'bite', 'bled': 'bleed',
    'blew': 'blow', 'blown': 'blow', 'broke': 'break', 'broken': 'break', 'bred': 'breed', 'brought': 'bring', 'built': 'build', 'burnt': 'burn',
    'burst': 'burst', 'bought': 'buy', 'caught': 'catch', 'chose': 'choose', 'chosen': 'choose', 'clung': 'cling', 'came': 'come', 'crept': 'creep',
    'dealt': 'deal', 'dug': 'dig', 'did': 'do', 'done': 'do', 'drew': 'draw', 'drawn': 'draw', 'dreamt': 'dream', 'drank': 'drink', 'drunk': 'drink',
    'drove': 'drive', 'driven': 'drive', 'ate': 'eat', 'eaten': 'eat', 'fell': 'fall', 'fallen': 'fall', 'fed': 'feed', 'felt': 'feel', 'fought': 'fight',
    'found': 'find', 'fled': 'flee', 'flung': 'fling', 'flew': 'fly', 'flown': 'fly', 'forbade': 'forbid', 'forbidden': 'forbid', 'forgot': 'forget',
    'forgotten': 'forget', 'forgave': 'forgive', 'forgiven': 'forgive', 'froze': 'freeze', 'frozen': 'freeze', 'got': 'get', 'gotten': 'get',
    'gave': 'give', 'given': 'give', 'went': 'go', 'gone': 'go', 'ground': 'grind', 'grew': 'grow', 'grown': 'grow', 'hung': 'hang', 'had': 'have',
    'heard': 'hear', 'hid': 'hide', 'hidden': 'hide', 'held': 'hold', 'kept': 'keep', 'knelt': 'kneel', 'knew': 'know', 'known': 'know', 'laid': 'lay',
    'led': 'lead', 'leapt': 'leap', 'left': 'leave', 'lent': 'lend', 'lay': 'lie', 'lain': 'lie', 'lit': 'light', 'lost': 'lose', 'made': 'make',
    'meant': 'mean', 'met': 'meet', 'mistook': 'mistake', 'mistaken': 'mistake', 'paid': 'pay', 'rode': 'ride', 'ridden': 'ride', 'rang': 'ring',
    'rung': 'ring', 'rose': 'rise', 'risen': 'rise', 'ran': 'run', 'said': 'say', 'saw': 'see', 'seen': 'see', 'sought': 'seek', 'sold': 'sell',
    'sent': 'send', 'shook': 'shake', 'shaken': 'shake', 'shone': 'shine', 'shot': 'shoot', 'shrank': 'shrink', 'shrunk': 'shrink', 'sang': 'sing',
    'sung': 'sing', 'sank': 'sink', 'sunk': 'sink', 'slept': 'sleep', 'slid': 'slide', 'slung': 'sling', 'spoke': 'speak', 'spoken': 'speak',
    'sped': 'speed', 'spent': 'spend', 'spun': 'spin', 'spat': 'spit', 'sprang': 'spring', 'sprung': 'spring', 'stood': 'stand', 'stole': 'steal',
    'stolen': 'steal', 'stuck': 'stick', 'stung': 'sting', 'stank': 'stink', 'strode': 'stride', 'struck': 'strike', 'stricken': 'strike',
    'strove': 'strive', 'striven': 'strive', 'swore': 'swear', 'sworn': 'swear', 'swept': 'sweep', 'swelled': 'swell', 'swollen': 'swell',
    'swam': 'swim', 'swum': 'swim', 'swung': 'swing', 'took': 'take', 'taken': 'take', 'taught': 'teach', 'tore': 'tear', 'torn': 'tear',
    'told': 'tell', 'thought': 'think', 'threw': 'throw', 'thrown': 'throw', 'trod': 'tread', 'trodden': 'tread', 'understood': 'understand',
    'undertook': 'undertake', 'undertaken': 'undertake', 'upheld': 'uphold', 'woke': 'wake', 'woken': 'wake', 'wore': 'wear', 'worn': 'wear',
    'wove': 'weave', 'woven': 'weave', 'wept': 'weep', 'won': 'win', 'wound': 'wind', 'withdrew': 'withdraw', 'withdrawn': 'withdraw',
    'withheld': 'withhold', 'withstood': 'withstand', 'wrung': 'wring', 'wrote': 'write', 'written': 'write',
}


def norm(s):
    s = unicodedata.normalize('NFKC', str(s or '')).lower().strip()
    s = s.replace('\u2019', "'").replace('\u2018', "'").replace('\u2013', '-').replace('\u2014', '-')
    return re.sub(r'\s+', ' ', s)


VERB = {'v', 'vt', 'vi', 'linking-v', 'aux'}    # pp (分詞) 不算動詞：分詞形容詞要另行判定 (G1-05)


def pos_group(p):
    p = norm(p).rstrip('.')
    if p in VERB:
        return 'v'
    if p in ('art', 'det'):
        return 'det'
    if p in ('phr', 'idiom', 'pattern'):
        return 'phr'
    if p in ('interj', 'int'):
        return 'interj'
    if p == 'a':
        return 'adj'
    if p in ('p.p', 'pp', 'p-p'):
        return 'pp'
    return p


def pos_groups(raw):
    toks = raw if isinstance(raw, list) else re.findall(r'[a-zA-Z\-]+', str(raw or ''))
    return sorted({pos_group(t) for t in toks if t})


def canonical_json(o):
    return json.dumps(o, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def file_sha256(p):
    return sha256(Path(p).read_bytes())


def dumps_file(o):
    """對照檔的固定排版 (records 一筆一行，方便 diff)。"""
    head = {k: v for k, v in o.items() if k not in ('records', 'excluded')}
    lines = ['{']
    items = list(head.items())
    for k, v in items:
        lines.append(f'  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)},')
    for key in ('records', 'excluded'):
        rows = o.get(key) or []
        lines.append(f'  {json.dumps(key)}: [')
        for i, r in enumerate(rows):
            lines.append('    ' + json.dumps(r, ensure_ascii=False, sort_keys=False) + (',' if i < len(rows) - 1 else ''))
        lines.append('  ]' + (',' if key == 'records' else ''))
    lines.append('}')
    return ('\n'.join(lines) + '\n').encode('utf-8')


# ---------------- 題號位置 (顯示用，只用 GSAT 的結構化欄位) ----------------
def _rng(r):
    if not r:
        return ''
    a, b = r[0], r[-1]
    return f'第 {a} 題' if a == b else f'第 {a}～{b} 題'


def where_of(sp):
    """GSAT srcParsed → 精簡位置 {q:[a,b], opt:'A', para:n, scope:'題組', passage:'D'} (不含原文)。"""
    out = {}
    q = sp.get('questionRange') or ([sp['question'], sp['question']] if sp.get('question') else None)
    if q:
        out['q'] = [int(q[0]), int(q[-1])]
    opts = sp.get('options') or []
    if opts:
        out['opt'] = opts[0] if len(opts) == 1 else f'{opts[0]}～{opts[-1]}'
    if sp.get('paragraph'):
        out['para'] = int(sp['paragraph'])
    if sp.get('passagePart'):
        out['passage'] = str(sp['passagePart'])
    if sp.get('scope'):
        out['scope'] = str(sp['scope'])
    return out


def where_text(w):
    """位置 → 顯示文字，例「第 8 題 (選項 B)」「第 35～38 題・第 3 段」。(js/data.js whereText 與此相同)"""
    bits = [_rng(w.get('q'))] if w.get('q') else []
    if w.get('opt'):
        bits[-1:] = [(bits[-1] if bits else '') + f" (選項 {w['opt']})"]
    if w.get('para'):
        bits.append(f"第 {w['para']} 段")
    if w.get('passage'):
        bits.append(f"{w['passage']} 篇")
    if w.get('scope'):
        bits.append(w['scope'])
    return '・'.join(b.strip() for b in bits if b and b.strip())


def where_problems(part, origin, w):
    """位置欄位驗證 (G1-11)：只允許結構化欄位、題號順序及大題範圍、選項／段落／篇別／範圍的允許值。"""
    probs = []
    if not isinstance(w, dict):
        return ['位置欄位格式錯誤']
    extra = sorted(set(w) - set(WHERE_KEYS))
    if extra:
        probs.append(f'位置含不允許的欄位 {extra}')
    q = w.get('q')
    if not (isinstance(q, list) and len(q) == 2 and all(type(x) is int for x in q)):
        probs.append('位置缺少題號或題號格式錯誤')
    else:
        lo, hi = PART_QUESTIONS.get(part, (0, -1))
        if q[0] > q[1]:
            probs.append(f'題號順序錯誤 {q}')
        if not (lo <= q[0] and q[1] <= hi):
            probs.append(f'題號 {q} 不在{dict(PARTS).get(part, part)}範圍 {lo}～{hi}')
    if 'opt' in w:
        m = OPT_RE.match(str(w['opt']))
        if not m or (m.group(2) and m.group(2) <= m.group(1)):
            probs.append(f'選項代號錯誤 {w["opt"]!r}')
    if 'para' in w and not (type(w['para']) is int and 1 <= w['para'] <= 9):
        probs.append(f'段落錯誤 {w["para"]!r}')
    if 'passage' in w and not PASSAGE_RE.match(str(w['passage'])):
        probs.append(f'篇別錯誤 {w["passage"]!r}')
    if 'scope' in w and w['scope'] not in SCOPES:
        probs.append(f'範圍標示 {w["scope"]!r} 不是允許值 {SCOPES}')
    if origin == 'options' and 'opt' not in w:
        probs.append('來源為選項，位置須標明選項代號')
    if origin == 'passage' and 'opt' in w:
        probs.append('來源為題幹及文章，位置不應有選項代號')
    return probs


# ---------------- 本站資料 ----------------
def _form_no(form_id):
    m = FORM_RE.search(str(form_id or ''))
    return int(m.group(1)) if m else None


def _target_entry(eid, headword, level, official_pos, official_forms, forms, senses):
    """forms：[(詞形號, 文字)]；senses：{senseId: (詞性, 詞形號)}。
    formOf：正規化文字 → 該文字所屬的已核准詞形號 (官方 searchForms 若沒有對應的已核准詞形，只能比對詞頭，不能比對詞性)。"""
    form_of = {}
    for fn, text in forms:
        if text:
            form_of.setdefault(norm(text), set()).add(fn)
    return {'entryId': eid, 'headword': headword, 'level': level, 'officialPos': official_pos,
            'forms': list(official_forms or []) + [t for _, t in forms if t],
            'formOf': {k: sorted(v) for k, v in form_of.items()},
            'senses': {sid: p for sid, (p, _fn) in senses.items()},
            'senseForm': {sid: fn for sid, (_p, fn) in senses.items()}}


def load_target(data_dir):
    """讀取 data/official.json 及各級摘要 (只含已核准字義) → {entryId: {...}}。"""
    data_dir = Path(data_dir)
    off = json.loads((data_dir / 'official.json').read_text(encoding='utf-8'))
    F = off['fields']
    base = {}
    for r in off['entries']:
        e = dict(zip(F, r))
        base[e['entryId']] = (e['headword'], e['level'], e['pos'], list(e.get('forms') or []), [], {})
    for n in range(1, 7):
        p = data_dir / 'levels' / f'L{n}' / 'summary.json'
        if not p.exists():
            continue
        S = json.loads(p.read_text(encoding='utf-8'))
        if S.get('formatVersion') == 2:
            for no, _complete, forms, senses in S['entries']:
                eid = f'CEEC108-L{n}-{str(no).zfill(4)}'
                base[eid][4].extend((f[0], f[1]) for f in forms)
                for sn, fn, pos, _mz, *_ in senses:
                    base[eid][5][f'{eid}-S{str(sn).zfill(3)}'] = (pos, fn)
        else:
            for se in S.get('entries') or []:
                eid = se['entryId']
                base[eid][4].extend((_form_no(f.get('formId')), f.get('text')) for f in se.get('forms') or [])
                for s in se.get('senses') or []:
                    base[eid][5][s['senseId']] = (s.get('pos'), _form_no(s.get('formId')))
    return {eid: _target_entry(eid, *v) for eid, v in base.items()}


def target_from_build(official_entries, approved):
    """build_data.py 用：官方詞條＋本次建置的核准詞形及字義
    approved = {entryId: {'forms': [(formId, 文字)], 'senses': {senseId: (pos, formId)}}} (與 load_target 相同的詞形範圍)。"""
    ents = {}
    for e in official_entries:
        a = approved.get(e['entryId']) or {}
        forms = [(_form_no(fid), t) for fid, t in a.get('forms') or []]
        senses = {sid: (p, _form_no(fid)) for sid, (p, fid) in (a.get('senses') or {}).items()}
        ents[e['entryId']] = _target_entry(e['entryId'], e['officialHeadword'], e['level'], e['officialPos'], e.get('searchForms'), forms, senses)
    return ents


# ---------------- 詞頭判定 (G1-10：generate、verify、build 共用同一套) ----------------
def gsat_key(headword):
    """GSAT 詞頭的唯一比對鍵：GSAT headword 正規化 (NFKC、小寫、彎引號及破折號、空白)。
    依 X-5 既定規則，不使用 GSAT 的 key／variants，也不做詞形還原；key／variants 只有命中時不對照。"""
    return norm(headword)


def entry_keys(e):
    """本站詞條可被比對的文字：官方詞頭＋官方 forms＋已核准詞形 (正規化)。"""
    return {norm(e['headword']), *(norm(f) for f in e['forms'] if f)}


def key_index(ents):
    idx = {}
    for eid, e in ents.items():
        for k in entry_keys(e):
            if k:
                idx.setdefault(k, set()).add(eid)
    return idx


def inflection_hits(idx, hk):
    """只用來判斷排除原因 (詞形不同)，不對照。"""
    out = set()
    for c in _inflection_bases(hk) if hk else ():
        out |= idx.get(c, set())
    return out


def plan_links(ents, idx, hk, gpos):
    """同一個正規化 GSAT 詞頭 → (命中詞條, Howard 決定之前的對照)。有詞性相符字義的詞條為 pos 層 (只留這些)，否則全部為 headword 層。"""
    hits = sorted(idx.get(hk) or ())
    matched = {}
    for eid in hits:
        sids = form_scoped_senses(ents[eid], {hk}, gpos)
        if sids:
            matched[eid] = sids
    if matched:
        return hits, [{'entryId': eid, 'level': 'pos', 'senses': sids} for eid, sids in matched.items()]
    return hits, [{'entryId': eid, 'level': 'headword'} for eid in hits]


def form_scoped_senses(e, keys, gpos):
    """詞性層候選 (G1-10)：只查命中詞形所屬的已核准字義，且詞性與原題義有交集。"""
    fns = set()
    for k in keys:
        fns |= set(e['formOf'].get(k) or [])
    return [sid for sid, p in sorted(e['senses'].items()) if e['senseForm'].get(sid) in fns and set(pos_groups(p)) & set(gpos)]


# ---------------- 產生 ----------------
def _inflection_bases(w):
    out = []
    if w in IRREGULAR:
        out.append(IRREGULAR[w])
    if w.endswith('ies'):
        out.append(w[:-3] + 'y')
    if w.endswith('es'):
        out.append(w[:-2])
    if w.endswith('s'):
        out.append(w[:-1])
    if w.endswith('ied'):
        out.append(w[:-3] + 'y')
    if w.endswith('ed'):
        out += [w[:-2], w[:-1]]
    if w.endswith('ing'):
        out += [w[:-3], w[:-3] + 'e']
    for suf in ('ing', 'ed'):     # 子音重複 (running→run、stopped→stop)
        if w.endswith(suf) and len(w) > len(suf) + 2 and w[-len(suf) - 1] == w[-len(suf) - 2]:
            out.append(w[:-len(suf) - 1])
    return [x for x in out if x]


def _load(content_dir, name):
    p = Path(content_dir) / 'crosswalk' / name
    return json.loads(p.read_text(encoding='utf-8')) if p.exists() else None


def load_overrides(content_dir):
    return _load(content_dir, OVERRIDES_NAME)


def load_review(content_dir):
    return _load(content_dir, REVIEW_NAME)


def load_sense_review(content_dir):
    return _load(content_dir, SENSE_REVIEW_NAME)


def sense_review_problems(sr):
    """字義審查紀錄的結構檢查 (是否對應到對照檔的詞性層在 generate 時檢查)。"""
    probs = []
    if not sr:
        return probs
    if sr.get('format') != 'vocab6000-lab/gsat-sense-review' or sr.get('formatVersion') != 1:
        probs.append('字義審查紀錄格式錯誤')
    if sr.get('crosswalkId') != CROSSWALK_ID:
        probs.append('字義審查紀錄 crosswalkId 不符')
    hw = sr.get('howard') or {}
    items = sr.get('items') or []
    if not items:
        probs.append('字義審查紀錄沒有項目')
    if any(x.get('source') == 'howard' for x in items) and (hw.get('decidedBy') not in APPROVERS or not hw.get('decidedAt') or not hw.get('decisionZh')):
        probs.append('有 Howard 判定的項目，howard 須有 decidedBy＝Howard Chang、decidedAt、decisionZh')
    seen = set()
    for x in items:
        tag = f'字義審查 {x.get("unit")} {x.get("entryId")}'
        if not GSAT_SENSE_RE.match(str(x.get('unit'))) or not ENTRY_RE.match(str(x.get('entryId'))):
            probs.append(f'{tag}：unit 須為 GSAT 原題義 ID、entryId 須為官方詞條 ID')
        if (x.get('unit'), x.get('entryId')) in seen:
            probs.append(f'{tag}：重複')
        seen.add((x.get('unit'), x.get('entryId')))
        j = x.get('judgment')
        if j not in SENSE_JUDGMENTS:
            probs.append(f'{tag}：判定只能是 {"／".join(SENSE_JUDGMENTS)}')
        if j == 'match':
            m = SENSE_RE.match(str(x.get('senseId')))
            if not m or m.group(1) != x.get('entryId'):
                probs.append(f'{tag}：match 須有同一詞條的 senseId')
        elif 'senseId' in x:
            probs.append(f'{tag}：{j} 不能有 senseId')
        if x.get('source') not in SENSE_SOURCES:
            probs.append(f'{tag}：來源只能是 {"／".join(SENSE_SOURCES)}')
        if not x.get('reasonZh'):
            probs.append(f'{tag}：須有判定理由 reasonZh')
        if x.get('source') != 'chatgpt-g2' and not isinstance(x.get('previous'), dict):
            probs.append(f'{tag}：複核或 Howard 改判須保留原判定 previous')
    c = sr.get('counts') or {}
    want = {j: sum(1 for x in items if x.get('judgment') == j) for j in SENSE_JUDGMENTS}
    if c != {'units': len(items), **want}:
        probs.append('字義審查紀錄的 counts 與項目不一致')
    return probs


def sense_review_summary(sr):
    items = sr.get('items') or []
    return {'path': f'content/crosswalk/{SENSE_REVIEW_NAME}', 'units': len(items),
            **{j: sum(1 for x in items if x.get('judgment') == j) for j in SENSE_JUDGMENTS},
            'itemsSha256': sha256(canonical_json([{k: x.get(k) for k in ('unit', 'entryId', 'judgment', 'senseId', 'source')} for x in items]).encode())}


def override_problems(ov):
    probs = []
    if not ov:
        return probs
    if ov.get('format') != 'vocab6000-lab/gsat-crosswalk-overrides':
        probs.append('Howard 決定紀錄格式錯誤')
    seen = set()
    for x in ov.get('items') or []:
        if x.get('action') != 'drop' or not GSAT_RECORD_RE.match(str(x.get('id'))) or not ENTRY_RE.match(str(x.get('entryId'))):
            probs.append(f'Howard 決定 {x.get("id")}：只能以 drop 移除某筆出處對某詞條的對照')
        if x.get('decidedBy') not in APPROVERS or not x.get('decidedAt') or not x.get('reasonZh'):
            probs.append(f'Howard 決定 {x.get("id")}：須有 decidedBy＝Howard Chang、decidedAt、reasonZh')
        if (x.get('id'), x.get('entryId')) in seen:
            probs.append(f'Howard 決定 {x.get("id")}：重複')
        seen.add((x.get('id'), x.get('entryId')))
    return probs


def review_problems(rv):
    """出處覆核紀錄的結構檢查 (原值是否與快照相符在 generate 時檢查)。"""
    probs = []
    if not rv:
        return probs
    if rv.get('format') != 'vocab6000-lab/gsat-source-review' or rv.get('formatVersion') != 1:
        probs.append('出處覆核紀錄格式錯誤')
    if rv.get('crosswalkId') != CROSSWALK_ID:
        probs.append('出處覆核紀錄 crosswalkId 不符')
    seen = set()
    for x in rv.get('items') or []:
        tag = f'出處覆核 {x.get("key")} {x.get("id")} {x.get("field")}'
        if not GSAT_RECORD_RE.match(str(x.get('id'))):
            probs.append(f'{tag}：GSAT 紀錄 ID 格式錯誤')
        if x.get('field') not in REVIEW_FIELDS:
            probs.append(f'{tag}：欄位只能是 {REVIEW_FIELDS}')
        if x.get('status') not in REVIEW_STATUS:
            probs.append(f'{tag}：狀態只能是 {REVIEW_STATUS}')
        if (x.get('id'), x.get('field')) in seen:
            probs.append(f'{tag}：同一筆同一欄位重複')
        seen.add((x.get('id'), x.get('field')))
        if not x.get('key') or not x.get('reasonZh') or not x.get('evidence') or not x.get('reviewedBy') or not x.get('reviewedAt'):
            probs.append(f'{tag}：須有 key、reasonZh、evidence、reviewedBy、reviewedAt')
        f = x.get('field')
        if f == 'hold':
            if x.get('status') == 'pending-howard':
                if 'to' in x:
                    probs.append(f'{tag}：待 Howard 決定的 hold 不能有 to')
            elif x.get('to') not in HOLD_DECISIONS:
                probs.append(f'{tag}：Howard 已決定的 hold，to 只能是 {HOLD_DECISIONS}')
            elif x.get('decidedBy') not in APPROVERS or not x.get('decidedAt') or not x.get('decisionZh'):
                probs.append(f'{tag}：Howard 已決定的 hold 須有 decidedBy＝Howard Chang、decidedAt、decisionZh')
        else:
            if 'from' not in x or 'to' not in x or x.get('from') == x.get('to'):
                probs.append(f'{tag}：須有不同的原值 from 及新值 to')
            if f == 'occurrence' and x.get('to') != 'answer-key':
                probs.append(f'{tag}：出現校正只允許 answer-key (參考答案不算出現)')
            if f == 'origin' and x.get('to') not in ORIGIN_CODES:
                probs.append(f'{tag}：來源只能是 {ORIGIN_CODES}')
            if f == 'pos' and not (isinstance(x.get('to'), list) and x['to']):
                probs.append(f'{tag}：詞性須為非空清單')
    return probs


def record_ids_digest(ids):
    ids = sorted(ids)
    return {'count': len(ids), 'sha256': sha256('\n'.join(ids).encode())}


def generate(gsat_lab, data_dir, commit, overrides=None, review=None, senses=None):
    """GSAT lab 資料夾 (lab/) ＋本站 data/ (＋出處覆核＋Howard 抽查決定＋字義審查) → 對照檔物件 (純函式，結果可重現)。"""
    if override_problems(overrides):
        raise ValueError(override_problems(overrides))
    if review_problems(review):
        raise ValueError(review_problems(review))
    if sense_review_problems(senses):
        raise ValueError(sense_review_problems(senses))
    smap = {(x['unit'], x['entryId']): x for x in (senses or {}).get('items') or []}
    s_used, s_err = set(), []
    drops = {(x['id'], x['entryId']): x for x in (overrides or {}).get('items') or []}
    rv = {}
    for x in (review or {}).get('items') or []:
        rv.setdefault(x['id'], {})[x['field']] = x
    used, rv_used, restore = set(), set(), {}
    gsat_lab = Path(gsat_lab)
    lex_p, can_p = gsat_lab / 'data' / 'lexicon.json', gsat_lab / 'data' / 'canonical-senses.json'
    lex = json.loads(lex_p.read_text(encoding='utf-8'))
    can = json.loads(can_p.read_text(encoding='utf-8'))
    alias = {}
    for g in can.get('groups') or []:
        for m in g.get('members') or []:
            alias[m] = g['id']
    ents = load_target(data_dir)
    idx = key_index(ents)
    records, excluded, all_ids = [], [], []
    rv_err = []

    def corr(rid, field, current):
        """套用出處覆核：原值必須與 GSAT 快照相同 (快照改變時停止)。"""
        x = (rv.get(rid) or {}).get(field)
        if not x:
            return current
        rv_used.add((rid, field))
        if field == 'hold':     # 只有待決才標 pending；已決定的 hold 只是紀錄 (排除經 Howard 決定紀錄 drop 套用)
            return x['key'] if x['status'] == 'pending-howard' else None
        if x['from'] != current:
            rv_err.append(f'出處覆核 {x["key"]} {rid} {field}：原值 {x["from"]!r} 與 GSAT 快照 {current!r} 不同')
            return current
        return x['to']

    for ge in lex['entries']:
        hk = gsat_key(ge['headword'])
        hits = set(idx.get(hk) or ())
        infl = set() if hits else inflection_hits(idx, hk)
        origs = {s['senseId']: s for s in ge['senses'] if s['kind'] == 'original'}
        for src in ge['sources']:
            rid = src['recordId']
            all_ids.append(rid)
            osid = next((x for x in src['senseIds'] if x.endswith('-O')), None)
            base = {'id': rid, 'year': int(src['year']), 'headword': ge['headword']}
            if corr(rid, 'occurrence', src.get('src')) == 'answer-key':
                x = {**base, 'reason': 'answer-key'}
                if hits:
                    x['near'] = sorted(hits)
                excluded.append(x)
                continue
            if not hits:
                if ge['type'] == 'phrase':
                    reason = 'phrase'
                elif ge['subtype'] == 'contraction':
                    reason = 'contraction'
                elif ge['subtype'] == 'hyphenated':
                    reason = 'hyphenated'
                elif infl:
                    reason = 'inflection'
                else:
                    reason = 'not-official'
                x = {**base, 'reason': reason}
                if infl:
                    x['near'] = sorted(infl)
                excluded.append(x)
                continue
            gpos = pos_groups(corr(rid, 'pos', list((origs.get(osid) or {}).get('pos') or [])))
            where = corr(rid, 'where', where_of(src.get('srcParsed') or {}))
            origin = corr(rid, 'origin', src['origin'])
            hold = corr(rid, 'hold', None)
            _hits, links = plan_links(ents, idx, hk, gpos)
            rec = {**base, 'senseId': osid, 'canonical': alias.get(osid, osid), 'gsatEntryId': ge['entryId'],
                   'part': src['part']['code'], 'origin': origin, 'where': where, 'gsatPos': gpos, 'links': links}
            if hold:
                rec['pending'] = hold
            kept = [l for l in links if (rid, l['entryId']) not in drops]
            for l in links:
                if (rid, l['entryId']) in drops:
                    used.add((rid, l['entryId']))
                    restore[(rid, l['entryId'])] = {'effect': 'applied', 'link': l}
            for eid in sorted(hits - {l['entryId'] for l in links}):
                if (rid, eid) in drops:      # 新版規則本身已不對照這個詞條 (例詞形範圍)：保留 Howard 決定，記為規則已涵蓋
                    used.add((rid, eid))
                    restore[(rid, eid)] = {'effect': 'rule'}
            if not kept:
                for l in links:     # 整筆剔除：保留原紀錄內容，供承接驗證時重建原版
                    restore[(rid, l['entryId'])]['record'] = {k: v for k, v in rec.items() if k not in ('links',)}
                excluded.append({**base, 'reason': 'howard-excluded', 'near': sorted(l['entryId'] for l in links)})
                continue
            if senses:      # 字義層：每個詞性層對照都要有判定 (以 canonical 原題義為審查單位)
                kept = [dict(l) for l in kept]
                for l in kept:
                    if l['level'] != 'pos':
                        continue
                    x = smap.get((rec['canonical'], l['entryId']))
                    if not x:
                        s_err.append(f'{rid}：{rec["canonical"]}→{l["entryId"]} 沒有字義審查')
                        continue
                    s_used.add((x['unit'], x['entryId']))
                    if x['judgment'] == 'pos-wrong':
                        s_err.append(f'{rid}：{x["unit"]} 判定詞性有誤，須先由 Howard 決定移出詞性層 ({OVERRIDES_NAME})')
                    elif x['judgment'] == 'match':
                        if x['senseId'] not in l['senses']:
                            s_err.append(f'{rid}：{x["unit"]} 的 {x["senseId"]} 不是詞性層候選字義 {l["senses"]}')
                        l.update(review='match', sense=x['senseId'])
                    else:
                        l['review'] = 'no-match'
            rec['links'] = kept
            records.append(rec)
    unused = sorted(set(drops) - used)
    if unused:
        raise ValueError(f'Howard 決定沒有對應的出處或詞條：{unused[:5]}')
    rv_unused = sorted({(x['id'], x['field']) for x in (review or {}).get('items') or []} - rv_used)
    if rv_unused:
        rv_err.append(f'出處覆核沒有對應的出處 (或該出處已因其他原因排除)：{rv_unused[:5]}')
    if rv_err:
        raise ValueError(rv_err)
    if senses:
        hx = {(x['id'], e) for x in excluded if x['reason'] == 'howard-excluded' for e in x.get('near') or []}
        for k, x in sorted(smap.items()):
            if k in s_used:
                continue
            if x['judgment'] != 'pos-wrong':
                s_err.append(f'字義審查 {k[0]}→{k[1]} 沒有對應的詞性層對照')
            elif (k[0][:9], k[1]) not in hx:
                s_err.append(f'字義審查 {k[0]} 判定詞性有誤，但 Howard 尚未決定移出 ({k[0][:9]}→{k[1]} 須為 howard-excluded)')
    if s_err:
        raise ValueError(s_err)
    records.sort(key=lambda r: (r['year'], r['id']))
    excluded.sort(key=lambda r: (r['year'], r['id']))
    doc = {
        'format': 'vocab6000-lab/gsat-crosswalk', 'formatVersion': FORMAT_VERSION, 'crosswalkId': CROSSWALK_ID, 'rulesVersion': RULES_VERSION,
        'generator': 'tools/gsat_crosswalk.py generate',
        'source': {'repository': GSAT_REPOSITORY, 'commit': commit, 'title': lex.get('title'),
                   'lexicon': {'path': 'lab/data/lexicon.json', 'sha256': file_sha256(lex_p), 'dataVersion': lex.get('dataVersion'),
                               'counts': lex.get('counts'), 'recordIds': record_ids_digest(all_ids)},
                   'canonical': {'path': 'lab/data/canonical-senses.json', 'sha256': file_sha256(can_p)}},
        'notes': ['只引用 GSAT Vocabulary Lab 的 ID、年度、大題及題號位置，不複製中文字義或例句。',
                  '「出現」只計實際印在試卷上的題幹、文章與選項 (選項含誘答，不標正答)；填充題參考答案不算出現 (answer-key)。',
                  '只以原題義判定；詞性只查命中詞形所屬的本站已核准字義，分詞 (pp) 不算動詞。',
                  'headword＝詞頭相符；pos＝詞頭及詞性相符 (senses 為詞性相符的本站已核准字義，只是候選)。',
                  'pending＝有疑義、待 Howard 決定的出處 (不能核准上線)。',
                  '字義層：詞性層對照的 review＝match 時 sense 為考題用的本站字義、no-match＝本站未收錄考題用的字義 (ChatGPT 逐筆判定、Howard 決定待決項目，見 senseReview)。'],
        'counts': summarize(records, excluded),
        'records': records, 'excluded': excluded,
    }
    if review:
        items = review.get('items') or []
        doc['sourceReview'] = {'path': f'content/crosswalk/{REVIEW_NAME}', 'items': len(items),
                               'applied': sum(1 for x in items if x['status'] == 'applied'),
                               'pendingHoward': sum(1 for x in items if x['status'] == 'pending-howard')}
    if senses:
        doc['senseReview'] = sense_review_summary(senses)
    if drops:
        doc['howardDecisions'] = [{**{k: x[k] for k in ('id', 'entryId', 'action', 'decidedBy', 'decidedAt', 'reasonZh')}, 'restore': restore[(x['id'], x['entryId'])]}
                                  for x in sorted(drops.values(), key=lambda x: (x['id'], x['entryId']))]
    return doc


def summarize(records, excluded):
    ents = {}
    for r in records:
        for l in r['links']:
            ents.setdefault(l['entryId'], set()).add(r['year'])
    by_years = {}
    for ys in ents.values():
        by_years[str(len(ys))] = by_years.get(str(len(ys)), 0) + 1
    lv = {}
    for eid in ents:
        k = 'L' + ENTRY_RE.match(eid).group(1)
        lv[k] = lv.get(k, 0) + 1
    ex = {}
    for x in excluded:
        ex[x['reason']] = ex.get(x['reason'], 0) + 1
    out = {
        'records': len(records) + len(excluded), 'linkedRecords': len(records),
        'posRecords': sum(1 for r in records if any(l['level'] == 'pos' for l in r['links'])),
        'headwordOnlyRecords': sum(1 for r in records if all(l['level'] == 'headword' for l in r['links'])),
        'pendingRecords': sum(1 for r in records if r.get('pending')),
        'linkedEntries': len(ents), 'entriesByYears': dict(sorted(by_years.items())), 'entriesByLevel': dict(sorted(lv.items())),
        'highFrequencyEntries': sum(1 for ys in ents.values() if len(ys) >= 2),
        'excluded': dict(sorted(ex.items())),
    }
    rl = [l for r in records for l in r['links'] if 'review' in l]
    if rl:      # 字義層 (有字義審查才有這些欄位；舊版對照檔的統計不變)
        out['sense'] = {'matchLinks': sum(1 for l in rl if l['review'] == 'match'), 'noMatchLinks': sum(1 for l in rl if l['review'] == 'no-match'),
                        'confirmedSenses': len({l['sense'] for l in rl if l.get('sense')}),
                        'confirmedEntries': len({l['entryId'] for l in rl if l.get('sense')})}
    return out


def high_frequency(doc, min_years=2):
    """歷屆高頻詞條 (由對照紀錄計算)：{entryId: {'years': [...], 'records': [紀錄 ID]}}。"""
    out = {}
    for r in doc['records']:
        for l in r['links']:
            o = out.setdefault(l['entryId'], {'years': set(), 'records': []})
            o['years'].add(r['year'])
            o['records'].append(r['id'])
    return {eid: {'years': sorted(o['years']), 'records': o['records']} for eid, o in sorted(out.items()) if len(o['years']) >= min_years}


# ---------------- 雜湊 ----------------
def layer_payload(doc):
    """雜湊版本 1 (2026-12-19 舊版) 涵蓋的欄位：年度、大題、來源、位置、詞條、層級、候選字義。只供歷史核准驗證。"""
    return [{k: r[k] for k in ('id', 'senseId', 'year', 'part', 'origin', 'where', 'links')} for r in doc['records']]


def hash_payload(doc, version=HASH_VERSION):
    if version == 3:    # 2 的全部欄位 (對照 links 已含字義判定 review／sense)＋字義審查摘要
        return {**hash_payload(doc, 2), 'hashVersion': 3, 'senseReview': doc.get('senseReview')}
    if version == 1:
        return {'crosswalkId': doc['crosswalkId'], 'rulesVersion': doc['rulesVersion'],
                'source': {'commit': doc['source']['commit'], 'lexicon': doc['source']['lexicon']['sha256']},
                'records': layer_payload(doc)}
    if version != 2:
        raise ValueError(f'不支援的雜湊版本 {version}')
    lex = doc['source']['lexicon']
    return {'hashVersion': 2, 'crosswalkId': doc['crosswalkId'], 'rulesVersion': doc['rulesVersion'],
            'source': {'commit': doc['source']['commit'], 'lexicon': lex['sha256'], 'recordIds': lex.get('recordIds')},
            # 會改變學生端出處或統計的欄位：出處、詞性、層級、候選字義、待決標記、排除清單及原因、統計
            'records': [{k: r.get(k) for k in ('id', 'senseId', 'year', 'part', 'origin', 'where', 'gsatPos', 'links', 'pending')} for r in doc['records']],
            'excluded': [{k: x.get(k) for k in ('id', 'year', 'reason', 'near')} for x in doc['excluded']],
            'howardDecisions': [[x['id'], x['entryId'], x['action'], (x.get('restore') or {}).get('effect')] for x in doc.get('howardDecisions') or []],
            'counts': doc['counts']}


def records_hash(doc, version=HASH_VERSION):
    return sha256(canonical_json(hash_payload(doc, version)).encode())


# ---------------- 驗證 ----------------
def validate(doc, ents, content_dir=None):
    """結構及與本站資料一致性檢查；回傳錯誤清單 (空＝通過)。ents：load_target／target_from_build 的結果。
    content_dir：一併核對對照檔與出處覆核紀錄、Howard 決定一致 (不需要 GSAT)。"""
    errs = []
    if doc.get('format') != 'vocab6000-lab/gsat-crosswalk' or doc.get('formatVersion') != FORMAT_VERSION:
        errs.append(f'format：不是對照檔格式 {FORMAT_VERSION}')
    has_sense = bool(doc.get('senseReview'))
    if doc.get('crosswalkId') != CROSSWALK_ID:
        errs.append(f'crosswalkId 應為 {CROSSWALK_ID}')
    if doc.get('rulesVersion') != RULES_VERSION:
        errs.append(f'rulesVersion 應為 {RULES_VERSION} (請重新產生)')
    seen, ex_seen, dup_ex = set(), set(), set()
    canon_links = {}
    idx = key_index(ents)
    hd_drops = {}
    for x in doc.get('howardDecisions') or []:
        hd_drops.setdefault(x.get('id'), set()).add(x.get('entryId'))
    for r in doc.get('records') or []:
        rid = r.get('id')
        if not GSAT_RECORD_RE.match(str(rid)):
            errs.append(f'{rid}：GSAT 紀錄 ID 格式錯誤')
        if rid in seen:
            errs.append(f'{rid}：重複')
        seen.add(rid)
        if not GSAT_SENSE_RE.match(str(r.get('senseId'))) or not str(r.get('senseId')).startswith(f'{rid}-') or not str(r.get('senseId')).endswith('-O'):
            errs.append(f'{rid}：只能以原題義 (-O) 對照')
        if r.get('year') not in YEARS or not str(rid).startswith(f"R{r.get('year')}-"):
            errs.append(f'{rid}：年度錯誤')
        if r.get('part') not in PART_CODES:
            errs.append(f'{rid}：大題代碼錯誤')
        if r.get('origin') not in ORIGIN_CODES:
            errs.append(f'{rid}：來源代碼錯誤')
        errs += [f'{rid}：{p}' for p in where_problems(r.get('part'), r.get('origin'), r.get('where'))]
        if 'pending' in r and not (isinstance(r['pending'], str) and r['pending']):
            errs.append(f'{rid}：待決標記格式錯誤')
        if 'v' in (r.get('gsatPos') or []) and 'pp' in (r.get('gsatPos') or []):
            errs.append(f'{rid}：分詞 (pp) 不應同時視為動詞')
        if not r.get('links'):
            errs.append(f'{rid}：沒有對照詞條')
        if len({l.get('entryId') for l in r.get('links') or []}) != len(r.get('links') or []):
            errs.append(f'{rid}：同一詞條重複對照')
        hk = gsat_key(r.get('headword'))
        if all(l.get('entryId') in ents for l in r.get('links') or []):
            _hits, plan = plan_links(ents, idx, hk, r.get('gsatPos') or [])
            want = [l for l in plan if l['entryId'] not in hd_drops.get(rid, set())]
            got = [{k: v for k, v in l.items() if k not in LINK_REVIEW_KEYS} for l in r.get('links') or []]
            if canonical_json(want) != canonical_json(got):
                errs.append(f'{rid}：依正規化 GSAT 詞頭 {hk!r} 重算，對照應為 {[(l["entryId"], l["level"]) for l in want]}')
        for l in r.get('links') or []:
            eid = l.get('entryId')
            e = ents.get(eid)
            if not e:
                errs.append(f'{rid}：詞條 {eid} 不在官方詞表')
                continue
            if hk not in entry_keys(e):
                errs.append(f'{rid}：詞頭 {r.get("headword")} 與 {eid} 不相符')
            scoped = form_scoped_senses(e, {hk}, r.get('gsatPos') or [])
            if l.get('level') == 'pos':
                if not l.get('senses'):
                    errs.append(f'{rid}：詞性層沒有候選字義')
                fns = set(e['formOf'].get(hk) or [])
                for sid in l.get('senses') or []:
                    if sid not in e['senses']:
                        errs.append(f'{rid}：候選字義 {sid} 不是本站已核准字義')
                    elif e['senseForm'].get(sid) not in fns:
                        errs.append(f'{rid}：候選字義 {sid} 不屬於命中的詞形 {r.get("headword")}')
                    elif not set(pos_groups(e['senses'][sid])) & set(r.get('gsatPos') or []):
                        errs.append(f'{rid}：候選字義 {sid} 詞性與原題義不符')
                if l.get('senses') and sorted(l['senses']) != scoped:
                    errs.append(f'{rid}：{eid} 候選字義應為 {scoped}')
                rv_ = l.get('review')
                if not has_sense:
                    if rv_ is not None or 'sense' in l:
                        errs.append(f'{rid}：{eid} 沒有字義審查紀錄，不能有字義判定')
                elif rv_ == 'match':
                    if l.get('sense') not in (l.get('senses') or []):
                        errs.append(f'{rid}：{eid} 字義判定 {l.get("sense")} 不是候選字義')
                elif rv_ == 'no-match':
                    if 'sense' in l:
                        errs.append(f'{rid}：{eid} 判定本站未收錄，不能有 sense')
                else:
                    errs.append(f'{rid}：{eid} 缺少字義判定 (match／no-match)')
            elif l.get('level') == 'headword':
                if scoped:
                    errs.append(f'{rid}：{eid} 有詞性相符的字義，應為 pos 層')
                if any(k in l for k in LINK_REVIEW_KEYS):
                    errs.append(f'{rid}：{eid} 只有詞頭相符，不判定字義')
            else:
                errs.append(f'{rid}：層級 {l.get("level")} 不允許 (只能是 {"／".join(LINK_LEVELS)})')
        canon_links.setdefault(r.get('canonical'), set()).add(canonical_json(sorted((l['entryId'], l['level'], l.get('review'), l.get('sense')) for l in r.get('links') or [])))
    for c, v in canon_links.items():
        if len(v) > 1:
            errs.append(f'{c}：同一個 canonical 原題義對照到不同詞條、層級或字義')
    for x in doc.get('excluded') or []:
        xid = x.get('id')
        if not GSAT_RECORD_RE.match(str(xid)) or x.get('year') not in YEARS or not str(xid).startswith(f"R{x.get('year')}-"):
            errs.append(f'{xid}：排除紀錄 ID 或年度錯誤')
        if x.get('reason') not in EXCLUDE_REASONS:
            errs.append(f'{xid}：排除原因錯誤')
        if xid in ex_seen:
            dup_ex.add(xid)
        ex_seen.add(xid)
        if xid in seen:
            errs.append(f'{xid}：同時出現在對照及排除清單')
        for eid in x.get('near') or []:
            if eid not in ents:
                errs.append(f'{xid}：near {eid} 不在官方詞表')
        # 排除原因須與同一套詞頭判定一致
        xk = gsat_key(x.get('headword'))
        hits = idx.get(xk) or set()
        near = set(x.get('near') or [])
        reason = x.get('reason')
        if reason in NO_HIT_REASONS:
            infl = inflection_hits(idx, xk)
            if hits:
                errs.append(f'{xid}：正規化 GSAT 詞頭 {xk!r} 命中本站詞條，不能標 {reason}')
            elif near != infl:
                errs.append(f'{xid}：near 應為詞形相近的詞條 {sorted(infl)}')
            elif (reason == 'inflection') != bool(infl) and reason in ('inflection', 'not-official'):
                errs.append(f'{xid}：{reason} 與詞形判定不符')
        elif reason == 'answer-key' and near != hits:
            errs.append(f'{xid}：near 應為命中的詞條 {sorted(hits)}')
        elif reason == 'howard-excluded' and not (near and near <= hits and near <= hd_drops.get(xid, set())):
            errs.append(f'{xid}：Howard 排除的詞條須是命中詞條且有 Howard 決定')
    errs += [f'{x}：排除清單重複' for x in sorted(dup_ex)]
    # 來源 ID 覆蓋 (G1-02)：對照＋排除＝固定快照的全部唯一出處 ID
    dig = ((doc.get('source') or {}).get('lexicon') or {}).get('recordIds') or {}
    ids = [r.get('id') for r in doc.get('records') or []] + [x.get('id') for x in doc.get('excluded') or []]
    if not dig:
        errs.append('缺少固定快照的出處 ID 摘要 (source.lexicon.recordIds)')
    else:
        if len(ids) != dig.get('count') or len(set(ids)) != len(ids):
            errs.append(f'對照＋排除共 {len(ids)} 筆 (唯一 {len(set(ids))})，固定快照應為 {dig.get("count")} 個唯一出處 ID')
        if record_ids_digest(set(ids))['sha256'] != dig.get('sha256'):
            errs.append('對照＋排除的出處 ID 與固定快照不一致')
        lc = (((doc.get('source') or {}).get('lexicon') or {}).get('counts') or {}).get('records')
        if lc is not None and lc != dig.get('count'):
            errs.append('固定快照的出處筆數與 ID 摘要不一致')
    hd = {(x.get('id'), x.get('entryId')) for x in doc.get('howardDecisions') or []}
    for (rid, eid) in hd:
        if any(r['id'] == rid and any(l['entryId'] == eid for l in r['links']) for r in doc.get('records') or []):
            errs.append(f'{rid}：Howard 已決定不對照 {eid}，卻仍在對照中')
    if doc.get('records') is not None and doc.get('counts') != summarize(doc['records'], doc.get('excluded') or []):
        errs.append('counts 與紀錄不一致 (請重新產生)')
    if content_dir is not None:
        errs += source_file_problems(doc, content_dir)
    return errs


def source_file_problems(doc, content_dir):
    """對照檔是否與 content/crosswalk/ 的出處覆核紀錄、Howard 決定一致 (不需要 GSAT；完整重現由 check 驗證)。"""
    probs = []
    rv, ov = load_review(content_dir), load_overrides(content_dir)
    probs += review_problems(rv) + override_problems(ov)
    items = (rv or {}).get('items') or []
    want = {'path': f'content/crosswalk/{REVIEW_NAME}', 'items': len(items), 'applied': sum(1 for x in items if x.get('status') == 'applied'),
            'pendingHoward': sum(1 for x in items if x.get('status') == 'pending-howard')} if rv else None
    if doc.get('sourceReview') != want:
        probs.append('對照檔與出處覆核紀錄不一致 (請重新產生)')
    holds = {x['id']: x['key'] for x in items if x.get('field') == 'hold' and x.get('status') == 'pending-howard'}
    got = {r['id']: r['pending'] for r in doc.get('records') or [] if r.get('pending')}
    if holds != got:
        probs.append(f'待決標記與出處覆核紀錄不一致：{sorted(set(holds.items()) ^ set(got.items()))[:5]}')
    rec_by = {r['id']: r for r in doc.get('records') or []}
    ex_by = {x['id']: x for x in doc.get('excluded') or []}
    for x in items:
        if x.get('field') != 'hold' or x.get('status') != 'applied':
            continue
        r, e = rec_by.get(x.get('id')), ex_by.get(x.get('id'))
        if x.get('to') == 'keep-headword' and not (r and r['links'] and all(l['level'] == 'headword' for l in r['links'])):
            probs.append(f'{x.get("id")}：Howard 決定保留只有詞頭，對照檔卻不是只有詞頭')
        if x.get('to') == 'howard-excluded' and not (e and e.get('reason') == 'howard-excluded'):
            probs.append(f'{x.get("id")}：Howard 決定排除，對照檔卻沒有排除 (Howard 決定紀錄須有對應的 drop)')
    ans = {x['id'] for x in items if x.get('field') == 'occurrence' and x.get('status') == 'applied'}
    got_ans = {x['id'] for x in doc.get('excluded') or [] if x.get('reason') == 'answer-key'}
    if ans != got_ans:
        probs.append(f'參考答案排除與出處覆核紀錄不一致：{sorted(ans ^ got_ans)[:5]}')
    dec = {(x['id'], x['entryId']) for x in (ov or {}).get('items') or []}
    if dec != {(x['id'], x['entryId']) for x in doc.get('howardDecisions') or []}:
        probs.append('對照檔與 Howard 決定紀錄不一致 (請重新產生)')
    sr = load_sense_review(content_dir)
    probs += sense_review_problems(sr)
    if (doc.get('senseReview') or None) != (sense_review_summary(sr) if sr else None):
        probs.append('對照檔與字義審查紀錄不一致 (請重新產生)')
    if sr:
        sm = {(x['unit'], x['entryId']): x for x in sr.get('items') or []}
        for r in doc.get('records') or []:
            for l in r['links']:
                if l['level'] != 'pos':
                    continue
                x = sm.get((r.get('canonical'), l['entryId'])) or {}
                if (l.get('review'), l.get('sense')) != (x.get('judgment'), x.get('senseId')):
                    probs.append(f'{r["id"]}：字義判定與字義審查紀錄不一致 ({l.get("review")}／{l.get("sense")} vs {x.get("judgment")}／{x.get("senseId")})')
    return probs


def doc_layers(doc):
    """對照檔可核准的層級：有字義審查＝三層一起，沒有＝詞頭及詞性。"""
    return LAYERS if doc.get('senseReview') else LINK_LEVELS


def load_approval(content_dir):
    return _load(content_dir, APPROVAL_NAME)


def approval_status(doc, appr):
    """回傳 (approved_layers, problems)。沒有核准紀錄＝([], [])；有紀錄但不一致＝問題清單 (建置須停止)。"""
    if not appr:
        return [], []
    probs = []
    if appr.get('format') != 'vocab6000-lab/gsat-crosswalk-approval':
        probs.append('核准紀錄格式錯誤')
    if appr.get('approvedBy') not in APPROVERS:
        probs.append('核准者必須是 Howard Chang')
    if not appr.get('approvedAt'):
        probs.append('缺少 approvedAt')
    if appr.get('crosswalkId') != doc.get('crosswalkId'):
        probs.append('crosswalkId 不符')
    hv = appr.get('hashVersion', 1)
    if hv != HASH_VERSION:
        probs.append(f'核准雜湊版本 {hv} 已停用 (目前 {HASH_VERSION})，須依新版重新抽查核准')
    elif appr.get('recordsHash') != records_hash(doc, hv):
        probs.append('對照內容已變更，核准雜湊不符 (須重新抽查核准)')
    if appr.get('recordCount') != len(doc.get('records') or []):
        probs.append('核准筆數不符')
    if any(r.get('pending') for r in doc.get('records') or []):
        probs.append('仍有待 Howard 決定的出處 (pending)，不能上線')
    layers = appr.get('layers') or []
    need = doc_layers(doc)
    if sorted(layers) != sorted(need):
        probs.append(f'本版只能一起核准 {"、".join(need)} 層')
    return (layers if not probs else []), probs


# ---------------- 跨版本比對 (承接抽查及複審用) ----------------
def _rec_view(r):
    return {k: r.get(k) for k in ('senseId', 'year', 'part', 'origin', 'where', 'gsatPos', 'links', 'pending')}


def diff_docs(old, new):
    """兩版對照檔的逐筆差異：[(紀錄 ID, 類別, 欄位, 原值, 新值)]。類別：linked→excluded、excluded→linked、changed、reason。"""
    out = []
    o_rec, n_rec = {r['id']: r for r in old['records']}, {r['id']: r for r in new['records']}
    o_ex, n_ex = {x['id']: x for x in old['excluded']}, {x['id']: x for x in new['excluded']}
    for rid in sorted(set(o_rec) | set(n_rec) | set(o_ex) | set(n_ex)):
        a, b = o_rec.get(rid), n_rec.get(rid)
        if a and b:
            va, vb = _rec_view(a), _rec_view(b)
            for k in va:
                if va[k] != vb[k] and not (k in ('gsatPos', 'pending') and (va[k] or None) == (vb[k] or None)):
                    out.append((rid, 'changed', k, va[k], vb[k]))
        elif a and not b:
            out.append((rid, 'linked→excluded', 'reason', None, (n_ex.get(rid) or {}).get('reason')))
        elif b and not a:
            out.append((rid, 'excluded→linked', 'reason', (o_ex.get(rid) or {}).get('reason'), None))
        else:
            ra, rb = (o_ex.get(rid) or {}).get('reason'), (n_ex.get(rid) or {}).get('reason')
            if ra != rb:
                out.append((rid, 'reason', 'reason', ra, rb))
    return out


def restore_drops(doc, base=None):
    """把 Howard 剔除決定加回去，重建剔除前的版本 (承接抽查用)。
    剔除前的內容取自 howardDecisions[].restore；2026-12-19 的舊紀錄沒有 restore 時取自 base (抽查時的原版)。"""
    import copy
    d = copy.deepcopy(doc)
    recs = {r['id']: r for r in d['records']}
    b_rec = {r['id']: r for r in (base or {}).get('records') or []}
    for x in d.get('howardDecisions') or []:
        rs = x.get('restore') or {}
        if rs.get('effect') == 'rule':      # 這一版的規則本身就不對照，剔除沒有作用；與原版的差異屬規則變更，不加回
            continue
        link = rs.get('link') or next((l for l in (b_rec.get(x['id']) or {}).get('links') or [] if l['entryId'] == x['entryId']), None)
        if not link:
            raise ValueError(f'無法重建 {x["id"]}→{x["entryId"]}：沒有剔除前的對照內容')
        if x['id'] in recs:
            recs[x['id']]['links'] = sorted(recs[x['id']]['links'] + [link], key=lambda l: l['entryId'])
            continue
        rec = rs.get('record') or {k: v for k, v in (b_rec.get(x['id']) or {}).items() if k != 'links'}
        if not rec:
            raise ValueError(f'無法重建 {x["id"]}：沒有剔除前的紀錄內容')
        recs[x['id']] = {**rec, 'links': [link]}
        d['excluded'] = [e for e in d['excluded'] if e['id'] != x['id']]
    d['records'] = sorted(recs.values(), key=lambda r: (r['year'], r['id']))
    d.pop('howardDecisions', None)
    d['counts'] = summarize(d['records'], d['excluded'])
    return d


# ---------------- 執行期 ----------------
def runtime_row(r, link, layers=LINK_LEVELS):
    """執行期一筆出處：[年度, 大題序, 來源序, 層級序, 紀錄 ID, 題號起, 題號迄, 選項, 段落, 篇別, 範圍序, 考題字義]
    考題字義：字義層核准時＝本站 senseId (match)、「-」(本站未收錄)；只有詞頭相符或未核准字義層＝空白。
    只有結構化欄位 (數字、代號、ID)；位置文字由網站依同一規則產生，不含 GSAT 中文字義、例句或自由文字。"""
    w = r['where']
    q = w.get('q') or [0, 0]
    sense = ''
    if 'sense' in layers and link['level'] == 'pos':
        sense = link['sense'] if link.get('review') == 'match' else '-'
    return [r['year'], PART_CODES.index(r['part']), ORIGIN_CODES.index(r['origin']), LINK_LEVELS.index(link['level']), r['id'],
            int(q[0]), int(q[-1]), w.get('opt', ''), int(w.get('para', 0)), w.get('passage', ''), SCOPES.index(w['scope']) if w.get('scope') else -1, sense]


def runtime_doc(doc, layers):
    """執行期精簡格式：只含核准層級；詞條 → [出處列]。"""
    if 'sense' in layers and not doc.get('senseReview'):
        raise ValueError('沒有字義審查，不能輸出字義層')
    by_entry = {}
    for r in doc['records']:
        for l in r['links']:
            if l['level'] not in layers:
                continue
            by_entry.setdefault(l['entryId'], []).append(runtime_row(r, l, layers))
    rows = [[eid, sorted(v, key=lambda x: (x[0], x[4]))] for eid, v in sorted(by_entry.items())]
    return {
        'format': 'vocab6000-lab/gsat-crosswalk-runtime', 'formatVersion': RUNTIME_VERSION, 'crosswalkId': doc['crosswalkId'],
        'version': records_hash(doc)[:12], 'rulesVersion': doc['rulesVersion'], 'layers': list(layers), 'years': list(YEARS),
        'levels': list(LINK_LEVELS), 'parts': [list(p) for p in PARTS], 'origins': [list(o) for o in ORIGINS], 'scopes': list(SCOPES),
        'questionRanges': {k: list(v) for k, v in PART_QUESTIONS.items()},
        'source': {'title': 'GSAT Vocabulary Lab 111～115 學測字庫', 'commit': doc['source']['commit'][:7],
                   'records': doc['counts']['records']},
        'entries': rows,
    }


# ---------------- 抽查核准 (G1-01) ----------------
SPOT_RESULTS = ('pass', 'dropped', 'fail')


def check_spot(current, sheet, results, base=None):
    """核對 Howard 抽查結果是否可用來核准目前的對照檔。回傳 {'problems', 'mode', 'changes', 'counts'}。
    sheet：pack 產生的抽查項目清單 (Howard_抽查表_項目.json：sheet、sheetSha256、recordsHash、[hashVersion]、items[no,id,entryId])
    results：Howard 的判定 (同一份清單加上 result：pass／dropped／fail)
    base：承接舊抽查時，抽查當時送審的原版對照檔 (目前版本的雜湊與抽查表不同時必須提供)
    - 結果不得空白、重複、缺漏或多出；每筆 recordId＋entryId 必須存在於送審版本。
    - 承接：把 Howard 剔除決定加回目前版本 (restore_drops) 重建原版，雜湊必須與抽查表相同；
      其他任何差異 (規則、出處校正等) 都列為需要另行複審的變更，不能承接。"""
    probs, changes = [], []
    hv = sheet.get('hashVersion', 1)
    res = results.get('items') if isinstance(results, dict) else None
    if not isinstance(res, list) or not res:
        return {'problems': ['抽查結果沒有項目'], 'mode': None, 'changes': [], 'counts': {}}
    by_no = {x.get('no'): (x.get('id'), x.get('entryId')) for x in sheet.get('items') or []}
    keys = []
    for i, x in enumerate(res):
        tag = f'抽查第 {x.get("no") or i + 1} 列 {x.get("id")}'
        k = (x.get('id'), x.get('entryId'))
        if not x.get('id'):
            probs.append(f'{tag}：缺少 GSAT 紀錄 ID')
        if x.get('result') in (None, ''):
            probs.append(f'{tag}：判定空白')
        elif x.get('result') not in SPOT_RESULTS:
            probs.append(f'{tag}：判定只能是 {"／".join(SPOT_RESULTS)}')
        if k in keys:
            probs.append(f'{tag}：與前面的項目重複')
        if 'no' in x and by_no.get(x['no']) != k:
            probs.append(f'{tag}：序號與抽查表的項目不符')
        keys.append(k)
    if results.get('sheetSha256') != sheet.get('sheetSha256') or results.get('recordsHash') != sheet.get('recordsHash'):
        probs.append('抽查結果與抽查表的版本 (sheetSha256／recordsHash) 不符')
    want = [(x['id'], x.get('entryId')) for x in sheet.get('items') or []]
    miss, extra = sorted(set(want) - set(keys), key=str), sorted(set(keys) - set(want), key=str)
    if miss:
        probs.append(f'抽查結果缺少 {len(miss)} 筆：{miss[:5]}')
    if extra:
        probs.append(f'抽查結果多出抽查表沒有的 {len(extra)} 筆：{extra[:5]}')
    # 送審版本
    mode, reviewed = None, None
    try:
        cur_hash = records_hash(current, hv)
    except (KeyError, ValueError) as e:
        cur_hash = None
        probs.append(f'無法以雜湊版本 {hv} 計算目前版本：{e}')
    if cur_hash == sheet.get('recordsHash'):
        mode, reviewed = 'direct', current
    elif base is None:
        probs.append(f'抽查版本不符：抽查表 {str(sheet.get("recordsHash"))[:12]}，目前對照檔 {str(cur_hash)[:12]}；承接舊抽查須提供送審原版')
    elif records_hash(base, hv) != sheet.get('recordsHash'):
        probs.append('提供的送審原版雜湊與抽查表不符')
    else:
        mode, reviewed = 'inherited', base
    if reviewed is not None:
        links = {(r['id'], l['entryId']) for r in reviewed['records'] for l in r['links']}
        rids = {r['id'] for r in reviewed['records']}
        exids = {x['id'] for x in reviewed['excluded']}
        for (rid, eid) in keys:
            if eid is None:
                if rid not in exids:
                    probs.append(f'{rid}：送審版本的排除清單沒有這筆')
            elif (rid, eid) not in links:
                probs.append(f'{rid}：{"題號存在但詞條 ID 錯誤" if rid in rids else "送審版本沒有這筆對照"} ({eid})')
    dec = {(x['id'], x['entryId']) for x in current.get('howardDecisions') or []}
    dropped = {(x.get('id'), x.get('entryId')) for x in res if x.get('result') == 'dropped'}
    if dropped - dec:
        probs.append(f'標為 dropped 但沒有 Howard 決定紀錄 ({OVERRIDES_NAME})：{sorted(dropped - dec)[:5]}')
    if (dec & set(keys)) - dropped:
        probs.append(f'Howard 已決定剔除，抽查結果卻不是 dropped：{sorted((dec & set(keys)) - dropped)[:5]}')
    if mode == 'direct' and dec & set(keys):
        probs.append('抽查表已包含剔除前的項目，目前版本卻與抽查表雜湊相同 (剔除未生效)')
    if mode == 'inherited':
        try:
            restored = restore_drops(current, base)
            changes = diff_docs(base, restored)
            if records_hash(restored, hv) != sheet.get('recordsHash'):
                probs.append(f'把 Howard 剔除加回後仍與送審原版不同：{len(changes) or "規則或來源"} 項其他變更，須另行複審，不能承接舊抽查')
        except (KeyError, ValueError) as e:
            probs.append(f'無法重建送審原版：{e}')
    pend = [r['id'] for r in current.get('records') or [] if r.get('pending')]
    if pend:
        probs.append(f'仍有 {len(pend)} 筆待 Howard 決定的出處 (pending)：{pend[:5]}')
    counts = {r: sum(1 for x in res if x.get('result') == r) for r in SPOT_RESULTS}
    return {'problems': probs, 'mode': mode, 'changes': changes, 'counts': counts}
