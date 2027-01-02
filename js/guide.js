/* ==========================================================================
   Phase 8：新手使用指南
   - 首次使用時在學習總覽上方顯示一張可略過的小卡片(不是全螢幕彈窗，也不會擋住其他操作)。
   - 「跳過教學」「完成教學」後不再出現；可在個人設定「使用指南」重新查看或重新顯示。
   - 狀態存在 localStorage vocab6000Lab.guide.v1(只記錄看到第幾步，不含任何個人資料)。
   ========================================================================== */
import { lsGet, lsSet, LS_PREFIX } from './store.js';
import { esc, icon } from './ui.js';

export const LS_GUIDE = LS_PREFIX + 'guide.v1';
export const GUIDE_STEPS = Object.freeze([
  { title: '搜尋及篩選分級單字', href: '#/library', text: '在「分級字庫」輸入英文、中文、詞性或例句就能搜尋，輸入過去式、複數、比較級等變化形 (例如 struck、children、bigger) 也會找到原形，輸入沒有收錄的衍生字 (例如 evolutionary) 會提示相關的收錄字；按「篩選」可依級別、詞性、熟悉度、標籤等條件交叉篩選。' },
  { title: '標記熟悉度', href: '#/library', text: '每個字義都可以分別標記「不熟悉、模糊印象、大致熟悉、已熟練」，也能一次標記整個單字。標記會自動儲存在這個瀏覽器。' },
  { title: '左右滑動單字卡', href: '#/flashcards', text: '點一下卡片翻面；向右滑＝會、向左滑＝不會、向上滑＝不確定。評價會直接更新妳每個字義的熟悉度。' },
  { title: '智慧間隔複習', href: '#/review', text: '網站依每個字義的記憶狀態(FSRS)安排複習日期；每天打開「智慧複習」完成今天到期的字義就好。' },
  { title: '自我測驗', href: '#/quiz', text: '英翻中、中翻英、拼字、克漏字、聽力等多種題型，檢查自己是否真的記得；測驗不會改變熟悉度。' },
  { title: '錯題本與個人單字本', href: '#/my?tab=lists', text: '答錯的字義會自動整理到錯題本；「我的單字本」有 10 個依學習紀錄自動更新的智慧單字本，也能自己建立單字本、寫筆記、加標籤。' },
  { title: '建立學習計畫', href: '#/planner', text: '設定目標與完成日期，網站會依妳每天的時間安排新字義、複習與測驗。' },
  { title: '查看學習分析', href: '#/analytics', text: '掌握率、學習趨勢、測驗表現與弱點診斷都在「學習分析」，並可以直接針對弱點練習。' },
  { title: '加入手機主畫面', href: '#/settings?section=offline', text: '把網站加入主畫面後可以像 App 一樣開啟；第一次完整載入後，大部分學習功能在沒有網路時也能使用。' },
  { title: '備份及還原學習紀錄', href: '#/settings?section=privacy', text: '學習紀錄只存在妳目前的瀏覽器。換手機或換瀏覽器前，請先到「資料與隱私」匯出備份檔，再到新裝置匯入。' },
  { title: '與 GSAT Vocabulary Lab 同時使用', href: '#/settings?section=privacy', text: '兩個網站的紀錄完全分開，在本站清除紀錄不會影響另一站；但在瀏覽器設定中清除「howardhero0206.github.io」的網站資料，兩個網站的紀錄會同時消失，清除前請分別匯出備份。' },
  { title: '查看詳細學習統計', href: '#/', text: '學習總覽下方的「展開詳細學習統計」可以查看各級學習進度、字義熟悉度分布及個人學習紀錄；網站會記住妳展開或收合的選擇。' },
]);

export function guideState() {
  const v = lsGet(LS_GUIDE, null);
  return v && typeof v === 'object' ? { step: Math.max(0, Math.min(GUIDE_STEPS.length - 1, Number(v.step) || 0)), done: !!v.done, at: v.at || null } : { step: 0, done: false, at: null };
}
function save(st) { lsSet(LS_GUIDE, { step: st.step, done: !!st.done, at: Date.now() }); }
export function resetGuide() { save({ step: 0, done: false }); }

export function guideCardHTML() {
  const st = guideState();
  if (st.done) return '';
  const i = st.step, n = GUIDE_STEPS.length, s = GUIDE_STEPS[i];
  return `<section class="card guide-card" aria-labelledby="h-guide" data-guide-step="${i}">
      <div class="guide-top"><h2 class="guide-title" id="h-guide">${icon('info')}新手指南<span class="guide-pos">${i + 1} / ${n}</span></h2>
        <button type="button" class="link-btn" data-guide="skip">跳過教學</button></div>
      <h3 class="guide-step-title">${esc(s.title)}</h3>
      <p class="guide-text">${esc(s.text)}</p>
      <div class="guide-acts">
        ${i > 0 ? '<button type="button" class="btn sm ghost" data-guide="prev">上一步</button>' : ''}
        ${s.href !== '#/' ? `<a class="btn sm ghost" href="${esc(s.href)}">前往看看</a>` : ''}
        ${i < n - 1 ? '<button type="button" class="btn sm primary" data-guide="next">下一步</button>' : '<button type="button" class="btn sm primary" data-guide="done">完成教學</button>'}
      </div>
      <div class="guide-dots" aria-hidden="true">${GUIDE_STEPS.map((_, k) => `<span class="${k === i ? 'on' : ''}"></span>`).join('')}</div>
    </section>`;
}
/* 首頁點擊：回傳 true 表示已處理 */
export function handleGuideClick(e, rerender) {
  const b = e.target.closest('[data-guide]');
  if (!b) return false;
  const st = guideState();
  const a = b.dataset.guide;
  if (a === 'next') st.step = Math.min(GUIDE_STEPS.length - 1, st.step + 1);
  if (a === 'prev') st.step = Math.max(0, st.step - 1);
  if (a === 'skip' || a === 'done') st.done = true;
  save(st);
  const y = window.scrollY;
  rerender();
  window.scrollTo(0, y);
  const next = document.querySelector(a === 'prev' ? '[data-guide="prev"], [data-guide="next"]' : '[data-guide="next"], [data-guide="done"]');
  if (next && !st.done) next.focus({ preventScroll: true });
  else { const h = document.querySelector('.home-fold') || document.querySelector('#main'); if (h) h.focus({ preventScroll: true }); }
  return true;
}
