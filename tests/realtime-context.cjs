const {test}=require('node:test'),assert=require('node:assert/strict');
const {RealtimeHints}=require('../desktop/realtime.cjs');
test('pause debounce combines clauses and includes labelled conversation context',async()=>{
 class Socket extends EventTarget { sent=[];bufferedAmount=0;send(s){this.sent.push(JSON.parse(s));}close(){} }
 const ws=new Socket();const h=new RealtimeHints({key:'offline',resume:'Measured 5.3 ms.',job:'Engineer',settleMs:40,onCue(){},socketFactory:()=>ws});
 const opened=h.open();h.handle({type:'session.created'});h.handle({type:'session.updated'});await opened;
 const start=(id,ms)=>{h.activity({role:'interviewer',active:true,ms});h.handle({type:'input_audio_buffer.speech_started',item_id:id,audio_start_ms:ms});};
 const commit=id=>h.handle({type:'input_audio_buffer.committed',item_id:id});
 h.candidate({role:'candidate',ms:0,text:'I measured latency, but not power.'});
 h.candidate({role:'interviewer',ms:10,text:'Explain the baseline first.'});
 start('first',100);commit('first');
 assert.equal(ws.sent.filter(x=>x.type==='response.create').length,0);
 h.activity({role:'interviewer',active:false,ms:200});start('continued',1000);commit('continued');
 await new Promise(r=>setTimeout(r,65));
 const requests=ws.sent.filter(x=>x.type==='response.create');assert.equal(requests.length,1);
 assert.equal(requests[0].response.metadata.revision,'2');
 assert.match(requests[0].response.instructions,/Lead with the answer/);
 assert.match(requests[0].response.instructions,/latest correction/);
 assert.match(requests[0].response.instructions,/"role":"candidate"/);
 assert.match(requests[0].response.instructions,/Explain the baseline first/);
 h.close();
});
