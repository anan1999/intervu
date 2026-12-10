// Explicitly opt-in: runs real Codex calls and Windows TTS using synthetic material.
// node tests/interview-integration.cjs <core.exe> <output-directory>
const fs=require('node:fs/promises'),path=require('node:path'),{spawn}=require('node:child_process'),readline=require('node:readline'),assert=require('node:assert/strict');
const {handle,scoreMarkdown}=require('../desktop/self-practice.cjs');
const {translateQuestion}=require('../desktop/question-consistency.cjs');
const {read}=require('../desktop/rehearsal.cjs');
(async()=>{
 const root=path.resolve(process.argv[3]);await fs.mkdir(root,{recursive:true});
 const env={...process.env,INTERVU_DATA:path.join(root,'core-data')};delete env.OPENAI_API_KEY;
 const child=spawn(path.resolve(process.argv[2]),[],{env,windowsHide:true,stdio:['pipe','pipe','pipe']});
 const pending=new Map(),calls=[];let id=0;child.stderr.resume();
 readline.createInterface({input:child.stdout}).on('line',line=>{let v;try{v=JSON.parse(line);}catch{return;}const p=pending.get(v.rid);if(p){pending.delete(v.rid);v.error?p.reject(Error(v.error)):p.resolve(v.value);}});
 const timer=setTimeout(()=>child.kill(),600000);
 child.on('exit',()=>{for(const p of pending.values())p.reject(Error('Core exited'));});
 const request=(op,data={})=>{const rid=++id,start=Date.now();return new Promise((resolve,reject)=>{pending.set(rid,{resolve,reject});child.stdin.write(JSON.stringify({op,rid,configured:true,...data})+'\n');}).then(v=>{calls.push({op,ms:Date.now()-start});console.log(JSON.stringify(calls.at(-1)));return v;});};
 try{
  await request('config',{provider:'codex',url:'',model:'',effort:'low'});
  const translations=[];
  for(const question of ['How did you handle duplicate invoice IDs?','What would you do if two invoices had different amounts?','What will you check before the next release?'])translations.push({question,...await translateQuestion(request,question,'')});
  await fs.writeFile(path.join(root,'translations.json'),JSON.stringify(translations,null,2));
  const run=(op,p={})=>handle(op,p,{root:path.join(root,'rehearsals'),request});
  let d=await run('selfBegin',{title:'Synthetic interview upgrade validation',resume:'I built a Python CSV import pipeline and compared row counts. I checked duplicate invoice IDs but have not measured business impact.',job:'Data engineer responsible for reliable ingestion, data quality and safe release checks.',targetRounds:2});
  const speech=[];for(const lang of ['en','zh'])speech.push(await run('selfSpeak',{uuid:d.uuid,round:d.round,lang}));
  d=await run('selfConfirm',{uuid:d.uuid,round:d.round,text:'我當時比較匯入前後筆數，也檢查重複發票編號。我直接刪除重複編號，只留第一筆，沒有核對金額，也沒有備份。'});
  const finished=await run('selfConfirm',{uuid:d.uuid,round:d.round,text:'我當時沒有進一步確認，覺得編號相同就可以刪除；沒有檢查其他欄位，也沒有保留可復原的原始資料。'});
  let doc=await read(path.join(root,'rehearsals'),finished.id);assert.equal(doc.meeting.score.perQuestion.length,2);
  const before=JSON.stringify(doc.turns);
  await run('selfRetry',{id:finished.id,turnId:4,previousAttemptId:null,text:'當時我確實沒有做進一步確認，這個做法有資料遺失風險。我還沒有實作修正；下一步會先保留原始資料，把重複編號隔離，核對金額、日期及來源，請業務確認衝突，再決定合併或保留，並保存變更紀錄與回復方式。'});
  doc=await read(path.join(root,'rehearsals'),finished.id);assert.equal(JSON.stringify(doc.turns),before);assert.equal(doc.meeting.retries.length,1);
  assert.equal(doc.meeting.retries[0].delta,doc.meeting.retries[0].after.total-doc.meeting.retries[0].before.total);
  const receipt={translations,calls,speech: speech.map(s=>({lang:s.lang,file:s.file})),meeting:doc.meeting,turns:doc.turns};
  await fs.writeFile(path.join(root,'receipt.json'),JSON.stringify(receipt,null,2));
  await fs.writeFile(path.join(root,'review.md'),scoreMarkdown(doc.meeting.score)+require('../desktop/practice-review.cjs').markdown(doc.meeting,false));
  console.log(JSON.stringify({saved:true,id:finished.id,score:doc.meeting.score.total,criticalIssues:doc.meeting.score.criticalIssues.length,delta:doc.meeting.retries[0].delta}));
 }finally{clearTimeout(timer);child.stdin.end();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
