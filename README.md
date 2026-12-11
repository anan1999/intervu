# Intervu Desk

Windows 11 x64 用的個人雙語面試工作台。可匯入履歷與職缺、練習回答、在面談中收取系統聲音與麥克風，並保存帶時間點的中英逐字稿與摘要。所有資料由這台電腦上的桌面程式管理。

## 安裝與第一次使用

1. 從 [GitHub Releases](https://github.com/anan1999/intervu/releases) 的 **Assets** 下載該版的 `Intervu-Desk-版本-win-x64-Setup.exe`，執行後即可從開始功能表啟動。安裝檔內含 Electron、.NET、Python 及多語 Whisper Base 辨識模型。此版本未簽章，可用 PowerShell 的 `Get-FileHash` 與同頁的 `SHA256SUMS.txt` 核對。本機建置的安裝程式位於 `dist`。
2. 開啟 **Intervu Desk**。在「準備資料」按 **播放離線演練**，即可聽兩個合成聲音演練八輪，再到「面後回顧」播放任一段。免填資料、免麥克風、免帳號。可選端側 AI、嵌入式軟體、資料工程或產品管理，也可讓 Desk 按已填的職缺配對主題。
   若要直接記錄自己的面試，選 **只開逐字稿**。有可用音源即可在本機辨識及保存雙方原話。若需要依個人履歷生成追問、即時回答與翻譯，請先選文字模型，再匯入履歷和職缺。LinkedIn 公開頁讀不到時，可在同一個預覽框貼上文字或帶入 PDF，核對後選擇替換或附加至草稿。
3. 在「AI 與裝置」選擇下方任一種文字模型，按「測試模型連線」。

   | 來源 | 每台電腦的首次設定 | 使用額度 |
   | --- | --- | --- |
   | Codex · ChatGPT 訂閱 | 安裝最新的官方 Windows Codex CLI，執行 `codex login` 選 ChatGPT，並以 `codex login status` 確認。重新開啟 Desk，模型欄可留白。CLI 若不在 PATH，可將使用者環境變數 `INTERVU_CODEX_EXE` 設為官方 codex.exe 完整路徑。 | 使用該帳戶的 Codex 額度。履歷節錄及逐字稿會傳給 Codex。 |
   | 本機模型 | 啟用 Ollama，執行 `ollama pull qwen2.5:3b`，填 `http://127.0.0.1:11434/v1` 及 `qwen2.5:3b`。亦支援本機相容服務。 | 使用本機運算資源。 |
   | OpenAI API | 填個人 API 金鑰及支援 Chat Completions 串流的模型。金鑰使用 Windows 使用者憑證加密保存。 | 依個人 API 帳戶用量計費。 |

   [官方 Codex 安裝說明](https://developers.openai.com/codex/cli/) · [登入方式](https://developers.openai.com/codex/auth) · [非互動模式](https://developers.openai.com/codex/noninteractive)

4. 按「重新列出裝置」，選面試軟體**實際播放聲音的輸出端點**所對應的 loopback，以及你自己的麥克風。按「實測雙音源」，聽完英文題後照提示說中文，畫面會分別顯示兩路的辨識結果。戴耳機可以減少對方的聲音再次進入麥克風。預設對方說英文、自己說中文，兩路可各自改語言。
5. 回到「準備資料」。按「用示例音檔測模型」會使用內附的虛構履歷及三小段合成語音，實際執行辨識、翻譯與回答；音檔結束後按「結束並保存」。也可以貼入自己的資料或匯入含文字的 PDF、DOCX、UTF-8 TXT／Markdown，試「產生練習題」，然後「開始雙音源面談」。
6. 面談結束，按「結束並保存」。模型從實際定稿句段選取重點，時間點可跳回對話。可重做摘要、重新開啟歷史場次或匯出 Markdown。PDF 掃描影像請先轉成文字。請在對方同意收音與符合面試規則的場次使用。

使用系統音訊與麥克風分軌面試時，若面試官要播放客戶來電或影片，先按 **標記系統播放素材**，播放完再按 **恢復面試**。這段原話會保存在「播放素材」欄，後面的追問可以引用它。麥克風繼續記錄你的回答。

逐字稿由本機語音模型辨識。雲端文字模型會收到待譯原文、回答所需的履歷與職缺節錄，以及摘要使用的定稿文字。開啟 Realtime 還會把面試官聲音串流至 OpenAI。即時面談的原始錄音不寫入磁碟。Windows 使用者資料目錄保存 SQLite、提示紀錄與模型設定；解除安裝後可繼續存取個人資料。第二台電腦須另外選擇裝置與設定憑證。

## 網址匯入與 AI 模擬面試評分

- 在「我的履歷」或「目標職缺」貼上 LinkedIn、公司職缺頁、作品集等公開 HTTPS 網址，按「解析網址」。公開 HTML、UTF-8 文字及 PDF 可直接解析；先核對／修改預覽，再選取代或附加，解析失敗不會清除原內容。
- 網頁只讀取公開內容，不使用瀏覽器登入資訊、不執行頁面 JavaScript。LinkedIn 登入牆、驗證頁與只能由 JavaScript 載入的頁面可能無法解析；此時請貼上正文或匯入 PDF。上限為 5 MB、十萬文字元、20 秒擷取時間與 4 次重新導向；只連公開 IPv4 HTTPS 網站。
- 在「AI 模擬面試與評分」選 2／4／8／12／20 題，按「開始 AI 面試」。AI 依履歷與職缺出題，你可以打字或錄音、修正辨識稿後送出，AI 依你的定稿繼續追問。
- 在「題型」選「行為面試」，可指定起始主題或隨機抽題。每兩題一組，先用中英文題目練習講一個真實例子，再回答 AI 根據你定稿內容提出的追問。20 題會走完十個不同主題，包含意見衝突、承擔錯誤、優先順序與跨部門合作。
- 完成後，依切題度、具體程度、思考判斷、表達清晰度各評 0–25 分，合計 100 分。每項包含作答原文、評分理由和改善建議，並可跳回原回答。分數是練習回饋，不代表錄取機率，也不驗證經歷真假。
- 評分沿用「AI 與裝置」的文字模型（包括 Codex），會傳送履歷、職缺和確認的對話；錄音仍在本機辨識。分數保存於面後回顧並包含在 Markdown 匯出。評分失敗時保留草稿，可重試。

題目一致性：首題與追問皆以英文原題為依據，中文走相同翻譯檢查。常見過去／假設／未來問法若改變時態會重試一次，仍不一致則保留作答草稿並回報錯誤。這些檢查針對常見問法，不代表能自動證明任意翻譯完全等義。

逐題重答：在回放展開「逐題回饋與重答比較」，修改答案並送出。同次評估前後兩版，保留原逐字稿與每次重答，顯示四項分數與分差（可為零或負數）。比較分數可能不同於原評分。每題最多十次；失敗可重試。重大問題另行標示，思考判斷最高 10／25，總分不視為通過判定。

語音面試官：選擇中／英文面試語言，可勾選自動朗讀新題目，也可按「播放題目」「停止朗讀」。語音由本機 Windows 語音包產生，使用已顯示的同一題文字；未安裝該語言語音包時仍能閱讀文字作答。開始錄音回答、切換語言或離開面試頁會停止朗讀。這是逐題提問與錄音回答，不是持續開麥的全雙工對話。已產生的題目音檔可在回放播放。

驗證：`node --test tests/question-consistency.cjs tests/practice-review.cjs tests/interviewer-voice.cjs tests/self-practice.cjs`。真實 Codex＋Windows 語音測試須明確執行 `node tests/interview-integration.cjs <core.exe> <output-directory>`，會使用 Codex 額度並保留虛構測試紀錄。

## 即時提示與 Codex 回放核對

開場時 Desk 會固定本場履歷和職缺。在準備頁編輯的資料會用於下一場。面試官改口時，原問題與修訂都會留在回放；閱讀舊回答時，新提示會接在下面。共用麥克風遇到無法確定角色的片段，可在當場重聽並指定說話者。視窗重新載入後會接回進行中的面試。

儲存後可先閱讀或匯出逐字稿，摘要完成時再更新回放。Markdown 匯出可選擇附上即時提示、問題修訂、核對結果與履歷引文。

同一批八輪音檔的改前／改後延遲、插話改問、履歷引用與靜默檢查見 [Windows beta 8 對照實測](docs/windows-beta8-validation.md)。前兩版的錄影與追問比較見 [Windows beta 7 實測](docs/windows-beta7-validation.md)及 [Windows beta 6 實測](docs/windows-beta6-validation.md)。

1. 「AI 與裝置」預設開啟費用保護，包含升級前未設定此選項的電腦。保護開啟時可選本機服務或以 ChatGPT 登入的 Codex。Desk 無法核實供應端贈額的硬上限，因此會阻擋 OpenAI 文字 API 與 Realtime。接受按量計費的使用者可自行關閉保護、設定金鑰、啟用 Realtime 並選擇回答語言。每場最多送出 40 個 Realtime 回應請求；音訊及文字翻譯也可能計費。這個次數無法換算為帳戶金額。
2. 匯入履歷、選職缺，開始雙音源面談。Realtime 會收到面試官的系統聲道、履歷、職缺與已辨識的應試者文字。麥克風音訊供本機辨識。提示逐步顯示，回答語言與介面語言可分開選。
   左側的回答依題目順序往下累積，右側分別保留雙方逐字稿。預設自動跟題，往上捲可回看，捲回底部即可繼續自動跟讀。你說話或雙方同時說話時，目前回答會留在原位。新問題已有回答、雙方停下來後，Desk 自動顯示最新一題。面試中偵測到你停頓時會再等 1.6 秒；共用麥克風遇到待分辨的聲音也會等待。想留在某句時可按「固定本題」，讀完按「恢復自動跟題」。
3. 結束並保存後，到「面後回顧」執行 Codex 核對。核對使用已登入 ChatGPT 的官方 Codex CLI，把本場提示、逐字稿和履歷交給 Codex 比對。回放中的核對結果及原文引用可在同一台電腦再次開啟。

Cost protection defaults to on and permits a loopback text model or Codex with ChatGPT sign-in. Desk blocks metered OpenAI API calls in this mode because it cannot verify a credit-only spending limit. To opt into API billing, turn protection off in **AI and devices**, add a key and enable Realtime. A session allows up to 40 Realtime responses across reconnects. In replay you can retry a missing translation, inspect question revisions, or delete a saved live interview and its hint history.

中文回答、被插話與改口情境的逐場結果見 [Desk 即時提示實測](docs/realtime-desk.md)。

## 用自己的履歷做音檔演練

1. 在「準備資料」匯入履歷，選一個模擬職缺，或貼入自己的職缺內容。可直接修改匯入文字。
2. 按 **一鍵 AI 演練**。此按鈕使用選定的文字模型和 Windows 中英文語音包。Desk 將履歷節錄、職缺與演練對話交給所選供應商；音檔由本機生成並辨識。
3. 完成後自動開啟「演練回放」。播放英文題目、中文模擬發言及英文追問，展開回答下的「履歷原文」可查看高亮引用與前後文。演練會保留在「面後回顧」，也可匯出 Markdown。

回答中的量測數字使用匯入文字的原始值與單位。額外推算的百分比及缺少原文支持的解釋會被排除。來源位置對應 PDF 或 DOCX **抽取後的文字**。本機演練紀錄包含當時的履歷、職缺、合成音檔與逐字稿，保存在應用程式的 Windows 使用者資料目錄。

## 從原始碼建置

建置機需 Windows x64、PowerShell、.NET 10 SDK、Python 3.11 x64、7-Zip 與網路。使用者安裝建置完成的 EXE 後只需設定所選的文字模型服務。

```powershell
git clone https://github.com/anan1999/intervu.git
cd intervu
.\scripts\Build-Windows.ps1
```

建置腳本會檢查 Electron、內嵌 Python、NSIS 和 Whisper 權重的 SHA-256，依鎖定版本安裝 Python 套件，然後產生 Windows 安裝檔及 `dist/SHA256SUMS.txt`。已置入 `sample/` 的中、英文 WAV 是可公開的虛構測試語句。若要重製，在有英文與台灣中文 SAPI 語音的機器執行 `powershell.exe -File scripts/New-Sample.ps1`。

## 測試與架構

- `tests/acceptance.py` 透過實際語音引擎與本機文字模型測試辨識、雙向翻譯、履歷回答、追問、摘要、SQLite 重開。參考腳本說明及 `--help`。
- `tests/live_audio.py` 透過指定的 WASAPI 輸出與實體麥克風做裝置測試。資料為辨識命中結果與音量；需由真人或獨立可聽的聲源說出指定測試句。
- [設計與規劃](design-demos/architecture.md) 包含後續架構選項。[原始介面預覽包](intervu-preview.zip) 使用虛構資料，解壓後開啟 `business/index.html`。
- [第三方元件與授權](THIRD-PARTY.md) · [Apache 2.0](LICENSE)

## 自己作答 / Answer-first practice

在準備資料頁匯入履歷、選職缺，可選 2、4、8、12 或 20 題，預設 8 題。按「開始自己作答」。第一題和追問都可以打字，或用 Windows 預設麥克風錄音（每題最長兩分鐘）。停止錄音後可編輯辨識稿。只有按「確認回答」才會把定稿送給選定的模型。回放會標出一句原話，附上重練原因、練習方式及對應錄音。中途離開可從準備頁繼續；右上角可切換繁體中文與 English。

Install the Windows x64 setup from Releases, install the official Codex CLI and run `codex login` with your ChatGPT account. In **Preparation**, import a résumé, choose a role and select **Start answering**. Type or record each answer, edit the transcript and confirm. Your selected provider asks a follow-up based on your confirmed words. Replay highlights one original sentence, explains why to revisit it and links back to the answer. The interface language is saved on this PC.

The opening question uses résumé excerpts and role details. Follow-up and coaching requests use confirmed answers and interview questions. Recordings, unconfirmed drafts and original speech recognition text stay in your Windows user profile. Audio playback is available for answers you recorded.

## 即時字幕與模型設定 / Live captions and model settings

在「AI 與裝置」選 Codex、OpenAI API 或本機相容服務，儲存後即時面談、音檔演練與自己作答都會採用同一來源。Codex 可從這台電腦的模型清單選擇，或輸入模型 ID，並選該模型支援的思考程度。選「模型預設」會讓 CLI 決定。按「測試模型連線」可確認登入、模型與額度。初次使用預設採用 Codex。

New practice sessions default to eight questions. Choose 2, 4, 8, 12 or 20 before starting. Each follow-up quotes a sentence from your latest confirmed answer.

按「產生練習題」後，可以逐題確認哪一句原文能回答這題。確認後，面談中聽到同一題即可顯示。在準備資料頁的「準備自己的即時短答」，輸入預期問題並貼上一句完整履歷原文。同一句問題在語音停頓時被辨識出來，就會先顯示原句。可以分別輸入中、英文問法；換履歷或職缺時會切換使用範圍。這些配對保留在目前開啟的 Desk。一般提問則由所選模型根據履歷和對話回答。

After generating practice questions, approve any suggested résumé sentence that answers its question to reuse it live. In **Prepare your own opening lines**, pair an expected question with a complete sentence from your résumé. Desk can display it as the question ends. Add each language separately. These pairs are scoped to the active résumé and job for the current app session.

During live interviews, provisional captions and related résumé excerpts appear locally. Final transcripts, translations and verified answers follow. Earlier questions remain on the desk when a new question arrives. In **AI and devices**, choose your provider and model. For Codex, set the reasoning effort and use **Test model connection** to check access on this PC.

四個 Codex 模型／思考組合的同題回答，以及雙語面談的畫面耗時，可參閱[實測報告](docs/benchmark-v0.4.0.md)。
