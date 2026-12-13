/* ==========================================================================
   Phase 5 自我測驗：教師題庫工具(全部在這台裝置的瀏覽器內執行)
   - 匯入 JSON／CSV → 逐題自動檢查 → 預覽 → 存成「本機教師題庫」(只在這台裝置)。
   - 人工審查：學測模擬題、熟字僻義題與本機匯入題，可標記通過／不通過(本機審查決定)。
   - 匯出：本機題庫、審查決定(review-overrides.json)；正式公開題庫的更新必須由教師審查後以 GitHub Pull Request 進行，
     本工具不會、也無法直接修改網站上的公開字庫或題庫。
   ========================================================================== */
import * as qstore from './qstore.js';
import * as bank from './bank.js';
import { esc, icon, fmtNum, fmtTime, toast, modal, downloadJSON } from '../ui.js';
import { TYPE_BY_KEY, QUIZ_TYPES, SOURCE_LABEL, REVIEW_LABEL, VALIDATION_LABEL } from './types.js';
import { validateQuestion, lexiconLookups, exportQuestion, BANK_FORMAT, BANK_FORMAT_VERSION, FIELDS, countWords, MOCK_WORDS } from './validate.js';
import { normEn } from './lang.js';
import { LETTERS, blankHTML, markSpans, senseInfo } from './qview.js';

export const FIELD_DOCS = [
  ['questionId', '必填', '題目 ID，3～80 個英數字、冒號、底線、連字號或句點，同一題庫不可重複(例：T-2027-001)。'],
  ['entryId', '必填', '字庫詞條 ID(例：CEEC108-L1-0002)，可在字庫頁的詞條詳細資料中查到。'],
  ['senseId', '必填', '要測驗的字義 ID(例：R112-0030-O)，必須屬於 entryId 這個詞條。'],
  ['questionType', '必填', '題型 key，教師題建議使用 gsat-mock(學測詞彙模擬)；也可用其他四選一或拼字題型。'],
  ['questionText', '必填', '題幹。gsat-mock 需剛好一個空格(三個以上底線 ___)，原則上 20～25 個英文字。'],
  ['options', '四選一必填', '四個選項。JSON 用陣列；CSV 用 optionA～optionD 四欄。不可重複，詞性應一致。'],
  ['correctAnswer', '必填', '正確答案，必須和其中一個選項完全相同。'],
  ['acceptedAnswers', '拼字題必填', '可接受的答案(含 correctAnswer)。CSV 以「|」分隔。'],
  ['explanation', '建議', '解析：判斷依據、誘答為何不適合。'],
  ['translation', '建議', '題幹的中文翻譯。'],
  ['partOfSpeech', '選填', '答案詞性(例：v.、adj.)。'],
  ['difficulty', '選填', 'B1、B2、C1 或空白；為命題者預估的目標難度，不是官方 CEFR 分級。'],
  ['source', '選填', '匯入時一律記為 teacher-import(教師匯入題)。'],
  ['validationStatus', '自動', '匯入時由系統重新檢查並填入 passed／warning／failed。'],
  ['reviewStatus', '選填', 'pending(待審)、approved(通過)或 rejected(不通過)；只有 approved 的題目會出現在學生測驗中。'],
];
export const REVIEW_CHECKLIST = [
  '答案唯一：只有一個選項在語意、文法上都正確，沒有近義字造成多重正解。',
  '誘答合理：三個誘答與正確答案詞性一致、程度相近，但放入題幹後明顯不通順或語意不合。',
  '選項格式：四個選項不重複，字長、詞形、大小寫沒有讓正確答案特別突出。',
  '詞形正確：時態、語態、單複數、主詞動詞一致；空格前後的冠詞(a／an)不會洩漏答案。',
  '題幹長度與句型：約 20～25 字，不以分詞構句為主要句型，語意自然、線索充分。',
  '難度：以 B2 為主，B1／C1 為輔；難度標示為預估值。',
  '解析與翻譯正確，沒有洩漏或誤導。',
  '不是學測原題，也沒有改寫字庫例句來湊字數。',
];

/* ------------------------------ CSV ------------------------------ */
export function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(x => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(x => x !== '')) rows.push(row);
  return rows;
}
export function csvToQuestions(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) return { questions: [], error: 'CSV 至少需要標題列與一列題目' };
  const head = rows[0].map(h => h.trim());
  const idx = k => head.indexOf(k);
  if (idx('questionId') < 0) return { questions: [], error: '找不到 questionId 欄位(第一列必須是欄位名稱)' };
  const get = (r, k) => { const i = idx(k); return i >= 0 ? (r[i] || '').trim() : ''; };
  const questions = rows.slice(1).map(r => {
    let options = ['optionA', 'optionB', 'optionC', 'optionD'].map(k => get(r, k)).filter(x => x !== '');
    if (!options.length && get(r, 'options')) options = get(r, 'options').split('|').map(x => x.trim()).filter(Boolean);
    const acc = get(r, 'acceptedAnswers');
    return {
      questionId: get(r, 'questionId'), entryId: get(r, 'entryId'), senseId: get(r, 'senseId'), questionType: get(r, 'questionType') || 'gsat-mock',
      questionText: get(r, 'questionText'), options, correctAnswer: get(r, 'correctAnswer'),
      acceptedAnswers: acc ? acc.split('|').map(x => x.trim()).filter(Boolean) : [get(r, 'correctAnswer')].filter(Boolean),
      explanation: get(r, 'explanation'), translation: get(r, 'translation'), partOfSpeech: get(r, 'partOfSpeech'),
      difficulty: get(r, 'difficulty') || null, source: 'teacher-import', validationStatus: null, reviewStatus: get(r, 'reviewStatus') || 'pending',
    };
  });
  return { questions };
}
export function jsonToQuestions(obj) {
  const list = Array.isArray(obj) ? obj : obj && Array.isArray(obj.questions) ? obj.questions : null;
  if (!list) return { questions: [], error: 'JSON 需要是題目陣列，或含有 questions 陣列的物件' };
  return {
    meta: Array.isArray(obj) ? {} : { bankId: obj.bankId, title: obj.title, description: obj.description },
    questions: list.map(q => ({
      ...q,
      options: Array.isArray(q.options) ? q.options.map(o => (o && typeof o === 'object' ? String(o.text || '') : String(o))) : [],
      acceptedAnswers: Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length ? q.acceptedAnswers : (q.correctAnswer ? [q.correctAnswer] : []),
      source: 'teacher-import',
      reviewStatus: ['pending', 'approved', 'rejected'].includes(q.reviewStatus) ? q.reviewStatus : 'pending',
    })),
  };
}
/* 檢查匯入的題目：與既有題庫(已發布模擬題＋本機題庫)比對重複 */
export function checkImport(questions, data, lookups, existing) {
  const seenIds = new Set(existing.map(q => q.questionId));
  const seenContent = new Map();
  existing.forEach(q => seenContent.set(`${q.questionType}|${normEn(q.questionText)}|${normEn(q.correctAnswer)}`, q.questionId));
  return questions.map((q, i) => {
    const v = validateQuestion(q, { data, seenIds, seenContent, ...lookups });
    return { row: i + 1, q: { ...q, validationStatus: v.status }, v };
  });
}

export function createTeacherPanel(root, hooks) {
  const data = hooks.data;
  const lookups = lexiconLookups(data);
  let sec = 'review';
  let preview = null;          // { name, rows, meta }
  let rvFilter = 'pending', rvBank = 'all';
  let rareLoaded = bank.typeLoaded('rare-sense');
  let destroyed = false;
  // Phase 3.2：教師審查頁列出全部級別的學測詞彙模擬題 (學生測驗只載入範圍內的級別)
  if (!bank.mockReady([1, 2, 3, 4, 5, 6])) bank.loadTypes(['gsat-mock']).then(() => { if (!destroyed) render(); }).catch(e => console.error(e));

  function reviewItems() {
    const items = [];
    bank.mockAll().forEach(q => items.push({ q, bankLabel: '學測模擬題(網站)', bankKey: 'mock' }));
    if (rareLoaded) bank.autoQuestionsOf('rare-sense').forEach(q => items.push({ q, bankLabel: '熟字僻義(自動產生，待審)', bankKey: 'rare' }));
    bank.teacherAll().forEach(q => items.push({ q, bankLabel: `本機題庫：${q.bankTitle}`, bankKey: 'local' }));
    return items;
  }
  function overviewHTML() {
    const mf = bank.getManifest();
    const localBanks = qstore.getBanks();
    const pendingRare = bank.pendingAuto().length;
    const mocks = bank.mockAll();
    const rv = Object.keys(qstore.getReviews()).length;
    return `<section class="card fc-sec">
      <h2 class="fc-sec-title">題庫概況</h2>
      <p class="notice">${icon('info', 'icon-sm')}<span>本頁所有操作只存在這台裝置的瀏覽器中，不會修改網站上的公開字庫或題庫。正式題庫更新流程：ChatGPT 編寫及審查 → 依 <code>docs/content-import-guide.md</code> 匯入並通過驗證 → Howard 核准 → 以 Pull Request 發布；本頁的審查決定只供整理參考。</span></p>
      <div class="qz-bank-stats">
        <div class="stat card"><div class="stat-label">正式題庫</div><div class="stat-value">${mf ? fmtNum(Object.values(mf.types).reduce((s, t) => s + t.total, 0)) : '—'}</div><div class="stat-foot">已核准並發布的題目(依題型分級別)</div></div>
        <div class="stat card"><div class="stat-label">學測模擬題</div><div class="stat-value">${fmtNum(mocks.length)}</div><div class="stat-foot">已通過 ${mocks.filter(q => q.reviewStatus === 'approved').length}・待審 ${mocks.filter(q => q.reviewStatus === 'pending').length}</div></div>
        <div class="stat card"><div class="stat-label">熟字僻義(本機待審)</div><div class="stat-value">${fmtNum(pendingRare)}</div><div class="stat-foot">通過審查後才會出題</div></div>
        <div class="stat card"><div class="stat-label">本機題庫</div><div class="stat-value">${fmtNum(localBanks.length)}</div><div class="stat-foot">本機審查決定 ${fmtNum(rv)} 筆</div></div>
      </div>
      ${mf ? `<details class="qz-mf"><summary>各題型題數與略過原因</summary><table class="rv-table qz-table"><thead><tr><th scope="col">題型</th><th scope="col">題數</th><th scope="col">可用</th><th scope="col">待審</th><th scope="col">自動檢查提醒</th></tr></thead><tbody>
        ${Object.entries(mf.types).map(([k, t]) => `<tr><th scope="row">${esc(t.label)}</th><td>${fmtNum(t.total)}</td><td>${fmtNum(t.usable)}</td><td>${fmtNum(t.pending)}</td><td>${fmtNum(t.validation.warning)}</td></tr>`).join('')}
      </tbody></table><p class="fc-hint qz-flow">題型規則：<code>docs/content-import-guide.md</code>、<code>content/quiz-rules.json</code>。</p></details>` : ''}
    </section>`;
  }
  function secTabs() {
    const T = [['review', '人工審查'], ['import', '匯入題庫'], ['export', '匯出'], ['format', '格式與範本']];
    return `<div class="chips qz-bank-tabs" role="group" aria-label="教師題庫功能">${T.map(([k, l]) => `<button type="button" class="chip" data-bsec="${k}" aria-pressed="${sec === k}">${esc(l)}</button>`).join('')}</div>`;
  }
  function questionPreview(q) {
    const opts = (q.options || []).map(o => (typeof o === 'object' ? o.text : o));
    const stem = q.questionType === 'rare-sense' || q.questionType === 'polysemy' || q.questionType === 'pos-choice' ? markSpans(q.questionText, q.spans) : blankHTML(q.questionText);
    return `<p class="qz-sent" lang="en">${stem}</p>
      ${opts.length ? `<ol class="qz-rv-opts">${opts.map((o, i) => `<li class="${normEn(o) === normEn(q.correctAnswer) ? 'ok' : ''}"><span class="qz-letter-badge">${LETTERS[i]}</span><span lang="en">${esc(o)}</span>${normEn(o) === normEn(q.correctAnswer) ? ` ${icon('check', 'icon-sm')}` : ''}</li>`).join('')}</ol>` : `<p>答案：<strong lang="en">${esc(q.correctAnswer)}</strong></p>`}
      ${q.translation ? `<p class="qz-trans">${esc(q.translation)}</p>` : ''}
      ${q.explanation ? `<p class="qz-rv-exp"><strong>解析：</strong>${esc(q.explanation)}</p>` : ''}`;
  }
  function reviewHTML() {
    const all = reviewItems();
    const items = all.filter(x => (rvBank === 'all' || x.bankKey === rvBank) && (rvFilter === 'all' || x.q.reviewStatus === rvFilter));
    const cnt = st => all.filter(x => (rvBank === 'all' || x.bankKey === rvBank) && (st === 'all' || x.q.reviewStatus === st)).length;
    return `<section class="card fc-sec">
      <h2 class="fc-sec-title">人工審查</h2>
      <details class="qz-checklist" open><summary>審查清單(每題逐項確認)</summary><ol>${REVIEW_CHECKLIST.map(c => `<li>${esc(c)}</li>`).join('')}</ol></details>
      <div class="fc-field"><div class="fc-label">題庫</div><div class="chips">
        ${[['all', '全部'], ['mock', '學測模擬題'], ['rare', '熟字僻義'], ['local', '本機題庫']].map(([k, l]) => `<button type="button" class="chip" data-rvbank="${k}" aria-pressed="${rvBank === k}">${esc(l)}</button>`).join('')}
        ${rareLoaded ? '' : `<button type="button" class="btn sm" data-bact="load-rare">${icon('download')}載入熟字僻義待審題</button>`}
      </div></div>
      <div class="fc-field"><div class="fc-label">審查狀態</div><div class="chips">
        ${[['pending', '待審'], ['approved', '已通過'], ['rejected', '未通過'], ['all', '全部']].map(([k, l]) => `<button type="button" class="chip" data-rvf="${k}" aria-pressed="${rvFilter === k}">${esc(l)} <span class="n">${cnt(k)}</span></button>`).join('')}
      </div></div>
    </section>
    <div class="qz-rv-list">${items.length ? items.slice(0, 60).map(({ q, bankLabel }) => {
      const v = validateQuestion(q, { data, ...lookups });
      const si = senseInfo(data, q.senseId);
      const r = bank.reviewOf(q);
      const wc = q.questionType === 'gsat-mock' ? countWords(q.questionText) : null;
      return `<article class="card qz-rv-item" data-qid="${esc(q.questionId)}">
        <div class="qz-card-head"><span class="badge accent">${esc((TYPE_BY_KEY[q.questionType] || {}).label || q.questionType)}</span><span class="badge outline">${esc(q.questionId)}</span><span class="badge">${esc(bankLabel)}</span>
          ${q.difficulty ? `<span class="badge">預估難度 ${esc(q.difficulty)}</span>` : ''}${wc ? `<span class="badge ${wc < MOCK_WORDS.min || wc > MOCK_WORDS.max ? 'warn' : ''}">${wc} 字</span>` : ''}
          <span class="badge ${r.status === 'approved' ? 'accent' : ''}">${esc(REVIEW_LABEL[r.status] || r.status)}${r.by === 'local' ? '(本機)' : r.by === 'published' ? '(已發布)' : ''}</span></div>
        ${si ? `<p class="qz-rv-target">測驗字義：<strong lang="en">${esc(si.word)}</strong>　${esc(si.text)}　<span class="muted">${esc(si.source)}</span></p>` : ''}
        ${questionPreview(q)}
        <div class="qz-rv-auto ${v.status}"><strong>${esc(VALIDATION_LABEL[v.status])}</strong>${v.errors.length || v.warnings.length ? `<ul>${v.errors.map(x => `<li class="bad">${esc(x)}</li>`).join('')}${v.warnings.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          <p class="fc-hint">自動檢查只能找出格式與規則可判斷的問題，無法保證答案唯一，仍需人工確認。</p></div>
        ${q.reviewNote ? `<p class="fc-hint">${icon('info', 'icon-sm')}${esc(q.reviewNote)}</p>` : ''}
        <div class="qz-rv-actions">
          <input class="input qz-rv-note" type="text" maxlength="200" placeholder="審查備註(選填)" value="${esc((r.decision && r.decision.note) || '')}" data-rvnote="${esc(q.questionId)}" aria-label="審查備註">
          <button type="button" class="btn sm ${r.status === 'approved' ? 'primary' : ''}" data-rv="approved" data-qid="${esc(q.questionId)}" ${v.status === 'failed' ? 'disabled title="自動檢查未通過，請先修正題目"' : ''}>${icon('check')}通過</button>
          <button type="button" class="btn sm ${r.status === 'rejected' ? 'danger' : ''}" data-rv="rejected" data-qid="${esc(q.questionId)}">${icon('x')}不通過</button>
          ${r.by === 'local' ? `<button type="button" class="btn sm ghost" data-rv="clear" data-qid="${esc(q.questionId)}">${icon('undo')}撤回本機決定</button>` : ''}
        </div>
      </article>`;
    }).join('') + (items.length > 60 ? `<p class="muted">只顯示前 60 題，請用篩選縮小範圍(共 ${items.length} 題)。</p>` : '') : '<div class="empty-state"><p>沒有符合條件的題目。</p></div>'}</div>`;
  }
  function importHTML() {
    return `<section class="card fc-sec">
      <h2 class="fc-sec-title">匯入題庫(JSON／CSV)</h2>
      <p class="fc-hint">支援本站題庫 JSON(format：${esc(BANK_FORMAT)})、題目陣列 JSON，以及 UTF-8 CSV(欄位見「格式與範本」)。匯入前會逐題檢查：ID 格式、詞條／字義 ID 是否存在且對應、四個選項是否重複、正確答案是否在選項中、題幹空格與字數、與現有題目是否重複。</p>
      <label class="btn"><input type="file" accept=".json,.csv,application/json,text/csv" class="sr-only" data-bimport>${icon('upload')}選擇檔案</label>
    </section>
    ${preview ? previewHTML() : ''}`;
  }
  function previewHTML() {
    const ok = preview.rows.filter(r => r.v.status !== 'failed');
    return `<section class="card fc-sec qz-preview">
      <h2 class="fc-sec-title">匯入預覽：${esc(preview.name)}</h2>
      <p>共 ${preview.rows.length} 題：通過 ${preview.rows.filter(r => r.v.status === 'passed').length}、有提醒 ${preview.rows.filter(r => r.v.status === 'warning').length}、<strong>未通過 ${preview.rows.filter(r => r.v.status === 'failed').length}</strong>(未通過的題目不會匯入)。</p>
      <div class="qz-table-wrap"><table class="rv-table qz-table"><thead><tr><th scope="col">列</th><th scope="col">questionId</th><th scope="col">題型</th><th scope="col">字數</th><th scope="col">檢查結果</th></tr></thead><tbody>
        ${preview.rows.map(r => `<tr class="${r.v.status}"><td>${r.row}</td><td>${esc(r.q.questionId || '')}</td><td>${esc((TYPE_BY_KEY[r.q.questionType] || {}).short || r.q.questionType || '')}</td><td>${r.q.questionType === 'gsat-mock' ? countWords(r.q.questionText) : '—'}</td>
          <td><strong>${esc(VALIDATION_LABEL[r.v.status])}</strong>${r.v.errors.length || r.v.warnings.length ? `<ul>${r.v.errors.map(x => `<li class="bad">${esc(x)}</li>`).join('')}${r.v.warnings.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="qz-row">
        <label class="qz-inline-field grow"><span>題庫名稱</span><input class="input" type="text" maxlength="40" value="${esc(preview.meta.title || preview.name.replace(/\.(json|csv)$/i, ''))}" data-bname></label>
        <button type="button" class="btn primary" data-bact="do-import" ${ok.length ? '' : 'disabled'}>${icon('check')}匯入 ${ok.length} 題到本機題庫</button>
        <button type="button" class="btn ghost" data-bact="cancel-import">取消</button>
      </div>
      <p class="fc-hint">匯入的題目標記為「教師匯入題」，審查狀態沿用檔案(未填寫＝待審)；只有「已通過」的題目會出現在學生測驗中。</p>
    </section>`;
  }
  function exportHTML() {
    const banks = qstore.getBanks();
    return `<section class="card fc-sec">
      <h2 class="fc-sec-title">匯出</h2>
      <div class="qz-export-list">
        <div class="qz-export-item"><div><strong>審查決定(review-overrides.json)</strong><p class="fc-hint qz-flow">包含本機的審查決定，供 Howard 整理後依 <code>docs/content-import-guide.md</code> 的流程更新正式題庫(以 Pull Request 提交)。本機決定不會直接改變其他學生的題庫。</p></div>
          <button type="button" class="btn" data-bact="export-reviews">${icon('download')}匯出審查決定</button></div>
        <div class="qz-export-item"><div><strong>學測模擬題(含目前審查狀態)</strong><p class="fc-hint">匯出網站內建的學測模擬題，審查狀態已套用本機決定。</p></div>
          <button type="button" class="btn" data-bact="export-mock">${icon('download')}匯出模擬題</button></div>
      </div>
    </section>
    <section class="card fc-sec"><h2 class="fc-sec-title">本機題庫(${banks.length})</h2>
      ${banks.length ? `<div class="qz-export-list">${banks.map(b => `<div class="qz-export-item"><div><strong>${esc(b.title || b.bankId)}</strong><p class="fc-hint">${fmtNum(b.questions.length)} 題・匯入於 ${esc(fmtTime(b.importedAt || b.updatedAt))}${b.fileName ? `・來源檔案 ${esc(b.fileName)}` : ''}</p></div>
        <span class="qz-row"><button type="button" class="btn sm" data-bact="export-bank" data-id="${esc(b.bankId)}">${icon('download')}匯出</button><button type="button" class="btn sm ghost fc-danger" data-bact="delete-bank" data-id="${esc(b.bankId)}">${icon('trash')}刪除</button></span></div>`).join('')}</div>` : '<p class="muted">還沒有匯入任何題庫。</p>'}
    </section>`;
  }
  function formatHTML() {
    return `<section class="card fc-sec">
      <h2 class="fc-sec-title">格式與範本</h2>
      <div class="qz-table-wrap"><table class="rv-table qz-table"><thead><tr><th scope="col">欄位</th><th scope="col">必要性</th><th scope="col">說明</th></tr></thead><tbody>
        ${FIELD_DOCS.map(([k, r, d]) => `<tr><th scope="row"><code>${esc(k)}</code></th><td>${esc(r)}</td><td>${esc(d)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="fc-hint qz-flow">題型 key：${QUIZ_TYPES.map(t => `<code>${esc(t.key)}</code>(${esc(t.short)})`).join('、')}。正式題庫格式見 <code>schema/vocabulary-question.schema.json</code> 與 <code>docs/content-import-guide.md</code>。</p>
    </section>`;
  }
  function render() {
    if (destroyed) return;
    root.innerHTML = `${overviewHTML()}${secTabs()}
      <div class="qz-bank-sec">${sec === 'review' ? reviewHTML() : sec === 'import' ? importHTML() : sec === 'export' ? exportHTML() : formatHTML()}</div>`;
  }

  async function readFile(file) {
    const text = await file.text();
    let parsed;
    if (/\.csv$/i.test(file.name) || /^﻿?questionId,/.test(text)) parsed = csvToQuestions(text);
    else {
      let obj;
      try { obj = JSON.parse(text.replace(/^﻿/, '')); } catch (e) { toast('JSON 格式錯誤，無法解析'); return; }
      parsed = jsonToQuestions(obj);
    }
    if (parsed.error) { toast(parsed.error); return; }
    if (!parsed.questions.length) { toast('檔案中沒有題目'); return; }
    if (parsed.questions.length > 2000) { toast('一次最多匯入 2,000 題'); return; }
    const existing = bank.mockAll().concat(bank.teacherAll());
    preview = { name: file.name, meta: parsed.meta || {}, rows: checkImport(parsed.questions, data, lookups, existing) };
    render();
  }
  async function doImport() {
    const ok = preview.rows.filter(r => r.v.status !== 'failed').map(r => ({ ...r.q, source: 'teacher-import', validation: { errors: r.v.errors, warnings: r.v.warnings } }));
    const title = (root.querySelector('[data-bname]') || {}).value || preview.name;
    const b = { bankId: qstore.newId('B'), title: title.trim() || '本機教師題庫', fileName: preview.name, importedAt: Date.now(), format: BANK_FORMAT, formatVersion: BANK_FORMAT_VERSION, questions: ok };
    await qstore.saveBank(b);
    toast(`已匯入 ${ok.length} 題到本機題庫「${b.title}」`);
    preview = null; sec = 'review'; rvBank = 'local'; rvFilter = 'all';
    render();
  }
  async function setReview(qid, status) {
    if (status === 'clear') { await qstore.setReview(qid, null); toast('已撤回本機審查決定'); render(); return; }
    const noteEl = root.querySelector(`[data-rvnote="${CSS.escape(qid)}"]`);
    await qstore.setReview(qid, { reviewStatus: status, note: noteEl ? noteEl.value.trim() : '', reviewer: 'local', reviewedAt: Date.now() });
    toast(status === 'approved' ? '已標記為通過(本機)' : '已標記為不通過(本機)');
    const y = window.scrollY; render(); window.scrollTo(0, y);
  }
  function exportReviews() {
    const decisions = { ...bank.getOverrides() };
    Object.entries(qstore.getReviews()).forEach(([k, v]) => { decisions[k] = { reviewStatus: v.reviewStatus, note: v.note || '', reviewedAt: new Date(v.reviewedAt || Date.now()).toISOString() }; });
    downloadJSON({ format: 'vocab6000-lab/review-decisions', formatVersion: 1, description: '本機教師審查決定。正式題庫請依 docs/content-import-guide.md 以 GitHub Pull Request 更新。', updatedAt: new Date().toISOString(), decisions }, 'review-overrides.json');
    toast(`已匯出 ${Object.keys(decisions).length} 筆審查決定`);
  }
  function exportBankFile(questions, meta, filename) {
    downloadJSON({ format: BANK_FORMAT, formatVersion: BANK_FORMAT_VERSION, ...meta, updatedAt: new Date().toISOString(), count: questions.length, questions: questions.map(exportQuestion) }, filename);
  }

  async function onClick(e) {
    const t = e.target;
    const s = t.closest('[data-bsec]');
    if (s) { sec = s.dataset.bsec; render(); return; }
    const rb = t.closest('[data-rvbank]');
    if (rb) { rvBank = rb.dataset.rvbank; render(); return; }
    const rf = t.closest('[data-rvf]');
    if (rf) { rvFilter = rf.dataset.rvf; render(); return; }
    const rv = t.closest('[data-rv]');
    if (rv && !rv.disabled) { setReview(rv.dataset.qid, rv.dataset.rv); return; }
    const a = t.closest('[data-bact]');
    if (!a || a.disabled) return;
    const act = a.dataset.bact;
    if (act === 'load-rare') {
      a.disabled = true;
      try { await bank.loadTypes(['rare-sense']); rareLoaded = true; rvBank = 'rare'; render(); } catch (err) { toast('載入失敗，請稍後再試'); a.disabled = false; }
    } else if (act === 'do-import') doImport();
    else if (act === 'cancel-import') { preview = null; render(); }
    else if (act === 'export-reviews') exportReviews();
    else if (act === 'export-mock') exportBankFile(bank.mockAll(), { bankId: 'mock-gsat', title: '學測詞彙模擬題' }, 'mock-gsat.json');
    else if (act === 'export-bank') { const b = qstore.getBanks().find(x => x.bankId === a.dataset.id); if (b) exportBankFile(b.questions.map(bank.withReview), { bankId: b.bankId, title: b.title }, `${b.bankId}.json`); }
    else if (act === 'delete-bank') {
      const b = qstore.getBanks().find(x => x.bankId === a.dataset.id);
      if (!b) return;
      const v = await modal({ title: '刪除本機題庫？', html: `<p>「${esc(b.title)}」的 ${b.questions.length} 題會從這台裝置刪除；已作答的測驗紀錄保留(題目快照仍在)。</p>`, actions: [{ label: '取消', value: null }, { label: '刪除', kind: 'danger-solid', value: 'ok' }] });
      if (v === 'ok') { await qstore.deleteBank(b.bankId); toast('已刪除本機題庫'); render(); }
    }
  }
  function onChange(e) {
    const f = e.target.closest('[data-bimport]');
    if (f && f.files && f.files[0]) { readFile(f.files[0]); f.value = ''; }
  }
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  render();
  return { destroy() { destroyed = true; root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); } };
}
