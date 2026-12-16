/* 單元測試：Phase 5.1 D2 Remediation (引擎 1.4.0；中翻英、拼字 1.3.0) 及組卷題面等價去重／答案洩露防護 (node --test tests/unit/*.test.mjs)
   依 ChatGPT D2 FINAL (867 題，52 筆非 pass) 及 D2 Extended Risk Review FINAL (延伸 416 題，98 筆非 pass、35 個正常用法保護案例) 歸納的共同規則撰寫：
   SENSE-FORM-GATE 單複數詞形閘門、WC-NUM-FUNCTION／WC-FUNCTION／WC-NUMBER 誘答功能相容、D2_DUPLICATE_AUDIT 組卷去重。
   這裡只測純函式；完整候選題的逐題處置見 tests/phase5/test_phase51_d2.py。先在修正前 (v0.16.2，95205ad) 執行確認失敗，修正後轉綠。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';
installDiskFetch();
const D = await import('../../tools/build_derived.mjs');
const B = await import('../../js/quiz/builder.js');
const bank = await import('../../js/quiz/bank.js');
await bank.loadBase();

const cand = (tnorm, group, gloss, f = null) => ({ tnorm, group, gloss, f });

/* ------------------------------ 版本 ------------------------------ */
test('引擎 1.4.0 → 1.5.0 → 1.6.0 (D2 Remediation 中翻英、拼字 1.3.0；Remediation A 再改版為 1.4.0，見 derived-rules-d2a.test.mjs；Remediation B 再改版為 1.5.0，見 derived-rules-d2b.test.mjs)', () => {
  // Remediation B (Howard 2026-12-16 18:46 台北核准)：引擎 1.6.0 為預期改版
  assert.equal(D.ENGINE_VERSION, '1.6.0');
});

/* ------------------------------ SENSE-FORM-GATE ------------------------------ */
test('SENSE-FORM-GATE：單數詞形答案＋同一字義並列單數義項與「(複數)」義項 → 中翻英、拼字不出題 (thank、tropic 個別教材疑慮另以審查暫緩處理)', () => {
  assert.match(D.numberFormGate(cand('grocery', 'n', '食品雜貨店；食品雜貨(複數)')), /混合單數及複數/);
  assert.match(D.numberFormGate(cand('widget', 'n', '小器具；零件(複數)')), /混合單數及複數/);
});
test('SENSE-FORM-GATE 反向：答案本身是複數詞形或整個字義標示複數時照常出題', () => {
  assert.equal(D.numberFormGate(cand('earrings', 'n', '耳環(複數，常指一對)', { formType: 'plural' })), null);
  assert.equal(D.numberFormGate(cand('headphones', 'n', '耳機(常用複數)')), null);     // 答案詞形已是複數
  assert.equal(D.numberFormGate(cand('bacteria', 'n', '細菌(複數)')), null);           // 不規則複數 (每個義項都標示複數)
  assert.equal(D.numberFormGate(cand('clothes', 'n', '衣服(複數)')), null);
  assert.equal(D.numberFormGate(cand('salmon', 'n', '鮭魚')), null);
  // 「常用複數／通常複數」只是用法說明，單數仍合法 (延伸審查判定 pass)
  assert.equal(D.numberFormGate(cand('direction', 'n', '指示；說明(常用複數)')), null);
  assert.equal(D.numberFormGate(cand('ruin', 'n', '廢墟(常用複數)；毀滅')), null);
  assert.equal(D.numberFormGate(cand('fume', 'n', '煙霧；氣體(通常複數)')), null);
  assert.equal(D.isPluralForm(cand('bacteria', 'n', '細菌(複數)')), true);
  assert.equal(D.isPluralForm(cand('thank', 'n', '感謝(常用複數)')), false);
});

/* ------------------------------ 誘答功能類別 ------------------------------ */
test('功能類別：封閉詞類清單＋中文字義共同判定 (同一詞形的一般義項不受影響)', () => {
  const fc = (w, g, s) => D.functionClass(cand(w, g, s));
  assert.equal(fc('hundred', 'n', '一百；百'), 'numeral');
  assert.equal(fc('dozen', 'n', '一打；十二個'), 'numeral');
  assert.equal(fc('third', 'adj', '第三的'), 'ordinal');
  assert.equal(fc('third', 'n', '三分之一'), 'fraction');
  assert.equal(fc('quarter', 'n', '四分之一'), 'fraction');
  assert.equal(fc('quarter', 'n', '一刻鐘'), 'time-unit');
  assert.equal(fc('half', 'n', '一半'), 'fraction');
  assert.equal(fc('twice', 'adv', '兩次；兩倍'), 'multiplier');
  assert.equal(fc('double', 'adj', '兩倍的；雙的'), 'multiplier');
  assert.equal(fc('triple', 'v', '增至三倍'), 'multiplier-verb');
  assert.equal(fc('any', 'adj', '任何的；一些(疑問或否定句)'), 'determiner');
  assert.equal(fc('these', 'adj', '這些的(指示限定詞)'), 'determiner');
  assert.equal(fc('then', 'adj', '當時的'), 'temporal');
  assert.equal(fc('whereabouts', 'adv', '在哪一帶'), 'interrogative');
  assert.equal(fc('plural', 'adj', '複數的'), 'grammar-term');
  assert.equal(D.functionClass(cand('earrings', 'n', '耳環(複數，常指一對)', { formType: 'plural' })), 'plural');
  // 一般義項：second「秒」、double「替身」、動詞 double「加倍」以外的一般動詞、ill「生病的」
  assert.equal(fc('second', 'n', '秒'), 'regular');
  assert.equal(fc('double', 'n', '替身'), 'regular');
  assert.equal(fc('ill', 'adj', '生病的'), 'regular');
  assert.equal(fc('cute', 'adj', '可愛的'), 'regular');
  assert.equal(fc('even', 'adj', '偶數的'), 'regular');
});
test('功能相容：對稱類別雙向限制；複數、時間單位、文法術語只限制正解這一方；倍數動詞可用一般動詞', () => {
  const c = (w, g, s, f) => cand(w, g, s, f);
  // 一般正解不用數詞、限定詞、時間定語、疑問副詞當誘答 (ill 的誘答 any、own；cute 的誘答 then)
  assert.equal(D.functionCompatible('regular', c('any', 'adj', '任何的')), false);
  assert.equal(D.functionCompatible('regular', c('then', 'adj', '當時的')), false);
  assert.equal(D.functionCompatible('regular', c('hundred', 'n', '一百')), false);
  assert.equal(D.functionCompatible('regular', c('calm', 'adj', '冷靜的')), true);
  // 倍數動詞可以當一般題誘答；複數詞形原為單向 (可當一般題誘答)，Remediation A PR01 (Howard 2026-12-16 核准) 改為已確認的複數限定詞形不當一般名詞誘答
  assert.equal(D.functionCompatible('regular', c('earrings', 'n', '耳環(複數)', { formType: 'plural' })), false);
  assert.equal(D.functionCompatible('regular', c('ethics', 'n', '倫理學；倫理規範', { formType: 'plural' })), true);   // 混合語法數不封鎖
  assert.equal(D.functionCompatible('regular', c('double', 'v', '加倍')), true);
  // 正解是特殊類別：誘答必須同類
  assert.equal(D.functionCompatible('numeral', c('thousand', 'n', '一千')), true);
  assert.equal(D.functionCompatible('numeral', c('table', 'n', '桌子')), false);
  assert.equal(D.functionCompatible('plural', c('socks', 'n', '襪子(複數)', { formType: 'plural' })), true);
  assert.equal(D.functionCompatible('plural', c('sock', 'n', '襪子')), false);
  assert.equal(D.functionCompatible('determiner', c('each', 'adj', '每一個的')), true);
  assert.equal(D.functionCompatible('determiner', c('cute', 'adj', '可愛的')), false);
  assert.equal(D.functionCompatible('temporal', c('former', 'adj', '以前的；前任的')), true);
  assert.equal(D.functionCompatible('temporal', c('red', 'adj', '紅色的')), false);
  assert.equal(D.functionCompatible('time-unit', c('century', 'n', '世紀')), true);
  assert.equal(D.functionCompatible('time-unit', c('second', 'n', '秒')), true);
  assert.equal(D.functionCompatible('time-unit', c('second', 'adj', '第二的')), false);
  // 倍數動詞：一般動詞誘答合法 (延伸 No.251 double v.)，選取時另優先倍數動詞 (No.321)；數詞等特殊類別仍不相容
  assert.equal(D.functionCompatible('multiplier-verb', c('swim', 'v', '游泳')), true);
  assert.equal(D.functionCompatible('multiplier-verb', c('double', 'v', '加倍')), true);
  assert.equal(D.functionCompatible('multiplier-verb', c('hundred', 'n', '一百')), false);
  assert.ok(D.SPECIAL_FUNCTION.has('determiner') && !D.SPECIAL_FUNCTION.has('plural'));
});

/* ------------------------------ 組卷：題面等價去重及答案洩露防護 ------------------------------ */
const sp = (id, zh, ans, extra = {}) => ({ questionId: id, questionType: 'spelling', questionText: zh, correctAnswer: ans, acceptedAnswers: [ans], options: [], ...extra });
const wc = (id, zh, ans, opts) => ({ questionId: id, questionType: 'word-choice', questionText: zh, correctAnswer: ans, options: opts.map((t, i) => ({ key: 'ABCD'[i], text: t })) });
const mc = (id, word, ans, opts) => ({ questionId: id, questionType: 'meaning-choice', questionText: word, correctAnswer: ans, options: opts.map((t, i) => ({ key: 'ABCD'[i], text: t })) });

test('題面等價：L1 與 L6 兩個 chair 官方詞條的拼字題 (題幹、正解相同) 同一份測驗只出一題；題目 ID 各自保留', () => {
  const a = sp('Q-CEEC108-L1-0155-S002-SPD01', 'n. 主席；主持人', 'chair');
  const b = sp('Q-CEEC108-L6-0138-S001-SPD01', 'n. 主席；主持人', 'chair');
  assert.equal(B.faceKey({ ...a, type: 'spelling' }), B.faceKey({ ...b, type: 'spelling' }));
  const g = B.quizGuard();
  assert.equal(g.taken('spelling', a), null);
  g.add('spelling', a);
  assert.equal(g.taken('spelling', b), 'face');
  assert.notEqual(a.questionId, b.questionId);
});
test('答案洩露：輸入題答案不可在同一份測驗其他題目的正解、選項或單字題幹出現 (前後兩個方向)', () => {
  const spell = sp('S', 'n. 椅子', 'chair');
  let g = B.quizGuard();
  g.add('word-choice', wc('W', 'n. 主席', 'chair', ['table', 'chair', 'sofa', 'desk']));
  assert.equal(g.taken('spelling', spell), 'answer-shown');
  g = B.quizGuard();
  g.add('meaning-choice', mc('M', 'chair', '椅子', ['椅子', '桌子', '床', '燈']));
  assert.equal(g.taken('spelling', spell), 'answer-shown');
  g = B.quizGuard();
  g.add('word-choice', wc('W2', 'n. 桌子', 'table', ['table', 'chair', 'sofa', 'desk']));      // chair 當誘答也會看到拼法
  assert.equal(g.taken('spelling', spell), 'answer-shown');
  g = B.quizGuard();
  g.add('spelling', spell);
  assert.equal(g.taken('word-choice', wc('W3', 'n. 沙發', 'sofa', ['sofa', 'chair', 'bed', 'lamp'])), 'reveals-typed-answer');
  assert.ok(g.taken('spelling', sp('S2', 'n. 主席', 'chair')));   // 兩題輸入題答案相同只出一題
});
test('反向：不同字詞、不同題型的一般組合不受影響；選擇題之間不互相限制 (不合併不同字義)', () => {
  const g = B.quizGuard();
  g.add('word-choice', wc('W', 'n. 主席', 'chair', ['table', 'chair', 'sofa', 'desk']));
  assert.equal(g.taken('word-choice', wc('W4', 'n. 椅子', 'chair', ['lamp', 'chair', 'bed', 'rug'])), null);   // 題幹不同 → 不是題面等價
  assert.equal(g.taken('meaning-choice', mc('M', 'chair', '椅子', ['椅子', '桌子', '床', '燈'])), null);
  assert.equal(g.taken('spelling', sp('S', 'n. 窗戶', 'window')), null);
  assert.equal(B.faceKey({ type: 'matching', questionText: '配對' }), null);
  assert.deepEqual(B.typedAnswers({ type: 'word-choice', correctAnswer: 'chair' }), []);
});

test('正式題庫組卷：多個種子、全部已開放題型，輸入題答案不在其他題目出現、沒有題面等價題 (題目 ID 不變)', async () => {
  const index = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
  const levelOf = sid => Number(sid.split('-')[1].slice(1));
  const scope = Object.keys(index.senses).map(sid => ({ s: { senseId: sid, ceecLevel: levelOf(sid) }, e: { entryId: sid.replace(/-S\d{3}$/, '') } }));
  const data = { senseToEntry: new Map(scope.map(x => [x.s.senseId, x.e.entryId])), senseById: new Map() };
  const want = ['word-choice', 'spelling', 'meaning-choice', 'cloze-typing', 'listen-spell', 'pos-choice'];
  await bank.loadTypes(want, [1, 2, 3, 4, 5, 6]);
  const av = B.availability(scope, { speech: true });
  const types = want.filter(t => av.byType[t] && av.byType[t].questions);
  assert.ok(types.includes('spelling') && types.includes('word-choice'));
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), types, size: 'custom', customSize: 200 });
  for (const seed of ['d2-a', 'd2-b', 'd2-c', 'd2-d']) {
    const { questions } = B.buildQuiz({ data, cfg, scope, avail: av, seed });
    assert.ok(questions.length >= 150, `${seed}: ${questions.length}`);
    assert.equal(new Set(questions.map(q => q.questionId)).size, questions.length);
    const faces = questions.map(q => B.faceKey(q)).filter(Boolean);
    assert.equal(new Set(faces).size, faces.length, seed);
    questions.forEach((t, i) => {
      const ans = B.typedAnswers(t);
      if (!ans.length) return;
      questions.forEach((q, j) => {
        if (i !== j) assert.ok(!B.quizTargets(q).some(w => ans.includes(w)), `${seed}: ${t.questionId} 的答案出現在 ${q.questionId}`);
      });
    });
  }
});
