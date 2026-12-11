"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {InterviewQuestions}=require("../desktop/interview-questions.cjs");
const {RealtimeHints}=require("../desktop/realtime.cjs");

const q=(turn,ms,text)=>({turn,ms,end:ms+250,questionId:turn,revision:1,text});
function fixture(options={}){
  const sent=[],cues=[],usage=[];
  const hints=new RealtimeHints({verifiedTurns:true,lang:"en",resume:"Synthetic fixture.",job:"",
    onCue:e=>cues.push(e),onUsage:(u,e)=>usage.push([u,e]),...options});
  hints.ws={send:x=>sent.push(JSON.parse(x)),close(){}};hints.ready=true;
  return {hints,sent,cues,usage};
}
test("corrected question retains intervening answer and references only replacement audio",()=>{
  const {hints,sent}=fixture();
  const gate=new InterviewQuestions(question=>hints.confirmed(question));
  for(const [ms,id] of [[100,"old"],[1240,"new"]]){
    hints.handle({type:"input_audio_buffer.speech_started",audio_start_ms:ms,item_id:id});
    hints.handle({type:"input_audio_buffer.committed",item_id:id});
  }
  const old={role:"interviewer",text:"How did you run power tests?",ms:100,endMs:500,turn:1};
  hints.candidate(old);gate.segment(old);gate.flush();
  hints.handle({type:"response.created",response:{id:"1",metadata:{revision:"1"}}});
  hints.candidate({role:"candidate",ms:720,text:"I used the prototype."});
  gate.segment({role:"interviewer",ms:1250,endMs:1900,turn:3,text:"Actually, how did you verify latency?"});
  gate.flush();hints.handle({type:"response.done",response:{id:"1",status:"cancelled"}});
  const input=sent.filter(e=>e.type==="response.create").at(-1).response;
  assert.match(input.instructions,/I used the prototype/);assert.doesNotMatch(input.instructions,/run power tests/);
  assert.deepEqual(input.input.filter(x=>x.type==="item_reference").map(x=>x.id),["new"]);
  gate.close();hints.close();
});
for(const missing of ["created","done","total"]){
  test(`a missing ${missing} event cannot block the next question or overwrite it with late text`,t=>{
    t.mock.timers.enable({apis:["setTimeout"]});
    const {hints,sent,cues,usage}=fixture({ackMs:20,idleMs:30,totalMs:60});
    hints.confirmed(q(1,100,"Why?"));
    const ack=()=>hints.handle({type:"response.created",response:{id:"old",metadata:{revision:"1"}}});
    if(missing!=="created")ack();
    if(missing==="total"){
      for(let i=0;i<3;i++){
        t.mock.timers.tick(15);
        hints.handle({type:"response.output_text.delta",response_id:"old",delta:"text "});
      }
    }
    t.mock.timers.tick(missing==="created"?21:missing==="done"?31:16);
    assert.equal(cues.at(-1).status,"error");assert.equal(cues.at(-1).questionId,1);
    assert.equal(hints.confirmed(q(2,2000,"What did you learn?")),true);
    assert.equal(sent.filter(x=>x.type==="response.create").length,2);
    if(missing==="created")ack();
    hints.handle({type:"response.output_text.delta",response_id:"old",delta:"Stale answer."});
    hints.handle({type:"response.done",response:{id:"old",metadata:{revision:"1"},usage:{total_tokens:9}}});
    assert.equal(usage[0][1].questionId,1);assert.equal(usage.length,1);
    assert.equal(cues.at(-1).questionId,2);assert.ok(!cues.some(e=>e.text.includes("Stale")));
    hints.close();
  });
}
test("a newer queued question dispatches at the old request deadline",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const {hints,sent,cues}=fixture({ackMs:20,totalMs:100});
  hints.confirmed(q(1,100,"Why?"));hints.confirmed(q(2,300,"What did you learn?"));
  assert.equal(sent.filter(x=>x.type==="response.create").length,1);
  t.mock.timers.tick(21);
  assert.equal(sent.filter(x=>x.type==="response.create").length,2);
  assert.equal(cues.at(-1).questionId,2);assert.equal(cues.at(-1).status,"listening");
  hints.close();
});
test("resumed audio after a source outage references the correct local question",()=>{
  const {hints,sent}=fixture();
  const pcm=Buffer.alloc(2400).toString("base64"); // 50 ms per packet
  for(const [start,id,server] of [[0,"old",0],[8000,"new",50]]){
    hints.audio({role:"interviewer",ms:start,pcm});
    hints.handle({type:"input_audio_buffer.speech_started",item_id:id,audio_start_ms:server});
    hints.handle({type:"input_audio_buffer.committed",item_id:id});
  }
  hints.confirmed(q(2,8000,"What happened next?"));
  assert.deepEqual(sent.at(-1).response.input.filter(x=>x.type==="item_reference").map(x=>x.id),["new"]);
  hints.close();
});
