/* 單元測試：Phase 5.3C 畫面整合的靜態保證
   - 學習診斷畫面 (analytics-insight.js) 與入口確認 (practice-entry.js) 只讀：不得引用任何寫入函式或儲存 API。
   - 原有 10 個分析分頁 (順序、路由鍵) 保留，只新增「學習診斷」一個分頁。
   - 不寫死題數、詞條或字義數；介面不承諾重現原錯題；聽力語音狀態寫「未記錄」；D-6 寫「推定」。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';

const read = f => readFileSync(join(ROOT, f), 'utf8');
const WRITE_RE = /\b(store\.change|lsSet|saveList|submitAttempt|updateNotes|saveDraft|clearDraft|deleteAttempt|srs\.rate|rate\(|putState|indexedDB|localStorage\.setItem|caches\.open|navigator\.serviceWorker)\b/;

test('UI-01 學習診斷畫面只讀：不引用寫入函式、儲存 API 或 qstore／store 模組', () => {
  const src = read('js/views/analytics-insight.js');
  assert.doesNotMatch(src, WRITE_RE);
  assert.doesNotMatch(src, /from '\.\.\/(store|quiz\/qstore|srs\/engine)\.js'/, '畫面只經由 live53 讀取');
  assert.match(src, /from '\.\.\/analytics\/live53\.js'/);
});

test('UI-02 入口確認只預覽：不組卷、不寫入；開始一律交回呼叫端的既有入口', () => {
  const src = read('js/views/practice-entry.js');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, WRITE_RE);
  assert.doesNotMatch(code, /buildQuiz|queueQuiz|newDraft|begin\(/, '確認視窗本身不組卷、不開始測驗');
  assert.match(src, /confirmed: true/, '確認時重新預覽 (C-07)');
  assert.match(src, /不一定會出現原本的題目/, 'C-05：不承諾重現原錯題');
  assert.doesNotMatch(src, /重做這些題|重現原錯題/);
});

test('UI-03 原有 10 個分析分頁 (順序與鍵) 保留，只新增 insight 一個分頁', () => {
  const src = read('js/views/analytics.js');
  const keys = [...src.slice(src.indexOf('export const TABS'), src.indexOf(']);', src.indexOf('export const TABS'))).matchAll(/key: '([a-z]+)'/g)].map(m => m[1]);
  assert.deepEqual(keys.filter(k => k !== 'insight'), ['overview', 'levels', 'years', 'poly', 'trends', 'quiz', 'review', 'diag', 'plans', 'report']);
  assert.equal(keys.length, 11);
});

test('UI-04 不寫死題數／詞條／字義數；聽力語音「未記錄」；D-6「推定」；highfreq「尚未建置」', () => {
  for (const f of ['js/views/analytics-insight.js', 'js/views/practice-entry.js']) {
    assert.ok(!/12[,，]?166|10[,，]?990|1[,，]?176|6[,，]?012|10[,，]?189/.test(read(f)), f);
  }
  const ui = read('js/views/analytics-insight.js');
  assert.match(ui, /語音播放狀態未記錄/);
  assert.match(ui, /依詞條是否仍在官方字庫推定/);
  assert.match(ui, /歷屆對照資料尚未建置/);
  assert.match(ui, /不要將未知呈現為 0%/);
});

test('UI-05 D-3／D-4：分析頁指定題型捷徑要確認、弱點推薦走自動弱點測驗、學習計畫維持 plan', () => {
  const src = read('js/views/analytics.js');
  const fn = src.slice(src.indexOf('async function practice('), src.indexOf('function catDesc('));
  assert.match(fn, /confirmCustom\(/);
  assert.match(fn, /confirmWeakness\(/);
  assert.match(fn, /mode: 'weakness', from: 'analytics'/);
  assert.match(fn, /pctx === 'plan'/);
  assert.match(src, /\{ ctx: 'plan' \}/, '學習計畫分頁的測驗維持 plan');
  const g = read('js/views/gsat.js');
  assert.match(g, /confirmCustom\(\{ senseIds: pick, types: extra\.types/, '學測對照指定題型捷徑也要確認');
  const q = read('js/views/quiz.js');
  assert.match(q, /h\.mode === 'weakness' && h\.from === 'analytics'/);
  assert.match(q, /retestEligibility\(all\.map/, '錯題重測開始前依 mixed 政策重新確認 (C-01、C-07)');
});
