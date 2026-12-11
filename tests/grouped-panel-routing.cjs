"use strict";
// Combine recorded role decisions and corresponding scripted panel questions.
// The LibriSpeech recordings do not contain the scripted interview dialogue.
const fs=require("node:fs");
const assert=require("node:assert/strict");
const {InterviewQuestions}=require("../desktop/interview-questions.cjs");
const [rolesPath,answersPath]=process.argv.slice(2);
assert.ok(rolesPath&&answersPath,"Supply the speaker report JSON and the transcript answer report JSONL");
const roles=JSON.parse(fs.readFileSync(rolesPath,"utf8"));
const answers=fs.readFileSync(answersPath,"utf8").trim().split(/\r?\n/).map(line=>JSON.parse(line));
assert.equal(roles.panels.length,5);
assert.equal(answers.length,40);
let auto=0,review=0,falseQuestions=0,outOfScope=0;
for(const [i,panel] of roles.panels.entries()){
  const sent=[];
  const gate=new InterviewQuestions(q=>sent.push(q));
  const panelQuestions=answers.filter(row=>row.group===i+1);
  let q=0;
  try{
    for(const [turn,[kind,,expected,role]] of panel.turns.entries()){
      const before=sent.length;
      let text;
      if(kind==="question"){
        const row=panelQuestions[q];
        assert.equal(row.interviewer,Number(panel.panel[q%4]));
        assert.equal(row.round,Math.floor(q/4)+1);
        assert.ok(row.passed);
        text=row.question;
        q++;
      }else{
        // A question-shaped distractor ensures only the *role* prevents a cue.
        text="Who signed off on the payment?";
      }
      gate.segment({role,text,turn,shared:true,ms:turn*3000,endMs:turn*3000+1000});
      gate.flush();
      if(expected==="interviewer"){
        if(sent.length>before){auto++;assert.equal(sent.at(-1).text,text);}
        else review++;
      }else{
        outOfScope++;
        if(sent.length>before)falseQuestions++;
      }
      assert.equal(sent.length-before,Number(role==="interviewer"),"Gate dispatch differs from measured role");
    }
    assert.equal(q,8);
  }finally{gate.close();}
}
console.log(JSON.stringify({autoQuestions:auto,heldQuestions:review,questions:40,nonQuestionTurns:outOfScope,falseQuestions}));
assert.equal(falseQuestions,0);
