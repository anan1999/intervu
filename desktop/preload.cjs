const {contextBridge,ipcRenderer}=require("electron");
contextBridge.exposeInMainWorld("desk",{
  invoke:(command,args={})=>ipcRenderer.invoke("desk",command,args),
  onEvent:callback=>ipcRenderer.on("desk-event",(_,data)=>callback(data))
});
