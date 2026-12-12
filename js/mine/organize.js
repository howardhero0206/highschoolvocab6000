/* ==========================================================================
   Phase 8：整理詞條／字義（加入單字本、標籤、個人筆記）的共用對話框與顯示元件
   字庫、我的單字本、單字卡背面、智慧複習答案頁共用；所有內容只存在學生自己的瀏覽器。
   ========================================================================== */
import { getData, splitPos } from '../data.js';
import { esc, icon, fmtNum, toast, modal } from '../ui.js';
import * as mine from './mstore.js';
import { NOTE_FIELDS, NOTE_EX_MAX, NOTE_FIELD_MAX, TAG_COLORS, TAG_NAME_MAX, NAME_MAX } from './model.js';
import { getSettings } from '../settings.js';

export function targetInfo(kind, id) {
  const data = getData();
  if (kind === 'e') {
    const e = data.byId.get(id);
    return e ? { e, s: null, title: e.headword, sub: '整個詞條（全部字義）' } : null;
  }
  const s = data.senseById.get(id);
  if (!s) return null;
  const e = data.byId.get(data.senseToEntry.get(id));
  return { e, s, title: e ? e.headword : '', sub: s.text };
}

/* ------------------------------ 顯示：標籤小標與個人筆記 ------------------------------ */
export function tagChipsHTML(ids, cls = '') {
  if (!ids || !ids.length) return '';
  const tags = ids.map(id => mine.getTag(id)).filter(Boolean);
  if (!tags.length) return '';
  return `<span class="my-tags ${cls}" aria-label="我的標籤">${tags.map(t => `<span class="my-tag" title="我的標籤（個人分類，非字庫正式分類）"><span class="my-tag-dot" style="background:${esc(t.color)}" aria-hidden="true"></span>${esc(t.name)}</span>`).join('')}</span>`;
}
/* 個人筆記區塊；showEmpty＝沒有筆記時不顯示任何內容 */
export function noteBlockHTML(key, opts = {}) {
  if (!mine.isReady()) return '';
  if (opts.respectSetting !== false && getSettings().showNotes === false) return '';
  const n = mine.getNote(key);
  if (!n) return '';
  const rows = NOTE_FIELDS.filter(f => n.f[f.key]).map(f => `<div class="my-note-row"><dt>${esc(f.label)}</dt><dd>${esc(n.f[f.key])}</dd></div>`).join('');
  const ex = (n.ex || []).map(x => `<li>${x.en ? `<span class="my-note-en" lang="en">${esc(x.en)}</span>` : ''}${x.zh ? `<span class="my-note-zh">${esc(x.zh)}</span>` : ''}</li>`).join('');
  return `<aside class="my-note${opts.compact ? ' compact' : ''}" aria-label="我的筆記">
      <div class="my-note-head">${icon('edit', 'icon-sm')}<span>我的筆記</span><span class="my-note-badge">個人內容・非字庫資料</span>
        ${opts.editable === false ? '' : `<button type="button" class="link-btn my-note-edit" data-my-note="${esc(key)}">編輯</button>`}</div>
      ${rows ? `<dl class="my-note-list">${rows}</dl>` : ''}
      ${ex ? `<div class="my-note-ex"><div class="my-note-ex-t">自訂例句</div><ul>${ex}</ul></div>` : ''}
    </aside>`;
}

/* ------------------------------ 筆記編輯 ------------------------------ */
export async function editNote(key) {
  const kind = key[0], id = key.slice(2);
  const info = targetInfo(kind, id);
  if (!info) return null;
  const cur = mine.getNote(key);
  const f = cur ? cur.f : {};
  const ex = cur ? cur.ex.slice() : [];
  if (!ex.length) ex.push({ en: '', zh: '' });
  const exRow = (x, i) => `<div class="my-ex-row" data-ex="${i}">
      <label class="my-field"><span>自訂英文例句 ${i + 1}</span><textarea class="input" rows="2" maxlength="600" data-exk="en" lang="en" spellcheck="true">${esc(x.en || '')}</textarea></label>
      <label class="my-field"><span>例句中文翻譯 ${i + 1}</span><textarea class="input" rows="2" maxlength="600" data-exk="zh">${esc(x.zh || '')}</textarea></label>
      <button type="button" class="link-btn" data-ex-rm="${i}">移除這個例句</button></div>`;
  const html = `
    <div class="my-target"><b lang="en">${esc(info.title)}</b><span>${esc(info.sub)}</span></div>
    <p class="section-note">筆記與自訂例句只存在妳目前使用的瀏覽器，和正式字庫分開顯示，不會修改或覆蓋學測字庫，也不會上傳。</p>
    <div class="my-fields">
      ${NOTE_FIELDS.map(fd => `<label class="my-field"><span>${esc(fd.label)}</span><textarea class="input" rows="${fd.rows}" maxlength="${NOTE_FIELD_MAX}" data-nf="${fd.key}" placeholder="${esc(fd.ph)}">${esc(f[fd.key] || '')}</textarea></label>`).join('')}
    </div>
    <div class="my-exs" data-exs>${ex.map(exRow).join('')}</div>
    <button type="button" class="btn sm" data-ex-add ${ex.length >= NOTE_EX_MAX ? 'disabled' : ''}>${icon('edit')}新增自訂例句</button>`;
  const collect = w => {
    const fv = {};
    w.querySelectorAll('[data-nf]').forEach(t => { fv[t.dataset.nf] = t.value; });
    const exv = [...w.querySelectorAll('[data-ex]')].map(r => ({ en: r.querySelector('[data-exk="en"]').value, zh: r.querySelector('[data-exk="zh"]').value }));
    return { f: fv, ex: exv };
  };
  const res = await modal({
    title: cur ? '編輯我的筆記' : '新增我的筆記', html,
    onRender: w => {
      w.querySelector('.modal').classList.add('my-note-modal');
      const box = w.querySelector('[data-exs]');
      const redraw = list => { box.innerHTML = list.map(exRow).join(''); w.querySelector('[data-ex-add]').disabled = list.length >= NOTE_EX_MAX; };
      w.addEventListener('click', e => {
        if (e.target.closest('[data-ex-add]')) { const v = collect(w).ex; if (v.length < NOTE_EX_MAX) { v.push({ en: '', zh: '' }); redraw(v); box.querySelector(`[data-ex="${v.length - 1}"] textarea`).focus(); } }
        const rm = e.target.closest('[data-ex-rm]');
        if (rm) { const v = collect(w).ex; v.splice(Number(rm.dataset.exRm), 1); redraw(v.length ? v : [{ en: '', zh: '' }]); }
      });
      setTimeout(() => { const t = w.querySelector('[data-nf="note"]'); if (t) t.focus(); }, 0);
    },
    actions: [
      ...(cur ? [{ label: '刪除筆記', kind: 'danger', value: 'delete' }] : []),
      { label: '取消', kind: 'ghost', value: null },
      { label: '儲存', kind: 'primary', value: w => collect(w) },
    ],
  });
  if (!res) return null;
  if (res === 'delete') {
    const ok = await modal({ title: '刪除這則筆記？', html: '<p>只會刪除妳寫的筆記與自訂例句，不會影響熟悉度、收藏、單字本或任何學習紀錄。</p>', actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '刪除', kind: 'danger-solid', value: 'ok' }] });
    if (ok === 'ok') { mine.deleteNote(key); toast('已刪除筆記'); }
    return null;
  }
  const r = mine.saveNote(key, res);
  if (!r.ok) { toast(r.error); return null; }
  toast(r.deleted ? '筆記內容已清空並刪除' : r.empty ? '沒有輸入任何內容，未建立筆記' : '已儲存筆記');
  return r.note || null;
}

/* ------------------------------ 加入單字本、標籤 ------------------------------ */
function inListState(list, kind, id, data) {
  if (kind === 'e') {
    if (list.items.some(i => i.k === 'e' && i.id === id)) return 'on';
    const sids = new Set(data.senseIdsByEntry.get(id) || []);
    return list.items.some(i => i.k === 's' && sids.has(i.id)) ? 'partial' : 'off';
  }
  const eid = data.senseToEntry.get(id);
  return list.items.some(i => (i.k === 's' && i.id === id) || (i.k === 'e' && i.id === eid)) ? 'on' : 'off';
}
export async function organize(kind, id) {
  const data = getData();
  const info = targetInfo(kind, id);
  if (!info) return;
  const key = (kind === 'e' ? 'e:' : 's:') + id;
  const body = () => {
    const lists = mine.allLists({ archived: false });
    const myTags = mine.tagsOf(key);
    const inherited = kind === 's' && info.e ? mine.tagsOf('e:' + info.e.entryId) : [];
    const note = mine.getNote(key);
    return `
      <div class="my-target"><b lang="en">${esc(info.title)}</b><span>${esc(info.sub)}</span></div>
      <h3 class="my-sub">加入單字本</h3>
      ${lists.length ? `<div class="my-check-list" role="group" aria-label="單字本">${lists.map(l => {
        const s = inListState(l, kind, id, data);
        return `<label class="my-check"><input type="checkbox" data-org-list="${esc(l.id)}" ${s === 'on' ? 'checked' : ''} ${s === 'partial' ? 'data-partial="1"' : ''}><span>${esc(l.name)}</span><span class="n">${fmtNum(mine.senseIdsOf(l.id).length)} 個字義${s === 'partial' ? '・已有部分字義' : ''}</span></label>`;
      }).join('')}</div>` : '<p class="section-note">還沒有自訂單字本，可以在下方建立。</p>'}
      <div class="my-inline-new"><label class="sr-only" for="org-new-list">新單字本名稱</label><input class="input" id="org-new-list" maxlength="${NAME_MAX}" placeholder="新單字本名稱"><button type="button" class="btn sm" data-org-new-list>建立並加入</button></div>
      <h3 class="my-sub">我的標籤 <span class="section-note">個人分類，不是字庫的正式分類</span></h3>
      <div class="chips my-tag-chips" role="group" aria-label="標籤">${mine.allTags().map(t => `<button type="button" class="chip" data-org-tag="${esc(t.id)}" aria-pressed="${myTags.includes(t.id)}"><span class="my-tag-dot" style="background:${esc(t.color)}" aria-hidden="true"></span>${esc(t.name)}</button>`).join('')}</div>
      ${inherited.length ? `<p class="section-note">這個字義也套用了詞條的標籤：${inherited.map(t => esc((mine.getTag(t) || {}).name || '')).join('、')}</p>` : ''}
      <div class="my-inline-new"><label class="sr-only" for="org-new-tag">新標籤名稱</label><input class="input" id="org-new-tag" maxlength="${TAG_NAME_MAX}" placeholder="新標籤名稱"><button type="button" class="btn sm" data-org-new-tag>建立並加上</button></div>
      <h3 class="my-sub">我的筆記</h3>
      <p class="section-note">${note ? '已有筆記。' : '個人筆記、記憶口訣、自訂例句、老師補充等。'}</p>
      <button type="button" class="btn sm" data-org-note>${icon('edit')}${note ? '編輯筆記' : '新增筆記'}</button>`;
  };
  let openNote = false;
  await modal({
    title: kind === 'e' ? '整理詞條' : '整理字義', html: body(),
    onRender: w => {
      w.querySelector('.modal').classList.add('my-org-modal');
      const mb = w.querySelector('.modal-body');
      const refresh = focusSel => { mb.innerHTML = body(); w.querySelectorAll('[data-partial]').forEach(c => { c.indeterminate = true; }); if (focusSel) { const el = mb.querySelector(focusSel); if (el) el.focus(); } };
      w.querySelectorAll('[data-partial]').forEach(c => { c.indeterminate = true; });
      mb.addEventListener('change', e => {
        const c = e.target.closest('[data-org-list]');
        if (!c) return;
        const lid = c.dataset.orgList;
        const l = mine.getList(lid);
        if (c.checked) { mine.addToList(lid, [{ k: kind, id }]); toast(`已加入「${l.name}」`); }
        else { mine.removeFromList(lid, [{ k: kind, id }]); toast(`已從「${l.name}」移除`); }
        refresh(`[data-org-list="${CSS.escape(lid)}"]`);
      });
      mb.addEventListener('click', e => {
        const tg = e.target.closest('[data-org-tag]');
        if (tg) { const on = tg.getAttribute('aria-pressed') !== 'true'; mine.applyTag([key], tg.dataset.orgTag, on); refresh(`[data-org-tag="${CSS.escape(tg.dataset.orgTag)}"]`); return; }
        if (e.target.closest('[data-org-new-list]')) {
          const inp = mb.querySelector('#org-new-list');
          const name = inp.value.trim();
          if (!name) { inp.focus(); toast('請輸入單字本名稱'); return; }
          const r = mine.createList({ name, items: [{ k: kind, id }] });
          if (!r.ok) { toast(r.error); return; }
          toast(`已建立「${r.list.name}」並加入`);
          refresh('#org-new-list');
          return;
        }
        if (e.target.closest('[data-org-new-tag]')) {
          const inp = mb.querySelector('#org-new-tag');
          const r = mine.createTag(inp.value, TAG_COLORS[mine.allTags().length % TAG_COLORS.length].value);
          if (!r.ok) { toast(r.error); inp.focus(); return; }
          mine.applyTag([key], r.tag.id, true);
          refresh('#org-new-tag');
          return;
        }
        if (e.target.closest('[data-org-note]')) { openNote = true; w.querySelector('.modal-actions .btn').click(); }
      });
      mb.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        if (e.target.id === 'org-new-list') { e.preventDefault(); mb.querySelector('[data-org-new-list]').click(); }
        if (e.target.id === 'org-new-tag') { e.preventDefault(); mb.querySelector('[data-org-new-tag]').click(); }
      });
    },
    actions: [{ label: '完成', kind: 'primary', value: true }],
  });
  if (openNote) await editNote(key);
}

/* 批次：把多個目標加入單字本（可建立新單字本） */
export async function batchAddToList(items, label) {
  const lists = mine.allLists({ archived: false });
  const html = `<p>${esc(label)}</p>
    <div class="radio-list" role="radiogroup" aria-label="加入哪個單字本">
      ${lists.map((l, i) => `<label class="radio-item"><input type="radio" name="blist" value="${esc(l.id)}" ${i === 0 ? 'checked' : ''}><span><span class="t">${esc(l.name)}</span><br><span class="d">${fmtNum(mine.senseIdsOf(l.id).length)} 個字義</span></span></label>`).join('')}
      <label class="radio-item"><input type="radio" name="blist" value="__new" ${lists.length ? '' : 'checked'}><span><span class="t">建立新的單字本</span></span></label>
    </div>
    <label class="my-field"><span>新單字本名稱</span><input class="input" id="blist-name" maxlength="${NAME_MAX}" placeholder="例如：第 3 課補充單字"></label>`;
  const r = await modal({
    title: '加入單字本', html,
    actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '加入', kind: 'primary', value: w => {
      const v = w.querySelector('input[name="blist"]:checked').value;
      const name = w.querySelector('#blist-name').value.trim();
      if (v === '__new' && !name) { w.querySelector('#blist-name').focus(); toast('請輸入單字本名稱'); return undefined; }
      return { v, name };
    } }],
  });
  if (!r) return 0;
  if (r.v === '__new') {
    const c = mine.createList({ name: r.name, items });
    if (!c.ok) { toast(c.error); return 0; }
    toast(`已建立「${c.list.name}」，加入 ${fmtNum(c.added)} 個項目`);
    return c.added;
  }
  const n = mine.addToList(r.v, items);
  toast(n ? `已加入 ${fmtNum(n)} 個項目到「${mine.getList(r.v).name}」` : '所選項目都已在這個單字本中');
  return n;
}
/* 批次：加上／移除一個標籤 */
export async function batchTag(keys, on) {
  const tags = mine.allTags();
  const r = await modal({
    title: on ? '加上標籤' : '移除標籤',
    html: `<p>${on ? '選擇要加上的標籤' : '選擇要移除的標籤'}（套用到 ${fmtNum(keys.length)} 個所選詞條）。</p>
      <div class="radio-list" role="radiogroup" aria-label="標籤">${tags.map((t, i) => `<label class="radio-item"><input type="radio" name="btag" value="${esc(t.id)}" ${i === 0 ? 'checked' : ''}><span><span class="t"><span class="my-tag-dot" style="background:${esc(t.color)}" aria-hidden="true"></span> ${esc(t.name)}</span></span></label>`).join('')}</div>`,
    actions: [{ label: '取消', kind: 'ghost', value: null }, { label: on ? '加上' : '移除', kind: 'primary', value: w => { const c = w.querySelector('input[name="btag"]:checked'); return c ? c.value : null; } }],
  });
  if (!r) return 0;
  const n = mine.applyTag(keys, r, on);
  const t = mine.getTag(r);
  toast(n ? `已${on ? '加上' : '移除'}標籤「${t ? t.name : ''}」（${fmtNum(n)} 個）` : '所選項目已是此狀態');
  return n;
}
/* 字義的簡短說明（列表、筆記頁使用） */
export function senseLine(s) { const p = splitPos(s); return (p.pos ? p.pos + ' ' : '') + p.rest; }
