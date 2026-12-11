"use strict";
const fs=require("node:fs"),path=require("node:path"),scene=require("./mixed-interview.json");
const folder=path.resolve(process.argv[2]),t=JSON.parse(fs.readFileSync(path.join(folder,"trace.json"),"utf8"));
const marks=t.events.filter(e=>e.type==="reference"&&e.role==="interviewer");
const norm=s=>s.toLowerCase().replace(/[^\p{L}\d]+/gu," ").trim();
const first=s=>s.trim().split(/(?<=[.!?。！？])\s+(?=[A-Z\p{Script=Han}])/u)[0];
const rows=t.rows.filter(r=>r.role==="interviewer");
function roundAt(ms){
  const ends=marks.filter(m=>m.mark==="end"&&m.audioMs>=ms-180);
  return ends[0]?.q;
}
const roundFor=e=>{
  const row=rows.find(r=>r.id===(e.turn??e.questionId));
  return roundAt(e.ms??row?.ms??Infinity);
};
const rounds=scene.rounds.map((r,i)=>{
  const q=i+1,end=marks.filter(m=>m.q===q&&m.mark==="end").at(-1);
  if(!end)throw Error("Missing acoustic endpoint for "+q);
  const next=marks.find(m=>m.q===q+1&&m.mark==="start")?.at??t.end;
  const belongs=e=>roundFor(e)===q;
  const shown=t.measured.filter(e=>["paint","opening"].includes(e.evt)&&belongs(e)).sort((a,b)=>a.at-b.at);
  const evidence=norm(r.evidence);
  // Deliberately conservative: the complete gold sentence must appear in the
  // first speakable sentence. Keep all raw first sentences for human review.
  const literal=e=>norm(first(e.text))===evidence||norm(first(e.text))==="my résumé records "+evidence;
  // Grade an explicitly limited answer separately. It must still include the
  // entire gold claim in the SAME first sentence and add no new numeric claim.
  // Only these questions refer to a particular run, set, or condition.
  const qualified=e=>{
    if(![1,5,7].includes(q))return false;
    const pair=first(e.text).split(/,\s*but\s+/iu);
    return pair.length===2&&/^I (?:can't|cannot) (?:identify|confirm|verify|establish)\b/iu.test(pair[0])&&
      !/\d/.test(pair[0])&&norm(pair[1])===evidence;
  };
  const correct=e=>literal(e)||qualified(e);
  const hit=shown.find(e=>e.at>=end.at&&e.at<next&&correct(e));
  const segment=t.events.find(e=>e.type==="segment"&&e.role==="interviewer"&&roundAt(e.ms)===q&&e.endMs>=end.audioMs-300);
  const queued=t.measured.find(e=>e.evt==="questionStatus"&&e.status==="queued"&&belongs(e));
  const begun=t.measured.find(e=>e.evt==="answerStart"&&belongs(e));
  const complete=t.measured.find(e=>e.evt==="answer"&&belongs(e));
  const request=(t.timings||[]).find(e=>e.kind==="suggest"&&begun&&e.start>=begun.at-75&&e.start<(complete?.at??next)&&
      (!e.question||rows.some(x=>roundAt(x.ms)===q&&e.question.includes(x.text))));
  const since=time=>Number.isFinite(time)?Math.round(time-end.at):null;
  return {q,question:r.lead+r.question,expected:r.evidence,videoSec:+((end.at-t.start)/1000).toFixed(1),firstCorrectMs:since(hit?.at),
    via:hit?.evt??null,qualified:!!(hit&&qualified(hit)),early:shown.some(e=>e.at<end.at),wrongFirst:!!(shown[0]&&!correct(shown[0])),stale:!!(shown[0]&&shown[0].at>=next),
    transcript:rows.filter(x=>roundAt(x.ms)===q).map(x=>x.text),heardMs:since(segment?.at),
    asrQueueMs:segment?.queueMs??null,decodeMs:segment?.decodeMs??null,queuedMs:since(queued?.at),
    modelStartMs:since(request?.start),firstTokenMs:since(request?.firstToken),verifiedMs:since(complete?.at),
    firstSentences:shown.map(e=>({atMs:since(e.at),text:first(e.text),kind:e.evt}))};
});
const values=rounds.map(r=>r.firstCorrectMs).filter(Number.isFinite).sort((a,b)=>a-b);
const percentile=p=>values[Math.ceil(values.length*p)-1]??null;
const overall={correct:values.length,total:rounds.length,wrongFirst:rounds.filter(r=>r.wrongFirst).length,
  early:rounds.filter(r=>r.early).length,stale:rounds.filter(r=>r.stale).length,p50Ms:percentile(.5),p95Ms:percentile(.95),
  meanMs:values.length?Math.round(values.reduce((a,b)=>a+b)/values.length):null};
fs.writeFileSync(path.join(folder,"score.json"),JSON.stringify({overall,rounds},null,2));
console.log(overall);for(const r of rounds)console.log(r.q,r.firstCorrectMs,r.firstSentences[0]?.text??"no visible hint");
