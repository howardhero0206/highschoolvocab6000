#!/usr/bin/env node
/* ==========================================================================
   發布前建立 GitHub Pages 部署產物 (必要檔案白名單) 並驗證。
   用法：node tools/build_site.mjs [--out _site] [--baseline <舊版 data 資料夾>] [--report <結果 JSON>]
   - 白名單＝sw.js 本身＋sw.js GENERATED 區塊的 CORE／EXTRA 檔案 (網站實際使用、離線快取的全部檔案)
     ＋ STATIC_EXTRA (授權聲明)。其他檔案一律不複製。
   - 逐檔比對 sw.js 記錄的 SHA-256 與大小 (不一致代表沒有重新執行 build_offline.mjs)。
   - 驗證：沒有原始教材、候選題、審查紀錄、Schema、文件、工具、測試、模擬資料；
     資源路徑皆為相對路徑 (部署在 /highschoolvocab6000/ 底下)；manifest 識別與 scope 不變；
     data/manifest.json 檔案清單完整；學生端題目全部已核准，數量與 data/manifest.json 一致。
   - --baseline：與舊版 (例如 v0.2.0) 的 data 逐題比對，題目內容必須完全相同。
   只寫入 --out 資料夾 (先清空該資料夾；拒絕 repo 根目錄或其上層)。
   ========================================================================== */
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, statSync, copyFileSync, existsSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeQuizFile } from '../js/quiz/runtime-format.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const OUT = resolve(opt('--out', join(ROOT, '_site')));
const BASELINE = opt('--baseline', null);
const REPORT = opt('--report', null);
const SCOPE = '/highschoolvocab6000/';
const STATIC_EXTRA = ['vendor/ts-fsrs-5.4.2/LICENSE'];
const FORBIDDEN = [/^content\//, /^tools\//, /^tests\//, /^docs\//, /^schema\//, /^\.github\//, /^\.git/, /^node_modules\//,
  /\.md$/i, /\.py$/, /\.xlsx$/, /\.zip$/, /\.map$/, /(^|\/)\./, /(^|\/)(staging|fixtures?|mock[\w-]*|sandbox)(\/|\.)/i];

const errors = [];
const fail = m => errors.push(m);
const sha = b => createHash('sha256').update(b).digest('hex');

if (OUT === ROOT || ROOT.startsWith(OUT + sep)) {
  console.error(`輸出資料夾不可以是 repo 根目錄或其上層：${OUT}`); process.exit(2);
}

/* ---- 1. 白名單 ---- */
const swSrc = readFileSync(join(ROOT, 'sw.js'), 'utf8');
const grab = name => JSON.parse(swSrc.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]);`))[1].replace(/,\s*\]$/, ']'));
const VERSION = (swSrc.match(/const VERSION = '([^']+)'/) || [])[1];
const BUILD = (swSrc.match(/const BUILD = '([^']+)'/) || [])[1];
const CORE = grab('CORE'), EXTRA = grab('EXTRA');
const listed = new Map([...CORE, ...EXTRA].map(([p, h, n]) => [p, { h, n }]));
const whitelist = ['sw.js', ...listed.keys(), ...STATIC_EXTRA];
if (new Set(whitelist).size !== whitelist.length) fail('白名單有重複路徑');

/* ---- 2. 複製 ---- */
rmSync(OUT, { recursive: true, force: true });
for (const p of whitelist) {
  const src = join(ROOT, p);
  if (!existsSync(src)) { fail(`缺少檔案 ${p}`); continue; }
  if (lstatSync(src).isSymbolicLink()) { fail(`不可包含連結 ${p}`); continue; }
  const buf = readFileSync(src);
  const want = listed.get(p);
  if (want && (sha(buf) !== want.h || buf.length !== want.n)) fail(`${p} 與 sw.js 記錄的雜湊或大小不符 (請執行 node tools/build_offline.mjs)`);
  mkdirSync(dirname(join(OUT, p)), { recursive: true });
  copyFileSync(src, join(OUT, p));
}

/* ---- 3. 檢查產物 ---- */
const walk = d => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(OUT).map(p => relative(OUT, p).split(sep).join('/')).sort();
const wl = new Set(whitelist);
for (const p of files) {
  if (!wl.has(p)) fail(`產物含白名單以外的檔案 ${p}`);
  if (FORBIDDEN.some(re => re.test(p))) fail(`產物含不應發布的檔案 ${p}`);
}
for (const must of ['index.html', 'manifest.webmanifest', 'sw.js', 'js/app.js', 'js/pwa.js', 'data/official.json', 'data/manifest.json', 'data/quiz/index.json', 'assets/icons/icon-192.png', 'assets/icons/icon-512.png'])
  if (!files.includes(must)) fail(`缺少必要檔案 ${must}`);

// PWA 識別與作用範圍
const wm = JSON.parse(readFileSync(join(OUT, 'manifest.webmanifest'), 'utf8'));
if (wm.id !== SCOPE || wm.start_url !== './' || wm.scope !== './') fail(`manifest 識別或範圍改變：id=${wm.id} start_url=${wm.start_url} scope=${wm.scope}`);
for (const ic of wm.icons || []) if (!files.includes(ic.src)) fail(`manifest 圖示不存在 ${ic.src}`);
if (!/const PREFIX = 'vocab6000-lab-';/.test(swSrc)) fail('sw.js 快取前綴改變');
if (!/register\('sw\.js', \{ scope: '\.\/'/.test(readFileSync(join(OUT, 'js/pwa.js'), 'utf8'))) fail('Service Worker 註冊範圍改變');

// 資源路徑：不可使用以 / 開頭的絕對路徑或其他網站 (只允許 scope 字串本身出現在說明文字或 id)
const ABS = /(?:src|href)\s*=\s*["']\/(?!\/)|(?:fetch|import|register)\(\s*["'`]\/(?!\/)|from\s+["']\/(?!\/)/;
for (const p of files.filter(f => /\.(html|js|mjs|css|webmanifest)$/.test(f))) {
  const s = readFileSync(join(OUT, p), 'utf8');
  if (ABS.test(s)) fail(`${p} 使用絕對路徑`);
  if (/gsatvocabulary\/lab\/(?:sw\.js|manifest)/.test(s) && p !== 'js/namespace.js') fail(`${p} 引用 GSAT 網站檔案`);
  if (p.endsWith('.css') && /url\(\s*["']?\//.test(s)) fail(`${p} 使用絕對路徑`);
}
for (const p of files.filter(f => f.endsWith('.html'))) {
  const s = readFileSync(join(OUT, p), 'utf8');
  for (const m of s.matchAll(/(?:src|href)="([^"#:?]+)"/g)) if (!files.includes(m[1])) fail(`${p} 引用的 ${m[1]} 不在產物中`);
}

// data/manifest.json 檔案清單
const dm = JSON.parse(readFileSync(join(OUT, 'data/manifest.json'), 'utf8'));
for (const f of dm.files || []) {
  const p = 'data/' + f.path;
  if (!files.includes(p)) { fail(`data/manifest.json 列出的 ${p} 不在產物中`); continue; }
  const b = readFileSync(join(OUT, p));
  if (b.length !== f.bytes || sha(b) !== f.sha256) fail(`${p} 與 data/manifest.json 不符`);
}
const dataFiles = files.filter(f => f.startsWith('data/'));
if (JSON.stringify(readFileSync(join(OUT, 'data/manifest.json'), 'utf8')).includes('MOCK') || dm.dataset !== 'ceec108-vocabulary6000') fail(`data 不是正式資料集 (${dm.dataset})`);
for (const p of dataFiles) if (/MOCK-|"reviewStatus":"(?:ai-reviewed|pending|draft|rejected)"/.test(readFileSync(join(OUT, p), 'utf8'))) fail(`${p} 含模擬或未核准資料`);

// 學生端題目
const load = p => JSON.parse(readFileSync(p, 'utf8'));
async function questions(dir) {
  const out = new Map();
  const qdir = join(dir, 'quiz');
  for (const lv of readdirSync(qdir).filter(x => /^L[1-6]$/.test(x)).sort())
    for (const f of readdirSync(join(qdir, lv)).filter(x => x.endsWith('.json') && x !== 'lex.json').sort())
      for (const q of await decodeQuizFile(load(join(qdir, lv, f)), async p => load(join(dir, p)))) {
        if (out.has(q.questionId)) fail(`題目 ID 重複 ${q.questionId}`);
        out.set(q.questionId, q);
      }
  return out;
}
const qs = await questions(join(OUT, 'data'));
const stat = { authored: 0, derived: 0 };
for (const q of qs.values()) {
  stat[q.origin === 'derived' ? 'derived' : 'authored']++;
  if (q.reviewStatus !== 'approved' || q.validationStatus !== 'passed') fail(`未核准題目進入產物 ${q.questionId}`);
}
if (stat.authored !== dm.counts.approvedQuestions || stat.derived !== dm.counts.derivedQuestions) fail(`題目數與 data/manifest.json 不符 (${stat.authored}/${stat.derived})`);
let baseline = null;
if (BASELINE) {
  const canon = x => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k2 => [k2, v[k2]])) : v));
  const old = await questions(resolve(BASELINE));
  let changed = 0, missing = 0;
  for (const [id, q] of old) { if (!qs.has(id)) missing++; else if (canon(q) !== canon(qs.get(id))) changed++; }
  baseline = { old: old.size, missing, changed, added: [...qs.keys()].filter(id => !old.has(id)).length };
  if (missing || changed) fail(`與舊版題目不同：缺少 ${missing}、內容改變 ${changed}`);
}

/* ---- 4. 結果 ---- */
const bytes = files.reduce((s, p) => s + statSync(join(OUT, p)).size, 0);
const summary = { version: VERSION, build: BUILD, files: files.length, bytes, core: CORE.length, levelFiles: EXTRA.length, questions: { total: qs.size, ...stat }, baseline, errors };
if (REPORT) writeFileSync(REPORT, JSON.stringify(summary, null, 1));
if (errors.length) { console.error(`✘ 部署產物檢查失敗 (${errors.length})：\n- ` + errors.slice(0, 30).join('\n- ')); process.exit(1); }
console.log(`✓ 部署產物 ${OUT}：v${VERSION} build ${BUILD}，${files.length} 個檔案 ${(bytes / 1048576).toFixed(2)} MB；題目 ${qs.size} (Authored ${stat.authored}、Derived ${stat.derived})` +
  (baseline ? `；與舊版 ${baseline.old} 題逐題相同` : ''));
