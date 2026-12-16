/* ==========================================================================
   Phase 5.4A (D54-3)：依字義重新組卷的錯題重測及既有弱點重測，優先使用「最近答錯且目前仍合法」的原題號
   - 「答錯」沿用錯題本定義：答錯及正式交卷但未作答 (notebook.bySense 的 wrongResults)。
   - 只採用同時符合下列條件的結果 (由新到舊、同題號只列一次)：
       所屬測驗 status＝submitted (未交卷草稿、放棄的測驗不採用)；題號不在該測驗的 voided；不是配對題；
       題號與該測驗的題目快照一致 (有 qIndex 時比對同一位置)。
   - 只產生「偏好題號」清單交給組題器 (buildQuiz plan.preferQuestion)：是否仍是候選、是否合法由組題器判定，
     不合法時依一般候選規則 (D54-1)。
   - 唯讀純函式：不改錯題本清單、重測資格、Phase 5.3 診斷證據、FSRS 或任何紀錄；不讀寫任何儲存空間。
   - 既有 preferType／activeErrorSet 不在此修改 (其資料不比對測驗狀態屬既有行為)。
   ========================================================================== */

/* 單筆結果是否可作為偏好題號。getAttempt：attemptId → 測驗紀錄 (qstore.getAttempt) */
export function preferEligible(r, getAttempt) {
  if (!r || (r.outcome !== 'wrong' && r.outcome !== 'unanswered')) return false;
  const qid = r.questionId;
  if (typeof qid !== 'string' || !qid || r.type === 'matching' || qid.startsWith('matching:')) return false;
  const a = typeof getAttempt === 'function' ? getAttempt(r.attemptId) : null;
  if (!a || a.status !== 'submitted' || !Array.isArray(a.questions)) return false;
  if (Array.isArray(a.voided) && a.voided.some(v => v && v.questionId === qid)) return false;
  const q = Number.isInteger(r.qIndex) ? a.questions[r.qIndex] : a.questions.find(x => x && x.questionId === qid);
  if (!q || q.questionId !== qid || (q.type || q.questionType) === 'matching') return false;
  if (q.senseId && r.senseId && q.senseId !== r.senseId) return false;
  return true;
}

/* 字義 → 偏好題號 (由新到舊)。stats：notebook.bySense 的結果；只回傳至少有一個符合條件題號的字義 */
export function preferQuestionMap(senseIds, stats, getAttempt) {
  const out = new Map();
  if (!stats || typeof stats.get !== 'function') return out;
  for (const sid of senseIds || []) {
    const m = stats.get(sid);
    if (!m || !Array.isArray(m.wrongResults) || !m.wrongResults.length) continue;
    const list = [];
    const rs = m.wrongResults.map((r, i) => [r, i]).sort((x, y) => (y[0].at || 0) - (x[0].at || 0) || y[1] - x[1]);
    for (const [r] of rs) {
      if (!preferEligible(r, getAttempt)) continue;
      if (!list.includes(r.questionId)) list.push(r.questionId);
    }
    if (list.length) out.set(sid, list);
  }
  return out;
}

/* 測驗交接 (queueQuiz) 是否屬於既有重測／弱點來源 (Decision Register §2.3)：只讀既有欄位 mode／from／task。
   'D54-3'＝建立偏好題號；'D54-1'＝一般候選規則。錯題本重測、單字本錯題加強 (mode retest，沒有 task)、
   學習計畫任務 errors、弱點測驗 (mode weakness，含學習分析 from analytics) 為 D54-3；
   學習計畫任務 new (計畫主要方式為測驗時以 retest 模式交接，但不是錯題重測)、所有 mode plan 交接為 D54-1。 */
export function handoffRule(h) {
  if (!h || typeof h !== 'object') return 'D54-1';
  if (h.mode === 'weakness') return 'D54-3';
  if (h.mode === 'retest') return h.task == null || h.task === 'errors' ? 'D54-3' : 'D54-1';
  return 'D54-1';
}
