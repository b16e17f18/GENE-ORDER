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
test('physical contact reflect floors attacker maximum HP percentage and matches preview once per move',()=>{
 const b=reflectMatch(),a=active(b),d=active(b,'enemy'),p=go.previewDamage(b,'player',b.skills.get('attack'));assert.equal(p.contactResponseDamage,25);const hp=a.hp,out=action(b);assert.ok(out.events.find(e=>e.type==='move').actualDamage>0);assert.equal(hp-a.hp,25);assert.equal(reflectedEvents(out).length,1);assert.equal(a.hp,p.actorHp);assert.equal(d.hp,p.targetHp);
});
for(const reason of ['special','evaded','chart-immune','passive-immune','decoy','zero-damage'])test('physical contact reflect excludes '+reason,()=>{
 const move={...strike,cost:0,attack_type:reason==='special'?'special':'physical',element:reason==='chart-immune'?'earth':reason==='passive-immune'?'water':'none'},b=reflectMatch(move,[['contact_damage_reflect','physical',.125],...(reason==='passive-immune'?[['element_immunity','water',1]]:[])]),d=active(b,'enemy');if(reason==='evaded')d.dodgeActive=true;if(reason==='chart-immune')d.base.element_1='wind';if(reason==='decoy')d.decoy={hp:2000,maxHp:2000};if(reason==='zero-damage')d.halfGuard=100;const p=go.previewDamage(b,'player',move),hp=active(b).hp,out=action(b);assert.equal(p.contactResponseDamage,0);assert.equal(reflectedEvents(out).length,0);assert.equal(active(b).hp,hp);if(reason!=='special')assert.equal(out.events.find(e=>e.type==='move').actualDamage,0);
});
test('lethal body hit still reflects once from the defeated defender using attacker maxHP',()=>{
 const b=reflectMatch();active(b,'enemy').hp=1;const p=go.previewDamage(b,'player',b.skills.get('attack')),out=action(b);assert.equal(active(b,'enemy').fainted,true);assert.equal(p.contactResponseDamage,25);assert.equal(reflectedEvents(out).length,1);assert.equal(active(b).hp,175);
});
test('reflection defeats attacker before secondary effects and never starts a reflection chain',()=>{
 const move={...strike,cost:0,effect1:'poison',effect_target1:'enemy',effect_chance1:100},b=match([['contact_damage_reflect','physical',.125]],{foe:[['contact_damage_reflect','physical',.125]],moves:[move]});active(b).hp=1;const p=go.previewDamage(b,'player',move),out=action(b);assert.equal(p.actorHp,0);assert.equal(active(b).fainted,true);assert.equal(reflectedEvents(out).length,1);assert.equal(active(b,'enemy').statuses.length,0);
});
test('repeat-count presentation still produces a single contact response per executed move',()=>{
 const b=reflectMatch({...strike,cost:0,repeat_count:5});const out=action(b);assert.equal(out.events.filter(e=>e.type==='move').length,1);assert.equal(reflectedEvents(out).length,1);
});
test('legacy special/all reflection targets remain supported without restricting existing CSV behavior',()=>{
 const b=reflectMatch({...strike,cost:0,attack_type:'special'},[['contact_damage_reflect','special',.125]]);assert.equal(reflectedEvents(action(b)).length,1);
});

const elementIds=[...new Set(rows('element').map(row=>row.element_id))];
const cleanSnapshot=value=>JSON.stringify(value,(_,entry)=>Object.prototype.toString.call(entry)==='[object Map]'||Object.prototype.toString.call(entry)==='[object Set]'?[...entry]:entry);
function absorbMatch(element='water',ratio=.25,movePatch={},extras=[]){const move={...strike,cost:0,element,...movePatch},b=match([],{foe:[['element_absorb',element,ratio],...extras],moves:[move]});const target=active(b,'enemy');target.hp=50;target.maxHp=401;return b;}
const absorbedEvents=out=>out.events.filter(e=>e.type==='absorbed');
function recoveryMod(b,id){const target=active(b,'enemy');target.timedEffects=go.previewRecoveryModifier(target,effects.get(id),b.turn).fighter.timedEffects;}

test('new catalog adds only one generic absorption type and preserves the existing catalog definitions',()=>{
 assert.equal(types.types.size,rows('passive_type').length);assert.equal(types.issues.length,0);assert.ok(types.types.has('element_absorb'));assert.equal(types.types.get('element_immunity').target_kind,'element');assert.equal(rows('passive').some(row=>[1,2,3].some(n=>row['passive_type'+n]==='element_absorb')),false);
});
for(const element of elementIds)for(const attack_type of ['physical','special'])test(element+' '+attack_type+' is absorbed once with max-HP recovery and exact live-preview agreement',()=>{
 const b=absorbMatch(element,.25,{attack_type}),target=active(b,'enemy'),before=cleanSnapshot(b),p=go.previewDamage(b,'player',b.skills.get('attack'));assert.equal(p.actualDamage,0);assert.equal(p.actualHeal,100);assert.equal(p.reason,'absorbed');assert.equal(p.targetHp,150);assert.equal(cleanSnapshot(b),before);const out=action(b);assert.equal(target.hp,150);assert.equal(absorbedEvents(out).length,1);assert.equal(absorbedEvents(out)[0].recovered,100);assert.equal(out.events.filter(e=>e.phase==='element-absorb').length,1);assert.equal(reflectedEvents(out).length,0);
});
for(const element of elementIds)test('single-element immunity retains '+element+' behavior and the alias-free CSV form',()=>{
 const move={...strike,cost:0,element},b=match([],{foe:[['element_immunity',element,1]],moves:[move]}),hp=active(b,'enemy').hp,p=go.previewDamage(b,'player',move),out=action(b);assert.equal(p.reason,'passive-immune');assert.equal(p.actualDamage,0);assert.equal(active(b,'enemy').hp,hp);assert.equal(absorbedEvents(out).length,0);
});
for(const element of elementIds)test('except:fire|wind '+(element==='fire'||element==='wind'?'allows ':'blocks ')+element,()=>{
 const move={...strike,cost:0,element},b=match([],{foe:[['element_immunity','except:fire|wind',1]],moves:[move]}),p=go.previewDamage(b,'player',move);assert.equal(p.reason==='passive-immune',!['fire','wind'].includes(element));const out=action(b);assert.equal(out.events.some(e=>e.phase==='element-immunity'),!['fire','wind'].includes(element));
});

test('mixed-element absorption blocks the whole move; dual matching elements and duplicate elements do not heal twice',()=>{
 for(const [first,second]of [['fire','water'],['water','fire'],['water','water']]){const b=absorbMatch('water',.25,{element:first,element2:second}),p=go.previewDamage(b,'player',b.skills.get('attack'));assert.equal(p.actualDamage,0);assert.equal(p.actualHeal,100);const out=action(b);assert.equal(absorbedEvents(out).length,1);assert.equal(active(b,'enemy').hp,150);}
});

test('mixed-element exclusion blocks any forbidden component and permits only completely exempt moves',()=>{
 for(const [first,second,blocked]of [['fire','wind',false],['wind','fire',false],['fire','water',true],['none','wind',true],['fire','fire',false]]){const move={...strike,cost:0,element:first,element2:second},b=match([],{foe:[['element_immunity','except:fire|wind',1]],moves:[move]});assert.equal(go.previewDamage(b,'player',move).reason==='passive-immune',blocked);}
 const b=match([],{foe:[['element_immunity','except:'+elementIds.join('|'),1]]});assert.notEqual(go.previewDamage(b,'player',b.skills.get('attack')).reason,'passive-immune');
});

for(const [ratio,expected]of [[0,0],[.1,40],[.253,101],[1,351]])test('absorption fraction '+ratio+' uses current maximum HP and existing floor/clamp rules',()=>{
 const b=absorbMatch('water',ratio),p=go.previewDamage(b,'player',b.skills.get('attack'));assert.equal(p.actualHeal,expected);assert.equal(p.actualDamage,0);action(b);assert.equal(active(b,'enemy').hp,50+expected);
});
for(const [id,expected]of [['hp_recovery_50',50],['hp_recovery_0',0],['hp_recovery_150',150],['hp_recovery_200',200]])test('absorption honors '+id+' without losing its immunity',()=>{
 const b=absorbMatch();recoveryMod(b,id);const p=go.previewDamage(b,'player',b.skills.get('attack'));assert.equal(p.actualHeal,expected);assert.equal(p.actualDamage,0);const out=action(b);assert.equal(active(b,'enemy').hp,50+expected);assert.equal(absorbedEvents(out)[0].recovered,expected);
});

test('full HP, a surviving decoy, dodge and chart immunity cannot disable an absorbing passive',()=>{
 const b=absorbMatch('earth'),target=active(b,'enemy');target.base.element_1='wind';target.dodgeActive=true;target.decoy={hp:7,maxHp:7};let p=go.previewDamage(b,'player',b.skills.get('attack'));assert.equal(p.reason,'absorbed');assert.equal(p.actualHeal,100);assert.equal(p.decoyDamage,0);let out=action(b);assert.equal(target.hp,150);assert.equal(target.decoy.hp,7);assert.equal(out.events.some(e=>e.type==='evaded'),false);target.hp=target.maxHp;p=go.previewDamage(b,'player',b.skills.get('attack'));assert.equal(p.actualHeal,0);assert.equal(p.actualDamage,0);out=action(b);assert.equal(absorbedEvents(out).length,1);assert.equal(target.hp,401);
});

test('absorption takes priority over immunity and contact reflection even when healing is prevented',()=>{
 const b=absorbMatch('water',.25,{},[['element_immunity','water',1],['contact_damage_reflect','physical',1]]);recoveryMod(b,'hp_recovery_0');const a=active(b),hp=a.hp,out=action(b);assert.equal(absorbedEvents(out).length,1);assert.equal(out.events.some(e=>e.phase==='element-immunity'),false);assert.equal(reflectedEvents(out).length,0);assert.equal(a.hp,hp);assert.equal(active(b,'enemy').hp,50);
});

test('three matching passive slots use the first matching absorption once, independent of rate size',()=>{
 const move={...strike,cost:0,element:'fire',element2:'water'},b=match([],{foe:[['element_absorb','water',.1],['element_absorb','fire',.5],['element_absorb','water',1]],moves:[move]});active(b,'enemy').hp=50;active(b,'enemy').maxHp=401;const out=action(b);assert.equal(active(b,'enemy').hp,90);assert.equal(absorbedEvents(out).length,1);assert.equal(out.events.find(e=>e.phase==='element-absorb').slot,1);
 const c=match([],{foe:[['element_absorb','wind',1],['element_absorb','water',.25],['element_absorb','water',.5]],moves:[move]});active(c,'enemy').hp=50;active(c,'enemy').maxHp=401;const out2=action(c);assert.equal(active(c,'enemy').hp,150);assert.equal(out2.events.find(e=>e.phase==='element-absorb').slot,2);
});

test('absorbed and immune attacks keep self effects but suppress opponent effects exactly as before',()=>{
 const move={...strike,cost:0,element:'water',effect1:'poison',effect_target1:'enemy',effect_chance1:100,effect2:'bf_pa_up1',effect_target2:'self',effect_chance2:100};for(const specs of [[['element_absorb','water',.25]],[['element_immunity','water',1]],[['element_immunity','except:fire|wind',1]]]){const b=match([],{foe:specs,moves:[move]}),p=go.previewDamage(b,'player',move);const out=action(b);assert.equal(active(b,'enemy').statuses.length,0);assert.equal(active(b).stages.phy_atk,1);assert.equal(out.events.some(e=>e.type==='status-applied'),false);assert.equal(active(b,'enemy').hp,p.targetHp);}
});

test('status moves are outside absorption and both ordinary/exclusion immunity',()=>{
 const move={...give('poison'),element:'water'};for(const specs of [[['element_absorb','water',.25]],[['element_immunity','water',1]],[['element_immunity','except:fire|wind',1]]]){const b=match([],{foe:specs,moves:[move]}),out=action(b,use('give'));assert.ok(out.events.some(e=>e.type==='status-applied'));assert.equal(absorbedEvents(out).length,0);assert.equal(out.events.some(e=>e.phase==='element-immunity'||e.phase==='element-absorb'),false);}
});

test('one logical charge attack absorbs on release only; repeated presentation never adds healing',()=>{
 const move={...skills.get('skill_054'),skill_id:'attack',element:'water',element2:null,power_rule:'none',cost:0,repeat_count:5,effect1:'none',effect2:'none',effect3:'none'},b=absorbMatch('water',.25,move);const start=go.previewDamage(b,'player',move);assert.equal(start.reason,'charging');assert.equal(start.actualHeal,0);assert.equal(go.previewRelease(b,'player',move,start).actualHeal,100);assert.equal(absorbedEvents(action(b)).length,0);assert.equal(active(b,'enemy').hp,50);const release=action(b);assert.equal(absorbedEvents(release).length,1);assert.equal(active(b,'enemy').hp,150);
});

test('direct-healing seal does not block automatic absorption and an expired recovery modifier is not reused',()=>{
 const move={...strike,cost:0,element:'water'},b=match([['heal_block','hp',1]],{foe:[['element_absorb','water',.25]],moves:[move]});const target=active(b,'enemy');target.hp=50;target.maxHp=401;target.timedEffects.set('old',{definition:effects.get('hp_recovery_0'),starts:0,expires:1});assert.equal(go.previewDamage(b,'player',move).actualHeal,100);action(b);assert.equal(target.hp,150);
});

for(const id of ['except:','except:bad','except:fire|bad','except:fire||wind','except:fire|','except:fire|fire','except:neutral|none'])test('invalid exclusion target is diagnosed: '+id,()=>{
 const p=gp.normalize({passive_id:'bad',name:'Bad',passive_type1:'element_immunity',target_id1:id,value1:'1'},elements,statusIds,types);assert.ok(p.issues.some(e=>e.field==='target_id1'));
});
for(const [target,value,condition]of [['bad','.25',''],['water','-1',''],['water','1.01',''],['water','',''],['water','not_number',''],['water','.25','status']])test('invalid absorption target/rate/condition is diagnosed '+JSON.stringify([target,value,condition]),()=>{
 const p=gp.normalize({passive_id:'bad',name:'Bad',passive_type1:'element_absorb',target_id1:target,value1:value,condition1:condition},elements,statusIds,types);assert.ok(p.issues.length>0);
});

for(const specs of [[['element_absorb','water',.25]],[['element_immunity','except:fire|wind',1]]])test('AI penalizes a blocked attack, agrees with live damage, and never mutates real state: '+specs[0][0],()=>{
 let rolls=0;const water={...strike,cost:0,element:'water'},fire={...water,skill_id:'allowed',element:'fire'},b=match([],{foe:specs,moves:[water,fire],random:()=>{rolls++;return .99;}});active(b,'enemy').hp=100;
 const before=cleanSnapshot(b),candidates=ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})),blocked=candidates.find(c=>c.action.moveId==='attack'),allowed=candidates.find(c=>c.action.moveId==='allowed');
 assert.equal(blocked.damage,0);assert.ok(allowed.damage>0);assert.ok(allowed.score>blocked.score);assert.equal(cleanSnapshot(b),before);assert.equal(rolls,0);
 const hp=active(b,'enemy').hp,preview=go.previewDamage(b,'player',water);action(b);assert.equal(active(b,'enemy').hp,Math.min(active(b,'enemy').maxHp,hp+preview.actualHeal));
});

test('absorbed damage ignores reference modifiers without mutating ranks or status and uses the current maximum HP',()=>{
 const b=absorbMatch('water',.25,{attack_stat:'speed',attack_stat_source:'enemy',defense_stat:'phy_atk',ignore_attack_stage:true,ignore_defense_stage:true,ignore_attack_status:true,ignore_defense_status:true}),f=active(b,'enemy');
 f.stages.speed=-4;f.stages.phy_atk=6;attach(f,'paralysis',4);f.maxHp=800;f.hp=100;
 const before=cleanSnapshot(b),p=go.previewDamage(b,'player',b.skills.get('attack'));assert.equal(p.actualHeal,200);assert.equal(cleanSnapshot(b),before);const out=action(b);assert.equal(absorbedEvents(out).length,1);assert.equal(f.hp,300);assert.equal(f.stages.speed,-4);assert.equal(f.stages.phy_atk,6);assert.ok(f.statuses.some(s=>s.definition.effect_id==='paralysis'));
});
