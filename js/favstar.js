/* ==========================================================================
   測驗個別字義星星收藏 (沿用 GSAT Vocabulary Lab v8.2.3 的做法)
   位置：測驗選項 (作答後)、答案解析「同一詞條的其他字義」、配對題正確配對、測驗結果回顧與完整試卷。
   撰寫題的誘答沒有記錄字義、但拼字與官方詞條完全相同時 (qview.optionEntryId)，星星收藏整個詞條 (entryStates.fav，
   與分級字庫的詞條收藏同一筆紀錄；Howard 2026-12-18 決定)，不指定是哪一個字義。
   - 收藏一律以字義 senseId 為單位，直接寫入本站既有的 senseStates.fav (與分級字庫、單字卡、單字本、
     「收藏這個字義」按鈕是同一筆紀錄)；不新增資料表、儲存鍵或備份欄位，同一個字義不可能重複收藏。
   - 只對字庫中確實存在的 senseId 顯示星星。呼叫端只能傳入題目資料中明確記錄的 senseId
     (選項的 senseId、配對題 pairs[].senseId、同一詞條的字義清單)，不可依英文拼字或中文字義推測。
   - 收藏只改 fav／favAt：不改熟悉度、首次／最近學習時間、FSRS 排程、作答紀錄、錯題本與學習分析。
   - 點擊在 document 捕捉階段處理並停止傳遞：不會選取選項、提交答案、前往下一題、播放發音或展開其他區塊。
   - 先更新畫面，再確認已寫入 (IndexedDB 讀回同一筆紀錄，或 IndexedDB 失敗時 localStorage 備援快照)；
     寫入失敗時還原紀錄與星星，並顯示錯誤提示 (不顯示成功)。
   - 不修改 store.js：Phase 5 基準保存檢查要求學習紀錄程式 (store／backup／qstore／srs) 與 v0.15.6 相同，
     這裡只使用 store 既有的 applyChange／restore (不進全站復原堆疊，與單字卡相同)、subscribe、getStatus、getDB、lsGet。
   - 所有星星與「收藏這個字義」主要按鈕都依 store 即時同步 (同頁、其他分頁、匯入備份後)。
   ========================================================================== */
import * as store from './store.js';
import { esc, icon, toast } from './ui.js';

export const MSG_ON = '已加入單字本';
export const MSG_OFF = '已取消收藏';
export const MSG_FAIL = '收藏沒有儲存成功，請再試一次';
export const EVENT = 'vocab6000:sensefav'; // 收藏成功後在 document 上發出，detail = { senseId, on } 或 { entryId, on } (詞條星星)
const TITLE_ON = '已收藏(再點一下取消)';
const TITLE_OFF = '加入單字本';
const TITLE_ENTRY_OFF = '加入單字本(整個詞條)';

const SAVE_TIMEOUT = 5000;   // 等待寫入結果的上限；逾時以讀回結果為準

const pending = new Set();
let installed = false;

/* IndexedDB 中這個字義 (kind 'sense') 或詞條 (kind 'entry') 目前的收藏狀態 (讀不到時回傳 null) */
function idbFav(kind, id) {
  return new Promise(resolve => {
    const db = store.getDB();
    if (!db) { resolve(null); return; }
    const name = kind === 'entry' ? store.STORE_ENTRY : store.STORE_SENSE;
    try {
      const r = db.transaction(name, 'readonly').objectStore(name).get(id);
      r.onsuccess = () => resolve(r.result ? !!r.result.fav : false);
      r.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}
/* localStorage 備援快照中的收藏狀態 (快照格式見 store.js snapshot()：字義 s[id][1]、詞條 e[id][0] 為收藏 1／0) */
function lsFav(kind, id) {
  const snap = store.lsGet(store.LS_BACKUP, null);
  const part = snap && typeof snap === 'object' ? (kind === 'entry' ? snap.e : snap.s) : null;
  if (!part) return null;
  const a = part[id];
  return a ? a[kind === 'entry' ? 0 : 1] === 1 : false;
}
/*
  確認這次修改已寫入：回傳 Promise<boolean>。
  - IndexedDB 可用：等 store 的 'saved'／'error' 事件；'saved' 後讀回 IndexedDB 確認 (較早一批的寫入完成時還沒有這次的修改，就繼續等)；
    'error' (IndexedDB 寫入失敗) 時 store 已同步寫入 localStorage 備援快照，以快照內容為準。
  - 只有 localStorage：等備援快照寫入後讀回快照。兩邊都無法使用：false。
*/
function confirmSaved(kind, id, want) {
  const st = store.getStatus();
  if (!st.idb && !st.ls) return Promise.resolve(false);
  return new Promise(resolve => {
    let done = false, timer = null, off = null;
    const finish = ok => { if (done) return; done = true; clearTimeout(timer); if (off) off(); resolve(ok); };
    const check = async evtType => {
      if (done) return;
      if (evtType === 'error') { finish(lsFav(kind, id) === want); return; }
      const now = store.getStatus().idb ? await idbFav(kind, id) : lsFav(kind, id);
      if (now === want) finish(true);
      else if (evtType === 'timeout') finish(false);
    };
    off = store.subscribe(evt => { if (evt.type === 'saved' || evt.type === 'error') check(evt.type); });
    timer = setTimeout(() => check('timeout'), SAVE_TIMEOUT);
  });
}

/* 字庫中確實存在的字義 ID 才可收藏 */
export function isValidSense(data, sid) {
  return !!(typeof sid === 'string' && sid && data && data.senseById && data.senseById.has(sid));
}

/* 星星按鈕 (未收藏＝空心、已收藏＝實心)；label 為字義說明 (英文、詞性、中文)，只在答案公布後使用 */
export function starHTML(data, sid, label, cls = '') {
  if (!isValidSense(data, sid)) return '';
  const on = store.isSenseFav(sid);
  const eid = (data.senseToEntry && data.senseToEntry.get(sid)) || '';
  return `<button type="button" class="fav-star${cls ? ' ' + cls : ''}" data-fav-sid="${esc(sid)}" data-fav-eid="${esc(eid)}" aria-pressed="${on}" aria-label="${esc('收藏字義：' + (label || sid))}" title="${on ? TITLE_ON : TITLE_OFF}">${icon('star')}</button>`;
}

/* 詞條星星 (撰寫題誘答：收藏整個詞條)；label 為詞頭與字庫字義 */
export function entryStarHTML(data, eid, label, cls = '') {
  if (!eid || !data || !data.byId || !data.byId.has(eid)) return '';
  const on = store.isEntryFav(eid);
  return `<button type="button" class="fav-star${cls ? ' ' + cls : ''}" data-fav-entry="${esc(eid)}" aria-pressed="${on}" aria-label="${esc('收藏詞條：' + (label || eid))}" title="${on ? TITLE_ON : TITLE_ENTRY_OFF}">${icon('star')}</button>`;
}

/* 「收藏這個字義」主要按鈕的內容 (測驗回饋、結果回顧共用) */
export function mainLabelHTML(on) { return `${icon('star')}${on ? '已收藏' : '收藏這個字義'}`; }

/* 依目前紀錄更新畫面上所有星星與主要收藏按鈕 (不重繪頁面，展開中的區塊與焦點不受影響) */
export function sync(root = document) {
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll('[data-fav-sid]').forEach(b => {
    const on = store.isSenseFav(b.dataset.favSid);
    if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
    b.title = on ? TITLE_ON : TITLE_OFF;
  });
  root.querySelectorAll('[data-fav-entry]').forEach(b => {
    const on = store.isEntryFav(b.dataset.favEntry);
    if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
    b.title = on ? TITLE_ON : TITLE_ENTRY_OFF;
  });
  root.querySelectorAll('[data-fav-main]').forEach(b => {
    const on = store.isSenseFav(b.dataset.favMain);
    if (b.getAttribute('aria-pressed') === String(on) && b.classList.contains('on') === on) return;
    b.setAttribute('aria-pressed', String(on));
    b.classList.toggle('on', on);
    b.innerHTML = mainLabelHTML(on);
  });
}

function setBusy(kind, id, busy) {
  const sel = kind === 'entry' ? '[data-fav-entry]' : '[data-fav-sid], [data-fav-main]';
  document.querySelectorAll(sel).forEach(b => {
    if ((kind === 'entry' ? b.dataset.favEntry : (b.dataset.favSid || b.dataset.favMain)) !== id) return;
    if (busy) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy');
  });
}
/* 收藏寫入的共用流程：先更新畫面，確認寫入成功才提示；失敗時還原 */
async function commit(kind, id, on, op, label) {
  const key = kind + ':' + id;
  pending.add(key);
  setBusy(kind, id, true);
  let res = null;
  try { res = store.applyChange([op], label); } catch (e) { console.error('[favstar]', e); res = null; }
  let ok = !!res;
  if (res && res.count) {
    sync();
    try { ok = await confirmSaved(kind, id, on); } catch (e) { ok = false; }
    if (!ok) { try { store.restore(res.before, '收藏未儲存，已還原'); } catch (e) { console.error('[favstar] restore', e); } }
  }
  pending.delete(key);
  setBusy(kind, id, false);
  sync();
  if (!ok) { toast(MSG_FAIL); return null; }
  const now = kind === 'entry' ? store.isEntryFav(id) : store.isSenseFav(id);
  toast(now ? MSG_ON : MSG_OFF);
  try { document.dispatchEvent(new CustomEvent(EVENT, { detail: kind === 'entry' ? { entryId: id, on: now } : { senseId: id, on: now } })); } catch (e) { /* noop */ }
  return now;
}

/*
  切換一個字義的收藏。回傳 Promise：成功時為新的狀態 (true／false)，失敗或略過時為 null。
  同一個字義寫入中時忽略重複點擊 (避免快速連點造成狀態錯亂；紀錄本身以 senseId 為鍵，不會重複)。
*/
export function toggle(sid, eid) {
  if (!sid || pending.has('sense:' + sid)) return Promise.resolve(null);
  const on = !store.isSenseFav(sid);
  return commit('sense', sid, on, { kind: 'sense', id: sid, entryId: eid || undefined, fav: on }, on ? '收藏字義' : '取消收藏字義');
}
/* 切換整個詞條的收藏 (撰寫題誘答的詞條星星)；只改詞條的 fav／favAt，不改各字義的收藏與熟悉度 */
export function toggleEntry(eid) {
  if (!eid || pending.has('entry:' + eid)) return Promise.resolve(null);
  const on = !store.isEntryFav(eid);
  return commit('entry', eid, on, { kind: 'entry', id: eid, fav: on }, on ? '收藏詞條' : '取消收藏詞條');
}

/* 安裝一次 (app.js 啟動時)：全站事件委派與同步 */
export function install() {
  if (installed) return;
  installed = true;
  document.addEventListener('click', e => {
    const b = e.target && e.target.closest ? e.target.closest('[data-fav-sid], [data-fav-entry]') : null;
    if (!b) return;
    // 只收藏：不讓外層的選項、作答、下一題、發音、展開等處理程序收到這次點擊
    e.stopPropagation();
    e.preventDefault();
    if (b.getAttribute('aria-busy') === 'true') return;
    if (b.dataset.favEntry) toggleEntry(b.dataset.favEntry);
    else toggle(b.dataset.favSid, b.dataset.favEid);
  }, true);
  document.addEventListener('keydown', e => {
    // 焦點在星星上時，Enter／空白鍵只用來按這顆星星 (不暫停測驗、不確認答案、不前往下一題)
    const b = e.target && e.target.closest ? e.target.closest('[data-fav-sid], [data-fav-entry]') : null;
    if (b && (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar')) e.stopPropagation();
  }, true);
  store.subscribe(evt => {
    if (evt.type === 'change' || evt.type === 'external' || evt.type === 'import' || evt.type === 'clear') sync();
  });
}
