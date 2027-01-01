/* 單元測試：字庫詞條的動詞三態 (js/verbforms.js)，以 repo 內正式 data/ 計算 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDiskFetch } from './helpers/disk-fetch.mjs';
installDiskFetch();

const { loadData, getData } = await import('../../js/data.js');
const { verbForms } = await import('../../js/verbforms.js');
const { lemmaHits } = await import('../../js/lemma.js');
await loadData();
const data = getData();
const byHead = new Map(data.allEntries.map(e => [e.headword, e]));
const show = w => verbForms(byHead.get(w)).map(x => [x.base, x.past.join('/'), x.pp.join('/')].filter(Boolean).join(' ')).join('|');

test('規則、不規則、字尾變化、多種寫法、多詞形詞條', () => {
  const cases = { step: 'step stepped stepped', study: 'study studied studied', hope: 'hope hoped hoped', panic: 'panic panicked panicked', layer: 'layer layered layered', offer: 'offer offered offered',
    write: 'write wrote written', run: 'run ran run', put: 'put put put', read: 'read read read', become: 'become became become', beat: 'beat beat beaten', bear: 'bear bore borne/born',
    found: 'found founded founded', find: 'find found found', lay: 'lay laid laid', overdo: 'overdo overdid overdone', slay: 'slay slew slain', up: 'up upped upped',
    strike: 'strike struck struck', burn: 'burn burned/burnt burned/burnt', show: 'show showed shown/showed', cancel: 'cancel canceled/cancelled canceled/cancelled',
    'agree(ment)': 'agree agreed agreed', 'telephone/phone': 'telephone telephoned telephoned|phone phoned phoned', 'photograph/photo': 'photograph photographed photographed' };
  for (const [w, want] of Object.entries(cases)) assert.equal(show(w), want, w);
});

test('依意思分組、be、助動詞、沒有過去式的動詞', () => {
  assert.equal(show('lie'), 'lie lay lain|lie lied lied');
  assert.equal(show('hang'), 'hang hung hung|hang hanged hanged');
  assert.equal(show('bid'), 'bid bid bid|bid bade bidden');
  for (const w of ['lie', 'hang', 'bid', 'can']) assert.ok(verbForms(byHead.get(w)).every(x => x.note), w);
  assert.equal(show('be'), 'be was/were been');
  assert.equal(show('can'), 'can could|can canned canned');
  assert.equal(show('will'), 'will would');
  for (const w of ['must', 'beware']) assert.deepEqual(verbForms(byHead.get(w)).map(x => [x.past.length, x.pp.length, !!x.note]), [[0, 0, true]], w);
  assert.equal(show('underlying'), 'underlie underlay underlain');
});

test('每個官方動詞詞條都有三態；沒有動詞用法的詞條不顯示', () => {
  const isVerb = e => e.pos.some(p => p === 'v' || p === 'aux') || e.senses.some(s => s._.posGroups.has('v'));
  data.allEntries.forEach(e => {
    const f = verbForms(e);
    assert.equal(f.length > 0, isVerb(e), e.headword);
    f.forEach(x => {
      if (!x.note) assert.ok(x.past.length && x.pp.length, e.headword);
      [...x.past, ...x.pp].forEach(y => assert.match(y, /^[a-z]+$|^OK'd$/, `${e.headword} → ${y}`));
    });
  });
});

test('顯示的過去式、過去分詞，用字庫搜尋都找得到同一詞條', () => {
  const miss = [];
  data.allEntries.forEach(e => verbForms(e).forEach(x => [...x.past, ...x.pp].forEach(f => {
    if (f !== x.base && !e.variants.includes(f) && !lemmaHits(data, f).has(e.entryId)) miss.push(`${e.headword}:${f}`);
  })));
  assert.deepEqual([...new Set(miss)], ["O.K./OK/okay:OK'd", 'underlying:underlay', 'underlying:underlain']);
});
