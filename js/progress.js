/* ==========================================================================
   學習進度計算（全部由真實紀錄即時計算，不存假數據）

   計算規則（網站「設定」與「學習總覽」頁也會顯示）：
   - 熟悉度以「字義」為單位記錄；未標記的字義視為「尚未學習」。
   - 詞條熟悉度＝該詞條所有字義中「最低」的熟悉度。
     也就是每個字義都達到某一級，詞條才算達到那一級（例：原題字義已熟練、延伸字義不熟悉 → 詞條為不熟悉）。
   - 已學習詞條＝至少有一個字義被標記為「不熟悉」以上；單純瀏覽不算學習。
   - 已熟練詞條＝所有字義都標記為「已熟練」。
   - 字義掌握率＝已熟練字義數 ÷ 全部字義數。
   - 收藏與熟悉度各自獨立；「已收藏詞條」＝詞條本身或其任一字義被收藏。
   ========================================================================== */
import * as store from './store.js';

export const RULES = [
  '熟悉度以「字義」為單位記錄；未標記的字義視為「尚未學習」。',
  '詞條熟悉度＝該詞條所有字義中最低的熟悉度：每個字義都達到某一級，詞條才算達到那一級。',
  '已學習詞條＝至少有一個字義標記為「不熟悉」以上；單純瀏覽不會被視為已學習。',
  '已熟練詞條＝所有字義都標記為「已熟練」。',
  '字義掌握率＝已熟練字義數 ÷ 全部字義數。',
  '收藏與熟悉度各自獨立；已收藏詞條＝詞條本身或其任一字義被收藏。',
];

export function senseLevels(e) { return (e.senses || []).map(s => store.getSenseLevel(s.senseId)); }
export function entryLevel(e) {
  const ls = senseLevels(e);
  return ls.length ? Math.min(...ls) : 0;
}
export function entryMarkedCount(e) { return senseLevels(e).filter(l => l > 0).length; }
export function isLearned(e) { return (e.senses || []).some(s => store.getSenseLevel(s.senseId) > 0); }
export function favSenseCount(e) { return (e.senses || []).filter(s => store.isSenseFav(s.senseId)).length; }
export function isFavAny(e) { return store.isEntryFav(e.entryId) || (e.senses || []).some(s => store.isSenseFav(s.senseId)); }
export function meanLevel(e) {
  const ls = senseLevels(e);
  return ls.length ? ls.reduce((a, b) => a + b, 0) / ls.length : 0;
}

export function computeStats(data) {
  const st = {
    entries: data.entries.length, senses: data.counts.senses,
    learnedEntries: 0, masteredEntries: 0, unlearnedEntries: 0,
    learnedSenses: 0, masteredSenses: 0, unlearnedSenses: 0,
    favEntries: 0, favSenses: 0,
    senseDist: [0, 0, 0, 0, 0], entryDist: [0, 0, 0, 0, 0],
    firstStudiedAt: null, lastStudiedAt: null,
    byYear: [],
  };
  const yearMap = new Map(data.years.map(y => [y, { year: y, entries: new Set(), senses: 0, learned: 0, mastered: 0, dist: [0, 0, 0, 0, 0] }]));
  data.entries.forEach(e => {
    const lv = entryLevel(e);
    st.entryDist[lv]++;
    if (lv === 4) st.masteredEntries++;
    const learned = isLearned(e);
    if (learned) st.learnedEntries++; else st.unlearnedEntries++;
    if (isFavAny(e)) st.favEntries++;
    (e.senses || []).forEach(s => {
      const r = store.getSenseRec(s.senseId);
      const l = r.level || 0;
      st.senseDist[l]++;
      if (l > 0) st.learnedSenses++; else st.unlearnedSenses++;
      if (l === 4) st.masteredSenses++;
      if (r.fav) st.favSenses++;
      if (r.firstStudiedAt && (!st.firstStudiedAt || r.firstStudiedAt < st.firstStudiedAt)) st.firstStudiedAt = r.firstStudiedAt;
      if (r.lastStudiedAt && (!st.lastStudiedAt || r.lastStudiedAt > st.lastStudiedAt)) st.lastStudiedAt = r.lastStudiedAt;
      const y = yearMap.get(s._.year);
      if (y) {
        y.entries.add(e.entryId);
        y.senses++;
        y.dist[l]++;
        if (l > 0) y.learned++;
        if (l === 4) y.mastered++;
      }
    });
  });
  st.byYear = [...yearMap.values()].map(y => ({ ...y, entries: y.entries.size }));
  st.masteryRate = st.senses ? st.masteredSenses / st.senses : 0;
  return st;
}
