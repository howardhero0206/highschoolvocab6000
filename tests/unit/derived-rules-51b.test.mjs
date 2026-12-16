/* 單元測試：Phase 5.1b D1 共同組題規則修正 (node --test tests/unit/)
   以 D1 最終審查 76 筆非 pass 問題歸納的共同規則撰寫 (先失敗、後修正)：
   SP-AMB／CT-ALT／WC-ALT 教材外競爭字反查、PHRASE 片語依存字義、LS-HETERONYM 同形異音、
   VALENCY 及物性相容、MC-DIST 例句語境同語意領域、WC-DIST 誘答彼此不近義、CT-CUE 作答前提示可見。
   這裡只測純函式及執行期呈現；完整候選題的逐題處置見 tests/phase5/test_phase51b.py。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDiskFetch } from './helpers/disk-fetch.mjs';
installDiskFetch();
const D = await import('../../tools/build_derived.mjs');
const L = await import('../../js/quiz/lang.js');
const { stemHTML } = await import('../../js/quiz/render.js');

/* ------------------------------ 規則版本 ------------------------------ */
test('引擎版本 (5.1b 為 1.3.0；5.1 D2 Remediation 改版為 1.4.0、Remediation A 改版為 1.5.0、Remediation B 改版為 1.6.0，見 derived-rules-d2b.test.mjs)；配對規則不改版 (4 題已授權配對維持 R-matching 1.1.0)', () => {
  // Remediation B (Howard 2026-12-16 18:46 台北核准)：引擎 1.5.0→1.6.0 為預期改版 (只改中翻英、拼字規則)，其他斷言不變
  assert.equal(D.ENGINE_VERSION, '1.6.0');
});

/* ------------------------------ VALENCY ------------------------------ */
test('VALENCY：及物性由詞性 (vt./vi.) 或文法欄位 (v.＋transitivity) 判定', () => {
  assert.equal(D.transitivityOf('vi.'), 'I');
  assert.equal(D.transitivityOf('vt.'), 'T');
  assert.equal(D.transitivityOf('v.', { transitivity: 'both' }), 'B');
  assert.equal(D.transitivityOf('v.', { transitivity: 'transitive' }), 'T');
  assert.equal(D.transitivityOf('v.', {}), 'U');
  assert.equal(D.transitivityOf('n.', {}), null);
});
test('VALENCY：相容＝相同及物性，或對方可及物可不及物／未標示', () => {
  assert.equal(D.valencyCompatible('I', 'T'), false);
  assert.equal(D.valencyCompatible('T', 'I'), false);
  assert.equal(D.valencyCompatible('I', 'I'), true);
  assert.equal(D.valencyCompatible('I', 'B'), true);
  assert.equal(D.valencyCompatible('T', 'U'), true);
  assert.equal(D.valencyCompatible('L', 'T'), false);
  assert.equal(D.VALENCY_MIN_COMPATIBLE, 2);
});

/* ------------------------------ PHRASE ------------------------------ */
const sense = (o) => ({ pos: 'n.', meaningZh: '', collocations: [], examples: [], grammarNotes: [], ...o });
test('PHRASE：固定用法字義 (中文標示「固定用法／固定片語」或文法說明限定於固定片語)', () => {
  const s = sense({ meaningZh: '利用；占便宜(固定用法)', collocations: [{ text: 'take advantage of sb', type: 'fixed-phrase', meaningZh: '利用某人；占某人便宜', particle: 'of' }],
    examples: [{ en: 'Some people take advantage of others.', target: { text: 'advantage' } }] });
  const p = D.phraseBinding(s, 'advantage');
  assert.equal(p.kind, 'fixed');
  assert.equal(p.colText, 'take advantage of sb');
  assert.equal(p.pattern, 'take ___ of sb');
  assert.equal(p.label, '固定片語');
});
test('PHRASE：成對連接詞 (既不……也不……)', () => {
  const s = sense({ pos: 'conj.', meaningZh: '既不……也不……', collocations: [{ text: 'neither A nor B', type: 'pattern', meaningZh: '既不 A 也不 B' }] });
  const p = D.phraseBinding(s, 'neither');
  assert.equal(p.kind, 'correlative');
  assert.equal(p.pattern, '___ A nor B');
});
test('PHRASE：介系詞依存的不及物動詞 (全部搭配同一介系詞、例句目標字後面就是該介系詞)', () => {
  const s = sense({ pos: 'vi.', meaningZh: '照顧；照料', collocations: [{ text: 'care for sb', type: 'verb-prep', particle: 'for' }, { text: 'care for animals', type: 'verb-prep', particle: 'for' }],
    examples: [{ en: 'My aunt cares for her elderly father every day.', target: { text: 'cares' } }] });
  const p = D.phraseBinding(s, 'care');
  assert.equal(p.kind, 'particle');
  assert.equal(p.pattern, '___ for sb');
  assert.equal(p.label, '搭配');
  // 一般動詞 (有不同類型搭配) 不算片語依存
  const s2 = sense({ pos: 'vi.', meaningZh: '申請', collocations: [{ text: 'apply for a job', type: 'verb-prep', particle: 'for' }, { text: 'apply online', type: 'pattern' }],
    examples: [{ en: 'She applied for the job.', target: { text: 'applied' } }] });
  assert.equal(D.phraseBinding(s2, 'apply'), null);
  // 「片語；短語」是字義本身，不是固定用法
  assert.equal(D.phraseBinding(sense({ meaningZh: '片語；短語', collocations: [{ text: 'a useful phrase', type: 'adj-noun' }] }), 'phrase'), null);
});
test('PHRASE：片語提示只遮住目標字，不洩漏答案', () => {
  assert.equal(D.blankPattern('take advantage of sb', 'advantage'), 'take ___ of sb');
  assert.equal(D.blankPattern('care for sb', 'care'), '___ for sb');
  assert.equal(D.blankPattern('neither A nor B', 'neither'), '___ A nor B');
  assert.equal(D.blankPattern('look after sb', 'care'), null);
});

/* ------------------------------ SP-AMB／CT-ALT／WC-ALT ------------------------------ */
test('SP-AMB：中文義項詞尾相同 (破裂／爆裂、堅稱／聲稱) 視為意思相近；不同詞尾不算', () => {
  assert.equal(D.meaningNear('破裂；故障', '爆裂；爆炸', 'v'), true);
  assert.equal(D.meaningNear('斷言；堅稱', '聲稱；指稱(未經證實)', 'v'), true);
  assert.equal(D.meaningNear('裙子', '鞋子', 'n'), false, '名詞不用詞尾判斷');
  assert.equal(D.meaningNear('登上', '附上', 'v'), false, '趨向補語不算核心語意');
  assert.equal(D.meaningNear('合約；契約', '契約；盟約'), true);
  assert.equal(D.meaningNear('安排；籌備', '任命；指派', 'v'), false);
  assert.equal(D.meaningNear('熊', '野豬'), false);
});
test('SP-AMB：教材外競爭字只排除題目，永不列為可接受答案或拼法變體', () => {
  const v = D.typedVariants('contract', { firstLetter: 'c', letterCount: 8 }, []) || [];
  assert.ok(!v.some(x => x.text === 'covenant'));
});

/* ------------------------------ LS-HETERONYM ------------------------------ */
test('LS-HETERONYM：常見同形異音字 (affect、record、present…) 在沒有實機語音驗收前不出聽力題', () => {
  for (const w of ['affect', 'record', 'present', 'object', 'contract']) assert.equal(L.isKnownHeteronym(w), true, w);
  for (const w of ['ability', 'bicycle', 'appear']) assert.equal(L.isKnownHeteronym(w), false, w);
});

/* ------------------------------ MC-DIST ------------------------------ */
test('MC-DIST：名詞字義的語意類別 (依中文詞尾)', () => {
  const c = g => [...L.semClassesOf(g)];
  assert.deepEqual(c('熊'), ['animal']);
  assert.deepEqual(c('腳踏車'), ['vehicle']);
  assert.deepEqual(c('零錢；硬幣'), ['money']);
  assert.deepEqual(c('州；邦'), ['region']);
  assert.deepEqual(c('倡議者；支持者'), ['person']);
  assert.deepEqual(c('媒體'), []);
  // D1 No. 48：「一刻鐘」是時間，不是裝置；No. 46：光線與聲音、溫度同屬物理環境條件；No. 306／333：表單資料、書寫面
  assert.deepEqual(c('一刻鐘'), ['time']);
  assert.deepEqual(c('燈；光源'), ['device']);
  assert.deepEqual(c('噪音；聲響'), ['light']);
  assert.deepEqual(c('黑暗'), ['light']);
  assert.deepEqual(c('地址'), ['info']);
  assert.deepEqual(c('布告板；書寫板'), ['surface']);
});

/* ------------------------------ CT-CUE ------------------------------ */
test('CT-CUE：例句填空的中文翻譯在作答前 (run 模式) 就顯示', () => {
  const q = { type: 'cloze-typing', questionText: 'We saw a brown _____ at the zoo.', translation: '我們在動物園看到一隻棕熊。', correctAnswer: 'bear', hint: { firstLetter: 'b', letterCount: 4 } };
  const html = stemHTML(q, null, 'run', {});
  assert.match(html, /棕熊/);
  assert.doesNotMatch(html, /bear/);
});
