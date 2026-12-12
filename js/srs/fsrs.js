/* ==========================================================================
   FSRS 排程(Phase 4)：包裝本地端的 ts-fsrs 5.4.2(FSRS-6 演算法，MIT 授權)
   - 套件檔案放在 lab/vendor/ts-fsrs-5.4.2/(原封不動，未經修改；版本與雜湊見該資料夾 README.md)。
     網站不連線到任何 CDN，GitHub Pages 靜態部署即可運作。
   - 本檔只做三件事：固定參數、在「字義記憶狀態(精簡 JSON)」與 ts-fsrs 的 Card 物件之間轉換、
     處理時區與裝置時間異常。所有間隔與記憶穩定度都由 ts-fsrs 計算，本檔不自行計算排程。
   - 每個字義各自一張 FSRS 卡(以 senseId 為卡片 ID)，彼此不共用排程。
   ========================================================================== */
import {
  fsrs, generatorParameters, createEmptyCard, Rating, State, StrategyMode, GenSeedStrategyWithCardId, FSRSVersion, default_w,
} from '../../vendor/ts-fsrs-5.4.2/index.mjs';
import { TZ_OFFSET_MS } from './time.js';

export const LIB_NAME = 'ts-fsrs';
export const LIB_VERSION = '5.4.2';
export const LIB_LICENSE = 'MIT';
export const LIB_URL = 'https://github.com/open-spaced-repetition/ts-fsrs';

/*
  固定參數(變更任何一項都必須提高 PARAMS_ID，並說明如何重建既有排程)：
  - w：ts-fsrs 5.4.2 內建的 FSRS-6 預設參數(21 個)
  - request_retention 0.9：預期在到期當天約有 90% 的機率仍記得
  - maximum_interval 365：最長一年一定會再複習一次(學測準備期間不讓字義消失太久)
  - enable_short_term：啟用分鐘級的學習步驟(新字義 1 分鐘、10 分鐘；忘記後 10 分鐘)
  - enable_fuzz：在 ±數天內微調較長的間隔，避免同一天到期的字義全部擠在一起；
    亂數種子使用「字義 ID＋複習次數」，同一筆紀錄重算時結果完全相同(可由事件重建)。
*/
export const PARAMS = Object.freeze({
  request_retention: 0.9,
  maximum_interval: 365,
  enable_fuzz: true,
  enable_short_term: true,
  learning_steps: ['1m', '10m'],
  relearning_steps: ['10m'],
  w: Object.freeze([...default_w]),
});
export const PARAMS_ID = 'vocab6000-fsrs6-default-r90-max365-v1';
export const ALGO_ID = `fsrs@${LIB_NAME}-${LIB_VERSION}`;

/*
  ts-fsrs 以 UTC 的日曆日計算「經過天數」。為了讓「一天」以臺灣時間午夜分界，
  傳入 ts-fsrs 前把時間平移 +8 小時、取回結果後再平移回來。所有間隔都是相對值，平移不影響長度。
*/
const SHIFT = TZ_OFFSET_MS;
const toLib = ms => new Date(ms + SHIFT);
const fromLib = d => (d instanceof Date ? d.getTime() : new Date(d).getTime()) - SHIFT;

const scheduler = fsrs(generatorParameters({ ...PARAMS, w: [...PARAMS.w] }));
scheduler.useStrategy(StrategyMode.SEED, GenSeedStrategyWithCardId('cid'));

export const RATING_KEYS = ['again', 'hard', 'good', 'easy'];
export const GRADE_OF = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy };
export const KEY_OF_GRADE = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' };
export const STATE = { NEW: State.New, LEARNING: State.Learning, REVIEW: State.Review, RELEARNING: State.Relearning };
export const STATE_KEY = ['new', 'learning', 'review', 'relearning'];

export function libraryInfo() {
  return {
    name: 'FSRS', library: LIB_NAME, libraryVersion: LIB_VERSION, fsrsVersion: String(FSRSVersion || ''),
    license: LIB_LICENSE, url: LIB_URL, paramsId: PARAMS_ID, params: { ...PARAMS, w: [...PARAMS.w] },
  };
}

/*
  字義的記憶狀態(儲存在 reviewStates.mem，精簡且可 JSON 序列化)：
  { due, s, d, ed, sd, ls, reps, lapses, st, lr }
  due＝下次複習時間(毫秒)、s＝記憶穩定度(天)、d＝難度(1～10)、ed＝上次經過天數、sd＝排定間隔(天)、
  ls＝目前的學習步驟、reps＝FSRS 計入的複習次數、lapses＝遺忘次數、st＝狀態(0 新、1 學習中、2 複習、3 重新學習)、lr＝上次複習時間
*/
export function emptyMem(now) {
  return { due: now, s: 0, d: 0, ed: 0, sd: 0, ls: 0, reps: 0, lapses: 0, st: 0, lr: null };
}
function toCard(mem, senseId, now) {
  const m = mem || emptyMem(now);
  if (!mem) {
    const c = createEmptyCard(toLib(now));
    c.cid = senseId;
    return c;
  }
  return {
    cid: senseId,
    due: toLib(m.due),
    stability: m.s,
    difficulty: m.d,
    elapsed_days: m.ed,
    scheduled_days: m.sd,
    learning_steps: m.ls || 0,
    reps: m.reps,
    lapses: m.lapses,
    state: m.st,
    last_review: m.lr ? toLib(m.lr) : undefined,
  };
}
function fromCard(c) {
  return {
    due: fromLib(c.due),
    s: c.stability,
    d: c.difficulty,
    ed: c.elapsed_days,
    sd: c.scheduled_days,
    ls: c.learning_steps || 0,
    reps: c.reps,
    lapses: c.lapses,
    st: c.state,
    lr: c.last_review ? fromLib(c.last_review) : null,
  };
}

/* 裝置時間比上次複習還早(例如手動調整時間)時，以上次複習時間計算，避免得到負的間隔 */
function safeNow(mem, now) {
  const t = Number(now);
  if (mem && mem.lr && t < mem.lr) return { t: mem.lr, skew: true };
  return { t, skew: false };
}

/* 四種評價的預覽：回傳 { again:{mem, ivl}, hard:…, good:…, easy:… }，ivl＝距離下次複習的毫秒數 */
export function preview(mem, senseId, now) {
  const { t } = safeNow(mem, now);
  const res = scheduler.repeat(toCard(mem, senseId, t), toLib(t));
  const out = {};
  RATING_KEYS.forEach(k => {
    const next = fromCard(res[GRADE_OF[k]].card);
    out[k] = { mem: next, ivl: next.due - t };
  });
  return out;
}

/* 正式評價：回傳 { mem, before, ivl, skew, at } */
export function review(mem, senseId, rating, now) {
  if (!GRADE_OF[rating]) throw new Error('invalid rating: ' + rating);
  const { t, skew } = safeNow(mem, now);
  const r = scheduler.next(toCard(mem, senseId, t), toLib(t), GRADE_OF[rating]);
  const next = fromCard(r.card);
  return { mem: next, before: mem ? { ...mem } : null, ivl: next.due - t, skew, at: t };
}

/* 目前記得的機率(0～1)；新字義回傳 null */
export function retrievability(mem, now) {
  if (!mem || mem.st === STATE.NEW || !mem.lr) return null;
  const t = Math.max(Number(now), mem.lr);
  try { return scheduler.get_retrievability(toCard(mem, '', t), toLib(t), false); }
  catch (e) { return null; }
}
