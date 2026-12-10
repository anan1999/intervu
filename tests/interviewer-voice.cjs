const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {questionVoice}=require('../desktop/interviewer-voice.cjs');
test('Speech uses exact selected-language question, caches valid WAV and removes failed output',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'intervu-voice-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 let calls=0;const q={id:1,role:'interviewer',text:'How did you check?',translation:'你當時如何檢查？'};
 const synth=async(folder,slot,lang,text)=>{calls++;assert.equal(text,lang==='en'?q.text:q.translation);const b=Buffer.alloc(48);b.write('RIFF');b.write('WAVE',8);await fs.writeFile(path.join(folder,slot+'.wav'),b);};
 const en=await questionVoice(root,q,'en',synth);assert.ok(en.clip.endsWith('question-1-en.wav'));
 await questionVoice(root,q,'en',synth);assert.equal(calls,1);
 await questionVoice(root,q,'zh',synth);assert.equal(calls,2);
 await assert.rejects(questionVoice(root,q,'../secret',synth));
 const failed={...q,id:3};await assert.rejects(questionVoice(root,failed,'en',async(folder,slot)=>fs.writeFile(path.join(folder,slot+'.wav'),'bad')));
 await assert.rejects(fs.stat(path.join(root,'question-3-en.wav')),e=>e.code==='ENOENT');
});
test('Stopping pending speech suppresses late playback; recording pauses speech before opening mic',async()=>{
 let resolve,plays=0,pauses=0;const order=[];
 const context={localStorage:{getItem:()=>null,setItem(){}},window:{addEventListener(){}},document:{addEventListener(){}},deskLocale:()=> 'zh',state:{page:'self'},status(){},note(){},T:x=>x,call:()=>new Promise(r=>resolve=r),Audio:class{play(){plays++;return Promise.resolve();}pause(){pauses++;order.push('pause');}},navigator:{mediaDevices:{getUserMedia:async()=>{order.push('mic');throw Error('No device in unit test');}}}};
 vm.createContext(context);vm.runInContext(await fs.readFile(path.join(__dirname,'../desktop/practice-ui.js'),'utf8'),context);
 vm.runInContext('selfSession={uuid:"test",round:1}',context);
 const pending=vm.runInContext('speakQuestion()',context);vm.runInContext('stopQuestionVoice()',context);resolve({clip:'file:///fixture.wav'});await pending;assert.equal(plays,0);
 const playing=vm.runInContext('speakQuestion()',context);resolve({clip:'file:///fixture.wav'});await playing;assert.equal(plays,1);
 await assert.rejects(vm.runInContext('recordAnswer()',context));assert.equal(pauses,1);assert.deepEqual(order,['pause','mic']);
});
