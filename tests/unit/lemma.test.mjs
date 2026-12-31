/* 單元測試：字庫搜尋由變化形 (動詞、名詞複數、比較級) 找回原形 (js/lemma.js、js/search.js)，以 repo 內正式 data/ 計算 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDiskFetch } from './helpers/disk-fetch.mjs';
installDiskFetch();

const { loadData, getData } = await import('../../js/data.js');
const { verbInflections, nounPlurals, comparisonForms, COMPARABLE_WORDS, lemmaHits, describeLemmas } = await import('../../js/lemma.js');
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

test('名詞複數：規則、不規則、外來語、多詞形詞條；比較級與最高級', () => {
  const cases = { children: 'child', women: 'woman', firemen: 'fireman', firewomen: 'firewoman', feet: 'foot', teeth: 'tooth', mice: 'mouse', people: 'person', wolves: 'wolf',
    roofs: 'roof', potatoes: 'potato', photos: 'photo', cities: 'city', keys: 'key', boxes: 'box', stomachs: 'stomach', quizzes: 'quiz', crises: 'crisis',
    phenomena: 'phenomenon', criteria: 'criterion', curricula: 'curriculum', indices: 'index', agreements: 'agreement', gloves: 'glove', humans: 'human',
    't-shirts': 'T-shirt', tvs: 'TV', phones: 'phone', actresses: 'actress',
    bigger: 'big', biggest: 'big', hotter: 'hot', nicer: 'nice', happiest: 'happy', drier: 'dry', simpler: 'simple', cleverer: 'clever', politest: 'polite',
    farther: 'far', older: 'old', eldest: 'old', sooner: 'soon', earlier: 'early', faster: 'fast', least: 'little', fewer: 'few', grayer: 'gray' };
  for (const [form, base] of Object.entries(cases)) assert.deepEqual(bases(form), [base], form);
  assert.deepEqual(bases('worse').sort(), ['bad', 'badly', 'ill']);
  assert.deepEqual(bases('bases').sort(), ['base', 'basis']);
});

test('單複數同形、只有不可數字義、用 more／most 的形容詞都不產生變化形', () => {
  for (const w of ['sheep', 'series', 'means', 'criteria', 'media']) assert.deepEqual(nounPlurals(w), [], w);
  for (const w of ['beautiful', 'important', 'afraid', 'daily', 'unique']) assert.equal(comparisonForms(w), null, w);
  const official = new Set(data.allEntries.filter(e => e.pos.some(p => ['adj', 'adv'].includes(p))).flatMap(e => e.variants));
  assert.deepEqual(COMPARABLE_WORDS.filter(w => !official.has(w)), [], '比較級清單只列官方形容詞及副詞');
});

test('不產生錯誤的對應：字尾相似但不是該動詞的變化形', () => {
  for (const w of ['seed', 'bed', 'thing', 'stepp', 'layerred', 'striked', 'writed', 'overdoed', 'photoes', 'agreemented', 'step', '踏', 'step by step', '',
    'beautifuler', 'informations', 'furnitures', 'gloveses', 'childs', 'womans', 'badder', 'goodest', 'onces', 'agrees-', 'humen', 'stomaches', 'biger']) assert.deepEqual(bases(w), [], w);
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
  assert.equal(heads(find('children'))[0], 'child');
  assert.equal(heads(find('bigger'))[0], 'big');
  assert.deepEqual(heads(find('better')).slice(0, 3), ['better', 'good', 'well']);
  assert.deepEqual(heads(find('people')).slice(0, 2), ['people', 'person']);
  assert.equal(heads(find('gloves'))[0], 'glove(s)');
  const rest = heads(find('ran')).slice(1), plain = heads(find('ran', {}, { all: true })).filter(h => h !== 'run');
  assert.deepEqual(rest, plain);
});

test('說明資料：變化形種類；原形被篩選排除時不列出', () => {
  const info = q => describeLemmas(find(q).lemmas).map(x => `${x.bases.join('、')}:${x.label}`);
  assert.deepEqual(info('stepping'), ['step:現在分詞／動名詞']);
  assert.deepEqual(info('struck'), ['strike:過去式／過去分詞']);
  assert.deepEqual(info('ran'), ['run:過去式']);
  assert.deepEqual(info('written'), ['write:過去分詞']);
  assert.deepEqual(info('steps'), ['step:複數／第三人稱單數']);
  assert.deepEqual(info('are'), ['be:現在式']);
  assert.deepEqual(info('step'), []);
  assert.deepEqual(info('children'), ['child:複數']);
  assert.deepEqual(info('bigger'), ['big:比較級']);
  assert.deepEqual(info('leaves'), ['leaf:複數', 'leave:第三人稱單數']);
  assert.deepEqual(info('more'), ['many、much:比較級']);
  assert.deepEqual(info('chairs'), ['chair:複數／第三人稱單數'], '兩個詞條都有 chair，只說明一次');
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
