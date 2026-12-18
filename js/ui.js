/* 共用介面工具：跳脫、圖示、醒目標示、提示訊息、對話框、抽屜 */

export function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function icon(name, cls = '') {
  return `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;
}

/* 統一引號與空白，供搜尋比對使用(長度不變，才能對應原文位置) */
export function normalizeForMatch(s) {
  return String(s == null ? '' : s)
    .replace(/[‘’ʼ＇]/g, "'")
    .replace(/[“”＂]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/　/g, ' ')
    .toLowerCase();
}

/* 以 <mark> 標示符合字串；text 為原文，q 為已正規化的查詢字串 */
export function highlight(text, q) {
  const raw = String(text == null ? '' : text);
  if (!q) return esc(raw);
  const norm = normalizeForMatch(raw);
  if (norm.length !== raw.length) return esc(raw); // 保險：長度不符時不標示
  let out = '', i = 0, idx;
  while ((idx = norm.indexOf(q, i)) !== -1) {
    out += esc(raw.slice(i, idx)) + '<mark>' + esc(raw.slice(idx, idx + q.length)) + '</mark>';
    i = idx + q.length;
  }
  return out + esc(raw.slice(i));
}

export function fmtNum(n) { return Number(n || 0).toLocaleString('zh-TW'); }
export function fmtPct(n, d) {
  if (!d || !n) return '0%';
  if (n >= d) return '100%';
  const v = (n / d) * 100;
  return v < 1 ? '<1%' : Math.floor(v) + '%'; // 未全部完成時不進位成 100%
}
export function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = x => String(x).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* ------------------------------- 提示訊息 ------------------------------- */
let toastStack = null;
export function toast(message, opts = {}) {
  if (!toastStack) {
    toastStack = document.createElement('div');
    toastStack.className = 'toast-stack';
    toastStack.setAttribute('role', 'status');
    toastStack.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastStack);
  }
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = `<span>${esc(message)}</span>`;
  let timer;
  const close = () => { clearTimeout(timer); t.remove(); };
  if (opts.action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = opts.action.label;
    b.addEventListener('click', () => { opts.action.run(); close(); });
    t.appendChild(b);
  }
  toastStack.appendChild(t);
  while (toastStack.children.length > 3) toastStack.firstChild.remove();
  timer = setTimeout(close, opts.duration || (opts.action ? 6500 : 2600));
  return close;
}

/* ------------------------------- 對話框 ------------------------------- */
/* modal({ title, html, actions:[{label, kind, value}], onRender(el, close), cls }) → Promise<value|null>
   onRender 的第二個參數 close(value) 讓內容區自己的按鈕關閉對話框；cls 加在外層 (例如手機底部選單樣式) */
export function modal({ title, html, actions, onRender, cls }) {
  return new Promise(resolve => {
    const prevFocus = document.activeElement;
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap' + (cls ? ' ' + cls : '');
    wrap.innerHTML = `<div class="scrim open" data-close></div>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <h2 id="modal-title">${esc(title)}</h2>
        <div class="modal-body">${html || ''}</div>
        <div class="modal-actions">${(actions || []).map((a, i) =>
          `<button type="button" class="btn ${a.kind || ''}" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>
      </div>`;
    document.body.appendChild(wrap);
    let closed = false;
    const done = v => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      wrap.remove();
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      resolve(v);
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
      if (e.key === 'Tab') trapFocus(e, wrap.querySelector('.modal'));
    };
    document.addEventListener('keydown', onKey, true);
    wrap.addEventListener('click', e => {
      if (e.target.matches('[data-close]')) { done(null); return; }
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const a = actions[+b.dataset.i];
      const v = typeof a.value === 'function' ? a.value(wrap) : a.value;
      if (v === undefined) return; // 由 value() 回傳 undefined 表示不關閉
      done(v);
    });
    if (onRender) onRender(wrap, done);
    const first = wrap.querySelector('.modal-actions .btn.primary, .modal-actions .btn.danger-solid') || wrap.querySelector('.modal-actions .btn');
    if (first) first.focus();
  });
}

function trapFocus(e, root) {
  const f = [...root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/* ------------------------------- 抽屜 ------------------------------- */
export function createDrawer({ title, id, wide }) {
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  scrim.hidden = true;
  const el = document.createElement('section');
  el.className = 'drawer' + (wide ? ' wide' : '');
  el.id = id;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', id + '-title');
  el.hidden = true;
  el.innerHTML = `<div class="drawer-head"><h2 class="drawer-title" id="${id}-title">${esc(title)}</h2>
      <button type="button" class="icon-btn" data-drawer-close aria-label="關閉">${icon('x')}</button></div>
    <div class="drawer-body"></div><div class="drawer-foot"></div>`;
  document.body.append(scrim, el);
  let prevFocus = null;
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); api.close(); }
    if (e.key === 'Tab') trapFocus(e, el);
  };
  const api = {
    el, body: el.querySelector('.drawer-body'), foot: el.querySelector('.drawer-foot'),
    isOpen: false,
    onClose: null,
    setTitle(t) { el.querySelector('.drawer-title').textContent = t; },
    open() {
      prevFocus = document.activeElement;
      scrim.hidden = false; el.hidden = false;
      requestAnimationFrame(() => { scrim.classList.add('open'); el.classList.add('open'); });
      document.addEventListener('keydown', onKey, true);
      api.isOpen = true;
      const f = el.querySelector('[data-drawer-close]');
      if (f) f.focus();
    },
    close() {
      if (!api.isOpen) return;
      scrim.classList.remove('open'); el.classList.remove('open');
      document.removeEventListener('keydown', onKey, true);
      api.isOpen = false;
      setTimeout(() => { if (!api.isOpen) { scrim.hidden = true; el.hidden = true; } }, 260);
      if (prevFocus && prevFocus.isConnected && prevFocus.focus) prevFocus.focus();
      if (api.onClose) api.onClose();
    },
    destroy() { document.removeEventListener('keydown', onKey, true); scrim.remove(); el.remove(); },
  };
  scrim.addEventListener('click', () => api.close());
  el.querySelector('[data-drawer-close]').addEventListener('click', () => api.close());
  return api;
}

export function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
