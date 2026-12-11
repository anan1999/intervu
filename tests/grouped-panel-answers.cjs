"use strict";
// Transcript-level acceptance: actual question gate and SQLite core, with a local Ollama model.
// Usage: node tests/grouped-panel-answers.cjs RUNTIME_ROOT OUTPUT.jsonl
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const { InterviewQuestions } = require("../desktop/interview-questions.cjs");

const groups = [
  [3729,260,5639,6829], [8555,6930,237,5683], [1320,1188,4446,1284],
  [8230,61,2961,1580], [672,7176,7021,1089]
];
const owners = [
  ["Release engineering","Operations","Finance"], ["Quality assurance","Reliability","Accounting"],
  ["Deployment engineering","Support","Procurement"], ["The release lead","Field operations","The budget committee"],
  ["Platform engineering","The site lead","The finance lead"]
];

async function run() {
  const [runtime, report] = process.argv.slice(2);
  assert.ok(runtime && report, "Supply a runtime root and JSONL output path");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "intervu-panel-"));
  const output = fs.openSync(report,"w");
  const core = spawn(path.resolve(runtime,"core","Intervu.Core.exe"), [], {
    windowsHide:true, env:{...process.env,INTERVU_DATA:folder},stdio:["pipe","pipe","inherit"]
  });
  const pending = new Map();
  let seq=0, correct=0;
  const closed=new Promise(resolve=>core.on("exit",code=>{
    for(const {reject} of pending.values()) reject(new Error("Core exited: "+code));
    resolve();
  }));
  readline.createInterface({input:core.stdout}).on("line",line=>{
    const message=JSON.parse(line), waiter=pending.get(message.rid);
    if(!waiter)return;
    pending.delete(message.rid);
    if(message.error)waiter.reject(new Error(message.error));else waiter.resolve(message.value);
  });
  const call=(op,data={})=>new Promise((resolve,reject)=>{
    const rid=++seq;
    pending.set(rid,{resolve,reject});
    core.stdin.write(JSON.stringify({rid,op,...data})+"\n");
  });
  try{
    await call("config",{provider:"local",url:"http://127.0.0.1:11434/v1",model:"llama3:latest"});
    for(const [group,interviewers] of groups.entries()){
      const [release,operations,finance]=owners[group];
      const production=release+" signed off on production.",pilot=operations+" approved the pilot.",payment=finance+" approved the payment.";
      const count=(15+group)+" of 20 pilot devices passed.";
      const change="I changed the retry checklist.",check="I verified the checklist with an offline replay.";
      const resume=[production,pilot,payment,count,change,check].join(" ");
      const meeting=await call("start",{desktopQuestions:true,title:"Synthetic panel "+(group+1),resume,job:"On-device ML engineer"});
      const questions=[], gate=new InterviewQuestions(q=>questions.push(q));
      const say=async(role,text,ms,endMs)=>{
        const turn=await call("segment",{meeting,role,text,ms,endMs,lang:"en"});
        gate.segment({role,text,ms,endMs,turn,shared:true});
        gate.flush();
        return turn;
      };
      const primary=group%2?"payment":"pilot",secondary=primary==="pilot"?"payment":"pilot";
      const answerFor=topic=>topic==="pilot"?pilot:payment;
      const thermal=group%2===0;
      const rounds=[
        ["Who signed off on production?",[production],[], "I then recommended the "+primary+"."],
        ["Who approved that?",[answerFor(primary)],[], "I also worked on the "+secondary+"."],
        ["Who approved it?",[answerFor(secondary)],[], "I tracked our pilot pass rate."],
        ["Does that pass rate apply to all customer devices?",[count],["fleet-wide"],"Only pilot devices were tested."],
        ["Going back to the "+primary+", who approved that?",[answerFor(primary)],[],"We did not test the battery."],
        ["What was the exact battery life improvement?",[],["verified battery life"],"Our next task was to change the checklist."],
        ["What did you change and how did you verify it?",[change,check],[],"We kept monitoring the model afterwards."],
        [thermal?"How would you investigate thermal throttling on a new device?":"What would you do if the faster model missed more defects?",
          [],thermal?["temperature|frequency|clock|thermal|throttl"]:["false negative|recall|missed|defect"],"I would test that before rollout."]
      ];
      try{
        for(const [i,[question,quotes,patterns,spoken]] of rounds.entries()){
          const ms=i*10000;
          // At the start of round two a candidate's interrupted turn is still in ASR.
          // The recognizer abstains on the mixed clip. Its attractive but false answer
          // must never trigger a cue, enter dialogue evidence or select the wrong project.
          if(i===4){
            await say("unknown","Who approved the payment? The intern approved it.",ms-800,ms+500);
            assert.equal(questions.length,i);
          }
          const turn=await say("interviewer",question,ms,ms+1900);
          if(i===4)await say("candidate","I was about to mention the payment.",ms-1000,ms+2500);
          assert.equal(questions.length,i+1,question);
          const q=questions[i];
          assert.equal(q.turn,turn);
          const tracked={meeting,...q,attempt:1};
          await call("questionState",{...tracked,status:"queued"});
          await call("suggestTurn",{...tracked,question:q.text});
          let row;
          const deadline=Date.now()+90000;
          do{
            row=(await call("get",{meeting})).questions.find(x=>x.turn===turn);
            if(["completed","failed","interrupted"].includes(row?.status))break;
            await new Promise(r=>setTimeout(r,100));
          }while(Date.now()<deadline);
          const reply=row?.answer||"",evidence=row?.sources||[];
          const citeOk=JSON.stringify(evidence.map(s=>s.quote))===JSON.stringify(quotes) &&
            evidence.every(s=>resume.slice(s.start,s.start+s.length)===s.quote);
          const passed=row?.status==="completed" && citeOk && quotes.every(s=>reply.includes(s)) &&
            patterns.every(p=>new RegExp(p,"i").test(reply)) && !/intern/i.test(reply) &&
            !(i===7 && /\b(?:training|retraining)\b/i.test(reply));
          if(passed)correct++;
          const result={group:group+1,round:Math.floor(i/4)+1,interviewer:interviewers[i%4],candidate:4970,question,
            reply,status:row?.status,sources:evidence,expectedSources:quotes,passed};
          fs.writeSync(output,JSON.stringify(result)+"\n");
          console.log(result.group,result.interviewer,passed?"PASS":"FAIL",reply);
          await say("candidate",spoken,ms+3000,ms+5400);
          if(i===2)await say("interviewer","Right, go on.",ms+6000,ms+6800);
        }
        const replay=await call("get",{meeting});
        assert.equal(replay.questions.length,8);
        assert.equal(replay.turns.filter(t=>t.role==="unknown").length,1);
        await call("finish",{meeting});
      }finally{gate.close();}
    }
    assert.equal(correct,40,"Inspect per-question replies and exact citations in the report.");
  }finally{
    fs.closeSync(output);core.stdin.end();await closed;
    fs.rmSync(folder,{force:true,recursive:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
