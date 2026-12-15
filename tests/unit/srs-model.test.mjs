/* 單元測試：FSRS 排程及熟悉度規則 (js/srs/model.js) 與 v0.15.6 完全相同 (node --test tests/unit/)
   金值檔 fixtures/srs-golden-v0.15.6.json 由 v0.15.6 程式計算 (Phase 5.1a 建立)；Phase 5 不得改變排程、熟悉度及測驗不寫排程的規則。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../../js/srs/model.js';
import * as F from '../../js/srs/fsrs.js';
import { SCHEDULE_FROM_QUIZ } from '../../js/srs/evidence.js';

const G = JSON.parse(readFileSync(new URL('./fixtures/srs-golden-v0.15.6.json', import.meta.url), 'utf8'));
const DAY = 86400000, T0 = Date.UTC(2026, 0, 5, 2, 0, 0);
const SEQS = {
  steady: ['good', 'good', 'good', 'good', 'easy'],
  lapse: ['good', 'good', 'again', 'hard', 'good', 'good'],
  hardStart: ['hard', 'hard', 'good', 'easy'],
  againStart: ['again', 'again', 'good', 'good', 'good', 'good', 'good'],
};
const GAPS = [0, 1, 3, 8, 20, 45, 90];
const r6 = x => Math.round(x * 1e6) / 1e6;

test('FSRS 參數與函式庫版本不變', () => {
  assert.equal(F.PARAMS_ID, G.params);
  assert.equal(F.ALGO_ID, G.algo);
  assert.deepEqual({ ...M.RULE }, G.rule);
});

test('排程重播結果與 v0.15.6 相同', () => {
  for (const [k, rs] of Object.entries(SEQS)) {
    const ev = rs.map((r, i) => ({ at: T0 + GAPS[i] * DAY + i * 60000, rating: r, logId: 'L' + i, seed: i === 0 }));
    const st = M.replay('CEEC108-L1-0001-S001', 'CEEC108-L1-0001', ev);
    assert.deepEqual({ due: st.due, status: st.status, reviews: st.reviews, successes: st.successes, failures: st.failures, lapses: st.lapses, streak: st.streak,
      intervalDays: r6(st.intervalDays), s: r6(st.mem.s), d: r6(st.mem.d), peakS: r6(st.peakS), relapsed: st.relapsed }, G.replays[k], k);
  }
});

test('熟悉度規則與 v0.15.6 相同', () => {
  for (const r of M.RATINGS) for (const b of [0, 1, 2, 3, 4]) {
    assert.equal(M.levelAfter(r, b, {}), G.levels[`${r}:${b}`], `${r}:${b}`);
    assert.equal(M.levelAfter(r, b, { streak: M.RULE.promoteStreak, stability: M.RULE.masteredStability, status: 'review' }), G.levels[`${r}:${b}:promote`]);
  }
});

test('反覆忘記、單字卡起始資料規則不變', () => {
  const logs = [0, 0.1, 2, 10, 13].map((d, i) => ({ senseId: 'S', rating: 'again', at: T0 + d * DAY, levelBefore: i === 4 ? 4 : 1 }));
  const fs = M.forgetStats(logs, T0 + 14 * DAY).get('S');
  assert.deepEqual({ total: fs.total, recent: fs.recent, relapsed: fs.relapsed, leech: M.isLeech(fs) }, G.forget);
  const seeds = [{ source: 'flashcards', flipped: true, rating: 'good' }, { source: 'flashcards', flipped: true, rating: 'hard' }, { source: 'flashcards', flipped: false, rating: 'good' },
    { source: 'flashcards', flipped: true, rating: 'good', mode: 'listen-spell', correct: false }, { source: 'flashcards', flipped: true, rating: 'again' }].map(M.seedRatingOf);
  assert.deepEqual(seeds, G.seed);
});

test('自我測驗結果不寫入熟悉度及排程', () => {
  assert.equal(SCHEDULE_FROM_QUIZ, false);
});
