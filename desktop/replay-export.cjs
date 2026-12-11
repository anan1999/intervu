"use strict";
const {scoreMarkdown}=require("./self-practice.cjs");
const {markdown:practiceMarkdown}=require("./practice-review.cjs");

function filename(meeting){
  const date=Date.parse(meeting.at);
  const prefix=Number.isFinite(date)?new Date(date).toISOString().slice(0,10)+"-":"";
  return "intervu-"+prefix+meeting.id.replace(/^practice:/,"")+".md";
}
function markdown(doc,en=false,sections={}){
  const {meeting,turns=[],gaps=[],questions=[],cues=[],audit}=doc;
  const t=(zh,english)=>en?english:zh;
  const label=r=>r==="interviewer"?t("面試官","Interviewer"):r==="candidate"?
    (["offline","practice"].includes(meeting.kind)?t("模擬應試者","Simulated candidate"):t("我","Me")):r==="reference"?t("播放素材","Reference playback"):t("待辨識","Unassigned");
  const stamp=ms=>[Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,"0")).join(":");
  const quote=s=>"> "+String(s).replace(/\r?\n/g,"\n> ");
  const version=q=>"#"+q.questionId+" · v"+(q.questionRevision??q.revision)+" · "+t("嘗試","attempt")+" "+q.attempt;
  const result=["# "+meeting.title,"## "+t("逐字稿","Transcript")];
  for(const row of turns){
    result.push("["+stamp(row.ms)+"] "+label(row.role)+"　"+row.text);
    if(row.translation)result.push(t("譯文","Translation")+"　"+row.translation);
  }
  if(gaps.length){
    result.push("## "+t("收音缺口","Capture gaps"));
    for(const gap of gaps)result.push("- ["+stamp(gap.ms)+"–"+stamp(gap.end)+"] "+label(gap.role)+" · "+gap.reason);
  }
  if(sections.hints!==false){
    const hints=[];
    for(const q of questions.filter(q=>q.answer))hints.push(version(q)+" · "+q.status+"\n\n"+q.answer);
    for(const row of turns.filter(row=>row.answer&&!questions.some(q=>q.turn===row.id&&q.answer===row.answer)))
      hints.push("["+stamp(row.ms)+"]\n\n"+row.answer);
    for(const c of cues)hints.push("["+stamp(c.ms)+"] "+(c.questionId?version(c)+" · ":"")+"cue "+c.revision+" · "+c.status+"\n\n"+c.text+(c.directionZh?"\n\n"+t("中文提點","Chinese note")+"　"+c.directionZh:""));
    if(hints.length)result.push("## "+t("回答提示","Answer hints"),...hints);
  }
  if(sections.revisions!==false&&questions.length){
    result.push("## "+t("問題修訂","Question revisions"));
    for(const q of questions)result.push(version(q)+" · "+q.status+" · ["+stamp(q.ms)+"–"+stamp(q.end)+"]\n\n"+q.text+
      (q.firstVisibleMs!=null?"\n\n"+t("首句可見","First visible")+"　"+(q.firstVisibleMs-q.end)+" ms":"")+
      "\n\n"+t("來源段落","Transcript segments")+"　"+(q.sourceTurns??[]).join(", "));
  }
  if(sections.audit!==false&&audit?.items?.length){
    result.push("## "+t("回放核對","Replay audit"));
    for(const item of audit.items)result.push("cue "+item.revision+" · "+item.verdict+"\n\n"+item.note);
  }
  if(sections.sources!==false){
    const seen=new Set(),lines=[];
    function references(rows,owner){
      for(const s of rows||[]){
        if(typeof s.quote!=="string"||!s.quote||!Number.isSafeInteger(s.start)||s.start<0||s.length!==s.quote.length||
            meeting.resume?.slice(s.start,s.start+s.length)!==s.quote)continue;
        const key=owner+"/"+s.start+"/"+s.length;if(seen.has(key))continue;seen.add(key);
        lines.push(owner+" · ["+s.start+", "+(s.start+s.length)+")\n\n"+quote(s.quote));
      }
    }
    for(const q of questions)references(q.sources,version(q));
    for(const row of turns)if(!questions.some(q=>q.turn===row.id&&q.answer===row.answer))references(row.sources,t("段落","Segment")+" "+row.id);
    for(const c of cues)references(c.sources,"cue "+c.revision);
    for(const item of audit?.items||[])references(item.sources,t("核對","Audit")+" · cue "+item.revision);
    if(lines.length)result.push("## "+t("履歷原文","Résumé evidence"),...lines);
  }
  result.push("## "+t("摘要","Summary"),en&&meeting.coach?[meeting.coach.quote,meeting.coach.reasonEn,meeting.coach.drillEn].join("\n"):meeting.summary||"");
  return result.join("\n\n")+scoreMarkdown(meeting.score,en)+practiceMarkdown(meeting,en);
}
module.exports={filename,markdown};
