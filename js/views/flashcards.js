/* ==========================================================================
   單字卡(Phase 3)：學習設定 → 練習 → 完成報告
   - 評價與既有「個別字義熟悉度」整合：不會→不熟悉、不確定→模糊印象、會→大致熟悉(已熟練維持不降級)、
     另可手動標記已熟練；只更新卡片上呈現(也就是學生看到並評價)的字義，不會套用到同一詞條的其他字義。
   - 正式評價另存作答紀錄(reviewLogs)，與翻卡、跳過、上一張等操作分開。
   - 進度(範圍、順序、位置、各卡結果、時間、復原紀錄)每次操作後自動儲存，可繼續、重新開始或放棄。
   ========================================================================== */
import * as store from '../store.js';
import * as reviewlog from '../reviewlog.js';
import * as sess from '../flashcards/session.js';
import * as speech from '../flashcards/speech.js';
import { getData } from '../data.js';
import { LEVELS, levelLabel } from '../levels.js';
import { getSettings, onSettings, getViewState } from '../settings.js';
import { defaultState, sanitizeState, filterAndSort } from '../search.js';
import { esc, icon, fmtNum, fmtTime, toast, modal, createDrawer } from '../ui.js';
import {
  MODES, BASE_MODES, MODE_LABEL, SIZES, ORDERS, MULTI_SENSE_MIN, defaultConfig, sanitizeConfig, effectiveUnit,
  selectScope, buildDeck, describeConfig, clozeFor, mulberry32,
} from '../flashcards/deck.js';
import { getFc, setFc, onFc, resetFcDisplay, prefersReducedMotion, FC_DISPLAY, CARD_FONTS, FLIP_SECONDS, RATES, REPEATS } from '../flashcards/fcsettings.js';
import { cardModel, visibleSenses, frontHTML, backHTML, RATING_UI } from '../flashcards/render.js';
import { attachSwipe } from '../flashcards/gesture.js';
import { take as takePlanHandoff } from '../planner/handoff.js';
import * as mine from '../mine/mstore.js';
import { noteBlockHTML } from '../mine/organize.js';
import { SMART, smartCounts, resolve as resolveList, baseFor as wlBase } from '../mine/smart.js';

export const FC_SHORTCUTS = [
  ['Space', '翻面'],
  ['←', '不會(標記為不熟悉)'],
  ['→', '會(標記為大致熟悉；已熟練的字義維持已熟練)'],
  ['↑', '不確定(標記為模糊印象)'],
  ['U', '復原上一個操作(熟悉度與作答紀錄一併復原)'],
  ['S', '收藏／取消收藏目前的卡片'],
  ['P', '播放英文發音'],
  ['Esc', '離開專注模式或全螢幕'],
  ['?', '開啟這個快捷鍵說明'],
];
const RESULT_LABEL = { again: '不會', hard: '不確定', good: '會', skip: '跳過' };
const DIR_OF = { again: 'left', hard: 'up', good: 'right', mastered: 'right' };
const ORDER_RANK = { again: 0, hard: 1, good: 2, mastered: 2 };

/* 評價對應的熟悉度：會＝大致熟悉，但已熟練答對時維持原狀(不降級) */
export function levelFor(rating, current) {
  if (rating === 'again') return 1;
  if (rating === 'hard') return 2;
  if (rating === 'mastered') return 4;
  return current === 4 ? 4 : 3;
}

export function createFlashcardsView(root) {
  const data = getData();
  let fc = getFc();
  let cfg = sanitizeConfig(fc.lastConfig || defaultConfig());
  let session = null;
  let screen = 'loading';
  let busy = false;
  let destroyed = false;
  let lastInteractionAt = Date.now();
  let cardShownAt = Date.now();
  let cardState = freshState();
  let focusMode = false, fsActive = false;
  let autoFlipTimer = null, tickTimer = null, busyTimer = null;
  let swipe = null;
  let showList = false;
  let settingsDrawer = null;
  const cleanups = [];
  const speechOK = speech.supported();
  const params = parseQuery();
  if (location.hash.includes('?')) { try { history.replaceState(null, '', '#/flashcards'); } catch (e) { /* noop */ } }

  function freshState() { return { flipped: false, flippedOnce: false, ps: {}, extOpen: false, typed: '', checked: false, correct: null, hint: false }; }
  function parseQuery() {
    const q = (location.hash.split('?')[1] || '');
    const out = {};
    q.split('&').forEach(kv => { const [k, v] = kv.split('='); if (k) out[k] = decodeURIComponent(v || ''); });
    return out;
  }
  const $ = sel => root.querySelector(sel);
  const reduced = () => prefersReducedMotion();
  const markInteraction = () => { lastInteractionAt = Date.now(); };
  const voiceOpts = () => ({ accent: fc.accent, voiceURI: fc.voiceURI, rate: fc.rate, repeat: fc.repeat });
  const overlayOpen = () => !!document.querySelector('.modal-wrap') || !!(settingsDrawer && settingsDrawer.isOpen);
  /* Phase 8：卡片背面顯示個人筆記(依「顯示個人筆記」設定；與正式字庫分開標示) */
  const noteFor = key => noteBlockHTML(key, { compact: true, editable: false });
  const ctxFor = () => ({ fc, state: cardState, speechOK, level: store.getSenseLevel, cloze: clozeFor, note: noteFor });
  const curCard = () => (session && session.cards[session.pos]) || null;

  function save() {
    if (!session) return;
    sess.tick(session, lastInteractionAt, document.visibilityState === 'visible' && screen === 'study');
    sess.save(session);
  }

  /* ============================== 學習設定 ============================== */
  let baseCache = { key: '', map: null, count: 0 };
  function baseFor(source, wkey) {
    if (source === 'all') return { map: null, count: data.entries.length };
    /* Phase 8：我的單字本 */
    if (source === 'wlist') { const map = wkey ? wlBase(wkey) : new Map(); return { map, count: map.size }; }
    const view = source === 'my' ? 'my' : 'library';
    const st = sanitizeState(getViewState(view) || defaultState());
    const key = source + JSON.stringify(st) + store.allEntryRecs().length + ':' + store.allSenseRecs().length;
    if (baseCache.key !== key) {
      const res = filterAndSort(data, st, { forceFav: source === 'my' });
      const map = new Map();
      res.items.forEach(it => map.set(it.e.entryId, it.matched));
      baseCache = { key, map, count: res.entryCount, senses: res.senseCount };
    }
    return baseCache;
  }
  function preview(config) {
    const base = baseFor(config.source, config.wlistKey);
    const scope = selectScope(data, config, { level: store.getSenseLevel, entryFav: store.isEntryFav, senseFav: store.isSenseFav, base: base.map });
    const deck = buildDeck(data, config, scope, { speech: speechOK, seed: 1, mergeGroups: fc.mergeGroups });
    return { scope, deck };
  }

  function staticCounts() {
    const years = new Map(), parts = new Map(), levels = [0, 0, 0, 0, 0];
    let fav = 0, multi = 0, multiPos = 0, repeated = 0;
    data.entries.forEach(e => {
      (e.senses || []).forEach(s => {
        years.set(s._.year, (years.get(s._.year) || 0) + 1);
        parts.set(s._.part, (parts.get(s._.part) || 0) + 1);
        levels[store.getSenseLevel(s.senseId)]++;
      });
      if (store.isEntryFav(e.entryId) || (e.senses || []).some(s => store.isSenseFav(s.senseId))) fav++;
      if ((e.senses || []).length >= MULTI_SENSE_MIN) multi++;
      if (e._.multiPos) multiPos++;
      if (e._.repeated) repeated++;
    });
    return { years, parts, levels, fav, multi, multiPos, repeated };
  }

  function wlistChips() {
    const counts = smartCounts();
    const smart = SMART.filter(x => counts[x.key] > 0);
    const lists = mine.isReady() ? mine.allLists({ archived: false }) : [];
    return `<div class="chips fc-wlist-chips" role="group" aria-label="選擇單字本">
      ${smart.map(x => chip('wlistKey', 'smart:' + x.key, x.label, cfg.wlistKey === 'smart:' + x.key, counts[x.key])).join('')}
      ${lists.map(l => chip('wlistKey', l.id, l.name, cfg.wlistKey === l.id, mine.senseIdsOf(l.id).length)).join('')}
    </div>${!cfg.wlistKey ? '<p class="fc-hint">請選擇一個單字本。</p>' : ''}${!smart.length && !lists.length ? '<p class="fc-hint">目前沒有含字義的單字本。<a href="#/my?tab=lists">前往我的單字本</a></p>' : ''}`;
  }
  function chip(group, value, label, on, n, extra = '', disabled = false) {
    return `<button type="button" class="chip" data-cfg="${group}" data-v="${esc(String(value))}" aria-pressed="${on}" ${disabled ? 'disabled' : ''}>${extra}${esc(label)}${n != null ? ` <span class="n">${fmtNum(n)}</span>` : ''}</button>`;
  }
  function seg(group, items, cur, label) {
    return `<div class="toggle-group fc-seg" role="group" aria-label="${esc(label)}">${items.map(([v, l, dis]) =>
      `<button type="button" data-cfg="${group}" data-v="${esc(String(v))}" aria-pressed="${String(cur) === String(v)}" ${dis ? 'disabled' : ''}>${esc(l)}</button>`).join('')}</div>`;
  }

  function relTime(ts) {
    if (!ts) return '';
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return '剛剛';
    if (m < 60) return `${m} 分鐘前`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} 小時前`;
    return fmtTime(ts);
  }
  function modeOfSession(s) {
    return s.config && s.config.mode ? MODE_LABEL[s.config.mode] || '' : '';
  }

  function resumePanel() {
    if (!session) return '';
    const t = sess.tally(session);
    if (session.status === 'active') {
      return `<section class="card fc-resume" aria-labelledby="fc-resume-h">
        <div class="fc-resume-icon">${icon('cards')}</div>
        <div class="fc-resume-body">
          <h2 id="fc-resume-h" class="fc-resume-title">繼續上次的單字卡練習</h2>
          <p class="fc-resume-desc"><span>${esc(modeOfSession(session))}・${esc(session.label)}</span>
            <span>已完成 <strong>${fmtNum(t.handled)}</strong> / ${fmtNum(t.total)} 張(剩餘 ${fmtNum(t.remaining)} 張)・最近操作 ${esc(relTime(session.updatedAt))}</span></p>
        </div>
        <div class="fc-resume-actions">
          <button type="button" class="btn primary" data-fc="resume">${icon('arrow-right')}繼續上次練習</button>
          <button type="button" class="btn" data-fc="restart">${icon('refresh')}重新開始</button>
          <button type="button" class="btn ghost fc-danger" data-fc="abandon">${icon('trash')}放棄本輪</button>
        </div>
      </section>`;
    }
    return `<section class="card fc-resume done">
      <div class="fc-resume-icon">${icon('check')}</div>
      <div class="fc-resume-body"><h2 class="fc-resume-title">上一輪練習已完成</h2>
        <p class="fc-resume-desc"><span>${esc(modeOfSession(session))}・${esc(session.label)}</span><span>${fmtTime(session.finishedAt)} 完成・會 ${fmtNum(t.good)}・不確定 ${fmtNum(t.hard)}・不會 ${fmtNum(t.again)}</span></p></div>
      <div class="fc-resume-actions"><button type="button" class="btn" data-fc="show-report">${icon('chart')}查看報告</button></div>
    </section>`;
  }

  function renderSetup(opts = {}) {
    screen = 'setup';
    stopStudyTimers();
    setFocus(false);
    document.body.classList.remove('fc-studying');
    const sc = staticCounts();
    const lib = baseFor('library'), my = baseFor('my');
    const { scope, deck } = preview(cfg);
    const unit = effectiveUnit(cfg);
    const total = deck.available;
    const n = deck.cards.length;
    const skipNotes = [];
    if (deck.skipped.cloze) skipNotes.push(`${fmtNum(deck.skipped.cloze)} 張因例句無法可靠挖空而略過`);
    if (deck.skipped.speech) skipNotes.push(`${fmtNum(deck.skipped.speech)} 張因裝置不支援語音而略過`);
    if (deck.skipped.mode) skipNotes.push(`${fmtNum(deck.skipped.mode)} 張不適用所選的混合模式而略過`);
    if (deck.skipped.original) skipNotes.push(unit === 'entry'
      ? `一般字義模式只評價一般字義，${fmtNum(deck.skipped.original)} 個詞條在目前範圍內沒有一般字義，不製成卡片`
      : `一般字義模式只評價一般字義，${fmtNum(deck.skipped.original)} 個熟字僻義不製成卡片`);
    const focusKey = opts.focus || null;

    root.innerHTML = `<div class="view fc-view">
      <header class="page-head">
        <h1 class="page-title">單字卡</h1>
        <p class="page-desc">選擇學習範圍與模式後開始練習。點一下卡片翻面，向右滑＝會、向左滑＝不會、向上滑＝不確定；妳的評價會直接更新每個字義的熟悉度。</p>
      </header>
      ${resumePanel()}
      <div class="fc-setup">
        <div class="fc-setup-main">
          <section class="card fc-sec" aria-labelledby="fc-h-scope">
            <h2 class="fc-sec-title" id="fc-h-scope">學習範圍</h2>
            <div class="fc-field">
              <div class="fc-label">從哪裡選字</div>
              <div class="chips">
                ${chip('source', 'all', '分級字庫(全部)', cfg.source === 'all', data.entries.length)}
                ${chip('source', 'library', '目前字庫篩選結果', cfg.source === 'library', lib.count)}
                ${chip('source', 'my', '我的收藏', cfg.source === 'my', my.count)}
                ${chip('source', 'wlist', '我的單字本', cfg.source === 'wlist', null)}
              </div>
              ${cfg.source === 'wlist' ? wlistChips() : ''}
              ${cfg.source === 'library' || cfg.source === 'my' ? `<p class="fc-hint">${cfg.source === 'library' ? '使用「分級字庫」頁目前的搜尋與篩選條件' : '使用「我的單字本」頁目前的搜尋與篩選條件'}，再套用下方條件。<a href="#/${cfg.source === 'my' ? 'my' : 'library'}">調整篩選</a></p>` : ''}
            </div>
            <div class="fc-field">
              <div class="fc-label">官方級別 <span class="fc-label-note">可多選，不選＝全部</span></div>
              <div class="chips">${data.years.map(y => chip('years', y, `Level ${y}`, cfg.years.includes(y), sc.years.get(y) || 0)).join('')}</div>
            </div>
            ${data.parts.length ? `<div class="fc-field">
              <div class="fc-label">大題 <span class="fc-label-note">可多選，不選＝全部</span></div>
              <div class="chips">${data.parts.map(p => chip('parts', p.code, p.label, cfg.parts.includes(p.code), sc.parts.get(p.code) || 0)).join('')}</div>
            </div>` : ''}
            <div class="fc-field">
              <div class="fc-label">字義範圍</div>
              ${seg('kinds', [['original', '一般字義'], ['extended', '熟字僻義'], ['all', '全部字義']], cfg.kinds, '字義範圍')}
            </div>
            <div class="fc-field">
              <div class="fc-label">熟悉度 <span class="fc-label-note">依個別字義，可多選，不選＝全部</span></div>
              <div class="chips">${LEVELS.map(l => chip('levels', l.value, l.label, cfg.levels.includes(l.value), sc.levels[l.value], `<span class="lv-dot lv-${l.value}"></span>`)).join('')}</div>
            </div>
            <div class="fc-field">
              <div class="fc-label">其他條件 <span class="fc-label-note">同時符合</span></div>
              <div class="chips">
                ${chip('fav', 1, '收藏單字', cfg.fav, sc.fav, icon('star', 'icon-sm'))}
                ${chip('multiSense', 1, `多義字(${MULTI_SENSE_MIN} 個以上字義)`, cfg.multiSense, sc.multi)}
                ${chip('multiPos', 1, '多詞性字彙', cfg.multiPos, sc.multiPos)}
                ${chip('repeated', 1, '歷屆重複出現', cfg.repeated, sc.repeated)}
              </div>
            </div>
          </section>

          <section class="card fc-sec" aria-labelledby="fc-h-mode">
            <h2 class="fc-sec-title" id="fc-h-mode">卡片與模式</h2>
            <div class="fc-field">
              <div class="fc-label">卡片單位</div>
              ${seg('unit', [['sense', '個別字義(一張卡一個字義)', cfg.mode === 'multi'], ['entry', '全部詞條(一張卡一個詞條)']], unit, '卡片單位')}
              ${cfg.mode === 'multi' ? '<p class="fc-hint">多重字義模式固定以詞條為單位，並可分別評價每個字義。</p>' : ''}
            </div>
            <div class="fc-field">
              <div class="fc-label">學習模式</div>
              <div class="fc-modes" role="radiogroup" aria-label="學習模式">
                ${MODES.map(m => {
                  const dis = m.speech && !speechOK;
                  return `<button type="button" class="fc-mode" role="radio" data-cfg="mode" data-v="${m.key}" aria-checked="${cfg.mode === m.key}" ${dis ? 'disabled' : ''}>
                    <span class="fc-mode-icon">${icon(m.icon)}</span><span class="fc-mode-text"><span class="t">${esc(m.label)}</span><span class="d">${esc(dis ? '此裝置不支援語音，無法使用' : m.desc)}</span></span></button>`;
                }).join('')}
              </div>
              ${cfg.mode === 'mixed' ? `<div class="fc-mix" role="group" aria-label="混合的學習方式">
                <div class="fc-label sub">混合以下方式(至少一種)</div>
                <div class="chips">${BASE_MODES.map(k => {
                  const m = MODES.find(x => x.key === k);
                  const dis = (m.speech && !speechOK) || (k === 'multi' && unit !== 'entry');
                  return chip('mixModes', k, m.label, cfg.mixModes.includes(k) && !dis, null, '', dis);
                }).join('')}</div>
                ${unit !== 'entry' ? '<p class="fc-hint">「多重字義」需選擇「全部詞條」卡片單位才能混合。</p>' : ''}
              </div>` : ''}
              ${!speechOK ? `<p class="fc-hint warn">${icon('info', 'icon-sm')}這個瀏覽器不支援語音播放(Web Speech API)，聽音辨義與聽音拼字暫時無法使用，其他模式不受影響。</p>` : ''}
            </div>
            <div class="fc-field">
              <div class="fc-label">每輪張數</div>
              ${seg('size', SIZES.map(s => [s, s ? `${s} 張` : '全部']), cfg.size, '每輪張數')}
            </div>
            <div class="fc-field">
              <div class="fc-label">順序</div>
              ${seg('order', ORDERS.map(o => [o.key, o.label]), cfg.order, '卡片順序')}
            </div>
          </section>
        </div>

        <aside class="card fc-summary" aria-labelledby="fc-h-sum">
          <h2 class="fc-sec-title" id="fc-h-sum">本輪內容</h2>
          <dl class="fc-sum-kv" aria-live="polite">
            <div><dt><span class="fc-dt-long">符合條件的</span>詞條</dt><dd data-k="entries">${fmtNum(scope.entryCount)}</dd></div>
            <div><dt><span class="fc-dt-long">符合條件的</span>字義</dt><dd data-k="senses">${fmtNum(scope.senseCount)}</dd></div>
            <div><dt>可製成卡片</dt><dd data-k="available">${fmtNum(total)}</dd></div>
            <div class="big"><dt>本輪卡片</dt><dd data-k="cards">${fmtNum(n)}<span class="unit">張</span></dd></div>
          </dl>
          ${skipNotes.length ? `<p class="fc-sum-note">${esc(skipNotes.join('；'))}。</p>` : ''}
          <p class="fc-sum-desc">${esc(MODE_LABEL[cfg.mode])}・${unit === 'entry' ? '一張卡一個詞條' : '一張卡一個字義'}・${esc((ORDERS.find(o => o.key === cfg.order) || ORDERS[0]).label)}</p>
          <button type="button" class="btn primary fc-start" data-fc="start" ${n ? '' : 'disabled'}>${icon('cards')}開始練習${n ? `<span class="fc-start-n">(${fmtNum(n)} 張)</span>` : ''}</button>
          ${n ? '' : '<p class="fc-sum-note">沒有符合條件的卡片，請放寬範圍。</p>'}
          <div class="fc-sum-links">
            <button type="button" class="link-btn" data-fc="open-settings">${icon('sliders', 'icon-sm')}顯示與發音設定</button>
            <button type="button" class="link-btn hide-touch" data-fc="shortcuts">${icon('keyboard', 'icon-sm')}快捷鍵說明</button>
            <button type="button" class="link-btn" data-fc="reset-config">${icon('undo', 'icon-sm')}重設條件</button>
          </div>
        </aside>
      </div>
    </div>`;
    if (focusKey) {
      const el = root.querySelector(`[data-cfg="${focusKey.g}"][data-v="${CSS.escape(focusKey.v)}"]`);
      if (el) el.focus({ preventScroll: true });
    }
  }

  function onSetupClick(e) {
    const b = e.target.closest('[data-cfg]');
    if (!b || b.disabled) return false;
    const g = b.dataset.cfg;
    let v = b.dataset.v;
    const next = { ...cfg, years: cfg.years.slice(), parts: cfg.parts.slice(), levels: cfg.levels.slice(), mixModes: cfg.mixModes.slice() };
    if (g === 'years' || g === 'levels') v = Number(v);
    if (g === 'size') v = Number(v);
    if (['years', 'parts', 'levels'].includes(g)) {
      const i = next[g].indexOf(v);
      if (i === -1) next[g].push(v); else next[g].splice(i, 1);
    } else if (g === 'mixModes') {
      const i = next.mixModes.indexOf(v);
      if (i === -1) next.mixModes.push(v);
      else if (next.mixModes.length > 1) next.mixModes.splice(i, 1);
      else { toast('混合模式至少需要一種學習方式'); return true; }
    } else if (['fav', 'multiSense', 'multiPos', 'repeated'].includes(g)) next[g] = !next[g];
    else next[g] = v;
    if (g === 'source' && v === 'wlist' && !next.wlistKey) { const ls = mine.isReady() ? mine.allLists({ archived: false }) : []; const c0 = smartCounts(); const f0 = SMART.find(x => c0[x.key] > 0); next.wlistKey = ls.length ? ls[0].id : (f0 ? 'smart:' + f0.key : null); }
    cfg = sanitizeConfig(next);
    setFc('lastConfig', cfg);
    const y = window.scrollY;
    renderSetup({ focus: { g, v: String(b.dataset.v) } });
    window.scrollTo(0, y);
    return true;
  }

  /* ============================== 開始／繼續／放棄 ============================== */
  async function confirmReplace() {
    if (!session || session.status !== 'active') return true;
    const t = sess.tally(session);
    const v = await modal({
      title: '要放棄目前的練習嗎？',
      html: `<p>上一輪單字卡練習還有 ${fmtNum(t.remaining)} 張尚未完成。開始新的一輪會放棄上一輪的進度(已經更新的熟悉度與作答紀錄會保留)。</p>`,
      actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '繼續上次練習', kind: '', value: 'resume' }, { label: '放棄並開始新的一輪', kind: 'primary', value: 'new' }],
    });
    if (v === 'resume') { enterStudy(); return false; }
    return v === 'new';
  }

  async function startNew(config, cardsOverride, extra = {}) {
    if (!(await confirmReplace())) return;
    const seed = 1 + Math.floor(Math.random() * 2147483646);
    let cards;
    if (cardsOverride) {
      cards = cardsOverride.map(c => ({ ...c, s: c.s.slice() }));
      if (config.order === 'random') {
        const rnd = mulberry32(seed);
        for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; }
      }
    } else {
      const base = baseFor(config.source, config.wlistKey);
      const scope = selectScope(data, config, { level: store.getSenseLevel, entryFav: store.isEntryFav, senseFav: store.isSenseFav, base: base.map });
      cards = buildDeck(data, config, scope, { speech: speechOK, seed, mergeGroups: fc.mergeGroups }).cards;
    }
    if (!cards.length) { toast('沒有符合條件的卡片'); return; }
    session = sess.create({ ...config }, cards, { label: extra.label || describeConfig({ ...config, wlistTitle: config.source === 'wlist' && config.wlistKey ? ((resolveList(config.wlistKey) || {}).title || '') : '' }, data), origin: extra.origin || null });
    session.config.seed = seed;
    sess.save(session);
    showList = false;
    enterStudy();
  }

  /*
    Phase 6：由學習計畫的任務開始(新字義、一般字義、多義字、收藏、弱點推薦)。
    範圍經 sessionStorage 一次性交接；依計畫的優先順序建立卡片，評價規則與一般單字卡完全相同。
  */
  async function startFromPlan() {
    const h = takePlanHandoff('flashcards');
    if (!h) { toast('沒有收到學習計畫的範圍，請從「學習計畫」重新開始任務'); return; }
    const mode = ['en-zh', 'original', 'multi'].includes(h.mode) ? h.mode : 'en-zh';
    const unit = mode === 'multi' || h.unit === 'entry' ? 'entry' : 'sense';
    const ids = h.ids.filter(sid => data.senseById.has(sid));
    const rank = new Map(ids.map((sid, i) => [sid, i]));
    const byEntry = new Map();
    ids.forEach(sid => {
      const eid = data.senseToEntry.get(sid);
      if (!byEntry.has(eid)) byEntry.set(eid, []);
      byEntry.get(eid).push(data.senseById.get(sid));
    });
    const items = [...byEntry.entries()].map(([eid, senses]) => ({ e: data.byId.get(eid), senses })).filter(it => it.e);
    const config = sanitizeConfig({ ...defaultConfig(), mode, unit, size: 0, order: 'original' });
    const deck = buildDeck(data, config, { items, entryCount: items.length, senseCount: ids.length }, { speech: speechOK, seed: 1, mergeGroups: fc.mergeGroups });
    const cards = deck.cards.slice().sort((a, b) => Math.min(...a.s.map(x => rank.get(x) ?? 1e9)) - Math.min(...b.s.map(x => rank.get(x) ?? 1e9)));
    if (!cards.length) { toast('這個任務目前沒有可練習的卡片'); return; }
    await startNew(config, cards, { label: String(h.label || '學習計畫').slice(0, 60), origin: { planId: h.planId || null, task: h.task || null } });
  }

  async function restartSession() {
    if (!session) return;
    const ok = await modal({
      title: '重新開始本輪？',
      html: '<p>本輪的卡片會從第一張重新開始，進度與本輪統計歸零。已經更新的熟悉度與作答紀錄會保留。</p>',
      actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '重新開始', kind: 'primary', value: 'ok' }],
    });
    if (ok !== 'ok') return;
    const now = Date.now();
    Object.assign(session, { status: 'active', pos: 0, results: session.cards.map(() => null), stack: [], favAdded: [], activeMs: 0, startedAt: now, lastTickAt: now, finishedAt: null, flips: 0 });
    sess.save(session);
    enterStudy();
    toast('已重新開始本輪');
  }

  async function abandonSession() {
    if (!session) return;
    const ok = await modal({
      title: '放棄本輪練習？',
      html: '<p>將刪除本輪的進度(卡片順序、目前位置與本輪統計)。已經更新的熟悉度、收藏與作答紀錄會保留。</p>',
      actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '放棄本輪', kind: 'danger-solid', value: 'ok' }],
    });
    if (ok !== 'ok') return;
    sess.clear();
    session = null;
    renderSetup();
    toast('已放棄本輪練習');
  }

  /* ============================== 練習畫面 ============================== */
  function enterStudy() {
    if (!session) return;
    if (session.status !== 'active') { renderReport(); return; }
    screen = 'study';
    document.body.classList.add('fc-studying');
    session.lastTickAt = Date.now();
    markInteraction();
    renderStudyShell();
    renderCard({ enter: 'fade' });
    startStudyTimers();
    window.scrollTo(0, 0);
  }

  function renderStudyShell() {
    const font = (CARD_FONTS.find(f => f.key === fc.cardFont) || CARD_FONTS[1]).key;
    root.innerHTML = `<div class="view fc-view fc-study-view">
      <div class="fc-study fc-font-${font}${reduced() ? ' fc-reduce' : ''}" id="fc-study">
        <header class="fc-bar">
          <button type="button" class="icon-btn" data-fc="exit" aria-label="離開練習(進度已自動儲存)" title="離開練習(進度已自動儲存)">${icon('x')}</button>
          <div class="fc-bar-title"><span class="fc-bar-mode">${esc(modeOfSession(session))}</span><span class="fc-bar-scope">${esc(session.label)}</span></div>
          <div class="fc-bar-actions">
            <button type="button" class="icon-btn hide-touch" data-fc="shortcuts" aria-label="快捷鍵說明(?)" title="快捷鍵說明(?)">${icon('keyboard')}</button>
            <button type="button" class="icon-btn" data-fc="open-settings" aria-label="顯示與發音設定" title="顯示與發音設定">${icon('sliders')}</button>
            <button type="button" class="icon-btn" data-fc="focus" aria-pressed="false" aria-label="專注模式" title="專注模式(Esc 離開)">${icon('focus')}</button>
            <button type="button" class="icon-btn" data-fc="fullscreen" aria-pressed="false" aria-label="全螢幕" title="全螢幕(Esc 離開)">${icon('expand')}</button>
          </div>
        </header>
        <div class="fc-progress">
          <div class="fc-pbar" id="fc-pbar" role="progressbar" aria-label="本輪進度" aria-valuemin="0"></div>
          <div class="fc-pmeta">
            <span id="fc-pos" class="fc-pos-text"></span>
            <span id="fc-tally" class="fc-tally"></span>
            <span id="fc-remaining" class="fc-remaining"></span>
          </div>
        </div>
        <div class="fc-stage" id="fc-stage"></div>
        <div class="fc-rate" id="fc-rate">${RATING_UI.map(r =>
          `<button type="button" class="fc-rate-btn ${r.cls}" data-rate="${r.key}" aria-keyshortcuts="${r.key === 'again' ? 'ArrowLeft' : r.key === 'good' ? 'ArrowRight' : 'ArrowUp'}"><span class="fc-rate-label">${r.label}</span><kbd aria-hidden="true">${r.key2}</kbd></button>`).join('')}</div>
        <div class="fc-tools" id="fc-tools">
          <button type="button" class="btn sm ghost" data-fc="prev">${icon('chevron', 'rot90')}上一張</button>
          <button type="button" class="btn sm ghost" data-fc="undo" aria-keyshortcuts="U">${icon('undo')}復原</button>
          <button type="button" class="btn sm ghost" data-fc="skip">${icon('skip')}跳過</button>
          <button type="button" class="btn sm ghost" data-fc="master" title="手動標記目前卡片的字義為已熟練">${icon('check')}<span><span class="fc-tl-long">標記</span>已熟練</span></button>
          <button type="button" class="btn sm ghost" data-fc="restart">${icon('refresh')}重新開始</button>
        </div>
        ${fc.gestureHintSeen ? '' : `<p class="fc-ghint" id="fc-ghint">${icon('info', 'icon-sm')}<span>點一下卡片翻面；向右滑＝會、向左滑＝不會、向上滑＝不確定。<span class="hide-touch">電腦可用 Space、← → ↑。</span></span></p>`}
        <div class="sr-only" aria-live="polite" id="fc-live"></div>
      </div>
    </div>`;
  }

  function announce(msg) { const el = $('#fc-live'); if (el) { el.textContent = ''; setTimeout(() => { if (el.isConnected) el.textContent = msg; }, 30); } }

  function renderProgress() {
    const t = sess.tally(session);
    const bar = $('#fc-pbar');
    if (!bar) return;
    const segs = ['good', 'hard', 'again', 'skip'].map(k => t[k] ? `<span class="seg ${k}" style="width:${(t[k] / t.total) * 100}%"></span>` : '').join('');
    bar.innerHTML = segs;
    bar.setAttribute('aria-valuemax', String(t.total));
    bar.setAttribute('aria-valuenow', String(t.handled));
    bar.setAttribute('aria-valuetext', `已完成 ${t.handled} 張，共 ${t.total} 張`);
    $('#fc-pos').innerHTML = `第 <strong>${fmtNum(Math.min(session.pos + 1, t.total))}</strong> / ${fmtNum(t.total)} 張`;
    $('#fc-tally').innerHTML = `<span class="tg again" title="不會">不會 ${fmtNum(t.again)}</span><span class="tg hard" title="不確定">不確定 ${fmtNum(t.hard)}</span><span class="tg good" title="會">會 ${fmtNum(t.good)}</span>${t.skip ? `<span class="tg skip" title="跳過">跳過 ${fmtNum(t.skip)}</span>` : ''}`;
    $('#fc-remaining').textContent = `剩餘 ${fmtNum(t.remaining)} 張`;
    const prev = root.querySelector('[data-fc="prev"]');
    if (prev) prev.disabled = session.pos <= 0;
    const undo = root.querySelector('[data-fc="undo"]');
    if (undo) { undo.disabled = !session.stack.length; undo.title = session.stack.length ? '復原上一個操作(U)' : '目前沒有可復原的操作'; }
  }

  function favState(card, model) {
    if (card.u === 's') return store.isSenseFav(model.senses[0].senseId) || store.isEntryFav(card.e);
    return store.isEntryFav(card.e);
  }
  function favBtn(card, model) {
    const on = card.u === 's' ? store.isSenseFav(model.senses[0].senseId) : store.isEntryFav(card.e);
    const entryOn = card.u === 's' && !on && store.isEntryFav(card.e);
    const label = card.u === 's' ? (on ? '取消收藏此字義(S)' : entryOn ? '整個詞條已收藏；按下另外收藏此字義(S)' : '收藏此字義(S)') : (on ? '取消收藏此詞條(S)' : '收藏此詞條(S)');
    return `<button type="button" class="icon-btn fav-btn fc-fav${entryOn ? ' partial' : ''}" data-fc="fav" aria-pressed="${on}" aria-label="${esc(label)}" title="${esc(label)}">${icon('star')}</button>`;
  }

  function faceTop(card, model, side) {
    const r = session.results[session.pos];
    const showSpeak = side === 'back' || ['en-zh', 'original', 'multi'].includes(card.m);
    return `<div class="fc-face-top">
      <span class="fc-mode-chip">${esc(MODE_LABEL[card.m] || '')}</span>
      ${r ? `<span class="fc-done-chip ${r.r}">已${r.r === 'skip' ? '跳過' : '評價：' + RESULT_LABEL[r.r]}</span>` : ''}
      <span class="fc-face-actions">${favBtn(card, model)}${showSpeak && side === 'front' ? `<button type="button" class="icon-btn fc-speak" data-fc="speak" aria-label="播放發音(P)" title="播放發音(P)" ${speechOK ? '' : 'disabled'}>${icon('sound')}</button>` : ''}</span>
    </div>`;
  }

  function cardFacesHTML(card, model) {
    const ctx = ctxFor();
    const f = cardState.flipped;
    return `<div class="fc-face fc-front" ${f ? 'inert aria-hidden="true"' : ''}>
        ${faceTop(card, model, 'front')}
        <div class="fc-face-body" data-scroll>${frontHTML(card, model, ctx)}</div>
        <div class="fc-face-foot">${card.m === 'listen-spell' ? '輸入後按「檢查」，或點卡片空白處直接翻面' : '<span class="hide-touch">點一下或按 Space 翻面</span><span class="show-touch">點一下翻面・左右或向上滑動評價</span>'}</div>
      </div>
      <div class="fc-face fc-back" ${f ? '' : 'inert aria-hidden="true"'}>
        ${faceTop(card, model, 'back')}
        <div class="fc-face-body" data-scroll>${backHTML(card, model, ctx)}</div>
      </div>`;
  }

  function renderCard(opts = {}) {
    if (screen !== 'study' || !session) return;
    clearTimeout(autoFlipTimer);
    speech.stop();
    if (!opts.keepState) cardState = freshState();
    const stage = $('#fc-stage');
    if (!stage) return;
    if (swipe) { swipe.destroy(); swipe = null; }
    if (!opts.keepState) root.querySelectorAll('.fc-rate-btn.hint, .fc-rate-btn.suggest').forEach(b => b.classList.remove('hint', 'suggest'));
    const card = curCard();
    renderProgress();
    if (!card) { finish(); return; }
    const model = cardModel(card, data);
    if (!model) {
      stage.innerHTML = `<div class="fc-card-wrap"><div class="fc-card fc-missing" tabindex="0"><div class="fc-face fc-front"><div class="fc-face-body"><p class="fc-prompt">這張卡片的詞條已不在目前的字庫中，請按「跳過」。</p></div></div></div></div>`;
      return;
    }
    const enter = opts.enter && !reduced() ? ` fc-in-${opts.enter}` : '';
    stage.innerHTML = `<div class="fc-card-wrap${enter}" id="fc-wrap">
      <div class="fc-swipe-tag left" aria-hidden="true">不會</div>
      <div class="fc-swipe-tag right" aria-hidden="true">會</div>
      <div class="fc-swipe-tag up" aria-hidden="true">不確定</div>
      <div class="fc-card" id="fc-card" tabindex="0" role="group" aria-roledescription="單字卡" data-eid="${esc(card.e)}" data-card="${esc(card.k)}" data-mode="${esc(card.m)}" data-flipped="${cardState.flipped}"
        aria-label="第 ${session.pos + 1} 張，共 ${session.cards.length} 張，${esc(MODE_LABEL[card.m] || '')}，${cardState.flipped ? '背面' : '正面'}">
        ${cardFacesHTML(card, model)}
      </div>
    </div>`;
    const cardEl = $('#fc-card');
    swipe = attachSwipe($('#fc-wrap'), {
      canStart: () => !busy && screen === 'study',
      onStart: () => { markInteraction(); clearTimeout(autoFlipTimer); },
      onMove: (dx, dy, axis, p) => dragFeedback(dx, dy, axis, p),
      onSwipe: dir => { const r = dir === 'right' ? 'good' : dir === 'left' ? 'again' : 'hard'; if (!rate(r, { swipe: true })) springBack(); },
      onCancel: () => springBack(),
    });
    updateScrollable();
    if (!opts.keepState) {
      cardShownAt = Date.now();
      // 自動朗讀與聽力模式
      if (card.m === 'listen-meaning' || card.m === 'listen-spell') setTimeout(() => { if (curCard() === card && screen === 'study') speakTarget(true); }, 350);
      else if (fc.autoSpeak && ['en-zh', 'original', 'multi'].includes(card.m)) setTimeout(() => { if (curCard() === card) speakTarget(true); }, 200);
      scheduleAutoFlip();
    }
    const active = document.activeElement;
    const inStudy = !active || active === document.body || root.contains(active);
    if (inStudy && !overlayOpen()) {
      const input = root.querySelector('.fc-spell-input');
      if (input && !cardState.flipped && window.matchMedia && window.matchMedia('(hover: hover)').matches) input.focus({ preventScroll: true });
      else cardEl.focus({ preventScroll: true });
    }
  }

  /* 只更新卡面內容(例如設定變更、個別字義評價)，不重設卡片狀態 */
  function refreshFaces() {
    const card = curCard();
    const cardEl = $('#fc-card');
    if (!card || !cardEl) return;
    const model = cardModel(card, data);
    if (!model) return;
    const body = cardEl.querySelector('.fc-back .fc-face-body');
    const scroll = body ? body.scrollTop : 0;
    const activeSel = document.activeElement && cardEl.contains(document.activeElement) ? focusSelector(document.activeElement) : null;
    cardEl.innerHTML = cardFacesHTML(card, model);
    cardEl.dataset.flipped = String(cardState.flipped);
    const nb = cardEl.querySelector('.fc-back .fc-face-body');
    if (nb) nb.scrollTop = scroll;
    if (activeSel) { const el = cardEl.querySelector(activeSel); if (el) el.focus({ preventScroll: true }); }
    updateScrollable();
  }
  function focusSelector(el) {
    if (el.dataset.srate) return `[data-srate="${el.dataset.srate}"][data-sid="${CSS.escape(el.dataset.sid)}"]`;
    if (el.dataset.fc) return `[data-fc="${el.dataset.fc}"]${el.dataset.sid ? `[data-sid="${CSS.escape(el.dataset.sid)}"]` : ''}`;
    if (el.id) return '#' + CSS.escape(el.id);
    return null;
  }
  function updateScrollable() {
    root.querySelectorAll('#fc-card .fc-face-body').forEach(body => body.classList.toggle('scrollable', body.scrollHeight > body.clientHeight + 2));
  }

  function dragFeedback(dx, dy, axis, p) {
    const wrap = $('#fc-wrap');
    if (!wrap) return;
    wrap.classList.add('dragging');
    const rot = reduced() ? 0 : dx / 22;
    wrap.style.transform = `translate(${dx}px, ${dy}px) rotate(${rot}deg)`;
    wrap.dataset.dir = axis === 'x' ? (dx > 0 ? 'right' : 'left') : axis === 'y' ? 'up' : '';
    wrap.style.setProperty('--p', String(p));
    root.querySelectorAll('.fc-rate-btn').forEach(b => b.classList.remove('hint'));
    const key = axis === 'x' ? (dx > 0 ? 'good' : 'again') : axis === 'y' ? 'hard' : null;
    if (key && p > 0.35) { const b = root.querySelector(`.fc-rate-btn[data-rate="${key}"]`); if (b) b.classList.add('hint'); }
  }
  function springBack() {
    const wrap = $('#fc-wrap');
    if (!wrap) return;
    wrap.classList.remove('dragging');
    wrap.style.transform = '';
    wrap.dataset.dir = '';
    wrap.style.setProperty('--p', '0');
    root.querySelectorAll('.fc-rate-btn.hint').forEach(b => b.classList.remove('hint'));
  }

  function flip(auto) {
    if (busy || screen !== 'study') return;
    const card = curCard();
    if (!card) return;
    markInteraction();
    clearTimeout(autoFlipTimer);
    cardState.flipped = !cardState.flipped;
    const firstFlip = cardState.flipped && !cardState.flippedOnce;
    if (cardState.flipped) cardState.flippedOnce = true;
    const cardEl = $('#fc-card');
    if (!cardEl) return;
    cardEl.dataset.flipped = String(cardState.flipped);
    const front = cardEl.querySelector('.fc-front'), back = cardEl.querySelector('.fc-back');
    [front, back].forEach((f, i) => {
      const hidden = cardState.flipped ? i === 0 : i === 1;
      if (hidden) { f.setAttribute('inert', ''); f.setAttribute('aria-hidden', 'true'); } else { f.removeAttribute('inert'); f.removeAttribute('aria-hidden'); }
    });
    cardEl.setAttribute('aria-label', `第 ${session.pos + 1} 張，共 ${session.cards.length} 張，${MODE_LABEL[card.m] || ''}，${cardState.flipped ? '背面' : '正面'}`);
    if (document.activeElement && !cardEl.contains(document.activeElement) && root.contains(document.activeElement) && !document.activeElement.closest('.fc-rate, .fc-tools, .fc-bar')) cardEl.focus({ preventScroll: true });
    if (cardState.flipped && cardEl.contains(document.activeElement) && document.activeElement !== cardEl) cardEl.focus({ preventScroll: true });
    if (firstFlip) { session.flips = (session.flips || 0) + 1; save(); }
    requestAnimationFrame(updateScrollable);
    if (cardState.flipped) {
      speech.stop();
      const model = cardModel(card, data);
      const seq = [];
      if (fc.autoSpeak && ['zh-en', 'cloze'].includes(card.m) && model) seq.push(model.target);
      if (fc.autoSpeakExample && model) {
        const s = (card.m === 'cloze' && model.clozeSense) || visibleSenses(card, model, fc, cardState.extOpen).shown[0];
        if (s && s.example && s.example.en) seq.push(s.example.en);
      }
      if (seq.length && speechOK) speech.speakSequence(seq, voiceOpts());
      announce(auto ? '已自動翻面' : '已翻到背面');
    } else scheduleAutoFlip();
  }

  function scheduleAutoFlip() {
    clearTimeout(autoFlipTimer);
    const card = curCard();
    if (!fc.autoFlip || !card || cardState.flipped || card.m === 'listen-spell') return;
    autoFlipTimer = setTimeout(() => {
      if (!destroyed && !busy && screen === 'study' && !cardState.flipped && !overlayOpen() && document.visibilityState === 'visible' && curCard() === card) flip(true);
    }, fc.autoFlipSec * 1000);
  }

  function speakTarget(auto) {
    if (!speechOK) { if (!auto) toast('此裝置不支援語音播放'); return; }
    const card = curCard();
    const model = card && cardModel(card, data);
    if (!model) return;
    speech.speak(model.target, voiceOpts());
  }
  function speakExample(sid) {
    if (!speechOK) { toast('此裝置不支援語音播放'); return; }
    const s = data.senseById.get(sid);
    if (s && s.example && s.example.en) speech.speak(s.example.en, { ...voiceOpts(), repeat: 1 });
  }

  /* ------------------------------ 評價 ------------------------------ */
  function rate(rating, opts = {}) {
    if (busy || destroyed || screen !== 'study' || !session || session.status !== 'active') return false;
    const idx = session.pos;
    const card = session.cards[idx];
    if (!card) return false;
    const model = cardModel(card, data);
    if (!model) { skip(); return true; }
    busy = true;
    markInteraction();
    clearTimeout(autoFlipTimer);
    speech.stop();
    const shown = visibleSenses(card, model, fc, cardState.extOpen).shown;
    const targets = shown.map(s => ({ s, r: rating === 'mastered' ? 'mastered' : (cardState.ps[s.senseId] || rating) }));
    const now = Date.now();
    const plan = targets.map(t => {
      const before = store.getSenseLevel(t.s.senseId);
      return { sid: t.s.senseId, r: t.r, before, after: levelFor(t.r, before) };
    });
    const label = `單字卡「${model.target}」評為「${RESULT_LABEL[rating] || '已熟練'}」`;
    const res = store.applyChange(plan.map(p => ({ kind: 'sense', id: p.sid, entryId: card.e, level: p.after })), label);
    const prev = session.results[idx];
    const logs = plan.map(p => ({
      logId: `${session.id}-${++session.seq}`, at: now, source: 'flashcards',
      senseId: p.sid, entryId: card.e, rating: p.r, levelBefore: p.before, levelAfter: p.after,
      mode: card.m, cardUnit: card.u === 'e' ? 'entry' : 'sense', cardKey: card.k, sessionId: session.id,
      flipped: cardState.flippedOnce, revisit: !!prev, elapsedMs: now - cardShownAt,
      ...(card.m === 'listen-spell' && cardState.checked ? { typed: cardState.typed, correct: !!cardState.correct } : {}),
    }));
    reviewlog.add(logs).catch(() => {});
    let worst = 'good';
    plan.forEach(p => { if (ORDER_RANK[p.r] < ORDER_RANK[worst]) worst = p.r; });
    const cardR = worst === 'mastered' ? 'good' : worst;
    const lv = { ...((prev && prev.lv) || {}) };
    plan.forEach(p => { const old = lv[p.sid]; lv[p.sid] = [old ? old[0] : p.before, p.after]; });
    session.results[idx] = { r: cardR, at: now, n: ((prev && prev.n) || 0) + 1, ps: Object.fromEntries(plan.map(p => [p.sid, p.r])), lv };
    session.stack.push({ t: rating === 'mastered' ? 'master' : 'rate', i: idx, pos: idx, prev: prev || null, before: res.before, logs: logs.map(l => l.logId), r: rating, w: model.target });
    if (session.stack.length > sess.UNDO_MAX) session.stack.shift();
    session.pos = idx + 1;
    save();
    if (!fc.gestureHintSeen) { setFc('gestureHintSeen', true); const h = $('#fc-ghint'); if (h) h.remove(); }
    const changed = plan.filter(p => p.after !== p.before).length;
    announce(`${model.target}：${rating === 'mastered' ? '已標記為已熟練' : RESULT_LABEL[cardR]}${changed ? `，${changed} 個字義的熟悉度已更新` : ''}`);
    if (rating === 'mastered') toast(`已將 ${plan.length} 個字義標記為「已熟練」`);
    go(DIR_OF[rating] || 'right', opts.swipe);
    return true;
  }

  function go(dir, fromSwipe) {
    const done = session.pos >= session.cards.length;
    const wrap = $('#fc-wrap');
    const after = () => {
      clearTimeout(busyTimer);
      if (destroyed) return;
      busy = false;
      if (done) finish(); else renderCard({ enter: dir === 'back' ? 'back' : 'next' });
    };
    if (reduced() || !wrap) { after(); return; }
    wrap.classList.remove('dragging');
    wrap.style.transform = '';
    wrap.classList.add('fc-out', `fc-out-${dir}`);
    if (!fromSwipe) wrap.dataset.dir = dir === 'left' || dir === 'right' || dir === 'up' ? dir : '';
    busyTimer = setTimeout(after, 240);
  }

  function skip() {
    if (busy || screen !== 'study' || !session || session.status !== 'active') return;
    const idx = session.pos;
    if (idx >= session.cards.length) return;
    busy = true;
    markInteraction();
    const prev = session.results[idx];
    if (!prev) session.results[idx] = { r: 'skip', at: Date.now(), n: 0, ps: {}, lv: {} };
    session.stack.push({ t: 'skip', i: idx, pos: idx, prev: prev || null });
    if (session.stack.length > sess.UNDO_MAX) session.stack.shift();
    session.pos = idx + 1;
    save();
    announce('已跳過');
    go('skip');
  }

  function prevCard() {
    if (busy || screen !== 'study' || !session) return;
    if (session.pos <= 0) { toast('已經是第一張'); return; }
    markInteraction();
    session.pos -= 1;
    save();
    renderCard({ enter: 'back' });
    const r = session.results[session.pos];
    announce(`回到第 ${session.pos + 1} 張${r ? `(${r.r === 'skip' ? '已跳過' : '已評價：' + RESULT_LABEL[r.r]}，可重新評價)` : ''}`);
  }

  function toggleFav() {
    if (busy || screen !== 'study' || !session) return;
    const card = curCard();
    const model = card && cardModel(card, data);
    if (!model) return;
    markInteraction();
    const single = card.u === 's';
    const sid = model.senses[0].senseId;
    const on = single ? !store.isSenseFav(sid) : !store.isEntryFav(card.e);
    const op = single ? { kind: 'sense', id: sid, entryId: card.e, fav: on } : { kind: 'entry', id: card.e, fav: on };
    const res = store.applyChange([op], `${on ? '收藏' : '取消收藏'}「${model.target}」`);
    const key = (single ? 's:' : 'e:') + (single ? sid : card.e);
    const favBefore = session.favAdded.slice();
    if (on && !session.favAdded.includes(key)) session.favAdded.push(key);
    if (!on) session.favAdded = session.favAdded.filter(k => k !== key);
    session.stack.push({ t: 'fav', i: session.pos, before: res.before, favBefore, on, w: model.target });
    if (session.stack.length > sess.UNDO_MAX) session.stack.shift();
    save();
    root.querySelectorAll('[data-fc="fav"]').forEach(b => { b.outerHTML = favBtn(card, model); });
    renderProgress();
    toast(on ? `已收藏「${model.target}」${single ? '的這個字義' : ''}` : `已取消收藏「${model.target}」`);
  }

  function undo() {
    if (busy || !session) return false;
    const u = session.stack.pop();
    if (!u) { toast('目前沒有可復原的操作'); return true; }
    markInteraction();
    if (u.before && u.before.length) store.restore(u.before, '復原單字卡操作');
    if (u.logs && u.logs.length) reviewlog.remove(u.logs).catch(() => {});
    let msg;
    if (u.t === 'fav') {
      session.favAdded = u.favBefore || [];
      msg = `已復原：${u.on ? '收藏' : '取消收藏'}「${u.w}」`;
    } else {
      session.results[u.i] = u.prev;
      session.pos = u.pos;
      msg = u.t === 'skip' ? '已復原：跳過' : `已復原：「${u.w}」的評價(熟悉度與作答紀錄已還原)`;
    }
    if (session.status === 'finished') { session.status = 'active'; session.finishedAt = null; }
    save();
    if (screen !== 'study') enterStudy();
    else if (u.t === 'fav') { const card = curCard(); const model = card && cardModel(card, data); if (model) root.querySelectorAll('[data-fc="fav"]').forEach(b => { b.outerHTML = favBtn(card, model); }); renderProgress(); }
    else renderCard({ enter: 'back' });
    toast(msg);
    announce(msg);
    return true;
  }

  function checkSpelling() {
    const card = curCard();
    if (!card || card.m !== 'listen-spell' || busy) return;
    const model = cardModel(card, data);
    const input = root.querySelector('.fc-spell-input');
    if (!model || !input) return;
    markInteraction();
    const norm = s => String(s || '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
    cardState.typed = input.value.trim();
    cardState.checked = true;
    cardState.correct = !!cardState.typed && norm(cardState.typed) === norm(model.target);
    cardState.flipped = true;
    cardState.flippedOnce = true;
    refreshFaces();
    const cardEl = $('#fc-card');
    cardEl.dataset.flipped = 'true';
    cardEl.focus({ preventScroll: true });
    root.querySelectorAll('.fc-rate-btn').forEach(b => b.classList.toggle('suggest', b.dataset.rate === (cardState.correct ? 'good' : 'again')));
    announce(cardState.correct ? '拼寫正確' : `拼寫不正確，正確拼法是 ${model.target}`);
    if (fc.autoSpeakExample || fc.autoSpeak) speakTarget(true);
  }

  /* ------------------------------ 結束與報告 ------------------------------ */
  function finish() {
    if (!session) return;
    session.status = 'finished';
    session.finishedAt = Date.now();
    save();
    busy = false;
    renderReport();
  }

  function fmtDuration(ms) {
    const s = Math.round((ms || 0) / 1000);
    if (s < 60) return `${s} 秒`;
    const m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return `${m} 分 ${r} 秒`;
    return `${Math.floor(m / 60)} 小時 ${m % 60} 分`;
  }

  function levelChanges() {
    const before = [0, 0, 0, 0, 0], after = [0, 0, 0, 0, 0];
    let up = 0, down = 0, same = 0;
    session.results.forEach(r => {
      if (!r || !r.lv) return;
      Object.values(r.lv).forEach(([b, a]) => {
        before[b]++; after[a]++;
        if (a > b) up++; else if (a < b) down++; else same++;
      });
    });
    return { before, after, up, down, same, total: up + down + same };
  }
  function favAddedNow() {
    return session.favAdded.filter(k => (k.startsWith('e:') ? store.isEntryFav(k.slice(2)) : store.isSenseFav(k.slice(2)))).length;
  }
  function distBar(dist, total, label) {
    return `<div class="fc-dist"><span class="fc-dist-label">${label}</span><div class="dist-bar" role="img" aria-label="${label}：${LEVELS.map(l => `${l.label} ${dist[l.value]}`).join('，')}">${LEVELS.map(l => dist[l.value] ? `<span class="lv-${l.value}" style="width:${(dist[l.value] / total) * 100}%"></span>` : '').join('')}</div></div>`;
  }
  function subset(kind) {
    return session.cards.filter((c, i) => {
      const r = session.results[i];
      if (!r) return kind === 'skip';
      if (kind === 'all') return true;
      if (kind === 'weak') return r.r === 'again' || r.r === 'hard';
      return r.r === kind;
    });
  }

  function renderReport() {
    screen = 'report';
    stopStudyTimers();
    speech.stop();
    setFocus(false);
    document.body.classList.remove('fc-studying');
    if (swipe) { swipe.destroy(); swipe = null; }
    const t = sess.tally(session);
    const lc = levelChanges();
    const favN = favAddedNow();
    const nAgain = subset('again').length, nHard = subset('hard').length, nWeak = subset('weak').length, nSkip = subset('skip').length;
    const tile = (label, value, k, cls = '') => `<div class="card stat fc-stat ${cls}" data-stat="${k}"><div class="stat-label">${label}</div><div class="stat-value">${value}</div></div>`;
    root.innerHTML = `<div class="view fc-view fc-report">
      <header class="page-head">
        <p class="hero-eyebrow">單字卡練習報告</p>
        <h1 class="page-title">${session.status === 'finished' ? '本輪練習完成' : '本輪練習進度'}</h1>
        <p class="page-desc">${esc(modeOfSession(session))}・${esc(session.label)}・${fmtTime(session.startedAt)} 開始${session.finishedAt ? `，${fmtTime(session.finishedAt)} 完成` : ''}</p>
      </header>
      <section class="section" aria-labelledby="fc-h-stats">
        <h2 class="sr-only" id="fc-h-stats">本輪統計</h2>
        <div class="stats fc-stats">
          ${tile('本輪學習卡片數', fmtNum(t.total), 'total')}
          ${tile('已完成卡片數', fmtNum(t.rated), 'rated')}
          ${tile('會', fmtNum(t.good), 'good', 'good')}
          ${tile('不確定', fmtNum(t.hard), 'hard', 'hard')}
          ${tile('不會', fmtNum(t.again), 'again', 'again')}
          ${tile('跳過', fmtNum(t.skip), 'skip')}
          ${tile('學習時間', esc(fmtDuration(session.activeMs)), 'time')}
          ${tile('本輪新增收藏', fmtNum(favN), 'fav')}
        </div>
      </section>
      <section class="section" aria-labelledby="fc-h-lv">
        <div class="section-head"><h2 class="section-title" id="fc-h-lv">熟悉度變化</h2><span class="section-note">本輪評價過的 ${fmtNum(lc.total)} 個字義</span></div>
        <div class="card progress-card fc-lvchange">
          ${lc.total ? `<p class="fc-lv-summary"><span class="up">提升 <strong data-k="up">${fmtNum(lc.up)}</strong></span><span class="same">維持 <strong data-k="same">${fmtNum(lc.same)}</strong></span><span class="down">下降 <strong data-k="down">${fmtNum(lc.down)}</strong></span></p>
            ${distBar(lc.before, lc.total, '本輪前')}${distBar(lc.after, lc.total, '本輪後')}
            <div class="dist-legend fc-legend">${LEVELS.map(l => `<span class="dist-item static"><span class="top"><span class="lv-dot lv-${l.value}"></span>${l.label}</span><span class="pct">${fmtNum(lc.before[l.value])} → ${fmtNum(lc.after[l.value])}</span></span>`).join('')}</div>`
            : '<p class="muted">本輪沒有評價任何字義。</p>'}
        </div>
      </section>
      <section class="section" aria-labelledby="fc-h-next">
        <div class="section-head"><h2 class="section-title" id="fc-h-next">接下來</h2></div>
        <div class="fc-next">
          <button type="button" class="quick-item" data-fc="again-all"><span class="qi-icon">${icon('refresh')}</span><span><span class="qi-title">重新練習全部卡片</span><span class="qi-desc">${fmtNum(t.total)} 張</span></span></button>
          <button type="button" class="quick-item" data-fc="again-again" ${nAgain ? '' : 'disabled'}><span class="qi-icon again">${icon('target')}</span><span><span class="qi-title">只練習不會的卡片</span><span class="qi-desc">${fmtNum(nAgain)} 張</span></span></button>
          <button type="button" class="quick-item" data-fc="again-hard" ${nHard ? '' : 'disabled'}><span class="qi-icon hard">${icon('info')}</span><span><span class="qi-title">只練習不確定的卡片</span><span class="qi-desc">${fmtNum(nHard)} 張</span></span></button>
          <button type="button" class="quick-item" data-fc="again-weak" ${nWeak ? '' : 'disabled'}><span class="qi-icon">${icon('shuffle')}</span><span><span class="qi-title">混合練習不會及不確定</span><span class="qi-desc">${fmtNum(nWeak)} 張</span></span></button>
          ${nSkip ? `<button type="button" class="quick-item" data-fc="again-skip"><span class="qi-icon">${icon('skip')}</span><span><span class="qi-title">練習跳過的卡片</span><span class="qi-desc">${fmtNum(nSkip)} 張</span></span></button>` : ''}
          <button type="button" class="quick-item" data-fc="toggle-list" aria-expanded="${showList}" aria-controls="fc-list"><span class="qi-icon">${icon('list')}</span><span><span class="qi-title">${showList ? '收合' : '查看'}本輪完整單字清單</span><span class="qi-desc">含每張卡的評價與熟悉度變化</span></span></button>
          <a class="quick-item" href="#/"><span class="qi-icon">${icon('home')}</span><span><span class="qi-title">返回學習總覽</span><span class="qi-desc">查看整體學習進度</span></span></a>
          <button type="button" class="quick-item" data-fc="next-round"><span class="qi-icon">${icon('cards')}</span><span><span class="qi-title">建立下一輪學習</span><span class="qi-desc">回到學習設定，沿用本輪條件</span></span></button>
        </div>
        ${session.stack.length ? `<p class="fc-report-undo"><button type="button" class="link-btn" data-fc="undo">${icon('undo', 'icon-sm')}最後一張評價錯了？復原最後一個操作</button></p>` : ''}
      </section>
      <section class="section" id="fc-list" ${showList ? '' : 'hidden'} aria-labelledby="fc-h-list">
        <div class="section-head"><h2 class="section-title" id="fc-h-list">本輪完整單字清單</h2><span class="section-note">${fmtNum(t.total)} 張卡片</span></div>
        <div class="table-wrap"><div class="card">${showList ? listTable() : ''}</div></div>
      </section>
    </div>`;
  }

  function listTable() {
    const rows = session.cards.map((c, i) => {
      const m = cardModel(c, data);
      const r = session.results[i];
      if (!m) return '';
      const s0 = m.senses[0];
      const changes = r && r.lv ? Object.values(r.lv) : [];
      const lvText = changes.length ? changes.map(([b, a]) => `<span class="fc-lvpair"><span class="lv-dot lv-${b}"></span>${esc(LEVELS[b].short)} → <span class="lv-dot lv-${a}"></span>${esc(LEVELS[a].short)}</span>`).join('') : '—';
      return `<tr data-row-i="${i}" data-eid="${esc(c.e)}">
        <td class="num">${i + 1}</td>
        <th scope="row"><span lang="en" class="fc-list-word">${esc(m.target)}</span>${m.single ? '' : `<span class="fc-list-sub">${m.senses.length} 個字義</span>`}</th>
        <td class="fc-list-def">${esc(s0.text)}${m.senses.length > 1 ? `<span class="fc-list-sub">＋${m.senses.length - 1} 個字義</span>` : ''}</td>
        <td><span class="fc-res ${r ? r.r : 'none'}">${r ? RESULT_LABEL[r.r] : '未作答'}</span></td>
        <td class="fc-list-lv">${lvText}</td>
      </tr>`;
    }).join('');
    return `<table class="year-table fc-list-table"><thead><tr><th scope="col" class="num">#</th><th scope="col">單字</th><th scope="col">字義</th><th scope="col">評價</th><th scope="col">熟悉度變化</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function practiceSubset(kind) {
    const cards = subset(kind);
    if (!cards.length) return;
    const names = { all: '全部卡片', again: '不會的卡片', hard: '不確定的卡片', weak: '不會及不確定的卡片', skip: '跳過的卡片' };
    const baseLabel = session.label.replace(/・重新練習：.*$/, '');
    // 上一輪已完成，直接開始新的一輪(不需要確認放棄)
    session.status = 'finished';
    startNew(session.config, cards, { label: `${baseLabel}・重新練習：${names[kind]}`, origin: { sessionId: session.id, subset: kind } });
  }

  /* ============================== 專注模式、全螢幕 ============================== */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function setFocus(on) {
    focusMode = on;
    const app = document.querySelector('.app');
    if (app) app.classList.toggle('fc-focus', on);
    const b = root.querySelector('[data-fc="focus"]');
    if (b) b.setAttribute('aria-pressed', String(on));
    if (!on && fsElement()) exitFs();
    requestAnimationFrame(updateScrollable);
  }
  function exitFs() {
    const ex = document.exitFullscreen || document.webkitExitFullscreen;
    if (ex && fsElement()) { try { const p = ex.call(document); if (p && p.catch) p.catch(() => {}); } catch (e) { /* noop */ } }
    fsActive = false;
  }
  async function toggleFullscreen() {
    if (fsElement()) { exitFs(); setFocus(false); return; }
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    setFocus(true);
    if (!req) { toast('此瀏覽器不支援全螢幕，已改用專注模式(按 Esc 或右上角按鈕離開)'); return; }
    try { await req.call(el); fsActive = true; }
    catch (e) { toast('無法進入全螢幕，已改用專注模式'); }
    const b = root.querySelector('[data-fc="fullscreen"]');
    if (b) b.setAttribute('aria-pressed', String(!!fsElement()));
  }
  function onFsChange() {
    const b = root.querySelector('[data-fc="fullscreen"]');
    if (b) b.setAttribute('aria-pressed', String(!!fsElement()));
    if (!fsElement() && fsActive) { fsActive = false; setFocus(false); }
  }
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  cleanups.push(() => { document.removeEventListener('fullscreenchange', onFsChange); document.removeEventListener('webkitfullscreenchange', onFsChange); });

  /* ============================== 設定抽屜 ============================== */
  function renderSettingsDrawer() {
    const d = settingsDrawer;
    const theme = getSettings().theme;
    const us = speech.voicesFor('us'), uk = speech.voicesFor('uk'), anyEn = speech.englishVoices();
    const list = speech.voicesFor(fc.accent);
    const sw = (key, title, desc) => `<label class="switch-row"><span class="switch-text"><span class="t">${title}</span>${desc ? `<span class="d">${desc}</span>` : ''}</span>
      <span class="switch"><input type="checkbox" data-fcset="${key}" ${fc[key] ? 'checked' : ''}><span class="track"></span></span></label>`;
    const tg = (key, items, label) => `<div class="toggle-group" role="group" aria-label="${esc(label)}">${items.map(([v, l]) =>
      `<button type="button" data-fcset="${key}" data-v="${esc(String(v))}" aria-pressed="${String(fc[key]) === String(v)}">${esc(l)}</button>`).join('')}</div>`;
    d.body.innerHTML = `
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">卡片正面</h3></div>
        ${FC_DISPLAY.filter(o => o.side === 'front').map(o => sw(o.key, '顯示' + o.label, o.desc)).join('')}</div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">卡片背面</h3></div>
        ${FC_DISPLAY.filter(o => o.side === 'back').map(o => sw(o.key, '顯示' + o.label, o.desc)).join('')}</div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">卡片單位</h3></div>
        ${sw('mergeGroups', '同義不同詞形合併成一張卡', '例如 bicycle／bike 這類意思相同的不同詞形，預設合併成一張卡一起學；關閉後每個詞形各自一張卡。拼字、例句挖空等需要唯一答案的模式一律分開。')}</div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">翻卡</h3></div>
        ${sw('autoFlip', '自動翻卡', '停留在正面一段時間後自動翻到背面(不會自動評價)。聽音拼字模式不會自動翻卡。')}
        <div class="fc-set-row"><span class="fc-set-label">翻卡間隔</span>${tg('autoFlipSec', FLIP_SECONDS.map(s => [s, `${s} 秒`]), '翻卡間隔')}</div></div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">外觀</h3></div>
        <div class="fc-set-row"><span class="fc-set-label">卡片字體</span>${tg('cardFont', CARD_FONTS.map(f => [f.key, f.label]), '卡片字體大小')}</div>
        <div class="fc-set-row"><span class="fc-set-label">主題</span><div class="toggle-group" role="group" aria-label="主題">${[['light', '淺色'], ['dark', '深色'], ['system', '跟隨系統']].map(([v, l]) =>
          `<button type="button" data-theme-set="${v}" aria-pressed="${theme === v}">${l}</button>`).join('')}</div></div>
        ${sw('reduceMotion', '降低動態效果', '關閉翻卡旋轉與滑出動畫。裝置已開啟「減少動態效果」時會自動套用。')}</div>
      <div class="fgroup"><div class="fgroup-head"><h3 class="fgroup-title">發音</h3></div>
        ${speechOK ? `<p class="fgroup-hint">使用瀏覽器內建語音(免費、不需連線到其他服務)。此裝置可用英文語音：美式 ${us.length} 種、英式 ${uk.length} 種${anyEn.length ? '' : '(尚未載入或沒有英文語音，將使用裝置預設語音)'}。</p>
          <div class="fc-set-row"><span class="fc-set-label">口音</span>${tg('accent', [['us', '美式'], ['uk', '英式']], '口音')}</div>
          ${list.length ? '' : `<p class="fgroup-hint warn">這個裝置沒有${fc.accent === 'uk' ? '英式' : '美式'}英文語音，播放時會改用其他英文語音。</p>`}
          ${list.length > 1 ? `<div class="fc-set-row"><label class="fc-set-label" for="fc-voice">語音</label><select class="select" id="fc-voice" data-fcset="voiceURI"><option value="">自動選擇</option>${list.map(v => `<option value="${esc(v.voiceURI)}" ${fc.voiceURI === v.voiceURI ? 'selected' : ''}>${esc(v.name)}(${esc(v.lang)})</option>`).join('')}</select></div>` : ''}
          <div class="fc-set-row"><span class="fc-set-label">朗讀速度</span>${tg('rate', RATES.map(r => [r.value, r.label]), '朗讀速度')}</div>
          <div class="fc-set-row"><span class="fc-set-label">重複播放</span>${tg('repeat', REPEATS.map(r => [r, `${r} 次`]), '重複播放次數')}</div>
          ${sw('autoSpeak', '自動朗讀單字', '英文在正面時，出現卡片就朗讀；中翻英與例句挖空在翻面後朗讀。')}
          ${sw('autoSpeakExample', '翻面後朗讀例句', '翻到背面時接著朗讀第一個字義的英文例句。')}
          <div class="fc-set-row"><button type="button" class="btn sm" data-fcset-act="test">${icon('sound')}試聽</button></div>`
        : `<p class="fgroup-hint warn">${icon('info', 'icon-sm')}這個瀏覽器不支援語音播放(Web Speech API)。可改用最新版 Chrome、Edge 或 Safari；其他功能不受影響。</p>`}
      </div>`;
    d.foot.innerHTML = `<button type="button" class="btn" data-fcset-act="reset">恢復預設顯示</button><button type="button" class="btn primary" data-fcset-act="close">完成</button>`;
  }
  function openSettings() {
    if (!settingsDrawer) {
      settingsDrawer = createDrawer({ title: '顯示與發音設定', id: 'fc-settings' });
      settingsDrawer.el.addEventListener('click', e => {
        const b = e.target.closest('button[data-fcset]');
        if (b) {
          const k = b.dataset.fcset;
          let v = b.dataset.v;
          if (k === 'autoFlipSec' || k === 'repeat' || k === 'rate') v = Number(v);
          setFc(k, v);
          if (k === 'accent') setFc('voiceURI', '');
          return;
        }
        const a = e.target.closest('[data-fcset-act]');
        if (!a) return;
        if (a.dataset.fcsetAct === 'close') settingsDrawer.close();
        if (a.dataset.fcsetAct === 'reset') { resetFcDisplay(); toast('已恢復預設顯示設定'); }
        if (a.dataset.fcsetAct === 'test') speech.speak('Every word brings you one step closer.', voiceOpts());
      });
      settingsDrawer.el.addEventListener('change', e => {
        const t = e.target;
        if (t.matches('input[type="checkbox"][data-fcset]')) setFc(t.dataset.fcset, t.checked);
        if (t.matches('select[data-fcset]')) setFc(t.dataset.fcset, t.value);
      });
      cleanups.push(() => settingsDrawer.destroy());
    }
    renderSettingsDrawer();
    settingsDrawer.open();
  }

  function showShortcuts() {
    if (document.querySelector('.modal-wrap')) return;
    modal({
      title: '單字卡快捷鍵',
      html: `<dl class="kv keys fc-keys">${FC_SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl>
        <p class="section-note">正在輸入文字(例如聽音拼字)、操作選單或開啟設定面板時，快捷鍵會暫停，避免誤觸。手機可直接滑動卡片：向右＝會、向左＝不會、向上＝不確定。</p>`,
      actions: [{ label: '知道了', kind: 'primary', value: true }],
    });
  }

  /* ============================== 事件 ============================== */
  function onClick(e) {
    if (screen === 'setup' && onSetupClick(e)) return;
    const rb = e.target.closest('[data-rate]');
    if (rb && screen === 'study') { rate(rb.dataset.rate); return; }
    const sr = e.target.closest('[data-srate]');
    if (sr && screen === 'study') {
      markInteraction();
      const sid = sr.dataset.sid, r = sr.dataset.srate;
      if (cardState.ps[sid] === r) delete cardState.ps[sid]; else cardState.ps[sid] = r;
      sr.parentElement.querySelectorAll('[data-srate]').forEach(x => x.setAttribute('aria-pressed', String(cardState.ps[sid] === x.dataset.srate)));
      return;
    }
    const a = e.target.closest('[data-fc]');
    if (!a) {
      // 點擊卡片(非按鈕)＝翻面
      const c = e.target.closest('#fc-card');
      if (c && screen === 'study' && !e.target.closest('input, label, form, a, button')) flip();
      return;
    }
    if (a.disabled) return;
    switch (a.dataset.fc) {
      case 'start': startNew(cfg); break;
      case 'resume': enterStudy(); break;
      case 'restart': restartSession(); break;
      case 'abandon': abandonSession(); break;
      case 'show-report': renderReport(); window.scrollTo(0, 0); break;
      case 'reset-config': cfg = defaultConfig(); setFc('lastConfig', cfg); renderSetup(); toast('已重設學習條件'); break;
      case 'open-settings': openSettings(); break;
      case 'shortcuts': showShortcuts(); break;
      case 'exit': save(); renderSetup(); window.scrollTo(0, 0); toast('進度已自動儲存，可隨時繼續'); break;
      case 'focus': setFocus(!focusMode); if (!focusMode && fsElement()) exitFs(); break;
      case 'fullscreen': toggleFullscreen(); break;
      case 'prev': prevCard(); break;
      case 'undo': undo(); break;
      case 'skip': skip(); break;
      case 'master': rate('mastered'); break;
      case 'fav': toggleFav(); break;
      case 'speak': markInteraction(); speakTarget(false); break;
      case 'speak-ex': markInteraction(); speakExample(a.dataset.sid); break;
      case 'hint': cardState.hint = true; refreshFaces(); { const i = root.querySelector('.fc-spell-input'); if (i) i.focus(); } break;
      case 'ext': cardState.extOpen = true; refreshFaces(); break;
      case 'again-all': practiceSubset('all'); break;
      case 'again-again': practiceSubset('again'); break;
      case 'again-hard': practiceSubset('hard'); break;
      case 'again-weak': practiceSubset('weak'); break;
      case 'again-skip': practiceSubset('skip'); break;
      case 'toggle-list': showList = !showList; renderReport(); if (showList) { const l = $('#fc-list'); if (l) l.scrollIntoView({ block: 'start' }); } break;
      case 'next-round': cfg = sanitizeConfig(session.config); renderSetup(); window.scrollTo(0, 0); break;
    }
  }
  function onSubmit(e) {
    if (e.target.matches('[data-fc-form]')) { e.preventDefault(); checkSpelling(); }
  }
  function onInput(e) {
    if (e.target.matches('.fc-spell-input')) { cardState.typed = e.target.value; markInteraction(); clearTimeout(autoFlipTimer); }
  }

  function onKeyDown(e) {
    if (destroyed || screen !== 'study') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (overlayOpen()) return;
    const t = e.target;
    const typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
    if (typing) {
      if (e.key === 'Escape' && t.classList.contains('fc-spell-input')) { e.preventDefault(); t.blur(); const c = $('#fc-card'); if (c) c.focus({ preventScroll: true }); }
      return;
    }
    // 焦點在其他區域(例如側邊導覽)時不處理
    if (t && t !== document.body && t !== document.documentElement && !root.contains(t)) return;
    markInteraction();
    const onControl = t && t.closest && t.closest('button, a, [role="button"], summary');
    const k = e.key;
    if (k === 'Escape') { if (focusMode || fsElement()) { e.preventDefault(); setFocus(false); } return; }
    if (k === ' ' || k === 'Spacebar' || k === 'Enter') {
      if (onControl) return; // 讓按鈕依原本方式啟動，不重複觸發
      if (k === 'Enter' && t !== $('#fc-card')) return;
      e.preventDefault();
      if (!e.repeat) flip();
      return;
    }
    const map = { ArrowLeft: 'again', ArrowRight: 'good', ArrowUp: 'hard' };
    if (map[k]) { e.preventDefault(); if (!e.repeat) rate(map[k]); return; }
    if (e.repeat) return;
    if (k === 'u' || k === 'U') { e.preventDefault(); undo(); }
    else if (k === 's' || k === 'S') { e.preventDefault(); toggleFav(); }
    else if (k === 'p' || k === 'P') { e.preventDefault(); speakTarget(false); }
    else if (k === '?') { e.preventDefault(); showShortcuts(); }
  }

  function onVisibility() {
    if (document.visibilityState === 'hidden') { speech.stop(); clearTimeout(autoFlipTimer); if (session) { save(); sess.flush(); } }
    else if (session) { session.lastTickAt = Date.now(); if (screen === 'study') scheduleAutoFlip(); }
  }
  function onPageHide() { if (session) { save(); sess.flush(); } speech.stop(); }
  function onResize() { if (screen === 'study') updateScrollable(); }

  function startStudyTimers() {
    clearInterval(tickTimer);
    tickTimer = setInterval(() => { if (session && screen === 'study' && document.visibilityState === 'visible') sess.tick(session, lastInteractionAt, true); }, 15000);
  }
  function stopStudyTimers() { clearInterval(tickTimer); clearTimeout(autoFlipTimer); }

  root.addEventListener('click', onClick);
  root.addEventListener('submit', onSubmit);
  root.addEventListener('input', onInput);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('resize', onResize);
  cleanups.push(() => {
    root.removeEventListener('click', onClick);
    root.removeEventListener('submit', onSubmit);
    root.removeEventListener('input', onInput);
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('resize', onResize);
  });

  cleanups.push(onFc((key) => {
    fc = getFc();
    if (settingsDrawer && settingsDrawer.isOpen) {
      const body = settingsDrawer.body;
      const y = body.scrollTop;
      const fk = document.activeElement && settingsDrawer.el.contains(document.activeElement) ? document.activeElement : null;
      const sel = fk ? (fk.dataset.fcset ? `[data-fcset="${fk.dataset.fcset}"]${fk.dataset.v ? `[data-v="${CSS.escape(fk.dataset.v)}"]` : ''}` : fk.dataset.fcsetAct ? `[data-fcset-act="${fk.dataset.fcsetAct}"]` : null) : null;
      renderSettingsDrawer();
      body.scrollTop = y;
      if (sel) { const el = settingsDrawer.el.querySelector(sel); if (el) el.focus({ preventScroll: true }); }
    }
    if (key === 'lastConfig' || key === 'gestureHintSeen') return;
    if (key === 'mergeGroups' && screen === 'setup') { renderSetup(); return; }
    if (screen === 'study') {
      const study = $('#fc-study');
      if (study) {
        CARD_FONTS.forEach(f => study.classList.toggle(`fc-font-${f.key}`, f.key === fc.cardFont));
        study.classList.toggle('fc-reduce', reduced());
      }
      refreshFaces();
      if (key === 'autoFlip' || key === 'autoFlipSec') scheduleAutoFlip();
    }
  }));
  cleanups.push(onSettings(key => {
    if ((key === 'theme' || key === '*') && settingsDrawer && settingsDrawer.isOpen) renderSettingsDrawer();
  }));
  cleanups.push(speech.onVoices(() => { if (settingsDrawer && settingsDrawer.isOpen) renderSettingsDrawer(); }));

  /* 學習紀錄變更(其他分頁、匯入、清除)→ 更新畫面；單字卡自己的變更已即時處理 */
  cleanups.push(store.subscribe(async evt => {
    if (destroyed || evt.type === 'saved' || evt.type === 'error') return;
    if (evt.type === 'clear') { session = await sess.load(); if (!session) { if (screen !== 'setup') renderSetup(); else renderSetup(); } return; }
    if (evt.type === 'import') { if (session) { session.stack = []; sess.save(session); } }
    if (evt.source === 'flashcards') return;
    if (screen === 'study') { refreshFaces(); renderProgress(); }
    else if (screen === 'setup') { const y = window.scrollY; renderSetup(); window.scrollTo(0, y); }
  }));

  /* ============================== 啟動 ============================== */
  (async () => {
    session = await sess.load();
    if (destroyed) return;
    if (params.from === 'library' || params.from === 'my') {
      cfg = sanitizeConfig({ ...cfg, source: params.from });
      setFc('lastConfig', cfg);
    }
    if (params.from === 'plan') {
      renderSetup();
      startFromPlan();
      return;
    }
    if (params.resume && session && session.status === 'active') enterStudy();
    else renderSetup();
    if (params.from === 'library' || params.from === 'my') toast(params.from === 'my' ? '已套用「我的單字本」目前的篩選結果' : '已套用「分級字庫」目前的篩選結果');
  })();

  return {
    /* 全站 Ctrl／⌘＋Z：練習中或報告頁改為復原單字卡操作 */
    handleUndoShortcut() {
      if (screen === 'study' || screen === 'report') { undo(); return true; }
      return false;
    },
    destroy() {
      destroyed = true;
      if (session && screen === 'study') save();
      sess.flush();
      speech.stop();
      stopStudyTimers();
      clearTimeout(busyTimer);
      if (swipe) swipe.destroy();
      setFocus(false);
      if (fsElement()) exitFs();
      document.body.classList.remove('fc-studying');
      cleanups.forEach(fn => { try { fn(); } catch (e) { /* noop */ } });
    },
  };
}
