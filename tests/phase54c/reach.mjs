#!/usr/bin/env node
/* ==========================================================================
   Phase 5.4C 全庫回歸 (正式 data/，Node；與網站同一組 smart54／strategy54／buildQuiz)
   用法：node tests/phase54c/reach.mjs [--out phase54c-reach.json]
   - CUI-56／H2-N2／N3：智慧混合題型、智慧弱點測驗 (全級別、各 200 題；冷啟動與有紀錄兩種) 不含中翻英／拼字；
     中翻英／拼字的混合、學習計畫政策為關閉 (題數由題庫動態計算)
   - CUI-58／H2-P4：智慧自選中翻英、拼字各 50 題 (全級別)，每題都有本次准入憑證且簽章＝正式 admissionSig
   - CUI-64：配對題、學測模擬題 (特殊題池) 以智慧自選出題時，每題都在本次准入憑證內；配對題 4 個字義
   - 參考計時 (Node 單執行緒，不是網站、不是實機；R-1／I40 仍 PENDING)
   學習紀錄只在本行程記憶體；不寫入任何檔案 (除 --out)。
   ========================================================================== */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { installDiskFetch } from '../unit/helpers/disk-fetch.mjs';
import * as H from '../unit/helpers/p54a.mjs';
import { realModules, evidenceFrom, attemptOf } from '../unit/helpers/p54b.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1]]]) : a), []));
installDiskFetch();
const M = await realModules();
const { bank, B } = M;
const SM = await import('../../js/quiz/smart54.js');
const S54 = await import('../../js/quiz/strategy54.js');
await M.D.loadData();
const data = M.D.getData();
await bank.loadBase();
const TYPES = M.T.QUIZ_TYPES.map(t => t.key);
await bank.loadTypes(TYPES, [1, 2, 3, 4, 5, 6]);
const NOW = Date.UTC(2026, 11, 17, 6);
const out = { checks: [], info: {} };
const ok = (name, cond, info = '') => { out.checks.push({ name, pass: !!cond, info }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + (typeof info === 'string' ? info : JSON.stringify(info)) : ''}`); };
const ALL = H.allScope(data);
const D2 = ['word-choice', 'spelling'];
const pol = bank.typePolicy();
const d2count = D2.map(t => bank.autoCandidatesOf(t).length);
out.info.d2Population = Object.fromEntries(D2.map((t, i) => [t, d2count[i]]));
ok('政策：中翻英、拼字只在自選題型開放 (混合、學習計畫關閉)', D2.every(t => pol[t] && pol[t].custom === true && pol[t].mixed === false && pol[t].plan === false), out.info.d2Population);

/* 學習紀錄 (只在記憶體)：各級前 40 個有三種題型的字義答錯 3 次 → 證據足夠且弱 */
const weakS = [];
for (const l of [1, 2, 3, 4, 5, 6]) weakS.push(...H.levelScope(data, l).filter(x => ['cloze-choice', 'word-choice', 'spelling'].every(t => bank.hasAuto(x.s.senseId, t))).slice(0, 40));
const cfgOf = (extra = {}) => B.sanitizeConfig({ ...B.defaultConfig(), mode: 'custom', types: ['cloze-choice'], typesAuto: false, size: 'custom', customSize: 200, style: 'practice', ...extra });
const prior = ['cloze-choice', 'word-choice', 'spelling'].map((t, i) => attemptOf(M,
  B.buildQuiz({ data, cfg: cfgOf({ types: [t], customSize: weakS.length }), scope: weakS, avail: B.availability(weakS, { speech: true }), seed: 'reach-' + t }).questions,
  { id: 'A-reach-' + i, at: NOW - (3 - i) * 86400000, how: () => 'w' }));
const EV = evidenceFrom(M, data, { results: prior.flatMap(a => a.results), attempts: prior.map(a => a.attempt), asOf: NOW });
const EV0 = evidenceFrom(M, data, { results: [], attempts: [], asOf: NOW });
const run = async (cfg, { scope = ALL, ev = EV, only = null, seed = 'reach-seed' } = {}) => {
  const t0 = performance.now();
  const r = await SM.computeSmart({ data, cfg, scope, avail: B.availability(scope, { speech: true, difficulty: cfg.difficulty }), entry: SM.smartEntryOf(cfg), onlySenseIds: only, seed, asOf: NOW, speech: true, offline: false, strategy: S54, evidence: () => ev, stateVersion: 1 });
  r.ms = Math.round(performance.now() - t0);
  return r;
};
const noD2 = r => r.built && r.built.questions.every(q => !D2.includes(q.type));
const tally = r => (r.built ? r.built.questions.reduce((m, q) => ((m[q.type] = (m[q.type] || 0) + 1), m), {}) : null);

/* CUI-56：智慧混合 200 題 (冷啟動、有紀錄)、智慧弱點 200 題 */
for (const [name, ev] of [['冷啟動', EV0], ['有紀錄', EV]]) {
  const r = await run(cfgOf({ mode: 'mixed', types: [] }), { ev });
  ok(`[CUI-56／H2-N2] 智慧混合題型全級別 200 題 (${name})：不含中翻英／拼字`, ['ready', 'short'].includes(r.kind) && r.K === 200 && noD2(r), { kind: r.kind, K: r.K, types: tally(r), ms: r.ms });
}
const weakAll = [...new Set([...weakS.map(x => x.s.senseId), ...ALL.slice(0, 400).map(x => x.s.senseId)])];
const w = await run(cfgOf({ mode: 'weakness', types: [] }), { only: weakAll });
ok('[CUI-56／H2-N3] 智慧弱點測驗 200 題 (只在弱點字義)：不含中翻英／拼字', ['ready', 'short'].includes(w.kind) && w.K === 200 && noD2(w) && w.built.questions.every(q => (q.type === 'matching' ? q.pairs.map(p => p.senseId) : [q.senseId]).every(s => weakAll.includes(s))), { kind: w.kind, K: w.K, types: tally(w), ms: w.ms });

/* CUI-58／H2-P4：智慧自選中翻英、拼字各 50 題 */
for (const t of D2) {
  const r = await run(cfgOf({ types: [t], customSize: 50 }));
  const allSig = r.built && r.built.questions.every(q => q.type === t && r.res.hints.admit.get(q.questionId) === B.admissionSig(bank.autoCandidates(t, q.senseId).find(c => c.questionId === q.questionId)));
  ok(`[CUI-58／H2-P4] 智慧自選 ${t} 50 題：每題都有本次准入憑證且簽章相同`, r.kind === 'ready' && r.K === 50 && allSig, { kind: r.kind, K: r.K, ms: r.ms });
}
/* CUI-64：特殊題池 */
for (const t of ['matching', 'gsat-mock']) {
  const r = await run(cfgOf({ types: [t], customSize: 20 }));
  const inAdmit = r.built && r.built.questions.every(q => r.res.hints.admit.has(q.questionId) && (t !== 'matching' || (q.pairs.length === 4 && new Set(q.pairs.map(p => p.senseId)).size === 4)));
  ok(`[CUI-64] 智慧自選 ${t}：每題都在本次准入憑證內${t === 'matching' ? '；配對 4 個不同字義' : ''}`, ['ready', 'short'].includes(r.kind) && r.K > 0 && inAdmit, { kind: r.kind, K: r.K, ms: r.ms });
}
/* 參考計時 (Node；不是實機) */
const times = [];
for (let i = 0; i < 3; i++) times.push((await run(cfgOf({ customSize: 20, years: [1] }), { scope: H.levelScope(data, 1) })).ms);
const big = [];
for (let i = 0; i < 3; i++) big.push((await run(cfgOf({ mode: 'mixed', types: [] }))).ms);
out.info.timingNodeMs = { custom_L1_20: times, mixed_all_200: big, note: 'Node 單執行緒參考值 (不含網站繪製、不是實機)；R-1／I40 仍 PENDING' };
console.log('參考計時 (Node，不是實機)', JSON.stringify(out.info.timingNodeMs));
const pass = out.checks.filter(c => c.pass).length;
console.log(`\nPhase 5.4C 全庫回歸：${pass}/${out.checks.length} 通過`);
if (args.out) writeFileSync(args.out, JSON.stringify(out, null, 1));
process.exit(pass === out.checks.length ? 0 : 1);
