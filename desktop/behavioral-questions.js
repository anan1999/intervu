"use strict";
const behavioralQuestions = [
  {id:"conflict", zh:"意見衝突", en:"Disagreement", question:"Tell me about a decision you disagreed with. How did you raise your concern?", translation:"請談一次你不認同的決定。你當時怎麼提出疑慮？"},
  {id:"mistake", zh:"承擔錯誤", en:"Owning a mistake", question:"Tell me about a mistake you made that affected someone else's work. What did you do when you noticed it?", translation:"請談一次你的失誤影響到別人工作的經驗。發現時，你做了什麼？"},
  {id:"priorities", zh:"取捨與排序", en:"Prioritization", question:"Tell me about a time two commitments competed for your time. How did you decide which one could wait?", translation:"請談一次你無法同時兼顧兩項承諾的經驗。你當時怎麼判斷哪一件可以等？"},
  {id:"ambiguity", zh:"需求不明", en:"Ambiguity", question:"Describe a project where people meant different things by success. How did you find out what mattered?", translation:"請談一個大家對成功定義不同的專案。你當時怎麼釐清什麼才重要？"},
  {id:"influence", zh:"跨部門影響力", en:"Influence without authority", question:"Tell me about a change that needed another team's support. What did you do to earn it?", translation:"請談一次你需要另一個團隊支持的改變。你當時如何爭取對方支持？"},
  {id:"feedback", zh:"接受回饋", en:"Receiving feedback", question:"What feedback was difficult for you to hear, and what did you change afterward?", translation:"哪一次回饋讓你很難接受？後來你具體做了什麼改變？"},
  {id:"deadline", zh:"交期風險", en:"Deadline risk", question:"Describe a time a deadline was at risk. What did you tell the people depending on your work?", translation:"請談一次可能趕不上交期的經驗。你當時怎麼向等你交付的人說明？"},
  {id:"initiative", zh:"主動補位", en:"Initiative", question:"Tell me about a problem nobody had taken responsibility for. What part did you choose to handle?", translation:"請談一次還沒有人負責的問題。你當時主動接下了哪一部分？"},
  {id:"adaptation", zh:"改變做法", en:"Changing course", question:"Tell me about new evidence that changed your mind. What did you do differently once you saw it?", translation:"請談一次新證據讓你改變看法的經驗。看到它以後，你調整了什麼做法？"},
  {id:"handoff", zh:"交接與合作", en:"Handoffs", question:"Describe a handoff that did not go as you expected. What did you learn from the person receiving the work?", translation:"請談一次不如預期的交接。你從接手的人那裡了解到什麼？"}
];
if(typeof module!=="undefined")module.exports=behavioralQuestions;
