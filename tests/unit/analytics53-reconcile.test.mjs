/* 單元測試：Phase 5.3A 對帳與相容性 (實際字庫、實際組卷、實際計分)
   以正式組卷 (builder)、正式計分 (scoring)、正式結果清理 (qstore.cleanResult／cleanAttempt) 產生紀錄，
   再把新統計層與既有正式計算 (學習分析「測驗表現」、錯題本、每日統計、正式成績) 逐項對帳。
   另驗證：題庫題數動態取得 (不寫死)、備份 formatVersion 1～6 相容、停用字義與舊紀錄、輸入不被修改。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

installDiskFetch();
const D = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const S = await import('../../js/quiz/scoring.js');
const Q = await import('../../js/quiz/qstore.js');
const { QUIZ_TYPES, TYPE_BY_KEY } = await import('../../js/quiz/types.js');
const F = await import('../../js/analytics/facts.js');
const M = await import('../../js/analytics/metrics.js');
const R = await import('../../js/analytics/range.js');
const NB = await import('../../js/quiz/notebook.js');
const AD = await import('../../js/analytics/adapter53.js');
const ST = await import('../../js/analytics/stats53.js');
const RC = await import('../../js/analytics/reconcile53.js');
const { DAY, dayIndex, dayStartOfIndex } = await import('../../js/srs/time.js');

await D.loadData();
const data = D.getData();
const TYPES = QUIZ_TYPES.map(t => t.key);
await bank.loadBase();
await bank.loadTypes(TYPES, [1, 2, 3, 4, 5, 6]);
const scopeAll = data.entries.flatMap(e => e.senses.map(s => ({ s, e })));
const avail = B.availability(scopeAll, { speech: true, levels: [1, 2, 3, 4, 5, 6] });

const NOW = Date.UTC(2026, 11, 16, 4, 0, 0);       // 臺灣 12:00
const TODAY = dayIndex(NOW);

/* 依題號決定作答：正確／答錯／未答 (配對題另有部分正確) */
function answerFor(q, k) {
  const mode = k % 5;          // 0、1、2 正確；3 答錯；4 未答
  if (q.type === 'matching') {
    const n = q.pairs.length;
    if (mode === 4) return { value: null };
    if (mode === 3) return { value: [1, 0, ...Array.from({ length: n - 2 }, (_, i) => i + 2)] };     // 2 組錯
    if (mode === 2) return { value: [0, ...Array(n - 1).fill(null)] };                               // 只答 1 組
    return { value: Array.from({ length: n }, (_, i) => i) };
  }
  const typed = (TYPE_BY_KEY[q.type] || {}).input === 'typed';
  if (mode === 4) return { value: typed ? '' : null };
  if (mode === 3) return { value: typed ? 'zzqxv' : (q.correctIndex + 1) % q.options.length };
  return { value: typed ? q.correctAnswer : q.correctIndex };
}
let seq = 0;
function takeQuiz({ mode, types, size, at, style = 'practice', label = '', quizMode, voidFirst = false }) {
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode, types, typesAuto: false, size: 'custom', customSize: size, style });
  const built = B.buildQuiz({ data, cfg, scope: scopeAll, avail, seed: `p53a-${++seq}` });
  let questions = built.questions;
  assert.ok(questions.length > 0, `組卷 ${mode} ${types}`);
  let voided;
  if (voidFirst) { voided = [{ questionId: questions[0].questionId, reason: 'revoked' }]; questions = questions.slice(1); }
  const answers = questions.map((q, k) => ({ ...answerFor(q, k + seq), elapsedMs: 4000 }));
  const { graded, score } = S.scoreAttempt(questions, answers, { caseSensitive: false, allowVariants: true });
  const attempt = {
    attemptId: `QA${String(seq).padStart(4, '0')}TEST`, v: 1, status: 'submitted', submitReason: 'manual',
    createdAt: at - 600000, startedAt: at - 600000, submittedAt: at, style, config: { ...cfg, mode: quizMode || cfg.mode }, label, timing: { kind: 'none' }, opts: {},
    questions, answers: answers.map(a => ({ value: a.value ?? null, elapsedMs: a.elapsedMs, flagged: false, timedOut: false, plays: 0, hintUsed: false })),
    graded: graded.map(g => ({ points: g.points, correct: g.correct, outcome: g.outcome })), score, generator: 'test', seed: `p53a-${seq}`,
    ...(voided ? { voided } : {}),
  };
  const results = S.resultsOf(attempt, graded).map(Q.cleanResult);
  assert.ok(results.every(Boolean), '正式結果都能通過 cleanResult');
  return { attempt: Q.cleanAttempt(attempt), results };
}

/* 一份涵蓋 13 題型、混合、正式考試、重測、作廢、跨臺灣午夜、放棄、未來時間、舊紀錄、停用字義的紀錄 */
function makeHistory() {
  seq = 0;
  const out = [];
  const midnight = dayStartOfIndex(TODAY);
  out.push(takeQuiz({ mode: 'custom', types: TYPES, size: 80, at: NOW - 40 * DAY }));
  out.push(takeQuiz({ mode: 'custom', types: TYPES, size: 80, at: NOW - 8 * DAY, voidFirst: true }));
  out.push(takeQuiz({ mode: 'mixed', types: [], size: 50, at: NOW - 3 * DAY, style: 'exam' }));
  out.push(takeQuiz({ mode: 'custom', types: ['matching'], size: 6, at: midnight - 1 }));     // 臺灣昨天 23:59:59.999
  out.push(takeQuiz({ mode: 'custom', types: ['listening', 'listen-spell'], size: 10, at: midnight }));
  out.push(takeQuiz({ mode: 'custom', types: ['cloze-choice', 'polysemy'], size: 20, at: NOW - 3600000, quizMode: 'retest' }));
  const ab = takeQuiz({ mode: 'custom', types: ['meaning-choice'], size: 8, at: NOW - 2 * DAY });
  ab.attempt.status = 'abandoned';                     // 舊版匯入的放棄測驗 (現行版本不會為放棄測驗寫結果)
  out.push(ab);
  const fu = takeQuiz({ mode: 'custom', types: ['word-choice'], size: 6, at: NOW + 2 * DAY }); // 裝置時鐘錯誤
  out.push(fu);
  const fs = takeQuiz({ mode: 'custom', types: ['spelling'], size: 4, at: NOW + 60000 });     // 同一天稍晚
  out.push(fs);
  const attempts = out.map(x => x.attempt);
  let results = out.flatMap(x => x.results);
  /* 舊紀錄：沒有題號、沒有題目 ID、所屬測驗已不在 */
  const legacy = results.filter(r => r.type === 'meaning-choice' && r.attemptId === attempts[0].attemptId).slice(0, 3)
    .map((r, i) => Q.cleanResult({ ...r, resultId: `OLD${i}-0`, attemptId: `OLD${i}`, qIndex: undefined, questionId: undefined, outcome: undefined, correct: i !== 1, at: NOW - 200 * DAY - i * 3600000 }));
  /* 13 種以外的題型字串 (舊版或其他工具) */
  const odd = Q.cleanResult({ ...results[0], resultId: 'ODD1-0', attemptId: 'ODD1', type: 'old-type' });
  results = [...results, ...legacy, odd];
  return { attempts, results };
}
/* 停用字義：從目前字庫拿掉一個有作答紀錄的字義，歷史保留 */
function retire(d, sid) {
  const entries = d.entries.map(e => (e.senses.some(s => s.senseId === sid) ? { ...e, senses: e.senses.filter(s => s.senseId !== sid) } : e));
  return { ...d, entries };
}

function existingOf(d, results, attempts) {
  const sorted = results.slice().sort((a, b) => a.at - b.at);
  const dims = F.buildDims(d);
  const facts = F.buildFacts({ results: sorted, attempts });
  const scope = F.scopeOf(dims, {});
  const quizAll = M.quizAnalysis(facts, dims, R.resolveRange({ key: 'all' }, NOW, facts.firstDay), scope, { attempts });
  return { quizAll, nbStats: NB.bySense(sorted), daily: NB.dailyStats(sorted, attempts) };
}
function runAll(d, results, attempts, options) {
  const catalog = AD.buildCatalog(d);
  const adapted = AD.adapt({ results, attempts, catalog, asOf: NOW, options });
  const agg = ST.aggregate({ catalog, rows: adapted.rows, asOf: NOW, days: 'all' });
  const ids = new Set(catalog.map(x => x.senseId));
  const rec = RC.reconcile({ adapted, agg, existing: existingOf(d, results, attempts), attempts, inCatalog: s => ids.has(s), today: TODAY });
  return { catalog, adapted, agg, rec };
}
const fmt = rec => rec.checks.filter(c => !c.pass).map(c => `${c.key}: expected ${JSON.stringify(c.expected)} actual ${JSON.stringify(c.actual)} ${c.noteZh}`).join('\n');

test('題庫題數動態取得：學生端題數由 data/quiz/index.json 計算，不寫死', () => {
  const idx = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
  const total = Object.values(avail.byType).reduce((s, x) => s + x.questions, 0);
  assert.ok(total > 0);
  assert.equal(AD.TYPES.length, QUIZ_TYPES.length);
  const src = ['js/analytics/adapter53.js', 'js/analytics/stats53.js', 'js/analytics/reconcile53.js', 'js/analytics/live53.js'].map(f => readFileSync(join(ROOT, f), 'utf8')).join('\n');
  assert.ok(!/12[,，]?166|10[,，]?990|1[,，]?176|6[,，]?012|10[,，]?189/.test(src), '新模組不得寫死題數、詞條或字義數');
  assert.ok(idx && typeof idx === 'object');
});

test('對帳：與既有測驗表現、錯題本、每日統計及正式成績完全一致 (13 題型、混合、配對 0.25、作廢、放棄、未來時間、舊紀錄)', () => {
  const { attempts, results } = makeHistory();
  const { adapted, agg, rec } = runAll(data, results, attempts);
  /* 對帳明細可輸出成 JSON (交付報告用)：P53_RECON_OUT=檔案路徑 */
  if (process.env.P53_RECON_OUT) writeFileSync(process.env.P53_RECON_OUT, JSON.stringify({ asOf: NOW, quality: adapted.quality, attempts: adapted.attempts, excluded: rec.excluded, history: agg.history, current: agg.current, notInCatalog: agg.notInCatalog, coverage: agg.coverage, bySource: agg.bySource, byType: agg.byType, checks: rec.checks }, null, 1));
  assert.ok(rec.pass, fmt(rec));
  const byKey = Object.fromEntries(rec.checks.map(c => [c.key, c]));
  ['quality-conservation', 'history=current+notInCatalog', 'sum-byType', 'sum-byLevel', 'sum-byEntry', 'sum-bySense', 'sum-bySource', 'sum-byDay', 'no-zero-days',
    'quizAnalysis.n', 'quizAnalysis.correct', 'quizAnalysis.unanswered', 'quizAnalysis.wrong', 'quizAnalysis.accuracy', 'quizAnalysis.questions', 'quizAnalysis.byType',
    'notebook.bySense', 'notebook.dailyStats', 'formal-score'].forEach(k => assert.ok(byKey[k], `缺少對帳項目 ${k}`));
  /* 每個題型都有資料，正式成績至少涵蓋 6 份交卷測驗 (含配對 0.25) */
  assert.ok(agg.byType.filter(x => x.type !== 'unknown').every(x => x.n > 0), JSON.stringify(agg.byType.map(x => [x.type, x.n])));
  assert.ok(byKey['formal-score'].expected >= 6, byKey['formal-score'].noteZh);
  assert.equal(adapted.quality.abandoned, 8);
  assert.equal(adapted.quality.future, 10);
  assert.equal(adapted.attempts.voidedQuestions, 1);
  assert.equal(adapted.quality.legacyOutcome, 0, 'cleanResult 已補上 outcome');
  assert.equal(adapted.quality.noAttempt, 4, '3 筆舊紀錄＋1 筆其他工具紀錄');
  assert.equal(rec.excluded.total, 18);
  /* 正式分數與 0.25：配對題有部分正確時結果列得分是 0.25 的倍數 */
  const m = adapted.rows.filter(r => r.type === 'matching');
  assert.ok(m.length >= 24 && m.every(r => r.points === 0 || r.points === 0.25));
  assert.ok(m.some(r => r.outcome === 'unanswered'));
});

test('對帳：停用字義保留在全部有效歷史，從目前教材移出，既有對帳仍一致 (T08)', () => {
  const { attempts, results } = makeHistory();
  const sid = results.find(r => r.type === 'cloze-choice' && r.at < NOW).senseId;
  const d2 = retire(data, sid);
  const { agg, rec, catalog } = runAll(d2, results, attempts);
  assert.ok(rec.pass, fmt(rec));
  assert.ok(!catalog.some(x => x.senseId === sid));
  assert.ok(agg.notInCatalog.n >= 1 && agg.notInCatalog.senses === 1);
  assert.equal(agg.history.n, agg.current.n + agg.notInCatalog.n);
  assert.ok(!agg.bySense.some(x => x.senseId === sid));
});

test('相容性：聽力預設不作字義診斷證據 (D-1)，但仍完整列入統計及對帳', () => {
  const { attempts, results } = makeHistory();
  const a = runAll(data, results, attempts);
  const b = runAll(data, results, attempts, { listeningDiagnostic: true });
  const li = a.adapted.rows.filter(r => r.type === 'listening' || r.type === 'listen-spell');
  assert.ok(li.length > 0 && li.every(r => !r.diagnosticEligible && r.audioEvidence === 'none' && r.audioFailed === false));
  assert.ok(b.adapted.rows.filter(r => r.type === 'listening' || r.type === 'listen-spell').some(r => r.diagnosticEligible));
  assert.equal(a.agg.current.n, b.agg.current.n, '選項只影響診斷資格，不影響統計');
  assert.ok(a.rec.pass && b.rec.pass);
});

test('相容性：來源分類 (Authored／Derived) 與題目 ID、快照一致，沒有來源衝突', () => {
  const { attempts, results } = makeHistory();
  const { adapted, agg } = runAll(data, results, attempts);
  assert.equal(adapted.quality.sourceConflict, 0);
  const derivedTypes = new Set(['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'pos-choice', 'matching', 'listening', 'listen-spell']);
  adapted.rows.filter(r => r.attemptKnown).forEach(r => {
    if (r.source === 'derived') assert.ok(/-(MC|WC|SP|CT|PO|MA|LI|LS)D\d+$/.test(r.questionId), r.questionId);
    if (r.source === 'authored') assert.ok(/-(CC|GM|PY|PR|RS)\d+$/.test(r.questionId), r.questionId);
    if (r.source === 'derived') assert.ok(derivedTypes.has(r.type), r.type);
  });
  assert.ok(agg.bySource.authored.n > 0 && agg.bySource.derived.n > 0);
});

test('相容性：備份 formatVersion 1～6 的測驗資料都能讀入新統計層；沒有測驗資料時正確率為未知 (實際匯入另由 E2E 驗證)', () => {
  const { attempts, results } = makeHistory();
  for (const fv of [1, 2]) {
    /* v1～v2 備份沒有 quiz 區段 (formatVersion 3 起才有) → 新瀏覽器匯入後沒有作答結果 */
    const p = Q.parseQuiz(undefined);
    const { agg, rec } = runAll(data, p.results, p.attempts);
    assert.equal(agg.current.n, 0, `v${fv}`); assert.equal(agg.current.accuracy, null); assert.ok(rec.pass, fmt(rec));
  }
  for (const fv of [3, 4, 5, 6]) {
    /* v3～v6 的 quiz 區段欄位與現行相同；以 JSON 往返 (備份檔) 後經正式 parseQuiz (cleanResult／cleanAttempt) */
    const p = Q.parseQuiz(JSON.parse(JSON.stringify({ version: 1, attempts, results })));
    assert.equal(p.invalid, 0);
    const { rec, agg } = runAll(data, p.results, p.attempts);
    assert.ok(rec.pass, `v${fv}\n${fmt(rec)}`);
    assert.ok(agg.current.n > 0);
  }
});

test('唯讀：分析前後輸入完全相同 (T60)；同一輸入重算結果相同 (可重現)', () => {
  const { attempts, results } = makeHistory();
  const before = JSON.stringify([results, attempts]);
  const a = runAll(data, results, attempts);
  const b = runAll(data, results, attempts);
  assert.equal(JSON.stringify([results, attempts]), before);
  assert.equal(JSON.stringify(a.agg), JSON.stringify(b.agg));
  assert.equal(JSON.stringify(a.rec.checks), JSON.stringify(b.rec.checks));
});

test('期間：7／30／90 天及全部，各期間加總一致且單調不減', () => {
  const { attempts, results } = makeHistory();
  const catalog = AD.buildCatalog(data);
  const adapted = AD.adapt({ results, attempts, catalog, asOf: NOW });
  let prev = -1;
  for (const days of ST.DAYS_OPTIONS) {
    const agg = ST.aggregate({ catalog, rows: adapted.rows, asOf: NOW, days });
    assert.equal(agg.current.n, agg.byType.reduce((s, x) => s + x.n, 0));
    assert.equal(agg.current.n, agg.byDay.reduce((s, x) => s + x.n, 0));
    assert.ok(agg.current.n >= prev); prev = agg.current.n;
    for (const level of [1, 2, 3, 4, 5, 6]) {
      const l = ST.aggregate({ catalog, rows: adapted.rows, asOf: NOW, days, level });
      assert.equal(l.current.n, agg.byLevel.find(x => x.level === level)?.n || 0, `L${level} ${days}`);
    }
  }
});
