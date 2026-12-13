#!/usr/bin/env node
/* ==========================================================================
   測試用靜態伺服器：在同一個 origin 同時提供兩個網站 (模擬 howardhero0206.github.io)
     /highschoolvocab6000/   本 repo (可用 --data <資料夾> 改用測試資料，例如 tests 建置的模擬字庫)
     /gsatvocabulary/lab/    GSAT Vocabulary Lab (唯讀參考，--gsat <lab 資料夾>，選填)
   用法：node tests/serve.mjs --port 8765 [--root <網站資料夾>] [--data /tmp/fixture-data] [--gsat /tmp/gsat-src/lab] [--compress 1]
   (--compress 1：依 Accept-Encoding 以 gzip／brotli 傳送並提供 ETag／304，模擬 GitHub Pages 的壓縮傳輸，供效能量測使用)
   (--root 供 Service Worker 更新測試使用：改由另一份「新版」網站副本提供 /highschoolvocab6000/)
   只供本機測試，不會修改任何檔案。
   ========================================================================== */
import { createServer } from 'node:http';
import { gzipSync, brotliCompressSync, constants as ZC } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const ROOT = args.root ? resolve(args.root) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(args.port || 8765);
const DATA = args.data ? resolve(args.data) : null;
const GSAT = args.gsat ? resolve(args.gsat) : null;
const COMPRESS = !!args.compress && args.compress !== '0';
const zcache = new Map();   // 路徑+mtime → { etag, gz, br }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.csv': 'text/csv; charset=utf-8', '.md': 'text/plain; charset=utf-8' };

function mapPath(url) {
  const p = decodeURIComponent(new URL(url, 'http://x').pathname);
  if (p.startsWith('/highschoolvocab6000/')) {
    const rel = p.slice('/highschoolvocab6000/'.length) || 'index.html';
    if (DATA && rel.startsWith('data/') && rel !== 'data/changelog.json') return join(DATA, normalize(rel.slice(5)));   // 版本紀錄沿用網站本身
    return join(ROOT, normalize(rel));
  }
  if (GSAT && p.startsWith('/gsatvocabulary/lab/')) return join(GSAT, normalize(p.slice('/gsatvocabulary/lab/'.length) || 'index.html'));
  if (GSAT && p.startsWith('/gsatvocabulary/')) return join(GSAT, '..', normalize(p.slice('/gsatvocabulary/'.length)));
  return null;
}

createServer(async (req, res) => {
  let f = mapPath(req.url);
  if (!f) { res.writeHead(404); res.end('not found'); return; }
  try {
    const st = await stat(f);
    if (st.isDirectory()) f = join(f, 'index.html');
    const body = await readFile(f);
    const type = TYPES[extname(f)] || 'application/octet-stream';
    if (!COMPRESS) {
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      res.end(body);
      return;
    }
    const key = f + ':' + st.mtimeMs;
    let z = zcache.get(key);
    if (!z) {
      z = { etag: '"' + createHash('sha1').update(body).digest('hex').slice(0, 16) + '"' };
      if (/json|javascript|css|html|svg|manifest|csv|plain/.test(type)) {
        z.gz = gzipSync(body, { level: 6 });
        z.br = brotliCompressSync(body, { params: { [ZC.BROTLI_PARAM_QUALITY]: 5 } });
      }
      zcache.set(key, z);
    }
    const head = { 'Content-Type': type, 'Cache-Control': 'max-age=600', ETag: z.etag, Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === z.etag) { res.writeHead(304, head); res.end(); return; }
    const ae = String(req.headers['accept-encoding'] || '');
    if (z.br && /\bbr\b/.test(ae)) { res.writeHead(200, { ...head, 'Content-Encoding': 'br' }); res.end(z.br); return; }
    if (z.gz && /gzip/.test(ae)) { res.writeHead(200, { ...head, 'Content-Encoding': 'gzip' }); res.end(z.gz); return; }
    res.writeHead(200, head);
    res.end(body);
  } catch (e) { res.writeHead(404); res.end('not found'); }
}).listen(PORT, () => console.log(`serving http://localhost:${PORT}/highschoolvocab6000/` + (GSAT ? ` and /gsatvocabulary/lab/` : '')));
