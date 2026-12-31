/* ==========================================================================
   篩選、搜尋、排序(純計算，不操作畫面)
   兩層比對：
   - 詞條層條件：官方級別 (Level 1～6)、教材狀態、字詞類型、多義字、多詞性、收藏、學習狀態、字母、單字搜尋
   - 字義層條件：字義類型 (一般／熟字僻義)、詞性、熟悉度、中文／詞性／例句搜尋
   opts.all = true (分級字庫頁)：列出全部官方詞條，未核准詞條只能以詞頭、搜尋形式、官方詞性、級別找到。
   詞條至少有一個字義通過全部字義層條件才會列出；結果同時回報「唯一詞條數」與「符合字義數」。
   ========================================================================== */
import { normalizeForMatch } from './ui.js';
import { cmpAlpha, getData, TYPE_FILTERS, POS_NAMES } from './data.js';
import * as store from './store.js';
import { entryLevel, meanLevel, isLearned, isFavAny } from './progress.js';
import * as mine from './mine/mstore.js';
import { lemmaHits } from './lemma.js';

export const SCOPES = [
  { key: 'en',  label: '英文單字' },
  { key: 'zh',  label: '中文意思' },
  { key: 'pos', label: '詞性' },
  { key: 'ex',  label: '例句' },
];

export const SORTS = [
  { key: 'alpha',     label: '字母 A → Z' },
  { key: 'alphaDesc', label: '字母 Z → A' },
  { key: 'ceec',      label: '級別 Level 1 → 6 (官方順序)' },
  { key: 'ceecDesc',  label: '級別 Level 6 → 1 (官方順序)' },
  { key: 'levelAsc',  label: '熟悉度 低 → 高' },
  { key: 'levelDesc', label: '熟悉度 高 → 低' },
  { key: 'random',    label: '隨機排序' },
];

export const SENSE_THRESHOLDS = [0, 3, 4, 5];

export function defaultState() {
  return {
    q: '',
    scopes: SCOPES.map(s => s.key),
    years: [], parts: [], origins: [], kinds: [], posGroups: [], types: [], levels: [],
    ceecLevels: [],   // 官方級別 1～6 (詞條層)
    content: '',      // '' | 'ready' | 'pending' (教材狀態)
    minSenses: 0, multiPos: false, repeated: false,
    fav: '',       // '' | 'fav' | 'unfav'
    learned: '',   // '' | 'learned' | 'unlearned'
    letter: '',
    sort: 'alpha',
    seed: 1,
    tags: [],      // Phase 8：個人標籤(字義層條件；詞條的標籤套用到全部字義)
    tagMode: 'any',// any＝任一標籤、all＝同時具有全部標籤
  };
}

export function sanitizeState(s) {
  const d = defaultState();
  if (!s || typeof s !== 'object') return d;
  const arr = (v, ok) => Array.isArray(v) ? [...new Set(v.filter(ok))] : [];
  const str = x => typeof x === 'string';
  const scopes = arr(s.scopes, x => SCOPES.some(sc => sc.key === x));
  return {
    q: str(s.q) ? s.q.slice(0, 200) : '',
    scopes: scopes.length ? scopes : d.scopes,
    years: arr(s.years, x => Number.isInteger(x)),
    parts: arr(s.parts, str),
    origins: arr(s.origins, x => x === 'options' || x === 'passage'),
    kinds: arr(s.kinds, x => x === 'original' || x === 'extended'),
    posGroups: arr(s.posGroups, x => ['n', 'v', 'adj', 'adv', 'other'].includes(x)),
    types: arr(s.types, x => TYPE_FILTERS.some(t => t.key === x)),
    levels: arr(s.levels, x => Number.isInteger(x) && x >= 0 && x <= 4),
    ceecLevels: arr(s.ceecLevels, x => Number.isInteger(x) && x >= 1 && x <= 6),
    content: s.content === 'ready' || s.content === 'pending' ? s.content : '',
    minSenses: SENSE_THRESHOLDS.includes(s.minSenses) ? s.minSenses : 0,
    multiPos: !!s.multiPos,
    repeated: !!s.repeated,
    fav: s.fav === 'fav' || s.fav === 'unfav' ? s.fav : '',
    learned: s.learned === 'learned' || s.learned === 'unlearned' ? s.learned : '',
    letter: str(s.letter) && /^([a-z]|#)$/.test(s.letter) ? s.letter : '',
    sort: SORTS.some(x => x.key === s.sort) ? s.sort : 'alpha',
    seed: Number.isInteger(s.seed) && s.seed > 0 ? s.seed : 1,
    tags: arr(s.tags, x => typeof x === 'string' && /^T(-[a-z]{2,12}|[A-Z0-9]{6,24})$/.test(x)),
    tagMode: s.tagMode === 'all' ? 'all' : 'any',
  };
}

export function activeFilterCount(s, ignoreFav) {
  return (s.ceecLevels || []).length + (s.content ? 1 : 0) + s.years.length + s.parts.length + s.origins.length + s.kinds.length + s.posGroups.length
    + s.types.length + s.levels.length + (s.minSenses ? 1 : 0) + (s.multiPos ? 1 : 0) + (s.repeated ? 1 : 0)
    + (s.fav && !ignoreFav ? 1 : 0) + (s.learned ? 1 : 0) + (s.letter ? 1 : 0) + ((s.tags || []).length ? 1 : 0);
}
export function hasSenseFilters(s) {
  return !!(s.years.length || s.parts.length || s.origins.length || s.kinds.length || s.posGroups.length || s.levels.length || (s.tags || []).length);
}

/* 詞性搜尋：支援 adj / adj. / 形容詞 / 動詞 等寫法 */
function posQuery(q) {
  const t = q.replace(/[.\s]+$/g, '').replace(/^\s+/, '');
  if (!t) return null;
  const names = (getData() && getData().posNames) || POS_NAMES;
  const hits = new Set();
  Object.keys(names).forEach(k => {
    if (names[k] === t || (t === '動詞' && /動詞$/.test(names[k]) && k !== 'aux')) hits.add(k);
  });
  return { raw: t, names: hits, latin: /^[a-z-]+$/.test(t) };
}
function matchPos(tokens, pq) {
  if (!pq) return false;
  for (const p of tokens) {
    if (p === pq.raw || pq.names.has(p)) return true;
    if (pq.latin && p.startsWith(pq.raw)) return true;
  }
  return false;
}
function senseMatchesQuery(s, nq, sc, pq) {
  const h = s._.hay;
  if (sc.en && h.en.indexOf(nq) !== -1) return true;
  if (sc.zh && h.zh.indexOf(nq) !== -1) return true;
  if (sc.pos && matchPos(h.pos, pq)) return true;
  if (sc.ex && (h.ex.indexOf(nq) !== -1 || h.exzh.indexOf(nq) !== -1)) return true;
  if (sc.src && h.src.indexOf(nq) !== -1) return true;
  return false;
}

/*
  回傳 { items: [{ e, matched: Set<senseId>|null }], entryCount, senseCount }
  matched 為 null 表示全部字義都符合(沒有字義層條件時)。
  opts.forceFav：「我的單字本」頁固定只列出收藏。
  opts.base：Phase 8 單字本(Map<entryId, Set<senseId>>)；只列出單字本中的詞條與字義。
  opts.exactFirst：Phase 5.2 (分級字庫預設搜尋流程)：排序為「字母 A → Z」且搜尋範圍含「英文單字」時，
    在篩選完成後把與完整查詢相符的詞頭置頂，其次是完整相符的詞形或搜尋形式，其餘維持 A → Z。
    只改順序，不改變符合的詞條、字義與計數；未指定時 (其他頁面、其他排序) 行為不變。
  變化形 (struck、children、bigger)：搜尋範圍含「英文單字」時，原形 (strike、child、big) 視同命中英文單字，
    所有使用同一組條件的頁面 (單字卡、測驗、複習計畫…) 結果一致；exactFirst 時排在完整相符之後、其他命中之前。
    回傳的 lemmas 為結果中因此命中的詞條 [{ e, base, tags }]，供畫面說明原因。
*/
export function filterAndSort(data, state, opts = {}) {
  const nq = normalizeForMatch(state.q.trim());
  const pq = nq ? posQuery(nq) : null;
  const sc = Object.fromEntries(state.scopes.map(k => [k, true]));
  const lemma = lemmaHits(data, sc.en ? nq : '');
  const Y = state.years.length ? new Set(state.years) : null;
  const P = state.parts.length ? new Set(state.parts) : null;
  const O = state.origins.length ? new Set(state.origins) : null;
  const K = state.kinds.length ? new Set(state.kinds) : null;
  const G = state.posGroups.length ? state.posGroups : null;
  const L = state.levels.length ? new Set(state.levels) : null;
  const T = state.types.length ? TYPE_FILTERS.filter(t => state.types.includes(t.key)) : null;
  const tagIds = (state.tags || []).length && mine.isReady() ? state.tags : null;
  const TG = tagIds ? new Set(mine.senseIdsForTags(tagIds, state.tagMode)) : null;
  const B = opts.base || null;
  const senseFilter = !!(Y || P || O || K || G || L || TG || B);
  const fav = opts.forceFav ? 'fav' : state.fav;
  const CL = (state.ceecLevels || []).length ? new Set(state.ceecLevels) : null;
  const pool = opts.all && data.allEntries ? data.allEntries : data.entries;

  const items = [];
  let senseCount = 0;
  for (const e of pool) {
    const bset = B ? B.get(e.entryId) : null;
    if (CL && !CL.has(e.ceecLevel)) continue;
    if (state.content === 'ready' && !(e.senses || []).length) continue;
    if (state.content === 'pending' && (e.senses || []).length) continue;
    if (B && !bset) continue;
    if (T && !T.some(t => t.test(e))) continue;
    if (state.minSenses && (e.senses || []).length < state.minSenses) continue;
    if (state.multiPos && !e._.multiPos) continue;
    if (state.repeated && !e._.repeated) continue;
    if (state.letter && e._.letter !== state.letter) continue;
    if (fav === 'fav' && !isFavAny(e)) continue;
    if (fav === 'unfav' && isFavAny(e)) continue;
    if ((fav || state.learned) && !(e.senses || []).length) continue;   // 學習狀態、收藏篩選只針對可學習詞條 (教材建置中不列入)
    if (state.learned === 'learned' && !isLearned(e)) continue;
    if (state.learned === 'unlearned' && isLearned(e)) continue;

    const wordHit = nq && sc.en && (e._.hayWord.indexOf(nq) !== -1 || lemma.has(e.entryId));
    let matched = null;
    if (!(e.senses || []).length) {
      // 教材建置中的官方詞條：只能以詞頭／搜尋形式 (或官方詞性) 找到，不受字義層條件影響時才列出
      if (senseFilter) continue;
      if (nq && !wordHit && !(sc.pos && matchPos(e.pos, pq))) continue;
      items.push({ e, matched: null });
      continue;
    }
    if (senseFilter || (nq && !wordHit)) {
      matched = new Set();
      for (const s of e.senses || []) {
        const x = s._;
        if (bset && !bset.has(s.senseId)) continue;
        if (TG && !TG.has(s.senseId)) continue;
        if (Y && !Y.has(x.year)) continue;
        if (P && !P.has(x.part)) continue;
        if (O && !O.has(x.origin)) continue;
        if (K && !K.has(s.kind)) continue;
        if (G && !G.some(g => x.posGroups.has(g))) continue;
        if (L && !L.has(store.getSenseLevel(s.senseId))) continue;
        if (nq && !wordHit && !senseMatchesQuery(s, nq, sc, pq)) continue;
        matched.add(s.senseId);
      }
      if (!matched.size) continue;
    }
    senseCount += matched ? matched.size : (e.senses || []).length;
    items.push({ e, matched });
  }
  let sorted = sortItems(items, state.sort, state.seed);
  if (opts.exactFirst && nq && sc.en && state.sort === 'alpha') sorted = exactFirst(sorted, nq, lemma);
  const lemmas = lemma.size ? sorted.filter(it => lemma.has(it.e.entryId)).map(it => ({ e: it.e, ...lemma.get(it.e.entryId) })) : [];
  return { items: sorted, entryCount: items.length, senseCount, lemmas };
}

/* 完整相符置頂 (穩定排序：同一層內維持原本的 A → Z)。比對沿用 normalizeForMatch (大小寫、全形空白等) 與查詢字串前後空白去除 */
export function exactMatchTier(e, nq) {
  if (normalizeForMatch(e.headword) === nq) return 0;
  const forms = [...(e.variants || []), ...((e.forms || []).map(f => f && f.text))];
  if (forms.some(f => f != null && normalizeForMatch(String(f).trim()) === nq)) return 1;
  return 2;
}
/* 順序：詞頭完整相符 → 詞形／搜尋形式完整相符 → 查詢為其變化形的原形 → 其他命中 */
function exactFirst(list, nq, lemma) {
  const tiers = [[], [], [], []];
  list.forEach(it => { const t = exactMatchTier(it.e, nq); tiers[t === 2 && !lemma.has(it.e.entryId) ? 3 : t].push(it); });
  return tiers[0].concat(tiers[1], tiers[2], tiers[3]);
}

export function sortItems(list, sort, seed) {
  const a = list.slice();
  const cache = new Map();
  const lv = it => { let v = cache.get(it.e.entryId); if (v === undefined) { v = entryLevel(it.e) * 10 + meanLevel(it.e); cache.set(it.e.entryId, v); } return v; };
  const rank = it => it.e._.alphaRank;
  switch (sort) {
    case 'alphaDesc': a.sort((x, y) => rank(y) - rank(x)); break;
    case 'ceec': case 'question': case 'yearOld': a.sort((x, y) => (x.e._.orderOld - y.e._.orderOld)); break;
    case 'ceecDesc': case 'yearNew': a.sort((x, y) => (y.e.ceecLevel - x.e.ceecLevel) || (x.e._.orderOld - y.e._.orderOld)); break;
    case 'levelAsc': a.sort((x, y) => (lv(x) - lv(y)) || (rank(x) - rank(y))); break;
    case 'levelDesc': a.sort((x, y) => (lv(y) - lv(x)) || (rank(x) - rank(y))); break;
    case 'freq-unused': a.sort((x, y) => (y.e._.freq - x.e._.freq) || (y.e._.years.length - x.e._.years.length) || (rank(x) - rank(y))); break;
    case 'random': {
      const rnd = mulberry32(seed || 1);
      a.sort((x, y) => rank(x) - rank(y));
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      break;
    }
    default: a.sort((x, y) => rank(x) - rank(y));
  }
  return a;
}

function mulberry32(s) {
  return function () {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
