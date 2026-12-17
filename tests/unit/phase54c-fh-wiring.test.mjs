/* 單元測試 (原始碼檢查＋抽出函式執行)：Phase 5.4C Final Hardening 接線守門 (ChatGPT fe0299c 複驗 F54C-01～05)
   行為由 tests/e2e/phase5-4c.mjs (--only hard) 在真實瀏覽器驗收；本檔確保接線不被靜默拿掉 (變異測試用)。
   - F54C-02：新草稿 revision 高於舊草稿並立即寫入；其他分頁的舊測驗在槽內換成另一份時停止作答 (不寫回覆蓋)
   - F54C-03：資料事件計數 (測驗紀錄、審查決定、教師題庫、我的單字本)；環境摘要涵蓋語音、離線、題型政策、題庫索引、教師題庫、審查決定
   - F54C-04：確認綁定 source／target／資料狀態，離開原頁面不簽發；消費後及非指定題型交接都作廢其他確認；無效／不支援題型不開始
   - F54C-05：自選題型交接開始的測驗標示「自選題型練習」 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';

const src = rel => readFileSync(join(ROOT, rel), 'utf8');
const quiz = src('js/views/quiz.js');
const pe = src('js/views/practice-entry.js');
const runner = src('js/quiz/runner.js');
const fnBody = (s, head) => { const i = s.indexOf(head); assert.ok(i >= 0, head); let d = 0, j = s.indexOf('{', i + head.length); for (let k = j; k < s.length; k++) { if (s[k] === '{') d++; else if (s[k] === '}' && --d === 0) return s.slice(i, k + 1); } return s.slice(i); };
const consumer = quiz.slice(quiz.indexOf("if (h && h.mode === 'plan'"), quiz.indexOf("if (h && h.mode === 'weakness' && h.from === 'analytics'"));

test('F54C-02：begin 的新草稿 revision 起點＝槽內及記憶體中舊草稿的最大值，交給作答後立即寫入 IndexedDB', () => {
  const b = fnBody(quiz, 'function begin(questions, c, { seed, label, retakeOf })');
  const old = b.indexOf('const old = slotDraft()');
  const mk = b.indexOf('newDraft(');
  const rev = b.indexOf('d.rev = nextRevBase(old, draft)');
  const run = b.indexOf('runDraft(draft)');
  const flush = b.indexOf('qstore.flushDraft()');
  assert.ok(old >= 0 && mk > old && rev > mk && run > rev && flush > run, 'old → newDraft → rev → runDraft → flush');
  assert.doesNotMatch(b, /await /, 'begin 沒有 await');
});

test('F54C-02：作答中分頁收到草稿槽變更：槽內沒有草稿或已是另一份 → 停止作答 (不寫回)；顯示「其他分頁已開始新的測驗」', () => {
  const h = runner.slice(runner.indexOf("evt.type === 'draft-external'"), runner.indexOf("evt.type === 'external' && evt.reason === 'submit'"));
  assert.match(h, /if \(!d \|\| d\.attemptId !== draft\.attemptId\) \{/);
  assert.match(h, /if \(!lockedByOther\) \{ lockedByOther = true; replaced = !!d; stopTimer\(\);/, '換成另一份也鎖定 (不只是被清除)');
  assert.match(runner, /if \(lockedByOther && replaced\) \{[\s\S]{0,200}其他分頁已開始新的測驗/);
  assert.match(fnBody(runner, 'function onPageHide()'), /!lockedByOther/, '鎖定後離開也不寫回');
});

test('F54C-01／02：startFrom 對話框之後、題庫載入之後都核對請求仍有效 (離開頁面或新的開始請求)', () => {
  const body = fnBody(quiz, 'async function startFrom(c, plan = {})');
  assert.match(body, /const tok = \+\+startSeq;/);
  assert.match(body, /const alive = \(\) => !destroyed && tok === startSeq;/);
  assert.match(body, /if \(v !== 'ok' \|\| !alive\(\)\) return;/, '對話框之後');
  const load = body.indexOf('await bank.loadTypes(');
  assert.match(body.slice(load, load + 400), /if \(!alive\(\)\) return;/, '題庫載入之後');
  const sc = fnBody(quiz, 'async function smartConfirm()');
  assert.match(sc, /if \(v !== 'ok' \|\| !alive\(\)\) return;/);
  assert.match(sc, /const env0 = envStamp\(\);[\s\S]*computeSmart\(/, '重算前記下環境摘要');
});

test('F54C-02／03：開始邊界的草稿槽核對結果不通過就不開始 (一般開始與智慧開始)', () => {
  const body = fnBody(quiz, 'async function startFrom(c, plan = {})');
  assert.match(body, /const gate = draftGate\(seen, qstore\.peekDraft\(\), \{ elsewhere: d => qstore\.ownedElsewhere\(d\) \}\);\s*if \(!gate\.ok\) \{ renderTab\(\); draftStop\(gate\.reason\); return; \}/);
  const sc = fnBody(quiz, 'async function smartConfirm()');
  assert.match(sc, /const gate = draftGate\(seen, qstore\.peekDraft\(\), \{ elsewhere: d => qstore\.ownedElsewhere\(d\) \}\);\s*if \(!gate\.ok\) \{ s\.phase = 'preview'; renderSmart\(\); draftStop\(gate\.reason\); return; \}/);
  /* R-1 複驗 (a415d5d HOLD)：重算期間狀態改變後的重新預覽改用新的快照及現在時間 (不再把舊的 asOf 傳下去) */
  assert.match(sc, /if \(liveStale\(live, asOf, env0\)\) \{ smartChanged\(s, gen, null\); return; \}/);
});

test('F54C-03：環境／資料摘要涵蓋語音、離線、題型政策、題庫索引、教師題庫、審查決定及資料事件；資料事件計數不算草稿與回報', () => {
  const e = fnBody(quiz, 'function envStamp()');
  for (const k of ['speechOK', 'navigator.onLine === false', 'bank.typePolicy()', 'ix.generator', 'ix.lexiconSha256', 'qstore.getBanks()', 'reviewedAt', 'dataRev']) assert.ok(e.includes(k), k);
  assert.match(quiz, /qstore\.subscribe\(evt => \{ if \(!\['draft', 'draft-external', 'reports'\]\.includes\(evt\.type\)\) dataRev\+\+; \}\)/);
  assert.match(quiz, /mine\.subscribe\(\(\) => \{ dataRev\+\+; \}\)/);
  assert.match(fnBody(quiz, 'async function smartInputs('), /engine54 = E;/, '學習紀錄版本來源');
});

test('F54C-04：確認只在仍在原頁面時簽發，並綁定 source／交接目標／資料狀態；消費端以相同目標與目前資料狀態核對', () => {
  const fn = pe.slice(pe.indexOf('export async function confirmCustom'), pe.indexOf('export async function confirmWeakness'));
  const route = fn.indexOf('if (routeOf() !== route) return null;');
  const issue = fn.indexOf('issueIntent(');
  assert.ok(route > 0 && issue > route, '離開原頁面 (舊 callback) 不簽發');
  assert.match(fn, /issueIntent\(\{ senseIds: ids, types: v, size, policy: intentPolicy\(v\), source, target: INTENT_TARGET, data: dataStamp\(\) \}\)/);
  const cc = fnBody(pe, 'export function consumeCustomIntent(');
  assert.match(cc, /source: h && typeof h\.source === 'string' \? h\.source : null, target: INTENT_TARGET, data: dataStamp\(\)/);
  const ds = fnBody(pe, 'export function dataStamp()');
  for (const k of ['ix.generator', 'ix.lexiconSha256', 'getReviews()', 'reviewedAt', 'getBanks()']) assert.ok(ds.includes(k), k);
});

test('F54C-04：交接分類共用 handoffKind；無效、不支援題型不開始；消費後、非指定題型交接及自動學習計畫都作廢其他確認', () => {
  assert.match(quiz, /if \(!\(h && h\.mode === 'plan'\)\) clearIntents\(\);/, '非學習計畫交接 (錯題重測、弱點等) 作廢確認');
  assert.match(consumer, /const hk = handoffKind\(h, t => !!TYPE_BY_KEY\[t\], HANDOFF_UNSUPPORTED\);/);
  assert.match(consumer, /if \(hk\.kind === 'unsupported'\) \{\s*clearIntents\(\);[\s\S]*?return;\s*\}/);
  assert.match(consumer, /if \(hk\.kind === 'invalid'\) \{\s*clearIntents\(\);[\s\S]*?h2Recover\([\s\S]*?return;\s*\}/);
  assert.match(consumer, /const chk = consumeCustomIntent\(h, ty\);\s*clearIntents\(\);\s*if \(!chk\.ok\) \{ renderTab\(\); h2Recover\(h, ids, ty, size, chk\.reason\); return; \}/);
  const typed = consumer.slice(consumer.indexOf("if (hk.kind === 'typed')"));
  assert.match(typed, /exactTypes: true, recover: \{ h, ids, ty, size \}/);
  const auto = typed.slice(typed.indexOf('/* Phase 5.1a (H-2)'));
  assert.match(auto, /^[^]*?clearIntents\(\);\s*const c = sanitizeConfig\(\{ \.\.\.defaultConfig\(\), mode: 'mixed'/, '自動學習計畫也作廢確認');
  assert.match(quiz, /export function queueQuiz[\s\S]{0,200}const target = QUEUED_HASH;/, '交接目標與確認的目標一致');
});

test('F54C-05：自選題型交接開始的測驗標示「自選題型練習」(保留來源名稱)，不是「學習計畫測驗」', () => {
  const m = quiz.match(/const customLabel = (label => \(label \? `自選題型練習 \(\$\{String\(label\)\.slice\(0, 60\)\}\)` : '自選題型練習'\));/);
  assert.ok(m, 'customLabel');
  const customLabel = (0, eval)(m[1]);
  assert.equal(customLabel(''), '自選題型練習');
  assert.equal(customLabel(undefined), '自選題型練習');
  assert.equal(customLabel('錯題字義'), '自選題型練習 (錯題字義)');
  const typed = consumer.slice(consumer.indexOf("if (hk.kind === 'typed')"), consumer.indexOf('/* Phase 5.1a (H-2)'));
  assert.match(typed, /label: customLabel\(h\.label\)/);
  assert.doesNotMatch(typed, /學習計畫測驗/);
});
