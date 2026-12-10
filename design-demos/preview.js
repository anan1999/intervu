const style = document.body.dataset.style;
const names = {A:"雙欄工作台", B:"大字字幕席", C:"面試筆記本"};
const examples = [
  {time:"04:10", q:"Tell me about a performance issue you worked on.", zh:"談談你處理過的一個效能問題。", hint:"選一個瓶頸，先交代你負責哪一步。", en:"I worked on the image pipeline. My part was finding where each frame was spending its time.", said:"我負責拆開量測每個影格的處理時間。", saidEn:"I measured the processing time for each stage of a frame.", at:"04:24", topic:"影像管線的瓶頸"},
  {time:"04:38", q:"How did you measure that?", zh:"你是怎麼量出來的？", hint:"接著談同一個專案。先說測試條件，再說怎麼比較。", en:"I replayed the same clip on the same device and compared the time spent in each stage.", said:"我在同一台裝置重播同一段影片，逐段比較耗時。", saidEn:"I replayed the same clip on the same device and compared stage timings.", at:"04:51", topic:"測量方法"},
  {time:"05:04", q:"Why?", zh:"為什麼選這個做法？", hint:"連回上一句的測試條件，說明固定影片與裝置的用意。", en:"Using the same clip and device kept the workload consistent, so I could compare the stages more fairly.", said:"我想固定工作量，這樣前後的差異比較有意義。", saidEn:"I wanted a consistent workload so the comparison would be meaningful.", at:"05:13", topic:"控制測試變因"}
];
const state = {page:"live", turn:1, marks:new Set(), resume:"影像管線專案：負責逐段計時，以相同裝置和測試影片比較耗時。", job:"嵌入式軟體工程師：效能分析、測試設計及跨團隊溝通。", saved:false};
const area = document.getElementById("app");
const btn = (action,label,cls="") => '<button type="button" class="'+cls+'" data-action="'+action+'">'+label+'</button>';
const bars = '<span class="bars" aria-hidden="true">'+[5,10,17,8,13,19,9,5].map(h=>'<i style="height:'+h+'px"></i>').join('')+'</span>';
const note = "所有問答與文件均為虛構示例。此模板不會收音。";
function turnView(i){
  const x=examples[i];
  return '<article class="turn" id="said-'+i+'"><div class="by"><b>我的實際回答</b><span class="time">'+x.at+'</span></div><p>'+x.said+'</p><p class="small" lang="en">'+x.saidEn+'</p></article>';
}
function source(){
  return '<details class="source"><summary>查看示例履歷依據</summary><p>影像管線專案 ／ 負責逐段計時，以相同裝置和測試影片比較耗時。示例資料沒有記載改善百分比。</p></details>';
}
function answer(x){
  return '<section class="card answer"><div class="by"><b>AI 回答建議</b><span>英文口語</span></div><p class="suggest" lang="en">'+x.en+'</p><hr><p>'+x.hint+'</p>'+source()+'</section>';
}
function question(x,withPrevious){
  const prev=examples[state.turn-1];
  return '<section class="card question"><div class="by"><b>面試官'+(state.turn?"追問":"提問")+'</b><span class="time">'+x.time+' · EN → 繁中</span></div><p class="quote" lang="en">'+x.q+'</p><p class="translation">'+x.zh+'</p>'+(withPrevious && prev?'<div class="turns">'+turnView(state.turn-1)+'</div>':'')+'</section>';
}
function live(){
  const x=examples[state.turn];
  const index='<aside class="card index"><h2>問題索引</h2><div class="history">'+examples.map((v,i)=>'<button data-turn="'+i+'" aria-current="'+(state.turn===i)+'"><span class="time">'+v.time+'</span>　'+v.topic+'</button>').join('')+'</div></aside>';
  const views=style==="C"?index+'<div>'+question(x,false)+answer(x)+(state.turn?turnView(state.turn-1):'')+'</div>':question(x,true)+answer(x);
  return '<div class="mast"><div><h1 class="paperTitle">'+({A:"即時面試",B:"即時雙語字幕",C:"逐題筆記"}[style])+'</h1><p>嵌入式軟體工程師　／　技術面談</p></div><div class="status">'+bars+' 雙音源示意</div></div><div class="body-grid">'+views+'</div><div class="actions"><span>'+btn("mark",state.marks.has(state.turn)?"已標記 · 取消":"標記這一題")+'</span><div class="row">'+(state.turn?btn("prev","上一題"):'')+btn(state.turn===2?"review":"next",state.turn===2?"結束並回顧":"播放下一個追問","primary")+'</div></div>';
}
function prep(){
  return '<div class="mast"><div><h1>面試準備</h1><p>嵌入式軟體工程師　／　履歷與職缺</p></div></div><div class="prep-fields"><section class="card"><label for="resume">履歷摘錄</label><textarea id="resume"></textarea></section><section class="card"><label for="job">職缺說明</label><textarea id="job"></textarea></section></div><p class="footnote">可試填文字，僅保留在本頁記憶體。面試與回顧使用固定示例。</p><div class="actions">'+btn("save","暫存文字")+btn("live","進入面試預覽","primary")+'</div><p role="status" id="saveStatus"></p>';
}
function review(){
  return '<div class="mast"><div><h1>面試回顧</h1><p>嵌入式軟體工程師　／　完整示例紀錄</p></div></div><div class="body-grid"><section class="card"><h2>重點摘要</h2><p>討論影像管線的逐段計時，以及為什麼需要固定測試工作量。</p><p>下次可補上量測值和單位。</p><div class="history">'+examples.map((x,i)=>btn("jump"+i,x.time+"　"+x.topic+(state.marks.has(i)?"　★":""))).join("")+'</div></section><section class="card"><h2>雙語逐字稿</h2>'+examples.map((x,i)=>'<div id="log-'+i+'" tabindex="-1"><div class="turn"><div class="by"><b>面試官</b><span class="time">'+x.time+'</span></div><p lang="en">'+x.q+'</p><p>'+x.zh+'</p></div>'+turnView(i)+'</div>').join("")+'</section></div>';
}
function render(){
  const tabs=[["prep","準備"],["live","面試"],["review","回顧"]];
  area.innerHTML='<div class="wrap"><header><span class="wordmark" lang="en">intervu</span><nav aria-label="面試流程">'+tabs.map(([k,v])=>'<button data-action="'+k+'" aria-current="'+(state.page===k)+'">'+v+'</button>').join('')+'</nav><span class="flag">'+names[style]+' · 模擬</span></header><main class="content">'+({live,prep,review}[state.page]())+'</main><footer class="foot">'+note+'</footer></div>';
  if(state.page==="prep"){for(const key of ["resume","job"]) document.getElementById(key).value=state[key];}
}
area.addEventListener("input",e=>{if(["resume","job"].includes(e.target.id))state[e.target.id]=e.target.value;});
area.addEventListener("click",e=>{
  const b=e.target.closest("button");if(!b)return;
  const a=b.dataset.action;
  if(b.dataset.turn!==undefined)state.turn=Number(b.dataset.turn);
  else if(["live","prep","review"].includes(a))state.page=a;
  else if(a==="save"){document.getElementById("saveStatus").textContent="已暫存於本頁。";return;}
  else if(a.startsWith("jump")){const el=document.getElementById("log-"+a.slice(4));document.querySelectorAll(".reviewMark").forEach(n=>n.classList.remove("reviewMark"));el.classList.add("reviewMark");el.focus();return;}
  else if(a==="next")state.turn=Math.min(2,state.turn+1);
  else if(a==="prev")state.turn=Math.max(0,state.turn-1);
  else if(a==="mark"){if(state.marks.has(state.turn))state.marks.delete(state.turn);else state.marks.add(state.turn);}
  render();
  const again=b.dataset.turn!==undefined?area.querySelector('[data-turn="'+state.turn+'"]'):area.querySelector('[data-action="'+a+'"]');
  if(again)again.focus({preventScroll:true});
});
render();
