/* 單元測試：Phase 5.4A Final Hardening F54A-01 — 延遲解碼候選的題號衝突防護 (I13、T-A14；X08、X14)
   同一題號、不同內容的已載入候選，不得因解碼順序而被暫時放行：
     LL    ：同一分檔兩列引用式 (LazyQ) 候選，題號相同、選項不同 (lazy／lazy，同組)
     FF    ：完整保存 (FullQ) 候選放在另一題型分檔，題號與英翻中的候選相同、內容不同 (lazy／lazy，不同候選組)
     EL    ：Authored (載入即完整) 例句選擇候選的題號＝另一字義的引用式英翻中候選 (eager／lazy，不同字義、不同候選組)
     EF    ：Authored 候選的題號＝中翻英完整保存候選 (eager／lazy，不同候選組)
     SAME* ：內容完全相同的重複載入 (lazy／lazy、FullQ、eager) → 不得誤判為衝突
   每個解碼順序各用一份新的題庫模組 (同一行程內以不同網址載入 bank.js)，題庫只在測試行程內 (正式 data/quiz 不變)。
   字義由 L1 lex.json 及題庫檔動態挑選，不寫死題號。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';

const read = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const idx = read('data/quiz/index.json');
const lex = read('data/quiz/L1/lex.json');
const mc = read('data/quiz/L1/meaning-choice.json');
const wc = read('data/quiz/L1/word-choice.json');
const cc = read('data/quiz/L1/cloze-choice.json');
const mcSid = new Set(mc.rows.map(r => r.full && r.full.senseId));
const wcSid = new Set(wc.rows.map(r => r.full && r.full.senseId));
const ccBy = new Map(); cc.questions.forEach(q => { if (!ccBy.has(q.senseId)) ccBy.set(q.senseId, q); });
// 引用式候選用 lex 內的字義 (索引)；只挑沒有英翻中題的字義，避免與正式題號重疊
const free = lex.senses.map((s, i) => [i, s[0]]).filter(([, sid]) => !mcSid.has(sid));
const [[iLL], [iSAME], [iEL]] = free;
const others = free.map(([i]) => i);
const dist = (self, k) => others.filter(i => i !== self).slice(k, k + 3);
const lazyRow = (i, k) => [i, ...dist(i, k), '0123'];
const sidOf = i => lex.senses[i][0];
const mcId = sid => `Q-${sid}-MCD01`;
const ID = { LL: mcId(sidOf(iLL)), SAMELL: mcId(sidOf(iSAME)), EL: mcId(sidOf(iEL)) };
// FF：L1 同時有英翻中、中翻英的字義 (完整保存題)；EF：另一個這樣的字義
const twoType = mc.rows.map(r => r.full).filter(q => q && wcSid.has(q.senseId) && ccBy.has(q.senseId));
const [FFq, EFs] = twoType;
const EFwc = wc.rows.map(r => r.full).find(q => q.senseId === EFs.senseId);
ID.FF = FFq.questionId; ID.EF = EFwc.questionId;
// EL 的 Authored 候選放在另一個有例句選擇題的字義 (與 EL 字義不同)
const ELhost = [...ccBy.values()].find(q => q.senseId !== sidOf(iEL) && q.senseId !== FFq.senseId && q.senseId !== EFs.senseId);
const SAMEcc = [...ccBy.values()].find(q => ![ELhost.senseId, FFq.senseId, EFs.senseId].includes(q.senseId));
const FX = {
  FF: { ...FFq, questionText: FFq.questionText + ' (fixture: same id, different content)' },
  EL: { ...ELhost, questionId: ID.EL, questionText: 'Eager fixture _____ with a duplicated id.', dedupeGroup: ELhost.dedupeGroup + '-FXEL' },
  EF: { ...ccBy.get(EFs.senseId), questionId: ID.EF, questionText: 'Eager fixture _____ duplicating a word-choice id.', dedupeGroup: ccBy.get(EFs.senseId).dedupeGroup + '-FXEF' },
};
ID.SAMEFULL = mc.rows[mc.rows.length - 1].full.questionId; ID.SAMECC = SAMEcc.questionId;
const fxMC = { ...mc, rows: [...mc.rows, lazyRow(iLL, 0), lazyRow(iLL, 1), lazyRow(iSAME, 0), lazyRow(iSAME, 0), lazyRow(iEL, 0), { ...mc.rows[mc.rows.length - 1] }] };
fxMC.count = fxMC.rows.length;
const fxWC = { ...wc, rows: [...wc.rows, { full: FX.FF }] }; fxWC.count = fxWC.rows.length;
const ccQs = [];
for (const q of cc.questions) { ccQs.push(q); if (q === ELhost) ccQs.push(FX.EL); if (q === ccBy.get(EFs.senseId)) ccQs.push(FX.EF); if (q === SAMEcc) ccQs.push({ ...q }); }
const fxCC = { ...cc, questions: ccQs, count: ccQs.length };
const tmp = mkdtempSync(join(tmpdir(), 'v6k-p54a-ids-'));
const write = (n, o) => { writeFileSync(join(tmp, n), JSON.stringify(o)); return join(tmp, n); };
installDiskFetch(ROOT, { 'data/quiz/L1/meaning-choice.json': write('mc.json', fxMC), 'data/quiz/L1/word-choice.json': write('wc.json', fxWC), 'data/quiz/L1/cloze-choice.json': write('cc.json', fxCC) });

const D = await import('../../js/data.js');
await D.loadData();
const data = D.getData();
(await import('../../js/datafetch.js')).setDataManifest(null);   // 暫存題庫雜湊與正式 manifest 不同 (只在測試行程內)
const TYPES = ['meaning-choice', 'word-choice', 'cloze-choice'];
let inst = 0;
async function freshBank() {
  const bank = await import('../../js/quiz/bank.js?f54a01=' + (++inst));
  await bank.loadBase();
  await bank.loadTypes(TYPES, [1]);
  return bank;
}
const CONFLICT = ['LL', 'FF', 'EL', 'EF'];
const SAME = ['SAMELL', 'SAMEFULL', 'SAMECC'];
// 每個衝突題號的兩個候選位置 [題型, 字義]
const SIDES = {
  LL: [['meaning-choice', sidOf(iLL)], ['meaning-choice', sidOf(iLL)]],
  FF: [['meaning-choice', FFq.senseId], ['word-choice', FFq.senseId]],
  EL: [['cloze-choice', ELhost.senseId], ['meaning-choice', sidOf(iEL)]],
  EF: [['cloze-choice', EFs.senseId], ['word-choice', EFs.senseId]],
};
const conflictIds = bank => new Set(bank.questionIdConflicts().map(c => c.questionId));

test('前置：fixture 字義與題號由題庫動態挑選', () => {
  assert.ok(free.length >= 6 && FFq && EFwc && ELhost && SAMEcc);
  assert.equal(new Set(Object.values(ID)).size, Object.keys(ID).length, '每個情境用不同題號');
});

test('F54A-01：載入後 (尚未解碼任何候選) 就知道全部衝突，內容相同的重複載入不算衝突', async () => {
  const bank = await freshBank();
  const ids = conflictIds(bank);
  for (const k of CONFLICT) assert.ok(ids.has(ID[k]), k + ' ' + ID[k] + ' 載入後應已記錄衝突');
  for (const k of SAME) assert.ok(!ids.has(ID[k]), k + ' 內容相同不得誤判');
  for (const k of CONFLICT) assert.equal(bank.questionById(ID[k]), null, k + ' 衝突題號反查回傳 null');
  for (const k of SAME) assert.equal(bank.questionById(ID[k]).questionId, ID[k], k);
});

for (const k of CONFLICT) {
  for (const first of [0, 1]) {
    test(`F54A-01 ${k}：先取用第 ${first + 1} 個候選 → 不可用、題號反查 null、已記錄衝突 (不受解碼順序影響)`, async () => {
      const bank = await freshBank();
      const [type, sid] = SIDES[k][first];
      const cands = bank.autoCandidates(type, sid).filter(q => q.questionId === ID[k]);
      assert.ok(cands.length >= 1, '候選存在');
      cands.forEach(q => assert.equal(bank.usable(q), false, `${k} ${type} ${sid} 不可用`));
      assert.equal(bank.questionById(ID[k]), null);
      assert.ok(conflictIds(bank).has(ID[k]));
      // 另一側也不可用
      const [t2, s2] = SIDES[k][1 - first];
      bank.autoCandidates(t2, s2).filter(q => q.questionId === ID[k]).forEach(q => assert.equal(bank.usable(q), false));
    });
  }
  test(`F54A-01 ${k}：先以題號反查 → null`, async () => {
    const bank = await freshBank();
    assert.equal(bank.questionById(ID[k]), null);
    SIDES[k].forEach(([t, s]) => bank.autoCandidates(t, s).filter(q => q.questionId === ID[k]).forEach(q => assert.equal(bank.usable(q), false)));
  });
}

test('F54A-01：內容相同的重複載入可用 (不誤判)，同字義其他合法候選照常可用', async () => {
  const bank = await freshBank();
  const ll = bank.autoCandidates('meaning-choice', sidOf(iSAME));
  assert.equal(ll.length, 2); ll.forEach(q => assert.equal(bank.usable(q), true));
  const sc = bank.autoCandidates('cloze-choice', SAMEcc.senseId).filter(q => q.questionId === ID.SAMECC);
  assert.equal(sc.length, 2); sc.forEach(q => assert.equal(bank.usable(q), true));
  const host = bank.autoCandidates('cloze-choice', ELhost.senseId).filter(q => q.questionId === ELhost.questionId);
  assert.equal(host.length, 1); assert.equal(bank.usable(host[0]), true, 'EL 所在字義的原題不受影響');
});

test('F54A-01：保留延遲解碼 — 載入時只解碼題號重複的候選，其他引用式／完整保存候選維持未解碼', async () => {
  const bank = await freshBank();
  const s = bank.candidateStats('meaning-choice');
  const dupStubs = 2 + 2 + 1 + 1 + 2;     // LL 2、SAMELL 2、EL 1、FF 英翻中側 1、SAMEFULL 2
  assert.ok(s.decoded <= dupStubs, JSON.stringify(s));
  assert.ok(s.candidates - s.decoded >= mc.rows.length - 2, '其他候選未解碼');
});

test('F54A-01：已知衝突候選不得進入新組卷 (正式 buildQuiz，固定種子)', async () => {
  const bank = await import('../../js/quiz/bank.js');
  const B = await import('../../js/quiz/builder.js');
  await bank.loadBase(); await bank.loadTypes(TYPES, [1]);
  const sids = [ELhost.senseId, EFs.senseId, FFq.senseId];
  const scope = H.scopeFrom(data, sids);
  const avail = B.availability(scope, { speech: true, levels: [1] });
  const bad = new Set(CONFLICT.map(k => ID[k]));
  let hostSeen = 0;
  for (const seed of H.SEEDS_A01.slice(0, 60)) {
    for (const type of ['cloze-choice', 'meaning-choice', 'word-choice']) {
      const cfg = H.cfgFor(B, type, 'custom', 10);
      const out = B.buildQuiz({ data, cfg, scope, avail, seed });
      out.questions.forEach(q => assert.ok(!bad.has(q.questionId), `${seed} ${type} 衝突題號 ${q.questionId} 不得入卷`));
      if (out.questions.some(q => q.questionId === ELhost.questionId)) hostSeen++;
    }
  }
  assert.ok(hostSeen > 0, '同字義其他合法候選照常出題');
});

/* 題號不變量：延遲解碼項目在載入時帶的題號 (qid) 必須與解碼結果的題號相同 (解碼器規則；不同時題庫判為不可用) */
test('F54A-01 不變量：延遲解碼項目的題號＝解碼結果題號 (7 種引用題型＋全部正式 Derived 分檔)', async () => {
  const { lazyFile } = await import('../../js/quiz/derived-ref.js');
  const LEX = {
    level: 1,
    forms: [['CEEC108-L1-0001-F01', 'apple', 1], ['CEEC108-L1-0002-F01', 'banana', 1], ['CEEC108-L1-0003-F01', 'cherry', 2], ['CEEC108-L1-0004-F01', 'grape', 1], ['CEEC108-L1-0005-F01', 'center', 1]],
    senses: [['CEEC108-L1-0001-S001', 0, 'n.', '蘋果', 'A2', 1, 1], ['CEEC108-L1-0002-S001', 1, 'n.', '香蕉', 'A2', 1, 1], ['CEEC108-L1-0003-S001', 2, 'n.', '櫻桃', 'A2', 2, 3],
      ['CEEC108-L1-0004-S001', 3, 'n.', '葡萄', 'A2', 1, 1], ['CEEC108-L1-0005-S001', 4, 'n.', '中心', 'A2', 1, 1]],
    examples: [['CEEC108-L1-0001-S001-EX01', 'I ate an apple after lunch.', '我午餐後吃了一顆蘋果。', 'apple'], ['CEEC108-L1-0005-S001-EX02', 'The center of the town is busy.', '鎮中心很熱鬧。', 'center']],
  };
  const rowsBy = { 'meaning-choice': [[0, 1, 2, 3, '1023']], listening: [[0, 1, 2, 3, '0123']], 'word-choice': [[1, 0, 2, 3, '0123']], spelling: [[4]], 'listen-spell': [[4, 1]], 'cloze-typing': [[0, 0]], 'pos-choice': [[4, 1, '0123']] };
  let n = 0;
  for (const [type, rws] of Object.entries(rowsBy)) {
    lazyFile({ type, ruleVersion: '1.1.0', level: 1, rows: rws }, LEX).forEach(x => { const q = x.get(); assert.ok(q && x.qid === q.questionId, type + ' ' + x.qid + ' ' + (q && q.questionId)); n++; });
  }
  assert.equal(n, 7);
  let real = 0;
  for (const lv of Object.keys(idx.levels)) {
    const lx = read(`data/quiz/L${lv}/lex.json`);
    for (const t of idx.levels[lv]) {
      let f; try { f = read(`data/quiz/L${lv}/${t}.json`); } catch (e) { continue; }
      if (f.encoding !== 'derived-ref' || f.type === 'matching') continue;
      lazyFile(f, lx).forEach(x => { const q = x.get(); assert.ok(q && x.qid === q.questionId && x.senseId === q.senseId, `${lv} ${t} ${x.qid}`); real++; });
    }
  }
  assert.ok(real > 0, '正式 Derived 候選 ' + real);
});
