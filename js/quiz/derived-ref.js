/* ==========================================================================
   Phase 3.1：Derived 題庫「引用式」執行期格式 (derived-ref) 的重建器
   - 建置工具 (tools/build_data.py) 只把每題的「引用」寫入 data/quiz/L{n}/<題型>.json：
     字義、誘答字義、例句的索引及選項排列；英文、中文、詞形、詞性一律引用同級的
     data/quiz/L{n}/lex.json (由已核准教材抽出，與教材 revision 一致)。
   - 本模組依組題引擎 (tools/build_derived.mjs) 相同的固定句型，把引用重建成
     「教師審查時看到的原始候選題」(source)，再轉成題庫引擎使用的執行期格式 (runtime)。
     不產生任何新的誘答或英文內容：選項只能是引用中列出的已核准字義。
   - 網站及建置驗證 (tools/verify_runtime.mjs) 共用本模組；建置時逐題比對重建結果與原始題目
     (含逐題授權的內容雜湊)，不一致即停止建置，因此網站重建結果與審查內容完全相同。
   - 無法以引用表示的題目 (例如未來規則版本) 以 {full, src} 完整保存，不會遺失內容。
   - Phase 5.1a：英翻中／聽音辨義 1.2.0 解析逐一說明誘答選項 (不寫「依序」)；輸入題 (拼字、聽音拼字、例句填空) 的
     執行期題目帶入 answerVariants (題目規格優先，H-3) 及 lemma／group (詞形錯誤判定)。
   ========================================================================== */
export const REF_ENCODING = 'derived-ref';
export const REF_VERSION = 1;
/* 支援的 (題型 → 規則版本)；其他版本由建置工具以完整格式保存 */
export const SUPPORTED = {
  'meaning-choice': ['1.1.0', '1.2.0'], listening: ['1.1.0', '1.2.0'], 'word-choice': ['1.0.0', '1.1.0'], spelling: ['1.0.0', '1.1.0'],
  'listen-spell': ['1.0.0', '1.1.0'], 'cloze-typing': ['1.0.0', '1.1.0'], 'pos-choice': ['1.1.0'], matching: ['1.1.0'],
};
const TYPED = new Set(['spelling', 'listen-spell', 'cloze-typing']);
/* 英翻中／聽音辨義 1.2.0 的誘答說明 (與 tools/build_derived.mjs otherOptionsZh 相同句型) */
const otherOptionsZh = list => `其他選項：${list.map(c => `「${c.gloss}」是 ${c.target}(${c.pos})的字義`).join('；')}。`;
const CODE = { 'meaning-choice': 'MC', 'word-choice': 'WC', spelling: 'SP', 'cloze-typing': 'CT', listening: 'LI', 'listen-spell': 'LS', 'pos-choice': 'PO', matching: 'MA' };
const POS_ENUM = new Set(['n.', 'v.', 'vt.', 'vi.', 'adj.', 'adv.', 'prep.', 'conj.', 'pron.', 'art.', 'aux.', 'det.']);
const GROUP_LABEL = { n: '名詞', v: '動詞', adj: '形容詞', adv: '副詞' };
const POS_OPTIONS = [{ g: 'n', text: '名詞(n.)' }, { g: 'v', text: '動詞(v.)' }, { g: 'adj', text: '形容詞(adj.)' }, { g: 'adv', text: '副詞(adv.)' }];
const KEYS = ['A', 'B', 'C', 'D'];
const posToken = p => String(p || '').replace(/[.\s]/g, '').toLowerCase();
const groupOf = pos => { const t = posToken(pos); if (t === 'n') return 'n'; if (['v', 'vt', 'vi'].includes(t)) return 'v'; if (t === 'adj') return 'adj'; if (t === 'adv') return 'adv'; return 'other'; };
const entryOfSense = sid => String(sid).replace(/-S\d{3}$/, '');
const letters = w => String(w).replace(/[^A-Za-z]/g, '').length;

/* lex.json → 查詢表 */
export function lexTables(lex) {
  const forms = (lex.forms || []).map(([formId, text, rev]) => ({ formId, text, rev: rev || 0 }));
  const senses = (lex.senses || []).map(([senseId, fi, pos, gloss, cefr, rev, entryRev]) => {
    const f = forms[fi];
    return { senseId, entryId: entryOfSense(senseId), formId: f.formId, target: f.text, formRev: f.rev, pos, gloss, cefr, rev: rev || 0, entryRev: entryRev || 0, group: groupOf(pos) };
  });
  const examples = (lex.examples || []).map(([exampleId, en, zh, target]) => ({ exampleId, en, zh, target }));
  return { forms, senses, examples };
}

function deps(info, extra = []) {
  const out = [{ id: info.senseId, revision: info.rev, role: 'answer' }, { id: info.formId, revision: info.formRev, role: 'answer' },
    { id: info.entryId, revision: info.entryRev, role: 'answer' }];
  const seen = new Set(out.map(d => d.id));
  extra.forEach(([id, revision, role]) => { if (!seen.has(id)) { seen.add(id); out.push({ id, revision, role }); } });
  return out;
}
const sensDeps = (list, role) => list.flatMap(c => [[c.senseId, c.rev, role], [c.formId, c.formRev, role]]);
function wordRe(w) { return new RegExp(`(?<![A-Za-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`, 'gi'); }
function spansOf(sentence, surface) { const out = []; const re = wordRe(surface); let m; while ((m = re.exec(sentence))) out.push([m.index, m.index + m[0].length]); return out; }
function arrange(all, perm) {
  const order = String(perm).split('').map(Number);
  return { options: order.map((i, k) => ({ key: KEYS[k], ...all[i] })), correctOptionKey: KEYS[order.indexOf(0)] };
}
const optOf = (c, text, withPos = false) => ({ text, ...(withPos ? { partOfSpeech: c.pos } : {}), senseId: c.senseId, formId: c.formId });

function base(info, type, ruleVersion, f) {
  const q = {
    questionId: f.questionId || `Q-${info.senseId}-${CODE[type]}D01`, questionType: type,
    entryId: info.entryId, formId: info.formId, senseId: info.senseId, officialLevel: f.level, cefr: info.cefr,
    questionText: f.questionText,
  };
  if (f.highlight) q.highlight = f.highlight;
  q.options = f.options || [];
  q.correctAnswer = f.correctAnswer;
  if (f.correctOptionKey) q.correctOptionKey = f.correctOptionKey;
  q.acceptedAnswers = [f.correctAnswer];
  if (f.translation) q.translation = f.translation;
  q.explanation = f.explanation;
  if (POS_ENUM.has(info.pos)) q.partOfSpeech = info.pos;
  if (f.hint) q.hint = f.hint;
  if (f.exampleId) q.exampleId = f.exampleId;
  if (f.pairs) q.pairs = f.pairs;
  q.dedupeGroup = f.dedupeGroup;
  q.source = 'derived';
  q.ruleId = 'R-' + type;
  q.ruleVersion = ruleVersion;
  q.review = { status: 'pending', author: 'tools/build_derived.mjs', revision: 0 };
  q.dependsOn = f.dependsOn;
  return q;
}

/* 一列引用 → 原始候選題 (與 content/derived 的題目逐欄相同) */
export function decodeSource(row, type, ruleVersion, level, T) {
  if (!Array.isArray(row)) return row && row.src ? row.src : null;
  const S = i => T.senses[i];
  const info = S(row[0]);
  const extra = row.length && row[row.length - 1] && typeof row[row.length - 1] === 'object' ? row[row.length - 1] : null;
  let q;
  if (type === 'meaning-choice' || type === 'listening') {
    const picked = [S(row[1]), S(row[2]), S(row[3])];
    const { options, correctOptionKey } = arrange([optOf(info, info.gloss), ...picked.map(c => optOf(c, c.gloss))], row[4]);
    // 1.1.0：「其他選項依序是 …」(誘答挑選順序)；1.2.0 起逐一說明每個誘答選項 (依選項排列)
    const bySense = new Map(picked.map(c => [c.senseId, c]));
    const others = ruleVersion === '1.1.0' ? `其他選項依序是 ${picked.map(c => `${c.target}(${c.pos})`).join('、')} 的字義。`
      : otherOptionsZh(options.filter(o => o.senseId !== info.senseId).map(o => bySense.get(o.senseId)));
    const x = type === 'meaning-choice' && typeof row[5] === 'number' && row[5] >= 0 ? T.examples[row[5]] : null;
    const listening = type === 'listening';
    q = base(info, type, ruleVersion, {
      level, ...(x ? { questionText: x.en, highlight: { text: x.target, occurrence: 1 }, translation: x.zh, exampleId: x.exampleId } : { questionText: info.target }),
      options, correctAnswer: info.gloss, correctOptionKey,
      explanation: x ? `例句中的 ${x.target} 是 ${info.target}(${info.pos})，在本句的意思是「${info.gloss}」。${others}`
        : listening ? `播放的字是 ${info.target}(${info.pos})，意思是「${info.gloss}」。${others}`
        : `${info.target}(${info.pos})的意思是「${info.gloss}」。${others}`,
      dedupeGroup: `DG-${info.senseId}-${listening ? 'LISTEN' : 'MEAN'}`,
      dependsOn: deps(info, (x ? [[x.exampleId, info.rev, 'stem']] : []).concat(sensDeps(picked, 'distractor'))),
    });
  } else if (type === 'word-choice') {
    const picked = [S(row[1]), S(row[2]), S(row[3])];
    const { options, correctOptionKey } = arrange([optOf(info, info.target, true), ...picked.map(c => optOf(c, c.target, true))], row[4]);
    q = base(info, type, ruleVersion, {
      level, questionText: `${info.pos} ${info.gloss}`, options, correctAnswer: info.target, correctOptionKey,
      explanation: `「${info.gloss}」(${info.pos})對應的英文是 ${info.target}。其他選項：${picked.map(c => `${c.target}(${c.pos} ${c.gloss})`).join('、')}。`,
      dedupeGroup: `DG-${info.senseId}-WORD`, dependsOn: deps(info, sensDeps(picked, 'distractor')),
    });
  } else if (type === 'spelling' || type === 'listen-spell') {
    const w = info.target, n = letters(w), listening = type === 'listen-spell';
    const hint = { firstLetter: w[0], letterCount: n, partOfSpeech: info.pos };
    if (listening && row[1] === 1) hint.disambiguationZh = `本題要拼的是意思為「${info.gloss}」的字`;
    q = base(info, type, ruleVersion, {
      level, questionText: `${info.pos} ${info.gloss}`, correctAnswer: w, hint,
      explanation: listening ? `聽到的字是 ${w}(${info.pos}，${n} 個字母)，意思是「${info.gloss}」。` : `「${info.gloss}」(${info.pos})的英文拼法是 ${w}(${n} 個字母)。`,
      dedupeGroup: `DG-${info.senseId}-SPELL`, dependsOn: deps(info),
    });
  } else if (type === 'cloze-typing') {
    const x = T.examples[row[1]];
    const sp = spansOf(x.en, x.target)[0];
    const surface = x.target;
    q = base(info, type, ruleVersion, {
      level, questionId: `Q-${info.senseId}-CTD${x.exampleId.slice(-2)}`, questionText: x.en.slice(0, sp[0]) + '_____' + x.en.slice(sp[1]),
      correctAnswer: surface, translation: x.zh,
      hint: { firstLetter: surface[0], letterCount: letters(surface) }, exampleId: x.exampleId,
      explanation: `空格答案是 ${surface}，即 ${info.target}(${info.pos})「${info.gloss}」在本句的詞形。`,
      dedupeGroup: `DG-${x.exampleId}`, dependsOn: deps(info, [[x.exampleId, info.rev, 'stem']]),
    });
  } else if (type === 'pos-choice') {
    const x = T.examples[row[1]];
    const correct = POS_OPTIONS.find(o => o.g === info.group);
    const { options, correctOptionKey } = arrange([{ text: correct.text }, ...POS_OPTIONS.filter(o => o !== correct).map(o => ({ text: o.text }))], row[2]);
    q = base(info, type, ruleVersion, {
      level, questionId: `Q-${info.senseId}-POD${x.exampleId.slice(-2)}`, questionText: x.en, highlight: { text: x.target, occurrence: 1 },
      options, correctAnswer: correct.text, correctOptionKey, translation: x.zh, exampleId: x.exampleId,
      explanation: `例句中的 ${x.target} 是${GROUP_LABEL[info.group]}(${info.pos})，意思是「${info.gloss}」。`,
      dedupeGroup: `DG-${x.exampleId}`, dependsOn: deps(info, [[x.exampleId, info.rev, 'stem']]),
    });
  } else if (type === 'matching') {
    const set = [info, S(row[1]), S(row[2]), S(row[3])];
    const pairs = set.map(c => ({ entryId: c.entryId, formId: c.formId, senseId: c.senseId, en: c.target, zh: c.gloss }));
    q = base(info, type, ruleVersion, {
      level, questionText: '配對英文字詞與中文字義', correctAnswer: pairs.map(p => `${p.en}=${p.zh}`).join(' / '), pairs,
      explanation: set.map(c => `${c.target}(${c.pos})：${c.gloss}`).join(' / '),
      dedupeGroup: `DG-${info.senseId}-MATCH`,
      dependsOn: deps(info, set.slice(1).flatMap(c => [[c.senseId, c.rev, 'pair'], [c.formId, c.formRev, 'pair'], [c.entryId, c.entryRev, 'pair']])),
    });
  } else return null;
  if (extra) {
    if (extra.acc) q.acceptedAnswers = extra.acc.slice();
    if (extra.av) q.answerVariants = extra.av.map(v => ({ ...v }));
  }
  return q;
}

/* 原始題目 → 執行期格式 (與 tools/build_data.py runtime_question 相同) */
export function toRuntime(q, T) {
  const out = {};
  ['questionId', 'entryId', 'formId', 'senseId', 'questionType', 'questionText', 'correctAnswer', 'acceptedAnswers', 'explanation', 'translation',
    'partOfSpeech', 'ruleId', 'ruleVersion', 'dedupeGroup', 'collocationId', 'exampleId', 'officialLevel'].forEach(k => { if (q[k] !== undefined && q[k] !== null) out[k] = q[k]; });
  out.options = (q.options || []).map(o => { const r = {}; ['text', 'senseId', 'formId', 'rationaleZh'].forEach(k => { if (o[k]) r[k] = o[k]; }); return r; });
  out.difficulty = q.cefr === undefined ? null : q.cefr;
  out.source = q.source === 'derived' ? 'lexicon-auto' : 'curated';
  out.origin = q.source === 'derived' ? 'derived' : 'authored';
  out.validationStatus = 'passed';
  out.reviewStatus = 'approved';
  out.revision = Number(((q.review || {}).revision) || 0);
  const formText = fid => { const f = T && T.formById ? T.formById.get(fid) : null; return f ? f.text : null; };
  const h = q.highlight;
  if (h) {
    const ms = spansOf(q.questionText || '', h.text || '');
    const occ = Number(h.occurrence || 1);
    const sp = ms.length >= occ ? [ms[occ - 1]] : null;
    out.highlight = h.text;
    if (sp) out.spans = sp;
    if (q.questionType === 'meaning-choice' && sp) {
      out.context = { sentence: q.questionText, spans: sp };
      out.questionText = formText(q.formId) || h.text;
    }
  }
  const hint = q.hint;
  if (hint) {
    const rh = {};
    if (hint.firstLetter) rh.first = hint.firstLetter;
    if (hint.letterCount) rh.length = hint.letterCount;
    ['disambiguationZh', 'contextZh', 'variety'].forEach(k => { if (hint[k]) rh[k] = hint[k]; });
    out.hint = rh;
  }
  if (q.questionType === 'listening' || q.questionType === 'listen-spell') out.audio = formText(q.formId) || q.questionText;
  // Phase 5.1a (G0-2)：輸入題帶入題目逐題判定的答案變體及詞形資訊 (與 tools/build_data.py runtime_question 相同)
  if (TYPED.has(q.questionType)) {
    if (Array.isArray(q.answerVariants) && q.answerVariants.length) {
      out.answerVariants = q.answerVariants.map(v => { const r = { text: v.text, accepted: !!v.accepted }; if (v.variety) r.variety = v.variety; if (v.reasonZh) r.reasonZh = v.reasonZh; return r; });
    }
    if (q.source === 'derived') {
      const lemma = formText(q.formId);
      const s = T && T.senseById ? T.senseById.get(q.senseId) : null;
      if (lemma) out.lemma = lemma;
      if (s) out.group = s.group;
    }
  }
  if (q.questionType === 'matching' && q.pairs) {
    out.pairs = q.pairs.map(p => { const s = T && T.senseById ? T.senseById.get(p.senseId) : null; return { senseId: p.senseId, entryId: p.entryId, formId: p.formId, word: p.en, meaning: p.zh, pos: s ? s.pos : '' }; });
  }
  return out;
}

/* 一個 derived-ref 題庫檔 → 執行期題目陣列 (網站載入題庫時使用) */
export function decodeFile(file, lex) {
  const T = lexTables(lex);
  T.formById = new Map(T.forms.map(f => [f.formId, f]));
  T.senseById = new Map(T.senses.map(s => [s.senseId, s]));
  const out = [];
  for (const row of file.rows || []) {
    if (!Array.isArray(row) && row && row.full) { out.push(row.full); continue; }
    const src = decodeSource(row, file.type, file.ruleVersion, file.level, T);
    if (src) out.push(toRuntime(src, T));
  }
  return out;
}
/* Phase 3.3：延遲解碼 (網站用)。每題只在第一次被取用時重建，避免一次把整個級別的題目展開成物件 (記憶體)。
   回傳 [{ senseId, get() }]；get() 的結果與 decodeFile 相同。配對題 (以 questionId 為鍵) 請用 decodeFile。 */
const SHARED = new WeakMap();     // 同一個 lex (同一級別) 的所有題型共用一份查詢表
function sharedTables(lex) {
  let T = SHARED.get(lex);
  if (!T) { T = lexTables(lex); T.formById = new Map(T.forms.map(f => [f.formId, f])); T.senseById = new Map(T.senses.map(s => [s.senseId, s])); SHARED.set(lex, T); }
  return T;
}
/* Phase 5.4A Final Hardening (F54A-01)：引用列的題號 (不重建題目)。與 decodeSource 的題號規則相同：
   例句填空／詞性辨識＝Q-{字義}-CTD|POD{例句編號末 2 碼}，其他題型＝Q-{字義}-{代碼}D01；無法判定回傳 null。
   題庫載入時用來登錄題號 (同題號不同內容的衝突不受解碼順序影響)；解碼後題號不同時由題庫判為不可用 (fail-closed)。 */
export function refQuestionId(row, type, T) {
  if (!Array.isArray(row) || !T) return null;
  const info = T.senses[row[0]];
  if (!info || !info.senseId) return null;
  if (type === 'cloze-typing' || type === 'pos-choice') {
    const x = T.examples[row[1]];
    return x && x.exampleId ? `Q-${info.senseId}-${type === 'cloze-typing' ? 'CT' : 'PO'}D${x.exampleId.slice(-2)}` : null;
  }
  return CODE[type] && type !== 'matching' ? `Q-${info.senseId}-${CODE[type]}D01` : null;
}
class LazyQ {
  constructor(senseId, row, ctx) { this.senseId = senseId; this.row = row; this.ctx = ctx; this.qid = refQuestionId(row, ctx.type, ctx.T); }
  get() { const c = this.ctx; const src = decodeSource(this.row, c.type, c.ruleVersion, c.level, c.T); return src ? toRuntime(src, c.T) : null; }
}
class FullQ {
  constructor(q) { this.senseId = q.senseId; this.q = q; this.qid = typeof q.questionId === 'string' ? q.questionId : null; }
  get() { return this.q; }
}
/* 延遲解碼項目：{ senseId, qid (題號，不需重建題目), get() } */
export function lazyFile(file, lex) {
  const T = sharedTables(lex);
  const ctx = { type: file.type, ruleVersion: file.ruleVersion, level: file.level, T };
  return (file.rows || []).map(row => {
    if (!Array.isArray(row)) return row && row.full ? new FullQ(row.full) : null;
    const s = T.senses[row[0]];
    return new LazyQ(s && s.senseId, row, ctx);
  }).filter(Boolean);
}
export function decodeSources(file, lex) {
  const T = lexTables(lex);
  return (file.rows || []).map(row => (!Array.isArray(row) && row && row.src) ? row.src : decodeSource(row, file.type, file.ruleVersion, file.level, T));
}
