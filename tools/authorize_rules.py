#!/usr/bin/env python3
"""Howard 授權 Derived 組題規則 (寫入 content/quiz-rules.json 的 authorized / exclusions)

用法 (只有 Howard 執行；審查 Derived 候選題及規則報告之後)：
  python3 tools/authorize_rules.py --by "Howard Chang" --levels 1 2 --rules R-meaning-choice R-spelling [--dry-run]
  python3 tools/authorize_rules.py --by "Howard Chang" --levels 1 2 3 4 5 6 --all-rules
  python3 tools/authorize_rules.py --by "Howard Chang" --exclude Q-CEEC108-L1-0002-S001-MCD01 --reason "誘答與正解語意相近"
  python3 tools/authorize_rules.py --by "Howard Chang" --revoke --levels 1 --rules R-spelling
  python3 tools/authorize_rules.py --by "Howard Chang" --questions Q-CEEC108-L3-0003-S001-MAD01 …   逐題授權 (只開放列出的題目及其目前內容版本)

規則：
- 授權的是 (級別、ruleId、目前版本)；規則改版後舊授權自動失效 (建置工具比對版本)。
- Phase 3.4：--levels／--rules 整批授權也會記錄該級別該規則「目前全部候選題」的內容雜湊；之後新增的教材、
  改變的誘答池或重新組合的題目雜湊不同，不會沿用舊授權 (建置工具只輸出雜湊相同的題目)。
- --questions 逐題授權：依題目所屬級別及規則建立授權，並記錄每題內容雜湊；建置工具只輸出列出且雜湊相同的題目，
  同一級別及規則日後新增或內容改變的題目不會沿用授權。
- --exclude 把個別候選題列為退回，建置工具永遠不輸出；ID 必須存在於 content/derived/。
- 本工具不產生、不修改任何題目或英文內容。完成後請執行 python3 tools/build_data.py 及 node tools/build_offline.mjs。

Phase 5.1a (G0-1、G0-5、G0-7)：
- 正式暫不出題字義 (assessment_holds_index.json；配對題 4 組字義全部檢查) 及依 H-1 排除的熟字僻義題目一律不可授權：
  逐題授權列出這類題目 → 拒絕；整批授權 → 不列入雜湊快照並列出略過數。
- quiz-rules.json authorizationPolicy.requireReviewRecord=true 時，--questions 與 --levels／--rules 都必須附
  --review-record <tools/derived_review_pack.py backfill 產生的審查決定紀錄>：
    逐題：每題必須在紀錄中「程式驗證通過＋ChatGPT 審查通過＋Howard 核准」三種狀態皆成立，且紀錄的內容雜湊＝目前候選題雜湊
          (審查後題目內容改變 → 舊審查失效，拒絕)。
    整批：紀錄的批次不可是逐題限定批次 (D1)，且 Howard 已在紀錄中核准該 (級別、規則、版本) 單位。
  撤銷 (--revoke) 與退回 (--exclude) 不需要審查紀錄。

Phase 5.1a 補修 2 (G0-R01、G0-R02)：
- 整級授權 (--levels／--rules＋審查紀錄) 不再「重新掃描該級該規則全部候選題」：只授權紀錄中母體鎖定的題目，
  並由 tools/derived_review_pack.py verify_level_unit() 重新核對：紀錄完整 (非 --allow-partial)、Howard 核准該單位、
  母體 ID 與內容雜湊未變、沒有新增候選題、依種子重算的必審樣本＝紀錄樣本且全部審查、樣本雜湊未失效、
  嚴重 0／中度 ≤ 2%、沒有「需修正組題規則」等未處理阻擋事項。任何一項不符即整批拒絕，不寫入任何授權。
- D1 Pilot 相關候選題永遠不在整級授權範圍 (母體定義排除＋授權前再次排除)；只能用 D1 審查紀錄逐題授權。
- 整級授權另立一筆授權項目 (levelGrant 記錄批次、種子、紀錄雜湊、母體雜湊及統計)，不移除、不合併既有同版本授權
  (既有逐題授權完整保留)；只移除規則改版後已失效的舊版本項目並列出。
- 逐題授權另立一筆逐題項目 (reviewRecord 記錄批次及紀錄雜湊)，不改動既有同版本項目；Pilot 相關題目必須使用 D1 紀錄。
- requireReviewRecord=false 只供暫存測試 fixture (沿用舊式整級快照)；正式 content/ 不可關閉。

Phase 5.1b：
- 聽力題 (R-listening、R-listen-spell) 不論逐題或整級授權，每題的播放文字都必須在 content/derived-tts-evidence.json 有
  Howard 確認、iOS／Android／桌機三類實機 (real=true，mock 永遠不算) 都 pass 的語音驗收紀錄 (v6klib.tts_gate_problems)；
  驗收流程見 docs/TTS-ACCEPTANCE.md 及 tools/tts_acceptance.py。正式 content/ 一律適用；只有暫存測試 fixture 的舊式整級快照
  (requireReviewRecord=false，正式 content/ 不可使用) 不檢查，以便 E2E 測試全部題型的執行期行為。
- v0.16.2：Howard 可逐題豁免實機驗收 (derived-tts-evidence.json waivers，綁定 questionId＋內容雜湊＋播放文字)；豁免題可授權，
  但紀錄是「Howard 豁免 TTS 實機驗收」，不是驗收通過 (docs/TTS-ACCEPTANCE.md)。
"""
import argparse
import json
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--by', required=True)
    ap.add_argument('--content', default=str(L.ROOT / 'content'))
    ap.add_argument('--levels', nargs='*', type=int, default=[])
    g = ap.add_mutually_exclusive_group()
    g.add_argument('--rules', nargs='*', default=[])
    g.add_argument('--all-rules', action='store_true')
    ap.add_argument('--questions', nargs='*', default=[])
    ap.add_argument('--exclude', nargs='*', default=[])
    ap.add_argument('--reason', default='')
    ap.add_argument('--revoke', action='store_true')
    ap.add_argument('--note', default='')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--review-record', default='', help='tools/derived_review_pack.py backfill 產生的審查決定紀錄 (Phase 5.1a)')
    a = ap.parse_args()
    if a.by not in L.APPROVERS:
        sys.exit(f'拒絕：只有 {"、".join(sorted(L.APPROVERS))} 可以授權組題規則。')
    content = Path(a.content)
    path = content / 'quiz-rules.json'
    doc = L.load_json(path)
    versions = {r['ruleId']: r['version'] for r in doc.get('rules') or []}
    # Phase 5.1 D2 (引擎 1.4.0)：pinnedVersions 是已授權固定題保留的舊規則版本；規則改版時這些版本的既有授權保留不動 (不視為失效)
    pinned = {r['ruleId']: set(r.get('pinnedVersions') or []) for r in doc.get('rules') or []}
    rules = list(versions) if a.all_rules else a.rules
    unknown = [r for r in rules if r not in versions]
    if unknown:
        sys.exit(f'未知的規則：{unknown}')
    if any(n not in range(1, 7) for n in a.levels):
        sys.exit('級別必須是 1～6。')
    now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds')
    auth = doc.setdefault('authorized', [])
    changes = []
    # Phase 5.1a：資格閘門 (暫不出題字義、H-1 熟字僻義) 與審查紀錄
    cix = L.content_index(L.active_content_docs(content))
    blocker = L.derived_policy_blocker(content, doc, cix)
    # Remediation A D-20：D4 獨立審查完成前不可授權的題目 (D4 正式授權前阻擋事項)
    pending_review = L.authorization_blockers(content)
    policy = doc.get('authorizationPolicy') or {}
    granting = (a.levels and rules and not a.revoke) or bool(a.questions)
    record = None
    if granting and not policy.get('requireReviewRecord') and content.resolve() == (L.ROOT / 'content').resolve():
        sys.exit('拒絕：正式 content/ 的 authorizationPolicy.requireReviewRecord 必須為 true (false 只供暫存測試 fixture)。')
    if granting and policy.get('requireReviewRecord'):
        if not a.review_record:
            sys.exit('拒絕：Phase 5 起授權 Derived 題目必須附 --review-record (tools/derived_review_pack.py backfill 產生的審查決定紀錄)。')
        record = L.load_review_record(a.review_record)
    elif a.review_record:
        record = L.load_review_record(a.review_record)
    plans = {}
    if a.levels and rules and not a.revoke and record is not None:
        import derived_review_pack as P
        if record.get('batch') in (policy.get('perQuestionOnlyBatches') or []) or (P.BATCHES.get(record.get('batch')) or {}).get('pilot'):
            sys.exit(f'拒絕：{record.get("batch")} 批次只能逐題授權 (--questions)，不可整級授權。')
        ctx = P.Ctx(content)
        problems = []
        for n in a.levels:
            for r in rules:
                snap, info, probs = P.verify_level_unit(ctx, record, n, r, versions[r])
                problems += [f'L{n} {r}：{x}' for x in probs]
                problems += [f'L{n} {r}：{x["questionId"]} 在 D4 獨立審查完成前不可授權 ({pending_review[x["questionId"]]})' for x in snap or [] if x['questionId'] in pending_review]
                plans[(n, r)] = (snap, info)
        # Phase 5.1b：聽力題整級授權也逐題核對實機語音驗收紀錄
        for (n, r), (snap, info) in plans.items():
            if r in ('R-listening', 'R-listen-spell') and snap:
                qs = {x['questionId']: ctx.questions[x['questionId']] for x in snap if x['questionId'] in ctx.questions}
                problems += [f'L{n} {r}：{q} {why}' for q, why in L.tts_gate_problems(content, cix, qs)]
        if problems:
            sys.exit('拒絕整級授權 (未寫入任何授權)：\n  ' + '\n  '.join(problems[:40]))
    for n in a.levels:
        for r in rules:
            cur = [x for x in auth if x.get('level') == n and x.get('ruleId') == r]
            if a.revoke:
                for x in cur:
                    auth.remove(x)
                    changes.append(f'撤銷 L{n} {r} {x.get("version")}')
                continue
            if (n, r) in plans:
                # G0-R01：既有同版本授權 (逐題或先前整級) 完整保留；只移除規則改版後已失效的舊版本項目
                for x in cur:
                    if x.get('version') != versions[r] and x.get('version') not in pinned[r]:
                        auth.remove(x)
                        changes.append(f'移除 L{n} {r} 舊版本 {x.get("version")} 授權 (規則改版後已失效)')
                    elif x.get('version') != versions[r]:
                        changes.append(f'保留 L{n} {r} {x.get("version")} 固定題授權 {len(x.get("questions") or [])} 題 (pinnedVersions)')
                snap, info = plans[(n, r)]
                kept = sum(len(x.get('questions') or []) for x in cur if x.get('version') == versions[r])
                if not snap:
                    changes.append(f'略過 L{n} {r}：鎖定母體中沒有可授權題目 ({json.dumps(info.get("skipped"), ensure_ascii=False)})')
                    continue
                item = {'level': n, 'ruleId': r, 'version': versions[r], 'authorizedBy': a.by, 'authorizedAt': now,
                        'questions': snap, 'levelGrant': info}
                if a.note:
                    item['noteZh'] = a.note
                auth.append(item)
                changes.append(f'整級授權 L{n} {r} {versions[r]} ({info["batch"]})：鎖定母體 {info["population"]} 題、必審樣本 {info["requiredSample"]} 題、'
                               f'授權 {len(snap)} 題 (未列入 {json.dumps(info["skipped"], ensure_ascii=False)})；既有同版本授權 {kept} 題保留不變')
                continue
            # 以下為暫存測試 fixture (requireReviewRecord=false、未附紀錄) 的舊式整級快照
            for x in cur:      # 舊版授權移除 (同版本重新授權＝以目前候選題重新建立授權快照)；固定題保留版本 (pinnedVersions) 不動
                if x.get('version') in pinned[r] and x.get('version') != versions[r]:
                    continue
                auth.remove(x)
            # Phase 3.4：整批授權也限制在「目前已審查的候選題」：記錄每題內容雜湊，
            # 之後新增教材、誘答池改變或重新組題產生的題目不會默默沿用這次授權 (需重新審查、重新授權)。
            snap = []
            blocked = 0
            for p in sorted((content / 'derived').glob(f'L{n}/*.json')):
                for q in L.load_json(p).get('questions') or []:
                    if q.get('ruleId') == r and q.get('ruleVersion') == versions[r] and q.get('officialLevel') == n:
                        if blocker(q):       # G0-1／G0-7：暫不出題字義、H-1 熟字僻義不列入授權快照
                            blocked += 1
                            continue
                        if q['questionId'] in pending_review:
                            changes.append(f'L{n} {r}：略過 {q["questionId"]} (D4 獨立審查完成前不可授權)')
                            continue
                        snap.append({'questionId': q['questionId'], 'sha256': L.question_hash(q)})
            if blocked:
                changes.append(f'L{n} {r}：略過 {blocked} 題 (暫不出題字義或 H-1 熟字僻義，不可授權)')
            if not snap:
                changes.append(f'略過 L{n} {r}：沒有候選題')
                continue
            item = {'level': n, 'ruleId': r, 'version': versions[r], 'authorizedBy': a.by, 'authorizedAt': now,
                    'questions': sorted(snap, key=lambda i: i['questionId'])}
            if a.note:
                item['noteZh'] = a.note
            auth.append(item)
            changes.append(f'授權 L{n} {r} {versions[r]} (目前候選題 {len(snap)} 題，內容雜湊鎖定；測試 fixture 模式)')
    if a.questions:
        if a.levels or rules or a.revoke:
            sys.exit('--questions 不能與 --levels／--rules／--revoke 同時使用。')
        found = {}
        for p in (content / 'derived').glob('L*/*.json'):
            for q in L.load_json(p).get('questions') or []:
                if q['questionId'] in a.questions:
                    found[q['questionId']] = q
        bad = [q for q in a.questions if q not in found]
        if bad:
            sys.exit(f'content/derived 中沒有這些題目：{bad[:10]}')
        groups = {}
        refused = [(qid, blocker(found[qid])) for qid in a.questions if blocker(found[qid])]
        if refused:
            sys.exit('拒絕：以下題目涉及正式暫不出題字義或 H-1 排除的熟字僻義，不可授權：' + '；'.join(f'{q} ({r})' for q, r in refused[:10]))
        held4 = [qid for qid in a.questions if qid in pending_review]
        if held4:
            sys.exit('拒絕：以下題目在 D4 獨立審查完成前不可授權：' + '；'.join(f'{q} ({pending_review[q]})' for q in held4[:10]))
        # Phase 5.1b：聽力題必須有實機語音驗收紀錄 (mock 不算)
        tts = L.tts_gate_problems(content, cix, {qid: found[qid] for qid in a.questions})
        if tts:
            sys.exit('拒絕：聽力題尚未完成實機語音驗收：' + '；'.join(f'{q} ({r})' for q, r in tts[:10]))
        if record is not None:
            bad = L.review_record_problems(record, {qid: found[qid] for qid in a.questions})
            if bad:
                sys.exit('拒絕：審查紀錄未核准或內容已改變 (舊審查失效)：' + '；'.join(f'{q} ({r})' for q, r in bad[:10]))
            # G0-R01：Pilot 相關 (D1) 題目只能以 D1 審查紀錄逐題授權
            pilot = L.pilot_sense_ids(L.active_content_docs(content))
            pil = [qid for qid in a.questions if any(s_ in pilot for s_ in L.question_senses(found[qid]))]
            if pil and record.get('batch') not in (policy.get('perQuestionOnlyBatches') or []):
                sys.exit(f'拒絕：Pilot 相關題目必須使用 D1 審查紀錄逐題授權 (此紀錄為 {record.get("batch")})：' + '、'.join(pil[:10]))
        for qid in a.questions:
            q = found[qid]
            if q.get('ruleVersion') != versions.get(q.get('ruleId')):
                sys.exit(f'{qid} 的規則版本與 quiz-rules.json 不同，請先重新產生候選題。')
            groups.setdefault((q['officialLevel'], q['ruleId']), []).append({'questionId': qid, 'sha256': L.question_hash(q)})
        for (n, r), items in sorted(groups.items()):
            cur = [x for x in auth if x.get('level') == n and x.get('ruleId') == r]
            if any(not x.get('questions') for x in cur):
                sys.exit(f'L{n} {r} 已有整級授權，不能改為逐題授權 (請先 --revoke)。')
            for x in cur:
                if x.get('version') != versions[r] and x.get('version') not in pinned[r]:
                    auth.remove(x)
                    changes.append(f'移除 L{n} {r} 舊版本 {x.get("version")} 授權 (規則改版後已失效)')
            # G0-R01：既有同版本授權項目 (逐題或整級) 一律不改動；已授權且雜湊相同的題目不重複授權，只新增一筆逐題項目
            have = {(y['questionId'], y['sha256']) for x in cur if x.get('version') == versions[r] for y in x['questions']}
            dup = [i['questionId'] for i in items if (i['questionId'], i['sha256']) in have]
            if dup:
                changes.append(f'L{n} {r}：{len(dup)} 題已授權 (含整級授權)，不重複授權')
            items = [i for i in items if (i['questionId'], i['sha256']) not in have]
            if not items:
                continue
            item = {'level': n, 'ruleId': r, 'version': versions[r], 'authorizedBy': a.by, 'authorizedAt': now,
                    'questions': sorted(items, key=lambda i: i['questionId'])}
            if record is not None:
                item['reviewRecord'] = {'batch': record.get('batch'), 'recordSha256': record.get('recordSha256')}
            if a.note:
                item['noteZh'] = a.note
            auth.append(item)
            changes.append(f'逐題授權 L{n} {r} {versions[r]}：' + '、'.join(i['questionId'] for i in items))
    auth.sort(key=lambda x: (x['level'], x['ruleId']))
    if a.exclude:
        known = set()
        for p in (content / 'derived').glob('L*/*.json'):
            known.update(q['questionId'] for q in L.load_json(p).get('questions') or [])
        bad = [q for q in a.exclude if q not in known]
        if bad:
            sys.exit(f'content/derived 中沒有這些題目：{bad[:10]}')
        if not a.reason:
            sys.exit('退回題目必須附 --reason。')
        ex = doc.setdefault('exclusions', [])
        have = {x['questionId'] for x in ex}
        for q in a.exclude:
            if q not in have:
                ex.append({'questionId': q, 'reasonZh': a.reason, 'decidedBy': a.by, 'decidedAt': now})
                changes.append(f'退回 {q}')
        ex.sort(key=lambda x: x['questionId'])
    print('\n'.join(changes) if changes else '沒有變更。')
    if changes and not a.dry_run:
        path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(sync_pins(content, doc))
        print(f'已寫入 {path}。請重新執行 python3 tools/build_data.py 及 node tools/build_offline.mjs。')


def sync_pins(content, rules_doc):
    """Phase 4：把逐題授權題目的完整內容存入 content/derived-pinned.json。
    之後新增教材使誘答池或配對分組改變時，build_derived 會沿用已授權版本 (只要其 dependsOn 修訂號仍是最新)，
    已授權題目不會因重新組題而失效；教材修訂時 dependsOn 不符，固定版本自動失效 (需重新審查、授權)。"""
    pin_path = content / 'derived-pinned.json'
    old = {q['questionId']: q for q in (L.load_json(pin_path).get('questions') or [])} if pin_path.exists() else {}
    cur = {}
    for p in (content / 'derived').glob('L*/*.json'):
        for q in L.load_json(p).get('questions') or []:
            cur[q['questionId']] = q
    pins = []
    for x in rules_doc.get('authorized') or []:
        for i in x.get('questions') or []:
            body = next((q for q in (cur.get(i['questionId']), old.get(i['questionId'])) if q and L.question_hash(q) == i['sha256']), None)
            if body:
                pins.append(body)
    pins.sort(key=lambda q: q['questionId'])
    pin_path.write_text(json.dumps({'format': 'vocab6000-lab/derived-pinned', 'formatVersion': 1,
                                    'noteZh': '由 tools/authorize_rules.py 產生：Howard 逐題授權的 Derived 題目完整內容 (雜湊與 quiz-rules.json authorized 相同)。請勿手動修改。',
                                    'questions': pins}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    return f'已更新 {pin_path} (固定 {len(pins)} 題已授權 Derived 題目)。'


if __name__ == '__main__':
    main()
