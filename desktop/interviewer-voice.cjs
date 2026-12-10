"use strict";
const fs=require("node:fs/promises"),path=require("node:path"),{pathToFileURL}=require("node:url");
async function questionVoice(folder,question,lang,synthesize){
 if(!["en","zh"].includes(lang)||question.role!=="interviewer"||!Number.isInteger(question.id))throw Error("Invalid spoken question.");
 const text=lang==="en"?question.text:question.translation;
 if(typeof text!=="string"||!text.trim()||text.length>1600)throw Error("Question text is unavailable.");
 const slot="question-"+question.id+"-"+lang,file=slot+".wav",target=path.join(folder,file);
 async function valid(){try{const b=await fs.readFile(target);return b.length>44&&b.toString("ascii",0,4)==="RIFF"&&b.toString("ascii",8,12)==="WAVE";}catch{return false;}}
 if(!await valid()){
  try{await synthesize(folder,slot,lang,text);if(!await valid())throw Error("語音檔未完整產生 / Incomplete speech audio.");}
  catch(e){await fs.unlink(target).catch(()=>{});throw e;}
  finally{await fs.unlink(path.join(folder,"speech.json")).catch(()=>{});}
 }
 return {file,clip:pathToFileURL(target).href,lang};
}
module.exports={questionVoice};
