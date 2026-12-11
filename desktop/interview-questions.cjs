"use strict";
const clean = text => text.trim().replace(/[，,。.!！?？…\s]+$/u,"");
const correction = /我改[問问]|換個問題|换个问题|我其實是問|我其实是问|\b(?:i meant to ask|let me rephrase|actually[,，]?\s*(?=(?:i meant|my question|what|how|who|where|when|which|why)\b))/giu;
function refersToAnswer(text){
  return /\b(?:it|them|these|those|that(?!\s+(?:the|you|i|we|they)\b)|this|what you (?:said|mentioned)|you just (?:said|mentioned)|how so|elaborate on)\b|(?:剛才|刚才|剛剛|刚刚|方才|你(?:提到|說的|说的)|那(?:個|个|項|项|點|点|些)|這(?:個|个|項|项|點|点|些)|這樣|这样|它)|^(?:why|how so|why not|為什麼|为什么|怎麼說|怎么说)[?.？。\s]*$/iu.test(text);
}
function intent(text) {
  const phrase=clean(text);
  if (!phrase || /(?:\b(?:and|because|if|whether|about the|going to ask|can you|could you|tell me about)|請問|请问|我想問的是|我想问的是|我想了解的是|如果|關於|关于|還有|还有|然後|然后|以及)$/iu.test(phrase)) return "unfinished";
  if (/^(?:嗯+|喔+|好[的啊]?|了解|對|是的|謝謝|ok(?:ay)?|thanks|got it|right|sure|uh huh)$/iu.test(phrase)) return "other";
  const clauses=phrase.split(/[,，。;；!！?？\n]+/u);
  for (const raw of clauses) {
    const s=raw.trim().replace(/^actually\s+/iu,"");
    if (/^(?:(?:i|we) (?:know|understand|explained|discussed|learned)|我(?:們|们)?(?:知道|了解|討論|讨论|確認了|确认了|學會|学会)|這是我們|这是我们|取決於|取决于)/iu.test(s)) continue;
    // Speech recognition can omit the question mark in a direct subject
    // question ("Who approved ...?"), including after a Chinese lead-in.
    if(/^(?:[\p{Script=Han}\s]*\s)?(?:who|what)\s+(?:[a-z]+(?:ed|es)|owns|runs|led|took|made|went|won|gave|has)\b/iu.test(s))return "question";
    if (/^(?:(?:is|was|does|did|would|can|could|has|are|were)\s+(?:the|that|this|those|it|your|there)\b|(?:please\s+)?(?:give (?:us |me )?(?:a specific|an?) example|describe|compare|elaborate)\b)/iu.test(s))return "question";
    if (/(?:^|\b)(?:how|why|what|which|where|when|who)\s+(?:did|do|does|would|will|is|are|was|were|can|could|have|should|many|much|about|else)\b|\b(?:can|could|would|did|do|have|will|are)\s+you\b|^(?:why|how so|why not|what else)$|\b(?:walk me through|tell me about|give (?:me |us )?an example|please (?:explain|describe|compare)|describe (?:your|the)|explain (?:how|the))\b/iu.test(s)) return "question";
    if (/(?:怎麼|怎么|如何|為什麼|为什么|為何|多少|幾個|几次|什麼|什么|哪個|哪些|是否|能否|可否|有沒有|有没有|請(?:你|您)?(?:舉例|举例|說明|说明|描述|分享|比較|比较|介紹|介绍)|[嗎吗呢]$)/u.test(s)) return "question";
  }
  return /[?？]\s*$/u.test(text) && !/^(?:i |we |我知道|我們知道)/iu.test(phrase) ? "question" : "other";
}

// Both providers receive the same finalized interviewer turn. ASR fragments
// remain independent transcript records even when they form one question.
class InterviewQuestions {
  constructor(onQuestion, delay=450, contextWaitMs=900) {
    this.onQuestion=onQuestion; this.delay=delay;this.contextWaitMs=contextWaitMs;
    this.candidateClips=new Set();
    this.clips=new Set(); this.speaking=false;
  }
  schedule() {
    clearTimeout(this.timer);
    if(!this.pending)return;
    const newer=[...this.clips].filter(ms=>ms>this.pending.end);
    // The next recording can already be in ASR when a finished question
    // reaches us. A measured long gap is sufficient even if ASR is lagging.
    const separated=newer.length>0&&Math.min(...newer)-this.pending.end>=1100;
    if(separated||(!this.speaking&&!this.clips.size)){
      const elapsed=this.quietSince===undefined?0:performance.now()-this.quietSince;
      this.timer=setTimeout(()=>this.flush(),separated?0:Math.max(0,this.delay-elapsed));
    }
  }
  activity({role,active,ms}) {
    if(role==="candidate"){
      this.candidateActivity=active?ms:undefined;
      this.tryContext();return;
    }
    if(role!=="interviewer"&&role!=="unknown") return;
    this.speaking=active;
    if(active)this.speechStart=ms;
    this.quietSince=active?undefined:performance.now();
    this.schedule();
  }
  clip(event) {
    if(event.role==="candidate"){
      if(event.type==="clipPending")this.candidateClips.add(event.ms);
      else if(event.reason!=="audio_buffer"){
        this.candidateClips.delete(event.ms);
        if(event.type==="gap"||this.waiting)this.unavailableMs=event.ms;
      }
      this.tryContext();
      if(!event.shared)return;
    }
    if(event.type==="clipPending"){
      if(event.role==="candidate")return;
      this.clips.add(event.ms);
    }else if(event.type!=="gap"||event.reason!=="audio_buffer"){
      // A shared microphone's initially unknown clip can resolve to either role.
      if(event.role==="candidate"&&!event.shared)return;
      this.clips.delete(event.ms);
    }
    this.schedule();
  }
  segment(row) {
    if(row.role==="candidate"){
      this.candidateClips.delete(row.ms);
      if(this.candidateActivity<=(row.endMs??row.ms))this.candidateActivity=undefined;
      this.latestCandidateMs=Math.max(this.latestCandidateMs??-Infinity,row.ms);
      // A clip ending after the question cannot be passed as prior context.
      if(this.waiting && this.relevant(row.ms,this.waiting) && (row.endMs??row.ms)>this.waiting.end)
        this.unavailableMs=row.ms;
      this.tryContext();
    }
    if(row.role!=="candidate"||row.shared)this.clips.delete(row.ms);
    if((row.role!=="candidate"||row.shared)&&this.speechStart<=(row.endMs??row.ms))
      this.speaking=false;
    if(row.role!=="interviewer"){
      if(row.shared)this.schedule();
      return;
    }
    clearTimeout(this.timer);
    const change=Array.from(row.text.matchAll(correction)).at(-1)?.index??-1;
    // ASR may deliver multiple final transcripts in a burst. Use recorded
    // silence, rather than the wall-clock interval between these callbacks.
    const gap=this.pending?row.ms-this.pending.end:Infinity;
    const startsAnotherQuestion=gap>=700 && (change<0||gap>=1400) && this.pending &&
      intent(this.pending.text)==="question" && intent(row.text)==="question" &&
      !/^(?:and\b|also\b|specifically\b|換句話說|具体来说|具體來說|也就是|我的意思)/iu.test(row.text.trim());
    const recent=this.pending && gap<3000 && row.ms>=this.pending.ms && !startsAnotherQuestion;
    if(this.pending&&!recent)this.flush();
    const prior=recent?this.pending:change>=0&&this.last&&row.ms>=this.last.end&&row.ms-this.last.end<12000?this.last:null;
    const joined=change>=0?row.text.slice(change):prior?prior.text+" "+row.text:row.text;
    // Keep lineage for replay, but give the replacement its own audio range.
    const revised=change>=0&&prior;
    this.pending={text:joined.slice(-4000),ms:revised?row.ms:prior?.ms??row.ms,end:row.endMs??row.ms,turn:row.turn,
      ...(revised?{replacedFrom:prior.replacedFrom??prior.ms,replacedThrough:prior.end}:prior?.replacedThrough!==undefined?
        {replacedFrom:prior.replacedFrom,replacedThrough:prior.replacedThrough}:{}),
      mixedCorrection:change>=0?change>0:!!prior?.mixedCorrection,
      questionId:prior?.questionId??row.turn,revision:(prior?.revision??1)+(change>=0&&prior?1:0),
      sourceTurns:[...(prior?.sourceTurns??[]),row.turn]};
    this.schedule();
  }
  flush() {
    clearTimeout(this.timer);
    if(!this.pending)return;
    const kind=intent(this.pending.text);
    if(kind==="other"){this.pending=null;return;}
    if(kind!=="question")return;
    const q=this.pending;this.pending=null;
    if(this.waiting)this.finishContext(true);
    const previousEnd=this.last?.end;
    this.last=q;
    if(!refersToAnswer(q.text)){this.onQuestion(q);return;}
    q.contextCutoffMs=q.end;
    this.contextFloor=Math.max(q.ms-30000,(previousEnd??-Infinity)-750);
    this.waiting=q;
    this.tryContext();
    if(this.waiting)this.contextTimer=setTimeout(()=>this.finishContext(true),this.contextWaitMs);
  }
  relevant(ms,q){
    return Number.isFinite(ms)&&ms>=this.contextFloor&&ms<=q.ms;
  }
  tryContext(){
    const q=this.waiting;
    if(!q)return;
    if(this.relevant(this.candidateActivity,q)||[...this.candidateClips].some(ms=>this.relevant(ms,q)))return;
    this.finishContext(this.relevant(this.unavailableMs,q)&&this.unavailableMs>=(this.latestCandidateMs??-Infinity));
  }
  finishContext(missing){
    const q=this.waiting;
    if(!q)return;
    this.waiting=null;clearTimeout(this.contextTimer);
    if(missing)q.contextPending=true;
    this.onQuestion(q);
  }
  close(){clearTimeout(this.timer);clearTimeout(this.contextTimer);this.waiting=null;this.pending=null;this.clips.clear();this.candidateClips.clear();}
}
module.exports={InterviewQuestions,intent};
