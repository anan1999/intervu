"use strict";
const https=require("node:https"),dns=require("node:dns/promises"),net=require("node:net");
const blocked=new net.BlockList();
for(const [ip,prefix] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",3]])blocked.addSubnet(ip,prefix);
function publicAddress(ip){return net.isIP(ip)===4&&!blocked.check(ip);}
function parseUrl(value){
 let u;try{u=new URL(value);}catch{throw Error("請輸入完整的 https:// 網址 / Enter a complete HTTPS URL.");}
 if(u.protocol!=="https:"||u.username||u.password||(u.port&&u.port!=="443")||u.href.length>4096)throw Error("僅支援不含帳密的公開 HTTPS 網址 / Use a public HTTPS URL without credentials.");
 u.hash="";return u;
}
const fallback="網站要求登入、阻擋擷取或沒有可讀內容。請改貼頁面文字，或下載 PDF 後匯入。 / This page is unavailable; paste its text or import a PDF.";
function publicJobUrl(url){
 // Links copied from a user's job-search page may only identify the selected
 // posting through currentJobId. Request the corresponding public posting.
 const job=url.searchParams.get("currentJobId");
 if(/^(?:(?:www|[a-z]{2})\.)?linkedin\.com$/i.test(url.hostname)&&
    /^\/jobs\/(?:search|collections)(?:\/|$)/.test(url.pathname)&&/^\d{1,18}$/.test(job||"")){
   return new URL("https://www.linkedin.com/jobs/view/"+job+"/");
 }
 return url;
}
async function download(value,{lookup=dns.lookup,transport=https.request}={}){
 const deadline=Date.now()+20000;
 let url=publicJobUrl(parseUrl(value));
 for(let redirect=0;redirect<=4;redirect++){
  let timer;
  const addresses=await Promise.race([lookup(url.hostname,{all:true,family:4}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("網址解析逾時 / URL lookup timed out.")),Math.max(1,deadline-Date.now()));})]).finally(()=>clearTimeout(timer));
  if(!addresses.length||addresses.some(x=>!publicAddress(x.address)))throw Error("僅能匯入公開網站 / Only public websites can be imported.");
  const selected=addresses[0];
  const result=await new Promise((resolve,reject)=>{
   const req=transport(url,{headers:{"User-Agent":"Intervu/0.5 (public document import)",Accept:"text/html,text/plain,application/pdf","Accept-Encoding":"identity"},lookup:(_host,options,cb)=>cb(null,options.all?[selected]:selected.address,selected.family)},res=>{
    if([301,302,303,307,308].includes(res.statusCode)){res.resume();resolve({redirect:res.headers.location});return;}
    if(res.statusCode!==200){res.resume();reject(Error(fallback));return;}
    const type=(res.headers["content-type"]||"").split(";")[0].trim();
    if(!["text/html","application/xhtml+xml","text/plain","application/pdf"].includes(type)){res.resume();reject(Error("不支援此網頁格式，請下載文件後匯入 / Unsupported page format."));return;}
    const chunks=[];let size=0;
    res.on("data",b=>{size+=b.length;if(size>5_000_000)req.destroy(Error("網頁超過 5 MB / Page exceeds 5 MB."));else chunks.push(b);});
    res.on("error",reject);res.on("end",()=>resolve({body:Buffer.concat(chunks),type}));
   });
   const timeout=setTimeout(()=>req.destroy(Error("擷取逾時，請改貼文字 / Fetch timed out; paste the text instead.")),Math.max(1,deadline-Date.now()));
   req.on("error",reject);req.on("close",()=>clearTimeout(timeout));req.end();
  });
  if(result.redirect){url=parseUrl(new URL(result.redirect,url).href);continue;}
  if(!result.body)throw Error(fallback);
  return {...result,url:url.href};
 }
 throw Error("網頁重新導向過多 / Too many redirects.");
}
module.exports={download,parseUrl,publicAddress,fallback};
