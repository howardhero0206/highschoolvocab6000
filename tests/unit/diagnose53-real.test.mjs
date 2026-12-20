/* 單元測試：Phase 5.3B 診斷引擎 —— 實際字庫、實際組卷／計分／結果清理、實際 FSRS 的邊界、相容性及反向回歸
   涵蓋 Howard 5.3B 指定：零紀錄及單次作答、重複作答及不同義項、30 天邊界、配對題計分與診斷證據、
   聽力排除於字義 Q 值、舊紀錄缺欄、停用字義與未知映射、自評與實測落差、缺少 Q／R／S、已改善後再次答錯、
   推薦不組卷、原 8 類弱點完整保存、FSRS 唯讀。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDiskFetch } from './helpers/disk-fetch.mjs';

installDiskFetch();
const Dm = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const S = await import('../../js/quiz/scoring.js');
const Q = await import('../../js/quiz/qstore.js');
const NB = await import('../../js/quiz/notebook.js');
const { QUIZ_TYPES, TYPE_BY_KEY } = await import('../../js/quiz/types.js');
const AD = await import('../../js/analytics/adapter53.js');
const ST = await import('../../js/analytics/stats53.js');
const DG = await import('../../js/analytics/diagnose53.js');
const M = await import('../../js/srs/model.js');
const F = await import('../../js/srs/fsrs.js');
const EV = await import('../../js/srs/evidence.js');
const { DAY } = await import('../../js/srs/time.js');

await Dm.loadData();
const data = Dm.getData();
const TYPES = QUIZ_TYPES.map(t => t.key);
await bank.loadBase();
await bank.loadTypes(TYPES, [1, 2, 3, 4, 5, 6]);
const scopeAll = data.entries.flatMap(e => e.senses.map(s => ({ s, e })));
const avail = B.availability(scopeAll, { speech: true, levels: [1, 2, 3, 4, 5, 6] });
const NOW = Date.UTC(2026, 11, 16, 4, 0, 0);
let seq = 0;

const answer = (q, how) => {
  const typed = (TYPE_BY_KEY[q.type] || {}).input === 'typed';
  if (q.type === 'matching') return how === 'u' ? null : how === 'w' ? [1, 0, ...Array.from({ length: q.pairs.length - 2 }, (_, i) => i + 2)] : q.pairs.map((_, i) => i);
  if (how === 'u') return typed ? '' : null;
  if (how === 'w') return typed ? 'zzqxv' : (q.correctIndex + 1) % q.options.length;
  return typed ? q.correctAnswer : q.correctIndex;
};
function submit(questions, at, how, { mode = 'custom', retakeOf = null } = {}) {
  const answers = questions.map((q, i) => ({ value: answer(q, typeof how === 'function' ? how(q, i) : how), elapsedMs: 2000 }));
  const { graded, score } = S.scoreAttempt(questions, answers, {});
  const attempt = { attemptId: `QB${String(++seq).padStart(4, '0')}T`, v: 1, status: 'submitted', submittedAt: at, style: 'practice', config: { mode, types: [] }, questions, answers, score, retakeOf };
  return { attempt: Q.cleanAttempt(attempt), results: S.resultsOf(attempt, graded).map(Q.cleanResult) };
}
function build(types, size, seed, sc = scopeAll) {
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types, typesAuto: false, size: 'custom', customSize: size });
  return B.buildQuiz({ data, cfg, scope: sc, avail: sc === scopeAll ? avail : B.availability(sc, { speech: true }), seed }).questions;
}
const ENTRIES = data.entries.map(e => e.entryId);
function run(list, { catalog = AD.buildCatalog(data), options } = {}) {
  const attempts = list.map(x => x.attempt), results = list.flatMap(x => x.results);
  const adapted = AD.adapt({ results, attempts, catalog, entries: ENTRIES, asOf: NOW, options });
  return { adapted, diag: DG.diagnose({ catalog, rows: adapted.rows, asOf: NOW }), catalog, attempts, results };
}
const senseOf = (d, sid) => d.senses.find(x => x.senseId === sid);
/* 有 3 種以上非聽力題型的字義 (動態尋找，不寫死 ID) */
const MULTI = (() => {
  const T = TYPES.filter(t => !['gsat-mock', 'matching', 'listening', 'listen-spell'].includes(t));
  for (const { s } of scopeAll) { const ts = T.filter(t => bank.hasAuto(s.senseId, t)); if (ts.length >= 3) return { sid: s.senseId, types: ts.slice(0, 3) }; }
  return null;
})();

test('零紀錄：全部字義證據不足、指數只來自 R／S，沒有任何「弱點」', () => {
  const { diag } = run([]);
  assert.equal(diag.summary.total, scopeAll.length, '分母＝目前字庫字義數 (動態)');
  assert.equal(diag.summary.insufficient, scopeAll.length);
  assert.equal(diag.summary.weak + diag.summary.stable + diag.summary.indexed, 0);
  assert.ok(diag.types.every(t => t.obs.n === 0 && t.obs.state === 'insufficient'));
  assert.ok(diag.senses.every(d => d.action === 'collect_evidence'));
});

test('單次作答：答錯可提示 (查看錯題) 但不標診斷弱點', () => {
  const qs = build(['cloze-choice'], 1, 'single');
  const { diag } = run([submit(qs, NOW - DAY, 'w')]);
  const d = senseOf(diag, qs[0].senseId);
  assert.equal(d.obs.n, 1); assert.equal(d.obs.state, 'insufficient'); assert.equal(d.Q, null);
  assert.equal(d.action, 'inspect_errors');
  assert.equal(diag.summary.weak, 0);
});

test('重複作答同一題 (重做同份測驗) 不增加獨立證據，取最新；同詞不同義各自獨立', () => {
  const qs = build(['polysemy'], 30, 'repeat');
  const runs = [submit(qs, NOW - 5 * DAY, 'c'), submit(qs, NOW - 3 * DAY, 'c', { retakeOf: 'x' }), submit(qs, NOW - DAY, 'w', { retakeOf: 'x' })];
  const { diag, adapted } = run(runs);
  const d = senseOf(diag, qs[0].senseId);
  assert.equal(d.obs.questions, 1); assert.equal(d.obs.n, 1); assert.equal(d.obs.attempts, 1); assert.equal(d.obs.latest, 'wrong');
  assert.equal(adapted.rows.filter(r => r.senseId === qs[0].senseId).length, 3, '統計仍保留 3 筆');
  /* 同一詞條的其他字義沒有被推論 */
  const e = data.entries.find(x => x.entryId === d.entryId);
  e.senses.filter(s => s.senseId !== d.senseId && !qs.some(q => q.senseId === s.senseId)).forEach(s => assert.equal(senseOf(diag, s.senseId).obs.n, 0));
});

test('3 題 2 次測驗：題型不同視為不同題 (同字義、同題型、同題才去重)', () => {
  assert.ok(MULTI, '找到有 3 種題型的字義');
  const { sid, types: [t1, t2, t3] } = MULTI;
  const sc = scopeAll.filter(x => x.s.senseId === sid);
  const q1 = build([t1], 1, 'm1', sc), q2 = build([t2], 1, 'm2', sc), q3 = build([t3], 1, 'm3', sc);
  const { diag } = run([submit([...q1, ...q2], NOW - 4 * DAY, 'c'), submit(q3, NOW - 2 * DAY, 'c')]);
  const d = senseOf(diag, sid);
  assert.deepEqual([d.obs.questions, d.obs.attempts, d.obs.enough, d.obs.state, d.obs.confidence], [3, 2, true, 'stable', 'adequate']);
});

test('30 天邊界：剛好 30×24 小時前納入、再早 1 毫秒排除；統計歷史不受影響', () => {
  const qs = build(['cloze-choice'], 2, 'window');
  const a = submit([qs[0]], NOW - 30 * DAY, 'c'), b = submit([qs[1]], NOW - 30 * DAY - 1, 'c');
  const { diag, adapted } = run([a, b]);
  assert.equal(senseOf(diag, qs[0].senseId).obs.n, 1);
  assert.equal(senseOf(diag, qs[1].senseId).obs.n, 0);
  assert.equal(diag.eligibility.reasons.window, 1);
  assert.equal(ST.aggregate({ catalog: AD.buildCatalog(data), rows: adapted.rows, asOf: NOW, days: 90 }).current.n, 2);
});

test('配對題：正式成績每組 0.25 不變；每組是各自字義的證據，同一題不重複計題', () => {
  const qs = build(['matching'], 3, 'match');
  const x = submit(qs, NOW - DAY, (q, i) => (i === 0 ? 'w' : 'c'));
  const { diag, adapted } = run([x]);
  assert.equal(x.attempt.score.points, qs.length - 1 + 0.5, '第一題 2 組對 (0.5 分)，其餘全對');
  const rows = adapted.rows.filter(r => r.type === 'matching');
  assert.equal(rows.length, qs.length * 4);
  assert.ok(rows.every(r => r.points === 0 || r.points === 0.25));
  const t = diag.types.find(y => y.type === 'matching');
  assert.equal(t.obs.n, qs.length * 4); assert.equal(t.obs.senses, qs.length * 4); assert.equal(t.obs.attempts, 1);
  qs[0].pairs.forEach(p => assert.equal(senseOf(diag, p.senseId).obs.n, 1));
});

test('D-1 聽力：不作字義 Q 值證據，但列入獨立聽力能力分析；語音狀態未記錄，不當成功或失敗', () => {
  const qs = build(['listening', 'listen-spell'], 12, 'listen');
  const { diag, adapted } = run([submit(qs, NOW - 2 * DAY, 'c'), submit(build(['listening', 'listen-spell'], 12, 'listen2'), NOW - DAY, 'w')]);
  qs.forEach(q => assert.equal(senseOf(diag, q.senseId).obs.n, 0, '字義 Q 值不含聽力'));
  assert.ok(diag.eligibility.reasons.listening >= qs.length);
  const li = diag.types.filter(t => t.listening);
  assert.equal(li.length, 2);
  assert.ok(li.reduce((s, t) => s + t.obs.n, 0) >= qs.length, '聽力能力分析有證據');
  assert.equal(diag.audio.unrecorded, diag.audio.listeningRows, '沒有播放紀錄');
  assert.ok(adapted.rows.filter(r => r.type === 'listening').every(r => r.audioFailed === false && r.audioEvidence === 'none'));
  const opt = run([submit(qs, NOW - 2 * DAY, 'c')], { options: { listeningDiagnostic: true } });
  assert.ok(qs.some(q => senseOf(opt.diag, q.senseId).obs.n === 1), '選項可另行開啟 (預設關閉)');
});

test('舊紀錄缺欄：沒有題號／題目 ID／測驗快照的紀錄只計歷史統計，不作診斷證據，原因分開計數', () => {
  const qs = build(['cloze-choice'], 3, 'legacy');
  const x = submit(qs, NOW - DAY, 'w');
  const legacy = x.results.map((r, i) => Q.cleanResult({ ...r, resultId: `OLD${i}-0`, attemptId: `OLD${i}`, qIndex: undefined, questionId: i === 0 ? undefined : r.questionId }));
  const { diag, adapted } = run([{ attempt: null, results: legacy }].map(y => ({ attempt: { attemptId: 'NONE', status: 'abandoned', questions: [], answers: [] }, results: y.results })));
  assert.equal(adapted.rows.length, 3);
  assert.equal(diag.eligibility.evidence, 0);
  assert.equal(diag.eligibility.reasons['no-question-id'], 1);
  assert.equal(diag.eligibility.reasons['no-attempt'], 2);
  assert.ok(qs.every(q => senseOf(diag, q.senseId).obs.n === 0));
});

test('D-6 停用字義與未知映射：統計合併為「不在目前字庫」，品質計數分兩種原因，歷史不消失、不推薦', () => {
  const multiEntry = new Set(data.entries.filter(e => e.senses.length >= 2).flatMap(e => e.senses.map(x => x.senseId)));
  const qs = build(['cloze-choice'], 2, 'retire', scopeAll.filter(x => multiEntry.has(x.s.senseId)));
  const x = submit(qs, NOW - DAY, 'w');
  const ghost = Q.cleanResult({ ...x.results[0], resultId: 'GHOST-0', attemptId: 'GHOST', senseId: 'CEEC108-L2-1999-S001', entryId: null });
  const retired = qs[0].senseId;
  const catalog = AD.buildCatalog(data).filter(s => s.senseId !== retired);
  const { diag, adapted } = run([x, { attempt: { attemptId: 'GH', status: 'abandoned', questions: [], answers: [] }, results: [ghost] }], { catalog });
  assert.equal(adapted.quality.retiredSense, 1); assert.equal(adapted.quality.unknownMapping, 1); assert.equal(adapted.quality.notInCatalog, 2);
  const agg = ST.aggregate({ catalog, rows: adapted.rows, asOf: NOW, days: 'all' });
  assert.equal(agg.notInCatalog.n, 2); assert.equal(agg.notInCatalogBy.retired.n, 1); assert.equal(agg.notInCatalogBy.unknown.n, 1);
  assert.equal(agg.history.n, 3);
  assert.ok(!diag.senses.some(d => d.senseId === retired));
  assert.ok(!DG.recommendations(diag.senses).some(d => d.senseId === retired));
});

test('Q／R／S：實際 FSRS 可提取率與自評；缺訊號重新正規化；自評與實測落差只提示、不改熟悉度', () => {
  const { sid, types: [t1, t2, t3] } = MULTI;
  const sc = scopeAll.filter(x => x.s.senseId === sid);
  const runs = [submit([...build([t1], 1, 'q1', sc), ...build([t2], 1, 'q2', sc)], NOW - 4 * DAY, 'w'), submit(build([t3], 1, 'q3', sc), NOW - 2 * DAY, 'c')];
  let st = null;
  for (const [r, d] of [['good', 25], ['good', 12], ['again', 5]]) st = M.applyReview(st, sid, data.senseToEntry.get(sid), r, NOW - d * DAY, 3).state;
  const states = { [sid]: st };
  const before = JSON.stringify(states);
  const levels = { [sid]: 3 };
  const acc = { level: s => levels[s] ?? 0, state: s => states[s] || null, retrievability: F.retrievability, isAvailable: M.isAvailable, now: NOW };
  const catalog = AD.buildCatalog(data, acc);
  const { diag } = run(runs, { catalog });
  const d = senseOf(diag, sid);
  assert.ok(d.obs.enough); assert.equal(d.obs.state, 'weak'); assert.equal(d.Q, 1 / 3);
  const c = catalog.find(x => x.senseId === sid);
  assert.equal(d.S, 3);
  if (st.status === 'review') assert.equal(d.R, c.recall); else assert.equal(d.R, null, 'recall 只取已進入長期複習的狀態');
  const W = DG.DIAG.weights, sig = { Q: 1 - d.Q, ...(d.R !== null ? { R: 1 - d.R } : {}), S: 1 - 3 / 4 };
  const exp = Math.round(100 * Object.keys(sig).reduce((a, k) => a + W[k] * sig[k], 0) / Object.keys(sig).reduce((a, k) => a + W[k], 0));
  assert.equal(d.index, exp);
  assert.equal(d.disagreement, false, '最近一次答對');
  assert.equal(JSON.stringify(states), before, 'FSRS 狀態未被改寫');
  assert.equal(levels[sid], 3, '熟悉度未被改寫');
  assert.equal(EV.SCHEDULE_FROM_QUIZ, false);
  /* 落差：自評 4 且最近答錯 */
  levels[sid] = 4;
  const runs2 = [...runs, submit(build([t1], 1, 'q1', sc), NOW - DAY, 'w')];
  const d2 = senseOf(run(runs2, { catalog: AD.buildCatalog(data, acc) }).diag, sid);
  assert.equal(d2.disagreement, true); assert.equal(d2.action, d2.due ? 'review_due' : 'inspect_errors');
  /* 只有 S：不產生指數；只有 R：不產生指數 */
  const only = DG.diagnoseSense({ senseId: 'x', level: 2 }, []);
  assert.equal(only.index, null);
  assert.equal(DG.diagnoseSense({ senseId: 'x', reviewed: true, recall: 0.5 }, []).index, null);
  assert.equal(DG.diagnoseSense({ senseId: 'x', reviewed: true, recall: 0.5, level: 2 }, []).index, 50);
});

test('已改善後再次答錯：錯題本依既有規則回到待加強，診斷顯示最近答錯；原 8 類弱點規則照舊', () => {
  const qs = build(['cloze-choice'], 1, 'improve');
  const first = submit(qs, NOW - 6 * DAY, 'w');
  const notes = { [qs[0].senseId]: { reasons: [], note: '', improvedAt: NOW - 5 * DAY, hidden: false, hiddenAt: null, updatedAt: NOW - 5 * DAY } };
  const stats1 = NB.bySense(first.results);
  assert.equal(NB.notebookItems(stats1, notes)[0].status, 'improved');
  const again = submit(qs, NOW - DAY, 'w', { retakeOf: first.attempt.attemptId });
  const all = [...first.results, ...again.results].sort((a, b) => a.at - b.at);
  const stats2 = NB.bySense(all);
  assert.equal(NB.notebookItems(stats2, notes)[0].status, 'active');
  const { diag } = run([first, again]);
  const d = senseOf(diag, qs[0].senseId);
  assert.equal(d.obs.latest, 'wrong'); assert.equal(d.action, 'inspect_errors');
  const nb = DG.notebookStatus(NB.notebookItems(stats2, notes));
  assert.equal(nb.get(qs[0].senseId).status, 'active');
});

test('錯題本隱藏：既有規則 (hiddenAt 晚於最近答錯才隱藏) 原樣附註；隱藏不刪除診斷證據，新錯後重新出現', () => {
  const qs = build(['cloze-choice'], 1, 'hide');
  const sid = qs[0].senseId;
  const first = submit(qs, NOW - 6 * DAY, 'w');
  const notes = { [sid]: { reasons: [], note: '', improvedAt: null, hidden: true, hiddenAt: NOW - 5 * DAY, updatedAt: NOW - 5 * DAY } };
  const nb1 = DG.notebookStatus(NB.notebookItems(NB.bySense(first.results), notes));
  assert.equal(nb1.get(sid).hidden, true);
  const d1 = senseOf(run([first]).diag, sid);
  assert.equal(d1.obs.n, 1, '隱藏只影響錯題本顯示，診斷證據仍在');
  assert.equal(d1.obs.latest, 'wrong');
  const again = submit(qs, NOW - DAY, 'w', { retakeOf: first.attempt.attemptId });
  const all = [...first.results, ...again.results].sort((a, b) => a.at - b.at);
  const nb2 = DG.notebookStatus(NB.notebookItems(NB.bySense(all), notes));
  assert.equal(nb2.get(sid).hidden, false, '隱藏後再答錯：依既有規則重新出現');
  assert.deepEqual(notes[sid], { reasons: [], note: '', improvedAt: null, hidden: true, hiddenAt: NOW - 5 * DAY, updatedAt: NOW - 5 * DAY }, '不改寫錯題本附註');
});

test('原 8 類弱點：診斷前後既有 weakLists 結果相同、8 類順序不變；highfreq 依歷屆學測對照 (沒有對照時不可用)', () => {
  const list = [submit(build(TYPES, 60, 'weak8'), NOW - 2 * DAY, (q, i) => ['c', 'w', 'u'][i % 3]), submit(build(['pos-choice', 'polysemy'], 20, 'weak8b'), NOW - DAY, 'w')];
  const results = list.flatMap(x => x.results).sort((a, b) => a.at - b.at);
  const allSenses = scopeAll.map(({ s, e }) => ({ s, e }));
  const ctx = { now: NOW, level: () => 3, leech: () => false, allSenses };
  const before = JSON.stringify(NB.weakLists(NB.bySense(results), {}, ctx));
  run(list);
  const after = NB.weakLists(NB.bySense(results), {}, ctx);
  assert.equal(JSON.stringify(after), before);
  assert.deepEqual(after.map(l => l.key), ['frequent', 'recent', 'leech', 'mismatch', 'pos', 'polysemy', 'relapse', 'highfreq']);
  assert.ok(after.find(l => l.key === 'frequent').senseIds.length >= 0 && after.find(l => l.key === 'pos').senseIds.length > 0);
  // 歷屆高頻＝2 個以上學測學年度 (歷屆學測對照，Howard 核准後才有資料)；不寫死有無
  const hfSids = new Set(scopeAll.filter(({ e }) => e._.years.length >= 2).map(({ s }) => s.senseId));
  const hf = after.find(l => l.key === 'highfreq').senseIds;
  if (!hfSids.size) assert.equal(hf.length, 0, '沒有歷屆對照資料 → highfreq 為空，5.3C 顯示「不可用」');
  else assert.ok(hf.length > 0 && hf.every(sid => hfSids.has(sid)), '歷屆對照上線：highfreq 只含 2 個以上學年度詞條的字義');
});

test('下一步行動：只回傳排序與分組，不含題目；首屏最多 3 張；同優先級依訊號組合分組', () => {
  const list = [submit(build(TYPES, 80, 'act1'), NOW - 9 * DAY, (q, i) => ['c', 'w'][i % 2]), submit(build(TYPES, 80, 'act2'), NOW - 2 * DAY, (q, i) => ['c', 'c', 'w'][i % 3])];
  const { diag } = run(list);
  const g = DG.actionGroups(diag.senses);
  assert.ok(g.firstScreen.length <= DG.DIAG.firstScreen);
  const order = g.groups.map(x => DG.ACTIONS.indexOf(x.action));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), '依優先級');
  g.groups.forEach(x => assert.deepEqual(Object.keys(x).sort(), ['action', 'key', 'label', 'senseIds', 'signals']));
  assert.equal(g.groups.reduce((s, x) => s + x.senseIds.length, 0), diag.senses.length);
});

test('D-5 作答情境：只依既有 mode／quizMode／retakeOf；學習計畫與混合無法區分時為 unknown', () => {
  assert.equal(DG.intentOf({ config: { mode: 'custom' } }).intent, 'custom');
  assert.equal(DG.intentOf({ config: { mode: 'weakness' } }).context, 'mixed');
  assert.equal(DG.intentOf({ config: { mode: 'retest' }, retakeOf: 'A' }).intent, 'retest-result');
  assert.equal(DG.intentOf({ config: { mode: 'retest' } }).intent, 'retest-notebook');
  assert.deepEqual(DG.intentOf({ config: { mode: 'mixed' } }).candidates, ['mixed', 'plan']);
  assert.equal(DG.intentOf(null, { quizMode: null }).intent, 'unknown');
  assert.equal(DG.intentOf(null, { quizMode: 'custom' }).basis, 'result.quizMode');
});

test('唯讀：診斷不修改任何輸入 (結果、測驗、字庫)，同一輸入結果可重現', () => {
  const list = [submit(build(TYPES, 40, 'ro'), NOW - DAY, (q, i) => ['c', 'w', 'u'][i % 3])];
  const { adapted, catalog } = run(list);
  const before = JSON.stringify([adapted.rows, catalog, list]);
  const a = DG.diagnose({ catalog, rows: adapted.rows, asOf: NOW });
  const b = DG.diagnose({ catalog, rows: adapted.rows, asOf: NOW });
  assert.equal(JSON.stringify([adapted.rows, catalog, list]), before);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});
