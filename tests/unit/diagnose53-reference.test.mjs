/* 單元測試：Phase 5.3B 診斷引擎 —— Design v2.0 參考演算法 60 項測試轉為正式 repo 測試 (契約層)
   T01～T36、T50～T57、T59、T60 以正式模組 (diagnose53＋stats53) 重現同一斷言；
   T37～T49、T58 (授權與入口) 依 Design v2.0 §5 不可用參考 eligible 取代正式授權，改以實際題庫索引在
   diagnose53-entry.test.mjs 驗證。案例資料與參考測試 (tests/run_tests.cjs) 相同，來源欄位改用 adapter 契約的小寫值。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as DG from '../../js/analytics/diagnose53.js';
import * as ST from '../../js/analytics/stats53.js';

const now = Date.UTC(2026, 11, 15, 12), D = 86400000;
const row = (i, over = {}) => ({ resultId: 'r' + i, senseId: 's1', entryId: 'e1', questionId: 'q' + i, attemptId: 'a' + (i % 2), type: 'word-choice', at: now - (10 - i % 10) * D, outcome: 'correct', trusted: true, submitted: true, officialMapping: true, diagnosticEligible: true, source: 'derived', level: 1, ...over });
const sense = (over = {}) => ({ senseId: 's1', entryId: 'e1', word: 'approach', meaning: '接近', ceecLevel: 1, active: true, level: 3, reviewed: true, recall: 0.48, due: false, ...over });
const norm = r => DG.normalizeContract(r, now).rows;
const obs = r => DG.observation(norm(r), now);
/* 參考模型 analyze 的對應：report＝stats53.current、history＝stats53.history、senses＝diagnose53.senses */
function analysis(rows, catalog = [sense()], { days = 30, selectedLevel = 'all', source = 'all' } = {}) {
  const n = DG.normalizeContract(rows, now);
  const agg = ST.aggregate({ catalog, rows: n.rows, asOf: now, days, level: selectedLevel, source });
  const dg = DG.diagnose({ catalog, rows: n.rows, asOf: now, level: selectedLevel, source });
  return { warnings: n.warnings, report: agg.current, history: agg.history, senses: dg.senses, types: dg.types, byType: agg.byType, entries: agg.byEntry, trend: agg.byDay, dg };
}

test('T01 空資料正確率未知', () => assert.equal(analysis([]).report.accuracy, null));
test('T02 未答納入單位分母但不算實際作答', () => { const x = analysis([row(1), row(2, { outcome: 'wrong' }), row(3, { outcome: 'unanswered' })]); assert.equal(x.report.accuracy, 1 / 3); assert.equal(x.report.answeredAccuracy, 0.5); });
test('T03 同ID同內容去重', () => assert.equal(analysis([row(1), row(1)]).report.n, 1));
test('T04 同ID衝突全部隔離', () => { const x = analysis([row(1), row(1, { outcome: 'wrong' })]); assert.equal(x.warnings.conflict, 1); assert.equal(x.report.n, 0); });
test('T05 非法未來日期排除', () => assert.equal(analysis([row(1, { at: now + 1 })]).report.n, 0));
test('T06 未提交／abandoned／voided／語音失敗排除', () => assert.equal(analysis([row(1, { submitted: false }), row(2, { abandoned: true }), row(3, { voided: true }), row(4, { audioFailed: true })]).report.n, 0));
test('T07 未知可信歷史映射保留', () => { const x = analysis([row(1, { officialMapping: false })]); assert.equal(x.history.n, 1); assert.equal(x.report.n, 0); });
test('T08 退役sense保留歷史不診斷', () => { const x = analysis([row(1)], [sense({ active: false })]); assert.equal(x.history.n, 1); assert.equal(x.senses.length, 0); });
test('T09 日期下界包含、下界前排除', () => assert.equal(analysis([row(1, { at: now - 7 * D }), row(2, { at: now - 7 * D - 1 })], [sense()], { days: 7 }).report.n, 1));
test('T10 單題重複10次不提高證據數', () => assert.equal(obs(Array.from({ length: 10 }, (_, i) => row(i, { questionId: 'same' }))).state, 'insufficient'));
test('T11 3題同一次測驗仍不足', () => assert.equal(obs([1, 2, 3].map(i => row(i, { attemptId: 'one' }))).enough, false));
test('T12 3題2測全對穩定', () => assert.equal(obs([row(1), row(2), row(3)]).state, 'stable'));
test('T13 3題1對2錯值得加強', () => assert.equal(obs([row(1), row(2, { outcome: 'wrong' }), row(3, { outcome: 'wrong' })]).state, 'weak'));
test('T14 60%邊界仍在累積', () => assert.equal(obs([row(1), row(2), row(3), row(4, { outcome: 'wrong' }), row(5, { outcome: 'wrong' })]).state, 'building'));
test('T15 80%且最近答錯不能標穩定', () => assert.equal(obs([row(1), row(2), row(3), row(4), row(5, { outcome: 'wrong' })]).state, 'building'));
test('T16 80%且最近答對可穩定', () => assert.equal(obs([row(1, { outcome: 'wrong' }), row(2), row(3), row(4), row(5)]).state, 'stable'));
test('T17 未答不作弱點證據', () => assert.equal(obs([row(1), row(2), row(3, { outcome: 'unanswered' })]).n, 2));
test('T18 重做取最新有效結果', () => assert.equal(obs([row(1, { questionId: 'same' }), row(2, { questionId: 'same', outcome: 'wrong' })]).q, 0));
test('T19 缺questionId不算獨立證據', () => assert.equal(obs([row(1, { questionId: null }), row(2), row(3)]).enough, false));
test('T20 同義項同題面等價ID不增加題數', () => assert.equal(obs([row(1, { equivalenceKey: 'same' }), row(2, { equivalenceKey: 'same' }), row(3)]).questions, 2));
test('T21 approach原規格案例58', () => assert.equal(analysis([row(1), row(2, { outcome: 'wrong' }), row(3, { outcome: 'wrong' })]).senses[0].index, 58));
test('T22 只有自評不產生指數', () => assert.equal(analysis([], [sense({ reviewed: false })]).senses[0].index, null));
test('T23 自評0視未知、只有R不產生指數', () => assert.equal(analysis([], [sense({ level: 0 })]).senses[0].index, null));
test('T24 缺Q時R/S權重重正規化', () => assert.equal(analysis([]).senses[0].index, 45));
test('T25 無效R排除', () => assert.equal(analysis([], [sense({ recall: 1.1 })]).senses[0].R, null));
test('T26 到期優先但不寫入排程', () => { const s = sense({ due: true }), copy = JSON.stringify(s); assert.equal(analysis([], [s]).senses[0].action, 'review_due'); assert.equal(JSON.stringify(s), copy); });
test('T27 同詞不同義不能互推', () => { const x = analysis([row(1), row(2), row(3)], [sense(), sense({ senseId: 's2', meaning: '方法' })]); assert.equal(x.senses[1].obs.state, 'insufficient'); assert.equal(x.entries[0].total, 2); assert.equal(x.dg.polysemy.list[0].senses, 2); });
test('T28 詞條正確率用總分母非平均', () => { const x = analysis([row(1), row(2), row(3), row(4, { senseId: 's2', outcome: 'wrong' })], [sense(), sense({ senseId: 's2' })]); assert.equal(x.entries[0].accuracy, 0.75); });
test('T29 13題型+unknown皆列', () => { const x = analysis([]); assert.equal(x.byType.length, 14); assert.equal(x.types.length, 13); });
test('T30 題型10題但只1字義證據不足', () => assert.equal(DG.observation(norm(Array.from({ length: 10 }, (_, i) => row(i, { attemptId: 'a' + i % 3 }))), now, 'type').enough, false));
test('T31 10題3次5義達題型門檻', () => assert.equal(DG.observation(norm(Array.from({ length: 10 }, (_, i) => row(i, { senseId: 's' + i % 5, attemptId: 'a' + i % 3 }))), now, 'type').enough, true));
test('T32 Level篩選用官方級別非熟悉度', () => assert.equal(analysis([row(1)], [sense()], { selectedLevel: 3 }).report.n, 0));
test('T33 來源篩選不把Authored與Derived混算', () => assert.equal(analysis([row(1), row(2, { source: 'authored' })], [sense()], { source: 'authored' }).report.n, 1));
test('T34 期間切換不改30天診斷', () => assert.deepEqual(analysis([row(1), row(2), row(3)], [sense()], { days: 7 }).senses[0].obs, analysis([row(1), row(2), row(3)], [sense()], { days: 90 }).senses[0].obs));
test('T35 每組有效結果各一個統計單位', () => assert.equal(analysis([row(1, { type: 'matching', questionId: 'm', pair: 1 }), row(2, { type: 'matching', questionId: 'm', pair: 2 })]).report.n, 2));
test('T36 同sense同題重複pair不作獨立證據', () => assert.equal(obs([row(1, { type: 'matching', questionId: 'm', pair: 1 }), row(2, { type: 'matching', questionId: 'm', pair: 2 })]).questions, 1));
test('T50 優先到期、同級同訊號按風險及ID', () => { const x = analysis([], [sense({ senseId: 's2' }), sense({ senseId: 's1', due: true })]); assert.equal(DG.recommendations(x.senses)[0].senseId, 's1'); });
test('T51 未知題型留歷史但不診斷', () => { const x = analysis([row(1, { type: 'old' })]); assert.equal(x.byType.at(-1).type, 'unknown'); assert.equal(x.byType.at(-1).n, 1); assert.equal(x.senses[0].obs.n, 0); });
test('T52 無可靠attempt來源的歷史只計統計', () => { const x = analysis([row(1, { diagnosticEligible: false })]); assert.equal(x.report.n, 1); assert.equal(x.senses[0].obs.n, 0); });
test('T53 無作答日不生成假0點', () => assert.equal(analysis([row(1), row(3)]).trend.length, 2));
test('T54 非法outcome排除', () => assert.equal(analysis([row(1, { outcome: 'skip' })]).report.n, 0));
test('T55 過30日不納入證據但90日歷史保留', () => { const x = analysis([row(1, { at: now - 31 * D })], [sense()], { days: 90 }); assert.equal(x.report.n, 1); assert.equal(x.senses[0].obs.n, 0); });
test('T56 無可信來源排除', () => assert.equal(analysis([row(1, { trusted: false })]).report.n, 0));
test('T57 6題3次測驗提高證據分級', () => assert.equal(obs(Array.from({ length: 6 }, (_, i) => row(i, { attemptId: 'a' + i % 3 }))).confidence, 'higher'));
test('T59 0分母不呈現0%', () => assert.equal(analysis([row(1, { outcome: 'unanswered' })]).report.answeredAccuracy, null));
test('T60 分析不修改輸入資料', () => { const r = [row(1)], s = [sense()], snapshot = JSON.stringify([r, s]); analysis(r, s); assert.equal(JSON.stringify([r, s]), snapshot); });
