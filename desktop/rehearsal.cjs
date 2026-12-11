"use strict";
const fs=require("node:fs/promises");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {pathToFileURL}=require("node:url");
const {spawn}=require("node:child_process");
const idPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const speechScript=`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$s=New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
 $speak=[IO.File]::ReadAllText($env:INTERVU_SPEECH_INPUT)|ConvertFrom-Json
 $voice=$s.GetInstalledVoices()|Where-Object {$_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq $speak.lang}|Select-Object -First 1
 if(!$voice){exit 12}
 $s.SelectVoice($voice.VoiceInfo.Name)
 $s.SetOutputToWaveFile($env:INTERVU_SPEECH_OUTPUT)
 $s.Speak([string]$speak.text)
} finally {$s.Dispose()}
`;
const reflections={
 accuracy:"我會先確認實際使用情境的品質門檻，再決定要不要上線。",
 measurement:"我會先核對量測條件，再看哪些差異還需要驗證。",
 diagnosis:"我想先隔離變因，再確認問題出在哪裡。",
 stakeholders:"我會先和使用者確認，他們最在意的驗收條件是什麼。",
 delivery:"我會先小規模驗證，再決定下一步。"
};
async function synthesize(folder,slot,lang,text){
 const input=path.join(folder,"speech.json"),output=path.join(folder,slot+".wav");
 await fs.writeFile(input,JSON.stringify({lang,text}));
 const exe=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
 await new Promise((ok,fail)=>{
   const child=spawn(exe,["-NoProfile","-NonInteractive","-Command",speechScript],{windowsHide:true,stdio:"ignore",timeout:60000,env:{...process.env,INTERVU_SPEECH_INPUT:input,INTERVU_SPEECH_OUTPUT:output}});
   child.once("error",fail);
   child.once("close",code=>code===0?ok():fail(Error(code===12?"請在 Windows 安裝"+(lang==="zh"?"中文":"英文")+"文字轉語音語音包，然後重試。":"Windows 產生測試音檔失敗。")));
 });
}
function folderFor(root,id){
 const uuid=id.slice("practice:".length);
 if(!id.startsWith("practice:")||!idPattern.test(uuid))throw Error("無效的演練場次");
 return path.join(root,uuid);
}
async function read(root,id){
 const folder=folderFor(root,id);
 const result=JSON.parse(await fs.readFile(path.join(folder,"replay.json"),"utf8"));
 result.turns.forEach((t,i)=>{
   const file=result.meeting.kind==="self" ? (t.role==="interviewer"?(/^question-\d+-(zh|en)\.wav$/.test(t.voiceFile||"")?t.voiceFile:null):(/^answer-[a-f0-9-]{36}\.webm$/.test(t.file||"")?t.file:null)) : i+".wav";
   if(file)t.clip=pathToFileURL(path.join(folder,file)).href;
 });
 return result;
}
async function remove(root,id){
 const folder=folderFor(root,id);
 const [parent,target]=await Promise.all([fs.realpath(root),fs.realpath(folder)]);
 if(path.dirname(target)!==parent||path.basename(target)!==path.basename(folder)||
    (await fs.lstat(folder)).isSymbolicLink())throw Error("Invalid rehearsal directory.");
 // The exact UUID directory contains this saved rehearsal's replay and clips.
 await fs.rm(target,{recursive:true});
}
async function history(root,onDamaged=()=>{}){
 let dirs;
 try{dirs=await fs.readdir(root,{withFileTypes:true});}catch(e){if(e.code==="ENOENT")return [];throw e;}
 const list=[];
 for(const d of dirs.filter(d=>d.isDirectory()&&idPattern.test(d.name))){
   const expected="practice:"+d.name;
   const usable=o=>o?.id===expected && typeof o.title==="string" && typeof o.status==="string";
   try{
     const index=JSON.parse(await fs.readFile(path.join(root,d.name,"index.json"),"utf8"));
     if(!usable(index))throw Error("Invalid practice index");
     list.push(index);
   }catch{
     onDamaged(expected);
     // Recover the listing without touching a damaged file, even on read-only media.
     try{
       const {meeting}=JSON.parse(await fs.readFile(path.join(root,d.name,"replay.json"),"utf8"));
       if(usable(meeting)){const {id,title,at,status,kind}=meeting;list.push({id,title,at,status,kind});}
     }catch{/* A single unreadable session must not hide other sessions. */}
   }
 }
 return sortHistory(list);
}
function sortHistory(rows){
 const time=r=>Number.isFinite(Date.parse(r.at))?Date.parse(r.at):-Infinity;
 return rows.sort((a,b)=>time(b)-time(a));
}
async function run({root,resume,job,title,model,request,audio,modelPath,progress}){
 if(typeof resume!=="string"||typeof job!=="string"||!resume.trim()||!job.trim()||resume.length>100000||job.length>100000)throw Error("請先匯入履歷並選擇職缺，各限十萬字元。");
 const uuid=randomUUID(),id="practice:"+uuid;
 await fs.mkdir(root,{recursive:true});
 const folder=path.join(root,".pending-"+uuid);
 await fs.mkdir(folder);
 let ms=0;
 const turns=[],context={resume,job,model};
 async function clip(text,role,lang){
   const slot=turns.length;
   await synthesize(folder,slot,lang,text);
   const manifest=path.join(folder,"turns.json");
   await fs.writeFile(manifest,JSON.stringify([{file:slot+".wav",role,ms}]));
   const segments=[];
   let duration=0;
   await audio(["fixture","--model",modelPath,"--fixture",manifest],v=>{
     if(v.type==="segment")segments.push(v.text);
     if(v.type==="clip")duration=v.durationMs;
   }).done;
   const heard=segments.join(" ").trim();
   if(!heard||!duration)throw Error("測試音檔沒有完整的辨識結果。");
   const translation=await request("rehearseTranslation",{model,lang,question:heard});
   const turn={id:slot+1,role,lang,ms,text:heard,script:text,translation,answer:"",sources:[]};
   turns.push(turn);ms+=duration+800;
   return turn;
 }
 async function answer(turn,dialogue){
   const reply=await request("rehearseAnswer",{...context,question:turn.text,dialogue});
   turn.answer=reply.text;turn.sources=reply.sources;
   return reply;
 }
 try{
   progress("模型正在根據履歷與職缺出題");
   const first=await request("rehearseQuestion",{...context,dialogue:""});
   progress("正在辨識英文題目、核對回答依據");
   const q=await clip(first,"interviewer","en");
   const reply=await answer(q,"");
   progress("正在辨識模擬應試者的中文發言");
   const candidate=await clip(reflections[reply.next]||"我會先核對這份經驗的細節，再說明我的判斷。","candidate","zh");
   const dialogue=JSON.stringify({firstQuestion:q.text,firstSuggestedAnswer:q.answer,simulatedSpokenReply:candidate.text});
   progress("模型正在根據上一輪內容追問");
   const follow=await request("rehearseQuestion",{...context,dialogue});
   const second=await clip(follow,"interviewer","en");
   await answer(second,dialogue);
   const index={id,title:"演練 · "+(title||"自訂職缺"),status:"saved",at:new Date().toISOString()};
   const summary=turns.filter(t=>t.role==="interviewer").map(t=>"• ["+new Date(t.ms).toISOString().slice(11,19)+"] "+t.translation).join("\n");
   const meeting={...index,kind:"practice",resume,job,summary};
   await fs.writeFile(path.join(folder,"replay.json"),JSON.stringify({meeting,turns}));
   await fs.writeFile(path.join(folder,"index.json"),JSON.stringify(index));
   await fs.unlink(path.join(folder,"speech.json"));await fs.unlink(path.join(folder,"turns.json"));
   await fs.rename(folder,folderFor(root,id));
   return id;
 }catch(error){
   await fs.rm(folder,{recursive:true,force:true});
   throw error;
 }
}
module.exports={run,read,history,sortHistory,folderFor,synthesize,remove};
