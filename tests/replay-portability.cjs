"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const os=require("node:os"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const {history,sortHistory}=require("../desktop/rehearsal.cjs");
const {filename,markdown}=require("../desktop/replay-export.cjs");

test("one broken index recovers from replay, a second broken session stays isolated; dates interleave",async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"intervu-history-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const recover=rootId(),lost=rootId(),ok=rootId();
  function rootId(){return randomUUID();}
  const make=(id,day)=>({id:"practice:"+id,title:id,at:"2026-12-"+day+"T00:00:00Z",status:"saved",kind:"self"});
  for(const id of [recover,lost,ok])await fs.mkdir(path.join(root,id));
  await fs.writeFile(path.join(root,recover,"index.json"),"{");
  await fs.writeFile(path.join(root,recover,"replay.json"),JSON.stringify({meeting:make(recover,"06"),turns:[]}));
  await fs.writeFile(path.join(root,ok,"index.json"),JSON.stringify(make(ok,"01")));
  const damaged=[],list=await history(root,id=>damaged.push(id));
  const all=sortHistory([...list,{id:"live",at:"2026-12-04T04:32:00Z"},{id:"legacy",at:null}]);
  assert.deepEqual(all.map(o=>o.id),["practice:"+recover,"live","practice:"+ok,"legacy"]);
  assert.deepEqual(damaged.sort(),["practice:"+lost,"practice:"+recover].sort());
  assert.equal(await fs.readFile(path.join(root,recover,"index.json"),"utf8"),"{");
});

test("export preserves revisions, selected hints, their evidence and audit without leaking excluded sections",()=>{
  const cv="I designed a hinge.",source={start:0,length:cv.length,quote:cv};
  const doc={meeting:{id:"practice:"+randomUUID(),at:"2026-12-03T10:00:00Z",title:"Synthetic",resume:cv,summary:"Summary here"},
    turns:[{id:3,role:"candidate",ms:10,text:"Candidate words."}],gaps:[{role:"candidate",ms:40,end:90,reason:"drop"}],
    questions:[{questionId:3,revision:2,attempt:1,turn:4,sourceTurns:[3,4],ms:100,end:400,firstVisibleMs:650,
      text:"Corrected question",status:"completed",answer:"Stored verified answer.",sources:[source]}],
    cues:[{revision:8,questionId:3,questionRevision:2,attempt:1,ms:110,status:"interrupted",text:"Partly shown hint.",sources:[source]}],
    audit:{items:[{revision:8,verdict:"revise",note:"Review the claim.",sources:[source,{...source,start:100}]}]}};
  for(const en of [true,false]){
    const full=markdown(doc,en);
    for(const v of ["Candidate words.","Summary here","drop","Corrected question","250 ms","Stored verified answer.","Partly shown hint.","Review the claim.",cv])
      assert.ok(full.includes(v),v);
    const trimmed=markdown(doc,en,{hints:false,revisions:false,audit:false,sources:false});
    for(const v of ["Corrected question","250 ms","Stored verified answer.","Partly shown hint.","Review the claim.",cv])assert.ok(!trimmed.includes(v),v);
    assert.ok(trimmed.includes("Candidate words."));
    assert.ok(!full.includes("[100,"));
  }
  const name=filename(doc.meeting);
  assert.match(name,/^intervu-2026-12-03-[0-9a-f-]+\.md$/);
  assert.notEqual(name,filename({...doc.meeting,id:"practice:"+randomUUID()}));
});
