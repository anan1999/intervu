const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const exe=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]);
const upgradeMode=['upgrade-old','upgrade-readback'].includes(process.argv[4]);
const upgradeDir=path.dirname(path.dirname(exe));
if(upgradeMode&&(!/^upgrade-replay-[a-f0-9]+$/.test(path.basename(upgradeDir))||
   path.dirname(upgradeDir)!==path.resolve('.build')||path.dirname(out)!==upgradeDir))throw Error('Use an isolated upgrade-replay test directory under .build.');
const profile=upgradeMode?path.join(upgradeDir,'userData'):fs.mkdtempSync(path.join(os.tmpdir(),'intervu-ui-'));
if(upgradeMode&&process.argv[4]==='upgrade-old'&&fs.existsSync(profile))throw Error('Old-version seed requires a fresh synthetic profile.');
const dev=path.basename(exe).toLowerCase()==='electron.exe';
const selfTest=process.argv[4]==='self';
const fakeMic=selfTest?['--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+path.resolve('sample/question.wav')]:[];
const child=spawn(exe,[...(dev?[path.resolve('desktop')]:[]),...fakeMic,'--headless','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile],{windowsHide:true,stdio:'ignore'});
const wait=t=>new Promise(r=>setTimeout(r,t));
let ws;
async function poll(fn,limit=60000){
 const until=Date.now()+limit;while(Date.now()<until){if(child.exitCode!==null)throw Error('Desktop exited '+child.exitCode);const x=await fn();if(x)return x;await wait(300);}throw Error('Desktop test timed out');
}
(async()=>{
 const tab=await poll(async()=>{try{
   const port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0].trim();
   return (await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page'&&t.url.includes('index.html'));
 }catch{return false;}});
 ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let id=0;const pending=new Map(),errors=[];
 ws.onmessage=e=>{const msg=JSON.parse(e.data);if(msg.id&&pending.has(msg.id)){pending.get(msg.id)(msg);pending.delete(msg.id);}if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails.text);};
 const cmd=(method,params={})=>new Promise((resolve,reject)=>{const i=++id;pending.set(i,m=>m.error?reject(Error(m.error.message)):resolve(m.result));ws.send(JSON.stringify({id:i,method,params}));});
 const ev=async expr=>{const result=await cmd('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception.description);return result.result.value};
 await cmd('Runtime.enable');await cmd('Page.enable');
 const click=(selector)=>ev("document.querySelector("+JSON.stringify(selector)+").click()");
 await poll(()=>ev("document.getElementById('status')?.textContent==='就緒'"));
 if(process.argv[4]==="behavioral"){
   const assert=require('node:assert/strict');
   const port=Number(process.argv[5]);
   assert.ok(Number.isInteger(port)&&port>=1024&&port<=65535);
   await ev("desk.invoke('saveConfig',"+JSON.stringify({provider:"local",url:"http://127.0.0.1:"+port+"/v1",model:"desk-local",grantOnly:true})+")");
   await click("[data-action=profile]");
   await poll(()=>ev("!!state.resume&&!!state.job&&!state.busy"));
   await click('[data-panel=advanced] summary');
   const set=(id,value,event="input")=>ev("(()=>{const el=document.getElementById("+JSON.stringify(id)+");el.value="+JSON.stringify(value)+";el.dispatchEvent(new Event("+JSON.stringify(event)+",{bubbles:true}));})()");
   await set("practice-kind","behavioral");
   assert.equal(await ev("document.querySelector('#behavioral-topic').options.length"),11);
   await set("behavioral-topic","mistake");await set("self-rounds","4");
   await click("[data-action=self-begin]");
   await poll(()=>ev("!!document.querySelector('#personal-answer')&&!state.busy"));
   const opening=await ev("selfSession.turns.at(-1)");
   assert.equal(opening.topic,"mistake");
   await set("locale","en","change");
   assert.equal(await ev("document.getElementById('view').innerText.includes('Behavioral question')"),true);
   const answer="I sent an untested migration to the night shift. I asked the shift lead to pause it and ran a rollback drill.";
   await set("personal-answer",answer);await click("[data-action=self-confirm]");
   await poll(async()=>{
      if(await ev("!state.busy && selfSession.round===1 && !!document.getElementById('notice').textContent.trim()"))throw Error(await ev("document.getElementById('notice').textContent"));
      return ev("!state.busy && selfSession.round===2");
   },90000);
   const follow=await ev("selfSession.turns.at(-1)");
   assert.ok(follow.anchor&&answer.includes(follow.anchor));assert.ok(follow.text&&follow.translation);
   assert.match(follow.text,/\?$/u);assert.match(follow.translation,/[？?]$/u);assert.ok(!answer.includes(follow.text));
   await set("personal-answer","The rollback drill let the shift lead check the recovery steps.");await click("[data-action=self-confirm]");
   await poll(()=>ev("!state.busy && selfSession.round===3"));
   const next=await ev("selfSession.turns.at(-1)");
   assert.ok(next.topic&&next.topic!==opening.topic);assert.deepEqual(errors,[]);
   fs.writeFileSync(out,JSON.stringify({opening,answer,follow,next},null,2));
   console.log("PASS selected behavioral topic, bilingual UI, real local follow-up and next topic.");
   await cmd("Page.close");ws.close();return;
 }
 if(upgradeMode){
   const assert=require('node:assert/strict');
   const version=JSON.parse(fs.readFileSync(path.join(path.dirname(exe),'resources/app/package.json'),'utf8')).version;
   if(process.argv[4]==='upgrade-old'){
     assert.equal(version,'0.6.0-beta.5');
     await ev('start(true,true)');
     await poll(()=>ev('state.rows.length===3'),180000);
     await click('[data-action=stop]');
   }else{
     assert.notEqual(version,'0.6.0-beta.5');
     await click('[data-page=review]');
   }
   await poll(()=>ev('!!state.review?.meeting.summary&&!state.busy'));
   const saved=await ev('({id:state.review.meeting.id,mode:state.review.meeting.mode,summary:state.review.meeting.summary,turns:state.review.turns.map(t=>({id:t.id,role:t.role,text:t.text,ms:t.ms}))})');
   assert.equal(saved.mode,'transcript');
   assert.deepEqual(saved.turns.map(t=>t.role),['interviewer','candidate','interviewer']);
   assert.ok(saved.turns.every(t=>t.text));assert.deepEqual(errors,[]);
   const beforeFile=path.join(upgradeDir,'old-replay.json');
   if(process.argv[4]==='upgrade-old')fs.writeFileSync(beforeFile,JSON.stringify(saved,null,2));
   else assert.deepEqual(saved,JSON.parse(fs.readFileSync(beforeFile,'utf8')));
   fs.writeFileSync(out,JSON.stringify({version,matchingTranscript:true,turns:saved.turns.length,mode:saved.mode}));
   console.log('PASS '+version+' synthetic replay, three original roles, turns, timestamps, and summary.');
   await cmd('Page.close');ws.close();return;
 }
 if(process.argv[4]==='recover'){
   const assert=require('node:assert/strict');
   await ev('start(true,true)');
   await poll(()=>ev('state.rows.length===3'),180000);
   const before=await ev('({id:state.active,lines:state.rows.map(r=>[r.id,r.role,r.text])})');
   await ev('window.preReloadView=true');
   await cmd('Page.reload');
   await poll(()=>ev("!window.preReloadView && typeof state!=='undefined' && !!document.querySelector('[data-action=stop]') && state.rows.length===3"));
   const after=await ev('({id:state.active,lines:state.rows.map(r=>[r.id,r.role,r.text])})');
   assert.deepEqual(after,before);assert.equal(await ev('state.transcriptOnly'),true);
   await click('[data-action=stop]');
   await poll(()=>ev('!state.active&&!state.busy&&state.review?.turns.length===3'));
   assert.equal(await ev('state.review.meeting.id'),before.id);
   assert.equal(await ev("desk.invoke('liveSnapshot')"),null);
   assert.deepEqual(errors,[]);
   fs.writeFileSync(out,JSON.stringify({restored:true,turns:after.lines.length,stoppedFromRestoredView:true}));
   console.log('Passed active renderer reload with three fixture ASR turns and saved from restored view.');
   await cmd('Page.close');ws.close();return;
 }
 if(process.argv[4]==='offline'){
   const assert=require('node:assert/strict');
   await ev("window.autoRounds=[];window.addEventListener('desk-offline-audio',e=>{if(e.detail.role==='candidate')autoRounds.push([e.detail.round,state.readingCue?.revision,document.getElementById('reading-cue').textContent===state.rows.at(-1).text])})");
   await click('[data-action=offline-start]');
   await poll(()=>ev("state.offlineRun && state.rows.length===1 && !state.busy"));
   assert.equal(await ev("document.querySelector('.rt-toolbar h2').textContent"),"演練回答範例");
   assert.ok(await ev("parseFloat(getComputedStyle(document.querySelector('.speaker-log .history-line')).fontSize)<=14"));
   await click('[data-action=offline-pause]');
   await poll(()=>ev("state.offlinePaused && !state.busy"));
   await click('[data-action=offline-pause]');
   await poll(()=>ev("state.rows.length>=8 && !state.busy"),90000);
   await click('[data-action=offline-pause]');
   await poll(()=>ev("state.offlinePaused && !state.busy"));
   await cmd('Emulation.setDeviceMetricsOverride',{width:1420,height:860,deviceScaleFactor:1,mobile:false});
   await ev("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
   assert.ok(await ev("document.getElementById('reading-question').textContent===state.rows[6].text && document.getElementById('reading-cue').textContent===state.rows[7].text && !state.readingPaused"));
   if(await ev("!!document.getElementById('answer-feed')")){
     const history=await ev("[...document.querySelectorAll('.feed-earlier .feed-body')].map(p=>p.textContent)");
     assert.deepEqual(history,await ev("state.rows.filter(r=>r.role==='candidate').slice(0,3).map(r=>r.text)"));
     assert.equal(await ev("document.querySelector('.reading-stack').childElementCount"),1);
   }
   const screen=await cmd('Page.captureScreenshot',{format:'png'});
   fs.writeFileSync(out.replace(/\.json$/,'.png'),Buffer.from(screen.data,'base64'));
   await click('[data-action=offline-pause]');
   await poll(()=>ev("!state.busy && state.review?.meeting.kind==='offline' && document.querySelectorAll('#view audio').length===16"),180000);
   const rounds=await ev("autoRounds");
   assert.deepEqual(rounds,Array.from({length:8},(_,i)=>[i+1,i+1,true]));
   const replay=await ev("({turns:state.review.turns.length,clips:document.querySelectorAll('#view audio').length})");
   assert.deepEqual(replay,{turns:16,clips:16});
   await ev("window.localTestEvents=[];desk.onEvent(e=>localTestEvents.push(e.evt))");
   const meeting=await ev("desk.invoke('start',{title:'Local audio sample',demo:true,transcriptOnly:true})");
   await poll(()=>ev("localTestEvents.includes('audioClosed')"),180000);
   await ev("desk.invoke('stop')");
   const summary=await ev("desk.invoke('summary',{id:"+JSON.stringify(meeting)+"})");
   const result=await ev("desk.invoke('get',{id:"+JSON.stringify(meeting)+"})");
   assert.equal(result.meeting.mode,'transcript');assert.equal(result.meeting.resume,'');assert.equal(result.meeting.job,'');
   assert.deepEqual(result.turns.map(t=>t.role),['interviewer','candidate','interviewer']);
   assert.ok(result.turns.every(t=>t.text.length && t.translationStatus==='disabled' && !t.answer && !t.translation));
   assert.equal(result.questions.length,0);assert.ok(summary.includes(result.turns[0].text));
   assert.deepEqual(errors,[]);
   fs.writeFileSync(out,JSON.stringify({rounds,replay,transcriptTurns:result.turns.length,roles:result.turns.map(t=>t.role),summary:true}));
   console.log('Saved guided practice replay and local two-channel fixture transcript without a provider.');
   await cmd('Page.close');ws.close();return;
 }
 if(process.argv[4]==='system-review'){
   const assert=require('node:assert/strict'),http=require('node:http');
   const quote='I measured latency by replaying a fixed clip on the same device and comparing stage timings.';
   let attempts=0;
   const server=http.createServer(async(req,res)=>{
     const chunks=[];for await(const c of req)chunks.push(c);
     const {messages}=JSON.parse(Buffer.concat(chunks));const prompt=messages[0].content;
     let text='測試翻譯。';
     if(prompt.includes('fragments')){
       if(++attempts===1){res.writeHead(503);res.end();return;}
       text=JSON.stringify({fragments:[quote],next:'measurement'});
     }else if(prompt.includes('INTEGER ids'))text='[1,2,3]';
     res.writeHead(200,{'Content-Type':'text/event-stream'});
     res.end('data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
   });
   await new Promise(r=>server.listen(0,'127.0.0.1',r));
   try{
     await ev('window.desk.invoke("saveConfig",'+JSON.stringify({provider:'local',url:'http://127.0.0.1:'+server.address().port+'/v1',model:'fixture'})+')');
     await click('[data-action=fixture]');
     await poll(()=>ev('state.active && state.rows.length===3 && document.querySelector("[data-action^=answer-now-]") && state.rows.some(r=>r.liveQuestion?.status==="failed")'),120000);
     const failed=await ev('state.rows.find(r=>r.liveQuestion?.status==="failed").id');
     await click('[data-action=answer-now-'+failed+']');
     await poll(()=>ev('state.rows.filter(r=>r.liveQuestion?.status==="completed").length===2'),45000);
     assert.equal(await ev('state.rows.find(r=>r.id==='+failed+').liveQuestion.attempt'),2);
     const doc=await ev('window.desk.invoke("get",{id:state.active})');
     assert.equal(doc.questions.length,2);
     assert.ok(doc.questions.every(q=>q.sourceTurns.includes(q.turn)&&q.status==='completed'));
     assert.ok(doc.turns.filter(t=>t.role==='interviewer').every(t=>t.sources.some(s=>s.quote.includes('fixed clip'))));
     await click('[data-action=stop]');
     await poll(()=>ev('!!state.review?.meeting?.summary && !state.busy'));
     await cmd('Page.reload');
     await poll(()=>ev("document.getElementById('status')?.textContent==='就緒'"));
     await click('[data-page=review]');
     await poll(()=>ev('!!state.review?.meeting?.summary'));
     assert.equal(await ev('state.review.questions.length'),2);
     const id=doc.meeting.id;
     assert.ok(await ev("window.desk.invoke('deleteMeeting',{id:"+JSON.stringify(id)+"}).then(()=>false,()=>true)"));
     await ev("window.desk.invoke('deleteMeeting',{id:"+JSON.stringify(id)+",confirmed:true})");
     assert.equal(await ev("(async()=>(await window.desk.invoke('history')).length)()"),0);
     assert.equal(errors.length,0);
     fs.writeFileSync(out,JSON.stringify({passed:true,roles:doc.turns.map(t=>t.role),questions:doc.questions.map(q=>({attempt:q.attempt,status:q.status})),provider:'loopback mock',attempts},null,2));
     console.log('Passed Electron fixture audio, ASR, failed request, manual retry, stable history, reload, and deletion.');
   }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
   await cmd('Page.close');ws.close();return;
 }
 if(process.argv[4]==='long'){
   const assert=require('node:assert/strict'),http=require('node:http');
   const quote='I prototyped a folding hinge.',question='What did you prototype?';
   const server=http.createServer(async(req,res)=>{
     const chunks=[];for await(const c of req)chunks.push(c);
     const {messages}=JSON.parse(Buffer.concat(chunks));
     const prompt=messages[0].content;
     let text=question;
     if(prompt.includes('You are an interview coach')){const d=JSON.parse(messages[1].content),t=d.turns.find(t=>t.role==='candidate');text=JSON.stringify({criticalIssues:[],perQuestion:d.turns.filter(x=>x.role==='candidate').map(x=>({turnId:x.id,scores:{relevance:15,specificity:15,reasoning:15,clarity:15},quote:x.text,reasonEn:'Partial.',reasonZh:'部分完整。',improveEn:'Explain.',improveZh:'說明。',criticalIssues:[]})),criteria:['relevance','specificity','reasoning','clarity'].map(key=>({key,score:15,turnId:t.id,quote:t.text,reasonEn:'Partial evidence.',reasonZh:'證據部分完整。',improveEn:'Explain the check.',improveZh:'說明檢查方式。'}))});}
     else if(prompt.includes('three short interview questions'))text=JSON.stringify([{id:0,question}]);
     else if(prompt.includes('Translate'))text='你當時做了什麼原型？';
     else if(prompt.includes('confirmed answer')){
       const d=JSON.parse(messages[1].content);
       text=JSON.stringify({id:d.sentences[0].id,en:'What did you check after step '+d.questions.length+'?',zh:'你接著檢查什麼？'});
     }else if(prompt.includes('confirmed sentence'))text=JSON.stringify({id:3,reasonEn:'Name the part.',reasonZh:'指出零件。',drillEn:'Describe your check.',drillZh:'說明檢查。'});
     res.writeHead(200,{'Content-Type':'text/event-stream'});
     res.end('data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
   });
   await new Promise(r=>server.listen(0,'127.0.0.1',r));
   try{
     const set=(id,value,kind='input')=>ev('(()=>{const f=document.getElementById('+JSON.stringify(id)+');f.value='+JSON.stringify(value)+';f.dispatchEvent(new Event('+JSON.stringify(kind)+',{bubbles:true}));})()');
     await ev('window.desk.invoke("saveConfig",'+JSON.stringify({provider:'local',url:'http://127.0.0.1:'+server.address().port+'/v1',model:'fixture',effort:'',key:''})+')');
     await set('resume',quote);await set('job','Product designer');
     await click('[data-action=prepare]');
     await poll(()=>ev('!!document.querySelector("[data-action=practice-card-0]")'));
     await click('[data-action=practice-card-0]');
     assert.equal(await ev('quickAnswer("What did you prototype?",state.resume)'),quote);
     await set('locale','en','change');
     assert.equal(await ev('document.getElementById("self-rounds").value'),'8');
     await set('self-rounds','12');await click('[data-action=self-begin]');
     for(let i=1;i<=12;i++){
       await poll(()=>ev('!state.busy && selfSession?.round==='+i));
       await set('personal-answer','I reviewed part '+i+'.');
       await click('[data-action=self-confirm]');
     }
     await poll(()=>ev('!!document.querySelector(".coach-quote")'));
     assert.equal(await ev('document.querySelector(".coach-quote").textContent'),'I reviewed part 3.');
     assert.equal(await ev('document.querySelectorAll(".history-line").length'),24);
     await set('locale','zh','change');
     assert.ok(await ev('document.querySelector("#view").textContent.includes("最值得重練的一句")'));
     assert.deepEqual(errors,[]);
     fs.writeFileSync(out,JSON.stringify({rounds:12,turns:24,preparedQuote:true,coachingTurn:6,provider:'local fixture',ui:['en','zh']}));
     console.log('12 rounds, approved résumé card, 24 replay turns and bilingual coaching passed.');
   }finally{server.close();}
   await cmd('Page.close');ws.close();return;
 }
 if(process.argv[4]==='settings'){
   await click('[data-page=setup]');
   const select=(id,v)=>ev("(()=>{const f=document.getElementById("+JSON.stringify(id)+");f.value="+JSON.stringify(v)+";f.dispatchEvent(new Event('change',{bubbles:true}))})()");
   await select('provider','codex');await select('model','gpt-6.2-astra');await select('effort','medium');
   await click('[data-action=save]');await poll(()=>ev("!state.busy"));
   await cmd('Page.reload');await poll(()=>ev("document.getElementById('status')?.textContent==='就緒'"));
   await click('[data-page=setup]');
   if(!await ev("document.getElementById('model').value==='gpt-6.2-astra'&&document.getElementById('effort').value==='medium'"))throw Error('Model and effort did not survive restart');
   await select('locale','en');await select('provider','openai');
   if(!await ev("!!document.querySelector('#key')&&!document.querySelector('#effort')"))throw Error('API provider controls');
   await select('provider','local');
   if(!await ev("!!document.querySelector('#url')&&!document.querySelector('#key')"))throw Error('Local provider controls');
   if(errors.length)throw Error(errors.join(', '));console.log('Installed provider controls, model/effort persistence and English UI passed.');
   await cmd('Page.close');ws.close();return;
 }
 if(selfTest){
   const waitUi=(expr)=>poll(async()=>{
     const error=await ev("document.querySelector('#notice')?.textContent||''");
     if(error)throw Error(error);
     return ev(expr);
   },300000);
   const set=async(id,value,event='input')=>ev("(()=>{const f=document.getElementById("+JSON.stringify(id)+");f.value="+JSON.stringify(value)+";f.dispatchEvent(new Event("+JSON.stringify(event)+",{bubbles:true}));})()");
   await set('locale','en','change');
   if(!await ev("document.querySelector('h1').textContent==='Interview preparation'"))throw Error('English preparation');
   for(const [section,heading] of [['live','Interview desk'],['setup','AI and devices'],['review','Interview review'],['prep','Interview preparation']]){
     await click('[data-page='+section+']');
     await waitUi("document.querySelector('h1')?.textContent==="+JSON.stringify(heading));
     if(await ev("(()=>{const v=document.querySelector('#view').cloneNode(true);v.querySelectorAll('#loop option:not(:first-child),#mic option:not(:first-child)').forEach(o=>o.remove());return /[\\u3400-\\u9fff]/.test(v.textContent)})()"))throw Error('Untranslated interface copy in '+section);
   }
   await set('resume','I validated event pipelines using independent samples. I compared event counts before and after each import.');
   await set('role','2','change');
   await set('self-rounds','2','input');
   await click('[data-action=self-begin]');
   await waitUi("!!document.querySelector('#personal-answer')");
   await click('[data-action=self-record]');
   await waitUi("document.querySelector('[data-action=self-record]').textContent==='Stop and transcribe'");
   await wait(8500);await click('[data-action=self-record]');
   await waitUi("document.querySelector('#personal-answer').value.length>8");
   const raw=await ev("document.querySelector('#personal-answer').value");
   const first='I used a canary queue to check for dropped invoices.';
   if(!/camera|pipeline|measur|perform/i.test(raw))throw Error('Unexpected fixture transcription: '+raw);
   await set('personal-answer',first);
   await click('[data-action=self-confirm]');
   await waitUi("!!document.querySelector('#view blockquote')");
   const follow=await ev("document.querySelector('#view h3').textContent");
   if(!/canary|invoic|queue/i.test(follow)||await ev("document.querySelector('#view blockquote').textContent")!==first)throw Error('Follow-up did not reference the corrected answer: '+follow);
   await cmd('Page.reload');await waitUi("document.querySelector('[data-action=self-begin]')?.textContent==='Resume practice'");
   await click('[data-action=self-begin]');await waitUi("!!document.querySelector('#personal-answer')");
   const second='I compared invoice identifiers on both sides of the queue. I still need to check duplicate identifiers.';
   await set('personal-answer',second);
   await click('[data-action=self-confirm]');await waitUi("!!document.querySelector('.coach-quote')");
   await cmd('Page.reload');await waitUi("document.querySelector('#status')?.textContent==='Ready'");
   await click('[data-page=review]');await waitUi("!!document.querySelector('.coach-quote')");
   await waitUi("document.querySelector('audio')?.readyState>=1 && !document.querySelector('audio').error");
   const receipt=await ev("(async()=>{const h=await window.desk.invoke('history');return window.desk.invoke('get',{id:h[0].id})})()");
   const c=receipt.meeting.coach;
   if(receipt.turns.length!==4||receipt.turns[1].text!==first||receipt.turns[1].raw!==raw||receipt.turns[3].text!==second||receipt.turns[3].clip||!receipt.turns[1].clip||![first,...second.match(/[^.]+\./g).map(s=>s.trim())].includes(c.quote)||!receipt.turns.find(t=>t.id===c.turnId&&t.role==='candidate')?.text.includes(c.quote))throw Error('Replay evidence mismatch');
   await click('.coach-quote ~ button[data-jump]');if(!await ev("document.activeElement.id==='turn-"+c.turnId+"' && document.activeElement.querySelector('mark')?.textContent===document.querySelector('.coach-quote').textContent"))throw Error('Coaching jump');
   await set('locale','zh','change');if(!await ev("document.querySelector('#view').textContent.includes('最值得重練的一句')"))throw Error('Traditional Chinese replay');
   if(errors.length)throw Error(errors.join(', '));
   fs.writeFileSync(out,JSON.stringify(receipt,null,2));
   console.log('Passed: recorded fixture, local ASR, correction, Codex follow-up, typed reply, draft resume, replay, exact coaching quote and zh/en.');
   await cmd('Page.close');ws.close();return;
 }
 if(process.argv[4]==='rehearsal'){
   const resume='On a synthetic test board I measured median filter latency from 26.40 ms to 14.80 ms. Median request latency went from 78.20 ms to 71.60 ms. Output agreement measured 96.8% and 96.1%.';
   await ev("const field=document.querySelector('#resume');field.value="+JSON.stringify(resume)+";field.dispatchEvent(new Event('input',{bubbles:true}));const role=document.querySelector('#role');role.value='0';role.dispatchEvent(new Event('change',{bubbles:true}))");
   await click('[data-action=rehearse]');
   await poll(async()=>{const state=await ev("({notice:document.getElementById('notice').textContent,status:document.getElementById('status').textContent})");if(state.status==='請檢查設定')throw Error(state.notice);return state.status.includes('演練已保存');},480000);
   await cmd('Page.reload');
   await poll(()=>ev("document.getElementById('status')?.textContent==='就緒'"));
   await click('[data-page=review]');
   await poll(()=>ev("document.querySelectorAll('.history-line audio').length===3"));
   await poll(()=>ev("[...document.querySelectorAll('audio')].every(a=>a.readyState>=1&&a.duration>0&&!a.error)"));
   const receipt=await ev("(async()=>{const h=await window.desk.invoke('history');return await window.desk.invoke('get',{id:h[0].id})})()");
   if(receipt.meeting.resume!==resume||receipt.turns.length!==3||!receipt.turns.some(t=>t.sources.some(s=>/\d/.test(s.quote))))throw Error('Missing numeric source citation or replay');
   for(const turn of receipt.turns.filter(t=>t.answer)){
     for(const c of turn.sources)if(resume.slice(c.start,c.start+c.length)!==c.quote)throw Error('Incorrect source offset');
     for(const number of turn.answer.match(/\d+(?:\.\d+)?/g)||[])if(!turn.sources.some(c=>c.quote.includes(number)))throw Error('Uncited number '+number);
   }
   if(!receipt.turns.every(t=>t.text&&t.translation)||!receipt.turns[2].answer||errors.length)throw Error('Incomplete bilingual replay');
   await click('.source summary');
   if(!await ev("document.querySelector('.source[open] mark').textContent.length>0"))throw Error('Source highlight failed');
   fs.writeFileSync(out,JSON.stringify(receipt,null,2));
   console.log('One-click Codex rehearsal, follow-up, bilingual ASR, three playable clips, citations and reload passed.');
   await cmd('Page.close');ws.close();return;
 }
 await click('[data-page=setup]');
 if(process.argv[4]==='codex')await ev("const select=document.querySelector('#provider');select.value='codex';select.dispatchEvent(new Event('change',{bubbles:true}))");
 else await ev("const provider=document.querySelector('#provider');provider.value='local';provider.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#url').value='http://127.0.0.1:18497/v1';document.querySelector('#model').value='desk-test'");
 await click('[data-action=check]');
 await poll(async()=>{const state=await ev("({notice:document.getElementById('notice').textContent,status:document.getElementById('status').textContent})");if(state.status==='請檢查設定')throw Error(state.notice);return state.notice.includes('連線成功');},180000);
 await click('[data-page=prep]');await click('[data-action=fixture]');
 await poll(()=>ev("document.getElementById('status').textContent.includes('收音已停止')"),180000);
 await click('[data-action=stop]');
 await poll(()=>ev("!!state.review?.meeting.summary&&!state.busy"),300000);
 const receipt=await ev("({summary:document.querySelector('.saved-summary').textContent,rows:[...document.querySelectorAll('.history-line')].map(e=>e.textContent),links:document.querySelectorAll('[data-jump]').length,title:document.title})");
 if(receipt.rows.length!==3||receipt.links<1||errors.length)throw Error(JSON.stringify({receipt,errors}));
 await click('[data-jump]');if(!await ev("document.activeElement.classList.contains('history-line')"))throw Error('timestamp navigation failed');
 fs.writeFileSync(out,JSON.stringify(receipt,null,2));
 console.log('Desk normal entry, settings, fixture ASR, LLM, save, summary and timeline link passed:',out);
 await cmd('Page.close');ws.close();
})().catch(e=>{console.error(e);ws?.close();child.kill();process.exitCode=1});
