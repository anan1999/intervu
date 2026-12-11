"use strict";
const fs=require("node:fs/promises");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {randomUUID}=require("node:crypto");

async function writeJson(folder,name,value){
  const file=path.join(folder,name);
  await fs.writeFile(file+".tmp",JSON.stringify(value),"utf8");
  await fs.rename(file+".tmp",file);
}

async function openSession(root,samples,topic,locale){
  const catalog=JSON.parse(await fs.readFile(path.join(samples,"practice-topics.json"),"utf8"));
  if(!["edge","embedded","data","product"].includes(topic)||!Object.hasOwn(catalog,topic))throw Error("Select a practice topic.");
  const entry=catalog[topic], en=locale==="en";
  const script=entry.rounds.flatMap((r,i)=>{
    const file=suffix=>"offline-"+topic+"-"+String(i+1).padStart(2,"0")+"-"+suffix+".wav";
    return [
      {role:"interviewer",lang:r.qLang,text:r.q,translation:r.qLang==="en"?r.qZh:r.qEn,answer:r.a,
        directionZh:r.directionZh,directionEn:r.directionEn,file:file("q"),round:i+1},
      {role:"candidate",lang:"en",text:r.a,translation:r.aZh,answer:"",file:file("a"),round:i+1}
    ];
  });
  for(const s of script)await fs.access(path.join(samples,s.file));
  const uuid=randomUUID(),id="practice:"+uuid;
  const title=(en?entry.titleEn:entry.titleZh)+(en?" · Guided practice":" · 離線演練");
  const index={id,title,at:new Date().toISOString(),status:"interrupted",kind:"offline"};
  const doc={meeting:{...index,topic,resume:"",job:en?entry.jobEn:entry.jobZh,summary:""},turns:[]};
  const folder=path.join(root,uuid),pending=path.join(root,".pending-"+uuid);
  await fs.mkdir(root,{recursive:true});await fs.mkdir(pending);
  try{
    await writeJson(pending,"replay.json",doc);await writeJson(pending,"index.json",index);
    await fs.rename(pending,folder);
  }catch(e){await fs.rm(pending,{recursive:true,force:true});throw e;}
  return {
    manifest:{id,title,topic,script:script.map(s=>({...s,src:pathToFileURL(path.join(samples,s.file)).href}))},
    async record(slot,ms){
      if(!Number.isSafeInteger(slot)||slot<0||slot>=script.length||slot>doc.turns.length||!Number.isSafeInteger(ms)||ms<0)
        throw Error("Invalid playback position.");
      if(slot<doc.turns.length)return;
      const {file,...s}=script[slot];
      await fs.copyFile(path.join(samples,file),path.join(folder,slot+".wav"));
      const turns=[...doc.turns,{...s,id:slot+1,ms,script:s.text,sources:[]}];
      await writeJson(folder,"replay.json",{...doc,turns});doc.turns=turns;
    },
    async finish(){
      const complete=doc.turns.filter(t=>t.role==="candidate").length;
      const notes=script.filter(s=>s.role==="interviewer"&&s.round<=complete)
        .map(s=>s.round+". "+(en?s.directionEn:s.directionZh));
      doc.meeting.summary=[en?`Completed ${complete} of ${entry.rounds.length} practice rounds.`:
        `已完成 ${complete}／${entry.rounds.length} 輪演練。`,...notes].join("\n");
      doc.meeting.status="saved";await writeJson(folder,"replay.json",doc);
      await writeJson(folder,"index.json",{...index,status:"saved"});return id;
    }
  };
}
module.exports={openSession};
