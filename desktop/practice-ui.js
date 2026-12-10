"use strict";
let selfSession=null, recorder=null, recordTimer;
const bi=(zh,en)=>deskLocale()==="en"?en:zh;
const answerKey=d=>"desk-answer-"+d.uuid+"-"+d.round;
function practiceEntry(){
 return pane(bi("AI 模擬面試與評分","AI mock interview and scoring"),
 '<p>'+bi("依履歷和職缺出題。打字或錄音後，可先修改，再把定稿送給選定的模型。錄音只存於這台電腦。完成後會依切題度、具體程度、思考判斷與表達清晰度評分，各 25 分，並引用你的回答提出改善建議。","Practise with questions based on your résumé and role. Type or record, edit your answer, then send the confirmed text to your selected provider. Audio stays on this computer. Finish to receive a score for relevance, specificity, reasoning and clarity (25 points each), with evidence and improvements.")+'</p>'+
 '<p><label for="self-rounds">'+bi("題數","Number of questions")+'</label> <select id="self-rounds"'+(selfSession?' disabled':'')+'>'+
 [2,4,8,12,20].map(n=>'<option value="'+n+'" '+(n===(selfSession?selfSession.targetRounds||2:state.selfRounds||8)?'selected':'')+'>'+n+'</option>').join("")+'</select></p>'+
 btn("self-begin",selfSession?bi("繼續上次練習","Resume practice"):bi("開始 AI 面試","Start AI interview"),true));
}
function selfPage(){
 const d=selfSession,q=d.turns.at(-1),total=d.targetRounds||2,final=d.round>=total;
 const answer=localStorage.getItem(answerKey(d))??d.recording?.raw??"";
 return head(bi("自己作答","Answer practice"),bi("第 "+d.round+" 題，共 "+total+" 題","Question "+d.round+" of "+total))+
 pane(d.round===1?bi("面試官提問","Opening question"):bi("根據你的回答追問","Follow-up on your answer"),
 '<h3>'+esc(deskLocale()==="en"?q.text:q.translation)+'</h3><details><summary>'+bi("另一種語言","Other language")+'</summary>'+esc(deskLocale()==="en"?q.translation:q.text)+'</details>'+
 (q.anchor?'<blockquote>'+esc(q.anchor)+'</blockquote>':''))+
 pane(bi("我的回答","My answer"),'<label for="personal-answer">'+bi("可打字，也可先錄音再修改辨識稿","Type your answer or record and edit the transcript")+'</label><textarea id="personal-answer" maxlength="6000">'+esc(answer)+'</textarea>'+
 '<div class="flex"><label>'+bi("錄音語言","Recording language")+' <select id="record-lang">'+[["auto",bi("自動辨識","Auto-detect")],["en","English"],["zh","中文"]].map(([k,v])=>'<option value="'+k+'" '+(state.recordLang===k?'selected':'')+'>'+v+'</option>').join("")+'</select></label>'+
 btn("self-record",recorder?bi("停止並辨識","Stop and transcribe"):d.recording?bi("重新錄音","Record again"):bi("錄音回答","Record answer"))+'</div>'+
 (d.recording?'<details><summary>'+bi("查看錄音辨識原文","View original transcript")+'</summary><p>'+esc(d.recording.raw)+'</p></details>':'')+
 '<div class="tools">'+btn("self-confirm",!final?bi("確認回答，請 AI 追問","Confirm and get follow-up"):bi("完成面試並取得評分","Finish and get score"),true)+btn("self-discard",bi("捨棄本次練習","Discard this practice"))+'</div>');
}
function coachPanel(r){
 const c=r.meeting.coach,english=deskLocale()==="en";
 return scorePanel(r.meeting.score)+pane(bi("最值得重練的一句","One sentence to practise again"),
 '<blockquote class="coach-quote">'+esc(c.quote)+'</blockquote><p>'+esc(english?c.reasonEn:c.reasonZh)+'</p><h3>'+bi("再試一次","Try again")+'</h3><p>'+esc(english?c.drillEn:c.drillZh)+'</p><button data-jump="'+c.turnId+'">'+bi("回到這句原話","Go to my answer")+'</button>');
}
function scorePanel(score){
 if(!score)return '';
 const english=deskLocale()==='en',labels={relevance:bi('切題度','Relevance'),specificity:bi('具體程度','Specificity'),reasoning:bi('思考判斷','Reasoning'),clarity:bi('表達清晰度','Clarity')};
 return pane(bi('面試練習評分','Interview practice score')+' · '+score.total+' / 100',
 '<p class="muted">'+bi('根據本次確認的回答評估，供練習參考，不代表錄取機率。','Based on your confirmed answers for practice; not a hiring prediction.')+'</p>'+
 score.criteria.map(c=>'<article class="score-item"><h3>'+labels[c.key]+' · '+c.score+' / 25</h3><p>'+esc(english?c.reasonEn:c.reasonZh)+'</p><blockquote>'+esc(c.quote)+'</blockquote><p><strong>'+bi('下次改善：','Next improvement: ')+'</strong>'+esc(english?c.improveEn:c.improveZh)+'</p><button data-jump="'+c.turnId+'">'+bi('查看這題回答','View this answer')+'</button></article>').join(''));
}
async function recordAnswer(){
 if(recorder){recorder.stop();return;}
 let stream;
 try{stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});}catch(e){if(e.name==="NotAllowedError")throw Error(T("請允許 Desk 使用 Windows 麥克風，或改用打字作答。"));throw e;}
 try{
   const mimeType="audio/webm;codecs=opus",parts=[],device=new MediaRecorder(stream,{mimeType,audioBitsPerSecond:64000});
   recorder=device;
   device.ondataavailable=e=>{if(e.data.size)parts.push(e.data);};
   device.onstop=async()=>{
     clearTimeout(recordTimer);stream.getTracks().forEach(t=>t.stop());
     recorder=null;state.busy=true;render();status(bi("本機辨識中…","Transcribing locally…"));
     try{
       const bytes=new Uint8Array(await new Blob(parts,{type:mimeType}).arrayBuffer());
       selfSession=await call("selfRecord",{...selfToken(),bytes,lang:state.recordLang||"auto"});
       localStorage.setItem(answerKey(selfSession),selfSession.recording.raw);
       status(bi("請核對辨識稿，再確認回答","Check the transcript before confirming"));
     }catch(e){note(e.message);status(bi("可重新錄音或打字","Record again or type your answer"));}
     finally{state.busy=false;render();}
   };
   device.start(250);recordTimer=setTimeout(()=>{if(device.state==="recording")device.stop();},120000);
   status(bi("正在錄音，最長兩分鐘","Recording · two minutes maximum"));
 }catch(e){recorder=null;stream.getTracks().forEach(t=>t.stop());throw e;}
}
const selfToken=()=>({uuid:selfSession.uuid,round:selfSession.round});
function highlightAnswer(turn,coach){
 const i=turn.id===coach?.turnId?turn.text.indexOf(coach.quote):-1;
 if(i<0)return esc(turn.text);
 return esc(turn.text.slice(0,i))+"<mark>"+esc(coach.quote)+"</mark>"+esc(turn.text.slice(i+coach.quote.length));
}
window.addEventListener("beforeunload",e=>{
 if(recorder){e.preventDefault();e.returnValue=false;recorder.stop();}
});
async function selfAction(a){
 if(a==="self-begin"){
   status(bi("正在開啟練習…","Opening practice…"));
   const targetRounds=Number($("self-rounds")?.value)||state.selfRounds||8;state.selfRounds=targetRounds;selfSession=await call("selfBegin",{resume:state.resume,job:state.job,title:state.title.trim()||($("role")?.selectedOptions[0]?.textContent),targetRounds});
   await page("self");status(bi("輪到你作答","Your turn"));return;
 }
 if(a==="self-record"){await recordAnswer();return;}
 if(a==="self-discard"){
   await call("selfDiscard",selfToken());localStorage.removeItem(answerKey(selfSession));selfSession=null;
   await page("prep");status(T("就緒"));return;
 }
 const key=answerKey(selfSession),text=$("personal-answer").value.trim();
 if(!text)throw Error(bi("請先輸入或錄下回答。","Type or record an answer first."));
 status(bi("模型正在閱讀你的定稿…","The model is reading your confirmed answer…"));
 const next=await call("selfConfirm",{...selfToken(),text});
 localStorage.removeItem(key);
 if(next.id){
   selfSession=null;state.review=await call("get",{id:next.id});await page("review");status(bi("練習已保存","Practice saved"));
 }else{selfSession=next;status(bi("輪到你作答","Your turn"));}
}
document.addEventListener("input",e=>{if(e.target.id==="self-rounds")state.selfRounds=Number(e.target.value)||8;
 if(e.target.id==="personal-answer"&&selfSession)localStorage.setItem(answerKey(selfSession),e.target.value);
 if(e.target.id==="record-lang")state.recordLang=e.target.value;
});
