import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { createRoomServer } from '../server/room-server.mjs';
const {WebSocket}=createRequire(new URL('../server/package.json',import.meta.url))('ws');
const ORIGIN='http://127.0.0.1:8000';
async function fixture(t,options={}) {
  const app=createRoomServer({allowedOrigins:[ORIGIN],...options});await app.listen(0);
  const url='ws://127.0.0.1:'+app.address().port+'/ws',clients=[];
  t.after(async()=>{for(const c of clients)c.ws.terminate();await app.close();});
  async function client(extra={}) {
    const ws=new WebSocket(url,{origin:ORIGIN,...extra}),messages=[],waiters=[];
    const c={ws,messages,send(type,extra={}){ws.send(JSON.stringify({type,requestId:'r'+(++c.seq),...extra}));},seq:0,
      next(predicate){const index=messages.findIndex(predicate);if(index>=0)return Promise.resolve(messages.splice(index,1)[0]);return new Promise((done,reject)=>{const timer=setTimeout(()=>reject(Error('Message timeout')),1500);waiters.push({predicate,done:v=>{clearTimeout(timer);done(v);}});});}};
    ws.on('message',b=>{const data=JSON.parse(b.toString());if(data.type==='resume_token'){c.resume=data;return;}const i=waiters.findIndex(w=>w.predicate(data));if(i>=0)waiters.splice(i,1)[0].done(data);else messages.push(data);});
    ws.on('error',()=>{});clients.push(c);await once(ws,'open');await c.next(m=>m.type==='connected');return c;
  }
  return {app,url,client};
}
const room=c=>c.next(m=>m.type==='room');
const error=c=>c.next(m=>m.type==='error');
async function create(c){c.send('create');const state=await room(c);c.catalog=await c.next(m=>m.type==='catalog');return state;}

test('create and join notify both peers; third participant cannot enter',async t=>{
  const f=await fixture(t),a=await f.client(),b=await f.client(),c=await f.client();
  const created=await create(a);assert.match(created.code,/^[A-HJ-NP-Z2-9]{4}$/);assert.equal(created.you,'host');assert.deepEqual(created.members,{host:true,guest:false});
  b.send('join',{code:created.code});const [host,guest]=await Promise.all([room(a),room(b)]);
  assert.equal(host.roomId,guest.roomId);assert.equal(guest.you,'guest');assert.deepEqual(host.members,{host:true,guest:true});
  c.send('join',{code:created.code});assert.equal((await error(c)).code,'ROOM_FULL');assert.equal(f.app.inspect().rooms,1);
});

test('invalid and unknown codes fail, including forged room or player fields',async t=>{
  const f=await fixture(t,{limits:{joinFailures:10}}),a=await f.client();
  for(const code of ['',null,42,'A'.repeat(100),'not-a-room']){a.send('join',{code});assert.equal((await error(a)).code,'INVALID_CODE');}
  a.send('join',{code:'A'.repeat(4)});assert.equal((await error(a)).code,'ROOM_NOT_FOUND');
  a.send('create',{side:'host',roomId:'forged'});assert.equal((await error(a)).code,'INVALID_MESSAGE');assert.equal(f.app.inspect().rooms,0);
});

test('leave, disconnect, remaining seat reuse and empty room deletion are authoritative',async t=>{
  const f=await fixture(t),a=await f.client(),b=await f.client(),c=await f.client();const r=await create(a);
  b.send('join',{code:r.code});await room(a);await room(b);
  a.send('leave');const left=await room(b);await a.next(m=>m.type==='left');assert.equal(left.event,'peer_left');assert.equal(left.reason,'leave');assert.deepEqual(left.members,{host:false,guest:true});
  c.send('join',{code:r.code});const replacement=await room(c);await room(b);assert.equal(replacement.you,'host');
  c.ws.terminate();const lost=await room(b);assert.equal(lost.reason,'disconnect');assert.equal(lost.members.host,false);
  b.send('leave');await b.next(m=>m.type==='left');assert.equal(f.app.inspect().rooms,0);
  a.send('join',{code:r.code});assert.equal((await error(a)).code,'ROOM_NOT_FOUND');
});

test('different rooms receive no foreign presence or passphrases',async t=>{
  const f=await fixture(t),a=await f.client(),b=await f.client(),c=await f.client();const r1=await create(a),r2=await create(b);assert.notEqual(r1.code,r2.code);
  c.send('join',{code:r1.code});await room(a);await room(c);
  c.send('leave');await room(a);await c.next(m=>m.type==='left');
  await new Promise(done=>setTimeout(done,40));assert.deepEqual(b.messages,[]);assert.equal(f.app.inspect().rooms,2);
});

test('one connection cannot own two memberships; duplicate requests do not duplicate rooms',async t=>{
  const f=await fixture(t),a=await f.client();await create(a);
  a.ws.send(JSON.stringify({type:'create',requestId:'r1'}));assert.equal((await error(a)).code,'DUPLICATE_REQUEST');
  a.send('create');assert.equal((await error(a)).code,'ALREADY_IN_ROOM');assert.equal(f.app.inspect().rooms,1);
});

test('invalid JSON, arrays, binary and unimplemented battle commands are rejected',async t=>{
  const f=await fixture(t),a=await f.client();
  for(const raw of ['{','[]','null',JSON.stringify({type:'battle',requestId:'x',damage:999})]){a.ws.send(raw);assert.equal((await error(a)).code,'INVALID_MESSAGE');}
  a.ws.send(Buffer.from('hello'));assert.equal((await error(a)).code,'INVALID_MESSAGE');assert.equal(f.app.inspect().rooms,0);
});

test('origin and path restrictions reject untrusted upgrade requests',async t=>{
  const f=await fixture(t);
  for(const [url,origin]of [[f.url,'https://evil.example'],[f.url+'/wrong',ORIGIN]]){
    const ws=new WebSocket(url,{origin});ws.on('error',()=>{});const [err]=await once(ws,'error');assert.match(err.message,/403/);
  }
  const a=await f.client();await create(a);assert.equal(f.app.inspect().rooms,1);
});

test('oversized payload closes only its sender and notifies the room peer',async t=>{
  const f=await fixture(t),a=await f.client(),b=await f.client();const r=await create(a);b.send('join',{code:r.code});await room(a);await room(b);
  b.ws.send('x'.repeat(5000));assert.equal((await room(a)).reason,'disconnect');assert.equal(a.ws.readyState,WebSocket.OPEN);
});

test('heartbeat removes a silent peer and notifies the remaining participant',async t=>{
  const f=await fixture(t,{heartbeatMs:80}),a=await f.client(),b=await f.client({autoPong:false});const r=await create(a);b.send('join',{code:r.code});await room(a);await room(b);
  assert.equal((await room(a)).reason,'disconnect');assert.equal(a.ws.readyState,WebSocket.OPEN);
});

test('message rate limit closes abusive connection and cleans up its room',async t=>{
  const f=await fixture(t),a=await f.client();await create(a);const closed=once(a.ws,'close');for(let n=0;n<35;n++)a.ws.send('null');const [code]=await closed;assert.equal(code,1008);await new Promise(done=>setTimeout(done,20));assert.equal(f.app.inspect().rooms,0);
});

test('health endpoint does not enumerate rooms or reveal passphrases',async t=>{
  const f=await fixture(t),a=await f.client();await create(a);
  const res=await fetch('http://127.0.0.1:'+f.app.address().port+'/health');assert.deepEqual(await res.json(),{status:'ok',protocol:1});
});

async function pair(t,options={}) {
  const f=await fixture(t,options),a=await f.client(),b=await f.client(),created=await create(a);
  b.send('join',{code:created.code});await room(a);await room(b);b.catalog=await b.next(m=>m.type==='catalog');
  const ids=a.catalog.roster.map(c=>c.character_id),version=a.catalog.dataVersion;
  return {f,a,b,ids,version};
}
async function update(p,a,b,type,extra){p.send(type,extra);return Promise.all([room(a),room(b)]);}
async function prepared(t,options={}) {
  const x=await pair(t,options),{a,b,ids,version}=x;
  await update(a,a,b,'team',{team:ids.slice(0,3),lead:ids[1],dataVersion:version});
  await update(b,a,b,'team',{team:ids.slice(3,6),lead:ids[5],dataVersion:version});return x;
}

test('independent teams stay private and require exactly three IDs and an included lead',async t=>{
  const {a,b,ids,version}=await pair(t);
  const [own,other]=await update(a,a,b,'team',{team:ids.slice(0,3),lead:ids[2],dataVersion:version});
  assert.deepEqual(own.ownTeam,{ids:ids.slice(0,3),lead:ids[2]});assert.deepEqual(other.ownTeam,{ids:[],lead:null});
  assert.ok(ids.slice(0,3).every(id=>!JSON.stringify(other).includes(id)));
  for(const team of [[ids[0],ids[0]],[{character_id:ids[0],hp:999}],['missing',ids[1],ids[2]],ids.slice(0,4)]){
    a.send('team',{team,lead:team[0],dataVersion:version});assert.equal((await error(a)).code,'INVALID_TEAM');
  }
  a.send('team',{team:ids.slice(0,3),lead:ids[4],dataVersion:version});assert.equal((await error(a)).code,'INVALID_TEAM');
  for(const extra of [{skill_id:'skill_999'},{hp:9999},{stats:{phy_atk:9999}}]){a.send('team',{team:ids.slice(0,3),lead:ids[0],dataVersion:version,...extra});assert.equal((await error(a)).code,'INVALID_MESSAGE');}
});

test('one ready never starts; cancellation and accepted team changes clear readiness',async t=>{
  const {f,a,b,ids,version}=await prepared(t);
  let [host,guest]=await update(a,a,b,'ready',{ready:true,dataVersion:version});assert.equal(host.ready.host,true);assert.equal(guest.ready.host,true);assert.equal(f.app.inspect().battles,0);
  [host]=await update(a,a,b,'ready',{ready:false,dataVersion:version});assert.equal(host.ready.host,false);
  await update(a,a,b,'ready',{ready:true,dataVersion:version});
  [host]=await update(a,a,b,'team',{team:ids.slice(0,3),lead:ids[0],dataVersion:version});assert.equal(host.ready.host,false);
  assert.equal(f.app.inspect().battles,0);assert.equal(a.messages.some(m=>m.type==='battle_initial'),false);
});

test('both ready creates one authoritative battle; views invert correctly without enemy private data',async t=>{
  const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),real=loadBattleAdapter();let creations=0,session;
  const wrapper={...real,createBattle(options){creations++;session=real.createBattle(options);return session;}};
  const {f,a,b,ids,version}=await prepared(t,{battleAdapter:wrapper});
  await update(a,a,b,'ready',{ready:true,dataVersion:version});b.send('ready',{ready:true,dataVersion:version});
  const [host,guest]=await Promise.all([a.next(m=>m.type==='battle_initial'),b.next(m=>m.type==='battle_initial')]);
  assert.equal(host.battle_id,guest.battle_id);assert.match(host.battle_id,/^[a-f0-9-]{36}$/);assert.equal(creations,1);assert.equal(f.app.inspect().battles,1);
  assert.equal(host.state.self.character_id,ids[1]);assert.equal(guest.state.self.character_id,ids[5]);assert.equal(host.state.opponent.character_id,guest.state.self.character_id);
  assert.equal(guest.state.opponent.hpPercent,Math.ceil(host.state.self.hp*100/host.state.self.maxHp));assert.deepEqual(host.state.opponent.energySegments,guest.state.self.energySegments);
  for(const packet of [host,guest]){
    for(const key of ['hp','maxHp','energy','maxEnergy','stats','stages','skills','passive','passiveState','base'])assert.equal(Object.hasOwn(packet.state.opponent,key),false,key);
    for(const key of ['seed','random','initial','history','battle','teams','startEvents'])assert.equal(Object.hasOwn(packet,key),false,key);
  }
  assert.ok(ids.slice(0,3).filter(id=>id!==ids[1]).every(id=>!JSON.stringify(guest.state).includes(id)));
  assert.ok(session.battle.startEvents.length>0);
  const entry=JSON.stringify(session.battle.startEvents),energy=session.battle.teams.player.map(f=>f.energy);
  const baseline=real.createBattle(session.initial);assert.equal(JSON.stringify(baseline.battle.startEvents),entry);assert.deepEqual(baseline.battle.teams.player.map(f=>f.energy),energy);
  a.send('ready',{ready:true,dataVersion:version});assert.equal((await error(a)).code,'BATTLE_STARTED');assert.equal(creations,1);assert.equal(JSON.stringify(session.battle.startEvents),entry);
  a.send('battle',{action:{type:'move',moveId:'skill_001'}});assert.equal((await error(a)).code,'INVALID_MESSAGE');assert.equal(session.battle.turn,1);
});

test('CSV mismatch rejects team/ready input and cannot start a battle',async t=>{
  const {f,a,b,ids,version}=await prepared(t);
  await update(b,a,b,'ready',{ready:true,dataVersion:version});
  a.send('team',{team:ids.slice(0,3),lead:ids[0],dataVersion:'0'.repeat(64)});assert.equal((await error(a)).code,'DATA_MISMATCH');assert.equal(a.messages.filter(m=>m.type==='room').length,0);assert.equal(b.messages.filter(m=>m.type==='room').length,0);
  await update(a,a,b,'team',{team:ids.slice(0,3),lead:ids[0],dataVersion:version});
  a.send('ready',{ready:true,dataVersion:'wrong'});assert.equal((await error(a)).code,'DATA_MISMATCH');
  assert.equal(a.messages.filter(m=>m.type==='room').length,0);assert.equal(b.messages.filter(m=>m.type==='room').length,0);assert.equal(f.app.inspect().battles,0);
});

test('disconnect before start clears remaining readiness and does not expose selections',async t=>{
  const {f,a,b,version}=await prepared(t);await update(b,a,b,'ready',{ready:true,dataVersion:version});
  a.ws.terminate();const state=await room(b);assert.equal(state.ready.guest,false);assert.equal(state.phase,'preparing');assert.equal(f.app.inspect().battles,0);assert.ok(state.ownTeam.ids.length===3);
});

test('battle information never reaches another room',async t=>{
  const {f,a,b,version}=await prepared(t),outsider=await f.client();await create(outsider);
  await update(a,a,b,'ready',{ready:true,dataVersion:version});b.send('ready',{ready:true,dataVersion:version});await a.next(m=>m.type==='battle_initial');await b.next(m=>m.type==='battle_initial');
  await new Promise(done=>setTimeout(done,40));assert.deepEqual(outsider.messages,[]);
});

test('browser CSV hash uses exactly the same bytes and order as the server version',async()=>{
  const {csvDataVersion}=await import('../online-data.mjs'),{readFileSync}=await import('node:fs'),{loadBattleAdapter}=await import('../server/battle-adapter.mjs');
  const version=await csvDataVersion(path=>readFileSync(new URL('../'+path,import.meta.url)));
  assert.equal(version,loadBattleAdapter().dataVersion);
  const changed=await csvDataVersion(path=>{const bytes=readFileSync(new URL('../'+path,import.meta.url));return path.endsWith('/effect.csv')?Buffer.concat([bytes,Buffer.from('\n')]):bytes;});assert.notEqual(changed,version);
});

test('two rooms get distinct battle IDs without crossing initial-state messages',async t=>{
  const f=await fixture(t),clients=await Promise.all(Array.from({length:4},()=>f.client())),packets=[];
  for(const [a,b]of [[clients[0],clients[1]],[clients[2],clients[3]]]){
    const created=await create(a);b.send('join',{code:created.code});await room(a);await room(b);b.catalog=await b.next(m=>m.type==='catalog');
    const ids=a.catalog.roster.map(c=>c.character_id),version=a.catalog.dataVersion;
    await update(a,a,b,'team',{team:ids.slice(0,3),lead:ids[0],dataVersion:version});await update(b,a,b,'team',{team:ids.slice(3,6),lead:ids[3],dataVersion:version});
    await update(a,a,b,'ready',{ready:true,dataVersion:version});b.send('ready',{ready:true,dataVersion:version});packets.push(await a.next(m=>m.type==='battle_initial'));await b.next(m=>m.type==='battle_initial');
  }
  assert.notEqual(packets[0].battle_id,packets[1].battle_id);assert.equal(f.app.inspect().battles,2);
  assert.ok(clients[0].messages.every(m=>m.type!=='battle_initial'));
});

test('initial projection uses current form/attribute image and does not mutate state',async()=>{
  const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds();
  const ordered=['character_043',...ids.filter(id=>id!=='character_043').slice(0,2)];
  const session=adapter.createBattle({player:ordered,enemy:ids.slice(3,6),seed:91}),fighter=session.battle.teams.player[0];
  fighter.currentElements=['fire'];const before=JSON.stringify(fighter);
  const state=adapter.initialView(session,'player');assert.deepEqual(state.self.elements,['fire']);assert.match(state.self.imageSrc,/character_043_fire\.png$/);assert.equal(JSON.stringify(fighter),before);
});

async function livePair(t,options={}){
 const x=await prepared(t,options),{a,b,version}=x;await update(a,a,b,'ready',{ready:true,dataVersion:version});b.send('ready',{ready:true,dataVersion:version});
 const initial=await a.next(m=>m.type==='battle_initial');await b.next(m=>m.type==='battle_initial');
 for(const c of [a,b])c.send('battle_ack',{battle_id:initial.battle_id,revision:0});
 const [host,guest]=await Promise.all([a.next(m=>m.type==='battle_prompt'&&m.phase==='choice'),b.next(m=>m.type==='battle_prompt'&&m.phase==='choice')]);return {...x,initial,host,guest};
}
test('real WebSocket actions are hidden, validated, locked, and gated by both playback acknowledgements',async t=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),real=loadBattleAdapter();let session;
 const wrapper={...real,createBattle(options){return session=real.createBattle(options);}};
 const {f,a,b,initial,host}=await livePair(t,{battleAdapter:wrapper}),outsider=await f.client();await create(outsider);const meta={battle_id:initial.battle_id,turn:host.turn,revision:host.revision};
 a.send('action',{...meta,turn:host.turn+1,action:{type:'move',moveId:'skill_000'}});assert.equal((await error(a)).code,'WRONG_TURN');
 a.send('action',{...meta,action:{type:'move',moveId:'missing'}});assert.equal((await error(a)).code,'ILLEGAL_ACTION');assert.equal(session.history.length,0);
 a.send('action',{...meta,action:{type:'move',moveId:'skill_000'}});await a.next(m=>m.type==='battle_prompt'&&m.selected.self);const waiting=await b.next(m=>m.type==='battle_prompt'&&m.selected.opponent);assert.equal(Object.hasOwn(waiting,'action'),false);assert.equal(session.history.length,0);
 a.send('action',{...meta,action:{type:'move',moveId:'skill_000'}});assert.equal((await error(a)).code,'ACTION_LOCKED');
 b.send('action',{...meta,action:{type:'move',moveId:'skill_000'}});const pa=await a.next(m=>m.type==='battle_update'),pb=await b.next(m=>m.type==='battle_update');assert.equal(pa.revision,pb.revision);assert.equal(session.history.length,1);
 a.send('battle_ack',{battle_id:initial.battle_id,revision:pa.revision});a.send('action',{...meta,turn:session.battle.turn,revision:pa.revision,action:{type:'move',moveId:'skill_000'}});assert.equal((await error(a)).code,'WRONG_PHASE');
 b.send('battle_ack',{battle_id:initial.battle_id,revision:pb.revision});await a.next(m=>m.type==='battle_prompt'&&m.phase==='choice');await b.next(m=>m.type==='battle_prompt'&&m.phase==='choice');assert.equal(session.history.length,1);assert.deepEqual(outsider.messages,[]);
});
test('disconnect after one locked action pauses the remaining client without executing a turn',async t=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),real=loadBattleAdapter();let session;
 const x=await livePair(t,{battleAdapter:{...real,createBattle(options){return session=real.createBattle(options);}}}),{a,b,initial,host}=x;
 a.send('action',{battle_id:initial.battle_id,revision:host.revision,turn:host.turn,action:{type:'move',moveId:'skill_000'}});await a.next(m=>m.type==='battle_prompt'&&m.selected.self);await b.next(m=>m.type==='battle_prompt'&&m.selected.opponent);
 b.ws.terminate();assert.equal((await a.next(m=>m.type==='battle_connection')).paused,true);assert.equal(session.history.length,0);assert.equal(session.battle.winner,null);
 a.send('action',{battle_id:initial.battle_id,revision:host.revision,turn:host.turn,action:{type:'move',moveId:'skill_000'}});assert.equal((await error(a)).code,'BATTLE_PAUSED');
});
