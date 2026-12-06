import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {createRoomServer,DEFAULT_RECONNECT_GRACE_MS} from '../server/room-server.mjs';
import {loadBattleAdapter} from '../server/battle-adapter.mjs';
const {WebSocket}=createRequire(new URL('../server/package.json',import.meta.url))('ws');
const adapter=loadBattleAdapter(),origin='http://127.0.0.1:8000';
async function fixture(t,{patch,reconnectGraceMs=60000}={}){
 let session;
 const app=createRoomServer({allowedOrigins:[origin],reconnectGraceMs,battleAdapter:{...adapter,createBattle(options){session=adapter.createBattle({...options,seed:44004});patch?.(session.battle);return session;}}});
 await app.listen(0);const url='ws://127.0.0.1:'+app.address().port+'/ws',all=[];
 t.after(async()=>{for(const c of all)c.ws.terminate();await app.close();});
 async function client(){
  const ws=new WebSocket(url,{origin}),messages=[],waiters=[];
  const c={ws,messages,seq:0,send(type,extra={}){ws.send(JSON.stringify({type,requestId:'r'+(++c.seq),...extra}));},next(predicate){const i=messages.findIndex(predicate);if(i>=0)return Promise.resolve(messages.splice(i,1)[0]);return new Promise((done,reject)=>{const timer=setTimeout(()=>reject(Error('Timed out waiting for protocol response')),2000);waiters.push({predicate,done:p=>{clearTimeout(timer);done(p);}});});}};
  ws.on('error',()=>{});ws.on('message',bytes=>{const p=JSON.parse(bytes);if(p.type==='resume_token'){c.credential=p;return;}const i=waiters.findIndex(w=>w.predicate(p));if(i>=0)waiters.splice(i,1)[0].done(p);else messages.push(p);});all.push(c);await once(ws,'open');await c.next(p=>p.type==='connected');return c;
 }
 const a=await client(),b=await client();a.send('create');const room=await a.next(p=>p.type==='room'),catalog=await a.next(p=>p.type==='catalog');b.send('join',{code:room.code});await b.next(p=>p.type==='catalog');
 const ids=catalog.roster.map(c=>c.character_id);
 for(const [c,team] of [[a,ids.slice(0,3)],[b,ids.slice(3,6)]]){c.send('team',{team,lead:team[0],dataVersion:catalog.dataVersion});await c.next(p=>p.type==='room'&&p.event==='team_changed');c.send('ready',{ready:true,dataVersion:catalog.dataVersion});await c.next(p=>p.type==='room'&&p.event==='ready_changed');}
 const initial=await a.next(p=>p.type==='battle_initial');await b.next(p=>p.type==='battle_initial');
 const meta=()=>({battle_id:initial.battle_id,turn:session.battle.turn});
 async function choices(){for(const c of [a,b])c.send('battle_ack',{battle_id:initial.battle_id,revision:0});return a.next(p=>p.type==='battle_prompt'&&p.phase==='choice');}
 async function disconnect(c,other){c.ws.terminate();return other?.next(p=>p.type==='battle_connection'&&p.paused);}
 async function resume(old){const c=await client();c.send('resume',{roomId:old.credential.roomId,token:old.credential.token});c.credential=old.credential;const restored=await c.next(p=>p.type==='battle_restored');return {c,restored};}
 return {app,a,b,client,initial,meta,choices,disconnect,resume,get session(){return session;}};
}
const dodge={type:'move',moveId:'skill_000'};
const submit=(c,x,revision,action=dodge)=>c.send('action',{...x.meta(),revision,action});
const receive=(c,type)=>c.next(p=>p.type===type);
function privateSafe(packet){const text=JSON.stringify(packet);for(const key of ['seed','history','randomState','token'])assert.equal(text.includes('"'+key+'"'),false,key);for(const key of ['hp','maxHp','energy','maxEnergy','stats','skills','base','passive'])assert.equal(Object.hasOwn(packet.state.opponent,key),false,key);}

test('default reconnect grace is 60 seconds and token is only delivered to its owner',async t=>{
 assert.equal(DEFAULT_RECONNECT_GRACE_MS,60000);const x=await fixture(t);assert.equal(x.a.credential.reconnectGraceMs,60000);assert.match(x.a.credential.token,/^[\w-]{43}$/);assert.notEqual(x.a.credential.token,x.b.credential.token);assert.equal(JSON.stringify(x.b.messages).includes(x.a.credential.token),false);
});
test('reconnect before action selection preserves identity, team, state and RNG',async t=>{
 const x=await fixture(t);await x.choices();const state=adapter.initialView(x.session,'player'),rng=x.session.randomState();await x.disconnect(x.a,x.b);const {c,restored}=await x.resume(x.a);privateSafe(restored);assert.deepEqual(restored.state,state);assert.equal(restored.prompt.phase,'choice');assert.equal(restored.paused,false);assert.equal(restored.battle_id,x.initial.battle_id);assert.deepEqual(x.session.randomState(),rng);assert.equal(x.session.history.length,0);assert.deepEqual((await c.next(p=>p.type==='room')).ownTeam.ids,x.session.initial.player);
});
test('one locked action survives reconnect without exposing its move or re-running the turn',async t=>{
 const x=await fixture(t,{patch:b=>{const id='fixture_secret_move';b.skills.set(id,{skill_id:id,name:'秘密の選択',category:'attack',attack_type:'physical',element:'none',power:1,cost:0,priority:0});b.teams.player[0].base={...b.teams.player[0].base,skillIds:[id]};}});const p=await x.choices();submit(x.a,x,p.revision,{type:'move',moveId:'fixture_secret_move'});await x.a.next(p=>p.type==='battle_prompt'&&p.selected.self);await x.disconnect(x.a,x.b);const {c,restored}=await x.resume(x.a);assert.equal(restored.prompt.selected.self,true);assert.equal(restored.prompt.controls,undefined);const other=await receive(x.b,'battle_restored');assert.equal(other.prompt.selected.opponent,true);assert.equal(JSON.stringify(other.prompt).includes('fixture_secret_move'),false);submit(x.b,x,restored.revision);await receive(c,'battle_update');assert.equal(x.session.history.length,1);
});
test('paused and stale in-flight actions cannot alter the authoritative state',async t=>{
 const x=await fixture(t);const p=await x.choices();await x.disconnect(x.a,x.b);submit(x.b,x,p.revision);assert.equal((await receive(x.b,'error')).code,'BATTLE_PAUSED');const {restored}=await x.resume(x.a);submit(x.b,x,p.revision);assert.equal((await receive(x.b,'error')).code,'STALE_REVISION');assert.ok(restored.revision>p.revision);assert.equal(x.session.history.length,0);
});
test('both disconnected seats remain reserved and resume only when both are back',async t=>{
 const x=await fixture(t);await x.choices();await x.disconnect(x.a,x.b);x.b.ws.terminate();await once(x.b.ws,'close');const first=await x.resume(x.a);assert.equal(first.restored.paused,true);submit(first.c,x,first.restored.revision);assert.equal((await receive(first.c,'error')).code,'BATTLE_PAUSED');const second=await x.resume(x.b);assert.equal(second.restored.paused,false);const active=await first.c.next(p=>p.type==='battle_restored'&&!p.paused);submit(first.c,x,active.revision);submit(second.c,x,active.revision);await receive(first.c,'battle_update');assert.equal(x.session.history.length,1);
});
test('invalid token and valid token from another room cannot resume or seize a seat',async t=>{
 const x=await fixture(t);await x.choices();await x.disconnect(x.a,x.b);const intruder=await x.client();intruder.send('join',{code:(await x.b.next(p=>p.type==='room')).code});assert.equal((await receive(intruder,'error')).code,'ROOM_CLOSED');for(const token of ['bad','x'.repeat(43)]){intruder.send('resume',{roomId:x.a.credential.roomId,token});assert.equal((await receive(intruder,'error')).code,'INVALID_TOKEN');}intruder.send('resume',{roomId:'another-room',token:x.a.credential.token});assert.equal((await receive(intruder,'error')).code,'INVALID_TOKEN');const {restored}=await x.resume(x.a);assert.equal(restored.paused,false);
});
test('token-authenticated takeover revokes the old connection and its later operations',async t=>{
 const x=await fixture(t);await x.choices();const closed=once(x.a.ws,'close');const {c,restored}=await x.resume(x.a);await closed;assert.notEqual(c.ws,x.a.ws);submit(c,x,restored.revision);await c.next(p=>p.type==='battle_prompt'&&p.selected.self);assert.equal(x.session.history.length,0);assert.equal(x.app.inspect().connections,2);
});
test('playback reconnect syncs the final frame and retains previous ACKs without a second turn',async t=>{
 const x=await fixture(t);const p=await x.choices();submit(x.a,x,p.revision);submit(x.b,x,p.revision);const update=await receive(x.a,'battle_update');await receive(x.b,'battle_update');x.a.send('battle_ack',{battle_id:x.initial.battle_id,revision:update.revision});await x.disconnect(x.b,x.a);const rng=x.session.randomState(),back=await x.resume(x.b),other=await receive(x.a,'battle_restored');assert.equal(back.restored.ackRequired,true);assert.equal(other.ackRequired,false);assert.deepEqual(back.restored.state,adapter.initialView(x.session,'enemy'));back.c.send('battle_ack',{battle_id:x.initial.battle_id,revision:back.restored.revision});await back.c.next(p=>p.type==='battle_prompt'&&p.phase==='choice');assert.equal(x.session.history.length,1);assert.deepEqual(x.session.randomState(),rng);const replay=adapter.replay(x.session.initial,x.session.history);assert.deepEqual(adapter.initialView(replay,'player'),adapter.initialView(x.session,'player'));
});
const poisonKOs=b=>{for(const side of ['player','enemy']){const f=b.teams[side][0];f.hp=1;f.statuses=[{definition:b.effects.get('poison'),turns:2}];}};
test('KO replacement reconnect restores legal private candidates',async t=>{
 const x=await fixture(t,{patch:poisonKOs});const p=await x.choices();submit(x.a,x,p.revision);submit(x.b,x,p.revision);const update=await receive(x.a,'battle_update');await receive(x.b,'battle_update');for(const c of [x.a,x.b])c.send('battle_ack',{battle_id:x.initial.battle_id,revision:update.revision});const side=x.session.battle.pendingSwitch.side,c=side==='player'?x.a:x.b,other=side==='player'?x.b:x.a;await c.next(p=>p.type==='battle_prompt'&&p.phase==='replacement');await x.disconnect(c,other);const back=await x.resume(c);assert.equal(back.restored.prompt.phase,'replacement');assert.equal(back.restored.prompt.replacement.candidates.length,2);privateSafe(back.restored);
});
test('partially chosen simultaneous replacements stay hidden during restore',async t=>{
 const x=await fixture(t,{patch:poisonKOs});const p=await x.choices();submit(x.a,x,p.revision);submit(x.b,x,p.revision);const update=await receive(x.a,'battle_update');await receive(x.b,'battle_update');for(const c of [x.a,x.b])c.send('battle_ack',{battle_id:x.initial.battle_id,revision:update.revision});const first=x.session.battle.pendingSwitch.side,c=first==='player'?x.a:x.b,other=first==='player'?x.b:x.a;const prompt=await c.next(p=>p.type==='battle_prompt'&&p.phase==='replacement');c.send('replace',{...x.meta(),revision:prompt.revision,index:1});const next=await other.next(p=>p.type==='battle_prompt'&&p.phase==='replacement'&&p.replacement);await x.disconnect(other,c);const back=await x.resume(other);assert.notEqual(back.restored.state.opponent.character_id,x.session.battle.teams[first][1].base.character_id);assert.equal(back.restored.prompt.replacement.candidates.length,2);back.c.send('replace',{...x.meta(),revision:back.restored.revision,index:1});await receive(c,'battle_update');assert.equal(x.session.history.filter(h=>h.type==='turn').length,1);
});
test('post-attack special switching can reconnect and continue its existing generator',async t=>{
 const x=await fixture(t,{patch:b=>{const f=b.teams.player[0],id='fixture_pivot';f.base={...f.base,skillIds:[id]};b.skills.set(id,{skill_id:id,name:'検証交代',category:'status',attack_type:'none',element:'none',power:0,cost:0,priority:0,battle_effect1:'switch_after_attack',battle_effect_chance1:100});}});const p=await x.choices();submit(x.a,x,p.revision,{type:'move',moveId:'fixture_pivot'});submit(x.b,x,p.revision);const update=await receive(x.a,'battle_update');await receive(x.b,'battle_update');for(const c of [x.a,x.b])c.send('battle_ack',{battle_id:x.initial.battle_id,revision:update.revision});await x.a.next(p=>p.type==='battle_prompt'&&p.replacement);await x.disconnect(x.a,x.b);const back=await x.resume(x.a);back.c.send('replace',{...x.meta(),revision:back.restored.revision,index:1});await receive(back.c,'battle_update');assert.equal(x.session.battle.active.player,1);assert.equal(x.session.history.filter(h=>h.type==='turn').length,1);
});
test('grace expiry stops battle without inventing a winner and invalidates credentials',async t=>{
 const x=await fixture(t,{reconnectGraceMs:70});await x.choices();await x.disconnect(x.a,x.b);const stopped=await receive(x.b,'battle_stopped');assert.equal(stopped.reason,'reconnect_timeout');assert.equal(x.session.battle.winner,null);const c=await x.client();c.send('resume',{roomId:x.a.credential.roomId,token:x.a.credential.token});assert.equal((await receive(c,'error')).code,'INVALID_TOKEN');
});
test('both absent seats are cleaned up after expiry',async t=>{
 const x=await fixture(t,{reconnectGraceMs:70});await x.choices();await x.disconnect(x.a,x.b);x.b.ws.terminate();await once(x.b.ws,'close');await new Promise(r=>setTimeout(r,120));assert.equal(x.app.inspect().rooms,0);
});
test('explicit leave invalidates its token and preserves the existing safe stop',async t=>{
 const x=await fixture(t);await x.choices();const credential=x.a.credential;x.a.send('leave');await receive(x.a,'left');assert.equal((await receive(x.b,'battle_stopped')).reason,'leave');const c=await x.client();c.send('resume',{roomId:credential.roomId,token:credential.token});assert.equal((await receive(c,'error')).code,'INVALID_TOKEN');
});
test('decided victory is restored during final playback and after the result screen',async t=>{
 const x=await fixture(t,{patch:b=>{poisonKOs(b);for(const side of ['player','enemy'])for(const f of b.teams[side].slice(1)){f.hp=0;f.fainted=true;}}});const p=await x.choices();submit(x.a,x,p.revision);submit(x.b,x,p.revision);const update=await receive(x.a,'battle_update');await receive(x.b,'battle_update');assert.equal(x.session.battle.winner,'draw');await x.disconnect(x.a,x.b);let back=await x.resume(x.a);for(const c of [back.c,x.b])c.send('battle_ack',{battle_id:x.initial.battle_id,revision:back.restored.revision});assert.equal((await receive(back.c,'battle_finished')).result,'draw');await receive(x.b,'battle_finished');await x.disconnect(back.c,x.b);back=await x.resume(back.c);assert.equal(back.restored.result,'draw');assert.equal(back.restored.prompt.phase,'finished');assert.equal(x.session.battle.winner,'draw');
});


test('a token issued by a different server instance cannot be used after restart',async t=>{
 const original=await fixture(t),replacement=await fixture(t);await original.choices();await original.disconnect(original.a,original.b);const c=await replacement.client();c.send('resume',{roomId:original.a.credential.roomId,token:original.a.credential.token});assert.equal((await receive(c,'error')).code,'INVALID_TOKEN');assert.equal(replacement.session.history.length,0);
});
test('a connected-seat resume also rejects packets created before its new connection revision',async t=>{
 const x=await fixture(t),p=await x.choices(),back=await x.resume(x.a);assert.ok(back.restored.revision>p.revision);submit(x.b,x,p.revision);assert.equal((await receive(x.b,'error')).code,'STALE_REVISION');assert.equal(x.session.history.length,0);
});

test('history-based power resumes after a locked action without recounting executions or exposing history',async t=>{
 const id='fixture_reconnect_history',idle='fixture_reconnect_idle',x=await fixture(t,{patch:b=>{for(const side of ['player','enemy']){const f=b.teams[side][0];f.base={...f.base,skillIds:[id,idle],regen_value:0,energy_charge:0,evasion_percent:0};f.passive=null;f.passiveEffects=[];f.statuses=[];f.hp=f.maxHp=3000;}b.skills.set(id,{skill_id:id,name:'連続検証',category:'attack',attack_type:'physical',element:'none',power:20,cost:0,priority:9,hit_type:'sure_hit',power_rule:'consecutive_uses'});b.skills.set(idle,{skill_id:idle,name:'待受検証',category:'attack',attack_type:'physical',element:'none',power:1,cost:0,priority:-9});}});
 const accepted=[],resolve=x.session.resolveTurn;x.session.resolveTurn=actions=>{const result=resolve(actions);accepted.push(result);return result;};const p=await x.choices();submit(x.a,x,p.revision,{type:'move',moveId:id});submit(x.b,x,p.revision,{type:'move',moveId:idle});const update=await receive(x.a,'battle_update');await receive(x.b,'battle_update');assert.equal(accepted[0].events.find(e=>e.moveId===id).power,20);assert.ok(update.events.some(e=>e.type==='move'&&e.move==='連続検証'));for(const c of [x.a,x.b])c.send('battle_ack',{battle_id:x.initial.battle_id,revision:update.revision});const next=await x.a.next(p=>p.type==='battle_prompt'&&p.phase==='choice'&&p.turn===2);submit(x.a,x,next.revision,{type:'move',moveId:id});await x.a.next(p=>p.type==='battle_prompt'&&p.turn===2&&p.selected.self);const actor=x.session.battle.teams.player[0],before={...actor.moveExecutionHistory},rng=x.session.randomState();await x.disconnect(x.a,x.b);const back=await x.resume(x.a);assert.deepEqual({...actor.moveExecutionHistory},before);assert.deepEqual(x.session.randomState(),rng);assert.equal(actor.enteredTurn,1);assert.equal(back.restored.state.turn,2);assert.equal(back.restored.prompt.selected.self,true);privateSafe(back.restored);const other=await receive(x.b,'battle_restored');for(const key of ['moveExecutionHistory','enteredTurn','faintCountKnowledge'])assert.equal(JSON.stringify(other).includes('"'+key+'"'),false);submit(x.b,x,back.restored.revision,{type:'move',moveId:idle});const second=await receive(back.c,'battle_update');assert.equal(accepted[1].events.find(e=>e.moveId===id).power,30);assert.ok(second.events.some(e=>e.type==='move'&&e.move==='連続検証'));assert.equal(actor.moveExecutionHistory.consecutive,2);assert.equal(x.session.history.length,2);assert.equal(x.session.battle.turn,3);
});
