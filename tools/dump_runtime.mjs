#!/usr/bin/env node
/* Phase 3.1：把執行期題庫 (data/quiz/L{n}/*.json，含 derived-ref 引用式) 還原成完整題目後輸出 JSON。
   用法：node tools/dump_runtime.mjs <data 資料夾>   → {"quiz/L1/cloze-choice.json": [題目...], ...}
   測試及報告使用；網站本身由 js/quiz/runtime-format.js 在載入題庫時還原。 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { decodeQuizFile } from '../js/quiz/runtime-format.js';

const dir = process.argv[2] || 'data';
const out = {};
const qdir = join(dir, 'quiz');
const load = p => JSON.parse(readFileSync(p, 'utf8'));
if (existsSync(qdir)) {
  for (const lv of readdirSync(qdir).filter(x => /^L[1-6]$/.test(x)).sort()) {
    for (const f of readdirSync(join(qdir, lv)).filter(x => x.endsWith('.json') && x !== 'lex.json').sort()) {
      const rel = `quiz/${lv}/${f}`;
      out[rel] = await decodeQuizFile(load(join(dir, rel)), async p => load(join(dir, p)));
    }
  }
}
process.stdout.write(JSON.stringify(out));
