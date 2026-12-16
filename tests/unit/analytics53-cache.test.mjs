/* 單元測試：Phase 5.3C C-08 列索引與快取 (js/analytics/live53.js rowIndex)
   - 依級別／來源先分組只是效能手段：交給 diagnose53／stats53 的列不同，但結果必須與未分組完全相同。
   - 涵蓋：不在目前字庫 (停用／未知)、officialMapping＝false 但字義仍在目錄、三種來源、聽力、配對、未作答、30 天窗外。
   - 靜態檢查：live53 的快取有上限 (LRU) 且資料版本改變時清除；與級別無關的錯題本狀態不放在級別鍵內重算。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';
import * as AD from '../../js/analytics/adapter53.js';
import * as ST from '../../js/analytics/stats53.js';
import * as DG from '../../js/analytics/diagnose53.js';
import { rowIndex, MEMO_MAX } from '../../js/analytics/live53.js';
import { DAY } from '../../js/srs/time.js';

const NOW = Date.UTC(2026, 11, 16, 4, 0, 0);
let seed = 20261216;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

function fixture(nAttempts = 160) {
  const sids = Array.from({ length: 240 }, (_, i) => `CEEC108-L${1 + (i % 6)}-${String(1 + Math.floor(i / 6)).padStart(4, '0')}-S00${1 + (i % 2)}`);
  /* 每 17 個字義有 1 個在目錄但已停用 (active＝false)；另有 6 個完全不在目錄 */
  const catalog = sids.map((s, i) => ({ senseId: s, entryId: s.slice(0, 15), word: 'w' + i, meaning: 'm' + i, ceecLevel: Number(s[9]), active: i % 17 !== 5,
    level: i % 5, reviewed: i % 3 === 0, recall: i % 3 === 0 ? (i % 10) / 10 : null, due: i % 7 === 0 }));
  const outside = Array.from({ length: 6 }, (_, i) => `CEEC108-L${1 + i}-0999-S009`);
  const pool = sids.concat(outside);
  const results = [], attempts = [];
  for (let a = 0; a < nAttempts; a++) {
    const at = NOW - Math.floor(rnd() * 70 * DAY) - 1000;
    const questions = [];
    const id = `CA${a}`;
    for (let k = 0; k < 12; k++) {
      const type = AD.TYPES[Math.floor(rnd() * AD.TYPES.length)];
      if (type === 'matching') {
        const four = [0, 1, 2, 3].map(() => pool[Math.floor(rnd() * pool.length)]);
        const qid = `Q-${four[0]}-MAD0${k}`;
        questions.push({ type, questionType: 'matching', senseId: four[0], questionId: qid, origin: 'derived', ruleId: 'R-matching', pairs: four.map(s => ({ senseId: s, questionId: qid })) });
        four.forEach((s, p) => results.push({ resultId: `${id}-${k}-${p}`, attemptId: id, qIndex: k, pair: p, senseId: s, type, questionId: qid, outcome: rnd() < 0.55 ? 'correct' : rnd() < 0.8 ? 'wrong' : 'unanswered', at, quizMode: 'mixed' }));
        continue;
      }
      const sid = pool[Math.floor(rnd() * pool.length)];
      const derived = rnd() < 0.5;
      const qid = derived ? `Q-${sid}-D${type.length}${k}` : `Q-${sid}-A${type.length}${k}`;
      questions.push({ type, senseId: sid, questionId: qid, ...(derived ? { origin: 'derived', ruleId: 'R-' + type } : { origin: 'authored', source: 'curated' }) });
      results.push({ resultId: `${id}-${k}`, attemptId: id, qIndex: k, senseId: sid, type, questionId: qid, outcome: rnd() < 0.6 ? 'correct' : rnd() < 0.85 ? 'wrong' : 'unanswered', at, quizMode: ['custom', 'mixed', 'weakness', 'retest'][a % 4] });
    }
    attempts.push({ attemptId: id, status: 'submitted', submittedAt: at, config: { mode: ['custom', 'mixed', 'weakness', 'retest'][a % 4] }, questions, answers: [], score: { total: questions.length, points: 0 } });
  }
  /* 沒有快照的舊紀錄 (不同級別歸級規則的邊界) */
  results.push({ resultId: 'OLD-1', attemptId: 'GONE', qIndex: 0, senseId: outside[2], type: 'spelling', correct: false, at: NOW - 3 * DAY });
  results.push({ resultId: 'OLD-2', attemptId: 'GONE', qIndex: 1, senseId: sids[5], type: 'cloze-choice', correct: true, at: NOW - 2 * DAY });
  const adapted = AD.adapt({ results, attempts, catalog, entries: [...new Set(sids.map(s => s.slice(0, 15)))], asOf: NOW });
  return { catalog, rows: adapted.rows, attempts };
}

const LEVELS = ['all', 1, 2, 3, 4, 5, 6];
const SOURCES = ['all', 'authored', 'derived', 'other'];

test('C08-01 診斷：依級別／來源分組後的結果與未分組完全相同 (7 級別×4 來源)', () => {
  const { catalog, rows } = fixture();
  assert.ok(rows.some(r => r.officialMapping === false), 'fixture 應含不在字庫的列');
  assert.ok(rows.some(r => r.officialMapping === false && catalog.some(c => c.senseId === r.senseId)), 'fixture 應含在目錄但已停用的列');
  const idx = rowIndex(catalog, rows);
  for (const level of LEVELS) for (const source of SOURCES) {
    const a = DG.diagnose({ catalog, rows, asOf: NOW, level, source });
    const b = DG.diagnose({ catalog, rows: idx('diag', level, source), asOf: NOW, level, source });
    assert.deepEqual(b, a, `diagnose level=${level} source=${source}`);
    assert.deepEqual(DG.actionGroups(b.senses), DG.actionGroups(a.senses));
  }
});

test('C08-02 統計：依級別／來源分組後的 aggregate 與未分組完全相同 (7、30、90 天及全部)', () => {
  const { catalog, rows } = fixture();
  const idx = rowIndex(catalog, rows);
  for (const days of [7, 30, 90, 'all']) for (const level of LEVELS) for (const source of SOURCES) {
    const a = ST.aggregate({ catalog, rows, asOf: NOW, days, level, source });
    const b = ST.aggregate({ catalog, rows: idx('agg', level, source), asOf: NOW, days, level, source });
    assert.deepEqual(b, a, `aggregate days=${days} level=${level} source=${source}`);
  }
});

test('C08-03 索引不截斷資料：各級別分組列數加總＝全部列 (含無級別列另計)，同一鍵重用同一陣列', () => {
  const { catalog, rows } = fixture();
  const idx = rowIndex(catalog, rows);
  assert.equal(idx('diag', 'all', 'all'), rows);
  const per = [1, 2, 3, 4, 5, 6].reduce((n, l) => n + idx('diag', l, 'all').length, 0);
  const cat = new Map(catalog.map(s => [s.senseId, s]));
  const noLevel = rows.filter(r => { const s = cat.get(r.senseId); const lv = s ? s.ceecLevel : r.level; return ![1, 2, 3, 4, 5, 6].includes(lv); }).length;
  assert.equal(per + noLevel, rows.length);
  const src = SOURCES.slice(1).reduce((n, s) => n + idx('agg', 'all', s).length, 0);
  assert.equal(src, rows.filter(r => SOURCES.includes(r.source)).length);
  assert.equal(idx('diag', 3, 'derived'), idx('diag', 3, 'derived'));
});

test('C08-04 作答情境與錯題本狀態與級別無關：同一資料只算一次 (靜態檢查 live53)', () => {
  const src = readFileSync(join(ROOT, 'js/analytics/live53.js'), 'utf8');
  assert.match(src, /function notebookNow\(\)[\s\S]*?`nb\|\$\{fresh\(\)\}`/, '錯題本狀態的快取鍵只含資料版本');
  assert.match(src, /function intentsOf\(inp\)/, '作答情境依 adapter 輸入快取');
  assert.doesNotMatch(src.slice(src.indexOf('export function diagnoseNow')), /bySense\(qstore\.allResults\(\)\)\s*;\s*\n\s*const nb/, '診斷不得每次重算錯題本');
  assert.match(src, /memo\.delete\(memo\.keys\(\)\.next\(\)\.value\)/, '快取有上限 (LRU 淘汰)');
  assert.match(src, /if \(memoVersion !== v\) \{ memo\.clear\(\)/, '資料版本改變時清除舊結果');
  assert.ok(MEMO_MAX > 0 && MEMO_MAX <= 40);
});

test('C08-05 作答情境統計：與未快取時相同 (intentBreakdown 只依列與測驗)', () => {
  const { rows, attempts } = fixture(40);
  const a = DG.intentBreakdown(rows, attempts);
  const b = DG.intentBreakdown(rows.slice(), attempts.slice());
  assert.deepEqual(b, a);
  assert.equal(Object.values(a).reduce((x, y) => x + y, 0), rows.length);
});
