/* ==========================================================================
   介面文字規範檢查（Phase 2.1 起，每個開發階段都要執行）
   需求：Node.js 18+（不需安裝任何套件）
   用法 (在 repo 根目錄)：node tests/check-ui-text.mjs
   檢查項目：
     1. 介面程式碼（index.html、lab/js/、lab/css/）不得出現「你」「您」，第二人稱一律用「妳」。
        字庫資料（lab/data/）與原始 111～115 HTML 不在檢查範圍，內容必須保持原文。
     2. 開發者署名三行文字與 js/site.js 一致、未被改寫。
     3. index.html 的 <meta name="author"> 為 Howard Chang。
   任何一項不符合即以結束碼 1 結束。
   ========================================================================== */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const lab = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = lab;
const problems = [];

function walk(dir, exts, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, exts, out);
    else if (exts.some(e => name.endsWith(e))) out.push(p);
  }
  return out;
}

/* 1. 第二人稱用字 */
const uiFiles = [join(lab, 'index.html'), ...walk(join(lab, 'js'), ['.js']), ...walk(join(lab, 'css'), ['.css'])];
let scannedLines = 0;
for (const f of uiFiles) {
  const lines = readFileSync(f, 'utf8').split('\n');
  scannedLines += lines.length;
  lines.forEach((line, i) => {
    const m = line.match(/[你您]/g);
    if (m) problems.push(`${relative(root, f)}:${i + 1} 出現「${[...new Set(m)].join('')}」：${line.trim().slice(0, 80)}`);
    /* Vocabulary 6000 Lab：中文括號一律半形 */
    const p = line.match(/[（）]/g);
    if (p) problems.push(`${relative(root, f)}:${i + 1} 出現全形括號：${line.trim().slice(0, 80)}`);
  });
}

/* 2. 開發者署名 */
const EXPECT = {
  lead: 'Designed & Developed by',
  author: 'Howard Chang',
  school: "Kaohsiung Girls' Senior High School",
  motto: 'Small words. Big possibilities.',
};
let siteSrc = '';
try { siteSrc = readFileSync(join(lab, 'js', 'site.js'), 'utf8'); }
catch (e) { problems.push('找不到 js/site.js（署名與網站版本的唯一來源）'); }
for (const [k, v] of Object.entries(EXPECT)) {
  const re = new RegExp(`${k}:\\s*(['"])(.*?)\\1`);
  const m = siteSrc.match(re);
  if (!m || m[2] !== v) problems.push(`js/site.js 署名欄位 ${k} 應為「${v}」，目前為「${m ? m[2] : '（找不到）'}」`);
}

/* 3. Metadata */
const html = readFileSync(join(lab, 'index.html'), 'utf8');
const author = (html.match(/<meta\s+name="author"\s+content="([^"]*)"/) || [])[1];
if (author !== 'Howard Chang') problems.push(`index.html <meta name="author"> 應為 Howard Chang，目前為 ${author || '（未設定）'}`);

console.log(`檢查 ${uiFiles.length} 個介面檔案、${scannedLines} 行`);
if (problems.length) {
  console.log(`發現 ${problems.length} 個問題：`);
  problems.forEach(p => console.log('  - ' + p));
  process.exit(1);
}
console.log('通過：介面沒有「你」「您」；署名與 Author 正確。');
