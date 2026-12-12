#!/usr/bin/env node
/* ==========================================================================
   Phase 8：產生離線快取清單（寫入 lab/sw.js 的 GENERATED 區塊）
   用法：
     node lab/tools/build_offline.mjs          更新 sw.js（任何網站檔案修改後都要執行，再一起提交）
     node lab/tools/build_offline.mjs --check  只檢查 sw.js 是否與目前檔案一致（不一致時結束代碼 1）
   規則：
   - 只列出網站執行需要的檔案（index.html、manifest、css、js、vendor、字庫、題庫、圖示）。
   - 不列入 tests/、tools/、docs/、*.md、原始資料（data/years、data/index.json、id-registry.json）與 sw.js 本身。
   - data/quiz/auto/*.json（約 12 MB）為選用題庫：第一次使用該題型時自動快取，或在「離線與 App」一次下載。
   - 版本號只來自 js/site.js 的 SITE.version，且必須與 data/changelog.json 的最新版本一致。
   ========================================================================== */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out;
}
const rel = p => relative(LAB, p).split('\\').join('/');
const INCLUDE = [
  /^index\.html$/, /^manifest\.webmanifest$/,
  /^css\/[\w.-]+\.css$/, /^js\/.+\.js$/, /^vendor\/[\w.-]+\/[\w.-]+\.(m?js)$/,
  /^data\/lexicon\.json$/, /^data\/manifest\.json$/, /^data\/changelog\.json$/,
  /^data\/quiz\/(index|manifest|mock-gsat|review-overrides)\.json$/, /^data\/quiz\/templates\/[\w.-]+\.(json|csv)$/,
  /^assets\/.+\.(svg|png)$/,
];
const EXTRA_RE = /^data\/quiz\/auto\/[\w-]+\.json$/;
const files = walk(LAB).map(rel).filter(p => !p.startsWith('tests/') && !p.startsWith('tools/') && !p.startsWith('docs/') && !p.endsWith('.md') && p !== 'sw.js').sort();
const core = files.filter(p => INCLUDE.some(re => re.test(p)));
const extra = files.filter(p => EXTRA_RE.test(p));
const entry = p => { const buf = readFileSync(join(LAB, p)); return [p, createHash('sha256').update(buf).digest('hex'), buf.length]; };
const CORE = core.map(entry), EXTRA = extra.map(entry);

const siteSrc = readFileSync(join(LAB, 'js/site.js'), 'utf8');
const m = /version:\s*'(\d+\.\d+\.\d+)'/.exec(siteSrc);
if (!m) { console.error('找不到 js/site.js 的 SITE.version'); process.exit(1); }
const VERSION = m[1];
const log = JSON.parse(readFileSync(join(LAB, 'data/changelog.json'), 'utf8'));
if (!log.versions || !log.versions[0] || log.versions[0].version !== VERSION) {
  console.error(`data/changelog.json 最新版本（${log.versions && log.versions[0] && log.versions[0].version}）與 SITE.version（${VERSION}）不一致`);
  process.exit(1);
}
for (const must of ['index.html', 'manifest.webmanifest', 'js/app.js', 'data/lexicon.json']) {
  if (!core.includes(must)) { console.error(`缺少必要檔案 ${must}`); process.exit(1); }
}
const BUILD = createHash('sha256').update(JSON.stringify([VERSION, CORE, EXTRA])).digest('hex').slice(0, 12);
const fmt = list => '[\n' + list.map(x => `  ${JSON.stringify(x)},`).join('\n') + '\n]';
const block = `/* ---- BEGIN GENERATED（node lab/tools/build_offline.mjs；請勿手動修改） ---- */
const VERSION = '${VERSION}';
const BUILD = '${BUILD}';
const CORE = ${fmt(CORE)};
const EXTRA = ${fmt(EXTRA)};
/* ---- END GENERATED ---- */`;
const swPath = join(LAB, 'sw.js');
const sw = readFileSync(swPath, 'utf8');
const re = /\/\* ---- BEGIN GENERATED[\s\S]*?\/\* ---- END GENERATED ---- \*\//;
if (!re.test(sw)) { console.error('sw.js 找不到 GENERATED 區塊'); process.exit(1); }
const next = sw.replace(re, block);
const size = l => l.reduce((n, x) => n + x[2], 0);
const mb = n => (n / 1048576).toFixed(2) + ' MB';
if (check) {
  if (next !== sw) { console.error(`✗ sw.js 的離線清單已過期，請執行 node lab/tools/build_offline.mjs（版本 ${VERSION}）`); process.exit(1); }
  console.log(`✓ sw.js 離線清單與目前檔案一致：v${VERSION} build ${BUILD}，核心 ${CORE.length} 個檔案（${mb(size(CORE))}），選用題庫 ${EXTRA.length} 個（${mb(size(EXTRA))}）`);
} else {
  writeFileSync(swPath, next);
  console.log(`已更新 sw.js：v${VERSION} build ${BUILD}，核心 ${CORE.length} 個檔案（${mb(size(CORE))}），選用題庫 ${EXTRA.length} 個（${mb(size(EXTRA))}）`);
}
