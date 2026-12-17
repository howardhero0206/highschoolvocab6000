#!/usr/bin/env python3
"""
Vocabulary 6000 Lab Phase 5 基準保存檢查 (Baseline Preservation Check)

用法 (repo 根目錄；需要 git 歷史含凍結基準 commit)：
  python3 tools/phase5_baseline_check.py [--ref 9a5e142] [--closure-ref 5ce2398] [--out PHASE5_BASELINE_PRESERVATION.json]

以 Phase 4 凍結基準 v0.15.6 (commit 9a5e142；結案紀錄 main 5ce2398) 為準，核對目前工作目錄：
- 官方詞條、教材批次、Authored 題庫檔案逐位元組相同 (沒有新增、刪除或修改；revision 沒有遞增)。
- Phase 4 審查與稽核紀錄 (content/review/) 沒有被覆寫或刪除 (Phase 5 只能新增 content/review/phase5* 檔案)。
- 暫緩、例外、等效覆蓋、Derived 授權 (4 題配對及雜湊)、Howard 答案變體決定不變。
- 固定 ID 與修訂號、6,012／66／10,189／10,990／31／139／15／32,970／10,051 等數字由資料動態計算，與基準相同。
- v0.15.6 修訂的 149 道既有題與基準逐欄相同 (Phase 5 專用檢查；Phase 4 規則「revision 必須遞增」不適用)。
- 學生端題目集合 (10,994 題) 相同；執行期題目只允許新增 answerVariants (輸入題) 及 lemma／group (Derived 輸入題) 欄位。
- Phase 5.1b 起：Howard 逐題授權的 Derived 題目必須記錄在 content/review/phase5*/HOWARD_*_AUTHORIZATION.json
  (清單雜湊重算一致、approvedBy Howard Chang、逐題授權並附審查紀錄)；只有這些題目可以新增到授權、pinned 及學生端，
  其他既有授權、pinned 題目及排除規則必須逐筆不變，數字以「基準＋Howard 授權題數」核對。
- Phase 5.1 D2 起：D2～D5 的整級授權 (authorize_rules.py --levels／--rules＋審查紀錄，quiz-rules.json 項目帶 levelGrant) 只有在
  Howard 授權紀錄以 levelGrants 逐一宣告該 (級別、規則、版本) 單位時才接受：紀錄所附審查紀錄的該單位須有 Howard 核准、母體鎖定雜湊重算一致，
  授權項目的批次、紀錄雜湊、母體雜湊須相同，題目 (questionId＋sha256) 須全部在鎖定母體及 Howard 授權清單內。D1 (Pilot) 永遠只能逐題授權。
- RB7 Final Guard (2026-12-17)：每個宣告單位以 tools/derived_review_pack.py verify_level_unit (authorize_rules.py 整級授權時的同一核對) 在授權前狀態
  (目前授權扣除該 Howard 紀錄所列題目) 重算：母體鎖定、依種子重算必審樣本、樣本完整性、stale、schemaValidated、品質門檻、partial、Howard 單位決定、
  略過項目及授權快照。授權題目須完全等於重算快照 (鎖定母體扣除有證據的略過項目)，levelGrant 逐欄等於重算統計，Howard 宣告欄位及清單與重算一致；
  每個宣告單位恰好一筆 levelGrant 項目，重複項目或重複宣告都失敗且不覆蓋先前問題。
- 學習紀錄相關程式 (ID、命名空間、資料庫、備份、FSRS、熟悉度、測驗紀錄儲存) 與基準相同。
本工具唯讀，不修改任何檔案 (除了 --out)。
"""
import argparse
import collections
import hashlib
import json
import subprocess
import sys
import tarfile
import tempfile
import io
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import v6klib as L  # noqa: E402

FROZEN = '9a5e142'
CLOSURE = '5ce2398'      # Phase 4 結案紀錄 (PR #28，只在 9a5e142 之後新增 content/review/phase4-final-remediation/ 5 個紀錄檔)
EXPECT = {'officialEntries': 6012, 'activeBatches': 66, 'approvedSenses': 10189, 'approvedAuthored': 10990, 'derivedAuthorized': 4,
          'studentSide': 10994, 'authoredHolds': 31, 'assessmentHoldRows': 139, 'variantEquivalences': 15, 'distractorRationales': 32970,
          'coverageEligible': 10051, 'coverageCovered': 10051}
IDENTICAL_FILES = ['content/authored-holds.json', 'content/derived-holds.json', 'content/derived-pinned.json', 'content/derived-answer-variants.json',
                   'content/review/assessment_holds_index.json', 'content/review/official_pos_gap_index.json',
                   'content/review/collocation_count_exceptions.json', 'content/review/phase4-final-remediation/variant_coverage_equivalence.json',
                   'schema/vocabulary-content.schema.json', 'schema/vocabulary-question.schema.json', 'manifest.webmanifest']
# 學習紀錄、FSRS、熟悉度、資料庫、備份、隔離相關程式：Phase 5.1a 不得修改
LEARNING_CODE = ['js/ids.js', 'js/namespace.js', 'js/store.js', 'js/backup.js', 'js/srs', 'js/quiz/qstore.js']
RUNTIME_ADDED_OK = {'answerVariants', 'lemma', 'group'}


def id_kind(i):
    import re
    if i.startswith('Q-'):
        return 'question'
    for k, pat in (('example', r'-EX\d+$'), ('collocation', r'-S\d{3}-C\d+$'), ('sense', r'-S\d{3}$'), ('form', r'-F\d+$'), ('entry', r'^CEEC108-L\d-\d{4}$')):
        if re.search(pat, i):
            return k
    return 'other'


def git(*a, binary=False):
    r = subprocess.run(['git', '-C', str(ROOT), *a], capture_output=True)
    if r.returncode:
        raise SystemExit(f'git {" ".join(a)} 失敗：{r.stderr.decode()[:300]}')
    return r.stdout if binary else r.stdout.decode('utf-8')


def ls_ref(ref, path):
    out = git('ls-tree', '-r', ref, '--', path)
    res = {}
    for line in out.splitlines():
        meta, name = line.split('\t', 1)
        res[name] = meta.split()[2]
    return res


# 只能新增的檔案：審查暫緩只會減少候選題 (Phase 5.1b 依 D1 審查新增 casual 例句相關暫緩)
# Phase 5.1 D2 Remediation A：Howard 逐題核定的答案變體 (SP-02 co-ordinate) 也只能附加 (既有變體逐筆相同；新增須 Howard 核定)
APPEND_ONLY_FILES = {'content/derived-holds.json': 'holds', 'content/derived-answer-variants.json': 'variants'}
# 只能依 Howard 逐題授權紀錄新增題目的檔案 (既有 pinned 題目逐筆不變)
AUTH_ADDITIVE_FILES = {'content/derived-pinned.json'}


def append_only(ref, f):
    """既有 holds／released (或 variants) 逐筆相同且順序不變、其他欄位相同；回傳 (是否符合, 新增的 questionId)。"""
    key = APPEND_ONLY_FILES.get(f, 'holds')
    if f not in ls_ref(ref, f):
        return False, []
    old = json.loads(git('show', f'{ref}:{f}'))
    new = json.loads((ROOT / f).read_text(encoding='utf-8'))
    if {k: v for k, v in old.items() if k != key} != {k: v for k, v in new.items() if k != key}:
        return False, []
    oh, nh = old.get(key) or [], new.get(key) or []
    if nh[:len(oh)] != oh:
        return False, []
    added = nh[len(oh):]
    if key == 'variants':
        ok = all(h.get('questionId') and h.get('text') and h.get('reasonZh') and h.get('decidedBy') == HOWARD_NAME and h.get('decidedAt') for h in added)
        ok = ok and len({(h['questionId'], h['text']) for h in nh}) == len(nh)
    else:
        ok = all(h.get('questionId') and h.get('reasonZh') and h.get('source') and h.get('heldAt') for h in added)
        ok = ok and len({h['questionId'] for h in nh}) == len(nh)
    return ok, [h.get('questionId') for h in added]


HOWARD_NAME = 'Howard Chang'
HOWARD_AUTH_FORMAT = 'vocab6000-lab/howard-authorization'


def approval_list_sha(items):
    """授權清單雜湊：依 questionId 排序，每行「questionId<TAB>sha256」，以換行連接後計算 SHA-256。"""
    rows = sorted((x['questionId'], x['sha256']) for x in items)
    return hashlib.sha256('\n'.join(f'{i}\t{h}' for i, h in rows).encode('utf-8')).hexdigest()


LEVEL_GRANT_BATCHES = ('D2', 'D3', 'D4', 'D5')     # D1 (Pilot 相關) 只能逐題授權


def canon_sha(obj):
    """與 tools/derived_review_pack.py canon_sha 相同 (母體鎖定雜湊)。"""
    return hashlib.sha256(json.dumps(obj, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()


def canon_same(a, b):
    """RB8 嚴格 canonical 相等 (與 canon_sha 同一序列化)：型別 (整數／浮點／布林／null)、巢狀欄位、多出的鍵都要一致，只忽略欄位順序。
    Python 的 == 會把 1733 與 1733.0、1 與 True 視為相同，不能用來核對正式授權契約。"""
    return json.dumps(a, ensure_ascii=False, sort_keys=True) == json.dumps(b, ensure_ascii=False, sort_keys=True)


LEVEL_GRANT_DECLARED_FIELDS = ('unit', 'level', 'ruleId', 'ruleVersion', 'batch', 'seed', 'populationCount', 'populationSha256', 'requiredSample', 'sampleSha256')


def _verify_declared_unit(ctx, content, rec, g, blockers):
    """RB7 Final Guard：以 tools/derived_review_pack.py verify_level_unit (authorize_rules.py 整級授權時使用的同一核對) 重新計算宣告單位。
    回傳 (授權快照 {questionId: sha256}、levelGrant 統計、問題)。核對內容＝母體鎖定、依種子重算必審樣本、樣本完整性、stale、schemaValidated、
    品質門檻 (嚴重 0、中度 ≤ 2%、無需修正規則)、partial／missing、Howard 單位決定、略過項目 (skipped) 及授權快照；
    另比照 authorize_rules.py 的 D4 授權前阻擋事項及聽力實機語音閘門。"""
    import derived_review_pack as P
    snap, info, probs = P.verify_level_unit(ctx, rec, g.get('level'), g.get('ruleId'), g.get('ruleVersion'))
    bad = [f'verify-level-unit: {p}' for p in probs]
    if not snap and not probs:
        bad.append('verify-level-unit: 鎖定母體中沒有可授權題目 (authorize_rules.py 不會建立此項目)')
    bad += [f'authorization-blocker: {x["questionId"]}' for x in snap if x['questionId'] in blockers]
    if g.get('ruleId') in ('R-listening', 'R-listen-spell') and snap:
        qs = {x['questionId']: ctx.questions[x['questionId']] for x in snap if x['questionId'] in ctx.questions}
        bad += [f'tts-gate: {q} {why}' for q, why in L.tts_gate_problems(content, ctx.cix, qs)]
    return {x['questionId']: x['sha256'] for x in snap}, info, bad


def declared_level_grants(root=ROOT, content=None):
    """Phase 5.1 D2：Howard 授權紀錄 (levelGrants) 宣告的整級授權單位 → {(級別, ruleId, 版本): 宣告內容＋核對問題}。
    每個單位都從紀錄所附的正式審查紀錄重新核對：單位有 Howard 核准、母體鎖定雜湊重算一致、批次可整級授權、紀錄雜湊相同。
    RB7 Final Guard：另以 verify_level_unit 在「目前授權扣除此 Howard 紀錄所列題目」(＝授權前狀態) 下重算每個單位，
    得到正式契約下應有的授權快照 (expectedQuestions) 及 levelGrant 統計 (expectedLevelGrant)，宣告欄位須與重算結果一致；
    Howard 授權清單須恰好等於各宣告單位授權快照的聯集。重複宣告同一單位時，先後兩筆的問題都保留 (不覆蓋)。
    content：用來重算的 content 資料夾 (預設 root/content)。"""
    out = {}
    content = Path(content) if content else Path(root) / 'content'
    files = [f for f in sorted(Path(root).glob('content/review/phase5*/HOWARD_*_AUTHORIZATION.json'))]
    docs = [(f, json.loads(f.read_text(encoding='utf-8'))) for f in files]
    docs = [(f, d) for f, d in docs if d.get('levelGrants')]
    if not docs:
        return out
    import derived_review_pack as P
    try:
        ctx = P.Ctx(content)
        blockers = L.authorization_blockers(content)
    except (OSError, ValueError, KeyError, SystemExit) as ex:
        # 無法重算 → 每個宣告單位都失敗 (fail-closed)，不略過核對
        for f, d in docs:
            for g in d['levelGrants']:
                key = (g.get('level'), g.get('ruleId'), g.get('ruleVersion'))
                out.setdefault(key, {'file': f.relative_to(root).as_posix(), 'batch': g.get('batch'), 'recordSha256': None, 'populationSha256': None,
                                     'population': {}, 'listed': {}, 'expectedQuestions': {}, 'expectedLevelGrant': {},
                                     'problems': []})['problems'].append(f'verify-level-unit: 無法載入 {content} ({type(ex).__name__})')
        return out
    base_auth = dict(ctx.auth)
    try:
        for f, d in docs:
            rel = f.relative_to(root).as_posix()
            rp = Path(root) / (d.get('reviewRecord') or '')
            rec = json.loads(rp.read_text(encoding='utf-8')) if d.get('reviewRecord') and rp.is_file() else {}
            listed = {x.get('questionId'): x.get('sha256') for x in d.get('questions') or [] if isinstance(x, dict)}
            # 授權前狀態：此 Howard 紀錄所列題目尚未授權 (其他既有授權照常，「已授權」略過以此判定)
            ctx.auth = {k: v for k, v in base_auth.items() if k not in listed}
            union = {}
            keys = []
            for g in d['levelGrants']:
                key = (g.get('level'), g.get('ruleId'), g.get('ruleVersion'))
                u = next((x for x in rec.get('units') or [] if x.get('level') == g.get('level') and x.get('ruleId') == g.get('ruleId')), None) or {}
                lk = u.get('populationLock') or {}
                pop = lk.get('population') or {}
                hd = u.get('howardDecision') or {}
                bad = []
                if not u:
                    bad.append('unit-not-in-review-record')
                if not (hd.get('decision') == 'approved' and hd.get('decidedBy') == HOWARD_NAME):
                    bad.append('unit-not-approved-by-howard')
                if u.get('ruleVersion') != g.get('ruleVersion'):
                    bad.append('rule-version')
                if not pop or canon_sha(pop) != lk.get('populationSha256') or lk.get('populationSha256') != g.get('populationSha256') \
                        or len(pop) != lk.get('populationCount') or lk.get('populationCount') != g.get('populationCount'):
                    bad.append('population-lock')
                if g.get('batch') not in LEVEL_GRANT_BATCHES or rec.get('batch') != g.get('batch') or lk.get('batch') != g.get('batch') or rec.get('perQuestionOnly'):
                    bad.append('batch')
                if rec.get('format') != L.REVIEW_RECORD_FORMAT or not rec.get('recordSha256') or rec.get('recordSha256') != d.get('reviewRecordSha256') \
                        or canon_sha({k: v for k, v in rec.items() if k != 'recordSha256'}) != rec.get('recordSha256'):
                    bad.append('review-record-sha')
                missing = [k for k in LEVEL_GRANT_DECLARED_FIELDS if k not in g]
                if missing or g.get('unit') != f"L{g.get('level')}:{g.get('ruleId')}":
                    bad.append('declared-fields: ' + ','.join(missing or ['unit']))
                expected, info = {}, {}
                if u and rec:
                    expected, info, vbad = _verify_declared_unit(ctx, content, rec, g, blockers)
                    bad += vbad
                    sev = info.get('severities') or {}
                    want = {'seed': info.get('seed'), 'populationCount': info.get('population'), 'populationSha256': info.get('populationSha256'),
                            'requiredSample': info.get('requiredSample'), 'sampleSha256': lk.get('sampleSha256'), 'samplePass': info.get('passedInSample'),
                            'none': sev.get('none', 0), 'minor': sev.get('minor', 0), 'moderate': sev.get('moderate', 0), 'severe': sev.get('severe', 0)}
                    bad += [f'declared-{k}' for k, v in want.items() if (k in g or k in LEVEL_GRANT_DECLARED_FIELDS) and not canon_same(g.get(k), v)]
                    union.update(expected)
                else:
                    bad.append('verify-level-unit: 無法重算 (紀錄或單位不存在)')
                entry = {'file': rel, 'batch': g.get('batch'), 'recordSha256': rec.get('recordSha256'), 'populationSha256': lk.get('populationSha256'),
                         'population': pop, 'listed': listed, 'expectedQuestions': expected, 'expectedLevelGrant': info, 'problems': bad}
                if key in out:
                    # 重複宣告：保留先前結果，並把後一筆的問題附加上去 (不覆蓋)
                    out[key]['problems'] += ['duplicate-unit'] + [p for p in bad if p not in out[key]['problems']]
                    out[key].setdefault('duplicates', []).append(rel)
                else:
                    out[key] = entry
                keys.append(key)
            if union != listed:
                why = (f'howard-list≠verified-unit-snapshots (清單 {len(listed)} 題、重算 {len(union)} 題、'
                       f'不在重算 {sum(1 for q in listed if union.get(q) != listed[q])} 題、未列入 {sum(1 for q in union if listed.get(q) != union[q])} 題)')
                for k in set(keys):
                    out[k]['problems'].append(why)
    finally:
        ctx.auth = base_auth
    return out


def level_grant_entry_problems(e, grants):
    """quiz-rules.json 的整級授權項目 (levelGrant) 是否恰好對應 Howard 授權紀錄宣告的單位；回傳問題 (空＝符合)。
    RB7 Final Guard：授權題目 (questionId＋sha256) 須「完全等於」正式契約重算的授權快照 (鎖定母體扣除有證據的略過項目，不是只檢查子集)，
    levelGrant 的 batch、seed、recordSha256、populationSha256、population、requiredSample、reviewed、passedInSample、severities、skipped、
    authorized 須與 verify_level_unit 重算結果逐欄相同 (不可多欄或少欄)。
    RB8：逐欄及授權題目項目都用嚴格 canonical 比對 (canon_same)，值為 null 的多餘欄位、等值浮點／布林表示 (含巢狀欄位) 都不符。"""
    g = e.get('levelGrant') or {}
    d = grants.get((e.get('level'), e.get('ruleId'), e.get('version')))
    if not g:
        return ['not-a-level-grant']
    if not d:
        return ['level-grant-not-declared-by-howard']
    bad = list(d['problems'])
    if e.get('authorizedBy') != HOWARD_NAME or not e.get('authorizedAt'):
        bad.append('authorizedBy/authorizedAt')
    if g.get('batch') != d['batch'] or g.get('batch') not in LEVEL_GRANT_BATCHES:
        bad.append('batch')
    if g.get('recordSha256') != d['recordSha256']:
        bad.append('recordSha256')
    if g.get('populationSha256') != d['populationSha256']:
        bad.append('populationSha256')
    qs = e.get('questions') or []
    if not qs or len({x.get('questionId') for x in qs}) != len(qs) or g.get('authorized') != len(qs):
        bad.append('questions/count')
    if any(d['population'].get(x.get('questionId')) != x.get('sha256') for x in qs):
        bad.append('questions-outside-locked-population')
    if any(d['listed'].get(x.get('questionId')) != x.get('sha256') for x in qs):
        bad.append('questions-outside-howard-list')
    got = {x.get('questionId'): x.get('sha256') for x in qs}
    want = d.get('expectedQuestions') or {}
    if got != want or len(qs) != len(want):
        bad.append(f'questions≠verified-snapshot (授權 {len(qs)} 題、重算 {len(want)} 題、'
                   f'少 {sum(1 for q in want if got.get(q) != want[q])} 題、多 {sum(1 for q in got if want.get(q) != got[q])} 題)')
    elif not canon_same(sorted(qs, key=lambda x: str(x.get('questionId'))), [{'questionId': q, 'sha256': want[q]} for q in sorted(want)]):
        bad.append('questions-fields≠verified-snapshot')     # 題目相同但項目表示不同 (例：多出 null 欄位)
    exp = d.get('expectedLevelGrant') or {}
    # RB8：逐欄嚴格 canonical 比對——缺欄與值為 null 的多餘欄位不混同，等值浮點／布林表示視為不同 (含巢狀欄位)
    diff = sorted(k for k in set(g) | set(exp) if (k in g) != (k in exp) or not canon_same(g.get(k), exp.get(k)))
    if diff:
        bad.append('levelGrant-fields≠verified: ' + ','.join(diff))
    return bad


def level_grant_set_problems(entries, grants):
    """整級授權項目的唯一性與完整覆蓋：同一單位只能有一筆 levelGrant 項目、每個 Howard 宣告單位恰好一筆項目、
    同一題不可出現在兩筆整級授權項目。entries＝要核對的 levelGrant 項目 (依 quiz-rules.json 順序)。"""
    bad = []
    seen = collections.Counter((e.get('level'), e.get('ruleId'), e.get('version')) for e in entries if e.get('levelGrant'))
    bad += [f'duplicate-level-grant-entry: L{k[0]} {k[1]} {k[2]} ×{n}' for k, n in sorted(seen.items(), key=str) if n > 1]
    bad += [f'declared-unit-without-entry: L{k[0]} {k[1]} {k[2]}' for k in sorted(grants, key=str) if seen.get(k, 0) == 0]
    qcount = collections.Counter(x.get('questionId') for e in entries if e.get('levelGrant') for x in e.get('questions') or [])
    dup_q = sorted(q for q, n in qcount.items() if n > 1)
    if dup_q:
        bad.append(f'question-in-multiple-level-grants: {len(dup_q)} 題 (例：{dup_q[0]})')
    return bad


def level_grant_report(entries, grants):
    """main 用：levelGrant 項目逐筆核對 (以位置標示，不以單位 key 合併，重複單位不會覆蓋先前結果)＋唯一性／完整覆蓋。
    回傳 ([(標籤, 問題)] 依 entries 中 levelGrant 項目順序, 集合層級問題)。"""
    per = [(f"#{i + 1} L{e.get('level')} {e.get('ruleId')} {e.get('version')}", level_grant_entry_problems(e, grants))
           for i, e in enumerate(entries) if e.get('levelGrant')]
    return per, level_grant_set_problems(entries, grants)


def howard_authorizations(root=ROOT):
    """讀取 content/review/phase5*/HOWARD_*_AUTHORIZATION.json；回傳 (questionId→sha256, 各檔摘要, 問題)。"""
    allowed, info, problems = {}, [], []
    for f in sorted(Path(root).glob('content/review/phase5*/HOWARD_*_AUTHORIZATION.json')):
        rel = f.relative_to(root).as_posix()
        d = json.loads(f.read_text(encoding='utf-8'))
        qs = d.get('questions') or []
        calc = approval_list_sha(qs) if all(isinstance(x, dict) and x.get('questionId') and x.get('sha256') for x in qs) else None
        rec_path = Path(root) / (d.get('reviewRecord') or '')
        rec_ok = bool(d.get('reviewRecord')) and rec_path.is_file()
        rec_sha = json.loads(rec_path.read_text(encoding='utf-8')).get('recordSha256') if rec_ok else None
        bad = []
        if d.get('format') != HOWARD_AUTH_FORMAT:
            bad.append('format')
        if d.get('approvedBy') != HOWARD_NAME or not d.get('approvedAt'):
            bad.append('approvedBy/approvedAt')
        if calc is None or calc != d.get('approvalListSha256'):
            bad.append('approvalListSha256')
        if d.get('count') != len(qs) or len({x['questionId'] for x in qs}) != len(qs):
            bad.append('count/duplicates')
        if not rec_ok or not rec_sha:
            bad.append('reviewRecord')
        if d.get('levelGrants'):
            # Phase 5.1 D2：整級授權紀錄須記錄所附審查紀錄的雜湊；授權清單只能是宣告單位的鎖定母體題目
            if d.get('authorizationMode') != 'level-grant' or d.get('reviewRecordSha256') != rec_sha:
                bad.append('levelGrants/reviewRecordSha256')
            rec_units = json.loads(rec_path.read_text(encoding='utf-8')).get('units') or [] if rec_ok else []
            pops = {}
            for g in d['levelGrants']:
                u = next((x for x in rec_units if x.get('level') == g.get('level') and x.get('ruleId') == g.get('ruleId')), None) or {}
                pops.update((u.get('populationLock') or {}).get('population') or {})
            if any(pops.get(x.get('questionId')) != x.get('sha256') for x in qs):
                bad.append('levelGrants/questions-outside-locked-population')
        for x in qs:
            if x['questionId'] in allowed and allowed[x['questionId']] != x['sha256']:
                bad.append('conflict:' + x['questionId'])
            allowed[x['questionId']] = x['sha256']
        info.append({'file': rel, 'approvedBy': d.get('approvedBy'), 'approvedAt': d.get('approvedAt'), 'count': len(qs),
                     'approvalListSha256': d.get('approvalListSha256'), 'recomputed': calc, 'reviewRecord': d.get('reviewRecord'),
                     'reviewRecordSha256': rec_sha, 'problems': bad})
        problems += [f'{rel}: {b}' for b in bad]
    return allowed, info, problems


def blob_sha(path):
    return git('hash-object', str(path)).strip()


def tree_compare(ref, path, allow_new_prefix=None):
    base = ls_ref(ref, path)
    cur = {p.relative_to(ROOT).as_posix(): p for p in sorted((ROOT / path).rglob('*')) if p.is_file() and '__pycache__' not in p.parts}
    changed = [f for f, h in base.items() if f in cur and blob_sha(cur[f]) != h]
    removed = [f for f in base if f not in cur]
    added = sorted(set(cur) - set(base))
    bad_added = [f for f in added if not (allow_new_prefix and any(f.startswith(x) for x in allow_new_prefix))]
    return {'baseFiles': len(base), 'currentFiles': len(cur), 'changed': changed, 'removed': removed, 'added': added, 'disallowedAdded': bad_added}


def export_ref(ref, paths, dest):
    data = git('archive', '--format=tar', ref, *paths, binary=True)
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        t.extractall(dest, filter='data') if sys.version_info >= (3, 12) else t.extractall(dest)


def metrics(root):
    """由 content/ 及 data/ 動態計算基準數字與 ID→revision 對照。"""
    root = Path(root)
    content = root / 'content'
    off = L.load_json(next((content / 'official').glob('*.json')))
    off_entries = off.get('entries') or off.get('words') or []
    docs = L.active_content_docs(content)
    cix = L.content_index(docs)
    approved_senses = {sid for sid, (e, s) in cix['senses'].items() if L.is_approved(s) and L.is_approved(e)}
    revs = {}
    for d in docs:
        for e in d['entries']:
            revs[e['entryId']] = L.revision_of(e)
            for f in e.get('forms') or []:
                revs[f['formId']] = L.revision_of(f)
            for s in e.get('senses') or []:
                revs[s['senseId']] = L.revision_of(s)
                for x in s.get('examples') or []:
                    revs[x['exampleId']] = L.revision_of(x)
                for c in s.get('collocations') or []:
                    if c.get('collocationId'):
                        revs[c['collocationId']] = L.revision_of(c)
    qs = {}
    for p in sorted((content / 'questions').glob('L*/*.json')):
        for q in L.load_json(p).get('questions') or []:
            qs[q['questionId']] = q
            revs[q['questionId']] = L.revision_of(q)
    appr = {i for i, q in qs.items() if L.is_approved(q)}
    rationales = sum(1 for i in appr for o in qs[i].get('options') or [] if (o.get('rationaleZh') or '').strip())
    holds_ix = L.load_json(content / 'review' / 'assessment_holds_index.json')['senses']
    held = {h['senseId'] for h in holds_ix} & approved_senses
    veq = L.load_json(content / 'review' / 'phase4-final-remediation' / 'variant_coverage_equivalence.json')
    rules = L.load_json(content / 'quiz-rules.json')
    auth = {x['questionId']: x['sha256'] for a in rules.get('authorized') or [] for x in a.get('questions') or []}
    rt = L.runtime_questions(root / 'data')
    rt_senses = set()
    for q in rt:
        for sid in L.question_senses(q):
            rt_senses.add(sid)
    eligible = approved_senses - held
    covered_q = eligible & rt_senses
    covered_eq = {x['senseId'] for x in veq['items']} & (eligible - covered_q)
    return {
        'officialEntries': len(off_entries), 'activeBatches': len(docs), 'approvedSenses': len(approved_senses), 'authoredAll': len(qs),
        'approvedAuthored': len(appr), 'derivedAuthorized': len(auth), 'studentSide': len(rt),
        'authoredHolds': len(L.load_json(content / 'authored-holds.json')['holds']), 'assessmentHoldRows': len(holds_ix),
        'variantEquivalences': len(veq['items']), 'distractorRationales': rationales,
        'coverageEligible': len(eligible), 'coverageCovered': len(covered_q) + len(covered_eq), 'coverageByQuestion': len(covered_q), 'coverageByEquivalence': len(covered_eq),
        '_revs': revs, '_qs': qs, '_auth': auth, '_rt': {q['questionId']: q for q in rt}, '_rules': rules,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--ref', default=FROZEN)
    ap.add_argument('--closure-ref', default=CLOSURE)
    ap.add_argument('--out', default='')
    a = ap.parse_args()
    ref_commit = git('rev-parse', a.ref + '^{commit}').strip()
    R, FAIL = {}, []

    def chk(name, ok, **info):
        R[name] = {'pass': bool(ok), **info}
        if not ok:
            FAIL.append(name)

    # 1. 檔案層級
    for path, key in [('content/official', 'official-identical'), ('content/batches', 'content-batches-identical'), ('content/questions', 'authored-banks-identical')]:
        t = tree_compare(ref_commit, path)
        chk(key, not t['changed'] and not t['removed'] and not t['added'], **t)
    closure_commit = git('rev-parse', a.closure_ref + '^{commit}').strip()
    t = tree_compare(closure_commit, 'content/review', allow_new_prefix=['content/review/phase5'])
    t['comparedWith'] = closure_commit
    chk('phase4-review-records-preserved', not t['changed'] and not t['removed'] and not t['disallowedAdded'], **t,
        noteZh='Phase 4 審查、稽核、結案紀錄不得覆寫或刪除；Phase 5 紀錄只能新增在 content/review/phase5*。')
    diffs = {f: ls_ref(ref_commit, f).get(f) != blob_sha(ROOT / f) for f in IDENTICAL_FILES if f not in APPEND_ONLY_FILES and f not in AUTH_ADDITIVE_FILES}
    files = {f: ('changed' if v else 'identical') for f, v in diffs.items()}
    appended = {}
    for f in APPEND_ONLY_FILES:
        ok, added = append_only(ref_commit, f)
        files[f] = ('identical' if not added else 'append-only') if ok else 'changed'
        diffs[f] = not ok
        if added:
            appended[f] = added
    allowed, auth_info, auth_problems = howard_authorizations()
    chk('howard-authorization-records', not auth_problems, records=auth_info, problems=auth_problems, authorizedAdditions=len(allowed),
        noteZh='Phase 5 新增的 Derived 授權必須有 Howard 逐題授權紀錄 (HOWARD_*_AUTHORIZATION.json)：清單雜湊重算一致、逐題列出 questionId 與 sha256、附正式審查紀錄。')
    for f in AUTH_ADDITIVE_FILES:
        old = json.loads(git('show', f'{ref_commit}:{f}'))
        new = json.loads((ROOT / f).read_text(encoding='utf-8'))
        oq = {q['questionId']: q for q in old.get('questions') or []}
        nq = {q['questionId']: q for q in new.get('questions') or []}
        same_meta = {k: v for k, v in old.items() if k != 'questions'} == {k: v for k, v in new.items() if k != 'questions'}
        kept = all(nq.get(i) == q for i, q in oq.items())
        add = {i: q for i, q in nq.items() if i not in oq}
        add_ok = set(add) == set(allowed) and all(L.question_hash(q) == allowed[i] for i, q in add.items())
        ok = same_meta and kept and add_ok and len(nq) == len(new.get('questions') or [])
        files[f] = ('identical' if not add else 'authorized-additions') if ok else 'changed'
        diffs[f] = not ok
        if add:
            appended[f] = sorted(add)
    chk('holds-exceptions-decisions-identical', not any(diffs.values()), files=files, appended={k: (v if len(v) <= 60 else {'count': len(v), 'first': v[:20]}) for k, v in appended.items()},
        noteZh='Phase 4 暫不出題、例外、決定紀錄與 v0.15.6 相同；content/derived-holds.json 只能「少出題」：既有暫緩及解除紀錄逐筆相同，'
               'Phase 5 只能在最後新增暫緩 (須附 reasonZh、source、heldAt)，不得刪除或改寫；content/derived-answer-variants.json 同樣只能在最後新增 Howard 逐題核定的變體 (Remediation A SP-02)；content/derived-pinned.json 既有題目逐筆不變，'
               '只能新增 Howard 逐題授權紀錄所列題目 (內容雜湊須一致)。')
    learn = {}
    for p in LEARNING_CODE:
        base = ls_ref(ref_commit, p)
        for f, h in base.items():
            learn[f] = 'identical' if (ROOT / f).exists() and blob_sha(ROOT / f) == h else 'changed'
    chk('learning-records-code-identical', all(v == 'identical' for v in learn.values()), files=learn,
        noteZh='ID、命名空間 (隔離)、IndexedDB、備份格式、FSRS／熟悉度 (js/srs)、測驗紀錄儲存 (qstore) 程式與 v0.15.6 相同。')

    # 2. 動態計算數字
    with tempfile.TemporaryDirectory(prefix='v6k-p5base-') as tmp:
        export_ref(ref_commit, ['content', 'data'], tmp)
        B = metrics(tmp)
    C = metrics(ROOT)
    plus = {'derivedAuthorized': len(allowed), 'studentSide': len(allowed)}
    nums = {k: {'expected': v, 'baseline': B[k], 'howardAuthorizedAdditions': plus.get(k, 0), 'expectedCurrent': v + plus.get(k, 0), 'current': C[k]}
            for k, v in EXPECT.items()}
    chk('baseline-counts', all(x['expected'] == x['baseline'] and x['expectedCurrent'] == x['current'] for x in nums.values()), counts=nums,
        coverage={'baseline': [B['coverageByQuestion'], B['coverageByEquivalence']], 'current': [C['coverageByQuestion'], C['coverageByEquivalence']]})
    rb, rc = B['_revs'], C['_revs']
    rev_changed = sorted(i for i in rb if i in rc and rb[i] != rc[i])
    chk('ids-and-revisions-identical', set(rb) == set(rc) and not rev_changed, ids=len(rc), idsByKind=dict(collections.Counter(id_kind(i) for i in rc)),
        removed=sorted(set(rb) - set(rc))[:20], added=sorted(set(rc) - set(rb))[:20], revisionChanged=rev_changed[:20])
    rec = L.load_json(ROOT / 'content' / 'review' / 'phase4-final-remediation' / 'existing_question_revision_record.json')
    leak = L.load_json(ROOT / 'content' / 'review' / 'phase4-final-remediation' / 'claude_leak_fix_record.json')
    ids149 = sorted({r['questionId'] for r in rec} | {r['questionId'] for r in leak})
    diff149 = [i for i in ids149 if B['_qs'].get(i) != C['_qs'].get(i)]
    chk('existing-149-preserved-since-v0.15.6', len(ids149) == 149 and not diff149, count=len(ids149), changed=diff149,
        noteZh='Phase 5 專用：v0.15.6 修訂的 149 題與凍結基準逐欄相同 (revision 不再遞增)。Phase 4 結案時的同名檢查要求「revision 比 Phase 4 前增加」，'
               '以 v0.15.6 為基準重跑必然為 false，不適用 Phase 5，原 Phase 4 紀錄保留不覆寫。')
    rb_rules, rc_rules = B['_rules'], C['_rules']
    base_kept = all(C['_auth'].get(i) == h for i, h in B['_auth'].items())
    auth_added = {i: h for i, h in C['_auth'].items() if i not in B['_auth']}
    added_ok = auth_added == allowed
    ob, oc = rb_rules.get('authorized') or [], rc_rules.get('authorized') or []
    canon = lambda x: json.dumps(x, ensure_ascii=False, sort_keys=True)
    entries_kept = collections.Counter(map(canon, ob)) - collections.Counter(map(canon, oc)) == collections.Counter()
    oc_new = list((collections.Counter(map(canon, oc)) - collections.Counter(map(canon, ob))).elements())
    rec_shas = {x['reviewRecordSha256'] for x in auth_info}
    new_entries = [json.loads(x) for x in oc_new]
    grants = declared_level_grants()
    # RB7 Final Guard：逐筆 (依位置) 核對，不以單位 key 合併；另核對唯一性及宣告單位完整覆蓋
    lg_per, lg_set = level_grant_report(new_entries, grants)
    lg_iter = iter(lg_per)
    entries_ok = not lg_set
    for e in new_entries:
        if e.get('levelGrant'):
            entries_ok = not next(lg_iter)[1] and entries_ok
        else:
            entries_ok = bool(e.get('questions') and e.get('authorizedBy') == HOWARD_NAME and e.get('authorizedAt')
                              and (e.get('reviewRecord') or {}).get('recordSha256') in rec_shas) and entries_ok
    entries_cover = sorted(x['questionId'] for e in new_entries for x in e.get('questions') or []) == sorted(auth_added)
    excl_same = rb_rules.get('exclusions') == rc_rules.get('exclusions')
    chk('derived-authorization-preserved', base_kept and added_ok and entries_kept and entries_ok and entries_cover and excl_same and not auth_problems,
        baselineAuthorized=sorted(B['_auth']), baselineSha256Unchanged=base_kept, baselineEntriesPreserved=entries_kept,
        howardAuthorizedAdded=len(auth_added), addedEqualsHowardList=added_ok, newEntries=len(new_entries),
        newEntriesPerQuestionByHowardWithReviewRecord=entries_ok, newEntriesCoverAdded=entries_cover, exclusionsUnchanged=excl_same,
        newLevelGrantEntries=len(lg_per), declaredLevelGrantUnits=len(grants), levelGrantProblems={k: v for k, v in lg_per if v},
        levelGrantSetProblems=lg_set,
        levelGrantVerifiedQuestions=sum(len(v.get('expectedQuestions') or {}) for v in grants.values()),
        noteZh='原 4 題配對授權及雜湊逐筆不變；新增授權只能是 Howard 逐題授權紀錄所列題目 (questionId 與 sha256 完全一致)，'
               '每筆為逐題授權、authorizedBy Howard Chang 並附審查紀錄雜湊；Phase 5.1 D2 起 D2～D5 整級授權 (levelGrant) 只接受 Howard 授權紀錄 levelGrants 宣告的單位 '
               '(單位 Howard 核准、母體鎖定、紀錄雜湊、題目 SHA 全部一致；D1 不可整級)；RB7 Final Guard 起，每個宣告單位以 verify_level_unit '
               '(authorize_rules.py 授權時的同一核對) 在授權前狀態重算：授權題目須完全等於重算快照 (鎖定母體扣除有證據的略過項目)、levelGrant 逐欄相同、'
               '紀錄的樣本完整性及品質門檻重新核對、Howard 清單＝各單位快照聯集；每個宣告單位恰好一筆項目，不可重複；排除規則不變。')
    vb = {r['ruleId']: r['version'] for r in rb_rules['rules']}
    vc = {r['ruleId']: r['version'] for r in rc_rules['rules']}
    R['rule-version-changes'] = {'pass': True, 'changes': {k: [vb.get(k), vc.get(k)] for k in sorted(set(vb) | set(vc)) if vb.get(k) != vc.get(k)},
                                 'addedPolicies': sorted(set(rc_rules) - set(rb_rules)),
                                 'noteZh': '規則改版只影響尚未授權的候選題；R-matching 維持 1.1.0，4 題已授權配對不受影響。'}
    # 3. 學生端執行期
    rtb, rtc = B['_rt'], C['_rt']
    field_changes = collections.Counter()
    bad_rt = []
    for i, qb in rtb.items():
        qc = rtc.get(i)
        if qc is None:
            continue
        added = set(qc) - set(qb)
        removed = set(qb) - set(qc)
        changed = {k for k in set(qb) & set(qc) if qb[k] != qc[k]}
        for k in added:
            field_changes['+' + k] += 1
        if removed or changed or (added - RUNTIME_ADDED_OK):
            bad_rt.append({'questionId': i, 'removed': sorted(removed), 'changed': sorted(changed), 'added': sorted(added - RUNTIME_ADDED_OK)})
    rt_added = set(rtc) - set(rtb)
    chk('student-side-runtime-preserved', set(rtb) <= set(rtc) and rt_added == set(allowed) and len(rtc) == EXPECT['studentSide'] + len(allowed) and not bad_rt,
        baseline=len(rtb), current=len(rtc), howardAuthorizedAdditions=len(allowed), addedEqualsHowardList=rt_added == set(allowed),
        removed=sorted(set(rtb) - set(rtc))[:20], added=len(rt_added), addedOutsideHowardList=sorted(rt_added - set(allowed))[:20],
        addedFields=dict(field_changes), problems=bad_rt[:20],
        noteZh='學生端既有題目不變 (只允許新增 answerVariants 及 Derived 輸入題 lemma／group 欄位)；新增題目必須恰好是 Howard 逐題授權紀錄所列題目。')
    out = {'documentType': 'phase5-baseline-preservation', 'formatVersion': 1, 'ref': a.ref, 'refCommit': ref_commit, 'closureCommit': closure_commit,
           'head': git('rev-parse', 'HEAD').strip(), 'workingTreeDirty': bool(git('status', '--porcelain').strip()),
           'pass': not FAIL, 'failed': FAIL, 'checks': R}
    txt = json.dumps(out, ensure_ascii=False, indent=1)
    if a.out:
        Path(a.out).write_text(txt + '\n', encoding='utf-8')
    print(json.dumps({k: v['pass'] for k, v in R.items()}, ensure_ascii=False))
    print('Phase 5 基準保存檢查：' + ('全部通過' if not FAIL else '未通過 ' + '、'.join(FAIL)))
    sys.exit(1 if FAIL else 0)


if __name__ == '__main__':
    main()
