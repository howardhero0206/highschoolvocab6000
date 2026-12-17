/* 單元測試 (靜態檢查)：Phase 5.4B 智慧選題的隔離與限制
   - 純策略模型只依賴題型清單；adapter 不依賴任何模組；橋接模組不匯入儲存、FSRS、備份模組，5.3 分析模組只在主動啟用後動態載入。
   - 不使用 IndexedDB／localStorage／sessionStorage／Cache／fetch／Math.random／目前時間。
   - 5.4B 不接學生端介面：網站其他模組都不匯入 5.4B 模組；buildQuiz 只多一個選填提示。
   - 不新增策略持久化欄位 (D54-4)、不改版本號、不寫死基準數字。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';

const src = f => readFileSync(join(ROOT, f), 'utf8');
const code = f => src(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const imports = f => [...src(f).matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1]);
const NEW = ['js/quiz/adaptive54.js', 'js/quiz/adapter54.js', 'js/quiz/strategy54.js'];
function walk(dir, out = []) {
  for (const n of readdirSync(join(ROOT, dir))) {
    const p = join(dir, n);
    if (statSync(join(ROOT, p)).isDirectory()) walk(p, out); else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

test('S01 匯入範圍：模型只匯入 types.js；adapter 沒有匯入；橋接模組只匯入題庫、組卷、指紋與 5.4B 模組', () => {
  assert.deepEqual(imports('js/quiz/adaptive54.js'), ['./types.js']);
  assert.deepEqual(imports('js/quiz/adapter54.js'), []);
  assert.deepEqual(imports('js/quiz/strategy54.js').sort(), ['./adapter54.js', './adaptive54.js', './bank.js', './builder.js', './fingerprint.js', './types.js'].sort());
  const s = src('js/quiz/strategy54.js');
  assert.ok(!/qstore|store\.js|srs\/|backup|ids\.js|namespace/.test(imports('js/quiz/strategy54.js').join(' ')));
  /* 5.3 分析模組只在「讀取學習歷史前就能決定的狀態」之後才動態載入 */
  const dyn = s.indexOf("import('../analytics/live53.js')"), gate = s.indexOf('FINAL_BEFORE_HISTORY.has(pre.status)');
  assert.ok(gate > 0 && dyn > gate, '先判定交回原流程，再讀學習歷史');
  assert.equal((s.match(/import\(/g) || []).length, 1);
});

test('S02 不使用儲存、網路、亂數及目前時間', () => {
  for (const f of NEW) {
    const c = code(f);
    for (const re of [/indexedDB/, /localStorage/, /sessionStorage/, /\bcaches\b/, /navigator\.storage/, /\bfetch\(/, /Math\.random/, /Date\.now/, /new Date\(/, /performance\.now/, /XMLHttpRequest/, /postMessage/])
      assert.ok(!re.test(c), f + ' ' + re);
  }
  /* bank／fingerprint 呼叫只用讀取函式 */
  const used = new Set([...code('js/quiz/strategy54.js').replace(/^import .*$/gm, '').matchAll(/bank\.([A-Za-z]+)/g)].map(m => m[1]));
  const ok = new Set(['typePolicy', 'hasFingerprints', 'fingerprintOf', 'usable', 'mockReady', 'mockAll', 'teacherAll', 'matchingIndex', 'typeLoaded', 'autoCandidatesOf', 'hasAuto', 'autoCandidates']);
  used.forEach(fn => assert.ok(ok.has(fn), 'strategy54 呼叫 bank.' + fn));
  assert.ok(!/loadTypes|loadBase|setReview|saveReview/.test(code('js/quiz/strategy54.js')), '不載入題庫、不寫審查');
});

/* Phase 5.4C 預期差異 (學生端整合正式授權 2026-12-17)：原 S03「5.4B 不接學生端介面」改為「只有測驗頁在學生按『預覽智慧選題』時
   動態載入 strategy54 (恰好一處；不靜態匯入)，其他模組仍不匯入 5.4B 模組」。其餘檢查 (不傳候選順序、evidenceNow 只給 strategy54) 不變 */
test('S03 5.4B 模組只由測驗頁在學生主動預覽智慧選題時動態載入 (5.4C)；其他模組不匯入；buildQuiz 不匯入策略', () => {
  const files = walk('js').concat(['sw.js']);
  for (const f of files) {
    if (NEW.includes(f.replace(/\\/g, '/'))) continue;
    let s = f === 'sw.js' ? src(f).replace(/\["js\/quiz\/(adaptive54|adapter54|strategy54)\.js",/g, '') : code(f);
    if (f.replace(/\\/g, '/') === 'js/views/quiz.js') {
      assert.equal((s.match(/import\('\.\.\/quiz\/strategy54\.js'\)/g) || []).length, 1, '測驗頁只在預覽時動態載入一次');
      assert.ok(!/^import [^\n]*(adaptive54|adapter54|strategy54)/m.test(s), '測驗頁不靜態匯入 5.4B 模組');
      s = s.replace("import('../quiz/strategy54.js')", '');
    }
    assert.ok(!/adaptive54|adapter54|strategy54/.test(s), f + ' 不應匯入 5.4B 模組');
  }
  assert.ok(!/candidateOrder/.test(src('js/views/quiz.js')), '測驗頁不傳候選順序');
  assert.ok(!/evidenceNow/.test(walk('js').filter(f => !f.endsWith('live53.js') && !f.endsWith('strategy54.js')).map(src).join('\n')), 'evidenceNow 只給 strategy54 用');
});

test('S04 sw.js 離線清單收錄 5.4B 模組 (之後接上介面時離線可用)；5.4B 不改版本號 (與 main 最新已發布版本相同)', () => {
  const sw = src('sw.js');
  NEW.forEach(f => assert.ok(sw.includes(f.replace(/^js\//, 'js/')), 'sw.js 應收錄 ' + f));
  /* main 已發布版本＝更新紀錄最新一筆 (PR #33 合併後 v0.19.0；5.4B 不新增更新紀錄、不改版本號) */
  const cur = JSON.parse(src('data/changelog.json')).versions[0].version;
  assert.match(cur, /^0\.19\.0$/, '5.4B 基準：main 9f93822 (v0.19.0)');
  assert.ok(src('js/site.js').includes(`version: '${cur}'`));
  assert.ok(sw.includes(`const VERSION = '${cur}'`));
});

/* Phase 5.4C 預期差異：測驗頁加入只在記憶體的選題方式變數 (strategy／'adaptive')，所以 quiz.js 改為逐一核對所有可能持久化的呼叫
   (setQz、newDraft、sessionStorage／localStorage) 都不帶選題方式；其他持久化模組維持完全不出現 strategy／adaptive */
test('S05 不新增策略持久化欄位 (D54-4)、不保存為下次預設 (D54-6)', () => {
  for (const f of ['js/quiz/qstore.js', 'js/backup.js', 'js/quiz/runner.js', 'js/quiz/qsettings.js', 'js/store.js']) {
    assert.ok(!/strategy|adaptive/i.test(code(f)), f);
  }
  const q = code('js/views/quiz.js');
  for (const m of q.matchAll(/setQz\(([^)]*)\)/g)) assert.ok(!/strateg|adaptive|smart/i.test(m[1]), m[0]);
  for (const m of q.matchAll(/newDraft\(\{([^}]*)\}/g)) assert.ok(!/strateg|adaptive|smart/i.test(m[1]), m[0]);
  for (const m of q.matchAll(/(?:sessionStorage|localStorage)\.setItem\(([^;]*)/g)) assert.ok(!/strateg|adaptive|smart/i.test(m[1]), m[0]);
  assert.ok(!/attempt\.(strategy|smart)/.test(q));
  for (const f of NEW) assert.ok(!/attempt\.(strategy|config\.selection)|lastConfig|saveConfig|setSettings/.test(code(f)), f);
});

test('S06 live53.evidenceNow 只重用既有記憶體快取輸入 (diagnoseNow／inputsFor)，不另算、不改判定', () => {
  const s = code('js/analytics/live53.js');
  const i = s.indexOf('export function evidenceNow');
  const body = s.slice(i, s.indexOf('\n}', i));
  assert.ok(i > 0);
  const calls = [...body.matchAll(/([A-Za-z_.]+)\(/g)].map(m => m[1]).filter(x => !['evidenceNow', 'if', 'Date.now'].includes(x));     // Date.now 只是預設參數 (與其他 live53 函式相同；策略一律傳入 asOf)
  assert.deepEqual([...new Set(calls)].sort(), ['E.isReady', 'diagnoseNow', 'inputsFor', 'qstore.isReady'].sort());
});

test('S07 不寫死基準統計 (74、12,166、10,189、1,176 等)；題數全部動態', () => {
  for (const f of NEW) {
    const c = code(f);
    assert.ok(!/\b(74|12166|12,166|10189|10,189|1176|1,176|6012|54370|54,370)\b/.test(c), f);
  }
});

test('S08 buildQuiz 的 5.4B 變更：pickCandidate 選填候選順序＋智慧模式准入 (F54B-01／F54B-02)；沒有提示時不執行', () => {
  const s = code('js/quiz/builder.js');
  assert.equal((s.match(/candQ/g) || []).length, 3, 'candQ 只宣告一次、使用兩次');
  assert.match(s, /const candQ = plan\.candidateOrder instanceof Map \? plan\.candidateOrder : null;/);
  assert.match(s, /const ord = candQ && candQ\.get\(type \+ '\|' \+ sid\);/);
  /* F54B-01：智慧模式＝有 admit 或 candidateOrder；缺 admit → 空憑證 */
  assert.match(s, /const smart = plan\.admit instanceof Map \|\| plan\.candidateOrder instanceof Map;/);
  assert.match(s, /const admit = smart \? \(plan\.admit instanceof Map \? plan\.admit : new Map\(\)\) : null;/);
  /* 每條出題路徑都有准入檢查：legal (普通題、偏好題號、偏好題型迴圈、補題)、學測模擬、固定配對、教師題、動態配對、沒有候選順序 */
  assert.match(s, /if \(admit && !admitted\(q\)\) \{\n\s+if \(trace\) tr\(type, q, 'admission'/);
  assert.equal((s.match(/if \(admit && !admitted\(q\)\) continue;/g) || []).length, 3, '學測模擬、固定配對、教師題');
  assert.match(s, /if \(admit\) \{ if \(!rejected\.has\('matching\|dynamic'\)\)/);
  /* F54B-02 C：智慧模式先取此字義此題型的候選順序，缺少或為空就 no-order (preferQuestion 不得繞過)；偏好題號只在順序內；
     一般選題 (admit 為 null) 的偏好題號→亂數起點與 5.4A 相同，且在智慧模式區塊之後 */
  assert.match(s, /if \(admit\) \{\n\s+const ord = candQ && candQ\.get\(type \+ '\|' \+ sid\);\n\s+if \(!Array\.isArray\(ord\) \|\| !ord\.length\) \{ if \(!rejected\.has\(type \+ '\|' \+ sid\)\) rejected\.set\(type \+ '\|' \+ sid, 'no-order'\); return null; \}/);
  assert.match(s, /pref\.filter\(qid => ord\.includes\(qid\)\)/);
  const pc = s.slice(s.indexOf('const pickCandidate'), s.indexOf('// 題型配額'));
  assert.ok(pc.indexOf('if (admit) {') < pc.indexOf("via: 'prefer' };"), '智慧模式區塊在一般選題偏好題號之前');
  assert.equal((pc.match(/return null;/g) || []).length, 4, '沒有候選、no-order、智慧模式都不合法、一般選題都不合法');
  /* 入卷只有 make 與固定配對題 (out.push) 兩處，固定配對題之前已檢查准入 */
  const body = s.slice(s.indexOf('export function buildQuiz'), s.indexOf('export function cloneQuestions'));
  assert.equal((body.match(/out\.push\(/g) || []).length, 3, 'make、固定配對、動態配對 (智慧模式已先 return)');
});
