const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../desktop/renderer.js'),'utf8');
const complete=source.slice(source.indexOf('function completeCue('),source.indexOf('function realtimePanel('));
const update=source.slice(source.indexOf('function updateRealtimeCue('),source.indexOf('function realtimeReview('));
const queue=source.slice(source.indexOf('function pendingReadings('),source.indexOf('function syncRealtimePanel('));
test('keeps the spoken answer and replaces an unread correction without dropping a different follow-up',()=>{
 const context=vm.createContext({state:{active:'m'},syncRealtimePanel(){},note(){}});
 vm.runInContext(complete+queue+update,context);
 const send=(revision,questionId,text)=>context.updateRealtimeCue({meeting:'m',revision,questionId,status:'done',text});
 send(1,1,'Pinned.');send(2,2,'Original follow-up.');send(3,2,'Corrected follow-up.');send(4,3,'Separate follow-up.');
 assert.equal(context.state.readingCue.text,'Pinned.');
 assert.deepEqual(Array.from(context.pendingReadings(),c=>c.text),['Corrected follow-up.','Separate follow-up.']);
});
test('completed answers stay fixed; next cues and same-revision updates cannot overwrite them',()=>{
 const context=vm.createContext({state:{active:'m'},syncRealtimePanel(){},note(){}});
 vm.runInContext(complete+update,context);
 const send=(revision,status,text)=>context.updateRealtimeCue({meeting:'m',revision,status,text});
 send(1,'done','First complete answer. Evidence. Limits.');
 assert.equal(context.state.readingCue.locked,true);
 send(1,'streaming','late partial');
 send(2,'listening','');send(2,'done','Next answer.');
 assert.equal(context.state.readingCue.text,'First complete answer. Evidence. Limits.');
 assert.equal(context.state.cueHistory.length,2);
 assert.equal(context.state.realtimeCue.text,'Next answer.');
});
test('interrupted text remains readable even before its first punctuation',()=>{
 const context=vm.createContext({state:{active:'m'},syncRealtimePanel(){},note(){}});
 vm.runInContext(complete+update,context);
 context.updateRealtimeCue({meeting:'m',revision:1,status:'streaming',text:'A useful unfinished opening'});
 context.updateRealtimeCue({meeting:'m',revision:2,status:'listening',text:''});
 assert.equal(context.state.readingCue.text,'A useful unfinished opening');
 assert.equal(context.state.readingCue.locked,true);
});
