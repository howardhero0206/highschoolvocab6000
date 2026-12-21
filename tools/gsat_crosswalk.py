#!/usr/bin/env python3
"""歷屆學測對照 (GSAT 111～115) 工具

用法 (repo 根目錄)：
  python3 tools/gsat_crosswalk.py generate --gsat <gsatvocabulary/lab> [--commit <sha>]
      由 GSAT Vocabulary Lab 快照 (只讀) 及本站 data/ 產生 content/crosswalk/gsat-111-115.json
  python3 tools/gsat_crosswalk.py check --gsat <gsatvocabulary/lab>
      重新產生並與對照檔逐位元組比對 (CI 以固定 commit 唯讀取得 GSAT)
  python3 tools/gsat_crosswalk.py verify
      不需要 GSAT：結構、ID、詞頭、候選字義及詞性與本站 data/ 一致、核准紀錄雜湊
  python3 tools/gsat_crosswalk.py approve --by "Howard Chang" --at <ISO 時間> --items <抽查項目 JSON> --spot-check <抽查結果 JSON> [--base <送審原版>] [--dry-run]
      依 Howard 抽查核准寫入 content/crosswalk/HOWARD_GSAT_CROSSWALK_APPROVAL.json (只能由 Claude 依 Howard 明確指示執行)
      抽查項目 JSON：pack 產生 (sheet、sheetSha256、recordsHash、items[no,id,entryId])；抽查結果 JSON：同一份清單加上 result：pass｜dropped｜fail。
      會拒絕：判定空白、重複、缺漏或多出、題號存在但詞條 ID 錯誤、抽查版本不符、仍有待 Howard 決定的出處。
      dropped＝Howard 判定不對照，須先記錄在 content/crosswalk/HOWARD_GSAT_CROSSWALK_OVERRIDES.json 並重新 generate；
      承接剔除前的抽查時加 --base：把剔除加回目前版本重建原版，雜湊須與抽查表相同 (其他變更須另行複審)
  python3 tools/gsat_crosswalk.py spot --items <抽查項目> --spot-check <抽查結果> [--base <送審原版>] --out <對照檔>
      只核對抽查結果能否用於指定版本 (含承接)，不寫入；歷史紀錄見 content/crosswalk/history/
  python3 tools/gsat_crosswalk.py diff --base <舊版對照檔> [--csv <輸出>]
      兩版對照檔逐筆差異 (複審用)
  python3 tools/gsat_crosswalk.py pack --gsat <gsatvocabulary/lab> --out <資料夾>
      產生 Howard 抽查表 (詞頭／詞性層) 及 ChatGPT 字義層審查包 (輸出到 repo 以外)
  python3 tools/gsat_crosswalk.py import-senses --base <送審版對照檔> --review <G2 審查結果資料夾> [--rereview <定向複核 CSV>] [--howard <Howard 判定 JSON>]
      匯入字義層審查 (G3)：ChatGPT 逐筆判定 (6 個 PART CSV)＋定向複核改判＋Howard 判定 → content/crosswalk/GSAT_SENSE_REVIEW.json
      會拒絕：前 14 欄 (出處、候選字義等) 與送審版不符、判定或 senseId 不合法 (MATCH 必須是候選之一)、單位重複或缺漏、仍有 NEED-HOWARD。
      匯入後執行 generate 套用 (POS-WRONG 須先由 Howard 決定移出詞性層)。
本工具只讀 GSAT Vocabulary Lab，絕不修改或推送該 repo。
"""
import argparse
import csv
import io
import json
import random
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import crosswalk_lib as X  # noqa: E402

ROOT = X.ROOT


def git_commit(lab):
    try:
        return subprocess.run(['git', '-C', str(lab), 'rev-parse', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()
    except Exception:
        return None


def load_doc(p=X.CROSSWALK_PATH):
    return json.loads(Path(p).read_text(encoding='utf-8'))


def cmd_generate(a, write=True):
    commit = a.commit or git_commit(a.gsat)
    if not commit or len(commit) != 40:
        sys.exit('需要 GSAT 快照的完整 commit (--commit 或 git 資料夾)。')
    content = Path(a.out).parent.parent
    try:
        doc = X.generate(a.gsat, a.data, commit, X.load_overrides(content), X.load_review(content), X.load_sense_review(content))
    except ValueError as e:
        sys.exit(f'✗ 無法產生對照檔：{e}')
    errs = X.validate(doc, X.load_target(a.data), content)
    if errs:
        print(*errs[:30], sep='\n')
        sys.exit(f'✗ 對照檔驗證失敗 {len(errs)} 項')
    b = X.dumps_file(doc)
    if write:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_bytes(b)
        c = doc['counts']
        sn = c.get('sense')
        sx = f"；字義判定 match {sn['matchLinks']}、no-match {sn['noMatchLinks']} (考題字義 {sn['confirmedSenses']} 個)" if sn else ''
        print(f"已產生 {a.out}：GSAT {c['records']} 筆出處 → 對照 {c['linkedRecords']} 筆 (詞性相符 {c['posRecords']}、只有詞頭 {c['headwordOnlyRecords']}、"
              f"待 Howard 決定 {c['pendingRecords']})，本站 {c['linkedEntries']} 詞條、歷屆高頻 {c['highFrequencyEntries']}；排除 {c['excluded']}{sx}")
    return doc, b


def cmd_check(a):
    cur = Path(a.out).read_bytes()
    pinned = json.loads(cur)['source']
    lex = Path(a.gsat) / 'data' / 'lexicon.json'
    if X.file_sha256(lex) != pinned['lexicon']['sha256']:
        sys.exit(f"✗ GSAT 快照與對照檔固定的版本不同 (對照檔 commit {pinned['commit'][:7]})；請以該 commit 唯讀取得後再檢查。")
    a.commit = pinned['commit']
    _, b = cmd_generate(a, write=False)
    if b != cur:
        sys.exit('✗ 對照檔與重新產生的結果不同 (本站教材或 GSAT 快照已變更？請執行 generate 並重新抽查核准)。')
    print(f'✓ 對照檔可由 GSAT {a.commit[:7]} 及本站 data/ 逐位元組重現')


def cmd_verify(a):
    doc = load_doc(a.out)
    content = Path(a.out).parent.parent
    errs = X.validate(doc, X.load_target(a.data), content)
    layers, probs = X.approval_status(doc, X.load_approval(content))
    if errs or probs:
        print(*(errs[:30] + probs), sep='\n')
        sys.exit(f'✗ 對照檔驗證失敗 {len(errs) + len(probs)} 項')
    c = doc['counts']
    state = f'已核准 {"、".join(layers)} 層 (學生端顯示)' if layers else '尚未核准 (學生端維持「建置中」)'
    pend = f"、待 Howard 決定 {c['pendingRecords']} 筆" if c['pendingRecords'] else ''
    sn = c.get('sense')
    pend += f"、字義 match {sn['matchLinks']}／no-match {sn['noMatchLinks']}" if sn else ''
    print(f"✓ 對照檔驗證通過：對照 {c['linkedRecords']} 筆{pend}、本站 {c['linkedEntries']} 詞條、歷屆高頻 {c['highFrequencyEntries']}；"
          f"出處 ID {c['records']} 筆全數覆蓋；雜湊 {X.records_hash(doc)[:12]}；{state}")


def _load_json(p):
    return json.loads(Path(p).read_text(encoding='utf-8'))


def cmd_approve(a):
    """依 Howard 抽查核准 (G1-01)：核對抽查結果與送審版本、抽查項目清單及每筆 recordId＋entryId；承接舊抽查時重建原版比對。"""
    if a.by not in X.APPROVERS:
        sys.exit('核准者必須是 Howard Chang。')
    doc = load_doc(a.out)
    content = Path(a.out).parent.parent
    errs = X.validate(doc, X.load_target(a.data), content)
    if errs:
        sys.exit(f'✗ 對照檔驗證失敗，不能核准：{errs[:5]}')
    sheet, spot = _load_json(a.items), _load_json(a.spot_check)
    base = _load_json(a.base) if a.base else None
    r = X.check_spot(doc, sheet, spot, base)
    fails = [x for x in spot.get('items') or [] if x.get('result') == 'fail']
    probs = list(r['problems'])
    if fails and not a.allow_issues:
        probs.append(f'抽查有 {len(fails)} 筆未通過，先修正後重新抽查 (或依 Howard 指示加 --allow-issues 並在 noteZh 說明)。')
    for c in r['changes'][:40]:
        print('  變更', *c)
    if probs:
        print(*probs, sep='\n')
        sys.exit(f'✗ 不能核准：{len(probs)} 項問題' + (f' (另有 {len(r["changes"])} 項跨版本變更需複審)' if r['changes'] else ''))
    rec = {
        'format': 'vocab6000-lab/gsat-crosswalk-approval', 'formatVersion': 2, 'crosswalkId': doc['crosswalkId'],
        'rulesVersion': doc['rulesVersion'], 'layers': list(X.doc_layers(doc)), 'hashVersion': X.HASH_VERSION,
        'recordsHash': X.records_hash(doc), 'recordCount': len(doc['records']),
        'source': {'commit': doc['source']['commit'], 'lexiconSha256': doc['source']['lexicon']['sha256'],
                   'recordIds': doc['source']['lexicon']['recordIds']},
        'approvedBy': a.by, 'approvedAt': a.at,
        'spotCheck': {'sheet': sheet.get('sheet'), 'sheetSha256': sheet.get('sheetSha256'), 'sheetRecordsHash': sheet.get('recordsHash'),
                      'sheetHashVersion': sheet.get('hashVersion', 1), 'mode': r['mode'],
                      'baseRecordsHash': X.records_hash(base, sheet.get('hashVersion', 1)) if base else None,
                      'items': len(spot.get('items') or []), 'passed': r['counts']['pass'], 'dropped': r['counts']['dropped'],
                      'issues': fails, 'decidedBy': a.by},
        'noteZh': a.note or ('Howard 抽查詞頭／詞性／字義層通過，核准學生端顯示 (方案 A 第二段)。' if doc.get('senseReview') else
                             'Howard 抽查詞頭／詞性層通過，核准學生端顯示 (方案 A 第一段)。字義層另經 ChatGPT 判定及 Howard 抽查後才加入。'),
    }
    if a.dry_run:
        print(f'✓ 檢查通過 (未寫入)：{r["mode"]}，{rec["recordCount"]} 筆、雜湊 {rec["recordsHash"][:12]}')
        return
    p = Path(a.out).parent / X.APPROVAL_NAME
    p.write_text(json.dumps(rec, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'已寫入 {p}：{rec["recordCount"]} 筆、雜湊 {rec["recordsHash"][:12]}')


def cmd_spot(a):
    """只核對抽查結果能否用於指定版本 (含承接)；不驗證對照檔規則、不寫入。用於歷史紀錄 (history/) 及複審。"""
    r = X.check_spot(load_doc(a.out), _load_json(a.items), _load_json(a.spot_check), _load_json(a.base) if a.base else None)
    for c in r['changes'][:60]:
        print('  變更', *c)
    print(*r['problems'], sep='\n')
    print(f"{'✓ 可承接／可用' if not r['problems'] else '✗ 不能用於核准'}：模式 {r['mode']}，判定 {r['counts']}，跨版本變更 {len(r['changes'])} 項")
    if r['problems']:
        sys.exit(1)


def cmd_diff(a):
    """兩版對照檔的逐筆差異 (複審用)：輸出 CSV。"""
    old, new = _load_json(a.base), load_doc(a.out)
    rows = X.diff_docs(old, new)
    w = csv.writer(sys.stdout if not a.csv else open(a.csv, 'w', newline='', encoding='utf-8-sig'))
    w.writerow(['GSAT 紀錄', '類別', '欄位', '原值', '新值'])
    for rid, kind, field, va, vb in rows:
        w.writerow([rid, kind, field, json.dumps(va, ensure_ascii=False), json.dumps(vb, ensure_ascii=False)])
    if a.csv:
        print(f'{len(rows)} 項差異 → {a.csv}')


# ---------------- 字義層匯入 (G3) ----------------
G2_JUDGE = {'MATCH': 'match', 'NO-MATCH': 'no-match', 'POS-WRONG': 'pos-wrong', 'NEED-HOWARD': 'need-howard'}
G2_COLS = 17        # 送審包欄位數；前 14 欄是送審內容 (不得修改)，後 3 欄是判定、senseId、理由


def _read_csv(p):
    with open(p, encoding='utf-8-sig', newline='') as f:
        return list(csv.reader(f))


def _cands(text):
    return [ln.split('｜')[0].strip() for ln in (text or '').split('\n') if ln.strip()]


def import_senses(base, review_dir, rereview=None, howard=None):
    """G2 審查結果 → 字義審查紀錄 (純函式)。base：送審版對照檔；review_dir：6 個 PART CSV；
    rereview：定向複核 CSV (只改判列出的單位)；howard：Howard 判定 JSON (NEED-HOWARD 及其他 Howard 決定)。回傳 (紀錄, 問題清單)。"""
    probs, inputs = [], []
    links = {}
    for r in base['records']:
        for l in r['links']:
            if l['level'] == 'pos':
                links.setdefault((r['canonical'], l['entryId']), []).append(l['senses'])
    files = sorted(Path(review_dir).glob('GSAT字義審查_PART*.csv'))
    if not files:
        probs.append(f'{review_dir} 沒有 GSAT字義審查_PART*.csv')
    items, order = {}, []
    for f in files:
        rows = _read_csv(f)
        inputs.append({'role': 'chatgpt-g2', 'file': f.name, 'sha256': X.file_sha256(f), 'rows': len(rows) - 1})
        if not rows or len(rows[0]) != G2_COLS:
            probs.append(f'{f.name}：欄位數應為 {G2_COLS}')
            continue
        for i, row in enumerate(rows[1:], 2):
            tag = f'{f.name} 第 {i} 列'
            if len(row) != G2_COLS:
                probs.append(f'{tag}：欄位數錯誤')
                continue
            unit, eid, cands = row[0], row[8], _cands(row[11])
            j, sid, why = G2_JUDGE.get(row[14].strip()), row[15].strip(), row[16].strip()
            k = (unit, eid)
            if k in items:
                probs.append(f'{tag}：{unit} 重複')
                continue
            got = links.get(k)
            if not got:
                probs.append(f'{tag}：{unit}→{eid} 不是送審版的詞性層對照')
            elif any(c != cands for c in got) or int(row[10] or -1) != len(cands):
                probs.append(f'{tag}：{unit} 的候選字義與送審版不同')
            if j is None:
                probs.append(f'{tag}：判定 {row[14]!r} 不合法')
            if j == 'match' and sid not in cands:
                probs.append(f'{tag}：MATCH 的 senseId {sid!r} 不是候選之一')
            if j in ('no-match', 'pos-wrong') and sid:
                probs.append(f'{tag}：{row[14]} 不能填 senseId')
            if not why:
                probs.append(f'{tag}：缺少理由')
            x = {'unit': unit, 'entryId': eid, 'judgment': j, 'source': 'chatgpt-g2', 'reasonZh': why, '_cands': cands}
            if j == 'match':
                x['senseId'] = sid
            items[k] = x
            order.append(k)
    missing = sorted(set(links) - set(items))
    if missing:
        probs.append(f'送審版有 {len(missing)} 個詞性層審查單位沒有判定：{missing[:5]}')
    by_unit = {}
    for k in items:
        by_unit.setdefault(k[0], []).append(k)

    def change(unit, j, sid, why, src, tag):
        ks = by_unit.get(unit) or []
        if len(ks) != 1:
            probs.append(f'{tag}：{unit} 找不到唯一的審查單位')
            return
        x = items[ks[0]]
        if j not in ('match', 'no-match', 'pos-wrong'):
            probs.append(f'{tag}：{unit} 判定 {j!r} 不合法')
            return
        if j == 'match' and sid not in x['_cands']:
            probs.append(f'{tag}：{unit} 的 senseId {sid!r} 不是候選之一')
            return
        if j != 'match' and sid:
            probs.append(f'{tag}：{unit} {j} 不能有 senseId')
            return
        prev = {k: x[k] for k in ('judgment', 'senseId', 'source') if k in x}
        x.pop('senseId', None)
        x.update(judgment=j, source=src, reasonZh=why, previous=prev)
        if j == 'match':
            x['senseId'] = sid
    if rereview:
        rows = _read_csv(rereview)
        inputs.append({'role': 'chatgpt-rereview', 'file': Path(rereview).name, 'sha256': X.file_sha256(rereview), 'rows': len(rows) - 1})
        for i, row in enumerate(rows[1:], 2):
            if len(row) < 16 or not row[13].strip():
                probs.append(f'定向複核第 {i} 列：判定空白')
                continue
            change(row[2], G2_JUDGE.get(row[13].strip()), row[14].strip(), row[15].strip(), 'chatgpt-rereview', f'定向複核第 {i} 列')
    hw = None
    if howard:
        h = json.loads(Path(howard).read_text(encoding='utf-8'))
        inputs.append({'role': 'howard', 'file': Path(howard).name, 'sha256': X.file_sha256(howard), 'rows': len(h.get('items') or [])})
        if h.get('decidedBy') not in X.APPROVERS or not h.get('decidedAt') or not h.get('decisionZh'):
            probs.append('Howard 判定須有 decidedBy＝Howard Chang、decidedAt、decisionZh')
        hw = {k: h.get(k) for k in ('decidedBy', 'decidedAt', 'decisionZh')}
        for i, x in enumerate(h.get('items') or [], 1):
            change(x.get('unit'), G2_JUDGE.get(str(x.get('judgment')), x.get('judgment')), x.get('senseId') or '', x.get('reasonZh') or '', 'howard', f'Howard 判定第 {i} 項')
    left = [k[0] for k, x in items.items() if x['judgment'] == 'need-howard']
    if left:
        probs.append(f'仍有 {len(left)} 個 NEED-HOWARD 未經 Howard 判定：{left[:5]}')
    out = []
    for k in sorted(items):
        x = {kk: v for kk, v in items[k].items() if kk != '_cands'}
        out.append({kk: x[kk] for kk in ('unit', 'entryId', 'judgment', 'senseId', 'source', 'reasonZh', 'previous') if kk in x})
    rec = {'format': 'vocab6000-lab/gsat-sense-review', 'formatVersion': 1, 'crosswalkId': X.CROSSWALK_ID,
           'basedOn': {'hashVersion': 2, 'recordsHash': X.records_hash(base, 2), 'posLinks': len(links)},
           'ruleZh': '每個詞性層對照以 GSAT canonical 原題義為審查單位：match＝考題用的本站字義 (須為候選之一)、no-match＝本站未收錄考題用的字義、'
                     'pos-wrong＝原題詞性有誤 (須由 Howard 決定移出詞性層)。ChatGPT 逐筆判定，定向複核及 Howard 判定保留原判定 (previous)。',
           'reviewedBy': 'ChatGPT', 'inputs': inputs}
    if hw:
        rec['howard'] = hw
    rec['counts'] = {'units': len(out), **{j: sum(1 for x in out if x['judgment'] == j) for j in X.SENSE_JUDGMENTS}}
    rec['items'] = out
    return rec, probs


def dumps_sense_review(rec):
    head = json.dumps({k: v for k, v in rec.items() if k != 'items'}, ensure_ascii=False, indent=1)
    body = ',\n'.join('  ' + json.dumps(x, ensure_ascii=False) for x in rec['items'])
    return (head[:-2] + ',\n "items": [\n' + body + '\n ]\n}\n').encode()


def cmd_import_senses(a):
    base = _load_json(a.base)
    rec, probs = import_senses(base, a.review, a.rereview, a.howard)
    rec['basedOn']['path'] = Path(a.base).resolve().relative_to(ROOT).as_posix() if Path(a.base).resolve().is_relative_to(ROOT) else Path(a.base).name
    probs += X.sense_review_problems(rec)
    if probs:
        print(*probs[:40], sep='\n')
        sys.exit(f'✗ 不能匯入：{len(probs)} 項問題')
    out = Path(a.out).parent / X.SENSE_REVIEW_NAME
    out.write_bytes(dumps_sense_review(rec))
    print(f"已寫入 {out}：{rec['counts']} (送審版 {rec['basedOn']['recordsHash'][:12]})")


# ---------------- 審查包 ----------------
def _text_index(data_dir):
    """本站字義中文及第一句例句 (審查用)。"""
    out = {}
    for n in range(1, 7):
        sp = Path(data_dir) / 'levels' / f'L{n}' / 'summary.json'
        tp = Path(data_dir) / 'levels' / f'L{n}' / 'text.json'
        if not sp.exists():
            continue
        S = json.loads(sp.read_text(encoding='utf-8'))
        T = json.loads(tp.read_text(encoding='utf-8')).get('senses', {}) if tp.exists() else {}
        for no, _c, forms, senses in S['entries']:
            eid = f'CEEC108-L{n}-{str(no).zfill(4)}'
            for sn, fn, pos, mz, *rest in senses:
                sid = f'{eid}-S{str(sn).zfill(3)}'
                o = rest[0] if rest else {}
                t = T.get(sid) or [None]
                ex = t[0] if t and t[0] else None
                out[sid] = {'pos': pos, 'meaningZh': mz, 'kind': '熟字僻義' if o.get('rare') else '一般字義',
                            'example': ex[1] if ex else '', 'exampleZh': ex[2] if ex else ''}
    return out


def _gsat_index(lab):
    lex = json.loads((Path(lab) / 'data' / 'lexicon.json').read_text(encoding='utf-8'))
    senses = {}
    for e in lex['entries']:
        for s in e['senses']:
            senses[s['senseId']] = s
    return senses


def _bigrams(s):
    import re
    s = re.sub(r'[^\u4e00-\u9fff]', '', s or '')
    return {s[i:i + 2] for i in range(len(s) - 1)} | set(s)


def _sim(a, b):
    A, B = _bigrams(a), _bigrams(b)
    return len(A & B) / len(A | B) if A and B else 0.0


def _write_xlsx(path, sheets):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation
    wb = Workbook()
    wb.remove(wb.active)
    for name, header, rows, widths, choice_col in sheets:
        ws = wb.create_sheet(name)
        ws.append(header)
        for r in rows:
            ws.append(r)
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[ws.cell(1, i).column_letter].width = w
        for c in ws[1]:
            c.font = Font(bold=True, color='FFFFFF')
            c.fill = PatternFill('solid', fgColor='203D63')
            c.alignment = Alignment(wrap_text=True, vertical='center')
        for row in ws.iter_rows(min_row=2):
            for c in row:
                c.alignment = Alignment(wrap_text=True, vertical='top')
        ws.freeze_panes = 'A2'
        if choice_col:
            col, opts = choice_col
            dv = DataValidation(type='list', formula1='"' + ','.join(opts) + '"', allow_blank=True)
            ws.add_data_validation(dv)
            dv.add(f'{col}2:{col}{len(rows) + 1}')
    wb.save(path)


def cmd_pack(a):
    doc = load_doc(a.out_file)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    gs = _gsat_index(a.gsat)
    vt = _text_index(a.data)
    ents = X.load_target(a.data)
    part = dict(X.PARTS)
    origin = dict(X.ORIGINS)

    def gsat_cols(r):
        s = gs.get(r['senseId']) or {}
        return [s.get('posRaw') or '', s.get('meaning') or s.get('gloss') or '', (s.get('example') or {}).get('en', ''), (s.get('example') or {}).get('zh', '')]

    def ent_cols(eid):
        e = ents[eid]
        return [eid, e['headword'], f"Level {e['level']}", e['officialPos']]

    # ---- Howard 抽查表 (詞頭／詞性層)：全部詞性不符、全部詞形排除、同形詞頭、隨機 30 個詞條 (固定種子) ----
    rng = random.Random(a.seed)
    rows, items = [], []
    hw = [r for r in doc['records'] if all(l['level'] == 'headword' for l in r['links'])]
    infl = [x for x in doc['excluded'] if x['reason'] == 'inflection']
    multi = [r for r in doc['records'] if len(r['links']) > 1 or len({l['entryId'] for l in r['links']}) > 1]
    by_entry = {}
    for r in doc['records']:
        for l in r['links']:
            by_entry.setdefault(l['entryId'], []).append(r)
    special_ids = {r['id'] for r in hw + multi}
    pool = sorted(eid for eid, rs in by_entry.items() if not any(r['id'] in special_ids for r in rs))
    picked = sorted(rng.sample(pool, min(a.sample_entries, len(pool))))
    # Claude 備註 (只供 Howard 參考，判定由 Howard 決定)：拼字相同但不是同一個字的情形
    notes = {
        ('bound', None): '建議不通過：原題 bound (adj. 前往…的、必定的) 是 bind 的過去分詞，與本站 bound (跳躍／界限) 拼字相同但不是同一個字。',
        ('ground', None): '建議不通過：原題 ground (adj. 磨碎的) 是 grind 的過去分詞，與本站 ground (地面) 拼字相同但不是同一個字。',
        ('content', 'content(ment)'): '建議不通過：原題「含量」是 content (內容) 的字義，不是 content(ment) (滿足)。',
        ('content', 'content'): '建議通過：原題「含量」對應本站 content (內容；含量)。',
    }

    def note_of(r, l, label):
        h = ents[l['entryId']]['headword']
        n = notes.get((r['headword'], h)) or notes.get((r['headword'], None))
        if n:
            return n
        if l['level'] == 'headword':
            return '建議通過：同一個字，本站只收其他詞性 (學生端標示「詞頭相符 (詞性不同)」)。'
        return ''
    groups = [('詞性不符 (只有詞頭相符)', hw), ('同形詞頭 (對到多個詞條)', multi)]
    groups.append(('隨機抽查 (5%)', [r for eid in picked for r in by_entry[eid]]))
    n = 0
    for label, rs in groups:
        for r in rs:
            for l in r['links']:
                n += 1
                cand = '；'.join(f"{sid[-4:]} {vt[sid]['pos']} {vt[sid]['meaningZh']}" for sid in l.get('senses') or [])
                rows.append([n, label, r['id'], r['year'], part[r['part']], X.where_text(r['where']), origin[r['origin']], r['headword'],
                             *gsat_cols(r)[:2], *ent_cols(l['entryId']), '詞性相符' if l['level'] == 'pos' else '只有詞頭相符', cand, note_of(r, l, label), '', ''])
                items.append({'no': n, 'id': r['id'], 'entryId': l['entryId'], 'group': label})
    for x in infl:
        n += 1
        s = gs.get(f"{x['id']}-O") or {}
        rows.append([n, '詞形不同 (排除，不對照)', x['id'], x['year'], '', '', '', x['headword'], s.get('posRaw') or '', s.get('meaning') or '',
                     '；'.join(x.get('near') or []), '、'.join(ents[e]['headword'] for e in x.get('near') or []), '', '', '不對照 (X-5)', '',
                     '建議通過：只有詞形不同，依 X-5 不對照 (確認排除即可)。', '', ''])
        items.append({'no': n, 'id': x['id'], 'entryId': None, 'group': '詞形不同 (排除，不對照)'})
    header = ['序號', '抽查類別', 'GSAT 紀錄', '學年度', '大題', '位置', '來源', 'GSAT 詞頭', '原題詞性', '原題義 (GSAT)',
              '本站詞條 ID', '本站詞頭', '級別', '官方詞性', '對照層級', '詞性相符的本站字義 (候選)', 'Claude 備註 (供參考)', '判定 (通過／不通過)', '說明']
    sheet = out / 'Howard_抽查表_詞頭詞性層.xlsx'
    _write_xlsx(sheet, [('抽查', header, rows, [6, 16, 12, 7, 10, 18, 10, 14, 8, 22, 18, 14, 8, 10, 12, 40, 36, 12, 24], ('R', ['通過', '不通過']))])
    (out / 'Howard_抽查表_項目.json').write_text(json.dumps({'sheet': sheet.name, 'sheetSha256': X.file_sha256(sheet), 'seed': a.seed,
                                                        'hashVersion': X.HASH_VERSION, 'recordsHash': X.records_hash(doc), 'items': items}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'Howard 抽查表：{n} 列 (詞性不符 {len(hw)}、同形詞頭 {len(multi)}、隨機 {len(picked)} 詞條、詞形排除 {len(infl)}) → {sheet}')

    # ---- ChatGPT 字義層審查包：詞性相符的紀錄，以 canonical 原題義為審查單位，依年度分包 ----
    units = {}
    for r in doc['records']:
        if r.get('pending') or not any(l['level'] == 'pos' for l in r['links']):    # 待 Howard 決定的出處不送字義審查
            continue
        units.setdefault(r['canonical'], []).append(r)
    parts = {}
    for cid, rs in units.items():
        first = min(rs, key=lambda r: (r['year'], r['id']))
        parts.setdefault(first['year'], []).append((cid, sorted(rs, key=lambda r: (r['year'], r['id']))))
    plan = []
    for y in sorted(parts):
        us = sorted(parts[y], key=lambda u: u[1][0]['id'])
        if len(us) > a.max_per_part:
            k = (len(us) + a.max_per_part - 1) // a.max_per_part
            size = (len(us) + k - 1) // k
            for i in range(k):
                plan.append((f'{y}-{chr(65 + i)}', us[i * size:(i + 1) * size]))
        else:
            plan.append((str(y), us))
    header2 = ['審查單位', '包', '出處紀錄 (年度 大題 位置 來源)', 'GSAT 詞頭', '原題詞性', '原題義 (GSAT)', 'GSAT 例句 (參考)', 'GSAT 例句中文',
               '本站詞條 ID', '本站詞頭', '候選數', '候選字義 (senseId｜詞性｜中文｜類別｜第一句例句)', '機器建議 (僅供參考)', '建議分數',
               '判定 (MATCH／NO-MATCH／POS-WRONG／NEED-HOWARD)', '對應 senseId (MATCH 才填)', '理由 (一句)']
    summary = []
    all_rows = []
    for no, (pid, us) in enumerate(plan, 1):
        prow = []
        for cid, rs in us:
            r0 = rs[0]
            g = gsat_cols(r0)
            for l in r0['links']:
                if l['level'] != 'pos':
                    continue
                cands = l['senses']
                scored = sorted(((_sim(g[1], vt[s]['meaningZh']), s) for s in cands), key=lambda x: (-x[0], x[1]))
                cand_text = '\n'.join(f"{s}｜{vt[s]['pos']}｜{vt[s]['meaningZh']}｜{vt[s]['kind']}｜{vt[s]['example']}" for s in cands)
                srcs = '\n'.join(f"{r['year']} {part[r['part']]} {X.where_text(r['where'])} ({origin[r['origin']]}) [{r['id']}]" for r in rs)
                prow.append([cid, pid, srcs, r0['headword'], g[0], g[1], g[2], g[3], l['entryId'], ents[l['entryId']]['headword'], len(cands),
                             cand_text, scored[0][1], round(scored[0][0], 2), '', '', ''])
        name = f'GSAT字義審查_PART{no:02d}_{pid}'
        with open(out / f'{name}.csv', 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.writer(f)
            w.writerow(header2)
            w.writerows(prow)
        summary.append((no, pid, len(us), len(prow)))
        all_rows.append((f'PART{no:02d}_{pid}', prow))
    _write_xlsx(out / 'GSAT字義審查_全部.xlsx', [(nm, header2, rw, [16, 8, 34, 14, 8, 22, 40, 30, 18, 12, 6, 70, 22, 8, 20, 22, 30], ('O', ['MATCH', 'NO-MATCH', 'POS-WRONG', 'NEED-HOWARD'])) for nm, rw in all_rows])
    readme = [
        '# GSAT 111～115 歷屆學測對照：字義層審查說明 (ChatGPT)', '',
        f'對照檔：content/crosswalk/gsat-111-115.json (雜湊 {X.records_hash(doc)[:12]})；GSAT 快照 {doc["source"]["commit"][:7]}。', '',
        '## 要判定什麼',
        '每一列是一個「原題義」(GSAT 原題的實際用法，跨年度相同的已合併)。請判定它對應到本站哪一個已核准字義。', '',
        '| 判定 | 意義 | 對應 senseId |', '|---|---|---|',
        '| MATCH | 原題義與候選中的某一個本站字義實際相同 | 必填，必須是候選之一 |',
        '| NO-MATCH | 候選都不是這個意思 (本站沒有收錄這個字義) | 空白 |',
        '| POS-WRONG | 原題義的詞性標示有誤，不應視為詞性相符 | 空白 |',
        '| NEED-HOWARD | 無法判斷，需要 Howard 決定 | 可填建議 |', '',
        '## 規則',
        '- 只看原題義；不得只因拼字或詞性相同就判 MATCH。',
        '- 機器建議只依中文字元重疊排序，可能錯誤，請獨立判斷。',
        '- 不修改任何教材、字義或例句；NO-MATCH 只記錄，不補教材 (Phase 4 已凍結)。',
        '- 理由一句即可，例：「原題為『順利通過』，候選只有『協商』」。',
        '- 交回時保留原欄位與順序，只填最後三欄。', '',
        '## 分包', '', '| PART | 年度 | 審查單位 | 列數 |', '|---|---|---|---|',
        *[f'| PART{no:02d} | {pid} | {u} | {r} |' for no, pid, u, r in summary], '',
        f'合計 {sum(u for _, _, u, _ in summary)} 個審查單位、{sum(r for *_, r in summary)} 列。',
    ]
    (out / 'README_ChatGPT字義審查.md').write_text('\n'.join(readme) + '\n', encoding='utf-8')
    print(f'ChatGPT 字義審查包：{len(plan)} 包、{sum(u for _, _, u, _ in summary)} 個審查單位、{sum(r for *_, r in summary)} 列 → {out}')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    for name in ('generate', 'check', 'verify', 'approve', 'pack', 'diff', 'spot', 'import-senses'):
        p = sub.add_parser(name)
        p.add_argument('--data', default=str(ROOT / 'data'))
        p.add_argument('--out' if name not in ('pack',) else '--out-file', dest='out' if name != 'pack' else 'out_file', default=str(X.CROSSWALK_PATH))
        if name in ('generate', 'check', 'pack'):
            p.add_argument('--gsat', required=True, help='gsatvocabulary 的 lab/ 資料夾 (唯讀)')
            p.add_argument('--commit')
        if name == 'approve':
            p.add_argument('--by', required=True)
            p.add_argument('--at', required=True)
            p.add_argument('--items', required=True, help='抽查項目清單 (pack 產生的 Howard_抽查表_項目.json)')
            p.add_argument('--spot-check', required=True, help='Howard 抽查結果 (同一份清單加上 result)')
            p.add_argument('--base', help='承接舊抽查：抽查當時送審的原版對照檔')
            p.add_argument('--note')
            p.add_argument('--allow-issues', action='store_true')
            p.add_argument('--dry-run', action='store_true', help='只檢查，不寫入核准紀錄')
        if name == 'spot':
            p.add_argument('--items', required=True)
            p.add_argument('--spot-check', required=True)
            p.add_argument('--base')
        if name == 'import-senses':
            p.add_argument('--base', required=True, help='送審版對照檔 (G2 審查包依此產生)')
            p.add_argument('--review', required=True, help='G2 審查結果資料夾 (GSAT字義審查_PART*.csv)')
            p.add_argument('--rereview', help='定向複核 CSV')
            p.add_argument('--howard', help='Howard 判定 JSON')
        if name == 'diff':
            p.add_argument('--base', required=True, help='舊版對照檔')
            p.add_argument('--csv')
        if name == 'pack':
            p.add_argument('--out', required=True)
            p.add_argument('--seed', type=int, default=20261219)
            p.add_argument('--sample-entries', type=int, default=30)
            p.add_argument('--max-per-part', type=int, default=130)
    a = ap.parse_args()
    {'generate': cmd_generate, 'check': cmd_check, 'verify': cmd_verify, 'approve': cmd_approve, 'pack': cmd_pack, 'diff': cmd_diff, 'spot': cmd_spot,
     'import-senses': cmd_import_senses}[a.cmd](a)


if __name__ == '__main__':
    main()
