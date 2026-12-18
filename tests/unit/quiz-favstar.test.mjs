/* 單元測試：測驗個別字義星星收藏 (沿用 GSAT Vocabulary Lab v8.2.3 的做法)
   FS01 題庫稽核：每個選項／配對記錄的字義 ID 都存在於字庫；正解選項的字義 ID 等於題目字義 (不依拼字推測)
   FS02 作答中 (run) 完全不輸出星星：開啟 favStars 與否輸出逐字相同 (不洩漏答案)
   FS03 答案公布後 (feedback／review)：只有記錄了有效字義 ID 的選項有星星，星星與選項按鈕並列 (不巢狀)
   FS04 沒有開啟 favStars 的呼叫端 (其他頁面) 輸出不變；配對題正確配對、同詞條其他字義各有星星
   FS05 無效／已停止使用的字義 ID 不顯示星星；字義說明用半形括號
   FS06 靜態保證：收藏沿用 senseStates.fav (store.applyChange)、不新增儲存鍵；事件名稱屬於本站命名空間；
        學習紀錄程式 (store／backup／qstore／srs／ids／namespace) 不修改 (Phase 5 基準保存檢查)
   FS07 撰寫題誘答 (Howard 2026-12-18)：沒有字義 ID 的英文誘答只在拼字與「一個」官方詞條完全相同時有詞條星星
        (收藏整個詞條，entryStates.fav) 與字庫字義；變化形、對應多個詞條、中文選項、詞性標籤不顯示；作答中不輸出 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

installDiskFetch(ROOT);
const D = await import('../../js/data.js');
const bank = await import('../../js/quiz/bank.js');
const B = await import('../../js/quiz/builder.js');
const R = await import('../../js/quiz/render.js');
const F = await import('../../js/favstar.js');
await D.loadData();
const data = D.getData();
await bank.loadBase();
const TYPES = ['meaning-choice', 'word-choice', 'spelling', 'cloze-choice', 'cloze-typing', 'listening', 'listen-spell', 'pos-choice', 'polysemy', 'rare-sense', 'preposition', 'gsat-mock'];
await bank.loadTypes([...TYPES, 'matching'], [1, 2, 3, 4, 5, 6]);

const read = f => readFileSync(join(ROOT, f), 'utf8');
const raw = q => (q && typeof q.get === 'function' ? q.get() : q);
function bankOf(t) {
  const qs = t === 'gsat-mock' ? bank.mockAll() : (bank.autoQuestionsOf(t) || []).map(raw);
  return qs.filter(q => q && bank.usable(q));
}
/* 與作答時相同的題目快照 (選項順序打亂時字義 ID 跟著選項移動) */
let seed = 1;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
function runtime(q, pos) { return B.placeAnswer(B.snapshot(q), pos, rnd); }
function matchingRuntime(q) {
  return { questionId: q.questionId, type: 'matching', questionType: 'matching', senseId: q.pairs[0].senseId, options: [],
    pairs: q.pairs.map(p => ({ senseId: p.senseId, entryId: p.entryId, word: p.word, pos: p.pos, meaning: p.meaning })), meaningOrder: [2, 0, 3, 1], leftOrder: [1, 3, 0, 2] };
}
const ON = { data, favStars: true }, OFF = { data };
const starCount = html => (html.match(/class="fav-star/g) || []).length;
const ans = (q, value) => ({ value, checked: true, result: { correct: value === q.correctIndex, outcome: value === q.correctIndex ? 'correct' : 'wrong' } });

const ALL = Object.fromEntries(TYPES.map(t => [t, bankOf(t)]));
const Qv = await import('../../js/quiz/qview.js');
/* 每個選項應有的星星：有效字義 ID → 's:<senseId>'；拼字對應唯一官方詞條的誘答 → 'e:<entryId>'；其他 → null */
const expectStar = (q, o) => (o.senseId ? (data.senseById.has(o.senseId) ? 's:' + o.senseId : null) : (Qv.optionEntryId(data, q, o) ? 'e:' + Qv.optionEntryId(data, q, o) : null));
const MATCH = bank.matchingSets();

test('FS01 題庫稽核：選項與配對記錄的字義 ID 都存在於字庫，正解選項的字義 ID＝題目字義', t => {
  const bad = [];
  const cover = {};
  for (const [type, qs] of Object.entries(ALL)) {
    const c = cover[type] = { questions: qs.length, options: 0, starred: 0 };
    qs.forEach(q => (q.options || []).forEach(o => {
      c.options++;
      if (!o.senseId) return;
      if (!data.senseById.has(o.senseId)) bad.push(`${q.questionId} 選項 ${o.text} → ${o.senseId} 不在字庫`);
      else c.starred++;
      if (o.text === q.correctAnswer && o.senseId !== q.senseId) bad.push(`${q.questionId} 正解選項字義 ${o.senseId} ≠ 題目 ${q.senseId}`);
    }));
  }
  MATCH.forEach(q => q.pairs.forEach(p => { if (!data.senseById.has(p.senseId)) bad.push(`${q.questionId} 配對 ${p.word} → ${p.senseId}`); }));
  assert.deepEqual(bad, []);
  assert.ok(Object.values(ALL).some(qs => qs.length), '題庫有題目');
  // 自動題型 (英翻中、中翻英、聽音辨義) 每個選項都記錄了字庫字義 ID
  for (const type of ['meaning-choice', 'word-choice', 'listening']) if (cover[type].options) assert.equal(cover[type].starred, cover[type].options, type);
  assert.equal(cover['pos-choice'].starred, 0, '詞性辨識的選項是詞性，不是字義');
  t.diagnostic(JSON.stringify(cover));
});

test('FS02 作答中 (run) 完全不輸出星星：開啟 favStars 與否輸出逐字相同', () => {
  let n = 0;
  for (const qs of Object.values(ALL)) for (const q0 of qs) {
    const q = runtime(q0, n % 4);
    for (const a of [null, { value: 0 }, { value: 'abc' }]) {
      const on = R.stemHTML(q, a, 'run', ON) + R.optionsHTML(q, a, 'run', ON);
      assert.equal(on, R.stemHTML(q, a, 'run', OFF) + R.optionsHTML(q, a, 'run', OFF), q.questionId);
      assert.ok(!/fav-star|data-fav-sid|收藏字義/.test(on), q.questionId);
    }
    n++;
  }
  for (const q0 of MATCH) {
    const q = matchingRuntime(q0);
    const on = R.optionsHTML(q, { value: [0, 1, null, null] }, 'run', ON);
    assert.equal(on, R.optionsHTML(q, { value: [0, 1, null, null] }, 'run', OFF));
    assert.ok(!/fav-star/.test(on));
  }
  assert.ok(n > 0);
});

test('FS03 答案公布後：有效字義 ID 的選項有字義星星、對應官方詞條的誘答有詞條星星，星星與選項按鈕並列 (不巢狀)，順序跟著選項', () => {
  for (const qs of Object.values(ALL)) for (const q0 of qs) {
    if (!q0.options || !q0.options.length) continue;
    const q = runtime(q0, (q0.questionId.length + 1) % 4);
    const exp = q.options.map(o => expectStar(q, o));
    for (const mode of ['feedback', 'review']) {
      const html = R.optionsHTML(q, ans(q, (q.correctIndex + 1) % 4), mode, ON);
      assert.equal(starCount(html), exp.filter(Boolean).length, q.questionId);
      assert.equal(/class="qz-options has-stars"/.test(html), exp.some(Boolean), q.questionId);
      // 每顆星星緊接在對應選項按鈕之後 (兩個並列的按鈕；選項按鈕內沒有星星)
      const opts = [...html.matchAll(/<button type="button" class="qz-opt[^"]*"[^>]*data-opt="(\d)"[\s\S]*?<\/button>(<button type="button" class="fav-star qz-opt-star" data-fav-(sid|entry)="([^"]*)")?/g)];
      assert.equal(opts.length, q.options.length, q.questionId);
      opts.forEach(m => {
        assert.equal(m[2] ? (m[3] === 'entry' ? 'e:' : 's:') + m[4] : null, exp[Number(m[1])], `${q.questionId} 選項 ${m[1]}`);
        assert.ok(!/fav-star/.test(m[0].slice(0, m[0].indexOf('</button>'))), '星星不在選項按鈕裡面');
      });
    }
  }
});

test('FS04 其他頁面 (沒有開啟 favStars) 輸出不變；配對題正確配對、同詞條其他字義各有星星', () => {
  const q0 = ALL['word-choice'][0] || ALL['meaning-choice'][0];
  const q = runtime(q0, 2);
  const off = R.optionsHTML(q, ans(q, 0), 'review', OFF);
  assert.ok(!/fav-star|qz-opt-wrap|has-stars/.test(off));
  assert.ok(!/fav-star/.test(R.explainHTML(q, ans(q, 0), OFF)));
  // 同一詞條的其他字義：每個字義一顆星星
  const multi = Object.values(ALL).flat().find(x => (data.byId.get(data.senseToEntry.get(x.senseId)) || { senses: [] }).senses.length >= 3);
  assert.ok(multi, '找得到多義詞條的題目');
  const rq = runtime(multi, 0);
  const rel = data.byId.get(data.senseToEntry.get(rq.senseId)).senses.filter(s => s.senseId !== rq.senseId);
  const exp = R.explainHTML(rq, ans(rq, rq.correctIndex), ON);
  const relHtml = exp.slice(exp.indexOf('qz-related'));
  assert.equal(starCount(relHtml), rel.length);
  rel.forEach(s => assert.ok(relHtml.includes(`data-fav-sid="${s.senseId}"`), s.senseId));
  assert.ok(!relHtml.includes(`data-fav-sid="${rq.senseId}"`), '不含本題字義');
  // 配對題正確配對：每組一顆
  if (MATCH.length) {
    const mq = matchingRuntime(MATCH[0]);
    const html = R.optionsHTML(mq, { value: [0, 2, 1, null], result: { pairs: [{ ok: true }, { ok: false }, { ok: false }, { ok: false }] } }, 'review', ON);
    const key = html.slice(html.indexOf('qz-match-key'));
    assert.equal(starCount(key), 4);
    mq.pairs.forEach(p => assert.ok(key.includes(`data-fav-sid="${p.senseId}"`)));
    assert.equal(starCount(html.slice(0, html.indexOf('qz-match-key'))), 0, '作答欄位本身沒有星星');
  }
});

test('FS05 無效或已停止使用的字義 ID 不顯示星星；字義說明用半形括號、第二人稱用「妳」', () => {
  assert.equal(F.isValidSense(data, 'CEEC108-L1-9999-S001'), false);
  assert.equal(F.isValidSense(data, ''), false);
  assert.equal(F.isValidSense(data, null), false);
  assert.equal(F.starHTML(data, 'CEEC108-L1-9999-S001', 'x'), '');
  const q0 = ALL['word-choice'][0] || ALL['meaning-choice'][0];
  const q = runtime(q0, 1);
  const fake = { ...q, options: q.options.map((o, i) => (i === q.correctIndex ? o : { ...o, senseId: 'CEEC108-L1-9999-S00' + i })) };
  const html = R.optionsHTML(fake, ans(fake, q.correctIndex), 'review', ON);
  assert.equal(starCount(html), 1, '只有正解 (有效字義) 有星星');
  const label = html.match(/aria-label="(收藏字義：[^"]*)"/)[1];
  assert.match(label, /^收藏字義：.+\(.+\).+/);
  assert.ok(!/[（）你您]/.test(html));
  assert.match(html, /title="加入單字本"|title="已收藏\(再點一下取消\)"/);
});

test('FS06 靜態保證：收藏沿用 senseStates.fav、不新增儲存鍵；主要按鈕與星星共用 favstar.toggle', () => {
  const fav = read('js/favstar.js');
  assert.match(fav, /\{ kind: 'sense', id: sid, entryId: eid \|\| undefined, fav: on \}/);
  assert.match(fav, /\{ kind: 'entry', id: eid, fav: on \}/, '詞條星星沿用 entryStates.fav');
  assert.match(fav, /store\.applyChange\(\[op\], label\)/);
  assert.match(fav, /await confirmSaved\(kind, id, on\)/, '確認寫入後才顯示成功');
  assert.match(fav, /store\.restore\(res\.before/);
  const favCode = fav.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(favCode, /localStorage|indexedDB|lsSet|caches|BroadcastChannel|'readwrite'|\.put\(/, '只讀回確認，不自行寫入儲存');
  assert.match(F.EVENT, /^vocab6000:/, '事件名稱屬於本站');
  for (const f of ['js/quiz/runner.js', 'js/quiz/results.js']) {
    const src = read(f);
    assert.match(src, /favstar\.toggle\(/, f);
    assert.match(src, /favStars: true/, f);
    assert.match(src, /closest\('\[data-fav-sid\], \[data-fav-entry\]'\)\) return;/, f + '：點星星不觸發作答或其他按鈕');
    assert.doesNotMatch(src, /fav: on \}\], on \? '收藏字義'/, f + '：不再另外寫收藏');
  }
  assert.match(read('js/app.js'), /favstar\.install\(\)/);
  const css = read('css/quiz.css');
  assert.match(css, /\.fav-star \{[^}]*width: 44px; height: 44px;/, '可點範圍 44×44');
  assert.match(css, /@media print \{[\s\S]*\.fav-star \{ display: none !important; \}/, '列印時隱藏');
  // 學習紀錄程式完全不修改：收藏只經由 store 既有介面
  for (const f of ['js/store.js', 'js/backup.js', 'js/quiz/qstore.js', 'js/ids.js', 'js/namespace.js']) assert.doesNotMatch(read(f), /favstar/, f);
});

test('FS07 撰寫題誘答：只有拼字與唯一官方詞條完全相同的英文誘答有詞條星星與字庫字義', t => {
  const byWord = w => [...data.byId.values()].find(e => e.headword === w);
  const q0 = ALL['gsat-mock'].find(q => q.options.some((o, i) => i !== q.correctIndex && !o.senseId && Qv.optionEntryId(data, q, o)));
  assert.ok(q0, '找得到有詞條誘答的學測模擬題');
  const q = runtime(q0, 0);
  const i = q.options.findIndex((o, k) => k !== q.correctIndex && !o.senseId && Qv.optionEntryId(data, q, o));
  const eid = Qv.optionEntryId(data, q, q.options[i]);
  // 作答中：沒有字庫字義、沒有星星 (FS02 已逐題比對)；答案公布後才有
  assert.ok(!/qz-entry-gloss|data-fav-entry/.test(R.optionsHTML(q, null, 'run', ON)));
  const html = R.optionsHTML(q, ans(q, i), 'feedback', ON);
  const wrap = html.split('<div class="qz-opt-wrap">')[i + 1];
  assert.match(wrap, new RegExp(`data-fav-entry="${eid}"`));
  assert.match(wrap, /class="d qz-entry-gloss"/, '誘答下方顯示字庫字義');
  if (q.options[i].rationaleZh) assert.ok(wrap.includes(q.options[i].rationaleZh.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').slice(0, 6)), '原本的誘答解析保留');
  assert.match(wrap, /aria-label="收藏詞條：[^"]+"/);
  assert.match(wrap, /title="加入單字本\(整個詞條\)"|title="已收藏\(再點一下取消\)"/);
  // 沒有開啟 favStars 的頁面：字庫字義照樣顯示，但沒有星星
  const off = R.optionsHTML(q, ans(q, i), 'review', OFF);
  assert.match(off, /qz-entry-gloss/);
  assert.ok(!/fav-star|data-fav-entry/.test(off));
  // 對應規則：完全相同拼字才算；變化形、對應兩個以上詞條、中文、詞性標籤、有效字義 ID 都不對應
  const remind = byWord('remind');
  assert.equal(Qv.optionEntryId(data, q, { text: 'remind' }), remind.entryId);
  assert.equal(Qv.optionEntryId(data, q, { text: ' Remind ' }), remind.entryId, '不分大小寫、前後空白');
  assert.equal(Qv.optionEntryId(data, q, { text: 'reminded' }), null, '不猜變化形');
  assert.equal(Qv.optionEntryId(data, q, { text: '提醒' }), null);
  assert.equal(Qv.optionEntryId(data, q, { text: 'v.' }), null);
  assert.equal(Qv.optionEntryId(data, q, { text: 'remind', senseId: remind.senses[0].senseId }), null, '有字義 ID 時用字義星星');
  assert.equal(Qv.optionEntryId(data, q, { text: 'remind', senseId: 'CEEC108-L1-9999-S001' }), null, '失效的字義 ID 不改猜詞條');
  // 詞頭是組合寫法 (argue(argument)) 時用詞形對應，字庫字義只列這個詞形的字義
  const argue = Qv.optionEntryId(data, q, { text: 'argue' });
  if (argue) {
    const g = Qv.entryGlossText(data, argue, 9, 'argue');
    assert.ok(g && !/論點/.test(g), g);
  }
  // 對應到兩個以上詞條的拼字不顯示
  const idx = new Map();
  for (const e of data.byId.values()) for (const w of [e.headword, ...(e.forms || []).map(f => f.text)]) {
    const k = String(w || '').trim().toLowerCase(); if (!/^[a-z][a-z'.\- ]*$/.test(k)) continue;
    (idx.get(k) || idx.set(k, new Set()).get(k)).add(e.entryId);
  }
  const amb = [...idx].find(([, v]) => v.size > 1);
  assert.ok(amb, '有對應多個詞條的拼字');
  assert.equal(Qv.optionEntryId(data, q, { text: amb[0] }), null, amb[0]);
  // 涵蓋：詞性辨識、多義字、熟字僻義沒有詞條星星
  const cover = {};
  for (const [type, qs] of Object.entries(ALL)) cover[type] = qs.reduce((n, x) => n + (x.options || []).filter(o => Qv.optionEntryId(data, x, o)).length, 0);
  for (const type of ['pos-choice', 'polysemy', 'rare-sense', 'meaning-choice', 'word-choice', 'listening']) assert.equal(cover[type] || 0, 0, type);
  t.diagnostic(JSON.stringify(cover));
});

test('FS08 favstar 詞條星星：只接受官方詞條，狀態來自 entryStates (isEntryFav)', () => {
  const e = [...data.byId.values()].find(x => x.senses && x.senses.length);
  const h = F.entryStarHTML(data, e.entryId, e.headword, 'qz-opt-star');
  assert.match(h, new RegExp(`^<button type="button" class="fav-star qz-opt-star" data-fav-entry="${e.entryId}" aria-pressed="(true|false)"`));
  assert.ok(!/data-fav-sid/.test(h));
  assert.equal(F.entryStarHTML(data, 'CEEC108-L1-9999', 'x'), '');
  assert.equal(F.entryStarHTML(data, '', 'x'), '');
  assert.equal(typeof F.toggleEntry, 'function');
});
