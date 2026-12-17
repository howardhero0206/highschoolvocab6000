/* 單元測試 (原始碼檢查)：Phase 5.4C 學生端接線的結構性守門 (行為由 tests/e2e/phase5-4c.mjs 在真實瀏覽器驗收)
   - CUI-01／D54-1：一般選題不載入智慧選題模組 (strategy54／adapter54／adaptive54／live53 只在學生按「預覽智慧選題」後動態載入)
   - CUI-10／D54-4／D54-6：選題方式不寫入 lastConfig、不新增設定欄位
   - CUI-51／設計 §8.1／F54C-02：開始前不清除舊的未完成測驗；所有 await 之後以同步邊界核對草稿槽，通過才由新測驗取代
   - C-3／F54C-03：智慧開始前以同一 seed 即時重算並比對完整權杖，再核對學習紀錄版本與環境；不一致不開始；連續 3 次停止 (UI54-05)
   - F54C-01：指定題型在已確認字義範圍、所有 await 之後重新核對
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

/* 開始邊界：最後一個 await 之後到 begin( 之間沒有 await (同一個同步區段) */
const syncTail = (body, mark) => { const i = body.lastIndexOf(mark); const j = body.indexOf('begin(', i); return { i, j, seg: body.slice(i, j) }; };
test('CUI-51／F54C-02：startFrom 不先清除舊的未完成測驗；同意的是對話框當下那一份，所有 await 之後以同步邊界核對草稿槽才開始', () => {
  const body = fnBody(quiz, 'async function startFrom(c, plan = {})');
  assert.doesNotMatch(body, /clearDraft\(/, '開始前不清除舊草稿 (由新草稿依既有契約取代)');
  const consent = body.indexOf('draftConsent(');
  const ask = body.indexOf('await modal(DISCARD_DRAFT)');
  assert.ok(consent > 0 && ask > consent, '同意對象在對話框顯示前記錄 (編號、revision、擁有分頁)');
  assert.ok(ask < body.indexOf('buildQuiz('), '仍先徵求學生同意放棄 (行為不變)');
  const t = syncTail(body, 'draftGate(');
  assert.ok(t.i > body.lastIndexOf('await ') && t.j > t.i, '草稿槽核對在最後一個 await 之後、begin 之前');
  assert.doesNotMatch(t.seg, /await /, '核對與 begin 之間沒有 await');
  assert.match(body, /alive\(\)/, '離開頁面或新的開始請求 → 舊請求不開始');
});

test('F54C-01：指定題型在開始前及所有 await 之後，於已確認字義範圍重新核對 (不是整個設定範圍)；組卷後再核對試卷', () => {
  const body = fnBody(quiz, 'async function startFrom(c, plan = {})');
  const pre = body.indexOf('exactProblem(');
  const load = body.indexOf('await bank.loadTypes(');
  const mid = body.indexOf('exactProblem(', load);
  const post = body.indexOf('exactProblem(', body.indexOf('buildQuiz('));
  assert.ok(pre > 0 && pre < load && mid > load && mid < body.indexOf('buildQuiz(') && post > body.indexOf('buildQuiz('), '載入前、載入後 (組卷前)、組卷後各核對一次');
  assert.match(body, /if \(exact\) \{\s*p = preview\(c, plan\.typeContext\);\s*const bad = exactProblem\(c, p, ordered, exact, plan\.typeContext\);\s*if \(bad\) \{ renderTab\(\); exactStop\(plan, bad\); return; \}/, '等待後以目前狀態重新計算並核對');
  const fn = fnBody(quiz, 'function exactProblem(');
  assert.match(fn, /ordered \? p\.scope\.filter\(x => ordered\.has\(x\.s\.senseId\)\)/, '限定在已確認字義範圍');
  assert.match(fn, /typesFor\(c, av, typeContext\)/, '正式題型閘門');
});

test('C-3／UI54-05／F54C-03：智慧開始前以同一 seed 即時重算並比對權杖；重算後再核對學習紀錄版本與環境；最多連續 3 次變動', () => {
  const body = fnBody(quiz, 'async function smartConfirm()');
  const recompute = body.indexOf('computeSmart(');
  const compare = body.indexOf('.token !== ');
  const stale = body.indexOf('liveStale(');
  const gate = body.indexOf('draftGate(');
  const begin = body.indexOf('begin(');
  assert.ok(recompute > 0 && compare > recompute && stale > compare && gate > stale && begin > gate, '重算 → 比對 → 版本／環境 → 草稿槽 → 開始');
  assert.doesNotMatch(body.slice(stale, begin), /await /, '最後核對與 begin 之間沒有 await');
  assert.doesNotMatch(body, /clearDraft\(/, '不先清除舊草稿');
  assert.match(fnBody(quiz, 'async function smartChanged('), /MAX_CHANGES/);
  assert.match(body, /live\.built\.questions/, '用即時重驗的快照開始 (不用預覽快照)');
  const ls = fnBody(quiz, 'function liveStale(');
  assert.match(ls, /getVersion\(\) !== v/, '學習紀錄版本');
  assert.match(ls, /envStamp\(\) !== env0/, '環境／資料');
  assert.match(ls, /sameDay\(asOf, Date\.now\(\)\)/, '跨日');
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
