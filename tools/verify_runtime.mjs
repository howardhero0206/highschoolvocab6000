#!/usr/bin/env node
/* ==========================================================================
   Phase 3.1：執行期題庫重建驗證 (由 tools/build_data.py 自動呼叫；也可單獨執行)

     node tools/verify_runtime.mjs --data <含 quiz/ 的資料夾> --expected <expected.json>
          [--candidates <候選題引用資料夾> --candidates-expected <json>] [--size-report <輸出 json>]

   - 以網站相同的重建器 (js/quiz/derived-ref.js) 重建每一題，與「優化前」的執行期題目 (build_data.py
     runtime_question 產生的完整格式) 逐欄比對：questionId、題幹、選項、正解、可接受答案、翻譯、解析、
     目標 entryId／formId／senseId、題型、級別、dedupeGroup 等全部欄位。
   - derived 題另外重建「原始候選題」並計算內容雜湊 (與 v6klib.question_hash 相同：sha256(json.dumps(sort_keys)))，
     必須等於 content/derived 原始題目的雜湊；逐題授權的題目還必須等於 quiz-rules.json 記錄的授權雜湊。
   - 任何一題不一致 → 結束碼 1 (建置停止)。
   ========================================================================== */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, brotliCompressSync, constants as Z } from 'node:zlib';
import { decodeFile, decodeSources, lazyFile } from '../js/quiz/derived-ref.js';
import { expandAuthored } from '../js/quiz/runtime-format.js';
import { fpCanon } from '../js/quiz/fingerprint.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
const load = p => JSON.parse(readFileSync(p, 'utf8'));

/* Python json.dumps(obj, ensure_ascii=False, sort_keys=True) 的相同輸出 (預設分隔字元 ', ' 與 ': ') */
export function pyJson(v) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return '[' + v.map(pyJson).join(', ') + ']';
  if (typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ': ' + pyJson(v[k])).join(', ') + '}';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return JSON.stringify(v);
}
const canon = v => pyJson(v);
const sha = s => createHash('sha256').update(s, 'utf8').digest('hex');

function check(dataDir, expected, label) {
  const files = new Map();
  const lexCache = new Map();
  const lazyBad = [];
  const getFile = rel => {
    if (!files.has(rel)) {
      const f = load(join(dataDir, rel));
      let runtime, sources = null;
      if (f.encoding === 'derived-ref') {
        if (!lexCache.has(f.lex)) lexCache.set(f.lex, load(join(dataDir, f.lex)));
        const lex = lexCache.get(f.lex);
        runtime = decodeFile(f, lex);
        sources = decodeSources(f, lex);
        if (f.type !== 'matching') {      // 網站的延遲解碼必須與完整解碼逐題相同
          const lz = lazyFile(f, lex);
          if (lz.length !== runtime.length) lazyBad.push([rel, 'lazy-count']);
          else lz.forEach((it, i) => { if (it.senseId !== runtime[i].senseId || canon(it.get()) !== canon(runtime[i])) lazyBad.push([rel, runtime[i].questionId, 'lazy-differs']); });
        }
      } else runtime = expandAuthored(f);
      files.set(rel, { f, byId: new Map(runtime.map((q, i) => [q.questionId, { q, src: sources ? sources[i] : null }])) });
    }
    return files.get(rel);
  };
  const bad = [];
  let n = 0, hashOk = 0, authOk = 0, fpOk = 0;
  for (const x of expected) {
    n++;
    const { byId } = getFile(x.file);
    const got = byId.get(x.questionId);
    if (!got) { bad.push([x.questionId, 'missing']); continue; }
    if (canon(got.q) !== canon(x.runtime)) { bad.push([x.questionId, 'runtime-differs', canon(got.q).slice(0, 300), canon(x.runtime).slice(0, 300)]); continue; }
    // G0-R03／R04：網站重建的題目以 js/quiz/fingerprint.js 正規化，必須與 Python (v6klib.fp_canon) 完全相同
    if (x.fpCanon !== undefined) {
      const c = fpCanon(got.q);
      if (c !== x.fpCanon) { bad.push([x.questionId, 'fingerprint-canon-differs', c.slice(0, 300), x.fpCanon.slice(0, 300)]); continue; }
      if (x.fp && sha(c).slice(0, 16) !== x.fp) { bad.push([x.questionId, 'fingerprint-differs']); continue; }
      fpOk++;
    }
    if (x.sha256) {
      const h = sha(pyJson(got.src));
      if (h !== x.sha256) { bad.push([x.questionId, 'hash-differs']); continue; }
      hashOk++;
      if (x.authorizedSha256) { if (h !== x.authorizedSha256) { bad.push([x.questionId, 'authorized-hash-differs']); continue; } authOk++; }
    }
  }
  const count = [...files.values()].reduce((s, v) => s + v.byId.size, 0);
  if (count !== expected.length) bad.push(['*', `file-question-count ${count} != expected ${expected.length}`]);
  bad.push(...lazyBad);
  return { label, n, hashOk, authOk, fpOk, bad, files };
}

function sizes(dataDir, expected, res) {
  /* 優化前：每個 (級別、題型) 檔以完整執行期題目輸出 (v0.2.0 formatVersion 1)；優化後：實際檔案 (+ 同級 lex) */
  const gz = b => gzipSync(b, { level: 9 }).length;
  const br = b => brotliCompressSync(b, { params: { [Z.BROTLI_PARAM_QUALITY]: 11 } }).length;
  const byFile = new Map();
  expected.forEach(x => { if (!byFile.has(x.file)) byFile.set(x.file, []); byFile.get(x.file).push(x.runtime); });
  const out = { files: [], totals: {} };
  const lexSeen = new Set();
  const add = (k, o) => { const t = out.totals[k] || (out.totals[k] = { files: 0, questions: 0, before: 0, beforeGz: 0, beforeBr: 0, after: 0, afterGz: 0, afterBr: 0 }); Object.keys(o).forEach(f => { t[f] += o[f]; }); };
  for (const [rel, qs] of byFile) {
    const [, lv, t] = rel.match(/quiz\/L(\d)\/(.+)\.json$/);
    const before = Buffer.from(JSON.stringify({ format: 'vocab6000-lab/quiz-level', formatVersion: 1, level: Number(lv), type: t, questions: qs }));
    const afterB = readFileSync(join(dataDir, rel));
    const f = JSON.parse(afterB);
    const derived = f.encoding === 'derived-ref';
    const row = { file: rel, level: Number(lv), type: t, kind: derived ? 'derived' : 'authored', questions: qs.length,
      before: before.length, beforeGz: gz(before), beforeBr: br(before), after: afterB.length, afterGz: gz(afterB), afterBr: br(afterB) };
    out.files.push(row);
    const { file, level, type, kind, ...num } = row;
    add(kind, { files: 1, ...num });
    if (derived && !lexSeen.has(f.lex)) {
      lexSeen.add(f.lex);
      const lb = readFileSync(join(dataDir, f.lex));
      add(kind, { files: 1, questions: 0, before: 0, beforeGz: 0, beforeBr: 0, after: lb.length, afterGz: gz(lb), afterBr: br(lb) });
      out.files.push({ file: f.lex, level: Number(lv), type: 'lex', kind: 'derived-lex', questions: 0, before: 0, after: lb.length, afterGz: gz(lb), afterBr: br(lb) });
    }
  }
  Object.values(out.totals).forEach(t => {
    t.reduction = t.before ? +(1 - t.after / t.before).toFixed(4) : null;
    t.reductionGz = t.beforeGz ? +(1 - t.afterGz / t.beforeGz).toFixed(4) : null;
    t.reductionBr = t.beforeBr ? +(1 - t.afterBr / t.beforeBr).toFixed(4) : null;
  });
  return out;
}

const report = {};
const main = check(args.data, load(args.expected), '正式題庫');
const lines = [`✓ 執行期題庫重建驗證：${main.n} 題與優化前完全一致 (內容雜湊 ${main.hashOk} 題、逐題授權雜湊 ${main.authOk} 題、核准內容指紋 Python＝網站 ${main.fpOk} 題)`];
let fail = main.bad;
if (args['size-report']) report.published = sizes(args.data, load(args.expected), main);
if (args.candidates && existsSync(args['candidates-expected'])) {
  const ce = load(args['candidates-expected']);
  const c = check(args.candidates, ce, 'derived 候選題');
  lines.push(`✓ Derived 候選題 (含未授權，只檢查不輸出)：${c.n} 題可完整重建 (內容雜湊 ${c.hashOk} 題、內容指紋正規化 Python＝網站 ${c.fpOk} 題)`);
  fail = fail.concat(c.bad.map(b => ['candidate', ...b]));
  if (args['size-report']) report.candidates = sizes(args.candidates, ce, c);
}
if (args['size-report']) writeFileSync(args['size-report'], JSON.stringify(report, null, 1));
if (fail.length) {
  console.log(`✗ 重建不一致 ${fail.length} 題：`);
  fail.slice(0, 20).forEach(b => console.log('  ' + b.join(' | ')));
  process.exit(1);
}
console.log(lines.join('\n'));
