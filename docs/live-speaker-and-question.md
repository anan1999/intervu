# 即時面談的說話者與提問判定

遠端通話使用系統回送與麥克風分軌。同室兩人可在準備頁選「共用麥克風」，分別按「錄我的聲音」與「錄面試官聲音」。看到錄音提示後，每人單獨說五秒。樣本不寫入錄音檔，特徵保留在本機記憶體，限該場使用。共用模式會自動辨識語言；短音、比對結果接近或分段判定不一致會標記待確認。重疊聲音仍可能誤判。可在最近發言區手動指定待確認片段的角色，修正會寫入本機回放。

逐字稿保留所有已定稿的可辨識片段。只有面試官的已完成提問或要求會自動進入回答流程，涵蓋中文、英文、混語與「請舉例」等題型。連續條件可合併，短停頓會等待續句，明確改口以新問題為準。漏判時可在最近一段面試官發言按「回答這段」。Realtime 與文字模型共用這個入口。開啟雲端功能時仍會傳送相應逐字稿與履歷；共用麥克風的原始音訊在本機處理。

## 可重做的測試

面談中的面試官與應徵者各有可獨立捲動的紀錄。送答失敗可以從原題重試。回放保留問題的來源段落、版本、送出狀態、已核對的引文，以及收音缺口。翻譯讓位給新發言或逾時時，原文仍可閱讀，結束後可以補譯。在實際收音場次，首句通過檢查且出現在畫面後會記錄時間，回放依該題語音終點顯示延遲。

雙軌各有辨識佇列，避免應徵者的語音讓面試官的問題排隊。可信度不足的共麥片段會留給使用者指定角色。Realtime 會依回答語言與履歷檢查完句，英文口說與中文提點分開顯示。費用保護預設開啟，會封鎖無法核實贈額硬上限的按量服務。

- 建置會驗證 WeSpeaker 模型 SHA-256 為 `9fea6516d7ad6bf0a76c7689f5a49b65d330fad6dde96c91bb4435ffbfe056a1`。
- 使用內建 Python 執行 `tests/speaker_roles.py MODEL ENROLL_A.wav ENROLL_B.wav TEST_A.wav TEST_B.wav`。使用 PCM16 WAV，註冊與測試須使用同一人講的不同句子。測項包括兩個已知聲音、換人、疊音、短音與靜音。
- `node --test tests/interview-questions.cjs tests/realtime-context.cjs tests/realtime.cjs` 檢查角色、提問、改口、串流與舊回應取消。
- `node --test tests/question-delivery.cjs tests/realtime-verified.cjs` 可離線檢查無文字的聲響、辨識積壓、重試、額度保護及首句驗證。
- Windows 建置完成並安裝中英文 SAPI 語音後，執行 `node tests/realtime-wav-benchmark.cjs .build/stage .build/wav-check --paint` 可用合成錄音、本機辨識、固定回答與前景介面重做五場延遲測試。結果位於 `.build/wav-check/result.json`。比較兩版時可將前次音檔資料夾作為第三個位置參數，沿用完全相同的輸入。
- 已在 Windows 開發環境以兩種合成聲音驗證聲音比對，並用本機 Whisper 轉錄測試片段。兩個角色各自說出問句時，只有面試官的問句觸發回答；待確認片段手動改為應徵者後，逐字稿原文與角色留在回放。另以背景 Electron 和內建音檔驗證準備頁、示例面談、存檔與回放。
- 以上未量測真人共用麥克風在不同距離、噪音、跨語言同人及聲音相近情況的準確率，也未量測雲端提示端到端延遲。

### 共用麥克風的帶噪對照測試

在 Windows x64 用內建 ResNet34 比較 `eb1c036` 與新版。四個主題各測五種環境，每組兩段單人發言、一段疊音、一段片中換人。使用兩把合成聲音，登錄與測試用不同句子。單人待確認數是需要人工標記的代理指標，並未量測真人點擊。

| 環境（各八段單人發言） | 改前待確認 | 改後待確認 |
| --- | ---: | ---: |
| 安靜 | 0 | 0 |
| 白噪音 20 dB SNR | 3 | 1 |
| 白噪音 10 dB SNR | 7 | 5 |
| 模擬風扇 15 dB SNR | 2 | 4 |
| 模擬風扇 10 dB SNR | 6 | 5 |

單人認反為 0 → 0；40 段疊音及換人被硬指派為單一角色的次數為 2 → 0。輪換句子與噪音種子後，另 20 組的單人待確認為 20 → 16，單人認反與混聲誤派兩版均為 0。兩輪使用相同的兩把合成聲音。

重現方式（PowerShell，使用內建 Python 及模型路徑）：

```powershell
git show eb1c036:audio/speaker_roles.py | Set-Content -Encoding utf8 "$env:TEMP/intervu-before.py"
& $python tests/noisy-speaker-benchmark.py $model --implementation "$env:TEMP/intervu-before.py" | Out-File -Encoding utf8 "$env:TEMP/before.json"
& $python tests/noisy-speaker-benchmark.py $model --compare "$env:TEMP/before.json"
```

第二輪在兩次 Python 命令都加上 `--held-out`。比較程式會核對所有音訊的 SHA-256、單人角色、干擾段是否維持待確認，以及安靜環境的結果。
