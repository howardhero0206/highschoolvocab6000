/* ==========================================================================
   學習分析：全站摘要（Phase 7）— 首頁卡片與分析頁「學習建議」共用
   不套用任何篩選，依全部字義與全部紀錄計算；結果依資料版本快取（engine.memoize）。
   ========================================================================== */
import * as E from './engine.js';
import * as M from './metrics.js';
import * as srs from '../srs/engine.js';
import * as qstore from '../quiz/qstore.js';
import * as planner from '../planner/engine.js';
import * as P from '../planner/pstore.js';
import { diagnose } from './diagnose.js';
import { advise } from './advice.js';
import { HIGH_FREQ_YEARS } from './facts.js';
import { dayIndex, DAY } from '../srs/time.js';
import { TYPE_BY_KEY } from '../quiz/types.js';

const typeLabel = t => (TYPE_BY_KEY[t] ? TYPE_BY_KEY[t].label : t);
/* 「待加強」：有作答或複習證據的弱點（最近反覆答錯、熟悉度與測驗不一致、曾熟練又遺忘、多義字弱勢字義），不含尚未學習 */
export const WEAK_KEYS = Object.freeze(['recentWrong', 'mismatch', 'relapse', 'polyWeak']);

export function globalDiag(now = Date.now()) {
  return E.memoize('g:diag', () => diagnose({ dims: E.getDims(), level: E.level, facts: E.facts(), scope: E.scope({}), now, notes: qstore.getNotes(), state: sid => srs.getState(sid), typeLabel }));
}
export function globalState() { return E.memoize('g:state', () => M.stateSummary(E.getDims(), E.level, E.scope({}))); }
export function globalSrs(now = Date.now()) {
  const t = dayIndex(now);
  return E.memoize('g:srs', () => M.srsAnalysis(srs.allStates(), E.facts(), { from: t, to: t, startTs: 0, endTs: 0 }, E.scope({}), now, { logs: srs.getLogs() }));
}
export function weakSenseIds(now = Date.now()) {
  return E.memoize('g:weak', () => [...new Set(globalDiag(now).filter(d => WEAK_KEYS.includes(d.key)).flatMap(d => d.sids))]);
}
export function globalAdvice(now = Date.now()) {
  return E.memoize('g:advice', () => {
    const f = E.facts();
    const dims = E.getDims();
    const S = globalState();
    const sv = globalSrs(now);
    const dg = globalDiag(now);
    const since = now - 7 * DAY;
    const polyWrong = f.quiz.filter(ev => ev.at >= since && !ev.correct && (ev.type === 'polysemy' || ev.type === 'rare-sense' || ev.autoReason === 'polysemy')).length;
    const pp = P.primaryPlan();
    let plan = null;
    if (pp && pp.status === 'active') { try { const st = planner.statusOf(pp, now); plan = { name: pp.name, warnings: st.warnings || [] }; } catch (e) { plan = null; } }
    const today = dayIndex(now);
    let hfU = 0;
    dims.list.forEach(d => { if (d.years >= HIGH_FREQ_YEARS && !E.level(d.sid)) hfU++; });
    return advise({
      events: f.fc.length + f.srs.length + f.quiz.length, learnedSenses: S.learnedSenses,
      dueToday: sv.dueToday, overdue: sv.overdue, daysSinceLast: f.lastDay == null ? null : today - f.lastDay, studiedToday: f.lastDay === today,
      polyWrongRecent: polyWrong, leech: sv.leeches.length, mismatch: (dg.find(d => d.key === 'mismatch') || { count: 0 }).count,
      kind: { original: { learned: S.kind.original.learned, mastered: S.kind.original.mastered }, extended: { learned: S.kind.extended.learned, mastered: S.kind.extended.mastered } },
      plan, highfreqUnlearned: hfU,
    });
  });
}
