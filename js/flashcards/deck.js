/* ==========================================================================
   單字卡：學習範圍篩選與牌組建立(純計算，不操作畫面、不讀寫紀錄)
   - 範圍條件與字庫頁相同採「兩層」：詞條層(收藏以外的多義字／多詞性／歷屆重複)與
     字義層(級別、一般／熟字僻義、熟悉度、收藏)；詞條至少有一個字義通過才會納入。
   - 卡片單位：entry＝一張卡一個詞條(只呈現通過條件的字義)；sense＝一張卡一個字義。
   - 例句挖空找不到可靠位置、裝置不支援語音時，該卡片會被略過並計數，不會產生錯誤內容。
   ========================================================================== */
import { makeCloze } from './cloze.js';

export const MODES = [
  { key: 'en-zh', label: '英翻中', desc: '正面英文，背面中文字義', icon: 'cards' },
  { key: 'zh-en', label: '中翻英', desc: '正面中文字義，背面英文', icon: 'cards' },
  { key: 'original', label: '一般字義', desc: '只評價一般字義 (不含熟字僻義)，其他字義可展開查看', icon: 'target' },
  { key: 'multi', label: '多重字義', desc: '一次呈現詞條的各個字義，分別評價', icon: 'layers', entryOnly: true },
  { key: 'cloze', label: '例句挖空', desc: '依例句上下文回想單字', icon: 'list' },
  { key: 'listen-meaning', label: '聽音辨義', desc: '播放發音後回想字義', icon: 'sound', speech: true },
  { key: 'listen-spell', label: '聽音拼字', desc: '播放發音後輸入單字', icon: 'keyboard', speech: true },
  { key: 'mixed', label: '混合模式', desc: '依設定混合不同學習方式', icon: 'shuffle' },
];
export const BASE_MODES = MODES.filter(m => m.key !== 'mixed').map(m => m.key);
const MERGE_MODES = new Set(['en-zh', 'zh-en', 'original', 'listen-meaning']);
export const MODE_LABEL = Object.fromEntries(MODES.map(m => [m.key, m.label]));
export const SIZES = [10, 20, 30, 50, 100, 0]; // 0＝全部符合條件
export const ORDERS = [
  { key: 'random', label: '隨機順序' },
  { key: 'original', label: '依原始順序(官方級別及順序)' },
  { key: 'alpha', label: '字母順序' },
];
export const MULTI_SENSE_MIN = 3; // 多義字＝3 個以上字義(與字庫頁「3 個以上字義」相同)

export function defaultConfig() {
  return {
    source: 'all',          // all | library | my | wlist(Phase 8：我的單字本)
    wlistKey: null,
    years: [], parts: [],
    unit: 'sense',          // sense | entry
    kinds: 'all',           // all | original | extended
    levels: [],             // 0～4，空陣列＝不限
    fav: false, multiSense: false, multiPos: false, repeated: false,
    mode: 'en-zh',
    mixModes: ['en-zh', 'zh-en', 'cloze'],
    size: 20,
    order: 'random',
  };
}

export function sanitizeConfig(c) {
  const d = defaultConfig();
  if (!c || typeof c !== 'object') return d;
  const arr = (v, ok) => (Array.isArray(v) ? [...new Set(v.filter(ok))] : []);
  const mixModes = arr(c.mixModes, x => BASE_MODES.includes(x));
  return {
    source: ['all', 'library', 'my', 'wlist'].includes(c.source) ? c.source : d.source,
    wlistKey: typeof c.wlistKey === 'string' && /^(L[A-Z0-9]{6,24}|smart:[a-z]{2,12}|tag:T(-[a-z]{2,12}|[A-Z0-9]{6,24}))$/.test(c.wlistKey) ? c.wlistKey : null,
    years: arr(c.years, x => Number.isInteger(x)),
    parts: arr(c.parts, x => typeof x === 'string' && x.length < 20),
    unit: c.unit === 'entry' ? 'entry' : 'sense',
    kinds: ['all', 'original', 'extended'].includes(c.kinds) ? c.kinds : d.kinds,
    levels: arr(c.levels, x => Number.isInteger(x) && x >= 0 && x <= 4),
    fav: !!c.fav, multiSense: !!c.multiSense, multiPos: !!c.multiPos, repeated: !!c.repeated,
    mode: MODES.some(m => m.key === c.mode) ? c.mode : d.mode,
    mixModes: mixModes.length ? mixModes : d.mixModes,
    size: SIZES.includes(c.size) ? c.size : d.size,
    order: ORDERS.some(o => o.key === c.order) ? c.order : d.order,
  };
}

/* 實際使用的卡片單位：多重字義模式固定以詞條為單位 */
export function effectiveUnit(cfg) { return cfg.mode === 'multi' ? 'entry' : cfg.unit; }

/*
  範圍篩選。ctx：
    level(senseId) → 0～4、entryFav(entryId)、senseFav(senseId)
    base：Map<entryId, Set<senseId>|null>(目前字庫或我的收藏篩選結果；null＝全部字義)，不限時為 null
  回傳 { items:[{ e, senses:[s] }], entryCount, senseCount }
*/
export function selectScope(data, cfg, ctx) {
  const Y = cfg.years.length ? new Set(cfg.years) : null;
  const P = cfg.parts.length ? new Set(cfg.parts) : null;
  const L = cfg.levels.length ? new Set(cfg.levels) : null;
  const items = [];
  let senseCount = 0;
  for (const e of data.entries) {
    if (ctx.base && !ctx.base.has(e.entryId)) continue;
    if (cfg.multiSense && (e.senses || []).length < MULTI_SENSE_MIN) continue;
    if (cfg.multiPos && !e._.multiPos) continue;
    if (cfg.repeated && !e._.repeated) continue;
    const baseSet = ctx.base ? ctx.base.get(e.entryId) : null;
    const entryFav = cfg.fav ? !!ctx.entryFav(e.entryId) : false;
    const senses = (e.senses || []).filter(s => {
      if (baseSet && !baseSet.has(s.senseId)) return false;
      if (Y && !Y.has(s._.year)) return false;
      if (P && !P.has(s._.part)) return false;
      if (cfg.kinds !== 'all' && s.kind !== cfg.kinds) return false;
      if (L && !L.has(ctx.level(s.senseId))) return false;
      // 收藏：整個詞條被收藏 → 全部字義；否則只取個別收藏的字義
      if (cfg.fav && !entryFav && !ctx.senseFav(s.senseId)) return false;
      return true;
    });
    if (!senses.length) continue;
    items.push({ e, senses });
    senseCount += senses.length;
  }
  return { items, entryCount: items.length, senseCount };
}

/* 單一字義卡片的「英文目標」：熟字僻義若標示了其他字形(例：take precedence over 的 precedence)，以該字形為準 */
export function targetOf(e, s) { return (s && s.form) || e.headword; }

/* 例句挖空結果快取(例句載入後不會變動) */
const clozeCache = new Map();
export function clozeFor(e, s) {
  const key = s.senseId;
  if (clozeCache.has(key)) return clozeCache.get(key);
  const en = s.example && s.example.en;
  if (!en) return { ok: false, reason: 'no-example' };     // 不記住：例句可能還沒載入 (離線或載入中)，載入後要能重新挖空
  const r = makeCloze(en, targetOf(e, s), s.pos);
  clozeCache.set(key, r);
  return r;
}
/* 挑選挖空用的字義：一般字義優先 */
export function clozeSenseFor(e, senses) {
  const ordered = senses.filter(s => s.kind === 'original').concat(senses.filter(s => s.kind !== 'original'));
  return ordered.find(s => clozeFor(e, s).ok) || null;
}

function applicable(mode, u, unit, speech) {
  if (mode === 'multi') return unit === 'entry';
  // 一般字義模式只評價一般字義：一張卡一個字義時只收一般字義；一張卡一個詞條時，範圍內必須含一般字義
  if (mode === 'original') return u.senses.some(s => s.kind === 'original');
  if (mode === 'cloze') return !!clozeSenseFor(u.e, u.senses);
  if (mode === 'listen-meaning' || mode === 'listen-spell') return !!speech;
  return BASE_MODES.includes(mode);
}

function srcKey(s) {
  const src = s._.source;
  const p = src && src.srcParsed;
  const q = p ? (Array.isArray(p.questionRange) && p.questionRange.length ? Number(p.questionRange[0]) : (p.question ? Number(p.question) : 999)) : 999;
  const line = (src && src.trace && Number(src.trace.line)) || 0;
  return [s._.year || 9999, src && src.part ? src.part.no : 9, Number.isFinite(q) ? q : 999, line, s.slot || 0];
}
const cmpArr = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) return a[i] - b[i]; } return 0; };

export function mulberry32(seed) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(a, rnd) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function orderUnits(units, order, rnd) {
  if (order === 'random') return shuffle(units, rnd);
  if (order === 'alpha') return units.sort((x, y) => (x.e._.alphaRank - y.e._.alphaRank) || ((x.senses[0].slot || 0) - (y.senses[0].slot || 0)));
  return units.sort((x, y) => cmpArr(srcKey(x.senses[0]), srcKey(y.senses[0])) || (x.e._.alphaRank - y.e._.alphaRank));
}

/*
  建立牌組。ctx 另需 speech(裝置可用語音)與 seed(隨機種子)。
  回傳 { cards, available, skipped:{ cloze, speech, mode, original }, entries, senses }
  card：{ k:卡片鍵, u:'s'|'e', e:entryId, s:[senseId…], m:模式, x?:挖空用字義 }
*/
export function buildDeck(data, cfg, scope, ctx) {
  const unit = effectiveUnit(cfg);
  const rnd = mulberry32(ctx.seed || 1);
  let units = [];
  /* 同義不同詞形 (同一 senseGroupId，例 bicycle／bike) 預設合併成一張卡 (Howard 2026-12-12 決定)；
     拼字、挖空等需要唯一答案的模式及「分開學習」設定時，每個字義各自一張。 */
  const merge = ctx.mergeGroups !== false && MERGE_MODES.has(cfg.mode);
  scope.items.forEach(it => {
    if (unit === 'entry') { units.push({ e: it.e, senses: it.senses }); return; }
    const groups = new Map();
    it.senses.forEach(s => {
      const g = merge && s.senseGroupId ? s.senseGroupId : null;
      if (g && groups.has(g)) { groups.get(g).senses.push(s); return; }
      const u = { e: it.e, senses: [s] };
      if (g) groups.set(g, u);
      units.push(u);
    });
  });
  const skipped = { cloze: 0, speech: 0, mode: 0, original: 0 };
  const cards = [];
  const mixPool = cfg.mode === 'mixed' ? cfg.mixModes.filter(m => m !== 'multi' || unit === 'entry') : null;
  const used = Object.fromEntries(BASE_MODES.map(m => [m, 0]));

  // 先決定順序，再逐一指定模式，混合模式才能均勻分配
  units = orderUnits(units, cfg.order, rnd);

  for (const u of units) {
    let mode = cfg.mode;
    if (mixPool) {
      const ok = mixPool.filter(m => applicable(m, u, unit, ctx.speech));
      if (!ok.length) { skipped.mode++; continue; }
      const min = Math.min(...ok.map(m => used[m]));
      const least = ok.filter(m => used[m] === min);
      mode = least[Math.floor(rnd() * least.length)];
    } else if (!applicable(mode, u, unit, ctx.speech)) {
      if (mode === 'cloze') skipped.cloze++;
      else if (mode === 'original') skipped.original++;
      else if (mode === 'listen-meaning' || mode === 'listen-spell') skipped.speech++;
      else skipped.mode++;
      continue;
    }
    used[mode] = (used[mode] || 0) + 1;
    const card = { k: unit === 'entry' ? u.e.entryId : u.senses[0].senseId, u: unit === 'entry' ? 'e' : 's', e: u.e.entryId, s: u.senses.map(s => s.senseId), m: mode };
    if (mode === 'cloze') card.x = clozeSenseFor(u.e, u.senses).senseId;
    cards.push(card);
  }
  const available = cards.length;
  const limited = cfg.size ? cards.slice(0, cfg.size) : cards;
  return { cards: limited, available, skipped, entries: scope.entryCount, senses: scope.senseCount, unit };
}

/* 範圍說明文字(顯示於單字卡頂端與報告) */
export function describeConfig(cfg, data) {
  const bits = [];
  if (cfg.source === 'library') bits.push('目前字庫篩選結果');
  if (cfg.source === 'my') bits.push('我的收藏');
  if (cfg.source === 'wlist') bits.push(cfg.wlistTitle ? `單字本「${cfg.wlistTitle}」` : '我的單字本');
  bits.push(cfg.years.length ? cfg.years.slice().sort().map(y => 'Level ' + y).join('、') : 'Level 1～6');
  if (cfg.parts.length) bits.push(cfg.parts.map(c => ((data.parts.find(p => p.code === c) || {}).label || c)).join('、'));
  bits.push({ all: '全部字義', original: '一般字義', extended: '熟字僻義' }[cfg.kinds]);
  if (cfg.levels.length) bits.push(cfg.levels.slice().sort().map(l => ['尚未學習', '不熟悉', '模糊印象', '大致熟悉', '已熟練'][l]).join('、'));
  if (cfg.fav) bits.push('收藏');
  if (cfg.multiSense) bits.push('多義字');
  if (cfg.multiPos) bits.push('多詞性');
  if (cfg.repeated) bits.push('歷屆重複');
  return bits.join('・');
}
