/* 單元測試：Phase 5.4C H-2 (D54-8) 指定題型交接的一次性確認 (H2-N6、H2-N11 必做；CUI-49／52／55)
   規則 (Decision Register v1.1 §2.2、Student Integration Design v1.0.1 §3.1 H3)：
   - 學生在題型確認視窗 (confirmCustom) 看見範圍、題型、可用題數並按下確認後，才在「同一分頁的記憶體」簽發一次性確認；
     交接 payload (sessionStorage) 只帶確認編號，不是同意證明；h.types 存在本身不代表同意。
   - 消費時核對：存在 (未消費、非偽造、重新整理後記憶體已清空 → 不存在)、60 秒內 (自確認建立起算)、題型、字義範圍、題數、題型政策完全相同；
     不論核對結果，編號一經讀取就作廢 (不能重播、不能改 payload 再試)。
   - 本模組不寫入 localStorage／sessionStorage／IndexedDB／Cache。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';

const I = await import('../../js/quiz/handoff-intent.js');
const src = rel => readFileSync(join(ROOT, rel), 'utf8');
const T0 = Date.UTC(2026, 11, 17, 6, 30);
/* Final Hardening (F54C-04)：確認另綁定來源、交接目標與資料狀態 (細項見 phase54c-final-hardening.test.mjs) */
const base = { senseIds: ['s1', 's2', 's3'], types: ['word-choice', 'spelling'], size: 3, policy: 'P1', source: 'analytics', target: 'quiz-custom', data: 'D1' };

test('有效確認：同一內容、60 秒內 → 可消費一次', () => {
  I.clearIntents();
  const id = I.issueIntent({ ...base, source: 'analytics', now: T0 });
  assert.match(id, /^h2-[0-9a-f]{16,}$/);
  const r = I.consumeIntent(id, { ...base, now: T0 + 1000 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.intent.types, ['spelling', 'word-choice']);
  assert.equal(r.intent.source, 'analytics');
  assert.equal(I.pendingCount(), 0);
});

test('H2-N11：重播 (同一編號第二次) → unknown，不開始', () => {
  I.clearIntents();
  const id = I.issueIntent({ ...base, now: T0 });
  assert.equal(I.consumeIntent(id, { ...base, now: T0 + 10 }).ok, true);
  const again = I.consumeIntent(id, { ...base, now: T0 + 20 });
  assert.deepEqual([again.ok, again.reason], [false, 'unknown']);
});

test('H2-N6：沒有確認編號、偽造編號、非字串 → 不視為自選題型', () => {
  I.clearIntents();
  for (const id of [undefined, null, '', 42, {}, 'h2-0000000000000000', 'confirmed', true]) {
    const r = I.consumeIntent(id, { ...base, now: T0 });
    assert.equal(r.ok, false, String(id));
    assert.ok(['missing', 'unknown'].includes(r.reason), r.reason);
  }
});

test('H2-N11：60 秒逾時邊界 (自確認建立起算；59,999 ms 可用、60,000 ms 起失效；時間倒退也失效)', () => {
  I.clearIntents();
  assert.equal(I.INTENT_TTL_MS, 60000);
  const a = I.issueIntent({ ...base, now: T0 });
  assert.equal(I.consumeIntent(a, { ...base, now: T0 + 59999 }).ok, true);
  const b = I.issueIntent({ ...base, now: T0 });
  assert.deepEqual(I.consumeIntent(b, { ...base, now: T0 + 60000 }), { ok: false, reason: 'expired' });
  const c = I.issueIntent({ ...base, now: T0 });
  assert.deepEqual(I.consumeIntent(c, { ...base, now: T0 + 600000 }), { ok: false, reason: 'expired' });
  const d = I.issueIntent({ ...base, now: T0 });
  assert.deepEqual(I.consumeIntent(d, { ...base, now: T0 - 1 }), { ok: false, reason: 'expired' });
});

test('CUI-53：確認後題型、字義範圍、題數或題型政策改變 → 舊確認無效 (且已作廢，不能改回再用)', () => {
  const cases = [
    [{ types: ['word-choice'] }, 'mismatch-types'],
    [{ types: ['word-choice', 'spelling', 'cloze-choice'] }, 'mismatch-types'],
    [{ senseIds: ['s1', 's2'] }, 'mismatch-scope'],
    [{ senseIds: ['s1', 's3', 's2'] }, 'mismatch-scope'],
    [{ size: 2 }, 'mismatch-size'],
    [{ policy: 'P2' }, 'mismatch-policy'],
  ];
  for (const [chg, why] of cases) {
    I.clearIntents();
    const id = I.issueIntent({ ...base, now: T0 });
    assert.deepEqual(I.consumeIntent(id, { ...base, ...chg, now: T0 + 5 }), { ok: false, reason: why }, JSON.stringify(chg));
    assert.equal(I.consumeIntent(id, { ...base, now: T0 + 6 }).reason, 'unknown', '不符時同樣作廢');
  }
});

test('題型順序不同、字義重複不影響 (同一組確認)；確認內容凍結，呼叫端事後改陣列不影響', () => {
  I.clearIntents();
  const ids = ['s1', 's2', 's3'], types = ['word-choice', 'spelling'];
  const id = I.issueIntent({ senseIds: ids, types, size: 3, policy: 'P1', source: 'analytics', target: 'quiz-custom', data: 'D1', now: T0 });
  ids.push('s9'); types.push('cloze-choice');
  const r = I.consumeIntent(id, { senseIds: ['s1', 's2', 's2', 's3'], types: ['spelling', 'word-choice'], size: 3, policy: 'P1', source: 'analytics', target: 'quiz-custom', data: 'D1', now: T0 + 1 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(Object.isFrozen(r.intent) && Object.isFrozen(r.intent.types) && Object.isFrozen(r.intent.senseIds));
});

test('沒有題型或沒有字義的確認不簽發 (空選、取消不產生確認)', () => {
  I.clearIntents();
  assert.equal(I.issueIntent({ ...base, types: [], now: T0 }), null);
  assert.equal(I.issueIntent({ ...base, senseIds: [], now: T0 }), null);
  assert.equal(I.issueIntent({ ...base, size: 0, now: T0 }), null);
  assert.equal(I.pendingCount(), 0);
});

test('過期確認會被清除 (記憶體不累積；一次只有一份有效確認)；每次簽發的編號不同', () => {
  I.clearIntents();
  const seen = new Set();
  for (let i = 0; i < 20; i++) seen.add(I.issueIntent({ ...base, now: T0 }));
  assert.equal(seen.size, 20);
  I.issueIntent({ ...base, now: T0 + 61000 });
  assert.equal(I.pendingCount(), 1);
});

test('本模組只在記憶體：不使用任何儲存 API、不讀時間以外的全域狀態', () => {
  const s = src('js/quiz/handoff-intent.js');
  assert.doesNotMatch(s, /localStorage|sessionStorage|indexedDB|caches\.|qstore|setQz|fetch\(/);
});

test('接線：confirmCustom 只在學生按下確認且重新核對通過後簽發；三個帶題型的交接都帶確認編號', () => {
  const pe = src('js/views/practice-entry.js');
  const fn = pe.slice(pe.indexOf('export async function confirmCustom'), pe.indexOf('export async function confirmWeakness'));
  const ready = fn.indexOf("again.status === 'ready-for-existing-builder'");
  const issue = fn.indexOf('issueIntent(');
  assert.ok(ready > 0 && issue > ready, 'issueIntent 必須在確認後重新預覽通過之後');
  assert.match(fn, /return intent \? \{ types: v\.slice\(\), count: again\.count, intent, source \} : null/);
  for (const [f, re] of [['js/views/analytics.js', /queueQuiz\(\{ mode: 'plan'[^\n]*types: ok\.types, intent: ok\.intent/],
    ['js/views/gsat.js', /queueQuiz\(\{ mode: 'plan'[^\n]*types: ok\.types, intent: ok\.intent/],
    ['js/views/quiz.js', /queueQuiz\(\{ mode: 'plan'[^\n]*types: ok\.types, intent: ok\.intent/]]) {
    assert.match(src(f), /queueQuiz\(\{ mode: 'plan'[^\n]*intent: ok\.intent, source: ok\.source/, f + '：交接同時帶確認來源 (F54C-04)');
    assert.match(src(f), re, f);
  }
});

test('接線：交接消費端在 h.types 存在時先核對一次性確認，不能只依 h.types 判定 custom (H2-N6)', () => {
  const q = src('js/views/quiz.js');
  const branch = q.slice(q.indexOf("if (h && h.mode === 'plan'"), q.indexOf("if (h && h.mode === 'weakness' && h.from === 'analytics'"));
  const check = branch.indexOf('consumeCustomIntent(');
  const start = branch.indexOf("typeContext: 'custom'");
  assert.ok(check > 0 && start > check, '先核對確認再以 custom 開始');
  assert.doesNotMatch(branch, /typeContext: ty\.length \? 'custom' : 'plan'/, '舊寫法 (只看 h.types) 已移除');
});
