// Launch with the repo's Electron binary. All model and microphone operations are mocked.
const {app,BrowserWindow,ipcMain}=require("electron");
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const desktop=path.resolve(__dirname,"../desktop");
app.setPath("userData",fs.mkdtempSync(path.join(os.tmpdir(),"desk-audit-render-")));
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const id="7".repeat(32),config={provider:"codex",realtime:true,realtimeLang:"zh"};
  const doc={meeting:{id,title:"Fixture",resume:"42 ms",summary:""},turns:[],cues:[{revision:1,ms:1000,lang:"zh",text:"42 毫秒。"}],audit:null};
  ipcMain.handle("desk",async(_,op)=>{
    if(op==="start")return "8".repeat(32);
    if(op==="config")return config;
    if(op==="realtimeAudit")doc.audit={items:[{revision:1,verdict:"supported",note:"fixture",sources:[{start:0,length:5,quote:"42 ms"}]}]};
    if(op==="get")return doc;
    if(op==="history")return [{id,title:"Fixture"}];
    if(op==="devices")return [];
    return null;
  });
  const w=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,preload:path.join(desktop,"preload.cjs"),contextIsolation:true,sandbox:true}});
  await w.loadFile(path.join(desktop,"index.html"));
  const run=code=>w.webContents.executeJavaScript(code);
  assert.equal(await run("localMessage('')"),"");
  await run("Object.assign(state,{active:"+JSON.stringify(id)+",page:'live',config:"+JSON.stringify(config)+"}); render()");
  async function cue(revision,status,text,meeting=id){
    w.webContents.send("desk-event",{evt:"realtimeCue",meeting,revision,ms:0,status,text});
    await run("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    return run("[...document.querySelectorAll('#answer-feed .feed-body,#reading-cue,#realtime-cue')].filter(el=>el.checkVisibility() && el.textContent).map(el=>el.textContent)");
  }
  assert.deepEqual(await cue(1,"streaming","第一句"),[]);
  assert.equal(await run("state.readingCue==null"),true);
  async function activity(active,role="candidate"){
    w.webContents.send("desk-event",{evt:"audio",type:"speechActivity",role,active,meeting:id});
    await run("new Promise(resolve=>setTimeout(resolve,30))");
  }
  const read=()=>run("document.getElementById('reading-cue').textContent");
  const readingY=()=>run("document.getElementById('reading-cue').getBoundingClientRect().y");
  await activity(true);
  assert.equal(await run("state.readingCue==null"),true);
  assert.deepEqual(await cue(1,"streaming","第一句。"),["第一句。"]);
  assert.equal(await run("state.readingCue.locked"),true);
  await run("document.getElementById('hold-reading').click()");
  const continuation=["第一句。","第一句。稍後補充。"];
  assert.deepEqual(await cue(1,"done","第一句。稍後補充。"),continuation);
  assert.equal(await read(),"第一句。");
  const y=await readingY();
  await activity(false);
  assert.equal(await read(),"第一句。");
  assert.deepEqual(await cue(2,"listening",""),continuation);
  assert.deepEqual(await cue(1,"done","過期"),continuation);
  assert.deepEqual(await cue(2,"done","改口後。"),[...continuation,"改口後。"]);
  assert.deepEqual(await cue(3,"done","上場","other"),[...continuation,"改口後。"]);
  assert.equal(await read(),"第一句。");
  assert.equal(await readingY(),y);
  assert.equal(await run("!!document.querySelector('#take-cue').getClientRects().length"),true);
  await run("document.getElementById('take-cue').click()");assert.equal(await read(),continuation[1]);
  // The transcript redraw must preserve both actual DOM identity and keyboard focus.
  w.show();w.focus();w.webContents.focus();
  await run("const control=document.querySelector('#take-cue'); control.focus(); render()");
  assert.equal(await run("document.activeElement===control && control===document.getElementById('take-cue')"),true);
  w.webContents.sendInputEvent({type:"keyDown",keyCode:"Enter"});
  w.webContents.sendInputEvent({type:"char",keyCode:"\r"});
  w.webContents.sendInputEvent({type:"keyUp",keyCode:"Enter"});
  await run("new Promise(resolve=>setTimeout(resolve,80))");
  assert.equal(await read(),"改口後。");
  assert.equal(await run("document.activeElement.id"),"reading-cue");
  assert.equal(await run("document.querySelector('.rt-next').hidden"),true);
  await cue(3,"listening","");await cue(3,"error","連線中斷");
  assert.equal(await read(),"改口後。");
  await run("const sz=document.getElementById('cue-size');sz.focus();sz.value='large';sz.dispatchEvent(new Event('change',{bubbles:true}));render()");
  assert.equal(await run("document.body.dataset.cueSize"),"large");
  assert.equal(await run("document.activeElement===sz"),true);
  await run("page('setup');page('live')");
  assert.equal(await read(),"改口後。");
  assert.equal(await run("getComputedStyle(document.querySelector('#draft').closest('.answer')).display"),"none");
  await run("state.active='';start(false)");
  assert.equal(await read(),"");
  const other="8".repeat(32);
  assert.deepEqual(await cue(1,"done","新場第一句。",other),["新場第一句。"]);
  assert.deepEqual(await cue(2,"done","新場第二句。",other),["新場第一句。","新場第二句。"]);
  assert.equal(await read(),"新場第一句。");
  assert.equal(await run("document.body.dataset.cueSize"),"large");
  await run("state.active=''; localStorage.setItem('desk-locale','en');page('review');");
  await run("document.querySelector('[data-action=rt-audit]').click()");
  for(let i=0;i<30;i++){
    if(await run("!!document.querySelector('.source blockquote')"))break;
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  assert.equal(await run("document.querySelector('.source blockquote').textContent"),"42 ms");
  assert.equal(await run("document.querySelector('[data-action=rt-audit]').textContent"),"Review again with Codex");
  await w.loadFile(path.join(desktop,"index.html"));
  assert.equal(await run("document.body.dataset.cueSize"),"large");
  console.log("Passed: anchored reading, visible follow-up, stale filtering, outage, keyboard switch and focus preservation, persistent text size, new session, English replay and source display.");
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
