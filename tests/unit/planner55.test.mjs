import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedErrors, computeStatus, estimateTimes, project } from '../../js/planner/calc.js';
import { buildActivity } from '../../js/planner/activity.js';
import { nextTask } from '../../js/planner/engine.js';
import { keyToIdx, planSpan, sanitizePlan } from '../../js/planner/model.js';
import { RULE } from '../../js/srs/model.js';
import { dayStartOfIndex, MINUTE } from '../../js/srs/time.js';
import { loadChart } from '../../js/views/planner-ui.js';

const start = '2026-12-18';
const today = keyToIdx(start);
const senseId = 'CEEC108-L1-0001-S001';
const plan = sanitizePlan({
  id: 'PTEST001',
  senseIds: [senseId],
  dates: { start, end: '2026-12-21' },
  load: { weekdays: [0, 1, 2, 3, 4, 5, 6], restDays: [start], reviewCap: 10 },
  tasks: { new: false, quiz: false, errors: false }
});

test('confirmed plan errors retain diagnostic order and require an eligible sense and sufficient evidence', () => {
  const diagnosis = (senseId, index, props = {}) => ({
    senseId, index, action: 'inspect_errors', obs: { enough: true }, signals: ['Q', 'S'], ...props
  });
  const candidates = ['second', 'first', 'lowEvidence', 'due'];
  const senses = [
    diagnosis('outside', 99), diagnosis('second', 68), diagnosis('first', 82),
    diagnosis('lowEvidence', 99, { obs: { enough: false } }),
    diagnosis('due', 99, { action: 'review_due' })
  ];
  assert.deepEqual(confirmedErrors(candidates, senses), ['first', 'second']);
  assert.deepEqual(confirmedErrors(candidates, []), []);
  assert.deepEqual(candidates, ['second', 'first', 'lowEvidence', 'due']);
});

test('review, fixed plans and unready diagnosis preserve their existing recommendation', () => {
  const tasks = [{ key: 'review', remaining: 1 }, { key: 'new', remaining: 2 }, { key: 'errors', remaining: 3 }];
  const st = { tasks, plan, type: 'study' };
  assert.equal(nextTask(st).key, 'review');
  const remaining = tasks.slice(1);
  assert.equal(nextTask({ ...st, tasks: remaining, plan: { ...plan, rebalance: 'fixed' } }).key, 'new');
  assert.equal(nextTask({ ...st, tasks: remaining, type: 'final' }).key, 'new');
  const sc = { ids: [senseId], act: { days: new Map() } };
  const ctx = { activeErrors: new Set([senseId]) };
  assert.equal(nextTask({ ...st, tasks: remaining, sc, ctx, today, now: dayStartOfIndex(today) }).key, 'new');
});

test('a scheduled learning step can change the available review count within the same minute', () => {
  const now = dayStartOfIndex(today) + 9 * 60 * MINUTE;
  const nextReviewAt = now + 10_000;
  const due = nextReviewAt + RULE.learnAheadMin * MINUTE;
  const state = { status: 'learning', due, mem: { due } };
  const ctx = {
    data: { senseById: new Map([[senseId, { _: { entryId: 'a' } }]]), byId: new Map() },
    act: buildActivity(), times: estimateTimes(buildActivity()), getState: () => state,
    fav: () => false, level: () => 0, schedCache: new Map([[today, 1]])
  };
  const study = { ...plan, load: { ...plan.load, restDays: [] } };
  const before = computeStatus(study, { ...ctx, now });
  assert.equal(before.review.availNow, 0);
  assert.equal(before.nextReviewAt, nextReviewAt);
  assert.equal(computeStatus(study, { ...ctx, now: nextReviewAt }).review.availNow, 1);
});

test('a rest day carries reviews forward and the plan displays remaining work separately', () => {
  const span = planSpan(plan);
  const projection = project(plan, {
    today, span, sched: new Map([[today, 4], [today + 1, 12]]), times: { review: { sec: 12 } },
    remaining0: 0, newToday: 0, doneNewToday: 0, reviewTarget: 0, reviewDoneToday: 0,
    focusTargets: 0, finalUncovered0: 0, learnTypes: ['study'], learnEnd: span.e
  });
  const [rest, next] = projection.days;
  assert.deepEqual([rest.reviews, rest.backlog, rest.minutes], [0, 4, 0]);
  assert.deepEqual([next.reviews, next.backlog, next.minutes], [10, 6, 2]);
  const chart = loadChart([rest, next]);
  assert.match(chart, /日末順延/);
  assert.match(chart, /預估順延 4/);
  assert.match(chart, /預估順延 6/);
  assert.match(chart, /<td class="num">10<\/td><td class="num">0<\/td><td class="num">6<\/td><td class="num">2 分/);
});
