const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events'),{Readable}=require('node:stream');
const {download,parseUrl,publicAddress}=require('../desktop/url-import.cjs');
function fixture(pages){
 const seen=[];
 return {seen,lookup:async host=>[{address:host==='private.test'?'127.0.0.1':'93.184.215.14',family:4}],transport:(url,options,callback)=>{
  seen.push(url.href);assert.equal(options.headers.Authorization,undefined);assert.equal(options.headers.Cookie,undefined);
  const req=new EventEmitter();req.end=()=>queueMicrotask(()=>{
   const page=pages.shift();const res=Readable.from([Buffer.from(page.body||'')]);
   res.statusCode=page.status||200;res.headers=page.headers||{'content-type':'text/html'};
   res.on('end',()=>req.emit('close'));callback(res);
  });req.destroy=e=>{req.emit('error',e);req.emit('close');};return req;
 }};
}
test('URL import rejects local addresses, alternate schemes, credentials and ports',()=>{
 for(const v of ['file:///C:/x','http://example.com','https://user:pass@example.com','https://example.com:8080','garbage'])assert.throws(()=>parseUrl(v));
 for(const ip of ['127.0.0.1','10.1.2.3','169.254.169.254','192.168.0.1','172.16.0.1','100.64.0.1','::1','::ffff:127.0.0.1'])assert.equal(publicAddress(ip),false);
 assert.equal(publicAddress('93.184.215.14'),true);
});
test('Public redirects are followed and every destination is checked',async()=>{
 const f=fixture([{status:302,headers:{location:'/profile'}},{body:'public profile'}]);
 const r=await download('https://example.test/start',f);assert.equal(r.url,'https://example.test/profile');assert.equal(r.body.toString(),'public profile');
 const blocked=fixture([{status:302,headers:{location:'https://private.test/secret'}}]);
 await assert.rejects(download('https://example.test',blocked),/public websites/);assert.equal(blocked.seen.length,1);
});
test('LinkedIn search and collection links import the selected public job',async()=>{
 for(const url of ['https://www.linkedin.com/jobs/search/?currentJobId=7214&trackingId=abc','https://tw.linkedin.com/jobs/collections/recommended/?currentJobId=7214']){
   const f=fixture([{body:'Job description'}]);await download(url,f);
   assert.deepEqual(f.seen,['https://www.linkedin.com/jobs/view/7214/']);
 }
 const f=fixture([{body:'Public profile'}]);
 await download('https://www.linkedin.com/in/person/?currentJobId=7214',f);
 assert.equal(f.seen[0],'https://www.linkedin.com/in/person/?currentJobId=7214');
 const denied=fixture([{status:403}]);
 await assert.rejects(download('https://www.linkedin.com/jobs/collections/x/?currentJobId=7214',denied),/paste its text/);
 assert.equal(denied.seen.length,1);
});
test('Access walls, oversized pages, formats and redirect loops fail without importing',async()=>{
 await assert.rejects(download('https://example.test',fixture([{status:403}])),/paste its text/);
 await assert.rejects(download('https://example.test',fixture([{body:'x'.repeat(5000001)}])),/5 MB/);
 await assert.rejects(download('https://example.test',fixture([{headers:{'content-type':'application/octet-stream'}}])),/Unsupported/);
 await assert.rejects(download('https://example.test',fixture(Array.from({length:5},()=>({status:302,headers:{location:'/again'}})))),/Too many/);
});
