#!/usr/bin/env node
/* ==========================================================================
   Phase 3：網站傳輸量與離線容量統計 (依 sw.js 的 CORE／EXTRA 清單)
   用法：node tools/site_size.mjs [網站資料夾，預設 repo 根目錄] [--json 輸出檔]
   - raw：檔案原始大小 (也是 Cache Storage 內實際佔用的大小，未計瀏覽器額外開銷)
   - gzip：gzip -9 (GitHub Pages 傳輸時壓縮的近似值)；brotli：品質 9 (參考值，實際是否使用由伺服器決定)
   只讀取檔案，不會修改任何內容。
   ========================================================================== */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, brotliCompressSync, constants as Z } from 'node:zlib';

const argv = process.argv.slice(2);
const site = resolve(argv.find(a => !a.startsWith('--') && argv[argv.indexOf(a) - 1] !== '--json') || join(dirname(fileURLToPath(import.meta.url)), '..'));
const jsonOut = argv.includes('--json') ? argv[argv.indexOf('--json') + 1] : null;
const sw = readFileSync(join(site, 'sw.js'), 'utf8');
const grab = name => JSON.parse(sw.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]);`))[1].replace(/,\s*\]$/, "]"));
const CORE = grab('CORE'), EXTRA = grab('EXTRA');
const compressible = p => /\.(json|js|css|html|svg|webmanifest|txt|md|csv)$/.test(p);
function size(p) {
  const b = readFileSync(join(site, p));
  if (!compressible(p)) return { raw: b.length, gzip: b.length, br: b.length };
  return { raw: b.length, gzip: gzipSync(b, { level: 9 }).length, br: brotliCompressSync(b, { params: { [Z.BROTLI_PARAM_QUALITY]: 9 } }).length };
}
const add = (a, b) => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip, br: a.br + b.br, files: (a.files || 0) + 1 });
const zero = () => ({ raw: 0, gzip: 0, br: 0, files: 0 });
const out = { site, version: (sw.match(/const VERSION = '([^']+)'/) || [])[1], build: (sw.match(/const BUILD = '([^']+)'/) || [])[1], core: zero(), coreGroups: {}, levels: {}, extraTotal: zero() };
for (const [p] of CORE) {
  const s = size(p);
  out.core = add(out.core, s);
  const g = p.startsWith('data/') ? p.replace(/^data\/([^/]+).*/, 'data/$1') : p.startsWith('js/') ? 'js' : p.startsWith('css/') ? 'css' : p.startsWith('assets/') ? 'assets' : 'other';
  out.coreGroups[g] = add(out.coreGroups[g] || zero(), s);
}
for (const [p, , , lv] of EXTRA) {
  const s = size(p);
  out.levels[lv] = add(out.levels[lv] || zero(), s);
  out.extraTotal = add(out.extraTotal, s);
}
out.allLevels = { raw: out.core.raw + out.extraTotal.raw, gzip: out.core.gzip + out.extraTotal.gzip, br: out.core.br + out.extraTotal.br };
const mb = n => (n / 1048576).toFixed(2) + ' MB';
console.log(`${out.site}  v${out.version} ${out.build}`);
console.log(`核心 (首次開啟後背景快取) ${out.core.files} 檔：raw ${mb(out.core.raw)}、gzip ${mb(out.core.gzip)}、brotli ${mb(out.core.br)}`);
for (const [lv, s] of Object.entries(out.levels)) console.log(`  Level ${lv}：${s.files} 檔，raw ${mb(s.raw)}、gzip ${mb(s.gzip)}、brotli ${mb(s.br)}`);
console.log(`全部級別離線：raw ${mb(out.allLevels.raw)}、gzip ${mb(out.allLevels.gzip)}、brotli ${mb(out.allLevels.br)}`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(out, null, 1));
