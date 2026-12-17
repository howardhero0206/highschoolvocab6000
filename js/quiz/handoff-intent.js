/* ==========================================================================
   Phase 5.4C H-2 (Decision Register D54-8)：指定題型交接的一次性確認
   - 學生在題型確認視窗 (views/practice-entry.js confirmCustom) 看見範圍、題型、可用題數並按下確認，且重新核對通過後，
     才在「同一分頁的記憶體」簽發一次性確認；交接 payload (分頁暫存) 只帶確認編號，本身不是同意證明，
     h.types 存在也不代表同意 (H2-N6)。
   - 消費 (views/quiz.js 的交接) 時核對：編號存在 (偽造、重播、重新整理後記憶體已清空 → 不存在)、60 秒內 (自確認建立起算)、
     題型、字義範圍 (含順序)、題數、題型政策摘要完全相同 (H2-N11、CUI-53)；不論結果，編號一經讀取就作廢。
   - 只在記憶體：不寫入任何本機儲存或備份 (D54-4)。
   Final Hardening (ChatGPT fe0299c 複驗 F54C-04；Student Integration Design v1.0.1 §3.1 H3)：
   - 確認另外綁定來源 (source)、交接目標 (target)、generation 及資料狀態摘要 (data：題庫索引、本機審查決定、教師題庫)，
     消費時逐項核對；交接沒有帶來源或目標也不開始。
   - generation：一次只有一份有效確認。簽發新的確認、清除、或離開交接目標頁 (返回、切到其他頁面) 時 generation 前進，
     較早的確認 (舊 callback、重複確認、返回後再交接) 一律作廢；只有前往交接目標 (#/quiz?start=queued) 本身不作廢。
   - 交接分類 (handoffKind)：只有完全沒有 types 欄位 (也沒有確認編號) 才是自動學習計畫；明確空題型、null、非陣列、
     只有確認編號都是無效的指定題型交接 (不得改走學習計畫或混合)；未知或交接不支援的題型另列為 unsupported。
   ========================================================================== */
export const INTENT_TTL_MS = 60000;
/* 指定題型交接的目標 (views/quiz.js queueQuiz 前往的位置) 及消費端名稱 */
export const QUEUED_HASH = '#/quiz?start=queued';
export const INTENT_TARGET = 'quiz-custom';
const live = new Map();
let gen = 0;

const uniq = a => [...new Set(Array.isArray(a) ? a.filter(x => typeof x === 'string' && x) : [])];
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const str = v => (typeof v === 'string' ? v : '');
function newId() {
  const b = new Uint8Array(12);
  try { globalThis.crypto.getRandomValues(b); } catch (e) { for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); }
  return 'h2-' + [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}
function purge(now) {
  for (const [id, r] of live) if (r.gen !== gen || !(now >= r.at && now - r.at < INTENT_TTL_MS)) live.delete(id);
}

/* 簽發 (只由確認視窗在學生確認並重新核對通過後呼叫)。沒有字義、題型、題數、來源或目標 → 不簽發。
   簽發新的確認時，較早的確認全部作廢 (generation 前進) */
export function issueIntent({ senseIds, types, size, policy = null, source = '', target = '', data = null, now = Date.now() } = {}) {
  const ids = uniq(senseIds), ty = uniq(types).sort();
  if (!ids.length || !ty.length || !Number.isInteger(size) || size < 1 || !str(source) || !str(target)) return null;
  gen++;
  purge(now);
  const id = newId();
  live.set(id, Object.freeze({ id, senseIds: Object.freeze(ids), types: Object.freeze(ty), size, policy, source: str(source), target: str(target), data, gen, at: now }));
  return id;
}

/* 消費：成功回傳 { ok: true, intent }；否則 { ok: false, reason }。編號一經讀取就作廢 (不能重播或改內容再試) */
export function consumeIntent(id, { senseIds, types, size, policy = null, source = null, target = null, data = null, now = Date.now() } = {}) {
  if (typeof id !== 'string' || !id) return { ok: false, reason: 'missing' };
  const r = live.get(id);
  live.delete(id);
  if (!r) return { ok: false, reason: 'unknown' };
  if (r.gen !== gen) return { ok: false, reason: 'stale-generation' };
  if (!(now >= r.at && now - r.at < INTENT_TTL_MS)) return { ok: false, reason: 'expired' };
  if (str(source) !== r.source) return { ok: false, reason: 'mismatch-source' };
  if (str(target) !== r.target) return { ok: false, reason: 'mismatch-target' };
  if (!sameList(uniq(types).sort(), r.types)) return { ok: false, reason: 'mismatch-types' };
  if (!sameList(uniq(senseIds), r.senseIds)) return { ok: false, reason: 'mismatch-scope' };
  if (size !== r.size) return { ok: false, reason: 'mismatch-size' };
  if (policy !== r.policy) return { ok: false, reason: 'mismatch-policy' };
  if (data !== r.data) return { ok: false, reason: 'mismatch-data' };
  return { ok: true, intent: r };
}

export function pendingCount() { return live.size; }
export function generation() { return gen; }
export function clearIntents() { live.clear(); gen++; }
/* 頁面位置改變：只有前往交接目標本身不作廢 (返回、切到其他頁面、重新進入測驗頁都作廢) */
export function routeChanged(hash) { if (hash !== QUEUED_HASH) clearIntents(); }
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('hashchange', () => routeChanged(location.hash));
}

/* 學習計畫交接 (mode: 'plan') 的分類。known(t)：題型存在；unsupported：交接不支援的題型 (學測模擬題)
   回傳 { kind: 'plan' }｜{ kind: 'typed', types }｜{ kind: 'invalid', reason }｜{ kind: 'unsupported', types, bad } */
export function handoffKind(h, known = () => false, unsupported = []) {
  const has = k => !!h && Object.prototype.hasOwnProperty.call(h, k);
  if (!has('types')) return has('intent') ? { kind: 'invalid', reason: 'intent-without-types' } : { kind: 'plan' };
  if (!Array.isArray(h.types)) return { kind: 'invalid', reason: 'types-not-array' };
  if (!h.types.length) return { kind: 'invalid', reason: 'types-empty' };
  const bad = h.types.filter(t => typeof t !== 'string' || !known(t) || unsupported.includes(t)).map(String);
  if (bad.length) return { kind: 'unsupported', types: h.types.slice(), bad: [...new Set(bad)] };
  return { kind: 'typed', types: [...new Set(h.types)] };
}
