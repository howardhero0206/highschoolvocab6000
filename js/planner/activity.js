/* ==========================================================================
   學習計畫：學習活動索引（Phase 6）— 純計算，不讀寫儲存空間，可在 Node 中測試
   學習計畫「不另外記錄」學生做了什麼；一律從既有的權威紀錄即時推算，因此：
     - 不會重複計算（同一筆紀錄只有一個穩定 ID：reviewLogs.logId、quizResults.resultId）；
     - 單字卡或智慧複習「復原」刪除紀錄後，計畫進度也同步扣回；
     - 備份合併後依同樣的 ID 去重，不會累加。
   來源：
     1. reviewLogs（Phase 3 單字卡 source:'flashcards'、Phase 4 智慧複習 source:'srs'）
     2. quizResults（Phase 5 自我測驗，每題、每個字義一筆）
     3. senseStates（熟悉度；在字庫手動標記熟悉度時會更新 firstStudiedAt／lastStudiedAt）
   單純開啟頁面、翻卡、瀏覽答案、跳過都不會產生上述紀錄，因此不會增加任何完成量。
   ========================================================================== */
import { dayIndex } from '../srs/time.js';

/* 單筆活動最多計入 2 分鐘：超過視為離開或未操作（含切到背景的時間），不列入有效學習時間 */
export const TIME_CAP_MS = 120000;
export const capMs = ms => (Number.isFinite(ms) && ms > 0 ? Math.min(ms, TIME_CAP_MS) : 0);

function lowerBound(arr, t) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; } return lo; }
/* 排序好的時間陣列中，第一個 ≥ t 的值 */
export function firstAtOrAfter(arr, t) { const i = lowerBound(arr, t); return i < arr.length ? arr[i] : null; }

/*
  建立索引。
  logs：reviewLogs（已 cleanLog）；results：quizResults（已 cleanResult）；senseRecs：store.allSenseRecs()
  回傳 {
    sense: Map<senseId, { first, practice:[at], quiz:[at], firstWrong, level, firstStudiedAt, lastStudiedAt, lastAct }>,
    days: Map<dayIndex, { fc:[{sid,at,ms}], srs:[{sid,at,ms,practice,queue}], quiz:[{sid,at,ms,outcome,retest,id}] }>,
    marks: Map<dayIndex, Set<senseId>>（當天在字庫等處標記過熟悉度的字義）,
  }
  first：第一次「完成一輪學習」的時間（單字卡任一正式評價、智慧複習正式評價、在字庫標記熟悉度），沒有則 null
*/
export function buildActivity({ logs = [], results = [], senseRecs = [] } = {}) {
  const sense = new Map();
  const days = new Map();
  const marks = new Map(); // dayIndex → Set<senseId>（在字庫等處標記熟悉度的日子：firstStudiedAt／lastStudiedAt）
  const S = sid => {
    let r = sense.get(sid);
    if (!r) { r = { first: null, practice: [], quiz: [], firstWrong: null, level: 0, firstStudiedAt: null, lastStudiedAt: null, lastAct: null }; sense.set(sid, r); }
    return r;
  };
  const D = d => { let x = days.get(d); if (!x) { x = { fc: [], srs: [], quiz: [] }; days.set(d, x); } return x; };
  const seenLog = new Set();
  logs.forEach(l => {
    if (!l || !l.senseId || !Number.isFinite(l.at) || seenLog.has(l.logId)) return;
    seenLog.add(l.logId);
    const r = S(l.senseId);
    const d = dayIndex(l.at);
    if (l.source === 'srs') {
      if (!l.practice && (r.first == null || l.at < r.first)) r.first = l.at;
      r.practice.push(l.at);
      D(d).srs.push({ sid: l.senseId, at: l.at, ms: capMs(l.elapsedMs), practice: !!l.practice, queue: l.queue || 'new' });
    } else {
      if (r.first == null || l.at < r.first) r.first = l.at;
      r.practice.push(l.at);
      D(d).fc.push({ sid: l.senseId, at: l.at, ms: capMs(l.elapsedMs), rating: l.rating });
    }
    if (r.lastAct == null || l.at > r.lastAct) r.lastAct = l.at;
  });
  const seenRes = new Set();
  results.forEach(q => {
    if (!q || !q.senseId || !Number.isFinite(q.at) || seenRes.has(q.resultId)) return;
    seenRes.add(q.resultId);
    const r = S(q.senseId);
    r.quiz.push(q.at);
    if (q.outcome !== 'correct' && (r.firstWrong == null || q.at < r.firstWrong)) r.firstWrong = q.at;
    if (r.lastAct == null || q.at > r.lastAct) r.lastAct = q.at;
    D(dayIndex(q.at)).quiz.push({ sid: q.senseId, at: q.at, ms: capMs(q.elapsedMs), outcome: q.outcome, retest: q.quizMode === 'retest', id: q.resultId });
  });
  senseRecs.forEach(rec => {
    if (!rec || !rec.id) return;
    const r = S(rec.id);
    r.level = rec.level || 0;
    r.firstStudiedAt = rec.firstStudiedAt || null;
    r.lastStudiedAt = rec.lastStudiedAt || null;
    if (r.level > 0) {
      [rec.firstStudiedAt, rec.lastStudiedAt].forEach(t => { if (t) { const d = dayIndex(t); let m = marks.get(d); if (!m) { m = new Set(); marks.set(d, m); } m.add(rec.id); } });
      // 有熟悉度但沒有時間（例如由很舊的備份匯入）：視為很早以前就完成過一輪
      const t = rec.firstStudiedAt || 1;
      if (r.first == null || t < r.first) r.first = t;
      if (rec.lastStudiedAt && (r.lastAct == null || rec.lastStudiedAt > r.lastAct)) r.lastAct = rec.lastStudiedAt;
    }
  });
  sense.forEach(r => { r.practice.sort((a, b) => a - b); r.quiz.sort((a, b) => a - b); });
  return { sense, days, marks };
}

export function levelOf(act, sid) { const r = act.sense.get(sid); return r ? r.level : 0; }

/*
  計畫內「完成一輪」的時間：
  - basis 'ever'（新字義型目標）：第一次完成一輪學習的時間（不限於計畫期間）。
  - basis 'plan'（加強型目標）：計畫開始後第一次的練習（單字卡、智慧複習含加練、在字庫重新標記熟悉度；
    includeQuiz 為 true 時另含測驗作答，例如「加強個人錯題」）。
*/
export function roundAt(act, sid, basis, startTs, includeQuiz = false) {
  const r = act.sense.get(sid);
  if (!r) return null;
  if (basis !== 'plan') return r.first;
  let best = firstAtOrAfter(r.practice, startTs);
  if (includeQuiz) { const q = firstAtOrAfter(r.quiz, startTs); if (q != null && (best == null || q < best)) best = q; }
  if (r.lastStudiedAt && r.lastStudiedAt >= startTs && r.level > 0 && (best == null || r.lastStudiedAt < best)) best = r.lastStudiedAt;
  return best;
}
/* 曾經接觸：任何正式學習或測驗紀錄（不含單純瀏覽） */
export function touchedAt(act, sid) {
  const r = act.sense.get(sid);
  if (!r) return null;
  const q = r.quiz.length ? r.quiz[0] : null;
  if (r.first == null) return q;
  return q == null ? r.first : Math.min(r.first, q);
}
