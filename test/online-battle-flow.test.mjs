import test from 'node:test';
import assert from 'node:assert/strict';
import {loadBattleAdapter} from '../server/battle-adapter.mjs';
import {BattleFlow} from '../server/battle-flow.mjs';
import {publicEvent} from '../server/public-event.mjs';
const adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds();
function make({patch,player=ids.slice(0,3),enemy=ids.slice(3,6),seed=90001}={}) {
 const session=adapter.createBattle({player,enemy,seed,captureFrames:true});patch?.(session.battle);
 const messages={player:[],enemy:[]},flow=new BattleFlow(adapter,session,'fixture_battle',(side,message)=>messages[side].push(message));
 const command=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:session.battle.turn,...extra});
 const ack=()=>{command('player','battle_ack');command('enemy','battle_ack');};
 const turn=(player={type:'move',moveId:'skill_000'},enemy={type:'move',moveId:'skill_000'})=>{command('player','action',{action:player});command('enemy','action',{action:enemy});};
 return {session,messages,flow,command,ack,turn};
}
const latest=(h,side='player',type='battle_update')=>h.messages[side].filter(m=>m.type===type).at(-1);
function deterministicTarget(b){for(const side of ['player','enemy']){const f=b.teams[side][0];f.base={...f.base,evasion_percent:0,regen_value:0};f.energy=7;}}
function fixtureMove(b,m){b.skills.set(m.skill_id,m);b.teams.player[0].base={...b.teams.player[0].base,skillIds:[m.skill_id]};}
const hit={skill_id:'fixture_hit',name:'検証攻撃',category:'attack',attack_type:'physical',element:'none',power:40,cost:0,priority:0};

test('first action stays private, cannot change, and does not advance the battle',()=>{
 const h=make();h.ack();const before=adapter.initialView(h.session,'player'),rng=h.session.randomState();h.command('player','action',{action:{type:'move',moveId:'skill_002'}});
 assert.deepEqual(adapter.initialView(h.session,'player'),before);assert.deepEqual(h.session.randomState(),rng);assert.equal(h.session.history.length,0);
 const other=latest(h,'enemy','battle_prompt');assert.equal(other.selected.opponent,true);assert.equal(JSON.stringify(other).includes('skill_002'),false);assert.equal(other.selected.self,false);
 assert.throws(()=>h.command('player','action',{action:{type:'move',moveId:'skill_000'}}),/ACTION_LOCKED/);
});
test('battle/turn/revision and action validation reject stale or forged inputs without consuming RNG',()=>{
 const h=make();h.ack();const rng=h.session.randomState();
 for(const patch of [{battle_id:'other'},{turn:0},{turn:99},{revision:99},{action:{type:'move',moveId:'missing'}},{action:{type:'move',moveId:'skill_002',damage:999}},{action:{type:'switch',index:99}},{action:{type:'wait'}}])assert.throws(()=>h.command('player','action',{action:{type:'move',moveId:'skill_000'},...patch}));
 assert.deepEqual(h.session.randomState(),rng);assert.equal(h.session.history.length,0);
});
test('both actions resolve once; next turn waits for BOTH playback acknowledgements',()=>{
 const h=make();h.ack();h.turn();assert.equal(h.session.history.length,1);assert.equal(h.flow.phase,'playback');const rev=h.flow.revision;
 assert.throws(()=>h.command('player','action',{action:{type:'move',moveId:'skill_000'}}),/WRONG_PHASE/);assert.equal(h.session.history.length,1);
 h.command('player','battle_ack');assert.equal(h.flow.phase,'playback');assert.throws(()=>h.command('player','battle_ack'),/DUPLICATE_ACK/);h.command('enemy','battle_ack');assert.equal(h.flow.phase,'choice');assert.equal(h.flow.revision,rev);
 const replay=adapter.replay(h.session.initial,h.session.history);assert.deepEqual(adapter.initialView(replay,'player'),adapter.initialView(h.session,'player'));
});
test('all event snapshots and logs omit opposing exact HP/EN, seed, and private bench details',()=>{
 const h=make({patch:b=>{deterministicTarget(b);fixtureMove(b,hit);}});h.ack();h.turn({type:'move',moveId:hit.skill_id});
 for(const side of ['player','enemy']){const p=latest(h,side);assert.ok(p.events.length>0);for(const state of [p.state,...p.events.map(e=>e.state)])for(const key of ['hp','maxHp','energy','maxEnergy','stats','skills','stages','base','passiveState','evasionPercent','energyCharge'])assert.equal(Object.hasOwn(state.opponent,key),false,key);
 const text=JSON.stringify(p);for(const key of ['actualDamage','decoyDamage','random','seed','history','powerRules','effectiveness'])assert.equal(text.includes('"'+key+'"'),false,key);}
 const safe=publicEvent({type:'residual',side:'enemy',actor:'相手',name:'毒',damage:123456},'player');assert.equal(JSON.stringify(safe).includes('123456'),false);
});
test('normal switching uses the existing engine and server-generated candidates',()=>{
 const h=make();h.ack();h.turn({type:'switch',index:1});assert.equal(h.session.battle.active.player,1);assert.ok(latest(h).events.some(e=>e.type==='switch'));h.ack();assert.equal(h.flow.phase,'choice');
});
test('simultaneous poison KOs keep the first replacement secret until the second is chosen',()=>{
 const h=make({patch:b=>{for(const side of ['player','enemy']){const f=b.teams[side][0];f.hp=1;f.statuses=[{definition:b.effects.get('poison'),turns:2}];}}});
 h.ack();h.turn();h.ack();assert.equal(h.flow.phase,'replacement');const first=h.session.battle.pendingSwitch.side,second=first==='player'?'enemy':'player',before=h.messages[second].filter(m=>m.type==='battle_update').length;
 assert.throws(()=>h.command(second,'replace',{index:1}),/ILLEGAL_REPLACEMENT/);h.command(first,'replace',{index:1});assert.equal(h.flow.phase,'replacement');assert.equal(h.messages[second].filter(m=>m.type==='battle_update').length,before);
 const prompt=latest(h,second,'battle_prompt'),hidden=h.session.battle.teams[first][1].base.character_id;assert.equal(JSON.stringify(prompt).includes(hidden),false);h.command(second,'replace',{index:1});assert.equal(h.flow.phase,'playback');assert.equal(h.session.battle.active.player,1);assert.equal(h.session.battle.active.enemy,1);assert.equal(h.session.battle.turn,2);h.ack();assert.equal(h.flow.phase,'choice');
});
test('charge reservation, release, and legal move restriction are shared with the core',()=>{
 const h=make({patch:b=>{deterministicTarget(b);const move=[...b.skills.values()].find(m=>b.battleEffects.get(m.battle_effect1)?.battle_effect_group==='charge');assert.ok(move);fixtureMove(b,move);}});h.ack();const move=h.session.battle.teams.player[0].base.skillIds[0];h.turn({type:'move',moveId:move});assert.equal(latest(h).state.self.charging,true);h.ack();const p=latest(h,'player','battle_prompt');assert.deepEqual(p.controls.actions,[{type:'move',moveId:move}]);h.turn({type:'move',moveId:move});assert.equal(latest(h).state.self.charging,false);
});
test('DNA sampling transforms after damage and projection reflects copied skills/appearance',()=>{
 const h=make({player:['character_035',...ids.filter(x=>x!=='character_035').slice(0,2)],patch:deterministicTarget});h.ack();h.turn({type:'move',moveId:'skill_092'});assert.ok(h.session.battle.teams.player[0].transform);assert.ok(latest(h).events.some(e=>e.type==='transformed'));assert.equal(latest(h).state.self.imageSrc,latest(h,'enemy').state.self.imageSrc);
});
test('Copen form and Quantum current-attribute image are projected from actual attack outcomes',()=>{
 const copen=make({enemy:['character_040',...ids.filter(x=>x!=='character_040').slice(0,2)],patch:b=>{deterministicTarget(b);fixtureMove(b,{...hit,power:20});b.teams.enemy[0].hp=Math.floor(b.teams.enemy[0].maxHp/2)+1;}});copen.ack();copen.turn({type:'move',moveId:hit.skill_id});assert.ok(latest(copen).events.some(e=>e.type==='form-changed'));assert.match(latest(copen).state.opponent.imageSrc,/character_040_true/);
 const quantum=make({player:['character_043',...ids.filter(x=>x!=='character_043').slice(0,2)],patch:deterministicTarget});quantum.ack();quantum.turn({type:'move',moveId:'skill_018'});assert.deepEqual(latest(quantum).state.self.elements,['thunder']);assert.match(latest(quantum).state.self.imageSrc,/character_043_thunder/);
});
test('status, continuing damage and shared fields use common effects rather than wire calculations',()=>{
 const h=make({patch:b=>{deterministicTarget(b);fixtureMove(b,{...hit,category:'status',attack_type:'none',power:0,effect1:'poison',effect_target1:'enemy',effect_chance1:100,battle_effect1:'field_sanctuary',battle_effect_chance1:100});}});h.ack();h.turn({type:'move',moveId:hit.skill_id});const update=latest(h);assert.ok(update.events.some(e=>e.type==='status-applied'));assert.ok(update.events.some(e=>e.type==='residual'));assert.ok(update.state.fields.self.some(f=>f.name==='聖域'));assert.ok(update.state.opponent.statuses.some(s=>s.id==='poison'));
});
test('post-attack switch pauses and resumes without a second turn execution',()=>{
 const h=make({patch:b=>{deterministicTarget(b);const effect=[...b.battleEffects.values()].find(e=>e.battle_effect_id==='switch_after_attack');assert.ok(effect);fixtureMove(b,{...hit,battle_effect1:effect.battle_effect_id,battle_effect_chance1:100});}});h.ack();h.turn({type:'move',moveId:hit.skill_id});h.ack();assert.equal(h.flow.phase,'replacement');h.command('player','replace',{index:2});assert.equal(h.session.battle.active.player,2);assert.equal(h.session.history.filter(c=>c.type==='turn').length,1);
});
test('final simultaneous KO preserves draw and rejects all later battle actions',()=>{
 const h=make({patch:b=>{for(const side of ['player','enemy'])for(const [i,f]of b.teams[side].entries()){if(i){f.hp=0;f.fainted=true;}else{f.hp=1;f.statuses=[{definition:b.effects.get('poison'),turns:2}];}}}});h.ack();h.turn();assert.equal(h.session.battle.winner,'draw');h.ack();assert.equal(h.flow.phase,'finished');assert.equal(latest(h,'player','battle_finished').result,'draw');assert.equal(latest(h,'enemy','battle_finished').result,'draw');assert.throws(()=>h.command('player','action',{action:{type:'move',moveId:'skill_000'}}),/BATTLE_FINISHED/);
});
test('disconnect safely aborts an outstanding turn without declaring a game winner',()=>{
 const h=make();h.ack();h.command('player','action',{action:{type:'move',moveId:'skill_000'}});h.flow.abort();assert.equal(h.session.history.length,0);assert.equal(h.session.battle.winner,null);assert.equal(h.flow.phase,'aborted');assert.equal(latest(h,'enemy','battle_stopped').reason,'disconnect');
});

test('a disconnect after the core has decided a winner preserves that outcome and final projection',()=>{
 const h=make({patch:b=>{for(const side of ['player','enemy'])for(const [i,f]of b.teams[side].entries()){if(i){f.hp=0;f.fainted=true;}else{f.hp=1;f.statuses=[{definition:b.effects.get('poison'),turns:2}];}}}});h.ack();h.turn();assert.equal(h.session.battle.winner,'draw');h.flow.abort('disconnect');assert.equal(h.flow.phase,'finished');assert.equal(latest(h,'player','battle_finished').result,'draw');assert.equal(latest(h,'player','battle_finished').state.self.hp,0);assert.equal(h.messages.player.some(m=>m.type==='battle_stopped'),false);
});
