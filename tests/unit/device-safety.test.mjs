/* 單元測試：Phase 5.3 FINAL (H-01) 實機效能量測頁的資料保護規則 (tests/perf/device-safety.js)
   1. 只在指定測試環境執行 (本機、固定 commit 的 githack 預覽網址)；正式網站、分支網址、其他網站拒絕
   2. 狀態：沒有備份 → 只能建立備份；已備份但未下載 → 不能量測；已取代 (replaced) → 只能還原，不能重新備份或量測
   3. 還原後比對學習資料內容：只排除匯出時間、檢查碼、App 資訊、App 匯入時本來就會改寫的寫入時間 (學習計畫設定、智慧複習狀態 updatedAt)
      及備份日之後的每日快照；FSRS 排程欄位 (due、stability…) 逐筆比對
   4. heap 數值不可得 (Safari) → 記憶體「不可量測」，不算通過
   5. 量測頁及規則模組不進入 GitHub Pages 正式產物 (實際執行 tools/build_site.mjs 檢查)
   IndexedDB 保存與重新整理後仍可還原，由 tests/e2e/phase5-3c.mjs 在瀏覽器中驗證。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, statSync, rmSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT } from './helpers/disk-fetch.mjs';
import * as S from '../perf/device-safety.js';

const SHA = 'a'.repeat(40);
const GH = `https://rawcdn.githack.com/howardhero0206/highschoolvocab6000/${SHA}/tests/perf/insight-device.html`;

test('H-01 環境：本機與固定 commit 的預覽網址可以執行', () => {
  assert.deepEqual([S.envCheck(GH).ok, S.envCheck(GH).kind, S.envCheck(GH).commit], [true, 'preview', SHA]);
  assert.equal(S.envCheck(GH.replace('rawcdn.', 'raw.')).ok, true);
  for (const h of ['http://localhost:8765/highschoolvocab6000/tests/perf/insight-device.html', 'http://127.0.0.1:9000/x/tests/perf/insight-device.html'])
    assert.equal(S.envCheck(h).kind, 'local', h);
});

test('H-01 環境：正式網站、分支網址、其他 repo、其他網站、http 預覽、錯誤路徑一律拒絕', () => {
  const cases = [
    ['https://howardhero0206.github.io/highschoolvocab6000/tests/perf/insight-device.html', 'production'],
    ['https://howardhero0206.github.io/gsatvocabulary/tests/perf/insight-device.html', 'production'],
    ['https://rawcdn.githack.com/howardhero0206/highschoolvocab6000/main/tests/perf/insight-device.html', 'preview-ref'],
    ['https://rawcdn.githack.com/howardhero0206/highschoolvocab6000/claude/project-thread-yhnxyf/tests/perf/insight-device.html', 'preview-ref'],
    ['https://rawcdn.githack.com/howardhero0206/highschoolvocab6000/abc1234/tests/perf/insight-device.html', 'preview-ref'],
    ['https://rawcdn.githack.com/howardhero0206/gsatvocabulary/' + SHA + '/tests/perf/insight-device.html', 'preview-ref'],
    ['http://rawcdn.githack.com/howardhero0206/highschoolvocab6000/' + SHA + '/tests/perf/insight-device.html', 'protocol'],
    ['https://example.com/howardhero0206/highschoolvocab6000/' + SHA + '/tests/perf/insight-device.html', 'host'],
    ['https://cdn.jsdelivr.net/gh/howardhero0206/highschoolvocab6000@' + SHA + '/tests/perf/insight-device.html', 'host'],
    ['http://localhost:8765/highschoolvocab6000/index.html', 'path'],
    ['file:///home/x/tests/perf/insight-device.html', 'protocol'],
    ['not a url', 'invalid'],
  ];
  for (const [u, kind] of cases) { const r = S.envCheck(u); assert.equal(r.ok, false, u); assert.equal(r.kind, kind, u); assert.ok(r.reason.length > 5); }
  assert.match(S.envCheck(cases[0][0]).reason, /正式網站/);
});

test('H-01 狀態：備份→下載→同意才能量測；已取代時只能還原，不能重新備份或量測；環境不符全部停用', () => {
  const none = S.guardState(null, { agreed: true });
  assert.deepEqual([none.canBackup, none.canDownload, none.canRun, none.canRestore], [true, false, false, false]);
  const armed = { state: 'armed', downloaded: false };
  assert.equal(S.guardState(armed, { agreed: true }).canRun, false, '未下載不能量測');
  assert.equal(S.guardState({ ...armed, downloaded: true }, { agreed: false }).canRun, false, '未同意不能量測');
  const ready = S.guardState({ ...armed, downloaded: true }, { agreed: true });
  assert.deepEqual([ready.canBackup, ready.canDownload, ready.canRun, ready.canRestore], [true, true, true, false]);
  const rep = S.guardState({ state: 'replaced', downloaded: true, replacedAt: 'x' }, { agreed: true });
  assert.deepEqual([rep.canBackup, rep.canRun, rep.canRestore, rep.canDownload], [false, false, true, true]);
  assert.match(rep.message, /還原/);
  const done = S.guardState({ state: 'restored', downloaded: true }, { agreed: true });
  assert.deepEqual([done.canBackup, done.canRun, done.canRestore], [true, false, false], '還原後要重新建立備份才能再量測');
  const off = S.guardState({ state: 'replaced' }, { env: { ok: false, reason: '正式網站' }, agreed: true });
  assert.deepEqual([off.canBackup, off.canDownload, off.canRun, off.canRestore], [false, false, false, false]);
});

function sample() {
  return {
    format: 'vocab6000-lab/progress', formatVersion: 6, app: { version: 'v' }, exportedAt: '2026-12-16T01:00:00.000Z',
    counts: { senses: 1, entries: 0, reviewLogs: 0, quizAttempts: 1, quizResults: 2, analyticsDays: 1 },
    entries: [], senses: [{ senseId: 'S1', level: 2 }], reviewLogs: [], settings: { theme: 'light', b: 1 },
    quiz: { attempts: [{ attemptId: 'A' }], results: [{ resultId: 'R1' }, { resultId: 'R2' }] },
    planner: { plans: [], days: [], settings: { k: 1, updatedAt: 1 } },
    analytics: { version: 1, orders: {}, days: [{ day: '2026-12-16', order: 'h' }] }, integrity: { sha256: 'x' },
    srs: { stateVersion: 1, states: [{ sid: 'S1', due: 100, stability: 2.5, difficulty: 5, reps: 3, lapses: 1, updatedAt: 10 }] },
  };
}

test('H-01 還原核對：只排除匯出時間、檢查碼、App 資訊、寫入時間及備份日之後的每日快照；FSRS 排程等其他差異都會發現', () => {
  const a = sample();
  const b = { ...sample(), exportedAt: '2026-12-17T02:00:00.000Z', integrity: { sha256: 'y' }, settings: { b: 1, theme: 'light' } };
  b.planner.settings.updatedAt = 99; b.srs.states[0].updatedAt = 99;
  b.analytics.days.push({ day: '2026-12-17', order: 'h' }); b.counts.analyticsDays = 2;
  assert.equal(S.canonicalBackup(a, { dayLimit: '2026-12-16' }), S.canonicalBackup(b, { dayLimit: '2026-12-16' }));
  assert.deepEqual(S.sectionDiff(a, b, { dayLimit: '2026-12-16' }), []);
  assert.deepEqual(S.sectionDiff(a, b), ['analytics', 'counts'], '不給 dayLimit 時新增的快照算差異');
  const c = sample(); c.quiz.results.pop();
  assert.deepEqual(S.sectionDiff(a, c, { dayLimit: '2026-12-16' }), ['quiz']);
  const d = sample(); d.senses[0].level = 3; d.settings.theme = 'dark';
  assert.deepEqual(S.sectionDiff(a, d, { dayLimit: '2026-12-16' }), ['senses', 'settings']);
  const f = sample(); f.srs.states[0].due = 101;
  assert.deepEqual(S.sectionDiff(a, f, { dayLimit: '2026-12-16' }), ['srs'], 'FSRS 排程欄位不同要發現 (只排除寫入時間 updatedAt)');
  const g = sample(); g.srs.states[0].stability = 2.6;
  assert.deepEqual(S.sectionDiff(a, g, { dayLimit: '2026-12-16' }), ['srs']);
  assert.ok(S.EXCLUDED_FIELDS.includes('srs.states[].updatedAt') && S.EXCLUDED_FIELDS.length === 8);
  const e = sample(); e.analytics.days[0].order = 'z';
  assert.deepEqual(S.sectionDiff(a, e, { dayLimit: '2026-12-16' }), ['analytics'], '備份當天以前的快照不同要發現');
  assert.equal(S.stable({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
});

test('H-01 備份摘要：counts 與內容不一致時標記', () => {
  const s = S.backupSummary(sample());
  assert.equal(s.consistent, true); assert.equal(s.quizResults, 2);
  const bad = sample(); bad.counts.quizResults = 5;
  assert.deepEqual(S.backupSummary(bad).mismatch, ['quizResults']);
});

test('H-01 記憶體：heap 不可得 (Safari) 為「不可量測」且不算通過；可得時依穩定度與上限判定', () => {
  const na = S.memoryVerdict({ heapStart: null, heapAfterMeasure: null, heapAfterSwitches: null, memoSize: 3, memoMax: 24, senseCards: 20 });
  assert.deepEqual([na.status, na.pass, na.bounded], ['NOT_MEASURABLE', false, true]);
  assert.match(na.text, /不可量測/); assert.match(na.text, /PENDING/);
  assert.equal(S.memoryVerdict({ heapStart: 60, heapAfterMeasure: 70, heapAfterSwitches: null, memoSize: 1, memoMax: 24, senseCards: 0 }).status, 'NOT_MEASURABLE');
  const ok = S.memoryVerdict({ heapStart: 60, heapAfterMeasure: 70, heapAfterSwitches: 74, memoSize: 3, memoMax: 24, senseCards: 20 });
  assert.deepEqual([ok.status, ok.pass], ['PASS', true]);
  assert.equal(S.memoryVerdict({ heapStart: 60, heapAfterMeasure: 70, heapAfterSwitches: 140, memoSize: 3, memoMax: 24, senseCards: 20 }).status, 'FAIL');
  assert.equal(S.memoryVerdict({ heapStart: 60, heapAfterMeasure: 70, heapAfterSwitches: 70, memoSize: 30, memoMax: 24, senseCards: 20 }).status, 'FAIL');
});

test('H-01 檢查碼：SHA-256 十六進位', async () => {
  assert.equal(await S.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(S.GUARD_DB.startsWith('vocab6000'), true, '保存還原紀錄的資料庫名稱用本站前綴 (與 GSAT 站隔離)');
  assert.notEqual(S.GUARD_DB, 'vocab6000-lab', '與 App 資料庫分開');
});

test('H-01 量測頁、規則模組及所有 tests/ 檔案不進入 GitHub Pages 正式產物 (實際建置檢查)', () => {
  const out = mkdtempSync(join(tmpdir(), 'v6k-site-'));
  try {
    const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'build_site.mjs'), '--out', join(out, '_site')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const walk = d => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
    const files = walk(join(out, '_site')).map(p => relative(join(out, '_site'), p).split(sep).join('/'));
    assert.ok(files.includes('index.html') && files.length > 50);
    assert.deepEqual(files.filter(p => /^tests\/|insight-device|device-safety/.test(p)), []);
    const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
    assert.equal(/tests\/perf|insight-device|device-safety/.test(sw), false, 'Service Worker 不快取量測頁');
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('5.4C 智慧選題量測頁 (smart-device.html)：同一套環境規則 (本機、固定 commit 預覽可以；正式網站、分支、其他路徑拒絕)', () => {
  const SM = GH.replace('insight-device', 'smart-device');
  assert.deepEqual([S.envCheck(SM).ok, S.envCheck(SM).kind, S.envCheck(SM).commit], [true, 'preview', SHA]);
  assert.equal(S.envCheck('http://localhost:8765/highschoolvocab6000/tests/perf/smart-device.html').kind, 'local');
  const bad = [
    ['https://howardhero0206.github.io/highschoolvocab6000/tests/perf/smart-device.html', 'production'],
    ['https://rawcdn.githack.com/howardhero0206/highschoolvocab6000/main/tests/perf/smart-device.html', 'preview-ref'],
    ['https://rawcdn.githack.com/howardhero0206/highschoolvocab6000/' + SHA + '/tests/perf/other-device.html', 'path'],
    ['http://localhost:8765/highschoolvocab6000/tests/perf/smart-device.html.bak', 'path'],
  ];
  for (const [u, kind] of bad) { const r = S.envCheck(u); assert.equal(r.ok, false, u); assert.equal(r.kind, kind, u); }
});

/* R-1／I40 實機量測流程補齊 (Howard 2026-12-17 21:06 台北，基準 93037a7)：
   v0.18.0 iPhone 實機還原核對不一致的原因 (phase5-3 restore_sessions.mjs 重現)：有進行中的單字卡練習／智慧複習時，
   App 匯入 (還原) 會把 flashcardSession.updatedAt、srs.session.updatedAt 改成匯入時間 (與 srs.states[].updatedAt 相同性質的寫入時間)。
   只排除這兩個寫入時間；進度 (pos)、題目、評分等其他內容照樣逐欄比對。 */
function withSessions() {
  const o = sample();
  o.flashcardSession = { status: 'active', mode: 'test', pos: 2, items: [{ k: 'E1' }, { k: 'E2' }], label: '單字卡', updatedAt: 1797431197126 };
  o.srs.session = { kind: 'today', pos: 1, items: [{ sid: 'S1' }], label: '複習', updatedAt: 1797431197126 };
  return o;
}
test('R-1 還原核對：進行中的單字卡練習／智慧複習只排除 App 匯入時改寫的 updatedAt；進度等其他內容不同仍會發現', () => {
  const a = withSessions();
  const b = withSessions(); b.flashcardSession.updatedAt = 1797431208067; b.srs.session.updatedAt = 1797431208070;
  assert.deepEqual(S.sectionDiff(a, b, { dayLimit: '2026-12-16' }), [], 'App 匯入改寫的兩個寫入時間不算差異');
  assert.ok(S.EXCLUDED_FIELDS.includes('flashcardSession.updatedAt') && S.EXCLUDED_FIELDS.includes('srs.session.updatedAt'));
  const c = withSessions(); c.flashcardSession.pos = 1;
  assert.deepEqual(S.sectionDiff(a, c, { dayLimit: '2026-12-16' }), ['flashcardSession'], '單字卡進度不同要發現');
  const d = withSessions(); d.srs.session.pos = 0;
  assert.deepEqual(S.sectionDiff(a, d, { dayLimit: '2026-12-16' }), ['srs'], '複習進度不同要發現');
  const e = withSessions(); delete e.flashcardSession;
  assert.deepEqual(S.sectionDiff(a, e, { dayLimit: '2026-12-16' }), ['flashcardSession'], '進行中的練習不見要發現');
});
test('R-1 還原核對 restoreVerdict：以保存的備份 (已核對 SHA-256) 依目前規則重新計算比對基準；內容相同才 verified', async () => {
  const a = withSessions();
  const json = JSON.stringify(a);
  const b = withSessions(); b.flashcardSession.updatedAt = 5; b.srs.session.updatedAt = 6; b.exportedAt = 'x';
  const v = await S.restoreVerdict(json, b, { dayLimit: '2026-12-16' });
  assert.equal(v.verified, true); assert.deepEqual(v.diff, []); assert.equal(v.canon, v.expected);
  assert.equal(v.expected, await S.sha256Hex(S.canonicalBackup(a, { dayLimit: '2026-12-16' })), '基準由備份內容依目前規則計算 (舊版量測頁存的 canon 不再是唯一依據)');
  const c = withSessions(); c.quiz.results.pop();
  const w = await S.restoreVerdict(json, c, { dayLimit: '2026-12-16' });
  assert.equal(w.verified, false); assert.deepEqual(w.diff, ['quiz']);
});
test('R-1 量測結果保存：最後一次結果存在量測頁自己的 IndexedDB (與還原紀錄同一個資料庫、不同鍵)，重新整理後仍可下載', () => {
  assert.equal(typeof S.readResult, 'function'); assert.equal(typeof S.writeResult, 'function');
  assert.ok(S.RESULT_KEY && S.RESULT_KEY !== S.GUARD_KEY);
});
