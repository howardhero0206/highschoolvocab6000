/* ==========================================================================
   英文發音（Phase 3）：只使用瀏覽器內建的 Web Speech API（speechSynthesis），不呼叫任何付費或外部語音服務。
   - 美式／英式依裝置實際可用的語音為準；找不到指定口音時改用其他英文語音，並在設定中說明。
   - 每次播放前先停止上一段語音；切換卡片、離開頁面時也會停止。
   ========================================================================== */

import { getVoice as voicePrefs } from '../voice.js';

const synth = typeof window !== 'undefined' && window.speechSynthesis ? window.speechSynthesis : null;
const Utter = typeof window !== 'undefined' ? window.SpeechSynthesisUtterance : null;
let voiceCache = [];
const listeners = new Set();
let token = 0;
let repeatTimer = null;

export function supported() { return !!(synth && Utter); }

function loadVoices() {
  if (!supported()) return [];
  try { voiceCache = synth.getVoices() || []; } catch (e) { voiceCache = []; }
  return voiceCache;
}
if (supported()) {
  loadVoices();
  const on = () => { loadVoices(); listeners.forEach(fn => { try { fn(); } catch (e) { /* noop */ } }); };
  try {
    if (synth.addEventListener) synth.addEventListener('voiceschanged', on);
    else synth.onvoiceschanged = on;
  } catch (e) { /* noop */ }
}
export function onVoices(fn) { listeners.add(fn); return () => listeners.delete(fn); }

const isEn = v => /^en([-_]|$)/i.test(v.lang || '');
const isUS = v => /^en[-_]US/i.test(v.lang || '');
const isUK = v => /^en[-_](GB|UK)/i.test(v.lang || '');

export function englishVoices() { return (voiceCache.length ? voiceCache : loadVoices()).filter(isEn); }
export function voicesFor(accent) {
  const all = englishVoices();
  return all.filter(accent === 'uk' ? isUK : isUS);
}
/* 依設定挑選語音；回傳 { voice, lang, exact } */
export function pickVoice(accent, voiceURI) {
  const lang = accent === 'uk' ? 'en-GB' : 'en-US';
  const list = voicesFor(accent);
  let v = voiceURI ? list.find(x => x.voiceURI === voiceURI) : null;
  if (!v) v = list.find(x => x.localService) || list[0] || null;
  if (v) return { voice: v, lang: v.lang || lang, exact: true };
  const any = englishVoices();
  const fb = any.find(x => x.localService) || any[0] || null;
  return { voice: fb, lang: fb ? fb.lang : lang, exact: false };
}

/* 中文語音：優先臺灣華語，其次任何中文語音；沒有時只設定 lang 讓瀏覽器自行處理 */
export function pickZhVoice() {
  const all = voiceCache.length ? voiceCache : loadVoices();
  const v = all.find(x => /^zh[-_]TW/i.test(x.lang || '')) || all.find(x => /^zh/i.test(x.lang || '')) || null;
  return { voice: v, lang: v ? v.lang : 'zh-TW', exact: !!v };
}
export function hasZhVoice() { return !!pickZhVoice().voice; }

/* 朗讀用文字：去除省略號與學習用代稱，避免念出符號 */
export function speakable(text) {
  return String(text || '')
    .replace(/[’‘]/g, "'")
    .replace(/\bsb\b\.?/gi, 'somebody')
    .replace(/\bsth\b\.?/gi, 'something')
    .replace(/…|\.\.\./g, ' ')
    .replace(/[–—]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* Phase 8：暫停／繼續（部分瀏覽器不支援暫停，呼叫端需以 isPaused() 確認） */
export function pause() { if (!supported()) return false; try { synth.pause(); return true; } catch (e) { return false; } }
export function resume() { if (!supported()) return false; try { synth.resume(); return true; } catch (e) { return false; } }
export function isSpeaking() { return !!(supported() && (synth.speaking || synth.pending)); }

export function stop() {
  token++;
  clearTimeout(repeatTimer);
  if (!supported()) return;
  try { synth.cancel(); } catch (e) { /* noop */ }
}

/*
  播放：opts = { accent, voiceURI, rate, repeat, onend }
  回傳 false 表示裝置不支援語音
*/
export function speak(text, opts = {}) {
  if (!supported()) return false;
  const t = opts.lang && /^zh/i.test(opts.lang) ? String(text || '').replace(/\s+/g, ' ').trim() : speakable(text);
  if (!t) return false;
  stop();
  const my = ++token;
  const times = Math.max(1, Math.min(3, opts.repeat || 1));
  /* Phase 8：自動朗讀可念中文字義（opts.lang 'zh-TW'）；沒有中文語音的裝置由瀏覽器決定念法或略過 */
  const zh = opts.lang && /^zh/i.test(opts.lang);
  const { voice, lang } = zh ? pickZhVoice() : pickVoice(opts.accent || 'us', opts.voiceURI || '');
  let n = 0;
  const once = () => {
    if (my !== token) return;
    const u = new Utter(t);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = opts.rate || 1;
    /* Phase 8：全站音量與音高（個人設定「語音」） */
    const vp = voicePrefs();
    u.pitch = opts.pitch || vp.pitch || 1;
    u.volume = opts.volume != null ? opts.volume : (vp.volume != null ? vp.volume : 1);
    u.onend = () => {
      if (my !== token) return;
      n++;
      if (n < times) repeatTimer = setTimeout(once, 450);
      else if (opts.onend) opts.onend();
    };
    u.onerror = () => { if (my === token && opts.onend) opts.onend(); };
    try { synth.speak(u); } catch (e) { /* noop */ }
  };
  // 部分瀏覽器在 cancel() 後立刻 speak() 會被吞掉，稍微延遲
  repeatTimer = setTimeout(once, 60);
  return true;
}

/* 連續播放多段（例：單字後接著例句） */
export function speakSequence(list, opts = {}) {
  const items = list.filter(Boolean);
  if (!items.length) return false;
  let i = 0;
  const next = () => {
    if (i >= items.length) return;
    const t = items[i++];
    speak(t, { ...opts, onend: i < items.length ? () => setTimeout(next, 250) : opts.onend });
  };
  if (!supported()) return false;
  next();
  return true;
}
