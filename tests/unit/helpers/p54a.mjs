/* Phase 5.4A 測試共用工具 (A-04 多題候選池)。
   - 多候選組一律由題庫檔案動態找出 (同字義同題型 ≥ 2 題)，不寫死題數或題號。
   - 固定種子集合 (Addendum §3.1，實作前固定)：p54a-a01-0000～p54a-a01-0399；SEED_SET_SHA256 防止被改動。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ROOT } from './disk-fetch.mjs';

export const SEED_PREFIX = 'p54a-a01-';
export const SEEDS_A01 = Array.from({ length: 400 }, (_, i) => SEED_PREFIX + String(i).padStart(4, '0'));
export const SEED_SET_SHA256 = createHash('sha256').update(SEEDS_A01.join('\n')).digest('hex');
/* 實作前固定的種子集合雜湊 (p54a-a01-0000…0399，以換行連接)；測試會核對 */
export const SEED_SET_SHA256_FIXED = '223b7929b6f561b125d24982db60f64a890c24ede053dbe02e2b3ea263d61652';

export const levelOf = sid => Number(String(sid).split('-')[1].slice(1));
export const entryOf = sid => String(sid).replace(/-S\d{3}$/, '');

/* 依網站載入順序列舉 data/quiz 全部題目 (完整解碼，只供測試) */
export async function enumerateBank(root = ROOT, overrides = {}) {
  const { decodeQuizFile } = await import('../../../js/quiz/runtime-format.js');
  const read = rel => JSON.parse(readFileSync(overrides[rel] || join(root, rel), 'utf8'));
  const ix = read('data/quiz/index.json');
  const lex = new Map();
  const getLex = rel => { if (!lex.has(rel)) lex.set(rel, read('data/' + rel)); return Promise.resolve(lex.get(rel)); };
  const rows = [];
  const levels = Object.keys(ix.levels).map(Number).sort((a, b) => a - b);
  for (const t of ix.types) {
    for (const n of levels) {
      if (!ix.levels[String(n)].includes(t)) continue;
      const qs = await decodeQuizFile(read(`data/quiz/L${n}/${t}.json`), getLex);
      qs.forEach((q, i) => rows.push({ type: t, level: n, idx: i, questionId: q.questionId, senseId: q.senseId, entryId: q.entryId,
        origin: q.origin || null, source: q.source || null, ruleId: q.ruleId || null, dedupeGroup: q.dedupeGroup || null,
        questionText: q.questionText, pairs: Array.isArray(q.pairs) ? q.pairs.map(p => p.senseId) : null }));
    }
  }
  return { index: ix, rows };
}
/* 同字義同題型有 2 題以上的組 (配對以題目 ID 為鍵、學測模擬另有全池，不列入) */
export function multiGroups(rows) {
  const g = new Map();
  rows.forEach(r => {
    if (r.type === 'matching' || r.type === 'gsat-mock') return;
    const k = r.type + '|' + r.senseId;
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(r);
  });
  return [...g.entries()].filter(([, v]) => v.length >= 2).map(([k, v]) => ({ key: k, type: v[0].type, senseId: v[0].senseId, level: v[0].level, rows: v }));
}

/* 測驗範圍：用正式字庫 (js/data.js) 的字義物件 */
export function scopeFrom(data, sids) {
  const want = new Set(sids);
  const out = [];
  data.entries.forEach(e => (e.senses || []).forEach(s => { if (want.has(s.senseId)) out.push({ s, e }); }));
  return out;
}
export function allScope(data) { return data.entries.flatMap(e => (e.senses || []).map(s => ({ s, e }))); }
export function levelScope(data, lv) { return allScope(data).filter(x => x.s.ceecLevel === lv); }

/* 單一題型的測驗設定：ctx custom／mixed／plan／exam (exam＝custom＋考試模式) */
export function cfgFor(B, type, ctx, size = 10) {
  const base = B.defaultConfig();
  return {
    ...base, mode: ctx === 'custom' || ctx === 'exam' ? 'custom' : 'mixed', types: [type], typesAuto: false,
    size: SIZE_OK(size) ? size : 'custom', customSize: size, style: ctx === 'exam' ? 'exam' : 'practice',
  };
}
const SIZE_OK = n => [10, 20, 30, 50].includes(n);
export const typeContextOf = ctx => (ctx === 'plan' ? 'plan' : null);
/* mixed／plan 只保留指定題型 (模擬「此字義在這份測驗被分配到這個題型」，避免單一字義範圍只能分給一種題型的假陰性) */
export function onlyType(avail, type) {
  const out = { ...avail, byType: { ...avail.byType } };
  for (const k of Object.keys(out.byType)) if (k !== type) out.byType[k] = { ...out.byType[k], questions: 0, legacyQuestions: 0 };
  return out;
}
/* 比較兩份組卷結果 (全部欄位) */
export const canon = built => JSON.stringify(built);
