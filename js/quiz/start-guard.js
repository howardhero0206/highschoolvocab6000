/* ==========================================================================
   Phase 5.4C Final Hardening (ChatGPT fe0299c 獨立複驗 F54C-01～03)：開始新測驗前的最後同步邊界
   - 只做比對 (純函式)：不讀寫任何儲存、不組卷、不改草稿；呼叫端 (views/quiz.js) 在所有 await 之後、
     同一個同步區段內呼叫本模組，通過後立即 begin (中間沒有 await，不會有其他事件插入)。
   - 舊的未完成測驗 (草稿單槽)：學生同意放棄的是「看到對話框當下」那一份 (編號、revision、擁有分頁)。
     開始前若槽內已是另一份、同一份但 revision／擁有者改變、或正由其他分頁作答中 → 不開始，原內容保留 (F54C-02)。
     沒有同意卻出現了草稿 (例如其他分頁剛開始) → 不覆蓋。槽內已經沒有草稿 → 沒有東西會被覆蓋，可以開始。
   - 指定題型 (H-2 exactTypes)：學生確認的每個題型都必須在「已確認的字義範圍」內仍可出題 (正式 availability／typesFor：
     題型政策、本機審查決定、語音、已載入的題庫)；字義範圍不得縮小；試卷只能有確認的題型與字義。
     任何一型失效就停止並請學生重新確認，不以其他仍可出題的題型補足 (F54C-01)；所有題型仍可出題但題數不足＝真正的短卷。
   - 不改變草稿格式、計分、題庫、授權或組卷器 (只決定「開始或不開始」)。
   ========================================================================== */

/* 學生在「放棄未完成的測驗」對話框同意時，看到的那一份草稿 (只記識別資訊，不複製內容) */
export function draftConsent(d) {
  return d && typeof d.attemptId === 'string' ? Object.freeze({ attemptId: d.attemptId, rev: d.rev || 0, owner: d.owner || null }) : null;
}

/* 開始前核對草稿槽：{ ok, reason }
   reason：draft-appeared (沒有同意卻有草稿)｜draft-replaced (已換成另一份)｜draft-changed (revision 或擁有分頁改變)｜draft-owned-elsewhere */
export function draftGate(consent, cur, { elsewhere = () => false } = {}) {
  if (!cur || typeof cur.attemptId !== 'string') return { ok: true, reason: null };
  if (!consent) return { ok: false, reason: 'draft-appeared' };
  if (cur.attemptId !== consent.attemptId) return { ok: false, reason: 'draft-replaced' };
  if ((cur.rev || 0) !== consent.rev || (cur.owner || null) !== consent.owner) return { ok: false, reason: 'draft-changed' };
  if (elsewhere(cur)) return { ok: false, reason: 'draft-owned-elsewhere' };
  return { ok: true, reason: null };
}

/* 新草稿的起始 revision：高於槽內 (及記憶體中) 舊草稿，重新整理時 (loadDraft 取 revision 較高者) 不會讓舊草稿復活 */
export function nextRevBase(...drafts) {
  return drafts.reduce((m, d) => Math.max(m, d && Number.isFinite(d.rev) ? d.rev : 0), 0);
}

const sensesOf = q => (q && q.type === 'matching' && Array.isArray(q.pairs) ? q.pairs.map(p => p.senseId) : [q && q.senseId]);
/* 指定題型核對：confirmed＝已確認字義 (Set 或陣列)、scopeIds＝目前範圍中的這些字義、types＝已確認題型、
   okTypes＝目前在這個範圍可出題的題型 (正式 typesFor)；questions＝(選填) 組好的試卷
   回傳 { ok, lost (失效題型), missing (不見的字義數), outside (範圍外的題數), wrongType (非確認題型的題數) } */
export function exactCheck({ confirmed, scopeIds, types, okTypes, questions = null }) {
  const want = new Set(confirmed || []);
  const have = new Set(scopeIds || []);
  const ty = [...new Set(types || [])];
  const lost = ty.filter(t => !(okTypes || []).includes(t));
  const missing = [...want].filter(id => !have.has(id)).length;
  let outside = 0, wrongType = 0;
  for (const q of questions || []) {
    if (!ty.includes(q.type)) wrongType++;
    if (sensesOf(q).some(s => !want.has(s))) outside++;
  }
  return { ok: ty.length > 0 && !lost.length && !missing && !outside && !wrongType, lost, missing, outside, wrongType };
}

/* 環境／資料狀態摘要 (同一字串＝相同)；呼叫端提供各部分，這裡只負責穩定序列化 */
export function stamp(parts) {
  return JSON.stringify(parts, (k, v) => (v instanceof Map ? [...v.entries()] : v instanceof Set ? [...v] : v));
}
