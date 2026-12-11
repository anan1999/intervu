"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {RealtimeHints}=require("../desktop/realtime.cjs");
const {append,read,audit,remove}=require("../desktop/realtime-audit.cjs");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");

const qa={questionId:6,revision:2,attempt:3,sourceTurns:[6,9],turn:9,ms:123,end:940,
  text:"我改問，what was the latency?"};
function fixture(opts={}){
  const sent=[],cues=[],saved=[];
  const h=new RealtimeHints({resume:"I designed a hinge. 延遲為 4.25 毫秒。 Accuracy was 92%.",
    lang:"en",verifiedTurns:true,onCue:e=>cues.push(e),onSave:e=>saved.push(e),...opts});
  h.ready=true;h.ws={send:s=>sent.push(JSON.parse(s)),close(){}};
  const begin=(id,q=qa)=>{
    assert.ok(h.confirmed(q));
    h.handle({type:"response.created",response:{id,metadata:{revision:String(h.revision)}}});
  };
  const delta=(id,delta)=>h.handle({type:"response.output_text.delta",response_id:id,delta});
  const done=id=>h.handle({type:"response.done",response:{id,status:"completed",usage:{output_tokens:7}}});
  return {sent,cues,saved,h,begin,delta,done};
}

test("only verified sentences reach the first paint and replay, including split decimal and bilingual source",()=>{
  const {h,cues,saved,begin,delta,done}=fixture({initialRevision:20});
  begin("a");
  delta("a","Latency was 4.");assert.equal(cues.at(-1).status,"listening");
  delta("a","25 ms.");assert.equal(cues.at(-1).text,"Latency was 4.25 ms.");
  delta("a"," I designed a");assert.equal(cues.at(-1).text,"Latency was 4.25 ms.");
  delta("a"," hinge.");done("a");
  assert.equal(saved.length,1);
  assert.deepEqual(saved[0],{revision:21,ms:123,lang:"en",questionId:6,questionRevision:2,attempt:3,
    sourceTurns:[6,9],turn:9,directionZh:"先核對數值、單位與量測條件。",sources:[
      {start:20,length:12,quote:"延遲為 4.25 毫秒。"},{start:0,length:19,quote:"I designed a hinge."}],
    status:"done",text:"Latency was 4.25 ms. I designed a hinge."});
  h.close();
});

test("wrong language, actor, metric, unit, rounded or invented value and unsupported cause never reach the reader",()=>{
  for(const line of ["我提升了99%。","Latency was 92%.","Accuracy was 4.25 ms.","Accuracy was 92 ms.","Accuracy was 92%.",
    "Latency was 4.3 ms.","Latency was 4.250 ms.","We designed a hinge.","The release caused the difference.",
    "I was the sole owner.","I cannot confirm the cause, but the release caused the difference.","I improved accuracy by ninety percent."]){
    const {cues,saved,begin,delta,done}=fixture();
    begin("q");for(const char of line)delta("q",char);
    done("q");
    assert.deepEqual(cues.filter(e=>["streaming","done"].includes(e.status)),[],line);
    assert.equal(cues.at(-1).status,"error");assert.equal(cues.at(-1).questionId,qa.questionId);
    assert.equal(saved.length,0);
  }
});

test("clean first sentence remains available when later material is unsupported, but revision fails",()=>{
  const {cues,saved,begin,delta,done}=fixture();begin("r");
  delta("r","The measurements alone do not establish a cause. ");
  delta("r","Latency was 400 ms.");done("r");
  assert.equal(saved[0].status,"interrupted");
  assert.equal(saved[0].text,"The measurements alone do not establish a cause.");
  assert.ok(!cues.some(e=>e.text.includes("400")));assert.equal(cues.at(-1).status,"error");
});

test("correction, superseded answer, send failure, closing and cap report their own question IDs",()=>{
  const calls=[],usage=[];
  const {h,cues,sent,begin,delta,done}=fixture({maxResponses:2,onDispatch:m=>calls.push(m),onUsage:(u,m)=>usage.push(m)});
  begin("old");const correction={...qa,revision:3,attempt:1,ms:1500};
  assert.equal(h.confirmed(correction),true);
  assert.ok(cues.some(e=>e.status==="interrupted"&&e.questionRevision===2&&e.attempt===3));
  delta("old","It never appears.");done("old");
  assert.equal(usage[0].questionRevision,2);
  h.handle({type:"response.created",response:{id:"new",metadata:{revision:"2"}}});
  delta("new","I designed a hinge.");done("new");
  assert.ok(!cues.some(e=>e.text.includes("never appears")));
  assert.equal(h.confirmed({...qa,questionId:77}),false);assert.equal(cues.at(-1).questionId,77);
  assert.equal(h.confirmed(qa),false);assert.equal(calls.length,2);
  assert.equal(sent.filter(e=>e.type==="response.create").length,2);
  const dropped=fixture();dropped.begin("active");dropped.h.close();
  assert.equal(dropped.cues.at(-1).status,"interrupted");
  const broken=fixture();broken.h.ws.send=()=>{throw Error("closed");};
  assert.equal(broken.h.confirmed(qa),false);
  assert.equal(broken.cues.at(-1).questionId,qa.questionId);
});

test("replay links multi-part question by source IDs even if another interviewer spoke at the same time",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"desk-verified-")),id="7".repeat(32);
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const cue={revision:11,ms:100,lang:"en",text:"I designed a hinge.",status:"done",questionId:6,
    questionRevision:2,attempt:1,sourceTurns:[6,9],turn:9,sources:[]};
  append(root,id,cue);
  const turns=[{id:5,ms:100,role:"interviewer",text:"Another question."},{id:6,ms:100,role:"interviewer",text:"Earlier clause."},
    {id:9,ms:450,role:"interviewer",text:"Actually, what did you design?"}];
  const doc={meeting:{id,resume:cue.text},turns,questions:[{questionId:6,revision:2,text:qa.text}]};
  await audit(root,id,doc,async(_,args)=>{
    const item=args.evidence.cues[0];
    assert.deepEqual(item.transcript.filter(t=>t.questionSource).map(t=>t.id),[6,9]);
    assert.equal(item.question,qa.text);return JSON.stringify({items:[{revision:11,verdict:"supported",note:"OK",quotes:[cue.text]}]});
  });
  assert.deepEqual(read(root,id).cues[0].sourceTurns,[6,9]);remove(root,id);remove(root,id);
  assert.deepEqual(read(root,id),{cues:[],audit:null});
});
test("spoken and grounded text share the same context, number, unit and translation cases",()=>{
  const {checkedSpoken,evidenceLines}=require("../desktop/realtime-guard.cjs");
  for(const c of require("./grounding-cases.json")){
    const lang=/[\u3400-\u9fff]/u.test(c.say)?"zh":"en";
    const result=checkedSpoken(c.say,lang,evidenceLines(c.source),true);
    assert.equal(result.text===c.say,c.ok,JSON.stringify(c));
    if(c.ok)assert.equal(result.sources[0].quote,c.source);
  }
});
