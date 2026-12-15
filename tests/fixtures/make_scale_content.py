#!/usr/bin/env python3
"""
Phase 3.3 完整規模／高負載「模擬教材」產生器 (只供壓力測試，絕不可放進 content/ 或 data/)。

用法：
  python3 tests/fixtures/make_scale_content.py full /tmp/v6k-scale-full      # 情境 B：完整規模
  python3 tests/fixtures/make_scale_content.py high /tmp/v6k-scale-high      # 情境 C：高負載
  node tools/build_derived.mjs --content /tmp/v6k-scale-full --out /tmp/v6k-scale-full/derived
  python3 tools/build_data.py --content /tmp/v6k-scale-full --out /tmp/v6k-scale-full/data

做法：
- 使用正式 6,012 個官方詞條 ID、詞頭、官方詞性及級別；字義、例句、搭配詞、題目以 Pilot 100 已核准教材為「版型」
  複製並改寫 ID 及目標字，使檔案大小、欄位組成接近真實教材。英文與中文只是模擬，不具教學品質，中文一律標示「模擬」。
- 固定種子，可重現；不需提交任何大型模擬 JSON 到 Git。
- 所有批次 createdBy 以 "MOCK" 開頭；tools/build_data.py 拒絕把 MOCK 批次建置到正式 data/，
  tools/import_batch.py 拒絕把 MOCK 批次匯入正式 content/。
- quiz-rules.json 在模擬資料夾內「全部授權」(authorizedBy 為 MOCK 測試值以外的 Howard Chang 只存在於模擬資料夾)，
  用來量測完整題庫執行期大小；正式 content/quiz-rules.json 不受影響。
"""
import copy
import json
import random
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402
from make_mock_content import first_pos, sentence  # noqa: E402

NOW = '2026-12-12T12:00:00+08:00'
# 情境參數：每詞條字義數 (循環)、每字義例句數 (循環)、每字義搭配詞數 (循環)、第二詞形比例、每詞條 authored 題數
SCEN = {
    'full': dict(senses=[3, 3, 4, 3, 3, 4], examples=[1, 1, 1, 1, 2], colloc=[2, 2, 3, 2], form2=0.115, authored=3),
    'high': dict(senses=[5, 5, 6, 5, 4], examples=[1, 1, 2], colloc=[2, 3, 2, 3, 3, 2], form2=0.12, authored=5),
}


def approved(rev=0):
    return {'status': 'approved', 'author': 'MOCK', 'aiReviewedBy': 'MOCK', 'aiReviewedAt': NOW,
            'approvedBy': 'Howard Chang', 'approvedAt': NOW, 'revision': rev}


def load_templates():
    by_level = {n: [] for n in range(1, 7)}
    for p in sorted((ROOT / 'content' / 'batches').glob('L*/*-R*.json')):
        d = L.load_json(p)
        for e in d['entries']:
            for s in e.get('senses') or []:
                if L.is_approved(s) and s.get('examples'):
                    by_level[d['level']].append((e, s))
    qt = {}
    for p in sorted((ROOT / 'content' / 'questions').glob('L*/*.json')):
        for q in L.load_json(p)['questions']:
            qt.setdefault(q['questionType'], []).append(q)
    return by_level, qt


def swap_target(en, old, new):
    if not old:
        return None
    pat = re.compile(r'(?<![A-Za-z])' + re.escape(old) + r'(?![A-Za-z])', re.I)
    if not pat.search(en):
        return None
    return pat.sub(new, en, count=1)


def fit_sentence(tpl_en, tpl_target, form_text, lv, k):
    lo, hi = L.LEVEL_WORDS[lv]
    en = swap_target(tpl_en, tpl_target, form_text)
    if en and lo <= L.word_count(en) <= hi and L.find_target(en, form_text):
        return en
    en = sentence(form_text, lo + (k % max(1, hi - lo)), k)
    return en if L.find_target(en, form_text) and lo <= L.word_count(en) <= hi else None


def make_entry(e, rnd, sc, tpls, ei):
    eid, lv = e['entryId'], e['level']
    sf = e.get('searchForms') or [e['officialHeadword']]
    form_text = sf[0]
    pos = first_pos(e['officialPos'])
    pool = tpls[lv] or tpls[1]
    forms = [{'formId': f'{eid}-F01', 'text': form_text, 'formType': 'headword',
              'pronunciations': [{'ipa': f'/{eid[-6:]}/', 'kk': f'[{eid[-6:]}]', 'variety': 'US'}], 'review': approved()}]
    if rnd.random() < sc['form2'] and re.fullmatch(r'[A-Za-z]+', form_text):
        alt = sf[1] if len(sf) >= 2 and re.fullmatch(r'[A-Za-z]+', sf[1]) else form_text + 'ness'
        forms.append({'formId': f'{eid}-F02', 'text': alt, 'formType': 'alternate' if alt in sf else 'derived',
                      'pronunciations': [{'ipa': f'/{eid[-6:]}t/', 'kk': f'[{eid[-6:]}t]', 'variety': 'US'}], 'review': approved()})
    n_s = sc['senses'][ei % len(sc['senses'])]
    senses = []
    for k in range(1, n_s + 1):
        te, ts = pool[(ei * 7 + k * 13) % len(pool)]
        sid = f'{eid}-S{k:03d}'
        f = forms[1] if (len(forms) > 1 and k == 2) else forms[0]
        s = {'senseId': sid, 'formId': f['formId'], 'pos': pos,
             'meaningZh': ts['meaningZh'], 'cefr': L.LEVEL_CEFR[lv][0]}
        exs = []
        n_x = sc['examples'][(ei + k) % len(sc['examples'])]
        for j in range(1, n_x + 1):
            tx = ts['examples'][(j - 1) % len(ts['examples'])]
            en = fit_sentence(tx['en'], (tx.get('target') or {}).get('text'), f['text'], lv, ei + k + j)
            if not en:
                return None
            exs.append({'exampleId': f'{sid}-EX{j:02d}', 'en': en, 'zh': '模擬：' + tx['zh'],
                        'target': {'text': f['text'], 'occurrence': 1}, 'wordCount': L.word_count(en), 'source': 'original-draft'})
        s['examples'] = exs
        cols = []
        tcols = ts.get('collocations') or [{'text': f'{form_text} use', 'meaningZh': '模擬搭配', 'type': 'pattern'}]
        for j in range(1, sc['colloc'][(ei + k) % len(sc['colloc'])] + 1):
            tc = tcols[(j - 1) % len(tcols)]
            cols.append({'collocationId': f'{sid}-C{j:02d}', 'text': f'{form_text} {tc["text"]}'[:60],
                         'meaningZh': '模擬' + (tc.get('meaningZh') or ''), 'type': tc.get('type') or 'pattern'})
        s['collocations'] = cols
        for key in ('grammarNotes', 'synonyms', 'antonyms'):
            if ts.get(key):
                s[key] = copy.deepcopy(ts[key])
        if ts.get('grammar') and ts.get('pos') == pos:
            s['grammar'] = copy.deepcopy(ts['grammar'])
        s['isRareSense'] = False
        s['review'] = approved()
        senses.append(s)
    if len(forms) > 1 and len(senses) >= 2:
        senses[1]['meaningZh'] = senses[0]['meaningZh']
        senses[0]['senseGroupId'] = senses[1]['senseGroupId'] = f'{eid}-G01'
    out = {'entryId': eid, 'officialHeadword': e['officialHeadword'], 'level': lv, 'officialPos': e['officialPos'],
           'forms': forms, 'senses': senses, 'review': approved()}
    for key in ('derivatives', 'confusables'):
        if te.get(key):
            out[key] = copy.deepcopy(te[key])
    return out


def make_authored(entry, qtpls, n, rnd, ei):
    """以真實 authored 題目為版型：替換 ID 及正解詞形 (只用於量測大小及組卷效能)。"""
    out = []
    types = ['cloze-choice', 'polysemy', 'preposition', 'gsat-mock', 'rare-sense']
    for k in range(n):
        qt = types[(ei + k) % len(types)]
        s = entry['senses'][k % len(entry['senses'])]
        f = next(x for x in entry['forms'] if x['formId'] == s['formId'])
        tpl = qtpls[qt][(ei * 3 + k) % len(qtpls[qt])]
        q = copy.deepcopy(tpl)
        code = L.TYPE_CODE[qt]
        nn = sum(1 for x in out if x['senseId'] == s['senseId'] and x['questionType'] == qt) + 1
        q['questionId'] = f'Q-{s["senseId"]}-{code}{nn:02d}'
        q.update(entryId=entry['entryId'], formId=f['formId'], senseId=s['senseId'], officialLevel=entry['level'],
                 correctAnswer=f['text'], acceptedAnswers=[f['text']], partOfSpeech=s['pos'])
        q['dedupeGroup'] = f'DG-{s["senseId"]}-MOCK{k}'
        old = tpl['correctAnswer']
        if qt in ('polysemy', 'rare-sense', 'preposition'):
            # 題幹含目標字或不含正解：題幹照抄版型、正解改成版型原正解以外的唯一選項文字
            q['correctAnswer'] = old
            q['acceptedAnswers'] = [old]
        else:
            stem = swap_target(tpl['questionText'], old, f['text']) or tpl['questionText']
            q['questionText'] = stem
        for o in q.get('options') or []:
            if o.get('text') == old:
                o['senseId'] = s['senseId']; o['formId'] = f['formId']
                if q['correctAnswer'] == f['text']:
                    o['text'] = f['text']
            else:
                o.pop('senseId', None); o.pop('formId', None)
        texts = [o.get('text') for o in q.get('options') or []]
        if len(set(texts)) != len(texts) or q['correctAnswer'] not in texts:
            continue
        if qt in ('cloze-choice', 'gsat-mock') and L.find_target(q['questionText'].replace('_____', ' '), q['correctAnswer']):
            continue
        if q.get('highlight') and qt not in ('polysemy', 'rare-sense', 'preposition'):
            q.pop('highlight')
        q['translation'] = '模擬：' + (tpl.get('translation') or '')
        q['source'] = 'authored'
        q['review'] = approved()
        q['dependsOn'] = [{'id': s['senseId'], 'revision': 0, 'role': 'answer'}, {'id': f['formId'], 'revision': 0, 'role': 'answer'},
                          {'id': entry['entryId'], 'revision': 0, 'role': 'answer'}]
        q.pop('answerVariants', None)
        out.append(q)
    return out


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in SCEN:
        sys.exit(__doc__)
    scen, out = sys.argv[1], Path(sys.argv[2]).resolve()
    if out == (ROOT / 'content').resolve() or ROOT / 'content' in out.parents or out == (ROOT / 'data').resolve() or ROOT in out.parents:
        sys.exit('拒絕：模擬教材不可寫入 repository 內 (content/、data/ 或其他子資料夾)，請使用 /tmp 等暫存位置。')
    sc = SCEN[scen]
    rnd = random.Random(20261212 if scen == 'full' else 20261213)
    official = L.load_official(L.OFFICIAL_PATH)
    tpls, qtpls = load_templates()
    if out.exists():
        shutil.rmtree(out)
    (out / 'official').mkdir(parents=True)
    shutil.copy(L.OFFICIAL_PATH, out / 'official' / 'Vocabulary6000_CEEC108_official.json')
    rules = L.load_json(ROOT / 'content' / 'quiz-rules.json')
    rules['authorized'] = [{'level': n, 'ruleId': r['ruleId'], 'version': r['version'], 'authorizedBy': 'Howard Chang',
                            'authorizedAt': NOW, 'scope': 'all-future-content', 'noteZh': 'MOCK：模擬資料夾內全部授權，只供量測'} for n in range(1, 7) for r in rules['rules']]
    rules['exclusions'] = []
    (out / 'quiz-rules.json').write_text(json.dumps(rules, ensure_ascii=False, indent=1), encoding='utf-8')
    shutil.copy(ROOT / 'content' / 'quiz-type-policy.json', out / 'quiz-type-policy.json')   # Phase 5.1a 題型開放策略 (建置必要)
    for name in ('derived-holds.json', 'derived-answer-variants.json'):
        if (ROOT / 'content' / name).exists():
            d = L.load_json(ROOT / 'content' / name)
            for k, v in list(d.items()):
                if isinstance(v, list):
                    d[k] = []
            (out / name).write_text(json.dumps(d, ensure_ascii=False), encoding='utf-8')
    stats = dict(entries=0, forms=0, senses=0, examples=0, collocations=0, authored=0, skipped=0)
    for lv in range(1, 7):
        ents = [e for e in official['entries'] if e['level'] == lv]
        built, qs = [], []
        for i, e in enumerate(ents):
            x = make_entry(e, rnd, sc, tpls, i)
            if not x:
                stats['skipped'] += 1
                continue
            built.append(x)
            qs.extend(make_authored(x, qtpls, sc['authored'], rnd, i))
        for b in range(0, len(built), 100):
            chunk = built[b:b + 100]
            bid = f'B-L{lv}-{100 + b // 100:03d}'
            doc = {'format': 'vocab6000-lab/content', 'formatVersion': 1, 'schemaVersion': L.SPEC_VERSION, 'batchId': bid,
                   'datasetId': official['datasetId'], 'officialSourceSha256': official['sourceSha256'], 'level': lv,
                   'createdBy': f'MOCK scale fixture ({scen})', 'createdAt': NOW,
                   'notes': ['模擬教材，只供壓力測試，不可進入學生字庫。'], 'entries': chunk}
            p = out / 'batches' / f'L{lv}' / f'{bid}.json'
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps(doc, ensure_ascii=False), encoding='utf-8')
            for x in chunk:
                stats['entries'] += 1
                stats['forms'] += len(x['forms'])
                stats['senses'] += len(x['senses'])
                stats['examples'] += sum(len(s['examples']) for s in x['senses'])
                stats['collocations'] += sum(len(s['collocations']) for s in x['senses'])
        for b in range(0, len(qs), 500):
            chunk = qs[b:b + 500]
            bid = f'QB-L{lv}-{100 + b // 500:03d}'
            doc = {'format': 'vocab6000-lab/question-bank', 'formatVersion': 1, 'schemaVersion': L.SPEC_VERSION, 'batchId': bid,
                   'datasetId': official['datasetId'], 'contentBatchIds': [f'B-L{lv}-{100 + i:03d}' for i in range((len(built) + 99) // 100)],
                   'level': lv, 'createdBy': f'MOCK scale fixture ({scen})', 'createdAt': NOW,
                   'notes': ['模擬題目，只供壓力測試。'], 'questions': chunk}
            p = out / 'questions' / f'L{lv}' / f'{bid}.json'
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps(doc, ensure_ascii=False), encoding='utf-8')
            stats['authored'] += len(chunk)
    (out / 'scale-stats.json').write_text(json.dumps({'scenario': scen, **stats}, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'{scen}：', json.dumps(stats, ensure_ascii=False), '→', out)


if __name__ == '__main__':
    main()
