/* ==========================================================================
   Phase 5.3B 五種練習入口的唯讀授權預覽 (不組卷、不開始測驗、不寫入任何資料)
   推薦卡片只能把學生帶到既有入口；這裡用正式題庫索引與既有 builder／availability 的閘門回答
   「這個入口在目前情境能出幾題」，不另寫一套授權程式 (Design v2.0 §5：不可用參考 eligible 取代正式授權)。
     指定題型練習 custom：學生明確選題型並確認 (D-3：顯示範圍、題型、可用題數，不自動組卷)
     自動弱點測驗 weakness：mixed 政策＋既有 weakness selector 的字義 (D-4)
     混合測驗 mixed：mixed 政策
     錯題重測 retest：mixed 政策 (D-2：結果頁重測也一樣，不改走 custom)
     學習計畫 plan：plan 政策 (D-4)
   沒有合法題目時回報原因，不切換入口、不放寬題型 (無 fallback)。
   實際開始時仍由既有 builder／runner 重新核驗 (授權、指紋、撤銷、離線、語音)；本模組結果只供預覽。
   Phase 5.3 FINAL (F-AUD-02／03，只新增回傳欄位，既有欄位與判斷不變)：
     positions：結果頁重測逐題位置的判定與理由 (與輸入 questions 同順序)，呼叫端不得再用 Question ID 集合反推；
     startable：目前真的能開始的題型 (離線時扣除題庫尚未下載的題型)；usable 仍是既有 builder 題型閘門的結果。
   ========================================================================== */
import * as bank from '../quiz/bank.js';
import { availability, contextQuestions, typesFor } from '../quiz/builder.js';
import { availabilityOf } from '../quiz/availability.js';
import { QUIZ_TYPES, TYPE_BY_KEY } from '../quiz/types.js';

export const ENTRY_VERSION = '5.3B-2';
export const ENTRY_CONTEXT = Object.freeze({ custom: 'custom', weakness: 'mixed', mixed: 'mixed', retest: 'mixed', plan: 'plan' });
export const ENTRY_LABEL = Object.freeze({ custom: '指定題型練習', weakness: '自動弱點測驗', mixed: '混合測驗', retest: '錯題重測', plan: '學習計畫' });
const TYPE_KEYS = QUIZ_TYPES.map(t => t.key);

/* 某情境中各題型可出題數 (配對題在 mixed／plan 只計原 4 題) */
export function typeCounts(avail, ctx, types = TYPE_KEYS) {
  return types.map(t => {
    const b = avail.byType[t] || {};
    const allowed = bank.typeAllowed(t, ctx);
    const n = allowed ? contextQuestions(avail, t, ctx) : 0;
    return { type: t, allowed, questions: n, reason: !allowed ? 'policy' : n ? null : (b.reason || 'none') };
  });
}

/*
  entry：custom｜weakness｜mixed｜retest｜plan
  scope：[{ s, e }] 目前範圍 (與 builder 相同格式)；opts：{ speech, levels, offline }
  types：custom 時學生選的題型；senseIds：weakness／plan／retest (錯題本) 的字義；questions：結果頁重測的題目快照
  confirmed：學生已在預覽中確認 (只改變狀態文字，不開始測驗)
  回傳 { entry, context, status, count, types:[{type, allowed, questions, reason, usable, startable}], usable, startable, needsDownload }
       結果頁重測另回傳 blocked、questionIds、positions:[{ok, reason}] (逐題位置，與 questions 同順序)
  status：invalid-entry｜select-type｜invalid-type｜insufficient-evidence｜no-errors｜no-eligible-questions｜offline-not-downloaded｜confirm-required｜ready-for-existing-builder
*/
export async function previewEntry({ entry, scope = [], opts = {}, types = [], senseIds = null, questions = null, confirmed = false } = {}) {
  const ctx = ENTRY_CONTEXT[entry];
  if (!ctx) return { entry, context: null, status: 'invalid-entry', count: 0, types: [] };
  const base = { entry, context: ctx };
  if (entry === 'custom') {
    if (!Array.isArray(types) || !types.length) return { ...base, status: 'select-type', count: 0, types: [] };
    if (types.some(t => !TYPE_BY_KEY[t])) return { ...base, status: 'invalid-type', count: 0, types: [] };
  }
  /* 結果頁重測：題目快照逐題檢查 (mixed 政策＋配對原 4 題逐 ID＋指紋／撤銷) */
  if (entry === 'retest' && Array.isArray(questions)) {
    if (!questions.length) return { ...base, status: 'no-errors', count: 0, types: [] };
    const av = await availabilityOf(questions);
    const speech = opts.speech !== false;
    const per = questions.map((q, i) => {
      const t = q.type || q.questionType;
      const policy = !!TYPE_BY_KEY[t] && bank.questionAllowed(t, q.questionId, ctx);
      const audio = !(TYPE_BY_KEY[t] && TYPE_BY_KEY[t].speech) || speech;
      return { questionId: q.questionId, type: t, ok: policy && av.ok[i] && audio, reason: !policy ? 'policy' : !av.ok[i] ? (av.reasons[i] || 'blocked') : !audio ? 'no-speech' : null };
    });
    const ok = per.filter(x => x.ok);
    const blocked = per.filter(x => !x.ok).reduce((m, x) => { m[x.reason] = (m[x.reason] || 0) + 1; return m; }, {});
    const byT = new Map();
    per.forEach(x => { const c = byT.get(x.type) || { type: x.type, allowed: x.reason !== 'policy', questions: 0, reason: null }; if (x.ok) c.questions++; else c.reason = c.reason || x.reason; byT.set(x.type, c); });
    return { ...base, status: ok.length ? (confirmed ? 'ready-for-existing-builder' : 'confirm-required') : 'no-eligible-questions', count: ok.length, types: [...byT.values()], blocked, questionIds: ok.map(x => x.questionId),
      positions: per.map(x => ({ ok: x.ok, reason: x.reason })) };
  }
  let sc = scope;
  if (entry === 'weakness' || entry === 'plan' || entry === 'retest') {
    const ids = new Set(Array.isArray(senseIds) ? senseIds : []);
    if (!ids.size) return { ...base, status: entry === 'weakness' ? 'insufficient-evidence' : entry === 'retest' ? 'no-errors' : 'no-eligible-questions', count: 0, types: [] };
    sc = scope.filter(x => ids.has(x.s.senseId));
  }
  const avail = availability(sc, { speech: opts.speech !== false, levels: opts.levels || [...new Set(sc.map(x => x.s.ceecLevel))] });
  const mode = entry === 'custom' ? 'custom' : entry === 'weakness' ? 'weakness' : entry === 'retest' ? 'retest' : 'mixed';
  const cfg = { mode, types: entry === 'custom' ? types : [] };
  const usable = typesFor(cfg, avail, entry === 'plan' ? 'plan' : null);       // 既有 builder 的題型閘門
  const rows = typeCounts(avail, ctx, entry === 'custom' ? types : TYPE_KEYS).map(x => ({ ...x, usable: usable.includes(x.type) }));
  /* 離線且題庫檔未下載的題型不能開始 (核心索引只能算題數) */
  const levels = [...new Set(sc.map(x => x.s.ceecLevel))];
  /* 已知這台裝置下載了哪些題庫 (bank.isLimited) 時，題數已只計已下載的級別；不知道時沿用「本次已載入」判斷 */
  const needsDownload = bank.isLimited() ? rows.filter(x => x.allowed && x.reason === 'offline').map(x => x.type)
    : usable.filter(t => t !== 'gsat-mock' && !levels.every(l => bank.typeLoaded(t, l)));
  const startable = opts.offline ? usable.filter(t => !needsDownload.includes(t)) : usable;
  const count = rows.filter(x => startable.includes(x.type)).reduce((s, x) => s + x.questions, 0);
  const status = !usable.length || !count ? ((usable.length || needsDownload.length) && opts.offline ? 'offline-not-downloaded' : 'no-eligible-questions') : confirmed ? 'ready-for-existing-builder' : 'confirm-required';
  return { ...base, status, count, types: rows.map(x => ({ ...x, startable: startable.includes(x.type) })), usable, startable, needsDownload };
}
