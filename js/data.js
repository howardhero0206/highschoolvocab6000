/* ==========================================================================
   字庫載入 (Vocabulary 6000 Lab Phase 1：分級、延遲載入)
   - data/manifest.json        版本、各級別統計 (全部由建置工具依資料計算)、檔案清單
   - data/official.json        大考中心 6,012 個官方詞條 (詞頭、官方詞性、級別、搜尋形式)，開機必載
   - data/levels/L{n}/summary.json   該級「已核准」字義摘要；只有該級有核准教材時才存在並在開機載入
   - data/levels/L{n}/detail-NN.json 詳細教材 (全部例句、搭配詞、同反義字、衍生字、易混淆字、用法)，依需要載入
   未核准的教材不會出現在任何執行期檔案中 (tools/build_data.py 只輸出 approved)。

   相容層：沿用 GSAT Vocabulary Lab 的引擎 (熟悉度、FSRS、測驗、計畫、分析)。
   - data.entries      「可學習範圍」：至少有一個已核准字義的詞條 (學習進度、複習、測驗、計畫、分析只看這裡)
   - data.allEntries   全部官方詞條 (字庫瀏覽、搜尋用；未核准詞條 senses 為空並標示教材建置中)
   - 引擎原本的「年度」維度在執行期對應官方級別：sense.year = entry.ceecLevel、data.years = [1..6]，
     介面一律以 levelLabel() 顯示「Level N」。新程式請使用 ceecLevel / data.levels。
   - sense.kind：original = 一般字義、extended = 熟字僻義 (isRareSense)。
   - 歷屆學測對照 (data/gsat/crosswalk.json，Howard 抽查核准後才由建置工具輸出)：
     詞條 e._.years = 出現的學測學年度 (111～115)、e._.freq = 出處筆數、e._.repeated = 2 個以上學年度、e._.gsat = 出處清單。
     沿用 GSAT 引擎「年度數」的原意，所以測驗、計畫、複習、單字本、錯題本、分析的「歷屆高頻」(2 個以上學年度) 都依此判斷；
     沒有對照資料時 e._.years 為空陣列 (Level 維度一律用 ceecLevel／sense._.year)。
   ========================================================================== */
import { normalizeForMatch } from './ui.js';
import { LEVELS, ceecLabel, entryOf } from './ids.js';
import { fetchDataJSON, fetchRaw, verifyRaw, setDataManifest } from './datafetch.js';

export const MANIFEST_URL = 'data/manifest.json';
export const OFFICIAL_URL = 'data/official.json';
export const summaryUrl = n => `data/levels/L${n}/summary.json`;
export const textUrl = n => `data/levels/L${n}/text.json`;
export const CROSSWALK_FORMAT = 'vocab6000-lab/gsat-crosswalk-runtime';
export const detailUrl = (n, chunk) => `data/levels/L${n}/detail-${String(chunk).padStart(2, '0')}.json`;
export const DETAIL_CHUNK = 100;   // 每個詳細教材檔涵蓋官方編號連續的 100 個詞條 (切分固定，避免小修改牽動大量檔案)
/* 相容舊程式：字庫主要檔案 */
export const DATA_URL = OFFICIAL_URL;

export const POS_NAMES = {
  n: '名詞', v: '動詞', vt: '及物動詞', vi: '不及物動詞', adj: '形容詞', adv: '副詞',
  prep: '介系詞', conj: '連接詞', det: '限定詞', pron: '代名詞', art: '冠詞', phr: '片語', idiom: '慣用語',
  aux: '助動詞', interj: '感嘆詞', pp: '過去分詞', 'linking-v': '連綴動詞',
};
export const POS_GROUPS = [
  { key: 'n', label: '名詞' },
  { key: 'v', label: '動詞' },
  { key: 'adj', label: '形容詞' },
  { key: 'adv', label: '副詞' },
  { key: 'other', label: '其他' },
];
const VERB_TOKENS = new Set(['v', 'vt', 'vi', 'linking-v', 'pp']);
export function posGroupOf(token) {
  const t = String(token).toLowerCase();
  if (t === 'n') return 'n';
  if (VERB_TOKENS.has(t)) return 'v';
  if (t === 'adj') return 'adj';
  if (t === 'adv') return 'adv';
  return 'other';
}
/* 官方詞性字串 → 詞性代碼：'n./v.' → ['n','v']；'v./(n.)' → ['v','n'] (括號表示較少用，仍屬官方詞性) */
export function officialPosTokens(s) {
  return [...new Set(String(s || '').split('/').map(x => x.replace(/[().\s]/g, '').toLowerCase()).filter(Boolean))];
}

export const ORIGIN_LABELS = {};
export const TYPE_FILTERS = [
  { key: 'word', label: '單字', test: e => e.type === 'word' },
  { key: 'phrase', label: '片語／詞組', test: e => e.type === 'phrase' },
];
export const KIND_LABELS = { original: '一般字義', extended: '熟字僻義' };
/* 教材狀態 (字庫篩選用) */
export const CONTENT_FILTERS = [
  { key: 'ready', label: '可學習 (已有核准字義)' },
  { key: 'pending', label: '教材建置中' },
];

const CJK_RE = /[　-〿㐀-鿿豈-﫿＀-￯]/g;

let DATA = null;
export function getData() { return DATA; }

const getJSON = url => fetchDataJSON(url);

export async function loadData() {
  const [manifest, offRaw] = await Promise.all([fetchDataJSON(MANIFEST_URL, null), fetchRaw(OFFICIAL_URL)]);
  setDataManifest(manifest);
  const official = await verifyRaw(offRaw);
  const levels = (manifest && manifest.levels) || {};
  const ready = LEVELS.filter(n => levels[n] && levels[n].approvedSenses > 0 && levels[n].summary);
  const xw = manifest && manifest.crosswalk && manifest.crosswalk.path ? manifest.crosswalk.path : null;
  /* 歷屆學測對照：開機核心檔 (離線快取)；讀取失敗時照常開啟網站，只是不顯示對照 */
  const [summaries, crosswalk] = await Promise.all([
    Promise.all(ready.map(n => getJSON(summaryUrl(n)))),
    xw ? getJSON('data/' + xw).catch(() => null) : Promise.resolve(null),
  ]);
  DATA = build(official, summaries.map(expandSummary), manifest, crosswalk);
  textState.clear();
  // v1 摘要已含例句及搭配詞 (測試資料)：視為文字已載入
  summaries.forEach((sum, i) => { if (!sum || sum.formatVersion !== 2) { const p = Promise.resolve(true); p.done = true; textState.set(ready[i], p); } });
  return DATA;
}

/* ------------------------------ Phase 3.2：摘要核心＋文字包 ------------------------------ */
const pad = (n, w) => String(n).padStart(w, '0');
/* formatVersion 2 精簡核心 → 與 v1 相同的摘要物件 (ID 依官方 entryId 還原) */
export function expandSummary(sum) {
  if (!sum || sum.formatVersion !== 2) return sum;
  const n = sum.level;
  return {
    ...sum, formatVersion: 1,
    entries: (sum.entries || []).map(([no, complete, forms, senses]) => {
      const eid = `CEEC108-L${n}-${pad(no, 4)}`;
      return {
        entryId: eid, complete: !!complete, detail: true,
        forms: forms.map(([fn, text, formType, ipa, kk]) => ({ formId: `${eid}-F${pad(fn, 2)}`, text, formType, ipa: ipa || [], kk: kk || [] })),
        senses: senses.map(([sn, fn, pos, meaningZh, o = {}]) => {
          const x = { senseId: `${eid}-S${pad(sn, 3)}`, formId: `${eid}-F${pad(fn, 2)}`, pos, meaningZh };
          if (o.g) x.groupId = `${eid}-G${pad(o.g, 2)}`;
          ['rare', 'labels', 'grammar', 'rev'].forEach(k => { if (o[k]) x[k] = o[k]; });
          if (o.x) x.exCount = o.x;
          return x;
        }),
      };
    }),
  };
}
/* 文字包 (第一句例句、搭配詞)：需要顯示例句的頁面才載入；同一級別只請求一次，失敗可重試 */
const textState = new Map();      // level → Promise<boolean>
function applyText(d, pack) {
  Object.entries((pack && pack.senses) || {}).forEach(([sid, [t, cols]]) => {
    const s = d.senseById.get(sid);
    if (!s) return;
    s.example = t && t.length ? { en: t[1], zh: t[2], exampleId: `${sid}-EX${pad(t[0], 2)}`, target: t[3] || null } : null;
    s.collocations = Array.isArray(cols) && cols.length ? cols.slice() : null;
    s._.hay.en = normalizeForMatch(String(s.formText || '') + ' ' + (s.collocations || []).join(' '));
    s._.hay.ex = normalizeForMatch((s.example && s.example.en) || '');
    s._.hay.exzh = normalizeForMatch((s.example && s.example.zh) || '');
  });
}
export function textLoaded(level) { return textState.has(level) && textState.get(level).done === true; }
/* levels 未指定＝全部可學習級別。回傳 { ok, failed:[級別] }；離線且未快取時不拋出錯誤 (頁面照常顯示，只是沒有例句) */
export async function ensureLevelText(levels = null) {
  const d = DATA;
  if (!d) return { ok: true, failed: [] };
  const want = (levels || d.readyLevels).filter(n => d.readyLevels.includes(n));
  const failed = [];
  await Promise.all(want.map(async n => {
    if (!textState.has(n)) {
      const lv = (d.manifest && d.manifest.levels && d.manifest.levels[n]) || {};
      const p = getJSON(lv.text ? 'data/' + lv.text : textUrl(n)).then(pack => { applyText(d, pack); p.done = true; return true; })
        .catch(err => { textState.delete(n); throw err; });
      textState.set(n, p);
    }
    try { await textState.get(n); } catch (e) { failed.push(n); }
  }));
  return { ok: !failed.length, failed };
}
export function allTextLoaded() { const d = DATA; return !d || d.readyLevels.every(textLoaded); }

function sortKey(w) { return normalizeForMatch(w).replace(/^[^a-z0-9]+/, ''); }
export function cmpAlpha(a, b) {
  return a._.alpha.localeCompare(b._.alpha, 'en', { sensitivity: 'base' }) || (a._.index - b._.index);
}

/* 字義開頭的詞性 (顯示用)：text = posRaw + ' ' + meaningZh */
export function splitPos(s) {
  const text = String(s.text || '');
  if (s.posRaw && text.startsWith(s.posRaw)) {
    const after = text.slice(s.posRaw.length);
    const gap = (after.match(/^\s+/) || [''])[0];
    return { pos: s.posRaw, gap, rest: after.slice(gap.length) };
  }
  return { pos: null, gap: '', rest: text };
}

/* 官方詞條精簡格式 → 執行期詞條 */
function officialEntry(row, fields) {
  const o = {};
  fields.forEach((f, i) => { o[f] = row[i]; });
  const headword = o.headword;
  return {
    entryId: o.entryId,
    headword,
    key: normalizeForMatch(headword),
    type: /\s/.test(headword.replace(/\s*\(.*?\)\s*/g, '')) ? 'phrase' : 'word',
    subtype: 'single',
    variants: Array.isArray(o.forms) ? o.forms : [],
    officialPos: o.pos,
    pos: officialPosTokens(o.pos),
    ceecLevel: o.level,
    officialNo: Number(String(o.entryId).slice(-4)),
    sourcePages: { level: o.levelPage || null, alpha: o.alphaPage || null },
    senses: [],
    forms: [],
    contentStatus: 'pending',
    sources: [],
    detail: null,
  };
}

/* 核准字義摘要 → 執行期字義 (欄位名稱沿用舊引擎) */
function runtimeSense(e, x, formById) {
  const form = formById.get(x.formId) || null;
  const formText = form ? form.text : null;
  const ex = x.ex || null;
  return {
    senseId: x.senseId,
    formId: x.formId,
    entryId: e.entryId,
    year: e.ceecLevel,                       // 相容：引擎的「年度」維度 = 官方級別
    ceecLevel: e.ceecLevel,
    kind: x.rare ? 'extended' : 'original',
    text: `${x.pos} ${x.meaningZh}`,
    posRaw: x.pos,
    pos: officialPosTokens(x.pos),
    form: formText && normalizeForMatch(formText) !== normalizeForMatch(e.headword) ? formText : null,
    formText,
    label: null,
    gloss: x.meaningZh,
    meaning: x.meaningZh,
    meaningZh: x.meaningZh,
    senseGroupId: x.groupId || null,
    usageLabels: x.labels || [],
    grammar: x.grammar || null,
    example: ex ? { en: ex.en, zh: ex.zh, exampleId: ex.id, target: ex.target || null } : null,
    exampleCount: x.exCount || (ex ? 1 : 0),
    collocations: Array.isArray(x.col) && x.col.length ? x.col.slice() : null,
    synonyms: null,
    antonyms: null,
    revision: x.rev || 0,
  };
}

/* 歷屆學測對照 → 詞條的出處清單 (只含核准層級：headword＝詞頭相符、pos＝詞頭及詞性相符) */
function applyCrosswalk(byId, xw) {
  const info = { available: false, layers: [], years: [], linkedEntries: 0, records: 0, highFreq: 0, version: null, title: '', commit: '', sourceRecords: 0 };
  if (!xw || xw.format !== CROSSWALK_FORMAT || xw.formatVersion !== 1 || !Array.isArray(xw.entries)) return info;
  const parts = xw.parts || [], origins = xw.origins || [], levels = xw.levels || [];
  xw.entries.forEach(([eid, rows]) => {
    const e = byId.get(eid);
    if (!e || !Array.isArray(rows) || !rows.length) return;
    const recs = rows.map(([year, pi, oi, where, li, id]) => ({
      id, year, where: where || '', level: levels[li] || 'headword',
      part: parts[pi] ? { code: parts[pi][0], label: parts[pi][1] } : null,
      origin: origins[oi] ? origins[oi][0] : null, originLabel: origins[oi] ? origins[oi][1] : '',
    }));
    e._.gsat = recs;
    e._.years = [...new Set(recs.map(r => r.year))].sort((a, b) => a - b);
    e._.freq = recs.length;
    e._.repeated = e._.years.length >= 2;
    info.linkedEntries++;
    info.records += recs.length;
    if (e._.repeated) info.highFreq++;
  });
  return Object.assign(info, {
    available: info.linkedEntries > 0, layers: (xw.layers || []).slice(), years: (xw.years || []).slice(), version: xw.version || null,
    title: (xw.source && xw.source.title) || '', commit: (xw.source && xw.source.commit) || '', sourceRecords: (xw.source && xw.source.records) || 0,
  });
}

function build(official, summaries, manifest, crosswalk = null) {
  if (!official || !Array.isArray(official.entries) || !Array.isArray(official.fields)) throw new Error('invalid-official');
  const fields = official.fields;
  const allEntries = official.entries.map(r => officialEntry(r, fields));
  const byId = new Map(allEntries.map(e => [e.entryId, e]));
  const senseById = new Map();
  const senseToEntry = new Map();
  const senseIdsByEntry = new Map();
  const formById = new Map();
  const levelStats = Object.fromEntries(LEVELS.map(n => [n, { level: n, official: 0, contentEntries: 0, completeEntries: 0, approvedSenses: 0, examples: 0 }]));
  allEntries.forEach(e => { if (levelStats[e.ceecLevel]) levelStats[e.ceecLevel].official++; });

  summaries.forEach(sum => {
    if (!sum || !Array.isArray(sum.entries)) return;
    sum.entries.forEach(se => {
      const e = byId.get(se.entryId);
      if (!e) return;                         // 不在官方清單的詞條一律忽略 (建置工具已擋下)
      e.forms = (se.forms || []).map(f => ({ ...f }));
      e.forms.forEach(f => formById.set(f.formId, f));
      e.senses = (se.senses || []).map(x => runtimeSense(e, x, formById));
      e.contentStatus = se.complete ? 'approved' : 'partial';
      e.hasDetail = !!se.detail;
      e.examLinks = se.exam || 0;
    });
  });

  let senseTotal = 0, exampleTotal = 0;
  allEntries.forEach((e, i) => {
    const sids = [];
    e.senses.forEach(s => {
      senseById.set(s.senseId, s);
      senseToEntry.set(s.senseId, e.entryId);
      sids.push(s.senseId);
      senseTotal++;
      if (s.exampleCount) exampleTotal++;
      const posTokens = s.pos;
      s._ = {
        entryId: e.entryId, source: null, year: e.ceecLevel, part: null, origin: null,
        posGroups: new Set(posTokens.length ? posTokens.map(posGroupOf) : ['other']),
        hay: {
          en: normalizeForMatch(String(s.formText || '') + ' ' + (s.collocations || []).join(' ')),
          zh: normalizeForMatch(String(s.meaningZh || '').replace(/[A-Za-z]+/g, ' ')),
          ex: normalizeForMatch((s.example && s.example.en) || ''),
          exzh: normalizeForMatch((s.example && s.example.zh) || ''),
          pos: posTokens,
          src: '',
        },
      };
    });
    senseIdsByEntry.set(e.entryId, sids);
    const st = levelStats[e.ceecLevel];
    if (st && e.senses.length) { st.contentEntries++; st.approvedSenses += e.senses.length; st.examples += e.senses.filter(s => s.exampleCount).length; }
    if (st && e.contentStatus === 'approved') st.completeEntries++;
    const posForCount = new Set(e.senses.length ? e.senses.flatMap(s => s.pos.map(p => VERB_TOKENS.has(p) ? 'v' : p)) : e.pos.map(p => VERB_TOKENS.has(p) ? 'v' : p));
    const alpha = sortKey(e.variants[0] || e.headword);
    const order = e.ceecLevel * 1e6 + e.officialNo;
    e._ = {
      index: i,
      groups: e.senses.length ? [{ source: null, senses: e.senses }] : [],
      sources: [],
      years: [],                              // 歷屆學測學年度 (applyCrosswalk 填入)；級別請用 e.ceecLevel
      minYear: e.ceecLevel, maxYear: e.ceecLevel,
      orderOld: order, orderNew: order,
      orderQ: [e.ceecLevel, 0, e.officialNo, 0],
      freq: e.examLinks || 0,
      multiPos: posForCount.size >= 2,
      repeated: false,                        // 出現在 2 個以上學測學年度 (applyCrosswalk 填入)
      gsat: null,
      alpha,
      letter: /^[a-z]/.test(alpha) ? alpha[0] : '#',
      hayWord: normalizeForMatch([e.headword, ...e.variants, ...e.forms.map(f => f.text)].join(' \u0001 ')),
      ready: e.senses.length > 0,
    };
  });

  const crosswalkInfo = applyCrosswalk(byId, crosswalk);
  const alphaOrder = allEntries.slice().sort(cmpAlpha);
  alphaOrder.forEach((e, i) => { e._.alphaRank = i; });
  const entries = allEntries.filter(e => e._.ready);
  const letters = new Map();
  allEntries.forEach(e => letters.set(e._.letter, (letters.get(e._.letter) || 0) + 1));
  const readyLevels = LEVELS.filter(n => levelStats[n].approvedSenses > 0);

  const counts = {
    /* 舊引擎沿用的欄位：一律只計可學習範圍 (已核准字義) */
    entries: entries.length,
    senses: senseTotal,
    examples: exampleTotal,
    records: 0,
    words: entries.filter(e => e.type === 'word').length,
    phrases: entries.filter(e => e.type === 'phrase').length,
    original: entries.reduce((n, e) => n + e.senses.filter(s => s.kind === 'original').length, 0),
    /* Vocabulary 6000 Lab：官方總數與教材進度 (全部依資料計算) */
    official: allEntries.length,
    contentEntries: entries.length,
    completeEntries: allEntries.filter(e => e.contentStatus === 'approved').length,
    approvedSenses: senseTotal,
    pendingEntries: allEntries.length - entries.length,
  };

  return {
    manifest,
    official: { datasetId: official.datasetId, sourceTitle: official.sourceTitle, sourceSha256: official.sourceSha256, licenseNotice: official.licenseNotice, sourceDate: official.sourceDate },
    posNames: { ...POS_NAMES },
    originLabels: { ...ORIGIN_LABELS },
    schemaVersion: (manifest && manifest.schemaVersion) || null,
    dataVersion: (manifest && manifest.dataVersion) || null,
    entries,
    allEntries,
    byId,
    senseById,
    senseToEntry,
    senseIdsByEntry,
    formById,
    crosswalk: crosswalkInfo,
    years: LEVELS.slice(),          // 相容：舊引擎的年度清單 = 官方級別
    levels: LEVELS.slice(),
    readyLevels,
    levelStats,
    parts: [],
    letters,
    counts,
    datasetInfo: {
      dataset: 'ceec108-vocabulary6000',
      schemaVersion: (manifest && manifest.schemaVersion) || null,
      dataVersion: (manifest && manifest.dataVersion) || null,
      entries: entries.length,
      senses: senseTotal,
      official: allEntries.length,
    },
  };
}

/* ------------------------------ 詳細教材 (延遲載入) ------------------------------ */
const detailCache = new Map();     // url → Promise<object>
export function detailChunkOf(entryId) {
  const no = Number(String(entryId).slice(-4));
  return Math.ceil(no / DETAIL_CHUNK);
}
/* 載入指定詞條的詳細教材；回傳已附上 e.detail 的詞條陣列。離線且未快取時拋出錯誤 (由畫面顯示說明) */
export async function loadDetail(entryIds) {
  const d = DATA;
  if (!d) return [];
  const list = [...new Set(entryIds)].map(id => d.byId.get(entryOf(id) || id)).filter(e => e && e.hasDetail && !e.detail);
  const urls = new Map();
  list.forEach(e => { const u = detailUrl(e.ceecLevel, detailChunkOf(e.entryId)); if (!urls.has(u)) urls.set(u, []); urls.get(u).push(e); });
  await Promise.all([...urls.keys()].map(async u => {
    if (!detailCache.has(u)) detailCache.set(u, getJSON(u).catch(err => { detailCache.delete(u); throw err; }));
    const j = await detailCache.get(u);
    (urls.get(u) || []).forEach(e => { e.detail = (j.entries && j.entries[e.entryId]) || null; });
  }));
  return list;
}
export function detailLoaded(entryId) { const e = DATA && DATA.byId.get(entryId); return !!(e && (e.detail || !e.hasDetail)); }

/* 介面用：級別標籤 */
export { ceecLabel };

/* 測試用：讓 Node 單元測試以相同規則建立資料 */
export { build as buildData };
