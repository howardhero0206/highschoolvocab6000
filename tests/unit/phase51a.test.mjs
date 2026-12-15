/* 單元測試：Phase 5.1a G0 前置修正 (node --test tests/unit/)
   G0-2 answerVariants 題目規格優先 (H-3)、lemma／group；G0-3 新使用者預設題型；G0-4 題型開放策略 (H-2)；
   英翻中／聽音辨義 1.2.0 解析與實際選項排列一致。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
installDiskFetch();
const { checkTyped } = await import('../../js/quiz/answer.js');
const { grade } = await import('../../js/quiz/scoring.js');
const { typedVariants } = await import('../../tools/build_derived.mjs');
const { lexTables, decodeSource, toRuntime } = await import('../../js/quiz/derived-ref.js');
const B = await import('../../js/quiz/builder.js');
const bank = await import('../../js/quiz/bank.js');
const { DEFAULT_TYPE_POLICY, QUIZ_TYPES } = await import('../../js/quiz/types.js');
await bank.loadBase();

const index = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
const levelOf = sid => Number(sid.split('-')[1].slice(1));
const allScope = Object.keys(index.senses).map(sid => ({ s: { senseId: sid, ceecLevel: levelOf(sid) }, e: { entryId: sid.replace(/-S\d{3}$/, '') } }));

/* ------------------------------ G0-2：答案變體 ------------------------------ */
test('G0-2 組題：首字母、字母數相同的拼法變體接受；不同則不接受並說明', () => {
  const c = typedVariants('center', { firstLetter: 'c', letterCount: 6 }, [{ text: 'centre', variety: 'UK' }]);
  assert.deepEqual(c, [{ text: 'centre', variety: 'UK', accepted: true, reasonZh: '英式拼法，首字母及字母數與提示相同，接受' }]);
  const col = typedVariants('color', { firstLetter: 'c', letterCount: 5 }, []);
  assert.equal(col.length, 1);
  assert.equal(col[0].accepted, false);
  assert.equal(col[0].reasonZh, '英式拼法有 6 個字母，與字母數提示 5 不符');
  const es = typedVariants('aesthetic', { firstLetter: 'a', letterCount: 9 }, []);
  assert.equal(es[0].accepted, false);
  assert.match(es[0].reasonZh, /首字母/);
  assert.equal(typedVariants('apple', { firstLetter: 'a', letterCount: 5 }, []), undefined);
  const cap = typedVariants('Center', { firstLetter: 'C', letterCount: 6 }, []);
  assert.equal(cap[0].text, 'Centre', '句首大寫的填空題保留大寫');
  const cosy = typedVariants('cozy', { firstLetter: 'c', letterCount: 4 }, [{ text: 'cosy', variety: 'UK' }]);
  assert.equal(cosy.length, 1, '教材變體與對照表變體不重複列出');
});

test('G0-2 評分：題目規格優先於全域英美拼法設定', () => {
  const V = [{ text: 'centre', variety: 'UK', accepted: true, reasonZh: 'x' }];
  // 已列入 acceptedAnswers：完全正確並附說明
  const a = checkTyped('centre', ['center', 'centre'], { variants: V, allowVariants: false });
  assert.equal(a.correct, true);
  assert.equal(a.verdict, 'correct');
  assert.match(a.note, /英式拼法/);
  // 規格接受但未列入 acceptedAnswers (舊資料)：仍判正確
  assert.equal(checkTyped('centre', ['center'], { variants: V, allowVariants: false }).verdict, 'variant');
  // 規格不接受：即使全域設定接受英美拼法，也判為不接受並說明原因
  const R = [{ text: 'colour', variety: 'UK', accepted: false, reasonZh: '英式拼法有 6 個字母，與字母數提示 5 不符' }];
  const r = checkTyped('colour', ['color'], { variants: R, allowVariants: true });
  assert.equal(r.verdict, 'variant-rejected');
  assert.equal(r.correct, false);
  assert.equal(r.note, '本題不接受這個英式拼法：英式拼法有 6 個字母，與字母數提示 5 不符。標準答案為 color。');
  // 題目沒有逐題判定的變體：維持全域設定 (H-3「沒有明確限制時接受符合語境的英美拼法」)
  assert.equal(checkTyped('colour', ['color'], { variants: [] }).verdict, 'variant');
  assert.equal(checkTyped('colour', ['color'], { variants: [], allowVariants: false }).verdict, 'variant-off');
  // 大小寫、連字號、詞形仍照原規則
  assert.equal(checkTyped('CENTRE', ['center', 'centre'], { variants: V }).correct, true);
  assert.equal(checkTyped('Centre', ['center', 'centre'], { variants: V, caseSensitive: true }).verdict, 'case');
  assert.equal(checkTyped('check up', ['checkup', 'check-up'], { variants: [{ text: 'check-up', accepted: true, variety: 'UK' }] }).verdict, 'hyphen');
  assert.equal(checkTyped('centres', ['center', 'centre'], { variants: V, lemma: 'center', group: 'n' }).verdict, 'spelling');
  assert.equal(checkTyped('centers', ['center', 'centre'], { variants: V, lemma: 'center', group: 'n' }).verdict, 'wrong-form');
});

test('G0-2 Howard 核定的 sprung 維持完全正確', () => {
  const V = [{ text: 'sprung', variety: 'US', accepted: true, reasonZh: 'spring 的過去式 sprang／sprung 皆可接受 (Howard 2026-12-13 決定)。' }];
  const r = checkTyped('sprung', ['sprang', 'sprung'], { variants: V, lemma: 'spring', group: 'v' });
  assert.equal(r.verdict, 'correct');
  assert.equal(r.correct, true);
  assert.equal(r.note, undefined, '不是英美拼法，不加註英美拼法說明');
});

test('G0-2 grade() 帶入題目 answerVariants', () => {
  const q = { type: 'spelling', correctAnswer: 'color', acceptedAnswers: ['color'], answerVariants: [{ text: 'colour', variety: 'UK', accepted: false, reasonZh: 'x' }], lemma: 'color', group: 'n' };
  const g = grade(q, { value: 'colour' }, { allowVariants: true });
  assert.equal(g.correct, false);
  assert.equal(g.verdict, 'variant-rejected');
  assert.equal(g.autoReason, null);
  assert.equal(grade(q, { value: 'colors' }).autoReason, 'form');
  // v0.15.6 舊測驗快照沒有 answerVariants：沿用原判定
  assert.equal(grade({ ...q, answerVariants: undefined }, { value: 'colour' }).correct, true);
});

/* ------------------------------ G0-2：執行期重建 ------------------------------ */
const LEX = {
  forms: [['CEEC108-L1-0001-F01', 'apple', 1], ['CEEC108-L1-0002-F01', 'banana', 1], ['CEEC108-L1-0003-F01', 'cherry', 1], ['CEEC108-L1-0004-F01', 'grape', 1],
    ['CEEC108-L1-0005-F01', 'center', 1], ['CEEC108-L1-0006-F01', 'walk', 1]],
  senses: [['CEEC108-L1-0001-S001', 0, 'n.', '蘋果', 'A2', 1, 1], ['CEEC108-L1-0002-S001', 1, 'n.', '香蕉', 'A2', 1, 1], ['CEEC108-L1-0003-S001', 2, 'n.', '櫻桃', 'A2', 1, 1],
    ['CEEC108-L1-0004-S001', 3, 'n.', '葡萄', 'A2', 1, 1], ['CEEC108-L1-0005-S001', 4, 'n.', '中心', 'A2', 1, 1], ['CEEC108-L1-0006-S001', 5, 'v.', '走路', 'A2', 1, 1]],
  examples: [['CEEC108-L1-0006-S001-EX02', 'We walked to school together.', '我們一起走路上學。', 'walked']],
};
const T = (() => { const t = lexTables(LEX); t.formById = new Map(t.forms.map(f => [f.formId, f])); t.senseById = new Map(t.senses.map(s => [s.senseId, s])); return t; })();

test('G0-2 執行期輸入題帶入 answerVariants、lemma、group', () => {
  const av = [{ text: 'centre', variety: 'UK', accepted: true, reasonZh: '英式拼法，首字母及字母數與提示相同，接受' }];
  const sp = toRuntime(decodeSource([4, { acc: ['center', 'centre'], av }], 'spelling', '1.1.0', 1, T), T);
  assert.deepEqual(sp.answerVariants, [{ text: 'centre', accepted: true, variety: 'UK', reasonZh: av[0].reasonZh }]);
  assert.deepEqual(sp.acceptedAnswers, ['center', 'centre']);
  assert.equal(sp.lemma, 'center');
  assert.equal(sp.group, 'n');
  const ct = toRuntime(decodeSource([5, 0], 'cloze-typing', '1.1.0', 1, T), T);
  assert.equal(ct.lemma, 'walk');
  assert.equal(ct.group, 'v');
  assert.equal(grade({ ...ct, type: 'cloze-typing' }, { value: 'walk' }).verdict, 'wrong-form', '詞形錯誤判定在 Derived 題生效');
  const mc = toRuntime(decodeSource([0, 1, 2, 3, '0123'], 'meaning-choice', '1.2.0', 1, T), T);
  assert.equal(mc.lemma, undefined, '選擇題不加詞形欄位');
  assert.deepEqual(B.snapshot(sp).answerVariants, sp.answerVariants, '測驗快照保留答案變體');
});

test('英翻中 1.2.0 解析逐一對應選項，與選項排列無關', () => {
  for (const perm of ['0123', '1023', '3210', '2301', '1302']) {
    const q = decodeSource([0, 1, 2, 3, perm], 'meaning-choice', '1.2.0', 1, T);
    assert.doesNotMatch(q.explanation, /依序/);
    const others = q.options.filter(o => o.text !== q.correctAnswer);
    const want = others.map(o => { const s = T.senseById.get(o.senseId); return `「${o.text}」是 ${s.target}(${s.pos})的字義`; }).join('；');
    assert.equal(q.explanation, `apple(n.)的意思是「蘋果」。其他選項：${want}。`);
    // 測驗時選項重新排列：每個選項文字仍可在解析中找到對應的字
    for (const o of others) assert.ok(q.explanation.includes(`「${o.text}」是 ${T.senseById.get(o.senseId).target}(`));
  }
  const li = decodeSource([0, 1, 2, 3, '1023'], 'listening', '1.2.0', 1, T);
  assert.match(li.explanation, /^播放的字是 apple\(n\.\)，意思是「蘋果」。其他選項：「香蕉」是 banana\(n\.\)的字義；/);
  // 1.1.0 舊版句型仍可重建 (舊授權題與快照不受影響)
  assert.match(decodeSource([0, 1, 2, 3, '1023'], 'meaning-choice', '1.1.0', 1, T).explanation, /其他選項依序是 banana\(n\.\)、cherry\(n\.\)、grape\(n\.\) 的字義。$/);
});

/* ------------------------------ G0-3：新使用者預設題型 ------------------------------ */
test('G0-3 新使用者預設題型依目前範圍可出題的題型選取', () => {
  const av = B.availability(allScope, { speech: true });
  const fresh = B.defaultConfig();
  assert.equal(fresh.typesAuto, true);
  // v0.16.1 起英翻中 (Howard 逐題授權) 已開放：預設題型可直接出題 (A-01 已解決；未開放時的改選另以模擬範圍測試)
  assert.deepEqual(B.typesFor(fresh, av), ['meaning-choice'], 'v0.16.1：預設英翻中可出題');
  const r = B.resolveAutoTypes(fresh, av);
  assert.deepEqual(r.types, ['meaning-choice']);
  const noMc = { byType: Object.fromEntries(Object.entries(av.byType).map(([k, v]) => [k, k === 'meaning-choice' ? { ...v, questions: 0 } : v])) };
  assert.equal(B.typesFor(fresh, noMc).length, 0, '重現 A-01：英翻中不可出題時原預設為 0 題');
  assert.equal(B.resolveAutoTypes(fresh, noMc).types.length, 1);
  assert.ok(noMc.byType[B.resolveAutoTypes(fresh, noMc).types[0]].questions > 0);
  assert.ok(av.byType[r.types[0]].questions > 0);
  assert.ok(B.typesFor(r, av).length > 0 && B.capacity(r, av, allScope) > 0, '新使用者可直接開始測驗');
  // 依範圍：只有配對題可出時改選配對
  const fake = { byType: Object.fromEntries(QUIZ_TYPES.map(t => [t.key, { questions: t.key === 'matching' ? 2 : 0 }])) };
  assert.deepEqual(B.resolveAutoTypes(fresh, fake).types, ['matching']);
  // 已開放的英翻中優先
  const mcOpen = { byType: Object.fromEntries(QUIZ_TYPES.map(t => [t.key, { questions: ['meaning-choice', 'cloze-choice'].includes(t.key) ? 10 : 0 }])) };
  assert.deepEqual(B.resolveAutoTypes({ ...fresh, types: ['cloze-choice'] }, mcOpen).types, ['cloze-choice'], '目前選取的題型可出題時不更動');
  assert.deepEqual(B.resolveAutoTypes(fresh, mcOpen).types, ['meaning-choice']);
});

test('G0-3 不覆寫學生自訂及 v0.15.6 已儲存的設定', () => {
  const av = B.availability(allScope, { speech: true });
  const saved = B.sanitizeConfig({ v: 1, mode: 'custom', types: ['meaning-choice'], size: 20 });   // v0.15.6 格式 (沒有 typesAuto)
  assert.equal(saved.typesAuto, false);
  assert.equal(B.resolveAutoTypes(saved, av), saved);
  const mine = B.sanitizeConfig({ ...B.defaultConfig(), types: ['polysemy', 'preposition'], typesAuto: false });
  assert.deepEqual(B.resolveAutoTypes(mine, av).types, ['polysemy', 'preposition']);
  const mixed = B.sanitizeConfig({ ...B.defaultConfig(), mode: 'mixed' });
  assert.equal(B.resolveAutoTypes(mixed, av), mixed, '非自選模式不調整題型');
});

/* ------------------------------ G0-4：題型開放策略 ------------------------------ */
test('G0-4 題型開放策略：正式設定與程式預設相同，且已寫入題庫索引', () => {
  const pol = JSON.parse(readFileSync(join(ROOT, 'content/quiz-type-policy.json'), 'utf8'));
  Object.values(pol.types).forEach(x => delete x.noteZh);     // 說明文字不寫入題庫索引
  assert.deepEqual(pol.types, JSON.parse(JSON.stringify(DEFAULT_TYPE_POLICY)));
  assert.deepEqual(index.typePolicy, pol.types);
  assert.deepEqual(bank.typePolicy(), pol.types);
});

test('G0-4 新題型取得授權後只在自選題型出現，混合與學習計畫題型比例不變', () => {
  const base = B.availability(allScope, { speech: true });
  const opened = { byType: Object.fromEntries(Object.entries(base.byType).map(([k, v]) => [k, ['spelling', 'meaning-choice'].includes(k) ? { ...v, questions: 500, reason: null } : v])) };
  const cfgMixed = { ...B.defaultConfig(), mode: 'mixed' };
  assert.deepEqual(B.typesFor(cfgMixed, opened), B.typesFor(cfgMixed, base), '混合測驗題型不因授權改變');
  assert.deepEqual(B.typesFor({ ...cfgMixed, mode: 'weakness' }, opened), B.typesFor(cfgMixed, base), '弱點測驗同混合');
  assert.deepEqual(B.typesFor(cfgMixed, opened, 'plan'), B.typesFor(cfgMixed, base, 'plan'), '學習計畫題型不因授權改變');
  const custom = { ...B.defaultConfig(), types: ['spelling', 'cloze-choice'], typesAuto: false };
  assert.deepEqual(B.typesFor(custom, opened), ['spelling', 'cloze-choice'], '自選題型可以選');
  assert.deepEqual(B.typesFor(custom, opened, 'plan'), ['cloze-choice'], '學習計畫指定題型時仍依計畫策略篩選');
  // 混合測驗原本可用的題型 (v0.15.6) 全部保留；v0.16.1 授權的新題型 (只開放自選) 不納入
  const CUSTOM_ONLY = ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'pos-choice', 'listening', 'listen-spell'];
  assert.deepEqual(B.typesFor(cfgMixed, base).sort(), QUIZ_TYPES.map(t => t.key).filter(t => base.byType[t].questions > 0 && !CUSTOM_ONLY.includes(t)).sort());
  assert.ok(CUSTOM_ONLY.slice(0, 5).every(t => base.byType[t].questions > 0), 'v0.16.1：五種新題型在自選可出題');
  assert.deepEqual(B.typesFor({ ...custom, types: CUSTOM_ONLY.slice(0, 5) }, base), CUSTOM_ONLY.slice(0, 5));
});
