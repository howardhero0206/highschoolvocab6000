/* ==========================================================================
   Phase 5.3A 對帳 (純計算，不讀寫儲存空間，可在 Node 中測試)
   把新統計層 (adapter53＋stats53) 與既有正式計算逐項比對，證明新層沒有改變既有數字的意義：
     - 既有學習分析「測驗表現」(metrics.quizAnalysis，全部紀錄、全部範圍)
     - 既有錯題本逐字義統計 (notebook.bySense；答錯含未答)
     - 既有每日統計 (notebook.dailyStats)
     - 正式試卷成績 (attempt.score.points；配對每組 0.25)
   差異只允許來自 adapter 明確排除的紀錄 (時間晚於分析時間、所屬測驗為放棄、同 ID 內容衝突)，
   每一項都列出預期值、實際值及排除筆數。回傳 { pass, checks:[{ key, pass, expected, actual, noteZh }] }。
   ========================================================================== */
import { dayIndex, dayKeyOfIndex } from '../srs/time.js';
import { unitsOfQuestion } from './adapter53.js';

export const RECONCILE_VERSION = '5.3A-2';
const eq = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 : JSON.stringify(a) === JSON.stringify(b));

/*
  adapted：adapt() 結果；agg：aggregate({ days:'all', level:'all', source:'all' }) 結果
  existing：{ quizAll (metrics.quizAnalysis 全部範圍)、nbStats (notebook.bySense(results))、daily (notebook.dailyStats(results, attempts)) }
  attempts：測驗紀錄；inCatalog(sid)：字義是否在目前字庫；today：分析日的臺灣日序號
*/
export function reconcile({ adapted, agg, existing = {}, attempts = [], inCatalog, today }) {
  const checks = [];
  const add = (key, expected, actual, noteZh) => checks.push({ key, pass: eq(expected, actual), expected, actual, noteZh });
  const qa = adapted.quality;
  const ex = adapted.excluded || [];

  /* 1. 品質計數守恆 */
  add('quality-conservation', qa.raw, qa.invalid + qa.duplicate + qa.conflict + qa.conflictIds + qa.future + qa.abandoned + qa.kept,
    '原始筆數＝不合法＋重複＋衝突＋衝突 ID＋未來時間＋放棄測驗＋保留');

  /* 2. 加總一致 */
  const sum = (list, k = 'n') => list.reduce((s, x) => s + x[k], 0);
  add('history=current+notInCatalog', agg.history.n, agg.current.n + agg.notInCatalog.n, '全部有效歷史＝目前有效教材＋不在目前字庫');
  if (agg.notInCatalogBy) add('notInCatalog=retired+unknown', agg.notInCatalog.n, agg.notInCatalogBy.retired.n + agg.notInCatalogBy.unknown.n, '不在目前字庫＝停用字義＋未知映射 (D-6)');
  add('sum-byType', agg.current.n, sum(agg.byType), '13 題型＋未知題型加總＝目前有效教材');
  add('sum-byLevel', agg.current.n, sum(agg.byLevel), 'Level 1～6 加總＝目前有效教材');
  add('sum-byEntry', agg.current.n, sum(agg.byEntry), '詞條加總＝目前有效教材');
  add('sum-bySense', agg.current.n, sum(agg.bySense), '字義加總＝目前有效教材');
  add('sum-bySource', agg.history.n, sum(Object.values(agg.bySource)), '來源 (Authored／Derived／其他) 加總＝全部有效歷史');
  add('sum-byDay', agg.current.n, sum(agg.byDay), '每日加總＝目前有效教材 (只列有作答的日子)');
  add('no-zero-days', 0, agg.byDay.filter(d => d.n === 0).length + agg.historyByDay.filter(d => d.n === 0).length, '每日統計不產生 0 筆的日子');

  /* 既有計算看得到、但 adapter 排除的結果 (只計臺灣日期不晚於分析日的紀錄，與既有「全部紀錄」範圍相同) */
  const exIn = ex.filter(x => inCatalog(x.senseId) && dayIndex(x.at) <= today);
  const exC = list => ({ n: list.length, c: list.filter(x => x.outcome === 'correct').length, u: list.filter(x => x.outcome === 'unanswered').length });

  /* 3. 既有「測驗表現」(全部紀錄、全部範圍) */
  if (existing.quizAll) {
    const e = existing.quizAll.all, xc = exC(exIn);
    add('quizAnalysis.n', e.n, agg.current.n + xc.n, `既有作答結果筆數＝新統計＋排除 ${xc.n} 筆`);
    add('quizAnalysis.correct', e.correct, agg.current.c + xc.c, '既有答對筆數');
    add('quizAnalysis.unanswered', e.unanswered, agg.current.u + xc.u, '既有未答筆數');
    add('quizAnalysis.wrong', e.wrong, agg.current.w + (xc.n - xc.c - xc.u), '既有答錯筆數 (不含未答)');
    add('quizAnalysis.accuracy', e.accuracy, agg.current.n + xc.n ? (agg.current.c + xc.c) / (agg.current.n + xc.n) : null, '既有正確率 (答對÷作答結果，未答在分母)＝新「單位正確率」(含排除筆數時加回)');
    /* 題數：既有以 attemptId＋題號計 (配對 4 組＝1 題)；舊紀錄沒有題號時既有視為第 0 題，新統計視為各自一題 */
    const cur = adapted.rows.filter(r => inCatalog(r.senseId));
    const noIdx = cur.filter(r => r.qIndex == null).length;
    const qk = r => r.attemptId + '#' + (r.qIndex == null ? 0 : r.qIndex);     // 既有規則：沒有題號視為第 0 題
    const qKeys = new Set([...cur.map(qk), ...exIn.map(qk)]);
    add('quizAnalysis.questions', existing.quizAll.questions, qKeys.size, `題數 (attemptId＋題號去重；配對 4 組＝1 題；含排除 ${exIn.length} 筆)`);
    if (noIdx) checks.push({ key: 'questions.legacyNoIndex', pass: true, expected: null, actual: noIdx, noteZh: `${noIdx} 筆舊紀錄沒有題號：既有計算併為第 0 題，新統計每筆各算一題 (只列出)` });
    else add('questions.current', new Set(cur.map(qk)).size, agg.current.questions, '新統計題數與相同規則重算一致');
    /* 各題型：既有以原始 type 字串分組 (缺值為 other)，新統計把 13 種以外的值合併為 unknown */
    const known = new Set(agg.byType.map(x => x.type).filter(t => t !== 'unknown'));
    const expT = new Map();
    existing.quizAll.by.type.forEach((v, k) => { const t = known.has(k) ? k : 'unknown'; expT.set(t, (expT.get(t) || 0) + v.n); });
    const actT = new Map();
    agg.byType.forEach(x => { if (x.n) actT.set(x.type, x.n); });
    exIn.forEach(x => actT.set(x.type, (actT.get(x.type) || 0) + 1));
    const keys = [...new Set([...expT.keys(), ...actT.keys()])].sort();
    const typeDiff = keys.filter(k => (expT.get(k) || 0) !== (actT.get(k) || 0)).map(k => [k, expT.get(k) || 0, actT.get(k) || 0]);
    checks.push({ key: 'quizAnalysis.byType', pass: !typeDiff.length, expected: keys.map(k => [k, expT.get(k) || 0]), actual: keys.map(k => [k, actT.get(k) || 0]), noteZh: typeDiff.length ? `不一致：${JSON.stringify(typeDiff)}` : '各題型作答結果筆數相同 (含排除筆數)' });
  }

  /* 4. 既有錯題本逐字義統計 (目前字庫中的字義；既有計算不分日期，排除筆數全部加回) */
  if (existing.nbStats) {
    const mine = new Map(agg.bySense.map(x => [x.senseId, x]));
    const exBy = new Map();
    ex.filter(x => inCatalog(x.senseId)).forEach(x => { const a = exBy.get(x.senseId) || []; a.push(x); exBy.set(x.senseId, a); });
    let bad = 0, n = 0;
    const samples = [];
    existing.nbStats.forEach((m, sid) => {
      if (!inCatalog(sid)) return;
      n++;
      const s = mine.get(sid) || { n: 0, c: 0, w: 0, u: 0 };
      const xc = exC(exBy.get(sid) || []);
      const okRow = m.total === s.n + xc.n && m.correct === s.c + xc.c && m.unanswered === s.u + xc.u && m.wrong === s.w + s.u + (xc.n - xc.c);
      if (!okRow) { bad++; if (samples.length < 5) samples.push({ sid, existing: [m.total, m.correct, m.wrong, m.unanswered], next: [s.n, s.c, s.w, s.u] }); }
    });
    checks.push({ key: 'notebook.bySense', pass: bad === 0, expected: n, actual: n - bad, noteZh: bad ? `不一致 ${bad} 個字義：${JSON.stringify(samples)}` : `${n} 個字義的作答、答對、答錯 (含未答)、未答筆數相同` });
  }

  /* 5. 既有每日統計 (全部作答結果，不分字庫、不分日期；晚於分析日的日子由「未來時間」排除筆數補足) */
  if (existing.daily) {
    const mine = new Map(agg.historyByDay.map(x => [x.dayIndex, x]));
    const exD = new Map();
    ex.forEach(x => { const d = dayIndex(x.at); const a = exD.get(d) || []; a.push(x); exD.set(d, a); });
    let bad = 0, n = 0;
    const samples = [];
    existing.daily.forEach((x, d) => {
      if (!x.questions) return;
      n++;
      const s = mine.get(d) || { n: 0, c: 0 };
      const xc = exC(exD.get(d) || []);
      if (x.questions !== s.n + xc.n || x.correct !== s.c + xc.c) { bad++; if (samples.length < 5) samples.push({ day: dayKeyOfIndex(d), existing: [x.questions, x.correct], next: [s.n, s.c] }); }
    });
    checks.push({ key: 'notebook.dailyStats', pass: bad === 0, expected: n, actual: n - bad, noteZh: bad ? `不一致 ${bad} 天：${JSON.stringify(samples)}` : `${n} 個有作答的日子筆數及答對數相同 (臺灣日期)` });
  }

  /* 6. 正式試卷成績：完整保留結果列的測驗，結果列得分加總＝attempt.score.points (配對每組 0.25) */
  {
    const per = new Map();
    adapted.rows.forEach(r => { const x = per.get(r.attemptId) || { n: 0, p: 0 }; x.n++; x.p += r.points; per.set(r.attemptId, x); });
    let checked = 0, bad = 0, skipped = 0;
    const samples = [];
    (attempts || []).forEach(a => {
      if (!a || a.status !== 'submitted' || !a.score || !Array.isArray(a.questions)) return;
      const x = per.get(a.attemptId);
      const units = a.questions.reduce((s, q) => s + unitsOfQuestion(q), 0);
      if (!x || x.n !== units) { skipped++; return; }
      checked++;
      if (Math.abs(Math.round(x.p * 100) / 100 - Number(a.score.points)) > 0.006) { bad++; if (samples.length < 5) samples.push({ attemptId: a.attemptId, recorded: a.score.points, rows: Math.round(x.p * 100) / 100 }); }
    });
    checks.push({ key: 'formal-score', pass: bad === 0, expected: checked, actual: checked - bad, noteZh: bad ? `不一致 ${bad} 份：${JSON.stringify(samples)}` : `${checked} 份測驗的結果列得分＝正式成績 (略過結果列不完整的 ${skipped} 份)` });
  }

  return { version: RECONCILE_VERSION, pass: checks.every(c => c.pass), checks, excluded: { total: ex.length, inExistingScope: exIn.length, byReason: ex.reduce((m, x) => { m[x.reason] = (m[x.reason] || 0) + 1; return m; }, {}) } };
}
