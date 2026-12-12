/* ==========================================================================
   Phase 8 個人單字本、筆記、標籤：儲存層（沿用既有 IndexedDB 資料庫 gsat-vocabulary-lab v1，不升級版本）
   - wordLists（Phase 2 預留的空 store）：每個自訂單字本一筆（含刪除墓碑）。
   - meta：mineNotes（個人筆記與自訂例句，鍵＝目標 e:<詞條ID>／s:<字義ID>）、mineTags（標籤定義與標記）。
   - localStorage gsatVocabLab.mine.v1：同一份資料的備援複本（IndexedDB 無法使用或資料遺失時還原）。
   - 跨分頁：寫入時在同一個交易中「先讀出、依 updatedAt 合併、再寫回」，另一個分頁的修改不會被覆蓋；
     BroadcastChannel gsat-vocabulary-lab-mine 通知其他分頁重新讀取。
   - 不會讀寫熟悉度、收藏、作答紀錄、複習排程、測驗或學習計畫。
   ========================================================================== */
import { getDB, getStatus, lsGet, lsSet, LS_PREFIX } from '../store.js';
import * as M from './model.js';

export const LS_MINE = LS_PREFIX + 'mine.v1';
export const LIST_STORE = 'wordLists';
export const META_NOTES = 'mineNotes';
export const META_TAGS = 'mineTags';
const CHANNEL = 'gsat-vocabulary-lab-mine';
const TAB = Math.random().toString(36).slice(2);

let data = null;
let ready = false;
let channel = null;
const st = { lists: {}, notes: {}, tagDefs: {}, tagLinks: {} };
const dirtyLists = new Set();
let dirtyMeta = false;
const listeners = new Set();
let lastError = null;

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify(evt) { listeners.forEach(fn => { try { fn(evt); } catch (e) { console.error(e); } }); }
const db = () => getDB();
export function isReady() { return ready; }
export function getError() { return lastError; }

/* ------------------------------ 時間戳（單調遞增，避免同一毫秒的兩次修改無法分辨新舊） ------------------------------ */
let lastStamp = 0;
function stamp() { const n = Date.now(); lastStamp = n > lastStamp ? n : lastStamp + 1; return lastStamp; }

/* ------------------------------ 讀取來源 ------------------------------ */
function req2p(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function txDone(t) { return new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted')); }); }
function parseBlock(lists, notes, tags) {
  const out = { lists: {}, notes: {}, tagDefs: {}, tagLinks: {} };
  (lists || []).forEach(l => { const c = M.cleanList(l); if (c) out.lists[c.id] = c; });
  Object.keys(notes || {}).forEach(k => { const c = M.cleanNote(k, notes[k]); if (c) out.notes[k] = c; });
  const defs = tags && tags.defs ? tags.defs : {};
  Object.keys(defs).forEach(k => { const c = M.cleanTagDef(defs[k]); if (c) out.tagDefs[c.id] = c; });
  const links = tags && tags.links ? tags.links : {};
  Object.keys(links).forEach(k => { const c = M.cleanTagLink(k, links[k]); if (c) out.tagLinks[k] = c; });
  return out;
}
async function readIDB() {
  const d = db();
  if (!d) return null;
  const t = d.transaction([LIST_STORE, 'meta'], 'readonly');
  const lists = await req2p(t.objectStore(LIST_STORE).getAll());
  const n = await req2p(t.objectStore('meta').get(META_NOTES));
  const g = await req2p(t.objectStore('meta').get(META_TAGS));
  return parseBlock(lists, n ? n.value : null, g ? g.value : null);
}
function readLS() {
  const v = lsGet(LS_MINE, null);
  if (!v || typeof v !== 'object' || v.v !== M.MINE_VERSION) return null;
  return parseBlock(v.lists, v.notes, { defs: v.tagDefs, links: v.tagLinks });
}
/* 把 src 合併進記憶體；回傳記憶體中比 src 新（或 src 沒有）的鍵，表示需要寫回 src */
function absorb(src) {
  if (!src) return 0;
  let n = 0;
  ['lists', 'notes', 'tagDefs', 'tagLinks'].forEach(k => { const r = M.mergeMap(st[k], src[k]); st[k] = r.map; n += r.changed; });
  return n;
}
function sameAs(src) {
  if (!src) return false;
  return ['lists', 'notes', 'tagDefs', 'tagLinks'].every(k => {
    const a = st[k], b = src[k];
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every(x => b[x] && ((b[x].updatedAt ?? b[x].u) === (a[x].updatedAt ?? a[x].u)));
  });
}

/* ------------------------------ 寫入 ------------------------------ */
function saveLS() {
  if (!getStatus().ls) return true;
  const ok = lsSet(LS_MINE, { v: M.MINE_VERSION, savedAt: Date.now(), lists: Object.values(st.lists), notes: st.notes, tagDefs: st.tagDefs, tagLinks: st.tagLinks });
  if (!ok) lastError = 'localStorage 空間不足，個人單字本與筆記的備援複本未更新（IndexedDB 仍正常保存）。';
  return ok;
}
let flushTimer = null;
let flushing = null;
function schedule() {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => { flush(); }, 0);
}
export async function flush() {
  clearTimeout(flushTimer);
  flushTimer = null;
  if (flushing) { await flushing; if (!dirtyLists.size && !dirtyMeta) return; }
  flushing = (async () => {
    const ids = [...dirtyLists];
    const meta = dirtyMeta;
    dirtyLists.clear(); dirtyMeta = false;
    const d = db();
    if (d && (ids.length || meta)) {
      try {
        const t = d.transaction([LIST_STORE, 'meta'], 'readwrite');
        const ls = t.objectStore(LIST_STORE), ms = t.objectStore('meta');
        for (const id of ids) {
          const cur = await req2p(ls.get(id));
          const mine = st.lists[id];
          if (!mine) continue;
          if (cur && (cur.updatedAt || 0) > (mine.updatedAt || 0)) { const c = M.cleanList(cur); if (c) st.lists[id] = c; continue; }
          ls.put(mine);
        }
        if (meta) {
          const n = await req2p(ms.get(META_NOTES));
          const g = await req2p(ms.get(META_TAGS));
          const stored = parseBlock([], n ? n.value : null, g ? g.value : null);
          ['notes', 'tagDefs', 'tagLinks'].forEach(k => { st[k] = M.mergeMap(stored[k], st[k]).map; });
          ms.put({ key: META_NOTES, value: st.notes, updatedAt: Date.now() });
          ms.put({ key: META_TAGS, value: { v: M.MINE_VERSION, defs: st.tagDefs, links: st.tagLinks }, updatedAt: Date.now() });
        }
        await txDone(t);
        lastError = null;
      } catch (e) {
        lastError = 'IndexedDB 寫入失敗，個人單字本與筆記已改由 localStorage 備援保存。';
        console.error('[mine] write failed', e);
      }
    }
    saveLS();
    try { if (channel) channel.postMessage({ from: TAB }); } catch (e) { /* noop */ }
  })();
  try { await flushing; } finally { flushing = null; }
}
function touchList(id) { dirtyLists.add(id); schedule(); }
function touchMeta() { dirtyMeta = true; schedule(); }

/* ------------------------------ 初始化 ------------------------------ */
export async function init(d) {
  data = d;
  st.lists = {}; st.notes = {}; st.tagDefs = {}; st.tagLinks = {};
  let fromIDB = null;
  try { fromIDB = await readIDB(); } catch (e) { console.error('[mine] read failed', e); }
  const fromLS = readLS();
  absorb(fromIDB);
  absorb(fromLS);
  /* 任一來源缺少或較舊 → 寫回，讓兩邊一致（例如清除 IndexedDB 後由 localStorage 還原） */
  if (db() && fromIDB && !sameAs(fromIDB)) { Object.keys(st.lists).forEach(id => dirtyLists.add(id)); dirtyMeta = true; await flush(); }
  else if (fromLS ? !sameAs(fromLS) : ['lists', 'notes', 'tagDefs', 'tagLinks'].some(k => Object.keys(st[k]).length)) saveLS(); /* 新使用者沒有內容時不寫入 */
  if (!channel) {
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel(CHANNEL);
        channel.onmessage = ev => { if (ev.data && ev.data.from !== TAB) reload(); };
      }
    } catch (e) { channel = null; }
    window.addEventListener('pagehide', () => { if (flushTimer) flush(); });
  }
  ready = true;
  notify({ type: 'ready' });
}
async function reload() {
  let src = null;
  try { src = await readIDB(); } catch (e) { src = null; }
  if (!src) src = readLS();
  if (src && absorb(src)) notify({ type: 'external' });
}

/* ------------------------------ 單字本 ------------------------------ */
export function allLists({ archived = true } = {}) {
  return Object.values(st.lists).filter(l => !l.deleted && (archived || !l.archived)).sort((a, b) => (b.updatedAt - a.updatedAt) || (a.id < b.id ? -1 : 1));
}
export function getList(id) { const l = st.lists[id]; return l && !l.deleted ? l : null; }
export function listCount() { return allLists().length; }
export function createList({ name, desc = '', items = [], origin = null }) {
  if (listCount() >= M.LIST_MAX) return { ok: false, error: `單字本最多 ${M.LIST_MAX} 個，請先刪除不需要的單字本。` };
  const t = stamp();
  const base = { id: M.newId('L'), name, desc, items: [], archived: false, createdAt: t, updatedAt: t, origin };
  const r = M.addItems(base, items, data, t);
  const list = M.cleanList({ ...base, items: r.items });
  st.lists[list.id] = list;
  touchList(list.id);
  notify({ type: 'lists', id: list.id });
  return { ok: true, list, added: r.added };
}
export function updateList(id, patch) {
  const cur = getList(id);
  if (!cur) return null;
  const next = M.cleanList({ ...cur, ...patch, id, updatedAt: stamp() });
  st.lists[id] = next;
  touchList(id);
  notify({ type: 'lists', id });
  return next;
}
export function duplicateList(id) {
  const cur = getList(id);
  if (!cur) return { ok: false, error: '找不到這個單字本。' };
  return createList({ name: `${cur.name}（複本）`.slice(0, M.NAME_MAX), desc: cur.desc, items: cur.items.map(i => ({ k: i.k, id: i.id })), origin: { from: 'copy', note: cur.id } });
}
export function archiveList(id, archived) { return updateList(id, { archived: !!archived }); }
/* 刪除只移除單字本本身（留下墓碑），不影響任何熟悉度、收藏、排程與測驗紀錄 */
export function deleteList(id) {
  const cur = getList(id);
  if (!cur) return false;
  st.lists[id] = M.cleanList({ id, deleted: true, createdAt: cur.createdAt, updatedAt: stamp() });
  touchList(id);
  notify({ type: 'lists', id, deleted: true });
  return true;
}
export function addToList(id, items) {
  const cur = getList(id);
  if (!cur) return 0;
  const r = M.addItems(cur, items, data, stamp());
  if (!r.added) return 0;
  updateList(id, { items: r.items });
  return r.added;
}
export function removeFromList(id, items) {
  const cur = getList(id);
  if (!cur) return 0;
  const r = M.removeItems(cur, items, data);
  if (!r.removed) return 0;
  updateList(id, { items: r.items });
  return r.removed;
}
export function senseIdsOf(id) { const l = getList(id); return l ? M.listSenseIds(l, data) : []; }
/* 包含某個詞條或字義的單字本；mode：'entry'＝詞條項目、'sense'＝該字義（含整個詞條在單字本中） */
export function listsWith(kind, id) {
  const eid = kind === 'e' ? id : data.senseToEntry.get(id);
  return allLists().filter(l => l.items.some(i => (i.k === 'e' && i.id === eid) || (kind === 's' && i.k === 's' && i.id === id) || (kind === 'e' && i.k === 's' && data.senseToEntry.get(i.id) === id)));
}

/* ------------------------------ 標籤 ------------------------------ */
export function allTags() { return M.effectiveTags(st.tagDefs); }
export function getTag(id) { return allTags().find(t => t.id === id) || null; }
export function createTag(name, color) {
  const nm = String(name || '').trim().slice(0, M.TAG_NAME_MAX);
  if (!nm) return { ok: false, error: '請輸入標籤名稱。' };
  if (allTags().some(t => t.name === nm)) return { ok: false, error: '已經有相同名稱的標籤。' };
  if (allTags().length >= M.TAG_MAX) return { ok: false, error: `標籤最多 ${M.TAG_MAX} 個。` };
  const t = stamp();
  const def = M.cleanTagDef({ id: M.newId('T'), name: nm, color, createdAt: t, updatedAt: t });
  st.tagDefs[def.id] = def;
  touchMeta();
  notify({ type: 'tags' });
  return { ok: true, tag: def };
}
export function updateTag(id, patch) {
  const cur = getTag(id);
  if (!cur) return { ok: false, error: '找不到這個標籤。' };
  const nm = patch.name != null ? String(patch.name).trim().slice(0, M.TAG_NAME_MAX) : cur.name;
  if (!nm) return { ok: false, error: '請輸入標籤名稱。' };
  if (allTags().some(t => t.id !== id && t.name === nm)) return { ok: false, error: '已經有相同名稱的標籤。' };
  st.tagDefs[id] = M.cleanTagDef({ id, name: nm, color: patch.color || cur.color, createdAt: cur.createdAt || stamp(), updatedAt: stamp() });
  touchMeta();
  notify({ type: 'tags' });
  return { ok: true };
}
/* 刪除標籤：移除定義與所有標記，不影響詞條、字義與任何學習紀錄 */
export function deleteTag(id) {
  const cur = getTag(id);
  if (!cur) return 0;
  const t = stamp();
  st.tagDefs[id] = M.cleanTagDef({ id, name: cur.name, color: cur.color, createdAt: cur.createdAt, updatedAt: t, deleted: true });
  let n = 0;
  Object.keys(st.tagLinks).forEach(k => {
    const v = st.tagLinks[k];
    if (v.t.includes(id)) { st.tagLinks[k] = { t: v.t.filter(x => x !== id), u: t }; n++; }
  });
  touchMeta();
  notify({ type: 'tags' });
  return n;
}
export function restorePresets() {
  const t = stamp();
  let n = 0;
  M.PRESET_TAGS.forEach(p => { const d = st.tagDefs[p.id]; if (d && d.deleted) { st.tagDefs[p.id] = M.cleanTagDef({ ...p, createdAt: d.createdAt, updatedAt: t }); n++; } });
  if (n) { touchMeta(); notify({ type: 'tags' }); }
  return n;
}
function validTagSet() { return new Set(allTags().map(t => t.id)); }
export function tagsOf(key) {
  const v = st.tagLinks[key];
  if (!v || !v.t.length) return [];
  const ok = validTagSet();
  return v.t.filter(id => ok.has(id));
}
export function setTags(key, ids) {
  if (!M.TARGET_RE.test(key)) return false;
  st.tagLinks[key] = { t: [...new Set(ids)].slice(0, M.TAG_MAX), u: stamp() };
  touchMeta();
  notify({ type: 'tagLinks', keys: [key] });
  return true;
}
/* 批次加上／移除一個標籤；回傳實際變更的目標數 */
export function applyTag(keys, tagId, on) {
  const t = stamp();
  const changed = [];
  keys.forEach(k => {
    if (!M.TARGET_RE.test(k)) return;
    const cur = (st.tagLinks[k] && st.tagLinks[k].t) || [];
    const has = cur.includes(tagId);
    if (on === has) return;
    st.tagLinks[k] = { t: on ? cur.concat(tagId) : cur.filter(x => x !== tagId), u: t };
    changed.push(k);
  });
  if (changed.length) { touchMeta(); notify({ type: 'tagLinks', keys: changed }); }
  return changed.length;
}
/* 字義的有效標籤＝字義自己的標籤＋所屬詞條的標籤 */
export function senseTags(sid) {
  const eid = data.senseToEntry.get(sid);
  return [...new Set([...tagsOf('s:' + sid), ...(eid ? tagsOf('e:' + eid) : [])])];
}
export function tagUsage() {
  const ok = validTagSet();
  const out = new Map();
  Object.keys(st.tagLinks).forEach(k => st.tagLinks[k].t.forEach(id => { if (ok.has(id)) out.set(id, (out.get(id) || 0) + 1); }));
  return out;
}
/* 依標籤找出字義；mode 'any'＝任一標籤、'all'＝同時具有全部標籤 */
export function senseIdsForTags(ids, mode = 'any') {
  const want = ids.filter(id => validTagSet().has(id));
  if (!want.length) return [];
  const out = [];
  data.entries.forEach(e => {
    const et = tagsOf('e:' + e.entryId);
    (e.senses || []).forEach(s => {
      const all = new Set([...et, ...tagsOf('s:' + s.senseId)]);
      const hit = mode === 'all' ? want.every(x => all.has(x)) : want.some(x => all.has(x));
      if (hit) out.push(s.senseId);
    });
  });
  return out;
}
export function hasAnyTags() { return Object.values(st.tagLinks).some(v => v.t.length); }

/* ------------------------------ 筆記 ------------------------------ */
export function getNote(key) { const n = st.notes[key]; return n && !M.noteIsEmpty(n) ? n : null; }
export function allNotes() { return Object.values(st.notes).filter(n => !M.noteIsEmpty(n)).sort((a, b) => b.updatedAt - a.updatedAt); }
export function noteCount() { return allNotes().length; }
export function saveNote(key, { f, ex }) {
  if (!M.TARGET_RE.test(key)) return { ok: false, error: '無效的目標。' };
  const cur = st.notes[key];
  if (!cur && noteCount() >= M.NOTES_MAX) return { ok: false, error: `筆記最多 ${M.NOTES_MAX} 筆。` };
  const t = stamp();
  const n = M.cleanNote(key, { f, ex, createdAt: cur && !cur.deleted ? cur.createdAt : t, updatedAt: t });
  if (M.noteIsEmpty(n)) return deleteNote(key) ? { ok: true, deleted: true } : { ok: true, empty: true };
  st.notes[key] = n;
  touchMeta();
  notify({ type: 'notes', keys: [key] });
  return { ok: true, note: n };
}
export function deleteNote(key) {
  const cur = st.notes[key];
  if (!cur || cur.deleted) return false;
  st.notes[key] = M.cleanNote(key, { deleted: true, createdAt: cur.createdAt, updatedAt: stamp() });
  touchMeta();
  notify({ type: 'notes', keys: [key] });
  return true;
}

/* ------------------------------ 備份 ------------------------------ */
export function exportMine() { return M.exportMine(st); }
export const parseMine = M.parseMine;
/* mode：'merge'（以 updatedAt 較新者為準）或 'replace'（以檔案內容取代） */
export async function applyMineImport(p, mode) {
  if (!p || !p.present) return { changed: 0 };
  let changed = 0;
  if (mode === 'replace') {
    const t = stamp();
    /* 目前有、檔案沒有的單字本改成墓碑（保留 ID，讓之後的合併不會再把它帶回來） */
    Object.keys(st.lists).forEach(id => { if (!p.lists[id] && !st.lists[id].deleted) st.lists[id] = M.cleanList({ id, deleted: true, createdAt: st.lists[id].createdAt, updatedAt: t }); });
    Object.keys(p.lists).forEach(id => { st.lists[id] = p.lists[id]; changed++; });
    st.notes = { ...p.notes }; st.tagDefs = { ...p.tagDefs }; st.tagLinks = { ...p.tagLinks };
    changed += Object.keys(p.notes).length + Object.keys(p.tagLinks).length;
  } else {
    ['lists', 'notes', 'tagDefs', 'tagLinks'].forEach(k => { const r = M.mergeMap(st[k], p[k]); st[k] = r.map; changed += r.changed; });
  }
  Object.keys(st.lists).forEach(id => dirtyLists.add(id));
  dirtyMeta = true;
  await flushReplace(mode === 'replace');
  notify({ type: 'import' });
  return { changed };
}
/* 覆蓋：直接寫入（不與儲存中的舊資料合併） */
async function flushReplace(replace) {
  if (!replace) { await flush(); return; }
  dirtyLists.clear(); dirtyMeta = false;
  const d = db();
  if (d) {
    try {
      const t = d.transaction([LIST_STORE, 'meta'], 'readwrite');
      const ls = t.objectStore(LIST_STORE), ms = t.objectStore('meta');
      ls.clear();
      Object.values(st.lists).forEach(l => ls.put(l));
      ms.put({ key: META_NOTES, value: st.notes, updatedAt: Date.now() });
      ms.put({ key: META_TAGS, value: { v: M.MINE_VERSION, defs: st.tagDefs, links: st.tagLinks }, updatedAt: Date.now() });
      await txDone(t);
    } catch (e) { lastError = 'IndexedDB 寫入失敗，個人單字本與筆記已改由 localStorage 備援保存。'; }
  }
  saveLS();
  try { if (channel) channel.postMessage({ from: TAB }); } catch (e) { /* noop */ }
}
/* 清除個人學習紀錄時一併清除（單字本、筆記、標籤都是學生自己建立的內容） */
export async function clearAll() {
  const t = stamp();
  Object.keys(st.lists).forEach(id => { st.lists[id] = M.cleanList({ id, deleted: true, createdAt: st.lists[id].createdAt, updatedAt: t }); });
  st.notes = {}; st.tagLinks = {};
  st.tagDefs = {};
  await flushReplace(true);
  notify({ type: 'clear' });
}
export function counts() {
  return { lists: allLists().length, archived: allLists().filter(l => l.archived).length, notes: noteCount(), tags: allTags().filter(t => !t.preset).length, tagged: Object.values(st.tagLinks).filter(v => v.t.length).length };
}
/* 測試與除錯用 */
export function _state() { return st; }
