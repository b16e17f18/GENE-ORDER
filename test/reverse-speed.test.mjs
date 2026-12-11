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

const id='field_reverse_speed',definition=defenses.get(id),contract=get('geneOrderReverseSpeedField'),gp=get('geneOrderPassives');
const hit={...strike,cost:0},fieldMove={...hit,skill_id:'field',name:'反転設置',category:'status',power:0,battle_effect1:id,battle_effect_chance1:100,target:'enemy'};
function board({ownSpeed=200,otherSpeed=100,moves=[hit,fieldMove],...rest}={}){const b=make({moves,player:[base({hp:10000,speed:ownSpeed,skillIds:moves.map(m=>m.skill_id)})],enemy:[base({hp:10000,speed:otherSpeed,skillIds:moves.map(m=>m.skill_id)})],...rest});for(const side of ['player','enemy'])active(b,side).energy=7;return b;}
const install=(b,side='player',patch={})=>go.installField(b,side,{...definition,...patch},[]);
const cast=(b,p=use('attack'),e=use('attack'))=>go.resolveTurn(b,{player:p,enemy:e});
const order=out=>Array.from(out.events.filter(e=>['move','charge'].includes(e.type)),e=>e.side);
const snap=b=>JSON.stringify(b,(_,v)=>Object.prototype.toString.call(v)==='[object Map]'?[...v]:Object.prototype.toString.call(v)==='[object Set]'?[...v]:v);

test('generic reversal definition uses the existing battle effect columns plus optional entry target and remains unassigned',()=>{
 assert.equal(read('data/battle_effect.csv').split(/\r?\n/)[0].split(',').length,22);assert.equal(definition.turn,3);assert.equal(definition.field_target,'both');assert.equal(definition.field_clearable,true);assert.equal(go.battleEffectKind(definition),'field-reverse-speed');assert.equal(go.isFieldKind('field-reverse-speed'),true);for(const m of skills.values())assert.ok(!go.moveEffects(m).some(s=>s.table==='battleEffects'&&s.id===id));
});
for(const side of ['player','enemy'])test('normal and reversed equal-priority actions use the same real SP, installed by '+side,()=>{
 const b=board();assert.deepEqual(order(cast(b)),['player','enemy']);const speeds=['player','enemy'].map(s=>go.effectiveSpeed(b,s));install(b,side);assert.equal(b.fields.shared.size,1);assert.equal(b.fields.player.size+b.fields.enemy.size,0);assert.deepEqual(order(cast(b)),['enemy','player']);assert.deepEqual(['player','enemy'].map(s=>go.effectiveSpeed(b,s)),speeds);
});
for(const priority of [-1,1,4,7])test('priority '+priority+' retains precedence independently of reversed SP',()=>{
 const m={...hit,skill_id:'priority',priority},b=board({moves:[hit,m]});install(b);assert.deepEqual(order(cast(b,use('priority'),use('attack'))),priority>0?['player','enemy']:['enemy','player']);
});
for(const reversed of [false,true])for(const draw of [.1,.9])test('tied SP keeps the exact single tie draw, reversed='+reversed+', random='+draw,()=>{
 let rolls=0;const b=board({ownSpeed:100,otherSpeed:100,random:()=>{rolls++;return draw;}});if(reversed)install(b);assert.deepEqual(order(cast(b)),draw<.5?['player','enemy']:['enemy','player']);assert.equal(rolls,1);
});
for(const modifiers of ['paralysis','stage-up','stage-down','tailwind','passive','combined'])test('existing effective SP including '+modifiers+' determines the reversed comparison without mutation',()=>{
 const b=board({ownSpeed:200,otherSpeed:137}),f=active(b);if(['paralysis','combined'].includes(modifiers))attach(f,'paralysis',4);if(['stage-up','combined'].includes(modifiers))f.stages.speed=2;if(modifiers==='stage-down')f.stages.speed=-4;if(['tailwind','combined'].includes(modifiers))go.installField(b,'player',defenses.get('追い風'),[]);if(['passive','combined'].includes(modifiers)){const p=gp.normalize({passive_id:'fixture_speed',name:'SP補正',passive_type1:'conditional_stat_multiplier',target_id1:'sp',value1:'2',condition1:''},elements,statusIds,types);assert.equal(p.status,'implemented');f.passive=p;f.passiveEffects=p.effects;}
 const speeds=['player','enemy'].map(s=>go.effectiveSpeed(b,s)),stages={...f.stages};assert.notEqual(speeds[0],speeds[1]);install(b);assert.deepEqual(order(cast(b)),speeds[0]<speeds[1]?['player','enemy']:['enemy','player']);assert.deepEqual({...f.stages},stages);assert.deepEqual(['player','enemy'].map(s=>go.effectiveSpeed(b,s)),speeds);
});
test('dodge priority and ordinary switch priority remain higher than ordinary attacks',()=>{
 const b=board();install(b);assert.equal(order(cast(b,use('attack'),use('skill_000')))[0],'enemy');
 const c=board({player:[base({hp:10000,speed:10,skillIds:['attack']}),base({character_id:'bench',hp:10000,skillIds:['attack']})]});install(c);const out=cast(c,{type:'switch',index:1});assert.equal(out.events.find(e=>['switch','move'].includes(e.type)).type,'switch');assert.equal(c.active.player,1);assert.ok(go.reverseSpeedActive(c));
});
test('both simultaneous switches share priority and compare reversed SP',()=>{
 const teams=side=>[base({character_id:side,hp:10000,speed:side==='player'?200:100,skillIds:['attack']}),base({character_id:side+'bench',hp:10000,skillIds:['attack']})],b=board({player:teams('player'),enemy:teams('enemy')});install(b);const out=cast(b,{type:'switch',index:1},{type:'switch',index:1});assert.deepEqual(Array.from(out.events.filter(e=>e.type==='switch'),e=>e.side),['enemy','player']);assert.ok(go.reverseSpeedActive(b));
});
test('charge start and release keep original priorities and fixed power while SP order reverses',()=>{
 const charge={...skills.get('skill_054'),skill_id:'charge',cost:0,power_rule:'',priority:0},b=board({moves:[hit,charge]});install(b);const first=cast(b,use('charge'));assert.deepEqual(order(first),['enemy','player']);const pending={...active(b).pending};assert.ok(pending);const second=cast(b,use('charge'));assert.deepEqual(order(second),['enemy','player']);assert.equal(second.events.find(e=>e.type==='move'&&e.side==='player').power,pending.power);assert.equal(active(b).pending,null);
});
test('installation affects the next order only; application turn counts toward the three-turn lifetime',()=>{
 const b=board();const first=cast(b,use('field'));assert.deepEqual(order(first),['player','enemy']);assert.ok(go.reverseSpeedActive(b));assert.deepEqual(order(cast(b)),['enemy','player']);assert.deepEqual(order(cast(b)),['enemy','player']);assert.equal(go.reverseSpeedActive(b),false);assert.deepEqual(order(cast(b)),['player','enemy']);
});
test('clearing during a turn never reorders the already selected actions',()=>{
 const clear={...fieldMove,skill_id:'clear',battle_effect1:'none',effect1:'clear_field',effect_target1:'enemy',effect_chance1:100},b=board({moves:[hit,clear]});install(b);assert.deepEqual(order(cast(b,use('attack'),use('clear'))),['enemy','player']);assert.equal(go.reverseSpeedActive(b),false);assert.deepEqual(order(cast(b)),['player','enemy']);
});
test('reapplication refreshes one global entry; multiple definitions cannot invert twice',()=>{
 const b=board();install(b);round(b);const refreshed=install(b,'enemy');assert.equal(refreshed.expires,b.turn+3);assert.equal(b.fields.shared.size,1);install(b,'player',{battle_effect_id:'fixture_reverse_second'});assert.equal(b.fields.shared.size,2);assert.deepEqual(order(cast(b)),['enemy','player']);
});
for(const duration of [1,2,4])test('CSV lifetime '+duration+' uses existing field expiration rules',()=>{
 const b=board();install(b,'player',{turn:duration});for(let i=0;i<duration;i++){assert.ok(go.reverseSpeedActive(b));assert.deepEqual(order(cast(b)),['enemy','player']);}assert.equal(go.reverseSpeedActive(b),false);assert.deepEqual(order(cast(b)),['player','enemy']);
});
test('Bashosen removes shared reversal and enemy fields, preserves own tailwind, and reinstalls own tailwind',()=>{
 const fan={...skills.get('skill_039'),cost:0},b=board({moves:[hit,fan]});install(b);go.installField(b,'player',defenses.get('追い風'),[]);go.installField(b,'enemy',defenses.get('field_spreading_fire'),[]);const out=cast(b,use(fan.skill_id));assert.equal(go.reverseSpeedActive(b),false);assert.ok(out.events.find(e=>e.type==='field-cleared').removed.includes(definition.name));assert.ok(b.fields.player.has('追い風'));assert.equal(b.fields.enemy.size,0);
});
test('unclearable reversal follows the existing field_clearable flag',()=>{
 const b=board();install(b,'enemy',{field_clearable:false});assert.deepEqual([...go.clearFields(b,'enemy')],[]);assert.ok(go.reverseSpeedActive(b));
});
test('reversal coexists with tailwind, both attribute fields, and periodic damage',()=>{
 const b=board();install(b);for(const name of ['field_sanctuary','field_abyss','追い風','field_spreading_fire'])go.installField(b,'player',defenses.get(name),[]);assert.equal(b.fields.shared.size,3);assert.equal(b.fields.player.size,1);assert.equal(b.fields.enemy.size,1);const hp=active(b,'enemy').hp,out=cast(b);assert.deepEqual(order(out),['enemy','player']);assert.ok(out.events.some(e=>e.type==='residual'&&e.field==='field_spreading_fire'));assert.ok(active(b,'enemy').hp<hp);
});
test('transformation and a KO replacement preserve the shared field',()=>{
 const lethal={...hit,skill_id:'lethal',power:99999},teams=[base({hp:10000,skillIds:['attack','lethal']}),base({character_id:'reserve',hp:10000,skillIds:['attack']})],b=board({moves:[hit,lethal],enemy:teams});install(b);const f=active(b),target=active(b,'enemy');Object.assign(f,go.transformedFighter(f,target));assert.ok(go.reverseSpeedActive(b));cast(b,use('lethal'),wait);assert.ok(target.fainted);assert.ok(go.reverseSpeedActive(b));assert.equal(b.active.enemy,1);
});
for(const rule of ['speed_advantage','target_speed_advantage'])test(rule+' uses unchanged effective SP ratios, independent of action-order reversal',()=>{
 assert.ok(get('geneOrderPowerRules').reference(rule));const move={...hit,power_rule:rule},b=board({moves:[move]}),before=go.previewDamage(b,'player',b.skills.get('attack'));install(b);const after=go.previewDamage(b,'player',b.skills.get('attack'));assert.equal(after.power,before.power);assert.equal(after.actualDamage,before.actualDamage);
});
for(const source of ['self','enemy'])for(const reference of ['attack','defense'])test('SP '+reference+' reference from '+source+' is unchanged by reversal',()=>{
 const move={...hit,attack_stat:reference==='attack'?'speed':'phy_atk',attack_stat_source:source,defense_stat:reference==='defense'?'speed':'phy_def'},b=board({moves:[move]}),before=go.previewDamage(b,'player',b.skills.get('attack'));install(b);const after=go.previewDamage(b,'player',b.skills.get('attack'));assert.equal(after.actualDamage,before.actualDamage);assert.equal(after.attack,before.attack);assert.equal(after.defense,before.defense);
});
test('AI recognizes reversal benefits for slower actors and drawbacks for faster actors without state/RNG changes',()=>{
 const score=ownSpeed=>{let rolls=0;const b=board({ownSpeed,otherSpeed:100,random:()=>{rolls++;return .99;}}),before=snap(b),c=ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).find(c=>c.action.moveId==='field');assert.equal(snap(b),before);assert.equal(rolls,0);assert.ok(Number.isFinite(c.score));return c.score;};assert.ok(score(50)>score(200));
});
test('AI same-priority danger follows the shared comparator, while higher priority is unchanged',()=>{
 const lethal={...hit,power:99999},b=board({moves:[lethal]});const candidate=()=>ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).find(c=>c.action.moveId==='attack');const faster=candidate();install(b);const slower=candidate();assert.ok(slower.score<faster.score);assert.equal(go.effectiveSpeed(b,'player'),200);
});
for(const patch of [{field_target:'self'},{field_target:'enemy'},{turn:0},{turn:1.5},{damage_type:'multiplier'},{damage_value:1},{start_delay:-1},{start_delay:1.5}])test('invalid reverse-field definition is rejected '+JSON.stringify(patch),()=>{
 const d={...definition,...patch};assert.ok(contract.issues(d).length);assert.equal(go.battleEffectKind(d),null);const b=board();b.battleEffects=new Map(b.battleEffects);b.battleEffects.set(id,d);assert.ok(go.moveAvailability(b.skills.get('field'),b).issues.length);assert.throws(()=>go.installField(b,'player',d,[]));
});

test('one-turn installation expires before it can change the next turn, rather than changing current order',()=>{
 const b=board();b.battleEffects=new Map(b.battleEffects);b.battleEffects.set(id,{...definition,turn:1});assert.deepEqual(order(cast(b,use('field'))),['player','enemy']);assert.equal(go.reverseSpeedActive(b),false);assert.deepEqual(order(cast(b)),['player','enemy']);
});
test('entry field passive installs global reversal before the first order decision',()=>{
 const p=gp.normalize({passive_id:'fixture_entry_reverse',name:'反転登場',passive_type1:'on_entry_field_effect',target_id1:id,value1:'1',condition1:''},elements,statusIds,types,defenses);assert.equal(p.status,'implemented');const b=board({passives:new Map([[p.passive_id,p]]),player:[base({hp:10000,speed:200,skillIds:['attack'],passive_id:p.passive_id})]});assert.ok(go.reverseSpeedActive(b));assert.deepEqual(order(cast(b)),['enemy','player']);
});
test('an active reversal does not change AI risk for attacks with strictly greater priority',()=>{
 const fast={...hit,skill_id:'priority',priority:1,power:99999},lethal={...hit,power:99999},b=board({moves:[lethal,fast]});active(b,'enemy').base={...active(b,'enemy').base,skillIds:['attack']};const candidate=()=>ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).find(c=>c.action.moveId==='priority');const before=candidate();install(b);assert.equal(candidate().score,before.score);
});
test('AI sees clearing reversal as favorable for fast actors and tailwind as potentially harmful while reversed',()=>{
 const fan={...skills.get('skill_039'),cost:0},tail={...fieldMove,skill_id:'tail',battle_effect1:'追い風'},b=board({ownSpeed:100,otherSpeed:137,moves:[hit,tail,fan]});install(b);const reversed=ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})),tailScore=reversed.find(c=>c.action.moveId==='tail').score;go.clearFields(b,'enemy');const normal=ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true}));assert.ok(tailScore<normal.find(c=>c.action.moveId==='tail').score);
});

test('server initial views, live order and playback restore share a single public reversal field',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),{BattleFlow}=await import('../server/battle-flow.mjs'),{onlineInspectMarkup}=await import('../online-battle-markup.mjs');const adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds(),session=adapter.createBattle({player:ids.slice(0,3),enemy:ids.slice(3,6),seed:47402,captureFrames:true}),b=session.battle;
 b.skills=new Map(b.skills);for(const m of [hit,fieldMove])b.skills.set(m.skill_id,m);for(const side of ['player','enemy']){const f=b.teams[side][b.active[side]];f.base={...f.base,skillIds:['attack','field'],speed:side==='player'?200:100,energy_charge:0,regen_value:0,evasion_percent:0};f.form=null;f.formDefs=[];f.passive=null;f.passiveEffects=[];f.statuses=[];f.energy=7;f.hp=f.maxHp=5000;}install(b);
 const packets=[],flow=new BattleFlow(adapter,session,'fixture_reverse',(side,packet)=>packets.push({side,packet})),command=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:b.turn,...extra}),ack=()=>{command('player','battle_ack');command('enemy','battle_ack');};ack();command('player','action',{action:use('attack')});command('enemy','action',{action:use('attack')});assert.equal(flow.phase,'playback');for(const side of ['player','enemy']){const update=packets.find(p=>p.side===side&&p.packet.type==='battle_update').packet;assert.deepEqual(Array.from(update.events.filter(e=>e.type==='move'),e=>e.side),side==='player'?['opponent','self']:['self','opponent']);assert.deepEqual(update.state.fields.self,update.state.fields.opponent);assert.equal(update.state.fields.self[0].turns,2);flow.setPaused(true);const restored=flow.restore(side);assert.deepEqual(restored.state,adapter.initialView(session,side));assert.match(onlineInspectMarkup(restored.state.self,true,'無',restored.state.fields.self),/SP行動順序反転/);for(const field of ['hp','maxHp','energy','stats','skills','seed'])assert.equal(Object.hasOwn(restored.state.opponent,field),false,field);}
 assert.equal(b.fields.shared.size,1);assert.equal(session.history.length,1);flow.setPaused(false);ack();assert.equal(session.history.length,1);assert.equal(b.turn,2);
});

