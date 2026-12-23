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
  return go.createBattle({elements:elementRows,effects,battleEffects:defenses,passives,powerRules,skills:new Map(moves.map(m=>[m.skill_id,m])),effectiveness:chart,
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
for(const element of elementRows.keys())for(const id of ids)test('current '+element+' application of '+id,()=>{
 const m=statusMove(id),b=make({moves:[m],enemy:[base({character_id:'target',element_1:element})]}),out=cast(b,m);
 const blocked=elementRows.get(element).status_immunity===id;
 assert.equal(isStatus(active(b,'enemy'),id),!blocked);
 assert.equal(out.events.filter(e=>e.type==='element-status-immune').length,blocked?1:0);
 if(blocked){const event=out.events.find(e=>e.type==='element-status-immune');assert.equal(event.status,id);assert.equal(event.element,element);assert.equal(get("describeGeneOrderEvent")(event),event.actor+"は"+event.name+"にならない！");}
});
test('either defensive attribute blocks statuses, deduplicated without changing attribute data',()=>{
 const b=make({enemy:[base({element_1:'fire',element_2:'thunder'})]}),f=active(b,'enemy');
 assert.ok(go.statusApplicationBlock(f,'burn'));assert.ok(go.statusApplicationBlock(f,'paralysis'));assert.equal(go.statusApplicationBlock(f,'frostbite'),null);
 assert.deepEqual([...go.currentElements(f)],['fire','thunder']);
});
test('player and enemy share immunity while damage and other effect slots still execute',()=>{
 for(const side of ['player','enemy']){
  const m={...strike,cost:0,effect1:'burn',effect_target1:'enemy',effect_chance1:100,effect2:'bf_pd_down1',effect_target2:'enemy',effect_chance2:100},b=make({moves:[m],player:[base({element_1:'fire'})],enemy:[base({element_1:'fire'})]});
  const other=side==='player'?'enemy':'player',f=active(b,other),out=cast(b,m,side);
  assert.ok(f.hp<f.maxHp);assert.equal(isStatus(f,'burn'),false);assert.equal(f.stages.phy_def,-1);assert.equal(out.events.filter(e=>e.type==='element-status-immune').length,1);
 }
});
test('temporary current elements, form profile, and transform profile determine immunity instead of base',()=>{
 const f=active(make());assert.equal(go.statusApplicationBlock(f,'burn'),null);
 f.currentElements=['fire','ice'];assert.ok(go.statusApplicationBlock(f,'burn'));assert.ok(go.statusApplicationBlock(f,'frostbite'));
 f.currentElements=null;f.form={base:{...f.base,element_1:'thunder',element_2:'ice'}};assert.ok(go.statusApplicationBlock(f,'paralysis'));assert.equal(go.statusApplicationBlock(f,'burn'),null);
 f.transform={base:{...f.base,element_1:'fire',element_2:null},passiveEffects:[]};assert.ok(go.statusApplicationBlock(f,'burn'));assert.equal(go.statusApplicationBlock(f,'paralysis'),null);
});
test('acquiring an immune attribute neither cures an existing status nor stops its residual damage/modifier',()=>{
 const m=statusMove('burn'),b=make({moves:[m]}),f=active(b,'enemy');cast(b,m);assert.ok(isStatus(f,'burn'));const turns=f.statuses[0].turns,hp=f.hp;
 f.currentElements=['fire'];round(b);assert.ok(isStatus(f,'burn'));assert.equal(f.statuses[0].turns,turns-1);assert.ok(f.hp<hp);assert.equal(go.statusApplicationBlock(f,'burn').element,'fire');
 const oldTurns=f.statuses[0].turns;cast(b,m);assert.equal(f.statuses[0].turns,oldTurns-1);
});
test('legacy missing/blank element metadata means no immunity and unknown IDs fail before battle entry',()=>{
 const m=statusMove('burn');for(const elements of [new Map(),new Map([['fire',{element_id:'fire'}]]),new Map([['fire',{element_id:'fire',status_immunity:''}]])]){
  const b=make({moves:[m],elements,enemy:[base({element_1:'fire'})]});cast(b,m);assert.ok(isStatus(active(b,'enemy'),'burn'));
 }
 assert.throws(()=>make({elements:new Map([['ice',{element_id:'ice',status_immunity:'freeze'}]])}),/ice.*status_immunity.*freeze/);
 assert.equal(contract.issues([...elementRows.values()],statusIds).length,0);
 assert.equal(contract.issues([{element_id:'ice',status_immunity:'unknown'}],statusIds)[0].field,'status_immunity');
});
test('CSV controls immunity without hardcoded attribute/status pairs',()=>{
 const m=statusMove('poison'),b=make({moves:[m],elements:new Map([['water',{element_id:'water',status_immunity:'poison'}]]),enemy:[base({element_1:'water'})]});cast(b,m);assert.equal(isStatus(active(b,'enemy'),'poison'),false);
});
test('status transfer cannot remove the source status when current attributes block the destination',()=>{
 const b=make(),actor=active(b),target=active(b,'enemy');attach(actor,'burn',3);target.currentElements=['fire'];const p=go.previewStatusTransfer(actor,target,effects.get('status_transfer_all'));
 assert.equal(p.moved.length,0);assert.ok(isStatus(p.actor,'burn'));assert.equal(p.actor.statuses[0].turns,3);assert.equal(isStatus(p.defender,'burn'),false);assert.ok(isStatus(actor,'burn'));
});
test('body-hit passive statuses also use elemental immunity',()=>{
 const b=make({moves:[{...strike,cost:0}],player:[base({element_1:'fire'})]}),target=active(b,'enemy');
 const type=[...types.types.values()].find(t=>t.phase==='body-hit-status');assert.ok(type);
 const p=gp.normalize({passive_id:'fixture',name:'fixture',passive_type1:type.passive_type_id,target_id1:'burn',value1:'1',condition1:'physical'},elements,statusIds,types);
 assert.equal(p.status,'implemented',JSON.stringify(p.issues));target.passive=p;target.passiveEffects=p.effects;cast(b,{...strike,cost:0});assert.equal(isStatus(active(b),'burn'),false);
});
test('AI observation, preview clones and playback snapshots preserve public element immunity',()=>{
 const m={...statusMove('burn'),effect2:'status_cure_all',effect_target2:'self',effect_chance2:100},b=make({moves:[m],enemy:[base({element_1:'fire'})]}),before=JSON.stringify(active(b,'enemy').statuses),board=ai.observe(b,'player',{revealFixedMoves:true});
 assert.ok(go.statusApplicationBlock(go.activeFighter(board,'enemy'),'burn'));
 const projection=go.previewDamage(board,'player',m);assert.equal(isStatus(projection.targetAfter,'burn'),false);assert.equal(JSON.stringify(active(b,'enemy').statuses),before);
 assert.ok(go.statusApplicationBlock(get('geneOrderUI').captureFrame(b).teams.enemy[0],'burn'));
 const guarded=ai.evaluate(board).find(c=>c.action.moveId===m.skill_id).score;b.teams.enemy[0].currentElements=['water'];const vulnerable=ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).find(c=>c.action.moveId===m.skill_id).score;assert.ok(guarded<vulnerable);
});

test('entry field status application respects the entrant current attributes',()=>{
 const b=make({player:[base(),base({character_id:'reserve',element_1:'fire'})]}),events=[];
 go.installField(b,'player',{...defenses.get('field_entry_status'),target_stat:'burn',field_target:'self'},events);
 const out=go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(b.active.player,1);assert.equal(isStatus(active(b),'burn'),false);assert.equal(out.events.filter(e=>e.type==='element-status-immune').length,1);
});
test('real received-element form gains immunity before following additional effects; triggering damage uses previous elements',()=>{
 const form=get('geneOrderFormData').normalize(rows('form').find(r=>r.form_id==='necroion_true')),forms=new Map([[form.form_id,form]]);
 const c=get('normalizeCharacter')(rows('character').find(r=>r.character_id==='character_053'),elements,get('masterIdLookup')(rows('species'),'species_id'));
 const p=gp.normalize({passive_id:'fixture_form',name:'fixture',passive_type1:'form_change',target_id1:'necroion_true',value1:'1',condition1:'received_element:thunder'},elements,statusIds,types,forms);assert.equal(p.status,'implemented');
 const m={...strike,element:'thunder',cost:0,effect1:'paralysis',effect_target1:'enemy',effect_chance1:100,effect2:'frostbite',effect_target2:'enemy',effect_chance2:100},b=make({moves:[m],player:[{...c,passive_id:p.passive_id}],passives:new Map([[p.passive_id,p]]),forms}),f=active(b);
 f.currentElements=['none'];const expected=go.previewDamage(b,'enemy',m);const out=cast(b,m,'enemy');assert.equal(f.form?.form_id,'necroion_true');assert.deepEqual([...go.currentElements(f)],['ice','thunder']);assert.equal(out.events.find(e=>e.type==='move').actualDamage,expected.actualDamage);assert.equal(f.statuses.length,0);assert.equal(out.events.filter(e=>e.type==='element-status-immune').length,2);
});
test('super adaptation grants current immunity and normal switch restores original element immunity',()=>{
 const p=gp.normalize({passive_id:'fixture_adapt',name:'fixture',passive_type1:'on_attack_element_change',target_id1:'used_element',value1:'1'},elements,statusIds,types),m={...strike,element:'fire',cost:0},b=make({moves:[m],player:[base({element_1:'water',passive_id:p.passive_id}),base({character_id:'reserve'})],passives:new Map([[p.passive_id,p]])});
 cast(b,m);assert.deepEqual([...go.currentElements(active(b))],['fire']);assert.ok(go.statusApplicationBlock(active(b),'burn'));
 go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});go.resolveTurn(b,{player:{type:'switch',index:0},enemy:wait});assert.deepEqual([...go.currentElements(active(b))],['water']);assert.equal(go.statusApplicationBlock(active(b),'burn'),null);
});
test('AI applies no contact-status penalty when the attacker current element prevents that status',()=>{
 const p=gp.normalize({passive_id:'fixture_contact',name:'fixture',passive_type1:'on_hit_inflict_status',target_id1:'burn',value1:'1',condition1:'physical'},elements,statusIds,types),m={...strike,cost:0},b=make({moves:[m],player:[base({element_1:'fire'})]}),f=active(b,'enemy');
 const score=()=>ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).find(c=>c.action.moveId===m.skill_id).score;
 const ordinary=score();f.passive=p;f.passiveEffects=p.effects;assert.equal(score(),ordinary);
 f.passiveEffects=[];active(b).currentElements=['water'];const vulnerable=score();f.passiveEffects=p.effects;assert.ok(score()<vulnerable);
});
test("character_064 unclassified category grants no species immunity or combat exception",()=>{
 const speciesRows=rows("species"),species=new Map(speciesRows.map(row=>[row.species_id,row]));
 const raw=rows("character").find(row=>row.character_id==="character_064");
 const names=get("masterIdLookup")(speciesRows,"species_id");
 const unknown=get("normalizeCharacter")(raw,elements,names);
 assert.equal(unknown.species_id,"unclassified");
 const battle=make({player:[unknown],species});
 const fighter=active(battle);
 assert.equal(fighter.speciesStatusImmunities.has("unclassified"),false);
 for(const status of ids)assert.equal(go.statusApplicationBlock(fighter,status),null,status);
 const angelSpecies=new Map(species);angelSpecies.set("angel",{species_id:"angel",name:"天使族",status_immunity:""});
 const angel=make({player:[{...unknown,species_id:"angel"}],species:angelSpecies});
 for(const status of ids)assert.equal(go.statusApplicationBlock(active(angel),status),null,status);
});