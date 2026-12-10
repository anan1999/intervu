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
const audits=require("./realtime-audit.cjs");
const practiceDir=()=>path.join(app.getPath("userData"),"rehearsals");
async function getMeeting(id){
  if(id.startsWith("practice:"))return rehearsal.read(practiceDir(),id);
  const doc=await request("get",{meeting:id});
  return {...doc,...audits.read(app.getPath("userData"),id)};
}
let practicing=false;
const modelPath=path.join(runtime,"models","whisper-base");
let win,core,active=null,capture=null,probe=null,nextId=0,starting=false,ending=false,hints=null;
const pending=new Map();
function send(data){if(win&&!win.isDestroyed())win.webContents.send("desk-event",data);}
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
    try{const msg=JSON.parse(line);if(msg.evt){send(msg);return;}
      const entry=pending.get(msg.rid);if(!entry)return;pending.delete(msg.rid);
      msg.error?entry.reject(Error(msg.error)):entry.resolve(msg.value);
    }catch{send({evt:"warning",message:"場次服務發出無效訊息。"});}
  });
  child.stderr.resume();
  function lost(){if(core!==child)return;core=null;for(const p of pending.values())p.reject(Error("場次服務中斷，請重開應用程式查看已保存紀錄。"));pending.clear();
    hints?.close();hints=null;if(capture)capture.stdin.end("\n");active=null;send({evt:"coreLost"});}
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
  return {effort:"low",realtime:false,realtimeLang:"zh",...v,hasKey:!!sealed,
    hasRealtimeKey:!!(realtimeSealed||process.env.OPENAI_API_KEY),catalog};
}
const practiceRequest=(op,args)=>request(op,{...args,configured:true});
async function applyConfig(v){
  const key=v.provider==="openai"&&v.sealed?safeStorage.decryptString(Buffer.from(v.sealed,"base64")):"";
  return request("config",{provider:v.provider,url:v.url,model:v.model,effort:v.effort??"low",key});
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
    const cfg=config();
    if(![p.resume,p.job].every(s=>typeof s==="string"&&s.trim().length&&s.length<=100000))
      throw Error("Add a résumé and job description / 請填入履歷和職缺，各限十萬字元");
    await applyConfig(cfg);
    if(cfg.realtime===true){
      const key=cfg.realtimeSealed?safeStorage.decryptString(Buffer.from(cfg.realtimeSealed,"base64")):process.env.OPENAI_API_KEY;
      stream=new RealtimeHints({key,resume:p.resume,job:p.job,lang:cfg.realtimeLang,
        onCue:e=>{if(id&&active===id)send({...e,evt:"realtimeCue",meeting:id});},
        onSave:cue=>{
          try{audits.append(app.getPath("userData"),id,cue);}
          catch{send({evt:"warning",message:"Unable to save the live hint / 即時提示未能存入回放"});}
        }});
      await stream.open();
    }
    id=await request("start",{resume:p.resume,job:p.job,title:p.title,realtime:!!stream});
    active=id;hints=stream;
    const args=p.demo?["fixture","--fixture",path.join(content,"sample","turns.json")]:["live","--mic",String(p.mic),"--loop",String(p.loop)];
    args.push("--model",modelPath,"--them",p.demo?"en":p.them,"--me",p.demo?"zh":p.me);
    if(stream)args.push("--realtime");
    const run=audio(args,v=>{
      if(v.type==="pcm"){stream?.audio(v);return;}
      if(v.type==="speechActivity")stream?.activity(v);
      if(v.type==="segment"){stream?.candidate(v);request("segment",{meeting:id,...v}).catch(e=>send({evt:"warning",message:e.message}));}
      else send({...v,evt:"audio",meeting:id});
    });
    capture=run.child;
    run.done.catch(e=>{stream?.close();send({evt:"warning",message:e.message});}).finally(()=>{capture=null;send({evt:"audioClosed",meeting:id});});
    capture.completion=run.done.catch(()=>{});
    return id;
  }catch(err){stream?.close();if(id&&active===id){await request("finish",{meeting:id});active=null;hints=null;}throw err;}
  finally{starting=false;}
}
async function stop(){
  if(!active||ending)throw Error("沒有可結束的面試");ending=true;const id=active;
  try{hints?.close();hints=null;if(capture){const c=capture;c.stdin.end("\n");await c.completion;}await request("finish",{meeting:id});active=null;return id;}
  finally{ending=false;}
}
async function dispatch(op,p){
  switch(op){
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
        realtime:(p.realtime??prior.realtime)===true,realtimeLang:(p.realtimeLang??prior.realtimeLang)==="en"?"en":"zh"};
      if(v.realtime&&!realtimeSealed&&!process.env.OPENAI_API_KEY)throw Error("Set a Realtime API key / 請先設定即時提示金鑰");
      await applyConfig(v);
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
    case "sample":return JSON.parse(fs.readFileSync(path.join(content,"sample","profile.json"),"utf8"));
    case "start":return start(p);
    case "stop":return stop();
    case "rehearse":{
      if(active||starting||ending||probe||practicing)throw Error("請先完成目前場次");
      practicing=true;
      try{
        const cfg=config();
        await applyConfig(cfg);
        return await rehearsal.run({root:practiceDir(),resume:p.resume,job:p.job,title:p.title,model:cfg.model,request:practiceRequest,audio,modelPath,progress:message=>send({evt:"practiceProgress",message})});
      }finally{practicing=false;}
    }
    case "history":return [...await rehearsal.history(practiceDir()),...await request("history")];
    case "get":return getMeeting(p.id);
    case "realtimeAudit":{
      if(active||starting||ending||practicing||p.id.startsWith("practice:"))throw Error("請先結束本場面試");
      const cfg=config();
      practicing=true;
      try{
        return await audits.audit(app.getPath("userData"),p.id,await getMeeting(p.id),request,
          {locale:p.locale,model:cfg.provider==="codex"?cfg.model:"",effort:cfg.provider==="codex"?cfg.effort:"low"});
      }finally{practicing=false;}
    }
    case "summary":if(active)throw Error("請先保存面試");await applyConfig(config());return request("summary",{meeting:p.id});
    case "export":{
      const {meeting,turns}=await getMeeting(p.id);
      const en=p.locale==="en";
      const out=await dialog.showSaveDialog(win,{defaultPath:"intervu-"+meeting.id.slice(0,8)+".md",filters:[{name:"Markdown",extensions:["md"]}]});
      if(out.canceled)return false;
      const stamp=n=>new Date(n).toISOString().slice(11,19);
      const text=turns.map(t=>"["+stamp(t.ms)+"] "+(t.role==="candidate"?(meeting.kind==="practice"?(en?"Simulated candidate":"模擬應試者"):(en?"Me":"我")):(en?"Interviewer":"面試官"))+"　"+t.text+(t.translation?"\n\n"+t.translation:"")+(meeting.kind==="practice"&&t.answer?"\n\n回答建議　"+t.answer+(t.sources||[]).map(s=>"\n\n> 履歷原文　"+s.quote).join(""):"")).join("\n\n");
      fs.writeFileSync(out.filePath,"\uFEFF# "+meeting.title+(en?"\n\n## Transcript\n\n":"\n\n## 逐字稿\n\n")+text+(en?"\n\n## Summary\n\n":"\n\n## 摘要\n\n")+(en&&meeting.coach?[meeting.coach.quote,meeting.coach.reasonEn,meeting.coach.drillEn].join("\n"):meeting.summary)+require("./self-practice.cjs").scoreMarkdown(meeting.score,en)+require("./practice-review.cjs").markdown(meeting,en),"utf8");return true;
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
  win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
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
