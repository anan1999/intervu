const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs/promises"),os=require("node:os"),path=require("node:path");
const {openSession}=require("../desktop/offline-session.cjs");
const {read,history}=require("../desktop/rehearsal.cjs");
const samples=path.resolve(__dirname,"../sample");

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
