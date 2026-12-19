"""歷屆學測對照 (GSAT 111～115 crosswalk) 共用模組

對照檔：content/crosswalk/gsat-111-115.json (tools/gsat_crosswalk.py generate 產生，逐位元組可重現)
核准紀錄：content/crosswalk/HOWARD_GSAT_CROSSWALK_APPROVAL.json (tools/gsat_crosswalk.py approve，依 Howard 指示寫入)
執行期：data/gsat/crosswalk.json (tools/build_data.py 輸出；只有 Howard 核准、且雜湊一致的層級才會輸出)

三層對照 (規則 1.0.0，Howard 2026-12-19 決定方案 A 及 X-2～X-7)：
  headword ＝ GSAT 詞頭正規化後與官方 forms 完全相同 (不做詞形還原)
  pos      ＝ 再加上原題義詞性與本站已核准字義詞性有交集 (vt／vi 歸為 v)
  sense    ＝ ChatGPT 逐筆判定＋Howard 抽查核准 (G2～G3 才加入；本版不輸出)
- 只以原題義 (GSAT senseId 結尾 -O) 判定「出現」；延伸義、補充義不算。
- 選項字詞 (含誘答選項) 算出現，只標示來源 (選項／題幹及文章)，不標正答。
- 片語、句型、慣用語、縮寫、6,000 以外的單字、詞形不同的字 (concerned→concern) 都不納入，記錄在 excluded。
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
RUNTIME_REL = 'gsat/crosswalk.json'
RULES_VERSION = '1.0.0'
APPROVERS = {'Howard Chang'}
LAYERS = ('headword', 'pos')            # 本版可核准的層級；sense 層在 G3 加入
YEARS = (111, 112, 113, 114, 115)
GSAT_REPOSITORY = 'howardhero0206/gsatvocabulary'
PARTS = [('vocab', '詞彙題'), ('cloze', '綜合測驗'), ('wordbank', '文意選填'), ('structure', '篇章結構'), ('reading', '閱讀測驗'), ('mixed', '混合題')]
ORIGINS = [('options', '選項'), ('passage', '題幹及文章')]
PART_CODES = [p for p, _ in PARTS]
ORIGIN_CODES = [o for o, _ in ORIGINS]
EXCLUDE_REASONS = {
    'phrase': '片語、句型或慣用語 (不在官方 6,000 詞條)',
    'contraction': '縮寫或連字號字 (不在官方 6,000 詞條)',
    'inflection': '只有詞形不同 (例 concerned→concern)，依 X-5 不納入',
    'not-official': '不在官方 6,000 詞條 (含衍生字)',
    'howard-excluded': 'Howard 抽查決定不對照 (例同形異義：拼字相同但不是同一個字)',
}
GSAT_RECORD_RE = re.compile(r'^R1\d{2}-\d{4}$')
GSAT_SENSE_RE = re.compile(r'^R1\d{2}-\d{4}-(O|X\d+)$')
ENTRY_RE = re.compile(r'^CEEC108-L([1-6])-(\d{4})$')
SENSE_RE = re.compile(r'^(CEEC108-L[1-6]-\d{4})-S(\d{3})$')


def norm(s):
    s = unicodedata.normalize('NFKC', str(s or '')).lower().strip()
    s = s.replace('\u2019', "'").replace('\u2018', "'").replace('\u2013', '-').replace('\u2014', '-')
    return re.sub(r'\s+', ' ', s)


VERB = {'v', 'vt', 'vi', 'linking-v', 'aux', 'pp'}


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
    """位置 → 顯示文字，例「第 8 題 (選項 B)」「第 35～38 題・第 3 段」。"""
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


# ---------------- 本站資料 ----------------
def load_target(data_dir):
    """讀取 data/official.json 及各級摘要 (只含已核准字義) → {entryId: {...}}。"""
    data_dir = Path(data_dir)
    off = json.loads((data_dir / 'official.json').read_text(encoding='utf-8'))
    F = off['fields']
    ents = {}
    for r in off['entries']:
        e = dict(zip(F, r))
        ents[e['entryId']] = {'entryId': e['entryId'], 'headword': e['headword'], 'level': e['level'], 'officialPos': e['pos'],
                              'forms': list(e.get('forms') or []), 'senses': {}}
    for n in range(1, 7):
        p = data_dir / 'levels' / f'L{n}' / 'summary.json'
        if not p.exists():
            continue
        S = json.loads(p.read_text(encoding='utf-8'))
        if S.get('formatVersion') == 2:
            for no, _complete, forms, senses in S['entries']:
                eid = f'CEEC108-L{n}-{str(no).zfill(4)}'
                fm = {f[0]: f[1] for f in forms}
                for f in forms:
                    ents[eid]['forms'].append(f[1])
                for sn, fn, pos, _mz, *_ in senses:
                    ents[eid]['senses'][f'{eid}-S{str(sn).zfill(3)}'] = pos
        else:
            for se in S.get('entries') or []:
                eid = se['entryId']
                for f in se.get('forms') or []:
                    ents[eid]['forms'].append(f.get('text'))
                for s in se.get('senses') or []:
                    ents[eid]['senses'][s['senseId']] = s.get('pos')
    return ents


def target_from_build(official_entries, approved):
    """build_data.py 用：官方詞條＋本次建置的核准詞形及字義 approved = {entryId: {'forms': [文字], 'senses': {senseId: pos}}}。"""
    ents = {}
    for e in official_entries:
        a = approved.get(e['entryId']) or {}
        ents[e['entryId']] = {'entryId': e['entryId'], 'headword': e['officialHeadword'], 'level': e['level'],
                              'officialPos': e['officialPos'], 'forms': list(e.get('searchForms') or []) + list(a.get('forms') or []),
                              'senses': dict(a.get('senses') or {})}
    return ents


def key_index(ents):
    idx = {}
    for eid, e in ents.items():
        for k in {norm(e['headword']), *(norm(f) for f in e['forms'] if f)}:
            idx.setdefault(k, set()).add(eid)
    return idx


# ---------------- 產生 ----------------
def _inflection_bases(w):
    out = []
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


def load_overrides(content_dir):
    p = Path(content_dir) / 'crosswalk' / OVERRIDES_NAME
    return json.loads(p.read_text(encoding='utf-8')) if p.exists() else None


def override_problems(ov):
    probs = []
    if not ov:
        return probs
    if ov.get('format') != 'vocab6000-lab/gsat-crosswalk-overrides':
        probs.append('Howard 決定紀錄格式錯誤')
    for x in ov.get('items') or []:
        if x.get('action') != 'drop' or not GSAT_RECORD_RE.match(str(x.get('id'))) or not ENTRY_RE.match(str(x.get('entryId'))):
            probs.append(f'Howard 決定 {x.get("id")}：只能以 drop 移除某筆出處對某詞條的對照')
        if x.get('decidedBy') not in APPROVERS or not x.get('decidedAt') or not x.get('reasonZh'):
            probs.append(f'Howard 決定 {x.get("id")}：須有 decidedBy＝Howard Chang、decidedAt、reasonZh')
    return probs


def generate(gsat_lab, data_dir, commit, overrides=None):
    """GSAT lab 資料夾 (lab/) ＋本站 data/ (＋Howard 抽查決定) → 對照檔物件 (純函式，結果可重現)。"""
    if override_problems(overrides):
        raise ValueError(override_problems(overrides))
    drops = {(x['id'], x['entryId']): x for x in (overrides or {}).get('items') or []}
    used = set()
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
    records, excluded = [], []
    for ge in lex['entries']:
        keys = {norm(ge['headword']), norm(ge.get('key'))} | {norm(v) for v in ge.get('variants') or []}
        hits = set()
        for k in keys:
            hits |= idx.get(k, set())
        infl = set()
        if not hits:
            for k in keys:
                for c in _inflection_bases(k):
                    infl |= idx.get(c, set())
        origs = {s['senseId']: s for s in ge['senses'] if s['kind'] == 'original'}
        for src in ge['sources']:
            osid = next((x for x in src['senseIds'] if x.endswith('-O')), None)
            base = {'id': src['recordId'], 'year': int(src['year']), 'headword': ge['headword']}
            if not hits:
                if ge['type'] == 'phrase':
                    reason = 'phrase'
                elif ge['subtype'] in ('contraction', 'hyphenated'):
                    reason = 'contraction'
                elif infl:
                    reason = 'inflection'
                else:
                    reason = 'not-official'
                x = {**base, 'reason': reason}
                if infl:
                    x['near'] = sorted(infl)
                excluded.append(x)
                continue
            gpos = pos_groups((origs.get(osid) or {}).get('pos') or [])
            matched = {}
            for eid in sorted(hits):
                sids = [sid for sid, p in sorted(ents[eid]['senses'].items()) if set(pos_groups(p)) & set(gpos)]
                if sids:
                    matched[eid] = sids
            if matched:
                links = [{'entryId': eid, 'level': 'pos', 'senses': sids} for eid, sids in matched.items()]
            else:
                links = [{'entryId': eid, 'level': 'headword'} for eid in sorted(hits)]
            kept = [l for l in links if (src['recordId'], l['entryId']) not in drops]
            used |= {(src['recordId'], l['entryId']) for l in links} & set(drops)
            if not kept:
                excluded.append({**base, 'reason': 'howard-excluded', 'near': sorted(l['entryId'] for l in links)})
                continue
            links = kept
            rec = {**base, 'senseId': osid, 'canonical': alias.get(osid, osid), 'gsatEntryId': ge['entryId'],
                   'part': src['part']['code'], 'origin': src['origin'], 'where': where_of(src.get('srcParsed') or {}),
                   'gsatPos': gpos, 'links': links}
            records.append(rec)
    unused = sorted(set(drops) - used)
    if unused:
        raise ValueError(f'Howard 決定沒有對應的出處或詞條：{unused[:5]}')
    records.sort(key=lambda r: (r['year'], r['id']))
    excluded.sort(key=lambda r: (r['year'], r['id']))
    doc = {
        'format': 'vocab6000-lab/gsat-crosswalk', 'formatVersion': 1, 'crosswalkId': CROSSWALK_ID, 'rulesVersion': RULES_VERSION,
        'generator': 'tools/gsat_crosswalk.py generate',
        'source': {'repository': GSAT_REPOSITORY, 'commit': commit, 'title': lex.get('title'),
                   'lexicon': {'path': 'lab/data/lexicon.json', 'sha256': file_sha256(lex_p), 'dataVersion': lex.get('dataVersion'),
                               'counts': lex.get('counts')},
                   'canonical': {'path': 'lab/data/canonical-senses.json', 'sha256': file_sha256(can_p)}},
        'notes': ['只引用 GSAT Vocabulary Lab 的 ID、年度、大題及題號位置，不複製中文字義或例句。',
                  '只以原題義判定出現；選項字詞 (含誘答選項) 算出現，不標正答。',
                  'headword＝詞頭相符；pos＝詞頭及詞性相符 (senses 為詞性相符的本站已核准字義，只是候選，不代表考過該字義)。',
                  '字義層 (sense) 須 ChatGPT 逐筆判定並經 Howard 抽查核准後才加入。'],
        'counts': summarize(records, excluded),
        'records': records, 'excluded': excluded,
    }
    if drops:
        doc['howardDecisions'] = [{k: x[k] for k in ('id', 'entryId', 'action', 'decidedBy', 'decidedAt', 'reasonZh')} for x in sorted(drops.values(), key=lambda x: (x['id'], x['entryId']))]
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
    return {
        'records': len(records) + len(excluded), 'linkedRecords': len(records),
        'posRecords': sum(1 for r in records if any(l['level'] == 'pos' for l in r['links'])),
        'headwordOnlyRecords': sum(1 for r in records if all(l['level'] == 'headword' for l in r['links'])),
        'linkedEntries': len(ents), 'entriesByYears': dict(sorted(by_years.items())), 'entriesByLevel': dict(sorted(lv.items())),
        'highFrequencyEntries': sum(1 for ys in ents.values() if len(ys) >= 2),
        'excluded': dict(sorted(ex.items())),
    }


# ---------------- 驗證 ----------------
def layer_payload(doc):
    """核准雜湊涵蓋的欄位：學生端看得到的全部對照內容 (年度、大題、來源、位置、詞條、層級、候選字義)。"""
    return [{k: r[k] for k in ('id', 'senseId', 'year', 'part', 'origin', 'where', 'links')} for r in doc['records']]


def records_hash(doc):
    return sha256(canonical_json({'crosswalkId': doc['crosswalkId'], 'rulesVersion': doc['rulesVersion'],
                                  'source': {'commit': doc['source']['commit'], 'lexicon': doc['source']['lexicon']['sha256']},
                                  'records': layer_payload(doc)}).encode())


def validate(doc, ents):
    """結構及與本站資料一致性檢查；回傳錯誤清單 (空＝通過)。ents：load_target／target_from_build 的結果。"""
    errs = []
    if doc.get('format') != 'vocab6000-lab/gsat-crosswalk' or doc.get('formatVersion') != 1:
        errs.append('format：不是對照檔格式 1')
    if doc.get('crosswalkId') != CROSSWALK_ID:
        errs.append(f'crosswalkId 應為 {CROSSWALK_ID}')
    seen = set()
    canon_links = {}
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
        if not r.get('links'):
            errs.append(f'{rid}：沒有對照詞條')
        for l in r.get('links') or []:
            eid = l.get('entryId')
            e = ents.get(eid)
            if not e:
                errs.append(f'{rid}：詞條 {eid} 不在官方詞表')
                continue
            if norm(r.get('headword')) not in {norm(e['headword']), *(norm(f) for f in e['forms'] if f)}:
                errs.append(f'{rid}：詞頭 {r.get("headword")} 與 {eid} 不相符')
            if l.get('level') == 'pos':
                if not l.get('senses'):
                    errs.append(f'{rid}：詞性層沒有候選字義')
                for sid in l.get('senses') or []:
                    if sid not in e['senses']:
                        errs.append(f'{rid}：候選字義 {sid} 不是本站已核准字義')
                    elif not set(pos_groups(e['senses'][sid])) & set(r.get('gsatPos') or []):
                        errs.append(f'{rid}：候選字義 {sid} 詞性與原題義不符')
            elif l.get('level') == 'headword':
                if any(set(pos_groups(p)) & set(r.get('gsatPos') or []) for p in e['senses'].values()):
                    errs.append(f'{rid}：{eid} 有詞性相符的字義，應為 pos 層')
            else:
                errs.append(f'{rid}：層級 {l.get("level")} 本版不允許 (sense 層須經 G3 核准)')
        canon_links.setdefault(r.get('canonical'), set()).add(canonical_json(sorted((l['entryId'], l['level']) for l in r.get('links') or [])))
    for c, v in canon_links.items():
        if len(v) > 1:
            errs.append(f'{c}：同一個 canonical 原題義對照到不同詞條或層級')
    for x in doc.get('excluded') or []:
        if x.get('reason') not in EXCLUDE_REASONS:
            errs.append(f'{x.get("id")}：排除原因錯誤')
        if x.get('id') in seen:
            errs.append(f'{x.get("id")}：同時出現在對照及排除清單')
    if doc.get('records') is not None and doc.get('counts') != summarize(doc['records'], doc.get('excluded') or []):
        errs.append('counts 與紀錄不一致 (請重新產生)')
    return errs


def load_approval(content_dir):
    p = Path(content_dir) / 'crosswalk' / APPROVAL_NAME
    return json.loads(p.read_text(encoding='utf-8')) if p.exists() else None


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
    if appr.get('recordsHash') != records_hash(doc):
        probs.append('對照內容已變更，核准雜湊不符 (須重新抽查核准)')
    if appr.get('recordCount') != len(doc.get('records') or []):
        probs.append('核准筆數不符')
    layers = appr.get('layers') or []
    if sorted(layers) != sorted(LAYERS):
        probs.append(f'本版只能一起核准 {"、".join(LAYERS)} 層')
    return (layers if not probs else []), probs


def runtime_doc(doc, layers):
    """執行期精簡格式：只含核准層級；詞條 → [[年度, 大題序, 來源序, 位置文字, 層級碼, 紀錄 ID]]。"""
    by_entry = {}
    for r in doc['records']:
        for l in r['links']:
            if l['level'] not in layers:
                continue
            by_entry.setdefault(l['entryId'], []).append([r['year'], PART_CODES.index(r['part']), ORIGIN_CODES.index(r['origin']),
                                                          where_text(r['where']), 'hp'.index(l['level'][0]), r['id']])
    rows = [[eid, sorted(v, key=lambda x: (x[0], x[5]))] for eid, v in sorted(by_entry.items())]
    return {
        'format': 'vocab6000-lab/gsat-crosswalk-runtime', 'formatVersion': 1, 'crosswalkId': doc['crosswalkId'],
        'version': records_hash(doc)[:12], 'rulesVersion': doc['rulesVersion'], 'layers': list(layers), 'years': list(YEARS),
        'levels': ['headword', 'pos'], 'parts': [list(p) for p in PARTS], 'origins': [list(o) for o in ORIGINS],
        'source': {'title': 'GSAT Vocabulary Lab 111～115 學測字庫', 'commit': doc['source']['commit'][:7],
                   'records': doc['counts']['records']},
        'entries': rows,
    }
