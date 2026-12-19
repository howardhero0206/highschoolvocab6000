/* ==========================================================================
   Phase 8 智慧單字本與單字本解析
   - 10 個智慧單字本由實際學習紀錄即時計算(熟悉度、收藏、錯題本、FSRS 排程、標籤)，不另外儲存，也不會寫入任何紀錄。
   - resolve(key) 把任何「單字本鍵」轉成字義清單，供字庫列表、單字卡、智慧複習、測驗、學習計畫、列印與匯出共用：
       L…                 自訂單字本
       smart:<key>        智慧單字本
       tag:<標籤ID>       單一標籤
       tags:any|all:<ID,ID> 多個標籤交叉篩選(任一／全部)
   ========================================================================== */
import * as store from '../store.js';
import * as srs from '../srs/engine.js';
import * as SM from '../srs/model.js';
import * as qstore from '../quiz/qstore.js';
import { bySense, activeErrorSet } from '../quiz/notebook.js';
import * as mine from './mstore.js';
import { baseFromSenseIds } from './model.js';
import { hfRule } from '../gsatx.js';

export const HIGH_FREQ_YEARS = 2;   // 與學習計畫、測驗的「歷屆高頻」相同：出現在 2 個以上學年度
export const MULTI_SENSE_MIN = 3;   // 與單字卡、學習計畫的「多義字」相同：3 個以上字義

export const SMART = Object.freeze([
  { key: 'fav', label: '我的收藏', icon: 'star', desc: '妳收藏的字義，以及收藏詞條的全部字義。' },
  { key: 'errors', label: '我的錯題', icon: 'flag', desc: '錯題本中尚未改善、也沒有隱藏的字義(與錯題本「待加強」相同)。' },
  { key: 'weak', label: '不熟悉的字義', icon: 'target', desc: '熟悉度標記為「不熟悉」的字義。' },
  { key: 'vague', label: '模糊印象的字義', icon: 'refresh', desc: '熟悉度標記為「模糊印象」的字義。' },
  { key: 'leech', label: '反覆遺忘的字義', icon: 'undo', desc: '反覆忘記(智慧複習評 Again 或單字卡評「不會」，以日數計)的字義，與智慧複習「反覆忘記」清單相同的規則。' },
  { key: 'mastered', label: '已熟練字彙', icon: 'check', desc: '熟悉度為「已熟練」的字義。' },
  { key: 'highfreq', label: '歷屆高頻字彙', icon: 'layers', get desc() { return hfRule(); } },   // 對照資料是否已上線由 gsatx.js 判斷
  { key: 'poly', label: '多義字加強', icon: 'layers', desc: `${MULTI_SENSE_MIN} 個以上字義、妳已開始學習(至少一個字義有熟悉度)的詞條中，尚未熟練的字義。` },
  { key: 'exam', label: '考前必背字彙', icon: 'flag', desc: '妳標記「考前必背」標籤的字彙，以及尚未熟練、且為歷屆高頻／曾答錯未改善／反覆遺忘的學測一般字義。' },
  { key: 'due', label: '今日待複習字義', icon: 'clock', desc: '智慧複習排程今天到期(含逾期)的字義。' },
]);
export const SMART_BY_KEY = Object.fromEntries(SMART.map(s => [s.key, s]));

let data = null;
let cache = { v: -1, at: 0, sets: null };
let version = 0;
export function init(d) {
  data = d;
  const bump = () => { version++; };
  store.subscribe(evt => { if (evt.type !== 'saved' && evt.type !== 'error') bump(); });
  srs.subscribe(bump);
  qstore.subscribe(bump);
  mine.subscribe(bump);
}

function allSenses(fn) { const out = []; data.entries.forEach(e => (e.senses || []).forEach(s => { if (fn(s, e)) out.push(s.senseId); })); return out; }

function computeSets(now) {
  const lv = store.getSenseLevel;
  const out = {};
  out.fav = allSenses((s, e) => store.isSenseFav(s.senseId) || store.isEntryFav(e.entryId));
  let errors = new Set();
  try { errors = activeErrorSet(bySense(qstore.allResults()), qstore.getNotes()); } catch (e) { /* 沒有測驗紀錄 */ }
  out.errors = allSenses(s => errors.has(s.senseId));
  out.weak = allSenses(s => lv(s.senseId) === 1);
  out.vague = allSenses(s => lv(s.senseId) === 2);
  out.mastered = allSenses(s => lv(s.senseId) === 4);
  const leech = new Set(), due = new Set();
  try {
    if (srs.isReady()) {
      const c = srs.ctx(now, () => true);
      data.entries.forEach(e => (e.senses || []).forEach(s => {
        const b = SM.dueBucket(c.state(s.senseId), c.now);
        if (b === 'today' || b === 'overdue') due.add(s.senseId);
        if (SM.isLeech(c.forget(s.senseId))) leech.add(s.senseId);
      }));
    }
  } catch (e) { console.error('[smart] srs', e); }
  out.leech = allSenses(s => leech.has(s.senseId));
  out.due = allSenses(s => due.has(s.senseId));
  const high = e => (e._.years || []).length >= HIGH_FREQ_YEARS;
  out.highfreq = allSenses((s, e) => high(e));
  out.poly = allSenses((s, e) => (e.senses || []).length >= MULTI_SENSE_MIN && (e.senses || []).some(x => lv(x.senseId) > 0) && lv(s.senseId) < 4);
  const examTagged = new Set(mine.isReady() ? mine.senseIdsForTags(['T-exam']) : []);
  out.exam = allSenses((s, e) => examTagged.has(s.senseId)
    || (s.kind === 'original' && lv(s.senseId) < 4 && (high(e) || errors.has(s.senseId) || leech.has(s.senseId))));
  return out;
}
function sets() {
  const now = Date.now();
  if (!cache.sets || cache.v !== version || now - cache.at > 60000) cache = { v: version, at: now, sets: computeSets(now) };
  return cache.sets;
}
export function smartIds(key) { const s = sets(); return s[key] ? s[key].slice() : []; }
export function smartCounts() { const s = sets(); return Object.fromEntries(SMART.map(x => [x.key, s[x.key].length])); }

/* 解析任何單字本鍵 → { key, kind, title, desc, ids, editable, list?, tags? }；無效時回傳 null */
export function resolve(key) {
  const k = String(key || '');
  if (k.startsWith('smart:')) {
    const d = SMART_BY_KEY[k.slice(6)];
    if (!d) return null;
    return { key: k, kind: 'smart', title: d.label, desc: d.desc, icon: d.icon, ids: smartIds(d.key), editable: false };
  }
  if (k.startsWith('tag:')) {
    const t = mine.getTag(k.slice(4));
    if (!t) return null;
    return { key: k, kind: 'tag', title: `標籤：${t.name}`, desc: '有這個標籤的詞條(全部字義)與字義。標籤是妳自己的分類，不是字庫的正式分類。', icon: 'flag', ids: mine.senseIdsForTags([t.id]), editable: false, tags: [t] };
  }
  if (k.startsWith('tags:')) {
    const m = /^tags:(any|all):([A-Za-z0-9,-]+)$/.exec(k);
    if (!m) return null;
    const tags = m[2].split(',').map(id => mine.getTag(id)).filter(Boolean);
    if (!tags.length) return null;
    const mode = m[1];
    return { key: k, kind: 'tags', title: `標籤篩選：${tags.map(t => t.name).join(mode === 'all' ? ' ＋ ' : ' 或 ')}`, desc: mode === 'all' ? '同時有全部所選標籤的字義。' : '有任一所選標籤的字義。', icon: 'filter', ids: mine.senseIdsForTags(tags.map(t => t.id), mode), editable: false, tags, mode };
  }
  const l = mine.getList(k);
  if (!l) return null;
  return { key: k, kind: 'custom', title: l.name, desc: l.desc, icon: 'star', ids: mine.senseIdsOf(l.id), editable: true, list: l };
}
export function baseFor(key) {
  const r = resolve(key);
  return r ? baseFromSenseIds(r.ids, data) : new Map();
}
