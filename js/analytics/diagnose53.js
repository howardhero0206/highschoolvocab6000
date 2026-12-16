/* ==========================================================================
   Phase 5.3B 診斷與下一步行動排序 (純計算，不讀寫儲存空間，可在 Node 中測試)
   依據：Phase 5.3 Design v2.0 §4.1～§4.3、§5、§6 及 Howard 2026-12-16 D-1～D-8 正式決策。
   - 輸入：adapter53.adapt() 的結果列 (或符合 adapter 契約的列)、buildCatalog() 字庫、分析時間 asOf
   - 字義觀察：最近 30 天、有效已作答、同字義／同題 (或已驗證等價題面)／同題型只取最新一筆；
     至少 3 題、2 次測驗才足夠；Q＝答對÷去重後有效作答。Q<0.60 值得加強；Q≥0.80 且最近一次答對為觀察穩定。
   - 加強指數：Q 風險 (1−Q，權重 0.6)、R 風險 (1−FSRS 可提取率，0.3)、S 風險 (1−自評/4，0.1)；
     至少 2 個訊號且含 Q 或 R，缺訊號時重新正規化。是證據整理，不是答錯機率或精熟百分比。
   - 題型能力：13 題型各自獨立 (不合併成單一技能分)，門檻 10 題／3 次測驗／5 個字義。
   - 行動排序：到期複習 → 最近答錯或值得加強 → 證據不足 → 指數≥60 → 維持；只是「下一步行動卡片」排序，
     不是組卷、選題或排程 (Phase 5.4／5.5)。不寫入熟悉度、FSRS、錯題本或學習計畫。
   - D-1：聽力兩題型不作字義 Q 值證據，但另有獨立聽力能力分析；沒有播放紀錄時標示「語音狀態未記錄」，
     不視為播放成功或失敗。
   - D-5：作答情境只由既有 config.mode、quizMode、retakeOf 判斷；無法判斷時為 unknown，不推測。
   ========================================================================== */
import { DAY } from '../srs/time.js';
import { TYPES, LISTENING_TYPES, OUTCOMES } from './adapter53.js';

export const DIAG_VERSION = '5.3B-2';
/* D-7：Design v2.0 既定時間窗、最低證據量、信心分級及 Q/R/S 權重 */
export const DIAG = Object.freeze({
  days: 30,
  sense: Object.freeze({ questions: 3, attempts: 2, higherQuestions: 6, higherAttempts: 3 }),
  type: Object.freeze({ questions: 10, attempts: 3, senses: 5, higherQuestions: 20, higherAttempts: 5, higherSenses: 10 }),
  weak: 0.6, stable: 0.8,
  weights: Object.freeze({ Q: 0.6, R: 0.3, S: 0.1 }),
  bands: Object.freeze({ high: 60, watch: 35 }),
  firstScreen: 3,
});
export const ACTIONS = Object.freeze(['review_due', 'inspect_errors', 'collect_evidence', 'inspect_risk', 'maintain']);
const PRIORITY = Object.fromEntries(ACTIONS.map((a, i) => [a, i]));
export const ACTION_LABEL = Object.freeze({
  review_due: '到期複習 (既有智慧複習)', inspect_errors: '查看錯題與字義解析', collect_evidence: '再多練習幾題 (由妳選擇題型)',
  inspect_risk: '查看字義與複習紀錄', maintain: '維持目前節奏',
});
/* 題型分組只用於導覽，不合併計分 (§4.3) */
export const TYPE_GROUPS = Object.freeze([
  ['recognition', '辨識與配對', ['meaning-choice', 'word-choice', 'matching']],
  ['spelling', '拼寫', ['spelling']],
  ['context', '語境辨識與產出', ['cloze-choice', 'cloze-typing', 'polysemy', 'rare-sense', 'preposition', 'gsat-mock']],
  ['syntax', '句法辨識', ['pos-choice']],
  ['listening', '聽力', ['listening', 'listen-spell']],
]);
const GROUP_OF = new Map(TYPE_GROUPS.flatMap(([k, , ts]) => ts.map(t => [t, k])));
const LISTEN = new Set(LISTENING_TYPES);
const TYPE_SET = new Set(TYPES);

const isNum = x => typeof x === 'number' && Number.isFinite(x);
const str = x => typeof x === 'string' && x.length > 0;
const lex = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const canon = x => JSON.stringify(Object.keys(x).sort().map(k => [k, x[k]]));

/* ------------------------------ 契約層正規化 ------------------------------
   adapter 已處理實際紀錄；這裡再依契約欄位把關 (不可信、未提交、作廢、放棄、語音失敗、未來時間、不合法 outcome)，
   讓直接以契約列輸入 (參考模型測試) 與實際紀錄走同一條路徑。adapter 產生的列全部通過，不會改變對帳結果。 */
export function normalizeContract(rows, asOf) {
  const ids = new Map(), conflict = new Set();
  const warnings = { invalid: 0, excluded: 0, duplicate: 0, conflict: 0 };
  for (const r of rows || []) {
    if (!r || !str(r.resultId) || !isNum(r.at) || r.at < 0 || r.at > asOf || !OUTCOMES.includes(r.outcome) || r.trusted !== true) { warnings.invalid++; continue; }
    if (r.voided || r.abandoned || r.audioFailed || r.submitted !== true) { warnings.excluded++; continue; }
    const x = { ...r, type: TYPE_SET.has(r.type) ? r.type : 'unknown', officialMapping: r.officialMapping === true, diagnosticEligible: r.diagnosticEligible === true };
    const prev = ids.get(x.resultId);
    if (prev) { if (canon(prev) === canon(x)) warnings.duplicate++; else conflict.add(x.resultId); } else ids.set(x.resultId, x);
  }
  warnings.conflict = conflict.size;
  return { rows: [...ids.values()].filter(x => !conflict.has(x.resultId)).sort((a, b) => a.at - b.at || lex(a.resultId, b.resultId)), warnings };
}

/* ------------------------------ 證據資格 ------------------------------
   歷史統計 (stats53) 保留全部有效紀錄；診斷證據另有條件。回傳 null＝可作證據，否則為原因代碼：
   window 超出 30 天｜unanswered 未答｜not-in-catalog 不在目前字庫｜no-attempt 沒有可核對的測驗快照 (舊紀錄、題目與快照不符)｜
   no-question-id 沒有題目 ID｜unknown-type 未知題型｜listening 聽力不作字義證據 (D-1)｜not-eligible 其他 (契約標記不可作證據)
   kind='type'：題型能力分析，聽力題可作「聽力能力」證據 (仍需測驗快照與題目 ID) */
export const EVIDENCE_REASON_LABEL = Object.freeze({
  window: '超出最近 30 天', unanswered: '未作答 (只計入統計單位)', 'not-in-catalog': '字義不在目前字庫', 'no-attempt': '沒有可核對的測驗快照 (舊紀錄或快照不符)',
  'no-question-id': '沒有題目 ID', 'unknown-type': '題型未知', 'snapshot-mismatch': '與測驗快照不符 (Question ID、題型、字義或配對組別)',
  'slot-conflict': '同一題目位置有多筆結果', voided: '作廢題', listening: '聽力題不作字義診斷證據 (另列聽力能力)', 'not-eligible': '其他不可作證據的紀錄',
});
export function evidenceReason(r, from, to, kind = 'sense') {
  if (!(r.at >= from && r.at <= to)) return 'window';
  if (r.outcome === 'unanswered') return 'unanswered';
  if (!r.officialMapping || !str(r.senseId)) return 'not-in-catalog';
  if (r.type === 'unknown' || !TYPE_SET.has(r.type)) return 'unknown-type';
  if (!str(r.questionId)) return 'no-question-id';
  /* B-AUD-01：adapter 的快照身分核對結果 (契約層資料沒有 snapshotStatus 時照原規則) */
  const ss = r.snapshotStatus;
  if (r.voided === true) return 'voided';
  if (ss !== undefined && ss !== 'ok') {
    if (ss === 'voided') return 'voided';
    if (ss === 'slot-conflict') return 'slot-conflict';
    if (typeof ss === 'string' && ss.startsWith('mismatch-')) return 'snapshot-mismatch';
  }
  if (!str(r.attemptId) || r.attemptKnown === false) return 'no-attempt';
  if (r.diagnosticEligible === true) return null;
  if (LISTEN.has(r.type)) return kind === 'type' && r.attemptKnown === true ? null : 'listening';
  return 'not-eligible';
}
/* 去重：同字義＋同題 (或已驗證等價鍵)＋同題型只取最新一筆；時間相同以 resultId 字典序決定 (只為可重現) */
function dedupe(list) {
  const map = new Map();
  for (const r of list) {
    const k = r.senseId + '\u0001' + (r.equivalenceKey || r.questionId) + '\u0001' + r.type;
    const old = map.get(k);
    if (!old || r.at > old.at || (r.at === old.at && lex(r.resultId, old.resultId) > 0)) map.set(k, r);
  }
  return [...map.values()].sort((a, b) => a.at - b.at || lex(a.resultId, b.resultId));
}
export function evidence(rows, asOf, kind = 'sense') {
  const from = asOf - DIAG.days * DAY;
  return dedupe((rows || []).filter(r => evidenceReason(r, from, asOf, kind) === null));
}

/* 觀察：ev＝已去重的證據列 */
export function observationOf(ev, kind = 'sense') {
  const qs = new Set(ev.map(r => r.equivalenceKey || r.questionId)).size;
  const attempts = new Set(ev.map(r => r.attemptId)).size;
  const senses = new Set(ev.map(r => r.senseId)).size;
  const T = kind === 'type' ? DIAG.type : DIAG.sense;
  const enough = kind === 'type' ? qs >= T.questions && attempts >= T.attempts && senses >= T.senses : qs >= T.questions && attempts >= T.attempts;
  const higher = enough && (kind === 'type' ? qs >= T.higherQuestions && attempts >= T.higherAttempts && senses >= T.higherSenses : qs >= T.higherQuestions && attempts >= T.higherAttempts);
  const correct = ev.filter(r => r.outcome === 'correct').length;
  const q = ev.length ? correct / ev.length : null;
  const latest = ev.length ? ev[ev.length - 1] : null;
  const state = !enough ? 'insufficient' : q < DIAG.weak ? 'weak' : q >= DIAG.stable && latest.outcome === 'correct' ? 'stable' : 'building';
  return {
    n: ev.length, correct, questions: qs, attempts, senses, q, enough, state,
    confidence: !enough ? 'insufficient' : higher ? 'higher' : 'adequate',
    latest: latest ? latest.outcome : null, latestAt: latest ? latest.at : null,
    evidenceIds: ev.map(r => r.resultId),
  };
}
export function observation(rows, asOf, kind = 'sense') { return observationOf(evidence(rows, asOf, kind), kind); }

/* 一個字義的診斷 (s：catalog 項目；ev：此字義已去重的 30 天證據) */
export function diagnoseSense(s, ev) {
  const obs = observationOf(ev || [], 'sense');
  const R = s.reviewed === true && isNum(s.recall) && s.recall >= 0 && s.recall <= 1 ? s.recall : null;
  const S = Number.isInteger(s.level) && s.level >= 1 && s.level <= 4 ? s.level : null;
  const Q = obs.enough ? obs.q : null;
  const sig = {};
  if (Q !== null) sig.Q = 1 - Q;
  if (R !== null) sig.R = 1 - R;
  if (S !== null) sig.S = 1 - S / 4;
  const keys = Object.keys(sig);
  const W = DIAG.weights;
  const index = keys.length >= 2 && ('Q' in sig || 'R' in sig)
    ? Math.round(100 * keys.reduce((a, k) => a + W[k] * sig[k], 0) / keys.reduce((a, k) => a + W[k], 0)) : null;
  const due = s.reviewed === true && s.due === true;
  const action = due ? 'review_due' : obs.latest === 'wrong' || obs.state === 'weak' ? 'inspect_errors' : !obs.enough ? 'collect_evidence' : index !== null && index >= DIAG.bands.high ? 'inspect_risk' : 'maintain';
  return {
    senseId: s.senseId, entryId: s.entryId, word: s.word, meaning: s.meaning, ceecLevel: s.ceecLevel,
    obs, Q, R, S, index, signals: keys, band: index === null ? 'unknown' : index >= DIAG.bands.high ? 'high' : index >= DIAG.bands.watch ? 'watch' : 'low',
    due, action, disagreement: S !== null && S >= 3 && obs.latest === 'wrong',
  };
}

/* ------------------------------ 整體診斷 ------------------------------
   catalog：buildCatalog() 結果 (只診斷 active 字義)；rows：adapter 列；level：1～6｜'all'；source：'all'｜'authored'｜'derived'｜'other'
   來源篩選同時限制診斷證據，但 30 天窗不隨報表期間改變 (T34) */
export function diagnose({ catalog = [], rows = [], asOf, level = 'all', source = 'all' } = {}) {
  if (!isNum(asOf)) throw new Error('diagnose53: asOf is required');
  if (!(level === 'all' || [1, 2, 3, 4, 5, 6].includes(level))) throw new Error('diagnose53: invalid level');
  const cat = new Map();
  for (const s of catalog) { if (s && str(s.senseId) && !cat.has(s.senseId)) cat.set(s.senseId, s); }
  const active = [...cat.values()].filter(s => s.active === true && (level === 'all' || s.ceecLevel === level));
  const scope = new Set(active.map(s => s.senseId));
  const from = asOf - DIAG.days * DAY;
  /* 證據資格分類 (只算範圍內、選定來源的紀錄；不在字庫的紀錄依 ID 級別歸級) */
  const reasons = Object.fromEntries(Object.keys(EVIDENCE_REASON_LABEL).map(k => [k, 0]));
  let considered = 0, eligibleRows = 0;
  const bySense = new Map(), byType = new Map(TYPES.map(t => [t, []]));
  const audio = { listeningRows: 0, unrecorded: 0 };
  for (const r of rows) {
    if (source !== 'all' && r.source !== source) continue;
    const s = cat.get(r.senseId);
    const lv = s ? s.ceecLevel : r.level;
    if (level !== 'all' && lv !== level) continue;
    if (r.at > asOf) continue;
    considered++;
    const inScope = scope.has(r.senseId);
    const x = inScope ? r : { ...r, officialMapping: false };
    const why = evidenceReason(x, from, asOf, 'sense');
    if (why) reasons[why] = (reasons[why] || 0) + 1; else { eligibleRows++; let a = bySense.get(r.senseId); if (!a) { a = []; bySense.set(r.senseId, a); } a.push(r); }
    if (byType.has(r.type) && evidenceReason(x, from, asOf, 'type') === null) byType.get(r.type).push(r);
    if (LISTEN.has(r.type) && r.at >= from) { audio.listeningRows++; if (!r.audioFailed && r.audioEvidence !== 'played') audio.unrecorded++; }
  }
  const senses = active.map(s => diagnoseSense(s, dedupe(bySense.get(s.senseId) || [])));
  const sum = { total: senses.length, enough: 0, stable: 0, weak: 0, building: 0, insufficient: 0, evidenced: 0, indexed: 0, high: 0, watch: 0, low: 0, unknown: 0, due: 0, marked: 0, recall: 0, disagreement: 0 };
  for (const d of senses) {
    sum[d.obs.state]++; if (d.obs.enough) sum.enough++; if (d.obs.n) sum.evidenced++;
    if (d.index !== null) sum.indexed++; sum[d.band]++;
    if (d.due) sum.due++; if (d.S !== null) sum.marked++; if (d.R !== null) sum.recall++; if (d.disagreement) sum.disagreement++;
  }
  /* 13 題型獨立觀察 (聽力兩題型為獨立聽力能力分析)；未知題型只列統計 (stats53)，不作觀察 */
  const types = TYPES.map(t => ({ type: t, group: GROUP_OF.get(t) || null, listening: LISTEN.has(t), obs: observationOf(dedupe(byType.get(t)), 'type') }));
  /* Level 1～6：有效義項覆蓋、穩定與證據足夠分母 (不判定整級精熟) */
  const levels = [1, 2, 3, 4, 5, 6].filter(l => level === 'all' || l === level).map(l => {
    const list = senses.filter(d => d.ceecLevel === l);
    return { level: l, senses: list.length, evidenced: list.filter(d => d.obs.n > 0).length, enough: list.filter(d => d.obs.enough).length,
      stable: list.filter(d => d.obs.state === 'stable').length, weak: list.filter(d => d.obs.state === 'weak').length,
      due: list.filter(d => d.due).length, marked: list.filter(d => d.S !== null).length };
  });
  /* 多義字：同一詞條 2 個以上有效字義，各字義獨立判斷 (同詞不同義不能互推) */
  const byEntry = new Map();
  for (const d of senses) { let a = byEntry.get(d.entryId); if (!a) { a = []; byEntry.set(d.entryId, a); } a.push(d); }
  const poly = [];
  byEntry.forEach((list, eid) => {
    if (list.length < 2) return;
    const st = { stable: 0, weak: 0, building: 0, insufficient: 0 };
    list.forEach(d => { st[d.obs.state]++; });
    poly.push({ entryId: eid, word: list[0].word, ceecLevel: list[0].ceecLevel, senses: list.length, ...st, evidenced: list.filter(d => d.obs.n > 0).length, uneven: st.stable > 0 && (st.weak > 0 || list.some(d => d.obs.latest === 'wrong')) });
  });
  poly.sort((a, b) => lex(a.entryId, b.entryId));
  return {
    version: DIAG_VERSION, asOf, level, source, window: { from, to: asOf, days: DIAG.days },
    eligibility: { considered, evidence: eligibleRows, reasons },
    audio, summary: sum, senses, types, levels,
    polysemy: { entries: poly.length, evidenced: poly.filter(p => p.evidenced > 0).length, uneven: poly.filter(p => p.uneven).length, list: poly },
  };
}

/* ------------------------------ 下一步行動排序 ------------------------------
   優先級 → 訊號組合 (分組，不比較不同組合的指數) → 組內指數高者先、未知最後 → senseId (可重現)。
   只回傳行動卡片的順序與目標入口，不組卷、不選題、不排程。 */
export function recommendations(senses, { limit = null } = {}) {
  const list = [...senses].sort((a, b) => PRIORITY[a.action] - PRIORITY[b.action] || lex(a.signals.join(''), b.signals.join('')) || (b.index ?? -1) - (a.index ?? -1) || lex(a.senseId, b.senseId));
  return limit ? list.slice(0, limit) : list;
}
/* 分組呈現 (同優先級、同訊號組合為一組)；首屏最多 3 張 */
export function actionGroups(senses) {
  const groups = [];
  let cur = null;
  for (const d of recommendations(senses)) {
    const key = d.action + '|' + d.signals.join('');
    if (!cur || cur.key !== key) { cur = { key, action: d.action, label: ACTION_LABEL[d.action], signals: d.signals, senseIds: [] }; groups.push(cur); }
    cur.senseIds.push(d.senseId);
  }
  return { groups, firstScreen: recommendations(senses, { limit: DIAG.firstScreen }).map(d => d.senseId) };
}

/* ------------------------------ 錯題本狀態 (既有規則，只附註) ------------------------------
   items：notebook.notebookItems(stats, notes)。已改善／隱藏照原錯題本；已改善不等於精熟，新錯依既有規則重新出現。 */
export function notebookStatus(items) {
  const m = new Map();
  (items || []).forEach(x => m.set(x.senseId, { status: x.status, hidden: !!x.hidden, improvedAt: x.improvedAt || null }));
  return m;
}

/* ------------------------------ 作答情境 (D-5) ------------------------------
   只用既有可核驗欄位：attempt.config.mode、結果列 quizMode、retakeOf。學習計畫交接 (未指定題型) 記錄為 mixed，
   與混合測驗無法區分 → unknown (候選 mixed／plan)，不推測歷史意圖；也不新增持久化欄位。 */
export function intentOf(attempt, row = null) {
  const mode = attempt && attempt.config && typeof attempt.config.mode === 'string' ? attempt.config.mode : (row && typeof row.quizMode === 'string' ? row.quizMode : null);
  const basis = attempt && attempt.config ? 'attempt.config.mode' : row && row.quizMode ? 'result.quizMode' : null;
  const retake = !!(attempt && attempt.retakeOf);
  if (mode === 'custom') return { intent: 'custom', context: 'custom', retake, basis };
  if (mode === 'weakness') return { intent: 'weakness', context: 'mixed', retake, basis };
  if (mode === 'retest') return { intent: attempt ? (retake ? 'retest-result' : 'retest-notebook') : 'retest', context: 'mixed', retake, basis };
  if (mode === 'mixed') return { intent: 'unknown', candidates: ['mixed', 'plan'], context: 'mixed-or-plan', retake, basis };
  return { intent: 'unknown', candidates: [], context: 'unknown', retake, basis };
}
export function intentBreakdown(rows, attempts) {
  const A = new Map((attempts || []).filter(a => a && a.attemptId).map(a => [a.attemptId, a]));
  const out = {};
  for (const r of rows || []) {
    const k = intentOf(A.get(r.attemptId) || null, r).intent;
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}
