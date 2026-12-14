/* 單元測試用：把網站相對路徑 (data/…) 的 fetch 對應到 repo 內的檔案 (不需伺服器) */
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export function installDiskFetch(root = ROOT, map = null) {
  globalThis.fetch = async url => {
    const rel = String(url).replace(/^\.?\//, '').split('?')[0];
    const p = map && map[rel] ? map[rel] : join(root, rel);
    if (!existsSync(p)) return { ok: false, status: 404, headers: { get: () => null }, json: async () => { throw new Error('404'); } };
    const buf = readFileSync(p);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => JSON.parse(buf.toString('utf8')), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
  };
}
