import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const ctx = vm.createContext({ document: { addEventListener() {} } });
for (const file of ['data-validation.js','passive.js','battle-core.js','battle-ai.js','bgm.js','dialogue-manager.js','app.js']) vm.runInContext(read(file), ctx, { filename: file });
const get = name => vm.runInContext(name, ctx);
const go = get('geneOrderBattle'), ai = get('geneOrderAI');
const rows = name => get('rowsFromCsv')(read('data/' + name + '.csv'));
const elements = get('masterIdLookup')(rows('element'), 'element_id');
const chart = new Map();
for (const r of rows('element_effectiveness')) { if (!chart.has(r.attack_element)) chart.set(r.attack_element,new Map()); chart.get(r.attack_element).set(r.defense_element,Number(r.multiplier)); }
const effects = new Map(rows('effect').map(r => [r.effect_id,get('normalizeEffect')(r)]));
const defenses = new Map(rows('battle_effect').map(r => [r.battle_effect_id,get('normalizeBattleEffect')(r)]));
const powerRules = new Map();
for(const row of rows('power_rule').map(get('normalizePowerRule'))) { if(!powerRules.has(row.power_rule_group))powerRules.set(row.power_rule_group,[]);powerRules.get(row.power_rule_group).push(row); }
const skills = new Map(rows('skill').filter(r => r.name).map(r => [r.skill_id,get('normalizeSkill')(r,elements)]));
const types = get('geneOrderPassives.readTypes')(rows('passive_type'));
const statusIds = get('geneOrderStatusIds')([...effects.values()]);
const passives = new Map(rows('passive').filter(r => r.name).map(r => [r.passive_id,get('geneOrderPassives.normalize')(r,elements,statusIds,types)]));
Object.assign(get('state'), { effects, battleEffects: defenses, skills, passives });
const strike = { skill_id: 'attack',name:'Attack',category:'attack',attack_type:'physical',element:'none',element2:null,power:80,cost:2,priority:0,hit_type:'normal' };
const wait = { type:'wait' }, use = id => ({ type:'move',moveId:id });
const base = (o={}) => ({ character_id:'test',name:'Test',hp:200,phy_atk:120,phy_def:100,sp_atk:160,sp_def:100,speed:120,regen_value:0,energy_charge:0,element_1:'none',element_2:null,skillIds:['attack'],...o });
function make({moves=[strike],player,enemy,random=()=>.99,...other}={}) {
  return go.createBattle({effects,battleEffects:defenses,passives,powerRules,skills:new Map(moves.map(m=>[m.skill_id,m])),effectiveness:chart,
    player:player??[base({skillIds:moves.map(m=>m.skill_id)})],enemy:enemy??[base({character_id:'target',name:'Target',hp:2000})],random,...other});
}
const active = (b,s='player') => go.activeFighter(b,s);
const attach = (fighter,id,turns=effects.get(id).turn,patch={}) => fighter.statuses.push({definition:{...effects.get(id),...patch},turns});
const round = b => go.resolveTurn(b,{player:wait,enemy:wait});
const statusMove = id => ({ ...strike,skill_id:'give-'+id,name:id,category:'status',power:0,cost:0,effect1:id,effect_target1:'enemy',effect_chance1:100 });








const stats=['phy_atk','phy_def','sp_atk','sp_def','speed'];
const gp=get('geneOrderPassives'), contract=get('geneOrderInstantEffects');
const snap=v=>JSON.stringify(v,(_,x)=>Object.prototype.toString.call(x)==='[object Map]'?[...x]:x);
const cureIds=['poison','burn','paralysis','frostbite','sleep'];
const move=(id,target='self',patch={})=>({...statusMove(id),skill_id:'instant_'+id+'_'+target,effect_target1:target,priority:2,...patch});
const cast=(b,m,side='player')=>go.resolveTurn(b,{[side]:use(m.skill_id),[side==='player'?'enemy':'player']:wait});
const makeMove=(m,options={})=>make({moves:[m,strike,skills.get('skill_000')],...options});
const addEffect=(b,id,patch)=>{b.effects=new Map(b.effects);b.effects.set(id,{...effects.get(id),...patch});return b.effects.get(id)};
const attachTrait=(f,type,target='all',condition='')=>{const p=gp.normalize({passive_id:'fixture',name:'fixture',passive_type1:type,target_id1:target,value1:'1',condition1:condition},elements,statusIds,types);assert.equal(p.status,'implemented');f.passive=p;f.passiveEffects=p.effects;};



const recovery=get('geneOrderRecoveryEffects');
function board(moves,options={}){return make({moves,player:[base({hp:2000,skillIds:moves.map(m=>m.skill_id)})],enemy:[base({character_id:'other',name:'Other',hp:2000,skillIds:moves.map(m=>m.skill_id)})],...options});}
function mod(f,id,turn=1,patch={}){const p=go.previewRecoveryModifier(f,{...effects.get(id),...patch},turn);f.timedEffects=p.fighter.timedEffects;return p;}
function trait(f,type,target,value,condition=''){const p=gp.normalize({passive_id:'fixture',name:'fixture',passive_type1:type,target_id1:target,value1:String(value),condition1:condition},elements,statusIds,types);assert.equal(p.status,'implemented',JSON.stringify(p.issues));f.passive=p;f.passiveEffects=p.effects;}
const healMove=()=>move('bf_heal_half','self');

test('recovery definitions and formal skill references validate under the existing 17-column schema',()=>{
 assert.equal(Object.keys(rows('effect')[0]).length,17);const ids=['hp_recovery_50','hp_recovery_0','hp_recovery_150','hp_recovery_200','status_transfer_all',...cureIds.map(id=>'status_transfer_'+id),'self_damage_25'];
 for(const id of ids){assert.ok(recovery.spec(effects.get(id)));assert.equal(recovery.issues(effects.get(id),[...effects.values()]).length,0);}
 for(const m of skills.values())for(const slot of go.moveEffects(m).filter(slot=>ids.includes(slot.id))){const definition=effects.get(slot.id);assert.ok(definition,m.skill_id);assert.ok(recovery.spec(definition));assert.ok(['self','enemy'].includes(slot.target));assert.ok(Number.isFinite(slot.chance)&&slot.chance>=0&&slot.chance<=100);if(definition.effect_group==='status_transfer')assert.equal(slot.target,'enemy');if(definition.effect_group==='self_damage')assert.equal(slot.target,'self');}
});
for(const [id,factor]of [['hp_recovery_50',.5],['hp_recovery_0',0],['hp_recovery_150',1.5],['hp_recovery_200',2]])test('skill HP recovery '+id+' matches pure preview and actual delta',()=>{
 const m=healMove(),b=board([m]),f=active(b);f.hp=100;mod(f,id);const before=snap(b),p=go.previewDamage(b,'player',m);assert.equal(snap(b),before);const expected=Math.floor(Math.floor(f.maxHp*effects.get('bf_heal_half').damage_value/100)*factor);cast(b,m);assert.equal(f.hp,Math.min(f.maxHp,100+expected));assert.equal(f.hp,p.actorHp);assert.equal(f.energy,go.START_ENERGY);
});
test('multiplier clamps at max HP, never damages, retains source floor rounding and supports future field multiplier',()=>{
 const b=board([strike]),f=active(b);f.hp=1;mod(f,'hp_recovery_150');assert.equal(go.hpRecoveryAmount(f,3),4);assert.equal(go.hpRecoveryAmount(f,3,{externalMultiplier:2}),9);assert.equal(go.hpRecoveryAmount(f,-3),0);assert.equal(go.hpRecoveryAmount(f,0),0);f.hp=f.maxHp-1;assert.equal(go.hpRecoveryAmount(f,3),1);f.hp=f.maxHp;assert.equal(go.hpRecoveryAmount(f,3),0);mod(f,'hp_recovery_0');assert.equal(go.hpRecoveryAmount(f,100),0);
});
for(const id of ['hp_recovery_50','hp_recovery_0','hp_recovery_200'])test('HP draining attack obeys '+id+' without changing outgoing damage',()=>{
 const m={...strike,cost:0,effect1:'bf_drain_50',effect_target1:'self',effect_chance1:100},b=board([m]),f=active(b);f.hp=100;const damage=go.previewDamage(b,'player',m).actualDamage;mod(f,id);const p=go.previewDamage(b,'player',m);assert.equal(p.actualDamage,damage);const delta=p.hpEffects.find(e=>e.kind==='drain')?.delta??0;cast(b,m);assert.equal(f.hp,100+delta);assert.equal(delta,Math.floor(Math.floor(damage*effects.get('bf_drain_50').damage_value/100)*effects.get(id).damage_value));
});
test('damage-lifesteal passive and absorption guard use the shared HP multiplier',()=>{
 const m={...strike,cost:0},b=board([m]),f=active(b);trait(f,'damage_lifesteal','all',.5);f.hp=100;mod(f,'hp_recovery_200');const p=go.previewDamage(b,'player',m);cast(b,m);assert.equal(f.hp,p.actorHp);assert.equal(p.lifestealHeal,Math.floor(p.actualDamage*.5)*2);
 const water={...m,element:'water'},c=board([water]),target=active(c,'enemy');target.hp=100;mod(target,'hp_recovery_0');target.defenses.set('absorb',{id:'absorb',definition:defenses.get('bf_water_absorb_guard'),starts:1,expires:4});const prediction=go.previewDamage(c,'player',water);assert.equal(prediction.reason,'absorbed');assert.equal(prediction.actualHeal,0);cast(c,water);assert.equal(target.hp,100);
});
test('normal-switch healing is modified before existing switch cleanup, then modifier is removed',()=>{
 const m=healMove(),b=board([m],{player:[base({hp:2000,skillIds:[m.skill_id]}),base({character_id:'bench'})]}),f=active(b);trait(f,'on_switch_out_heal','hp',.2);f.hp=100;mod(f,'hp_recovery_50');go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(f.hp,300);assert.equal(f.timedEffects.size,0);
});
test('three natural recoveries use the modifier including its final turn, then base recovery resumes',()=>{
 const m=move('hp_recovery_200'),b=board([m],{player:[base({hp:2000,regen_value:7,skillIds:[m.skill_id]})]}),f=active(b);f.hp=100;cast(b,m);assert.equal(f.hp,114);round(b);assert.equal(f.hp,128);const out=round(b);assert.equal(f.hp,142);assert.equal(f.timedEffects.size,0);assert.equal(out.events.filter(e=>e.type==='effect-expired'&&e.name===effects.get('hp_recovery_200').name).length,1);round(b);assert.equal(f.hp,149);
});
test('same ID refresh and different ID replacement retain only one recovery modifier',()=>{
 const a=move('hp_recovery_50'),z=move('hp_recovery_0'),b=board([a,z]),f=active(b);cast(b,a);round(b);cast(b,a);assert.equal(f.timedEffects.size,1);assert.equal([...f.timedEffects.values()][0].expires-b.turn,2);cast(b,z);assert.equal(f.timedEffects.size,1);assert.equal([...f.timedEffects.keys()][0],'hp_recovery_0');
});
test('modifier can target enemy and does not affect EN recovery or ordinary guard effects',()=>{
 const m=move('hp_recovery_0','enemy',{effect2:'bf_heal_en',effect_target2:'enemy',effect_chance2:100}),b=board([m]),f=active(b,'enemy');f.energy=0;cast(b,m);assert.equal(f.energy,effects.get('bf_heal_en').damage_value);assert.equal(go.hpRecoveryEffects(f).length,1);assert.equal(go.hpRecoveryEffects(active(b)).length,0);
});
test('new modifier and healing preserve slot order in forecast and actual',()=>{
 for(const order of [['hp_recovery_0','bf_heal_half'],['bf_heal_half','hp_recovery_0']]){const m=move(order[0],'self',{effect2:order[1],effect_target2:'self',effect_chance2:100}),b=board([m]),f=active(b);f.hp=100;const p=go.previewDamage(b,'player',m);cast(b,m);assert.equal(f.hp,p.actorHp);assert.equal(f.hp,order[0]==='hp_recovery_0'?100:1100);}
});
test('heal_block still forbids direct healing moves but not applying modifiers or attack draining',()=>{
 const heal=healMove(),modifier=move('hp_recovery_200'),drain={...strike,cost:0,effect1:'bf_drain_50',effect_target1:'self',effect_chance1:100},b=board([heal,modifier,drain]);trait(active(b,'enemy'),'heal_block','hp',1);active(b).hp=100;assert.match(go.checkAction(b,'player',use(heal.skill_id)),/回復技/);assert.equal(go.checkAction(b,'player',use(modifier.skill_id)),'');assert.equal(go.checkAction(b,'player',use(drain.skill_id)),'');
});
for(const id of cureIds)test('individual '+id+' transfers remaining duration and restores source modifiers',()=>{
 const m=move('status_transfer_'+id,'enemy'),b=board([m]),actor=active(b),target=active(b,'enemy');attach(actor,id,2);const before=snap(b),p=go.previewStatusTransfer(actor,target,effects.get('status_transfer_'+id));assert.equal(snap(b),before);assert.equal(p.moved.length,1);assert.equal(p.actor.statuses.length,0);assert.equal(p.defender.statuses[0].turns,2);
 if(id==='sleep'){actor.statuses=[];Object.assign(m,{effect1:'sleep',effect_target1:'self',effect2:'status_transfer_sleep',effect_target2:'enemy',effect_chance2:100});}const out=cast(b,m);assert.equal(actor.statuses.length,0);const event=out.events.find(e=>e.type==='status-transferred');assert.equal(event.turns,id==='sleep'?effects.get('sleep').turn:2);assert.equal(target.statuses[0].turns,event.turns-1);assert.equal(go.statusStatMultiplier(actor,'phy_atk'),1);assert.equal(go.statusStatMultiplier(actor,'sp_atk'),1);assert.equal(go.actionFailureChance(actor),0);
});
test('all-status transfer decides each separately: duplicate, innate immunity, prevention and success',()=>{
 const m=move('status_transfer_all','enemy'),b=board([m]),actor=active(b),target=active(b,'enemy');for(const id of ['poison','burn','paralysis','frostbite'])attach(actor,id,4);attach(target,'poison',2);trait(target,'status_immunity','burn',1);target.timedEffects=go.previewProtectionEffect(target,effects.get('status_prevent_paralysis'),b.turn).fighter.timedEffects;
 const p=go.previewDamage(b,'player',m),out=cast(b,m);assert.deepEqual(Array.from(actor.statuses,s=>s.definition.effect_id),['poison','burn','paralysis']);assert.deepEqual(Array.from(target.statuses,s=>s.definition.effect_id),['poison','frostbite']);assert.equal(target.statuses.find(s=>s.definition.effect_id==='poison').turns,1);assert.equal(target.statuses.find(s=>s.definition.effect_id==='frostbite').turns,3);assert.equal(p.actorAfter.statuses.length,3);assert.equal(p.targetAfter.statuses.length,2);assert.equal(out.events.filter(e=>e.type==='status-transferred').length,1);
});
test('no matching source status causes no transfer or cure events',()=>{const m=move('status_transfer_poison','enemy'),b=board([m]);attach(active(b),'burn');const out=cast(b,m);assert.equal(active(b).statuses.length,1);assert.equal(out.events.some(e=>e.type==='status-transferred'||e.type==='status-cured'||e.type==='status-transfer-failed'),false);});
test('recipient on-status passives fire once on a successful transfer',()=>{
 const m=move('status_transfer_poison','enemy'),b=board([m]);trait(active(b,'enemy'),'on_status_stat_stage','pa',2,'all');attach(active(b),'poison',3);cast(b,m);assert.equal(active(b,'enemy').stages.phy_atk,2);assert.equal(active(b).statuses.length,0);
});
for(const reason of ['dodge','immune','decoy','status-block'])test('transfer follows common attack/status gates: '+reason,()=>{
 const m=move('status_transfer_poison','enemy',{category:reason==='status-block'?'status':'attack',attack_type:'physical',power:20,element:reason==='immune'?'earth':'none'}),b=board([m],{enemy:[base({hp:2000,element_1:reason==='immune'?'wind':'none'})]});attach(active(b),'poison',4);const target=active(b,'enemy');if(reason==='dodge')target.dodgeActive=true;if(reason==='decoy')target.decoy={hp:1000,maxHp:1000};if(reason==='status-block')trait(target,'hostile_status_move_immunity','none',1);cast(b,m);assert.equal(active(b).statuses.length,1);assert.equal(target.statuses.length,0);
});
for(const reason of ['normal','dodge','immune','decoy'])test('max-HP self damage applies after executed attack even for '+reason,()=>{
 const m={...strike,cost:0,power:20,element:reason==='immune'?'earth':'none',effect1:'self_damage_25',effect_target1:'self',effect_chance1:100},b=board([m],{enemy:[base({hp:2000,element_1:reason==='immune'?'wind':'none'})]}),actor=active(b),target=active(b,'enemy');if(reason==='dodge')target.dodgeActive=true;if(reason==='decoy')target.decoy={hp:1000,maxHp:1000};mod(actor,'hp_recovery_0');actor.halfGuard=100;const hp=actor.hp,p=go.previewDamage(b,'player',m),out=cast(b,m);assert.equal(hp-actor.hp,500);assert.equal(actor.hp,p.actorHp);assert.equal(out.events.find(e=>e.type==='self-damage').damage,500);
});
test('self damage can KO, and KO on both sides follows existing draw logic',()=>{
 const m=move('self_damage_25','self'),b=board([m]);addEffect(b,'self_damage_25',{damage_value:150});const out=cast(b,m);assert.equal(active(b).fainted,true);assert.equal(b.winner,'enemy');assert.equal(out.events.filter(e=>e.type==='faint'&&e.side==='player').length,1);
 const hit={...strike,cost:0,power:99999,effect1:'self_damage_25',effect_target1:'self',effect_chance1:100},c=board([hit]);addEffect(c,'self_damage_25',{damage_value:100});active(c,'enemy').hp=1;cast(c,hit);assert.equal(c.winner,'draw');
});
test('failed action, insufficient EN and zero proc chance do not self damage',()=>{
 for(const reason of ['sleep','energy','chance']){const m=move('self_damage_25','self',{cost:reason==='energy'?7:0,effect_chance1:reason==='chance'?0:100}),b=board([m]),f=active(b);if(reason==='sleep')attach(f,'sleep');const hp=f.hp;if(reason==='energy'){assert.throws(()=>cast(b,m),/EN/);assert.equal(f.hp,hp);continue;}const out=cast(b,m);assert.equal(f.hp,hp);assert.equal(out.events.some(e=>e.type==='self-damage'),false);}
});
for(const [id,patch]of [['hp_recovery_50',{damage_value:-.5}],['hp_recovery_50',{turn:0}],['hp_recovery_50',{target_stat:'en'}],['status_transfer_all',{target_stat:'missing_status'}],['status_transfer_all',{turn:3}],['self_damage_25',{damage_value:-5}],['self_damage_25',{target_stat:'en'}]])test('rejects invalid recovery definition '+JSON.stringify(patch),()=>{const m=move(id,id==='self_damage_25'?'self':'enemy'),b=board([m]),d=addEffect(b,id,patch);assert.ok(recovery.issues(d,[...b.effects.values()]).length);assert.ok(go.moveAvailability(m,b).issues.length);});
test('transfer must target enemy and self damage must target self',()=>{for(const [id,target]of [['status_transfer_all','self'],['self_damage_25','enemy']]){const m=move(id,target),b=board([m]);assert.ok(go.moveAvailability(m,b).issues.length);}});


test('max-HP self damage triggers Copen form change and HP-difference gain bypasses recovery nullification',()=>{
 const fd=get('geneOrderFormData'),forms=new Map(rows('form').map(fd.normalize).map(f=>[f.form_id,{...f,...Object.fromEntries(fd.skillColumns.map(key=>[key,'']))}]));
 const species=get('masterIdLookup')(rows('species'),'species_id'),raw=rows('character').find(r=>r.character_id==='character_040'),character=get('normalizeCharacter')(raw,elements,species),m=move('self_damage_25','self');character.skillIds=[m.skill_id];const b=board([m],{player:[character],forms}),f=active(b),originalHp=f.maxHp;addEffect(b,'self_damage_25',{damage_value:60});mod(f,'hp_recovery_0');const preview=go.previewDamage(b,'player',m),out=cast(b,m);assert.ok(out.events.some(e=>e.type==='form-changed'));assert.equal(f.form.form_id,'copen_true');assert.ok(f.maxHp>originalHp);assert.equal(out.events.find(e=>e.type==='self-damage').damage,Math.floor(originalHp*.6));assert.equal(f.hp,preview.actorHp);assert.ok(preview.formHpGain>0);assert.equal(f.hp,originalHp-Math.floor(originalHp*.6)+preview.formHpGain);
});
test('AI uses modified healing and status-transfer outcomes without state changes or RNG use',()=>{
 for(const id of ['hp_recovery_50','hp_recovery_200','status_transfer_all']){const m=move(id,id==='status_transfer_all'?'enemy':'self'),heal=healMove(),b=board([m,heal]);active(b).hp=400;if(id==='status_transfer_all')attach(active(b),'poison',4);let calls=0;b.random=()=>{calls++;return .99};const before=snap(b),p=go.previewDamage(b,'player',m),candidate=ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).find(c=>c.action.moveId===m.skill_id);assert.ok(candidate);assert.ok(Number.isFinite(candidate.score));assert.equal(snap(b),before);assert.equal(calls,0);cast(b,m);assert.equal(active(b).statuses.length,p.actorAfter.statuses.length);assert.equal(active(b,'enemy').statuses.length,p.targetAfter.statuses.length);assert.equal(go.hpRecoveryEffects(active(b)).length,go.hpRecoveryEffects(p.actorAfter).length);}
});
test('AI healing forecast and natural recovery use the same modifier as live damage effects',()=>{
 const m=healMove(),b=board([m],{player:[base({hp:2000,regen_value:7,skillIds:[m.skill_id]})]}),f=active(b);f.hp=100;mod(f,'hp_recovery_50');const p=go.previewDamage(b,'player',m),ending=go.previewTurnEndRecovery(p.actorAfter??f,p.actorHp,{turn:b.turn});cast(b,m);assert.equal(f.hp,ending.hp);
});
test('server projection and reconnect restore modified recovery, transferred status and self damage safely',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),{BattleFlow}=await import('../server/battle-flow.mjs'),{onlineInspectMarkup}=await import('../online-battle-markup.mjs');const adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds(),session=adapter.createBattle({player:ids.slice(0,3),enemy:ids.slice(3,6),seed:39111,captureFrames:true}),battle=session.battle;
 const m=move('hp_recovery_50','self',{skill_id:'fixture_recovery_network',priority:9,effect2:'status_transfer_poison',effect_target2:'enemy',effect_chance2:100,effect3:'self_damage_25',effect_target3:'self',effect_chance3:100});battle.skills=new Map(battle.skills);battle.skills.set(m.skill_id,m);
 for(const side of ['player','enemy']){const f=battle.teams[side][battle.active[side]];f.base={...f.base,skillIds:[m.skill_id,'skill_000'],regen_value:0,energy_charge:0};f.passive=null;f.passiveEffects=[];f.statuses=[];f.energy=7;}const actor=battle.teams.player[battle.active.player];actor.statuses.push({definition:battle.effects.get('poison'),turns:4});const oldHp=actor.hp;
 const packets=[],flow=new BattleFlow(adapter,session,'fixture_recovery',(side,packet)=>packets.push({side,packet}));const command=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:battle.turn,...extra});command('player','battle_ack');command('enemy','battle_ack');command('player','action',{action:use(m.skill_id)});command('enemy','action',{action:use('skill_000')});assert.equal(flow.phase,'playback');assert.equal(actor.statuses.length,0);assert.equal(oldHp-actor.hp,Math.floor(actor.maxHp*.25));flow.setPaused(true);
 for(const side of ['player','enemy']){const restored=flow.restore(side);assert.deepEqual(restored.state,adapter.initialView(session,side));assert.equal(restored.ackRequired,true);assert.equal(restored.paused,true);const subject=side==='player'?restored.state.self:restored.state.opponent;assert.equal(subject.recoveryModifiers[0].turns,2);assert.match(onlineInspectMarkup(subject,side==='player','無'),/HP回復量/);assert.match(onlineInspectMarkup(subject,side==='player','無'),/2ターン/);for(const key of ['hp','maxHp','energy','stats','skillIds','seed'])assert.equal(Object.hasOwn(restored.state.opponent,key),false);const packet=packets.find(p=>p.side===side&&p.packet.type==='battle_update').packet;assert.ok(packet.events.some(e=>e.type==='status-transferred'));const hurt=packet.events.find(e=>e.type==='self-damage');assert.ok(hurt);assert.equal(Object.hasOwn(hurt,'damage'),false);assert.equal(Object.hasOwn(hurt,'seed'),false);}
});
test('zero self-damage is a no-op and modified recovery is removed on ordinary switch',()=>{
 const m=move('self_damage_25','self'),b=board([m],{player:[base({hp:2000,skillIds:[m.skill_id]}),base({character_id:'bench'})]}),f=active(b);addEffect(b,'self_damage_25',{damage_value:0});const hp=f.hp;assert.equal(cast(b,m).events.some(e=>e.type==='self-damage'),false);assert.equal(f.hp,hp);mod(f,'hp_recovery_0',b.turn);go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(go.hpRecoveryEffects(f).length,0);assert.equal(go.hpRecoveryEffects(active(b)).length,0);
});


test('all five statuses including sleep transfer independently with their original remaining turns in a pure query',()=>{
 const b=board([strike]),actor=active(b),target=active(b,'enemy');cureIds.forEach((id,i)=>attach(actor,id,i+1));const before=snap(b),p=go.previewStatusTransfer(actor,target,effects.get('status_transfer_all'));assert.equal(snap(b),before);assert.equal(p.actor.statuses.length,0);assert.equal(p.defender.statuses.length,5);assert.deepEqual(Array.from(p.defender.statuses,s=>[s.definition.effect_id,s.turns]),cureIds.map((id,i)=>[id,i+1]));assert.ok(p.outcomes.every(out=>out.success));
});


test('status transfer before lethal self damage still succeeds; transfer after lethal self damage is skipped in forecast and live effects',()=>{
 for(const first of ['status_transfer_poison','self_damage_25']){const second=first==='self_damage_25'?'status_transfer_poison':'self_damage_25',m=move(first,first==='self_damage_25'?'self':'enemy',{effect2:second,effect_target2:second==='self_damage_25'?'self':'enemy',effect_chance2:100}),b=board([m]);attach(active(b),'poison',4);addEffect(b,'self_damage_25',{damage_value:100});const p=go.previewDamage(b,'player',m);cast(b,m);assert.equal(p.targetAfter.statuses.length,active(b,'enemy').statuses.length,first);assert.equal(p.actorAfter.statuses.length,active(b).statuses.length,first);}
});


test('target KO prevents later status transfer in battle, preview and AI side-effect projection',()=>{
 const m={...strike,cost:0,power:99999,effect1:'status_transfer_poison',effect_target1:'enemy',effect_chance1:100},b=board([m]);attach(active(b),'poison',4);const p=go.previewDamage(b,'player',m);let calls=0;const original=go.previewStatusTransfer;go.previewStatusTransfer=(...args)=>{calls++;return original(...args)};try{ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true}));}finally{go.previewStatusTransfer=original;}assert.equal(calls,0);cast(b,m);assert.equal(active(b).statuses.length,1);assert.equal(active(b,'enemy').statuses.length,0);assert.equal(p.actorAfter.statuses.length,1);assert.equal(p.targetAfter.statuses.length,0);
});
