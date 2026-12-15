/* ==========================================================================
   Phase 5.1a 補修 2 (G0-R03／G0-R04)：Derived 題目「核准內容指紋」
   - 只投影影響題意或評分的欄位：題型、題幹、正解、可接受答案、拼法變體 (answerVariants)、拼字提示 (hint)、
     語音 (audio)、例句語境 (context／highlight／spans)、詞性、片語、詞形資訊 (form／lemma／group)、
     選項 (文字＋字義，排序後比對，出題時的選項順序不影響)、配對題 4 組英文字詞／詞性／中文字義。
     解析、翻譯、誘答說明、難度等不影響作答與計分的欄位不列入 (修正錯字不會讓舊紀錄無法重做)。
   - 指紋＝SHA-256(正規化 JSON) 前 16 個十六進位字元；tools/v6klib.py content_fingerprint() 必須產生相同結果
     (tools/verify_runtime.mjs 在每次建置逐題比對 Python 與本檔的正規化字串)。
   - 建置時寫入核心離線索引 data/quiz/index.json fingerprints {questionId: 指紋}；新測驗快照記錄 fp。
   - Phase 5.1b (Howard 2026-12-15)：中文翻譯在「作答時」可見、是辨義線索的題型 (TRANSLATION_CUE：例句填空一律顯示；
     克漏字類可按提示顯示) 把 translation 列入指紋 (projection 最後附加 ['translation', 翻譯])，翻譯改變 → changed，
     舊快照依快照內容重算指紋時也會比對翻譯。其他題型 (英翻中、詞性辨識等作答後才顯示翻譯) 不變。
     目前已授權的 4 題配對及其他題型的指紋不變 (仍為 FP_VERSION 1)；從未授權過例句填空等題型，沒有舊指紋需要相容。
   ========================================================================== */
export const FP_VERSION = 1;
export const TRANSLATION_CUE = new Set(['cloze-typing', 'cloze-choice', 'preposition', 'gsat-mock']);

/* 正規化 JSON：物件鍵排序、略過 null／undefined 值、陣列保留順序、分隔字元不加空白 */
export function canon(v) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (typeof v === 'object') {
    return '{' + Object.keys(v).filter(k => v[k] !== null && v[k] !== undefined).sort()
      .map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  }
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return JSON.stringify(v);
}
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const arr = v => (Array.isArray(v) ? v : []);
const nz = v => (v === undefined ? null : v);
const optText = o => (typeof o === 'string' ? o : (o && o.text) || '');

export function projection(q) {
  const t = q.questionType || q.type;
  if (t === 'matching') {
    const pairs = arr(q.pairs).map(p => [nz(p.senseId), nz(p.word), nz(p.pos), nz(p.meaning)])
      .sort((a, b) => cmp(a[0] || '', b[0] || '') || cmp(a[1] || '', b[1] || ''));
    return [FP_VERSION, t, nz(q.questionText), pairs];
  }
  const variants = arr(q.answerVariants).slice().sort((a, b) => cmp((a && a.text) || '', (b && b.text) || '') || cmp(canon(a), canon(b)));
  const opts = arr(q.options).map(o => [optText(o), (o && typeof o === 'object' && o.senseId) || null])
    .sort((a, b) => cmp(a[1] || '', b[1] || '') || cmp(a[0], b[0]));
  const out = [FP_VERSION, t, nz(q.questionText), nz(q.correctAnswer), arr(q.acceptedAnswers).slice().sort(), variants,
    nz(q.hint), nz(q.audio), nz(q.context), nz(q.highlight), nz(q.spans), nz(q.partOfSpeech), nz(q.phrase), nz(q.phraseBlank),
    nz(q.form), nz(q.lemma), nz(q.group), opts];
  if (TRANSLATION_CUE.has(t)) out.push(['translation', nz(q.translation)]);
  return out;
}
export const fpCanon = q => canon(projection(q));

/* 瀏覽器／Node 皆可用 (Web Crypto)；無法計算時回傳 null (視為無法確認) */
export async function fingerprint(q) {
  try {
    const c = globalThis.crypto && globalThis.crypto.subtle;
    if (!c) return null;
    const buf = await c.digest('SHA-256', new TextEncoder().encode(fpCanon(q)));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  } catch (e) { return null; }
}
