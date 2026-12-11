// Uses a local synthetic SSE server. No API key or microphone is used.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),readline=require('node:readline');
(async()=>{
 let recovering=false,slowAnswers=false;
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const [system,user]=JSON.parse(raw).messages;
  if(!recovering&&user.content.includes('SLOW') || slowAnswers&&!system.content.startsWith('Translate'))return;
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const content=user.content.includes('Check the device clock')?(system.content.includes('JSON object')?'{"translation":"檢查裝置時脈。"}':'This is an untranslated sentence.'):
   user.content.includes('Review false negatives')?(system.content.includes('JSON object')?'{"translation":"檢查漏檢案例。"}':'請檢查假陽性。'):
   user.content.includes('Check the fixture')?'Traditional Chinese:\n檢查夾具。':
   user.content.includes('recommended the payment')?'我建議付款。財政部核准了這筆付款。':
   user.content.includes('2.5')?'量測耗時 25 毫秒。':
   user.content.includes('1,200')?'共 1200 個樣本。':
   user.content.includes('from 80 ms to 40 ms')?'延遲從 40 毫秒變為 80 毫秒。':
   user.content.includes('from 90 ms to 45 ms')?'延遲從 90 毫秒變為 45 毫秒。':
   user.content.includes('15 percent')?'延遲為 15 毫秒。':
   user.content.includes('35 percent')?'比率為百分之 35。':
   user.content.includes('per run')?'每次跑步我都使用相同的輸入。':
   user.content.includes('each run')?(system.content.includes('每輪測試')?'每輪測試我都使用相同的樣本。':'每次跑步我都使用相同的鞋子。'):
   user.content.includes('signed off on the pilot')?'發布負責人核准了飛行員。':
   user.content.includes('approved the pilot')?(system.content.includes('trial rollout')?'營運團隊核准了試行計畫。':'他核准了飛行員。'):
   user.content.includes('licensed pilot')?'她是持照飛行員。':
   user.content.includes('BAD_EN')?'This is an untranslated sentence.':
   user.content.includes('BAD_NOTE')?'The second hearing says「請再說一次」。':'合成譯文。';
  res.end('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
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
  // Cancellation of the old socket and completion of the new translation are independent events.
  await wait(()=>events.some(e=>e.evt==='translationUnavailable'&&e.turn===a));
  const d=await segment('candidate','SLOW timeout',300);
  await wait(()=>events.some(e=>e.evt==='translationUnavailable'&&e.turn===d));
  await segment('candidate','SLOW at finish',400);
  const start=Date.now();await request('finish',{meeting});assert.ok(Date.now()-start<3000,'finish must not drain a hung translation queue');
  const doc=await request('get',{meeting});assert.equal(doc.turns.length,5);assert.equal(doc.turns[0].text,'SLOW first');
  assert.deepEqual(doc.turns.map(t=>t.translationStatus),['cancelled','completed','completed','cancelled','cancelled']);
  recovering=true;
  await request('retryTranslation',{meeting,turn:a});
  const retried=(await request('get',{meeting})).turns[0];
  assert.equal(retried.translation,'合成譯文。');assert.equal(retried.translationStatus,'completed');
  const numeric=await request('start',{title:'Synthetic translation validation',resume:'We tested the pilot devices.',job:'Validation engineer',realtime:true});
  for(const [i,text,status] of [[0,'The delay was 2.5 milliseconds.','failed'],[1,'We used 1,200 samples.','completed'],[2,'BAD_EN','failed'],[3,'BAD_NOTE','failed'],
    [4,'Latency went from 80 ms to 40 ms.','failed'],[5,'Latency went from 90 ms to 45 ms.','completed'],
    [6,'The error rate was 15 percent.','failed'],[7,'The error rate was 35 percent.','completed'],
    [8,'I used the same inputs per run.','failed'],[9,'I used the same samples for each run.','completed'],
    [10,'I wore the same shoes for each run.','completed'],[11,'Operations approved the pilot.','completed'],
    [12,'The release lead signed off on the pilot.','failed'],[13,'She is a licensed pilot.','completed'],[14,'Finance approved the payment.','completed'],[15,'先確認一下，So you signed off on production?','completed'],[16,'I recommended the payment. Finance approved the payment.','completed']]){
   const turn=await request('segment',{meeting:numeric,role:'candidate',lang:'en',ms:i*500,text});
   await wait(()=>events.some(e=>e.turn===turn&&(e.evt==='translation'||e.evt==='translationUnavailable')));
   const row=(await request('get',{meeting:numeric})).turns.find(t=>t.id===turn);
   assert.equal(row.translationStatus,status,text);if(status==='failed')assert.equal(row.translation,'');
   if(i===14)assert.equal(row.translation,'財務部門核准了這筆付款。');
   if(i===15)assert.equal(row.translation,'先確認一下，是你核准正式環境上線的嗎？');
   if(i===16)assert.match(row.translation,/財務部門/);
   if(i===9)assert.match(row.translation,/每輪測試/);
   if(i===10)assert.match(row.translation,/跑步/);
   if(i===11)assert.match(row.translation,/試行/);
   if(i===13)assert.match(row.translation,/飛行員/);
  }
  await request('finish',{meeting:numeric});

  const repaired=await request('start',{title:'Subtitle repair',resume:'Device validation.',job:'Engineer',desktopQuestions:true});
  for(const [text,expected] of [['Check the device clock.','檢查裝置時脈。'],['Review false negatives.','檢查漏檢案例。'],['Check the fixture.','檢查夾具。']]){
   const turn=await request('segment',{meeting:repaired,role:'interviewer',lang:'en',ms:0,text});
   await wait(()=>events.some(e=>e.turn===turn && e.evt==='translation'));
   const row=(await request('get',{meeting:repaired})).turns.find(t=>t.id===turn);
   assert.equal(row.translation,expected);
  }
  await request('finish',{meeting:repaired});

  // Model output is deliberately held open during finish to check cancellation while running and queued.
  const next=await request('start',{resume:'The tenant signed the lease.',job:'Synthetic',desktopQuestions:true});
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
  const directText='Who signed the lease?';
  const directTurn=await request('segment',{meeting:next,role:'interviewer',lang:'en',ms:3500,text:directText});
  const direct={meeting:next,questionId:directTurn,revision:1,attempt:1,turn:directTurn,sourceTurns:[directTurn],text:directText,ms:3500,end:3700};
  await mark(direct,'sent');await request('suggestTurn',{...direct,question:directText});
  const immediate=await request('get',{meeting:next});
  assert.equal(immediate.questions.find(q=>q.questionId===directTurn).answer,'The tenant signed the lease.',
   'a grounded local fact must bypass the blocked model slots');
  const gap={meeting:next,role:'interviewer',ms:2100,end:2300,reason:'asr_backlog'};
  await request('captureGap',gap);await request('captureGap',gap);
  const stopped=Date.now();await request('finish',{meeting:next});assert.ok(Date.now()-stopped<3000,'finish must cancel running and queued answers');
  const replay=await request('get',{meeting:next});
  assert.equal(replay.questions.length,5);
  assert.ok(replay.questions.filter(x=>x.questionId!==directTurn).every(x=>x.status==='interrupted'));
  assert.deepEqual(replay.questions.find(x=>x.revision===2).sourceTurns,correction.sourceTurns);
  assert.equal(replay.gaps.length,1);assert.equal(replay.gaps[0].reason,'asr_backlog');
  await request('deleteMeeting',{meeting:next});await request('deleteMeeting',{meeting:next});
  assert.ok(!(await request('history')).some(x=>x.id===next));assert.equal((await request('get',{meeting})).turns.length,5);
  console.log('PASS: translation cancellation/timeout/backfill, ledger retry and correction, prompt finish with three pending answers, gap and meeting deletion.');
 }finally{core.stdin.end();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
