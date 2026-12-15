/* Phase 5.1a 補修 2 (G0-R05)：新增 Derived 配對題只在自選題型出現；原已授權 4 題沿用全部情境。
   以暫存題庫索引模擬：沿用清單只列 3 題，第 4 題 (L6-0065) 視同「之後新增授權的配對題」。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

const idx = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const ALL4 = Object.keys(idx.matching).sort();
assert.deepEqual(idx.typePolicy.matching, { custom: true, mixed: false, plan: false, allContextsQuestionIds: ALL4 }, '正式設定：原 4 題沿用全部情境');
const NEW = 'Q-CEEC108-L6-0065-S001-MAD01';
const tmp = mkdtempSync(join(tmpdir(), 'v6k-mpol-'));
const sim = { ...idx, typePolicy: { ...idx.typePolicy, matching: { ...idx.typePolicy.matching, allContextsQuestionIds: ALL4.filter(q => q !== NEW) } } };
writeFileSync(join(tmp, 'index.json'), JSON.stringify(sim));
installDiskFetch(ROOT, { 'data/quiz/index.json': join(tmp, 'index.json') });
const B = await import('../../js/quiz/builder.js');
const bank = await import('../../js/quiz/bank.js');
await bank.loadBase();
await bank.loadTypes(['matching'], [3, 5, 6]);

const levelOf = sid => Number(sid.split('-')[1].slice(1));
const scope = Object.keys(idx.senses).map(sid => ({ s: { senseId: sid, ceecLevel: levelOf(sid) }, e: { entryId: sid.replace(/-S\d{3}$/, '') } }));
const data = { senseToEntry: new Map(scope.map(x => [x.s.senseId, x.e.entryId])), senseById: new Map() };
const av = B.availability(scope, { speech: true });
const ids = q => q.questions.filter(x => x.type === 'matching').map(x => x.questionId).sort();

test('自選題型：4 題配對都可出', () => {
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), types: ['matching'], size: 10 });
  assert.equal(B.capacity(cfg, av, scope), 4);
  assert.deepEqual(ids(B.buildQuiz({ data, cfg, scope, avail: av, seed: 's1' })), ALL4);
});

test('混合題型、錯題重測、弱點測驗 (mixed) 及學習計畫 (plan)：新增的配對題不自動加入，原有的照常', () => {
  assert.equal(av.byType.matching.questions, 4);
  assert.equal(av.byType.matching.legacyQuestions, 3);
  assert.equal(B.contextQuestions(av, 'matching', 'mixed'), 3);
  assert.equal(B.contextQuestions(av, 'matching', 'custom'), 4);
  for (const [mode, ctx] of [['mixed', null], ['retest', null], ['weakness', null], ['custom', 'plan']]) {
    const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode, types: ['matching'], size: 200 });
    const built = B.buildQuiz({ data, cfg, scope, avail: av, seed: 's2-' + mode, typeContext: ctx });
    const got = ids(built);
    assert.ok(B.typesFor(cfg, av, ctx).includes('matching'), mode);
    assert.equal(got.length, 3, mode);
    assert.ok(!got.includes(NEW), `${mode}：新增配對題不可自動加入`);
    // 指定字義 (錯題重測／學習計畫)：只含新增配對題的字義 → 不出配對題
    const only = B.buildQuiz({ data, cfg, scope, avail: av, seed: 's3', typeContext: ctx, senseOrder: idx.matching[NEW], onlyOrdered: true });
    assert.equal(ids(only).length, 0, mode);
  }
});

test('正式設定 (沿用清單為原 4 題)：題型層級的混合／學習計畫為關閉，只靠沿用清單出題', () => {
  assert.equal(bank.typeOpenIn('matching', 'mixed'), false);
  assert.equal(bank.typeAllowed('matching', 'mixed'), true);
  assert.equal(bank.questionAllowed('matching', NEW, 'mixed'), false);
  assert.equal(bank.questionAllowed('matching', NEW, 'custom'), true);
  assert.equal(bank.questionAllowed('matching', ALL4[0], 'plan'), true);
});
