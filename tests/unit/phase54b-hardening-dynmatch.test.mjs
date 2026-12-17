/* 單元測試：Phase 5.4B Final Hardening F54B-01 — 動態組合配對題的准入閘門 (變異測試補強)
   buildQuiz 的動態組合配對題路徑只在「沒有載入任何固定配對題」且有「單字義配對項目」時執行；正式題庫目前配對題全部是
   固定 4 組、沒有單字義配對項目，所以此路徑在正式資料上不會執行。本檔只在測試行程內以暫存題庫 (L1 配對題檔只放 12 個
   單字義配對項目、核心索引不列固定配對題) 讓動態組合路徑可達，再確認：一般選題會動態組合 (路徑可達)；
   智慧選題策略對沒有候選的配對題要求重新確認題型；即使智慧提示被帶到含配對題的設定，buildQuiz 也不得組出動態配對題
   (不是策略候選)，不足如實回報。
   在修正前程式 (e8bde2d) 失敗、在 F54B-01 GREEN 通過；拿掉動態配對閘門 (變異 M6) 時失敗。正式 data/quiz 不變。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
import * as H from './helpers/p54a.mjs';
import { realModules, evidenceFrom } from './helpers/p54b.mjs';

const read = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const IX = read('data/quiz/index.json');
const MF = read('data/quiz/L1/matching.json');
const NOW = Date.UTC(2026, 11, 16, 12);
const BIT = 1 << IX.types.indexOf('matching');
const fixedSenses = new Set(Object.values(IX.matching || {}).flat());
/* 12 個 L1 字義 (不在固定配對題、詞條不同；由正式資料動態挑選) */
const pickSenses = () => {
  const out = [], ents = new Set();
  for (const sid of Object.keys(IX.senses)) {
    if (!sid.startsWith('CEEC108-L1-') || fixedSenses.has(sid)) continue;
    const eid = sid.replace(/-S\d+$/, '');
    if (ents.has(eid)) continue;
    out.push(sid); ents.add(eid);
    if (out.length === 12) break;
  }
  return out;
};
const DYN = pickSenses();
const dir = mkdtempSync(join(tmpdir(), 'p54b-dyn-'));
const write = (name, obj) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(obj)); return p; };
const fxIdx = { ...IX, senses: { ...IX.senses }, matching: {} };
DYN.forEach(sid => { fxIdx.senses[sid] = (fxIdx.senses[sid] || 0) | BIT; });
const item = sid => ({ full: { questionId: 'T-DYN-' + sid, senseId: sid, entryId: sid.replace(/-S\d+$/, ''), questionType: 'matching', questionText: '配對英文字詞與中文字義',
  source: 'lexicon-auto', origin: 'derived', ruleId: 'R-matching', reviewStatus: 'auto', validationStatus: 'passed' } });
const OVR = {
  'data/quiz/index.json': write('index.json', fxIdx),
  'data/quiz/L1/matching.json': write('matching.json', { ...MF, rows: DYN.map(item), count: DYN.length }),
};
/* 暫存檔的版本雜湊寫入暫存 manifest (網站載入題庫時核對資料版本一致) */
const MAN = read('data/manifest.json');
const sha = p => createHash('sha256').update(readFileSync(p)).digest('hex');
const man = { ...MAN, files: MAN.files.map(f => (OVR['data/' + f.path] ? { ...f, sha256: sha(OVR['data/' + f.path]) } : f)) };
assert.equal(man.files.filter(f => OVR['data/' + f.path]).length, 2);
installDiskFetch(ROOT, { ...OVR, 'data/manifest.json': write('manifest.json', man) });
const M = await realModules();
const { bank, B } = M;
const S54 = await import('../../js/quiz/strategy54.js');
await M.D.loadData();
const data = M.D.getData();
await bank.loadBase();
await bank.loadTypes(['matching', 'word-choice'], [1]);
const EV = evidenceFrom(M, data, { results: [], attempts: [], asOf: NOW });
const cfg = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: ['matching', 'word-choice'], typesAuto: false, size: 10 });
const scope = H.scopeFrom(data, DYN);
const avail = B.availability(scope, { speech: true });

test('前置：暫存題庫讓動態組合配對題路徑可達 (12 個單字義配對項目、沒有固定配對題)', () => {
  assert.equal(DYN.length, 12);
  assert.ok(DYN.every(sid => bank.hasAuto(sid, 'matching') && bank.autoQuestion('matching', sid)), '單字義配對項目已載入');
  assert.equal(bank.matchingSets().length, 0);
  assert.ok(bank.typeOpenIn('matching', 'custom'));
  const plain = B.buildQuiz({ data, cfg: B.sanitizeConfig({ ...cfg, types: ['matching'] }), scope, avail, seed: 'f54b-dyn' });
  assert.ok(plain.questions.length >= 1 && plain.questions.every(q => q.questionId.startsWith('matching:')), '一般選題會動態組合配對題 (路徑可達)');
  assert.equal(plain.admission, undefined);
});

test('F54B-01 動態組合配對題：不是策略候選；策略先要求重新確認題型，buildQuiz 也不得組出 (縱深防護，不足如實回報)', async () => {
  /* 第一道：選了配對題但策略沒有任何配對題候選 → reconfirm-types，不產生智慧提示 (不靜默拿掉題型) */
  const r0 = await S54.adaptivePlan({ entry: 'custom', strategy: 'adaptive', confirmed: true, cfg, scope, avail, seed: 'f54b-dyn', asOf: NOW, speech: true, evidence: () => EV });
  assert.equal(r0.status, 'reconfirm-types');
  assert.equal(r0.hints, null);
  /* 第二道 (縱深)：只以中翻英計算的智慧提示被帶到含配對題的設定 → 補題迴圈進入動態組合路徑 → 閘門擋下 */
  const wcCfg = B.sanitizeConfig({ ...cfg, types: ['word-choice'] });
  const r = await S54.adaptivePlan({ entry: 'custom', strategy: 'adaptive', confirmed: true, cfg: wcCfg, scope, avail, seed: 'f54b-dyn', asOf: NOW, speech: true, evidence: () => EV });
  assert.equal(r.status, 'strategy-ready');
  assert.ok(![...r.hints.admit.keys()].some(id => id.startsWith('T-DYN-') || id.startsWith('matching:')), '單字義項目及動態組合不是策略候選');
  const candidateOrder = new Map([...r.hints.candidateOrder].slice(0, 4));     // 策略只核准 4 個中翻英組合 → 題數不足
  const built = B.buildQuiz({ data, cfg, scope, avail, seed: 'f54b-dyn', ...r.hints, candidateOrder });
  assert.equal(built.admission.rejected['dynamic-matching'], 1, '前置：補題迴圈確實進入動態組合路徑 (由閘門記錄)');
  assert.ok(!built.questions.some(q => q.questionId.startsWith('matching:')), '智慧模式組出了動態配對題');
  assert.equal(built.questions.length, 4);
  assert.ok(built.questions.every(q => r.hints.admit.has(q.questionId)), '每題都有准入憑證');
  assert.ok(built.admission.rejected['no-order'] >= 1);
  assert.equal(built.admission.shortfall, built.target - built.questions.length);
  assert.ok(built.admission.shortfall >= 1, '不足如實回報 (不以動態組合補足)');
});
