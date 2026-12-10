"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const replay=require("../desktop/realtime-audit.cjs");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"desk-audit-"));
const id="0".repeat(32),quote="The median was 42 ms in the baseline and 36 ms in the repeat.";
const doc={meeting:{id,resume:quote},turns:[{role:"interviewer",text:"Did the scheduler cause it?",ms:100}]};
async function main(){
  assert.deepEqual(replay.read(root,id),{cues:[],audit:null});
  assert.throws(()=>replay.read(root,"../outside"));
  const cues=["中位數是 42 毫秒。","It was 42 seconds.","It was 88 ms.","The scheduler caused this.","I did it."];
  cues.forEach((text,i)=>replay.append(root,id,{revision:i+1,ms:100+i,status:"done",text,lang:"zh"}));
  replay.append(root,id,{revision:1,ms:100,status:"done",text:cues[0],lang:"zh"});
  const audit=await replay.audit(root,id,doc,async(op,args)=>{
    assert.equal(op,"auditRealtime"); assert.equal(args.locale,"zh");
    assert.equal(args.evidence.cues[0].transcript[0].text,doc.turns[0].text);
    return JSON.stringify({items:args.evidence.cues.map(c=>({revision:c.revision,verdict:"supported",note:"test",quotes:[c.revision===5?"absent":quote]}))});
  });
  assert.deepEqual(audit.items.map(i=>i.verdict),["supported","uncertain","uncertain","uncertain","uncertain"]);
  assert.deepEqual(audit.items[0].sources,[{quote,start:0,length:quote.length}]);
  assert.deepEqual(audit.items[4].sources,[]);
  assert.deepEqual(replay.read(root,id).audit,audit);
  await assert.rejects(replay.audit(root,id,doc,async()=>JSON.stringify({items:[]})));
  assert.deepEqual(replay.read(root,id).audit,audit);
  // A saved late fragment invalidates the previous verdict, including after reopening the app.
  replay.append(root,id,{revision:5,ms:105,status:"superseded",text:"Actually…",lang:"en"});
  assert.equal(replay.read(root,id).audit,null);
  assert.equal(replay.read(root,id).cues.length,5);
}
main().then(()=>console.log("Passed: durable replay, exact quotes, units, numbers, causal claims, invalid response and older sessions."))
  .catch(e=>{console.error(e);process.exitCode=1;})
  .finally(()=>fs.rmSync(root,{recursive:true,force:true}));
