"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {intent,InterviewQuestions}=require("../desktop/interview-questions.cjs");
const {RealtimeHints}=require("../desktop/realtime.cjs");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
test("asks, indirect speech and unfinished questions across languages",()=>{
 for(const text of ["Tell us about yourself.","Tell me a little about yourself.","Explain your approach to quantization.","請自我介紹。","你怎麼確認 frame order 一致？","請舉例","Walk me through the baseline.","How did you measure it","Why?","兩次各是多少。","等一下我改問 Who approved the release","Who owns the migration"])
   assert.equal(intent(text),"question",text);
 for(const text of ["I know how you did it.","我知道怎麼做。","嗯？","這是我們確認資料的方法。","We used the same clips."])
   assert.equal(intent(text),"other",text);
 assert.equal(intent("How did you compare the clips, and…"),"unfinished");
 assert.equal(intent("先談一個例子 Describe a disagreement you had about a release."),"question");
 assert.equal(intent("I heard you describe a disagreement."),"other");
});
test("only one response to a complete, attributed question after a correction",async()=>{
 const sent=[],ws={send:s=>sent.push(JSON.parse(s)),close(){}};
 const h=new RealtimeHints({verifiedTurns:true,key:"fixture",resume:"Synthetic",job:"Engineer",lang:"en",onCue(){}});
 h.ws=ws;h.ready=true;
 const gate=new InterviewQuestions(q=>h.confirmed(q),20);
 const row=(role,text,ms,turn)=>gate.segment({role,text,ms,endMs:ms+100,turn});
 h.handle({type:"input_audio_buffer.speech_started",item_id:"a",audio_start_ms:0});
 h.handle({type:"input_audio_buffer.committed",item_id:"a"});
 row("interviewer","We used a benchmark.",0,1);
 row("candidate","Can I ask about the team?",150,2);row("unknown","請舉例",300,3);
 await wait(35);assert.equal(sent.length,0);
 row("interviewer","What was the latency?",500,4);
 gate.activity({role:"interviewer",active:true,ms:700});
 await wait(35);assert.equal(sent.length,0);
 row("interviewer","我改問 input clips，你怎麼確認順序？",700,5);
 row("candidate","嗯",820,6);await wait(35);
 assert.equal(sent.length,1);assert.equal(sent[0].type,"response.create");
 assert.equal(sent[0].response.input.at(-1).content[0].text,"我改問 input clips，你怎麼確認順序？");
 gate.flush();assert.equal(sent.length,1);
 gate.close();h.close();
});

test("a mid-clip correction sends only the final ask and keeps the candidate's interrupted answer",t=>{
 const sent=[];
 const h=new RealtimeHints({verifiedTurns:true,resume:"Synthetic",lang:"en",onCue(){}});
 h.ws={send:s=>sent.push(JSON.parse(s)),close(){}};h.ready=true;
 const gate=new InterviewQuestions(q=>h.confirmed(q));
 t.after(()=>{gate.close();h.close();});
 h.candidate({role:"candidate",ms:50,endMs:350,text:"I was describing the test setup."});
 const text="Where did you save the logs? 我改問延遲。 Actually, who approved";
 h.handle({type:"input_audio_buffer.speech_started",item_id:"mixed",audio_start_ms:400});
 h.handle({type:"input_audio_buffer.committed",item_id:"mixed"});
 h.candidate({role:"interviewer",ms:400,endMs:700,text});
 gate.segment({role:"interviewer",ms:400,endMs:700,text,turn:2});
 gate.segment({role:"interviewer",ms:720,endMs:900,text:"the release",turn:3});
 gate.flush();
 assert.equal(sent.length,1);
 const {input,instructions}=sent[0].response;
 assert.deepEqual(input.map(x=>x.type),["message"]);
 assert.equal(input[0].content[0].text,"Actually, who approved the release");
 assert.ok(instructions.includes("I was describing the test setup."));
 assert.doesNotMatch(instructions,/save the logs/);
});
test("an introduction followed by two technical questions dispatches each once",()=>{
 const delivered=[];
 const gate=new InterviewQuestions(q=>delivered.push(q));
 const add=(role,text,turn)=>{
   gate.segment({role,text,turn,ms:turn*2000,endMs:turn*2000+900});
   gate.flush();
 };
 try {
   add("interviewer","請自我介紹。",1);
   add("candidate","I work on edge inference.",2);
   add("interviewer","Explain your approach to quantization.",3);
   add("candidate","I compare against a baseline.",4);
   add("interviewer","Right, go on.",5);
   add("interviewer","How did you verify that?",6);
   assert.deepEqual(delivered.map(q=>q.turn),[1,3,6]);
   assert.equal(delivered[2].contextCutoffMs,12900);
   assert.ok(!delivered[2].contextPending);
 } finally { gate.close(); }
});
test("bilingual edge ML interview dispatches a spoken hypothetical and ignores reported scenarios",t=>{
 const sent=[];
 const gate=new InterviewQuestions(q=>sent.push(q));
 t.after(()=>gate.close());
 const turns=[
   ["interviewer","請說明你做過的裝置端推論。"],
   ["candidate","I deployed the model on a phone."],
   ["interviewer","Which latency metric did you track"],
   ["candidate","I measured p95 on that phone."],
   ["interviewer","Right, go on."],
   ["interviewer","And what if it overheats"],
   ["candidate","I would measure thermal throttling."],
   ["interviewer","Our team discussed what if scenarios."],
   ["interviewer","那在低階手機上要怎麼驗證"],
 ];
 turns.forEach(([role,text],i)=>{
   gate.segment({role,text,turn:i+1,ms:i*3000,endMs:i*3000+1000});
   gate.flush();
 });
 assert.deepEqual(sent.map(q=>q.turn),[1,3,6,9]);
 assert.equal(sent[2].contextCutoffMs,16000);
 assert.equal(intent("What if"),"unfinished");
});
