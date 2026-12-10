const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {retry,finalReport,markdown}=require('../desktop/practice-review.cjs');
const turn={id:2,role:'candidate',text:'I deleted the first record without checking conflicts.'};
const issue={turnId:2,quote:'without checking conflicts',reasonEn:'Data loss risk.',reasonZh:'可能遺失資料。'};
const card=(text,n=15,criticalIssues=[])=>({criticalIssues,criteria:['relevance','specificity','reasoning','clarity'].map(key=>({key,score:n,turnId:2,quote:text,reasonEn:'Evidence.',reasonZh:'依據。',improveEn:'Check conflicts.',improveZh:'核對衝突。'}))});
test('Each question requires real evidence; critical issues limit reasoning and total',()=>{
 const v={...card(turn.text,20,[issue]),perQuestion:[{turnId:2,scores:{relevance:20,specificity:20,reasoning:20,clarity:20},quote:turn.text,reasonEn:'Risk.',reasonZh:'有風險。',improveEn:'Check.',improveZh:'核對。',criticalIssues:[issue]}]};
 const r=finalReport(JSON.stringify(v),[turn]);assert.equal(r.total,70);assert.equal(r.perQuestion[0].total,70);assert.equal(r.criteria[2].score,10);
 assert.throws(()=>finalReport(JSON.stringify({...v,perQuestion:[]}),[turn]));
 v.perQuestion[0].quote='fabricated';assert.throws(()=>finalReport(JSON.stringify(v),[turn]));
});
test('Retry preserves original, supports negative deltas, rejects stale history and failed evidence',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'intervu-retry-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const uuid=randomUUID(),folder=path.join(root,uuid),file=path.join(folder,'replay.json');await fs.mkdir(folder);
 const original={meeting:{id:'practice:'+uuid,kind:'self',score:{total:60}},turns:[{id:1,role:'interviewer',text:'How did you handle records?',translation:'你當時如何處理紀錄？',intent:'past'},turn]};
 await fs.writeFile(file,JSON.stringify(original));let invalid=false;
 const request=async(_,{evidence})=>JSON.stringify({before:card(evidence.before.text,15),after:card(invalid?'invented':evidence.after.text,10),reasonEn:'Less specific.',reasonZh:'較不具體。'});
 const p={id:original.meeting.id,turnId:2,text:'I do not remember.',previousAttemptId:null};
 const result=await retry(root,p,{request});assert.equal(result.meeting.retries[0].delta,-20);assert.deepEqual(result.turns,original.turns);assert.equal(result.meeting.score.total,60);
 await assert.rejects(retry(root,p,{request}),/history changed/);
 const before=await fs.readFile(file,'utf8');invalid=true;
 await assert.rejects(retry(root,{...p,text:'I would check.',previousAttemptId:result.meeting.retries[0].id},{request}));assert.equal(await fs.readFile(file,'utf8'),before);
 await assert.rejects(retry(root,{...p,id:'practice:../../private'},{request}));
 assert.ok(markdown(result.meeting,false).includes('-20'));assert.ok(markdown(result.meeting,false).includes(turn.text));
});
