"use strict";

// Own dispatch and retries for one meeting. The same identity is sent to the
// provider, written to SQLite and returned in renderer events.
class QuestionSession {
  constructor({meeting,request,dispatch,onError}) {
    Object.assign(this,{meeting,request,dispatch,onError});
    this.byTurn=new Map();
    this.writes=Promise.resolve();
    this.closed=false;
  }
  persist(q,status) {
    const entry={...q,status,meeting:this.meeting};
    q.status=status;
    const write=this.writes.then(async()=>{
      if(!await this.request("questionState",entry))throw Error("此題已有更新版本 / A newer question state is already saved.");
    });
    this.writes=write.catch(this.onError);
    return write;
  }
  observe(e) {
    const q=this.byTurn.get(e.turn);
    if(q&&q.questionId===e.questionId&&q.revision===e.revision&&q.attempt===e.attempt&&
        ["failed","interrupted","completed"].includes(e.status))q.status=e.status;
  }
  cue(e) {
    const q=this.byTurn.get(e.turn);
    if(!q||q.questionId!==e.questionId||q.revision!==e.questionRevision||q.attempt!==e.attempt)return;
    const status={error:"failed",done:"completed",streaming:"streaming",interrupted:"interrupted"}[e.status];
    if(!status||q.status===status||["failed","interrupted","completed"].includes(q.status))return;
    this.persist(q,status).catch(()=>{});
  }
  async submit(input,manual=false) {
    const old=this.byTurn.get(input.turn);
    if(old&&(!manual||!["failed","interrupted"].includes(old.status)))return false;
    const q={...input,attempt:(old?.attempt??0)+1};
    this.byTurn.set(q.turn,q);
    try{
      if(this.closed){await this.persist(q,"interrupted");return false;}
      await this.persist(q,"queued");
      if(this.closed){await this.persist(q,"interrupted");return false;}
      await this.persist(q,"sent");
      if(this.closed){await this.persist(q,"interrupted");return false;}
      await this.dispatch(q,manual);
      return true;
    }catch(error){
      if(!["failed","completed","interrupted"].includes(q.status))
        await this.persist(q,"failed").catch(()=>{});
      this.onError(error);
      return false;
    }
  }
  async close(){
    this.closed=true;
    await this.writes;
  }
}
module.exports={QuestionSession};
