/* ==========================================================================
   Phase 8：資料匯出(CSV／JSON)— 只在學生按下按鈕時於本機產生檔案，不會傳送到任何伺服器或第三方
   CSV 一律 UTF-8 BOM、正確跳脫、防止公式注入(見 csv.js)。
   ========================================================================== */
import { getData, splitPos } from '../data.js';
import * as store from '../store.js';
import { levelLabel } from '../levels.js';
import { toast, fmtNum, downloadJSON } from '../ui.js';
import { SITE } from '../site.js';
import * as mine from '../mine/mstore.js';
import { NOTE_FIELDS } from '../mine/model.js';
import * as qstore from '../quiz/qstore.js';
import { bySense, notebookItems, STATUS_LABEL } from '../quiz/notebook.js';
import { computeStats, entryLevel } from '../progress.js';
import { toCSV, downloadText, stampName, safeFileName } from './csv.js';

const KIND = { original: '一般字義', extended: '熟字僻義' };
export function srcOf(s) {
  const src = s._ && s._.source;
  if (!src) return { year: s._ ? s._.year : '', part: '', q: '', section: '' };
  return { year: src.year, part: src.part ? src.part.label : '', q: src.src || '', section: src.section ? src.section.label : '' };
}
function tagNames(sid) { return mine.isReady() ? mine.senseTags(sid).map(id => (mine.getTag(id) || {}).name).filter(Boolean).join('、') : ''; }
function noteText(key) {
  const n = mine.isReady() ? mine.getNote(key) : null;
  if (!n) return '';
  return [...NOTE_FIELDS.filter(f => n.f[f.key]).map(f => `${f.label}：${n.f[f.key]}`), ...(n.ex || []).map((x, i) => `自訂例句${i + 1}：${x.en}${x.zh ? `(${x.zh})` : ''}`)].join('\n');
}

export const SENSE_HEADER = ['詞條ID', '字義ID', '單字', '詞性', '字義類型', '中文意思', '英文例句', '例句中文翻譯', '官方級別', '例句ID', '字義版本', '熟悉度', '收藏', '我的標籤', '我的筆記'];
export function senseRows(ids, opts = {}) {
  const data = getData();
  return ids.map(sid => {
    const s = data.senseById.get(sid);
    if (!s) return null;
    const e = data.byId.get(data.senseToEntry.get(sid));
    const p = splitPos(s);
    const src = srcOf(s);
    const lv = store.getSenseLevel(sid);
    const fav = store.isSenseFav(sid) || store.isEntryFav(e.entryId);
    const row = [e.entryId, sid, e.headword, p.pos || (e.pos || []).join(' '), KIND[s.kind] || s.kind, p.rest, (s.example && s.example.en) || '', (s.example && s.example.zh) || '', e.ceecLevel ? `Level ${e.ceecLevel}` : src.year, (s.example && s.example.exampleId) || '', s.revision || '', levelLabel(lv), fav ? '是' : '', tagNames(sid), [noteText('e:' + e.entryId), noteText('s:' + sid)].filter(Boolean).join('\n')];
    if (opts.noPersonal) row.splice(11);
    return row;
  }).filter(Boolean);
}
export function entryRows(ids) {
  const data = getData();
  const idSet = new Set(ids);
  const eids = [...new Set(ids.map(sid => data.senseToEntry.get(sid)).filter(Boolean))];
  return eids.map(eid => {
    const e = data.byId.get(eid);
    const senses = (e.senses || []).filter(s => idSet.has(s.senseId));
    const lv = entryLevel(e);
    return [eid, e.headword, (e.pos || []).join(' '), senses.map(s => splitPos(s).rest).join('；'), e.ceecLevel ? `Level ${e.ceecLevel}` : '', e.officialPos || '', (e.senses || []).length, levelLabel(lv), store.isEntryFav(eid) ? '是' : '', mine.isReady() ? mine.tagsOf('e:' + eid).map(id => (mine.getTag(id) || {}).name).filter(Boolean).join('、') : ''];
  });
}
export const ENTRY_HEADER = ['詞條ID', '單字', '詞性', '中文意思(所選字義)', '官方級別', '官方詞性', '已核准字義數', '詞條熟悉度', '收藏詞條', '我的標籤'];

/* 單字本 → CSV／JSON */
export function exportListCSV(info) {
  downloadText(toCSV(SENSE_HEADER, senseRows(info.ids)), `vocab6000-${safeFileName(info.title, info.key)}-${stampName()}.csv`);
  toast(`已匯出 ${fmtNum(info.ids.length)} 個字義(CSV)`);
}
export function exportListJSON(info) {
  const data = getData();
  const items = info.ids.map(sid => {
    const s = data.senseById.get(sid);
    if (!s) return null;
    const e = data.byId.get(data.senseToEntry.get(sid));
    const src = srcOf(s);
    return {
      entryId: e.entryId, senseId: sid, headword: e.headword, kind: s.kind, text: s.text,
      example: s.example ? { en: s.example.en || '', zh: s.example.zh || '' } : null,
      ceecLevel: e.ceecLevel || null, exampleId: (s.example && s.example.exampleId) || null, revision: s.revision || null,
      personal: { level: store.getSenseLevel(sid), fav: store.isSenseFav(sid) || store.isEntryFav(e.entryId), tags: tagNames(sid) ? tagNames(sid).split('、') : [], note: mine.isReady() ? (mine.getNote('s:' + sid) || null) : null },
    };
  }).filter(Boolean);
  downloadJSON({
    format: 'vocab6000-lab/word-list', formatVersion: 1, site: { name: SITE.name, version: SITE.version },
    exportedAt: new Date().toISOString(), dataset: data.datasetInfo,
    list: { key: info.key, kind: info.kind, title: info.title, desc: info.desc || '' }, count: items.length, items,
  }, `vocab6000-${safeFileName(info.title, info.key)}-${stampName()}.json`);
  toast(`已匯出 ${fmtNum(items.length)} 個字義(JSON)`);
}

/* 資料匯出頁的資料集 */
export const DATASETS = Object.freeze([
  { key: 'senses', label: '個別字義(完整內容)', desc: '每個字義一列：單字、詞性、一般／熟字僻義、中文意思、英文例句、中文翻譯、官方級別、例句ID、熟悉度、收藏、標籤與個人筆記。' },
  { key: 'entries', label: '單字清單(以詞條為單位)', desc: '每個詞條一列：單字、詞性、中文意思、官方級別、官方詞性、已核准字義數、詞條熟悉度、收藏與標籤。' },
  { key: 'errors', label: '錯題紀錄', desc: '錯題本中每個字義一列：答錯次數、答對次數、最近答錯時間、狀態、錯誤原因與錯題筆記。' },
  { key: 'notes', label: '個人筆記與自訂例句', desc: '妳寫的所有筆記、記憶口訣、自訂例句、老師補充等。' },
  { key: 'stats', label: '學習統計', desc: '整體與各級別的詞條、字義、已學習、已熟練與熟悉度分布。' },
]);
export function datasetCSV(key, ids) {
  const data = getData();
  if (key === 'senses') return toCSV(SENSE_HEADER, senseRows(ids));
  if (key === 'entries') return toCSV(ENTRY_HEADER, entryRows(ids));
  if (key === 'errors') {
    const stats = bySense(qstore.allResults());
    const items = notebookItems(stats, qstore.getNotes());
    const rows = items.map(it => {
      const s = data.senseById.get(it.senseId);
      if (!s) return null;
      const e = data.byId.get(data.senseToEntry.get(it.senseId));
      return [e.entryId, it.senseId, e.headword, splitPos(s).rest, it.wrong || 0, it.correct || 0, it.lastWrongAt ? new Date(it.lastWrongAt).toLocaleString('zh-TW') : '', it.hidden ? '已隱藏' : (STATUS_LABEL[it.status] || it.status || ''), (it.reasons || []).join('、'), it.note || ''];
    }).filter(Boolean);
    return toCSV(['詞條ID', '字義ID', '單字', '中文意思', '答錯次數', '答對次數', '最近答錯', '狀態', '錯誤原因', '錯題筆記'], rows);
  }
  if (key === 'notes') {
    const rows = (mine.isReady() ? mine.allNotes() : []).map(n => {
      const kind = n.t[0], id = n.t.slice(2);
      const e = kind === 'e' ? data.byId.get(id) : data.byId.get(data.senseToEntry.get(id));
      const s = kind === 's' ? data.senseById.get(id) : null;
      return [kind === 'e' ? '詞條' : '字義', id, e ? e.headword : '', s ? splitPos(s).rest : '', ...NOTE_FIELDS.map(f => n.f[f.key] || ''), (n.ex || []).map(x => x.en).join('\n'), (n.ex || []).map(x => x.zh).join('\n'), new Date(n.updatedAt).toLocaleString('zh-TW')];
    });
    return toCSV(['對象', 'ID', '單字', '字義', ...NOTE_FIELDS.map(f => f.label), '自訂英文例句', '自訂例句中文翻譯', '最後修改'], rows);
  }
  if (key === 'stats') {
    const st = computeStats(data);
    const rows = [['全部', st.entries, st.senses, st.learnedSenses, st.masteredSenses, ...[0, 1, 2, 3, 4].map(v => st.senseDist[v])]];
    st.byYear.forEach(r => rows.push([`Level ${r.year}`, r.entries, r.senses, r.learned, r.mastered, ...[0, 1, 2, 3, 4].map(v => r.dist[v])]));
    return toCSV(['範圍', '詞條', '字義', '已學習字義', '已熟練字義', '尚未學習', '不熟悉', '模糊印象', '大致熟悉', '已熟練'], rows);
  }
  return null;
}
export function downloadDataset(key, ids, title) {
  const csv = datasetCSV(key, ids);
  if (!csv) return;
  const d = DATASETS.find(x => x.key === key);
  downloadText(csv, `vocab6000-${key}-${stampName()}.csv`);
  toast(`已匯出「${d ? d.label : key}」(CSV)`);
}
