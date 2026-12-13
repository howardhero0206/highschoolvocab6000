#!/usr/bin/env python3
"""
Phase 3.4：標準化批次教材及題庫匯入 (ChatGPT 交付 → 待審區 → Howard 核准 → 正式 content/ → 建置)

用法 (repo 根目錄)：
  1. 匯入待審區 (不會修改正式教材)：
     python3 tools/import_batch.py stage <檔案.json|檔案.zip> [...] [--dry-run] [--report-dir DIR]
  2. 列出待審區：python3 tools/import_batch.py list
  3. Howard 審查後核准 (沿用 tools/approve_batch.py；可整批、部分或指定 ID)：
     python3 tools/approve_batch.py content/staging/<importId>/batches/L1/B-L1-001.json --by "Howard Chang" --all
     python3 tools/approve_batch.py content/staging/<importId>/questions/L1/QB-L1-001.json --by "Howard Chang" --ids Q-…
  4. 鎖定核准版本 (記錄每個檔案核准後的 SHA-256；之後檔案若被修改，promote 會拒絕)：
     python3 tools/import_batch.py lock <importId> --by "Howard Chang" [--hold Q-… --reason "…"]
  5. 移入正式 content/ 並建置 (原子操作：任何一步失敗會完整還原)：
     python3 tools/import_batch.py promote <importId> --by "Howard Chang" [--dry-run] [--skip-tests]
  6. 放棄待審批次：python3 tools/import_batch.py discard <importId>
  中斷復原：上一次 promote 中斷 (例如關閉終端機) 時，下一次執行任何指令會先依交易紀錄還原。

stage 檢查：來源檔 SHA-256、JSON／ZIP 格式 (拒絕路徑穿越、非 JSON 檔)、Schema、官方詞條 ID／詞頭／級別、
批次 ID 與級別、同批次及跨批次 (正式 content/、待審區、同一次匯入的其他檔案) ID 衝突、revision 及 supersedes、
dependsOn、批次大小 (教材建議 100、最多 200 詞條；題庫最多 500 題；同批只含一個官方級別)、已完成詞條不得重複匯入、
MOCK (模擬) 批次不得進入正式 content/。
promote 步驟：驗證鎖定雜湊 → 複製到 content/ → 驗證全部教材與題庫 → 產生 Derived 候選題 (待審，不授權)
→ 建置學生 runtime (只含已核准；含重建驗證) → 更新離線清單 → 回歸檢查 → 批次報告。
機械驗證通過 ≠ 英文品質審查通過：自然度、CEFR、詞義正確性、答案唯一性、誘答品質須由 ChatGPT 審查及 Howard 核准。
本工具不產生、不修改任何英文內容；不會核准任何資料 (核准只能由 Howard 以 approve_batch.py 執行)。
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from datetime import datetime, timezone, timedelta
from pathlib import Path, PurePosixPath

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402

TZ = timezone(timedelta(hours=8))
RECOMMENDED_ENTRIES = 100


def now():
    return datetime.now(TZ).isoformat(timespec='seconds')


def sha_bytes(b):
    return hashlib.sha256(b).hexdigest()


class Ctx:
    def __init__(self, root, content):
        self.root = Path(root).resolve()
        self.content = Path(content).resolve()
        self.staging = self.content / 'staging'
        self.journal = self.staging / '.transaction.json'
        # 模擬 (MOCK) 批次只允許在測試沙箱 (repo 複本，有 .v6k-test-sandbox 標記且不是 git 工作目錄) 使用
        self.sandbox = (self.root / '.v6k-test-sandbox').exists() and not (self.root / '.git').exists()


# ------------------------------------------------------------------ 讀取來源
def read_sources(paths):
    """回傳 [(來源名稱, bytes, sha256, 外層檔案)]；ZIP 只讀取 .json，拒絕絕對路徑及 .. 路徑穿越。"""
    out, errors = [], []
    for p in paths:
        p = Path(p)
        b = p.read_bytes()
        if p.suffix.lower() == '.zip':
            try:
                z = zipfile.ZipFile(p)
            except zipfile.BadZipFile:
                errors.append(f'{p.name}：不是有效的 ZIP 檔')
                continue
            for info in z.infolist():
                n = PurePosixPath(info.filename)
                if info.is_dir():
                    continue
                if n.is_absolute() or '..' in n.parts:
                    errors.append(f'{p.name}:{info.filename}：拒絕路徑穿越的檔名')
                    continue
                if n.suffix.lower() != '.json' or n.name.startswith('.') or '__MACOSX' in n.parts:
                    continue
                data = z.read(info)
                out.append((f'{p.name}:{info.filename}', data, sha_bytes(data), {'file': p.name, 'sha256': sha_bytes(b)}))
        else:
            out.append((p.name, b, sha_bytes(b), None))
    return out, errors


def active_docs(content_dir, kind):
    sub = 'batches' if kind == 'content' else 'questions'
    docs = [(p, L.load_json(p)) for p in sorted((content_dir / sub).glob('L*/*.json'))]
    return docs


def staged_docs(ctx, kind, exclude=None):
    sub = 'batches' if kind == 'content' else 'questions'
    out = []
    if ctx.staging.exists():
        for imp in sorted(x for x in ctx.staging.iterdir() if x.is_dir() and not x.name.startswith(('.', 'v6k-tx-'))):
            if imp.name == exclude:
                continue
            for p in sorted((imp / sub).glob('L*/*.json')):
                out.append((imp.name, p, L.load_json(p)))
    return out


# ------------------------------------------------------------------ 驗證
def check_docs(ctx, sources, import_id=None):
    """回傳 (docs, report)；docs=[{name, kind, doc, sha256}]，report 含錯誤、警告及統計。"""
    off = L.official_index(L.load_official(ctx.content / 'official' / 'Vocabulary6000_CEEC108_official.json'
                                           if (ctx.content / 'official').exists() else L.OFFICIAL_PATH))
    rep = {'errors': [], 'warnings': [], 'files': [], 'stats': {'entries': 0, 'senses': 0, 'examples': 0, 'collocations': 0, 'questions': 0}}
    E = lambda code, where, msg: rep['errors'].append({'code': code, 'id': where, 'message': msg})
    W = lambda code, where, msg: rep['warnings'].append({'code': code, 'id': where, 'message': msg})
    docs = []
    for name, b, h, outer in sources:
        try:
            d = json.loads(b.decode('utf-8-sig'))
        except Exception as e:  # noqa: BLE001
            E('json', name, f'不是有效的 UTF-8 JSON：{str(e)[:120]}')
            continue
        fmt = d.get('format') if isinstance(d, dict) else None
        kind = 'content' if fmt == 'vocab6000-lab/content' else 'questions' if fmt == 'vocab6000-lab/question-bank' else None
        if not kind:
            E('format', name, f'不支援的格式 {fmt!r} (只接受 vocab6000-lab/content 或 vocab6000-lab/question-bank)')
            continue
        if str(d.get('createdBy', '')).upper().startswith('MOCK') and not ctx.sandbox:
            E('mock-batch', name, '模擬批次 (createdBy 以 MOCK 開頭) 不得匯入正式 content/。')
        if d.get('schemaVersion') != L.SPEC_VERSION:
            E('schema-version', name, f'schemaVersion 應為 {L.SPEC_VERSION}，目前 {d.get("schemaVersion")!r}')
        docs.append({'name': name, 'kind': kind, 'doc': d, 'sha256': h, 'outer': outer})
        rep['files'].append({'name': name, 'kind': kind, 'batchId': d.get('batchId'), 'sha256': h, 'bytes': len(b), **({'zip': outer} if outer else {})})
    # ---- 批次 ID：同一次匯入、正式 content/、其他待審批次都不可重複 ----
    existing = {d.get('batchId'): str(p) for k in ('content', 'questions') for p, d in active_docs(ctx.content, k)}
    staged = {d.get('batchId'): f'staging/{imp}' for k in ('content', 'questions') for imp, _, d in staged_docs(ctx, k, exclude=import_id)}
    seen = {}
    for x in docs:
        bid = x['doc'].get('batchId')
        if bid in seen:
            E('duplicate-batch', bid, f'同一次匯入中批次 ID 重複 ({seen[bid]}、{x["name"]})')
        seen[bid] = x['name']
        if bid in existing:
            E('batch-exists', bid, f'批次 ID 已存在於正式 content/ ({existing[bid]})；修訂請使用 -Rnn 並在 supersedes 列出被取代批次。')
        if bid in staged:
            E('batch-staged', bid, f'批次 ID 已在待審區 ({staged[bid]})。')
    # ---- 教材 ----
    content_active = active_docs(ctx.content, 'content')
    superseded_now = {b for _, d in content_active for b in d.get('supersedes') or []}
    owners = {}
    prev_entry = {}
    for p, d in content_active:
        if d.get('batchId') in superseded_now:
            continue
        for e in d.get('entries') or []:
            owners[e.get('entryId')] = d.get('batchId')
            prev_entry[e.get('entryId')] = e
    for imp, p, d in staged_docs(ctx, 'content', exclude=import_id):
        for e in d.get('entries') or []:
            owners.setdefault(e.get('entryId'), f'{d.get("batchId")} (待審區 {imp})')
    new_owner = {}
    for x in [y for y in docs if y['kind'] == 'content']:
        d = x['doc']
        bid = d.get('batchId', '')
        sup = set(d.get('supersedes') or [])
        for s in sup:
            if s not in existing:
                E('supersedes-missing', bid, f'supersedes 列出的 {s} 不存在於正式 content/。')
        m = L.BATCH_RE.match(bid or '')
        if m and m.group(3) and not sup:
            E('revision-without-supersedes', bid, '修訂批次 (-Rnn) 必須在 supersedes 列出被取代的批次。')
        others = {k: v for k, v in owners.items() if v not in sup}
        issues = L.Issues()
        st = L.validate_content(d, off, issues, other_batches=others)
        for i in issues.errors:
            E(i['code'], i['id'], i['message'])
        for i in issues.warnings:
            W(i['code'], i['id'], i['message'])
        n = len(d.get('entries') or [])
        if n > RECOMMENDED_ENTRIES:
            W('batch-size', bid, f'本批 {n} 詞條；正式教材建議每批 {RECOMMENDED_ENTRIES} 詞條 (最多 {L.MAX_ENTRIES_PER_BATCH})。')
        for e in d.get('entries') or []:
            eid = e.get('entryId')
            if eid in new_owner:
                E('entry-duplicate-in-import', eid, f'同一次匯入中詞條重複 ({new_owner[eid]}、{bid})')
            new_owner[eid] = bid
            # revision：修訂批次中內容有變的項目 revision 必須增加 (不可倒退)
            old = prev_entry.get(eid) if owners.get(eid) in sup else None
            if old:
                check_revisions(old, e, E)
        rep['stats']['entries'] += st.get('entries', 0)
        rep['stats']['senses'] += st.get('senses', 0)
        rep['stats']['examples'] += st.get('examples', 0)
        rep['stats']['collocations'] += sum(len(s.get('collocations') or []) for e in d.get('entries') or [] for s in e.get('senses') or [])
    # ---- 題庫 (依「正式＋本次匯入」的教材驗證 dependsOn) ----
    qdocs = [y for y in docs if y['kind'] == 'questions']
    if qdocs:
        sup_all = {s for y in docs if y['kind'] == 'content' for s in y['doc'].get('supersedes') or []}
        cdocs = [d for _, d in content_active if d.get('batchId') not in superseded_now and d.get('batchId') not in sup_all]
        cdocs += [d for _, _, d in staged_docs(ctx, 'content', exclude=import_id)]
        cdocs += [y['doc'] for y in docs if y['kind'] == 'content']
        cix = L.content_index(cdocs)
        rules = L.load_json(ctx.content / 'quiz-rules.json') if (ctx.content / 'quiz-rules.json').exists() else {'rules': []}
        qowners = {}
        for p, d in active_docs(ctx.content, 'questions'):
            for q in d.get('questions') or []:
                qowners[q.get('questionId')] = d.get('batchId')
        for p in sorted((ctx.content / 'derived').glob('L*/*.json')):
            dd = L.load_json(p)
            for q in dd.get('questions') or []:
                qowners[q.get('questionId')] = f'{dd.get("batchId")} (Derived)'
        for imp, _, dd in staged_docs(ctx, 'questions', exclude=import_id):
            for q in dd.get('questions') or []:
                qowners.setdefault(q.get('questionId'), f'{dd.get("batchId")} (待審區 {imp})')
        qnew = {}
        for x in qdocs:
            d = x['doc']
            bid = d.get('batchId', '')
            m = L.QBATCH_RE.match(bid or '')
            if m and int(m.group(2)) >= 900:
                E('batch-number-reserved', bid, '題庫批次號 900～999 保留給 Derived 候選題，Authored 題庫請使用 001～899。')
            issues = L.Issues()
            L.validate_questions(d, cix, rules, issues)
            for i in issues.errors:
                E(i['code'], i['id'], i['message'])
            for i in issues.warnings:
                W(i['code'], i['id'], i['message'])
            qs = d.get('questions') or []
            if len(qs) > L.MAX_QUESTIONS_PER_BATCH:
                E('batch-too-large', bid, f'題庫每批最多 {L.MAX_QUESTIONS_PER_BATCH} 題。')
            for q in qs:
                qid = q.get('questionId')
                if qid in qnew:
                    E('question-duplicate-in-import', qid, f'同一次匯入中題目重複 ({qnew[qid]}、{bid})')
                qnew[qid] = bid
                if qid in qowners:
                    E('question-exists', qid, f'questionId 已存在 ({qowners[qid]})；修訂既有題目請走修訂流程 (revision+1)。')
                if q.get('source') == 'derived':
                    E('derived-in-authored-batch', qid, 'Authored 題庫不可包含 source=derived 的題目。')
            positions = {}
            for q in qs:
                k = q.get('correctOptionKey')
                if k:
                    positions[k] = positions.get(k, 0) + 1
            if positions and len(qs) >= 20:
                mx, mn = max(positions.values()), min(positions.get(k, 0) for k in 'ABCD')
                if mx > len(qs) * 0.4 or mn < len(qs) * 0.1:
                    W('answer-position-skew', bid, f'正解位置分布不均 {dict(sorted(positions.items()))}')
            stems = {}
            for q in qs:
                t = (q.get('questionText') or '').strip().lower()
                if t in stems and q.get('questionType') not in ('matching',):
                    W('duplicate-stem', q.get('questionId'), f'題幹與 {stems[t]} 完全相同')
                stems.setdefault(t, q.get('questionId'))
            rep['stats']['questions'] += len(qs)
    rep['ok'] = not rep['errors']
    return docs, rep


def check_revisions(old, new, E):
    def walk(o):
        out = {}
        for f in o.get('forms') or []:
            out[f.get('formId')] = f
        for s in o.get('senses') or []:
            out[s.get('senseId')] = s
        out[o.get('entryId')] = o
        return out
    a, b = walk(old), walk(new)
    strip = lambda x: json.dumps({k: v for k, v in x.items() if k not in ('review', 'senses', 'forms')}, ensure_ascii=False, sort_keys=True)
    for k, nv in b.items():
        ov = a.get(k)
        if not ov:
            continue
        ro, rn = L.revision_of(ov), L.revision_of(nv)
        if rn < ro:
            E('revision-regressed', k, f'revision 由 {ro} 倒退為 {rn}。')
        elif strip(ov) != strip(nv) and rn <= ro:
            E('revision-not-incremented', k, f'內容已修改但 revision 未增加 (仍為 {rn})。')
    for k in a:
        if k not in b:
            E('id-removed', k, '修訂批次不可刪除既有 ID (請改用 review.status=retired)。')


# ------------------------------------------------------------------ 報告
def write_review_summary(path, import_id, docs, rep):
    lines = [f'# 待審批次 {import_id}', '', f'- 匯入時間：{now()}', f'- 機械驗證：{"通過" if rep["ok"] else "未通過"} (錯誤 {len(rep["errors"])}、警告 {len(rep["warnings"])})',
             '- **機械驗證通過不等於英文品質審查通過**：自然度、CEFR、詞義、答案唯一性及誘答品質須由 ChatGPT 審查及 Howard 核准。', '',
             '## 來源檔案', '', '| 檔案 | 類型 | 批次 | SHA-256 |', '|---|---|---|---|']
    for f in rep['files']:
        lines.append(f'| {f["name"]} | {f["kind"]} | {f.get("batchId")} | `{f["sha256"][:16]}…` |')
    s = rep['stats']
    lines += ['', '## 內容統計', '', f'- 詞條 {s["entries"]:,}、字義 {s["senses"]:,}、例句 {s["examples"]:,}、搭配詞 {s["collocations"]:,}、題目 {s["questions"]:,}', '']
    for d in docs:
        doc = d['doc']
        if d['kind'] == 'content':
            st = {}
            for e in doc.get('entries') or []:
                for x in [e] + (e.get('senses') or []):
                    k = L.status_of(x)
                    st[k] = st.get(k, 0) + 1
            lines.append(f'- {doc.get("batchId")}：Level {doc.get("level")}，{len(doc.get("entries") or [])} 詞條；審查狀態 {st}')
        else:
            st = {}
            for q in doc.get('questions') or []:
                st[L.status_of(q)] = st.get(L.status_of(q), 0) + 1
            lines.append(f'- {doc.get("batchId")}：Level {doc.get("level")}，{len(doc.get("questions") or [])} 題；審查狀態 {st}')
    if rep['errors']:
        lines += ['', '## 錯誤 (必須修正)', ''] + [f'- `{x["code"]}` {x["id"]}：{x["message"]}' for x in rep['errors'][:300]]
    if rep['warnings']:
        lines += ['', '## 警告 (請人工確認)', ''] + [f'- `{x["code"]}` {x["id"]}：{x["message"]}' for x in rep['warnings'][:300]]
    lines += ['', '## 下一步', '', '1. ChatGPT／Howard 審查內容 (錯誤需先修正後重新交付)。',
              '2. Howard 以 `python3 tools/approve_batch.py <待審檔> --by "Howard Chang" --all|--ids …` 核准。',
              f'3. `python3 tools/import_batch.py lock {import_id} --by "Howard Chang"` 鎖定核准版本。',
              f'4. `python3 tools/import_batch.py promote {import_id} --by "Howard Chang"` 移入正式教材並建置。']
    Path(path).write_text('\n'.join(lines) + '\n', encoding='utf-8')


# ------------------------------------------------------------------ 交易 (promote 原子操作)
TX_PATHS = ['content/batches', 'content/questions', 'content/derived', 'content/authored-holds.json', 'content/review/imports', 'data', 'sw.js']


def tx_begin(ctx, import_id):
    bk = Path(tempfile.mkdtemp(prefix='v6k-tx-', dir=str(ctx.staging)))
    for rel in TX_PATHS:
        src = ctx.root / rel
        if src.is_dir():
            shutil.copytree(src, bk / rel)
        elif src.exists():
            (bk / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, bk / rel)
    ctx.journal.write_text(json.dumps({'importId': import_id, 'backup': str(bk), 'startedAt': now(), 'paths': TX_PATHS}, ensure_ascii=False), encoding='utf-8')
    return bk


def tx_rollback(ctx, quiet=False):
    if not ctx.journal.exists():
        return False
    j = json.loads(ctx.journal.read_text(encoding='utf-8'))
    bk = Path(j['backup'])
    for rel in j['paths']:
        dst = ctx.root / rel
        src = bk / rel
        if dst.is_dir():
            shutil.rmtree(dst)
        elif dst.exists():
            dst.unlink()
        if src.is_dir():
            shutil.copytree(src, dst)
        elif src.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
    shutil.rmtree(bk, ignore_errors=True)
    ctx.journal.unlink()
    if not quiet:
        print(f'↺ 已依交易紀錄還原上一次未完成的 promote ({j["importId"]}，開始於 {j["startedAt"]})；正式資料回到 promote 之前的狀態。')
    return True


def tx_commit(ctx):
    j = json.loads(ctx.journal.read_text(encoding='utf-8'))
    shutil.rmtree(j['backup'], ignore_errors=True)
    ctx.journal.unlink()


def run(cmd, ctx):
    r = subprocess.run(cmd, cwd=str(ctx.root), capture_output=True, text=True)
    return r.returncode, (r.stdout + r.stderr).strip()


# ------------------------------------------------------------------ 指令
def cmd_stage(ctx, a):
    sources, errs = read_sources(a.files)
    import_id = a.import_id or ('IMP-' + datetime.now(TZ).strftime('%Y%m%d-%H%M%S'))
    docs, rep = check_docs(ctx, sources, import_id=import_id)
    rep['errors'] = [{'code': 'source', 'id': '-', 'message': m} for m in errs] + rep['errors']
    rep['ok'] = not rep['errors']
    rep_dir = Path(a.report_dir) if a.report_dir else None
    if rep_dir:
        rep_dir.mkdir(parents=True, exist_ok=True)
        write_review_summary(rep_dir / f'review-{import_id}.md', import_id, docs, rep)
        (rep_dir / f'check-{import_id}.json').write_text(json.dumps(rep, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'{"✓" if rep["ok"] else "✗"} {import_id}：{len(docs)} 個檔案，錯誤 {len(rep["errors"])}、警告 {len(rep["warnings"])}；'
          f'詞條 {rep["stats"]["entries"]}、字義 {rep["stats"]["senses"]}、題目 {rep["stats"]["questions"]}')
    for x in rep['errors'][:15]:
        print(f'  ✗ {x["code"]} {x["id"]}：{x["message"]}')
    if not rep['ok']:
        print('有錯誤，未匯入待審區 (正式資料未變更)。')
        return 1
    if a.dry_run:
        print('dry-run：檢查完成，未寫入任何檔案。')
        return 0
    # 原子寫入：先寫到暫存資料夾，完成後一次改名
    ctx.staging.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix=f'.{import_id}-', dir=str(ctx.staging)))
    try:
        for x in docs:
            d = x['doc']
            sub = 'batches' if x['kind'] == 'content' else 'questions'
            p = tmp / sub / f'L{d.get("level")}' / f'{d.get("batchId")}.json'
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps(d, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
            x['staged'] = str(p.relative_to(tmp))
        record = {'format': 'vocab6000-lab/import-record', 'formatVersion': 1, 'importId': import_id, 'stagedAt': now(), 'status': 'staged',
                  'sources': rep['files'], 'stagedFiles': {x['staged']: x['sha256'] for x in docs}, 'check': {'errors': 0, 'warnings': len(rep['warnings'])},
                  'stats': rep['stats']}
        (tmp / 'import-record.json').write_text(json.dumps(record, ensure_ascii=False, indent=1), encoding='utf-8')
        write_review_summary(tmp / 'review-summary.md', import_id, docs, rep)
        tmp.rename(ctx.staging / import_id)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    print(f'已匯入待審區 content/staging/{import_id}/ (尚未核准，學生網站不受影響)。審查摘要：content/staging/{import_id}/review-summary.md')
    return 0


def load_record(ctx, import_id):
    d = ctx.staging / import_id
    if not (d / 'import-record.json').exists():
        sys.exit(f'找不到待審批次 {import_id}')
    return d, json.loads((d / 'import-record.json').read_text(encoding='utf-8'))


def cmd_list(ctx, a):
    if not ctx.staging.exists():
        print('待審區是空的。')
        return 0
    for d in sorted(x for x in ctx.staging.iterdir() if x.is_dir() and not x.name.startswith(('.', 'v6k-tx-'))):
        r = json.loads((d / 'import-record.json').read_text(encoding='utf-8'))
        print(f'{r["importId"]}：{r["status"]}，{len(r["stagedFiles"])} 個檔案，詞條 {r["stats"]["entries"]}、題目 {r["stats"]["questions"]}')
    return 0


def cmd_lock(ctx, a):
    if a.by not in L.APPROVERS:
        sys.exit('拒絕：只有 Howard 可以鎖定核准版本。')
    d, r = load_record(ctx, a.import_id)
    files = {}
    approved = {'entries': 0, 'senses': 0, 'questions': 0}
    hold = set(a.hold or [])
    found = set()
    for rel in r['stagedFiles']:
        if hold and rel.startswith('questions/'):
            # 暫緩：撤回該題核准 (回到 ai-reviewed)，移入正式教材時加入 authored-holds.json，不會出現在學生網站
            doc = json.loads((d / rel).read_bytes())
            changed = False
            for q in doc.get('questions') or []:
                if q.get('questionId') in hold:
                    found.add(q['questionId'])
                    rv = q.setdefault('review', {})
                    if rv.get('status') == 'approved':
                        rv['status'] = 'ai-reviewed'
                        rv.pop('approvedBy', None)
                        rv.pop('approvedAt', None)
                        changed = True
            if changed:
                (d / rel).write_text(json.dumps(doc, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        b = (d / rel).read_bytes()
        files[rel] = sha_bytes(b)
        doc = json.loads(b)
        for e in doc.get('entries') or []:
            approved['entries'] += 1 if L.is_approved(e) else 0
            approved['senses'] += sum(1 for s in e.get('senses') or [] if L.is_approved(s))
        approved['questions'] += sum(1 for q in doc.get('questions') or [] if L.is_approved(q))
    if hold - found:
        sys.exit(f'拒絕：待審批次中沒有這些題目：{sorted(hold - found)[:10]}')
    if not any(approved.values()):
        sys.exit('拒絕：待審批次中沒有 Howard 已核准的項目 (請先執行 tools/approve_batch.py)。')
    r['lock'] = {'by': a.by, 'at': now(), 'files': files, 'approved': approved}
    if a.hold:
        r['holds'] = [{'questionId': q, 'reasonZh': a.reason or '審查暫緩', 'decidedBy': a.by, 'decidedAt': now()} for q in a.hold]
    r['status'] = 'locked'
    (d / 'import-record.json').write_text(json.dumps(r, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'已鎖定 {a.import_id}：{approved}；之後若待審檔被修改，promote 會拒絕 (需重新核准及鎖定)。')
    return 0


def cmd_promote(ctx, a):
    if a.by not in L.APPROVERS:
        sys.exit('拒絕：只有 Howard 可以把核准教材移入正式 content/。')
    d, r = load_record(ctx, a.import_id)
    lock = r.get('lock')
    if not lock:
        sys.exit('拒絕：尚未鎖定核准版本 (tools/import_batch.py lock)。')
    for rel, h in lock['files'].items():
        if sha_bytes((d / rel).read_bytes()) != h:
            sys.exit(f'拒絕：{rel} 在鎖定後被修改 (雜湊不同)；請重新審查、核准並鎖定。')
    # 移入前以「正式 content/＋本批」完整重新檢查 (排除自己在待審區的紀錄)
    sources = [(rel, (d / rel).read_bytes(), lock['files'][rel], None) for rel in lock['files']]
    docs, rep = check_docs(ctx, sources, import_id=a.import_id)
    if not rep['ok']:
        for x in rep['errors'][:15]:
            print(f'  ✗ {x["code"]} {x["id"]}：{x["message"]}')
        sys.exit('拒絕：正式 content/ 已變更，本批與目前正式資料衝突。')
    if a.dry_run:
        print(f'dry-run：{a.import_id} 可以移入正式 content/ (未寫入任何檔案)。')
        return 0
    tx_begin(ctx, a.import_id)
    log = []
    try:
        for rel in lock['files']:
            dst = ctx.content / rel
            if dst.exists():
                raise RuntimeError(f'{rel} 已存在於正式 content/')
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(d / rel, dst)
            log.append(f'複製 {rel}')
        if a.crash_at == 'copy':
            os._exit(9)      # 測試用：模擬 promote 途中程序被中斷 (不執行還原)
        if r.get('holds'):
            hp = ctx.content / 'authored-holds.json'
            h = L.load_json(hp) if hp.exists() else {'holds': []}
            known = {x.get('questionId') for x in h.get('holds') or []}
            h.setdefault('holds', []).extend(x for x in r['holds'] if x['questionId'] not in known)
            hp.write_text(json.dumps(h, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
            log.append(f'暫緩 {len(r["holds"])} 題')
        steps = [
            ('產生 Derived 候選題 (待審，不授權)', ['node', 'tools/build_derived.mjs']),
            ('建置學生 runtime (只含已核准；含重建驗證)', [sys.executable, 'tools/build_data.py', '--quiet']),
            ('更新離線清單', ['node', 'tools/build_offline.mjs']),
            ('檢查 runtime 一致', [sys.executable, 'tools/build_data.py', '--check']),
            ('檢查 Derived 一致', ['node', 'tools/build_derived.mjs', '--check']),
            ('檢查離線清單', ['node', 'tools/build_offline.mjs', '--check']),
        ]
        if not a.skip_tests:
            steps.append(('回歸測試 (單元測試)', [sys.executable, '-m', 'unittest', 'discover', '-s', 'tests/unit', '-p', 'test_*.py']))
        for label, cmd in steps:
            if a.fail_at and a.fail_at == label.split(' ')[0]:
                raise RuntimeError(f'測試用：在「{label}」模擬失敗')
            code, out = run(cmd, ctx)
            log.append(f'{"✓" if code == 0 else "✗"} {label}')
            if code != 0:
                raise RuntimeError(f'{label} 失敗：{out[-1500:]}')
    except BaseException as e:
        tx_rollback(ctx, quiet=True)
        print('\n'.join(log))
        print(f'✗ promote 失敗，已完整還原正式資料：{e}')
        return 1
    r['status'] = 'promoted'
    r['promotedAt'] = now()
    r['promotedBy'] = a.by
    r['log'] = log
    rec = json.dumps(r, ensure_ascii=False, indent=1) + '\n'
    # 匯入紀錄 (來源雜湊、核准鎖定雜湊、步驟) 隨正式教材提交；待審區本身不進 git
    (ctx.content / 'review' / 'imports').mkdir(parents=True, exist_ok=True)
    (ctx.content / 'review' / 'imports' / f'{a.import_id}.json').write_text(rec, encoding='utf-8')
    tx_commit(ctx)
    (d / 'import-record.json').write_text(rec, encoding='utf-8')
    rep_path = Path(a.report_dir) / f'batch-report-{a.import_id}.md' if a.report_dir else d / 'batch-report.md'
    rep_path.parent.mkdir(parents=True, exist_ok=True)
    rep_path.write_text('\n'.join([f'# 批次報告 {a.import_id}', '', f'- 移入正式教材：{r["promotedAt"]} by {a.by}', f'- 核准項目：{lock["approved"]}', '', '## 步驟', ''] + [f'- {x}' for x in log]) + '\n', encoding='utf-8')
    # 已移入的待審檔移出待審區 (紀錄保留)
    for rel in lock['files']:
        (d / rel).unlink()
    print('\n'.join(log))
    print(f'✓ {a.import_id} 已移入正式 content/ 並完成建置；請檢查 git diff 後提交，報告：{rep_path}')
    return 0


def cmd_discard(ctx, a):
    d, r = load_record(ctx, a.import_id)
    if r.get('status') == 'promoted':
        sys.exit('已移入正式教材的批次不能放棄 (請以修訂批次處理)。')
    shutil.rmtree(d)
    print(f'已從待審區移除 {a.import_id} (正式資料未變更)。')
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--root', default=str(L.ROOT), help='repository 根目錄 (測試用)')
    ap.add_argument('--content', default=None, help='教材資料夾 (預設 <root>/content)')
    sub = ap.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('stage'); s.add_argument('files', nargs='+'); s.add_argument('--dry-run', action='store_true'); s.add_argument('--report-dir'); s.add_argument('--import-id')
    sub.add_parser('list')
    s = sub.add_parser('lock'); s.add_argument('import_id'); s.add_argument('--by', required=True); s.add_argument('--hold', nargs='*'); s.add_argument('--reason')
    s = sub.add_parser('promote'); s.add_argument('import_id'); s.add_argument('--by', required=True); s.add_argument('--dry-run', action='store_true')
    s.add_argument('--skip-tests', action='store_true'); s.add_argument('--report-dir'); s.add_argument('--fail-at', help=argparse.SUPPRESS); s.add_argument('--crash-at', help=argparse.SUPPRESS)
    s = sub.add_parser('discard'); s.add_argument('import_id')
    a = ap.parse_args()
    root = Path(a.root).resolve()
    ctx = Ctx(root, a.content or (root / 'content'))
    if tx_rollback(ctx):
        pass
    return {'stage': cmd_stage, 'list': cmd_list, 'lock': cmd_lock, 'promote': cmd_promote, 'discard': cmd_discard}[a.cmd](ctx, a)


if __name__ == '__main__':
    sys.exit(main())
