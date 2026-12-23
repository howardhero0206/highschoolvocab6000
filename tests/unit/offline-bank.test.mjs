/* 單元測試：離線測驗只用已下載的題庫 (js/quiz/bank.js 離線模式、js/quiz/offline-bank.js)、延遲載入逾時及例句晚到時的挖空
   以 repo 內正式 data/quiz 計算，fetch 改為讀取本機檔案並記錄請求過的題庫檔。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
installDiskFetch();
const disk = globalThis.fetch;
const asked = [];
globalThis.fetch = (url, init) => { const m = /data\/quiz\/(L\d\/[\w-]+)\.json/.exec(String(url)); if (m && !m[1].endsWith('/lex')) asked.push(m[1]); return disk(url, init); };

const B = await import('../../js/quiz/builder.js');
const bank = await import('../../js/quiz/bank.js');
const O = await import('../../js/quiz/offline-bank.js');
const E = await import('../../js/analytics/entry53.js');
const F = await import('../../js/datafetch.js');
const { clozeFor } = await import('../../js/flashcards/deck.js');
await bank.loadBase();

const index = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const lv = sid => Number(sid.split('-')[1].slice(1));
const scope = Object.keys(index.senses).map(sid => ({ s: { senseId: sid, ceecLevel: lv(sid) }, e: { entryId: sid.replace(/-S\d{3}$/, '') } }));
const data = { senseToEntry: new Map(scope.map(x => [x.s.senseId, x.e.entryId])), senseById: new Map() };
const count = (t, l = null) => Object.entries(index.senses).filter(([sid, m]) => (m & (1 << index.types.indexOf(t))) && (!l || lv(sid) === l)).length;

test('快取狀態只取題庫檔案，且只取已下載的', () => {
  const st = { extra: { items: [
    { p: 'data/quiz/L1/meaning-choice.json', lv: 1, cached: true }, { p: 'data/quiz/L2/meaning-choice.json', lv: 2, cached: false },
    { p: 'data/levels/L1/detail-01.json', lv: 1, cached: true }] } };
  assert.deepEqual(O.bankFilesOf(st), ['L1/meaning-choice']);
  assert.deepEqual(O.bankFilesOf(null), []);
});

test('離線模式：可出題數只計已下載的級別與題型，其他題型標示 offline；授權判斷不變', () => {
  const online = B.availability(scope, { speech: true });
  bank.setLocalFiles(['L1/meaning-choice', 'L2/word-choice']);
  assert.equal(bank.isLimited(), true);
  const av = B.availability(scope, { speech: true });
  assert.equal(av.byType['meaning-choice'].questions, count('meaning-choice', 1));
  assert.equal(av.byType['word-choice'].questions, count('word-choice', 2));
  for (const t of ['cloze-choice', 'spelling', 'matching', 'gsat-mock', 'listening']) { assert.equal(av.byType[t].questions, 0, t); assert.equal(av.byType[t].reason, 'offline', t); }
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed' });
  assert.deepEqual(B.typesFor(cfg, av).filter(t => !['meaning-choice', 'word-choice'].includes(t)), []);
  const l6 = scope.find(x => x.s.ceecLevel === 6 && bank.hasAuto(x.s.senseId, 'word-choice')).s.senseId;
  assert.equal(bank.hasAuto(l6, 'word-choice'), true, '核心索引的授權判斷不受離線影響');
  assert.equal(bank.canUse(l6, 'word-choice'), false);
  bank.setLocalFiles(null);
  assert.deepEqual(B.availability(scope, { speech: true }), online, '恢復連線後與原本完全相同');
});

test('離線模式：只載入已下載的檔案，並能用這些題目組卷；恢復連線後補載入其他級別', async () => {
  bank.setLocalFiles(['L1/meaning-choice']);
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), types: ['meaning-choice', 'word-choice'], typesAuto: false, size: 10 });
  const avail = B.availability(scope, { speech: true });
  asked.length = 0;
  await bank.loadTypes(['meaning-choice', 'word-choice', 'gsat-mock'], [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(asked, ['L1/meaning-choice']);
  assert.equal(bank.mockReady([1, 2]), true, '未下載的模擬題不等待');
  assert.deepEqual(bank.missingLevels('gsat-mock', [1, 2]), [1, 2]);
  const made = B.buildQuiz({ data, cfg, scope, avail, seed: 'offline-unit' });
  assert.equal(made.questions.length, 10);
  assert.ok(made.questions.every(q => q.type === 'meaning-choice' && lv(q.senseId) === 1));
  bank.setLocalFiles([]);
  assert.equal(B.availability(scope, {}).byType['meaning-choice'].questions, count('meaning-choice', 1), '本次已載入的題庫視為可用');
  bank.setLocalFiles(null);
  assert.equal(bank.mockReady([1]), false);
  asked.length = 0;
  await bank.loadTypes(['meaning-choice'], [1, 2]);
  assert.deepEqual(asked, ['L2/meaning-choice']);
});

test('練習入口預覽：離線且範圍內題型都未下載 → offline-not-downloaded，並列出需下載的題型', async () => {
  const sc = scope.filter(x => x.s.ceecLevel === 5 && bank.hasAuto(x.s.senseId, 'spelling')).slice(0, 5);
  bank.setLocalFiles([]);
  const p = await E.previewEntry({ entry: 'custom', scope: sc, opts: { speech: true, offline: true }, types: ['spelling'], senseIds: sc.map(x => x.s.senseId) });
  assert.equal(p.status, 'offline-not-downloaded');
  assert.deepEqual(p.needsDownload, ['spelling']);
  assert.deepEqual(p.startable, []);
  bank.setLocalFiles(['L5/spelling']);
  const q = await E.previewEntry({ entry: 'custom', scope: sc, opts: { speech: true, offline: true }, types: ['spelling'], senseIds: sc.map(x => x.s.senseId) });
  assert.equal(q.status, 'confirm-required', '已下載但本次尚未載入也可以開始');
  assert.equal(q.count, 5);
  bank.setLocalFiles(null);
});

test('延遲載入：連線沒有回應時在期限內放棄，並判定為連線問題；資料版本不一致與檔案不存在不算連線問題', async () => {
  const keep = globalThis.fetch;
  globalThis.fetch = (url, init) => new Promise((_, rej) => { init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))); });
  const t0 = Date.now();
  const err = await F.fetchDataJSON('data/quiz/L1/spelling.json', null, { stallMs: 80 }).then(() => null, e => e);
  globalThis.fetch = keep;
  assert.ok(err && err.message === 'fetch-failed' && F.isNetworkError(err));
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(F.isNetworkError(Object.assign(new Error('http-503'), { status: 503 })), true);
  assert.equal(F.isNetworkError(Object.assign(new Error('http-404'), { status: 404 })), false);
  assert.equal(F.isNetworkError(new Error('data-version-mismatch')), false);
});

test('單字卡例句挖空：例句還沒載入時不記住結果，載入後可以挖空', () => {
  const e = { headword: 'apple' }, s = { senseId: 'CEEC108-L1-9999-S001', pos: ['n'], example: null };
  assert.equal(clozeFor(e, s).ok, false);
  s.example = { en: 'She ate an apple after lunch.' };
  assert.equal(clozeFor(e, s).ok, true);
});
