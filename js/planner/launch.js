/* ==========================================================================
   學習計畫：開始任務（Phase 6）
   依任務種類開啟對應的功能並帶入正確範圍（單字卡、智慧複習、自我測驗）。
   帶入方式：sessionStorage 一次性交接（60 秒內有效，只在本分頁），不會寫入任何學習紀錄；
   真正的完成量只會在學生於該功能中實際作答、評價後，由紀錄推算。
   ========================================================================== */
import * as E from './engine.js';
import * as H from './handoff.js';
import { taskLabel } from './model.js';
import { queueQuiz } from '../views/quiz.js';
import { toast } from '../ui.js';
import { peek as peekFc, tally as fcTally } from '../flashcards/session.js';
import { peek as peekRv, tally as rvTally } from '../srs/session.js';

const EMPTY_MSG = {
  review: '這個計畫範圍內目前沒有到期的複習。',
  new: '這個計畫範圍內的字義都已經完成這一輪了。',
  errors: '錯題本中沒有屬於這個計畫、今天還沒重新作答的字義。',
  quiz: '還沒有已學過的字義可以出題；先完成一些新字義吧。',
  original: '目前沒有可複習的原題字義（需要先學過，且今天還沒練習）。',
  polysemy: '目前沒有可練習的多義字（需要先學過，且今天還沒練習）。',
  fav: '目前沒有可複習的收藏字義（需要先學過，且今天還沒練習）。',
  final: '今天的考前重點都練習過了。',
};

function go(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}

/* 開始某個任務；回傳 false 表示沒有可練習的字義 */
export function launchTask(plan, key) {
  const st = E.statusOf(plan);
  const task = st.tasks.find(t => t.key === key);
  const ids = E.listFor(plan, key);
  if (!ids.length) { toast(EMPTY_MSG[key] || '目前沒有可練習的字義'); return false; }
  const spec = E.launchSpec(plan, key);
  /* 同一個任務還有沒做完的一輪：直接繼續，不重新建立 */
  if (spec.to === 'flashcards') {
    const fs = peekFc();
    if (fs && fs.status === 'active' && fs.origin && fs.origin.planId === plan.id && fs.origin.task === key && fcTally(fs).remaining > 0) { go('#/flashcards?resume=1'); return true; }
  }
  if (spec.to === 'review') {
    const rs = peekRv();
    if (rs && rs.status === 'active' && rs.planId === plan.id && rs.planTask === key && rvTally(rs).remaining > 0) { go('#/review?resume=1'); return true; }
  }
  const extra = task && task.remaining <= 0 ? '・額外練習' : '';
  const label = `${plan.name}・${taskLabel(key, plan.basis, true)}${extra}`.slice(0, 60);
  if (spec.to === 'quiz') {
    const size = spec.mode === 'plan' ? Math.max(1, Math.min(task && task.remaining > 0 ? task.remaining : 10, ids.length)) : ids.length;
    queueQuiz({ mode: spec.mode, senseIds: ids, size, label, planId: plan.id, task: key });
    return true;
  }
  H.put(spec.to, { ids, label, planId: plan.id, task: key, mode: spec.mode || null, unit: spec.unit || null, practiceNotDue: !!spec.practiceNotDue });
  go(spec.to === 'review' ? '#/review?start=plan' : '#/flashcards?from=plan');
  if (task && task.remaining <= 0) toast('今天的這項任務已經完成，這一輪是額外練習');
  return true;
}

/* 以指定字義開始練習（弱點推薦、考前重點清單） */
export function practiceIds(ids, how, label) {
  const list = ids.filter(Boolean).slice(0, 200);
  if (!list.length) { toast('這個清單目前沒有字義'); return false; }
  if (how === 'quiz') { queueQuiz({ mode: 'plan', senseIds: list, size: Math.min(20, list.length), label }); return true; }
  if (how === 'review') { H.put('review', { ids: list.slice(0, 100), label, practiceNotDue: true }); go('#/review?start=plan'); return true; }
  H.put('flashcards', { ids: list.slice(0, 100), label, mode: 'en-zh', unit: 'sense' });
  go('#/flashcards?from=plan');
  return true;
}
