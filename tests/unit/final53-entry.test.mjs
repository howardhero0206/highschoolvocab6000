/* 單元測試：Phase 5.3 FINAL 入口接線補強 (ChatGPT FINAL 獨立稽核 F-AUD-01～03)
   F-AUD-01：結果頁部分錯題重測，最後確認後、建立測驗前重新核對資格；改變就停止或重新說明並再次取得確認，不用過期的題目位置。
   F-AUD-02：重測資格保留逐題位置的判定與理由 (entry53 positions)，不以 Question ID 集合反推。
   F-AUD-03：離線／部分題型不可用時，預覽題數、可選題型、確認內容與交給組題器的題型一致 (startable)；
             交接 (queued handoff) 明確指定的題型有任何一種不能出題就拒絕，不靜默改走 plan／mixed。
   題數一律由題庫索引及題型政策動態計算，不寫死。retestWrong 以原始碼抽出後代入替身執行 (與稽核重現程式相同方法)。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

installDiskFetch();
const D = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const EN = await import('../../js/analytics/entry53.js');
const PE = await import('../../js/views/practice-entry.js');
await D.loadData();
const data = D.getData();
await bank.loadBase();
const scope = data.entries.flatMap(e => e.senses.map(s => ({ s, e })));
const policy = JSON.parse(readFileSync(join(ROOT, 'content/quiz-type-policy.json'), 'utf8'));
const index = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const LEGACY = [...new Set(policy.types.matching.allContextsQuestionIds)];
const QUIZ_SRC = readFileSync(join(ROOT, 'js/views/quiz.js'), 'utf8');
const PE_SRC = readFileSync(join(ROOT, 'js/views/practice-entry.js'), 'utf8');
/* 只載入配對與例句選擇題 (拼字題刻意不載入，供 F-AUD-03 的「部分題型未下載」案例) */
await bank.loadTypes(['matching', 'cloze-choice'], [1, 2, 3, 4, 5, 6]);

function legacyMatching() {
  const id = LEGACY[0];
  const sids = index.matching[id];
  const sc = scope.filter(x => sids.includes(x.s.senseId));
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed', size: 'custom', customSize: 10 });
  return B.buildQuiz({ data, cfg, scope: sc, avail: B.availability(sc, { speech: true }), seed: 'final53-legacy' }).questions.find(x => x.type === 'matching' && x.questionId === id);
}
function clozeSnapshot() {
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: ['cloze-choice'], typesAuto: false, size: 'custom', customSize: 5 });
  return B.buildQuiz({ data, cfg, scope, avail: B.availability(scope, { speech: true, levels: [1, 2, 3, 4, 5, 6] }), seed: 'final53-cc' }).questions[0];
}

/* ------------------------------ F-AUD-02 ------------------------------ */
test('F-AUD-02 同一 Question ID、不同指紋的兩份快照：逐題位置為 [可用, changed]，不因 ID 相同而一併可用', async () => {
  const q = legacyMatching();
  assert.ok(q, '原 4 題配對可在混合情境組出');
  const bad = JSON.parse(JSON.stringify(q)); bad.pairs[0].meaning += '(改)'; delete bad.fp;
  const r = await EN.previewEntry({ entry: 'retest', questions: [q, bad] });
  assert.deepEqual(r.positions.map(x => [x.ok, x.reason]), [[true, null], [false, 'changed']]);
  assert.equal(r.count, 1);
  assert.deepEqual(r.questionIds, [q.questionId], '既有欄位不變');
  const e = await PE.retestEligibility([q, bad], { confirmed: true });
  assert.deepEqual(e.ok, [true, false]);
  assert.deepEqual(e.reasons, [null, 'changed']);
  assert.equal(e.eligible, 1); assert.equal(e.ineligible, 1);
  const rev = await PE.retestEligibility([bad, q], { confirmed: true });
  assert.deepEqual(rev.ok, [false, true], '順序反過來時判定跟著位置走');
});

test('F-AUD-02 正向：不同題目照位置保留結果與理由 (policy)；全部合法時全部可用', async () => {
  const cc = clozeSnapshot();
  const wc = { ...cc, type: 'word-choice', questionId: cc.questionId.replace(/[A-Z]+D?\d+$/, 'WCD01') };
  const e = await PE.retestEligibility([wc, cc]);
  assert.deepEqual(e.ok, [false, true]);
  assert.deepEqual(e.reasons, ['policy', null]);
  const all = await PE.retestEligibility([cc, legacyMatching()]);
  assert.deepEqual(all.ok, [true, true]); assert.equal(all.ineligible, 0);
});

test('F-AUD-02 預覽沒有逐題位置 (或長度不符) 時一律視為不符合，不以 Question ID 反推', async () => {
  const src = PE_SRC.slice(PE_SRC.indexOf('export async function retestEligibility'), PE_SRC.indexOf('export function blockedText')).replace(/^export /, '');
  const make = ret => new Function('previewFor', `return (${src});`)(async () => ret);
  const qs = [{ questionId: 'Q1', type: 'cloze-choice' }, { questionId: 'Q1', type: 'cloze-choice' }];
  const a = await make({ status: 'ready-for-existing-builder', count: 1, questionIds: ['Q1'] })(qs);
  assert.deepEqual(a.ok, [false, false]); assert.equal(a.eligible, 0);
  const b = await make({ status: 'ready-for-existing-builder', count: 1, questionIds: ['Q1'], positions: [{ ok: true, reason: null }] })(qs);
  assert.deepEqual(b.ok, [false, false], '長度不符');
  assert.ok(!/okIds|new Set\(p\.questionIds/.test(src), '不再用 Question ID 集合反推');
});

/* ------------------------------ F-AUD-03 ------------------------------ */
test('F-AUD-03 離線且部分題型未下載：startable 只含已下載題型，題數只計可開始題型；usable 維持既有閘門', async () => {
  const sc = scope.filter(x => x.s.ceecLevel === 1);
  assert.ok(bank.typeLoaded('cloze-choice', 1) && !bank.typeLoaded('spelling', 1), '前提：例句選擇已下載、拼字未下載');
  const off = await EN.previewEntry({ entry: 'custom', scope: sc, types: ['spelling', 'cloze-choice'], opts: { offline: true }, confirmed: true });
  assert.deepEqual(off.startable, ['cloze-choice']);
  assert.deepEqual(off.needsDownload, ['spelling']);
  assert.deepEqual(off.usable.slice().sort(), ['cloze-choice', 'spelling'], 'usable＝既有 builder 題型閘門 (不變)');
  const row = t => off.types.find(x => x.type === t);
  assert.equal(row('spelling').startable, false); assert.equal(row('cloze-choice').startable, true);
  assert.equal(off.count, row('cloze-choice').questions, '題數只計可開始的題型');
  const st = PE.typeStatus(off);
  assert.equal(st.find(x => x.type === 'spelling').why, '離線且題庫尚未下載');
  assert.equal(st.find(x => x.type === 'cloze-choice').why, null);
  const on = await EN.previewEntry({ entry: 'custom', scope: sc, types: ['spelling', 'cloze-choice'] });
  assert.deepEqual(on.startable.slice().sort(), ['cloze-choice', 'spelling'], '連線時兩種都能開始 (開始時由既有流程下載)');
  const only = await EN.previewEntry({ entry: 'custom', scope: sc, types: ['spelling'], opts: { offline: true } });
  assert.equal(only.status, 'offline-not-downloaded'); assert.deepEqual(only.startable, []);
});

test('F-AUD-03 指定題型確認：只算可開始題型、停用不能開始的勾選；確認時所選題型有任何一種不能開始就停止並重新確認', () => {
  const cc = PE_SRC.slice(PE_SRC.indexOf('export async function confirmCustom'), PE_SRC.indexOf('/* ------------------------------ 自動弱點測驗'));
  assert.ok(/const can = new Set\(p\.startable \|\| \[\]\)/.test(cc), '可選題型與題數以 startable 計算');
  /* Phase 5.4C Final Hardening：成功時改為同時發出一次性確認 (intent)，回傳的題型仍是學生確認的題型 */
  assert.ok(/const lost = v\.filter\(t => !now\.has\(t\)\)/.test(cc) && /!lost\.length\) \{[\s\S]*?return intent \? \{ types: v\.slice\(\)/.test(cc), '交給組題器的題型＝學生確認的題型 (不自動拿掉)');
  assert.ok(/可用題型已改變/.test(cc) && /重新確認/.test(cc) && /不會改用其他題型或入口/.test(cc), '改變時停止並請學生重新確認');
  assert.ok(/HANDOFF_UNSUPPORTED\.includes\(t\)/.test(cc), '交接不支援的題型 (學測模擬題) 不列入可選題型');
  assert.ok(/\$\{why \? 'disabled' : ''\}/.test(PE_SRC), '不能開始的題型停用勾選並顯示原因');
  assert.deepEqual([...PE.HANDOFF_UNSUPPORTED], ['gsat-mock']);
});

test('F-AUD-03 交接 (queued handoff)：明確指定的題型有任何一種不能出題就拒絕，不靜默改走 plan／mixed；開始時題型不齊也停止', () => {
  const h = QUIZ_SRC.slice(QUIZ_SRC.indexOf("if (h && h.mode === 'plan'"), QUIZ_SRC.indexOf("/* Phase 5.3C (D-4)"));
  assert.ok(/!HANDOFF_UNSUPPORTED\.includes\(t\)/.test(h), '排除規則與確認視窗共用 HANDOFF_UNSUPPORTED');
  /* Phase 5.4C Final Hardening (F54C-01／04)：分類改由 handoffKind (handoff-intent.js，以單元及 E2E 驗證行為)；
     不支援／未知題型 → unsupported 不開始；空、null、非陣列 → invalid 不開始；精確題型改在載入前及組題後逐題型核對 */
  assert.ok(/handoffKind\(h, t => !!TYPE_BY_KEY\[t\], HANDOFF_UNSUPPORTED\)/.test(h), '分類共用 HANDOFF_UNSUPPORTED');
  assert.ok(/if \(hk\.kind === 'unsupported'\) \{[\s\S]*?return;\s*\}/.test(h), '指定題型被排除時不開始');
  assert.ok(/if \(hk\.kind === 'invalid'\) \{[\s\S]*?return;\s*\}/.test(h), '無效的指定題型不開始');
  assert.ok(/exactTypes: true/.test(h), '指定題型交給 startFrom 時要求題型齊全');
  assert.ok(!/t !== 'gsat-mock'\) : \[\];/.test(h), '舊的靜默排除已移除');
  const sf = QUIZ_SRC.slice(QUIZ_SRC.indexOf('async function startFrom'), QUIZ_SRC.indexOf('function begin('));
  assert.ok(/if \(exact\) \{ const bad = exactProblem\(c, p, ordered, exact, plan\.typeContext\); if \(bad\) \{[\s\S]*?return; \} \}/.test(sf), '載入前核對');
  assert.ok(/if \(exact\) \{ const bad = exactProblem\(c, p, ordered, exact, plan\.typeContext, built\.questions\); if \(bad\) \{[\s\S]*?return; \} \}/.test(sf), '組題後核對');
});

/* ------------------------------ F-AUD-01 ------------------------------ */
const RW_SRC = QUIZ_SRC.slice(QUIZ_SRC.indexOf('async function retestWrong'), QUIZ_SRC.indexOf('  /* C-03～C-05'));
function runRetest(script, { cancelAt = null } = {}) {
  const log = { checks: 0, modals: [], started: null, toasts: [] };
  const deps = {
    wrongQuestionIdx: a => a.questions.map((_, i) => i), destroyed: false,
    blockedText: b => Object.keys(b || {}).join(','), esc: s => String(s), fmtNum: n => String(n), fmtTime: () => 't', toast: m => log.toasts.push(m), CUSTOM_SIZE_MAX: 100,
    bank: { typeAllowed: () => true },
    modal: async ({ title }) => { log.modals.push(title); return cancelAt === log.modals.length ? null : 'ok'; },
    retestEligibility: async () => { const r = script[Math.min(log.checks, script.length - 1)]; log.checks++; return r && { ok: r.ok, reasons: r.ok.map(x => (x ? null : 'policy')), blocked: { policy: r.ok.filter(x => !x).length }, blockedTypes: ['word-choice'] }; },
    reshuffle: qs => qs, sanitizeConfig: c => c, begin: qs => { log.started = qs.map(q => q.questionId); },
    /* 5e4fe78 後：已有未完成的測驗時的放棄確認與開始邊界草稿槽核對 (這裡沒有未完成的測驗；行為見 phase54c-retake-draft.test.mjs) */
    askDiscard: async () => ({ seen: null, alive: () => true }), draftGate: () => ({ ok: true, reason: null }),
    qstore: { peekDraft: () => null, ownedElsewhere: () => false }, draftStop: r => { log.stopped = r; },
  };
  const fn = new Function(...Object.keys(deps), `return (${RW_SRC});`)(...Object.values(deps));
  return { log, run: fn };
}
const A = { attemptId: 'A1', submittedAt: 1, config: {}, questions: [{ questionId: 'Q1' }, { questionId: 'Q2' }, { questionId: 'Q3' }] };

test('F-AUD-01 部分重測：確認後資格改變 (撤銷) → 重新說明「重測資格已改變」，不開始', async () => {
  const { log, run } = runRetest([{ ok: [true, true, false] }, { ok: [false, false, false] }]);
  await run(A);
  assert.equal(log.checks, 2, '確認後重新核對一次');
  assert.deepEqual(log.modals, ['部分錯題不符合重測資格', '重測資格已改變']);
  assert.equal(log.started, null);
});

test('F-AUD-01 部分重測：確認後資格相同 → 用重新核對的逐題位置開始', async () => {
  const { log, run } = runRetest([{ ok: [true, false, true] }, { ok: [true, false, true] }]);
  await run(A);
  assert.equal(log.checks, 2);
  assert.deepEqual(log.started, ['Q1', 'Q3']);
});

test('F-AUD-01 部分重測：確認後變成另一組 → 顯示最新資格並再次取得確認，才用最新位置開始', async () => {
  const { log, run } = runRetest([{ ok: [true, true, false] }, { ok: [false, true, true] }, { ok: [false, true, true] }]);
  await run(A);
  assert.equal(log.checks, 3);
  assert.deepEqual(log.modals, ['部分錯題不符合重測資格', '重測資格已改變']);
  assert.deepEqual(log.started, ['Q2', 'Q3'], '不使用確認前的題目位置');
});

test('F-AUD-01 取消、重新核對失敗、持續改變：都不開始；全部符合時不多問直接開始', async () => {
  const c = runRetest([{ ok: [true, false, false] }], { cancelAt: 1 }); await c.run(A);
  assert.equal(c.log.started, null); assert.equal(c.log.checks, 1);
  const f = runRetest([{ ok: [true, false, false] }, null]); await f.run(A);
  assert.equal(f.log.started, null); assert.ok(f.log.toasts.some(t => /沒有開始測驗/.test(t)));
  const flip = runRetest([{ ok: [true, false, false] }, { ok: [false, true, false] }, { ok: [true, false, false] }, { ok: [false, true, false] }, { ok: [true, false, false] }]);
  await flip.run(A);
  assert.equal(flip.log.started, null, '連續改變 3 次就停止'); assert.ok(flip.log.toasts.some(t => /持續改變/.test(t)));
  const all = runRetest([{ ok: [true, true, true] }]); await all.run(A);
  assert.equal(all.log.checks, 1); assert.deepEqual(all.log.modals, []); assert.deepEqual(all.log.started, ['Q1', 'Q2', 'Q3']);
});
