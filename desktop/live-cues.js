"use strict";
// Local lexical matching; the displayed sentence is copied from the user's own document.
const interviewTopics=[
 /latenc|timing|timestamps?|延遲|延迟|耗時|耗时|時間戳|时间戳/i,
 /measur|benchmark|量測|量测|測量|测量/i,
 /receipts?|收據|收据/i,/invoices?|發票|发票/i,/duplicates?|重複|重复|查重/i,
 /missing|dropped|遺失|遗失|丟失|丢失|缺少/i,/identifiers?|numbers?|編號|编号/i,
 /compar|比對|比对|比較|比较/i,/files?|檔案|文件|档案/i,
 /videos?|clips?|影片|視頻|视频/i,/camera|相機|攝影機|影像/i,
 /deploy|rollout|部署|上線/i,/quality|accuracy|品質|精度|準確/i,
 /memor(y|ies)|記憶體|内存/i,/pipelines?|管線|流程/i,
 /how many|how much|多少|幾筆|几笔|幾個|几个|median|中位數/i
];
function resumeCue(question,resume){
 if(!question||!resume)return "";
 const terms=new Set(question.toLowerCase().match(/[a-z]{3,}|[\u3400-\u9fff]{2}/g)||[]);
 const stop=new Set("the did how you your what which was were does can with for and why every from before after that this have use could would".split(" "));
 const topics=interviewTopics.filter(p=>p.test(question));let best="",high=0;
 for(const s of resumeSentences(resume)){
  const lower=s.toLowerCase();if(!s||s.length>550)continue;
  let score=topics.filter(p=>p.test(s)).length*2;
  for(const term of terms)if(!stop.has(term)&&lower.includes(term))score++;
  if(/多少|how many|how much|median|中位/i.test(question)&&score>0&&/\d/.test(s))score+=3;
  if(score>high&&score>=2){best=s;high=score;}
 }
 return best;
}
function statusLabel(value) {
 const labels={
   queued:["等待送出","Queued"],sent:["已送出","Sent"],streaming:["回答中","Writing"],
   completed:["已完成","Complete"],failed:["失敗","Failed"],interrupted:["中斷","Interrupted"],
   pending:["待翻譯","Translation pending"],cancelled:["尚未翻譯","Untranslated"],
   unknown:["未記錄","Unrecorded"]
 };
 return labels[value]?bi(...labels[value]):"";
}
function roleName(role) {
 return role==="candidate"?bi("我的實答","My answers"):role==="interviewer"?bi("面試官","Interviewer"):role==="reference"?bi("播放素材","Reference playback"):bi("待確認說話者","Unassigned speaker");
}
function priorTurns(){
 const roles=["interviewer","candidate"];
 if(state.rows.some(row=>row.role==="unknown"))roles.push("unknown");
 if(state.rows.some(row=>row.role==="reference"))roles.push("reference");
 return '<div class="speaker-history">'+roles.map(role=>'<section class="pane speaker-track"><h2>'+roleName(role)+'</h2><div id="log-'+role+'" class="speaker-log" tabindex="0" aria-label="'+roleName(role)+'"></div></section>').join("")+'</div>';
}
function historyLine(t){
 const question=t.liveQuestion,failed=["failed","interrupted"].includes(question?.status);
 const controls=state.active&&!state.offlineRun&&(t.role==="unknown"?
   btn("assign-candidate-"+t.id,bi("這是我","This is me"))+" "+(t.voiceConfirmable&&(state.panel||!state.voiceConfirmed)?btn("assign-remember-"+t.id,bi("確認並記住面試官","Confirm and remember interviewer")):btn("assign-interviewer-"+t.id,bi("這是面試官","This is the interviewer"))):
   !state.transcriptOnly&&t.role==="interviewer"&&(failed||(!question&&!t.question))?btn("answer-now-"+t.id,failed?bi("重試這題","Retry this question"):bi("用這段話產生提示","Get a hint for this turn")):"");
 const clarify=state.active&&!state.offlineRun&&!state.transcriptOnly&&t.role==="interviewer"&&!question&&!t.question?
   '<details><summary>'+bi("修正問題文字","Edit question")+'</summary><textarea data-question-edit="'+t.id+'" maxlength="4000" aria-label="'+bi("送給 AI 的問題","Question for AI")+'">'+esc(t.editedQuestion??t.text)+'</textarea>'+
   btn("clarify-turn-"+t.id,bi("用修正後的問題回答","Answer edited question"))+'</details>':"";
 return '<small>'+clock(t.ms)+(question?" · "+esc(statusLabel(question.status)):"")+'</small><p>'+esc(t.text)+'</p>'+
   (t.translation||t.translationError?'<p class="prior-translation">'+esc(t.translation||localMessage(t.translationError))+'</p>':'')+
   (t.answer||t.savedCue?.text?'<details><summary>'+T("回答建議")+'</summary><p>'+esc(t.answer||t.savedCue.text)+'</p></details>':'')+(controls||"")+clarify;
}
// Reuse transcript nodes, including open details, keyboard focus, and each speaker's scroll anchor.
function captureHistory(){
 const saved=new Map();
 for(const log of document.querySelectorAll(".speaker-log")){
   const atBottom=log.scrollHeight-log.clientHeight-log.scrollTop<4;
   const first=!atBottom&&Array.from(log.children).find(el=>el.offsetTop+el.offsetHeight>log.scrollTop);
   saved.set(log.id,{log,atBottom,anchor:first||null,offset:first?log.scrollTop-first.offsetTop:0,top:log.scrollTop,focus:log.contains(document.activeElement)?document.activeElement:null});
 }
 return saved;
}
function syncHistory(saved){
 const lanes=new Map();
 for(let log of document.querySelectorAll(".speaker-log")){
   const old=saved.get(log.id);
   if(old){log.replaceWith(old.log);log=old.log;}
   lanes.set(log.id.slice(4),{log,old,count:0});
 }
 for(const row of state.rows){
   const lane=lanes.get(row.role);
   if(!lane)continue;
   const {log}=lane;
   let el=row.historyElement;
   if(!el){
     el=document.createElement("article");el.className="history-line";el.dataset.turn=String(row.id);
     row.historyElement=el;
   }
   if(el.parentNode!==log){
     const at=log.children[lane.count];log.insertBefore(el,at||null);
   }
   const stamp=[deskLocale(),state.active,!!row.question,row.text,row.translation,row.translationError,row.answer,row.savedCue?.text,row.liveQuestion?.status,row.role,row.voiceConfirmable,state.voiceConfirmed];
   if(!row.historyStamp||stamp.some((v,i)=>v!==row.historyStamp[i])){
     const open=el.querySelector("details")?.open;
     let body=el.querySelector(".turn-body");
     if(!body){body=document.createElement("div");body.className="turn-body";el.prepend(body);}
     body.innerHTML=historyLine(row);
     if(open&&el.querySelector("details"))el.querySelector("details").open=true;
     row.historyStamp=stamp;
   }
   let audio=el.querySelector("audio");
   if(row.role==="unknown"&&row.reviewUrl){
     if(!audio){audio=document.createElement("audio");audio.controls=true;audio.preload="none";el.append(audio);}
     audio.setAttribute("aria-label",bi("重聽這段發言","Replay this voice"));
     if(audio.src!==row.reviewUrl)audio.src=row.reviewUrl;
   }else if(audio){audio.pause();audio.remove();}
   lane.count++;
 }
 for(const {log,old} of lanes.values()){
   if(old?.focus?.isConnected)old.focus.focus({preventScroll:true});
   log.scrollTop=!old||old.atBottom?log.scrollHeight:old.anchor?.parentNode===log?old.anchor.offsetTop+old.offset:old.top;
 }
}

// A quick answer must fill the requested slot with a unique, verbatim résumé sentence.
// General lexical matches remain excerpts. No completion request runs in this path.
const quickFacts=[
 {
  question:/^(?:(?:which|what) (?:field|key|identifier) did you (?:use to (?:match|compare)|(?:match|compare)(?: to (?:find|identify))?) (?:the )?(?:duplicate )?invoices|你(?:是)?用哪(?:一)?個(?:欄位|鍵值)(?:比對|核對)(?:重複的?)?發票)$/i,
  source:/^(?:I (?:matched|compared) (?:the )?invoice (?:numbers?|identifiers?|codes?)(?: (?:across|in) both files)?|I (?:matched|compared) invoices (?:by|using) (?:the )?[\w -]{1,36}(?:number|identifier|code)|我用[\u3400-\u9fff]{1,12}(?:編號|識別碼)(?:比對|核對)發票)[.!。]$/i
 },{
  question:/^(?:who|which (?:team|role)) signed off(?: on the release)?$|^(?:誰|哪個團隊)(?:簽核|核准)(?:這次)?(?:發布|上線)$/i,
  source:/^(?:The (?:[\w-]+ ){0,3}(?:owner|lead|team|manager|director) signed off(?: on the release)?|(?:[\u3400-\u9fff]{1,8})(?:團隊|主管|負責人)(?:簽核|核准)(?:這次)?(?:發布|上線))[.!。]$/i
 },{
  question:/^who reviewed (?:the )?discrepancies with you$|^誰和你(?:一起)?核對(?:這些)?差異$/i,
  source:/^(?:I reviewed (?:the )?discrepancies with (?:the |our )?[\w -]{1,45}(?:team|manager|director)|我和[\u3400-\u9fff]{1,12}(?:團隊|主管)(?:一起)?核對差異)[.!。]$/i
 },{
  question:/^(?:(?:how many|what number of) (?:recorded |camera )*(?:clips|videos) did you (?:use|replay)|你(?:重播|使用|用了|重播了)(?:多少|幾)段(?:影片|錄影))$/i,
  source:/^(?:I (?:replayed|used) (?:the same )?\d+ (?:recorded |camera )*(?:clips|videos)(?: (?:for|in) (?:each|every) (?:test )?run)?|我(?:使用|重播)了?\d+段(?:相機)?影片)[.!。]$/i
 },{
  question:/^(?:what timestamps did you (?:collect|log)(?: in (?:that|the) replay)?|你(?:記錄|收集)了?哪些時間戳)$/i,
  source:/^(?:I (?:logged|collected) (?:the )?[\w-]+ and [\w-]+ timestamps(?: for (?:each|every) frame)?|我(?:記錄|收集)了?[\u3400-\u9fff]{1,15}和[\u3400-\u9fff]{1,15}時間戳)[.!。]$/i
 },{
  question:/^(?:which latency statistic did you report and what were the values|what (?:was|were) the median latency(?: values)?|(?:中位數延遲|延遲中位數)是多少)$/i,
  source:/^(?:Median latency was \d+(?:\.\d+)? (?:ms|milliseconds)(?: in the baseline and \d+(?:\.\d+)? (?:ms|milliseconds) in the repeat run)?|延遲中位數為\d+(?:\.\d+)?毫秒)[.!。]$/i
 },{
  question:/^(?:how did you (?:test|verify|validate) (?:the )?rollback|你(?:怎麼|如何)(?:測試|驗證)回滾)$/i,
  source:/^(?:I (?:rehearsed|tested|verified|validated) (?:the )?rollback in [\w-]+|我在[\u3400-\u9fff]{1,8}環境(?:演練|驗證|測試)回滾)[.!。]$/i
 }
];
const sentenceSplitter=new Intl.Segmenter("zh",{granularity:"sentence"});
let cachedResume,profileSentences=[];
function resumeSentences(resume){
 if(resume!==cachedResume){
  cachedResume=resume;
  profileSentences=resume.split(/\r?\n/).flatMap(line=>Array.from(sentenceSplitter.segment(line),s=>s.segment.trim()).filter(Boolean));
 }
 return profileSentences;
}
function questionKey(text){
 return text.normalize("NFKC").toLowerCase().trim().replace(/[.?？！。!]+$/u,"").replace(/[’]/g,"'").replace(/\s+/g," ").trim();
}
function availableCards(){
 const bank=state.quickCards;
 return bank&&bank.resume===state.resume&&bank.job===state.job?bank.cards:[];
}
function eligibleQuote(quote){
 return quote.length>0&&quote.length<=240&&resumeSentences(state.resume).includes(quote)&&
  !/\b(?:caus\w*|because|due to|led to|resulted in|saved?|cut|reduc\w*|improv\w*|thanks to)\b|導致|造成|因此|使得|下降了|提升|降低/i.test(quote);
}
function addQuickCard(question,quote){
 question=question.trim();quote=quote.trim();
 if(question.length<4||question.length>250||!quote||quote.length>240||!resumeSentences(state.resume).includes(quote))
  throw Error(bi("請輸入問題，並貼上一句完整的履歷原文（最多 240 字）。","Enter a question and one complete résumé sentence, up to 240 characters."));
 if(!eligibleQuote(quote))
  throw Error(bi("請選單純描述觀察或做法的原句。","Choose a sentence that states an observation or a method."));
 const cards=availableCards().filter(c=>questionKey(c.question)!==questionKey(question));
 if(cards.length>=50)throw Error(bi("這次準備最多可存 50 題。","This preparation supports up to 50 questions."));
 state.quickCards={resume:state.resume,job:state.job,cards:[...cards,{question,quote}]};
}
function practiceSuggestions(){
 const prep=state.practice;
 if(!prep||prep.resume!==state.resume||prep.job!==state.job)return "";
 const cards=availableCards(),saved=q=>cards.some(c=>questionKey(c.question)===questionKey(q));
 return pane(T("面談前練習"),prep.cards.map((c,i)=>'<article><h3>'+esc(c.question)+'</h3><blockquote>'+esc(c.quote)+'</blockquote>'+
  (saved(c.question)?'<p>'+bi("已儲存短答","Opening line saved")+'</p>':eligibleQuote(c.quote)?btn("practice-card-"+i,bi("我確認這句能回答此題","Use this sentence as my answer")):"")+'</article>').join(""));
}
function quickCardEditor(){
 const cards=availableCards();
 return '<details><summary>'+bi("準備自己的即時短答","Prepare your own opening lines")+'</summary><p>'+
  bi("遇到同一句提問，就顯示你選的履歷原句。可用中文或英文設題，保留到關閉 Desk 為止。","When the same question comes up, Desk shows your chosen résumé sentence. Add questions in either language. They stay available until you close Desk.")+'</p>'+
  '<label>'+bi("預期問題","Expected question")+'<input id="card-question" maxlength="250"></label>'+
  '<label>'+bi("履歷中的完整原句","One complete sentence from your résumé")+'<textarea id="card-quote" maxlength="240"></textarea></label>'+
  btn("card-add",bi("儲存短答","Save opening line"))+cards.map((c,i)=>'<article><p>'+esc(c.question)+'</p><blockquote>'+esc(c.quote)+'</blockquote>'+btn("card-remove-"+i,bi("移除","Remove"))+'</article>').join("")+'</details>';
}
function quickAnswer(question,resume,cards){
 if(!question||!resume)return "";
 const card=(cards??availableCards()).find(c=>questionKey(c.question)===questionKey(question));
 if(card&&resumeSentences(resume).includes(card.quote))return card.quote;
 // Only accept fully matched question forms. Unrecognised qualifiers, actions,
 // negation, different units and tied source sentences fall through to the model.
 const q=question.split(/\bI meant\b|我的意思是|我是問/i).at(-1).trim()
   .replace(/^(?:moving on to releases,?\s*|接著聊相機測試[。，]\s*)/i,"")
   .replace(/[,，]/g," ").replace(/[.?？！。!]+$/u,"").replace(/\s+/g," ").trim();
 const fact=quickFacts.find(f=>f.question.test(q));
 if(!fact)return "";
 const lines=resumeSentences(resume);
 const candidates=lines.filter(s=>s.length<=190&&fact.source.test(s)&&
    !/\b(?:not|never|no|instead|without|except|because)\b|沒|未|並非|不含|不曾/i.test(s));
 const unique=new Set(candidates);
 if(unique.size!==1)return "";
 const line=candidates[0];
 const qualifiers=[/camera|相機/i,/recorded|錄製/i,/release|發布|上線/i];
 if(qualifiers.some(scope=>scope.test(q)&&!scope.test(line)))return "";
 // A second measurement may be worded differently or belong to another project.
 // Treat it as ambiguous even if it doesn't have the expected sentence structure.
 const numericTopic=/clips?|videos?|影片|錄影/i.test(q)?/clips?|videos?|影片|錄影/i:
   /latency|延遲/i.test(q)?/latency|延遲/i:null;
 if(numericTopic&&lines.some(other=>other!==line&&numericTopic.test(other)&&/\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|dozen)\b|[一二三四五六七八九十]段/i.test(other)))return "";
 return line;
}
function quickPanel(them){
 const partial=state.partial;
 const answer=partial?(partial.type==="captionEnd"?partial.quickAnswer:""):them?.quickAnswer;
 if(!answer)return "";
 return '<p class="labels">'+(partial?bi("可先這樣說 · 等待逐字稿確認","Opening line · transcript pending"):bi("可先這樣說 · 履歷原句","Opening line · résumé wording"))+'</p><blockquote id="quick-answer">'+esc(answer)+'</blockquote>';
}
function liveCue(them,resume=state.resume){
 const partial=state.partial;
 const text=partial?.text||them?.text||"";
 const currentMs=partial?.ms??them?.ms??0;
 const previous=state.rows.findLast(t=>t.role==="candidate"&&t.ms<currentMs);
 if(state.cueKey!==text||state.cueResume!==resume||state.cuePrevious!==previous?.id){
  state.cueKey=text;state.cueResume=resume;state.cuePrevious=previous?.id;
  state.cue=resumeCue(text,resume);state.contextCue=false;
  if(!state.cue&&previous&&/如果|那麼|接下來|不一致|為什麼|what if|what next|why|in that case|how so/i.test(text)){
   state.cue=resumeCue(previous.text,resume);state.contextCue=!!state.cue;
  }
 }
 return (partial?'<p class="labels">'+bi("即時字幕・辨識中","Live caption · provisional")+'</p><p id="live-caption">'+esc(partial.text)+'</p>':'')+
 (state.cue?'<p class="labels">'+(state.contextCue?bi("上一輪作答的履歷依據","Résumé excerpt for your preceding answer"):bi("相關履歷原文","Related résumé excerpt"))+'</p><blockquote id="live-cue">'+esc(state.cue)+'</blockquote>':'');
}
