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
     字義層 (G3，格式 3 且 layers 含 sense)：出處的 sense＝考題用的本站字義 (senseId)、senseReview＝match／no-match (本站未收錄)；
     考題字義 s._.gsatYears＝該字義經人工確認出現的學測學年度。
     沿用 GSAT 引擎「年度數」的原意，所以測驗、計畫、複習、單字本、錯題本、分析的「歷屆高頻」(2 個以上學年度) 都依此判斷；
     沒有對照資料時 e._.years 為空陣列 (Level 維度一律用 ceecLevel／sense._.year)。
   ========================================================================== */
import { normalizeForMatch } from './ui.js';
import { LEVELS, ceecLabel, entryOf } from './ids.js';
import { fetchDataJSON, fetchRaw, verifyRaw, setDataManifest, STALL_MS } from './datafetch.js';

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
const getLazy = url => fetchDataJSON(url, undefined, { stallMs: STALL_MS });   // 延遲載入：連線沒有回應時放棄，不會一直等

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
      const p = getLazy(lv.text ? 'data/' + lv.text : textUrl(n)).then(pack => { applyText(d, pack); p.done = true; return true; })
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

/* 歷屆學測對照：執行期出處列 (只有數字、代號及 ID，不含 GSAT 中文字義、例句或自由文字)
   格式 2：[年度, 大題序, 來源序, 層級序, 紀錄 ID, 題號起, 題號迄, 選項, 段落, 篇別, 範圍序]
   格式 3：再加一欄考題字義 (字義層核准時：本站 senseId＝考題用的字義、「-」＝本站未收錄；只有詞頭相符或未核准字義層＝空白) */
const XW_ENTRY_RE = /^CEEC108-L[1-6]-\d{4}$/;
const XW_SENSE_RE = /^(CEEC108-L[1-6]-\d{4})-S\d{3}$/;
const XW_RECORD_RE = /^R1\d{2}-\d{4}$/;
const XW_OPT_RE = /^([A-L])(?:～([A-L]))?$/;
const isInt = x => Number.isInteger(x);
/* 位置文字 (與 tools/crosswalk_lib.py where_text 相同規則)：例「第 8 題 (選項 B)」「第 35～38 題・第 3 段」 */
export function whereText(row, scopes = []) {
  const [, , , , , q1, q2, opt, para, passage, si] = row;
  const bits = [];
  if (q1) bits.push(q1 === q2 ? `第 ${q1} 題` : `第 ${q1}～${q2} 題`);
  if (opt) { const last = bits.length ? bits.pop() : ''; bits.push(`${last} (選項 ${opt})`.trim()); }
  if (para) bits.push(`第 ${para} 段`);
  if (passage) bits.push(`${passage} 篇`);
  if (si >= 0 && scopes[si]) bits.push(scopes[si]);
  return bits.join('・');
}
/* 整份驗證通過才套用 (G1-12)：任何一列格式不符 → 整份忽略 (學生端顯示建置中)，一般字庫照常載入。回傳問題說明 (空字串＝通過)。 */
export function crosswalkProblem(xw, byId) {
  if (!xw || typeof xw !== 'object') return 'missing';
  if (xw.format !== CROSSWALK_FORMAT || (xw.formatVersion !== 2 && xw.formatVersion !== 3)) return 'format';
  const parts = xw.parts, origins = xw.origins, levels = xw.levels, scopes = xw.scopes, years = xw.years, qr = xw.questionRanges || {};
  if (![parts, origins, levels, scopes, years, xw.entries, xw.layers].every(Array.isArray)) return 'header';
  if (!parts.every(p => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string')) return 'header-parts';
  if (!origins.every(p => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string')) return 'header-origins';
  const senseLayer = xw.layers.includes('sense');
  if (senseLayer && (xw.formatVersion !== 3 || !xw.layers.includes('pos'))) return 'header-levels';
  if (!levels.every(x => x === 'headword' || x === 'pos') || !xw.layers.every(x => levels.includes(x) || (x === 'sense' && senseLayer))) return 'header-levels';
  const rowLen = xw.formatVersion === 3 ? 12 : 11;
  if (!scopes.every(x => typeof x === 'string') || !years.every(isInt)) return 'header-values';
  const seen = new Set();
  for (const ent of xw.entries) {
    if (!Array.isArray(ent) || ent.length !== 2) return 'entry';
    const [eid, rows] = ent;
    if (typeof eid !== 'string' || !XW_ENTRY_RE.test(eid) || seen.has(eid) || (byId && !byId.has(eid))) return 'entry-id';
    seen.add(eid);
    if (!Array.isArray(rows) || !rows.length) return 'entry-rows';
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== rowLen) return 'row';
      const [year, pi, oi, li, id, q1, q2, opt, para, passage, si] = row;
      if (!years.includes(year) || !isInt(pi) || !parts[pi] || !isInt(oi) || !origins[oi] || !isInt(li) || !levels[li] || !xw.layers.includes(levels[li])) return 'row-codes';
      if (typeof id !== 'string' || !XW_RECORD_RE.test(id) || !id.startsWith(`R${year}-`)) return 'row-id';
      const rg = qr[parts[pi][0]];
      if (!isInt(q1) || !isInt(q2) || q1 < 1 || q1 > q2 || (Array.isArray(rg) && (q1 < rg[0] || q2 > rg[1]))) return 'row-question';
      const m = typeof opt === 'string' ? (opt === '' ? [] : XW_OPT_RE.exec(opt)) : null;
      if (!m || (m[2] && m[2] <= m[1])) return 'row-option';
      if ((origins[oi][0] === 'options') !== (opt !== '')) return 'row-origin';
      if (!isInt(para) || para < 0 || para > 9 || typeof passage !== 'string' || !/^[A-F]?$/.test(passage)) return 'row-place';
      if (!isInt(si) || si < -1 || si >= scopes.length) return 'row-scope';
      if (rowLen === 12) {
        const sv = row[11];
        if (typeof sv !== 'string') return 'row-sense';
        if (!senseLayer || levels[li] !== 'pos') { if (sv !== '') return 'row-sense'; } else if (sv !== '-') {
          const m = XW_SENSE_RE.exec(sv);
          const e = byId && byId.get(eid);
          /* 必須是這個詞條的字義；該級教材已載入時還要是已核准字義 */
          if (!m || m[1] !== eid || (e && (e.senses || []).length && !e.senses.some(s => s.senseId === sv))) return 'row-sense';
        }
      }
    }
  }
  return '';
}
/* 歷屆學測對照 → 詞條的出處清單 (只含核准層級：headword＝詞頭相符、pos＝詞頭及詞性相符；sense＝經人工確認的考題字義) */
function applyCrosswalk(byId, xw) {
  const info = { available: false, layers: [], years: [], linkedEntries: 0, records: 0, highFreq: 0, version: null, title: '', commit: '', sourceRecords: 0, problem: '',
    senseLayer: false, senseMatched: 0, senseNoMatch: 0, testedSenses: 0 };
  if (!xw) return info;
  const problem = crosswalkProblem(xw, byId);
  if (problem) { info.problem = problem; return info; }
  const parts = xw.parts, origins = xw.origins, levels = xw.levels, scopes = xw.scopes;
  const senseLayer = xw.layers.includes('sense');
  const tested = new Map();
  xw.entries.forEach(([eid, rows]) => {
    const e = byId.get(eid);
    const recs = rows.map(row => {
      const sv = senseLayer ? (row[11] || '') : '';
      const r = {
        id: row[4], year: row[0], where: whereText(row, scopes), level: levels[row[3]],
        part: { code: parts[row[1]][0], label: parts[row[1]][1] },
        origin: origins[row[2]][0], originLabel: origins[row[2]][1],
        sense: sv && sv !== '-' ? sv : null, senseReview: sv ? (sv === '-' ? 'no-match' : 'match') : null,
      };
      if (r.sense) { if (!tested.has(r.sense)) tested.set(r.sense, new Set()); tested.get(r.sense).add(r.year); info.senseMatched++; }
      if (r.senseReview === 'no-match') info.senseNoMatch++;
      return r;
    });
    e._.gsat = recs;
    e._.years = [...new Set(recs.map(r => r.year))].sort((a, b) => a - b);
    e._.freq = recs.length;
    e._.repeated = e._.years.length >= 2;
    info.linkedEntries++;
    info.records += recs.length;
    if (e._.repeated) info.highFreq++;
  });
  /* 考題字義：該字義經人工確認出現的學測學年度 */
  byId.forEach(e => (e.senses || []).forEach(s => { if (tested.has(s.senseId)) s._.gsatYears = [...tested.get(s.senseId)].sort((a, b) => a - b); }));
  info.senseLayer = senseLayer;
  info.testedSenses = tested.size;
  return Object.assign(info, {
    available: info.linkedEntries > 0, layers: xw.layers.slice(), years: xw.years.slice(), version: xw.version || null,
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
        entryId: e.entryId, source: null, year: e.ceecLevel, part: null, origin: null, gsatYears: [],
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
    if (!detailCache.has(u)) detailCache.set(u, getLazy(u).catch(err => { detailCache.delete(u); throw err; }));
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
