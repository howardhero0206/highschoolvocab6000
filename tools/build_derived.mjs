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
     content/derived-holds.json 列出的候選題 (審查暫緩) 不產生；decision: permanent-exclusion 為 Howard 決定永久不出 (略過原因 howard-excluded)，
     decision: phase-hold 為 Howard 同意現階段暫不開放 (略過原因 howard-phase-hold，保留固定 ID 及重新審查資格)。
   - 1.2.0 (Phase 5.1a，G0)：
     G0-1 正式暫不出題字義 (content/review/assessment_holds_index.json) 不產生任何題型的候選題；配對題 4 組字義都不可是暫不出題字義；
          英翻中、中翻英、聽音辨義的誘答池也排除暫不出題字義 (不出現在選項及解析中)。
     G0-2 輸入題 (拼字、聽音拼字、例句填空) 的 answerVariants 逐一列出教材拼法變體及英美拼法對照表的變體，依首字母及字母數提示判定：
          首字母、字母數都相同 → 接受 (同時列入 acceptedAnswers；Howard H-3：不得只因字母數拒絕字母數相同的合理變體)；不同 → 不接受並說明原因。
     G0-7 熟字僻義 (rareSenseStatus=confirmed) 第一階段不產生中翻英、拼字、例句填空、聽音拼字、詞性辨識候選題 (Howard H-1；英翻中、聽音辨義、配對原本已排除)。
     英翻中、聽音辨義解析改為逐一說明每個誘答選項的字義 (不再寫「依序」，選項在測驗中會重新排列)。
     以上資格規則記錄在 content/quiz-rules.json eligibilityPolicy；排除的字義保留在教材及略過紀錄 (含原因)，不刪除任何教材或 Authored 題目。
   - 1.3.0 (Phase 5.1b，D1 Pilot 最終審查 76 筆非 pass 問題的共同規則修正；配對規則 R-matching 不改版)：
     SP-AMB／CT-ALT 答案唯一性反查擴大到「已知字義表」：教材已核准字義＋教材同義字／反義字／易混淆字的中文＋
          content/derived-competitors.json (審查指出的教材外競爭字，只用於排除)；詞性須相容。競爭字永遠不列入可接受答案或拼法變體。
          (中文詞尾相同的教材近義字誤判率高，不自動排除，改由審查包風險旗標 near-synonym-hint 標示供抽審。)
     WC-ALT 中翻英誘答若在已知字義表中有與題幹重疊的字義 (brush＝塗抹) 則排除；英翻中同理排除正解的已知字義。
     WC-DIST 中翻英三個誘答彼此中文不重疊、不是彼此的同義字 (annual／yearly 不同時出現)。
     VALENCY 動詞題 (英翻中、中翻英、聽音辨義) 至少 2 個誘答與正解及物性相容 (vt./vi.；v. 依 grammar.transitivity)，做不到不出題。
     MC-DIST 例句語境英翻中 (名詞) 優先選同語意類別 (js/quiz/lang.js semClassesOf) 的誘答，避免三個誘答都能靠句子刪去。
     PHRASE 片語依存字義 (固定用法、成對連接詞、介系詞依存不及物動詞)：中翻英、拼字、聽音拼字附「搭配／固定片語：___ …」提示
          (只遮住要填的字)；英翻中改以例句語境並標示完整片語；聽音辨義不出；詞性辨識、例句填空解析註明片語。
     LS-HETERONYM 常見同形異音字 (affect 等) 沒有實機語音驗收紀錄 (content/derived-tts-evidence.json) 前，聽音辨義、聽音拼字不出。
   - 1.4.0 (Phase 5.1 D2 FINAL 52 筆非 pass 的共同規則修正；只改 R-word-choice、R-spelling → 1.3.0，其他規則不改版)：
     CUE-CONSTRUCTION／SP-CUE-PRECISION 中翻英、拼字的構式依存字義附已核准搭配提示 (d2Cue：PHRASE 規則、content/derived-cue-register.json、
          中文字義的用法標示)；沒有可用搭配不出題。
     SENSE-FORM-GATE 中文字義混合單數及複數詞形 (grocery／groceries、tropic／the tropics) 時中翻英、拼字不出題 (待教材審定，不改教材)。
     WC-NUM-FUNCTION／WC-NUMBER／WC-FUNCTION 中翻英誘答須與正解同功能類別 (數詞、序數、倍數、限定詞、複數詞形)，不足不出題；一般正解不用這些功能字當誘答。
     WC-DIST 三個誘答彼此也不可在已知字義表 (matchMode close) 中重疊。
     SP-AMB／WC-SEMANTIC-OVERLAP 新增的共同競爭字在 content/derived-competitors.json (只用於排除)。
     SP-VARIANT-EXPLANATION 拼字解析同步列出拼法變體的接受或不接受理由；中翻英、拼字解析的片語說明改稱「題幹提示的…」。
     pinnedVersions：規則改版後，已逐題授權並固定 (derived-pinned.json) 的舊版本題目維持授權時的內容及雜湊，不重新組題 (--pinned-audit 輸出新規則對固定題的稽核)。
   - 1.6.0 (Phase 5.1 D2 Remediation B，Howard 2026-12-16 18:46 (台北) 核准 D-01～D-19 正式實作；只改 R-word-choice、R-spelling → 1.5.0，其他規則不改版)：
     B1V2 逐義項語法數 (numClassOf)：P＝教材 countability plural-only (含無 s 的 cattle、police)，M＝以 s 結尾的混合語法數 (headquarters、statistics S002、ethics S002)；
          一般正解不用 P／M 誘答；M 正解只配非 P 名詞，教材詞形為複數者優先以 s 結尾的非 P 誘答 (MFIX)；非 s 結尾的 P 正解誘答混用 P 與非 P 時改為全 P 或全非 P (PMIXN)；
          教材 plural-only 欄位待審的字義列在 content/derived-number-review.json (不當 P 依據，不改教材)。
     B2U2 計量單位為對稱類別 (含 cent、dollar、yard、pint)；B2V2 逐義項文法術語：純文法／語音術語正解只配同類 (語音、文法各自優先)，一般正解不用純文法術語，混合義項當一般名詞。
     B3P 軟類別：一般正解不用答語、時間標記、分配副詞、數值性質、順序指涉定語當誘答；軟類別正解優先同類；what／which 等疑問限定詞為限定詞 (PR10)；
          little 這類另有尺寸義項的限定詞當一般形容詞 (B3D)。
     SELONLY 競爭字 selectionOnly：只在中翻英選取誘答時比對 (單向，不進已知字義表)；構式提示登錄新增 priority、meaningFocus、showColZh (只作用於登錄的字義及題型)。
     STEM-OVERRIDE (Phase 5.1 D4 PART04，Howard 2026-12-18 21:52 (台北) 指示，規則不改版)：content/derived-stem-overrides.json 逐題 (questionId) 替換
          例句填空、詞性辨識的題幹句子及翻譯 (教材例句不變)；baseEn 須等於目前教材例句，改寫句仍走全部組題檢查，登錄未被使用即停止建置。
   ========================================================================== */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { zhOverlap, glossSig, unionSig, sigOverlap, isCleanGloss, normEn, sameFamily, homophones, homophonesOf, isKnownHeteronym, semClassesOf, ZH_STOP } from '../js/quiz/lang.js';
import { classifyForm, inflect } from '../js/quiz/inflect.js';
import { rngFor, shuffle, lengthOutlier } from '../js/quiz/generate.js';
import { spellingVariants, variantVariety } from '../js/quiz/answer.js';
import { openSync, writeSync, closeSync } from 'node:fs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? a.concat([[x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]]) : a), []));
const CONTENT = resolve(args.content || join(ROOT, 'content'));
const OUT = resolve(args.out || join(CONTENT, 'derived'));
const APPROVERS = new Set(['Howard Chang']);
// 教材外競爭字可指定不套用的題型 (derived-competitors.json notFor)：只允許聽音拼字 (有實際發音可區分拼法不同的競爭字)
const COMPETITOR_NOT_FOR = new Set(['listen-spell']);
/* Remediation A D-20 (Howard 2026-12-16 核准；D4 另案隔離)：競爭字對例句填空 (D4) 的作用可暫緩到 D4 獨立審查 (deferredFor)，
   必須引用 D4 後續稽核紀錄 (deferralRef；狀態 pending-D4-review 且列出該競爭字)，期間相關 D4 題目由 tools/authorize_rules.py 阻擋授權 (不是永久豁免) */
const COMPETITOR_DEFERRABLE = new Set(['cloze-typing']);
export const D4_FOLLOWUP_REF = 'content/review/phase5-1-d2/D4_COMPETITOR_FOLLOWUP.json';
export const ENGINE_VERSION = '1.6.0';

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

/* derived-competitors.json 單筆欄位檢查 (不合規即停止建置)；follow 為 D4 獨立審查紀錄 (deferredFor 用) */
export function validateCompetitor(c, follow) {
  const nf = c.notFor || null;
  const df = c.deferredFor || null;
  if (df) {
    if (!Array.isArray(df) || !df.length || df.some(t => !COMPETITOR_DEFERRABLE.has(t))) throw new Error(`derived-competitors.json ${c.word}：deferredFor 只能是 ${[...COMPETITOR_DEFERRABLE].join('、')}`);
    if (c.deferralRef !== D4_FOLLOWUP_REF || !follow) throw new Error(`derived-competitors.json ${c.word}：deferredFor 必須引用 ${D4_FOLLOWUP_REF} (D4 獨立審查紀錄)`);
    if (follow.status !== 'pending-D4-review') throw new Error(`derived-competitors.json ${c.word}：D4 獨立審查紀錄已不是 pending-D4-review，請移除 deferredFor 並重新產生 (競爭字恢復作用於 D4)`);
    if (!(follow.competitors || []).some(x => x.word === c.word && x.meaningZh === c.meaningZh)) throw new Error(`derived-competitors.json ${c.word}：D4 獨立審查紀錄沒有列出此競爭字`);
  } else if (c.deferralRef !== undefined) throw new Error(`derived-competitors.json ${c.word}：deferralRef 只能搭配 deferredFor`);
  if (nf && (!Array.isArray(nf) || !nf.length || nf.some(t => !COMPETITOR_NOT_FOR.has(t)))) throw new Error(`derived-competitors.json ${c.word}：notFor 只能是 ${[...COMPETITOR_NOT_FOR].join('、')}`);
  if (c.matchMode !== undefined && c.matchMode !== 'close') throw new Error(`derived-competitors.json ${c.word}：matchMode 只能是 close`);
  if (c.exclusion !== undefined && (c.exclusion !== 'selection' || c.matchMode !== 'close')) throw new Error(`derived-competitors.json ${c.word}：exclusion 只能是 selection，且須搭配 matchMode close`);
  // 1.6.0 (Remediation B D-05)：selectionOnly 只能是 true，須搭配 exclusion selection、matchMode close，不可同時指定 notFor／deferredFor (本來就只作用於中翻英選取)
  if (c.selectionOnly !== undefined) {
    if (c.selectionOnly !== true) throw new Error(`derived-competitors.json ${c.word}：selectionOnly 只能是 true`);
    if (c.exclusion !== 'selection' || c.matchMode !== 'close') throw new Error(`derived-competitors.json ${c.word}：selectionOnly 須搭配 exclusion selection、matchMode close`);
    if (nf || df) throw new Error(`derived-competitors.json ${c.word}：selectionOnly 不可再指定 notFor／deferredFor`);
  }
}

/*
  1.6.0 (Remediation B D-01／D-16)：content/derived-number-review.json 列出教材 countability=plural-only 欄位待另案審查的字義
  (gum S002「牙齦」、allowance S003「體諒；考量(固定片語)」)：逐義項語法數 (numClassOf) 不以該欄位判為 P (只當審查例外，不改教材)。
  每筆須對應唯一已核准名詞字義，且教材欄位仍為 plural-only (教材修訂後即停止建置，須重新審查此登錄)。
*/
export function loadNumberReview(contentDir, infos) {
  const p = join(contentDir, 'derived-number-review.json');
  const out = new Set();
  if (!existsSync(p)) return out;
  for (const r of loadJSON(p).entries || []) {
    const x = infos.find(i => i.senseId === r.senseId);
    if (!x || x.group !== 'n') throw new Error(`derived-number-review.json ${r.senseId}：不是已核准名詞字義`);
    if (r.word !== x.target || r.meaningZh !== x.gloss) throw new Error(`derived-number-review.json ${r.senseId}：詞形或中文字義與教材不符 (教材已修訂？須重新審查此登錄)`);
    if (countOf(x) !== 'plural-only') throw new Error(`derived-number-review.json ${r.senseId}：教材 countability 已不是 plural-only，請移除此登錄並重新審查`);
    if (!r.reasonZh || !APPROVERS.has(r.decidedBy) || !r.decidedAt) throw new Error(`derived-number-review.json ${r.senseId}：需要 reasonZh 及 Howard 核定 (decidedBy、decidedAt)`);
    out.add(x.senseId);
  }
  for (const x of infos) x.numberReview = out.has(x.senseId);
  return out;
}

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
          trans: transitivityOf(s.pos, s.grammar || {}),           // 1.3.0 VALENCY
          phrase: phraseBinding(s, target),                         // 1.3.0 PHRASE
          sem: groupOf(s.pos) === 'n' ? semClassesOf(s.meaningZh) : new Set(),   // 1.3.0 MC-DIST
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
  /*
    1.3.0 已知字義表 (SP-AMB／CT-ALT／WC-ALT)：英文字 → [{ zh, group }]，來源：
    (a) 已核准教材的同義字 (中文是該英文字的意思；詞性群同所在字義)、詞條易混淆字 (有中文時)；
        反義字不列入 (反義字的中文常與正解只差否定字，例：明顯的／不明顯的，會造成誤判)；
    (b) content/derived-competitors.json：審查指出的教材外競爭字或教材未列的字義 (只用於排除，不是教材、不是可接受答案)。
    教材本身的已核准字義另由 glossesOf 處理。
  */
  const ext = new Map();
  const addExt = (w, zh, group, src, opt = {}) => {
    const k = normEn(w);
    if (!k || !zh || !SINGLE.test(k)) return;
    const list = ext.get(k) || [];
    if (!list.some(x => x.zh === zh && x.group === group)) list.push({ zh, group, src, ...opt });
    ext.set(k, list);
  };
  for (const x of infos) {
    for (const w of x.s.synonyms || []) addExt(w.word, w.meaningZh, x.group, 'material-synonyms');
  }
  const seenEntry = new Set();
  for (const x of infos) {
    if (seenEntry.has(x.entryId)) continue;
    seenEntry.add(x.entryId);
    for (const w of x.e.confusables || []) addExt(w.word, w.meaningZh, null, 'material-confusable');
  }
  const compPath = join(contentDir, 'derived-competitors.json');
  const competitors = existsSync(compPath) ? (loadJSON(compPath).competitors || []) : [];
  /*
    5.1b Final (derived-competitors.json 選填欄位，只影響有填的項目；既有項目維持原判斷)：
    notFor：只能是 listen-spell (聽音拼字有實際發音可區分拼法不同的競爭字；其他題型一律套用)；
    matchMode: "close"：中翻英／英翻中／聽音辨義的誘答第二正解判斷只用「意思相近」(extClose：某個義項相同或只差 1 個非否定字)，
      不用實義字重疊 (實義字重疊會連帶排除大量無關題目的誘答候選、改變已審查題目的亂數序列)。拼字、例句填空本來就用 extClose。
  */
  const followPath = join(contentDir, 'review', 'phase5-1-d2', 'D4_COMPETITOR_FOLLOWUP.json');
  const follow = existsSync(followPath) ? loadJSON(followPath) : null;
  const SELWC = new Map();   // 1.6.0 selectionOnly：英文字 → [{ zh, group }]
  for (const c of competitors) {
    const nf = c.notFor || null;
    const df = c.deferredFor || null;
    validateCompetitor(c, follow);
    // Remediation B SELONLY (1.6.0)：selectionOnly 競爭字義只在中翻英選取誘答時比對 (候選誘答本身的選取專用字義與題幹中文相近時略過)，
    // 不加入已知字義表 (拼字、例句填空、英翻中、聽音辨義、聽音拼字不受影響)
    if (c.selectionOnly) {
      const k = normEn(c.word);
      if (!SELWC.has(k)) SELWC.set(k, []);
      SELWC.get(k).push({ zh: c.meaningZh, group: groupOf(c.pos) });
      continue;
    }
    const opt = {};
    if (nf) opt.notFor = nf;
    if (c.matchMode) opt.matchMode = c.matchMode;
    if (c.exclusion) opt.exclusion = c.exclusion;
    if (df) opt.deferredFor = df;
    addExt(c.word, c.meaningZh, groupOf(c.pos), 'review-competitor', opt);
  }
  // 官方詞表中詞性含動詞的字 (只用於詞性辨識的分詞邊界判斷)
  const officialVerbs = new Set();
  const odir = join(contentDir, 'official');
  if (existsSync(odir)) for (const f of readdirSync(odir).filter(x => x.endsWith('.json'))) {
    for (const e of loadJSON(join(odir, f)).entries || []) {
      if (officialTokens(e.officialPos).some(t => ['v', 'vt', 'vi'].includes(t))) (e.searchForms || []).forEach(w => officialVerbs.add(normEn(w)));
    }
  }
  const ix = { infos, glossesOf, ipaWords, groupsOfWord, groupKeysOfWord, revs, batchOfLevel, officialVerbs, ext, competitors };
  ix.cueRegister = loadCueRegister(contentDir, infos);     // 1.4.0 CUE-CONSTRUCTION／SP-CUE-PRECISION
  ix.numberReview = loadNumberReview(contentDir, infos);   // 1.6.0 B1V2 語法數審查例外
  ix.stemOverrides = loadStemOverrides(contentDir, infos); // STEM-OVERRIDE (D4 PART04)
  buildScaleIndexes(ix);
  ix.extBySpell = new Map();
  for (const w of ext.keys()) pushTo(ix.extBySpell, letterKey(w), w);
  ix.extByFirst = new Map();
  for (const w of ext.keys()) pushTo(ix.extByFirst, w[0], w);
  infos.forEach(x => {
    // 正解「已知字義」集合：同拼字的所有已核准字義＋本字義的同義字及詞條易混淆字的中文 (含這些字在教材中的已核准字義)
    const list = (glossesOf.get(x.tnorm) || []).slice();
    x.syn.concat(x.conf).forEach(w => { if (w.zh) list.push(w.zh); (glossesOf.get(w.word) || []).forEach(g => list.push(g)); });
    x.knownSig = unionSig(list);
    // 1.3.0：另含已知字義表中這個字及其同義字、易混淆字的字義 (英翻中、中翻英、聽音辨義使用；配對 1.1.0 仍用 knownSig，不改版)
    const extList = list.slice();
    x.closeExt = [];   // matchMode close 的已知字義 (只以 extClose 比對)
    x.selWC = (SELWC.get(x.tnorm) || []).filter(m => !m.group || m.group === x.group).map(m => m.zh);   // 1.6.0 selectionOnly (只限本字、詞性群相同)
    x.selExt = [];     // 1.4.0 exclusion selection：選取誘答時才比對 (候選池及亂數序列不變)，且只比對詞性群相同的競爭字義
    [x.tnorm, ...x.syn.map(w => w.word), ...x.conf.map(w => w.word)].forEach(w => (ext.get(w) || []).forEach(m => {
      if (m.exclusion === 'selection') { if (w === x.tnorm && (!m.group || m.group === x.group)) x.selExt.push(m.zh); }
      else (m.matchMode === 'close' ? x.closeExt : extList).push(m.zh);
    }));
    x.knownSigExt = unionSig(extList);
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

/*
  1.3.0 (SP-AMB 研究結果)：「意思相近」的延伸判斷：meaningClose，或 (動詞、形容詞) 兩個雙字義項的詞尾相同且詞尾是核心語意
  (例：破裂／爆裂、堅稱／聲稱)。名詞不用詞尾判斷 (裙子／鞋子、盒子／袋子是同類而非同義)；
  趨向、結果補語及常見詞綴 (上下來去出入起開到動成…) 不算核心語意。
  誤判率高 (登上／附上等)，引擎不用它排除題目 (教材內仍用 meaningClose；教材外競爭字用已知字義表)；
  審查包以同一判斷標示 near-synonym-hint 供抽審 (tools/derived_review_pack.py)。
*/
const WEAK_HEAD = new Set([...'上下來去出入起開到動成住好完掉走回過子兒頭們性化度者員類式型品物部處心感力法學然地的得著了為於見給定實際用']);
const CJK_CHAR = /[㐀-鿿]/;
export function meaningNear(a, b, group = null) {
  if (meaningClose(a, b)) return true;
  if (group !== 'v' && group !== 'adj') return false;
  const strip = x => (group === 'adj' ? x.replace(/的$/, '') : x);
  const ia = glossSig(a).items.map(strip), ib = glossSig(b).items.map(strip);
  for (const x of ia) for (const y of ib) {
    if (x.length !== 2 || y.length !== 2 || x === y) continue;
    const h = x[1];
    if (h === y[1] && CJK_CHAR.test(h) && !ZH_STOP.has(h) && !WEAK_HEAD.has(h)) return true;
  }
  return false;
}

/* ------------------------------ 1.3.0 VALENCY：及物性 ------------------------------ */
/* 'T' 及物、'I' 不及物、'B' 兩者皆可、'L' 連綴、'U' 動詞但未標示；非動詞回傳 null */
export function transitivityOf(pos, grammar = {}) {
  const t = posToken(pos);
  if (t === 'vt') return 'T';
  if (t === 'vi') return 'I';
  if (t !== 'v') return null;
  const g = (grammar && grammar.transitivity) || '';
  return { transitive: 'T', intransitive: 'I', both: 'B', linking: 'L' }[g] || 'U';
}
export const VALENCY_MIN_COMPATIBLE = 2;
/* 誘答 c 與正解 t 的及物性是否相容 (詞性標籤／中文句型不會形成「全部誘答都不同」的排除線索) */
export function valencyCompatible(t, c) {
  if (!t || t === 'B' || t === 'U') return true;
  if (t === 'L') return c === 'L';
  return c === t || c === 'B' || c === 'U';
}

/* ------------------------------ 1.3.0 PHRASE：片語依存字義 ------------------------------ */
const PLACEHOLDER = /^(sb|sth|someone|something|one's|oneself|sb's|a|b|doing|v|ving|n)$/i;
/* 片語中把目標字 (或其屈折形) 換成 ___；找不到目標字回傳 null */
export function blankPattern(text, target) {
  const t = normEn(target);
  const words = String(text || '').split(/\s+/);
  let hit = -1;
  words.forEach((w, i) => { const n = normEn(w).replace(/[^a-z'-]/g, ''); if (hit < 0 && (n === t || (n.startsWith(t) && n.length - t.length <= 3 && /^(s|es|ed|d|ing)$/.test(n.slice(t.length))))) hit = i; });
  if (hit < 0) return null;
  return words.map((w, i) => (i === hit ? '___' : w)).join(' ');
}
/* Remediation A PR17 (Howard 2026-12-16 核准)：只遮住目標字，保留目標字前後的原始標點 (in the meanwhile, sb does sth → in the ___, sb does sth)。
   只用於中翻英、拼字 (1.4.0) 的題幹提示；聽音拼字等其他題型沿用 blankPattern (規則不改版，差異另列 D5 後續清單) */
export function blankPatternKeep(text, target) {
  const t = normEn(target);
  const words = String(text || '').split(/\s+/);
  let hit = -1;
  words.forEach((w, i) => { const n = normEn(w).replace(/[^a-z'-]/g, ''); if (hit < 0 && (n === t || (n.startsWith(t) && n.length - t.length <= 3 && /^(s|es|ed|d|ing)$/.test(n.slice(t.length))))) hit = i; });
  if (hit < 0) return null;
  const keep = w => { const m = w.match(/^([^A-Za-z]*)[A-Za-z].*?([^A-Za-z]*)$/); return m ? `${m[1]}___${m[2]}` : '___'; };
  return words.map((w, i) => (i === hit ? keep(w) : w)).join(' ');
}
const FIXED_MARK = /固定用法|固定片語|特定片語/;
const FIXED_NOTE = /(限定|只用)於?.{0,6}固定片語|此義限定/;
/*
  字義是否必須在片語中才成立 (D1 審查 PHRASE／SP-PHRASE／LS-PHRASE／PO-PHRASE)：
  - fixed：中文字義標示「固定用法／固定片語／特定片語」，或文法說明限定於固定片語 (take advantage of)；
  - correlative：成對連接詞 (中文字義有兩段「……」，例：既不……也不……)；
  - particle：不及物動詞的全部搭配都是同一介系詞／副詞 (verb-prep／phrasal-verb)，且每個例句目標字後面就是該字 (care for)。
  回傳 { kind, label, colText, colZh, pattern, core } 或 null。
*/
export function phraseBinding(s, target) {
  const cols = s.collocations || [];
  const notes = (s.grammarNotes || []).map(n => n.textZh || '').join(' ');
  const gloss = String(s.meaningZh || '');
  let kind = null;
  if (FIXED_MARK.test(gloss) || FIXED_NOTE.test(notes)) kind = 'fixed';
  else if (posToken(s.pos) === 'conj' && /[㐀-鿿]……[^…]+……/.test(gloss)) kind = 'correlative';
  else if (posToken(s.pos) === 'vi' && cols.length && cols.every(c => ['verb-prep', 'phrasal-verb'].includes(c.type) && c.particle)
    && new Set(cols.map(c => normEn(c.particle))).size === 1 && (s.examples || []).length) {
    const part = normEn(cols[0].particle);
    const ok = (s.examples || []).every(x => {
      const surf = (x.target || {}).text;
      if (!surf) return false;
      const sp = spansOf(x.en, surf);
      return sp.length === 1 && nextToken(x.en, sp[0][1]) === part;
    });
    if (ok) kind = 'particle';
  }
  if (!kind) return null;
  // 片語提示優先用含代稱 (sb、sth、A、B) 的通用搭配，其次依教材順序
  const usable = cols.filter(c => blankPattern(c.text, target) && (kind !== 'fixed' || c.type === 'fixed-phrase' || /\s/.test(c.text)));
  const col = usable.find(c => c.text.split(/\s+/).some(w => PLACEHOLDER.test(w.replace(/[^A-Za-z']/g, '')))) || usable[0] || null;
  const particle = kind === 'particle' ? normEn(cols[0].particle) : null;
  if (!col) return { kind, label: LABEL_OF[kind], colText: null, colZh: null, pattern: null, patternKeep: null, core: null, particle };
  const pattern = blankPattern(col.text, target);
  const patternKeep = blankPatternKeep(col.text, target);      // Remediation A PR17 (中翻英、拼字題幹用)
  // 片語核心 (去掉 sb、sth、A、B 等代稱)，用來在例句中標示完整片語
  const core = col.text.split(/\s+/).filter(w => !PLACEHOLDER.test(w.replace(/[^A-Za-z']/g, ''))).join(' ');
  return { kind, label: LABEL_OF[kind], colText: col.text, colZh: col.meaningZh || '', pattern, patternKeep, core, particle };
}
const LABEL_OF = { fixed: '固定片語', correlative: '句型', particle: '搭配' };
/* 例句中標示片語 (回傳例句中的原文片段；找不到回傳 null)：
   - particle：目標字＋介系詞／副詞 (cares for)；
   - correlative：成對連接詞不連續，只標示目標字 (解析另寫完整句型)；
   - fixed：固定片語核心 (去掉 sb、sth 等代稱；目標字換成例句詞形) 中包含目標字、恰好出現一次的最長連續片段 (至少 2 個字)。 */
function phraseSpanIn(sentence, ph, target, surface) {
  if (!ph) return null;
  const once = phrase => { const sp = spansOf(sentence, phrase); return sp.length === 1 ? sentence.slice(sp[0][0], sp[0][1]) : null; };
  if (ph.kind === 'particle') return ph.particle ? once(`${surface} ${ph.particle}`) : null;
  if (ph.kind === 'correlative') return once(surface);
  if (!ph.core) return null;
  const t = normEn(target);
  const words = ph.core.split(/\s+/).map(w => (normEn(w) === t ? surface : w));
  const at = words.findIndex(w => w === surface);
  if (at < 0) return null;
  for (let len = words.length; len >= 2; len--) {
    for (let i = Math.max(0, at - len + 1); i <= at && i + len <= words.length; i++) {
      const hit = once(words.slice(i, i + len).join(' '));
      if (hit) return hit;
    }
  }
  return null;
}
const phraseCueZh = ph => (ph && ph.pattern ? ` (${ph.label}：${ph.pattern})` : '');
/* Remediation A PR17：中翻英、拼字 (1.4.0) 的題幹提示保留目標字前後的原始標點 */
/* 1.6.0 (Remediation B D-06)：登錄 showColZh 的提示另附搭配的已核准中文 (term：a ___ of office，任期) */
const d2CueZh = ph => (ph && ph.pattern ? ` (${ph.label}：${ph.patternKeep || ph.pattern}${ph.showColZh && ph.colZh ? `，${ph.colZh}` : ''})` : '');
const phraseNoteZh = ph => (ph && ph.colText ? `本句用的是${ph.label}「${ph.colText}」${ph.colZh ? `(${ph.colZh})` : ''}。` : '');
/* 1.4.0 (中翻英／拼字 1.3.0)：題幹沒有例句，解析改稱「題幹提示的…」(D2 FINAL minor：解析不應稱「本句」) */
const cueNoteZh = ph => (ph && ph.colText ? `題幹提示的${ph.label}是「${ph.colText}」${ph.colZh ? `(${ph.colZh})` : ''}。` : '');

/* ------------------------------ 1.4.0 (Phase 5.1 D2 FINAL)：中翻英、拼字的構式提示 ------------------------------ */
/*
  CUE-CONSTRUCTION／SP-CUE-PRECISION：中翻英、拼字只顯示「詞性＋中文字義」，片語或句法依存的字義 (put away 的「收起」、
  a lot of 的「大量」) 或中文提示過寬的字義 (remote「微小的」應限定 a remote chance) 須附已核准搭配作提示 (只遮住要填的字)；
  沒有可用的已核准搭配時不出題。來源 (依序)：
  (1) 既有 PHRASE 規則 phraseBinding (固定用法、成對連接詞、介系詞依存不及物動詞)；
  (2) content/derived-cue-register.json：ChatGPT 審查指出的構式依存字義 (以「詞形＋詞性＋已核准中文字義」對應唯一字義，
      提示只能是該字義的已核准搭配；教材修訂後對應不到即停止建置，須重新審查)；
  (3) 中文字義本身標示用法限制 (「(用於固定搭配)」「(常見於比較級)」「(用於否定句)」「(與…連用)」)。
  只用於中翻英、拼字 (1.3.0)；英翻中、聽音辨義、聽音拼字、例句填空、詞性辨識仍用 phraseBinding (規則不改版，影響另列清單)。
*/
const USAGE_NOTE = /[(（][^()（）]*(固定搭配|常見於|常用於|用於|與[^()（）]*連用)[^()（）]*[)）]/;
const COL_LABEL = { 'fixed-phrase': '固定片語', pattern: '句型' };
const colLabel = c => COL_LABEL[c.type] || '搭配';
function cueOf(c, target, label, kind) {
  const pattern = blankPattern(c.text, target);
  if (!pattern) return null;
  return { kind, label: label || colLabel(c), colText: c.text, colZh: c.meaningZh || '', pattern, patternKeep: blankPatternKeep(c.text, target), core: null, particle: null };
}
export function loadCueRegister(contentDir, infos) {
  const p = join(contentDir, 'derived-cue-register.json');
  const out = new Map();
  if (!existsSync(p)) return out;
  for (const r of loadJSON(p).entries || []) {
    if (!['cue', 'skip'].includes(r.action)) throw new Error(`derived-cue-register.json ${r.word}：action 只能是 cue 或 skip`);
    if (r.types !== undefined && (!Array.isArray(r.types) || !r.types.length || r.types.some(t => !['word-choice', 'spelling'].includes(t)))) throw new Error(`derived-cue-register.json ${r.word}：types 只能是 word-choice、spelling`);
    // 1.6.0 (Remediation B D-07) 選填欄位：只作用於登錄的字義及題型
    if (r.priority !== undefined && (r.priority !== 'register' || r.action !== 'cue')) throw new Error(`derived-cue-register.json ${r.word}：priority 只能是 register，且須搭配 action cue`);
    if (r.showColZh !== undefined && (r.showColZh !== true || r.action !== 'cue')) throw new Error(`derived-cue-register.json ${r.word}：showColZh 只能是 true，且須搭配 action cue`);
    if (r.meaningFocus !== undefined && (typeof r.meaningFocus !== 'string' || r.action !== 'cue' || !r.types || r.types.join() !== 'spelling')) throw new Error(`derived-cue-register.json ${r.word}：meaningFocus 須為字串，且只用於 action cue 的拼字題 (types ["spelling"])`);
    const hits = infos.filter(x => x.tnorm === normEn(r.word) && x.pos === r.pos && x.gloss === r.meaningZh);
    if (hits.length !== 1) throw new Error(`derived-cue-register.json ${r.word} ${r.pos}「${r.meaningZh}」對應到 ${hits.length} 個已核准字義 (教材已修訂？須重新審查此登錄)`);
    const x = hits[0];
    let cue = null;
    if (r.action === 'cue') {
      const c = (x.s.collocations || []).find(c => c.text === r.collocation);
      if (!c) throw new Error(`derived-cue-register.json ${r.word}：「${r.collocation}」不是 ${x.senseId} 的已核准搭配`);
      cue = cueOf(c, x.target, r.label, 'register');
      if (!cue) throw new Error(`derived-cue-register.json ${r.word}：搭配「${r.collocation}」中找不到目標字`);
    }
    if (r.meaningFocus !== undefined && !x.gloss.split(/[；;]/).map(i => i.trim()).includes(r.meaningFocus)) throw new Error(`derived-cue-register.json ${r.word}：meaningFocus「${r.meaningFocus}」不是 ${x.senseId} 的既有中文義項`);
    out.set(x.senseId, { ...r, cue });
  }
  return out;
}
/* 中翻英、拼字使用的構式提示：回傳 null (不需提示)、提示物件，或 { skip: 原因 } */
/* 1.6.0 (Remediation B D-07)：登錄 priority "register" 的字義以登錄搭配優先於既有 PHRASE 規則 (lead「導致；通向」→ lead to trouble)；
   meaningFocus 為拼字題幹只顯示的既有中文義項 (terminal「航廈」)；showColZh 見 d2CueZh */
export function d2Cue(ix, info, type) {
  const r0 = ix.cueRegister && ix.cueRegister.get(info.senseId);
  const r = r0 && (!r0.types || !type || r0.types.includes(type)) ? r0 : null;
  const regCue = r => (r.action === 'skip' ? { skip: 'construction-bound-no-cue', note: r.evidence || '' }
    : r.showColZh || r.meaningFocus ? { ...r.cue, showColZh: !!r.showColZh, meaningFocus: r.meaningFocus || null } : r.cue);
  if (r && r.priority === 'register') return regCue(r);
  if (info.phrase) return info.phrase.pattern ? info.phrase : { skip: 'phrase-bound-no-pattern' };
  if (r) return regCue(r);
  if (USAGE_NOTE.test(info.gloss)) {
    const cols = (info.s.collocations || []).filter(c => blankPattern(c.text, info.target));
    const c = cols.find(c => c.text.split(/\s+/).some(w => PLACEHOLDER.test(w.replace(/[^A-Za-z']/g, '')))) || cols[0];
    return c ? cueOf(c, info.target, '搭配', 'usage-note') : { skip: 'usage-bound-no-pattern', note: info.gloss };
  }
  return null;
}

/* ------------------------------ 1.4.0：SENSE-FORM-GATE (單複數詞形) ------------------------------ */
/*
  中文字義混合單數義項與「(複數)」義項 (grocery「食品雜貨店；食品雜貨(複數)」) 時，
  中翻英、拼字只能提示教材詞形 (單數)，複數用法的義項無法正確作答 (groceries、the tropics 字母數不同)。
  教材疑慮由教材審查決定 (拆分字義或限定詞形)，不改教材修訂號、不把不同字母數的詞形加入答案；在此之前中翻英、拼字不出題。
  答案本身是複數詞形 (earrings、clothes、headphones) 或單一義項整體標示複數 (bacteria「細菌(複數)」) 不受影響。
*/
const PLURAL_USAGE = /常用複數|通常複數|通常用複數|多用複數|用複數/;
/* Remediation A PR13 (Howard 2026-12-16 核准)：義項的複數標示是括號內「複數」且不含英文字母 ((複數)、(美式，複數)、(複數，常指一對))；
   括號內含英文詞形 (brace「牙齒矯正器(複數braces)」) 是「複數詞形為 braces」的詞形說明，不代表目前詞形 brace 本身是複數 */
const PLURAL_MARK = /[(（][^()（）A-Za-z]*複數[^()（）A-Za-z]*[)）]/;
export function isPluralForm(x) {
  if ((x.f && x.f.formType) === 'plural') return true;
  const g = String(x.gloss || '');
  if (/[^s]s$/.test(x.tnorm) && /複數/.test(g)) return true;
  // 不規則複數 (bacteria「細菌(複數)」)：每個義項都標示複數 (括號內)，且不是「常用複數」這類用法說明
  const items = g.split(/[；;]/).filter(i => i.trim());
  return !PLURAL_USAGE.test(g) && items.length > 0 && items.every(i => PLURAL_MARK.test(i));
}
export function numberFormGate(x) {
  if (isPluralForm(x)) return null;
  // 同一字義並列單數義項與「(複數)」義項 (grocery「食品雜貨店；食品雜貨(複數)」)：提示混合詞形，答案只有單數詞形
  // 「常用複數／通常複數」只是用法說明，單數仍合法 (direction「指示；說明(常用複數)」、ruin「廢墟(常用複數)；毀滅」、
  // fume「煙霧；氣體(通常複數)」，D2 延伸審查判定 pass)，不據此排除；個別教材疑慮 (thank、tropic) 由審查暫緩處理，不以詞形全域禁用。
  const items = String(x.gloss).split(/[；;]/).filter(i => i.trim());
  const strict = items.filter(i => /[(（][^()（）]*複數[^()（）]*[)）]/.test(i) && !PLURAL_USAGE.test(i)).length;
  if (strict && strict < items.length) return '中文字義混合單數及複數義項，答案為單數詞形';
  return null;
}

/* ------------------------------ 1.4.0：中翻英誘答功能相容 (WC-NUM-FUNCTION／WC-NUMBER／WC-FUNCTION) ------------------------------ */
/*
  正解屬於下列功能類別時，誘答必須功能相容 (否則可不懂字義、只靠數量類別、詞形或句法功能排除)；不足 3 個相容誘答時不出題
  (不退回不相容的誘答池)。類別由封閉詞類清單＋中文字義共同判定，不以題目 ID 指定 (double「替身」、second「秒」是一般名詞)。
  (a) 對稱類別 (SPECIAL_FUNCTION)：數詞、序數、分數 (third「三分之一」、quarter「四分之一」、half「一半」)、倍數 (twice、double 形容詞／名詞)、
      限定詞 (any、own、every、this、these、only…)、時間定語 (then「當時的」)、疑問副詞 (whereabouts「在哪一帶」)：
      正解的誘答必須同類；一般正解也不用這些字當誘答 (ill 的誘答 any、own；cute 的誘答 then)。
  (b) 單向類別：複數詞形 (earrings、bacteria「細菌(複數)」)、數量時間單位 (quarter「一刻鐘」、decade「十年」)、文法術語 (plural「複數的」)：
      正解的誘答必須同類；這些字當一般題的誘答不受限制。
  (c) 倍數動詞 (triple「增至三倍」、double「加倍」)：一般動詞誘答合法 (延伸 No. 251)，選取時優先至少 1 個倍數動詞 (延伸 No. 321)；
      動詞 double「加倍」也可當一般動詞的誘答。
  另：誘答本身觸發單複數詞形閘門 (grocery「…(複數)」)，或誘答字義正在教材另案審查 (審查暫緩 materialReview：tropic、thank、grocery) 時不當誘答
  (解析會重現待審詞形，D2 延伸 No. 378 salmon)。
*/
const CARDINAL = new Set('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion trillion dozen'.split(' '));
const ORDINAL = new Set('first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth hundredth thousandth millionth billionth'.split(' '));
const MULTIPLIER = new Set('double triple quadruple twice thrice twofold threefold'.split(' '));
const FRACTION = new Set([...ORDINAL, 'quarter', 'half']);   // third「三分之一」、quarter「四分之一」、half「一半」
const DETERMINER = new Set('any some no every each all both either neither much many more most few fewer little less least several enough own other another such this that these those only'.split(' '));
const TEMPORAL_ADJ = new Set('former current present previous prior past recent latter future'.split(' '));
const INTERROGATIVE = new Set('where when why how whereabouts whence whither'.split(' '));
const TIME_UNIT = new Set('second minute hour day week month year decade century fortnight quarter millennium'.split(' '));
const GRAMMAR_TERM = new Set('singular plural noun verb adjective adverb pronoun preposition conjunction article tense vowel consonant syllable prefix suffix grammar clause'.split(' '));
const NUM_ZH = /[零一二三四五六七八九十百千萬億兩]|數詞|打/;
const ORD_ZH = /第/;
const FRAC_ZH = /分之|一半|半個|^半/;
const MULT_ZH = /倍/;
const DET_ZH = /任何|每|所有|全部|一些|若干|許多|很多|大量|大多數|少|幾|數個|足夠|自己的|其他|另一|這樣|如此|兩者|任一|都不|皆非|更多|沒有|這|那|指示|唯一|僅/;
const TEMPORAL_ZH = /當時|以前|先前|之前|當前|目前|現在|過去|最近|前任|未來|後者/;
const INTERROG_ZH = /哪|何|為什麼|如何|怎/;
const TIME_QTY_ZH = /刻鐘|十年|世紀|百年|兩週|兩星期|千年/;
const TIME_ZH = /秒|分鐘|小時|天|日|週|星期|月|年|世紀|刻鐘/;
const GRAMMAR_ZH = /複數|單數|詞|時態|母音|子音|音節|字首|字尾|文法|子句/;
export const SPECIAL_FUNCTION = new Set(['numeral', 'ordinal', 'fraction', 'multiplier', 'determiner', 'temporal', 'interrogative']);
/* ------------------------------ 1.6.0 (Phase 5.1 D2 Remediation B，Howard 2026-12-16 18:46 台北核准) ------------------------------ */
/*
  B2U2 計量單位 (對稱類別 measure-unit)：清單字＋中文為計量單位 (含 cent、dollar、yard、pint 及「單位」「品脫」)。
  SYM_NEW：1.6.0 新增的對稱類別 (一般正解不用，正解須同類)；REV_ONEWAY：1.6.0 起一般正解不用、本身只配同類的類別 (純文法／語音術語)。
*/
const UNIT = new Set('foot inch centimeter gram kilogram meter mile pound dime gallon kilometer penny ton calorie acre celsius fahrenheit liter nickel ounce bit cent dollar yard pint'.split(' '));
const UNIT_ZH = /英尺|英吋|公分|公克|公斤|公尺|英里|磅|英鎊|美分|硬幣|加侖|公里|便士|噸|卡路里|熱量單位|英畝|攝氏|華氏|溫標|公升|盎司|位元|單位|品脫/;
const SYM_NEW = new Set(['measure-unit']);
const REV_ONEWAY = new Set(['grammar-term']);
/* B3P 軟類別 (softClassOf)：答語、時間標記、時間副詞、指示限定詞、分配副詞、數值性質、順序指涉定語、順序副詞、程度副詞、縮寫 */
const RESPONSE = new Set('yes no nope yeah yep'.split(' '));
const TIMEMARK = new Set(['am', 'pm']);
const TIMEADV = new Set('today tonight tomorrow yesterday'.split(' '));
const DEMONSTR = new Set('this that these those'.split(' '));
const DISTRIB = new Set('both each either neither'.split(' '));
const NUMPROP = new Set('even odd plus minus positive negative'.split(' '));
const DET_EXTRA = new Set('what which whatever whichever'.split(' '));    // PR10：疑問限定詞 (what「什麼」、which「哪一個」) 為限定詞
const PHONETIC = new Set('vowel consonant syllable'.split(' '));
const SEQ = new Set('first firstly secondly next then finally lastly afterward afterwards'.split(' '));
const DEGREE = new Set('how so this that very quite too rather pretty'.split(' '));
const NUMPROP_ITEM = /偶數|奇數|^正的|^負的|零度|零下/;
/* 一般正解不用的軟類別 (答語、時間標記、分配副詞、數值性質、順序指涉定語)；其他軟類別只做同類優先 */
export const SOFT_EXCL = new Set(['response', 'time-marker', 'distributive', 'numeric-property', 'temporal-soft']);
const countOf = x => ((x.s && x.s.grammar) || {}).countability;
const shapeS = c => /[^s]s$/.test(c.tnorm);
const PL_OTHER_FORM = /[(（][^()（）]*複數\s*[A-Za-z][^()（）]*[)）]/;
/*
  B1V2 逐義項語法數：P＝教材 countability plural-only (cattle、police、riches、outskirts…)，但義項另指複數詞形 (brace「(複數braces)」) 或
  「(常用複數)」用法說明且詞頭不是複數形 (spectacle、strait、fume) 不算；M＝以 s 結尾的混合語法數 (countability uncountable／both 且
  教材詞形為複數，或 both 且複數形同詞形：headquarters、statistics S002、ethics S002；trout 不以 s 結尾、athletics 等單數學科不是 M)。
  derived-number-review.json 列出的字義 (教材欄位待審) 不判 P／M。
*/
export function numClassOf(x) {
  if (x.group !== 'n') return null;
  if (x.numberReview) return null;
  const cnt = countOf(x), g = String(x.gloss || '');
  if (cnt === 'plural-only' && !PL_OTHER_FORM.test(g) && !(PLURAL_USAGE.test(g) && (x.f && x.f.formType) !== 'plural' && !shapeS(x))) return 'P';
  const pl = (((x.f || {}).inflections || {}).plural || []).map(w => String(w).toLowerCase());
  if (shapeS(x) && ['uncountable', 'both'].includes(cnt) && ((x.f && x.f.formType) === 'plural' || (cnt === 'both' && pl.includes(x.tnorm)))) return 'M';
  return null;
}
/* B2V2 逐義項文法術語：grammar (純文法)、phonetic (語音術語 vowel／consonant／syllable)、grammar-mixed (只有部分義項標示 (文法)，當一般名詞) */
const GRAM_MARK = /[(（]文法[)）]/;
export function gramClassOf(x) {
  const w = x.tnorm, g = String(x.gloss || '');
  const items = g.split(/[；;]/).map(i => i.trim()).filter(Boolean);
  if (GRAMMAR_TERM.has(w) && GRAMMAR_ZH.test(g)) return PHONETIC.has(w) ? 'phonetic' : 'grammar';
  if (x.group === 'n' && items.length && items.every(i => GRAM_MARK.test(i))) return 'grammar';
  if (x.group === 'n' && items.some(i => GRAM_MARK.test(i))) return 'grammar-mixed';
  return null;
}
export function softClassOf(x) {
  const w = x.tnorm, g = String(x.gloss || '');
  const items = g.split(/[；;]/).map(i => i.trim()).filter(Boolean);
  if (RESPONSE.has(w) && ((x.group === 'adv' && /^(是|不)/.test(g)) || (x.group === 'n' && /回答/.test(g)))) return 'response';
  if (x.group === 'adv' && TIMEMARK.has(w) && /上午|下午/.test(g)) return 'time-marker';
  if (x.group === 'adv' && TIMEADV.has(w) && /今天|今晚|明天|昨天/.test(g)) return 'time-adverb';
  if (x.group === 'adj' && DEMONSTR.has(w) && /指示/.test(g)) return 'demonstrative';
  if (x.group === 'adv' && DISTRIB.has(w) && /兩者|各自|每個/.test(g)) return 'distributive';
  if (x.group === 'adj' && NUMPROP.has(w) && items.length && items.every(i => NUMPROP_ITEM.test(i))) return 'numeric-property';
  if (x.group === 'adj' && TEMPORAL_ADJ.has(w) && /後者|前者|前任/.test(g)) return 'temporal-soft';
  if (x.group === 'adv' && SEQ.has(w) && /首先|最先|接著|然後|最後|其次|此後/.test(g)) return 'sequence';
  if (x.group === 'adv' && DEGREE.has(w) && /多麼|如此|這麼|那麼|非常|相當|^太/.test(g)) return 'degree';
  if (/^[A-Z]{2,}$/.test(x.target)) return 'abbreviation';   // 縮寫 (TV、OK)：只做同類優先，不排除
  return null;
}
export function functionClass(x) {
  const w = x.tnorm, g = String(x.gloss || '');
  if (x.group === 'v') {
    // 動詞 (double「加倍」) 當一般動詞的誘答不受限；正解是倍數動詞 (triple「增至三倍」) 時誘答須同類 (單向)
    return (MULTIPLIER.has(w) || w === 'halve') && /倍|減半/.test(g) ? 'multiplier-verb' : 'regular';
  }
  if (CARDINAL.has(w) && NUM_ZH.test(g)) return 'numeral';
  if (ORDINAL.has(w) && ORD_ZH.test(g)) return 'ordinal';
  if (FRACTION.has(w) && FRAC_ZH.test(g)) return 'fraction';
  if (MULTIPLIER.has(w) && MULT_ZH.test(g)) return 'multiplier';
  if (x.group === 'adj' && (DETERMINER.has(w) || DET_EXTRA.has(w)) && (DET_ZH.test(g) || (DET_EXTRA.has(w) && /什麼|哪|任何/.test(g)))) {
    // 1.6.0 B3D：混合限定詞另有描述性尺寸義項 (little「小的；少量的」) → 一般形容詞 (another「再一個」、both「兩個的」仍是限定詞)
    if (DETERMINER.has(w) && g.split(/[；;]/).some(i => /^(小|大|矮|高|長|短)的$/.test(i.trim()))) return 'regular';
    return 'determiner';
  }
  if (x.group === 'adj' && w === 'then' && /當時/.test(g)) return 'temporal';
  if (x.group === 'adv' && INTERROGATIVE.has(w) && INTERROG_ZH.test(g)) return 'interrogative';
  if (x.group === 'n' && TIME_UNIT.has(w) && TIME_QTY_ZH.test(g)) return 'time-unit';
  if (x.group === 'n' && UNIT.has(w) && UNIT_ZH.test(g)) return 'measure-unit';
  // 1.6.0 B2V2：逐義項文法術語 (純文法、語音術語)；混合義項 (feminine「女性特質；陰性(文法)」) 當一般名詞
  const gc = gramClassOf(x);
  if (gc === 'grammar' || gc === 'phonetic') return 'grammar-term';
  if (numClassOf(x) === 'M') return 'number-mixed';
  if (x.group === 'n' && isPluralForm(x)) return 'plural';
  return 'regular';
}
/*
  Remediation A PR01 (Howard 2026-12-16 核准)：複數詞形反向閘門。一般名詞正解不用「已確認的複數限定詞形」當誘答：
  依指定詞形及指定義項雙重確認 (功能類別為複數詞形，且該義項中文明確標示複數 PLURAL_MARK)，不看字尾 s。
  教材詞形雖為複數、但義項沒有複數標示者 (ethics「倫理學；倫理規範」、tactics、statistics 等混合語法數，parents、savings 等)
  在缺少明確分類政策前不封鎖 (列 Remediation B)；「常用複數」用法說明 (direction、term、ruin…)、athletics、genetics 本來就是一般名詞。
  複數正解原有的同類誘答閘門 (單向) 不變。選取時略過 (fnOk)，候選池及亂數序列不變。
*/
export function isConfirmedPluralLimited(c) {
  return c.group === 'n' && (c.fn || (c.fn = functionClass(c))) === 'plural' && PLURAL_MARK.test(String(c.gloss || ''));
}
/* Remediation A PR14 (Howard 2026-12-16 核准)：教材中文明確標示「(介系詞後)」「(用於介系詞後)」的義項只用於特殊構式
   (there n.「那個地方(介系詞後)」：from there、near there)，不當一般中翻英誘答 (選取時略過)；同詞條其他義項 (there adv.) 不受影響 */
const CONSTRUCTION_ONLY_ZH = /[(（](用於)?介系詞後[)）]/;
export function constructionRestricted(c) { return CONSTRUCTION_ONLY_ZH.test(String(c.gloss || '')); }
/* 正解功能類別 fn 時，候選誘答 c 是否功能相容 */
export function functionCompatible(fn, c) {
  const cf = c.fn || (c.fn = functionClass(c));
  if (fn === 'regular') return !SPECIAL_FUNCTION.has(cf) && !SYM_NEW.has(cf) && !REV_ONEWAY.has(cf) && !isConfirmedPluralLimited(c) && cf !== 'number-mixed';
  // 1.6.0 B1V2：混合語法數名詞正解只配名詞 (一般、混合語法數、複數詞形)；P 誘答另在選取時略過 (MFIX)
  if (fn === 'number-mixed') return c.group === 'n' && ['regular', 'number-mixed', 'plural'].includes(cf);
  if (fn === 'temporal') return c.group === 'adj' && (cf === 'temporal' || (TEMPORAL_ADJ.has(c.tnorm) && TEMPORAL_ZH.test(c.gloss)));
  if (fn === 'time-unit') return c.group === 'n' && TIME_UNIT.has(c.tnorm) && TIME_ZH.test(c.gloss);
  if (fn === 'grammar-term') return cf === 'grammar-term';
  // 倍數動詞 (triple「增至三倍」、double「加倍」)：一般動詞誘答合法 (D2 延伸 No. 251 double v. 判定 pass)，另在選取時優先用倍數動詞 (No. 321)
  if (fn === 'multiplier-verb') return !SPECIAL_FUNCTION.has(cf) && !SYM_NEW.has(cf);
  return cf === fn;
}
const FUNCTION_ZH = { 'number-mixed': '混合語法數名詞', 'measure-unit': '計量單位', numeral: '數詞', ordinal: '序數', fraction: '分數', multiplier: '倍數', determiner: '限定詞', plural: '複數詞形', temporal: '時間定語', interrogative: '疑問副詞',
  'time-unit': '數量時間單位', 'grammar-term': '文法術語', 'multiplier-verb': '倍數動詞' };

const BIGRAMS = new Map();
function bigrams(g) {
  const k = String(g);
  let o = BIGRAMS.get(k);
  if (!o) { const t = [...k.replace(/\([^)]*\)/g, '')].filter(ch => /[\u3400-\u9fff]/.test(ch)); o = new Set(); for (let i = 0; i + 1 < t.length; i++) o.add(t[i] + t[i + 1]); BIGRAMS.set(k, o); }
  return o;
}
const known = (ix, word) => unionSig(ix.glossesOf.get(normEn(word)) || []);

/* ------------------------------ 誘答選擇 ------------------------------ */
/*
  prefer (1.3.0)：偏好的候選 (VALENCY 及物性相容、MC-DIST 同語意類別) 排在前面；minPrefer：選出的誘答中至少要有幾個偏好候選
  (偏好候選不足時以實際可用數為準；required=true 時不足即不出題)。未指定 prefer 時與 1.2.0 完全相同 (同一亂數序列)。
*/
function pick(cands, k, rnd, { len, lenOf, mutual, prefer = null, minPrefer = 0, required = false, accept = null }) {
  if (cands.length < k) return null;
  const bonus = c => (prefer && prefer(c) ? 100 : 0);
  const sorted = cands.map(c => ({ c, r: -Math.abs(lenOf(c) - len) * 0.35 + rnd() * 1.2 + bonus(c) })).sort((a, b) => b.r - a.r).map(x => x.c);
  // 1.4.0 accept：選取時才略過的候選 (留在候選池中，亂數序列與排序不變，只影響原本會選到它的題目)
  if (accept && cands.filter(accept).length < k) return null;
  const avail = prefer ? cands.filter(c => prefer(c) && (!accept || accept(c))).length : 0;
  if (prefer && required && avail < minPrefer) return null;
  const need = prefer ? Math.min(minPrefer, avail) : 0;
  const npref = prefer ? sorted.filter(prefer).length : 0;
  for (let t = 0; t < 30; t++) {
    // 有偏好時只在偏好候選的範圍內輪換起點，維持偏好排序
    const span = prefer && npref >= k ? npref : sorted.length;
    const start = t === 0 ? 0 : Math.floor(rnd() * Math.min(span, 12));
    const order = sorted.slice(start, span).concat(sorted.slice(0, start), sorted.slice(span));
    const chosen = [];
    for (const c of order) { if (chosen.length >= k) break; if ((!accept || accept(c)) && chosen.every(x => mutual(x, c))) chosen.push(c); }
    if (chosen.length < k) return null;
    const ok = !prefer || chosen.filter(prefer).length >= need;
    if (ok && !lengthOutlier(len, chosen.map(lenOf))) return chosen;
    if (prefer) { const p = sorted.filter(prefer), o = sorted.filter(c => !prefer(c)); shuffle(p, rnd); shuffle(o, rnd); sorted.splice(0, sorted.length, ...p, ...o); }
    else shuffle(sorted, rnd);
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
    if (sigOverlap(glossSig(c.gloss), info.knownSigExt) || info.closeExt.some(zh => extClose(zh, c.gloss))) { tallyAt(st, 'gloss-overlaps-target-meanings', i); continue; }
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

/* 1.3.0：誘答偏好。動詞 (vt./vi.)：及物性相容至少 2 個 (VALENCY，做不到不出題)；
   例句語境英翻中的名詞：同語意類別優先 (MC-DIST，最多 2 個；沒有同類候選時維持原選法) */
function distractorPreference(info, context) {
  if (info.group === 'v' && (info.trans === 'T' || info.trans === 'I' || info.trans === 'L')) {
    return { prefer: c => valencyCompatible(info.trans, c.trans), minPrefer: VALENCY_MIN_COMPATIBLE, required: true };
  }
  if (context && info.group === 'n' && info.sem && info.sem.size) {
    return { prefer: c => [...c.sem].some(k => info.sem.has(k)), minPrefer: 2, required: false };
  }
  return {};
}
/* 偏好為「盡量」(required=false) 時依序放寬：minPrefer → 1 → 不設偏好 (同一亂數序列，結果固定) */
function pickPreferred(pool, rnd, opts, pref) {
  if (!pref.prefer) return pick(pool, 3, rnd, opts);
  let r = pick(pool, 3, rnd, { ...opts, ...pref });
  if (r || pref.required) return r;
  if (pref.minPrefer > 1) r = pick(pool, 3, rnd, { ...opts, ...pref, minPrefer: 1 });
  return r || pick(pool, 3, rnd, opts);
}
/* 1.3.0：實機語音驗收紀錄 (content/derived-tts-evidence.json，Howard 確認) 中此詞形是否已通過 */
function ttsVerified(ix, word) {
  return !!(ix.ttsVerified && ix.ttsVerified.has(normEn(word)));
}

/* ------------------------------ 1. 英翻中 ／ 5. 聽音辨義 ------------------------------ */
function genMeaning(ix, info, rules, listening) {
  const type = listening ? 'listening' : 'meaning-choice';
  if (info.rare) return { skip: 'rare-sense-needs-context' };
  if (!['n', 'v', 'adj', 'adv'].includes(info.group)) return { skip: 'pos-not-applicable' };
  if (!info.clean) return { skip: 'gloss-not-clean' };
  if (listening && info.polyForm) return { skip: 'polysemous-form-no-context' };
  // 1.3.0 PHRASE：片語依存字義只聽單字無法判斷，聽音辨義不出；英翻中一律以例句語境並標示完整片語
  if (listening && info.phrase) return { skip: 'phrase-bound-sense-no-context', note: info.phrase.colText || '' };
  let ctx = null;
  if (!listening && (info.polyForm || info.phrase)) {
    // 多義詞形：以已核准例句為語境 (目標字恰好出現一次、為單字)，沒有合適例句則不出題
    for (const x of info.examples) {
      const surface = (x.target || {}).text;
      if (!surface || !SINGLE.test(surface) || spansOf(x.en, surface).length !== 1 || !x.zh) continue;
      if (info.phrase) {
        const span = phraseSpanIn(x.en, info.phrase, info.target, surface);
        if (!span) continue;
        ctx = { x, surface, mark: span }; break;
      }
      ctx = { x, surface, mark: surface }; break;
    }
    if (!ctx) return { skip: info.phrase ? 'phrase-bound-no-usable-example' : 'polysemous-form-no-usable-example' };
  }
  if (listening) {
    if (!SINGLE.test(info.target)) return { skip: 'not-single-word' };
    if (info.heteronym) return { skip: 'heteronym-multiple-pronunciations' };
    // 1.3.0 LS-HETERONYM：常見同形異音字，沒有實機語音驗收紀錄前不出
    if (isKnownHeteronym(info.target) && !ttsVerified(ix, info.target)) return { skip: 'heteronym-tts-unverified', note: '常見同形異音字，裝置語音可能採用其他讀音；待實機語音驗收' };
    const h = homophoneWords(ix, info);
    if (h.length) return { skip: 'homophone', note: h.join(', ') };
  }
  const rnd = rngFor(type + info.senseId);
  const { pool, excl } = meaningPool(ix, info, listening);
  const pref = distractorPreference(info, !!ctx);
  // 1.4.0：已知字義表 exclusion selection 的競爭字義 (本字) 與誘答意思相近 → 選取時略過 (候選池及亂數序列不變)
  const accept = info.selExt.length ? c => !info.selExt.some(zh => extClose(zh, c.gloss)) : null;
  const picked = pickPreferred(pool, rnd, { len: coreLen(info.gloss), lenOf: c => coreLen(c.gloss), mutual: glossMutual, accept }, pref);
  if (!picked) return { skip: pref.required && pool.length >= 3 ? 'insufficient-valency-compatible-distractors' : 'insufficient-distractors', pool, excl };
  const { options, correctOptionKey } = arrange(optOf(info, info.gloss), picked.map(c => optOf(c, c.gloss)), rnd);
  // 1.2.0：逐一說明每個誘答選項是哪個字的字義 (測驗時選項會重新排列，不寫「依序」)
  const bySense = new Map(picked.map(c => [c.senseId, c]));
  const others = otherOptionsZh(options.filter(o => o.senseId !== info.senseId).map(o => bySense.get(o.senseId)));
  const ctxFields = ctx ? { questionText: ctx.x.en, highlight: { text: ctx.mark, occurrence: 1 }, translation: ctx.x.zh, exampleId: ctx.x.exampleId } : { questionText: info.target };
  const q = base(ix, info, type, rules, {
    ...ctxFields, options, correctAnswer: info.gloss, correctOptionKey,
    explanation: ctx && info.phrase ? `例句中的 ${ctx.mark} 是${info.phrase.label}「${info.phrase.colText}」，${info.target}(${info.pos})在本句的意思是「${info.gloss}」。${others}`
      : ctx ? `例句中的 ${ctx.surface} 是 ${info.target}(${info.pos})，在本句的意思是「${info.gloss}」。${others}`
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
  // 1.4.0 (R-word-choice 1.3.0) SENSE-FORM-GATE：中文字義混合單數及複數詞形 → 待教材審定，不出題
  const nf = numberFormGate(info);
  if (nf) return { skip: 'sense-form-number-mixed', note: nf };
  // 1.4.0 CUE-CONSTRUCTION／SP-CUE-PRECISION：構式依存字義附已核准搭配提示，沒有可用搭配不出題
  const cue = d2Cue(ix, info, type);
  if (cue && cue.skip) return { skip: cue.skip, note: cue.note || '' };
  // 1.4.0 WC-NUM-FUNCTION／WC-NUMBER／WC-FUNCTION：誘答功能類別須與正解相容
  const fn = functionClass(info);
  const rnd = rngFor(type + info.senseId);
  const st = { counts: {}, firsts: [] }; const pool = []; const seen = new Set();
  const tsig = glossSig(info.gloss);
  const b = poolBase(ix, info);
  for (const c of b.list) {
    if (c === info) continue;
    const i = c.idx;
    if (c.entryId === info.entryId || c.tnorm === info.tnorm) { tallyAt(st, 'same-entry-or-spelling', i); continue; }
    if (info.groupId && c.groupId === info.groupId) { tallyAt(st, 'same-sense-group', i); continue; }
    // 正解屬於特殊功能類別 (數詞、限定詞、倍數動詞…) 時，不相容的字義不佔用該英文字的位置 (double 形容詞不擋住 double 動詞)；
    // 一般正解維持原候選池 (亂數序列不變)，不相容候選只在選取時略過
    if (fn !== 'regular' && !functionCompatible(fn, c)) { tallyAt(st, 'function-class-incompatible', i); continue; }
    if (seen.has(c.tnorm)) { tallyAt(st, 'duplicate-word', i); continue; }
    if (!SINGLE.test(c.target)) { tallyAt(st, 'not-single-word', i); continue; }
    if (sameFamily(c.target, info.target)) { tallyAt(st, 'same-word-family', i); continue; }
    if (info.nearWords.has(c.tnorm) || c.nearWords.has(info.tnorm)) { tallyAt(st, 'synonym-or-confusable', i); continue; }
    // 誘答這個英文字在教材中的任一已核准字義 (含其同義字中文；1.3.0 另含已知字義表) 與題幹中文重疊 → 可能也是正解
    if (sigOverlap(tsig, c.knownSigExt) || c.closeExt.some(zh => extClose(zh, info.gloss))) { tallyAt(st, 'word-has-overlapping-meaning', i); continue; }
    // 功能類別不相容的候選留在候選池 (亂數序列不變)，只在選取時略過 (accept)；統計另記
    if (!functionCompatible(fn, c)) tallyAt(st, 'function-class-incompatible (選取時略過)', i);
    seen.add(c.tnorm);
    pool.push(c);
  }
  // 誘答這個英文字的 exclusion selection 競爭字義與題幹中文相近 (recycle「加工」之於 process「處理；加工」) → 選取時略過
  // 誘答本身觸發單複數詞形閘門 (grocery「…(複數)」) 也不當誘答 (D2 延伸 No. 378)
  const formGated = c => (c.formGate === undefined ? (c.formGate = !!numberFormGate(c)) : c.formGate);
  // 誘答的字義正在教材另案審查 (審查暫緩 materialReview，如 tropic) 時不當誘答 (解析會重現待審詞形，D2 延伸 No. 378 salmon)
  // Remediation A PR14：介系詞後限定義項不當誘答
  // 1.6.0 (Remediation B)：B3P 一般正解不用排除類軟類別 (正解本身同類時可用)；SELONLY 誘答的選取專用競爭字義與題幹相近時略過；
  // B1V2 一般正解 (非 P) 不用 P 誘答；MFIX 混合語法數正解不用 P 誘答
  const softAns = softClassOf(info);
  const softOk = c => { const t = c.soft === undefined ? (c.soft = softClassOf(c)) : c.soft; return !t || !SOFT_EXCL.has(t) || t === softAns; };
  const ansNum = numClassOf(info);
  const fnOk = c => functionCompatible(fn, c) && !formGated(c) && !(ix.materialReview && ix.materialReview.has(c.senseId)) && !c.selExt.some(zh => extClose(zh, info.gloss))
    && !constructionRestricted(c) && softOk(c)
    && !(c.selWC || []).some(zh => extClose(zh, info.gloss))
    && !(fn === 'regular' && ansNum !== 'P' && numClassOf(c) === 'P')
    && !(fn === 'number-mixed' && numClassOf(c) === 'P');
  const excl = orderedExcl(b, st.firsts, st.counts);
  // 1.3.0 WC-DIST：三個誘答彼此中文不重疊、不是彼此的同義字或易混淆字 (避免兩個誘答實質相同)；
  // 1.4.0 另含已知字義表 (matchMode close) 指出的重疊 (dense／tight 不同時當誘答)
  const wcMutual = (a, b) => a.tnorm !== b.tnorm && !sameFamily(a.target, b.target) && !zhOverlap(a.gloss, b.gloss)
    && !a.nearWords.has(b.tnorm) && !b.nearWords.has(a.tnorm)
    && !a.selExt.some(zh => extClose(zh, b.gloss)) && !b.selExt.some(zh => extClose(zh, a.gloss));
  const pref = distractorPreference(info, false);
  const wcOpts = { len: info.target.length, lenOf: c => c.target.length, mutual: wcMutual, accept: fnOk };
  let picked = null;
  if (fn === 'multiplier-verb') {
    // 倍數動詞正解：先試「至少 1 個倍數動詞誘答」(仍須符合及物性偏好)；沒有可用的倍數動詞時才用一般動詞
    const mv = c => (c.fn || (c.fn = functionClass(c))) === 'multiplier-verb';
    const r = pick(pool, 3, rnd, { ...wcOpts, prefer: mv, minPrefer: 1, required: true });
    if (r && (!pref.prefer || r.filter(pref.prefer).length >= pref.minPrefer)) picked = r;
  }
  // 1.6.0 同類優先 (不足時遞減，仍不足才用一般選取；不放寬 fnOk)：軟類別正解優先同軟類別；
  // 混合語法數正解且教材詞形為複數 (headquarters) 優先以 s 結尾的非 P 名詞；文法術語正解優先同為文法或同為語音術語
  let same = softAns ? c => (c.soft === undefined ? (c.soft = softClassOf(c)) : c.soft) === softAns : null;
  if (fn === 'number-mixed' && shapeS(info) && (info.f && info.f.formType) === 'plural') same = c => shapeS(c) && numClassOf(c) !== 'P';
  if (fn === 'grammar-term') {
    const ph = PHONETIC.has(info.tnorm);
    same = c => (c.fn || (c.fn = functionClass(c))) === 'grammar-term' && PHONETIC.has(c.tnorm) === ph;
  }
  if (!picked && same) {
    for (const mp of [3, 2, 1]) {
      const r = pick(pool, 3, rnd, { ...wcOpts, prefer: same, minPrefer: mp, required: true });
      if (r && (!pref.prefer || r.filter(pref.prefer).length >= pref.minPrefer)) { picked = r; break; }
    }
  }
  if (!picked) picked = pickPreferred(pool, rnd, wcOpts, pref);
  // 1.6.0 PMIXN：詞形不以 s 結尾的 P 正解 (cattle) 誘答混用 P 與非 P 時 (只剩正解的語法數外露)，改為全 P；沒有 3 個 P 時改為全非 P
  if (picked && !shapeS(info) && ansNum === 'P') {
    const nP = picked.filter(c => numClassOf(c) === 'P').length;
    if (nP > 0 && nP < picked.length) {
      const allP = pick(pool, 3, rnd, { ...wcOpts, prefer: c => numClassOf(c) === 'P', minPrefer: 3, required: true });
      const noP = allP ? null : pick(pool, 3, rnd, { ...wcOpts, accept: c => fnOk(c) && numClassOf(c) !== 'P' });
      if (allP || noP) picked = allP || noP;
    }
  }
  if (!picked) {
    const nOk = pool.filter(fnOk).length;
    const why = fn !== 'regular' ? 'insufficient-function-compatible-distractors'
      : pref.required && nOk >= 3 ? 'insufficient-valency-compatible-distractors' : 'insufficient-distractors';
    return { skip: why, note: fn !== 'regular' ? `正解為${FUNCTION_ZH[fn]}，同類誘答 ${nOk} 個` : '', pool: pool.filter(fnOk), excl };
  }
  const { options, correctOptionKey } = arrange(optOf(info, info.target, true), picked.map(c => optOf(c, c.target, true)), rnd);
  const q = base(ix, info, type, rules, {
    questionText: `${info.pos} ${info.gloss}${d2CueZh(cue)}`, options, correctAnswer: info.target, correctOptionKey,
    explanation: `「${info.gloss}」(${info.pos})對應的英文是 ${info.target}。${cueNoteZh(cue)}其他選項：${picked.map(c => `${c.target}(${c.pos} ${c.gloss})`).join('、')}。`,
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
function spellClash(ix, info, type) {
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
  // (3) 1.3.0 SP-AMB：已知字義表 (教材同義字／反義字／易混淆字、審查指出的教材外競爭字) 同首字母、同字母數、詞性相容且意思相近
  const ext = extCompetitor(ix, info, w, x => same(x), null, type);
  if (ext) return ext;
  return null;
}
/* 已知字義表的意思相近：某個義項相同，或一個義項只比另一個多 1 個非否定字 (小的／較小的)。
   不用雙字片段比對 (熱切的／親切的、主要的／次要的 會誤判)。 */
const NEG_CHARS = new Set([...'不無非未反沒否']);
export function extClose(a, b) {
  const ia = glossSig(a).items, ib = glossSig(b).items;
  for (const x of ia) for (const y of ib) {
    if (x === y) return true;
    const [s, l] = x.length <= y.length ? [x, y] : [y, x];
    if (s.length >= 2 && l.length === s.length + 1) {
      const extra = l.startsWith(s) ? l[l.length - 1] : l.endsWith(s) ? l[0] : null;
      if (extra && !NEG_CHARS.has(extra) && extra !== '的') return true;
    }
  }
  return false;
}
/* 已知字義表的詞性群：同義字／反義字用所在字義的詞性群；易混淆字 (沒有詞性) 用教材中該字的詞性群，教材沒有時依英文詞尾推定，推定不出視為相容 */
const SUFFIX_GROUP = [[/(able|ible|ive|ous|ful|less|ical|ic|al|ary|ish)$/, 'adj'], [/(tion|sion|ment|ness|ity|ance|ence|ism|ship|hood)$/, 'n'], [/ly$/, 'adv']];
function groupFits(ix, word, m, group) {
  if (m.group) return m.group === group;
  const inBank = ix.groupsOfWord.get(word);
  if (inBank && inBank.size) return inBank.has(group);
  const hit = SUFFIX_GROUP.find(([re]) => re.test(word));
  return !hit || hit[1] === group;
}
/* 已知字義表中，與本字義意思相近、詞性相容、拼法符合 fit 的其他字 (不含本字的拼法變體)；回傳說明或 null */
function extCompetitor(ix, info, w, fit, keys = null, type = null) {
  const variants = new Set([w, ...spellingVariants(w), ...(info.variants || []).map(v => normEn(v.text))]);
  const words = keys || ix.extBySpell.get(letterKey(w)) || [];
  for (const x of words) {
    if (variants.has(x) || !fit(x)) continue;
    // Remediation A D-20：deferredFor 的題型 (D4 例句填空) 暫緩套用，等 D4 獨立審查 (ix.ignoreDeferrals 供測試模擬不暫緩時的影響)
    const m = (ix.ext.get(x) || []).find(m => !(m.notFor && m.notFor.includes(type)) && !(m.deferredFor && m.deferredFor.includes(type) && !ix.ignoreDeferrals)
      && groupFits(ix, x, m, info.group) && extClose(m.zh, info.gloss));
    if (m) return `${x} (${m.src === 'review-competitor' ? '審查指出的教材外競爭字' : '教材同義字／反義字／易混淆字'}「${m.zh}」)`;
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
  const clash = spellClash(ix, info, type);
  if (clash) return { skip: 'hint-not-unique', note: clash };
  // 1.4.0 (R-spelling 1.3.0；聽音拼字 R-listen-spell 1.2.0 不改版，維持原判斷)：SENSE-FORM-GATE 及構式提示
  let cue = info.phrase;
  if (!listening) {
    const nf = numberFormGate(info);
    if (nf) return { skip: 'sense-form-number-mixed', note: nf };
    cue = d2Cue(ix, info, type);
    if (cue && cue.skip) return { skip: cue.skip, note: cue.note || '' };
  } else if (info.phrase && !info.phrase.pattern) return { skip: 'phrase-bound-no-pattern' };
  const hint = { firstLetter: w[0], letterCount: w.replace(/[^A-Za-z]/g, '').length, partOfSpeech: info.pos };
  if (listening) {
    if (info.heteronym) return { skip: 'heteronym-multiple-pronunciations' };
    if (isKnownHeteronym(w) && !ttsVerified(ix, w)) return { skip: 'heteronym-tts-unverified', note: '常見同形異音字，裝置語音可能採用其他讀音；待實機語音驗收' };
    const h = homophoneWords(ix, info);
    if (h.length) hint.disambiguationZh = `本題要拼的是意思為「${info.gloss}」的字`;
  }
  const variants = typedVariants(w, hint, info.variants);
  // 1.6.0 (Remediation B D-06／D-07)：登錄 meaningFocus 的拼字題幹及解析只顯示該既有中文義項 (terminal「航廈」)；答案唯一性仍以完整字義檢查 (spellClash 不變)
  const focus = !listening && cue && cue.meaningFocus ? cue.meaningFocus : null;
  if (focus && !String(info.gloss).split(/[；;]/).map(i => i.trim()).includes(focus)) throw new Error(`derived-cue-register.json ${info.target}：meaningFocus「${focus}」不是 ${info.senseId} 的既有中文義項`);
  const shown = focus || info.gloss;
  const q = base(ix, info, type, rules, withVariants({
    questionText: `${info.pos} ${shown}${listening ? phraseCueZh(cue) : d2CueZh(cue)}`, correctAnswer: w, hint,
    explanation: listening ? `聽到的字是 ${w}(${info.pos}，${hint.letterCount} 個字母)，意思是「${info.gloss}」。` + phraseNoteZh(cue)
      : `「${shown}」(${info.pos})的英文拼法是 ${w}(${hint.letterCount} 個字母)。` + cueNoteZh(cue) + variantNoteZh(variants),
    dedupeGroup: `DG-${info.senseId}-SPELL`,
    dependsOn: deps(ix, info),
  }, variants));
  // Howard 逐題核定的變體 (applyVariants) 套用後重新組成變體說明 (generate 中處理後刪除)
  if (!listening) q._expBase = `「${shown}」(${info.pos})的英文拼法是 ${w}(${hint.letterCount} 個字母)。` + cueNoteZh(cue);
  return { q };
}
/* 1.4.0 (R-spelling 1.3.0，SP-VARIANT-EXPLANATION／H-3)：解析同步列出拼法變體的接受或不接受理由 (與 answerVariants 一致) */
export function variantNoteZh(variants) {
  if (!variants || !variants.length) return '';
  return variants.map(v => {
    const kind = VARIETY_ZH[v.variety] || VARIETY_ZH.other, n = lettersOf(v.text);
    return v.accepted ? `${kind} ${v.text}(${n} 個字母)也接受。` : `${kind} ${v.text}(${n} 個字母)不接受：${String(v.reasonZh || '').replace(/[。.]+$/, '')}。`;
  }).join('');
}

/* ------------------------------ STEM-OVERRIDE (Phase 5.1 D4 PART04)：逐題題幹改寫 ------------------------------ */
/*
  審查指出某一題的教材例句無法保證答案唯一 (例句填空) 或直接提示答案 (詞性辨識) 時，content/derived-stem-overrides.json 以 questionId
  指定只替換該題的題幹句子、中文翻譯及目標字；教材例句 (Phase 4 結案凍結) 及同一例句的其他題型不變。
  fail-closed：exampleId 必須是該字義的已核准例句、baseEn 逐字等於目前教材例句、questionId 與引擎產生的題號相同、每筆登錄都必須被使用。
*/
const STEM_TYPES = new Set(['cloze-typing', 'pos-choice']);
export function loadStemOverrides(contentDir, infos) {
  const p = join(contentDir, 'derived-stem-overrides.json');
  const out = new Map();
  if (!existsSync(p)) return out;
  const seen = new Set();
  for (const o of loadJSON(p).overrides || []) {
    const tag = `derived-stem-overrides.json ${o.overrideId}`;
    if (!/^DSO-\d{4}$/.test(o.overrideId || '') || seen.has(o.overrideId)) throw new Error(`${tag}：overrideId 格式錯誤或重複`);
    seen.add(o.overrideId);
    if (!STEM_TYPES.has(o.questionType)) throw new Error(`${tag}：questionType 只能是 cloze-typing、pos-choice`);
    for (const k of ['questionId', 'exampleId', 'baseEn', 'en', 'zh', 'reasonZh']) if (typeof o[k] !== 'string' || !o[k].trim()) throw new Error(`${tag}：缺少 ${k}`);
    if (!o.target || typeof o.target.text !== 'string' || o.target.occurrence !== 1) throw new Error(`${tag}：target 須為 { text, occurrence: 1 }`);
    const info = infos.find(x => (x.examples || []).some(e => e.exampleId === o.exampleId));
    if (!info) throw new Error(`${tag}：${o.exampleId} 不是已核准字義的例句 (教材已修訂？須重新審查此登錄)`);
    const ex = info.examples.find(e => e.exampleId === o.exampleId);
    if (ex.en !== o.baseEn) throw new Error(`${tag}：baseEn 與目前教材例句 ${o.exampleId} 不同 (教材已修訂？須重新審查此登錄)`);
    const key = `${o.exampleId}|${o.questionType}`;
    if (out.has(key)) throw new Error(`${tag}：${key} 重複登錄`);
    out.set(key, { ...o, used: 0 });
  }
  return out;
}
/* 題幹使用的例句：登錄的 (例句、題型) 改用改寫句，其他照教材 */
function stemExamples(ix, info, type) {
  const m = ix.stemOverrides;
  if (!m || !m.size) return info.examples;
  return info.examples.map(x => {
    const o = m.get(`${x.exampleId}|${type}`);
    return o ? { ...x, en: o.en, zh: o.zh, target: o.target, _override: o } : x;
  });
}
function applyStemOverride(q, x) {
  const o = x._override;
  if (!o) return q;
  if (q.questionId !== o.questionId) throw new Error(`derived-stem-overrides.json ${o.overrideId}：登錄 ${o.questionId}，引擎產生 ${q.questionId}`);
  o.used += 1;
  q.review.changeNote = `題幹改寫 (${o.overrideId}，content/derived-stem-overrides.json)：教材例句 ${o.exampleId} 不變，本題改用登錄句子。`;
  return q;
}
/* 建置結束時：每筆登錄都必須產生題目 (教材或資格規則改變使題目不再產生 → 停止建置，須重新審查登錄) */
export function assertStemOverridesUsed(ix) {
  const bad = [...(ix.stemOverrides || new Map()).values()].filter(o => o.used !== 1);
  if (bad.length) throw new Error(`derived-stem-overrides.json 未被使用或重複使用：${bad.map(o => `${o.overrideId} ${o.questionId} (${o.used})`).join('、')}`);
}

/* ------------------------------ 4. 英文例句填空 ------------------------------ */
function altAnswer(ix, info, surface, tag) {
  const first = surface[0].toLowerCase();
  const alts = new Set([...info.synWords]);
  // 只有首字母相同的字才可能被選為其他合理答案 (下方迴圈會跳過其他字)，因此只掃描 (詞性群、首字母) 相同的字義
  (ix.byGroupFirst.get(`${info.group}|${first}`) || []).forEach(c => { if (c.tnorm !== info.tnorm && c.group === info.group && meaningClose(c.gloss, info.gloss)) alts.add(c.tnorm); });
  const fits = a => {
    if (!tag) return true;
    const f = inflect(a, tag, info.group);
    return !f ? Math.abs(a.length - info.tnorm.length) <= 1 : f.length === surface.length;
  };
  for (const a of alts) {
    if (!a || a[0] !== first || a === info.tnorm) continue;
    if (fits(a)) return a;
  }
  // 1.3.0 CT-ALT：已知字義表 (含審查指出的教材外競爭字) 同首字母、詞性相容、意思相近且變化後字母數相同
  const ext = extCompetitor(ix, info, info.tnorm, a => a[0] === first && a !== info.tnorm && fits(a), ix.extByFirst.get(first) || [], 'cloze-typing');
  if (ext) return ext;
  return null;
}
function genClozeTyping(ix, info, rules) {
  const type = 'cloze-typing';
  if (!SINGLE.test(info.target)) return { skip: 'not-single-word' };
  let last = 'no-example', lastNote = '';
  for (const x of stemExamples(ix, info, type)) {
    const nn = Number(x.exampleId.slice(-2));
    const surface = (x.target || {}).text;
    if (!surface || !SINGLE.test(surface)) { last = 'target-not-single-word'; continue; }
    const sp = spansOf(x.en, surface);
    if (sp.length !== 1) { last = 'target-occurs-not-once'; continue; }
    if (tokensOutside(x.en, sp[0]).some(t => t.length >= 3 && (sameFamily(t, info.target) || sameFamily(t, surface)))) { last = 'answer-family-leak'; continue; }
    if (!x.zh) { last = 'no-translation'; continue; }
    const tag = ['n', 'v', 'adj', 'adv'].includes(info.group) ? classifyForm(info.tnorm, surface.toLowerCase(), info.group) : null;
    const alt = altAnswer(ix, info, surface, tag);
    if (alt) { last = 'other-plausible-answer'; lastNote = `${x.exampleId}：${alt}`; continue; }
    const stem = x.en.slice(0, sp[0][0]) + '_____' + x.en.slice(sp[0][1]);
    const hint = { firstLetter: surface[0], letterCount: surface.replace(/[^A-Za-z]/g, '').length };
    const q = base(ix, info, type, rules, withVariants({
      questionId: qid(info, type, nn), questionText: stem, correctAnswer: surface, translation: x.zh,
      hint, exampleId: x.exampleId,
      explanation: `空格答案是 ${surface}，即 ${info.target}(${info.pos})「${info.gloss}」在本句的詞形。${phraseNoteZh(info.phrase)}`,
      dedupeGroup: `DG-${x.exampleId}`,
      dependsOn: deps(ix, info, [[x.exampleId, 'stem']]),
    }, typedVariants(surface, hint, normEn(surface) === info.tnorm ? info.variants : [])));
    return { q: applyStemOverride(q, x) };
  }
  return lastNote && last === 'other-plausible-answer' ? { skip: last, note: lastNote } : { skip: last };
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
  for (const x of stemExamples(ix, info, type)) {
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
      explanation: info.phrase && info.phrase.colText
        ? `例句中的 ${surface} 是${GROUP_LABEL[info.group]}(${info.pos})。${phraseNoteZh(info.phrase)}${info.target} 在這個${info.phrase.label}中的意思是「${info.gloss}」。`
        : `例句中的 ${surface} 是${GROUP_LABEL[info.group]}(${info.pos})，意思是「${info.gloss}」。`,
      dedupeGroup: `DG-${x.exampleId}`,
      dependsOn: deps(ix, info, [[x.exampleId, 'stem']]),
    });
    q._next = nextToken(x.en, sp[0][1]);
    return { q: applyStemOverride(q, x) };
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

/* ------------------------------ 1.3.0 實機語音驗收紀錄 ------------------------------ */
/* content/derived-tts-evidence.json：只有 Howard 確認、且 iOS、Android、桌機三類實機 (real=true、非 mock) 都通過的播放文字才算已驗收。
   本檔只影響「同形異音字是否可以產生聽力候選題」；聽力題授權另由 tools/authorize_rules.py 的語音閘門逐題核對。 */
export const TTS_REQUIRED_PLATFORMS = ['ios', 'android', 'desktop'];
export function ttsEvidenceOk(rec) {
  if (!rec || !rec.howardConfirmed || !APPROVERS.has(rec.howardConfirmed.by)) return false;
  const devs = (rec.devices || []).filter(d => d && d.real === true && !d.mock && d.result === 'pass');
  return TTS_REQUIRED_PLATFORMS.every(p => devs.some(d => d.platform === p));
}
export function loadTtsVerified(contentDir) {
  const p = join(contentDir, 'derived-tts-evidence.json');
  const out = new Set();
  if (existsSync(p)) for (const r of loadJSON(p).evidence || []) if (ttsEvidenceOk(r)) out.add(normEn(r.text));
  return out;
}

/* ------------------------------ 主程式 ------------------------------ */
/*
  Remediation A MULT-03 (Howard 2026-12-16 核准維持現行混合策略) 的回歸測試介面：以正式教材建立與 generate() 相同的索引 (不寫檔、不影響建置)，
  讓 tests/unit/derived-rules-d2a.test.mjs 以 fixture 實際執行同類誘答 0、1、2、3、3 個以上及合法誘答不足的情況。
*/
export const __forTests = {
  prepare(contentDir) {
    const rulesDoc = loadJSON(join(contentDir, 'quiz-rules.json'));
    const rules = Object.fromEntries((rulesDoc.rules || []).map(r => [r.ruleId, r.version]));
    const ix = loadApproved(contentDir);
    ix.ttsVerified = loadTtsVerified(contentDir);
    const elig = loadEligibility(contentDir, rulesDoc);
    ix.heldSenses = elig.holdOn ? elig.held : null;
    ix.poolCache = new Map();
    const holdsPath = join(contentDir, 'derived-holds.json');
    const holds = existsSync(holdsPath) ? (loadJSON(holdsPath).holds || []) : [];
    ix.materialReview = new Set(holds.filter(h => h.materialReview).map(h => h.senseId));
    return { ix, rules };
  },
  genWordChoice: (ix, info, rules) => genWordChoice(ix, info, rules),
  genSpelling: (ix, info, rules, listening = false) => genSpelling(ix, info, rules, listening),
  genClozeTyping: (ix, info, rules) => genClozeTyping(ix, info, rules),
  genPos: (ix, info, rules) => genPos(ix, info, rules),
};
export function generate(contentDir) {
  const rulesDoc = loadJSON(join(contentDir, 'quiz-rules.json'));
  const rules = Object.fromEntries((rulesDoc.rules || []).map(r => [r.ruleId, r.version]));
  // 1.4.0：規則改版後，已逐題授權並固定 (derived-pinned.json) 的舊版本題目維持授權時的內容 (rules[].pinnedVersions)
  const pinnedVersions = Object.fromEntries((rulesDoc.rules || []).map(r => [r.ruleId, new Set(r.pinnedVersions || [])]));
  const ix = loadApproved(contentDir);
  ix.ttsVerified = loadTtsVerified(contentDir);         // 1.3.0 LS-HETERONYM
  const elig = loadEligibility(contentDir, rulesDoc);
  ix.heldSenses = elig.holdOn ? elig.held : null;     // G0-1：誘答池也排除暫不出題字義
  ix.poolCache = new Map();
  // 審查暫緩 (content/derived-holds.json)：只能「少出題」，列出的候選題不產生；移除暫緩須 Howard 確認
  const holdsPath = join(contentDir, 'derived-holds.json');
  const holds = new Map(existsSync(holdsPath) ? (loadJSON(holdsPath).holds || []).map(h => [h.questionId, h]) : []);
  // 5.1 D2：教材另案審查中的字義 (審查暫緩 materialReview: true，須附 senseId) 不當中翻英 1.3.0 的誘答 (選取時略過，亂數序列不變)
  ix.materialReview = new Set([...holds.values()].filter(h => h.materialReview).map(h => {
    if (!h.senseId || !h.questionId.includes(h.senseId.replace(/^CEEC108-/, ''))) throw new Error(`審查暫緩 ${h.questionId} 的 materialReview 需要對應的 senseId`);
    return h.senseId;
  }));
  // 5.1b：Howard 決定永久不出的題目 (decision: permanent-exclusion，decidedBy 須為 Howard) 以 howard-excluded 記錄略過原因 (同樣不產生)
  // 5.1b Final：Howard 同意現階段暫不開放的題目 (decision: phase-hold，保留重新審查資格，不是永久排除) 以 howard-phase-hold 記錄
  const holdReason = qid => {
    const h = holds.get(qid);
    if (h.decision === 'permanent-exclusion') {
      if (!APPROVERS.has(h.decidedBy)) throw new Error(`永久不出 ${qid} 不是 Howard 決定`);
      return 'howard-excluded';
    }
    if (h.decision === 'phase-hold') {
      if (!APPROVERS.has(h.decidedBy)) throw new Error(`現階段暫不開放 ${qid} 不是 Howard 決定`);
      return 'howard-phase-hold';
    }
    if (h.decision) throw new Error(`暫緩 ${qid} 的 decision 不明：${h.decision}`);
    return 'review-hold';
  };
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
          skipped.push({ level: n, type: t, senseId: info.senseId, target: info.target, gloss: info.gloss, pos: info.pos, reason: holdReason(r.q.questionId), note: holds.get(r.q.questionId).reasonZh || '' });
          continue;
        }
        if (r.q) {
          applyVariants(r.q);
          if (r.q._expBase !== undefined) { r.q.explanation = r.q._expBase + variantNoteZh(r.q.answerVariants); delete r.q._expBase; }
          const extra = { next: r.q._next }; delete r.q._next;
          byLevel[n][t].push(r.q);
          review.push(reviewRow(r.q, info, r, extra));
        } else skipped.push({ level: n, type: t, senseId: info.senseId, target: info.target, gloss: info.gloss, pos: info.pos, reason: r.skip, note: r.note || '' });
      }
    }
    const m = genMatching(ix, n, rules, elig.gate);
    m.qs = m.qs.filter(q => {
      if (!holds.has(q.questionId)) return true;
      skipped.push({ level: n, type: 'matching', senseId: q.senseId, target: q.pairs[0].en, gloss: q.pairs[0].zh, pos: '', reason: holdReason(q.questionId), note: holds.get(q.questionId).reasonZh || '' });
      return false;
    });
    byLevel[n].matching = m.qs;
    m.qs.forEach(q => review.push(reviewRow(q, ix.infos.find(x => x.senseId === q.senseId), {}, {})));
    m.skips.forEach(([x, reason, note]) => skipped.push({ level: n, type: 'matching', senseId: x.senseId, target: x.target, gloss: x.gloss, pos: x.pos, reason, note: note || '' }));
  }
  assertStemOverridesUsed(ix);   // STEM-OVERRIDE
  // Phase 4：已逐題授權的題目 (content/derived-pinned.json，由 authorize_rules.py 產生) 沿用授權時的內容，
  // 不因新增教材使誘答池或配對分組改變而重新組題；條件：雜湊與授權紀錄相同，且 dependsOn 修訂號全部仍是目前已核准教材的版本。
  const pinPath = join(contentDir, 'derived-pinned.json');
  const authSha = new Map();
  for (const a of rulesDoc.authorized || []) for (const x of a.questions || []) authSha.set(x.questionId, x.sha256);
  const pins = existsSync(pinPath) ? (loadJSON(pinPath).questions || []) : [];
  const pinnedIds = new Set();
  // 1.4.0：固定題稽核 (目前規則重新組題的結果與固定內容比較；只記錄，不改變固定題)
  const generatedById = new Map();
  for (const n of levels) for (const t of DERIVED) for (const q of byLevel[n][t] || []) generatedById.set(q.questionId, q);
  const skipById = new Map();
  for (const x of skipped) skipById.set(`${x.senseId}|${x.type}`, x);
  const pinnedAudit = [];
  for (const q of pins) {
    const verOk = rules[q.ruleId] === q.ruleVersion || (pinnedVersions[q.ruleId] && pinnedVersions[q.ruleId].has(q.ruleVersion));
    if (authSha.get(q.questionId) !== pyHash(q) || holds.has(q.questionId) || !verOk) continue;
    // G0-1：已授權題目若涉及正式暫不出題字義 (含配對 4 組)，不保留 (之後由 build_data 一併排除)
    if (elig.holdOn && [q.senseId, ...(q.pairs || []).map(p => p.senseId)].some(sid => elig.held.has(sid))) continue;
    if (!(q.dependsOn || []).every(d => ix.revs.has(d.id) && ix.revs.get(d.id) === d.revision)) continue;
    const list = (byLevel[q.officialLevel] || {})[q.questionType];
    if (!list) continue;
    const gen = generatedById.get(q.questionId);
    const strip = x => { const { ruleVersion, ...rest } = x; return pyJSON(rest); };
    const sk = gen ? null : skipById.get(`${q.senseId}|${q.questionType}`);
    pinnedAudit.push({ questionId: q.questionId, questionType: q.questionType, pinnedRuleVersion: q.ruleVersion, currentRuleVersion: rules[q.ruleId],
      sha256: authSha.get(q.questionId), regenerated: !!gen, sameContentExceptRuleVersion: gen ? strip(gen) === strip(q) : false,
      sameSha256: gen ? pyHash(gen) === authSha.get(q.questionId) : false,
      changedFields: gen ? [...new Set([...Object.keys(q), ...Object.keys(gen)])].filter(k => k !== 'ruleVersion' && pyJSON(q[k] === undefined ? null : q[k]) !== pyJSON(gen[k] === undefined ? null : gen[k])).sort() : [],
      currentRuleContent: gen && strip(gen) !== strip(q) ? gen : undefined,
      currentRuleSkip: sk ? sk.reason : (gen ? null : 'not-generated'), currentRuleSkipNote: sk ? (sk.note || '') : '' });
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
  return { files, review, skipped, poolStats, ix, levels, elig, pinnedAudit };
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
  if (args['pinned-audit'] && args['pinned-audit'] !== true) {
    const ap = resolve(args['pinned-audit']); mkdirSync(dirname(ap), { recursive: true });
    writeFileSync(ap, JSON.stringify({ format: 'vocab6000-lab/derived-pinned-audit', engineVersion: ENGINE_VERSION, pinned: g.pinnedAudit }, null, 1) + '\n');
    console.log(`固定題稽核 ${g.pinnedAudit.length} 題 → ${ap}`);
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
