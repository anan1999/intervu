const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const exe=path.resolve(process.argv[2]), out=path.resolve(process.argv[3]), profile=fs.mkdtempSync(path.join(os.tmpdir(),'intervu-ui-'));
const child=spawn(exe,['--headless','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile],{windowsHide:true,stdio:'ignore'});
const wait=t=>new Promise(r=>setTimeout(r,t));
let ws;
async function poll(fn,limit=60000){
 const until=Date.now()+limit;while(Date.now()<until){if(child.exitCode!==null)throw Error('Desktop exited '+child.exitCode);const x=await fn();if(x)return x;await wait(300);}throw Error('Desktop test timed out');
}
(async()=>{
 const port=await poll(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]}catch{return false}});
 const tab=await poll(async()=>{try{return (await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page'&&t.url.includes('index.html'));}catch{return false;}});
 ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let id=0;const pending=new Map(),errors=[];
 ws.onmessage=e=>{const msg=JSON.parse(e.data);if(msg.id&&pending.has(msg.id)){pending.get(msg.id)(msg);pending.delete(msg.id);}if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails.text);};
 const cmd=(method,params={})=>new Promise((resolve,reject)=>{const i=++id;pending.set(i,m=>m.error?reject(Error(m.error.message)):resolve(m.result));ws.send(JSON.stringify({id:i,method,params}));});
 const ev=async expr=>{const result=await cmd('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception.description);return result.result.value};
 await cmd('Runtime.enable');await cmd('Page.enable');
 const click=(selector)=>ev("document.querySelector("+JSON.stringify(selector)+").click()");
 await poll(()=>ev("document.getElementById('status').textContent==='就緒'"));
 await click('[data-page=setup]');
 if(process.argv[4]==='codex')await ev("const select=document.querySelector('#provider');select.value='codex';select.dispatchEvent(new Event('change',{bubbles:true}))");
 else await ev("document.querySelector('#url').value='http://127.0.0.1:18497/v1';document.querySelector('#model').value='desk-test'");
 await click('[data-action=check]');
 await poll(async()=>{const state=await ev("({notice:document.getElementById('notice').textContent,status:document.getElementById('status').textContent})");if(state.status==='請檢查設定')throw Error(state.notice);return state.notice.includes('連線成功');},180000);
 await click('[data-page=prep]');await click('[data-action=fixture]');
 await poll(()=>ev("document.getElementById('status').textContent.includes('收音已停止')"),180000);
 await click('[data-action=stop]');
 await poll(()=>ev("document.getElementById('status').textContent==='摘要已保存'"),300000);
 const receipt=await ev("({summary:document.querySelector('.saved-summary').textContent,rows:[...document.querySelectorAll('.history-line')].map(e=>e.textContent),links:document.querySelectorAll('[data-jump]').length,title:document.title})");
 if(receipt.rows.length!==3||receipt.links<1||errors.length)throw Error(JSON.stringify({receipt,errors}));
 await click('[data-jump]');if(!await ev("document.activeElement.classList.contains('history-line')"))throw Error('timestamp navigation failed');
 fs.writeFileSync(out,JSON.stringify(receipt,null,2));
 console.log('Desk normal entry, settings, fixture ASR, LLM, save, summary and timeline link passed:',out);
 await cmd('Page.close');ws.close();
})().catch(e=>{console.error(e);ws?.close();child.kill();process.exitCode=1});
