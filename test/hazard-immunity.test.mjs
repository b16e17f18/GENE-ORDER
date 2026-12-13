import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const ctx = vm.createContext({ document: { addEventListener() {} } });
for (const file of ['data-validation.js','passive.js','battle-core.js','battle-ai.js','bgm.js','dialogue-manager.js','app.js','go-ui.js']) vm.runInContext(read(file), ctx, { filename: file });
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
  return go.createBattle({species:speciesRows,elements:elementRows,effects,battleEffects:defenses,passives,powerRules,skills:new Map(moves.map(m=>[m.skill_id,m])),effectiveness:chart,
    player:player??[base({skillIds:moves.map(m=>m.skill_id)})],enemy:enemy??[base({character_id:'target',name:'Target',hp:2000})],random,...other});
}
const active = (b,s='player') => go.activeFighter(b,s);
const attach = (fighter,id,turns=effects.get(id).turn,patch={}) => fighter.statuses.push({definition:{...effects.get(id),...patch},turns});
const round = b => go.resolveTurn(b,{player:wait,enemy:wait});
const statusMove = id => ({ ...strike,skill_id:'give-'+id,name:id,category:'status',power:0,cost:0,effect1:id,effect_target1:'enemy',effect_chance1:100 });
const elementRows=new Map(rows('element').map(r=>[r.element_id,r]));
const gp=get('geneOrderPassives'),contract=get('geneOrderElementStatuses');
const cast=(b,m,side='player')=>go.resolveTurn(b,{[side]:use(m.skill_id),[side==='player'?'enemy':'player']:wait});
const isStatus=(f,id)=>f.statuses.some(s=>s.definition.effect_id===id);
const ids=['poison','burn','paralysis','frostbite','sleep'];

const speciesRows=new Map(rows('species').map(r=>[r.species_id,r]));
const snap=value=>JSON.stringify(value,(_,v)=>Object.prototype.toString.call(v)==='[object Map]'?[...v]:v);
const field=(b,id,patch={})=>go.installField(b,'enemy',{...defenses.get(id),field_target:'enemy',...patch},[]);
function entrant(element='wind',element2=null){const b=make({player:[base(),base({character_id:'reserve',name:'Reserve',element_1:element,element_2:element2})]});for(const f of b.teams.player)f.energy=5;return b;}
const swap=b=>go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});
for(const [id,element,immune]of [['field_entry_damage_20','wind',true],['field_entry_damage_20','water',false],['field_entry_damage','wind',false]])test('entry classification '+id+' / '+element,()=>{
 const b=entrant(element),f=b.teams.player[1];field(b,id);const out=swap(b);assert.equal(f.hp,immune||id==='field_entry_damage'?id==='field_entry_damage'?180:200:160);assert.equal(b.fields.player.has(id),true);assert.equal(out.events.filter(e=>e.type==='hazard-immune').length,immune?1:0);
});
for(const element of ['wind','water'])test('burning residual '+element+' respects current attributes, remains installed and expires normally',()=>{
 const b=make({player:[base({element_1:element})]});field(b,'field_spreading_fire');const out=round(b);assert.equal(active(b).hp,element==='wind'?200:180);assert.equal(b.fields.player.has('field_spreading_fire'),true);assert.equal(out.events.filter(e=>e.type==='hazard-immune').length,element==='wind'?1:0);round(b);round(b);assert.equal(b.fields.player.size,0);
});
for(const id of ['field_entry_damage_20','field_entry_stat','field_entry_en','field_entry_status'])test('all blocks every tagged entry action including test-only new hazard: '+id,()=>{
 const b=entrant('fire','wind'),f=b.teams.player[1];field(b,id,{hazard_type:'fixture_new_hazard'});const out=swap(b);assert.equal(f.hp,200);assert.equal(f.stages.phy_def,0);assert.equal(f.energy,5);assert.equal(f.statuses.length,0);assert.equal(out.events.filter(e=>e.type==='hazard-immune').length,1);
});
test('individual hazard types support semicolon lists and do not imply all',()=>{
 for(const immunity of ['thorns','thorns;burning']){const b=make({elements:new Map([['water',{element_id:'water',hazard_immunity:immunity}]]),player:[base({element_1:'water'})]}),f=active(b);assert.ok(go.hazardBlock(f,defenses.get('field_entry_damage_20')));assert.equal(!!go.hazardBlock(f,defenses.get('field_spreading_fire')),immunity.includes('burning'));assert.equal(go.hazardBlock(f,{hazard_type:'new_tag'}),null);assert.equal(go.hazardBlock(f,{hazard_type:''}),null);}
});
test('unclassified entry heal EN and status/stat effects still apply to wind',()=>{
 const b=entrant(),f=b.teams.player[1];f.hp=100;field(b,'field_entry_heal');field(b,'field_entry_en_up2');field(b,'field_entry_stat');field(b,'field_entry_status');const out=swap(b);assert.equal(out.events.find(e=>e.type==='entry-heal').recovered,20);assert.equal(f.hp,90);assert.equal(f.energy,7);assert.equal(f.stages.phy_def,-1);assert.ok(isStatus(f,'poison'));assert.equal(out.events.some(e=>e.type==='hazard-immune'),false);
});
test('unclassified tailwind sanctuary abyss and defense walls retain their multipliers for wind',()=>{
 const b=make({player:[base({element_1:'wind'})]}),f=active(b),before=go.effectiveSpeed(b,'player');field(b,'追い風');assert.equal(go.effectiveSpeed(b,'player'),before*1.5);
 for(const id of ['field_sanctuary','field_abyss','phy_protect2']){const d=defenses.get(id);field(b,id);assert.equal(go.hazardBlock(f,d),null);}
 const hit={...strike,cost:0},plain=make({moves:[hit],player:[base({element_1:'wind'})]});const a=go.previewDamage(plain,'enemy',hit),guarded=go.previewDamage(b,'enemy',hit);assert.ok(guarded.damage<a.damage);
 for(const [id,element]of [['field_sanctuary','light'],['field_abyss','dark']]){const move={...hit,element};assert.equal(go.fieldPowerMultiplier(move,[{definition:defenses.get(id),starts:1,expires:4}],1),1.3);}
});
test('ordinary damage and status are not hazards; earth and machine independently block poison',()=>{
 for(const patch of [{element_1:'earth',species_id:'beast'},{element_1:'water',species_id:'machine'},{element_1:'earth',species_id:'machine'}]){const m={...strike,cost:0,effect1:'poison',effect_target1:'enemy',effect_chance1:100},b=make({moves:[m],enemy:[base(patch)]});const out=cast(b,m);assert.ok(active(b,'enemy').hp<200);assert.equal(isStatus(active(b,'enemy'),'poison'),false);assert.equal(out.events.filter(e=>['species-status-immune','element-status-immune'].includes(e.type)).length,1);}
 const m=statusMove('poison'),b=make({moves:[m],enemy:[base({element_1:'wind'})]});cast(b,m);assert.ok(isStatus(active(b,'enemy'),'poison'));
});
test('current elements and form transitions immediately affect hazard immunity without curing old statuses',()=>{
 const b=make({player:[base({element_1:'water'})]}),f=active(b);attach(f,'poison',3);field(b,'field_spreading_fire');f.currentElements=['water','wind'];round(b);assert.equal(f.hp,170);assert.ok(isStatus(f,'poison'));
 f.currentElements=null;f.form={base:{...f.base,element_1:'wind',element_2:'ice'}};assert.ok(go.hazardBlock(f,defenses.get('field_spreading_fire')));f.form=null;assert.equal(go.hazardBlock(f,defenses.get('field_spreading_fire')),null);
 const transformed=go.transformedFighter(f,{...f,currentElements:['wind'],base:{...f.base,element_1:'wind'}});assert.ok(go.hazardBlock(transformed,defenses.get('field_spreading_fire')));
});
test('AI observation, entry prediction, residual forecast and display snapshots preserve all resistance metadata without mutation',()=>{
 const b=entrant(),f=b.teams.player[1];field(b,'field_entry_damage_20');field(b,'field_spreading_fire');const before=snap(b),board=ai.observe(b,'player',{revealFixedMoves:true}),p=go.previewSwitch(board,'player',1,'normal');assert.equal(go.activeFighter(p,'player').hp,200);assert.equal(go.previewTurnEndRecovery(go.activeFighter(p,'player'),200,{fields:go.fieldEffectsForSide(p,'player').values(),turn:p.turn}).residualDamage,0);assert.equal(snap(b),before);assert.deepEqual([...go.hazardImmunityLabels(f)],['設置物無効']);assert.ok(go.hazardBlock(get('geneOrderUI').captureFrame(b).teams.player[1],defenses.get('field_entry_damage_20')));
});
test('legacy missing columns grant no hazard/species immunity; invalid definitions are detected',()=>{
 const b=make({elements:new Map([['wind',{element_id:'wind'}]]),species:new Map([['machine',{species_id:'machine'}]]),player:[base({element_1:'wind',species_id:'machine'})]});assert.equal(go.hazardBlock(active(b),defenses.get('field_entry_damage_20')),null);assert.equal(go.statusApplicationBlock(active(b),'poison'),null);
 const h=get('geneOrderHazards');for(const value of ['bad tag','all;thorns','thorns;;burning','unknown'])assert.ok(h.issues([{element_id:'wind',hazard_immunity:value}],[...defenses.values()]).length,value);assert.ok(h.fieldIssues([{battle_effect_id:'bad',hazard_type:'all'}]).length);assert.ok(contract.issues([{species_id:'machine',status_immunity:'missing'}],statusIds,'species_id').length);
});
