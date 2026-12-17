/* Phase 5.4A 舊版凍結副本 (tests/fixtures/phase5-4a-legacy) 的基準識別 (F54AB-DOC-01)
   凍結副本＝main 9f93822 (v0.19.0) 的 js/quiz/bank.js、builder.js，只在檔頭加說明註解、把 import 路徑改到 repo 的 js/。
   (bank.js 在 main 6879577 (v0.18.0) 與 9f93822 逐位元相同；builder.js 是 6879577 依 D2_INTEGRATION_CONTRACT §3.6 加入 quizGuard 後＝9f93822)
   identity()：讀取凍結副本實際位元組 → 去掉凍結副本檔頭註解、import 路徑改回 → 與 main 9f93822 原檔 SHA-256 比對。
   BASE.files 是 `git show 9f93822:js/quiz/<檔名> | sha256sum` 的值 (測試與稽核報告執行時不需要 git)。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ROOT } from './disk-fetch.mjs';

export const LEGACY_DIR = 'tests/fixtures/phase5-4a-legacy';
export const BASE = Object.freeze({
  commit: '9f93822f7be43167ea9bf7c3adcb5b589d277efe', version: 'v0.19.0',
  files: Object.freeze({
    'bank.js': '81537c995f1b7229ec398377690950e5d3ba87a02abb911d9d94044fe1813fc0',
    'builder.js': '762d82279e8901e081033efabdaaadd3a54dd3dbf06e695334848e731d5df681',
  }),
});
const sha = b => createHash('sha256').update(b).digest('hex');
const HEADER = '/* Phase 5.4A 等價比較用的凍結副本';
export function normalize(src) {
  let s = src;
  if (s.startsWith(HEADER)) s = s.slice(s.indexOf('*/\n') + 3);
  return s.replaceAll("'../../../js/quiz/", "'./").replaceAll("'../../../js/", "'../");
}
export function identity(root = ROOT) {
  const files = {};
  for (const [f, base] of Object.entries(BASE.files)) {
    const raw = readFileSync(join(root, LEGACY_DIR, f));
    const norm = sha(normalize(raw.toString('utf8')));
    files[f] = { fixtureSha256: sha(raw), normalizedSha256: norm, baseSha256: base, baseMatch: norm === base };
  }
  return { dir: LEGACY_DIR, baseCommit: BASE.commit, baseVersion: BASE.version, files, verified: Object.values(files).every(x => x.baseMatch) };
}
