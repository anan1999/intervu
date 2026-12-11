// Real Chromium renderer with fixture IPC. No audio device, account or network access.
const {app,BrowserWindow,ipcMain}=require("electron");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {measurePaint,percentiles}=require("./cue-paint.cjs");
const desktop=path.resolve(__dirname,"../desktop");
app.setPath("userData",fs.mkdtempSync(path.join(os.tmpdir(),"desk-history-")));
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const id="6".repeat(32),calls=[];
  const cfg={provider:"codex",grantOnly:true,realtime:true,realtimeLang:"en"};
  const doc={meeting:{id,title:"Test interview",resume:"I maintained the importer.",summary:""},
    turns:[{id:4,ms:1100,role:"interviewer",text:"Which importer?",translation:"",translationStatus:"cancelled"}],
    questions:[{questionId:4,revision:2,turn:4,sourceTurns:[4],text:"Which importer?",status:"completed"}],
    gaps:[{ms:3000,end:4200,role:"candidate",reason:"Audio buffer full"}],
    cues:[{revision:9,questionId:4,questionRevision:2,ms:1100,lang:"en",text:"I maintained the importer."}]};
  let deleted=false;
  ipcMain.handle("desk",(_,action,args)=>{
    calls.push({action,args});
    if(action==="config"||action==="saveConfig")return cfg;
    if(action==="history")return deleted?[]:[{id,title:doc.meeting.title}];
    if(action==="get")return doc;
    if(action==="devices")return [];
    if(action==="retryTranslation")doc.turns[0].translation="哪個匯入程式？";
    if(action==="deleteMeeting")deleted=true;
    return null;
  });
  const win=new BrowserWindow({show:false,width:1280,height:850,webPreferences:{backgroundThrottling:false,preload:path.join(desktop,"preload.cjs"),sandbox:true}});
  await win.loadFile(path.join(desktop,"index.html"));
  const run=async(js)=>{try{return await win.webContents.executeJavaScript(js);}catch(error){throw Error(js,{cause:error});}};
  const settle=()=>run("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
  const event=async(data)=>{win.webContents.send("desk-event",{...data,meeting:id});await settle();};
  const click=async(action)=>{await run('document.querySelector('+JSON.stringify('[data-action="'+action+'"]')+').click()');await settle();};
  await run("localStorage.setItem('desk-locale','en');page('setup')");
  assert.equal(await run("document.getElementById('grant-only').checked"),true);
  await run("page('prep')");
  assert.match(await run("document.querySelector('.destination').textContent"),/Metered APIs are blocked/);
  await run("state.active="+JSON.stringify(id)+";state.rows=Array.from({length:80},(_,i)=>({id:i+1,ms:i*100,role:i%2?'candidate':'interviewer',text:'original wording '+(i+1)}));page('live')");
  assert.deepEqual(await run("[...document.querySelectorAll('.speaker-log')].map(el=>el.childElementCount)"),[40,40]);
  await run("const mine=document.getElementById('log-candidate');const other=document.getElementById('log-interviewer');other.scrollTop=42;const initial=other.scrollTop;");
  await event({evt:"segment",turn:81,role:"candidate",ms:8100,text:"later answer",lang:"en"});
  assert.ok(await run("other.scrollTop===initial&&mine.scrollHeight-mine.scrollTop-mine.clientHeight<2 && mine.childElementCount===41"));
  await event({evt:"questionStatus",turn:1,questionId:1,revision:1,attempt:1,status:"failed"});
  await click("answer-now-1");
  assert.deepEqual(calls.find(c=>c.action==="answerNow").args,{meeting:id,turn:1});
  await event({evt:"realtimeCue",revision:1,questionId:1,questionRevision:1,status:"done",text:"I maintained the importer.",directionZh:"先說你負責的項目。"});
  await settle();
  assert.equal(await run("document.getElementById('reading-cue').textContent"),"I maintained the importer.");
  assert.ok(await run("document.getElementById('chinese-direction').innerText.includes('先說')"));
  assert.ok(await run("Number(document.getElementById('realtime-cue').dataset.visibleAt)>0"));
  await run("document.getElementById('hold-reading').click()");
  await event({evt:"realtimeCue",revision:2,questionId:1,questionRevision:2,status:"done",text:"I checked the input files.",directionZh:"再說方法。"});
  assert.equal(await run("document.getElementById('reading-cue').textContent"),"I maintained the importer.");
  await run("document.getElementById('take-cue').click()");
  assert.equal(await run("document.getElementById('reading-cue').textContent"),"I checked the input files.");
  assert.ok(await run("document.getElementById('chinese-direction').innerText.includes('再說')"));
  await event({evt:"realtimeUsage",requests:4,tokens:321});
  assert.match(await run("document.querySelector('.capture-bar').textContent"),/4 · 321 tokens/);
  win.show();win.focus();await settle();
  assert.equal(await run("document.visibilityState"),"visible");
  await event({evt:"realtimeCue",revision:3,status:"streaming",text:"I profiled capture first."});
  await run("document.getElementById('take-cue').click(); window.pinnedNode=document.getElementById('reading-cue').firstChild; window.pinnedTop=pinnedNode.parentElement.getBoundingClientRect().top");
  await event({evt:"audio",type:"speechActivity",role:"candidate",active:true});
  await event({evt:"realtimeCue",revision:3,status:"done",text:"I profiled capture first. Then I timed inference."});
  await event({evt:"audio",type:"speechActivity",role:"interviewer",active:true});
  await event({evt:"audio",type:"partial",role:"interviewer",ms:9500,text:"What changed?"});
  await event({evt:"realtimeCue",revision:4,status:"done",text:"I fixed the input order."});
  await event({evt:"realtimeCue",revision:5,status:"done",text:"I checked the raw traces."});
  assert.ok(await run("pinnedNode===document.getElementById('reading-cue').firstChild && pinnedNode.data==='I profiled capture first.' && Math.abs(pinnedTop-pinnedNode.parentElement.getBoundingClientRect().top)<1"));
  for(const expected of ["I profiled capture first. Then I timed inference.","I fixed the input order.","I checked the raw traces."]){
    await run("document.getElementById('take-cue').click()");
    assert.equal(await run("document.getElementById('reading-cue').textContent"),expected);
  }
  await activityForPaint();
  async function activityForPaint(){
    for(const role of ["candidate","interviewer"])await event({evt:"audio",type:"speechActivity",role,active:false});
  }
  const samples=[];
  for(let i=0;i<24;i++){
    const cue={meeting:id,evt:"realtimeCue",questionId:i+100,turn:i+100,revision:10+i,questionRevision:1,
      status:"done",text:"I checked the source files for case "+(i+1)+"."};
    const sample=await measurePaint(run,cue,async()=>{
      win.webContents.send("desk-event",cue);
      await run("new Promise(r=>requestAnimationFrame(r)).then(()=>{const f=document.getElementById('answer-feed');f.scrollTop=f.scrollHeight;})");
    });
    samples.push(sample);
    await run("document.getElementById('take-cue').click()");
  }
  const elapsed=samples.filter(s=>s&&Number.isFinite(s.elapsed)&&s.elapsed>=0).map(s=>s.elapsed);
  const timing={scope:"Visible Electron fixture IPC receipt to exact visible text after two animation frames",unit:"ms",samples:samples.length,matched:elapsed.length,missed:samples.length-elapsed.length,...percentiles(elapsed),raw:samples};
  if(process.argv[2])fs.writeFileSync(path.resolve(process.argv[2]),JSON.stringify(timing,null,2));
  assert.equal(timing.missed,0);
  console.log("UI-only latency (ms)",JSON.stringify({matched:timing.matched,p50:timing.p50,p95:timing.p95,missed:timing.missed}));
  await event({evt:"realtimeCue",questionId:1,questionRevision:1,turn:1,revision:34,status:"done",text:"Earlier retry complete."});
  assert.match(await run("document.querySelector('#log-interviewer [data-turn=\"1\"]').textContent"),/Earlier retry complete/);
  assert.equal(await run("document.getElementById('reading-cue').textContent"),"I checked the source files for case 24.");
  const activity=(role,active)=>event({evt:"audio",type:"speechActivity",role,active});
  const expectReading=async text=>assert.equal(await run("document.getElementById('reading-cue').textContent"),text);
  await run("document.getElementById('hold-reading').click()");
  const spoken="I checked the source files for case 24.";
  await activity("candidate",true);await activity("interviewer",true);
  await event({evt:"realtimeCue",revision:35,turn:125,status:"done",text:"Intermediate question."});
  await event({evt:"realtimeCue",revision:36,turn:126,status:"done",text:"Corrected question."});
  await activity("candidate",false);
  await new Promise(r=>setTimeout(r,700));
  await activity("candidate",true);await activity("interviewer",false);
  await new Promise(r=>setTimeout(r,1650));await expectReading(spoken);
  await activity("candidate",false);await activity("unknown",true);
  await new Promise(r=>setTimeout(r,1700));await expectReading(spoken);
  await activity("unknown",false);await new Promise(r=>setTimeout(r,700));await expectReading(spoken);
  await new Promise(r=>setTimeout(r,1100));await expectReading("Corrected question.");
  assert.ok(await run("document.querySelectorAll('.feed-earlier .feed-entry').length>=24"));
  await run("document.getElementById('answer-feed').scrollTop=0");
  await settle();assert.equal(await run("state.feedBrowsing"),true);
  await event({evt:"realtimeCue",revision:37,turn:127,status:"done",text:"A new question while browsing."});
  await new Promise(r=>setTimeout(r,2350));await expectReading("Corrected question.");
  assert.equal(await run("document.getElementById('answer-feed').scrollTop"),0);
  await run("const feed=document.getElementById('answer-feed');feed.scrollTop=feed.scrollHeight");await settle();
  assert.equal(await run("state.feedBrowsing"),false);
  await expectReading("A new question while browsing.");
  await run("document.getElementById('previous-cue').click()");
  await new Promise(r=>setTimeout(r,2350));await expectReading("Corrected question.");
  assert.equal(await run("state.readingPaused"),true);
  console.log("PASS: hands-free newest confirmed cue, mid-sentence pause, overlap, shared mic, and manual pin.");
  await run("state.active='';page('review')");
  assert.match(await run("document.querySelector('.cue-question').textContent"),/Which importer/);
  assert.match(await run("document.getElementById('view').textContent"),/Audio buffer full/);
  await click("retry-translation-4");
  assert.deepEqual(calls.find(c=>c.action==="retryTranslation").args,{id,turn:4});
  assert.match(await run("document.getElementById('turn-4').textContent"),/哪個匯入/);
  await run("localStorage.setItem('desk-locale','zh');render();window.confirm=()=>false;void 0");
  assert.match(await run("document.querySelector('.question-list').textContent"),/版本 2/);
  await click("delete-meeting");
  assert.equal(deleted,false);
  await run("window.confirm=()=>true;void 0");await click("delete-meeting");
  assert.deepEqual(calls.find(c=>c.action==="deleteMeeting").args,{id,confirmed:true});
  assert.equal(await run("document.querySelector('.cue-question')"),null);
  console.log("PASS: two 40+ turn tracks, independent retained scroll, prior question retry, held spoken cue and Chinese guidance, paint receipt, billing policy, stable replay, backfill and confirmed deletion.");
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
