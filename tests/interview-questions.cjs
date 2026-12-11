"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {intent,InterviewQuestions}=require("../desktop/interview-questions.cjs");
const {RealtimeHints}=require("../desktop/realtime.cjs");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
test("asks, indirect speech and unfinished questions across languages",()=>{
 for(const text of ["你怎麼確認 frame order 一致？","請舉例","Walk me through the baseline.","How did you measure it","Why?","兩次各是多少。","等一下我改問 Who approved the release","Who owns the migration"])
   assert.equal(intent(text),"question",text);
 for(const text of ["I know how you did it.","我知道怎麼做。","嗯？","這是我們確認資料的方法。","We used the same clips."])
   assert.equal(intent(text),"other",text);
 assert.equal(intent("How did you compare the clips, and…"),"unfinished");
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
