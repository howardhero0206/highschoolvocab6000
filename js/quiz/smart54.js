/* ==========================================================================
   Phase 5.4C 智慧選題學生端流程 (預覽、確認、即時重算；只在記憶體)
   - 依 Student Integration Design v1.0.1 FINAL ALIGNED §4～§6 及工程交接包強制條件 C-2～C-6。
   - 只有練習模式的自選題型 (custom)、混合題型 (mixed)、個人弱點測驗 (weakness) 提供智慧選題；考試、錯題重測、
     學習計畫一律沿用原流程 (畫面不呼叫本模組)。一般選題是預設，本模組不保存選擇 (D54-4／D54-6)。
   - 學生明確選擇智慧選題並按「預覽智慧選題」後才呼叫正式策略 (strategy54.adaptivePlan；confirmed＝學生同意以本機紀錄計算預覽，
     不是同意開始測驗)。明確智慧意圖必須取得本次策略產出的 hints.admit 與 hints.candidateOrder 兩個 Map；缺少、null、一般物件、
     JSON 復原等 → invalid-hints，不呼叫組卷器、不回一般選題 (C-3、CUI-59／60)。
   - 預覽以唯一正式組卷器 buildQuiz 唯讀預組卷 (同一 seed)，得到本次可出 K 題 (不足時 short，需學生明確接受；0 題 empty 不能開始)。
     預覽資料只有總數 (合法候選、可用字義、K、字義排序目標組別、各級字義)，不含題號、字詞、題幹或答案 (UI54-02)。
   - 權杖 (tokenOf)：完整有序試卷快照、策略提示 (字義順序、偏好題型、候選順序、准入憑證)、題型政策、可用狀態、學習紀錄版本、
     seed、asOf、語音／離線、設定。開始前以同一 seed／asOf 即時重算並逐字比對 (不是只比題數或題號集合)；權杖不是授權憑證，
     重新通過正式閘門 (策略＋組卷器准入核對) 才是。
   - 不寫入任何本機儲存、FSRS 或學習紀錄；不改策略、准入、組卷器 (5.4A／5.4B 已結案的引擎原樣使用)。
   ========================================================================== */
import { buildQuiz, sizeOf } from './builder.js';
import * as bank from './bank.js';
import { dayIndex } from '../srs/time.js';
import { isAnswered } from './scoring.js';

export const SMART_VERSION = '5.4C-1';
export const MAX_CHANGES = 3;                 // UI54-05：預覽連續失效 3 次就停止
export const SMART_ENTRIES = Object.freeze(['custom', 'mixed', 'weakness']);
export const GROUPS = Object.freeze(['reinforce', 'explore', 'maintain']);

/* 這個設定是否提供智慧選題 (null＝沿用原本的選題方式) */
export function smartEntryOf(cfg) {
  return cfg && cfg.style === 'practice' && SMART_ENTRIES.includes(cfg.mode) ? cfg.mode : null;
}

/* 策略狀態 → 畫面類別 (未知或不應出現的狀態一律 unavailable：不開始) */
const KIND = {
  'diagnosis-unavailable': 'diagnosis-unavailable', 'types-not-loaded': 'types-not-loaded', 'no-weakness-scope': 'no-weakness-scope',
  'no-eligible': 'no-eligible', 'reconfirm-types': 'reconfirm-types',
};
export function kindOf(status) { return Object.prototype.hasOwnProperty.call(KIND, status) ? KIND[status] : 'unavailable'; }

/* 明確智慧意圖的提示檢查 (Map 型態是必要條件，不是充分條件：組卷器仍逐題核對准入) */
export function hintsProblem(res) {
  if (!res || res.status !== 'strategy-ready') return 'not-ready';
  const h = res.hints;
  if (!h || typeof h !== 'object') return 'missing-hints';
  if (!(h.admit instanceof Map)) return 'missing-admission';
  if (!(h.candidateOrder instanceof Map)) return 'missing-order';
  if (!(h.preferType instanceof Map) || !Array.isArray(h.senseOrder)) return 'invalid-hints';
  if (!h.admit.size) return 'empty-admission';
  return null;
}

const paperSenses = q => (q.type === 'matching' && Array.isArray(q.pairs) ? q.pairs.map(p => p.senseId) : [q.senseId]);
const levelOf = (data, sid) => { const s = data && data.senseById ? data.senseById.get(sid) : null; return s && Number.isInteger(s.ceecLevel) ? s.ceecLevel : null; };
const zeroGroups = () => ({ reinforce: 0, explore: 0, maintain: 0 });

/* 預覽總數 (不含題號、字詞) */
export function summaryOf(res, built, data, requested) {
  const plan = res.plan || {};
  const counts = plan.counts || {};
  const order = Array.isArray(plan.senseOrder) ? plan.senseOrder : [];
  const reasons = plan.reasons || {};
  const groups = zeroGroups();
  for (const [k, n] of Object.entries(plan.prefixMix || {})) if (GROUPS.includes(k)) groups[k] = n;
  const avail = new Map(), cov = new Map();
  for (const sid of order) { const l = levelOf(data, sid); if (l) avail.set(l, (avail.get(l) || 0) + 1); }
  const covered = new Set(built.questions.flatMap(paperSenses));
  for (const sid of covered) { const l = levelOf(data, sid); if (l) cov.set(l, (cov.get(l) || 0) + 1); }
  const levels = [...new Set([...avail.keys(), ...cov.keys()])].sort((a, b) => a - b).map(level => ({ level, available: avail.get(level) || 0, covered: cov.get(level) || 0 }));
  const rejected = (built.admission && built.admission.rejected) || {};
  const blocked = plan.blocked || {};
  return {
    candidates: counts.candidateRows || 0, senses: counts.distinctSenses || 0, k: built.questions.length, requested,
    groups, levels,
    cold: order.length > 0 && order.every(sid => reasons[sid] && reasons[sid].bucket === 'explore'),
    unverified: ((res.info && res.info.unresolvedFingerprints) || 0) + (rejected.stale || 0),
    unavailable: ['unverified', 'fingerprint', 'local-unverified', 'duplicate-id'].reduce((n, k) => n + (blocked[k] || 0), 0),
  };
}

/* 權杖組成 (完整內容；Map 依鍵排序) */
const entries = m => [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
export function tokenParts(r) {
  const h = r.res.hints;
  return {
    v: SMART_VERSION, inputs: r.inputs,
    status: r.res.status, strategyVersion: r.res.version || null, info: r.res.info || null,
    counts: (r.res.plan && r.res.plan.counts) || null, blocked: (r.res.plan && r.res.plan.blocked) || null,
    hints: { senseOrder: h.senseOrder, preferType: entries(h.preferType), candidateOrder: entries(h.candidateOrder), admit: entries(h.admit), onlyOrdered: h.onlyOrdered === true },
    paper: r.built.questions, target: r.built.target, admission: r.built.admission,
  };
}
export function tokenOf(parts) { return JSON.stringify(parts); }

/* 一次智慧選題計算 (預覽與開始前即時重算共用；同一輸入 → 同一權杖)。
   strategy：正式 strategy54 模組 (測試可注入)；evidence／fpFn：測試用 (正式畫面不傳)；stateVersion：學習紀錄版本 (analytics engine)；
   build：正式 buildQuiz (測試可注入以證明無效提示時不被呼叫) */
export async function computeSmart({ data, cfg, scope, avail, entry, onlySenseIds = null, seed, asOf, speech = false, offline = false, strategy, evidence = null, fpFn = null, stateVersion = null, build = buildQuiz }) {
  const inputs = {
    entry, cfg, onlySenseIds: Array.isArray(onlySenseIds) ? onlySenseIds.slice() : null, seed, asOf, stateVersion, speech: speech === true, offline: offline === true,
    policy: bank.typePolicy ? bank.typePolicy() : null,
    avail: avail && avail.byType ? Object.fromEntries(Object.entries(avail.byType).map(([t, a]) => [t, a ? { q: a.questions || 0, r: a.reason || null } : null])) : null,
  };
  /* CUI-06：弱點測驗的範圍就是弱點字義 (學生端只帶這些字義)。沒有弱點字義或都不在範圍內 → 空範圍，不改找全庫、不呼叫策略及組卷器。
     弱點範圍缺少 (不是陣列) 不算空範圍，交由策略 fail-closed。 */
  if (entry === 'weakness' && Array.isArray(onlySenseIds)) {
    const only = new Set(onlySenseIds);
    if (!only.size || !(Array.isArray(scope) ? scope : []).some(x => x && x.s && only.has(x.s.senseId))) {
      return { kind: 'no-weakness-scope', status: 'no-weakness-scope', res: null, inputs, unavailableTypes: [], notLoaded: [] };
    }
  }
  let res;
  try {
    res = await strategy.adaptivePlan({
      entry, strategy: 'adaptive', confirmed: true, handoff: false, cfg, scope, avail, seed, asOf,
      ...(Array.isArray(onlySenseIds) ? { onlySenseIds } : {}), speech: speech === true, offline: offline === true,
      ...(evidence ? { evidence } : {}), ...(fpFn ? { fpFn } : {}),
    });
  } catch (e) { return { kind: 'error', error: String((e && e.message) || e), inputs }; }
  const status = res && res.status;
  if (status !== 'strategy-ready') {
    return { kind: kindOf(status), status: status || null, res, inputs,
      unavailableTypes: (res && res.plan && res.plan.unavailableTypes) || [], notLoaded: (res && res.info && res.info.notLoaded) || [] };
  }
  const why = hintsProblem(res);
  if (why) return { kind: 'invalid-hints', reason: why, res, inputs };
  const h = res.hints;
  let built;
  try {
    built = build({ data, cfg, scope, avail, seed, senseOrder: h.senseOrder, preferType: h.preferType, candidateOrder: h.candidateOrder, admit: h.admit, onlyOrdered: h.onlyOrdered === true });
  } catch (e) { return { kind: 'error', error: String((e && e.message) || e), res, inputs }; }
  if (!built || !Array.isArray(built.questions) || !built.admission || built.admission.error !== null) {
    return { kind: 'invalid-hints', reason: (built && built.admission && built.admission.error) || 'no-admission-report', res, inputs };
  }
  const requested = sizeOf(cfg);
  const K = built.questions.length;
  const r = { kind: K === 0 ? 'empty' : K < requested ? 'short' : 'ready', res, built, K, requested, inputs };
  r.model = summaryOf(res, built, data, requested);
  r.token = tokenOf(tokenParts(r));
  return r;
}

/* 可以開始：滿卷，或學生已明確接受的短卷 (K＞0) */
export function canStart(r, { acceptShort = false } = {}) {
  return !!r && (r.kind === 'ready' || (r.kind === 'short' && acceptShort === true && r.K > 0)) && typeof r.token === 'string';
}
export function sameDay(a, b) { return dayIndex(a) === dayIndex(b); }

/* R-1／I40 暖預覽 (Howard 2026-12-18 00:06 台北授權效能優化；門檻不變、不弱化准入核對)：
   同一頁再次按「預覽智慧選題」時，學習紀錄版本與上一次計算相同、同一天、10 分鐘內 → 沿用上一次的分析時間 asOf，
   5.3 診斷記憶體快取 (鍵含 asOf) 因此命中，不重算全部作答紀錄。與開始前即時重驗沿用預覽 asOf 的規則一致 (同一天、版本不變)，
   另加 10 分鐘上限，避免長時間閒置後仍以舊時間預覽。版本改變 (交卷、匯入、筆記、其他分頁更新等)、跨日、超過上限、
   時鐘倒退、沒有上一次或版本不明 → 現在時間。只決定分析時間；策略、候選、准入憑證、組卷器、權杖比對都不變。
   last：{ asOf, version } (上一次計算的分析時間與當時的學習紀錄版本)；version：現在的學習紀錄版本 */
export const ASOF_REUSE_MS = 10 * 60 * 1000;
export function reuseAsOf(last, now, version) {
  if (!last || !Number.isFinite(last.asOf) || typeof version !== 'number' || last.version !== version) return now;
  if (now < last.asOf || now - last.asOf > ASOF_REUSE_MS || !sameDay(last.asOf, now)) return now;
  return last.asOf;
}
/* R-1 複驗 (a415d5d HOLD，跨分頁交卷)：一次計算是否代表「這個分析時間的完整學習紀錄」。
   v0＝選定分析時間當下的學習紀錄版本；end＝計算完成時的版本 (版本只會遞增)。等待題庫載入或計算期間有新紀錄
   (交卷、其他分頁同步、匯入、筆記等) → 版本改變 → 這次計算的時間與版本一起失效 (不可沿用、不可直接開始)，
   要以新的快照及現在時間重新計算。結果帶的 stateVersion (載入後讀取) 也必須是 v0 */
export function stableRun(v0, r, end) {
  if (typeof v0 !== 'number' || end !== v0) return false;
  const v = r && r.inputs ? r.inputs.stateVersion : undefined;
  return v === undefined || v === v0;
}
/* 開始前即時重驗的分析時間：預覽 s ({ asOf, v }) 的分析時間只在同一天、且學習紀錄版本仍是預覽計算時的版本才沿用；
   否則用現在時間 (舊預覽失效，重新預覽並請學生再確認，不直接開始) */
export function confirmAsOf(s, now, version) {
  return s && Number.isFinite(s.asOf) && typeof version === 'number' && s.v === version && sameDay(s.asOf, now) ? s.asOf : now;
}

/* ------------------------------ 結果頁摘要 (UI54-03：只在本次記憶體) ------------------------------ */
export function paperMemo(r, data) {
  const reasons = (r.res.plan && r.res.plan.reasons) || {};
  const senses = new Map();
  for (const q of r.built.questions) for (const sid of paperSenses(q)) if (!senses.has(sid)) senses.set(sid, { b: (reasons[sid] && reasons[sid].bucket) || 'other', l: levelOf(data, sid) });
  return { questions: r.built.questions.length, senses: senses.size, bySense: senses, version: SMART_VERSION };
}
function tally(memo, sids) {
  const groups = { ...zeroGroups(), other: 0 }, lv = new Map();
  for (const sid of sids) {
    const x = memo.bySense.get(sid);
    if (!x) continue;
    groups[x.b] = (groups[x.b] || 0) + 1;
    if (x.l) lv.set(x.l, (lv.get(x.l) || 0) + 1);
  }
  return { senses: [...sids].filter(s => memo.bySense.has(s)).length, groups, levels: [...lv.entries()].sort((a, b) => a[0] - b[0]).map(([level, n]) => ({ level, n })) };
}
/* Final Hardening (F54C-06)：實際有效作答＝正式計分的逐題／逐 pair 有效作答 (scoring.isAnswered；配對題只計有選擇的 pair，
   全 null／空陣列為 0；拼寫只有空白不算)；只影響這份摘要的字義數，成績計算不變 */
function answeredSenses(q, a) {
  if (!q || !isAnswered(q, a)) return [];
  if (q.type === 'matching' && Array.isArray(q.pairs)) return q.pairs.filter((p, k) => a.value[k] !== null && a.value[k] !== undefined).map(p => p.senseId);
  return [q.senseId];
}
export function resultSummary(memo, attempt, data) {
  void data;
  const all = new Set(memo.bySense.keys());
  const done = new Set();
  (attempt.questions || []).forEach((q, i) => answeredSenses(q, (attempt.answers || [])[i]).forEach(s => done.add(s)));
  return { covered: tally(memo, all), answered: tally(memo, done), questions: memo.questions, kept: (attempt.questions || []).length };
}
