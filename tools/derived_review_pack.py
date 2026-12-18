#!/usr/bin/env python3
"""
Vocabulary 6000 Lab Phase 5.1a (G0-5)：Derived 候選題抽樣審查包匯出及回填工具

用法 (repo 根目錄)：
  python3 tools/derived_review_pack.py plan [--seed S] [--out plan.json]
      計算 D1～D5 各批次母體、各「級別×題型」樣本數 (不實際輸出審查包)。
  python3 tools/derived_review_pack.py export --batch D1 --out <資料夾> [--seed S] [--skipped <build_derived --skipped 檔>]
      匯出審查包：<批次>_candidates.json (完整題目＋風險旗標＋依附教材修訂號＋內容 SHA-256)、
      <批次>_review.xlsx (人工審查表，需要 openpyxl)、<批次>_review_template.csv (回填格式)、<批次>_materials.json (依附教材原文)、
      <批次>_held_excluded.json (暫不出題／H-1 排除／審查暫緩)、<批次>_manifest.json、README_<批次>.md、SHA256SUMS.txt。
  python3 tools/derived_review_pack.py backfill --pack <資料夾> --review <回填 csv／xlsx／json> --out <審查決定紀錄.json> [--reviewer ChatGPT]
      驗證回填內容 (題目 ID、審查時雜湊＝審查包雜湊＝目前候選題雜湊、判定值、全部題目都已回填)，產生審查決定紀錄。
      雜湊不符 (審查後題目改變) 的題目標為 stale，不可核准。另輸出「建議操作」(授權、退回、暫緩) 供 Howard 確認，本工具不改題庫。
  python3 tools/derived_review_pack.py approve --record <紀錄> --by "Howard Chang" (--questions ID… | --all-passed) [--units L1:R-xxx …]
      **只有 Howard 明確核准後才可執行**：在紀錄中寫入 Howard 的決定 (逐題；D2～D5 可另核准「級別×規則」單位)。
  python3 tools/derived_review_pack.py verify --record <紀錄>
      重新核對紀錄雜湊及每題目前內容，列出可授權題數與 tools/authorize_rules.py 指令。

原則：
- 抽樣以「批次＋級別＋題型」分層、固定種子 (排序鍵＝SHA-256(種子|批次|題目 ID))，同一份候選題＋同一種子每次結果相同。
- 每層樣本數＝max(ceil(抽查率×母體), min(20, 母體))；各風險旗標在樣本中的題數不低於「母體比例×基本樣本數」(無條件進位)，不足依排序鍵加抽。
- D1＝Pilot 100 詞條 (B-L?-000*) 相關的全部候選題 (100% 全檢)，D2～D5 不重複抽 Pilot 相關題目；已授權的 4 題配對列入 D1 並標示 authorized-existing。
- D1 只能逐題授權 (quiz-rules.json authorizationPolicy.perQuestionOnlyBatches)；任何批次都不可整級授權未經審查的題目。
- 三種狀態分開記錄：schemaValidated (程式驗證)、aiReview (ChatGPT 審查)、howardDecision (Howard 核准)。
- 本工具不產生、不修改任何英文內容或題目，也不修改 content/ 任何檔案。

補修 2 (5.1a-2，G0-R01／G0-R02)：
- D2～D5 審查包 manifest 加入「母體鎖定」populationLock：每個 (級別、規則、版本) 單位的完整母體 (題目 ID→內容雜湊)、
  種子、依種子算出的必審樣本 ID 及風險旗標；backfill 把鎖定複製到紀錄單位並核對目前候選題。
- backfill --allow-partial 只保存階段性審查進度：紀錄標 partial=true，所有單位 levelEligible=false，不可核准整級單位、不可整級授權。
- 單位門檻 gatePassed＝樣本全部回填＋嚴重 0＋中度 ≤ 2%＋無失效題＋無程式驗證失敗＋無「需修正組題規則」。
- verify_level_unit()：tools/authorize_rules.py 整級授權前重新核對 (紀錄完整、Howard 核准單位、母體 ID 與雜湊未變、
  沒有新增候選題、依種子重算樣本＝紀錄樣本、樣本雜湊未失效、門檻、無未處理阻擋事項)，只授權鎖定母體中
  「非 Pilot 相關、未退回、未暫緩、未受資格閘門阻擋、樣本判定通過」的題目；D1 (Pilot 相關) 永遠不在整級授權範圍。
"""
import argparse
import csv
import hashlib
import io
import json
import math
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
TOOL_VERSION = '5.1b-2'
LOCK_FORMAT = 1
MODERATE_MAX_RATE = 0.02
PACK_FORMAT = 'vocab6000-lab/derived-review-pack'
DEFAULT_SEED = '20261215-phase5-1a'
TYPES = ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'listening', 'listen-spell', 'pos-choice', 'matching']
TYPE_ZH = {'meaning-choice': '英翻中選擇', 'word-choice': '中翻英選擇', 'spelling': '英文拼字', 'cloze-typing': '英文例句填空', 'listening': '聽音辨義',
           'listen-spell': '聽音拼字', 'pos-choice': '詞性辨識', 'matching': '英中配對'}
MIN_PER_STRATUM = 20
BATCHES = {
    'D1': {'nameZh': 'D1 試行全檢 (Pilot 100 詞條相關)', 'types': TYPES, 'rate': 1.0, 'pilot': True, 'perQuestionOnly': True,
           'riskZh': '校準審查標準與缺陷分類'},
    'D2': {'nameZh': 'D2 中翻英選擇＋拼字', 'types': ['word-choice', 'spelling'], 'rate': 0.05, 'riskZh': '中文提示是否唯一、括號說明、拼字變體'},
    'D3': {'nameZh': 'D3 英翻中選擇＋英中配對', 'types': ['meaning-choice', 'matching'], 'rate': 0.05, 'riskZh': '多義詞形語境是否足以排除其他字義'},
    'D4': {'nameZh': 'D4 例句填空＋詞性辨識', 'types': ['cloze-typing', 'pos-choice'], 'rate': 0.20, 'riskZh': '語境容許教材外其他答案、名詞／形容詞模糊、分詞邊界'},
    'D5': {'nameZh': 'D5 聽音辨義＋聽音拼字', 'types': ['listening', 'listen-spell'], 'rate': 0.05, 'riskZh': '裝置 TTS 發音、同音字、辨義提示 (另需實機語音檢查)'},
}
FLAGS = {
    'paren-in-options': '選項或正解含括號說明',
    'paren-in-gloss-stem': '中文提示 (題幹) 含括號說明',
    'long-word': '長字 (11 個字母以上)',
    'multi-word-or-hyphen': '答案含空格或連字號',
    'answer-variants': '有逐題判定的拼法變體',
    'context-polysemy': '多義詞形以例句語境出題',
    'disambiguation-hint': '聽音拼字附辨義提示',
    'inflected-answer': '例句填空答案為變化形',
    'official-pos-exception': '官方詞性例外字義',
    # 5.1b-1 (D1 Pilot 共同規則修正後新增的抽審旗標)
    'phrase-cue': '片語依存字義 (題幹附片語提示或解析說明片語)',
    'near-synonym-hint': '教材有同首字母、同字母數、詞尾同義的近義字 (拼字提示可能不唯一，請確認)',
    'tts-required': '語音題：授權前須有實機語音驗收紀錄',
}
# 中文義項詞尾 (趨向、結果補語及常見詞綴不算核心語意)；與 tools/build_derived.mjs meaningNear 相同
WEAK_HEAD = set('上下來去出入起開到動成住好完掉走回過子兒頭們性化度者員類式型品物部處心感力法學然地的得著了為於見給定實際用')
GROUP = {'n': 'n', 'v': 'v', 'vt': 'v', 'vi': 'v', 'adj': 'adj', 'adv': 'adv'}


def gloss_items(g):
    g = re.sub(r'[(（][^)）]*[)）]', '', g or '')
    return [x.strip() for x in re.split(r'[；;、，,]', g) if x.strip()]


def near_heads(gloss, group):
    """(動詞、形容詞) 雙字義項的核心詞尾集合。"""
    out = set()
    if group not in ('v', 'adj'):
        return out
    for x in gloss_items(gloss):
        if group == 'adj':
            x = re.sub(r'的$', '', x)
        if len(x) == 2 and re.match(r'[\u3400-\u9fff]', x[-1]) and x[-1] not in WEAK_HEAD:
            out.add(x[-1])
    return out

DECISIONS = {'pass': '通過', 'rule-fix': '需修正組題規則', 'hold': '暫緩', 'reject': '退回'}
SEVERITIES = {'none': '無缺陷', 'minor': '輕微', 'moderate': '中度', 'severe': '嚴重'}
TEMPLATE_COLS = ['questionId', 'sha256', 'decision', 'severity', 'reasonZh', 'suggestionZh', 'reviewer']


def now():
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds')


def sha_file(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def canon_sha(obj):
    return hashlib.sha256(json.dumps(obj, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()


def record_sha(rec):
    return canon_sha({k: v for k, v in rec.items() if k != 'recordSha256'})


def engine_version():
    m = re.search(r"ENGINE_VERSION = '([^']+)'", (ROOT / 'tools' / 'build_derived.mjs').read_text(encoding='utf-8'))
    return m.group(1) if m else None


def sample_key(seed, batch, qid):
    return hashlib.sha256(f'{seed}|{batch}|{qid}'.encode('utf-8')).hexdigest()


# ---------------------------------------------------------------------------
# 載入
# ---------------------------------------------------------------------------
class Ctx:
    def __init__(self, content):
        self.content = Path(content)
        self.rules = L.load_json(self.content / 'quiz-rules.json')
        self.versions = {r['ruleId']: r['version'] for r in self.rules['rules']}
        # Phase 5.1 D2：規則改版後，已授權且雜湊相同的固定題可保留在 pinnedVersions 列出的舊版本 (與 v6klib.validate_questions 相同)
        self.pinned_versions = {r['ruleId']: list(r.get('pinnedVersions') or []) for r in self.rules['rules']}
        docs = L.active_content_docs(self.content)
        self.cix = L.content_index(docs)
        self.pilot_batches = sorted(d['batchId'] for d in docs if d['batchId'].split('-')[2][:3] == '000')
        self.pilot = L.pilot_sense_ids(docs)
        self.blocker = L.derived_policy_blocker(self.content, self.rules, self.cix)
        self.auth = {x['questionId']: (a, x['sha256']) for a in self.rules.get('authorized') or [] for x in a.get('questions') or []}
        self.excluded = {x['questionId']: x for x in self.rules.get('exclusions') or []}
        hp = self.content / 'derived-holds.json'
        self.review_holds = {x['questionId'] for x in (L.load_json(hp).get('holds') or [])} if hp.exists() else set()
        # STEM-OVERRIDE (D4 PART04)：逐題題幹改寫登錄；審查包的 exampleEn／exampleZh 顯示該題實際使用的改寫句
        op = self.content / 'derived-stem-overrides.json'
        self.stem_overrides = {o['questionId']: o for o in (L.load_json(op).get('overrides') or [])} if op.exists() else {}
        self.questions = {}
        self.file_of = {}
        for p in sorted((self.content / 'derived').glob('L*/*.json')):
            d = L.load_json(p)
            for q in d.get('questions') or []:
                self.questions[q['questionId']] = q
                self.file_of[q['questionId']] = p
        self._hash = {}
        self._near = None

    def qhash(self, qid):
        if qid not in self._hash:
            self._hash[qid] = L.question_hash(self.questions[qid])
        return self._hash[qid]

    def pilot_related(self, q):
        return any(s in self.pilot for s in L.question_senses(q))

    def status(self, q):
        qid = q['questionId']
        if qid in self.auth:
            return 'authorized-existing' if self.auth[qid][1] == self.qhash(qid) else 'authorized-stale'
        if qid in self.excluded:
            return 'excluded-rejected'
        if self.blocker(q):
            return 'blocked'
        return 'pending-review'

    def flags(self, q):
        t = q['questionType']
        out = []
        opts = ''.join(o.get('text', '') for o in q.get('options') or [])
        if t in ('meaning-choice', 'listening', 'word-choice') and re.search(r'[()（）]', q.get('correctAnswer', '') + opts):
            out.append('paren-in-options')
        if t in ('spelling', 'listen-spell', 'word-choice') and re.search(r'[()（）]', q.get('questionText', '')):
            out.append('paren-in-gloss-stem')
        h = q.get('hint') or {}
        if t in ('spelling', 'listen-spell') and (h.get('letterCount') or 0) >= 11:
            out.append('long-word')
        if t in ('spelling', 'listen-spell', 'cloze-typing') and re.search(r'[- ]', q.get('correctAnswer', '')):
            out.append('multi-word-or-hyphen')
        if q.get('answerVariants'):
            out.append('answer-variants')
        if t == 'meaning-choice' and q.get('highlight'):
            out.append('context-polysemy')
        if t == 'listen-spell' and h.get('disambiguationZh'):
            out.append('disambiguation-hint')
        if t == 'cloze-typing':
            f = self.cix['forms'].get(q.get('formId'))
            if f and f[1].get('text', '').lower() != q.get('correctAnswer', '').lower():
                out.append('inflected-answer')
        es = self.cix['senses'].get(q.get('senseId'))
        if es and es[1].get('officialPosException'):
            out.append('official-pos-exception')
        if re.search(r'\((搭配|固定片語|句型)：', q.get('questionText', '')) or '本句用的是' in (q.get('explanation') or '') \
                or (t == 'meaning-choice' and ' ' in ((q.get('highlight') or {}).get('text') or '')):
            out.append('phrase-cue')
        if t in ('spelling', 'listen-spell', 'cloze-typing') and self.near_synonym(q):
            out.append('near-synonym-hint')
        if t in ('listening', 'listen-spell'):
            out.append('tts-required')
        return out

    def near_synonym(self, q):
        """教材中是否有其他已核准字義：詞形同首字母、同字母數、同詞性群，且 (動詞／形容詞) 有雙字義項詞尾相同 (例：破裂／爆裂)。
        只作抽審旗標，不排除題目 (中文詞尾相同的誤判率高，見 D1_RULE_CHANGES.md)。"""
        es = self.cix['senses'].get(q.get('senseId'))
        if not es:
            return []
        e, s = es
        grp = GROUP.get(str(s.get('pos') or '').replace('.', '').strip().lower())
        heads = near_heads(s.get('meaningZh'), grp)
        if not heads:
            return []
        f = self.cix['forms'].get(s.get('formId'))
        word = (f[1].get('text') if f else '') or ''
        key = (word[:1].lower(), len(re.sub(r'[^A-Za-z]', '', word)), grp)
        if self._near is None:
            self._near = defaultdict(list)
            for sid, (e2, s2) in self.cix['senses'].items():
                if not L.is_approved(s2):
                    continue
                f2 = self.cix['forms'].get(s2.get('formId'))
                w2 = (f2[1].get('text') if f2 else '') or ''
                g2 = GROUP.get(str(s2.get('pos') or '').replace('.', '').strip().lower())
                self._near[(w2[:1].lower(), len(re.sub(r'[^A-Za-z]', '', w2)), g2)].append((e2['entryId'], w2, sid, s2.get('meaningZh')))
        return [f'{w2}「{g2}」' for eid, w2, sid, g2 in self._near.get(key, [])
                if eid != e['entryId'] and w2.lower() != word.lower() and heads & near_heads(g2, grp)]

    def material(self, ref):
        ix = self.cix
        if ref in ix['senses']:
            e, s = ix['senses'][ref]
            return {'kind': 'sense', 'id': ref, 'revision': L.revision_of(s), 'entryId': e['entryId'], 'formId': s.get('formId'), 'pos': s.get('pos'),
                    'meaningZh': s.get('meaningZh'), 'cefr': s.get('cefr'), 'isRareSense': bool(s.get('isRareSense')), 'rareSenseStatus': s.get('rareSenseStatus'),
                    'status': (s.get('review') or {}).get('status')}
        if ref in ix['forms']:
            e, f = ix['forms'][ref]
            return {'kind': 'form', 'id': ref, 'revision': L.revision_of(f), 'entryId': e['entryId'], 'text': f.get('text'), 'formType': f.get('formType'),
                    'pronunciations': [p.get('ipa') for p in f.get('pronunciations') or []], 'status': (f.get('review') or {}).get('status')}
        if ref in ix['examples']:
            e, s, x = ix['examples'][ref]
            # 5.1b-1：例句的「有效修訂號」＝上層字義的修訂號 (v6klib.current_revision；例句隨字義一起審查與核准)，
            # 與題目 dependsOn 記錄的修訂號同一定義。例句物件本身的 review.revision 另列 ownRevision 供追溯 (D1 審查 401 筆差異的來源)。
            return {'kind': 'example', 'id': ref, 'revision': L.current_revision(ix, ref), 'revisionSource': 'parent-sense',
                    'ownRevision': L.revision_of(x), 'senseId': s['senseId'], 'en': x.get('en'), 'zh': x.get('zh'),
                    'target': (x.get('target') or {}).get('text')}
        if ref in ix['entries']:
            e = ix['entries'][ref]
            return {'kind': 'entry', 'id': ref, 'revision': L.revision_of(e), 'officialHeadword': e.get('officialHeadword'), 'officialPos': e.get('officialPos'),
                    'level': e.get('level'), 'status': (e.get('review') or {}).get('status')}
        return {'kind': 'missing', 'id': ref}

    def dependency_check(self, q):
        """dependsOn 修訂號是否全部等於目前已核准教材版本。"""
        bad = []
        for d in q.get('dependsOn') or []:
            cur = L.current_revision(self.cix, d['id'])
            if cur != d.get('revision'):
                bad.append(f"{d['id']} r{d.get('revision')}≠r{cur}")
        return bad


def schema_ok(ctx, ids):
    """程式驗證：validate_questions 無錯誤＋依附教材修訂號一致＋資格閘門未阻擋。回傳 {questionId: [問題]}。"""
    probs = defaultdict(list)
    by_file = defaultdict(list)
    for qid in ids:
        by_file[ctx.file_of[qid]].append(qid)
    want = set(ids)
    for p in sorted(by_file):
        iss = L.Issues()
        L.validate_questions(L.load_json(p), ctx.cix, ctx.rules, iss)
        for e in iss.errors:
            if e['id'] in want:
                probs[e['id']].append(f"{e['code']}：{e['message']}"[:200])
    for qid in ids:
        q = ctx.questions[qid]
        bad = ctx.dependency_check(q)
        if bad:
            probs[qid].append('依附教材修訂號不符：' + '、'.join(bad[:3]))
        b = ctx.blocker(q)
        if b:
            probs[qid].append('資格閘門：' + b)
        if q.get('ruleVersion') != ctx.versions.get(q.get('ruleId')):
            pinned_ok = (q.get('ruleVersion') in ctx.pinned_versions.get(q.get('ruleId'), [])
                         and qid in ctx.auth and ctx.auth[qid][1] == ctx.qhash(qid))
            if not pinned_ok:
                probs[qid].append(f"規則版本 {q.get('ruleVersion')} 不是目前版本 {ctx.versions.get(q.get('ruleId'))}")
    return probs


# ---------------------------------------------------------------------------
# 抽樣
# ---------------------------------------------------------------------------
def population(ctx, batch):
    b = BATCHES[batch]
    out = []
    for qid, q in ctx.questions.items():
        if q['questionType'] not in b['types']:
            continue
        pr = ctx.pilot_related(q)
        st = ctx.status(q)
        if b.get('pilot'):
            if pr:
                out.append(qid)
        elif not pr and st == 'pending-review':
            out.append(qid)
    return sorted(out)


def stratum_choose(rate, seed, batch, ids, flags_of):
    """單一分層 (級別×題型) 的抽樣：依排序鍵取基本樣本，再依風險旗標比例加抽。flags_of：{questionId: set(旗標)}。
    只依 (抽查率、種子、批次、母體 ID、旗標) 決定，整級授權前可用鎖定的母體重新計算 (G0-R02)。"""
    ids = sorted(ids, key=lambda x: sample_key(seed, batch, x))
    n_pop = len(ids)
    if rate >= 1:
        base = n_pop
    else:
        base = min(n_pop, max(math.ceil(rate * n_pop), min(MIN_PER_STRATUM, n_pop)))
    chosen = ids[:base]
    chosen_set = set(chosen)
    topups = {}
    for f in FLAGS:
        pop_f = sum(1 for x in ids if f in flags_of[x])
        if not pop_f:
            continue
        need = math.ceil(pop_f * base / n_pop)
        have = sum(1 for x in chosen if f in flags_of[x])
        if have < need:
            add = [x for x in ids if f in flags_of[x] and x not in chosen_set][:need - have]
            chosen += add
            chosen_set.update(add)
            topups[f] = len(add)
    return chosen, base, topups


def plan_batch(ctx, batch, seed):
    """回傳 (樣本 [questionId…]、分層統計)。"""
    b = BATCHES[batch]
    pop = population(ctx, batch)
    strata = defaultdict(list)
    for qid in pop:
        q = ctx.questions[qid]
        strata[(q['officialLevel'], q['questionType'])].append(qid)
    sample, stats = [], []
    for (lv, t) in sorted(strata, key=lambda k: (k[0], TYPES.index(k[1]))):
        ids = strata[(lv, t)]
        fl = {qid: set(ctx.flags(ctx.questions[qid])) for qid in ids}
        chosen, base, topups = stratum_choose(b['rate'], seed, batch, ids, fl)
        n_pop = len(ids)
        sample += chosen
        stats.append({'level': lv, 'type': t, 'code': CODE[t], 'ruleId': 'R-' + t, 'ruleVersion': ctx.versions['R-' + t], 'population': n_pop,
                      'rate': b['rate'], 'baseSample': base, 'flagTopUp': topups, 'sample': len(chosen),
                      'flagsInPopulation': dict(Counter(f for x in ids for f in fl[x])),
                      'flagsInSample': dict(Counter(f for x in chosen for f in fl[x]))})
    return sample, stats


def unit_key(level, rule_id):
    return f'L{level}:{rule_id}'


def population_lock(ctx, batch, seed):
    """G0-R02：D2～D5 每個 (級別、規則、版本) 單位的母體鎖定。D1 (逐題限定) 回傳 None。"""
    b = BATCHES[batch]
    if b.get('pilot') or b.get('perQuestionOnly'):
        return None
    strata = defaultdict(list)
    for qid in population(ctx, batch):
        q = ctx.questions[qid]
        strata[(q['officialLevel'], q['questionType'])].append(qid)
    units = {}
    for (lv, t) in sorted(strata, key=lambda k: (k[0], TYPES.index(k[1]))):
        ids = sorted(strata[(lv, t)])
        fl = {qid: sorted(ctx.flags(ctx.questions[qid])) for qid in ids}
        chosen, base, _ = stratum_choose(b['rate'], seed, batch, ids, {k: set(v) for k, v in fl.items()})
        pop = {qid: ctx.qhash(qid) for qid in ids}
        units[unit_key(lv, 'R-' + t)] = {
            'level': lv, 'ruleId': 'R-' + t, 'ruleVersion': ctx.versions['R-' + t], 'seed': seed, 'batch': batch, 'rate': b['rate'],
            'populationCount': len(ids), 'population': pop, 'populationSha256': canon_sha(pop),
            'flags': {k: v for k, v in fl.items() if v},
            'requiredSample': len(chosen), 'baseSample': base, 'sample': sorted(chosen), 'sampleSha256': canon_sha(sorted(chosen))}
    return {'formatVersion': LOCK_FORMAT, 'batch': batch, 'seed': seed,
            'definitionZh': '單位母體＝該批次題型、該級別、該規則目前版本、非 Pilot 相關、狀態為待審 (未授權、未退回、未受資格閘門阻擋) 的全部候選題。',
            'units': units}


def verify_level_unit(ctx, rec, level, rule_id, version):
    """G0-R01／G0-R02：整級授權前重新核對。回傳 (授權快照 [{questionId, sha256}]、統計、拒絕原因 [..])。
    任何拒絕原因存在時快照不可使用。"""
    probs = []
    batch = rec.get('batch')
    b = BATCHES.get(batch)
    if not b:
        return [], {}, [f'紀錄批次 {batch} 不是 D1～D5']
    if b.get('pilot') or b.get('perQuestionOnly') or rec.get('perQuestionOnly'):
        return [], {}, [f'{batch} 只能逐題授權 (Pilot 相關題目不可整級授權)']
    t = rule_id[2:] if rule_id.startswith('R-') else rule_id
    if t not in b['types']:
        return [], {}, [f'{rule_id} 不屬於 {batch} 批次題型']
    if rec.get('partial') or rec.get('missing'):
        probs.append(f'紀錄只回填部分樣本 (尚缺 {len(rec.get("missing") or [])} 題；--allow-partial 只保存進度，不可整級授權)')
    unit = next((u for u in rec.get('units') or [] if u.get('level') == level and u.get('ruleId') == rule_id), None)
    if not unit:
        return [], {}, probs + ['紀錄中沒有此單位']
    if unit.get('ruleVersion') != version:
        probs.append(f'紀錄單位規則版本 {unit.get("ruleVersion")} ≠ 目前 {version}')
    hd = unit.get('howardDecision') or {}
    if not (hd.get('decision') == 'approved' and hd.get('decidedBy') in L.APPROVERS):
        probs.append('Howard 尚未在紀錄中核准此單位')
    lock = unit.get('populationLock')
    if not lock:
        return [], {}, probs + ['紀錄單位沒有母體鎖定 (請以 5.1a-2 以上版本重新匯出審查包並回填)']
    if lock.get('seed') != rec.get('seed') or lock.get('batch') != batch:
        probs.append('母體鎖定的種子或批次與紀錄不同')
    pop = lock.get('population') or {}
    if canon_sha(pop) != lock.get('populationSha256') or len(pop) != lock.get('populationCount'):
        probs.append('母體鎖定內容與其雜湊不符')
    changed, gone, held_gone, now_pilot, flag_changed = [], [], [], [], []
    for qid, sha in sorted(pop.items()):
        q = ctx.questions.get(qid)
        if q is None:
            (held_gone if qid in ctx.review_holds else gone).append(qid)
            continue
        if (ctx.qhash(qid) != sha or q.get('officialLevel') != level or q.get('ruleId') != rule_id or q.get('ruleVersion') != version):
            changed.append(qid)
        elif ctx.pilot_related(q):
            now_pilot.append(qid)
        elif sorted(ctx.flags(q)) != (lock.get('flags') or {}).get(qid, []):
            flag_changed.append(qid)
    cur = [qid for qid in population(ctx, batch)
           if ctx.questions[qid].get('officialLevel') == level and ctx.questions[qid].get('ruleId') == rule_id]
    added = [qid for qid in cur if qid not in pop]
    for lst, why in ((changed, '題目內容雜湊已改變'), (gone, '候選題已不存在 (非審查暫緩)'), (added, '母體新增候選題'),
                     (now_pilot, '已成為 Pilot 相關題目'), (flag_changed, '風險旗標與鎖定不同')):
        if lst:
            probs.append(f'審查母體已改變：{len(lst)} 題{why} (例：{lst[0]})')
    fl = {qid: set((lock.get('flags') or {}).get(qid, [])) for qid in pop}
    chosen, _, _ = stratum_choose(b['rate'], rec.get('seed'), batch, list(pop), fl)
    sample = lock.get('sample') or []
    if sorted(chosen) != sorted(sample) or canon_sha(sorted(sample)) != lock.get('sampleSha256') or len(sample) != lock.get('requiredSample'):
        probs.append('依種子重新計算的必審樣本與紀錄不符')
    items = {i['questionId']: i for i in rec.get('items') or []}
    sset = set(sample)
    not_reviewed = [q for q in sample if q not in items]
    if not_reviewed:
        probs.append(f'必審樣本 {len(sample)} 題中 {len(not_reviewed)} 題未審查 (例：{not_reviewed[0]})')
    rev = [items[q] for q in sample if q in items]
    stale = [i['questionId'] for i in rev if i.get('stale') or i.get('sha256') != pop.get(i['questionId'])
             or (i['questionId'] in ctx.questions and ctx.qhash(i['questionId']) != i.get('sha256'))]
    if stale:
        probs.append(f'樣本雜湊失效 {len(stale)} 題 (審查後內容改變；例：{stale[0]})')
    sev = Counter((i.get('aiReview') or {}).get('severity') for i in rev)
    dec = Counter((i.get('aiReview') or {}).get('decision') for i in rev)
    if sev['severe']:
        probs.append(f'樣本有嚴重缺陷 {sev["severe"]} 題 (門檻 0)')
    if sev['moderate'] > MODERATE_MAX_RATE * len(sample):
        probs.append(f'樣本中度缺陷 {sev["moderate"]} 題，超過 {MODERATE_MAX_RATE:.0%} (樣本 {len(sample)} 題)')
    if dec['rule-fix']:
        probs.append(f'未處理阻擋事項：{dec["rule-fix"]} 題判定「需修正組題規則」(須改引擎、重新組題、重新審查)')
    bad_schema = [i['questionId'] for i in rev if (i.get('aiReview') or {}).get('decision') == 'pass' and i.get('schemaValidated') is not True]
    if bad_schema:
        probs.append(f'判定通過但程式驗證未通過 {len(bad_schema)} 題')
    snap, skipped = [], Counter()
    for qid, sha in sorted(pop.items()):
        q = ctx.questions.get(qid)
        if q is None:
            skipped['review-hold'] += 1
        elif qid in sset and (items.get(qid, {}).get('aiReview') or {}).get('decision') != 'pass':
            skipped['sample-not-pass'] += 1
        elif qid in ctx.excluded:
            skipped['excluded'] += 1
        elif ctx.blocker(q):
            skipped['eligibility-blocked'] += 1
        elif ctx.pilot_related(q):
            skipped['pilot-related'] += 1
        elif qid in ctx.auth:
            skipped['already-authorized'] += 1
        else:
            snap.append({'questionId': qid, 'sha256': sha})
    info = {'batch': batch, 'seed': rec.get('seed'), 'recordSha256': rec.get('recordSha256'), 'populationSha256': lock.get('populationSha256'),
            'population': len(pop), 'requiredSample': len(sample), 'reviewed': len(rev), 'passedInSample': dec['pass'],
            'severities': {k: sev[k] for k in SEVERITIES if sev[k]}, 'skipped': dict(skipped), 'authorized': len(snap)}
    return snap, info, probs


def plan_all(ctx, seed):
    out = {'format': 'vocab6000-lab/derived-review-plan', 'toolVersion': TOOL_VERSION, 'seed': seed, 'ruleVersions': ctx.versions,
           'eligibilityPolicy': (ctx.rules.get('eligibilityPolicy') or {}).get('version'), 'pilotBatches': ctx.pilot_batches,
           'candidates': len(ctx.questions), 'batches': {}}
    for k, b in BATCHES.items():
        sample, stats = plan_batch(ctx, k, seed)
        pop = population(ctx, k)
        st = Counter(ctx.status(ctx.questions[q]) for q in pop)
        out['batches'][k] = {'nameZh': b['nameZh'], 'types': [CODE[t] for t in b['types']], 'rate': b['rate'], 'population': len(pop),
                             'sample': len(sample), 'statusInPopulation': dict(st), 'perQuestionOnly': bool(b.get('perQuestionOnly')),
                             'byType': {CODE[t]: {'population': sum(s['population'] for s in stats if s['type'] == t),
                                                  'sample': sum(s['sample'] for s in stats if s['type'] == t)} for t in b['types']},
                             'strata': stats}
    return out


# ---------------------------------------------------------------------------
# 匯出
# ---------------------------------------------------------------------------
def opt_text(q):
    if q['questionType'] == 'matching':
        return ' ／ '.join(f"{p.get('en')}＝{p.get('zh')}" for p in q.get('pairs') or [])
    return ' ／ '.join(f"{chr(65 + i)}. {o.get('text')}" for i, o in enumerate(q.get('options') or []))


def row_of(ctx, q, rank, batch):
    qid = q['questionId']
    es = ctx.cix['senses'].get(q.get('senseId'))
    ex = ctx.cix['examples'].get(q.get('exampleId')) if q.get('exampleId') else None
    ov = ctx.stem_overrides.get(qid)
    if ov and ex:
        ex = (ex[0], ex[1], {**ex[2], 'en': ov['en'], 'zh': ov['zh']})
    return {
        'reviewNo': rank, 'batch': batch, 'questionId': qid, 'status': ctx.status(q), 'pilotRelated': ctx.pilot_related(q),
        'level': q['officialLevel'], 'type': q['questionType'], 'typeZh': TYPE_ZH[q['questionType']], 'ruleId': q['ruleId'], 'ruleVersion': q['ruleVersion'],
        'senseId': q.get('senseId'), 'word': (ctx.cix['forms'].get(q.get('formId')) or (None, {}))[1].get('text'),
        'pos': q.get('partOfSpeech') or (es[1].get('pos') if es else ''), 'meaningZh': es[1].get('meaningZh') if es else '',
        'questionText': q.get('questionText', ''), 'highlight': q.get('highlight', ''), 'options': opt_text(q), 'correctAnswer': q.get('correctAnswer', ''),
        'acceptedAnswers': ' ／ '.join(q.get('acceptedAnswers') or []),
        'answerVariants': '；'.join(f"{v['text']}={'接受' if v['accepted'] else '不接受'} ({v.get('reasonZh', '')})" for v in q.get('answerVariants') or []),
        'hint': json.dumps(q.get('hint'), ensure_ascii=False) if q.get('hint') else '',
        'translation': q.get('translation', ''), 'explanation': q.get('explanation', ''),
        'exampleEn': ex[2].get('en') if ex else '', 'exampleZh': ex[2].get('zh') if ex else '',
        'riskFlags': '、'.join(FLAGS[f] for f in ctx.flags(q)), 'riskFlagKeys': ctx.flags(q),
        'dependsOn': '；'.join(f"{d['id']} r{d.get('revision')} ({d.get('role')})" for d in q.get('dependsOn') or []),
        'sha256': ctx.qhash(qid),
    }


def write_xlsx(path, rows, held, stats, manifest):
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
    except ImportError:
        print('（未安裝 openpyxl，略過 xlsx；JSON 與 CSV 已輸出）')
        return False
    wb = Workbook()
    ws = wb.active
    ws.title = '說明'
    for line in [f"Vocabulary 6000 Lab Derived 審查包 {manifest['batch']}：{manifest['batchNameZh']}",
                 f"抽樣種子：{manifest['seed']}　規則版本：{json.dumps(manifest['ruleVersions'], ensure_ascii=False)}",
                 f"候選題：{manifest['counts']['sample']} 題 (母體 {manifest['counts']['population']})",
                 '請在「審查清單」右側 decision／severity／reasonZh／suggestionZh 欄填寫，或填寫同名 CSV 範本。',
                 'decision：pass 通過、rule-fix 需修正組題規則、hold 暫緩、reject 退回；severity：none、minor、moderate、severe。',
                 'sha256 是題目目前內容雜湊，回填時請保留原值；題目內容改變後舊審查自動失效。',
                 '狀態 authorized-existing＝已授權 (Phase 2 逐題授權的 4 組配對)，仍請一併複核；pending-review＝尚未授權。',
                 '本審查包不代表授權。D1 只能由 Howard 逐題核准後授權，不做整級授權。']:
        ws.append([line])
    ws.column_dimensions['A'].width = 120
    cols = ['reviewNo', 'questionId', 'status', 'level', 'typeZh', 'ruleVersion', 'word', 'pos', 'meaningZh', 'questionText', 'highlight', 'options',
            'correctAnswer', 'acceptedAnswers', 'answerVariants', 'hint', 'translation', 'exampleEn', 'exampleZh', 'explanation', 'riskFlags', 'dependsOn',
            'sha256', 'decision', 'severity', 'reasonZh', 'suggestionZh', 'reviewer']
    ws = wb.create_sheet('審查清單')
    ws.append(cols)
    for r in rows:
        ws.append([r.get(c, '') if not isinstance(r.get(c), (list, dict)) else json.dumps(r.get(c), ensure_ascii=False) for c in cols])
    fill = PatternFill('solid', fgColor='DCE6F2')
    for c in ws[1]:
        c.font = Font(bold=True)
        c.fill = fill
    widths = {'questionId': 34, 'questionText': 48, 'options': 48, 'explanation': 60, 'exampleEn': 40, 'answerVariants': 40, 'dependsOn': 50, 'sha256': 20,
              'reasonZh': 30, 'suggestionZh': 30}
    for i, c in enumerate(cols):
        ws.column_dimensions[ws.cell(1, i + 1).column_letter].width = widths.get(c, 12)
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.alignment = Alignment(wrap_text=True, vertical='top')
    ws.freeze_panes = 'C2'
    ws = wb.create_sheet('暫不出題及排除')
    hc = ['level', 'type', 'senseId', 'target', 'pos', 'gloss', 'statusZh', 'reason', 'note']
    ws.append(hc)
    for h in held:
        ws.append([h.get(c, '') for c in hc])
    ws = wb.create_sheet('分層統計')
    sc = ['level', 'code', 'ruleVersion', 'population', 'rate', 'baseSample', 'sample', 'flagTopUp', 'flagsInPopulation', 'flagsInSample']
    ws.append(sc)
    for s in stats:
        ws.append([json.dumps(s[c], ensure_ascii=False) if isinstance(s[c], dict) else s[c] for c in sc])
    wb.save(path)
    return True


HELD_REASONS = {'assessment-hold': ('held', '正式暫不出題字義 (Assessment Hold)'), 'review-hold': ('held', '審查暫緩 (derived-holds.json)'),
                'howard-excluded': ('excluded', 'Howard 決定永久不出 (derived-holds.json permanent-exclusion)'),
                'howard-phase-hold': ('held', 'Howard 同意現階段暫不開放 (derived-holds.json phase-hold；保留固定 ID、審查紀錄及重新審查資格)'),
                'rare-sense-excluded-h1': ('excluded', '熟字僻義第一階段不開放 Derived (Howard H-1)'),
                'heteronym-tts-unverified': ('held', '常見同形異音字待實機語音驗收 (LS-HETERONYM，content/derived-tts-evidence.json)')}
CODE = {'meaning-choice': 'MC', 'word-choice': 'WC', 'spelling': 'SP', 'cloze-typing': 'CT', 'listening': 'LI', 'listen-spell': 'LS', 'pos-choice': 'PO', 'matching': 'MA'}


def held_rows(ctx, skipped_path, pilot_only):
    if not skipped_path:
        return [], {}
    d = L.load_json(skipped_path)
    rows, other = [], Counter()
    for r in d.get('skipped') or []:
        if pilot_only and r.get('senseId') not in ctx.pilot:
            continue
        if r.get('reason') in HELD_REASONS:
            kind, zh = HELD_REASONS[r['reason']]
            rows.append({**r, 'status': kind, 'statusZh': zh})
        else:
            other[(r.get('type'), r.get('reason'))] += 1
    return rows, {f'{k[0]}:{k[1]}': v for k, v in sorted(other.items())}


def cmd_export(a):
    ctx = Ctx(a.content)
    b = BATCHES[a.batch]
    sample, stats = plan_batch(ctx, a.batch, a.seed)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    order = sorted(sample, key=lambda x: (ctx.questions[x]['officialLevel'], TYPES.index(ctx.questions[x]['questionType']), x))
    rows = [row_of(ctx, ctx.questions[qid], i + 1, a.batch) for i, qid in enumerate(order)]
    probs = schema_ok(ctx, order)
    held, other = held_rows(ctx, a.skipped, bool(b.get('pilot')))
    if not b.get('pilot'):
        held = [h for h in held if h['type'] in b['types']]
    mats = {}
    cands = []
    for r, qid in zip(rows, order):
        q = ctx.questions[qid]
        for d in q.get('dependsOn') or []:
            if d['id'] not in mats:
                mats[d['id']] = ctx.material(d['id'])
        cands.append({'reviewNo': r['reviewNo'], 'questionId': qid, 'status': r['status'], 'pilotRelated': r['pilotRelated'], 'riskFlags': r['riskFlagKeys'],
                      'schemaValidated': not probs.get(qid), 'schemaProblems': probs.get(qid, []), 'sha256': r['sha256'], 'sourceFile': ctx.file_of[qid].relative_to(ctx.content).as_posix(),
                      'question': q})
    stc = Counter(c['status'] for c in cands)
    P = f'{a.batch}_'
    manifest = {
        'format': PACK_FORMAT, 'toolVersion': TOOL_VERSION, 'batch': a.batch, 'batchNameZh': b['nameZh'], 'seed': a.seed, 'createdAt': now(),
        'ruleVersions': {('R-' + t): ctx.versions['R-' + t] for t in b['types']}, 'engineVersion': engine_version(),
        'eligibilityPolicy': ctx.rules.get('eligibilityPolicy'), 'perQuestionOnly': bool(b.get('perQuestionOnly')),
        'pilotBatches': ctx.pilot_batches if b.get('pilot') else None,
        'sampling': {'rate': b['rate'], 'minPerStratum': MIN_PER_STRATUM, 'key': 'SHA-256(seed|batch|questionId)', 'flagTopUp': True,
                     'excludesPilotRelated': not b.get('pilot')},
        'counts': {'population': len(population(ctx, a.batch)), 'sample': len(order), 'byStatus': dict(stc),
                   'schemaFailed': sum(1 for c in cands if not c['schemaValidated']), 'heldOrExcluded': len(held),
                   'heldOrExcludedByReason': dict(Counter(h['reason'] for h in held)), 'otherSkippedByTypeReason': other},
        'strata': stats,
        'questionHashes': {c['questionId']: c['sha256'] for c in cands},
    }
    manifest['candidateSetSha256'] = canon_sha(manifest['questionHashes'])
    lock = population_lock(ctx, a.batch, a.seed)
    if lock is not None:          # G0-R02：D2～D5 鎖定完整審查母體及必審樣本
        manifest['populationLock'] = lock
        manifest['populationLockSha256'] = canon_sha(lock)
    files = {}
    def dump(name, obj):
        p = out / name
        p.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        files[name] = p
    dump(P + 'candidates.json', {'format': PACK_FORMAT + '/candidates', 'batch': a.batch, 'seed': a.seed, 'candidateSetSha256': manifest['candidateSetSha256'],
                                 'candidates': cands})
    dump(P + 'materials.json', {'format': PACK_FORMAT + '/materials', 'batch': a.batch, 'materials': [mats[k] for k in sorted(mats)]})
    dump(P + 'held_excluded.json', {'format': PACK_FORMAT + '/held-excluded', 'batch': a.batch, 'noteZh': '以下字義×題型未產生候選題 (不在審查範圍、不可授權)，教材及 Authored 題目保留不變。',
                                    'rows': held, 'otherSkippedByTypeReason': other})
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(TEMPLATE_COLS)
    for c in cands:
        w.writerow([c['questionId'], c['sha256'], '', '', '', '', ''])
    (out / (P + 'review_template.csv')).write_text('﻿' + buf.getvalue(), encoding='utf-8')
    files[P + 'review_template.csv'] = out / (P + 'review_template.csv')
    buf = io.StringIO()
    cols = [k for k in rows[0] if k != 'riskFlagKeys'] if rows else []
    w = csv.DictWriter(buf, fieldnames=cols, extrasaction='ignore')
    w.writeheader()
    for r in rows:
        w.writerow(r)
    (out / (P + 'review_rows.csv')).write_text('﻿' + buf.getvalue(), encoding='utf-8')
    files[P + 'review_rows.csv'] = out / (P + 'review_rows.csv')
    if not a.no_xlsx and write_xlsx(out / (P + 'review.xlsx'), rows, held, stats, manifest):
        files[P + 'review.xlsx'] = out / (P + 'review.xlsx')
    readme = readme_text(a.batch, b, manifest)
    (out / f'README_{a.batch}.md').write_text(readme, encoding='utf-8')
    files[f'README_{a.batch}.md'] = out / f'README_{a.batch}.md'
    manifest['files'] = {k: sha_file(v) for k, v in sorted(files.items())}
    dump(P + 'manifest.json', manifest)
    sums = sorted(list(manifest['files'].items()) + [(P + 'manifest.json', sha_file(out / (P + 'manifest.json')))])
    (out / 'SHA256SUMS.txt').write_text(''.join(f'{h}  {n}\n' for n, h in sums), encoding='utf-8')
    print(f"{a.batch} 審查包：{len(order)} 題 (母體 {manifest['counts']['population']}；{dict(stc)})，暫不出題／排除 {len(held)} 筆 → {out}")
    if manifest['counts']['schemaFailed']:
        print(f"⚠ 程式驗證未通過 {manifest['counts']['schemaFailed']} 題 (見 candidates.json schemaProblems)")


def readme_text(batch, b, m):
    return f"""# {b['nameZh']} 審查包 (Vocabulary 6000 Lab Phase 5.1)

- 產生工具：`tools/derived_review_pack.py export --batch {batch} --seed {m['seed']}` (工具版本 {TOOL_VERSION})
- 規則版本：{', '.join(f'{k} {v}' for k, v in m['ruleVersions'].items())}；資格政策 {(m.get('eligibilityPolicy') or {}).get('version')}
- 題數：{m['counts']['sample']} 題 (母體 {m['counts']['population']})；狀態 {json.dumps(m['counts']['byStatus'], ensure_ascii=False)}
- 候選題集合雜湊 (candidateSetSha256)：`{m['candidateSetSha256']}`
- 主要風險：{b['riskZh']}

## 檔案
| 檔案 | 內容 |
|---|---|
| `{batch}_review.xlsx` | 人工審查表 (審查清單、暫不出題及排除、分層統計) |
| `{batch}_review_rows.csv` | 同審查清單 (純文字) |
| `{batch}_review_template.csv` | **回填範本**：questionId、sha256 (保留原值)、decision、severity、reasonZh、suggestionZh、reviewer |
| `{batch}_candidates.json` | 每題完整題目物件、狀態、風險旗標、程式驗證結果、內容 SHA-256 |
| `{batch}_materials.json` | 依附教材 (字義、詞形、例句、詞條) 原文及修訂號 |
| `{batch}_held_excluded.json` | 暫不出題字義、H-1 熟字僻義排除、審查暫緩 (未產生候選題，不可授權) |
| `{batch}_manifest.json` | 抽樣種子、分層統計、每題雜湊、檔案雜湊 |

## 判定欄位
- decision：`pass` 通過／`rule-fix` 需修正組題規則 (同一成因可重現)／`hold` 暫緩／`reject` 退回
- severity：`none`／`minor` 輕微 (用字、標點)／`moderate` 中度 (提示不足但可作答、誘答太容易、括號線索、字義與語境不完全一致)／
  `severe` 嚴重 (正解錯、有第二個合理答案、題幹洩答、誘答其實正確、判定讓正確作答被判錯)
- 授權門檻：每個「級別×題型」單位樣本中嚴重 0 題、中度 ≤ 2%，且必審樣本全部回填、沒有失效題及「需修正組題規則」判定。
- D2～D5 的 manifest 含母體鎖定 (populationLock)：整級授權前重新核對母體 ID、內容雜湊及依種子重算的樣本，任何改變都需重新匯出審查包；
  只回填部分樣本 (--allow-partial) 的紀錄不可作為整級授權依據。

## 狀態
- `authorized-existing`：Phase 2 已逐題授權的題目 (目前 4 組配對)，內容雜湊與授權紀錄相同，仍請一併複核。
- `pending-review`：尚未授權的候選題。
- 暫不出題／排除的字義不在候選題中，另列於 `{batch}_held_excluded.json`。

## 回填與授權流程
1. ChatGPT 填寫 `{batch}_review_template.csv` (或 xlsx 審查清單右側欄位)。
2. Claude：`python3 tools/derived_review_pack.py backfill --pack <本資料夾> --review <回填檔> --out <紀錄.json>`
   (核對題目 ID、雜湊、判定值；審查後題目改變 → stale，不可核准)。
3. Howard 以決策卡核准後，Claude 才執行 `approve --by "Howard Chang" --questions …` 寫入核准。
4. `python3 tools/authorize_rules.py --by "Howard Chang" --questions … --review-record <紀錄.json>` 逐題授權
   (D1 不可整級授權；授權工具會再次核對三種狀態及雜湊)。
"""


# ---------------------------------------------------------------------------
# 回填
# ---------------------------------------------------------------------------
def read_review(path):
    p = Path(path)
    if p.suffix.lower() == '.json':
        d = L.load_json(p)
        return d.get('items') if isinstance(d, dict) else d
    if p.suffix.lower() == '.xlsx':
        from openpyxl import load_workbook
        wb = load_workbook(p, read_only=True)
        ws = wb['審查清單'] if '審查清單' in wb.sheetnames else wb.active
        it = ws.iter_rows(values_only=True)
        head = [str(x or '') for x in next(it)]
        return [{h: ('' if v is None else str(v)) for h, v in zip(head, r)} for r in it if any(r)]
    text = p.read_text(encoding='utf-8-sig')
    return list(csv.DictReader(io.StringIO(text)))


def cmd_backfill(a):
    pack = Path(a.pack)
    mf = next(pack.glob('*_manifest.json'))
    m = L.load_json(mf)
    if m.get('format') != PACK_FORMAT:
        sys.exit(f'{mf} 不是審查包 manifest')
    batch = m['batch']
    lock = m.get('populationLock')
    if lock is not None and canon_sha(lock) != m.get('populationLockSha256'):
        sys.exit(f'{mf} 母體鎖定與其雜湊不符 (審查包被修改)，拒絕回填。')
    for name, h in (m.get('files') or {}).items():
        if (pack / name).exists() and sha_file(pack / name) != h and not name.endswith('.xlsx'):
            sys.exit(f'審查包檔案 {name} 與 manifest 雜湊不符 (審查包被修改)，拒絕回填。')
    ctx = Ctx(a.content)
    rows = read_review(a.review)
    seen, errors, items = set(), [], []
    probs = schema_ok(ctx, [q for q in m['questionHashes'] if q in ctx.questions])
    for r in rows:
        qid = (r.get('questionId') or '').strip()
        if not qid:
            continue
        if qid in seen:
            errors.append(f'{qid}：重複回填')
            continue
        seen.add(qid)
        if qid not in m['questionHashes']:
            errors.append(f'{qid}：不在 {batch} 審查包中')
            continue
        dec = (r.get('decision') or '').strip()
        sev = (r.get('severity') or '').strip() or ('none' if dec == 'pass' else '')
        if dec not in DECISIONS:
            errors.append(f'{qid}：decision「{dec}」不是 {"/".join(DECISIONS)}')
            continue
        if sev not in SEVERITIES:
            errors.append(f'{qid}：severity「{sev}」不是 {"/".join(SEVERITIES)}')
            continue
        if dec == 'pass' and sev in ('moderate', 'severe'):
            errors.append(f'{qid}：判定 pass 但缺陷等級為 {sev}')
            continue
        if dec != 'pass' and not (r.get('reasonZh') or '').strip():
            errors.append(f'{qid}：{dec} 必須填寫 reasonZh')
            continue
        pack_sha = m['questionHashes'][qid]
        rev_sha = (r.get('sha256') or '').strip() or pack_sha
        cur = ctx.qhash(qid) if qid in ctx.questions else None
        stale = None
        if rev_sha != pack_sha:
            stale = '回填的 sha256 與審查包不同'
        elif cur is None:
            stale = '目前候選題中已沒有這一題'
        elif cur != pack_sha:
            stale = '審查後題目內容已改變 (教材修訂或重新組題)'
        q = ctx.questions.get(qid) or {}
        items.append({'questionId': qid, 'level': q.get('officialLevel'), 'type': q.get('questionType'), 'ruleId': q.get('ruleId'), 'ruleVersion': q.get('ruleVersion'),
                      'sha256': pack_sha, 'currentSha256': cur, 'stale': stale,
                      'schemaValidated': cur is not None and not probs.get(qid) and not stale, 'schemaProblems': probs.get(qid, []),
                      'aiReview': {'decision': dec, 'severity': sev, 'reasonZh': (r.get('reasonZh') or '').strip(), 'suggestionZh': (r.get('suggestionZh') or '').strip(),
                                   'reviewer': (r.get('reviewer') or '').strip() or a.reviewer, 'recordedAt': now()},
                      'howardDecision': None})
    missing = sorted(set(m['questionHashes']) - seen)
    if errors:
        print('✗ 回填內容有誤 (未產生紀錄)：')
        for e in errors[:50]:
            print('  ' + e)
        sys.exit(1)
    if missing and not a.allow_partial:
        sys.exit(f'✗ 尚有 {len(missing)} 題未回填 (例：{missing[:5]})；確認只回填部分時加 --allow-partial。')
    partial = bool(missing)
    units = build_units(ctx, m, items, partial)
    rec = {'format': L.REVIEW_RECORD_FORMAT, 'toolVersion': TOOL_VERSION, 'batch': batch, 'seed': m['seed'], 'packCandidateSetSha256': m['candidateSetSha256'],
           'packManifestSha256': sha_file(mf), 'ruleVersions': m['ruleVersions'], 'createdAt': now(), 'perQuestionOnly': bool(m.get('perQuestionOnly')),
           'statusesZh': {'schemaValidated': '程式驗證通過', 'aiReview': 'ChatGPT 審查完成 (decision)', 'howardDecision': 'Howard 正式核准'},
           'items': items, 'units': units, 'missing': missing, 'partial': partial,
           'partialNoteZh': '部分回填 (--allow-partial) 只保存階段性審查進度：全部單位不可核准整級授權，逐題授權仍逐題核對。' if partial else None,
           'summary': {'reviewed': len(items), 'missing': len(missing), 'decisions': dict(Counter(i['aiReview']['decision'] for i in items)),
                       'severities': dict(Counter(i['aiReview']['severity'] for i in items)), 'stale': sum(1 for i in items if i['stale']),
                       'schemaFailed': sum(1 for i in items if not i['schemaValidated'])}}
    rec['proposals'] = proposals(rec)
    rec['recordSha256'] = record_sha(rec)
    Path(a.out).write_text(json.dumps(rec, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f"審查決定紀錄 → {a.out}：{json.dumps(rec['summary'], ensure_ascii=False)}")


def build_units(ctx, m, items, partial):
    """G0-R02：依審查包必審樣本計算每個 (級別、規則、版本) 單位的完成度與門檻；D2～D5 附母體鎖定並核對目前候選題。"""
    lock = m.get('populationLock')
    per_q_only = bool(m.get('perQuestionOnly'))
    required = defaultdict(list)
    if lock:
        for u in lock['units'].values():
            required[(u['level'], u['ruleId'], u['ruleVersion'])] = list(u['sample'])
    else:
        for qid in m['questionHashes']:
            q = ctx.questions.get(qid)
            if q:
                required[(q.get('officialLevel'), q.get('ruleId'), q.get('ruleVersion'))].append(qid)
    by_id = {i['questionId']: i for i in items}
    keys = set(required) | {(i['level'], i['ruleId'], i['ruleVersion']) for i in items}
    units = []
    for (lv, rid, ver) in sorted(keys, key=lambda k: (k[0] or 0, k[1] or '', k[2] or '')):
        req = required.get((lv, rid, ver), [])
        its = [by_id[q] for q in req if q in by_id]
        sev = Counter(i['aiReview']['severity'] for i in its)
        dec = Counter(i['aiReview']['decision'] for i in its)
        n_req = len(req)
        stale = sum(1 for i in its if i['stale'])
        schema_failed = sum(1 for i in its if i['aiReview']['decision'] == 'pass' and not i['schemaValidated'])
        complete = n_req > 0 and len(its) == n_req
        gate = complete and sev['severe'] == 0 and sev['moderate'] <= MODERATE_MAX_RATE * n_req and stale == 0 and schema_failed == 0 and dec['rule-fix'] == 0
        u = {'level': lv, 'ruleId': rid, 'ruleVersion': ver, 'requiredSample': n_req, 'reviewed': len(its), 'missing': n_req - len(its),
             'complete': complete, 'severe': sev['severe'], 'moderate': sev['moderate'], 'minor': sev['minor'],
             'moderateRate': round(sev['moderate'] / n_req, 4) if n_req else 0, 'stale': stale, 'schemaFailed': schema_failed,
             'decisions': dict(dec), 'gatePassed': gate, 'perQuestionOnly': per_q_only, 'howardDecision': None}
        why = []
        if per_q_only:
            why.append('逐題限定批次 (D1)')
        if partial:
            why.append('紀錄只回填部分樣本 (--allow-partial)')
        if not complete:
            why.append(f'必審樣本尚缺 {n_req - len(its)} 題')
        if not gate and complete:
            why.append('未達門檻 (嚴重 0、中度 ≤ 2%、無失效、無程式驗證失敗、無需修正規則)')
        lu = (lock or {}).get('units', {}).get(unit_key(lv, rid)) if lock else None
        if lock and lu and lu.get('ruleVersion') == ver:
            u['populationLock'] = lu
            pop = lu['population']
            drift = sum(1 for q, h in pop.items() if q not in ctx.questions or ctx.qhash(q) != h)
            cur = [q for q in population(ctx, m['batch']) if ctx.questions[q].get('officialLevel') == lv and ctx.questions[q].get('ruleId') == rid]
            added = sum(1 for q in cur if q not in pop)
            u['populationCheck'] = {'lockedCount': len(pop), 'changedOrGone': drift, 'added': added, 'ok': drift == 0 and added == 0}
            if drift or added:
                why.append(f'審查母體已改變 (改變或消失 {drift}、新增 {added})')
        elif not per_q_only:
            why.append('審查包沒有母體鎖定 (需 5.1a-2 以上版本匯出)')
        u['levelEligible'] = not why
        u['levelIneligibleReasonsZh'] = why
        units.append(u)
    return units


def proposals(rec):
    """依 ChatGPT 判定整理建議操作 (待 Howard 決定；本工具不執行)。"""
    ok = [i['questionId'] for i in rec['items'] if i['aiReview']['decision'] == 'pass' and i['schemaValidated'] and not i['stale']]
    return {
        'authorizeQuestionsAfterHowardApproval': ok,
        'excludeCandidates': [{'questionId': i['questionId'], 'reasonZh': i['aiReview']['reasonZh']} for i in rec['items'] if i['aiReview']['decision'] == 'reject'],
        'derivedHoldsCandidates': [{'questionId': i['questionId'], 'reasonZh': i['aiReview']['reasonZh']} for i in rec['items'] if i['aiReview']['decision'] == 'hold'],
        'ruleFixes': [{'questionId': i['questionId'], 'reasonZh': i['aiReview']['reasonZh'], 'suggestionZh': i['aiReview']['suggestionZh']}
                      for i in rec['items'] if i['aiReview']['decision'] == 'rule-fix'],
        'noteZh': '以上只是建議；退回用 authorize_rules.py --exclude，暫緩寫入 content/derived-holds.json，規則修正需改引擎後重新組題並重新審查。都要 Howard 決定後才執行。',
    }


def load_record_checked(path):
    return L.load_review_record(path)


def cmd_approve(a):
    if a.by not in L.APPROVERS:
        sys.exit(f'拒絕：只有 {"、".join(sorted(L.APPROVERS))} 可以核准。')
    rec = load_record_checked(a.record)
    items = {i['questionId']: i for i in rec['items']}
    ts = now()
    if a.all_passed:
        targets = [q for q, i in items.items() if i['aiReview']['decision'] == 'pass']
    else:
        targets = a.questions
    bad = []
    for qid in targets:
        i = items.get(qid)
        if not i:
            bad.append(f'{qid} 不在紀錄中')
        elif i['stale']:
            bad.append(f'{qid} 已失效：{i["stale"]}')
        elif not i['schemaValidated']:
            bad.append(f'{qid} 程式驗證未通過')
        elif a.decision == 'approved' and i['aiReview']['decision'] != 'pass':
            bad.append(f'{qid} ChatGPT 判定為 {i["aiReview"]["decision"]}，不可核准')
    if bad:
        sys.exit('拒絕：' + '；'.join(bad[:10]))
    for qid in targets:
        items[qid]['howardDecision'] = {'decision': a.decision, 'decidedBy': a.by, 'decidedAt': ts, 'noteZh': a.note}
    for u in a.units or []:
        m = re.fullmatch(r'L?(\d):(R-[a-z-]+)', u)
        if not m:
            sys.exit(f'單位格式應為 L1:R-spelling：{u}')
        if rec.get('perQuestionOnly'):
            sys.exit(f'拒絕：{rec["batch"]} 只能逐題核准，不可核准整級單位。')
        lv, rid = int(m.group(1)), m.group(2)
        hit = [x for x in rec['units'] if x['level'] == lv and x['ruleId'] == rid]
        if not hit:
            sys.exit(f'紀錄中沒有 {u} 單位')
        if a.decision == 'approved' and rec.get('partial'):
            sys.exit(f'拒絕：紀錄只回填部分樣本 (--allow-partial)，{u} 不可核准整級授權。')
        if a.decision == 'approved' and not (hit[0].get('gatePassed') and hit[0].get('levelEligible')):
            why = '；'.join(hit[0].get('levelIneligibleReasonsZh') or ['紀錄由舊版工具產生 (無母體鎖定)'])
            sys.exit(f'拒絕：{u} 不具整級授權資格：{why}')
        hit[0]['howardDecision'] = {'decision': a.decision, 'decidedBy': a.by, 'decidedAt': ts, 'noteZh': a.note}
    rec['recordSha256'] = record_sha(rec)
    Path(a.record).write_text(json.dumps(rec, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'已寫入 Howard 決定：{len(targets)} 題、{len(a.units or [])} 個單位 ({a.decision})')


def cmd_verify(a):
    rec = load_record_checked(a.record)
    ctx = Ctx(a.content)
    probs = L.review_record_problems(rec, {i['questionId']: ctx.questions[i['questionId']] for i in rec['items'] if i['questionId'] in ctx.questions})
    gone = [i['questionId'] for i in rec['items'] if i['questionId'] not in ctx.questions]
    bad = {q for q, _ in probs} | set(gone)
    ready = [i['questionId'] for i in rec['items'] if i['questionId'] not in bad]
    print(f"紀錄 {a.record}：批次 {rec['batch']}、{len(rec['items'])} 題；可授權 {len(ready)} 題，不可授權 {len(bad)} 題")
    reasons = Counter(r for _, r in probs)
    for r, n in reasons.most_common():
        print(f'  {n} 題：{r}')
    if gone:
        print(f'  {len(gone)} 題：目前候選題中已沒有')
    if ready:
        print('授權指令 (Howard 確認後)：')
        print(f'  python3 tools/authorize_rules.py --by "Howard Chang" --review-record {a.record} --questions {" ".join(ready[:5])}{" …" if len(ready) > 5 else ""}')
    if a.json:
        Path(a.json).write_text(json.dumps({'ready': ready, 'problems': probs, 'gone': gone}, ensure_ascii=False, indent=1), encoding='utf-8')
    return 0


def cmd_plan(a):
    ctx = Ctx(a.content)
    out = plan_all(ctx, a.seed)
    txt = json.dumps(out, ensure_ascii=False, indent=1)
    if a.out:
        Path(a.out).write_text(txt + '\n', encoding='utf-8')
    for k, b in out['batches'].items():
        print(f"{k} {b['nameZh']}：母體 {b['population']}、樣本 {b['sample']}  {json.dumps(b['byType'], ensure_ascii=False)}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--content', default=str(ROOT / 'content'))
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('plan')
    p.add_argument('--seed', default=DEFAULT_SEED)
    p.add_argument('--out', default='')
    p = sub.add_parser('export')
    p.add_argument('--batch', required=True, choices=sorted(BATCHES))
    p.add_argument('--seed', default=DEFAULT_SEED)
    p.add_argument('--out', required=True)
    p.add_argument('--skipped', default='', help='node tools/build_derived.mjs --skipped 產生的略過紀錄 (列出暫不出題／排除)')
    p.add_argument('--no-xlsx', action='store_true')
    p = sub.add_parser('backfill')
    p.add_argument('--pack', required=True)
    p.add_argument('--review', required=True)
    p.add_argument('--out', required=True)
    p.add_argument('--reviewer', default='ChatGPT')
    p.add_argument('--allow-partial', action='store_true')
    p = sub.add_parser('approve')
    p.add_argument('--record', required=True)
    p.add_argument('--by', required=True)
    p.add_argument('--questions', nargs='*', default=[])
    p.add_argument('--all-passed', action='store_true')
    p.add_argument('--units', nargs='*', default=[])
    p.add_argument('--decision', default='approved', choices=['approved', 'rejected'])
    p.add_argument('--note', default='')
    p = sub.add_parser('verify')
    p.add_argument('--record', required=True)
    p.add_argument('--json', default='')
    a = ap.parse_args()
    {'plan': cmd_plan, 'export': cmd_export, 'backfill': cmd_backfill, 'approve': cmd_approve, 'verify': cmd_verify}[a.cmd](a)


if __name__ == '__main__':
    main()
