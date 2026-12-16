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
   ========================================================================== */
import * as bank from '../quiz/bank.js';
import * as speech from '../flashcards/speech.js';
import { previewEntry } from '../analytics/entry53.js';
import { TYPE_BY_KEY } from '../quiz/types.js';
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
  const levels = [...new Set(scope.map(x => x.s.ceecLevel))];
  if (levels.length && (!types || types.includes('gsat-mock'))) { try { await bank.loadTypes(['gsat-mock'], levels); } catch (e) { /* 離線：學測模擬題以已下載部分計 */ } }
}
export async function previewFor(entry, { senseIds = null, types = [], questions = null, confirmed = false } = {}) {
  const scope = questions ? [] : scopeOf(senseIds);
  await prepare(scope, entry === 'custom' ? types : null);
  const env = envNow();
  return previewEntry({ entry, scope, opts: { speech: env.speech, offline: env.offline }, types, senseIds, questions, confirmed });
}

function typeRows(p, chosen, editable) {
  return `<ul class="pe-types">${p.types.map(x => {
    const n = x.questions || 0;
    const why = !x.allowed ? '這個情境不開放' : x.reason === 'no-speech' ? '需要語音' : !n ? '這個範圍沒有可出的題目' : (p.needsDownload || []).includes(x.type) && envNow().offline ? '離線且尚未下載' : '';
    const label = `<span class="pe-type-name">${esc(typeName(x.type))}</span><span class="pe-type-n">${n ? `${fmtNum(n)} 題` : esc(why || '0 題')}</span>`;
    return editable
      ? `<li><label class="check-line"><input type="checkbox" data-pe-type="${esc(x.type)}" ${chosen.includes(x.type) ? 'checked' : ''}> ${label}</label></li>`
      : `<li>${label}</li>`;
  }).join('')}</ul>`;
}

/* ------------------------------ 指定題型練習 (D-3) ------------------------------
   senseIds：範圍字義；types：可選題型；checked：預先勾選的題型 (預設全部；[]＝由學生自己勾選)；scopeLabel：範圍說明
   回傳 null (取消／不能開始) 或 { types, count }：呼叫端再交給既有入口 (queueQuiz) */
export async function confirmCustom({ senseIds, types, checked = null, title = '指定題型練習', scopeLabel = '', reason = '' }) {
  const ids = [...new Set(senseIds || [])];
  const offered = [...new Set(types || [])].filter(t => TYPE_BY_KEY[t]);
  let chosen = (checked || offered).filter(t => offered.includes(t));
  if (!ids.length || !offered.length) { toast('目前沒有可以練習的字義或題型'); return null; }
  let p;
  try { p = await previewFor('custom', { senseIds: ids, types: offered }); }
  catch (e) { console.error('[entry] preview', e); toast('題庫載入失敗，請確認網路連線後再試一次。'); return null; }
  const all = p.types.map(x => x.type);
  const sumOf = list => p.types.filter(x => list.includes(x.type) && (p.usable || []).includes(x.type)).reduce((n, x) => n + (x.questions || 0), 0);
  const body = () => `<div class="pe-box" data-pe>
      ${reason ? `<p>${reason}</p>` : ''}
      <dl class="pe-kv"><div><dt>範圍</dt><dd>${esc(scopeLabel || '選取的字義')} (${fmtNum(scopeOf(ids).length)} 個字義)</dd></div>
        <div><dt>情境</dt><dd>指定題型練習 (由妳選擇題型)</dd></div></dl>
      <fieldset class="pe-field"><legend>題型與可用題數</legend>${typeRows(p, chosen, all.length > 1)}</fieldset>
      <p class="pe-total" aria-live="polite" data-pe-total>${esc(totalText(sumOf(chosen)))}</p>
      <p class="notice pe-note">${icon('info', 'icon-sm')}<span>指定題型練習是依目前題庫重新出題、練習同一題型，不一定會出現原本的題目。按下「確認並開始」後會再次確認題目仍開放；作答紀錄、成績與解析都會照常保留。</span></p>
    </div>`;
  function totalText(n) { return n ? `可用 ${fmtNum(n)} 題 (每個字義最多 1 題，題數依範圍而定)。` : (STATUS_TEXT[p.status === 'offline-not-downloaded' ? p.status : 'no-eligible-questions']); }
  const v = await modal({
    title, html: body(),
    actions: [{ label: '取消', value: null }, { label: '確認並開始', kind: 'primary', value: w => { const t = [...w.querySelectorAll('[data-pe-type]:checked')].map(x => x.dataset.peType); const list = all.length > 1 ? t : chosen; return sumOf(list) ? list : undefined; } }],
    onRender: w => {
      const btn = w.querySelector('.modal-actions .btn.primary');
      const sync = () => {
        if (all.length > 1) chosen = [...w.querySelectorAll('[data-pe-type]:checked')].map(x => x.dataset.peType);
        const n = sumOf(chosen);
        btn.disabled = !n;
        const el = w.querySelector('[data-pe-total]'); if (el) el.textContent = totalText(n);
      };
      w.addEventListener('change', e => { if (e.target.matches('[data-pe-type]')) sync(); });
      sync();
    },
  });
  if (!v || !v.length) return null;
  /* C-07：確認時重新預覽 (撤銷、指紋、離線、語音可能在預覽後改變) */
  let again;
  try { again = await previewFor('custom', { senseIds: ids, types: v, confirmed: true }); }
  catch (e) { toast('題庫載入失敗，請確認網路連線後再試一次。'); return null; }
  if (again.status !== 'ready-for-existing-builder') { await notice('目前不能開始', STATUS_TEXT[again.status] || '題目狀態已改變，請重新選擇。'); return null; }
  return { types: again.usable.filter(t => v.includes(t)), count: again.count };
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
  const okIds = new Set(p.questionIds || []);
  const ok = questions.map(q => okIds.has(q.questionId));
  const blockedTypes = [...new Set(questions.filter((q, i) => !ok[i]).map(q => q.type || q.questionType))];
  return { ...p, ok, eligible: ok.filter(Boolean).length, ineligible: ok.filter(x => !x).length, blockedTypes };
}
export function blockedText(blocked) {
  return Object.entries(blocked || {}).filter(([, n]) => n > 0).map(([k, n]) => `${BLOCK_TEXT[k] || BLOCK_TEXT.blocked} ${fmtNum(n)} 題`).join('、');
}
function notice(title, text) {
  return modal({ title, html: `<p>${esc(text)}</p>`, actions: [{ label: '知道了', kind: 'primary', value: true }] });
}
