"use strict";
const fs=require("node:fs/promises"),path=require("node:path"),{randomUUID}=require("node:crypto");
const {scorecard}=require("./self-practice.cjs");
const {folderFor}=require("./rehearsal.cjs");
const keys=["relevance","specificity","reasoning","clarity"];
function json(reply){try{return JSON.parse(reply.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,""));}catch{throw Error("評分格式不完整，請重試 / Invalid review; retry.");}}
function text(v){return typeof v==="string"&&v.trim().length>0&&v.length<=1600;}
function issues(items,turns){
 if(!Array.isArray(items)||items.length>10)throw Error("Invalid critical issues.");
 return items.map(v=>{
  if(!v||![v.quote,v.reasonEn,v.reasonZh].every(text)||!turns.some(t=>t.role==="candidate"&&t.id===v.turnId&&t.text.includes(v.quote)))throw Error("重大問題引用不符 / Invalid issue evidence.");
  return {turnId:v.turnId,quote:v.quote,reasonEn:v.reasonEn,reasonZh:v.reasonZh};
 });
}
function capCritical(score,criticalIssues){
 const result={...score,criteria:score.criteria.map(c=>({...c})),criticalIssues};
 if(criticalIssues.length){const c=result.criteria.find(c=>c.key==="reasoning");c.score=Math.min(c.score,10);}
 result.total=result.criteria.reduce((n,c)=>n+c.score,0);return result;
}
function questionScore(v,turn){
 if(!v||v.turnId!==turn.id||![v.quote,v.reasonEn,v.reasonZh,v.improveEn,v.improveZh].every(text)||!turn.text.includes(v.quote)||!keys.every(k=>Number.isInteger(v.scores?.[k])&&v.scores[k]>=0&&v.scores[k]<=25))throw Error("逐題評分缺少有效原文 / Invalid per-question score.");
 const criticalIssues=issues(v.criticalIssues,[turn]);
 const scores=Object.fromEntries(keys.map(k=>[k,v.scores[k]]));if(criticalIssues.length)scores.reasoning=Math.min(scores.reasoning,10);
 return {turnId:turn.id,scores,total:Object.values(scores).reduce((a,b)=>a+b,0),quote:v.quote,reasonEn:v.reasonEn,reasonZh:v.reasonZh,improveEn:v.improveEn,improveZh:v.improveZh,criticalIssues};
}
function finalReport(reply,turns,sentences=null){
 let v=json(reply);
 const candidates=turns.filter(t=>t.role==="candidate");
 if(sentences&&v?.overallByCriterion&&v?.byAnswerTurn){
   const resolve=(item,turnId)=>{
     const source=sentences.find(s=>s.id===item?.sentenceId);
     if(!source||(turnId!==undefined&&source.turnId!==turnId))throw Error("Invalid behavioral score evidence.");
     return {...item,turnId:source.turnId,quote:source.text};
   };
   const criteria=keys.map(key=>({...resolve(v.overallByCriterion[key]),key}));
   const perQuestion=candidates.map(t=>{
     const item=resolve(v.byAnswerTurn[t.id],t.id);
     if(typeof item.critical!=="boolean")throw Error("Invalid behavioral critical issue.");
     return {...item,criticalIssues:item.critical?[{turnId:t.id,quote:item.quote,reasonEn:item.reasonEn,reasonZh:item.reasonZh}]:[]};
   });
   v={criteria,perQuestion,criticalIssues:[]};reply=JSON.stringify(v);
 }
 const overallIssues=issues(v.criticalIssues,turns);
 if(!Array.isArray(v.perQuestion)||v.perQuestion.length!==candidates.length)throw Error("逐題評分尚未完成，請重試 / Missing question scores.");
 const perQuestion=candidates.map(t=>{const rows=v.perQuestion.filter(x=>x?.turnId===t.id);if(rows.length!==1)throw Error("Duplicate or missing answer score.");const item=questionScore(rows[0],t);const extra=overallIssues.filter(i=>i.turnId===t.id&&!item.criticalIssues.some(x=>x.quote===i.quote));return questionScore({...item,criticalIssues:[...item.criticalIssues,...extra]},t);});
 const criticalIssues=perQuestion.flatMap(x=>x.criticalIssues);
 return {...capCritical(scorecard(reply,turns),criticalIssues),perQuestion};
}
async function retry(root,p,{request,model}){
 const folder=folderFor(root,p.id),file=path.join(folder,"replay.json");
 const doc=JSON.parse(await fs.readFile(file,"utf8"));
 if(doc.meeting.kind!=="self")throw Error("Only personal practice can be retried.");
 const turn=doc.turns.find(t=>t.id===p.turnId&&t.role==="candidate"),question=doc.turns.find(t=>t.id===p.turnId-1&&t.role==="interviewer");
 if(!turn||!question||typeof p.text!=="string"||!p.text.trim()||p.text.length>6000)throw Error("請選擇題目並輸入 1–6000 字的重答 / Select a question and enter an answer.");
 const prior=(doc.meeting.retries||[]).filter(r=>r.turnId===turn.id);
 if(prior.length>=10)throw Error("每題最多保留十次重答 / Ten retries per question maximum.");
 if((p.previousAttemptId||null)!==(prior.at(-1)?.id||null))throw Error("重答紀錄已更新，請重新開啟 / Retry history changed; reopen it.");
 const beforeText=prior.at(-1)?.afterText||turn.text,afterText=p.text.trim();
 if(beforeText===afterText)throw Error("請先修改回答再比較 / Revise your answer before comparing.");
 const input={resume:doc.meeting.resume||"",job:doc.meeting.job||"",question,before:{...turn,text:beforeText},after:{...turn,text:afterText}};
 const v=json(await request("candidateCompare",{model,evidence:input}));
 if(!v||![v.reasonEn,v.reasonZh].every(text))throw Error("Invalid comparison feedback.");
 const before=capCritical(scorecard(JSON.stringify(v.before),[input.before]),issues(v.before.criticalIssues,[input.before]));
 const after=capCritical(scorecard(JSON.stringify(v.after),[input.after]),issues(v.after.criticalIssues,[input.after]));
 const attempt={id:randomUUID(),at:new Date().toISOString(),turnId:turn.id,beforeText,afterText,before,after,delta:after.total-before.total,reasonEn:v.reasonEn,reasonZh:v.reasonZh};
 doc.meeting.retries=[...(doc.meeting.retries||[]),attempt];
 await fs.writeFile(file+".tmp",JSON.stringify(doc));await fs.rename(file+".tmp",file);
 return doc;
}
function markdown(meeting,en){
 const title=en?"Question feedback":"逐題回饋";
 let out=(meeting.score?.perQuestion||[]).map(q=>"\n\n### "+title+" "+q.turnId/2+" · "+q.total+" / 100\n\n> "+q.quote+"\n\n"+(en?q.reasonEn:q.reasonZh)+"\n\n"+(en?q.improveEn:q.improveZh)).join("");
 for(const r of meeting.retries||[])out+="\n\n## "+(en?"Retry comparison":"重答比較")+" · "+r.turnId/2+"\n\n"+r.before.total+" → "+r.after.total+" ("+(r.delta>=0?"+":"")+r.delta+")\n\n"+(en?"Before":"前一版")+"\n\n> "+r.beforeText.replace(/\n/g,"\n> ")+"\n\n"+(en?"After":"重答")+"\n\n> "+r.afterText.replace(/\n/g,"\n> ")+"\n\n"+(en?r.reasonEn:r.reasonZh)+require("./self-practice.cjs").scoreMarkdown(r.after,en);
 return out;
}
module.exports={finalReport,questionScore,issues,retry,markdown};
