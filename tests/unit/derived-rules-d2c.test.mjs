/* 單元測試：Phase 5.1 D2 Final Targeted Closure (Howard 2026-12-16 22:59 台北核准三題最小範圍定向補修)
   some 中翻英逐題排除 few；rather 中翻英逐題排除 plenty (引擎下一個候選 highly「非常；高度地」同樣含「非常」，一併排除)；miniature 拼字逐題暫緩。
   不改引擎 (1.6.0)、不改規則版本 (中翻英／拼字 1.5.0)、不改教材；只附加 3 筆 selectionOnly 競爭字 (中文照抄正解已核准字義) 及 1 筆 Howard 暫緩。
   先在修正前 (PR #33 93e5c71) 執行確認失敗 (RED)，修正後轉綠。不以題目 ID 修正規則；題目 ID 只用來核對審查指出的題目及保護案例。
   node --test tests/unit/*.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';
const D = await import('../../tools/build_derived.mjs');

const J = p => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const QS = {};
for (const lv of readdirSync(join(ROOT, 'content/derived'))) for (const f of readdirSync(join(ROOT, 'content/derived', lv))) {
  for (const q of JSON.parse(readFileSync(join(ROOT, 'content/derived', lv, f), 'utf8')).questions) QS[q.questionId] = q;
}
const T = D.__forTests;
const ctx = T.prepare(join(ROOT, 'content'));
const by = new Map(ctx.ix.infos.map(x => [x.senseId, x]));
const info = sid => { const x = by.get(sid); assert.ok(x, sid); return x; };
const distractors = q => { assert.ok(QS[q], q); return QS[q].options.filter(o => o.text !== QS[q].correctAnswer); };
const APPROVED_AT = '2026-12-16T22:59:02+08:00';      // Howard Final Targeted Closure 核准訊息 (2026-12-16T14:59:02Z)
const SOME = 'Q-CEEC108-L1-0801-S001-WCD01', RATHER = 'Q-CEEC108-L2-0704-S001-WCD01', MINI = 'Q-CEEC108-L5-0539-S001-SPD01';

test('[FC-VER] 不重新設計規則：引擎 1.6.0、中翻英／拼字 1.5.0、pinnedVersions ["1.2.0"]', () => {
  assert.equal(D.ENGINE_VERSION, '1.6.0');
  const r = Object.fromEntries(J('content/quiz-rules.json').rules.map(x => [x.ruleId, x]));
  assert.equal(r['R-word-choice'].version, '1.5.0');
  assert.equal(r['R-spelling'].version, '1.5.0');
  assert.deepEqual(r['R-word-choice'].pinnedVersions, ['1.2.0']);
  assert.deepEqual(r['R-spelling'].pinnedVersions, ['1.2.0']);
});

test('[FC-SOME] some「一些」：few 不當誘答，換成合法限定詞 less；三個誘答都是限定詞，已核准字義都不與「一些」相近', () => {
  const d = distractors(SOME);
  assert.deepEqual(d.map(o => o.text).sort(), ['each', 'less', 'much']);
  for (const o of d) {
    const x = info(o.senseId);
    assert.equal(D.functionClass(x), 'determiner', o.text);
    assert.ok(!D.extClose(x.gloss, '一些'), `${o.text}「${x.gloss}」`);
  }
  assert.equal(info(d.find(o => o.text === 'less').senseId).gloss, '較少的');
});

test('[FC-RATHER] rather「相當；頗」：plenty、highly (含「非常」) 不當誘答，換成合法副詞 anyhow；誘答字義都不含「非常」也不與「相當；頗」相近', () => {
  const d = distractors(RATHER);
  assert.deepEqual(d.map(o => o.text).sort(), ['anyhow', 'that', 'too']);
  for (const o of d) {
    const x = info(o.senseId);
    assert.equal(x.group, 'adv', o.text);
    assert.ok(!x.gloss.includes('非常'), `${o.text}「${x.gloss}」`);
    assert.ok(!D.extClose(x.gloss, '相當；頗'), `${o.text}「${x.gloss}」`);
  }
  assert.equal(info(d.find(o => o.text === 'anyhow').senseId).gloss, '無論如何；反正');
});

test('[FC-SEL] 選取專用登錄：few→「一些」、plenty／highly→「相當；頗」只作用在字義相近的正解 (同詞性群)，其他題 few、plenty 照常可當誘答', () => {
  const C = J('content/derived-competitors.json').competitors;
  const add = C.slice(89, 92);   // Phase 5.1 D3～D5 再附加 excellent 第 93 筆 (見 derived-rules-d345.test.mjs)
  assert.deepEqual(add.map(c => [c.word, c.pos, c.meaningZh]), [['few', 'adj.', '一些'], ['plenty', 'adv.', '相當；頗'], ['highly', 'adv.', '相當；頗']]);
  for (const c of add) { assert.equal(c.selectionOnly, true); assert.doesNotThrow(() => D.validateCompetitor(c, null)); }
  // 中文逐字等於正解已核准字義 (Claude 不寫新語言內容)
  assert.equal(info('CEEC108-L1-0801-S001').gloss, '一些');
  assert.equal(info('CEEC108-L2-0704-S001').gloss, '相當；頗');
  // selWC 只掛在 few adj.、plenty adv.、highly adv. (詞性群相同)
  const few = ctx.ix.infos.filter(x => x.tnorm === 'few');
  assert.ok(few.some(x => x.group === 'adj' && x.selWC.includes('一些')));
  assert.ok(few.filter(x => x.group !== 'adj').every(x => !x.selWC.includes('一些')));
  const plenty = ctx.ix.infos.filter(x => x.tnorm === 'plenty');
  assert.ok(plenty.filter(x => x.group === 'n').every(x => !x.selWC.includes('相當；頗')));
  // 不整詞封鎖
  const users = w => Object.values(QS).filter(q => q.questionType === 'word-choice' && q.correctAnswer !== w && q.options.some(o => o.text === w)).length;
  assert.equal(users('few'), 3);
  assert.equal(users('plenty'), 7);
});

test('[FC-MINI] miniature 拼字逐題暫緩：不產生、Howard phase-hold (附 93e5c71 原始 SHA 及恢復條件)；minuscule 不在任何 acceptedAnswers；其他題型照常', () => {
  assert.equal(QS[MINI], undefined);
  const H = J('content/derived-holds.json').holds;
  // D2 Main Sync (Howard 2026-12-17 04:58 台北核准) 再附加 overturn 拼字 1 筆 (第 90 筆；見 derived-rules-d2d.test.mjs)
  assert.equal(H.length, 90);
  assert.equal(H[89].questionId, 'Q-CEEC108-L5-0599-S001-SPD01');
  const h = H[88];
  assert.equal(h.questionId, MINI);
  assert.equal(h.decision, 'phase-hold');
  assert.equal(h.decidedBy, 'Howard Chang');
  assert.equal(h.decidedAt, APPROVED_AT);
  assert.equal(h.originalSha256, 'a08ea0262d3c977e64663311b49285f04b6d04d7a42f020ba1ba3a06cc73c3b4');
  assert.ok(h.recoveryZh && h.reasonZh.includes('minuscule'));
  assert.ok(!Object.values(QS).some(q => (q.acceptedAnswers || []).some(a => /minuscule/i.test(a))));
  assert.ok(Object.keys(QS).some(q => q.startsWith('Q-CEEC108-L5-0539-S001-') && q !== MINI));
});
