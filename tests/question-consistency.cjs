const {test}=require('node:test'),assert=require('node:assert/strict');
const {intent,validate,translateQuestion}=require('../desktop/question-consistency.cjs');
test('Past, hypothetical, future and general questions keep their timeframe',()=>{
 assert.equal(intent('How did you handle duplicate IDs?'),'past');
 assert.throws(()=>validate('How did you handle duplicate IDs?','如果發現重複編號，你會怎麼處理？'));
 assert.equal(validate('How did you handle duplicate IDs?','你當時如何處理重複編號？').intent,'past');
 assert.equal(validate('What would you do if the counts differ?','如果筆數不同，你會怎麼做？').intent,'hypothetical');
 assert.throws(()=>validate('What would you do?','你當時做了什麼？'));
 assert.equal(validate('What will you check next?','你接下來會檢查什麼？').intent,'future');
 assert.equal(intent('What is idempotency?'),'general');
});
test('Invalid translation is retried once, then rejected without replacing the question',async()=>{
 let calls=0;
 const r=await translateQuestion(async()=>++calls===1?'如果有重複，你會如何處理？':'你當時如何處理重複資料？','How did you handle duplicates?');
 assert.equal(calls,2);assert.equal(r.intent,'past');
 calls=0;await assert.rejects(translateQuestion(async()=>{calls++;return '如果有重複，你會如何處理？';},'How did you handle duplicates?'));assert.equal(calls,2);
});
