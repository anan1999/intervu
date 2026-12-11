const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs/promises"),os=require("node:os"),path=require("node:path");
const {openSession}=require("../desktop/offline-session.cjs");
const {read,history}=require("../desktop/rehearsal.cjs");
const samples=path.resolve(__dirname,"../sample");

test("pausing during a pending clip save prevents the next clip until resume",async()=>{
  const vm=require("node:vm");
  const state={job:"data engineer"},plays=[];
  let release;
  const script=["interviewer","candidate"].map((role,i)=>({round:1,role,src:"clip"+i,text:"Fixture",file:"file"+i}));
  class AudioFixture {
    constructor(src){this.src=src;}
    async play(){plays.push(this.src);this.onplaying();}
    pause(){}
  }
  const ctx=vm.createContext({state,performance,Audio:AudioFixture,document:{addEventListener(){}},
    window:{dispatchEvent(){}},CustomEvent:class{},deskLocale:()=>"en",bi:(zh,en)=>en,
    resetReadingFollow(){},render(){},status(){},updateRealtimeCue(){},page:async name=>{state.page=name;},
    call:async op=>op==="offlineBegin"?{id:"synthetic",script}:new Promise(r=>{release=r;})});
  vm.runInContext(await fs.readFile(path.join(__dirname,"../desktop/offline-practice.js"),"utf8"),ctx);
  await vm.runInContext("startOffline()",ctx);
  const recording=vm.runInContext("offlinePlayer.audio.onended()",ctx);
  await vm.runInContext("pauseOffline()",ctx);
  release(true);await recording;
  assert.equal(state.offlinePaused,true);assert.deepEqual(plays,["clip0"]);
  await vm.runInContext("pauseOffline()",ctx);
  assert.equal(state.offlinePaused,false);assert.deepEqual(plays,["clip0","clip1"]);
});

test("saved offline interviews contain the completed clips in order",async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"intervu-offline-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await assert.rejects(openSession(root,samples,"other","en"));
  for(const topic of ["edge","embedded","data","product"]){
    const session=await openSession(root,samples,topic,"en"),{script,id}=session.manifest;
    assert.equal(script.length,16);
    assert.equal((await read(root,id)).meeting.status,"interrupted");
    await assert.rejects(session.record(1,0));
    for(let i=0;i<script.length;i++){
      assert.equal(script[i].role,i%2?"candidate":"interviewer");
      await session.record(i,i*1000);
      await session.record(i,i*1000);
    }
    assert.equal(await session.finish(),id);
    const replay=await read(root,id);
    assert.equal(replay.turns.length,16);
    assert.match(replay.meeting.summary,/Completed 8 of 8/);
    for(const [i,row] of replay.turns.entries()){
      assert.equal(row.text,script[i].text);
      assert.ok((await fs.stat(new URL(row.clip))).size>44);
    }
  }
  assert.equal((await history(root)).length,4);
});

test("a new visitor or an unmatched job can try the default demo without setup",async()=>{
  const vm=require("node:vm"),state={};
  const ctx=vm.createContext({state,document:{addEventListener(){}},bi:(zh,en)=>en,btn:()=>""});
  vm.runInContext(await fs.readFile(path.join(__dirname,"../desktop/offline-practice.js"),"utf8"),ctx);
  for(const job of ["","Receptionist"]){
    state.job=job;
    assert.equal(vm.runInContext("practiceTopic()",ctx),"edge");
    assert.match(vm.runInContext("offlineEntry()",ctx),/Default example · On-device AI performance/);
  }
  state.job="firmware engineer";state.offlineTopic="product";
  assert.equal(vm.runInContext("practiceTopic()",ctx),"product");
  assert.match(vm.runInContext("offlineEntry()",ctx),/Suggested for you · Embedded software/);
  state.offlineTopic="auto";
  assert.equal(vm.runInContext("practiceTopic()",ctx),"embedded");
});
