/* 單元測試：歷屆學測對照 (GSAT 111～115 crosswalk) 執行期整合
   - 對照資料未上線 (正式 data/ 尚無 Howard 核准)：e._.years 為空、歷屆高頻在各處都沒有詞條、介面標示「建置中」。
   - 對照資料上線 (tests/fixtures/make_crosswalk_data.py 在暫存資料夾產生，與建置工具同一個 runtime_doc)：
     e._.years＝學年度、e._.freq＝出處筆數、e._.repeated；詞條數、高頻數與對照檔 counts 一致 (動態計算，不寫死)；
     測驗、學習計畫、智慧複習清單、錯題本弱點、學習分析都依「2 個以上學年度」判斷 (A-07)；Level 維度不受影響。
   - 格式不符的對照檔一律忽略，網站照常開啟；整份驗證通過才套用 (G1-12：標頭正確但含空值列也整份忽略)。
   - 位置文字由執行期的結構化欄位產生，與建置工具 (where_text) 逐筆相同；執行期不含 GSAT 中文字義、例句或自由文字 (G1-11)。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

const TMP = mkdtempSync(join(tmpdir(), 'v6k-xw-unit-'));
execFileSync('python3', [join(ROOT, 'tests/fixtures/make_crosswalk_data.py'), TMP], { stdio: 'pipe' });
const DOC = JSON.parse(readFileSync(join(ROOT, 'content/crosswalk/gsat-111-115.json'), 'utf8'));
const RT = JSON.parse(readFileSync(join(TMP, 'gsat/crosswalk.json'), 'utf8'));
const WHERE = JSON.parse(execFileSync('python3', ['-c', 'import json,sys; sys.path.insert(0, "tools"); import crosswalk_lib as X; d = json.load(open(X.CROSSWALK_PATH, encoding="utf-8")); print(json.dumps({r["id"]: X.where_text(r["where"]) for r in d["records"]}, ensure_ascii=False))'], { cwd: ROOT }).toString('utf8'));

installDiskFetch();
const Dm = await import('../../js/data.js');
const PM = await import('../../js/planner/model.js');
const B = await import('../../js/quiz/builder.js');
const NB = await import('../../js/quiz/notebook.js');
const SM = await import('../../js/srs/model.js');
const FA = await import('../../js/analytics/facts.js');
const GX = await import('../../js/gsatx.js');

async function loadWith(crosswalk) {
  installDiskFetch(ROOT, crosswalk ? { 'data/manifest.json': join(TMP, 'manifest.json'), 'data/gsat/crosswalk.json': join(TMP, 'gsat/crosswalk.json') } : null);
  await Dm.loadData();
  return Dm.getData();
}
const scopeCtx = { level: () => 0, senseFav: () => false, entryFav: () => false, wrong: new Set(), leech: new Set(), qlist: null, library: null, weak: null, wlist: null };

test('X01 正式 data/ 尚未核准：沒有對照檔、e._.years 全空、歷屆高頻沒有詞條、介面標示建置中', async () => {
  const mf = JSON.parse(readFileSync(join(ROOT, 'data/manifest.json'), 'utf8'));
  const d = await loadWith(false);
  if (mf.crosswalk && mf.crosswalk.path) return;   // Howard 核准後正式 data/ 會有對照檔，由 X02 起的情境涵蓋
  assert.equal(d.crosswalk.available, false);
  assert.ok(d.allEntries.every(e => Array.isArray(e._.years) && e._.years.length === 0 && e._.freq === 0 && !e._.repeated && !e._.gsat));
  assert.equal(PM.computeScope(d, { ...PM.defaultCriteria(), highFreq: true }, scopeCtx).senseIds.length, 0);
  assert.equal(GX.crosswalkReady(), false);
  assert.match(GX.hfTag(), /建置中/);
  assert.match(GX.hfRule(), /建置中/);
  assert.ok(d.entries.every(e => e.senses.every(s => s._.year === e.ceecLevel)), 'Level 維度不變');
});

test('X02 對照上線：詞條數、出處筆數、高頻數與對照檔一致 (動態計算)', async () => {
  const d = await loadWith(true);
  const c = DOC.counts;
  assert.equal(d.crosswalk.available, true);
  assert.deepEqual(d.crosswalk.layers, ['headword', 'pos', 'sense']);
  /* G3 字義層：考題字義、本站未收錄的出處數與對照檔相同 */
  const pl = DOC.records.flatMap(r => r.links).filter(l => l.level === 'pos');
  assert.equal(d.crosswalk.senseLayer, true);
  assert.equal(d.crosswalk.senseMatched, pl.filter(l => l.review === 'match').length);
  assert.equal(d.crosswalk.senseNoMatch, pl.filter(l => l.review === 'no-match').length);
  assert.equal(d.crosswalk.testedSenses, c.sense.confirmedSenses);
  assert.equal(d.crosswalk.linkedEntries, c.linkedEntries);
  assert.equal(d.crosswalk.records, DOC.records.reduce((n, r) => n + r.links.length, 0));
  assert.equal(d.crosswalk.highFreq, c.highFrequencyEntries);
  assert.equal(d.crosswalk.sourceRecords, c.records);
  const linked = d.entries.filter(e => e._.years.length);
  assert.equal(linked.length, c.linkedEntries);
  const byYears = {};
  linked.forEach(e => { byYears[e._.years.length] = (byYears[e._.years.length] || 0) + 1; });
  assert.deepEqual(Object.fromEntries(Object.entries(byYears).map(([k, v]) => [k, v])), Object.fromEntries(Object.entries(c.entriesByYears)));
  assert.equal(GX.crosswalkReady(), true);
  assert.equal(GX.hfTag(), '');
  assert.ok(!/建置中/.test(GX.hfRule()));
});

test('X03 每個詞條的學年度、出處、層級與對照檔逐筆相同；沒有對照的詞條為空', async () => {
  const d = await loadWith(true);
  const want = new Map();
  const sy = new Map();
  DOC.records.forEach(r => r.links.forEach(l => {
    if (!want.has(l.entryId)) want.set(l.entryId, []);
    want.get(l.entryId).push({ id: r.id, year: r.year, part: r.part, origin: r.origin, level: l.level, sense: l.sense || null, senseReview: l.review || null });
    if (l.sense) { if (!sy.has(l.sense)) sy.set(l.sense, new Set()); sy.get(l.sense).add(r.year); }
  }));
  for (const e of d.allEntries) {
    const w = want.get(e.entryId) || [];
    assert.deepEqual(e._.years, [...new Set(w.map(x => x.year))].sort((a, b) => a - b), e.entryId);
    assert.equal(e._.freq, w.length, e.entryId);
    assert.equal(e._.repeated, e._.years.length >= 2);
    if (!w.length) { assert.equal(e._.gsat, null); continue; }
    const got = e._.gsat.map(r => ({ id: r.id, year: r.year, part: r.part.code, origin: r.origin, level: r.level, sense: r.sense, senseReview: r.senseReview })).sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(got, w.slice().sort((a, b) => a.id.localeCompare(b.id)), e.entryId);
    e._.gsat.forEach(r => {
      assert.ok(r.where && !/[（）]/.test(r.where), '位置文字使用半形括號');
      assert.equal(r.where, WHERE[r.id], `${r.id} 位置文字與建置工具相同`);
      assert.ok(r.part.label && r.originLabel);
    });
  }
  assert.ok(d.entries.every(e => e.senses.every(s => s._.year === e.ceecLevel)), 'Level 維度 (sense._.year) 不受對照影響');
  /* 考題字義：每個字義的學測學年度與對照檔相同；其他字義為空 */
  for (const e of d.entries) for (const s of e.senses) assert.deepEqual(s._.gsatYears, [...(sy.get(s.senseId) || [])].sort((a, b) => a - b), s.senseId);
  assert.ok(sy.size > 0);
  assert.deepEqual(d.years, [1, 2, 3, 4, 5, 6]);
});

test('X04 A-07：測驗、學習計畫、智慧複習、錯題本、學習分析的「歷屆高頻」都依 2 個以上學年度', async () => {
  const d = await loadWith(true);
  const hfEntries = new Set(d.entries.filter(e => e._.years.length >= 2).map(e => e.entryId));
  const hfSenses = d.entries.filter(e => hfEntries.has(e.entryId)).flatMap(e => e.senses.map(s => s.senseId));
  assert.ok(hfSenses.length > 0);
  const plan = PM.computeScope(d, { ...PM.defaultCriteria(), highFreq: true, excludeMastered: false }, scopeCtx).senseIds;
  assert.deepEqual([...plan].sort(), [...hfSenses].sort(), '學習計畫');
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), highFreq: true });
  const quiz = B.scopeSenses(d, cfg, { level: () => 0, senseFav: () => false, entryFav: () => false, base: null, list: null }).map(x => x.s.senseId);
  assert.deepEqual([...new Set(quiz)].sort(), [...hfSenses].sort(), '自我測驗範圍');
  const srsCtx = { level: () => 0, now: Date.now() };
  const hl = SM.listMembers('highfreq', { ...srsCtx, data: d });
  assert.deepEqual([...hl].sort(), [...hfSenses].sort(), '智慧複習清單 (js/srs 不修改，依 e._.years)');
  const all = d.entries.flatMap(e => e.senses.map(s => ({ s, e })));
  const wl = NB.weakLists(new Map(), {}, { now: Date.now(), level: () => 1, leech: () => false, allSenses: all });
  assert.deepEqual([...wl.find(l => l.key === 'highfreq').senseIds].sort(), [...hfSenses].sort(), '錯題本／弱點：高頻未掌握');
  const dims = FA.buildDims(d);
  assert.equal(dims.list.filter(x => x.years >= FA.HIGH_FREQ_YEARS).length, hfSenses.length, '學習分析');
});

test('X05 格式不符或讀取失敗的對照檔一律忽略，網站照常開啟', () => {
  const d0 = Dm.getData();
  const official = JSON.parse(readFileSync(join(ROOT, 'data/official.json'), 'utf8'));
  const row0 = RT.entries[0][1][0];
  const withRow = row => ({ ...RT, entries: [[RT.entries[0][0], [row]], ...RT.entries.slice(1)] });
  const bads = {
    null: null, empty: {}, format: { ...RT, format: 'other' }, v1: { ...RT, formatVersion: 1 }, entries: { ...RT, entries: 'x' },
    nullEntry: { ...RT, entries: [null, ...RT.entries] }, nullRow: withRow(null), nullRows: { ...RT, entries: [[RT.entries[0][0], null], ...RT.entries.slice(1)] },
    unknownEntry: { ...RT, entries: [['CEEC108-L9-9999', [row0]], ...RT.entries] }, dupEntry: { ...RT, entries: [RT.entries[0], ...RT.entries] },
    shortRow: withRow(row0.slice(0, 6)), badPart: withRow([...row0.slice(0, 1), 99, ...row0.slice(2)]),
    badQuestion: withRow([...row0.slice(0, 5), 30, 20, ...row0.slice(7)]), outOfRange: withRow([...row0.slice(0, 1), 0, ...row0.slice(2, 5), 40, 40, ...row0.slice(7)]),
    freeText: withRow([...row0.slice(0, 7), '原題文字', ...row0.slice(8)]), badId: withRow([...row0.slice(0, 4), 'R999-0001', ...row0.slice(5)]),
    badScope: withRow([...row0.slice(0, 10), 99, row0[11]]), noHeader: { ...RT, parts: null },
    /* G3 字義欄：別的詞條的字義、不存在的格式、只有詞頭相符卻有字義、未核准字義層卻有字義、少一欄 */
    otherSense: withRow([...row0.slice(0, 11), 'CEEC108-L1-0001-S001']), freeSense: withRow([...row0.slice(0, 11), '原題字義']),
    noSenseCol: withRow(row0.slice(0, 11)), v2With12: { ...RT, formatVersion: 2 },
    senseOnHeadword: withRow([...row0.slice(0, 3), 0, ...row0.slice(4, 11), `${RT.entries[0][0]}-S001`]),
    senseWithoutLayer: { ...RT, layers: ['headword', 'pos'] },
  };
  for (const [k, bad] of Object.entries(bads)) {
    const d = Dm.buildData(official, [], d0.manifest, bad);
    assert.equal(d.crosswalk.available, false, k);
    assert.ok(d.allEntries.every(e => e._.years.length === 0 && !e._.gsat), `${k}：整份忽略，不套用任何一列`);
    assert.equal(d.allEntries.length, official.entries.length, `${k}：一般字庫照常建立`);
  }
  assert.equal(Dm.crosswalkProblem(RT), '', '正常的執行期對照檔通過驗證');
  const d = Dm.buildData(official, [], d0.manifest, RT);
  assert.equal(d.crosswalk.available, true);
});

test('X06 G1-12：標頭正確但含空值列 → 學測對照顯示建置中，一般字庫照常載入', async () => {
  const bad = JSON.parse(JSON.stringify(RT));
  bad.entries[1][1].push(null);
  const p = join(TMP, 'gsat', 'crosswalk-bad.json');
  const body = JSON.stringify(bad);
  writeFileSync(p, body);
  /* manifest 的雜湊也一致 (只測結構驗證，不是下載完整性檢查) */
  const mf = JSON.parse(readFileSync(join(TMP, 'manifest.json'), 'utf8'));
  mf.files = mf.files.map(f => f.path === 'gsat/crosswalk.json' ? { ...f, bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex') } : f);
  const mp = join(TMP, 'manifest-bad.json');
  writeFileSync(mp, JSON.stringify(mf));
  installDiskFetch(ROOT, { 'data/manifest.json': mp, 'data/gsat/crosswalk.json': p });
  await Dm.loadData();
  const d = Dm.getData();
  assert.equal(d.crosswalk.available, false);
  assert.equal(d.crosswalk.problem, 'row');
  assert.ok(d.entries.length > 0 && d.entries.every(e => e._.years.length === 0), '字庫照常載入、沒有任何學測標記');
  assert.equal(GX.crosswalkReady(), false);
  assert.match(GX.hfTag(), /建置中/);
});

test('X07 G1-11：執行期出處列只有數字及代號 (不含 GSAT 中文字義、例句或自由文字)', () => {
  assert.equal(RT.formatVersion, 3);
  for (const [eid, rows] of RT.entries) {
    assert.match(eid, /^CEEC108-L[1-6]-\d{4}$/);
    for (const row of rows) {
      assert.equal(row.length, 12);
      assert.ok(row[11] === '' || row[11] === '-' || row[11].startsWith(`${eid}-S`), `考題字義欄只有本詞條的 senseId、- 或空白：${JSON.stringify(row)}`);
      assert.ok(row.every(v => Number.isInteger(v) || (typeof v === 'string' && /^[\x20-\x7e～]*$/.test(v))), JSON.stringify(row));
    }
  }
  assert.ok(RT.scopes.every(s => ['題組', '引言', '題幹', '題幹及填空'].includes(s)), '範圍標示只有允許值');
});
