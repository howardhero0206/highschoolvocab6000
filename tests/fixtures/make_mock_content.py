#!/usr/bin/env python3
"""
產生「模擬教材」測試資料 (只供自動化測試，絕不可放進 content/ 或 data/)。

用法：
  python3 tests/fixtures/make_mock_content.py partial /tmp/v6k-mock-partial
  python3 tests/fixtures/make_mock_content.py large   /tmp/v6k-mock-large
  python3 tools/build_data.py --content /tmp/v6k-mock-partial --out /tmp/v6k-mock-partial/data

情境：
  partial：Level 1 前 100 詞條＋Level 2 前 50 詞條核准 (每詞條 1～2 個字義)，其餘教材建置中。
  large  ：全部 6,012 詞條核准 (每詞條 2 個字義，共 12,024 個字義)，測試效能。

所有模擬批次 createdBy 以 "MOCK" 開頭，例句及中文都標明「模擬」；
tools/build_data.py 拒絕把 createdBy 以 MOCK 開頭的批次建置到正式 data/。
"""
import json, re, shutil, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

NOW = '2026-12-12T12:00:00+08:00'
PAD = ['and', 'this', 'mock', 'sentence', 'is', 'only', 'for', 'automated', 'testing', 'of', 'the', 'new', 'site', 'today',
       'with', 'many', 'simple', 'words', 'that', 'fill', 'space', 'here', 'again', 'now', 'please', 'ignore', 'it']


def sentence(target, n_words, i):
    words = [target] + ['appears', 'in', 'example', str(i)]
    k = 0
    while len(' '.join(words).split()) < n_words:
        words.append(PAD[k % len(PAD)]); k += 1
    s = ' '.join(words)
    return s[0].upper() + s[1:] + '.' if not target[0].isupper() else s + '.'


def first_pos(official_pos):
    toks = [t.strip() for t in re.split(r'[/,]', official_pos or '') if t.strip()]
    for t in toks:
        t2 = t if t.endswith('.') else t + '.'
        if L.pos_in_official(t2, official_pos):
            return t2
    return official_pos


def approved():
    return {'status': 'approved', 'author': 'MOCK', 'aiReviewedBy': 'MOCK', 'aiReviewedAt': NOW,
            'approvedBy': 'Howard Chang', 'approvedAt': NOW, 'revision': 0}


def make_entry(e, n_senses):
    eid, lv = e['entryId'], e['level']
    form_text = (e.get('searchForms') or [e['officialHeadword']])[0]
    lo, hi = L.LEVEL_WORDS[lv]
    pos = first_pos(e['officialPos'])
    senses = []
    for k in range(1, n_senses + 1):
        sid = f'{eid}-S{k:03d}'
        en = sentence(form_text, lo + (k % 2), k)
        if not L.find_target(en, form_text):
            return None
        senses.append({
            'senseId': sid, 'formId': f'{eid}-F01', 'pos': pos,
            'meaningZh': f'模擬字義{k} ({form_text})', 'cefr': L.LEVEL_CEFR[lv][0],
            'examples': [{'exampleId': f'{sid}-EX01', 'en': en, 'zh': f'這是 {form_text} 的模擬例句 {k}，只供自動化測試。',
                          'target': {'text': form_text}, 'source': 'original-draft', 'wordCount': L.word_count(en)}],
            'isRareSense': False, 'rareSenseStatus': 'unreviewed', 'review': approved(),
        })
    forms = [{'formId': f'{eid}-F01', 'text': form_text, 'formType': 'headword',
              'pronunciations': [{'ipa': '/mɑk/', 'kk': '[mɑk]', 'variety': 'US'}], 'review': approved()}]
    sf = e.get('searchForms') or []
    if n_senses == 2 and len(sf) >= 2 and re.fullmatch(r'[A-Za-z]+', sf[1]):
        # 同義不同詞形 (例 a/an、bicycle/bike)：第二個字義指向第二個詞形，兩者同一 senseGroupId，測試單字卡合併
        forms.append({'formId': f'{eid}-F02', 'text': sf[1], 'formType': 'alternate',
                      'pronunciations': [{'ipa': '/mɑk/', 'kk': '[mɑk]', 'variety': 'US'}], 'review': approved()})
        s2 = senses[1]
        s2['formId'] = f'{eid}-F02'
        en = sentence(sf[1], lo + 1, 2)
        s2['examples'][0].update(en=en, target={'text': sf[1]}, wordCount=L.word_count(en))
        s2['meaningZh'] = senses[0]['meaningZh']
        for x in senses:
            x['senseGroupId'] = f'{eid}-G01'
    return {
        'entryId': eid, 'officialHeadword': e['officialHeadword'], 'level': lv, 'officialPos': e['officialPos'],
        'forms': forms,
        'senses': senses, 'review': approved(),
    }


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ('partial', 'large'):
        sys.exit(__doc__)
    scen, out = sys.argv[1], Path(sys.argv[2]).resolve()
    if out == (ROOT / 'content').resolve() or ROOT / 'content' in out.parents or out == (ROOT / 'data').resolve():
        sys.exit('拒絕：模擬教材不可寫入 content/ 或 data/')
    official = L.load_official(L.OFFICIAL_PATH)
    if out.exists():
        shutil.rmtree(out)
    (out / 'official').mkdir(parents=True)
    shutil.copy(L.OFFICIAL_PATH, out / 'official' / 'Vocabulary6000_CEEC108_official.json')
    shutil.copy(ROOT / 'content' / 'quiz-rules.json', out / 'quiz-rules.json')
    shutil.copy(ROOT / 'content' / 'quiz-type-policy.json', out / 'quiz-type-policy.json')   # Phase 5.1a 題型開放策略 (建置必要)
    pick = {1: 100, 2: 50} if scen == 'partial' else {n: 1002 for n in range(1, 7)}
    total = senses = 0
    for lv, n in pick.items():
        ents = [e for e in official['entries'] if e['level'] == lv][:n]
        built = [x for x in (make_entry(e, 2 if (scen == 'large' or i % 3 == 0) else 1) for i, e in enumerate(ents)) if x]
        for b in range(0, len(built), 200):
            chunk = built[b:b + 200]
            bid = f'B-L{lv}-{900 + b // 200:03d}'
            doc = {'format': 'vocab6000-lab/content', 'formatVersion': 1, 'schemaVersion': L.SPEC_VERSION, 'batchId': bid,
                   'datasetId': official['datasetId'], 'officialSourceSha256': official['sourceSha256'], 'level': lv,
                   'createdBy': 'MOCK fixture (tests/fixtures/make_mock_content.py)', 'createdAt': NOW,
                   'notes': ['模擬教材，只供自動化測試，不可進入學生字庫。'], 'entries': chunk}
            p = out / 'batches' / f'L{lv}' / f'{bid}.json'
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps(doc, ensure_ascii=False), encoding='utf-8')
            total += len(chunk); senses += sum(len(x['senses']) for x in chunk)
    (out / 'questions').mkdir(exist_ok=True)
    print(f'{scen}：模擬詞條 {total}、字義 {senses} → {out}')


if __name__ == '__main__':
    main()
