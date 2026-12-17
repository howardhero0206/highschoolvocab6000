/* 單元測試：R-1／I40 暖預覽效能優化 (Howard 2026-12-18 00:06 台北授權；門檻不變、不弱化准入核對)
   1. 同一頁的再次預覽沿用上一次的分析時間 (asOf)：學習紀錄版本相同、同一天、10 分鐘內才沿用 (smart54.reuseAsOf)；
      5.3 診斷記憶體快取因此命中，不重算 10 萬筆作答紀錄。版本改變、跨日、超過 10 分鐘、時鐘倒退一律用現在時間。
   2. 字義作答統計 (notebook.bySense) 依作答紀錄陣列沿用 (qstore.allResults 在紀錄有任何變動時換成新的凍結陣列)；
      結果與 bySense 完全相同。
   3. 智慧選題 adapter 的可信曝露、已見題型、最新答錯題型依同一份 5.3 結果列 (live53 記憶體快取共用、只讀) 沿用；
      結果與原函式完全相同，asOf／診斷不同時重新計算。
   4. 接線 (原始碼檢查)：測驗頁使用上述函式；智慧選題的候選、准入憑證、組卷器、即時重驗、權杖比對不變。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

installDiskFetch();
const S = await import('../../js/quiz/smart54.js');
const NB = await import('../../js/quiz/notebook.js');
const AD = await import('../../js/quiz/adapter54.js');
const src = rel => readFileSync(join(ROOT, rel), 'utf8');
const fnBody = (s, head) => { const i = s.indexOf(head); assert.ok(i >= 0, head); let d = 0, j = s.indexOf('{', i + head.length); for (let k = j; k < s.length; k++) { if (s[k] === '{') d++; else if (s[k] === '}' && --d === 0) return s.slice(i, k + 1); } return s.slice(i); };

const T0 = Date.UTC(2026, 11, 17, 13, 0, 0);     // 臺灣時間 21:00 (學習日以 Asia/Taipei 計)
const MIN = 60000;

/* ------------------------------ 1. 分析時間沿用 ------------------------------ */
test('reuseAsOf：同版本、同一天、10 分鐘內沿用上一次的分析時間', () => {
  assert.equal(typeof S.reuseAsOf, 'function');
  assert.equal(S.ASOF_REUSE_MS, 10 * MIN);
  const last = { asOf: T0, version: 7 };
  assert.equal(S.reuseAsOf(last, T0 + 2000, 7), T0);
  assert.equal(S.reuseAsOf(last, T0, 7), T0);
  assert.equal(S.reuseAsOf(last, T0 + 10 * MIN, 7), T0);
});
test('reuseAsOf：學習紀錄版本改變、超過 10 分鐘、跨日、時鐘倒退、沒有上一次或版本不明 → 現在時間', () => {
  const last = { asOf: T0, version: 7 };
  assert.equal(S.reuseAsOf(last, T0 + 1000, 8), T0 + 1000);
  assert.equal(S.reuseAsOf(last, T0 + 10 * MIN + 1, 7), T0 + 10 * MIN + 1);
  const late = Date.UTC(2026, 11, 17, 15, 59, 0);     // 臺灣 23:59
  const next = Date.UTC(2026, 11, 17, 16, 1, 0);      // 臺灣隔天 00:01 (相差 2 分鐘)
  assert.equal(S.reuseAsOf({ asOf: late, version: 7 }, next, 7), next, '跨日');
  assert.equal(S.reuseAsOf(last, T0 - 1, 7), T0 - 1, '時鐘倒退');
  assert.equal(S.reuseAsOf(null, T0, 7), T0);
  assert.equal(S.reuseAsOf(last, T0 + 1000, null), T0 + 1000);
  assert.equal(S.reuseAsOf(last, T0 + 1000, undefined), T0 + 1000);
  assert.equal(S.reuseAsOf({ asOf: NaN, version: 7 }, T0, 7), T0);
  assert.equal(S.reuseAsOf({ asOf: T0, version: '7' }, T0 + 1, 7), T0 + 1, '版本型態不同不沿用');
});

/* ------------------------------ 2. 字義作答統計沿用 ------------------------------ */
const R = (i, sid, outcome, at) => ({ resultId: 'R' + i, attemptId: 'A' + (i >> 2), qIndex: i % 4, senseId: sid, entryId: sid.split('-')[0], type: i % 2 ? 'word-choice' : 'meaning-choice', questionId: 'Q-' + i, outcome, correct: outcome === 'correct', at });
const plain = m => JSON.parse(JSON.stringify([...m].map(([k, v]) => [k, { ...v, wrongDays: [...v.wrongDays], types: [...v.types], autoReasons: [...v.autoReasons] }])));
test('bySenseMemo：同一個作答紀錄陣列沿用同一份結果；內容與 bySense 完全相同', () => {
  assert.equal(typeof NB.bySenseMemo, 'function');
  const rs = Object.freeze([R(1, 'E1-S1', 'wrong', T0 - 5 * MIN), R(2, 'E1-S1', 'correct', T0 - 4 * MIN), R(3, 'E2-S1', 'unanswered', T0 - 3 * MIN), R(4, 'E1-S1', 'wrong', T0 - 2 * MIN)]);
  const a = NB.bySenseMemo(rs), b = NB.bySenseMemo(rs);
  assert.equal(a, b, '同一陣列 → 同一份結果 (不重算)');
  assert.deepEqual(plain(a), plain(NB.bySense(rs)));
});
test('bySenseMemo：紀錄變動 (新的陣列) 就重新計算', () => {
  const r1 = Object.freeze([R(1, 'E1-S1', 'wrong', T0 - 5 * MIN)]);
  const r2 = Object.freeze([...r1, R(2, 'E1-S1', 'correct', T0 - MIN)]);
  const a = NB.bySenseMemo(r1), b = NB.bySenseMemo(r2);
  assert.notEqual(a, b);
  assert.equal(b.get('E1-S1').total, 2);
  assert.equal(a.get('E1-S1').total, 1, '舊結果不被改動');
  assert.deepEqual(plain(b), plain(NB.bySense(r2)));
});

/* ------------------------------ 3. adapter 結果列衍生資料沿用 ------------------------------ */
const row = (i, sid, type, outcome, at, extra = {}) => ({ resultId: 'R' + i, senseId: sid, questionId: 'Q-' + (i % 5), type, outcome, at, snapshotStatus: 'ok', attemptKnown: true, trusted: true, submitted: true, voided: false, abandoned: false, ...extra });
function evidence() {
  const rows = [
    row(1, 'E1-S1', 'word-choice', 'wrong', T0 - 9 * MIN), row(2, 'E1-S1', 'meaning-choice', 'correct', T0 - 8 * MIN),
    row(3, 'E2-S1', 'spelling', 'wrong', T0 - 7 * MIN), row(4, 'E2-S1', 'word-choice', 'wrong', T0 - 2 * MIN),
    row(5, 'E3-S1', 'spelling', 'correct', T0 - MIN, { voided: true }), row(6, 'E3-S1', 'cloze-choice', 'correct', T0 + MIN),
  ];
  const diag = { senses: [
    { senseId: 'E1-S1', obs: { n: 2, enough: false, state: 'insufficient', latest: 'correct', evidenceIds: ['R1', 'R2'] }, signals: [], index: null, due: false },
    { senseId: 'E2-S1', obs: { n: 2, enough: false, state: 'insufficient', latest: 'wrong', evidenceIds: ['R3', 'R4'] }, signals: [], index: null, due: false },
  ], types: [{ type: 'spelling', obs: { enough: true, state: 'weak' } }] };
  const catalog = ['E1-S1', 'E2-S1', 'E3-S1'].map(senseId => ({ senseId, active: true }));
  return { rows, diag, catalog };
}
const scope = ['E1-S1', 'E2-S1', 'E3-S1'].map(senseId => ({ s: { senseId, ceecLevel: 1 }, e: { entryId: senseId.split('-')[0] } }));
const ref = (ev, asOf) => ({ exposures: AD.exposuresOf(ev.rows), seen: AD.seenSenseTypesOf(ev.rows, asOf), latest: AD.latestWrongTypeOf(ev.diag, ev.rows) });
test('modelInput：同一份結果列再次計算沿用可信曝露 (同一物件)；內容與原函式完全相同', () => {
  const ev = evidence();
  const base = { asOf: T0, entry: 'custom' };
  const a = AD.modelInput({ base, scope, evidence: ev, candidates: [] });
  const b = AD.modelInput({ base, scope, evidence: ev, candidates: [] });
  assert.equal(a.exposures, b.exposures, '同一份結果列 → 沿用可信曝露');
  assert.equal(a.seenSenseTypes, b.seenSenseTypes, '同一份結果列、同一 asOf → 沿用已見題型');
  assert.equal(a.latestWrongType, b.latestWrongType, '同一份結果列、同一診斷 → 沿用最新答錯題型');
  const r = ref(ev, T0);
  assert.deepEqual(a.exposures, r.exposures);
  assert.deepEqual(a.seenSenseTypes, r.seen);
  assert.deepEqual(a.latestWrongType, r.latest);
  assert.deepEqual(a.scope, AD.scopeOf(scope, ev.diag, new Set(['E1-S1', 'E2-S1', 'E3-S1'])), '範圍每次依本次 scope 計算');
});
test('modelInput：asOf 不同 → 已見題型重新計算 (不晚於 asOf)；診斷不同 → 最新答錯題型重新計算；結果列不同 → 全部重新計算', () => {
  const ev = evidence();
  const a = AD.modelInput({ base: { asOf: T0 }, scope, evidence: ev, candidates: [] });
  const b = AD.modelInput({ base: { asOf: T0 + 2 * MIN }, scope, evidence: ev, candidates: [] });
  assert.deepEqual(b.seenSenseTypes, AD.seenSenseTypesOf(ev.rows, T0 + 2 * MIN));
  assert.notDeepEqual(a.seenSenseTypes, b.seenSenseTypes, 'R6 (T0＋1 分) 只在較晚的 asOf 計入');
  const diag2 = { ...ev.diag, senses: ev.diag.senses.slice(0, 1) };
  const c = AD.modelInput({ base: { asOf: T0 }, scope, evidence: { ...ev, diag: diag2 }, candidates: [] });
  assert.deepEqual(c.latestWrongType, AD.latestWrongTypeOf(diag2, ev.rows));
  assert.notDeepEqual(c.latestWrongType, a.latestWrongType);
  const ev2 = evidence();
  ev2.rows.push(row(7, 'E3-S1', 'polysemy', 'wrong', T0 - MIN));
  const d = AD.modelInput({ base: { asOf: T0 }, scope, evidence: ev2, candidates: [] });
  assert.notEqual(d.exposures, a.exposures);
  assert.deepEqual(d.exposures, AD.exposuresOf(ev2.rows));
  assert.deepEqual(d.seenSenseTypes, AD.seenSenseTypesOf(ev2.rows, T0));
});

/* ------------------------------ 4. 接線 (原始碼檢查) ------------------------------ */
const quiz = src('js/views/quiz.js');
test('測驗頁：個人範圍統計用 bySenseMemo (不再每次重算全部作答紀錄)', () => {
  const ps = fnBody(quiz, 'function personalSets()');
  assert.match(ps, /bySenseMemo\(qstore\.allResults\(\)\)/);
  assert.doesNotMatch(quiz, /[^o]bySense\(qstore\.allResults\(\)\)/, '測驗頁沒有其他每次重算的地方');
});
test('測驗頁：智慧預覽以 reuseAsOf 決定分析時間 (上一次計算的時間與學習紀錄版本)；畫面標示分析時間供驗收', () => {
  const pv = fnBody(quiz, 'async function smartPreview()');
  assert.match(pv, /reuseAsOf\(/);
  assert.doesNotMatch(pv, /asOf: Date\.now\(\)/);
  assert.match(pv, /smartClock = \{ asOf: run\.asOf, version: run\.v \}/);
  const rs = fnBody(quiz, 'function renderSmart()');
  assert.match(rs, /data-sm-asof="/);
});
test('不變：即時重驗、權杖比對、開始邊界核對、候選／准入憑證、組卷器沒有改用沿用結果', () => {
  const cf = fnBody(quiz, 'async function smartConfirm()');
  assert.match(cf, /live = await computeSmart\(await smartInputs\(s, asOf\)\)/);
  assert.match(cf, /live\.token !== s\.r\.token/);
  assert.match(cf, /liveStale\(live, asOf, env0\)/);
  const st = src('js/quiz/strategy54.js');
  assert.match(st, /const c = await candidatesFor\(/);
  assert.match(st, /hints\.admit = new Map\(/);
  assert.doesNotMatch(src('js/quiz/builder.js'), /bySenseMemo|reuseAsOf/);
});

/* ------------------------------ 5. 其他沿用 (GREEN 時補上的回歸守門) ------------------------------ */
test('activeErrorSet：與 notebookItems 篩選 (未隱藏、未改善) 的結果及順序完全相同 (含已改善、已隱藏、重測答對、之後又答錯)', () => {
  let x = 7; const rnd = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 4294967296);
  const rs = [];
  for (let i = 0; i < 4000; i++) {
    const sid = 'E' + Math.floor(rnd() * 300) + '-S1';
    const o = rnd();
    rs.push(R(i, sid, o < 0.5 ? 'correct' : o < 0.9 ? 'wrong' : 'unanswered', T0 - Math.floor(rnd() * 90 * 86400000)));
  }
  rs.sort((a, b) => a.at - b.at);
  const stats = NB.bySense(rs);
  const notes = {};
  for (const m of stats.values()) {
    const k = rnd();
    if (k < 0.15) notes[m.senseId] = { improvedAt: (m.lastWrongAt || T0) + (rnd() < 0.5 ? 1000 : -1000) };
    else if (k < 0.3) notes[m.senseId] = { hidden: true, hiddenAt: (m.lastWrongAt || T0) + (rnd() < 0.5 ? 1000 : -1000) };
    else if (k < 0.35) notes[m.senseId] = { hidden: true };
    else if (k < 0.4) notes[m.senseId] = { note: 'x', reasons: ['pos'] };
  }
  const want = NB.notebookItems(stats, notes).filter(it => !it.hidden && it.status !== 'improved').map(it => it.senseId);
  const got = [...NB.activeErrorSet(stats, notes)];
  assert.ok(want.length > 50 && want.length < stats.size, '資料涵蓋各種狀態');
  assert.deepEqual(got, want);
});
test('測驗頁：智慧弱點範圍只取弱點排序 (weaknessRanked，結果與 weaknessPlan 的 senseOrder 相同)；預覽顯示用題型每次預覽只算一次', () => {
  const si = fnBody(quiz, 'async function smartInputs(');
  assert.match(si, /weaknessRanked\(null\)\.ranking\.map\(r => r\.senseId\)/);
  const wp = fnBody(quiz, 'function weaknessPlan(');
  assert.match(wp, /const \{ ps, lists, ranking \} = weaknessRanked\(listKey\);/);
  assert.match(wp, /senseOrder: ranking\.map\(r => r\.senseId\)/);
  const ss = fnBody(quiz, 'function smartSettingsHTML(');
  assert.match(ss, /if \(!s\.shownTypes\) s\.shownTypes = /);
});

/* ------------------------------ 6. 複驗 a415d5d HOLD：跨分頁交卷後不再沿用舊的分析時間 ------------------------------ */
test('stableRun：選定分析時間到計算完成，學習紀錄版本都沒有改變才有效', () => {
  assert.equal(typeof S.stableRun, 'function');
  const r = v => ({ kind: 'ready', inputs: { stateVersion: v } });
  assert.equal(S.stableRun(3, r(3), 3), true);
  assert.equal(S.stableRun(3, { kind: 'error' }, 3), true, '沒有輸入摘要 (計算前失敗) 只看版本');
  assert.equal(S.stableRun(3, r(4), 4), false, '題庫載入期間其他分頁交卷 (載入後讀到新版本)');
  assert.equal(S.stableRun(3, r(3), 4), false, '計算後段 (讀取證據、內容指紋) 期間紀錄改變');
  assert.equal(S.stableRun(3, r(4), 3), false, '結果的版本與選定時間時不同');
  assert.equal(S.stableRun(null, r(3), 3), false, '版本不明');
  assert.equal(S.stableRun(undefined, r(3), 3), false);
});
test('confirmAsOf：只有同一天、且學習紀錄版本仍是預覽計算時的版本才沿用預覽的分析時間；否則現在時間', () => {
  assert.equal(typeof S.confirmAsOf, 'function');
  const s = { asOf: T0, v: 5 };
  assert.equal(S.confirmAsOf(s, T0 + MIN, 5), T0);
  assert.equal(S.confirmAsOf(s, T0 + MIN, 6), T0 + MIN, '預覽之後其他分頁交卷');
  assert.equal(S.confirmAsOf({ asOf: T0, v: null }, T0 + MIN, 5), T0 + MIN, '預覽版本不明 (不穩定預覽)');
  assert.equal(S.confirmAsOf(s, T0 + MIN, null), T0 + MIN);
  assert.equal(S.confirmAsOf({ asOf: Date.UTC(2026, 11, 17, 15, 59), v: 5 }, Date.UTC(2026, 11, 17, 16, 1), 5), Date.UTC(2026, 11, 17, 16, 1), '跨日');
  assert.equal(S.confirmAsOf(null, T0, 5), T0);
});
test('接線：預覽每輪先讀版本再選時間，等待後版本改變就以現在時間重算；只有仍有效且穩定的預覽可以更新快取 (寫入在失效核對之後)', () => {
  const run = fnBody(quiz, 'async function smartRun(');
  assert.match(run, /const v0 = E\.getVersion\(\);\s*const asOf = i === 0 \? pick\(v0\) : Date\.now\(\);/);
  assert.match(run, /if \(!alive\(\)\) return null;\s*out = \{ r, asOf, v: v0, stable: stableRun\(v0, r, E\.getVersion\(\)\) \};/);
  assert.match(run, /for \(let i = 0; i < MAX_CHANGES; i\+\+\)/);
  const pv = fnBody(quiz, 'async function smartPreview()');
  const ret = pv.indexOf('if (!run) return;'), write = pv.indexOf('smartClock = {');
  assert.ok(ret > 0 && write > ret, '快取寫入在請求失效核對之後');
  assert.match(pv, /if \(run\.stable && [^\n]*\) smartClock = /, '只有穩定的計算更新快取');
  assert.doesNotMatch(pv, /computeSmart\(/, '預覽一律經過 smartRun');
  const ch = fnBody(quiz, 'async function smartChanged(');
  assert.match(ch, /if \(run && run\.stable\) \{ smartShow\(s, run\); return; \}/);
  assert.match(ch, /smartRun\(s, \(\) => Date\.now\(\),/, '重新預覽用現在時間');
  assert.doesNotMatch(ch, /s\.asOf = asOf/, '不再沿用舊的分析時間');
  const cf = fnBody(quiz, 'async function smartConfirm()');
  assert.match(cf, /const v0 = E\.getVersion\(\);\s*const asOf = confirmAsOf\(s, Date\.now\(\), v0\);/);
  assert.match(cf, /if \(asOf !== s\.asOf \|\| v0 !== s\.v \|\| !canStart\(live, \{ acceptShort: true \}\) \|\| live\.token !== s\.r\.token\) \{ smartChanged\(s, gen, run\); return; \}/);
  assert.doesNotMatch(quiz, /smartClock = [^\n]*r\.inputs\.stateVersion/, '不再把新版本掛在舊時間上');
});
