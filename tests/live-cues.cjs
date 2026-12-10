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
