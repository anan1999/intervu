"use strict";
// Conservative checks for common interview forms; the original question remains authoritative.
function intent(text){
 if(/\b(did you|was your|were you|have you|had you)\b/i.test(text))return "past";
 if(/\b(would you|what if|suppose|imagine)\b/i.test(text)||/^if\b/i.test(text))return "hypothetical";
 if(/\bwill you\b/i.test(text))return "future";
 return "general";
}
function validate(text,translation){
 if(typeof translation!=="string"||translation.trim().length<4||translation.length>1600)throw Error("Invalid question translation.");
 const kind=intent(text);
 if(kind==="past"&&((!/\bif\b/i.test(text)&&/如果|假設|假如/.test(translation))||/你會怎|你將/.test(translation)||!/當時|曾經|曾|過去|做過|用過|了/.test(translation)))throw Error("題目翻譯把過去經驗改成假設，請重試 / Question translation changed the timeframe.");
 if(kind==="hypothetical"&&!/如果|假設|假如|若|你會|您會/.test(translation))throw Error("假設題翻譯缺少假設條件 / Hypothetical condition missing.");
 if(kind==="future"&&!/將|接下來|未來|會/.test(translation))throw Error("未來題翻譯時間不一致 / Future timeframe missing.");
 return {translation:translation.trim(),intent:kind};
}
async function translateQuestion(request,text,model){
 let failure;
 for(let attempt=0;attempt<2;attempt++){
  const translated=await request("interviewTranslation",{question:text,intent:intent(text),model,retry:attempt>0});
  try{return validate(text,translated);}catch(e){failure=e;}
 }
 throw failure;
}
module.exports={intent,validate,translateQuestion};
