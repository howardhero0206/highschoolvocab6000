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

/* 內容指紋快取 (F54B-01)：以題目物件為鍵，並記錄計算當時的內容簽章 (contentSig，同步)；每次使用前重新算簽章比對，
   內容改變 (含同一物件原地修改) → 重新計算 SHA-256；題庫重新載入是新物件 → 重新計算。核准指紋 (核心索引) 每次即時讀取，不快取。
   測試注入的指紋函式不經快取。 */
const fpMemo = new WeakMap();
async function contentFp(q, fn, csig) {
  if (fn !== fingerprint) return fn(q);
  const m = fpMemo.get(q);
  if (m && m.c === csig) return m.fp;
  const v = await fn(q);
  fpMemo.set(q, { c: csig, fp: v });
  return v;
}

/* 候選描述 (旗標全部來自正式閘門；PHASE5_4B_STRATEGY_SPEC.md §3) */
async function describe(q, type, { origin, available, downloaded, active, fpFn, sigs }) {
  const st = q.reviewStatus;
  const derived = origin === 'derived';
  const fpOn = bank.hasFingerprints();
  const cur = derived ? (fpOn ? bank.fingerprintOf(q.questionId) : null) : undefined;
  const d = {
    id: q.questionId, type, origin,
    verified: bank.usable(q), reviewed: REVIEWED.has(st), active: active && q.validationStatus !== 'failed',
    held: st === 'pending', revoked: st === 'rejected' || (derived && !cur),
    available: available === true, downloaded: downloaded === true,
  };
  if (type === 'matching') d.senseIds = Array.isArray(q.pairs) ? q.pairs.map(p => p.senseId) : [];
  else d.senseId = q.senseId;
  if (derived) {
    const csig = contentSig(q);
    d.currentFingerprint = cur || null;
    d.fingerprint = cur ? await contentFp(q, fpFn, csig) : null;
    sigs.set(q.questionId, admissionSig(q, csig));
  } else sigs.set(q.questionId, admissionSig(q));
  if (origin === 'local') d.localPermitted = bank.usable(q) && !!(q.local === true);
  if (type === 'gsat-mock') d.difficulty = q.difficulty || null;
  return d;
}

/*
  以正式閘門列出範圍內、所選題型的全部候選。
  scope：[{ s, e }]；types：模型題型；activeIds：目前字庫有效字義；offline：離線 (未下載的分檔不能用)
  回傳 { candidates, notLoaded:[{type, level}], offlineSenses:{type: 字義數}, sigs: Map(題號 → 准入簽章) }
*/
export async function candidatesFor({ scope, types, activeIds, offline = false, fpFn = fingerprint }) {
  const ids = new Set(scope.map(x => x.s.senseId));
  const levels = [...new Set(scope.map(x => x.s.ceecLevel))].sort((a, b) => a - b);
  const out = [], notLoaded = [], offlineSenses = {}, sigs = new Map();
  const miss = (type, level) => { if (!notLoaded.some(x => x.type === type && x.level === level)) notLoaded.push({ type, level }); };
  for (const type of types) {
    if (!TYPE_BY_KEY[type]) continue;
    if (type === 'gsat-mock') {
      if (!bank.mockReady(levels)) levels.forEach(l => { if (!bank.mockReady([l])) miss(type, l); });
      for (const q of bank.mockAll()) {
        if (q.questionType !== 'gsat-mock' || !ids.has(q.senseId)) continue;
        out.push(await describe(q, type, { origin: 'authored', available: true, downloaded: true, active: activeIds.has(q.senseId), fpFn, sigs }));
      }
      for (const q of bank.teacherAll()) {
        if (q.questionType !== 'gsat-mock' || !ids.has(q.senseId)) continue;
        out.push(await describe(q, type, { origin: 'local', available: true, downloaded: true, active: activeIds.has(q.senseId), fpFn, sigs }));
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
        out.push(await describe(q, type, { origin: isDerived(q) ? 'derived' : 'authored', available: listed.has(q.questionId), downloaded: true, active: q.pairs.every(p => activeIds.has(p.senseId)), fpFn, sigs }));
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
        out.push(await describe(q, type, { origin: isDerived(q) ? 'derived' : 'authored', available, downloaded: true, active: activeIds.has(sid), fpFn, sigs }));
      }
    }
    for (const q of bank.teacherAll()) {
      if (q.questionType !== type || !ids.has(q.senseId)) continue;
      out.push(await describe(q, type, { origin: 'local', available: true, downloaded: true, active: activeIds.has(q.senseId), fpFn, sigs }));
    }
  }
  return { candidates: out, notLoaded, offlineSenses, sigs };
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
  /* 5. 准入憑證 (F54B-01)：模型核准的每個候選 (含配對題、學測模擬題特殊池) → 簽章 */
  const hints = A.toBuildHints(out);
  if (hints) hints.admit = new Map(Object.values(out.candidateOrder).flat().map(id => [id, c.sigs.get(id)]));
  return res(out.status, {
    plan: out, hints,
    info: { algorithmVersion: ev.algorithmVersion || null, candidates: c.candidates.length, exposures: input.exposures.length, scope: input.scope.length, offlineSenses: c.offlineSenses },
  });
}
