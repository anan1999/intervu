"use strict";
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const call=window.desk.invoke;
const state={page:"prep",title:"",resume:"",job:"",devices:[],mic:-1,loop:-1,them:"en",me:"zh",active:"",rows:[],status:"準備中",busy:false,config:{provider:"local",url:"http://127.0.0.1:11434/v1",model:"qwen2.5:3b"},history:[],review:null,focus:0,rms:{},notice:""};
const clock=n=>new Date(n).toISOString().slice(11,19);
const launch=new URLSearchParams(location.search);
if(launch.get("view")==="setup"){
  state.page="setup";
  for(const key of ["mic","loop"])if(launch.has(key))state[key]=Number(launch.get(key));
}
const btn=(id,label,primary=false)=>'<button data-action="'+id+'"'+(primary?' class="cmd"':'')+'>'+label+'</button>';
const head=(title,desc)=>'<div class="mast"><div><h1>'+title+'</h1><p>'+desc+'</p></div></div>';
const pane=(title,body)=>'<section class="pane"><h2>'+title+'</h2>'+body+'</section>';
function note(text){state.notice=text;$("notice").textContent=localMessage(text);}
function status(text){state.status=text;$("status").textContent=localMessage(text);}
const roles=[
 ["端側 AI 推論效能工程師","Benchmark model and application latency; validate accuracy and deployment readiness.","區分模型與端到端延遲，設計基準測試，核對精度與部署條件。"],
 ["嵌入式軟體工程師","Integrate device runtimes, diagnose platform issues and verify deployment reliability.","整合裝置執行環境，定位平台異常，驗證部署與運作穩定性。"],
 ["資料工程師","Build data pipelines, investigate data quality and explain operational trade-offs.","建立資料管線，檢查資料品質與失敗復原，說明維運取捨。"],
 ["產品經理","Identify user needs, prioritize requirements and evaluate product outcomes.","釐清使用者需求，排序產品優先級，定義成功指標與衡量方式。"]
];
function jobPicker(){
 return '<label class="job-template" for="role">'+bi("職務範本","Role template")+' <select id="role"><option value="">'+bi("自訂職缺","Custom role")+'</option>'+roles.map(([name],i)=>'<option value="'+i+'" '+(state.role===String(i)?"selected":"")+'>'+T(name)+'</option>').join("")+'</select></label>';
}
function documentEditor(id){
 const job=id==="job",label=job?T("目標職缺"):T("我的履歷");
 const hint=job?bi("貼上職務名稱、主要工作與必備技能，或選用職務範本。","Paste a job title, responsibilities and required skills, or select a template."):bi("先貼上經歷、匯入履歷檔，或貼上公開履歷網址。","Paste your experience, import a résumé file, or enter a public résumé URL.");
 return '<section class="pane document-editor"><div class="editor-head"><h2>'+label+'</h2>'+btn("import-"+id,bi("匯入檔案","Import file"))+'</div>'+
   (job?jobPicker():"")+'<textarea id="'+id+'" maxlength="100000" placeholder="'+hint+'" aria-label="'+label+'">'+esc(state[id])+'</textarea>'+urlImportPanel(id)+'</section>';
}
function urlImportPanel(id){
 const preview=state.importDrafts?.[id];
 const open=preview||state.openPanels?.["url-"+id];
 const source=preview?.url?'<small>'+bi("來源","Source")+' · '+esc(preview.url)+'</small>':"";
 const fallback=preview?.unavailable;
 const field='url-preview-'+id;
 return '<details class="url-import" data-panel="url-'+id+'" '+(open?"open":"")+'><summary>'+bi("從 LinkedIn 或公開網址匯入","Import from LinkedIn or a public URL")+'</summary>'+
   '<div class="url-row"><input type="url" id="url-'+id+'" aria-label="'+bi("公開網址","Public URL")+'" placeholder="https://" value="'+esc(state["url-"+id]||"")+'">'+btn("url-fetch-"+id,bi("讀取","Read URL"))+'</div>'+
   (preview?'<div class="url-preview">'+(fallback?'<p role="status">'+esc(localMessage(preview.error))+'</p>':"")+source+'<label for="'+field+'">'+
     (fallback?bi("貼上你在頁面看到的文字，或從檔案帶入","Paste the text you can see, or load it from a file"):bi("核對匯入內容","Review imported text"))+'</label>'+
     '<textarea id="'+field+'" data-import-draft="'+id+'" maxlength="100000">'+esc(preview.text)+'</textarea><div class="tools">'+
     (fallback?btn("url-file-"+id,bi("從檔案帶入","Load file")):"")+btn("url-replace-"+id,bi("使用這段內容","Use this text"))+
     btn("url-append-"+id,bi("附加到草稿","Append to draft"))+btn("url-cancel-"+id,bi("取消","Cancel"))+'</div></div>':"")+'</details>';
}
function captureMode(){
 const registered=state.voiceRoles||[];
 const samples=["candidate","interviewer"].map(role=>btn("sample-"+role,(role==="candidate"?bi("錄我的聲音","Sample my voice"):bi("錄面試官聲音","Sample interviewer"))+(registered.includes(role)?" ✓":""))).join(" ");
 return pane(bi("說話者辨識","Speaker routing"),'<label>'+bi("收音方式","Audio mode")+'<select id="shared-mode"><option value="separate">'+bi("遠端通話 · 系統音訊與麥克風","Remote call · separate channels")+'</option><option value="shared" '+(state.shared&&!state.panel?"selected":"")+'>'+bi("同室兩人 · 共用麥克風","Two speakers · shared microphone")+'</option><option value="panel" '+(state.shared&&state.panel?"selected":"")+'>'+bi("同室多位面試官 · 共用麥克風","Panel interview · shared microphone")+'</option></select></label>'+(state.shared?'<p>'+bi("先用面談時的距離，獨自說五秒完整句子。可只錄自己，面談中在對方清楚的發言旁按「確認並記住面試官」。短句或重疊語音可逐段標記。","Speak alone for five seconds at your interview distance. You can sample just yourself, then choose “Confirm and remember interviewer” on a clear turn. Short or overlapping turns can be labeled individually.")+'</p>'+(state.panel?'<p>'+bi("每位面試官單獨說完後，各確認一次。最多四位，共用「面試官」欄。","Confirm each interviewer on a clear solo turn. Up to four share the Interviewer column.")+'</p>':"")+samples+btn("capture-only",bi("測試說話者辨識（只開逐字稿）","Test speaker recognition with a local transcript")):""));
}
function destination(c,shared){
 const protectedMode=c.grantOnly!==false;
 const cost=protectedMode?bi("已啟用贈額保護。Desk 無法驗證供應商的贈額硬上限，會封鎖計費 API。","Credit protection is on. Metered APIs are blocked because Desk cannot verify a provider-enforced grant cap."):bi("允許按量計費。API 使用量可能從你的付款方式扣款。","Metered use is allowed. API usage can charge your payment method.");
 const routes={codex:bi("翻譯、履歷節錄與問題交給已登入的 Codex，使用 ChatGPT 訂閱額度。","Translations, résumé excerpts and questions go to signed-in Codex under your ChatGPT plan."),local:bi("文字送到設定的相容端點","Text goes to the configured endpoint")+" "+(c.url||""),openai:bi("文字、題目及履歷節錄送到 OpenAI API。","Text, questions and résumé excerpts go to the OpenAI API.")};
 const live=c.realtime?(shared?bi("Realtime 使用分辨說話者後的文字、履歷與職缺。","Realtime receives attributed text, your résumé and the job description."):bi("Realtime 使用面試官音訊、定稿對話、履歷與職缺。","Realtime receives interviewer audio, finalized dialogue, your résumé and the job description.")):"";
 return '<section class="pane destination"><h2>'+bi("本場資料與費用","Session data and billing")+'</h2><p>'+esc(cost)+'</p><p>'+esc(routes[c.provider]||"")+' '+esc(live)+'</p></section>';
}
function prep(){
 const options='<details class="prep-more" data-panel="advanced" '+(state.openPanels?.advanced?"open":"")+'><summary>'+bi("AI 演練與進階工具","AI practice and more tools")+'</summary>'+
   practiceEntry()+quickCardEditor()+pane(T("音檔演練"),btn("rehearse",bi("一鍵 AI 演練","Run AI walkthrough"))+
   btn("fixture",T("用示例音檔測模型"))+btn("preview",T("免模型示範")))+'</details>';
 return '<div class="prep-workspace">'+head(T("面談準備"),bi("手邊沒有麥克風？先聽一場離線示範。想練自己的職缺，再填入職缺和履歷。","No microphone handy? Try an offline demo. Add a job and résumé when you want to practice for your own interview."))+
    offlineEntry()+'<div class="capture-entry">'+btn("capture-only",bi("只開逐字稿","Start transcript only"))+'<span>'+bi("本機收音辨識，免填履歷、免模型設定。","Local transcription using your audio devices. No résumé or provider setup required.")+'</span></div>'+
    '<div class="prepgrid">'+documentEditor("job")+documentEditor("resume")+'</div>'+
    '<label class="session-name">'+T("面談名稱")+' <input id="title" placeholder="'+T("職缺或公司名稱")+'" value="'+esc(state.title)+'"></label>'+
    captureMode()+destination(state.config,state.shared)+'<div class="tools session-actions">'+
    btn("begin",state.shared?bi("開始共用麥克風面談","Start shared-mic interview"):bi("開始 AI 輔助面談","Start assisted interview"),true)+
    btn("prepare",T("產生練習題"))+btn("profile",T("載入範例資料"))+'</div>'+practiceSuggestions()+options+'</div>';
}
function realtimeSettings(c){
 const language=c.realtimeLang==="en"?"en":"zh";
 return pane(bi("Realtime 即時提示","Realtime live cues"),
   '<label class="rt-check"><input type="checkbox" id="realtime" '+(c.realtime?'checked':'')+'>'+bi("啟用即時提示","Enable live cues")+'</label>'+
   '<p class="muted">'+bi("啟用後，Desk 會將面試官聲道、履歷、職缺與已定稿的對話內容傳到 OpenAI Realtime API，費用計入該 API 專案。","When enabled, Desk sends the interviewer audio, résumé, role and finalized conversation context to the OpenAI Realtime API. Usage is billed to that API project.")+'</p>'+
   '<label>'+bi("提示語言","Cue language")+'<select id="realtime-lang"><option value="zh" '+(language==="zh"?'selected':'')+'>'+bi("繁體中文","Traditional Chinese")+'</option><option value="en" '+(language==="en"?'selected':'')+'>English</option></select></label>'+
   '<label>'+bi("Realtime 專用 API 金鑰","Realtime API key")+'<input type="password" id="realtime-key" autocomplete="off" placeholder="'+(c.hasRealtimeKey?bi("可沿用現有金鑰","An existing key is available"):T("輸入 API 金鑰"))+'"></label>'+
   (c.hasRealtimeKey?'<label class="rt-check"><input type="checkbox" id="forget-realtime-key">'+bi("清除此機保存的 Realtime 金鑰","Remove the stored Realtime key")+'</label>':'')+
   btn("rt-save",T("儲存")));
}
function rtStatus(value){
 return ({listening:bi("正在聆聽","Listening"),streaming:bi("產生提示中","Writing cue"),done:bi("提示已完成","Cue ready"),error:bi("即時提示已中斷","Live cues interrupted")})[value]||"";
}
const cueSizes=["small","normal","large"];
function cueSize(){
 const pref=localStorage.getItem("desk-cue-size");
 return cueSizes.includes(pref)?pref:"normal";
}
function completeCue(e){
 if(!e||!["streaming","done"].includes(e.status))return "";
 const text=e.text.trim();
 if(e.status==="done")return text;
 const ending=[...text.matchAll(/[。！？]|[.!?](?=\s|$)/g)].at(-1);
 return ending&&/[\p{L}\p{N}]/u.test(text.slice(0,ending.index))?text.slice(0,ending.index+1):"";
}
function realtimePanel(){
 return '<section class="pane answer rt-live" data-locale="'+deskLocale()+'"><div class="rt-toolbar"><h2>'+(state.offlineRun?bi("演練回答範例","Sample practice answer"):state.config.realtime?bi("Realtime 即時提示","Realtime live cues"):T("根據履歷的回答建議"))+'</h2><label>'+bi("字級","Text size")+
   ' <select id="cue-size">'+cueSizes.map((key,i)=>'<option value="'+key+'">'+[bi("小","Small"),bi("標準","Standard"),bi("大","Large")][i]+'</option>').join("")+'</select></label></div>'+
   '<div class="answer-feed" id="answer-feed" tabindex="0" aria-label="'+bi("回答紀錄","Answer history")+'"><div class="feed-earlier"></div><div class="rt-primary"><div class="cue-context"><h3 id="reading-label"></h3><span id="reading-question"></span></div><p class="suggest" id="reading-cue" tabindex="-1"></p><small id="realtime-status"></small><div id="chinese-direction" hidden><span>'+bi("提點","Guide")+'</span><p lang="zh-Hant-TW"></p></div>'+
   '<details id="reading-sources" class="source" hidden><summary>'+bi("履歷原句","Résumé evidence")+'</summary><div></div></details></div>'+
   '<div class="rt-next" hidden><h3 id="followup-label"></h3><p id="feed-next-question" class="feed-prompt"></p><p class="rt-latest-slot"><span id="realtime-cue"></span></p><p id="feed-next-guide" class="feed-guide"></p></div><div class="feed-later"></div></div>'+
   '<div class="cue-controls"><button type="button" id="feed-latest">'+bi("回到最新","Back to latest")+'</button><button type="button" id="hold-reading"></button><button type="button" id="previous-cue">'+bi("上一則","Previous")+'</button><button type="button" id="take-cue"></button></div><span class="rt-reader" role="status" aria-atomic="true"></span></section>';
}
// Activity timestamps are measured here; audio device and model clocks differ.
let readingTimer=null,quietUntil=0,shownRevision=null,shownSince=0;
function resetReadingFollow(){
 clearTimeout(readingTimer);readingTimer=null;quietUntil=0;shownRevision=null;shownSince=0;
 state.readingPaused=false;state.feedBrowsing=false;state.feedTop=0;
}
function followQuestion(){
 const held=state.readingCue,cue=state.realtimeCue,now=performance.now();
 if(held&&held.revision!==shownRevision){shownRevision=held.revision;shownSince=now;}
 const text=completeCue(cue);
 const turn=state.rows.findLast(t=>t.id===cue?.turn);
 // An unconfirmed caption can remain on screen while ASR finalizes a later
 // turn. Hold through speech, then promote the latest committed answer.
 const newerQuestion=turn&&turn.liveQuestion?.revision>cue.questionRevision;
 if(!held||!text||!state.active||cue.meeting!==state.active||state.readingPaused||state.feedBrowsing||state.offlinePaused||
    Object.values(state.speaking||{}).some(Boolean)||newerQuestion||cue.revision<held.revision||
    (cue.turn!=null&&cue.turn<state.latestQuestionTurn)||(cue.revision===held.revision&&held.text===text)){
   clearTimeout(readingTimer);readingTimer=null;return;
 }
 // Guided audio has an exact question-end boundary. Live capture needs a quiet
 // interval after speech, including unattributed speech on a shared microphone.
 const wait=state.offlineRun?0:Math.max(quietUntil,shownSince+2200)-now;
 if(wait>0){
   if(readingTimer===null){
     const meeting=state.active;
     readingTimer=setTimeout(()=>{readingTimer=null;if(state.active===meeting)syncRealtimePanel();},Math.ceil(wait));
   }
   return;
 }
 clearTimeout(readingTimer);readingTimer=null;
 state.readingCue={...cue,text,locked:true};shownRevision=cue.revision;shownSince=now;
}
function pendingReadings(){
 const held=state.readingCue;
 if(!held)return [];
 const entries=[...(state.cueHistory||[])];
 const latest=state.realtimeCue,ready=completeCue(latest);
 if(ready&&!entries.some(c=>c.revision===latest.revision))entries.push({...latest,text:ready});
 const pending=entries.filter(c=>c.revision>held.revision||(c.revision===held.revision&&c.text!==held.text));
 // An unread correction supersedes the earlier suggestion for that question.
 const newest=new Map();
 for(const cue of pending)if(cue.questionId!=null)newest.set(cue.questionId,cue.revision);
 return pending.filter(c=>c.questionId==null||newest.get(c.questionId)===c.revision);
}
function syncFeedRows(container,cues){
 const existing=new Map(Array.from(container.children,el=>[el.dataset.rev,el]));
 for(const [i,cue] of cues.entries()){
   const key=String(cue.revision);
   let el=existing.get(key);
   if(el)existing.delete(key);
   else{
     el=document.createElement("article");el.className="feed-entry";el.dataset.rev=key;
     el.innerHTML='<p class="feed-prompt"></p><p class="feed-body"></p><p class="feed-guide"></p>';
   }
   if(container.children[i]!==el)container.insertBefore(el,container.children[i]||null);
   if(el.renderedCue===cue)continue;
   el.renderedCue=cue;
   // Preserve text selections when other questions arrive.
   const fields=[cue.prompt||"",cue.text,cue.directionZh||""];
   fields.forEach((value,i)=>{const field=el.children[i];if(field.textContent!==value)field.textContent=value;field.hidden=!value;});
   el.children[1].lang=cue.lang==="zh"?"zh-Hant-TW":cue.lang==="en"?"en":"";
 }
 for(const el of existing.values())el.remove();
}
function bindFeed(feed){
 if(feed.dataset.bound)return;
 feed.dataset.bound="1";
 feed.onscroll=()=>{
   if(feed.scrollTop===Number(feed.dataset.autoTop))return;
   state.feedTop=feed.scrollTop;
   state.feedBrowsing=feed.scrollHeight-feed.clientHeight-feed.scrollTop>8;
   feed.dataset.autoTop=String(feed.scrollTop);
   syncRealtimePanel();
 };
}
function syncRealtimePanel(){
 const current=$("realtime-cue");if(!current)return;
 const feed=$("answer-feed"),firstMount=!feed.dataset.bound;
 if(!firstMount&&Math.abs(feed.scrollTop-Number(feed.dataset.autoTop))>1)
   state.feedBrowsing=feed.scrollHeight-feed.clientHeight-feed.scrollTop>8;
 bindFeed(feed);
 followQuestion();
 const live=state.realtimeCue||{revision:0,status:"listening",text:""},held=state.readingCue;
 const waiting=pendingReadings(),nextCue=waiting[0];
 const cue=nextCue||held||live;
 const reading=$("reading-cue"),panel=reading.closest(".rt-live");
 // The reading text node is independent of the incoming stream and the queue.
 const shown=held?.text||"";
 if(reading.textContent!==shown)reading.textContent=shown;
 const preview=nextCue?.text||"";
 if(current.textContent!==preview)current.textContent=preview;
 panel.dataset.hasAnswer=String(!!shown);panel.dataset.running=String(!!state.active);
 syncFeedRows(feed.querySelector(".feed-earlier"),(state.cueHistory||[]).filter(c=>held&&c.revision<held.revision));
 syncFeedRows(feed.querySelector(".feed-later"),waiting.slice(1));
 $("feed-next-question").textContent=nextCue?.prompt||"";
 $("feed-next-guide").textContent=nextCue?.directionZh||"";
 reading.dataset.revision=String(held?.revision??0);current.dataset.revision=String(cue.revision);
 const lang=c=>c?.lang==="zh"?"zh-Hant-TW":c?.lang==="en"||state.offlineRun||!state.config.realtime||state.config.realtimeLang==="en"?"en":"zh-Hant-TW";
 reading.lang=lang(held);current.lang=lang(nextCue);
 const talking=!!(state.speaking?.candidate||state.speaking?.unknown);
 $("reading-label").textContent=state.feedBrowsing?bi("回看中","Reading history"):state.readingPaused?bi("已固定本題","Pinned"):talking?bi("發言中 · 保留本題","Speaking · holding"):bi("自動跟題","Auto-follow");
 const back=$("feed-latest");back.hidden=!state.feedBrowsing;
 const hold=$("hold-reading");
 hold.hidden=!held;hold.textContent=state.readingPaused?bi("恢復自動跟題","Resume auto-follow"):bi("固定本題","Pin this answer");
 hold.setAttribute("aria-pressed",String(!!state.readingPaused));
 const question=$("reading-question"),prompt=held?.prompt||"";
 if(question.textContent!==prompt){question.textContent=prompt;question.title=prompt;}
 const same=held&&nextCue&&(nextCue.revision===held.revision||(held.questionId!=null&&nextCue.questionId===held.questionId));
 $("followup-label").textContent=(same?bi("本題更新","Updated answer"):bi("待看回答","Up next"))+" · "+waiting.length;
 panel.querySelector(".rt-next").hidden=!nextCue;
 $("realtime-status").hidden=!!held;
 $("realtime-status").textContent=state.active?rtStatus(live.status):bi("等待開始","Ready to start");
 $("take-cue").hidden=!nextCue||!state.readingPaused;
 $("take-cue").textContent=same?bi("看本題更新","Read update"):bi("看下一則","Read next");
 const direction=$("chinese-direction"),directionText=held?.directionZh||"";
 direction.hidden=!directionText;
 if(direction.querySelector("p").textContent!==directionText)direction.querySelector("p").textContent=directionText;
 const evidence=$("reading-sources"),cited=(held||cue).sources||[];
 const quotes=cited.filter(s=>s.quote&&(state.sessionProfile?.resume??state.resume).slice(s.start,s.start+s.length)===s.quote).map(s=>s.quote);
 const citationBody=evidence.querySelector("div"),quoteText=quotes.join("\n\n");
 if(citationBody.textContent!==quoteText)citationBody.textContent=quoteText;
 evidence.hidden=!quotes.length;
 $("previous-cue").hidden=!(state.cueHistory||[]).some(c=>c.revision<(held?.revision??cue.revision));
 $("cue-size").value=cueSize();
 if(firstMount&&state.feedBrowsing)feed.scrollTop=state.feedTop||0;
 if(!state.feedBrowsing&&!state.readingPaused&&!waiting.length&&!Object.values(state.speaking||{}).some(Boolean)){
   const selected=feed.querySelector(".rt-primary");
   feed.scrollTop=Math.min(feed.scrollHeight-feed.clientHeight,selected.offsetTop);
 }
 feed.dataset.autoTop=String(feed.scrollTop);
 state.feedTop=feed.scrollTop;
 const announcement=waiting.length?bi("有待看回答","Answer waiting"):"";
 const reader=panel.querySelector(":scope > .rt-reader");
 if(reader.textContent!==announcement)reader.textContent=announcement;
 trackPaint(reading,held,"primary");
 trackPaint(current,nextCue,"next");
 for(const group of feed.querySelectorAll(".feed-earlier,.feed-later")){
   const slot=group.classList.contains("feed-earlier")?"history":"queued";
   for(const entry of group.children)trackPaint(entry.children[1],entry.renderedCue,slot);
 }
}
// Verify the first full sentence after two frames. A queued answer can already
// be readable while the candidate is holding or speaking from another answer.
const seenPaints=new Set();
let paintMeeting=null;
function trackPaint(el,cue,slot){
 if(!cue||!el.textContent||!completeCue(cue))return;
 if(paintMeeting!==state.active){paintMeeting=state.active;seenPaints.clear();}
 const text=el.textContent,ending=/[。！？]|[.!?](?=\s|$)/u.exec(text);
 const length=ending?ending.index+ending[0].length:text.length;
 const key=cue.revision+"\x00"+text.slice(0,length);
 if(seenPaints.has(key)||el.paintPending===key)return;
 el.paintPending=key;
 requestAnimationFrame(()=>requestAnimationFrame(()=>{
   if(el.paintPending!==key)return;
   el.paintPending=null;
   if(seenPaints.has(key)||cue.meeting!==state.active||state.windowHidden||document.hidden||
      !el.isConnected||!el.checkVisibility()||!el.firstChild||el.textContent!==text)return;
   const feed=el.closest(".answer-feed");if(!feed)return;
   const viewport=feed.getBoundingClientRect(),range=document.createRange();
   range.setStart(el.firstChild,0);range.setEnd(el.firstChild,length);
   const lines=Array.from(range.getClientRects()).filter(r=>r.width>0&&r.height>0);
   const readable=r=>{
     if(r.left<Math.max(0,viewport.left)-0.5||r.top<Math.max(0,viewport.top)-0.5||
        r.right>Math.min(innerWidth,viewport.right)+0.5||r.bottom>Math.min(innerHeight,viewport.bottom)+0.5)return false;
     const y=(r.top+r.bottom)/2,pad=Math.min(1,r.width/2);
     return [r.left+pad,(r.left+r.right)/2,r.right-pad].every(x=>el.contains(document.elementFromPoint(x,y)));
   };
   if(!lines.length||!lines.every(readable))return;
   seenPaints.add(key);
   const at=performance.now(),current=$("realtime-cue");
   current.dataset.visibleRevision=String(cue.revision);current.dataset.visibleAt=String(at);
   if(Number.isSafeInteger(cue.questionId)&&Number.isSafeInteger(cue.questionRevision)){
     call("cueVisible",{meeting:cue.meeting,questionId:cue.questionId,revision:cue.questionRevision,attempt:cue.attempt??1}).catch(()=>{});
   }
   el.dispatchEvent(new CustomEvent("desk-cue-visible",{bubbles:true,detail:{
     meeting:cue.meeting,turn:cue.turn,questionId:cue.questionId,questionRevision:cue.questionRevision,
     sourceTurns:cue.sourceTurns,revision:cue.revision,slot,receivedAt:cue.receivedAt,at
   }}));
 }));
}
let visibleCheckFrame=0;
function checkScrolledCue(){
 if(visibleCheckFrame||state.page!=="live"||document.hidden)return;
 visibleCheckFrame=requestAnimationFrame(()=>{visibleCheckFrame=0;syncRealtimePanel();});
}
document.addEventListener("visibilitychange",checkScrolledCue);
window.addEventListener("scroll",checkScrolledCue,{passive:true});
window.addEventListener("resize",checkScrolledCue);
function updateRealtimeCue(e){
 if((e.meeting!==state.active&&!state.awaitingRealtimeStart)||!Number.isSafeInteger(e.revision))return;
 const old=state.realtimeCue;
 const row=Number.isSafeInteger(e.turn)?state.rows?.find(t=>t.id===e.turn):null;
 if(row)e={...e,prompt:row.liveQuestion?.text||row.text};
 if(e.status==="done"&&e.text&&Number.isSafeInteger(e.turn)){
   if(row)row.savedCue=e;
 }
 // A retry can be dispatched after a newer question. Its answer belongs to the
 // older transcript row and must never replace the current reading or next slot.
 if(e.turn<state.latestQuestionTurn){
   if(state.page==="live"&&e.status==="done")render();
   return;
 }
 if(Number.isSafeInteger(e.turn))state.latestQuestionTurn=Math.max(state.latestQuestionTurn||0,e.turn);
 if(old?.meeting===e.meeting&&(e.revision<old.revision||(old.status==="done"&&old.revision===e.revision&&e.status==="streaming")))return;
 if(old&&e.revision>old.revision&&completeCue(old)&&!state.cueHistory?.some(c=>c.revision===old.revision)){
   state.cueHistory??=[];state.cueHistory.push({...old,text:completeCue(old)});
 }
 state.realtimeCue=e;
 if(e.status==="done"&&e.text){state.cueHistory??=[];state.cueHistory=state.cueHistory.filter(c=>c.revision!==e.revision);state.cueHistory.push({...e});}
 if(!state.readingCue&&old?.text&&["streaming","done"].includes(old.status)&&e.revision>old.revision)
   state.readingCue={...old,locked:true};
 const usable=completeCue(e);
 if(usable&&!state.readingCue)
   state.readingCue={...e,text:usable,locked:true};
 if(e.status==="done"&&state.readingCue?.revision===e.revision&&state.readingCue.text===e.text)
   state.readingCue={...e,locked:true};
 if(e.status==="error"&&e.text)note(e.text);
 syncRealtimePanel();
}
function realtimeReview(doc){
 if(!doc?.cues?.length)return "";
 const rows=doc.cues.map(cue=>{
   const item=doc.audit?.items.find(i=>i.revision===cue.revision);
   const verdict={supported:bi("履歷支持","Supported"),uncertain:bi("待確認","Uncertain"),revise:bi("需要修正","Needs revision")};
 const candidates=[...(cue.sources||[]),...(item?.sources||[])];
 const citations=candidates.filter((s,i)=>s.quote&&doc.meeting.resume.slice(s.start,s.start+s.length)===s.quote&&candidates.findIndex(other=>other.start===s.start&&other.quote===s.quote)===i)
     .map(s=>'<details class="source"><summary>'+bi("履歷原句","Résumé source")+'</summary><blockquote>'+esc(s.quote)+'</blockquote></details>').join("");
   const q=doc.questions?.find(q=>q.questionId===cue.questionId&&q.revision===cue.questionRevision);
   const segments=q?.sourceTurns||cue.sourceTurns||[];
   const sources=segments.map(id=>doc.turns.find(t=>t.id===id)).filter(Boolean).map(t=>'<button class="timestamp" data-jump="'+t.id+'">'+clock(t.ms)+'</button>').join(" ");
   const question=q?'<p class="cue-question">'+bi("對應問題","Question")+' · '+esc(q.text)+' '+sources+'</p>':segments.length?sources:'<small>'+bi("舊版紀錄 · 時間推定","Legacy cue · approximate time")+'</small>';
   const interrupted=cue.status==="interrupted"?" · "+bi("中斷時已顯示的片段","Partial cue at interruption"):"";
   return '<article class="history-line"><small>'+clock(cue.ms)+interrupted+'</small>'+question+(cue.directionZh?'<p lang="zh-Hant-TW">'+esc(cue.directionZh)+'</p>':'')+'<p lang="'+(cue.lang==="en"?"en":"zh-Hant-TW")+'">'+esc(cue.text)+'</p>'+
     citations+(item?'<strong>'+esc(verdict[item.verdict])+'</strong><p>'+esc(item.note)+'</p>'+(item.citationWarning?'<p>'+bi("引用或數字無法逐項對回履歷，請人工核對。","The cited text or numbers could not be verified. Check the résumé.")+'</p>':''):'')+'</article>';
 }).join("");
 if(doc.meeting.kind==="offline")return pane(bi("演練提示回放","Practice cue replay"),rows);
 return pane(bi("即時提示回放","Live cue replay"),
   '<p class="muted">'+bi("核對時會透過已登入的 Codex 傳送履歷、當時的提示與附近逐字稿，使用 ChatGPT 訂閱額度。","Review sends your résumé, saved cues and nearby transcript to your signed-in Codex CLI using your ChatGPT plan.")+'</p>'+
   btn("rt-audit",doc.audit?bi("重新用 Codex 核對","Review again with Codex"):bi("用 Codex 核對提示","Review cues with Codex"))+rows);
}
function live(){
 const them=state.rows.findLast(t=>t.role==="interviewer");
 const q=state.rows.findLast(t=>t.role==="interviewer"&&(t.question||t.answer));
 const shared=state.shared&&!state.demo;
 const meters=(shared?["candidate"]:["interviewer","candidate"]).map(k=>'<label class="meterrow">'+(k==="candidate"?T("麥克風"):T("系統音訊"))+' <meter id="'+k+'" min="0" max=".12" value="'+(state.rms[k]||0)+'"></meter></label>').join("");
 const title=shared?bi("共用麥克風","Shared mic"):T("雙音軌輸入");
 const usage=state.usage?'<span>'+bi("本場請求","Requests")+' '+esc(state.usage.requests)+' · '+esc(state.usage.tokens)+' tokens</span>':"";
 const audio='<div class="capture-bar"><strong>'+title+'</strong>'+meters+usage+'<span id="overlap-note" '+(state.speaking?.interviewer&&state.speaking?.candidate?'':'hidden')+'>'+bi("雙方同時發言","Overlapping speech")+'</span></div>';
 const context=liveCue(them,state.sessionProfile?.resume??state.resume)+quickPanel(q);
 const contextPanel=context?'<section class="pane question">'+context+'</section>':"";
 const evidence='<section class="pane answer" '+(state.config.realtime||!q?.evidence?'hidden':'')+'><details><summary>'+T("本題提供給模型的履歷段落")+'</summary><p id="draft">'+esc(q?.evidence||"")+'</p></details></section>';
 const offline=state.offlineRun;
 const reference=state.active&&!offline&&!shared&&!state.demo?btn("playback-mode",state.reference?bi("播放素材中 · 恢復面試","Playing reference · resume interview"):bi("標記系統播放素材","Mark reference playback")):"";
 const controls=reference+(offline?btn("offline-pause",state.offlinePaused?bi("繼續","Resume"):bi("暫停","Pause")):"")+(state.active?btn("stop",T("結束並保存")):btn("prep",T("回到準備資料")));
 const mode=offline?esc(state.offlineTitle)+" · "+bi("第 "+state.offlineRound+" / 8 題","Question "+state.offlineRound+" of 8"):state.transcriptOnly?bi("僅本機逐字稿","Local transcript only"):state.active?T("雙向辨識與翻譯"):T("尚未開始收音");
 const pending=state.partial?'<p id="live-caption" class="partial-caption">'+esc(state.partial.text)+'</p>':"";
 return '<div class="live-heading">'+head(T("面談工作台"),mode)+'<div class="tools">'+controls+'</div></div>'+(offline?"":audio)+
   '<div class="workbench'+(state.transcriptOnly?' transcript-only':'')+'">'+(state.transcriptOnly?pending:'<div class="reading-stack">'+realtimePanel()+'</div>')+'<div class="transcript-stack">'+priorTurns()+(state.transcriptOnly?"":contextPanel+evidence)+'</div>'+'</div>';
}
const langs=(id,v)=>'<label>'+({them:T("面試官說"),me:T("我說")}[id])+'<select id="'+id+'">'+[["en",T("英文")],["zh",T("中文")],["auto",T("自動辨識")]].map(([k,n])=>'<option value="'+k+'" '+(k===v?"selected":"")+'>'+n+'</option>').join("")+'</select></label>';
function effortOptions(model,chosen){
 const levels=state.config.catalog?.find(m=>m.id===model)?.levels||["low","medium","high","xhigh","max","ultra"];
 return ["",...levels].map(v=>'<option value="'+esc(v)+'" '+(v===chosen?"selected":"")+'>'+esc(v||bi("模型預設","Model default"))+'</option>').join("");
}
function setup(){
 const c=state.setupDraft||state.config;
 const device=(loop)=>{const key=loop?"loop":"mic";return '<label>'+(loop?T("系統播放回送"):T("我的麥克風"))+'<select id="'+key+("\"><option value=\"-1\">"+T("Windows 預設裝置")+"</option>")+state.devices.filter(d=>d.loop===loop).map(d=>'<option value="'+d.index+'" '+(d.index===Number(state[key])?"selected":"")+'>'+esc(d.name)+'</option>').join("")+'</select></label>';};
 const sources=[["local",T("Ollama 或本機相容服務")],["codex",T("Codex · ChatGPT 訂閱")],["openai","OpenAI API"]];
 const picker=("<label>"+T("來源")+"<select id=\"provider\">")+sources.map(([k,n])=>'<option value="'+k+'" '+(c.provider===k?"selected":"")+'>'+n+'</option>').join("")+'</select></label>';
 const local=("<label>"+T("本機服務位址")+"<input id=\"url\" value=\"")+esc(c.url)+'"></label>';
 const catalog=c.catalog||[];
 const modelList=c.provider==="codex"?'<datalist id="model-options">'+catalog.map(m=>'<option value="'+esc(m.id)+'"></option>').join("")+'</datalist>':"";
 const model=("<label>"+T("模型名稱")+"<input id=\"model\" list=\"model-options\" placeholder=\"")+(c.provider==="codex"?T("留白使用 Codex 預設模型"):T("輸入已啟用的模型名稱"))+'" value="'+esc(c.model)+'"></label>';
 const key=("<label>"+T("OpenAI API 金鑰")+"<input id=\"key\" type=\"password\" autocomplete=\"off\" placeholder=\"")+(c.hasKey?T("已保存在此機，留白沿用"):T("輸入 API 金鑰"))+'"></label>';
 const guidance={local:T("使用這台電腦的文字模型服務。"),codex:T("由這台電腦上的官方 Codex CLI 使用 ChatGPT 登入。第一次使用請執行 codex login。待譯原文、履歷節錄、面談問題與摘要內容會送到 Codex，使用訂閱額度。"),openai:T("原文、相關履歷節錄、面談問題與摘要內容會送到 OpenAI。費用計入你的 API 帳戶。")};
 const effort=c.provider==="codex"?'<label>'+bi("思考程度","Reasoning effort")+'<select id="effort">'+effortOptions(c.model,c.effort??"low")+'</select></label>':"";
 const policy='<label class="rt-check"><input type="checkbox" id="grant-only" '+(c.grantOnly!==false?'checked':'')+'>'+bi("只用贈額或既有訂閱","Protect against metered API charges")+'</label><p class="muted">'+bi("保護開啟時僅允許本機端點及 Codex 訂閱。關閉即允許所選 API 按量計費。","While protected, only loopback services and the Codex subscription are available. Turning this off allows metered API charges.")+'</p>';
 const fields=policy+picker+(c.provider==="local"?local:"")+model+modelList+effort+(c.provider==="openai"?key:"")+'<p class="muted">'+guidance[c.provider]+'</p><div class="flex">'+btn("save",T("儲存"))+btn("check",T("測試模型連線"),true)+'</div>';
 return head(T("AI 與裝置"),bi("設定即時提示、翻譯及回放使用的服務。","Configure live cues, translation and replay services."))+'<div class="settings">'+pane(T("文字模型"),fields)+realtimeSettings(c)+
 pane(T("雙音源"),device(true)+device(false)+langs("them",state.them)+langs("me",state.me)+'<div class="flex">'+btn("devices",T("重新列出裝置"))+btn("probe",T("實測雙音源"),"cmd")+("</div><p class=\"muted\">"+T("實測會播放英文問題，再提示你說中文。無需文字模型。只保存命中結果。")+"</p>"))+'</div>';
}
function questionReview(doc){
 if(!doc.questions?.length&&!doc.gaps?.length)return "";
 const questions=(doc.questions||[]).map(q=>{
   const latency=Number.isFinite(q.firstVisibleMs)&&q.firstVisibleMs>=q.end
     ?" · "+bi("首句顯示","First visible sentence")+" "+((q.firstVisibleMs-q.end)/1000).toFixed(2)+" s":"";
   const links=(q.sourceTurns||[]).map(id=>doc.turns.find(t=>t.id===id)).filter(Boolean)
     .map(t=>'<button class="timestamp" data-jump="'+t.id+'">'+clock(t.ms)+'</button>').join(" ");
   return '<li><strong>'+esc(q.text)+'</strong><small> '+bi("版本","Version")+' '+esc(q.revision)+' · '+esc(statusLabel(q.status))+latency+'</small><div>'+links+'</div></li>';
 }).join("");
 const gaps=(doc.gaps||[]).map(g=>'<li>'+clock(g.ms)+' – '+clock(g.end)+' · '+roleName(g.role)+' · '+esc(g.reason==="device_disconnect"?bi("音訊裝置已斷線","Audio device disconnected"):localMessage(g.reason))+'</li>').join("");
 return (questions?pane(bi("提問與修訂","Questions and revisions"),'<ol class="question-list">'+questions+'</ol>'):"")+
   (gaps?pane(bi("收音缺口","Capture gaps"),'<ul>'+gaps+'</ul>'):"");
}
const summaries=new Map();
function makeSummary(id){
 if(summaries.has(id))return;
 const task=call("summary",{id}).then(async()=>{
   const updated=await call("get",{id});
   if(state.review?.meeting.id===id)state.review=updated;
 }).catch(error=>{
   if(state.review?.meeting.id===id&&state.page==="review")note(error.message);
 }).finally(()=>{
   summaries.delete(id);
   if(state.page==="review"&&state.review?.meeting.id===id)render();
 });
 summaries.set(id,task);
}
const exportFields=[["hints","即時提示","Live cues"],["revisions","題目修訂","Question revisions"],["audit","核對結果","Audit"],["sources","履歷引文","Résumé citations"]];
function exportControls(r){
 const id=r.meeting.id;
 if(state.exportId!==id){state.exportId=id;state.exportSections=Object.fromEntries(exportFields.map(([key])=>[key,true]));}
 const opts=exportFields.map(([key,zh,en])=>'<label><input type="checkbox" data-export-field="'+key+'" '+(state.exportSections[key]?'checked':'')+'>'+bi(zh,en)+'</label>').join(" ");
 return (r.meeting.kind||r.meeting.mode==="transcript"?"":'<details><summary>'+bi("匯出內容","Export options")+'</summary><div class="voice-controls">'+opts+'</div></details>')+btn("export",T("匯出 Markdown"));
}
function review(){
 const r=state.review;
 const mock=r?.meeting.kind==="practice",self=r?.meeting.kind==="self",offline=r?.meeting.kind==="offline",transcript=r?.meeting.mode==="transcript";
 const summary=esc(r?.meeting.summary||T("尚未產生摘要")).replace(/\[(\d{2}:\d{2}:\d{2})\]/g,(label,stamp)=>{
   const turn=r?.turns.find(t=>clock(t.ms)===stamp);
   return turn?'<button class="timestamp" data-jump="'+turn.id+'">'+stamp+'</button>':label;
 });
 const lines=r?.turns.map(t=>'<article class="history-line" id="turn-'+t.id+'" tabindex="-1"><small class="timestamp">'+clock(t.ms)+'</small>　'+(t.role==="reference"?roleName(t.role):t.role==="unknown"?bi("說話者待確認","Unassigned speaker"):t.role==="candidate"?((mock||offline)?T("模擬應試者"):T("我")):((mock||self)&&t.id>1?T("面試官追問"):T("面試官")))+
   (t.clip?("<audio controls preload=\"metadata\" aria-label=\""+T("播放錄音")+"\" src=\"")+esc(t.clip)+'"></audio>':'')+
   '<p>'+highlightAnswer(t,r.meeting.coach)+'</p><p>'+esc(t.translation)+'</p>'+(!mock&&!self&&!offline&&!transcript&&!t.translation?'<small>'+esc(statusLabel(t.translationStatus||"unknown"))+'</small> '+btn("retry-translation-"+t.id,bi("補譯這段","Translate this turn")):'')+(self&&t.file?'<details><summary>'+bi('錄音辨識原文','Original transcript')+'</summary>'+esc(t.raw)+'</details>':'')+(mock&&t.script?("<details><summary>"+T("合成音檔原稿")+"</summary>")+esc(t.script)+'</details>':'')+(!transcript&&t.answer?'<details '+(mock?'open':'')+("><summary>"+T("回答建議")+"</summary><p>")+esc(t.answer)+'</p>'+citations(t,r.meeting.resume)+'</details>':'')+'</article>').join("");
 return head((self||mock||offline)?T("演練回放"):T("面後回顧"),T("逐字稿保存在此 Windows 使用者的本機資料夾。"))+'<div class="grid deskgrid"><div class="stack">'+(r?(self?coachPanel(r):'')+pane(esc(r.meeting.title),'<div class="saved-summary">'+(self?r.turns.filter(t=>t.role==="interviewer").map(t=>'<p><button class="timestamp" data-jump="'+t.id+'">'+clock(t.ms)+'</button> '+esc(deskLocale()==="en"?t.text:t.translation)+'</p>').join(""):summary)+'</div>'+(mock?("<details><summary>"+T("本場職缺說明")+"</summary>")+esc(r.meeting.job)+'</details>':'')+'<div class="flex">'+((mock||self||offline||transcript)?'':btn("summary",summaries.has(r.meeting.id)?bi("摘要生成中","Generating summary"):T("產生／更新摘要")))+exportControls(r)+(!state.active?btn("delete-meeting",bi("刪除本場","Delete interview")):"")+'</div>')+questionReview(r)+(transcript?"":realtimeReview(r))+pane(transcript?bi("原文逐字稿","Original transcript"):T("雙語逐字稿"),lines||T("沒有定稿發言。")):pane(T("面試紀錄"),T("從右側選擇場次。")))+'</div>'+pane(T("場次"),state.history.map(h=>btn("open-"+esc(h.id),esc(h.title)+(h.status==="interrupted"?T("（中斷）"):""))).join(" ")||T("尚無紀錄"))+'</div>';
}
function citations(turn,resume){
 return (turn.sources||[]).map((c,i)=>{
   if(resume.slice(c.start,c.start+c.length)!==c.quote)return "";
   const numbers=(c.spoken||c.quote).match(/\d+(?:[.,]\d+)*(?:[%‰])?/g)||[];
   const label=T("履歷原文 ")+(i+1)+(numbers.length?" · "+numbers.join("、"):"");
   return '<details class="source"><summary>'+esc(label)+'</summary><p>'+esc(resume.slice(Math.max(0,c.start-80),c.start))+'<mark>'+esc(c.quote)+'</mark>'+esc(resume.slice(c.start+c.length,c.start+c.length+80))+'</p></details>';
 }).join("");
}
function render(){
 const view=$("view"),html=({prep,live,setup,review,self:selfPage,preview:previewPage}[state.page])();
 const history=captureHistory(),previous=view.querySelector(".rt-live");
 if(previous&&state.page==="live"&&!state.transcriptOnly&&previous.dataset.locale===deskLocale()){
   // Leave the reading card and its keyboard controls attached during transcript updates.
   const template=document.createElement("template");template.innerHTML=html;
   let keep=previous,fresh=template.content.querySelector(".rt-live");
   while(fresh&&keep!==view){
     const parent=fresh.parentNode;
     while(keep.previousSibling)keep.previousSibling.remove();
     while(keep.nextSibling)keep.nextSibling.remove();
     while(fresh.previousSibling)keep.before(parent.firstChild);
     while(fresh.nextSibling)keep.after(parent.lastChild);
     fresh=parent;keep=keep.parentNode;
   }
 }else view.innerHTML=html;
 if(state.page==="live")syncHistory(history);
 document.body.dataset.cueSize=cueSize();
 syncRealtimePanel();
 for(const nav of document.querySelectorAll("[data-page]"))nav.setAttribute("aria-current",(nav.dataset.page===state.page||(nav.dataset.page==="prep"&&["self","preview"].includes(state.page)))?"page":"false");
 applyChrome();
 $("view").querySelectorAll("button").forEach(b=>b.disabled=b.id!=="stop-question-voice"&&(state.busy||(!!recorder&&b.dataset.action!=="self-record")));
 const summaryButton=document.querySelector('[data-action="summary"]');if(summaryButton&&summaries.has(state.review?.meeting.id))summaryButton.disabled=true;
 if($("personal-answer"))$("personal-answer").disabled=state.busy||!!recorder;
 document.querySelectorAll("[data-page],#locale").forEach(b=>b.disabled=state.busy||!!recorder);
}
async function page(p){if(p!=="self")stopQuestionVoice();if(p!=="setup")state.setupDraft=null;state.page=p;if(p==="review"){state.history=await call("history");if(!state.review&&state.history.length)state.review=await call("get",{id:state.history[0].id});}render();}
async function settings(){
 const v={provider:$("provider").value,url:$("url")?.value.trim()||state.config.url,model:$("model").value.trim(),effort:$("effort")?.value??"low",key:$("key")?.value||""};
 v.grantOnly=$("grant-only").checked;v.realtime=$("realtime").checked;v.realtimeLang=$("realtime-lang").value;
 v.realtimeKey=$("realtime-key").value;v.forgetRealtimeKey=$("forget-realtime-key")?.checked===true;
 state.config=await call("saveConfig",v);state.setupDraft=null;
}
document.addEventListener("input",e=>{
 if(e.target.dataset?.exportField&&state.exportSections)state.exportSections[e.target.dataset.exportField]=e.target.checked;
 const turn=e.target.dataset?.questionEdit;
 if(turn){const row=state.rows.find(r=>r.id===Number(turn));if(row)row.editedQuestion=e.target.value;}
});
async function start(demo,transcriptOnly=false){
 if(state.active)throw Error(T("請先結束目前場次"));
 clearReviewAudio();state.reference=false;state.transcriptOnly=transcriptOnly;state.demo=demo;if(demo){Object.assign(state,await call("sample"));}
 state.sessionProfile=Object.freeze({resume:transcriptOnly?"":state.resume,job:transcriptOnly?"":state.job,cards:transcriptOnly?[]:availableCards().map(c=>({...c}))});
 state.rows=[];state.usage=null;state.latestQuestionTurn=0;state.textSequence=0;state.speaking={};state.partial=null;state.focus=0;state.rms={};state.review=null;status(T("正在載入語音模型"));
 resetReadingFollow();state.realtimeCue=null;state.readingCue=null;state.cueHistory=[];state.awaitingRealtimeStart=true;
 try{state.active=await call("start",{title:state.title||new Date().toLocaleString(),...state.sessionProfile,mic:state.mic,loop:state.loop,them:transcriptOnly?"auto":state.them,me:transcriptOnly?"auto":state.me,shared:!!state.shared,panel:!!state.shared&&!!state.panel,demo,transcriptOnly});}
 catch(error){state.sessionProfile=null;clearReviewAudio();throw error;}
 finally{state.awaitingRealtimeStart=false;}
 if(state.realtimeCue?.meeting!==state.active){state.realtimeCue=null;state.readingCue=null;}
 state.voiceRoles=[];state.voiceConfirmed=false;await page("live");
}
document.addEventListener("input",e=>{if(["url-resume","url-job"].includes(e.target.id))state[e.target.id]=e.target.value;if(e.target.dataset.importDraft){const draft=state.importDrafts?.[e.target.dataset.importDraft];if(draft)draft.text=e.target.value;}if(["resume","job","title","mic","loop","them","me"].includes(e.target.id))state[e.target.id]=e.target.value;if(e.target.id==="job"){state.role="";$("role").value="";state.customJob=state.job;}});
document.addEventListener("toggle",e=>{
 const panel=e.target.dataset?.panel;
 if(panel&&e.target.isConnected){state.openPanels??={};state.openPanels[panel]=e.target.open;}
},true);
document.addEventListener("change",e=>{
 if(e.target.id==="shared-mode"){state.shared=e.target.value!=="separate";state.panel=e.target.value==="panel";render();return;}
 if(e.target.id==="mic")state.voiceRoles=[];
 if(e.target.id==="cue-size"&&cueSizes.includes(e.target.value)){
   localStorage.setItem("desk-cue-size",e.target.value);document.body.dataset.cueSize=e.target.value;return;
 }
 if(e.target.id==="role"){
   if(!state.role)state.customJob=state.job;
   state.role=e.target.value;
   state.job=state.role===""?(state.customJob||""):[T(roles[Number(state.role)][0]),deskLocale()==="en"?roles[Number(state.role)][1]:roles[Number(state.role)][2]].join("\n");
   render();return;
 }
 if(e.target.id==="model"&&$("effort")){$("effort").innerHTML=effortOptions(e.target.value.trim(),$("effort").value);return;}
 if(e.target.id!=="provider")return;
 const next=e.target.value;
 state.setupDraft={...(state.setupDraft||state.config),grantOnly:$("grant-only").checked,realtime:$("realtime").checked,realtimeLang:$("realtime-lang").value,provider:next,url:$("url")?.value||state.config.url,model:next==="local"?"qwen2.5:3b":""};
 render();
});
document.addEventListener("click",async e=>{
 const b=e.target.closest("button");if(b?.id==="stop-question-voice"){stopQuestionVoice();status(bi("朗讀已停止","Speech stopped"));return;}if(!b||state.busy||(recorder&&b.dataset.action!=="self-record"))return;
 if(b.id==="feed-latest"){
   state.feedBrowsing=false;state.readingPaused=false;
   const feed=$("answer-feed");feed.scrollTop=feed.scrollHeight;feed.dataset.autoTop=String(feed.scrollTop);
   syncRealtimePanel();return;
 }
 if(b.id==="hold-reading"){state.readingPaused=!state.readingPaused;syncRealtimePanel();return;}
 if(b.id==="take-cue"){
   const cue=pendingReadings()[0];if(!cue)return;
   state.readingCue={...cue,locked:true};
   syncRealtimePanel();$("reading-cue")?.focus({preventScroll:true});return;
 }
 if(b.id==="previous-cue"){
   const prior=(state.cueHistory||[]).findLast(c=>c.revision<(state.readingCue?.revision??state.realtimeCue?.revision??0));
   if(prior){state.readingPaused=true;state.readingCue={...prior,locked:true};syncRealtimePanel();}return;
 }
 if(b.dataset.jump){$("turn-"+b.dataset.jump)?.focus();return;}
 try{if(b.dataset.page){await page(b.dataset.page);return;}
 const a=b.dataset.action;if(!a)return;state.busy=true;b.disabled=true;note("");if(state.page==="self")render();
 if(a==="offline-start"){state.transcriptOnly=false;await startOffline();}
 else if(a==="offline-pause"){await pauseOffline();}
 else if(a==="playback-mode"){state.reference=await call("playbackMode",{meeting:state.active,enabled:!state.reference});state.partial=null;render();}
 else if(a==="capture-only"){await start(false,true);}
 else if(a.startsWith("retry-submit-")){await retryAction(a);}
 else if(a.startsWith("self-")){await selfAction(a);}
 else if(a.startsWith("assign-")){const [,speaker,id]=a.split("-");const learn=speaker==="remember";const learned=await call("assignSpeaker",{meeting:state.active,turn:Number(id),speaker:learn?"interviewer":speaker,learn});if(learn){if(learned)state.voiceConfirmed=true;status(learned?bi("本場已記住面試官聲音","Interviewer voice saved for this session"):bi("已標記這段，請用較新的清楚發言確認聲音","Turn labeled. Confirm a recent clear turn to remember the voice."));render();}}
 else if(a.startsWith("answer-now-")){await call("answerNow",{meeting:state.active,turn:Number(a.slice(11))});}
 else if(a.startsWith("clarify-turn-")){
   const turn=Number(a.slice(13)),row=state.rows.find(r=>r.id===turn);
   await call("answerNow",{meeting:state.active,turn,edited:row?.editedQuestion??row?.text});
 }
 else if(a.startsWith("sample-")){const role=a.slice(7);state.voiceRoles=(state.voiceRoles||[]).filter(k=>k!==role);status(bi("正在準備麥克風…","Preparing microphone…"));state.voiceRoles=await call("voiceSample",{mic:state.mic,role});status(bi("聲音樣本已就緒","Voice sample ready"));}
 else if(a==="card-add"){addQuickCard($("card-question").value,$("card-quote").value);status(bi("短答已儲存","Opening line saved"));}
 else if(a.startsWith("card-remove-")){availableCards().splice(Number(a.slice(12)),1);}
 else if(a==="profile"){Object.assign(state,await call("sample"));state.role="";state.customJob=state.job;}
 else if(a==="rehearse"){
   if(!state.resume.trim()||!state.job.trim())throw Error(T("請先匯入履歷並選擇職缺。"));
   status(bi("正在啟動演練","Starting walkthrough"));render();
   const id=await call("rehearse",{resume:state.resume,job:state.job,title:state.title.trim()||(state.role?roles[Number(state.role)][0]:T("自訂職缺"))});
   state.review=await call("get",{id});await page("review");status(T("演練已保存"));
 }
 else if(a==="preview")await page("preview");
 else if(a==="prepare"){
   const resume=state.resume,job=state.job;
   const prepared=await call("prepare",{resume,job,cards:true});
   state.practice={resume,job,cards:prepared.cards};
  }else if(a.startsWith("practice-card-")){
   const c=state.practice.cards[Number(a.slice("practice-card-".length))];addQuickCard(c.question,c.quote);
   status(bi("短答已儲存","Opening line saved"));
  }
 else if(a.startsWith("url-fetch-")){
   const target=a.slice(10),url=$("url-"+target).value.trim();state["url-"+target]=url;state.importDrafts??={};
   const previous=state.importDrafts[target];
   status(bi("正在讀取公開頁面…","Reading public page…"));
   try{
     const parsed=await call("urlDocument",{url});
     state.importDrafts[target]={text:parsed.text,url:parsed.url};
     status(bi("請先核對匯入內容","Review the text before applying"));
   }catch(error){
     const reason=error.message.replace(/^Error invoking remote method '[^']+': Error: /,"");
     state.importDrafts[target]={url,text:previous?.text||"",unavailable:true,error:reason};
     status(bi("可貼上文字或從檔案帶入","Paste text or use a file"));
   }
 }
 else if(a.startsWith("url-file-")){
   const target=a.slice(9),draft=state.importDrafts?.[target];
   if(draft){const text=await call("document",{locale:deskLocale()});if(text)draft.text=text;}
 }
 else if(a.startsWith("url-cancel-")){const target=a.slice(11);delete state.importDrafts[target];}
 else if(a.startsWith("url-replace-")||a.startsWith("url-append-")){
   const target=a.split("-")[2],draft=state.importDrafts?.[target];if(!draft)throw Error("No import preview.");
   const text=draft.text.trim(),value=a.startsWith("url-append-")?[state[target],text].filter(Boolean).join("\n\n"):text;
   if(!text||value.length>100000)throw Error(bi("請提供 1–100000 字元的內容","Use 1–100000 characters"));
   state[target]=value;if(target==="job"){state.role="";state.customJob=value;}
   delete state.importDrafts[target];state.openPanels??={};state.openPanels["url-"+target]=false;
   status(bi("內容已匯入，可繼續修改","Imported text is ready to edit"));
 }
 else if(a.startsWith("import-")){const v=await call("document",{locale:deskLocale()});if(v){state[a.slice(7)]=v;if(a==="import-job"){state.role="";state.customJob=v;}}}
 else if(a==="save"||a==="rt-save"||a==="check"){await settings();if(a==="check")await call("check");note(a==="check"?T("模型連線成功"):T("模型設定已保存"));}
 else if(a==="devices"){state.devices=await call("devices");note(T("已列出 ")+state.devices.length+T(" 個音源"));}
 else if(a==="probe"){note(T("正在載入語音模型…"));const v=await call("probe",{mic:state.mic,loop:state.loop});note(T("雙音源檢查完成。系統英文：")+(v.system?T("通過"):T("未命中"))+T("，真人中文：")+(v.microphone?T("通過"):T("未命中")));}
 else if(a==="begin"||a==="fixture")await start(a==="fixture");
 else if(a==="prep")await page("prep");
 else if(a==="stop"&&state.offlineRun){await stopOffline();}
 else if(a==="stop"){
   status(T("正在保存發言及處理中的譯文"));const id=await call("stop");state.active="";state.sessionProfile=null;clearReviewAudio();
   state.review=await call("get",{id});await page("review");status(bi("逐字稿已保存","Transcript saved"));makeSummary(id);
 }
 else if(a.startsWith("open-"))state.review=await call("get",{id:a.slice(5)});
 else if(a==="rt-audit"){
   status(bi("Codex 正在核對提示與履歷","Codex is reviewing cues against the résumé"));
   const id=state.review.meeting.id;
   await call("realtimeAudit",{id,locale:deskLocale()});
   state.review=await call("get",{id});status(bi("提示核對已保存","Cue review saved"));
 }
 else if(a==="summary"){makeSummary(state.review.meeting.id);}
 else if(a.startsWith("retry-translation-")){
   const id=state.review.meeting.id;await call("retryTranslation",{id,turn:Number(a.slice(18))});state.review=await call("get",{id});
 }
 else if(a==="delete-meeting"){
   const m=state.review.meeting;
   if(window.confirm(bi("永久刪除本場逐字稿、回答、摘要、提示回放與演練錄音？","Permanently delete this interview, transcript, answers, summary, saved cues and rehearsal recordings?")+"\n"+m.title)){
     await call("deleteMeeting",{id:m.id,confirmed:true});clearMeetingDrafts(m.id);state.review=null;await page("review");status(bi("本場已刪除","Interview deleted"));
   }
 }
 else if(a==="export"){if(await call("export",{id:state.review.meeting.id,locale:deskLocale(),sections:{...state.exportSections}}))note(T("已匯出"));}
 }catch(err){note(err.message);status(state.active?T("面談進行中"):T("請檢查設定"));}finally{state.busy=false;render();}
});
const reviewClips=new Map();
function releaseReviewClip(ms){
 const url=reviewClips.get(ms);
 if(url){URL.revokeObjectURL(url);reviewClips.delete(ms);const row=state.rows.find(t=>t.ms===ms&&t.reviewUrl===url);if(row)delete row.reviewUrl;}
}
function clearReviewAudio(){for(const ms of reviewClips.keys())releaseReviewClip(ms);}
function reviewAudio(e){
 if(e.role!=="unknown"||e.rate!==16000||!Number.isFinite(e.ms)||typeof e.pcm!=="string"||e.pcm.length>854000)return;
 let bytes;try{bytes=Uint8Array.from(atob(e.pcm),c=>c.charCodeAt(0));}catch{return;}
 if(!bytes.length||bytes.length%2||bytes.length>640000)return;
 const header=new ArrayBuffer(44),v=new DataView(header),h=new Uint8Array(header);
 const tag=(at,s)=>h.set([...s].map(c=>c.charCodeAt(0)),at);
 tag(0,"RIFF");v.setUint32(4,36+bytes.length,true);tag(8,"WAVE");tag(12,"fmt ");v.setUint32(16,16,true);
 v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);
 v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,"data");v.setUint32(40,bytes.length,true);
 releaseReviewClip(e.ms);
 if(reviewClips.size>=32)releaseReviewClip(reviewClips.keys().next().value);
 const url=URL.createObjectURL(new Blob([header,bytes],{type:"audio/wav"}));reviewClips.set(e.ms,url);
 const row=state.rows.find(t=>t.role==="unknown"&&t.ms===e.ms);
 if(row){row.reviewUrl=url;if(state.page==="live")render();}
}
let restoring=true;
const earlyEvents=[];
function receiveDeskEvent(e){
 if(e.evt==="windowVisibility"){state.windowHidden=!!e.hidden;if(!e.hidden)checkScrolledCue();return;}
 if(e.meeting&&e.meeting!==state.active&&!state.awaitingRealtimeStart)return;
 if(e.evt==="realtimeUsage"){state.usage={requests:e.requests,tokens:e.tokens};if(state.page==="live")render();return;}
 if(e.evt==="questionStatus"){
   const row=state.rows.find(t=>t.id===e.turn);
   if(Number.isSafeInteger(e.turn))state.latestQuestionTurn=Math.max(state.latestQuestionTurn||0,e.turn);
   const prior=row?.liveQuestion;
   if(row&&(!prior||e.revision>prior.revision||(e.revision===prior.revision&&e.attempt>=prior.attempt))){
     row.liveQuestion=e;row.question=true;
   }
   if(state.page==="live")render();return;
 }
 if(e.evt==="realtimeCue"){updateRealtimeCue({...e,receivedAt:performance.now()});return;}
 if(e.evt==="sampleReady"){status(bi("現在請單獨說話五秒","Speak alone for five seconds now"));return;}
 if(e.evt==="speakerAssigned"&&state.active===e.meeting){const row=state.rows.find(t=>t.id===e.turn);if(row){releaseReviewClip(row.ms);row.role=e.role;render();}return;}
 if(e.evt==="questionReady"){const row=state.rows.find(t=>t.id===e.turn);if(row)row.question=true;if(state.page==="live")render();return;}
 if(e.evt==="practiceProgress"){status(e.message);return;}
 if(e.evt==="probe"){note(e.message);return;}
 if(e.evt==="coreLost"){if(state.offlineRun)return;clearReviewAudio();state.active="";state.sessionProfile=null;status(T("場次服務已停止"));note(T("可到回顧頁重新讀取已保存資料"));render();return;}
 if(e.evt==="warning"){note([state.notice,e.message].filter(Boolean).slice(-2).join("\n").slice(-550));return;}
 if(e.evt==="voiceConfirmable"&&e.meeting===state.active){const row=state.rows.find(t=>t.id===e.turn);if(row){row.voiceConfirmable=true;render();}return;}
 if(e.evt==="audio"&&e.type==="reviewAudio"){reviewAudio(e);return;}
 if(e.evt==="audio"&&e.type==="speechActivity"){
  if(e.meeting&&e.meeting!==state.active)return;
  state.speaking??={};state.speaking[e.role]=e.active;
  if(e.role==="reference")state.speaking.interviewer=false;
  if(e.role==="interviewer")state.speaking.reference=false;
  if(!e.active)quietUntil=Math.max(quietUntil,performance.now()+(e.role==="interviewer"?400:1600));
  syncRealtimePanel();
  if($("overlap-note"))$("overlap-note").hidden=!(state.speaking.interviewer&&state.speaking.candidate);
  return;
 }
 if(e.evt==="audio"){if((e.type==="partial"||e.type==="captionEnd")&&e.role==="interviewer"){state.partial={...e,quickAnswer:e.type==="captionEnd"?quickAnswer(e.text,state.sessionProfile?.resume??state.resume,state.sessionProfile?.cards):""};if(state.page==="live")render();return;}if(e.type==="level"){state.rms[e.role]=e.rms;if($(e.role))$(e.role).value=e.rms;}if(e.type==="ready")status(T("正在收音"));if(e.type==="warning"||e.type==="error")note(e.message);return;}
 if(e.evt==="audioClosed"){state.speaking={};if($("overlap-note"))$("overlap-note").hidden=true;status(T("收音已停止，可結束並保存"));return;}
 if(e.evt==="segment"){if(e.role==="interviewer"&&state.partial?.ms<=e.ms)state.partial=null;state.rows.push({id:e.turn,role:e.role,ms:e.ms,text:e.text,lang:e.lang,reviewUrl:e.role==="unknown"?reviewClips.get(e.ms):null,quickAnswer:e.role==="interviewer"?quickAnswer(e.text,state.sessionProfile?.resume??state.resume,state.sessionProfile?.cards):"",translation:"",answer:""});}
 else {const r=state.rows.find(t=>t.id===e.turn);if(!r)return;
   if(e.evt==="translation")r.translation=e.text;
   if(e.evt==="translationUnavailable")r.translationError=e.message;
   if(e.evt==="answerStart"){r.evidence=e.evidence;state.focus=r.id;
     if(!state.config.realtime){r.displayRevision=++state.textSequence;updateRealtimeCue({meeting:e.meeting,turn:e.turn,questionId:e.questionId,questionRevision:e.revision,attempt:e.attempt,revision:r.displayRevision,status:"listening",text:""});}
   }
   if(e.evt==="answerDelta"){r.answer+=e.text;}
   if(e.evt==="answer"){r.answer=e.text;
     if(!state.config.realtime)updateRealtimeCue({meeting:e.meeting,turn:e.turn,questionId:e.questionId,questionRevision:e.revision,attempt:e.attempt,revision:r.displayRevision??++state.textSequence,receivedAt:performance.now(),status:"done",sources:e.sources,text:e.text});
   }
   if(e.evt==="answerCancelled")r.answer="";
 }
 if(state.page==="live")render();
}
window.desk.onEvent(e=>{if(restoring&&e.meeting){earlyEvents.push(e);return;}receiveDeskEvent(e);});
render();
(async()=>{
 let snapshot=null;
 try{
   state.config=await call("config");
   snapshot=await call("liveSnapshot");
   if(snapshot?.id&&!state.active){
     state.sessionProfile=Object.freeze(snapshot.profile);state.active=snapshot.id;
     state.windowHidden=snapshot.windowHidden;
     state.shared=snapshot.shared;state.panel=!!snapshot.panel;state.demo=snapshot.demo;state.transcriptOnly=snapshot.transcriptOnly;state.reference=!!snapshot.reference;
     state.textSequence=0;state.cueHistory=[];resetReadingFollow();
     for(const e of snapshot.events)receiveDeskEvent(e);
     state.page="live";status(bi("已接回面試","Interview restored"));
   }
 }catch(e){note(e.message);}finally{
   restoring=false;
   for(const e of earlyEvents.splice(0))if(!snapshot||e.meeting!==snapshot.id||e.screenSeq>snapshot.seq)receiveDeskEvent(e);
   render();
 }
 try{selfSession=await call("selfLoad");state.devices=await call("devices");if(!state.active)status(T("就緒"));}catch(e){note(e.message);}render();
})();
