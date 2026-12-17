/* 單元測試：Phase 5.1 D2 Remediation A (Howard 2026-12-16 07:50 台北核准第一梯次；引擎 1.5.0、中翻英／拼字 1.4.0)
   PR13 複數誤判、PR01 複數詞形反向閘門、PR14 介系詞後限定義項、PR17 構式標點、SP-02 co-ordinate、MULT-03 倍數動詞後備策略、D-20 競爭字 D4 隔離。
   先在修正前 (PR #33 519debc) 執行確認失敗 (RED)，修正後轉綠。不以題目 ID 修正規則：純函式以字義＋詞形判斷，fixture 只用來重現審查指出的題目。
   node --test tests/unit/*.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/disk-fetch.mjs';
const D = await import('../../tools/build_derived.mjs');
const A = await import('../../js/quiz/answer.js');

const cand = (tnorm, group, gloss, f = null) => ({ tnorm, target: tnorm, group, gloss, f });
const QS = {};
for (const lv of readdirSync(join(ROOT, 'content/derived'))) for (const f of readdirSync(join(ROOT, 'content/derived', lv))) {
  for (const q of JSON.parse(readFileSync(join(ROOT, 'content/derived', lv, f), 'utf8')).questions) QS[q.questionId] = q;
}

/* ------------------------------ 版本 ------------------------------ */
test('引擎 1.5.0 (Remediation A：中翻英、拼字規則 1.4.0；其他題型規則不改版)；Remediation B 再改版為引擎 1.6.0、中翻英／拼字 1.5.0 (見 derived-rules-d2b.test.mjs)', () => {
  // Remediation B (Howard 2026-12-16 18:46 台北核准)：只有中翻英、拼字 1.4.0→1.5.0 及引擎 1.5.0→1.6.0 為預期改版；其他題型版本斷言不變
  assert.equal(D.ENGINE_VERSION, '1.6.0');
  const rules = JSON.parse(readFileSync(join(ROOT, 'content/quiz-rules.json'), 'utf8')).rules;
  const v = Object.fromEntries(rules.map(r => [r.ruleId, r.version]));
  assert.deepEqual(v, { 'R-meaning-choice': '1.3.0', 'R-word-choice': '1.5.0', 'R-spelling': '1.5.0', 'R-cloze-typing': '1.2.0', 'R-listening': '1.3.0',
    'R-listen-spell': '1.2.0', 'R-pos-choice': '1.2.0', 'R-matching': '1.1.0' });
});

/* ------------------------------ PR13 ------------------------------ */
test('PR13：「(複數braces)」是複數詞形說明 → brace 維持單數 (一般名詞)；真正的複數詞形不受影響', () => {
  const brace = cand('brace', 'n', '牙齒矯正器(複數braces)');
  assert.equal(D.isPluralForm(brace), false);
  assert.equal(D.functionClass(brace), 'regular');
  // 真正複數：不規則複數 (每個義項都標示複數)、教材詞形為複數
  assert.equal(D.isPluralForm(cand('bacteria', 'n', '細菌(複數)')), true);
  assert.equal(D.isPluralForm(cand('criteria', 'n', '標準；準則(複數)', { formType: 'plural' })), true);
  assert.equal(D.isPluralForm(cand('sneakers', 'n', '運動鞋(美式，複數)', { formType: 'plural' })), true);
  assert.equal(D.isPluralForm(cand('clothes', 'n', '衣服(複數)')), true);
  // 「常用複數／通常複數」是用法說明，不是複數限定詞形
  assert.equal(D.isPluralForm(cand('direction', 'n', '指示；說明(常用複數)')), false);
  assert.equal(D.isPluralForm(cand('fume', 'n', '煙霧；氣體(通常複數)')), false);
  assert.equal(D.isPluralForm(cand('thank', 'n', '感謝(通常用複數)')), false);
});

/* ------------------------------ PR01 ------------------------------ */
test('PR01：一般名詞正解不用「已確認的複數限定詞形」當誘答 (詞形為複數＋義項明確標示複數；不看字尾 s)', () => {
  const pl = (w, g) => cand(w, 'n', g, { formType: 'plural' });
  for (const c of [pl('socks', '襪子(複數)'), pl('slippers', '拖鞋(複數)'), pl('wages', '工資(複數)'), pl('sneakers', '運動鞋(美式，複數)'),
    cand('bacteria', 'n', '細菌(複數)'), cand('clothes', 'n', '衣服(複數)'), pl('headphones', '耳機(常用複數)')]) {
    assert.equal(D.isConfirmedPluralLimited(c), true, c.tnorm);
    assert.equal(D.functionCompatible('regular', c), false, c.tnorm);
  }
  // 複數正解原有單向閘門維持
  assert.equal(D.functionCompatible('plural', pl('socks', '襪子(複數)')), true);
  assert.equal(D.functionCompatible('plural', cand('sock', 'n', '襪子')), false);
});
test('PR01 反向：字尾 s 的單數名詞、常用複數用法、混合語法數義項 (ethics、tactics) 不封鎖', () => {
  const pl = (w, g) => cand(w, 'n', g, { formType: 'plural' });
  for (const c of [cand('athletics', 'n', '田徑運動；體育運動(美式廣義)'), cand('genetics', 'n', '遺傳學'), cand('direction', 'n', '指示；說明(常用複數)'),
    cand('term', 'n', '條款(常用複數)'), cand('ruin', 'n', '廢墟(常用複數)；毀滅'), cand('fume', 'n', '煙霧；氣體(通常複數)'),
    cand('bound', 'n', '界限；範圍(常用複數)'), cand('coordinate', 'n', '座標(常用複數)'), cand('vocal', 'n', '演唱部分(常用複數)'),
    cand('brace', 'n', '牙齒矯正器(複數braces)'), cand('bus', 'n', '公車'), cand('glass', 'n', '玻璃'),
    // 混合語法數 (倫理學通常單數、倫理規範可複數)：教材沒有義項層級的複數標示，缺少分類政策前不整詞封鎖 (Remediation B)
    pl('ethics', '倫理學；倫理規範'), pl('tactics', '戰術；策略運用'), pl('statistics', '統計資料；統計學'),
    // riches、teens、outskirts 教材沒有 (複數) 標記：依第七節教材提案處理，不改教材、不在規則中硬判
    cand('riches', 'n', '財富'), cand('teens', 'n', '十幾歲的時期'), cand('outskirts', 'n', '市郊；外圍地區')]) {
    assert.equal(D.isConfirmedPluralLimited(c), false, c.tnorm);
    assert.equal(D.functionCompatible('regular', c), true, c.tnorm);
  }
});

/* ------------------------------ PR14 ------------------------------ */
test('PR14：只有中文標示「(介系詞後)」「(用於介系詞後)」的義項不當一般中翻英誘答；同詞條其他義項不受影響', () => {
  assert.equal(D.constructionRestricted(cand('there', 'n', '那個地方(介系詞後)')), true);
  assert.equal(D.constructionRestricted(cand('there', 'n', '那裡(用於介系詞後)')), true);
  assert.equal(D.constructionRestricted(cand('there', 'adv', '在那裡；到那裡')), false);
  assert.equal(D.constructionRestricted(cand('under', 'prep', '在……下面')), false);
  assert.equal(D.constructionRestricted(cand('behind', 'adv', '在後面(常與介系詞連用)')), false);
});

/* ------------------------------ PR17 ------------------------------ */
test('PR17：中翻英、拼字的構式提示只遮住目標字，保留目標字後的逗號等原始標點', () => {
  assert.equal(D.blankPatternKeep('in the meanwhile, sb does sth', 'meanwhile'), 'in the ___, sb does sth');
  assert.equal(D.blankPatternKeep('(meanwhile) sb waits', 'meanwhile'), '(___) sb waits');
  assert.equal(D.blankPatternKeep('take advantage of sth', 'advantage'), 'take ___ of sth');
  assert.equal(D.blankPatternKeep('cares for sb', 'care'), '___ for sb');      // 屈折形整個遮住，只保留標點
  assert.equal(D.blankPatternKeep('no target here', 'meanwhile'), null);
  // 舊函式 (聽音拼字等其他題型沿用，不改版) 行為不變
  assert.equal(D.blankPattern('in the meanwhile, sb does sth', 'meanwhile'), 'in the ___ sb does sth');
});

/* ------------------------------ SP-02 ------------------------------ */
test('SP-02：coordinate 拼字題接受 coordinate 及核准英式拼法 co-ordinate (10 個英文字母)；未核准的連字號位置及空格形式仍判錯', () => {
  const q = QS['Q-CEEC108-L5-0227-S001-SPD01'];
  assert.ok(q, '題目存在');
  assert.deepEqual(q.acceptedAnswers, ['coordinate', 'co-ordinate']);
  assert.equal(q.hint.letterCount, 10);
  assert.match(q.explanation, /co-ordinate\(10 個字母\)也接受/);
  const v = q.answerVariants.find(x => x.text === 'co-ordinate');
  assert.equal(v.accepted, true);
  assert.equal(v.variety, 'UK');
  const chk = s => A.checkTyped(s, q.acceptedAnswers, { variants: q.answerVariants, lemma: 'coordinate', group: 'v' });
  assert.equal(chk('coordinate').correct, true);
  assert.equal(chk('co-ordinate').correct, true);
  assert.equal(chk('CO-ORDINATE').correct, true);          // 既有規格：不分大小寫
  assert.equal(chk('  co-ordinate ').correct, true);       // 既有規格：去除前後空白
  assert.equal(chk('co–ordinate').correct, true);          // 既有規格 normalizeInput：各式橫線 (–) 一律視為連字號 (本次不改)
  for (const bad of ['co ordinate', 'coor-dinate', 'co-or-dinate', 'coordi-nate', 'co_ordinate', 'coordinat', 'co-ordinates']) {
    assert.equal(chk(bad).correct, false, bad);
  }
  // 只核准 S001 (定向 No.509)；同詞條其他題目不改 (另列提案)
  assert.deepEqual(QS['Q-CEEC108-L5-0227-S002-SPD01'].acceptedAnswers, ['coordinate']);
  assert.deepEqual(QS['Q-CEEC108-L5-0227-S001-CTD01'].acceptedAnswers, ['coordinate']);
});

/* ------------------------------ MULT-03 (正式教材 fixture) ------------------------------ */
const T = D.__forTests;
const ctx = T ? T.prepare(join(ROOT, 'content')) : null;
const by = ctx ? new Map(ctx.ix.infos.map(x => [x.senseId, x])) : null;
function multCase(sid, nFake) {
  const info = by.get(sid);
  const base = T.genWordChoice(ctx.ix, info, ctx.rules);
  const pool = (base.pool || []).filter(c => c.group === 'v');
  const fake = pool.slice(0, nFake);
  const saved = fake.map(c => c.fn);
  fake.forEach(c => { c.fn = 'multiplier-verb'; });
  try { return { info, g: T.genWordChoice(ctx.ix, info, ctx.rules), fake: new Set(fake.map(c => c.senseId)) }; }
  finally { fake.forEach((c, i) => { c.fn = saved[i]; }); }
}
for (const [sid, word] of [['CEEC108-L2-0271-S002', 'double'], ['CEEC108-L5-0929-S002', 'triple']]) {
  test(`MULT-03 ${word} v.：同類 0 個 → 3 個合格一般動詞 (官方級距、詞性、及物性、互斥閘門不放寬)`, () => {
    assert.ok(T, '__forTests 測試介面');
    const info = by.get(sid);
    assert.equal(D.functionClass(info), 'multiplier-verb');
    const g = T.genWordChoice(ctx.ix, info, ctx.rules);
    assert.ok(g.q, g.skip);
    assert.equal(g.picked.length, 3);
    for (const c of g.picked) {
      assert.equal(c.group, 'v');
      assert.notEqual(c.fn, 'multiplier-verb');
      assert.ok(D.functionCompatible('multiplier-verb', c), c.target);
      assert.ok(D.valencyCompatible(info.trans, c.trans), `${c.target} ${c.trans}`);
      assert.ok(Math.abs(c.level - info.level) <= 1, `${c.target} L${c.level}`);
    }
    // 與正式 content/derived 的題目相同 (現行引擎已符合核准策略，不需重新產生)
    const q = QS[g.q.questionId];
    assert.deepEqual(q.options.map(o => o.text).sort(), g.q.options.map(o => o.text).sort());
  });
  for (const [n, want] of [[1, 1], [2, 2], [3, 3], [5, 3]]) {
    test(`MULT-03 ${word} v.：同類 ${n} 個 → 選 ${want} 個同類＋${3 - want} 個合格一般動詞`, () => {
      const { g, fake } = multCase(sid, n);
      assert.ok(g.q, g.skip);
      assert.equal(g.picked.filter(c => fake.has(c.senseId)).length, want);
      assert.equal(g.picked.length, 3);
    });
  }
  test(`MULT-03 ${word} v.：全部合法誘答不足 3 個 → 暫緩命題 (不退回不合格候選)`, () => {
    const info = by.get(sid);
    const base = T.genWordChoice(ctx.ix, info, ctx.rules);
    const saved = ctx.ix.materialReview;
    ctx.ix.materialReview = new Set([...(saved || []), ...base.pool.slice(2).map(c => c.senseId)]);
    try {
      const g = T.genWordChoice(ctx.ix, info, ctx.rules);
      assert.equal(g.q, undefined);
      assert.equal(g.skip, 'insufficient-function-compatible-distractors');
    } finally { ctx.ix.materialReview = saved; }
    const back = T.genWordChoice(ctx.ix, info, ctx.rules);
    assert.deepEqual(back.q.options, base.q.options);      // fixture 沒有殘留
  });
}

/* ------------------------------ D-20：競爭字精確義項及 D4 隔離 ------------------------------ */
test('D-20：五組競爭字依核准義項登錄 (swell 不登錄為「激增」)；不加入 acceptedAnswers；聽音拼字不套用', () => {
  const comp = JSON.parse(readFileSync(join(ROOT, 'content/derived-competitors.json'), 'utf8')).competitors;
  const want = { drop: '滴下', horrific: '可怕的', wacky: '古怪的；異想天開的', swell: '增加；膨脹(數量或規模)', rush: '迅速移動' };
  for (const [w, zh] of Object.entries(want)) {
    const e = comp.filter(c => c.word === w && c.meaningZh === zh);
    assert.equal(e.length, 1, w);
    assert.deepEqual(e[0].notFor, ['listen-spell'], w);
    assert.deepEqual(e[0].deferredFor, ['cloze-typing'], w);
    assert.equal(e[0].deferralRef, 'content/review/phase5-1-d2/D4_COMPETITOR_FOLLOWUP.json', w);
  }
  assert.ok(!comp.some(c => c.word === 'swell' && /激增/.test(c.meaningZh)));
  for (const q of Object.values(QS)) for (const w of Object.keys(want)) {
    if (['spelling', 'cloze-typing', 'listen-spell'].includes(q.questionType) && q.correctAnswer !== w) assert.ok(!q.acceptedAnswers.includes(w), q.questionId);
  }
});
test('D-20 意思相近判斷：精確義項只在義項相同或幾乎相同時作用 (不擴大字義)', () => {
  assert.equal(D.extClose('滴下', '滴下；滴水'), true);
  assert.equal(D.extClose('可怕的', '可怕的；糟糕的'), true);
  assert.equal(D.extClose('迅速移動', '競速；迅速移動'), true);
  // wacky「古怪的；異想天開的」、swell「增加；膨脹(數量或規模)」與 weird「怪異的」、surge「激增；湧動」不構成意思相近 → 由 Howard 核准的暫緩紀錄處理
  assert.equal(D.extClose('古怪的；異想天開的', '怪異的'), false);
  assert.equal(D.extClose('增加；膨脹(數量或規模)', '激增；湧動'), false);
});
test('D-20 D4 隔離：競爭字對例句填空暫緩作用 (D4 母體不變)；不暫緩時 drip／horrible／race 三題會被 CT-ALT 排除 (D4 獨立審查的影響範圍)', () => {
  const follow = JSON.parse(readFileSync(join(ROOT, D.D4_FOLLOWUP_REF), 'utf8'));
  assert.equal(follow.status, 'pending-D4-review');
  const want = { 'CEEC108-L1-0693-S003': 'rush', 'CEEC108-L3-0262-S002': 'drop', 'CEEC108-L3-0412-S001': 'horrific', 'CEEC108-L5-0984-S001': null, 'CEEC108-L6-0891-S002': null };
  try {
    for (const [sid, comp] of Object.entries(want)) {
      const info = by.get(sid);
      ctx.ix.ignoreDeferrals = false;
      const a = T.genClozeTyping(ctx.ix, info, ctx.rules);
      assert.ok(a.q, sid);
      assert.equal(JSON.stringify(a.q), JSON.stringify(QS[a.q.questionId]), sid);   // 與 content/derived (D4 原題) 相同
      ctx.ix.ignoreDeferrals = true;
      const b = T.genClozeTyping(ctx.ix, info, ctx.rules);
      if (comp) { assert.equal(b.skip, 'other-plausible-answer', sid); assert.match(b.note, new RegExp(comp)); } else assert.ok(b.q, sid);
    }
  } finally { ctx.ix.ignoreDeferrals = false; }
  // 聽音拼字 (notFor listen-spell) 不受影響
  for (const sid of Object.keys(want)) {
    const g = T.genSpelling(ctx.ix, by.get(sid), ctx.rules, true);
    if (g.q) assert.equal(JSON.stringify(g.q), JSON.stringify(QS[g.q.questionId]), sid);
  }
});
