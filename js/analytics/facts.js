/* ==========================================================================
   學習分析：字義維度與學習事件索引(Phase 7)— 純計算，不讀寫儲存空間，可在 Node 中測試
   學習分析「不另外記錄」學生做了什麼；一律從既有的權威紀錄即時推算：
     1. reviewLogs(單字卡 source:'flashcards'、智慧複習 source:'srs'；穩定 ID：logId)
     2. quizResults(自我測驗，每題、每個字義一筆；穩定 ID：resultId)＋測驗紀錄(交卷時間)
     3. senseStates(目前熟悉度；在字庫手動標記時更新 firstStudiedAt／lastStudiedAt)
   同一個 ID 只計算一次(備份合併、重新整理、多分頁都不會重複累加)；單純瀏覽不會產生任何紀錄。
   ========================================================================== */
import { dayIndex, dayStartOfIndex } from '../srs/time.js';

export const TIME_CAP_MS = 120000;   // 單筆活動最多計入 2 分鐘(與 Phase 6 學習計畫相同)：超過視為離開或未操作
export const HIGH_FREQ_YEARS = 2;    // 歷屆高頻：詞條出現在 2 個以上學測學年度 (歷屆學測對照，e._.years)
export const MULTI_SENSE_MIN = 3;    // 多義字：詞條有 3 個以上字義(與 Phase 4～6 相同)
export const capMs = ms => (Number.isFinite(ms) && ms > 0 ? Math.min(ms, TIME_CAP_MS) : 0);

/*
  詞性分類(每個字義只屬於一類，總和＝全部字義數)：
  - 片語：片語類詞條(片語、慣用語、句型)的全部字義
  - 名詞／動詞／形容詞／副詞：單字的字義只標示一種詞性群組
  - 多詞性：單字的同一個字義同時標示兩種以上詞性群組(例如 n. v.)
  - 其他／未標示：介系詞、連接詞等其他詞性，或字義沒有標示詞性
  大考中心 Level 1～6 尚未正式匯入，不提供級別分析，也不自行推測。
*/
export const POS_CATS = Object.freeze([
  { key: 'n', label: '名詞' },
  { key: 'v', label: '動詞' },
  { key: 'adj', label: '形容詞' },
  { key: 'adv', label: '副詞' },
  { key: 'phrase', label: '片語' },
  { key: 'multi', label: '多詞性' },
  { key: 'other', label: '其他／未標示' },
]);
export const POS_LABEL = Object.fromEntries(POS_CATS.map(p => [p.key, p.label]));
export const KIND_LABEL = { original: '一般字義', extended: '熟字僻義' };

export function posCat(s, e) {
  if (e && e.type === 'phrase') return 'phrase';
  const g = s && s._ && s._.posGroups ? [...s._.posGroups] : [];
  if (!(s.pos || []).length || !g.length) return 'other';
  if (g.length > 1) return 'multi';
  return g[0];
}

/* 32 位元 FNV-1a 雜湊(16 進位)，用來辨識字義排列順序 */
export function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return ('00000000' + h.toString(16)).slice(-8);
}

/*
  字義維度(字庫載入後建立一次)：
  list：[{ sid, eid, i, year, part, kind, pos, multi, multiPos, years(詞條出現的年度數), siblings(同詞條字義數) }]
  order：依 senseId 排序的字義 ID(每日熟悉度快照的固定順序)；orderHash：順序的雜湊
*/
export function buildDims(data) {
  const list = [];
  const byId = new Map();
  const entries = new Map();
  data.entries.forEach(e => {
    const ys = e._ && e._.years ? e._.years.length : new Set((e.sources || []).map(s => s.year)).size;
    const ent = { eid: e.entryId, word: e.headword, sids: [], years: ys, multi: (e.senses || []).length >= MULTI_SENSE_MIN, multiPos: !!(e._ && e._.multiPos), type: e.type };
    entries.set(e.entryId, ent);
    (e.senses || []).forEach(s => {
      const d = {
        sid: s.senseId, eid: e.entryId, i: list.length,
        year: s._ ? s._.year : s.year, part: s._ ? s._.part : null, kind: s.kind === 'original' ? 'original' : 'extended',
        pos: posCat(s, e), multi: ent.multi, multiPos: ent.multiPos, years: ys, siblings: (e.senses || []).length,
      };
      list.push(d); byId.set(d.sid, d); ent.sids.push(d.sid);
    });
  });
  const order = list.map(d => d.sid).sort();
  return { list, byId, entries, order, orderHash: hash32(order.join(',')) + '-' + order.length };
}

/* 依篩選條件判斷字義是否在範圍內(各類條件之間為「且」，同類多選為「任一」) */
export function scopeOf(dims, f = {}, planSet = null) {
  const Y = f.years && f.years.length ? new Set(f.years) : null;
  const P = f.parts && f.parts.length ? new Set(f.parts) : null;
  const S = f.pos && f.pos.length ? new Set(f.pos) : null;
  const K = f.kinds && f.kinds.length ? new Set(f.kinds) : null;
  const mask = new Uint8Array(dims.list.length);
  let n = 0;
  dims.list.forEach(d => {
    if (Y && !Y.has(d.year)) return;
    if (P && !P.has(d.part)) return;
    if (S && !S.has(d.pos)) return;
    if (K && !K.has(d.kind)) return;
    if (planSet && !planSet.has(d.sid)) return;
    mask[d.i] = 1; n++;
  });
  const has = sid => { const d = dims.byId.get(sid); return !!d && mask[d.i] === 1; };
  return { mask, n, has, all: n === dims.list.length && !planSet };
}

/*
  建立學習事件索引。
  logs：reviewLogs(已 cleanLog)；results：quizResults(已 cleanResult)；attempts：測驗紀錄；senseRecs：store.allSenseRecs()
  回傳 {
    fc／srs／quiz：依時間排序的事件({ id, sid, at, day, ms, … })，
    marks：Map<day, Set<sid>>(在字庫等處標記熟悉度的日子；只知道第一次與最近一次標記的時間),
    first：Map<sid, { at|null, src }>(第一次學習：單字卡任一評價、智慧複習正式評價或手動標記；舊資料沒有時間時 at 為 null),
    last：Map<sid, ts>(最近一次任何學習或測驗活動),
    intervals：[{ s, e, sid, src }](有效學習時間的時間區段，見 unionByDay),
    firstDay／lastDay：最早／最晚有紀錄的日序號
  }
*/
export function buildFacts({ logs = [], results = [], attempts = [], senseRecs = [] } = {}) {
  const fc = [], srs = [], quiz = [];
  const first = new Map(), last = new Map(), marks = new Map();
  const intervals = [];
  let firstDay = null, lastDay = null;
  const seeDay = d => { if (firstDay == null || d < firstDay) firstDay = d; if (lastDay == null || d > lastDay) lastDay = d; };
  const touch = (sid, at) => { const c = last.get(sid); if (c == null || at > c) last.set(sid, at); };
  const learnAt = (sid, at, src) => { const c = first.get(sid); if (!c || (at != null && (c.at == null || at < c.at))) first.set(sid, { at, src }); };

  const seen = new Set();
  (logs || []).forEach(l => {
    if (!l || !l.senseId || !Number.isFinite(l.at) || seen.has(l.logId)) return;
    seen.add(l.logId);
    const day = dayIndex(l.at), ms = capMs(l.elapsedMs);
    const ev = { id: l.logId, sid: l.senseId, at: l.at, day, ms, rating: l.rating, lb: l.levelBefore, la: l.levelAfter };
    if (l.source === 'srs') {
      ev.practice = !!l.practice; ev.queue = l.queue || 'new'; ev.s = Number.isFinite(l.s) ? l.s : null;
      srs.push(ev);
      if (!ev.practice) learnAt(l.senseId, l.at, 'srs');
    } else {
      ev.flipped = !!l.flipped; ev.mode = l.mode || null;
      fc.push(ev);
      learnAt(l.senseId, l.at, 'flashcards');
    }
    touch(l.senseId, l.at); seeDay(day);
    if (ms > 0) intervals.push({ s: l.at - ms, e: l.at, sid: l.senseId, src: l.source === 'srs' ? 'srs' : 'fc' });
  });

  /* 測驗：同一份測驗的作答依題號排列，從交卷時間往前依序排出每題的作答時間(避免全部擠在交卷那一刻) */
  const sub = new Map((attempts || []).filter(a => a && a.attemptId).map(a => [a.attemptId, a.submittedAt || null]));
  const byAttempt = new Map();
  const seenR = new Set();
  (results || []).forEach(r => {
    if (!r || !r.senseId || !Number.isFinite(r.at) || seenR.has(r.resultId)) return;
    seenR.add(r.resultId);
    const day = dayIndex(r.at);
    const ev = { id: r.resultId, sid: r.senseId, at: r.at, day, ms: capMs(r.elapsedMs), outcome: r.outcome, correct: r.outcome === 'correct', type: r.type || null,
      attemptId: r.attemptId, q: Number.isInteger(r.qIndex) ? r.qIndex : 0, pair: Number.isInteger(r.pair) ? r.pair : null, quizMode: r.quizMode || null,
      autoReason: r.autoReason || null, chosen: r.chosenSenseId || null, mode: r.mode || 'practice' };
    quiz.push(ev);
    touch(r.senseId, r.at); seeDay(day);
    let a = byAttempt.get(r.attemptId); if (!a) { a = []; byAttempt.set(r.attemptId, a); } a.push(ev);
  });
  byAttempt.forEach((list, aid) => {
    list.sort((x, y) => (x.q - y.q) || ((x.pair || 0) - (y.pair || 0)));
    let end = sub.get(aid) || Math.max(...list.map(x => x.at));
    for (let k = list.length - 1; k >= 0; k--) {
      const ev = list[k];
      if (!ev.ms) continue;
      intervals.push({ s: end - ev.ms, e: end, sid: ev.sid, src: 'quiz' });
      end -= ev.ms;
    }
  });

  (senseRecs || []).forEach(rec => {
    if (!rec || !rec.id || !(rec.level > 0)) return;
    learnAt(rec.id, rec.firstStudiedAt || null, 'mark');
    [rec.firstStudiedAt, rec.lastStudiedAt].forEach(t => {
      if (!t) return;
      const d = dayIndex(t);
      let m = marks.get(d); if (!m) { m = new Set(); marks.set(d, m); }
      m.add(rec.id); seeDay(d);
    });
    if (rec.lastStudiedAt) touch(rec.id, rec.lastStudiedAt);
  });

  const byTime = (a, b) => (a.at - b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  fc.sort(byTime); srs.sort(byTime); quiz.sort(byTime);
  intervals.sort((a, b) => a.s - b.s || a.e - b.e);
  const quizBySense = new Map();
  quiz.forEach(ev => { let a = quizBySense.get(ev.sid); if (!a) { a = []; quizBySense.set(ev.sid, a); } a.push(ev); });
  return { fc, srs, quiz, marks, first, last, intervals, firstDay, lastDay, quizBySense, counts: { logs: seen.size, results: seenR.size } };
}

/*
  有效學習時間(時間區段聯集)：
  - 每筆活動的區段＝[結束時間 − 作答時間(最多 2 分鐘), 結束時間]；單字卡／智慧複習的結束時間為評價時間，
    測驗依題號從交卷時間往前排列。
  - 重疊的區段只算一次(例如兩個分頁同時練習、或同一筆紀錄被重複匯入)；跨越臺北午夜的區段分到各自的日子。
  keep(iv)：選用，篩選區段(例如只算範圍內字義)；from／to：選用，時間範圍(毫秒)
  回傳 { total, byDay: Map<day, ms>, bySrc: { fc, srs, quiz }(各來源各自聯集後的時間，加總可能略大於 total) }
*/
export function unionByDay(intervals, { keep = null, from = -Infinity, to = Infinity } = {}) {
  const byDay = new Map();
  let total = 0;
  const merged = [];
  const srcMs = { fc: 0, srs: 0, quiz: 0 };
  const srcEnd = { fc: -Infinity, srs: -Infinity, quiz: -Infinity };
  let cs = null, ce = null;
  for (const iv of intervals) {
    if (keep && !keep(iv)) continue;
    const s = Math.max(iv.s, from), e = Math.min(iv.e, to);
    if (e <= s) continue;
    // 各來源各自的聯集(區段已依開始時間排序)
    const ps = Math.max(s, srcEnd[iv.src]);
    if (e > ps) srcMs[iv.src] += e - ps;
    srcEnd[iv.src] = Math.max(srcEnd[iv.src], e);
    if (cs == null) { cs = s; ce = e; continue; }
    if (s <= ce) { if (e > ce) ce = e; continue; }
    merged.push([cs, ce]); cs = s; ce = e;
  }
  if (cs != null) merged.push([cs, ce]);
  merged.forEach(([s, e]) => {
    let a = s;
    while (a < e) {
      const d = dayIndex(a);
      const b = Math.min(e, dayStartOfIndex(d + 1));
      byDay.set(d, (byDay.get(d) || 0) + (b - a));
      total += b - a;
      a = b;
    }
  });
  return { total, byDay, bySrc: srcMs };
}
