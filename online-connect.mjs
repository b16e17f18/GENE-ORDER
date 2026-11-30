// Initial public connections may need to wake a sleeping free web service.
export const CONNECTION_TIMING=Object.freeze({localTimeoutMs:8000,publicTimeoutMs:120000,attemptTimeoutMs:20000,retryDelayMs:3000,responseTimeoutMs:8000});
export function openOnlineSocket(url,{reconnecting=false,signal,onStatus=()=>{},WebSocketClass=globalThis.WebSocket,clock={now:()=>Date.now(),setTimeout:(fn,ms)=>setTimeout(fn,ms),clearTimeout:id=>clearTimeout(id)},timing=CONNECTION_TIMING}={}){
  const endpoint=new URL(url),local=['localhost','127.0.0.1','[::1]','::1'].includes(endpoint.hostname);
  const waking=!local&&endpoint.protocol==='wss:'&&!reconnecting,budget=waking?timing.publicTimeoutMs:timing.localTimeoutMs;
  return new Promise((resolve,reject)=>{
    let active=null,attemptTimer=null,retryTimer=null,deadlineTimer=null,settled=false;
    const deadline=clock.now()+budget;
    const detach=ws=>{if(ws){ws.onopen=null;ws.onerror=null;ws.onclose=null;}};
    function finish(error,ws){
      if(settled)return;settled=true;
      for(const timer of [attemptTimer,retryTimer,deadlineTimer])clock.clearTimeout(timer);
      signal?.removeEventListener('abort',abort);detach(active);
      if(error){try{active?.close();}catch{}reject(error);}else resolve(ws);
      active=null;
    }
    function abort(){finish(Error('通信サーバーへの接続を取り消しました。'));}
    function failed(ws){
      if(settled||active!==ws)return;
      clock.clearTimeout(attemptTimer);detach(ws);active=null;try{ws?.close();}catch{}
      if(waking&&clock.now()<deadline){retryTimer=clock.setTimeout(attempt,Math.min(timing.retryDelayMs,deadline-clock.now()));}
      else finish(Error('通信サーバーに接続できません。接続先とサーバーの起動状態を確認してください。'));
    }
    function attempt(){
      if(settled)return;
      onStatus(waking?'通信サーバーへ接続中…無料プランの起動待ちで約1分かかる場合があります（最大2分）。':'接続中…');
      try{
        const ws=new WebSocketClass(url);active=ws;
        ws.onopen=()=>{if(!settled&&active===ws)finish(null,ws);};
        ws.onerror=()=>failed(ws);ws.onclose=()=>failed(ws);
        attemptTimer=clock.setTimeout(()=>failed(ws),Math.min(waking?timing.attemptTimeoutMs:budget,deadline-clock.now()));
      }catch{failed(active);}
    }
    if(signal?.aborted){abort();return;}
    signal?.addEventListener('abort',abort,{once:true});
    deadlineTimer=clock.setTimeout(()=>finish(Error(waking?'通信サーバーの起動待ちがタイムアウトしました。少し待って、もう一度お試しください。':'接続がタイムアウトしました。通信サーバーの起動状態を確認してください。')),budget);
    attempt();
  });
}
