#!/usr/bin/env node
/* ==========================================================================
   兩站隔離靜態檢查 (Vocabulary 6000 Lab ↔ GSAT Vocabulary Lab，同網域)
   用法：node tests/check-isolation.mjs
   檢查網站程式 (index.html、sw.js、js/，不含 vendor) 是否：
   1. 沒有 localStorage.clear()、sessionStorage.clear()、indexedDB.deleteDatabase()、indexedDB.databases()
   2. caches.delete() 只出現在允許的檔案，且同一檔案以本站前綴篩選
   3. Service Worker unregister 只出現在 index.html，且以本站 scope 篩選
   4. 沒有寫死 GSAT Vocabulary Lab 的儲存名稱 (只有 js/namespace.js 的 OTHER_SITE 可用來辨識及拒絕)
   5. namespace.js 的名稱都不以 gsat 開頭；manifest id／scope／start_url 正確
   ========================================================================== */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rel = p => relative(ROOT, p).split('\\').join('/');
function walk(d) { return readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? (n === 'vendor' ? [] : walk(p)) : [p]; }); }
const files = ['index.html', 'sw.js', ...walk(join(ROOT, 'js')).map(rel).filter(p => p.endsWith('.js'))];
const errors = [];
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const BANNED = [
  [/\blocalStorage\s*\.\s*clear\s*\(/, 'localStorage.clear()'],
  [/\bsessionStorage\s*\.\s*clear\s*\(/, 'sessionStorage.clear()'],
  [/\bindexedDB\s*\.\s*deleteDatabase\s*\(/, 'indexedDB.deleteDatabase()'],
  [/\bindexedDB\s*\.\s*databases\s*\(/, 'indexedDB.databases()'],
  [/\bclearSiteData\b|Clear-Site-Data/, 'Clear-Site-Data'],
];
const CACHE_DELETE_OK = { 'sw.js': /k\.startsWith\(PREFIX\)/, 'index.html': /indexOf\(PREFIX\) === 0/, 'js/namespace.js': /isOwnCache\(k\)/ };
const OTHER_NAMES = [/gsat-vocab-lab-/, /gsatVocabLab\./, /gsat-vocabulary-lab(?!\/progress)/];

for (const f of files) {
  const raw = readFileSync(join(ROOT, f), 'utf8');
  const src = strip(raw);
  for (const [re, name] of BANNED) if (re.test(src)) errors.push(`${f}：使用了 ${name}`);
  if (/caches\s*\.\s*delete\s*\(/.test(src)) {
    const ok = CACHE_DELETE_OK[f];
    if (!ok || !ok.test(src)) errors.push(`${f}：caches.delete() 沒有以本站前綴篩選或不在允許清單`);
  }
  if (/\.unregister\s*\(/.test(src)) {
    if (f !== 'index.html' || !/r\.scope === scope/.test(src)) errors.push(`${f}：Service Worker unregister 沒有限定本站 scope`);
  }
  if (f !== 'js/namespace.js') for (const re of OTHER_NAMES) if (re.test(src)) errors.push(`${f}：出現 GSAT Vocabulary Lab 的儲存名稱 ${re}`);
}

const ns = readFileSync(join(ROOT, 'js/namespace.js'), 'utf8');
const block = /export const NS = Object\.freeze\(\{([\s\S]*?)\}\);/.exec(ns);
if (!block) errors.push('js/namespace.js：找不到 NS');
else for (const m of block[1].matchAll(/(\w+):\s*'([^']*)'/g)) if (/^gsat/i.test(m[2])) errors.push(`NS.${m[1]} 以 gsat 開頭：${m[2]}`);
const mf = JSON.parse(readFileSync(join(ROOT, 'manifest.webmanifest'), 'utf8'));
if (mf.id !== '/highschoolvocab6000/') errors.push(`manifest id 應為 /highschoolvocab6000/，目前 ${mf.id}`);
if (mf.scope !== './' || mf.start_url !== './') errors.push('manifest scope／start_url 應為 ./');
const reg = /serviceWorker\.register\('sw\.js', \{ scope: '\.\/'/.test(readFileSync(join(ROOT, 'js/pwa.js'), 'utf8'));
if (!reg) errors.push('js/pwa.js：Service Worker 註冊 scope 應為 ./');

if (errors.length) { console.error(`✗ 隔離檢查失敗 (${errors.length})\n` + errors.map(e => '  - ' + e).join('\n')); process.exit(1); }
console.log(`✓ 隔離檢查通過：${files.length} 個檔案，無全域清除、快取及 Service Worker 清理皆限定本站`);
