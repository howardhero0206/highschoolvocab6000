/* 單元測試：Phase 5.1 D2 Remediation B 正式實作 (Howard 2026-12-16 18:46 台北核准 D-01～D-19；引擎 1.6.0、中翻英／拼字 1.5.0)
   B1V2 逐義項語法數 (P／M、MFIX、PMIXN、number review)、B2U2 計量單位、B2V2 逐義項文法術語、B3P 軟類別 (PR10、B3D)、SELONLY 選取專用競爭字、
   構式提示登錄欄位 (priority、meaningFocus、showColZh)、24 題逐題暫緩 (共 88)、premiss 白名單。
   先在修正前 (PR #33 ad35f00) 執行確認失敗 (RED)，修正後轉綠。測試名稱的 [V2-…]／[R3-…] 為 REC-v2／REC-v3 模擬測試編號 (歷史紀錄保留在交付包)。
   不以題目 ID 修正規則：純函式以字義＋詞形判斷；題目 ID 只用來核對審查指出的題目及保護案例。
   node --test tests/unit/*.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT } from './helpers/disk-fetch.mjs';
const D = await import('../../tools/build_derived.mjs');
const A = await import('../../js/quiz/answer.js');
const L = await import('../../js/quiz/lang.js');

const J = p => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const QS = {};
for (const lv of readdirSync(join(ROOT, 'content/derived'))) for (const f of readdirSync(join(ROOT, 'content/derived', lv))) {
  for (const q of JSON.parse(readFileSync(join(ROOT, 'content/derived', lv, f), 'utf8')).questions) QS[q.questionId] = q;
}
// v0.16.1／v0.16.2 已授權固定題 (1,176 題)。Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北) 後 derived-pinned 另含 D2 整級授權 16,531 題
// (1.5.0＝目前規則組題結果)；這些題目仍要通過下方各項目前規則檢查，不列為「固定題殘留」
const D2_AUTH = new Set(J('content/review/phase5-1-d2/HOWARD_D2_AUTHORIZATION.json').questions.map(x => x.questionId));
const PINNED = new Set(J('content/derived-pinned.json').questions.map(q => q.questionId).filter(id => !D2_AUTH.has(id)));
const T = D.__forTests;
const ctx = T.prepare(join(ROOT, 'content'));
const by = new Map(ctx.ix.infos.map(x => [x.senseId, x]));
const info = sid => { const x = by.get(sid); assert.ok(x, sid); return x; };
const sidOf = q => q.slice(2).replace(/-[A-Z]{2}D\d+$/, '');
const opts = q => { assert.ok(QS[q], q); return QS[q].options.filter(o => o.text !== QS[q].correctAnswer).map(o => o.text).sort(); };
const optInfos = q => QS[q].options.filter(o => o.senseId !== QS[q].senseId).map(o => info(o.senseId));
const cand = (tnorm, group, gloss, extra = {}) => ({ tnorm, target: tnorm, group, gloss, f: null, s: { grammar: {} }, ...extra });
const APPROVED_AT = '2026-12-16T18:46:24+08:00';      // Howard Remediation B 正式實作核准訊息 (2026-12-16T10:46:24Z)
const Q = {
  how: 'Q-CEEC108-L1-0417-S002-WCD01', then: 'Q-CEEC108-L1-0874-S002-WCD01', cattle: 'Q-CEEC108-L3-0132-S001-WCD01', hq: 'Q-CEEC108-L3-0391-S001-WCD01',
  okN: 'Q-CEEC108-L1-0597-S004-WCD01', tv: 'Q-CEEC108-L1-0863-S002-WCD01', consumer: 'Q-CEEC108-L4-0199-S001-SPD01',
  next: 'Q-CEEC108-L1-0580-S002-WCD01', thenAdv: 'Q-CEEC108-L1-0874-S001-WCD01', pretty: 'Q-CEEC108-L1-0676-S001-WCD01', quite: 'Q-CEEC108-L1-0691-S001-WCD01',
  rather: 'Q-CEEC108-L2-0704-S001-WCD01', very: 'Q-CEEC108-L1-0937-S001-WCD01', out: 'Q-CEEC108-L1-0615-S001-WCD01',
  battle: 'Q-CEEC108-L2-0077-S001-WCD01', arrest: 'Q-CEEC108-L3-0035-S001-WCD01', contribution: 'Q-CEEC108-L4-0210-S003-WCD01', professional: 'Q-CEEC108-L4-0772-S002-WCD01',
  ethics: 'Q-CEEC108-L5-0348-S002-WCD01', statistics: 'Q-CEEC108-L4-0912-S002-WCD01',
  perfect: 'Q-CEEC108-L2-0627-S003-WCD01', clause: 'Q-CEEC108-L5-0144-S002-WCD01', plural: 'Q-CEEC108-L5-0639-S002-WCD01', vowel: 'Q-CEEC108-L6-0979-S001-WCD01',
  gentle: 'Q-CEEC108-L2-0396-S001-SPD01', term: 'Q-CEEC108-L2-0894-S001-SPD01', cautionN: 'Q-CEEC108-L5-0122-S002-SPD01', terminal: 'Q-CEEC108-L5-0890-S001-SPD01',
  leadSP: 'Q-CEEC108-L1-0476-S002-SPD01', leadWC: 'Q-CEEC108-L1-0476-S002-WCD01', premise: 'Q-CEEC108-L5-0652-S001-SPD01', brassiere: 'Q-CEEC108-L6-0097-S001-SPD01',
};
const HOLDS24 = ['Q-CEEC108-L5-0122-S003-SPD01', 'Q-CEEC108-L6-0395-S001-SPD01', 'Q-CEEC108-L1-0445-S002-SPD01', 'Q-CEEC108-L1-0600-S001-SPD01', 'Q-CEEC108-L2-0456-S001-SPD01',
  'Q-CEEC108-L4-0361-S002-SPD01', 'Q-CEEC108-L1-0030-S001-WCD01', 'Q-CEEC108-L1-0583-S003-WCD01', 'Q-CEEC108-L2-0493-S001-WCD01', 'Q-CEEC108-L2-0806-S001-SPD01',
  'Q-CEEC108-L4-0473-S002-SPD01', 'Q-CEEC108-L2-0388-S003-SPD01', 'Q-CEEC108-L4-0708-S002-SPD01', 'Q-CEEC108-L5-0768-S001-SPD01', 'Q-CEEC108-L6-0097-S001-SPD01',
  'Q-CEEC108-L1-0659-S001-WCD01', 'Q-CEEC108-L1-0996-S002-WCD01', 'Q-CEEC108-L6-0335-S001-WCD01', 'Q-CEEC108-L6-0133-S001-WCD01', 'Q-CEEC108-L1-0476-S002-WCD01',
  'Q-CEEC108-L2-0777-S003-WCD01', 'Q-CEEC108-L1-0863-S002-WCD01', 'Q-CEEC108-L1-0597-S004-WCD01', 'Q-CEEC108-L4-0199-S001-SPD01'];

/* ------------------------------ 版本 ------------------------------ */
test('引擎 1.6.0 (Remediation B：中翻英、拼字規則 1.5.0；其他題型規則不改版；pinnedVersions 維持 ["1.2.0"])', () => {
  assert.equal(D.ENGINE_VERSION, '1.6.0');
  const rules = J('content/quiz-rules.json').rules;
  const v = Object.fromEntries(rules.map(r => [r.ruleId, r.version]));
  assert.deepEqual(v, { 'R-meaning-choice': '1.3.0', 'R-word-choice': '1.5.0', 'R-spelling': '1.5.0', 'R-cloze-typing': '1.2.0', 'R-listening': '1.3.0',
    'R-listen-spell': '1.2.0', 'R-pos-choice': '1.2.0', 'R-matching': '1.1.0' });
  for (const r of rules) if (['R-word-choice', 'R-spelling'].includes(r.ruleId)) assert.deepEqual(r.pinnedVersions, ['1.2.0'], r.ruleId);
  // 中翻英、拼字候選題：固定題維持 1.2.0 (內容與 derived-pinned.json 相同)，其他一律 1.5.0
  const pins = Object.fromEntries(J('content/derived-pinned.json').questions.map(q => [q.questionId, q]));
  for (const q of Object.values(QS)) {
    if (!['word-choice', 'spelling'].includes(q.questionType)) continue;
    if (pins[q.questionId]) assert.deepEqual(q, pins[q.questionId], q.questionId);
    else assert.equal(q.ruleVersion, '1.5.0', q.questionId);
  }
});

/* ------------------------------ B1V2 語法數 ------------------------------ */
test('[V2-B1-01] P：教材 plural-only (含無 s 字尾的 cattle、police、people、folk、personnel) 與 riches、teens、outskirts、goods、savings、means 皆為 P', () => {
  const P = new Set(ctx.ix.infos.filter(x => D.numClassOf(x) === 'P').map(x => x.target));
  for (const w of ['cattle', 'police', 'people', 'folk', 'personnel', 'riches', 'teens', 'outskirts', 'goods', 'savings', 'means']) assert.ok(P.has(w), w);
  // 純函式：不看字尾 s，看 countability 欄位
  assert.equal(D.numClassOf(cand('cattle', 'n', '牛', { s: { grammar: { countability: 'plural-only' } } })), 'P');
  assert.equal(D.numClassOf(cand('glass', 'n', '玻璃', { s: { grammar: { countability: 'uncountable' } } })), null);
  assert.equal(D.numClassOf(cand('cattle', 'v', '牛', { s: { grammar: { countability: 'plural-only' } } })), null);   // 非名詞
});
test('[V2-B1-02] brace 反例：義項另指複數詞形 (複數braces) 或「常用複數」用法說明且詞頭不是複數形者不當 P', () => {
  for (const s of ['CEEC108-L6-0096-S002', 'CEEC108-L2-0524-S002', 'CEEC108-L2-0713-S003', 'CEEC108-L5-0652-S002', 'CEEC108-L6-0845-S002', 'CEEC108-L6-0867-S002',
    'CEEC108-L6-0369-S002', 'CEEC108-L6-0413-S002', 'CEEC108-L5-0372-S002']) assert.equal(D.numClassOf(info(s)), null, s);
});
test('[V2-B1-03] M：headquarters、statistics S002、ethics S002 為混合語法數；trout (不以 s 結尾)、athletics／genetics／physics (單數學科) 不是 M', () => {
  for (const s of ['CEEC108-L3-0391-S001', 'CEEC108-L4-0912-S002', 'CEEC108-L5-0348-S002']) {
    assert.equal(D.numClassOf(info(s)), 'M', s);
    assert.equal(D.functionClass(info(s)), 'number-mixed', s);
  }
  for (const s of ['CEEC108-L6-0932-S001', 'CEEC108-L5-0065-S001', 'CEEC108-L5-0408-S001', 'CEEC108-L4-0738-S001']) assert.equal(D.numClassOf(info(s)), null, s);
  // 混合語法數只配名詞；一般正解不用混合語法數誘答
  assert.equal(D.functionCompatible('number-mixed', info('CEEC108-L4-0772-S002')), true);
  assert.equal(D.functionCompatible('regular', info('CEEC108-L3-0391-S001')), false);
});
test('[R3-NUM-01] gum S002、allowance S003 列 derived-number-review.json：不當 P 依據 (教材 countability 仍為 plural-only，不改教材)', () => {
  const reg = J('content/derived-number-review.json').entries;
  assert.deepEqual(reg.map(e => e.senseId).sort(), ['CEEC108-L3-0374-S002', 'CEEC108-L4-0032-S003']);
  for (const e of reg) {
    const x = info(e.senseId);
    assert.equal(x.s.grammar.countability, 'plural-only', e.senseId);
    assert.equal(x.gloss, e.meaningZh); assert.equal(x.target, e.word);
    assert.equal(e.decidedBy, 'Howard Chang'); assert.equal(e.decidedAt, APPROVED_AT);
    assert.equal(D.numClassOf(x), null, e.senseId);
    assert.equal(D.numClassOf({ ...x, numberReview: false }), 'P', e.senseId);     // 沒有審查例外時會被判為 P
  }
  // 登錄與教材不符即停止建置
  const dir = mkdtempSync(join(tmpdir(), 'v6k-numrev-'));
  try {
    const bad = [{ ...reg[0], meaningZh: '牙齒' }];
    writeFileSync(join(dir, 'derived-number-review.json'), JSON.stringify({ entries: bad }));
    assert.throws(() => D.loadNumberReview(dir, ctx.ix.infos.map(x => ({ ...x }))), /詞形或中文字義與教材不符/);
    writeFileSync(join(dir, 'derived-number-review.json'), JSON.stringify({ entries: [{ ...reg[0], decidedBy: 'SIMULATION' }] }));
    assert.throws(() => D.loadNumberReview(dir, ctx.ix.infos.map(x => ({ ...x }))), /Howard 核定/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('[V2-B1-05] police、cattle、headquarters 不再是一般名詞題誘答', () => {
  assert.ok(!opts(Q.battle).includes('police'));
  assert.ok(!opts(Q.arrest).includes('cattle'));
  assert.ok(!opts(Q.contribution).includes('headquarters'));
  assert.ok(!opts(Q.professional).includes('headquarters'));
});
test('[R3-CATTLE-01] cattle (詞形不以 s 結尾的 P)：三個誘答全為 P (scales／riches／basics)，不再混合單複數 (PMIXN)', () => {
  assert.equal(D.numClassOf(info('CEEC108-L3-0132-S001')), 'P');
  assert.deepEqual(opts(Q.cattle), ['basics', 'riches', 'scales']);
  for (const c of optInfos(Q.cattle)) assert.equal(D.numClassOf(c), 'P', c.target);
});
test('[R3-HQ-01] headquarters (M，教材詞形複數)：不配 P 誘答 (MFIX)；photographer／professional／civilization 為一般單數名詞', () => {
  assert.deepEqual(opts(Q.hq), ['civilization', 'photographer', 'professional']);
  for (const c of optInfos(Q.hq)) { assert.notEqual(D.numClassOf(c), 'P', c.target); assert.equal(c.group, 'n'); }
});
test('[V2-B1-06] ethics、statistics (M，s 結尾)：誘答都以 s 結尾且不是 P (沒有只有正解有 s 的形狀線索)', () => {
  for (const k of ['ethics', 'statistics']) {
    for (const c of optInfos(Q[k])) { assert.match(c.tnorm, /[^s]s$/, `${k} ${c.target}`); assert.notEqual(D.numClassOf(c), 'P', `${k} ${c.target}`); }
  }
});

/* ------------------------------ B2V2 文法術語、B2U2 計量單位 ------------------------------ */
test('[V2-B2-01] 逐義項：article 冠詞義才是文法術語；perfect、masculine、verbal 為純文法；feminine「女性特質；陰性(文法)」為混合 (當一般名詞)', () => {
  assert.equal(D.functionClass(info('CEEC108-L2-0049-S003')), 'grammar-term');
  assert.equal(D.functionClass(info('CEEC108-L2-0049-S001')), 'regular');
  for (const s of ['CEEC108-L2-0627-S003', 'CEEC108-L5-0524-S002', 'CEEC108-L5-0961-S002']) assert.equal(D.functionClass(info(s)), 'grammar-term', s);
  const fem = info('CEEC108-L6-0341-S002');
  assert.equal(D.gramClassOf(fem), 'grammar-mixed');
  assert.equal(D.functionClass(fem), 'regular');
  assert.equal(D.gramClassOf(cand('vowel', 'n', '母音')), 'phonetic');
  // 一般正解不用純文法術語誘答 (1.6.0 單向)；文法術語正解只配同類
  assert.equal(D.functionCompatible('regular', info('CEEC108-L2-0627-S003')), false);
  assert.equal(D.functionCompatible('grammar-term', fem), false);
});
test('[V2-B2-03] perfect「完成式(文法)」同類不足 → 自動停出 (不列 holds)；clause、plural 誘答不含 feminine；vowel 不新增', () => {
  assert.equal(QS[Q.perfect], undefined);
  const g = T.genWordChoice(ctx.ix, info('CEEC108-L2-0627-S003'), ctx.rules);
  assert.equal(g.q, undefined);
  assert.equal(g.skip, 'insufficient-function-compatible-distractors');
  assert.ok(!J('content/derived-holds.json').holds.some(h => h.questionId === Q.perfect));
  assert.ok(!opts(Q.clause).includes('feminine'));
  assert.ok(!opts(Q.plural).includes('feminine'));
  assert.equal(QS[Q.vowel], undefined);
});
test('[V2-UNIT] 計量單位對稱類別：cent、dollar、yard、pint 等為 measure-unit；一般正解不用、計量單位正解只配計量單位', () => {
  for (const [w, zh] of [['cent', '分 (貨幣單位)'], ['dollar', '元 (貨幣單位)'], ['yard', '碼 (長度單位)'], ['pint', '品脫'], ['mile', '英里'], ['ounce', '盎司']]) {
    const c = cand(w, 'n', zh);
    assert.equal(D.functionClass(c), 'measure-unit', w);
    assert.equal(D.functionCompatible('regular', c), false, w);
  }
  assert.equal(D.functionClass(cand('yard', 'n', '院子')), 'regular');     // 非單位義項不受影響
  assert.equal(D.functionCompatible('measure-unit', cand('table', 'n', '桌子')), false);
});

/* ------------------------------ B3P 軟類別、PR10、B3D ------------------------------ */
test('[V2-B3-04] 軟類別：答語、時間標記、分配副詞、數值性質、順序指涉定語是一般正解的排除類；其他軟類別只做同類優先', () => {
  assert.deepEqual([...D.SOFT_EXCL].sort(), ['distributive', 'numeric-property', 'response', 'temporal-soft', 'time-marker']);
  assert.equal(D.softClassOf(cand('yes', 'adv', '是的')), 'response');
  assert.equal(D.softClassOf(cand('no', 'n', '否定的回答')), 'response');
  assert.equal(D.softClassOf(cand('am', 'adv', '上午')), 'time-marker');
  assert.equal(D.softClassOf(cand('either', 'adv', '兩者之一')), 'distributive');
  assert.equal(D.softClassOf(cand('even', 'adj', '偶數的')), 'numeric-property');
  assert.equal(D.softClassOf(cand('latter', 'adj', '後者的')), 'temporal-soft');
  assert.equal(D.softClassOf(cand('quite', 'adv', '相當；頗')), 'degree');
  assert.equal(D.softClassOf({ ...cand('tv', 'n', '電視(縮寫)'), target: 'TV' }), 'abbreviation');
  assert.equal(D.softClassOf(cand('table', 'n', '桌子')), null);
  // how「多麼」：程度副詞 (不另設疑問副詞類別，HOWWH 不採用)
  assert.equal(D.softClassOf(info('CEEC108-L1-0417-S002')), 'degree');
  assert.equal(D.functionClass(info('CEEC108-L1-0417-S002')), 'regular');
});
test('[PR10／B3D] what、which 等疑問限定詞為限定詞；little「小的；少量的」另有尺寸義項 → 一般形容詞；another、both 仍是限定詞', () => {
  assert.equal(D.functionClass(cand('what', 'adj', '什麼')), 'determiner');
  assert.equal(D.functionClass(cand('which', 'adj', '哪一個')), 'determiner');
  assert.equal(D.functionClass(cand('little', 'adj', '小的；少量的')), 'regular');
  assert.equal(D.functionClass(cand('another', 'adj', '再一個；另一個')), 'determiner');
  assert.equal(D.functionClass(cand('both', 'adj', '兩個的；兩者的')), 'determiner');
});
test('[V2-B2-02／V2-B1-04／V2-UNIT-02／V2-B3-04／R3-NUM-02] 全母體中翻英規則核對 (固定授權題只報告，不重新組題)', () => {
  const v = { regularWithP: [], regularWithM: [], regularWithGrammar: [], grammarWithNonGrammar: [], regularWithUnit: [], unitWithNonUnit: [], regularWithSoftExcl: [], mixedShapeLeak: [], selOnlyHit: [] };
  let n = 0;
  for (const q of Object.values(QS)) {
    if (q.questionType !== 'word-choice') continue;
    n++;
    const a = info(q.senseId); const ds = q.options.filter(o => o.senseId !== q.senseId).map(o => info(o.senseId));
    const fa = D.functionClass(a), na = D.numClassOf(a), sa = D.softClassOf(a);
    for (const d of ds) {
      const fd = D.functionClass(d), nd = D.numClassOf(d), sd = D.softClassOf(d), id = `${q.questionId} ${a.target}←${d.target}`;
      if (fa === 'regular' && na !== 'P' && nd === 'P') v.regularWithP.push(id);
      if (fa === 'regular' && nd === 'M') v.regularWithM.push(id);
      if (fa === 'regular' && fd === 'grammar-term') v.regularWithGrammar.push(id);
      if (fa === 'grammar-term' && fd !== 'grammar-term') v.grammarWithNonGrammar.push(id);
      if (fa === 'regular' && fd === 'measure-unit') v.regularWithUnit.push(id);
      if (fa === 'measure-unit' && fd !== 'measure-unit') v.unitWithNonUnit.push(id);
      if (fa === 'regular' && sd && D.SOFT_EXCL.has(sd) && sd !== sa) v.regularWithSoftExcl.push(id);
      if ((d.selWC || []).some(zh => D.extClose(zh, a.gloss))) v.selOnlyHit.push(id);
    }
    if (na === 'M' && /[^s]s$/.test(a.tnorm) && ds.some(d => !/[^s]s$/.test(d.tnorm))) v.mixedShapeLeak.push(q.questionId);
  }
  assert.ok(n > 8000, `${n}`);
  const notPinned = l => l.filter(x => !PINNED.has(x.split(' ')[0]));
  for (const k of Object.keys(v)) if (k !== 'mixedShapeLeak') assert.deepEqual(notPinned(v[k]), [], k);
  // 固定授權題 (v0.16.1 授權，內容不變) 殘留：一般正解配 P 5 題、配純文法術語 1 題 (與 REC-v3 模擬相同，只報告)
  assert.equal(v.regularWithP.length, 5, v.regularWithP.join('；'));
  assert.equal(v.regularWithGrammar.length, 1, v.regularWithGrammar.join('；'));
  // headquarters：只有正解以 s 結尾 (ChatGPT REC-v3 判定可接受：不依 s 外觀排序)
  assert.deepEqual(v.mixedShapeLeak, [Q.hq]);
});

/* ------------------------------ SELONLY (D-05) ------------------------------ */
test('[V2-B3-01] 選取專用語義重疊：next↔then、pretty／quite／rather↔very、out↔off 不互為中翻英誘答', () => {
  assert.ok(!opts(Q.next).includes('then')); assert.ok(!opts(Q.thenAdv).includes('next'));
  for (const k of ['pretty', 'quite', 'rather']) assert.ok(!opts(Q[k]).includes('very'), k);
  for (const w of ['pretty', 'quite', 'rather']) assert.ok(!opts(Q.very).includes(w), w);
  assert.ok(!opts(Q.out).includes('off'));
});
test('[R3-REG-02／R3-REG-03] selectionOnly 15 筆：exclusion selection＋matchMode close；不進已知字義表；meaningZh 是已核准教材字義原文', () => {
  const C = J('content/derived-competitors.json').competitors;
  // Final Targeted Closure (Howard 2026-12-16 22:59 台北核准) 另在後面附加 3 筆 selectionOnly (few、plenty、highly；見 derived-rules-d2c.test.mjs)：
  // Remediation B 的 15 筆仍是第 75～89 筆，內容不變
  assert.equal(C.filter(c => c.selectionOnly).length, 18);
  const S = C.slice(74, 89);
  assert.equal(S.length, 15);
  assert.deepEqual(S.map(c => !!c.selectionOnly), Array(15).fill(true));     // 只附加在 Remediation A 的 74 筆之後
  // Phase 5.1 D3～D5 (Howard 2026-12-18 19:40 台北) 再附加 excellent 第 93 筆 (exclusion selection，非 selectionOnly；見 derived-rules-d345.test.mjs)
  assert.deepEqual(C.slice(89, 92).map(c => c.word), ['few', 'plenty', 'highly']);
  assert.equal(S.filter(c => c.meaningZh === '多麼').length, 6);
  assert.equal(S.filter(c => c.word === 'past' && c.meaningZh === '當時的').length, 1);
  for (const c of S) {
    assert.equal(c.exclusion, 'selection'); assert.equal(c.matchMode, 'close');
    assert.ok(!(ctx.ix.ext.get(c.word) || []).some(m => m.zh === c.meaningZh && m.src === 'review-competitor'), `${c.word} 不進已知字義表`);
    // 「接著」「然後」「相當；頗」「非常」「向外；不在家」「離開；關掉」「當時的」「多麼」：皆為配對字義 (正解) 的已核准中文原文
    assert.ok(ctx.ix.infos.some(x => x.gloss === c.meaningZh || x.gloss.split(/[；;]/).includes(c.meaningZh)), `${c.word}「${c.meaningZh}」`);
  }
  assert.equal(info('CEEC108-L1-0417-S002').gloss, '多麼'); assert.equal(info('CEEC108-L1-0874-S002').gloss, '當時的');
});
test('[D-05] selectionOnly 欄位檢查：須搭配 exclusion selection、matchMode close，不可另指定 notFor／deferredFor', () => {
  const ok = { word: 'very', pos: 'adv.', meaningZh: '多麼', matchMode: 'close', exclusion: 'selection', selectionOnly: true };
  D.validateCompetitor(ok, null);
  assert.throws(() => D.validateCompetitor({ ...ok, exclusion: undefined }, null), /selectionOnly 須搭配 exclusion selection/);
  assert.throws(() => D.validateCompetitor({ ...ok, selectionOnly: 'yes' }, null), /selectionOnly 只能是 true/);
  assert.throws(() => D.validateCompetitor({ ...ok, notFor: ['listen-spell'] }, null), /selectionOnly 不可再指定/);
});
test('[R3-HOW-01] how「多麼」：誘答 off／ago／ill 不是程度副詞，與「多麼」中文不重疊', () => {
  assert.deepEqual(opts(Q.how), ['ago', 'ill', 'off']);
  for (const c of optInfos(Q.how)) {
    assert.equal(D.softClassOf(c), null, c.target);
    assert.equal(L.zhOverlap(c.gloss, '多麼'), false, c.target);
    assert.ok(!['very', 'quite', 'pretty', 'rather', 'too', 'any', 'so'].includes(c.tnorm), c.target);
  }
});
test('[R3-THEN-01] then adj.「當時的」：誘答 recent／current／future (不含 past)，皆為時間定語且與「當時的」不重疊', () => {
  assert.deepEqual(opts(Q.then), ['current', 'future', 'recent']);
  const a = info('CEEC108-L1-0874-S002');
  for (const c of optInfos(Q.then)) {
    assert.ok(D.functionCompatible(D.functionClass(a), c), c.target);
    assert.equal(L.zhOverlap(c.gloss, a.gloss), false, c.target);
  }
});

/* ------------------------------ 構式提示登錄 (D-06／D-07／D-09) ------------------------------ */
test('[V2-B4-01] 拼字構式提示：gentle、term (附任期)、caution n. (issue a caution)、terminal 只顯示「航廈」、lead 改用 lead to trouble', () => {
  assert.equal(QS[Q.gentle].questionText, 'adj. 溫柔的；輕柔的 (搭配：a ___ touch)');
  assert.equal(QS[Q.term].questionText, 'n. 學期；期間 (搭配：a ___ of office，任期)');
  assert.equal(QS[Q.cautionN].questionText, 'n. 警告；告誡 (搭配：issue a ___)');
  assert.equal(QS[Q.terminal].questionText, 'n. 航廈 (搭配：an airport ___)');
  assert.match(QS[Q.terminal].explanation, /^「航廈」\(n\.\)的英文拼法是 terminal/);
  assert.match(QS[Q.leadSP].questionText, /\(搭配：___ to trouble\)$/);
});
test('[R3-REG-01] 登錄欄位只作用於登錄的字義及題型：同字義中翻英、其他字義、其他題型不使用 meaningFocus／showColZh', () => {
  const reg = J('content/derived-cue-register.json').entries;
  assert.deepEqual(reg.filter(e => e.priority).map(e => e.word), ['lead']);
  assert.deepEqual(reg.filter(e => e.meaningFocus).map(e => e.word), ['terminal']);
  assert.deepEqual(reg.filter(e => e.showColZh).map(e => e.word), ['term']);
  assert.ok(!reg.some(e => e.word === 'OK'), 'OK n. give the OK 不採用');
  for (const q of Object.values(QS)) {
    if (!['word-choice', 'spelling'].includes(q.questionType)) continue;
    if (q.questionId !== Q.terminal && sidOf(q.questionId) === 'CEEC108-L5-0890-S001') assert.match(q.questionText, /航廈；終端站/, q.questionId);
    if (q.questionId !== Q.term) assert.doesNotMatch(q.questionText, /，任期\)/, q.questionId);
  }
  assert.equal(QS[Q.leadWC], undefined);     // lead 中翻英逐題暫緩 (D-09)
});
test('[V2-B4-02] meaningFocus 必須逐字等於既有中文義項 (不是新語言內容)；不符即停止建置', () => {
  const x = info('CEEC108-L5-0890-S001');
  const r = ctx.ix.cueRegister.get(x.senseId);
  const keep = r.meaningFocus;
  r.meaningFocus = '機場';
  try { assert.throws(() => T.genSpelling(ctx.ix, x, ctx.rules, false), /meaningFocus「機場」不是 CEEC108-L5-0890-S001 的既有中文義項/); }
  finally { r.meaningFocus = keep; }
  // 登錄檔層級的檢查
  const dir = mkdtempSync(join(tmpdir(), 'v6k-cue-'));
  try {
    const base = { word: 'terminal', pos: 'n.', meaningZh: '航廈；終端站', action: 'cue', collocation: 'an airport terminal', types: ['spelling'] };
    for (const [bad, re] of [[{ meaningFocus: '機場' }, /不是 CEEC108-L5-0890-S001 的既有中文義項/], [{ meaningFocus: '航廈', types: ['word-choice'] }, /只用於 action cue 的拼字題/],
      [{ priority: 'first' }, /priority 只能是 register/], [{ showColZh: 'yes' }, /showColZh 只能是 true/]]) {
      writeFileSync(join(dir, 'derived-cue-register.json'), JSON.stringify({ entries: [{ ...base, ...bad }] }));
      assert.throws(() => D.loadCueRegister(dir, ctx.ix.infos), re, JSON.stringify(bad));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ------------------------------ 逐題暫緩 (D-04／D-08) ------------------------------ */
test('[R3-HOLD-01／R3-PROT-03] holds 64→88：原 64 筆不變，附加 24 筆 Howard 核准 phase-hold (附原始 SHA-256 及恢復條件)；這 24 題不產生、同字義其他題型照常', () => {
  const H = J('content/derived-holds.json').holds;
  // Final Targeted Closure (Howard 2026-12-16 22:59 台北核准) 另附加 miniature 拼字 1 筆 (第 89 筆；見 derived-rules-d2c.test.mjs)：
  // Remediation B 的 24 筆仍是第 65～88 筆，內容不變
  // D2 Main Sync (Howard 2026-12-17 04:58 台北核准) 再附加 overturn 拼字 1 筆 (第 90 筆；見 derived-rules-d2d.test.mjs)
  assert.equal(H.length, 90);
  assert.equal(new Set(H.map(h => h.questionId)).size, 90);
  assert.equal(H[88].questionId, 'Q-CEEC108-L5-0539-S001-SPD01');
  assert.equal(H[89].questionId, 'Q-CEEC108-L5-0599-S001-SPD01');
  const add = H.slice(64, 88);
  assert.deepEqual(add.map(h => h.questionId), HOLDS24);
  for (const h of add) {
    assert.equal(h.decision, 'phase-hold'); assert.equal(h.decidedBy, 'Howard Chang'); assert.equal(h.decidedAt, APPROVED_AT); assert.equal(h.heldAt, APPROVED_AT);
    assert.match(h.originalSha256, /^[0-9a-f]{64}$/); assert.ok(h.reasonZh && h.source && h.recoveryZh, h.questionId);
    assert.equal(h.senseId, sidOf(h.questionId));
    assert.equal(QS[h.questionId], undefined, h.questionId);
  }
  for (const q of [Q.okN, Q.tv, Q.consumer, Q.brassiere]) assert.ok(HOLDS24.includes(q), q);
  // 同字義其他題型照常產生 (逐題暫緩，不整詞刪除)
  for (const sid of ['CEEC108-L1-0597-S004', 'CEEC108-L1-0863-S002', 'CEEC108-L4-0199-S001']) assert.ok(Object.keys(QS).some(q => sidOf(q) === sid), sid);
});

/* ------------------------------ 拼法 (D-11～D-13) ------------------------------ */
test('[V2-SPV-01／R3-SPELL-01] premiss 只限 premise S001 拼字：接受 premise／premiss／Premiss，拒絕 premis、premisse、premises、premice、premisss', () => {
  const q = QS[Q.premise];
  assert.deepEqual(q.acceptedAnswers, ['premise', 'premiss']);
  const v = q.answerVariants.find(x => x.text === 'premiss');
  assert.equal(v.accepted, true); assert.equal(v.variety, 'UK');
  const chk = s => A.checkTyped(s, q.acceptedAnswers, { variants: q.answerVariants, lemma: 'premise', group: 'n' }).correct;
  for (const ok of ['premise', 'premiss', 'Premiss', ' premiss ']) assert.equal(chk(ok), true, ok);
  for (const bad of ['premis', 'premisse', 'premises', 'premice', 'premisss']) assert.equal(chk(bad), false, bad);
  const V = J('content/derived-answer-variants.json').variants;
  assert.deepEqual(V.filter(x => x.text === 'premiss').map(x => [x.questionId, x.decidedBy, x.decidedAt]), [[Q.premise, 'Howard Chang', APPROVED_AT]]);
  // 其他題目沒有 premiss
  for (const x of Object.values(QS)) if (x.questionId !== Q.premise) assert.ok(!(x.acceptedAnswers || []).includes('premiss'), x.questionId);
});
test('[V2-SPV-02] brassiere 拼字暫緩；independency 不在任何 acceptedAnswers／answerVariants', () => {
  assert.equal(QS[Q.brassiere], undefined);
  for (const q of Object.values(QS)) {
    const t = (q.acceptedAnswers || []).concat((q.answerVariants || []).map(v => v.text));
    assert.ok(!t.some(w => /independency/i.test(w)), q.questionId);
  }
  assert.ok(!J('content/derived-answer-variants.json').variants.some(v => /independency|brassi[eè]re/i.test(v.text)));
});
