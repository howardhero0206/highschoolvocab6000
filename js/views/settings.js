/* ==========================================================================
   個人設定：外觀與動態效果、字庫顯示、語音、鍵盤操作、
   資料與隱私(本機資料概況、最近備份、完整備份與還原、匯入前安全備份、持久儲存、儲存空間、清除本站紀錄、恢復顯示設定)、
   離線與 App(離線準備狀態、依級別下載／移除離線檔案、檢查與套用更新、安裝方式、修復離線檔案)、
   所有清除動作只針對本站(vocab6000-lab 命名空間)，不使用 localStorage.clear() 或全域快取清除。
   使用指南、意見回饋、熟悉度計算規則、關於本站與版本更新紀錄
   ========================================================================== */
import * as store from '../store.js';
import { getData } from '../data.js';
import { getSettings, setSetting, onSettings, resetDisplaySettings, FONT_SCALES, VIEW_MODES, DISPLAY_OPTIONS } from '../settings.js';
import { computeStats, RULES } from '../progress.js';
import { esc, icon, fmtNum, fmtTime, toast, modal } from '../ui.js';
import { SITE, CREDIT, BRAND_MARK_SVG } from '../site.js';
import { LEVELS, ceecLabel } from '../ids.js';
import * as reviewlog from '../reviewlog.js';
import * as fcSession from '../flashcards/session.js';
import { getFc, setFc, onFc, RATES, REPEATS } from '../flashcards/fcsettings.js';
import * as speech from '../flashcards/speech.js';
import { getVoice, setVoice, onVoice, PITCHES, VOLUMES } from '../voice.js';
import { FC_SHORTCUTS } from './flashcards.js';
import { SRS_SHORTCUTS } from './review.js';
import * as srs from '../srs/engine.js';
import * as srsSession from '../srs/session.js';
import { fmtDateTime as fmtTw } from '../srs/time.js';
import * as qstore from '../quiz/qstore.js';
import { QUIZ_SHORTCUTS } from '../quiz/runner.js';
import * as planner from '../planner/pstore.js';
import * as analytics from '../analytics/engine.js';
import * as mine from '../mine/mstore.js';
import * as backup from '../backup.js';
import * as pwa from '../pwa.js';
import { resetGuide, GUIDE_STEPS, guideState } from '../guide.js';

/* Phase 8：意見回饋網址只接受 Google 表單(未設定時不顯示任何連結) */
export function feedbackUrl() {
  const u = String(SITE.feedbackUrl || '').trim();
  return /^https:\/\/(docs\.google\.com\/forms\/|forms\.gle\/)[^\s"'<>]+$/.test(u) ? u : '';
}
function fmtBytes(n) { if (n == null) return '—'; if (!n) return '0 MB'; if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`; return `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB`; }

const SHORTCUTS = [
  ['/', '跳到搜尋框'],
  ['1～4', '在詞條上：全部字義標記為 不熟悉／模糊印象／大致熟悉／已熟練；在字義上：只標記該字義'],
  ['0', '取消標記(回到尚未學習)'],
  ['F', '收藏／取消收藏目前的詞條或字義'],
  ['Enter', '展開清單列、開啟精簡模式的詞條；在遮罩上按 Enter 顯示答案'],
  ['↑ ↓ 或 J K', '移到上一個／下一個詞條'],
  ['Ctrl／⌘＋Z', '復原上一個熟悉度或收藏變更'],
  ['Esc', '關閉面板或對話框；在搜尋框中清除關鍵字'],
];

const SECTIONS = [
  ['appearance', '外觀'], ['display', '字庫顯示'], ['voice', '語音'], ['privacy', '資料與隱私'], ['offline', '離線與 App'],
  ['guide', '使用指南'], ['feedback', '意見回饋'], ['keys', '鍵盤操作'], ['rules', '熟悉度規則'], ['about', '關於本站'], ['changelog', '版本更新紀錄'],
];
const PRIVACY_POINTS = [
  '本站不需要登入，也不會要求妳提供姓名、班級、Email 或任何個人資料。',
  '學習紀錄儲存在妳目前使用的瀏覽器(IndexedDB 與 localStorage)，不會上傳到任何伺服器。',
  '不同手機、電腦或瀏覽器之間的紀錄不會自動同步。',
  '分享網站網址不會分享妳的學習紀錄。',
  '更換裝置或瀏覽器時，請先匯出備份檔，再到新裝置匯入。',
  '本站與 GSAT Vocabulary Lab 都在 howardhero0206.github.io 網域下，兩站的學習紀錄、離線檔案及備份格式完全分開，在本站清除紀錄或重設離線功能不會影響另一個網站。',
  '但如果在瀏覽器設定中清除「howardhero0206.github.io」的 Cookie 與網站資料，兩個網站的學習紀錄會同時消失，請先分別匯出兩個網站的備份。',
  '無痕(私密)模式關閉後，紀錄通常不會保留。',
  '加入主畫面後，主畫面 App 和瀏覽器是否共用同一份紀錄依裝置而定(iPhone／iPad 的主畫面 App 和 Safari 是分開的)，請以備份檔搬移，並在自己的裝置上確認。建議固定使用同一個學習環境(例如只用主畫面 App)。',
  'iPhone／iPad 的 Safari 網頁版如果有一段時間沒有開啟本站(Apple 公布的規則是使用 Safari 7 天都沒有開啟)，Safari 可能自動清除本站資料；主畫面 App 另外計算使用天數，較不受影響。請至少每週開啟一次並定期備份。',
  '建議使用自己的手機、平板或個人電腦累積學習紀錄。學校共用電腦上的同一個瀏覽器設定檔可能會共用學習紀錄，因此建議只用來臨時查詢單字。',
  '本站沒有廣告、沒有第三方追蹤或分析工具；所有匯出、列印與分享都只在妳按下按鈕時於本機進行。',
  '建議定期匯出備份，並把備份檔存在自己的雲端硬碟或電腦。',
];
const OFFLINE_OK = ['瀏覽分級字庫、搜尋與篩選', '標記熟悉度、收藏、單字本、筆記與標籤', '單字卡與智慧複習(含 FSRS 排程)', '使用已下載題庫的自我測驗、錯題重測', '學習計畫、學習分析與學習報告', '列印講義、CSV／JSON 匯出與完整備份'];
const ONLINE_ONLY = ['第一次開啟網站與下載新版', '尚未下載級別的詳細教材與題庫(第一次使用時自動下載，也可依級別先下載)', '意見回饋表單(若已開放)', '語音朗讀：依裝置而定，部分裝置的語音需要網路'];

export function createSettingsView(root) {
  const data = getData();
  let logCount = null;
  let logSplit = null;
  let ov = null;          // 本機資料概況
  let safety = null;      // 匯入前安全備份資訊
  let off = null;         // 離線檔案狀態
  let log = null;         // 版本更新紀錄
  let busyOffline = '';
  const dlProgress = {};     // 級別 → 下載進度
  const dlFailed = {};       // 級別 → 上次下載未完成
  let destroyed = false;
  function srsText() {
    const ps = srsSession.peek();
    if (!ps) return '目前沒有進行中的複習';
    const t = srsSession.tally(ps);
    return ps.status === 'active' ? `進行中：已完成 ${fmtNum(t.handled)} / ${fmtNum(t.total)} 張(${fmtTime(ps.updatedAt)})` : `上一輪已完成(${fmtTime(ps.finishedAt)})`;
  }
  function migrationText() {
    const m = srs.getMigration();
    if (!srs.isReady()) return srs.getInitError() ? '讀取失敗(原始紀錄未修改)' : '讀取中…';
    if (!m) return '—';
    const st = m.status === 'done' ? '已完成' : m.status === 'failed' ? '失敗，已保留原始紀錄' : m.status;
    return `v${m.version}・${st}${m.finishedAt ? `(${fmtTw(m.finishedAt)})` : ''}`;
  }
  function fcText() {
    const fs = fcSession.peek();
    if (!fs) return '目前沒有進行中的練習';
    const t = fcSession.tally(fs);
    return fs.status === 'active' ? `進行中：已完成 ${fmtNum(t.handled)} / ${fmtNum(t.total)} 張(${fmtTime(fs.updatedAt)})` : `上一輪已完成(${fmtTime(fs.finishedAt)})`;
  }
  async function refreshLogCount() {
    try {
      const all = await reviewlog.all();
      logCount = all.length;
      logSplit = { flash: all.filter(l => l.source === 'flashcards').length, srs: all.filter(l => l.source === 'srs').length };
    } catch (e) { logCount = 0; logSplit = { flash: 0, srs: 0 }; }
    if (destroyed) return;
    const dd = root.querySelector('[data-k="logs"]');
    if (dd) dd.textContent = logText();
    const ds = root.querySelector('[data-k="srs-states"]');
    if (ds) ds.textContent = srsStatesText();
  }
  function logText() {
    if (logCount == null) return '計算中…';
    return `${fmtNum(logCount)} 筆(單字卡 ${fmtNum(logSplit.flash)}、智慧複習 ${fmtNum(logSplit.srs)})`;
  }
  function quizText() {
    const c = qstore.counts();
    const d = qstore.peekDraft();
    return `${fmtNum(c.attempts)} 份測驗、${fmtNum(c.results)} 筆作答結果${d ? '、1 份未交卷' : ''}`;
  }
  function srsStatesText() { return srs.isReady() ? `${fmtNum(srs.allStates().length)} 個字義已排程` : '讀取中…'; }
  async function refreshAsync() {
    try { ov = await backup.localOverview(); } catch (e) { ov = null; }
    try { safety = await backup.safetyInfo(); } catch (e) { safety = null; }
    try { off = await pwa.offlineStatus(); } catch (e) { off = null; }
    if (!log) { try { const r = await fetch('data/changelog.json', { cache: 'no-cache' }); if (r.ok) log = await r.json(); } catch (e) { log = null; } }
    if (!destroyed) paintAsync();
  }
  function paintAsync() {
    const set = (k, html) => { const el = root.querySelector(`[data-async="${k}"]`); if (el) el.innerHTML = html; };
    set('overview', overviewHTML());
    set('safety', safetyHTML());
    set('offline', offlineHTML());
    set('changelog', changelogHTML());
  }

  /* ------------------------------ 資料與隱私 ------------------------------ */
  function overviewHTML() {
    if (!ov) return '<p class="section-note">讀取中…</p>';
    const bm = backup.backupMeta();
    return `<dl class="kv">
      <dt>已學習字義</dt><dd>${fmtNum(ov.senses)}</dd>
      <dt>收藏</dt><dd>${fmtNum(ov.favs)} 項</dd>
      <dt>作答紀錄</dt><dd>${fmtNum(ov.logs)} 筆</dd>
      <dt>複習排程</dt><dd>${fmtNum(ov.srsStates)} 個字義</dd>
      <dt>自我測驗</dt><dd>${fmtNum(ov.attempts)} 份、${fmtNum(ov.results)} 筆作答結果</dd>
      <dt>學習計畫</dt><dd>${fmtNum(ov.plans)} 個</dd>
      <dt>單字本／筆記／標籤</dt><dd>${fmtNum(ov.lists)} 個自訂單字本、${fmtNum(ov.notes)} 則筆記、${fmtNum(ov.tagged)} 個加上標籤的項目</dd>
      <dt>瀏覽器儲存空間</dt><dd data-k="estimate">${ov.usage != null ? `此網域合計約使用 ${fmtBytes(ov.usage)}${ov.quota ? `／可用上限約 ${fmtBytes(ov.quota)}` : ''}(瀏覽器以整個 howardhero0206.github.io 網域計算，包含同網域的其他網站及離線檔案)` : '此瀏覽器不提供'}</dd>
      <dt>持久儲存</dt><dd data-k="persist">${ov.persisted === true ? '已啟用(瀏覽器較不會在空間不足時自動清除，但不能防止手動清除或其他原因造成的遺失)' : ov.persisted === false ? '未啟用(可按下方「申請持久儲存」)' : '此瀏覽器不支援'}</dd>
      <dt>最近一次匯出備份</dt><dd data-k="last-export">${bm.lastExportAt ? fmtTime(bm.lastExportAt) : '尚未備份'}</dd>
      <dt>最近一次匯入</dt><dd>${bm.lastImportAt ? fmtTime(bm.lastImportAt) : '—'}</dd>
    </dl>${lowStorage(ov) ? `<div class="notice warn" data-k="low-storage">${icon('info')}<span>瀏覽器可用空間不多(剩約 ${fmtBytes(ov.quota - ov.usage)})。請先匯出備份，必要時可在「離線與 App」移除不需要的級別離線檔案；空間不足時新的紀錄可能無法寫入。</span></div>` : ''}`;
  }
  function lowStorage(o) { return !!(o && o.quota && o.usage != null && (o.quota - o.usage < 50 * 1048576 || o.usage / o.quota > 0.9)); }
  /* Phase 3：各級別離線資源 (預估容量、下載進度、已下載版本、需要更新、取消、重試、移除) */
  function levelOffline(lv) {
    const items = (off && off.extra && off.extra.items) || [];
    const its = items.filter(x => x.lv === lv);
    const got = its.filter(x => x.cached);
    const mark = off && off.levels ? off.levels[lv] : null;
    const bytes = its.reduce((n, x) => n + x.n, 0);
    const gotBytes = got.reduce((n, x) => n + x.n, 0);
    const state = !its.length ? 'none' : mark && got.length === its.length ? 'done' : mark ? 'update' : got.length ? 'partial' : 'todo';
    return { its, got, mark, bytes, gotBytes, state };
  }
  function levelOfflineHTML(st) {
    const mf = data.manifest && data.manifest.levels ? data.manifest.levels : {};
    let siteBytes = 0;
    const rows = LEVELS.map(lv => {
      const x = levelOffline(lv);
      siteBytes += x.gotBytes;
      const ready = (data.levelStats && data.levelStats[lv] && data.levelStats[lv].approvedSenses) || 0;
      const ver = mf[lv] && mf[lv].contentVersion ? `教材版本 ${esc(mf[lv].contentVersion.slice(0, 7))}${mf[lv].questionBankVersion ? `、題庫版本 ${esc(mf[lv].questionBankVersion.slice(0, 7))}` : ''}` : '';
      const prog = dlProgress[lv];
      const busy = busyOffline === 'L' + lv;
      const desc = !x.its.length ? (ready ? '這個級別沒有額外的離線檔案' : '教材建置中，尚無可下載的離線檔案')
        : busy && prog ? `下載中：${fmtNum(prog.done)} / ${fmtNum(prog.total)} 個檔案(${fmtBytes(prog.bytes)} / ${fmtBytes(prog.totalBytes)})`
        : x.state === 'done' ? `已下載(網站 v${esc(x.mark.version || '')}，${fmtNum(x.its.length)} 個檔案，約 ${fmtBytes(x.bytes)})`
        : x.state === 'update' ? `需要更新：${fmtNum(x.its.length - x.got.length)} 個新檔案尚未下載(已下載 ${fmtBytes(x.gotBytes)}，全部約 ${fmtBytes(x.bytes)})`
        : x.state === 'partial' ? `部分檔案已在使用時自動快取：${fmtNum(x.got.length)} / ${fmtNum(x.its.length)} 個；完整下載約 ${fmtBytes(x.bytes)}`
        : `尚未下載，預估約 ${fmtBytes(x.bytes)}(實際傳輸量經壓縮後通常較小)`;
      const pct = busy && prog && prog.totalBytes ? Math.round(prog.bytes / prog.totalBytes * 100) : null;
      return `<div class="setting" data-level-offline="${lv}" data-state="${x.state}"><div class="setting-text"><div class="setting-title">${esc(ceecLabel(lv))}</div><div class="setting-desc">${desc}${ver && x.its.length ? `<br><span class="muted">${ver}</span>` : ''}</div>${pct != null ? `<div class="dl-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" style="height:6px;border-radius:3px;background:var(--border);margin-top:6px;overflow:hidden"><div style="width:${pct}%;height:100%;background:var(--accent)"></div></div>` : ''}</div>
        <div class="setting-actions wrap">${busy ? `<button type="button" class="btn sm ghost" data-act="cancel-level" data-lv="${lv}">取消</button>` : ''}${!busy && x.its.length && x.state !== 'done' ? `<button type="button" class="btn sm" data-act="dl-level" data-lv="${lv}" ${busyOffline || !st.online ? 'disabled' : ''}>${icon('download')}${x.state === 'update' ? '更新' : x.state === 'partial' && dlFailed[lv] ? '重試' : '下載'}</button>` : ''}${!busy && x.got.length ? `<button type="button" class="btn sm ghost" data-act="rm-level" data-lv="${lv}" ${busyOffline ? 'disabled' : ''}>${icon('trash')}移除</button>` : ''}</div></div>`;
    }).join('');
    const free = ov && ov.quota && ov.usage != null ? ov.quota - ov.usage : null;
    return `<h3 class="about-subhead">分級離線檔案</h3><p class="section-note">核心檔案(網站程式、官方詞條清單、字義摘要)會自動下載；各級別的例句、詳細教材與題庫可依需要先下載或移除。下載中斷或取消時，已驗證的檔案會保留，可再按「下載」繼續。移除只會刪除本站該級別的離線檔案，不會刪除學習紀錄。</p>
      <p class="section-note" data-k="site-offline-bytes">本站已下載的分級離線檔案約 ${fmtBytes(siteBytes)}${free != null ? `；瀏覽器回報此網域剩餘空間約 ${fmtBytes(free)}(與同網域其他網站共用，僅供參考)` : ''}。</p>${rows}`;
  }
  function safetyHTML() {
    if (!safety) return '<p class="section-note">目前沒有匯入前安全備份(匯入學習紀錄時會自動建立)。</p>';
    return `<p>匯入前安全備份：<strong>${esc(fmtTime(safety.at))}</strong>(${esc(safety.reason || '')}，網站 v${esc(safety.siteVersion || '')})</p>
      <div class="setting-actions wrap"><button type="button" class="btn sm" data-act="safety-restore">${icon('undo')}還原到匯入前</button><button type="button" class="btn sm" data-act="safety-download">${icon('download')}下載這份安全備份</button></div>`;
  }

  /* ------------------------------ 離線與 App ------------------------------ */
  function offlineHTML() {
    const st = pwa.state();
    if (!st.supported) return `<div class="notice">${icon('info')}<span>${location.protocol === 'file:' ? '以檔案方式開啟時無法使用離線功能。' : '這個瀏覽器不支援離線功能(Service Worker)，網站仍可正常連線使用。'}</span></div>`;
    const ready = off && off.ready;
    const extra = off ? off.extra : null;
    const statusText = !off ? (st.controlled ? '讀取中…' : '正在準備離線檔案(第一次開啟需要一點時間)…')
      : ready ? `已完成：v${esc(off.version)}，核心檔案 ${fmtNum(off.core.cached)} 個(約 ${fmtBytes(off.core.bytes)})`
      : `未完成：缺少 ${fmtNum(off.missing.length)} 個檔案，請連上網路後按「重新驗證離線檔案」`;
    return `<dl class="kv">
        <dt>網路</dt><dd data-k="net">${st.online ? '已連線' : '離線中'}</dd>
        <dt>離線準備</dt><dd data-k="offline-ready">${statusText}</dd>
        <dt>分級檔案</dt><dd data-k="offline-extra">${extra ? `已下載 ${fmtNum(extra.cached)} / ${fmtNum(extra.total)} 個(${fmtBytes(extra.bytes)})` : '—'}</dd>
        <dt>目前版本</dt><dd>v${esc(SITE.version)}${off && off.build ? `(build ${esc(off.build)})` : ''}</dd>
        ${st.lastInstallError ? `<dt>上次更新</dt><dd>${esc(fmtTime(st.lastInstallError))} 下載新版時沒有完成，已繼續使用目前版本，稍後會自動再試。</dd>` : ''}
      </dl>
      ${off ? levelOfflineHTML(st) : ''}
      <div class="setting"><div class="setting-text"><div class="setting-title">網站更新</div><div class="setting-desc">${st.waiting ? `新版${st.waitingInfo && st.waitingInfo.version ? ` v${esc(st.waitingInfo.version)}` : ''}已準備完成。更新前會先儲存目前的學習進度。` : '網站會在背景檢查新版；下載完成後才會詢問妳是否更新，不會在練習中強制重新整理。'}</div></div>
        <div class="setting-actions wrap">${st.waiting ? `<button type="button" class="btn sm primary" data-act="apply-update">立即更新</button><button type="button" class="btn sm ghost" data-act="whats-new">查看更新內容</button>` : `<button type="button" class="btn sm" data-act="check-update" ${busyOffline || !st.online || !st.registered ? 'disabled' : ''}>${icon('refresh')}${busyOffline === 'check' ? '檢查中…' : '檢查更新'}</button>`}</div></div>
      <div class="offline-cols">
        <div><h3 class="about-subhead">離線時可以使用</h3><ul class="plain-list">${OFFLINE_OK.map(x => `<li>${icon('check', 'icon-sm')}${esc(x)}</li>`).join('')}</ul></div>
        <div><h3 class="about-subhead">需要網路</h3><ul class="plain-list">${ONLINE_ONLY.map(x => `<li>${icon('wifi-off', 'icon-sm')}${esc(x)}</li>`).join('')}</ul></div>
      </div>
      <h3 class="about-subhead">加入主畫面(安裝 App)</h3>
      <div class="notice install-backup" data-install-backup>${icon('info')}<span><strong>安裝前請先備份。</strong>主畫面 App 和瀏覽器的紀錄可能互相獨立(iPhone／iPad 一定是分開的)，本站目前沒有自動跨裝置同步。${st.standalone ? '如果妳之前在瀏覽器學習過，請在原本的瀏覽器匯出備份，再到這裡的「資料與隱私」匯入。' : '請先按「匯出備份」把目前的紀錄存成檔案，安裝後在主畫面 App 的「資料與隱私」匯入。'}之後建議固定使用同一個學習環境。</span>${st.standalone ? '' : `<button type="button" class="btn sm" data-act="export">${icon('download')}匯出備份</button>`}</div>
      ${st.standalone ? '<p>妳目前是從主畫面開啟本站。</p>' : st.canInstall ? `<p><button type="button" class="btn sm primary" data-act="install">${icon('phone')}安裝 Vocab 6000</button></p>` : ''}
      <div class="install-guide">
        <details ${st.platform === 'ios' || st.platform === 'ios-other' ? 'open' : ''}><summary>iPhone／iPad</summary><ol><li>用 Safari 開啟本站(iOS 16.4 以上的 Chrome、Edge 也可以)。</li><li>點「分享」按鈕(方框加向上箭頭)。</li><li>選「加入主畫面」，再點「新增」。</li></ol><p class="section-note">主畫面 App 使用和 Safari 分開的儲存空間(Apple 的設計)，在 Safari 學過的紀錄不會自動出現在 App：請先在 Safari 匯出備份，再到主畫面 App 匯入。</p></details>
        <details ${st.platform === 'android' ? 'open' : ''}><summary>Android</summary><ol><li>用 Chrome 開啟本站。</li><li>點右上角「⋮」選單。</li><li>選「安裝應用程式」或「加到主畫面」。</li></ol></details>
        <details ${st.platform === 'desktop' ? 'open' : ''}><summary>電腦(Chrome／Edge)</summary><ol><li>點網址列右側的「安裝」圖示，或瀏覽器選單中的「安裝 Vocabulary 6000 Lab」。</li><li>安裝後可以從桌面或開始選單開啟。</li></ol><p class="section-note">Firefox 與 macOS Safari 的安裝方式依版本而定；不安裝也能正常使用。</p></details>
      </div>
      <h3 class="about-subhead">遇到問題時</h3>
      <div class="setting"><div class="setting-text"><div class="setting-title">重新驗證離線檔案</div><div class="setting-desc">檢查每個離線檔案是否完整，損壞或缺少的會重新下載(需要網路)。</div></div>
        <div class="setting-actions"><button type="button" class="btn sm" data-act="repair" ${busyOffline || !st.online || !(off) ? 'disabled' : ''}>${icon('refresh')}${busyOffline === 'repair' ? '驗證中…' : '重新驗證'}</button></div></div>
      <div class="setting"><div class="setting-text"><div class="setting-title">重設離線功能</div><div class="setting-desc">移除本站的離線檔案與背景程式後重新載入(需要網路)。只影響離線快取，<strong>不會刪除任何學習紀錄</strong>。</div></div>
        <div class="setting-actions"><button type="button" class="btn sm" data-act="reset-offline" ${st.online ? '' : 'disabled'}>${icon('trash')}重設離線功能</button></div></div>`;
  }

  /* ------------------------------ 版本更新紀錄 ------------------------------ */
  function changelogHTML() {
    const list = log && Array.isArray(log.versions) ? log.versions : null;
    if (!list) return '<p class="section-note">讀取中…(完整內容見專案中的 CHANGELOG.md)</p>';
    return `<ol class="changelog">${list.map(v => `<li><h3 class="about-subhead">${v.version ? `v${esc(v.version)}・` : ''}${esc(v.title || '')}<span class="section-note">　${esc(v.date || '')}</span></h3><ul>${(v.items || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul></li>`).join('')}</ol>`;
  }

  function voiceHTML() {
    const fc = getFc(), v = getVoice();
    const voices = speech.supported() ? speech.voicesFor(fc.accent) : [];
    const tg = (label, key, list, cur, attr) => `<div class="setting"><div class="setting-text"><div class="setting-title">${label}</div></div><div class="setting-actions"><div class="toggle-group sm" role="group" aria-label="${label}">${list.map(([val, l]) => `<button type="button" ${attr}="${key}" data-v="${val}" aria-pressed="${String(cur) === String(val)}">${esc(l)}</button>`).join('')}</div></div></div>`;
    return `${speech.supported() ? '' : `<div class="notice">${icon('info')}<span>這個瀏覽器不支援語音朗讀(Web Speech API)。</span></div>`}
      ${tg('口音', 'accent', [['us', '美式'], ['uk', '英式']], fc.accent, 'data-fcv')}
      <div class="setting"><div class="setting-text"><div class="setting-title" id="lbl-voiceuri">語音</div><div class="setting-desc">裝置上可用的${fc.accent === 'uk' ? '英式' : '美式'}英文語音 ${fmtNum(voices.length)} 種；沒有時會改用其他英文語音。</div></div>
        <div class="setting-actions"><select class="select sm" data-fcv-sel="voiceURI" aria-labelledby="lbl-voiceuri"><option value="">自動選擇</option>${voices.map(x => `<option value="${esc(x.voiceURI)}" ${fc.voiceURI === x.voiceURI ? 'selected' : ''}>${esc(x.name)}(${esc(x.lang)})</option>`).join('')}</select></div></div>
      ${tg('速度', 'rate', RATES.map(r => [r.value, r.label]), fc.rate, 'data-fcv')}
      ${tg('音高', 'pitch', PITCHES.map(r => [r.value, r.label]), v.pitch, 'data-vv')}
      ${tg('音量', 'volume', VOLUMES.map(r => [r.value, r.label]), v.volume, 'data-vv')}
      ${tg('單字重複次數', 'repeat', REPEATS.map(r => [r, `${r} 次`]), fc.repeat, 'data-fcv')}
      <div class="setting"><div class="setting-text"><div class="setting-desc">單字卡、智慧複習、自動朗讀與字庫發音共用這些設定(字庫發音每次只念一次；自我測驗另有自己的語音設定)。實際可用的語音、離線時能否朗讀、關閉螢幕後是否繼續播放，都由裝置與瀏覽器決定。</div></div>
        <div class="setting-actions"><button type="button" class="btn sm" data-act="voice-test" ${speech.supported() ? '' : 'disabled'}>${icon('sound')}試聽</button></div></div>`;
  }

  /* Phase 5.2 (U-06)：設定分組摺疊。預設只展開目前區塊 (網址 ?section= 指定，否則「外觀」)；
     使用者展開的群組在本次瀏覽中保持展開 (設定變更重繪時不會收起)；所有設定仍在原本的區塊，深連結 ?section= 不變。 */
  const sec0 = (/(?:^|[?&])section=([\w-]+)/.exec((location.hash || '').split('?')[1] ? '?' + (location.hash || '').split('?')[1] : '') || [])[1];
  const openFolds = new Set([SECTIONS.some(([k]) => k === sec0) ? sec0 : 'appearance']);
  const foldOpen = k => (openFolds.has(k) ? 'open' : '');
  const foldIcon = icon('chevron', 'set-sum-icon');
  root.addEventListener('toggle', e => {
    const d = e.target;
    if (!d || !d.matches || !d.matches('details.set-fold')) return;
    if (d.open) openFolds.add(d.dataset.setFold); else openFolds.delete(d.dataset.setFold);
    const b = root.querySelector('[data-act="folds-all"]');
    if (b) b.textContent = openFolds.size >= SECTIONS.length ? '全部收合' : '全部展開';
  }, true);

  function render() {
    const st = getSettings();
    const ss = store.getStatus();
    const stats = computeStats(data);
    const storageText = ss.idb && ss.ls ? 'IndexedDB(主要)＋ localStorage(備援)'
      : ss.idb ? 'IndexedDB(localStorage 無法使用)'
      : ss.ls ? 'localStorage(此瀏覽器無法使用 IndexedDB)'
      : '無法儲存(瀏覽器封鎖了網站資料)';
    const sw = (key, title, desc) => `
      <div class="setting">
        <div class="setting-text"><div class="setting-title" id="lbl-${key}">${title}</div><div class="setting-desc">${desc}</div></div>
        <div class="setting-actions"><label class="switch"><input type="checkbox" data-disp="${key}" aria-labelledby="lbl-${key}" ${st[key] ? 'checked' : ''}><span class="track"></span></label></div>
      </div>`;
    const fb = feedbackUrl();
    const g = guideState();

    root.innerHTML = `
    <div class="view settings-view">
      <header class="page-head">
        <h1 class="page-title">個人設定</h1>
        <p class="page-desc">調整外觀、顯示與語音，管理儲存在這個瀏覽器中的學習紀錄與離線功能。</p>
      </header>
      <nav class="set-toc" aria-label="設定項目"><ul>${SECTIONS.map(([k, l]) => `<li><a href="#/settings?section=${k}">${esc(l)}</a></li>`).join('')}</ul>
        <button type="button" class="btn sm ghost set-folds-all" data-act="folds-all">${openFolds.size >= SECTIONS.length ? '全部收合' : '全部展開'}</button></nav>

      <section class="section" data-section="appearance" aria-labelledby="h-appearance">
        <details class="set-fold" data-set-fold="appearance" ${foldOpen('appearance')}><summary class="section-head set-sum"><h2 class="section-title" id="h-appearance" tabindex="-1">外觀</h2>${foldIcon}</summary>
        <div class="card settings-group">
          <div class="setting">
            <div class="setting-text"><div class="setting-title">主題</div><div class="setting-desc">「跟隨系統」會依裝置的淺色／深色設定自動切換。</div></div>
            <div class="setting-actions"><div class="toggle-group" role="group" aria-label="主題">
              ${[['light', '淺色', 'sun'], ['dark', '深色', 'moon'], ['system', '跟隨系統', 'monitor']].map(([v, l, i]) =>
                `<button type="button" data-theme-set="${v}" aria-pressed="${st.theme === v}">${icon(i)}${l}</button>`).join('')}
            </div></div>
          </div>
          <div class="setting">
            <div class="setting-text"><div class="setting-title">字體大小</div><div class="setting-desc">調整全站文字大小，例句與字義會一起縮放。</div>
              <p class="font-preview" aria-hidden="true"><span class="w">abandon</span>　v. 放棄；拋棄</p></div>
            <div class="setting-actions"><div class="toggle-group" role="group" aria-label="字體大小">
              ${FONT_SCALES.map(f => `<button type="button" data-font="${f.key}" aria-pressed="${st.fontScale === f.key}">${f.label}</button>`).join('')}
            </div></div>
          </div>
          <div class="setting">
            <div class="setting-text"><div class="setting-title">動態效果</div><div class="setting-desc">「減少」會關閉卡片翻轉、滑動與展開收合等動畫；「跟隨系統」依裝置的「減少動態效果」設定。</div></div>
            <div class="setting-actions"><div class="toggle-group" role="group" aria-label="動態效果">
              ${[['system', '跟隨系統'], ['reduce', '減少'], ['full', '一般']].map(([v, l]) => `<button type="button" data-motion-set="${v}" aria-pressed="${st.motion === v}">${l}</button>`).join('')}
            </div></div>
          </div>
          <div class="setting">
            <div class="setting-text"><div class="setting-title">首頁學習功能卡片</div><div class="setting-desc">學習總覽上「接續上次瀏覽、學習計畫、智慧複習、測驗、單字卡」等卡片要展開或收合(也可以在首頁直接切換)。</div></div>
            <div class="setting-actions"><div class="toggle-group" role="group" aria-label="首頁學習功能卡片">
              ${[[null, '依裝置'], ['open', '展開'], ['closed', '收合']].map(([v, l]) => `<button type="button" data-home-tools="${v || ''}" aria-pressed="${st.homeTools === v}">${l}</button>`).join('')}
            </div></div>
          </div>
        </div>
      </details></section>

      <section class="section" data-section="display" aria-labelledby="h-display">
        <details class="set-fold" data-set-fold="display" ${foldOpen('display')}><summary class="section-head set-sum"><h2 class="section-title" id="h-display" tabindex="-1">字庫顯示</h2><span class="section-note">也可在字庫頁工具列的「顯示」快速切換。</span>${foldIcon}</summary>
        <div class="card settings-group">
          <div class="setting">
            <div class="setting-text"><div class="setting-title">檢視模式</div><div class="setting-desc">卡片：完整內容；清單：一行一詞、點擊展開；精簡：方格瀏覽、點擊開啟詳細內容。</div></div>
            <div class="setting-actions"><div class="toggle-group" role="group" aria-label="檢視模式">
              ${VIEW_MODES.map(v => `<button type="button" data-view="${v.key}" aria-pressed="${st.viewMode === v.key}">${icon(v.icon)}${v.label}</button>`).join('')}
            </div></div>
          </div>
          ${DISPLAY_OPTIONS.map(o => sw(o.key, o.key === 'expandAll' ? '展開全部(關閉＝收合全部)' : '顯示' + o.label, o.desc)).join('')}
        </div>
      </details></section>

      <section class="section" data-section="voice" aria-labelledby="h-voice">
        <details class="set-fold" data-set-fold="voice" ${foldOpen('voice')}><summary class="section-head set-sum"><h2 class="section-title" id="h-voice" tabindex="-1">語音</h2><span class="section-note">使用瀏覽器內建語音。離線時能否播放，依妳的裝置與所選語音而定。</span>${foldIcon}</summary>
        <div class="card settings-group" data-voice>${voiceHTML()}</div>
      </details></section>

      <section class="section" data-section="privacy" aria-labelledby="h-privacy">
        <details class="set-fold" data-set-fold="privacy" ${foldOpen('privacy')}><summary class="section-head set-sum"><h2 class="section-title" id="h-privacy" tabindex="-1">資料與隱私</h2><span class="section-note">每次標記都會自動儲存在這個瀏覽器</span>${foldIcon}</summary>
        <div class="card settings-group">
          <ul class="privacy-list">${PRIVACY_POINTS.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
        </div>
        <h3 class="my-sub">本機資料概況</h3>
        <div class="card settings-group">
          <dl class="kv">
            <dt>儲存位置</dt><dd>${esc(storageText)}</dd>
            <dt>最後儲存</dt><dd data-k="saved">${fmtTime(ss.lastSavedAt)}</dd>
            <dt>首次學習</dt><dd>${fmtTime(stats.firstStudiedAt)}</dd>
            <dt>最近學習</dt><dd>${fmtTime(stats.lastStudiedAt)}</dd>
            <dt>作答紀錄</dt><dd data-k="logs">${logText()}</dd>
            <dt>單字卡進度</dt><dd data-k="fc-session">${fcText()}</dd>
            <dt>智慧複習排程</dt><dd data-k="srs-states">${srsStatesText()}</dd>
            <dt>智慧複習進度</dt><dd data-k="srs-session">${srsText()}</dd>
            <dt>排程資料遷移</dt><dd data-k="srs-migration">${esc(migrationText())}</dd>
            <dt>自我測驗</dt><dd data-k="quiz">${esc(quizText())}</dd>
          </dl>
          <div data-async="overview">${overviewHTML()}</div>
          ${ss.error ? `<div class="setting"><div class="notice">${icon('info')}<span>${esc(ss.error)}</span></div></div>` : ''}
        </div>
        <h3 class="my-sub">備份與還原</h3>
        <div class="card settings-group">
          <div class="setting">
            <div class="setting-text"><div class="setting-title">匯出完整備份</div><div class="setting-desc">下載一個 JSON 檔，包含熟悉度、收藏、作答紀錄與未完成的練習、複習排程、測驗紀錄與錯題本、學習計畫、每日熟悉度、自訂單字本、筆記、標籤，以及顯示與語音偏好。不含字庫本身，檔案很小。</div></div>
            <div class="setting-actions"><button type="button" class="btn primary" data-act="export">${icon('download')}匯出備份</button></div>
          </div>
          <div class="setting">
            <div class="setting-text"><div class="setting-title"><label for="remind-days">定期備份提醒</label></div><div class="setting-desc">超過設定的天數沒有匯出備份時，在學習總覽顯示一行小提醒(不會強制備份)。本機資料仍可能因清除瀏覽器資料、換手機或裝置故障而遺失，請把備份檔存在自己的雲端硬碟或電腦。</div></div>
            <div class="setting-actions"><select id="remind-days" class="input" data-setting="remind-days">${backup.REMIND_CHOICES.map(d => `<option value="${d}" ${backup.remindDays() === d ? 'selected' : ''}>${d ? `每 ${d} 天${d === backup.REMIND_AFTER_DAYS ? '(預設)' : ''}` : '不提醒'}</option>`).join('')}</select></div>
          </div>
          <div class="setting">
            <div class="setting-text"><div class="setting-title">匯入還原</div><div class="setting-desc">選擇先前匯出的備份檔(也可匯入 Phase 2～7 的舊版備份)。會先檢查格式、版本與完整性並顯示預覽，再選擇「合併」或「完整覆蓋」；也可以直接取消。</div></div>
            <div class="setting-actions">
              <input type="file" accept="application/json,.json" id="import-file" class="sr-only" tabindex="-1" aria-label="選擇要匯入的備份檔">
              <button type="button" class="btn" data-act="import">${icon('upload')}匯入備份</button>
            </div>
          </div>
          <div class="setting"><div class="setting-text" data-async="safety">${safetyHTML()}</div></div>
          <div class="setting">
            <div class="setting-text"><div class="setting-title">申請持久儲存</div><div class="setting-desc">請瀏覽器盡量不要在空間不足時自動清除本站資料。是否同意由瀏覽器決定，即使同意也不能取代備份。</div></div>
            <div class="setting-actions"><button type="button" class="btn sm" data-act="persist">${icon('shield')}申請</button></div>
          </div>
        </div>
        <h3 class="my-sub">重設</h3>
        <div class="card settings-group">
          <div class="setting">
            <div class="setting-text"><div class="setting-title">恢復預設顯示設定</div><div class="setting-desc">主題、字體、字庫顯示選項、動態效果與首頁卡片收合恢復預設；<strong>不會</strong>影響任何學習紀錄。</div></div>
            <div class="setting-actions"><button type="button" class="btn sm" data-act="reset-display">${icon('refresh')}恢復預設</button></div>
          </div>
          <div class="setting">
            <div class="setting-text"><div class="setting-title">由作答紀錄重新建立複習排程</div><div class="setting-desc">依目前所有作答紀錄重新計算每個字義的排程(可重複執行，不會刪除任何紀錄)。一般情況不需要使用。</div></div>
            <div class="setting-actions"><button type="button" class="btn sm" data-act="srs-rebuild" ${srs.isReady() ? '' : 'disabled'}>${icon('refresh')}重新建立</button></div>
          </div>
          <div class="setting">
            <div class="setting-text"><div class="setting-title">清除全部學習紀錄</div><div class="setting-desc">刪除這個瀏覽器中所有熟悉度、收藏、學習時間、作答紀錄、複習排程、練習進度、測驗紀錄、錯題本、學習計畫、每日熟悉度、自訂單字本、筆記、標籤與匯入前安全備份；需要兩次確認，無法復原。顯示與語音設定會保留。</div></div>
            <div class="setting-actions"><button type="button" class="btn danger" data-act="clear">${icon('trash')}清除紀錄</button></div>
          </div>
        </div>
      </details></section>

      <section class="section" data-section="offline" aria-labelledby="h-offline">
        <details class="set-fold" data-set-fold="offline" ${foldOpen('offline')}><summary class="section-head set-sum"><h2 class="section-title" id="h-offline" tabindex="-1">離線與 App</h2><span class="section-note">第一次完整載入後，大部分功能不需要網路</span>${foldIcon}</summary>
        <div class="card settings-group" data-async="offline">${offlineHTML()}</div>
      </details></section>

      <section class="section" data-section="guide" aria-labelledby="h-guide-set">
        <details class="set-fold" data-set-fold="guide" ${foldOpen('guide')}><summary class="section-head set-sum"><h2 class="section-title" id="h-guide-set" tabindex="-1">使用指南</h2>${foldIcon}</summary>
        <div class="card settings-group">
          <ol class="guide-list">${GUIDE_STEPS.map(s => `<li><a href="${esc(s.href)}"><strong>${esc(s.title)}</strong></a><br><span class="section-note">${esc(s.text)}</span></li>`).join('')}</ol>
          <div class="setting"><div class="setting-text"><div class="setting-desc">${g.done ? '新手指南已關閉。' : `新手指南顯示在學習總覽(目前第 ${g.step + 1} 步)。`}</div></div>
            <div class="setting-actions"><button type="button" class="btn sm" data-act="guide-reset">${icon('refresh')}在首頁重新顯示新手指南</button></div></div>
        </div>
      </details></section>

      <section class="section" data-section="feedback" aria-labelledby="h-feedback">
        <details class="set-fold" data-set-fold="feedback" ${foldOpen('feedback')}><summary class="section-head set-sum"><h2 class="section-title" id="h-feedback" tabindex="-1">意見回饋</h2>${foldIcon}</summary>
        <div class="card settings-group">
          ${fb ? `<div class="setting"><div class="setting-text"><div class="setting-title">填寫意見回饋</div><div class="setting-desc">表單由 Google 表單提供，會在新視窗開啟。網站不會自動附上妳的任何學習紀錄。</div></div>
            <div class="setting-actions"><a class="btn sm primary" href="${esc(fb)}" target="_blank" rel="noopener noreferrer">${icon('external')}開啟表單</a></div></div>`
            : '<p class="section-note">意見回饋表單尚未開放。開放後會在這裡出現連結。</p>'}
          <div class="setting"><div class="setting-text"><div class="setting-title">問題回報資訊</div><div class="setting-desc">產生一段文字，方便回報問題時貼上。預設只有網站版本與目前功能；勾選後才會加入其他資訊，內容只會複製到剪貼簿，不會自動傳送。</div>
              <label class="opt"><input type="checkbox" data-diag="device">加入瀏覽器與裝置類型</label>
              <label class="opt"><input type="checkbox" data-diag="counts">加入學習紀錄的數量摘要(不含內容)</label></div>
            <div class="setting-actions"><button type="button" class="btn sm" data-act="diag">${icon('copy')}產生並複製</button></div></div>
        </div>
      </details></section>

      <section class="section" data-section="keys" aria-labelledby="h-keys">
        <details class="set-fold" data-set-fold="keys" ${foldOpen('keys')}><summary class="section-head set-sum"><h2 class="section-title" id="h-keys" tabindex="-1">鍵盤操作</h2><span class="section-note">字庫頁：以 Tab 移到詞條或字義後使用</span>${foldIcon}</summary>
        <div class="card settings-group">
          <dl class="kv keys">${SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl>
          <h3 class="about-subhead" id="h-fc-keys">單字卡</h3>
          <dl class="kv keys" aria-labelledby="h-fc-keys" data-k="fc-keys">${FC_SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl>
          <h3 class="about-subhead" id="h-rv-keys">智慧複習</h3>
          <dl class="kv keys" aria-labelledby="h-rv-keys" data-k="rv-keys">${SRS_SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl>
          <h3 class="about-subhead" id="h-qz-keys">自我測驗</h3>
          <dl class="kv keys" aria-labelledby="h-qz-keys" data-k="qz-keys">${QUIZ_SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl>
        </div>
      </details></section>

      <section class="section" data-section="rules" aria-labelledby="h-rules">
        <details class="set-fold" data-set-fold="rules" ${foldOpen('rules')}><summary class="section-head set-sum"><h2 class="section-title" id="h-rules" tabindex="-1">熟悉度計算規則</h2>${foldIcon}</summary>
        <div class="card rules"><ol>${RULES.map(r => `<li>${esc(r)}</li>`).join('')}</ol></div>
      </details></section>

      <section class="section about" data-section="about" aria-labelledby="h-about">
        <details class="set-fold" data-set-fold="about" ${foldOpen('about')}><summary class="section-head set-sum"><h2 class="section-title" id="h-about" tabindex="-1">關於本站</h2>${foldIcon}</summary>
        <div class="card settings-group about-card">
          <div class="about-head">
            <span class="brand-mark" aria-hidden="true">${BRAND_MARK_SVG}</span>
            <div class="about-title">
              <div class="about-name" lang="en">${esc(SITE.name)}</div>
              <div class="about-sub">${esc(SITE.nameZh)}${SITE.beta ? ' <span class="beta-tag" lang="en" title="公開測試中">Beta</span>' : ''}</div>
            </div>
          </div>
          <p class="about-intro" data-k="intro">${esc(SITE.intro)}</p>
          <p class="about-motto" lang="en">${esc(CREDIT.motto)}</p>
          <dl class="kv about-kv">
            <dt>開發者</dt><dd lang="en" data-k="author">${esc(CREDIT.author)}</dd>
            <dt>學校</dt><dd lang="en" data-k="school">${esc(CREDIT.school)}</dd>
            <dt>目前版本</dt><dd data-k="site-version">v${esc(SITE.version)}(${esc(SITE.phase)})</dd>
            <dt>更新日期</dt><dd>${esc(SITE.releasedAt)}</dd>
          </dl>
          <h3 class="about-subhead" id="h-data">字庫資訊</h3>
          <dl class="kv about-kv" aria-labelledby="h-data">
            <dt>字彙來源</dt><dd>大考中心高中英文參考詞彙表(111 學年度起適用)，Level 1～6</dd>
            <dt>官方詞條</dt><dd data-k="official">${fmtNum(data.counts.official)}</dd>
            <dt>已完成教材詞條</dt><dd data-k="complete">${fmtNum(data.counts.completeEntries)}</dd>
            <dt>已核准字義</dt><dd data-k="approved">${fmtNum(data.counts.approvedSenses)}</dd>
            <dt>已核准題目</dt><dd data-k="questions">${fmtNum(Number(((data.manifest || {}).counts || {}).approvedQuestions || 0))}</dd>
            <dt>字庫資料版本</dt><dd>${esc(data.dataVersion || '—')}(資料結構 ${esc(data.schemaVersion || '—')})</dd>
            <dt>教材審查</dt><dd>中文字義、例句、翻譯、搭配詞及題目由 ChatGPT 編寫及審查，經 Howard 核准後才會開放學習及測驗</dd>
          </dl>
          <h3 class="about-subhead">主要功能</h3>
          <p class="section-note">分級字庫搜尋與篩選、字義熟悉度與收藏、單字卡、智慧間隔複習(FSRS)、自我測驗與錯題本、學習計畫、學習分析、我的單字本(智慧單字本、筆記、標籤)、學測對照、列印講義、自動朗讀、完整備份還原、加入主畫面與離線使用。</p>
          <p class="section-note">相關說明：<a href="#/settings?section=guide">使用指南</a>・<a href="#/settings?section=privacy">資料與隱私</a>・<a href="#/settings?section=changelog">版本更新紀錄</a>${fb ? `・<a href="${esc(fb)}" target="_blank" rel="noopener noreferrer">意見回饋</a>` : ''}</p>
          <p class="section-note">目前以 Chromium 瀏覽器完成自動化測試；Safari、Firefox 與各款手機仍在實際使用中確認，若發現問題歡迎回饋。</p>
        </div>
      </details></section>

      <section class="section" data-section="changelog" aria-labelledby="h-changelog">
        <details class="set-fold" data-set-fold="changelog" ${foldOpen('changelog')}><summary class="section-head set-sum"><h2 class="section-title" id="h-changelog" tabindex="-1">版本更新紀錄</h2>${foldIcon}</summary>
        <div class="card settings-group" data-async="changelog">${changelogHTML()}</div>
      </details></section>
    </div>`;
  }

  async function doClear() {
    const first = await modal({
      title: '清除所有學習紀錄？',
      html: `<p>將刪除這個瀏覽器中所有熟悉度、收藏、學習時間、最近瀏覽位置、作答紀錄、複習排程、練習進度、測驗紀錄、錯題本、學習計畫、每日熟悉度、自訂單字本、筆記、標籤與匯入前安全備份，<strong>無法復原</strong>。建議先匯出備份。</p>`,
      actions: [{ label: '先匯出備份', kind: '', value: 'export' }, { label: '取消', kind: 'ghost', value: null }, { label: '繼續', kind: 'danger-solid', value: 'next' }],
    });
    if (first === 'export') { await backup.doExport(); return; }
    if (first !== 'next') return;
    const second = await modal({
      title: '再次確認',
      html: `<p>請在下方輸入「清除」兩個字，確認要刪除全部學習紀錄。</p>
        <label class="sr-only" for="confirm-clear">確認文字</label>
        <input class="input" id="confirm-clear" autocomplete="off" placeholder="清除">
        <p class="field-error" id="confirm-err" hidden>請輸入「清除」才能繼續。</p>`,
      onRender: w => { const i = w.querySelector('#confirm-clear'); setTimeout(() => i.focus(), 0); },
      actions: [
        { label: '取消', kind: 'ghost', value: null },
        { label: '確定清除', kind: 'danger-solid', value: w => {
          if (w.querySelector('#confirm-clear').value.trim() === '清除') return 'ok';
          w.querySelector('#confirm-err').hidden = false;
          return undefined;
        } },
      ],
    });
    if (second !== 'ok') return;
    await reviewlog.clearAll();
    fcSession.clear();
    try { await srs.clearAll(); } catch (e) { console.error(e); }
    try { await qstore.clearAll(); } catch (e) { console.error(e); }
    try { await planner.clearAll(); } catch (e) { console.error(e); }
    try { await analytics.astore.clearAll(); } catch (e) { console.error(e); }
    try { await mine.clearAll(); } catch (e) { console.error(e); }
    try { await backup.clearSafety(); } catch (e) { console.error(e); }
    await store.clearAll();
    toast('已清除所有學習紀錄');
    render();
    refreshLogCount();
    refreshAsync();
  }
  async function doRebuild(btn) {
    btn.disabled = true;
    try {
      const r = await srs.rebuildAll();
      toast(`已依 ${fmtNum(r.logs)} 筆作答紀錄重新建立 ${fmtNum(r.senses)} 個字義的排程(變更 ${fmtNum(r.changed)} 個)`);
    } catch (e) { toast('重新建立失敗，原有排程沒有變更'); }
    btn.disabled = false;
    render();
    refreshAsync();
  }
  async function diagText(opts) {
    const st = pwa.state();
    const lines = [`Vocabulary 6000 Lab 問題回報資訊`, `網站版本：v${SITE.version}(${SITE.phase})`, `字庫資料版本：${data.dataVersion || '—'}`, `離線功能：${st.supported ? (off && off.ready ? `已完成(build ${off.build})` : '未完成') : '不支援'}`, `從主畫面開啟：${st.standalone ? '是' : '否'}`, `目前頁面：${(location.hash || '#/').split('?')[0]}`];
    if (opts.device) lines.push(`瀏覽器：${navigator.userAgent}`, `螢幕寬度：${window.innerWidth}px`);
    if (opts.counts && ov) lines.push(`已學習字義：${ov.senses}、作答紀錄：${ov.logs}、測驗：${ov.attempts}、單字本：${ov.lists}、筆記：${ov.notes}`);
    lines.push('(以上內容只在妳貼上時才會分享)');
    return lines.join('\n');
  }
  async function runOffline(kind, fn, okMsg) {
    busyOffline = kind; paintAsync();
    try { const r = await fn(); toast(r && r.ok === false ? `有 ${fmtNum(r.failed || 0)} 個檔案沒有完成，請確認網路後再試` : okMsg); }
    catch (e) { toast('目前無法完成，請確認網路連線後再試'); }
    busyOffline = ''; await refreshAsync();
  }

  async function onClick(e) {
    const t = e.target.closest('[data-theme-set]');
    if (t) return; // 由全站監聽處理
    const f = e.target.closest('button[data-font]');
    if (f) { setSetting('fontScale', f.dataset.font); return; }
    const v = e.target.closest('button[data-view]');
    if (v) { setSetting('viewMode', v.dataset.view); return; }
    const mo = e.target.closest('button[data-motion-set]');
    if (mo) { setSetting('motion', mo.dataset.motionSet); return; }
    const ht = e.target.closest('button[data-home-tools]');
    if (ht) { setSetting('homeTools', ht.dataset.homeTools || null); return; }
    const fv = e.target.closest('button[data-fcv]');
    if (fv) { const k = fv.dataset.fcv; const val = k === 'accent' ? fv.dataset.v : Number(fv.dataset.v); setFc(k, val); if (k === 'accent') setFc('voiceURI', ''); return; }
    const vv = e.target.closest('button[data-vv]');
    if (vv) { setVoice(vv.dataset.vv, Number(vv.dataset.v)); return; }
    const a = e.target.closest('[data-act]');
    if (!a || a.disabled) return;
    const act = a.dataset.act;
    if (act === 'folds-all') {
      const all = openFolds.size < SECTIONS.length;
      SECTIONS.forEach(([k]) => { if (all) openFolds.add(k); else openFolds.delete(k); });
      root.querySelectorAll('details.set-fold').forEach(d => { d.open = all; });
      a.textContent = all ? '全部收合' : '全部展開';
      return;
    }
    if (act === 'export') { await backup.doExport(); refreshAsync(); }
    if (act === 'import') root.querySelector('#import-file').click();
    if (act === 'clear') doClear();
    if (act === 'srs-rebuild') doRebuild(a);
    if (act === 'safety-restore') {
      const ok = await modal({ title: '還原到匯入前？', html: `<p>目前的學習紀錄會被「匯入前安全備份」(${esc(safety ? fmtTime(safety.at) : '')})取代。建議先匯出目前的紀錄。</p>`, actions: [{ label: '先匯出目前紀錄', value: 'export' }, { label: '取消', kind: 'ghost', value: null }, { label: '確定還原', kind: 'danger-solid', value: 'ok' }] });
      if (ok === 'export') { await backup.doExport(); return; }
      if (ok !== 'ok') return;
      const r = await backup.restoreSafety();
      toast(r.ok ? '已還原到匯入前的狀態' : `還原沒有完全成功：${(r.errors || [r.error]).join('、')}`);
      render(); refreshLogCount(); refreshAsync();
    }
    if (act === 'safety-download') { const ok = await backup.downloadSafety(); toast(ok ? '已下載匯入前安全備份' : '沒有可下載的安全備份'); }
    if (act === 'persist') {
      let r = null;
      try { if (navigator.storage && navigator.storage.persist) r = await navigator.storage.persist(); } catch (err) { r = null; }
      toast(r === true ? '瀏覽器已同意持久儲存(仍建議定期備份)' : r === false ? '瀏覽器目前沒有同意；常用或加入主畫面後可能較容易通過。請定期備份。' : '這個瀏覽器不支援持久儲存申請');
      refreshAsync();
    }
    if (act === 'reset-display') {
      const ok = await modal({ title: '恢復預設顯示設定？', html: '<p>主題、字體、字庫顯示選項、動態效果與首頁卡片收合會恢復預設。學習紀錄、單字本、筆記與標籤都不受影響。</p>', actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '恢復預設', kind: 'primary', value: true }] });
      if (ok) { resetDisplaySettings(); toast('已恢復預設顯示設定'); }
    }
    if (act === 'guide-reset') { resetGuide(); toast('新手指南已重新顯示在學習總覽'); render(); }
    if (act === 'voice-test') { const fc = getFc(); speech.speak('Every word brings you one step closer.', { accent: fc.accent, voiceURI: fc.voiceURI, rate: fc.rate }); }
    if (act === 'diag') {
      const txt = await diagText({ device: !!(root.querySelector('[data-diag="device"]') || {}).checked, counts: !!(root.querySelector('[data-diag="counts"]') || {}).checked });
      let copied = false;
      try { await navigator.clipboard.writeText(txt); copied = true; } catch (err) { copied = false; }
      await modal({ title: '問題回報資訊', html: `<p>${copied ? '已複製到剪貼簿。' : '請手動選取並複製以下文字。'}內容不會自動傳送。</p><textarea class="input diag-text" rows="8" readonly aria-label="問題回報資訊">${esc(txt)}</textarea>`, actions: [{ label: '關閉', kind: 'primary', value: true }] });
    }
    if (act === 'dl-level') {
      const lv = Number(a.dataset.lv);
      const x = levelOffline(lv);
      const need = x.bytes - x.gotBytes;
      const free = ov && ov.quota && ov.usage != null ? ov.quota - ov.usage : null;
      if (free != null && need > free * 0.8) {
        const go = await modal({ title: '可用空間可能不足', html: `<p>${esc(ceecLabel(lv))} 還需要約 ${fmtBytes(need)}，瀏覽器回報的剩餘空間約 ${fmtBytes(free)}。建議先移除不需要的級別離線檔案再下載。<strong>學習紀錄不會因此被刪除。</strong></p>`, actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '仍要下載', kind: 'primary', value: 'ok' }] });
        if (go !== 'ok') return;
      }
      dlProgress[lv] = { done: x.got.length, total: x.its.length, bytes: x.gotBytes, totalBytes: x.bytes };
      busyOffline = 'L' + lv; paintAsync();
      let r = null;
      try { r = await pwa.downloadLevel(lv, p => { dlProgress[lv] = p; if (busyOffline === 'L' + lv) paintAsync(); }); }
      catch (err) { r = { ok: false, error: err && err.message }; }
      busyOffline = ''; delete dlProgress[lv];
      dlFailed[lv] = !(r && r.ok);
      toast(r && r.ok ? `已下載 ${ceecLabel(lv)} 的離線檔案` : r && r.cancelled ? '已取消下載；已完成的檔案會保留，可稍後繼續' : r && r.quota ? '空間不足，無法完成下載。請移除不需要的級別離線檔案後再試(學習紀錄不受影響)。' : `有 ${fmtNum((r && r.failed) || 0)} 個檔案沒有完成，請確認網路後按「重試」`, { duration: 5000 });
      await refreshAsync();
    }
    if (act === 'cancel-level') { const lv = Number(a.dataset.lv); a.disabled = true; try { await pwa.cancelLevel(lv); } catch (err) { /* noop */ } }
    if (act === 'rm-level') {
      const lv = Number(a.dataset.lv);
      const ok = await modal({ title: `移除 ${ceecLabel(lv)} 離線檔案？`, html: '<p>只會移除本站這個級別的詳細教材與題庫離線檔案，之後連上網路使用時會再自動下載。<strong>學習紀錄不會被刪除</strong>，也不會影響其他級別或其他網站。</p>', actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '移除', kind: 'danger-solid', value: 'ok' }] });
      if (ok === 'ok') runOffline('rm', () => pwa.removeLevel(lv), `已移除 ${ceecLabel(lv)} 的離線檔案`);
    }
    if (act === 'repair') runOffline('repair', () => pwa.repairFiles(), '離線檔案檢查完成');
    if (act === 'check-update') {
      busyOffline = 'check'; paintAsync();
      const r = await pwa.checkUpdate();
      busyOffline = '';
      toast({ ready: '新版已準備完成，可以更新', installing: '正在下載新版，完成後會提示妳', none: '目前已是最新版本', offline: '目前離線，無法檢查更新', error: '暫時無法檢查更新，請稍後再試', unsupported: '這個瀏覽器不支援自動更新檢查' }[r] || '已檢查');
      refreshAsync();
    }
    if (act === 'apply-update') pwa.applyUpdate();
    if (act === 'whats-new') {
      const list = await pwa.whatsNew();
      await modal({ title: '更新內容', html: list.length ? list.map(x => `<h3 class="my-sub">v${esc(x.version)}・${esc(x.date || '')}</h3><p>${esc(x.title || '')}</p><ul>${(x.items || []).map(i => `<li>${esc(i)}</li>`).join('')}</ul>`).join('') : '<p>目前無法讀取更新內容。</p>', actions: [{ label: '關閉', value: true }] });
    }
    if (act === 'install') { const r = await pwa.promptInstall(); if (r === 'accepted') toast('已開始安裝'); refreshAsync(); }
    if (act === 'reset-offline') {
      const ok = await modal({ title: '重設離線功能？', html: '<p>會移除本站的離線檔案與背景程式，然後重新載入網站(需要網路)。<strong>學習紀錄不會被刪除。</strong></p>', actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '重設並重新載入', kind: 'primary', value: true }] });
      if (ok) pwa.resetOffline();
    }
  }
  function onChange(e) {
    if (e.target.matches('[data-disp]')) setSetting(e.target.dataset.disp, e.target.checked);
    if (e.target.matches('[data-fcv-sel]')) setFc('voiceURI', e.target.value);
    if (e.target.id === 'remind-days') { const d = backup.setRemindDays(e.target.value); toast(d ? `會在超過 ${d} 天沒有備份時提醒妳` : '已關閉定期備份提醒(仍可隨時手動匯出備份)'); }
    if (e.target.id === 'import-file' && e.target.files && e.target.files[0]) {
      const f = e.target.files[0];
      e.target.value = '';
      backup.importFlow(f, () => { render(); refreshLogCount(); refreshAsync(); });
    }
  }
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  const keepFocus = fn => {
    const a = document.activeElement;
    const attrs = ['data-font', 'data-view', 'data-theme-set', 'data-disp', 'data-motion-set', 'data-home-tools', 'data-fcv', 'data-vv', 'data-fcv-sel'];
    const at = a && attrs.find(x => a.hasAttribute && a.hasAttribute(x));
    const sel = at ? `[${at}="${CSS.escape(a.getAttribute(at))}"]${a.dataset.v != null ? `[data-v="${CSS.escape(a.dataset.v)}"]` : ''}` : null;
    const y = window.scrollY;
    fn();
    window.scrollTo(0, y);
    if (sel) { const el = root.querySelector(sel); if (el) el.focus({ preventScroll: true }); }
  };
  const unsubS = onSettings(() => keepFocus(() => { render(); paintAsync(); }));
  const repaintVoice = () => keepFocus(() => { const box = root.querySelector('[data-voice]'); if (box) box.innerHTML = voiceHTML(); });
  const unsubFc = onFc(repaintVoice);
  const unsubV = onVoice(repaintVoice);
  const unsubVoices = speech.onVoices(repaintVoice);
  const unsubPwa = pwa.onPwa(() => { if (!destroyed) refreshAsync(); });
  const unsubStore = store.subscribe(evt => {
    if (evt.type === 'saved') { const dd = root.querySelector('[data-k="saved"]'); if (dd) dd.textContent = fmtTime(store.getStatus().lastSavedAt); }
    else if (evt.type !== 'error') keepFocus(() => { render(); paintAsync(); });
  });
  const unsubLogs = reviewlog.onLogs(() => refreshLogCount());
  const unsubSrs = srs.subscribe(evt => {
    if (evt.type === 'rate' || evt.type === 'undo') { refreshLogCount(); return; }
    keepFocus(() => { render(); paintAsync(); }); refreshLogCount();
  });
  render();
  refreshLogCount();
  refreshAsync();
  return { destroy() { destroyed = true; unsubS(); unsubFc(); unsubV(); unsubVoices(); unsubPwa(); unsubStore(); unsubLogs(); unsubSrs(); root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); } };
}
