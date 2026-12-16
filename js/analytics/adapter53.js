/* ==========================================================================
   Phase 5.3A 唯讀資料 adapter (純計算，不讀寫任何儲存空間，可在 Node 中測試)
   依 Phase 5.3 Engineering Design v2.0 §3「正式 adapter 契約」，把既有權威紀錄轉成正規化輸入：
     - 作答結果：qstore.allResults() (已 cleanResult) 或備份中的原始 quiz.results
     - 測驗紀錄：qstore.allAttempts() (已 cleanAttempt) 或備份中的原始 quiz.attempts
     - 字庫：data.entries[].senses[] (目前有效教材)
   原則 (5.3.0 收件報告 §4、G-01～G-08)：
     1. 不改寫、不刪除、不回填任何輸入；回傳的是新物件，輸入陣列與物件原樣保留。
     2. 布林欄位一律依實際資料判斷，不預設為真；沒有可靠證據時降級 (只統計、不作診斷證據)。
     3. 結果列只在交卷時寫入 (js/quiz/runner.js submit → qstore.submitAttempt)，所以 submitted＝true；
        作答中作廢的題目不會產生結果列 (記在 attempt.voided)，放棄的測驗也不會寫入結果，
        所以 voided／abandoned 只會出現在舊版或匯入的 attempt.status＝abandoned。
     4. 語音播放失敗沒有任何紀錄 (G-01)：audioFailed 一律 false (沒有失敗證據)，另以 audioEvidence 標示「無紀錄」；
        聽力兩題型是否可作為字義診斷證據由 options.listeningDiagnostic 決定 (預設 false，Howard D-1 正式決策)。
     5. 沒有等價題面資料：equivalenceKey 一律 null，以固定 questionId 判斷同一題 (G-05)。
     6. 歷史級別由穩定官方 ID 解析 (G-07)；不在目前字庫的字義在統計中合併為一類，品質計數另分停用字義／未知映射 (D-6)。
        停用／未知是依「詞條是否仍在官方字庫」的保守推定 (執行期沒有正式停用字義清單，G-08)。
     7. 結果列與測驗快照的身分核對 (5.3B 稽核修正 B-AUD-01)：Question ID、題型、字義、配對組別 (組別字義及組別 Question ID)
        都要與該題快照一致，且不是作廢題、同一題目位置 (配對為同一組) 只有一筆結果，才算 attemptKnown／可作診斷證據。
        無法核驗的紀錄 (含缺欄的舊紀錄) 依既有歷史保存政策留在歷史統計，只是不作診斷證據；原因記在 snapshotStatus 並計數。
   ========================================================================== */
import { SENSE_RE, levelOf, entryOf } from '../ids.js';
import { QUIZ_TYPES } from '../quiz/types.js';

export const ADAPTER_VERSION = '5.3B-4';
export const TYPES = Object.freeze(QUIZ_TYPES.map(t => t.key));
const TYPE_SET = new Set(TYPES);
export const LISTENING_TYPES = Object.freeze(['listening', 'listen-spell']);
const LISTEN_SET = new Set(LISTENING_TYPES);
export const OUTCOMES = Object.freeze(['correct', 'wrong', 'unanswered']);
const ID_RE = /^[A-Za-z0-9._:-]{3,100}$/;     // 與 qstore 的 resultId／attemptId 規則相同

/* ---------- 來源分類 (G-06) ---------- */
/* 正式題目 ID：Q-<senseId>-<代碼><序號>；Authored 代碼 CC／GM／PY／PR／RS，Derived 代碼以 D 結尾 (MCD、WCD、SPD、CTD、POD、MAD、LID、LSD) */
const AUTHORED_QID = /^Q-CEEC108-L[1-6]-\d{4}-S\d{3}-(?:CC|GM|PY|PR|RS)\d+$/;
const DERIVED_QID = /^Q-CEEC108-L[1-6]-\d{4}-S\d{3}-(?:MC|WC|SP|CT|PO|MA|LI|LS)D\d+$/;
/* 早期程式動態產生的練習題：<題型>:<senseId> (含動態配對 matching:<senseId>) */
const DYNAMIC_QID = /^[a-z-]+:CEEC108-L[1-6]-\d{4}-S\d{3}$/;
export const SOURCE_KEYS = Object.freeze(['authored', 'derived', 'other']);
export const SOURCE_LABEL = Object.freeze({ authored: 'Authored', derived: 'Derived', other: '其他' });

export function sourceOfQuestionId(qid) {
  if (typeof qid !== 'string' || !qid) return null;
  if (AUTHORED_QID.test(qid)) return 'authored';
  if (DERIVED_QID.test(qid)) return 'derived';
  if (DYNAMIC_QID.test(qid)) return 'legacy-auto';
  return 'teacher-or-unknown';
}
/* 題目快照的來源 (有快照時優先)：回傳 'authored'｜'derived'｜'legacy-auto'｜'teacher'｜null */
export function sourceOfSnapshot(q) {
  if (!q || typeof q !== 'object') return null;
  if (q.source === 'teacher-import') return 'teacher';
  if (q.origin === 'derived' || (typeof q.ruleId === 'string' && q.ruleId)) return 'derived';
  if (q.origin === 'authored' || q.source === 'curated') return 'authored';
  if (q.source === 'lexicon-auto' || q.source === 'example-auto') return 'legacy-auto';
  return null;
}
/* 結果列的來源：{ source: authored｜derived｜other, detail, by: snapshot｜questionId｜resultSource｜none, conflict } */
export function classifySource(row, snap) {
  const bySnap = sourceOfSnapshot(snap);
  const byId = sourceOfQuestionId(row && row.questionId);
  const detailOf = d => (d === 'teacher-or-unknown' ? 'unknown' : d);
  let detail = null, by = 'none';
  if (bySnap) { detail = bySnap; by = 'snapshot'; }
  else if (byId && byId !== 'teacher-or-unknown') { detail = byId; by = 'questionId'; }
  else if (row && row.source === 'curated') { detail = 'authored'; by = 'resultSource'; }
  else if (row && row.source === 'teacher-import') { detail = 'teacher'; by = 'resultSource'; }
  else if (row && (row.source === 'lexicon-auto' || row.source === 'example-auto')) { detail = 'legacy-auto'; by = 'resultSource'; }
  else if (byId) { detail = detailOf(byId); by = 'questionId'; }
  else detail = 'unknown';
  /* 快照與題目 ID 判斷不一致：照快照，但列入品質警告 */
  const conflict = !!(bySnap && (byId === 'authored' || byId === 'derived') && (bySnap === 'authored' || bySnap === 'derived') && bySnap !== byId);
  const source = detail === 'authored' || detail === 'derived' ? detail : 'other';
  return { source, detail, by, conflict };
}

/* ---------- 字庫 (catalog) ---------- */
/*
  data：js/data.js getData()；acc：選用的唯讀存取函式 (不傳時對應欄位為 null／false，不假造)
    level(sid) → 0～4 熟悉度；state(sid) → reviewStates 紀錄；retrievability(mem, now) → 0～1｜null；isAvailable(state, now) → bool；now
  recall 只取 status＝review 的排程 (與既有「預估記憶保持率」相同，G-16)；due＝既有 isAvailable (智慧複習「今天可複習」)。
*/
export function buildCatalog(data, acc = {}) {
  const out = [];
  const now = Number.isFinite(acc.now) ? acc.now : null;
  (data && data.entries ? data.entries : []).forEach(e => {
    (e.senses || []).forEach(s => {
      let level = null;
      if (typeof acc.level === 'function') { const v = acc.level(s.senseId); level = Number.isInteger(v) && v >= 0 && v <= 4 ? v : null; }
      const st = typeof acc.state === 'function' ? acc.state(s.senseId) : null;
      const reviewed = !!(st && st.mem);
      let recall = null, due = false;
      if (reviewed && now != null) {
        if (st.status === 'review' && typeof acc.retrievability === 'function') {
          const r = acc.retrievability(st.mem, now);
          recall = Number.isFinite(r) && r >= 0 && r <= 1 ? r : null;
        }
        if (typeof acc.isAvailable === 'function') due = acc.isAvailable(st, now) === true;
      }
      out.push({ senseId: s.senseId, entryId: e.entryId, word: e.headword, meaning: s.meaningZh || '', ceecLevel: e.ceecLevel, active: true, level, reviewed, recall, due });
    });
  });
  return out;
}

/* ---------- 結果列 ---------- */
const str = v => typeof v === 'string' && v.length > 0;
function canon(r) {
  return JSON.stringify([r.at, r.attemptId, r.qIndex ?? null, r.pair ?? null, r.questionId ?? null, r.type ?? null, r.senseId, r.outcome ?? (r.correct ? 'correct' : 'wrong')]);
}
/* 一題快照產生的結果列數 (配對題每組一列) */
export function unitsOfQuestion(q) { return q && (q.type === 'matching' || q.questionType === 'matching') && Array.isArray(q.pairs) ? q.pairs.length : 1; }
function snapshotFor(a, r) {
  if (!a || !Array.isArray(a.questions) || !Number.isInteger(r.qIndex)) return null;
  return a.questions[r.qIndex] || null;
}
const isMatchingSnap = q => !!q && (q.type === 'matching' || q.questionType === 'matching');
/* 結果列對快照的核對結果 (每列一個狀態；依表列順序判斷)。只有 ok 可作 attemptKnown／診斷證據 */
export const SNAPSHOT_STATUS = Object.freeze({
  ok: '與測驗快照一致',
  'no-attempt': '沒有已交卷的測驗紀錄',
  'no-snapshot': '沒有對應的題目快照 (缺題號或題號超出範圍)',
  voided: '作廢題 (結果、題目快照或配對組別的 Question ID 在 attempt.voided)',
  'slot-conflict': '同一測驗、同一題目位置 (依快照題型：一般題只看題號；配對題看題號及組別) 有多筆結果',
  'no-question-id': '結果沒有 Question ID (無法核驗)',
  'mismatch-type': '題型與快照不符 (或快照沒有題型)',
  'mismatch-pair': '配對組別不符 (配對題沒有組別、組別不存在或組別字義不符；一般題帶有組別)',
  'mismatch-sense': '字義與快照不符',
  'mismatch-question': 'Question ID 與快照不符 (或快照沒有 Question ID)',
});
/* 快照中這一列的身分：一般題＝題目本身；配對題＝該組 (結果列 Question ID 與 scoring.resultsOf 相同：組 questionId，沒有時為 matching:<senseId>) */
function snapshotCheck(q, r, rawType) {
  if (!str(r.questionId)) return 'no-question-id';
  const snapType = q.type || q.questionType || null;
  if (!str(snapType) || snapType !== rawType) return 'mismatch-type';     // 原始題型字串比對 (未知題型仍可核對身分，但不作證據)
  if (isMatchingSnap(q)) {
    const p = Array.isArray(q.pairs) && Number.isInteger(r.pair) && r.pair >= 0 ? q.pairs[r.pair] : null;
    if (!p || p.senseId !== r.senseId) return 'mismatch-pair';
    /* 正式配對題每組的 questionId＝該配對題的 Question ID；組沒有 questionId 的舊快照，結果列為配對題 ID 或 matching:<senseId> */
    const ok = str(p.questionId) ? p.questionId === r.questionId : (str(q.questionId) && q.questionId === r.questionId) || r.questionId === `matching:${p.senseId}`;
    return ok ? 'ok' : 'mismatch-question';
  }
  if (r.pair !== null && r.pair !== undefined) return 'mismatch-pair';    // B-AUD-01a：一般題不應有組別 (匯入的異常列)
  if (q.senseId !== r.senseId) return 'mismatch-sense';
  return str(q.questionId) && q.questionId === r.questionId ? 'ok' : 'mismatch-question';
}
/* B-AUD-01a：依快照題型建立 canonical 題目位置。一般題只用題號 (忽略異常 pair)；配對題用題號＋有效組別 */
function slotNo(r, snap) {
  const p = Number.isInteger(r.pair) ? r.pair : null;
  const pairPart = isMatchingSnap(snap) && p !== null && p >= 0 && p < 1023 ? p + 1 : 0;
  return r.qIndex * 1024 + pairPart;
}
/* B-AUD-01b：作廢題。結果列 Question ID、該位置題目快照的 Question ID (配對題＝母題)、已驗證配對組別的 Question ID 任一在 attempt.voided 即排除 */
function isVoided(set, snap, r) {
  if (!set || !set.size) return false;
  if (str(r.questionId) && set.has(r.questionId)) return true;
  if (snap && str(snap.questionId) && set.has(snap.questionId)) return true;
  if (isMatchingSnap(snap) && Array.isArray(snap.pairs) && Number.isInteger(r.pair) && r.pair >= 0) {
    const p = snap.pairs[r.pair];
    if (p && p.senseId === r.senseId && str(p.questionId) && set.has(p.questionId)) return true;
  }
  return false;
}
/* 正式計分的每列得分 (只用於與 attempt.score 對帳，不改寫成績)：一般題 1／0；配對題每組 1÷組數 (固定 4 組＝0.25) */
function unitPoints(r, snap) {
  if (r.outcome !== 'correct') return 0;
  if (r.type === 'matching') { const n = snap && Array.isArray(snap.pairs) && snap.pairs.length ? snap.pairs.length : 4; return 1 / n; }
  return 1;
}

/*
  results：作答結果陣列 (可為已清理或原始紀錄)；attempts：測驗紀錄陣列；catalog：buildCatalog() 結果 (或 Set／Map of senseId)；entries：官方詞條 ID 清單 (選填，用於區分停用字義／未知映射)
  asOf：分析時間 (UTC 毫秒)；晚於 asOf 的結果視為不合法 (裝置時鐘錯誤)，不納入但計數。
  options.listeningDiagnostic：聽力兩題型可否作為字義診斷證據 (預設 false，D-1)
  回傳 { version, asOf, rows, excluded, quality, attempts: { total, submitted, abandoned, other, voidedQuestions, withoutResults, partial } }
  品質計數恆等式：raw＝invalid＋duplicate＋conflict＋conflictIds＋future＋abandoned＋kept
*/
export function adapt({ results = [], attempts = [], catalog = [], entries = null, asOf, options = {} } = {}) {
  if (!Number.isFinite(asOf)) throw new Error('adapt: asOf is required');
  /* 目前字庫：只算 active 字義 (buildCatalog 全部為 active)；詞條集合用於區分「停用字義」與「未知映射」(D-6) */
  const activeIds = catalog instanceof Map || catalog instanceof Set ? new Set(catalog.keys()) : new Set(catalog.filter(x => x && x.active !== false).map(x => x.senseId));
  const inCatalog = sid => activeIds.has(sid);
  /* 官方詞條：entries (data.entries 的 entryId，含沒有有效字義的詞條) 優先，否則由字庫推得 */
  const entryIds = new Set(entries ? [...entries] : [...activeIds].map(entryOf).filter(Boolean));
  if (!entries && Array.isArray(catalog)) catalog.forEach(x => { if (x && x.entryId) entryIds.add(x.entryId); });
  const listenDiag = options.listeningDiagnostic === true;
  const q = {
    raw: 0, invalid: 0, future: 0, duplicate: 0, conflict: 0, conflictIds: 0, abandoned: 0, legacyOutcome: 0,
    noAttempt: 0, noSnapshot: 0, snapshotMismatch: 0, mismatchQuestion: 0, mismatchType: 0, mismatchSense: 0, mismatchPair: 0, slotConflict: 0, voidedResult: 0, unknownType: 0, noQuestionId: 0, notInCatalog: 0, retiredSense: 0, unknownMapping: 0, sourceConflict: 0,
    listeningRows: 0, kept: 0,
  };
  const A = new Map();
  const at = { total: 0, submitted: 0, abandoned: 0, other: 0, voidedQuestions: 0, withoutResults: 0, partial: 0 };
  (attempts || []).forEach(a => {
    if (!a || typeof a !== 'object' || !str(a.attemptId)) return;
    if (!A.has(a.attemptId)) at.total++;
    const cur = A.get(a.attemptId);
    if (!cur || (cur.status !== 'submitted' && a.status === 'submitted')) A.set(a.attemptId, a);   // 與 qstore 匯入規則相同：已交卷優先
  });
  A.forEach(a => {
    if (a.status === 'submitted') at.submitted++; else if (a.status === 'abandoned') at.abandoned++; else at.other++;
    if (Array.isArray(a.voided)) at.voidedQuestions += a.voided.length;
  });

  /* 1. 檢查欄位並以 resultId 去重：同 ID 同內容只留一筆；同 ID 不同內容全部隔離 (不猜哪一筆正確) */
  const byId = new Map();
  const bad = new Set();
  const excluded = [];      // 排除的結果 (原因、時間、正誤)，對帳用；輸入本身不改
  const ex = (r, reason) => excluded.push({ resultId: r.resultId, reason, senseId: r.senseId, attemptId: r.attemptId, qIndex: Number.isInteger(r.qIndex) ? r.qIndex : null, type: TYPE_SET.has(r.type) ? r.type : 'unknown', at: Number(r.at), outcome: OUTCOMES.includes(r.outcome) ? r.outcome : (r.correct ? 'correct' : 'wrong') });
  (results || []).forEach(r => {
    q.raw++;
    if (!r || typeof r !== 'object' || !str(r.resultId) || !ID_RE.test(r.resultId) || !str(r.senseId) || !SENSE_RE.test(r.senseId) || !str(r.attemptId) || !ID_RE.test(r.attemptId)) { q.invalid++; return; }
    const t = Number(r.at);
    if (!Number.isFinite(t) || t <= 0) { q.invalid++; return; }
    if (r.outcome !== undefined && r.outcome !== null && !OUTCOMES.includes(r.outcome) && typeof r.correct !== 'boolean') { q.invalid++; return; }
    const prev = byId.get(r.resultId);
    if (prev) { if (canon(prev) === canon(r)) q.duplicate++; else { q.conflict++; bad.add(r.resultId); } return; }
    byId.set(r.resultId, r);
  });
  q.conflictIds = bad.size;
  /* 同一測驗、同一題目位置的結果列數：超過 1 筆＝衝突 (不猜哪一筆正確，全部不作診斷證據)。位置依快照題型決定 (B-AUD-01a) */
  const snapAt = r => { const a = A.get(r.attemptId); return a && Array.isArray(a.questions) ? a.questions[r.qIndex] || null : null; };
  const slots = new Map();       // attemptId → Map(題目位置 → 結果列數)
  byId.forEach((r, rid) => {
    if (bad.has(rid) || !Number.isInteger(r.qIndex) || r.qIndex < 0) return;
    let m = slots.get(r.attemptId); if (!m) { m = new Map(); slots.set(r.attemptId, m); }
    const k = slotNo(r, snapAt(r)); m.set(k, (m.get(k) || 0) + 1);
  });
  const slotCount = (r, snap) => (Number.isInteger(r.qIndex) && r.qIndex >= 0 && slots.has(r.attemptId) ? slots.get(r.attemptId).get(slotNo(r, snap)) || 0 : 0);
  const voidedIds = new Map();
  A.forEach(a => { if (Array.isArray(a.voided)) voidedIds.set(a.attemptId, new Set(a.voided.map(v => v && v.questionId).filter(str))); });

  /* 2. 正規化 */
  const rows = [];
  const perAttempt = new Map();
  byId.forEach((r, rid) => {
    if (bad.has(rid)) { ex(r, 'conflict'); return; }
    const t = Number(r.at);
    if (t > asOf) { q.future++; ex(r, 'future'); return; }
    const a = A.get(r.attemptId) || null;
    if (a && a.status === 'abandoned') { q.abandoned++; ex(r, 'abandoned'); return; }
    let outcome = r.outcome;
    if (!OUTCOMES.includes(outcome)) { outcome = r.correct ? 'correct' : 'wrong'; q.legacyOutcome++; }
    const type = TYPE_SET.has(r.type) ? r.type : 'unknown';
    if (type === 'unknown') q.unknownType++;
    const qid = str(r.questionId) ? r.questionId : null;
    if (!qid) q.noQuestionId++;
    const qIndex = Number.isInteger(r.qIndex) ? r.qIndex : null;
    const pair = Number.isInteger(r.pair) ? r.pair : null;
    const base = { resultId: rid, senseId: r.senseId, qIndex, pair, type, questionId: qid, outcome };
    const snap = a ? snapshotFor(a, base) : null;
    if (!a) q.noAttempt++;
    else if (!snap) q.noSnapshot++;
    /* B-AUD-01：身分核對 (作廢 → 位置衝突 → Question ID／題型／字義／配對組別) */
    let snapStatus;
    if (!a || a.status !== 'submitted') snapStatus = 'no-attempt';
    else if (!snap) snapStatus = 'no-snapshot';
    else if (isVoided(voidedIds.get(r.attemptId), snap, base)) snapStatus = 'voided';
    else if (slotCount(r, snap) > 1) snapStatus = 'slot-conflict';
    else snapStatus = snapshotCheck(snap, base, typeof r.type === 'string' ? r.type : null);
    const snapOk = snapStatus === 'ok';
    if (snapStatus === 'voided') q.voidedResult++;
    else if (snapStatus === 'slot-conflict') q.slotConflict++;
    else if (snapStatus.startsWith('mismatch-')) {
      q.snapshotMismatch++;
      q[{ 'mismatch-question': 'mismatchQuestion', 'mismatch-type': 'mismatchType', 'mismatch-sense': 'mismatchSense', 'mismatch-pair': 'mismatchPair' }[snapStatus]]++;
    }
    const official = inCatalog(r.senseId);
    /* D-6：不在目前字庫再分兩種原因 (介面可合併呈現)：官方詞條仍在、但這個字義已不在目前字庫＝停用字義；詞條也不在＝未知映射 */
    const mapping = official ? 'active' : entryIds.has(entryOf(r.senseId)) ? 'retired' : 'unknown';
    if (!official) { q.notInCatalog++; if (mapping === 'retired') q.retiredSense++; else q.unknownMapping++; }
    const src = classifySource({ questionId: qid, source: r.source }, snapOk ? snap : null);
    if (src.conflict) q.sourceConflict++;
    const listening = LISTEN_SET.has(type);
    if (listening) q.listeningRows++;
    const attemptKnown = snapOk;
    const row = {
      resultId: rid,
      senseId: r.senseId,
      entryId: str(r.entryId) ? r.entryId : entryOf(r.senseId),
      attemptId: r.attemptId,
      questionId: qid,
      type,
      pair,
      at: t,
      outcome,
      source: src.source,
      level: levelOf(r.senseId),
      trusted: true,
      submitted: true,
      officialMapping: official,
      mappingStatus: mapping,
      diagnosticEligible: attemptKnown && official && !!qid && type !== 'unknown' && (!listening || listenDiag),
      voided: snapStatus === 'voided',      // 作廢題：只排除診斷證據；歷史統計依既有規則保留 (既有分析也計入這些結果列)
      abandoned: false,
      audioFailed: false,
      equivalenceKey: null,
      /* 契約以外的追溯欄位 (只讀) */
      qIndex,
      sourceDetail: src.detail,
      sourceBy: src.by,
      attemptKnown,
      snapshotStatus: snapStatus,
      audioEvidence: listening ? 'none' : null,
      quizMode: typeof r.quizMode === 'string' ? r.quizMode : null,
      style: r.mode === 'exam' ? 'exam' : 'practice',
      points: unitPoints({ outcome, type }, isMatchingSnap(snap) ? snap : null),   // 只用於與正式成績對帳，不受身分核對影響
    };
    rows.push(row);
    perAttempt.set(r.attemptId, (perAttempt.get(r.attemptId) || 0) + 1);
  });
  rows.sort((x, y) => x.at - y.at || (x.resultId < y.resultId ? -1 : x.resultId > y.resultId ? 1 : 0));
  q.kept = rows.length;
  A.forEach(a => {
    if (a.status !== 'submitted') return;
    const n = perAttempt.get(a.attemptId) || 0;
    if (!n) { at.withoutResults++; return; }
    const units = Array.isArray(a.questions) ? a.questions.reduce((s, x) => s + unitsOfQuestion(x), 0) : null;
    if (units != null && n !== units) at.partial++;
  });
  return { version: ADAPTER_VERSION, asOf, rows, excluded, quality: q, attempts: at, options: { listeningDiagnostic: listenDiag } };
}
