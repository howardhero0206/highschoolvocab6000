/* 補修 2：舊格式題庫索引 (沒有指紋表) 仍沿用「索引＋可下載時比對題庫檔案」(另起行程，見 availability-offline.test.mjs) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
test('舊格式索引 (沒有 fingerprints) 的離線判斷', () => {
  const f = fileURLToPath(new URL('./availability-offline.test.mjs', import.meta.url));
  const r = spawnSync(process.execPath, ['--test', f], { env: { ...process.env, V6K_AVAIL_LEGACY: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout.slice(-1500) + r.stderr.slice(-500));
});
