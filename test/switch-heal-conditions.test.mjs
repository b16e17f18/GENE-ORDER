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



const gp=get('geneOrderPassives');
const hit={...strike,cost:0,power:40};
const damage=['on_damage_en_restore','en',1],ko=['on_ko_stat_stage','sa',1],heal=['on_switch_out_heal','hp',.2],enemyStage=['on_hit_enemy_stat_stage','pd',-1],entry=['on_enemy_ko_en_restore','en',2];
function passive(specs,id='own') {const row={passive_id:id,name:id};specs.forEach(([type,target,value,condition=''],i)=>Object.assign(row,{['passive_type'+(i+1)]:type,['target_id'+(i+1)]:target,['value'+(i+1)]:String(value),['condition'+(i+1)]:condition}));const p=gp.normalize(row,elements,statusIds,types);assert.deepEqual([...p.issues],[]);return p;}
function battle({own=[],foe=[],bench=[],enemyBench=[],move=hit,random=()=>.99,...options}={}) {return make({moves:[move],player:[base({passive_id:'own',skillIds:[move.skill_id]}),...bench],enemy:[base({character_id:'foe',name:'Foe',hp:1000,speed:10,passive_id:'foe',skillIds:[move.skill_id]}),...enemyBench],passives:new Map([['own',passive(own)],['foe',passive(foe,'foe')]]),random,...options});}
const cast=(b,p=use('attack'),e=wait)=>go.resolveTurn(b,{player:p,enemy:e});
const triggers=(events,phase)=>events.filter(e=>e.type==='passive'&&e.phase===phase);
const snapshot=b=>JSON.stringify(b,(_,v)=>v instanceof Map?[...v]:v);
function give(f,specs,id='bench'){const p=passive(specs,id);f.passive=p;f.passiveEffects=p.effects;}

const healing=condition=>['on_switch_out_heal','hp',.2,condition];
const snap=b=>JSON.stringify(b,(_,v)=>Object.prototype.toString.call(v)==='[object Map]'?[...v]:Object.prototype.toString.call(v)==='[object Set]'?[...v]:v);
const reasons=['normal','relay','tail-purge','post-attack','forced','replacement'];
for(const condition of ['', 'normal','all'])for(const reason of reasons)test('switch recovery condition '+JSON.stringify(condition)+' / '+reason,()=>{
 const b=battle({own:[healing(condition)],bench:[base({character_id:'bench'})]}),f=active(b);f.hp=50;f.maxHp=203;
 const before=snap(b),projected=go.previewSwitch(b,'player',1,reason),applies=reason==='normal'||condition==='all'&&reason!=='replacement';assert.equal(projected.teams.player[0].hp,50+(applies?40:0));assert.equal(snap(b),before);assert.equal(projected.teams.player[1].hp,200);
});
for(const condition of ['', 'normal','all'])for(const [group,reason]of [['バトンタッチ','relay'],['bf_shed_tail','tail-purge'],['switch_after_attack','post-attack']])test('real own switching move '+reason+' / '+JSON.stringify(condition)+' triggers once after costs',()=>{
 const m={...hit,skill_id:'shift',name:'交代検証',category:'status',attack_type:'none',power:0,battle_effect1:group,battle_effect_chance1:100},b=battle({own:[healing(condition)],bench:[base({character_id:'bench'})],move:m}),f=active(b);f.maxHp=203;f.hp=180;const e=cast(b,{type:'move',moveId:'shift',switchIndex:1}).events,cost=reason==='tail-purge'?Math.floor(203*2/3):0;
 assert.equal(b.active.player,1);assert.equal(f.hp,Math.min(203,180-cost+(condition==='all'?40:0)));assert.equal(e.filter(e=>e.type==='heal'&&e.source==='passive').length,condition==='all'?1:0);assert.equal(triggers(e,'normal-switch-heal').length,condition==='all'?1:0);
});
for(const condition of ['', 'normal','all'])test('real forced withdrawal / '+JSON.stringify(condition),()=>{
 const m={...statusMove('force_switch'),skill_id:'force'},b=battle({own:[healing(condition)],bench:[base({character_id:'bench'})],move:m}),f=active(b);f.hp=50;f.maxHp=203;const e=cast(b,wait,{type:'move',moveId:'force'}).events;
 assert.equal(b.active.player,1);assert.equal(f.hp,condition==='all'?90:50);assert.equal(triggers(e,'normal-switch-heal').length,condition==='all'?1:0);assert.equal(e.filter(e=>e.type==='heal'&&e.source==='passive').length,condition==='all'?1:0);
});
test('normal/all heal only the outgoing individual, cap HP and retain recovery multiplier before cleanup',()=>{
 for(const condition of ['normal','all']){const b=battle({own:[healing(condition)],bench:[base({character_id:'bench'})]}),f=active(b);f.hp=50;const def=effects.get('hp_recovery_50');f.timedEffects.set(def.effect_id,{id:def.effect_id,definition:def,createdTurn:1,starts:1,expires:4});const before=snap(b),p=go.previewSwitch(ai.observe(b,'player',{revealFixedMoves:true}),'player',1,'normal');assert.equal(p.teams.player[0].hp,70);assert.equal(snap(b),before);const e=cast(b,{type:'switch',index:1}).events;assert.equal(f.hp,70);assert.equal(f.timedEffects.size,0);assert.equal(triggers(e,'normal-switch-heal').length,1);assert.equal(active(b).hp,200);}
 const b=battle({own:[healing('all')],bench:[base({character_id:'bench'})]}),f=active(b);f.hp=199;cast(b,{type:'switch',index:1});assert.equal(f.hp,200);
});
test('faint replacement and failed switches never activate withdrawal healing',()=>{
 const b=battle({own:[healing('all')],bench:[base({character_id:'bench'})]}),f=active(b);for(const reason of reasons){f.hp=0;f.fainted=true;assert.equal(go.previewSwitch(b,'player',1,reason).teams.player[0].hp,0);}f.fainted=false;f.hp=50;assert.throws(()=>go.previewSwitch(b,'player',0,'normal'),/交代先/);assert.equal(f.hp,50);
 const m={...hit,skill_id:'bad_shift',category:'status',power:0,battle_effect1:'bf_shed_tail',battle_effect_chance1:100},c=battle({own:[healing('all')],bench:[base({character_id:'bench'})],move:m}),actor=active(c);actor.hp=1;assert.ok(go.checkAction(c,'player',{type:'move',moveId:m.skill_id,switchIndex:1}));assert.equal(actor.hp,1);
});
test('choice cancellation and final confirmation do not recover twice',()=>{
 const m={...hit,skill_id:'shift',category:'status',power:0,battle_effect1:'switch_after_attack',battle_effect_chance1:100},b=battle({own:[healing('all')],bench:[base({character_id:'bench'})],move:m,manualSwitches:true}),f=active(b);f.hp=50;let out=cast(b,{type:'move',moveId:'shift'});assert.ok(out.pendingSwitch);assert.equal(f.hp,50);assert.equal(triggers(out.events,'normal-switch-heal').length,0);out=go.continueSwitch(b,'player',1);assert.equal(f.hp,90);assert.equal(triggers(out.events,'normal-switch-heal').length,1);assert.equal(out.events.filter(e=>e.type==='heal'&&e.source==='passive').length,1);
});
test('normal/all conditions validate with new or legacy type metadata and invalid values are rejected',()=>{
 assert.equal(types.types.get('on_switch_out_heal').condition_kind,'switch_reason');for(const condition of ['', 'normal','all'])assert.equal(passive([healing(condition)]).status,'implemented');
 for(const condition of ['special','forced','ALL','all;normal']){const p=gp.normalize({name:'bad',passive_type1:'on_switch_out_heal',target_id1:'hp',value1:'.2',condition1:condition},elements,statusIds,types);assert.ok(p.issues.some(e=>e.field==='condition1'));}
 const old=rows('passive_type').map(r=>r.handler==='on_switch_out_heal'?{...r,condition_kind:'none'}:r),catalog=gp.readTypes(old);assert.equal(catalog.issues.length,0);assert.equal(gp.normalize({name:'legacy',passive_type1:'on_switch_out_heal',target_id1:'hp',value1:'.2'},elements,statusIds,catalog).effects[0].condition.switchMode,'normal');
});
test('official revive and repair definitions use all and preserve the other effect descriptions',()=>{
 for(const [id,prefix]of [['passive_001','HP最大の時、1度だけHP1で耐える。'],['passive_007','無属性攻撃技の被ダメージを半減する。']]){const p=passives.get(id),effect=p.effects.find(e=>e.handler==='on_switch_out_heal');assert.equal(effect.condition.switchMode,'all');assert.equal(p.text,prefix+'控えに戻る時、最大HPの1/3を回復する。');}
});
test('AI special-switch projections match actual outgoing recovery without modifying live state',()=>{
 const m={...hit,skill_id:'shift',category:'status',power:0,battle_effect1:'switch_after_attack',battle_effect_chance1:100},b=battle({own:[healing('all')],bench:[base({character_id:'bench'})],move:m}),f=active(b);f.hp=50;const before=snap(b),old=go.previewSwitch,projections=[];go.previewSwitch=(...args)=>{const value=old(...args);if(args[3]==='post-attack')projections.push(value.teams.player[0].hp);return value;};try{assert.ok(ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).length);}finally{go.previewSwitch=old;}assert.ok(projections.includes(90));assert.equal(snap(b),before);cast(b,{type:'move',moveId:'shift',switchIndex:1});assert.equal(f.hp,90);
});
