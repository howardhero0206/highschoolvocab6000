/* 單元測試：Phase 5.1 D4 PART04 rule-fix 題幹改寫登錄 (content/derived-stem-overrides.json；Howard 2026-12-18 21:52 台北指示)
   [DSO-LOAD] 登錄 3 筆 (ambitious、anchor 例句填空，administrate 詞性辨識) 對應目前教材例句。
   [DSO-GEN] 引擎只替換登錄題目的題幹及翻譯，同一例句的其他題型照用教材例句；改寫句仍走全部組題檢查。
   [DSO-FAIL] fail-closed：baseEn 與教材不同、題型不支援、例句不存在、重複登錄、題號不符、登錄未被使用 → 停止建置。
   node --test tests/unit/*.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT } from './helpers/disk-fetch.mjs';
const D = await import('../../tools/build_derived.mjs');

const REG = JSON.parse(readFileSync(join(ROOT, 'content/derived-stem-overrides.json'), 'utf8'));
const ctx = D.__forTests.prepare(join(ROOT, 'content'));
const infoOf = sid => ctx.ix.infos.find(i => i.senseId === sid);
const withRegister = (mutate, fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'v6k-dso-'));
  try {
    const r = JSON.parse(JSON.stringify(REG));
    mutate(r);
    writeFileSync(join(dir, 'derived-stem-overrides.json'), JSON.stringify(r));
    return fn(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

test('[DSO-LOAD] 登錄 3 筆，baseEn 等於目前教材例句', () => {
  assert.equal(REG.overrides.length, 3);
  const m = D.loadStemOverrides(join(ROOT, 'content'), ctx.ix.infos);
  assert.deepEqual([...m.keys()], ['CEEC108-L4-0036-S002-EX01|cloze-typing', 'CEEC108-L6-0043-S003-EX01|cloze-typing', 'CEEC108-L6-0021-S003-EX01|pos-choice']);
  assert.equal(D.loadStemOverrides(join(tmpdir(), 'v6k-no-such-dir'), ctx.ix.infos).size, 0);   // 沒有登錄檔 (模擬教材) 不影響
});

test('[DSO-GEN] 只替換登錄題目；同一例句的其他題型照用教材例句', () => {
  const amb = infoOf('CEEC108-L4-0036-S002'), adm = infoOf('CEEC108-L6-0021-S003');
  const ct = D.__forTests.genClozeTyping(ctx.ix, amb, ctx.rules).q;
  assert.equal(ct.questionId, 'Q-CEEC108-L4-0036-S002-CTD01');
  assert.equal(ct.questionText, 'The plan to repaint all forty classrooms in one weekend was too _____ for five volunteers, so they spread the work over a month.');
  assert.deepEqual(ct.hint, { firstLetter: 'a', letterCount: 9 });
  assert.match(ct.review.changeNote, /DSO-0001/);
  assert.ok(ct.dependsOn.some(d => d.id === 'CEEC108-L4-0036-S002-EX01' && d.role === 'stem'));
  const pos = D.__forTests.genPos(ctx.ix, amb, ctx.rules).q;   // ambitious 詞性辨識沒有登錄 → 教材例句
  assert.equal(pos.questionText, amb.examples[0].en);
  assert.equal(pos.review.changeNote, undefined);
  const ap = D.__forTests.genPos(ctx.ix, adm, ctx.rules).q;
  assert.equal(ap.questionText, 'The foundation hired two more staff members to administrate its growing scholarship scheme, from reviewing applications to tracking every payment.');
  assert.doesNotMatch(ap.questionText, /\b(verb|administer)\b/i);
  assert.equal(ap.correctAnswer, '動詞(v.)');
});

test('[DSO-FAIL] 登錄與教材或引擎不一致時停止建置', () => {
  const infos = ctx.ix.infos;
  const bad = [
    [r => { r.overrides[0].baseEn += ' '; }, /baseEn/],
    [r => { r.overrides[0].questionType = 'meaning-choice'; }, /questionType/],
    [r => { r.overrides[0].exampleId = 'CEEC108-L4-0036-S002-EX09'; }, /不是已核准字義的例句/],
    [r => { r.overrides.push({ ...r.overrides[0], overrideId: 'DSO-0009' }); }, /重複登錄/],
    [r => { r.overrides[1].overrideId = 'DSO-0001'; }, /重複/],
    [r => { r.overrides[0].target = { text: 'ambitious', occurrence: 2 }; }, /target/],
  ];
  for (const [mut, re] of bad) withRegister(mut, dir => assert.throws(() => D.loadStemOverrides(dir, infos), re));
  // 題號不符
  withRegister(r => { r.overrides[0].questionId = 'Q-CEEC108-L4-0036-S002-CTD02'; }, dir => {
    const ix = { ...ctx.ix, stemOverrides: D.loadStemOverrides(dir, infos) };
    assert.throws(() => D.__forTests.genClozeTyping(ix, infoOf('CEEC108-L4-0036-S002'), ctx.rules), /引擎產生/);
  });
  // 登錄未被使用
  const ix = { ...ctx.ix, stemOverrides: D.loadStemOverrides(join(ROOT, 'content'), infos) };
  D.__forTests.genClozeTyping(ix, infoOf('CEEC108-L4-0036-S002'), ctx.rules);
  assert.throws(() => D.assertStemOverridesUsed(ix), /DSO-0002.*DSO-0003|未被使用/);
});
