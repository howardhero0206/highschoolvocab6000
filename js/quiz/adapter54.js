/* ==========================================================================
   Phase 5.4B 智慧選題 adapter (純函式)：把正式資料轉成策略模型 (adaptive54.js) 的輸入
   - 診斷證據：直接採用 Phase 5.3 diagnose53 的結果 (30 天、字義 3 題／2 次、題型 10／3／5、Q/R/S、D-1 聽力)，不另算、不改門檻。
   - 可信曝露：adapter53 的作答結果列中，與已交卷測驗快照核對一致 (snapshotStatus＝ok) 且非作廢的題目；
     正式交卷但未作答也算「已見題」(只用於避免重複，不是診斷證據)；放棄、草稿、作廢、缺題號、快照不符一律不算。
   - 候選旗標的正式對應 (PHASE5_4B_STRATEGY_SPEC.md §3) 由 strategy54.js 以 bank／builder 正式閘門取得；這裡只組合。
   - 不讀寫任何儲存、不連網、不改輸入 (結果列與診斷物件是 live53 記憶體快取共用的，只讀)。
   ========================================================================== */
const str = x => typeof x === 'string' && x.length > 0;

/* 可信曝露列：已核對快照、已交卷、未作廢、未放棄、有題號 (未作答也算) */
export function trustedExposureRow(r) {
  return !!r && r.snapshotStatus === 'ok' && r.attemptKnown === true && r.trusted === true && r.submitted === true
    && r.voided !== true && r.abandoned !== true && str(r.questionId) && str(r.senseId) && Number.isFinite(r.at);
}
/* 曝露紀錄 (模型 historyIndex 的輸入)：配對題以配對題題號 (母題) 計 */
export function exposuresOf(rows) {
  const out = [];
  for (const r of rows || []) {
    if (!trustedExposureRow(r)) continue;
    out.push({ id: r.questionId, at: r.at, verified: true, submitted: true, voided: false });
  }
  return out;
}
/* 字義已有可信曝露的題型 (排序後的陣列；不晚於 asOf) */
export function seenSenseTypesOf(rows, asOf) {
  const m = new Map();
  for (const r of rows || []) {
    if (!trustedExposureRow(r) || r.at > asOf) continue;
    let s = m.get(r.senseId);
    if (!s) { s = new Set(); m.set(r.senseId, s); }
    s.add(r.type);
  }
  const out = {};
  for (const [sid, s] of m) out[sid] = [...s].sort();
  return out;
}
/* 字義最新有效答錯題型：5.3 字義診斷證據 (已去重、30 天、未作答與 D-1 聽力不算) 中最近一筆答錯的題型 */
export function latestWrongTypeOf(diag, rows) {
  const out = {};
  if (!diag || !Array.isArray(diag.senses)) return out;
  const need = new Set();
  for (const d of diag.senses) if (d && d.obs && d.obs.n > 0 && Array.isArray(d.obs.evidenceIds)) d.obs.evidenceIds.forEach(id => need.add(id));
  if (!need.size) return out;
  const byId = new Map();
  for (const r of rows || []) if (r && need.has(r.resultId) && !byId.has(r.resultId)) byId.set(r.resultId, r);
  for (const d of diag.senses) {
    const ev = d && d.obs && Array.isArray(d.obs.evidenceIds) ? d.obs.evidenceIds : [];
    for (let i = ev.length - 1; i >= 0; i--) {
      const r = byId.get(ev[i]);
      if (r && r.outcome === 'wrong' && r.senseId === d.senseId) { out[d.senseId] = r.type; break; }
    }
  }
  return out;
}
/* 題型觀察 (5.3 完整題型觀察，只取證據是否足夠與狀態) */
export function typeObservationsOf(diag) {
  const out = {};
  for (const x of (diag && diag.types) || []) if (x && str(x.type) && x.obs) out[x.type] = { enough: x.obs.enough === true, state: x.obs.state };
  return out;
}
/* 模型的字義範圍：正式 scopeSenses 範圍 ([{ s, e }]) ＋ 5.3 診斷。不在目前字庫＝停用 (active false)；
   字庫有但診斷沒有＝證據不足 (不填假 Q／指數)。級別用官方 CEEC 級別，不用學生自評熟悉度 */
const INSUFFICIENT = Object.freeze({ enough: false, state: 'insufficient', latest: null });
export function scopeOf(scope, diag, catalogIds) {
  const byId = new Map();
  for (const d of (diag && diag.senses) || []) if (d && str(d.senseId) && !byId.has(d.senseId)) byId.set(d.senseId, d);
  const out = [];
  for (const x of scope || []) {
    const s = x && x.s;
    if (!s || !str(s.senseId)) continue;
    const d = byId.get(s.senseId);
    out.push({
      senseId: s.senseId, entryId: (x.e && x.e.entryId) || s.entryId || null, active: catalogIds.has(s.senseId), ceecLevel: s.ceecLevel,
      obs: d ? { enough: d.obs.enough === true, state: d.obs.state, latest: d.obs.latest === undefined ? null : d.obs.latest } : { ...INSUFFICIENT },
      signals: d && Array.isArray(d.signals) ? d.signals.slice() : [], index: d && Number.isFinite(d.index) ? d.index : null, due: !!(d && d.due === true),
    });
  }
  return out;
}
/* R-1／I40 暖預覽 (Howard 2026-12-18 00:06 台北授權效能優化)：只依 5.3 結果列 (及 asOf／診斷) 計算的部分，
   同一份結果列陣列只計算一次。結果列與診斷是 live53 記憶體快取共用的物件 (同一資料版本、同一 asOf 才是同一物件；
   資料改變就是新的陣列)，呼叫端只讀；模型 (adaptive54.plan) 也只讀這些輸入。結果與原函式完全相同。
   rows → { exposures, seen: Map(asOf → 已見題型), latest: WeakMap(診斷 → 最新答錯題型) } */
const rowMemo = new WeakMap();
function rowsMemo(rows) {
  if (!Array.isArray(rows)) return null;
  let m = rowMemo.get(rows);
  if (!m) { m = { exposures: null, seen: new Map(), latest: new WeakMap() }; rowMemo.set(rows, m); }
  return m;
}
function seenOf(m, rows, asOf) {
  if (!m) return seenSenseTypesOf(rows, asOf);
  if (!m.seen.has(asOf)) { if (m.seen.size >= 8) m.seen.clear(); m.seen.set(asOf, seenSenseTypesOf(rows, asOf)); }
  return m.seen.get(asOf);
}
function latestOf(m, diag, rows) {
  if (!m || !diag || typeof diag !== 'object') return latestWrongTypeOf(diag, rows);
  if (!m.latest.has(diag)) m.latest.set(diag, latestWrongTypeOf(diag, rows));
  return m.latest.get(diag);
}

/* 模型輸入 (evidence：{ catalog, rows, diag }；candidates：strategy54 以正式閘門建立的候選) */
export function modelInput({ base, scope, evidence, candidates }) {
  const ids = new Set((evidence.catalog || []).filter(x => x && x.active !== false).map(x => x.senseId));
  const m = rowsMemo(evidence.rows);
  return {
    ...base,
    scope: scopeOf(scope, evidence.diag, ids),
    candidates,
    exposures: m ? (m.exposures || (m.exposures = exposuresOf(evidence.rows))) : exposuresOf(evidence.rows),
    latestWrongType: latestOf(m, evidence.diag, evidence.rows),
    typeObservations: typeObservationsOf(evidence.diag),
    seenSenseTypes: seenOf(m, evidence.rows, base.asOf),
  };
}
