/* Phase 5.1a：離線且題庫檔案未下載時，以核心快取的題庫索引判斷撤銷授權 (js/quiz/availability.js) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

const REVOKED = 'Q-CEEC108-L3-0003-S001-MAD01';
const idx = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const revokedIndex = { ...idx, matching: { ...idx.matching } };
delete revokedIndex.matching[REVOKED];
// 撤銷後建置不再輸出 Level 3 配對題檔案 (L3 只有這一題)
revokedIndex.levels = { ...idx.levels, 3: idx.levels['3'].filter(t => t !== 'matching') };
const tmp = mkdtempSync(join(tmpdir(), 'v6k-avail-off-'));
writeFileSync(join(tmp, 'index.json'), JSON.stringify(revokedIndex));
installDiskFetch(ROOT, { 'data/quiz/index.json': join(tmp, 'index.json') });
const diskFetch = globalThis.fetch;
const requested = [];
globalThis.fetch = async url => { if (/data\/quiz\/L\d\//.test(String(url))) { requested.push(String(url)); throw new TypeError('offline'); } return diskFetch(url); };

const A = await import('../../js/quiz/availability.js');

test('離線：題庫檔案載入失敗時仍依題庫索引判斷，不會讓撤銷的題目重新作答', async () => {
  const [kid, ksids] = Object.entries(revokedIndex.matching)[0];
  const snap = (qid, sids) => ({ questionId: qid, type: 'matching', questionType: 'matching', senseId: sids[0], source: 'lexicon-auto', ruleId: 'R-matching', ruleVersion: '1.1.0', pairs: sids.map(s => ({ senseId: s })) });
  const authored = { questionId: 'Q-CEEC108-L1-0002-S001-CC01', type: 'cloze-choice', senseId: 'CEEC108-L1-0002-S001', source: 'curated', options: [] };
  const r = await A.availabilityOf([snap(kid, ksids), snap(REVOKED, idx.matching[REVOKED]), authored]);
  assert.ok(requested.length > 0, '應嘗試下載題庫檔案');
  assert.deepEqual(r.ok, [true, false, true]);
  assert.equal(r.blocked, 1);
});
