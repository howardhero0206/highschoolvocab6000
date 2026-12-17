/* ==========================================================================
   Phase 5.4C H-2 (Decision Register D54-8)：指定題型交接的一次性確認
   - 學生在題型確認視窗 (views/practice-entry.js confirmCustom) 看見範圍、題型、可用題數並按下確認，且重新核對通過後，
     才在「同一分頁的記憶體」簽發一次性確認；交接 payload (分頁暫存) 只帶確認編號，本身不是同意證明，
     h.types 存在也不代表同意 (H2-N6)。
   - 消費 (views/quiz.js 的交接) 時核對：編號存在 (偽造、重播、重新整理後記憶體已清空 → 不存在)、60 秒內 (自確認建立起算)、
     題型、字義範圍 (含順序)、題數、題型政策摘要完全相同 (H2-N11、CUI-53)；不論結果，編號一經讀取就作廢。
   - 只在記憶體：不寫入任何本機儲存或備份 (D54-4)。
   ========================================================================== */
export const INTENT_TTL_MS = 60000;
const live = new Map();

const uniq = a => [...new Set(Array.isArray(a) ? a.filter(x => typeof x === 'string' && x) : [])];
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
function newId() {
  const b = new Uint8Array(12);
  try { globalThis.crypto.getRandomValues(b); } catch (e) { for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); }
  return 'h2-' + [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}
function purge(now) {
  for (const [id, r] of live) if (!(now >= r.at && now - r.at < INTENT_TTL_MS)) live.delete(id);
}

/* 簽發 (只由確認視窗在學生確認並重新核對通過後呼叫)。沒有字義、題型或題數 → 不簽發 */
export function issueIntent({ senseIds, types, size, policy = null, source = '', now = Date.now() } = {}) {
  purge(now);
  const ids = uniq(senseIds), ty = uniq(types).sort();
  if (!ids.length || !ty.length || !Number.isInteger(size) || size < 1) return null;
  const id = newId();
  live.set(id, Object.freeze({ id, senseIds: Object.freeze(ids), types: Object.freeze(ty), size, policy, source: String(source || ''), at: now }));
  return id;
}

/* 消費：成功回傳 { ok: true, intent }；否則 { ok: false, reason }。編號一經讀取就作廢 (不能重播或改內容再試) */
export function consumeIntent(id, { senseIds, types, size, policy = null, now = Date.now() } = {}) {
  if (typeof id !== 'string' || !id) return { ok: false, reason: 'missing' };
  const r = live.get(id);
  live.delete(id);
  if (!r) return { ok: false, reason: 'unknown' };
  if (!(now >= r.at && now - r.at < INTENT_TTL_MS)) return { ok: false, reason: 'expired' };
  if (!sameList(uniq(types).sort(), r.types)) return { ok: false, reason: 'mismatch-types' };
  if (!sameList(uniq(senseIds), r.senseIds)) return { ok: false, reason: 'mismatch-scope' };
  if (size !== r.size) return { ok: false, reason: 'mismatch-size' };
  if (policy !== r.policy) return { ok: false, reason: 'mismatch-policy' };
  return { ok: true, intent: r };
}

export function pendingCount() { return live.size; }
export function clearIntents() { live.clear(); }
