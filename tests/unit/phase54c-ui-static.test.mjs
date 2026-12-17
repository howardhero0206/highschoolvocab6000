/* 單元測試 (原始碼檢查)：Phase 5.4C 學生端接線的結構性守門 (行為由 tests/e2e/phase5-4c.mjs 在真實瀏覽器驗收)
   - CUI-01／D54-1：一般選題不載入智慧選題模組 (strategy54／adapter54／adaptive54／live53 只在學生按「預覽智慧選題」後動態載入)
   - CUI-10／D54-4／D54-6：選題方式不寫入 lastConfig、不新增設定欄位
   - CUI-51／設計 §8.1：開始測驗時，舊的未完成測驗在正式組卷成功後才清除 (取消、載入或組卷失敗都保留)
   - C-3：智慧開始前以同一 seed 即時重算並比對完整權杖；不一致不開始；連續 3 次停止 (UI54-05)
   - UI54-03：結果頁摘要只用記憶體 (結果頁掛勾 extraHTML)，沒有新增儲存 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';

const src = rel => readFileSync(join(ROOT, rel), 'utf8');
const quiz = src('js/views/quiz.js');
const fnBody = (s, head) => { const i = s.indexOf(head); assert.ok(i >= 0, head); let d = 0, j = s.indexOf('{', i + head.length); for (let k = j; k < s.length; k++) { if (s[k] === '{') d++; else if (s[k] === '}' && --d === 0) return s.slice(i, k + 1); } return s.slice(i); };

test('CUI-01：測驗頁不靜態載入智慧選題模組與學習歷史模組', () => {
  const imports = quiz.split('\n').filter(l => /^import /.test(l)).join('\n');
  assert.doesNotMatch(imports, /strategy54|adapter54|adaptive54|live53|diagnose53|adapter53/);
  assert.match(quiz, /import\('\.\.\/quiz\/strategy54\.js'\)/, '只在預覽時動態載入');
});

test('CUI-10：選題方式不寫入 lastConfig，sanitizeConfig 沒有策略欄位', async () => {
  const B = await import('../../js/quiz/builder.js');
  const keys = Object.keys(B.sanitizeConfig({ ...B.defaultConfig(), strategy: 'adaptive', smart: true }));
  assert.ok(!keys.some(k => /strateg|smart|adaptive/i.test(k)), keys.join(','));
  for (const m of quiz.matchAll(/setQz\('lastConfig',\s*([^)]+)\)/g)) assert.doesNotMatch(m[1], /strateg|smart/i, m[0]);
  assert.doesNotMatch(quiz, /setQz\('(strategy|smart)/);
});

test('CUI-07：切到考試模式或錯題重測會移除這次的智慧選擇 (切回仍是一般選題)', () => {
  const body = fnBody(quiz, 'function onSetupClick(e)');
  assert.match(body, /smartEntryOf\(cfg\)/);
  assert.match(body, /strategy = 'legacy'/);
});

test('CUI-51：startFrom 在正式組卷成功後才清除舊的未完成測驗', () => {
  const body = fnBody(quiz, 'async function startFrom(c, plan = {})');
  const build = body.indexOf('buildQuiz(');
  const clear = body.indexOf('qstore.clearDraft()');
  assert.ok(build > 0 && clear > build, '清除草稿必須在組卷之後');
  assert.ok(body.indexOf('modal(') < build, '仍先徵求學生同意放棄 (行為不變)');
});

test('C-3／UI54-05：智慧開始前以同一 seed 即時重算並比對權杖，最多連續 3 次變動', () => {
  const body = fnBody(quiz, 'async function smartConfirm()');
  const recompute = body.indexOf('computeSmart(');
  const compare = body.indexOf('.token !== ');
  const begin = body.indexOf('begin(');
  assert.ok(recompute > 0 && compare > recompute && begin > compare, '重算 → 比對 → 開始');
  assert.match(body, /MAX_CHANGES/);
  assert.match(body, /live\.built\.questions/, '用即時重驗的快照開始 (不用預覽快照)');
  const clear = body.indexOf('qstore.clearDraft()');
  assert.ok(clear > compare, '舊草稿在重驗通過後才清除');
});

test('UI54-03：結果頁摘要以 extraHTML 掛勾插入，資料只在記憶體 (模組層 Map，上限)', () => {
  const r = src('js/quiz/results.js');
  assert.match(r, /hooks\.extraHTML/);
  assert.match(quiz, /const smartRuns = new Map\(\)/);
  assert.match(quiz, /SMART_RUNS_MAX/);
});

test('不新增策略持久化：智慧流程與 H-2 模組不使用儲存 API；quiz.js 沒有新的儲存鍵', () => {
  for (const f of ['js/quiz/smart54.js', 'js/quiz/handoff-intent.js']) assert.doesNotMatch(src(f), /localStorage|sessionStorage|indexedDB|caches\.|setQz/, f);
  const keys = [...quiz.matchAll(/LS_PREFIX \+ '([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(keys, ['quiz.handoff.v1']);
  /* 測驗頁的瀏覽器儲存呼叫與 3130f0e 相同：只有既有交接 (寫入一次、讀取後刪除)；沒有 localStorage／IndexedDB／Cache 直接呼叫 */
  assert.deepEqual([...quiz.matchAll(/(sessionStorage|localStorage|indexedDB|caches)\.([A-Za-z]+)\(([^)]*)\)/g)].map(m => `${m[1]}.${m[2]}(${m[3].split(',')[0]})`),
    ['sessionStorage.setItem(HANDOFF_KEY)', 'sessionStorage.getItem(HANDOFF_KEY)', 'sessionStorage.removeItem(HANDOFF_KEY)']);
});
