"use strict";

// A trailing decimal point can still belong to the next token (e.g. "4." + "25 ms").
// Check measured claims as entire sentences, including their units and subject.
function sentences(text, final) {
  const result=[];
  let start=0;
  for(let i=0;i<text.length;i++){
    const mark=text[i];
    if(!".!?。！？".includes(mark))continue;
    if(mark==="." && ((/\d/.test(text[i-1]||"") && (/\d/.test(text[i+1]||"") || (!final&&i+1===text.length))) ||
        (/[A-Za-z]/.test(text[i-1]||"") && /[A-Za-z]/.test(text[i+1]||""))))continue;
    let end=i+1;
    while(end<text.length&&/["'”’）)」』]/u.test(text[end]))end++;
    const line=text.slice(start,end).trim();
    if(line)result.push(line);
    start=end;i=end-1;
  }
  const tail=text.slice(start).trim();
  if(final && tail)result.push(tail);
  return result;
}

const canonical=text=>text.normalize("NFKC").toLowerCase().replace(/[.!?。！？]+$/u,"").replace(/\s+/gu," ").trim();
const factual=/\d|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|double[ds]?|triple[ds]?|twice|half|percent|halved)\b|[零〇一二兩两三四五六七八九十百千萬万億亿]+\s*(?:個|个|倍|年|月|週|周|天|次|毫秒|秒|筆|笔|台|人|%|％)|百分之|千分之/iu;
const cause=/\b(?:caus(?:e|es|ed)|leads? to|led to|result(?:s|ed)? (?:in|from)|due to|because|thanks to|attribut\w* to|prov(?:e|es|ed)|improv(?:e|es|ed)|reduc(?:e|es|ed)|increas(?:e|es|ed)|sav(?:e|es|ed)|boost(?:s|ed)?|cut(?:s)?|drov(?:e)|therefore|consequently|enabled)\b|導致|导致|造成|歸因|归因|因為|因为|因此|證明|证明|提升|降低|節省|节省|使得/iu;
const attribution=/\b(?:i|we|my team)\s+(?:(?:personally|also|solely|successfully)\s+)*(?:led|owned|managed|built|designed|created|launched|invented|developed|implemented|deployed|won|verified|validated|measured|tested|used|compared|checked)|(?:我|我們|我们)(?:獨自|独自|曾經|曾经|曾|有|親自|亲自)?(?:領導|领导|負責|负责|設計|设计|開發|开发|管理|打造|實作|实现|部署|量測|量测|測試|测试|比對|比对)/iu;
const ownership=/\b(?:personally|single[- ]handedly|sole owner|responsible for|in charge of|approved|signed off|architected|spearheaded|was (?:the |a )?(?:lead|owner|manager|architect)|have (?:led|built|owned|developed|managed)|(?:my|our) (?:change|work|design|optimization|fix)\w* (?:made|got)|made (?:it|the system) (?:faster|better|smaller))\b|經手|主導|主导|獨立完成|独立完成|核准|簽核|签核|帶領|带领/iu;
// Allow only whole, standalone evidence disclaimers. A negation in an unrelated
// clause must never excuse a later causal assertion.
const limitation=/^(?:(?:no[,，]?\s*)?(?:(?:the |these |those )?(?:measured |observed )?(?:difference|measurements?|results?|data|timings?)(?: alone)? (?:does not|do not|cannot|can't|could not|cannot by itself) (?:establish|prove|demonstrate|show|identify) (?:a |the )?(?:cause|causation|causality|causal (?:link|relationship))|i (?:cannot|can't|could not) (?:establish|infer|confirm|determine|claim) (?:a |the )?(?:cause|causation|causality)(?: from (?:these |the )?(?:measurements|results|data)(?: alone)?)?)|(?:這些|這個|單憑|僅憑|仅凭)?(?:量測|量测|測量|測得的|觀察到的|测量|測試|差異|数据|數據|結果)+(?:結果|數據|差異)?(?:本身|單獨)?(?:不足以|無法|不能|不能據此)(?:證明|确认|確認|推論|判定|證實)(?:因果關係|因果关系|原因))$/iu;
const metricAliases={延遲:"latency",延迟:"latency",中位延遲:"median latency",中位延迟:"median latency",
  推論延遲:"inference latency",推理延迟:"inference latency",平均推論延遲:"mean inference latency",平均推理延迟:"mean inference latency",
  推論延遲中位數:"median inference latency",推理延迟中位数:"median inference latency",請求延遲:"request latency",請求延遲中位數:"median request latency",
  "p95 延遲":"p95 latency",準確率:"accuracy",准确率:"accuracy",記憶體用量:"memory usage",内存用量:"memory usage",
  峰值記憶體用量:"peak memory usage",峰值内存用量:"peak memory usage",吞吐量:"throughput"};
const metricNames=[...new Set([...Object.keys(metricAliases),...Object.values(metricAliases)])].join("|");
const quantity=String.raw`(\d+(?:\.\d+)?)\s*(milliseconds?|毫秒|seconds?|秒|ms|s|%|mib|gib|mb|gb|fps)`;
const numericFact=new RegExp("^("+metricNames+")"+String.raw`\s*(?:(?:為|为|是|:|was|is)\s*`+quantity+
  String.raw`|(?:從|从|由|went from)\s*`+quantity+String.raw`\s*(?:到|至|降至|升至|變為|变为|to)\s*`+quantity+")$","u");
function simpleFact(text){
  // Only a single, fully parsed fact can cross languages without a verbatim
  // quote. A baseline label, qualifier or second metric changes its meaning.
  const m=numericFact.exec(text);
  if(!m)return null;
  const metric=metricAliases[m[1]]||m[1],units={毫秒:"ms",millisecond:"ms",milliseconds:"ms",秒:"s",second:"s",seconds:"s"};
  const measure=(value,unit)=>value+" "+(units[unit]||unit);
  return m[2]?[metric,measure(m[2],m[3])].join("|"):[metric,measure(m[4],m[5]),measure(m[6],m[7])].join("|");
}
function evidenceLines(resume){
  const lines=resume.split(/\r?\n\s*\r?\n|\r?\n(?=\s*(?:[-•]|\d+[)]))/u)
    .flatMap(block=>sentences(block,true));
  let cursor=0;
  return lines.map(quote=>{
    const normalized=canonical(quote.replace(/^\s*[-•]\s*/u,""));
    const start=resume.indexOf(quote,cursor);if(start>=0)cursor=start+quote.length;
    return {quote,start,normalized,fact:simpleFact(normalized)};
  }).filter(line=>line.start>=0);
}

function inLanguage(line,lang,source){
  if(lang==="en")return !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hangul}]/u.test(line) &&
    (/\b(?:i|we|my|our|yes|no|the|this|these|those|a|an|it|is|was|were|would|should|can|could|to|in|for|from|with|by|of|on|and|at|let|please)\b/iu.test(line) ||
      (source&&/^[A-Za-z][A-Za-z0-9 +.#-]{0,30}[.!?]?$/u.test(line)));
  const han=(line.match(/\p{Script=Han}/gu)||[]).length;
  const words=(line.match(/[A-Za-z]+/gu)||[]).length;
  return han>0&&han>=words;
}

const metrics=[/latency|delay|延遲|延迟/iu,/accuracy|準確|准确/iu,/memory|記憶體|内存/iu,/throughput|吞吐/iu];
function checkedSpoken(spoken,lang,evidence,final,question=""){
  const accepted=[],sources=[];
  for(const line of sentences(spoken,final)){
    const normalized=canonical(line);
    const fact=simpleFact(normalized);
    const source=evidence.find(row=>row.normalized===normalized || (fact && row.fact===fact));
    if(!inLanguage(line,lang,source))return {text:accepted.join(" "),sources,error:"language"};
    const quantified=factual.test(normalized)||/[零〇一二兩两三四五六七八九十半\d]成(?:[零〇一二三四五六七八九半\d]|以上|以下)?/u.test(normalized);
    if(quantified && metrics.some(rule=>rule.test(question)) && metrics.some(rule=>rule.test(line)) &&
        !metrics.some(rule=>rule.test(line)&&rule.test(question)))return {text:accepted.join(" "),sources,error:"evidence"};
    if((quantified||cause.test(normalized)||attribution.test(normalized)||ownership.test(normalized)) && !limitation.test(normalized)){
      // Require a complete source sentence, including its direction, actor,
      // metric, test conditions, precision and units. Token overlap is unsafe.
      if(!source)return {text:accepted.join(" "),sources,error:"evidence"};
    }
    if(source&&!sources.some(s=>s.start===source.start))
      sources.push({start:source.start,length:source.quote.length,quote:source.quote});
    accepted.push(line);
  }
  return {text:accepted.join(" "),sources,error:""};
}
function directionZh(question){
  if(/caus|attribut|because|因果|原因|導致|造成/iu.test(question))return "說明量到的差異，以及是否有證據支持因果。";
  if(/how many|how much|latency|metric|多少|數字|延遲|指标|指標/iu.test(question))return "先核對數值、單位與量測條件。";
  if(/would|suppose|假設|如果/iu.test(question))return "先說你的選擇，再說你會如何驗證。";
  return "先直接回答當前問題，再補一項履歷支持的細節。";
}
module.exports={checkedSpoken,evidenceLines,directionZh};
