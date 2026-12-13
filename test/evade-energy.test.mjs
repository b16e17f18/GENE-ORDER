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

const evade=['on_evade_en_restore','en',2];
for(const side of ['player','enemy'])for(const attackType of ['physical','special'])test(side+' restores configured EN after evading '+attackType+' damage',()=>{
 const b=battle({own:[evade],foe:[evade],move:{...hit,attack_type:attackType}}),other=side==='player'?'enemy':'player',f=active(b,side);f.dodgeActive=true;
 const e=cast(b,side==='player'?wait:use('attack'),side==='enemy'?wait:use('attack')).events;
 assert.equal(f.energy,3);assert.equal(active(b,other).energy,1);assert.equal(triggers(e,'evaded-energy').length,1);assert.equal(triggers(e,'evaded-energy')[0].side,side);assert.equal(triggers(e,'evaded-energy')[0].recoveredEnergy,2);assert.equal(f.passiveState.uses.get(1),1);
 assert.ok(e.findIndex(x=>x.type==='evaded')<e.findIndex(x=>x.phase==='evaded-energy'));assert.equal(e.filter(x=>x.type==='move')[0].damage,0);
});
for(const initial of [0,5,6,7])test('EN '+initial+' respects the existing cap and reports only actual recovery',()=>{
 let rolls=0;const b=battle({foe:[evade],random:()=>{rolls++;return .99;}}),f=active(b,'enemy');f.energy=initial;f.dodgeActive=true;const e=cast(b).events;
 assert.equal(f.energy,Math.min(7,initial+2));assert.equal(triggers(e,'evaded-energy').length,initial===7?0:1);if(initial<7)assert.equal(triggers(e,'evaded-energy')[0].recoveredEnergy,Math.min(2,7-initial));assert.equal(rolls,0);
});
for(const mode of ['ordinary-hit','ignore-dodge','immunity','decoy','position-miss','status','no-attack'])test(mode+' does not count as successful evasion',()=>{
 const move=mode==='status'?{...statusMove('poison'),skill_id:'attack'}:mode==='ignore-dodge'?{...hit,hit_type:'ignore_dodge'}:hit;
 const b=battle({foe:[evade,...(mode==='immunity'?[['element_immunity','none',1]]:[])],move}),f=active(b,'enemy');
 if(['ignore-dodge','immunity','position-miss'].includes(mode))f.dodgeActive=true;
 if(mode==='decoy')f.decoy={hp:50,maxHp:50};
 if(mode==='position-miss')f.pending={moveId:'attack',definition:{battle_effect_group:'position',weak_hit_type:'sure_hit'}};
 const e=mode==='position-miss'?(assert.equal(go.previewDamage(b,'player',move).reason,'position-miss'),[]):cast(b,mode==='no-attack'?wait:use('attack')).events;assert.equal(f.energy,1);assert.equal(triggers(e,'evaded-energy').length,0);
});
for(const success of [true,false])test('dodge action without an incoming attack never restores EN, success='+success,()=>{
 const d=skills.get('skill_000'),b=battle({own:[evade],move:d,random:()=>success?0:.99});active(b).base.evasion_percent=50;
 const e=cast(b,use(d.skill_id)).events;assert.ok(e.some(e=>e.type==='dodge-attempt'&&e.success===success));assert.equal(active(b).energy,1);assert.equal(triggers(e,'evaded-energy').length,0);
});
test('successful common dodge restores once and coexists with action and evade stage passives',()=>{
 const d=skills.get('skill_000'),b=battle({own:[evade,['on_dodge_action_stat_stage','pd',2],['on_evade_stat_stage','sa',1]],move:hit,random:()=>0});b.skills.set(d.skill_id,d);active(b).base.evasion_percent=50;
 const e=cast(b,use(d.skill_id),use('attack')).events;assert.equal(active(b).energy,3);assert.equal(active(b).stages.phy_def,2);assert.equal(active(b).stages.sp_atk,1);assert.equal(triggers(e,'evaded-energy').length,1);
});
test('multiple EN slots clamp independently, zero is silent, and each later evaded move can restore again',()=>{
 const b=battle({foe:[['on_evade_en_restore','en',0],evade,['on_evade_en_restore','en',9]]}),f=active(b,'enemy');f.dodgeActive=true;const e=cast(b).events;assert.equal(f.energy,7);assert.deepEqual(Array.from(triggers(e,'evaded-energy'),e=>e.recoveredEnergy),[2,4]);
 f.energy=1;f.dodgeActive=true;const second=cast(b).events;assert.equal(f.energy,7);assert.equal(triggers(second,'evaded-energy').length,2);assert.equal(f.passiveState.uses.get(2),2);
});
test('natural EN regeneration is separate from the immediate passive gain',()=>{
 const b=battle({foe:[evade]}),f=active(b,'enemy');f.base.energy_charge=1;f.dodgeActive=true;const e=cast(b).events;assert.equal(f.energy,4);assert.equal(triggers(e,'evaded-energy')[0].recoveredEnergy,2);assert.equal(e.find(x=>x.type==='energy'&&x.side==='enemy').recovered,1);
});
test('failed dodge action and fainted fighter cannot restore EN',()=>{
 const d=skills.get('skill_000'),b=battle({own:[evade],move:d,random:()=>0});attach(active(b),'paralysis');const e=cast(b,use(d.skill_id)).events;assert.equal(active(b).energy,1);assert.equal(e.some(x=>x.type==='dodge-attempt'),false);assert.equal(triggers(e,'evaded-energy').length,0);
 const dead=battle({foe:[evade]});active(dead,'enemy').hp=1;attach(active(dead,'enemy'),'poison');assert.equal(triggers(cast(dead,wait,wait).events,'evaded-energy').length,0);assert.equal(active(dead,'enemy').fainted,true);assert.equal(active(dead,'enemy').energy,1);
});
test('shared data validation accepts integer EN and blank condition, rejects unsupported values',()=>{
 assert.equal(types.types.has('on_evade_en_restore'),true);assert.deepEqual([...types.issues],[]);assert.equal(passive([evade]).status,'implemented');
 for(const [target,value,condition]of [['hp',1,''],['en',-1,''],['en',.5,''],['en','NaN',''],['en',1,'all']])assert.ok(gp.normalize({name:'Invalid',passive_type1:evade[0],target_id1:target,value1:String(value),condition1:condition},elements,statusIds,types).issues.length);
});
function dodgeScore(b){const board=ai.observe(b,'player',{revealFixedMoves:true});return ai.evaluate(board).find(c=>c.action.moveId==='skill_000').score;}
test('AI values successful evasion EN, respects the cap, ignores un-evadable attacks and does not mutate state or RNG',()=>{
 const d=skills.get('skill_000');let calls=0;const b=battle({own:[evade],move:hit,random:()=>{calls++;return 0;}});b.skills.set(d.skill_id,d);active(b).base.evasion_percent=50;const f=active(b),saved=f.passiveEffects;
 const before=snapshot(b),rewarded=dodgeScore(b);assert.equal(snapshot(b),before);assert.equal(calls,0);f.passiveEffects=[];const ordinary=dodgeScore(b);assert.ok(rewarded>ordinary);f.passiveEffects=saved;f.energy=7;const capped=dodgeScore(b);f.passiveEffects=[];assert.equal(dodgeScore(b),capped);
 f.energy=1;f.passiveEffects=saved;b.skills.set('attack',{...hit,hit_type:'ignore_dodge'});const ignored=dodgeScore(b);f.passiveEffects=[];assert.equal(dodgeScore(b),ignored);
});
