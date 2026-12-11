"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {InterviewQuestions,PlaybackIntervals}=require("../desktop/interview-questions.cjs");
const {RealtimeHints}=require("../desktop/realtime.cjs");
function practice(t){
  const sent=[],gate=new InterviewQuestions(q=>sent.push(q));
  t.after(()=>gate.close());
  let turn=0;
  return {sent,row(text,ms,role="interviewer"){gate.segment({text,ms,endMs:ms+250,turn:++turn,role});gate.flush();}};
}
test("a pause with a continuation and a completed standalone question",t=>{
  const p=practice(t);
  p.row("Why did you approve it…",0);assert.equal(p.sent.length,0);
  p.row("even though the rollback test had failed?",1750);
  assert.equal(p.sent.length,1);assert.deepEqual(p.sent[0].sourceTurns,[1,2]);
  p.row("Who approved the release?",6000);assert.equal(p.sent.length,2);
  p.row("given that the pilot failed?",7600);
  assert.equal(p.sent[2].questionId,p.sent[1].questionId);
  assert.equal(p.sent[2].revision,2);assert.match(p.sent[2].text,/Who approved.*given that/);
});
test("an acknowledgment while the candidate speaks and an actual interruption",t=>{
  const p=practice(t);
  p.row("I recommended a delay",0,"candidate");p.row("Right, right, go on.",300);
  assert.equal(p.sent.length,0);
  p.row("Right, go on—but who approved it?",700);assert.equal(p.sent.length,1);
});
test("a reported question and a directly addressed follow-up",t=>{
  const p=practice(t);
  p.row("My manager asked me, ‘Why did it fail?’",0);
  p.row("客戶問我：「Why is my account locked?」",500);assert.equal(p.sent.length,0);
  p.row("My manager asked me, ‘Why did it fail?’ What I want to know is how you told the customer.",1000);
  assert.equal(p.sent[0].text,"What I want to know is how you told the customer.");
  assert.equal(p.sent[0].mixedCorrection,true);
  p.row("Why did it fail?",3100);assert.equal(p.sent.length,2);
  p.row("The customer asked why it failed. How did you handle the call?",5500);
  assert.equal(p.sent.at(-1).text,"How did you handle the call?");
});
test("the same source speech has different routing during and after playback, including late ASR",t=>{
  const p=practice(t),intervals=new PlaybackIntervals();
  intervals.set(true,100);intervals.set(false,900);
  for(const [ms,endMs,role] of [[200,700,"reference"],[75,160,"reference"],[1000,1300,"interviewer"]]){
    const v=intervals.classify({type:"segment",ms,endMs,role:"interviewer",text:"Why is my account locked?"});
    assert.equal(v.role,role);p.row(v.text,ms,v.role);
  }
  assert.equal(p.sent.length,1);
  assert.equal(intervals.classify({ms:500,role:"candidate"}).role,"candidate");
  p.row("How would you handle that call?",2700);assert.equal(p.sent.length,2);
});
test("Realtime persists local evidence, respects pending context and keeps Chinese output on its configured route",t=>{
  for(const lang of ["en","zh"]){
    const requests=[],cues=[],saved=[];
    const h=new RealtimeHints({verifiedTurns:true,lang,resume:"I ran validation.",onCue:e=>cues.push(e),onSave:e=>saved.push(e)});
    h.ready=true;h.ws={send:s=>requests.push(JSON.parse(s)),close(){}};t.after(()=>h.close());
    const q={ms:900,end:1100,turn:3,text:"What did you personally do?"};
    const reply={text:"I ran validation.",sources:[{quote:"I ran validation.",start:0,length:17}]};
    const history=[{role:"candidate",ms:200,endMs:400,text:"I recommended it."}];
    h.candidate({role:"candidate",ms:200,endMs:400,text:"I approved it."});
    assert.ok(h.confirmed(q,{reply,history}));
    if(lang==="en"){
      assert.equal(requests.length,0);assert.equal(cues.at(-1).text,reply.text);assert.deepEqual(saved[0].sources,reply.sources);
      h.confirmed({...q,turn:4,contextPending:true},{reply});assert.match(cues.at(-1).text,/clarify/);
    }else{
      const {instructions}=requests[0].response;assert.match(instructions,/台灣繁體中文/);
      assert.match(instructions,/I recommended/);assert.doesNotMatch(instructions,/I approved it/);
    }
  }
});
