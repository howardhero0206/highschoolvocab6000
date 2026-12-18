/* ==========================================================================
   Phase 5.5 驗證：複習負擔預估固定案例 (數字由案例設定手算，不讀程式結果當答案)
   - 休息日、每日複習上限、日末順延、考前重點 (與智慧複習分開)、預估時間
   - 圖表 (長條高度、滑鼠說明) 與表格顯示相同數字；新字義衍生的複習以 FSRS 範本 (每次 Good) ×1.25 估算
   沿用現行 FSRS 排程規則；預估只讀，不改任何字義排程。
   ========================================================================== */
import test from 'node:test';
import assert from 'node:assert/strict';
import { project, newReviewTemplate, LAPSE_FACTOR } from '../../js/planner/calc.js';
import { keyToIdx, planSpan, sanitizePlan } from '../../js/planner/model.js';
import { loadChart } from '../../js/views/planner-ui.js';

const S = keyToIdx('2026-12-21');
const key = i => new Date((i * 86400000)).toISOString().slice(0, 10);
const ONLY_REVIEW = { review: true, new: false, quiz: false, errors: false, original: false, polysemy: false, fav: false };
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const mkPlan = (o = {}) => sanitizePlan({
  id: 'PFIX0001', senseIds: [], dates: { start: key(S), end: key(S + 6), finalDays: 0, ...(o.dates || {}) },
  tasks: { ...ONLY_REVIEW, ...(o.tasks || {}) }, rebalance: o.rebalance || 'fixed',
  load: { minutes: 30, newPerDay: 10, reviewCap: 10, quizPerDay: 5, errorsPerDay: 3, focusPerDay: 5, finalPerDay: 20, weekdays: ALL_DAYS, restDays: [], pauses: [], ...(o.load || {}) },
});
const TIMES = { new: { sec: 20 }, review: { sec: 12 }, quiz: { sec: 15 }, errors: { sec: 20 }, focus: { sec: 12 }, final: { sec: 10 } };
const base = (plan, o = {}) => {
  const span = planSpan(plan);
  return { today: S, span, sched: new Map(), times: TIMES, remaining0: 0, newToday: 0, doneNewToday: 0, reviewDoneToday: 0, reviewTarget: 0,
    quizTarget: 0, errorsTarget: 0, focusTargets: 0, finalUncovered0: 0, finalDaysLeft: 0, learnTypes: ['study'], learnEnd: span.learnEnd, errAvail: 0, learnedCount: 0, ...o };
};
const pick = (days, f) => days.map(r => f.map(k => r[k]));

test('F1 休息日與每日上限：超過上限及休息日的到期複習在日末順延到下一個學習日', () => {
  const plan = mkPlan({ load: { reviewCap: 10, restDays: [key(S + 2)] } });
  const sched = new Map([[S, 3], [S + 1, 15], [S + 2, 3], [S + 3, 6], [S + 5, 2]]);
  /* 今天：已完成 1、可複習 3 (到期 3)，目標 4 */
  const pj = project(plan, base(plan, { sched, reviewTarget: 4, reviewDoneToday: 1 }));
  assert.deepEqual(pick(pj.days, ['type', 'reviews', 'backlog']), [
    ['study', 4, 0],        // 今天：剩餘 3 全部在目標內
    ['study', 10, 5],       // 15 → 上限 10，順延 5
    ['rest', 0, 8],         // 休息日：5＋3 全部順延
    ['study', 10, 4],       // 8＋6＝14 → 10，順延 4
    ['study', 4, 0],
    ['study', 2, 0],
    ['study', 0, 0],
  ]);
  /* 預估時間＝複習數 × 12 秒 */
  assert.deepEqual(pj.days.map(r => Math.round(r.minutes * 100) / 100), [0.8, 2, 0, 2, 0.8, 0.4, 0]);
  assert.equal(pj.backlogEnd, 0);
});

test('F2 沒有上限 (0)：當天到期全部列入，不產生順延；暫停日與休息日一樣順延', () => {
  const plan = mkPlan({ load: { reviewCap: 0, pauses: [{ from: key(S + 1), to: key(S + 2) }] } });
  const sched = new Map([[S + 1, 7], [S + 2, 5], [S + 3, 40]]);
  const pj = project(plan, base(plan, { sched }));
  assert.deepEqual(pick(pj.days.slice(0, 5), ['type', 'reviews', 'backlog']), [
    ['study', 0, 0], ['paused', 0, 7], ['paused', 0, 12], ['study', 52, 0], ['study', 0, 0],
  ]);
});

test('F3 考前重點：只在考前總複習日安排，受每日重點上限限制，與智慧複習分開計算', () => {
  /* 10 天，最後 3 天考前總複習 (S+7～S+9)，S+8 為休息日 → 只有 2 個考前學習日 */
  const plan = mkPlan({ dates: { end: key(S + 9), finalDays: 3 }, load: { reviewCap: 10, finalPerDay: 20, restDays: [key(S + 8)] } });
  const span = planSpan(plan);
  assert.deepEqual([span.finalStart, span.learnEnd], [S + 7, S + 6]);
  const sched = new Map([[S + 7, 4], [S + 9, 12]]);
  const pj = project(plan, base(plan, { sched, finalUncovered0: 50, finalDaysLeft: 2 }));
  const tail = pj.days.slice(7);
  /* S+7：剩 2 個考前學習日 → ceil(50/2)＝25 → 上限 20；S+9：剩 30、1 天 → 上限 20 */
  assert.deepEqual(pick(tail, ['type', 'reviews', 'final', 'backlog']), [['final', 4, 20, 0], ['rest', 0, 0, 0], ['final', 10, 20, 2]]);
  /* 預估時間＝複習 × 12 秒＋考前重點 × 10 秒 */
  assert.deepEqual(tail.map(r => Math.round(r.minutes * 100) / 100), [(4 * 12 + 20 * 10) / 60, 0, (10 * 12 + 20 * 10) / 60].map(x => Math.round(x * 100) / 100));
  assert.ok(pj.days.slice(0, 7).every(r => r.final === 0), '學習期不安排考前重點');
});

test('F4 預估時間包含測驗、錯題、新字義 (含當天短期複習步驟)；新字義衍生的複習依 FSRS 範本×1.25 加到之後的日子', () => {
  const plan = mkPlan({ tasks: { new: true, quiz: true, errors: true }, load: { reviewCap: 0, newPerDay: 10, quizPerDay: 5, errorsPerDay: 3, minutes: 60 } });
  const tmpl = newReviewTemplate();
  const pj = project(plan, base(plan, { remaining0: 25, newToday: 10, quizTarget: 5, errorsTarget: 3, errAvail: 4, learnedCount: 3 }));
  /* 新字義：10、10、5 (固定步調) */
  assert.deepEqual(pj.days.slice(0, 4).map(r => r.new), [10, 10, 5, 0]);
  assert.equal(pj.finishIdx, S + 2);
  /* 每天：測驗 5 × 15 秒、錯題 min(3, 4) × 20 秒、新字義 × (20＋12) 秒、複習 × 12 秒 */
  const extra = d => { let x = 0; [[S, 10], [S + 1, 10], [S + 2, 5]].forEach(([i, n]) => { const c = tmpl.get(d - i); if (d > i && c) x += c * n; }); return Math.round(x * LAPSE_FACTOR * 100) / 100; };
  pj.days.forEach((r, k) => {
    const d = S + k;
    const rv = k === 0 ? 0 : Math.round(extra(d));
    assert.equal(r.reviews, rv, `第 ${k} 天複習`);
    assert.equal(r.quiz, 5); assert.equal(r.errors, 3);
    assert.equal(Math.round(r.minutes * 1000) / 1000, Math.round((rv * 12 + 5 * 15 + 3 * 20 + r.new * 32) / 60 * 1000) / 1000, `第 ${k} 天時間`);
  });
});

/* 由圖表 HTML 取出每一欄的數字 (滑鼠說明、長條高度) 與表格列 */
function parseChart(html) {
  const cols = [...html.matchAll(/<div class="pl-col( off)?" title="([^"]*)">([\s\S]*?)<\/div>/g)].map(m => {
    const h = cls => { const x = m[3].match(new RegExp(`class="seg ${cls}" style="height:([0-9.]+)%"`)); return x ? Number(x[1]) : 0; };
    return { off: !!m[1], tip: m[2], rv: h('rv'), final: h('final'), nw: h('nw') };
  });
  const max = Number(html.match(/<span class="pl-chart-max">([0-9,]+)<\/span>/)[1].replace(/,/g, ''));
  const rows = [...html.matchAll(/<tr><th scope="row">[^<]*<\/th><td>([^<]*)<\/td>((?:<td class="num">[^<]*<\/td>){5})<\/tr>/g)]
    .map(m => [m[1], ...[...m[2].matchAll(/<td class="num">([^<]*)<\/td>/g)].map(x => x[1])]);
  return { cols, max, rows };
}

test('F5 圖表與表格同一份數字：長條高度、滑鼠說明、表格欄位 (新字義、智慧複習、考前重點、日末順延、預估時間)', () => {
  const plan = mkPlan({ dates: { end: key(S + 9), finalDays: 3 }, load: { reviewCap: 10, finalPerDay: 20, restDays: [key(S + 2), key(S + 8)] }, tasks: { new: true } });
  const sched = new Map([[S + 1, 15], [S + 2, 3], [S + 3, 6], [S + 7, 4], [S + 9, 12]]);
  const pj = project(plan, base(plan, { sched, remaining0: 12, newToday: 4, finalUncovered0: 50, finalDaysLeft: 2 }));
  const days = pj.days.slice(1);
  const { cols, max, rows } = parseChart(loadChart(days, { maxDays: 28 }));
  assert.equal(cols.length, days.length); assert.equal(rows.length, days.length);
  assert.equal(max, Math.max(5, ...days.map(r => r.reviews + r.new + r.final)));
  days.forEach((r, k) => {
    const c = cols[k], row = rows[k];
    const study = r.type === 'study' || r.type === 'final';
    assert.deepEqual(row.slice(1, 5).map(Number), [r.new, r.reviews, r.final, r.backlog], `表格第 ${k} 列`);
    assert.equal(row[5], study ? `${Math.round(r.minutes)} 分` : '—');
    /* 長條高度 × 最大值 / 100 ＝ 表格數字 */
    [['rv', r.reviews], ['final', r.final], ['nw', r.new]].forEach(([f, v]) => assert.ok(Math.abs(c[f] * max / 100 - v) < 0.01, `第 ${k} 欄 ${f}`));
    assert.equal(c.off, !study);
    assert.match(c.tip, new RegExp(`預估順延 ${r.backlog}$`));
    if (study) assert.ok(c.tip.includes(`複習約 ${r.reviews}、新字義 ${r.new}、考前重點 ${r.final}、約 ${Math.round(r.minutes)} 分鐘`), c.tip);
  });
  /* 固定案例的關鍵列：休息日順延、上限、考前重點 */
  assert.deepEqual(rows[0].slice(0, 5), ['學習日', '8', '10', '0', '5']);    // 固定步調：剩 8 個新字義排在明天；15 個到期，上限 10，順延 5
  assert.deepEqual(rows[1].slice(0, 5), ['休息日', '0', '0', '0', '13']);   // 休息日：順延 5＋到期 3＋今天 4 個新字義第 2 天的複習 (4 × 1.25＝5)
  assert.deepEqual(rows[6].slice(0, 4), ['考前總複習', '0', '4', '20']);
});

test('F6 考前總複習尚未開始：預估的考前重點＝目前重點字義＋開始前預估新學的字義 (今天已學的不重複)，平均分到考前學習日', () => {
  /* 10 天，最後 3 天考前總複習 (S+7～S+9)；目前重點字義 20 個；每天新學 4 個 (固定步調)，共 12 個在考前學完 */
  const plan = mkPlan({ dates: { end: key(S + 9), finalDays: 3 }, tasks: { new: true }, load: { reviewCap: 0, newPerDay: 4, finalPerDay: 20 } });
  const o = { remaining0: 12, newToday: 4, finalUncovered0: 20, finalPending: true };
  const pj = project(plan, base(plan, o));
  assert.deepEqual(pj.days.map(r => r.new), [4, 4, 4, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(pj.days.slice(7).map(r => r.final), [11, 11, 10]);   // 32 個：ceil(32/3)＝11、ceil(21/2)＝11、10
  /* 今天已學完 4 個 (已在目前 20 個重點字義內)：只再加之後的 8 個 → 28：ceil(28/3)＝10、9、9 */
  const pj2 = project(plan, base(plan, { ...o, doneNewToday: 4 }));
  assert.deepEqual(pj2.days.slice(7).map(r => r.final), [10, 9, 9]);
  /* 考前期間也學新字義 (finalAllowNew)：重點字義本來就含未學字義，不再加 */
  const plan3 = sanitizePlan({ ...plan, finalAllowNew: true });
  assert.deepEqual(project(plan3, base(plan3, o)).days.slice(7).map(r => r.final), [7, 7, 6]);
  /* 修正前 (沒有 finalPending)：考前總複習開始前，預估的考前重點一律為 0 */
  assert.deepEqual(project(plan, base(plan, { ...o, finalUncovered0: 0, finalPending: false })).days.slice(7).map(r => r.final), [0, 0, 0]);
});
