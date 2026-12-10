const design = document.body.dataset.design;
document.body.classList.add(design);
const titles={desk:"Desk",brief:"Brief",relay:"Relay"};
const turns=[
  {q:"Tell me about a performance issue you worked on.",zh:"談談你處理過的效能問題。",t:"04:10",topic:"影像管線的瓶頸",answer:"I worked on an image pipeline. My part was finding where each frame spent its time.",hint:"先交代你負責的部分，再說怎麼找瓶頸。",said:"我負責拆開量測每個影格的處理時間。",en:"I measured the processing time for each stage of a frame.",at:"04:24"},
  {q:"How did you measure that?",zh:"你是怎麼量出來的？",t:"04:38",topic:"測量方法",answer:"I replayed the same clip on the same device and compared the time spent in each stage.",hint:"接續剛才的影像管線案例。先說測試條件，再說比較方式。",said:"我在同一台裝置重播同一段影片，逐段比較耗時。",en:"I replayed the same clip on the same device and compared stage timings.",at:"04:51"},
  {q:"Why?",zh:"為什麼選這個做法？",t:"05:04",topic:"控制測試變因",answer:"Keeping the clip and device fixed gave me a consistent workload. That made the stage timings easier to compare.",hint:"說明固定裝置與影片對這次比較的意義。",said:"我想固定工作量，讓前後差異比較有意義。",en:"I kept the workload consistent so the comparison would be meaningful.",at:"05:13"}
];
const methods={
  local:{name:"Ollama 本機",account:"免模型訂閱",needs:"安裝 Ollama 與所選模型，檢查記憶體和磁碟。",run:"本機模型",data:"原音、逐字稿與履歷段落留在本機。"},
  api:{name:"OpenAI API",account:"API 組織按用量計費",needs:"在此電腦設定 API 金鑰，確認模型權限與 API 餘額。",run:"雲端 API",data:"翻譯傳送待譯文字。回答使用本題、相關發言及履歷段落；摘要傳送全場定稿。"},
  plan:{name:"ChatGPT／Codex",account:"依帳戶的 Codex 額度",needs:"安裝相容版本的 Codex，在這台電腦完成官方登入並確認可用額度。",run:"Codex 帳戶",data:"準備與摘要優先驗證。翻譯及即時回答須實測首字延遲與配額。"}
};
const pages={prep:["▤","準備資料"],live:["◉","即時面談"],review:["≡","面後回顧"],setup:["⚙","AI 與裝置"]};
const s={page:"live",turn:1,method:"api",machine:"main",checked:false,marks:new Set(),msg:"",resume:"影像管線專案：負責逐段計時，使用相同裝置與影片比較。",job:"嵌入式軟體工程師：效能分析與測試設計。"};
const app=document.querySelector("#app");
const button=(key,title,cls="")=>'<button type="button" data-k="'+key+'" class="'+cls+'">'+title+'</button>';
const badge=()=>'<span class="pill"><i class="dot"></i>模擬場次</span>';
function wave(seed){return '<span class="trace" aria-hidden="true">'+Array.from({length:55},(_,i)=>'<i style="height:'+Math.round(4+29*Math.abs(Math.sin(i*.31+seed)*Math.cos(i*.6+seed)))+'px"></i>').join("")+'</span>';}
function sound(){return '<section class="pane"><div class="railhead">雙音軌輸入 <span class="meta">／ 示意</span></div><div class="meterrow">系統音訊 '+wave(2)+'</div><div class="meterrow">麥克風　 '+wave(1)+'</div></section>';}
function turnMeta(clock, label){
  return '<span class="turn-meta"><time class="timestamp">'+clock+'</time><span class="direction">'+label+'</span></span>';
}
function last(){
  const prev=turns[s.turn-1];
  return '<section class="pane"><div class="railhead">上一句實際回答</div>'+(prev?'<div class="highlight"><p class="last">'+prev.said+'</p><p class="muted" lang="en">'+prev.en+'</p></div>'+turnMeta(prev.at,'繁中 → EN'):'<p class="muted">等待本場第一句回答。</p>')+'</section>';
}
function evidence(){return '<details><summary>展開示例履歷依據</summary><p>影像管線專案 ／ 負責逐段計時，使用相同裝置與影片比較。履歷未記載改善百分比。</p></details>';}
function question(x){return '<section class="pane question"><div class="spread"><span class="labels">面試官'+(s.turn?"追問":"提問")+'</span>'+turnMeta(x.t,'EN → 繁中')+'</div><h2 lang="en" class="quote">'+x.q+'</h2><p class="zh">'+x.zh+'</p></section>';}
function answer(x){return '<section class="pane answer"><div class="spread"><span class="labels">回答草稿</span><span class="tag">EN</span></div><p class="suggest" lang="en">'+x.answer+'</p><p class="hint">'+x.hint+'</p>'+evidence()+'</section>';}
function sources(){return '<section class="pane"><div class="railhead">本題使用的資料</div><div class="dataRow"><span class="meta">示例履歷</span><b>影像管線專案</b></div><div class="dataRow"><span class="meta">職缺說明</span><b>嵌入式系統效能分析</b></div></section>';}
function mast(name,sub,extra=""){return '<div class="mast"><div><h1>'+name+'</h1><p>'+sub+'</p></div>'+extra+'</div>';}
function live(){
  const x=turns[s.turn];
  const body=design==="desk"?'<div class="grid deskgrid"><div class="stack">'+question(x)+answer(x)+'</div><div class="stack">'+sound()+last()+'</div></div>':design==="brief"?'<div class="ledger"><div class="stack">'+question(x)+answer(x)+'</div><div class="trail">'+last()+sources()+'</div></div>':'<div class="studioGrid">'+question(x)+answer(x)+'</div><div class="console">'+sound()+last()+'</div>';
  return mast(design==="desk"?"面談工作台":design==="brief"?"技術面談紀要":"雙語字幕監看","嵌入式軟體工程師　／　技術面談",badge())+body+'<div class="tools">'+button('mark',s.marks.has(s.turn)?"已加入回顧 ★":"☆　標記本題")+'<div class="flex">'+(s.turn?button("prev","上一題"):"")+button(s.turn===2?"review":"next",s.turn===2?"結束並回顧":"播放下一個追問","cmd")+'</div></div>';
}
function prep(){return mast("準備資料","履歷與職缺說明可在此試填。示例問答使用固定資料。")+'<div class="prepgrid">'+["resume","job"].map((k,i)=>'<section class="pane"><label class="formlabel" for="'+k+'">'+["履歷摘錄","職缺說明"][i]+'</label><textarea id="'+k+'"></textarea></section>').join("")+'</div><div class="tools">'+button("setup","檢視本機 AI 設定")+button("live","進入面談","cmd")+'</div>';}
function review(){return mast("面後回顧","嵌入式軟體工程師　／　完整示例紀錄")+'<div class="prepgrid"><section class="pane"><h2>面談重點</h2><p>用固定影片和裝置比較各階段耗時。下次準備可補上量測數字與單位。</p>'+turns.map((v,i)=>button("jump"+i,v.t+'　'+v.topic+(s.marks.has(i)?"　★":""),"sectionBtn")).join("")+'</section><section class="pane"><h2>雙語逐字稿</h2>'+turns.map((v,i)=>'<article class="vline jump" id="log'+i+'" tabindex="-1"><p>'+turnMeta(v.t,'面試官')+'<span lang="en" class="transcript-text">'+v.q+'</span><span class="transcript-text">'+v.zh+'</span></p><p>'+turnMeta(v.at,'我的實答')+'<span class="transcript-text">'+v.said+'</span><span lang="en" class="transcript-text">'+v.en+'</span></p></article>').join('')+'</section></div>';}
function setup(){
  const m=methods[s.method];
  const device=s.machine==="main"?"主要電腦":"另一台 Windows 電腦";
  return mast("AI 與裝置","預演換機流程，選擇文字處理方式，查看這台電腦要補哪些設定。")+'<div class="settings"><section class="pane"><h2>文字模型來源</h2><div class="providers">'+Object.entries(methods).map(([k,v])=>'<button data-k="model-'+k+'" aria-pressed="'+(k===s.method)+'">'+v.name+'</button>').join("")+'</div><div class="route">費用歸屬<b>'+m.account+'</b></div><div class="route">收音與語音辨識<b>本機 jt-live-whisper</b></div><div class="route">翻譯、回答、摘要<b>'+m.run+'</b></div><p class="muted">'+m.data+'</p></section><section class="pane"><h2>換機就緒檢查</h2><label class="machine">模擬裝置　<select id="machine"><option value="main">主要電腦</option><option value="other">另一台 Windows 電腦</option></select></label><p><strong class="phase">'+(s.checked?"已列出設定缺口":"待檢查")+'</strong></p>'+(s.checked?'<p>'+device+'需確認耳機輸出、麥克風與語音辨識模型。</p><p>'+m.needs+'</p>':'<p>檢查音源、模型及所選方案的帳戶條件。</p>')+button("check","預演檢查","cmd")+'</section></div><section class="pane line"><h2>攜帶設定到另一台電腦</h2><p>設定檔只含版本與模型來源偏好。匯入後在新電腦選擇音源，設定金鑰或重新登入。</p><div class="flex">'+button("export","下載設定 JSON")+'<label class="file">匯入設定 JSON<input type="file" accept=".json" id="import"></label></div><p class="notice" id="notice" role="status">'+s.msg+'</p></section>';
}
function render(){
  const nav=Object.entries(pages).map(([k,v])=>'<button data-k="'+k+'" '+(k===s.page?'aria-current="page"':'')+'><span class="ico" aria-hidden="true">'+v[0]+'</span>'+v[1]+'</button>').join("");
  app.innerHTML='<div class="frame"><aside class="sidebar"><div class="brand"><span class="sig" aria-hidden="true"><i></i><i></i><i></i></span>intervu <em>'+titles[design]+'</em></div><nav aria-label="工作區">'+nav+'</nav><div class="navfoot"><a class="back" href="index.html">‹　模板總覽</a></div></aside><main><div class="top"><span>個人工作區　/　'+pages[s.page][1]+'</span><span class="meta">'+methods[s.method].name+'　·　預覽</span></div><div class="pad">'+({prep,live,review,setup}[s.page]())+'<footer class="footer">互動模板使用虛構面談。收音、登入與模型推論皆為設計示意。</footer></div></main></div>';
  if(s.page==="setup")document.querySelector("#machine").value=s.machine;
  if(s.page==="prep")for(const k of ["resume","job"])document.getElementById(k).value=s[k];
}
app.addEventListener("click",e=>{
  const b=e.target.closest("button[data-k]");if(!b)return;
  const k=b.dataset.k;
  if(Object.hasOwn(pages,k))s.page=k;
  else if(k==="mark"){if(s.marks.has(s.turn))s.marks.delete(s.turn);else s.marks.add(s.turn);}
  else if(k==="prev")s.turn=Math.max(0,s.turn-1);
  else if(k==="next")s.turn=Math.min(2,s.turn+1);
  else if(k.startsWith("jump")){document.getElementById("log"+k.slice(4)).focus();return;}
  else if(k.startsWith("model-")){s.method=k.slice(6);s.checked=false;s.msg="";}
  else if(k==="check")s.checked=true;
  else if(k==="export"){
    const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,provider:s.method},null,2)],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download="intervu-preferences.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);s.msg="已產生設定檔。";
  }
  render();const next=app.querySelector('[data-k="'+k+'"]')||app.querySelector('[aria-current=page]');next?.focus({preventScroll:true});
});
app.addEventListener("input",e=>{if(["resume","job"].includes(e.target.id))s[e.target.id]=e.target.value;});
app.addEventListener("change",async e=>{
  if(e.target.id==="machine"){s.machine=e.target.value;s.checked=false;s.msg="";render();app.querySelector("#machine").focus();return;}
  if(e.target.id!=="import"||!e.target.files.length)return;
  try{const file=e.target.files[0];if(file.size>2048)throw Error();const d=JSON.parse(await file.text());if(!d||d.version!==1||typeof d.provider!=="string"||!Object.hasOwn(methods,d.provider)||Object.keys(d).length!==2)throw Error();s.method=d.provider;s.checked=false;s.msg="已匯入模型來源偏好，請重新檢查本機。";}
  catch{s.msg="無法匯入。請選擇此模板匯出的版本 1 設定檔。";}render();
});
render();
