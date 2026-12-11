# Windows beta.11 多人面試驗證

測試使用原來的 20 位 LibriSpeech 面試官與同一位應試者（4970），分成五場四人面試。每位面試官輪流兩次。聲紋測試使用真人朗讀錄音；回答測試使用虛構履歷、面試腳本與本機 Ollama `llama3:latest`。兩者藉輪次與面試官編號配對。這能測出角色誤判是否觸發提示，以及模型能否跟上換題，現場麥克風和語音轉文字仍需另測。

| 同一批聲音 | beta.10 後的前一個提交 d7d7f36 | beta.11 |
|---|---:|---:|
| 面試官發問，自動判對 | 33/40 | 35/40 |
| 應試者回答，自動判對 | 21/40 | 36/40 |
| 單人發言待確認 | 26/80 | 9/80 |
| 應試者與面試官認反 | 0/80 | 0/80 |
| 同時說話，保留待確認 | 18/20 | 20/20 |
| 片段中途換人，保留待確認 | 19/20 | 20/20 |

將新版實測角色送進桌面版題目判定，40 個問題中 35 個自動送出，5 個需要確認。其餘 80 段包含應試者發言、搶話及中途換人，誤觸提示 0 次。

同樣 20 人重新分組、換另一批語句後，面試官 34/40、應試者 31/40 自動判對，15 段待確認，0 段角色認反；40 段搶話或換人全數保留待確認。開發期間用這批語句找出並修正過一段搶話誤判，因此這批數字不能當成獨立盲測成績。

40 題逐字稿涵蓋代名詞追問、換回前一個主題、將試行數字推廣到整批裝置、未量測的指標，以及裝置端推論情境。五場使用不同的核准人與試行數字。核對題目、履歷原文和回答內容後，40 題通過。修正案例包含把推論時過熱答成訓練時耗電。

在 10 句英翻中與 4 句中翻英的腳本上，修正前有 3 句未能顯示翻譯；修正後 14 句均顯示。格式、數值與關鍵詞的自動檢查仍不足以評估譯文是否自然。

## 重跑

在儲存庫根目錄執行。Python 聲紋測試需音訊執行環境、原始 LibriSpeech test-clean 目錄與封裝的 ResNet ONNX；回答及字幕測試需本機 Ollama，並以包含 `core/Intervu.Core.exe` 的目錄作為 runtime。

```text
python tests/grouped-panel-speakers.py CORPUS MODEL --report roles.json
python tests/grouped-panel-speakers.py CORPUS MODEL --cross-check --report other-panels.json
node tests/grouped-panel-answers.cjs RUNTIME answers.jsonl
node tests/grouped-panel-routing.cjs roles.json answers.jsonl
python tests/panel-subtitles.py RUNTIME
node tests/translation-recovery.cjs RUNTIME/core/Intervu.Core.exe
```
