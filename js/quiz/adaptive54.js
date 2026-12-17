/* ==========================================================================
   Phase 5.4B 智慧選題策略模型 (純函式，正式版)
   - 依 Phase 5.4 Design v1.0 參考模型 (reference/adaptive54.cjs，5.4-design-1.0) 移植；判定規則、排序及輸出欄位與參考模型相同。
     正式版差異 (PHASE5_4B_STRATEGY_SPEC.md §2)：版本字串；題型清單取自 types.js (同 13 種)；Object.hasOwn 改為
     hasOwnProperty (舊瀏覽器相容)；另加 toBuildHints (轉成 buildQuiz 的正式組卷提示)。simulate (示範組卷) 不移植：
     正式組卷只用 builder.js buildQuiz。
   - 不讀寫任何儲存 (IndexedDB／localStorage／Cache)、不連網、不用 Math.random 或目前時間；同一輸入輸出完全相同。
   - 輸入必須先經正式 adapter (js/quiz/adapter54.js、js/quiz/strategy54.js) 以正式題庫閘門、授權政策、5.3 診斷及可信快照建立；
     模型的 verified 等旗標只是 adapter 的核對結果，不能取代組卷時的正式檢查 (buildQuiz 仍逐題核對)。
   - 輸出只是合法選題提示：senseOrder (字義順序，不是試卷)、preferType (偏好題型，軟性)、candidateOrder (同字義同題型的
     已核對候選順序)、onlyOrdered；不新增題目、不改配額、不放寬政策、不產生正式測驗。
   ========================================================================== */
import { QUIZ_TYPES } from './types.js';

export const VERSION = '5.4B-1';
export const DESIGN_VERSION = '5.4-design-1.0';
export const TYPES = Object.freeze(QUIZ_TYPES.map(t => t.key));
export const CONTEXT = Object.freeze({ custom: 'custom', mixed: 'mixed', weakness: 'mixed', retest: 'mixed', plan: 'plan' });
export const WEIGHTS = Object.freeze({ reinforce: 5, explore: 3, maintain: 2 });
const AUDIO = new Set(['listening', 'listen-spell']);
const ORIGINS = ['authored', 'derived', 'local'];
const DIFFICULTIES = ['mixed', 'B1', 'B2', 'C1'];
const RESTRICTED = ['weakness', 'retest', 'plan'];
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const validId = x => typeof x === 'string' && x.length > 0;
const finite = Number.isFinite;

/* FNV-1a 32 位元 (與參考模型相同，只用於可重現的同分決勝) */
export function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
const ids = q => (q.type === 'matching' ? q.senseIds : [q.senseId]);

/* 題型在此情境是否開放 (與 bank.questionAllowed 相同語義：題型層級開放，或非自選情境中列為沿用全部情境的題目) */
export function policyAllowed(policy, type, qid, ctx) {
  const p = policy && policy.types && own(policy.types, type) ? policy.types[type] : null;
  return !!p && (p[ctx] === true || (ctx !== 'custom' && Array.isArray(p.allContextsQuestionIds) && p.allContextsQuestionIds.includes(qid)));
}

/* 候選不可用的原因 (null＝可用)。所有必要布林值都要明確 (缺少＝不可用) */
export function reason(q, o, scope) {
  if (!q || !validId(q.id) || !TYPES.includes(q.type) || !ORIGINS.includes(q.origin)) return 'invalid-candidate';
  if (!o.types.includes(q.type)) return 'type-not-selected';
  if (!policyAllowed(o.policy, q.type, q.id, CONTEXT[o.entry])) return 'policy';
  if (q.verified !== true || q.reviewed !== true || q.active !== true || q.held !== false || q.revoked !== false) return 'unverified';
  if (q.origin === 'derived' && (!validId(q.fingerprint) || q.fingerprint !== q.currentFingerprint)) return 'fingerprint';
  if (q.origin === 'local' && q.localPermitted !== true) return 'local-unverified';
  if (q.available !== true) return 'unavailable';
  if (AUDIO.has(q.type) && o.speech !== true) return 'no-speech';
  if (o.offline && q.downloaded !== true) return 'offline';
  if (o.difficulty !== 'mixed' && (q.type !== 'gsat-mock' || q.difficulty !== o.difficulty)) return 'difficulty';
  const ss = ids(q);
  if (!Array.isArray(ss) || ss.length !== (q.type === 'matching' ? 4 : 1) || new Set(ss).size !== ss.length || !ss.every(s => scope.has(s))) return 'scope';
  return null;
}

/* 可信曝露：只取已核對、已正式交卷、未作廢、題號有效且不晚於 asOf 的紀錄；每個題號取最近一次 */
export function historyIndex(exposures, asOf) {
  const latest = new Map();
  for (const h of exposures || []) {
    if (!h || h.verified !== true || h.submitted !== true || h.voided !== false || !validId(h.id) || !finite(h.at) || h.at > asOf) continue;
    const old = latest.get(h.id);
    if (old === undefined || old < h.at) latest.set(h.id, h.at);
  }
  return latest;
}
const seenAt = (m, k) => (m.has(k) ? m.get(k) : -Infinity);

/* A-04 合法候選池輪替 (輸入必須是已核對的合法候選)：未曝露 → 最久以前曝露 → 同時才優先 Authored → 種子雜湊 → 題號 */
export function rotatePool(pool, latest, seed) {
  if (pool.length < 2) return pool.map(q => q.id);
  // 排序鍵先算好 (每個候選只算一次雜湊；比較規則與參考模型相同)
  const k = pool.map(q => ({ id: q.id, seen: seenAt(latest, q.id), au: Number(q.origin === 'authored'), h: hash(seed + '|' + q.id) }));
  return k.sort((a, b) => (a.seen - b.seen || 0) || b.au - a.au || a.h - b.h || cmp(a.id, b.id)).map(x => x.id);
}
/* 字義分群：證據足夠且弱 → 加強；證據不足 (含只有一次答錯) → 探索；證據足夠且不弱 → 維持 (到期不等於弱點) */
export function bucket(d) {
  const obs = d && d.obs;
  return obs && obs.enough === true && obs.state === 'weak' ? 'reinforce' : !(obs && obs.enough === true) ? 'explore' : 'maintain';
}
/* 群內排序：同一訊號組合才比較指數；不同組合輪流取 (不直接比較不同組合的指數) */
function orderBucket(list, seed, latestSense) {
  const groups = new Map();
  for (const d of list) {
    const k = Array.isArray(d.signals) ? [...d.signals].sort().join('|') : '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d);
  }
  // 排序鍵先算好 (每個字義只算一次；比較規則與參考模型相同)：最近答錯 → 到期 → 最久未見 → 指數高 (未知＝-1) → 種子雜湊 → 字義
  for (const [g, a] of groups) {
    const k = a.map(d => ({ d, w: Number((d.obs && d.obs.latest) === 'wrong'), due: Number(d.due === true), seen: seenAt(latestSense, d.senseId),
      ix: finite(d.index) ? d.index : -1, h: hash(seed + '|' + d.senseId), id: d.senseId }));
    k.sort((x, y) => y.w - x.w || y.due - x.due || (x.seen - y.seen || 0) || (y.ix - x.ix) || x.h - y.h || cmp(x.id, y.id));
    groups.set(g, k.map(x => x.d));
  }
  const keys = [...groups.keys()].sort();
  const out = [];
  for (let i = 0; ; i++) {
    let n = 0;
    for (const k of keys) { const d = groups.get(k)[i]; if (d) { out.push(d); n++; } }
    if (!n) break;
  }
  return out;
}
/* 題型偏好分數 6:3:1：該字義最新有效答錯題型、題型證據足夠且弱、該字義尚無此題型的可信曝露 */
function typeScore(s, t, o) {
  const last = o.latestWrongType && own(o.latestWrongType, s) ? o.latestWrongType[s] : undefined;
  const obs = o.typeObservations && own(o.typeObservations, t) ? o.typeObservations[t] : undefined;
  const seen = o.seenSenseTypes && own(o.seenSenseTypes, s) ? o.seenSenseTypes[s] : null;
  return 6 * Number(last === t) + 3 * Number(!!obs && obs.enough === true && obs.state === 'weak') + Number(!(seen || []).includes(t));
}

/*
  input：entry、types、policy {types}、confirmed、style、strategy、scope (字義)、candidates (已核對候選)、asOf、seed、size、
         speech、offline、difficulty、handoff、onlySenseIds、exposures、latestWrongType、typeObservations、seenSenseTypes
  status：invalid｜confirm-required｜invalid-handoff｜missing-restricted-scope｜delegate-retest｜delegate-plan｜delegate-legacy｜
          no-weakness-scope｜reconfirm-types｜no-eligible｜strategy-ready
*/
export function plan(input) {
  const o = { difficulty: 'mixed', ...input };
  const out = { version: VERSION, status: 'invalid', context: own(CONTEXT, o.entry) ? CONTEXT[o.entry] : null, senseOrder: [], preferType: {}, candidateOrder: {}, blocked: {}, counts: {}, reasons: {}, advice: [] };
  if (!own(CONTEXT, o.entry) || !Array.isArray(o.scope) || !Array.isArray(o.candidates) || !Array.isArray(o.types) || !o.types.length || o.types.some(t => !TYPES.includes(t))
    || !validId(o.seed) || !finite(o.asOf) || !Number.isInteger(o.size) || o.size < 1 || o.size > 200 || !DIFFICULTIES.includes(o.difficulty) || !(o.policy && o.policy.types)) return out;
  if (o.confirmed !== true) { out.status = 'confirm-required'; return out; }
  if (o.handoff === true && o.entry === 'custom' && o.types.includes('gsat-mock')) { out.status = 'invalid-handoff'; return out; }
  const restricted = RESTRICTED.includes(o.entry);
  if (restricted && !Array.isArray(o.onlySenseIds)) { out.status = 'missing-restricted-scope'; return out; }
  const restriction = new Set(o.onlySenseIds || []);
  const scope = new Map();
  for (const d of o.scope) { if (d && d.active === true && validId(d.senseId) && (!restricted || restriction.has(d.senseId))) scope.set(d.senseId, d); }
  // 結果頁精確重測、學習計畫一律交回原流程 (不排序、不替換)
  if (o.entry === 'retest') { out.status = 'delegate-retest'; return out; }
  if (o.entry === 'plan') { out.status = 'delegate-plan'; return out; }
  if (o.strategy !== 'adaptive' || o.style !== 'practice') { out.status = 'delegate-legacy'; return out; }
  if (o.entry === 'weakness' && !scope.size) { out.status = 'no-weakness-scope'; return out; }
  const counts = new Map();
  for (const q of o.candidates) { if (q && validId(q.id)) counts.set(q.id, (counts.get(q.id) || 0) + 1); }
  const eligible = [];
  for (const q of o.candidates) {
    const why = q && counts.get(q.id) > 1 ? 'duplicate-id' : reason(q, o, scope);
    if (why) { out.blocked[why] = (out.blocked[why] || 0) + 1; continue; }
    eligible.push(q);
  }
  eligible.sort((a, b) => cmp(a.id, b.id));
  const byType = new Map(), bySense = new Map(), pools = new Map();
  const latest = historyIndex(o.exposures, o.asOf), latestSense = new Map();
  for (const q of eligible) {
    byType.set(q.type, (byType.get(q.type) || 0) + 1);
    for (const sid of ids(q)) {
      if (!bySense.has(sid)) bySense.set(sid, new Set());
      bySense.get(sid).add(q.type);
      if (latest.has(q.id)) latestSense.set(sid, Math.max(seenAt(latestSense, sid), latest.get(q.id)));
    }
    const key = q.type === 'matching' ? 'matching' : q.type + '|' + q.senseId;
    if (!pools.has(key)) pools.set(key, []);
    pools.get(key).push(q);
  }
  out.counts = { candidateRows: eligible.length, distinctSenses: bySense.size, byType: Object.fromEntries(byType) };
  if (o.entry === 'custom' && o.types.some(t => !byType.has(t))) { out.status = 'reconfirm-types'; out.unavailableTypes = o.types.filter(t => !byType.has(t)); return out; }
  if (!eligible.length) { out.status = 'no-eligible'; return out; }
  const b = { reinforce: [], explore: [], maintain: [] };
  for (const sid of bySense.keys()) { const d = scope.get(sid); b[bucket(d)].push(d); }
  for (const k of Object.keys(b)) b[k] = orderBucket(b[k], o.seed, latestSense);
  // 加權公平合併 5:3:2 (字義順序前綴目標，不是試卷題數配額)；某群用完只在其餘群分配，不擴大範圍
  const cursor = { reinforce: 0, explore: 0, maintain: 0 }, chosen = { reinforce: 0, explore: 0, maintain: 0 };
  for (;;) {
    const open = Object.keys(b).filter(k => cursor[k] < b[k].length);
    if (!open.length) break;
    open.sort((x, y) => (chosen[x] + 1) / WEIGHTS[x] - (chosen[y] + 1) / WEIGHTS[y] || cmp(x, y));
    const k = open[0], d = b[k][cursor[k]++];
    chosen[k]++;
    out.senseOrder.push(d.senseId);
    out.reasons[d.senseId] = { bucket: k, latest: d.obs && d.obs.latest !== undefined ? d.obs.latest : null, due: d.due === true, signals: d.signals || [], index: finite(d.index) ? d.index : null };
    // 題型偏好：分數高 → 種子雜湊 → 題型名稱 (排序鍵先算好；規則與參考模型相同)
    const tk = [];
    for (const x of bySense.get(d.senseId)) if (x !== 'matching' && x !== 'gsat-mock') tk.push({ x, sc: typeScore(d.senseId, x, o), h: hash(o.seed + '|' + d.senseId + '|' + x) });
    if (tk.length) out.preferType[d.senseId] = tk.sort((p, q) => q.sc - p.sc || p.h - q.h || cmp(p.x, q.x))[0].x;
  }
  for (const [key, pool] of pools) out.candidateOrder[key] = rotatePool(pool, latest, o.seed);
  out.status = 'strategy-ready';
  out.onlyOrdered = restricted;
  out.prefixMix = out.senseOrder.slice(0, o.size).reduce((m, s) => { const k = out.reasons[s].bucket; m[k] = (m[k] || 0) + 1; return m; }, {});
  out.advice = ['builder-must-revalidate', 'counts-are-not-guaranteed-paper-size'];
  return out;
}

/* 預覽比較 (只比較序列內容；不是安全憑證，正式預覽權杖及重新確認屬 5.4C) */
export function samePreview(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

/* 轉成 buildQuiz 的正式組卷提示 (只有 strategy-ready 才有)。配對題、學測模擬題的特殊題池維持原組卷規則，不帶候選順序 */
export function toBuildHints(out) {
  if (!out || out.status !== 'strategy-ready') return null;
  const candidateOrder = new Map();
  for (const key of Object.keys(out.candidateOrder || {})) {
    const i = key.indexOf('|');
    const t = i > 0 ? key.slice(0, i) : '';
    if (!t || t === 'matching' || t === 'gsat-mock' || !TYPES.includes(t)) continue;
    candidateOrder.set(key, out.candidateOrder[key].slice());
  }
  const preferType = new Map();
  for (const sid of out.senseOrder) if (own(out.preferType, sid)) preferType.set(sid, out.preferType[sid]);
  return { senseOrder: out.senseOrder.slice(), preferType, candidateOrder, onlyOrdered: out.onlyOrdered === true };
}
