import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { battleSkillCatalog } from '../test-support/skill-catalog.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const ctx = vm.createContext({ document: { addEventListener() {} } });
for (const file of ['data-validation.js','passive.js','battle-core.js','battle-ai.js','bgm.js','dialogue-manager.js','app.js']) vm.runInContext(read(file), ctx, { filename: file });
const get = expression => vm.runInContext(expression, ctx);
const go = get('geneOrderBattle'), ai = get('geneOrderAI'), contract = get('geneOrderDamageReferences');
const rows = name => get('rowsFromCsv')(read('data/' + name + '.csv'));
const elements = get('masterIdLookup')(rows('element'), 'element_id');
const chart = new Map();
for (const row of rows('element_effectiveness')) {
  if (!chart.has(row.attack_element)) chart.set(row.attack_element, new Map());
  chart.get(row.attack_element).set(row.defense_element, Number(row.multiplier));
}
const effects = new Map(rows('effect').map(row => [row.effect_id, get('normalizeEffect')(row)]));
const battleEffects = new Map(rows('battle_effect').map(row => [row.battle_effect_id, get('normalizeBattleEffect')(row)]));
const skills = new Map(rows('skill').filter(row => row.name).map(row => [row.skill_id, get('normalizeSkill')(row, elements)]));
const powerRules = new Map();
for (const row of rows('power_rule').map(get('normalizePowerRule'))) {
  if (!powerRules.has(row.power_rule_group)) powerRules.set(row.power_rule_group, []);
  powerRules.get(row.power_rule_group).push(row);
}
const types = get('geneOrderPassives.readTypes')(rows('passive_type'));
const statusIds = get('geneOrderStatusIds')([...effects.values()]);
const passives = new Map(rows('passive').filter(row => row.name).map(row => [row.passive_id, get('geneOrderPassives.normalize')(row, elements, statusIds, types)]));
Object.assign(get('state'), { effects, battleEffects, skills, passives });
const stats = ['phy_atk','phy_def','sp_atk','sp_def','speed'];
const strike = { skill_id:'fixture_reference',name:'参照検証',category:'attack',attack_type:'physical',element:'none',power:80,cost:0,priority:9,hit_type:'sure_hit' };
const base = patch => ({ character_id:'fixture',name:'Fixture',hp:5000,phy_atk:120,phy_def:180,sp_atk:240,sp_def:300,speed:360,element_1:'none',element_2:null,regen_value:0,energy_charge:0,skillIds:[strike.skill_id],...patch });
function board(move = strike, options = {}) {
  return go.createBattle({ effects,battleEffects,powerRules,passives,effectiveness:chart,skills:battleSkillCatalog(skills,[move]),
    player:[base()],enemy:[base({character_id:'target',name:'Target',phy_atk:210,phy_def:270,sp_atk:330,sp_def:390,speed:450})],random:()=>.99,...options });
}
const active = (battle, side = 'player') => go.activeFighter(battle, side);
const cast = (battle, move = strike) => go.resolveTurn(battle, { player:{type:'move',moveId:move.skill_id},enemy:{type:'wait'} });
const snap = value => JSON.stringify(value, (_, item) => Object.prototype.toString.call(item) === '[object Map]' || Object.prototype.toString.call(item) === '[object Set]' ? [...item] : item);
const attach = (fighter, id) => fighter.statuses.push({definition:effects.get(id),turns:5});
function trait(fighter, stat, value, type = 'conditional_stat_multiplier') {
  const passive = get('geneOrderPassives.normalize')({passive_id:'fixture_trait',name:'能力検証',passive_type1:type,target_id1:stat,value1:String(value),condition1:''},elements,statusIds,types);
  assert.equal(passive.status,'implemented');fighter.passive=passive;fighter.passiveEffects=passive.effects;
}

const gp=get('geneOrderPassives');
const ignore=(f,target='all')=>trait(f,target,1,'ignore_opponent_stat_stage');
test('offense ignores opposing defense stages while retaining the attacker own stages',()=>{const b=board(),a=active(b),d=active(b,'enemy');ignore(a,'offense');a.stages.phy_atk=2;d.stages.phy_def=4;const p=go.previewDamage(b,'player',strike);assert.equal(p.attack,240);assert.equal(p.defense,270);});

for(const scope of ['all','offense','defense'])for(const holder of ['player','enemy'])for(const source of ['self','enemy'])for(const stage of [2,-2])test(scope+' holder='+holder+' source='+source+' stage='+stage+' follows each reference owner for all five stats',()=>{
 for(const stat of stats){const m={...strike,attack_stat:stat,attack_stat_source:source,defense_stat:stat},b=board(m),a=active(b),d=active(b,'enemy');ignore(active(b,holder),scope);for(const f of [a,d])for(const s of stats)f.stages[s]=stage;const before=snap(b),p=go.previewDamage(b,'player',m),factor=stage===2?2:.5;const offense=holder==='player'&&scope!=='defense',defense=holder==='enemy'&&scope!=='offense',owner=source==='enemy'?d:a;const ignoredAttack=source==='enemy'?offense:defense;assert.equal(p.attack,Math.floor(owner.base[stat]*(ignoredAttack?1:factor)));assert.equal(p.defense,Math.floor(d.base[stat]*(offense?1:factor)));assert.equal(snap(b),before);}
});
for(const attackType of ['physical','special'])test(attackType+' runtime and preview agree, ignore both signs and preserve every real stage',()=>{
 const m={...strike,attack_type:attackType},b=board(m),a=active(b),d=active(b,'enemy');ignore(a,'all');ignore(d,'all');a.stages.phy_atk=4;a.stages.sp_atk=-4;d.stages.phy_def=-3;d.stages.sp_def=3;const before=JSON.stringify([a.stages,d.stages]),p=go.previewDamage(b,'player',m);assert.equal(p.attack,attackType==='physical'?120:240);assert.equal(p.defense,attackType==='physical'?270:390);const out=cast(b,m);assert.equal(out.events.find(e=>e.type==='move').actualDamage,p.actualDamage);const logs=out.events.filter(e=>e.type==='passive'&&e.phase==='damage-stage-ignore');assert.equal(logs.length,2);assert.deepEqual(new Set(logs.map(e=>e.side)),new Set(['player','enemy']));assert.equal(JSON.stringify([a.stages,d.stages]),before);
});
test('a single offense passive ignoring two opponent-owned references activates only once per move',()=>{
 const m={...strike,attack_stat_source:'enemy',attack_stat:'phy_atk'},b=board(m),d=active(b,'enemy');ignore(active(b),'offense');d.stages.phy_atk=4;d.stages.phy_def=-4;const p=go.previewDamage(b,'player',m);assert.equal(p.attack,210);assert.equal(p.defense,270);assert.equal(p.stageIgnorePassives.length,1);const out=cast(b,m);assert.equal(out.events.filter(e=>e.type==='passive'&&e.phase==='damage-stage-ignore').length,1);
});
for(let bits=0;bits<4;bits++)test('existing skill ignore flags compose with passive rather than restoring own stages, bits='+bits,()=>{
 const m={...strike,ignore_attack_stage:!!(bits&1),ignore_defense_stage:!!(bits&2)},b=board(m),a=active(b),d=active(b,'enemy');ignore(a,'offense');a.stages.phy_atk=2;d.stages.phy_def=2;const p=go.previewDamage(b,'player',m);assert.equal(p.attack,bits&1?120:240);assert.equal(p.defense,270);
});
test('status and passive stat multipliers remain applied while only opponent-owned stages are ignored',()=>{
 const b=board(),a=active(b),d=active(b,'enemy'),row={passive_id:'multi_fixture',name:'複合検証',passive_type1:'ignore_opponent_stat_stage',target_id1:'all',value1:'1',passive_type2:'conditional_stat_multiplier',target_id2:'pa',value2:'1.5',condition2:''};const p=gp.normalize(row,elements,statusIds,types);assert.equal(p.status,'implemented');a.passive=p;a.passiveEffects=p.effects;trait(d,'pd',1.5);a.stages.phy_atk=2;d.stages.phy_def=4;attach(a,'burn');const result=go.previewDamage(b,'player',strike);assert.equal(result.attack,180);assert.equal(result.defense,405);assert.equal(result.attackPassives.length,1);assert.equal(result.defensePassives.length,1);assert.equal(a.statuses.length,1);
});
test('ignoring enemy SP stage does not ignore paralysis or alter effective speed and action ordering',()=>{
 const m={...strike,priority:0,attack_stat_source:'enemy',attack_stat:'speed'},b=board(m),a=active(b),d=active(b,'enemy');ignore(a,'offense');d.stages.speed=4;attach(d,'paralysis');const speed=go.effectiveSpeed(b,'enemy'),p=go.previewDamage(b,'player',m);assert.equal(speed,675);assert.equal(p.attack,225);assert.equal(go.effectiveSpeed(b,'enemy'),speed);const out=go.resolveTurn(b,{player:{type:'move',moveId:m.skill_id},enemy:{type:'move',moveId:m.skill_id}});assert.equal(out.events.find(e=>e.type==='move').side,'enemy');assert.equal(d.stages.speed,4);assert.equal(d.statuses.some(s=>s.definition.effect_id==='paralysis'),true);
});
test('rank-based power rules and SP-ratio power references still use real stages',()=>{
 const m={...strike,power_rule:'self_positive_stages'},b=board(m);ignore(active(b,'enemy'),'defense');active(b).stages.phy_atk=4;const p=go.previewDamage(b,'player',m);assert.equal(p.attack,120);assert.equal(p.power,120);assert.equal(go.powerReferenceValue('self_positive_stages',active(b),active(b,'enemy'),{battle:b,side:'player',move:m}),4);const ratio=go.powerReferenceValue('speed_advantage',active(b),active(b,'enemy'),{battle:b,side:'player',move:m});active(b).stages.speed=2;assert.equal(go.powerReferenceValue('speed_advantage',active(b),active(b,'enemy'),{battle:b,side:'player',move:m}),ratio*2);
});
test('STAB elemental fields resistance down and defensive wall keep the same modifiers as stage-only skill flags',()=>{
 const m={...strike,element:'light'},b=board(m),a=active(b),d=active(b,'enemy');ignore(a,'offense');a.currentElements=['light'];d.currentElements=['earth'];d.stages.phy_def=4;go.installField(b,'player',battleEffects.get('field_sanctuary'));d.timedEffects.set('element_resistance_down_light',{definition:effects.get('element_resistance_down_light'),starts:1,expires:4});b.fields.enemy.set('fixture_wall',{definition:{battle_effect_group:'guard',guard_type:'phy_damage',damage_cut:50},starts:1,expires:4});const p=go.previewDamage(b,'player',m);a.passive=null;a.passiveEffects=[];const q=go.previewDamage(b,'player',{...m,ignore_defense_stage:true});for(const key of ['attack','defense','damage','power','stab','effectiveness','finalMultiplier'])assert.equal(p[key],q[key],key);assert.equal(p.power,104);assert.equal(p.effectiveness,2);assert.equal(p.stab,1.25);
});
test('AI uses the same damage prediction without mutating ranks, history or RNG',()=>{
 const m={...strike,attack_stat_source:'enemy',attack_stat:'sp_def',defense_stat:'speed'},b=board(m),a=active(b),d=active(b,'enemy');ignore(a,'offense');d.stages.sp_def=4;d.stages.speed=-4;const before=snap(b),p=go.previewDamage(b,'player',m),view=ai.observe(b,'player',{revealFixedMoves:true}),q=go.previewDamage(view,'player',m);assert.equal(q.attack,390);assert.equal(q.defense,450);assert.equal(q.actualDamage,p.actualDamage);assert.ok(ai.evaluate(view).some(c=>c.action.moveId===m.skill_id));assert.equal(snap(b),before);
});
test('current copied passive is honored during transformation and the original passive restores on switch',()=>{
 const b=board(strike,{player:[base(),base({character_id:'reserve'})]}),a=active(b),d=active(b,'enemy');ignore(d,'offense');Object.assign(a,go.transformedFighter(a,d));a.stages.phy_atk=2;d.stages.phy_def=4;const p=go.previewDamage(b,'player',strike);assert.equal(p.defense,270);assert.equal(p.attack,420);go.resolveTurn(b,{player:{type:'switch',index:1},enemy:{type:'wait'}});assert.equal(a.transform,null);assert.equal(a.passive,null);
});
test('unconfigured characters and original passive CSV are not assigned the new handler',()=>{
 assert.equal(types.types.size,rows('passive_type').length);assert.deepEqual([...types.issues],[]);assert.equal(rows('passive').some(row=>[1,2,3].some(n=>row['passive_type'+n]==='ignore_opponent_stat_stage')),false);for(const row of rows('passive')){const existing=passives.get(row.passive_id);if(row.name)assert.ok(existing);}
});
for(const patch of [{target_id1:'attack'},{target_id1:'physical'},{target_id1:'none'},{value1:'0'},{value1:'2'},{value1:'0.5'},{condition1:'status'},{condition1:'self_hp_lte:1/2'}])test('new passive rejects invalid setting '+JSON.stringify(patch),()=>{
 const p=gp.normalize({passive_id:'bad',name:'不正設定',passive_type1:'ignore_opponent_stat_stage',target_id1:'all',value1:'1',condition1:'',...patch},elements,statusIds,types);assert.notEqual(p.status,'implemented');assert.ok(p.issues.length);
});

test('server battle authority and restored views preserve passive stage rules without revealing opponent values',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),{BattleFlow}=await import('../server/battle-flow.mjs'),adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds();
 for(const holder of ['player','enemy'])for(const source of ['self','enemy']){
  const session=adapter.createBattle({player:ids.slice(0,3),enemy:ids.slice(3,6),seed:7041,captureFrames:true}),b=session.battle,m={...strike,attack_stat_source:source},idle={...strike,skill_id:'fixture_idle',power:1,priority:-9};b.skills.set(m.skill_id,m);b.skills.set(idle.skill_id,idle);
  for(const side of ['player','enemy']){const f=active(b,side);f.base=base({character_id:f.base.character_id,name:f.base.name,phy_atk:side==='player'?120:210,phy_def:side==='player'?180:270,skillIds:[m.skill_id,idle.skill_id]});f.form=null;f.formDefs=[];f.transform=null;f.passive=null;f.passiveEffects=[];f.statuses=[];f.hp=f.maxHp=5000;f.stages.phy_atk=2;f.stages.phy_def=2;}
  ignore(active(b,holder),'all');const expected=go.previewDamage(b,'player',m),before=snap(b),rng=session.randomState();assert.throws(()=>session.resolveTurn({player:{type:'move',moveId:m.skill_id,ignore_opponent_stat_stage:false},enemy:{type:'move',moveId:idle.skill_id}}));assert.equal(snap(b),before);assert.deepEqual(session.randomState(),rng);
  let accepted;const resolve=session.resolveTurn;session.resolveTurn=actions=>(accepted=resolve(actions));const flow=new BattleFlow(adapter,session,'fixture_passive_ignore',()=>{}),send=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:b.turn,...extra});send('player','battle_ack');send('enemy','battle_ack');send('player','action',{action:{type:'move',moveId:m.skill_id}});send('enemy','action',{action:{type:'move',moveId:idle.skill_id}});assert.equal(flow.phase,'playback');assert.equal(accepted.events.find(e=>e.type==='move'&&e.side==='player').actualDamage,expected.actualDamage);const rankBefore=JSON.stringify(Object.fromEntries(['player','enemy'].map(side=>[side,active(b,side).stages])));const afterRng=session.randomState();flow.setPaused(true);
  for(const side of ['player','enemy']){const restored=flow.restore(side);assert.deepEqual(restored.state,adapter.initialView(session,side));for(const key of ['hp','maxHp','stats','phy_atk','phy_def','base','passiveEffects'])assert.equal(Object.hasOwn(restored.state.opponent,key),false,key);for(const key of ['seed','randomState','stageIgnorePassives','attack','defense'])assert.equal(JSON.stringify(restored).includes('"'+key+'":'),false,key);}
  flow.setPaused(false);assert.equal(session.history.length,1);assert.deepEqual(session.randomState(),afterRng);assert.equal(JSON.stringify(Object.fromEntries(['player','enemy'].map(side=>[side,active(b,side).stages]))),rankBefore);
 }
});
