/* ==========================================================================
   學習分析：個人化建議(Phase 7)— 純計算、固定規則，不使用任何 AI API
   - 每一條建議都對應明確的資料條件(見 ADVICE_RULES)，資料不足時不推論。
   - 語氣：具體、溫和、不說教、不製造焦慮；不使用「失敗」「落後」「不及格」等字眼；休息日不視為缺失。
   - 最多顯示 MAX_SHOWN 條，依規則的優先順序排列。
   ========================================================================== */
export const MAX_SHOWN = 4;
export const ADVICE_RULES = Object.freeze({
  minLearnedForGap: 30,      // 一般／熟字僻義差距：兩類已學習字義各 ≥ 30 個
  gapPoints: 15,             //   且「已學習字義中的熟練比例」相差 ≥ 15 個百分點
  polyWrongDays: 7,          // 多義字答錯：最近 7 天
  polyWrongMin: 3,           //   多義字相關的答錯 ≥ 3 筆
  leechMin: 3,               // 反覆忘記字義 ≥ 3 個
  mismatchMin: 3,            // 熟悉度高但測驗偏低 ≥ 3 個
  returnDays: 7,             // 隔 7 天以上回來學習
  highfreqLearnedMin: 20,    // 已學習 ≥ 20 個字義後，才建議歷屆高頻字
  enoughEvents: 20,          // 學習與測驗事件少於 20 筆：只提供開始的建議
});

export const ADVICE_LIST = Object.freeze([
  { key: 'due', rule: '今天到期與已逾期的智慧複習 ≥ 1 個。' },
  { key: 'plan', rule: '主要學習計畫今天有提醒(例如今天的任務量超過設定時間、第一輪已沒有剩餘學習日)。' },
  { key: 'return', rule: `距離上一次學習已經 ${ADVICE_RULES.returnDays} 天以上，今天重新開始。` },
  { key: 'polysemy', rule: `最近 ${ADVICE_RULES.polyWrongDays} 天多義字相關的測驗答錯 ≥ ${ADVICE_RULES.polyWrongMin} 筆(多義字辨識、熟字僻義題，或答錯時選了同一個字的其他字義)。` },
  { key: 'leech', rule: `反覆忘記的字義 ≥ ${ADVICE_RULES.leechMin} 個(Phase 4 規則)。` },
  { key: 'mismatch', rule: `熟悉度高但測驗正確率偏低的字義 ≥ ${ADVICE_RULES.mismatchMin} 個。` },
  { key: 'kindGap', rule: `一般字義與熟字僻義各已學習 ${ADVICE_RULES.minLearnedForGap} 個以上，且已學習字義中的熟練比例相差 ${ADVICE_RULES.gapPoints} 個百分點以上。` },
  { key: 'highfreq', rule: `已學習 ${ADVICE_RULES.highfreqLearnedMin} 個以上字義，且歷屆高頻(2 個以上學年度)字義仍有尚未學習。` },
  { key: 'start', rule: `學習與測驗紀錄少於 ${ADVICE_RULES.enoughEvents} 筆：先提供開始的方式，不做表現判斷。` },
]);

/*
  input：{
    events(全部學習與測驗事件數), learnedSenses, dueToday, overdue, daysSinceLast(null＝從未學習), studiedToday,
    polyWrongRecent, leech, mismatch, kind: { original:{learned,mastered}, extended:{learned,mastered} },
    plan: { name, warnings:[{key}] } | null, highfreqUnlearned
  }
  回傳 [{ key, text, action }](action：'review'｜'plan'｜'flashcards-new'｜'quiz-poly'｜'review-leech'｜'diag-mismatch'｜'flashcards-extended'｜'flashcards-original'｜'flashcards-highfreq'｜'library')
*/
export function advise(input) {
  const A = ADVICE_RULES;
  const out = [];
  const x = input || {};
  const due = (x.dueToday || 0) + (x.overdue || 0);
  if (due > 0) {
    out.push({ key: 'due', action: 'review',
      text: x.overdue > 0
        ? `妳今天有 ${due} 個字義可以複習(其中 ${x.overdue} 個是之前留下來的)。先從這些開始，可以讓記憶更穩定。`
        : `妳今天有 ${due} 個字義到期需要複習，建議先完成這些複習，再學習新的字義。` });
  }
  if (x.plan && Array.isArray(x.plan.warnings)) {
    const w = x.plan.warnings.map(v => v.key);
    if (w.includes('overload')) out.push({ key: 'plan', action: 'plan', text: `「${x.plan.name}」今天的任務量比妳設定的時間多一些，可以先完成智慧複習，其他的視當天狀況調整就好。` });
    else if (w.includes('no-days')) out.push({ key: 'plan', action: 'plan', text: `「${x.plan.name}」第一輪的學習日已經用完，還有字義沒有學到。可以到學習計畫選擇延長日期或調整範圍。` });
    else if (w.includes('behind')) out.push({ key: 'plan', action: 'plan', text: `「${x.plan.name}」目前的進度比預計慢一點。照自己的節奏就好，需要時可以在學習計畫調整每日份量。` });
  }
  if (x.daysSinceLast != null && x.daysSinceLast >= A.returnDays && !x.studiedToday) {
    out.push({ key: 'return', action: 'review', text: `歡迎回來！距離上次學習 ${x.daysSinceLast} 天了，可以先從幾個到期的複習暖身，再慢慢回到平常的節奏。` });
  }
  if ((x.polyWrongRecent || 0) >= A.polyWrongMin) {
    out.push({ key: 'polysemy', action: 'quiz-poly', text: `最近 ${A.polyWrongDays} 天有 ${x.polyWrongRecent} 筆多義字相關的答錯，建議用多義字辨識題再練習一次，留意同一個字在不同句子裡的意思。` });
  }
  if ((x.leech || 0) >= A.leechMin) {
    out.push({ key: 'leech', action: 'review-leech', text: `有 ${x.leech} 個字義反覆忘記，可以放慢速度，搭配例句再看一次，記憶會更牢固。` });
  }
  if ((x.mismatch || 0) >= A.mismatchMin) {
    out.push({ key: 'mismatch', action: 'diag-mismatch', text: `有 ${x.mismatch} 個字義妳覺得已經熟悉，但測驗時答錯了。可以到「弱點診斷」看看是哪些字義，再用單字卡確認一次。` });
  }
  const k = x.kind;
  if (k && k.original && k.extended && k.original.learned >= A.minLearnedForGap && k.extended.learned >= A.minLearnedForGap) {
    const o = k.original.mastered / k.original.learned, e = k.extended.mastered / k.extended.learned;
    const gap = Math.round((o - e) * 100);
    if (gap >= A.gapPoints) out.push({ key: 'kindGap', action: 'flashcards-extended', text: `妳的一般字義掌握得比熟字僻義好(已學習字義中的熟練比例 ${Math.round(o * 100)}% 比 ${Math.round(e * 100)}%)。可以多練習熟字僻義，同一個字的其他用法也會更熟悉。` });
    else if (-gap >= A.gapPoints) out.push({ key: 'kindGap', action: 'flashcards-original', text: `妳的熟字僻義掌握得比一般字義好(${Math.round(e * 100)}% 比 ${Math.round(o * 100)}%)。學測考過的一般字義值得再複習一輪。` });
  }
  if ((x.learnedSenses || 0) >= A.highfreqLearnedMin && (x.highfreqUnlearned || 0) > 0) {
    out.push({ key: 'highfreq', action: 'flashcards-highfreq', text: `歷屆學測重複出現的詞條中，還有 ${x.highfreqUnlearned} 個字義沒有學過，可以優先安排。` });
  }
  if ((x.events || 0) < A.enoughEvents) {
    out.push({ key: 'start', action: (x.learnedSenses || 0) > 0 ? 'flashcards-new' : 'library',
      text: (x.events || 0) === 0 && !(x.learnedSenses > 0)
        ? '這裡會依妳的學習紀錄提供建議。可以先從單字卡開始，或在字庫標記已經認識的字義。'
        : '目前的學習紀錄還不多，建議先累積一些單字卡、智慧複習或測驗紀錄，分析會更準確。' });
  }
  return out.slice(0, MAX_SHOWN);
}
