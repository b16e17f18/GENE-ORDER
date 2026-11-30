import test from 'node:test';
import assert from 'node:assert/strict';
import {openOnlineSocket,CONNECTION_TIMING} from '../online-connect.mjs';
function fixture(){
 let now=0,next=0;const timers=new Map(),sockets=[],statuses=[];
 const clock={now:()=>now,setTimeout(fn,ms){timers.set(++next,{fn,at:now+ms});return next;},clearTimeout(id){timers.delete(id);}};
 class Socket{constructor(url){this.url=url;this.closed=false;sockets.push(this);}close(){this.closed=true;}}
 function tick(ms){const end=now+ms;for(;;){const due=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;now=due[1].at;timers.delete(due[0]);due[1].fn();}now=end;}
 const open=(url='wss://fixture.example/ws',options={})=>openOnlineSocket(url,{clock,WebSocketClass:Socket,onStatus:s=>statuses.push(s),...options});
 return {open,sockets,statuses,tick,timers};
}
test('public cold startup can remain pending past 8 seconds and succeeds within 2 minutes',async()=>{
 const f=fixture(),promise=f.open();f.tick(12000);assert.equal(f.sockets.length,1);assert.equal(f.sockets[0].closed,false);assert.match(f.statuses[0],/無料プラン.*最大2分/);f.sockets[0].onopen();assert.equal(await promise,f.sockets[0]);assert.equal(f.timers.size,0);f.tick(180000);assert.equal(f.sockets[0].closed,false);
});
test('transient opening failures retry without overlapping sockets or resolving twice',async()=>{
 const f=fixture(),p=f.open(),first=f.sockets[0],oldOpen=first.onopen;first.onerror();assert.equal(first.closed,true);f.tick(CONNECTION_TIMING.retryDelayMs);assert.equal(f.sockets.length,2);oldOpen();assert.equal(f.timers.size>0,true);f.sockets[1].onopen();assert.equal(await p,f.sockets[1]);assert.equal(f.timers.size,0);
});
test('a stuck public handshake is closed and retried before the overall deadline',async()=>{
 const f=fixture(),p=f.open();f.tick(CONNECTION_TIMING.attemptTimeoutMs);assert.equal(f.sockets[0].closed,true);f.tick(CONNECTION_TIMING.retryDelayMs);f.sockets[1].onopen();await p;assert.equal(f.timers.size,0);
});
test('public startup ends at the deadline without leaving sockets or timers behind',async()=>{
 const f=fixture(),p=assert.rejects(f.open(),/起動待ちがタイムアウト/);f.tick(CONNECTION_TIMING.publicTimeoutMs);await p;assert.equal(f.timers.size,0);assert.ok(f.sockets.every(s=>s.closed));const count=f.sockets.length;f.tick(60000);assert.equal(f.sockets.length,count);
});
for(const [label,url,options]of [['local','ws://127.0.0.1:8787/ws',{}],['reconnect','wss://fixture.example/ws',{reconnecting:true}]])test(label+' keeps the original 8-second budget and does not perform initial-start retries',async()=>{
 const f=fixture(),p=assert.rejects(f.open(url,options),/タイムアウト/);f.tick(8000);await p;assert.equal(f.sockets.length,1);assert.equal(f.sockets[0].closed,true);assert.equal(f.timers.size,0);
});
test('local connection failure rejects immediately and cleanup does not alter unrelated sockets',async()=>{
 const f=fixture(),p=assert.rejects(f.open('ws://localhost:8787/ws'),/接続できません/);f.sockets[0].onerror();await p;assert.equal(f.timers.size,0);
});
test('navigation or reconnect expiry can abort a pending socket and cancel retries',async()=>{
 const f=fixture(),controller=new AbortController(),p=assert.rejects(f.open(undefined,{signal:controller.signal}),/取り消しました/);f.sockets[0].onerror();controller.abort();await p;f.tick(180000);assert.equal(f.sockets.length,1);assert.equal(f.timers.size,0);
});
test('already aborted connections never create a socket',async()=>{
 const f=fixture(),controller=new AbortController();controller.abort();await assert.rejects(f.open(undefined,{signal:controller.signal}),/取り消しました/);assert.equal(f.sockets.length,0);assert.equal(f.timers.size,0);
});
