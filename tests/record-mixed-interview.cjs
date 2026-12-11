"use strict";
// Launch with the development Electron executable and a new, empty output folder.
// Only the two WASAPI inputs are substituted. Storage, ASR, question detection,
// local HTTP model, grounding, and the foreground Desk renderer run normally.
const {app,BrowserWindow}=require("electron");
const cp=require("node:child_process"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),readline=require("node:readline"),http=require("node:http");
const root=path.resolve(__dirname,".."),out=path.resolve(process.argv[2]);
const scene=process.argv[6]?JSON.parse(fs.readFileSync(path.resolve(process.argv[6]),"utf8")):require("./mixed-interview.json");
const port=Number(process.argv[3]),corpus=process.argv[4],coreDir=process.argv[5];
if(!Number.isInteger(port)||port<1024||port>65535||fs.existsSync(out))throw Error("Specify a new output folder and local inference port");
fs.mkdirSync(out,{recursive:true});fs.mkdirSync(path.join(out,"frames"));
const wait=n=>new Promise(r=>setTimeout(r,n)),now=()=>performance.timeOrigin+performance.now();
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"desk-mixed-test-"));app.setPath("userData",profile);
app.commandLine.appendSwitch("force-device-scale-factor","1");
for(const key of ["OPENAI_API_KEY","CODEX_API_KEY","CODEX_ACCESS_TOKEN"])delete process.env[key];
const clips=[],events=[],frames=[];
function clip(q,role,lang,text,gapMs){
  const seq=clips.length;clips.push({seq,q,role,lang,text,gapMs,path:path.join(out,seq+".wav")});
}
for(const [i,r] of scene.rounds.entries()){
  clip(i+1,"interviewer","zh",r.lead,r.interrupt?-1200:i?5200:800);
  clip(i+1,"interviewer","en",r.question,100);
  clip(null,"candidate","en",r.answer,3700);
}
const manifest=path.join(out,"scene.json");fs.writeFileSync(manifest,JSON.stringify({language:"auto",clips}));
if(corpus&&corpus!=="-"){
  const previous=JSON.parse(fs.readFileSync(path.join(corpus,"scene.json"),"utf8")).clips;
  for(const c of clips){
    const orig=previous[c.seq];
    if(!orig||["text","q","lang","role","gapMs"].some(k=>orig[k]!==c[k]))throw Error("Mismatched reference WAV manifest");
    fs.copyFileSync(path.join(corpus,c.seq+".wav"),c.path);
  }
}else{
  const tts=path.join(out,"speech.json");fs.writeFileSync(tts,JSON.stringify(clips));
  const synth=cp.spawnSync("powershell.exe",["-NoProfile","-NonInteractive","-File",path.join(__dirname,"realtime-wav-fixtures.ps1"),tts],{windowsHide:true,encoding:"utf8",timeout:90000});
  if(synth.status!==0)throw Error(synth.stderr||"Synthesis failed");
}
const sha=p=>require("node:crypto").createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const hashes=Object.fromEntries(clips.map(c=>[c.seq+".wav",sha(c.path)]));
hashes.core=sha(path.join(coreDir||path.join(root,".build/stage/core"),"Intervu.Core.dll"));
for(const name of ["audio/worker.py","audio/streaming.py","desktop/main.cjs","desktop/renderer.js","desktop/interview-questions.cjs"])
  hashes[name]=sha(path.join(root,name));
fs.writeFileSync(path.join(out,"hashes.json"),JSON.stringify(hashes,null,2));
const spawn=cp.spawn;
let finishedAt=0;
// Time the model independently of the speech/UI clocks. Pass each byte through
// unchanged. Only stage timestamps and the synthetic question are retained.
const timings=[];
const proxy=http.createServer(async(req,res)=>{
  let body="";for await(const chunk of req)body+=chunk;
  const parsed=JSON.parse(body),system=parsed.messages?.[0]?.content||"";
  const result={kind:system.includes("fragments")?"suggest":"other",start:now()};
  if(result.kind==="suggest"){
    try{result.question=JSON.parse(parsed.messages.at(-1).content).question}catch{}
  }
  timings.push(result);
  const upstream=http.request({hostname:"127.0.0.1",port,path:req.url,method:"POST",headers:{"Content-Type":"application/json"}},reply=>{
    res.writeHead(reply.statusCode,reply.headers);
    let buffer="";
    reply.on("data",chunk=>{
      if(!result.firstToken){
        buffer+=chunk.toString();
        const lines=buffer.split("\n");buffer=lines.pop();
        for(const line of lines)try{if(JSON.parse(line.slice(6)).choices?.[0]?.delta?.content){result.firstToken=now();break}}catch{}
      }
      res.write(chunk);
    });reply.on("end",()=>{result.end=now();res.end()});
  });
  upstream.on("error",()=>{if(!res.headersSent)res.writeHead(502);res.end()});
  res.on("close",()=>upstream.destroy());upstream.end(body);
});
cp.spawn=function(exe,args,opts){
  if(coreDir&&path.basename(exe)==="Intervu.Core.exe")return spawn(path.join(path.resolve(coreDir),"Intervu.Core.exe"),args,opts);
  if(args?.[3]!=="live"||!args[2].endsWith("worker.py"))return spawn(exe,args,opts);
  const child=spawn(exe,["-u","-B",path.join(__dirname,"realtime-wav-device.py"),path.join(root,".build/stage/models/whisper-base"),manifest,"--text-only"],opts);
  readline.createInterface({input:child.stdout}).on("line",line=>{
    const e=JSON.parse(line);
    if(e.type==="fixtureFinished"){finishedAt=now();child.stdin.end("\n")}
    if(["reference","segment","fixtureFinished","warning","error","gap"].includes(e.type))events.push({...e,at:now()-(e.elapsedMs||0)});
  });return child;
};
async function record(win){
  const run=s=>win.webContents.executeJavaScript(s);
  win.setContentSize(1280,760);win.show();win.focus();
  await run(`window.measured=[];desk.onEvent(e=>{if(['segment','questionStatus','questionReady','answerStart','answer','warning'].includes(e.evt))measured.push({...e,at:performance.timeOrigin+performance.now()})});
    document.addEventListener('desk-cue-visible',e=>{measured.push({evt:'paint',slot:e.detail.slot,turn:e.detail.turn??state.cueHistory?.find(c=>c.revision===e.detail.revision)?.turn??state.rows.find(r=>r.displayRevision===e.detail.revision)?.id,questionId:e.detail.questionId,text:e.target.innerText,at:performance.timeOrigin+e.detail.at})});
    let previous='',lastReported='';function sampleOpening(){
      const el=document.getElementById('quick-answer'),box=el?.getBoundingClientRect();
      const usable=el&&document.visibilityState==='visible'&&box.width&&box.height&&box.top>=0&&box.bottom<=innerHeight&&el.checkVisibility();
      const text=usable?el.textContent:'',row=state.rows.filter(r=>r.role==='interviewer').at(-1);
      const key=JSON.stringify([row?.id,state.partial?.ms,text]);
      if(text&&key===previous&&key!==lastReported){measured.push({evt:'opening',turn:state.partial?.quickAnswer===text?null:row?.id,ms:state.partial?.quickAnswer===text?state.partial.ms:row?.ms,text,at:performance.timeOrigin+performance.now()});lastReported=key}
      previous=key;requestAnimationFrame(sampleOpening)
    }requestAnimationFrame(sampleOpening);void 0`);
  await new Promise((resolve,reject)=>{proxy.once("error",reject);proxy.listen(0,"127.0.0.1",resolve)});
  const cfg={provider:"local",url:"http://127.0.0.1:"+proxy.address().port+"/v1",model:"desk-local",grantOnly:true,realtime:false};
  await run("desk.invoke('saveConfig',"+JSON.stringify(cfg)+")");
  const prep={title:scene.title,resume:scene.resume??scene.rounds.map(r=>r.evidence).join("\n"),job:scene.job,them:"auto",me:"auto"};
  await run("Object.assign(state,"+JSON.stringify(prep)+");desk.invoke('config').then(c=>{state.config=c;return start(false)})");
  let last=null,file="",trace;
  const start=now(),deadline=start+310000;
  while(now()<deadline){
      const t=now(),im=await win.webContents.capturePage(),frame=im.toJPEG(92);
      if(!last||!last.equals(frame)){file=frames.length+".jpg";fs.writeFileSync(path.join(out,"frames",file),frame);last=frame}
      frames.push({at:(t+now())/2,file});
      if(finishedAt&&now()>finishedAt+18000)break;
      await wait(230);
  }
  trace={events,frames,timings,measured:await run("measured"),rows:await run("state.rows"),start,end:now()};
  fs.writeFileSync(path.join(out,"trace.json"),JSON.stringify(trace));
  if(!finishedAt)throw Error("WAV input did not finish");
  const saved=await run(`desk.invoke('stop',{}).then(async id=>{
    state.active='';const d=await desk.invoke('get',{id});
    return {turns:d.turns.length,questions:d.questions?.length,translations:d.turns.map(t=>({
      id:t.id,role:t.role,lang:t.lang,text:t.text,translation:t.translation,status:t.translationStatus
    }))};
  })`);
  fs.writeFileSync(path.join(out,"saved.json"),JSON.stringify(saved));app.exit(0);
}
app.on("browser-window-created",(_e,win)=>win.webContents.once("did-finish-load",()=>setTimeout(()=>record(win).catch(error=>{
  fs.writeFileSync(path.join(out,"failed.txt"),String(error.stack));app.exit(1);
}),800)));
require("../desktop/main.cjs");
