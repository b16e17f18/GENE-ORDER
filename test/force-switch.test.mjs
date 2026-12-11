import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { battleSkillCatalog } from '../test-support/skill-catalog.mjs';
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
  return go.createBattle({effects,battleEffects:defenses,passives,powerRules,skills:battleSkillCatalog(skills,moves),effectiveness:chart,
    player:player??[base({skillIds:moves.map(m=>m.skill_id)})],enemy:enemy??[base({character_id:'target',name:'Target',hp:2000})],random,...other});
}
const active = (b,s='player') => go.activeFighter(b,s);
const attach = (fighter,id,turns=effects.get(id).turn,patch={}) => fighter.statuses.push({definition:{...effects.get(id),...patch},turns});
const round = b => go.resolveTurn(b,{player:wait,enemy:wait});
const statusMove = id => ({ ...strike,skill_id:'give-'+id,name:id,category:'status',power:0,cost:0,effect1:id,effect_target1:'enemy',effect_chance1:100 });


const force={...strike,skill_id:'force',name:'強制交代検証',category:'status',power:0,cost:0,priority:1,effect1:'force_switch',effect_target1:'enemy',effect_chance1:100};
const gene=(id,patch={})=>base({character_id:id,name:id,skillIds:['attack','force'],...patch});
function board(options={}){const b=make({moves:[{...strike,cost:0},force],player:[gene('p0'),gene('p1')],enemy:[gene('e0',{hp:2000}),gene('e1',{hp:2000}),gene('e2',{hp:2000})],...options});for(const side of ['player','enemy'])for(const f of b.teams[side])f.energy=5;return b;}
const cast=(b,p=use('force'),e=wait)=>go.resolveTurn(b,{player:p,enemy:e});
const snap=b=>JSON.stringify(b,(_,v)=>Object.prototype.toString.call(v)==='[object Map]'?[...v]:Object.prototype.toString.call(v)==='[object Set]'?[...v]:v);
test('force_switch is a supported generic enemy effect with validated immediate settings',()=>{
 assert.equal(go.effectKind(effects.get('force_switch')),'force-switch');const b=board();assert.equal(go.unsupportedMoveReason(b.skills.get('force'),b),'');
 for(const target of ['self','self_team','self_reserves','bad'])assert.notEqual(go.unsupportedMoveReason({...force,effect_target1:target},b),'');
 const contract=get('geneOrderForceSwitch');assert.equal(contract.issues(effects.get('force_switch'),'enemy').length,0);
 for(const patch of [{damage_type:'fixed_hp'},{damage_value:1},{turn:3},{target_stat:'hp'},{start_delay:1}])assert.ok(contract.issues({...effects.get('force_switch'),...patch}).length);
});

const gp=get('geneOrderPassives');
function passive(f,type,target,value,condition=''){const p=gp.normalize({passive_id:'fixture',name:'検証',passive_type1:type,target_id1:target,value1:String(value),condition1:condition},elements,statusIds,types);assert.equal(p.status,'implemented');f.passive=p;f.passiveEffects=p.effects;}
function field(b,id,patch={}){go.installField(b,'player',{...b.battleEffects.get(id),...patch},[]);}
for(const attack of [false,true])test('forced '+(attack?'attack':'status')+' switches a living enemy and cancels its queued move',()=>{
 const m={...force,...(attack?{category:'attack',power:20}:{}),priority:1},b=board({moves:[{...strike,cost:0},m]});let draws=0;b.random=()=>{draws++;return .9;};const old=active(b,'enemy'),out=cast(b,use('force'),use('attack'));assert.equal(b.active.enemy,2);assert.equal(out.events.filter(e=>e.type==='switch'&&e.reason==='forced').length,1);assert.ok(out.events.some(e=>e.type==='skipped'&&e.actor==='e0'));assert.equal(out.events.some(e=>e.type==='move'&&e.side==='enemy'),false);assert.equal(old.energy,5);assert.equal(draws,1);assert.equal(out.pendingSwitch,null);assert.equal(active(b).hp,200);
});
test('force_switch draws uniformly from arbitrary living reserve indices, not a fixed party size',()=>{
 for(const [draw,index]of [[0,1],[.249,1],[.25,3],[.5,4],[.999,5]]){const b=board({enemy:Array.from({length:6},(_,i)=>gene('e'+i,{hp:2000}))});b.teams.enemy[2].hp=0;b.teams.enemy[2].fainted=true;b.random=()=>draw;cast(b);assert.equal(b.active.enemy,index);}
});
test('no living reserve skips only force_switch, keeps other effects and spends EN without drawing RNG',()=>{
 const m={...force,cost:2,effect2:'bf_heal_en',effect_target2:'self',effect_chance2:100},b=board({moves:[m],enemy:[gene('only',{hp:2000})]});let draws=0;b.random=()=>{draws++;return .1;};const out=cast(b);assert.equal(draws,0);assert.equal(active(b).energy,4);assert.equal(out.events.filter(e=>e.type==='switch').length,0);assert.equal(b.turn,2);
});
test('duplicate force slots cause at most one withdrawal and do not displace the new entrant',()=>{
 const b=board({moves:[{...force,effect2:'force_switch',effect_target2:'enemy',effect_chance2:100,effect3:'force_switch',effect_target3:'enemy',effect_chance3:100}]});let draws=0;b.random=()=>{draws++;return .1;};const out=cast(b);assert.equal(out.events.filter(e=>e.type==='switch').length,1);assert.equal(draws,1);assert.equal(b.active.enemy,1);
});
test('force chance is resolved once at success and preview combines duplicate chances without consuming RNG',()=>{
 const b=board({moves:[{...force,effect_chance1:50,effect2:'force_switch',effect_target2:'enemy',effect_chance2:50}]});const draws=[.9,.1,.9];let count=0;b.random=()=>draws[count++];const p=go.previewDamage(b,'player',b.skills.get('force'));assert.equal(p.forceSwitch.chance,75);assert.equal(count,0);cast(b);assert.equal(count,3);assert.equal(b.active.enemy,2);
});
for(const outcome of ['evaded','blocked','immune','absorb','decoy','decoy-broken','KO'])test('attack does not force-switch on '+outcome,()=>{
 const m={...force,category:'attack',power:20,element:outcome==='blocked'?'light':'water'},b=board({moves:[m]});const target=active(b,'enemy');
 if(outcome==='evaded'){target.dodgeActive=true;target.defenses.set('bf_dodge_guard',{id:'bf_dodge_guard',definition:b.battleEffects.get('bf_dodge_guard'),starts:1,expires:2});}
 if(outcome==='blocked')target.currentElements=['earth'];
 if(outcome==='immune')passive(target,'element_immunity','water',1);
 if(outcome==='absorb')passive(target,'element_absorb','water',.25);
 if(outcome.startsWith('decoy'))target.decoy={hp:outcome==='decoy'?1000:1,maxHp:1000};
 if(outcome==='KO')target.hp=1;
 const out=cast(b);assert.equal(out.events.some(e=>e.type==='switch'&&e.reason==='forced'),false);if(outcome!=='KO')assert.equal(b.active.enemy,0);else assert.ok(out.events.some(e=>e.type==='faint'));
});
for(const condition of ['decoy','status-immunity','position'])test('status force_switch respects '+condition,()=>{
 const b=board(),target=active(b,'enemy');if(condition==='decoy')target.decoy={hp:10,maxHp:10};if(condition==='status-immunity')passive(target,'hostile_status_move_immunity','none',1);if(condition==='position')target.pending={moveId:'attack',power:20,definition:{battle_effect_group:'position',weak_hit_type:'position'}};cast(b,use('force'),condition==='position'?use('attack'):wait);assert.equal(b.active.enemy,0);
});
test('force_switch occurs after all additional effects, not at the configured slot position',()=>{
 const b=board({moves:[{...force,effect2:'bf_pa_down1',effect_target2:'enemy',effect_chance2:100,effect3:'self_damage_25',effect_target3:'self',effect_chance3:100}]});const old=active(b,'enemy'),out=cast(b),stage=out.events.findIndex(e=>e.type==='stage'),recoil=out.events.findIndex(e=>e.type==='self-damage'),sw=out.events.findIndex(e=>e.type==='switch');assert.ok(stage>=0&&stage<sw&&recoil<sw);assert.equal(active(b).hp,150);assert.equal(active(b,'enemy').stages.phy_atk,0);assert.equal(old.stages.phy_atk,0);
});
for(const kind of ['self-damage','contact-reflect'])test('attacker fainted by '+kind+' cannot force-switch',()=>{
 const m={...force,category:'attack',power:20,...(kind==='self-damage'?{effect2:'self_damage_25',effect_target2:'self',effect_chance2:100}:{})},b=board({moves:[m]});active(b).hp=1;if(kind==='contact-reflect')passive(active(b,'enemy'),'contact_damage_reflect','physical',.25);const out=cast(b);assert.equal(out.events.some(e=>e.type==='switch'&&e.reason==='forced'),false);assert.equal(b.active.enemy,0);
});
test('a later damage effect KOs the original target before forced withdrawal',()=>{
 const m={...force,category:'attack',power:20,effect2:'fixture_recoil',effect_target2:'enemy',effect_chance2:100},b=board({moves:[m]});b.effects=new Map(b.effects);b.effects.set('fixture_recoil',{effect_id:'fixture_recoil',effect_group:'recoil',damage_type:'actual_damage_percent',damage_value:10000,turn:0,target_stat:'none'});active(b,'enemy').hp=80;const p=go.previewDamage(b,'player',b.skills.get('force'));assert.equal(p.forceSwitch.possible,false);const out=cast(b);assert.ok(out.events.some(e=>e.type==='recoil'));assert.equal(out.events.some(e=>e.reason==='forced'),false);assert.ok(out.events.some(e=>e.type==='faint'));
});
test('force_switch bypasses bind and resets stages timed effects pending charge and execution history on exit',()=>{
 const b=board(),old=active(b,'enemy');old.bind={source:active(b),definition:effects.get('bind'),turns:3};old.stages.speed=4;old.timedEffects.set('x',{definition:effects.get('hp_recovery_150'),starts:1,expires:4});old.pending={moveId:'attack',power:20,definition:{battle_effect_group:'charge'}};old.moveExecutionHistory={lastSkillId:'attack',consecutive:4};old.lastExecutedSkillId='attack';assert.match(go.checkAction(b,'enemy',{type:'switch',index:1}),/溜め|締め/);const out=cast(b,use('force'),use('attack'));assert.equal(old.bind,null);assert.equal(old.pending,null);assert.equal(old.stages.speed,0);assert.equal(old.timedEffects.size,0);assert.equal(old.lastExecutedSkillId,null);assert.equal(old.moveExecutionHistory.consecutive,0);assert.ok(out.events.some(e=>e.reason==='forced'));
});
test('forced entry reuses entry passives and hazards once, and is reflected in turn switch history',()=>{
 const b=board(),incoming=b.teams.enemy[2];passive(incoming,'on_entry_stat_stage','phy_atk',2);field(b,'field_entry_damage',{damage_value:10});const seen=[];b.onSwitch=({phase,battle,side,reason})=>{if(phase==='after-switch')seen.push({side,reason,switched:battle.switchedThisTurn.enemy});};const out=cast(b);assert.equal(active(b,'enemy'),incoming);assert.equal(incoming.hp,1800);assert.equal(incoming.stages.phy_atk,2);assert.equal(out.events.filter(e=>e.type==='entry-damage').length,1);assert.equal(out.events.filter(e=>e.type==='passive'&&e.side==='enemy').length,1);assert.deepEqual(seen,[{side:'enemy',reason:'forced',switched:true}]);assert.equal(b.switchedThisTurn.enemy,false);
});
test('entry-hazard KO requests replacement and returning the displaced fighter does not restore its queued action',()=>{
 const b=board({manualSwitches:true}),old=active(b,'enemy');field(b,'field_entry_damage',{damage_value:50});b.teams.enemy[2].hp=1;let out=cast(b,use('force'),use('attack'));assert.equal(out.pendingSwitch.side,'enemy');assert.equal(out.pendingSwitch.reason,'replacement');assert.equal(b.turn,1);out=go.continueSwitch(b,'enemy',0);assert.equal(active(b,'enemy'),old);assert.equal(old.hp,1000);assert.equal(out.events.some(e=>e.type==='move'&&e.side==='enemy'),false);assert.ok(out.events.some(e=>e.type==='skipped'));assert.equal(b.turn,2);assert.equal(b.pendingSwitch,null);
});
test('a finite reserve pool can all faint to entry damage without an infinite replacement chain',()=>{
 const b=board({manualSwitches:true});field(b,'field_entry_damage',{damage_value:100});b.teams.enemy[2].hp=1;let out=cast(b);let choices=0;while(out.pendingSwitch){assert.ok(choices++<3);out=go.continueSwitch(b,'enemy',out.pendingSwitch.candidates[0]);}assert.equal(b.winner,'player');assert.equal(choices,2);assert.ok(b.teams.enemy.every(f=>f.fainted));
});
test('forced withdrawal clears transformation and acquired attributes but never fires entry effects at transform time',()=>{
 const b=board(),old=active(b,'enemy');Object.assign(old,go.transformedFighter(old,active(b)));old.currentElements=['fire','water'];const out=cast(b);assert.equal(old.transform,null);assert.equal(old.currentElements,null);assert.equal(out.events.filter(e=>e.type==='switch'&&e.reason==='forced').length,1);
});
test('charge force_switch triggers on release only, and displaced charge reservations are not inherited',()=>{
 const m={...skills.get('skill_054'),skill_id:'force',cost:0,power_rule:'',priority:1,effect1:'force_switch',effect_target1:'enemy',effect_chance1:100,effect2:'none',effect3:'none'},b=board({moves:[m]});let out=cast(b);assert.equal(b.active.enemy,0);assert.equal(out.events.some(e=>e.reason==='forced'),false);assert.equal(go.previewDamage(b,'player',b.skills.get('force')).forceSwitch.possible,true);out=cast(b);assert.equal(out.events.filter(e=>e.reason==='forced').length,1);assert.equal(active(b).pending,null);
});
test('AI values forced removal of public boosts and hazards without reading private reserves or consuming RNG',()=>{
 const b=board(),old=active(b,'enemy');old.stages.phy_atk=4;const before=snap(b),observed=ai.observe(b,'player'),scores=ai.evaluate(observed),candidate=scores.find(c=>c.action.moveId==='force');assert.ok(candidate);assert.ok(candidate.score>0);assert.equal(snap(b),before);assert.equal(observed.teams.enemy.length,1);
 const secret=b.teams.enemy[1];secret.hp=1;secret.energy=0;secret.base={...secret.base,name:'PRIVATE',skillIds:['PRIVATE']};secret.fainted=true;assert.deepEqual(ai.evaluate(ai.observe(b,'player')).map(c=>[c.action,c.score]),scores.map(c=>[c.action,c.score]));field(b,'field_entry_damage',{damage_value:10});assert.ok(ai.evaluate(ai.observe(b,'player')).find(c=>c.action.moveId==='force').score>candidate.score);
});
test('force-switch log clearly identifies the withdrawal and new public active without private numeric values',()=>{
 assert.match(get('describeGeneOrderEvent')({type:'switch',reason:'forced',side:'enemy',actor:'Old',target:'New'}),/Old.*強制.*New/);
});

test('two force moves in the same turn execute only the first and cannot create a switching loop',()=>{
 const b=board();const out=cast(b,use('force'),use('force'));assert.equal(out.events.filter(e=>e.type==='switch').length,1);assert.equal(out.events.filter(e=>e.type==='move'&&e.moveId==='force').length,1);assert.equal(out.events.filter(e=>e.type==='skipped').length,1);
});
test('an opponent that already acted is not allowed another action after forced entry',()=>{
 const b=board({moves:[{...force,priority:-1},{...strike,cost:1}]});const out=cast(b,use('force'),use('attack'));assert.equal(out.events.filter(e=>e.type==='move'&&e.side==='enemy').length,1);assert.equal(out.events.find(e=>e.type==='move').side,'enemy');assert.equal(b.teams.enemy[0].energy,4);assert.equal(out.events.filter(e=>e.type==='switch').length,1);
});
for(const chance of [0,50])test('failed force chance '+chance+' leaves the chosen enemy action intact',()=>{
 const b=board({moves:[{...force,effect_chance1:chance},{...strike,cost:0}]});let draws=0;b.random=()=>{draws++;return .9;};const out=cast(b,use('force'),use('attack'));assert.equal(out.events.some(e=>e.type==='switch'),false);assert.equal(out.events.some(e=>e.type==='move'&&e.side==='enemy'),true);assert.equal(draws,chance===0?0:1);
});
test('a single eligible reserve needs no destination draw and excludes dead members',()=>{
 const b=board();b.teams.enemy[1].hp=0;b.teams.enemy[1].fainted=true;let draws=0;b.random=()=>{draws++;return .9;};cast(b);assert.equal(b.active.enemy,2);assert.equal(draws,0);
});
test('forced entry updates the common target-switched power condition immediately and clears it next turn',()=>{
 const b=board();const values=[];b.onSwitch=({phase})=>{if(phase==='after-switch')values.push(go.powerReferenceValue('target_switched_this_turn',active(b),active(b,'enemy'),{battle:b,side:'player'}));};assert.equal(go.powerReferenceValue('target_switched_this_turn',active(b),active(b,'enemy'),{battle:b,side:'player'}),0);cast(b);assert.deepEqual(values,[1]);assert.equal(go.powerReferenceValue('target_switched_this_turn',active(b),active(b,'enemy'),{battle:b,side:'player'}),0);
});
test('a force effect can coexist with the existing self post-move switch without inheriting either queued action',()=>{
 const template=[...defenses.values()].find(d=>go.battleEffectKind(d)==='post-attack');assert.ok(template);const b=board({moves:[{...force,battle_effect1:template.battle_effect_id,battle_effect_chance1:100},{...strike,cost:0}],manualSwitches:true});let out=cast(b,use('force'),use('attack'));assert.equal(out.pendingSwitch.side,'player');assert.equal(b.active.enemy,2);out=go.continueSwitch(b,'player',1);assert.equal(b.active.player,1);assert.equal(out.events.some(e=>e.type==='move'&&e.side==='enemy'),false);assert.equal(b.turn,2);
});
test('forced entry evaluates Copen form conditions and later forced withdrawal preserves its acquired persistent form',()=>{
 const fd=get('geneOrderFormData'),forms=new Map(rows('form').map(fd.normalize).map(d=>[d.form_id,d])),species=get('masterIdLookup')(rows('species'),'species_id'),character=get('normalizeCharacter')(rows('character').find(r=>r.character_id==='character_040'),elements,species),p=gp.normalize({passive_id:'fixture_form',name:'検証',passive_type1:'form_change',target_id1:'copen_true',value1:'1',condition1:'self_hp_lte:1/2'},elements,statusIds,types,forms);assert.equal(p.status,'implemented');const b=board({forms,passives:new Map([[p.passive_id,p]]),enemy:[gene('e0',{hp:2000}),gene('e1',{hp:2000}),{...character,passive_id:p.passive_id}]});const incoming=b.teams.enemy[2];incoming.hp=1;let out=cast(b);assert.equal(incoming.form.form_id,'copen_true');assert.ok(out.events.some(e=>e.type==='form-changed'));const form=incoming.form;assert.ok(go.battleSkills(incoming).includes('skill_121'));out=cast(b);assert.equal(incoming.form,form);assert.notEqual(active(b,'enemy'),incoming);
});
test('server seeded RNG yields the same forced destination and result for identical initial inputs',async()=>{
 const {seededRandom}=await import('../server/battle-adapter.mjs');const run=()=>{const random=seededRandom(4281),b=board({random});const before=random.inspect();go.previewDamage(b,'player',b.skills.get('force'));ai.evaluate(ai.observe(b,'player'));assert.deepEqual(random.inspect(),before);return {events:cast(b).events,state:snap(b),random:random.inspect()};};const a=run(),b=run();assert.deepEqual(a,b);assert.equal(a.random.draws,1);
});
