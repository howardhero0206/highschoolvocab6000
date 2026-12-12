/* ==========================================================================
   學習分析：學習成果報告（Phase 7）
   - 報告只在學生按下按鈕時於本機產生；不會自動傳送給開發者或任何第三方，也沒有上傳功能。
   - 不需要、也不會自動填入姓名、班級、座號等個人資料；標題為選填。
   - 格式：A4 列印用 HTML（可用瀏覽器「另存為 PDF」）、CSV（Excel 可開啟，含 UTF-8 BOM）、JSON。
   ========================================================================== */
import { esc, fmtNum } from '../ui.js';
import { LEVEL_NAMES, pctText } from './charts.js';
import { cell as csvCell } from '../tools/csv.js';

export const REPORT_FORMAT = 'gsat-vocabulary-lab/analytics-report';
export const REPORT_VERSION = 1;
export const SECTIONS = Object.freeze([
  { key: 'time', label: '學習時間及學習量' },
  { key: 'mastery', label: '字義掌握情形' },
  { key: 'years', label: '各年度及大題表現' },
  { key: 'quiz', label: '測驗表現' },
  { key: 'srs', label: '智慧複習成果' },
  { key: 'errors', label: '錯題改善' },
  { key: 'plans', label: '學習計畫進度' },
  { key: 'words', label: '建議加強字彙清單' },
]);
const minText = ms => { const m = Math.round((ms || 0) / 60000); return m >= 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分鐘` : `${m} 分鐘`; };

/*
  input：由分析頁組合（全部數字都由紀錄計算）：
  { title, generatedAt, rangeText, scopeText, site:{name,version}, sections:[key],
    act, state, years:[{label, senses, learned, mastered, masteryRate, accuracy, n}], parts:[同], quiz, srs, errors, plans:[…], words:[{word,pos,gloss,reason}] }
  回傳可直接序列化的報告物件
*/
export function buildReport(input) {
  const x = input;
  const S = x.state, A = x.act;
  const metric = (section, metric, value, { denom = null, unit = '', display = null } = {}) => ({ section, metric, value, denominator: denom, unit, display: display != null ? display : (value == null ? '—' : Number.isInteger(value) ? fmtNum(value) : String(value)) });
  const rows = [];
  const want = k => x.sections.includes(k);
  if (want('time')) {
    rows.push(metric('time', '有效學習時間（分鐘）', Math.round(A.timeMs / 60000), { unit: '分鐘', display: minText(A.timeMs) }));
    rows.push(metric('time', '學習天數', A.studyDays, { unit: '天' }));
    rows.push(metric('time', '單字卡評價次數', A.fc.events, { unit: '次' }));
    rows.push(metric('time', '單字卡評價的不同字義', A.fc.senses, { unit: '個' }));
    rows.push(metric('time', '智慧複習次數（正式評價）', A.srs.events, { unit: '次' }));
    rows.push(metric('time', '考前加練次數（不改排程）', A.srs.practice, { unit: '次' }));
    rows.push(metric('time', '測驗題數', A.quiz.questions, { unit: '題' }));
    rows.push(metric('time', '新學字義', A.newSenses, { unit: '個' }));
  }
  if (want('mastery')) {
    rows.push(metric('mastery', '範圍內詞條', S.entries, { unit: '個' }));
    rows.push(metric('mastery', '範圍內字義', S.senses, { unit: '個' }));
    rows.push(metric('mastery', '已學習字義', S.learnedSenses, { denom: S.senses, unit: '個' }));
    rows.push(metric('mastery', '已熟練字義', S.masteredSenses, { denom: S.senses, unit: '個' }));
    rows.push(metric('mastery', '已學習詞條', S.learnedEntries, { denom: S.entries, unit: '個' }));
    rows.push(metric('mastery', '已熟練詞條', S.masteredEntries, { denom: S.entries, unit: '個' }));
    rows.push(metric('mastery', '整體字義掌握率', S.masteryRate, { denom: S.senses, unit: '%', display: pctText(S.masteryRate, 1) }));
    rows.push(metric('mastery', '原題字義掌握率', S.originalRate, { denom: S.kind.original.n, unit: '%', display: pctText(S.originalRate, 1) }));
    rows.push(metric('mastery', '延伸字義掌握率', S.extendedRate, { denom: S.kind.extended.n, unit: '%', display: pctText(S.extendedRate, 1) }));
    S.dist.forEach((n, lv) => rows.push(metric('mastery', `熟悉度：${LEVEL_NAMES[lv]}`, n, { denom: S.senses, unit: '個' })));
  }
  if (want('years')) {
    (x.years || []).forEach(y => {
      rows.push(metric('years', `${y.label}：已學習字義`, y.learned, { denom: y.senses, unit: '個' }));
      rows.push(metric('years', `${y.label}：字義掌握率`, y.masteryRate, { denom: y.senses, unit: '%', display: pctText(y.masteryRate, 1) }));
      rows.push(metric('years', `${y.label}：測驗正確率`, y.accuracy, { denom: y.n, unit: '%', display: y.n ? pctText(y.accuracy, 1) : '沒有作答' }));
    });
    (x.parts || []).forEach(y => {
      rows.push(metric('years', `${y.label}：字義掌握率`, y.masteryRate, { denom: y.senses, unit: '%', display: pctText(y.masteryRate, 1) }));
      rows.push(metric('years', `${y.label}：測驗正確率`, y.accuracy, { denom: y.n, unit: '%', display: y.n ? pctText(y.accuracy, 1) : '沒有作答' }));
    });
  }
  if (want('quiz') && x.quiz) {
    const q = x.quiz;
    rows.push(metric('quiz', '作答結果筆數', q.all.n, { unit: '筆' }));
    rows.push(metric('quiz', '測驗正確率', q.all.accuracy, { denom: q.all.n, unit: '%', display: q.all.n ? pctText(q.all.accuracy, 1) : '沒有作答' }));
    rows.push(metric('quiz', '答錯比例', q.wrongRate, { denom: q.all.n, unit: '%', display: q.all.n ? pctText(q.wrongRate, 1) : '—' }));
    rows.push(metric('quiz', '未作答比例', q.unansweredRate, { denom: q.all.n, unit: '%', display: q.all.n ? pctText(q.unansweredRate, 1) : '—' }));
    rows.push(metric('quiz', '平均每題作答時間（秒）', q.avgMs != null ? Math.round(q.avgMs / 100) / 10 : null, { denom: q.timedQuestions, unit: '秒' }));
    (q.typeRows || []).forEach(t => rows.push(metric('quiz', `題型：${t.label}`, t.accuracy, { denom: t.n, unit: '%', display: pctText(t.accuracy, 1) })));
  }
  if (want('srs') && x.srs) {
    const s = x.srs;
    rows.push(metric('srs', '已排程字義', s.scheduled, { unit: '個' }));
    rows.push(metric('srs', '今天到期', s.dueToday, { unit: '個' }));
    rows.push(metric('srs', '已逾期', s.overdue, { unit: '個' }));
    rows.push(metric('srs', '期間內正式評價', s.n, { unit: '次' }));
    rows.push(metric('srs', '自評回想成功率（Hard／Good／Easy）', s.recall, { denom: s.n, unit: '%', display: s.n ? pctText(s.recall, 1) : '—' }));
    rows.push(metric('srs', '反覆遺忘字義', s.leeches.length, { unit: '個' }));
  }
  if (want('errors') && x.errors) {
    rows.push(metric('errors', '曾答錯的字義', x.errors.total, { unit: '個' }));
    rows.push(metric('errors', '已改善（重測答對或標記已改善）', x.errors.retested + x.errors.improved, { denom: x.errors.total, unit: '個' }));
    rows.push(metric('errors', '錯題改善率', x.errors.rate, { denom: x.errors.total, unit: '%', display: x.errors.total ? pctText(x.errors.rate, 1) : '—' }));
  }
  if (want('plans')) {
    (x.plans || []).forEach(p => {
      rows.push(metric('plans', `${p.name}：第一輪完成`, p.roundDone, { denom: p.total, unit: '個', display: `${fmtNum(p.roundDone)} / ${fmtNum(p.total)}` }));
      rows.push(metric('plans', `${p.name}：已熟練`, p.mastered, { denom: p.total, unit: '個', display: `${fmtNum(p.mastered)} / ${fmtNum(p.total)}` }));
      if (p.taskRate != null) rows.push(metric('plans', `${p.name}：每日任務完成率`, p.taskRate, { denom: p.taskTarget, unit: '%', display: pctText(p.taskRate, 1) }));
    });
  }
  return {
    format: REPORT_FORMAT, version: REPORT_VERSION,
    title: x.title || '', generatedAt: x.generatedAt, range: x.rangeText, scope: x.scopeText, site: x.site,
    sections: x.sections.slice(), metrics: rows, words: want('words') ? (x.words || []) : [],
    privacy: '本報告由學生在自己的瀏覽器中產生，只包含學習統計；未包含姓名、班級等個人資料，也不會自動傳送給任何人。',
  };
}

/* CSV（含 UTF-8 BOM，Excel 可直接開啟） */
export function reportCSV(rep) {
  /* Phase 8.1：與其他 CSV 匯出共用 csv.js（RFC 4180 跳脫＋公式注入防護）；學習計畫名稱是學生自己輸入的文字，舊版沒有防公式注入 */
  const q = csvCell;
  const SEC = Object.fromEntries(SECTIONS.map(s => [s.key, s.label]));
  const lines = [['區塊', '指標', '數值', '分母', '單位', '顯示', '期間'].map(q).join(',')];
  rep.metrics.forEach(m => lines.push([SEC[m.section] || m.section, m.metric, typeof m.value === 'number' && m.unit === '%' ? Math.round(m.value * 10000) / 100 : m.value, m.denominator, m.unit, m.display, rep.range].map(q).join(',')));
  if (rep.words.length) {
    lines.push('');
    lines.push(['區塊', '字詞', '詞性', '中文字義', '字義類型', '年度', '原因'].map(q).join(','));
    rep.words.forEach(w => lines.push([SEC.words, w.word, w.pos, w.gloss, w.kind, w.year, w.reason].map(q).join(',')));
  }
  return '﻿' + lines.join('\r\n');
}

/* A4 列印用 HTML（放在分析頁內預覽，列印時只輸出報告本身） */
export function reportHTML(rep) {
  // 比率與平均值的分母是樣本數，以「（n=…）」標示，不寫成「/ 分母」
  const SAMPLE_UNITS = new Set(['%', '秒']);
  const SEC = Object.fromEntries(SECTIONS.map(s => [s.key, s.label]));
  const by = k => rep.metrics.filter(m => m.section === k);
  const sec = k => {
    const ms = by(k);
    if (k === 'words') {
      if (!rep.sections.includes('words')) return '';
      return `<section class="an-rp-sec"><h2>${esc(SEC.words)}</h2>${rep.words.length ? `<table class="an-rp-table an-rp-words"><thead><tr><th>字詞</th><th>字義</th><th>類型</th><th>原因</th></tr></thead><tbody>${rep.words.map(w => `<tr><td lang="en">${esc(w.word)}</td><td>${esc([w.pos, w.gloss].filter(Boolean).join(' '))}</td><td>${esc(w.kind || '')}${w.year ? `・${esc(String(w.year))}` : ''}</td><td>${esc(w.reason)}</td></tr>`).join('')}</tbody></table>` : '<p>目前沒有符合條件的建議加強字彙。</p>'}</section>`;
    }
    if (!ms.length) return rep.sections.includes(k) ? `<section class="an-rp-sec"><h2>${esc(SEC[k])}</h2><p>這個範圍沒有相關紀錄。</p></section>` : '';
    return `<section class="an-rp-sec"><h2>${esc(SEC[k])}</h2><table class="an-rp-table"><tbody>${ms.map(m => `<tr><th scope="row">${esc(m.metric)}</th><td>${esc(m.display)}${m.denominator != null && !SAMPLE_UNITS.has(m.unit) && !/\//.test(m.display) ? `<span class="an-rp-d"> / ${fmtNum(m.denominator)}</span>` : ''}${m.denominator != null && SAMPLE_UNITS.has(m.unit) ? `<span class="an-rp-d">（n=${fmtNum(m.denominator)}）</span>` : ''}</td></tr>`).join('')}</tbody></table></section>`;
  };
  const gen = new Date(rep.generatedAt);
  const p = v => String(v).padStart(2, '0');
  const genText = `${gen.getFullYear()}/${p(gen.getMonth() + 1)}/${p(gen.getDate())} ${p(gen.getHours())}:${p(gen.getMinutes())}`;
  return `<article class="an-report" aria-label="學習成果報告">
    <header class="an-rp-head">
      <p class="an-rp-eyebrow">${esc(rep.site.name)}・學習成果報告</p>
      <h1>${esc(rep.title || '學習成果報告')}</h1>
      <dl class="an-rp-meta"><dt>期間</dt><dd>${esc(rep.range)}</dd><dt>範圍</dt><dd>${esc(rep.scope)}</dd><dt>產生時間</dt><dd>${esc(genText)}（網站 v${esc(rep.site.version)}）</dd></dl>
    </header>
    ${SECTIONS.map(s => sec(s.key)).join('')}
    <footer class="an-rp-foot"><p>${esc(rep.privacy)}</p><p>說明：「期間」內的數字只計算該期間的活動；熟悉度與掌握率為產生報告當下的狀態。正確率旁的 n 為作答筆數，樣本較少時僅供參考。</p></footer>
  </article>`;
}
