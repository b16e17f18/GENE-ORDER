import {createRentalCatalog,readRentalTable} from '../server/rental-teams.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {loadBattleAdapter} from '../server/battle-adapter.mjs';
import {createRoomServer} from '../server/room-server.mjs';
import {rentalSetupModel,rentalSetupMarkup,rentalInspectMarkup} from '../online-rental.mjs';
import {csvDataVersion,CSV_PATHS} from '../online-data.mjs';
import training from '../training-data.js';
const {WebSocket}=createRequire(new URL('../server/package.json',import.meta.url))('ws');
const adapter=loadBattleAdapter(),catalog=adapter.lobbyCatalog(),elements=new Map(catalog.elements.map(e=>[e.id,e.name]));
const idsA=['B1','B2','B3'],idsB=['B4','B5','B6'];
const messageOf=packets=>JSON.stringify(packets.filter(p=>p.type==='room'));

test('rental data uses shared training stats and individual skills, reports invalid records without rewriting CSV',()=>{
 const c=adapter.rentals.member('B1'),p=adapter.rentals.profile('B1');assert.equal(c.individual_id,'B1');assert.deepEqual(c.skills.map(s=>s.id),p.skillIds);assert.equal(c.hp,p.hp);assert.ok(c.assistName);assert.ok(rentalInspectMarkup(c,elements).includes(c.assistName));assert.ok(p.formStatOverrides);for(const t of adapter.rentals.catalog()){assert.equal(t.formats.length>0,t.errors.length===0);if(t.errors.length)assert.throws(()=>adapter.rentals.team(t.id,'vs3'));}assert.deepEqual(adapter.rentals.catalog().find(t=>t.id==='team_B').formats,['vs3','vs6']);
 for(const [ids,lead]of [[['B1','B1','B2'],'B1'],[['B1','B2'],'B1'],[['B1','B2','C1'],'B1'],[idsA,'B6']])assert.throws(()=>adapter.rentals.selection('team_B',ids,lead,{format:'vs3'}));assert.throws(()=>adapter.rentals.team('bad','vs6'));
});
test('client hashes the training and equipment CSV bytes in the same order as the server',async()=>{assert.equal(await csvDataVersion(path=>readFileSync(new URL('../'+path,import.meta.url))),adapter.dataVersion);assert.ok(!CSV_PATHS.includes('./data/gene_order.csv'));for(const name of ['equipment','individual','team','gene_assist','learnset'])assert.ok(CSV_PATHS.includes('./data/'+name+'.csv'));});
test('rental import accepts legacy assist headers without changing IDs or powers',()=>{
 for(const key of ['gene_assist','individual']){
  const csv=readFileSync(new URL('../data/'+key+'.csv',import.meta.url),'utf8');
  const parse=text=>text.trim().split(/\r?\n/).map(row=>row.split(','));
  assert.deepEqual(readRentalTable(csv.replace('assist_id','order_id'),key,parse),readRentalTable(csv,key,parse));
 }
});
test('form stats are trained from form bases exactly once and retain individual moves',()=>{
 const session=adapter.createBattle({player:['character_040',...adapter.eligibleCharacterIds().filter(id=>id!=='character_040').slice(0,2)],enemy:adapter.eligibleCharacterIds().slice(3,6),seed:532}),f=session.battle.teams.player[0],base=f.base;
 const points={individual_id:'fixture_form',hp:'1',pa:'32',pd:'0',sa:'0',sd:'0',sp:'32',...Object.fromEntries(training.skillSlots.map((k,i)=>[k,base.skillIds[i]??'']))},assist=training.assistMultipliers('pa','sp'),trained=training.battleProfile(base,points,assist,f.formDefs),definition=f.formDefs.find(d=>d.form_id==='copen_true');
 assert.deepEqual(trained.formStatOverrides.copen_true,training.calculateStats({...base,...definition.overrides},points,assist));
 f.base=trained;f.maxHp=trained.hp;f.hp=Math.floor(f.maxHp/2)+1;f.statuses=[{definition:session.battle.effects.get('poison'),turns:3}];
 session.resolveTurn({player:{type:'move',moveId:'skill_000'},enemy:{type:'move',moveId:'skill_000'}});assert.equal(f.form.form_id,'copen_true');assert.equal(f.form.base.phy_atk,trained.formStatOverrides.copen_true.phy_atk);assert.equal(f.maxHp,trained.formStatOverrides.copen_true.hp);assert.deepEqual([...base.skillIds],trained.skillIds);assert.equal(f.base.equipment_id,undefined);
});
for(const format of ['vs3','vs6'])test(format+' formal same-team rental 3v3 completes with server-only stats and deterministic replay',()=>{
 const session=adapter.createBattle({format,rentalTeams:{player:'team_B',enemy:'team_B'},player:idsA,enemy:idsB,seed:6621});assert.equal(session.battle.teams.player.length,3);assert.equal(session.battle.teams.enemy.length,3);
 for(let turn=0;turn<400&&!session.battle.winner;turn++){
  if(session.battle.pendingSwitch){const p=session.battle.pendingSwitch;session.continueSwitch(p.side,p.candidates[0]);continue;}
  const choose=side=>{const actions=session.legalActions(side),moves=actions.filter(a=>a.type==='move'&&session.battle.skills.get(a.moveId).category==='attack');moves.sort((a,b)=>session.battle.skills.get(b.moveId).power-session.battle.skills.get(a.moveId).power);return moves[0]??actions.find(a=>a.type==='move')??actions[0];};
  session.resolveTurn({player:choose('player'),enemy:choose('enemy')});
 }
 assert.ok(session.battle.winner);const replay=adapter.replay(session.initial,session.history);assert.equal(replay.battle.winner,session.battle.winner);assert.deepEqual(replay.randomState(),session.randomState());for(const side of ['player','enemy'])assert.deepEqual(replay.battle.teams[side].map(f=>f.hp),session.battle.teams[side].map(f=>f.hp));
 const view=adapter.initialView(session,'player');assert.equal(Object.hasOwn(view,'opponentTeam'),false);assert.equal(Object.hasOwn(view.opponent,'stats'),false);
});
async function fixture(t,format,options={}){
 let session;const app=createRoomServer({...(options.clock?{clock:options.clock}:{}),heartbeatMs:1000000,allowedOrigins:['http://127.0.0.1:8000'],battleAdapter:{...adapter,createBattle(options){session=adapter.createBattle({...options,seed:6621});return session;}}});await app.listen(0);const clients=[];
 t.after(async()=>{for(const c of clients)c.ws.terminate();await app.close();});
 async function connect(){const ws=new WebSocket('ws://127.0.0.1:'+app.address().port+'/ws',{origin:'http://127.0.0.1:8000'}),queue=[],waiters=[],history=[],c={ws,seq:0,history,room:null,send(type,extra={}){options.beforeSend?.(type);ws.send(JSON.stringify({type,requestId:'x'+(++c.seq),...extra}));},next(test){const i=queue.findIndex(test);if(i>=0)return Promise.resolve(queue.splice(i,1)[0]);return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('timeout')),2500);waiters.push({test,resolve:p=>{clearTimeout(timer);resolve(p);}});});}};ws.on('error',()=>{});ws.on('message',raw=>{const p=JSON.parse(raw);history.push(p);if(p.type==='room')c.room=p;if(p.type==='resume_token')c.token=p;const i=waiters.findIndex(w=>w.test(p));if(i>=0)waiters.splice(i,1)[0].resolve(p);else queue.push(p);});clients.push(c);await once(ws,'open');await c.next(p=>p.type==='connected');return c;}
 const a=await connect(),b=await connect();a.send('create',{format});const room=await a.next(p=>p.type==='room'&&p.event==='created');await a.next(p=>p.type==='catalog');await a.next(p=>p.type==='resume_token');b.send('join',{code:room.code});await b.next(p=>p.type==='catalog');await b.next(p=>p.type==='resume_token');await a.next(p=>p.type==='room'&&p.event==='peer_joined');
 async function op(c,type,extra={},error){const revision=c.room.ownRental.revision;c.send(type,{dataVersion:adapter.dataVersion,setupRevision:revision,...extra});return c.next(error?p=>p.type==='error'&&p.code===error:p=>p.type==='room'&&p.ownRental?.revision===revision+1);}
 async function resume(c){c.ws.terminate();await new Promise(resolve=>setImmediate(resolve));const next=await connect();next.send('resume',{roomId:c.token.roomId,token:c.token.token});await next.next(p=>p.type==='room'&&p.event==='peer_reconnected');next.token=c.token;return next;}
 return {a,b,app,op,resume,connect,get session(){return session;}};
}
for(const format of ['vs3','vs6'])test(format+' room gates previews, locks choices, rejects forged data and restores preparation and battle',async t=>{
 // A 1 s UI input cadence plus 5 s playback/decision time, without real sleeps.
 let simulatedTime=100000;
 const clock={now:()=>simulatedTime,setTimeout,clearTimeout,setInterval,clearInterval};
 const x=await fixture(t,format,{clock,beforeSend:()=>{simulatedTime+=1000;}});let {a,b}=x;
 await x.op(a,'rental_team',{teamId:'unknown'},'INVALID_RENTAL');await x.op(a,'rental_team',{teamId:'team_B'});await x.op(b,'rental_team',{teamId:'team_B'});
 assert.equal('opponentPreview' in a.room,false);assert.equal('opponentPreview' in b.room,false);
 if(format==='vs6'){await x.op(a,'rental_lock');await x.op(a,'rental_selection',{ids:idsA},'WRONG_PHASE');assert.equal('opponentPreview' in a.room,false);await x.op(b,'rental_lock');await a.next(p=>p.type==='room'&&p.opponentPreview?.length===6);assert.equal(a.room.opponentPreview.length,6);await x.op(a,'rental_team',{teamId:'team_C'},'SELECTION_LOCKED');}
 a=await x.resume(a);assert.equal(a.room.ownRental.teamId,'team_B');
 await x.op(a,'rental_selection',{ids:['B1','B1','B2']},'INVALID_SELECTION');await x.op(a,'rental_selection',{ids:['B1','B2','C1']},'INVALID_SELECTION');await x.op(a,'rental_selection',{ids:idsA});await x.op(b,'rental_selection',{ids:idsB});a=await x.resume(a);assert.deepEqual(a.room.ownTeam.ids,idsA);assert.equal(a.room.ownRental.selectionLocked,false);await x.op(a,'rental_confirm');
 if(format==='vs3'){assert.equal('opponentPreview' in a.room,false);assert.equal(messageOf(b.history).includes('B1'),false);}
 await x.op(b,'rental_confirm');await a.next(p=>p.type==='room'&&p.opponentPreview?.length===(format==='vs3'?3:6));
 assert.ok(a.room.opponentPreview.every(c=>Object.keys(c).sort().join(',')==='character_id,elements,imageSrc,name'));
 await x.op(a,'rental_selection',{ids:['B1','B2','B4']},'SELECTION_LOCKED');await x.op(a,'rental_lead',{lead:'B6'},'INVALID_SELECTION');await x.op(a,'rental_lead',{lead:'B2'});await x.op(b,'rental_lead',{lead:'B4'});
 const rev=a.room.ownRental.revision;a.send('rental_lead',{lead:'B1',setupRevision:rev-1,dataVersion:adapter.dataVersion});await a.next(p=>p.type==='error'&&p.code==='STALE_SETUP');
 assert.equal(rentalSetupModel(a.room,catalog).canReady,true);const html=rentalSetupMarkup(a.room,catalog,elements);assert.match(html.selected,/先発/);assert.match(rentalInspectMarkup(adapter.rentals.member('B1'),elements),/最大HP/);
 const ready=c=>c.send('ready',{ready:true,dataVersion:adapter.dataVersion,setupRevision:c.room.ownRental.revision});ready(a);await a.next(p=>p.type==='room'&&p.ready[p.you]);assert.equal(x.session,undefined);ready(b);const initial=await a.next(p=>p.type==='battle_initial');await b.next(p=>p.type==='battle_initial');assert.equal(x.session.battle.teams.player.length,3);assert.equal(x.session.battle.teams.player[0].base.individual_id,'B2');assert.equal(initial.state.self.hp,x.session.battle.teams.player[0].hp);assert.equal('stats' in initial.state.opponent,false);
 const old=a;a=await x.resume(a);const restored=await a.next(p=>p.type==='battle_restored');assert.equal(restored.battle_id,initial.battle_id);assert.equal(a.room.ownRental.selectionLocked,true);assert.deepEqual(a.room.ownTeam.ids,idsA);assert.equal(a.room.ownTeam.lead,'B2');assert.notEqual(a.ws,old.ws);assert.equal(x.session.history.length,0);
 // Continue the actual WebSocket battle through replacements and victory.
 let revision=restored.revision,playback=true;
 const choose=side=>{const actions=x.session.legalActions(side),moves=actions.filter(a=>a.type==='move'&&x.session.battle.skills.get(a.moveId).category==='attack');moves.sort((a,b)=>x.session.battle.skills.get(b.moveId).power-x.session.battle.skills.get(a.moveId).power);return moves[0]??actions.find(a=>a.type==='move')??actions[0];};
 for(let step=0;step<180;step++){
  simulatedTime+=5000;
  if(playback){for(const c of [a,b])c.send('battle_ack',{battle_id:initial.battle_id,revision});}
  if(x.session.battle.winner){const done=await a.next(p=>p.type==='battle_finished');const other=await b.next(p=>p.type==='battle_finished');assert.ok(['win','lose','draw'].includes(done.result));assert.notEqual(done.result,other.result);break;}
  const prompt=await a.next(p=>p.type==='battle_prompt'&&p.revision>=revision&&['choice','replacement'].includes(p.phase)&&!p.selected?.self);
  revision=prompt.revision;
  if(prompt.phase==='replacement'){const pending=x.session.battle.pendingSwitch,c=pending.side==='player'?a:b;c.send('replace',{battle_id:initial.battle_id,revision,turn:x.session.battle.turn,index:pending.candidates[0]});}
  else {const turn=x.session.battle.turn;for(const [c,side]of [[a,'player'],[b,'enemy']])c.send('action',{battle_id:initial.battle_id,revision,turn,action:choose(side)});}
  const update=await a.next(p=>p.type==='battle_update'&&p.revision>revision||p.type==='battle_prompt'&&p.phase==='replacement'&&p.revision>revision);
  await b.next(p=>p.type===update.type&&p.revision===update.revision);revision=update.revision;playback=update.type==='battle_update';
 }
 assert.ok(x.session.battle.winner);
 a.send('leave');await a.next(p=>p.type==='left');b.send('leave');await b.next(p=>p.type==='left');
 a.send('create',{format:format==='vs3'?'vs6':'vs3'});const fresh=await a.next(p=>p.type==='room'&&p.event==='created');
 assert.equal(fresh.ownRental.teamId,null);assert.equal(fresh.ownRental.selectionLocked,false);
 assert.equal([...a.history,...b.history].some(p=>p.type==='error'&&p.code==='RATE_LIMIT'),false,'ordinary input pacing must permit play and next-room creation');
});


test('leaving a committed preparation resets all rental locks before a different format is created',async t=>{
 const x=await fixture(t,'vs3'),{a,b}=x;
 await x.op(a,'rental_team',{teamId:'team_B'});await x.op(a,'rental_selection',{ids:idsA});await x.op(a,'rental_confirm');
 a.send('leave');await a.next(p=>p.type==='left');b.send('leave');await b.next(p=>p.type==='left');
 a.send('create',{format:'vs6'});const fresh=await a.next(p=>p.type==='room'&&p.event==='created');
 assert.equal(fresh.format,'vs6');assert.equal(fresh.ownRental.teamId,null);assert.equal(fresh.ownRental.teamLocked,false);assert.equal(fresh.ownRental.selectionLocked,false);assert.equal(fresh.ownRental.revision,0);assert.deepEqual(fresh.ownTeam.ids,[]);
});

test('rental operations reject foreign fields and mismatched data versions without changing the selection',async t=>{
 const x=await fixture(t,'vs6'),{a}=x,revision=a.room.ownRental.revision;
 a.send('rental_team',{teamId:'team_B',setupRevision:revision,dataVersion:adapter.dataVersion,stats:{phy_atk:9999},player:'guest'});await a.next(p=>p.type==='error'&&p.code==='INVALID_MESSAGE');
 a.send('rental_team',{teamId:'team_B',setupRevision:revision,dataVersion:'wrong'});await a.next(p=>p.type==='error'&&p.code==='DATA_MISMATCH');assert.equal(a.room.ownRental.revision,revision);assert.equal(a.room.ownRental.teamId,null);
 await x.op(a,'rental_confirm',{},'WRONG_PHASE');
});


function catalogFixture(patch=()=>{}){
 const character={character_id:'fixture',name:'Fixture',hp:100,phy_atk:100,phy_def:100,sp_atk:100,sp_def:100,speed:100,energy_charge:1,regen_value:10,element_1:'fire',element_2:null,skillIds:['move']};
 const tables={gene_assist:[{assist_id:'neutral',name:'調和',...training.assistMultipliers('','')}],learnset:[{character_id:'fixture',skill_id:'move',phase:'1'}],individual:Array.from({length:6},(_,i)=>({individual_id:'i'+i,character_id:'fixture',assist_id:'neutral',skill1:'move',...Object.fromEntries(training.stats.map(k=>[k,'0']))})),team:[{team_id:'fixture_team',name:'Fixture',description:'',...Object.fromEntries(training.teamSlots.map((k,i)=>[k,'i'+i]))}]};patch(tables);
 return createRentalCatalog(tables,{characters:new Map([['fixture',character]]),skills:new Map([['move',{name:'Move',power:10,cost:1,category:'attack',attack_type:'physical',element:'fire'}]]),forms:new Map(),passives:new Map(),characterIssue:()=>'',moveIssue:()=>false,grade:()=>({letter:'D',color:'#ffffff'})});
}
for(const [name,patch,field]of [
 ['unknown character',t=>t.individual[0].character_id='missing','character_id'],['unknown skill',t=>t.individual[0].skill1='missing','skill1'],['duplicate skills',t=>t.individual[0].skill2='move','skill2'],['invalid allocation',t=>t.individual[0].pa='33','points'],['invalid assist',t=>t.individual[0].assist_id='missing','assist_id'],['unknown team member',t=>t.team[0].individual1='missing','members'],['duplicate member',t=>t.team[0].individual2='i0','members'],
])test('rental validation rejects '+name,()=>{const result=catalogFixture(patch);assert.ok(result.issues.some(issue=>issue.field===field));assert.equal(result.catalog()[0].formats.length,0);});
test('VS3 allows 3 through 6 members; VS6 requires 6, and different individuals of one character remain distinct',()=>{
 for(const count of [3,4,5,6]){const result=catalogFixture(t=>{for(let i=count;i<6;i++)t.team[0][training.teamSlots[i]]='';});assert.deepEqual(result.catalog()[0].formats,count===6?['vs3','vs6']:['vs3']);assert.deepEqual(result.selection('fixture_team',['i0','i1','i2'],'i1',{format:'vs3'}),['i1','i0','i2']);if(count!==6)assert.throws(()=>result.team('fixture_team','vs6'));}
});
