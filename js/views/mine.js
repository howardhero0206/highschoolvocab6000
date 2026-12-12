/* ==========================================================================
   Phase 8：我的單字本 — 單字本總覽（智慧＋自訂）、個人筆記、我的標籤
   #/my?tab=lists｜#/my?tab=list&id=<單字本鍵>（列表由 library.js 的 list 模式繪製）｜#/my?tab=notes｜#/my?tab=tags
   ========================================================================== */
import { getData } from '../data.js';
import { esc, icon, fmtNum, fmtTime, toast, modal } from '../ui.js';
import * as mine from '../mine/mstore.js';
import { SMART, smartCounts } from '../mine/smart.js';
import { NOTE_FIELDS, TAG_COLORS, TAG_NAME_MAX, NAME_MAX, DESC_MAX } from '../mine/model.js';
import { editNote, senseLine } from '../mine/organize.js';
import { myTabsHTML } from './errorbook.js';
import { getSettings, setSetting, onSettings } from '../settings.js';
import { normalizeForMatch } from '../ui.js';

const openList = key => `#/my?tab=list&id=${encodeURIComponent(key)}`;

export function createMineView(root, tab) {
  const data = getData();
  let q = '';
  let showArchived = false;
  let noteField = '';
  let tagPick = new Set();
  let tagMode = 'any';
  let destroyed = false;

  function listsHTML() {
    const counts = smartCounts();
    const lists = mine.allLists();
    const visible = lists.filter(l => (showArchived || !l.archived) && (!q || normalizeForMatch(l.name + ' ' + l.desc).includes(normalizeForMatch(q))));
    const nArch = lists.filter(l => l.archived).length;
    return `
      <section class="section" aria-labelledby="h-wl-smart">
        <div class="section-head"><h2 class="section-title" id="h-wl-smart">智慧單字本</h2><span class="section-note">依妳的學習紀錄自動更新，不需要手動整理</span></div>
        <div class="wl-grid">
          ${SMART.map(s => `<a class="card wl-card smart" href="${openList('smart:' + s.key)}" data-wl-smart="${s.key}">
            <span class="wl-card-icon">${icon(s.icon)}</span>
            <span class="wl-card-body"><span class="wl-card-title">${esc(s.label)}</span><span class="wl-card-desc">${esc(s.desc)}</span></span>
            <span class="wl-card-n"><b>${fmtNum(counts[s.key])}</b><span>字義</span></span>
          </a>`).join('')}
        </div>
      </section>
      <section class="section" aria-labelledby="h-wl-custom">
        <div class="section-head"><h2 class="section-title" id="h-wl-custom">自訂單字本</h2><span class="section-note">共 ${fmtNum(lists.length - nArch)} 個${nArch ? `、封存 ${fmtNum(nArch)} 個` : ''}</span></div>
        <div class="wl-tools">
          <button type="button" class="btn primary sm" data-mv="new">${icon('star')}建立單字本</button>
          ${lists.length > 4 ? `<label class="sr-only" for="wl-q">搜尋單字本</label><input class="input sm wl-q" id="wl-q" type="search" placeholder="搜尋單字本名稱或說明" value="${esc(q)}">` : ''}
          ${nArch ? `<label class="opt"><input type="checkbox" data-mv="arch" ${showArchived ? 'checked' : ''}>顯示已封存</label>` : ''}
        </div>
        ${visible.length ? `<ul class="wl-list">${visible.map(l => {
          const n = mine.senseIdsOf(l.id).length;
          return `<li class="card wl-item${l.archived ? ' archived' : ''}" data-list="${esc(l.id)}">
            <a class="wl-item-main" href="${openList(l.id)}"><span class="wl-item-title">${esc(l.name)}${l.archived ? '<span class="badge">已封存</span>' : ''}</span>
              ${l.desc ? `<span class="wl-item-desc">${esc(l.desc)}</span>` : ''}
              <span class="wl-item-meta">${fmtNum(n)} 個字義・更新於 ${esc(fmtTime(l.updatedAt))}</span></a>
            <div class="wl-item-acts" role="group" aria-label="管理「${esc(l.name)}」">
              <button type="button" class="btn sm ghost" data-mv="edit" data-id="${esc(l.id)}">${icon('edit')}<span>編輯</span></button>
              <button type="button" class="btn sm ghost" data-mv="copy" data-id="${esc(l.id)}">${icon('copy')}<span>複製</span></button>
              <button type="button" class="btn sm ghost" data-mv="archive" data-id="${esc(l.id)}">${icon('archive')}<span>${l.archived ? '取消封存' : '封存'}</span></button>
              <button type="button" class="btn sm ghost danger" data-mv="delete" data-id="${esc(l.id)}">${icon('trash')}<span>刪除</span></button>
            </div>
          </li>`;
        }).join('')}</ul>` : `<div class="empty-state card">${icon('star')}<h3>${lists.length ? '沒有符合的單字本' : '還沒有自訂單字本'}</h3><p>可以在這裡建立，或在字庫按「存成單字本」把篩選結果直接存起來；詞條與字義旁的「整理」也能加入單字本。</p></div>`}
      </section>`;
  }

  function notesHTML() {
    const S = getSettings();
    const all = mine.allNotes();
    const nq = normalizeForMatch(q.trim());
    const items = all.filter(n => {
      if (noteField && !(noteField === 'ex' ? (n.ex || []).length : n.f[noteField])) return false;
      if (!nq) return true;
      const kind = n.t[0], id = n.t.slice(2);
      const e = kind === 'e' ? data.byId.get(id) : data.byId.get(data.senseToEntry.get(id));
      const s = kind === 's' ? data.senseById.get(id) : null;
      const hay = normalizeForMatch([e ? e.headword : '', s ? s.text : '', ...Object.values(n.f), ...(n.ex || []).flatMap(x => [x.en, x.zh])].join(' '));
      return hay.includes(nq);
    });
    return `<section class="section" aria-labelledby="h-notes">
      <div class="section-head"><h2 class="section-title" id="h-notes">我的筆記</h2><span class="section-note">共 ${fmtNum(all.length)} 則；只存在這個瀏覽器，不會修改正式字庫</span></div>
      <div class="card settings-group">
        <div class="setting"><div class="setting-text"><div class="setting-title" id="lbl-shownotes">在字庫、單字卡背面、智慧複習答案頁顯示個人筆記</div><div class="setting-desc">自我測驗作答前一律不顯示，避免洩漏答案。</div></div>
          <div class="setting-actions"><label class="switch"><input type="checkbox" data-mv="shownotes" aria-labelledby="lbl-shownotes" ${S.showNotes !== false ? 'checked' : ''}><span class="track"></span></label></div></div>
      </div>
      <div class="wl-tools">
        <label class="sr-only" for="note-q">搜尋筆記</label><input class="input sm wl-q" id="note-q" type="search" placeholder="搜尋單字、字義或筆記內容" value="${esc(q)}">
        <label class="sr-only" for="note-field">筆記類型</label>
        <select class="select sm" id="note-field"><option value="">全部類型</option>${NOTE_FIELDS.map(f => `<option value="${f.key}" ${noteField === f.key ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}<option value="ex" ${noteField === 'ex' ? 'selected' : ''}>自訂例句</option></select>
      </div>
      ${items.length ? `<ul class="note-list">${items.map(n => {
        const kind = n.t[0], id = n.t.slice(2);
        const e = kind === 'e' ? data.byId.get(id) : data.byId.get(data.senseToEntry.get(id));
        const s = kind === 's' ? data.senseById.get(id) : null;
        const first = NOTE_FIELDS.filter(f => n.f[f.key]).map(f => `<div class="note-line"><span class="note-k">${esc(f.label)}</span><span class="note-v">${esc(n.f[f.key])}</span></div>`).join('');
        return `<li class="card note-item">
          <div class="note-head"><b lang="en">${esc(e ? e.headword : id)}</b><span class="note-target">${kind === 'e' ? '整個詞條' : esc(s ? senseLine(s) : id)}</span><span class="note-time">${esc(fmtTime(n.updatedAt))}</span></div>
          ${first}
          ${(n.ex || []).map(x => `<div class="note-line"><span class="note-k">自訂例句</span><span class="note-v"><span lang="en">${esc(x.en)}</span>${x.zh ? `<br>${esc(x.zh)}` : ''}</span></div>`).join('')}
          <div class="note-acts"><button type="button" class="btn sm" data-mv="note-edit" data-key="${esc(n.t)}">${icon('edit')}編輯</button>
            <button type="button" class="btn sm ghost danger" data-mv="note-del" data-key="${esc(n.t)}">${icon('trash')}刪除</button>
            ${e ? `<a class="btn sm ghost" href="#/library" data-mv="note-open" data-eid="${esc(e.entryId)}">在字庫查看</a>` : ''}</div>
        </li>`;
      }).join('')}</ul>` : `<div class="empty-state card">${icon('edit')}<h3>${all.length ? '沒有符合的筆記' : '還沒有個人筆記'}</h3><p>在字庫的詞條或字義旁按「整理」→「新增筆記」，可以寫下記憶口訣、自訂例句、老師補充等內容。</p></div>`}
    </section>`;
  }

  function tagsHTML() {
    const usage = mine.tagUsage();
    const tags = mine.allTags();
    const deletedPresets = 10 - tags.filter(t => t.preset).length;
    const picked = [...tagPick].filter(id => tags.some(t => t.id === id));
    return `<section class="section" aria-labelledby="h-tags">
      <div class="section-head"><h2 class="section-title" id="h-tags">我的標籤</h2><span class="section-note">個人分類，和字庫的正式分類分開；刪除標籤不影響詞條、字義與學習紀錄</span></div>
      <div class="wl-tools">
        <button type="button" class="btn primary sm" data-mv="tag-new">${icon('flag')}新增標籤</button>
        ${deletedPresets > 0 ? `<button type="button" class="btn sm ghost" data-mv="tag-restore">恢復 ${deletedPresets} 個預設標籤</button>` : ''}
      </div>
      <ul class="tag-list">${tags.map(t => `<li class="card tag-item">
          <label class="tag-pick"><input type="checkbox" data-mv="tag-pick" value="${esc(t.id)}" ${tagPick.has(t.id) ? 'checked' : ''}><span class="my-tag-dot lg" style="background:${esc(t.color)}" aria-hidden="true"></span><span class="tag-name">${esc(t.name)}</span>${t.preset ? '<span class="badge">預設</span>' : ''}</label>
          <span class="tag-n">${fmtNum(usage.get(t.id) || 0)} 個詞條／字義</span>
          <span class="tag-acts">
            <a class="btn sm" href="${openList('tag:' + t.id)}" ${usage.get(t.id) ? '' : 'aria-disabled="true" tabindex="-1"'}>查看</a>
            <button type="button" class="btn sm ghost" data-mv="tag-edit" data-id="${esc(t.id)}" aria-label="編輯標籤 ${esc(t.name)}">${icon('edit')}</button>
            <button type="button" class="btn sm ghost danger" data-mv="tag-del" data-id="${esc(t.id)}" aria-label="刪除標籤 ${esc(t.name)}">${icon('trash')}</button>
          </span></li>`).join('')}</ul>
      <div class="card tag-cross">
        <h3 class="my-sub">交叉篩選</h3>
        <p class="section-note">勾選上方兩個以上的標籤，查看同時具有（或具有任一）標籤的字彙，並可直接建立單字卡、測驗或學習計畫。</p>
        <div class="toggle-group sm" role="group" aria-label="組合方式"><button type="button" data-mv="tag-mode" data-v="any" aria-pressed="${tagMode === 'any'}">任一標籤</button><button type="button" data-mv="tag-mode" data-v="all" aria-pressed="${tagMode === 'all'}">同時具有</button></div>
        <a class="btn sm primary" ${picked.length ? `href="${openList(`tags:${tagMode}:${picked.join(',')}`)}"` : 'aria-disabled="true"'} data-mv="tag-go">查看所選標籤（${fmtNum(picked.length)}）${icon('arrow-right')}</a>
      </div>
    </section>`;
  }

  function render() {
    const y = window.scrollY;
    const focusId = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id : null;
    root.innerHTML = `<div class="view">
      <header class="page-head"><h1 class="page-title">我的單字本</h1>
        <p class="page-desc">${tab === 'notes' ? '個人筆記、記憶口訣與自訂例句。' : tab === 'tags' ? '用自己的標籤分類字彙，再依標籤練習。' : '智慧單字本依學習紀錄自動整理；自訂單字本由妳自己管理。同一個字義可以放在多個單字本，不會重複計算學習紀錄。'}</p></header>
      ${myTabsHTML(tab)}
      ${tab === 'notes' ? notesHTML() : tab === 'tags' ? tagsHTML() : listsHTML()}
    </div>`;
    if (focusId) { const el = root.querySelector('#' + CSS.escape(focusId)); if (el) { el.focus(); if (el.type === 'search') { const v = el.value; el.setSelectionRange(v.length, v.length); } } }
    window.scrollTo(0, y);
  }

  async function editListDialog(l) {
    const r = await modal({
      title: l ? '編輯單字本' : '建立單字本',
      html: `<label class="my-field"><span>名稱</span><input class="input" id="wl-name" maxlength="${NAME_MAX}" value="${esc(l ? l.name : '')}" placeholder="例如：第 3 課補充單字"></label>
        <label class="my-field"><span>說明（選填）</span><textarea class="input" id="wl-desc" rows="3" maxlength="${DESC_MAX}" placeholder="這個單字本的用途">${esc(l ? l.desc : '')}</textarea></label>`,
      onRender: w => setTimeout(() => w.querySelector('#wl-name').focus(), 0),
      actions: [{ label: '取消', kind: 'ghost', value: null }, { label: l ? '儲存' : '建立', kind: 'primary', value: w => {
        const name = w.querySelector('#wl-name').value.trim();
        if (!name) { w.querySelector('#wl-name').focus(); toast('請輸入名稱'); return undefined; }
        return { name, desc: w.querySelector('#wl-desc').value.trim() };
      } }],
    });
    if (!r) return;
    if (l) { mine.updateList(l.id, r); toast('已儲存'); }
    else { const c = mine.createList(r); if (c.ok) toast(`已建立「${c.list.name}」`, { action: { label: '開啟', run: () => { location.hash = openList(c.list.id); } } }); else toast(c.error); }
  }
  async function editTagDialog(t) {
    const r = await modal({
      title: t ? '編輯標籤' : '新增標籤',
      html: `<label class="my-field"><span>標籤名稱</span><input class="input" id="tg-name" maxlength="${TAG_NAME_MAX}" value="${esc(t ? t.name : '')}"></label>
        <fieldset class="my-colors"><legend>顏色</legend>${TAG_COLORS.map((c, i) => `<label class="my-color"><input type="radio" name="tg-color" value="${c.value}" ${(t ? t.color === c.value : i === mine.allTags().length % TAG_COLORS.length) ? 'checked' : ''}><span class="my-tag-dot lg" style="background:${c.value}" aria-hidden="true"></span>${esc(c.label)}</label>`).join('')}
          <label class="my-color"><input type="radio" name="tg-color" value="custom" ${t && !TAG_COLORS.some(c => c.value === t.color) ? 'checked' : ''}>自訂 <input type="color" id="tg-custom" value="${esc(t ? t.color : '#3D7470')}" aria-label="自訂顏色"></label></fieldset>`,
      onRender: w => setTimeout(() => w.querySelector('#tg-name').focus(), 0),
      actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '儲存', kind: 'primary', value: w => {
        const name = w.querySelector('#tg-name').value.trim();
        if (!name) { w.querySelector('#tg-name').focus(); toast('請輸入標籤名稱'); return undefined; }
        let color = w.querySelector('input[name="tg-color"]:checked').value;
        if (color === 'custom') color = w.querySelector('#tg-custom').value.toUpperCase();
        return { name, color };
      } }],
    });
    if (!r) return;
    const res = t ? mine.updateTag(t.id, r) : mine.createTag(r.name, r.color);
    toast(res.ok ? (t ? '已更新標籤' : `已新增標籤「${r.name}」`) : res.error);
  }

  async function onClick(e) {
    const a = e.target.closest('[data-mv]');
    if (!a) return;
    const k = a.dataset.mv;
    if (k === 'new') return editListDialog(null);
    if (k === 'edit') return editListDialog(mine.getList(a.dataset.id));
    if (k === 'copy') { const r = mine.duplicateList(a.dataset.id); toast(r.ok ? `已複製為「${r.list.name}」` : r.error); return; }
    if (k === 'archive') { const l = mine.getList(a.dataset.id); mine.archiveList(l.id, !l.archived); toast(l.archived ? '已取消封存' : '已封存（可勾選「顯示已封存」找回）'); return; }
    if (k === 'delete') {
      const l = mine.getList(a.dataset.id);
      const ok = await modal({ title: `刪除「${l.name}」？`, html: '<p>只會刪除這個單字本本身。單字本中字彙的熟悉度、收藏、複習排程、測驗紀錄與筆記都不會受到影響。</p>', actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '刪除單字本', kind: 'danger-solid', value: 'ok' }] });
      if (ok === 'ok') { mine.deleteList(l.id); toast('已刪除單字本'); }
      return;
    }
    if (k === 'note-edit') return editNote(a.dataset.key);
    if (k === 'note-del') {
      const ok = await modal({ title: '刪除這則筆記？', html: '<p>只會刪除妳寫的筆記與自訂例句，不影響任何學習紀錄。</p>', actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '刪除', kind: 'danger-solid', value: 'ok' }] });
      if (ok === 'ok') { mine.deleteNote(a.dataset.key); toast('已刪除筆記'); }
      return;
    }
    if (k === 'note-open') {
      e.preventDefault();
      const { setPendingScroll } = await import('../nav.js');
      setPendingScroll(a.dataset.eid);
      location.hash = '#/library';
      return;
    }
    if (k === 'tag-new') return editTagDialog(null);
    if (k === 'tag-edit') return editTagDialog(mine.getTag(a.dataset.id));
    if (k === 'tag-del') {
      const t = mine.getTag(a.dataset.id);
      const n = mine.tagUsage().get(t.id) || 0;
      const ok = await modal({ title: `刪除標籤「${t.name}」？`, html: `<p>會從 ${fmtNum(n)} 個詞條／字義移除這個標籤。詞條、字義、熟悉度與所有學習紀錄都不受影響。${t.preset ? '預設標籤刪除後可以再恢復。' : ''}</p>`, actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '刪除標籤', kind: 'danger-solid', value: 'ok' }] });
      if (ok === 'ok') { mine.deleteTag(t.id); tagPick.delete(t.id); toast('已刪除標籤'); }
      return;
    }
    if (k === 'tag-restore') { const n = mine.restorePresets(); toast(`已恢復 ${n} 個預設標籤`); return; }
    if (k === 'tag-mode') { tagMode = a.dataset.v === 'all' ? 'all' : 'any'; render(); return; }
    if (k === 'tag-go' && a.getAttribute('aria-disabled') === 'true') { e.preventDefault(); toast('請先勾選標籤'); }
  }
  function onChange(e) {
    const a = e.target;
    if (a.matches('[data-mv="arch"]')) { showArchived = a.checked; render(); }
    if (a.matches('[data-mv="shownotes"]')) setSetting('showNotes', a.checked);
    if (a.matches('[data-mv="tag-pick"]')) { if (a.checked) tagPick.add(a.value); else tagPick.delete(a.value); render(); }
    if (a.id === 'note-field') { noteField = a.value; render(); }
  }
  let qTimer = null;
  function onInput(e) {
    if (e.target.id !== 'wl-q' && e.target.id !== 'note-q') return;
    clearTimeout(qTimer);
    const v = e.target.value;
    qTimer = setTimeout(() => { q = v; render(); }, 150);
  }
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  let t = null;
  const unsub = mine.subscribe(() => { clearTimeout(t); t = setTimeout(() => { if (!destroyed) render(); }, 50); });
  const unsubS = onSettings(key => { if (key === 'showNotes' || key === '*') render(); });
  render();
  return { destroy() { destroyed = true; unsub(); unsubS(); clearTimeout(t); clearTimeout(qTimer); root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); root.removeEventListener('input', onInput); } };
}
