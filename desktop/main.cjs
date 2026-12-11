const {app,BrowserWindow,ipcMain,dialog,safeStorage}=require("electron");
const fs=require("node:fs"),path=require("node:path"),{spawn}=require("node:child_process"),readline=require("node:readline");
app.setName("Intervu Desk");
if(!app.requestSingleInstanceLock())app.quit();
const runtime=app.isPackaged?process.resourcesPath:path.resolve(__dirname,"../.build/stage");
const content=app.isPackaged?process.resourcesPath:path.resolve(__dirname,"..");
const python=path.join(runtime,"python","python.exe");
const worker=path.join(content,"audio","worker.py");
const rehearsal=require("./rehearsal.cjs");
const {RealtimeHints}=require("./realtime.cjs");
const {InterviewQuestions,PlaybackIntervals}=require("./interview-questions.cjs");
const {QuestionSession}=require("./question-session.cjs");
const {authorizeText,authorizeRealtime}=require("./provider-policy.cjs");
let questionSession=null;
let captureOrigin=null;
let playback;
let voices={},voiceMic=null,manualQuestion=null;
const audits=require("./realtime-audit.cjs");
const practiceDir=()=>path.join(app.getPath("userData"),"rehearsals");
async function getMeeting(id){
  if(id.startsWith("practice:"))return rehearsal.read(practiceDir(),id);
  const doc=await request("get",{meeting:id});
  return {...doc,...audits.read(app.getPath("userData"),id)};
}
let practicing=false,offlineSession=null,offlineWrites=Promise.resolve();
function offlineWork(p,perform){
  const session=offlineSession;
  if(!session||p.id!==session.manifest.id)throw Error("Offline session is no longer active.");
  const work=offlineWrites.then(()=>{
    if(offlineSession!==session)throw Error("Offline session has ended.");
    return perform(session);
  });
  offlineWrites=work.catch(()=>{});return work;
}
const modelPath=path.join(runtime,"models","whisper-base");
let win,core,active=null,capture=null,probe=null,nextId=0,starting=false,ending=false,hints=null;
const pending=new Map();
let liveScreen=null,opening=null,closing=null;
function send(data){
  if(liveScreen&&data.meeting===active&&active===liveScreen.id){
    data={...data,screenSeq:++liveScreen.seq};
    let key;
    if(data.evt==="audio"){
      if(data.type==="ready"||data.type==="speechActivity")key=data.type+":"+(data.role||"");
    }else if(data.evt==="realtimeCue"){
      key="cue:"+data.revision+":"+((data.status==="error"||data.status==="interrupted")?"end":"text");
    }else if(["segment","questionReady","questionStatus","speakerAssigned","answerStart","answer","answerCancelled","translation","translationUnavailable","realtimeUsage","audioClosed"].includes(data.evt)){
      key=data.evt+":"+(data.turn??"");
    }
    if(key)liveScreen.events.set(key,data);
  }
  if(win&&!win.isDestroyed())win.webContents.send("desk-event",data);
}
function workerEnv(overrides){
  const env={...process.env,...overrides};
  // Only the main-process Realtime connection needs this optional credential.
  delete env.OPENAI_API_KEY;
  return env;
}
function engine(){
  if(core)return;
  const child=spawn(path.join(runtime,"core","Intervu.Core.exe"),[],{windowsHide:true,env:workerEnv({INTERVU_DATA:app.getPath("userData")}),stdio:["pipe","pipe","pipe"]});
  core=child;
  readline.createInterface({input:child.stdout}).on("line",line=>{
    try{const msg=JSON.parse(line);if(msg.evt){
      if(msg.evt==="questionStatus"&&msg.meeting===active)questionSession?.observe(msg);
      send(msg);return;}
      const entry=pending.get(msg.rid);if(!entry)return;pending.delete(msg.rid);
      msg.error?entry.reject(Error(msg.error)):entry.resolve(msg.value);
    }catch{send({evt:"warning",message:"場次服務發出無效訊息。"});}
  });
  child.stderr.resume();
  function lost(){if(core!==child)return;core=null;for(const p of pending.values())p.reject(Error("場次服務中斷，請重開應用程式查看已保存紀錄。"));pending.clear();
    hints?.close();hints=null;if(capture)capture.stdin.end("\n");active=null;liveScreen=null;send({evt:"coreLost"});}
  child.once("error",lost);child.once("exit",lost);child.stdin.on("error",()=>{});
}
function request(op,args={}){
  engine();const rid=++nextId;
  return new Promise((resolve,reject)=>{pending.set(rid,{resolve,reject});core.stdin.write(JSON.stringify({...args,op,rid})+"\n",e=>{if(e){pending.delete(rid);reject(e);}});});
}
const cfgFile=()=>path.join(app.getPath("userData"),"provider.json");
function config(){
  if(!fs.existsSync(cfgFile()))return {provider:"codex",url:"http://127.0.0.1:11434/v1",model:"",effort:"low",sealed:""};
  return JSON.parse(fs.readFileSync(cfgFile(),"utf8"));
}
function publicConfig(){
  const {sealed,realtimeSealed,...v}=config();
  let catalog=[];
  try{
    const base=process.env.CODEX_HOME||path.join(app.getPath("home"),".codex");
    const data=JSON.parse(fs.readFileSync(path.join(base,"models_cache.json"),"utf8"));
    catalog=data.models.filter(m=>m.visibility==="list"&&typeof m.slug==="string").map(m=>({id:m.slug,levels:(m.supported_reasoning_levels||[]).map(x=>x.effort)}));
  }catch{/* Manual IDs also work without a cached catalog. */}
  return {effort:"low",realtime:false,realtimeLang:"zh",...v,grantOnly:v.grantOnly!==false,hasKey:!!sealed,
    hasRealtimeKey:!!(realtimeSealed||process.env.OPENAI_API_KEY),catalog};
}
const practiceRequest=(op,args)=>request(op,{...args,configured:true});
async function applyConfig(v){
  authorizeText(v);
  const key=v.provider==="openai"&&v.sealed?safeStorage.decryptString(Buffer.from(v.sealed,"base64")):"";
  return request("config",{provider:v.provider,url:v.url,model:v.model,effort:v.effort??"low",grantOnly:v.grantOnly!==false,key});
}
function audio(args,lineHandler){
  const child=spawn(python,["-u","-B",worker,...args],{windowsHide:true,stdio:["pipe","pipe","pipe"],env:workerEnv({HF_HUB_OFFLINE:"1",PYTHONUTF8:"1"})});
  let failure="";
  readline.createInterface({input:child.stdout}).on("line",s=>{try{const v=JSON.parse(s);if(v.type==="error")failure=v.message;lineHandler(v);}catch{failure="語音程序輸出無法解析";}});
  child.stderr.on("data",b=>{failure=b.toString().trim().slice(-500)||failure;});
  child.stdin.on("error",()=>{});
  const done=new Promise((ok,no)=>{child.once("error",no);child.once("close",code=>code===0?ok():no(Error(failure||"語音程序中斷："+code)));});
  return {child,done};
}
async function onceAudio(args,kind){
  let result;const run=audio(args,v=>{if(v.type===kind)result=v;});await run.done;if(!result)throw Error("語音程序沒有回傳結果");return result;
}
async function start(p){
  if(active||starting||ending||probe||practicing)throw Error("請先完成目前的面試或音源檢查");starting=true;
  let stream=null,id=null;
  try{
    const transcriptOnly=p.transcriptOnly===true;
    const cfg=transcriptOnly?{}:config();
    const shared=p.shared===true&&!p.demo;
    if(shared&&(!voices.candidate||voiceMic!==Number(p.mic)))
      throw Error("請先用目前的麥克風錄自己的聲音 / Sample your voice with the selected microphone.");
    if(!transcriptOnly&&![p.resume,p.job].every(s=>typeof s==="string"&&s.trim().length&&s.length<=100000))
      throw Error("Add a résumé and job description / 請填入履歷和職缺，各限十萬字元");
    if(!transcriptOnly)await applyConfig(cfg);
    let displayRevision=0,requests=0,tokens=0,reconnecting=null;
    const cap=40;
    const usage=()=>send({evt:"realtimeUsage",meeting:id,requests,tokens});
    function newStream(){
      authorizeRealtime(cfg);
      if(requests>=cap)throw Error("已達本場提示上限 / Session response limit reached.");
      const key=cfg.realtimeSealed?safeStorage.decryptString(Buffer.from(cfg.realtimeSealed,"base64")):process.env.OPENAI_API_KEY;
      return new RealtimeHints({key,resume:p.resume,job:p.job,lang:cfg.realtimeLang,verifiedTurns:true,
        initialRevision:displayRevision,maxResponses:cap-requests,
        onDispatch:()=>{if(requests>=cap)return false;requests++;usage();return true;},
        onUsage:u=>{tokens+=Number(u.total_tokens)||0;usage();},
        onCue:e=>{if(id&&active===id){
          displayRevision=Math.max(displayRevision,e.revision||0);
          questionSession?.cue(e);
          send({...e,evt:"realtimeCue",meeting:id});
        }},
        onSave:cue=>{
          try{audits.append(app.getPath("userData"),id,cue);}
          catch{send({evt:"warning",message:"Unable to save the live hint / 即時提示未能存入回放"});}
        }});
    }
    let connectionError="";
    if(cfg.realtime===true){
      stream=newStream();
      try{await stream.open();}
      catch(error){connectionError=error.message;stream.close();}
    }
    id=await request("start",{transcriptOnly,resume:transcriptOnly?"":p.resume,job:transcriptOnly?"":p.job,title:p.title,realtime:!!stream,desktopQuestions:true});
    active=id;hints=stream;
    const cards=Array.isArray(p.cards)&&!transcriptOnly?p.cards.slice(0,50).filter(c=>typeof c?.quote==="string"&&c.quote.length<=240&&p.resume.includes(c.quote)&&typeof c.question==="string"&&c.question.length<=250):[];
    liveScreen={id,seq:0,events:new Map(),profile:{resume:transcriptOnly?"":p.resume,job:transcriptOnly?"":p.job,cards},shared,panel:shared&&p.panel===true,demo:!!p.demo,transcriptOnly};
    captureOrigin=null;
    playback=new PlaybackIntervals();
    if(connectionError)send({evt:"warning",meeting:id,message:connectionError+" · 逐字稿將繼續記錄，可從問題重試 / Transcript remains active; retry from the question."});
    const args=p.demo?["fixture","--fixture",path.join(content,"sample","turns.json")]:["live","--mic",String(p.mic),"--loop",String(p.loop)];
    args.push("--model",modelPath,"--them",shared?"auto":p.demo?"en":p.them,"--me",shared?"auto":p.demo?"zh":p.me);
    if(stream)args.push("--realtime");
    if(shared)args.push("--shared");
    if(shared&&p.panel===true)args.push("--panel");
    const report=e=>send({evt:"warning",meeting:id,message:e.message});
    const session=new QuestionSession({meeting:id,request,onError:report,dispatch:async(q,manual)=>{
      if(id!==active||ending)throw Error("Interview is closing.");
      if(!stream){await request("suggestTurn",{...q,meeting:id,question:q.text});return;}
      if(manual&&stream.generating?.turn?.ms>q.ms)
        throw Error("請等目前提示完成後再重試舊題。 / Retry the older question after the current hint finishes.");
      if(!stream.ready&&manual){
        if(!reconnecting){
          const replacement=newStream();
          reconnecting=replacement.open().then(()=>{
            if(active!==id||ending){replacement.close();throw Error("Interview is closing.");}
            stream=replacement;hints=replacement;
            for(const row of recentSpeech)stream.candidate(row);
          }).finally(()=>{reconnecting=null;});
        }
        await reconnecting;
      }
      const context=await request("liveContext",{meeting:id,turn:q.turn,revision:q.revision,attempt:q.attempt});
      if(!stream.confirmed(q,context))throw Error("本題未送出，可按重試。 / Question unavailable. Select retry.");
    }});
    questionSession=session;
    const recentSpeech=[];
    const questions=new InterviewQuestions(q=>session.submit(q),undefined,undefined,
      text=>request("independentApproval",{meeting:id,question:text}));
    manualQuestion=transcriptOnly?null:async(turn,edited)=>{
      const doc=await request("get",{meeting:id});
      const row=doc.turns.find(t=>t.id===turn&&t.role==="interviewer");
      if(!row||id!==active||ending)throw Error("Select an interviewer segment.");
      const q=session.byTurn.get(turn)??(questions.pending?.turn===turn?questions.pending:
        {turn:row.id,text:row.text,ms:row.ms,end:row.ms,questionId:row.id,revision:1,sourceTurns:[row.id]});
      if(edited!==undefined&&(typeof edited!=="string"||!edited.trim()||edited.length>4000||session.byTurn.has(turn)))
        throw Error("只可修正尚未送出的問題 / Edit an unsent question.");
      if(!await session.submit(edited===undefined?q:{...q,text:edited.trim(),manualEdited:true},true))
        throw Error("請查看此題的送出狀態 / Check this question’s delivery status.");
    };
    let writes=Promise.resolve();
    const proposals=new Map(), proposalTurns=new Map();
    let registeredInterviewers=voices.interviewer?1:0;
    const maxInterviewers=p.panel===true?4:1;
    const run=audio(args,v=>{
      if(id!==active)return;
      if(v.type==="voiceProposal"){
        if(proposals.size>=32)proposals.delete(proposals.keys().next().value);
        proposals.set(v.ms,v.vector);return;
      }
      if(v.type==="ready"&&!p.demo)captureOrigin=performance.now()-(v.ms||0);
      v=playback.classify(v,captureOrigin===null?v.ms:performance.now()-captureOrigin);
      if(v.type==="pcm"){stream?.audio(v);return;}
      if(v.type==="speechActivity"){
        stream?.activity(v);
        writes=writes.then(()=>questions.activity(v)).catch(report);
      }
      if(["clipPending","clipEmpty","gap"].includes(v.type)){
        writes=writes.then(async()=>{
          questions.clip({...v,shared});
          if(v.type==="gap")await request("captureGap",{meeting:id,role:v.role,ms:v.ms,end:v.endMs,reason:v.reason});
        }).catch(report);
        return;
      }
      if(v.type==="segment"){
        recentSpeech.push(v);if(recentSpeech.length>12)recentSpeech.shift();
        stream?.candidate(v);
        writes=writes.then(async()=>{
          const turn=await request("segment",{meeting:id,...v});
          if(v.role==="unknown"&&proposals.has(v.ms)){
            if(proposalTurns.size>=32)proposalTurns.delete(proposalTurns.keys().next().value);
            proposalTurns.set(turn,proposals.get(v.ms));proposals.delete(v.ms);
            send({evt:"voiceConfirmable",meeting:id,turn});
          }
          if(!transcriptOnly)questions.segment({...v,turn,shared});
        }).catch(report);
      }
      else send({...v,evt:"audio",meeting:id});
    });
    if(shared)run.child.stdin.write(JSON.stringify(voices)+"\n");
    voices={};voiceMic=null;
    capture=run.child;
    capture.confirmVoice=turn=>{
      const vector=proposalTurns.get(turn);
      if(registeredInterviewers>=maxInterviewers||!vector||run.child.stdin.destroyed||run.child.stdin.writableEnded)return false;
      run.child.stdin.write(JSON.stringify({confirmInterviewer:vector})+"\n");
      registeredInterviewers++;proposalTurns.clear();return true;
    };
    capture.completion=run.done.catch(e=>{stream?.close();report(e);}).finally(async()=>{
      await writes;
      questions.flush();
      questions.close();if(capture===run.child)capture=null;send({evt:"audioClosed",meeting:id});
    });
    return id;
  }catch(err){stream?.close();if(id&&active===id){await request("finish",{meeting:id});active=null;liveScreen=null;hints=null;}throw err;}
  finally{starting=false;}
}
async function stop(){
  if(!active||ending)throw Error("沒有可結束的面試");ending=true;const id=active;
  try{hints?.close();hints=null;await questionSession?.close();if(capture){const c=capture;c.stdin.end("\n");await c.completion;}await request("finish",{meeting:id});active=null;liveScreen=null;return id;}
  finally{manualQuestion=null;questionSession=null;ending=false;}
}
async function dispatch(op,p){
  switch(op){
    case "playbackMode":{
      if(!active||active!==p.meeting||ending||!liveScreen||liveScreen.shared||liveScreen.demo||captureOrigin===null||typeof p.enabled!=="boolean")throw Error("Wait for separate-channel capture to start.");
      playback.set(p.enabled,performance.now()-captureOrigin);
      liveScreen.reference=p.enabled;
      return p.enabled;
    }
    case "offlineBegin":{
      if(active||starting||ending||probe||practicing)throw Error("Finish the current session first.");
      practicing=true;
      try{
        offlineSession=await require("./offline-session.cjs").openSession(practiceDir(),path.join(content,"sample"),p.topic,p.locale);
        return offlineSession.manifest;
      }catch(e){practicing=false;throw e;}
    }
    case "offlineRecord":return offlineWork(p,s=>s.record(p.slot,p.ms));
    case "offlineFinish":return offlineWork(p,async s=>{
      const id=await s.finish();offlineSession=null;practicing=false;return id;
    });
    case "voiceSample":{
      if(active||starting||ending||probe||practicing)throw Error("Finish the current operation first.");
      if(!["candidate","interviewer"].includes(p.role)||!Number.isInteger(Number(p.mic)))throw Error("Invalid voice sample.");
      practicing=true;
      try{
        const mic=Number(p.mic);if(voiceMic!==mic){voices={};voiceMic=mic;}
        delete voices[p.role];
        let vector;
        const run=audio(["voiceSample","--model",modelPath,"--mic",String(mic)],v=>{
          if(v.type==="sampleReady")send({evt:"sampleReady",role:p.role});
          if(v.type==="voiceSample")vector=v.vector;
        });
        await run.done;
        if(!Array.isArray(vector)||vector.length!==256||!vector.every(Number.isFinite))throw Error("Invalid sample.");
        const other=voices[p.role==="candidate"?"interviewer":"candidate"];
        if(other&&vector.reduce((n,x,i)=>n+x*other[i],0)>.65)throw Error("兩個聲音太接近，請分開重錄 / Voices too similar. Record separately.");
        voices[p.role]=vector;return Object.keys(voices);
      }finally{practicing=false;}
    }
    case "selfSpeak":case "selfRetry":case "selfLoad":case "selfBegin":case "selfConfirm":case "selfRecord":case "selfDiscard":{
      if(active||starting||ending||probe||practicing)throw Error("請先完成目前場次");
      practicing=true;
      try{
        const cfg=config();
        if(op==="selfBegin"||op==="selfConfirm"||op==="selfRetry")await applyConfig(cfg);
        return await require("./self-practice.cjs").handle(op,p,{root:practiceDir(),request:practiceRequest,model:cfg.model,audio,modelPath});
      }finally{practicing=false;}
    }
    case "config":return publicConfig();
    case "saveConfig":{
      if(active||starting||practicing)throw Error("請先結束本場");
      const prior=config();const sealed=p.key?safeStorage.encryptString(p.key).toString("base64"):(p.forget?"":prior.sealed);
      const realtimeSealed=p.realtimeKey?safeStorage.encryptString(p.realtimeKey.trim()).toString("base64"):(p.forgetRealtimeKey?"":prior.realtimeSealed||"");
      const v={provider:p.provider,url:p.url,model:p.model,effort:p.effort??"low",sealed,realtimeSealed,
        grantOnly:(p.grantOnly??prior.grantOnly)!==false,
        realtime:(p.realtime??prior.realtime)===true,realtimeLang:(p.realtimeLang??prior.realtimeLang)==="en"?"en":"zh"};
      // Enabling cost protection must succeed even on a previously metered
      // profile. Retain the provider selection and enforce policy on every use.
      if(v.grantOnly)v.realtime=false;
      if(v.realtime&&!realtimeSealed&&!process.env.OPENAI_API_KEY)throw Error("Set a Realtime API key / 請先設定即時提示金鑰");
      if(!(v.grantOnly&&v.provider==="openai"))await applyConfig(v);
      const file=cfgFile();fs.writeFileSync(file+".tmp",JSON.stringify(v));fs.renameSync(file+".tmp",file);
      return publicConfig();
    }
    case "check":await applyConfig(config());return request("check");
    case "prepare":await applyConfig(config());return request("prepare",{resume:p.resume,job:p.job,cards:p.cards===true});
    case "preview":{
      const preview=new BrowserWindow({parent:win,width:1150,height:760,autoHideMenuBar:true,title:"Desk 免模型示範",webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
      preview.webContents.setWindowOpenHandler(()=>({action:"deny"}));
      preview.webContents.on("will-navigate",e=>e.preventDefault());
      await preview.loadFile(path.join(content,"design-demos","business","desk.html"));return true;
    }
    case "devices":return (await onceAudio(["devices"],"devices")).items;
    case "probe":{
      if(active||starting||probe||practicing)throw Error("已有面試或音源檢查進行中");
      const result={system:false,microphone:false};
      const run=audio(["probe","--model",modelPath,"--path",path.join(content,"sample","question.wav"),"--loop",String(p.loop),"--mic",String(p.mic)],v=>{
        if(v.type==="segment"){
          if(v.role==="interviewer"&&[/camera/i,/pipeline/i,/performance|measur/i].filter(pattern=>pattern.test(v.text)).length>=2)result.system=true;
          if(v.role==="candidate"&&[/相同|同一/,/影片|視頻/,/階段|速度|測試/].filter(pattern=>pattern.test(v.text)).length>=2)result.microphone=true;
          send({evt:"probe",message:(v.role==="interviewer"?"系統":"麥克風")+"辨識："+v.text});
        }else if(v.type==="ready")send({evt:"probe",message:"已開啟兩路收音，正在播放英文測試句。"});
        else if(v.message)send({evt:"probe",message:v.message});
      });
      probe=run.child;
      try{await run.done;}finally{probe=null;}
      const receipt={at:new Date().toISOString(),...result};
      fs.writeFileSync(path.join(app.getPath("userData"),"audio-check.json"),JSON.stringify(receipt));
      return receipt;
    }
    case "urlDocument":{
      const downloaded=await require("./url-import.cjs").download(p.url);
      const folder=fs.mkdtempSync(path.join(app.getPath("temp"),"intervu-import-"));
      try{
        const suffix=downloaded.type==="application/pdf"?".pdf":downloaded.type==="text/plain"?".txt":".html";
        const file=path.join(folder,"document"+suffix);fs.writeFileSync(file,downloaded.body);
        const text=(await onceAudio(["document","--path",file],"document")).text;
        return {text,url:downloaded.url};
      }finally{fs.rmSync(folder,{recursive:true,force:true});}
    }
    case "document":{
      const {filePaths,canceled}=await dialog.showOpenDialog(win,{properties:["openFile"],filters:[{name:p.locale==="en"?"Résumé or job description":"履歷或職缺",extensions:["pdf","docx","txt","md"]}]});
      return canceled?null:(await onceAudio(["document","--path",filePaths[0]],"document")).text;
    }
    case "assignSpeaker":
      if(!active||ending||active!==p.meeting)throw Error("Interview no longer active.");
      const sessionCapture=capture;
      await request("assignSpeaker",{meeting:active,turn:p.turn,speaker:p.speaker});
      return p.learn===true&&p.speaker==="interviewer"&&capture===sessionCapture&&!!capture?.confirmVoice(p.turn);
    case "answerNow":
      if(!active||ending||active!==p.meeting||!manualQuestion)throw Error("Interview no longer active.");
      await manualQuestion(p.turn,p.edited);return true;
    case "cueVisible":
      if(p.meeting!==active||captureOrigin===null||ending||!win?.isVisible()||win.isMinimized())return false;
      return request("cueVisible",{meeting:active,questionId:p.questionId,revision:p.revision,attempt:p.attempt,
        ms:Math.round(performance.now()-captureOrigin)});
    case "sample":return JSON.parse(fs.readFileSync(path.join(content,"sample","profile.json"),"utf8"));
    case "start":{
      if(opening||closing)throw Error("Interview transition in progress.");
      opening=start(p);
      try{return await opening;}finally{opening=null;}
    }
    case "stop":{
      if(closing)return closing;
      closing=stop();
      try{return await closing;}finally{closing=null;}
    }
    case "liveSnapshot":{
      if(opening)await opening.catch(()=>{});
      if(closing)await closing.catch(()=>{});
      if(!active||!liveScreen)return null;
      return {...liveScreen,windowHidden:!win.isVisible()||win.isMinimized(),events:[...liveScreen.events.values()].sort((a,b)=>a.screenSeq-b.screenSeq)};
    }
    case "rehearse":{
      if(active||starting||ending||probe||practicing)throw Error("請先完成目前場次");
      practicing=true;
      try{
        const cfg=config();
        await applyConfig(cfg);
        return await rehearsal.run({root:practiceDir(),resume:p.resume,job:p.job,title:p.title,model:cfg.model,request:practiceRequest,audio,modelPath,progress:message=>send({evt:"practiceProgress",message})});
      }finally{practicing=false;}
    }
    case "history":{
      let damaged=0;
      const result=await Promise.allSettled([rehearsal.history(practiceDir(),()=>damaged++),request("history")]);
      if(result.every(r=>r.status==="rejected"))throw Error("歷史資料暫時無法讀取 / History unavailable.");
      if(damaged||result.some(r=>r.status==="rejected"))send({evt:"warning",message:"部分歷史索引無法讀取，已載入可用場次。 / Some history indexes could not be read; available sessions were loaded."});
      return rehearsal.sortHistory(result.flatMap(r=>r.status==="fulfilled"?r.value:[]));
    }
    case "get":return getMeeting(p.id);
    case "retryTranslation":
      if(active||starting||ending||practicing)throw Error("請先結束本場 / Finish the current session.");
      await applyConfig(config());return request("retryTranslation",{meeting:p.id,turn:p.turn});
    case "deleteMeeting":{
      if(p.confirmed!==true||active||starting||ending||practicing||typeof p.id!=="string")throw Error("Confirm removal of a saved meeting.");
      if(p.id.startsWith("practice:")){
        practicing=true;
        try{await rehearsal.remove(practiceDir(),p.id);return true;}finally{practicing=false;}
      }
      if(!/^[0-9a-f]{32}$/i.test(p.id))throw Error("Invalid meeting.");
      // Remove the sidecar first. A failed database deletion remains visible and retryable.
      audits.remove(app.getPath("userData"),p.id);
      return request("deleteMeeting",{meeting:p.id});
    }
    case "realtimeAudit":{
      if(active||starting||ending||practicing||p.id.startsWith("practice:"))throw Error("請先結束本場面試");
      const cfg=config();
      practicing=true;
      try{
        return await audits.audit(app.getPath("userData"),p.id,await getMeeting(p.id),request,
          {locale:p.locale,model:cfg.provider==="codex"?cfg.model:"",effort:cfg.provider==="codex"?cfg.effort:"low"});
      }finally{practicing=false;}
    }
    case "summary":if(active)throw Error("請先保存面試");if((await getMeeting(p.id)).meeting.mode!=="transcript")await applyConfig(config());return request("summary",{meeting:p.id});
    case "export":{
      const doc=await getMeeting(p.id);
      const exporter=require("./replay-export.cjs");
      const out=await dialog.showSaveDialog(win,{defaultPath:exporter.filename(doc.meeting),filters:[{name:"Markdown",extensions:["md"]}]});
      if(out.canceled)return false;
      fs.writeFileSync(out.filePath,"\uFEFF"+exporter.markdown(doc,p.locale==="en",p.sections||{}),"utf8");return true;
    }
    default:throw Error("未知操作");
  }
}
app.whenReady().then(()=>{
  win=new BrowserWindow({width:1320,height:860,minWidth:660,minHeight:540,title:"Intervu Desk",autoHideMenuBar:true,backgroundColor:"#eef2f5",webPreferences:{preload:path.join(__dirname,"preload.cjs"),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  win.webContents.session.setPermissionRequestHandler((contents,permission,respond,details)=>{
    respond(contents===win.webContents&&permission==="media"&&details.isMainFrame&&details.mediaTypes?.length===1&&details.mediaTypes[0]==="audio");
  });
  ipcMain.handle("desk",(event,op,p)=>{if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error("無效視窗");return dispatch(op,p);});
  win.webContents.on("did-start-navigation",(_event,_url,inPlace,isMain)=>{if(isMain&&!inPlace&&offlineSession){offlineSession=null;practicing=false;}});
  win.webContents.on("render-process-gone",()=>{if(offlineSession){offlineSession=null;practicing=false;}});
  win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
  for(const event of ["show","restore","hide","minimize"])win.on(event,()=>send({evt:"windowVisibility",hidden:event==="hide"||event==="minimize"}));
  win.webContents.on("will-navigate",e=>e.preventDefault());
  win.on("close",e=>{if(active||starting||ending||practicing){e.preventDefault();send({evt:"warning",message:practicing?"演練完成後即可關閉視窗。":"請先按「結束並保存」，再關閉視窗。"});}});
  const query={};
  if(process.argv.includes("--audio-check")){
    query.view="setup";
    for(const key of ["mic","loop"]){
      const value=process.argv.find(arg=>arg.startsWith("--"+key+"="))?.split("=")[1];
      if(value&&/^\d+$/.test(value))query[key]=value;
    }
  }
  win.loadFile(path.join(__dirname,"index.html"),{query});
});
app.on("window-all-closed",()=>app.quit());
app.on("will-quit",()=>{hints?.close();if(capture)capture.stdin.end("\n");if(probe)probe.stdin.end("\n");if(core)core.stdin.end();});
app.on("second-instance",()=>{if(win){win.restore();win.focus();}});
