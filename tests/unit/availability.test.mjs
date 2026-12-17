/* Phase 5.1a：撤銷授權的 Derived 題目保留紀錄、不能重新作答 (js/quiz/availability.js)
   以暫存的題庫索引模擬「撤銷授權」：索引不再列出配對題 Q-CEEC108-L3-0003-S001-MAD01 (同 build_data 撤銷後的輸出：
   matching、levels 及補修 2 的核准內容指紋 fingerprints 都不再有這題)。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

const REVOKED = 'Q-CEEC108-L3-0003-S001-MAD01';
const idx = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
assert.ok(idx.matching[REVOKED], '正式資料應有已授權配對題');
const pairsOfRevoked = idx.matching[REVOKED];
const tmp = mkdtempSync(join(tmpdir(), 'v6k-avail-'));
const revokedIndex = { ...idx, matching: { ...idx.matching } };
delete revokedIndex.matching[REVOKED];
revokedIndex.fingerprints = { ...idx.fingerprints };
delete revokedIndex.fingerprints[REVOKED];
// 模擬撤銷後的建置：Level 3 配對題檔案不再含這題。測試只關注原 4 題，因此直接不載入 Level 3 配對題檔案
// (v0.16.1 起 L3 另有一題只在自選題型出現的新配對題，不影響本測試)
revokedIndex.levels = { ...idx.levels, 3: idx.levels['3'].filter(t => t !== 'matching') };
const LEGACY = idx.typePolicy.matching.allContextsQuestionIds;
writeFileSync(join(tmp, 'index.json'), JSON.stringify(revokedIndex));
const map = { 'data/quiz/index.json': join(tmp, 'index.json') };
installDiskFetch(ROOT, map);

const bank = await import('../../js/quiz/bank.js');
const A = await import('../../js/quiz/availability.js');
const { snapshot } = await import('../../js/quiz/builder.js');

const matchingSnap = q => ({ questionId: q.questionId, type: 'matching', questionType: 'matching', senseId: q.pairs[0].senseId, source: q.source, ruleId: q.ruleId, ruleVersion: q.ruleVersion,
  questionText: q.questionText, options: [], pairs: q.pairs.map(p => ({ ...p })), meaningOrder: [0, 1, 2, 3] });

test('撤銷授權：索引不再列出的 Derived 題不能重新作答；仍授權的照常', async () => {
  await bank.loadBase();
  await bank.loadTypes(['matching'], [3, 5, 6]);
  const kept = bank.matchingSets().filter(q => LEGACY.includes(q.questionId));
  assert.equal(kept.length, 3, '撤銷後原 4 題中的另外 3 組仍可出題');
  const revokedSnap = matchingSnap({ questionId: REVOKED, pairs: pairsOfRevoked.map(s => ({ senseId: s, word: 'x', meaning: 'y' })), source: 'lexicon-auto', ruleId: 'R-matching', ruleVersion: '1.1.0', questionText: '配對' });
  const qs = [revokedSnap, ...kept.map(matchingSnap)];
  const r = await A.availabilityOf(qs);
  assert.deepEqual(r.ok, [false, true, true, true]);
  assert.equal(r.blocked, 1);
  assert.deepEqual(r.reasons, ['revoked', null, null, null]);
  assert.equal(A.blockReason(revokedSnap), 'revoked');
});

test('內容改變 (逐題授權雜湊不符後重新授權的新內容) 時，舊快照不能重做', async () => {
  const q = bank.matchingSets()[0];
  const snap = matchingSnap(q);
  assert.equal(A.blockReason(snap), null);
  const changed = { ...snap, pairs: snap.pairs.map((p, i) => (i === 0 ? { ...p, senseId: 'CEEC108-L1-0001-S001' } : p)) };
  assert.equal(A.blockReason(changed), 'changed');
  const r = await A.availabilityOf([snap, changed]);
  assert.deepEqual(r.reasons, [null, 'changed']);
});

test('Derived 題型已不開放 (例：拼字題撤銷)：快照不能重做', async () => {
  // Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北) 後 L1 center 拼字 (L1-0153-S001-SPD01) 已整級授權：
  // 舊版快照 (1.1.0、內容不同) 改判「內容已改變」；未授權情境改用逐題暫緩、從未授權的 miniature 拼字 (L5-0539-S001-SPD01)
  const snap = { questionId: 'Q-CEEC108-L1-0153-S001-SPD01', type: 'spelling', questionType: 'spelling', senseId: 'CEEC108-L1-0153-S001', source: 'lexicon-auto', ruleId: 'R-spelling', ruleVersion: '1.1.0', questionText: '中心', correctAnswer: 'center', options: [] };
  assert.deepEqual(await A.availabilityOf([snap]), { ok: [false], blocked: 1, reasons: ['changed'] });
  const held = { questionId: 'Q-CEEC108-L5-0539-S001-SPD01', type: 'spelling', questionType: 'spelling', senseId: 'CEEC108-L5-0539-S001', source: 'lexicon-auto', ruleId: 'R-spelling', ruleVersion: '1.5.0', questionText: '小型的', correctAnswer: 'miniature', options: [] };
  const r = await A.availabilityOf([held]);
  assert.deepEqual(r, { ok: [false], blocked: 1, reasons: ['revoked'] });
});

test('Authored 題目維持原本行為 (不因此停止重做)', async () => {
  await bank.loadTypes(['cloze-choice'], [1]);
  const cc = bank.autoQuestionsOf('cloze-choice')[0];
  const snap = { ...snapshot(cc), type: 'cloze-choice' };
  assert.equal(A.isDerivedSnapshot(snap), false);
  const fake = { ...snap, questionId: snap.questionId + '-OLD', questionText: '已修訂的舊題' };
  const r = await A.availabilityOf([snap, fake]);
  assert.deepEqual(r, { ok: [true, true], blocked: 0, reasons: [null, null] });
});
