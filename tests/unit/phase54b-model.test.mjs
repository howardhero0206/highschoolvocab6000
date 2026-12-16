/* 單元測試：Phase 5.4B 智慧選題策略模型 (js/quiz/adaptive54.js)
   - T01～T78：Phase 5.4 Design v1.0 參考測試 (tests/run_tests.cjs，sha b8ef8790…) 逐項移植到正式模型。
     T69～T73 原本以參考 simulate (示範組卷) 驗證，正式版改以唯一正式組卷器 buildQuiz 驗證 → tests/unit/phase54b-bridge.test.mjs。
   - G01～G04：正式模型與參考模型 (原樣保存，sha 4477b712…) 逐欄位等價 (只差版本字串)，含 600 組固定種子隨機輸入。
   - 正式版差異 (STRATEGY_SPEC §2)：版本、題型清單來源、hasOwnProperty、toBuildHints。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';
import { Ref, REFERENCE_SHA256, referenceSha, policy, now, legacy, sense, q, inp, exposed, sansVersion, lcg } from './helpers/p54b.mjs';

const A = await import('../../js/quiz/adaptive54.js');
const p = x => A.plan(inp(x));
const one = (extra = {}) => [q('Q', 'S0', 'cloze-choice', extra)];
const denied = (extra, why) => { const r = p({ candidates: one(extra) }); assert.equal(r.blocked[why], 1); assert.equal(r.senseOrder.length, 0); };

test('前置：參考模型原樣保存 (SHA-256)；正式政策與設計包 baseline 政策逐題型相同', () => {
  assert.equal(referenceSha(), REFERENCE_SHA256);
  const base = JSON.parse(readFileSync(join(ROOT, 'content/quiz-type-policy.json'), 'utf8')).types;
  for (const t of Object.keys(base)) { const { noteZh, ...x } = base[t]; assert.deepEqual(policy.types[t], x, t); }
  assert.deepEqual([...A.TYPES].sort(), [...Ref.TYPES].sort(), '13 種題型相同');
  assert.deepEqual(A.CONTEXT, Ref.CONTEXT);
  assert.deepEqual(A.WEIGHTS, Ref.WEIGHTS);
  assert.equal(A.VERSION, '5.4B-1');
  assert.equal(A.DESIGN_VERSION, Ref.VERSION);
});

/* ------------------------------ T01～T78 (參考測試移植) ------------------------------ */
test('T01 default legacy: no adaptive output', () => assert.equal(p({ strategy: 'legacy' }).status, 'delegate-legacy'));
test('T02 exam unchanged', () => assert.equal(p({ style: 'exam' }).status, 'delegate-legacy'));
test('T03 confirmation required', () => assert.equal(p({ confirmed: false }).status, 'confirm-required'));
test('T04 invalid entry', () => assert.equal(p({ entry: 'other' }).status, 'invalid'));
test('T05 prototype name not context', () => assert.equal(p({ entry: 'toString' }).status, 'invalid'));
test('T06 empty type list', () => assert.equal(p({ types: [] }).status, 'invalid'));
test('T07 unknown selected type', () => assert.equal(p({ types: ['other'] }).status, 'invalid'));
test('T08 invalid size', () => assert.equal(p({ size: 201 }).status, 'invalid'));
test('T09 invalid asOf', () => assert.equal(p({ asOf: NaN }).status, 'invalid'));
test('T10 invalid seed', () => assert.equal(p({ seed: '' }).status, 'invalid'));
test('T11 invalid difficulty', () => assert.equal(p({ difficulty: 'B3' }).status, 'invalid'));
test('T12 no policy', () => assert.equal(p({ policy: null }).status, 'invalid'));
test('T13 GSAT handoff blocked', () => assert.equal(p({ handoff: true, types: ['gsat-mock'] }).status, 'invalid-handoff'));
test('T14 explicit direct GSAT allowed', () => assert.equal(p({ types: ['gsat-mock'], candidates: [q('G', 'S0', 'gsat-mock')] }).status, 'strategy-ready'));
test('T15 retest delegates', () => assert.equal(p({ entry: 'retest', onlySenseIds: ['S0'] }).status, 'delegate-retest'));
test('T16 plan delegates', () => assert.equal(p({ entry: 'plan', onlySenseIds: ['S0'] }).status, 'delegate-plan'));
test('T17 weakness needs selector scope', () => assert.equal(p({ entry: 'weakness' }).status, 'missing-restricted-scope'));
test('T18 weakness empty selector', () => assert.equal(p({ entry: 'weakness', onlySenseIds: [] }).status, 'no-weakness-scope'));
test('T19 weakness no outside scope', () => assert.deepEqual(p({ entry: 'weakness', onlySenseIds: ['S2', 'S4'] }).senseOrder.sort(), ['S2', 'S4']));
test('T20 inactive sense excluded', () => assert.equal(p({ scope: [{ ...sense(0), active: false }], candidates: one() }).blocked.scope, 1));
test('T21 unselected type blocked', () => denied({ type: 'spelling' }, 'type-not-selected'));
test('T22 unverified', () => denied({ verified: false }, 'unverified'));
test('T23 missing review flag', () => denied({ reviewed: undefined }, 'unverified'));
test('T24 held', () => denied({ held: true }, 'unverified'));
test('T25 revoked', () => denied({ revoked: true }, 'unverified'));
test('T26 inactive', () => denied({ active: false }, 'unverified'));
test('T27 unavailable', () => denied({ available: false }, 'unavailable'));
test('T28 unknown origin', () => denied({ origin: 'unknown' }, 'invalid-candidate'));
test('T29 local explicit gate', () => denied({ origin: 'local' }, 'local-unverified'));
test('T30 local verified eligible', () => assert.equal(p({ candidates: one({ origin: 'local', localPermitted: true }) }).counts.candidateRows, 1));
test('T31 derived missing fingerprint', () => denied({ origin: 'derived' }, 'fingerprint'));
test('T32 derived changed fingerprint', () => denied({ origin: 'derived', fingerprint: 'x', currentFingerprint: 'y' }, 'fingerprint'));
test('T33 derived matching fingerprint', () => assert.equal(p({ candidates: one({ origin: 'derived', fingerprint: 'x', currentFingerprint: 'x' }) }).counts.candidateRows, 1));
test('T34 duplicate ID fail closed', () => assert.equal(p({ candidates: [...one(), ...one()] }).blocked['duplicate-id'], 2));
test('T35 offline absent', () => assert.equal(p({ offline: true, candidates: one({ downloaded: false }) }).blocked.offline, 1));
test('T36 online not downloaded permitted when verified available', () => assert.equal(p({ candidates: one({ downloaded: false }) }).status, 'strategy-ready'));
test('T37 speech unavailable', () => assert.equal(p({ speech: false, types: ['listening'], candidates: [q('L', 'S0', 'listening')] }).blocked['no-speech'], 1));
test('T38 speech unknown fails closed', () => assert.equal(p({ speech: undefined, types: ['listen-spell'], candidates: [q('L', 'S0', 'listen-spell')] }).blocked['no-speech'], 1));
test('T39 specific difficulty nonGSAT blocked', () => assert.equal(p({ difficulty: 'B2' }).blocked.difficulty, 30));
test('T40 GSAT exact difficulty', () => assert.equal(p({ difficulty: 'B2', types: ['gsat-mock'], candidates: [q('G', 'S0', 'gsat-mock', { difficulty: 'B1' })] }).blocked.difficulty, 1));
test('T41 GSAT B2 valid', () => assert.equal(p({ difficulty: 'B2', types: ['gsat-mock'], candidates: [q('G', 'S0', 'gsat-mock', { difficulty: 'B2' })] }).counts.candidateRows, 1));
test('T42 all 13x5 policy comparisons', () => {
  for (const t of A.TYPES) for (const e of Object.keys(A.CONTEXT)) assert.equal(A.policyAllowed(policy, t, 'new', A.CONTEXT[e]), policy.types[t][A.CONTEXT[e]], t + '/' + e);
});
test('T43 four legacy matching IDs preserve mixed+plan', () => {
  assert.equal(legacy.length, 4);
  for (const id of legacy) for (const c of ['mixed', 'plan', 'custom']) assert.ok(A.policyAllowed(policy, 'matching', id, c), id + '/' + c);
});
test('T44 unknown policy type cannot open', () => assert.equal(A.policyAllowed(policy, 'unknown', 'X', 'custom'), false));
test('T45 matching four senses all in scope', () => assert.equal(p({ types: ['matching'], candidates: [q('M', 'S0', 'matching', { senseIds: ['S0', 'S1', 'S2', 'S3'] })] }).counts.distinctSenses, 4));
test('T46 matching out of scope blocked', () => assert.equal(p({ types: ['matching'], candidates: [q('M', 'S0', 'matching', { senseIds: ['S0', 'S1', 'S2', 'S99'] })] }).blocked.scope, 1));
test('T47 matching duplicate sense blocked', () => assert.equal(p({ types: ['matching'], candidates: [q('M', 'S0', 'matching', { senseIds: ['S0', 'S1', 'S2', 'S2'] })] }).blocked.scope, 1));
test('T48 new matching blocked in mixed', () => assert.equal(p({ entry: 'mixed', types: ['matching'], candidates: [q('M', 'S0', 'matching', { senseIds: ['S0', 'S1', 'S2', 'S3'] })] }).blocked.policy, 1));
test('T49 original matching allowed mixed', () => assert.equal(p({ entry: 'mixed', types: ['matching'], candidates: [q(legacy[0], 'S0', 'matching', { senseIds: ['S0', 'S1', 'S2', 'S3'] })] }).counts.candidateRows, 1));
test('T50 custom exact types cannot silently drop', () => assert.equal(p({ types: ['cloze-choice', 'spelling'] }).status, 'reconfirm-types'));
test('T51 5:3:2 prefix', () => assert.deepEqual(p({}).prefixMix, { reinforce: 5, explore: 3, maintain: 2 }));
test('T52 sparse pool redistributes only inside scope', () => {
  const r = p({ scope: [sense(0, 'insufficient'), sense(1, 'insufficient')], candidates: [q('A', 'S0'), q('B', 'S1')] });
  assert.equal(r.prefixMix.explore, 2);
});
test('T53 single wrong is explore, not weak', () => assert.equal(A.bucket({ obs: { enough: false, state: 'weak', latest: 'wrong' } }), 'explore'));
test('T54 due alone not weakness', () => assert.equal(A.bucket({ due: true, obs: { enough: true, state: 'stable' } }), 'maintain'));
test('T55 risk group alternation', () => {
  const scope = [{ ...sense(0), signals: ['Q', 'R'], index: 90 }, { ...sense(1), signals: ['Q', 'R'], index: 85 }, { ...sense(2), signals: ['R', 'S'], index: 5 }];
  const r = p({ scope, candidates: scope.map(s => q(s.senseId, s.senseId)) });
  assert.equal(r.senseOrder[1], 'S2');
});
test('T56 prefer last wrong within available types', () => assert.equal(p({ types: ['cloze-choice', 'polysemy'], candidates: [...one(), q('P', 'S0', 'polysemy')], latestWrongType: { S0: 'polysemy' } }).preferType.S0, 'polysemy'));
test('T57 forbidden preference cannot expand type', () => assert.equal(p({ latestWrongType: { S0: 'spelling' } }).preferType.S0, 'cloze-choice'));
test('T58 type weakness guides preference', () => assert.equal(p({ types: ['cloze-choice', 'polysemy'], candidates: [...one(), q('P', 'S0', 'polysemy')], typeObservations: { polysemy: { enough: true, state: 'weak' } } }).preferType.S0, 'polysemy'));
test('T59 seed repeat deterministic', () => assert.deepEqual(p({}), p({})));
test('T60 input reversal deterministic', () => {
  const i = inp();
  assert.deepEqual(A.plan(i), A.plan({ ...i, candidates: i.candidates.slice().reverse(), scope: i.scope.slice().reverse() }));
});
test('T61 unseen variant before recently seen', () => assert.equal(p({ candidates: [q('A', 'S0'), q('B', 'S0')], exposures: [exposed('A')] }).candidateOrder['cloze-choice|S0'][0], 'B'));
test('T62 oldest seen variant first', () => assert.equal(p({ candidates: [q('A', 'S0'), q('B', 'S0')], exposures: [exposed('A', now - 500), exposed('B', now - 200)] }).candidateOrder['cloze-choice|S0'][0], 'A'));
test('T63 invalid and future exposure ignored', () => assert.equal(A.historyIndex([{ ...exposed('A'), verified: false }, exposed('B', now + 1), { ...exposed('C'), voided: true }], now).size, 0));
test('T64 unsubmitted exposure ignored', () => assert.equal(A.historyIndex([{ ...exposed('A'), submitted: false }], now).size, 0));
test('T65 authored preference only equal exposure', () => assert.equal(p({ candidates: [q('A', 'S0'), q('D', 'S0', 'cloze-choice', { origin: 'derived', fingerprint: 'f', currentFingerprint: 'f' })] }).candidateOrder['cloze-choice|S0'][0], 'A'));
test('T66 unseen derived before seen authored', () => assert.equal(p({ candidates: [q('A', 'S0'), q('D', 'S0', 'cloze-choice', { origin: 'derived', fingerprint: 'f', currentFingerprint: 'f' })], exposures: [exposed('A')] }).candidateOrder['cloze-choice|S0'][0], 'D'));
test('T67 74 synthetic previously shadowed variants reachable', () => {
  const scope = Array.from({ length: 74 }, (_, i) => sense(i));
  const candidates = scope.flatMap(s => [q('first-' + s.senseId, s.senseId), q('second-' + s.senseId, s.senseId)]);
  const r = p({ scope, candidates, exposures: scope.map(s => exposed('first-' + s.senseId)) });
  assert.equal(Object.keys(r.candidateOrder).length, 74);
  for (const s of scope) assert.equal(r.candidateOrder['cloze-choice|' + s.senseId][0], 'second-' + s.senseId);
});
test('T68 rotation falls back with one candidate', () => assert.equal(p({ candidates: one(), exposures: [exposed('Q')] }).candidateOrder['cloze-choice|S0'][0], 'Q'));
/* T69～T73：正式組卷器 buildQuiz 驗證 (tests/unit/phase54b-bridge.test.mjs) */
test('T74 no mutation', () => {
  const i = inp(), before = JSON.stringify(i);
  A.plan(i); A.toBuildHints(A.plan(i));
  assert.equal(JSON.stringify(i), before);
});
test('T75 changed preview not equal', () => assert.equal(A.samePreview(p({}), p({ candidates: one() })), false));
test('T76 no silent fallback if zero candidates', () => assert.equal(p({ entry: 'mixed', candidates: [] }).status, 'no-eligible'));
test('T77 standalone rotation can be used without adaptive strategy', () => assert.deepEqual(A.rotatePool([q('A', 'S0'), q('B', 'S0')], A.historyIndex([exposed('A')], now), 's'), ['B', 'A']));
test('T78 standalone rotation leaves verified input unchanged', () => {
  const pool = [q('A', 'S0'), q('B', 'S0')], before = JSON.stringify(pool);
  A.rotatePool(pool, new Map(), 's');
  assert.equal(JSON.stringify(pool), before);
});

/* ------------------------------ G01～G04：與參考模型逐欄位等價 ------------------------------ */
const REF_CASES = [
  {}, { strategy: 'legacy' }, { style: 'exam' }, { confirmed: false }, { entry: 'other' }, { entry: 'toString' }, { types: [] }, { types: ['other'] }, { size: 201 }, { size: 0 }, { size: 1.5 },
  { asOf: NaN }, { seed: '' }, { difficulty: 'B3' }, { policy: null }, { handoff: true, types: ['gsat-mock'] }, { types: ['gsat-mock'], candidates: [q('G', 'S0', 'gsat-mock')] },
  { entry: 'retest', onlySenseIds: ['S0'] }, { entry: 'plan', onlySenseIds: ['S0'] }, { entry: 'weakness' }, { entry: 'weakness', onlySenseIds: [] }, { entry: 'weakness', onlySenseIds: ['S2', 'S4'] },
  { entry: 'mixed' }, { entry: 'mixed', candidates: [] }, { types: ['cloze-choice', 'spelling'] }, { difficulty: 'B2' }, { offline: true, candidates: one({ downloaded: false }) },
  { speech: false, types: ['listening'], candidates: [q('L', 'S0', 'listening')] }, { types: ['matching'], candidates: [q('M', 'S0', 'matching', { senseIds: ['S0', 'S1', 'S2', 'S3'] })] },
  { entry: 'mixed', types: ['matching'], candidates: [q(legacy[0], 'S0', 'matching', { senseIds: ['S0', 'S1', 'S2', 'S3'] })] },
  { types: ['cloze-choice', 'polysemy'], candidates: [...one(), q('P', 'S0', 'polysemy')], latestWrongType: { S0: 'polysemy' }, typeObservations: { polysemy: { enough: true, state: 'weak' } } },
  { candidates: [q('A', 'S0'), q('B', 'S0')], exposures: [exposed('A', now - 500), exposed('B', now - 200)] },
];
/* 參考模型以原型鍵當入口時 context 會是函式 (JSON 輸出時消失)；正式版回傳 null (正式版差異 FD-3)，比較前正規化 */
const refOut = x => { const o = Ref.plan(x); if (typeof o.context === 'function') o.context = null; return sansVersion(o); };
test('G01 參考測試全部輸入：正式模型輸出與參考模型逐欄位相同 (只差版本字串)', () => {
  for (const x of REF_CASES) assert.deepEqual(sansVersion(A.plan(inp(x))), refOut(inp(x)), JSON.stringify(x).slice(0, 120));
  assert.equal(A.plan(inp({ entry: 'toString' })).context, null);
  assert.equal(typeof Ref.plan(inp({ entry: 'toString' })).context, 'function', '參考模型的原型鍵行為 (正式版已排除)');
});

/* 隨機輸入產生器 (固定種子；含不合法旗標、重複題號、跨範圍配對、未來／作廢曝露、各入口與策略) */
const STATES = ['weak', 'insufficient', 'stable', 'building'];
const SIGS = [[], ['Q'], ['R'], ['S'], ['Q', 'R'], ['R', 'S'], ['Q', 'S'], ['Q', 'R', 'S']];
function randomInput(seed) {
  const r = lcg(seed);
  const pick = a => a[Math.floor(r() * a.length)];
  const n = 1 + Math.floor(r() * 40);
  const scope = Array.from({ length: n }, (_, i) => {
    const st = pick(STATES), enough = st !== 'insufficient' && r() < 0.9;
    return { senseId: 'S' + i, entryId: 'E' + Math.floor(i / 2), active: r() < 0.93, ceecLevel: 1 + (i % 6),
      obs: { state: st, enough, latest: pick(['wrong', 'correct', null]) }, signals: pick(SIGS), index: r() < 0.7 ? Math.floor(r() * 101) : null, due: r() < 0.3 };
  });
  const types = [...new Set(Array.from({ length: 1 + Math.floor(r() * 4) }, () => pick(A.TYPES)))];
  const candidates = [];
  for (let k = 0; k < n * 2; k++) {
    const t = r() < 0.85 ? pick(types) : pick(A.TYPES);
    const sid = 'S' + Math.floor(r() * (n + 2));
    const id = (r() < 0.04 && candidates.length) ? pick(candidates).id : 'Q' + k;
    const origin = pick(['authored', 'authored', 'derived', 'local', 'other']);
    const c = { id, senseId: sid, type: t, origin, verified: r() < 0.95, reviewed: r() < 0.97 ? true : undefined, active: r() < 0.97, held: r() < 0.03, revoked: r() < 0.03, available: r() < 0.96, downloaded: r() < 0.8 };
    if (origin === 'derived') { c.fingerprint = r() < 0.9 ? 'f' + k : null; c.currentFingerprint = r() < 0.9 ? c.fingerprint : 'x'; }
    if (origin === 'local') c.localPermitted = r() < 0.7;
    if (t === 'matching') c.senseIds = Array.from({ length: r() < 0.9 ? 4 : 3 }, () => 'S' + Math.floor(r() * (n + 1)));
    if (t === 'gsat-mock') c.difficulty = pick(['B1', 'B2', 'C1', null]);
    if (t === 'matching' && r() < 0.3) c.id = pick(legacy);
    candidates.push(c);
  }
  const exposures = Array.from({ length: Math.floor(r() * n * 3) }, () => ({ id: pick(candidates).id, at: now - Math.floor(r() * 1e6) + (r() < 0.05 ? 2e6 : 0), verified: r() < 0.95, submitted: r() < 0.95, voided: r() < 0.05 }));
  const latestWrongType = {}, typeObservations = {}, seenSenseTypes = {};
  scope.forEach(s => { if (r() < 0.4) latestWrongType[s.senseId] = pick(A.TYPES); if (r() < 0.4) seenSenseTypes[s.senseId] = [pick(A.TYPES)]; });
  A.TYPES.forEach(t => { if (r() < 0.5) typeObservations[t] = { enough: r() < 0.6, state: pick(STATES) }; });
  const entry = pick(['custom', 'custom', 'mixed', 'mixed', 'weakness', 'weakness', 'retest', 'plan']);
  const out = { entry, types, policy, confirmed: r() < 0.97, style: r() < 0.93 ? 'practice' : 'exam', strategy: r() < 0.93 ? 'adaptive' : 'legacy', scope, candidates, asOf: now,
    seed: 'fz-' + seed, size: 1 + Math.floor(r() * 60), exposures, difficulty: r() < 0.85 ? 'mixed' : pick(['B1', 'B2', 'C1']), speech: r() < 0.8, offline: r() < 0.2,
    latestWrongType, typeObservations, seenSenseTypes, handoff: r() < 0.1 };
  if (['weakness', 'retest', 'plan'].includes(entry) && r() < 0.9) out.onlySenseIds = scope.filter(() => r() < 0.5).map(s => s.senseId);
  return out;
}
test('G02 600 組固定種子隨機輸入：正式模型與參考模型逐欄位相同；狀態涵蓋全部分支', () => {
  const statuses = new Map();
  for (let s = 1; s <= 600; s++) {
    const x = randomInput(s);
    const a = A.plan(x);
    assert.deepEqual(sansVersion(a), refOut(x), 'seed ' + s);
    statuses.set(a.status, (statuses.get(a.status) || 0) + 1);
  }
  for (const st of ['strategy-ready', 'reconfirm-types', 'delegate-legacy', 'delegate-retest', 'delegate-plan', 'confirm-required', 'missing-restricted-scope', 'invalid-handoff'])
    assert.ok(statuses.get(st) > 0, '隨機輸入應涵蓋 ' + st + ' ' + JSON.stringify(Object.fromEntries(statuses)));
  assert.ok(statuses.get('strategy-ready') >= 150, JSON.stringify(Object.fromEntries(statuses)));
});
test('G03 輔助函式與參考相同：reason、historyIndex、rotatePool、bucket、policyAllowed', () => {
  for (let s = 1; s <= 200; s++) {
    const x = randomInput(1000 + s);
    const scope = new Map(x.scope.filter(d => d.active).map(d => [d.senseId, d]));
    for (const c of x.candidates) assert.equal(A.reason(c, x, scope), Ref.reason(c, x, scope));
    assert.deepEqual([...A.historyIndex(x.exposures, now)], [...Ref.historyIndex(x.exposures, now)]);
    const latest = A.historyIndex(x.exposures, now);
    assert.deepEqual(A.rotatePool(x.candidates, latest, x.seed), Ref.rotatePool(x.candidates, latest, x.seed));
    for (const d of x.scope) assert.equal(A.bucket(d), Ref.bucket(d));
    for (const t of A.TYPES) for (const c of ['custom', 'mixed', 'plan']) for (const id of ['new', ...legacy]) assert.equal(A.policyAllowed(policy, t, id, c), Ref.policyAllowed(policy, t, id, c));
  }
});
test('G04 正式版差異：版本字串、輸入順序無關、原型鍵不視為字義／題型 (hasOwnProperty)', () => {
  const r = p({});
  assert.equal(r.version, '5.4B-1');
  assert.equal(Ref.plan(inp()).version, '5.4-design-1.0');
  const base = { types: ['cloze-choice', 'polysemy'], candidates: [...one(), q('P', 'S0', 'polysemy')], seenSenseTypes: { S0: ['polysemy'] } };
  assert.equal(p(base).preferType.S0, 'cloze-choice', '尚未曝露的題型 +1');
  const x = p({ ...base, latestWrongType: Object.create({ S0: 'polysemy' }) });
  assert.equal(x.preferType.S0, 'cloze-choice', '繼承來的鍵不算 (正式版差異 FD-3)');
  assert.equal(Ref.plan(inp({ ...base, latestWrongType: Object.create({ S0: 'polysemy' }) })).preferType.S0, 'polysemy', '參考模型會讀到繼承鍵');
  assert.equal(A.policyAllowed({ types: Object.create({ spelling: { custom: true } }) }, 'spelling', 'X', 'custom'), false);
});

/* ------------------------------ 正式組卷提示 (toBuildHints) ------------------------------ */
test('H01 toBuildHints：只有 strategy-ready 才有；Map 形式；配對與學測模擬特殊池不帶候選順序', () => {
  assert.equal(A.toBuildHints(p({ strategy: 'legacy' })), null);
  assert.equal(A.toBuildHints(p({ types: ['cloze-choice', 'spelling'] })), null);
  assert.equal(A.toBuildHints(null), null);
  const r = p({ types: ['cloze-choice', 'matching', 'gsat-mock'], candidates: [...inp().candidates, q('M', 'S0', 'matching', { senseIds: ['S0', 'S1', 'S2', 'S3'] }), q('G', 'S5', 'gsat-mock')] });
  assert.equal(r.status, 'strategy-ready');
  assert.ok(r.candidateOrder.matching && r.candidateOrder['gsat-mock|S5'], '模型本身保留特殊池順序 (說明用)');
  const h = A.toBuildHints(r);
  assert.deepEqual(h.senseOrder, r.senseOrder);
  assert.ok(h.preferType instanceof Map && h.candidateOrder instanceof Map);
  assert.deepEqual(Object.fromEntries(h.preferType), r.preferType);
  assert.ok(!h.candidateOrder.has('matching') && !h.candidateOrder.has('gsat-mock|S5'));
  assert.equal(h.candidateOrder.size, 30);
  assert.equal(h.onlyOrdered, false);
  assert.equal(A.toBuildHints(p({ entry: 'weakness', onlySenseIds: ['S2', 'S4'] })).onlyOrdered, true);
  h.senseOrder.push('X'); h.candidateOrder.get('cloze-choice|S0').push('Y');
  assert.ok(!r.senseOrder.includes('X') && !r.candidateOrder['cloze-choice|S0'].includes('Y'), '提示是複本');
});
test('H02 preferType 不含配對與學測模擬；6:3:1 只在已有合法候選的題型內 (不擴大題型)', () => {
  const r = p({ types: ['cloze-choice', 'matching', 'gsat-mock'], candidates: [q('C', 'S0'), q('M', 'S0', 'matching', { senseIds: ['S0', 'S1', 'S2', 'S3'] }), q('G', 'S0', 'gsat-mock')], latestWrongType: { S0: 'gsat-mock' } });
  assert.equal(r.preferType.S0, 'cloze-choice');
  assert.equal(r.preferType.S1, undefined, '只有配對候選的字義沒有偏好題型');
});
