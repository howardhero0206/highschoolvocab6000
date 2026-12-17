/* 單元測試：Phase 5.4C Final Hardening 開始前最後同步邊界 (js/quiz/start-guard.js；F54C-01／F54C-02)
   - draftGate：學生同意放棄的是對話框當下那一份 (編號、revision、擁有分頁)；槽內換成另一份、同一份但 revision 或擁有者改變、
     正由其他分頁作答、或沒有同意卻出現草稿 → 不開始 (原草稿保留)；槽內已沒有草稿 → 可以開始。
   - nextRevBase：新草稿的 revision 高於舊草稿 (重新整理時 loadDraft 取 revision 較高者，舊草稿不會復活)。
   - exactCheck：每個已確認題型都必須在已確認字義範圍可出題；字義範圍不得縮小；試卷只能有確認的題型與字義；
     題型全部仍可出題、只是題數不足＝真正的短卷 (可以開始)。
   本模組只做比對：不讀寫儲存、不組卷。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';

const G = await import('../../js/quiz/start-guard.js');
const D = (id, rev, owner = 'T1') => ({ attemptId: id, rev, owner, questions: [], answers: [] });

test('F54C-02：同意的那一份原樣仍在 → 可以開始 (由新草稿取代)；槽內沒有草稿 → 可以開始', () => {
  const c = G.draftConsent(D('A', 7));
  assert.deepEqual(c, { attemptId: 'A', rev: 7, owner: 'T1' });
  assert.ok(Object.isFrozen(c));
  assert.deepEqual(G.draftGate(c, D('A', 7)), { ok: true, reason: null });
  assert.deepEqual(G.draftGate(c, null), { ok: true, reason: null });
  assert.deepEqual(G.draftGate(null, null), { ok: true, reason: null });
});

test('F54C-02：沒有同意卻出現草稿、已換成另一份、revision 或擁有分頁改變、正由其他分頁作答 → 不開始', () => {
  const c = G.draftConsent(D('A', 7));
  assert.equal(G.draftGate(null, D('B', 1)).reason, 'draft-appeared');
  assert.equal(G.draftGate(c, D('B', 9)).reason, 'draft-replaced');
  assert.equal(G.draftGate(c, D('A', 8)).reason, 'draft-changed');
  assert.equal(G.draftGate(c, D('A', 7, 'T2')).reason, 'draft-changed');
  assert.equal(G.draftGate(c, D('A', 7), { elsewhere: () => true }).reason, 'draft-owned-elsewhere');
  assert.equal(G.draftConsent(null), null);
  assert.equal(G.draftConsent({ rev: 1 }), null);
});

test('F54C-02：新草稿 revision 起點高於槽內及記憶體中的舊草稿', () => {
  assert.equal(G.nextRevBase(D('A', 12), D('A', 9)), 12);
  assert.equal(G.nextRevBase(null, undefined), 0);
  assert.equal(G.nextRevBase({ rev: NaN }, D('A', 3)), 3);
});

test('F54C-01：已確認題型在已確認範圍全部可出題 → ok；任一題型失效 → 列出失效題型，不以其他題型補足', () => {
  const base = { confirmed: ['s1', 's2', 's3'], scopeIds: ['s1', 's2', 's3'], types: ['word-choice', 'spelling'] };
  assert.equal(G.exactCheck({ ...base, okTypes: ['word-choice', 'spelling'] }).ok, true);
  const r = G.exactCheck({ ...base, okTypes: ['word-choice'] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.lost, ['spelling']);
  assert.deepEqual(G.exactCheck({ ...base, okTypes: [] }).lost, ['word-choice', 'spelling']);
  assert.equal(G.exactCheck({ ...base, types: [], okTypes: [] }).ok, false, '沒有確認題型不開始');
});

test('F54C-01：字義範圍縮小、試卷有範圍外字義或非確認題型 → 不開始；短卷 (題型都仍可出題) → ok', () => {
  const base = { confirmed: ['s1', 's2', 's3'], types: ['word-choice', 'spelling'], okTypes: ['word-choice', 'spelling'] };
  const shrunk = G.exactCheck({ ...base, scopeIds: ['s1', 's2'] });
  assert.equal(shrunk.missing, 1);
  assert.equal(shrunk.ok, false, '字義範圍縮小不開始');
  const q = (type, senseId) => ({ type, senseId });
  assert.equal(G.exactCheck({ ...base, scopeIds: ['s1', 's2', 's3'], questions: [q('word-choice', 's1'), q('spelling', 's9')] }).outside, 1);
  const wt = G.exactCheck({ ...base, scopeIds: ['s1', 's2', 's3'], questions: [q('cloze-choice', 's1')] });
  assert.equal(wt.wrongType, 1);
  assert.equal(wt.ok, false, '試卷有非確認題型不開始');
  assert.equal(G.exactCheck({ ...base, scopeIds: ['s1', 's2', 's3'], questions: [q('word-choice', 's1'), q('spelling', 's9')] }).ok, false, '試卷有範圍外字義不開始');
  const m = { type: 'matching', senseId: 's1', pairs: [{ senseId: 's1' }, { senseId: 's2' }, { senseId: 's3' }, { senseId: 's4' }] };
  assert.equal(G.exactCheck({ ...base, types: ['matching'], okTypes: ['matching'], scopeIds: ['s1', 's2', 's3'], questions: [m] }).outside, 1, '配對題逐 pair');
  assert.equal(G.exactCheck({ ...base, scopeIds: ['s1', 's2', 's3'], questions: [q('word-choice', 's1')] }).ok, true, '短卷');
  const m3 = { ...m, pairs: m.pairs.slice(0, 3) };
  assert.equal(G.exactCheck({ ...base, types: ['matching'], okTypes: ['matching'], scopeIds: ['s1', 's2', 's3'], questions: [m3] }).ok, true, '配對題各 pair 都在確認範圍');
});

test('本模組只做比對：不使用儲存 API、不組卷、不改草稿', () => {
  const s = readFileSync(join(ROOT, 'js/quiz/start-guard.js'), 'utf8');
  assert.doesNotMatch(s, /localStorage|sessionStorage|indexedDB|caches\.|qstore|saveDraft|clearDraft|buildQuiz|fetch\(/);
  assert.doesNotMatch(s, /^import /m);
});
