// Run with Electron. Synthetic document imports and text only, no provider or devices.
const {app,BrowserWindow,ipcMain}=require("electron");
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const desktop=path.join(__dirname,"../desktop"),[mode,out]=process.argv.slice(2);
app.setPath("userData",fs.mkdtempSync(path.join(os.tmpdir(),"intervu-compact-")));
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const calls=[];
  const transcript={meeting:{id:"1".repeat(32),title:"Transcript fixture",mode:"transcript",summary:"Local notes",resume:""},turns:[{id:1,role:"interviewer",text:"What did you do?",ms:0,lang:"en",translation:""}]};
  ipcMain.handle("desk",(_,op,data)=>{
    calls.push({op,data});
    if(op==="config")return {provider:"codex",grantOnly:true,realtime:true,realtimeLang:"en"};
    if(op==="devices")return [];
    if(op==="urlDocument")throw Error("This page requires sign-in.");
    if(op==="document")return "Support the synthetic camera pipeline.";
    if(op==="start"||op==="stop")return transcript.meeting.id;
    if(op==="history")return [{id:transcript.meeting.id,title:transcript.meeting.title}];
    if(op==="get")return transcript;
    return null;
  });
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,preload:path.join(desktop,"preload.cjs"),contextIsolation:true,sandbox:true}});
  await win.loadFile(path.join(desktop,"index.html"));
  const run=(code)=>win.webContents.executeJavaScript(code);
  const receipt=[];
  for(const [width,height] of [[1366,768],[1024,640],[800,600]]){
    win.setContentSize(width,height);
    for(let i=0;i<30;i++){
      if(await run("innerWidth")==width)break;
      await new Promise(r=>setTimeout(r,35));
    }
    assert.equal(await run("innerWidth"),width);
    await run("page('live')");
    receipt.push(await run(`(()=>{
      const r=s=>document.querySelector(s).getBoundingClientRect();
      return {width:innerWidth,height:innerHeight,sidebar:r('.sidebar').width,top:r('.top').height,
        history:r('#log-interviewer').height,emptyCue:r('.rt-live').height,
        emptyWorkbench:r('.workbench').height,horizontalOverflow:document.documentElement.scrollWidth-innerWidth};
    })()`));
  }
  if(out)fs.writeFileSync(path.resolve(out),JSON.stringify(receipt,null,2));
  console.log(JSON.stringify(receipt));
  if(mode==="verify"){
    assert.ok(receipt.every(r=>r.horizontalOverflow<=0&&r.emptyCue<130&&r.history<50));
    const set=async(id,value,kind="input")=>run(`(()=>{const el=document.getElementById(${JSON.stringify(id)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event(${JSON.stringify(kind)},{bubbles:true}));})()`);
    async function click(action){
      await run('document.querySelector('+JSON.stringify('[data-action="'+action+'"]')+').click()');
      for(let i=0;i<50;i++){if(!await run("state.busy"))return;await new Promise(r=>setTimeout(r,20));}
      throw Error("Timed out: "+action);
    }
    const takeShot=async(name)=>{
      if(!out||!process.argv.includes("--screenshots"))return;
      win.showInactive();await run("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
      const image=await win.capturePage();
      fs.writeFileSync(path.join(path.dirname(path.resolve(out)),name+".png"),image.toPNG());
    };
    await takeShot("compact-live-empty");
    win.setContentSize(1180,740);
    await run("page('prep')");
    await takeShot("compact-preparation");
    assert.ok(await run("document.querySelector('[data-action=offline-start]').getBoundingClientRect().bottom<innerHeight"));
    assert.ok(await run("document.querySelector('[data-action=capture-only]').getBoundingClientRect().bottom<innerHeight"));
    await set("job","Existing custom role");await set("role","2","change");
    assert.match(await run("state.job"),/資料管線/);
    await set("role","","change");assert.equal(await run("state.job"),"Existing custom role");
    await set("url-job","https://www.linkedin.com/jobs/search/?currentJobId=12345");
    await click("url-fetch-job");
    assert.ok(await run("document.getElementById('url-preview-job').checkVisibility()"));
    await set("url-preview-job","Pasted requirement");await set("locale","en","change");
    assert.equal(await run("document.getElementById('url-preview-job').value"),"Pasted requirement");
    assert.equal(await run("document.getElementById('job').value"),"Existing custom role");
    await click("url-append-job");assert.equal(await run("state.job"),"Existing custom role\n\nPasted requirement");
    await click("url-fetch-job");await click("url-file-job");
    assert.equal(await run("document.getElementById('url-preview-job').value"),"Support the synthetic camera pipeline.");
    await click("url-replace-job");assert.equal(await run("state.job"),"Support the synthetic camera pipeline.");
    await click("capture-only");
    assert.equal(await run("state.page"),"live");
    const payload=calls.find(c=>c.op==="start").data;
    assert.ok(payload.transcriptOnly&&payload.resume===""&&payload.job===""&&payload.mic===-1&&payload.loop===-1&&payload.them==="auto"&&payload.me==="auto");
    assert.equal(await run("!!document.querySelector('.rt-live')"),false);
    win.webContents.send("desk-event",{evt:"segment",turn:1,role:"interviewer",text:"Which files?",lang:"en",ms:300,meeting:transcript.meeting.id});
    for(let i=0;i<30&&!await run("document.getElementById('log-interviewer')?.childElementCount");i++)await new Promise(r=>setTimeout(r,20));
    assert.ok(await run("document.getElementById('log-interviewer').textContent.includes('Which files?')"));
    assert.equal(await run("!!document.querySelector('[data-action^=answer-now-],[data-action^=clarify-turn-]')"),false);
    await click("stop");assert.equal(await run("state.page"),"review");
    assert.ok(await run("document.getElementById('view').textContent.includes('Original transcript')"));
    assert.equal(await run("!!document.querySelector('[data-action^=retry-translation-],[data-action=rt-audit],[data-action=summary]')"),false);
    await run("Object.assign(state,{offlineRun:true,active:'offline-test'});void 0");
    win.webContents.send("desk-event",{evt:"coreLost"});
    await new Promise(r=>setTimeout(r,100));
    assert.equal(await run("state.active"),"offline-test");
    console.log("PASS: compact empty workbench, first-screen local starts, reversible role selection, retained drafts through URL denial, file fallback, local transcript and replay controls.");
  }
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
