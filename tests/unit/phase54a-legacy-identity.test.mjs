/* 單元測試：F54AB-DOC-01 舊版凍結副本 (tests/fixtures/phase5-4a-legacy) 的基準識別
   ChatGPT 稽核 7cdb176：LEGACY_SEED_EQUIVALENCE_REPORT.json 的 legacy 字串寫死 main 6879577 及舊 builder.js 雜湊 (fa194655…)，
   但凍結副本在 main 9f93822 同步時已更新。要求：核實實際 fixture SHA、修正過時標籤、重產證據。
   這裡核對：凍結副本去掉檔頭註解、import 路徑改回後＝main 9f93822 原檔 (SHA-256)；稽核報告產生器不再寫死基準字串。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ROOT } from './helpers/disk-fetch.mjs';
import { identity, normalize, BASE, LEGACY_DIR } from './helpers/legacy-identity.mjs';

const sha = s => createHash('sha256').update(s).digest('hex');

test('DOC-01 凍結副本 bank.js、builder.js 正規化後＝main 9f93822 (v0.19.0) 原檔', () => {
  const id = identity();
  assert.equal(id.baseCommit.slice(0, 7), '9f93822');
  for (const f of ['bank.js', 'builder.js']) {
    assert.equal(id.files[f].normalizedSha256, BASE.files[f], f);
    assert.ok(id.files[f].baseMatch, f);
    assert.match(id.files[f].fixtureSha256, /^[0-9a-f]{64}$/);
  }
  assert.ok(id.verified);
});

test('DOC-01 負向：凍結副本內容任一處改變 (檔頭以外) → 不符', () => {
  const src = readFileSync(join(ROOT, LEGACY_DIR, 'builder.js'), 'utf8');
  assert.equal(sha(normalize(src)), BASE.files['builder.js'], '前置');
  const i = src.indexOf('export function buildQuiz');
  assert.ok(i > 0);
  const changed = src.slice(0, i) + ' ' + src.slice(i);
  assert.notEqual(sha(normalize(changed)), BASE.files['builder.js']);
});

test('DOC-01 稽核報告產生器不寫死舊版基準 (main 6879577／builder.js fa194655…)，改用執行時核對結果', () => {
  const src = readFileSync(join(ROOT, 'tests/phase54a/audit.mjs'), 'utf8');
  assert.ok(!src.includes('fa194655'), '仍寫死舊 builder.js 雜湊');
  assert.ok(!/legacy: 'tests\/fixtures\/phase5-4a-legacy \(main 6879577/.test(src), '仍寫死舊基準字串');
  assert.ok(src.includes('legacyIdentity: LID'));
  assert.ok(src.indexOf('legacyIdentity()') < src.indexOf('await D.loadData()'), '核對在稽核開始前執行 (不符就停止)');
});
