const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs/promises"),os=require("node:os"),path=require("node:path");
const {handle,sentences,selection,scorecard,scoreMarkdown}=require("../desktop/self-practice.cjs");
const {read,history}=require("../desktop/rehearsal.cjs");
const grading=input=>{const turns=Array.isArray(input)?input:[input],turn=turns[0];return JSON.stringify({criticalIssues:[],criteria:["relevance","specificity","reasoning","clarity"].map(key=>({key,score:15,turnId:turn.id,quote:turn.text,reasonEn:"Partial evidence.",reasonZh:"證據部分完整。",improveEn:"Explain the check.",improveZh:"說明檢查方式。"})),perQuestion:turns.map(t=>({turnId:t.id,scores:{relevance:15,specificity:15,reasoning:15,clarity:15},quote:t.text,reasonEn:"Partial.",reasonZh:"部分完整。",improveEn:"Explain.",improveZh:"說明。",criticalIssues:[]}))});};

test("behavioral practice alternates bilingual topics and confirmed-answer follow-ups through replay",async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"intervu-behavioral-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const topics=require("../desktop/behavioral-questions.js"),seen=[],anchors=[];
  const request=async(op,data)=>{
    if(op==="interviewTranslation")return "你當時考慮了哪一項風險？";
    if(op==="candidateScore")return grading(data.evidence.turns.filter(t=>t.role==="candidate"));
    assert.equal(data.kind,"behavioral");
    if(op==="candidateCoach")return JSON.stringify({id:1,reasonEn:"Clarify.",reasonZh:"釐清。",drillEn:"Give context.",drillZh:"補充背景。"});
    assert.equal(op,"candidateFollow");
    const last=data.evidence.dialogue.at(-1);
    assert.equal(last.text,data.evidence.sentences[0].text);
    anchors.push(last.text);
    return JSON.stringify({id:1,probe:"decision"});
  };
  const run=(op,p={})=>handle(op,p,{root,request});
  let d=await run("selfBegin",{kind:"behavioral",topic:"mistake",resume:"Synthetic",job:"Engineer",targetRounds:20});
  assert.equal(d.turns[0].topic,"mistake");
  for(let i=1;i<=20;i++){
    d=await run("selfLoad");
    const q=d.turns.at(-1);
    if(i%2){
      const item=topics.find(x=>x.id===q.topic);
      assert.equal(q.translation,item.translation);assert.equal(q.text,item.question);
      seen.push(q.topic);
    }else assert.equal(q.anchor,anchors.at(-1));
    const result=await run("selfConfirm",{uuid:d.uuid,round:d.round,text:"I reviewed case "+i+"."});
    if(i===20){
      const replay=await read(root,result.id);
      assert.equal(replay.turns.length,40);
      assert.equal(replay.turns[0].topic,"mistake");
      assert.equal(replay.meeting.score.perQuestion.length,20);
    }
  }
  assert.equal(new Set(seen).size,10);assert.equal(anchors.length,10);
});
test("Follow-up uses the corrected words; stale rounds and invalid coaching leave the draft intact",async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"intervu-practice-test-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  let badCoach=true,calls=[];
  async function request(op,data){
    calls.push({op,data});
    if(op==="rehearseQuestion")return "How did you check the import?";
    if(op==="interviewTranslation")return "你當時如何檢查匯入資料？";
    if(op==="candidateFollow")return JSON.stringify({id:2,en:"How did you check duplicates?",zh:"你如何核對重複項？"});
    if(op==="candidateScore")return grading(data.evidence.turns.filter(t=>t.role==="candidate"));
    return JSON.stringify({id:badCoach?99:3,reasonEn:"Specify the comparison.",reasonZh:"說明比對方式。",drillEn:"Name the two inputs.",drillZh:"指出兩個輸入。"});
  }
  const audio=(_args,emit)=>{emit({type:"segment",text:"incorrect ASR"});emit({type:"clip",durationMs:1500});return {done:Promise.resolve()};};
  const invoke=(op,p={})=>handle(op,p,{root,request,audio,model:"",modelPath:"test"});
  const d=await invoke("selfBegin",{resume:"Synthetic profile",job:"Sample role",title:"Testing"});
  const token={uuid:d.uuid,round:1};
  await assert.rejects(invoke("selfConfirm",{...token,text:" "}));
  await invoke("selfRecord",{...token,bytes:Buffer.from("recording fixture")});
  assert.equal(calls.length,2);
  const next=await invoke("selfConfirm",{...token,text:"我檢查了帳單。還要核對重複項。"});
  assert.equal(next.turns.at(-1).anchor,"還要核對重複項。");
  assert.equal(JSON.stringify(calls.at(-1)).includes("incorrect ASR"),false);
  await assert.rejects(invoke("selfConfirm",{...token,text:"stale"}));
  const final={...token,round:2,text:"I compared invoice identifiers."};
  await assert.rejects(invoke("selfConfirm",final));
  assert.equal((await invoke("selfLoad")).round,2);
  assert.deepEqual(await history(root),[]);
  badCoach=false;
  const {id}=await invoke("selfConfirm",final);
  const replay=await read(root,id);
  assert.equal(replay.meeting.coach.quote,final.text);
  assert.equal(replay.meeting.coach.turnId,4);
  assert.equal(replay.meeting.score.total,60);
  assert.equal(scoreMarkdown(replay.meeting.score).includes("60 / 100"),true);
  assert.equal(replay.turns[1].raw,"incorrect ASR");
  assert.ok(replay.turns[1].clip);
  assert.equal(replay.turns[3].clip,undefined);
  assert.equal(JSON.stringify(calls.at(-1)).includes("incorrect ASR"),false);
  assert.equal(await invoke("selfLoad"),null);
  assert.equal((await history(root))[0].id,id);
});
test("Exact source lines retain decimals and punctuation",()=>{
 const rows=sentences([{id:2,role:"candidate",text:"耗時 12.4 ms。\nI checked again."}]);
 assert.deepEqual(rows.map(r=>r.text),["耗時 12.4 ms。","I checked again."]);
 assert.throws(()=>selection("null",rows,["en"]));
 assert.throws(()=>selection('{"id":99,"en":"test"}',rows,["en"]));
});

test("A long session resumes, follows the latest answer and coaches from any round",async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"intervu-long-practice-"));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 async function request(op,{evidence}){
  if(op==="rehearseQuestion")return "What did you review?";
  if(op==="interviewTranslation")return "你核對了什麼？";
  if(op==="candidateScore")return grading(evidence.turns.filter(t=>t.role==="candidate"));
  const rows=evidence.sentences;
  if(op==="candidateCoach"){
   assert.equal(rows.length,20);
   return JSON.stringify({id:3,reasonEn:"Describe your check.",reasonZh:"說明核對方式。",drillEn:"Name the input.",drillZh:"說出輸入資料。"});
  }
  assert.equal(rows.length,1);
  assert.equal(rows[0].turnId,evidence.questions.length*2);
  return JSON.stringify({id:rows[0].id,en:"What did you review after step "+evidence.questions.length+"?",zh:"接下來呢？"});
 }
 const run=(op,p={})=>handle(op,p,{root,request});
 let d=await run("selfBegin",{resume:"A synthetic résumé.",job:"Test role.",targetRounds:20});
 for(let i=1;i<=20;i++){
  if(i===13){d=await run("selfLoad");assert.equal(d.targetRounds,20);}
  const text="I reviewed sample "+i+".";
  assert.equal(d.round,i);
  d=await run("selfConfirm",{uuid:d.uuid,round:i,text});
  if(i<20)assert.equal(d.turns.at(-1).anchor,text);
 }
 const replay=await read(root,d.id);
 assert.equal(replay.turns.length,40);
 assert.equal(replay.meeting.coach.quote,"I reviewed sample 3.");
 assert.deepEqual(replay.turns.map(t=>t.id),Array.from({length:40},(_,i)=>i+1));
});

test("Scores reject fabricated evidence, missing criteria and out-of-range grades",()=>{
 const turns=[{id:2,role:"candidate",text:"I checked the counts."}];
 const valid=JSON.parse(grading(turns[0]));
 assert.equal(scorecard(JSON.stringify(valid),turns).total,60);
 for(const change of [v=>v.criteria[0].score=26,v=>v.criteria[0].score=NaN,v=>v.criteria[0].quote="invented",v=>v.criteria[0].turnId=1,v=>v.criteria[0].key="clarity",v=>v.criteria.pop()]){
  const v=structuredClone(valid);change(v);assert.throws(()=>scorecard(JSON.stringify(v),turns));
 }
});

test("A failed grading request preserves the final draft for retry",async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"intervu-grading-test-"));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 let fail=true;
 const request=async(op,data)=>{
  if(op==="rehearseQuestion")return "What did you test?";
  if(op==="interviewTranslation")return "你測試了什麼？";
  if(op==="candidateFollow")return JSON.stringify({id:1,en:"How did you check?",zh:"如何檢查？"});
  if(op==="candidateCoach")return JSON.stringify({id:1,reasonEn:"Explain.",reasonZh:"說明。",drillEn:"Add evidence.",drillZh:"補證據。"});
  if(fail)throw Error("offline");return grading(data.evidence.turns.filter(t=>t.role==="candidate"));
 };
 const run=(op,p={})=>handle(op,p,{root,request});
 let d=await run("selfBegin",{resume:"Example",job:"Test role"});
 d=await run("selfConfirm",{uuid:d.uuid,round:1,text:"I tested counts."});
 const p={uuid:d.uuid,round:2,text:"I compared rows."};
 await assert.rejects(run("selfConfirm",p),/offline/);
 assert.equal((await run("selfLoad")).round,2);assert.deepEqual(await history(root),[]);
 fail=false;const result=await run("selfConfirm",p);assert.equal((await read(root,result.id)).turns.length,4);
});
require("node:test").test("deleting a saved rehearsal also removes its recordings and preserves adjacent sessions",async()=>{
 const fs=require("node:fs/promises"),path=require("node:path"),os=require("node:os");
 const assert=require("node:assert/strict"),{randomUUID}=require("node:crypto");
 const {remove}=require("../desktop/rehearsal.cjs");
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"intervu-delete-check-"));
 const id=randomUUID();
 try{
   await fs.mkdir(path.join(root,id));
   await fs.writeFile(path.join(root,id,"recording.webm"),"synthetic");
   await fs.writeFile(path.join(root,"adjacent"),"preserve");
   await assert.rejects(remove(root,"practice:../adjacent"));
   await remove(root,"practice:"+id);
   assert.deepEqual(await fs.readdir(root),["adjacent"]);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
