"use strict";
// Optional sink for Node-based WAV benchmarks. Audio marks and returned receipt
// timestamps use the caller's performance.now(); IPC round trips are included.
const {spawn}=require("node:child_process");
const path=require("node:path"),readline=require("node:readline");
const net=require("node:net"),{randomUUID}=require("node:crypto");

async function createPaintSink({scene,resume="",onPaint,electronPath=path.resolve(__dirname,"../.build/electron/electron.exe")}){
  const meeting=typeof scene==="string"?scene:scene.id;
  const env={...process.env};
  for(const key of ["OPENAI_API_KEY","CODEX_API_KEY","CODEX_ACCESS_TOKEN","ELECTRON_RUN_AS_NODE"])delete env[key];
  const pipe="\\\\.\\pipe\\desk-wave-"+randomUUID();
  const server=net.createServer();
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(pipe,resolve);});
  const proc=spawn(electronPath,[path.join(__dirname,"wav-paint-window.cjs"),pipe],{
    env,windowsHide:true,stdio:["ignore","ignore","pipe"]
  });
  let pending=null,problem=null,tail="",socket;
  const finished=new Promise(resolve=>proc.once("close",resolve));
  proc.stderr.on("data",bytes=>{tail=(tail+bytes.toString()).slice(-1200);});
  function fail(error){
    problem=error;pending?.reject(error);
  }
  proc.once("error",fail);
  proc.once("close",code=>{
    if(code!==0||pending)fail(Error("Electron paint window exited ("+code+"): "+tail));
  });
  try{
    socket=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error("Electron did not connect to the paint sink.")),20000);
      server.once("connection",stream=>{clearTimeout(timer);resolve(stream);});
      finished.then(()=>{clearTimeout(timer);reject(Error("Electron exited before connecting. "+tail));});
    });
  }catch(error){proc.kill();server.close();throw error;}
  socket.on("error",fail);
  server.close();
  const lines=readline.createInterface({input:socket});
  lines.on("line",line=>{
    if(!line.startsWith("DESK_PAINT "))return;
    try{
      const msg=JSON.parse(line.slice(11));
      if(msg.op==="paint")onPaint({...msg.cue,received:performance.now()});
      else if(msg.op==="error")fail(Error(msg.message));
      else if(pending?.op===msg.op)pending.resolve();
    }catch(error){fail(error);}
  });
  function send(msg){
    if(problem)throw problem;
    socket.write(JSON.stringify(msg)+"\n");
  }
  async function command(op,data={}){
    if(problem)throw problem;
    let timer;
    try{
      await new Promise((resolve,reject)=>{
        pending={op,resolve,reject};
        timer=setTimeout(()=>reject(Error("Electron paint window timed out at "+op)),20000);
        send({op,...data});
      });
    }finally{clearTimeout(timer);pending=null;}
  }
  try{await command("start",{meeting,resume});}
  catch(error){proc.kill();await finished;throw error;}
  return {
    send(e){send({op:"event",e:{...e,meeting}});},
    async close(){
      try{await command("drain");}
      finally{socket.end();await finished;lines.close();}
      if(problem)throw problem;
    }
  };
}
module.exports={createPaintSink};
