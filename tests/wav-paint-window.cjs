"use strict";
// Test-only foreground Electron app. The renderer uses production UI code.
const {app,BrowserWindow,ipcMain}=require("electron");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),readline=require("node:readline");
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"desk-wav-paint-"));
app.setPath("userData",profile);
app.disableHardwareAcceleration();
const cfg={provider:"local",grantOnly:true,realtime:true,realtimeLang:"en"};
const pipe=process.argv[2];
if(!/^\\\\\.\\pipe\\desk-wave-[a-f0-9-]+$/i.test(pipe||""))throw Error("Expected a test-local named pipe");
const socket=require("node:net").createConnection(pipe);
const report=(op,data={})=>socket.write("DESK_PAINT "+JSON.stringify({op,...data})+"\n");
async function main(){
  const win=new BrowserWindow({width:1240,height:800,show:true,webPreferences:{
    preload:path.resolve(__dirname,"../desktop/preload.cjs"),sandbox:true,contextIsolation:true,backgroundThrottling:false
  }});
  ipcMain.handle("desk",(_event,op,p)=>{
    if(op==="benchPaint"){report("paint",{cue:p});return true;}
    if(op==="config")return cfg;
    if(op==="devices")return [];
    if(op==="selfLoad"||op==="liveSnapshot")return null;
    if(op==="cueVisible")return win.isVisible()&&!win.isMinimized();
    throw Error("Unexpected operation in an offline paint fixture: "+op);
  });
  await win.loadFile(path.resolve(__dirname,"../desktop/index.html"));
  win.show();win.focus();
  const run=expression=>win.webContents.executeJavaScript(expression);
  const lines=readline.createInterface({input:socket});
  for await(const line of lines){
    const msg=JSON.parse(line);
    if(msg.op==="start"){
      await run(`(async()=>{
        Object.assign(state,{active:${JSON.stringify(msg.meeting)},resume:${JSON.stringify(msg.resume)},config:${JSON.stringify(cfg)},rows:[],rms:{}});
        await page("live");
        if(document.visibilityState!=="visible")throw Error("Expected a foreground paint window");
        window.paintWrites=new Set();
        document.addEventListener("desk-cue-visible",event=>{
          const current=event.detail;
          if(!event.target.checkVisibility())return;
          const p=window.desk.invoke("benchPaint",{revision:current.revision,turn:current.turn,questionId:current.questionId,
            questionRevision:current.questionRevision,sourceTurns:current.sourceTurns,text:event.target.innerText,
            slot:current.slot,rendererVisibleAt:event.detail.at});
          window.paintWrites.add(p);p.finally(()=>window.paintWrites.delete(p));
        });
      })()`);
      report("start");
    }else if(msg.op==="event"){
      win.webContents.send("desk-event",msg.e);
    }else if(msg.op==="drain"){
      await run("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))).then(()=>Promise.all(window.paintWrites))");
      report("drain");
    }
  }
  app.exit(0);
}
app.whenReady().then(main).catch(error=>{report("error",{message:error.message});app.exit(1);});
