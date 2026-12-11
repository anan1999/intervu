"use strict";

function authorizeText(config) {
  if(config.grantOnly===false)return;
  if(config.provider==="codex")return;
  if(config.provider==="local"){
    let url;
    try {url=new URL(config.url);} catch {}
    if(url?.protocol==="http:"&&!url.username&&!url.password&&
        (url.hostname==="localhost"||url.hostname==="[::1]"||/^127(?:\.\d{1,3}){3}$/.test(url.hostname)))return;
  }
  throw Error("無法驗證 API 贈額硬上限。請選 Codex 訂閱或本機模型。 / Grant-only mode requires Codex sign-in or a local model.");
}
function authorizeRealtime(config){
  if(config.grantOnly!==false)
    throw Error("贈額保護已阻擋 Realtime API。 / Realtime is blocked while grant-only protection is on.");
}
module.exports={authorizeText,authorizeRealtime};
