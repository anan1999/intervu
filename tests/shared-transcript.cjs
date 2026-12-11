const test=require("node:test"), assert=require("node:assert/strict"), vm=require("node:vm");
const fs=require("node:fs"), path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../desktop/renderer.js"),"utf8");
test("a local transcript uses the chosen microphone mode without a résumé or provider",async()=>{
  for(const shared of [true,false]){
    let payload;
    const context=vm.createContext({
      state:{shared,mic:3,loop:4,voiceRoles:["candidate"]},
      clearReviewAudio(){},resetReadingFollow(){},T:s=>s,status(){},page(){},
      call(op,args){assert.equal(op,"start");payload=args;return "session";}
    });
    const start=source.indexOf("async function start(demo");
    vm.runInContext(source.slice(start,source.indexOf('document.addEventListener("input"',start)),context);
    await context.start(false,true);
    assert.equal(payload.shared,shared);
    assert.equal(payload.transcriptOnly,true);
    assert.equal(payload.mic,3);
    assert.equal(payload.resume,"");
    assert.equal(payload.job,"");
    assert.equal(context.state.active,"session");
  }
});
