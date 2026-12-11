// Run with electron.exe tests/session-state-window.cjs. Synthetic IPC and temporary profile.
const {app,BrowserWindow,ipcMain}=require("electron");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const desktop=path.resolve(__dirname,"../desktop"),id="8".repeat(32),resume="Median latency was 12 ms.";
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"desk-session-state-"));
app.setPath("userData",profile);
app.disableHardwareAcceleration();
const calls=[];
let doc={meeting:{id,title:"Fixture",resume,summary:""},turns:[]},finishSummary;
setTimeout(()=>{console.error("Session test timeout");app.exit(2);},35000).unref();

app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:true,width:1060,height:740,webPreferences:{
    preload:path.join(desktop,"preload.cjs"),sandbox:true,backgroundThrottling:false
  }});
  const send=e=>win.webContents.send("desk-event",{meeting:id,...e});
  for(const type of ["show","hide"])win.on(type,()=>send({evt:"windowVisibility",hidden:type==="hide"}));
  ipcMain.handle("desk",(_,op,p)=>{
    calls.push({op,p});
    if(op==="config")return {provider:"codex",grantOnly:true,realtime:true,realtimeLang:"en"};
    if(op==="history"||op==="devices")return [];
    if(op==="start"||op==="stop")return id;
    if(op==="playbackMode")return p.enabled;
    if(op==="get")return doc;
    if(op==="summary")return new Promise(resolve=>{finishSummary=resolve;});
    return null;
  });
  const run=async js=>{try{return await win.webContents.executeJavaScript(js);}catch(error){throw Error(js,{cause:error});}};
  const settle=()=>run("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))");
  const click=action=>run("document.querySelector("+JSON.stringify('[data-action="'+action+'"]')+").click()");
  const poll=async fn=>{for(let n=0;n<150;n++){if(await fn())return;await new Promise(r=>setTimeout(r,25));}throw Error("Test condition timed out");};
  await win.loadFile(path.join(desktop,"index.html"));
  await poll(()=>run("!restoring"));
  await run("state.resume='Median latency was 12 ms.';state.job='Engineer';start(false)");
  await click("playback-mode");await poll(()=>run("state.reference===true"));
  send({evt:"segment",role:"reference",turn:3,ms:3,text:"Why is my account locked?",lang:"en"});
  await poll(()=>run("document.querySelector('#log-reference')?.innerText.includes('account locked')"));
  assert.equal(await run("!!document.querySelector('#log-reference [data-action^=answer-now]')"),false);
  await click("playback-mode");await poll(()=>run("state.reference===false"));
  await run("page('prep')");
  await run("let r=document.getElementById('resume');r.value='Median latency was 99 ms.';r.dispatchEvent(new Event('input',{bubbles:true}));page('live')");
  send({evt:"segment",role:"interviewer",turn:10,ms:10,text:"What was the median latency?",lang:"en"});
  send({evt:"questionStatus",questionId:10,revision:1,attempt:1,turn:10,status:"sent"});
  await settle();
  assert.equal(await run("document.getElementById('quick-answer').textContent"),resume);
  assert.equal(calls.find(c=>c.op==="start").p.resume,resume);

  const pcm=Buffer.alloc(3200).toString("base64");
  send({evt:"audio",type:"reviewAudio",role:"unknown",ms:110,rate:16000,pcm});
  send({evt:"segment",role:"unknown",ms:110,turn:11,text:"Which device?",lang:"en"});
  await settle();
  const duration=await run("let audio=document.querySelector('#log-unknown audio'); new Promise((ok,no)=>{audio.onloadedmetadata=()=>ok(audio.duration);audio.onerror=()=>no(Error(audio.error.message));audio.load()})");
  assert.equal(duration,0.1);
  send({evt:"speakerAssigned",turn:11,role:"candidate"});await settle();
  assert.equal(await run("reviewClips.size"),0);
  assert.equal(await run("!!document.querySelector('#log-candidate audio')"),false);

  win.hide();
  send({evt:"realtimeCue",revision:1,questionId:10,questionRevision:1,turn:10,status:"done",text:resume});
  await settle();
  assert.equal(calls.filter(c=>c.op==="cueVisible").length,0);
  win.show();
  await poll(()=>calls.some(c=>c.op==="cueVisible"));
  // Move the entire reader outside the browser viewport, even though its own scroller is visible.
  await run("let spacer=document.createElement('div');spacer.style.height='2000px';document.body.prepend(spacer);window.scrollTo(0,0);");
  send({evt:"realtimeCue",revision:2,questionId:11,questionRevision:1,turn:11,status:"done",text:"I measured again."});
  await settle();
  assert.equal(calls.some(c=>c.op==="cueVisible"&&c.p.questionId===11),false);
  await run("let cover=document.createElement('div');Object.assign(cover.style,{position:'fixed',inset:'0',zIndex:'100',backgroundColor:'white'});document.body.append(cover);spacer.remove();document.getElementById('reading-cue').scrollIntoView();checkScrolledCue()");
  await settle();assert.equal(calls.some(c=>c.op==="cueVisible"&&c.p.questionId===11),false);
  await run("cover.remove();checkScrolledCue()");
  await poll(()=>calls.some(c=>c.op==="cueVisible"&&c.p.questionId===11));
  await run("window.paintSlots=[];document.addEventListener('desk-cue-visible',e=>paintSlots.push(e.detail));state.readingPaused=true;render()");
  send({evt:"segment",role:"interviewer",ms:300,turn:12,text:"What did you check?",lang:"en"});
  send({evt:"realtimeCue",revision:3,questionId:12,questionRevision:1,turn:12,status:"done",text:"I checked the input."});
  send({evt:"segment",role:"interviewer",ms:400,turn:13,text:"What was the baseline?",lang:"en"});
  send({evt:"realtimeCue",revision:4,questionId:13,questionRevision:1,turn:13,status:"done",text:"My baseline was the CPU implementation."});
  await poll(()=>run("paintSlots.some(e=>e.turn===13&&e.slot==='queued')"));
  assert.notEqual(await run("state.readingCue.turn"),13);
  await run("state.readingPaused=false;state.partial={type:'partial',ms:10000,text:'Another caption'};render()");
  await poll(()=>run("state.readingCue.turn===13"));

  await click("stop");await poll(()=>run("!!state.review&&!state.busy"));
  assert.equal(typeof finishSummary,"function");
  assert.equal(await run("document.querySelector('[data-action=export]').disabled"),false);
  await run("let f=document.querySelector('[data-export-field=sources]');f.checked=false;f.dispatchEvent(new Event('input',{bubbles:true}))");
  await click("export");await settle();
  assert.deepEqual(calls.find(c=>c.op==="export").p.sections,{hints:true,revisions:true,audit:true,sources:false});
  finishSummary(true);await settle();
  const practice="practice:"+"e".repeat(32);
  doc={meeting:{id:practice,title:"Offline",kind:"offline",summary:""},turns:[{id:2,role:"candidate",text:"Synthetic.",ms:10}]};
  await run("(async()=>{state.review=await call('get');await page('review')})()");
  assert.match(await run("document.getElementById('turn-2').textContent"),/模擬應試者/);
  await run("localStorage.setItem('desk-retry-'+state.review.meeting.id+'-2','draft');localStorage.setItem('desk-retry-other-2','keep');window.confirm=()=>true;void 0");
  await click("delete-meeting");await poll(()=>calls.some(c=>c.op==="deleteMeeting"));await settle();
  assert.equal(await run("localStorage.getItem('desk-retry-"+practice+"-2')"),null);
  assert.equal(await run("localStorage.getItem('desk-retry-other-2')"),"keep");
  console.log("Passed immutable live evidence, RAM-only voice clip decoding, hidden/offscreen paint, background summary, export fields, simulated speaker and draft deletion.");
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
