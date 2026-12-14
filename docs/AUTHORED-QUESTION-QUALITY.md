# Authored 題庫共同命題品質規範 (第五輪～第十輪)

適用：Phase 4 第五輪至第十輪 Authored 題庫 (QB-L{n}-005～QB-L{n}-010) 及各輪增補批次。依前四輪 Claude 複核結果整理，Howard 於 2026-12-14 同意納入。ChatGPT 命題、Claude 複核都以本文件為共同標準；欄位定義仍以 `schema/vocabulary-question.schema.json` 及 `docs/content-import-guide.md` 為準。

第四輪 894 題中修訂 94 題，問題分布：誘答與語境無關 32、a/an 冠詞 23、三誘答近義 11、誘答可成立 10、解析模板化 9、多義題選項重疊 4、句首大寫 3。以下七項規則對應這些問題。

第四輪增補 185 題 (QB-L?-104，GSAT-mock 180、介系詞 5) 修訂 56 題：誘答可成立或接近成立 31、解析或詳解不具體 16、題幹不自然或邏輯不通 6、三誘答語意集中 2、誘答與語境無關 1；冠詞及大小寫洩題 0。GSAT-mock 題幹長、語境開放，**最常見的問題是誘答也說得通**，命題時要特別檢查 §5。

第五輪 1,028 題 (QB-L?-005) 題幹及選項修訂 61 題：答案不唯一 17、三誘答近義或全為反義 19、誘答與語境無關 5、多義題選項重疊 7、同字義題組情境重複 8、其他 5。另有 941 題的誘答解析是參數化模板 (如「從「…」可排除表示「…」的…」)，`quality-rationale-template` 只抓完全相同字串而未發現，退回重寫；重寫後仍有 14 則以「未必」「未提及」排除 (見 §5、§7)。

## 1. a/an 冠詞洩題

空格前有 a 或 an 時，**四個選項都必須與該冠詞相符** (依發音，不是依字母：an hour、an honest、a university、a European、a one-way)。

- 錯誤：`It takes about an _____ to walk there.` 選項 hour / liter / gram / meter，只有正解能接 an。
- 錯誤：`a _____ search` 選項中出現 indifferent，學生不必懂字義就能刪去。
- 修法：換成同樣開頭音的誘答，或改寫題幹避開冠詞 (`one _____`、`a short _____`、複數、its _____)。

## 2. 句首大小寫洩題

空格在句首時，**四個選項一律首字大寫**；不可只有正解大寫。

- 錯誤：`_____ visits to the library helped him…` 選項 rare / forbidden / Frequent / final。

## 3. 誘答須與語境相關

誘答要同詞性、同語意範疇，學生必須讀懂語境才能排除。不可用一看就與題幹無關的字。

- 錯誤：horse 題三個誘答 whale / dolphin / shark (全是海洋動物，題幹寫 field)；garlic 題 detergent / plastic / chalk (都不是食物)。
- 修法：用同類但與語境線索矛盾的字 (pig / goat / sheep 搭配 rode it across the field)。短題幹 (L1、L2) 要補一個可判斷的線索，例如 my mother's father、still warm and soft。

## 4. 三個誘答不可語意過度集中

三個誘答不可彼此近義或都是正解的反義，否則學生只要找出「與其他三個不同的那一個」就能答對。

- 錯誤：fertile 題 infertile / sterile / barren；forbid 題 invite / allow / encourage；horrible 題 pleasant / relaxing / comfortable。
- 錯誤 (增補 GM)：fresh 題 dried / canned / frozen (全是保存過的食材)；forbid 題 persuade / require / remind visitors to feed (全是「促使餵食」)。
- 誘答都是負面詞、只有正解是正面詞，也屬集中 (極性洩題)。
- 修法：最多保留一個反義誘答，其餘換成不同語意方向的字 (frozen、polluted)。

## 5. 誘答不可同樣成立

每個誘答都要放回題幹讀一次，確認在文法和語意上都不成立。常見情況：

- 片語另有可用義：`Hang _____ your wet coat` 的 out (hang out 晾衣服)；`gestured _____ us to come closer` 的 at。
- 題幹線索不足：`Each _____ was required to show identification` (examiner、invigilator 也要出示證件)；`The _____ flowers … welcoming atmosphere` (沒有香味線索，artificial 也可)。
- 同類身分都說得通：`attends nearly every game` 的 owner。
- 題幹含答案詞形：`… and keep it fastened` 洩漏 fasten。
- 修飾語開放 (GM 最常見)：形容詞或名詞空格後若只接 `and …`、同位語或目的子句，多數形容詞都能放進去。例：`recorded the _____ temperature to one decimal place` (average、maximum 也能記到小數一位)；`requires _____ repairs, sometimes twice a week` (minor、urgent 也成立)；`claims were _____ and had been contradicted` (任何形容詞都成立)。
- 同類身分或動作都說得通：`hope to _____ a nonprofit that will provide…` 的 join；`The young _____ invested her savings to launch a business` 的 employee；`refused to accept his _____ for arriving late` 的 apology；`decided to _____ the changes` 類題的 delay、revise。
- 修法：在題幹加入只有正解能滿足的線索 (their own、Instead of working for someone else、poured down all afternoon)，或把誘答換成與線索直接矛盾的字。
- 解析若需要寫「未必」「不一定」「並不必然」「未提及」才能排除，表示這個誘答其實可以成立，必須換字或改題幹，不可只改解析。

## 6. 多義字 (polysemy / rare-sense) 選項不可與正解文字重疊

正解是多個中文義的合併 (例如「決賽；期末考」) 時，誘答不可是其中一段 (「期末考」)；否則誘答本身也是這個字的意思，答案不唯一。

- 用同詞條其他字義當誘答時，加註詞性區隔 (例如「摘錄(名詞)」對「摘錄」vt.)。
- 修法：換成語境明顯不合、且不屬於這個字的意思 (冠軍獎盃、插座、暴風警報)。

## 7. 誘答解析必須具體

每則 rationaleZh 都要說明「這個誘答放進本題為什麼不對」，引用本題的語境線索。

- 不可用模板句：「此處非及物動詞」「此處不是動詞」「與題意不符」。
- 不可循環論證：「開花不是結果」。
- 不可引用題幹沒有的字或引用正解 (例如解析 shoe 時寫 long hair、解析 fail 時寫「教師發現天分」)。
- 不可用「未必」「不一定」「並不必然」「未提及」「不能說明」當作排除理由 (見 §5)；要寫出與哪個線索矛盾。
- 詳解 (explanation) 引用的英文須出自題幹 (不可寫題幹沒有的 too weak to stand)。

## 7-1. 題幹須自然且邏輯完整

- 主詞與讓步、對比連接詞要對得上：`Despite months of preparation, the champion proved formidable` 讓人誤以為是冠軍自己準備；改為 `Even for players who had prepared for months, …`。
- 避免為了避開答案而寫出不自然的替代詞：`the other pointer` (時鐘指針) 改為 `the shorter one`。
- 時態、搭配要自然 (need only wait until they get … within two days 這類拗口句改寫)；GM 題幹 20～25 字，以 B2 語境撰寫，L6 的 C1 目標字不改教材 CEFR。
- 誘答更換後，解析、譯文 (translation)、詳解 (explanation) 都要同步改寫；題幹改寫後已不同於教材例句者，移除 exampleId 及對應 dependsOn。

## 8. 其他延續標準

- 逐題複核，不以抽樣或程式檢查取代；機械檢查通過不等於品質通過。
- GSAT 模擬題：B2、題幹 20～25 字、四選項同詞性同詞形。
- preposition 題只考 particle 非空的搭配詞；兩個介系詞都正確者 (founded on/upon、gang up on/against) 不可同時出現在選項。
- 同一字義的拼法變體 (fiancé/fiance) 共用 senseGroupId，題目只測字義，不測拼法。
- 修訂既有題：revision+1、source 改 revised、review.changeNote 加「Claude 複核修訂：…」，不改 questionId、dedupeGroup、正解字義。
- 不使用 `content/review/assessment_holds_index.json` 的暫不出題字義；已停用 (retired) 字義不可命題。
- 不新增 Derived 授權。

## 9. 驗證工具的自動檢查

`tools/validate_content.py questions` 及 `tools/import_batch.py stage` 會對 authored/revised 題提出以下**警告** (不擋匯入，但複核時必須逐筆處理或說明)：

| 代碼 | 檢查 |
|---|---|
| `quality-article` | 空格前為 a/an，且有選項與冠詞發音不符 |
| `quality-initial-case` | 空格在句首，但選項首字大小寫不一致 |
| `quality-option-overlap` | polysemy/rare-sense 誘答與正解的某一段中文義相同 |
| `quality-rationale-template` | 同一則誘答解析在同批出現 5 次以上 |

冠詞判斷以首字母為主，並內建常見例外 (hour、honest、honor、heir、university、unique、use、European、one 等)；遇到誤報時在複核紀錄說明即可。
