/* Phase 5.1a 補修 2 (G0-R05)：新增 Derived 配對題只在自選題型出現；原已授權 4 題沿用全部情境。
   v0.16.1 起以正式題庫索引測試：原 4 題 (沿用全部情境)＋Howard 逐題授權的 11 題新配對 (只在自選題型)。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

const idx = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const LEGACY4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01'];
const ALL = Object.keys(idx.matching).sort();
const NEWM = ALL.filter(q => !LEGACY4.includes(q));
assert.deepEqual(idx.typePolicy.matching, { custom: true, mixed: false, plan: false, allContextsQuestionIds: LEGACY4 }, '正式設定：原 4 題沿用全部情境');
assert.ok(LEGACY4.every(q => ALL.includes(q)) && NEWM.length > 0, '正式索引：原 4 題＋新授權配對題');
const NEW = NEWM[0];
installDiskFetch(ROOT);
const B = await import('../../js/quiz/builder.js');
const bank = await import('../../js/quiz/bank.js');
await bank.loadBase();
await bank.loadTypes(['matching'], [1, 2, 3, 4, 5, 6]);

const levelOf = sid => Number(sid.split('-')[1].slice(1));
const scope = Object.keys(idx.senses).map(sid => ({ s: { senseId: sid, ceecLevel: levelOf(sid) }, e: { entryId: sid.replace(/-S\d{3}$/, '') } }));
const data = { senseToEntry: new Map(scope.map(x => [x.s.senseId, x.e.entryId])), senseById: new Map() };
const av = B.availability(scope, { speech: true });
const ids = q => q.questions.filter(x => x.type === 'matching').map(x => x.questionId).sort();

test('自選題型：原 4 題及新授權配對題都可出', () => {
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), types: ['matching'], size: 50 });
  assert.equal(B.capacity(cfg, av, scope), ALL.length);
  const got = ids(B.buildQuiz({ data, cfg, scope, avail: av, seed: 's1' }));
  assert.ok(got.every(q => ALL.includes(q)));
  assert.ok(got.some(q => NEWM.includes(q)), '自選可出新配對題');
  assert.ok(got.length >= LEGACY4.length);
});

test('混合題型、錯題重測、弱點測驗 (mixed) 及學習計畫 (plan)：新增的配對題不加入，原有的照常', () => {
  assert.equal(av.byType.matching.questions, ALL.length);
  assert.equal(av.byType.matching.legacyQuestions, 4);
  assert.equal(B.contextQuestions(av, 'matching', 'mixed'), 4);
  assert.equal(B.contextQuestions(av, 'matching', 'plan'), 4);
  assert.equal(B.contextQuestions(av, 'matching', 'custom'), ALL.length);
  for (const [mode, ctx] of [['mixed', null], ['retest', null], ['weakness', null], ['custom', 'plan']]) {
    const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode, types: ['matching'], size: 200 });
    const built = B.buildQuiz({ data, cfg, scope, avail: av, seed: 's2-' + mode, typeContext: ctx });
    const got = ids(built);
    assert.ok(B.typesFor(cfg, av, ctx).includes('matching'), mode);
    assert.deepEqual(got, LEGACY4, mode);
    assert.ok(!got.some(q => NEWM.includes(q)), `${mode}：新增配對題不可加入`);
    // 指定字義 (錯題重測／學習計畫)：只含新增配對題的字義 → 不出配對題
    for (const q of NEWM) {
      const only = B.buildQuiz({ data, cfg, scope, avail: av, seed: 's3', typeContext: ctx, senseOrder: idx.matching[q], onlyOrdered: true });
      assert.equal(ids(only).length, 0, `${mode} ${q}`);
    }
  }
});

test('正式設定 (沿用清單為原 4 題)：題型層級的混合／學習計畫為關閉，只靠沿用清單出題', () => {
  assert.equal(bank.typeOpenIn('matching', 'mixed'), false);
  assert.equal(bank.typeAllowed('matching', 'mixed'), true);
  assert.equal(bank.questionAllowed('matching', NEW, 'mixed'), false);
  assert.equal(bank.questionAllowed('matching', NEW, 'custom'), true);
  assert.equal(bank.questionAllowed('matching', LEGACY4[0], 'plan'), true);
  assert.equal(bank.questionAllowed('matching', NEW, 'plan'), false);
});
