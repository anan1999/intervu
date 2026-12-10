const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

test("A generic follow-up can show its preceding answer's résumé evidence",()=>{
  const state={resume:"I compared invoice numbers in both files. I validated the import.",rows:[]};
  const view=vm.createContext({state,bi:(_zh,en)=>en,esc:v=>v});
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../desktop/live-cues.js"),"utf8"),view);
  assert.equal(view.resumeCue("A completely unrelated subject",state.resume),"");
  state.rows.push({id:2,role:"candidate",text:"I compared invoice numbers in both files.",ms:500});
  const html=view.liveCue({ms:1000,text:"如果發現資料不一致，你會先檢查什麼？"});
  assert.ok(html.includes("Résumé excerpt for your preceding answer"));
  assert.ok(html.includes("I compared invoice numbers in both files."));
  assert.ok(!view.liveCue({ms:1000,text:"Tell me about gardening."}).includes("live-cue"));
});

test("Closed questions and prepared lines keep their scope and exact source",()=>{
 const state={resume:"我用客戶編號比對發票。 I prototyped a folding hinge.",job:"Designer"};
 const view=vm.createContext({state,bi:(_zh,en)=>en,esc:v=>v});
 vm.runInContext(fs.readFileSync(path.join(__dirname,"../desktop/live-cues.js"),"utf8"),view);
 assert.equal(view.quickAnswer("你用哪個欄位比對發票？",state.resume),"我用客戶編號比對發票。");
 assert.equal(view.quickAnswer("你不用哪個欄位比對發票？",state.resume),"");
 assert.equal(view.quickAnswer("What was the P90 latency?","The P99 latency was 12 ms."),"");
 assert.equal(view.quickAnswer("Which field did you use to match invoices on Android?","I matched invoice numbers in both files."),"");
 const q="What did you prototype?", line="I prototyped a folding hinge.";
 view.addQuickCard(q,line);
 assert.equal(view.quickAnswer(q.toUpperCase(),state.resume),line);
 assert.equal(view.quickAnswer("What did you prototype last year?",state.resume),"");
 assert.throws(()=>view.addQuickCard(q,"I prototyped 3 folding hinges."));
 state.partial={type:"partial",text:q,quickAnswer:line};
 assert.equal(view.quickPanel(null),"");
 state.partial.type="captionEnd";
 assert.ok(view.quickPanel(null).includes(line));
 state.job="Different role";
 assert.equal(view.quickAnswer(q,state.resume),"");
});
