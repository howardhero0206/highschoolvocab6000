/* ==========================================================================
   Phase 8 個人單字本、筆記、標籤：資料模型（純計算，不讀寫儲存空間、不操作畫面，可在 Node 中測試）
   - 自訂單字本（wordLists）：只保存「詞條 ID／字義 ID」的參照，不複製字庫內容；同一字義可在多個單字本，
     但單字本本身沒有任何熟悉度、排程或測驗紀錄，所以不會重複計算全站學習紀錄。
   - 刪除採「墓碑」紀錄（deleted:true＋時間戳），讓備份合併時不會把已刪除的單字本又合併回來；
     刪除單字本、標籤或筆記都不會動到熟悉度、收藏、複習排程與測驗紀錄。
   - 筆記與自訂例句屬於學生個人內容，和正式字庫分開保存，絕不寫回 lexicon.json。
   - 合併規則：同一個 ID（單字本、標籤、筆記目標）以 updatedAt 較新的為準，不累加。
   ========================================================================== */

export const MINE_VERSION = 1;
export const LIST_MAX = 200;            // 單字本數量上限（含封存，不含已刪除）
export const LIST_ITEMS_MAX = 3000;     // 單一單字本項目上限（全部字義 2,616 個，足以容納整個字庫）
export const NAME_MAX = 40;
export const DESC_MAX = 300;
export const NOTE_FIELD_MAX = 2000;
export const NOTE_EX_MAX = 5;
export const NOTES_MAX = 5000;
export const TAG_MAX = 60;
export const TAG_NAME_MAX = 16;

export const ENTRY_RE = /^E\d{5}$/;
export const SENSE_RE = /^R\d{3}-\d{4}-(O|X\d+)$/;
export const LIST_ID_RE = /^L[A-Z0-9]{6,24}$/;
export const TAG_ID_RE = /^T(-[a-z]{2,12}|[A-Z0-9]{6,24})$/;
export const TARGET_RE = /^(e:E\d{5}|s:R\d{3}-\d{4}-(O|X\d+))$/;

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v, max) => (typeof v === 'string' ? v.replace(/\u0000/g, '').slice(0, max) : '');
export function newId(prefix) {
  return prefix + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 8).toUpperCase();
}
export function targetKey(kind, id) { return (kind === 'e' || kind === 'entry' ? 'e:' : 's:') + id; }
export function parseTarget(key) {
  if (!TARGET_RE.test(String(key || ''))) return null;
  return { kind: key[0], id: key.slice(2) };
}

/* ------------------------------ 標籤 ------------------------------ */
/* 低飽和色盤（文字一律用一般文字色，顏色只用在色點與細邊框，任何顏色都不影響可讀性） */
export const TAG_COLORS = [
  { key: 'teal', label: '藍綠', value: '#3D7470' },
  { key: 'sage', label: '灰綠', value: '#7FA69E' },
  { key: 'sky', label: '霧藍', value: '#5B7FA3' },
  { key: 'plum', label: '紫灰', value: '#8A6F9E' },
  { key: 'rose', label: '玫瑰', value: '#B0707F' },
  { key: 'clay', label: '陶土', value: '#BF7B6C' },
  { key: 'sand', label: '沙金', value: '#C6A25F' },
  { key: 'slate', label: '石板', value: '#6E7A80' },
];
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
/* 預設標籤（學生可改名、改色、刪除；刪除後可在標籤頁「恢復預設標籤」） */
export const PRESET_TAGS = Object.freeze([
  { id: 'T-essay', name: '作文實用字彙', color: '#3D7470' },
  { id: 'T-rare', name: '熟字僻義', color: '#8A6F9E' },
  { id: 'T-confuse', name: '容易混淆', color: '#B0707F' },
  { id: 'T-spell', name: '容易拼錯', color: '#BF7B6C' },
  { id: 'T-poly', name: '多義字', color: '#5B7FA3' },
  { id: 'T-multipos', name: '多詞性', color: '#7FA69E' },
  { id: 'T-prep', name: '介系詞搭配', color: '#C6A25F' },
  { id: 'T-teacher', name: '老師補充', color: '#6E7A80' },
  { id: 'T-exam', name: '考前必背', color: '#A6574B' },
  { id: 'T-again', name: '需要再複習', color: '#4F8A83' },
]);
export const PRESET_IDS = new Set(PRESET_TAGS.map(t => t.id));

export function cleanTagDef(t) {
  if (!t || typeof t !== 'object' || !TAG_ID_RE.test(String(t.id || ''))) return null;
  const preset = PRESET_TAGS.find(p => p.id === t.id);
  if (t.id.startsWith('T-') && !preset) return null;
  const name = str(t.name, TAG_NAME_MAX).trim() || (preset ? preset.name : '');
  if (!name && !t.deleted) return null;
  return {
    id: t.id, name, color: HEX_RE.test(String(t.color || '')) ? t.color : (preset ? preset.color : TAG_COLORS[0].value),
    createdAt: num(t.createdAt) || 0, updatedAt: num(t.updatedAt) || 0, deleted: !!t.deleted,
  };
}
/* 目前有效的標籤：預設標籤（套用學生的修改）＋自訂標籤；排除已刪除 */
export function effectiveTags(defs) {
  const out = [];
  PRESET_TAGS.forEach(p => {
    const d = defs[p.id];
    if (d && d.deleted) return;
    out.push({ ...p, preset: true, createdAt: d ? d.createdAt : 0, updatedAt: d ? d.updatedAt : 0, ...(d ? { name: d.name || p.name, color: d.color || p.color } : {}) });
  });
  Object.values(defs).forEach(d => { if (!d.deleted && !PRESET_IDS.has(d.id)) out.push({ ...d, preset: false }); });
  return out;
}
export function cleanTagLink(key, v) {
  if (!TARGET_RE.test(String(key || '')) || !v || typeof v !== 'object') return null;
  const tags = Array.isArray(v.t) ? [...new Set(v.t.filter(x => TAG_ID_RE.test(String(x))))].slice(0, TAG_MAX) : [];
  return { t: tags, u: num(v.u) || 0 };
}

/* ------------------------------ 單字本 ------------------------------ */
export function cleanItem(it) {
  if (!it || typeof it !== 'object') return null;
  const k = it.k === 'e' ? 'e' : it.k === 's' ? 's' : null;
  if (!k) return null;
  if (k === 'e' ? !ENTRY_RE.test(String(it.id)) : !SENSE_RE.test(String(it.id))) return null;
  return { k, id: it.id, at: num(it.at) || 0 };
}
export function cleanList(l) {
  if (!l || typeof l !== 'object' || !LIST_ID_RE.test(String(l.id || ''))) return null;
  if (l.deleted) return { id: l.id, deleted: true, name: '', desc: '', items: [], archived: false, createdAt: num(l.createdAt) || 0, updatedAt: num(l.updatedAt) || 0 };
  const seen = new Set();
  const items = (Array.isArray(l.items) ? l.items : []).map(cleanItem).filter(it => {
    if (!it) return false;
    const key = it.k + ':' + it.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, LIST_ITEMS_MAX);
  return {
    id: l.id, name: str(l.name, NAME_MAX).trim() || '未命名單字本', desc: str(l.desc, DESC_MAX),
    items, archived: !!l.archived, deleted: false,
    createdAt: num(l.createdAt) || 0, updatedAt: num(l.updatedAt) || 0,
    origin: l.origin && typeof l.origin === 'object' ? { from: str(l.origin.from, 20), note: str(l.origin.note, 120) } : null,
  };
}
/* 單字本的字義集合：詞條項目＝該詞條全部字義；字義項目＝該字義。回傳依加入順序排列的字義 ID（不重複） */
export function listSenseIds(list, data) {
  const out = [];
  const seen = new Set();
  (list.items || []).forEach(it => {
    const ids = it.k === 'e' ? (data.senseIdsByEntry.get(it.id) || []) : (data.senseToEntry.has(it.id) ? [it.id] : []);
    ids.forEach(sid => { if (!seen.has(sid)) { seen.add(sid); out.push(sid); } });
  });
  return out;
}
/* 字義集合 → 字庫頁使用的 base：Map<entryId, Set<senseId>> */
export function baseFromSenseIds(ids, data) {
  const map = new Map();
  ids.forEach(sid => {
    const eid = data.senseToEntry.get(sid);
    if (!eid) return;
    if (!map.has(eid)) map.set(eid, new Set());
    map.get(eid).add(sid);
  });
  return map;
}
/* 加入項目：詞條已在單字本時，不再另外加入它的個別字義；加入詞條時移除同詞條的個別字義項目（避免重複） */
export function addItems(list, items, data, at) {
  const cur = list.items.slice();
  const entrySet = new Set(cur.filter(i => i.k === 'e').map(i => i.id));
  const senseSet = new Set(cur.filter(i => i.k === 's').map(i => i.id));
  let added = 0;
  items.forEach(raw => {
    const it = cleanItem({ ...raw, at });
    if (!it) return;
    if (it.k === 'e') {
      if (entrySet.has(it.id)) return;
      entrySet.add(it.id);
      const sids = new Set(data ? (data.senseIdsByEntry.get(it.id) || []) : []);
      for (let i = cur.length - 1; i >= 0; i--) if (cur[i].k === 's' && sids.has(cur[i].id)) { senseSet.delete(cur[i].id); cur.splice(i, 1); }
      cur.push(it); added++;
    } else {
      const eid = data ? data.senseToEntry.get(it.id) : null;
      if (senseSet.has(it.id) || (eid && entrySet.has(eid))) return;
      senseSet.add(it.id); cur.push(it); added++;
    }
  });
  return { items: cur.slice(0, LIST_ITEMS_MAX), added };
}
/* 移除項目：移除詞條＝移除詞條項目與其所有字義項目；移除字義而詞條整個在單字本時，改成保留其他字義 */
export function removeItems(list, items, data) {
  let cur = list.items.slice();
  let removed = 0;
  items.forEach(raw => {
    if (raw.k === 'e') {
      const sids = new Set(data ? (data.senseIdsByEntry.get(raw.id) || []) : []);
      const before = cur.length;
      cur = cur.filter(i => !(i.k === 'e' && i.id === raw.id) && !(i.k === 's' && sids.has(i.id)));
      removed += before - cur.length ? 1 : 0;
    } else {
      const eid = data ? data.senseToEntry.get(raw.id) : null;
      const ei = cur.findIndex(i => i.k === 'e' && i.id === eid);
      if (ei >= 0) {
        const at = cur[ei].at;
        const rest = (data.senseIdsByEntry.get(eid) || []).filter(s => s !== raw.id).map(s => ({ k: 's', id: s, at }));
        cur.splice(ei, 1, ...rest);
        removed++;
      } else {
        const before = cur.length;
        cur = cur.filter(i => !(i.k === 's' && i.id === raw.id));
        if (before !== cur.length) removed++;
      }
    }
  });
  return { items: cur, removed };
}

/* ------------------------------ 筆記 ------------------------------ */
export const NOTE_FIELDS = Object.freeze([
  { key: 'note', label: '個人筆記', ph: '自己的整理或提醒', rows: 3 },
  { key: 'mnemonic', label: '記憶口訣', ph: '例如字根、諧音或聯想', rows: 2 },
  { key: 'meaning', label: '自訂中文解釋', ph: '用自己的話寫下意思', rows: 2 },
  { key: 'teacher', label: '老師上課補充', ph: '老師在課堂上補充的內容', rows: 3 },
  { key: 'confusable', label: '容易混淆的單字', ph: '例如 affect / effect', rows: 2 },
  { key: 'collocation', label: '個人搭配詞整理', ph: '例如 make a decision', rows: 2 },
  { key: 'reflection', label: '錯誤原因及學習心得', ph: '為什麼會錯、下次怎麼記', rows: 3 },
]);
export const NOTE_FIELD_KEYS = NOTE_FIELDS.map(f => f.key);
export function cleanNote(key, n) {
  if (!TARGET_RE.test(String(key || '')) || !n || typeof n !== 'object') return null;
  if (n.deleted) return { t: key, f: {}, ex: [], createdAt: num(n.createdAt) || 0, updatedAt: num(n.updatedAt) || 0, deleted: true };
  const f = {};
  const src = n.f && typeof n.f === 'object' ? n.f : {};
  NOTE_FIELD_KEYS.forEach(k => { const v = str(src[k], NOTE_FIELD_MAX); if (v.trim()) f[k] = v; });
  const ex = (Array.isArray(n.ex) ? n.ex : []).map(x => (x && typeof x === 'object' ? { en: str(x.en, 600).trim(), zh: str(x.zh, 600).trim() } : null))
    .filter(x => x && (x.en || x.zh)).slice(0, NOTE_EX_MAX);
  return { t: key, f, ex, createdAt: num(n.createdAt) || 0, updatedAt: num(n.updatedAt) || 0, deleted: false };
}
export function noteIsEmpty(n) { return !n || n.deleted || (!Object.keys(n.f || {}).length && !(n.ex || []).length); }
export function noteText(n) {
  if (!n || n.deleted) return '';
  return [...Object.values(n.f || {}), ...(n.ex || []).flatMap(x => [x.en, x.zh])].join(' ');
}

/* ------------------------------ 合併（備份匯入、跨分頁） ------------------------------ */
/* 以 updatedAt 較新者為準；相同時保留目前的（不重複累加） */
export function mergeMap(cur, incoming) {
  const out = { ...cur };
  let changed = 0;
  Object.keys(incoming).forEach(k => {
    const a = out[k], b = incoming[k];
    const ua = a ? (a.updatedAt != null ? a.updatedAt : a.u) || 0 : -1;
    const ub = (b.updatedAt != null ? b.updatedAt : b.u) || 0;
    if (!a || ub > ua) { out[k] = b; changed++; }
  });
  return { map: out, changed };
}

/* 匯出用（備份 formatVersion 6 的 mine 區塊） */
export function exportMine(st) {
  return {
    version: MINE_VERSION,
    lists: Object.values(st.lists),
    notes: Object.values(st.notes),
    tagDefs: Object.values(st.tagDefs),
    tagLinks: Object.entries(st.tagLinks).map(([k, v]) => ({ k, t: v.t, u: v.u })),
  };
}
/* 匯入驗證：回傳 { present, lists, notes, tagDefs, tagLinks, invalid } */
export function parseMine(obj) {
  const out = { present: false, lists: {}, notes: {}, tagDefs: {}, tagLinks: {}, invalid: 0 };
  if (!obj || typeof obj !== 'object') return out;
  out.present = true;
  (Array.isArray(obj.lists) ? obj.lists : []).forEach(l => { const c = cleanList(l); if (c) out.lists[c.id] = c; else out.invalid++; });
  (Array.isArray(obj.notes) ? obj.notes : []).forEach(n => { const c = cleanNote(n && n.t, n); if (c) out.notes[c.t] = c; else out.invalid++; });
  (Array.isArray(obj.tagDefs) ? obj.tagDefs : []).forEach(t => { const c = cleanTagDef(t); if (c) out.tagDefs[c.id] = c; else out.invalid++; });
  (Array.isArray(obj.tagLinks) ? obj.tagLinks : []).forEach(x => { const c = cleanTagLink(x && x.k, x); if (c) out.tagLinks[x.k] = c; else out.invalid++; });
  return out;
}
export function countMine(p) {
  return {
    lists: Object.values(p.lists).filter(l => !l.deleted).length,
    notes: Object.values(p.notes).filter(n => !noteIsEmpty(n)).length,
    tags: Object.values(p.tagDefs).filter(t => !t.deleted && !PRESET_IDS.has(t.id)).length,
    tagged: Object.values(p.tagLinks).filter(v => v.t.length).length,
  };
}
