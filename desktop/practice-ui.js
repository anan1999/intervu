"use strict";
let selfSession=null, recorder=null, recordTimer;
const bi=(zh,en)=>deskLocale()==="en"?en:zh;
let questionPlayer=null,voiceGeneration=0;
let interviewLanguage=localStorage.getItem('desk-interview-language')==='en'?'en':'zh';
let autoVoice=localStorage.getItem('desk-auto-voice')==='true';
function stopQuestionVoice(){voiceGeneration++;if(questionPlayer){questionPlayer.pause();questionPlayer=null;}}
function voiceControls(active=false){
 return '<div class="voice-controls"><label>'+bi('面試語言／朗讀','Interview / speech language')+' <select id="interview-language"><option value="zh" '+(interviewLanguage==='zh'?'selected':'')+'>繁體中文</option><option value="en" '+(interviewLanguage==='en'?'selected':'')+'>English</option></select></label><label><input id="auto-voice" type="checkbox" '+(autoVoice?'checked':'')+'>'+bi('自動朗讀新題目','Read new questions automatically')+'</label><p class="muted">'+bi('使用本機 Windows 語音；按錄音回答前會停止朗讀。','Uses local Windows voices. Playback stops before answer recording.')+'</p>'+(active?btn('self-speak',bi('播放題目','Play question'))+'<button id="stop-question-voice" type="button">'+bi('停止朗讀','Stop speech')+'</button>':'')+'</div>';
}
async function speakQuestion(){
 stopQuestionVoice();const generation=voiceGeneration,token=selfToken(),lang=interviewLanguage;
 status(bi('正在準備題目語音…','Preparing question audio…'));
 try{
  const spoken=await call('selfSpeak',{...token,lang});
  if(generation!==voiceGeneration||state.page!=='self'||recorder||selfSession?.uuid!==token.uuid||selfSession?.round!==token.round)return;
  const player=new Audio(spoken.clip);questionPlayer=player;
  player.onended=()=>{if(questionPlayer===player){questionPlayer=null;status(bi('輪到你作答','Your turn'));}};
  player.onerror=()=>{if(questionPlayer===player){questionPlayer=null;note(bi('題目語音無法播放，仍可閱讀文字作答','Audio unavailable; you can still answer the text question'));}};
  await player.play();if(generation===voiceGeneration&&questionPlayer===player)status(bi('面試官正在提問，可按停止朗讀','Interviewer speaking; use Stop speech to interrupt'));
 }catch(e){if(generation===voiceGeneration){note(e.message);status(bi('可按播放重試，或直接閱讀題目','Retry playback or read the question'));}}
}
const answerKey=d=>"desk-answer-"+d.uuid+"-"+d.round;
function practiceEntry(){
 const behavioral=(selfSession?.kind??(selfSession?"general":state.practiceKind))==="behavioral";
 const startTopic=selfSession?.topicOrder?.[0]??state.startTopic;
 const disabled=selfSession?" disabled":"";
 return pane(bi("AI 模擬面試與評分","AI mock interview and scoring"),
 '<p>'+bi("依履歷和職缺出題。打字或錄音後，可先修改，再把定稿送給選定的模型。錄音只存於這台電腦。完成後會依切題度、具體程度、思考判斷與表達清晰度評分，各 25 分，並引用你的回答提出改善建議。","Practise with questions based on your résumé and role. Type or record, edit your answer, then send the confirmed text to your selected provider. Audio stays on this computer. Finish to receive a score for relevance, specificity, reasoning and clarity (25 points each), with evidence and improvements.")+'</p>'+
 '<p><label for="self-rounds">'+bi("題數","Number of questions")+'</label> <select id="self-rounds"'+(selfSession?' disabled':'')+'>'+
 [2,4,8,12,20].map(n=>'<option value="'+n+'" '+(n===(selfSession?selfSession.targetRounds||2:state.selfRounds||8)?'selected':'')+'>'+n+'</option>').join("")+'</select></p>'+
 '<p><label for="practice-kind">'+bi("題型","Interview type")+'</label> <select id="practice-kind"'+disabled+'><option value="general">'+bi("履歷與職缺","Résumé and role")+'</option><option value="behavioral"'+(behavioral?' selected':'')+'>'+bi("行為面試","Behavioral interview")+'</option></select></p>'+
 (behavioral?'<p><label for="behavioral-topic">'+bi("起始主題","Starting topic")+'</label> <select id="behavioral-topic"'+disabled+'><option value="">'+bi("隨機選題","Random topic")+'</option>'+behavioralQuestions.map(q=>'<option value="'+q.id+'"'+(q.id===startTopic?' selected':'')+'>'+esc(bi(q.zh,q.en))+'</option>').join("")+'</select></p><p class="muted">'+bi("每個主題先談一次實際經驗，再依你的回答追問一題。","Each topic starts with a real experience, followed by one question about your answer.")+'</p>':'')+
 voiceControls()+btn("self-begin",selfSession?bi("繼續上次練習","Resume practice"):bi("開始 AI 面試","Start AI interview"),true));
}
function selfPage(){
 const d=selfSession,q=d.turns.at(-1),total=d.targetRounds||2,final=d.round>=total;
 const answer=localStorage.getItem(answerKey(d))??d.recording?.raw??"";
 return head(bi("自己作答","Answer practice"),bi("第 "+d.round+" 題，共 "+total+" 題","Question "+d.round+" of "+total))+
 pane(q.topic?bi("行為面試題","Behavioral question"):d.round===1?bi("面試官提問","Opening question"):bi("根據你的回答追問","Follow-up on your answer"),
 '<h3>'+esc(interviewLanguage==="en"?q.text:q.translation)+'</h3><details><summary>'+bi("另一種語言","Other language")+'</summary>'+esc(interviewLanguage==="en"?q.translation:q.text)+'</details>'+
 (q.anchor?'<blockquote>'+esc(q.anchor)+'</blockquote>':'')+voiceControls(true))+
 pane(bi("我的回答","My answer"),'<label for="personal-answer">'+bi("可打字，也可先錄音再修改辨識稿","Type your answer or record and edit the transcript")+'</label><textarea id="personal-answer" maxlength="6000">'+esc(answer)+'</textarea>'+
 '<div class="flex"><label>'+bi("錄音語言","Recording language")+' <select id="record-lang">'+[["auto",bi("自動辨識","Auto-detect")],["en","English"],["zh","中文"]].map(([k,v])=>'<option value="'+k+'" '+(state.recordLang===k?'selected':'')+'>'+v+'</option>').join("")+'</select></label>'+
 btn("self-record",recorder?bi("停止並辨識","Stop and transcribe"):d.recording?bi("重新錄音","Record again"):bi("錄音回答","Record answer"))+'</div>'+
 (d.recording?'<details><summary>'+bi("查看錄音辨識原文","View original transcript")+'</summary><p>'+esc(d.recording.raw)+'</p></details>':'')+
 '<div class="tools">'+btn("self-confirm",!final?bi("確認回答，請 AI 追問","Confirm and get follow-up"):bi("完成面試並取得評分","Finish and get score"),true)+btn("self-discard",bi("捨棄本次練習","Discard this practice"))+'</div>');
}
function coachPanel(r){
 const c=r.meeting.coach,english=deskLocale()==="en";
 return scorePanel(r.meeting.score)+retryPanel(r)+pane(bi("最值得重練的一句","One sentence to practise again"),
 '<blockquote class="coach-quote">'+esc(c.quote)+'</blockquote><p>'+esc(english?c.reasonEn:c.reasonZh)+'</p><h3>'+bi("再試一次","Try again")+'</h3><p>'+esc(english?c.drillEn:c.drillZh)+'</p><button data-jump="'+c.turnId+'">'+bi("回到這句原話","Go to my answer")+'</button>');
}
function scorePanel(score){
 if(!score)return '';
 const english=deskLocale()==='en',labels={relevance:bi('切題度','Relevance'),specificity:bi('具體程度','Specificity'),reasoning:bi('思考判斷','Reasoning'),clarity:bi('表達清晰度','Clarity')};
 return pane(bi('面試練習評分','Interview practice score')+' · '+score.total+' / 100',
 '<p class="muted">'+bi('根據本次確認的回答評估，供練習參考，不代表錄取機率。','Based on your confirmed answers for practice; not a hiring prediction.')+'</p>'+
 criticalPanel(score.criticalIssues)+score.criteria.map(c=>'<article class="score-item"><h3>'+labels[c.key]+' · '+c.score+' / 25</h3><p>'+esc(english?c.reasonEn:c.reasonZh)+'</p><blockquote>'+esc(c.quote)+'</blockquote><p><strong>'+bi('下次改善：','Next improvement: ')+'</strong>'+esc(english?c.improveEn:c.improveZh)+'</p><button data-jump="'+c.turnId+'">'+bi('查看這題回答','View this answer')+'</button></article>').join(''));
}
function criticalPanel(issues){
 if(!issues?.length)return '';
 return '<div class="critical-issues"><strong>'+bi('重大問題需先修正；思考判斷最高 10／25','Critical issues to fix; reasoning capped at 10/25')+'</strong>'+issues.map(i=>'<blockquote>'+esc(i.quote)+'</blockquote><p>'+esc(deskLocale()==='en'?i.reasonEn:i.reasonZh)+'</p>').join('')+'</div>';
}
const retryKey=(id,turnId)=>'desk-retry-'+id+'-'+turnId;
function clearMeetingDrafts(id){
 const prefixes=['desk-retry-'+id+'-'];
 if(id.startsWith('practice:'))prefixes.push('desk-answer-'+id.slice(9)+'-');
 for(let i=localStorage.length-1;i>=0;i--){
   const key=localStorage.key(i);
   if(key&&prefixes.some(prefix=>key.startsWith(prefix)))localStorage.removeItem(key);
 }
}
function retryPanel(r){
 const en=deskLocale()==='en';
 return pane(bi('逐題回饋與重答比較','Question feedback and retry comparison'),
 '<p>'+bi('保留原稿，重答同一題。同次重新評估前後兩版，因此比較分數可能與原評分不同；分數也可能持平或下降。','Keep the original and retry the same question. Both versions are reassessed together; comparison scores may differ from the original, stay unchanged or decrease.')+'</p>'+
 r.turns.filter(t=>t.role==='candidate').map(t=>{
  const q=r.turns.find(q=>q.id===t.id-1),score=r.meeting.score?.perQuestion?.find(q=>q.turnId===t.id),attempts=(r.meeting.retries||[]).filter(x=>x.turnId===t.id);
  const value=localStorage.getItem(retryKey(r.meeting.id,t.id))??'';
  return '<details class="retry-question"><summary>'+bi('第 '+t.id/2+' 題','Question '+t.id/2)+(score?' · '+score.total+' / 100':'')+'</summary><h3>'+esc(en?q.text:q.translation||q.text)+'</h3><p>'+bi('原回答','Original answer')+'</p><blockquote>'+esc(t.text)+'</blockquote>'+
  (score?'<p>'+esc(en?score.reasonEn:score.reasonZh)+'</p><p>'+esc(en?score.improveEn:score.improveZh)+'</p>'+criticalPanel(score.criticalIssues):'')+
  attempts.map((a,i)=>'<details class="retry-attempt" '+(i===attempts.length-1?'open':'')+'><summary>'+bi('重答 '+(i+1),'Retry '+(i+1))+' · '+a.before.total+' → '+a.after.total+' ('+(a.delta>=0?'+':'')+a.delta+')</summary><p>'+bi('前一版','Previous version')+'</p><blockquote>'+esc(a.beforeText)+'</blockquote><p>'+bi('重答','Revised answer')+'</p><blockquote>'+esc(a.afterText)+'</blockquote><p>'+esc(en?a.reasonEn:a.reasonZh)+'</p><table><thead><tr><th>'+bi('項目','Criterion')+'</th><th>'+bi('前','Before')+'</th><th>'+bi('後','After')+'</th></tr></thead><tbody>'+a.after.criteria.map(c=>'<tr><td>'+({relevance:bi('切題度','Relevance'),specificity:bi('具體程度','Specificity'),reasoning:bi('思考判斷','Reasoning'),clarity:bi('表達清晰度','Clarity')})[c.key]+'</td><td>'+a.before.criteria.find(b=>b.key===c.key).score+'</td><td>'+c.score+'</td></tr>').join('')+'</tbody></table>'+criticalPanel(a.after.criticalIssues)+'</details>').join('')+
  '<label for="retry-answer-'+t.id+'">'+bi('重新回答這題（可直接修改後送出）','Answer this question again')+'</label><textarea id="retry-answer-'+t.id+'" data-retry-turn="'+t.id+'" maxlength="6000">'+esc(value)+'</textarea>'+btn('retry-submit-'+t.id,bi('評分並比較前後回答','Score and compare answers'),true)+'</details>';
 }).join(''));
}
async function retryAction(a){
 const id=state.review.meeting.id,turnId=Number(a.slice('retry-submit-'.length)),text=$('retry-answer-'+turnId).value.trim();
 const prior=(state.review.meeting.retries||[]).filter(r=>r.turnId===turnId).at(-1);
 if(!text)throw Error(bi('請先輸入重答內容','Enter your revised answer first'));
 $('retry-answer-'+turnId).disabled=true;localStorage.setItem(retryKey(id,turnId),text);status(bi('正在用相同標準比較前後兩版…','Comparing both versions with the same rubric…'));
 await call('selfRetry',{id,turnId,text,previousAttemptId:prior?.id||null});
 state.review=await call('get',{id});localStorage.removeItem(retryKey(id,turnId));status(bi('重答比較已保存，展開題目查看','Comparison saved; expand the question to review'));
}
async function recordAnswer(){
 if(recorder){recorder.stop();return;}
 stopQuestionVoice();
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
 stopQuestionVoice();
 if(recorder){e.preventDefault();e.returnValue=false;recorder.stop();}
});
async function selfAction(a){
 if(a==="self-speak"){await speakQuestion();return;}
 if(a==="self-begin"){
   status(bi("正在開啟練習…","Opening practice…"));
   const targetRounds=Number($("self-rounds")?.value)||state.selfRounds||8;state.selfRounds=targetRounds;selfSession=await call("selfBegin",{resume:state.resume,job:state.job,title:state.title.trim()||($("role")?.selectedOptions[0]?.textContent),targetRounds,kind:$("practice-kind")?.value,topic:$("behavioral-topic")?.value});
   await page("self");status(bi("輪到你作答","Your turn"));if(autoVoice)await speakQuestion();return;
 }
 if(a==="self-record"){await recordAnswer();return;}
 if(a==="self-discard"){
   stopQuestionVoice();
   await call("selfDiscard",selfToken());localStorage.removeItem(answerKey(selfSession));selfSession=null;
   await page("prep");status(T("就緒"));return;
 }
 stopQuestionVoice();
 const key=answerKey(selfSession),text=$("personal-answer").value.trim();
 if(!text)throw Error(bi("請先輸入或錄下回答。","Type or record an answer first."));
 status(bi("模型正在閱讀你的定稿…","The model is reading your confirmed answer…"));
 const next=await call("selfConfirm",{...selfToken(),text});
 localStorage.removeItem(key);
 if(next.id){
   selfSession=null;state.review=await call("get",{id:next.id});await page("review");status(bi("練習已保存","Practice saved"));
 }else{selfSession=next;render();status(bi("輪到你作答","Your turn"));if(autoVoice)await speakQuestion();}
}
document.addEventListener("input",e=>{if(e.target.id==="interview-language"){stopQuestionVoice();interviewLanguage=e.target.value==="en"?"en":"zh";localStorage.setItem("desk-interview-language",interviewLanguage);render();}if(e.target.id==="auto-voice"){autoVoice=e.target.checked;localStorage.setItem("desk-auto-voice",String(autoVoice));if(!autoVoice)stopQuestionVoice();}if(e.target.dataset.retryTurn&&state.review)localStorage.setItem(retryKey(state.review.meeting.id,Number(e.target.dataset.retryTurn)),e.target.value);if(e.target.id==="self-rounds")state.selfRounds=Number(e.target.value)||8;
 if(e.target.id==="practice-kind"){state.practiceKind=e.target.value;render();}
 if(e.target.id==="behavioral-topic")state.startTopic=e.target.value;
 if(e.target.id==="personal-answer"&&selfSession)localStorage.setItem(answerKey(selfSession),e.target.value);
 if(e.target.id==="record-lang")state.recordLang=e.target.value;
});
