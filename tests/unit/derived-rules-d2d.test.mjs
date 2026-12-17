/* 單元測試：Phase 5.1 D2 Main Synchronization & Final Acceptance Readiness (Howard 2026-12-17 04:42 台北核准)
   overturn 拼字 (ChatGPT RB5 Final Confirmation hold：overrule、override 同為 o 開頭 8 個字母，且與「推翻」義重疊)：
   先測既有 meaningFocus 能否只顯示原核准義項「使翻倒」——meaningFocus 只能搭配 action cue 及已核准搭配；overturn S001 的已核准搭配
   只有 overturn a ruling／overturn a decision (法律搭配，與「使翻倒」不相容)，不附搭配則引擎拒絕 → 不能安全達成。
   Howard 2026-12-17 04:58 (台北) 核准逐題暫緩；不改引擎、規則版本、教材，不加 acceptedAnswers。
   [FS-MF] 為機制守門 (修正前後都通過)；[FS-HOLD] 先在修正前 (同步後 fff3794) 執行確認失敗 (RED)，修正後轉綠。
   node --test tests/unit/*.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT } from './helpers/disk-fetch.mjs';
const D = await import('../../tools/build_derived.mjs');

const J = p => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const QS = {};
for (const lv of readdirSync(join(ROOT, 'content/derived'))) for (const f of readdirSync(join(ROOT, 'content/derived', lv))) {
  for (const q of JSON.parse(readFileSync(join(ROOT, 'content/derived', lv, f), 'utf8')).questions) QS[q.questionId] = q;
}
const ctx = D.__forTests.prepare(join(ROOT, 'content'));
const SID = 'CEEC108-L5-0599-S001';
const OVERTURN = 'Q-CEEC108-L5-0599-S001-SPD01';
const APPROVED_AT = '2026-12-17T04:58:17+08:00';     // Howard 核准逐題暫緩 (2026-12-16T20:58:17Z)
const register = entries => { const d = mkdtempSync(join(tmpdir(), 'v6k-d2d-')); writeFileSync(join(d, 'derived-cue-register.json'), JSON.stringify({ entries })); return d; };
const base = { word: 'overturn', pos: 'vt.', meaningZh: '推翻；使翻倒', action: 'cue', types: ['spelling'], meaningFocus: '使翻倒', evidence: 'test' };

test('[FS-MF] 既有 meaningFocus 不能只顯示「使翻倒」：不附搭配引擎拒絕；已核准搭配只有法律搭配 (與「使翻倒」不相容)', () => {
  const x = ctx.ix.infos.find(i => i.senseId === SID);
  assert.equal(x.gloss, '推翻；使翻倒');
  assert.deepEqual((x.s.collocations || []).map(c => c.text), ['overturn a ruling', 'overturn a decision']);
  // 1. 不附搭配：引擎拒絕 (meaningFocus 必須搭配 action cue 及已核准搭配)
  assert.throws(() => D.loadCueRegister(register([base]), ctx.ix.infos), /不是 CEEC108-L5-0599-S001 的已核准搭配/);
  // 2. 附已核准搭配：題幹會出現法律搭配 (___ a ruling)，與只顯示「使翻倒」矛盾，且同樣容許 overrule a ruling
  for (const col of ['overturn a ruling', 'overturn a decision']) {
    const m = D.loadCueRegister(register([{ ...base, collocation: col }]), ctx.ix.infos);
    const cue = D.d2Cue({ ...ctx.ix, cueRegister: m }, x, 'spelling');
    assert.equal(cue.meaningFocus, '使翻倒');
    assert.equal(cue.colText, col);
    assert.match(cue.pattern, /a (ruling|decision)/);
  }
  // 正式登錄沒有為 overturn 加 meaningFocus (不擴大規則)
  assert.ok(!J('content/derived-cue-register.json').entries.some(e => e.word === 'overturn'));
});

test('[FS-HOLD] overturn 拼字逐題暫緩：不產生、Howard phase-hold (附 28a2cff 原始 SHA 及恢復條件)；不加 acceptedAnswers；其他題型照常', () => {
  assert.equal(QS[OVERTURN], undefined);
  const H = J('content/derived-holds.json').holds;
  assert.equal(H.length, 90);
  const h = H[89];
  assert.equal(h.questionId, OVERTURN);
  assert.equal(h.decision, 'phase-hold');
  assert.equal(h.decidedBy, 'Howard Chang');
  assert.equal(h.decidedAt, APPROVED_AT);
  assert.equal(h.originalSha256, '7093aad942ab5c243fc21e51e0fb92062631d81f5b3656dab6dd9b4af7e2af32');
  assert.ok(h.recoveryZh && h.reasonZh.includes('overrule') && h.reasonZh.includes('override'));
  assert.ok(!Object.values(QS).some(q => (q.acceptedAnswers || []).some(a => /^(overrule|override)$/i.test(a))));
  assert.ok(Object.keys(QS).some(q => q.startsWith('Q-CEEC108-L5-0599-S001-') && q !== OVERTURN));
});
