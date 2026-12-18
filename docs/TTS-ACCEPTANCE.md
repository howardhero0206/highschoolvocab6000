# Derived 聽力題實機語音驗收 (Phase 5.1b)

聽音辨義 (listening) 與聽音拼字 (listen-spell) 使用裝置內建語音 (Web Speech API `speechSynthesis`)，實際讀音依平台、瀏覽器、語音而不同。**沒有實機驗收紀錄的聽力題不得正式授權**，除非 Howard 逐題明示豁免 (見「Howard 豁免 TTS 實機驗收」)；無法實際播放語音的環境 (CI 無頭瀏覽器、mock) 不能當作實機通過。

## 紀錄格式：`content/derived-tts-evidence.json`

```json
{
 "format": "vocab6000-lab/derived-tts-evidence",
 "requiredPlatforms": ["ios", "android", "desktop"],
 "evidence": [
  {
   "text": "ability",
   "devices": [
    {"platform": "ios", "real": true, "mock": false, "result": "pass", "browser": "Safari 18.2", "os": "iOS 18.2", "mode": "pwa",
     "voiceName": "Samantha", "voiceLang": "en-US", "localService": true, "appVersion": "0.16.1 / build …", "played": 2,
     "testedAt": "…", "tester": "…", "noteZh": "", "runFile": "tts-run-ios-….json", "runSha256": "…"}
   ],
   "howardConfirmed": {"by": "Howard Chang", "at": "…"}
  }
 ]
}
```

- 單位是「播放文字」(題目詞形，執行期 `q.audio`)。相同裝置、locale、語音、網站版本及播放文字的實聽結果可由多題共用。
- **已驗收**＝Howard 確認，且 iOS、Android、桌機三類都有 `real=true`、`mock` 不為真、`result=pass` 的紀錄；任一平台判定不通過或不確定 → 不算驗收。
- 定義在 `tools/build_derived.mjs ttsEvidenceOk` 與 `tools/v6klib.py tts_evidence_ok`，兩者以測試確認一致。

## 每題仍須逐題核對

實機紀錄只證明「讀音」；每題的中文提示、首字母／字母數、答案變體、選項及計分仍由：

1. ChatGPT 逐題審查 (審查紀錄 `pass`) 及 Howard 逐題核准 (`tools/derived_review_pack.py`)；
2. 自動測試 `tests/unit/listening-d1.test.mjs` (播放文字＝教材詞形、提示一致、可接受答案判為正確、不接受的變體判為錯誤、選項重排後計分正確)。

## 驗收流程

1. 產生追蹤表與驗收頁 (Claude)：
   ```
   python3 tools/tts_acceptance.py tracker --pack <D1 審查包> --out <資料夾> [--prior <ChatGPT tracker>]
   python3 tools/tts_acceptance.py page --tracker <資料夾>/tts_tracker.json --out tts_acceptance_page.html
   ```
   驗收頁是單一 HTML 檔，不在網站部署白名單 (`tools/build_site.mjs`)，不會出現在正式網站。iOS 需以 http(s) 開啟 (例如同一個 Wi-Fi 的電腦執行 `python3 -m http.server`，或 Howard 同意的私人連結)。
2. 在 iOS (Safari／主畫面 App)、Android (Chrome／主畫面 App)、桌機各執行一次：填寫裝置資訊、選擇與網站設定相同的口音與語音，逐字播放並判定「通過／不通過／不確定」，按「匯出結果」。驗收頁只在實際觸發播放事件 (`onstart`) 時記錄播放次數；沒有播放事件的判定匯入後一律記為 `real=false`。
3. 匯入裝置結果 (Claude)：`python3 tools/tts_acceptance.py import --run <tts-run-*.json> …` (只新增紀錄，不含 Howard 確認；mock 拒絕匯入)。
4. **Howard 確認** (只有 Howard 實際聽過並同意後)：`python3 tools/tts_acceptance.py confirm --by "Howard Chang" --texts …` 或 `--all-complete` (只確認三平台都通過的播放文字)。
5. 狀態：`python3 tools/tts_acceptance.py status --tracker … --json …` (待實機驗收／部分平台／待 Howard 確認／已驗收／未通過／不確定)。

## 常見同形異音字 (LS-HETERONYM)

`js/quiz/lang.js KNOWN_HETERONYMS` (affect、record、present…) 在 `derived-tts-evidence.json` 驗收前不產生聽力候選題 (原 affect 兩題 D1 No. 507／508 因此維持不出題)。驗收通過後重新產生候選題，產生的新題目仍須逐題審查。

Phase 5.1 D3～D5 (Howard 2026-12-18 核准) 加入 combine：名詞 /ˈkɒmbaɪn/、動詞 /kəmˈbaɪn/ 重音不同，ChatGPT D5 審查判 rule-fix。原 D5 聽音辨義、聽音拼字各 1 題 (Q-CEEC108-L2-0176-S001-LID01／LSD01) 因此不產生，取得動詞實機語音紀錄後才會重新產生並重新審查。

## Howard 豁免 TTS 實機驗收 (v0.16.2 起)

Howard 可以明示豁免實機驗收，直接授權指定題目。豁免**不是驗收通過**，紀錄一律標為「Howard 豁免 TTS 實機驗收」。

```json
"waivers": [
 {
  "waiverId": "TTS-WAIVER-5.1b-STAGE2-20261215",
  "kind": "howard-waived-tts-device-acceptance",
  "labelZh": "Howard 豁免 TTS 實機驗收",
  "waivedBy": "Howard Chang",
  "waivedAt": "2026-12-15T22:25:06+08:00",
  "statementZh": "豁免驗收，正式授權 182 題聽力並部署 v0.16.2",
  "acceptanceStatusAtWaiver": {"platforms": {"desktop": {…}, "ios": {…}, "android": {…}}, "threePlatformPassTexts": 0},
  "questions": [{"questionId": "…", "sha256": "…", "spokenText": "…"}]
 }
]
```

- 只採計 kind 正確、waivedBy＝Howard Chang、有 waivedAt 及 statementZh 的豁免 (`tools/v6klib.py tts_waivers`)。
- 每題以 questionId＋目前題目內容 SHA-256＋播放文字綁定；任何一項不同即失效 (授權工具拒絕並說明「豁免紀錄與目前題目不符」)，不得把豁免套用到新內容。
- 豁免只用於授權閘門 (`tts_gate_problems`)：不加入 `evidence`、不算已驗收播放文字，`tools/build_derived.mjs` 的常見同形異音字候選題不受影響 (affect 等仍不出題)。
- 豁免題目仍須 ChatGPT 逐題審查 pass 及 Howard 逐題核准，並寫入 `content/review/phase5*/HOWARD_*_AUTHORIZATION.json` (`ttsAcceptance: "waived-by-howard"`)。
- 之後若完成實機驗收，可照上方流程匯入裝置紀錄及 Howard 確認；豁免紀錄保留不改寫。
