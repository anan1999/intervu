"use strict";
// Local lexical matching; the displayed sentence is copied from the user's own document.
const interviewTopics=[
 /latenc|timing|timestamps?|延遲|延迟|耗時|耗时|時間戳|时间戳/i,
 /measur|benchmark|量測|量测|測量|测量/i,
 /receipts?|收據|收据/i,/invoices?|發票|发票/i,/duplicates?|重複|重复|查重/i,
 /missing|dropped|遺失|遗失|丟失|丢失|缺少/i,/identifiers?|numbers?|編號|编号/i,
 /compar|比對|比对|比較|比较/i,/files?|檔案|文件|档案/i,
 /videos?|clips?|影片|視頻|视频/i,/camera|相機|攝影機|影像/i,
 /deploy|rollout|部署|上線/i,/quality|accuracy|品質|精度|準確/i,
 /memor(y|ies)|記憶體|内存/i,/pipelines?|管線|流程/i,
 /how many|how much|多少|幾筆|几笔|幾個|几个|median|中位數/i
];
function resumeCue(question,resume){
 if(!question||!resume)return "";
 const terms=new Set(question.toLowerCase().match(/[a-z]{3,}|[\u3400-\u9fff]{2}/g)||[]);
 const stop=new Set("the did how you your what which was were does can with for and why every from before after that this have use could would".split(" "));
 const topics=interviewTopics.filter(p=>p.test(question));let best="",high=0;
 for(const {segment} of new Intl.Segmenter("zh",{granularity:"sentence"}).segment(resume)){
  const s=segment.trim(),lower=s.toLowerCase();if(!s||s.length>550)continue;
  let score=topics.filter(p=>p.test(s)).length*2;
  for(const term of terms)if(!stop.has(term)&&lower.includes(term))score++;
  if(/多少|how many|how much|median|中位/i.test(question)&&score>0&&/\d/.test(s))score+=3;
  if(score>high&&score>=2){best=s;high=score;}
 }
 return best;
}
function priorTurns(them){
 const turns=state.rows.filter(t=>t.id!==them?.id&&t.role==="interviewer").slice(-8).reverse();
 if(!turns.length)return "";
 return pane(bi("先前的問題與回答","Earlier questions and answers"),turns.map(t=>'<article class="history-line"><small>'+clock(t.ms)+'</small><p>'+esc(t.text)+'</p><p class="prior-translation">'+esc(t.translation)+'</p><p class="prior-answer">'+esc(t.answer)+'</p></article>').join(""));
}
function liveCue(them){
 const partial=state.partial;
 const text=partial?.text||them?.text||"";
 const currentMs=partial?.ms??them?.ms??0;
 const previous=state.rows.findLast(t=>t.role==="candidate"&&t.ms<currentMs);
 if(state.cueKey!==text||state.cueResume!==state.resume||state.cuePrevious!==previous?.id){
  state.cueKey=text;state.cueResume=state.resume;state.cuePrevious=previous?.id;
  state.cue=resumeCue(text,state.resume);state.contextCue=false;
  if(!state.cue&&previous&&/如果|那麼|接下來|不一致|為什麼|what if|what next|why|in that case|how so/i.test(text)){
   state.cue=resumeCue(previous.text,state.resume);state.contextCue=!!state.cue;
  }
 }
 return (partial?'<p class="labels">'+bi("即時字幕・辨識中","Live caption · provisional")+'</p><p id="live-caption">'+esc(partial.text)+'</p>':'')+
 (state.cue?'<p class="labels">'+(state.contextCue?bi("上一輪作答的履歷依據","Résumé excerpt for your preceding answer"):bi("相關履歷原文","Related résumé excerpt"))+'</p><blockquote id="live-cue">'+esc(state.cue)+'</blockquote>':'');
}
