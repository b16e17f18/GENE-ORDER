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


const gp=get('geneOrderPassives');
function passive(specs,id='fixture'){const row={passive_id:id,name:id,text:'検証用'};specs.forEach(([type,target,value,condition=''],i)=>Object.assign(row,{['passive_type'+(i+1)]:type,['target_id'+(i+1)]:target,['value'+(i+1)]:String(value),['condition'+(i+1)]:condition}));const p=gp.normalize(row,elements,statusIds,types);assert.deepEqual([...p.issues],[]);assert.equal(p.status,specs.length?'implemented':'pending');return p;}
function match(specs,{foe=[],moves=[{...strike,cost:0}],player,enemy,random=()=>.99,...options}={}){const own=passive(specs),other=foe.length?passive(foe,'other'):null;return make({moves,player:player??[base({passive_id:'fixture',skillIds:moves.map(m=>m.skill_id)})],enemy:enemy??[base({hp:2000,passive_id:other?'other':null,skillIds:moves.map(m=>m.skill_id),speed:10})],passives:new Map([['fixture',own],...(other?[['other',other]]:[])]),random,...options});}
const action=(b,p=use('attack'),e=wait)=>go.resolveTurn(b,{player:p,enemy:e});
const give=id=>({...strike,skill_id:'give',category:'status',power:0,cost:0,priority:5,effect1:id,effect_target1:'enemy',effect_chance1:100});

const reflectedEvents=result=>result.events.filter(event=>event.type==='reflected'&&event.source==='passive');
function reflectMatch(move={...strike,cost:0},foe=[['contact_damage_reflect','physical',.125]]){const b=match([],{foe,moves:[move]});const d=active(b,'enemy');d.maxHp=d.hp=401;return b;}
const immune=(condition='',target='water')=>['element_immunity',target,1,condition];
const status=(id='poison',patch={})=>({...give(id),element:'water',...patch});
const runMove=(b,m,side='player')=>go.resolveTurn(b,{[side]:use(m.skill_id),[side==='player'?'enemy':'player']:wait});
const exists=(f,id)=>f.statuses.some(s=>s.definition.effect_id===id);
const snap=b=>JSON.stringify(b,(_,v)=>Object.prototype.toString.call(v)==='[object Map]'?[...v]:v);
for(const condition of ['', 'attack','status','all'])test('category '+JSON.stringify(condition)+' selects attack/status immunity independently',()=>{
 const m=status(),b=match([],{foe:[immune(condition)],moves:[m]}),out=runMove(b,m),blocked=['status','all'].includes(condition);assert.equal(exists(active(b,'enemy'),'poison'),!blocked);assert.equal(out.events.filter(e=>e.type==='passive'&&e.phase==='element-immunity').length,blocked?1:0);
 const hit={...strike,element:'water',cost:0},a=match([],{foe:[immune(condition)],moves:[hit]}),hp=active(a,'enemy').hp;runMove(a,hit);assert.equal(active(a,'enemy').hp===hp,['','attack','all'].includes(condition));
});
for(const element of chart.keys())test('direct status immunity recognizes '+element+' including neutral',()=>{
 const m=status('poison',{element}),b=match([],{foe:[immune('all',element)],moves:[m]});runMove(b,m);assert.equal(exists(active(b,'enemy'),'poison'),false);
});
for(const [elementsUsed,blocked]of [[['fire',null],false],[['wind',null],false],[['water',null],true],[['fire','wind'],false],[['fire','water'],true],[['none',null],true]])test('except:fire|wind status immunity '+JSON.stringify(elementsUsed),()=>{
 const m=status('poison',{element:elementsUsed[0],element2:elementsUsed[1]}),b=match([],{foe:[immune('status','except:fire|wind')],moves:[m]});runMove(b,m);assert.equal(exists(active(b,'enemy'),'poison'),!blocked);
});
for(const id of ['poison','bf_pd_down2','bind','force_switch','en_down1'])test('direct enemy '+id+' is blocked once without blocking caster effect slots',()=>{
 const m=status(id,{effect2:'bf_pa_up1',effect_target2:'self',effect_chance2:100,effect3:id,effect_target3:'enemy',effect_chance3:100}),b=match([],{foe:[immune('all')],moves:[m],enemy:[base({passive_id:'other',skillIds:[m.skill_id]}),base({character_id:'reserve'})]});active(b,'enemy').energy=7;const out=runMove(b,m),f=b.teams.enemy[0];assert.equal(f.statuses.length,0);assert.equal(f.stages.phy_def,0);assert.equal(f.bind,null);assert.equal(f.energy,7);assert.equal(b.active.enemy,0);assert.equal(active(b).stages.phy_atk,1);assert.equal(out.events.filter(e=>e.type==='passive'&&e.phase==='element-immunity').length,1);
});
test('caster-only healing and buffs are neither blocked nor reported as blocked',()=>{
 const m=status('bf_heal_half',{effect_target1:'self',effect2:'bf_pa_up1',effect_target2:'self',effect_chance2:100}),b=match([],{foe:[immune('all')],moves:[m]});active(b).hp=20;const out=runMove(b,m);assert.equal(active(b).hp,120);assert.equal(active(b).stages.phy_atk,1);assert.equal(out.events.some(e=>e.type==='passive'&&e.phase==='element-immunity'),false);
});
test('mixed moves retain fields and own support while denying only direct enemy effects',()=>{
 const m=status('poison',{effect2:'bf_pa_up1',effect_target2:'self',effect_chance2:100,battle_effect1:'field_spreading_fire',battle_effect_chance1:100,battle_effect2:'field_sanctuary',battle_effect_chance2:100}),b=match([],{foe:[immune('all')],moves:[m]}),out=runMove(b,m);assert.equal(exists(active(b,'enemy'),'poison'),false);assert.equal(active(b).stages.phy_atk,1);assert.ok(b.fields.enemy.has('field_spreading_fire'));assert.ok(b.fields.shared.has('field_sanctuary'));assert.ok(out.events.some(e=>e.type==='residual'&&e.field==='field_spreading_fire'));
});
test('clear_field still removes opposing and shared fields through attribute immunity',()=>{
 const clear=[...effects.values()].find(e=>go.effectKind(e)==='clear-field');assert.ok(clear);const m=status(clear.effect_id),b=match([],{foe:[immune('all')],moves:[m]});go.installField(b,'enemy',defenses.get('追い風'),[]);go.installField(b,'enemy',defenses.get('field_sanctuary'),[]);const out=runMove(b,m);assert.equal(b.fields.enemy.size,0);assert.equal(b.fields.shared.size,0);assert.equal(out.events.some(e=>e.type==='passive'&&e.phase==='element-immunity'),false);
});
test('status transfer failure retains the user status and target remains unchanged',()=>{
 const m=status('status_transfer_all'),b=match([],{foe:[immune('status')],moves:[m]});attach(active(b),'poison',3);runMove(b,m);assert.ok(exists(active(b),'poison'));assert.equal(exists(active(b,'enemy'),'poison'),false);
});
test('status transform respects immunity of the copied target',()=>{
 const m=status('transform'),b=match([],{foe:[immune('all')],moves:[m]});const out=runMove(b,m);assert.equal(active(b).transform,undefined);assert.ok(out.events.some(e=>e.type==='transform-failed'));assert.equal(go.previewTransform(b,'player',m).success,false);
});
test('AI projections and forced-switch prediction use the same status gate without mutating live state',()=>{
 const m=status('bf_pd_down2',{effect2:'status_cure_all',effect_target2:'self',effect_chance2:100}),b=match([],{foe:[immune('all')],moves:[m]}),before=snap(b),board=ai.observe(b,'player',{revealFixedMoves:true}),p=go.previewDamage(board,'player',m);assert.equal(p.targetAfter.stages.phy_def,0);assert.ok(gp.statusMoveBlock(go.activeFighter(board,'enemy'),go.activeFighter(board,'player'),m));const score=ai.evaluate(board).find(c=>c.action.moveId===m.skill_id).score;assert.equal(snap(b),before);active(b,'enemy').passiveEffects=[];assert.ok(ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).find(c=>c.action.moveId===m.skill_id).score>score);
 const force=status('force_switch'),c=match([],{foe:[immune('status')],moves:[force],enemy:[base({passive_id:'other'}),base({character_id:'bench'})]});assert.equal(go.previewDamage(c,'player',force).forceSwitch.possible,false);
});
test('absorption remains attack-only and existing hostile-status immunity retains priority',()=>{
 const m=status(),b=match([],{foe:[['element_absorb','water',.25]],moves:[m]});runMove(b,m);assert.ok(exists(active(b,'enemy'),'poison'));
 const c=match([],{foe:[['hostile_status_move_immunity','none',1],immune('all')],moves:[m]}),out=runMove(c,m);assert.equal(out.events.filter(e=>e.type==='passive').length,1);assert.equal(out.events.find(e=>e.type==='passive').phase,'before-status-effect');
});
test('legacy type metadata and aliases still normalize blank as attack while new conditions validate',()=>{
 const typeRows=rows('passive_type'),legacy=gp.readTypes(typeRows.map(r=>r.handler==='element_immunity'?{...r,condition_kind:'none'}:r));assert.equal(legacy.issues.length,0);assert.equal(gp.normalize({name:'legacy',passive_type1:'element_immunity',target_id1:'water',value1:1},elements,statusIds,legacy).effects[0].condition.moveCategory,'attack');
 for(const condition of ['physical','enemy','both','ALL']){const p=gp.normalize({name:'bad',passive_type1:'element_immunity',target_id1:'water',value1:1,condition1:condition},elements,statusIds,types);assert.ok(p.issues.some(e=>e.field==='condition1'));}
 const alias=gp.readTypes([...typeRows,{...typeRows.find(r=>r.passive_type_id==='element_immunity'),passive_type_id:'fixture_element',aliases:'fixture_alias'}]);assert.equal(alias.issues.length,0);assert.equal(gp.normalize({name:'alias',passive_type1:'fixture_alias',target_id1:'water',value1:1,condition1:'all'},elements,statusIds,alias).effects[0].condition.moveCategory,'all');
});
