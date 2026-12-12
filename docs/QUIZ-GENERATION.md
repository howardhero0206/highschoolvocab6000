# 題目產生方式 (Vocabulary 6000 Lab)

GSAT Vocabulary Lab 在建置時自動由字庫產生 12 種練習題。Vocabulary 6000 Lab 不沿用這個做法：

- **8 種 derived 題型** (meaning-choice、word-choice、spelling、cloze-typing、listening、listen-spell、pos-choice、matching)：只能依 `content/quiz-rules.json` 中**已由 Howard 授權**的規則、由**已核准**教材程式組題；每題帶 `ruleId`、`ruleVersion`、`dependsOn` 及穩定 ID (`Q-{senseId}-{CODE}D{NN}`)。試行期全部逐題檢查，正式每級首次上線至少抽查 5%。
- **5 種 authored 題型** (cloze-choice、polysemy、rare-sense、preposition、gsat-mock)：由 ChatGPT 逐題編寫及審查、Howard 核准。

Phase 1 只建立規則清單 (`authorized: []`)、驗證工具 (`tools/validate_content.py questions`) 及執行期題庫載入；derived 組題程式屬 Phase 2，`tools/build_data.py` 在 `authorized` 非空時會停止並提示。

完整規格見 `docs/content-import-guide.md` 及 `schema/vocabulary-question.schema.json`。
