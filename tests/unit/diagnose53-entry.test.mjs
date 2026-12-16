/* 單元測試：Phase 5.3B 五種練習入口的授權預覽 (實際題庫索引、既有 builder／availability 閘門)
   Design v2.0 參考測試 T37～T49、T58 的正式版：不用參考模型的 eligible，而以正式索引及既有閘門驗證；
   另加 13 題型×5 入口矩陣、D-2 結果頁重測走 mixed、D-3 指定題型需確認、D-4 弱點／計畫情境、離線未下載。
   題數一律由題庫索引及題型政策動態計算，不寫死。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

installDiskFetch();
const D = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const AV = await import('../../js/quiz/availability.js');
const { QUIZ_TYPES } = await import('../../js/quiz/types.js');
const EN = await import('../../js/analytics/entry53.js');
await D.loadData();
const data = D.getData();
await bank.loadBase();
const TYPES = QUIZ_TYPES.map(t => t.key);
const scope = data.entries.flatMap(e => e.senses.map(s => ({ s, e })));
const allIds = scope.map(x => x.s.senseId);
const policy = JSON.parse(readFileSync(join(ROOT, 'content/quiz-type-policy.json'), 'utf8'));
const index = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const LEGACY = new Set(policy.types.matching.allContextsQuestionIds);
const pol = (t, ctx) => policy.types[t] && policy.types[t][ctx] === true;
const fpCount = code => Object.keys(index.fingerprints).filter(id => new RegExp(`-${code}D\\d+$`).test(id)).length;

test('T43 離線且題庫檔未下載：不開始 (只回報需要下載)', async () => {
  const r = await EN.previewEntry({ entry: 'custom', scope, types: ['spelling'], opts: { offline: true } });
  assert.equal(r.status, 'offline-not-downloaded');
  assert.deepEqual(r.needsDownload, ['spelling']);
  const on = await EN.previewEntry({ entry: 'custom', scope, types: ['spelling'] });
  assert.equal(on.status, 'confirm-required', '連線時可預覽，實際開始時由既有流程下載');
});

await bank.loadTypes(TYPES, [1, 2, 3, 4, 5, 6]);

test('正式題型政策與題庫索引一致 (5.3B 不修改政策)', () => {
  const live = bank.typePolicy();
  TYPES.forEach(t => ['custom', 'mixed', 'plan'].forEach(c => assert.equal(!!live[t][c], pol(t, c), `${t}/${c}`)));
  assert.deepEqual([...bank.legacyAllContexts('matching')].sort(), [...LEGACY].sort());
});

test('13 題型×5 入口矩陣：custom 依題型政策；weakness／mixed／retest 為 mixed 政策；plan 為 plan 政策；配對只有原 4 題跨情境', async () => {
  const out = {};
  for (const entry of ['custom', 'weakness', 'mixed', 'retest', 'plan']) {
    const r = await EN.previewEntry({ entry, scope, types: TYPES, senseIds: entry === 'custom' || entry === 'mixed' ? null : allIds });
    out[entry] = r;
    const ctx = EN.ENTRY_CONTEXT[entry];
    for (const x of r.types) {
      if (x.type === 'matching' && ctx !== 'custom') {
        assert.equal(x.allowed, true);
        assert.equal(x.questions, B.contextQuestions(B.availability(scope, { speech: true }), 'matching', ctx), '只計原 4 題');
        assert.ok(x.questions <= LEGACY.size);
        continue;
      }
      assert.equal(x.allowed, pol(x.type, ctx), `${entry}/${x.type}`);
      if (!x.allowed) assert.equal(x.questions, 0);
    }
  }
  /* 新 Derived 題型 (含 182 題聽力) 只在指定題型練習 */
  for (const t of ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'listening', 'listen-spell', 'pos-choice']) {
    assert.ok(out.custom.types.find(x => x.type === t).questions > 0, t);
    for (const e of ['weakness', 'mixed', 'retest', 'plan']) assert.equal(out[e].types.find(x => x.type === t).questions, 0, `${e}/${t}`);
  }
  /* Derived 題數＝索引指紋 (授權) 數；Authored 題型維持可出 */
  assert.equal(out.custom.types.find(x => x.type === 'word-choice').questions, fpCount('WC'));
  assert.equal(out.custom.types.find(x => x.type === 'listening').questions + out.custom.types.find(x => x.type === 'listen-spell').questions, fpCount('LI') + fpCount('LS'));
});

test('T37 Derived 新題型：自選允許，其他四入口禁止', async () => {
  const sid = allIds.find(s => bank.hasAuto(s, 'word-choice'));
  const c = await EN.previewEntry({ entry: 'custom', scope, types: ['word-choice'] });
  assert.ok(c.count > 0);
  for (const e of ['weakness', 'mixed', 'retest', 'plan']) {
    const r = await EN.previewEntry({ entry: e, scope, senseIds: [sid] });
    assert.equal(r.types.find(x => x.type === 'word-choice').allowed, false, e);
  }
});

test('T38 未授權 (索引沒有指紋) 的 Derived 題即使自選也不能作答', async () => {
  const sid = allIds.find(s => bank.hasAuto(s, 'word-choice'));
  const fake = { type: 'word-choice', questionId: `Q-${sid}-WCD99`, senseId: sid, ruleId: 'R-word-choice', source: 'lexicon-auto', origin: 'derived', options: ['a', 'b', 'c', 'd'], correctIndex: 0, questionText: 'x', correctAnswer: 'a' };
  const av = await AV.availabilityOf([fake]);
  assert.equal(av.ok[0], false); assert.equal(av.reasons[0], 'revoked');
});

test('T39 未核准的 Authored 題不能使用', () => {
  assert.equal(bank.usable({ questionType: 'cloze-choice', source: 'curated', reviewStatus: 'pending' }), false);
  assert.equal(bank.usable({ questionType: 'gsat-mock', source: 'curated', reviewStatus: 'rejected' }), false);
});

test('T40 原 4 題配對例外只對固定 ID 有效', () => {
  for (const id of LEGACY) for (const c of ['mixed', 'plan']) assert.equal(bank.questionAllowed('matching', id, c), true, id);
  const others = Object.keys(index.matching).filter(id => !LEGACY.has(id));
  assert.ok(others.length > 0);
  others.forEach(id => { assert.equal(bank.questionAllowed('matching', id, 'mixed'), false); assert.equal(bank.questionAllowed('matching', id, 'plan'), false); assert.equal(bank.questionAllowed('matching', id, 'custom'), true); });
});

async function snapshotOf(type, pick) {
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: [type], typesAuto: false, size: 'custom', customSize: 40 });
  const avail = B.availability(scope, { speech: true, levels: [1, 2, 3, 4, 5, 6] });
  const qs = B.buildQuiz({ data, cfg, scope, avail, seed: 'p53b-' + type }).questions;
  return pick ? qs.find(pick) : qs[0];
}

test('T41 原配對例外仍不得繞過撤銷 (指紋不符即停止使用)', async () => {
  const id = [...LEGACY][0];
  const sids = index.matching[id];
  const sc = scope.filter(x => sids.includes(x.s.senseId));
  const avail = B.availability(sc, { speech: true });
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed', size: 'custom', customSize: 10 });
  const q = B.buildQuiz({ data, cfg, scope: sc, avail, seed: 'p53b-legacy' }).questions.find(x => x.type === 'matching' && x.questionId === id);
  assert.ok(q, '原 4 題可在混合情境組出');
  const okR = await EN.previewEntry({ entry: 'retest', questions: [q] });
  assert.equal(okR.count, 1);
  const bad = JSON.parse(JSON.stringify(q)); bad.pairs[0].meaning = bad.pairs[0].meaning + '(改)'; delete bad.fp;
  const r = await EN.previewEntry({ entry: 'retest', questions: [bad] });
  assert.equal(r.count, 0); assert.equal(r.status, 'no-eligible-questions');
});

test('T42 聽力：自選需語音可用；其他入口禁止', async () => {
  const noSp = await EN.previewEntry({ entry: 'custom', scope, types: ['listen-spell'], opts: { speech: false } });
  assert.equal(noSp.count, 0); assert.equal(noSp.types[0].reason, 'no-speech');
  const sp = await EN.previewEntry({ entry: 'custom', scope, types: ['listen-spell'] });
  assert.ok(sp.count > 0);
  const wk = await EN.previewEntry({ entry: 'weakness', scope, senseIds: allIds });
  assert.equal(wk.types.find(x => x.type === 'listen-spell').allowed, false);
  const q = await snapshotOf('listening');
  const rt = await EN.previewEntry({ entry: 'retest', questions: [q] });
  assert.equal(rt.count, 0); assert.equal(rt.blocked.policy, 1, '結果頁重測走 mixed 政策 (D-2)，聽力題不能重測');
});

test('T44 內容變更 (changed)／已撤銷或暫不出題 (revoked)／無法核驗 (unverified) 均拒絕', async () => {
  const q = await snapshotOf('spelling');
  const changed = { ...JSON.parse(JSON.stringify(q)), correctAnswer: q.correctAnswer + 'x' }; delete changed.fp;
  const av = await AV.availabilityOf([q, changed]);
  assert.deepEqual([av.ok[0], av.ok[1], av.reasons[1]], [true, false, 'changed']);
  assert.equal(AV.fpReason({ questionId: 'Q-CEEC108-L1-0001-S001-SPD77' }, 'abc'), 'revoked');
  assert.equal(AV.fpReason({ questionId: q.questionId }, null, undefined), 'unverified');
});

test('T45 (D-3) 指定題型：未選題型不預覽；預覽需確認；確認後只交給既有 builder，不自行組卷', async () => {
  assert.equal((await EN.previewEntry({ entry: 'custom', scope })).status, 'select-type');
  const p = await EN.previewEntry({ entry: 'custom', scope, types: ['word-choice'] });
  assert.equal(p.status, 'confirm-required'); assert.ok(p.count > 0);
  assert.ok(Array.isArray(p.types) && p.types[0].type === 'word-choice', '顯示題型與可用題數');
  const c = await EN.previewEntry({ entry: 'custom', scope, types: ['word-choice'], confirmed: true });
  assert.equal(c.status, 'ready-for-existing-builder');
  assert.ok(!('questions' in c), '不回傳組好的題目');
});

test('T46 弱點測驗沒有證據：不改走自選', async () => {
  const r = await EN.previewEntry({ entry: 'weakness', scope, senseIds: [] });
  assert.equal(r.status, 'insufficient-evidence'); assert.equal(r.context, 'mixed');
});

test('T47 弱點有證據但字義只有自選題型可用：不降級為自選', async () => {
  let sid = null;
  for (const s of allIds) {
    if (!bank.hasAuto(s, 'word-choice')) continue;
    const sc = scope.filter(x => x.s.senseId === s);
    if (B.typesFor({ mode: 'weakness', types: [] }, B.availability(sc, { speech: true })).length === 0) { sid = s; break; }
  }
  assert.ok(sid, '找到只有自選題型可用的字義');
  const r = await EN.previewEntry({ entry: 'weakness', scope, senseIds: [sid] });
  assert.equal(r.status, 'no-eligible-questions'); assert.equal(r.context, 'mixed'); assert.equal(r.count, 0);
  assert.ok((await EN.previewEntry({ entry: 'custom', scope: scope.filter(x => x.s.senseId === sid), types: ['word-choice'] })).count > 0, '自選仍可 (由學生自己選)');
});

test('T48 (D-2) 錯題重測只取錯題與 mixed 政策交集 (結果頁重測同規則)', async () => {
  const d = await snapshotOf('word-choice');
  const a = await snapshotOf('cloze-choice');
  const r = await EN.previewEntry({ entry: 'retest', questions: [d, a] });
  assert.equal(r.count, 1); assert.deepEqual(r.questionIds, [a.questionId]); assert.equal(r.blocked.policy, 1);
  assert.equal((await EN.previewEntry({ entry: 'retest', questions: [] })).status, 'no-errors');
});

test('T49 (D-4) 學習計畫保留 plan 政策', async () => {
  const r = await EN.previewEntry({ entry: 'plan', scope, senseIds: allIds });
  assert.equal(r.context, 'plan');
  r.usable.forEach(t => assert.ok(pol(t, 'plan') || t === 'matching', t));
  assert.ok(!r.usable.includes('word-choice'));
});

test('T58 未定義入口或題型拒絕', async () => {
  assert.equal((await EN.previewEntry({ entry: 'other', scope })).status, 'invalid-entry');
  assert.equal((await EN.previewEntry({ entry: 'custom', scope, types: ['unknown'] })).status, 'invalid-type');
});
