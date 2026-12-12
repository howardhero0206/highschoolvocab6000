/* ==========================================================================
   Phase 8：單字本（自訂、智慧、標籤）一鍵轉換成各種學習方式
   - 單字卡、智慧複習：沿用 Phase 6 的一次性交接（sessionStorage，60 秒內有效），不寫入任何紀錄。
   - 自我測驗、錯題加強：沿用 Phase 5 的 queueQuiz 交接。
   - 學習計畫：開啟計畫精靈並帶入單字本為範圍（仍需學生按下「建立計畫」才會儲存）。
   評價、作答與排程規則和原功能完全相同（智慧複習中尚未到期的字義只算考前加練，不改長期排程）。
   ========================================================================== */
import * as H from '../planner/handoff.js';
import { queueQuiz } from '../views/quiz.js';
import { esc, fmtNum, toast, modal } from '../ui.js';
import * as qstore from '../quiz/qstore.js';
import { bySense, activeErrorSet } from '../quiz/notebook.js';
import { resolve } from './smart.js';

export const HANDOFF_MAX = 500;
const go = hash => { if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = hash; };

export const ACTIONS = Object.freeze([
  { key: 'flashcards', label: '單字卡', icon: 'cards' },
  { key: 'review', label: '智慧複習', icon: 'refresh' },
  { key: 'quiz', label: '自我測驗', icon: 'target' },
  { key: 'errors', label: '錯題加強', icon: 'flag' },
  { key: 'plan', label: '學習計畫', icon: 'calendar' },
  { key: 'listen', label: '朗讀', icon: 'sound' },
  { key: 'print', label: '列印講義', icon: 'download' },
]);

export async function launchList(key, how, opts = {}) {
  const r = resolve(key);
  if (!r) { toast('找不到這個單字本'); return false; }
  const ids = opts.ids || r.ids;
  if (!ids.length && how !== 'plan') { toast('這個單字本目前沒有字義'); return false; }
  const label = String(opts.label || r.title).slice(0, 60);
  const over = ids.length > HANDOFF_MAX ? `（依清單順序取前 ${fmtNum(HANDOFF_MAX)} 個字義）` : '';
  switch (how) {
    case 'flashcards': {
      const mode = await modal({
        title: '用單字卡練習', html: `<p>「${esc(label)}」共 ${fmtNum(ids.length)} 個字義${esc(over)}。選擇練習方式：</p>`,
        actions: [{ label: '取消', kind: 'ghost', value: null }, { label: '多重字義', value: 'multi' }, { label: '原題字義', value: 'original' }, { label: '英翻中', kind: 'primary', value: 'en-zh' }],
      });
      if (!mode) return false;
      H.put('flashcards', { ids: ids.slice(0, HANDOFF_MAX), label, mode, unit: mode === 'multi' ? 'entry' : 'sense' });
      go('#/flashcards?from=plan');
      return true;
    }
    case 'review':
      H.put('review', { ids: ids.slice(0, HANDOFF_MAX), label, practiceNotDue: true });
      go('#/review?start=plan');
      return true;
    case 'quiz': {
      const n = Math.min(20, ids.length);
      const pool = ids.slice();
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      queueQuiz({ mode: 'plan', senseIds: pool.slice(0, 200), size: n, label });
      return true;
    }
    case 'errors': {
      let set = new Set();
      try { set = activeErrorSet(bySense(qstore.allResults()), qstore.getNotes()); } catch (e) { /* noop */ }
      const wrong = ids.filter(sid => set.has(sid));
      if (!wrong.length) { toast('這個單字本中沒有錯題本「待加強」的字義'); return false; }
      queueQuiz({ mode: 'retest', senseIds: wrong.slice(0, 200), label: `${label}・錯題加強` });
      return true;
    }
    case 'plan': go(`#/planner?new=1&wlist=${encodeURIComponent(key)}`); return true;
    case 'listen': go(`#/tools?tab=listen&list=${encodeURIComponent(key)}`); return true;
    case 'print': go(`#/tools?tab=print&list=${encodeURIComponent(key)}`); return true;
    default: return false;
  }
}
