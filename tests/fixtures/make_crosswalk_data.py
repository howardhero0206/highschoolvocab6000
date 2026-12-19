#!/usr/bin/env python3
"""測試用：在暫存資料夾建立「歷屆學測對照已上線」的 data/ (不經 Howard 核准，只供 E2E 在 /tmp 使用，絕不寫入正式 data/)

用法：python3 tests/fixtures/make_crosswalk_data.py <輸出資料夾> [--data data]
- 其他資料檔以符號連結指向正式 data/ (不複製)；只另寫 manifest.json 及 gsat/crosswalk.json。
- 執行期對照檔由 content/crosswalk/gsat-111-115.json 以與建置工具相同的 runtime_doc() 產生 (headword＋pos 層)。
"""
import argparse
import hashlib
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import crosswalk_lib as X  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument('out')
ap.add_argument('--data', default=str(ROOT / 'data'))
a = ap.parse_args()
out, src = Path(a.out).resolve(), Path(a.data).resolve()
if out == (ROOT / 'data').resolve() or str(out).startswith(str(ROOT / 'data')):
    sys.exit('拒絕：測試資料不得寫入正式 data/。')
out.mkdir(parents=True, exist_ok=True)
for p in src.iterdir():
    if p.name in ('manifest.json', 'gsat'):
        continue
    t = out / p.name
    if t.is_symlink() or t.exists():
        if t.is_symlink() or t.is_file():
            t.unlink()
    if not t.exists():
        os.symlink(p, t)
doc = json.loads(X.CROSSWALK_PATH.read_text(encoding='utf-8'))
rt = X.runtime_doc(doc, list(X.LAYERS))
b = json.dumps(rt, ensure_ascii=False, separators=(',', ':')).encode()
(out / 'gsat').mkdir(exist_ok=True)
(out / 'gsat' / 'crosswalk.json').write_bytes(b)
mf = json.loads((src / 'manifest.json').read_text(encoding='utf-8'))
mf['files'] = [f for f in mf['files'] if f['path'] != X.RUNTIME_REL] + [{'path': X.RUNTIME_REL, 'bytes': len(b), 'sha256': hashlib.sha256(b).hexdigest()}]
mf['files'].sort(key=lambda f: f['path'])
c = doc['counts']
mf['crosswalk'] = {'crosswalkId': doc['crosswalkId'], 'rulesVersion': doc['rulesVersion'], 'layers': list(X.LAYERS), 'linkedEntries': c['linkedEntries'],
                   'linkedRecords': c['linkedRecords'], 'highFrequencyEntries': c['highFrequencyEntries'], 'path': X.RUNTIME_REL, 'version': rt['version'], 'test': True}
(out / 'manifest.json').write_text(json.dumps(mf, ensure_ascii=False, indent=1), encoding='utf-8')
print(f'已建立測試資料 {out}：對照 {c["linkedEntries"]} 詞條 (測試用，未經核准)')
