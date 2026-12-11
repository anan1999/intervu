"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {InterviewQuestions}=require("../desktop/interview-questions.cjs");
const {QuestionSession}=require("../desktop/question-session.cjs");
const {authorizeText,authorizeRealtime}=require("../desktop/provider-policy.cjs");

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const first={role:"interviewer",ms:100,endMs:400,text:"How did you measure latency?",turn:1};
test("noise releases an earlier question; queued ASR holds the decision until it resolves",async()=>{
  const sent=[],gate=new InterviewQuestions(q=>sent.push(q),12);
  gate.segment(first);
  gate.activity({role:"unknown",active:true,ms:480});
  gate.clip({type:"clipPending",role:"unknown",ms:460});
  gate.activity({role:"unknown",active:false,ms:620});
  await wait(40);assert.equal(sent.length,0);
  gate.clip({type:"clipEmpty",role:"unknown",ms:460,shared:true});
  await wait(40);assert.equal(sent.length,1);
  gate.segment({role:"interviewer",ms:800,endMs:1000,text:"Actually, how did you check the units?",turn:3});
  await wait(40);
  assert.deepEqual(sent[1].sourceTurns,[1,3]);
  assert.equal(sent[1].revision,2);assert.equal(sent[1].questionId,1);
  assert.equal(sent[1].ms,800);assert.equal(sent[1].replacedThrough,400);assert.doesNotMatch(sent[1].text,/latency/);
  gate.close();
});
test("interviewer activity without an ASR clip also releases a complete question",async()=>{
  const sent=[],gate=new InterviewQuestions(q=>sent.push(q),12);
  gate.segment(first);gate.activity({role:"interviewer",active:true,ms:490});
  gate.activity({role:"interviewer",active:false,ms:620});
  await wait(40);assert.equal(sent.length,1);gate.close();
});
test("ASR backlog does not merge independently completed questions",()=>{
  const sent=[],gate=new InterviewQuestions(q=>sent.push(q));
  gate.clip({type:"clipPending",role:"interviewer",ms:2200});
  gate.segment(first);
  gate.segment({...first,ms:2200,endMs:3200,turn:3,text:"Who approved the change?"});
  gate.flush();
  assert.deepEqual(sent.map(q=>q.sourceTurns),[[1],[3]]);
  gate.close();
});
test("failed delivery can be retried once per attempt; late provider events cannot mutate the retry",async()=>{
  const recorded=[],dispatched=[],errors=[];
  const session=new QuestionSession({meeting:"test",request:async(op,e)=>{recorded.push(e);return true;},
    dispatch:async q=>{dispatched.push(q.attempt);if(q.attempt===1)throw Error("Disconnected");},
    onError:e=>errors.push(e.message)});
  const q={questionId:1,revision:1,turn:1,sourceTurns:[1],ms:10,end:90,text:"Why?"};
  assert.equal(await session.submit(q),false);
  assert.equal(await session.submit(q),false);
  const attempts=await Promise.all([session.submit(q,true),session.submit(q,true)]);
  assert.deepEqual(attempts,[true,false]);
  const cue={turn:1,questionId:1,questionRevision:1};
  session.cue({...cue,attempt:1,status:"done"});
  session.cue({...cue,attempt:2,status:"streaming"});
  session.cue({...cue,attempt:2,status:"done"});
  await session.close();
  assert.deepEqual(recorded.map(e=>e.status),["queued","sent","failed","queued","sent","streaming","completed"]);
  assert.deepEqual(dispatched,[1,2]);assert.deepEqual(errors,["Disconnected"]);
});
test("grant-only covers legacy configs and environment keys before any remote dispatch",()=>{
  for(const grantOnly of [undefined,true]){
    assert.throws(()=>authorizeText({provider:"openai",grantOnly}));
    assert.throws(()=>authorizeRealtime({realtime:true,grantOnly}));
    assert.throws(()=>authorizeText({provider:"local",url:"https://example.com",grantOnly}));
    assert.doesNotThrow(()=>authorizeText({provider:"codex",grantOnly}));
    assert.doesNotThrow(()=>authorizeText({provider:"local",url:"http://127.0.0.1:11434/v1",grantOnly}));
  }
});
