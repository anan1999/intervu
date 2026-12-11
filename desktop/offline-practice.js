"use strict";
const practiceTracks=[
  ["edge","端側 AI 推論效能","On-device AI performance",/on[- ]device|edge ai|inference|quantization|\bqnn\b|端側|邊緣運算|推論|量化/ig],
  ["embedded","嵌入式軟體","Embedded software",/embedded|firmware|\bmcu\b|\brtos\b|driver|韌體|嵌入式|驅動程式/ig],
  ["data","資料工程","Data engineering",/data engineer|data pipeline|data quality|\betl\b|\bwarehouse\b|資料工程|資料管線|資料品質/ig],
  ["product","產品管理","Product management",/product manager|product management|product owner|roadmap|產品經理|產品管理|產品規劃/ig]
];
function practiceTopic(){
  if(state.offlineTopic&&state.offlineTopic!=="auto")return state.offlineTopic;
  const fromJob=[state.job,state.title].filter(Boolean).join(" ");
  const text=fromJob||state.resume||"";
  if(!text.trim())return "edge";
  const ranked=practiceTracks.map(([id,,,pattern])=>({id,count:(text.match(pattern)||[]).length})).sort((a,b)=>b.count-a.count);
  return ranked[0].count?ranked[0].id:null;
}
function offlineEntry(){
  const choice=practiceTopic(),track=practiceTracks.find(([key])=>key===choice);
  return '<section class="pane offline-entry"><div><h2>'+bi("先試一場面試","Try an interview")+'</h2><p>'+
    bi("兩個合成聲音示範 8 輪提問和追問，可聽完再回放。免帳號、麥克風與履歷。","Hear two voices work through eight questions and follow-ups, then replay. No account, microphone or résumé required.")+'</p></div>'+
    '<div class="tools"><label>'+bi("演練主題","Practice topic")+'<select id="offline-topic"><option value="auto">'+bi("依準備資料選擇","Match my preparation")+
    (track?" · "+bi(track[1],track[2]):"")+'</option>'+practiceTracks.map(([key,zh,en])=>'<option value="'+key+'" '+(state.offlineTopic===key?'selected':'')+'>'+bi(zh,en)+'</option>').join("")+
    '</select></label>'+btn("offline-start",bi("播放離線演練","Start guided practice"),true)+'</div>'+
    (!choice?'<p>'+bi("目前的資料未對應到內建主題，請選一個方向。","Choose a practice topic for this job.")+'</p>':"")+'</section>';
}
document.addEventListener("change",e=>{if(e.target.id==="offline-topic"){state.offlineTopic=e.target.value;render();}});
let offlinePlayer=null;
async function startOffline(){
  if(state.active||offlinePlayer)throw Error(bi("請先結束目前場次","Finish the current session first."));
  const topic=practiceTopic();if(!topic)throw Error(bi("請選擇演練主題","Choose a practice topic."));
  const manifest=await call("offlineBegin",{topic,locale:deskLocale()});
  const run={manifest,slot:0,audio:null,stopping:false,write:Promise.resolve(),origin:performance.now()};
  resetReadingFollow();offlinePlayer=run;
  Object.assign(state,{active:manifest.id,sessionProfile:{resume:"",job:"",cards:[]},offlineRun:true,offlineTitle:manifest.title,offlineRound:1,offlinePaused:false,transcriptOnly:false,
    rows:[],usage:null,latestQuestionTurn:0,textSequence:0,speaking:{},partial:null,focus:0,rms:{},review:null,realtimeCue:null,readingCue:null,cueHistory:[]});
  await page("live");
  playOfflineClip(run);
}
function playOfflineClip(run){
  if(run!==offlinePlayer||run.stopping)return;
  const {script,id}=run.manifest,slot=run.slot,s=script[slot];
  const audio=new Audio(s.src);run.audio=audio;
  audio.onplaying=()=>{
    if(run!==offlinePlayer||run.stopping)return;
    if(!state.rows.some(t=>t.id===slot+1)){
      const time=performance.now(),ms=Math.round(time-run.origin);
      state.offlineRound=s.round;
      state.rows.push({id:slot+1,ms,role:s.role,lang:s.lang,text:s.text,translation:s.translation,answer:"",question:s.role==="interviewer"});
      state.speaking={[s.role]:true};
      status(bi("離線演練","Guided practice")+" · "+s.round+"/"+(script.length/2));
      if(state.page==="live")render();
      window.dispatchEvent(new CustomEvent("desk-offline-audio",{detail:{file:s.file,round:s.round,role:s.role,time}}));
    }
  };
  audio.onended=async()=>{
    if(run!==offlinePlayer||run.stopping||run.advancing||run.slot!==slot)return;
    run.advancing=true;
    const row=state.rows.find(t=>t.id===slot+1);
    window.dispatchEvent(new CustomEvent("desk-offline-ended",{detail:{file:s.file,time:performance.now()}}));
    run.write=call("offlineRecord",{id,slot,ms:row.ms});
    try{
      await run.write;if(run.stopping)return;
      run.slot++;run.audio=null;state.speaking={};
      if(s.role==="interviewer"){
        const answer=script[run.slot].text;
        row.answer=answer;
        updateRealtimeCue({meeting:id,revision:s.round,turn:row.id,status:"done",text:answer,directionZh:s.directionZh});
        if(state.page==="live")render();
      }
      if(run.slot===script.length){await stopOffline();return;}
      if(!state.offlinePaused)playOfflineClip(run);
    }catch(e){offlineFailure(run,e);}finally{run.advancing=false;}
  };
  audio.onerror=()=>offlineFailure(run,Error(bi("無法播放本機音檔","The local audio clip could not play.")));
  audio.play().catch(e=>{if(!run.stopping&&e.name!=="AbortError")offlineFailure(run,e);});
}
function offlineFailure(run,error){
  if(run!==offlinePlayer||run.stopping)return;
  state.offlinePaused=true;note(error.message);if(state.page==="live")render();
}
async function pauseOffline(){
  const run=offlinePlayer;if(!run||run.stopping)return;
  if(state.offlinePaused){
    state.offlinePaused=false;
    if(!run.advancing){
      if(!run.audio||run.audio.error)playOfflineClip(run);
      else if(run.audio.ended)await run.audio.onended();
      else try{await run.audio.play();}catch(error){offlineFailure(run,error);}
    }
  }else{run.audio?.pause();state.offlinePaused=true;}
  render();
}
async function stopOffline(){
  const run=offlinePlayer;if(!run||run.stopping)return;
  run.stopping=true;run.audio?.pause();
  try{
    await run.write.catch(()=>{});
    const id=await call("offlineFinish",{id:run.manifest.id});
    offlinePlayer=null;state.offlineRun=false;state.offlinePaused=false;state.active="";state.sessionProfile=null;state.speaking={};
    state.review=await call("get",{id});
    await page("review");status(bi("離線演練已保存","Guided practice saved."));
    window.dispatchEvent(new CustomEvent("desk-offline-saved",{detail:{id,time:performance.now()}}));
  }catch(e){run.stopping=false;state.offlinePaused=true;throw e;}
}
