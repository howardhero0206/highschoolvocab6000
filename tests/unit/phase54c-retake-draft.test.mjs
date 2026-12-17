/* 單元測試 (原始碼抽出後代入替身執行)：結果頁／測驗紀錄的「重做同份測驗」「錯題重測」已有未完成的測驗時
   (Howard 2026-12-17 19:56 台北指示，基準 PR #36 5e4fe78)
   - 兩個入口都沿用一般開始的放棄確認 (DISCARD_DRAFT) 與開始邊界草稿槽核對 (start-guard.draftGate，正式模組)
   - 取消 → 不核對、不開始，原測驗原樣保留 (不清除、不改寫)
   - 等待期間 (對話框、題目可用性／重測資格核對) 草稿槽被另一個分頁接手、更新、換成另一份或正在其他分頁作答 → 不開始 (draftStop)
   - 沒有同意卻出現了草稿 (其他分頁剛開始) → 不開始；離開頁面或改送新的開始請求 → 舊請求不開始
   - 只有學生同意且核對通過才 begin；沒有未完成的測驗時照常直接開始 (不多問)
   行為另由 tests/e2e/phase5-4c.mjs (--only retake) 在真實瀏覽器驗收。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';
import { draftConsent, draftGate } from '../../js/quiz/start-guard.js';

const QUIZ = readFileSync(join(ROOT, 'js/views/quiz.js'), 'utf8');
const fnSrc = head => { const i = QUIZ.indexOf(head); assert.ok(i >= 0, head); let d = 0, j = QUIZ.indexOf('{', i + head.length); for (let k = j; k < QUIZ.length; k++) { if (QUIZ[k] === '{') d++; else if (QUIZ[k] === '}' && --d === 0) return QUIZ.slice(i, k + 1); } return QUIZ.slice(i); };
const SRC = ['async function askDiscard()', 'async function retake(a)', 'async function retestWrong(a)'].map(fnSrc).join('\n');
const DISCARD_DRAFT = { title: '還有一份未完成的測驗' };

/* 草稿槽替身：slot.cur＝目前槽內 (localStorage) 的草稿；elsewhere＝正在其他分頁作答 */
function harness({ draft = null, answers = [], onModal = null, onWait = null, eligibility = null, elsewhere = false } = {}) {
  const slot = { cur: draft };
  const log = { modals: [], started: null, stopped: null, checks: 0, playable: 0, toasts: [] };
  const env = {
    DISCARD_DRAFT, draftConsent, draftGate,
    slotDraft: () => slot.cur,
    qstore: { peekDraft: () => slot.cur, ownedElsewhere: () => elsewhere },
    draftStop: r => { log.stopped = r; },
    modal: async opts => { log.modals.push(opts.title); if (onModal) await onModal(opts, slot, log); const v = answers[log.modals.length - 1]; return v === undefined ? 'ok' : v; },
    playable: async (a, idxs) => { log.playable++; await null; if (onWait) onWait(slot); return idxs; },
    cloneQuestions: qs => qs.map(q => ({ ...q })),
    wrongQuestionIdx: a => a.questions.map((_, i) => i),
    retestEligibility: async qs => { log.checks++; await null; if (onWait) onWait(slot); const ok = eligibility ? eligibility(log.checks) : qs.map(() => true); return { ok, reasons: ok.map(x => (x ? null : 'policy')), blocked: { policy: ok.filter(x => !x).length }, blockedTypes: [] }; },
    blockedText: () => '', esc: s => String(s), fmtNum: n => String(n), fmtTime: () => 't', toast: m => log.toasts.push(m), CUSTOM_SIZE_MAX: 100,
    bank: { typeAllowed: () => true }, reshuffle: qs => qs, sanitizeConfig: c => c,
    begin: (qs, c, o) => { log.started = { ids: qs.map(q => q.questionId), label: o.label, retakeOf: o.retakeOf }; slot.cur = { attemptId: 'NEW', rev: (slot.cur && slot.cur.rev) || 0 }; },
  };
  const api = new Function(...Object.keys(env), `let startSeq = 0; let destroyed = false;\n${SRC}\nreturn { askDiscard, retake, retestWrong, newStart: () => ++startSeq, destroy: () => { destroyed = true; } };`)(...Object.values(env));
  return { api, log, slot };
}
const ATT = { attemptId: 'A1', submittedAt: 1, seed: 's', label: 'L', config: {}, questions: [{ questionId: 'Q1' }, { questionId: 'Q2' }, { questionId: 'Q3' }] };
const OLD = Object.freeze({ attemptId: 'D1', rev: 4, owner: null, answers: [{ value: 1 }] });
const ENTRIES = [['重做同份測驗', 'retake', /^重做：/], ['錯題重測', 'retestWrong', /^錯題重測：/]];

for (const [name, fn, label] of ENTRIES) {
  test(`${name}：沒有未完成的測驗 → 不顯示放棄詢問，照常直接開始`, async () => {
    const { api, log } = harness();
    await api[fn](ATT);
    assert.deepEqual(log.modals, []);
    assert.ok(log.started && label.test(log.started.label) && log.started.retakeOf === 'A1');
  });
  test(`${name}：已有未完成的測驗，按「取消」→ 不核對、不開始，原測驗原樣保留`, async () => {
    const { api, log, slot } = harness({ draft: OLD, answers: [null] });
    await api[fn](ATT);
    assert.deepEqual(log.modals, ['還有一份未完成的測驗']);
    assert.equal(log.started, null); assert.equal(log.stopped, null);
    assert.equal(log.checks + log.playable, 0, '取消後不做後續核對');
    assert.equal(slot.cur, OLD, '草稿槽沒有被改寫');
  });
  test(`${name}：同意放棄且草稿槽沒有變動 → 才建立新測驗`, async () => {
    const { api, log } = harness({ draft: OLD });
    await api[fn](ATT);
    assert.deepEqual(log.modals, ['還有一份未完成的測驗']);
    assert.ok(log.started && label.test(log.started.label)); assert.equal(log.stopped, null);
  });
  for (const [why, change, reason] of [
    ['另一個分頁接手並繼續作答 (revision 改變)', s => { s.cur = { ...OLD, rev: OLD.rev + 3, owner: 'tab-2' }; }, 'draft-changed'],
    ['另一個分頁換成另一份測驗', s => { s.cur = { attemptId: 'D2', rev: 1, owner: 'tab-2' }; }, 'draft-replaced'],
  ]) {
    test(`${name}：詢問期間${why} → 同意後也不開始、保留最新內容 (${reason})`, async () => {
      let latest = null;
      const { api, log, slot } = harness({ draft: OLD, onModal: (o, s) => { change(s); latest = s.cur; } });
      await api[fn](ATT);
      assert.equal(log.started, null); assert.equal(log.stopped, reason);
      assert.equal(slot.cur, latest, '槽內是另一個分頁的最新內容');
    });
  }
  test(`${name}：同意後的等待期間 (題目可用性／重測資格核對) 另一個分頁更新 → 不開始、保留最新內容`, async () => {
    let latest = null;
    const { api, log, slot } = harness({ draft: OLD, onWait: s => { s.cur = { ...OLD, rev: 9, owner: 'tab-2' }; latest = s.cur; } });
    await api[fn](ATT);
    assert.equal(log.checks + log.playable, 1, '有經過核對');
    assert.equal(log.started, null); assert.equal(log.stopped, 'draft-changed');
    assert.equal(slot.cur, latest);
  });
  test(`${name}：未完成的測驗正在其他分頁作答 → 同意後也不開始 (draft-owned-elsewhere)`, async () => {
    const { api, log } = harness({ draft: OLD, elsewhere: true });
    await api[fn](ATT);
    assert.equal(log.started, null); assert.equal(log.stopped, 'draft-owned-elsewhere');
  });
  test(`${name}：沒有未完成的測驗，但等待期間其他分頁開始了一份 → 不開始、不覆蓋 (draft-appeared)`, async () => {
    const r = harness();
    const p0 = r.api[fn](ATT);
    r.slot.cur = { attemptId: 'D9', rev: 0, owner: 'tab-2' };
    await p0;
    assert.equal(r.log.started, null); assert.equal(r.log.stopped, 'draft-appeared');
  });
  test(`${name}：詢問期間離開頁面或改送新的開始請求 → 這個請求不再核對、不開始`, async () => {
    const a = harness({ draft: OLD, onModal: () => { a.api.destroy(); } });
    await a.api[fn](ATT);
    assert.equal(a.log.started, null); assert.equal(a.log.checks + a.log.playable, 0, '對話框之後就停止');
    const b = harness({ draft: OLD, onModal: () => { b.api.newStart(); } });
    await b.api[fn](ATT);
    assert.equal(b.log.started, null); assert.equal(b.log.checks + b.log.playable, 0);
  });
  test(`${name}：同意後的核對期間離開頁面或改送新的開始請求 → 不開始`, async () => {
    for (const k of ['destroy', 'newStart']) {
      const h = harness({ draft: OLD, onWait: () => { h.api[k](); } });
      await h.api[fn](ATT);
      assert.equal(h.log.started, null, k); assert.equal(h.log.stopped, null, k);
    }
  });
  test(`${name}：先按的請求還在詢問時又按了一次 (新的開始請求) → 較早的請求即使同意也不開始`, async () => {
    const waits = [];
    const r = harness({ draft: OLD, onModal: () => new Promise(res => waits.push(res)) });
    const first = r.api[fn](ATT);
    await Promise.resolve(); await Promise.resolve();
    const second = r.api[fn](ATT);
    await Promise.resolve(); await Promise.resolve();
    assert.equal(waits.length, 2, '兩個詢問');
    waits[0]();                                       // 較早的請求先同意
    await first;
    assert.equal(r.log.started, null, '較早的請求已被新的請求取代');
    waits[1]();
    await second;
    assert.ok(r.log.started, '最新的請求同意後才開始');
  });
}

test('錯題重測：同意放棄後「部分錯題不符合重測資格」說明期間另一個分頁更新 → 按開始也不開始', async () => {
  let n = 0;
  const { api, log } = harness({
    draft: OLD, eligibility: () => [true, false, true],
    onModal: (o, s) => { n++; if (n === 2) s.cur = { ...OLD, rev: 7 }; },
  });
  await api.retestWrong(ATT);
  assert.deepEqual(log.modals, ['還有一份未完成的測驗', '部分錯題不符合重測資格']);
  assert.equal(log.checks, 2, 'F-AUD-01：確認後仍重新核對資格');
  assert.equal(log.started, null); assert.equal(log.stopped, 'draft-changed');
});

test('錯題重測：「部分錯題不符合重測資格」說明期間離開頁面或改送新的開始請求 → 不再核對、不開始', async () => {
  for (const k of ['destroy', 'newStart']) {
    let n = 0;
    const h = harness({ draft: OLD, eligibility: () => [true, false, true], onModal: () => { n++; if (n === 2) h.api[k](); } });
    await h.api.retestWrong(ATT);
    assert.equal(h.log.started, null, k); assert.equal(h.log.checks, 1, k + '：說明對話框之後就停止');
  }
});

test('原始碼：兩個入口都在開始邊界 (draftGate 到 begin 之間沒有 await) 核對，失敗就 draftStop 不開始', () => {
  for (const head of ['async function retake(a)', 'async function retestWrong(a)']) {
    const b = fnSrc(head);
    const ask = b.indexOf('const go = await askDiscard();');
    const gate = b.indexOf('const gate = draftGate(go.seen, qstore.peekDraft(), { elsewhere: d => qstore.ownedElsewhere(d) });');
    const beg = b.lastIndexOf('begin(');
    assert.ok(ask >= 0 && gate > ask && beg > gate, head);
    assert.match(b.slice(gate, beg), /if \(!gate\.ok\) \{ draftStop\(gate\.reason\); return; \}/);
    assert.doesNotMatch(b.slice(gate, beg), /await /);
  }
});
