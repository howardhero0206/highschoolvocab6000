/* 單元測試：Phase 5.4A availability.js 舊格式索引路徑 (沒有指紋表) 改以題號反查 (Addendum §2.6；D54-5)
   暫存題庫：L1 英翻中 (Derived) 第一個字義加入第二個候選 (同字義不同題號)，索引移除 fingerprints (舊格式)。
   修正前：舊格式路徑以首題比對，第二候選的快照會被誤判為 revoked；修正後以題號反查判斷是否仍在題庫，內容比對 (contentKey) 不變。
   Authored 快照仍不核對 (5.1a I07)。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';

const read = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const idx = read('data/quiz/index.json');
const mc = read('data/quiz/L1/meaning-choice.json');
const first = mc.rows[0].full;
const second = { ...first, questionId: first.questionId.replace(/D01$/, 'D02'), explanation: first.explanation + ' (fixture)' };
const fxMc = { ...mc, rows: [mc.rows[0], { full: second }, ...mc.rows.slice(1)], count: mc.rows.length + 1 };
const fxIdx = { ...idx };
delete fxIdx.fingerprints;
const tmp = mkdtempSync(join(tmpdir(), 'v6k-p54a-legacy-'));
writeFileSync(join(tmp, 'mc.json'), JSON.stringify(fxMc));
writeFileSync(join(tmp, 'index.json'), JSON.stringify(fxIdx));
installDiskFetch(ROOT, { 'data/quiz/L1/meaning-choice.json': join(tmp, 'mc.json'), 'data/quiz/index.json': join(tmp, 'index.json') });

const D = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const A = await import('../../js/quiz/availability.js');
await D.loadData();
const data = D.getData();
(await import('../../js/datafetch.js')).setDataManifest(null);   // 暫存題庫的雜湊與正式 manifest 不同 (只在測試行程內停用版本比對)
await bank.loadBase();
await bank.loadTypes(['meaning-choice'], [1]);

test('前置：舊格式索引 (沒有指紋表)', () => {
  assert.equal(bank.hasFingerprints(), false);
});

test('舊格式路徑：同字義第二候選的快照依題號反查判斷，不再被首題比對誤判為 revoked', () => {
  const q2 = bank.autoQuestion('meaning-choice', first.senseId).questionId === first.questionId
    ? (typeof bank.autoCandidates === 'function' ? bank.autoCandidates('meaning-choice', first.senseId)[1] : null) : null;
  assert.ok(q2 && q2.questionId === second.questionId, '第二候選應可由 autoCandidates 取得');
  const s2 = { ...B.snapshot(q2), type: 'meaning-choice' };
  const s1 = { ...B.snapshot(bank.autoQuestion('meaning-choice', first.senseId)), type: 'meaning-choice' };
  assert.equal(A.blockReason(s1), null, '首候選照常');
  assert.equal(A.blockReason(s2), null, '第二候選照常 (修正前為 revoked)');
  assert.equal(A.blockReason({ ...s2, questionText: s2.questionText + 'x' }), 'changed', '內容改變仍為 changed');
  assert.equal(A.blockReason({ ...s2, questionId: s2.questionId.replace(/D02$/, 'D09') }), 'revoked', '題庫沒有這個題號');
  assert.equal(A.blockReason({ ...s2, senseId: 'CEEC108-L1-0003-S001' }), 'revoked', '題號存在但字義不同');
});

test('舊格式索引時候選判定不套用指紋階段；兩個候選都可由正式 buildQuiz 選到', () => {
  const scope = H.scopeFrom(data, [first.senseId]);
  const cfg = H.cfgFor(B, 'meaning-choice', 'custom');
  const avail = B.availability(scope, { speech: true, levels: [1] });
  const seen = new Set();
  const trace = [];
  H.SEEDS_A01.slice(0, 40).forEach(seed => B.buildQuiz({ data, cfg, scope, avail, seed, trace }).questions.forEach(q => seen.add(q.questionId)));
  assert.deepEqual([...seen].sort(), [first.questionId, second.questionId].sort());
  assert.ok(trace.length > 0 && trace.every(t => t.stage !== 'fingerprint'));
});
