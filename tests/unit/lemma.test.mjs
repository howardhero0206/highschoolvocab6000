/* 單元測試：字庫搜尋由動詞變化形找回原形 (js/lemma.js、js/search.js)，以 repo 內正式 data/ 計算 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDiskFetch } from './helpers/disk-fetch.mjs';
installDiskFetch();

const { loadData, getData } = await import('../../js/data.js');
const { verbInflections, lemmaHits } = await import('../../js/lemma.js');
const S = await import('../../js/search.js');
await loadData();
const data = getData();
const bases = q => [...lemmaHits(data, q).values()].map(x => x.base);
const find = (q, st = {}, opts = { all: true, exactFirst: true }) => S.filterAndSort(data, { ...S.defaultState(), q, ...st }, opts);
const heads = r => r.items.map(it => it.e.headword);

test('變化形找到原形：規則、不規則、字尾變化、多種拼法、助動詞、多詞形詞條', () => {
  const cases = { stepping: 'step', stepped: 'step', steps: 'step', struck: 'strike', stricken: 'strike', striking: 'strike', ran: 'run', written: 'write',
    was: 'be', were: 'be', been: 'be', is: 'be', are: 'be', has: 'have', had: 'have', does: 'do', went: 'go', gone: 'go',
    could: 'can', would: 'will', should: 'shall', might: 'may', canned: 'can',
    studied: 'study', carries: 'carry', dying: 'die', dyeing: 'dye', lying: 'lie', hoped: 'hope', agreeing: 'agree', panicked: 'panic',
    referred: 'refer', transferring: 'transfer', overlapped: 'overlap', opened: 'open', layered: 'layer', offered: 'offer',
    traveled: 'travel', travelled: 'travel', focussed: 'focus', overdid: 'overdo', slain: 'slay', sawn: 'saw', phoned: 'phone', agreed: 'agree' };
  for (const [form, base] of Object.entries(cases)) assert.deepEqual(bases(form), [base], form);
});

test('不產生錯誤的對應：字尾相似但不是該動詞的變化形', () => {
  for (const w of ['seed', 'bed', 'thing', 'stepp', 'layerred', 'striked', 'writed', 'overdoed', 'photoes', 'agreemented', 'step', '踏', 'step by step', '']) assert.deepEqual(bases(w), [], w);
  assert.ok(!verbInflections('hop').has('hoped') && verbInflections('hop').has('hopped'));
  assert.ok(!verbInflections('see').has('seed') && !verbInflections('put').has('put'));
});

test('每個官方動詞都有 -s 與 -ing，且變化形只含小寫字母', () => {
  const none = [];
  data.allEntries.filter(e => e.pos.includes('v')).forEach(e => {
    const w = e.variants[0], m = verbInflections(w), tags = new Set([...m.values()].flatMap(t => [...t]));
    if (!(tags.has('ing') && (tags.has('s') || w === 'be'))) none.push(w);
    m.forEach((_, f) => assert.match(f, /^[a-z]+$/, `${w} → ${f}`));
  });
  assert.deepEqual(none.sort(), ['O.K.', 'beware', 'underlying']);
});

test('排序：本身是收錄詞條的排第一、原形其次，其餘維持 A → Z；沒有同形詞條時原形排第一', () => {
  assert.equal(heads(find('stepping'))[0], 'step');
  assert.equal(heads(find('struck'))[0], 'strike');
  assert.equal(heads(find('  STRUCK '))[0], 'strike');
  assert.deepEqual(heads(find('found')).slice(0, 2), ['found', 'find']);
  assert.deepEqual(heads(find('left')).slice(0, 2), ['left', 'leave']);
  assert.deepEqual(heads(find('lay')).slice(0, 2), ['lay', 'lie']);
  const rest = heads(find('ran')).slice(1), plain = heads(find('ran', {}, { all: true })).filter(h => h !== 'run');
  assert.deepEqual(rest, plain);
});

test('說明資料：變化形種類；原形被篩選排除時不列出', () => {
  const info = q => find(q).lemmas.map(x => `${x.base}:${x.label}`);
  assert.deepEqual(info('stepping'), ['step:現在分詞／動名詞']);
  assert.deepEqual(info('struck'), ['strike:過去式／過去分詞']);
  assert.deepEqual(info('ran'), ['run:過去式']);
  assert.deepEqual(info('written'), ['write:過去分詞']);
  assert.deepEqual(info('steps'), ['step:第三人稱單數']);
  assert.deepEqual(info('are'), ['be:現在式']);
  assert.deepEqual(info('step'), []);
  const lv = data.allEntries.find(e => e.headword === 'strike').ceecLevel;
  const other = find('struck', { ceecLevels: [1, 2, 3, 4, 5, 6].filter(n => n !== lv) });
  assert.ok(!heads(other).includes('strike') && !other.lemmas.length);
});

test('只在搜尋範圍含「英文單字」時作用；單字卡、測驗等頁面 (沒有置頂選項) 的結果詞條相同', () => {
  assert.ok(!heads(find('struck', { scopes: ['zh', 'pos'] })).length);
  const lib = find('struck'), deck = find('struck', {}, {});
  assert.deepEqual(new Set(heads(deck)), new Set(heads(lib)));
  assert.equal(deck.senseCount, lib.senseCount);
  const it = lib.items[0];
  assert.equal(it.matched, null, '原形視同命中英文單字，顯示全部字義');
});
