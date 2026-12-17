/* ==========================================================================
   Phase 5.4B 智慧選題：正式組卷橋接 (策略引擎＋adapter 的唯一進入點)
   - 一般選題永遠是預設：strategy 不是 'adaptive'、考試模式、錯題重測、學習計畫，一律在讀取任何學習歷史「之前」
     交回原流程 (delegate-*)；這些情況不載入 5.3 分析模組、不讀作答紀錄。
   - 只有學生主動選擇智慧選題的練習 (custom／mixed／weakness) 才讀取 5.3 診斷及可信曝露 (live53 記憶體快取，只讀)。
     無法取得診斷 (紀錄尚未就緒等) → diagnosis-unavailable，不靜默改用其他策略 (由畫面請學生明確選擇一般練習)。
   - 候選逐題以正式閘門建立 (bank.usable、審查狀態、Derived 授權指紋 (重新計算內容指紋並比對核心索引)、情境政策、
     語音、離線下載、難度、範圍)；模型輸出轉成 buildQuiz 的 senseOrder／preferType／candidateOrder／onlyOrdered 提示，
     仍由唯一正式組卷器 buildQuiz 逐題核對、去重、配額、計分 (本模組不組卷、不計分、不寫入)。
   - Final Hardening F54B-01：提示另帶准入憑證 admit (策略核准的每個候選題號 → builder.admissionSig 簽章)；
     buildQuiz 在智慧選題模式只出有憑證且簽章仍相同的題目 (所有出題路徑)，沒有核准候選就不出、不退回一般選題。
  - F54B-02：所有來源的憑證綁定題目內容及選題資格 (Derived 另綁定核准指紋)；候選描述、內容指紋、核准指紋及簽章
     在同一個同步快照內取得 (非同步計算內容指紋後重新快照，期間改變就重算或不核准)，不簽發不一致的憑證。
   - 不寫入 IndexedDB／localStorage／Cache Storage／FSRS，不新增策略持久化欄位 (D54-4)，不保存為下次預設 (D54-6)。
   - 呼叫前題庫要先載入 (與 buildQuiz 相同；本模組不下載題庫檔)：尚未載入且在線 → types-not-loaded (不以部分候選排序)。
   ========================================================================== */
import * as bank from './bank.js';
import { QUIZ_TYPES, TYPE_BY_KEY, DEFAULT_TYPE_POLICY } from './types.js';
import { sizeOf, typesFor, contentSig, admissionSig } from './builder.js';
import { fingerprint } from './fingerprint.js';
import * as A from './adaptive54.js';
import { modelInput } from './adapter54.js';

export const STRATEGY_VERSION = A.VERSION;
/* 不讀學習歷史就能確定的狀態 */
const FINAL_BEFORE_HISTORY = new Set(['invalid', 'confirm-required', 'invalid-handoff', 'missing-restricted-scope', 'delegate-retest', 'delegate-plan', 'delegate-legacy']);
const REVIEWED = new Set(['approved', 'auto']);
/* 與 builder.js 的 Derived 判定相同 (Derived 授權指紋閘門的適用範圍) */
export const isDerived = q => !!(q && (q.ruleId || q.origin === 'derived' || q.source === 'lexicon-auto' || q.source === 'example-auto'));

/* 目前的題型授權政策 (核心索引；沒有設定的題型用從嚴預設值)，與 bank.questionAllowed 相同來源 */
export function livePolicy() {
  const p = bank.typePolicy();
  return { types: Object.fromEntries(QUIZ_TYPES.map(t => [t.key, (p && p[t.key]) || DEFAULT_TYPE_POLICY[t.key]])) };
}

/* 內容指紋 (SHA-256) 快取 (F54B-01)：記錄「計算時的內容簽章」c；只有目前內容簽章相同才沿用 (同一物件原地修改
   → 重新計算；題庫重新載入是新物件 → 重新計算)。核准指紋 (核心索引) 每次在快照內即時讀取，不快取。
   - 全域快取 fpMemo (只用於正式指紋函式)：以題目物件為鍵 (WeakMap)。
   - 本次呼叫的暫存 pre (F54B-03)：以 (題號, 內容簽章) 為鍵，不以物件身分為鍵。bank.withReview 在實際審查狀態與題庫檔案不同時
     (本機／已發布審查決定) 每次讀取都回傳內容相同的新物件；以物件為鍵時下一輪快照找不到上一輪的結果 → 合法題被誤擋。
     內容簽章涵蓋題目全部欄位 (含題號、審查狀態)，同題號不同內容 → 不同鍵、各自計算；不只依題號沿用，也不以核准指紋代替。
     內容簽章與准入憑證是同一個函式 (builder.contentSig)，此鍵不增加准入憑證以外的信任假設。 */
const fpMemo = new WeakMap();
const preGet = (pre, q, csig) => { const s = pre.get(q.questionId); return s ? s.get(csig) : undefined; };
const preSet = (pre, q, m) => { let s = pre.get(q.questionId); if (!s) pre.set(q.questionId, (s = new Map())); s.set(m.c, m); };
const known = (q, csig, fpFn, pre) => {
  const m = preGet(pre, q, csig) || (fpFn === fingerprint ? fpMemo.get(q) : null);
  return m && m.c === csig ? m : null;
};
/* 非同步預先計算內容指紋 (F54B-02 B)：記錄呼叫當時的內容簽章 c (正式指紋函式在第一個 await 之前同步取內容)；
   計算期間內容若改變，下一輪快照的內容簽章 ≠ c → 視為未知、重新計算 */
async function prefetch(qs, fpFn, pre) {
  for (const q of qs) {
    const c = contentSig(q);
    if (known(q, c, fpFn, pre)) continue;
    const fp = await fpFn(q);
    const m = { c, fp };
    preSet(pre, q, m);
    if (fpFn === fingerprint) fpMemo.set(q, m);
  }
}

/* 候選描述 (旗標全部來自正式閘門；PHASE5_4B_STRATEGY_SPEC.md §3)。同步：只用快照當下的內容簽章、核准指紋及已算好的內容指紋 */
function describe(q, type, { origin, available, downloaded, active }, { fpFn, pre, sigs, need, fpOn }) {
  const st = q.reviewStatus;
  const derived = origin === 'derived';
  const csig = contentSig(q);
  const approved = derived ? bank.fingerprintOf(q.questionId) || null : undefined;
  const cur = derived && fpOn ? approved : null;
  const d = {
    id: q.questionId, type, origin,
    verified: bank.usable(q), reviewed: REVIEWED.has(st), active: active && q.validationStatus !== 'failed',
    held: st === 'pending', revoked: st === 'rejected' || (derived && !cur),
    available: available === true, downloaded: downloaded === true,
  };
  if (type === 'matching') d.senseIds = Array.isArray(q.pairs) ? q.pairs.map(p => p.senseId) : [];
  else d.senseId = q.senseId;
  if (derived) {
    d.currentFingerprint = cur || null;
    const m = cur ? known(q, csig, fpFn, pre) : null;
    d.fingerprint = m ? m.fp : null;           // 未知 (內容改變或尚未計算) → null＝指紋不符，不核准
    if (cur && !m) need.push(q);
  }
  sigs.set(q.questionId, admissionSig(q, csig, approved));
  if (origin === 'local') d.localPermitted = bank.usable(q) && !!(q.local === true);
  if (type === 'gsat-mock') d.difficulty = q.difficulty || null;
  return d;
}

/* 一次同步快照：以正式閘門列出範圍內、所選題型的全部候選並描述、簽章 (期間沒有 await，內容、內容指紋、核准指紋、
   題庫載入狀態屬於同一狀態)。need：需要 (重新) 計算內容指紋的 Derived 候選 */
function snapshotOf({ scope, types, activeIds, offline }, fpFn, pre) {
  const ids = new Set(scope.map(x => x.s.senseId));
  const levels = [...new Set(scope.map(x => x.s.ceecLevel))].sort((a, b) => a - b);
  const out = [], notLoaded = [], offlineSenses = {}, sigs = new Map(), need = [];
  const fpOn = bank.hasFingerprints();
  const ctx = { fpFn, pre, sigs, need, fpOn };
  const desc = (q, type, o) => out.push(describe(q, type, o, ctx));
  const miss = (type, level) => { if (!notLoaded.some(x => x.type === type && x.level === level)) notLoaded.push({ type, level }); };
  for (const type of types) {
    if (!TYPE_BY_KEY[type]) continue;
    if (type === 'gsat-mock') {
      if (!bank.mockReady(levels)) levels.forEach(l => { if (!bank.mockReady([l])) miss(type, l); });
      for (const q of bank.mockAll()) {
        if (q.questionType !== 'gsat-mock' || !ids.has(q.senseId)) continue;
        desc(q, type, { origin: 'authored', available: true, downloaded: true, active: activeIds.has(q.senseId) });
      }
      for (const q of bank.teacherAll()) {
        if (q.questionType !== 'gsat-mock' || !ids.has(q.senseId)) continue;
        desc(q, type, { origin: 'local', available: true, downloaded: true, active: activeIds.has(q.senseId) });
      }
      continue;
    }
    if (type === 'matching') {
      const listed = new Set(bank.matchingIndex());
      const loaded = bank.typeLoaded('matching') ? bank.autoCandidatesOf('matching') : [];
      const have = new Set(loaded.map(q => q.questionId));
      for (const qid of bank.matchingIndex(ids)) if (!have.has(qid)) levels.forEach(l => { if (!bank.typeLoaded('matching', l)) miss(type, l); });
      for (const q of loaded) {
        if (!Array.isArray(q.pairs) || !q.pairs.some(p => ids.has(p.senseId))) continue;
        desc(q, type, { origin: isDerived(q) ? 'derived' : 'authored', available: listed.has(q.questionId), downloaded: true, active: q.pairs.every(p => activeIds.has(p.senseId)) });
      }
      continue;
    }
    for (const x of scope) {
      const sid = x.s.senseId, lv = x.s.ceecLevel;
      if (!bank.typeLoaded(type, lv)) {
        if (bank.hasAuto(sid, type)) { if (offline) offlineSenses[type] = (offlineSenses[type] || 0) + 1; else miss(type, lv); }
        continue;
      }
      const available = bank.hasAuto(sid, type);
      for (const q of bank.autoCandidates(type, sid)) {
        desc(q, type, { origin: isDerived(q) ? 'derived' : 'authored', available, downloaded: true, active: activeIds.has(sid) });
      }
    }
    for (const q of bank.teacherAll()) {
      if (q.questionType !== type || !ids.has(q.senseId)) continue;
      desc(q, type, { origin: 'local', available: true, downloaded: true, active: activeIds.has(q.senseId) });
    }
  }
  return { candidates: out, notLoaded, offlineSenses, sigs, need };
}

/*
  以正式閘門列出範圍內、所選題型的全部候選 (F54B-02 B：兩階段)。
  1. 同步快照；Derived 內容指紋都已知 (暖快取) → 直接回傳，期間沒有任何 await
  2. 否則非同步計算缺少的內容指紋，再取一次完整同步快照 (重新讀取內容、核准指紋、載入狀態)；期間有改變 → 再計算，
     最多 FP_ROUNDS 輪；仍無法確定的 Derived 候選內容指紋＝null (指紋不符，不核准、不簽發可用的憑證)
  回傳的描述與准入簽章 sigs 一律出自最後一次同步快照 (同一有效狀態)。
  scope：[{ s, e }]；types：模型題型；activeIds：目前字庫有效字義；offline：離線 (未下載的分檔不能用)
  回傳 { candidates, notLoaded:[{type, level}], offlineSenses:{type: 字義數}, sigs: Map(題號 → 准入簽章) }
*/
const FP_ROUNDS = 3;
export async function candidatesFor({ scope, types, activeIds, offline = false, fpFn = fingerprint }) {
  const pre = new Map(), ctx = { scope, types, activeIds, offline };
  let s = snapshotOf(ctx, fpFn, pre);
  for (let r = 0; r < FP_ROUNDS && s.need.length; r++) {
    await prefetch(s.need, fpFn, pre);
    s = snapshotOf(ctx, fpFn, pre);
  }
  const { need, ...rest } = s;
  return { ...rest, unresolved: need.length };
}

/* 入口 → 測驗設定 mode (與 views/quiz.js 及 entry53 相同) */
const MODE_OF = { custom: 'custom', mixed: 'mixed', weakness: 'weakness', retest: 'retest', plan: 'mixed' };

/*
  智慧選題策略 (唯讀)。
  opts：entry (custom｜mixed｜weakness｜retest｜plan)、strategy ('legacy' 預設｜'adaptive')、confirmed、handoff、
        cfg (測驗設定)、scope (scopeSenses 結果)、avail (availability 結果)、seed (本份測驗種子，與 buildQuiz 相同)、
        asOf (凍結時間，必填)、onlySenseIds (weakness 的既有弱點字義；retest／plan 交回原流程)、speech、offline、
        evidence (測試用：asOf → { catalog, rows, diag }；未提供時讀 live53.evidenceNow)
  回傳 { version, status, delegated, plan (模型輸出), hints (buildQuiz 提示；只有 strategy-ready 才有), info }
*/
export async function adaptivePlan(opts = {}) {
  const { entry, strategy = 'legacy', confirmed = false, handoff = false, cfg, scope = [], avail = null, seed, asOf, onlySenseIds, speech = false, offline = false } = opts;
  const style = cfg && cfg.style === 'exam' ? 'exam' : (cfg && cfg.style) || 'practice';
  const mode = MODE_OF[entry];
  const types = !cfg || !mode ? [] : entry === 'custom' ? (cfg.types || []).slice() : avail ? typesFor({ ...cfg, mode }, avail, null) : [];
  const base = {
    entry, types, policy: livePolicy(), confirmed: confirmed === true, style, strategy, scope: [], candidates: [], asOf, seed,
    size: cfg ? sizeOf(cfg) : NaN, speech: speech === true, offline: offline === true, difficulty: (cfg && cfg.difficulty) || 'mixed', handoff: handoff === true,
    ...(Array.isArray(onlySenseIds) ? { onlySenseIds: onlySenseIds.slice() } : {}),
  };
  const res = (status, extra = {}) => ({ version: STRATEGY_VERSION, status, delegated: status.startsWith('delegate-'), plan: null, hints: null, info: {}, ...extra });
  /* 1. 不讀學習歷史就能決定的情況 (同一模型判定，不另寫規則) */
  const pre = A.plan(base);
  if (FINAL_BEFORE_HISTORY.has(pre.status)) return res(pre.status, { plan: pre });
  /* 2. 主動啟用的智慧練習：讀取 5.3 診斷與可信快照 (只讀) */
  let ev = null;
  if (typeof opts.evidence === 'function') ev = opts.evidence(asOf);
  else ev = (await import('../analytics/live53.js')).evidenceNow({ asOf });
  if (!ev || !ev.diag || !Array.isArray(ev.rows) || !Array.isArray(ev.catalog)) return res('diagnosis-unavailable');
  /* 3. 候選 (正式閘門) */
  const activeIds = new Set(ev.catalog.filter(x => x && x.active !== false).map(x => x.senseId));
  const c = await candidatesFor({ scope, types, activeIds, offline: base.offline, fpFn: opts.fpFn || fingerprint });
  if (c.notLoaded.length && !base.offline) return res('types-not-loaded', { info: { notLoaded: c.notLoaded } });
  /* 4. 模型 */
  const input = modelInput({ base, scope, evidence: ev, candidates: c.candidates });
  const out = A.plan(input);
  if (Object.keys(c.offlineSenses).length) out.blocked['offline-not-downloaded'] = Object.values(c.offlineSenses).reduce((a, b) => a + b, 0);
  /* 5. 准入憑證 (F54B-01／F54B-02)：模型核准的每個候選 (含配對題、學測模擬題特殊池) → 最後同步快照的簽章 (步驟 4、5 沒有 await) */
  const hints = A.toBuildHints(out);
  if (hints) hints.admit = new Map(Object.values(out.candidateOrder).flat().map(id => [id, c.sigs.get(id)]));
  return res(out.status, {
    plan: out, hints,
    info: { algorithmVersion: ev.algorithmVersion || null, candidates: c.candidates.length, exposures: input.exposures.length, scope: input.scope.length, offlineSenses: c.offlineSenses, unresolvedFingerprints: c.unresolved },
  });
}
