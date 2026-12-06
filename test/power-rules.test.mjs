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




const rules=get('geneOrderPowerRules');
function board(moves,options={}){return make({moves,player:[base({hp:2000,skillIds:moves.map(m=>m.skill_id)})],enemy:[base({character_id:'other',hp:2000,skillIds:moves.map(m=>m.skill_id)})],...options});}
const powerMove=(group,patch={})=>({...strike,cost:0,power_rule:group,...patch});
function table(b,group,entries){b.powerRules=new Map(b.powerRules);b.powerRules.set(group,entries.map(([min,max,mult],i)=>({power_rule_id:group+'_'+i,power_rule_group:group,min_ratio:min,max_ratio:max,power_multiplier:mult})));}
function trait(f,type,target,value,condition=''){const p=gp.normalize({passive_id:'fixture',name:'fixture',passive_type1:type,target_id1:target,value1:String(value),condition1:condition},elements,statusIds,types);assert.equal(p.status,'implemented');f.passive=p;f.passiveEffects=p.effects;}

test('29 references retain valid five-column curves and verify formal assignments including unfinished curves',()=>{
 assert.equal(rules.references.size,29);assert.equal(Object.keys(rows('power_rule')[0]).length,5);assert.equal(rules.issues(rows('power_rule'),{complete:true}).length,0);
 for(const group of rules.references.keys()){
  const entries=powerRules.get(group);assert.ok(rules.supported(group,entries));for(const row of entries){const value=row.min_ratio;if(value>(rules.reference(group).domain.max))continue;const p=rules.preview(group,entries,81,value,100);assert.equal(p.multiplier,row.power_multiplier);assert.equal(p.power,Math.min(100,Math.round(81*row.power_multiplier)));}
 }
 for(const m of skills.values())if(m.power_rule&&m.power_rule!=='none'){
  assert.ok(rules.reference(m.power_rule),m.skill_id+': unknown reference');const entries=powerRules.get(m.power_rule);if(entries)assert.ok(rules.supported(m.power_rule,entries),m.skill_id);else assert.ok(go.moveAvailability(m,{effects,battleEffects:defenses,powerRules,effectiveness:chart}).issues.some(issue=>issue.includes('威力ルール')),m.skill_id+': missing curve must stay unavailable');
 }
});
for(const subject of ['self','target'])for(const id of cureIds)test(subject+' specific status '+id+' returns 0 or 1',()=>{
 const group=subject+'_status_'+id,b=board([powerMove(group)]),fighter=active(b,subject==='self'?'player':'enemy');assert.equal(go.powerReferenceValue(group,active(b),active(b,'enemy')),0);attach(fighter,id);assert.equal(go.powerReferenceValue(group,active(b),active(b,'enemy')),1);fighter.statuses=[];assert.equal(go.powerReferenceValue(group,active(b),active(b,'enemy')),0);
});
for(const group of ['self_status','target_status'])test('any-status '+group+' ignores bind and expired statuses',()=>{
 const b=board([powerMove(group)]),f=active(b,group==='self_status'?'player':'enemy');f.bind={definition:effects.get('bind'),turns:3};assert.equal(go.powerReferenceValue(group,active(b),active(b,'enemy')),0);attach(f,'poison',0);assert.equal(go.powerReferenceValue(group,active(b),active(b,'enemy')),0);attach(f,'burn',2);assert.equal(go.powerReferenceValue(group,active(b),active(b,'enemy')),1);
});
for(const subject of ['self','target'])test(subject+' HP percentage uses exact current ratio including boundary values',()=>{
 const group=subject+'_hp_percent',b=board([powerMove(group)]),f=active(b,subject==='self'?'player':'enemy');for(const ratio of [0,.001,.4999,.5,.9999,1]){f.hp=f.maxHp*ratio;assert.ok(Math.abs(go.powerReferenceValue(group,active(b),active(b,'enemy'))-ratio*100)<1e-9);}
});
for(const [group,side]of [['en_value','player'],['target_en_value','enemy']])test(group+' uses raw current EN 0..7',()=>{const b=board([powerMove(group)]);for(let en=0;en<=7;en++){active(b,side).energy=en;assert.equal(go.powerReferenceValue(group,active(b),active(b,'enemy')),en);}});
for(const subject of ['self','target'])for(const sign of ['positive','negative'])test(subject+' '+sign+' stage sum never cancels opposite signs',()=>{
 const group=subject+'_'+sign+'_stages',b=board([powerMove(group)]),f=active(b,subject==='self'?'player':'enemy');Object.assign(f.stages,{phy_atk:2,phy_def:-1,sp_atk:1,sp_def:-2,speed:0});assert.equal(go.powerReferenceValue(group,active(b),active(b,'enemy')),3);for(const stat of stats)f.stages[stat]=sign==='positive'?6:-6;assert.equal(go.powerReferenceValue(group,active(b),active(b,'enemy')),30);
});
test('SP and inverse SP use ranks, paralysis, passives and side field multipliers identically',()=>{
 const b=board([powerMove('speed_advantage'),powerMove('target_speed_advantage',{skill_id:'reverse'})]),f=active(b),target=active(b,'enemy');f.base={...f.base,speed:120};target.base={...target.base,speed:60};f.stages.speed=2;attach(f,'paralysis');trait(f,'conditional_stat_multiplier','sp',2);go.installField(b,'player',defenses.get('追い風'));
 assert.equal(go.powerReferenceValue('speed_advantage',f,target,{speedFields:{attacker:1.5,defender:1}}),600);assert.ok(Math.abs(go.powerReferenceValue('target_speed_advantage',f,target,{speedFields:{attacker:1.5,defender:1}})-100/6)<1e-9);const p=go.previewDamage(b,'player',b.skills.get('reverse'));assert.equal(p.power,80);
});
test('half-open bounds, exact points, power rounding, caps and no-match errors share one resolver',()=>{
 const group='self_hp_percent__test',b=board([powerMove(group)]);table(b,group,[[0,50,1],[50,100,1.5],[100,100,2]]);const rows=b.powerRules.get(group);assert.equal(rules.supported(group,rows),true);for(const [value,mult]of [[0,1],[49.999,1],[50,1.5],[99.99,1.5],[100,2]]){const p=rules.preview(group,rows,81,value,130);assert.equal(p.multiplier,mult);assert.equal(p.power,Math.min(Math.round(81*mult),130));}
 assert.equal(go.powerRuleAt(group,b.powerRules,100.01),null);assert.throws(()=>rules.preview(group,rows,80,101),/条件/);active(b).hp=active(b).maxHp*.5;const p=go.previewDamage(b,'player',{...b.skills.get('attack'),power:81,power_cap:100});assert.equal(p.power,100);assert.throws(()=>go.previewDamage(b,'player',powerMove('unknown')),/未対応/);
});
test('overlapping intervals, duplicate exact points, point-in-interval, invalid groups and gaps are rejected',()=>{
 const group='self_hp_percent',row=(id,min,max,mult=1)=>({power_rule_id:id,power_rule_group:group,min_ratio:min,max_ratio:max,power_multiplier:mult});
 for(const list of [[row('a',0,60),row('b',50,null)],[row('a',50,50),row('b',50,50)],[row('a',0,null),row('b',50,50)],[row('a',60,50)],[row('a',-1,null)],[row('a',0,null,0)],[{...row('a',0,null),power_rule_group:'bad'}]])assert.ok(rules.issues(list,{complete:true}).length);
 assert.ok(rules.issues([row('a',0,50),row('b',51,null)],{complete:true}).some(e=>e.message.includes('網羅')));assert.equal(rules.issues([row('a',0,50),row('b',50,null)],{complete:true}).length,0);
});
for(const [effect,en]of [['en_down1',4],['en_drain1',4],['en_set',7]])test('earlier '+effect+' changes execution-time EN before payment, not selection-time power',()=>{
 const m=powerMove('en_value',{cost:1}),change=move(effect,'enemy',{priority:9}),b=board([m,change]);active(b).energy=5;if(effect==='en_set')addEffect(b,'en_set',{damage_value:7});table(b,'en_value',Array.from({length:8},(_,value)=>[value,value,value+1]));const initial=go.previewDamage(b,'player',m).power,out=go.resolveTurn(b,{player:use(m.skill_id),enemy:use(change.skill_id)});assert.equal(initial,480);assert.equal(out.events.find(e=>e.type==='move'&&e.side==='player').power,80*(en+1));assert.equal(active(b).energy,en-1);
});
test('earlier status cure and prevention affect status rule values without fixed selection snapshots',()=>{
 const m=powerMove('self_status_poison'),cure=move('status_cure_poison','enemy',{priority:9}),b=board([m,cure]);attach(active(b),'poison');assert.equal(go.previewDamage(b,'player',m).power,120);const out=go.resolveTurn(b,{player:use(m.skill_id),enemy:use(cure.skill_id)});assert.equal(out.events.find(e=>e.type==='move'&&e.side==='player').power,80);
 const give=move('poison','enemy',{priority:9}),c=board([m,give]);active(c).timedEffects=go.previewProtectionEffect(active(c),effects.get('status_prevent_poison'),1).fighter.timedEffects;go.resolveTurn(c,{player:use(m.skill_id),enemy:use(give.skill_id)});assert.equal(active(c).statuses.length,0);assert.equal(go.powerReferenceValue(m.power_rule,active(c),active(c,'enemy')),0);
});
test('direct rank clearing and inversion change positive/negative sums without modifying base stats',()=>{
 const m=powerMove('self_positive_stages'),clear=move('clear_stat_stages','enemy',{priority:9}),b=board([m,clear]);active(b).stages.phy_atk=3;active(b).stages.phy_def=-1;const initial=snap(active(b).base),p=go.previewStageInversion(active(b));assert.equal(go.powerReferenceValue('self_positive_stages',p.fighter,active(b,'enemy')),1);assert.equal(go.powerReferenceValue('self_negative_stages',p.fighter,active(b,'enemy')),3);const out=go.resolveTurn(b,{player:use(m.skill_id),enemy:use(clear.skill_id)});assert.equal(out.events.find(e=>e.type==='move'&&e.side==='player').power,80);assert.equal(snap(active(b).base),initial);
});
test('form change HP ratio reads the current form max HP',()=>{
 const fd=get('geneOrderFormData'),forms=new Map(rows('form').map(fd.normalize).map(f=>[f.form_id,{...f,...Object.fromEntries(fd.skillColumns.map(k=>[k,'']))}])),species=get('masterIdLookup')(rows('species'),'species_id'),c=get('normalizeCharacter')(rows('character').find(r=>r.character_id==='character_040'),elements,species),m=powerMove('self_hp_percent');c.skillIds=[m.skill_id];const b=board([m],{player:[c],forms}),f=active(b);const old=f.maxHp;go.applyHPDamage(f,Math.ceil(old*.6));assert.ok(f.form);assert.notEqual(f.maxHp,old);assert.equal(go.powerReferenceValue(m.power_rule,f,active(b,'enemy')),f.hp/f.maxHp*100);
});
test('public AI receives no exact enemy EN and exposes conservative EN-based damage bounds',()=>{
 const m=powerMove('target_en_value'),b=board([m]);const forecasts=[];for(const en of [1,6]){active(b,'enemy').energy=en;const view=ai.observe(b,'player',{revealFixedMoves:true}),target=go.activeFighter(view,'enemy');assert.equal(target.energy,7);assert.deepEqual(Array.from(target.powerRuleKnowledge.energy),[0,7]);forecasts.push(go.previewDamage(view,'player',m));}assert.equal(forecasts[0].power,forecasts[1].power);assert.deepEqual({...forecasts[0].damageRange},{...forecasts[1].damageRange});const p=forecasts[0];assert.equal(p.uncertain,true);assert.equal(p.powerRange.min,80);assert.equal(p.powerRange.max,120);for(let en=0;en<=7;en++){active(b,'enemy').energy=en;const actual=go.previewDamage(b,'player',m).actualDamage;assert.ok(actual>=p.damageRange.min&&actual<=p.damageRange.max);}const before=snap(b);ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true}));assert.equal(snap(b),before);
});
test('enemy HP remains a public gauge interval, not a fixed exact percentage',()=>{
 const m=powerMove('target_hp_percent'),b=board([m]);const target=active(b,'enemy');target.hp=995;const view=ai.observe(b,'player',{revealFixedMoves:true}),snapshot=go.activeFighter(view,'enemy');assert.equal(snapshot.hp,1000);const p=go.previewDamage(view,'player',m);assert.equal(p.uncertain,true);assert.equal(p.powerRange.min,80);assert.equal(p.powerRange.max,120);assert.equal(p.referenceRange.min,49);assert.equal(p.referenceRange.max,50);
});


test('server uses exact target EN while public restore/control packets reveal no references, bounds or secret values',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),{BattleFlow}=await import('../server/battle-flow.mjs');const adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds(),session=adapter.createBattle({player:ids.slice(0,3),enemy:ids.slice(3,6),seed:6512,captureFrames:true}),b=session.battle,m=powerMove('target_en_value',{skill_id:'fixture_power_network',power:20,priority:9});b.skills=new Map(b.skills);b.skills.set(m.skill_id,m);
 for(const side of ['player','enemy']){const f=b.teams[side][b.active[side]];f.base={...f.base,skillIds:[m.skill_id,'skill_000'],regen_value:0,energy_charge:0,evasion_percent:0};f.passive=null;f.passiveEffects=[];f.statuses=[];f.energy=side==='player'?7:6;f.hp=f.maxHp;}
 const expected=go.previewDamage(b,'player',m);assert.equal(expected.power,30);const targetBefore=b.teams.enemy[b.active.enemy].hp;const exact=adapter.initialView(session,'player'),packets=[],flow=new BattleFlow(adapter,session,'fixture_power',(side,packet)=>packets.push({side,packet}));const command=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:b.turn,...extra});command('player','battle_ack');command('enemy','battle_ack');command('player','action',{action:use(m.skill_id)});command('enemy','action',{action:use('skill_000')});assert.equal(flow.phase,'playback');assert.equal(targetBefore-b.teams.enemy[b.active.enemy].hp,expected.actualDamage);flow.setPaused(true);
 for(const side of ['player','enemy']){const restored=flow.restore(side);assert.deepEqual(restored.state,adapter.initialView(session,side));assert.equal(restored.ackRequired,true);for(const key of ['hp','maxHp','energy','seed','powerRuleKnowledge'])assert.equal(Object.hasOwn(restored.state.opponent,key),false);const text=JSON.stringify(restored);assert.equal(text.includes('powerReferenceOverride'),false);assert.equal(text.includes('referenceRange'),false);assert.equal(text.includes('damageRange'),false);}
 const raw=session.history[0];assert.equal(raw.type,'turn');assert.ok(packets.some(packet=>packet.packet.events?.some(event=>event.type==='move')));assert.equal(exact.opponent.energy,undefined);
});
test('HP quantization cannot reveal hidden enemy values when two states share a public gauge',()=>{
 const m=powerMove('target_hp_percent'),b=board([m]),f=active(b,'enemy'),predictions=[];for(const hp of [991,999]){f.hp=hp;const observed=ai.observe(b,'player',{revealFixedMoves:true});predictions.push(go.previewDamage(observed,'player',m));}assert.equal(predictions[0].power,predictions[1].power);assert.deepEqual({...predictions[0].powerRange},{...predictions[1].powerRange});
});
test('AI incoming unknown EN uses the upper bound, while own target-EN attack uses the lower bound',()=>{
 const own=powerMove('target_en_value'),incoming=powerMove('en_value',{skill_id:'enemy_power'}),b=board([own,incoming]),view=ai.observe(b,'player',{revealFixedMoves:true});assert.equal(go.previewDamage(view,'player',own).power,80);const threat=go.previewDamage(view,'enemy',incoming);assert.equal(threat.power,120);assert.equal(threat.powerRange.min,80);assert.equal(threat.powerRange.max,120);
});


test('unknown EN damage envelope also covers overkill against an imprecise enemy HP gauge',()=>{
 const m=powerMove('target_en_value',{power:99999}),b=board([m]);active(b,'enemy').hp=991;const p=go.previewDamage(ai.observe(b,'player',{revealFixedMoves:true}),'player',m),actual=go.previewDamage(b,'player',m).actualDamage;assert.ok(p.damageRange.min<=actual);assert.ok(p.damageRange.max>=actual);
});
test('legacy HP-one incoming move includes the possible HP-one boost without reading secret HP',()=>{
 const m=powerMove('bf_hp_exact_1'),b=board([m]);active(b,'enemy').hp=1;const p=go.previewDamage(ai.observe(b,'player',{revealFixedMoves:true}),'enemy',m);assert.equal(p.power,Math.round(80*2.2857142857142856));assert.equal(p.powerRange.min,80);
});
