"use strict";
// Inspect observed output without giving the model the round labels or grading criteria.
const fs=require("node:fs"),path=require("node:path");
const [folder,sceneFile]=process.argv.slice(2);
const trace=JSON.parse(fs.readFileSync(path.join(folder,"trace.json"),"utf8"));
const scene=JSON.parse(fs.readFileSync(sceneFile,"utf8"));
const marks=trace.events.filter(e=>e.type==="reference"&&e.role==="interviewer");
const rows=new Map(trace.rows.map(row=>[row.id,row]));
function roundOf(event){
  const start=event.ms??rows.get(event.turn??event.questionId)?.ms;
  return marks.find(m=>m.mark==="end"&&m.audioMs>=start-180)?.q;
}
const observed=scene.rounds.map((round,index)=>{
  const q=index+1;
  const end=marks.filter(m=>m.q===q&&m.mark==="end").at(-1);
  if(!end)throw Error("Missing acoustic endpoint for round "+q);
  const deadline=marks.find(m=>m.q===q+1&&m.mark==="start")?.at??trace.end;
  const events=trace.measured.filter(e=>roundOf(e)===q);
  const displayed=events.filter(e=>["opening","paint"].includes(e.evt)&&e.at>=end.at&&e.at<deadline)
    .sort((a,b)=>a.at-b.at);
  const paints=[];
  for(const e of displayed){
    if(!paints.some(p=>p.text===e.text))paints.push({ms:Math.round(e.at-end.at),text:e.text});
  }
  return {q,criterion:round.criterion,submitted:events.some(e=>e.evt==="questionStatus"&&e.status==="sent"),paints};
});
console.log(JSON.stringify(observed,null,2));
