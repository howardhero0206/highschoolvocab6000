/* Phase 5.1a 補修 2 (G0-R03／G0-R04)：核准內容指紋 (js/quiz/fingerprint.js、tools/v6klib.py content_fingerprint)
   - 新測驗快照記錄 fp＝核心索引指紋；以快照內容重算的指紋也相同 (向下相容沒有 fp 的舊紀錄)。
   - 正解、可接受答案、拼法變體、拼字提示、語音、配對英文／中文、選項改變 → changed；解析不影響；翻譯只在作答時可見的題型 (例句填空、克漏字類，5.1b) 列入。
   - Python 與網站的正規化及指紋完全相同。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { installDiskFetch, ROOT } from './helpers/disk-fetch.mjs';

const F = await import('../../js/quiz/fingerprint.js');
const SYN = {
  questionId: 'Q-CEEC108-L1-0153-S001-LSD01', questionType: 'listen-spell', senseId: 'CEEC108-L1-0153-S001', entryId: 'CEEC108-L1-0153', source: 'lexicon-auto', origin: 'derived',
  ruleId: 'R-listen-spell', ruleVersion: '1.1.0', questionText: '中心；中央', correctAnswer: 'center', acceptedAnswers: ['center'],
  answerVariants: [{ text: 'centre', accepted: true, noteZh: '英式拼法' }], hint: { first: 'c', length: 6 }, audio: 'center', lemma: 'center', group: 'n',
  explanation: 'center (n.)：中心', partOfSpeech: 'n.', options: [], difficulty: 'A2',
};
const SYN_MC = {
  questionId: 'Q-CEEC108-L1-0153-S001-MCD01', questionType: 'meaning-choice', senseId: 'CEEC108-L1-0153-S001', source: 'lexicon-auto', origin: 'derived', ruleId: 'R-meaning-choice', ruleVersion: '1.2.0',
  questionText: 'center', correctAnswer: '中心；中央', acceptedAnswers: ['中心；中央'], partOfSpeech: 'n.', explanation: '…',
  options: [{ text: '中心；中央', senseId: 'CEEC108-L1-0153-S001' }, { text: '角落', senseId: 'CEEC108-L1-0200-S001' }, { text: '邊緣', senseId: 'CEEC108-L4-0300-S001' }, { text: '表面', senseId: 'CEEC108-L3-0400-S001' }],
};
const fpSyn = await F.fingerprint(SYN);
const fpMc = await F.fingerprint(SYN_MC);
const idx = JSON.parse(readFileSync(join(ROOT, 'data/quiz/index.json'), 'utf8'));
// v0.16.1：原 4 題配對＋Howard 逐題授權 990 題 (content/review/phase5-1b/HOWARD_STAGE1_AUTHORIZATION.json)
// v0.16.2：＋聽力 182 題 (HOWARD_STAGE2_AUTHORIZATION.json，Howard 豁免 TTS 實機驗收)
const howardList = f => JSON.parse(readFileSync(join(ROOT, 'content/review/phase5-1b', f), 'utf8')).questions.map(x => x.questionId);
const STAGE1 = howardList('HOWARD_STAGE1_AUTHORIZATION.json');
const STAGE2 = howardList('HOWARD_STAGE2_AUTHORIZATION.json');
// Phase 5.1 D2 正式授權 (Howard 2026-12-17 06:22:30 台北)：＋D2 12 單位整級授權 16,531 題 (content/review/phase5-1-d2/HOWARD_D2_AUTHORIZATION.json)
const D2 = JSON.parse(readFileSync(join(ROOT, 'content/review/phase5-1-d2/HOWARD_D2_AUTHORIZATION.json'), 'utf8')).questions.map(x => x.questionId);
assert.equal(D2.length, 16531);
assert.equal(Object.keys(idx.fingerprints).length, 4 + STAGE1.length + STAGE2.length + D2.length, '正式資料的已授權 Derived 題＝原 4 題配對＋第一、二階段逐題授權＋D2 整級授權');
assert.ok(D2.every(q => idx.fingerprints[q]), 'D2 整級授權 16,531 題都有核准內容指紋');
assert.ok(STAGE2.every(q => idx.fingerprints[q]), '第二階段聽力 182 題都有核准內容指紋');
assert.ok(!idx.fingerprints[SYN.questionId] && !idx.fingerprints[SYN_MC.questionId], '測試用合成題不在正式授權中');
const tmp = mkdtempSync(join(tmpdir(), 'v6k-fp-'));
writeFileSync(join(tmp, 'index.json'), JSON.stringify({ ...idx, fingerprints: { ...idx.fingerprints, [SYN.questionId]: fpSyn, [SYN_MC.questionId]: fpMc } }));
installDiskFetch(ROOT, { 'data/quiz/index.json': join(tmp, 'index.json') });
const bank = await import('../../js/quiz/bank.js');
const A = await import('../../js/quiz/availability.js');
const B = await import('../../js/quiz/builder.js');
await bank.loadBase();

test('Python 與網站的正規化字串及指紋完全相同', () => {
  const py = `import sys, json; sys.path.insert(0, 'tools'); import v6klib as L
for q in json.load(sys.stdin): print(L.fp_canon(q)); print(L.content_fingerprint(q))`;
  const r = spawnSync('python3', ['-c', py], { cwd: ROOT, input: JSON.stringify([SYN, SYN_MC]), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const [c1, f1, c2, f2] = r.stdout.trim().split('\n');
  assert.equal(c1, F.fpCanon(SYN));
  assert.equal(f1, fpSyn);
  assert.equal(c2, F.fpCanon(SYN_MC));
  assert.equal(f2, fpMc);
});

test('新測驗快照記錄核心索引指紋，且以快照內容重算的指紋相同 (配對題：原 4 題及 v0.16.1 新授權)', async () => {
  const levelOf = sid => Number(sid.split('-')[1].slice(1));
  const scope = Object.keys(idx.senses).map(sid => ({ s: { senseId: sid, ceecLevel: levelOf(sid) }, e: { entryId: sid.replace(/-S\d{3}$/, '') } }));
  const data = { senseToEntry: new Map(scope.map(x => [x.s.senseId, x.e.entryId])), senseById: new Map() };
  await bank.loadTypes(['matching'], [3, 5, 6]);
  const cfg = B.sanitizeConfig({ ...B.defaultConfig(), types: ['matching'], size: 10 });
  const av = B.availability(scope, { speech: true });
  const quiz = B.buildQuiz({ data, cfg, scope, avail: av, seed: 'fp-seed' });
  const qs = (quiz.questions || quiz).filter(q => q.type === 'matching');
  assert.ok(qs.length >= 4, String(qs.length));
  for (const q of qs) {
    assert.equal(q.fp, idx.fingerprints[q.questionId], q.questionId);
    assert.equal(await F.fingerprint(q), idx.fingerprints[q.questionId], '以快照內容重算');
  }
  // 舊紀錄 (v0.15.6 快照沒有 fp)：以快照內容計算，照常可重做
  const old = qs.map(q => { const { fp, ...rest } = q; return rest; });
  const r = await A.availabilityOf(old);
  assert.deepEqual(r.reasons, qs.map(() => null));
});

test('影響題意或評分的欄位改變 → 不能重新作答；解析、翻譯改變不影響', async () => {
  const snap = { ...B.snapshot(SYN), type: 'listen-spell' };
  assert.equal(snap.fp, fpSyn, '快照記錄索引指紋');
  const cases = {
    正解: { correctAnswer: 'centre' },
    可接受答案: { acceptedAnswers: ['center', 'centre'] },
    拼法變體: { answerVariants: [{ text: 'centre', accepted: false, noteZh: '英式拼法' }] },
    拼字提示: { hint: { first: 'c', length: 7 } },
    語音: { audio: 'centre' },
    題幹: { questionText: '中心' },
    詞性: { partOfSpeech: 'adj.' },
  };
  const same = { 解析: { explanation: '修正錯字' }, 翻譯: { translation: '新翻譯' }, 難度: { difficulty: 'B1' } };
  const list = [snap, ...Object.values(cases).map(c => ({ ...snap, ...c, fp: undefined })), ...Object.values(same).map(c => ({ ...snap, ...c, fp: undefined }))];
  const r = await A.availabilityOf(list);
  const n = Object.keys(cases).length;
  assert.deepEqual(r.reasons, [null, ...Array(n).fill('changed'), ...Array(Object.keys(same).length).fill(null)], JSON.stringify(r.reasons));
  // 選項 (英翻中)：誘答改變 → changed；只改出題時的選項順序 → 不影響
  const mc = { ...B.snapshot(SYN_MC), type: 'meaning-choice' };
  const reordered = { ...mc, fp: undefined, options: mc.options.slice().reverse() };
  const otherDistractor = { ...mc, fp: undefined, options: mc.options.map((o, i) => (i === 3 ? { ...o, text: '表層' } : o)) };
  const r2 = await A.availabilityOf([mc, reordered, otherDistractor]);
  assert.deepEqual(r2.reasons, [null, null, 'changed']);
});

test('配對題英文字詞或中文字義改變 → changed；快照記錄的指紋與索引不同 → changed；無法確認 → unverified', async () => {
  const q = bank.matchingSets()[0];
  const snap = { questionId: q.questionId, type: 'matching', questionType: 'matching', ruleId: q.ruleId, source: q.source, questionText: q.questionText,
    pairs: q.pairs.map(p => ({ senseId: p.senseId, word: p.word, pos: p.pos, meaning: p.meaning })) };
  const word = { ...snap, pairs: snap.pairs.map((p, i) => (i === 2 ? { ...p, word: p.word + 's' } : p)) };
  const meaning = { ...snap, pairs: snap.pairs.map((p, i) => (i === 0 ? { ...p, meaning: '其他' } : p)) };
  const r = await A.availabilityOf([snap, word, meaning, { ...snap, fp: '0000000000000000' }]);
  assert.deepEqual(r.reasons, [null, 'changed', 'changed', 'changed']);
  assert.equal(A.fpReason(snap, null, undefined), 'unverified', '瀏覽器無法計算且舊紀錄沒有 fp：不繞過檢查');
  assert.equal(A.fpReason(snap, null, idx.fingerprints[q.questionId]), null, '無法計算時使用快照記錄的 fp');
});

/* Phase 5.1b (Howard 2026-12-15)：作答時可見的中文翻譯是辨義線索 → 列入指紋 (例句填空、克漏字類)；作答後才顯示翻譯的題型不受影響 */
test('例句填空：作答前就顯示的中文翻譯改變 → changed；英翻中 (作答後才顯示翻譯) 不受影響；Python＝網站', async () => {
  const CT = { questionId: 'Q-CEEC108-L1-0071-S002-CTD01', questionType: 'cloze-typing', senseId: 'CEEC108-L1-0071-S002', source: 'lexicon-auto', origin: 'derived',
    ruleId: 'R-cloze-typing', ruleVersion: '1.2.0', questionText: 'We saw a brown _____ at the zoo yesterday.', correctAnswer: 'bear', acceptedAnswers: ['bear'],
    hint: { firstLetter: 'b', letterCount: 4 }, translation: '我們昨天在動物園看到一隻棕熊。', partOfSpeech: 'n.', lemma: 'bear', group: 'n' };
  const base = await F.fingerprint(CT);
  assert.notEqual(await F.fingerprint({ ...CT, translation: '我們昨天在動物園看到一隻野豬。' }), base, '翻譯改變 → 指紋不同');
  assert.notEqual(await F.fingerprint({ ...CT, translation: undefined }), base, '移除翻譯 → 指紋不同');
  assert.equal(await F.fingerprint({ ...CT, explanation: '修正解析' }), base, '解析不影響');
  assert.ok(F.TRANSLATION_CUE.has('cloze-typing') && !F.TRANSLATION_CUE.has('meaning-choice') && !F.TRANSLATION_CUE.has('matching'));
  assert.equal(await F.fingerprint({ ...SYN_MC, translation: '新翻譯' }), fpMc, '英翻中作答後才顯示翻譯：不影響');
  // 已授權 4 題配對的指紋不變 (projection 不含翻譯)
  for (const q of bank.matchingSets()) assert.equal(await F.fingerprint(q), idx.fingerprints[q.questionId], q.questionId);
  // 舊快照 (沒有 fp) 以快照內容重算，翻譯也在比對範圍
  const tmp2 = mkdtempSync(join(tmpdir(), 'v6k-fp-ct-'));
  writeFileSync(join(tmp2, 'q.json'), JSON.stringify([CT, { ...CT, translation: '另一個翻譯' }]));
  const py = `import sys, json; sys.path.insert(0, 'tools'); import v6klib as L
for q in json.load(open(sys.argv[1])): print(L.fp_canon(q)); print(L.content_fingerprint(q))`;
  const r = spawnSync('python3', ['-c', py, join(tmp2, 'q.json')], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const [c1, f1, , f2] = r.stdout.trim().split('\n');
  assert.equal(c1, F.fpCanon(CT));
  assert.equal(f1, base);
  assert.equal(f2, await F.fingerprint({ ...CT, translation: '另一個翻譯' }));
});
