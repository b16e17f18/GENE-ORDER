import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {createRoomServer,DEFAULT_LIMITS} from '../server/room-server.mjs';
import {loadBattleAdapter} from '../server/battle-adapter.mjs';
const {WebSocket}=createRequire(new URL('../server/package.json',import.meta.url))('ws');
const adapter=loadBattleAdapter(),origin='http://127.0.0.1:8000';
class Clock{
 time=100000;seq=0;tasks=new Map();
 now=()=>this.time;
 setTimeout=(fn,ms)=>{const id=++this.seq;this.tasks.set(id,{fn,at:this.time+ms});return id;};
 clearTimeout=id=>this.tasks.delete(id);
 setInterval=(fn,ms)=>{const id=++this.seq;this.tasks.set(id,{fn,at:this.time+ms,interval:ms});return id;};
 clearInterval=this.clearTimeout;
 advance(ms,run=true){const end=this.time+ms;if(run){while(true){const next=[...this.tasks].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;const [id,v]=next;this.time=v.at;this.tasks.delete(id);if(v.interval)this.tasks.set(id,{...v,at:this.time+v.interval});v.fn();}}this.time=end;}
}
async function fixture(t,options={}){
 const clock=options.clock||new Clock();let session,closed=false;
 const app=createRoomServer({allowedOrigins:[origin],clock,heartbeatMs:1000000,...options,battleAdapter:{...adapter,createBattle(o){session=adapter.createBattle({...o,seed:44004});options.patch?.(session);return session;}}});await app.listen(0);
 const url='ws://127.0.0.1:'+app.address().port+'/ws',clients=[];
 const close=async()=>{if(closed)return;closed=true;for(const c of clients)c.ws.terminate();await app.close();};t.after(close);
 async function client(extra={}){
  const ws=new WebSocket(url,{origin,...extra}),messages=[],waiters=[];let seq=0;
  const c={ws,messages,raw:input=>ws.send(JSON.stringify(input)),send:(type,extra={})=>ws.send(JSON.stringify({type,requestId:'r'+(++seq),...extra})),next(predicate){const i=messages.findIndex(predicate);if(i>=0)return Promise.resolve(messages.splice(i,1)[0]);return new Promise((done,reject)=>{const timer=setTimeout(()=>reject(Error('Protocol response timeout')),2000);waiters.push({predicate,done:p=>{clearTimeout(timer);done(p);}});});}};
  ws.on('error',()=>{});ws.on('message',b=>{const p=JSON.parse(b);if(p.type==='resume_token'){c.credential=p;return;}const i=waiters.findIndex(w=>w.predicate(p));if(i<0)messages.push(p);else waiters.splice(i,1)[0].done(p);});clients.push(c);await once(ws,'open');await c.next(p=>p.type==='connected');return c;
 }
 async function pair(){const a=await client(),b=await client();a.send('create');const room=await a.next(p=>p.type==='room'),catalog=await a.next(p=>p.type==='catalog');b.send('join',{code:room.code});await b.next(p=>p.type==='catalog');const ids=catalog.roster.map(c=>c.character_id);for(const [c,team]of [[a,ids.slice(0,3)],[b,ids.slice(3,6)]]){c.send('team',{team,lead:team[0],dataVersion:catalog.dataVersion});await c.next(p=>p.type==='room'&&p.event==='team_changed');c.send('ready',{ready:true,dataVersion:catalog.dataVersion});await c.next(p=>p.type==='room'&&p.event==='ready_changed');}const initial=await a.next(p=>p.type==='battle_initial');await b.next(p=>p.type==='battle_initial');for(const c of [a,b])c.send('battle_ack',{battle_id:initial.battle_id,revision:0});const prompt=await a.next(p=>p.type==='battle_prompt'&&p.phase==='choice');await b.next(p=>p.type==='battle_prompt'&&p.phase==='choice');return {a,b,room,catalog,initial,prompt};}
 return {app,clock,url,client,pair,close,get session(){return session;}};
}
const msg=(c,type)=>c.next(p=>p.type===type),err=c=>msg(c,'error');
const dodge={type:'move',moveId:'skill_000'};
const meta=x=>({battle_id:x.initial.battle_id,turn:x.prompt.turn,revision:x.prompt.revision});
async function disconnect(x){x.a.ws.terminate();await x.b.next(p=>p.type==='battle_connection'&&p.paused);}
async function resume(f,x){const c=await f.client();c.send('resume',{roomId:x.a.credential.roomId,token:x.a.credential.token});return {c,packet:await msg(c,'battle_restored')};}
function fingerprint(s){return JSON.stringify({state:adapter.initialView(s,'player'),other:adapter.initialView(s,'enemy'),random:s.randomState(),history:s.history});}

test('transport defaults keep 60-second reconnect independent of gameplay deadlines',()=>{assert.equal(DEFAULT_LIMITS.messageBytes,4096);assert.equal(DEFAULT_LIMITS.terminalRetentionMs,300000);});
test('invalid move, unlearned move, insufficient EN, illegal switch and malformed metadata never mutate battle',async t=>{
 const f=await fixture(t,{limits:{invalidMessages:30},patch:s=>{s.battle.teams.player[0].energy=0;}}),x=await f.pair(),before=fingerprint(f.session);
 const own=adapter.controls(f.session,'player').moves.find(m=>m.id!=='skill_000'&&m.cost>0);assert.ok(own);
 const foreign=[...f.session.battle.skills.keys()].find(id=>!f.session.battle.teams.player[0].base.skillIds.includes(id)&&id!=='skill_000');
 for(const extra of [{action:{type:'move',moveId:'missing'}},{action:{type:'move',moveId:foreign}},{action:{type:'move',moveId:own.id}},{action:{type:'switch',index:99}},{action:{type:'switch',index:0}},{action:{type:'switch',index:1.5}},{action:{type:'wait'}},{turn:0,action:dodge},{turn:1.1,action:dodge},{revision:-1,action:dodge},{revision:'0',action:dodge},{battle_id:[],action:dodge},{action:{...dodge,damage:999}}]){x.a.send('action',{...meta(x),...extra});await err(x.a);assert.equal(fingerprint(f.session),before);}
 x.a.send('replace',{...meta(x),index:1});assert.equal((await err(x.a)).code,'WRONG_PHASE');assert.equal(fingerprint(f.session),before);
});
test('forged player/seat/session IDs are rejected and never control the other side',async t=>{
 const f=await fixture(t),x=await f.pair(),before=fingerprint(f.session);
 for(const field of ['side','seat','playerId','connectionId','roomId']){x.a.send('action',{...meta(x),action:dodge,[field]:'enemy'});assert.equal((await err(x.a)).code,'INVALID_MESSAGE');assert.equal(fingerprint(f.session),before);}
});
test('burst duplicate request IDs and distinct IDs execute at most one action and one turn',async t=>{
 const f=await fixture(t),x=await f.pair(),input={type:'action',requestId:'burst',...meta(x),action:dodge};x.a.raw(input);x.a.raw(input);assert.equal((await err(x.a)).code,'DUPLICATE_REQUEST');x.a.send('action',{...meta(x),action:dodge});assert.equal((await err(x.a)).code,'ACTION_LOCKED');assert.equal(f.session.history.length,0);x.b.send('action',{...meta(x),action:dodge});await msg(x.a,'battle_update');assert.equal(f.session.history.length,1);
});
test('delayed, reversed and simultaneous actions/ACKs cannot re-execute a turn',async t=>{
 const f=await fixture(t),x=await f.pair();x.b.send('action',{...meta(x),action:dodge});await x.a.next(p=>p.type==='battle_prompt'&&p.selected.opponent);f.clock.advance(20000);assert.equal(f.session.history.length,0);x.a.send('action',{...meta(x),action:dodge});const u=await msg(x.a,'battle_update');await msg(x.b,'battle_update');x.a.send('battle_ack',{battle_id:u.battle_id,revision:u.revision+1});assert.equal((await err(x.a)).code,'STALE_REVISION');x.b.send('battle_ack',{battle_id:u.battle_id,revision:u.revision});x.b.send('battle_ack',{battle_id:u.battle_id,revision:u.revision});assert.equal((await err(x.b)).code,'DUPLICATE_ACK');x.a.send('battle_ack',{battle_id:u.battle_id,revision:u.revision});await x.a.next(p=>p.type==='battle_prompt'&&p.phase==='choice'&&p.turn===2);x.a.send('action',{...meta(x),action:dodge});assert.ok(['STALE_REVISION','WRONG_TURN'].includes((await err(x.a)).code));assert.equal(f.session.history.length,1);
});
test('a future-turn input is rejected before both valid inputs arrive together',async t=>{
 const f=await fixture(t),x=await f.pair();x.a.send('action',{...meta(x),turn:2,action:dodge});assert.equal((await err(x.a)).code,'WRONG_TURN');await Promise.all([Promise.resolve(x.a.send('action',{...meta(x),action:dodge})),Promise.resolve(x.b.send('action',{...meta(x),action:dodge}))]);await msg(x.a,'battle_update');await msg(x.b,'battle_update');assert.equal(f.session.history.length,1);
});
test('reconnect at 59,999 ms succeeds without real-time waits and cancels exactly one timer',async t=>{
 const f=await fixture(t),x=await f.pair();await disconnect(x);const before=f.clock.tasks.size;f.clock.advance(59999);const back=await resume(f,x);assert.equal(back.packet.paused,false);assert.equal(f.clock.tasks.size,before-1);assert.equal(f.session.history.length,0);
});
test('reconnect at exactly 60,000 ms is rejected even before its timer callback runs',async t=>{
 const f=await fixture(t),x=await f.pair();await disconnect(x);f.clock.advance(60000,false);const c=await f.client();c.send('resume',{roomId:x.a.credential.roomId,token:x.a.credential.token});assert.equal((await err(c)).code,'RECONNECT_EXPIRED');assert.equal((await msg(x.b,'battle_stopped')).reason,'reconnect_timeout');assert.equal(f.app.inspect().battles,0);assert.equal(f.session.battle.winner,null);
});
test('expiry releases session, rejects old operations, permits leave and cleans terminal room',async t=>{
 const f=await fixture(t),x=await f.pair();await disconnect(x);f.clock.advance(60000);await msg(x.b,'battle_stopped');assert.equal(f.app.inspect().battles,0);x.b.send('action',{...meta(x),action:dodge});assert.equal((await err(x.b)).code,'NOT_IN_BATTLE');f.clock.advance(DEFAULT_LIMITS.terminalRetentionMs);await msg(x.b,'room_expired');assert.equal(f.app.inspect().rooms,0);assert.equal(f.clock.tasks.size,1);
});
test('remaining player can leave immediately after reconnect expiry',async t=>{
 const f=await fixture(t),x=await f.pair();await disconnect(x);f.clock.advance(60000);await msg(x.b,'battle_stopped');x.b.send('leave');await msg(x.b,'left');assert.equal(f.app.inspect().rooms,0);assert.equal(f.clock.tasks.size,1);
});
test('near-simultaneous disconnects do not leave orphan timers, rooms or sessions',async t=>{
 const f=await fixture(t),x=await f.pair();await disconnect(x);const gone=once(x.b.ws,'close');x.b.ws.terminate();await gone;for(let i=0;i<1000&&f.app.inspect().connections;i++)await new Promise(setImmediate);assert.equal(f.app.inspect().connections,0);f.clock.advance(60000);assert.deepEqual(f.app.inspect(),{rooms:0,connections:0,battles:0});assert.equal(f.clock.tasks.size,1);await f.close();assert.equal(f.clock.tasks.size,0);
});
test('room code guessing is throttled across fresh sockets and recovers after its window',async t=>{
 const f=await fixture(t,{limits:{authFailures:2}});for(let i=0;i<2;i++){const c=await f.client();c.send('join',{code:'A'.repeat(16)});assert.equal((await err(c)).code,'ROOM_NOT_FOUND');c.ws.terminate();}const c=await f.client();c.send('join',{code:'B'.repeat(16)});assert.equal((await err(c)).code,'RATE_LIMIT');f.clock.advance(DEFAULT_LIMITS.authWindowMs);c.send('join',{code:'C'.repeat(16)});assert.equal((await err(c)).code,'ROOM_NOT_FOUND');
});
test('invalid-token guessing is throttled across connections without echoing token material',async t=>{
 const f=await fixture(t,{limits:{authFailures:2}});for(let i=0;i<3;i++){const c=await f.client();const token='x'.repeat(43);c.send('resume',{roomId:'wrong',token});const e=await err(c);assert.equal(e.code,i<2?'INVALID_TOKEN':'RATE_LIMIT');assert.deepEqual(Object.keys(e).sort(),['code','protocol','requestId','type']);assert.equal(JSON.stringify(e).includes(token),false);}
});
test('repeated malformed input is closed and other participants remain usable',async t=>{
 const f=await fixture(t),x=await f.pair(),before=fingerprint(f.session),closed=once(x.a.ws,'close');for(let i=0;i<DEFAULT_LIMITS.invalidMessages;i++)x.a.ws.send('null');assert.equal((await closed)[0],1008);await x.b.next(p=>p.type==='battle_connection'&&p.paused);assert.equal(fingerprint(f.session),before);assert.equal(x.b.ws.readyState,WebSocket.OPEN);
});
test('request IDs are not evicted and replayed after 64 later messages',async t=>{
 const f=await fixture(t,{limits:{lobbyMessages:100,invalidMessages:100}}),c=await f.client();c.raw({type:'leave',requestId:'old'});await err(c);for(let i=0;i<70;i++){c.send('leave');await err(c);}c.raw({type:'leave',requestId:'old'});assert.equal((await err(c)).code,'DUPLICATE_REQUEST');
});
test('bounded request history closes a connection instead of growing indefinitely',async t=>{
 const f=await fixture(t,{limits:{requests:2}}),c=await f.client();for(let i=0;i<2;i++){c.send('leave');await err(c);}const closed=once(c.ws,'close');c.send('leave');assert.equal((await closed)[0],1008);
});
test('global connection limit, per-address cap and upgrade rate reject excess upgrades',async t=>{
 for(const options of [{maxConnections:1},{limits:{connectionsPerAddress:1}},{limits:{upgradesPerWindow:1}}]){const f=await fixture(t,options);await f.client();const ws=new WebSocket(f.url,{origin});ws.on('error',()=>{});const [e]=await once(ws,'error');assert.match(e.message,/403|429/);}
});
test('Origin spoofing through forwarded headers does not authorize an upgrade',async t=>{
 const f=await fixture(t);const ws=new WebSocket(f.url,{origin:'https://evil.example',headers:{'X-Forwarded-Host':'127.0.0.1:8000','X-Forwarded-For':'127.0.0.1'}});ws.on('error',()=>{});assert.match((await once(ws,'error'))[0].message,/403/);assert.equal(f.app.inspect().connections,0);
});
test('oversized messages close their sender without executing combat',async t=>{
 const f=await fixture(t),x=await f.pair(),before=fingerprint(f.session),closed=once(x.a.ws,'close');x.a.ws.send('x'.repeat(DEFAULT_LIMITS.messageBytes+1));assert.equal((await closed)[0],1009);await x.b.next(p=>p.type==='battle_connection'&&p.paused);assert.equal(fingerprint(f.session),before);
});
test('unexpected errors expose only SERVER_ERROR and safely release the affected session',async t=>{
 const secret='private-seed-and-token-must-not-leak';const f=await fixture(t,{patch:s=>{s.resolveTurn=()=>{throw Error(secret);};}}),x=await f.pair();x.a.send('action',{...meta(x),action:dodge});x.b.send('action',{...meta(x),action:dodge});const stopped=await msg(x.a,'battle_stopped');assert.equal(stopped.reason,'SERVER_ERROR');assert.equal(JSON.stringify([...x.a.messages,...x.b.messages,stopped]).includes(secret),false);assert.equal(f.app.inspect().battles,0);assert.equal(f.session.battle.winner,null);
});
test('data mismatch does not cancel an already accepted ready state',async t=>{
 const f=await fixture(t),a=await f.client(),b=await f.client();a.send('create');const room=await msg(a,'room'),catalog=await msg(a,'catalog');b.send('join',{code:room.code});await msg(b,'catalog');const ids=catalog.roster.slice(0,3).map(c=>c.character_id);a.send('team',{team:ids,lead:ids[0],dataVersion:catalog.dataVersion});await a.next(p=>p.type==='room'&&p.event==='team_changed');a.send('ready',{ready:true,dataVersion:catalog.dataVersion});await a.next(p=>p.type==='room'&&p.ready.host);a.send('ready',{ready:false,dataVersion:'bad'});assert.equal((await err(a)).code,'DATA_MISMATCH');const team=catalog.roster.slice(3,6).map(c=>c.character_id);b.send('team',{team,lead:team[0],dataVersion:catalog.dataVersion});await b.next(p=>p.type==='room'&&p.event==='team_changed');b.send('ready',{ready:true,dataVersion:catalog.dataVersion});await msg(a,'battle_initial');assert.equal(f.app.inspect().battles,1);
});
test('a finished result survives stale input and terminal cleanup only releases the room',async t=>{
 const f=await fixture(t,{patch:s=>{for(const side of ['player','enemy'])for(const [i,g]of s.battle.teams[side].entries()){g.hp=i?0:1;g.fainted=!!i;if(!i)g.statuses=[{definition:s.battle.effects.get('poison'),turns:2}];}}}),x=await f.pair();for(const c of [x.a,x.b])c.send('action',{...meta(x),action:dodge});const u=await msg(x.a,'battle_update');await msg(x.b,'battle_update');for(const c of [x.a,x.b])c.send('battle_ack',{battle_id:u.battle_id,revision:u.revision});assert.equal((await msg(x.a,'battle_finished')).result,'draw');await msg(x.b,'battle_finished');const before=fingerprint(f.session);x.a.send('action',{...meta(x),action:dodge});assert.equal((await err(x.a)).code,'BATTLE_FINISHED');assert.equal(fingerprint(f.session),before);f.clock.advance(DEFAULT_LIMITS.terminalRetentionMs);assert.equal((await msg(x.a,'room_expired')).result,'draw');assert.equal(f.session.battle.winner,'draw');assert.equal(f.app.inspect().rooms,0);
});
test('server shutdown clears reserved disconnected seats and all injected timers',async t=>{
 const f=await fixture(t),x=await f.pair();await disconnect(x);assert.ok(f.clock.tasks.size>1);await f.close();assert.equal(f.clock.tasks.size,0);assert.deepEqual(f.app.inspect(),{rooms:0,connections:0,battles:0});
});

test('a valid owner can resume despite unrelated failed guesses from the same NAT address',async t=>{
 const f=await fixture(t,{limits:{authFailures:1}}),x=await f.pair();await disconnect(x);const attacker=await f.client();attacker.send('resume',{roomId:x.a.credential.roomId,token:'x'.repeat(43)});assert.equal((await err(attacker)).code,'INVALID_TOKEN');const back=await resume(f,x);assert.equal(back.packet.paused,false);
});
