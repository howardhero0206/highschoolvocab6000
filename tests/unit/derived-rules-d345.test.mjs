/* 單元測試：Phase 5.1 D3～D5 第二、三批審查 rule-fix (Howard 2026-12-18 19:40:59 台北選「照建議修正三題」)
   [D345-HET] D5 combine：名詞 /ˈkɒmbaɪn/、動詞 /kəmˈbaɪn/ 重音不同 → 加入同形異音字清單，沒有實機語音驗收紀錄前不出聽音辨義、聽音拼字。
   [D345-EXC] D5 excellent：誘答 choice「精選的；上等的」與正解同為品質優良 → 補已知字義 excellent「上等的」(只在選取誘答時略過)。
   [D345-HINT] D4 alongside：along with 也是 a 開頭 9 個字母 → 例句填空單字答案提示明示「1 個字」(只改畫面文字，題庫不變)。
   先在修正前 (main 44fcb2e) 執行確認失敗 (RED)，修正後轉綠。規則、引擎不改版。
   node --test tests/unit/*.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';
const D = await import('../../tools/build_derived.mjs');
const Lg = await import('../../js/quiz/lang.js');
const Qv = await import('../../js/quiz/qview.js');

const J = p => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const QS = {};
for (const lv of readdirSync(join(ROOT, 'content/derived'))) for (const f of readdirSync(join(ROOT, 'content/derived', lv))) {
  for (const q of JSON.parse(readFileSync(join(ROOT, 'content/derived', lv, f), 'utf8')).questions) QS[q.questionId] = q;
}
const ctx = D.__forTests.prepare(join(ROOT, 'content'));
const strip = h => h.replace(/<[^>]+>/g, '');

test('[D345-HET] combine 列入同形異音字：聽音辨義、聽音拼字不產生 (待實機語音驗收)，其他題型照常', () => {
  assert.ok(Lg.isKnownHeteronym('combine'));
  assert.ok(Lg.isKnownHeteronym('Combine'));
  assert.ok(Lg.KNOWN_HETERONYMS.includes('combine'));
  assert.equal(Lg.KNOWN_HETERONYMS.length, 91);   // 既有 90 字＋combine
  for (const w of ['affect', 'record', 'present']) assert.ok(Lg.isKnownHeteronym(w), w);   // 既有清單不變
  assert.equal(QS['Q-CEEC108-L2-0176-S001-LID01'], undefined);
  assert.equal(QS['Q-CEEC108-L2-0176-S001-LSD01'], undefined);
  const info = ctx.ix.infos.find(i => i.senseId === 'CEEC108-L2-0176-S001');
  const r = D.__forTests.genSpelling(ctx.ix, info, ctx.rules, true);
  assert.equal(r.skip, 'heteronym-tts-unverified');
  assert.ok(Object.keys(QS).some(q => q.startsWith('Q-CEEC108-L2-0176-S001-') && !/-(LI|LS)D\d\d$/.test(q)));
});

test('[D345-EXC] excellent 補已知字義「上等的」(selection)：聽音辨義不再以 choice adj. 當誘答；choice 其他題照常', () => {
  const c = J('content/derived-competitors.json').competitors.filter(x => x.word === 'excellent');
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].pos, c[0].meaningZh, c[0].matchMode, c[0].exclusion, c[0].notFor], ['adj.', '上等的', 'close', 'selection', ['listen-spell']]);
  const q = QS['Q-CEEC108-L1-0277-S001-LID01'];
  assert.equal(q.correctAnswer, '極好的；優秀的');
  assert.ok(!q.options.some(o => o.senseId === 'CEEC108-L1-0164-S002'));
  assert.ok(!q.options.some(o => o.senseId !== q.senseId && /極好|優秀|上等|精選/.test(o.text)));
  assert.equal(Object.values(QS).filter(x => (x.options || []).some(o => o.senseId === 'CEEC108-L1-0164-S002')).length, 9);
});

test('[D345-HINT] 例句填空單字答案提示明示「1 個字」；多字答案、拼字、聽音拼字提示不變', () => {
  const one = strip(Qv.hintHTML({ type: 'cloze-typing', correctAnswer: 'alongside', hint: { first: 'a', length: 9 } }));
  assert.equal(one, '提示：1 個字，第一個字母是 a(9 個字母)');
  const hy = strip(Qv.hintHTML({ type: 'cloze-typing', correctAnswer: 'well-known', hint: { first: 'w', length: 9 } }));
  assert.match(hy, /^提示：1 個字，第一個字母是 w/);
  const two = strip(Qv.hintHTML({ type: 'cloze-typing', correctAnswer: 'along with', hint: { first: 'a', length: 9 } }));
  assert.equal(two, '提示：共 2 個字，每個字的第一個字母依序是 a、w(5＋4 個字母)');
  const sp = strip(Qv.hintHTML({ type: 'spelling', correctAnswer: 'ability', hint: { first: 'a', length: 7 } }));
  assert.equal(sp, '提示：a _ _ _ _ _ _(7 個字母)');
  // alongside 題目資料不變 (仍只記錄首字母及字母數)
  assert.deepEqual(QS['Q-CEEC108-L5-0039-S001-CTD01'].hint, { firstLetter: 'a', letterCount: 9 });
});
