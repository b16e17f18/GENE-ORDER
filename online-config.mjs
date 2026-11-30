// Public connection settings only. Never put credentials or resume tokens here.
export const ONLINE_CONFIG=Object.freeze({
  publicServerUrl:'wss://gene-order.onrender.com/ws', // Public Render endpoint; contains no credentials.
  localServer:Object.freeze({host:'127.0.0.1',port:8787,path:'/ws'}),
});
export function connectionTarget(location,manual='',config=ONLINE_CONFIG){
  const local=['127.0.0.1','localhost','[::1]','::1'].includes(location.hostname);
  const value=manual.trim()||(local?`${location.protocol==='https:'?'wss:':'ws:'}//${config.localServer.host}:${config.localServer.port}${config.localServer.path}`:config.publicServerUrl.trim());
  if(!value)return {url:'',message:'通信対戦用の公開サーバーは準備中です。公開設定が完了するまでお待ちください。'};
  try{const url=new URL(value);if(!['ws:','wss:'].includes(url.protocol)||url.pathname!==config.localServer.path||url.username||url.password||url.search||url.hash)throw Error();
    if(location.protocol==='https:'&&url.protocol!=='wss:')return {url:'',message:'HTTPS環境ではWSSの通信サーバー設定が必要です。運営側の設定を確認してください。'};
    return {url:url.href,message:local?'ローカル通信サーバーへ接続します。':'設定済みの通信サーバーへ接続します。'};
  }catch{return {url:'',message:'通信サーバーの接続設定が正しくありません。運営側の設定を確認してください。'};}
}
