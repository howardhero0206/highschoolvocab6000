/* ==========================================================================
   Phase 5.3C 練習入口的預覽與確認 (五種入口共用；只預覽與確認，不組卷、不寫入任何資料)
   - 指定題型練習 custom (D-3／C-03～C-05)：顯示範圍、題型、各題型可用題數，學生勾選並按「確認並開始」才交給既有組題器；
     不自動開始、不自動切換題型或入口；文字只說「練習同一題型」，不承諾重現原本的題目。
   - 自動弱點測驗 weakness (D-4)：mixed 政策＋既有 weakness selector 的出題規則 (上次答錯的題型優先)。
   - 錯題重測 retest (D-2／C-01、C-02)：結果頁的錯題逐題以 mixed 政策＋配對原 4 題逐 ID＋指紋／撤銷＋語音檢查，
     分開列出符合與不符合資格的題數。
   - C-07：按下確認時重新預覽一次；狀態改變 (撤銷、指紋改變、離線、語音不可用) 就告知並停止，不靜默開題。
     開始後由既有 builder／runner 再核驗，作答中撤銷沿用既有作廢流程 (draft-void)。
   - 只讀取題庫索引與政策 (js/analytics/entry53.js)；不擴大題型授權，沒有合法題目時不 fallback。
   Phase 5.3 FINAL 補強 (ChatGPT FINAL 稽核 F-AUD-02／03)：
   - 重測資格使用 entry53 回傳的逐題位置判定 (positions)，不以 Question ID 集合反推 (同一 ID 不同指紋的異常快照不會一併算可用)。
   - 指定題型：可選題型、題數、確認內容與交給組題器的題型都只用「目前真的能開始」的題型 (startable：離線時扣除未下載題型)；
     不能開始的題型顯示原因並停用勾選。確認時重新預覽，若學生選的題型有任何一種已不能開始，就停止並請學生重新確認，
     不自動拿掉題型、不改用其他題型或入口。
   - 學習計畫交接 (queueQuiz 的指定字義出題) 不支援學測模擬題 (HANDOFF_UNSUPPORTED)：確認視窗不列入，交接時若出現就拒絕開始。
   ========================================================================== */
import * as bank from '../quiz/bank.js';
import { syncOffline } from '../quiz/offline-bank.js';
import * as speech from '../flashcards/speech.js';
import { previewEntry } from '../analytics/entry53.js';
import { TYPE_BY_KEY } from '../quiz/types.js';
import { issueIntent, consumeIntent, INTENT_TARGET } from '../quiz/handoff-intent.js';
import * as qstore from '../quiz/qstore.js';
import { getData } from '../data.js';
import { esc, icon, fmtNum, modal, toast } from '../ui.js';

export const STATUS_TEXT = Object.freeze({
  'select-type': '請至少選擇一種題型。',
  'invalid-type': '題型不正確。',
  'insufficient-evidence': '目前還沒有足夠的作答紀錄可以分析弱點，不會改用其他入口出題。',
  'no-errors': '目前沒有可以重測的錯題。',
  'no-eligible-questions': '這個範圍目前沒有可出的題目，不會改用其他題型或入口。',
  'offline-not-downloaded': '目前離線，這些題型的題庫尚未下載到這台裝置，連上網路後再試。',
  'confirm-required': '請確認練習設定。',
  'ready-for-existing-builder': '已確認，交由測驗組題器依最新題庫重新核對後出題。',
});
export const BLOCK_TEXT = Object.freeze({
  policy: '只在「指定題型練習」提供的題型',
  revoked: '已撤銷授權', changed: '題目內容已更新', unverified: '這台裝置無法驗證題目內容', blocked: '已停止使用',
  'no-speech': '需要語音 (這個瀏覽器不支援)',
});
const typeName = t => (TYPE_BY_KEY[t] ? TYPE_BY_KEY[t].label : t);
/* 指定字義的交接出題 (quiz.js 的 queued handoff) 不能出學測模擬題 (模擬題以題組為單位，不能依字義挑題) */
export const HANDOFF_UNSUPPORTED = Object.freeze(['gsat-mock']);

/* 字義 ID → builder 使用的範圍 [{ s, e }] (只取目前字庫仍有的字義) */
export function scopeOf(senseIds) {
  const data = getData();
  const out = [], seen = new Set();
  for (const sid of senseIds || []) {
    if (seen.has(sid)) continue;
    seen.add(sid);
    const s = data.senseById.get(sid);
    const e = s && data.byId.get(data.senseToEntry.get(sid));
    if (s && e) out.push({ s, e });
  }
  return out;
}
export function envNow() {
  return { speech: speech.supported(), offline: typeof navigator !== 'undefined' && navigator.onLine === false };
}
/* 預覽前載入題庫索引；學測模擬題需要題目內容才能計數 (離線失敗時以 0 計，不高估) */
async function prepare(scope, types) {
  await bank.loadBase();
  await syncOffline();
  const levels = [...new Set(scope.map(x => x.s.ceecLevel))];
  if (levels.length && (!types || types.includes('gsat-mock'))) { try { await bank.loadTypes(['gsat-mock'], levels); } catch (e) { /* 離線：學測模擬題以已下載部分計 */ } }
}
export async function previewFor(entry, { senseIds = null, types = [], questions = null, confirmed = false } = {}) {
  const scope = questions ? [] : scopeOf(senseIds);
  await prepare(scope, entry === 'custom' ? types : null);
  const env = envNow();
  return previewEntry({ entry, scope, opts: { speech: env.speech, offline: env.offline }, types, senseIds, questions, confirmed });
}

/* 題型不能開始的原因 (null＝可以開始) */
function typeWhy(p, x) {
  if (!x.allowed) return '這個情境不開放';
  if (x.reason === 'no-speech') return '需要語音 (這個瀏覽器不支援)';
  if (x.reason === 'offline') return '離線且題庫尚未下載';
  if (!(x.questions > 0)) return '這個範圍沒有可出的題目';
  if (!x.startable) return (p.needsDownload || []).includes(x.type) ? '離線且題庫尚未下載' : '目前不能開始';
  return null;
}
/* 預覽結果中各題型能否開始 (學習診斷的入口預覽也用同一套判斷與文字) */
export function typeStatus(p) {
  return (p && Array.isArray(p.types) ? p.types : []).map(x => ({ type: x.type, label: typeName(x.type), questions: x.questions || 0, why: typeWhy(p, x) }));
}
function typeRows(p, chosen, editable) {
  return `<ul class="pe-types">${p.types.map(x => {
    const why = typeWhy(p, x);
    const label = `<span class="pe-type-name">${esc(typeName(x.type))}</span><span class="pe-type-n">${why ? esc(why) : `${fmtNum(x.questions)} 題`}</span>`;
    return editable
      ? `<li><label class="check-line${why ? ' is-disabled' : ''}"><input type="checkbox" data-pe-type="${esc(x.type)}" ${!why && chosen.includes(x.type) ? 'checked' : ''} ${why ? 'disabled' : ''}> ${label}</label></li>`
      : `<li data-pe-row="${esc(x.type)}" data-pe-startable="${!why}">${label}</li>`;
  }).join('')}</ul>`;
}

/* ------------------------------ Phase 5.4C H-2：指定題型交接的一次性確認 ------------------------------
   自選題型限定的題型 (正式題型政策：custom 開放、mixed／plan 不開放，例如中翻英、英文拼字)；由題型政策動態判斷，不寫死 */
const customOnly = t => { const p = (bank.typePolicy() || {})[t]; return !!(p && p.custom && !p.mixed && !p.plan); };
/* 題型政策摘要：確認當時與開始時的政策必須相同 (政策改變 → 確認失效) */
export function intentPolicy(types) {
  const pol = bank.typePolicy() || {};
  return JSON.stringify([...new Set(types || [])].sort().map(t => [t, pol[t] ? { custom: !!pol[t].custom, mixed: !!pol[t].mixed, plan: !!pol[t].plan } : null]));
}
/* 資料狀態摘要 (Final Hardening F54C-04)：題庫索引、本機審查決定、教師題庫；確認當時與開始時必須相同 */
export function dataStamp() {
  const ix = bank.indexInfo() || {};
  const rv = Object.values(qstore.getReviews() || {});
  const bk = (qstore.getBanks() || []).map(b => [b.bankId, b.updatedAt || 0]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return JSON.stringify([ix.generator || null, ix.lexiconSha256 || null, rv.length, rv.reduce((m, r) => Math.max(m, (r && r.reviewedAt) || 0), 0), bk]);
}
/* 交接消費端：h.types 存在時必須帶本分頁記憶體中、尚未使用、60 秒內、內容完全相同的確認編號 (H2-N6、H2-N11)；
   Final Hardening：同時核對來源、交接目標、generation 與資料狀態 (F54C-04) */
export function consumeCustomIntent(h, types) {
  return consumeIntent(h && typeof h.intent === 'string' ? h.intent : null, { senseIds: (h && h.senseIds) || [], types, size: Number(h && h.size), policy: intentPolicy(types),
    source: h && typeof h.source === 'string' ? h.source : null, target: INTENT_TARGET, data: dataStamp() });
}

/* ------------------------------ 指定題型練習 (D-3) ------------------------------
   senseIds：範圍字義；types：可選題型；checked：預先勾選的題型 (預設全部；[]＝由學生自己勾選)；scopeLabel：範圍說明
   回傳 null (取消／不能開始) 或 { types, count, intent, source }：呼叫端再交給既有入口 (queueQuiz，帶 intent 與 source)
   Phase 5.4C H-2 (D54-8)：學生按下「確認並開始」且重新核對通過後，才簽發一次性確認 (只在記憶體，綁定範圍、題型、題數、題型政策；
   60 秒、讀取一次就作廢)。預先勾選不是同意，按下確認才是；交接 payload 的 types 本身不是同意證明 (H2-N6)。
   Final Hardening (F54C-04)：確認另綁定來源 (source：呼叫的入口)、交接目標、generation 與資料狀態；
   對話框期間學生已離開原頁面 (舊 callback) → 不簽發、不交接。 */
export async function confirmCustom({ senseIds, types, checked = null, title = '指定題型練習', scopeLabel = '', reason = '', size = 20, source = 'practice-entry' }) {
  const ids = [...new Set(senseIds || [])];
  const routeOf = () => (typeof location !== 'undefined' ? String(location.hash || '').split('?')[0] : '');
  const route = routeOf();
  const offered = [...new Set(types || [])].filter(t => TYPE_BY_KEY[t] && !HANDOFF_UNSUPPORTED.includes(t));
  if (!ids.length || !offered.length) { toast('目前沒有可以練習的字義或題型'); return null; }
  let want = (checked || offered).filter(t => offered.includes(t));      // 學生的選擇 (跨重新確認保留)
  let changedNote = '';
  for (let round = 0; round < 3; round++) {
    let p;
    try { p = await previewFor('custom', { senseIds: ids, types: offered }); }
    catch (e) { console.error('[entry] preview', e); toast('題庫載入失敗，請確認網路連線後再試一次。'); return null; }
    const can = new Set(p.startable || []);
    const all = p.types.map(x => x.type);
    const editable = all.length > 1;
    let chosen = want.filter(t => can.has(t));
    const sumOf = list => p.types.filter(x => list.includes(x.type) && can.has(x.type)).reduce((n, x) => n + (x.questions || 0), 0);
    /* 尚未勾選任何題型 (預設不勾選時) → 請學生選擇，不誤稱範圍沒有題目 */
    const totalText = (n, list) => (n ? `可用 ${fmtNum(n)} 題；這次最多出 ${fmtNum(Math.min(size, n))} 題 (每個字義最多 1 題)。`
      : (!list.length && can.size ? '請至少選擇一個題型，才能按「確認並開始」。' : STATUS_TEXT[p.status === 'offline-not-downloaded' ? p.status : 'no-eligible-questions']));
    const html = `<div class="pe-box" data-pe>
        ${changedNote ? `<p class="notice pe-changed" role="alert" data-pe-changed>${icon('info', 'icon-sm')}<span>${esc(changedNote)}</span></p>` : ''}
        ${reason ? `<p>${reason}</p>` : ''}
        <dl class="pe-kv"><div><dt>範圍</dt><dd>${esc(scopeLabel || '選取的字義')} (${fmtNum(scopeOf(ids).length)} 個字義)</dd></div>
          <div><dt>情境</dt><dd>指定題型練習 (由妳選擇題型)</dd></div></dl>
        ${offered.some(customOnly) ? `<p class="pe-rule" data-pe-rule>這次將使用自選題型規則練習。妳可以自行選擇中翻英或英文拼字。</p>` : ''}
        <fieldset class="pe-field"><legend>題型與可用題數</legend>${typeRows(p, chosen, editable)}</fieldset>
        <p class="pe-total" aria-live="polite" data-pe-total>${esc(totalText(sumOf(chosen), chosen))}</p>
        <p class="notice pe-note">${icon('info', 'icon-sm')}<span>指定題型練習是依目前題庫重新出題、練習同一題型，不一定會出現原本的題目。按下「確認並開始」後會再次確認題目仍開放；作答紀錄、成績與解析都會照常保留。</span></p>
      </div>`;
    const v = await modal({
      title, html,
      actions: [{ label: '取消', value: null }, { label: '確認並開始', kind: 'primary', value: w => { const list = editable ? [...w.querySelectorAll('[data-pe-type]:checked')].map(x => x.dataset.peType) : chosen; return sumOf(list) ? list : undefined; } }],
      onRender: w => {
        const btn = w.querySelector('.modal-actions .btn.primary');
        const sync = () => {
          if (editable) chosen = [...w.querySelectorAll('[data-pe-type]:checked')].map(x => x.dataset.peType);
          const n = sumOf(chosen);
          btn.disabled = !n;
          const el = w.querySelector('[data-pe-total]'); if (el) el.textContent = totalText(n, chosen);
        };
        w.addEventListener('change', e => { if (e.target.matches('[data-pe-type]')) sync(); });
        sync();
      },
    });
    if (!v || !v.length) return null;
    /* C-07／F-AUD-03：確認時重新預覽；學生選的題型必須全部仍能開始，否則停止並請學生重新確認 (不自動拿掉或替換題型) */
    let again;
    try { again = await previewFor('custom', { senseIds: ids, types: v, confirmed: true }); }
    catch (e) { toast('題庫載入失敗，請確認網路連線後再試一次。'); return null; }
    const now = new Set(again.startable || []);
    const lost = v.filter(t => !now.has(t));
    /* H-2：學生按下確認且重新核對通過 → 簽發一次性確認 (只在本分頁記憶體) */
    if (again.status === 'ready-for-existing-builder' && !lost.length) {
      if (routeOf() !== route) return null;                          // 已離開原頁面：舊 callback 不簽發
      const intent = issueIntent({ senseIds: ids, types: v, size, policy: intentPolicy(v), source, target: INTENT_TARGET, data: dataStamp() });
      return intent ? { types: v.slice(), count: again.count, intent, source } : null;
    }
    want = v;
    changedNote = lost.length
      ? `可用的題型已改變：${lost.map(typeName).join('、')} 目前不能開始 (${(again.needsDownload || []).some(t => lost.includes(t)) && envNow().offline ? '離線且題庫尚未下載' : '題目狀態已改變'})。請重新確認要練習的題型。`
      : (STATUS_TEXT[again.status] || '題目狀態已改變，請重新確認。');
    const r = await modal({ title: '可用題型已改變', html: `<p>${esc(changedNote)}</p><p>沒有開始測驗，也不會改用其他題型或入口。</p>`,
      actions: [{ label: '取消', value: null }, { label: '重新確認', kind: 'primary', value: 'again' }] });
    if (r !== 'again') return null;
  }
  await notice('目前不能開始', '題目狀態持續改變，請稍後再試。');
  return null;
}

/* ------------------------------ 自動弱點測驗 (D-4：mixed＋既有 weakness selector) ------------------------------ */
export async function confirmWeakness({ senseIds, scopeLabel = '', title = '自動弱點測驗' }) {
  const ids = [...new Set(senseIds || [])];
  let p;
  try { p = await previewFor('weakness', { senseIds: ids }); }
  catch (e) { console.error('[entry] preview', e); toast('題庫載入失敗，請確認網路連線後再試一次。'); return null; }
  const ok = p.count > 0;
  const v = await modal({
    title,
    html: `<div class="pe-box" data-pe><dl class="pe-kv"><div><dt>範圍</dt><dd>${esc(scopeLabel || '弱點字義')} (${fmtNum(scopeOf(ids).length)} 個字義)</dd></div>
      <div><dt>情境</dt><dd>自動弱點測驗 (混合題型；上次答錯的題型優先)</dd></div>
      <div><dt>可用題數</dt><dd>${ok ? `${fmtNum(p.count)} 題` : esc(STATUS_TEXT[p.status] || '')}</dd></div></dl>
      <p class="an-note">只使用混合測驗開放的題型；只限「指定題型練習」的題型不會自動加入。按下開始後會再次確認題目仍開放。</p></div>`,
    actions: ok ? [{ label: '取消', value: null }, { label: '開始弱點測驗', kind: 'primary', value: 'ok' }] : [{ label: '關閉', kind: 'primary', value: null }],
  });
  if (v !== 'ok') return null;
  const again = await previewFor('weakness', { senseIds: ids, confirmed: true }).catch(() => null);
  if (!again || again.status !== 'ready-for-existing-builder') { await notice('目前不能開始', again ? STATUS_TEXT[again.status] : '題庫載入失敗，請確認網路連線後再試一次。'); return null; }
  return { count: again.count };
}

/* ------------------------------ 結果頁錯題重測 (D-2：mixed 政策；C-01、C-02) ------------------------------
   questions：這次測驗答錯題目的快照 (依原順序)。回傳 previewEntry 結果＋逐題資格 (ok 陣列)，供結果頁顯示與重測使用 */
export async function retestEligibility(questions, { confirmed = false } = {}) {
  const p = await previewFor('retest', { questions, confirmed });
  /* F-AUD-02：逐題位置的判定與理由直接沿用預覽結果；缺少或長度不符時一律視為不符合 (不以 Question ID 反推) */
  const pos = Array.isArray(p.positions) && p.positions.length === questions.length ? p.positions : questions.map(() => ({ ok: false, reason: 'blocked' }));
  const ok = pos.map(x => x.ok === true);
  const reasons = pos.map(x => (x.ok === true ? null : (x.reason || 'blocked')));
  const blockedTypes = [...new Set(questions.filter((q, i) => !ok[i]).map(q => q.type || q.questionType))];
  return { ...p, ok, reasons, eligible: ok.filter(Boolean).length, ineligible: ok.filter(x => !x).length, blockedTypes };
}
export function blockedText(blocked) {
  return Object.entries(blocked || {}).filter(([, n]) => n > 0).map(([k, n]) => `${BLOCK_TEXT[k] || BLOCK_TEXT.blocked} ${fmtNum(n)} 題`).join('、');
}
function notice(title, text) {
  return modal({ title, html: `<p>${esc(text)}</p>`, actions: [{ label: '知道了', kind: 'primary', value: true }] });
}
