// Uses a local synthetic SSE server. No API key or microphone is used.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),readline=require('node:readline');
(async()=>{
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const input=JSON.parse(raw).messages[1].content;
  if(input.includes('SLOW'))return; // deliberately never responds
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
  console.log('PASS: independent roles, latest speech priority, 20-second deadline, prompt finish, originals retained.');
 }finally{core.stdin.end();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
