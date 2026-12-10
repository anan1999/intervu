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
 ["端側 AI 推論效能工程師","Benchmark on-device inference, distinguish model latency from application latency, assess accuracy, and propose deployment criteria."],
 ["嵌入式軟體工程師","Integrate runtimes on embedded devices, diagnose platform issues, and verify reliability across deployments."],
 ["資料工程師","Build and validate data pipelines, investigate data quality, and explain operational trade-offs."],
 ["產品經理","Identify user needs, prioritize requirements, agree on success criteria, and evaluate product decisions."]
];
function jobPicker(){
 return ("<label>"+T("職缺")+"<select id=\"role\"><option value=\"\">"+T("自訂或匯入職缺")+"</option>")+roles.map(([name],i)=>'<option value="'+i+'" '+(state.role===String(i)?"selected":"")+'>'+T(name)+(T("（模擬）")+"</option>")).join("")+'</select></label>';
}
function urlImportPanel(id){
 const preview=state.urlPreview?.target===id?state.urlPreview:null;
 return '<label for="url-'+id+'">'+bi('LinkedIn 或其他公開網址','LinkedIn or other public URL')+'</label><input type="url" id="url-'+id+'" placeholder="https://" value="'+esc(state['url-'+id]||'')+'">'+btn('url-fetch-'+id,bi('解析網址','Parse URL'))+
 '<p class="muted">'+bi('可解析公開網頁與 PDF。需登入的頁面請改貼文字或匯入 PDF。','Public pages and PDFs are supported. For sign-in pages, paste text or import a PDF.')+'</p>'+
 (preview?'<div class="url-preview"><p>'+bi('來源：','Source: ')+esc(preview.url)+'</p><label for="url-preview-text">'+bi('核對解析內容（可修改）','Review extracted text (editable)')+'</label><textarea id="url-preview-text" maxlength="100000">'+esc(preview.text)+'</textarea><div class="tools">'+btn('url-replace-'+id,bi('用此內容取代','Replace with this text'))+btn('url-append-'+id,bi('附加至現有內容','Append to existing text'))+btn('url-cancel',bi('取消匯入','Cancel import'))+'</div></div>':'');
}
function prep(){
  return head(T("面談準備"),T("匯入履歷與職缺，確認文字後開始。"))+
    pane(T("面談名稱"),("<input id=\"title\" placeholder=\""+T("職缺或公司名稱")+"\" value=\"")+esc(state.title)+'">')+
    '<div class="prepgrid">'+["resume","job"].map((id,i)=>pane(i?T("目標職缺"):T("我的履歷"),(i?jobPicker():"")+btn("import-"+id,T("匯入 PDF、DOCX 或文字"))+urlImportPanel(id)+'<textarea id="'+id+'" maxlength="100000" aria-label="'+(i?T("職缺說明"):T("履歷"))+'">'+esc(state[id])+'</textarea>')).join("")+'</div>'+
    practiceEntry()+quickCardEditor()+pane(T("音檔演練"),("<p>"+bi("使用選定的文字模型產生提問、追問與回答。錄音和引用保存在此機。","Use your selected text provider for questions, follow-ups and answers. Recordings and citations stay on this computer.")+"</p>")+btn("rehearse",bi("一鍵 AI 演練","Run AI walkthrough"),true))+
    '<div class="tools">'+btn("preview",T("免模型示範"))+btn("profile",T("載入範例資料"))+btn("prepare",T("產生練習題"))+btn("fixture",T("用示例音檔測模型"))+btn("begin",T("開始雙音源面談"))+'</div>'+practiceSuggestions();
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
 return '<section class="pane answer rt-live"><div class="rt-toolbar"><h2>'+bi("Realtime 即時提示","Realtime live cues")+'</h2><label>'+bi("字級","Text size")+
   ' <select id="cue-size">'+cueSizes.map((key,i)=>'<option value="'+key+'">'+[bi("小","Small"),bi("標準","Standard"),bi("大","Large")][i]+'</option>').join("")+'</select></label></div>'+
   '<div class="rt-primary"><h3 id="reading-label"></h3><p class="suggest" id="reading-cue" tabindex="-1"><span id="realtime-cue"></span></p><small id="realtime-status"></small>'+
   '<button type="button" id="keep-cue">'+bi("固定目前回答","Hold this answer")+'</button><button type="button" id="previous-cue">'+bi("上一個回答","Previous answer")+'</button></div>'+
   '<div class="rt-next" hidden><h3 id="followup-label"></h3><p class="rt-latest-slot suggest"></p>'+
   '<button type="button" id="take-cue">'+bi("切換至最新回答","Read latest answer")+'</button></div><p class="muted">'+bi("完成的回答會固定，只有按「切換至最新回答」才換題。系統音訊＝面試官；麥克風＝你，並非人聲身分辨識。建議使用耳機避免回音。","Completed answers stay held until you choose the latest answer. System audio = interviewer; microphone = you. This is source routing, not speaker identification. Use headphones to avoid echo.")+'</p><span class="rt-reader" role="status" aria-atomic="true"></span></section>';
}
function syncRealtimePanel(){
 const current=$("realtime-cue");
 if(!current)return;
 const cue=state.realtimeCue||{revision:0,status:"listening",text:""};
 const held=state.readingCue;
 const raw=cue.status==="error"?"":cue.text;
 const split=!!held&&(held.revision!==cue.revision||cue.status==="error"||(held.locked&&held.text!==raw));
 const reading=$("reading-cue"),panel=reading.closest(".rt-live"),slot=panel.querySelector(".rt-latest-slot"),next=slot.parentElement;
 const same=held?.revision===cue.revision;
 const lang=state.config.realtimeLang==="en"?"en":"zh-Hant-TW";
 current.lang=lang;reading.lang=lang;
 reading.dataset.revision=String(held?.revision??cue.revision);
 current.dataset.revision=String(cue.revision);
 current.dataset.status=cue.status;
 if(split){
   if(current.parentElement!==slot)slot.append(current);
   if(reading.textContent!==held.text)reading.textContent=held.text;
 }else if(current.parentElement!==reading)reading.replaceChildren(current);
 // A locked sentence stays in place when the model appends to it. Show only the new
 // suffix visually; the unified latest text remains available for assistive tools.
 if(split&&same&&raw.startsWith(held.text)&&raw.length>held.text.length){
   const prefix=document.createElement("span");prefix.className="rt-reader";prefix.textContent=held.text;
   current.replaceChildren(prefix,document.createTextNode(raw.slice(held.text.length)));
 }else if(current.childElementCount||current.textContent!==raw)current.textContent=raw;
 $("reading-label").textContent=split&&!same?bi("正在讀 · 上一題","Reading · earlier question"):
   held?.locked?bi("正在讀 · 已固定","Reading · held"):bi("正在讀","Reading");
 $("followup-label").textContent=same?bi("本題補充","Continuation"):bi("最新追問","Latest follow-up");
 next.hidden=!split;
 $("realtime-status").textContent=rtStatus(cue.status);
 const keep=$("keep-cue"),take=$("take-cue");
 keep.hidden=!held||held.locked||split;
 take.hidden=!split||!completeCue(cue);
 $("previous-cue").hidden=!(state.cueHistory||[]).some(c=>c.revision<(held?.revision??cue.revision));
 $("cue-size").value=cueSize();
 const announcement=cue.status==="done"?raw:"";
 const reader=panel.querySelector(":scope > .rt-reader");
 if(reader.textContent!==announcement)reader.textContent=announcement;
}
function lockReading(){
 const held=state.readingCue;
 if(!held)return;
 held.locked=true;
 syncRealtimePanel();
}
function updateRealtimeCue(e){
 if((e.meeting!==state.active&&!state.awaitingRealtimeStart)||!Number.isSafeInteger(e.revision))return;
 const old=state.realtimeCue;
 if(old?.meeting===e.meeting&&(e.revision<old.revision||(old.status==="done"&&old.revision===e.revision&&e.status==="streaming")))return;
 state.realtimeCue=e;
 if(e.status==="done"&&e.text){state.cueHistory??=[];state.cueHistory=state.cueHistory.filter(c=>c.revision!==e.revision);state.cueHistory.push({...e});state.cueHistory=state.cueHistory.slice(-12);}
 if(!state.readingCue&&old?.text&&["streaming","done"].includes(old.status)&&e.revision>old.revision)
   state.readingCue={revision:old.revision,text:old.text,locked:true};
 const usable=completeCue(e);
 if(usable&&(!state.readingCue||(e.revision===state.readingCue.revision&&!state.readingCue.locked)))
   state.readingCue={revision:e.revision,text:usable,locked:e.status==="done"||!!state.speaking?.candidate};
 if(e.status==="error"&&e.text)note(e.text);
 syncRealtimePanel();
}
function realtimeReview(doc){
 if(!doc?.cues?.length)return "";
 const rows=doc.cues.map(cue=>{
   const item=doc.audit?.items.find(i=>i.revision===cue.revision);
   const verdict={supported:bi("履歷支持","Supported"),uncertain:bi("待確認","Uncertain"),revise:bi("需要修正","Needs revision")};
   const citations=(item?.sources||[]).filter(s=>doc.meeting.resume.slice(s.start,s.start+s.length)===s.quote)
     .map(s=>'<details class="source"><summary>'+bi("履歷原句","Résumé source")+'</summary><blockquote>'+esc(s.quote)+'</blockquote></details>').join("");
   const interrupted=cue.status==="interrupted"?" · "+bi("中斷時已顯示的片段","Partial cue at interruption"):"";
   return '<article class="history-line"><small>'+clock(cue.ms)+interrupted+'</small><p lang="'+(cue.lang==="en"?"en":"zh-Hant-TW")+'">'+esc(cue.text)+'</p>'+
     (item?'<strong>'+esc(verdict[item.verdict])+'</strong><p>'+esc(item.note)+'</p>'+citations+(item.citationWarning?'<p>'+bi("引用或數字無法逐項對回履歷，請人工核對。","The cited text or numbers could not be verified. Check the résumé.")+'</p>':''):'')+'</article>';
 }).join("");
 return pane(bi("即時提示回放","Live cue replay"),
   '<p class="muted">'+bi("核對時會透過已登入的 Codex 傳送履歷、當時的提示與附近逐字稿，使用 ChatGPT 訂閱額度。","Review sends your résumé, saved cues and nearby transcript to your signed-in Codex CLI using your ChatGPT plan.")+'</p>'+
   btn("rt-audit",doc.audit?bi("重新用 Codex 核對","Review again with Codex"):bi("用 Codex 核對提示","Review cues with Codex"))+rows);
}
function live(){
  const them=state.rows.filter(t=>t.role==="interviewer").at(-1);
  const me=state.rows.filter(t=>t.role==="candidate").at(-1);
  const lastQuestion=state.partial?null:them;
  return head(T("面談工作台"),state.active?T("雙向辨識與翻譯"):T("尚未開始收音"))+'<div class="grid deskgrid"><div class="stack">'+(state.config.realtime?realtimePanel():"")+("<section class=\"pane question\"><span class=\"labels\">"+T("面試官原話")+"</span>")+
    liveCue(them)+(them&&!state.partial?'<h2 class="quote" lang="'+(them.lang==="zh"?"zh-Hant-TW":"en")+'">'+esc(them.text)+'</h2><p class="zh">'+esc(them.translation||them.translationError||T("翻譯中…"))+'</p>':(state.partial?"":("<p class=\"liveblank\">"+T("等待對方發言")+"</p>")))+'</section>'+('<section class="pane answer" '+(state.config.realtime?'hidden':'')+'><span class="labels">'+T("根據履歷的回答建議")+"</span>")+
    quickPanel(them)+(lastQuestion?'<p class="muted">'+clock(lastQuestion.ms)+'　'+esc(lastQuestion.text)+'</p>':'')+'<p id="draft" class="suggest" lang="en">'+esc(lastQuestion?.answer||T("等待問題…"))+'</p>'+(lastQuestion?.evidence?("<details><summary>"+T("本題提供給模型的履歷段落")+"</summary><p class=\"asr\">")+esc(lastQuestion.evidence)+'</p></details>':'')+'</section></div><div class="stack">'+pane(T("雙音軌輸入"),'<p role="status" id="overlap-note" '+(state.speaking?.interviewer&&state.speaking?.candidate?'':'hidden')+'>'+bi("雙音軌同時有聲音，正在分軌辨識。","Both inputs are active. Transcribing each channel separately.")+'</p>'+["interviewer","candidate"].map((k,i)=>'<div class="meterrow">'+(i?T("麥克風"):T("系統音訊"))+'<meter id="'+k+'" min="0" max="0.12" value="'+(state.rms[k]||0)+'"></meter></div>').join(""))+
  pane(T("我的最近實答"),me?'<p class="last">'+esc(me.text)+'</p><p>'+esc(me.translation||me.translationError||T("翻譯中…"))+'</p>':("<p>"+T("等待發言")+"</p>"))+'</div></div>'+priorTurns(state.partial?null:them)+'<div class="tools">'+(state.active?btn("stop",T("結束並保存"),true):btn("prep",T("回到準備資料")))+'</div>';
}
const langs=(id,v)=>'<label>'+({them:T("面試官說"),me:T("我說")}[id])+'<select id="'+id+'">'+[["en",T("英文")],["zh",T("中文")],["auto",T("自動辨識")]].map(([k,n])=>'<option value="'+k+'" '+(k===v?"selected":"")+'>'+n+'</option>').join("")+'</select></label>';
function effortOptions(model,chosen){
 const levels=state.config.catalog?.find(m=>m.id===model)?.levels||["low","medium","high","xhigh","max","ultra"];
 return ["",...levels].map(v=>'<option value="'+esc(v)+'" '+(v===chosen?"selected":"")+'>'+esc(v||bi("模型預設","Model default"))+'</option>').join("");
}
function setup(){
 const c=state.config;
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
 const fields=picker+(c.provider==="local"?local:"")+model+modelList+effort+(c.provider==="openai"?key:"")+'<p class="muted">'+guidance[c.provider]+'</p><div class="flex">'+btn("save",T("儲存"))+btn("check",T("測試模型連線"),true)+'</div>';
 return head(T("AI 與裝置"),bi("設定即時提示、翻譯及回放使用的服務。","Configure live cues, translation and replay services."))+'<div class="settings">'+pane(T("文字模型"),fields)+realtimeSettings(c)+
 pane(T("雙音源"),device(true)+device(false)+langs("them",state.them)+langs("me",state.me)+'<div class="flex">'+btn("devices",T("重新列出裝置"))+btn("probe",T("實測雙音源"),"cmd")+("</div><p class=\"muted\">"+T("實測會播放英文問題，再提示你說中文。無需文字模型。只保存命中結果。")+"</p>"))+'</div>';
}
function review(){
 const r=state.review;
 const mock=r?.meeting.kind==="practice",self=r?.meeting.kind==="self";
 const summary=esc(r?.meeting.summary||T("尚未產生摘要")).replace(/\[(\d{2}:\d{2}:\d{2})\]/g,(label,stamp)=>{
   const turn=r?.turns.find(t=>clock(t.ms)===stamp);
   return turn?'<button class="timestamp" data-jump="'+turn.id+'">'+stamp+'</button>':label;
 });
 const lines=r?.turns.map(t=>'<article class="history-line" id="turn-'+t.id+'" tabindex="-1"><small class="timestamp">'+clock(t.ms)+'</small>　'+(t.role==="candidate"?(mock?T("模擬應試者"):T("我")):((mock||self)&&t.id>1?T("面試官追問"):T("面試官")))+
   (t.clip?("<audio controls preload=\"metadata\" aria-label=\""+T("播放錄音")+"\" src=\"")+esc(t.clip)+'"></audio>':'')+
   '<p>'+highlightAnswer(t,r.meeting.coach)+'</p><p>'+esc(t.translation)+'</p>'+(self&&t.file?'<details><summary>'+bi('錄音辨識原文','Original transcript')+'</summary>'+esc(t.raw)+'</details>':'')+(mock&&t.script?("<details><summary>"+T("合成音檔原稿")+"</summary>")+esc(t.script)+'</details>':'')+(t.answer?'<details '+(mock?'open':'')+("><summary>"+T("回答建議")+"</summary><p>")+esc(t.answer)+'</p>'+citations(t,r.meeting.resume)+'</details>':'')+'</article>').join("");
 return head((self||mock)?T("演練回放"):T("面後回顧"),T("逐字稿保存在此 Windows 使用者的本機資料夾。"))+'<div class="grid deskgrid"><div class="stack">'+(r?(self?coachPanel(r):'')+pane(esc(r.meeting.title),'<div class="saved-summary">'+(self?r.turns.filter(t=>t.role==="interviewer").map(t=>'<p><button class="timestamp" data-jump="'+t.id+'">'+clock(t.ms)+'</button> '+esc(deskLocale()==="en"?t.text:t.translation)+'</p>').join(""):summary)+'</div>'+(mock?("<details><summary>"+T("本場職缺說明")+"</summary>")+esc(r.meeting.job)+'</details>':'')+'<div class="flex">'+((mock||self)?'':btn("summary",T("產生／更新摘要")))+btn("export",T("匯出 Markdown"))+'</div>')+realtimeReview(r)+pane(T("雙語逐字稿"),lines||T("沒有定稿發言。")):pane(T("面試紀錄"),T("從右側選擇場次。")))+'</div>'+pane(T("場次"),state.history.map(h=>btn("open-"+esc(h.id),esc(h.title)+(h.status==="interrupted"?T("（中斷）"):""))).join(" ")||T("尚無紀錄"))+'</div>';
}
function citations(turn,resume){
 return (turn.sources||[]).map((c,i)=>{
   if(resume.slice(c.start,c.start+c.length)!==c.quote)return "";
   const numbers=c.spoken.match(/\d+(?:[.,]\d+)*(?:[%‰])?/g)||[];
   const label=T("履歷原文 ")+(i+1)+(numbers.length?" · "+numbers.join("、"):"");
   return '<details class="source"><summary>'+esc(label)+'</summary><p>'+esc(resume.slice(Math.max(0,c.start-80),c.start))+'<mark>'+esc(c.quote)+'</mark>'+esc(resume.slice(c.start+c.length,c.start+c.length+80))+'</p></details>';
 }).join("");
}
function render(){
 const view=$("view"),html=({prep,live,setup,review,self:selfPage,preview:previewPage}[state.page])();
 const previous=view.querySelector(".rt-live");
 if(previous&&state.page==="live"&&state.config.realtime){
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
 document.body.dataset.cueSize=cueSize();
 syncRealtimePanel();
 for(const nav of document.querySelectorAll("[data-page]"))nav.setAttribute("aria-current",(nav.dataset.page===state.page||(nav.dataset.page==="prep"&&["self","preview"].includes(state.page)))?"page":"false");
 applyChrome();
 $("view").querySelectorAll("button").forEach(b=>b.disabled=b.id!=="stop-question-voice"&&(state.busy||(!!recorder&&b.dataset.action!=="self-record")));
 if($("personal-answer"))$("personal-answer").disabled=state.busy||!!recorder;
 document.querySelectorAll("[data-page],#locale").forEach(b=>b.disabled=state.busy||!!recorder);
}
async function page(p){if(p!=="self")stopQuestionVoice();state.page=p;if(p==="review"){state.history=await call("history");if(!state.review&&state.history.length)state.review=await call("get",{id:state.history[0].id});}render();}
async function settings(){
 const v={provider:$("provider").value,url:$("url")?.value.trim()||state.config.url,model:$("model").value.trim(),effort:$("effort")?.value??"low",key:$("key")?.value||""};
 v.realtime=$("realtime").checked;v.realtimeLang=$("realtime-lang").value;
 v.realtimeKey=$("realtime-key").value;v.forgetRealtimeKey=$("forget-realtime-key")?.checked===true;
 state.config=await call("saveConfig",v);
}
async function start(demo){
 if(state.active)throw Error(T("請先結束目前場次"));
 if(demo){Object.assign(state,await call("sample"));}
 state.rows=[];state.speaking={};state.partial=null;state.focus=0;state.rms={};state.review=null;status(T("正在載入語音模型"));
 state.realtimeCue=null;state.readingCue=null;state.cueHistory=[];state.awaitingRealtimeStart=true;
 try{state.active=await call("start",{title:state.title||new Date().toLocaleString(),resume:state.resume,job:state.job,mic:state.mic,loop:state.loop,them:state.them,me:state.me,demo});}
 finally{state.awaitingRealtimeStart=false;}
 if(state.realtimeCue?.meeting!==state.active){state.realtimeCue=null;state.readingCue=null;}
 await page("live");
}
document.addEventListener("input",e=>{if(["url-resume","url-job"].includes(e.target.id))state[e.target.id]=e.target.value;if(e.target.id==="url-preview-text"&&state.urlPreview)state.urlPreview.text=e.target.value;if(["resume","job","title","mic","loop","them","me"].includes(e.target.id))state[e.target.id]=e.target.value;if(e.target.id==="job"){state.role="";$("role").value="";state.customJob=state.job;}});
document.addEventListener("change",e=>{
 if(e.target.id==="cue-size"&&cueSizes.includes(e.target.value)){
   localStorage.setItem("desk-cue-size",e.target.value);document.body.dataset.cueSize=e.target.value;return;
 }
 if(e.target.id==="role"){
   if(!state.role)state.customJob=state.job;
   state.role=e.target.value;
   state.job=state.role===""?(state.customJob||""):[T(roles[Number(state.role)][0]),roles[Number(state.role)][1]].join("\n");
   render();return;
 }
 if(e.target.id==="model"&&$("effort")){$("effort").innerHTML=effortOptions(e.target.value.trim(),$("effort").value);return;}
 if(e.target.id!=="provider")return;
 const next=e.target.value;
 state.config={...state.config,provider:next,url:$("url")?.value||state.config.url,model:next==="local"?"qwen2.5:3b":""};
 render();
});
document.addEventListener("click",async e=>{
 const b=e.target.closest("button");if(b?.id==="stop-question-voice"){stopQuestionVoice();status(bi("朗讀已停止","Speech stopped"));return;}if(!b||state.busy||(recorder&&b.dataset.action!=="self-record"))return;
 if(b.id==="keep-cue"||b.id==="take-cue"){
   if(b.id==="take-cue"){
     const cue=state.realtimeCue,text=completeCue(cue);if(!text)return;
     state.readingCue={revision:cue.revision,text,locked:true};
   }
   lockReading();$("reading-cue")?.focus({preventScroll:true});return;
 }
 if(b.id==="previous-cue"){
   const prior=(state.cueHistory||[]).findLast(c=>c.revision<(state.readingCue?.revision??state.realtimeCue?.revision??0));
   if(prior){state.readingCue={revision:prior.revision,text:prior.text,locked:true};syncRealtimePanel();}return;
 }
 if(b.dataset.jump){$("turn-"+b.dataset.jump)?.focus();return;}
 try{if(b.dataset.page){await page(b.dataset.page);return;}
 const a=b.dataset.action;if(!a)return;state.busy=true;b.disabled=true;note("");if(state.page==="self")render();
 if(a.startsWith("retry-submit-")){await retryAction(a);}
 else if(a.startsWith("self-")){await selfAction(a);}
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
   const target=a.slice(10),url=$('url-'+target).value.trim();state['url-'+target]=url;
   status(bi('正在解析公開網頁…','Reading public page…'));
   const parsed=await call('urlDocument',{url});state.urlPreview={...parsed,target};
   status(bi('請核對解析內容，再選擇取代或附加','Review the text, then replace or append'));
 }
 else if(a==='url-cancel'){state.urlPreview=null;}
 else if(a.startsWith('url-replace-')||a.startsWith('url-append-')){
   const target=state.urlPreview?.target;if(!target)throw Error('No import preview.');
   const text=$('url-preview-text').value.trim();
   const value=a.startsWith('url-append-')?[state[target],text].filter(Boolean).join('\n\n'):text;
   if(!text||value.length>100000)throw Error(bi('請提供 1–100000 字元的內容','Use 1–100000 characters'));
   state[target]=value;if(target==='job'){state.role='';state.customJob=value;}
   state.urlPreview=null;status(bi('網址內容已匯入，可繼續修改','Imported text is ready to edit'));
 }
 else if(a.startsWith("import-")){const v=await call("document",{locale:deskLocale()});if(v){state[a.slice(7)]=v;if(a==="import-job"){state.role="";state.customJob=v;}}}
 else if(a==="save"||a==="rt-save"||a==="check"){await settings();if(a==="check")await call("check");note(a==="check"?T("模型連線成功"):T("模型設定已保存"));}
 else if(a==="devices"){state.devices=await call("devices");note(T("已列出 ")+state.devices.length+T(" 個音源"));}
 else if(a==="probe"){note(T("正在載入語音模型…"));const v=await call("probe",{mic:state.mic,loop:state.loop});note(T("雙音源檢查完成。系統英文：")+(v.system?T("通過"):T("未命中"))+T("，真人中文：")+(v.microphone?T("通過"):T("未命中")));}
 else if(a==="begin"||a==="fixture")await start(a==="fixture");
 else if(a==="prep")await page("prep");
 else if(a==="stop"){status(T("正在保存發言及處理中的譯文"));const id=await call("stop");state.active="";state.review=await call("get",{id});await page("review");status(T("逐字稿已保存，正在歸納"));await call("summary",{id});state.review=await call("get",{id});status(T("摘要已保存"));}
 else if(a.startsWith("open-"))state.review=await call("get",{id:a.slice(5)});
 else if(a==="rt-audit"){
   status(bi("Codex 正在核對提示與履歷","Codex is reviewing cues against the résumé"));
   const id=state.review.meeting.id;
   await call("realtimeAudit",{id,locale:deskLocale()});
   state.review=await call("get",{id});status(bi("提示核對已保存","Cue review saved"));
 }
 else if(a==="summary"){await call("summary",{id:state.review.meeting.id});state.review=await call("get",{id:state.review.meeting.id});}
 else if(a==="export"){if(await call("export",{id:state.review.meeting.id,locale:deskLocale()}))note(T("已匯出"));}
 }catch(err){note(err.message);status(state.active?T("面談進行中"):T("請檢查設定"));}finally{state.busy=false;render();}
});
window.desk.onEvent(e=>{
 if(e.evt==="realtimeCue"){updateRealtimeCue(e);return;}
 if(e.evt==="practiceProgress"){status(e.message);return;}
 if(e.evt==="probe"){note(e.message);return;}
 if(e.evt==="coreLost"){state.active="";status(T("場次服務已停止"));note(T("可到回顧頁重新讀取已保存資料"));render();return;}
 if(e.evt==="warning"){note([state.notice,e.message].filter(Boolean).slice(-2).join("\n").slice(-550));return;}
 if(e.evt==="audio"&&e.type==="speechActivity"){
  if(e.meeting&&e.meeting!==state.active)return;
  state.speaking??={};state.speaking[e.role]=e.active;
  if(e.role==="candidate"&&e.active)lockReading();
  if($("overlap-note"))$("overlap-note").hidden=!(state.speaking.interviewer&&state.speaking.candidate);
  return;
 }
 if(e.evt==="audio"){if((e.type==="partial"||e.type==="captionEnd")&&e.role==="interviewer"){state.partial={...e,quickAnswer:e.type==="captionEnd"?quickAnswer(e.text,state.resume):""};if(state.page==="live")render();return;}if(e.type==="level"){state.rms[e.role]=e.rms;if($(e.role))$(e.role).value=e.rms;}if(e.type==="ready")status(T("正在收音"));if(e.type==="warning"||e.type==="error")note(e.message);return;}
 if(e.evt==="audioClosed"){state.speaking={};if($("overlap-note"))$("overlap-note").hidden=true;status(T("收音已停止，可結束並保存"));return;}
 if(e.evt==="segment"){if(e.role==="interviewer"&&state.partial?.ms<=e.ms)state.partial=null;state.rows.push({id:e.turn,role:e.role,ms:e.ms,text:e.text,lang:e.lang,quickAnswer:e.role==="interviewer"?quickAnswer(e.text,state.resume):"",translation:"",answer:""});}
 else {const r=state.rows.find(t=>t.id===e.turn);if(!r)return;
   if(e.evt==="translation")r.translation=e.text;
   if(e.evt==="translationUnavailable")r.translationError=e.message;
   if(e.evt==="answerStart"){r.evidence=e.evidence;state.focus=r.id;}
   if(e.evt==="answerDelta"){r.answer+=e.text;}
   if(e.evt==="answer"){r.answer=e.text;}
   if(e.evt==="answerCancelled")r.answer="";
 }
 if(state.page==="live")render();
});
render();
(async()=>{try{selfSession=await call("selfLoad");state.config=await call("config");state.devices=await call("devices");status(T("就緒"));}catch(e){note(e.message);}render();})();
