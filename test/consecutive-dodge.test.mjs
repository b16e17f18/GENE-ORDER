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


vm.runInContext(read('go-ui.js'),ctx);const ui=get('geneOrderUI');

const dodge=skills.get('skill_000'),hit={...strike,cost:0},build=(random=()=>.99)=>make({moves:[dodge,hit],player:[base({evasion_percent:80,skillIds:['attack']}),base({character_id:'reserve',evasion_percent:80,skillIds:['attack']})],random});
const attempt=b=>go.resolveTurn(b,{player:use('skill_000'),enemy:wait}).events.find(e=>e.type==='dodge-attempt');
test('consecutive executed dodges are 80,40,40 without cumulative reduction',()=>{const b=build();assert.deepEqual([attempt(b).chance,attempt(b).chance,attempt(b).chance],[80,40,40]);assert.equal(go.evasionRate(active(b),b.turn),40);});
test('successful and failed dodges both count as executions',()=>{for(const random of [()=>0,()=>.99]){const b=build(random);attempt(b);assert.equal(attempt(b).chance,40);}});
test('another executed move resets the sequence',()=>{const b=build();attempt(b);go.resolveTurn(b,{player:use('attack'),enemy:wait});assert.equal(attempt(b).chance,80);});
test('switching resets the original individual and does not relay the sequence',()=>{const b=build(),a=active(b);attempt(b);go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(a.dodgeUses,0);assert.equal(go.evasionRate(active(b),b.turn),80);go.resolveTurn(b,{player:{type:'switch',index:0},enemy:wait});assert.equal(attempt(b).chance,80);});
test('action failure does not count or erase the last executed dodge',()=>{const b=build();attempt(b);attach(active(b),'paralysis',1,{action_failure_chance:100});const out=go.resolveTurn(b,{player:use('skill_000'),enemy:wait});assert.ok(!out.events.some(e=>e.type==='dodge-attempt'));assert.equal(active(b).dodgeUses,1);assert.equal(attempt(b).chance,40);});
test('fractional rates are retained and the normal 100 percent cap precedes halving',()=>{const b=build(),f=active(b);f.base={...f.base,evasion_percent:85};attempt(b);assert.equal(attempt(b).chance,42.5);f.base={...f.base,evasion_percent:150};assert.equal(go.evasionRate(f,b.turn),50);});
test('UI snapshots, clones and AI preserve the sequence without preview consuming it',()=>{const b=build();attempt(b);const f=active(b),before=f.dodgeUses;assert.equal(go.evasionRate(go.cloneFighter(f),b.turn),40);assert.equal(go.evasionRate(ui.captureFrame(b).teams.player[0],b.turn),40);const board=ai.observe(b,'player',{revealFixedMoves:true});assert.equal(go.evasionRate(go.activeFighter(board,'player'),b.turn),40);go.previewDamage(b,'player',dodge);ai.choose(board,{random:()=>.99});assert.equal(f.dodgeUses,before);});

test('a failed EN check leaves the previous sequence intact',()=>{const b=build();attempt(b);b.skills.set('attack',{...hit,cost:7});active(b).energy=0;assert.equal(go.checkAction(b,'player',use('attack')),'ENが不足しています。');assert.equal(go.evasionRate(active(b),b.turn),40);});
test('an executed status move breaks the sequence without changing base evasion',()=>{const b=build();b.skills.set('status',{...hit,skill_id:'status',category:'status',power:0,effect1:'bf_sp_up1',effect_target1:'self',effect_chance1:100});active(b).base.skillIds.push('status');attempt(b);go.resolveTurn(b,{player:use('status'),enemy:wait});assert.equal(go.evasionRate(active(b),b.turn),80);assert.equal(active(b).base.evasion_percent,80);});
test('fainting clears the sequence',()=>{const b=build();attempt(b);const f=active(b);f.hp=1;go.resolveTurn(b,{player:wait,enemy:use('attack')});assert.equal(f.fainted,true);assert.equal(f.dodgeUses,0);});
