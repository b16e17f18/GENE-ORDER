import { battleSkillCatalog } from '../test-support/skill-catalog.mjs';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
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
  return go.createBattle({effects,battleEffects:defenses,passives,powerRules,skills:battleSkillCatalog(skills,moves),effectiveness:chart,
    player:player??[base({skillIds:moves.map(m=>m.skill_id)})],enemy:enemy??[base({character_id:'target',name:'Target',hp:2000})],random,...other});
}
const active = (b,s='player') => go.activeFighter(b,s);
const attach = (fighter,id,turns=effects.get(id).turn,patch={}) => fighter.statuses.push({definition:{...effects.get(id),...patch},turns});
const round = b => go.resolveTurn(b,{player:wait,enemy:wait});
const statusMove = id => ({ ...strike,skill_id:'give-'+id,name:id,category:'status',power:0,cost:0,effect1:id,effect_target1:'enemy',effect_chance1:100 });






const gp=get('geneOrderPassives'), fd=get('geneOrderFormData');
const forms=new Map(rows('form').map(fd.normalize).map(r=>[r.form_id,r]));
const species=get('masterIdLookup')(rows('species'),'species_id');
const characters=new Map(rows('character').filter(r=>r.name).map(r=>[r.character_id,get('normalizeCharacter')(r,elements,species)]));
const copen=()=>({...characters.get('character_040'),skillIds:['attack']}), quantum=()=>({...characters.get('character_043'),skillIds:['attack']});
const snap=v=>JSON.stringify(v,(_,x)=>x instanceof Map?[...x]:x instanceof Set?[...x]:x);
const setup=(who=copen(),options={})=>make({forms,player:[who,base({character_id:'reserve'})],enemy:[base({character_id:'enemy',hp:2000})],...options});
const damage=(b,n)=>{const events=[];go.applyHPDamage(active(b),n,{side:'player',events});return events;};

// Synthetic fixtures remain independent of the formally configured form skills.
const normalIds=['normal1','normal2','normal3','normal4'];
const fixedIds=['fixed1','fixed2','fixed3','fixed4'];
const allMoves=[...normalIds,...fixedIds].map((id,i)=>({...strike,skill_id:id,name:id,cost:0,power:40+i*5}));
function formBattle(slots={},options={}) {
 const definition=fd.normalize({...rows('form')[0],...Object.fromEntries(fd.skillColumns.map(k=>[k,''])),...slots});
 return setup({...copen(),skillIds:[...normalIds]}, {forms:new Map([[definition.form_id,definition]]),moves:allMoves,...options});
}
const triggerForm = b => damage(b,Math.ceil(active(b).hp-active(b).maxHp/2));
for(const count of [1,2,3,4])test('form overrides exactly '+count+' configured slots without changing individual original skills',()=>{
 const patch=Object.fromEntries(Array.from({length:count},(_,i)=>['skill'+(i+1),fixedIds[i]])),b=formBattle(patch),a=active(b),original=JSON.stringify(a.base);
 a.energy=5;a.moveUses.set('fixture_limited',1);triggerForm(b);
 assert.deepEqual([...go.battleSkills(a)],[...fixedIds.slice(0,count),...normalIds.slice(count)]);
 assert.equal(JSON.stringify(a.base),original);assert.equal(a.energy,5);assert.equal(a.moveUses.get('fixture_limited'),1);
 for(let i=0;i<count;i++){assert.equal(go.checkAction(b,'player',use(fixedIds[i])),'');assert.notEqual(go.checkAction(b,'player',use(normalIds[i])),'');}
});
test('blank slots inherit matching individual slots, including non-contiguous overrides and CSV 3-to-2 changes',()=>{
 for(const patch of [{},{skill2:'fixed2',skill4:'fixed4'},{skill1:'fixed1',skill2:'fixed2',skill3:'fixed3'},{skill1:'fixed1',skill2:'fixed2',skill3:''}]){
  const b=formBattle(patch);triggerForm(b);assert.deepEqual([...go.battleSkills(active(b))],normalIds.map((id,i)=>patch['skill'+(i+1)]||id));
 }
});
test('persistent form skills survive normal switching and explicit form removal restores original slots',()=>{
 const b=formBattle({skill1:'fixed1'}),a=active(b);triggerForm(b);go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});round(b);go.resolveTurn(b,{player:{type:'switch',index:0},enemy:wait});
 assert.equal(go.battleSkills(a)[0],'fixed1');go.clearForm(a,'player');assert.deepEqual([...go.battleSkills(a)],normalIds);
 assert.deepEqual([...go.battleSkills(active(formBattle({skill1:'fixed1'})))],normalIds);
});
test('nonpersistent form removal on switch restores original skills without resetting use history',()=>{
 const b=formBattle({skill1:'fixed1',persist_on_switch:'FALSE'}),a=active(b);triggerForm(b);a.moveUses.set('limit',1);go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});
 assert.deepEqual([...go.battleSkills(a)],normalIds);assert.equal(a.moveUses.get('limit'),1);
});
test('individual original skills are copied instead of aliasing party source arrays',()=>{
 const source={...copen(),skillIds:[...normalIds]},b=formBattle({}, {player:[source]});active(b).base.skillIds[0]='fixed1';assert.deepEqual(source.skillIds,normalIds);
});
test('form data diagnoses unknown and placeholder skills; missing legacy skill columns remain compatible',()=>{
 const chars=new Map(rows('character').map(r=>[r.character_id,r])),raw=rows('form')[0],catalog=new Map(allMoves.map(m=>[m.skill_id,m]));
 const legacy={...raw};for(const k of fd.skillColumns)delete legacy[k];assert.equal(fd.issues([legacy],chars,elements,()=>true,catalog).length,0);
 for(const id of ['missing','placeholder']){const defs=new Map([...catalog,['placeholder',{skill_id:'placeholder',name:''}]]);assert.ok(fd.issues([{...raw,skill1:id}],chars,elements,()=>true,defs).some(e=>e.field==='skill1'));}
 assert.throws(()=>formBattle({skill1:'missing'}),/技ID missing/);
 const q={...rows('form')[1],skill1:'normal1'};assert.ok(fd.issues([q],chars,elements,()=>true,catalog).some(e=>e.field==='skill1'));
});
test('Quantum element-linked appearance never changes its moves',()=>{
 const b=setup({...quantum(),skillIds:[...normalIds]},{moves:allMoves}),a=active(b);a.currentElements=['fire'];assert.match(go.battleAppearance(a).imageSrc,/character_043_fire/);assert.deepEqual([...go.battleSkills(a)],normalIds);
});
test('transform copies current form skills and overrides native form until switch clears transform',()=>{
 const b=formBattle({skill1:'fixed1'}),a=active(b),target=active(b,'enemy');triggerForm(b);target.base={...target.base,skillIds:['normal4','fixed4']};const p=go.transformedFighter(a,target);a.transform=p.transform;a.stages=p.stages;a.currentElements=p.currentElements;
 assert.deepEqual([...go.battleSkills(a)],['normal4','fixed4']);go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(go.battleSkills(a)[0],'fixed1');
 const copied=go.transformedFighter(active(b),a);assert.equal(go.battleSkills(copied)[0],'fixed1');
});
test('a move removed by mid-turn form change does not execute or consume EN',()=>{
 const hit={...strike,skill_id:'trigger',name:'trigger',cost:0,power:40,priority:9},b=formBattle({skill1:'fixed1'},{moves:[...allMoves,hit]}),a=active(b),enemy=active(b,'enemy');
 a.hp=77;a.base={...a.base,evasion_percent:0,regen_value:0,energy_charge:0};enemy.base={...enemy.base,skillIds:['trigger']};a.energy=7;
 const out=go.resolveTurn(b,{player:use('normal1'),enemy:use('trigger')});assert.equal(a.form.form_id,'copen_true');assert.ok(out.events.some(e=>e.type==='move-unavailable'&&e.side==='player'));assert.equal(out.events.filter(e=>e.type==='move'&&e.side==='player').length,0);assert.equal(a.energy,7);
});
test('form change clears a lost charge reservation but retains one for an inherited slot',()=>{
 for(const id of ['normal1','normal4']){const b=formBattle({skill1:'fixed1'}),a=active(b);a.pending={moveId:id,power:80};triggerForm(b);assert.equal(a.pending?.moveId??null,id==='normal1'?null:id);}
});
test('AI sees active form skills, retains original skills for reversion and predicts future form moves',()=>{
 const b=formBattle({skill1:'fixed1',skill3:'fixed3'}),a=active(b);let obs=ai.observe(b,'player',{revealFixedMoves:true});assert.ok(obs.skills.has('fixed1'));assert.ok(obs.skills.has('fixed3'));
 triggerForm(b);const before=snap(b);obs=ai.observe(b,'player',{revealFixedMoves:true});assert.deepEqual([...go.battleSkills(active(obs))],['fixed1','normal2','fixed3','normal4']);assert.deepEqual([...active(obs).base.skillIds],normalIds);
 const candidate=ai.choose(obs,{random:()=>.99}).action;assert.equal(go.checkAction(b,'player',candidate),'');assert.ok(ai.evaluate(obs).some(c=>c.action.moveId==='fixed1'));assert.ok(!ai.evaluate(obs).some(c=>c.action.moveId==='normal1'));assert.equal(snap(b),before);
 go.clearForm(active(obs),'player');assert.deepEqual([...go.battleSkills(active(obs))],normalIds);
});
test('preview and real attack agree after a form skill override without mutating preview state',()=>{
 const b=formBattle({skill1:'fixed1'}),a=active(b);triggerForm(b);a.energy=7;const before=snap(b),move=b.skills.get('fixed1'),p=go.previewDamage(b,'player',move);assert.equal(snap(b),before);const out=go.resolveTurn(b,{player:use('fixed1'),enemy:wait});assert.equal(out.events.find(e=>e.type==='move').actualDamage,p.actualDamage);
});
test('limited move usage remains enforced when a form adds another skill with the same use limiter',()=>{
 const b=formBattle({skill1:'fixed1'}),a=active(b);const limiter=[...defenses.values()].find(d=>d.max_uses!=null);assert.ok(limiter);b.skills.set('fixed1',{...b.skills.get('fixed1'),battle_effect1:limiter.battle_effect_id,battle_effect_chance1:100});a.moveUses.set(limiter.battle_effect_id,limiter.max_uses);triggerForm(b);assert.notEqual(go.checkAction(b,'player',use('fixed1')),'');assert.equal(a.moveUses.get(limiter.battle_effect_id),limiter.max_uses);
});

import {loadBattleAdapter} from '../server/battle-adapter.mjs';
import {BattleFlow} from '../server/battle-flow.mjs';
test('sparse and shorter individual movesets never expose empty skill IDs',()=>{
 const b=formBattle({skill4:'fixed4'},{player:[{...copen(),skillIds:['normal1']}]});triggerForm(b);assert.deepEqual([...go.battleSkills(active(b))],['normal1','fixed4']);
});
test('server validation, event snapshots, control lists and reconnect restore use the same form skills',()=>{
 const adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds(),others=ids.filter(id=>id!=='character_040'),session=adapter.createBattle({player:['character_040',...others.slice(0,2)],enemy:others.slice(2,5),seed:91234,captureFrames:true}),b=session.battle,a=active(b),enemy=active(b,'enemy');
 // Only fixture state changes: the server still executes its own shared engine and normalizers.
 const retained=a.base.skillIds[1],removed=a.base.skillIds[0],fixed=[...b.skills.values()].find(m=>m.category==='attack'&&m.cost<=3&&!a.base.skillIds.includes(m.skill_id)&&!go.moveAvailability(m,b).issues.length);
 assert.ok(fixed);a.formDefs=a.formDefs.map(d=>({...d,skill1:fixed.skill_id}));a.hp=77;a.energy=7;a.base={...a.base,evasion_percent:0};
 const trigger={...strike,skill_id:'fixture_trigger',name:'trigger',power:10,cost:0,priority:9};b.skills.set(trigger.skill_id,trigger);enemy.base={...enemy.base,skillIds:[trigger.skill_id],phy_atk:120};
 const out=session.resolveTurn({player:use(retained),enemy:use(trigger.skill_id)});assert.equal(a.form.form_id,'copen_true');assert.equal(session.checkAction('player',use(fixed.skill_id)),'');assert.notEqual(session.checkAction('player',use(removed)),'');
 const own=adapter.initialView(session,'player'),view=own.self;assert.equal(view.skills[0].id,fixed.skill_id);assert.equal(adapter.controls(session,'player').moves.some(m=>m.id===removed),false);
 const flow=new BattleFlow(adapter,session,'fixture_form_restore',()=>{});flow.phase='choice';flow.setPaused(true);flow.setPaused(false);const restored=flow.restore('player');assert.deepEqual(restored.state,own);assert.equal(restored.prompt.controls.moves[0].id,fixed.skill_id);
 const opponent=adapter.initialView(session,'enemy');assert.equal(JSON.stringify(opponent).includes('fixture_trigger'),true);assert.equal('skills' in opponent.opponent,false);
 const projected=adapter.projectResult(session,out,'player');assert.ok(projected.events.some(e=>e.state.self.skills[0].id===fixed.skill_id));
});

test('HP-cost form activation cannot leave a newly started charge for an overwritten slot',()=>{
 const b=formBattle({skill1:'fixed1'}),a=active(b),p=gp.normalize({passive_id:'fixture_charge_form',name:'Charge form',passive_type1:'form_change',target_id1:'copen_true',value1:'1',condition1:'self_hp_lte:1/2',passive_type2:'priority_move_hp_cost',target_id2:'hp',value2:'-0.5',condition2:'1'},elements,statusIds,types);
 assert.equal(p.status,'implemented');a.passive=p;a.passiveEffects=p.effects;a.hp=100;a.energy=3;
 b.skills.set('normal1',{...b.skills.get('normal1'),cost:1,priority:1,battle_effect1:'charge_attack',battle_effect_chance1:100});
 const out=go.resolveTurn(b,{player:use('normal1'),enemy:wait});assert.equal(a.form.form_id,'copen_true');assert.equal(a.pending,null);assert.ok(out.events.some(e=>e.type==='move-failed'));assert.equal(a.energy,4);
 assert.equal(go.checkAction(b,'player',use('fixed1')),'');
});


test('formal form skills override only populated slots and inherit the original individual skills',()=>{
 const character={...characters.get('character_040')},definition=forms.get('copen_true'),b=setup(character,{moves:[...skills.values()]}),a=active(b),original=[...character.skillIds];a.energy=7;triggerForm(b);
 assert.deepEqual([...go.battleSkills(a)],original.map((id,i)=>definition['skill'+(i+1)]||id));
 for(const column of fd.skillColumns){const id=definition[column];if(id){assert.ok(skills.has(id));assert.equal(go.checkAction(b,'player',use(id)),'');}}
 assert.deepEqual([...a.base.skillIds],original);assert.equal(a.energy,7);
});


const formMorph={skill_id:'fixture_form_morph',name:'へんしん検証',category:'status',attack_type:'none',element:'none',power:0,cost:2,priority:0,hit_type:'normal',effect1:'transform',effect_target1:'enemy',effect_chance1:100};
const formAttackMorph={...formMorph,skill_id:'fixture_attack_morph',category:'attack',attack_type:'physical',power:10,cost:1};
function morphBattle(move=formMorph,enemy=copen()) {
 const b=formBattle({}, {player:[{...copen(),skillIds:[move.skill_id]}],enemy:[{...enemy,skillIds:['normal1']}],moves:[...allMoves,move]});
 for(const side of ['player','enemy']){active(b,side).base={...active(b,side).base,evasion_percent:0};active(b,side).energy=7;}return b;
}
const awakenEnemy=b=>{const t=active(b,'enemy');go.applyHPDamage(t,Math.ceil(t.hp-t.maxHp/2),{side:'enemy'});assert.equal(t.form.form_id,'copen_true');};
for(const side of ['player','enemy'])test('true Copen rejects status transform from '+side+' with existing EN cost and failure log',()=>{
 const b=morphBattle(),targetSide=side==='player'?'enemy':'player',actor=active(b,side),target=active(b,targetSide);actor.base={...actor.base,skillIds:[formMorph.skill_id]};go.applyHPDamage(target,Math.ceil(target.hp-target.maxHp/2),{side:targetSide});
 const energy=actor.energy,before=snap(b),p=go.previewTransform(b,side,formMorph);assert.equal(p.success,false);assert.match(p.reason,/真の姿.*変身できない/);assert.equal(snap(b),before);
 const out=go.resolveTurn(b,{[side]:use(formMorph.skill_id),[targetSide]:wait});assert.equal(actor.transform,undefined);assert.ok(out.events.some(e=>e.type==='transform-failed'&&e.side===side&&/真の姿/.test(e.reason)));assert.equal(actor.energy,energy-formMorph.cost+go.effectiveEnergyCharge(actor,b.turn));
});
for(const alreadyChanged of [true,false])test('attack transform cannot copy a true form, including activation by the same hit: '+alreadyChanged,()=>{
 const b=morphBattle(formAttackMorph),a=active(b),target=active(b,'enemy');if(alreadyChanged)awakenEnemy(b);else target.hp=Math.floor(target.maxHp/2)+1;
 const before=snap(b),preview=go.previewDamage(b,'player',formAttackMorph);assert.equal(preview.transformation.success,false);assert.match(preview.transformation.reason,/真の姿/);assert.equal(snap(b),before);
 const out=go.resolveTurn(b,{player:use(formAttackMorph.skill_id),enemy:wait});assert.equal(target.form.form_id,'copen_true');assert.equal(a.transform,undefined);assert.ok(out.events.some(e=>e.type==='transform-failed'));assert.equal(out.events.find(e=>e.type==='move').actualDamage,preview.actualDamage);
});
test('copying normal Copen remains allowed but cannot activate true form even with native form definitions',()=>{
 const b=morphBattle(),a=active(b),target=active(b,'enemy');assert.equal(go.previewTransform(b,'player',formMorph).success,true);go.resolveTurn(b,{player:use(formMorph.skill_id),enemy:wait});assert.ok(a.transform);assert.equal(a.form,undefined);
 go.applyHPDamage(a,Math.ceil(a.hp-a.maxHp/2),{side:'player'});assert.equal(a.form,undefined);assert.ok(a.transform);assert.deepEqual([...go.battleSkills(a)],[...go.battleSkills(target)]);
});
for(const element of ['none','fire','water','thunder','ice','wind','earth','light','dark'])test('Quantum remains transformable in current '+element+' appearance',()=>{
 const b=morphBattle(formMorph,quantum()),target=active(b,'enemy'),actor=active(b);target.currentElements=[element];assert.equal(go.previewTransform(b,'player',formMorph).success,true);
 const appearance=go.battleAppearance(target).imageSrc;go.resolveTurn(b,{player:use(formMorph.skill_id),enemy:wait});assert.ok(actor.transform);assert.deepEqual([...go.currentElements(actor)],[element]);assert.equal(go.battleAppearance(actor).imageSrc,appearance);
});
test('AI preview respects transform refusal without mutating state or RNG',()=>{
 let rolls=0;const b=morphBattle();b.random=()=>{rolls++;return .99;};awakenEnemy(b);const before=snap(b),obs=ai.observe(b,'player',{revealFixedMoves:true});assert.equal(go.previewTransform(obs,'player',formMorph).success,false);ai.choose(obs,{random:()=>.99});assert.equal(rolls,0);assert.equal(snap(b),before);
});


test('form transform permission defaults to allowed for legacy blanks and permits explicit TRUE',()=>{
 for(const value of [undefined,'',true,'TRUE']){const b=morphBattle();awakenEnemy(b);const target=active(b,'enemy');target.form={...target.form,definition:{...target.form.definition,transform_allowed:value}};assert.equal(go.previewTransform(b,'player',formMorph).success,true);}
});
