"use strict";
// Compare complete audible questions to their first visible answer on the paired eight-round scene.
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const scene=require("./blind-interviews/context.json");
const targets=[
  "The release lead signed off on production. I ran the validation.", null,
  "Operations approved the pilot.", "I changed the retry checklist. I verified the checklist with an offline replay.",
  "My colleague told me the handoff was too late.",
  "18 of 20 pilot devices passed. I don't have a fleet-wide pass rate in this record.", null,
  "Finance approved the payment."
];
function inspect(folder){
  const read=name=>JSON.parse(fs.readFileSync(path.join(folder,name+".json"),"utf8"));
  const trace=read("trace"),hashes=read("hashes");
  const marks=trace.events.filter(e=>e.type==="reference"&&e.role==="interviewer");
  const rows=new Map(trace.rows.map(row=>[row.id,row]));
  function roundOf(e){
    const ms=e.ms??rows.get(e.turn??e.questionId)?.ms;
    return marks.find(m=>m.mark==="end"&&m.audioMs>=ms-180)?.q;
  }
  const rounds=targets.map((expected,i)=>{
    const q=i+1,events=trace.measured.filter(e=>roundOf(e)===q);
    const end=marks.filter(e=>e.q===q&&e.mark==="end").at(-1).at;
    const cutoff=marks.find(e=>e.q===q+1&&e.mark==="start")?.at??trace.end;
    const sent=events.filter(e=>e.evt==="questionStatus"&&e.status==="sent");
    const visible=events.filter(e=>["opening","paint"].includes(e.evt)&&e.at<cutoff);
    assert.equal(sent.length,expected?1:0,"dispatch count, round "+q);
    if(!expected){assert.equal(visible.length,0,"unexpected hint, round "+q);return null;}
    const first=visible[0];
    assert.ok(first&&first.at>=end,"no timely visible hint for round "+q);
    assert.equal(first.text,expected,"first visible content, round "+q);
    const answer=events.find(e=>e.evt==="answer");
    assert.equal(answer.text,expected);
    assert.ok(answer.sources.length>0);
    for(const s of answer.sources){
      assert.ok(s.length>0&&s.spoken,"empty citation in round "+q);
      assert.equal(scene.resume.slice(s.start,s.start+s.length),s.quote);
      assert.ok(expected.includes(s.spoken));
    }
    const row=rows.get(sent[0].turn);
    const segment=trace.events.find(e=>e.type==="segment"&&e.role==="interviewer"&&e.ms===row.ms);
    assert.ok(segment);
    return {q,endpointMs:Math.round(segment.at-end-segment.decodeMs-segment.queueMs),queueMs:segment.queueMs,
      decodeMs:segment.decodeMs,dispatchWaitMs:Math.round(sent[0].at-segment.at),
      answerMs:Math.round(answer.at-sent[0].at),paintMs:Math.round(first.at-answer.at),
      totalMs:Math.round(first.at-end),sources:answer.sources.map(s=>[s.start,s.length])};
  });
  return {wavs:Array.from({length:24},(_,i)=>hashes[i+".wav"]),rounds};
}
const [before,after]=process.argv.slice(2).map(inspect);
assert.ok(before.wavs.every(h=>/^[a-f0-9]{64}$/.test(h)));
assert.deepEqual(before.wavs,after.wavs);
const fields=["endpointMs","queueMs","decodeMs","dispatchWaitMs","answerMs","paintMs","totalMs"];
for(const [i,prior] of before.rounds.entries()){
  const current=after.rounds[i];
  if(!prior){console.log(i+1,"silent in both");continue;}
  assert.deepEqual(current.sources,prior.sources);
  console.log(i+1,Object.fromEntries(fields.map(f=>[f,[prior[f],current[f]]])));
}
for(const [label,run] of [["before",before],["after",after]]){
  const totals=run.rounds.filter(Boolean).map(r=>r.totalMs).sort((a,b)=>a-b);
  console.log(label,{meanMs:Math.round(totals.reduce((a,b)=>a+b,0)/totals.length),
    medianMs:(totals[2]+totals[3])/2,maxMs:totals.at(-1)});
}
