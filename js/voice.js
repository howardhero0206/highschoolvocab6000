/* ==========================================================================
   Phase 8：全站語音偏好（Web Speech API，免費、不呼叫任何外部語音服務）
   - 音量、音高、自動朗讀的間隔與內容（localStorage gsatVocabLab.voice.v1）。
   - 口音、指定語音、速度、重複次數沿用單字卡設定（gsatVocabLab.flashcards.v1），單字卡與智慧複習共用；
     自我測驗有自己的語音設定（沿用 Phase 5）。
   - 實際可用的語音由裝置決定；是否能離線朗讀、鎖定螢幕後是否繼續播放，也都取決於裝置與瀏覽器。
   ========================================================================== */
import { lsGet, lsSet, LS_PREFIX } from './store.js';

export const LS_VOICE = LS_PREFIX + 'voice.v1';
export const PITCHES = [{ value: 0.8, label: '低' }, { value: 1, label: '標準' }, { value: 1.2, label: '高' }];
export const VOLUMES = [{ value: 0.4, label: '小' }, { value: 0.7, label: '中' }, { value: 1, label: '大' }];
export const GAPS = [1, 2, 3, 5, 8];          // 自動朗讀：每個項目之間的間隔（秒）
export const THINKS = [0, 2, 3, 5, 8];        // 唸完英文後停頓幾秒讓學生回想字義（0＝不停頓）
const DEFAULTS = { pitch: 1, volume: 1, gap: 2, think: 3, readEx: true, readZh: false, repeatWord: 1, loop: false };

function sanitize(s) {
  const out = {};
  if (!s || typeof s !== 'object') return out;
  if (PITCHES.some(p => p.value === s.pitch)) out.pitch = s.pitch;
  if (VOLUMES.some(p => p.value === s.volume)) out.volume = s.volume;
  if (GAPS.includes(s.gap)) out.gap = s.gap;
  if (THINKS.includes(s.think)) out.think = s.think;
  ['readEx', 'readZh', 'loop'].forEach(k => { if (typeof s[k] === 'boolean') out[k] = s[k]; });
  if ([1, 2, 3].includes(s.repeatWord)) out.repeatWord = s.repeatWord;
  return out;
}
let cur = { ...DEFAULTS, ...sanitize(lsGet(LS_VOICE, {})) };
const listeners = new Set();
export function getVoice() { return { ...cur }; }
export function setVoice(key, value) {
  const next = { ...cur, ...sanitize({ [key]: value }) };
  if (next[key] === cur[key]) return;
  cur = next;
  lsSet(LS_VOICE, cur);
  listeners.forEach(fn => { try { fn(key, cur); } catch (e) { console.error(e); } });
}
export function onVoice(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function exportVoice() { return { ...cur }; }
export function importVoice(obj) { cur = { ...cur, ...sanitize(obj) }; lsSet(LS_VOICE, cur); listeners.forEach(fn => fn('*', cur)); }
export function resetVoice() { cur = { ...DEFAULTS }; lsSet(LS_VOICE, cur); listeners.forEach(fn => fn('*', cur)); }
