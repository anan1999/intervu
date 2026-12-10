"use strict";
const assert=require("node:assert/strict");
const {RealtimeHints}=require("../desktop/realtime.cjs");

class Socket extends EventTarget {
  sent=[];
  bufferedAmount=0;
  closed=false;
  send(text){this.sent.push(JSON.parse(text));}
  close(){this.closed=true;}
  server(type,fields={}){this.dispatchEvent(new MessageEvent("message",{data:JSON.stringify({type,...fields})}));}
}
async function test(){
  const ws=new Socket(),cues=[],saved=[],usage=[];
  const hints=new RealtimeHints({settleMs:0,key:"offline",lang:"zh",resume:"A sample résumé",job:"A sample role",
    onCue:e=>cues.push(e),onSave:s=>saved.push(s),onUsage:u=>usage.push(u),socketFactory:()=>ws,maxResponses:3});
  const opening=hints.open();
  ws.server("session.created");ws.server("session.updated");await opening;
  assert.match(ws.sent[0].session.instructions,/台灣繁體中文/);
  hints.audio({role:"candidate",pcm:"unused",ms:0});
  hints.activity({role:"candidate",active:true,ms:0});
  assert.equal(cues.length,0);
  hints.audio({role:"interviewer",pcm:"AAA=",ms:0});
  assert.equal(ws.sent.filter(m=>m.type==="input_audio_buffer.append").length,1);
  function speech(ms,active){hints.activity({role:"interviewer",ms,active});}
  function vad(id,start){
    ws.server("input_audio_buffer.speech_started",{item_id:id,audio_start_ms:start});
  }
  function commit(id){ws.server("input_audio_buffer.committed",{item_id:id});}
  function created(id,revision){ws.server("response.created",{response:{id,metadata:{revision:String(revision)}}});}
  function delta(id,text){ws.server("response.output_text.delta",{response_id:id,delta:text});}
  function end(id,status){ws.server("response.done",{response:{id,status,usage:{output_tokens:3}}});}
  speech(100,true);vad("a",0);
  speech(500,false);speech(680,true);speech(1250,false);
  commit("a");created("r1",1);delta("r1","履歷中的");
  assert.equal(cues.at(-1).revision,1,"brief pause inside a question");
  speech(2400,true);
  assert.equal(cues.at(-1).text,"");
  assert.deepEqual(saved.map(e=>[e.revision,e.status,e.text]),[[1,"interrupted","履歷中的"]]);
  assert.equal(ws.sent.at(-1).type,"response.cancel");
  vad("b",2140);commit("b");
  assert.equal(ws.sent.filter(m=>m.type==="response.create").length,1);
  delta("r1","過期");end("r1","cancelled");created("r2",2);delta("r2","簽核人是服務負責人。");
  assert.ok(cues.every(e=>!e.text.includes("過期")));
  end("r2","completed");assert.equal(saved[1].status,"done");
  assert.equal(cues.at(-1).status,"done");
  assert.equal(usage.length,2);
  speech(3600,false);speech(4850,true);vad("c",4600);commit("c");
  // A new question arrives before the preceding response.created event.
  speech(5600,false);speech(6700,true);vad("d",6450);commit("d");
  created("r3",3);assert.equal(ws.sent.at(-1).response_id,"r3");
  delta("r3","不可見");end("r3","cancelled");
  assert.ok(!cues.some(e=>e.text==="不可見"));
  assert.ok(ws.closed,"the per-run generation cap stops the test");
  assert.equal(ws.sent.filter(m=>m.type==="response.create").length,3);
  assert.equal(saved.length,2);
  hints.close();
  console.log("PASS: opt-in PCM role, language, short pause, stale deltas, queued correction, usage and call cap.");
}
async function mergedSpeechAndLanguage(){
  const ws=new Socket(), cues=[],saved=[];
  const hints=new RealtimeHints({settleMs:0,key:"offline",lang:"zh",resume:"Recorded measurements.",job:"Engineer",
    onCue:e=>cues.push(e),onSave:e=>saved.push(e),socketFactory:()=>ws});
  const opening=hints.open();
  ws.server("session.created");ws.server("session.updated");await opening;
  function local(ms,active){hints.activity({role:"interviewer",ms,active});}
  function start(id,ms){ws.server("input_audio_buffer.speech_started",{item_id:id,audio_start_ms:ms});}
  function stop(id,ms){ws.server("input_audio_buffer.speech_stopped",{item_id:id,audio_end_ms:ms});}
  function commit(id){ws.server("input_audio_buffer.committed",{item_id:id});}
  function answer(id,revision,text){
    ws.server("response.created",{response:{id,metadata:{revision:String(revision)}}});
    ws.server("response.output_text.delta",{response_id:id,delta:text});
    ws.server("response.output_text.done",{response_id:id,text});
    ws.server("response.done",{response:{id,status:"completed"}});
  }
  const requests=()=>ws.sent.filter(m=>m.type==="response.create");
  hints.audio({role:"interviewer",ms:1000,pcm:"AAA="});
  hints.candidate({role:"candidate",ms:0,text:"I normally answer in English."});
  // Two clauses have widely separated local onsets. Server VAD treats them
  // as one question and its confirmed audio span includes both clauses.
  local(1600,true);start("both",350);local(2200,false);local(3350,true);
  stop("both",3600);commit("both");commit("both");
  assert.equal(requests().length,1);
  assert.equal(requests()[0].response.metadata.revision,"2");
  assert.match(requests()[0].response.instructions,/I normally answer in English\.[\s\S]*每題都用台灣繁體中文/);
  answer("r2",2,"I measured the same input.");
  assert.ok(!cues.some(x=>x.text==="I measured the same input."));
  assert.match(cues.at(-1).text,/本題未收到中文提示/);
  assert.equal(cues.at(-1).status,"error");
  assert.equal(saved.length,0);
  assert.equal(ws.closed,false);
  // An earlier commit is delivered after a genuinely new local question. Its
  // audio stops *before* the new onset, so only the new item may dispatch.
  local(4200,false);local(5600,true);start("old",4350);local(6100,false);
  local(7100,true);stop("old",5720);commit("old");assert.equal(requests().length,1);
  start("next",5850);stop("next",7600);commit("next");
  assert.equal(requests().length,2);
  assert.equal(requests()[1].response.metadata.revision,"4");
  answer("r4",4,"我使用相同的輸入。");
  assert.deepEqual(saved.map(x=>x.revision),[4]);
  assert.equal(cues.at(-1).status,"done");
  hints.close();
  console.log("PASS: server VAD merging local clauses, stale delayed commit, Chinese-only response and next-question recovery.");
}
async function replayText(chunks,lang) {
  const ws=new Socket(),cues=[],saved=[];
  const hints=new RealtimeHints({settleMs:0,key:"offline",lang,resume:"Synthetic.",job:"Engineer",
    onCue:e=>cues.push(e),onSave:e=>saved.push(e),socketFactory:()=>ws});
  const opening=hints.open();ws.server("session.created");ws.server("session.updated");await opening;
  hints.activity({role:"interviewer",active:true,ms:80});
  ws.server("input_audio_buffer.speech_started",{item_id:"input",audio_start_ms:0});
  ws.server("input_audio_buffer.committed",{item_id:"input"});
  ws.server("response.created",{response:{id:"answer",metadata:{revision:"1"}}});
  for(const delta of chunks) ws.server("response.output_text.delta",{response_id:"answer",delta});
  ws.server("response.output_text.done",{response_id:"answer",text:chunks.join("")});
  ws.server("response.done",{response:{id:"answer",status:"completed"}});
  hints.close();
  return {cues,saved};
}
async function spokenOutput(){
  const examples=[
    [["我","可以","說","：","\n","我量到 4.2 ms。","\r","\n"," ","\r\n","教練補充。"],"zh","我量到 4.2 ms。"],
    [["You c","ould say",": ","No. ","The log says “phase-X: 4.2”.","\n\nTry to sound confident."],"en","No. The log says “phase-X: 4.2”."],
    [["I can ","say with confidence: ","the log includes X-7."],"en","I can say with confidence: the log includes X-7."],
    [["我可以說：","Only English.","\n\n中文教練附註。"],"zh",""],
    [["\n\n","建議回","答：","\n\n   "],"zh",""]
  ];
  for(const [chunks,lang,expected] of examples){
    const {saved,cues}=await replayText(chunks,lang);
    const shown=cues.filter(e=>e.status==="streaming"||e.status==="done").map(e=>e.text);
    assert.ok(shown.every(text=>expected.startsWith(text)),"no flashed preamble or coaching");
    if(expected){
      assert.equal(shown.at(-1),expected);
      assert.equal(saved[0].text,expected);
    }else{
      assert.equal(saved.length,0);assert.equal(shown.length,0);assert.equal(cues.at(-1).status,"error");
    }
  }
  // Optional local benchmark receipt. Normal test runs need no recorded data.
  if(process.argv[2]){
    const data=JSON.parse(require("node:fs").readFileSync(process.argv[2],"utf8"));
    let count=0;
    for(const scene of data.scenes)for(const cue of scene.saved.cues){
      const events=scene.events.filter(e=>e.evt==="realtimeCue"&&e.revision===cue.revision&&e.status==="streaming");
      const chunks=[];let prior="";
      for(const e of events){
        assert.ok(e.text.startsWith(prior));chunks.push(e.text.slice(prior.length));prior=e.text;
      }
      assert.equal(prior,cue.text);
      const {saved,cues}=await replayText(chunks,cue.lang);
      const expected=cue.text.replace(/^我可以說：/u,"").split("\n\n")[0];
      assert.equal(saved[0].text,expected);
      assert.equal(cues.at(-1).text,expected);
      assert.ok(cues.filter(e=>e.status==="streaming").every(e=>expected.startsWith(e.text)));
      count++;
    }
    assert.ok(count>0);console.log("PASS:",count,"recorded holdout answers replayed using original streaming chunks.");
  }
  console.log("PASS: cumulative streaming format, visible language and saved cue match.");
}
test().then(mergedSpeechAndLanguage).then(spokenOutput).catch(e=>{console.error(e);process.exitCode=1;});
