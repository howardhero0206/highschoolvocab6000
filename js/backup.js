/* ==========================================================================
   Phase 8：完整備份、還原、合併與安全網
   - 備份格式 vocab6000-lab/progress，formatVersion 6(可匯入 1～6；7 以上請先更新網站)。
   - 新增：網站版本、字庫版本、個人單字本／筆記／標籤(mine)、語音與顯示偏好(prefs)、完整性資訊(integrity)。
   - 不把公開字庫內容存進個人備份；只存詞條 ID／字義 ID 與個人紀錄。
   - 匯入流程：讀檔 → 全部模組先驗證(任何寫入前)→ 預覽 → 合併／覆蓋／取消。
     寫入前自動把目前紀錄存成「匯入前安全備份」(IndexedDB meta safetyBackup)；任何模組寫入失敗都可一鍵還原。
   - 匯出與匯入都只在學生主動操作時於本機進行，不會傳送到任何伺服器。
   ========================================================================== */
import * as store from './store.js';
import { getData } from './data.js';
import { getSettings, importSettings } from './settings.js';
import { esc, icon, fmtNum, fmtTime, toast, modal, downloadJSON } from './ui.js';
import { SITE } from './site.js';
import * as reviewlog from './reviewlog.js';
import * as fcSession from './flashcards/session.js';
import { exportFc, importFc } from './flashcards/fcsettings.js';
import * as srs from './srs/engine.js';
import * as srsSession from './srs/session.js';
import * as qstore from './quiz/qstore.js';
import { exportQz, importQz } from './quiz/qsettings.js';
import * as planner from './planner/pstore.js';
import * as analytics from './analytics/engine.js';
import * as mine from './mine/mstore.js';
import { countMine } from './mine/model.js';
import { exportVoice, importVoice } from './voice.js';
import { lsGet, lsSet, LS_PREFIX } from './store.js';

export const LS_BACKUP_META = LS_PREFIX + 'backupMeta.v1';
export const META_SAFETY = 'safetyBackup';
const DAY = 86400000;
/* Phase 8.1：定期備份提醒預設 7 天(Howard 指定)，學生可改為 14／30 天或關閉；不強制備份 */
export const REMIND_AFTER_DAYS = 7;
export const REMIND_CHOICES = [7, 14, 30, 0];   // 0＝不提醒

/* ------------------------------ 最近備份時間與提醒 ------------------------------ */
export function backupMeta() { const v = lsGet(LS_BACKUP_META, null); return v && typeof v === 'object' ? v : {}; }
function setMeta(patch) { lsSet(LS_BACKUP_META, { ...backupMeta(), ...patch }); }
export function remindDays() { const d = Number(backupMeta().remindDays); return REMIND_CHOICES.includes(d) ? d : REMIND_AFTER_DAYS; }
export function setRemindDays(d) { d = Number(d); if (!REMIND_CHOICES.includes(d)) d = REMIND_AFTER_DAYS; setMeta({ remindDays: d, snoozeUntil: null }); return d; }
export function hasRecords() { return store.allSenseRecs().some(r => r.level > 0 || r.fav) || store.allEntryRecs().some(r => r.fav); }
/* 這台裝置是否已有任何個人學習資料(熟悉度、收藏、測驗、計畫、單字本／筆記／標籤)；用於首次使用的匯入入口與「空白檔案不得覆蓋」保護 */
export function deviceHasData() {
  if (hasRecords()) return true;
  try { if (qstore.counts().attempts > 0) return true; } catch (e) { /* noop */ }
  try { if (planner.isReady() && planner.allPlans().length) return true; } catch (e) { /* noop */ }
  try { if (mine.isReady()) { const c = mine.counts(); if (c.lists || c.notes || c.tagged) return true; } } catch (e) { /* noop */ }
  return false;
}
function firstStudy() { let t = null; store.allSenseRecs().forEach(r => { if (r.firstStudiedAt && (!t || r.firstStudiedAt < t)) t = r.firstStudiedAt; }); return t; }
export function reminderDue(now = Date.now()) {
  if (!hasRecords()) return null;
  const m = backupMeta();
  const every = remindDays();
  if (!every) return null;
  if (m.snoozeUntil && now < m.snoozeUntil) return null;
  const first = firstStudy();
  if (!m.lastExportAt && (!first || now - first < 3 * DAY)) return null;
  if (m.lastExportAt && now - m.lastExportAt < every * DAY) return null;
  return { days: m.lastExportAt ? Math.floor((now - m.lastExportAt) / DAY) : null };
}
export function backupReminderHTML() {
  const r = reminderDue();
  if (!r) return '';
  return `<div class="notice backup-reminder" role="note" data-backup-reminder>${icon('info')}<span>${r.days != null ? `已經 ${fmtNum(r.days)} 天沒有備份學習紀錄了。` : '妳還沒有備份過學習紀錄。'}學習紀錄只存在這個瀏覽器，建議定期匯出備份。</span>
    <span class="backup-reminder-acts"><button type="button" class="btn sm" data-backup-export>${icon('download')}立即備份</button><button type="button" class="btn sm ghost" data-backup-snooze>7 天後再提醒</button><a class="link-btn" href="#/settings?section=privacy">提醒設定</a></span></div>`;
}
export function handleReminderClick(e, rerender) {
  if (e.target.closest('[data-backup-export]')) { doExport().then(() => rerender()).catch(err => { console.error(err); toast('匯出失敗，請到「資料與隱私」再試一次'); }); return true; }
  if (!e.target.closest('[data-backup-snooze]')) return false;
  setMeta({ snoozeUntil: Date.now() + 7 * DAY });
  rerender();
  toast('7 天後再提醒妳備份');
  return true;
}

/* ------------------------------ 首次使用：匯入既有紀錄(Phase 8.1) ------------------------------ */
/* 這台裝置(或主畫面 App)還沒有任何紀錄時，在學習總覽顯示一張小卡片，提供匯入入口；有紀錄或按「我是第一次使用」後就不再出現 */
export function welcomeImportHTML() {
  if (backupMeta().welcomeDismissed || deviceHasData()) return '';
  let app = false;
  try { app = !!((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true); } catch (e) { app = false; }
  return `<section class="card welcome-import" aria-labelledby="h-welcome-import" data-welcome-import>
      <h2 class="welcome-import-title" id="h-welcome-import">${icon('upload')}${app ? '從主畫面開啟：要接續之前的紀錄嗎？' : '要接續之前的學習紀錄嗎？'}</h2>
      <p>如果妳之前已經在其他裝置或瀏覽器使用過 Vocabulary 6000 Lab，可以匯入本站的備份檔，繼續先前的學習進度。</p>
      <p class="section-note">GSAT Vocabulary Lab (學測英文字彙學習平台) 是另一個網站，兩站紀錄互相獨立，它的備份檔不能匯入本站。</p>
      <p class="section-note">${app ? '在 iPhone／iPad 上，主畫面 App 通常和 Safari 網頁版使用不同的儲存空間，' : '不同手機、電腦、瀏覽器，以及網頁版和主畫面 App 的紀錄可能各自獨立，'}本站目前沒有自動跨裝置同步。請先在原本使用的地方「匯出備份」，再在這裡匯入。</p>
      <div class="welcome-import-acts">
        <input type="file" accept="application/json,.json" class="sr-only" tabindex="-1" data-welcome-file aria-label="選擇備份檔">
        <button type="button" class="btn sm primary" data-welcome="import">${icon('upload')}匯入學習紀錄</button>
        <a class="btn sm ghost" href="#/settings?section=privacy">怎麼匯出備份？</a>
        <button type="button" class="link-btn" data-welcome="dismiss">我是第一次使用</button>
      </div>
    </section>`;
}
export function handleWelcomeClick(e, rerender) {
  const b = e.target.closest('[data-welcome]');
  if (!b) return false;
  if (b.dataset.welcome === 'dismiss') { setMeta({ welcomeDismissed: Date.now() }); rerender(); return true; }
  const card = b.closest('[data-welcome-import]');
  const input = card && card.querySelector('[data-welcome-file]');
  if (!input) return true;
  input.onchange = () => { const f = input.files && input.files[0]; input.value = ''; if (f) importFlow(f, () => rerender()); };
  input.click();
  return true;
}

/* ------------------------------ 匯出 ------------------------------ */
async function sha256(text) {
  try {
    if (!(window.crypto && crypto.subtle)) return null;
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  } catch (e) { return null; }
}
export async function buildBackup() {
  const data = getData();
  const obj = store.exportData(data.datasetInfo, getSettings());
  obj.app = { name: SITE.name, version: SITE.version, phase: 8 };
  let logs = [];
  try { logs = await reviewlog.all(); } catch (e) { logs = []; }
  obj.reviewLogs = logs;
  obj.counts.reviewLogs = logs.length;
  obj.flashcardSettings = exportFc();
  fcSession.flush();
  /* Phase 8：未完成的單字卡練習(只有進行中才備份) */
  const fs = fcSession.peek();
  if (fs && fs.status === 'active') obj.flashcardSession = fs;
  srsSession.flush();
  if (srs.isReady()) { obj.srs = srs.exportSrs(); obj.counts.srsStates = obj.srs.states.length; }
  qstore.flushDraft();
  obj.quiz = qstore.exportQuiz();
  obj.quizSettings = exportQz();
  obj.counts.quizAttempts = obj.quiz.attempts.length;
  obj.counts.quizResults = obj.quiz.results.length;
  if (planner.isReady()) { obj.planner = planner.exportPlanner(); obj.counts.studyPlans = obj.planner.plans.length; obj.counts.planDays = obj.planner.days.length; }
  try { await analytics.snapNow(); } catch (e) { /* noop */ }
  if (analytics.astore.isReady()) { obj.analytics = analytics.astore.exportAnalytics(); obj.counts.analyticsDays = obj.analytics.days.length; }
  /* Phase 8(formatVersion 6) */
  if (mine.isReady()) { await mine.flush(); obj.mine = mine.exportMine(); const c = countMine(mine.parseMine(obj.mine)); obj.counts.wordLists = c.lists; obj.counts.notes = c.notes; obj.counts.taggedItems = c.tagged; }
  obj.prefs = { voice: exportVoice() };
  /* 完整性：對備份內容(不含 integrity 本身)計算 SHA-256，匯入時可發現檔案被截斷或修改 */
  const hash = await sha256(JSON.stringify(obj));
  obj.integrity = { algorithm: 'SHA-256', scope: 'JSON.stringify(backup without integrity)', sha256: hash };
  return obj;
}
export async function doExport() {
  const obj = await buildBackup();
  downloadJSON(obj, `vocab6000-lab-backup-${stamp()}.json`);
  setMeta({ lastExportAt: Date.now(), snoozeUntil: null });
  toast(`已匯出備份：${fmtNum(obj.senses.length)} 筆字義紀錄、${fmtNum(obj.reviewLogs.length)} 筆作答紀錄、${fmtNum(obj.quiz.attempts.length)} 份測驗${obj.mine ? `、${fmtNum(obj.counts.wordLists)} 個單字本、${fmtNum(obj.counts.notes)} 則筆記` : ''}`);
  return obj;
}
function stamp() { const d = new Date(); const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; }

/* ------------------------------ 驗證(任何寫入之前) ------------------------------ */
export async function parseBackup(obj) {
  const main = store.parseImport(obj);
  if (!main.ok) return { ok: false, error: main.error };
  const p = {
    ok: true, raw: obj, main,
    logs: reviewlog.parseLogs(obj.reviewLogs),
    srs: srs.parseSrs(obj.srs),
    quiz: qstore.parseQuiz(obj.quiz),
    plan: planner.parsePlanner(obj.planner),
    an: analytics.astore.parseAnalytics(obj.analytics),
    mine: mine.parseMine(obj.mine),
    fcSettings: obj.flashcardSettings && typeof obj.flashcardSettings === 'object' ? obj.flashcardSettings : null,
    qzSettings: obj.quizSettings && typeof obj.quizSettings === 'object' ? obj.quizSettings : null,
    voice: obj.prefs && obj.prefs.voice && typeof obj.prefs.voice === 'object' ? obj.prefs.voice : null,
    fcSession: obj.flashcardSession ? fcSession.sanitizeSession(obj.flashcardSession) : null,
    warnings: [],
  };
  p.invalid = main.invalid + p.logs.invalid + (p.srs.invalid || 0) + (p.quiz.invalid || 0) + (p.plan.invalid || 0) + (p.an.invalid || 0) + (p.mine.invalid || 0);
  /* 完整性檢查：記錄的筆數與實際內容一致；v6 起另驗證 SHA-256 */
  const c = obj.counts || {};
  const chk = [['entries', (obj.entries || []).length], ['senses', (obj.senses || []).length], ['reviewLogs', Array.isArray(obj.reviewLogs) ? obj.reviewLogs.length : null], ['quizAttempts', obj.quiz && Array.isArray(obj.quiz.attempts) ? obj.quiz.attempts.length : null], ['quizResults', obj.quiz && Array.isArray(obj.quiz.results) ? obj.quiz.results.length : null], ['srsStates', obj.srs && Array.isArray(obj.srs.states) ? obj.srs.states.length : null]];
  const bad = chk.filter(([k, n]) => typeof c[k] === 'number' && n != null && c[k] !== n);
  if (bad.length) p.warnings.push('檔案中記錄的筆數和實際內容不一致(可能不完整或被修改過)。');
  p.integrity = 'none';
  if (obj.integrity && typeof obj.integrity === 'object' && typeof obj.integrity.sha256 === 'string') {
    const copy = { ...obj }; delete copy.integrity;
    const h = await sha256(JSON.stringify(copy));
    if (h == null) p.integrity = 'unchecked';
    else if (h === obj.integrity.sha256) p.integrity = 'ok';
    else { p.integrity = 'mismatch'; p.warnings.push('檔案內容和匯出時的檢查碼不符(檔案可能被編輯、截斷或損壞)。仍可匯入，但建議使用原始備份檔。'); }
  }
  const data = getData();
  p.known = main.entries.filter(r => data.byId.has(r.id)).length;
  p.knownS = main.senses.filter(r => data.senseToEntry.has(r.id)).length;
  p.unknown = (main.entries.length - p.known) + (main.senses.length - p.knownS);
  p.mineCounts = p.mine.present ? countMine(p.mine) : null;
  return p;
}

export function previewHTML(p, fileName) {
  const ds = p.main.info.dataset || {};
  const app = p.raw.app || {};
  const nSrsLogs = p.logs.logs.filter(l => l.source === 'srs').length;
  const v = p.main.info.formatVersion;
  const integ = { ok: '檢查碼相符', mismatch: '檢查碼不符', unchecked: '此瀏覽器無法驗證檢查碼', none: v >= 6 ? '沒有檢查碼' : '舊版備份沒有檢查碼(已檢查格式與筆數)' }[p.integrity];
  return `
    <p>檔案「${esc(fileName)}」格式驗證通過。</p>
    <dl class="kv">
      <dt>匯出時間</dt><dd>${esc(p.main.info.exportedAt ? fmtTime(Date.parse(p.main.info.exportedAt)) : '—')}</dd>
      <dt>備份格式</dt><dd>v${esc(String(v))}${app.version ? `(網站 v${esc(String(app.version))})` : app.phase ? `(Phase ${esc(String(app.phase))})` : ''}${ds.dataVersion ? `・字庫 ${esc(String(ds.dataVersion))}` : ''}</dd>
      <dt>完整性</dt><dd data-k="integrity">${esc(integ)}</dd>
      <dt>詞條紀錄</dt><dd>${fmtNum(p.main.entries.length)} 筆(對應目前字庫 ${fmtNum(p.known)} 筆)</dd>
      <dt>字義紀錄</dt><dd>${fmtNum(p.main.senses.length)} 筆(對應目前字庫 ${fmtNum(p.knownS)} 筆)</dd>
      ${p.logs.present ? `<dt>作答紀錄</dt><dd>${fmtNum(p.logs.logs.length)} 筆(單字卡 ${fmtNum(p.logs.logs.length - nSrsLogs)}、智慧複習 ${fmtNum(nSrsLogs)})${p.fcSession ? '・含未完成的單字卡練習' : ''}</dd>` : ''}
      ${p.srs.present ? `<dt>複習排程</dt><dd>${fmtNum(p.srs.states.length)} 個字義${p.srs.session ? '・含未完成的複習' : ''}</dd>` : (v < 2 ? '<dt>複習排程</dt><dd>舊版備份沒有排程，會依作答紀錄自動建立</dd>' : '')}
      ${p.quiz.present ? `<dt>自我測驗</dt><dd>${fmtNum(p.quiz.attempts.length)} 份測驗、${fmtNum(p.quiz.results.length)} 筆作答結果${p.quiz.draft ? '、1 份未交卷的測驗' : ''}</dd>` : (v < 3 ? '<dt>自我測驗</dt><dd>舊版備份沒有測驗紀錄，目前的測驗紀錄會保留</dd>' : '')}
      ${p.plan.present ? `<dt>學習計畫</dt><dd>${fmtNum(p.plan.plans.length)} 個計畫、${fmtNum(p.plan.days.length)} 天的每日任務紀錄</dd>` : (v < 4 ? '<dt>學習計畫</dt><dd>舊版備份沒有學習計畫，目前的計畫會保留</dd>' : '')}
      ${p.an.present ? `<dt>每日熟悉度</dt><dd>${fmtNum(p.an.days.length)} 天的紀錄</dd>` : (v < 5 ? '<dt>每日熟悉度</dt><dd>舊版備份沒有，目前的紀錄會保留</dd>' : '')}
      ${p.mine.present ? `<dt>單字本與筆記</dt><dd>${fmtNum(p.mineCounts.lists)} 個自訂單字本、${fmtNum(p.mineCounts.notes)} 則筆記、${fmtNum(p.mineCounts.tagged)} 個加上標籤的項目</dd>` : (v < 6 ? '<dt>單字本與筆記</dt><dd>舊版備份沒有，目前的單字本、筆記與標籤會保留</dd>' : '')}
      ${p.invalid ? `<dt>略過</dt><dd>${fmtNum(p.invalid)} 筆格式不正確</dd>` : ''}
    </dl>
    ${p.warnings.map(w => `<p class="notice warn">${icon('info')}<span>${esc(w)}</span></p>`).join('')}
    ${p.unknown ? `<p class="section-note">有 ${fmtNum(p.unknown)} 筆紀錄的 ID 不在目前字庫中，仍會保留，待字庫更新後可再次對應。</p>` : ''}
    <div class="radio-list" role="radiogroup" aria-label="匯入方式">
      <label class="radio-item"><input type="radio" name="imode" value="merge" checked><span><span class="t">合併(建議)</span><br><span class="d">同一詞條或字義保留較新的紀錄；作答、測驗與事件以唯一編號去除重複，不會重複累加；複習排程由合併後的作答紀錄重新計算。</span></span></label>
      <label class="radio-item"><input type="radio" name="imode" value="replace"><span><span class="t">完整覆蓋還原</span><br><span class="d">先清除目前的紀錄，再以檔案內容取代。檔案沒有的資料類型(例如舊版備份沒有單字本)會保留目前內容。</span></span></label>
    </div>
    ${p.main.settings || (p.srs.present && p.srs.settings) || p.voice ? '<label class="opt check-line"><input type="checkbox" name="isettings">一併套用檔案中的顯示、語音、單字卡、複習與測驗設定</label>' : ''}
    <p class="section-note">匯入前，網站會先把目前的紀錄自動保存一份「匯入前安全備份」；若匯入結果不如預期，可在「資料與隱私」還原。</p>`;
}

/* ------------------------------ 安全網：匯入前自動備份 ------------------------------ */
function req2p(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function txDone(t) { return new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted')); }); }
export async function saveSafety(reason) {
  const d = store.getDB();
  if (!d) return false;
  try {
    const obj = await buildBackup();
    const t = d.transaction('meta', 'readwrite');
    t.objectStore('meta').put({ key: META_SAFETY, value: { at: Date.now(), reason, siteVersion: SITE.version, data: obj }, updatedAt: Date.now() });
    await txDone(t);
    return true;
  } catch (e) { console.error('[backup] safety', e); return false; }
}
export async function safetyInfo() {
  const d = store.getDB();
  if (!d) return null;
  try { const r = await req2p(d.transaction('meta', 'readonly').objectStore('meta').get(META_SAFETY)); return r && r.value ? { at: r.value.at, reason: r.value.reason, siteVersion: r.value.siteVersion } : null; } catch (e) { return null; }
}
export async function restoreSafety() {
  const d = store.getDB();
  if (!d) return { ok: false, error: '此瀏覽器無法使用 IndexedDB。' };
  let rec = null;
  try { rec = await req2p(d.transaction('meta', 'readonly').objectStore('meta').get(META_SAFETY)); } catch (e) { rec = null; }
  if (!rec || !rec.value || !rec.value.data) return { ok: false, error: '沒有可還原的匯入前安全備份。' };
  const p = await parseBackup(rec.value.data);
  if (!p.ok) return { ok: false, error: p.error };
  const r = await applyBackup(p, 'replace', { settings: true, noSafety: true });
  return { ok: !r.errors.length, errors: r.errors, at: rec.value.at };
}
export async function downloadSafety() {
  const d = store.getDB();
  if (!d) return false;
  try {
    const rec = await req2p(d.transaction('meta', 'readonly').objectStore('meta').get(META_SAFETY));
    if (!rec || !rec.value) return false;
    downloadJSON(rec.value.data, `vocab6000-lab-safety-backup-${stamp()}.json`);
    return true;
  } catch (e) { return false; }
}

/* ------------------------------ 寫入 ------------------------------ */
export async function applyBackup(p, mode, opts = {}) {
  const errors = [];
  const run = async (label, fn) => { try { return await fn(); } catch (e) { console.error('[backup]', label, e); errors.push(label); return null; } };
  /* Phase 8.1：匯入前安全備份必須成功，才開始寫入。
     舊版在安全備份失敗(例如儲存空間不足)時仍繼續匯入；若匯入中途失敗，「還原到匯入前」可能還原到更早一次匯入時的舊安全備份。 */
  let safetySaved = false;
  if (!opts.noSafety) {
    if (store.getDB()) {
      safetySaved = await saveSafety(mode === 'replace' ? '覆蓋還原前' : '合併匯入前');
      if (!safetySaved && !opts.allowNoSafety) return { aborted: 'safety', errors: [], safetySaved: false };
    } else if (!opts.allowNoSafety) return { aborted: 'no-idb', errors: [], safetySaved: false };
  }
  if (mode === 'replace') { srsSession.clear(); srsSession.clearSprint(); }
  const r = await run('熟悉度與收藏', () => store.applyImport(p.main, mode)) || { entries: 0, senses: 0 };
  const nLogs = await run('作答紀錄', () => reviewlog.importLogs(p.logs.logs, mode)) || 0;
  if (opts.settings && p.main.settings) await run('顯示設定', () => importSettings(p.main.settings));
  if (opts.settings && p.fcSettings) await run('單字卡設定', () => importFc(p.fcSettings));
  if (opts.settings && p.voice) await run('語音設定', () => importVoice(p.voice));
  if (p.fcSession && p.fcSession.status === 'active') await run('單字卡進度', () => {
    const cur = fcSession.peek();
    /* 合併時只在目前沒有進行中的練習、或檔案中的進度較新時才還原，避免覆蓋這台裝置正在進行的練習 */
    if (mode === 'replace' || !cur || cur.status !== 'active' || (p.fcSession.updatedAt || 0) > (cur.updatedAt || 0)) fcSession.save(p.fcSession);
  });
  const rs = srs.isReady() ? await run('複習排程', () => srs.applySrsImport(p.srs, mode, { settings: opts.settings, session: true })) : null;
  const qr = p.quiz.present ? await run('自我測驗', () => qstore.applyQuizImport(p.quiz, mode)) : null;
  if (opts.settings && p.qzSettings) await run('測驗設定', () => importQz(p.qzSettings));
  const pr = p.plan.present && planner.isReady() ? await run('學習計畫', () => planner.applyPlannerImport(p.plan, mode)) : null;
  if (p.an.present && analytics.astore.isReady()) await run('每日熟悉度', () => analytics.astore.applyAnalyticsImport(p.an, mode));
  await run('每日熟悉度', () => analytics.snapNow());
  const mr = p.mine.present && mine.isReady() ? await run('單字本、筆記與標籤', () => mine.applyMineImport(p.mine, mode)) : null;
  if (!opts.noSafety) setMeta({ lastImportAt: Date.now() });
  return { errors, r, nLogs, rs, qr, pr, mr, safetySaved };
}

/* 備份檔是否含任何個人學習資料(只看會影響學習進度的內容，不看顯示設定) */
export function fileHasData(p) {
  return p.main.senses.some(r => r.level > 0 || r.fav) || p.main.entries.some(r => r.fav)
    || (p.logs && p.logs.logs.length > 0) || (p.quiz && p.quiz.present && (p.quiz.attempts.length > 0 || p.quiz.results.length > 0))
    || (p.plan && p.plan.present && p.plan.plans.length > 0)
    || !!(p.mine && p.mine.present && p.mineCounts && (p.mineCounts.lists || p.mineCounts.notes || p.mineCounts.tagged));
}
const fileLearned = p => p.main.senses.filter(r => r.level > 0).length;
const currentLearned = () => store.allSenseRecs().filter(r => r.level > 0).length;

/* 完整匯入流程(個人設定頁、資料與隱私使用) */
export async function importFlow(file, onDone) {
  const notice = (title, msg) => modal({ title, html: `<p>${esc(msg)}</p>`, actions: [{ label: '知道了', kind: 'primary', value: true }] });
  if (file.size > 50 * 1024 * 1024) { await notice('無法匯入', '檔案太大(超過 50 MB)，不是本網站的學習紀錄檔。'); return; }
  let obj;
  try { obj = JSON.parse(await file.text()); } catch (e) { await notice('無法匯入', '檔案不是有效的 JSON 格式，目前的學習紀錄沒有任何變更。'); return; }
  let p;
  try { p = await parseBackup(obj); } catch (e) { console.error(e); await notice('無法匯入', '檔案內容無法辨識，目前的學習紀錄沒有任何變更。'); return; }
  if (!p.ok) { await notice('無法匯入', `${p.error}目前的學習紀錄沒有任何變更。`); return; }
  const choice = await modal({
    title: '匯入學習紀錄', html: previewHTML(p, file.name),
    onRender: w => w.querySelector('.modal').classList.add('wide'),
    actions: [
      { label: '取消匯入', kind: 'ghost', value: null },
      { label: '匯入', kind: 'primary', value: w => ({ mode: w.querySelector('input[name="imode"]:checked').value, settings: !!(w.querySelector('input[name="isettings"]') || {}).checked }) },
    ],
  });
  if (!choice) return;
  const fileN = fileLearned(p), curN = currentLearned();
  if (choice.mode === 'replace' && !fileHasData(p) && deviceHasData()) {
    /* Phase 8.1：避免空白資料覆蓋既有紀錄(例如把主畫面 App 剛安裝、還沒有紀錄時匯出的檔案，覆蓋到 Safari 網頁版) */
    await notice('已取消覆蓋', '這個備份檔沒有任何學習紀錄(熟悉度、收藏、作答、測驗、計畫、單字本與筆記都是 0)，覆蓋會清空這台裝置目前的紀錄，所以網站已取消這次覆蓋。目前的學習紀錄沒有任何變更。若只是想合併，請重新匯入並選擇「合併」。');
    return;
  }
  if (choice.mode === 'replace') {
    const fewer = fileN < curN;
    const ok = await modal({
      title: '確定要覆蓋目前紀錄？',
      html: `<p class="notice ${fewer ? 'warn' : ''}" data-k="compare">${icon('info')}<span>這台裝置目前已學習 <strong>${fmtNum(curN)}</strong> 個字義；備份檔中已學習 <strong>${fmtNum(fileN)}</strong> 個字義。${fewer ? '<strong>備份檔的紀錄比目前少，覆蓋後會失去較新的進度；建議改用「合併」。</strong>' : ''}</span></p>
        <p>影響範圍：目前的熟悉度、收藏、學習時間、作答紀錄與複習排程會先被清除，再以檔案內容取代。
        ${p.quiz.present ? '測驗紀錄與錯題本也會被取代。' : '檔案沒有測驗紀錄，目前的測驗紀錄與錯題本會保留。'}
        ${p.plan.present ? '學習計畫也會被取代。' : '檔案沒有學習計畫，目前的計畫會保留。'}
        ${p.an.present ? '每日熟悉度紀錄也會被取代。' : ''}
        ${p.mine.present ? '自訂單字本、筆記與標籤也會被取代。' : '檔案沒有單字本與筆記，目前的內容會保留。'}</p>
        <p><strong>建議先匯出目前的紀錄。</strong>網站也會自動保存一份匯入前安全備份，可在「資料與隱私」還原。</p>`,
      actions: [{ label: '先匯出目前紀錄', kind: '', value: 'export' }, { label: '取消', kind: 'ghost', value: null }, { label: '確定覆蓋', kind: 'danger-solid', value: 'ok' }],
    });
    if (ok === 'export') { await doExport(); return; }
    if (ok !== 'ok') return;
  }
  let res = await applyBackup(p, choice.mode, { settings: choice.settings });
  if (res.aborted === 'no-idb') {
    const go = await modal({
      title: '無法建立匯入前安全備份',
      html: '<p>這個瀏覽器目前無法使用 IndexedDB(例如部分私密瀏覽模式)，網站無法在匯入前自動保存一份安全備份。</p><p><strong>建議先匯出目前的紀錄</strong>，再決定是否繼續匯入。</p>',
      actions: [{ label: '先匯出目前紀錄', kind: '', value: 'export' }, { label: '取消', kind: 'ghost', value: null }, { label: '仍要匯入', kind: 'primary', value: 'go' }],
    });
    if (go === 'export') { await doExport(); return; }
    if (go !== 'go') return;
    res = await applyBackup(p, choice.mode, { settings: choice.settings, allowNoSafety: true });
  }
  if (res.aborted === 'safety') {
    await notice('已取消匯入', '網站在匯入前無法先保存目前紀錄的安全備份(可能是這台裝置的儲存空間不足)。為了保護妳目前的學習紀錄，這次匯入已取消，目前的紀錄沒有任何變更。請先「匯出備份」到其他地方保存，釋放一些儲存空間後再試一次。');
    return;
  }
  if (res.errors.length) {
    const back = await modal({
      title: '部分資料沒有成功匯入',
      html: `<p>以下項目寫入時發生錯誤：${esc(res.errors.join('、'))}。</p><p>可以還原到匯入前的狀態(網站在匯入前已自動備份)，或保留目前結果。</p>`,
      actions: [{ label: '保留目前結果', kind: 'ghost', value: null }, { label: '還原到匯入前', kind: 'primary', value: 'restore' }],
    });
    if (back === 'restore') {
      if (!res.safetySaved) toast('這次匯入前沒有建立安全備份，無法自動還原；請改用先前匯出的備份檔。');
      else { const rr = await restoreSafety(); toast(rr.ok ? '已還原到匯入前的狀態' : `還原失敗：${(rr.errors || [rr.error]).join('、')}`); }
    }
  } else {
    toast(choice.mode === 'replace' ? '已完整覆蓋還原學習紀錄'
      : `已合併：更新 ${fmtNum(res.r.entries)} 筆詞條、${fmtNum(res.r.senses)} 筆字義${res.nLogs ? `、新增 ${fmtNum(res.nLogs)} 筆作答紀錄` : ''}${res.qr && res.qr.attempts ? `、${fmtNum(res.qr.attempts)} 份測驗` : ''}${res.pr && res.pr.plans ? `、${fmtNum(res.pr.plans)} 個學習計畫` : ''}${res.mr && res.mr.changed ? `、${fmtNum(res.mr.changed)} 項單字本／筆記／標籤` : ''}`);
  }
  if (onDone) onDone();
}

/* ------------------------------ 本機資料概況 ------------------------------ */
export async function localOverview() {
  let logs = 0;
  try { logs = await reviewlog.count(); } catch (e) { logs = 0; }
  const qc = qstore.counts();
  const mc = mine.isReady() ? mine.counts() : { lists: 0, notes: 0, tags: 0, tagged: 0 };
  let est = null, persisted = null;
  try { if (navigator.storage && navigator.storage.estimate) est = await navigator.storage.estimate(); } catch (e) { est = null; }
  try { if (navigator.storage && navigator.storage.persisted) persisted = await navigator.storage.persisted(); } catch (e) { persisted = null; }
  return {
    senses: store.allSenseRecs().filter(r => r.level > 0).length,
    favs: store.allEntryRecs().filter(r => r.fav).length + store.allSenseRecs().filter(r => r.fav).length,
    logs, srsStates: srs.isReady() ? srs.allStates().length : 0, attempts: qc.attempts, results: qc.results,
    plans: planner.isReady() ? planner.allPlans().length : 0, lists: mc.lists, notes: mc.notes, tagged: mc.tagged,
    usage: est && est.usage != null ? est.usage : null, quota: est && est.quota != null ? est.quota : null, persisted,
  };
}

/* 清除全部紀錄時一併刪除匯入前安全備份(避免在共用裝置留下紀錄) */
export async function clearSafety() {
  const d = store.getDB();
  if (!d) return;
  try { const t = d.transaction('meta', 'readwrite'); t.objectStore('meta').delete(META_SAFETY); await txDone(t); } catch (e) { /* noop */ }
}
