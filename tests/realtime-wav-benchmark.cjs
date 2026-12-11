"use strict";
// node tests/realtime-wav-benchmark.cjs .build/stage .build/verified-wav
// Append an existing corpus directory to reuse its WAVs. Add --paint to include
// the real Electron renderer and --scenes=english,mixed to select cases.
// Synthetic SAPI -> local capture/Whisper -> Desk's question gate -> canned
// semantic responder -> verified Realtime onCue. No sockets, keys or accounts.
const {spawn,spawnSync}=require("node:child_process"),fs=require("node:fs"),path=require("node:path");
const readline=require("node:readline"),assert=require("node:assert/strict"),crypto=require("node:crypto");
const {RealtimeHints}=require("../desktop/realtime.cjs");
const {InterviewQuestions}=require("../desktop/interview-questions.cjs");
const runtime=path.resolve(process.argv[2]||".build/stage"),out=path.resolve(process.argv[3]||".build/verified-wav");
const options=process.argv.slice(4),existingCorpus=options.find(x=>!x.startsWith("--"));
const sceneFilter=options.find(x=>x.startsWith("--scenes="))?.slice("--scenes=".length).split(",");
const answers={latency:"Latency was 12.5 ms.",owner:"The service owner approved the change.",camera:"I tested the camera in the lab."};
const resume=Object.values(answers).join(" ");
const question=(q,expected,lang,text,gapMs=2500)=>({q,expected,role:"interviewer",lang,text,gapMs});
const candidate=(lang,text,gapMs=2100)=>({q:null,role:"candidate",lang,text,gapMs});
const scenes=[
  {id:"english",language:"en",clips:[question(1,"latency","en","What was the measured latency?"),
    question(2,"owner","en","Who approved the change?"),question(3,"camera","en","How did you test the camera?")]},
  {id:"chinese",language:"zh",clips:[question(1,"camera","zh","請說明你怎麼測試相機。"),
    question(2,"latency","zh","你量到的延遲是多少毫秒？"),question(3,"owner","zh","最後是由誰核准變更的呢？")]},
  {id:"correction",language:"auto",clips:[question(1,"camera","en","Can you tell me about the latency and"),
    question(1,"camera","en","Actually, how did you test the camera?",250),
    question(2,"owner","zh","關於相機的測試，我想問的是"),question(2,"owner","zh","我改問，最後是由誰核准變更的呢？",350)]},
  {id:"overlap",language:"auto",clips:[candidate("en","I am still explaining the camera testing procedure."),
    question(1,"owner","en","Who approved the change?",-900),candidate("zh","我還在說明測試相機的流程。"),
    question(2,"latency","zh","你量到的延遲是多少毫秒？",-1100)]},
  {id:"mixed",language:"auto",clips:[question(1,"camera","zh","我想了解的是"),
    question(1,"camera","en","How did you test the camera?",100),
    question(2,"latency","en","Let me rephrase the question."),
    question(2,"latency","zh","你量到的延遲是多少毫秒？",120)]}
];
const env={...process.env,HF_HUB_OFFLINE:"1",PYTHONUTF8:"1"};
for(const key of ["OPENAI_API_KEY","CODEX_API_KEY","CODEX_ACCESS_TOKEN"])delete env[key];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function reply(questionText){
  const corrected=questionText.split(/actually|我改問|我改问/iu).at(-1);
  if(/approv|authoriz|核准|批准|核可|核準|誰|谁/iu.test(corrected))return answers.owner;
  if(/latency|delay|延遲|延迟|毫秒/iu.test(corrected))return answers.latency;
  if(/camera|相機|相机/iu.test(corrected))return answers.camera;
  return "Could you repeat the question?";
}
async function run(scene){
  const marks=[],rows=[],requests=[],visible=[],warnings=[],paints=[],inflight=new Set();
  const sink=options.includes("--paint")?await require("./wav-paint-sink.cjs").createPaintSink({
    scene,out,resume,onPaint:e=>{paints.push(e);}
  }):null;
  let next=0;
  const h=new RealtimeHints({verifiedTurns:true,lang:"en",resume,job:"Engineer",
    onCue:e=>{
      if(e.status==="streaming"||e.status==="done")visible.push({...e,received:performance.now()});
      sink?.send({...e,evt:"realtimeCue"});
    }});
  h.ready=true;
  h.ws={close(){},send(raw){
    const e=JSON.parse(raw);
    if(e.type!=="response.create")return;
    const questionText=e.response.input.at(-1).content[0].text;
    const revision=e.response.metadata.revision,id="mock-"+revision;
    requests.push({questionText,revision,turn:h.latest().question.turn,at:performance.now()});
    const task=(async()=>{
      h.handle({type:"response.created",response:{id,metadata:{revision}}});
      const result=reply(questionText);
      // Fixed synthetic transport delay. The text router sees the actual ASR
      // question only; reference labels are used solely by the scorer below.
      await wait(10);
      const mid=Math.floor(result.length/2);
      h.handle({type:"response.output_text.delta",response_id:id,delta:result.slice(0,mid)});
      await wait(10);
      h.handle({type:"response.output_text.delta",response_id:id,delta:result.slice(mid)});
      h.handle({type:"response.done",response:{id,status:"completed"}});
    })();inflight.add(task);task.finally(()=>inflight.delete(task));
  }};
  const gate=new InterviewQuestions(q=>{
    sink?.send({evt:"questionReady",turn:q.turn,questionId:q.questionId,revision:q.revision});
    h.confirmed(q);
  });
  const fixture=path.join(out,scene.id+".json");fs.writeFileSync(fixture,JSON.stringify(scene));
  const child=spawn(path.join(runtime,"python","python.exe"),["-u","-B",path.join(__dirname,"realtime-wav-device.py"),
    path.join(runtime,"models","whisper-base"),fixture],{env,windowsHide:true,stdio:["pipe","pipe","pipe"]});
  const timer=setTimeout(()=>child.kill(),120000);
  let err="";
  child.stderr.on("data",d=>{err=(err+d.toString()).slice(-2000);});
  readline.createInterface({input:child.stdout}).on("line",line=>{
    const e=JSON.parse(line);
    if(e.type==="reference")marks.push({...e,received:performance.now()-e.elapsedMs});
    if(e.type==="fixtureFinished")child.stdin.end("\n");
    if(e.type==="speechActivity"){gate.activity(e);sink?.send({...e,evt:"audio"});}
    if(["clipEmpty","clipPending","gap"].includes(e.type)){gate.clip(e);if(e.type==="gap")sink?.send({...e,evt:"audio"});}
    if(e.type==="warning"||e.type==="error")warnings.push(e.message);
    if(e.type==="pcm")h.audio(e);
    if(e.type==="segment"){
      const row={...e,turn:++next};rows.push(row);sink?.send({...row,evt:"segment"});h.candidate(row);gate.segment(row);
    }
  });
  try{
    const code=await new Promise((res,rej)=>{child.on("error",rej);child.on("exit",res);});
    if(code!==0)throw Error("Synthetic worker stopped: "+err);
    await wait(650);await Promise.all(inflight);
  }finally{clearTimeout(timer);h.close();gate.close();await sink?.close();}
  const trace={scene:scene.id,requests,rows,visible,warnings,marks};
  trace.results=score(trace,scene);
  if(sink){
    trace.paints=paints.map(p=>({...p,turn:p.turn??visible.find(c=>c.revision===p.revision)?.turn}));
    trace.paintResults=score({...trace,visible:trace.paints},scene);
  }
  return trace;
}
function score({marks,rows,requests,visible},scene){
  const ends=marks.filter(e=>e.mark==="end"&&e.role==="interviewer");
  const starts=marks.filter(e=>e.mark==="start"&&e.role==="interviewer");
  function label(cue){
    const row=rows.find(r=>r.turn===cue.turn);
    if(!row)return;
    // An ASR segment can contain both clauses of a corrected question.
    // Correlate its acoustic span with the last interviewer clip it covers.
    return ends.filter(m=>m.audioMs>=row.ms-100&&m.audioMs<=row.endMs+200)
      .sort((a,b)=>b.audioMs-a.audioMs)[0]?.q;
  }
  const results=[];
  for(const q of new Set(ends.map(m=>m.q))){
    const end=ends.filter(m=>m.q===q).at(-1);
    const expected=scene.clips.find(c=>c.q===q).expected;
    const nextStart=starts.find(m=>m.q>q);
    const associated=visible.filter(c=>label(c)===q);
    const firstContent=associated.find(c=>c.text);
    const late=!!(firstContent&&nextStart&&firstContent.received>=nextStart.received);
    const matches=associated.filter(c=>c.received<(nextStart?.received??Infinity));
    const good=matches.find(c=>c.text===answers[expected] && c.received>=end.received);
    const eventual=associated.find(c=>c.text===answers[expected] && c.received>=end.received);
    results.push({q,expected,ms:good?Math.round(good.received-end.received):null,
      eventualMs:eventual?Math.round(eventual.received-end.received):null,
      early:matches.some(c=>c.received<end.received),wrong:matches.some(c=>c.text!==answers[expected]),late,
      noDispatch:!requests.some(c=>label(c)===q)});
  }
  const expectedCount=new Set(scene.clips.filter(c=>c.q).map(c=>c.q)).size;
  assert.equal(results.length,expectedCount,"Missing acoustic markers");
  return results;
}
function stats(results){
  const times=results.map(r=>r.ms).filter(v=>v!==null).sort((a,b)=>a-b);
  const eventual=results.map(r=>r.eventualMs).filter(Number.isFinite).sort((a,b)=>a-b);
  const percentile=(values,p)=>values.length?values[Math.ceil(values.length*p)-1]:null;
  return {total:results.length,correct:times.length,missed:results.length-times.length,early:results.filter(r=>r.early).length,
    noDispatch:results.filter(r=>r.noDispatch).length,wrongOrStale:results.filter(r=>r.wrong||r.late).length,
    wrong:results.filter(r=>r.wrong).length,late:results.filter(r=>r.late).length,
    p50Ms:percentile(times,.5),p95Ms:percentile(times,.95),eventualCorrect:eventual.length,
    eventualMeanMs:eventual.length?Math.round(eventual.reduce((sum,v)=>sum+v,0)/eventual.length):null,
    eventualP50Ms:percentile(eventual,.5),eventualP95Ms:percentile(eventual,.95)};
}
async function main(){
  fs.mkdirSync(out,{recursive:true});const speech=[];
  const selected=scenes.filter(s=>!sceneFilter||sceneFilter.includes(s.id));
  if(!selected.length)throw Error("No scenes selected");
  const corpus=existingCorpus?path.resolve(existingCorpus):null;
  const generated=[];
  for(const scene of selected)scene.clips.forEach((c,i)=>{
    const name=scene.id+"-"+i+".wav";c.seq=i;
    if(corpus && fs.existsSync(path.join(corpus,name)))c.path=path.join(corpus,name);
    else{c.path=path.join(out,name);generated.push(c);}
    speech.push(c);
  });
  const manifest=path.join(out,"synthetic-speech.json");fs.writeFileSync(manifest,JSON.stringify(generated));
  if(generated.length){
    const tts=spawnSync("powershell.exe",["-NoProfile","-NonInteractive","-File",path.join(__dirname,"realtime-wav-fixtures.ps1"),manifest],
      {env,encoding:"utf8",windowsHide:true,timeout:60000});
    if(tts.status!==0)throw Error("Synthetic fixture generation failed: "+(tts.stderr||tts.error));
  }
  const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const paintFiles=options.includes("--paint")?["./wav-paint-sink.cjs","./wav-paint-window.cjs","../desktop/renderer.js",
    "../desktop/desk.css","../desktop/live-cues.js","../desktop/index.html"]:[];
  const artifacts=Object.fromEntries([...speech.map(c=>c.path),path.join(runtime,"models/whisper-base/model.bin"),
    ...[...paintFiles,"../audio/worker.py","../audio/streaming.py","../desktop/realtime.cjs",
    "../desktop/realtime-guard.cjs","../desktop/interview-questions.cjs","./realtime-wav-device.py","./realtime-wav-benchmark.cjs"]
    .map(p=>path.join(__dirname,p))].map(p=>[path.basename(p),sha(p)]));
  const runs=[];
  for(const scene of selected){
    const result=await run(scene);runs.push(result);
    const paints=options.includes("--paint")?stats(runs.flatMap(r=>r.paintResults)):null;
    fs.writeFileSync(path.join(out,"result.json"),JSON.stringify({scope:"Paced dual-track WAVs and live CPU ASR, no shared microphone, real cloud or physical devices. Times use performance.now() at parent receipt of final audible 10ms frame marker (corrected for position within 50ms packet) and complete verified first sentence. For paint runs, DOM text is sampled after two animation frames, reported over local IPC; the existing reading lock stays on.",artifacts,runs,overall:stats(runs.flatMap(r=>r.results)),paints},null,2));
    console.log(scene.id,JSON.stringify(stats(result.results)));
    if(result.paintResults)console.log(scene.id+"-paint",JSON.stringify(stats(result.paintResults)));
  }
  console.log("overall",JSON.stringify(stats(runs.flatMap(r=>r.results))));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={score,stats,scenes};
