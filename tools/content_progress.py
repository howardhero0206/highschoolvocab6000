#!/usr/bin/env python3
"""
Phase 3.4：完整教材建置進度及下一批待編寫清單 (全部由官方資料、教材批次、題庫及授權紀錄動態計算，不寫死)

用法 (repo 根目錄)：
  python3 tools/content_progress.py                               在終端機顯示六個級別的進度
  python3 tools/content_progress.py --json out/progress.json      輸出進度 JSON (phase3-content-progress.json)
  python3 tools/content_progress.py --md out/progress.md          輸出 Markdown 摘要
  python3 tools/content_progress.py --next 100 --next-dir out/next [--zip out/next-content-batches.zip]
        各級別依官方 ID 順序，排除已有教材 (含待審區) 的詞條，產生下一批待編寫清單 (JSON + CSV，每級一批)
  --content DIR   以其他教材資料夾計算 (測試用；預設 content/)

定義 (每個 Level 分別統計)：
- 官方詞條數：大考中心官方詞表該級詞條數。
- 已完成教材詞條數：有效教材批次 (不含被 supersedes 取代的批次) 中已有教材的詞條 (不論審查狀態)。
- 已核准詞條數：詞條已核准且至少一個字義已核准 (學生網站可學習)。
- 待審詞條數：有效批次中尚未核准的詞條＋待審區 (content/staging/) 中的詞條。
- 尚未編寫詞條數：官方詞條數 − 已完成教材 − 只在待審區的詞條。
- 已核准字義數、例句數、搭配詞數：只計已核准字義。
- 已核准 Authored 題數；已授權 Derived 題數 (依 quiz-rules.json 授權，含逐題授權雜湊檢查)；
  待審候選題數 (未授權的 Derived 候選題＋尚未核准的 Authored 題)；暫緩題數 (derived-holds＋authored-holds)。
本工具只讀取，不修改任何教材或題庫。
"""
import argparse
import csv
import io
import json
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402
from build_data import rule_authorized  # noqa: E402


def load_active(content_dir):
    docs = [(p, L.load_json(p)) for p in sorted((content_dir / 'batches').glob('L*/*.json'))]
    superseded = {b for _, d in docs for b in d.get('supersedes') or []}
    return [(p, d) for p, d in docs if d.get('batchId') not in superseded]


def staged_entries(content_dir):
    out = {}
    st = content_dir / 'staging'
    if st.exists():
        for p in sorted(st.glob('*/batches/L*/*.json')):
            d = L.load_json(p)
            for e in d.get('entries') or []:
                out.setdefault(e.get('entryId'), d.get('batchId'))
    return out


def compute(content_dir):
    official = L.load_official(content_dir / 'official' / 'Vocabulary6000_CEEC108_official.json'
                               if (content_dir / 'official').exists() else L.OFFICIAL_PATH)
    ents = official['entries']
    active = load_active(content_dir)
    staged = staged_entries(content_dir)
    rules = L.load_json(content_dir / 'quiz-rules.json') if (content_dir / 'quiz-rules.json').exists() else {}
    dholds = L.load_json(content_dir / 'derived-holds.json').get('holds', []) if (content_dir / 'derived-holds.json').exists() else []
    aholds = L.load_json(content_dir / 'authored-holds.json').get('holds', []) if (content_dir / 'authored-holds.json').exists() else []
    lv = {n: dict(level=n, official=0, contentEntries=0, approvedEntries=0, pendingEntries=0, notStartedEntries=0,
                  approvedSenses=0, examples=0, collocations=0, approvedAuthoredQuestions=0, authorizedDerivedQuestions=0,
                  pendingCandidateQuestions=0, pendingAuthoredQuestions=0, pendingDerivedCandidates=0, heldQuestions=0,
                  batches=[]) for n in range(1, 7)}
    for e in ents:
        lv[e['level']]['official'] += 1
    has_content = {}
    for p, d in active:
        n = d.get('level')
        lv[n]['batches'].append(d.get('batchId'))
        for e in d.get('entries') or []:
            has_content[e['entryId']] = n
            lv[n]['contentEntries'] += 1
            senses = [s for s in e.get('senses') or [] if L.is_approved(s)]
            if L.is_approved(e) and senses:
                lv[n]['approvedEntries'] += 1
            else:
                lv[n]['pendingEntries'] += 1
            lv[n]['approvedSenses'] += len(senses)
            lv[n]['examples'] += sum(len(s.get('examples') or []) for s in senses)
            lv[n]['collocations'] += sum(len(s.get('collocations') or []) for s in senses)
    off_level = {e['entryId']: e['level'] for e in ents}
    for eid in staged:
        if eid not in has_content and eid in off_level:
            lv[off_level[eid]]['pendingEntries'] += 1
    for n in lv:
        only_staged = sum(1 for eid in staged if eid not in has_content and off_level.get(eid) == n)
        lv[n]['notStartedEntries'] = lv[n]['official'] - lv[n]['contentEntries'] - only_staged
    for p in sorted((content_dir / 'questions').glob('L*/*.json')):
        for q in L.load_json(p).get('questions') or []:
            n = q.get('officialLevel')
            if L.is_approved(q):
                lv[n]['approvedAuthoredQuestions'] += 1
            elif L.status_of(q) not in ('rejected', 'retired'):
                lv[n]['pendingAuthoredQuestions'] += 1
    excluded = {x.get('questionId') for x in rules.get('exclusions') or [] if x.get('decidedBy') in L.APPROVERS}
    for p in sorted((content_dir / 'derived').glob('L*/*.json')):
        for q in L.load_json(p).get('questions') or []:
            n = q.get('officialLevel')
            if q['questionId'] not in excluded and rule_authorized(rules, n, q.get('ruleId'), q.get('ruleVersion'), q):
                lv[n]['authorizedDerivedQuestions'] += 1
            else:
                lv[n]['pendingDerivedCandidates'] += 1
    for h in dholds + aholds:
        m = L.QUESTION_RE.match(h.get('questionId') or '')
        if m:
            lv[int(m.group(1)[9])]['heldQuestions'] += 1
    for n in lv:
        lv[n]['pendingCandidateQuestions'] = lv[n]['pendingAuthoredQuestions'] + lv[n]['pendingDerivedCandidates']
    keys = [k for k in lv[1] if isinstance(lv[1][k], int) and k != 'level']
    total = {k: sum(lv[n][k] for n in lv) for k in keys}
    return official, has_content, staged, {
        'format': 'vocab6000-lab/content-progress', 'formatVersion': 1, 'generator': 'tools/content_progress.py',
        'dataset': official['datasetId'], 'officialSourceSha256': official['sourceSha256'],
        'definitionsZh': {
            'contentEntries': '有效教材批次中已有教材的詞條 (不論審查狀態)', 'approvedEntries': '已核准且至少一個字義核准的詞條',
            'pendingEntries': '有效批次中尚未核准＋待審區詞條', 'notStartedEntries': '尚未編寫',
            'pendingCandidateQuestions': '未授權 Derived 候選題＋尚未核准 Authored 題', 'heldQuestions': '審查暫緩題目 (derived-holds＋authored-holds)',
        },
        'levels': [lv[n] for n in range(1, 7)], 'total': total,
    }


def related_content(content_dir, active):
    """既有教材中引用到某官方詞條的關聯 (衍生字、易混淆字、同反義字的 officialEntryId)，供編寫下一批時參考。"""
    rel = {}
    for _, d in active:
        for e in d.get('entries') or []:
            def add(target, kind, word):
                if target and target != e['entryId']:
                    rel.setdefault(target, []).append(f'{kind}:{e["entryId"]}({word})')
            for x in e.get('derivatives') or []:
                add(x.get('officialEntryId'), 'derivative-of', e.get('officialHeadword'))
            for x in e.get('confusables') or []:
                add(x.get('officialEntryId'), 'confusable-with', e.get('officialHeadword'))
            for s in e.get('senses') or []:
                for k in ('synonyms', 'antonyms'):
                    for x in s.get(k) or []:
                        add(x.get('officialEntryId'), k[:-1] + '-of', e.get('officialHeadword'))
    return rel


def next_batches(content_dir, official, has_content, staged, size):
    active = load_active(content_dir)
    rel = related_content(content_dir, active)
    used = {d.get("batchId") for _, d in active}
    out = {}
    for n in range(1, 7):
        nos = [int(L.BATCH_RE.match(b).group(2)) for b in used if b and L.BATCH_RE.match(b) and int(L.BATCH_RE.match(b).group(1)) == n]
        nos = [x for x in nos if x < 900]
        next_no = (max(nos) + 1) if nos else 1
        todo = [e for e in official['entries'] if e['level'] == n and e['entryId'] not in has_content and e['entryId'] not in staged]
        todo.sort(key=lambda e: e['entryId'])
        pick = todo[:size]
        out[n] = {
            'format': 'vocab6000-lab/next-content-batch', 'formatVersion': 1, 'level': n,
            'suggestedBatchId': f'B-L{n}-{next_no:03d}', 'entryCount': len(pick), 'remainingAfter': len(todo) - len(pick),
            'cefr': L.LEVEL_CEFR[n], 'exampleWords': list(L.LEVEL_WORDS[n]),
            'entries': [{'entryId': e['entryId'], 'level': n, 'officialHeadword': e['officialHeadword'], 'officialPos': e['officialPos'],
                         'searchForms': e.get('searchForms') or [], 'levelPdfPage': e['source']['levelPdfPage'],
                         'alphabeticalPdfPage': e['source']['alphabeticalPdfPage'], 'relatedExistingContent': rel.get(e['entryId'], [])}
                        for e in pick],
        }
    return out


def md_table(prog):
    cols = [('official', '官方'), ('contentEntries', '已完成教材'), ('approvedEntries', '已核准'), ('pendingEntries', '待審'),
            ('notStartedEntries', '尚未編寫'), ('approvedSenses', '核准字義'), ('examples', '例句'), ('collocations', '搭配詞'),
            ('approvedAuthoredQuestions', 'Authored核准'), ('authorizedDerivedQuestions', 'Derived授權'),
            ('pendingCandidateQuestions', '待審候選'), ('heldQuestions', '暫緩')]
    lines = ['| Level | ' + ' | '.join(c[1] for c in cols) + ' |', '|' + '---|' * (len(cols) + 1)]
    for x in prog['levels']:
        lines.append(f'| {x["level"]} | ' + ' | '.join(f'{x[c[0]]:,}' for c in cols) + ' |')
    lines.append('| 合計 | ' + ' | '.join(f'**{prog["total"][c[0]]:,}**' for c in cols) + ' |')
    return '\n'.join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--content', default=str(L.ROOT / 'content'))
    ap.add_argument('--json')
    ap.add_argument('--md')
    ap.add_argument('--next', type=int, default=0)
    ap.add_argument('--next-dir')
    ap.add_argument('--zip')
    a = ap.parse_args()
    cdir = Path(a.content).resolve()
    official, has_content, staged, prog = compute(cdir)
    if a.json:
        Path(a.json).parent.mkdir(parents=True, exist_ok=True)
        Path(a.json).write_text(json.dumps(prog, ensure_ascii=False, indent=1), encoding='utf-8')
    if a.md:
        Path(a.md).write_text('# 教材建置進度\n\n' + md_table(prog) + '\n', encoding='utf-8')
    print(md_table(prog))
    if a.next:
        if a.next > L.MAX_ENTRIES_PER_BATCH:
            sys.exit(f'每批最多 {L.MAX_ENTRIES_PER_BATCH} 詞條。')
        nb = next_batches(cdir, official, has_content, staged, a.next)
        files = {}
        for n, doc in nb.items():
            base = f'next-L{n}-{doc["suggestedBatchId"]}'
            files[base + '.json'] = json.dumps(doc, ensure_ascii=False, indent=1).encode('utf-8')
            buf = io.StringIO()
            w = csv.writer(buf)
            w.writerow(['entryId', 'level', 'officialHeadword', 'officialPos', 'searchForms', 'levelPdfPage', 'alphabeticalPdfPage', 'relatedExistingContent'])
            for e in doc['entries']:
                w.writerow([e['entryId'], e['level'], e['officialHeadword'], e['officialPos'], ' / '.join(e['searchForms']),
                            e['levelPdfPage'], e['alphabeticalPdfPage'], '; '.join(e['relatedExistingContent'])])
            files[base + '.csv'] = ('﻿' + buf.getvalue()).encode('utf-8')
        files['README.md'] = ('# 下一批待編寫官方詞條\n\n由 tools/content_progress.py 依官方 ID 順序產生，已排除既有教材 (含 Pilot 100) 及待審區詞條。'
                              '每級一批、同一批只含一個官方級別；entryId 為官方穩定 ID，不得變更或重新編號。\n\n'
                              + '\n'.join(f'- Level {n}：{d["suggestedBatchId"]}，{d["entryCount"]} 詞條 ({d["entries"][0]["entryId"] if d["entries"] else "—"} 起)，之後尚餘 {d["remainingAfter"]:,} 詞條'
                                          for n, d in nb.items()) + '\n').encode('utf-8')
        if a.next_dir:
            od = Path(a.next_dir)
            od.mkdir(parents=True, exist_ok=True)
            for k, b in files.items():
                (od / k).write_bytes(b)
        if a.zip:
            Path(a.zip).parent.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(a.zip, 'w', zipfile.ZIP_DEFLATED) as z:
                for k, b in sorted(files.items()):
                    z.writestr(k, b)
        for n, d in nb.items():
            print(f'Level {n}：下一批 {d["suggestedBatchId"]}，{d["entryCount"]} 詞條，之後尚餘 {d["remainingAfter"]:,}')


if __name__ == '__main__':
    main()
