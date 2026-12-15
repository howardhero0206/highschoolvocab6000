/* Phase 5.1a：離線且題庫檔案未下載時，以核心快取的題庫索引判斷撤銷授權 (js/quiz/availability.js)
   補修 2：核心索引有核准內容指紋 (fingerprints) 時完全不需要題庫檔案，離線也能判斷撤銷與內容改變；
   舊格式索引 (沒有指紋表) 仍沿用「索引＋可下載時比對題庫檔案」。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

const REVOKED = 'Q-CEEC108-L3-0003-S001-MAD01';
const idx = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const LEGACY = process.env.V6K_AVAIL_LEGACY === '1';
const revokedIndex = { ...idx, matching: { ...idx.matching }, fingerprints: { ...idx.fingerprints } };
delete revokedIndex.matching[REVOKED];
delete revokedIndex.fingerprints[REVOKED];
if (LEGACY) { delete revokedIndex.fingerprints; delete revokedIndex.fingerprintVersion; }
// 撤銷後建置不再輸出 Level 3 配對題檔案 (L3 只有這一題)
revokedIndex.levels = { ...idx.levels, 3: idx.levels['3'].filter(t => t !== 'matching') };
const tmp = mkdtempSync(join(tmpdir(), 'v6k-avail-off-'));
writeFileSync(join(tmp, 'index.json'), JSON.stringify(revokedIndex));
installDiskFetch(ROOT, { 'data/quiz/index.json': join(tmp, 'index.json') });
const diskFetch = globalThis.fetch;
const requested = [];
globalThis.fetch = async url => { if (/data\/quiz\/L\d\//.test(String(url))) { requested.push(String(url)); throw new TypeError('offline'); } return diskFetch(url); };

const A = await import('../../js/quiz/availability.js');
const qfile = JSON.parse(readFileSync(join(ROOT, 'data/quiz/L5/matching.json'), 'utf8'));
const { decodeFile } = await import('../../js/quiz/derived-ref.js');
const lex = JSON.parse(readFileSync(join(ROOT, 'data/quiz/L5/lex.json'), 'utf8'));
const kept = decodeFile(qfile, lex)[0];

test('離線：不下載題庫檔案，依核心索引判斷撤銷授權與內容改變', async () => {
  const snap = q => ({ questionId: q.questionId, type: 'matching', questionType: 'matching', senseId: q.pairs[0].senseId, source: 'lexicon-auto', ruleId: 'R-matching', ruleVersion: '1.1.0',
    questionText: q.questionText, pairs: q.pairs.map(p => ({ senseId: p.senseId, entryId: p.entryId, formId: p.formId, word: p.word, pos: p.pos, meaning: p.meaning })) });
  const authored = { questionId: 'Q-CEEC108-L1-0002-S001-CC01', type: 'cloze-choice', senseId: 'CEEC108-L1-0002-S001', source: 'curated', options: [] };
  const revoked = snap({ questionId: REVOKED, questionText: '配對英文字詞與中文字義', pairs: idx.matching[REVOKED].map(s => ({ senseId: s })) });
  const changed = snap({ ...kept, pairs: kept.pairs.map((p, i) => (i === 1 ? { ...p, meaning: p.meaning + '；舊說法' } : p)) });
  const r = await A.availabilityOf([snap(kept), revoked, authored, changed]);
  if (LEGACY) {
    assert.ok(requested.length > 0, '舊格式索引會嘗試下載題庫檔案');
    assert.deepEqual(r.ok, [true, false, true, true], '舊格式索引離線時無法核對內容 (補修 2 前的限制)');
  } else {
    assert.equal(requested.length, 0, '有指紋表時不需要下載題庫檔案');
    assert.deepEqual(r.reasons, [null, 'revoked', null, 'changed']);
    assert.equal(r.blocked, 2);
  }
});
