/* ==========================================================================
   列印：叫出瀏覽器列印視窗；沒有出現時改顯示說明
   - iPhone／iPad 從主畫面開啟的 App(standalone)，部分 iOS 版本會直接忽略 window.print()，
     不丟錯誤、也不觸發 beforeprint，畫面看起來就是「按了沒反應」。
   - 做法：呼叫 window.print() 後等待 beforeprint(或 print 媒體成立)；PRINT_WAIT 內都沒有，
     就顯示說明對話框。之後若列印視窗才出現(較慢的裝置)，對話框自動關閉。
   - 不依裝置預先擋下：之後的 iOS 版本恢復列印時，按鈕照常直接列印。
   ========================================================================== */
import { modal, toast } from './ui.js';

export const PRINT_WAIT = 2000;
let cancelPending = null;

/* 叫出列印視窗；回傳 Promise<boolean>：true＝列印視窗有出現，false＝沒有出現(已顯示說明)或被下一次列印取代 */
export function printWithHelp() {
  if (cancelPending) cancelPending();
  return new Promise(resolve => {
    const mq = window.matchMedia ? window.matchMedia('print') : null;
    let done = false, timer = 0, closeHelp = null;
    const onBefore = () => finish(true);
    const onMq = e => { if (e.matches) finish(true); };
    const cancel = () => finish(false);
    function finish(v) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('beforeprint', onBefore);
      if (mq && mq.removeEventListener) mq.removeEventListener('change', onMq);
      if (cancelPending === cancel) cancelPending = null;
      if (closeHelp) { const c = closeHelp; closeHelp = null; c(null); }
      resolve(v);
    }
    cancelPending = cancel;
    window.addEventListener('beforeprint', onBefore);
    if (mq && mq.addEventListener) mq.addEventListener('change', onMq);
    try { window.print(); } catch (e) { /* 視同沒有出現 */ }
    if (done) return; // 桌機瀏覽器：print() 會等列印視窗關閉，beforeprint 已在其中觸發
    if (mq && mq.matches) { finish(true); return; }
    timer = setTimeout(() => {
      if (done) return;
      if (mq && mq.matches) { finish(true); return; }
      showHelp(c => { closeHelp = c; }).then(() => { closeHelp = null; finish(false); });
    }, PRINT_WAIT);
  });
}

/* 與 pwa.js 的 isStandalone()／platform() 同一判斷；不匯入 pwa.js，避免測驗結果、學習分析頁多載入更新流程模組 */
function isStandalone() {
  try { return !!((window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: minimal-ui)').matches)) || navigator.standalone === true); } catch (e) { return false; }
}
function isIOS() {
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function pageUrl() { return location.href.split('#')[0] + (location.hash || ''); }

function helpHTML() {
  const app = isStandalone();
  if (isIOS() && app) {
    return `<p>iPhone／iPad 從主畫面開啟的 App，在部分 iOS 版本無法叫出列印視窗，這是 Apple 的限制。可以試試：</p>
      <ol class="print-help-list">
        <li>把 iOS 更新到最新版，再按一次「列印」。</li>
        <li>改用 Safari 開啟本站(可按下方「複製網址」，再貼到 Safari)，在同一頁列印或另存 PDF。</li>
      </ol>
      <p class="section-note">主畫面 App 和 Safari 的學習紀錄是分開的：在 Safari 裡，依熟悉度、錯題本、個人清單或筆記產生的內容會不一樣；官方級別的單字講義不受影響。</p>`;
  }
  if (app) {
    return `<p>從主畫面開啟的 App 沒有叫出列印視窗。可以試試：</p>
      <ol class="print-help-list">
        <li>改用瀏覽器(例如 Chrome)開啟本站(可按下方「複製網址」)，在同一頁列印或另存 PDF。</li>
        <li>或用瀏覽器選單裡的「分享」→「列印」。</li>
      </ol>
      <p class="section-note">主畫面 App 和瀏覽器的學習紀錄可能是分開的：依熟悉度、錯題本、個人清單或筆記產生的內容可能會不一樣。</p>`;
  }
  return `<p>瀏覽器沒有叫出列印視窗。可以改用瀏覽器選單裡的「列印」(手機通常在「分享」裡)，或換一個瀏覽器再試一次。</p>`;
}

function showHelp(register) {
  return modal({
    title: '沒有出現列印視窗',
    cls: 'print-help',
    html: helpHTML(),
    actions: [
      { label: '複製網址', kind: '', value: () => { copyUrl(); return undefined; } },
      { label: '知道了', kind: 'primary', value: true },
    ],
    onRender: (_el, close) => register(close),
  });
}

async function copyUrl() {
  const url = pageUrl();
  try {
    await navigator.clipboard.writeText(url);
    toast('已複製網址，可以貼到 Safari 或其他瀏覽器開啟');
  } catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = url; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? '已複製網址，可以貼到 Safari 或其他瀏覽器開啟' : `請手動複製網址：${url}`);
    } catch (e2) { toast(`請手動複製網址：${url}`); }
  }
}
