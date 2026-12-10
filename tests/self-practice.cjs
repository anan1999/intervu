const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs/promises"),os=require("node:os"),path=require("node:path");
const {handle,sentences,selection}=require("../desktop/self-practice.cjs");
const {read,history}=require("../desktop/rehearsal.cjs");

test("Follow-up uses the corrected words; stale rounds and invalid coaching leave the draft intact",async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"intervu-practice-test-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  let badCoach=true,calls=[];
  async function request(op,data){
    calls.push({op,data});
    if(op==="rehearseQuestion")return "How did you check the import?";
    if(op==="rehearseTranslation")return "你如何檢查匯入資料？";
    if(op==="candidateFollow")return JSON.stringify({id:2,en:"How did you check duplicates?",zh:"你如何核對重複項？"});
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
