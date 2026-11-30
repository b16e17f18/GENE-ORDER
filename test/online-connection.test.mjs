import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {ONLINE_CONFIG,connectionTarget} from '../online-config.mjs';
import {createRoomServer,makeCode} from '../server/room-server.mjs';
const {WebSocket}=createRequire(new URL('../server/package.json',import.meta.url))('ws');
const origin='http://127.0.0.1:8000';
async function fixture(t,options={}){
 const app=createRoomServer({allowedOrigins:[origin],...options});await app.listen(0);const clients=[];
 t.after(async()=>{for(const c of clients)c.ws.terminate();await app.close();});
 async function client(){const ws=new WebSocket('ws://127.0.0.1:'+app.address().port+'/ws',{origin}),messages=[],waiters=[];let seq=0;const c={ws,send(type,extra={}){ws.send(JSON.stringify({type,requestId:'r'+(++seq),...extra}));},next(type){const i=messages.findIndex(p=>p.type===type);if(i>=0)return Promise.resolve(messages.splice(i,1)[0]);return new Promise((done,reject)=>{const timer=setTimeout(()=>reject(Error('Protocol timeout')),1500);waiters.push({type,done:p=>{clearTimeout(timer);done(p);}});});}};ws.on('error',()=>{});ws.on('message',b=>{const p=JSON.parse(b);const i=waiters.findIndex(w=>w.type===p.type);if(i<0)messages.push(p);else waiters.splice(i,1)[0].done(p);});clients.push(c);await once(ws,'open');await c.next('connected');return c;}
 return {app,client};
}
for(const hostname of ['localhost','127.0.0.1','[::1]'])test('automatic local endpoint: '+hostname,()=>{
 assert.equal(connectionTarget({hostname,protocol:'http:'}).url,'ws://127.0.0.1:'+ONLINE_CONFIG.localServer.port+'/ws');
});
test('HTTPS always requires WSS, including local automatic configuration',()=>{
 assert.match(connectionTarget({hostname:'localhost',protocol:'https:'}).url,/^wss:/);
 assert.equal(connectionTarget({hostname:'example.test',protocol:'https:'},'ws://127.0.0.1:8787/ws').url,'');
});
test('public deployment without a decided URL gives guidance and never invents an endpoint',()=>{
 const result=connectionTarget({hostname:'b16e17f18.github.io',protocol:'https:'},'',{...ONLINE_CONFIG,publicServerUrl:''});assert.equal(result.url,'');assert.match(result.message,/公開サーバーは準備中/);assert.equal(ONLINE_CONFIG.publicServerUrl,'wss://gene-order.onrender.com/ws');
});
test('a configured public WSS endpoint is selected automatically',()=>{
 const config={...ONLINE_CONFIG,publicServerUrl:'wss://fixture.example.test/ws'};assert.equal(connectionTarget({hostname:'example.test',protocol:'https:'},'',config).url,config.publicServerUrl);
});
test('developer override accepts actual ports and rejects unsafe or malformed endpoints',()=>{
 const location={hostname:'localhost',protocol:'http:'};assert.equal(connectionTarget(location,'ws://127.0.0.1:9999/ws').url,'ws://127.0.0.1:9999/ws');for(const url of ['https://example.test/ws','ws://user:secret@example.test/ws','ws://example.test/wrong','ws://example.test/ws?token=secret','ws://example.test/ws#secret','invalid'])assert.equal(connectionTarget(location,url).url,'');
});
test('room code is four unambiguous uppercase letters/digits from cryptographic bytes',()=>{
 for(let i=0;i<128;i++)assert.match(makeCode(),/^[A-HJ-NP-Z2-9]{4}$/);
 assert.equal(makeCode(n=>{assert.equal(n,4);return Buffer.from([0,31,32,255]);}),'A9A9');
});
test('active-room collisions are retried and a deleted room code is reusable',async t=>{
 const values=[0,0,1,0];const f=await fixture(t,{codeRandomBytes:n=>Buffer.alloc(n,values.shift()??2)}),a=await f.client(),b=await f.client(),c=await f.client();a.send('create');const first=await a.next('room');assert.equal(first.code,'AAAA');b.send('create');assert.equal((await b.next('room')).code,'BBBB');a.send('leave');await a.next('left');c.send('create');assert.equal((await c.next('room')).code,first.code);assert.equal(f.app.inspect().rooms,2);
});
test('a pathological repeated collision fails safely without a loop or corrupting the room',async t=>{
 const f=await fixture(t,{codeRandomBytes:n=>Buffer.alloc(n)}),a=await f.client(),b=await f.client();a.send('create');await a.next('room');b.send('create');assert.equal((await b.next('error')).code,'SERVER_FULL');assert.equal(f.app.inspect().rooms,1);
});
test('lowercase pasted code joins; resume token remains 256 bits',async t=>{
 const f=await fixture(t,{codeRandomBytes:()=>Buffer.from([0,1,2,3])}),a=await f.client(),b=await f.client();a.send('create');const created=await a.next('room'),credential=await a.next('resume_token');assert.equal(created.code,'ABCD');assert.match(credential.token,/^[A-Za-z0-9_-]{43}$/);b.send('join',{code:'  abcd  '});assert.equal((await b.next('room')).roomId,created.roomId);
});
test('invalid length, ambiguous characters and internal separators are rejected',async t=>{
 const f=await fixture(t,{limits:{joinFailures:20,authFailures:20}}),c=await f.client();for(const code of ['','ABC','ABCDE','A0CD','AOCD','A1CD','AICD','AB-CD','AB CD']){c.send('join',{code});assert.equal((await c.next('error')).code,'INVALID_CODE');}
});
test('four-character guessing has a stricter five-failure per-minute limit',async t=>{
 const f=await fixture(t);for(let i=0;i<6;i++){const c=await f.client();c.send('join',{code:'AAAA'});assert.equal((await c.next('error')).code,i<5?'ROOM_NOT_FOUND':'RATE_LIMIT');}
});

test('GitHub Pages automatically uses the actual Render WSS endpoint',()=>{assert.equal(connectionTarget({hostname:'b16e17f18.github.io',protocol:'https:'}).url,'wss://gene-order.onrender.com/ws');});
