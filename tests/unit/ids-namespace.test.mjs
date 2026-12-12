/* 單元測試：ID 模組與命名空間 (node --test tests/unit/) */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as I from '../../js/ids.js';
import { NS, OTHER_SITE, isOwnKey, isOwnCache, ownStorageKeys, removeOwnKeys } from '../../js/namespace.js';

test('entry／form／sense／example ID 格式', () => {
  assert.ok(I.isEntryId('CEEC108-L1-0001'));
  assert.ok(I.isEntryId('CEEC108-L6-1002'));
  assert.ok(!I.isEntryId('CEEC108-L6-1003'), '超過 1002');
  assert.ok(!I.isEntryId('CEEC108-L7-0001'));
  assert.ok(!I.isEntryId('CEEC108-L1-0000'));
  assert.ok(I.isFormId('CEEC108-L1-0002-F01') && !I.isFormId('CEEC108-L1-0002-F00'));
  assert.ok(I.isSenseId('CEEC108-L1-0002-S001') && !I.isSenseId('CEEC108-L1-0002-S000'));
  assert.ok(I.isExampleId('CEEC108-L1-0002-S001-EX01'));
  assert.ok(I.isCollocationId('CEEC108-L1-0002-S001-C01'));
  assert.equal(I.senseOfExample('CEEC108-L1-0002-S001-EX01'), 'CEEC108-L1-0002-S001');
});
test('舊站 ID 不被接受', () => {
  for (const id of ['R111-0001', 'R111-0001-O', 'E0001', 'gsat-0001']) {
    assert.ok(!I.isEntryId(id) && !I.isSenseId(id), id);
  }
});
test('題目 ID：authored 無 D、derived 有 D，13 種題型代碼', () => {
  assert.ok(I.isQuestionId('Q-CEEC108-L1-0002-S001-PR01'));
  assert.ok(I.isQuestionId('Q-CEEC108-L1-0002-S001-MCD01'));
  assert.ok(!I.isQuestionId('Q-CEEC108-L1-0002-S001-XX01'));
  const codes = ['MC', 'WC', 'SP', 'CC', 'CT', 'LI', 'LS', 'PO', 'PY', 'RS', 'MA', 'PR', 'GM'];
  codes.forEach(c => assert.ok(I.isQuestionId(`Q-CEEC108-L3-0100-S002-${c}01`), c));
});
test('entryOf／levelOf／make*', () => {
  assert.equal(I.entryOf('CEEC108-L2-0010-S003'), 'CEEC108-L2-0010');
  assert.equal(I.entryOf('CEEC108-L2-0010-F01'), 'CEEC108-L2-0010');
  assert.equal(I.levelOf('Q-CEEC108-L5-0001-S001-GM01'), 5);
  assert.equal(I.makeEntryId(3, 7), 'CEEC108-L3-0007');
  assert.equal(I.makeSenseId('CEEC108-L3-0007', 12), 'CEEC108-L3-0007-S012');
  assert.equal(I.makeExampleId('CEEC108-L3-0007-S012', 2), 'CEEC108-L3-0007-S012-EX02');
  assert.equal(I.ceecLabel(4), 'Level 4');
  assert.equal(I.ENTRIES_PER_LEVEL * I.LEVELS.length, 6012);
});
test('命名空間與 GSAT Vocabulary Lab 完全不同，且不以 gsat 開頭', () => {
  for (const [k, v] of Object.entries(NS)) assert.ok(!/^gsat/i.test(v), `${k}=${v}`);
  assert.notEqual(NS.db, OTHER_SITE.db);
  assert.notEqual(NS.backupFormat, OTHER_SITE.backupFormat);
  assert.ok(!OTHER_SITE.cachePrefix.startsWith(NS.cachePrefix) && !NS.cachePrefix.startsWith(OTHER_SITE.cachePrefix));
  assert.ok(!OTHER_SITE.lsPrefix.startsWith(NS.lsPrefix) && !NS.lsPrefix.startsWith(OTHER_SITE.lsPrefix));
  assert.ok(isOwnKey('vocab6000Lab.settings') && !isOwnKey('gsatVocabLab.settings'));
  assert.ok(isOwnCache('vocab6000-lab-0.1.0-abc') && !isOwnCache('gsat-vocab-lab-8.2.2-abc'));
});
test('removeOwnKeys 只刪除本站 key，保留他站與 keep 清單', () => {
  const m = new Map([['vocab6000Lab.a', '1'], ['vocab6000Lab.keep', '2'], ['gsatVocabLab.a', '3'], ['other', '4']]);
  const storage = { get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, removeItem: k => m.delete(k), getItem: k => m.get(k) ?? null };
  assert.deepEqual(ownStorageKeys(storage).sort(), ['vocab6000Lab.a', 'vocab6000Lab.keep']);
  removeOwnKeys(storage, ['vocab6000Lab.keep']);
  assert.deepEqual([...m.keys()].sort(), ['gsatVocabLab.a', 'other', 'vocab6000Lab.keep']);
});
