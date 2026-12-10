"use strict";
const fs=require("node:fs/promises");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {translateQuestion}=require("./question-consistency.cjs");

function sentences(turns){
  const rows=[];
  const segmenter=new Intl.Segmenter("zh",{granularity:"sentence"});
  for(const turn of turns.filter(t=>t.role==="candidate")){
    for(const line of turn.text.split(/\r?\n/)){
      for(const {segment} of segmenter.segment(line)){
        if(segment.trim())rows.push({id:rows.length+1,turnId:turn.id,text:segment.trim()});
      }
    }
  }
  return rows;
}
function rounds(v){return [2,4,8,12,20].includes(v)?v:2;}
const criteria=["relevance","specificity","reasoning","clarity"];
function scoreMarkdown(score,en=false){
 if(!score)return "";
 const labels=en?["Relevance","Specificity","Reasoning","Clarity"]:["切題度","具體程度","思考判斷","表達清晰度"];
 return "\n\n## "+(en?"Practice score":"練習評分")+" · "+score.total+" / 100\n\n"+(en?"Practice feedback, not a hiring prediction.":"供練習參考，不代表錄取機率。")+(score.criticalIssues?.length?"\n\n"+(en?"Critical issues — fix before relying on the total; reasoning capped at 10/25.":"重大問題需先修正；思考判斷最高 10/25。")+score.criticalIssues.map(i=>"\n\n> "+i.quote+"\n\n"+(en?i.reasonEn:i.reasonZh)).join(""):"")+score.criteria.map(c=>"\n\n### "+labels[criteria.indexOf(c.key)]+" · "+c.score+" / 25\n\n"+(en?c.reasonEn:c.reasonZh)+"\n\n> "+c.quote.replace(/\n/g,"\n> ")+"\n\n"+(en?c.improveEn:c.improveZh)).join("");
}
function scorecard(reply,turns){
  let v;try{v=JSON.parse(reply.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,""));}catch{throw Error("評分格式不完整，請重試 / Invalid scorecard; retry.");}
  if(!v||!Array.isArray(v.criteria)||v.criteria.length!==4)throw Error("Invalid scorecard.");
  const items=criteria.map(key=>{
    const matches=v.criteria.filter(c=>c?.key===key),c=matches[0];
    if(matches.length!==1||!Number.isInteger(c.score)||c.score<0||c.score>25||!["reasonEn","reasonZh","improveEn","improveZh","quote"].every(k=>typeof c[k]==="string"&&c[k].trim()&&c[k].length<=1600))throw Error("Invalid scorecard criterion.");
    const turn=turns.find(t=>t.id===c.turnId&&t.role==="candidate");
    if(!turn||!turn.text.includes(c.quote))throw Error("評分引用與你的回答不符，請重試 / Score evidence does not match your answer.");
    return {key,score:c.score,turnId:c.turnId,quote:c.quote,reasonEn:c.reasonEn,reasonZh:c.reasonZh,improveEn:c.improveEn,improveZh:c.improveZh};
  });
  return {total:items.reduce((s,c)=>s+c.score,0),criteria:items};
}
function selection(reply,rows,fields){
  let v;
  try{v=JSON.parse(reply.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,""));}catch{throw Error("Invalid coaching response. Please retry.");}
  if(!v||typeof v!=="object")throw Error("Invalid coaching response. Please retry.");
  const row=rows.find(s=>s.id===v.id);
  if(!row||fields.some(k=>typeof v[k]!=="string"||!v[k].trim()||v[k].length>1600))throw Error("Invalid coaching response. Please retry.");
  return Object.fromEntries([["quote",row.text],["turnId",row.turnId],...fields.map(k=>[k,v[k].trim()])]);
}
async function handle(op,p,{root,request,model,audio,modelPath,synthesize=require("./rehearsal.cjs").synthesize}){
  if(op==="selfRetry")return require("./practice-review.cjs").retry(root,p,{request,model});
  const folder=path.join(root,"self-draft"),draft=path.join(folder,"draft.json");
  async function save(d){
    await fs.mkdir(folder,{recursive:true});
    await fs.writeFile(draft+".tmp",JSON.stringify(d));await fs.rename(draft+".tmp",draft);
  }
  let d;
  try{d=JSON.parse(await fs.readFile(draft,"utf8"));}catch(e){if(e.code!=="ENOENT")throw e;}
  if(op==="selfLoad")return d||null;
  if(op==="selfBegin"){
    if(d)return d;
    if([p.resume,p.job].some(s=>typeof s!=="string"||!s.trim()||s.length>100000))throw Error("請先匯入履歷並選擇職缺。");
    const text=await request("rehearseQuestion",{resume:p.resume,job:p.job,model});
    const translated=await translateQuestion(request,text,model);
    d={uuid:randomUUID(),title:p.title||"Interview",resume:p.resume,job:p.job,at:new Date().toISOString(),round:1,targetRounds:rounds(p.targetRounds),turns:[{id:1,ms:0,role:"interviewer",text,...translated}]};
    await save(d);return d;
  }
  if(!d||p.uuid!==d.uuid||p.round!==d.round)throw Error("This practice round has changed. Reopen it.");
  if(op==="selfSpeak"){
    const q=d.turns.at(-1);
    const result=await require("./interviewer-voice.cjs").questionVoice(folder,q,p.lang,synthesize);
    q.voiceFile=result.file;await save(d);return result;
  }
  if(op==="selfDiscard"){await fs.rm(folder,{recursive:true,force:true});return;}
  if(op==="selfRecord"){
    const bytes=Buffer.from(p.bytes);
    if(!bytes.length||bytes.length>8*1024*1024)throw Error("Invalid recording size.");
    const file="answer-"+randomUUID()+".webm",target=path.join(folder,file);
    await fs.writeFile(target,bytes);
    let duration=0;const parts=[];
    try{
      await audio(["transcribe","--path",target,"--model",modelPath,"--me",["zh","en"].includes(p.lang)?p.lang:"auto"],v=>{
        if(v.type==="segment")parts.push(v.text);
        if(v.type==="clip")duration=v.durationMs;
      }).done;
      if(!duration)throw Error("Could not decode the recording.");
      const old=d.recording?.file;
      d.recording={file,raw:parts.join(" ").trim(),duration};
      await save(d);
      if(old)await fs.unlink(path.join(folder,old)).catch(()=>{});
      return d;
    }catch(e){await fs.unlink(target).catch(()=>{});throw e;}
  }
  if(op!=="selfConfirm")throw Error("Unknown practice command.");
  const answer=typeof p.text==="string"?p.text.trim():"";
  if(!answer||answer.length>6000)throw Error("Enter an answer of 1–6000 characters.");
  const ms=Date.now()-Date.parse(d.at);
  const questionId=Math.max(...d.turns.map(t=>t.id));
  const turn={id:questionId+1,ms,role:"candidate",text:answer,...(d.recording?{file:d.recording.file,raw:d.recording.raw,duration:d.recording.duration}:{})};
  const turns=[...d.turns,turn],final=d.round>=rounds(d.targetRounds);
  const rows=final?sentences(turns):sentences([turn]);
  const questions=turns.filter(t=>t.role==="interviewer").map(t=>({answerTurnId:t.id+1,question:t.text,translation:t.translation,intent:t.intent}));
  const response=await request(final?"candidateCoach":"candidateFollow",{model,evidence:{resume:d.resume||"",job:d.job||"",questions,sentences:rows,dialogue:turns.map(({id,role,text})=>({id,role,text}))}});
  if(!final){
    const pick=selection(response,rows,["en"]);
    const translated=await translateQuestion(request,pick.en,model);
    turns.push({id:turn.id+1,role:"interviewer",ms:Math.max(ms+1,Date.now()-Date.parse(d.at)),text:pick.en,...translated,anchor:pick.quote});
    d={...d,round:d.round+1,turns,recording:null};await save(d);return d;
  }
  const coach=selection(response,rows,["reasonEn","reasonZh","drillEn","drillZh"]);
  const score=require("./practice-review.cjs").finalReport(await request("candidateScore",{model,evidence:{resume:d.resume||"",job:d.job||"",turns:turns.map(({id,role,text,translation,intent})=>({id,role,text,translation,intent}))}}),turns);
  const index={id:"practice:"+d.uuid,kind:"self",title:d.title,status:"saved",at:d.at};
  const meeting={...index,resume:d.resume||"",job:d.job||"",coach,score,summary:coach.quote+"\n"+coach.reasonZh+"\n"+coach.drillZh};
  await fs.writeFile(path.join(folder,"index.json"),JSON.stringify(index));
  await fs.writeFile(path.join(folder,"replay.json"),JSON.stringify({meeting,turns}));
  await fs.rename(folder,path.join(root,d.uuid));
  await fs.unlink(path.join(root,d.uuid,"draft.json")).catch(()=>{});
  return {id:index.id};
}
module.exports={handle,sentences,selection,scorecard,scoreMarkdown};
