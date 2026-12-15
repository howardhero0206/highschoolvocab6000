#!/usr/bin/env node
/* ==========================================================================
   Vocabulary 6000 Lab Phase 2：8 種 Derived 題型組題引擎 (規格 1.0.1)

   用法 (repo 根目錄)：
     node tools/build_derived.mjs                       由已核准教材產生 content/derived/L{n}/QB-L{n}-9xx.json (候選題)
     node tools/build_derived.mjs --check               只檢查 content/derived/ 是否與目前教材一致 (不一致結束碼 1)
     node tools/build_derived.mjs --report <資料夾>     另外輸出候選題審查資料 (derived-candidates.json / .csv、略過原因、候選誘答集合)
     node tools/build_derived.mjs --skipped <檔案.json>  另外輸出略過紀錄 (暫不出題、H-1 熟字僻義、審查暫緩及其他略過原因；審查包工具使用)
     node tools/build_derived.mjs --content <教材資料夾> --out <輸出資料夾>   測試用 (暫存 fixture)

   原則：
   - 只讀取「Howard 正式核准」的字義 (詞條、詞形、字義皆 approved，官方詞性例外需 decision=include)。
     未核准、AI 審查完成 (ai-reviewed) 或 draft 的教材一律不使用，也不當作誘答。
   - 不產生、不修改任何英文內容：題幹、選項、答案全部取自已核准教材 (詞形、中文字義、例句、翻譯)；
     解析是以已核准字義組成的固定中文句型。
   - 產生結果只是「候選題」(review.status=pending)。content/quiz-rules.json 的 authorized 列出 (級別、規則、版本) 並由 Howard 授權後，
     tools/build_data.py 才會把該級別、該題型的題目輸出到學生題庫；被 exclusions 列出的題目永遠不輸出。
   - 題目 ID：Q-{senseId}-{題型代碼}D{NN}。NN：例句題 (例句填空、詞性辨識) 為所用例句的 EX 編號，其他題型為 01。
     配對題以該組第一個字義的 senseId 命名 (同一字義只會出現在一組配對中)。
   - 隨機性以 (題型、字義 ID) 為種子，相同教材每次產生相同結果。
   - 不足以構成四選一時不出題 (略過並記錄原因)，不使用假資料、未核准資料或任意誘答補足。
   - 1.1.0 (Phase 2.1)：多義詞形 (同一拼字有 2 個以上已核准義群) 沒有語境時不能證明學生掌握「指定字義」：
     英翻中改用已核准例句作語境 (標示目標字)，聽音辨義及配對不使用多義詞形；詞性辨識排除名詞／形容詞的 -ing、-ed 詞形；
     content/derived-holds.json 列出的候選題 (審查暫緩) 不產生。
   - 1.2.0 (Phase 5.1a，G0)：
     G0-1 正式暫不出題字義 (content/review/assessment_holds_index.json) 不產生任何題型的候選題；配對題 4 組字義都不可是暫不出題字義；
          英翻中、中翻英、聽音辨義的誘答池也排除暫不出題字義 (不出現在選項及解析中)。
     G0-2 輸入題 (拼字、聽音拼字、例句填空) 的 answerVariants 逐一列出教材拼法變體及英美拼法對照表的變體，依首字母及字母數提示判定：
          首字母、字母數都相同 → 接受 (同時列入 acceptedAnswers；Howard H-3：不得只因字母數拒絕字母數相同的合理變體)；不同 → 不接受並說明原因。
     G0-7 熟字僻義 (rareSenseStatus=confirmed) 第一階段不產生中翻英、拼字、例句填空、聽音拼字、詞性辨識候選題 (Howard H-1；英翻中、聽音辨義、配對原本已排除)。
     英翻中、聽音辨義解析改為逐一說明每個誘答選項的字義 (不再寫「依序」，選項在測驗中會重新排列)。
     以上資格規則記錄在 content/quiz-rules.json eligibilityPolicy；排除的字義保留在教材及略過紀錄 (含原因)，不刪除任何教材或 Authored 題目。
   ========================================================================== */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { zhOverlap, glossSig, unionSig, sigOverlap, isCleanGloss, normEn, sameFamily, homophones, homophonesOf } from '../js/quiz/lang.js';
import { classifyForm, inflect } from '../js/quiz/inflect.js';
import { rngFor, shuffle, lengthOutlier } from '../js/quiz/generate.js';
import { spellingVariants, variantVariety } from '../js/quiz/answer.js';
import { openSync, writeSync, closeSync } from 'node:fs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const CONTENT = resolve(args.content || join(ROOT, 'content'));
const OUT = resolve(args.out || join(CONTENT, 'derived'));
const APPROVERS = new Set(['Howard Chang']);
export const ENGINE_VERSION = '1.2.0';

export const DERIVED = ['meaning-choice', 'word-choice', 'spelling', 'cloze-typing', 'listening', 'listen-spell', 'pos-choice', 'matching'];
const CODE = { 'meaning-choice': 'MC', 'word-choice': 'WC', spelling: 'SP', 'cloze-typing': 'CT', listening: 'LI', 'listen-spell': 'LS', 'pos-choice': 'PO', matching: 'MA' };
const RULE_OF = Object.fromEntries(DERIVED.map(t => [t, 'R-' + t]));
/* 每個 (級別、題型) 一個批次：QB-L{n}-901 … 908 (900 號段保留給 derived，不與 ChatGPT 交付的 authored 批次重疊) */
const BATCH_NO = Object.fromEntries(DERIVED.map((t, i) => [t, 901 + i]));
/* Phase 3.4：每個題庫檔最多 500 題 (schema 上限)。超過時同題型依序分檔：第 1 檔沿用 901～908，
   第 k+1 檔 (k = 1～11) 為 909 + 題型序號×11 + (k−1)，每級每題型最多 12 檔 (6,000 題)，編號不超過 996。 */
const MAX_PER_FILE = 500;
function batchNo(t, k) {
  if (k === 0) return BATCH_NO[t];
  if (k > 11) throw new Error(`${t} 候選題超過每級 6,000 題，請擴充批次編號規則`);
  return 909 + DERIVED.indexOf(t) * 11 + (k - 1);
}
const LEVEL_CEFR = { 1: 'A2', 2: 'A2', 3: 'B1', 4: 'B1', 5: 'B2', 6: 'B2' };
const POS_ENUM = new Set(['n.', 'v.', 'vt.', 'vi.', 'adj.', 'adv.', 'prep.', 'conj.', 'pron.', 'art.', 'aux.', 'det.']);
const GROUP_LABEL = { n: '名詞', v: '動詞', adj: '形容詞', adv: '副詞' };
const POS_OPTIONS = [{ g: 'n', text: '名詞(n.)' }, { g: 'v', text: '動詞(v.)' }, { g: 'adj', text: '形容詞(adj.)' }, { g: 'adv', text: '副詞(adv.)' }];
const DET_PREP = new Set(['a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'some', 'any', 'no', 'every',
  'each', 'such', "one's", 'of', 'in', 'on', 'at', 'for', 'by', 'with', 'from', 'about', 'without', 'after', 'before', 'into', 'through', 'against', 'upon',
  'despite', 'instead', 'like', 'while', 'when', 'by']);
const BE = new Set(['be', 'is', 'am', 'are', 'was', 'were', 'been', 'being', 'become', 'became', 'seem', 'seems', 'seemed', 'feel', 'feels', 'felt', 'get', 'got', 'look', 'looks', 'looked']);
const MODALS = new Set(['to', 'will', 'would', 'can', 'could', 'shall', 'should', 'may', 'might', 'must', "won't", "can't", "don't", "doesn't", "didn't"]);

const loadJSON = p => JSON.parse(readFileSync(p, 'utf8'));
const isApproved = o => { const r = (o && o.review) || {}; return r.status === 'approved' && APPROVERS.has(r.approvedBy) && !!r.approvedAt; };
const revOf = o => Number(((o && o.review) || {}).revision || 0);
const posToken = p => String(p || '').replace(/[.\s]/g, '').toLowerCase();
const officialTokens = s => String(s || '').split('/').map(x => x.replace(/[().\s]/g, '').toLowerCase()).filter(Boolean);
function posInOfficial(pos, official) {
  const t = posToken(pos), off = new Set(officialTokens(official));
  return off.has(t) || (['v', 'vt', 'vi'].includes(t) && off.has('v'));
}
const groupOf = pos => { const t = posToken(pos); if (t === 'n') return 'n'; if (['v', 'vt', 'vi'].includes(t)) return 'v'; if (t === 'adj') return 'adj'; if (t === 'adv') return 'adv'; return 'other'; };
const SINGLE = /^[A-Za-z]+(?:[-'][A-Za-z]+)*$/;
const wordRe = w => new RegExp(`(?<![A-Za-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`, 'gi');
function spansOf(sentence, surface) {
  const out = []; const re = wordRe(surface); let m;
  while ((m = re.exec(sentence))) out.push([m.index, m.index + m[0].length]);
  return out;
}
function tokensOutside(sentence, span) { return normEn(sentence.slice(0, span[0]) + ' ' + sentence.slice(span[1])).split(/[^a-z'-]+/).filter(Boolean); }
function prevToken(sentence, start) { const m = normEn(sentence.slice(0, start)).match(/([a-z']+)[^a-z']*$/); return m ? m[1] : null; }
function nextToken(sentence, end) { const m = normEn(sentence.slice(end)).match(/^[^a-z']*([a-z']+)/); return m ? m[1] : null; }

/* ------------------------------ 讀取已核准教材 ------------------------------ */
export function loadApproved(contentDir) {
  const docs = [];
  const bdir = join(contentDir, 'batches');
  if (existsSync(bdir)) for (const lv of readdirSync(bdir).sort()) {
    const d = join(bdir, lv);
    for (const f of readdirSync(d).filter(x => x.endsWith('.json')).sort()) docs.push(loadJSON(join(d, f)));
  }
  const superseded = new Set(docs.flatMap(d => d.supersedes || []));
  const active = docs.filter(d => !superseded.has(d.batchId));
  const infos = [];
  const revs = new Map();      // id → revision (只含已核准、實際使用的教材)
  const batchOfLevel = {};
  for (const d of active) {
    for (const e of d.entries || []) {
      if (!isApproved(e)) continue;
      const forms = new Map((e.forms || []).filter(isApproved).map(f => [f.formId, f]));
      for (const s of e.senses || []) {
        const f = forms.get(s.formId);
        if (!isApproved(s) || !f) continue;
        if (!posInOfficial(s.pos, e.officialPos)) {
          const x = s.officialPosException || {};
          if (x.decision !== 'include' || !APPROVERS.has(x.decidedBy)) continue;
        }
        (batchOfLevel[e.level] = batchOfLevel[e.level] || new Set()).add(d.batchId);
        revs.set(e.entryId, revOf(e)); revs.set(f.formId, revOf(f)); revs.set(s.senseId, revOf(s));
        (s.examples || []).forEach(x => revs.set(x.exampleId, revOf(s)));
        const target = f.text;
        infos.push({
          e, f, s, level: e.level, entryId: e.entryId, formId: f.formId, senseId: s.senseId,
          target, tnorm: normEn(target), gloss: s.meaningZh, pos: s.pos, group: groupOf(s.pos),
          rare: !!(s.isRareSense && s.rareSenseStatus === 'confirmed'), posException: !!s.officialPosException,
          groupId: s.senseGroupId || null, cefr: s.cefr || LEVEL_CEFR[e.level],
          syn: (s.synonyms || []).map(w => ({ word: normEn(w.word), zh: w.meaningZh || '' })),
          ant: (s.antonyms || []).map(w => normEn(w.word)),
          conf: (e.confusables || []).map(w => ({ word: normEn(w.word), zh: w.meaningZh || '' })),
          ipas: new Set((f.pronunciations || []).map(p => p.ipa).filter(Boolean)),
          variants: f.spellingVariants || [],
          examples: s.examples || [],
          clean: isCleanGloss(s.meaningZh),
        });
      }
    }
  }
  const glossesOf = new Map();
  const ipaWords = new Map();
  const groupsOfWord = new Map();
  const groupKeysOfWord = new Map();
  for (const x of infos) {
    groupKeysOfWord.set(x.tnorm, (groupKeysOfWord.get(x.tnorm) || new Set()).add(x.groupId || x.senseId));
    glossesOf.set(x.tnorm, (glossesOf.get(x.tnorm) || []).concat(x.gloss));
    x.ipas.forEach(ip => { const set = ipaWords.get(ip) || new Set(); set.add(x.tnorm); ipaWords.set(ip, set); });
    groupsOfWord.set(x.tnorm, (groupsOfWord.get(x.tnorm) || new Set()).add(x.group));
  }
  // 官方詞表中詞性含動詞的字 (只用於詞性辨識的分詞邊界判斷)
  const officialVerbs = new Set();
  const odir = join(contentDir, 'official');
  if (existsSync(odir)) for (const f of readdirSync(odir).filter(x => x.endsWith('.json'))) {
    for (const e of loadJSON(join(odir, f)).entries || []) {
      if (officialTokens(e.officialPos).some(t => ['v', 'vt', 'vi'].includes(t))) (e.searchForms || []).forEach(w => officialVerbs.add(normEn(w)));
    }
  }
  const ix = { infos, glossesOf, ipaWords, groupsOfWord, groupKeysOfWord, revs, batchOfLevel, officialVerbs };
  buildScaleIndexes(ix);
  infos.forEach(x => {
    // 正解「已知字義」集合：同拼字的所有已核准字義＋本字義的同義字及詞條易混淆字的中文 (含這些字在教材中的已核准字義)
    const list = (glossesOf.get(x.tnorm) || []).slice();
    x.syn.concat(x.conf).forEach(w => { if (w.zh) list.push(w.zh); (glossesOf.get(w.word) || []).forEach(g => list.push(g)); });
    x.knownSig = unionSig(list);
    x.nearWords = new Set(x.syn.map(w => w.word).concat(x.conf.map(w => w.word)));
    x.synWords = new Set(x.syn.map(w => w.word));
    x.heteronym = x.ipas.size > 1;
    // 多義詞形：同一拼字有 2 個以上已核准義群 (不同 senseGroupId；未分群的字義各自一群)
    x.polyForm = (ix.groupKeysOfWord.get(x.tnorm) || new Set()).size > 1;
  });
  return ix;
}

/*
  Phase 3.4 大型字庫效能：以下索引只把「一定會被排除」的候選字跳過，保留原本的掃描順序及排除統計，
  產生結果與逐一掃描全部字義完全相同 (node tools/build_derived.mjs --check 驗證)。
  - 誘答池：只掃描相鄰級別 (±1) 且同詞性群的字義；「級別不相鄰」「詞性群不同」的排除數以計數補上。
  - 拼字提示唯一性：依 (首字母、字母數) 分組；填空其他合理答案：依 (詞性群、首字母) 分組；同義群：依 senseGroupId 分組。
*/
const letterKey = w => `${w[0]}|${w.replace(/[^a-z]/g, '').length}`;
function pushTo(map, k, v) { const a = map.get(k); if (a) a.push(v); else map.set(k, [v]); }
function buildScaleIndexes(ix) {
  ix.infos.forEach((x, i) => { x.idx = i; });
  ix.bySpell = new Map(); ix.byGroupFirst = new Map(); ix.byGroupId = new Map();
  for (const c of ix.infos) {
    pushTo(ix.bySpell, letterKey(c.tnorm), c);
    pushTo(ix.byGroupFirst, `${c.group}|${c.tnorm[0]}`, c);
    if (c.groupId) pushTo(ix.byGroupId, c.groupId, c);
  }
  ix.poolCache = new Map();
}
/* (級別、詞性群) 的候選字義 (原順序) 及兩種結構性排除的數量與第一次出現位置 (維持 excl 物件的鍵順序) */
function poolBase(ix, info) {
  const k = `${info.level}|${info.group}`;
  let b = ix.poolCache.get(k);
  if (!b) {
    b = { list: [], notAdj: 0, notAdjFirst: -1, grp: 0, grpFirst: -1, held: 0, heldFirst: -1 };
    ix.infos.forEach((c, i) => {
      if (Math.abs(c.level - info.level) > 1) { b.notAdj++; if (b.notAdjFirst < 0) b.notAdjFirst = i; }
      else if (c.group !== info.group) { b.grp++; if (b.grpFirst < 0) b.grpFirst = i; }
      // Phase 5.1a G0-1：正式暫不出題字義也不當作誘答 (不出現在選項與解析中)
      else if (ix.heldSenses && ix.heldSenses.has(c.senseId)) { b.held++; if (b.heldFirst < 0) b.heldFirst = i; }
      else b.list.push(c);
    });
    ix.poolCache.set(k, b);
  }
  return b;
}
/* 依第一次出現的位置組成排除統計 (與逐一掃描時 tally 的鍵順序相同) */
function orderedExcl(b, firsts, counts) {
  const keys = [];
  if (b.notAdj) keys.push([b.notAdjFirst, 'level-not-adjacent', b.notAdj]);
  if (b.grp) keys.push([b.grpFirst, 'pos-group-differs', b.grp]);
  if (b.held) keys.push([b.heldFirst, 'assessment-hold', b.held]);
  for (const [r, i] of firsts) keys.push([i, r, counts[r]]);
  keys.sort((x, y) => x[0] - y[0]);
  return Object.fromEntries(keys.map(([, r, n]) => [r, n]));
}
function tallyAt(st, reason, i) { if (!(reason in st.counts)) { st.counts[reason] = 0; st.firsts.push([reason, i]); } st.counts[reason]++; }
let KEEP_POOLS = false;
export function keepPools(v) { KEEP_POOLS = !!v; }

/*
  拼字／填空的「另一個合理答案」判斷用：比 zhOverlap (共用任一實義字即算重疊) 嚴格，
  只在字義項目相同或互相包含、或共用兩個連續實義字時視為意思相近 (例：「同意；一致」與「同意接受」)。
  誘答排除 (英翻中、中翻英、配對) 仍用較保守的 zhOverlap。
*/
function meaningClose(a, b) {
  const sa = glossSig(a), sb = glossSig(b);
  for (const x of sa.items) for (const y of sb.items) {
    if (x === y) return true;
    if (x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x))) return true;
  }
  const ba = bigrams(a), bb = bigrams(b);
  for (const x of ba) if (bb.has(x)) return true;
  return false;
}

const BIGRAMS = new Map();
function bigrams(g) {
  const k = String(g);
  let o = BIGRAMS.get(k);
  if (!o) { const t = [...k.replace(/\([^)]*\)/g, '')].filter(ch => /[\u3400-\u9fff]/.test(ch)); o = new Set(); for (let i = 0; i + 1 < t.length; i++) o.add(t[i] + t[i + 1]); BIGRAMS.set(k, o); }
  return o;
}
const known = (ix, word) => unionSig(ix.glossesOf.get(normEn(word)) || []);

/* ------------------------------ 誘答選擇 ------------------------------ */
function pick(cands, k, rnd, { len, lenOf, mutual }) {
  if (cands.length < k) return null;
  const sorted = cands.map(c => ({ c, r: -Math.abs(lenOf(c) - len) * 0.35 + rnd() * 1.2 })).sort((a, b) => b.r - a.r).map(x => x.c);
  for (let t = 0; t < 30; t++) {
    const start = t === 0 ? 0 : Math.floor(rnd() * Math.min(sorted.length, 12));
    const order = sorted.slice(start).concat(sorted.slice(0, start));
    const chosen = [];
    for (const c of order) { if (chosen.length >= k) break; if (chosen.every(x => mutual(x, c))) chosen.push(c); }
    if (chosen.length < k) return null;
    if (!lengthOutlier(len, chosen.map(lenOf))) return chosen;
    shuffle(sorted, rnd);
  }
  return null;
}
function tally(excl, reason) { excl[reason] = (excl[reason] || 0) + 1; }
const coreLen = g => String(g).replace(/\([^)]*\)/g, '').replace(/[…\s；、，]/g, '').length;

/* 英翻中／聽音辨義的候選誘答 (中文字義) */
function meaningPool(ix, info, listening) {
  const st = { counts: {}, firsts: [] };
  const pool = [];
  const b = poolBase(ix, info);
  for (const c of b.list) {
    if (c === info) continue;
    const i = c.idx;
    if (c.entryId === info.entryId || c.tnorm === info.tnorm) { tallyAt(st, 'same-entry-or-spelling', i); continue; }
    if (info.groupId && c.groupId === info.groupId) { tallyAt(st, 'same-sense-group', i); continue; }
    if (!c.clean) { tallyAt(st, 'gloss-not-clean', i); continue; }
    if (sameFamily(c.target, info.target)) { tallyAt(st, 'same-word-family', i); continue; }
    if (info.nearWords.has(c.tnorm) || c.nearWords.has(info.tnorm)) { tallyAt(st, 'synonym-or-confusable', i); continue; }
    if (sigOverlap(glossSig(c.gloss), info.knownSig)) { tallyAt(st, 'gloss-overlaps-target-meanings', i); continue; }
    if (listening && homophones(c.target, info.target)) { tallyAt(st, 'homophone', i); continue; }
    pool.push(c);
  }
  return { pool, excl: orderedExcl(b, st.firsts, st.counts) };
}
/* 英翻中／聽音辨義 1.2.0 解析的誘答說明 (與 js/quiz/derived-ref.js 相同句型) */
export const otherOptionsZh = list => `其他選項：${list.map(c => `「${c.gloss}」是 ${c.target}(${c.pos})的字義`).join('；')}。`;
const glossMutual = (a, b) => !zhOverlap(a.gloss, b.gloss) && a.tnorm !== b.tnorm && !sameFamily(a.target, b.target) && a.gloss !== b.gloss;

/* 同音：教材音標相同的其他已核准詞形，或常見同音字表 */
function homophoneWords(ix, info) {
  const out = new Set(homophonesOf(info.target));
  info.ipas.forEach(ip => (ix.ipaWords.get(ip) || new Set()).forEach(w => { if (w !== info.tnorm) out.add(w); }));
  return [...out];
}

/* ------------------------------ 共同欄位 ------------------------------ */
function qid(info, type, nn = 1) { return `Q-${info.senseId}-${CODE[type]}D${String(nn).padStart(2, '0')}`; }
function deps(ix, info, extra = []) {
  const out = [{ id: info.senseId, revision: ix.revs.get(info.senseId), role: 'answer' },
    { id: info.formId, revision: ix.revs.get(info.formId), role: 'answer' },
    { id: info.entryId, revision: ix.revs.get(info.entryId), role: 'answer' }];
  const seen = new Set(out.map(d => d.id));
  extra.forEach(([id, role]) => { if (!seen.has(id)) { seen.add(id); out.push({ id, revision: ix.revs.get(id), role }); } });
  return out;
}
function base(ix, info, type, rules, fields) {
  const pos = POS_ENUM.has(info.pos) ? info.pos : undefined;
  const q = {
    questionId: fields.questionId || qid(info, type), questionType: type,
    entryId: info.entryId, formId: info.formId, senseId: info.senseId, officialLevel: info.level, cefr: info.cefr,
    questionText: fields.questionText,
  };
  if (fields.highlight) q.highlight = fields.highlight;
  q.options = fields.options || [];
  q.correctAnswer = fields.correctAnswer;
  if (fields.correctOptionKey) q.correctOptionKey = fields.correctOptionKey;
  q.acceptedAnswers = [fields.correctAnswer].concat(fields.acceptedExtra || []);
  if (fields.translation) q.translation = fields.translation;
  q.explanation = fields.explanation;
  if (pos) q.partOfSpeech = pos;
  if (fields.hint) q.hint = fields.hint;
  if (fields.answerVariants) q.answerVariants = fields.answerVariants;
  if (fields.exampleId) q.exampleId = fields.exampleId;
  if (fields.pairs) q.pairs = fields.pairs;
  q.dedupeGroup = fields.dedupeGroup;
  q.source = 'derived';
  q.ruleId = RULE_OF[type];
  q.ruleVersion = rules[RULE_OF[type]];
  q.review = { status: 'pending', author: 'tools/build_derived.mjs', revision: 0 };
  q.dependsOn = fields.dependsOn;
  return q;
}
function arrange(correct, others, rnd) {
  const all = [correct, ...others];
  const order = shuffle(all.map((_, i) => i), rnd);
  const keys = ['A', 'B', 'C', 'D'];
  const options = order.map((i, k) => ({ key: keys[k], ...all[i] }));
  return { options, correctOptionKey: keys[order.indexOf(0)] };
}
const optOf = (c, text, withPos = false) => ({ text, ...(withPos ? { partOfSpeech: c.pos } : {}), senseId: c.senseId, formId: c.formId });

/* ------------------------------ 1. 英翻中 ／ 5. 聽音辨義 ------------------------------ */
function genMeaning(ix, info, rules, listening) {
  const type = listening ? 'listening' : 'meaning-choice';
  if (info.rare) return { skip: 'rare-sense-needs-context' };
  if (!['n', 'v', 'adj', 'adv'].includes(info.group)) return { skip: 'pos-not-applicable' };
  if (!info.clean) return { skip: 'gloss-not-clean' };
  if (listening && info.polyForm) return { skip: 'polysemous-form-no-context' };
  let ctx = null;
  if (!listening && info.polyForm) {
    // 多義詞形：以已核准例句為語境 (目標字恰好出現一次、為單字)，沒有合適例句則不出題
    for (const x of info.examples) {
      const surface = (x.target || {}).text;
      if (!surface || !SINGLE.test(surface) || spansOf(x.en, surface).length !== 1 || !x.zh) continue;
      ctx = { x, surface }; break;
    }
    if (!ctx) return { skip: 'polysemous-form-no-usable-example' };
  }
  if (listening) {
    if (!SINGLE.test(info.target)) return { skip: 'not-single-word' };
    if (info.heteronym) return { skip: 'heteronym-multiple-pronunciations' };
    const h = homophoneWords(ix, info);
    if (h.length) return { skip: 'homophone', note: h.join(', ') };
  }
  const rnd = rngFor(type + info.senseId);
  const { pool, excl } = meaningPool(ix, info, listening);
  const picked = pick(pool, 3, rnd, { len: coreLen(info.gloss), lenOf: c => coreLen(c.gloss), mutual: glossMutual });
  if (!picked) return { skip: 'insufficient-distractors', pool, excl };
  const { options, correctOptionKey } = arrange(optOf(info, info.gloss), picked.map(c => optOf(c, c.gloss)), rnd);
  // 1.2.0：逐一說明每個誘答選項是哪個字的字義 (測驗時選項會重新排列，不寫「依序」)
  const bySense = new Map(picked.map(c => [c.senseId, c]));
  const others = otherOptionsZh(options.filter(o => o.senseId !== info.senseId).map(o => bySense.get(o.senseId)));
  const ctxFields = ctx ? { questionText: ctx.x.en, highlight: { text: ctx.surface, occurrence: 1 }, translation: ctx.x.zh, exampleId: ctx.x.exampleId } : { questionText: info.target };
  const q = base(ix, info, type, rules, {
    ...ctxFields, options, correctAnswer: info.gloss, correctOptionKey,
    explanation: ctx ? `例句中的 ${ctx.surface} 是 ${info.target}(${info.pos})，在本句的意思是「${info.gloss}」。${others}`
      : listening ? `播放的字是 ${info.target}(${info.pos})，意思是「${info.gloss}」。${others}`
      : `${info.target}(${info.pos})的意思是「${info.gloss}」。${others}`,
    dedupeGroup: `DG-${info.senseId}-${listening ? 'LISTEN' : 'MEAN'}`,
    dependsOn: deps(ix, info, (ctx ? [[ctx.x.exampleId, 'stem']] : []).concat(picked.flatMap(c => [[c.senseId, 'distractor'], [c.formId, 'distractor']]))),
  });
  return { q, pool, excl, picked };
}

/* ------------------------------ 2. 中翻英 ------------------------------ */
function genWordChoice(ix, info, rules) {
  const type = 'word-choice';
  if (!['n', 'v', 'adj', 'adv'].includes(info.group)) return { skip: 'pos-not-applicable' };
  if (!info.clean) return { skip: 'gloss-not-clean' };
  if (!SINGLE.test(info.target)) return { skip: 'not-single-word' };
  const rnd = rngFor(type + info.senseId);
  const st = { counts: {}, firsts: [] }; const pool = []; const seen = new Set();
  const tsig = glossSig(info.gloss);
  const b = poolBase(ix, info);
  for (const c of b.list) {
    if (c === info) continue;
    const i = c.idx;
    if (c.entryId === info.entryId || c.tnorm === info.tnorm) { tallyAt(st, 'same-entry-or-spelling', i); continue; }
    if (info.groupId && c.groupId === info.groupId) { tallyAt(st, 'same-sense-group', i); continue; }
    if (seen.has(c.tnorm)) { tallyAt(st, 'duplicate-word', i); continue; }
    if (!SINGLE.test(c.target)) { tallyAt(st, 'not-single-word', i); continue; }
    if (sameFamily(c.target, info.target)) { tallyAt(st, 'same-word-family', i); continue; }
    if (info.nearWords.has(c.tnorm) || c.nearWords.has(info.tnorm)) { tallyAt(st, 'synonym-or-confusable', i); continue; }
    // 誘答這個英文字在教材中的任一已核准字義 (含其同義字中文) 與題幹中文重疊 → 可能也是正解
    if (sigOverlap(tsig, c.knownSig)) { tallyAt(st, 'word-has-overlapping-meaning', i); continue; }
    seen.add(c.tnorm);
    pool.push(c);
  }
  const excl = orderedExcl(b, st.firsts, st.counts);
  const picked = pick(pool, 3, rnd, { len: info.target.length, lenOf: c => c.target.length, mutual: (a, b) => a.tnorm !== b.tnorm && !sameFamily(a.target, b.target) });
  if (!picked) return { skip: 'insufficient-distractors', pool, excl };
  const { options, correctOptionKey } = arrange(optOf(info, info.target, true), picked.map(c => optOf(c, c.target, true)), rnd);
  const q = base(ix, info, type, rules, {
    questionText: `${info.pos} ${info.gloss}`, options, correctAnswer: info.target, correctOptionKey,
    explanation: `「${info.gloss}」(${info.pos})對應的英文是 ${info.target}。其他選項：${picked.map(c => `${c.target}(${c.pos} ${c.gloss})`).join('、')}。`,
    dedupeGroup: `DG-${info.senseId}-WORD`,
    dependsOn: deps(ix, info, picked.flatMap(c => [[c.senseId, 'distractor'], [c.formId, 'distractor']])),
  });
  return { q, pool, excl, picked };
}

/* ------------------------------ 輸入題答案變體 (G0-2／H-3) ------------------------------ */
const VARIETY_ZH = { US: '美式拼法', UK: '英式拼法', other: '拼法變體' };
const lettersOf = w => String(w).replace(/[^A-Za-z]/g, '').length;
/* answer：本題正解 (拼字題為詞形，填空題為例句中的實際詞形)；hint：題目提示 { firstLetter, letterCount }；
   material：教材詞形的 spellingVariants (只在正解就是教材詞形時使用)。回傳 answerVariants (沒有變體時 undefined) */
export function typedVariants(answer, hint, material = []) {
  const w = normEn(answer);
  const cap = /^[A-Z]/.test(answer);
  const found = new Map();
  for (const v of material || []) {
    const t = normEn(v.text);
    if (t && t !== w && !found.has(t)) found.set(t, { text: v.text, variety: ['US', 'UK'].includes(v.variety) ? v.variety : 'other' });
  }
  for (const t of spellingVariants(answer)) if (t !== w && !found.has(t)) found.set(t, { text: t, variety: variantVariety(t) || 'other' });
  if (!found.size) return undefined;
  return [...found.values()].map(({ text, variety }) => {
    const shown = cap ? text[0].toUpperCase() + text.slice(1) : text;
    const kind = VARIETY_ZH[variety];
    const first = String(hint.firstLetter || '').toLowerCase(), n = lettersOf(shown);
    let accepted = true, reasonZh = `${kind}，首字母及字母數與提示相同，接受`;
    if (first && shown[0].toLowerCase() !== first) { accepted = false; reasonZh = `${kind}首字母為 ${shown[0]}，與首字母提示 ${hint.firstLetter} 不符`; }
    else if (hint.letterCount && n !== hint.letterCount) { accepted = false; reasonZh = `${kind}有 ${n} 個字母，與字母數提示 ${hint.letterCount} 不符`; }
    return { text: shown, variety, accepted, reasonZh };
  });
}
function withVariants(fields, variants) {
  if (!variants) return fields;
  return { ...fields, answerVariants: variants, acceptedExtra: variants.filter(v => v.accepted).map(v => v.text) };
}

/* ------------------------------ 3. 英文拼字 ／ 6. 聽音拼字 ------------------------------ */
function spellClash(ix, info) {
  const w = info.tnorm, first = w[0], n = w.replace(/[^a-z]/g, '').length;
  const same = x => x && x[0] === first && x.replace(/[^a-z]/g, '').length === n && x !== w;
  // (1) 教材中任何已核准字義：同首字母、同字母數、中文字義重疊
  const hit = (ix.bySpell.get(letterKey(w)) || []).find(c => c.tnorm !== w && same(c.tnorm) && meaningClose(c.gloss, info.gloss));
  if (hit) return `${hit.target} (${hit.senseId})`;
  // (2) 本字義的同義字、同義群其他詞形 (易混淆字多為形近字，字義不同，不影響唯一答案)
  const near = [...info.synWords].find(same);
  if (near) return near;
  if (info.groupId) {
    const sib = (ix.byGroupId.get(info.groupId) || []).find(c => c.groupId === info.groupId && c.tnorm !== w && same(c.tnorm));
    if (sib) return `${sib.target} (同義群)`;
  }
  return null;
}
function genSpelling(ix, info, rules, listening) {
  const type = listening ? 'listen-spell' : 'spelling';
  const w = info.target;
  if (!SINGLE.test(w)) return { skip: 'not-single-word' };
  if (w.replace(/[^A-Za-z]/g, '').length < 3) return { skip: 'too-short' };
  if (/[A-Z]/.test(w)) return { skip: 'capitalized' };
  if (!info.clean) return { skip: 'gloss-not-clean' };
  const clash = spellClash(ix, info);
  if (clash) return { skip: 'hint-not-unique', note: clash };
  const hint = { firstLetter: w[0], letterCount: w.replace(/[^A-Za-z]/g, '').length, partOfSpeech: info.pos };
  if (listening) {
    if (info.heteronym) return { skip: 'heteronym-multiple-pronunciations' };
    const h = homophoneWords(ix, info);
    if (h.length) hint.disambiguationZh = `本題要拼的是意思為「${info.gloss}」的字`;
  }
  const q = base(ix, info, type, rules, withVariants({
    questionText: `${info.pos} ${info.gloss}`, correctAnswer: w, hint,
    explanation: listening ? `聽到的字是 ${w}(${info.pos}，${hint.letterCount} 個字母)，意思是「${info.gloss}」。`
      : `「${info.gloss}」(${info.pos})的英文拼法是 ${w}(${hint.letterCount} 個字母)。`,
    dedupeGroup: `DG-${info.senseId}-SPELL`,
    dependsOn: deps(ix, info),
  }, typedVariants(w, hint, info.variants)));
  return { q };
}

/* ------------------------------ 4. 英文例句填空 ------------------------------ */
function altAnswer(ix, info, surface, tag) {
  const first = surface[0].toLowerCase();
  const alts = new Set([...info.synWords]);
  // 只有首字母相同的字才可能被選為其他合理答案 (下方迴圈會跳過其他字)，因此只掃描 (詞性群、首字母) 相同的字義
  (ix.byGroupFirst.get(`${info.group}|${first}`) || []).forEach(c => { if (c.tnorm !== info.tnorm && c.group === info.group && meaningClose(c.gloss, info.gloss)) alts.add(c.tnorm); });
  for (const a of alts) {
    if (!a || a[0] !== first || a === info.tnorm) continue;
    if (!tag) return a;
    const f = inflect(a, tag, info.group);
    if (!f ? Math.abs(a.length - info.tnorm.length) <= 1 : f.length === surface.length) return a;
  }
  return null;
}
function genClozeTyping(ix, info, rules) {
  const type = 'cloze-typing';
  if (!SINGLE.test(info.target)) return { skip: 'not-single-word' };
  let last = 'no-example';
  for (const x of info.examples) {
    const nn = Number(x.exampleId.slice(-2));
    const surface = (x.target || {}).text;
    if (!surface || !SINGLE.test(surface)) { last = 'target-not-single-word'; continue; }
    const sp = spansOf(x.en, surface);
    if (sp.length !== 1) { last = 'target-occurs-not-once'; continue; }
    if (tokensOutside(x.en, sp[0]).some(t => t.length >= 3 && (sameFamily(t, info.target) || sameFamily(t, surface)))) { last = 'answer-family-leak'; continue; }
    if (!x.zh) { last = 'no-translation'; continue; }
    const tag = ['n', 'v', 'adj', 'adv'].includes(info.group) ? classifyForm(info.tnorm, surface.toLowerCase(), info.group) : null;
    const alt = altAnswer(ix, info, surface, tag);
    if (alt) { last = 'other-plausible-answer'; continue; }
    const stem = x.en.slice(0, sp[0][0]) + '_____' + x.en.slice(sp[0][1]);
    const hint = { firstLetter: surface[0], letterCount: surface.replace(/[^A-Za-z]/g, '').length };
    const q = base(ix, info, type, rules, withVariants({
      questionId: qid(info, type, nn), questionText: stem, correctAnswer: surface, translation: x.zh,
      hint, exampleId: x.exampleId,
      explanation: `空格答案是 ${surface}，即 ${info.target}(${info.pos})「${info.gloss}」在本句的詞形。`,
      dedupeGroup: `DG-${x.exampleId}`,
      dependsOn: deps(ix, info, [[x.exampleId, 'stem']]),
    }, typedVariants(surface, hint, normEn(surface) === info.tnorm ? info.variants : [])));
    return { q };
  }
  return { skip: last };
}

/* ------------------------------ 7. 詞性辨識 ------------------------------ */
function genPos(ix, info, rules) {
  const type = 'pos-choice';
  if (!['n', 'v', 'adj', 'adv'].includes(info.group)) return { skip: 'pos-not-applicable' };
  if (info.posException) return { skip: 'official-pos-exception' };
  if (!SINGLE.test(info.target)) return { skip: 'not-single-word' };
  const gs = ix.groupsOfWord.get(info.tnorm) || new Set();
  if ((info.group === 'n' || info.group === 'adj') && gs.has('n') && gs.has('adj')) return { skip: 'noun-adjective-ambiguous' };
  let last = 'no-example';
  for (const x of info.examples) {
    const nn = Number(x.exampleId.slice(-2));
    const surface = (x.target || {}).text;
    if (!surface || !SINGLE.test(surface)) { last = 'target-not-single-word'; continue; }
    const sp = spansOf(x.en, surface);
    if (sp.length !== 1) { last = 'target-occurs-not-once'; continue; }
    const tag = classifyForm(info.tnorm, surface.toLowerCase(), info.group);
    const prev = prevToken(x.en, sp[0][0]);
    if (info.group === 'v') {
      if (!tag) { last = 'form-unknown'; continue; }
      if (tag === 'ing') { last = 'gerund-participle-ambiguous'; continue; }
      if (['ed', 'pp', 'past'].includes(tag) && (prev === null || DET_PREP.has(prev) || BE.has(prev))) { last = 'participle-ambiguous'; continue; }
      if (tag === 'base' && prev && DET_PREP.has(prev)) { last = 'context-ambiguous'; continue; }
    } else if (info.group === 'n') {
      if (tag !== 'base' && tag !== 'plural') { last = 'form-unknown'; continue; }
      if (prev && MODALS.has(prev)) { last = 'context-ambiguous'; continue; }
    } else if (tag !== 'base') { last = 'form-unknown'; continue; }
    // 分詞／形容詞、動名詞／名詞邊界：名詞或形容詞的 -ing、-ed 詞形 (如 interested、building) 不出
    if ((info.group === 'n' || info.group === 'adj') && participleOfVerb(ix, surface)) { last = 'participle-boundary'; continue; }
    if (!x.zh) { last = 'no-translation'; continue; }
    const rnd = rngFor(type + info.senseId);
    const correct = POS_OPTIONS.find(o => o.g === info.group);
    const { options, correctOptionKey } = arrange({ text: correct.text }, POS_OPTIONS.filter(o => o !== correct).map(o => ({ text: o.text })), rnd);
    const q = base(ix, info, type, rules, {
      questionId: qid(info, type, nn), questionText: x.en, highlight: { text: surface, occurrence: 1 }, options, correctAnswer: correct.text, correctOptionKey,
      translation: x.zh, exampleId: x.exampleId,
      explanation: `例句中的 ${surface} 是${GROUP_LABEL[info.group]}(${info.pos})，意思是「${info.gloss}」。`,
      dedupeGroup: `DG-${x.exampleId}`,
      dependsOn: deps(ix, info, [[x.exampleId, 'stem']]),
    });
    q._next = nextToken(x.en, sp[0][1]);
    return { q };
  }
  return { skip: last };
}

/* 名詞／形容詞詞形是否為官方詞表中某個動詞的 -ing／-ed 形式 (如 interested ← interest、building ← build；spring、bed 不算) */
export function participleOfVerb(ix, surface) {
  const w = normEn(surface);
  const m = w.match(/^(.+?)(ing|ied|ed)$/);
  if (!m) return false;
  const st = m[1];
  const cands = m[2] === 'ied' ? [st + 'y'] : [st, st + 'e'];
  if (/([b-df-hj-np-tv-z])\1$/.test(st)) cands.push(st.slice(0, -1));
  // 從嚴只會少出題；短字 (bed、seed) 不視為分詞
  return w.length >= 5 && cands.some(c => c.length >= 3 && ix.officialVerbs.has(c));
}

/* ------------------------------ 8. 英中配對 (每級固定 4 組一題) ------------------------------ */
function matchOk(ix, a, b) {
  return a.entryId !== b.entryId && a.tnorm !== b.tnorm && !sameFamily(a.target, b.target)
    && !(a.groupId && a.groupId === b.groupId)
    && !zhOverlap(a.gloss, b.gloss)
    && !sigOverlap(glossSig(a.gloss), b.knownSig) && !sigOverlap(glossSig(b.gloss), a.knownSig)
    && !a.nearWords.has(b.tnorm) && !b.nearWords.has(a.tnorm);
}
function genMatching(ix, level, rules, gate = () => null) {
  const skips = [];
  const elig = [];
  ix.infos.filter(x => x.level === level).forEach(x => {
    const g = gate(x, 'matching');
    if (g) skips.push([x, g.reason, g.note]);
    else if (x.rare) skips.push([x, 'rare-sense-needs-context']);
    else if (!x.clean) skips.push([x, 'gloss-not-clean']);
    else if (!SINGLE.test(x.target)) skips.push([x, 'not-single-word']);
    else if (x.polyForm) skips.push([x, 'polysemous-form-no-context']);
    else elig.push(x);
  });
  const rnd = rngFor('matching:L' + level);
  const order = shuffle(elig.slice().sort((a, b) => a.senseId.localeCompare(b.senseId)), rnd);
  const used = new Set();
  const qs = [];
  for (const a of order) {
    if (used.has(a.senseId)) continue;
    const set = [a];
    for (const b of order) {
      if (set.length >= 4) break;
      if (used.has(b.senseId) || set.includes(b)) continue;
      if (set.every(c => matchOk(ix, c, b))) set.push(b);
    }
    if (set.length < 4) { skips.push([a, 'no-compatible-set']); continue; }
    set.forEach(c => used.add(c.senseId));
    const pairs = set.map(c => ({ entryId: c.entryId, formId: c.formId, senseId: c.senseId, en: c.target, zh: c.gloss }));
    const key = pairs.map(p => `${p.en}=${p.zh}`).join(' / ');
    const q = base(ix, a, 'matching', rules, {
      questionText: '配對英文字詞與中文字義', correctAnswer: key, pairs,
      explanation: set.map(c => `${c.target}(${c.pos})：${c.gloss}`).join(' / '),
      dedupeGroup: `DG-${a.senseId}-MATCH`,
      dependsOn: deps(ix, a, set.slice(1).flatMap(c => [[c.senseId, 'pair'], [c.formId, 'pair'], [c.entryId, 'pair']])),
    });
    qs.push(q);
  }
  // 已在其他組使用的字義不另外記錄略過
  return { qs, skips: skips.filter(([x]) => !used.has(x.senseId)) };
}

/* ------------------------------ Phase 5.1a 資格閘門 (G0-1、G0-7) ------------------------------ */
/* content/quiz-rules.json eligibilityPolicy：assessmentHold、rareSense 皆為 "exclude" (預設；缺少設定時從嚴) */
export const RARE_EXCLUDED_TYPES = ['word-choice', 'spelling', 'cloze-typing', 'listen-spell', 'pos-choice'];
export function loadEligibility(contentDir, rulesDoc) {
  const pol = (rulesDoc && rulesDoc.eligibilityPolicy) || {};
  const hp = join(contentDir, 'review', 'assessment_holds_index.json');
  const held = new Map();
  if (existsSync(hp)) for (const h of loadJSON(hp).senses || []) if ((h.status || 'held') === 'held') held.set(h.senseId, h);
  const holdOn = (pol.assessmentHold || 'exclude') === 'exclude';
  const rareOn = (pol.rareSense || 'exclude') === 'exclude';
  const rareTypes = new Set(pol.rareSenseExcludedTypes || RARE_EXCLUDED_TYPES);
  // 回傳 null＝可以出題；否則 { reason, note } (略過紀錄保留原因)
  const gate = (info, type) => {
    if (holdOn && held.has(info.senseId)) return { reason: 'assessment-hold', note: held.get(info.senseId).reasonZh || '' };
    if (rareOn && info.rare && rareTypes.has(type)) return { reason: 'rare-sense-excluded-h1', note: '熟字僻義第一階段不開放 Derived 題 (Howard H-1)，由 Authored 熟字僻義題測驗' };
    return null;
  };
  return { held, holdOn, rareOn, rareTypes, gate };
}

/* ------------------------------ 主程式 ------------------------------ */
export function generate(contentDir) {
  const rulesDoc = loadJSON(join(contentDir, 'quiz-rules.json'));
  const rules = Object.fromEntries((rulesDoc.rules || []).map(r => [r.ruleId, r.version]));
  const ix = loadApproved(contentDir);
  const elig = loadEligibility(contentDir, rulesDoc);
  ix.heldSenses = elig.holdOn ? elig.held : null;     // G0-1：誘答池也排除暫不出題字義
  ix.poolCache = new Map();
  // 審查暫緩 (content/derived-holds.json)：只能「少出題」，列出的候選題不產生；移除暫緩須 Howard 確認
  const holdsPath = join(contentDir, 'derived-holds.json');
  const holds = new Map(existsSync(holdsPath) ? (loadJSON(holdsPath).holds || []).map(h => [h.questionId, h]) : []);
  // Howard 逐題核定的可接受答案變體 (content/derived-answer-variants.json)
  const varPath = join(contentDir, 'derived-answer-variants.json');
  const answerVars = new Map();
  if (existsSync(varPath)) for (const v of loadJSON(varPath).variants || []) {
    if (!APPROVERS.has(v.decidedBy)) throw new Error(`答案變體 ${v.questionId} 不是 Howard 核定`);
    answerVars.set(v.questionId, (answerVars.get(v.questionId) || []).concat(v));
  }
  const applyVariants = q => {
    for (const v of answerVars.get(q.questionId) || []) {
      const h = q.hint || {};
      if (h.firstLetter && !v.text.toLowerCase().startsWith(h.firstLetter.toLowerCase())) throw new Error(`答案變體 ${v.text} 與 ${q.questionId} 首字母提示不符`);
      if (h.letterCount && v.text.replace(/[^A-Za-z]/g, '').length !== h.letterCount) throw new Error(`答案變體 ${v.text} 與 ${q.questionId} 字母數提示不符`);
      if (!q.acceptedAnswers.includes(v.text)) q.acceptedAnswers.push(v.text);
      // Howard 逐題核定優先：同一變體已由規則列出時以 Howard 的決定取代
      const list = (q.answerVariants || []).filter(x => normEn(x.text) !== normEn(v.text));
      q.answerVariants = list.concat({ text: v.text, variety: v.variety, accepted: true, reasonZh: v.reasonZh });
    }
  };
  const byLevel = {};
  const review = [];      // 候選題審查資料
  const skipped = [];     // 略過紀錄
  const poolStats = [];
  const levels = [...new Set(ix.infos.map(x => x.level))].sort();
  const createdAt = ix.infos.reduce((m, x) => { const t = x.s.review.approvedAt; return t > m ? t : m; }, '1970-01-01T00:00:00+08:00');
  for (const n of levels) {
    byLevel[n] = Object.fromEntries(DERIVED.map(t => [t, []]));
    for (const info of ix.infos.filter(x => x.level === n)) {
      const runs = [
        ['meaning-choice', () => genMeaning(ix, info, rules, false)],
        ['word-choice', () => genWordChoice(ix, info, rules)],
        ['spelling', () => genSpelling(ix, info, rules, false)],
        ['cloze-typing', () => genClozeTyping(ix, info, rules)],
        ['listening', () => genMeaning(ix, info, rules, true)],
        ['listen-spell', () => genSpelling(ix, info, rules, true)],
        ['pos-choice', () => genPos(ix, info, rules)],
      ];
      for (const [t, fn] of runs) {
        const g = elig.gate(info, t);
        if (g) { skipped.push({ level: n, type: t, senseId: info.senseId, target: info.target, gloss: info.gloss, pos: info.pos, reason: g.reason, note: g.note }); continue; }
        const r = fn();
        if (r.pool) poolStats.push({ level: n, type: t, senseId: info.senseId, target: info.target, eligible: r.pool.length, excluded: r.excl,
          ...(KEEP_POOLS ? { eligibleWords: r.pool.map(c => `${c.target}:${c.senseId.slice(8)}`) } : {}) });
        if (!KEEP_POOLS && r.pool) r.pool = { length: r.pool.length };   // 大型字庫：不保留每題的完整誘答池
        if (r.q && holds.has(r.q.questionId)) {
          skipped.push({ level: n, type: t, senseId: info.senseId, target: info.target, gloss: info.gloss, pos: info.pos, reason: 'review-hold', note: holds.get(r.q.questionId).reasonZh || '' });
          continue;
        }
        if (r.q) {
          applyVariants(r.q);
          const extra = { next: r.q._next }; delete r.q._next;
          byLevel[n][t].push(r.q);
          review.push(reviewRow(r.q, info, r, extra));
        } else skipped.push({ level: n, type: t, senseId: info.senseId, target: info.target, gloss: info.gloss, pos: info.pos, reason: r.skip, note: r.note || '' });
      }
    }
    const m = genMatching(ix, n, rules, elig.gate);
    m.qs = m.qs.filter(q => {
      if (!holds.has(q.questionId)) return true;
      skipped.push({ level: n, type: 'matching', senseId: q.senseId, target: q.pairs[0].en, gloss: q.pairs[0].zh, pos: '', reason: 'review-hold', note: holds.get(q.questionId).reasonZh || '' });
      return false;
    });
    byLevel[n].matching = m.qs;
    m.qs.forEach(q => review.push(reviewRow(q, ix.infos.find(x => x.senseId === q.senseId), {}, {})));
    m.skips.forEach(([x, reason, note]) => skipped.push({ level: n, type: 'matching', senseId: x.senseId, target: x.target, gloss: x.gloss, pos: x.pos, reason, note: note || '' }));
  }
  // Phase 4：已逐題授權的題目 (content/derived-pinned.json，由 authorize_rules.py 產生) 沿用授權時的內容，
  // 不因新增教材使誘答池或配對分組改變而重新組題；條件：雜湊與授權紀錄相同，且 dependsOn 修訂號全部仍是目前已核准教材的版本。
  const pinPath = join(contentDir, 'derived-pinned.json');
  const authSha = new Map();
  for (const a of rulesDoc.authorized || []) for (const x of a.questions || []) authSha.set(x.questionId, x.sha256);
  const pins = existsSync(pinPath) ? (loadJSON(pinPath).questions || []) : [];
  const pinnedIds = new Set();
  for (const q of pins) {
    if (authSha.get(q.questionId) !== pyHash(q) || holds.has(q.questionId) || rules[q.ruleId] !== q.ruleVersion) continue;
    // G0-1：已授權題目若涉及正式暫不出題字義 (含配對 4 組)，不保留 (之後由 build_data 一併排除)
    if (elig.holdOn && [q.senseId, ...(q.pairs || []).map(p => p.senseId)].some(sid => elig.held.has(sid))) continue;
    if (!(q.dependsOn || []).every(d => ix.revs.has(d.id) && ix.revs.get(d.id) === d.revision)) continue;
    const list = (byLevel[q.officialLevel] || {})[q.questionType];
    if (!list) continue;
    const at = list.findIndex(x => x.questionId === q.questionId);
    if (at >= 0) list[at] = q; else list.push(q);
    pinnedIds.add(q.questionId);
  }
  // 每個字義最多一組配對：與固定配對題共用字義的其他配對候選題不產生
  for (const n of levels) {
    const list = byLevel[n].matching || [];
    const used = new Set(list.filter(q => pinnedIds.has(q.questionId)).flatMap(q => q.pairs.map(x => x.senseId)));
    byLevel[n].matching = list.filter(q => pinnedIds.has(q.questionId) || !q.pairs.some(x => used.has(x.senseId)));
  }
  const kept = new Set(levels.flatMap(n => DERIVED.flatMap(t => (byLevel[n][t] || []).map(q => q.questionId))));
  for (let i = review.length - 1; i >= 0; i--) if (!kept.has(review[i].questionId)) review.splice(i, 1);
  for (const r of review) if (pinnedIds.has(r.questionId)) r.pinned = 'Y';
  const files = {};
  for (const n of levels) {
    for (const t of DERIVED) {
      const all = byLevel[n][t];
      if (!all.length) continue;
      for (let k = 0; k * MAX_PER_FILE < all.length; k++) {
      const qs = all.slice(k * MAX_PER_FILE, (k + 1) * MAX_PER_FILE);
      const bid = `QB-L${n}-${batchNo(t, k)}`;
      const contentBatchIds = [...new Set([n - 1, n, n + 1].flatMap(l => [...(ix.batchOfLevel[l] || [])]))].sort();
      files[`L${n}/${bid}.json`] = JSON.stringify({
        format: 'vocab6000-lab/question-bank', formatVersion: 1, schemaVersion: '1.0.1', batchId: bid, datasetId: 'ceec108-vocabulary6000',
        contentBatchIds, level: n, createdBy: `tools/build_derived.mjs ${ENGINE_VERSION}`, createdAt,
        notes: [`Derived 候選題：${t} (${RULE_OF[t]} ${rules[RULE_OF[t]]})。只由已核准教材組成；需 Howard 授權此規則及級別後才會出現在學生題庫。此檔由工具產生，請勿手動修改。`],
        questions: qs,
      }, null, 1) + '\n';
      }
    }
  }
  return { files, review, skipped, poolStats, ix, levels, elig };
}

/* 與 Python tools/v6klib.py question_hash 相同：json.dumps(q, ensure_ascii=False, sort_keys=True) 的 SHA-256 */
function pyJSON(v) {
  if (Array.isArray(v)) return '[' + v.map(pyJSON).join(', ') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ': ' + pyJSON(v[k])).join(', ') + '}';
  return JSON.stringify(v);
}
function pyHash(q) { return createHash('sha256').update(pyJSON(q), 'utf8').digest('hex'); }

function reviewRow(q, info, r, extra) {
  const opts = (q.options || []).map(o => `${o.key}. ${o.text}${o.text === q.correctAnswer ? ' ✓' : ''}${o.senseId && o.senseId !== q.senseId ? ` [${o.senseId}]` : ''}`).join(' | ');
  return {
    level: q.officialLevel, type: q.questionType, questionId: q.questionId, senseId: q.senseId, word: info ? info.target : '', pos: q.partOfSpeech || '',
    meaningZh: info ? info.gloss : '', rare: info && info.rare ? 'Y' : '', questionText: q.questionText, highlight: q.highlight ? q.highlight.text : '',
    options: opts, correctAnswer: q.correctAnswer, hint: q.hint ? `${q.hint.firstLetter}… (${q.hint.letterCount})${q.hint.disambiguationZh ? ' ' + q.hint.disambiguationZh : ''}` : '',
    translation: q.translation || '', pairs: q.pairs ? q.pairs.map(p => `${p.en}＝${p.zh} [${p.senseId}]`).join(' | ') : '',
    eligibleDistractors: r.pool ? r.pool.length : '', nextToken: extra.next || '', ruleId: q.ruleId, ruleVersion: q.ruleVersion, decision: '', noteZh: '',
  };
}

function csv(rows, cols) {
  const esc = v => { const s = v === undefined || v === null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [cols.join(',')].concat(rows.map(r => cols.map(c => esc(r[c])).join(','))).join('\n') + '\n';
}

/* 大型 JSON 串流輸出：head 的欄位照常輸出，arrays 的每個陣列逐筆 JSON.stringify 後寫入 (不在記憶體組成整份字串) */
export function writeJSONStream(path, head, arrays) {
  const fd = openSync(path, 'w');
  try {
    const keys = Object.keys(head);
    writeSync(fd, '{\n');
    keys.forEach(k => writeSync(fd, ` ${JSON.stringify(k)}: ${JSON.stringify(head[k])},\n`));
    const names = Object.keys(arrays);
    names.forEach((name, ni) => {
      writeSync(fd, ` ${JSON.stringify(name)}: [`);
      const arr = arrays[name] || [];
      let buf = '';
      arr.forEach((item, i) => {
        buf += (i ? ',\n  ' : '\n  ') + JSON.stringify(item);
        if (buf.length > 1 << 20) { writeSync(fd, buf); buf = ''; }
      });
      writeSync(fd, buf + (arr.length ? '\n ' : '') + ']' + (ni < names.length - 1 ? ',' : '') + '\n');
    });
    writeSync(fd, '}\n');
  } finally { closeSync(fd); }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  keepPools(!!args.report);
  const g = generate(CONTENT);
  if (args.check) {
    const bad = [];
    for (const [rel, body] of Object.entries(g.files)) {
      const p = join(OUT, rel);
      if (!existsSync(p) || readFileSync(p, 'utf8') !== body) bad.push(rel);
    }
    const extra = [];
    if (existsSync(OUT)) for (const lv of readdirSync(OUT)) for (const f of readdirSync(join(OUT, lv))) if (!g.files[`${lv}/${f}`]) extra.push(`${lv}/${f}`);
    if (bad.length || extra.length) { console.log('✗ content/derived 與目前已核准教材不一致：', bad.slice(0, 10), extra.slice(0, 10)); process.exit(1); }
    console.log(`✓ content/derived 與已核准教材一致 (${Object.keys(g.files).length} 個檔案、${g.review.length} 題)`);
  } else {
    if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
    for (const [rel, body] of Object.entries(g.files)) { mkdirSync(dirname(join(OUT, rel)), { recursive: true }); writeFileSync(join(OUT, rel), body); }
    const byType = {};
    g.review.forEach(r => { byType[r.type] = (byType[r.type] || 0) + 1; });
    console.log(`已產生 Derived 候選題 ${g.review.length} 題 → ${relative(ROOT, OUT) || OUT}`, JSON.stringify(byType));
  }
  if (args.skipped && args.skipped !== true) {
    const sp = resolve(args.skipped); mkdirSync(dirname(sp), { recursive: true });
    writeFileSync(sp, JSON.stringify({ format: 'vocab6000-lab/derived-skipped', engineVersion: ENGINE_VERSION, skipped: g.skipped }) + '\n');
    console.log(`略過紀錄 ${g.skipped.length} 筆 → ${sp}`);
  }
  if (args.report && args.report !== true) {
    const dir = resolve(args.report); mkdirSync(dir, { recursive: true });
    const cols = ['level', 'type', 'questionId', 'senseId', 'word', 'pos', 'meaningZh', 'rare', 'questionText', 'highlight', 'options', 'correctAnswer', 'hint', 'translation', 'pairs', 'eligibleDistractors', 'nextToken', 'ruleId', 'ruleVersion', 'decision', 'noteZh'];
    writeFileSync(join(dir, 'derived-candidates.csv'), csv(g.review, cols));
    writeFileSync(join(dir, 'derived-skipped.csv'), csv(g.skipped, ['level', 'type', 'senseId', 'target', 'pos', 'gloss', 'reason', 'note']));
    // G0-6：完整規模的審查資料超過 JavaScript 字串上限 (RangeError: Invalid string length)，改為逐筆串流寫入 (仍是單一合法 JSON)
    writeJSONStream(join(dir, 'derived-candidates.json'), { engineVersion: ENGINE_VERSION }, { candidates: g.review, skipped: g.skipped, distractorPools: g.poolStats });
    console.log(`審查資料 → ${dir}`);
  }
}
