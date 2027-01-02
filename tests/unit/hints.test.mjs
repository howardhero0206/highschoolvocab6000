/* 單元測試：查字時的衍生字提示 (js/hints.js、data/hints.json)，以 repo 內正式 data/ 計算 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDiskFetch } from './helpers/disk-fetch.mjs';
installDiskFetch();

const { loadData, getData } = await import('../../js/data.js');
const { hintsFor, loadHints, tableOf, HINTS_FORMAT } = await import('../../js/hints.js');
const { lemmaHits } = await import('../../js/lemma.js');
const S = await import('../../js/search.js');
await loadData();
const data = getData();
const doc = JSON.parse(readFileSync(new URL('../../data/hints.json', import.meta.url)));
const TBL = tableOf(doc);
const forms = new Set(data.allEntries.flatMap(e => [e.headword, ...e.variants].map(x => x.toLowerCase())));

test('讀取對照表；沒有收錄的衍生字提示同一詞族的收錄字', async () => {
  assert.equal(hintsFor(data, 'unhappy').length, 0, '還沒讀取時沒有提示');
  assert.equal(await loadHints(), true);
  for (const [w, t] of Object.entries({ unhappy: ['happy'], unpredictable: ['predict'], recognizable: ['recognize'], evolutionary: ['evolution'], colour: ['color'], colours: ['color'], economically: ['economic', 'economical'] })) assert.deepEqual(hintsFor(data, w), t, w);
});

test('每個提示都是收錄的字、每個輸入都不是收錄的字，最多兩個提示', () => {
  assert.equal(doc.format, HINTS_FORMAT);
  assert.equal(TBL.size, data.manifest.hints.words + data.manifest.hints.none);
  assert.equal(doc.none.length, data.manifest.hints.none);
  for (const [w, t] of TBL) {
    assert.match(w, /^[a-z]+(-[a-z]+)*$/, w);
    assert.ok(!forms.has(w), `${w} 本身就是收錄的字`);
    assert.ok((doc.none.includes(w) ? !t.length : t.length >= 1) && t.length <= 2 && new Set(t).size === t.length, w);
    t.forEach(x => assert.ok(forms.has(x.toLowerCase()), `${w} → ${x}`));
  }
});

test('點了提示後，該字一定排在分級字庫的第一筆', () => {
  for (const t of new Set([...TBL.values()].flat())) {
    const r = S.filterAndSort(data, { ...S.defaultState(), q: t }, { all: true, exactFirst: true });
    assert.ok(r.items.length && S.exactMatchTier(r.items[0].e, t.toLowerCase()) < 2, t);
  }
});

test('不提示：收錄的字、已由變化形找到原形、對照表沒有的字、中文、片語、未完成的字', () => {
  for (const w of ['happy', 'revolutionary', 'struck', 'children', 'bigger', 'xyzzy', 'unhapp', '', '快樂', 'look up', 'happy!']) assert.deepEqual(hintsFor(data, w, TBL), [], w);
});

test('衍生字的規則變化也會提示；還原後不在對照表時不提示', () => {
  const t = new Map([['investor', ['invest']], ['colour', ['color']], ['visualise', ['visual']], ['summary-box', ['summary']], ['doggy', ['dog']]]);
  for (const [w, x] of Object.entries({ investors: 'invest', colours: 'color', coloured: 'color', visualised: 'visual', visualising: 'visual', doggies: 'dog' })) assert.deepEqual(hintsFor(data, w, t), [x], w);
  for (const w of ['investorss', 'colou', 'colourful', 'doggys-']) assert.deepEqual(hintsFor(data, w, t), [], w);
});

test('逐字輸入收錄的字時，中途很少出現提示 (低於 0.5%)', () => {
  let n = 0, hit = 0;
  for (const w of forms) if (/^[a-z]{5,}$/.test(w)) for (let i = 4; i < w.length; i++) { n++; if (hintsFor(data, w.slice(0, i), TBL).length) hit++; }
  assert.ok(hit / n < 0.005, `${hit}/${n}`);
});

test('核對結果逐列生效：保留與改對應的列依核對結果提示；刪除的列不提示 (教材已有對應的字維持教材的對應)', () => {
  const rev = JSON.parse(readFileSync(new URL('../../content/hints/word-hints.json', import.meta.url)));
  for (const x of rev.items) {
    const got = hintsFor(data, x.word, TBL);
    if (x.verdict !== 'DROP') assert.deepEqual(got.map(t => t.toLowerCase()), x.to.map(t => t.toLowerCase()), x.word);
    else assert.deepEqual(got, doc.words[x.word] ? doc.words[x.word].split('/') : [], x.word);
  }
  assert.deepEqual(hintsFor(data, 'checker', TBL), ['check']);
  for (const w of ['checkers', 'streamlined', 'fallacy', 'moderators']) assert.deepEqual(hintsFor(data, w, TBL), [], w);
  assert.deepEqual(hintsFor(data, 'postal', TBL), ['postage']);
});

test('提示不改變搜尋結果：變化形說明與提示不會同時出現', () => {
  for (const w of TBL.keys()) if (lemmaHits(data, w).size) assert.deepEqual(hintsFor(data, w, TBL), [], w);
});
