// Uses a local synthetic SSE server. No API key or microphone is used.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),readline=require('node:readline');
(async()=>{
 let recovering=false,slowAnswers=false;
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const [system,user]=JSON.parse(raw).messages;
  if(!recovering&&user.content.includes('SLOW') || slowAnswers&&!system.content.startsWith('Translate'))return;
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  res.end('data: '+JSON.stringify({choices:[{delta:{content:'Synthetic translation.'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const env={...process.env,INTERVU_DATA:fs.mkdtempSync(path.join(os.tmpdir(),'intervu-translation-'))};delete env.OPENAI_API_KEY;
 const core=spawn(path.resolve(process.argv[2]),[],{env,windowsHide:true,stdio:['pipe','pipe','pipe']});core.stderr.resume();
 const events=[],pending=new Map();let seq=0;
 readline.createInterface({input:core.stdout}).on('line',s=>{const v=JSON.parse(s);if(v.evt)events.push(v);const p=pending.get(v.rid);if(p){pending.delete(v.rid);v.error?p.reject(Error(v.error)):p.resolve(v.value);}});
 const request=(op,data={})=>new Promise((resolve,reject)=>{const rid=++seq;pending.set(rid,{resolve,reject});core.stdin.write(JSON.stringify({op,rid,...data})+'\n');});
 const wait=async predicate=>{const end=Date.now()+24000;while(!predicate()){assert.ok(Date.now()<end,'event timed out');await new Promise(r=>setTimeout(r,30));}};
 try{
  await assert.rejects(request('config',{provider:'openai',model:'fixture',key:'unused-synthetic'}),/Metered API requires explicit opt-in/);
  await request('config',{provider:'local',url:`http://127.0.0.1:${server.address().port}/v1`,model:'fixture'});
  const meeting=await request('start',{title:'Synthetic recovery',resume:'Synthetic',job:'Synthetic',realtime:true});
  const segment=(role,text,ms)=>request('segment',{meeting,role,text,ms,lang:'en'});
  const a=await segment('candidate','SLOW first',0),b=await segment('interviewer','Fast question.',100);
  await wait(()=>events.some(e=>e.evt==='translation'&&e.turn===b));
  const c=await segment('candidate','New answer.',200);
  await wait(()=>events.some(e=>e.evt==='translation'&&e.turn===c));
  assert.ok(events.some(e=>e.evt==='translationUnavailable'&&e.turn===a));
  const d=await segment('candidate','SLOW timeout',300);
  await wait(()=>events.some(e=>e.evt==='translationUnavailable'&&e.turn===d));
  await segment('candidate','SLOW at finish',400);
  const start=Date.now();await request('finish',{meeting});assert.ok(Date.now()-start<3000,'finish must not drain a hung translation queue');
  const doc=await request('get',{meeting});assert.equal(doc.turns.length,5);assert.equal(doc.turns[0].text,'SLOW first');
  assert.deepEqual(doc.turns.map(t=>t.translationStatus),['cancelled','completed','completed','cancelled','cancelled']);
  recovering=true;
  await request('retryTranslation',{meeting,turn:a});
  const retried=(await request('get',{meeting})).turns[0];
  assert.equal(retried.translation,'Synthetic translation.');assert.equal(retried.translationStatus,'completed');

  // Model output is deliberately held open during finish to check cancellation while running and queued.
  const next=await request('start',{resume:'Synthetic',job:'Synthetic',desktopQuestions:true});
  const qs=[];
  for(let i=0;i<3;i++){
   const ms=1000*i,text='How did you check the sample?';
   const turn=await request('segment',{meeting:next,role:'interviewer',lang:'en',ms,text});
   qs.push({meeting:next,questionId:turn,revision:1,attempt:1,turn,sourceTurns:[turn],text,ms,end:ms+500});
  }
  const q=qs[0],mark=(item,status)=>request('questionState',{...item,status});
  assert.equal(await mark(q,'queued'),true);
  assert.equal(await mark(q,'sent'),true);
  const seen=(item,ms)=>request('cueVisible',{meeting:next,questionId:item.questionId,revision:item.revision,attempt:item.attempt,ms});
  assert.equal(await seen(q,650),true);
  assert.equal(await mark(q,'failed'),true);
  assert.equal(await mark(q,'completed'),false);
  assert.equal(await mark({...q,attempt:2},'queued'),true);
  assert.equal((await request('get',{meeting:next})).questions[0].firstVisibleMs,null);
  assert.equal(await seen(q,650),false,'previous attempt cannot change the new attempt timestamp');
  assert.equal(await mark(q,'streaming'),false,'stale attempt must not overwrite retry');
  const correction={...q,revision:2,turn:qs[1].turn,sourceTurns:[q.turn,qs[1].turn],text:qs[1].text,end:1500};
  assert.equal(await mark(correction,'queued'),true);
  assert.equal(await mark({...q,attempt:2},'sent'),false,'superseded revision must not dispatch');
  slowAnswers=true;
  for(const item of [correction,qs[1],qs[2]]){
   assert.equal(await mark(item,'sent'),true);
   await request('suggestTurn',{...item,question:item.text});
  }
  const gap={meeting:next,role:'interviewer',ms:2100,end:2300,reason:'asr_backlog'};
  await request('captureGap',gap);await request('captureGap',gap);
  const stopped=Date.now();await request('finish',{meeting:next});assert.ok(Date.now()-stopped<3000,'finish must cancel running and queued answers');
  const replay=await request('get',{meeting:next});
  assert.equal(replay.questions.length,4);
  assert.ok(replay.questions.every(x=>x.status==='interrupted'));
  assert.deepEqual(replay.questions.find(x=>x.revision===2).sourceTurns,correction.sourceTurns);
  assert.equal(replay.gaps.length,1);assert.equal(replay.gaps[0].reason,'asr_backlog');
  await request('deleteMeeting',{meeting:next});await request('deleteMeeting',{meeting:next});
  assert.ok(!(await request('history')).some(x=>x.id===next));assert.equal((await request('get',{meeting})).turns.length,5);
  console.log('PASS: translation cancellation/timeout/backfill, ledger retry and correction, prompt finish with three pending answers, gap and meeting deletion.');
 }finally{core.stdin.end();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
