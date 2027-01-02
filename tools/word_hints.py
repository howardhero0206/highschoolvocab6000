#!/usr/bin/env python3
"""查字時的衍生字提示 (evolutionary → evolution)

學生在分級字庫輸入本站沒有收錄的字時，提示同一詞族的收錄字，點了才改查那個字。對照只有兩個來源：
  1. 已核准教材的「衍生字」(content 各詞條的 derivatives；officialEntryId 以外的字)：直接反查，不需另外審查。
  2. 補充清單 content/hints/word-hints.json：ChatGPT 逐列核對後才匯入；判定 OK 或 CHANGE 的列才會使用。
執行期檔案 data/hints.json 由 tools/build_data.py 輸出。不推測、不在學生端用規則拆字；與題庫無關。

用法：
  python3 tools/word_hints.py import --rows <rows.json> --reviewed <資料夾或 CSV…> [--write]   匯入核對結果 (預設只檢查並列出統計)
  python3 tools/word_hints.py verify                                                         檢查補充清單
"""
import argparse
import csv
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REVIEW_REL = 'hints/word-hints.json'
RUNTIME_REL = 'hints.json'
FORMAT = 'vocab6000-lab/word-hints-review'
RUNTIME_FORMAT = 'vocab6000-lab/word-hints'
VERDICTS = ('OK', 'CHANGE', 'DROP', 'NEED-HOWARD')
WORD_RE = re.compile(r'^[a-z]+(-[a-z]+)*$')
MAX_TARGETS = 2
PREFIXES = ('un', 'in', 'im', 'il', 'ir', 'dis', 're', 'non', 'mis')


def official_forms(official_entries):
    """官方詞形 (小寫) → 顯示用字形；同一字形有多個詞條時取第一個"""
    out = {}
    for e in official_entries:
        for f in e['forms']:
            out.setdefault(f.lower(), f)
    return out


def distance(word, target):
    """同一詞族內的接近程度 (愈小愈近)：只用來排序已核准的對照，不用來推測對照"""
    if word.endswith(target):
        return len(word) - len(target) + 0.3
    if word.find(target) > 0:
        return len(word) - len(target) + 0.4

    def tail(w):
        p = 0
        while p < min(len(w), len(target)) and w[p] == target[p]:
            p += 1
        return (len(w) - p) + (len(target) - p) * 1.2
    best = tail(word)
    for x in PREFIXES:
        if word.startswith(x):
            best = min(best, len(x) + 0.3 + tail(word[len(x):]))
    return best


def contains_stem(word, target):
    return target in word or (len(target) >= 4 and target[-1] in 'ey' and target[:-1] in word)


def pick(word, targets):
    """由近到遠排序，最多兩個；第一個已完整包含在輸入的字裡時只留一個 (unhappiness 只提示 happy)"""
    lst = sorted(targets, key=lambda t: (distance(word, t.lower()), t.lower()))
    return lst[:1] if contains_stem(word, lst[0].lower()) else lst[:MAX_TARGETS]


def from_content(approved, forms):
    """已核准教材的衍生字反查：approved = [(核准的詞形文字清單, derivatives)]；略過本身就是官方詞形的字"""
    rev = {}
    for texts, derivatives in approved:
        for d in derivatives:
            w = str(d.get('word') or '').strip().lower()
            if not WORD_RE.match(w) or w in forms:
                continue
            cand = [t for t in texts if t.lower() in forms and t.lower() != w]
            if cand:
                rev.setdefault(w, set()).add(min(cand, key=lambda t: (distance(w, t.lower()), t.lower())))
    return {w: pick(w, t) for w, t in rev.items()}


def check_review(doc, forms):
    """補充清單檢查；回傳問題清單"""
    if doc.get('format') != FORMAT:
        return ['補充清單格式不符']
    probs, seen = [], set()
    items = doc.get('items') or []
    for x in items:
        w, i = x.get('word', ''), x.get('id')
        if not WORD_RE.match(w):
            probs.append(f'{i} 輸入的字格式不符：{w}')
        if w in seen:
            probs.append(f'{i} 重複：{w}')
        seen.add(w)
        if w in forms:
            probs.append(f'{i} {w} 本身就是收錄的字')
        if x.get('verdict') not in VERDICTS:
            probs.append(f'{i} 判定不符：{x.get("verdict")}')
        if x.get('verdict') in ('OK', 'CHANGE'):
            to = x.get('to') or []
            if not 1 <= len(to) <= MAX_TARGETS or len(set(to)) != len(to):
                probs.append(f'{i} {w} 的提示須為 1～{MAX_TARGETS} 個且不重複')
            probs += [f'{i} {w} 的提示「{t}」不是收錄的字' for t in to if t.lower() not in forms]
    c = Counter(x.get('verdict') for x in items)
    if dict(c) != (doc.get('review') or {}).get('counts'):
        probs.append('判定統計與內容不一致')
    if c.get('NEED-HOWARD'):
        probs.append(f'還有 {c["NEED-HOWARD"]} 列待 Howard 決定')
    return probs


def runtime_doc(approved, official_entries, review):
    """執行期檔案內容；review 為 None (尚未核對) 時只含教材衍生字"""
    forms = official_forms(official_entries)
    words = from_content(approved, forms)
    base = len(words)
    used = 0
    for x in (review or {}).get('items') or []:
        if x['verdict'] in ('OK', 'CHANGE'):
            words[x['word']] = [forms[t.lower()] for t in x['to']]
            used += 1
    table = {w: '/'.join(words[w]) for w in sorted(words)}
    # 核對時刪除的字也要列出：否則 checkers 會被當成 checker 的變化形而又提示 check。教材已有對應的字 (postal → postage) 維持教材的對應
    none = sorted(x['word'] for x in (review or {}).get('items') or [] if x['verdict'] == 'DROP' and x['word'] not in table)
    version = hashlib.sha256(json.dumps([table, none], ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]
    return ({'format': RUNTIME_FORMAT, 'formatVersion': 1, 'version': version, 'none': none, 'words': table},
            {'words': len(table), 'content': base, 'reviewed': used, 'none': len(none), 'version': version})


def load_official_forms():
    d = json.loads((ROOT / 'data/official.json').read_text(encoding='utf-8'))
    i = d['fields'].index('forms')
    return official_forms([{'forms': r[i]} for r in d['entries']])


def cmd_import(a):
    rows = json.loads(Path(a.rows).read_text(encoding='utf-8'))
    src = {r['id']: r for r in rows}
    paths = [p for x in a.reviewed for p in (sorted(Path(x).glob('*PART*.csv')) if Path(x).is_dir() else [Path(x)])]
    forms, got, probs, files = load_official_forms(), {}, [], []
    for p in paths:
        raw = p.read_bytes()
        n = 0
        for r in csv.DictReader(raw.decode('utf-8-sig').splitlines()):
            i, w, v = r['編號'].strip(), r['輸入的字'].strip(), r['判定'].strip().upper()
            n += 1
            if i not in src or src[i]['w'] != w:
                probs.append(f'{p.name} {i} {w} 與送審清單不符')
                continue
            if i in got:
                probs.append(f'{i} 重複交回')
            to = src[i]['hs']
            if v == 'CHANGE':
                to = [t.strip() for t in re.split(r'\s*[/／、]\s*', r['改為'].strip()) if t.strip()]
            item = {'id': i, 'word': w, 'verdict': v, 'to': [forms.get(t.lower(), t) for t in to] if v != 'DROP' else []}
            if v != 'OK' and r['理由'].strip():
                item['reasonZh'] = r['理由'].strip()
            got[i] = item
        files.append({'name': p.name, 'rows': n, 'sha256': hashlib.sha256(raw).hexdigest()})
    missing = [i for i in src if i not in got]
    if missing:
        probs.append(f'還缺 {len(missing)} 列：{missing[:5]}…')
    items = [got[i] for i in sorted(got)]
    doc = {'format': FORMAT, 'formatVersion': 1,
           'review': {'reviewer': 'ChatGPT', 'importedAt': a.date, 'counts': dict(Counter(x['verdict'] for x in items)), 'files': files}, 'items': items}
    probs += check_review(doc, forms)
    print('判定統計：', doc['review']['counts'], '共', len(items), '列')
    print(*(probs[:60] or ['✓ 沒有問題']), sep='\n')
    if probs:
        sys.exit(1)
    if a.write:
        out = ROOT / 'content' / REVIEW_REL
        out.parent.mkdir(parents=True, exist_ok=True)
        head = {k: v for k, v in doc.items() if k != 'items'}
        out.write_text(json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "items": [\n'
                       + ',\n'.join('  ' + json.dumps(x, ensure_ascii=False) for x in items) + '\n ]\n}\n', encoding='utf-8')
        print('已寫入', out.relative_to(ROOT), '；接著執行 python3 tools/build_data.py 及 node tools/build_offline.mjs')


def cmd_verify(_a):
    p = ROOT / 'content' / REVIEW_REL
    if not p.exists():
        print('尚未匯入補充清單 (只使用教材衍生字)')
        return
    probs = check_review(json.loads(p.read_text(encoding='utf-8')), load_official_forms())
    print(*(probs or ['✓ 補充清單檢查通過']), sep='\n')
    sys.exit(1 if probs else 0)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    x = sub.add_parser('import')
    x.add_argument('--rows', required=True)
    x.add_argument('--reviewed', nargs='+', required=True)
    x.add_argument('--date', default=None, help='匯入日期 (YYYY-MM-DD)')
    x.add_argument('--write', action='store_true')
    x.set_defaults(fn=cmd_import)
    sub.add_parser('verify').set_defaults(fn=cmd_verify)
    args = ap.parse_args()
    args.fn(args)
