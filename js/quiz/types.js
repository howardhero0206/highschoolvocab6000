/* ==========================================================================
   自我測驗：題型與測驗模式定義(純資料)
   Vocabulary 6000 Lab：8 種 derived 題型、5 種 authored 題型(見 docs/content-import-guide.md)
   題型 key 一經使用不可更改(作答紀錄、錯題本、備份都以 key 記錄)。
   前五個 key 沿用 Phase 4 js/srs/evidence.js 預留的名稱。
   ========================================================================== */

/*
  input：choice＝四選一；typed＝輸入英文；match＝配對
  speech：需要裝置的英文語音
  sec：預估每題作答秒數(顯示預估時間用)
  bank：題目來自哪個題庫檔(data/quiz/L{n}/<bank>.json，只含已核准題目)
  origin：derived＝依已授權規則由已核准教材程式組題；authored＝ChatGPT 逐題編寫、Howard 核准
*/
export const QUIZ_TYPES = Object.freeze([
  { key: 'meaning-choice', no: 1, label: '英翻中四選一', short: '英翻中', input: 'choice', sec: 12, bank: 'meaning-choice', origin: 'derived',
    prompt: '選出這個英文字詞在本題的中文意思', desc: '看英文字詞，從四個中文字義中選出正確答案。' },
  { key: 'word-choice', no: 2, label: '中翻英四選一', short: '中翻英', input: 'choice', sec: 12, bank: 'word-choice', origin: 'derived',
    prompt: '選出符合這個中文字義的英文字詞', desc: '看中文字義與詞性，從四個英文字詞中選出正確答案。' },
  { key: 'spelling', no: 3, label: '英文拼字', short: '拼字', input: 'typed', sec: 25, bank: 'spelling', origin: 'derived',
    prompt: '依中文字義與提示，拼出英文單字', desc: '看中文字義、詞性、首字母與字母數，輸入英文單字。' },
  { key: 'cloze-choice', no: 4, label: '英文例句克漏字', short: '克漏字', input: 'choice', sec: 25, bank: 'cloze-choice', origin: 'authored',
    prompt: '選出最適合填入空格的字詞', desc: '逐題編寫的例句克漏字，四個選項詞性與詞形一致，只有一個正確答案。' },
  { key: 'cloze-typing', no: 5, label: '英文例句填空', short: '例句填空', input: 'typed', sec: 30, bank: 'cloze-typing', origin: 'derived',
    prompt: '依中文翻譯與首字母，填入正確詞形', desc: '字庫例句挖空，輸入正確的英文詞形(含時態、單複數)。' },
  { key: 'listening', no: 6, label: '聽音辨義', short: '聽音辨義', input: 'choice', sec: 15, bank: 'listening', origin: 'derived', speech: true,
    prompt: '聽發音，選出正確的中文意思', desc: '只聽英文發音，從四個中文字義中選出正確答案。' },
  { key: 'listen-spell', no: 7, label: '聽音拼字', short: '聽音拼字', input: 'typed', sec: 25, bank: 'listen-spell', origin: 'derived', speech: true,
    prompt: '聽發音並參考中文字義，拼出英文單字', desc: '聽英文發音，輸入聽到的單字。' },
  { key: 'pos-choice', no: 8, label: '詞性辨識', short: '詞性', input: 'choice', sec: 15, bank: 'pos-choice', origin: 'derived',
    prompt: '判斷例句中標示字詞的詞性', desc: '依例句判斷標示字詞是名詞、動詞、形容詞或副詞。' },
  { key: 'polysemy', no: 9, label: '多義字辨識', short: '多義字', input: 'choice', sec: 20, bank: 'polysemy', origin: 'authored',
    prompt: '依例句判斷標示字詞在這裡的意思', desc: '依例句判斷這個字在這裡的意思；選項可能是同一個字的其他字義，或需要看上下文區分的相近字義。' },
  { key: 'rare-sense', no: 10, label: '熟字僻義測驗', short: '熟字僻義', input: 'choice', sec: 20, bank: 'rare-sense', origin: 'authored',
    prompt: '這個字在例句中不是最常見的意思，選出正確字義', desc: '以常見字較少見的字義出題(逐題編寫、經 Howard 核准後才會開放)，依例句選出這個字在這裡的意思。' },
  { key: 'matching', no: 11, label: '英文與中文配對', short: '配對', input: 'match', sec: 40, bank: 'matching', origin: 'derived',
    prompt: '把每個英文字詞配對到正確的中文字義', desc: '一題四組，四個字義彼此不重疊。' },
  { key: 'preposition', no: 12, label: '搭配詞及介系詞測驗', short: '介系詞', input: 'choice', sec: 20, bank: 'preposition', origin: 'authored',
    prompt: '選出片語中正確的介系詞或副詞小品詞', desc: '逐題編寫的搭配詞及介系詞題，經 Howard 核准後才會開放。' },
  { key: 'gsat-mock', no: 13, label: '學測詞彙模擬', short: '學測模擬', input: 'choice', sec: 40, bank: 'gsat-mock', origin: 'authored',
    prompt: '選出最適合填入空格的字詞', desc: '另行撰寫的學測程度 (CEFR B2) 詞彙題，經 Howard 核准後才會出現；不是學測原題。' },
]);
export const TYPE_BY_KEY = Object.fromEntries(QUIZ_TYPES.map(t => [t.key, t]));
/*
  題型開放策略 (Phase 5.1a G0-4，Howard H-2)：每個題型分別設定三種測驗情境是否可用。
    custom＝自選題型；mixed＝混合題型測驗、錯題重測、弱點測驗 (自動組合多種題型)；plan＝學習計畫及學習分析交接的測驗。
  正式設定來自 content/quiz-type-policy.json (建置後寫入 data/quiz/index.json typePolicy)；下方預設值只在題庫索引沒有設定時使用，
  與正式設定相同：尚未開放的 Derived 題型先只在自選題型提供，不改變混合測驗及學習計畫原本的題型組合 (配對題只有原 4 題沿用全部情境)。
*/
export const TYPE_CONTEXTS = Object.freeze(['custom', 'mixed', 'plan']);
/* G0-R05：配對題只有 Phase 4 已授權的 4 題沿用全部情境，新增授權的配對題只在自選題型出現 */
export const LEGACY_MATCHING_IDS = Object.freeze(['Q-CEEC108-L3-0003-S001-MAD01', 'Q-CEEC108-L5-0037-S001-MAD01', 'Q-CEEC108-L6-0058-S001-MAD01', 'Q-CEEC108-L6-0065-S001-MAD01']);
export const DEFAULT_TYPE_POLICY = Object.freeze(Object.fromEntries(QUIZ_TYPES.map(t => [t.key,
  Object.freeze(t.key === 'matching' ? { custom: true, mixed: false, plan: false, allContextsQuestionIds: LEGACY_MATCHING_IDS }
    : t.origin === 'derived' ? { custom: true, mixed: false, plan: false } : { custom: true, mixed: true, plan: true })])));
export const TYPE_KEYS = QUIZ_TYPES.map(t => t.key);
export const AUTO_TYPES = QUIZ_TYPES.filter(t => t.key !== 'gsat-mock').map(t => t.key);
export const CHOICE_TYPES = new Set(QUIZ_TYPES.filter(t => t.input === 'choice').map(t => t.key));
export const TYPED_TYPES = new Set(QUIZ_TYPES.filter(t => t.input === 'typed').map(t => t.key));
export const SPEECH_TYPES = new Set(QUIZ_TYPES.filter(t => t.speech).map(t => t.key));

/* 測驗模式(第 14～16 項)：由題型組合而成 */
export const QUIZ_MODES = Object.freeze([
  { key: 'custom', label: '自選題型', desc: '自己選擇一種或多種題型。' },
  { key: 'mixed', no: 14, label: '混合題型測驗', desc: '從所有可用題型中平均混合出題。' },
  { key: 'retest', no: 15, label: '個人錯題重測', desc: '從錯題本出題(同一字義會重新產生選項順序)。' },
  { key: 'weakness', no: 16, label: '個人弱點測驗', desc: '依真實作答與複習紀錄，針對弱點字義出題。' },
]);
export const MODE_BY_KEY = Object.fromEntries(QUIZ_MODES.map(m => [m.key, m]));

/* 題目來源(不可把自動產生的練習題標示為學測原題) */
export const SOURCE_LABEL = {
  'lexicon-auto': '程式組題(依已核准教材及教師授權規則)',
  'example-auto': '程式組題(依已核准例句及教師授權規則)',
  'mock-authored': '學測模擬題(另行撰寫)',
  'teacher-import': '教師匯入題(本機)',
  'curated': '逐題編寫題(經教師核准)',
};
export const REVIEW_LABEL = {
  'auto': '自動驗證(未經人工審查)',
  'pending': '待人工審查',
  'approved': '已通過人工審查',
  'rejected': '未通過審查',
};
export const VALIDATION_LABEL = { passed: '自動檢查通過', warning: '自動檢查有提醒', failed: '自動檢查未通過' };

export const SIZES = [5, 10, 15, 20, 30, 50, 100];
export const PER_QUESTION_SECONDS = [10, 15, 20, 30, 45, 60];
export const WHOLE_MINUTES = [3, 5, 10, 15, 20, 30, 45, 60];
export const DIFFICULTIES = [
  { key: 'mixed', label: '混合難度' },
  { key: 'B1', label: 'B1' },
  { key: 'B2', label: 'B2' },
  { key: 'C1', label: 'C1' },
];

/* 錯誤原因分類 */
export const REASONS = [
  { key: 'meaning', label: '不知道字義' },
  { key: 'polysemy', label: '混淆多重字義' },
  { key: 'pos', label: '混淆詞性' },
  { key: 'spelling', label: '拼字錯誤' },
  { key: 'form', label: '詞形變化錯誤' },
  { key: 'collocation', label: '搭配詞不熟悉' },
  { key: 'lookalike', label: '混淆形近字' },
  { key: 'synonym', label: '混淆近義字' },
  { key: 'context', label: '未理解上下文' },
  { key: 'careless', label: '粗心' },
  { key: 'other', label: '其他原因' },
];
export const REASON_LABEL = Object.fromEntries(REASONS.map(r => [r.key, r.label]));
