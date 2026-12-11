"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {InterviewQuestions}=require("../desktop/interview-questions.cjs");
const {RealtimeHints}=require("../desktop/realtime.cjs");

function interview(t){
  t.mock.timers.enable({apis:["setTimeout"]});
  const sent=[],questions=[],cues=[],spend=[];
  const h=new RealtimeHints({lang:"en",resume:"Synthetic evidence.",verifiedTurns:true,
    onDispatch:e=>spend.push(e),onCue:e=>cues.push(e)});
  h.ws={send:json=>sent.push(JSON.parse(json)),close(){}};h.ready=true;
  const gate=new InterviewQuestions(q=>{questions.push(q);h.confirmed(q);},20,90);
  t.after(()=>{gate.close();h.close();});
  const row=(role,ms,endMs,text,turn)=>{
    const segment={role,ms,endMs,text,turn};
    h.candidate(segment);gate.segment(segment);
  };
  const pending=()=>{
    gate.activity({role:"candidate",ms:690,active:true});
    gate.clip({role:"candidate",ms:600,type:"clipPending"});
    gate.activity({role:"candidate",ms:1200,active:false});
  };
  return {h,gate,sent,cues,spend,questions,row,pending};
}
for(const question of ["How did you verify that?","你剛才提到的方法怎麼驗證？"]){
  test("late candidate ASR is available when a referential question is dispatched: "+question,t=>{
    const {row,pending,sent,questions}=interview(t);
    row("candidate",50,300,"We first discussed a calibration fixture.",1);pending();
    row("interviewer",1600,2000,question,3);t.mock.timers.tick(21);
    assert.equal(sent.length,0);
    row("candidate",600,1210,"I switched to measuring tail latency.",2);
    assert.equal(questions.length,1);assert.equal(questions[0].contextCutoffMs,2000);
    const prompt=sent[0].response.instructions;
    assert.match(prompt,/I switched to measuring tail latency/);
    assert.ok(prompt.indexOf("I switched to measuring tail latency")<prompt.indexOf(question));
    t.mock.timers.tick(150);assert.equal(questions.length,1);
  });
}
test("an independent question dispatches immediately while candidate ASR is pending",t=>{
  const {row,pending,sent}=interview(t);
  pending();row("interviewer",1600,2000,"What was the median latency?",3);
  t.mock.timers.tick(21);assert.equal(sent.length,1);
});
test("timeout clarifies once without provider spend or stale candidate evidence",t=>{
  const {row,pending,sent,cues,spend,questions}=interview(t);
  row("candidate",50,300,"Earlier unrelated secret measurement.",1);pending();
  row("interviewer",1600,2000,"Why did you choose it?",3);
  t.mock.timers.tick(21);t.mock.timers.tick(91);
  assert.equal(sent.length,0);assert.equal(spend.length,0);
  assert.equal(questions[0].contextPending,true);assert.match(cues.at(-1).text,/clarify/);
  row("candidate",600,1300,"Late answer.",2);assert.equal(questions.length,1);
});
test("a named approval can bypass pending ASR only with independent evidence",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  for(const [question,verified,expectFast] of [
    ["我改问 Going back to the pilot, who approved that?",true,true],
    ["Going back to the pilot, who approved that?",false,false],
    ["Who approved that?",true,false],
    ["Given what I just said, going back to the pilot, who approved that?",true,false]
  ]){
    const sent=[];
    const gate=new InterviewQuestions(q=>sent.push(q),20,90,async()=>verified);
    gate.clip({role:"candidate",ms:80,type:"clipPending"});
    gate.segment({role:"interviewer",ms:100,endMs:400,turn:2,text:question});
    gate.flush();await Promise.resolve();
    assert.equal(sent.length,Number(expectFast),question);
    t.mock.timers.tick(100);assert.equal(sent.length,1);
    assert.equal(!!sent[0].contextPending,!expectFast);
    gate.close();
  }
});
test("failed candidate audio does not become prior evidence",t=>{
  const {row,pending,sent,gate,questions}=interview(t);
  pending();row("interviewer",1600,2000,"Could you explain that?",3);t.mock.timers.tick(21);
  gate.clip({role:"candidate",ms:600,endMs:1200,type:"gap",reason:"asr_failed"});
  assert.equal(questions[0].contextPending,true);assert.equal(sent.length,0);
});
test("an utterance which continues beyond the question cutoff cannot resolve its referent",t=>{
  const {row,pending,sent,questions}=interview(t);
  pending();row("interviewer",1600,2000,"Could you explain that?",3);t.mock.timers.tick(21);
  row("candidate",600,2700,"Further information after the question.",2);
  assert.equal(questions[0].contextPending,true);assert.equal(sent.length,0);
});
test("new speech starting inside the question is excluded even when its ASR arrives first",t=>{
  const {row,sent}=interview(t);
  row("candidate",500,1500,"I measured jitter.",1);
  row("candidate",1700,1950,"Later interruption.",2);
  row("interviewer",1600,2000,"How did you measure it?",3);t.mock.timers.tick(21);
  assert.match(sent[0].response.instructions,/I measured jitter/);
  assert.doesNotMatch(sent[0].response.instructions,/Later interruption/);
});
