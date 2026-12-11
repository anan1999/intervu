"use strict";
// Install before sending a cue. Both timestamps use the renderer's monotonic clock.
// This measures receipt-to-visible UI overhead; an audio-end benchmark must supply
// a separately synchronized timestamp and its own semantic correctness assertion.
async function measurePaint(run,expected,send){
  await run(`(()=>{
    const expected=${JSON.stringify(expected)};
    window.__deskPaint=new Promise(resolve=>{
      const timer=setTimeout(()=>{document.removeEventListener("desk-cue-visible",visible);resolve(null);},5000);
      function visible(event){
        const cue=event.detail;
        if(cue.meeting!==expected.meeting||cue.revision!==expected.revision||event.target.textContent!==expected.text)return;
        clearTimeout(timer);document.removeEventListener("desk-cue-visible",visible);
        resolve({revision:cue.revision,received:cue.receivedAt,visible:cue.at,elapsed:cue.at-cue.receivedAt});
      }
      document.addEventListener("desk-cue-visible",visible);
    });return true;
  })()`);
  await send();
  return run("window.__deskPaint");
}
function percentiles(times){
  if(!times.length)return {p50:null,p95:null};
  const sorted=times.toSorted((a,b)=>a-b);
  const at=p=>Math.round(sorted[Math.ceil(sorted.length*p)-1]*10)/10;
  return {p50:at(.5),p95:at(.95)};
}
module.exports={measurePaint,percentiles};
