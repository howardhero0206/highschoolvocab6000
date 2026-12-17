#!/usr/bin/env node
/* ==========================================================================
   Phase 2 端對端測試：13 種題型實際作答＋錯題本＋混合測驗＋級別範圍＋截圖
   用法：node tests/e2e/phase2-quiz.mjs [--shots <截圖資料夾>] [--keep]
   測試資料 (只建在 /tmp，不寫入 repo 的 data/ 或 content/)：
     official：正式 data/ (Pilot 100：321 字義、300 題 Authored 經 Howard 正式核准＋4 題逐題授權配對；其餘 7 種 Derived 題型「暫未開放」)
     partial ：暫存 content 副本中只核准 L1 前 10 題 authored、只授權 L1 英翻中及 L3 配對規則
     full    ：暫存 content 副本中模擬「全部 300 題核准＋8 種規則全部授權」(只為測試題型引擎，不代表教師核准)；
               Phase 5.1a 起另模擬熟字僻義納入 Derived 及題型策略全部開放 (正式設定由 tests/e2e/phase5-1a.mjs 測試)
   ========================================================================== */
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, cpSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = args.shots ? resolve(args.shots) : null;
const TYPES = ['meaning-choice', 'word-choice', 'spelling', 'cloze-choice', 'cloze-typing', 'listening', 'listen-spell', 'pos-choice', 'polysemy', 'rare-sense', 'matching', 'preposition', 'gsat-mock'];
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info: String(info) }); console.log(`${cond ? '✓' : '✗'} ${name}${info !== '' ? ' — ' + info : ''}`); };
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

function py(...a) { return execFileSync('python3', a, { cwd: ROOT, encoding: 'utf8' }); }
function makeFixture(name, setup) {
  const dir = `/tmp/v6k-p2-${name}`;
  rmSync(dir, { recursive: true, force: true });
  cpSync(join(ROOT, 'content'), join(dir, 'content'), { recursive: true });
  preStage1Authorization(join(dir, 'content'));
  setup(join(dir, 'content'));
  py('tools/build_data.py', '--content', join(dir, 'content'), '--out', join(dir, 'data'), '--quiet');
  return join(dir, 'data');
}
/* Phase 5.1b 第一階段 (v0.16.1) 起 repo 已逐題授權 990 題；partial／full fixture 測試題型引擎，先還原為 v0.16.0 授權狀態
   (quiz-rules.json authorized 與 derived-pinned.json 只留原 4 題配對，與 v0.16.0 逐筆相同)。正式資料另由 official 區塊測試。 */
const MATCH4_ALL = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01'];
function preStage1Authorization(c) {
  const rp = join(c, 'quiz-rules.json');
  const rd = JSON.parse(readFileSync(rp, 'utf8'));
  rd.authorized = rd.authorized.filter(a => (a.questions || []).every(x => MATCH4_ALL.includes(x.questionId)));
  writeFileSync(rp, JSON.stringify(rd, null, 2) + '\n');
  const pp = join(c, 'derived-pinned.json');
  const pd = JSON.parse(readFileSync(pp, 'utf8'));
  pd.questions = pd.questions.filter(q => MATCH4_ALL.includes(q.questionId));
  writeFileSync(pp, JSON.stringify(pd, null, 2) + '\n');
  revertUnauthorizedPinned(c);
}
/* Phase 5.1 D2：撤銷授權後，規則保留版本 (pinnedVersions) 的固定題不再有授權，換成目前規則的內容
   (與撤銷授權後重新執行 build_derived 相同；見 tools/v6klib.py revert_unauthorized_pinned)。 */
function revertUnauthorizedPinned(c) {
  execFileSync('python3', ['-c', 'import sys; sys.path.insert(0, sys.argv[1]); import v6klib as L; L.revert_unauthorized_pinned(sys.argv[2])', join(ROOT, 'tools'), c], { stdio: 'inherit' });
}
/* Phase 5.1a：暫存 fixture 只測題型引擎，不經審查包流程 (authorizationPolicy.requireReviewRecord=false)；
   full 另模擬「日後 Howard 決定全部開放」：熟字僻義納入 Derived 並重新組題、題型策略全部情境開放 (正式設定見 content/quiz-type-policy.json)。 */
function fixturePolicy(c, { openAll = false } = {}) {
  const rp = join(c, 'quiz-rules.json');
  const rd = JSON.parse(readFileSync(rp, 'utf8'));
  rd.authorizationPolicy.requireReviewRecord = false;
  if (openAll) rd.eligibilityPolicy.rareSense = 'include';
  writeFileSync(rp, JSON.stringify(rd, null, 2) + '\n');
  if (!openAll) return;
  const tp = join(c, 'quiz-type-policy.json');
  const td = JSON.parse(readFileSync(tp, 'utf8'));
  Object.values(td.types).forEach(x => { x.custom = true; x.mixed = true; x.plan = true; });
  writeFileSync(tp, JSON.stringify(td, null, 2) + '\n');
  execFileSync('node', ['tools/build_derived.mjs', '--content', c], { cwd: ROOT, stdio: 'ignore' });
}
const qfiles = c => readdirSync(join(c, 'questions')).flatMap(l => readdirSync(join(c, 'questions', l)).map(f => join(c, 'questions', l, f)));

async function withServer(port, data, fn) {
  const a = [join(ROOT, 'tests', 'serve.mjs'), '--port', String(port)];
  if (data) a.push('--data', data);
  if (args.site) a.push('--root', resolve(args.site)); // 部署產物測試 (tools/build_site.mjs 的輸出)
  const srv = spawn('node', a, { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 600));
  try { return await fn(`http://localhost:${port}/highschoolvocab6000/`); } finally { srv.kill(); }
}
async function page(browser, opts = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message));
  p.on('response', r => { if (r.status() >= 400) p.errs.push('http ' + r.status() + ' ' + r.url()); });
  return p;
}
const boot = async (p, url) => { await p.goto(url); await p.waitForFunction(() => window.__v6kBooted === true, null, { timeout: 30000 }); };
const setTheme = (p, t) => p.evaluate(async t => (await import('/highschoolvocab6000/js/settings.js')).setSetting('theme', t), t);

/* 題型選擇器狀態 (自訂題型模式) */
async function typeChips(p, base) {
  await p.evaluate(async () => (await import('/highschoolvocab6000/js/quiz/qsettings.js')).setQz('lastConfig', { mode: 'custom', types: ['meaning-choice'], size: 10, style: 'practice', timing: 'none' }));
  await p.goto(base + '#/'); await p.goto(base + '#/quiz'); await p.waitForSelector('.qz-type', { timeout: 15000 });
  return p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.qz-type')].map(b => [b.dataset.v, b.getAttribute('aria-disabled') !== 'true'])));
}

/* 依設定出一份測驗並作答：第一題故意答錯，其餘答對 */
async function runQuiz(p, base, cfg, { wrongFirst = true, shot = null } = {}) {
  await p.evaluate(async c => (await import('/highschoolvocab6000/js/quiz/qsettings.js')).setQz('lastConfig', c), { style: 'practice', timing: 'none', ...cfg });
  await p.goto(base + '#/'); await p.goto(base + '#/quiz');
  const start = p.locator('[data-qa="start"]');
  await start.waitFor({ timeout: 15000 });
  if (await start.isDisabled()) return { error: 'start-disabled' };
  await start.click();
  await p.waitForSelector('.qz-card', { timeout: 15000 });
  return answerAll(p, { wrongFirst, shot });
}
async function answerAll(p, { wrongFirst = true, shot = null } = {}) {
  const seen = [];
  for (let k = 0; k < 120; k++) {
    const st = await p.evaluate(async () => {
      const S = await import('/highschoolvocab6000/js/quiz/qstore.js');
      const d = S.peekDraft(); if (!d) return null;
      const q = d.questions[d.cur];
      return { cur: d.cur, n: d.questions.length, type: q.type, qid: q.questionId, sid: q.senseId, ci: q.correctIndex, ca: q.correctAnswer, mo: q.meaningOrder || null, dg: q.dedupeGroup || null, origin: q.origin || null, pairs: (q.pairs || []).map(x => x.senseId) };
    });
    if (!st) break;
    if (!seen.some(x => x.cur === st.cur)) seen.push(st);
    if (shot && st.type === shot.type && !shot.done) { await p.waitForTimeout(150); await p.screenshot({ path: shot.path }); shot.done = true; }
    const wrong = wrongFirst && st.cur === 0;
    if (st.type === 'matching') {
      for (let i = 0; i < 4; i++) {
        const slot = st.mo.indexOf(wrong ? (i + 1) % 4 : i);
        await p.click(`[data-mw="${i}"]`); await p.click(`[data-mm="${slot}"]`);
      }
    } else if (await p.locator('#qz-input').count()) {
      await p.fill('#qz-input', wrong ? 'zzzz' : st.ca);
    } else {
      const idx = wrong ? (st.ci + 1) % 4 : st.ci;
      await p.click(`[data-opt="${idx}"]`);
    }
    await p.click('[data-qz="check"]');
    await p.waitForSelector('[data-qz="next"]', { timeout: 5000 });
    if (shot && shot.feedback && st.type === shot.type && !shot.fbDone) { await p.waitForTimeout(150); await p.screenshot({ path: shot.feedback }); shot.fbDone = true; }
    await p.click('[data-qz="next"]');
    await p.waitForTimeout(120);
    const done = await p.evaluate(async () => !(await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft());
    if (done) break;
  }
  await p.waitForTimeout(600);
  const att = await p.evaluate(async () => {
    const S = await import('/highschoolvocab6000/js/quiz/qstore.js');
    const a = S.allAttempts()[0];
    return a ? { id: a.attemptId, n: a.questions.length, correct: a.graded.filter(g => g.correct).length, types: [...new Set(a.questions.map(q => q.type))] } : null;
  });
  return { seen, att };
}

/* Phase 5.4C 預期差異 (H-2，Decision Register D54-8)：指定題型的交接要先由學生在確認視窗按下確認 (一次性確認編號)；
   不能只把 types 放進交接 (H2-N6)。沒有指定題型的交接照舊。 */
/* Phase 5.4C Final Hardening (F54C-04)：確認綁定來源，交接要帶 confirmCustom 回傳的 source (與正式呼叫端 analytics／gsat／quiz 相同) */
async function queueConfirmed(p, req) {
  if (!req.types || !req.types.length) { await p.evaluate(async r => (await import('/highschoolvocab6000/js/views/quiz.js')).queueQuiz(r), req); return true; }
  await p.evaluate(async r => { const PE = await import('/highschoolvocab6000/js/views/practice-entry.js'); window.__h2 = PE.confirmCustom({ senseIds: r.senseIds, types: r.types, size: r.size, scopeLabel: r.label }); }, req);
  await p.waitForSelector('.modal [data-pe]', { timeout: 20000 });
  try { await p.click('.modal-actions .btn.primary', { timeout: 10000 }); } catch (e) { await p.keyboard.press('Escape'); }
  return p.evaluate(async r => { const ok = await window.__h2; if (!ok) return false; (await import('/highschoolvocab6000/js/views/quiz.js')).queueQuiz({ ...r, types: ok.types, intent: ok.intent, source: ok.source }); return true; }, req);
}
/* 第三輪 Authored (v0.9.0)：學習計畫指定字義出題 (queueQuiz mode plan)，全部答對並確認作答紀錄 */
async function planQuiz(p, base, senseIds, types) {
  await p.goto(base + '#/'); await p.waitForTimeout(200);
  await queueConfirmed(p, { mode: 'plan', senseIds, size: senseIds.length, ...(types ? { types } : {}), label: 'e2e 指定字義' });
  const how = await Promise.race([
    p.waitForSelector('.qz-card', { timeout: 15000 }).then(() => 'card'),
    p.waitForSelector('.toast-stack .toast', { timeout: 15000 }).then(async el => 'toast:' + (await el.textContent())),
  ]).catch(() => 'timeout');
  if (how !== 'card') return { error: how };
  const qs = await p.evaluate(async () => (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft().questions.map(q => ({ sid: q.senseId, qid: q.questionId, type: q.type })));
  const r = await answerAll(p, { wrongFirst: false });
  const rec = await p.evaluate(async ids => { const S = await import('/highschoolvocab6000/js/quiz/qstore.js'); const got = new Set(S.allResults().map(x => x.senseId || x.sid)); return ids.filter(i => got.has(i)).length; }, senseIds);
  return { qs, att: r.att, recorded: rec };
}

(async () => {
  const PARTIAL = makeFixture('partial', c => {
    // 暫存題庫先還原為未核准 (ai-reviewed)，再只核准 L1 前 10 題
    qfiles(c).forEach(f => execFileSync('python3', ['-c', `import json;p='${f}';d=json.load(open(p))
for q in d['questions']:
    r=q['review'];r['status']='ai-reviewed';r.pop('approvedBy',None);r.pop('approvedAt',None)
json.dump(d,open(p,'w'),ensure_ascii=False)`]));
    const f = qfiles(c).find(x => x.includes('QB-L1-000'));
    const ids = JSON.parse(execFileSync('python3', ['-c', `import json;print(json.dumps([q['questionId'] for q in json.load(open('${f}'))['questions']][:10]))`], { encoding: 'utf8' }));
    py('tools/approve_batch.py', f, '--by', 'Howard Chang', '--ids', ...ids);
    fixturePolicy(c);
    py('tools/authorize_rules.py', '--content', c, '--by', 'Howard Chang', '--levels', '1', '--rules', 'R-meaning-choice');
    // 規則 1.1.0 起配對只用單義詞形；Level 1 試行字義都是多義詞形，改授權 Level 3 配對
    py('tools/authorize_rules.py', '--content', c, '--by', 'Howard Chang', '--levels', '3', '--rules', 'R-matching');
  });
  const FULL = makeFixture('full', c => {
    qfiles(c).forEach(f => py('tools/approve_batch.py', f, '--by', 'Howard Chang', '--all'));
    fixturePolicy(c, { openAll: true });
    py('tools/authorize_rules.py', '--content', c, '--by', 'Howard Chang', '--levels', '1', '2', '3', '4', '5', '6', '--all-rules');
  });
  const browser = await chromium.launch();

  /* ---------- official：正式資料 (Authored 已核准題＋原 4 題授權配對＋v0.16.1 Howard 逐題授權 990 題＋v0.16.2 聽力 182 題) ---------- */
  await withServer(8791, null, async base => {
    // v0.16.1：新題型 (英翻中、中翻英、拼字、例句填空、詞性辨識、新配對) 只在自選題型；混合只用原本的 6 種題型
    // v0.16.2：聽力題 (聽音辨義、聽音拼字；Howard 豁免 TTS 實機驗收後逐題授權) 也只在自選題型。無頭瀏覽器的語音不是實機發音驗證
    const OPEN = ['cloze-choice', 'cloze-typing', 'gsat-mock', 'listen-spell', 'listening', 'matching', 'meaning-choice', 'polysemy', 'pos-choice', 'preposition', 'rare-sense', 'spelling', 'word-choice'];
    const MIXED_OK = ['cloze-choice', 'gsat-mock', 'matching', 'polysemy', 'preposition', 'rare-sense'];
    const MATCH4 = ['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01'];
    const p = await page(browser, { viewport: { width: 1280, height: 860 } });
    await boot(p, base);
    const chips = await typeChips(p, base);
    ok('[official] 13 種題型都顯示在測驗設定', Object.keys(chips).length === 13, Object.keys(chips).length);
    ok('[official] 自選開放已核准的 5 種 Authored 題型、配對題、v0.16.1 逐題授權的 5 種新題型及 v0.16.2 的 2 種聽力題型', Object.entries(chips).every(([k, v]) => v === OPEN.includes(k)), JSON.stringify(chips));
    const labels = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.qz-type[aria-disabled="true"]')].map(b => [b.dataset.v, b.querySelector('.qz-avail').textContent])));
    ok('[official] 沒有標示「暫未開放」的題型', Object.keys(labels).length === 0, JSON.stringify(labels));
    /* 沒有英文語音的裝置 (移除 speechSynthesis)：聽力題型不能選取、不能開始，其他題型不受影響 */
    const ns = await page(browser, { viewport: { width: 1280, height: 860 } });
    await ns.addInitScript(() => { try { delete window.speechSynthesis; delete window.SpeechSynthesisUtterance; } catch (e) { /* noop */ } Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true }); });
    await boot(ns, base);
    const nsChips = await typeChips(ns, base);
    const nsLabels = await ns.evaluate(() => Object.fromEntries([...document.querySelectorAll('.qz-type[aria-disabled="true"]')].map(b => [b.dataset.v, b.querySelector('.qz-avail').textContent])));
    ok('[official-無語音] 聽力 2 種題型標示「這台裝置沒有英文語音」，其他題型照常開放', Object.keys(nsLabels).sort().join() === 'listen-spell,listening' && Object.values(nsLabels).every(t => t.includes('沒有英文語音'))
      && Object.entries(nsChips).every(([k, v]) => v === (OPEN.includes(k) && !['listening', 'listen-spell'].includes(k))), JSON.stringify(nsLabels));
    await ns.click('.qz-type[data-v="listen-spell"]', { force: true });
    const picked = await ns.evaluate(() => document.querySelector('.qz-type[data-v="listen-spell"]').getAttribute('aria-checked'));
    ok('[official-無語音] 點選不能使用的聽力題型不會被選取', picked === 'false', picked);
    const bad = await runQuiz(ns, base, { mode: 'custom', types: ['listen-spell', 'listening'], size: 10 });
    ok('[official-無語音] 只選聽力題型時不能開始測驗', bad.error === 'start-disabled', JSON.stringify(bad.error || bad.att));
    ok('[official-無語音] 無頁面錯誤', !ns.errs.length, ns.errs.slice(0, 2).join(' | '));
    await ns.context().close();
    const idx = await p.evaluate(async () => { const r = await fetch('/highschoolvocab6000/data/quiz/index.json'); return r.json(); });
    const per = {}; Object.entries(idx.counts).forEach(([k, n]) => { const t = k.split('/')[1]; per[t] = (per[t] || 0) + n; });
    const mfc = (await p.evaluate(async () => (await fetch('/highschoolvocab6000/data/manifest.json')).json())).counts;
    const total = Object.values(per).reduce((a, b) => a + b, 0);
    ok(`[official] 題庫索引只含已核准及已授權題型 (共 ${total} 題，Pilot 304 題)`, Object.keys(per).sort().join() === OPEN.join() && total === mfc.approvedQuestions + mfc.derivedQuestions && total >= 304 && per.matching === Object.keys(idx.matching).length && MATCH4.every(q => idx.matching[q])
      && JSON.stringify(idx.typePolicy.matching.allContextsQuestionIds) === JSON.stringify(MATCH4), JSON.stringify(per));
    for (const t of OPEN) {
      p.errs.length = 0;
      const r = await runQuiz(p, base, { mode: 'custom', types: [t], size: 5 });
      const good = r.att && r.att.n >= 1 && r.att.types.join() === t && r.att.correct === r.att.n - 1;
      ok(`[official] ${t}：正式題目出題、作答、評分 (第 1 題答錯)`, good && (t !== 'matching' || r.seen.every(x => idx.matching[x.qid])), JSON.stringify(r.att || r.error));
      ok(`[official] ${t}：無頁面錯誤`, !p.errs.length, p.errs.slice(0, 2).join(' | '));
    }
    const mix = await runQuiz(p, base, { mode: 'mixed', types: TYPES, size: 30 }, { wrongFirst: false });
    const mixTypes = [...new Set(mix.seen.map(x => x.type))];
    ok('[official] 混合測驗只出原有題型 (v0.16.1 新題型及 v0.16.2 聽力題不納入、配對只用原 4 題) 且全部答對計分正確', mixTypes.length >= 3 && mixTypes.every(t => MIXED_OK.includes(t))
      && mix.seen.filter(x => x.type === 'matching').every(x => MATCH4.includes(x.qid)) && mix.att && mix.att.correct === mix.att.n, mixTypes.join(',') + ' ' + JSON.stringify(mix.att));
    // v0.9.0：第三輪 Authored 新題可依指定字義 (學習計畫) 出題、作答並記錄
    {
      const R3 = { 'CEEC108-L4-0236-S001': 'Q-CEEC108-L4-0236-S001-PY01', 'CEEC108-L6-0255-S005': 'Q-CEEC108-L6-0255-S005-RS01', 'CEEC108-L5-0263-S001': 'Q-CEEC108-L5-0263-S001-CC01', 'CEEC108-L6-0219-S001': 'Q-CEEC108-L6-0219-S001-PR01', 'CEEC108-L1-0232-S002': 'Q-CEEC108-L1-0232-S002-PY01' };
      const r = await planQuiz(p, base, Object.keys(R3));
      ok('[official] 第三輪新題依指定字義出題並全部答對', r.qs && r.qs.length === 5 && r.qs.every(q => R3[q.sid] === q.qid) && r.att && r.att.correct === 5, JSON.stringify(r.error || r.qs));
      ok('[official] 第三輪新題作答寫入學習紀錄', r.recorded === 5, r.recorded);
      const one = await planQuiz(p, base, ['CEEC108-L4-0236-S001'], ['polysemy']);
      ok('[official] 指定字義＋指定題型 (多義辨識) 出第三輪新題', one.qs && one.qs.length === 1 && one.qs[0].qid === R3['CEEC108-L4-0236-S001'], JSON.stringify(one.error || one.qs));
    }
    const err = await p.evaluate(async () => {
      const S = await import('/highschoolvocab6000/js/quiz/qstore.js'); const N = await import('/highschoolvocab6000/js/quiz/notebook.js');
      const set = N.activeErrorSet(N.bySense(S.allResults()), S.getNotes());
      return set ? set.size : -1;
    }).catch(e => 'err ' + e.message);
    ok('[official] 錯題本收錄答錯字義', typeof err === 'number' && err >= 6, err);
    const re = await runQuiz(p, base, { mode: 'retest', types: TYPES, size: 10 }, { wrongFirst: false });
    ok('[official] 錯題重測可出題並計分', re.att && re.att.n >= 1 && re.att.correct === re.att.n, JSON.stringify(re.att || re.error));
    await p.goto(base + '#/my?tab=errors'); await p.waitForTimeout(900);
    const ebText = await p.locator('main').innerText();
    ok('[official] 錯題本頁面顯示錯題', !/目前沒有錯題/.test(ebText) && p.errs.length === 0, ebText.slice(0, 60).replace(/\s+/g, ' '));
    // FSRS：以正式核准字義評分後產生排程
    const fs = await p.evaluate(async () => {
      const E = await import('/highschoolvocab6000/js/srs/engine.js'); const D = (await import('/highschoolvocab6000/js/data.js')).getData();
      const s = D.entries.find(e => (e.senses || []).length).senses[0];
      await E.rate({ sid: s.senseId, rating: 'again', logId: 'e2e-pilot-1' });
      const st = E.getState(s.senseId);
      return { sid: s.senseId, due: st && st.due, reps: st && st.reps, logs: E.historyFor(s.senseId).length };
    }).catch(e => ({ error: e.message }));
    ok('[official] FSRS 以正式字義評分並排程', fs.due && fs.logs >= 1 && /^CEEC108-L\d-\d{4}-S\d{3}$/.test(fs.sid), JSON.stringify(fs));
    for (const r of ['review', 'analytics']) {
      p.errs.length = 0; await p.goto(base + '#/' + r); await p.waitForTimeout(900);
      const txt = await p.locator('main').innerText();
      ok(`[official] #/${r} 以正式資料顯示且無錯誤`, !p.errs.length && txt.length > 50, p.errs.slice(0, 1).join('') || txt.slice(0, 40).replace(/\s+/g, ' '));
    }
    if (SHOTS) { await p.goto(base + '#/quiz'); await p.waitForTimeout(700); await p.screenshot({ path: join(SHOTS, 'official-desktop-quiz-setup.png'), fullPage: true }); }
    ok('[official] 無頁面錯誤', !p.errs.length, p.errs.slice(0, 2).join(' | '));
    await p.context().close();
  });

  /* ---------- partial ---------- */
  await withServer(8792, PARTIAL, async base => {
    const p = await page(browser, { viewport: { width: 1280, height: 860 } });
    await boot(p, base);
    const chips = await typeChips(p, base);
    const on = Object.entries(chips).filter(([, v]) => v).map(([k]) => k).sort();
    const m = await p.evaluate(async () => (await fetch('/highschoolvocab6000/data/manifest.json')).json());
    const authored = await p.evaluate(async () => { const ix = await (await fetch('/highschoolvocab6000/data/quiz/index.json')).json(); return Object.keys(ix.counts).map(k => k.split('/')[1]); });
    ok('[partial] 只開放已授權 derived 規則及已核准題目的題型', on.includes('meaning-choice') && on.includes('matching') && !on.includes('spelling') && !on.includes('listening') && on.every(t => authored.includes(t)), on.join(','));
    ok('[partial] 已核准 authored 題數＝10', m.counts.approvedQuestions === 10, m.counts.approvedQuestions);
    const r = await runQuiz(p, base, { mode: 'custom', types: ['meaning-choice'], size: 10, years: [2] });
    ok('[partial] Level 2 範圍沒有已授權英翻中題 (只授權 L1)', r.error === 'start-disabled', JSON.stringify(r.error || r.att));
    await p.context().close();
  });

  /* ---------- full：13 種題型 ---------- */
  await withServer(8793, FULL, async base => {
    const p = await page(browser, { viewport: { width: 1280, height: 860 } });
    await boot(p, base);
    const chips = await typeChips(p, base);
    ok('[full] 13 種題型全部可出題', TYPES.every(t => chips[t]), JSON.stringify(chips));
    for (const t of TYPES) {
      p.errs.length = 0;
      const shot = SHOTS ? { type: t, path: join(SHOTS, `desktop-light-quiz-${t}.png`), feedback: ['matching', 'cloze-typing', 'gsat-mock'].includes(t) ? join(SHOTS, `desktop-light-feedback-${t}.png`) : null } : null;
      const r = await runQuiz(p, base, { mode: 'custom', types: [t], size: 5 }, { shot });
      const good = r.att && r.att.n >= 1 && r.att.types.length === 1 && r.att.types[0] === t && r.att.correct === r.att.n - 1;
      ok(`[full] ${t}：出題、作答、評分 (第 1 題答錯)`, good, JSON.stringify(r.att || r.error));
      const ids = (r.seen || []).flatMap(x => (x.pairs.length ? x.pairs : [x.sid]));
      ok(`[full] ${t}：同一字義不重複`, new Set(ids).size === ids.length);
      ok(`[full] ${t}：無頁面錯誤`, !p.errs.length, p.errs.slice(0, 2).join(' | '));
    }
    // Phase 2.1 第四輪：spring 例句填空接受 sprang／sprung (實際輸入作答)
    {
      await p.evaluate(async c => (await import('/highschoolvocab6000/js/quiz/qsettings.js')).setQz('lastConfig', c), { mode: 'custom', types: ['cloze-typing'], size: 'custom', customSize: 200, years: [1], style: 'practice', timing: 'none' });
      const SPRING = ['Q-CEEC108-L1-0819-S004-CTD01', 'Q-CEEC108-L1-0819-S005-CTD01'];
      const res = {};
      // Level 1 題目超過 100 題時一次測驗不一定抽到兩題 (同一詞條一次只出一個字義)：重做直到兩題都實際作答。
      // v0.6.0：Level 1 例句填空已超過 700 題，每次改為 200 題 (上限)、最多 15 次
      for (let round = 0; round < 15 && !SPRING.every(id => id in res); round++) {
      await p.goto(base + '#/'); await p.goto(base + '#/quiz');
      await p.locator('[data-qa="start"]').click();
      await p.waitForSelector('.qz-card', { timeout: 15000 });
      for (let k = 0; k < 220; k++) {
        const st = await p.evaluate(async () => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); return d ? { cur: d.cur, qid: d.questions[d.cur].questionId, ca: d.questions[d.cur].correctAnswer } : null; });
        if (!st) break;
        await p.fill('#qz-input', SPRING.includes(st.qid) ? 'sprung' : st.ca);
        await p.click('[data-qz="check"]'); await p.waitForSelector('[data-qz="next"]', { timeout: 5000 });
        if (SPRING.includes(st.qid)) res[st.qid] = await p.evaluate(async i => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); const a = d.answers[i]; return a && a.result ? a.result.correct : null; }, st.cur);
        await p.click('[data-qz="next"]'); await p.waitForTimeout(80);
      }
      await p.waitForTimeout(400);
      }
      // v0.11.0：Level 1 詞條增加後隨機抽樣不一定抽到兩題；未抽到的題目改以學習計畫指定字義出題，同樣實際輸入 sprung 作答
      for (const qid of SPRING.filter(id => !(id in res))) {
        const sid = qid.replace(/^Q-/, '').replace(/-CTD01$/, '');
        await p.goto(base + '#/'); await p.waitForTimeout(200);
        await queueConfirmed(p, { mode: 'plan', senseIds: [sid], size: 1, types: ['cloze-typing'], label: 'e2e spring' });
        await p.waitForSelector('.qz-card', { timeout: 15000 });
        const st = await p.evaluate(async () => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); return d ? { cur: d.cur, qid: d.questions[d.cur].questionId } : null; });
        if (!st || st.qid !== qid) { res[qid] = 'plan:' + (st && st.qid); continue; }
        await p.fill('#qz-input', 'sprung');
        await p.click('[data-qz="check"]'); await p.waitForSelector('[data-qz="next"]', { timeout: 5000 });
        res[qid] = await p.evaluate(async i => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); const a = d.answers[i]; return a && a.result ? a.result.correct : null; }, st.cur);
        await p.click('[data-qz="next"]'); await p.waitForTimeout(400);
      }
      ok('[full] spring 例句填空輸入 sprung 判定正確', SPRING.every(id => res[id] === true), JSON.stringify(res));
      await p.waitForTimeout(400);
    }
    // 第三輪待查：做過 13 種題型及大量例句填空後，學習計畫指定 spring S004 例句填空仍可出題 (v0.9.0 起常駐回歸)
    {
      const r = await planQuiz(p, base, ['CEEC108-L1-0819-S004'], ['cloze-typing']);
      ok('[full] 大量作答後指定 spring S004 例句填空可出題', r.qs && r.qs.length === 1 && r.qs[0].qid === 'Q-CEEC108-L1-0819-S004-CTD01', JSON.stringify(r.error || r.qs));
      const r2 = await planQuiz(p, base, ['CEEC108-L4-0236-S001', 'CEEC108-L6-0255-S005', 'CEEC108-L3-0256-S001']);
      ok('[full] 大量作答後指定第三輪字義 (混合題型) 可出題', r2.qs && r2.qs.length === 3 && r2.att && r2.att.correct === 3, JSON.stringify(r2.error || r2.qs));
    }
    // 錯題本：剛才每種題型第 1 題答錯
    const err = await p.evaluate(async () => {
      const S = await import('/highschoolvocab6000/js/quiz/qstore.js'); const N = await import('/highschoolvocab6000/js/quiz/notebook.js');
      const set = N.activeErrorSet(N.bySense(S.allResults()), S.getNotes());
      return set ? set.size : -1;
    }).catch(e => 'err ' + e.message);
    ok('[full] 錯題本收錄答錯字義', typeof err === 'number' && err >= 13, err);
    await p.goto(base + '#/my?tab=errors'); await p.waitForTimeout(900);
    const ebText = await p.locator('main').innerText();
    ok('[full] 錯題本頁面顯示錯題', !/目前沒有錯題/.test(ebText) && p.errs.length === 0, ebText.slice(0, 80).replace(/\s+/g, ' '));
    // Phase 2.1：多義詞形的英翻中附語境句 (作答前標示目標字、不顯示翻譯；作答後顯示翻譯)
    {
      await p.evaluate(async c => (await import('/highschoolvocab6000/js/quiz/qsettings.js')).setQz('lastConfig', c), { mode: 'custom', types: ['meaning-choice'], size: 5, years: [1], style: 'practice', timing: 'none' });
      await p.goto(base + '#/'); await p.goto(base + '#/quiz');
      await p.locator('[data-qa="start"]').click();
      await p.waitForSelector('.qz-card', { timeout: 15000 });
      const pre = await p.evaluate(async () => {
        const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft();
        const ctxIdx = d.questions.findIndex(q => q.context && q.context.sentence);
        return { ctxIdx, ci: d.questions[0].correctIndex, hasCtx0: !!(d.questions[0].context), hl: !!document.querySelector('.qz-card .qz-sent .qz-hl'), trans: !!document.querySelector('.qz-card .qz-trans') };
      });
      ok('[full] 多義詞形英翻中附語境句', pre.ctxIdx >= 0, JSON.stringify(pre));
      if (pre.hasCtx0) {
        ok('[full] 語境句作答前標示目標字、不顯示翻譯', pre.hl && !pre.trans, JSON.stringify(pre));
        if (SHOTS) await p.screenshot({ path: join(SHOTS, 'desktop-light-quiz-meaning-choice-context.png') });
        await p.click(`[data-opt="${pre.ci}"]`); await p.click('[data-qz="check"]'); await p.waitForSelector('[data-qz="next"]', { timeout: 5000 });
        const post = await p.evaluate(() => !!document.querySelector('.qz-card .qz-trans'));
        ok('[full] 語境句作答後顯示翻譯', post);
        if (SHOTS) await p.screenshot({ path: join(SHOTS, 'desktop-light-feedback-meaning-choice-context.png') });
      }
      // 其餘題目全部答對，完成這份測驗 (不留下未完成的草稿)
      for (let k = 0; k < 20; k++) {
        const st = await p.evaluate(async () => { const d = (await import('/highschoolvocab6000/js/quiz/qstore.js')).peekDraft(); return d ? { ci: d.questions[d.cur].correctIndex, done: !!d.answers?.[d.cur]?.result } : null; });
        if (!st) break;
        if (await p.locator('[data-qz="next"]').count()) { await p.click('[data-qz="next"]'); await p.waitForTimeout(120); continue; }
        await p.click(`[data-opt="${st.ci}"]`); await p.click('[data-qz="check"]'); await p.waitForSelector('[data-qz="next"]', { timeout: 5000 });
      }
      await p.waitForTimeout(400);
    }
    // 混合題型
    const mix = await runQuiz(p, base, { mode: 'mixed', types: TYPES, size: 40 }, { wrongFirst: false });
    const mixTypes = new Set(mix.seen.map(x => x.type));
    ok('[full] 混合題型測驗涵蓋多種題型', mixTypes.size >= 10, [...mixTypes].join(','));
    const msids = mix.seen.flatMap(x => (x.pairs.length ? x.pairs : [x.sid]));
    ok('[full] 混合測驗同一字義不重複', new Set(msids).size === msids.length);
    const dgs = mix.seen.map(x => x.dg).filter(Boolean);
    ok('[full] 混合測驗 dedupeGroup 不重複', new Set(dgs).size === dgs.length);
    ok('[full] 混合測驗全部答對計分正確', mix.att && mix.att.correct === mix.att.n, JSON.stringify(mix.att));
    // 指定級別範圍 (官方 Level 6)
    const l6 = await runQuiz(p, base, { mode: 'mixed', types: TYPES, size: 15, years: [6] }, { wrongFirst: false });
    const lv = l6.seen.flatMap(x => (x.pairs.length ? x.pairs : [x.sid])).map(s => s.split('-')[1]);
    ok('[full] 指定 Level 6 範圍只出 Level 6', lv.length > 0 && lv.every(x => x === 'L6'), [...new Set(lv)].join(','));
    // 熟字僻義範圍：只出 confirmed 字義
    const rs = await runQuiz(p, base, { mode: 'custom', types: ['rare-sense'], size: 10, kinds: 'extended' }, { wrongFirst: false });
    const rare = await p.evaluate(async sids => { const D = (await import('/highschoolvocab6000/js/data.js')).getData(); return sids.every(s => D.senseById.get(s).kind === 'extended'); }, rs.seen.map(x => x.sid));
    ok('[full] 熟字僻義題只用已確認熟字僻義字義', rs.seen.length > 0 && rare, rs.seen.length);
    // 錯題重測 (同一字義重新出題)
    const wrongIds = await p.evaluate(async () => { const S = await import('/highschoolvocab6000/js/quiz/qstore.js'); return S.allAttempts().filter(a => a.graded.some(g => !g.correct)).flatMap(a => a.questions.filter((q, i) => !a.graded[i].correct).flatMap(q => q.pairs ? q.pairs.map(x => x.senseId) : [q.senseId])); });
    ok('[full] 有可重測的錯題字義', wrongIds.length >= 13, wrongIds.length);
    // 備份→清除→還原：測驗紀錄、錯題 (含 derived 題 ID) 都保留
    const br = await p.evaluate(async () => {
      const B = await import('/highschoolvocab6000/js/backup.js'); const S = await import('/highschoolvocab6000/js/quiz/qstore.js');
      const before = { attempts: S.allAttempts().length, results: S.allResults().length };
      const obj = await B.buildBackup();
      await S.clearAll();
      const cleared = S.allAttempts().length;
      const pp = await B.parseBackup(JSON.parse(JSON.stringify(obj)));
      if (!pp.ok) return { error: pp.error };
      await B.applyBackup(pp, 'replace');
      const ids = S.allAttempts().flatMap(a => a.questions.map(q => q.questionId));
      return { format: obj.format, before, cleared, after: { attempts: S.allAttempts().length, results: S.allResults().length }, derivedIds: ids.filter(x => /D\d{2}$/.test(x)).length };
    });
    ok('[full] 備份還原保留測驗紀錄及題目 ID', br.before && br.cleared === 0 && br.after.attempts === br.before.attempts && br.after.results === br.before.results && br.derivedIds > 0, JSON.stringify(br));
    // 版面截圖 (深色)
    if (SHOTS) {
      await setTheme(p, 'dark');
      await runQuiz(p, base, { mode: 'custom', types: ['polysemy'], size: 3 }, { shot: { type: 'polysemy', path: join(SHOTS, 'desktop-dark-quiz-polysemy.png'), feedback: join(SHOTS, 'desktop-dark-feedback-polysemy.png') } });
      await p.goto(base + '#/quiz?tab=history'); await p.waitForTimeout(700); await p.screenshot({ path: join(SHOTS, 'desktop-dark-quiz-history.png') });
      await setTheme(p, 'light');
    }
    await p.context().close();

    /* 手機 (Chromium 模擬 iPhone 13 尺寸；不等於 iPhone 實機) */
    const m = await page(browser, { ...devices['iPhone 13'] });
    await boot(m, base);
    await m.goto(base + '#/quiz'); await m.waitForTimeout(900);
    const grid = await m.evaluate(() => { const kv = document.querySelector('.qz-summary .fc-sum-kv'); if (!kv) return null; const cs = getComputedStyle(kv); const items = [...kv.children].filter(x => getComputedStyle(x).display !== 'none'); const start = document.querySelector('.qz-summary .fc-start'); const sum = document.querySelector('.qz-summary'); return { cols: cs.gridTemplateColumns.split(' ').length, items: items.length, startW: Math.round(start.getBoundingClientRect().width), sumW: Math.round(sum.getBoundingClientRect().width) }; });
    ok('[mobile] 有題目時測驗摘要仍為 2×2、全寬主按鈕', grid && grid.cols === 2 && grid.items === 4 && grid.startW >= grid.sumW - 30, JSON.stringify(grid));
    for (const theme of ['light', 'dark']) {
      await setTheme(m, theme);
      for (const t of ['gsat-mock', 'matching', 'listen-spell', 'pos-choice']) {
        const r = await runQuiz(m, base, { mode: 'custom', types: [t], size: 3 }, { shot: SHOTS ? { type: t, path: join(SHOTS, `phone-${theme}-quiz-${t}.png`), feedback: join(SHOTS, `phone-${theme}-feedback-${t}.png`) } : null });
        const over = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        ok(`[mobile-${theme}] ${t} 作答完成且無水平捲動`, r.att && over <= 1, `${over}px ${JSON.stringify(r.att)}`);
      }
      if (SHOTS) { await m.goto(base + '#/quiz'); await m.waitForTimeout(700); await m.screenshot({ path: join(SHOTS, `phone-${theme}-quiz-setup.png`) }); }
    }
    ok('[mobile] 無頁面錯誤', !m.errs.length, m.errs.slice(0, 2).join(' | '));
    await m.context().close();
  });

  await browser.close();
  if (!args.keep) ['partial', 'full'].forEach(n => rmSync(`/tmp/v6k-p2-${n}`, { recursive: true, force: true }));
  const failed = results.filter(r => !r.pass);
  writeFileSync('/tmp/v6k-phase2-quiz-results.json', JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} 通過`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
