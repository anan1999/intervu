// Opt-in real API test: bundled synthetic WAVs only; no device capture.
// node tests/realtime-live-benchmark.cjs <runtime> <ignored-env-file> <receipt.json>
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process'),readline=require('node:readline'),assert=require('node:assert/strict');
const {RealtimeHints}=require('../desktop/realtime.cjs');
(async()=>{
 const runtime=path.resolve(process.argv[2]),root=path.resolve(__dirname,'..');
 const key=require('node:util').parseEnv(fs.readFileSync(process.argv[3],'utf8')).OPENAI_API_KEY;
 assert.ok(key,'Configured key required');
 const profile=JSON.parse(fs.readFileSync(path.join(root,'sample/profile.json'),'utf8'));
 const cues=[],usage=[],errors=[];let origin,child;
 const h=new RealtimeHints({key,...profile,lang:'zh',maxResponses:2,onUsage:e=>usage.push(e),onCue:e=>{cues.push({...e,receivedMs:origin===undefined?null:performance.now()-origin});if(e.status==='error')errors.push(e.text);}});
 const watchdog=setTimeout(()=>{h.close();child?.kill();},90000);
 try{
  await h.open();
  const env={...process.env,HF_HUB_OFFLINE:'1',PYTHONUTF8:'1'};delete env.OPENAI_API_KEY;
  child=spawn(path.join(runtime,'python/python.exe'),['-u','-B',path.join(root,'audio/worker.py'),'fixture','--fixture',path.join(root,'sample/turns.json'),'--model',path.join(runtime,'models/whisper-base'),'--them','en','--me','zh','--realtime'],{env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  child.stderr.resume();
  readline.createInterface({input:child.stdout}).on('line',s=>{const e=JSON.parse(s);if(e.type==='ready')origin=performance.now();if(e.type==='pcm')h.audio(e);if(e.type==='speechActivity')h.activity(e);if(e.type==='segment')h.candidate(e);if(e.type==='error')errors.push(e.message);});
  await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>code===0?resolve():reject(Error('Fixture failed')));});
  const deadline=Date.now()+20000;while(usage.length<2&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));
  const timings=[{ms:0,end:3834},{ms:10700,end:14204}].map(clip=>{
   const run=cues.filter(c=>Math.abs(c.ms-clip.ms)<1000);const first=run.find(c=>c.status==='streaming'&&c.text),done=run.find(c=>c.status==='done');
   return {firstTextAfterEndMs:first?Math.round(first.receivedMs-clip.end):null,completedAfterEndMs:done?Math.round(done.receivedMs-clip.end):null,text:done?.text||null};
  });
  fs.writeFileSync(process.argv[4],JSON.stringify({transport:'paced synthetic WAVs; real Realtime API; not microphone or screen latency',timings,usage,errors,cues},null,2));
  console.log(JSON.stringify({timings,errors},null,2));assert.ok(timings.every(t=>t.text),'Both answers must finish');
 }finally{clearTimeout(watchdog);h.close();child?.stdin.end();}
})().catch(e=>{console.error(String(e.message).replace(/sk-[A-Za-z0-9_-]+/g,'[redacted]'));process.exitCode=1;});
