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

const contract=get('geneOrderTeamSupport'),gp=get('geneOrderPassives');
const move=(id='bf_heal_half',target='self_reserves',patch={})=>({...strike,skill_id:'support',name:'控え支援',category:'status',power:0,cost:0,effect1:id,effect_target1:target,effect_chance1:100,...patch});
const gene=(id,hp=200)=>base({character_id:id,name:id,hp,skillIds:['support']});
function board(m=move(),options={}){const b=make({moves:[m],player:[gene('Own'),gene('SECRET_A',400),gene('SECRET_B',600)],enemy:[gene('Other',2000),gene('OPPONENT_SECRET',1000)],...options});for(const side of ['player','enemy'])for(const f of b.teams[side])f.energy=5;return b;}
const cast=(b,p={type:'move',moveId:'support'},e=wait)=>go.resolveTurn(b,{player:p,enemy:e});
const own=b=>b.teams.player;
const snap=b=>JSON.stringify(b,(_,v)=>Object.prototype.toString.call(v)==='[object Map]'?[...v]:Object.prototype.toString.call(v)==='[object Set]'?[...v]:v);
const supports=out=>Array.from(out.events.filter(e=>e.type==='team-support'));
const timed=(f,id,turn=1)=>f.timedEffects.set(id,{id,definition:effects.get(id),starts:turn,expires:turn+3,createdTurn:turn});

for(const target of ['self_reserves','self_team'])test(target+' heals each living recipient using its own maximum HP and leaves the opponent unchanged',()=>{
 const b=board(move('bf_heal_half',target));for(const f of own(b))f.hp=10;const enemy=active(b,'enemy').hp,before=snap(b),preview=go.previewDamage(b,'player',b.skills.get('support'));assert.equal(snap(b),before);const out=cast(b);assert.deepEqual(own(b).map(f=>f.hp),target==='self_team'?[110,210,310]:[10,210,310]);assert.equal(supports(out).length,target==='self_team'?3:2);assert.equal(active(b,'enemy').hp,enemy);assert.deepEqual(Array.from(preview.supportTeamAfter,f=>f.hp),own(b).map(f=>f.hp));
});
test('fixed HP recovery, caps and individual modifiers use existing recovery rules',()=>{
 const b=board(move('heal_hp3'));own(b)[1].hp=390;own(b)[2].hp=50;timed(own(b)[2],'hp_recovery_50');cast(b);assert.equal(own(b)[1].hp,400);assert.equal(own(b)[2].hp,125);
});
test('dead reserves, empty reserve lists and full HP targets are safe and do not resurrect anyone',()=>{
 const b=board();own(b)[1].hp=0;own(b)[1].fainted=true;const out=cast(b);assert.equal(supports(out).length,1);assert.equal(own(b)[1].hp,0);assert.equal(supports(out)[0].recovered,0);
 const c=board(move(),{player:[gene('Only')]});assert.equal(supports(cast(c)).length,0);
});
for(const id of ['bf_heal_en','en_down1','en_down2','en_set'])for(const target of ['self_reserves','self_team'])test(id+' '+target+' updates only intended EN and respects caps',()=>{
 const b=board(move(id,target));own(b)[1].energy=0;own(b)[2].energy=7;const before=own(b).map(f=>f.energy),value=effects.get(id).damage_value,expected=before.map((v,i)=>i===0&&target==='self_reserves'?v:Math.max(0,Math.min(7,id==='en_set'?value:v+value)));const p=go.previewDamage(b,'player',b.skills.get('support'));cast(b);assert.deepEqual(own(b).map(f=>f.energy),expected);assert.deepEqual(Array.from(p.supportTeamAfter,f=>f.energy),expected);
});
test('EN supplies survive later switching, then normal entry effects apply once',()=>{
 const b=board(move('bf_heal_en'));own(b)[1].energy=1;cast(b);assert.equal(own(b)[1].energy,2);go.installField(b,'player',{...defenses.get('field_entry_en'),field_target:'self',damage_value:1},[]);cast(b,{type:'switch',index:1});assert.equal(active(b).energy,3);
});
for(const status of ['poison','burn','paralysis','frostbite','sleep'])test('individual '+status+' cure removes only that status from reserves',()=>{
 const b=board(move('status_cure_'+status));active(b).statuses=[{definition:effects.get('poison'),turns:4}];for(const f of own(b).slice(1))f.statuses=[{definition:effects.get(status),turns:4},...(status==='poison'?[]:[{definition:effects.get('poison'),turns:4}])];cast(b);for(const f of own(b).slice(1)){assert.ok(!f.statuses.some(s=>s.definition.effect_id===status));if(status!=='poison')assert.ok(f.statuses.some(s=>s.definition.effect_id==='poison'));}assert.ok(active(b).statuses.some(s=>s.definition.effect_id==='poison'));
});
test('all-status cure handles coexistence, healthy and dead teammates, without touching enemies',()=>{
 const b=board(move('status_cure_all','self_team'));for(const f of own(b))f.statuses=['poison','burn','paralysis','frostbite','sleep'].map(id=>({definition:effects.get(id),turns:4}));active(b).statuses=active(b).statuses.filter(s=>s.definition.effect_id!=='sleep');own(b)[2].fainted=true;own(b)[2].hp=0;active(b,'enemy').statuses=[{definition:effects.get('poison'),turns:4}];const out=cast(b);assert.equal(own(b)[0].statuses.length,0);assert.equal(own(b)[1].statuses.length,0);assert.equal(own(b)[2].statuses.length,5);assert.equal(supports(out).length,2);assert.equal(active(b,'enemy').statuses.length,1);
});
test('all three slots keep order and duplicate recovery effects run independently per slot',()=>{
 const m=move('bf_heal_en','self_team',{effect2:'en_set',effect_target2:'self_team',effect_chance2:100,effect3:'bf_heal_en',effect_target3:'self_team',effect_chance3:100}),b=board(m);const p=go.previewDamage(b,'player',b.skills.get('support')),out=cast(b);assert.deepEqual(own(b).map(f=>f.energy),[1,1,1]);assert.equal(supports(out).length,9);assert.deepEqual(Array.from(p.supportTeamAfter,f=>f.energy),[1,1,1]);
});
test('active multi-heal and later recoil retain exact slot-order HP prediction without double healing',()=>{
 const m=move('bf_heal_half','self_team',{effect2:'self_damage_25',effect_target2:'self',effect_chance2:100}),b=board(m);for(const f of own(b))f.hp=10;const p=go.previewDamage(b,'player',b.skills.get('support'));cast(b);assert.equal(active(b).hp,60);assert.equal(p.actorHp,60);assert.equal(own(b)[1].hp,210);
});
test('earlier lethal self-damage prevents later support from healing reserves',()=>{
 const m=move('self_damage_25','self',{effect2:'bf_heal_half',effect_target2:'self_team',effect_chance2:100}),b=board(m);active(b).hp=1;own(b)[1].hp=10;const p=go.previewDamage(b,'player',b.skills.get('support'));const out=cast(b);assert.equal(supports(out).length,0);assert.equal(own(b)[1].hp,10);assert.equal((p.supportEffects??[]).length,0);
});
test('friendly support still applies when an attack misses, is immune, or KOs the target',()=>{
 for(const outcome of ['miss','immune','ko']){const m=move('bf_heal_en','self_reserves',{category:'attack',attack_type:'physical',element:outcome==='immune'?'earth':'none',power:outcome==='ko'?999999:40}),b=board(m);if(outcome==='immune')active(b,'enemy').base={...active(b,'enemy').base,element_1:'wind'};if(outcome==='miss')active(b,'enemy').dodgeActive=true;own(b)[1].energy=0;cast(b);assert.equal(own(b)[1].energy,1);}
});
test('support never triggers entry fields or entry passives on reserves',()=>{
 const b=board(move('bf_heal_en'));const p=gp.normalize({passive_id:'entry',name:'登場検証',passive_type1:'on_entry_stat_stage',target_id1:'pa',value1:'2'},elements,statusIds,types);own(b)[1].passive=p;own(b)[1].passiveEffects=p.effects;go.installField(b,'player',{...defenses.get('field_entry_damage'),field_target:'self',damage_value:100},[]);const out=cast(b);assert.equal(own(b)[1].hp,400);assert.equal(own(b)[1].stages.phy_atk,0);assert.equal(out.events.some(e=>e.type==='entry-damage'),false);
});
for(const id of ['transform','status_transfer_all','self_damage_25','skill_seal','bf_drain_50','bf_pa_up1','hp_recovery_50'])test(id+' cannot use reserve scopes and is diagnosed before execution',()=>{
 const m=move(id),b=board(m);assert.ok(contract.issues(b.effects.get(id),'self_reserves').length);assert.ok(go.moveAvailability(b.skills.get('support'),b).issues.length);assert.ok(go.checkAction(b,'player',{type:'move',moveId:'support'}));
});
test('AI values wounded reserves and EN shortage, and safely ignores ineffective support without mutation',()=>{
 const score=(wounded,id)=>{let rolls=0;const b=board(move(id),{random:()=>{rolls++;return .99;}});if(wounded)for(const f of own(b).slice(1)){f.hp=1;f.energy=0;}const before=snap(b),c=ai.evaluate(ai.observe(b,'player')).find(c=>c.action.moveId==='support');assert.equal(snap(b),before);assert.equal(rolls,0);assert.ok(Number.isFinite(c.score));return c.score;};assert.ok(score(true,'bf_heal_half')>score(false,'bf_heal_half'));assert.ok(score(true,'bf_heal_en')>score(false,'bf_heal_en'));
});

test('server filters all reserve-support result events and their frames from the opponent, independent of recipients',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds();
 function run(empty){const session=adapter.createBattle({player:ids.slice(0,3),enemy:ids.slice(3,6),seed:57881,captureFrames:true}),b=session.battle,m=move('heal_hp3','self_reserves',{skill_id:'private_support'});b.skills=new Map(b.skills);b.skills.set(m.skill_id,m);for(const side of ['player','enemy'])for(const [i,f]of b.teams[side].entries()){f.base={...f.base,skillIds:side==='enemy'?['private_support']:['skill_000'],energy_charge:0,regen_value:0,evasion_percent:0};f.passive=null;f.passiveEffects=[];f.form=null;f.formDefs=[];f.statuses=[];f.hp=f.maxHp=200;f.energy=7;if(side==='enemy'&&i>0){f.base.name='PRIVATE_RESERVE_'+i;f.hp=empty?0:10;f.fainted=empty;}}const result=session.resolveTurn({player:{type:'move',moveId:'skill_000'},enemy:{type:'move',moveId:m.skill_id}});return {session,result,observer:adapter.projectResult(session,result,'player'),owner:adapter.projectResult(session,result,'enemy')};}
 const present=run(false),absent=run(true);assert.deepEqual(present.observer,absent.observer);assert.equal(present.observer.events.some(e=>e.type==='team-support'),false);assert.equal(JSON.stringify(present.observer).includes('PRIVATE_RESERVE'),false);assert.equal(present.owner.events.filter(e=>e.type==='team-support').length,2);assert.equal(present.owner.state.ownTeam[1].hp,160);assert.ok(present.owner.events.some(e=>e.text.includes('PRIVATE_RESERVE_1')));
});
test('offline log formatting shows own results and hides enemy reserve identity and counts',()=>{
 const event={type:'team-support',side:'enemy',reserve:true,actor:'PRIVATE',kind:'heal',recovered:40};assert.equal(get('describeGeneOrderEvent')(event),'');assert.match(get('describeGeneOrderEvent')({...event,side:'player'}),/PRIVATE.*40/);assert.match(get('describeGeneOrderEvent')(event,'enemy'),/PRIVATE.*40/);
});

for(const [chance,draw,applies,rolls]of [[0,.1,false,0],[50,.49,true,1],[50,.5,false,1],[100,.99,true,0]])test('probability '+chance+' uses exactly '+rolls+' draw(s) per slot, draw='+draw,()=>{
 let used=0;const b=board(move('bf_heal_half','self_reserves',{effect_chance1:chance}),{random:()=>{used++;return draw;}});own(b)[1].hp=20;own(b)[2].hp=20;const out=cast(b);assert.equal(used,rolls);assert.equal(supports(out).length,applies?2:0);assert.deepEqual(own(b).slice(1).map(f=>f.hp),applies?[220,320]:[20,20]);
});
test('a successful slot separately clamps each HP recovery and applies each individual recovery modifier',()=>{
 let used=0;const b=board(move('bf_heal_half','self_team',{effect_chance1:50}),{random:()=>{used++;return .1;}});active(b).hp=200;own(b)[1].hp=10;own(b)[2].hp=10;timed(own(b)[1],'hp_recovery_0');timed(own(b)[2],'hp_recovery_150');const out=cast(b);assert.equal(used,1);assert.deepEqual(supports(out).map(e=>e.recovered),[0,0,450]);assert.deepEqual(own(b).map(f=>f.hp),[200,10,460]);
});
test('separate slots make independent single draws while empty scopes never draw',()=>{
 const draws=[.1,.9];let used=0;const b=board(move('bf_heal_en','self_reserves',{effect_chance1:50,effect2:'bf_heal_en',effect_target2:'self_reserves',effect_chance2:50}),{random:()=>draws[used++]});for(const f of own(b).slice(1))f.energy=0;cast(b);assert.equal(used,2);assert.deepEqual(own(b).slice(1).map(f=>f.energy),[1,1]);
 let emptyDraws=0;const c=board(move('bf_heal_en','self_reserves',{effect_chance1:50}),{player:[gene('Only')],random:()=>{emptyDraws++;return .1;}});cast(c);assert.equal(emptyDraws,0);
});
test('a single successful cure checks each recipient independently without resurrecting a dead member',()=>{
 let used=0;const b=board(move('status_cure_all','self_team',{effect_chance1:50}),{random:()=>{used++;return .1;}});own(b)[1].statuses=[{definition:effects.get('poison'),turns:3}];own(b)[2].hp=0;own(b)[2].fainted=true;own(b)[2].statuses=[{definition:effects.get('sleep'),turns:3}];const out=cast(b);assert.equal(used,1);assert.deepEqual(supports(out).map(e=>e.removed.length),[0,1]);assert.equal(own(b)[2].statuses.length,1);
});
for(const qualifiesAtEntry of [false,true])test('reserve form condition is deferred and evaluated from actual entry HP, qualifies='+qualifiesAtEntry,()=>{
 const fd=get('geneOrderFormData'),forms=new Map(rows('form').map(fd.normalize).map(d=>[d.form_id,d])),species=get('masterIdLookup')(rows('species'),'species_id'),character=get('normalizeCharacter')(rows('character').find(r=>r.character_id==='character_040'),elements,species),p=gp.normalize({passive_id:'fixture_form',name:'フォルム検証',passive_type1:'form_change',target_id1:'copen_true',value1:'1',condition1:'self_hp_lte:1/2'},elements,statusIds,types,forms);
 assert.equal(p.status,'implemented');const b=board(move('heal_hp3'),{forms,passives:new Map([[p.passive_id,p]]),player:[gene('Own'),{...character,passive_id:p.passive_id,skillIds:['support']}]});b.effects=new Map(b.effects);b.effects.set('heal_hp3',{...effects.get('heal_hp3'),damage_value:1});const reserve=own(b)[1];reserve.hp=1;cast(b);assert.equal(reserve.hp,2);assert.equal(reserve.form,undefined);assert.equal(reserve.formUses.size,0);
 if(!qualifiesAtEntry){b.effects.set('heal_hp3',{...effects.get('heal_hp3'),damage_value:9999});cast(b);assert.equal(reserve.hp,reserve.maxHp);assert.equal(reserve.form,undefined);}
 cast(b,{type:'switch',index:1});assert.equal(reserve.form?.form_id,qualifiesAtEntry?'copen_true':undefined);
 if(qualifiesAtEntry){const form=reserve.form;cast(b,{type:'switch',index:0});assert.equal(reserve.form,form);cast(b);assert.equal(reserve.form,form);}
});
test('support leaves an existing transformation intact and does not copy reserve forms',()=>{
 const b=board(move('bf_heal_half','self_team')),actor=active(b);Object.assign(actor,go.transformedFighter(actor,active(b,'enemy')));const transform=actor.transform;actor.hp=20;cast(b);assert.equal(actor.transform,transform);assert.equal(actor.hp,120);assert.equal(actor.transform.targetId,'Other');assert.equal(own(b)[1].transform,undefined);
});
test('charge support executes at charge start once, and AI sees that support rather than duplicating it at release',()=>{
 const m={...skills.get('skill_054'),skill_id:'support',cost:2,power_rule:'',effect1:'bf_heal_en',effect_target1:'self_team',effect_chance1:100,effect2:'none',effect3:'none'},b=board(m),p=go.previewDamage(b,'player',b.skills.get('support'));assert.equal(p.reason,'charging');assert.equal(p.supportEffects.length,3);assert.ok(ai.evaluate(ai.observe(b,'player')).some(c=>c.action.moveId==='support'));let out=cast(b);assert.equal(supports(out).length,3);assert.deepEqual(own(b).map(f=>f.energy),[4,6,6]);out=cast(b);assert.equal(supports(out).length,0);assert.deepEqual(own(b).map(f=>f.energy),[4,6,6]);assert.equal(active(b).pending,null);
});

