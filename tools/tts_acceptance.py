#!/usr/bin/env python3
"""
Vocabulary 6000 Lab Phase 5.1b：Derived 聽力題實機語音驗收 (TTS acceptance) 工具

用法 (repo 根目錄)：
  python3 tools/tts_acceptance.py tracker --pack <審查包資料夾> --out <資料夾> [--prior <ChatGPT tts tracker json>]
      由審查包的聽音辨義、聽音拼字候選題產生驗收追蹤表 (逐題＋依播放文字分組)：tts_tracker.json／.csv。
  python3 tools/tts_acceptance.py page --tracker <tts_tracker.json> --out <html>
      產生單一 HTML 實機驗收頁 (不放進網站部署白名單)：以與網站相同的語音挑選規則 (js/flashcards/speech.js) 實際播放，
      記錄裝置、瀏覽器、PWA、語音名稱／語言、播放事件及逐字判定，匯出裝置驗收結果 JSON。
  python3 tools/tts_acceptance.py import --run <裝置驗收結果.json> … [--content content]
      把裝置驗收結果併入 content/derived-tts-evidence.json (只新增裝置紀錄，不含 Howard 確認)。
      沒有實際播放事件 (onstart) 的判定一律記為 real=false；mock 紀錄拒絕匯入為通過。
  python3 tools/tts_acceptance.py confirm --by "Howard Chang" (--texts w1 w2 … | --all-complete) [--content content]
      **只有 Howard 實際聽過並同意後才可執行**：對三類平台都有實機 pass 的播放文字寫入 howardConfirmed。
  python3 tools/tts_acceptance.py status --tracker <tts_tracker.json> [--content content] [--json out.json]
      列出每個播放文字、每題的驗收狀態 (待驗收／部分平台／待 Howard 確認／已驗收／未通過)。

原則：
- 播放文字＝題目詞形 (執行期 q.audio)；相同裝置、locale、語音、網站版本及播放文字的實聽結果可由多題共用，
  但每題的提示、語境及計分仍由審查紀錄 (ChatGPT 逐題) 及自動測試 (tests/unit/listening-d1.test.mjs) 逐題核對。
- 無法實際播放語音的環境 (CI 無頭瀏覽器、mock) 不得視為實機通過。
- 本工具不產生、不修改任何英文內容或題目；不授權任何題目 (授權仍須 tools/authorize_rules.py＋審查紀錄＋Howard)。
"""
import argparse
import csv
import hashlib
import json
import re
import sys
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v6klib as L  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
TOOL_VERSION = '5.1b-1'
RUN_FORMAT = 'vocab6000-lab/tts-device-run'
TRACKER_FORMAT = 'vocab6000-lab/tts-acceptance-tracker'
PRIORITY = {'affect', 'criterion', 'criteria', 'bear', 'bare', 'break', 'brake', 'board', 'bored', 'light', 'lite'}   # ChatGPT D1 最終審查指定優先
STATUS_ZH = {'pending': '待實機驗收', 'partial': '部分平台已實聽', 'awaiting-howard': '三平台通過，待 Howard 確認', 'verified': '已驗收',
             'failed': '實機判定未通過', 'unclear': '實機判定不確定'}


def now():
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds')


def heteronyms():
    s = (ROOT / 'js' / 'quiz' / 'lang.js').read_text(encoding='utf-8')
    m = re.search(r'const HETERONYM_LIST = `([^`]*)`', s)
    return set(m.group(1).split()) if m else set()


def speakable(t):
    """與 js/flashcards/speech.js speakable() 相同。"""
    t = str(t or '').replace('’', "'").replace('‘', "'")
    t = re.sub(r'\bsb\b\.?', 'somebody', t, flags=re.I)
    t = re.sub(r'\bsth\b\.?', 'something', t, flags=re.I)
    t = re.sub(r'…|\.\.\.', ' ', t)
    t = re.sub(r'[–—]', ', ', t)
    return re.sub(r'\s+', ' ', t).strip()


def cmd_tracker(a):
    pack = Path(a.pack)
    cands = json.loads(next(pack.glob('*_candidates.json')).read_text(encoding='utf-8'))
    mats = json.loads(next(pack.glob('*_materials.json')).read_text(encoding='utf-8')).get('materials') or {}
    if isinstance(mats, list):
        mats = {m['id']: m for m in mats}
    prior = {}
    if a.prior:
        for x in json.loads(Path(a.prior).read_text(encoding='utf-8')):
            prior[x['questionId']] = x
    het = heteronyms()
    rows = []
    for c in cands['candidates']:
        q = c['question']
        if q['questionType'] not in L.TTS_TYPES:
            continue
        form = mats.get(q.get('formId')) or {}
        text = form.get('text') or q.get('questionText')
        cats = []
        if text.lower() in het:
            cats.append('heteronym')
        if text.lower() in PRIORITY:
            cats.append('priority-chatgpt')
        if q.get('answerVariants'):
            cats.append('answer-variants')
        if (q.get('hint') or {}).get('disambiguationZh'):
            cats.append('disambiguation-hint')
        if re.search(r'\((搭配|固定片語|句型)：', q.get('questionText', '')):
            cats.append('phrase-cue')
        p = prior.get(q['questionId']) or {}
        rows.append({'reviewNo': c['reviewNo'], 'questionId': q['questionId'], 'sha256': c['sha256'], 'type': q['questionType'],
                     'level': q['officialLevel'], 'spokenText': speakable(text), 'formId': q.get('formId'), 'pronunciations': form.get('pronunciations') or [],
                     'correctAnswer': q.get('correctAnswer'), 'questionText': q.get('questionText'), 'hint': q.get('hint'),
                     'categories': cats, 'priorTrackerStatus': p.get('status', ''), 'priorNote': p.get('specialNote', ''),
                     'priorSha256Same': (p.get('sha256') == c['sha256']) if p else None})
    groups = defaultdict(list)
    for r in rows:
        groups[r['spokenText']].append(r['questionId'])
    forms = [{'spokenText': t, 'questions': ids, 'pronunciations': next(r['pronunciations'] for r in rows if r['spokenText'] == t),
              'categories': sorted({c for r in rows if r['spokenText'] == t for c in r['categories']})} for t, ids in sorted(groups.items())]
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    doc = {'format': TRACKER_FORMAT, 'toolVersion': TOOL_VERSION, 'createdAt': now(), 'pack': {'batch': cands.get('batch'),
           'candidateSetSha256': cands.get('candidateSetSha256')}, 'requiredPlatforms': list(L.TTS_REQUIRED_PLATFORMS),
           'counts': {'questions': len(rows), 'spokenTexts': len(forms), 'byType': {t: sum(1 for r in rows if r['type'] == t) for t in L.TTS_TYPES},
                      'priorTrackerMatched': sum(1 for r in rows if r['priorTrackerStatus'])},
           'noteZh': '每題狀態一律從「待實機驗收」開始；mock 或無法播放語音的環境不算通過。', 'forms': forms, 'questions': rows}
    (out / 'tts_tracker.json').write_text(json.dumps(doc, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    with open(out / 'tts_tracker.csv', 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f)
        w.writerow(['reviewNo', 'questionId', 'type', 'level', 'spokenText', 'pronunciations', 'correctAnswer', 'questionText', 'categories', 'sha256',
                    'status', 'ios', 'android', 'desktop', 'howardConfirmed'])
        for r in rows:
            w.writerow([r['reviewNo'], r['questionId'], r['type'], r['level'], r['spokenText'], ' '.join(r['pronunciations']), r['correctAnswer'],
                        r['questionText'], '、'.join(r['categories']), r['sha256'], 'pending', '', '', '', ''])
    print(json.dumps(doc['counts'], ensure_ascii=False))


PAGE = r'''<!DOCTYPE html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vocab 6000 實機語音驗收</title>
<style>
:root{--brand:#203D63;--b2:#345C8C;--acc:#86A9D6;--bg:#F1F5FA;--card:#fff;--text:#16233A;--mut:#5E6B80}
@media (prefers-color-scheme:dark){:root{--bg:#101827;--card:#1B293D;--text:#E8EEF7;--mut:#A9B6C8}}
body{margin:0;font:16px/1.5 system-ui,-apple-system,"PingFang TC","Noto Sans TC",sans-serif;background:var(--bg);color:var(--text)}
header{background:var(--brand);color:#fff;padding:12px 16px}h1{font-size:18px;margin:0}
main{max-width:860px;margin:0 auto;padding:12px}section{background:var(--card);border-radius:12px;padding:12px;margin:10px 0}
label{display:block;margin:6px 0}select,input{font:inherit;padding:6px;border-radius:8px;border:1px solid var(--acc);max-width:100%}
button{font:inherit;padding:8px 12px;border-radius:10px;border:0;background:var(--b2);color:#fff;margin:2px;min-height:40px}
button.ok{background:#2e7d4f}button.bad{background:#a33}button.unc{background:#8a6d1a}button.sel{outline:3px solid var(--acc)}
.row{display:flex;flex-wrap:wrap;align-items:center;gap:6px;border-top:1px solid rgba(128,128,128,.25);padding:8px 0}
.w{font-weight:700;min-width:130px}.ipa{color:var(--mut);min-width:110px}.ev{font-size:12px;color:var(--mut)}
.warn{color:#c0392b;font-weight:700}small{color:var(--mut)}
</style></head><body>
<header><h1>Vocab 6000 實機語音驗收 (Derived 聽力題)</h1><small style="color:#dfe8f5">只用裝置內建語音；結果只存在這台裝置，按「匯出結果」後交給 Claude 匯入。</small></header>
<main>
<section><b>1. 裝置資訊</b>
<label>平台 <select id="platform"><option value="ios">iOS／iPadOS</option><option value="android">Android</option><option value="desktop">桌機／筆電</option></select></label>
<label>瀏覽器／版本 <input id="browser" size="30" placeholder="例：Safari 18.2、Chrome 131"></label>
<label>系統版本 <input id="os" size="30" placeholder="例：iOS 18.2、Android 15、macOS 15"></label>
<label>受測方式 <select id="mode"><option value="browser">瀏覽器分頁</option><option value="pwa">主畫面 App (PWA)</option></select> <small id="pwaDetect"></small></label>
<label>網站版本 (設定頁面最下方的版本／建置編號) <input id="appVersion" size="24"></label>
<label>驗收人 <input id="tester" size="20"></label>
</section>
<section><b>2. 語音 (與網站相同的挑選規則)</b>
<label>口音 <select id="accent"><option value="us">美式 (en-US)</option><option value="uk">英式 (en-GB)</option></select></label>
<label>語音 <select id="voice"></select></label>
<label>速度 <select id="rate"><option>1</option><option>0.8</option><option>0.9</option><option>1.1</option></select></label>
<div id="voiceInfo" class="ev"></div><div id="noSpeech" class="warn"></div>
</section>
<section><b>3. 逐字實聽</b> <small>按「播放」聽完後判定：讀音正確 (符合音標／正常英美差異) ＝通過；讀成其他詞性或其他字＝不通過；聽不清楚＝不確定。</small>
<div id="progress" class="ev"></div><div id="list"></div></section>
<section><b>4. 匯出</b><br><button id="export">匯出結果 (JSON)</button> <button id="clear" class="bad">清除這台裝置的紀錄</button>
<div class="ev">沒有實際觸發播放事件的字不會被記為實機通過。</div></section>
</main>
<script>
const DATA = __DATA__;
const KEY = 'v6k-tts-acceptance:' + DATA.trackerSha256;
const synth = window.speechSynthesis || null, Utter = window.SpeechSynthesisUtterance || null;
const $ = id => document.getElementById(id);
let st = {}; try { st = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { st = {}; }
st.results = st.results || {}; st.device = st.device || {};
const save = () => localStorage.setItem(KEY, JSON.stringify(st));
const isEn = v => /^en([-_]|$)/i.test(v.lang || ''), isUS = v => /^en[-_]US/i.test(v.lang || ''), isUK = v => /^en[-_](GB|UK)/i.test(v.lang || '');
const voices = () => (synth ? synth.getVoices() : []).filter(isEn);
function pickVoice(accent, uri) {   // js/flashcards/speech.js pickVoice
  const list = voices().filter(accent === 'uk' ? isUK : isUS);
  let v = uri ? list.find(x => x.voiceURI === uri) : null;
  if (!v) v = list.find(x => x.localService) || list[0] || null;
  if (v) return { voice: v, lang: v.lang, exact: true };
  const any = voices(); const fb = any.find(x => x.localService) || any[0] || null;
  return { voice: fb, lang: fb ? fb.lang : (accent === 'uk' ? 'en-GB' : 'en-US'), exact: false };
}
function guess() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}
const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
['platform', 'browser', 'os', 'mode', 'appVersion', 'tester', 'accent', 'rate'].forEach(k => {
  const el = $(k);
  if (st.device[k] != null) el.value = st.device[k];
  else if (k === 'platform') el.value = guess();
  else if (k === 'mode') el.value = standalone ? 'pwa' : 'browser';
  el.onchange = () => { st.device[k] = el.value; save(); if (k === 'accent') fillVoices(); };
});
$('pwaDetect').textContent = standalone ? '(偵測到主畫面 App 模式)' : '(偵測到瀏覽器分頁)';
function fillVoices() {
  const sel = $('voice'), acc = $('accent').value;
  const list = voices().filter(acc === 'uk' ? isUK : isUS);
  sel.innerHTML = '<option value="">(網站預設：本機語音優先)</option>' + list.map(v => `<option value="${v.voiceURI}">${v.name} (${v.lang}${v.localService ? '，本機' : ''})</option>`).join('');
  if (st.device.voiceURI) sel.value = st.device.voiceURI;
  sel.onchange = () => { st.device.voiceURI = sel.value; save(); info(); };
  info();
}
function info() {
  const p = pickVoice($('accent').value, $('voice').value);
  $('voiceInfo').textContent = p.voice ? `實際使用：${p.voice.name}／${p.voice.lang}／${p.voice.localService ? '本機' : '線上'}${p.exact ? '' : ' (找不到指定口音，改用其他英文語音)'}` : '找不到英文語音';
}
if (!synth || !Utter) $('noSpeech').textContent = '這個瀏覽器不支援語音合成：無法進行實機驗收 (不可判定通過)。';
else { fillVoices(); if (synth.addEventListener) synth.addEventListener('voiceschanged', fillVoices); else synth.onvoiceschanged = fillVoices; }
function play(text, btn) {
  if (!synth || !Utter) return;
  synth.cancel();
  const p = pickVoice($('accent').value, $('voice').value);
  setTimeout(() => {
    const u = new Utter(text); u.lang = p.lang; if (p.voice) u.voice = p.voice; u.rate = Number($('rate').value) || 1;
    const r = st.results[text] = st.results[text] || {};
    u.onstart = () => { r.played = (r.played || 0) + 1; r.voiceName = p.voice ? p.voice.name : ''; r.voiceURI = p.voice ? p.voice.voiceURI : '';
      r.voiceLang = p.lang; r.localService = p.voice ? !!p.voice.localService : null; r.lastPlayedAt = new Date().toISOString(); save(); render(); };
    u.onerror = e => { r.errors = (r.errors || 0) + 1; r.lastError = e.error || 'error'; save(); render(); };
    synth.speak(u);
  }, 60);
}
function mark(text, v) { const r = st.results[text] = st.results[text] || {}; r.result = v; r.at = new Date().toISOString(); save(); render(); }
function note(text, v) { const r = st.results[text] = st.results[text] || {}; r.note = v; save(); }
function render() {
  const done = DATA.forms.filter(f => (st.results[f.spokenText] || {}).result).length;
  $('progress').textContent = `已判定 ${done}／${DATA.forms.length} 個播放文字 (${DATA.questionCount} 題)`;
  $('list').innerHTML = DATA.forms.map((f, i) => { const r = st.results[f.spokenText] || {};
    return `<div class="row"><span class="w">${f.spokenText}</span><span class="ipa">${(f.pronunciations || []).join(' ')}</span>
    <button data-i="${i}" data-a="play">播放</button>
    <button class="ok ${r.result === 'pass' ? 'sel' : ''}" data-i="${i}" data-a="pass">通過</button>
    <button class="bad ${r.result === 'fail' ? 'sel' : ''}" data-i="${i}" data-a="fail">不通過</button>
    <button class="unc ${r.result === 'unclear' ? 'sel' : ''}" data-i="${i}" data-a="unclear">不確定</button>
    <input data-i="${i}" data-a="note" placeholder="備註" value="${(r.note || '').replace(/"/g, '&quot;')}" size="14">
    <span class="ev">${f.questions.length} 題${f.categories.length ? '・' + f.categories.join('、') : ''}・已播放 ${r.played || 0} 次${r.errors ? '・錯誤 ' + r.errors : ''}</span></div>`; }).join('');
}
$('list').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const f = DATA.forms[Number(b.dataset.i)];
  if (b.dataset.a === 'play') play(f.spokenText, b); else mark(f.spokenText, b.dataset.a); });
$('list').addEventListener('change', e => { if (e.target.dataset.a === 'note') note(DATA.forms[Number(e.target.dataset.i)].spokenText, e.target.value); });
$('export').onclick = () => {
  const dev = {}; ['platform', 'browser', 'os', 'mode', 'appVersion', 'tester', 'accent', 'rate'].forEach(k => dev[k] = $(k).value);
  dev.userAgent = navigator.userAgent; dev.pwaDetected = standalone; dev.speechSupported = !!(synth && Utter);
  const out = { format: 'vocab6000-lab/tts-device-run', pageVersion: DATA.pageVersion, trackerSha256: DATA.trackerSha256, exportedAt: new Date().toISOString(),
    mock: false, device: dev, results: DATA.forms.map(f => ({ text: f.spokenText, ...(st.results[f.spokenText] || {}) })).filter(r => r.result || r.played) };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
  a.download = `tts-run-${dev.platform}-${Date.now()}.json`; a.click();
};
$('clear').onclick = () => { st = { results: {}, device: {} }; save(); render(); };
render();
</script></body></html>
'''


def cmd_page(a):
    tr = Path(a.tracker)
    raw = tr.read_bytes()
    doc = json.loads(raw)
    data = {'pageVersion': TOOL_VERSION, 'trackerSha256': hashlib.sha256(raw).hexdigest(), 'questionCount': doc['counts']['questions'],
            'forms': [{'spokenText': f['spokenText'], 'pronunciations': f['pronunciations'], 'questions': f['questions'], 'categories': f['categories']}
                      for f in doc['forms']]}
    html = PAGE.replace('__DATA__', json.dumps(data, ensure_ascii=False).replace('</', '<\\/'))
    Path(a.out).write_text(html, encoding='utf-8')
    print(f'實機驗收頁 → {a.out} ({len(data["forms"])} 個播放文字、{data["questionCount"]} 題；trackerSha256 {data["trackerSha256"][:12]}…)')


def load_evidence(content):
    p = Path(content) / 'derived-tts-evidence.json'
    d = L.load_json(p)
    if d.get('format') != L.TTS_EVIDENCE_FORMAT:
        sys.exit(f'{p} 格式不符')
    return p, d


def cmd_import(a):
    p, d = load_evidence(a.content)
    ev = {r['text'].lower(): r for r in d.get('evidence') or []}
    added = 0
    for rp in a.run:
        run = L.load_json(rp)
        if run.get('format') != RUN_FORMAT:
            sys.exit(f'{rp} 不是裝置驗收結果 ({RUN_FORMAT})')
        if run.get('mock') is not False:
            sys.exit(f'{rp} 是 mock 或未標示 mock=false：不可匯入為實機紀錄')
        dev = run.get('device') or {}
        if dev.get('platform') not in L.TTS_REQUIRED_PLATFORMS:
            sys.exit(f'{rp} 平台不明 ({dev.get("platform")})')
        for r in run.get('results') or []:
            if not r.get('text') or r.get('result') not in ('pass', 'fail', 'unclear'):
                continue
            rec = ev.setdefault(r['text'].lower(), {'text': r['text'], 'devices': []})
            real = bool(dev.get('speechSupported')) and (r.get('played') or 0) > 0
            rec['devices'].append({'platform': dev['platform'], 'real': real, 'mock': False, 'result': r['result'] if real else 'not-played',
                                   'browser': dev.get('browser'), 'os': dev.get('os'), 'mode': dev.get('mode'), 'pwaDetected': dev.get('pwaDetected'),
                                   'appVersion': dev.get('appVersion'), 'accent': dev.get('accent'), 'rate': dev.get('rate'),
                                   'voiceName': r.get('voiceName'), 'voiceURI': r.get('voiceURI'), 'voiceLang': r.get('voiceLang'),
                                   'localService': r.get('localService'), 'played': r.get('played') or 0, 'testedAt': r.get('at') or run.get('exportedAt'),
                                   'tester': dev.get('tester'), 'noteZh': r.get('note') or '', 'runFile': Path(rp).name,
                                   'runSha256': hashlib.sha256(Path(rp).read_bytes()).hexdigest()})
            rec.pop('howardConfirmed', None)     # 新增裝置紀錄後須重新確認
            added += 1
    d['evidence'] = sorted(ev.values(), key=lambda r: r['text'].lower())
    p.write_text(json.dumps(d, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'匯入 {added} 筆裝置判定 → {p} (尚未經 Howard 確認)')


def cmd_confirm(a):
    if a.by not in L.APPROVERS:
        sys.exit('拒絕：只有 Howard 可以確認實機語音驗收。')
    p, d = load_evidence(a.content)
    want = {t.lower() for t in a.texts}
    done, skipped = [], []
    for r in d.get('evidence') or []:
        if not (a.all_complete or r['text'].lower() in want):
            continue
        devs = [x for x in r.get('devices') or [] if x.get('real') is True and not x.get('mock')]
        if any(x.get('result') != 'pass' for x in devs) or not all(any(x['platform'] == pf and x['result'] == 'pass' for x in devs)
                                                                   for pf in L.TTS_REQUIRED_PLATFORMS):
            skipped.append(r['text'])
            continue
        r['howardConfirmed'] = {'by': a.by, 'at': now(), 'noteZh': a.note or ''}
        done.append(r['text'])
    p.write_text(json.dumps(d, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'Howard 確認 {len(done)} 個播放文字；未確認 {len(skipped)} 個 (缺平台、有不通過／不確定)：{skipped[:20]}')


def status_of(rec):
    if not rec:
        return 'pending'
    devs = [x for x in rec.get('devices') or [] if x.get('real') is True and not x.get('mock')]
    if any(x.get('result') == 'fail' for x in devs):
        return 'failed'
    if any(x.get('result') == 'unclear' for x in devs):
        return 'unclear'
    if L.tts_evidence_ok(rec):
        return 'verified'
    if all(any(x['platform'] == pf and x['result'] == 'pass' for x in devs) for pf in L.TTS_REQUIRED_PLATFORMS):
        return 'awaiting-howard'
    return 'partial' if devs else 'pending'


def cmd_status(a):
    tr = L.load_json(a.tracker)
    _, d = load_evidence(a.content)
    ev = {r['text'].lower(): r for r in d.get('evidence') or []}
    forms = [{'spokenText': f['spokenText'], 'questions': f['questions'], 'status': status_of(ev.get(f['spokenText'].lower())),
              'platformsPassed': sorted({x['platform'] for x in (ev.get(f['spokenText'].lower()) or {}).get('devices') or []
                                         if x.get('real') is True and x.get('result') == 'pass'})} for f in tr['forms']]
    by = defaultdict(int)
    for f in forms:
        by[f['status']] += 1
    qs = {q: f['status'] for f in forms for q in f['questions']}
    out = {'format': 'vocab6000-lab/tts-acceptance-status', 'createdAt': now(), 'tracker': tr.get('pack'),
           'spokenTexts': len(forms), 'questions': len(qs), 'byStatus': dict(by),
           'questionsByStatus': {k: sum(1 for v in qs.values() if v == k) for k in STATUS_ZH},
           'statusZh': STATUS_ZH, 'forms': forms}
    # v0.16.2：Howard 豁免 TTS 實機驗收的題數另列 (豁免不是驗收通過，上方各狀態不因豁免改變)
    waived = L.tts_waivers(a.content)
    out['howardWaivedQuestions'] = sum(1 for q in qs if q in waived)
    out['howardWaivedNoteZh'] = 'Howard 豁免 TTS 實機驗收 (不是驗收通過)；授權時仍逐題核對內容雜湊及播放文字'
    if a.json:
        Path(a.json).write_text(json.dumps(out, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(json.dumps({k: out[k] for k in ('spokenTexts', 'questions', 'byStatus', 'questionsByStatus', 'howardWaivedQuestions')}, ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser(description='Derived 聽力題實機語音驗收')
    ap.add_argument('--content', default=str(ROOT / 'content'))
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('tracker')
    p.add_argument('--pack', required=True)
    p.add_argument('--out', required=True)
    p.add_argument('--prior', default='')
    p = sub.add_parser('page')
    p.add_argument('--tracker', required=True)
    p.add_argument('--out', required=True)
    p = sub.add_parser('import')
    p.add_argument('--run', nargs='+', required=True)
    p = sub.add_parser('confirm')
    p.add_argument('--by', required=True)
    p.add_argument('--texts', nargs='*', default=[])
    p.add_argument('--all-complete', action='store_true')
    p.add_argument('--note', default='')
    p = sub.add_parser('status')
    p.add_argument('--tracker', required=True)
    p.add_argument('--json', default='')
    a = ap.parse_args()
    {'tracker': cmd_tracker, 'page': cmd_page, 'import': cmd_import, 'confirm': cmd_confirm, 'status': cmd_status}[a.cmd](a)


if __name__ == '__main__':
    main()
